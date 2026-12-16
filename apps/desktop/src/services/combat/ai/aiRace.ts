/**
 * Terminal-race pricing for self-healing.
 *
 * The Utility score can say that a mend restores health, but not whether those
 * hit points change the result. A last survivor at 5% HP can keep casting a
 * 15% heal every cooldown while the enemy is nowhere near dead: each cast buys
 * a few turns, spends the mana that could have been damage, and only postpones
 * the loss. The same mend is correct when the extra turns are enough to finish
 * the enemy.
 *
 * This is a bounded multiplier on the `heal_self` consideration, not a new
 * weight: it is a terminal read of the board, not a learnable preference, and
 * a fifteenth weight would break the existing training-vector shape. The ally
 * half is deliberately exempt: saving another unit keeps that unit's output in
 * the fight, which the side-pool race cannot see.
 */

import { AI_RACE_HEAL_PENALTY } from '../../../constants/AiConstants';
import type { AiCandidate, AiDecisionContext } from '../../../types/AiType';
import type { AiSituationUnit } from '../../../types/AiSituationType';
import { boardIndexOf } from './aiBoardIndex';
import { estimateHealing } from './aiHealing';

/**
 * `1` for a fight the actor's side is winning, and for a mend that buys enough
 * turns to finish the enemy. Otherwise {@link AI_RACE_HEAL_PENALTY}.
 */
export function selfHealRacePenalty(
    context: AiDecisionContext,
    candidate: AiCandidate,
): number {
    if (!candidate.action.heals) return 1;

    const { situation, actor } = context;
    if (!situation) return 1;

    const allyDamagePerRound = situation.horizon.allyDamagePerRound;
    const enemyDamagePerRound = situation.horizon.enemyDamagePerRound;
    if (allyDamagePerRound <= 0 || enemyDamagePerRound <= 0) return 1;

    const allyPool = poolHp(situation.allies);
    const enemyPool = poolHp(situation.enemies);
    if (enemyPool <= 0) return 1;

    const turnsToKill = enemyPool / allyDamagePerRound;
    const turnsToDie = allyPool / enemyDamagePerRound;
    if (turnsToKill <= turnsToDie) return 1;

    const maxHp = Math.max(1, boardIndexOf(context).statsOf(actor).maxHp);
    const missing = Math.max(0, maxHp - actor.currentHp);
    if (missing <= 0) return 1;

    const healed = Math.min(
        estimateHealing(candidate.action, actor, actor, context.state.units),
        missing,
    );
    if (healed <= 0) return 1;

    const turnsToDieAfter = (allyPool + healed) / enemyDamagePerRound;
    return turnsToDieAfter >= turnsToKill ? 1 : AI_RACE_HEAL_PENALTY;
}

function poolHp(units: readonly AiSituationUnit[]): number {
    return units.reduce(
        (total, unit) => total + (unit.isAlive ? unit.hp + unit.shieldFraction * unit.maxHp : 0),
        0,
    );
}
