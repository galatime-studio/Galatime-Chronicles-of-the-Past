/** A hidden key sequence's lifetime: always listening, or only inside a named screen/feature. */
export type SecretCodeScope = 'global' | 'combat';

/** Every secret code the game knows about. */
export type SecretCodeId = 'playground' | 'combatRestore';

export interface SecretCodeDefinition {
    id: SecretCodeId;
    /**
     * Keys that spell the code, already in listener form: single letters lowercase,
     * named keys (`ArrowUp`, `ArrowDown`, …) as `KeyboardEvent.key` reports them.
     */
    sequence: readonly string[];
    scope: SecretCodeScope;
    /** When true, completing the code once keeps it unlocked for this app session. */
    oncePerSession?: boolean;
}
