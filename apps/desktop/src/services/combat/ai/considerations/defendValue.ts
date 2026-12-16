/**
 * `defend` — the worth of bracing when the kit is running dry.
 *
 * The engine removes `DEFEND_DAMAGE_REDUCTION` of incoming damage while bracing,
 * so this scores the avoided portion of next round's threat as a fraction of the
 * unit's health. Bracing is also the decider's floor: it is always legal, so a
 * unit with nothing better to do can still move the fight on.
 *
 * Its *impact* is gated by resource pressure: a unit with healthy mana and
 * stamina is expected to spend the turn on its kit, not to turtle. As either
 * pool falls toward the rest threshold the avoided damage matters more, because
 * the unit cannot afford its real options.
 *
 * It is also gated by lethality and wounds. The threat estimate is an upper
 * bound, so a fight against many enemies made the avoided share saturate and a
 * healthy unit braced every turn while its resources drained. Only a round that
 * would actually kill the unit pays in full; otherwise the mitigation is
 * speculation and is discounted hard.
 */

import {
    AI_BRACE_HP_FRACTION,
    AI_BRACE_SPECULATION,
    AI_THREAT_REALISM_DISCOUNT,
    AI_WOUNDED_SURVIVAL_URGENCY,
} from '../../../../constants/AiConstants';
import { DEFEND_DAMAGE_REDUCTION } from '../../../../constants/CombatConstants';
import type { AiConsideration } from '../../../../types/AiType';
import { clamp } from '../../../../utils/combatUtils';
import { unitHpFraction } from '../../effectResolver';
import { boardIndexOf } from '../aiBoardIndex';
import { estimateThreatAgainst } from '../aiThreat';

/** Share of the avoided-damage value that survives while both pools are healthy. */
const HEALTHY_RESOURCE_DEFEND_FACTOR = 0.1;

export const defendValue: AiConsideration = {
    id: 'defend',
    evaluate(context, candidate) {
        if (candidate.action.kind !== 'defend') return 0;

        const { actor, thresholds } = context;
        const stats = boardIndexOf(context).statsOf(actor);
        if (stats.maxHp <= 0) return 0;

        const manaPressure = poolPressure(actor.currentMana, stats.maxMana, thresholds.restMana);
        const staminaPressure = poolPressure(actor.currentStamina, stats.maxStamina, thresholds.restStamina);
        const resourcePressure = Math.max(manaPressure, staminaPressure);

        const incoming = estimateThreatAgainst(context, actor) * AI_THREAT_REALISM_DISCOUNT;
        const avoided = incoming * DEFEND_DAMAGE_REDUCTION;
        const missing = 1 - clamp(unitHpFraction(actor), 0, 1);
        const wounded = clamp(missing / AI_BRACE_HP_FRACTION, 0, 1);
        const lethal = incoming >= actor.currentHp;
        const urgency = lethal ? AI_WOUNDED_SURVIVAL_URGENCY : wounded * AI_BRACE_SPECULATION;

        const score = (avoided / stats.maxHp)
            * (HEALTHY_RESOURCE_DEFEND_FACTOR + (1 - HEALTHY_RESOURCE_DEFEND_FACTOR) * resourcePressure)
            * urgency;

        return clamp(score, 0, 1);
    },
};

/** `0` while a pool is healthy, rising to `1` as it empties below its rest gate. */
export function poolPressure(current: number, max: number, threshold: number): number {
    if (max <= 0 || threshold <= 0) return 0;
    const fraction = clamp(current / max, 0, 1);
    return clamp((threshold - fraction) / threshold, 0, 1);
}
