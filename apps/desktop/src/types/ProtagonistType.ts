/** The four combat loadout slots, in the same order as hotkeys 1–4. */
export type ProtagonistLoadout = [string | null, string | null, string | null, string | null];

/** One element dial; `null` is the empty option that leaves the slot unused. */
export type ProtagonistElementSlot = string | null;

/** The two element slots; at least one must hold a chosen element. */
export type ProtagonistElements = [ProtagonistElementSlot, ProtagonistElementSlot];

/**
 * The player's protagonist customisation, stored on the save.
 *
 * The chosen elements are fixed once the player confirms them at the start of
 * Survival; everything else belongs to the chronicle's progression and is reset
 * with it when a Survival run ends.
 */
export interface ProtagonistData {
    /** Up to two different eligible elements; an empty slot is `null`. */
    elements: ProtagonistElements;
    /** Whether the player has already confirmed the element pair in-game. */
    elementsChosen: boolean;
    /** Every skill the protagonist knows, starting with the basic Corporis kit. */
    learnedSkillIds: string[];
    /** Skills placed in the four combat action slots. */
    loadout: ProtagonistLoadout;
    /** Element skill-tree tabs the protagonist may currently learn from. */
    unlockedTabs: string[];
    /**
     * Upgrade tier (2–5) per learned skill id; a missing key is level 1.
     * Levels derive the `[id]_II` … `[id]_V` combat skills through `skillLevels`.
     */
    skillLevels: Record<string, number>;
}
