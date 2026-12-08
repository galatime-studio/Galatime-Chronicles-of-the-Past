/**
 * Resource pacing — the patience the one-ply score cannot see.
 *
 * The `rest` consideration prices a pool that is low *now*. It cannot see that
 * the idle regen ladder grows (Fibonacci), so the chip that is affordable today
 * can be worth several times less than the hit two idle turns would buy: a unit
 * with 4 mana either throws the weakest thing it owns or banks the turn and
 * reaches its real attack.
 *
 * For a `rest` or `defend` candidate this simulates up to
 * {@link AI_PACING_MAX_IDLE_TURNS} idle turns on the real ladder, prices the best
 * damaging action those turns unlock against the best one available right now,
 * and discounts the wait by how much fight is left. The result is a `[0, 1]`
 * bonus in decisive hits, added next to the planner's own second ply — it is a
 * lookahead, not a preference, so it is never a learnable weight.
 *
 * Bounded on purpose: a handful of actions, at most two idle turns, and no board
 * simulation, so the choice stays explainable.
 */

import {
    AI_DAMAGE_REFERENCE_FRACTION,
    AI_FUTURE_REFERENCE_ROUNDS,
    AI_PACING_ACTION_LIMIT,
    AI_PACING_MAX_IDLE_TURNS,
} from '../../../constants/AiConstants';
import type { AiCandidate, AiDecisionContext } from '../../../types/AiType';
import type { CombatUnit } from '../../../types/CombatType';
import { clamp } from '../../../utils/combatUtils';
import { effectiveStats } from '../effectResolver';
import { idleRegenAmount } from '../resourceRegen';
import { legalTargetIds } from '../targetResolver';
import { effectiveActionCost } from '../weaponEffects';
import { expectedDamageFor } from './aiImpacts';
import { estimateThreatAgainst } from './aiThreat';

/**
 * How much idling now is worth, in decisive hits.
 *
 * `0` for every action that is not an idle turn, for a unit about to fall (it
 * has no patience to spend), and for a kit whose best option does not improve by
 * waiting — which is the common case, so most decisions never pay for this.
 */
export function pacingPlanBonus(context: AiDecisionContext, candidate: AiCandidate): number {
    const { action } = candidate;
    if (action.kind !== 'rest' && action.kind !== 'defend') return 0;

    const { actor } = context;
    if (estimateThreatAgainst(context, actor) >= actor.currentHp) return 0;

    const stats = effectiveStats(actor);
    const bestNow = bestDamageFraction(context, actor, actor.currentMana, actor.currentStamina);
    const roundsLeft = Math.max(
        1,
        context.situation?.horizon.roundsToFinish ?? AI_FUTURE_REFERENCE_ROUNDS,
    );

    let best = 0;
    for (let idleTurns = 1; idleTurns <= AI_PACING_MAX_IDLE_TURNS; idleTurns += 1) {
        // A rest is one extra ladder step on the turn it is taken (the resolver
        // advances the streak and pays it); a brace only banks the turn-start
        // tick the next turn already owes.
        const steps = idleTurns * (action.kind === 'rest' ? 2 : 1);
        const mana = poolAfterIdle(stats.maxMana, actor.currentMana, actor.resourceIdleTurns.mana, steps);
        const stamina = poolAfterIdle(
            stats.maxStamina,
            actor.currentStamina,
            actor.resourceIdleTurns.stamina,
            steps,
        );

        const unlocked = bestDamageFraction(context, actor, mana, stamina);
        const gain = unlocked - bestNow;
        if (gain <= 0) continue;

        // Waiting spends `idleTurns` of the fight: cheap while the fight still
        // runs, worthless when it is about to end either way.
        const value = (gain / AI_DAMAGE_REFERENCE_FRACTION) * (roundsLeft / (roundsLeft + idleTurns));
        if (value > best) best = value;
    }

    return clamp(best, 0, 1);
}

/** What a pool holds after `steps` more idle regen steps, capped at its maximum. */
function poolAfterIdle(max: number, current: number, streak: number, steps: number): number {
    if (max <= 0) return current;

    let total = current;
    for (let step = 1; step <= steps; step += 1) {
        total += idleRegenAmount(max, streak + step);
    }
    return Math.min(max, total);
}

/**
 * Health-bar fraction the best affordable damaging action would take off the
 * enemy side, summed over the targets it can legally reach.
 *
 * Costs and cooldowns gate the action here (an unaffordable or cooling-down
 * option is not an option), reach and accuracy come from the same expectation
 * the considerations use, and an immune target contributes nothing.
 */
function bestDamageFraction(
    context: AiDecisionContext,
    actor: CombatUnit,
    mana: number,
    stamina: number,
): number {
    let best = 0;
    let priced = 0;

    for (const action of actor.actions) {
        if (!action.dealsDamage) continue;
        if (action.kind !== 'skill' && action.kind !== 'weapon') continue;
        if (priced >= AI_PACING_ACTION_LIMIT) break;
        priced += 1;

        if ((actor.cooldowns[action.id] ?? 0) > 0) continue;

        const cost = effectiveActionCost(actor, action);
        if (cost.mana > mana || cost.stamina > stamina || cost.hp > actor.currentHp) continue;

        let fraction = 0;
        for (const targetId of legalTargetIds(context.state, actor, action)) {
            const target = context.state.units.find((unit) => unit.id === targetId);
            if (!target || target.status !== 'alive' || target.side === actor.side) continue;
            fraction += expectedDamageFor(context, action, target)
                / Math.max(1, effectiveStats(target).maxHp);
        }

        if (fraction > best) best = fraction;
    }

    return best;
}
