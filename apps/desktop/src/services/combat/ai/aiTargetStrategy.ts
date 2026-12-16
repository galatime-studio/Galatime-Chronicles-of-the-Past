/**
 * Lane strategy — what breaking the enemy front line is worth.
 *
 * The per-hit expectation already prices the flat rear-line accuracy penalty, so
 * the AI knows a rear aim is a worse shot. What it cannot see is the *board*
 * change: while the enemy front line holds, every rear unit sits behind that
 * penalty and out of short reach, and killing the last front unit forces a
 * promotion (`promoteRearLines`) that puts the whole rear line in the open —
 * which also merges the lanes for every `enemies_lane` action.
 *
 * So a damaging candidate earns a bonus from three honest factors: how much of
 * its own damage goes into the enemy front line, how much of the enemy health
 * pool is still hiding behind that line, and how much the promotion would raise
 * the actor's damage rate on those rear units.
 *
 * No horizon gate: the fight-length estimate is far too optimistic to decide a
 * lane plan (a 30-round fight reads as five rounds), and the term limits itself
 * anyway — a rear line that is nearly dead, or a front line the actor can barely
 * hurt, scores close to nothing. Enemy healing and buffs while the front is being
 * ground down are deliberately not priced.
 *
 * Bounded on purpose: a handful of actions, one derived board, and rates that are
 * memoised per decision.
 */

import { AI_TARGET_STRATEGY_ACTION_LIMIT } from '../../../constants/AiConstants';
import type { AiCandidate, AiDecisionContext } from '../../../types/AiType';
import type { CombatUnit } from '../../../types/CombatType';
import { clamp } from '../../../utils/combatUtils';
import { boardIndexOf } from './aiBoardIndex';
import { candidateTargetUnits } from './aiCandidates';
import { expectedDamageFor } from './aiImpacts';

const promotedCache = new WeakMap<AiDecisionContext, AiDecisionContext | null>();
const rateCache = new WeakMap<AiDecisionContext, { before: number; after: number }>();

/**
 * How much a candidate helps break the enemy front line, in `[0, 1]`.
 *
 * `0` for anything that does not deal damage, for a board with no rear line left
 * to expose, and for a candidate that cannot hurt the front line at all (immunity).
 */
export function frontLineBreakBonus(context: AiDecisionContext, candidate: AiCandidate): number {
    if (!candidate.action.dealsDamage) return 0;

    const { actor } = context;
    const enemies = context.state.units.filter(
        (unit) => unit.status === 'alive' && unit.side !== actor.side,
    );
    const front = enemies.filter((unit) => unit.line === 'front');
    const rear = enemies.filter((unit) => unit.line === 'rear');
    if (front.length === 0 || rear.length === 0) return 0;

    let frontDamage = 0;
    let rearDamage = 0;
    for (const target of candidateTargetUnits(context, candidate)) {
        if (target.status !== 'alive' || target.side === actor.side) continue;
        const expected = expectedDamageFor(context, candidate.action, target);
        if (target.line === 'front') frontDamage += expected;
        else rearDamage += expected;
    }
    if (frontDamage <= 0) return 0;

    const promoted = promotedContext(context);
    if (!promoted) return 0;

    const { before, after } = rearDamageRates(context, promoted, rear);
    if (after <= before) return 0;

    const frontShare = frontDamage / (frontDamage + rearDamage);
    const rearHpShare = rear.reduce((sum, unit) => sum + unit.currentHp, 0)
        / Math.max(1, enemies.reduce((sum, unit) => sum + unit.currentHp, 0));
    // The share of the actor's post-promotion rear damage that the lanes are
    // currently taxing away.
    const uplift = clamp((after - before) / after, 0, 1);

    return clamp(frontShare * rearHpShare * uplift, 0, 1);
}

/**
 * The same board after the enemy front line breaks: every living enemy rear unit
 * steps into the front line.
 *
 * Slots are left untouched — only the line matters to reach and accuracy, which
 * is all this board is used for. `null` when there is no rear unit to promote.
 */
function promotedContext(context: AiDecisionContext): AiDecisionContext | null {
    const cached = promotedCache.get(context);
    if (cached !== undefined) return cached;

    const actorSide = context.actor.side;
    const promotes = (unit: CombatUnit) => (
        unit.status === 'alive' && unit.side !== actorSide && unit.line === 'rear'
    );
    if (!context.state.units.some(promotes)) {
        promotedCache.set(context, null);
        return null;
    }

    const units = context.state.units.map((unit) => (
        promotes(unit) ? { ...unit, line: 'front' as const } : unit
    ));
    const derived: AiDecisionContext = { ...context, state: { ...context.state, units } };
    promotedCache.set(context, derived);
    return derived;
}

/**
 * The actor's best expected damage on the living rear units, now and once they are
 * promoted, memoised per decision.
 *
 * Only the rear units are counted so the two boards stay comparable, and reach
 * counts: an action that cannot touch a rear unit at all now contributes nothing
 * before and its whole expectation after. Costs are deliberately not gated — this
 * prices what the lane change unlocks, not this turn's budget.
 */
function rearDamageRates(
    context: AiDecisionContext,
    promoted: AiDecisionContext,
    rear: readonly CombatUnit[],
): { before: number; after: number } {
    const cached = rateCache.get(context);
    if (cached !== undefined) return cached;

    const { actor } = context;
    const currentIndex = boardIndexOf(context);
    const promotedIndex = boardIndexOf(promoted);
    let before = 0;
    let after = 0;
    let priced = 0;

    for (const action of actor.actions) {
        if (!action.dealsDamage) continue;
        if (priced >= AI_TARGET_STRATEGY_ACTION_LIMIT) break;
        priced += 1;

        const legalNow = currentIndex.legalTargetIds(actor, action);
        const legalAfter = promotedIndex.legalTargetIds(actor, action);

        let now = 0;
        let later = 0;
        for (const unit of rear) {
            if (legalNow.includes(unit.id)) now += expectedDamageFor(context, action, unit);
            if (legalAfter.includes(unit.id)) {
                later += expectedDamageFor(promoted, action, promotedIndex.unit(unit.id) ?? unit);
            }
        }
        if (now > before) before = now;
        if (later > after) after = later;
    }

    const rates = { before, after };
    rateCache.set(context, rates);
    return rates;
}
