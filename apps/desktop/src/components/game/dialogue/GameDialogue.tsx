import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import type { DialogueDelivery, DialogueSegment } from '../../../types/DialogueType';
import {
    DIALOGUE_AUTO_ADVANCE_HOLD_MS,
    DIALOGUE_DEFAULT_MAX_ROWS,
    DIALOGUE_DEFAULT_TEXT_SPEED,
} from '../../../constants/DialogueConstants';
import { sliceSegmentsByRange } from '../../../services/dialogueTextService';
import { useDialoguePagination } from '../../../hooks/useDialoguePagination';
import { useDialogueTyping } from '../../../hooks/useDialogueTyping';
import { CommonKeycap } from '../../common/CommonKeycap';
import { DialogueFrame } from '../../common/DialogueFrame';
import { DialogueTextRenderer } from './DialogueTextRenderer';

/**
 * The dialogue box: a name plate, a text area indented under it, and the advance
 * badge straddling the frame's right edge.
 *
 * It owns the two things that depend on its own geometry â€” how a line is split
 * into pages, and how fast a page types out â€” because both are measured against
 * the box it actually draws. Everything above it (which node is showing, what a
 * click means, where the sprites stand) belongs to `DialogueView`.
 *
 * It therefore does not read the controls: the advance key means different things
 * at different moments â€” finish the page, turn the page, confirm a choice â€” and
 * only the view knows which of them applies.
 */

/**
 * Gutter of the spoken line.
 *
 * The line is indented past the name plate, which is what puts the speaker's
 * name to the left of everything they say. The hidden measuring mirror reuses the
 * same classes: a different gutter would paginate the line against a width the
 * box does not actually hold.
 */
const TEXT_GUTTER_CLASS = 'pl-20 pr-16';

export interface GameDialogueHandle {
    /** Reveals the rest of the current page. Returns false when nothing was typing. */
    skipTyping: () => boolean;
}

export interface GameDialogueProps {
    /** Resolved through the character registry, never read from the dialogue file. */
    speakerName: string;
    /** The current node's text, as the backend resolved it. */
    segments: DialogueSegment[];
    /**
     * How the whole line is delivered â€” the node's voice, not any one
     * segment's.
     *
     * Both copies of the text take it: the measuring mirror has to see the
     * same look as the visible one, or the pages it measures would not be the
     * pages the box draws.
     */
    delivery?: DialogueDelivery;
    textSpeed?: number;
    /**
     * Pins the rows a page may hold. Omitted, the box fits as many rows of the
     * current line height as its own height allows.
     */
    maxRows?: number;
    /** Hides the advance key while the player is choosing an option instead. */
    showIndicator?: boolean;
    /**
     * The key the player presses to move on, as it should read on the cap.
     *
     * Resolved by the view, which is the only place that knows the controls: a
     * connected gamepad names its own face button, otherwise the keyboard binding
     * does. Without it the cap has nothing to say and is not drawn.
     */
    advanceKeyLabel?: string | null;
    /**
     * Turns the pages and advances the line on its own once a page has finished
     * appearing, instead of waiting for the player.
     *
     * The line still types out at its normal pace; only the wait afterwards is
     * removed. The player may still click or press to finish a page early, so an
     * anxious reader is never trapped by the timer.
     */
    autoAdvance?: boolean;
    /** Ignores clicks while a step is in flight. */
    disabled?: boolean;
    /** Replaces the typewriter with an instant reveal. */
    reduceMotion?: boolean;
    className?: string;
    textClassName?: string;
    nameClassName?: string;
    boxClassName?: string;
    /**
     * Replaces the prose gutter classes. The screen-wide padding suits the
     * full-width box; narrow columns (the settings live preview) need less.
     */
    gutterClassName?: string;
    /** A clickable phrase inside the line was followed. */
    onInteraction?: (interactionId: string) => void;
    /** The player advanced past the last page of the line. */
    onAdvance?: () => void;
    /** Reports typing state so the view can route the advance control. */
    onTypingChange?: (isTyping: boolean) => void;
}

export const GameDialogue = forwardRef<GameDialogueHandle, GameDialogueProps>(function GameDialogue({
    speakerName,
    segments,
    delivery = 'spoken',
    textSpeed = DIALOGUE_DEFAULT_TEXT_SPEED,
    maxRows,
    showIndicator = true,
    advanceKeyLabel = null,
    autoAdvance = false,
    disabled = false,
    reduceMotion = false,
    className = '',
    textClassName = '',
    nameClassName = '',
    boxClassName = '',
    gutterClassName,
    onInteraction,
    onAdvance,
    onTypingChange,
}, ref) {
    // The hidden mirror the paginator measures. It renders the whole line, so it
    // is the only element that knows where every word of it lands.
    const measureRef = useRef<HTMLDivElement>(null);

    // Narrow columns override the prose gutter; the full-width box keeps the
    // default. Both copies below must take the same classes, or the mirror would
    // measure a different look than the box draws.
    const gutter = gutterClassName ?? TEXT_GUTTER_CLASS;

    // The area the line may fill. Measured rather than derived from the box height:
    // the plate, the gutters and the type size all move together with the window.
    const proseRef = useRef<HTMLDivElement>(null);

    /**
     * How many rows the panel can actually show.
     *
     * The box has a fixed height, so a fixed row cap would either waste most of a
     * large panel or split a line it could have shown whole. This is the number of
     * whole line boxes that fit the measured prose area. The view never pins it;
     * the prop stays for callers that need a page of an exact size.
     */
    const [fittedRows, setFittedRows] = useState<number | null>(null);
    const rows = maxRows ?? fittedRows ?? DIALOGUE_DEFAULT_MAX_ROWS;

    useLayoutEffect(() => {
        if (maxRows !== undefined) {
            return undefined;
        }

        const area = proseRef.current;
        const mirror = measureRef.current;

        if (!area || !mirror) {
            return undefined;
        }

        const fit = () => {
            const lineHeight = Number.parseFloat(window.getComputedStyle(mirror).lineHeight);

            if (!Number.isFinite(lineHeight) || lineHeight <= 0) {
                return;
            }

            // `getBoundingClientRect` is border-box, so the area's own padding has to
            // come off before it is divided into rows.
            const styles = window.getComputedStyle(area);
            const available = area.getBoundingClientRect().height
                - Number.parseFloat(styles.paddingTop || '0')
                - Number.parseFloat(styles.paddingBottom || '0');

            const next = Math.max(1, Math.floor(available / lineHeight));

            setFittedRows((previous) => (previous === next ? previous : next));
        };

        fit();

        // The area is sized by the panel, so a window or render-scale change is the
        // only thing that can move this number.
        const observer = new ResizeObserver(fit);
        observer.observe(area);

        return () => observer.disconnect();
    }, [maxRows]);

    const pages = useDialoguePagination(segments, { maxRows: rows, mirrorRef: measureRef });

    const [pageIndex, setPageIndex] = useState(0);

    // A new node always starts on its first page, even when the previous line
    // happened to end on the same page number.
    useEffect(() => {
        setPageIndex(0);
    }, [segments]);

    // Repagination can leave the box on a page that no longer exists â€” a wider
    // window fits the same line in fewer pages â€” so the index is clamped rather
    // than trusted.
    const currentPageIndex = Math.min(pageIndex, Math.max(0, pages.length - 1));
    const currentPage = pages[currentPageIndex] ?? [];

    const { revealedCount, isTyping, skip } = useDialogueTyping(currentPage, {
        textSpeed,
        instant: reduceMotion,
    });

    // The view needs this to decide what the advance key means right now: finish
    // the page, turn it, or confirm a choice. `segments` is in the deps because a
    // new line must always re-report, even when the value itself did not change:
    // a line with no text, or a choice node right after another, would otherwise
    // leave the surface holding the previous node's state.
    useEffect(() => {
        onTypingChange?.(isTyping);
    }, [isTyping, segments, onTypingChange]);

    const revealed = sliceSegmentsByRange(currentPage, 0, revealedCount);
    const isLastPage = currentPageIndex >= pages.length - 1;

    // The self-driving part of `handleActivate`. Deliberately duplicated instead
    // of calling it, so the timer does not restart every time a memoised handler
    // gets a new identity: the hold is keyed on the page, not on the render.
    useEffect(() => {
        if (!autoAdvance || disabled || isTyping) {
            return undefined;
        }

        const timer = window.setTimeout(() => {
            if (!isLastPage) {
                setPageIndex(currentPageIndex + 1);
                return;
            }

            onAdvance?.();
        }, DIALOGUE_AUTO_ADVANCE_HOLD_MS);

        return () => window.clearTimeout(timer);
    }, [autoAdvance, disabled, isTyping, isLastPage, currentPageIndex, onAdvance]);

    const handleActivate = useCallback(() => {
        if (disabled) {
            return;
        }

        if (isTyping) {
            skip();
            return;
        }

        if (!isLastPage) {
            setPageIndex(currentPageIndex + 1);
            return;
        }

        onAdvance?.();
    }, [disabled, isTyping, skip, isLastPage, currentPageIndex, onAdvance]);

    // Exposed so the view can collapse the typewriter into the same press that
    // would otherwise do nothing: a key held down must not skip a whole line.
    useImperativeHandle(ref, () => ({
        skipTyping: () => {
            if (!isTyping) {
                return false;
            }

            skip();
            return true;
        },
    }), [isTyping, skip]);

    /**
     * Whether the advance key is drawn.
     *
     * A self-advancing line has nothing to press for, and a choice node is answered
     * by the options list instead. It stays mounted through the reveal — only its
     * fill changes — so finishing a page never moves the key.
     */
    const isKeyBadgeVisible = showIndicator && !autoAdvance && Boolean(advanceKeyLabel);

    /*
      `cursor-default` on purpose: the box is one large click target, but a pointer
      over the prose promises a link that is not there. Only the things that really
      are pressable — the phrases inside the line, and the options in
      `DialogueChoiceList` — take the pointer cursor.
    */
    return (
        <div
            onClick={handleActivate}
            className={`relative w-full cursor-default select-none ${className}`}
        >
            {/*
              The panel is the wash; the frame is drawn inside it, so the line keeps a
              margin from the edge. `.dialogue-box` pins the height, so no page, beat
              or empty plate can resize the panel.
            */}
            <div
                className={`dialogue-box relative flex w-full flex-col overflow-hidden ${boxClassName}`}
            >
                <DialogueFrame />

                {/*
                  The name plate sits at the top-left, further left than the line below
                  it — the indent belongs to the prose, not to the box. It is larger
                  than the line and leaves no rule behind: the eye separates who is
                  talking from what they say by size alone.
                */}
                <div className="w-full px-10 pt-5">
                    <span className={`text-3xl text-white ${nameClassName}`}>
                        {/* The plate keeps its line box while the box is empty, so a
                            held beat cannot shrink the box and resize the cast. */}
                        {speakerName || '\u00A0'}
                    </span>
                </div>

                {/*
                  The line starts right under the plate: the gap between them is a short
                  breath, not a blank row. The gutter belongs to the line, not to the
                  box: a glyph that leans past its own advance width — or the italic of
                  a styled segment — starts flush against the text's left edge, so a
                  gutter taken from this wrapper would put the clip edge exactly on top
                  of the first character of every line. The clip stays here instead,
                  where the padding gives the ink room to lean.
                */}
                <div
                    ref={proseRef}
                    className="flex min-h-0 w-full flex-1 flex-col overflow-hidden pt-3 pb-6"
                >
                    <div
                        aria-live="polite"
                        className={`${gutter} font-custom text-sm text-galatime-ink whitespace-pre-wrap ${textClassName}`}
                        // The type size and the row height come from the same two variables,
                        // so a full page always fills its area exactly instead of floating in
                        // the top of one taller than the text it holds.
                        style={{
                            fontSize: 'var(--dialogue-text-size)',
                            height: `calc(${Math.max(1, rows)} * var(--dialogue-line-height))`,
                            lineHeight: 'var(--dialogue-line-height)',
                        }}
                    >
                        <DialogueTextRenderer
                            segments={revealed}
                            delivery={delivery}
                            interactiveEnabled={!isTyping && !disabled}
                            onInteraction={onInteraction}
                            reduceMotion={reduceMotion}
                        />
                        {isTyping && (
                            <span className="ml-0.5 inline-block h-[1em] w-0.5 animate-pulse bg-white align-middle" />
                        )}
                    </div>
                </div>
            </div>

            {/*
              The advance key straddles the frame's right edge — its offset is the
              same `--dialogue-frame-inset` the frame uses — so half of it hangs
              outside. It lives on the wrapper rather than inside the frame because
              the panel clips its own children; it is decoration, never a click
              target.

              It names the key to press, so it can never go stale the way a fixed
              glyph would. Its two states say whether that press does anything yet:
              sunk into the panel's darkest stop while the line is still arriving,
              filled with the accent once the page is complete. Only the colours
              change, never the size, so the key does not shift as the line finishes.
            */}
            {isKeyBadgeVisible && (
                <CommonKeycap
                    aria-hidden="true"
                    className={`pointer-events-none absolute right-[var(--dialogue-frame-inset)] top-1/2 translate-x-1/2 -translate-y-1/2 transition-colors duration-300 ${
                        isTyping
                            ? 'bg-[var(--dialogue-panel-to)] border-galatime-accent/60 text-galatime-accent/70'
                            : ''
                    }`}
                >
                    {advanceKeyLabel}
                </CommonKeycap>
            )}

            <div
                aria-hidden="true"
                className="pointer-events-none absolute top-[-9999px] left-0 w-full opacity-0"
            >
                {/*
                  The same gutter, font and row height as the visible copy. The
                  paginator measures this element, so anything that differs here
                  breaks the line into pages the box cannot actually hold.
                */}
                <div
                    ref={measureRef}
                    className={`${gutter} font-custom text-sm text-white whitespace-pre-wrap ${textClassName}`}
                    // The same type size and row height as the visible copy, read from the
                    // same variables. The paginator measures this element, so anything that
                    // differs here breaks the line into pages the box cannot hold.
                    style={{
                        fontSize: 'var(--dialogue-text-size)',
                        lineHeight: 'var(--dialogue-line-height)',
                    }}
                >
                    <DialogueTextRenderer
                        segments={segments}
                        delivery={delivery}
                        measureTokens
                        // Disabled so the hidden copy holds no focusable elements.
                        interactiveEnabled={false}
                        reduceMotion
                    />
                </div>
            </div>
        </div>
    );
});

export default GameDialogue;