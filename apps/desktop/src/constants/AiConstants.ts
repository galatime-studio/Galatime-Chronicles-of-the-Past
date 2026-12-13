/**
 * Tunables for the opponent's Utility AI.
 *
 * Kept apart from `DifficultyConstants` (which stays a pure label catalogue) and
 * from the consideration modules (which stay about structure), so a designer can
 * retune the AI in one place. Everything here is a default: an entity's own
 * `ai:` block overrides it field by field.
 */

import type { Difficulty } from './DifficultyConstants';
import type {
    AiConsiderationId,
    AiQuirkId,
    AiStyleId,
    AiTargeting,
    AiThresholds,
    AiTuning,
    AiWeights,
} from '../types/AiType';

/** The balanced profile: what any unit with no `ai:` block plays as. */
export const DEFAULT_AI_WEIGHTS: Record<AiConsiderationId, number> = {
    expected_damage: 1.0,
    kill_secure: 1.6,
    element_edge: 0.3,
    effect_value: 0.5,
    survival: 0.8,
    flee: 0.0,
    heal_ally: 1.2,
    heal_self: 1.4,
    defend: 0.5,
    rest: 0.4,
    // Inert: the AI never gets a `switch_line` candidate. The column stays so
    // the 14-length training vector and already-exported models keep their shape.
    reposition: 0.6,
    resource_guard: 0.3,
    resource_share: 1.0,
    item: 0.8,
};

export const DEFAULT_AI_THRESHOLDS: AiThresholds = {
    wounded: 0.45,
    panic: 0.9,
    restMana: 0.25,
    restStamina: 0.2,
    guardMana: 0.15,
    guardStamina: 0.15,
};

/**
 * Prefer the enemy that is both dangerous and actually reachable, never waste a
 * turn on a target the hit cannot touch. `priority` multiplies the target's
 * threat against the actor by how much of the actor's own hit would land on it,
 * so a low-damage backliner behind a front-liner stops outranking the bruiser in
 * front of her.
 */
export const DEFAULT_AI_TARGETING: AiTargeting = {
    prefer: ['priority'],
    avoid: ['immune', 'reflect'],
};

/** Default "thinking" pause (ms) when an entity authors no `pace`. */
export const DEFAULT_AI_PACE = 350;

/** Panic gate used by `ai.flee: true` when the author gives no threshold. */
export const DEFAULT_AI_FLEE_BELOW_HP = 0.3;

/** Escape chance at the panic gate when `ai.flee` does not name one. */
export const DEFAULT_AI_FLEE_BASE_CHANCE = 0.5;

/**
 * Weight a profile gets for `flee` when it authorises the action but stays
 * silent about the weight. Explicit `weights.flee` always wins.
 */
export const DEFAULT_AI_FLEE_WEIGHT = 1.0;

/** A preset of defaults, merged under any authored override. */
export interface AiStylePreset {
    weights?: AiWeights;
    thresholds?: Partial<AiThresholds>;
    targeting?: Partial<AiTargeting>;
    quirks?: AiQuirkId[];
}

/**
 * The named styles `ai: { style: … }` resolves to.
 *
 * `balanced` is the empty preset (the defaults). Each other style only names the
 * weights/thresholds that make it feel different; everything else inherits.
 */
export const AI_STYLE_PRESETS: Record<AiStyleId, AiStylePreset> = {
    balanced: {},
    brute: {
        // Charges in, never braces, and does not fear the grave by default.
        // An authored `flee:` block can still make a cornered exception.
        weights: { survival: 0.2, heal_self: 0.2, defend: 0.0, kill_secure: 2.0 },
        thresholds: { wounded: 0.2 },
    },
    caster: {
        // Holds the rear, hunts super-effective matches, rests when mana is low.
        weights: { reposition: 1.0, element_edge: 0.8, rest: 0.6 },
        thresholds: { restMana: 0.3, guardMana: 0.2 },
        targeting: { prefer: ['squishiest'] },
    },
    support: {
        // Triage first, brace when there is nobody to mend.
        weights: { heal_ally: 2.2, resource_share: 1.6, defend: 0.9, rest: 0.6, expected_damage: 0.6 },
        thresholds: { restMana: 0.35 },
        targeting: { prefer: ['weakest'] },
    },
    coward: {
        // Braces and mends early, only swings when it must; runners commit to it.
        weights: { survival: 1.6, flee: 1.4, defend: 1.4, heal_self: 1.8, expected_damage: 0.5 },
        thresholds: { wounded: 0.55, panic: 0.6 },
    },
};

/**
 * How the game's difficulty degrades the decision.
 *
 * The AI never cheats: same actions, same costs. Only its read of the board gets
 * blurrier (noise), narrower (disabled considerations, top-k) or jumpier
 * (targetNoise). The lower levels also keep the crowd bias, so they spread
 * damage across the legal aims; hard turns it off and focuses fire. `hardcore`
 * is the same AI as `hard`; it only removes the player's retries.
 *
 * `protagonistBias` keeps the player's character from becoming the default
 * punching bag: easy and normal barely consider singling them out, while hard
 * treats them much closer to any other target. It scales the score only while
 * another aim exists, so a lone protagonist is still attacked normally.
 */
export const AI_DIFFICULTY_TUNING: Record<Difficulty, AiTuning> = {
    easy: {
        noise: 0.3,
        disabled: ['kill_secure', 'element_edge'],
        topK: 3,
        thresholds: {},
        targetNoise: 0.4,
        crowdBias: true,
        protagonistBias: 0.2,
    },
    normal: {
        // A real step below hard: the same considerations, but a blurrier read
        // (noise), a wider shortlist (top-k) and the occasional outright
        // misjudged turn (target noise). Hard keeps the same kit but reads the
        // board cleanly and focuses fire.
        noise: 0.2,
        disabled: [],
        topK: 3,
        thresholds: {},
        targetNoise: 0.12,
        crowdBias: true,
        protagonistBias: 0.35,
    },
    hard: {
        noise: 0.04,
        disabled: [],
        topK: 1,
        thresholds: {},
        targetNoise: 0,
        crowdBias: false,
        protagonistBias: 0.65,
    },
    hardcore: {
        noise: 0.04,
        disabled: [],
        topK: 1,
        thresholds: {},
        targetNoise: 0,
        crowdBias: false,
        protagonistBias: 0.65,
    },
};

/**
 * The levels that change how the opponents play.
 *
 * `hardcore` is deliberately absent: it is the same AI as `hard`, and the level
 * only takes away the player's retries. A picker that offered it would promise a
 * behavioural difference that does not exist.
 */
export const AI_DIFFICULTY_LEVELS: readonly Difficulty[] = ['easy', 'normal', 'hard'];

/**
 * How the player's own side plays, at every difficulty.
 *
 * Difficulty describes the opponents, never the party: a lower level must not
 * make the heroes read the board worse. The party therefore always gets the
 * deterministic best tuning with its own resource threshold, while
 * `AI_DIFFICULTY_TUNING` governs only the units on the other side. The party
 * also turns the crowd bias off: it should finish the target it chooses, not
 * spread damage because an ally already hit it.
 */
export const AI_BEST_TUNING: AiTuning = {
    noise: 0,
    disabled: [],
    topK: 1,
    thresholds: { restMana: 0.35 },
    targetNoise: 0,
    crowdBias: false,
    protagonistBias: 1,
};

/**
 * Two-ply tactical planning.
 *
 * Only the best few Utility candidates are planned, so the cost stays bounded
 * even in a large fight. The bonus is added after the Utility score and is not
 * a learnable weight: it represents the second ply, not a preference.
 */
export const AI_PLANNER_TOP_K = 6;
export const AI_PLANNER_WEIGHT = 0.75;

/**
 * Resource pacing lookahead.
 *
 * The idle regen ladder grows (Fibonacci), so the hit two idle turns buy can be
 * worth several of the chip that is affordable right now — a difference the
 * one-ply `rest` consideration cannot see, because it only reads the pool's
 * current pressure. The lookahead is bounded on purpose: at most
 * {@link AI_PACING_MAX_IDLE_TURNS} idle turns, at most
 * {@link AI_PACING_ACTION_LIMIT} damaging actions priced, no board simulation.
 */
export const AI_PACING_MAX_IDLE_TURNS = 2;
export const AI_PACING_WEIGHT = 0.6;
export const AI_PACING_ACTION_LIMIT = 8;

/**
 * Lane strategy.
 *
 * Breaking the enemy front line is a board change, not a hit: while it holds,
 * every rear unit sits behind the flat rear-line accuracy penalty and out of
 * short reach, and a promotion puts the whole rear line in the open. The bonus
 * is bounded by how much of the candidate's damage goes into that front line,
 * how much enemy health is still hiding behind it, and how much the promotion
 * would raise the actor's damage rate on those rear units.
 */
export const AI_TARGET_STRATEGY_WEIGHT = 0.6;
export const AI_TARGET_STRATEGY_ACTION_LIMIT = 4;

/** AoE damage may sum past one full health bar, but not without a ceiling. */
export const AI_AOE_DAMAGE_CAP = 1.5;

/**
 * Fraction of a health bar that reads as a decisive hit.
 *
 * Damage, mitigation and damage over time are all measured in fractions of a
 * bar, so they divide by the same reference and stay comparable. Without it a
 * hit was worth `damage / maxHp / AI_AOE_DAMAGE_CAP` (about 0.01) while a buff
 * scored against a 40-point stat reference (about 0.6), and the AI would rather
 * re-buff forever than attack. An ordinary attack now lands in the 0.2-0.6
 * band and a finisher saturates at 1.
 */
export const AI_DAMAGE_REFERENCE_FRACTION = 0.1;

/** A heal worth this fraction of the target's max HP counts as a full mend. */
export const AI_HEAL_REFERENCE_FRACTION = 0.25;

/**
 * The mend reference sits below the damage one on purpose: restoring health has
 * to compete with removing it, and a support's upkeep is its whole turn. A heal
 * worth this fraction of the target's bar reads as a full mend, so a modest
 * 18-point team heal is still visible next to a decisive hit.
 */
export const AI_MEND_REFERENCE_FRACTION = 0.05;

/**
 * Health fraction below which a mend counts as a rescue, not just upkeep.
 *
 * A heal that pulls a unit out of kill range keeps its whole contribution in
 * the fight, so it is worth more than the same health restored to a half-full
 * ally. `AI_HEAL_RESCUE_WEIGHT` sets how much that premium adds at zero health.
 */
export const AI_HEAL_RESCUE_THRESHOLD = 0.5;
export const AI_HEAL_RESCUE_WEIGHT = 1.5;

/**
 * Missing-health fraction below which a mend is not worth a turn.
 *
 * A 15%-of-max heal on a target missing 5% is almost entirely overheal: it
 * changes nothing the enemy can see and only spends mana and a turn. The gate
 * is deliberately the same order as an ordinary heal, so a full mend still
 * scores at the injury that justifies it.
 */
export const AI_HEAL_MIN_INJURY_FRACTION = 0.15;

/**
 * Health fraction below which a lone survivor may mend itself without an
 * incoming lethal hit.
 *
 * `wounded` alone was still triage at 42% of a bar, which let a solo unit spend
 * the fight topping itself up. A last ally should wait for a genuinely critical
 * bar; with allies still standing, only a lethal next round justifies the turn.
 */
export const AI_HEAL_SELF_CRITICAL_FRACTION = 0.35;

/**
 * How much the actor's own missing health inflates `heal_self`.
 *
 * Self-healing is already gated by lethality and last-ally status; keeping the
 * old full-strength panic term made a wounded unit value the mend three to
 * eight times more than an attack, which turned every losing solo into a heal
 * loop. The remaining term is a nudge, not an override of the gate.
 */
export const AI_HEAL_SELF_PANIC_SCALE = 0.35;

/**
 * Discount on a self-only mend when the actor's side is losing the race.
 *
 * A heal that cannot buy enough turns to finish the enemy is not progress: it
 * spends mana and a turn while the enemy keeps landing damage. Team mends are
 * exempt because saving an ally can keep that ally's output in the fight; the
 * race read is about the last-ally / solo case where the mend only delays.
 */
export const AI_RACE_HEAL_PENALTY = 0.1;

/** Stat-delta magnitude (attack/defense points) that reads as a "full" effect. */
export const AI_EFFECT_REFERENCE = 40;

/**
 * How far a disliked-but-legal target's score is scaled down (never to zero).
 *
 * A 0.75 floor keeps the preference a nudge: the worst aim still fights at three
 * quarters value, so a strong action on a disliked target can beat a weak one on
 * the favourite. It is high enough that reachability and threat can reorder a
 * choice the old 0.5 floor used to flip outright.
 */
export const AI_TARGET_BIAS_FLOOR = 0.75;

/**
 * How far apart two aims must score before the preference reads as a choice.
 *
 * A pool of targets is rarely identical, but a two-point health difference is
 * noise, not a reason to halve every blow at the healthier one. The spread is
 * capped by this threshold: below it the bias only leans, and at or above it
 * the worst aim pays the full floor.
 */
export const AI_PREFERENCE_DISCRIMINATION = 0.25;

/**
 * How many recent allied actions the crowd check reads.
 *
 * One turn of focus is a plan; a whole fight of it is a pile-on. The window is
 * short enough that an early target choice stops mattering after the line has
 * traded a few blows, and long enough that every unit in a normal party sees the
 * same picture.
 */
export const AI_TARGET_CROWD_WINDOW = 8;

/** How much each extra allied aim on the same target discounts it. */
export const AI_TARGET_CROWD_PENALTY = 0.25;

/** The lowest multiplier a heavily focused target can reach. */
export const AI_TARGET_CROWD_FLOOR = 0.35;

/** Guards the threat normalisation against a divide by zero. */
export const AI_MIN_THREAT = 1;

/**
 * Share of its bar a unit must have lost before bracing is worth a turn.
 *
 * Below it, mitigation is discounted proportionally: an unhurt unit that braces
 * spends a turn and changes nothing, while the enemy keeps acting. This is what
 * stops a losing 1-v-2 from turning into "brace forever and lose slowly".
 */
export const AI_BRACE_HP_FRACTION = 0.35;

/**
 * Discount on a brace that is not preventing death.
 *
 * Bracing is tempo, not progress. Unless the incoming round would kill the unit,
 * a brace buys a round of life at the cost of a round of damage, so it is priced
 * at a quarter of the health it saves. A losing unit would otherwise brace
 * forever against two enemies acting three times each.
 */
export const AI_BRACE_SPECULATION = 0.25;

/**
 * How much of the threat upper bound is assumed to be real before the log says
 * otherwise. Enemies buff, rest and shuffle; half of "every enemy lands its best
 * hit every turn" is a fair opening guess.
 */
export const AI_THREAT_REALISM_DISCOUNT = 0.5;

/**
 * Worth of one turn of a *doubled* stat, in decisive hits.
 *
 * `+100% attack for one turn` roughly doubles one hit, and a hit is worth about
 * a quarter of the decisive-hit reference once accuracy and mitigation are in the
 * way. It also makes the numbers comparable: a `+10% attack, three turns` buff
 * reads ~0.07 against an ordinary attack's ~0.14, so casting is a choice and not
 * a free win.
 */
export const AI_STAT_TURN_VALUE = 0.25;

/** Ceiling for a single effect's stat payload, so one huge buff cannot dominate. */
export const AI_STAT_EFFECT_CAP = 0.5;

/**
 * How much more a wounded unit values protection.
 *
 * `survival` scores in fractions of the unit's own health bar, so this is the
 * only place low health inflates the term — enough to prefer bracing over a
 * scratch when the next hit could end the unit, not enough to outbid killing
 * the attacker.
 */
export const AI_WOUNDED_SURVIVAL_URGENCY = 1.5;

/**
 * Situational model.
 *
 * The decider snapshots the board and the recent log once per decision, then
 * scales the profile's weights by how the fight is going. A fight that has time
 * left rewards setting up; a fight about to end rewards finishing. The snapshot
 * is derived state only: it never enters `CombatState`.
 */
export const AI_SITUATION_HISTORY_EVENTS = 40;

/** Rounds a "normal" fight is expected to last; the horizon's reference. */
export const AI_FUTURE_REFERENCE_ROUNDS = 3;

/** Never plan for fewer than this many rounds, nor for more than the cap. */
export const AI_HORIZON_MIN_ROUNDS = 0.5;
export const AI_HORIZON_MAX_ROUNDS = 20;

/** How far `AI_FUTURE_REFERENCE_ROUNDS` may be stretched when read as a window. */
export const AI_SETUP_WINDOW_MIN = 0.35;
export const AI_SETUP_WINDOW_MAX = 1.75;

/** Bounds on any single dynamic weight multiplier. */
export const AI_MODULATION_MIN = 0.4;
export const AI_MODULATION_MAX = 2.2;

/** A factor this far from `1` is worth explaining in the modulation notes. */
export const AI_MODULATION_NOTE_THRESHOLD = 0.15;

/** Turns left before the horizon stops discounting a setup's payoff. */
export const AI_HORIZON_TURN_FLOOR = 1;

/**
 * How many of a unit's recent actions the support penalty looks at.
 *
 * Support is setup, not a rotation. A unit that buffs every turn keeps several
 * overlapping statuses up while never attacking. The check is a window rather
 * than a raw streak: interleaving one hit must not reset the budget and let the
 * unit return to decorating itself the next turn.
 */
export const AI_SUPPORT_WINDOW = 6;

/**
 * How many supportive casts fit inside the window before the penalty starts.
 *
 * Two casts leave room for a real setup — a defensive buff, an offensive one and
 * then a speed or accuracy buff — without letting a unit spend the whole fight
 * decorating itself. The third cast and beyond are discounted.
 */
export const AI_SUPPORT_ALLOWANCE = 2;

/** How much each supportive cast past the allowance discounts the next one. */
export const AI_SUPPORT_SATURATION_PENALTY = 0.6;

/** The lowest multiplier a saturated support window can reach. */
export const AI_SUPPORT_SATURATION_FLOOR = 0.15;

/**
 * How strongly a wounded teammate raises the `item` weight.
 *
 * A potion is not only the actor's own stopgap: the team's healer may be the one
 * carrying it. The term is deliberately smaller than the actor's own wound and
 * stays inside the modulation clamps.
 */
export const AI_ITEM_ALLY_HURT_WEIGHT = 0.45;

/**
 * How strongly a fallen teammate raises the `item` weight.
 *
 * Items are otherwise a stopgap for the actor's own wounds (`1 + 0.8 * ownHp`).
 * A team on its feet with an ally down still has a reason to open the bag, and
 * the revive item needs that weight to compete with an ordinary attack. The
 * factor stays bounded by the modulation clamps and only raises the item
 * preference; the item consideration itself decides whether a particular item
 * is worth the turn.
 */
export const AI_ITEM_FALLEN_ALLY_WEIGHT = 1.1;
