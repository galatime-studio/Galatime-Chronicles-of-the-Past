/** The four combat loadout slots, in the same order as hotkeys 1–4. */
export type ProtagonistLoadout = [string | null, string | null, string | null, string | null];

/**
 * The player's protagonist customisation, stored on the save.
 *
 * The chosen elements are fixed once the player confirms them at the start of
 * Survival; everything else belongs to the chronicle's progression and is reset
 * with it when a Survival run ends.
 */
export interface ProtagonistData {
    /** Two different eligible elements; the default pair is only a placeholder until chosen. */
    elements: [string, string];
    /** Whether the player has already confirmed the element pair in-game. */
    elementsChosen: boolean;
    /** Every skill the protagonist knows, starting with the basic Corporis kit. */
    learnedSkillIds: string[];
    /** Skills placed in the four combat action slots. */
    loadout: ProtagonistLoadout;
    /** Element skill-tree tabs the protagonist may currently learn from. */
    unlockedTabs: string[];
}
