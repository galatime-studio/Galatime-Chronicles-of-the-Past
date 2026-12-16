import { useEffect, useRef, useState } from 'react';

/** The hidden sequence, as the keyboard spells it. Letters are compared case-insensitively. */
const SEQUENCE = [
    'ArrowUp',
    'ArrowUp',
    'ArrowDown',
    'ArrowDown',
    'ArrowLeft',
    'ArrowRight',
    'ArrowLeft',
    'ArrowRight',
    'b',
    'a',
] as const;

/**
 * Whether the code has already been entered in this app session. Kept at module level so the
 * unlock survives `TitleMenu` re-mounts (returning from Settings or the playground) and lasts
 * until the game is closed.
 */
let unlockedForSession = false;

/** True once the code has been typed in this session. */
export function isSecretCodeUnlocked(): boolean {
    return unlockedForSession;
}

/** True when the keystroke is going into a field rather than the game. */
function isTyping(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;

    return (
        target.isContentEditable ||
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT'
    );
}

/**
 * Listens for the hidden key sequence and reports whether it has been entered.
 *
 * The listener only watches while `enabled` and the code is still locked, and `onUnlock`
 * fires once, on the press that completes the sequence — the caller plays the sound there.
 * A key that breaks the sequence can still start it again, so typing ↑↑↑↑↓↓←→←→BA works.
 */
export function useSecretCode(onUnlock?: () => void, enabled = true): boolean {
    const [unlocked, setUnlocked] = useState(isSecretCodeUnlocked);

    // Read through a ref so an inline callback never re-subscribes and resets the progress.
    const onUnlockRef = useRef(onUnlock);
    useEffect(() => {
        onUnlockRef.current = onUnlock;
    });

    useEffect(() => {
        if (!enabled || unlocked) return;

        let progress = 0;

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.repeat || isTyping(event.target)) return;

            const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;

            if (key === SEQUENCE[progress]) {
                progress += 1;

                if (progress === SEQUENCE.length) {
                    progress = 0;
                    unlockedForSession = true;
                    setUnlocked(true);
                    onUnlockRef.current?.();
                }
                return;
            }

            // The sequence broke; this key may still be its first step.
            progress = key === SEQUENCE[0] ? 1 : 0;
        };

        // Capture phase: arrow-key focus navigation listens on `window` in capture too and
        // stops propagation for its arrows, which would hide them from a bubble listener.
        // Listeners on the same target and phase still run, so both features coexist.
        window.addEventListener('keydown', handleKeyDown, true);
        return () => window.removeEventListener('keydown', handleKeyDown, true);
    }, [enabled, unlocked]);

    return unlocked;
}
