import type { HTMLAttributes, ReactNode } from 'react';

export interface CommonKeycapProps extends HTMLAttributes<HTMLElement> {
    /** The key as it should read on the cap: `Space`, `A`, `1`. */
    children: ReactNode;
    /**
     * Extra utilities placed after the defaults.
     *
     * The base cap is the dialogue's advance key — lavender fill, dark glyph,
     * `rounded-lg`, the shared frame width. A caller that needs a smaller cap in
     * a tight corner overrides size, spacing and colours here; utilities win over
     * `.common-keycap`.
     */
    className?: string;
}

/**
 * The key a press belongs to, drawn as a cap.
 *
 * Every surface that teaches a binding uses this one shape, so learning the
 * dialogue's advance key teaches the combat hotkeys too. It is a `<kbd>`
 * because it is a keyboard input, and it never handles events: a cap is a label,
 * not a button. Callers that already announce the press pass `aria-hidden` so
 * the cap is not read twice.
 */
export function CommonKeycap({ children, className = '', ...rest }: CommonKeycapProps) {
    return (
        <kbd {...rest} className={`common-keycap ${className}`}>
            {/* The cap's own line box is the glyph's, so a centred cap stays
                centred whatever the caller sets the font size to. */}
            <span className="leading-none">{children}</span>
        </kbd>
    );
}

export default CommonKeycap;
