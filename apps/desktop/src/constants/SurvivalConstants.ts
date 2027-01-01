import type { Difficulty } from './DifficultyConstants';
import type { EntityInventoryState, ItemRarity } from '../types/InventoryType';
import type { PlayerStatKey } from '../types/ProgressionType';
import type {
    SurvivalArenaId,
    SurvivalArenaOffer,
    SurvivalLine,
    SurvivalPendingArenaChoice,
    SurvivalRosterEntry,
    SurvivalRun,
    SurvivalTeamSlot,
} from '../types/SurvivalType';

/** Entity id of the player character in Survival Mode. */
export const SURVIVAL_CHARACTER_ID = 'arthur';

/** Roster uid of Arthur, whose place in the team is never optional. */
export const SURVIVAL_ARTHUR_UID = `character:${SURVIVAL_CHARACTER_ID}`;

/** How many recruits fit on each lane of the formation (the party page shows five fixed slots per lane). */
export const SURVIVAL_TEAM_LINE_SIZE = 5;

/** Reference ceilings for the numberless stat sliders on the team and character views. */
export const SURVIVAL_STAT_DISPLAY_MAX: Record<PlayerStatKey, number> = {
    maxHp: 1200,
    maxMana: 150,
    maxStamina: 150,
    physicalAttack: 150,
    magicalAttack: 150,
    physicalDefense: 150,
    magicalDefense: 150,
    speed: 150,
};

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

/** Extra coins added to an entity's sell price for every bought upgrade. */
export const SURVIVAL_SELL_UPGRADE_BONUS = 1;

/** Ammo units a Survival recruit's ammo-consuming weapon gets each match. */
export const SURVIVAL_RECRUIT_AMMO_COUNT = 30;

/** Coins a fresh run begins with; the wave income funds the camp instead. */
export const SURVIVAL_STARTING_COINS = 0;

/** Coins every cleared wave pays on top of the fight's loot. */
export const SURVIVAL_ROUND_INCOME = 2;

/** Coins every defeated enemy adds to the cleared-wave pay. */
export const SURVIVAL_ENEMY_INCOME = 1;

/** Multiplier on combat experience so the first skill points arrive within the first rounds. */
export const SURVIVAL_XP_MULTIPLIER = 4;

/** Fraction of every base stat each coin-bought recruit upgrade adds. */
export const SURVIVAL_RECRUIT_UPGRADE_RATE = 0.05;

/** First coin price of a recruit upgrade; later upgrades cost three coins more each. */
export const SURVIVAL_RECRUIT_UPGRADE_BASE_COST = 3;

/** Coin price of a recruit's next upgrade: 3, 6, 9, … for the first, second, third. */
export function survivalRecruitUpgradeCost(upgrades: number): number {
    const count = typeof upgrades === 'number' && Number.isFinite(upgrades)
        ? Math.max(0, Math.round(upgrades))
        : 0;
    return (count + 1) * SURVIVAL_RECRUIT_UPGRADE_BASE_COST;
}

/** Base coin price for one character to rest for a round. */
export const SURVIVAL_REST_COST_BASE = 5;

/** Extra coins added to the per-character rest price for every boss defeated. */
export const SURVIVAL_REST_COST_PER_BOSS = 5;

/** Coin price for one character to rest: 5 before the first boss, 10 after it, 15 after the second, … */
export function survivalRestCost(bossesDefeated: number): number {
    const safeBosses = Number.isFinite(bossesDefeated) ? Math.max(0, Math.round(bossesDefeated)) : 0;
    return SURVIVAL_REST_COST_BASE + safeBosses * SURVIVAL_REST_COST_PER_BOSS;
}

/** Rest recovery band caps: below 50% -> 90% max, below 80% -> 95%, else 100%. */
export const SURVIVAL_REST_RECOVERY_LOW_MAX = 0.9;
export const SURVIVAL_REST_RECOVERY_MID_MAX = 0.95;
export const SURVIVAL_REST_RECOVERY_THRESHOLD_LOW = 0.5;
export const SURVIVAL_REST_RECOVERY_THRESHOLD_MID = 0.8;

/** Fraction of max HP a character recovers at the end of a round it fought in. */
export const SURVIVAL_ROUND_RECOVERY_FRACTION = 0.1;

/** Fraction of max HP a character recovers at the end of a round it sat out. */
export const SURVIVAL_IDLE_ROUND_RECOVERY_FRACTION = 0.25;

/**
 * Whole HP a character recovers at the end of a round: a participant gains
 * `SURVIVAL_ROUND_RECOVERY_FRACTION`, an idle roster member gains
 * `SURVIVAL_IDLE_ROUND_RECOVERY_FRACTION`, always at least one point.
 */
export function survivalRoundRecovery(maxHp: number, participated: boolean): number {
    const safeMax = Math.max(1, Math.round(Number.isFinite(maxHp) ? maxHp : 1));
    const fraction = participated
        ? SURVIVAL_ROUND_RECOVERY_FRACTION
        : SURVIVAL_IDLE_ROUND_RECOVERY_FRACTION;
    return Math.max(1, Math.round(safeMax * fraction));
}

/** How much every enemy stat grows per round, on top of the previous round. */
export const SURVIVAL_ROUND_SCALING = 0.12;

/** Multiplier applied to every Survival enemy's scaled stats. */
export const SURVIVAL_ENEMY_STAT_MULTIPLIER = 0.75;

/**
 * How each difficulty shapes a Survival round.
 *
 * The scaling is linear in the round number (never exponential): the stat
 * multiplier scales every enemy body, the round growth adds stat scaling per
 * round, and the danger-target multiplier scales the round's danger budget.
 * Easier settings field weaker bodies with a smaller danger target; harder
 * settings raise both. Mob danger values and probabilities live in
 * `data/survival/waves.yaml`.
 */
export interface SurvivalDifficultyTuning {
    /** Multiplier applied to every enemy's scaled stats. */
    enemyStatMultiplier: number;
    /** Extra stat growth per round, linear on top of the previous round. */
    roundScaling: number;
    /** Multiplier on the round's danger target. */
    dangerTargetMultiplier: number;
}

/** Per-difficulty Survival tuning; normal keeps the baseline values. */
export const SURVIVAL_DIFFICULTY_TUNING: Record<Difficulty, SurvivalDifficultyTuning> = {
    easy: {
        enemyStatMultiplier: 0.55,
        roundScaling: 0.03,
        dangerTargetMultiplier: 0.8,
    },
    normal: {
        enemyStatMultiplier: SURVIVAL_ENEMY_STAT_MULTIPLIER,
        roundScaling: SURVIVAL_ROUND_SCALING,
        dangerTargetMultiplier: 1,
    },
    hard: {
        enemyStatMultiplier: 0.9,
        roundScaling: 0.16,
        dangerTargetMultiplier: 1.15,
    },
    hardcore: {
        enemyStatMultiplier: 1.05,
        roundScaling: 0.16,
        dangerTargetMultiplier: 1.3,
    },
};

/** Danger points a round-1 wave is built to spend. */
export const SURVIVAL_WAVE_DANGER_BASE = 4;

/** Danger points each round adds to the wave target. */
export const SURVIVAL_WAVE_DANGER_GROWTH = 2.5;

/** Extra danger-point growth per round squared, keeping late-run pressure. */
export const SURVIVAL_WAVE_DANGER_ACCELERATION = 0.16;

/**
 * Danger points a round's wave is built to spend.
 *
 * Every mob carries an authored danger value in `waves.yaml`; a wave spends the
 * round's target on bodies it can afford. The target grows gently over the
 * opening rounds (so the first mini-boss is a small step, not a wall) and
 * accelerates later to keep the established late-run pressure. Difficulty
 * scales the whole target through `dangerTargetMultiplier`.
 */
export function survivalWaveDangerTarget(
    round: number,
    difficulty: Difficulty = 'normal',
): number {
    const steps = Math.max(0, Math.round(round) - 1);
    const tuning = SURVIVAL_DIFFICULTY_TUNING[difficulty] ?? SURVIVAL_DIFFICULTY_TUNING.normal;
    const target = SURVIVAL_WAVE_DANGER_BASE
        + steps * SURVIVAL_WAVE_DANGER_GROWTH
        + steps * steps * SURVIVAL_WAVE_DANGER_ACCELERATION;
    return Math.max(1, Math.round(target * tuning.dangerTargetMultiplier));
}

/**
 * Quiet period after a market action before the run's coalesced save is written.
 *
 * Combat never writes the save: a fight's outcome is persisted immediately when
 * the fight ends, and playtime is carried into the next save or the exit flush.
 */
export const SURVIVAL_MARKET_SAVE_DEBOUNCE_MS = 600;

/** Lowest per-stat multiplier rolled for Arthur at the start of a run. */
export const SURVIVAL_ARTHUR_STAT_MIN = 0.5;

/** Highest per-stat multiplier rolled for Arthur at the start of a run. */
export const SURVIVAL_ARTHUR_STAT_MAX = 0.85;

/** Extra founder bonus applied on top of Arthur's rolled opening stats. */
export const SURVIVAL_ARTHUR_STAT_MULTIPLIER = 1.25;

/** First round that fields a mini boss. */
export const SURVIVAL_FIRST_MINI_BOSS_ROUND = 4;

/** How many rounds separate one mini boss from the next. */
export const SURVIVAL_MINI_BOSS_INTERVAL = 3;

/** First round that fields a full boss. */
export const SURVIVAL_FIRST_BOSS_ROUND = 10;

/** How many rounds separate one full boss from the next. */
export const SURVIVAL_BOSS_INTERVAL = 9;

/**
 * Bosses already cleared before the given round: 0 up to and including the
 * first boss round, then one more for every boss round strictly before it.
 * Used to derive the count for saves written before it was persisted.
 */
export function survivalBossesDefeatedByRound(round: number): number {
    const safeRound = Number.isFinite(round) ? Math.max(1, Math.round(round)) : 1;
    if (safeRound <= SURVIVAL_FIRST_BOSS_ROUND) return 0;
    return 1 + Math.floor((safeRound - 1 - SURVIVAL_FIRST_BOSS_ROUND) / SURVIVAL_BOSS_INTERVAL);
}

/** Stats multiplier applied to the mini boss mob on top of round scaling. */
export const SURVIVAL_MINI_BOSS_STAT_SCALE = 1.2;

/** Flat coin reward for clearing a mini-boss round. */
export const SURVIVAL_MINI_BOSS_REWARD_BASE = 40;

/** Extra coins per round on top of the mini-boss flat reward. */
export const SURVIVAL_MINI_BOSS_REWARD_PER_ROUND = 5;

/** Flat coin reward for clearing a full boss round. */
export const SURVIVAL_BOSS_REWARD_BASE = 150;

/** Extra coins per round on top of the boss flat reward. */
export const SURVIVAL_BOSS_REWARD_PER_ROUND = 10;

/** The five authored arenas, in catalogue order. */
export const SURVIVAL_ARENA_IDS: readonly SurvivalArenaId[] = [
    'planicie',
    'floresta',
    'caverna',
    'montanhas',
    'templo',
];

/** Arena a fresh run (and any invalid save) falls back to. */
export const SURVIVAL_DEFAULT_ARENA_ID: SurvivalArenaId = 'planicie';

/** Whether a value is one of the known arena ids. */
export function isSurvivalArenaId(value: unknown): value is SurvivalArenaId {
    return typeof value === 'string' && (SURVIVAL_ARENA_IDS as readonly string[]).includes(value);
}

/** Caveat ids authored per arena, mirrored here so saves validate without loading YAML. */
export const SURVIVAL_ARENA_CAVEAT_IDS: Record<SurvivalArenaId, readonly string[]> = {
    planicie: ['clear_skies', 'scarce_supplies', 'sun_bleach'],
    floresta: ['overgrowth', 'bloom_bounty', 'predator_den'],
    caverna: ['echoing_halls', 'gem_vein', 'narrow_passages'],
    montanhas: ['thin_air', 'rich_vein', 'avalanche_risk'],
    templo: ['ancient_blessing', 'relic_hoard', 'hallowed_ward'],
};

/** Whether a caveat id belongs to the given arena's caveat pool. */
export function isSurvivalArenaCaveatId(arenaId: SurvivalArenaId, value: unknown): value is string {
    return typeof value === 'string' && SURVIVAL_ARENA_CAVEAT_IDS[arenaId].includes(value);
}

/** A run that has not started yet. */
export function createDefaultSurvivalRun(): SurvivalRun {
    return {
        round: 1,
        hp: null,
        maxHp: 0,
        memberHp: {},
        coins: SURVIVAL_STARTING_COINS,
        inventory: {},
        roster: [
            {
                uid: SURVIVAL_ARTHUR_UID,
                entityType: 'character',
                entityId: SURVIVAL_CHARACTER_ID,
            },
        ],
        team: [{ uid: SURVIVAL_ARTHUR_UID, line: 'front' }],
        resting: [],
        packPulls: 0,
        purchased: [],
        bestRound: 0,
        active: false,
        arenaId: SURVIVAL_DEFAULT_ARENA_ID,
        arenaCaveatId: null,
        pendingArenaChoice: null,
        bossesDefeated: 0,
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

/** Keeps carried health only for owned non-Arthur roster uids. */
function normalizeMemberHp(raw: unknown, roster: SurvivalRosterEntry[]): Record<string, number> {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};

    const owned = new Set(
        roster
            .filter((entry) => !(entry.entityType === 'character' && entry.entityId === SURVIVAL_CHARACTER_ID))
            .map((entry) => entry.uid),
    );
    const memberHp: Record<string, number> = {};
    for (const [uid, value] of Object.entries(raw as Record<string, unknown>)) {
        if (!owned.has(uid)) continue;
        if (typeof value !== 'number' || !Number.isFinite(value)) continue;
        memberHp[uid] = Math.max(0, Math.round(value));
    }
    return memberHp;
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
        const upgrades = wholeNumber(data.upgrades, 0);
        roster.push({
            uid,
            entityType,
            entityId,
            ...(upgrades > 0 ? { upgrades } : {}),
        });
    }
    return roster;
}

/** Keeps resting uids unique and limited to owned roster entries. */
function normalizeResting(raw: unknown, roster: SurvivalRosterEntry[]): string[] {
    if (!Array.isArray(raw)) return [];
    const owned = new Set(roster.map((entry) => entry.uid));
    const resting = new Set<string>();
    for (const value of raw) {
        if (typeof value === 'string' && owned.has(value)) resting.add(value);
    }
    return [...resting];
}

/**
 * Keeps the formation valid: only owned, non-resting uids, no duplicates and at
 * most five per lane. Arthur is restored when he is absent and not resting.
 */
function normalizeTeam(
    raw: unknown,
    roster: SurvivalRosterEntry[],
    resting: string[],
): SurvivalTeamSlot[] {
    const owned = new Set(roster.map((entry) => entry.uid));
    const restingSet = new Set(resting);
    const placed = new Map<string, SurvivalLine>();

    if (Array.isArray(raw)) {
        for (const entry of raw) {
            if (!entry || typeof entry !== 'object') continue;

            const data = entry as Partial<SurvivalTeamSlot>;
            const uid = typeof data.uid === 'string' ? data.uid.trim() : '';
            if (!uid || !owned.has(uid) || restingSet.has(uid) || placed.has(uid)) continue;
            if (data.line !== 'front' && data.line !== 'rear') continue;

            placed.set(uid, data.line);
        }
    }

    if (!placed.has(SURVIVAL_ARTHUR_UID) && !restingSet.has(SURVIVAL_ARTHUR_UID)) {
        placed.set(SURVIVAL_ARTHUR_UID, 'front');
    }

    const front: SurvivalTeamSlot[] = [];
    const rear: SurvivalTeamSlot[] = [];
    const arthurLine = placed.get(SURVIVAL_ARTHUR_UID);
    if (arthurLine) (arthurLine === 'front' ? front : rear).push({ uid: SURVIVAL_ARTHUR_UID, line: arthurLine });

    for (const [uid, line] of placed) {
        if (uid === SURVIVAL_ARTHUR_UID) continue;

        const lane = line === 'front' ? front : rear;
        if (lane.length >= SURVIVAL_TEAM_LINE_SIZE) continue;
        lane.push({ uid, line });
    }

    return [...front, ...rear];
}

function normalizeArenaId(raw: unknown): SurvivalArenaId {
    return isSurvivalArenaId(raw) ? raw : SURVIVAL_DEFAULT_ARENA_ID;
}

function normalizeArenaCaveatId(raw: unknown, arenaId: SurvivalArenaId): string | null {
    return isSurvivalArenaCaveatId(arenaId, raw) ? raw : null;
}

function normalizeArenaOffer(raw: unknown): SurvivalArenaOffer | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;

    const data = raw as Partial<SurvivalArenaOffer>;
    const arenaId = data.arenaId;
    const caveatId = data.caveatId;
    if (!isSurvivalArenaId(arenaId)) return null;
    if (!isSurvivalArenaCaveatId(arenaId, caveatId)) return null;
    return { arenaId, caveatId };
}

/** Keeps a pending choice only when it has two distinct valid offers and a numeric boss round. */
function normalizePendingArenaChoice(raw: unknown): SurvivalPendingArenaChoice | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;

    const data = raw as Partial<SurvivalPendingArenaChoice>;
    if (!Array.isArray(data.options) || data.options.length !== 2) return null;
    if (typeof data.bossRound !== 'number' || !Number.isFinite(data.bossRound)) return null;

    const first = normalizeArenaOffer(data.options[0]);
    const second = normalizeArenaOffer(data.options[1]);
    if (!first || !second || first.arenaId === second.arenaId) return null;

    return {
        options: [first, second],
        bossRound: Math.max(1, Math.round(data.bossRound)),
    };
}

/** Normalises a run read from a save, so old or malformed saves still open. */
export function normalizeSurvivalRun(raw: unknown): SurvivalRun {
    if (!raw || typeof raw !== 'object') return createDefaultSurvivalRun();

    const data = raw as Partial<SurvivalRun>;
    const roster = normalizeRoster(data.roster);
    const resting = normalizeResting(data.resting, roster);
    const arenaId = normalizeArenaId(data.arenaId);
    const round = wholeNumber(data.round, 1, 1);
    return {
        round,
        hp: typeof data.hp === 'number' && Number.isFinite(data.hp)
            ? Math.max(0, Math.round(data.hp))
            : null,
        maxHp: wholeNumber(data.maxHp, 0),
        memberHp: normalizeMemberHp(data.memberHp, roster),
        coins: typeof data.coins === 'number' && Number.isFinite(data.coins) && data.coins >= 0
            ? Math.round(data.coins)
            : SURVIVAL_STARTING_COINS,
        inventory: normalizeInventory(data.inventory),
        roster,
        team: normalizeTeam(data.team, roster, resting),
        resting,
        packPulls: wholeNumber(data.packPulls, 0),
        purchased: normalizePurchased(data.purchased),
        bestRound: wholeNumber(data.bestRound, 0),
        active: data.active === true,
        arenaId,
        arenaCaveatId: normalizeArenaCaveatId(data.arenaCaveatId, arenaId),
        pendingArenaChoice: normalizePendingArenaChoice(data.pendingArenaChoice),
        bossesDefeated: wholeNumber(data.bossesDefeated, survivalBossesDefeatedByRound(round)),
    };
}
