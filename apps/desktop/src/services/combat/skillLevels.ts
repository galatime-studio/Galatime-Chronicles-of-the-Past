/**
 * Upgraded skill tiers (`[id]_II` … `[id]_V`).
 *
 * An entity may reference an upgraded version of a catalogue skill by suffixing
 * its id with a roman numeral: `freeze_ii` means "the `freeze` skill, level 2".
 * The catalogue only ever authors the base skill (level 1) — the tiers are
 * derived here, so one authored entry feeds every upgrade level (2 → II,
 * 3 → III, 4 → IV, 5 → V).
 *
 * Balance intent (all tunables in `CombatConstants`):
 *
 * - **Worth taking:** power grows +20%/level while cost grows only +4%/level,
 *   so a level V skill delivers 80% more output for 16% more mana — clearly
 *   stronger per cast and per resource point than level I.
 * - **Support keeps pace:** supportive, neutral and opponent-facing effects also
 *   gain duration (+1 turn at II and III, +2 at IV and V), so an upgraded buff,
 *   heal or debuff is not just a more expensive copy of the base skill.
 *   Self- and ally-applied negative effects (recoil, backlash) keep their
 *   authored duration so an upgrade never extends a self-inflicted penalty.
 * - **No hidden tax:** tiers never add cooldown. The higher absolute cost is the
 *   trade-off; an upgrade must not make a skill slower to come back.
 *
 * Everything here is pure — no catalogue or session access — so the derivation
 * is unit-testable and usable from both the combat builder and the content API.
 */

import {
    MAX_SKILL_LEVEL,
    SKILL_LEVEL_COST_GROWTH,
    SKILL_LEVEL_POSITIVE_TURN_EVERY,
    SKILL_LEVEL_POWER_GROWTH,
} from '../../constants/CombatConstants';
import type { AttackEffect, PublicAttack } from '../../types/AttackDataType';
import { asRecord, ceilCombatValue, readNumber } from '../../utils/combatUtils';

/** Suffix → level. Anything else (or no suffix at all) is the authored level 1. */
const SKILL_LEVEL_SUFFIXES: Record<string, number> = {
    ii: 2,
    iii: 3,
    iv: 4,
    v: 5,
};

/** Level → display label; level 1 is the base tier, printed as `I` in the skill tree. */
const SKILL_LEVEL_LABELS: Record<number, string> = {
    1: 'I',
    2: 'II',
    3: 'III',
    4: 'IV',
    5: 'V',
};

/** One resolved skill reference: the catalogue entry plus its upgrade tier. */
export interface SkillLevelRef {
    /** Catalogue id the level derives from (`freeze_ii` → `freeze`). */
    baseId: string;
    /** 1 when the id is authored without a roman-numeral suffix. */
    level: number;
}

/**
 * Splits `[id]_[roman]` into its base id and level.
 *
 * Case-insensitive (`freeze_ii` and `freeze_II` both work) and suffix-anchored,
 * so ids that merely contain those letters (`water_gun`) stay level 1. An
 * unknown numeral (`_vi`, `_i`) is *not* a tier: the id is taken as authored.
 */
export function parseSkillLevelId(skillId: string): SkillLevelRef {
    const trimmed = skillId.trim();
    const match = /^(.+)_([iv]+)$/i.exec(trimmed);
    if (!match) return { baseId: trimmed, level: 1 };

    const level = SKILL_LEVEL_SUFFIXES[match[2].toLowerCase()] ?? 1;
    return level > 1 ? { baseId: match[1], level } : { baseId: trimmed, level: 1 };
}

/** `2 → 'II'`, `3 → 'III'`, `4 → 'IV'`, `5 → 'V'`; `'I'` for level 1. */
export function skillLevelLabel(level: number): string {
    return SKILL_LEVEL_LABELS[Math.min(Math.max(Math.round(level), 1), MAX_SKILL_LEVEL)] ?? '';
}

/**
 * Skill id holding a base skill's tier: `night`, 2 → `night_ii`; level 1
 * returns the base id unchanged (the catalogue only authors level 1).
 */
export function skillIdForLevel(baseId: string, level: number): string {
    const target = Math.min(Math.max(Math.round(level), 1), MAX_SKILL_LEVEL);
    if (target <= 1) return baseId;
    return `${baseId}_${(SKILL_LEVEL_LABELS[target] ?? '').toLowerCase()}`;
}

/** Output multiplier of a tier (`1` at level 1, `1.20` at II … `1.80` at V). */
export function skillLevelPowerFactor(level: number): number {
    const target = Math.min(Math.max(Math.round(level), 1), MAX_SKILL_LEVEL);
    return 1 + SKILL_LEVEL_POWER_GROWTH * (target - 1);
}

/**
 * Scales a damage-power specification (`10`, `{ kind: 'fixed', value }` or
 * `{ min, max }`) by `factor`, rounding each bound up to a whole number.
 *
 * Power is always displayed and compared as an integer (`66 ×1.6 → 106`), and
 * an upgraded tier must never read lower than the previous one.
 */
function scalePower(power: unknown, factor: number): number | Record<string, unknown> {
    if (typeof power === 'number') return ceilCombatValue(power * factor);
    const spec = asRecord(power);
    if (!spec) return power as number | Record<string, unknown>;

    const next: Record<string, unknown> = { ...spec };
    for (const key of ['value', 'min', 'max'] as const) {
        const amount = readNumber(next[key], Number.NaN);
        if (Number.isFinite(amount)) next[key] = ceilCombatValue(amount * factor);
    }
    return next;
}

/** Scales a cost that must stay whole, keeping the nearest integer. */
function scaleRounded(value: unknown, factor: number): number {
    const amount = readNumber(value, Number.NaN);
    if (!Number.isFinite(amount)) return readNumber(value, 0);
    return Math.round(amount * factor);
}

/** Scales a flat output amount (damage, heal, buff, debuff, shield) up to a whole number. */
function scaleOutput(value: unknown, factor: number): number {
    const amount = readNumber(value, Number.NaN);
    if (!Number.isFinite(amount)) return readNumber(value, 0);
    return ceilCombatValue(amount * factor);
}

/** Clamps a fraction-style value (chances, percentages stored as 0…1). */
function clampFraction(value: number): number {
    return Math.min(1, Math.max(0, Number(value.toFixed(4))));
}

/** Scales a number around 1: `1.15 ×1.2 → 1.18`, `0.6 ×1.2 → 0.52`. */
function scaleAroundOne(value: unknown, factor: number): number | undefined {
    const amount = readNumber(value, Number.NaN);
    if (!Number.isFinite(amount)) return undefined;
    return Number((1 + (amount - 1) * factor).toFixed(4));
}

/** Scales a record of multiplier-style values around 1 (`stat_multipliers`, costs, walls). */
function scaleAroundOneRecord<T extends Record<string, number>>(record: T, factor: number): T {
    const next: Record<string, number> = {};
    for (const [key, raw] of Object.entries(record)) {
        next[key] = scaleAroundOne(raw, factor) ?? raw;
    }
    return next as T;
}

/** Clones a numeric record (buff/debuff/regen/drain) with every value scaled. */
function scaleNumericRecord<T extends Record<string, number>>(record: T, factor: number): T {
    const next: Record<string, number> = {};
    for (const [key, raw] of Object.entries(record)) next[key] = scaleOutput(raw, factor);
    return next as T;
}

/** Scopes whose debuffs land on the caster's opponents; extending those rewards mastery. */
const OPPONENT_EFFECT_SCOPES = new Set(['target', 'enemies_all', 'enemies_lane', 'enemies_one']);

function gainsExtraTurns(effect: AttackEffect): boolean {
    if (effect.polarity !== 'negative') return true;
    return typeof effect.apply_to === 'string' && OPPONENT_EFFECT_SCOPES.has(effect.apply_to);
}

/**
 * Copies an effect with its numeric output scaled by the level's power factor.
 *
 * Only *output* numbers move: flat `damage`, `resource_regen`/`resource_drain`,
 * `buff`/`debuff` magnitudes and the other effect outputs below (so a pure
 * buff, heal or shield skill also gets stronger — otherwise its upgrade would
 * cost more for the exact same effect). Control knobs stay authored:
 * `can_stack`, `status_effect`, `apply_to`, target scopes and move specs.
 *
 * Supportive and neutral effects gain `extraTurns`, and so do debuffs aimed at
 * the opponents: duration is the supportive half of the tier curve. Self- and
 * ally-applied negative effects (recoil, backlash) keep their authored
 * duration, so an upgrade never extends a self-inflicted penalty.
 */
function scaleEffect(effect: AttackEffect, factor: number, extraTurns: number): AttackEffect {
    const next: AttackEffect = { ...effect };

    if (gainsExtraTurns(effect) && extraTurns > 0) {
        if (typeof effect.turns === 'number' && effect.turns > 0) {
            next.turns = effect.turns + extraTurns;
        } else if (Array.isArray(effect.turns)) {
            next.turns = [effect.turns[0] + extraTurns, effect.turns[1] + extraTurns];
        }
    }

    if (effect.damage !== undefined) next.damage = scaleRounded(effect.damage, factor);
    if (effect.resource_regen) next.resource_regen = scaleNumericRecord(effect.resource_regen, factor);
    if (effect.resource_drain) next.resource_drain = scaleNumericRecord(effect.resource_drain, factor);
    if (effect.buff) next.buff = scaleNumericRecord(effect.buff, factor);
    if (effect.debuff) next.debuff = scaleNumericRecord(effect.debuff, factor);
    // The per-turn payouts are output too: a stronger tier regenerates more.
    if (effect.regen_per_turn) next.regen_per_turn = scaleNumericRecord(effect.regen_per_turn, factor);
    if (effect.self_upkeep) next.self_upkeep = scaleNumericRecord(effect.self_upkeep, factor);
    if (effect.deferred_cost) next.deferred_cost = scaleNumericRecord(effect.deferred_cost, factor);
    if (effect.heal !== undefined) next.heal = scaleRounded(effect.heal, factor);
    if (effect.damage_per_turn !== undefined) next.damage_per_turn = scaleRounded(effect.damage_per_turn, factor);
    // Percent heals and regenerators are output too; their caps ride the same
    // tier curve as flat healing.
    if (effect.heal_percent_of_max !== undefined) {
        next.heal_percent_of_max = scaleRounded(effect.heal_percent_of_max, factor);
    }
    if (effect.regen_per_turn_percent) {
        next.regen_per_turn_percent = scaleNumericRecord(effect.regen_per_turn_percent, factor);
    }
    // Percent-of-max restores, shields and on-kill fractions are output too.
    if (effect.resource_regen_percent_of_max) {
        next.resource_regen_percent_of_max = scaleNumericRecord(effect.resource_regen_percent_of_max, factor);
    }
    if (effect.random_resource_regen) {
        next.random_resource_regen = {
            ...effect.random_resource_regen,
            percent: scaleRounded(effect.random_resource_regen.percent, factor),
        };
    }
    if (effect.random_resource_regen_per_turn) {
        next.random_resource_regen_per_turn = {
            ...effect.random_resource_regen_per_turn,
            percent: scaleRounded(effect.random_resource_regen_per_turn.percent, factor),
        };
    }
    // The per-landing effect chance improves with the tier; identity fields
    // (`status_effect`, `apply_to`, stacking) stay authored.
    if (effect.effect_hit_chance !== undefined) {
        next.effect_hit_chance = clampFraction(effect.effect_hit_chance * factor);
    }
    if (effect.spend_trigger) {
        next.spend_trigger = {
            ...effect.spend_trigger,
            damage: scaleRounded(effect.spend_trigger.damage, factor),
            heal_to_source: scaleRounded(effect.spend_trigger.heal_to_source, factor),
        };
    }
    if (effect.heal_on_kill_percent !== undefined) {
        next.heal_on_kill_percent = clampFraction(effect.heal_on_kill_percent * factor);
    }
    if (effect.shield) {
        const shield: NonNullable<AttackEffect['shield']> = { ...effect.shield };
        if (shield.percent_of_max_hp !== undefined) shield.percent_of_max_hp = scaleRounded(shield.percent_of_max_hp, factor);
        if (shield.hit_chance !== undefined) shield.hit_chance = clampFraction(shield.hit_chance * factor);
        if (shield.max_hits !== undefined) shield.max_hits = scaleRounded(shield.max_hits, factor);
        next.shield = shield;
    }
    // Multipliers and rate-style values grow away from their neutral point.
    if (effect.stat_multipliers) next.stat_multipliers = scaleAroundOneRecord(effect.stat_multipliers, factor);
    if (effect.element_damage) next.element_damage = scaleAroundOneRecord(effect.element_damage, factor);
    if (effect.element_power) next.element_power = scaleAroundOneRecord(effect.element_power, factor);
    if (effect.cost_multiplier) next.cost_multiplier = scaleAroundOneRecord(effect.cost_multiplier, factor);
    if (effect.fire_wall) {
        const wall: NonNullable<AttackEffect['fire_wall']> = { ...effect.fire_wall };
        if (wall.ranged_weapon !== undefined) wall.ranged_weapon = scaleAroundOne(wall.ranged_weapon, factor) ?? wall.ranged_weapon;
        if (wall.projectile !== undefined) wall.projectile = scaleAroundOne(wall.projectile, factor) ?? wall.projectile;
        if (wall.physical !== undefined) wall.physical = scaleAroundOne(wall.physical, factor) ?? wall.physical;
        next.fire_wall = wall;
    }
    if (effect.effect_magnitude_multiplier !== undefined) {
        next.effect_magnitude_multiplier = scaleAroundOne(effect.effect_magnitude_multiplier, factor)
            ?? effect.effect_magnitude_multiplier;
    }
    if (effect.damage_reduction) {
        const reduction: NonNullable<AttackEffect['damage_reduction']> = {
            ...effect.damage_reduction,
            percent: clampFraction(effect.damage_reduction.percent * factor),
            charges: scaleRounded(effect.damage_reduction.charges, factor),
        };
        if (effect.damage_reduction.heal_adjacent_percent !== undefined) {
            reduction.heal_adjacent_percent = scaleRounded(effect.damage_reduction.heal_adjacent_percent, factor);
        }
        next.damage_reduction = reduction;
    }
    // Field and trap payouts: duration grows by the supportive tier curve and
    // the flat payouts ride the output curve.
    if (effect.weather) {
        const weather: NonNullable<AttackEffect['weather']> = { ...effect.weather };
        if (weather.rounds !== undefined) weather.rounds = Math.max(1, weather.rounds + extraTurns);
        if (weather.chip_damage !== undefined) weather.chip_damage = scaleRounded(weather.chip_damage, factor);
        next.weather = weather;
    }
    if (effect.phase_rounds !== undefined) {
        next.phase_rounds = Math.max(1, effect.phase_rounds + extraTurns);
    }
    if (effect.cleanse_per_turn) {
        next.cleanse_per_turn = {
            ...effect.cleanse_per_turn,
            count: Math.max(1, scaleRounded(effect.cleanse_per_turn.count, factor)),
        };
    }
    if (effect.cleanse !== undefined) {
        next.cleanse = Math.max(1, scaleRounded(effect.cleanse, factor));
    }
    if (effect.charges) {
        next.charges = { ...effect.charges, max: Math.max(1, scaleRounded(effect.charges.max, factor)) };
    }
    if (effect.burst_threshold_down !== undefined) {
        next.burst_threshold_down = scaleRounded(effect.burst_threshold_down, factor);
    }
    if (effect.gravity_zone) {
        next.gravity_zone = {
            ...effect.gravity_zone,
            ...(effect.gravity_zone.speed_per_turn !== undefined
                ? { speed_per_turn: scaleRounded(effect.gravity_zone.speed_per_turn, factor) }
                : {}),
        };
    }
    if (effect.echo_mark) {
        next.echo_mark = {
            ...effect.echo_mark,
            percent: Math.min(100, scaleRounded(effect.echo_mark.percent, factor)),
            ...(effect.echo_mark.delay_turns !== undefined
                ? { delay_turns: scaleRounded(effect.echo_mark.delay_turns, factor) }
                : {}),
        };
    }
    if (effect.rewind_each_turn?.turns !== undefined) {
        next.rewind_each_turn = {
            ...effect.rewind_each_turn,
            turns: Math.max(1, scaleRounded(effect.rewind_each_turn.turns, factor)),
        };
    }
    if (effect.rewind?.turns !== undefined) {
        next.rewind = { ...effect.rewind, turns: Math.max(1, scaleRounded(effect.rewind.turns, factor)) };
    }
    if (effect.intercept) {
        const intercept: NonNullable<AttackEffect['intercept']> = { ...effect.intercept };
        if (intercept.hits !== undefined) intercept.hits = Math.max(1, scaleRounded(intercept.hits, factor));
        if (intercept.break_chance !== undefined) {
            intercept.break_chance = clampFraction(1 + (intercept.break_chance - 1) * factor);
        }
        next.intercept = intercept;
    }
    if (effect.regen_lowest_percent !== undefined) {
        next.regen_lowest_percent = scaleRounded(effect.regen_lowest_percent, factor);
    }
    if (effect.regen_bonus_per_negative !== undefined) {
        next.regen_bonus_per_negative = scaleRounded(effect.regen_bonus_per_negative, factor);
    }
    if (effect.regen_bonus_per_dot_percent !== undefined) {
        next.regen_bonus_per_dot_percent = scaleRounded(effect.regen_bonus_per_dot_percent, factor);
    }
    if (effect.drain_percent_of_max_hp) {
        next.drain_percent_of_max_hp = {
            ...effect.drain_percent_of_max_hp,
            percent: scaleRounded(effect.drain_percent_of_max_hp.percent, factor),
        };
    }
    if (effect.drain_per_turn) {
        next.drain_per_turn = {
            ...effect.drain_per_turn,
            percent_of_max: scaleRounded(effect.drain_per_turn.percent_of_max, factor),
        };
    }
    // Randomized curse/gift magnitudes and flat on-kill heals are output too.
    if (effect.random_debuff?.amount !== undefined) {
        next.random_debuff = { ...effect.random_debuff, amount: scaleOutput(effect.random_debuff.amount, factor) };
    }
    if (effect.random_buff?.amount !== undefined) {
        next.random_buff = { ...effect.random_buff, amount: scaleOutput(effect.random_buff.amount, factor) };
    }
    if (effect.heal_on_kill !== undefined) next.heal_on_kill = scaleRounded(effect.heal_on_kill, factor);
    // Chaos outputs: marks, detonations, jumps and fields grow with the tier.
    if (effect.detonate_on_turn) {
        next.detonate_on_turn = {
            ...effect.detonate_on_turn,
            power: scaleOutput(effect.detonate_on_turn.power, factor),
            scale_per_turn: effect.detonate_on_turn.scale_per_turn === undefined
                ? undefined
                : scaleOutput(effect.detonate_on_turn.scale_per_turn, factor),
            max_power: effect.detonate_on_turn.max_power === undefined || effect.detonate_on_turn.max_power === Number.POSITIVE_INFINITY
                ? effect.detonate_on_turn.max_power
                : scaleOutput(effect.detonate_on_turn.max_power, factor),
        };
    }
    if (effect.chain_detonation) {
        next.chain_detonation = {
            ...effect.chain_detonation,
            power: scaleOutput(effect.chain_detonation.power, factor),
        };
    }
    if (effect.conductor) {
        next.conductor = {
            ...effect.conductor,
            jump_power: scaleOutput(effect.conductor.jump_power, factor),
        };
    }
    if (effect.reflect) {
        next.reflect = { ...effect.reflect, power: scaleOutput(effect.reflect.power, factor) };
    }
    if (effect.trip_on_action) {
        next.trip_on_action = {
            ...effect.trip_on_action,
            damage: scaleRounded(effect.trip_on_action.damage, factor),
            expire_damage: effect.trip_on_action.expire_damage === undefined
                ? undefined
                : scaleRounded(effect.trip_on_action.expire_damage, factor),
        };
    }
    if (effect.evade_next?.power !== undefined) {
        next.evade_next = { ...effect.evade_next, power: scaleOutput(effect.evade_next.power, factor) };
    }
    if (effect.on_death_blast) {
        next.on_death_blast = { power: scaleOutput(effect.on_death_blast.power, factor) };
    }
    if (effect.shatter_on_damage_type) {
        next.shatter_on_damage_type = {
            ...effect.shatter_on_damage_type,
            damage_per_turn: scaleRounded(effect.shatter_on_damage_type.damage_per_turn ?? 0, factor),
        };
    }
    if (effect.fossilize_on_expiry) {
        next.fossilize_on_expiry = {
            ...effect.fossilize_on_expiry,
            break_power: scaleOutput(effect.fossilize_on_expiry.break_power ?? 0, factor),
        };
    }
    if (effect.on_expiry_damage) {
        next.on_expiry_damage = {
            ...effect.on_expiry_damage,
            power: scaleOutput(effect.on_expiry_damage.power, factor),
        };
    }
    if (effect.rift_mark) {
        next.rift_mark = {
            ...effect.rift_mark,
            power: scaleOutput(effect.rift_mark.power, factor),
        };
    }
    if (effect.chant) {
        next.chant = {
            ...effect.chant,
            damage_per_charge: scaleRounded(effect.chant.damage_per_charge ?? 0, factor),
        };
    }

    return next;
}

/**
 * Returns a copy of `skill` rebalanced for `level` (1 or below = unchanged).
 *
 * The input is never mutated: every touched field is rebuilt, so the shared
 * catalogue cache stays pristine no matter how many tiers are resolved.
 *
 * What moves per level above 1:
 * - `power` and `damage.power`: ×(1 + 20% × steps)
 * - `costs.mana` / `costs.stamina`: ×(1 + 4% × steps), rounded
 * - positive effect `turns`: +1 at II/III, +2 at IV/V
 * - effect output numbers (`damage`, regen/drain, buffs/debuffs): × power factor
 * - `name`: suffixed with the roman tier (`Freeze` → `Freeze II`)
 * - `level`: the resolved tier, for UI and AI callers that need it
 *
 * Everything else — accuracy, hit count, variance, targeting, range, cooldown,
 * negative effect duration and effect chance — is deliberately left alone:
 * upgrades must never introduce a drawback.
 */
export function applySkillLevel(skill: PublicAttack, level: number): PublicAttack {
    const target = Math.min(Math.max(Math.round(level), 1), MAX_SKILL_LEVEL);
    if (target <= 1) return skill;

    const steps = target - 1;
    const powerFactor = 1 + SKILL_LEVEL_POWER_GROWTH * steps;
    const costFactor = 1 + SKILL_LEVEL_COST_GROWTH * steps;
    const extraTurns = Math.ceil(steps / SKILL_LEVEL_POSITIVE_TURN_EVERY);
    const label = skillLevelLabel(target);

    const next: PublicAttack = { ...skill, level: target };
    if (label) next.name = `${skill.name} ${label}`;

    // `damage.power` and the top-level `power` fallback are both read by the
    // action factory (`damage?.power ?? skill.power`), so both must move.
    if (skill.damage) {
        const damage: Record<string, unknown> = { ...skill.damage };
        if (damage.power !== undefined) damage.power = scalePower(damage.power, powerFactor);
        next.damage = damage;
    }
    if (skill.power !== undefined) next.power = scalePower(skill.power, powerFactor);

    const authoredCosts = asRecord(skill.costs) ?? {};
    next.costs = {
        mana: scaleRounded(authoredCosts.mana, costFactor),
        stamina: scaleRounded(authoredCosts.stamina, costFactor),
        // Blood prices are paid in health, not mastery: they never grow with a tier.
        hp: Math.round(readNumber(authoredCosts.hp, 0)),
        // Blood prices are a share of max HP: mastery never inflates them.
        hp_percent_max: readNumber(authoredCosts.hp_percent_max, 0),
        // Upgrades never buy extra wait: the authored cooldown is final.
        cooldown: Math.round(readNumber(authoredCosts.cooldown, 0)),
    };

    if (Array.isArray(skill.effects)) {
        next.effects = skill.effects.map((effect) => scaleEffect(effect, powerFactor, extraTurns));
    }

    // Chaos action outputs that are not driven by `power` (secondary blasts,
    // shrapnel, backline clips and friendly splash) scale with the tier too.
    if (skill.shrapnel) {
        next.shrapnel = { ...skill.shrapnel, power: scaleOutput(skill.shrapnel.power, powerFactor) };
    }
    if (skill.backlane_splash) {
        next.backlane_splash = { ...skill.backlane_splash, power: scaleOutput(skill.backlane_splash.power, powerFactor) };
    }
    if (skill.friendly_fire?.damage !== undefined) {
        next.friendly_fire = { ...skill.friendly_fire, damage: scaleOutput(skill.friendly_fire.damage, powerFactor) };
    }
    if (skill.on_kill_detonation) {
        next.on_kill_detonation = {
            ...skill.on_kill_detonation,
            power: scaleOutput(skill.on_kill_detonation.power, powerFactor),
        };
    }
    if (skill.damage_taken_scaling) {
        next.damage_taken_scaling = {
            ...skill.damage_taken_scaling,
            per_point: skill.damage_taken_scaling.per_point * powerFactor,
        };
    }
    if (skill.aftershock) {
        next.aftershock = {
            ...skill.aftershock,
            power: scaleOutput(skill.aftershock.power, powerFactor),
        };
    }

    // Resurrection percentages (`oath_of_*`) are the skill's output too.
    if (skill.resurrect) {
        const resurrect: NonNullable<PublicAttack['resurrect']> = { ...skill.resurrect };
        if (resurrect.hp_percent !== undefined) {
            resurrect.hp_percent = Math.min(100, scaleRounded(resurrect.hp_percent, powerFactor));
        }
        if (resurrect.mana_percent !== undefined) {
            resurrect.mana_percent = Math.min(100, scaleRounded(resurrect.mana_percent, powerFactor));
        }
        if (resurrect.stamina_percent !== undefined) {
            resurrect.stamina_percent = Math.min(100, scaleRounded(resurrect.stamina_percent, powerFactor));
        }
        next.resurrect = resurrect;
    }

    return next;
}

/**
 * Whether resolving `skill` at `level` changes anything besides its display
 * name, tier and costs. Pure-flag utilities (`sky`, `anchor`) have no numeric
 * output to scale and are therefore not upgradeable.
 */
export function skillTierChangesOutput(skill: PublicAttack, level: number): boolean {
    if (skill.rune_fate) return true;
    const comparable = (value: PublicAttack): string => {
        const copy: Record<string, unknown> = { ...value };
        delete copy.name;
        delete copy.level;
        delete copy.costs;
        return JSON.stringify(copy);
    };
    return comparable(applySkillLevel(skill, level)) !== comparable(applySkillLevel(skill, 1));
}
