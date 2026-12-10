/**
 * Types for the Settings "Live preview" dialogue pool, authored in
 * `data/settings/preview_dialogues.yaml`.
 */

/** One beat of a dialogue: the lines spoken together, in order. */
export interface PreviewSegment {
    /**
     * Which of the character's expressions the sprite wears while this beat
     * plays. Resolved by the portrait service, which falls back to the resting
     * sprite when the emotion was never drawn.
     */
    emotion: string;
    lines: string[];
}

/** A short conversation piece owned by one character. */
export interface PreviewDialogue {
    id: string;
    segments: PreviewSegment[];
}

/** A character from the preview pool and the dialogues it may speak. */
export interface PreviewCharacter {
    id: string;
    /** Display name shown on the bubble's name plate. */
    name: string;
    dialogues: PreviewDialogue[];
}

/** What the Settings screen shows when it opens: one character, one of its dialogues. */
export interface SettingsPreviewSelection {
    character: PreviewCharacter;
    dialogue: PreviewDialogue;
}

/**
 * A character's comment after a settings change, authored under that character.
 *
 * Reactions are per speaker, so every character has its own lines for the same
 * action; a change never swaps whoever the column drew when Settings opened.
 * `actions` names the settings actions it answers; an empty list is that
 * character's catch-all, used when no entry names the action that happened.
 */
export interface PreviewReaction {
    characterId: string;
    actions: string[];
    /**
     * Only answers while the value the change landed on is strictly below this
     * percentage (for example `below: 30` on a volume change). Entries without
     * `below`/`above` answer at any value.
     */
    below?: number;
    /** Only answers while the changed value is strictly above this percentage. */
    above?: number;
    dialogue: PreviewDialogue;
}
