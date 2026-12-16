import { compiledEffectFor } from './effectSpec';
import { cleanseEffects, dispelEffects, captureRuneReturn, recordRuneDamage, interruptChantOnDamage } from '../effectResolver';
/**
 * Effect shields, healing, resource changes and revival.
 */

import type { AttackEffect } from '../../../types/AttackDataType';
import type {
    CombatEffectInstance,
    CombatEffectPolarity,
    CombatElementIndex,
    CombatEvent,
    CombatRandom,
    CombatResourceId,
    CombatStatDelta,
    CombatUnit,
} from '../../../types/CombatType';
import {
    clamp,
} from '../../../utils/combatUtils';
import {
    HEAL_BASE,
    HEAL_DPR_CAP_NORMAL,
    HEAL_DPR_CAP_ULTIMATE,
    HEAL_DPR_REFERENCE,
    HEAL_MIN,
    HEAL_REFERENCE_HP,
    HEAL_REFERENCE_MATK,
} from '../../../constants/CombatConstants';
import {
    effectiveStats,
    elementEffectScaleFor,
} from './effectQuery';

export function unitShieldRemaining(unit: CombatUnit): number {
    return unit.effects.reduce((total, effect) => total + Math.max(0, effect.shieldRemaining ?? 0), 0);
}

/**
 * Absorbs part of a hit with the target's live status shields, oldest first.
 *
 * Two shield shapes share the wall:
 * - a *pooled* shield (`condensation`) holds a body of HP; hits drain it and
 *   an empty pool drops the status;
 * - a *guarded* shield (`ice_shield`) rolls its `hit_chance` against each hit
 *   — a miss passes the rest of the hit through to the bearer —, soaks the
 *   whole hit, and falls when its `max_hits` are spent (the status goes down
 *   with the wall).
 *
 * Returns the events (`shield_absorbed`, plus `effect_expired` for walls that
 * fell) and the damage left for the holder's health.
 */
export function absorbShieldDamage(
    unit: CombatUnit,
    damage: number,
    random: CombatRandom = Math.random,
): { events: CombatEvent[]; leftover: number } {
    if (damage <= 0) return { events: [], leftover: damage };

    const events: CombatEvent[] = [];
    const fallen: CombatEffectInstance[] = [];
    let leftover = damage;

    for (const effect of unit.effects) {
        if (leftover <= 0) break;
        if (fallen.includes(effect)) continue;
        if (effect.shieldHitsRemaining !== undefined && effect.shieldHitsRemaining <= 0) continue;
        // Not a shield at all: a Counter carries no wall and lets hits pass.
        if (!((effect.shieldPercentOfMaxHp ?? 0) > 0) && effect.shieldHitsRemaining === undefined) continue;

        // A guarded shield guards on the roll; a miss sends the hit through.
        if ((effect.shieldHitChance ?? 1) < 1 && random() >= (effect.shieldHitChance ?? 1)) break;

        let amount: number;
        if ((effect.shieldPercentOfMaxHp ?? 0) > 0) {
            const soaked = effect.shieldRemaining ?? 0;
            amount = Math.min(soaked, leftover);
            effect.shieldRemaining = soaked - amount;
            if (effect.shieldRemaining <= 0) fallen.push(effect);
        } else {
            // An unguarded, unpooled wall soaks the whole hit.
            amount = leftover;
            effect.shieldRemaining = 0;
        }

        if (effect.shieldHitsRemaining !== undefined) {
            effect.shieldHitsRemaining = Math.max(0, effect.shieldHitsRemaining - 1);
            if (effect.shieldHitsRemaining <= 0) fallen.push(effect);
        }

        leftover -= amount;
        events.push({
            type: 'shield_absorbed',
            unitId: unit.id,
            effectId: effect.effectId,
            amount,
            remaining: effect.shieldRemaining ?? 0,
        });
    }

    if (fallen.length > 0) {
        unit.effects = unit.effects.filter((effect) => !fallen.includes(effect));
        for (const wall of fallen) {
            events.push({ type: 'effect_expired', unitId: unit.id, effectId: wall.effectId });
        }
    }

    return { events, leftover };
}

/**
 * Pays percent-of-max amounts into a unit's pools (a percent HoT).
 *
 * The values are percents of the holder's *current* maxima, so a buffed
 * endurance heals proportionally more. `healBlocked` refuses the `hp` pool,
 * matching how {@link applyEffectResources} treats a regen.
 */
export function payPercentOfMaxDelta(
    unit: CombatUnit,
    percents: CombatStatDelta,
    healBlocked: boolean,
    sourceId: string,
    actionId: string,
    casterMatk = HEAL_REFERENCE_MATK,
): CombatEvent[] {
    const events: CombatEvent[] = [];
    const stats = effectiveStats(unit);

    for (const [resource, percent] of Object.entries(percents as Record<string, number>)) {
        const value = Number(percent);
        if (!Number.isFinite(value) || value === 0) continue;

        const max = resource === 'hp'
            ? stats.maxHp
            : resource === 'mana'
                ? stats.maxMana
                : stats.maxStamina;
        const amount = resource === 'hp'
            ? matkPercentHeal(unit, value, casterMatk, 1, 1, 1, 0)
            : Math.round(max * value / 100);
        if (amount <= 0 && value > 0) continue;

        if (resource === 'hp' && healBlocked) continue;
        if (resource === 'hp') {
            events.push(...healResource(unit, amount, sourceId, actionId));
        } else {
            events.push(...changeResource(unit, resource as CombatResourceId, amount));
        }
    }

    return events;
}

/**
 * Pays a percent of one random pool's maximum into its resource.
 *
 * A heal-blocked holder cannot gain the `hp` pool: it is dropped from the roll
 * instead of turning the rain into nothing (`cleansing_rain` still pays mana
 * or stamina when it picks one).
 */
export function payRandomResourcePercent(
    unit: CombatUnit,
    percent: number,
    random: CombatRandom,
    healBlocked: boolean,
    sourceId: string,
    actionId: string,
    casterMatk = HEAL_REFERENCE_MATK,
): CombatEvent[] {
    const stats = effectiveStats(unit);
    const pools = ([
        { resource: 'hp' as CombatResourceId, max: stats.maxHp },
        { resource: 'mana' as CombatResourceId, max: stats.maxMana },
        { resource: 'stamina' as CombatResourceId, max: stats.maxStamina },
    ]).filter((pool) => !(pool.resource === 'hp' && healBlocked));

    if (pools.length === 0 || percent <= 0) return [];

    const pool = pools[Math.min(pools.length - 1, Math.floor(random() * pools.length))];
    const fraction = Math.min(100, Math.max(0, percent)) / 100;
    const amount = pool.resource === 'hp'
        ? matkPercentHeal(unit, percent, casterMatk, 1, 1, 1, 0)
        : Math.round(pool.max * fraction);
    if (amount <= 0) return [];

    return pool.resource === 'hp'
        ? healResource(unit, amount, sourceId, actionId)
        : changeResource(unit, pool.resource, amount);
}

/** Sheds up to `spec.count` statuses of the named polarity from the holder. */
export function tickCleansePerTurn(
    unit: CombatUnit,
    spec: { count: number; polarity: CombatEffectPolarity | 'any' },
): CombatEvent[] {
    if (spec.polarity === 'positive') {
        return dispelEffects(unit, { count: spec.count });
    }
    if (spec.polarity === 'negative') {
        return cleanseEffects(unit, { count: spec.count });
    }

    // `any`: one negative first; an otherwise clean holder sheds a gift.
    const removed = cleanseEffects(unit, { count: spec.count });
    return removed.length > 0 ? removed : dispelEffects(unit, { count: spec.count });
}

/**
 * Pays a resource delta on a unit's pools.
 *
 * `sign` is `1` for a payout (regeneration) and `-1` for a payment (an upkeep
 * or a deferred cost). The pools are read from the same `hp`/`mana`/`stamina`
 * keys the catalogue uses.
 */
export function payResourceDelta(
    unit: CombatUnit,
    delta: CombatStatDelta,
    sign: number,
    sourceId = '',
    actionId = '',
): CombatEvent[] {
    const events: CombatEvent[] = [];

    for (const resource of ['hp', 'mana', 'stamina'] as const) {
        const amount = delta[resource];
        if (typeof amount !== 'number' || !Number.isFinite(amount) || amount === 0) continue;
        const rounded = Math.round(amount * sign);
        if (resource === 'hp' && rounded > 0) {
            events.push(...healResource(unit, rounded, sourceId, actionId));
        } else {
            events.push(...changeResource(unit, resource, rounded));
        }
    }

    return events;
}

/**
 * Pays a status's final price.
 *
 * `adrenaline` drains a share of the pool when it ends; any shortfall is paid
 * out of health, which is why the helper reads the live maxima.
 */
export function applyEndCost(unit: CombatUnit, effect: CombatEffectInstance): CombatEvent[] {
    const events: CombatEvent[] = [];
    const cost = effect.endCost;
    if (cost && cost.percentOfMax > 0) {
        const stats = effectiveStats(unit);
        const max = cost.resource === 'mana' ? stats.maxMana : stats.maxStamina;
        const wanted = Math.round(max * cost.percentOfMax / 100);
        if (wanted > 0) {
            const current = cost.resource === 'mana' ? unit.currentMana : unit.currentStamina;
            const paid = Math.min(current, wanted);
            events.push(...changeResource(unit, cost.resource, -paid));
            const shortfall = wanted - paid;
            if (shortfall > 0) events.push(...changeResource(unit, 'hp', -shortfall));
        }
    }

    const refund = effect.refundSpent;
    if (refund) {
        const stats = effectiveStats(unit);
        for (const resource of refund.resources) {
            if (resource !== 'mana' && resource !== 'stamina') continue;
            const spent = (unit.eventCounts[`${resource}_spent_total`] ?? 0)
                - refund.baseline[resource];
            const amount = Math.round(Math.max(0, spent) * refund.percent);
            if (amount <= 0) continue;
            const max = resource === 'mana' ? stats.maxMana : stats.maxStamina;
            events.push(...changeResource(unit, resource, Math.min(amount, max)));
        }
    }

    return events;
}

/**
 * Moves a unit's HP, mana or stamina by `delta`, clamped to `[0, max]`.
 *
 * Returns the feedback event, or an empty list when the pool was already at the
 * bound. Shared with the turn service so costs and rest both emit the same
 * `resource_changed` feedback the HUD animates.
 */
export function changeResource(
    unit: CombatUnit,
    resource: CombatResourceId,
    delta: number,
): CombatEvent[] {
    const stats = effectiveStats(unit);
    const max = resource === 'hp' ? stats.maxHp : resource === 'mana' ? stats.maxMana : stats.maxStamina;
    const previous = resource === 'hp'
        ? unit.currentHp
        : resource === 'mana'
            ? unit.currentMana
            : unit.currentStamina;

    const next = clamp(previous + delta, 0, max);
    if (next === previous) return [];

    // Paying out of mana/stamina (a cost, a drain, a cursed tax) breaks that
    // resource's idle streak, so the next turn's regen restarts from the floor.
    if (resource !== 'hp' && delta < 0) {
        unit.resourceSpentSinceTurnStart[resource] = true;
        unit.eventCounts[`${resource}_spent_total`] = (unit.eventCounts[`${resource}_spent_total`] ?? 0) + -delta;
    }

    if (resource === 'hp') unit.currentHp = next;
    else if (resource === 'mana') unit.currentMana = next;
    else unit.currentStamina = next;

    return [{ type: 'resource_changed', unitId: unit.id, resource, previous, next }];
}

/**
 * Share of the holder's maximum HP that is currently missing, in `[0, 1]`.
 *
 * Percent-of-max heals scale by this so they cannot erase sustained chip
 * damage: at full HP they do nothing, at half HP they pay half, and near zero
 * they are at their strongest. Flat heals keep their authored value.
 */
export function missingHpHealScale(unit: CombatUnit): number {
    const stats = effectiveStats(unit);
    if (stats.maxHp <= 0) return 0;
    return clamp((stats.maxHp - unit.currentHp) / stats.maxHp, 0, 1);
}

/**
 * Heals `amount` HP and reports the actual gain as a `healed` event.
 *
 * `changeResource` clamps at the maximum, so the reported amount is the HP the
 * target really gained, never the requested amount. Every HP-restoring path
 * must go through this helper so the arena, the log and the AI all see heals.
 */
export function healResource(
    unit: CombatUnit,
    amount: number,
    sourceId: string,
    actionId: string,
): CombatEvent[] {
    if (amount <= 0) return [];
    const before = unit.currentHp;
    const events = changeResource(unit, 'hp', amount);
    const gained = unit.currentHp - before;
    if (gained <= 0) return events;
    events.push({
        type: 'healed',
        resolution: { sourceId, targetId: unit.id, actionId, amount: gained, targetHpAfter: unit.currentHp },
    });
    return events;
}

/**
 * Turns an authored percent-of-max heal into an absolute MATK-scaled amount.
 *
 * The authored percent is treated as the value at `HEAL_REFERENCE_HP` and
 * `HEAL_REFERENCE_MATK`, so existing skill data keeps its old power at that
 * reference point. The caster's MATK decides how much stronger the heal is on
 * a more capable healer, while the target's missing HP keeps chip damage
 * meaningful and the DPR cap stops a single cast from erasing several rounds
 * of damage.
 */
export function matkPercentHeal(
    unit: CombatUnit,
    percent: number,
    casterMatk: number,
    outputMultiplier = 1,
    phase = 1,
    elementScale = 1,
    minHeal = HEAL_MIN,
): number {
    if (!Number.isFinite(percent) || percent <= 0) return 0;

    const reference = percent * HEAL_REFERENCE_HP / 100;
    const matk = Number.isFinite(casterMatk) ? Math.max(0, casterMatk) : HEAL_REFERENCE_MATK;
    const raw = HEAL_BASE + Math.max(0, reference - HEAL_BASE) * (matk / HEAL_REFERENCE_MATK);
    const capMultiplier = percent >= 30 ? HEAL_DPR_CAP_ULTIMATE : HEAL_DPR_CAP_NORMAL;
    const cap = capMultiplier * HEAL_DPR_REFERENCE;
    const scaled = raw * missingHpHealScale(unit) * outputMultiplier * phase * elementScale;
    const amount = Math.min(Math.round(scaled), Math.round(cap));
    return amount > 0 ? Math.max(amount, minHeal) : 0;
}

/**
 * Applies an effect's resource swing: flat damage, healing, regen and drain.
 *
 * Stat changes are handled by {@link effectiveStats}, so this only touches the
 * current HP/mana/stamina pools and emits the deltas.
 *
 * `healBlocked` refuses the healing half (a `heal_block` status: the holder
 * cannot be healed by anybody else). `drainRecipient` is where a drained
 * resource goes when the effect says `drain_to: caster` — and who a
 * `drain_percent_of_damage` effect heals. `phaseMultiplier` is the action's
 * hour-of-the-day value: it scales every magnitude here, but the caster's
 * output boost only reaches healing and regeneration.
 */
export function applyEffectResources(
    unit: CombatUnit,
    effect: AttackEffect,
    random: CombatRandom,
    outputMultiplier = 1,
    options: {
        healBlocked?: boolean;
        drainRecipient?: CombatUnit | null;
        /** Who a `resource_transfer` clause pays from (the acting caster). */
        transferSource?: CombatUnit | null;
        phaseMultiplier?: number;
        /** Direct damage the hit dealt, for a `drain_percent_of_damage` effect. */
        damageDealt?: number;
        /** Element of the skill that carried the effect (drives the target's modulation). */
        sourceElementId?: string | null;
        /** The acting unit, for `healed` attribution. */
        sourceUnitId?: string;
        /** The action that carried the effect, for `healed` attribution. */
        actionId?: string;
        /** The caster's MATK, used to scale percent-of-max heals. */
        casterMatk?: number;
        /** Element score table, for status score-shift scaling. */
        elementIndex?: CombatElementIndex | null;
    } = {},
): CombatEvent[] {
    const events: CombatEvent[] = [];
    const compiled = compiledEffectFor(effect);
    const phase = options.phaseMultiplier ?? 1;
    // The holder's own statuses (Wet, Fog, …) scale every magnitude of the
    // incoming element: attacks, flat effects, heals and drains alike.
    const elementId = compiled.authoredElementId || options.sourceElementId || null;
    const elementScale = elementEffectScaleFor(unit, elementId, options.elementIndex);
    const healSourceId = options.sourceUnitId ?? options.transferSource?.id ?? unit.id;
    const healActionId = options.actionId ?? compiled.authoredEffectId ?? '';
    const healCasterMatk = options.casterMatk ?? HEAL_REFERENCE_MATK;
    let statsCache: ReturnType<typeof effectiveStats> | null = null;
    const currentStats = () => (statsCache ??= effectiveStats(unit));

    const flatDamage = compiled.damageRaw;
    if (flatDamage > 0) {
        const variance = compiled.damageVariance ?? [1, 1];
        const amount = Math.max(1, Math.round(
            flatDamage * phase * elementScale * (variance[0] + random() * (variance[1] - variance[0])),
        ));
        const sourceId = options.transferSource?.id ?? compiled.authoredEffectId ?? '';
        if (!captureRuneReturn(unit, amount, 'damage', sourceId, elementId)) {
            events.push(...changeResource(unit, 'hp', -amount));
            recordRuneDamage(unit, amount);
            events.push(...interruptChantOnDamage(unit, random));
        }
    }

    // A percentage drain pays the caster back out of the hit it just landed.
    // The damage already carries its own hour-of-day value, so it is not
    // multiplied by the phase again.
    const drainPercent = compiled.drainPercentOfDamage;
    if (drainPercent > 0 && options.drainRecipient) {
        const drained = Math.round(Math.max(0, options.damageDealt ?? 0) * drainPercent);
        if (drained > 0) events.push(...healResource(options.drainRecipient, drained, healSourceId, healActionId));
    }

    // A siphon authored as a share of the victim's *maximum* pool
    // (`life_drain`, `mana_drain`) pays the caster that share directly.
    const maxDrain = compiled.drainPercentOfMaxHp;
    if (maxDrain && options.drainRecipient) {
        const stats = currentStats();
        const max = maxDrain.resource === 'mana' ? stats.maxMana : stats.maxHp;
        const amount = Math.round(max * maxDrain.percent / 100 * outputMultiplier * phase * elementScale);
        if (amount > 0) {
            events.push(...(maxDrain.resource === 'hp'
                ? healResource(options.drainRecipient, amount, healSourceId, healActionId)
                : changeResource(options.drainRecipient, maxDrain.resource, amount)));
        }
    }

    // Healing and regen are the holder's *own* output, so a weapon like the
    // Asclepius Wand boosts them; damage and drain are not touched by it.
    const heal = compiled.healRaw;
    let healed = false;
    if (heal > 0 && !options.healBlocked) {
        const amount = Math.round(heal * outputMultiplier * phase * elementScale);
        if (amount > 0) {
            if (!captureRuneReturn(
                unit,
                amount,
                'heal',
                options.transferSource?.id ?? unit.id,
                elementId,
            )) {
                events.push(...healResource(unit, amount, healSourceId, healActionId));
            }
            healed = true;
        }
    }

    // A heal authored as a percent of the holder's max HP (`dew`). The holder's
    // *current* maxima read, so endurance buffs scale the water bead.
    const healPercentOfMax = compiled.healPercentOfMaxRaw;
    if (healPercentOfMax > 0 && !options.healBlocked) {
        const amount = matkPercentHeal(
            unit,
            healPercentOfMax,
            healCasterMatk,
            outputMultiplier,
            phase,
            elementScale,
        );
        if (amount > 0 && !captureRuneReturn(
            unit,
            amount,
            'heal',
            options.transferSource?.id ?? unit.id,
            elementId,
        )) {
            events.push(...healResource(unit, amount, healSourceId, healActionId));
        }
        if (amount > 0) healed = true;
    }

    // A one-shot pool restore as percents of the holder's own maxima
    // (`water_spring` refills 20% of the target's mana).
    if (compiled.resourceRegenPercentOfMax) {
        for (const [resource, percent] of compiled.resourceRegenPercentOfMax) {
            const stats = currentStats();
            const max = resource === 'hp'
                ? stats.maxHp
                : resource === 'mana'
                    ? stats.maxMana
                    : stats.maxStamina;
            if (resource === 'hp' && options.healBlocked) continue;

            const amount = resource === 'hp'
                ? matkPercentHeal(unit, Math.min(100, percent), healCasterMatk, outputMultiplier, phase, elementScale)
                : Math.round(max * Math.min(100, percent) / 100 * outputMultiplier * phase * elementScale);
            if (amount > 0) {
                events.push(...(resource === 'hp'
                    ? healResource(unit, amount, healSourceId, healActionId)
                    : changeResource(unit, resource as CombatResourceId, amount)));
            }
        }
    }

    // `clear_water` rolls one pool and pays a percent of *its* maximum.
    const randomRegenPercent = compiled.randomResourceRegenPercent;
    if (randomRegenPercent !== null && randomRegenPercent > 0) {
        const stats = currentStats();
        const pools = ([
            { resource: 'hp' as CombatResourceId, max: stats.maxHp },
            { resource: 'mana' as CombatResourceId, max: stats.maxMana },
            { resource: 'stamina' as CombatResourceId, max: stats.maxStamina },
        ]).filter((pool) => !(pool.resource === 'hp' && options.healBlocked));
        const pool = pools[Math.min(pools.length - 1, Math.floor(random() * pools.length))];
        const amount = pool.resource === 'hp'
            ? matkPercentHeal(unit, randomRegenPercent, healCasterMatk, outputMultiplier, phase, elementScale)
            : Math.round(pool.max * randomRegenPercent / 100 * outputMultiplier * phase * elementScale);
        if (amount > 0) {
            events.push(...(pool.resource === 'hp'
                ? healResource(unit, amount, healSourceId, healActionId)
                : changeResource(unit, pool.resource, amount)));
        }
    }

    if (compiled.resourceRegen) {
        for (const [resource, amount] of compiled.resourceRegen) {
            const blocked = resource === 'hp' && options.healBlocked;
            if (blocked) continue;
            if (amount > 0) {
                const healedAmount = Math.round(amount * outputMultiplier * phase * elementScale);
                events.push(...(resource === 'hp'
                    ? healResource(unit, healedAmount, healSourceId, healActionId)
                    : changeResource(unit, resource as CombatResourceId, healedAmount)));
            } else if (amount !== 0) {
                events.push(...changeResource(unit, resource as CombatResourceId, Math.round(amount * phase * elementScale)));
            }
        }
    }

    if (compiled.resourceDrain) {
        const recipient = compiled.drainToCaster ? options.drainRecipient ?? null : null;

        for (const [resource, rawAmount] of compiled.resourceDrain) {
            const amount = Math.round(rawAmount * phase * elementScale);
            if (amount === 0) continue;

            events.push(...changeResource(unit, resource as CombatResourceId, -amount));

            if (recipient && amount > 0) {
                events.push(...(resource === 'hp'
                    ? healResource(recipient, amount, healSourceId, healActionId)
                    : changeResource(recipient, resource as CombatResourceId, amount)));
            }
        }
    }

    // A `resource_transfer` (the Vis recall family) moves a fixed amount from
    // the caster's own pool into the holder's. Nothing is conjured: the caster
    // only pays what the holder can actually absorb, and never more than the
    // caster has left — the exactness of the amount is the clause's contract,
    // so no hour, weather or element scaling touches it.
    const transfer = compiled.resourceTransfer;
    if (transfer && options.transferSource && options.transferSource.id !== unit.id) {
        // A transferred HP point is an incoming heal like any other.
        const blocked = transfer.resource === 'hp' && options.healBlocked;
        if (!blocked) {
            const stats = currentStats();
            const max = transfer.resource === 'hp' ? stats.maxHp
                : transfer.resource === 'mana' ? stats.maxMana
                    : stats.maxStamina;
            const current = transfer.resource === 'hp' ? unit.currentHp
                : transfer.resource === 'mana' ? unit.currentMana
                    : unit.currentStamina;
            const source = options.transferSource;
            const sourceCurrent = transfer.resource === 'hp' ? source.currentHp
                : transfer.resource === 'mana' ? source.currentMana
                    : source.currentStamina;
            const received = Math.min(transfer.amount, max - current, sourceCurrent);
            if (received > 0) {
                events.push(...(transfer.resource === 'hp'
                    ? healResource(unit, received, healSourceId, healActionId)
                    : changeResource(unit, transfer.resource, received)));
                events.push(...changeResource(source, transfer.resource, -received));
            }
        }
    }

    // A one-shot restore of whichever of MN/SN is at the lower percentage
    // (`sunlight_sap`, `group_sap`).
    const lowestPercent = compiled.regenLowestPercent;
    if (lowestPercent > 0) {
        const stats = currentStats();
        const manaFraction = stats.maxMana > 0 ? unit.currentMana / stats.maxMana : 0;
        const staminaFraction = stats.maxStamina > 0 ? unit.currentStamina / stats.maxStamina : 0;
        const resource = manaFraction <= staminaFraction ? 'mana' : 'stamina';
        const max = resource === 'mana' ? stats.maxMana : stats.maxStamina;
        const amount = Math.round(max * lowestPercent / 100 * outputMultiplier * phase * elementScale);
        if (amount > 0) events.push(...changeResource(unit, resource, amount));
    }

    // `flore` cleanses a negative status each time its bearer receives a
    // Florere heal, up to its authored trigger count.
    if (healed) {
        for (const active of [...unit.effects]) {
            const cleanse = active.cleanseOnHeal;
            if (!cleanse) continue;
            if (cleanse.element && cleanse.element !== options.sourceElementId) continue;
            if (cleanse.triggers >= cleanse.maxTriggers) continue;
            events.push(...cleanseEffects(unit, { count: cleanse.count }));
            cleanse.triggers += 1;
            if (cleanse.triggers >= cleanse.maxTriggers) {
                unit.effects = unit.effects.filter((effect) => effect !== active);
                events.push({ type: 'effect_expired', unitId: unit.id, effectId: active.effectId });
            }
        }
    }

    return events;
}

/** Total healing an effect will produce, used to label an action as a heal. */
export function effectHeals(effect: AttackEffect): boolean {
    return compiledEffectFor(effect).heals;
}

/**
 * Revives a defeated unit at a percentage of its maximum HP.
 *
 * A living unit is left untouched, so a mis-aimed revive cannot be used to top
 * somebody up. Returns the resource feedback the caller logs.
 */
export function reviveUnit(unit: CombatUnit, hpPercent: number): CombatEvent[] {
    if (unit.status === 'alive') return [];

    const maxHp = effectiveStats(unit).maxHp;
    const restored = Math.max(1, Math.round((maxHp * clamp(hpPercent, 1, 100)) / 100));

    unit.status = 'alive';
    unit.defending = false;

    return changeResource(unit, 'hp', restored);
}
