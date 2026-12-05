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
