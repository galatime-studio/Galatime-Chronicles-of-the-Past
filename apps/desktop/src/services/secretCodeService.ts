/**
 * Secret-code engine.
 *
 * Tracks the partial progress of every active code, the once-per-session
 * unlocks and the current scope owners. The actual DOM key listener lives in
 * `hooks/useSecretCode.ts` so this module stays independent from React and can
 * be driven directly by tests.
 */

import { SECRET_CODES } from '../constants/SecretCodeConstants';
import type { SecretCodeDefinition, SecretCodeId, SecretCodeScope } from '../types/SecretCodeType';

const enteredCodes = new Set<SecretCodeId>();
const progressByCode = new Map<SecretCodeId, number>();
const activeScopes = new Map<SecretCodeScope, number>();
const handlersByCode = new Map<SecretCodeId, Set<() => void>>();
const stateListeners = new Set<() => void>();

function notifyState(): void {
    for (const listener of [...stateListeners]) listener();
}

function isCodeActive(definition: SecretCodeDefinition): boolean {
    if (definition.scope === 'global') return true;
    return (activeScopes.get(definition.scope) ?? 0) > 0;
}

/** Looks up one authored code by id. */
export function getSecretCodeDefinition(id: SecretCodeId): SecretCodeDefinition | undefined {
    return SECRET_CODES.find((code) => code.id === id);
}

/** Whether a once-per-session (or otherwise already entered) code has been completed. */
export function isSecretCodeEntered(id: SecretCodeId): boolean {
    return enteredCodes.has(id);
}

/** True once the Test Playground code has been typed in this session. */
export function isSecretCodeUnlocked(): boolean {
    return enteredCodes.has('playground');
}

/** Subscribes to unlock-state changes for `useSyncExternalStore`. */
export function subscribeSecretCodeState(listener: () => void): () => void {
    stateListeners.add(listener);
    return () => {
        stateListeners.delete(listener);
    };
}

/**
 * Marks a feature scope as live while the returned cleanup has not run.
 * Scoped codes only respond while their scope has at least one owner.
 */
export function acquireSecretCodeScope(scope: SecretCodeScope): () => void {
    if (scope === 'global') return () => {};

    activeScopes.set(scope, (activeScopes.get(scope) ?? 0) + 1);
    let released = false;

    return () => {
        if (released) return;
        released = true;

        const remaining = (activeScopes.get(scope) ?? 0) - 1;
        if (remaining > 0) {
            activeScopes.set(scope, remaining);
            return;
        }

        activeScopes.delete(scope);
        for (const definition of SECRET_CODES) {
            if (definition.scope === scope) progressByCode.delete(definition.id);
        }
    };
}

/** Registers a callback fired every time the code completes. */
export function subscribeSecretCode(id: SecretCodeId, handler: () => void): () => void {
    let handlers = handlersByCode.get(id);
    if (!handlers) {
        handlers = new Set();
        handlersByCode.set(id, handlers);
    }
    handlers.add(handler);

    return () => {
        handlers?.delete(handler);
        if (handlers && handlers.size === 0) handlersByCode.delete(id);
    };
}

/**
 * Feeds one normalized key into every active code.
 *
 * Codes track progress independently, so overlapping sequences do not steal
 * keys from one another. A wrong key ends that code's attempt unless it is the
 * sequence's first key, in which case the attempt restarts from step one.
 */
export function handleSecretCodeKey(key: string): void {
    const completed: SecretCodeDefinition[] = [];

    for (const definition of SECRET_CODES) {
        if (!isCodeActive(definition)) continue;
        if (definition.oncePerSession && enteredCodes.has(definition.id)) continue;

        const current = progressByCode.get(definition.id) ?? 0;
        if (key === definition.sequence[current]) {
            const next = current + 1;
            if (next === definition.sequence.length) {
                progressByCode.delete(definition.id);
                completed.push(definition);
            } else {
                progressByCode.set(definition.id, next);
            }
            continue;
        }

        if (key === definition.sequence[0]) {
            progressByCode.set(definition.id, 1);
        } else {
            progressByCode.delete(definition.id);
        }
    }

    for (const definition of completed) {
        if (definition.oncePerSession) {
            enteredCodes.add(definition.id);
            notifyState();
        }

        const handlers = handlersByCode.get(definition.id);
        if (!handlers) continue;
        for (const handler of [...handlers]) handler();
    }
}
