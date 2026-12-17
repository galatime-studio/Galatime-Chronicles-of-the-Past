/**
 * Tunable numbers for the combat system — the single balance file.
 *
 * Everything a designer is likely to want to change lives here, so the rule
 * modules (`services/combat/*`) stay about structure instead of magic numbers.
 *
 * This includes:
 * - the base stats every unit is born with (`BASE_*`);
 * - the element efficacy ladder (`ELEMENT_RELATION_SCORES` /
 *   `ELEMENT_DAMAGE_MULTIPLIERS`);
 * - the damage formula, critical, variance, position and ability defaults.
 *
 * Change a number here, not in the services that read it.
 */

import type { CombatLine, CombatRange, DamageType } from '../types/CombatType';
import type { ElementRelationKey } from '../types/ElementDataType';

/* ------------------------------------------------------------------------- */
/* Healing budget                                                            */
/* ------------------------------------------------------------------------- */

/**
 * Extra cost a team-wide (`allies_all`) heal pays over the same authored heal
 * on a single target. A team heal multiplies its value by the number of
 * allies, so it needs a larger resource budget.
 */
export const TEAM_HEAL_COST_MULTIPLIER = 1.35;

/** Extra cooldown rounds a team-wide heal pays on top of its authored value. */
export const TEAM_HEAL_COOLDOWN_BONUS = 1;

/**
 * Reference max HP used to translate an authored percent heal into an absolute
 * value before MATK scaling. A 10% heal is authored as "90 HP at 900 max HP".
 */
export const HEAL_REFERENCE_HP = 900;

/** MATK at which the authored percent heal keeps its reference absolute value. */
export const HEAL_REFERENCE_MATK = 70;

/** Flat floor every MATK-scaled heal keeps, so low-MATK casters stay useful. */
export const HEAL_BASE = 30;

/** Minimum actual HP a direct heal restores; HoT ticks are not floored. */
export const HEAL_MIN = 10;

/** Reference expected damage per round used to cap a single heal. */
export const HEAL_DPR_REFERENCE = 50;

/** Normal heal cap, in expected-DPR multiples. */
export const HEAL_DPR_CAP_NORMAL = 2.5;

/** Cap for ultimate heals (authored 30% or more), in expected-DPR multiples. */
export const HEAL_DPR_CAP_ULTIMATE = 4.0;

/* ------------------------------------------------------------------------- */
/* Unit baselines                                                            */
/* ------------------------------------------------------------------------- */

/**
 * Base critical-hit chance every unit is born with, in percent.
 */
export const BASE_CRIT_CHANCE = 1;

/**
 * Base evasion every unit is born with, in points.
 *
 * Evasion is subtracted from the attacker's accuracy, exactly like a buff's
 * `evasion` does. `0` means a unit is hit at the action's authored chance
 * unless something raises its evasion.
 */
export const BASE_EVASION = 1;

/** Base accuracy modifier every unit is born with, in points. */
export const BASE_ACCURACY_MODIFIER = 0;

/* ------------------------------------------------------------------------- */
/* Element efficacy                                                          */
/* ------------------------------------------------------------------------- */

/**
 * Raw score each authored element relationship is worth.
 *
 * The defender's elements ADD their scores together (an element that does not
 * mention the offence contributes `0`) and the sum is mapped once through
 * {@link ELEMENT_DAMAGE_MULTIPLIERS}. These anchors are the vocabulary of the
 * catalogue: `immune` -3, `super_strong` -2, `strong` -1, `weak` +1,
 * `super_weak` +2.
 */
export const ELEMENT_RELATION_SCORES: Record<ElementRelationKey, number> = {
    immune: -3,
    super_strong: -2,
    strong: -1,
    weak: 1,
    super_weak: 2,
};

/**
 * Final damage multiplier for each summed element score band.
 *
 * Kept deliberately narrow so a good or bad matchup tilts a fight instead of
 * deciding it: a super-effective hit is worth +60%, not the old ×4, and a
 * resisted hit only loses 20% instead of half. Immunity stays absolute (`0`).
 * Any summed score beyond `super_weak` (several defending elements all weak to
 * the same offence) is clamped to this same band.
 */
export const ELEMENT_DAMAGE_MULTIPLIERS = {
    immune: 0,
    super_strong: 0.65,
    strong: 0.8,
    normal: 1,
    weak: 1.3,
    super_weak: 1.6,
} as const;

/** The element efficacy band a summed score falls into. */
export type ElementEfficacyBand = keyof typeof ELEMENT_DAMAGE_MULTIPLIERS;

/**
 * Units a single battle line can hold. Authored rosters must respect it.
 *
 * Ten is what the formation board draws without clipping: a lane no longer
 * stacks its sprites at a fixed overlap — it divides the height it has by the
 * units that share it (`CombatFormationSide`), so a short line spreads out and
 * a full one nests together inside the arena's floor.
 */
export const MAX_UNITS_PER_LINE = 10;

/** Most weapons one unit can carry into a fight, copies of the same weapon included. */
export const MAX_CARRIED_WEAPONS = 5;

/**
 * Damage multiplier applied when a unit hits another line.
 *
 * Read as `POSITION_DAMAGE_MODIFIERS[attackerLine][targetLine]`. Same-line and
 * ally targets are never penalised (handled by the position rules).
 */
export const POSITION_DAMAGE_MODIFIERS: Record<CombatLine, Record<CombatLine, number>> = {
    front: { front: 1, rear: 0.8 },
    rear: { front: 0.85, rear: 0.8 },
};

/**
 * Accuracy points a rear-line unit costs the attack, in either direction.
 *
 * A rear-line defender is a smaller target behind the front line, and a unit
 * firing from the rear has the front rank in the way; both pay once. The
 * penalty never stacks (rear into rear is still one penalty) and never applies
 * to same-side targets, mirroring {@link POSITION_DAMAGE_MODIFIERS}.
 */
export const BACKLINE_ACCURACY_PENALTY = 20;

/** Lines a range can be fired from. Short reach is impossible from the rear. */
export const RANGE_ALLOWED_FROM_LINE: Record<CombatRange, CombatLine[]> = {
    short: ['front'],
    medium: ['front', 'rear'],
    long: ['front', 'rear'],
};

/** Enemy lines a range can reach. Short reach stops at the front line. */
export const RANGE_REACHES_LINE: Record<CombatRange, CombatLine[]> = {
    short: ['front'],
    medium: ['front', 'rear'],
    long: ['front', 'rear'],
};

/**
 * Speed a unit must bank to earn one turn in a round.
 *
 * Turn frequency is proportional to speed: a unit banks `speed` points every
 * round and spends this much per turn by default. Lower it to make speed
 * matter more sharply.
 */
export const SPEED_PER_TURN = 20;

/**
 * Multiplier that defines when extra turns are earned.
 *
 * By default `3.5`, a unit needs 3.5 times as much speed as {@link SPEED_PER_TURN}
 * to earn its second turn, 7 times for its third, etc. (so speed 70 = 2
 * turns, speed 140 = 3 turns with the default values).
 */
export const EXTRA_TURN_RATIO = 3.5;

/**
 * Damage channel a weapon uses.
 *
 * Weapons share the skill damage formula and are always physical for now, so an
 * authored `damage_type` is not consulted.
 */
export const WEAPON_DAMAGE_TYPE: DamageType = 'physical';

/** Divisor applied to an action's power before the defense step. */
export const POWER_DIVISOR = 1;

/**
 * Power the bounded skill curve keeps at 1:1.
 *
 * Damage stays linear in the number that reaches the chain (`POWER_DIVISOR = 1`),
 * but the catalogue authors skills from 6 to 135 power. Linear power would make
 * that authored number matter as much as the character's attack stat: at equal
 * stats a 135-power finisher would hit 22.5x a 6-power cantrip. The curve below
 * compresses the spread so stats lead and power still separates skills.
 */
export const POWER_CURVE_REFERENCE = 40;

/**
 * Logarithmic slope of the skill-power curve.
 *
 * At the reference, `+10%` power is worth ~`3.5%` damage while `+10%` attack
 * stays `+10%`, so a character's quality reads through its stats and the skill
 * number remains an accent rather than the main driver.
 */
export const POWER_CURVE_SLOPE = 0.35;

/**
 * Weight of the attacker's stat in the damage mitigation ratio.
 *
 * The hit scales by `WEIGHT x ATK / DEF`. With the weight at `1` the ratio is
 * proportional: every point of attack (including a buff) buys the same share of
 * damage, and every point of defense takes the same share away. The authored
 * 2:1 benchmark (`20 ATK` against `10 DEF`) still reads `x2`, while equal stats
 * read `x1` — the difference between attack and defense is no longer flattened.
 */
export const ATTACK_DEFENSE_WEIGHT = 1;

/**
 * Lower bound of the attack/defense factor.
 *
 * A frail attacker facing a wall still scratches it instead of rounding to
 * nothing; the floor keeps that scratch proportional to the action's power.
 * Kept low on purpose: a stat gap should read through to the damage, so the
 * floor only catches the worst mismatches.
 */
export const ATTACK_DEFENSE_MIN_FACTOR = 0.15;

/**
 * Upper bound of the attack/defense factor.
 *
 * An overwhelming attack advantage cannot balloon a single hit without bound.
 * Low-defense mobs still take a heavy hit, but not an uncapped one. Kept high
 * on purpose: the cap is a safety net for absurd gaps, not a ceiling that
 * flattens the strong end of the curve.
 */
export const ATTACK_DEFENSE_MAX_FACTOR = 5;

/** Defence is clamped before the mitigation ratio, so it can never be zero. */
export const MINIMUM_DEFENSE = 1;

/**
 * A hit that lands always deals at least this much.
 *
 * Without it, a low-power attack against a heavy defense would round to `0` and
 * read as a miss. A target that is immune (element `x0`) still takes nothing.
 */
export const MINIMUM_DAMAGE = 1;

/** Assumed hit chance when an action does not author one. */
export const DEFAULT_ACCURACY = 100;

/**
 * Variance multiplier applied when an action authors no `damage_variance`.
 *
 * Every hit is multiplied by a random number in this range, so identical
 * attacks never land the exact same number twice.
 */
export const DAMAGE_VARIANCE_RANGE: [number, number] = [0.9, 1.1];

/**
 * Power range rolled by a `randomize_power` weapon (bazar martial goods).
 *
 * The authored `power` is multiplied by a value in this range on every landed
 * hit, so a bargain weapon is as likely to overperform as to disappoint. The
 * HUD preview never rolls it (it uses the range's midpoint, `1`).
 */
export const RANDOMIZE_POWER_RANGE: [number, number] = [0.6, 1.4];

/** Extra durability a `cursed` weapon bleeds per action used. */

export const CURSED_WEAR_BONUS = 1;

/** Extra stamina a `cursed` weapon demands of every action it performs. */
export const CURSED_STAMINA_TAX = 2;

/** Chance that a `fragile` weapon breaks on a swing. */
export const FRAGILE_WEAPON_BREAK_CHANCE = 0.08;

/** Fraction of shots that spend ammo when a weapon authors no `consume_chance`. */
export const DEFAULT_AMMO_CONSUME_CHANCE = 1;

/** Fraction of a hit a `reflect` ability throws back when it authors no `fraction`. */
export const DEFAULT_REFLECT_FRACTION = 0.5;

/** Assumed reach when an action does not author one. */
export const DEFAULT_SKILL_RANGE: CombatRange = 'medium';

/** A weapon is a swing or a shot from the front, unless it says otherwise. */
export const DEFAULT_WEAPON_RANGE: CombatRange = 'short';

/** Fraction of incoming damage removed while the target is defending. */
export const DEFEND_DAMAGE_REDUCTION = 0.4;

/** Evasion points granted while bracing (`defend`) until the next turn. */
export const DEFEND_EVASION_BONUS = 8;

/**
 * Stamina a lane change costs.
 *
 * Repositioning is a committed move: it trades a real slice of the unit's
 * endurance for the tactical switch, so it cannot be used as a free shuffle
 * every turn.
 */
export const SWITCH_LINE_STAMINA_COST = 20;

/**
 * Idle-regen payout floor: a resource left unspent regenerates at least this
 * much on the next turn, no matter how small the pool is.
 */
export const RESOURCE_REGEN_MINIMUM = 1;

/**
 * First payout of the idle-regen ladder.
 *
 * The ladder is Fibonacci seeded here, so it runs 4, 4, 8, 12, 20, 32 … and an
 * unspent turn already pays a meaningful slice instead of a single point.
 */
export const RESOURCE_REGEN_START = 4;

/**
 * Idle-regen payout ceiling, as a fraction of the pool's maximum.
 *
 * The payout grows along the seeded Fibonacci ladder above every turn the
 * resource goes unspent, but never past an eighth of the pool per turn.
 */
export const RESOURCE_REGEN_MAX_FRACTION = 1 / 8;

/** Base chance a `flee` attempt succeeds at the unit's panic threshold. */
export const FLEE_CHANCE = 0.5;

/**
 * Ceiling for the flee chance.
 *
 * A unit below its panic threshold rolls between {@link FLEE_CHANCE} and this,
 * rising as its health approaches zero. Even a cornered unit can be caught.
 */
export const MAX_FLEE_CHANCE = 0.9;

/**
 * Health fraction below which a player-controlled unit may try to flee.
 *
 * Enemies get their own threshold from the `ai.flee` block; the player has no
 * `ai` profile, so this is the shared "you are desperate enough" line.
 */
export const PLAYER_FLEE_BELOW_HP = 0.3;

/**
 * Multiplier a `solar` skill gets by day.
 *
 * The day value is `1` — the sun's own hour is how a solar skill is meant to
 * feel — and {@link SOLAR_NIGHT_MULTIPLIER} is how much the borrowed power
 * fades once night falls.
 */
export const SOLAR_DAY_MULTIPLIER = 1.0;

/** Multiplier a `solar` skill gets outside exact day (night and both twilights). */
export const SOLAR_NIGHT_MULTIPLIER = 0.25;

/** Multiplier a `lunar` skill gets at night. */
export const LUNAR_NIGHT_MULTIPLIER = 1.0;

/** Multiplier a `lunar` skill gets outside exact night (day and both twilights). */
export const LUNAR_DAY_MULTIPLIER = 0.25;

/** Multiplier a critical hit deals. */
export const CRIT_MULTIPLIER = 1.5;

/**
 * Fraction of a landed hit a `counter` status throws back at the attacker.
 */
export const COUNTER_REFLECT_FRACTION = 0.5;

/**
 * Lowest hit chance an attack may fall to.
 *
 * A roll of zero would never land, which reads as a broken action rather than
 * a hard one; five points is as bad as a shot gets.
 */
export const MIN_EFFECTIVE_ACCURACY = 5;

/**
 * The four bands of the 24-hour clock.
 *
 * `dawn` runs 05–07, `day` 07–17, `dusk` 17–19 and `night` 19–05. The two
 * twilight bands are the ones where both the sun and the moon are visible.
 */
export const DAWN_START_HOUR = 5;

/** First hour of the day, after dawn. */
export const DAY_START_HOUR = 7;

/** Hour the sun starts going down. */
export const DUSK_START_HOUR = 17;

/** Hour the sun has gone down and the moon rules alone. */
export const NIGHT_START_HOUR = 19;

/**
 * How many of a unit's past turns are remembered.
 *
 * The timeline is what a `rewind` reads, so this is how far back one can go.
 */
export const MAX_REWIND_HISTORY = 12;

/** Feedback entries kept in `CombatState.log` before the oldest are dropped. */
export const MAX_LOG_ENTRIES = 200;

/**
 * Upgraded skill tiers: an entity may reference `[id]_II` … `[id]_V`, which is
 * the catalogue skill `[id]` rebalanced for level 2 … 5 (`[id]` alone = level 1).
 */
export const MAX_SKILL_LEVEL = 5;

/**
 * Power growth per level above 1 (level II = x1.20 … level V = x1.80).
 *
 * Upgrades must read as a reward, not a sidegrade: every tier adds a fifth of
 * the base output, so a mastered skill is visibly worth the investment.
 */
export const SKILL_LEVEL_POWER_GROWTH = 0.2;

/**
 * Mana/stamina growth per level above 1 (level II = x1.04 … level V = x1.16).
 *
 * Deliberately much gentler than the power curve. A maxed skill costs 16% more
 * per cast while delivering 80% more output, so the resource pool still pushes
 * toward a varied kit without making an upgrade feel like a tax.
 */
export const SKILL_LEVEL_COST_GROWTH = 0.04;

/**
 * Extra duration granted to supportive, neutral and opponent-facing effects
 * every N levels above 1.
 *
 * Damage and control magnitudes already grow through the power curve; duration
 * is the supportive counterpart, and it is what makes an upgraded buff, heal,
 * shield or enemy debuff feel stronger instead of merely costing more. Levels
 * II–III add one turn and IV–V add two (`ceil(steps / 2)`), so a `Haste IV`
 * lasts four turns instead of two. Self- and ally-applied negative effects keep
 * their authored duration: extending a recoil or backlash would turn an upgrade
 * into a penalty.
 */
export const SKILL_LEVEL_POSITIVE_TURN_EVERY = 2;
