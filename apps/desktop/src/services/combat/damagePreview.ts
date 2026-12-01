/**
 * Deterministic action previews.
 *
 * The HUD and the AI both need to know what an action *would* do without
 * touching the fight: the HUD to draw the number on a target, the AI to score a
 * candidate. Both go through here, so a preview can never disagree with itself
 * (or with the real hit, which runs the same damage chain minus the dice).
 *
 * Pure: reads the units and the precomputed element index, mutates nothing and
 * never consumes the fight's RNG (`roll: false` skips accuracy and variance).
 *
 * The HUD asks for a `nominal` reading: what the action is worth against the
 * target as it stands, priced at its average output (accuracy, crit and
 * variance folded in), not what the current skirmish has already spent. Losing
 * health, guarding and stepping into another lane do not move the number; only
 * the units' stats, elements, weather, time and live statuses do. The AI keeps
 * the live reading, where the current health and lanes are exactly what it must
 * weigh.
 */

import { asRecord, readNumber, readString } from '../../utils/combatUtils';
import type {
    CombatAction,
    CombatActionImpact,
    CombatElementIndex,
    CombatRandom,
    CombatUnit,
    CombatWeather,
    EffectiveCombatTimePhase,
} from '../../types/CombatType';
import { foldAttackModifiers } from './abilityModifiers';
import { averageDamageFor, DETERMINISTIC_PREVIEW_RANDOM, resolveDamage } from './damageCalculator';
import { effectiveStats, bonusVsHpBelowFromEffects, resolveEffectTargets } from './effectResolver';
import { weaponStackMultiplier } from './weaponEffects';

/**
 * Flat HP an action's effects restore to one target.
 *
 * Only the authored `heal` field counts: `resource_regen` is paid out once per
 * turn the effect stays live, so it has no single "gain" to preview. Effects are
 * read through their own `apply_to` scope, so a `self` heal is not reported on
 * somebody else's preview.
 */
export function previewHealOn(
    action: CombatAction,
    actor: CombatUnit,
    target: CombatUnit,
    units: readonly CombatUnit[],
): number {
    let total = 0;

    for (const effect of action.effects) {
        const scope = resolveEffectTargets(readString(effect.apply_to, '') || null, actor, target, units);
        if (!scope.some((unit) => unit.id === target.id)) continue;

        total += readNumber(asRecord(effect)?.heal, 0);
    }

    return total;
}

/** Everything a preview needs; the session supplies the index and the RNG. */
export interface PreviewImpactParams {
    actor: CombatUnit;
    action: CombatAction;
    target: CombatUnit;
    units: readonly CombatUnit[];
    elementIndex: CombatElementIndex;
    random: CombatRandom;
    /** The effective combat time state. */
    timePhase: EffectiveCombatTimePhase;
    /** The battlefield weather state, when one holds. */
    weather?: CombatWeather | null;
    /** The defender's remaining health, as a fraction of its maximum. */
    defenderHpFraction?: number;
    /**
     * Fixed HUD reading: ignore the defender's current health, its guard stance
     * and the lane geometry, so the same action reads the same number until a
     * status changes. Damage is priced at the action's average (accuracy, crit
     * and variance folded), never its best or worst roll. Defaults to the live
     * reading the AI needs.
     */
    nominal?: boolean;
}

/**
 * What an action would do to one target, without rolling randomness.
 *
 * Damage comes whole from the shared damage chain; healing is the action's flat
 * `heal`, which is all the resolver pays out in one go. An action that only
 * braces or buffs moves no health, so its `hpDelta` is `0`.
 */
export function previewImpact(params: PreviewImpactParams): CombatActionImpact {
    const { actor, action, target, units, elementIndex, random, timePhase } = params;
    const nominal = params.nominal === true;

    const maxHp = effectiveStats(target).maxHp;
    const defenderHpFraction = nominal
        ? 1
        : params.defenderHpFraction ?? (maxHp > 0 ? target.currentHp / maxHp : 0);

    // A nominal reading keeps the actor's kit and statuses but drops the fight's
    // spent state: damage already taken must not inflate a preview, and a guard
    // or a lane swap is a temporary answer, not part of what the action is worth.
    const previewActor = nominal
        ? { ...actor, eventCounts: { ...actor.eventCounts, damage_taken: 0 } }
        : actor;

    // One damage calculation for the whole game: the preview reads the same
    // inputs a real hit would use, minus the dice (`roll: false`). The ability
    // modifier is folded with deterministic randomness so a preview never
    // consumes the fight's RNG stream.
    const damage = resolveDamage({
        action,
        attackerStats: effectiveStats(actor),
        // A bracing target gains evasion, which would leak the stance back into
        // the average through the hit chance even though the guard's damage
        // reduction is dropped. Read the stance-free stats too.
        defenderStats: effectiveStats(nominal && target.defending ? { ...target, defending: false } : target),
        defenderElementIds: target.elementIds,
        defender: target,
        attacker: previewActor,
        weather: params.weather ?? null,
        elementIndex,
        attackerLine: nominal ? 'front' : actor.line,
        defenderLine: nominal ? 'front' : target.line,
        sameSide: actor.side === target.side,
        defenderDefending: nominal ? false : target.defending,
        timePhase,
        defenderHpFraction,
        attackerTraits: nominal ? 1 : bonusVsHpBelowFromEffects(actor, defenderHpFraction),
        modifier: foldAttackModifiers(
            target,
            { damageType: action.damageType, elementId: action.elementId },
            DETERMINISTIC_PREVIEW_RANDOM,
            units,
            actor,
            weaponStackMultiplier(actor, action),
        ),
        random,
        roll: false,
    });

    if (action.dealsDamage) {
        // Without rolling, the chain resolves a single blow at variance `1` and
        // without crits. The bar speaks about the whole action, so the HUD prices
        // every authored hit at the action's average: misses, crits and both
        // ends of the variance range blend into the middle instead of reading
        // the maximum. The AI keeps the deterministic single-blow value, since
        // it multiplies by its own expected hits.
        const hits = Math.max(1, action.hitCount);
        const hpDelta = nominal
            ? averageDamageFor(damage, action, target) * hits
            : damage.finalDamage * hits;
        return { ...damage, hpDelta, kind: 'damage' };
    }

    const healed = previewHealOn(action, actor, target, units);
    if (healed > 0) {
        return { ...damage, hpDelta: -healed, kind: 'heal', defenseReduction: 0 };
    }

    // Defend, rest and pure buffs move no health, so the HUD shows no number.
    return { ...damage, hpDelta: 0, kind: 'damage', defenseReduction: 0 };
}
