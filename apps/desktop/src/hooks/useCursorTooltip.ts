import { useMemo, useRef } from 'react';

/**
 * The rect shape floating-ui reads off an element. A plain object with these
 * numbers is a valid *virtual* reference, so a tooltip can anchor to something
 * that is not a DOM node — here, the pointer itself.
 */
interface ReferenceRect {
    x: number;
    y: number;
    width: number;
    height: number;
    top: number;
    left: number;
    right: number;
    bottom: number;
}

/** A pointer position in visual CSS pixels, straight off a mouse event. */
interface Point {
    clientX: number;
    clientY: number;
}

export interface CursorTooltip {
    /**
     * Pass to `useFloating` as `elements.reference`. It reports a zero-size rect
     * under the pointer while the mouse is over the anchor, and falls back to the
     * anchor's own rect before the pointer has moved (keyboard focus).
     */
    reference: { getBoundingClientRect: () => ReferenceRect };
    /** Record the pointer position from the latest mouse/pointer event. */
    track: (event: Point) => void;
    /** Forget the pointer, so the bubble returns to anchoring on the element. */
    release: () => void;
    /** Store the anchor node for the keyboard-focus fallback (replaces `refs.setReference`). */
    setAnchorElement: (node: HTMLElement | null) => void;
}

/**
 * Cursor coordinates arrive in visual pixels, but the render scale magnifies the
 * whole interface with CSS `zoom` on `<html>` (see `displayService`). Chromium keeps
 * reporting every `getBoundingClientRect()` in unzoomed layout pixels, so feeding raw
 * `clientX`/`clientY` into the placement maths would put the bubble `zoom` times off from
 * the pointer. Dividing by the live zoom puts the cursor in the same coordinate space as
 * every rect floating-ui compares against (this mirrors how `CommonTooltip` measures the
 * viewport in `getViewportRect`).
 */
function layoutZoom(): number {
    return Number.parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
}

/**
 * The render scale magnifies the interface with CSS `zoom` on `<html>` (see
 * `displayService`). Floating-ui derives its overflow boundary from the clipping
 * ancestors, whose rects are reported in visual pixels, while the floating position
 * is written in layout pixels. Comparing both directly makes `flip`/`shift` believe
 * there is `1 / zoom` less room than there is, pinning the bubble against the screen
 * edge. Measuring the viewport in layout pixels keeps every rect involved in the
 * overflow maths in the same coordinate space.
 */
export function getViewportRect(): ReferenceRect {
    const { documentElement } = document;
    const zoom = layoutZoom();
    const width = documentElement.clientWidth / zoom;
    const height = documentElement.clientHeight / zoom;

    return { x: 0, y: 0, width, height, top: 0, left: 0, right: width, bottom: height };
}

/**
 * A floating-ui reference that follows the mouse.
 *
 * `CommonTooltip` uses it so every anchored bubble trails the cursor instead of
 * sitting dead-centre over its button. Hand-rolled tooltips that set up their own
 * `useFloating` (the combat cards) get the same feel by passing this `reference`
 * through and calling `track`/`release`/`update` on the anchor's mouse handlers —
 * one shared source for the cursor-following behaviour.
 */
export function useCursorTooltip(): CursorTooltip {
    const cursor = useRef<Point | null>(null);
    const anchor = useRef<HTMLElement | null>(null);

    const reference = useMemo(() => ({
        getBoundingClientRect: (): ReferenceRect => {
            const point = cursor.current;

            if (point) {
                const zoom = layoutZoom();
                const x = point.clientX / zoom;
                const y = point.clientY / zoom;

                return { x, y, width: 0, height: 0, top: y, left: x, right: x, bottom: y };
            }

            // No pointer yet: anchor on the element so a keyboard-focused control
            // still gets its tooltip in a sensible, steady place.
            const rect = anchor.current?.getBoundingClientRect();
            if (rect) {
                return {
                    x: rect.x,
                    y: rect.y,
                    width: rect.width,
                    height: rect.height,
                    top: rect.top,
                    left: rect.left,
                    right: rect.right,
                    bottom: rect.bottom,
                };
            }

            return { x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 };
        },
    }), []);

    return {
        reference,
        track: (event) => { cursor.current = { clientX: event.clientX, clientY: event.clientY }; },
        release: () => { cursor.current = null; },
        setAnchorElement: (node) => { anchor.current = node; },
    };
}

export default useCursorTooltip;
