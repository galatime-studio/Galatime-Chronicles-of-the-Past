import type { Difficulty } from '../constants/DifficultyConstants';
import type { BossMechanicMinion, BossMechanicPhase } from './BossMechanicType';
import type { EntityInventoryState, ItemRarity } from './InventoryType';

/** What kind of entity a recruit is. */
export type SurvivalEntityType = 'character' | 'mob';

/** Which lane a recruit fights in. */
export type SurvivalLine = 'front' | 'rear';

/**
 * One entity owned by the run.
 *
 * Duplicates are separate entries: the same character or mob may be recruited
 * more than once, each with its own uid (`character:alice`, `character:alice#2`).
 */
export interface SurvivalRosterEntry {
    /** Stable instance id, unique inside the run. */
    uid: string;
    entityType: SurvivalEntityType;
    entityId: string;
    /**
     * Coin-bought stat upgrades for this recruit instance. Each upgrade adds
     * `SURVIVAL_RECRUIT_UPGRADE_RATE` to every base stat; absent reads as zero.
     */
    upgrades?: number;
}

/** One place on the battle formation. */
export interface SurvivalTeamSlot {
    /** Roster entry uid placed in this slot. */
    uid: string;
    line: SurvivalLine;
}

/**
 * The durable state of a Survival Mode run.
 *
 * It lives on the save because it survives between sessions: the round reached,
 * the health carried into the next wave, the coins earned from loot, the
 * supplies carried between waves, the recruited roster and its formation, and
 * the best round ever reached. Mana and stamina are deliberately absent — they
 * are restored in full at the start of every wave.
 */
export interface SurvivalRun {
    /** The next wave to fight, one-based. */
    round: number;
    /** Arthur's health carried into the next wave, or `null` for untouched full health. */
    hp: number | null;
    /** Arthur's maximum health when the run last touched it; `0` while unknown. */
    maxHp: number;
    /**
     * Carried non-Arthur health keyed by roster uid. An absent uid reads as full
     * health, so only damaged recruits occupy this map.
     */
    memberHp: Record<string, number>;
    /** Coins earned from `gold_coin` loot in this run, spent on healing. */
    coins: number;
    /** Supplies Arthur carries into the next wave, keyed by item id. */
    inventory: EntityInventoryState;
    /** Every entity recruited in this run, including Arthur. */
    roster: SurvivalRosterEntry[];
    /** The formation taken into battle. */
    team: SurvivalTeamSlot[];
    /**
     * Roster uids resting this round. They have left `team`, cannot be acted on
     * and return healed when the round resolves.
     */
    resting: string[];
    /** Packs opened in this run, used as the deterministic draw counter. */
    packPulls: number;
    /** Offer keys (`item:<id>`, `pack:<id>`) already bought this round. */
    purchased: string[];
    /** Highest round reached in any run on this save. */
    bestRound: number;
    /** Whether a run has been started; a fresh save opens on its first camp. */
    active: boolean;
    /** The arena the run currently fights in. */
    arenaId: SurvivalArenaId;
    /** The active arena caveat, or `null` when none applies. */
    arenaCaveatId: string | null;
    /** Pending two-way arena choice after a boss, or `null`. */
    pendingArenaChoice: SurvivalPendingArenaChoice | null;
    /** Full bosses cleared in this run; drives the per-character rest price. */
    bossesDefeated: number;
}

// ---------------------------------------------------------------------------
// Marketplace catalogue
// ---------------------------------------------------------------------------

/**
 * One rung of the market's importance ladder.
 *
 * Items and packs share it: `minRound` keeps a rung out of the opening rounds.
 * Every unlocked offer is equally likely in a round.
 */
export interface SurvivalMarketImportance {
    id: ItemRarity;
    minRound: number;
}

/** One supply the market may put on a shelf; its price lives here, not on the item. */
export interface SurvivalMarketItemEntry {
    itemId: string;
    importance: ItemRarity;
    price: number;
}

/**
 * One possible outcome of opening a pack.
 *
 * Every content is explicit: an item id with a quantity, or one named entity.
 * `weight` is the content's relative chance inside its pack.
 */
export type SurvivalPackContent =
    | { kind: 'item'; itemId: string; quantity: number; weight: number }
    | {
        kind: 'entity';
        entityType: SurvivalEntityType;
        entityId: string;
        weight: number;
    };

/** A sealed pack sold in the market. */
export interface SurvivalMarketPack {
    id: string;
    name: string;
    description: string;
    importance: ItemRarity;
    price: number;
    /**
     * Relative chance among eligible packs when a shelf slot rolls a pack;
     * omitted reads as 1. Higher rarities use smaller weights so they appear less often.
     */
    weight?: number;
    contents: SurvivalPackContent[];
}

/** The whole authored market, as loaded from `data/survival/market.yaml`. */
export interface SurvivalMarketConfig {
    shelfSize: number;
    /** Coins a sold entity fetches at each rarity, authored in `market.yaml`. */
    sellPrices: Record<ItemRarity, number>;
    importance: SurvivalMarketImportance[];
    items: SurvivalMarketItemEntry[];
    packs: SurvivalMarketPack[];
}

// ---------------------------------------------------------------------------
// Wave composition catalogue (`data/survival/waves.yaml`)
// ---------------------------------------------------------------------------

/** Round cadence for special waves. Steps are linear: first + n * interval. */
export interface SurvivalWaveSchedule {
    miniBossFirstRound: number;
    miniBossInterval: number;
    bossFirstRound: number;
    bossInterval: number;
}

/** One mob allowed in normal waves. */
export interface SurvivalWaveMobEntry {
    entityId: string;
    /**
     * Authored danger value: the cost in danger points of one body at base
     * stats. A wave spends its round's danger target on bodies it can afford,
     * so there is no earliest-round gate. Omitted values derive from the
     * body's threat score.
     */
    danger?: number;
    /** Optional multiplier on the rarity weight (defaults to 1). */
    weight: number;
    /** Optional difficulty allow-list; absent means every difficulty. */
    difficulties?: Difficulty[];
}

/** One candidate for an elite-scaled mini-boss slot. */
export interface SurvivalMiniBossEntry {
    entityId: string;
    entityType: SurvivalEntityType;
    weight: number;
    /** Extra scale on top of the round scale; defaults to `SURVIVAL_MINI_BOSS_STAT_SCALE`. */
    scale?: number;
    /** Optional danger override; defaults to the entity's wave danger. */
    danger?: number;
    difficulties?: Difficulty[];
}

/** Conditions under which a boss-phase minion override applies. */
export interface SurvivalBossWhen {
    difficulties?: Difficulty[];
    minTeamSize?: number;
    maxTeamSize?: number;
    minLevel?: number;
    maxLevel?: number;
}

/** A conditional replacement for one phase's minion list. First match wins. */
export interface SurvivalBossPhaseOverride {
    when: SurvivalBossWhen;
    minions: BossMechanicMinion[];
}

/** One boss phase authored in the Survival wave catalogue. */
export interface SurvivalBossPhaseEntry {
    threshold: number;
    minions: BossMechanicMinion[];
    overrides: SurvivalBossPhaseOverride[];
}

/** One boss that may headline a boss round. */
export interface SurvivalBossEntry {
    entityId: string;
    entityType: SurvivalEntityType;
    weight: number;
    /** Quality multiplier for the bodies the boss summons. */
    minionScale?: number;
    /** Override for the entity's authored `boss.regen_percent_per_round`. */
    regenPercentPerRound?: number;
    /** Replaces the entity's authored boss phases when present. */
    phases?: SurvivalBossPhaseEntry[];
    /** Optional difficulty allow-list; absent means every difficulty. */
    difficulties?: Difficulty[];
}

/**
 * Shared wave configuration from `data/survival/waves.yaml`: global rarity
 * weights, schedule and boss definitions. `mobs` and `miniBosses` remain as
 * optional legacy/catalogue-wide fallback pools for callers that do not opt
 * into an arena; arena runs draw their spawns from `data/survival/arenas/`.
 */
export interface SurvivalWavesConfig {
    rarityWeights: Record<ItemRarity, number>;
    schedule: SurvivalWaveSchedule;
    bosses: SurvivalBossEntry[];
    mobs?: SurvivalWaveMobEntry[];
    miniBosses?: SurvivalMiniBossEntry[];
}

// ---------------------------------------------------------------------------
// Arena catalogue (`data/survival/arenas/*.yaml`)
// ---------------------------------------------------------------------------

/** The five authored Survival arenas. */
export type SurvivalArenaId = 'planicie' | 'floresta' | 'caverna' | 'montanhas' | 'templo';

/** Percent stat deltas applied to a side in an arena (0.05 = +5%). */
export interface SurvivalArenaStatModifiers {
    maxHp?: number;
    maxMana?: number;
    maxStamina?: number;
    physicalAttack?: number;
    magicalAttack?: number;
    physicalDefense?: number;
    magicalDefense?: number;
    speed?: number;
}

/** Per-side stat deltas an arena or caveat applies in combat. */
export interface SurvivalArenaCombatModifiers {
    allyStats?: SurvivalArenaStatModifiers;
    enemyStats?: SurvivalArenaStatModifiers;
}

/**
 * Economy modifiers an arena or caveat applies.
 *
 * On an arena `coinMultiplier` is the absolute reward multiplier and
 * `rarityWeights` is the base rarity table; on a caveat `coinMultiplier` is a
 * delta added to the arena multiplier and `rarityWeights` are additive deltas
 * on top of the arena table.
 */
export interface SurvivalArenaEconomyModifiers {
    rarityWeights?: Partial<Record<ItemRarity, number>>;
    coinMultiplier?: number;
}

/** One rotating theme an arena can roll for a run. */
export interface SurvivalArenaCaveat {
    id: string;
    nameKey: string;
    descriptionKey: string;
    combat?: SurvivalArenaCombatModifiers;
    economy?: SurvivalArenaEconomyModifiers;
}

/** One boss that may headline a boss round in an arena. */
export interface SurvivalArenaBossRef {
    id: string;
    weight?: number;
}

/** The whole authored arena, as loaded from `data/survival/arenas/<id>.yaml`. */
export interface SurvivalArenaConfig {
    id: SurvivalArenaId;
    nameKey: string;
    descriptionKey: string;
    background: string | null;
    combat: SurvivalArenaCombatModifiers;
    economy: SurvivalArenaEconomyModifiers;
    caveats: SurvivalArenaCaveat[];
    mobs: SurvivalWaveMobEntry[];
    miniBosses: SurvivalMiniBossEntry[];
    bosses: SurvivalArenaBossRef[];
}

/** The whole arena catalogue: always all five arenas, in canonical order. */
export interface SurvivalArenasConfig {
    arenas: SurvivalArenaConfig[];
}

/** One path option offered after a boss: an arena paired with a caveat. */
export interface SurvivalArenaOffer {
    arenaId: SurvivalArenaId;
    caveatId: string;
}

/** The two-way arena choice waiting to be resolved after a boss round. */
export interface SurvivalPendingArenaChoice {
    options: [SurvivalArenaOffer, SurvivalArenaOffer];
    bossRound: number;
}

/** A resolved boss phase ready to send to the combat engine. */
export type SurvivalResolvedBossPhase = BossMechanicPhase;
