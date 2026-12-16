import { useEffect, useRef, useSyncExternalStore } from 'react';
import {
    acquireSecretCodeScope,
    getSecretCodeDefinition,
    handleSecretCodeKey,
    isSecretCodeEntered,
    isSecretCodeUnlocked,
    subscribeSecretCode,
    subscribeSecretCodeState,
} from '../services/secretCodeService';
import type { SecretCodeId } from '../types/SecretCodeType';

export { isSecretCodeUnlocked };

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
 * Mounts the single global secret-code listener.
 *
 * Lives at the app root so sequences can be typed on any screen. The listener
 * uses the capture phase because arrow-key focus navigation also listens in
 * capture and stops propagation for its arrows; listeners on the same target and
 * phase still run, so both features coexist.
 */
export function useSecretCodeListener(): void {
    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.repeat || isTyping(event.target)) return;

            const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
            handleSecretCodeKey(key);
        };

        window.addEventListener('keydown', handleKeyDown, true);
        return () => window.removeEventListener('keydown', handleKeyDown, true);
    }, []);
}

/**
 * Subscribes a component to one secret code.
 *
 * While mounted (and `enabled`), a code's scope is active and its handler fires
 * each time the sequence completes. Once-per-session codes return whether they
 * have already been entered this session, regardless of which screen typed them.
 */
export function useSecretCode(id: SecretCodeId, onActivate?: () => void, enabled = true): boolean {
    const callbackRef = useRef(onActivate);
    useEffect(() => {
        callbackRef.current = onActivate;
    });

    useEffect(() => {
        if (!enabled) return undefined;
        const definition = getSecretCodeDefinition(id);
        if (!definition) return undefined;

        const release = acquireSecretCodeScope(definition.scope);
        const unsubscribe = subscribeSecretCode(id, () => callbackRef.current?.());

        return () => {
            unsubscribe();
            release();
        };
    }, [enabled, id]);

    return useSyncExternalStore(subscribeSecretCodeState, () => isSecretCodeEntered(id));
}
