/**
 * Arrow-key focus navigation contracts.
 *
 * Every navigable page marks its root with `data-focus-nav-root` and gives each focusable
 * element a unique `data-focus-id` (via `focusNavAttributes` or a common control's `focusId`).
 * Neighbours can be declared explicitly — Godot style — through `neighbors`, otherwise the
 * provider resolves the closest element in that direction from layout. A container can give
 * every descendant a default direction target with `data-focus-target-<direction>`, and
 * `@first:<zone>` resolves to the first enabled element inside a `data-focus-zone="<zone>"`.
 */

export type FocusDirection = 'up' | 'down' | 'left' | 'right';

/** Explicit focus neighbours for an element. `null` blocks movement in that direction. */
export interface FocusNeighborMap {
    up?: string | null;
    down?: string | null;
    left?: string | null;
    right?: string | null;
}

/** Callbacks a focusable control can expose to the navigation provider. */
export interface FocusableCallbackOptions {
    /**
     * Intercepts a directional press while focused. Return `true` to consume it (for
     * example while editing a slider or moving through an open dropdown's options).
     */
    onDirection?: (direction: FocusDirection) => boolean | void;
    /** Intercepts the bound confirm control. Return `true` to consume it. */
    onConfirm?: () => boolean | void;
    /** Intercepts the bound deny control. Return `true` to consume it. */
    onCancel?: () => boolean | void;
}

/** Options passed to `useFocusable` by a custom control. */
export interface FocusableOptions extends FocusableCallbackOptions {
    id: string;
}

/** Options for the plain attribute helper used by buttons and other DOM elements. */
export interface FocusNavAttributesOptions {
    id: string;
    neighbors?: FocusNeighborMap;
    disabled?: boolean;
    /** Mark the active option as owner of the pointer so hover does not blur it. */
    pointerKeep?: boolean;
}

/** `data-focus-*` attributes plus `tabIndex` for a navigable element. */
export interface FocusNavAttributes {
    'data-focus-id': string;
    tabIndex: number;
    'data-focus-up'?: string;
    'data-focus-down'?: string;
    'data-focus-left'?: string;
    'data-focus-right'?: string;
    'data-focus-disabled'?: string;
    'data-focus-pointer-keep'?: string;
}
