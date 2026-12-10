/**
 * `heal_self` — patching yourself up.
 *
 * Self-healing is not a default: it is a response to a real emergency. The mend
 * is only worth a turn when the actor is the last living ally and already below
 * {@link AI_HEAL_SELF_CRITICAL_FRACTION}, or when the next round could actually
 * kill it. A healthy unit with allies on the field should be helping them or
 * attacking, not topping itself up.
 *
 * `healScore` already refuses routine low-value mends and ignores overheal, so
 * this gate and the score together keep the old panic loop out of the ranking.
 */

import {
    AI_HEAL_MIN_INJURY_FRACTION,
    AI_HEAL_SELF_CRITICAL_FRACTION,
    AI_THREAT_REALISM_DISCOUNT,
} from '../../../../constants/AiConstants';
import type { AiConsideration } from '../../../../types/AiType';
import { clamp } from '../../../../utils/combatUtils';
import { unitHpFraction } from '../../effectResolver';
import { healScore } from '../aiHealing';
import { selfHealRacePenalty } from '../aiRace';
import { estimateThreatAgainst } from '../aiThreat';

export const healSelf: AiConsideration = {
    id: 'heal_self',
    evaluate(context, candidate) {
        const { actor } = context;
        if (!candidate.action.heals) return 0;
        if (!candidate.targetIds.includes(actor.id)) return 0;

        const hpFraction = unitHpFraction(actor);
        if (1 - hpFraction < AI_HEAL_MIN_INJURY_FRACTION) return 0;

        const livingAllies = context.state.units.filter(
            (unit) => unit.side === actor.side && unit.status === 'alive',
        );
        const lastAlly = livingAllies.length <= 1;
        const lethal = estimateThreatAgainst(context, actor) * AI_THREAT_REALISM_DISCOUNT
            >= actor.currentHp;
        const lastAllyEmergency = lastAlly && hpFraction < AI_HEAL_SELF_CRITICAL_FRACTION;

        if (!lethal && !lastAllyEmergency) return 0;

        return clamp(
            healScore(context, candidate.action, actor) * selfHealRacePenalty(context, candidate),
            0,
            1,
        );
    },
};
