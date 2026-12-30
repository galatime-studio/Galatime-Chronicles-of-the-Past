/**
 * Survival arena catalogue.
 *
 * Loads `data/survival/arenas/*.yaml` once and turns every file into the runtime
 * {@link SurvivalArenaConfig}: fixed combat/economy modifiers, rotating caveats,
 * the normal-wave mob pool, the mini-boss roster and the arena's boss list.
 *
 * Every field is normalised tolerantly, so a malformed entry is skipped rather
 * than leaking `undefined` into an encounter. A missing or malformed file falls
 * back to built-in safe defaults, so the catalogue always returns all five
 * arenas in canonical order.
 */

import * as yaml from 'js-yaml';
import { isDifficulty, type Difficulty } from '@/constants/DifficultyConstants';
import {
    SURVIVAL_ARENA_IDS,
    SURVIVAL_RARITY_ORDER,
    isSurvivalArenaId,
} from '@/constants/SurvivalConstants';
import type { ItemRarity } from '@/types/InventoryType';
import type {
    SurvivalArenaBossRef,
    SurvivalArenaCaveat,
    SurvivalArenaCombatModifiers,
    SurvivalArenaConfig,
    SurvivalArenaEconomyModifiers,
    SurvivalArenaId,
    SurvivalArenasConfig,
    SurvivalArenaStatModifiers,
    SurvivalEntityType,
    SurvivalMiniBossEntry,
    SurvivalWaveMobEntry,
} from '@/types/SurvivalType';
import { asRecord, readNumber, readString } from '@/utils/combatUtils';

type SurvivalArenaStatKey = keyof SurvivalArenaStatModifiers;

const STAT_KEYS: Record<string, SurvivalArenaStatKey> = {
    max_hp: 'maxHp',
    maxHp: 'maxHp',
    max_mana: 'maxMana',
    maxMana: 'maxMana',
    max_stamina: 'maxStamina',
    maxStamina: 'maxStamina',
    physical_attack: 'physicalAttack',
    physicalAttack: 'physicalAttack',
    magical_attack: 'magicalAttack',
    magicalAttack: 'magicalAttack',
    physical_defense: 'physicalDefense',
    physicalDefense: 'physicalDefense',
    magical_defense: 'magicalDefense',
    magicalDefense: 'magicalDefense',
    speed: 'speed',
};

const STAT_ORDER: readonly SurvivalArenaStatKey[] = [
    'maxHp',
    'maxMana',
    'maxStamina',
    'physicalAttack',
    'magicalAttack',
    'physicalDefense',
    'magicalDefense',
    'speed',
];

// Vite's `import.meta.glob` needs a literal pattern. `eager` + `?raw` keeps the
// catalogue readable synchronously, the same contract as the market loader.
const arenaModules = import.meta.glob(
    '../../data/survival/arenas/*.yaml',
    { query: '?raw', import: 'default', eager: true },
) as Record<string, string>;

interface FallbackArenaDef {
    combat: SurvivalArenaCombatModifiers;
    economy: Required<Pick<SurvivalArenaEconomyModifiers, 'coinMultiplier' | 'rarityWeights'>>;
    caveatIds: readonly string[];
    mobIds: readonly string[];
    miniBossIds: readonly string[];
}

/** Original mob danger/weight values, kept here so a missing file still yields a playable pool. */
const FALLBACK_MOB_STATS: Record<string, { danger: number; weight: number }> = {
    small_slime: { danger: 1, weight: 0.7 },
    slime: { danger: 3, weight: 0.8 },
    shade: { danger: 5, weight: 0.5 },
    rock_ant: { danger: 4, weight: 0.8 },
    flowerling: { danger: 6, weight: 0.6 },
    cave_crab: { danger: 11, weight: 0.5 },
    crystal_mage: { danger: 9, weight: 0.5 },
    hopper: { danger: 4, weight: 0.8 },
    totem: { danger: 5, weight: 0.6 },
    big_slime: { danger: 18, weight: 0.4 },
    greedy_soul: { danger: 5, weight: 0.6 },
    charitable_soul: { danger: 5, weight: 0.5 },
    imp: { danger: 13, weight: 0.6 },
    voltantu: { danger: 18, weight: 0.6 },
    regular_tree: { danger: 20, weight: 0.4 },
    snowver: { danger: 14, weight: 0.6 },
    shadow: { danger: 15, weight: 0.5 },
    fire_cloak: { danger: 10, weight: 0.5 },
    harpy: { danger: 38, weight: 0.4 },
    good_soul: { danger: 15, weight: 0.5 },
    elder_snowver: { danger: 24, weight: 0.5 },
    snow_wyvern: { danger: 21, weight: 0.5 },
    bad_soul: { danger: 14, weight: 0.6 },
    corrupted_soul: { danger: 34, weight: 0.5 },
    pure_soul: { danger: 32, weight: 0.5 },
};

const FALLBACK_CAVEATS: Record<string, {
    combat?: SurvivalArenaCombatModifiers;
    economy?: SurvivalArenaEconomyModifiers;
}> = {
    clear_skies: { combat: { allyStats: { speed: 0.05 } }, economy: { coinMultiplier: 0.10 } },
    scarce_supplies: { economy: { rarityWeights: { rare: 20, epic: 10 }, coinMultiplier: -0.20 } },
    sun_bleach: { combat: { allyStats: { maxHp: 0.08, maxMana: -0.10 } } },
    overgrowth: { combat: { allyStats: { maxHp: 0.10, speed: -0.05 } } },
    bloom_bounty: { economy: { rarityWeights: { rare: 15, epic: 8 }, coinMultiplier: -0.15 } },
    predator_den: { economy: { coinMultiplier: 0.20 }, combat: { allyStats: { physicalDefense: -0.08 } } },
    echoing_halls: { combat: { allyStats: { magicalAttack: 0.12, maxHp: -0.08 } } },
    gem_vein: { economy: { rarityWeights: { epic: 15, legendary: 5 }, coinMultiplier: -0.25 } },
    narrow_passages: { combat: { allyStats: { physicalDefense: 0.10, speed: -0.08 } } },
    thin_air: { combat: { allyStats: { maxStamina: 0.15, maxMana: -0.12 } } },
    rich_vein: { economy: { coinMultiplier: 0.25, rarityWeights: { rare: -10, epic: -6 } } },
    avalanche_risk: { combat: { allyStats: { physicalAttack: 0.12, maxHp: -0.10 } } },
    ancient_blessing: { combat: { allyStats: { maxMana: 0.15 } }, economy: { coinMultiplier: -0.20 } },
    relic_hoard: { economy: { rarityWeights: { epic: 16, legendary: 6 }, coinMultiplier: -0.30 } },
    hallowed_ward: { combat: { allyStats: { magicalDefense: 0.12, physicalAttack: -0.08 } } },
};

const FALLBACK_ARENAS: Record<SurvivalArenaId, FallbackArenaDef> = {
    planicie: {
        combat: { allyStats: { speed: 0.05 } },
        economy: {
            coinMultiplier: 1.05,
            rarityWeights: { common: 100, uncommon: 75, rare: 30, epic: 12, legendary: 4 },
        },
        caveatIds: ['clear_skies', 'scarce_supplies', 'sun_bleach'],
        mobIds: ['small_slime', 'slime', 'hopper', 'rock_ant', 'shade', 'flowerling', 'fire_cloak', 'totem'],
        miniBossIds: ['big_slime', 'fire_cloak'],
    },
    floresta: {
        combat: { allyStats: { maxMana: 0.10 }, enemyStats: { maxHp: 0.08 } },
        economy: {
            coinMultiplier: 0.95,
            rarityWeights: { common: 90, uncommon: 65, rare: 38, epic: 16, legendary: 5 },
        },
        caveatIds: ['overgrowth', 'bloom_bounty', 'predator_den'],
        mobIds: [
            'flowerling', 'hopper', 'totem', 'regular_tree', 'fire_cloak',
            'shade', 'greedy_soul', 'charitable_soul', 'good_soul',
        ],
        miniBossIds: ['regular_tree', 'fire_cloak'],
    },
    caverna: {
        combat: { allyStats: { magicalAttack: 0.08 }, enemyStats: { magicalDefense: 0.10 } },
        economy: {
            coinMultiplier: 0.90,
            rarityWeights: { common: 80, uncommon: 60, rare: 40, epic: 20, legendary: 7 },
        },
        caveatIds: ['echoing_halls', 'gem_vein', 'narrow_passages'],
        mobIds: ['cave_crab', 'crystal_mage', 'rock_ant', 'big_slime', 'imp', 'shadow', 'bad_soul'],
        miniBossIds: ['big_slime', 'corrupted_soul'],
    },
    montanhas: {
        combat: {
            allyStats: { physicalDefense: 0.08, maxHp: 0.05 },
            enemyStats: { physicalAttack: 0.08 },
        },
        economy: {
            coinMultiplier: 1.15,
            rarityWeights: { common: 110, uncommon: 55, rare: 25, epic: 10, legendary: 3 },
        },
        caveatIds: ['thin_air', 'rich_vein', 'avalanche_risk'],
        mobIds: [
            'snowver', 'elder_snowver', 'snow_wyvern', 'harpy',
            'voltantu', 'rock_ant', 'shadow',
        ],
        miniBossIds: ['harpy', 'snow_wyvern'],
    },
    templo: {
        combat: {
            allyStats: { magicalDefense: 0.10, maxMana: 0.05 },
            enemyStats: { maxMana: 0.12, magicalAttack: 0.06 },
        },
        economy: {
            coinMultiplier: 0.85,
            rarityWeights: { common: 75, uncommon: 55, rare: 45, epic: 24, legendary: 9 },
        },
        caveatIds: ['ancient_blessing', 'relic_hoard', 'hallowed_ward'],
        mobIds: [
            'pure_soul', 'corrupted_soul', 'good_soul', 'bad_soul', 'greedy_soul',
            'charitable_soul', 'crystal_mage', 'shadow', 'shade',
        ],
        miniBossIds: ['corrupted_soul', 'pure_soul'],
    },
};

let arenaCache: SurvivalArenasConfig | null = null;

function parseDifficulties(raw: unknown): Difficulty[] | undefined {
    if (!Array.isArray(raw)) return undefined;

    const seen = new Set<Difficulty>();
    for (const entry of raw) {
        if (isDifficulty(entry)) seen.add(entry);
    }
    return [...seen];
}

function parseDanger(raw: unknown): number | undefined {
    const parsed = readNumber(raw, Number.NaN);
    return Number.isFinite(parsed) && parsed > 0 ? Math.max(1, Math.round(parsed)) : undefined;
}

function parseStatModifiers(raw: unknown): SurvivalArenaStatModifiers {
    const record = asRecord(raw);
    const modifiers: SurvivalArenaStatModifiers = {};
    if (!record) return modifiers;

    for (const [key, value] of Object.entries(record)) {
        const stat = STAT_KEYS[key];
        if (!stat) continue;
        const parsed = readNumber(value, Number.NaN);
        if (Number.isFinite(parsed)) modifiers[stat] = parsed;
    }
    return modifiers;
}

function parseCombatModifiers(raw: unknown): SurvivalArenaCombatModifiers {
    const record = asRecord(raw);
    if (!record) return {};

    const allyStats = parseStatModifiers(record.ally_stats ?? record.allyStats);
    const enemyStats = parseStatModifiers(record.enemy_stats ?? record.enemyStats);
    const combat: SurvivalArenaCombatModifiers = {};
    if (Object.keys(allyStats).length > 0) combat.allyStats = allyStats;
    if (Object.keys(enemyStats).length > 0) combat.enemyStats = enemyStats;
    return combat;
}

function parseRarityWeights(raw: unknown): Partial<Record<ItemRarity, number>> | undefined {
    const record = asRecord(raw);
    if (!record) return undefined;

    const weights: Partial<Record<ItemRarity, number>> = {};
    for (const rarity of SURVIVAL_RARITY_ORDER) {
        const value = readNumber(record[rarity], Number.NaN);
        if (Number.isFinite(value)) weights[rarity] = value;
    }
    return Object.keys(weights).length > 0 ? weights : undefined;
}

function parseEconomyModifiers(raw: unknown): SurvivalArenaEconomyModifiers {
    const record = asRecord(raw);
    if (!record) return {};

    const economy: SurvivalArenaEconomyModifiers = {};
    const coinMultiplier = readNumber(record.coin_multiplier ?? record.coinMultiplier, Number.NaN);
    if (Number.isFinite(coinMultiplier)) economy.coinMultiplier = coinMultiplier;
    const rarityWeights = parseRarityWeights(record.rarity_weights ?? record.rarityWeights);
    if (rarityWeights) economy.rarityWeights = rarityWeights;
    return economy;
}

function cloneCombatModifiers(combat: SurvivalArenaCombatModifiers | undefined): SurvivalArenaCombatModifiers | undefined {
    if (!combat) return undefined;
    const next: SurvivalArenaCombatModifiers = {};
    if (combat.allyStats) next.allyStats = { ...combat.allyStats };
    if (combat.enemyStats) next.enemyStats = { ...combat.enemyStats };
    return Object.keys(next).length > 0 ? next : undefined;
}

function cloneEconomyModifiers(economy: SurvivalArenaEconomyModifiers | undefined): SurvivalArenaEconomyModifiers | undefined {
    if (!economy) return undefined;
    const next: SurvivalArenaEconomyModifiers = {};
    if (economy.coinMultiplier !== undefined) next.coinMultiplier = economy.coinMultiplier;
    if (economy.rarityWeights) next.rarityWeights = { ...economy.rarityWeights };
    return Object.keys(next).length > 0 ? next : undefined;
}

function buildCaveat(
    id: string,
    combat: SurvivalArenaCombatModifiers | undefined,
    economy: SurvivalArenaEconomyModifiers | undefined,
): SurvivalArenaCaveat {
    const combatModifiers = cloneCombatModifiers(combat);
    const economyModifiers = cloneEconomyModifiers(economy);
    return {
        id,
        nameKey: `survival.arena.caveat.${id}.name`,
        descriptionKey: `survival.arena.caveat.${id}.description`,
        ...(combatModifiers ? { combat: combatModifiers } : {}),
        ...(economyModifiers ? { economy: economyModifiers } : {}),
    };
}

function parseCaveats(raw: unknown): SurvivalArenaCaveat[] {
    if (!Array.isArray(raw)) return [];

    const seen = new Set<string>();
    const caveats: SurvivalArenaCaveat[] = [];
    for (const entry of raw) {
        const record = asRecord(entry);
        if (!record) continue;

        const id = readString(record.id);
        if (!id || seen.has(id)) continue;

        seen.add(id);
        caveats.push(
            buildCaveat(id, parseCombatModifiers(record.combat), parseEconomyModifiers(record.economy)),
        );
    }
    return caveats;
}

function parseMobs(raw: unknown): SurvivalWaveMobEntry[] {
    if (!Array.isArray(raw)) return [];

    const seen = new Set<string>();
    const mobs: SurvivalWaveMobEntry[] = [];
    for (const entry of raw) {
        const record = asRecord(entry);
        if (!record) continue;

        const entityId = readString(record.entity_id, '') || readString(record.id, '');
        if (!entityId || seen.has(entityId)) continue;

        const danger = parseDanger(record.danger);
        const rawWeight = readNumber(record.weight, 1);
        const weight = Number.isFinite(rawWeight) ? Math.max(0, rawWeight) : 1;
        const difficulties = parseDifficulties(record.difficulties);

        seen.add(entityId);
        mobs.push({
            entityId,
            ...(danger === undefined ? {} : { danger }),
            weight,
            ...(difficulties === undefined ? {} : { difficulties }),
        });
    }
    return mobs;
}

function parseMiniBosses(raw: unknown): SurvivalMiniBossEntry[] {
    if (!Array.isArray(raw)) return [];

    const seen = new Set<string>();
    const miniBosses: SurvivalMiniBossEntry[] = [];
    for (const entry of raw) {
        const record = asRecord(entry);
        if (!record) continue;

        const entityId = readString(record.entity_id, '') || readString(record.id, '');
        const entityType: SurvivalEntityType = readString(record.entity_type, 'mob').trim().toLowerCase() === 'character'
            ? 'character'
            : 'mob';
        const key = `${entityType}:${entityId}`;
        if (!entityId || seen.has(key)) continue;

        const rawWeight = readNumber(record.weight, 1);
        const weight = Number.isFinite(rawWeight) && rawWeight >= 0 ? rawWeight : 1;
        const rawScale = readNumber(record.scale, Number.NaN);
        const scale = Number.isFinite(rawScale) && rawScale > 0 ? rawScale : undefined;
        const danger = parseDanger(record.danger);
        const difficulties = parseDifficulties(record.difficulties);

        seen.add(key);
        miniBosses.push({
            entityId,
            entityType,
            weight,
            ...(scale === undefined ? {} : { scale }),
            ...(danger === undefined ? {} : { danger }),
            ...(difficulties === undefined ? {} : { difficulties }),
        });
    }
    return miniBosses;
}

function parseBossRefs(raw: unknown): SurvivalArenaBossRef[] {
    if (!Array.isArray(raw)) return [];

    const seen = new Set<string>();
    const bosses: SurvivalArenaBossRef[] = [];
    for (const entry of raw) {
        const record = asRecord(entry);
        if (!record) continue;

        const id = readString(record.id, '') || readString(record.entity_id, '');
        if (!id || seen.has(id)) continue;

        const rawWeight = readNumber(record.weight, Number.NaN);
        const weight = Number.isFinite(rawWeight) && rawWeight >= 0 ? rawWeight : undefined;
        seen.add(id);
        bosses.push({ id, ...(weight === undefined ? {} : { weight }) });
    }
    return bosses;
}

function fallbackArena(id: SurvivalArenaId): SurvivalArenaConfig {
    const def = FALLBACK_ARENAS[id];
    return {
        id,
        nameKey: `survival.arena.${id}.name`,
        descriptionKey: `survival.arena.${id}.description`,
        background: `images/arenas/${id}/background.png`,
        combat: {
            allyStats: { ...(def.combat.allyStats ?? {}) },
            enemyStats: { ...(def.combat.enemyStats ?? {}) },
        },
        economy: {
            coinMultiplier: def.economy.coinMultiplier,
            rarityWeights: { ...def.economy.rarityWeights },
        },
        caveats: def.caveatIds.flatMap((caveatId) => {
            const modifiers = FALLBACK_CAVEATS[caveatId];
            return modifiers
                ? [buildCaveat(caveatId, modifiers.combat, modifiers.economy)]
                : [];
        }),
        mobs: def.mobIds.flatMap((entityId) => {
            const stats = FALLBACK_MOB_STATS[entityId];
            return stats ? [{ entityId, danger: stats.danger, weight: stats.weight }] : [];
        }),
        miniBosses: def.miniBossIds.flatMap((entityId) => {
            const stats = FALLBACK_MOB_STATS[entityId];
            return stats
                ? [{ entityId, entityType: 'mob' as const, weight: 1, scale: 1.2, danger: stats.danger }]
                : [];
        }),
        bosses: [{ id: 'kelly', weight: 1 }],
    };
}

function parseArenaFile(source: string): Record<string, unknown> | null {
    try {
        return asRecord(yaml.load(source));
    } catch (error) {
        console.error('Failed to parse a Survival arena catalogue:', error);
        return null;
    }
}

function parseArena(id: SurvivalArenaId, source: string): SurvivalArenaConfig {
    const fallback = fallbackArena(id);
    const file = parseArenaFile(source);
    if (!file) return fallback;

    const combat = parseCombatModifiers(file.combat);
    const economy = parseEconomyModifiers(file.economy);
    const caveats = parseCaveats(file.caveats);
    const mobs = parseMobs(file.mobs);
    const miniBosses = parseMiniBosses(file.mini_bosses ?? file.miniBosses);
    const bosses = parseBossRefs(file.bosses);
    const background = readString(file.background, fallback.background ?? '');

    return {
        id,
        nameKey: `survival.arena.${id}.name`,
        descriptionKey: `survival.arena.${id}.description`,
        background: background || fallback.background,
        combat: Object.keys(combat).length > 0 ? combat : fallback.combat,
        economy: {
            coinMultiplier: economy.coinMultiplier ?? fallback.economy.coinMultiplier,
            rarityWeights: economy.rarityWeights ?? fallback.economy.rarityWeights,
        },
        caveats: caveats.length > 0 ? caveats : fallback.caveats,
        mobs: mobs.length > 0 ? mobs : fallback.mobs,
        miniBosses: miniBosses.length > 0 ? miniBosses : fallback.miniBosses,
        bosses: bosses.length > 0 ? bosses : fallback.bosses,
    };
}

function arenaIdFromPath(path: string): string {
    const file = path.split(/[\\/]/).pop() ?? '';
    return file.replace(/\.ya?ml$/i, '');
}

/**
 * Loads and caches every authored arena.
 *
 * Always returns all five arenas in canonical order; a missing or malformed
 * file yields its built-in fallback definition. Cached after the first call;
 * use `clearSurvivalArenasCache` in tests or on hot-reload.
 */
export function loadSurvivalArenas(): SurvivalArenasConfig {
    if (arenaCache) return arenaCache;

    const sources = new Map<string, string>();
    for (const [path, source] of Object.entries(arenaModules)) {
        sources.set(arenaIdFromPath(path), source);
    }

    arenaCache = {
        arenas: SURVIVAL_ARENA_IDS.map((id) => {
            const source = sources.get(id);
            return source ? parseArena(id, source) : fallbackArena(id);
        }),
    };
    return arenaCache;
}

/** Clears the arena catalogue cache (tests, development reloads). */
export function clearSurvivalArenasCache(): void {
    arenaCache = null;
}

/** Resolves one arena by id, falling back to `planicie` when unknown. */
export function getSurvivalArena(
    id: SurvivalArenaId | string | null | undefined,
    arenas?: SurvivalArenasConfig,
): SurvivalArenaConfig {
    const catalogue = arenas ?? loadSurvivalArenas();
    const wanted: SurvivalArenaId = isSurvivalArenaId(id) ? id : 'planicie';
    return catalogue.arenas.find((arena) => arena.id === wanted)
        ?? catalogue.arenas.find((arena) => arena.id === 'planicie')
        ?? fallbackArena('planicie');
}

/** Resolves one caveat from an arena's pool, or `null` when it does not belong there. */
export function getSurvivalArenaCaveat(
    arena: SurvivalArenaConfig,
    caveatId: string | null | undefined,
): SurvivalArenaCaveat | null {
    if (!caveatId) return null;
    return arena.caveats.find((caveat) => caveat.id === caveatId) ?? null;
}

function addStatModifiers(
    base: SurvivalArenaStatModifiers | undefined,
    delta: SurvivalArenaStatModifiers | undefined,
): SurvivalArenaStatModifiers {
    const merged: SurvivalArenaStatModifiers = {};
    for (const stat of STAT_ORDER) {
        if (base?.[stat] === undefined && delta?.[stat] === undefined) continue;
        merged[stat] = (base?.[stat] ?? 0) + (delta?.[stat] ?? 0);
    }
    return merged;
}

/**
 * Arena rarity weights are the base table; caveat weights are additive deltas
 * on top of it (e.g. rare +20), clamped at zero so no rarity goes negative.
 */
function addRarityWeights(
    base: Partial<Record<ItemRarity, number>> | undefined,
    delta: Partial<Record<ItemRarity, number>> | undefined,
): Partial<Record<ItemRarity, number>> {
    const merged: Partial<Record<ItemRarity, number>> = {};
    for (const rarity of SURVIVAL_RARITY_ORDER) {
        const baseValue = base?.[rarity];
        const deltaValue = delta?.[rarity];
        if (baseValue === undefined && deltaValue === undefined) continue;
        merged[rarity] = Math.max(0, (baseValue ?? 0) + (deltaValue ?? 0));
    }
    return merged;
}

/**
 * Combines an arena's fixed modifiers with one caveat's modifiers.
 *
 * Stat deltas and coin multipliers add together (the arena's `coinMultiplier`
 * is the base multiplier, the caveat's is a delta relative to 1); rarity
 * weights are the arena's base table plus the caveat's additive deltas.
 */
export function combineArenaModifiers(
    arena: SurvivalArenaConfig | null,
    caveat: SurvivalArenaCaveat | null,
): { combat: SurvivalArenaCombatModifiers; economy: SurvivalArenaEconomyModifiers } {
    const allyStats = addStatModifiers(arena?.combat.allyStats, caveat?.combat?.allyStats);
    const enemyStats = addStatModifiers(arena?.combat.enemyStats, caveat?.combat?.enemyStats);
    const rarityWeights = addRarityWeights(arena?.economy.rarityWeights, caveat?.economy?.rarityWeights);
    const coinMultiplier = Math.max(
        0,
        (arena?.economy.coinMultiplier ?? 1) + (caveat?.economy?.coinMultiplier ?? 0),
    );

    return {
        combat: { allyStats, enemyStats },
        economy: { rarityWeights, coinMultiplier },
    };
}
