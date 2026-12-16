import {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useRef,
    useState,
    type ReactNode,
    type RefObject,
} from 'react';
import { playSfx } from '../controllers/audioController';
import { findControlsForInput } from '../utils/controlUtils';
import { useGame } from './GameContext';
import type {
    FocusDirection,
    FocusNavAttributes,
    FocusNavAttributesOptions,
    FocusableCallbackOptions,
    FocusableOptions,
} from '../types/FocusNavigationType';

const NONE_TARGET = '@none';
const FIRST_IN_ZONE_PREFIX = '@first:';
const LAST_IN_ZONE_PREFIX = '@last:';

type FocusableCallbacksRef = RefObject<FocusableCallbackOptions>;

interface FocusNavigationContextValue {
    focusedId: string | null;
    focus: (id: string) => boolean;
    focusFirstInZone: (zone: string) => boolean;
    blur: () => void;
    registerFocusable: (id: string, callbacks: FocusableCallbacksRef) => void;
    unregisterFocusable: (id: string) => void;
    acquireSuspend: () => () => void;
}

const NOOP_CONTEXT: FocusNavigationContextValue = {
    focusedId: null,
    focus: () => false,
    focusFirstInZone: () => false,
    blur: () => undefined,
    registerFocusable: () => undefined,
    unregisterFocusable: () => undefined,
    acquireSuspend: () => () => undefined,
};

const FocusNavigationContext = createContext<FocusNavigationContextValue>(NOOP_CONTEXT);

/** The active navigation roots on the current page. */
function getNavigationRoots(): HTMLElement[] {
    return Array.from(document.querySelectorAll<HTMLElement>('[data-focus-nav-root]'));
}

/** A focusable element is usable when it is enabled, visible and laid out. */
function isElementNavigable(element: HTMLElement): boolean {
    if (element.dataset.focusDisabled === 'true') return false;
    if (element.getAttribute('aria-disabled') === 'true') return false;
    if ((element as HTMLButtonElement).disabled === true) return false;
    if (element.closest('[aria-hidden="true"]')) return false;

    const style = window.getComputedStyle(element);
    if (style.visibility === 'hidden' || style.display === 'none') return false;

    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
}

/** Every enabled focusable element inside the active roots, in DOM order. */
function getFocusableElements(): HTMLElement[] {
    const roots = getNavigationRoots();
    if (roots.length === 0) return [];

    const found: HTMLElement[] = [];
    const seen = new Set<HTMLElement>();

    for (const root of roots) {
        root.querySelectorAll<HTMLElement>('[data-focus-id]').forEach((element) => {
            if (seen.has(element) || !isElementNavigable(element)) return;
            seen.add(element);
            found.push(element);
        });
    }

    return found;
}

/** First focusable element, preferring one explicitly marked `data-focus-initial`. */
function getInitialFocusElement(): HTMLElement | null {
    const candidates = getFocusableElements();
    if (candidates.length === 0) return null;
    return candidates.find((element) => element.dataset.focusInitial === 'true') ?? candidates[0];
}

/** `true` when at least one active root carries a focusable element. */
function hasNavigationTargets(): boolean {
    const roots = getNavigationRoots();
    return roots.some((root) => root.querySelector('[data-focus-id]') !== null);
}

function getFocusedNavigationElement(): HTMLElement | null {
    const active = document.activeElement as HTMLElement | null;
    if (!active) return null;

    const element = active.closest<HTMLElement>('[data-focus-id]');
    if (!element) return null;

    return getNavigationRoots().some((root) => root.contains(element)) ? element : null;
}

function focusElement(element: HTMLElement, sound = false): boolean {
    if (sound) playSfx('hover');
    element.focus();
    return document.activeElement === element || element.contains(document.activeElement);
}

/**
 * Resolves a neighbour reference: a plain id, `@none` (blocked), `@first:<zone>`
 * (first enabled element inside that zone), or `@last:<zone>`.
 */
function resolveFocusTarget(target: string): HTMLElement | null {
    if (!target || target === NONE_TARGET) return null;

    const candidates = getFocusableElements();

    if (target.startsWith(FIRST_IN_ZONE_PREFIX) || target.startsWith(LAST_IN_ZONE_PREFIX)) {
        const isLast = target.startsWith(LAST_IN_ZONE_PREFIX);
        const zone = target.slice((isLast ? LAST_IN_ZONE_PREFIX : FIRST_IN_ZONE_PREFIX).length);
        const zoneRoot = document.querySelector<HTMLElement>(`[data-focus-zone="${CSS.escape(zone)}"]`);
        if (!zoneRoot) return null;
        const inside = candidates.filter((element) => zoneRoot === element || zoneRoot.contains(element));
        return (isLast ? inside[inside.length - 1] : inside[0]) ?? null;
    }

    return candidates.find((element) => element.dataset.focusId === target) ?? null;
}

/** Closest enabled element in a direction, optionally scoped to one container. */
function findSpatialTarget(current: HTMLElement, direction: FocusDirection, scope: HTMLElement | null): HTMLElement | null {
    const currentRect = current.getBoundingClientRect();
    if (currentRect.width === 0 || currentRect.height === 0) return null;

    const currentX = currentRect.left + currentRect.width / 2;
    const currentY = currentRect.top + currentRect.height / 2;
    const candidates = getFocusableElements().filter((element) => !scope || scope === element || scope.contains(element));

    let best: { element: HTMLElement; score: number } | null = null;

    for (const candidate of candidates) {
        if (candidate === current || candidate.contains(current) || current.contains(candidate)) continue;

        const rect = candidate.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        const dx = x - currentX;
        const dy = y - currentY;

        let primary: number;
        let perpendicular: number;
        let overlaps: boolean;

        switch (direction) {
            case 'right':
                if (dx <= 2) continue;
                primary = dx;
                perpendicular = Math.abs(dy);
                overlaps = rect.top < currentRect.bottom && rect.bottom > currentRect.top;
                break;
            case 'left':
                if (dx >= -2) continue;
                primary = -dx;
                perpendicular = Math.abs(dy);
                overlaps = rect.top < currentRect.bottom && rect.bottom > currentRect.top;
                break;
            case 'down':
                if (dy <= 2) continue;
                primary = dy;
                perpendicular = Math.abs(dx);
                overlaps = rect.left < currentRect.right && rect.right > currentRect.left;
                break;
            case 'up':
                if (dy >= -2) continue;
                primary = -dy;
                perpendicular = Math.abs(dx);
                overlaps = rect.left < currentRect.right && rect.right > currentRect.left;
                break;
        }

        const score = primary + (overlaps ? 0 : perpendicular * 4);
        if (!best || score < best.score) best = { element: candidate, score };
    }

    return best?.element ?? null;
}

/**
 * Moves focus out of an element along one of the four directions:
 * 1. its own `data-focus-<direction>` neighbour;
 * 2. the nearest ancestor's `data-focus-target-<direction>` redirect;
 * 3. the closest element in that direction from layout.
 * Returns `true` whenever the press was consumed (even at a boundary).
 */
function moveFocusFrom(current: HTMLElement, direction: FocusDirection): boolean {
    const explicit = current.getAttribute(`data-focus-${direction}`);
    if (explicit !== null) {
        const target = resolveFocusTarget(explicit);
        if (target) focusElement(target, true);
        return true;
    }

    let ancestor = current.parentElement;
    let scope: HTMLElement | null = null;
    while (ancestor && ancestor !== document.body) {
        const redirect = ancestor.getAttribute(`data-focus-target-${direction}`);
        if (redirect !== null) {
            const target = resolveFocusTarget(redirect);
            if (target) focusElement(target, true);
            return true;
        }
        if (!scope && ancestor.hasAttribute('data-focus-spatial-scope')) scope = ancestor;
        ancestor = ancestor.parentElement;
    }

    const target = findSpatialTarget(current, direction, scope);
    if (target) {
        focusElement(target, true);
        return true;
    }

    // At a scoped container's edge, a direction can hand focus to a target outside it
    // (`data-focus-edge-<direction>`). Without one, stay inside the scope.
    if (scope) {
        let edgeOwner: HTMLElement | null = current.parentElement;
        while (edgeOwner && edgeOwner !== document.body) {
            const edgeTarget = edgeOwner.getAttribute(`data-focus-edge-${direction}`);
            if (edgeTarget !== null) {
                const resolved = resolveFocusTarget(edgeTarget);
                if (resolved) focusElement(resolved, true);
                return true;
            }
            if (edgeOwner === scope) break;
            edgeOwner = edgeOwner.parentElement;
        }
    }

    return true;
}

/**
 * Arrow-key focus navigation for the whole app. Pages opt in by marking their root with
 * `data-focus-nav-root`; only those pages have Tab suppressed and arrows intercepted, so
 * gameplay screens without nav roots keep their own key handling untouched.
 *
 * The screen opens with no focus. The first directional press focuses the first element in
 * DOM order. Moving the pointer drops keyboard focus, so the mouse never needs a focus ring.
 * Modal layers (popups) temporarily own the keys through `GameContext`.
 */
export function FocusNavigationProvider({ children }: { children: ReactNode }) {
    const { controls, isModalLayerOpen } = useGame();
    const [focusedId, setFocusedId] = useState<string | null>(null);

    const controlsRef = useRef(controls);
    const isModalLayerOpenRef = useRef(isModalLayerOpen);
    const callbacksRef = useRef(new Map<string, FocusableCallbacksRef>());
    const suspendCountRef = useRef(0);
    // The game opens with the pointer as the last input; the first arrow press still focuses
    // the first item because nothing is focused yet.
    const lastPointerRef = useRef(true);
    // Last keyboard-focused element: if a React update remounts it (a controlled switch with a
    // key), the same `data-focus-id` is refocused in the same root instead of dropping focus.
    const lastFocusedElementRef = useRef<HTMLElement | null>(null);
    const lastFocusedRootRef = useRef<HTMLElement | null>(null);
    const lastFocusedIdRef = useRef<string | null>(null);

    const applyModality = useCallback((pointer: boolean) => {
        lastPointerRef.current = pointer;
        document.documentElement.dataset.focusModality = pointer ? 'pointer' : 'keyboard';
    }, []);

    useEffect(() => {
        controlsRef.current = controls;
        isModalLayerOpenRef.current = isModalLayerOpen;
    });

    const registerFocusable = useCallback((id: string, callbacks: FocusableCallbacksRef) => {
        callbacksRef.current.set(id, callbacks);
    }, []);

    const unregisterFocusable = useCallback((id: string) => {
        callbacksRef.current.delete(id);
    }, []);

    const acquireSuspend = useCallback(() => {
        suspendCountRef.current += 1;
        return () => {
            suspendCountRef.current = Math.max(0, suspendCountRef.current - 1);
        };
    }, []);

    const focus = useCallback((id: string) => {
        const target = getFocusableElements().find((element) => element.dataset.focusId === id) ?? null;
        if (!target) return false;
        applyModality(false);
        return focusElement(target);
    }, [applyModality]);

    const focusFirstInZone = useCallback((zone: string) => {
        const zoneRoot = document.querySelector<HTMLElement>(`[data-focus-zone="${CSS.escape(zone)}"]`);
        if (!zoneRoot) return false;

        const first = getFocusableElements().find((element) => zoneRoot === element || zoneRoot.contains(element));
        if (!first) return false;

        applyModality(false);
        return focusElement(first);
    }, [applyModality]);

    const blur = useCallback(() => {
        const active = document.activeElement as HTMLElement | null;
        if (active?.closest('[data-focus-id]')) active.blur();
        setFocusedId(null);
    }, []);

    useEffect(() => {
        const restoreLastFocusedElement = (): HTMLElement | null => {
            const lastElement = lastFocusedElementRef.current;
            if (!lastElement || lastElement.isConnected) return null;

            const root = lastFocusedRootRef.current;
            const id = lastFocusedIdRef.current;
            lastFocusedElementRef.current = null;
            lastFocusedRootRef.current = null;
            lastFocusedIdRef.current = null;

            if (!id || !root || !root.isConnected || !root.hasAttribute('data-focus-nav-root')) return null;

            const replacement = getFocusableElements().find((element) => root.contains(element) && element.dataset.focusId === id) ?? null;
            if (!replacement) return null;

            replacement.focus();
            lastFocusedElementRef.current = replacement;
            lastFocusedRootRef.current = root;
            lastFocusedIdRef.current = id;
            return replacement;
        };

        applyModality(true);

        const handleKeyDown = (event: KeyboardEvent) => {
            if (suspendCountRef.current > 0) return;
            if (!hasNavigationTargets()) return;

            // Tab is retired on navigable pages: arrows own movement, and a pending key
            // rebinding is exempt because the provider is suspended while it listens.
            if (event.key === 'Tab') {
                event.preventDefault();
                event.stopPropagation();
                return;
            }

            if (isModalLayerOpenRef.current()) return;

            const triggered = findControlsForInput(event.code || event.key, 'keyboard', controlsRef.current);
            if (triggered.length === 0) return;

            const direction = triggered.find(
                (id): id is FocusDirection => id === 'up' || id === 'down' || id === 'left' || id === 'right',
            );
            const hasConfirm = triggered.includes('confirm');
            const hasDeny = triggered.includes('deny');

            if (direction) {
                const wasPointer = lastPointerRef.current;
                applyModality(false);

                let current = getFocusedNavigationElement();
                if (wasPointer && current) {
                    // A pointer click can leave incidental DOM focus behind. Drop it so the
                    // next arrow starts from the first item, as if nothing were focused.
                    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
                    current = null;
                }

                if (!current && !wasPointer) current = restoreLastFocusedElement();

                if (!current) {
                    const first = getInitialFocusElement();
                    if (!first) return;
                    focusElement(first, true);
                    event.preventDefault();
                    event.stopPropagation();
                    return;
                }

                const callbacks = callbacksRef.current.get(current.dataset.focusId ?? '')?.current;
                const consumed = callbacks?.onDirection?.(direction) === true || moveFocusFrom(current, direction);
                if (consumed) {
                    event.preventDefault();
                    event.stopPropagation();
                }
                return;
            }

            if (hasConfirm) {
                applyModality(false);
                let current = getFocusedNavigationElement();
                if (!current) current = restoreLastFocusedElement();
                if (!current) return;

                const callbacks = callbacksRef.current.get(current.dataset.focusId ?? '')?.current;
                if (!callbacks?.onConfirm) {
                    // Native button activation (Enter/Space) stays in charge.
                    return;
                }

                if (event.repeat) {
                    event.preventDefault();
                    event.stopPropagation();
                    return;
                }

                if (callbacks.onConfirm() === true) {
                    event.preventDefault();
                    event.stopPropagation();
                }
                return;
            }

            if (hasDeny) {
                applyModality(false);
                let current = getFocusedNavigationElement();
                if (!current) current = restoreLastFocusedElement();
                if (!current) return;

                const callbacks = callbacksRef.current.get(current.dataset.focusId ?? '')?.current;
                if (!callbacks?.onCancel) return;

                if (event.repeat) {
                    event.preventDefault();
                    event.stopPropagation();
                    return;
                }

                if (callbacks.onCancel() === true) {
                    event.preventDefault();
                    event.stopPropagation();
                }
            }
        };

        const handleFocusIn = (event: FocusEvent) => {
            if (lastPointerRef.current) {
                setFocusedId(null);
                return;
            }

            const target = event.target as HTMLElement | null;
            const element = target?.closest<HTMLElement>('[data-focus-id]') ?? null;
            const root = element ? getNavigationRoots().find((candidate) => candidate.contains(element)) ?? null : null;
            if (element && root) {
                setFocusedId(element.dataset.focusId ?? null);
                lastFocusedElementRef.current = element;
                lastFocusedRootRef.current = root;
                lastFocusedIdRef.current = element.dataset.focusId ?? null;
            } else {
                setFocusedId(null);
            }
        };

        const handleFocusOut = (event: FocusEvent) => {
            const related = event.relatedTarget as HTMLElement | null;
            if (related?.closest('[data-focus-id]')) return;

            window.setTimeout(() => {
                const active = document.activeElement as HTMLElement | null;
                if (!active || !active.closest('[data-focus-id]')) setFocusedId(null);
            }, 0);
        };

        const dropKeyboardFocus = () => {
            applyModality(true);

            const active = document.activeElement as HTMLElement | null;
            const element = active?.closest<HTMLElement>('[data-focus-id]') ?? null;
            if (element?.dataset.focusPointerKeep === 'true') return;

            lastFocusedElementRef.current = null;
            lastFocusedRootRef.current = null;
            lastFocusedIdRef.current = null;
            if (!element) return;

            if (active instanceof HTMLElement) active.blur();
            setFocusedId(null);
        };

        // A keyboard-selected control can be remounted by its own update (for example a
        // switch whose key includes its checked value). Put focus back on the replacement
        // carrying the same id inside the same root so the selection never drops.
        const observer = new MutationObserver(() => {
            if (lastPointerRef.current) return;
            restoreLastFocusedElement();
        });
        observer.observe(document.body, { childList: true, subtree: true });

        window.addEventListener('keydown', handleKeyDown, true);
        document.addEventListener('focusin', handleFocusIn);
        document.addEventListener('focusout', handleFocusOut);
        window.addEventListener('pointermove', dropKeyboardFocus, true);
        window.addEventListener('pointerdown', dropKeyboardFocus, true);

        return () => {
            observer.disconnect();
            delete document.documentElement.dataset.focusModality;
            window.removeEventListener('keydown', handleKeyDown, true);
            document.removeEventListener('focusin', handleFocusIn);
            document.removeEventListener('focusout', handleFocusOut);
            window.removeEventListener('pointermove', dropKeyboardFocus, true);
            window.removeEventListener('pointerdown', dropKeyboardFocus, true);
        };
    }, [applyModality]);

    const value = useMemo<FocusNavigationContextValue>(() => ({
        focusedId,
        focus,
        focusFirstInZone,
        blur,
        registerFocusable,
        unregisterFocusable,
        acquireSuspend,
    }), [focusedId, focus, focusFirstInZone, blur, registerFocusable, unregisterFocusable, acquireSuspend]);

    return (
        <FocusNavigationContext.Provider value={value}>
            {children}
        </FocusNavigationContext.Provider>
    );
}

/** Navigation context for screens that drive focus programmatically (tab → panel, etc.). */
export function useFocusNavigation() {
    return useContext(FocusNavigationContext);
}

/**
 * Registers callbacks for a custom focusable control and reports whether it is the
 * currently focused item. Pass `null` when the control has no focus id.
 */
export function useFocusable(options: FocusableOptions | null): { focused: boolean } {
    const { focusedId, registerFocusable, unregisterFocusable } = useContext(FocusNavigationContext);
    const latestRef = useRef<FocusableCallbackOptions>(options ?? {});
    const id = options?.id ?? '';

    useEffect(() => {
        latestRef.current = options ?? {};
    });

    useEffect(() => {
        if (!id) return;
        registerFocusable(id, latestRef);
        return () => unregisterFocusable(id);
    }, [id, registerFocusable, unregisterFocusable]);

    return { focused: id ? focusedId === id : false };
}

/** Suspends arrow/Tab interception while a control captures raw keys (key rebinding). */
export function useSuspendFocusNavigation(active: boolean) {
    const { acquireSuspend } = useFocusNavigation();

    useEffect(() => {
        if (!active) return;
        return acquireSuspend();
    }, [active, acquireSuspend]);
}

function encodeNeighbor(value: string | null): string {
    return value === null ? NONE_TARGET : value;
}

/** Builds the `data-focus-*` attributes and `tabIndex` for a navigable element. */
export function focusNavAttributes({ id, neighbors, disabled = false, pointerKeep = false }: FocusNavAttributesOptions): FocusNavAttributes {
    const attributes: FocusNavAttributes = {
        'data-focus-id': id,
        tabIndex: -1,
    };

    if (neighbors?.up !== undefined) attributes['data-focus-up'] = encodeNeighbor(neighbors.up);
    if (neighbors?.down !== undefined) attributes['data-focus-down'] = encodeNeighbor(neighbors.down);
    if (neighbors?.left !== undefined) attributes['data-focus-left'] = encodeNeighbor(neighbors.left);
    if (neighbors?.right !== undefined) attributes['data-focus-right'] = encodeNeighbor(neighbors.right);
    if (disabled) attributes['data-focus-disabled'] = 'true';
    if (pointerKeep) attributes['data-focus-pointer-keep'] = 'true';

    return attributes;
}
