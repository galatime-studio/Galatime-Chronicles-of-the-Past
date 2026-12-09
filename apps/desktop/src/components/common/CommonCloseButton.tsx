import { BackButton } from './BackButton';

interface CommonCloseButtonProps {
    /** Accessible name of the dismissal, e.g. "Close". */
    label: string;
    /** Called when the control is pressed. */
    onClick: () => void;
    /** Extra placement classes; they win over the square's own utilities. */
    className?: string;
    /** Take the keyboard focus when the sheet opens. */
    autoFocus?: boolean;
}

/**
 * The dismissal control of a popup: `BackButton` wearing the close glyph instead of the
 * chevron, so closing a sheet and leaving a screen read as one square. Its `deny` binding
 * stays muted by the modal layer, which keeps Escape answering the open popup.
 */
export function CommonCloseButton({ label, onClick, className = '', autoFocus = false }: CommonCloseButtonProps) {
    return (
        <BackButton
            icon="close"
            label={label}
            onClick={onClick}
            className={className}
            autoFocus={autoFocus}
        />
    );
}
