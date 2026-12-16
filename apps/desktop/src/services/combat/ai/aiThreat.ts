/**
 * Threat estimation — the AI's "foresight" without simulating anything.
 *
 * Rather than replaying the next round, it reuses the maths the HUD already
 * trusts: how many turns each enemy will take (the same bank-and-carry
 * arithmetic `planTurnOrder` uses) times the best hit that enemy can legally
 * land. The result is memoised per decision context, so a consideration can ask
 * for it freely.
 */

import { SPEED_PER_TURN } from '../../../constants/CombatConstants';
import type { AiDecisionContext } from '../../../types/AiType';
import type { CombatUnit } from '../../../types/CombatType';
import { isActionPrevented } from '../effectResolver';
import { attackerContext, expectedDamageFor } from './aiImpacts';
import { boardIndexOf, type AiBoardIndex } from './aiBoardIndex';

const threatCache = new WeakMap<AiDecisionContext, Map<string, number>>();
const threatPairCache = new WeakMap<AiDecisionContext, Map<string, number>>();

/** Turns a unit is expected to take in the round it is about to play. */
function turnsNextRound(
    context: AiDecisionContext,
    unit: CombatUnit,
    index: AiBoardIndex,
): number {
    const total = (context.state.turnGauges[unit.id] ?? 0) + Math.max(0, index.statsOf(unit).speed);
    return Math.max(1, Math.floor(total / SPEED_PER_TURN));
}

/**
 * Damage one enemy is expected to land on `defender` over the next round.
 *
 * Mirrors `planTurnOrder`'s turn count and the damage chain's expectation, and
 * reads the hit through the attacker's own context so its aim modifier, the
 * defender's evasion and the rear-line accuracy penalty are all priced exactly
 * like the real hit — a threat read that ignored the lines made the rear line
 * look safer to attack than it is. Actions the attacker is currently forbidden
 * to use are skipped: a warded boss is not a threat just because its sheet still
 * lists a weapon.
 */
export function threatFrom(
    context: AiDecisionContext,
    attacker: CombatUnit,
    defender: CombatUnit,
): number {
    let byPair = threatPairCache.get(context);
    if (!byPair) {
        byPair = new Map();
        threatPairCache.set(context, byPair);
    }
    const pairKey = `${attacker.id}::${defender.id}`;
    const cached = byPair.get(pairKey);
    if (cached !== undefined) return cached;

    const index = boardIndexOf(context);
    const turns = turnsNextRound(context, attacker, index);
    const asAttacker = attackerContext(context, attacker);
    const prevented = index.preventedKindsOf(attacker);
    let bestHit = 0;

    for (const action of attacker.actions) {
        if (!action.dealsDamage) continue;
        if (isActionPrevented(action, prevented)) continue;
        if (!index.legalTargetIds(attacker, action).includes(defender.id)) continue;

        const expected = expectedDamageFor(asAttacker, action, defender);
        if (expected > bestHit) bestHit = expected;
    }

    const threat = turns * bestHit;
    byPair.set(pairKey, threat);
    return threat;
}

/** Total damage the opposing side is expected to land on `defender` next round. */
export function estimateThreatAgainst(
    context: AiDecisionContext,
    defender: CombatUnit,
): number {
    let byUnit = threatCache.get(context);
    if (!byUnit) {
        byUnit = new Map();
        threatCache.set(context, byUnit);
    }

    const cached = byUnit.get(defender.id);
    if (cached !== undefined) return cached;

    let total = 0;
    for (const enemy of context.state.units) {
        if (enemy.status !== 'alive' || enemy.side === defender.side) continue;
        total += threatFrom(context, enemy, defender);
    }

    byUnit.set(defender.id, total);
    return total;
}
