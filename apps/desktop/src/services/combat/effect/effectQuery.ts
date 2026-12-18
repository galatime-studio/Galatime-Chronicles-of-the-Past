/**
 * Effective statistics and live status queries.
 */

import type {
    CombatAction,
    CombatEffectInstance,
    CombatElementIndex,
    CombatEvent,
    CombatStatDelta,
    CombatStats,
    CombatUnit,
    DamageType,
} from '../../../types/CombatType';
import { scoreToMultiplier } from '../../../utils/elementUtils';
import { ceilCombatValue, hpFraction } from '../../../utils/combatUtils';
import { DEFEND_EVASION_BONUS } from '../../../constants/CombatConstants';

/**
 * Authored stat name (as written in YAML) to the runtime stat field(s).
 *
 * `attack`/`defense` cover both channels, so an authored status does not have to
 * know whether its owner fights physically or magically.
 */
const STAT_FIELDS: Record<string, Array<keyof CombatStats>> = {
    hp: ['maxHp'],
    mana: ['maxMana'],
    stamina: ['maxStamina'],
    max_hp: ['maxHp'],
    max_mana: ['maxMana'],
    max_stamina: ['maxStamina'],
    physical_attack: ['physicalAttack'],
    magical_attack: ['magicalAttack'],
    attack: ['physicalAttack', 'magicalAttack'],
    physical_defense: ['physicalDefense'],
    magical_defense: ['magicalDefense'],
    defense: ['physicalDefense', 'magicalDefense'],
    speed: ['speed'],
    /** Outgoing accuracy: how well the holder's own attacks land. */
    accuracy: ['accuracy'],
    /** Incoming evasion: how hard the holder is to hit. */
    evasion: ['evasion'],
    /** Outgoing critical chance. */
    crit_chance: ['critChance'],
};

/** The `effect_applied` member of {@link CombatEvent}. */
export type EffectAppliedEvent = Extract<CombatEvent, { type: 'effect_applied' }>;

/** The `effect_resisted` member of {@link CombatEvent}. */
export type EffectResistedEvent = Extract<CombatEvent, { type: 'effect_resisted' }>;

/** What applying one effect to one unit reports back. */
export type EffectOutcomeEvent = EffectAppliedEvent | EffectResistedEvent;

/** Adds a stat delta to a block, keeping every stat at or above zero. */
export function applyStatDelta(
    stats: CombatStats,
    delta: CombatStatDelta | null,
    sign: number,
): void {
    if (!delta) return;
    for (const [key, amount] of Object.entries(delta as Record<string, number>)) {
        for (const field of STAT_FIELDS[key] ?? []) {
            stats[field] = Math.max(0, ceilCombatValue(stats[field] + sign * amount));
        }
    }
}

/** Scales a stat block by a multiplier delta, keeping every stat at or above zero. */
export function applyStatMultipliers(
    stats: CombatStats,
    multipliers: CombatStatDelta | null,
): void {
    if (!multipliers) return;
    for (const [key, factor] of Object.entries(multipliers as Record<string, number>)) {
        for (const field of STAT_FIELDS[key] ?? []) {
            stats[field] = Math.max(0, ceilCombatValue(stats[field] * factor));
        }
    }
}

/** The runtime fields an authored stat name addresses. */
export function statFieldsFor(name: string): Array<keyof CombatStats> {
    return STAT_FIELDS[name] ?? [];
}

/**
 * Reads a named stat off a combatant, for the ability `stat` condition.
 *
 * `hp`/`mana`/`stamina` read the *current* pool — a condition asks "how much is
 * left", while a buff authored with the same name raises the *maximum*. A
 * multi-field name (`attack`) reports the average of its channels.
 */
export function readUnitStat(unit: CombatUnit, name: string): number | null {
    switch (name) {
        case 'hp':
            return unit.currentHp;
        case 'hp_percent': {
            const max = effectiveStats(unit).maxHp;
            return max > 0 ? unit.currentHp / max : 0;
        }
        case 'mana':
            return unit.currentMana;
        case 'stamina':
            return unit.currentStamina;
        default:
            break;
    }

    const fields = STAT_FIELDS[name];
    if (!fields || fields.length === 0) return null;

    const stats = effectiveStats(unit);
    const total = fields.reduce((sum, field) => sum + stats[field], 0);
    return total / fields.length;
}

/** Whether a named status (by id or by label) is live on the unit. */
export function hasStatusEffect(unit: CombatUnit, statusId: string): boolean {
    return unit.effects.some(
        (effect) => effect.effectId === statusId || effect.statusEffect === statusId,
    );
}

/** How much of its effective maximum health the unit still has, in `0 … 1`. */
export function unitHpFraction(unit: CombatUnit): number {
    return hpFraction(unit.currentHp, effectiveStats(unit).maxHp);
}

/** Bounded memo of normalised status names: the authored vocabulary is small. */
const STATUS_KEY_CACHE_LIMIT = 512;
const statusKeyCache = new Map<string, string>();

/**
 * Normalises a status name for id/label matching.
 *
 * Ids are authored both in `snake_case` and as display labels (`Fire Wall`), so
 * whitespace and dashes collapse to `_` before the case is folded.
 */
export function statusKey(value: string | null | undefined): string {
    if (!value) return '';
    const cached = statusKeyCache.get(value);
    if (cached !== undefined) return cached;

    const key = value.trim().toLowerCase().replace(/[\s-]+/g, '_');
    // Authored status names are a small vocabulary; the cap only guards an
    // unexpected stream of ad-hoc strings.
    if (statusKeyCache.size >= STATUS_KEY_CACHE_LIMIT) statusKeyCache.clear();
    statusKeyCache.set(value, key);
    return key;
}

/** The live effect matching a status id or label, or `null`. */
export function findStatusEffect(unit: CombatUnit, wanted: string): CombatEffectInstance | null {
    const wantedKey = statusKey(wanted);
    if (!wantedKey) return null;
    return unit.effects.find((effect) => (
        // Fast path: exact id/label matches skip the normalised comparison.
        effect.effectId === wanted
        || effect.statusEffect === wanted
        || statusKey(effect.statusEffect) === wantedKey
        || statusKey(effect.effectId) === wantedKey
    )) ?? null;
}

/** Whether the unit carries a status matching `wanted` by id or label (case-insensitive). */
export function carriesStatusNamed(unit: CombatUnit, wanted: string): boolean {
    return findStatusEffect(unit, wanted) !== null;
}

/**
 * The multiplicative factor a unit's statuses impose on incoming content of
 * `elementId` (Mist/Fog halve ignis on their bearer).
 *
 * Modulations compound multiplicatively when several overlap, and `null`/
 * unknown content reads as full strength.
 */
export function elementModulationFor(
    unit: CombatUnit | null | undefined,
    elementId: string | null | undefined,
): number {
    if (!unit || !elementId) return 1;
    const wanted = elementId.trim().toLowerCase();
    let modulation = 1;

    for (const effect of unit.effects) {
        if (!effect.elementModulation) continue;
        const factor = effect.elementModulation[wanted];
        if (typeof factor === 'number' && Number.isFinite(factor)) modulation *= factor;
    }

    return modulation;
}

/**
 * The effectiveness points a unit's statuses add to `elementId` (`Wet` moves
 * aqua/chaos +1 and ignis -1). Shifts add together across statuses.
 */
export function elementScoreShiftFor(
    unit: CombatUnit | null | undefined,
    elementId: string | null | undefined,
): number {
    if (!unit || !elementId) return 0;
    const wanted = elementId.trim().toLowerCase();
    let shift = 0;

    for (const effect of unit.effects) {
        if (!effect.elementScoreShift) continue;
        const amount = effect.elementScoreShift[wanted];
        if (typeof amount === 'number' && Number.isFinite(amount)) shift += amount;
    }

    return shift;
}

/**
 * How a status score shift changes the effectiveness multiplier for `elementId`
 * relative to `baseScore` (the sum of the unit's element scores from the table,
 * or `0` when no index is available).
 */
function scoreShiftScale(shift: number, baseScore: number): number {
    if (shift === 0) return 1;
    const baseMultiplier = scoreToMultiplier(baseScore);
    const shifted = scoreToMultiplier(baseScore + shift);
    return baseMultiplier > 0 ? shifted / baseMultiplier : shifted;
}

/**
 * Combined element scale for content landing on `unit`: multiplicative
 * modulation from statuses multiplied by the score-shift effectiveness ratio.
 */
export function elementEffectScaleFor(
    unit: CombatUnit | null | undefined,
    elementId: string | null | undefined,
    elementIndex?: CombatElementIndex | null,
): number {
    const modulation = elementModulationFor(unit, elementId);
    const shift = elementScoreShiftFor(unit, elementId);
    if (shift === 0) return modulation;

    const wanted = elementId?.trim().toLowerCase() ?? '';
    let baseScore = 0;
    if (elementIndex && wanted) {
        for (const targetElementId of unit?.elementIds ?? []) {
            baseScore += elementIndex.defenseScores[targetElementId]?.[wanted] ?? 0;
        }
    }
    return modulation * scoreShiftScale(shift, baseScore);
}

/** Action kinds every live status currently forbids (`silenced` blocks attacks). */
export function preventedActionKinds(unit: CombatUnit): string[] {
    const kinds: string[] = [];
    for (const effect of unit.effects) {
        if (effect.preventActions) kinds.push(...effect.preventActions);
    }
    return kinds;
}

/** Damage channels every live status forbids the holder to use. */
export function preventedDamageChannels(unit: CombatUnit): DamageType[] {
    const channels: DamageType[] = [];
    for (const effect of unit.effects) {
        if (effect.preventDamageChannels) channels.push(...effect.preventDamageChannels);
    }
    return channels;
}

/**
 * Whether a prevented-kinds list forbids an action.
 *
 * The reference schema names the kinds it forbids and uses `attack` as the
 * umbrella for offensive actions, so a `silenced` status stops both skills and
 * weapons while an explicit kind (`rest`, `defend`) stops only itself.
 */
export function isActionPrevented(action: CombatAction, prevented: readonly string[]): boolean {
    if (prevented.length === 0) return false;
    if (prevented.includes(action.kind)) return true;

    const offensive = action.kind === 'skill' || action.kind === 'weapon';
    return offensive && prevented.includes('attack');
}

/** A unit's stats with its live buffs and debuffs folded in. */
export function effectiveStats(unit: CombatUnit): CombatStats {
    const stats: CombatStats = { ...unit.stats };
    // A `block_stat_buffs` status (permafrost) makes the holder immune to
    // gaining the named stats while it lives.
    const bannedBuffFields = new Set<keyof CombatStats>();
    for (const effect of unit.effects) {
        if (!effect.blockStatBuffs) continue;
        for (const name of effect.blockStatBuffs) {
            for (const field of STAT_FIELDS[name] ?? []) bannedBuffFields.add(field);
        }
    }

    for (const effect of unit.effects) {
        // Charge-stacked statuses scale their stat deltas by the charge count,
        // so three Freeze charges bite three times as deep. The sign is baked
        // into the delta: buffs add, debuffs subtract, both scaled × charges.
        const scale = Math.max(1, effect.stacks);
        for (const [key, amount] of signedStatEntries(effect.buff, 1)) {
            for (const field of STAT_FIELDS[key] ?? []) {
                if (bannedBuffFields.has(field)) continue;
                stats[field] = Math.max(0, stats[field] + amount * scale);
            }
        }
        for (const [key, amount] of signedStatEntries(effect.debuff, -1)) {
            for (const field of STAT_FIELDS[key] ?? []) {
                stats[field] = Math.max(0, stats[field] + amount * scale);
            }
        }
        applyStatMultipliers(stats, effect.statMultipliers);
    }
    // Bracing is a stance, not a status: fold its evasion here so previews and
    // real hits both see the same number.
    if (unit.defending) stats.evasion += DEFEND_EVASION_BONUS;
    for (const field of Object.keys(stats) as Array<keyof CombatStats>) {
        stats[field] = Math.max(0, ceilCombatValue(stats[field]));
    }
    return stats;
}

/** Iterates a stat delta as `[name, amount]` pairs with the sign pre-applied. */
function signedStatEntries(
    delta: CombatStatDelta | null,
    sign: number,
): Array<[string, number]> {
    if (!delta) return [];
    const entries: Array<[string, number]> = [];
    for (const [key, amount] of Object.entries(delta as Record<string, number>)) {
        if (typeof amount === 'number' && Number.isFinite(amount) && amount !== 0) {
            entries.push([key, sign * amount]);
        }
    }
    return entries;
}
