import React, { cloneElement, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { autoUpdate, flip, offset, shift, useFloating } from '@floating-ui/react';
import CommonTooltipCard from './CommonTooltipCard';
import { useCursorTooltip, getViewportRect } from '@/hooks/useCursorTooltip';
import type { TooltipVariant } from './commonTooltipStyles';

/** Props the anchor element must accept so the tooltip can hook into it. */
type CommonTooltipAnchorProps = React.HTMLAttributes<HTMLElement> & React.RefAttributes<HTMLElement>;

/**
 * All four sides are allowed. As the bubble trails the pointer (not the whole anchor), a
 * left/right placement sits beside the cursor rather than covering the hovered element, so
 * the historic "vertical only" limit no longer applies. The default opens at the cursor's
 * top-right (`right-start`); if that side is crowded against the viewport it mirrors across
 * to the opposite side, keeping the caller's alignment suffix.
 */
export type TooltipPlacement =
    | 'top'
    | 'top-start'
    | 'top-end'
    | 'bottom'
    | 'bottom-start'
    | 'bottom-end'
    | 'left'
    | 'left-start'
    | 'left-end'
    | 'right'
    | 'right-start'
    | 'right-end';

interface CommonTooltipProps {
    /** Text (or node) rendered inside the floating bubble. When empty, the anchor is rendered untouched. */
    content?: React.ReactNode;
    /** Single element the tooltip is anchored to; it reacts to hover and focus. */
    children: React.ReactElement<CommonTooltipAnchorProps>;
    /**
     * Side of the pointer to open on. Defaults to `right-start` — the bubble sits to the
     * cursor's right, top-aligned — and mirrors to `left-start` when that side has no room.
     * The bubble trails the cursor (anchored to the element only on keyboard focus).
     */
    placement?: TooltipPlacement;
    /** Gap in pixels between the anchor and the bubble. Defaults to `10`. */
    gap?: number;
    /** Extra classes for the bubble (background, border, padding, ...). */
    tooltipClassName?: string;
    /** Extra classes for the text wrapper in the default `text` variant. */
    textClassName?: string;
    /**
     * Maximum width utility class for the bubble. Defaults to `max-w-xs` in the
     * `text` variant and to no cap in the free-form `panel` variant.
     */
    maxWidthClassName?: string;
    /**
     * Visual density. `text` (default) keeps the settings-description bubble;
     * `panel` removes the forced text wrapper and compact typography so the
     * content can lay itself out freely.
     */
    variant?: TooltipVariant;
    /** Keep the anchor rendered but never open the tooltip. */
    disabled?: boolean;
}

/** Refs can arrive as callbacks or objects; the anchor must still forward every one of them. */
function assignRef<T>(ref: React.Ref<T> | undefined, value: T | null) {
    if (!ref) return;
    if (typeof ref === 'function') ref(value);
    else (ref as React.RefObject<T | null>).current = value;
}

/** Distance kept between the bubble and the viewport edges. */
const VIEWPORT_PADDING = 8;

/** The side a bubble mirrors to when its preferred side has no room. */
const OPPOSITE_SIDE = {
    top: 'bottom',
    bottom: 'top',
    left: 'right',
    right: 'left',
} as const;

/**
 * Tooltip rendered in a portal on `document.body`.
 *
 * Because the bubble lives outside the component tree, it is never clipped by
 * scroll containers (`overflow-*`) or by narrow parents (e.g. a switch icon),
 * and it always floats above the rest of the interface.
 *
 * The bubble follows the pointer: it is placed against the cursor while it moves
 * over the anchor (`useCursorTooltip`), and falls back to anchoring on the element
 * itself for keyboard focus, where there is no pointer to track.
 *
 * The floating-ui setup (and the viewport measurement it needs) only mounts while
 * the bubble is open. A page can carry hundreds of anchors — the weakness matrix
 * alone has hundreds of cells — and measuring the viewport or creating a floating
 * controller for every closed anchor would freeze the interface on mount.
 *
 * The surface palette (background, border, text colour and shadow) comes from
 * `CommonTooltipCard`; this component only supplies placement and the compact
 * text layout. Every tooltip therefore looks the same by default.
 */
const CommonTooltip: React.FC<CommonTooltipProps> = ({
    content,
    children,
    placement = 'right-start',
    gap = 10,
    tooltipClassName = '',
    textClassName = '',
    maxWidthClassName,
    variant = 'text',
    disabled = false,
}) => {
    const [isOpen, setIsOpen] = useState(false);
    const tooltipId = useId();

    // The bubble trails the pointer instead of sitting centred over the anchor; a
    // keyboard-focused control (no pointer) falls back to anchoring on its element.
    const { reference, track, release, setAnchorElement } = useCursorTooltip();
    const updateRef = useRef<(() => void) | null>(null);

    const resolvedMaxWidthClassName = maxWidthClassName ?? (variant === 'text' ? 'max-w-xs' : '');

    const hasContent = content !== undefined && content !== null && content !== '';
    const canOpen = hasContent && !disabled;

    // Without content the anchor is rendered exactly as it was passed in.
    if (!canOpen) return children;

    const anchorProps = children.props;
    const describedBy = [anchorProps['aria-describedby'], isOpen ? tooltipId : undefined]
        .filter(Boolean)
        .join(' ');

    const anchor = cloneElement(children, {
        ref: (node: HTMLElement | null) => {
            assignRef(anchorProps.ref, node);
            setAnchorElement(node);
        },
        'aria-describedby': describedBy || undefined,
        onMouseEnter: (event: React.MouseEvent<HTMLElement>) => {
            anchorProps.onMouseEnter?.(event);
            track(event);
            setIsOpen(true);
        },
        // Trail the cursor while it moves inside the anchor. `update` re-runs the
        // placement against the (moved) virtual reference; guarded so a closed
        // bubble never recomputes.
        onMouseMove: (event: React.MouseEvent<HTMLElement>) => {
            anchorProps.onMouseMove?.(event);
            track(event);
            updateRef.current?.();
        },
        onMouseLeave: (event: React.MouseEvent<HTMLElement>) => {
            anchorProps.onMouseLeave?.(event);
            release();
            setIsOpen(false);
        },
        // Keyboard focus has no pointer: release keeps the bubble anchored to the
        // element rect instead of jumping to a stale cursor position.
        onFocus: (event: React.FocusEvent<HTMLElement>) => {
            anchorProps.onFocus?.(event);
            release();
            setIsOpen(true);
        },
        onBlur: (event: React.FocusEvent<HTMLElement>) => {
            anchorProps.onBlur?.(event);
            release();
            setIsOpen(false);
        },
    });

    return (
        <>
            {anchor}

            {isOpen && createPortal(
                <CommonTooltipBubble
                    id={tooltipId}
                    content={content}
                    reference={reference}
                    updateRef={updateRef}
                    placement={placement}
                    gap={gap}
                    variant={variant}
                    maxWidthClassName={resolvedMaxWidthClassName}
                    tooltipClassName={tooltipClassName}
                    textClassName={textClassName}
                />,
                document.body
            )}
        </>
    );
};

interface CommonTooltipBubbleProps {
    id: string;
    content: React.ReactNode;
    reference: ReturnType<typeof useCursorTooltip>['reference'];
    updateRef: { current: (() => void) | null };
    placement: TooltipPlacement;
    gap: number;
    variant: TooltipVariant;
    maxWidthClassName: string;
    tooltipClassName: string;
    textClassName: string;
}

/**
 * The open floating bubble: owns the floating-ui controller and the viewport
 * measurement, so closed tooltips never pay for either.
 */
const CommonTooltipBubble: React.FC<CommonTooltipBubbleProps> = ({
    id,
    content,
    reference,
    updateRef,
    placement,
    gap,
    variant,
    maxWidthClassName,
    tooltipClassName,
    textClassName,
}) => {
    /** Boundary kept for the overflow maths, in the same pixels as the element rects. */
    const viewportRect = getViewportRect();

    // The bubble flips only to the opposite side, keeping the caller's alignment suffix
    // (e.g. `right-start` mirrors to `left-start`, `top-end` to `bottom-end`).
    const side = placement.replace(/-(start|end)$/, '') as 'top' | 'bottom' | 'left' | 'right';
    const fallbackPlacement = `${OPPOSITE_SIDE[side]}${placement.slice(side.length)}` as TooltipPlacement;

    const { refs, floatingStyles, update } = useFloating({
        open: true,
        placement,
        whileElementsMounted: autoUpdate,
        middleware: [
            offset(gap),
            flip({
                padding: VIEWPORT_PADDING,
                rootBoundary: viewportRect,
                // Only ever mirror to the opposite side (never rotate around to the perpendicular
                // sides), so a crowded right edge flips the bubble to the cursor's left.
                fallbackPlacements: [fallbackPlacement],
                flipAlignment: false,
            }),
            // `shift` names the axes from the placement side: for `right`/`left` its `mainAxis`
            // is the VERTICAL one. The defaults (`mainAxis: true`, `crossAxis: false`) are
            // therefore exactly what is needed: slide the bubble up/down back inside the
            // viewport, and never clamp it horizontally (pushing it sideways would lay it over
            // the pointer; the left/right fit is already decided by the flip above).
            shift({ padding: VIEWPORT_PADDING, rootBoundary: viewportRect }),
        ],
    });

    useLayoutEffect(() => {
        refs.setReference(reference);
    }, [reference, refs]);

    useLayoutEffect(() => {
        updateRef.current = update;
        return () => {
            if (updateRef.current === update) updateRef.current = null;
        };
    }, [update, updateRef]);

    return (
        <CommonTooltipCard
            ref={refs.setFloating}
            id={id}
            role="tooltip"
            style={floatingStyles}
            variant={variant}
            maxWidthClassName={maxWidthClassName}
            className={`z-9999 ${tooltipClassName}`}
        >
            {variant === 'text'
                ? <div className={textClassName}>{content}</div>
                : content}
        </CommonTooltipCard>
    );
};

export default CommonTooltip;
