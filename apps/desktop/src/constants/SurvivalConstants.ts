import type { EntityInventoryState, ItemRarity } from '../types/InventoryType';
import type { SurvivalLine, SurvivalRosterEntry, SurvivalRun, SurvivalTeamSlot } from '../types/SurvivalType';

/** Entity id of the player character in Survival Mode. */
export const SURVIVAL_CHARACTER_ID = 'arthur';

/** Roster uid of Arthur, whose place in the team is never optional. */
export const SURVIVAL_ARTHUR_UID = `character:${SURVIVAL_CHARACTER_ID}`;

/** How many recruits fit on each lane of the formation. */
export const SURVIVAL_TEAM_LINE_SIZE = 3;

/** Rarities from weakest to strongest. */
export const SURVIVAL_RARITY_ORDER: readonly ItemRarity[] = [
    'common',
    'uncommon',
    'rare',
    'epic',
    'legendary',
];

/** Whether a value is one of the known item rarities. */
export function isItemRarity(value: unknown): value is ItemRarity {
    return SURVIVAL_RARITY_ORDER.includes(value as ItemRarity);
}

/** Coins charged for one Fountain of Life heal. */
export const SURVIVAL_HEAL_COST = 10;

/** Fraction of maximum health restored by one Fountain of Life heal. */
export const SURVIVAL_HEAL_FRACTION = 0.5;

/** How much every enemy stat grows per round, on top of the previous round. */
export const SURVIVAL_ROUND_SCALING = 0.12;

/** Difficulty points a round-1 wave starts with. */
export const SURVIVAL_WAVE_BUDGET_BASE = 4;

/** Extra difficulty points every round adds to the wave budget. */
export const SURVIVAL_WAVE_BUDGET_GROWTH = 3;

/** Threat points that make up one wave difficulty point. */
export const SURVIVAL_WAVE_COST_DIVISOR = 50;

/** How often the run checkpoints its accumulated playtime while mounted. */
export const SURVIVAL_PLAYTIME_TICK_MS = 15_000;

/** Lowest per-stat multiplier rolled for Arthur at the start of a run. */
export const SURVIVAL_ARTHUR_STAT_MIN = 0.35;

/** Highest per-stat multiplier rolled for Arthur at the start of a run. */
export const SURVIVAL_ARTHUR_STAT_MAX = 0.65;

/** First round that fields a mini boss. */
export const SURVIVAL_FIRST_MINI_BOSS_ROUND = 4;

/** How many rounds separate one mini boss from the next. */
export const SURVIVAL_MINI_BOSS_INTERVAL = 3;

/** First round that fields a full boss. */
export const SURVIVAL_FIRST_BOSS_ROUND = 13;

/** How many rounds separate one full boss from the next. */
export const SURVIVAL_BOSS_INTERVAL = 12;

/** Stats multiplier applied to the mini boss mob on top of round scaling. */
export const SURVIVAL_MINI_BOSS_STAT_SCALE = 1.5;

/** Flat coin reward for clearing a mini-boss round. */
export const SURVIVAL_MINI_BOSS_REWARD_BASE = 40;

/** Extra coins per round on top of the mini-boss flat reward. */
export const SURVIVAL_MINI_BOSS_REWARD_PER_ROUND = 5;

/** Flat coin reward for clearing a full boss round. */
export const SURVIVAL_BOSS_REWARD_BASE = 150;

/** Extra coins per round on top of the boss flat reward. */
export const SURVIVAL_BOSS_REWARD_PER_ROUND = 10;

/** A run that has not started yet. */
export function createDefaultSurvivalRun(): SurvivalRun {
    return {
        round: 1,
        hp: null,
        maxHp: 0,
        coins: 0,
        inventory: {},
        roster: [
            {
                uid: SURVIVAL_ARTHUR_UID,
                entityType: 'character',
                entityId: SURVIVAL_CHARACTER_ID,
            },
        ],
        team: [{ uid: SURVIVAL_ARTHUR_UID, line: 'front' }],
        packPulls: 0,
        purchased: [],
        bestRound: 0,
        active: false,
    };
}

function normalizePurchased(raw: unknown): string[] {
    if (!Array.isArray(raw)) return [];

    const keys = new Set<string>();
    for (const value of raw) {
        if (typeof value === 'string' && value.trim()) keys.add(value.trim());
    }
    return [...keys];
}

function wholeNumber(value: unknown, fallback: number, minimum = 0): number {
    return typeof value === 'number' && Number.isFinite(value)
        ? Math.max(minimum, Math.round(value))
        : fallback;
}

/** Keeps only positive whole stacks, so a malformed save cannot smuggle junk in. */
function normalizeInventory(raw: unknown): EntityInventoryState {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};

    const inventory: EntityInventoryState = {};
    for (const [itemId, quantity] of Object.entries(raw as Record<string, unknown>)) {
        const amount = wholeNumber(quantity, 0);
        if (itemId && amount > 0) inventory[itemId] = amount;
    }
    return inventory;
}

/**
 * Keeps the roster valid: Arthur is always first, every entry has a usable uid
 * and no two entries share one.
 */
function normalizeRoster(raw: unknown): SurvivalRosterEntry[] {
    const roster: SurvivalRosterEntry[] = [
        {
            uid: SURVIVAL_ARTHUR_UID,
            entityType: 'character',
            entityId: SURVIVAL_CHARACTER_ID,
        },
    ];
    if (!Array.isArray(raw)) return roster;

    const seen = new Set<string>([SURVIVAL_ARTHUR_UID]);
    for (const entry of raw) {
        if (!entry || typeof entry !== 'object') continue;

        const data = entry as Partial<SurvivalRosterEntry>;
        const entityType = data.entityType;
        const entityId = typeof data.entityId === 'string' ? data.entityId.trim() : '';
        if ((entityType !== 'character' && entityType !== 'mob') || !entityId) continue;
        if (entityType === 'character' && entityId === SURVIVAL_CHARACTER_ID) continue;

        const uid = typeof data.uid === 'string' && data.uid.trim()
            ? data.uid.trim()
            : `${entityType}:${entityId}`;
        if (seen.has(uid)) continue;

        seen.add(uid);
        roster.push({ uid, entityType, entityId });
    }
    return roster;
}

/**
 * Keeps the formation valid: only owned uids, no duplicates, at most three per
 * lane, and Arthur always present (front when his old slot is unusable).
 */
function normalizeTeam(raw: unknown, roster: SurvivalRosterEntry[]): SurvivalTeamSlot[] {
    const owned = new Set(roster.map((entry) => entry.uid));
    const placed = new Map<string, SurvivalLine>();

    if (Array.isArray(raw)) {
        for (const entry of raw) {
            if (!entry || typeof entry !== 'object') continue;

            const data = entry as Partial<SurvivalTeamSlot>;
            const uid = typeof data.uid === 'string' ? data.uid.trim() : '';
            if (!uid || !owned.has(uid) || placed.has(uid)) continue;
            if (data.line !== 'front' && data.line !== 'rear') continue;

            placed.set(uid, data.line);
        }
    }

    const front: SurvivalTeamSlot[] = [];
    const rear: SurvivalTeamSlot[] = [];
    const arthurLine = placed.get(SURVIVAL_ARTHUR_UID) ?? 'front';
    (arthurLine === 'front' ? front : rear).push({ uid: SURVIVAL_ARTHUR_UID, line: arthurLine });

    for (const [uid, line] of placed) {
        if (uid === SURVIVAL_ARTHUR_UID) continue;

        const lane = line === 'front' ? front : rear;
        if (lane.length >= SURVIVAL_TEAM_LINE_SIZE) continue;
        lane.push({ uid, line });
    }

    return [...front, ...rear];
}

/** Normalises a run read from a save, so old or malformed saves still open. */
export function normalizeSurvivalRun(raw: unknown): SurvivalRun {
    if (!raw || typeof raw !== 'object') return createDefaultSurvivalRun();

    const data = raw as Partial<SurvivalRun>;
    const roster = normalizeRoster(data.roster);
    return {
        round: wholeNumber(data.round, 1, 1),
        hp: typeof data.hp === 'number' && Number.isFinite(data.hp)
            ? Math.max(0, Math.round(data.hp))
            : null,
        maxHp: wholeNumber(data.maxHp, 0),
        coins: wholeNumber(data.coins, 0),
        inventory: normalizeInventory(data.inventory),
        roster,
        team: normalizeTeam(data.team, roster),
        packPulls: wholeNumber(data.packPulls, 0),
        purchased: normalizePurchased(data.purchased),
        bestRound: wholeNumber(data.bestRound, 0),
        active: data.active === true,
    };
}
