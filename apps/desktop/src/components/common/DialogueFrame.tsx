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
 * once a pointer or keyboard lands on it (the options, the combat cards). Every
 * tooltip draws it too, through the shared `CommonTooltipCard` shell. Utilities
 * passed through `className` win over `.dialogue-frame`, so a smaller panel can
 * pull the frame closer to its edge.
 */

/** The bracket length. `sm` is for options and tooltips, which are only a couple of rows tall. */
export type DialogueFrameCornerSize = 'md' | 'sm';

const CORNER_SIZE_CLASS: Record<DialogueFrameCornerSize, string> = {
    md: 'h-7 w-7',
    sm: 'h-2 w-2',
};

/**
 * The single line weight of the frame. The global `--game-border-width` token —
 * surfaced through the `-game` utilities — is the source of truth, so the hairline
 * and the corner brackets are always drawn with the same stroke.
 */
const FRAME_LINE_CLASS = 'outline-game';

/**
 * Corner bracket sides. Each bracket draws only its two outer edges, at the same
 * `--game-border-width` line weight as the hairline.
 */
const CORNER_SIDE_CLASS = {
    topLeft: 'border-l-game border-t-game',
    topRight: 'border-r-game border-t-game',
    bottomLeft: 'border-b-game border-l-game',
    bottomRight: 'border-b-game border-r-game',
} as const;

/**
 * How far the line sits from the edge.
 *
 * `panel` is the dialogue box's own margin. `compact` halves it, so a surface a
 * fraction of the panel's height keeps the same proportion of empty edge
 * instead of looking like a frame lost in a mostly empty chip. `edge` removes
 * the inset entirely, so the frame is drawn straight over the surface's own
 * outline — combat's attack cards and the tooltip shell sit their brackets on
 * the border.
 */
export type DialogueFrameInset = 'panel' | 'compact' | 'edge';

export interface DialogueFrameProps {
    /** Position and visibility of the frame. */
    className?: string;
    cornerSize?: DialogueFrameCornerSize;
    inset?: DialogueFrameInset;
}

export function DialogueFrame({
    className = '',
    cornerSize = 'md',
    inset = 'panel',
}: DialogueFrameProps) {
    const corner = `absolute ${CORNER_SIZE_CLASS[cornerSize]} border-galatime-ink`;
    const frame =
        inset === 'edge'
            ? 'dialogue-frame dialogue-frame-edge'
            : inset === 'compact'
              ? 'dialogue-frame dialogue-frame-compact'
              : 'dialogue-frame';

    return (
        <span
            aria-hidden="true"
            className={`${frame} pointer-events-none absolute ${FRAME_LINE_CLASS} outline-galatime-inkMuted ${className}`}
        >
            <span className={`${corner} left-0 top-0 ${CORNER_SIDE_CLASS.topLeft}`} />
            <span className={`${corner} right-0 top-0 ${CORNER_SIDE_CLASS.topRight}`} />
            <span className={`${corner} bottom-0 left-0 ${CORNER_SIDE_CLASS.bottomLeft}`} />
            <span className={`${corner} bottom-0 right-0 ${CORNER_SIDE_CLASS.bottomRight}`} />
        </span>
    );
}

export default DialogueFrame;
