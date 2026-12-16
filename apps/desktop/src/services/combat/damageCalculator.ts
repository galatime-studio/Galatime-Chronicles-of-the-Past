/**
 * Damage maths — the single damage calculation of the game.
 *
 * The authored formula is:
 *
 *     dano = MITIGATION x EFFECT x (BOUNDED_POWER(PWR) / POWER_DIVISOR) x VARIANCE
 *
 * `MITIGATION` is `ATTACK_DEFENSE_WEIGHT x ATK / DEF`, clamped between
 * {@link ATTACK_DEFENSE_MIN_FACTOR} and {@link ATTACK_DEFENSE_MAX_FACTOR}. The
 * pure ratio keeps the authored 2:1 benchmark at `x2` while letting equal stats
 * read `x1`: attack buffs and defense buffs move the hit by their own share
 * instead of being diluted by the sum, and a frail attacker still scratches an
 * armoured target. The clamp is a wide safety net (`0.15` … `5`) for absurd
 * mismatches only, so a stat gap reads through to the damage instead of being
 * flattened toward the middle. `attackDefenseFactor` is the exported helper for
 * previews and diagnostics.
 *
 * `BOUNDED_POWER` is {@link boundedPower}: a logarithmic curve around
 * `POWER_CURVE_REFERENCE` so the character's attack stat leads the hit and the
 * skill's authored power remains an accent. At the reference the curved value
 * equals the authored one, so the benchmark and weapon scale do not move.
 *
 * `POWER_DIVISOR` is the constant in `CombatConstants` (currently `1`); read it
 * before reasoning about balance — this comment used to hard-code `/5`, which
 * stopped being true and quietly misled a whole balance pass.
 *
 * `VARIANCE` is a random multiplier; an action that authors no `damage_variance`
 * falls back to {@link DAMAGE_VARIANCE_RANGE} (0.9 … 1.1). A hit that lands never
 * deals less than {@link MINIMUM_DAMAGE}.
 *
 * `EFFECT` is the element efficacy taken from the shared element matrix, so the
 * existing `elementUtils` scaling (x0 … x1.6) is reused rather than duplicated.
 * The lane (position) modifier, the bracing reduction and the ability modifier
 * folded from the defender's passives are applied on top. The whole efficacy
 * ladder lives in `CombatConstants.ELEMENT_DAMAGE_MULTIPLIERS`.
 *
 * On top of that sit the *traits* the skill catalogue authors — the ones the
 * skill forger writes and the engine reads:
 *
 * - `solar` / `lunar` — the hour of the day the fight happens at (full strength
 *   for a solar skill by day, a quarter of it at night; the lunar mirror).
 * - `defense_pierce` — the fraction of the target's defense the hit ignores.
 * - `bonus_vs_elements` — an extra multiplier per element of the defender.
 * - `bonus_vs_hp_below` — an extra multiplier against a wounded target.
 * - `crit_chance` / `guaranteed_crit_vs_status` — the critical hit (x1.5).
 * - `accuracy` / `evasion` — the attacker's aim and the defender's dodge.
 * - `ignore_accuracy` — the hit lands whatever the roll says.
 * - `ignore_position_penalty` — the lane (front/rear) damage multiplier and
 *   rear-line accuracy penalty are both skipped.
 *
 * Every consumer — the turn resolver and the HUD preview — goes through
 * {@link resolveDamage}, so this chain exists exactly once.
 */

import {
    ATTACK_DEFENSE_MAX_FACTOR,
    ATTACK_DEFENSE_MIN_FACTOR,
    ATTACK_DEFENSE_WEIGHT,
    CRIT_MULTIPLIER,
    DAMAGE_VARIANCE_RANGE,
    DEFEND_DAMAGE_REDUCTION,
    DEFAULT_ACCURACY,
    MIN_EFFECTIVE_ACCURACY,
    MINIMUM_DAMAGE,
    MINIMUM_DEFENSE,
    LUNAR_DAY_MULTIPLIER,
    LUNAR_NIGHT_MULTIPLIER,
    POWER_DIVISOR,
    POWER_CURVE_REFERENCE,
    POWER_CURVE_SLOPE,
    RANDOMIZE_POWER_RANGE,
    SOLAR_DAY_MULTIPLIER,
    SOLAR_NIGHT_MULTIPLIER,
} from '../../constants/CombatConstants';
import type {
    AttackModifier,
    CombatAction,
    CombatElementIndex,
    CombatLine,
    CombatRandom,
    CombatStats,
    CombatUnit,
    CombatWeather,
    DamageType,
    EffectiveCombatTimePhase,
} from '../../types/CombatType';
import type { ElementData } from '../../types/ElementDataType';
import { clamp } from '../../utils/combatUtils';
import { elementDefenseScore, scoreToMultiplier } from '../../utils/elementUtils';
import { drawBagQuantile, unitBagKey } from './bagRandom';
import {
    critDamageTakenFor,
    elementModulationFor,
    elementScoreShiftFor,
    hasStatusEffect,
    isImmuneToDamageType,
} from './effectResolver';
import { positionAccuracyPenalty, positionDamageModifier } from './positionRules';
import { weatherElementMultiplierFor } from './weather';

/**
 * Precomputes the RAW defensive score of every target element against every
 * offensive element, so a fight never re-walks the matrix while resolving hits.
 *
 * Raw scores (not multipliers) are stored on purpose: a multi-element defender
 * has to ADD its elements' scores before the total is mapped, and averaging
 * multipliers would give a different — wrong — answer.
 */
export function buildElementDamageIndex(elements: readonly ElementData[]): CombatElementIndex {
    const defenseScores: Record<string, Record<string, number>> = {};

    for (const target of elements) {
        const against: Record<string, number> = {};
        for (const offensive of elements) {
            against[offensive.id] = elementDefenseScore(target, offensive.id);
        }
        defenseScores[target.id] = against;
    }

    return { defenseScores };
}

/**
 * Efficacy of one offensive element against a target that may carry several.
 *
 * The defender's elements ADD their raw scores together — an element that does
 * not mention the offence contributes `0` — and the total is mapped once to a
 * multiplier. So `immune (-3) + unmentioned (0) = -3 -> x0`, while
 * `immune (-3) + weak (+1) = -2 -> x0.65`. This is the same rule the
 * tooltips use (`elementController`), so a preview and a real hit can never
 * disagree.
 */
export function elementMultiplier(
    index: CombatElementIndex,
    offensiveElementId: string,
    targetElementIds: readonly string[],
    scoreShift = 0,
): number {
    if (!offensiveElementId) return 1;

    let total = scoreShift;
    for (const targetElementId of targetElementIds) {
        total += index.defenseScores[targetElementId]?.[offensiveElementId] ?? 0;
    }

    return scoreToMultiplier(total);
}

/** The attack stat a damage channel reads. */
export function attackStat(stats: CombatStats, damageType: DamageType): number {
    return damageType === 'physical' ? stats.physicalAttack : stats.magicalAttack;
}

/** The defense stat a damage channel reads. */
export function defenseStat(stats: CombatStats, damageType: DamageType): number {
    return damageType === 'physical' ? stats.physicalDefense : stats.magicalDefense;
}

/**
 * The attack/defense multiplier of one hit.
 *
 * `ATTACK_DEFENSE_WEIGHT x ATK / DEF`, clamped to the authored bounds. The pure
 * ratio keeps buffs proportional: `+20 ATK` on a `100 ATK` unit always reads
 * `+20%` damage, and `+20 DEF` on a `50 DEF` target always removes the same
 * share. At the authored 2:1 benchmark (`20 ATK` vs `10 DEF`) it reads `x2`;
 * equal stats read `x1`. The bounds are wide (`0.15` … `5`) so the factor stays
 * proportional until the mismatch is extreme: a frail attacker still lands, but
 * a strong attacker against a soft target hits much harder than the old `x3`
 * ceiling allowed. Exported so previews and diagnostics show the same factor.
 */
export function attackDefenseFactor(attackValue: number, defenseValue: number): number {
    const attack = Math.max(0, attackValue);
    if (attack === 0) return 0;

    const defense = Math.max(MINIMUM_DEFENSE, defenseValue);
    const ratio = (ATTACK_DEFENSE_WEIGHT * attack) / defense;
    return clamp(ratio, ATTACK_DEFENSE_MIN_FACTOR, ATTACK_DEFENSE_MAX_FACTOR);
}

/**
 * The bounded power of one action.
 *
 * Skill power spans `6 … 135` in the catalogue while character attack spans
 * roughly `3x`. Feeding power linearly into the hit makes the skill number as
 * important as the character's stats, so the chain reads this logarithmic
 * curve instead: `PW 40` stays `40`, `PW 135` becomes `~57` (only ~`1.4x` a
 * fireball's `42`), and low powers are lifted off the floor (`PW 6` becomes
 * `~13`). Stats keep their full elasticity; power still separates a cantrip
 * from a finisher. A non-positive or malformed power deals nothing.
 */
export function boundedPower(power: number): number {
    if (!Number.isFinite(power) || power <= 0) return 0;

    const curved = POWER_CURVE_REFERENCE
        * (1 + POWER_CURVE_SLOPE * Math.log(power / POWER_CURVE_REFERENCE));
    return Math.max(1, curved);
}

/**
 * The combat time-state multiplier an action gets.
 *
 * A `solar` skill is worth its full strength only when the state is exactly
 * `day` and is penalised otherwise; a `lunar` skill only when the state is
 * exactly `night`. Blocked states (`day_no_solar` / `night_no_lunar`) suppress
 * their body's bonus. A skill with neither flag is unchanged.
 */
export function phaseDamageMultiplier(
    action: Pick<CombatAction, 'solar' | 'lunar'>,
    timePhase: EffectiveCombatTimePhase,
): number {
    let multiplier = 1;

    if (action.solar) {
        multiplier *= timePhase === 'day' ? SOLAR_DAY_MULTIPLIER : SOLAR_NIGHT_MULTIPLIER;
    }
    if (action.lunar) {
        multiplier *= timePhase === 'night' ? LUNAR_NIGHT_MULTIPLIER : LUNAR_DAY_MULTIPLIER;
    }

    return multiplier;
}

/**
 * The hour-of-the-day multiplier an action's effects get.
 *
 * The same curve as direct damage ({@link phaseDamageMultiplier}): a `solar`
 * effect is stronger by day and weaker at night, a `lunar` one the mirror.
 * An action with neither trait is unaffected (`1`).
 */
export function phaseEffectMultiplier(
    action: Pick<CombatAction, 'solar' | 'lunar'>,
    timePhase: EffectiveCombatTimePhase,
): number {
    return phaseDamageMultiplier(action, timePhase);
}

/**
 * Whether an action reads as a *projectile*: a thrown weapon or a
 * long-reach weapon (bow construction). Skills and spells never count, so
 * projectile-only bonuses (`Skyline Sight`) stay out of their chain.
 */
export function isProjectileAction(
    action: Pick<CombatAction, 'weapon' | 'range'>,
): boolean {
    if (action.weapon?.throw === true) return true;
    return action.range === 'long' && action.weapon !== undefined;
}

/**
 * Whether an action reads as *ranged* on the receiving end: projectiles, or
 * a spell (magical damage) whose reach is not a swing (`Ranged Veil` veils
 * both thrown weapons and cast spells).
 */
export function isRangedAction(
    action: Pick<CombatAction, 'weapon' | 'range' | 'damageType'>,
): boolean {
    return isProjectileAction(action) || action.damageType === 'magical';
}

/**
 * The chance of a hit, in percent, with the projectile extras folded in.
 *
 * Base = authored + attacker accuracy − defender evasion. A projectile shot
 * then gains the holder's `projectileAccuracy` sight (`Skyline Sight`,
 * lane-narrowing honoured) plus the mark the defender carries
 * (`Crosswind Mark`), and pays the defender's `rangedEvasion`
 * (`Ranged Veil`). An action that ignores accuracy always lands.
 */
function projectileAccuracy(
    action: CombatAction,
    request: DamageRequest,
    authoredAccuracy: number,
): number {
    if (action.ignoreAccuracy) return 100;

    const attacker = request.attacker ?? null;
    const defender = request.defender ?? null;
    const evasion = action.ignoreEvasion ? 0 : (request.defenderStats.evasion ?? 0);
    let value = normalizeAccuracy(authoredAccuracy)
        + (request.attackerStats.accuracy ?? 0)
        - evasion;

    // The rear line is harder to shoot from and harder to shoot into: one flat
    // penalty for either role, never both (`positionAccuracyPenalty`). Traits
    // that ignore the lane (`ignore_position_penalty`) skip it as well.
    if (!action.ignorePositionPenalty) {
        value -= positionAccuracyPenalty(
            request.attackerLine,
            request.defenderLine,
            request.sameSide,
        );
    }

    if (isProjectileAction(action)) {
        // The caster's sight: the strongest lane-matching bonus wins.
        let sight = 0;
        for (const effect of attacker?.effects ?? []) {
            const spec = effect.projectileAccuracy;
            if (!spec) continue;
            if (spec.vsLine && spec.vsLine !== request.defenderLine) continue;
            sight = Math.max(sight, spec.amount);
        }
        value += sight;

        // A marked target is easier to hit with projectiles.
        let mark = 0;
        for (const effect of defender?.effects ?? []) {
            mark = Math.max(mark, effect.projectileMark?.accuracy ?? 0);
        }
        value += mark;
    }

    // A veiled target is harder to hit with any ranged action.
    if (isRangedAction(action)) {
        let veil = 0;
        for (const effect of defender?.effects ?? []) {
            veil = Math.max(veil, effect.rangedEvasion ?? 0);
        }
        value -= veil;
    }

    return clamp(value, MIN_EFFECTIVE_ACCURACY, 100);
}

/**
 * The chance of a hit, in percent.
 *
 * The authored chance of the action, plus the attacker's `accuracy` modifier,
 * minus the defender's `evasion` modifier. The defender's *accuracy* is
 * irrelevant here: it governs the defender's own attacks, not how well it is
 * hit. The rear-line penalty is folded in when the caller knows both lines.
 *
 * An action that ignores accuracy always lands.
 */
export function effectiveAccuracy(
    action: Pick<CombatAction, 'accuracy' | 'ignoreAccuracy'> & {
        ignoreEvasion?: boolean;
        ignorePositionPenalty?: boolean;
    },
    attackerStats: CombatStats,
    defenderStats: CombatStats,
    position?: { attackerLine: CombatLine; defenderLine: CombatLine; sameSide?: boolean },
): number {
    if (action.ignoreAccuracy) return 100;

    const authored = normalizeAccuracy(action.accuracy);
    const evasion = action.ignoreEvasion ? 0 : (defenderStats.evasion ?? 0);
    const lanePenalty = position && !action.ignorePositionPenalty
        ? positionAccuracyPenalty(position.attackerLine, position.defenderLine, position.sameSide ?? false)
        : 0;
    const value = authored + (attackerStats.accuracy ?? 0) - evasion - lanePenalty;

    return clamp(value, MIN_EFFECTIVE_ACCURACY, 100);
}

/**
 * The chance of a critical hit, in percent.
 *
 * The skill's own `crit_chance` plus the attacker's `crit_chance` stat. A
 * skill that guarantees a critical against a status crits every time it hits
 * a target carrying that status.
 */
export function critChanceFor(
    action: Pick<CombatAction, 'critChance' | 'guaranteedCritVsStatus'> & { cannotCrit?: boolean },
    attackerStats: CombatStats,
    defender?: CombatUnit | null,
): number {
    if (action.cannotCrit) return 0;
    if (action.guaranteedCritVsStatus && defender && hasStatusEffect(defender, action.guaranteedCritVsStatus)) {
        return 100;
    }

    return clamp((action.critChance ?? 0) + (attackerStats.critChance ?? 0), 0, 100);
}

/**
 * The extra multiplier an action gets against a defender's elements.
 *
 * The strongest bonus declared for one of the defender's elements wins — a
 * skill that says "x1.5 against umbra" does not stack with itself.
 */
export function bonusVsElementsMultiplier(
    action: Pick<CombatAction, 'bonusVsElements'>,
    defenderElementIds: readonly string[],
): number {
    const bonuses = action.bonusVsElements;
    if (!bonuses) return 1;

    let best = 1;
    for (const elementId of defenderElementIds) {
        const value = bonuses[elementId];
        if (typeof value === 'number' && Number.isFinite(value) && value > best) best = value;
    }

    return best;
}

/**
 * The extra multiplier an action gets against a wounded target.
 *
 * `bonus_vs_hp_below: { threshold: 0.5, multiplier: 1.25 }` bites only while
 * the defender is under half its health.
 */
export function bonusVsHpBelowMultiplier(
    action: Pick<CombatAction, 'bonusVsHpBelow'>,
    defenderHpFraction: number,
): number {
    const spec = action.bonusVsHpBelow;
    if (!spec) return 1;

    const threshold = spec.threshold;
    const multiplier = spec.multiplier;
    if (!Number.isFinite(threshold) || threshold <= 0) return 1;
    if (!Number.isFinite(multiplier) || multiplier <= 0) return 1;

    return defenderHpFraction < threshold ? multiplier : 1;
}

/** The defense the hit actually faces, after the pierce takes its share. */
export function piercedDefense(defenseValue: number, pierce: number): number {
    const fraction = clamp(pierce ?? 0, 0, 1);
    return defenseValue * (1 - fraction);
}

/** Damage before the lane, bracing and variance steps. */
interface BaseDamageParams {
    attackValue: number;
    defenseValue: number;
    power: number;
    elementMultiplier: number;
    positionModifier: number;
    /** Reduction from the target bracing (`0` … `0.9`). */
    defenseReduction: number;
    /** Random multiplier applied to each hit (`1` when not rolling). */
    variance: number;
    /** Ability multiplier folded from the target's passive abilities (`1` = none). */
    attackMultiplier: number;
    /** `true` when an ability makes the target immune to the hit. */
    immune: boolean;
    /**
     * John II's `atk_def_ratio`: the hit is scaled by the same mitigation
     * factor again (the factor squared), so a fragile target takes far more and
     * an armoured one far less without returning to a raw `ATK / DEF` blow-up.
     */
    atkDefRatio?: boolean;
    /**
     * The skill's traits, folded into one multiplier.
     *
     * The hour of the day, the bonus against the defender's elements, the
     * bonus against a wounded target and the critical hit all land here.
     */
    traits?: number;
}

/** The intermediate values of one hit, kept so the log can show the chain. */
interface DamageBreakdown {
    /** Damage before the lane and bracing steps. */
    base: number;
    /** Damage after the lane and bracing reductions. */
    positioned: number;
    /** Damage after the variance multiplier. */
    varied: number;
    /** Rounded damage actually applied. */
    final: number;
}

/**
 * The damage chain: `MITIGATION x EFFECT x (BOUNDED_POWER(PWR) / POWER_DIVISOR)`,
 * then the skill's traits, the lane and the bracing, then the variance, then
 * rounded.
 *
 * `MITIGATION` is {@link attackDefenseFactor}: the pure attack/defense ratio,
 * clamped between its authored bounds. It keeps the 2:1 benchmark at `x2` while
 * letting the difference between attack and defense show. Defence is clamped
 * to {@link MINIMUM_DEFENSE} before the ratio. The authored power is read
 * through {@link boundedPower}, so the character's stats lead the hit while a
 * stronger skill still lands harder. A hit that lands always deals at least
 * {@link MINIMUM_DAMAGE} — except against an immune target (effect `x0`),
 * which takes nothing.
 */
function calculateDamage(params: BaseDamageParams): DamageBreakdown {
    const { attackValue, defenseValue, power, elementMultiplier: effect } = params;
    if (power <= 0) return { base: 0, positioned: 0, varied: 0, final: 0 };

    const mitigation = attackDefenseFactor(attackValue, defenseValue);
    const base = mitigation * effect * (boundedPower(power) / POWER_DIVISOR);
    const reduction = 1 - clamp(params.defenseReduction, 0, 0.9);
    const positioned = base * (params.traits ?? 1) * params.positionModifier * reduction;
    // A `royal` weapon (John II) applies the same mitigation factor again.
    const ratio = params.atkDefRatio ? mitigation : 1;
    const varied = positioned * params.variance * params.attackMultiplier * ratio;
    const final = params.immune || effect === 0 ? 0 : Math.max(MINIMUM_DAMAGE, Math.round(varied));
    return { base, positioned, varied, final };
}

/** Everything one attacker/target damage resolution needs. */
export interface DamageRequest {
    action: CombatAction;
    attackerStats: CombatStats;
    defenderStats: CombatStats;
    /** Elements of the unit being hit; drives the efficacy multiplier. */
    defenderElementIds: readonly string[];
    /**
     * The unit being hit.
     *
     * Read for the statuses it carries, which decide whether a critical is
     * guaranteed. Optional: a preview may only have the numbers.
     */
    defender?: CombatUnit | null;
    elementIndex: CombatElementIndex;
    attackerLine: CombatLine;
    defenderLine: CombatLine;
    /**
     * The acting unit itself, when the caller holds one.
     *
     * Status extras that do not fold into the stats (a `projectileAccuracy`
     * sight bonus) read from here; `null` keeps them out of the chain.
     */
    attacker?: CombatUnit | null;
    /**
     * The battlefield weather, when one holds.
     *
     * Its element table multiplies the action's damage (`Rain` boosts aqua,
     * dampens ignis); both the real hit and the preview thread it in.
     */
    weather?: CombatWeather | null;
    /** `true` when attacker and defender fight for the same side. */
    sameSide: boolean;
    /** `true` when the defender is bracing (`defend`). */
    defenderDefending: boolean;
    /**
     * Passive modifier folded from the defender's abilities.
     *
     * Required (not defaulted) on purpose: every caller has to decide, and both
     * callers read it through `foldAttackModifiers`, so the HUD preview and the
     * real hit can never fold different numbers.
     */
    modifier: AttackModifier;
    random: CombatRandom;
    /**
     * The effective combat time state.
     *
     * It decides what a `solar` or `lunar` action is worth (exact `day`/`night`
     * required for the bonus), so it has to be part of the chain.
     */
    timePhase: EffectiveCombatTimePhase;
    /**
     * The defender's remaining health, as a fraction of its maximum.
     *
     * Read by `bonus_vs_hp_below`. Defaults to `1` (a healthy target).
     */
    defenderHpFraction?: number;
    /**
     * Extra trait multiplier contributed by the attacker's live statuses
     * (`1` when none apply).
     *
     * Blood Moon-style effects add damage against wounded targets; folding it
     * here keeps a preview and a real hit reading the same number.
     */
    attackerTraits?: number;
    /**
     * `true` (the default) rolls accuracy and variance, producing the numbers a
     * real hit would use. `false` resolves one deterministic blow — no accuracy
     * roll, variance `1`, no crit — for target previews; {@link averageDamageFor}
     * folds those rolls back in when the caller needs the mean.
     */
    roll?: boolean;
    /**
     * Hits this request rolls, overriding `action.hitCount`.
     *
     * A scatter ray asks for exactly one: the action's ray count lives in the
     * resolver, which decides who each ray hits, so the damage chain must not
     * re-multiply it.
     */
    attempts?: number;
}

/** The full damage accounting of one attacker/target pair. */
export interface DamageResult {
    /** `false` when every hit missed. */
    isHit: boolean;
    /** Hits that landed (`1` for a non-rolling preview). */
    hits: number;
    /**
     * Damage of each landed blow, in blow order.
     *
     * Every blow is rolled on its own, so a flurry can carry a different number per
     * strike. The arena draws them one after another instead of printing a total.
     */
    hitDamages: number[];
    /** Attack stat the action read from the attacker. */
    attackValue: number;
    /** Defence stat the action read from the defender. */
    defenseValue: number;
    /** Attack/defense multiplier applied before element and power. */
    mitigation: number;
    /** Authored power. */
    power: number;
    /** Damage channel the action used. */
    damageType: DamageType;
    /** Ability multiplier folded from the target's passive abilities (`1` = none). */
    attackMultiplier: number;
    /** `true` when an ability made the target immune to the hit. */
    immune: boolean;
    /** Element efficacy (`x0` … `x1.6`; see `ELEMENT_DAMAGE_MULTIPLIERS`). */
    elementMultiplier: number;
    /**
     * Modulation the defender's own statuses imposed (`Wet` quarters ignis);
     * `1` when none applies.
     */
    statusModulation: number;
    /** `bonus_vs_status` trait multiplier against the defender (`1` = none). */
    statusMultiplier: number;
    /** Variance multiplier applied (`1` when not rolling). */
    variance: number;
    /** Lane modifier (`1`, `0.85` or `0.8`). */
    positionModifier: number;
    /** Reduction from the defender bracing (`0` … `0.9`). */
    defenseReduction: number;
    /** One hit before the lane, bracing and variance steps. */
    baseDamage: number;
    /** Rounded damage applied across every hit. */
    finalDamage: number;
    /** Chance of a critical hit, in percent. */
    critChance: number;
    /** `true` when at least one of the hits was critical. */
    isCrit: boolean;
    /** Chance of a hit landing, in percent. */
    hitChance: number;
}

/**
 * Resolves the damage an action deals to one target.
 *
 * The only place a damage number is produced: the turn resolver and the HUD
 * preview both call it, so they can never drift apart.
 */
/**
 * Damage multiplier from the caster's unstable-explosive charges.
 *
 * The authored `instability` trait lives on the action; the charges live on the
 * caster as a stacking status with the same label. Keeping the multiplication
 * here means a preview and a real hit read the same ladder.
 */
function instabilityMultiplier(attacker: CombatUnit | null | undefined, action: CombatAction): number {
    const spec = action.instability;
    if (!attacker || !spec) return 1;

    const wanted = (spec.status?.trim() || 'Instability').toLowerCase().replace(/\s+/g, '_');
    const holder = attacker.effects.find((effect) => (
        effect.chargeMax !== undefined
        && ((effect.statusEffect ?? '').trim().toLowerCase().replace(/\s+/g, '_') === wanted
            || effect.effectId.trim().toLowerCase() === wanted)
    ));
    if (!holder) return 1;

    const stacks = Math.min(
        Math.max(1, Math.round(spec.max ?? 3)),
        Math.max(0, holder.stacks),
    );
    return 1 + Math.max(0, spec.damagePerCharge ?? 0) * stacks;
}

/** The element a projectile/ranged action is treated as (`kindled_ordnance`). */
function damageElementFor(attacker: CombatUnit | null | undefined, action: CombatAction): string {
    if (!attacker) return action.elementId;
    if (!isProjectileAction(action) && !(action.weapon && isRangedAction(action))) return action.elementId;
    const override = attacker.effects.find((effect) => effect.projectileElement)?.projectileElement;
    return override ?? action.elementId;
}

/** Outgoing element damage bonuses the caster carries (`ignis_fervour`). */
function elementDamageMultiplier(
    attacker: CombatUnit | null | undefined,
    elementId: string,
): number {
    if (!attacker) return 1;
    return attacker.effects.reduce((multiplier, effect) => (
        multiplier * (effect.elementDamage?.[elementId] ?? 1)
    ), 1);
}

/** Fire-wall protection on the defender's side. */
function fireWallMultiplier(
    defender: CombatUnit | null | undefined,
    action: CombatAction,
): number {
    const wall = defender?.effects.find((effect) => effect.fireWall)?.fireWall;
    if (!wall) return 1;
    let multiplier = 1;
    if (isProjectileAction(action)) multiplier *= wall.projectile;
    else if (action.weapon && isRangedAction(action)) multiplier *= wall.rangedWeapon;
    if (action.damageType === 'physical') multiplier *= wall.physical;
    return multiplier;
}

/** Extra damage the caster gains while it stands in the front line. */
function frontLaneMultiplier(action: CombatAction, attackerLine: CombatLine): number {
    const bonus = action.frontLaneBonus ?? 0;
    return bonus > 0 && attackerLine === 'front' ? 1 + bonus : 1;
}

/** Extra damage per lane of distance between caster and target. */
function distanceMultiplier(
    action: CombatAction,
    attackerLine: CombatLine,
    defenderLine: CombatLine,
): number {
    const spec = action.distanceScaling;
    if (!spec) return 1;
    const lanes = Math.min(spec.maxLanes, attackerLine === defenderLine ? 0 : 1);
    return 1 + spec.perLane * lanes;
}

/** Extra damage against a unit already locked out of lane changes. */
function immobileMultiplier(action: CombatAction, defender: CombatUnit | null | undefined): number {
    const bonus = action.bonusVsImmobile ?? 0;
    if (!defender || bonus <= 0) return 1;
    const immobile = defender.effects.some((effect) => (
        effect.movementImmunity
        || effect.gravityZone?.preventExit
        || effect.preventActions?.includes('switch_line')
    )) || defender.effects.some((effect) => Boolean(effect.suspend));
    return immobile ? 1 + bonus : 1;
}

export function resolveDamage(request: DamageRequest): DamageResult {
    const { action, elementIndex, random } = request;
    const rolling = request.roll ?? true;

    const attackValue = attackStat(request.attackerStats, action.damageType);
    const rawDefense = defenseStat(request.defenderStats, action.damageType);
    // A pierce takes its share of the defense before the division, so the hit
    // faces a smaller number from the start. The reported defense stays the
    // target's own, so the log does not claim it was weaker than it is. A
    // `bonus_vs_status` trait (hydro_lance versus Wet) deepens it further.
    const statusBonus = bonusVsStatusFor(action, request.defender);
    const pierced = piercedDefense(rawDefense, (action.defensePierce ?? 0) + statusBonus.defensePierce);
    const mitigation = attackDefenseFactor(attackValue, pierced);
    // A projectile/ranged action may borrow another element (`kindled_ordnance`).
    const effectiveElement = damageElementFor(request.attacker, action);
    const statusModulation = elementModulationFor(request.defender, effectiveElement);
    const scoreShift = elementScoreShiftFor(request.defender, effectiveElement);
    // An action that ignores elemental immunity (`perfect_punch`) swaps the ×0 an
    // immune target reads as for a plain ×1, so the strike still connects at
    // normal effectiveness. Only the element table is bypassed: a damage
    // channel the target is immune to still voids the hit.
    const tableEffect = elementMultiplier(
        elementIndex,
        effectiveElement,
        request.defenderElementIds,
        scoreShift,
    );
    const elementEffect = action.ignoreElementImmunity && tableEffect === 0 ? 1 : tableEffect;
    const rawEffect = elementEffect * statusModulation;
    const effectiveness = action.elementEffectiveness
        ? (rawEffect > 1 ? action.elementEffectiveness.weak
            : rawEffect < 1 ? action.elementEffectiveness.resist : 1)
        : 1;
    const effect = rawEffect * effectiveness;
    const positionModifier = action.ignorePositionPenalty
        ? 1
        : positionDamageModifier(
            request.attackerLine,
            request.defenderLine,
            request.sameSide,
        );
    const defenseReduction = request.defenderDefending ? DEFEND_DAMAGE_REDUCTION : 0;
    const bagOwner = request.attacker?.id;
    const variance = rolling
        ? rollVariance(random, action.damageVariance, unitBagKey(bagOwner, 'variance'))
        : 1;

    // Per-range accuracy (staff/bow): the target's line stands in for distance,
    // so a shot at the back line is judged by the `rear` value and a swing at the
    // front line by `front`. The projectile extras then fork in on top.
    const byRange = action.weapon?.accuracyByRange;
    const authoredAccuracy = byRange
        ? (request.defenderLine === 'front' ? byRange.front : byRange.rear)
        : action.accuracy;
    const accuracy = projectileAccuracy(action, request, authoredAccuracy);
    const critChance = critChanceFor(action, request.attackerStats, request.defender ?? null);
    // A live `damage_immunities` status voids the hit the same way an ability
    // does, so a preview and a real hit read the same immunity.
    const immune = request.modifier.immune
        || (request.defender ? isImmuneToDamageType(request.defender, action.damageType) : false);
    const atkDefRatio = action.weapon?.damageModifiers?.atk_def_ratio === true;
    // Bazar goods (`randomize_power`) wager the authored power on every swing.
    const randomizePower = action.weapon?.randomizePower === true;
    const [powerMin, powerMax] = RANDOMIZE_POWER_RANGE;
    // Speed-scaled skills (`Tempest Flurry`) read the caster's live stat on
    // every hit, so a buffed speed strikes harder and previews agree.
    const hitPowerBase = (action.power + (action.powerScaling
        ? action.powerScaling.perPoint * Math.max(0, request.attackerStats[action.powerScaling.stat] ?? 0)
        : 0)
        + (action.damageTakenScaling && request.attacker
            ? Math.min(
                action.damageTakenScaling.max ?? Number.POSITIVE_INFINITY,
                action.damageTakenScaling.perPoint
                    * Math.max(0, request.attacker.eventCounts.damage_taken ?? 0),
            )
            : 0)) * instabilityMultiplier(request.attacker, action);

    // The skill's traits, folded once so every hit of the same action reads
    // the same numbers. A `bonus_per_charge` trait (`avalanche`) trades each
    // bearing charge of the target for extra damage, then spends them.
    const chargeCount = chargesHeld(request.defender, action.bonusPerCharge?.status);
    const traitMultiplier = phaseDamageMultiplier(action, request.timePhase)
        * bonusVsElementsMultiplier(action, request.defenderElementIds)
        * bonusVsHpBelowMultiplier(action, request.defenderHpFraction ?? 1)
        * statusBonus.multiplier
        * (request.attackerTraits ?? 1)
        // A battlefield weather state multiplies its listed elements both ways
        // (damage and effect magnitude), so the damage chain folds it here too.
        * weatherElementMultiplierFor(request, action.elementId)
        * elementDamageMultiplier(request.attacker, effectiveElement)
        * fireWallMultiplier(request.defender, action)
        * frontLaneMultiplier(action, request.attackerLine)
        * distanceMultiplier(action, request.attackerLine, request.defenderLine)
        * immobileMultiplier(action, request.defender)
        * (1 + (chargeCount > 0 && action.bonusPerCharge
            ? action.bonusPerCharge.multiplierPerCharge * chargeCount
            : 0));

    const attempts = rolling ? Math.max(1, request.attempts ?? action.hitCount) : 1;
    let baseDamage = 0;
    let finalDamage = 0;
    let hits = 0;
    let isCrit = false;
    /** Damage of each landed blow, so the arena can show them one by one. */
    const hitDamages: number[] = [];

    for (let hit = 0; hit < attempts; hit += 1) {
        if (rolling && !rollHit(random, accuracy, unitBagKey(bagOwner, 'hit'))) continue;

        const hitPower = rolling && randomizePower
            ? hitPowerBase * (
                powerMin
                + drawBagQuantile(random, unitBagKey(bagOwner, 'power')) * (powerMax - powerMin)
            )
            : hitPowerBase;

        // A critical hit is rolled per hit: a skill that hits four times can
        // crit once and miss the rest.
        const critical = rolling
            && critChance > 0
            && rollChance(random, critChance, unitBagKey(bagOwner, 'crit'));
        if (critical) isCrit = true;
        // An authored `crit_multiplier` (`Meteor Drop` doubles) replaces the
        // global ×1.5 when it is strictly bigger.
        const critMultiplier = (action.critMultiplier && action.critMultiplier > 0)
            ? action.critMultiplier
            : CRIT_MULTIPLIER;

        const breakdown = calculateDamage({
            attackValue,
            defenseValue: pierced,
            power: hitPower,
            elementMultiplier: effect,
            positionModifier,
            defenseReduction,
            variance,
            attackMultiplier: request.modifier.multiplier,
            immune,
            atkDefRatio,
            traits: traitMultiplier * (critical
                ? critMultiplier * (1 + critDamageTakenFor(request.defender ?? null))
                : 1),
        });

        baseDamage = breakdown.base;
        finalDamage += breakdown.final;
        hitDamages.push(breakdown.final);
        hits += 1;
    }

    return {
        isHit: hits > 0,
        hits,
        hitDamages,
        attackValue,
        defenseValue: rawDefense,
        mitigation,
        power: hitPowerBase,
        damageType: action.damageType,
        elementMultiplier: effect,
        statusModulation,
        statusMultiplier: statusBonus.multiplier,
        variance,
        positionModifier,
        defenseReduction,
        attackMultiplier: request.modifier.multiplier,
        immune,
        baseDamage,
        finalDamage,
        critChance,
        isCrit,
        hitChance: accuracy,
    };
}

/**
 * Expected damage of one attempt against a target.
 *
 * `result` is the deterministic reading (`roll: false`) for a single blow:
 * mitigation, efficacy, traits and bracing are already applied at variance `1`
 * and without a crit. Folding the mean of each remaining roll here keeps the
 * HUD's average on the same chain the real hit uses instead of a second formula
 * that could drift from it. Accuracy weights the attempt (a miss deals nothing),
 * the crit chance weights its multiplier, and `damage_variance` /
 * `randomize_power` contribute their means. A landed blow still deals at least
 * {@link MINIMUM_DAMAGE}.
 */
export function averageDamageFor(
    result: DamageResult,
    action: CombatAction,
    defender?: CombatUnit | null,
): number {
    if (result.immune || result.elementMultiplier === 0) return 0;

    const [varianceMin, varianceMax] = action.damageVariance ?? DAMAGE_VARIANCE_RANGE;
    const meanVariance = (varianceMin + varianceMax) / 2;
    const critChance = clamp(result.critChance, 0, 100) / 100;
    // An authored `crit_multiplier` replaces the global one, exactly as the
    // rolling chain does, and a target that takes extra crit damage keeps that.
    const critMultiplier = (action.critMultiplier && action.critMultiplier > 0)
        ? action.critMultiplier
        : CRIT_MULTIPLIER;
    const critFactor = 1 + critChance * (critMultiplier * (1 + critDamageTakenFor(defender)) - 1);
    const [powerMin, powerMax] = RANDOMIZE_POWER_RANGE;
    const powerFactor = action.weapon?.randomizePower === true
        ? (powerMin + powerMax) / 2
        : 1;
    const perHit = Math.max(
        MINIMUM_DAMAGE,
        result.finalDamage * meanVariance * critFactor * powerFactor,
    );

    return perHit * (clamp(result.hitChance, 0, 100) / 100);
}

/**
 * The extra numbers a `bonus_vs_status` trait carries against the target.
 *
 * Only damage-dealing reads: the strongest matching trait wins, and a target
 * carrying the named status (by id or label) unlocks the trait's bonus.
 */
function bonusVsStatusFor(action: CombatAction, defender: CombatUnit | null | undefined): {
    multiplier: number;
    defensePierce: number;
} {
    const specs = action.bonusVsStatus;
    if (!specs?.length || !defender) return { multiplier: 1, defensePierce: 0 };

    let multiplier = 1;
    let defensePierce = 0;
    let matched = false;

    for (const spec of specs) {
        const wanted = spec.status.trim().toLowerCase();
        const carries = defender.effects.some((effect) => (
            (effect.statusEffect ?? '').trim().toLowerCase() === wanted
            || effect.effectId.trim().toLowerCase() === wanted
        ));
        if (!carries) continue;

        matched = true;
        multiplier *= spec.multiplier > 1 ? spec.multiplier : 1;
        defensePierce += Math.max(0, spec.defensePierce);
    }

    return matched ? { multiplier, defensePierce } : { multiplier: 1, defensePierce: 0 };
}

/**
 * How many charges the target holds of a stacking status (`Freezing`), for a
 * `bonus_per_charge` trait. Requires the charges the holder actually bears.
 */
export function chargesHeld(
    defender: CombatUnit | null | undefined,
    status: string | null | undefined,
): number {
    if (!defender || !status) return 0;
    const wanted = status.trim().toLowerCase();

    for (const effect of defender.effects) {
        if (!effect.chargeMax) continue;
        if ((effect.statusEffect ?? '').trim().toLowerCase() === wanted) {
            return Math.max(1, effect.stacks);
        }
    }

    return 0;
}

/** Normalises an authored accuracy to a `0 … 100` percentage. */
export function normalizeAccuracy(accuracy: number): number {
    const value = Number.isFinite(accuracy) ? accuracy : DEFAULT_ACCURACY;
    const percent = value > 0 && value <= 1 ? value * 100 : value;
    return clamp(percent, 0, 100);
}

/**
 * Rolls a percentage chance, consuming a keyed bag draw when available.
 *
 * Bag-enabled RNGs use a hit/miss deck sized by the chance's smallest
 * denominator (`80%` → 4 hits and 1 miss per 5 draws); other RNGs keep the
 * exact `random() * 100 < chance` sequence that direct tests rely on. Chance
 * endpoints are deterministic and do not burn a card.
 */
export function rollChance(random: CombatRandom, chance: number, deckKey?: string): boolean {
    if (chance <= 0) return false;
    if (chance >= 100) return true;
    if (deckKey && typeof random.bagChance === 'function') return random.bagChance(deckKey, chance);
    if (deckKey && typeof random.bagQuantile === 'function') {
        return random.bagQuantile(deckKey) * 100 < chance;
    }
    return random() * 100 < chance;
}

/** Rolls a single hit against an authored accuracy. */
export function rollHit(random: CombatRandom, accuracy: number, deckKey?: string): boolean {
    return rollChance(random, normalizeAccuracy(accuracy), deckKey);
}

/**
 * Rolls a multiplier inside a damage-variance range.
 *
 * An action that authors no `damage_variance` uses {@link DAMAGE_VARIANCE_RANGE}.
 */
export function rollVariance(
    random: CombatRandom,
    variance: [number, number] | null,
    deckKey?: string,
): number {
    const [min, max] = variance ?? DAMAGE_VARIANCE_RANGE;
    if (deckKey && typeof random.bagQuantile === 'function') {
        if (min === max) return min;
        return min + random.bagQuantile(deckKey) * (max - min);
    }
    return min + random() * (max - min);
}

/**
 * Randomness for HUD previews.
 *
 * A preview must not consume the fight's RNG stream, and a chance-gated passive
 * should read as "could apply" rather than "never applies" — `0` satisfies every
 * `chance` roll, so the preview stays optimistic and side-effect free.
 */
export const DETERMINISTIC_PREVIEW_RANDOM: CombatRandom = () => 0;
