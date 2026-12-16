import { compiledEffectFor } from './effect/effectSpec';
import { applyEndCost } from './effect/effectResources';
import { payResourceDelta } from './effect/effectResources';
import { tickCleansePerTurn } from './effect/effectResources';
import { payRandomResourcePercent } from './effect/effectResources';
import { payPercentOfMaxDelta } from './effect/effectResources';
/**
 * Status effects and effective statistics.
 *
 * Owns everything an effect does to a unit: applying a `buff`/`debuff`, the
 * flat `heal`/`damage`/`resource_regen`/`resource_drain` fields, and ticking
 * durations. Split across `effect/` submodules and re-exported here.
 */

import type { AttackEffect } from '../../types/AttackDataType';
import type {
    CombatAction,
    CombatEffectInstance,
    CombatElementIndex,
    CombatEvent,
    CombatRandom,
    CombatResourceId,
    CombatState,
    CombatStatDelta,
    CombatUnit,
    CombatSide,
    DamageType,
} from '../../types/CombatType';
import {
    readNumber,
} from '../../utils/combatUtils';
import { HEAL_REFERENCE_MATK } from '../../constants/CombatConstants';
import { unitBagKey } from './bagRandom';
import { rollVariance } from './damageCalculator';
import {
    EffectOutcomeEvent,
    carriesStatusNamed,
    effectiveStats,
    elementEffectScaleFor,
    statusKey,
} from './effect/effectQuery';
import {
    buildReleaseInstance,
    createBurnEffect,
    createEffectInstance,
    scaleStatDelta,
} from './effect/effectSpec';
import {
    changeResource,
    healResource,
} from './effect/effectResources';
export * from './effect/effectQuery';
export * from './effect/effectSpec';
export * from './effect/effectResources';

/**
 * Resolves which units an effect's `apply_to` scope addresses.
 *
 * `target` binds to the action's chosen target; the team scopes read the actor's
 * side. The actor is included in its own `allies_all`/`both_teams` scope.
 */
export function resolveEffectTargets(
    applyTo: string | null,
    actor: CombatUnit,
    primaryTarget: CombatUnit | null,
    units: readonly CombatUnit[],
): CombatUnit[] {
    const alive = units.filter((unit) => unit.status === 'alive');

    switch (applyTo ?? 'target') {
        case 'self':
            return alive.filter((unit) => unit.id === actor.id);
        case 'allies_all':
            return alive.filter((unit) => unit.side === actor.side);
        case 'allies_lane':
            // The chosen row: the actor's allies standing in the aimed
            // target's line (`Ranged Veil` veils one lane, not the side).
            return alive.filter((unit) => unit.side === actor.side
                && unit.line === (primaryTarget?.line ?? actor.line));
        case 'enemies_all':
            return alive.filter((unit) => unit.side !== actor.side);
        case 'both_teams':
            return alive;
        case 'target':
        default:
            return primaryTarget ? [primaryTarget] : [];
    }
}

/** Whether a unit is immune to a status, by id or by label. */
export function isImmuneToStatus(unit: CombatUnit, statusId: string): boolean {
    const wanted = statusId.trim().toLowerCase();
    if (wanted === '') return false;

    return unit.effects.some((effect) => (
        effect.immunities?.some((immune) => {
            const entry = immune.trim().toLowerCase();
            return entry === wanted || entry === '*';
        }) ?? false
    ));
}

/** Highest chance a mud-like seal refuses any new status. */
export function statusResistChanceFor(unit: CombatUnit): number {
    return unit.effects.reduce((best, effect) => Math.max(best, effect.statusResistChance ?? 0), 0);
}

/** Compound multiplier a unit applies to incoming buff/debuff magnitudes. */
export function effectMagnitudeMultiplierFor(unit: CombatUnit): number {
    return unit.effects.reduce(
        (product, effect) => product * (effect.effectMagnitudeMultiplier ?? 1),
        1,
    );
}

/** Reach bands the unit cannot use (`earth_hole` and buried variants). */
export function preventedActionRanges(unit: CombatUnit): Array<'short' | 'medium' | 'long'> {
    return unit.effects.flatMap((effect) => effect.preventRanges ?? []);
}

/** Action elements the unit cannot use (`earth_hole` blocks corporis). */
export function preventedActionElements(unit: CombatUnit): string[] {
    return unit.effects.flatMap((effect) => effect.preventElements ?? []);
}

/** Reach bands that cannot target the unit (`burrow`). */
export function untargetableRangesFor(unit: CombatUnit): Array<'short' | 'medium' | 'long'> {
    return unit.effects.flatMap((effect) => effect.untargetableRanges ?? []);
}

/** Action elements that cannot target the unit (`burrow`). */
export function untargetableElementsFor(unit: CombatUnit): string[] {
    return unit.effects.flatMap((effect) => effect.untargetableElements ?? []);
}

/** Extra critical damage the unit takes, additive across statuses. */
export function critDamageTakenFor(unit: CombatUnit | null | undefined): number {
    if (!unit) return 0;
    return unit.effects.reduce((total, effect) => total + (effect.critDamageTaken ?? 0), 0);
}

/** The first live taunting unit on a side (`challenger_stance`). */
export function liveTaunter(units: readonly CombatUnit[], side: CombatSide): CombatUnit | null {
    return units.find((unit) => unit.status === 'alive' && unit.side === side && unit.effects.some((effect) => effect.taunt)) ?? null;
}

/**
 * Whether an effect instance houses state a live status has to keep ticking.
 *
 * The display name is deliberately left out: naming an effect only makes it
 * readable, it does not give it anything to do. Application-time clauses
 * (`move`, `rewind`) and one-shot specs live outside the status list too.
 */
function hasOngoingStatusClause(instance: CombatEffectInstance): boolean {
    return Boolean(
        instance.buff
        || instance.debuff
        || instance.statMultipliers
        || instance.preventActions
        || instance.preventSkills
        || instance.untargetable
        || instance.invulnerable
        || instance.healBlock
        || instance.immunities
        || instance.counter
        || instance.turnOffset
        || instance.cooldownTick
        || instance.damagePerTurn > 0
        || instance.regenPerTurn
        || instance.regenPerTurnPercent
        || (instance.randomRegenPerTurnPercent ?? 0) > 0
        || instance.selfUpkeep
        || instance.deferredCost
        || instance.locksTarget
        || instance.confuse
        || instance.healOnKill
        || instance.bonusVsHpBelow
        || instance.removableByLux
        || instance.damageImmunities
        || instance.elementModulation
        || instance.elementScoreShift
        || instance.shieldPercentOfMaxHp
        || instance.cleansePerTurn
        || (instance.healPercentOfMax ?? 0) > 0
        || instance.spendTrigger
        || instance.chargeMax
        || instance.counterExceptElements
        || instance.damageChannelModulation
        || instance.blockStatBuffs
        || instance.preventDamageChannels
        || instance.tripOnAction
        || instance.laneChangeFree
        || instance.onMissMove
        || instance.elementPower
        || instance.projectileAccuracy
        || instance.projectileMark
        || (instance.rangedEvasion ?? 0) > 0
        || instance.projectileReroll
        || instance.detonateOnTurn
        || instance.chainDetonation
        || instance.conductor
        || instance.interrupt
        || instance.reflect
        || instance.spendSteal
        || instance.evadeNext
        || instance.damageRedirect
        || instance.costMultiplier
        || instance.endCost
        || instance.onDeathBlast
        || instance.rescueRune
        || instance.runeStore
        || instance.runeReturn
        || instance.chant
        || instance.fateLink
        || instance.mergeOnApply
        || instance.damageTiming === 'turn_end'
        || (instance.turnEndStacks ?? 0) > 0
        || instance.turnEndBurn
        || (instance.burstThresholdDown ?? 0) > 0
        || (instance.burstAt ?? 0) > 0
        || instance.burst
        || instance.washOnElements
        || instance.igniteOnHit
        || instance.igniteAttackerOnHit
        || instance.fireWall
        || instance.elementDamage
        || instance.projectileElement
        || instance.cleanseDot
        || (instance.regenBonusPerNegative ?? 0) > 0
        || (instance.regenBonusPerDotPercent ?? 0) > 0
        || (instance.regenLowestPercent ?? 0) > 0
        || instance.refundSpent
        || instance.cleanseOnHeal
        || instance.damageReduction
        || instance.drainPercentOfMaxHp
        || instance.drainPerTurn
        || instance.movementImmunity
        || instance.statusResistChance !== undefined
        || instance.effectMagnitudeMultiplier !== undefined
        || instance.preventRanges
        || instance.preventElements
        || instance.untargetableRanges
        || instance.untargetableElements
        || instance.barrier
        || instance.taunt
        || (instance.critDamageTaken ?? 0) > 0
        || instance.intercept
        || instance.shatterOnDamageType
        || instance.petrifyClass
        || instance.fossilizeOnExpiry
        || instance.onExpiryDamage
        || instance.rewindEachTurn
        || instance.shiftOtherEffects
        || (instance.fatigueRecoveryDelay ?? 0) > 0
        || instance.suspend
        || instance.anchor
        || instance.echoMark
        || instance.nextActionBonus
        || instance.gravityZone
        || instance.riftMark,
    );
}

/**
 * Whether an effect instance should attach a status at all.
 *
 * Application-time clauses (`move`, `rewind`) and one-shot specs live outside
 * the status list, so an effect that carries nothing but them attaches no
 * status at all. A name alone is enough to keep the effect in state, even when
 * nothing about it ticks.
 */
function carriesStatusPayload(instance: CombatEffectInstance): boolean {
    return Boolean(instance.statusEffect) || hasOngoingStatusClause(instance);
}

/**
 * Whether a status exists only as a label.
 *
 * Some effects are drain riders: they heal the caster once when the blow lands
 * (see `drain_percent_of_damage`) and the instance only records that the rider
 * fired. They stay in `unit.effects` so rune capture and AI history can see
 * them, but they are not debuffs and must not be presented as such.
 */
export function isMarkerOnlyStatusEffect(instance: CombatEffectInstance): boolean {
    return Boolean(instance.statusEffect) && !hasOngoingStatusClause(instance);
}

/**
 * Applies one effect instance to a unit, returning the feedback event.
 *
 * A unit that is immune to the status does not take it: the effect is skipped
 * and the refusal is reported, so the log can say "resisted".
 *
 * `outputMultiplier` is the caster's own output boost; `phaseMultiplier` is the
 * action's hour-of-the-day value (see {@link createEffectInstance}).
 */
export function applyEffectToUnit(
    unit: CombatUnit,
    effect: AttackEffect,
    sourceId: string,
    elementId: string | null,
    random: CombatRandom,
    outputMultiplier = 1,
    phaseMultiplier = 1,
    casterMatk = HEAL_REFERENCE_MATK,
    elementIndex: CombatElementIndex | null = null,
): EffectOutcomeEvent | null {
    const compiled = compiledEffectFor(effect);
    const chance = compiled.chance;
    if (chance < 1 && random() >= chance) return null;

    // A return rune swallows the first incoming status as well as damage/healing.
    const statusPayload = compiled.statusPayload;
    if (statusPayload && captureRuneStatus(unit, effect, sourceId, elementId)) {
        return {
            type: 'effect_resisted',
            unitId: unit.id,
            effectId: compiled.authoredEffectId ?? `${sourceId}_effect`,
            statusEffect: compiled.authoredStatusEffect || null,
            captured: true,
        };
    }

    // Modulations and score shifts the target already carries (Wet, Fog) scale
    // the whole landing — buffs, debuffs, heals and the like gain or lose
    // strength here.
    const scale = elementEffectScaleFor(unit, elementId, elementIndex);
    const instance = createEffectInstance(
        effect, sourceId, elementId, outputMultiplier * scale, phaseMultiplier, random, casterMatk,
    );
    // Detonations scale from the bearer's own turn count, so stamp the landing
    // turn while the target is still in hand.
    instance.appliedTurnCount = unit.turnCount;

    // A conversion rune reads and consumes the charge already banked by a memory rune.
    if (instance.runeStore?.mode === 'convert') {
        const memory = unit.effects.find((active) => active.runeStore?.mode === 'memory'
            && (active.runeStore.stored ?? 0) > 0);
        if (memory?.runeStore) {
            instance.runeStore.stored = memory.runeStore.stored;
            unit.effects = unit.effects.filter((active) => active !== memory);
        }
    }

    // Time suspension either refuses the status outright (`stasis`) or banks it
    // until the suspension ends (`time_lock`).
    const suspension = unit.effects.find((active) => active.suspend)?.suspend ?? null;
    if (suspension && instance.statusEffect) {
        if (suspension.invulnerable) {
            return {
                type: 'effect_resisted',
                unitId: unit.id,
                effectId: instance.effectId,
                statusEffect: instance.statusEffect,
            };
        }
        if (suspension.deferStatuses) {
            suspension.deferredStatuses.push({
                effect,
                sourceId,
                elementId,
                outputMultiplier,
                phaseMultiplier,
            });
            return null;
        }
    }

    // Mud seals refuse a share of incoming statuses, and erosion makes every
    // buff/debuff that does land weaker. Both read live statuses on the target.
    const resistChance = statusResistChanceFor(unit);
    if (instance.statusEffect && resistChance > 0 && random() < resistChance) {
        return {
            type: 'effect_resisted',
            unitId: unit.id,
            effectId: instance.effectId,
            statusEffect: instance.statusEffect,
        };
    }
    const magnitudeMultiplier = effectMagnitudeMultiplierFor(unit);
    if (magnitudeMultiplier !== 1) {
        instance.buff = scaleStatDelta(instance.buff, magnitudeMultiplier);
        instance.debuff = scaleStatDelta(instance.debuff, magnitudeMultiplier);
    }

    if (instance.refundSpent) {
        instance.refundSpent.baseline = {
            mana: unit.eventCounts.mana_spent_total ?? 0,
            stamina: unit.eventCounts.stamina_spent_total ?? 0,
        };
    }

    // A landing that houses nothing a status can keep (a bare `move`, a
    // one-shot `turn_postpone` clause) resolves in the field and leaves no
    // status behind to wear off.
    if (!carriesStatusPayload(instance)) return null;

    // A landing upgrade (`condensation` under `mist`) applies when the target
    // already carries a matching status; it folds its numbers into the instance.
    const upgrade = compiled.upgradeVsStatus;
    if (upgrade && carriesStatusNamed(unit, upgrade.status)) {
        if (upgrade.extraTurns > 0
            && upgrade.extraTurnsChance > 0
            && random() < upgrade.extraTurnsChance) {
            instance.turns = instance.turns === null
                ? null
                : instance.turns + upgrade.extraTurns;
        }
        if (upgrade.extraHealPercentOfMax > 0) {
            instance.healPercentOfMax = (instance.healPercentOfMax ?? 0) + upgrade.extraHealPercentOfMax;
        }
        if (upgrade.extraRegenPercent) {
            const merged: Record<string, number> = {
                ...(instance.regenPerTurnPercent as Record<string, number> ?? {}),
            };
            for (const [resource, percent] of Object.entries(upgrade.extraRegenPercent)) {
                merged[resource] = (merged[resource] ?? 0) + readNumber(percent, 0);
            }
            instance.regenPerTurnPercent = merged as CombatStatDelta;
        }
    }

    // A landing that strips statuses first (Freezing washes Wet off a soaked
    // target) removes every match by label or effect id before applying.
    const strip = compiled.alsoRemoveStatus;
    if (strip) {
        const wanted = strip.map((entry) => statusKey(entry));
        unit.effects = unit.effects.filter((active) => (
            !wanted.includes(statusKey(active.statusEffect ?? ''))
            && !wanted.includes(statusKey(active.effectId))
        ));
    }


    // The immunity bites on the status the effect carries, by id or by label.
    const statusName = instance.statusEffect ?? instance.effectId;
    if (statusName && isImmuneToStatus(unit, statusName)) {
        return {
            type: 'effect_resisted',
            unitId: unit.id,
            effectId: instance.effectId,
            statusEffect: instance.statusEffect,
        };
    }

    // The id counts too: an immunity may name the effect rather than its label.
    if (isImmuneToStatus(unit, instance.effectId)) {
        return {
            type: 'effect_resisted',
            unitId: unit.id,
            effectId: instance.effectId,
            statusEffect: instance.statusEffect,
        };
    }

    // A stack status (`Burn`, `Overheat`, `Fuel`) merges into the existing
    // bearer instead of replacing it: stacks rise and the remaining duration is
    // extended, exactly as the fire catalogue describes.
    if (instance.mergeOnApply && instance.statusEffect) {
        const label = statusKey(instance.statusEffect);
        const holder = unit.effects.find((active) => (
            active.mergeOnApply
            && active.statusEffect
            && statusKey(active.statusEffect) === label
        ));
        if (holder) {
            holder.stacks = Math.max(1, holder.stacks) + Math.max(1, instance.stacks);
            if (instance.turns === null) {
                // Pyre removes the turn limit even when it lands on an older Burn.
                holder.turns = null;
            } else if (holder.turns !== null) {
                holder.turns += Math.max(0, instance.extendOnApply ?? 0);
            }
            return {
                type: 'effect_applied',
                unitId: unit.id,
                effectId: holder.effectId,
                statusEffect: holder.statusEffect,
                turns: holder.turns,
            };
        }
    }

    // A charge-bearing landing builds onto the shared status instead of
    // stacking alongside it: each charge raises the count, refreshes the
    // duration and deepens the carried debuff. A full gauge spends itself on
    // the release status (`Freeze` charges end in a `Frozen` miss).
    const charges = compiled.charges;
    if (charges) {
        const granted = Math.max(1, Math.round(charges.initial));
        const holder = unit.effects.find((active) => (
            active.chargeMax
            && (active.statusEffect && active.statusEffect.toLowerCase() === (instance.statusEffect ?? '').toLowerCase())
        ));

        if (holder) {
            holder.stacks = Math.max(1, holder.stacks) + granted;
            if (instance.turns !== null && (holder.turns === null || instance.turns > holder.turns)) {
                holder.turns = instance.turns;
            }

            if (holder.stacks >= (holder.chargeMax ?? Number.POSITIVE_INFINITY) && holder.chargeRelease) {
                const release = buildReleaseInstance(holder);
                if (release && !isImmuneToStatus(unit, release.statusEffect ?? release.effectId)) {
                    unit.effects = unit.effects.filter((active) => active !== holder);
                    unit.effects.push(release);
                    return {
                        type: 'effect_applied',
                        unitId: unit.id,
                        effectId: release.effectId,
                        statusEffect: release.statusEffect,
                        turns: release.turns,
                    };
                }
                // A full gauge with no release simply loses its charge status.
                unit.effects = unit.effects.filter((active) => active !== holder);
            }

            return {
                type: 'effect_applied',
                unitId: unit.id,
                effectId: holder.effectId,
                statusEffect: holder.statusEffect,
                turns: holder.turns,
            };
        }

        instance.chargeMax = charges.max;
        instance.stacks = granted;
    }

    // A `refresh_status` landing replaces any other status carrying the same
    // label, so a new Wet refreshes an older Wet from a different skill.
    if (compiled.refreshStatus && instance.statusEffect) {
        const label = statusKey(instance.statusEffect);
        unit.effects = unit.effects.filter((active) => (
            !active.statusEffect || statusKey(active.statusEffect) !== label
        ));
    }
    // A shielded landing tops up to its own value: shields are not additive,
    // the newest shield is the whole barrier while it stands.
    if ((instance.shieldPercentOfMaxHp ?? 0) > 0) {
        const maxHp = effectiveStats(unit).maxHp;
        instance.shieldRemaining = Math.round(maxHp * (instance.shieldPercentOfMaxHp ?? 0) / 100);
    }

    // A temporal landing stretches or shortens the other statuses its bearer
    // already carries (`quickened_pulse`, `dragging_moment`).
    const shift = instance.shiftOtherEffects;
    if (shift) {
        const delta = shift.direction === 'extend' ? shift.turns : -shift.turns;
        unit.effects = unit.effects.filter((active) => {
            if (shift.polarity !== 'any' && active.polarity !== shift.polarity) return true;
            if (active.turns === null) return true;
            active.turns = Math.max(0, active.turns + delta);
            return active.turns > 0;
        });
    }

    const existingIndex = unit.effects.findIndex((active) => active.effectId === instance.effectId);

    if (existingIndex >= 0 && !instance.canStack) {
        unit.effects[existingIndex] = instance;
    } else {
        unit.effects.push(instance);
    }

    return {
        type: 'effect_applied',
        unitId: unit.id,
        effectId: instance.effectId,
        statusEffect: instance.statusEffect,
        turns: instance.turns,
    };
}

/**
 * Applies a status's final damage when it expires (`fossil` can end in a
 * shattering blow). Without a state the blast only reaches its bearer.
 */
function applyOnExpiryDamage(
    unit: CombatUnit,
    effect: CombatEffectInstance,
    events: CombatEvent[],
    state?: Pick<CombatState, 'units'>,
): void {
    const spec = effect.onExpiryDamage;
    if (!spec || spec.power <= 0) return;

    const targets = spec.scope === 'all' && state
        ? state.units.filter((target) => target.status === 'alive')
        : [unit];

    for (const target of targets) {
        events.push(...changeResource(target, 'hp', -spec.power));
    }
}

/**
 * Hardens a petrify-class effect into its fossil when it expires.
 *
 * The fossil inherits the authored lockout and crit vulnerability, and may
 * carry a `break_power` blast for when the fossil itself ends.
 */
function applyFossilizeOnExpiry(
    unit: CombatUnit,
    effect: CombatEffectInstance,
    random: CombatRandom,
    events: CombatEvent[],
): void {
    const spec = effect.fossilizeOnExpiry;
    if (!spec) return;

    const synthetic: AttackEffect = {
        effect_id: 'fossil',
        status_effect: spec.statusEffect,
        turns: spec.turns,
        polarity: 'negative',
        ...(spec.debuff ? { debuff: spec.debuff as unknown as Record<string, number> } : {}),
        ...(spec.critDamageTaken ? { crit_damage_taken: spec.critDamageTaken } : {}),
        ...(spec.preventActions ? { prevent_actions: spec.preventActions } : {}),
        ...(spec.preventRanges ? { prevent_ranges: spec.preventRanges } : {}),
        ...(spec.preventElements ? { prevent_elements: spec.preventElements } : {}),
        ...(spec.breakPower > 0
            ? { on_expiry_damage: { power: spec.breakPower, scope: 'self' as const } }
            : {}),
    };

    const applied = applyEffectToUnit(unit, synthetic, effect.sourceId, effect.elementId, random);
    if (applied) events.push(applied);
}

/** Records health damage into a live rune-store (`rune_of_memory` family). */
export function recordRuneDamage(unit: CombatUnit, amount: number): void {
    if (amount <= 0) return;
    const holder = unit.effects.find((effect) => effect.runeStore?.mode === 'convert')
        ?? unit.effects.find((effect) => effect.runeStore);
    if (!holder?.runeStore) return;
    const cap = effectiveStats(unit).maxHp * holder.runeStore.capPercent / 100;
    holder.runeStore.stored = Math.min(cap, holder.runeStore.stored + amount);
}

/**
 * Banks the first incoming swing in a return rune (`rune_of_return`).
 *
 * Returns `true` when the swing was swallowed and must not resolve on the
 * bearer; the stored value is paid back when the rune expires.
 */
export function captureRuneReturn(
    unit: CombatUnit,
    amount: number,
    kind: 'damage' | 'heal',
    sourceId: string,
    element: string | null,
): boolean {
    if (amount <= 0) return false;
    const holder = unit.effects.find((effect) => effect.runeReturn && effect.runeReturn.stored <= 0);
    if (!holder?.runeReturn) return false;

    holder.runeReturn.stored = amount;
    holder.runeReturn.storedKind = kind;
    holder.runeReturn.storedSourceId = sourceId;
    holder.runeReturn.storedElement = element;
    holder.runeReturn.storedEffect = null;
    return true;
}

/** Banks an incoming status payload in a return rune. */
function captureRuneStatus(
    unit: CombatUnit,
    effect: AttackEffect,
    sourceId: string,
    element: string | null,
): boolean {
    const holder = unit.effects.find((entry) => entry.runeReturn && entry.runeReturn.stored <= 0);
    if (!holder?.runeReturn) return false;

    holder.runeReturn.stored = 1;
    holder.runeReturn.storedKind = 'status';
    holder.runeReturn.storedSourceId = sourceId;
    holder.runeReturn.storedElement = element;
    holder.runeReturn.storedEffect = { ...effect };
    return true;
}

/** Rolls a chant's interruption chance after one damage instance. */
export function interruptChantOnDamage(unit: CombatUnit, random: CombatRandom): CombatEvent[] {
    const events: CombatEvent[] = [];
    for (const effect of [...unit.effects]) {
        if (!effect.chant || effect.chant.charges <= 0) continue;
        if (random() >= effect.chant.interruptChance) continue;

        unit.effects = unit.effects.filter((entry) => entry !== effect);
        events.push({ type: 'effect_expired', unitId: unit.id, effectId: effect.effectId });
        events.push({
            type: 'action_interrupted',
            unitId: unit.id,
            actionId: 'chant',
            effectId: effect.effectId,
            statusEffect: effect.statusEffect,
        });
    }
    return events;
}

/** Builds the target list a chant releases into. */
function chantTargets(unit: CombatUnit, effect: CombatEffectInstance, state?: Pick<CombatState, 'units'>): CombatUnit[] {
    const chant = effect.chant;
    if (!chant || !state) return [];

    const enemySide = unit.side === 'allies' ? 'enemies' : 'allies';
    const stored = chant.targetId
        ? state.units.find((candidate) => candidate.id === chant.targetId && candidate.status === 'alive')
        : null;

    if (chant.scope === 'all') {
        return state.units.filter((candidate) => candidate.status === 'alive' && candidate.side === enemySide);
    }
    if (chant.scope === 'lane') {
        const line = stored?.line ?? unit.line;
        return state.units.filter((candidate) => candidate.status === 'alive'
            && candidate.side === enemySide
            && candidate.line === line);
    }
    if (stored) return [stored];

    return state.units
        .filter((candidate) => candidate.status === 'alive' && candidate.side === enemySide)
        .sort((a, b) => a.currentHp - b.currentHp)
        .slice(0, 1);
}

/** Pays a chant's per-turn price and adds one charge. */
function tickChant(
    unit: CombatUnit,
    effect: CombatEffectInstance,
    events: CombatEvent[],
    random: CombatRandom,
): void {
    const chant = effect.chant;
    if (!chant) return;
    if (chant.charges <= 0) return;

    // The turn the chant would expire is its release turn: no further payment
    // and no further charge.
    if (effect.turns !== null && effect.turns - 1 <= 0) return;

    const cannotPayHp = chant.payHp > 0 && unit.currentHp <= chant.payHp;
    const cannotPayMana = chant.payMana > 0 && unit.currentMana < chant.payMana;
    if (cannotPayHp || cannotPayMana) {
        // A failed payment consumes the chant and every charge it held.
        effect.turns = 1;
        chant.charges = 0;
        return;
    }

    if (chant.payMana > 0) events.push(...changeResource(unit, 'mana', -chant.payMana));
    if (chant.payHp > 0) events.push(...changeResource(unit, 'hp', -chant.payHp));
    chant.charges = Math.min(chant.maxCharges, chant.charges + 1);
    // Unused random source kept for parity with other per-turn statuses.
    void random;
}

/** Releases a chant's stored charges into its targets. */
function releaseChant(
    unit: CombatUnit,
    effect: CombatEffectInstance,
    events: CombatEvent[],
    state?: Pick<CombatState, 'units'>,
    random: CombatRandom = Math.random,
): void {
    const chant = effect.chant;
    if (!chant || chant.charges <= 0 || chant.damagePerCharge <= 0) return;

    const power = Math.round(chant.damagePerCharge * chant.charges);
    for (const target of chantTargets(unit, effect, state)) {
        if (captureRuneReturn(target, power, 'damage', unit.id, chant.element ?? effect.elementId)) {
            continue;
        }
        events.push(...changeResource(target, 'hp', -power));
        recordRuneDamage(target, power);
        events.push(...interruptChantOnDamage(target, random));
    }
    chant.charges = 0;
}

/** Resolves a rune-store on expiry (`rune_of_restoration`, `rune_of_strength`). */
function resolveRuneStoreOnExpiry(
    unit: CombatUnit,
    effect: CombatEffectInstance,
    events: CombatEvent[],
    state?: Pick<CombatState, 'units'>,
): void {
    const store = effect.runeStore;
    if (!store || store.mode !== 'convert' || unit.status !== 'alive' || store.stored <= 0) return;

    const source = state?.units.find((candidate) => candidate.id === effect.sourceId);
    const side = source?.side ?? unit.side;
    let amount = Math.round(store.stored * store.conversionPercent / 100);
    if (store.outputCapPercent !== null) {
        amount = Math.min(amount, Math.round(effectiveStats(unit).maxHp * store.outputCapPercent / 100));
    }
    if (amount <= 0) return;

    if (store.healOrDamage && state) {
        const wounded = state.units
            .filter((candidate) => candidate.status === 'alive'
                && candidate.side === side
                && candidate.currentHp < effectiveStats(candidate).maxHp)
            .sort((a, b) => a.currentHp / Math.max(1, effectiveStats(a).maxHp)
                - b.currentHp / Math.max(1, effectiveStats(b).maxHp))[0];
        if (wounded) {
            events.push(...changeResource(wounded, 'hp', amount));
            return;
        }
    }

    const enemies = state
        ? state.units.filter((candidate) => candidate.status === 'alive' && candidate.side !== side)
        : [];
    const victim = enemies.sort((a, b) => a.currentHp - b.currentHp)[0];
    if (victim) events.push(...changeResource(victim, 'hp', -amount));
}

/** Pays and returns a stored swing when a return rune expires. */
function resolveRuneReturnOnExpiry(
    unit: CombatUnit,
    effect: CombatEffectInstance,
    events: CombatEvent[],
    state?: Pick<CombatState, 'units'>,
    random: CombatRandom = Math.random,
): void {
    const rune = effect.runeReturn;
    if (!rune || rune.stored <= 0) return;

    const { mana, stamina } = rune.payment;
    const canPay = unit.currentMana >= mana && unit.currentStamina >= stamina;
    const source = state?.units.find((candidate) => candidate.id === rune.storedSourceId) ?? null;
    const amount = Math.round(rune.stored * rune.percent / 100);

    if (rune.storedKind === 'status' && rune.storedEffect) {
        if (!canPay) {
            const applied = applyEffectToUnit(
                unit,
                rune.storedEffect,
                rune.storedSourceId ?? unit.id,
                rune.storedElement,
                random,
            );
            if (applied) events.push(applied);
            rune.stored = 0;
            return;
        }
        if (mana > 0) events.push(...changeResource(unit, 'mana', -mana));
        if (stamina > 0) events.push(...changeResource(unit, 'stamina', -stamina));
        const recipient = source?.status === 'alive' ? source : unit;
        const applied = applyEffectToUnit(
            recipient,
            rune.storedEffect,
            rune.storedSourceId ?? unit.id,
            rune.storedElement,
            random,
            rune.percent / 100,
        );
        if (applied) events.push(applied);
        rune.stored = 0;
        return;
    }

    if (!canPay) {
        // The caster could not afford the return: the original effect resolves
        // on them instead, at its original magnitude.
        events.push(...changeResource(unit, 'hp', rune.storedKind === 'heal' ? rune.stored : -rune.stored));
        rune.stored = 0;
        return;
    }

    if (mana > 0) events.push(...changeResource(unit, 'mana', -mana));
    if (stamina > 0) events.push(...changeResource(unit, 'stamina', -stamina));

    const recipient = source?.status === 'alive' ? source : unit;
    events.push(...changeResource(recipient, 'hp', rune.storedKind === 'heal' ? amount : -amount));
    rune.stored = 0;
}

/**
 * Decrements every timed effect on a unit, expiring the finished ones.
 *
 * A damaging status (`damage_per_turn`) pays out first, so a poison that kills
 * its host on the turn it ticks is recorded before the effect is reaped.
 *
 * The same tick pays what the effect owes its holder: `regen_per_turn` gives
 * the resources back, `self_upkeep` takes them, and `deferred_cost` is paid
 * once, on the turn after the effect landed.
 *
 * Duration is counted in *usable* turns, and the turn an effect lands on does
 * not count. Its first tick therefore pays without spending a turn, so a
 * self-applied three-turn buff still reads `3` on the following turn and runs
 * `3`, `2`, `1`. Later ticks spend a turn before paying; the tick that would
 * take the counter to zero reaps the effect unpaid instead.
 */
export function tickUnitEffects(
    unit: CombatUnit,
    random: CombatRandom = Math.random,
    state?: Pick<CombatState, 'units'>,
): CombatEvent[] {
    const events: CombatEvent[] = [];
    const remaining: CombatEffectInstance[] = [];
    // A tick-shed status (`rain`) may remove a sibling mid-sweep; those ids
    // are barred from the rebuilt status list, or the cleansing would undo itself.
    const shedThisTick = new Set<string>();

    for (const effect of unit.effects) {
        // The counter hit zero on the previous tick: the effect already lived its
        // last turn in full and is only waiting to be reaped below. It must not
        // pay its upkeep a second time on the way out.
        if (effect.turns !== null && effect.turns <= 0) {
            remaining.push(effect);
            continue;
        }

        // The turn a status lands on does not count against its duration: its
        // first tick pays in full without spending a turn, and only later ticks
        // decrement. The tick that would take the counter to zero reaps it
        // without paying again, so the visible count runs N, N-1, … 1.
        // A `turn_start` status ends as the turn opens and never spends a turn.
        if (effect.turns !== null && effect.expiresMode !== 'turn_start' && effect.durationUnit !== 'round') {
            if (!effect.hasTicked) {
                effect.hasTicked = true;
            } else {
                effect.turns -= 1;
                if (effect.turns <= 0) {
                    remaining.push(effect);
                    continue;
                }
            }
        }

        if (effect.damagePerTurn > 0 && effect.damageTiming !== 'turn_end') {
            // A variable DoT rolls its own `damage_variance` every tick, so a
            // rot can bite hard one turn and barely the next.
            const variance = effect.damagePerTurnVariance
                ? rollVariance(random, effect.damagePerTurnVariance, unitBagKey(unit.id, 'variance'))
                : 1;
            const amount = Math.max(
                1,
                Math.round(effect.damagePerTurn * Math.max(1, effect.stacks) * variance),
            );
            events.push(...changeResource(unit, 'hp', -amount));
        }

        // Fuel burns down by one stack at the start of the bearer's turn.
        if ((effect.decayPerTurn ?? 0) > 0) {
            effect.stacks = Math.max(0, effect.stacks - (effect.decayPerTurn ?? 0));
            if (effect.stacks <= 0) {
                events.push({ type: 'effect_expired', unitId: unit.id, effectId: effect.effectId });
                continue;
            }
        }

        // A seed (`blood_seed`, `mana_seed`) drains a share of a maximum pool
        // at the start of the bearer's turn and can feed its source.
        if (effect.drainPerTurn && random() < effect.drainPerTurn.chance) {
            const stats = effectiveStats(unit);
            const max = effect.drainPerTurn.resource === 'mana' ? stats.maxMana : stats.maxHp;
            const amount = Math.max(0, Math.round(max * effect.drainPerTurn.percentOfMax / 100));
            if (amount > 0) {
                events.push(...changeResource(unit, effect.drainPerTurn.resource, -amount));
                if (effect.drainPerTurn.healToSource && state) {
                    const source = state.units.find((candidate) => candidate.id === effect.sourceId);
                    if (source && source.status === 'alive') {
                        events.push(...(effect.drainPerTurn.resource === 'hp'
                            ? healResource(source, amount, effect.sourceId, effect.sourceId)
                            : changeResource(source, effect.drainPerTurn.resource, amount)));
                    }
                }
            }
        }

        if (effect.regenPerTurn) {
            events.push(...payResourceDelta(unit, effect.regenPerTurn, 1, effect.sourceId, effect.sourceId));
        }

        // A HoT authored as a percent of the holder's own maxima (`rain`-family
        // regen) pays against the *current* max, so buffs scale it along.
        if (effect.regenPerTurnPercent) {
            const percent = { ...effect.regenPerTurnPercent };
            if ((effect.regenBonusPerNegative ?? 0) > 0) {
                const negatives = unit.effects.filter((active) => active.polarity === 'negative').length;
                percent.hp = (percent.hp ?? 0) + negatives * (effect.regenBonusPerNegative ?? 0);
            }
            if ((effect.regenBonusPerDotPercent ?? 0) > 0) {
                const maxHp = Math.max(1, effectiveStats(unit).maxHp);
                const dotPerTurn = unit.effects.reduce(
                    (total, active) => total + Math.max(0, active.damagePerTurn),
                    0,
                );
                percent.hp = (percent.hp ?? 0)
                    + Math.floor((dotPerTurn / maxHp) * 10) * (effect.regenBonusPerDotPercent ?? 0);
            }
            events.push(...payPercentOfMaxDelta(
                unit,
                percent as CombatStatDelta,
                isHealBlocked(unit),
                effect.sourceId,
                effect.sourceId,
                effect.casterMatk ?? HEAL_REFERENCE_MATK,
            ));
        }

        // `cleansing_rain` picks one of the holder's pools at random and pays a
        // percent of its maximum into it.
        if ((effect.randomRegenPerTurnPercent ?? 0) > 0) {
            events.push(...payRandomResourcePercent(
                unit,
                effect.randomRegenPerTurnPercent ?? 0,
                random,
                isHealBlocked(unit),
                effect.sourceId,
                effect.sourceId,
                effect.casterMatk ?? HEAL_REFERENCE_MATK,
            ));
        }

        // `rain` sheds one named-polarity status per turn from its holder.
        if (effect.cleansePerTurn) {
            const shed = tickCleansePerTurn(unit, effect.cleansePerTurn);
            events.push(...shed);
            for (const event of shed) {
                if (event.type === 'effect_expired') shedThisTick.add(event.effectId);
            }
        }

        if (effect.chant) {
            tickChant(unit, effect, events, random);
        }

        if (effect.selfUpkeep) {
            events.push(...payResourceDelta(unit, effect.selfUpkeep, -1, effect.sourceId, effect.sourceId));
        }

        if (effect.deferredCost) {
            events.push(...payResourceDelta(unit, effect.deferredCost, -1, effect.sourceId, effect.sourceId));
            // The debt is paid once; the effect keeps living without it.
            remaining.push({ ...effect, deferredCost: null });
        } else {
            // A projectile-re-roll status (`Second Chance`) re-arms on every
            // one of its holder's turns, so its counter restarts here.
            remaining.push(
                effect.projectileReroll
                    ? { ...effect, projectileReroll: { ...effect.projectileReroll, used: 0 } }
                    : effect,
            );
        }
    }

    const expiring: CombatEffectInstance[] = [];
    const fossilized: CombatEffectInstance[] = [];
    for (const effect of remaining) {
        if (shedThisTick.has(effect.effectId)) continue;
        // A `turn_start` status ends the very moment its holder's turn begins
        // (`Updraft`); its turn is spent guarding, not counting.
        // Timed statuses spend their counter in the payout sweep above; by the
        // time they reach this loop a non-expired one has already been
        // decremented for this tick.
        const expires = effect.expiresMode === 'turn_start'
            || (effect.turns !== null && effect.turns <= 0);
        if (!expires) {
            expiring.push(effect);
            continue;
        }

        events.push({ type: 'effect_expired', unitId: unit.id, effectId: effect.effectId });

        // Vetus runes and chants resolve their stored payload as they end.
        if (effect.chant) releaseChant(unit, effect, events, state, random);
        resolveRuneStoreOnExpiry(unit, effect, events, state);
        resolveRuneReturnOnExpiry(unit, effect, events, state, random);

        // A status with a final price (`adrenaline`) pays it when it ends.
        events.push(...applyEndCost(unit, effect));

        // A field that expires untouched still bites whoever stood on it
        // (`blast_rush`, `grounding`).
        if ((effect.tripOnAction?.expireDamage ?? 0) > 0) {
            events.push(...changeResource(unit, 'hp', -(effect.tripOnAction?.expireDamage ?? 0)));
        }

        applyOnExpiryDamage(unit, effect, events, state);
        if (effect.fossilizeOnExpiry) fossilized.push(effect);

        if (effect.locksTarget && unit.lockedByEffectId === effect.effectId) {
            unit.lockedTargetId = null;
            unit.lockedByEffectId = null;
        }
    }

    unit.effects = expiring;

    // A petrify status that ends hardens into its fossil. This runs after the
    // new status list is installed so the fossil is not immediately swept away.
    for (const effect of fossilized) {
        applyFossilizeOnExpiry(unit, effect, random, events);
    }

    return events;
}

/**
 * Pays the statuses that resolve at the END of their bearer's turn.
 *
 * Burn (`damage_timing: turn_end`) damages after the action. Overheat gains a
 * stack and bursts at its threshold. The function does not decrement duration;
 * the start-of-turn tick owns that.
 */
export function tickTurnEndEffects(
    unit: CombatUnit,
    random: CombatRandom = Math.random,
): CombatEvent[] {
    const events: CombatEvent[] = [];
    const consumed: CombatEffectInstance[] = [];

    for (const effect of [...unit.effects]) {
        if (effect.damagePerTurn > 0 && effect.damageTiming === 'turn_end') {
            const amount = Math.max(
                1,
                Math.round(effect.damagePerTurn * Math.max(1, effect.stacks)),
            );
            events.push(...changeResource(unit, 'hp', -amount));
        }

        if ((effect.turnEndStacks ?? 0) > 0) {
            effect.stacks = Math.max(1, effect.stacks) + (effect.turnEndStacks ?? 0);
            const thresholdDown = unit.effects.reduce(
                (total, entry) => total + Math.max(0, entry.burstThresholdDown ?? 0),
                0,
            );
            const threshold = Math.max(2, (effect.burstAt ?? 0) - thresholdDown);
            if (effect.burstAt && effect.stacks >= threshold && effect.burst) {
                const burst = effect.burst;
                if (burst.damage > 0) {
                    events.push(...changeResource(unit, 'hp', -burst.damage));
                }
                if (burst.burnStacks > 0 && burst.burnTurns > 0) {
                    const burn = createBurnEffect(burst.burnStacks, burst.burnTurns);
                    const applied = applyEffectToUnit(unit, burn, effect.sourceId, effect.elementId, random);
                    if (applied) events.push(applied);
                }
                if (burst.pdefPercent > 0 && burst.turns > 0) {
                    const pdef: AttackEffect = {
                        effect_id: 'overheat_burst_pdef',
                        status_effect: 'Overheat Burst',
                        turns: burst.turns,
                        polarity: 'negative',
                        debuff: { physical_defense: burst.pdefPercent },
                    };
                    const applied = applyEffectToUnit(unit, pdef, effect.sourceId, effect.elementId, random);
                    if (applied) events.push(applied);
                }
                consumed.push(effect);
            }
        }

        if (effect.turnEndBurn && random() < effect.turnEndBurn.chance) {
            const burn = createBurnEffect(effect.turnEndBurn.burnStacks, effect.turnEndBurn.burnTurns);
            const applied = applyEffectToUnit(unit, burn, effect.sourceId, effect.elementId, random);
            if (applied) events.push(applied);
        }
    }

    if (consumed.length > 0) {
        unit.effects = unit.effects.filter((effect) => !consumed.includes(effect));
        for (const effect of consumed) {
            events.push({ type: 'effect_expired', unitId: unit.id, effectId: effect.effectId });
        }
    }

    return events;
}

/**
 * Drops every `round_end` status the moment a round wraps (`Gale Force` lasts
 * until the end of the round, whoever set it). Returns the `effect_expired`
 * events; the caller fires its own on-removal abilities with them.
 */
export function expireRoundBoundEffects(units: CombatUnit[]): CombatEvent[] {
    const events: CombatEvent[] = [];

    for (const unit of units) {
        const kept: CombatEffectInstance[] = [];
        const fossilized: CombatEffectInstance[] = [];
        for (const effect of unit.effects) {
            if (effect.expiresMode === 'round_end') {
                events.push({ type: 'effect_expired', unitId: unit.id, effectId: effect.effectId });
                events.push(...applyEndCost(unit, effect));
                applyOnExpiryDamage(unit, effect, events);
                if (effect.fossilizeOnExpiry) fossilized.push(effect);
                continue;
            }
            kept.push(effect);
        }
        unit.effects = kept;
        for (const effect of fossilized) {
            applyFossilizeOnExpiry(unit, effect, Math.random, events);
        }
    }

    return events;
}

/**
 * Advances every round-based status at the round boundary.
 *
 * A status applied during round R first ticks at the R+1 boundary, matching the
 * turn-based "the turn it lands does not count" rule. Round-based statuses are
 * skipped by {@link tickUnitEffects}'s own-turn decrement, so a fast bearer can
 * no longer burn a stun in half the real time. The per-turn damage/HoT of the
 * status still resolves on the bearer's own turn.
 */
export function tickRoundBasedEffects(
    units: CombatUnit[],
    random: CombatRandom = Math.random,
    state?: Pick<CombatState, 'units'>,
): CombatEvent[] {
    const events: CombatEvent[] = [];

    for (const unit of units) {
        const kept: CombatEffectInstance[] = [];
        const fossilized: CombatEffectInstance[] = [];
        for (const effect of unit.effects) {
            if (effect.durationUnit !== 'round' || effect.turns === null) {
                kept.push(effect);
                continue;
            }

            effect.turns -= 1;
            if (effect.turns > 0) {
                kept.push(effect);
                continue;
            }

            events.push({ type: 'effect_expired', unitId: unit.id, effectId: effect.effectId });
            if (effect.chant) releaseChant(unit, effect, events, state, random);
            resolveRuneStoreOnExpiry(unit, effect, events, state);
            resolveRuneReturnOnExpiry(unit, effect, events, state, random);
            events.push(...applyEndCost(unit, effect));

            if ((effect.tripOnAction?.expireDamage ?? 0) > 0) {
                events.push(...changeResource(unit, 'hp', -(effect.tripOnAction?.expireDamage ?? 0)));
            }

            applyOnExpiryDamage(unit, effect, events, state);
            if (effect.fossilizeOnExpiry) fossilized.push(effect);

            if (effect.locksTarget && unit.lockedByEffectId === effect.effectId) {
                unit.lockedTargetId = null;
                unit.lockedByEffectId = null;
            }
        }

        unit.effects = kept;
        for (const effect of fossilized) {
            applyFossilizeOnExpiry(unit, effect, random, events);
        }
    }

    return events;
}

/**
 * Drops the unit's `turn_end` statuses right after its action resolves
 * (`Ranged Veil` veils one lane until each veiled ally acts). Returns the
 * events; the caller fires its own on-removal abilities with them.
 */
export function expireTurnEndEffects(unit: CombatUnit): CombatEvent[] {
    const events: CombatEvent[] = [];
    const kept: CombatEffectInstance[] = [];
    const fossilized: CombatEffectInstance[] = [];

    for (const effect of unit.effects) {
        if (effect.expiresMode === 'turn_end') {
            events.push({ type: 'effect_expired', unitId: unit.id, effectId: effect.effectId });
            events.push(...applyEndCost(unit, effect));
            applyOnExpiryDamage(unit, effect, events);
            if (effect.fossilizeOnExpiry) fossilized.push(effect);
            continue;
        }
        kept.push(effect);
    }
    unit.effects = kept;
    for (const effect of fossilized) {
        applyFossilizeOnExpiry(unit, effect, Math.random, events);
    }

    return events;
}

/** Health the shield of one live status still holds, summed across statuses. */

/**
 * Removes every live effect matching `predicate`.
 *
 * Returns one `effect_expired` per removed status, matching `tickUnitEffects`,
 * so every removal path reads the same in the log. Identity-based selection means
 * two effects that share an `effectId` are never removed by accident.
 */
export function removeEffects(
    unit: CombatUnit,
    predicate: (effect: CombatEffectInstance) => boolean,
): CombatEvent[] {
    const removed = unit.effects.filter(predicate);
    if (removed.length === 0) return [];

    unit.effects = unit.effects.filter((effect) => !removed.includes(effect));
    return removed.map((effect) => ({
        type: 'effect_expired',
        unitId: unit.id,
        effectId: effect.effectId,
    }));
}

/** Removes one live effect by identity. */
export function removeEffect(unit: CombatUnit, effect: CombatEffectInstance): CombatEvent[] {
    return removeEffects(unit, (entry) => entry === effect);
}

/**
 * Removes every live status from a unit.
 *
 * Returns one `effect_expired` per status, matching `tickUnitEffects`, so the log
 * reads the same whether a status ended by time or by a cleanse.
 */
export function clearUnitEffects(unit: CombatUnit): CombatEvent[] {
    return removeEffects(unit, () => true);
}

/**
 * Removes the negative statuses of a unit — the curses, not the gifts.
 *
 * `count` removes at most that many, oldest first; `all` removes every one of
 * them. A `neutral` control status is never touched: a cleanse must not
 * silently delete a stun its own caster is subject to.
 */
export function cleanseEffects(
    unit: CombatUnit,
    options: { count?: number; all?: boolean; damageOverTimeOnly?: boolean } = {},
): CombatEvent[] {
    const removable = unit.effects.filter((effect) => (
        effect.polarity === 'negative'
        && (!options.damageOverTimeOnly || effect.damagePerTurn > 0)
    ));
    const chosen = options.all
        ? removable
        : removable.slice(0, Math.max(0, Math.floor(options.count ?? 0)));

    if (chosen.length === 0) return [];

    return removeEffects(unit, (effect) => chosen.includes(effect));
}

/**
 * Removes the positive statuses of a unit — the gifts, not the curses.
 *
 * `count` removes at most that many, oldest first; `all` removes every one of
 * them. `statusId` is the surgical option: it removes that one status, whatever
 * its polarity, and ignores the counts.
 */
export function dispelEffects(
    unit: CombatUnit,
    options: { count?: number; all?: boolean; statusId?: string } = {},
): CombatEvent[] {
    if (options.statusId) {
        const wantedKey = statusKey(options.statusId);
        if (!wantedKey) return [];
        return removeEffects(unit, (effect) => (
            statusKey(effect.effectId) === wantedKey || statusKey(effect.statusEffect) === wantedKey
        ));
    }

    const removable = unit.effects.filter((effect) => effect.polarity === 'positive');
    const chosen = options.all
        ? removable
        : removable.slice(0, Math.max(0, Math.floor(options.count ?? 0)));

    if (chosen.length === 0) return [];

    return removeEffects(unit, (effect) => chosen.includes(effect));
}

/** Whether a unit is blocked from being healed by anybody else. */
export function isHealBlocked(unit: CombatUnit): boolean {
    return unit.effects.some((effect) => effect.healBlock);
}

/** Whether a unit may not use skills. */
export function areSkillsPrevented(unit: CombatUnit): boolean {
    return unit.effects.some((effect) => effect.preventSkills);
}

/** Whether a unit cannot be chosen as a target. */
export function isUntargetable(unit: CombatUnit): boolean {
    // A phased boss is off-limits even if its lock status was somehow removed.
    if (unit.flags.bossPhased === true) return true;
    return unit.effects.some((effect) => effect.untargetable);
}

/** Whether a unit takes no health damage while a status holds it. */
export function isInvulnerable(unit: CombatUnit): boolean {
    return unit.effects.some((effect) => effect.invulnerable);
}

/** Whether a unit reflects the next hit it takes. */
export function hasCounter(unit: CombatUnit): boolean {
    return unit.effects.some((effect) => effect.counter);
}

/**
 * Extra damage a unit's live statuses grant against a wounded target.
 *
 * Effects such as Ruthless Hunt or Blood Moon carry the same
 * `bonus_vs_hp_below` spec a skill does; the strongest applicable one wins.
 */
export function bonusVsHpBelowFromEffects(unit: CombatUnit, hpFraction: number): number {
    let best = 1;

    for (const effect of unit.effects) {
        const spec = effect.bonusVsHpBelow;
        if (!spec) continue;
        if (hpFraction < spec.threshold) best = Math.max(best, spec.multiplier);
    }

    return best;
}

/** Chance (`0…1`) that confusion turns the unit's hostile action on its own side. */
export function confusionChance(unit: CombatUnit): number {
    let chance = 0;

    for (const effect of unit.effects) {
        if (effect.confuse) chance = Math.max(chance, effect.confusionChance ?? 0.5);
    }

    return chance;
}

/** Lifts every status that says a Lux attack can remove it. */
export function liftLuxCurses(unit: CombatUnit): CombatEvent[] {
    const lifted = unit.effects.filter((effect) => effect.removableByLux);
    if (lifted.length === 0) return [];

    unit.effects = unit.effects.filter((effect) => !effect.removableByLux);

    return lifted.map((effect) => ({
        type: 'effect_expired',
        unitId: unit.id,
        effectId: effect.effectId,
    }));
}

/**
 * Lifts every status the unit marks as expiring on a hit of `elementId`.
 *
 * The Wet conditions: ignis wipes the moisture off. This runs after a real
 * hit lands and reports one `effect_expired` per vanished status so the log
 * can narrate it.
 */
export function expireStatusesOnElementHit(
    unit: CombatUnit,
    elementId: string | null,
): CombatEvent[] {
    if (!elementId) return [];
    const wanted = elementId.trim().toLowerCase();
    if (!wanted) return [];

    const lifted = unit.effects.filter(
        (effect) => effect.expireOnElements?.some((entry) => entry.toLowerCase() === wanted),
    );
    const events: CombatEvent[] = lifted.map((effect) => ({
        type: 'effect_expired',
        unitId: unit.id,
        effectId: effect.effectId,
    }));
    if (lifted.length > 0) {
        const liftedIds = new Set(lifted.map((effect) => effect.effectId));
        unit.effects = unit.effects.filter((effect) => !liftedIds.has(effect.effectId));
    }

    // A stack status can also be washed down rather than removed outright
    // (`overheat` loses one stack to aqua/caeli).
    for (const effect of [...unit.effects]) {
        const amount = effect.washOnElements?.[wanted] ?? 0;
        if (amount <= 0) continue;
        effect.stacks = Math.max(0, effect.stacks - amount);
        if (effect.stacks <= 0) {
            unit.effects = unit.effects.filter((entry) => entry !== effect);
            events.push({ type: 'effect_expired', unitId: unit.id, effectId: effect.effectId });
        }
    }

    return events;
}

/**
 * The multiplier a unit's statuses impose on incoming damage of `damageType`
 * (`frost_mirror` halves physical while it lives). Compounds multiplicatively.
 */
export function damageChannelModulationFor(
    unit: CombatUnit | null | undefined,
    damageType: 'physical' | 'magical' | null | undefined,
): number {
    if (!unit || !damageType) return 1;
    let modulation = 1;

    for (const effect of unit.effects) {
        if (!effect.damageChannelModulation) continue;
        const factor = effect.damageChannelModulation[damageType];
        if (typeof factor === 'number' && Number.isFinite(factor)) modulation *= factor;
    }

    return modulation;
}

/**
 * Fires the unit's field traps as it acts: a `thin_ice` status rolls its slip
 * chance when the bearer performs a matching action, pays its damage and may
 * plant a punishment status (`Slipped`).
 */
export function applyActionTriggers(
    _state: { units: readonly CombatUnit[] },
    actor: CombatUnit,
    action: CombatAction,
    random: CombatRandom,
): CombatEvent[] {
    const events: CombatEvent[] = [];
    const spent: CombatEffectInstance[] = [];

    for (const effect of actor.effects) {
        const trap = effect.tripOnAction;
        if (!trap) continue;
        if (!trapActionsMatch(trap.actions, action.kind)) continue;
        if (trap.damageTypes?.length && !trap.damageTypes.includes(action.damageType)) continue;
        if (trap.maxTriggers !== null && trap.maxTriggers !== undefined
            && (trap.triggers ?? 0) >= trap.maxTriggers) {
            spent.push(effect);
            continue;
        }
        if (trap.chance < 1 && random() >= trap.chance) continue;

        if (trap.damage > 0) {
            events.push(...changeResource(actor, 'hp', -trap.damage));
        }

        if (trap.spawn && actor.status === 'alive'
            && !isImmuneToStatus(actor, trap.spawn.statusEffect ?? trap.spawn.effectId)) {
            const synthetic: AttackEffect = {
                effect_id: trap.spawn.effectId,
                status_effect: trap.spawn.statusEffect ?? '',
                turns: trap.spawn.turns,
                polarity: 'negative',
                ...(trap.spawn.preventActions ? { prevent_actions: trap.spawn.preventActions } : {}),
                ...(trap.spawn.debuff ? { debuff: trap.spawn.debuff as unknown as Record<string, number> } : {}),
            };
            const spawned = createEffectInstance(synthetic, effect.sourceId, effect.elementId, 1, 1, random);
            if (trap.spawn.canStack) {
                spawned.canStack = true;
                spawned.stacks = Math.max(1, trap.spawn.stacking?.initial ?? 1);
                const holder = actor.effects.find((active) => (
                    active.statusEffect
                    && spawned.statusEffect
                    && active.statusEffect.toLowerCase() === spawned.statusEffect.toLowerCase()
                ));
                if (holder) {
                    holder.stacks = Math.max(1, holder.stacks) + spawned.stacks;
                    if (spawned.turns !== null) {
                        const extend = trap.spawn.stacking?.extendTurns ?? 0;
                        holder.turns = Math.max(holder.turns ?? 0, spawned.turns) + extend;
                    }
                } else {
                    actor.effects.push(spawned);
                }
            } else {
                actor.effects.push(spawned);
            }
        }

        trap.triggers = (trap.triggers ?? 0) + 1;
        if (trap.maxTriggers !== null && trap.maxTriggers !== undefined
            && trap.triggers >= trap.maxTriggers) {
            spent.push(effect);
        }
    }

    if (spent.length > 0) {
        actor.effects = actor.effects.filter((effect) => !spent.includes(effect));
        for (const effect of spent) {
            events.push({ type: 'effect_expired', unitId: actor.id, effectId: effect.effectId });
        }
    }

    return events;
}

/** Renders whether an action kind matches a trap's authored action list. */
function trapActionsMatch(actions: readonly string[], kind: CombatAction['kind']): boolean {
    if (actions.includes(kind)) return true;
    const offensive = kind === 'skill' || kind === 'weapon';
    return offensive && actions.includes('attack');
}

/**
 * Fires the unit's live spend triggers: a `hangover` status charges its
 * bearer whenever it pays mana or stamina out, feeding the status's source.
 *
 * Called once per cost payment that actually spent a pool — one skill use is
 * one trigger, whatever mixture of mana and stamina its price was.
 */
export function applySpendTriggers(
    state: { units: readonly CombatUnit[] },
    unit: CombatUnit,
    spend: Partial<Record<CombatResourceId, number>> = {},
): CombatEvent[] {
    const events: CombatEvent[] = [];
    const consumed: CombatEffectInstance[] = [];

    for (const effect of unit.effects) {
        const trigger = effect.spendTrigger;
        if (trigger) {
            if (trigger.damage > 0) {
                events.push(...changeResource(unit, 'hp', -trigger.damage));
            }
            if (trigger.healToSource > 0) {
                const source = state.units.find((candidate) => candidate.id === effect.sourceId);
                if (source && source.status === 'alive') {
                    events.push(...changeResource(source, 'hp', trigger.healToSource));
                }
            }
        }

        const steal = effect.spendSteal;
        if (steal) {
            const spent = Math.max(0, spend[steal.resource] ?? 0);
            if (spent > 0) {
                const source = state.units.find((candidate) => candidate.id === effect.sourceId);
                if (source && source.status === 'alive') {
                    const wanted = steal.amount > 0
                        ? steal.amount
                        : Math.round(spent * steal.percent);
                    const amount = steal.max > 0
                        ? Math.min(steal.max, wanted)
                        : wanted;
                    if (amount > 0) {
                        events.push(...changeResource(source, steal.resource, amount));
                    }
                }
                // A stolen spend is a one-shot debt: the status is spent.
                consumed.push(effect);
            }
        }
    }

    if (consumed.length > 0) {
        unit.effects = unit.effects.filter((effect) => !consumed.includes(effect));
        for (const effect of consumed) {
            events.push({ type: 'effect_expired', unitId: unit.id, effectId: effect.effectId });
        }
    }

    return events;
}

/**
 * Damage channels a status shields its holder from.
 *
 * A live `damage_immunities` effect (`divine_protection`) makes the holder
 * immune to the named channel while the effect lasts; the immunity dies with
 * the effect.
 */
export function isImmuneToDamageType(unit: CombatUnit, damageType: DamageType): boolean {
    return unit.effects.some(
        (effect) => effect.damageImmunities?.includes(damageType) ?? false,
    );
}

/** The focus status — a `locks_target` effect — that is live on the unit. */
export function grantedLockEffect(unit: CombatUnit): CombatEffectInstance | null {
    return unit.effects.find((effect) => effect.locksTarget) ?? null;
}

/**
 * The unit id the holder is currently locked onto, or `null` when unlocked.
 *
 * The lock is grown, not cast: a fresh focus status has no target yet, and the
 * first enemy a damaging action reaches claims it. The claim is remembered on
 * the unit, validated here against the status that caused it, so a renewed
 * buff keeps the same foe in focus and an expired one releases it.
 */
export function liveTargetLockId(unit: CombatUnit): string | null {
    const lock = grantedLockEffect(unit);
    if (!lock || unit.lockedByEffectId !== lock.effectId) return null;

    return unit.lockedTargetId ?? null;
}

/** Pins the holder's focus onto a target when the status has none yet. */
export function claimTargetLock(unit: CombatUnit, targetId: string): void {
    const lock = grantedLockEffect(unit);
    if (!lock || unit.lockedByEffectId === lock.effectId) return;

    unit.lockedTargetId = targetId;
    unit.lockedByEffectId = lock.effectId;
}

/**
 * Inverts the holder's gift statuses: each buff becomes an equal debuff and
 * the status turns into a curse (`Solar Exorcism`).
 *
 * The inversion survives the effect's own turns, so a wasted buff hurts for as
 * long as it had left to live — and a cleanse can now take it off.
 */
export function invertBuffsOn(unit: CombatUnit): CombatEvent[] {
    const events: CombatEvent[] = [];

    for (const effect of unit.effects) {
        if (effect.polarity !== 'positive') continue;
        if (!effect.buff && !effect.debuff) continue;

        const buff = effect.debuff;
        const debuff = effect.buff;
        effect.buff = buff;
        effect.debuff = debuff;
        effect.polarity = 'negative';
        events.push({
            type: 'effect_applied',
            unitId: unit.id,
            effectId: effect.effectId,
            statusEffect: effect.statusEffect,
            turns: effect.turns,
        });
    }

    return events;
}

