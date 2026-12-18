/**
 * Authored effect parsing and effect-instance construction.
 */

import type {
    AttackEffect,
    AttackResourceAmounts,
} from '../../../types/AttackDataType';
import type {
    CombatEffectInstance,
    CombatEffectPolarity,
    CombatMoveSpec,
    CombatRandom,
    CombatResourceId,
    CombatRewindSpec,
    CombatStatDelta,
    DamageType,
} from '../../../types/CombatType';
import {
    asRecord,
    ceilCombatValue,
    clamp,
    readBoolean,
    readNumber,
    readStatDelta,
    readString,
    readVariance,
} from '../../../utils/combatUtils';
import { HEAL_REFERENCE_MATK } from '../../../constants/CombatConstants';

/** Resolves an authored turn count; a `[min, max]` pair takes the longer side. */
export function resolveTurns(raw: AttackEffect['turns']): number | null {
    if (typeof raw === 'number' && Number.isFinite(raw)) return Math.max(1, Math.round(raw));
    if (Array.isArray(raw) && raw.length >= 2) {
        const a = readNumber(raw[0], Number.NaN);
        const b = readNumber(raw[1], Number.NaN);
        if (Number.isFinite(a) && Number.isFinite(b)) return Math.max(1, Math.round(Math.max(a, b)));
    }
    return null;
}

/** Chance the effect lands; defaults to certain. */
export function effectChance(effect: AttackEffect): number {
    const record = asRecord(effect) ?? {};
    const raw = readNumber(record.effect_hit_chance, Number.NaN);
    const fallback = readNumber(record.apply_chance, Number.NaN);
    const value = Number.isFinite(raw) ? raw : Number.isFinite(fallback) ? fallback : 1;
    if (value <= 0) return 0;
    return clamp(value <= 1 ? value : value / 100, 0, 1);
}

/** Action kinds an authored effect forbids (`prevent_actions`), or `null`.
 *
 * Effects authored on skills and weapons use the same field as abilities, so a
 * `Stun` written on a weapon blocks attacks exactly like one written in an
 * ability (`silenced`-style gating in `combatService.actionAvailability`).
 */
function readPreventActions(effect: AttackEffect): string[] | null {
    const raw = asRecord(effect)?.prevent_actions;
    if (!Array.isArray(raw)) return null;
    const kinds = raw
        .filter((entry): entry is string => typeof entry === 'string')
        .map((entry) => entry.trim())
        .filter((entry) => entry !== '');
    return kinds.length > 0 ? kinds : null;
}

/** Scales every flat value of a stat delta up to a whole number. */
export function scaleStatDelta(
    delta: CombatStatDelta | null,
    factor: number,
): CombatStatDelta | null {
    if (!delta) return null;
    const scaled: Record<string, number> = {};
    for (const [key, value] of Object.entries(delta as Record<string, number>)) {
        // Magnitude rounds up away from zero, so a negative delta keeps its sign.
        scaled[key] = ceilCombatValue(value * factor);
    }
    return scaled as CombatStatDelta;
}

/**
 * Reads a `move` effect's instruction.
 *
 * `who` says whether the caster or the target steps across, and `to_line`
 * where they land (`other` means "the line they are not in").
 */
export function readMoveSpec(effect: AttackEffect): CombatMoveSpec | null {
    const spec = asRecord(asRecord(effect)?.move);
    if (!spec) return null;

    const who = readString(spec.who, 'target');
    const toLine = readString(spec.to_line, 'other');

    return {
        who: who === 'self' ? 'self' : 'target',
        toLine: toLine === 'front' || toLine === 'rear' ? toLine : 'other',
        swapWithCaster: readBoolean(spec.swap_with_caster, false),
    };
}

/**
 * Reads a `rewind` effect's instruction.
 *
 * `turns` says how far back to go; left out, the rewind goes all the way to
 * the start of the fight. `resources` says which pools go back; left out,
 * every pool does.
 */
export function readRewindSpec(effect: AttackEffect): CombatRewindSpec | null {
    const spec = asRecord(asRecord(effect)?.rewind);
    if (!spec) return null;

    const turns = readNumber(spec.turns, Number.NaN);
    const resources = Array.isArray(spec.resources)
        ? spec.resources.filter((entry): entry is 'hp' | 'mana' | 'stamina' =>
            entry === 'hp' || entry === 'mana' || entry === 'stamina')
        : [];

    return {
        // `0` — like an absent field — means "all the way back".
        turns: Number.isFinite(turns) ? (turns <= 0 ? null : Math.round(turns)) : null,
        resources,
        cleanse: readBoolean(spec.cleanse, true),
    };
}

/**
 * Reads an effect's `on_miss_move` clause: a move the holder fires by itself
 * when an attack misses them (`Zephyr Veil`). `break_after` drops the status
 * after the move fires, and defaults to `true`.
 */
export function readOnMissMove(
    effect: AttackEffect,
): (CombatMoveSpec & { breakAfter?: boolean }) | null {
    const spec = asRecord(asRecord(effect)?.on_miss_move);
    if (!spec) return null;

    const who = readString(spec.who, 'self');
    const toLine = readString(spec.to_line, 'other');

    return {
        who: who === 'target' ? 'target' : 'self',
        toLine: toLine === 'front' || toLine === 'rear' ? toLine : 'other',
        swapWithCaster: readBoolean(spec.swap_with_caster, false),
        breakAfter: readBoolean(spec.break_after, true),
    };
}

/** Reads the authored `expires` boundary; absent or unknown counts `turns` normally. */
export function readExpiresMode(effect: AttackEffect): 'turn_start' | 'turn_end' | 'round_end' | null {
    const mode = readString(asRecord(effect)?.expires, '');
    return mode === 'turn_start' || mode === 'turn_end' || mode === 'round_end' ? mode : null;
}

/**
 * How an effect reads to a cleanse or a dispel.
 *
 * The authored `polarity` wins; otherwise a debuff or a damage-over-time is a
 * curse, a buff is a gift, and a pure control status is neither.
 */
export function readPolarity(effect: AttackEffect, instance: {
    buff: CombatStatDelta | null;
    debuff: CombatStatDelta | null;
    damagePerTurn: number;
}): CombatEffectPolarity {
    const authored = readString(asRecord(effect)?.polarity, '');
    if (authored === 'positive' || authored === 'negative' || authored === 'neutral') {
        return authored;
    }

    if (instance.debuff || instance.damagePerTurn > 0) return 'negative';
    if (instance.buff) return 'positive';
    return 'neutral';
}

/** Stats a `random_debuff`/`random_buff` may pick; resource pools would read as unplayable. */
const RANDOM_DEBUFF_STATS = [
    'physical_attack', 'magical_attack', 'physical_defense', 'magical_defense',
    'speed', 'accuracy', 'evasion', 'crit_chance',
] as const;

/** Picks `count` distinct stats and turns them into a stat delta. */
export function readRandomStats(
    source: Record<string, unknown>,
    field: 'random_debuff' | 'random_buff',
    magnitude: number,
    random: CombatRandom,
): CombatStatDelta | null {
    const spec = asRecord(source[field]);
    if (!spec) return null;

    const amount = readNumber(spec.amount, 0);
    if (amount === 0) return null;

    const authored = Array.isArray(spec.stats)
        ? spec.stats.filter((entry): entry is string => typeof entry === 'string')
        : [];
    const pool = authored.length > 0 ? [...authored] : [...RANDOM_DEBUFF_STATS];

    // Fisher–Yates: every stat is equally likely and none is rolled twice.
    for (let index = pool.length - 1; index > 0; index -= 1) {
        const swap = Math.min(index, Math.floor(random() * (index + 1)));
        const held = pool[index];
        pool[index] = pool[swap];
        pool[swap] = held;
    }

    const count = Math.min(pool.length, Math.max(1, Math.round(readNumber(spec.count, 1))));
    const delta: Record<string, number> = {};
    for (const stat of pool.slice(0, count)) delta[stat] = amount;

    return scaleStatDelta(delta as CombatStatDelta, magnitude);
}

/** Picks `count` distinct stats and turns them into a negative delta. */


/** Adds two stat deltas, keeping both contributions. */
function mergeDeltas(
    first: CombatStatDelta | null,
    second: CombatStatDelta | null,
): CombatStatDelta | null {
    if (!first) return second;
    if (!second) return first;

    const merged: Record<string, number> = { ...first as Record<string, number> };
    for (const [key, value] of Object.entries(second as Record<string, number>)) {
        merged[key] = (merged[key] ?? 0) + value;
    }
    return merged as CombatStatDelta;
}

/** Reads an effect's `bonus_vs_hp_below` spec. */
export function readBonusVsHpBelow(source: unknown): { threshold: number; multiplier: number } | null {
    const record = asRecord(source);
    if (!record) return null;

    const threshold = readNumber(record.threshold, Number.NaN);
    const multiplier = readNumber(record.multiplier, Number.NaN);
    if (!Number.isFinite(threshold) || !Number.isFinite(multiplier)) return null;

    return { threshold, multiplier };
}

/** Reads the on-kill healing a status grants its holder. */
function readHealOnKill(source: Record<string, unknown>): { flat: number; percent: number } | null {
    const flat = Math.max(0, readNumber(source.heal_on_kill, 0));
    const percent = clamp(readNumber(source.heal_on_kill_percent, 0), 0, 1);
    return flat > 0 || percent > 0 ? { flat, percent } : null;
}

/** Reads the damage channels a status shields its holder from. */
function readDamageImmunities(source: Record<string, unknown>): DamageType[] | null {
    const raw = Array.isArray(source.damage_immunities) ? source.damage_immunities : [];
    const channels = raw.filter((entry): entry is DamageType => entry === 'physical' || entry === 'magical');
    return channels.length > 0 ? channels : null;
}

/** Reads the damage channels a status forbids its holder to use. */
function readDamageChannels(source: unknown): DamageType[] | null {
    if (!Array.isArray(source)) return null;
    const channels = source.filter((entry): entry is DamageType => entry === 'physical' || entry === 'magical');
    return channels.length > 0 ? channels : null;
}

/** Reads a flat `element_id → multiplier` record (`element_modulation`). */
export function readNumberRecord(
    source: unknown,
    options: { keepZero?: boolean } = {},
): Record<string, number> | null {
    const record = asRecord(source);
    if (!record) return null;

    const result: Record<string, number> = {};
    for (const [key, value] of Object.entries(record)) {
        const amount = readNumber(value, Number.NaN);
        if (Number.isFinite(amount) && (options.keepZero || amount !== 0)) result[key.trim()] = amount;
    }
    return Object.keys(result).length > 0 ? result : null;
}

/** Reads a trimmed string list; empty lists collapse to `null`. */
export function readTrimmedStringList(source: unknown): string[] | null {
    if (!Array.isArray(source)) return null;
    const values = source
        .filter((entry): entry is string => typeof entry === 'string')
        .map((entry) => entry.trim())
        .filter((entry) => entry !== '');
    return values.length > 0 ? values : null;
}

/** Reads a status landing `shield` spec (`condensation` pools, `ice_shield` guards). */
function readShieldSpec(source: unknown): {
    percentOfMaxHp: number;
    hitChance: number;
    maxHits: number;
    guarded: boolean;
} {
    const record = asRecord(source);
    if (!record) return { percentOfMaxHp: 0, hitChance: 1, maxHits: 1, guarded: false };

    const guarded = record.hit_chance !== undefined || record.max_hits !== undefined;

    return {
        percentOfMaxHp: Math.min(100, Math.max(0, readNumber(record.percent_of_max_hp, 0))),
        // Omitted or 0-authored both read as an always-soaking barrier.
        hitChance: clamp(readNumber(record.hit_chance, 1), 0, 1),
        maxHits: Math.max(1, Math.round(readNumber(record.max_hits, 1))),
        guarded,
    };
}

/**
 * Reads a `resource_transfer` clause (the Vis recall family): a fixed amount
 * the caster pays out of their own pool for the holder to receive.
 */
export function readResourceTransferSpec(source: unknown): {
    resource: CombatResourceId;
    amount: number;
} | null {
    const record = asRecord(source);
    if (!record) return null;

    const resource = readString(record.resource, '');
    if (resource !== 'hp' && resource !== 'mana' && resource !== 'stamina') return null;

    const amount = Math.round(readNumber(record.amount, 0));
    return amount > 0 ? { resource, amount } : null;
}

/** Reads a `charges` spec: the stacking threshold and what a full stack releases. */
export function readChargesSpec(source: unknown): {
    max: number;
    initial: number;
    release: CombatEffectInstance['chargeRelease'];
} | null {
    const record = asRecord(source);
    if (!record) return null;

    const max = Math.max(1, Math.round(readNumber(record.max, 3)));
    const releaseRecord = asRecord(record.release);
    const release = releaseRecord ? {
        statusEffect: readString(releaseRecord.status_effect, 'Frozen'),
        turns: Math.max(1, Math.round(readNumber(releaseRecord.turns, 1))),
        effectId: `${readString(releaseRecord.status_effect, 'frozen').trim().toLowerCase()}_frozen_release`,
        preventActions: readTrimmedStringList(releaseRecord.prevent_actions),
        debuff: scaleStatDelta((readStatDelta(releaseRecord.debuff) ?? null) as CombatStatDelta | null, 1),
    } : null;

    return {
        max,
        initial: clamp(readNumber(record.initial, 1), 1, max),
        release,
    };
}

/** Reads a `trip_on_action` field-trap spec (`thin_ice`). */
function readTripOnAction(
    source: unknown,
): CombatEffectInstance['tripOnAction'] {
    const record = asRecord(source);
    if (!record) return null;

    const actions = readTrimmedStringList(record.actions);
    if (!actions) return null;

    const spawnRecord = asRecord(record.spawn);
    const spawn = spawnRecord ? {
        statusEffect: readString(spawnRecord.status_effect, 'Slipped'),
        effectId: `${readString(spawnRecord.status_effect, 'slipped').trim().toLowerCase()}_slip`,
        turns: Math.max(1, Math.round(readNumber(spawnRecord.turns, 1))),
        debuff: scaleStatDelta((readStatDelta(spawnRecord.debuff) ?? null) as CombatStatDelta | null, 1),
        preventActions: readTrimmedStringList(spawnRecord.prevent_actions),
        stacking: readBoolean(spawnRecord.stacking, false)
            ? { initial: 1, extendTurns: 1 }
            : null,
        canStack: readBoolean(spawnRecord.can_stack, false),
    } : null;

    return {
        actions,
        damageTypes: readTrimmedStringList(record.damage_types),
        chance: clamp(readNumber(record.chance, 0.5), 0, 1),
        damage: Math.max(0, readNumber(record.damage, 0)),
        spawn,
        maxTriggers: readOptionalPositive(record.max_triggers),
        triggers: 0,
        expireDamage: Math.max(0, readNumber(record.expire_damage, 0)),
    };
}

/** Reads an optional positive integer, returning `null` when absent or zero. */
function readOptionalPositive(source: unknown): number | null {
    const value = Math.round(readNumber(source, 0));
    return value > 0 ? value : null;
}

/** Reads a `detonate_on_turn` mark (`flicker_mark`, `time_bomb`). */
function readDetonateOnTurn(
    source: unknown,
): CombatEffectInstance['detonateOnTurn'] {
    const record = asRecord(source);
    if (!record) return null;

    const power = ceilCombatValue(Math.max(0, readNumber(record.power, 0)));
    if (power <= 0) return null;

    const maxPower = ceilCombatValue(readNumber(record.max_power, 0));
    const includeLine = readBoolean(record.include_line, false);
    return {
        power,
        scalePerTurn: Math.max(0, readNumber(record.scale_per_turn, 0)),
        // No authored cap means the mark can keep growing with time.
        maxPower: maxPower > 0 ? Math.max(power, maxPower) : Number.POSITIVE_INFINITY,
        includeLine,
        splashChance: clamp(readNumber(record.splash_chance, includeLine ? 1 : 0), 0, 1),
        turnSkipChance: clamp(readNumber(record.turn_skip_chance, 0), 0, 1),
    };
}

/** Reads a `chain_detonation` mark (`detonate`). */
function readChainDetonation(
    source: unknown,
): CombatEffectInstance['chainDetonation'] {
    const record = asRecord(source);
    if (!record) return null;

    const power = ceilCombatValue(Math.max(0, readNumber(record.power, 0)));
    if (power <= 0) return null;

    return {
        power,
        recoilPerTarget: Math.max(0, readNumber(record.recoil_per_target, 0)),
    };
}

/** Reads a `conductor` status (`static_field`, `conductive_skin`). */
function readConductor(source: unknown): CombatEffectInstance['conductor'] {
    const record = asRecord(source);
    if (!record) return null;

    const jumpPower = ceilCombatValue(Math.max(0, readNumber(record.jump_power, 0)));
    if (jumpPower <= 0) return null;

    return {
        jumpPower,
        groundedByElements: readTrimmedStringList(record.grounded_by_elements),
        groundShieldPercent: Math.max(0, readNumber(record.ground_shield_percent, 0)),
    };
}

/** Reads an `interrupt` status (`shock`). */
function readInterrupt(source: unknown): CombatEffectInstance['interrupt'] {
    const record = asRecord(source);
    if (!record) return null;

    const chance = clamp(readNumber(record.chance, 0), 0, 1);
    if (chance <= 0) return null;

    return {
        chance,
        actions: readTrimmedStringList(record.actions),
    };
}

/** Reads a flat `reflect` status (`recoil_guard`, `static_field`). */
function readReflect(source: unknown): CombatEffectInstance['reflect'] {
    const record = asRecord(source);
    if (!record) return null;

    const power = ceilCombatValue(Math.max(0, readNumber(record.power, 0)));
    const percentOfDamage = clamp(readNumber(record.percent_of_damage, 0), 0, 1);
    if (power <= 0 && percentOfDamage <= 0) return null;

    return {
        power,
        chance: clamp(readNumber(record.chance, 1), 0, 1),
        consume: readBoolean(record.consume, true),
        charges: readOptionalPositive(record.charges) ?? undefined,
        damageTypes: (readTrimmedStringList(record.damage_types) as DamageType[] | null) ?? null,
        percentOfDamage,
        exceptElements: readTrimmedStringList(record.except_elements),
        exceptionMultiplier: Math.max(1, readNumber(record.exception_multiplier, 1)),
        exceptionBreaks: readBoolean(record.exception_breaks, false),
    };
}

/** Reads a `spend_steal` status (`numbing_current`, `capacitor`). */
function readSpendSteal(source: unknown): CombatEffectInstance['spendSteal'] {
    const record = asRecord(source);
    if (!record) return null;

    const resource = readString(record.resource, 'mana') === 'stamina' ? 'stamina' : 'mana';
    const percent = clamp(readNumber(record.percent, 0), 0, 1);
    const amount = Math.max(0, readNumber(record.amount, 0));
    const max = Math.max(0, readNumber(record.max, 0));
    if (percent <= 0 && amount <= 0) return null;

    return { resource, percent, amount, max };
}

/** Reads a one-shot dodge-and-riposte status (`counter_stance`). */
function readEvadeNext(source: unknown): CombatEffectInstance['evadeNext'] {
    const record = asRecord(source);
    if (!record) return null;
    const power = ceilCombatValue(Math.max(0, readNumber(record.power, 0)));
    const chance = clamp(readNumber(record.chance, 1), 0, 1);
    if (power <= 0 && chance <= 0) return null;
    return {
        damageTypes: (readTrimmedStringList(record.damage_types) as DamageType[] | null) ?? null,
        power,
        chance,
        directOnly: readBoolean(record.direct_only, false),
        returnToFreeLane: readBoolean(record.return_to_free_lane, false),
    };
}

/** Reads a damage-redirection status (`bulwark`). */
function readDamageRedirect(source: unknown): CombatEffectInstance['damageRedirect'] {
    const record = asRecord(source);
    if (!record) return null;
    const scope = readString(record.scope, 'allies_all') === 'allies_lane' ? 'allies_lane' : 'allies_all';
    return { scope };
}

/** Reads a status that discounts its bearer's own action costs (`adrenaline`). */
function readCostMultiplier(source: unknown): CombatEffectInstance['costMultiplier'] {
    const record = asRecord(source);
    if (!record) return null;
    const mana = readNumber(record.mana, 1);
    const stamina = readNumber(record.stamina, 1);
    if (mana === 1 && stamina === 1) return null;
    return {
        mana: clamp(mana, 0, 1),
        stamina: clamp(stamina, 0, 1),
    };
}

/** Reads a price paid when the status ends (`adrenaline`). */
function readEndCost(source: unknown): CombatEffectInstance['endCost'] {
    const record = asRecord(source);
    if (!record) return null;
    const percentOfMax = Math.max(0, readNumber(record.percent_of_max, 0));
    if (percentOfMax <= 0) return null;
    return {
        resource: readString(record.resource, 'stamina') === 'mana' ? 'mana' : 'stamina',
        percentOfMax,
        shortfall: 'hp',
    };
}

/** Reads a direct-damage retaliation fired when the bearer falls (`last_stand`). */
function readOnDeathBlast(source: unknown): CombatEffectInstance['onDeathBlast'] {
    const record = asRecord(source);
    if (!record) return null;
    const power = ceilCombatValue(Math.max(0, readNumber(record.power, 0)));
    return power > 0 ? { power } : null;
}

/** Reads a rescue-rune payload (`rune_of_survival`, `rune_of_endurance`). */
function readRescueRune(source: unknown): CombatEffectInstance['rescueRune'] {
    const record = asRecord(source);
    if (!record) return null;
    return {
        hpPercent: 1,
        manaPercent: clamp(readNumber(record.mana_percent, 8), 0, 100),
        staminaPercent: clamp(readNumber(record.stamina_percent, 8), 0, 100),
    };
}

/** Reads a rune-store payload (`rune_of_memory`, restoration, strength, fate burst). */
function readRuneStore(source: unknown): CombatEffectInstance['runeStore'] {
    const record = asRecord(source);
    if (!record) return null;
    const mode = readString(record.mode, 'memory') === 'convert' ? 'convert' : 'memory';
    return {
        mode,
        capPercent: clamp(readNumber(record.cap_percent, 10), 0, 100),
        conversionPercent: Math.max(0, readNumber(record.conversion_percent, mode === 'convert' ? 100 : 0)),
        outputCapPercent: readBoolean(record.heal_or_damage, true) && record.output_cap_percent !== undefined
            ? clamp(readNumber(record.output_cap_percent, 20), 0, 100)
            : null,
        healOrDamage: readBoolean(record.heal_or_damage, true),
        stored: 0,
    };
}

/** Reads a rune-return payload (`rune_of_return`, retribution, fate reversal). */
function readRuneReturn(source: unknown): CombatEffectInstance['runeReturn'] {
    const record = asRecord(source);
    if (!record) return null;
    return {
        percent: Math.max(1, readNumber(record.percent, 100)),
        payment: {
            mana: Math.max(0, readNumber(record.mana_payment, 0)),
            stamina: Math.max(0, readNumber(record.stamina_payment, 0)),
        },
        stored: 0,
        storedKind: null,
        storedSourceId: null,
        storedElement: null,
        storedEffect: null,
    };
}

/** Reads a chant payload (`chant_of_echoes` and its branch). */
export function readChant(source: unknown, random: CombatRandom): CombatEffectInstance['chant'] {
    const record = asRecord(source);
    if (!record) return null;
    const elementMode = readString(record.element_mode, 'fixed') === 'random' ? 'random' : 'fixed';
    const randomElements = readTrimmedStringList(record.random_elements) ?? ['aqua', 'ignis', 'florere'];
    const chosen = elementMode === 'random' && randomElements.length > 0
        ? randomElements[Math.min(randomElements.length - 1, Math.floor(random() * randomElements.length))]
        : null;
    return {
        maxCharges: Math.max(1, Math.round(readNumber(record.max_charges, 1))),
        damagePerCharge: Math.max(0, readNumber(record.damage_per_charge, 6)),
        elementMode,
        randomElements,
        interruptChance: clamp(readNumber(record.interrupt_chance, 0), 0, 1),
        payHp: Math.max(0, readNumber(record.pay_hp, 0)),
        payMana: Math.max(0, readNumber(record.pay_mana, 0)),
        scope: readString(record.scope, 'one') === 'lane'
            ? 'lane'
            : readString(record.scope, 'one') === 'all' ? 'all' : 'one',
        charges: 1,
        targetId: null,
        element: chosen,
    };
}

/** Reads a fate link; a bare `true` links to whoever applied it. */
export function readFateLink(source: unknown, sourceId: string): CombatEffectInstance['fateLink'] {
    if (!source) return null;
    const record = asRecord(source);
    return { casterId: readString(record?.caster_id, sourceId) };
}

/** Reads the chance a mud seal refuses any new status. */
function readStatusResistChance(source: unknown): number | undefined {
    const value = clamp(readNumber(source, 0), 0, 1);
    return value > 0 ? value : undefined;
}

/** Reads an incoming buff/debuff magnitude multiplier (`erosion`). */
function readEffectMagnitudeMultiplier(source: unknown): number | undefined {
    const value = readNumber(source, 1);
    return Number.isFinite(value) && value >= 0 && value !== 1 ? value : undefined;
}

/** Reads a reach-band prevention list. */
function readRangeList(source: unknown): Array<'short' | 'medium' | 'long'> | undefined {
    if (!Array.isArray(source)) return undefined;
    const ranges = source.filter((entry): entry is 'short' | 'medium' | 'long' =>
        entry === 'short' || entry === 'medium' || entry === 'long');
    return ranges.length > 0 ? ranges : undefined;
}

/** Reads a wall break clause (`stone_wall`, `crystal_aegis`). */
function readBarrier(source: unknown): CombatEffectInstance['barrier'] {
    const record = asRecord(source);
    if (!record) return null;
    const breakOnCrit = readBoolean(record.break_on_crit, false);
    const breakOnSuperEffective = readBoolean(record.break_on_super_effective, false);
    return breakOnCrit || breakOnSuperEffective
        ? { breakOnCrit, breakOnSuperEffective }
        : null;
}

/** Reads an intercept shield (`clay_doll`, `clay_sentinel`). */
function readIntercept(source: unknown): CombatEffectInstance['intercept'] {
    const record = asRecord(source);
    if (!record) return null;
    return {
        hits: Math.max(1, Math.round(readNumber(record.hits, 1))),
        breakChance: clamp(readNumber(record.break_chance, 0), 0, 1),
    };
}

/** Reads a shatter-into-bleed clause (`crystalize`). */
function readShatterOnDamageType(
    source: unknown,
): CombatEffectInstance['shatterOnDamageType'] {
    const record = asRecord(source);
    if (!record) return null;
    const damageType = readString(record.damage_type, '') === 'magical' ? 'magical' : 'physical';
    const statusEffect = readString(record.status_effect, 'Bleeding') || 'Bleeding';
    return {
        damageType,
        statusEffect,
        turns: Math.max(1, Math.round(readNumber(record.turns, 3))),
        damagePerTurn: Math.max(0, readNumber(record.damage_per_turn, 7)),
    };
}

/** Reads the fossilization payload of a petrify-class status (`fossil`). */
function readFossilizeOnExpiry(
    source: unknown,
): CombatEffectInstance['fossilizeOnExpiry'] {
    const record = asRecord(source);
    if (!record) return null;
    return {
        statusEffect: readString(record.status_effect, 'Fossil') || 'Fossil',
        turns: Math.max(1, Math.round(readNumber(record.turns, 3))),
        debuff: scaleStatDelta((readStatDelta(record.debuff) ?? null) as CombatStatDelta | null, 1),
        critDamageTaken: Math.max(0, readNumber(record.crit_damage_taken, 0)),
        preventActions: readTrimmedStringList(record.prevent_actions),
        preventRanges: readRangeList(record.prevent_ranges) ?? null,
        preventElements: readTrimmedStringList(record.prevent_elements),
        breakPower: ceilCombatValue(Math.max(0, readNumber(record.break_power, 0))),
    };
}

/** Reads flat damage paid when a status expires (`fossil`). */
function readOnExpiryDamage(source: unknown): CombatEffectInstance['onExpiryDamage'] {
    const record = asRecord(source);
    if (!record) return null;
    const power = ceilCombatValue(Math.max(0, readNumber(record.power, 0)));
    if (power <= 0) return null;
    return { power, scope: readString(record.scope, 'self') === 'all' ? 'all' : 'self' };
}

/** Reads the merge behaviour of a stack status (`burn`, `overheat`, `fuel`). */
function readStacking(source: unknown): { merge: boolean; extend: number; initial: number } {
    const record = asRecord(source);
    if (!record) return { merge: false, extend: 0, initial: 1 };
    return {
        merge: true,
        extend: Math.max(0, Math.round(readNumber(record.extend_turns, 1))),
        initial: Math.max(1, Math.round(readNumber(record.initial, 1))),
    };
}

/** Reads a burst threshold/payload (`overheat`). */
function readBurst(source: unknown): CombatEffectInstance['burst'] {
    const record = asRecord(source);
    if (!record) return null;
    return {
        damage: Math.max(0, readNumber(record.damage, 0)),
        burnStacks: Math.max(0, Math.round(readNumber(record.burn_stacks, 0))),
        burnTurns: Math.max(0, Math.round(readNumber(record.burn_turns, 0))),
        pdefPercent: Math.max(0, readNumber(record.pdef_percent, 0)),
        turns: Math.max(0, Math.round(readNumber(record.turns, 0))),
    };
}

/** Reads a fire-wall protection spec. */
function readFireWall(source: unknown): CombatEffectInstance['fireWall'] {
    const record = asRecord(source);
    if (!record) return null;
    return {
        rangedWeapon: clamp(readNumber(record.ranged_weapon, 1), 0, 1),
        projectile: clamp(readNumber(record.projectile, 1), 0, 1),
        physical: clamp(readNumber(record.physical, 1), 0, 1),
        erodeElements: readTrimmedStringList(record.erode_elements),
        noErode: readBoolean(record.no_erode, false),
    };
}

/** Reads an on-hit ignition rider (`fuel`). */
function readIgniteOnHit(source: unknown): CombatEffectInstance['igniteOnHit'] {
    const record = asRecord(source);
    if (!record) return null;
    const elements = readTrimmedStringList(record.elements);
    if (!elements?.length) return null;
    return {
        elements,
        burnStacks: Math.max(0, Math.round(readNumber(record.burn_stacks, 1))),
        burnTurns: Math.max(0, Math.round(readNumber(record.burn_turns, 3))),
    };
}

/** Reads a reactive melee ignition (`furnace_ward`). */
function readIgniteAttackerOnHit(source: unknown): CombatEffectInstance['igniteAttackerOnHit'] {
    const record = asRecord(source);
    if (!record) return null;
    return {
        damageTypes: readTrimmedStringList(record.damage_types),
        chance: clamp(readNumber(record.chance, 0.4), 0, 1),
        burnStacks: Math.max(0, Math.round(readNumber(record.burn_stacks, 1))),
        burnTurns: Math.max(0, Math.round(readNumber(record.burn_turns, 2))),
    };
}

/** Reads the plant-side regen modifiers (`mending_bloom`, `deep_rooted_remedy`). */
function readRegenBonuses(record: Record<string, unknown>): {
    perNegative: number;
    perDotPercent: number;
} {
    return {
        perNegative: Math.max(0, readNumber(record.regen_bonus_per_negative, 0)),
        perDotPercent: Math.max(0, readNumber(record.regen_bonus_per_dot_percent, 0)),
    };
}

/** Reads a refund of resources spent while the status lives (`greenfire`). */
function readRefundSpent(source: unknown): CombatEffectInstance['refundSpent'] {
    const record = asRecord(source);
    if (!record) return null;
    const percent = clamp(readNumber(record.percent, 0), 0, 1);
    if (percent <= 0) return null;
    const resources = readTrimmedStringList(record.resources)
        ?.filter((entry) => entry === 'mana' || entry === 'stamina') ?? ['mana', 'stamina'];
    return {
        percent,
        resources,
        // The baseline is stamped from the unit when the status lands.
        baseline: { mana: 0, stamina: 0 },
    };
}

/** Reads a cleanse triggered by receiving a heal of an element (`flore`). */
function readCleanseOnHeal(source: unknown): CombatEffectInstance['cleanseOnHeal'] {
    const record = asRecord(source);
    if (!record) return null;
    const element = readString(record.element, 'florere').trim() || 'florere';
    return {
        count: Math.max(1, Math.round(readNumber(record.count, 1))),
        element,
        maxTriggers: Math.max(1, Math.round(readNumber(record.max_triggers, 3))),
        triggers: 0,
    };
}

/** Reads a charged damage reduction (`pollen_ward`). */
function readDamageReduction(source: unknown): CombatEffectInstance['damageReduction'] {
    const record = asRecord(source);
    if (!record) return null;
    const percent = clamp(readNumber(record.percent, 0), 0, 1);
    if (percent <= 0) return null;
    return {
        percent,
        charges: Math.max(1, Math.round(readNumber(record.charges, 1))),
        healAdjacentPercent: Math.max(0, readNumber(record.heal_adjacent_percent, 0)),
    };
}

/** Reads a percent-of-max drain (`life_drain`, `mana_drain`). */
export function readDrainPercentOfMaxHp(source: unknown): CombatEffectInstance['drainPercentOfMaxHp'] {
    const record = asRecord(source);
    if (!record) return null;
    const percent = Math.max(0, readNumber(record.percent, 0));
    if (percent <= 0) return null;
    return {
        percent,
        resource: readString(record.resource, 'hp') === 'mana' ? 'mana' : 'hp',
        to: 'caster',
    };
}

/** Reads a per-turn percent drain (`blood_seed`, `mana_seed`). */
function readDrainPerTurn(source: unknown): CombatEffectInstance['drainPerTurn'] {
    const record = asRecord(source);
    if (!record) return null;
    const percentOfMax = Math.max(0, readNumber(record.percent_of_max, 0));
    if (percentOfMax <= 0) return null;
    return {
        resource: readString(record.resource, 'hp') === 'mana' ? 'mana' : 'hp',
        percentOfMax,
        chance: clamp(readNumber(record.chance, 1), 0, 1),
        healToSource: readBoolean(record.heal_to_source, false),
    };
}

/** Reads a `cleanse_per_turn` spec (`rain`); `polarity` defaults to negatives. */
function readCleansePerTurn(
    source: unknown,
): { count: number; polarity: CombatEffectPolarity | 'any' } | null {
    const record = asRecord(source);
    if (!record) return null;

    const count = Math.max(1, Math.round(readNumber(record.count, 1)));
    const polarity = readString(record.polarity, 'negative');
    const normalized = polarity === 'positive' || polarity === 'any' ? polarity : 'negative';
    return { count, polarity: normalized as CombatEffectPolarity | 'any' };
}

/** Reads a `spend_trigger` spec (`hangover` pays the spender, feeds the caster). */
function readSpendTrigger(source: unknown): CombatEffectInstance['spendTrigger'] {
    const record = asRecord(source);
    if (!record) return null;

    const damage = Math.max(0, Math.round(readNumber(record.damage, 0)));
    const healToSource = Math.max(0, Math.round(readNumber(record.heal_to_source, 0)));
    return damage > 0 || healToSource > 0 ? { damage, healToSource } : null;
}

/**
 * Reads a `upgrade_vs_status` landing upgrade: numbers that only apply when the
 * target already carries a matching status (`condensation` under `mist`).
 */
export function readUpgradeVsStatus(
    source: unknown,
): {
    status: string;
    extraTurns: number;
    extraTurnsChance: number;
    extraHealPercentOfMax: number;
    extraRegenPercent: AttackResourceAmounts | null;
} | null {
    const record = asRecord(source);
    const status = readString(record?.status, '').trim();
    if (!status) return null;

    const extraRegenPercent = asRecord(record?.extra_regen_per_turn_percent)
        ? readNumberRecord(record?.extra_regen_per_turn_percent)
        : null;

    return {
        status,
        extraTurns: Math.max(0, Math.round(readNumber(record?.extra_turns, 0))),
        extraTurnsChance: clamp(readNumber(record?.extra_turns_chance, 1), 0, 1),
        extraHealPercentOfMax: Math.max(0, readNumber(record?.extra_heal_percent_of_max, 0)),
        extraRegenPercent,
    };
}

/** Reads a per-turn rewind clause (`rewind_each_turn`). */
function readRewindEachTurn(source: unknown): CombatEffectInstance['rewindEachTurn'] {
    const record = asRecord(source);
    if (!record) return null;
    const turns = readNumber(record.turns, Number.NaN);
    const resources = Array.isArray(record.resources)
        ? record.resources.filter((entry): entry is 'hp' | 'mana' | 'stamina' =>
            entry === 'hp' || entry === 'mana' || entry === 'stamina')
        : [];
    return {
        turns: Number.isFinite(turns) ? (turns <= 0 ? null : Math.round(turns)) : null,
        resources,
        cleanse: readBoolean(record.cleanse, true),
    };
}

/** Reads the duration shift a landing imposes on other statuses. */
function readShiftOtherEffects(source: unknown): CombatEffectInstance['shiftOtherEffects'] {
    const record = asRecord(source);
    if (!record) return null;
    const turns = Math.max(0, Math.round(readNumber(record.turns, 0)));
    if (turns <= 0) return null;
    const direction = readString(record.direction, 'shorten') === 'extend' ? 'extend' : 'shorten';
    const polarityRaw = readString(record.polarity, 'any');
    const polarity = polarityRaw === 'positive' || polarityRaw === 'negative' ? polarityRaw : 'any';
    return { turns, direction, polarity };
}

/** Reads a time-suspension clause (`stasis`, `time_lock`). */
function readSuspend(source: unknown): CombatEffectInstance['suspend'] {
    const record = asRecord(source);
    if (!record) return null;
    return {
        invulnerable: readBoolean(record.invulnerable, false),
        deferDamage: readBoolean(record.defer_damage, false),
        deferStatuses: readBoolean(record.defer_statuses, false),
        freezeCooldowns: readBoolean(record.freeze_cooldowns, true),
        freezeEffects: readBoolean(record.freeze_effects, true),
        deferredDamage: 0,
        deferredStatuses: [],
    };
}

/** Reads a delayed echo clause. */
function readEchoMark(source: unknown): CombatEffectInstance['echoMark'] {
    const record = asRecord(source);
    if (!record) return null;
    const percent = Math.max(0, readNumber(record.percent, 0));
    if (percent <= 0) return null;
    const resolveRaw = readString(record.resolve, 'turn_end');
    const resolve = resolveRaw === 'caster_next_turn' || resolveRaw === 'deferred'
        ? resolveRaw
        : 'turn_end';
    const maxPercent = readNumber(record.max_percent, Number.NaN);
    const cap = readNumber(record.cap, Number.NaN);
    return {
        percent,
        maxPercent: Number.isFinite(maxPercent) ? maxPercent : null,
        addPercentPerHit: Math.max(0, readNumber(record.add_percent_per_hit, 0)),
        resolve,
        delayTurns: Math.max(0, Math.round(readNumber(record.delay_turns, 0))),
        deferStatuses: readBoolean(record.defer_statuses, false),
        canCrit: readBoolean(record.can_crit, false),
        cap: Number.isFinite(cap) ? cap : null,
        pending: 0,
        currentPercent: percent,
        recorded: 0,
        readyTurn: null,
    };
}

/** Reads a next-action bonus. */
function readNextActionBonus(source: unknown): CombatEffectInstance['nextActionBonus'] {
    const record = asRecord(source);
    if (!record) return null;
    return {
        element: readString(record.element, '') || null,
        accuracy: ceilCombatValue(Math.max(0, readNumber(record.accuracy, 0))),
        cooldown: Math.max(0, Math.round(readNumber(record.cooldown, 0))),
        charges: Math.max(1, Math.round(readNumber(record.charges, 1))),
    };
}

/** Reads a gravity-zone status. */
function readGravityZone(source: unknown): CombatEffectInstance['gravityZone'] {
    const record = asRecord(source);
    if (!record) return null;
    return {
        speedPerTurn: Math.max(0, readNumber(record.speed_per_turn, 0)),
        pull: readBoolean(record.pull, false),
        preventExit: readBoolean(record.prevent_exit, false),
        epicenterHits: readBoolean(record.epicenter_hits, false),
        ignoreEvasion: readBoolean(record.ignore_evasion, false),
        endsOnCasterInterrupt: readBoolean(record.ends_on_caster_interrupt, false),
    };
}

/** Reads a delayed lane strike mark. */
function readRiftMark(source: unknown): CombatEffectInstance['riftMark'] {
    const record = asRecord(source);
    if (!record) return null;
    const power = ceilCombatValue(Math.max(0, readNumber(record.power, 0)));
    if (power <= 0) return null;
    return {
        power,
        cascade: clamp(readNumber(record.cascade, 0.6), 0, 1),
    };
}

/**
 * Builds the authored `burn` status both Ignis' end-of-turn rider and the
 * on-hit Burn stacks share.
 *
 * One builder keeps the damage-per-turn, timing and stacking contract in one
 * place instead of two literals that can drift apart.
 */
export function createBurnEffect(stacks: number, turns: number): AttackEffect {
    return {
        effect_id: 'burn',
        status_effect: 'Burn',
        turns,
        polarity: 'negative',
        damage_per_turn: 6,
        damage_timing: 'turn_end',
        stacking: { extend_turns: 1, initial: stacks },
    };
}

/**
 * Pre-parsed authored effect clauses.
 *
 * Catalogues are YAML, so the raw `AttackEffect` is an untyped record. Parsing
 * its ~85 clauses on every resolution/instance was the largest source of hot
 * allocation in combat; a `CompiledEffect` parses each authored effect object
 * once (cached by identity in a `WeakMap`) and the runtime reads typed fields
 * from it instead.
 */
interface RandomStatSpec {
    amount: number;
    stats: string[] | null;
    count: number;
}

interface ChantSpec {
    maxCharges: number;
    damagePerCharge: number;
    elementMode: 'random' | 'fixed';
    randomElements: string[];
    interruptChance: number;
    payHp: number;
    payMana: number;
    scope: 'lane' | 'all' | 'one';
}

type StaticEffectFields = Omit<
    CombatEffectInstance,
    | 'effectId'
    | 'sourceId'
    | 'statusEffect'
    | 'elementId'
    | 'turns'
    | 'durationUnit'
    | 'applyTo'
    | 'buff'
    | 'debuff'
    | 'damagePerTurn'
    | 'regenPerTurn'
    | 'casterMatk'
    | 'polarity'
    | 'chant'
    | 'fateLink'
    | 'appliedTurnCount'
    | 'hasTicked'
>;

export interface CompiledEffect {
    authoredEffectId: string | null;
    authoredElementId: string;
    authoredStatusEffect: string;
    authoredPolarity: CombatEffectPolarity | '';
    turns: number | null;
    applyTo: string | null;
    durationUnit: 'turn' | 'round';
    buffBase: CombatStatDelta | null;
    debuffBase: CombatStatDelta | null;
    randomBuff: RandomStatSpec | null;
    randomDebuff: RandomStatSpec | null;
    damagePerTurnRaw: number;
    lowerAccuracy: number;
    regenPerTurnBase: CombatStatDelta | null;
    staticFields: StaticEffectFields;
    objectFieldKeys: readonly string[];
    chantSpec: ChantSpec | null;
    fateLinkPresent: boolean;
    fateLinkCasterId: string | null;
    // Runtime landing / resource clauses read outside instance construction.
    chance: number;
    statusPayload: boolean;
    upgradeVsStatus: ReturnType<typeof readUpgradeVsStatus>;
    alsoRemoveStatus: string[] | null;
    charges: ReturnType<typeof readChargesSpec>;
    refreshStatus: boolean;
    damageRaw: number;
    damageVariance: [number, number] | null;
    drainPercentOfDamage: number;
    drainPercentOfMaxHp: ReturnType<typeof readDrainPercentOfMaxHp>;
    healRaw: number;
    healPercentOfMaxRaw: number;
    resourceRegenPercentOfMax: Array<[string, number]> | null;
    randomResourceRegenPercent: number | null;
    resourceRegen: Array<[string, number]> | null;
    resourceDrain: Array<[string, number]> | null;
    drainToCaster: boolean;
    resourceTransfer: ReturnType<typeof readResourceTransferSpec>;
    regenLowestPercent: number;
    heals: boolean;
    // Resolver-only clauses compiled for action resolution.
    phaseBlock: { lunar: boolean; solar: boolean; rounds: number } | null;
    randomTargets: { min: number; maxRaw: number | null } | null;
    conditionSource: unknown;
    requireAllHits: boolean;
    invertBuffs: boolean;
    rescueRunePresent: boolean;
    chantPresent: boolean;
}

const compiledEffectCache = new WeakMap<object, CompiledEffect>();

function readRandomStatSpec(
    source: Record<string, unknown>,
    field: 'random_debuff' | 'random_buff',
): RandomStatSpec | null {
    const spec = asRecord(source[field]);
    if (!spec) return null;

    const amount = readNumber(spec.amount, 0);
    if (amount === 0) return null;

    const authored = Array.isArray(spec.stats)
        ? spec.stats.filter((entry): entry is string => typeof entry === 'string')
        : [];
    return {
        amount,
        stats: authored.length > 0 ? authored : null,
        count: Math.max(1, Math.round(readNumber(spec.count, 1))),
    };
}

function rollRandomStats(
    spec: RandomStatSpec | null,
    magnitude: number,
    random: CombatRandom,
): CombatStatDelta | null {
    if (!spec) return null;
    const pool = spec.stats ? [...spec.stats] : [...RANDOM_DEBUFF_STATS];

    // Fisher–Yates: every stat is equally likely and none is rolled twice.
    for (let index = pool.length - 1; index > 0; index -= 1) {
        const swap = Math.min(index, Math.floor(random() * (index + 1)));
        const held = pool[index];
        pool[index] = pool[swap];
        pool[swap] = held;
    }

    const count = Math.min(pool.length, spec.count);
    const delta: Record<string, number> = {};
    for (const stat of pool.slice(0, count)) delta[stat] = spec.amount;
    return scaleStatDelta(delta as CombatStatDelta, magnitude);
}

function readChantSpec(source: unknown): ChantSpec | null {
    const record = asRecord(source);
    if (!record) return null;
    const elementMode = readString(record.element_mode, 'fixed') === 'random' ? 'random' : 'fixed';
    const randomElements = readTrimmedStringList(record.random_elements) ?? ['aqua', 'ignis', 'florere'];
    return {
        maxCharges: Math.max(1, Math.round(readNumber(record.max_charges, 1))),
        damagePerCharge: Math.max(0, readNumber(record.damage_per_charge, 6)),
        elementMode,
        randomElements,
        interruptChance: clamp(readNumber(record.interrupt_chance, 0), 0, 1),
        payHp: Math.max(0, readNumber(record.pay_hp, 0)),
        payMana: Math.max(0, readNumber(record.pay_mana, 0)),
        scope: readString(record.scope, 'one') === 'lane'
            ? 'lane'
            : readString(record.scope, 'one') === 'all' ? 'all' : 'one',
    };
}

function buildChant(spec: ChantSpec | null, random: CombatRandom): CombatEffectInstance['chant'] {
    if (!spec) return null;
    const chosen = spec.elementMode === 'random' && spec.randomElements.length > 0
        ? spec.randomElements[Math.min(spec.randomElements.length - 1, Math.floor(random() * spec.randomElements.length))]
        : null;
    return {
        maxCharges: spec.maxCharges,
        damagePerCharge: spec.damagePerCharge,
        elementMode: spec.elementMode,
        randomElements: spec.randomElements,
        interruptChance: spec.interruptChance,
        payHp: spec.payHp,
        payMana: spec.payMana,
        scope: spec.scope,
        charges: 1,
        targetId: null,
        element: chosen,
    };
}

function recordEntries(source: unknown): Array<[string, number]> | null {
    const record = asRecord(source);
    if (!record) return null;
    const entries: Array<[string, number]> = [];
    for (const [key, value] of Object.entries(record)) {
        const amount = readNumber(value, 0);
        if (amount !== 0) entries.push([key, amount]);
    }
    return entries.length > 0 ? entries : null;
}

function compileAuthoredEffect(effect: AttackEffect): CompiledEffect {
    const record = asRecord(effect) ?? {};

    const preventActions = readPreventActions(effect);
    const explicitDurationUnit = readString(record.duration_unit, '');
    const durationUnit: 'turn' | 'round' = explicitDurationUnit === 'round' || explicitDurationUnit === 'turn'
        ? explicitDurationUnit
        : preventActions?.some((kind) => kind === 'attack' || kind === 'skill' || kind === 'weapon')
            ? 'round'
            : 'turn';

    const immunities = Array.isArray(record.status_immunities)
        ? record.status_immunities
            .filter((entry): entry is string => typeof entry === 'string')
            .map((entry) => entry.trim())
            .filter((entry) => entry !== '')
        : [];

    const shield = readShieldSpec(record.shield);
    const chargesSpec = readChargesSpec(record.charges);
    const stacking = readStacking(record.stacking);
    const regenBonuses = readRegenBonuses(record);
    const counter = readBoolean(record.counter, false);
    const randomBuff = readRandomStatSpec(record, 'random_buff');
    const randomDebuff = readRandomStatSpec(record, 'random_debuff');
    const turnEndBurnSpec = asRecord(record.turn_end_burn);
    const turnEndBurnChance = turnEndBurnSpec ? clamp(readNumber(turnEndBurnSpec.chance, 0), 0, 1) : 0;

    const staticFields: StaticEffectFields = {
        statMultipliers: readNumberRecord(record.stat_multipliers),
        selfUpkeep: readStatDelta(record.self_upkeep) as CombatStatDelta | null,
        deferredCost: readStatDelta(record.deferred_cost) as CombatStatDelta | null,
        immunities: immunities.length > 0 ? immunities : null,
        preventActions,
        preventSkills: readBoolean(record.prevent_skills, false),
        untargetable: readBoolean(record.untargetable, false),
        invulnerable: readBoolean(record.invulnerable, false),
        healBlock: readBoolean(record.heal_block, false),
        counter,
        locksTarget: readBoolean(record.locks_target, false),
        turnOffset: Math.round(readNumber(record.turn_offset, 0)),
        cooldownTick: Math.max(0, Math.round(readNumber(record.cooldown_tick, 0))),
        move: readMoveSpec(effect),
        rewind: readRewindSpec(effect),
        rewindEachTurn: readRewindEachTurn(record.rewind_each_turn),
        shiftOtherEffects: readShiftOtherEffects(record.shift_other_effects),
        fatigueRecoveryDelay: Math.max(0, Math.round(readNumber(record.fatigue_recovery_delay, 0))),
        suspend: readSuspend(record.suspend),
        anchor: asRecord(record.anchor)
            ? { cancelActions: readBoolean(asRecord(record.anchor)?.cancel_actions, true) }
            : null,
        echoMark: readEchoMark(record.echo_mark),
        nextActionBonus: readNextActionBonus(record.next_action_bonus),
        gravityZone: readGravityZone(record.gravity_zone),
        riftMark: readRiftMark(record.rift_mark),
        damagePerTurnVariance: readVariance(record.damage_variance),
        healOnKill: readHealOnKill(record),
        confuse: readBoolean(record.confuse, false),
        confusionChance: clamp(readNumber(record.confusion_chance, 0.5), 0, 1),
        bonusVsHpBelow: readBonusVsHpBelow(record.bonus_vs_hp_below),
        removableByLux: readBoolean(record.removable_by_lux, false),
        damageImmunities: readDamageImmunities(record),
        elementModulation: readNumberRecord(record.element_modulation),
        elementScoreShift: readNumberRecord(record.element_score_shift),
        expireOnElements: readTrimmedStringList(record.expire_on_elements),
        shieldPercentOfMaxHp: shield.percentOfMaxHp,
        shieldHitChance: shield.hitChance,
        shieldMaxHits: shield.maxHits,
        shieldHitsRemaining: shield.guarded ? shield.maxHits : undefined,
        counterChance: counter ? 1 : clamp(readNumber(record.counter_chance, 0), 0, 1),
        counterExceptElements: readTrimmedStringList(record.counter_except_elements),
        damageChannelModulation: readNumberRecord(record.damage_channel_modulation),
        blockStatBuffs: readTrimmedStringList(record.block_stat_buffs),
        preventDamageChannels: readDamageChannels(record.prevent_damage_channels),
        tripOnAction: readTripOnAction(record.trip_on_action),
        chargeMax: chargesSpec?.max,
        chargeRelease: chargesSpec?.release ?? null,
        cleansePerTurn: readCleansePerTurn(record.cleanse_per_turn),
        regenPerTurnPercent: readStatDelta(record.regen_per_turn_percent) as CombatStatDelta | null,
        randomRegenPerTurnPercent: Math.max(0, ((): number => {
            const spec = asRecord(record.random_resource_regen_per_turn);
            return spec ? readNumber(spec.percent, 0) : 0;
        })()),
        healPercentOfMax: Math.max(0, readNumber(record.heal_percent_of_max, 0)),
        spendTrigger: readSpendTrigger(record.spend_trigger),
        stacks: stacking.initial,
        canStack: readBoolean(effect.can_stack, false),
        expiresMode: readExpiresMode(effect),
        laneChangeFree: readBoolean(record.lane_change_free, false) || undefined,
        onMissMove: readOnMissMove(effect),
        elementPower: readNumberRecord(record.element_power),
        projectileAccuracy: ((): CombatEffectInstance['projectileAccuracy'] => {
            const spec = asRecord(record.projectile_accuracy);
            const amount = spec ? ceilCombatValue(readNumber(spec.amount, 0)) : 0;
            if (amount <= 0) return null;
            const vsLane = spec ? readString(spec.vs_lane, '') : '';
            return { amount, vsLine: vsLane === 'front' || vsLane === 'rear' ? vsLane : null };
        })(),
        projectileMark: ((): CombatEffectInstance['projectileMark'] => {
            const spec = asRecord(record.projectile_mark);
            const accuracy = spec ? ceilCombatValue(readNumber(spec.accuracy, 0)) : 0;
            return accuracy > 0 ? { accuracy } : null;
        })(),
        rangedEvasion: ceilCombatValue(Math.max(0, readNumber(record.ranged_evasion, 0))) || undefined,
        projectileReroll: ((): CombatEffectInstance['projectileReroll'] => {
            const spec = asRecord(record.projectile_reroll);
            if (!spec) return null;
            const perTurn = Math.round(readNumber(spec.per_turn, 0));
            return perTurn > 0 ? { perTurn: Math.min(3, perTurn), used: 0 } : null;
        })(),
        detonateOnTurn: readDetonateOnTurn(record.detonate_on_turn),
        chainDetonation: readChainDetonation(record.chain_detonation),
        conductor: readConductor(record.conductor),
        interrupt: readInterrupt(record.interrupt),
        reflect: readReflect(record.reflect),
        spendSteal: readSpendSteal(record.spend_steal),
        evadeNext: readEvadeNext(record.evade_next),
        damageRedirect: readDamageRedirect(record.damage_redirect),
        costMultiplier: readCostMultiplier(record.cost_multiplier),
        endCost: readEndCost(record.end_cost),
        onDeathBlast: readOnDeathBlast(record.on_death_blast),
        rescueRune: readRescueRune(record.rescue_rune),
        runeStore: readRuneStore(record.rune_store),
        runeReturn: readRuneReturn(record.rune_return),
        statusResistChance: readStatusResistChance(record.status_resist_chance),
        effectMagnitudeMultiplier: readEffectMagnitudeMultiplier(record.effect_magnitude_multiplier),
        preventRanges: readRangeList(record.prevent_ranges),
        preventElements: readTrimmedStringList(record.prevent_elements) ?? undefined,
        untargetableRanges: readRangeList(record.untargetable_ranges),
        untargetableElements: readTrimmedStringList(record.untargetable_elements) ?? undefined,
        barrier: readBarrier(record.barrier),
        taunt: readBoolean(record.taunt, false) || undefined,
        critDamageTaken: Math.max(0, readNumber(record.crit_damage_taken, 0)) || undefined,
        intercept: readIntercept(record.intercept),
        shatterOnDamageType: readShatterOnDamageType(record.shatter_on_damage_type),
        petrifyClass: readBoolean(record.petrify_class, false) || undefined,
        fossilizeOnExpiry: readFossilizeOnExpiry(record.fossilize_on_expiry),
        onExpiryDamage: readOnExpiryDamage(record.on_expiry_damage),
        mergeOnApply: stacking.merge,
        extendOnApply: stacking.extend,
        damageTiming: readString(record.damage_timing, 'turn_start') === 'turn_end' ? 'turn_end' : 'turn_start',
        decayPerTurn: Math.max(0, Math.round(readNumber(record.decay_per_turn, 0))),
        turnEndStacks: Math.max(0, Math.round(readNumber(record.turn_end_stacks, 0))),
        turnEndBurn: turnEndBurnChance > 0 && turnEndBurnSpec
            ? {
                chance: turnEndBurnChance,
                burnStacks: Math.max(0, Math.round(readNumber(turnEndBurnSpec.burn_stacks, 1))),
                burnTurns: Math.max(0, Math.round(readNumber(turnEndBurnSpec.burn_turns, 2))),
            }
            : null,
        burstThresholdDown: Math.max(0, Math.round(readNumber(record.burst_threshold_down, 0))),
        perStackCost: Math.max(0, readNumber(record.per_stack_cost, 0)),
        perStackRegenReduction: Math.max(0, readNumber(record.per_stack_regen_reduction, 0)),
        burstAt: Math.max(0, Math.round(readNumber(record.burst_at, 0))),
        burst: readBurst(record.burst),
        washOnElements: readNumberRecord(record.wash_on_elements),
        igniteOnHit: readIgniteOnHit(record.ignite_on_hit),
        igniteAttackerOnHit: readIgniteAttackerOnHit(record.ignite_attacker_on_hit),
        fireWall: readFireWall(record.fire_wall),
        elementDamage: readNumberRecord(record.element_damage),
        projectileElement: readString(record.projectile_element, '') || null,
        cleanseDot: Math.max(0, Math.round(readNumber(record.cleanse_dot, 0))),
        regenBonusPerNegative: regenBonuses.perNegative,
        regenBonusPerDotPercent: regenBonuses.perDotPercent,
        regenLowestPercent: Math.max(0, readNumber(record.regen_lowest_percent, 0)),
        refundSpent: readRefundSpent(record.refund_spent),
        cleanseOnHeal: readCleanseOnHeal(record.cleanse_on_heal),
        damageReduction: readDamageReduction(record.damage_reduction),
        drainPercentOfMaxHp: readDrainPercentOfMaxHp(record.drain_percent_of_max_hp),
        drainPerTurn: readDrainPerTurn(record.drain_per_turn),
        movementImmunity: readBoolean(record.movement_immunity, false),
    };

    const objectFieldKeys = Object.keys(staticFields).filter((key) => {
        const value = (staticFields as unknown as Record<string, unknown>)[key];
        return value !== null && typeof value === 'object';
    });

    const resourceRegenPercentOfMax: Array<[string, number]> = [];
    const resourceRegenRecord = asRecord(record.resource_regen_percent_of_max);
    if (resourceRegenRecord) {
        for (const [resource, value] of Object.entries(resourceRegenRecord)) {
            const percent = readNumber(value, 0);
            if (percent > 0) resourceRegenPercentOfMax.push([resource, percent]);
        }
    }

    const randomRegenRecord = asRecord(record.random_resource_regen);
    const randomResourceRegenPercent = randomRegenRecord
        ? Math.min(100, Math.max(0, readNumber(randomRegenRecord.percent, 0)))
        : null;

    const randomRegenPerTurnRecord = asRecord(record.random_resource_regen_per_turn);
    const randomRegenPerTurnPercent = randomRegenPerTurnRecord
        ? readNumber(randomRegenPerTurnRecord.percent, 0)
        : 0;

    const resourceRegen = recordEntries(record.resource_regen);
    const resourceDrain = recordEntries(record.resource_drain);
    const damageRaw = readNumber(record.damage, 0);
    const healRaw = readNumber(record.heal, 0);
    const healPercentOfMaxRaw = Math.max(0, readNumber(record.heal_percent_of_max, 0));
    const resourceTransfer = readResourceTransferSpec(record.resource_transfer);
    const fateLinkRecord = record.fate_link ? asRecord(record.fate_link) : null;
    const chantSpec = readChantSpec(record.chant);

    return {
        authoredEffectId: readString(record.effect_id, '') || null,
        authoredElementId: readString(record.element_id, ''),
        authoredStatusEffect: readString(record.status_effect, ''),
        authoredPolarity: ((): CombatEffectPolarity | '' => {
            const value = readString(record.polarity, '');
            return value === 'positive' || value === 'negative' || value === 'neutral' ? value : '';
        })(),
        turns: resolveTurns(effect.turns),
        applyTo: readString(record.apply_to, '') || null,
        durationUnit,
        buffBase: readStatDelta(effect.buff),
        debuffBase: readStatDelta(effect.debuff),
        randomBuff,
        randomDebuff,
        damagePerTurnRaw: readNumber(record.damage_per_turn, 0),
        lowerAccuracy: readNumber(record.lower_accuracy, 0),
        regenPerTurnBase: readStatDelta(effect.regen_per_turn) as CombatStatDelta | null,
        staticFields,
        objectFieldKeys,
        chantSpec,
        fateLinkPresent: Boolean(record.fate_link),
        fateLinkCasterId: fateLinkRecord
            ? (readString(fateLinkRecord.caster_id, '') || null)
            : null,
        chance: effectChance(effect),
        statusPayload: Boolean(effect.status_effect || effect.buff || effect.debuff),
        upgradeVsStatus: readUpgradeVsStatus(record.upgrade_vs_status),
        alsoRemoveStatus: readTrimmedStringList(record.also_remove_status),
        charges: chargesSpec,
        refreshStatus: readBoolean(record.refresh_status, false),
        damageRaw,
        damageVariance: readVariance(record.damage_variance) ?? null,
        drainPercentOfDamage: clamp(readNumber(record.drain_percent_of_damage, 0), 0, 1),
        drainPercentOfMaxHp: readDrainPercentOfMaxHp(record.drain_percent_of_max_hp),
        healRaw,
        healPercentOfMaxRaw,
        resourceRegenPercentOfMax: resourceRegenPercentOfMax.length > 0 ? resourceRegenPercentOfMax : null,
        randomResourceRegenPercent,
        resourceRegen,
        resourceDrain,
        drainToCaster: readString(record.drain_to, '') === 'caster',
        resourceTransfer,
        regenLowestPercent: Math.max(0, readNumber(record.regen_lowest_percent, 0)),
        heals: healRaw > 0
            || healPercentOfMaxRaw > 0
            || (resourceRegen?.some(([resource, amount]) => resource === 'hp' && amount > 0) ?? false)
            || resourceRegenPercentOfMax.length > 0
            || (randomResourceRegenPercent ?? 0) > 0
            || randomRegenPerTurnPercent > 0
            || resourceTransfer?.resource === 'hp',
        phaseBlock: ((): CompiledEffect['phaseBlock'] => {
            const blocksLunar = readBoolean(record.block_lunar, false);
            const blocksSolar = readBoolean(record.block_solar, false);
            if (!blocksLunar && !blocksSolar) return null;
            return {
                lunar: blocksLunar,
                solar: blocksSolar,
                rounds: Math.max(1, Math.round(readNumber(record.phase_rounds ?? record.turns, 5))),
            };
        })(),
        randomTargets: ((): CompiledEffect['randomTargets'] => {
            const spec = asRecord(record.random_targets);
            if (!spec) return null;
            const rawMax = readNumber(spec.max, Number.NaN);
            return {
                min: Math.max(1, Math.round(readNumber(spec.min, 1))),
                maxRaw: Number.isFinite(rawMax) ? rawMax : null,
            };
        })(),
        conditionSource: record.condition,
        requireAllHits: readBoolean(record.require_all_hits, false),
        invertBuffs: readBoolean(record.invert_buffs, false),
        rescueRunePresent: Boolean(record.rescue_rune),
        chantPresent: Boolean(record.chant),
    };
}

/** Returns the cached parse of an authored effect object (compiled lazily). */
export function compiledEffectFor(effect: AttackEffect | unknown): CompiledEffect {
    if (effect !== null && (typeof effect === 'object' || typeof effect === 'function')) {
        const cached = compiledEffectCache.get(effect as object);
        if (cached) return cached;
        const compiled = compileAuthoredEffect(effect as AttackEffect);
        compiledEffectCache.set(effect as object, compiled);
        return compiled;
    }
    return compileAuthoredEffect(effect as AttackEffect);
}

function cloneStaticFields(compiled: CompiledEffect): StaticEffectFields {
    const clone = { ...compiled.staticFields } as Record<string, unknown>;
    for (const key of compiled.objectFieldKeys) {
        const value = clone[key];
        if (Array.isArray(value)) clone[key] = value.slice();
        else if (value !== null && typeof value === 'object') clone[key] = { ...value };
    }
    return clone as StaticEffectFields;
}

/**
 * Builds the runtime instance of an authored effect.
 *
 * `outputMultiplier` scales the holder's own output (a weapon's effect power);
 * `phaseMultiplier` is the hour-of-the-day value of the action that cast it.
 * Both scale `buff`/`debuff` magnitudes, while the hour alone scales the
 * effect's own damage and regeneration. Duration, costs, chances and control
 * flags are never scaled.
 *
 * The authored record is parsed once by {@link compiledEffectFor}; each call
 * only scales the numeric clauses and rolls the random ones.
 */
export function createEffectInstance(
    effect: AttackEffect,
    sourceId: string,
    elementId: string | null,
    outputMultiplier = 1,
    phaseMultiplier = 1,
    random: CombatRandom = Math.random,
    casterMatk = HEAL_REFERENCE_MATK,
): CombatEffectInstance {
    const compiled = compiledEffectFor(effect);
    const magnitude = outputMultiplier * phaseMultiplier;
    const buff = mergeDeltas(
        scaleStatDelta(compiled.buffBase, magnitude),
        rollRandomStats(compiled.randomBuff, magnitude, random),
    );
    const debuff = mergeDeltas(
        scaleStatDelta(compiled.debuffBase, magnitude),
        rollRandomStats(compiled.randomDebuff, magnitude, random),
    );
    const damagePerTurn = Math.max(0, Math.round(compiled.damagePerTurnRaw * phaseMultiplier));
    const lowerAccuracy = ceilCombatValue(compiled.lowerAccuracy * phaseMultiplier);
    const mergedDebuff = lowerAccuracy > 0
        ? { ...(debuff ?? {}), accuracy: (debuff?.accuracy ?? 0) + lowerAccuracy }
        : debuff;

    const instance: CombatEffectInstance = {
        ...cloneStaticFields(compiled),
        effectId: compiled.authoredEffectId ?? `${sourceId}_effect`,
        sourceId,
        statusEffect: compiled.authoredStatusEffect || null,
        elementId: compiled.authoredElementId || elementId,
        turns: compiled.turns,
        durationUnit: compiled.durationUnit,
        applyTo: compiled.applyTo,
        buff,
        debuff: mergedDebuff,
        damagePerTurn,
        regenPerTurn: scaleStatDelta(compiled.regenPerTurnBase, phaseMultiplier),
        casterMatk,
        polarity: 'neutral',
        chant: buildChant(compiled.chantSpec, random),
        fateLink: compiled.fateLinkPresent
            ? { casterId: compiled.fateLinkCasterId ?? sourceId }
            : null,
        appliedTurnCount: 0,
        hasTicked: false,
    };

    if (compiled.authoredPolarity) instance.polarity = compiled.authoredPolarity;
    else if (mergedDebuff || damagePerTurn > 0) instance.polarity = 'negative';
    else if (buff) instance.polarity = 'positive';
    return instance;
}

/** The fields a programmatic status sets; every other clause takes its inert default. */
export interface StatusEffectInit {
    effectId: string;
    sourceId: string;
    statusEffect?: string | null;
    turns?: number | null;
    durationUnit?: 'turn' | 'round';
    buff?: CombatStatDelta | null;
    debuff?: CombatStatDelta | null;
    statMultipliers?: CombatStatDelta | null;
    polarity?: CombatEffectPolarity;
    preventActions?: string[] | null;
    untargetable?: boolean;
    invulnerable?: boolean;
    damagePerTurn?: number;
    stacks?: number;
    canStack?: boolean;
}

/**
 * Builds a {@link CombatEffectInstance} for a status created outside the attack
 * content parser — abilities and weapon stat passives.
 *
 * This is the one place those effects are shaped: the canonical writer
 * ({@link applyEffectToUnit}) and the stacking/refresh checks all read the same
 * fields, so a programmatic status behaves exactly like an authored one.
 */
export function createStatusEffect(init: StatusEffectInit): CombatEffectInstance {
    return {
        effectId: init.effectId,
        sourceId: init.sourceId,
        statusEffect: init.statusEffect ?? null,
        elementId: null,
        turns: init.turns ?? null,
        durationUnit: init.durationUnit ?? 'turn',
        applyTo: null,
        buff: init.buff ?? null,
        debuff: init.debuff ?? null,
        statMultipliers: init.statMultipliers ?? null,
        polarity: init.polarity ?? 'neutral',
        regenPerTurn: null,
        selfUpkeep: null,
        deferredCost: null,
        immunities: null,
        preventActions: init.preventActions ?? null,
        preventSkills: false,
        untargetable: init.untargetable ?? false,
        invulnerable: init.invulnerable ?? false,
        healBlock: false,
        counter: false,
        turnOffset: 0,
        cooldownTick: 0,
        move: null,
        rewind: null,
        damagePerTurn: init.damagePerTurn ?? 0,
        stacks: init.stacks ?? 1,
        canStack: init.canStack ?? false,
        hasTicked: false,
    };
}

/**
 * Builds the release status of a full charge gauge (`Frozen` when the
 * `Freezing` charges fill), as one fresh effect instance.
 */
export function buildReleaseInstance(charging: CombatEffectInstance): CombatEffectInstance | null {
    const release = charging.chargeRelease;
    if (!release) return null;

    const synthetic: AttackEffect = {
        effect_id: release.effectId,
        status_effect: release.statusEffect ?? '',
        turns: release.turns,
        polarity: 'negative',
        ...(release.preventActions ? { prevent_actions: release.preventActions } : {}),
        ...(release.debuff ? { debuff: release.debuff as unknown as Record<string, number> } : {}),
    };

    return createEffectInstance(
        synthetic,
        charging.sourceId,
        charging.elementId,
        1,
        1,
        // The release carries no randomness; its numbers are the authored ones.
        Math.random,
    );
}
