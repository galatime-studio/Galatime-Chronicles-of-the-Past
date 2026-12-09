import type { HTMLAttributes } from 'react';
import { DialogueFrame } from '../../common/DialogueFrame';

/**
 * A panel that stands in for the dialogue box.
 *
 * It carries the box's own skin — the near-black top-to-bottom wash and the
 * inset hairline frame with its heavier corner brackets — but is sized by its
 * content, because a prompt or a result is not a line of prose and must not be
 * pinned to the box's fixed height.
 *
 * The player-input prompt and the loading, error and result panels wear it, so
 * swapping the box for one of them never changes the surface's look. The padding
 * mirrors the box's name plate (`px-10 pt-5`) and clears the floor with its
 * `pb-6`, keeping the frame's margin visible on every side.
 */

export interface DialoguePanelProps extends HTMLAttributes<HTMLDivElement> {}

export function DialoguePanel({ children, className = '', ...rest }: DialoguePanelProps) {
    return (
        <div
            {...rest}
            className={`dialogue-panel relative flex w-full flex-col overflow-hidden px-10 pt-5 pb-6 ${className}`}
        >
            <DialogueFrame />
            {children}
        </div>
    );
}

export default DialoguePanel;
