import React, { useEffect, useLayoutEffect, useRef, useCallback, useState } from 'react';
import { motion, AnimatePresence } from "framer-motion";

import { Loading } from '../../assets/GalatimeIcon';
import { usePrefersReducedMotion } from '../../hooks/usePrefersReducedMotion';

export type PopupMode = 'normal' | 'danger' | 'warning' | 'success';

/** Screen corner the card slides in from. */
export type PopupPosition = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

/** Animation applied to the icon slot. `'music'` gives a snappy, stepped bounce. */
export type PopupIconAnimation = 'none' | 'music';

export interface CommonPopupCardProps {
    isOpen: boolean;
    message: string;
    /** Optional label rendered above the message, in the mode's accent tone. */
    title?: string;
    /** Extra classes for the title line, e.g. `text-2xs` for a quieter caption. */
    titleClassName?: string;
    /** Optional secondary line rendered below the message. */
    subtitle?: string;
    mode?: PopupMode;
    autoCloseTime?: number;
    onClose?: () => void;
    onClick?: () => void;
    showLoading?: boolean;
    /** Replaces the loading spinner with a custom glyph, e.g. a music note. */
    icon?: React.ReactNode;
    /** Animation style for the icon slot. Default: `'none'`. */
    iconAnimation?: PopupIconAnimation;
    /** Corner the card lives in. Default: `bottom-right`. */
    position?: PopupPosition;
    /** Extra classes for the card surface. */
    className?: string;
    /**
     * Extra classes for the message line. Defaults to `truncate` (single-line ellipsis),
     * which suits short labels like track names; pass `whitespace-normal` for longer copy.
     * With `messageMarquee` the default is empty, because the marquee handles the overflow.
     */
    messageClassName?: string;
    /**
     * Scroll the message sideways in a loop when it is wider than the card instead of
     * truncating it, so the whole label stays readable inside a fixed-width card.
     * Defaults to `false`; `messageClassName` defaults to no truncation when enabled.
     */
    messageMarquee?: boolean;
}

/** Placement classes per corner, so a card can live anywhere without touching the layout. */
const POSITION_CLASSES: Record<PopupPosition, string> = {
    'top-left': 'top-4 left-4',
    'top-right': 'top-4 right-4',
    'bottom-left': 'bottom-4 left-4',
    'bottom-right': 'bottom-4 right-4',
};

/**
 * Horizontal distance, in px, the card travels while entering and leaving. The animation is
 * deliberately one-dimensional: the card slides sideways from its own edge of the screen and
 * never drifts vertically, so `top-*` and `bottom-*` only decide where it rests.
 */
const SLIDE_DISTANCE = 48;

/** Signed offset per corner: negative slides in from the left, positive from the right. */
const POSITION_OFFSETS: Record<PopupPosition, number> = {
    'top-left': -SLIDE_DISTANCE,
    'bottom-left': -SLIDE_DISTANCE,
    'top-right': SLIDE_DISTANCE,
    'bottom-right': SLIDE_DISTANCE,
};

/** Surface, outline, accent and stripe tones of each mode. */
const MODE_STYLES: Record<PopupMode, { surface: string; accent: string; stripe: string; text: string }> = {
    normal: { surface: 'bg-galatime-dark/95 outline-galatime-primary/60', accent: 'text-galatime-accent', stripe: 'bg-galatime-primary', text: 'text-white' },
    danger: { surface: 'bg-galatime-error/95 outline-galatime-errorHover', accent: 'text-white', stripe: 'bg-galatime-errorHover', text: 'text-white' },
    warning: { surface: 'bg-galatime-warning/95 outline-galatime-warningHover', accent: 'text-galatime-dark', stripe: 'bg-galatime-warningHover', text: 'text-galatime-dark' },
    success: { surface: 'bg-galatime-success/95 outline-galatime-successHover', accent: 'text-white', stripe: 'bg-galatime-successHover', text: 'text-white' },
};

/** Fallback note used when `iconAnimation="music"` but no custom icon was passed. */
const MusicNoteIcon: React.FC<{ className?: string }> = ({ className = 'h-5 w-5' }) => (
    <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="square"
        strokeLinejoin="miter"
        className={className}
        aria-hidden="true"
    >
        <path d="M9 18V5l12-2v13" />
        <circle cx="6" cy="18" r="3" fill="currentColor" stroke="none" />
        <circle cx="18" cy="16" r="3" fill="currentColor" stroke="none" />
    </svg>
);

/** Custom property the marquee keyframes read to know how far left to travel. */
type PopupMarqueeStyle = React.CSSProperties & {
    '--popup-marquee-distance'?: string;
};

/**
 * A single-line label inside a fixed-width card.
 *
 * A label that fits simply sits still. A label wider than the card scrolls leftwards
 * in a loop so the whole text can be read: the overflow distance and a matching
 * duration are measured here, while the keyframes (`.common-popup-marquee-text` in
 * globals.css) carry the motion. Asking the system for less motion keeps the full
 * label instead, wrapped onto as many lines as it needs.
 */
const PopupMarqueeText: React.FC<{ text: string; className: string }> = ({ text, className }) => {
    const reducedMotion = usePrefersReducedMotion();
    const viewportRef = useRef<HTMLSpanElement | null>(null);
    const [scroll, setScroll] = useState<{ distance: number; duration: number } | null>(null);

    useLayoutEffect(() => {
        const viewport = viewportRef.current;

        if (!viewport || reducedMotion) {
            return undefined;
        }

        const measure = () => {
            const distance = viewport.scrollWidth - viewport.clientWidth;

            // Roughly 60px/s, with the duration clamped so the pass fits the card's
            // lifetime even for very long titles. Sub-pixel noise is not an overflow.
            setScroll(distance > 1
                ? { distance, duration: Math.max(2.5, Math.min(5, distance / 60 + 2)) }
                : null);
        };

        measure();

        const resizeObserver = new ResizeObserver(measure);
        resizeObserver.observe(viewport);

        // The pixel font may finish loading after the first measurement, changing
        // the text width without resizing the fixed-width viewport.
        let cancelled = false;
        document.fonts?.ready.then(() => {
            if (!cancelled) measure();
        });

        return () => {
            cancelled = true;
            resizeObserver.disconnect();
        };
    }, [text, reducedMotion]);

    if (reducedMotion) {
        return <span className={`${className} block whitespace-normal`}>{text}</span>;
    }

    const style: PopupMarqueeStyle | undefined = scroll
        ? {
            '--popup-marquee-distance': `${scroll.distance}px`,
            animationDuration: `${scroll.duration}s`,
        }
        : undefined;

    return (
        <span ref={viewportRef} className="block overflow-hidden whitespace-nowrap">
            <span
                className={`${className} inline-block whitespace-nowrap ${scroll ? 'common-popup-marquee-text' : ''}`}
                style={style}
            >
                {text}
            </span>
        </span>
    );
};

const CommonPopupCard: React.FC<CommonPopupCardProps> = ({
    isOpen,
    message,
    title,
    titleClassName = '',
    subtitle,
    mode = 'normal',
    autoCloseTime = 8000,
    onClose,
    onClick,
    showLoading = true,
    icon,
    iconAnimation = 'none',
    position = 'bottom-right',
    className = '',
    messageMarquee = false,
    messageClassName = messageMarquee ? '' : 'truncate',
}) => {
    const timerRef = useRef<NodeJS.Timeout | null>(null);

    const handleClose = useCallback(() => {
        if (timerRef.current) {
            clearTimeout(timerRef.current);
            timerRef.current = null;
        }
        onClose?.();
    }, [onClose]);

    const handleClick = useCallback(() => {
        onClick?.();          // fire separate click handler first
        handleClose();        // then close
    }, [onClick, handleClose]);

    useEffect(() => {
        if (isOpen && autoCloseTime > 0) {
            timerRef.current = setTimeout(handleClose, autoCloseTime);
        }
        return () => {
            if (timerRef.current) {
                clearTimeout(timerRef.current);
            }
        };
    }, [isOpen, autoCloseTime, handleClose]);

    const styles = MODE_STYLES[mode];
    const offsetX = POSITION_OFFSETS[position];

    /**
     * Icon slot content.
     * `'music'` overrides the loading spinner with a CSS keyframe bounce
     * (`.common-popup-icon-music` in globals.css): poses snap instead of tweening,
     * and the loop is a stylesheet animation so it runs regardless of the motion
     * runtime â€” a framer-motion loop declared on mount never started reliably
     * across builds (see issue #37).
     */
    const iconContent = iconAnimation === 'music' ? (
        <span className="block common-popup-icon-music">
            {icon ?? <MusicNoteIcon />}
        </span>
    ) : (
        icon ?? (showLoading ? <Loading imageClassName="h-5" /> : null)
    );

    const showIconSlot = iconAnimation === 'music' ? true : Boolean(icon || showLoading);

    return (
        <AnimatePresence>
            {isOpen && (
                <motion.div
                    initial={{ opacity: 0, x: offsetX, scale: 0.95 }}
                    animate={{ opacity: 1, x: 0, scale: 1 }}
                    exit={{ opacity: 0, x: offsetX, scale: 0.95 }}
                    transition={{ type: 'spring', stiffness: 400, damping: 25 }}
                    role="status"
                    aria-live="polite"
                    className={`fixed z-50 flex max-w-xs cursor-pointer select-none items-stretch overflow-hidden text-left shadow-lg outline-game backdrop-blur-sm pointer-events-auto
            ${POSITION_CLASSES[position]}
            ${styles.surface}
            ${className}
          `}
                    onClick={handleClick}
                >
                    {/* Accent stripe â€” a coloured spine that reads like a player widget. */}
                    <span aria-hidden="true" className={`w-1 shrink-0 ${styles.stripe}`} />

                    <div className="flex min-w-0 items-center gap-3 px-3 py-2">
                        {showIconSlot && (
                            <span className={`flex shrink-0 items-center justify-center ${styles.accent}`}>
                                {iconContent}
                            </span>
                        )}

                        <div className="flex min-w-0 flex-col">
                            {title && (
                                <span className={`common-popup-title ${styles.accent} ${titleClassName}`}>{title}</span>
                            )}
                            {messageMarquee ? (
                                <PopupMarqueeText
                                    key={message}
                                    text={message}
                                    className={`${messageClassName} text-base ${styles.text}`}
                                />
                            ) : (
                                <span className={`${messageClassName} text-base ${styles.text}`}>{message}</span>
                            )}
                            {subtitle && <span className="text-xs text-galatime-inkMuted">{subtitle}</span>}
                        </div>
                    </div>
                </motion.div>
            )}
        </AnimatePresence>
    );
};

export default CommonPopupCard;