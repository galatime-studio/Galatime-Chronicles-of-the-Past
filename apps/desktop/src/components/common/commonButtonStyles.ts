/**
 * Class assembly for `CommonButton`.
 *
 * The visual rules no longer live here as utility strings: they live in
 * `styles/globals.css` inside `@layer components` under the `common-button*`
 * class names. Because Tailwind emits the components layer BEFORE the utilities
 * layer, any utility the call site passes in `className` wins deterministically —
 * no `!` (important suffix) needed anywhere. This module stays a pure function so
 * the content-type logic (text | icon+text | icon-only) is testable without a DOM.
 */

export type ButtonVariant = 'primary' | 'danger' | 'success' | 'outline' | 'ghost' | 'warning';
export type ButtonSize = 'sm' | 'md' | 'lg';

/** Where the icon is rendered relative to the label. */
export type ButtonIconPosition = 'left' | 'right';

/**
 * Variants drawn as framed chips rather than filled blocks: they start as an
 * outline over a dark fill, trace the dialogue bracket corners on hover/focus and
 * fill solid on press. `CommonButton` only mounts the corner frame for these.
 */
export const BUTTON_FRAMED_VARIANTS: readonly ButtonVariant[] = ['ghost', 'outline'];

/**
 * Whole hover/focus/active override that turns a framed `ghost` button into a
 * destructive (red) action while keeping its rest look. Every property the
 * variant's hover/focus/active steps touch — border, fill and ink — is replaced
 * together, so the lavender states never half-apply (see `specs/ui-primitives.md`).
 * Used by the pause Exit entry, Load Save's Remove and the combat bag's Drop.
 */
export const DESTRUCTIVE_GHOST_HOVER_CLASS =
    'hover:border-galatime-errorHover hover:bg-galatime-error/15 hover:text-galatime-errorHover focus-visible:border-galatime-errorHover focus-visible:bg-galatime-error/15 focus-visible:text-galatime-errorHover active:border-galatime-error active:bg-galatime-error active:text-white';

interface ResolveButtonClassesProps {
    variant: ButtonVariant;
    size: ButtonSize;
    /** Extra classes from the call site; always last. They are plain utilities, so they override the layered look. */
    className?: string;
    icon?: unknown;
    children?: unknown;
    /** A framed variant held in its solid (selected/aimed) state instead of only on press. */
    selected?: boolean;
    /**
     * The bound key is physically down (see `hooks/useControlHeld`): the button paints the
     * same look its `:active` paints for the pointer, for exactly as long as the key is
     * held — the solid block for framed variants, the dimmed block for filled ones.
     */
    pressed?: boolean;
    /** A key cap is drawn on an edge of the button (the combat card language). */
    hotkey?: boolean;
    /** Which edge carries the cap. Default `right` — the left cap rides just ahead of the label. */
    hotkeySide?: 'left' | 'right';
}

/**
 * Burst colour per variant: the lighter tone of the button's own fill, so the squares
 * stay readable on top of it. `outline`/`ghost` sit on a dark fill at rest and fill
 * lavender on press, so they use the primary tone — the choice that reads on both the
 * dark chip and the lavender block.
 */
export const PARTICLE_COLORS: Record<ButtonVariant, string> = {
    primary: '#EAE9F2',
    danger: '#E8556B',
    success: '#4FBF9F',
    warning: '#FFE580',
    outline: '#6D72CA',
    ghost: '#6D72CA',
};

/**
 * Assemble the full class list for one button.
 *
 * Content type is inferred from the props: an `icon` without `children` renders an
 * icon-only button — the CSS `common-button-label` and `common-button-*` size classes
 * are then omitted, so it stays a bare centred square sized by its own icon and the
 * call site's classes. Variant colours and every state class still apply.
 */
export function resolveButtonClasses({ variant, size, className = '', icon, children, selected, pressed, hotkey, hotkeySide = 'right' }: ResolveButtonClassesProps): string {
    // An icon with no label is a different control shape: a bare centred square whose
    // size comes from the icon itself plus whatever the call site supplies.
    const isIconOnly = Boolean(icon) && !children;

    const parts = [
        'common-button',
        // Label styling (uppercase, tracking, gap, border) and size padding only make
        // sense around a label.
        isIconOnly ? '' : 'common-button-label',
        `common-button-${variant}`,
        isIconOnly ? '' : `common-button-${size}`,
        // The key cap's state rules are scoped under .common-button-hotkey; which edge
        // carries it decides the layout — a right cap stretches the button and pushes
        // the cap to the far side, a left cap stays a packed chip.
        hotkey ? 'common-button-hotkey' : '',
        hotkey ? (hotkeySide === 'left' ? 'common-button-hotkey-left' : 'common-button-hotkey-right') : '',
        // Held-open selection state, only meaningful for the framed variants.
        selected ? 'common-button-selected' : '',
        // A bound key is physically down: the pointer's active block, held open.
        pressed ? 'common-button-pressed' : '',
        className,
    ];

    return parts.filter(Boolean).join(' ');
}
