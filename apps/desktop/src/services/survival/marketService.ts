/**
 * Survival marketplace catalogue.
 *
 * Loads `data/survival/market.yaml` once and turns it into the runtime
 * {@link SurvivalMarketConfig}: the importance ladder, the supplies on sale and
 * the sealed packs. Read-only; the marketplace rules live in `survivalModel`.
 *
 * Every field is normalised tolerantly, so a malformed entry is skipped rather
 * than leaking `undefined` into a shelf.
 */

import * as yaml from 'js-yaml';
import { SURVIVAL_RARITY_ORDER, isItemRarity } from '@/constants/SurvivalConstants';
import type { ItemRarity } from '@/types/InventoryType';
import type {
    SurvivalMarketConfig,
    SurvivalMarketImportance,
    SurvivalMarketItemEntry,
    SurvivalMarketPack,
    SurvivalPackContent,
} from '@/types/SurvivalType';
import { asRecord, readNumber, readString } from '@/utils/combatUtils';

interface MarketFile {
    version?: number;
    shelf_size?: unknown;
    sell_prices?: unknown;
    importance?: unknown[];
    items?: unknown[];
    packs?: unknown[];
}

const DEFAULT_SHELF_SIZE = 6;

// Vite's `import.meta.glob` needs a literal pattern. `eager` + `?raw` keeps the
// catalogue readable synchronously, the same contract as the item catalogue.
const marketModules = import.meta.glob(
    '../../data/survival/market.yaml',
    { query: '?raw', import: 'default', eager: true },
) as Record<string, string>;

let marketCache: SurvivalMarketConfig | null = null;

/** Reads the authored sell price of every rarity; missing or invalid rarities pay 0. */
function normalizeSellPrices(raw: unknown): Record<ItemRarity, number> {
    const record = asRecord(raw);
    const prices = Object.fromEntries(
        SURVIVAL_RARITY_ORDER.map((rarity) => [rarity, 0]),
    ) as Record<ItemRarity, number>;
    if (!record) return prices;

    for (const rarity of SURVIVAL_RARITY_ORDER) {
        const price = readNumber(record[rarity], 0);
        prices[rarity] = Number.isFinite(price) ? Math.max(0, Math.round(price)) : 0;
    }

    return prices;
}

/** Reads the authored importance ladder in declaration order. */
function normalizeImportance(raw: unknown[] | undefined): SurvivalMarketImportance[] {
    if (!Array.isArray(raw)) return [];

    const seen = new Set<string>();
    const importance: SurvivalMarketImportance[] = [];

    for (const entry of raw) {
        const record = asRecord(entry);
        if (!record) continue;

        const id = record.id;
        if (!isItemRarity(id) || seen.has(id)) continue;
        seen.add(id);

        importance.push({
            id,
            minRound: Math.max(1, Math.round(readNumber(record.min_round, 1))),
        });
    }

    return importance;
}

/** Reads the supplies the market may sell. */
function normalizeItems(raw: unknown[] | undefined): SurvivalMarketItemEntry[] {
    if (!Array.isArray(raw)) return [];

    const seen = new Set<string>();
    const items: SurvivalMarketItemEntry[] = [];

    for (const entry of raw) {
        const record = asRecord(entry);
        if (!record) continue;

        const itemId = readString(record.id);
        if (!itemId || seen.has(itemId) || !isItemRarity(record.importance)) continue;

        const price = readNumber(record.price, Number.NaN);
        if (!Number.isFinite(price) || price < 0) continue;

        seen.add(itemId);
        items.push({
            itemId,
            importance: record.importance,
            price: Math.round(price),
        });
    }

    return items;
}

/** Reads one pack outcome, or `null` when it cannot ever resolve. */
function normalizeContent(raw: unknown): SurvivalPackContent | null {
    const record = asRecord(raw);
    if (!record) return null;

    const weight = readNumber(record.weight, 1);
    if (!Number.isFinite(weight) || weight <= 0) return null;

    if (record.kind === 'item') {
        const itemId = readString(record.id);
        if (!itemId) return null;

        const quantity = Math.round(readNumber(record.quantity, 1));
        return {
            kind: 'item',
            itemId,
            quantity: Math.max(1, quantity),
            weight,
        };
    }

    if (record.kind === 'entity') {
        const entityType = record.entity_type;
        if (entityType !== 'character' && entityType !== 'mob') return null;

        const entityId = readString(record.id);
        if (!entityId) return null;

        return {
            kind: 'entity',
            entityType,
            entityId,
            weight,
        };
    }

    return null;
}

/** Reads the sealed packs, dropping any that could never pay out. */
function normalizePacks(raw: unknown[] | undefined): SurvivalMarketPack[] {
    if (!Array.isArray(raw)) return [];

    const seen = new Set<string>();
    const packs: SurvivalMarketPack[] = [];

    for (const entry of raw) {
        const record = asRecord(entry);
        if (!record) continue;

        const id = readString(record.id);
        if (!id || seen.has(id) || !isItemRarity(record.importance)) continue;

        const price = readNumber(record.price, Number.NaN);
        if (!Number.isFinite(price) || price < 0) continue;

        const weight = readNumber(record.weight, 1);
        if (!Number.isFinite(weight) || weight <= 0) continue;

        const contents = Array.isArray(record.contents)
            ? record.contents.flatMap((content) => {
                const normalized = normalizeContent(content);
                return normalized ? [normalized] : [];
            })
            : [];
        if (contents.length === 0) continue;

        seen.add(id);
        packs.push({
            id,
            name: readString(record.name, id),
            description: readString(record.description),
            importance: record.importance,
            price: Math.round(price),
            weight,
            contents,
        });
    }

    return packs;
}

/** Parses one authored market file. */
function parseMarket(source: string): MarketFile | null {
    try {
        return asRecord(yaml.load(source)) as MarketFile | null;
    } catch (error) {
        console.error('Failed to parse the Survival market catalogue:', error);
        return null;
    }
}

/**
 * Loads and caches the market.
 *
 * Cached after the first call; use `clearSurvivalMarketCache` in tests or on
 * hot-reload.
 */
export function loadSurvivalMarket(): SurvivalMarketConfig {
    if (marketCache) return marketCache;

    let file: MarketFile | null = null;
    for (const source of Object.values(marketModules)) {
        file = parseMarket(source);
        if (file) break;
    }

    marketCache = {
        shelfSize: Math.max(1, Math.round(readNumber(file?.shelf_size, DEFAULT_SHELF_SIZE))),
        sellPrices: normalizeSellPrices(file?.sell_prices),
        importance: normalizeImportance(file?.importance),
        items: normalizeItems(file?.items),
        packs: normalizePacks(file?.packs),
    };
    return marketCache;
}

/** Clears the market cache (tests, development reloads). */
export function clearSurvivalMarketCache(): void {
    marketCache = null;
}
