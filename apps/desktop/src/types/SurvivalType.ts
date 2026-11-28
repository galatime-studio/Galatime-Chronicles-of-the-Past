import type { EntityInventoryState } from './InventoryType';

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
    /** Health carried into the next wave, or `null` for untouched full health. */
    hp: number | null;
    /** Arthur's maximum health when the run last touched it; `0` while unknown. */
    maxHp: number;
    /** Coins earned from `gold_coin` loot in this run, spent on healing. */
    coins: number;
    /** Supplies Arthur carries into the next wave, keyed by item id. */
    inventory: EntityInventoryState;
    /** Every entity recruited in this run, including Arthur. */
    roster: SurvivalRosterEntry[];
    /** The formation taken into battle; always contains Arthur. */
    team: SurvivalTeamSlot[];
    /** Packs opened in this run, used as the deterministic draw counter. */
    packPulls: number;
    /** Highest round reached in any run on this save. */
    bestRound: number;
    /** Whether a run has been started; a fresh save opens on its first camp. */
    active: boolean;
}
