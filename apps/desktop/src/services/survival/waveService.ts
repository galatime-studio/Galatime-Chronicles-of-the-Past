/**
 * Survival wave composition catalogue.
 *
 * Loads `data/survival/waves.yaml` once and turns it into the runtime
 * {@link SurvivalWavesConfig}: the rarity weights, the special-wave schedule,
 * the mobs allowed in normal waves, the mini-boss roster and the boss roster
 * (including per-difficulty/team-state phase minion overrides).
 *
 * Every field is normalised tolerantly, so a malformed entry is skipped rather
 * than leaking `undefined` into an encounter. No threat score is calculated
 * here: the authored `difficulty` degree gates the round and the mob's own YAML
 * `rarity` drives its probability.
 */

import * as yaml from 'js-yaml';
import { isDifficulty, type Difficulty } from '@/constants/DifficultyConstants';
import {
    SURVIVAL_BOSS_INTERVAL,
    SURVIVAL_FIRST_BOSS_ROUND,
    SURVIVAL_FIRST_MINI_BOSS_ROUND,
    SURVIVAL_MINI_BOSS_INTERVAL,
    SURVIVAL_RARITY_ORDER,
} from '@/constants/SurvivalConstants';
import type {
    SurvivalBossEntry,
    SurvivalBossPhaseEntry,
    SurvivalBossPhaseOverride,
    SurvivalBossWhen,
    SurvivalMiniBossEntry,
    SurvivalWaveMobEntry,
    SurvivalWavesConfig,
    SurvivalWaveSchedule,
    SurvivalEntityType,
} from '@/types/SurvivalType';
import type { BossMechanicMinion } from '@/types/BossMechanicType';
import type { ItemRarity } from '@/types/InventoryType';
import { asRecord, readNumber, readString } from '@/utils/combatUtils';

const DEFAULT_RARITY_WEIGHTS: Record<ItemRarity, number> = {
    common: 100,
    uncommon: 60,
    rare: 30,
    epic: 12,
    legendary: 4,
};

const DEFAULT_SCHEDULE: SurvivalWaveSchedule = {
    miniBossFirstRound: SURVIVAL_FIRST_MINI_BOSS_ROUND,
    miniBossInterval: SURVIVAL_MINI_BOSS_INTERVAL,
    bossFirstRound: SURVIVAL_FIRST_BOSS_ROUND,
    bossInterval: SURVIVAL_BOSS_INTERVAL,
};

// Vite's `import.meta.glob` needs a literal pattern. `eager` + `?raw` keeps the
// catalogue readable synchronously, the same contract as the market loader.
const waveModules = import.meta.glob(
    '../../data/survival/waves.yaml',
    { query: '?raw', import: 'default', eager: true },
) as Record<string, string>;

let waveCache: SurvivalWavesConfig | null = null;

function parseDifficulties(raw: unknown): Difficulty[] | undefined {
    if (!Array.isArray(raw)) return undefined;

    const seen = new Set<Difficulty>();
    for (const entry of raw) {
        if (isDifficulty(entry)) seen.add(entry);
    }
    return [...seen];
}

function parseMinions(raw: unknown): BossMechanicMinion[] {
    if (!Array.isArray(raw)) return [];

    const minions: BossMechanicMinion[] = [];
    for (const entry of raw) {
        const record = asRecord(entry);
        if (!record) continue;

        const entityId = readString(record.entity_id, '').trim();
        if (!entityId) continue;

        const entityType: SurvivalEntityType = readString(record.entity_type, 'mob').trim().toLowerCase() === 'character'
            ? 'character'
            : 'mob';
        const count = Math.max(1, Math.round(readNumber(record.count, 1)));
        minions.push({ entityId, entityType, count });
    }
    return minions;
}

function parseWhen(raw: unknown): SurvivalBossWhen {
    const record = asRecord(raw) ?? {};
    const when: SurvivalBossWhen = {};

    const difficulties = parseDifficulties(record.difficulties);
    if (difficulties !== undefined) when.difficulties = difficulties;

    const minTeamSize = readNumber(record.min_team_size, Number.NaN);
    if (Number.isFinite(minTeamSize)) when.minTeamSize = Math.max(0, Math.round(minTeamSize));
    const maxTeamSize = readNumber(record.max_team_size, Number.NaN);
    if (Number.isFinite(maxTeamSize)) when.maxTeamSize = Math.max(0, Math.round(maxTeamSize));
    const minLevel = readNumber(record.min_level, Number.NaN);
    if (Number.isFinite(minLevel)) when.minLevel = Math.max(0, Math.round(minLevel));
    const maxLevel = readNumber(record.max_level, Number.NaN);
    if (Number.isFinite(maxLevel)) when.maxLevel = Math.max(0, Math.round(maxLevel));

    return when;
}

function parseBossPhases(raw: unknown): SurvivalBossPhaseEntry[] | undefined {
    if (!Array.isArray(raw)) return undefined;

    const phases: SurvivalBossPhaseEntry[] = [];
    for (const entry of raw) {
        const record = asRecord(entry);
        if (!record) continue;

        const threshold = readNumber(record.threshold, 0);
        if (!(threshold > 0 && threshold < 1)) continue;

        const overrides: SurvivalBossPhaseOverride[] = [];
        if (Array.isArray(record.overrides)) {
            for (const overrideRaw of record.overrides) {
                const overrideRecord = asRecord(overrideRaw);
                if (!overrideRecord) continue;
                overrides.push({
                    when: parseWhen(overrideRecord.when),
                    minions: parseMinions(overrideRecord.minions),
                });
            }
        }

        phases.push({
            threshold,
            minions: parseMinions(record.minions),
            overrides,
        });
    }

    if (phases.length === 0) return undefined;

    phases.sort((left, right) => right.threshold - left.threshold);
    return phases.filter((phase, index) => (
        index === 0 || phase.threshold < phases[index - 1].threshold
    ));
}

function parseMobs(raw: unknown): SurvivalWaveMobEntry[] {
    if (!Array.isArray(raw)) return [];

    const seen = new Set<string>();
    const mobs: SurvivalWaveMobEntry[] = [];
    for (const entry of raw) {
        const record = asRecord(entry);
        if (!record) continue;

        const entityId = readString(record.id, '').trim();
        if (!entityId || seen.has(entityId)) continue;

        const difficulty = Math.max(1, Math.round(readNumber(record.difficulty, 1)));
        const rawWeight = readNumber(record.weight, 1);
        const weight = Number.isFinite(rawWeight) ? Math.max(0, rawWeight) : 1;
        const rawMaxRound = readNumber(record.max_round, Number.NaN);
        const maxRound = Number.isFinite(rawMaxRound)
            ? Math.max(difficulty, Math.round(rawMaxRound))
            : undefined;
        const difficulties = parseDifficulties(record.difficulties);

        seen.add(entityId);
        mobs.push({
            entityId,
            difficulty,
            weight,
            ...(maxRound === undefined ? {} : { maxRound }),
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

        const entityId = readString(record.id, '').trim();
        const entityType: SurvivalEntityType = readString(record.entity_type, 'mob').trim().toLowerCase() === 'character'
            ? 'character'
            : 'mob';
        const key = `${entityType}:${entityId}`;
        if (!entityId || seen.has(key)) continue;

        const rawWeight = readNumber(record.weight, 1);
        const weight = Number.isFinite(rawWeight) && rawWeight >= 0 ? rawWeight : 1;
        const rawScale = readNumber(record.scale, Number.NaN);
        const scale = Number.isFinite(rawScale) && rawScale > 0 ? rawScale : undefined;
        const difficulties = parseDifficulties(record.difficulties);

        seen.add(key);
        miniBosses.push({
            entityId,
            entityType,
            difficulty: Math.max(1, Math.round(readNumber(record.difficulty, 1))),
            weight,
            ...(scale === undefined ? {} : { scale }),
            ...(difficulties === undefined ? {} : { difficulties }),
        });
    }
    return miniBosses;
}

function parseBosses(raw: unknown): SurvivalBossEntry[] {
    if (!Array.isArray(raw)) return [];

    const seen = new Set<string>();
    const bosses: SurvivalBossEntry[] = [];
    for (const entry of raw) {
        const record = asRecord(entry);
        if (!record) continue;

        const entityId = readString(record.id, '').trim();
        const entityType: SurvivalEntityType = readString(record.entity_type, 'character').trim().toLowerCase() === 'mob'
            ? 'mob'
            : 'character';
        const key = `${entityType}:${entityId}`;
        if (!entityId || seen.has(key)) continue;

        const rawWeight = readNumber(record.weight, 1);
        const weight = Number.isFinite(rawWeight) && rawWeight >= 0 ? rawWeight : 1;
        const rawMinionScale = readNumber(record.minion_scale, Number.NaN);
        const minionScale = Number.isFinite(rawMinionScale) && rawMinionScale > 0 ? rawMinionScale : undefined;
        const rawRegen = readNumber(record.regen_percent_per_round, Number.NaN);
        const regenPercentPerRound = Number.isFinite(rawRegen) ? Math.max(0, rawRegen) : undefined;
        const phases = parseBossPhases(record.phases);
        const difficulties = parseDifficulties(record.difficulties);

        seen.add(key);
        bosses.push({
            entityId,
            entityType,
            difficulty: Math.max(1, Math.round(readNumber(record.difficulty, 1))),
            weight,
            ...(minionScale === undefined ? {} : { minionScale }),
            ...(regenPercentPerRound === undefined ? {} : { regenPercentPerRound }),
            ...(phases === undefined ? {} : { phases }),
            ...(difficulties === undefined ? {} : { difficulties }),
        });
    }
    return bosses;
}

function normalizeRarityWeights(raw: unknown): Record<ItemRarity, number> {
    const record = asRecord(raw) ?? {};
    const weights = { ...DEFAULT_RARITY_WEIGHTS };

    for (const rarity of SURVIVAL_RARITY_ORDER) {
        const value = readNumber(record[rarity], Number.NaN);
        if (Number.isFinite(value) && value >= 0) weights[rarity] = value;
    }
    return weights;
}

function normalizeSchedule(raw: unknown): SurvivalWaveSchedule {
    const record = asRecord(raw) ?? {};
    const read = (value: unknown, fallback: number) => {
        const parsed = readNumber(value, Number.NaN);
        return Number.isFinite(parsed) && parsed >= 1 ? Math.round(parsed) : fallback;
    };

    const miniBoss = asRecord(record.mini_boss) ?? {};
    const boss = asRecord(record.boss) ?? {};
    return {
        miniBossFirstRound: read(miniBoss.first_round, DEFAULT_SCHEDULE.miniBossFirstRound),
        miniBossInterval: read(miniBoss.interval, DEFAULT_SCHEDULE.miniBossInterval),
        bossFirstRound: read(boss.first_round, DEFAULT_SCHEDULE.bossFirstRound),
        bossInterval: read(boss.interval, DEFAULT_SCHEDULE.bossInterval),
    };
}

function parseWaves(source: string): Record<string, unknown> | null {
    try {
        return asRecord(yaml.load(source));
    } catch (error) {
        console.error('Failed to parse the Survival wave catalogue:', error);
        return null;
    }
}

/**
 * Loads and caches the wave composition.
 *
 * Cached after the first call; use `clearSurvivalWavesCache` in tests or on
 * hot-reload.
 */
export function loadSurvivalWaves(): SurvivalWavesConfig {
    if (waveCache) return waveCache;

    let file: Record<string, unknown> | null = null;
    for (const source of Object.values(waveModules)) {
        file = parseWaves(source);
        if (file) break;
    }

    waveCache = {
        rarityWeights: normalizeRarityWeights(file?.rarity_weights),
        schedule: normalizeSchedule(file?.schedule),
        mobs: parseMobs(file?.mobs),
        miniBosses: parseMiniBosses(file?.mini_bosses),
        bosses: parseBosses(file?.bosses),
    };
    return waveCache;
}

/** Clears the wave catalogue cache (tests, development reloads). */
export function clearSurvivalWavesCache(): void {
    waveCache = null;
}
