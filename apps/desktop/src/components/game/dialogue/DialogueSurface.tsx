import type { ReactNode, Ref } from 'react';

/**
 * The dialogue surface's shell: a stage above, a bar below.
 *
 * It exists so the conversation view and every miniature of it — the settings
 * live preview — draw the same frame. The paddings, the clip and the stacking
 * order are decided here once; a caller only fills the two slots.
 *
 * The stage is its own stacking context (`isolate z-0`), so the layers the cast
 * gives its characters stay inside it and can never outrank the bar. The clip
 * sits on an inner frame rather than on the stage, so the artwork is cut off at
 * the stage's edges while anything that floats over it — the choices, which grow
 * upwards from the box and may be taller than the stage — is not.
 *
 * The bar's right inset is wider than its left so the advance key badge, which
 * straddles the panel's right edge and hangs half of its width past it, stays
 * inside the bar instead of being cut off by the surface's clip.
 */

export interface DialogueSurfaceProps {
    /** Drawn inside the stage's clip: the background, the cast, artwork. */
    stageContent?: ReactNode;
    /** Floats over the stage without being clipped, e.g. the choice list. */
    stageOverlay?: ReactNode;
    /** The bar's content: the box, or the panel standing in for it. */
    children: ReactNode;
    /** Attached to the stage box, for callers that measure it. */
    stageRef?: Ref<HTMLDivElement>;
    className?: string;
    stageClassName?: string;
}

export function DialogueSurface({
    stageContent,
    stageOverlay,
    children,
    stageRef,
    className = '',
    stageClassName = '',
}: DialogueSurfaceProps) {
    return (
        <div className={`relative flex flex-col overflow-hidden bg-galatime-background ${className}`}>
            <div ref={stageRef} className={`relative isolate z-0 min-h-0 flex-1 ${stageClassName}`}>
                <div className="absolute inset-0 overflow-hidden">
                    {stageContent}
                </div>

                {stageOverlay}
            </div>

            <div className="relative z-10 flex shrink-0 flex-col items-end pl-4 pr-8 pb-4">
                {children}
            </div>
        </div>
    );
}

export default DialogueSurface;
