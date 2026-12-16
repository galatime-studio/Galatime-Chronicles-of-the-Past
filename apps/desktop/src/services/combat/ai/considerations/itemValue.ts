/**
 * `item` — using a combat item from the inventory.
 *
 * `inventory` is now a real candidate source: one candidate exists per usable
 * item and legal target. This consideration is deliberately conservative about
 * healing: a potion at full health is worth nothing, so the AI does not burn
 * its stock before it is needed.
 */

import { AI_EFFECT_REFERENCE, AI_HEAL_REFERENCE_FRACTION } from '../../../../constants/AiConstants';
import type { AiConsideration, AiDecisionContext } from '../../../../types/AiType';
import type { CombatUnit } from '../../../../types/CombatType';
import type { ItemEffect, ItemResourceId } from '../../../../types/InventoryType';
import { clamp } from '../../../../utils/combatUtils';
import { boardIndexOf } from '../aiBoardIndex';
import { getItemDefinition } from '../../../inventory/itemService';
import { resolveItemTargets } from '../../../inventory/itemTargetResolver';
import { threatFrom } from '../aiThreat';

export const itemValue: AiConsideration = {
    id: 'item',
    evaluate(context, candidate) {
        if (!candidate.itemId || candidate.action.kind !== 'inventory') return 0;

        const item = getItemDefinition(candidate.itemId);
        if (!item) return 0;

        const explicitTarget = candidate.targetId
            ? boardIndexOf(context).unit(candidate.targetId) ?? null
            : null;

        let total = 0;
        for (const effect of item.effects) {
            const rule = effect.target ?? item.target;
            const targets = resolveItemTargets(context.state, context.actor, rule, explicitTarget);
            for (const target of targets) {
                total += scoreEffect(context, target, effect);
            }
        }

        return clamp(total, 0, 1);
    },
};

/** Scores one item effect on one resolved target. */
function scoreEffect(context: AiDecisionContext, target: CombatUnit, effect: ItemEffect): number {
    const actor = context.actor;
    const index = boardIndexOf(context);

    switch (effect.type) {
        case 'restore': {
            const amount = effect.amountMax === undefined
                ? effect.amount
                : (effect.amount + effect.amountMax) / 2;
            return restoreValue(context, actor, target, effect.resource, amount);
        }
        case 'restore_percent': {
            const max = poolMax(context, target, effect.resource);
            return restoreValue(context, actor, target, effect.resource, max * effect.amountPercent / 100);
        }
        case 'damage': {
            const maxHp = Math.max(1, index.statsOf(target).maxHp);
            const value = clamp(effect.amount / maxHp, 0, 1);
            return target.side === actor.side ? -value : value;
        }
        case 'drain': {
            const maxHp = Math.max(1, index.statsOf(target).maxHp);
            const damage = clamp(effect.amount / maxHp, 0, 1);
            if (target.side === actor.side) return -damage;
            const actorMax = Math.max(1, index.statsOf(actor).maxHp);
            const actorMissing = 1 - actor.currentHp / actorMax;
            const heal = (effect.amount * (effect.drainPercent ?? 100) / 100) / actorMax;
            return damage + clamp(heal, 0, 1) * (0.25 + 0.75 * clamp(actorMissing, 0, 1));
        }
        case 'status': {
            const turns = effect.turns ?? 3;
            const maxHp = Math.max(1, index.statsOf(target).maxHp);
            const dot = (effect.damagePerTurn ?? 0) * turns / maxHp;
            const buff = statMagnitude(effect.buff);
            const debuff = statMagnitude(effect.debuff);
            const ally = target.side === actor.side;
            const favorable = ally ? buff : debuff;
            const unfavorable = ally ? debuff : buff;
            return clamp(favorable - unfavorable + (ally ? -dot : dot), 0, 1);
        }
        case 'revive': {
            if (target.status === 'alive') return 0;
            return reviveValue(context, target, effect);
        }
        case 'cleanse': {
            const negative = target.effects.filter((entry) => entry.polarity === 'negative').length;
            return clamp(negative / 3 * 0.4, 0, 1);
        }
        case 'mystery':
            return 0.15;
        default:
            return 0;
    }
}

/**
 * What bringing one unit back is worth to the team.
 *
 * A revive is not a heal with a larger number: it returns the unit's whole kit
 * and its share of the party's output. The score reads the fallen unit's expected
 * output against the side's total, the health it comes back with, how many allies
 * are already down, and the fight's horizon. A resurrection in a fight that ends
 * next round is worth much less than restoring the team's main damage dealer for a
 * long fight, even though both put the same body back on the board.
 */
function reviveValue(
    context: AiDecisionContext,
    target: CombatUnit,
    effect: Extract<ItemEffect, { type: 'revive' }>,
): number {
    const actor = context.actor;
    const allies = context.state.units.filter((unit) => unit.side === actor.side);
    const livingAllies = allies.filter((unit) => unit.status === 'alive');
    const fallenCount = allies.length - livingAllies.length;
    const fallenShare = allies.length > 0 ? fallenCount / allies.length : 0;

    // `threatFrom` only reads authored actions and reach, so a defeated unit's kit
    // can still be priced. It is the same output read the rest of the AI uses.
    const enemy = context.state.units.find(
        (unit) => unit.side !== actor.side && unit.status === 'alive',
    );
    let fallenThreat = 0;
    let teamThreat = 0;
    if (enemy) {
        fallenThreat = threatFrom(context, target, enemy);
        teamThreat = allies.reduce(
            (total, unit) => total + threatFrom(context, unit, enemy),
            0,
        );
    }
    const threatShare = teamThreat > 0 ? clamp(fallenThreat / teamThreat, 0, 1) : 0;

    const restoredShare = clamp(effect.amountPercent / 100, 0, 1);

    // A revived body is worth its kit first and the health it returns with second.
    // The base keeps a support unit useful even when its authored damage is low.
    const kitValue = 0.7 + 0.15 * threatShare + 0.15 * restoredShare;

    // More teammates down means the return matters more. One fallen ally among
    // two is already a real loss, not a rounding error.
    const teamNeed = 0.85 + 0.15 * clamp(fallenShare, 0, 1);

    // Do not spend the turn on a resurrection the fight no longer needs. This is
    // the same horizon the effect layer uses; without a snapshot (unit tests and
    // older callers) the authored value is used untouched.
    const horizonScale = context.situation
        ? clamp(0.45 + 0.55 * (context.situation.horizon.roundsToFinish - 1) / 3, 0.45, 1)
        : 1;

    return clamp(kitValue * teamNeed * horizonScale, 0, 1);
}

/** Missing-pool-aware restore value; a full pool receives nothing. */
function restoreValue(
    context: AiDecisionContext,
    actor: CombatUnit,
    target: CombatUnit,
    resource: ItemResourceId,
    amount: number,
): number {
    const max = poolMax(context, target, resource);
    const current = poolCurrent(target, resource);
    if (max <= 0 || amount <= 0 || current >= max) return 0;

    const missing = 1 - current / max;
    const healed = Math.min(amount, max - current);
    const reference = Math.max(1, max * AI_HEAL_REFERENCE_FRACTION);
    const value = clamp(healed / reference, 0, 1) * (0.25 + 0.75 * clamp(missing, 0, 1));
    return target.side === actor.side ? value : -value;
}

function poolMax(context: AiDecisionContext, target: CombatUnit, resource: ItemResourceId): number {
    const stats = boardIndexOf(context).statsOf(target);
    if (resource === 'hp') return Math.max(1, stats.maxHp);
    if (resource === 'mana') return Math.max(1, stats.maxMana);
    return Math.max(1, stats.maxStamina);
}

function poolCurrent(target: CombatUnit, resource: ItemResourceId): number {
    if (resource === 'hp') return target.currentHp;
    if (resource === 'mana') return target.currentMana;
    return target.currentStamina;
}

/** Flat stat change as a fraction of one "full" authored effect. */
function statMagnitude(delta: Record<string, number> | null | undefined): number {
    if (!delta) return 0;
    let total = 0;
    for (const value of Object.values(delta)) total += Math.abs(value);
    return clamp(total / AI_EFFECT_REFERENCE, 0, 1);
}
