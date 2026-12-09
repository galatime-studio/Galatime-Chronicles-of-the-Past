import { ChevronLeft } from '../../assets/GalatimeIcon';
import CommonButton from './CommonButton';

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
 * The dismissal control of a popup: the same chevron square as `BackButton`, so closing a
 * sheet and leaving a screen read as one gesture. Unlike `BackButton` it carries no `deny`
 * binding — a close answers its own overlay, not the screen-exit key.
 */
export function CommonCloseButton({ label, onClick, className = '', autoFocus = false }: CommonCloseButtonProps) {
    return (
        <CommonButton
            variant="ghost"
            autoFocus={autoFocus}
            icon={<ChevronLeft />}
            aria-label={label}
            onPress={onClick}
            className={`h-8 w-8 shrink-0 p-0 ${className}`}
        />
    );
}
