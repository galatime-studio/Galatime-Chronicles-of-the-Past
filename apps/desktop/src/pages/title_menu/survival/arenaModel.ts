/**
 * Survival arena rules.
 *
 * An arena run picks between two arenas at each boss milestone. Each offer
 * pairs an arena with one of its authored caveats; the caveat's combat and
 * economy tweaks are merged with the arena's own modifiers by `arenaService`.
 * This module owns only the pure rolls and the stat/weight normalisation the
 * encounter and shelf builders apply on top of those modifiers.
 */

import { SURVIVAL_RARITY_ORDER } from '../../../constants/SurvivalConstants';
import { createSeededCombatRandom } from '../../../services/combat/ai/training/seededRandom';
import type { CombatStats } from '../../../types/CombatType';
import type { ItemRarity } from '../../../types/InventoryType';
import type {
    SurvivalArenaConfig,
    SurvivalArenaId,
    SurvivalArenaOffer,
    SurvivalArenasConfig,
    SurvivalArenaStatModifiers,
} from '../../../types/SurvivalType';

/** Built-in arena ids used only when the catalogue cannot supply two arenas. */
const BUILT_IN_ARENA_IDS: readonly SurvivalArenaId[] = [
    'planicie',
    'floresta',
    'caverna',
    'montanhas',
    'templo',
];

/** The stat keys an arena modifier may change, in a stable order. */
const ARENA_STAT_KEYS: readonly (keyof SurvivalArenaStatModifiers)[] = [
    'maxHp',
    'maxMana',
    'maxStamina',
    'physicalAttack',
    'magicalAttack',
    'physicalDefense',
    'magicalDefense',
    'speed',
];

function rollCaveatId(arena: SurvivalArenaConfig | null, random: () => number): string {
    const caveats = arena?.caveats ?? [];
    if (caveats.length === 0) return '';

    const index = Math.min(caveats.length - 1, Math.max(0, Math.floor(random() * caveats.length)));
    return caveats[index]?.id ?? '';
}

/**
 * Rolls the two arena choices offered at a boss milestone.
 *
 * Two distinct arenas are drawn without replacement from the catalogue (the
 * current arena may be one of them); each offer carries one uniformly rolled
 * caveat from its arena, or an empty caveat id when the arena has none. When
 * the catalogue holds fewer than two arenas, the missing slots fall back to
 * distinct built-in ids. A seeded call is deterministic for the same current
 * arena, boss round and seed.
 */
export function rollSurvivalArenaOffers(
    currentArenaId: SurvivalArenaId,
    arenas: SurvivalArenasConfig,
    bossRound: number,
    seed?: string,
    random?: () => number,
): [SurvivalArenaOffer, SurvivalArenaOffer] {
    const rng = random ?? (seed === undefined
        ? Math.random
        : createSeededCombatRandom(`survival-arena:${seed}:${bossRound}:${currentArenaId}`));

    const remaining: SurvivalArenaConfig[] = [];
    const seenIds = new Set<string>();
    for (const arena of arenas.arenas) {
        if (!arena || seenIds.has(arena.id)) continue;
        seenIds.add(arena.id);
        remaining.push(arena);
    }

    const picked: Array<{ id: SurvivalArenaId; arena: SurvivalArenaConfig | null }> = [];
    while (picked.length < 2 && remaining.length > 0) {
        const index = Math.min(remaining.length - 1, Math.max(0, Math.floor(rng() * remaining.length)));
        const arena = remaining.splice(index, 1)[0];
        picked.push({ id: arena.id, arena });
    }

    const fallbackIds = BUILT_IN_ARENA_IDS.filter((id) => !picked.some((entry) => entry.id === id));
    while (picked.length < 2 && fallbackIds.length > 0) {
        const index = Math.min(fallbackIds.length - 1, Math.max(0, Math.floor(rng() * fallbackIds.length)));
        const id = fallbackIds.splice(index, 1)[0];
        picked.push({ id, arena: null });
    }

    const offers = picked.slice(0, 2).map((entry): SurvivalArenaOffer => ({
        arenaId: entry.id,
        caveatId: rollCaveatId(entry.arena, rng),
    }));
    const fallbackOffer: SurvivalArenaOffer = { arenaId: currentArenaId, caveatId: '' };
    return [offers[0] ?? fallbackOffer, offers[1] ?? fallbackOffer];
}

/**
 * Applies arena/caveat percent deltas to a stat overlay.
 *
 * Each authored delta is a fraction (`0.1` = +10%) applied to the matching
 * overlay value and rounded to a whole number. Stats without a finite,
 * non-zero delta are copied untouched, and an absent or empty modifier set is
 * an identity. `maxHp` never drops below 1 and the other stats never below 0.
 */
export function applyArenaStatModifiers(
    stats: Partial<CombatStats>,
    modifiers?: SurvivalArenaStatModifiers,
): Partial<CombatStats> {
    if (!modifiers) return stats;

    let changed = false;
    const result: Partial<CombatStats> = { ...stats };
    for (const key of ARENA_STAT_KEYS) {
        const delta = modifiers[key];
        if (typeof delta !== 'number' || !Number.isFinite(delta) || delta === 0) continue;
        const current = stats[key];
        if (typeof current !== 'number' || !Number.isFinite(current)) continue;

        const minimum = key === 'maxHp' ? 1 : 0;
        result[key] = Math.max(minimum, Math.round(current * (1 + delta)));
        changed = true;
    }

    return changed ? result : stats;
}

/**
 * Keeps only the finite, positive rarity weights from an arena/caveat
 * modifier, preserving their relative magnitudes. Returns `undefined` when
 * nothing usable remains so callers can fall back to their defaults.
 */
export function arenaRarityWeights(
    weights?: Partial<Record<ItemRarity, number>>,
): Partial<Record<ItemRarity, number>> | undefined {
    if (!weights) return undefined;

    const result: Partial<Record<ItemRarity, number>> = {};
    let count = 0;
    for (const rarity of SURVIVAL_RARITY_ORDER) {
        const value = weights[rarity];
        if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) continue;
        result[rarity] = value;
        count += 1;
    }

    return count > 0 ? result : undefined;
}
