/**
 * The dialogue frame: a hairline inset from a panel's edge, with heavier corner
 * brackets traced from its own corners.
 *
 * The inset is the point of the drawing — it leaves the panel's wash visible as
 * a margin between the line and the edge. The distance is `--dialogue-frame-inset`,
 * which the key badge also uses so it straddles the frame's line rather than the
 * panel's edge.
 *
 * It owns no surface of its own: the panel behind it supplies the background, and
 * the caller decides whether the frame is always drawn (the dialogue box) or only
 * once a pointer or keyboard lands on it (the options). Utilities passed through
 * `className` win over `.dialogue-frame`, so a smaller panel can pull the frame
 * closer to its edge.
 */

/** The bracket length. `sm` is for options, which are only a couple of rows tall. */
export type DialogueFrameCornerSize = 'md' | 'sm';

const CORNER_SIZE_CLASS: Record<DialogueFrameCornerSize, string> = {
    md: 'h-7 w-7',
    sm: 'h-2 w-2',
};

/**
 * How far the line sits from the edge.
 *
 * `panel` is the dialogue box's own margin. `compact` halves it, so a surface a
 * fraction of the panel's height keeps the same proportion of empty edge
 * instead of looking like a frame lost in a mostly empty chip. `edge` removes
 * the inset entirely, so the frame is drawn straight over the surface's own
 * outline — combat's attack cards sit their brackets on the card's border.
 */
export type DialogueFrameInset = 'panel' | 'compact' | 'edge';

/** Line and bracket colour. `gold` marks an aimed state (combat's selected cards). */
export type DialogueFrameTone = 'default' | 'gold';

const TONE_CLASS: Record<DialogueFrameTone, { frame: string; corner: string }> = {
    default: { frame: 'outline-white/60', corner: 'border-white/80' },
    gold: { frame: 'outline-galatime-gold/60', corner: 'border-galatime-gold' },
};

export interface DialogueFrameProps {
    /** Position and visibility of the frame. */
    className?: string;
    cornerSize?: DialogueFrameCornerSize;
    inset?: DialogueFrameInset;
    /** Line and bracket colour; `gold` marks an aimed state. */
    tone?: DialogueFrameTone;
}

export function DialogueFrame({
    className = '',
    cornerSize = 'md',
    inset = 'panel',
    tone = 'default',
}: DialogueFrameProps) {
    const toneClass = TONE_CLASS[tone];
    const corner = `absolute ${CORNER_SIZE_CLASS[cornerSize]} ${toneClass.corner}`;
    const frame =
        inset === 'edge'
            ? 'dialogue-frame dialogue-frame-edge'
            : inset === 'compact'
              ? 'dialogue-frame dialogue-frame-compact'
              : 'dialogue-frame';

    return (
        <span
            aria-hidden="true"
            className={`${frame} pointer-events-none absolute outline-1 ${toneClass.frame} ${className}`}
        >
            <span className={`${corner} left-0 top-0 border-l-game border-t-game`} />
            <span className={`${corner} right-0 top-0 border-r-game border-t-game`} />
            <span className={`${corner} bottom-0 left-0 border-b-game border-l-game`} />
            <span className={`${corner} bottom-0 right-0 border-b-game border-r-game`} />
        </span>
    );
}

export default DialogueFrame;
