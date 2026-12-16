import { ChevronLeft, CloseIcon } from '../../assets/GalatimeIcon';
import { useControlListener } from '../../context/GameContext';
import { focusNavAttributes } from '../../context/FocusNavigationContext';
import type { FocusNeighborMap } from '../../types/FocusNavigationType';
import CommonButton from './CommonButton';

/** Which glyph the square wears. */
export type BackButtonIcon = 'back' | 'close';

interface BackButtonProps {
  /** Accessible name of the control. */
  label: string;
  /** Called when the square is pressed. */
  onClick: () => void;
  /** The way back (default) or the dismissal. */
  icon?: BackButtonIcon;
  /** Extra classes for the call site; they win over the square's own utilities. */
  className?: string;
  /** Take the keyboard focus when the sheet it dismisses opens. */
  autoFocus?: boolean;
  /** Optional arrow-key navigation id and neighbour overrides. */
  focusId?: string;
  focusNeighbors?: FocusNeighborMap;
}

/**
 * The square that leaves a screen, or closes a sheet: the same control with two glyphs, so
 * going back and dismissing read as one gesture.
 *
 * `deny` is the chronicle's universal "leave this surface", exactly like clicking the
 * square. It is muted while a popup is open, so the popup cancels itself instead of the
 * same press also stepping out of the screen that opened it.
 */
export function BackButton({
  label,
  onClick,
  icon = 'back',
  className = '',
  autoFocus = false,
  focusId,
  focusNeighbors,
}: BackButtonProps) {
  useControlListener({ deny: onClick }, { mutedByModal: true });

  return (
    <CommonButton
      variant="ghost"
      size="sm"
      autoFocus={autoFocus}
      icon={icon === 'close' ? <CloseIcon /> : <ChevronLeft />}
      onPress={onClick}
      aria-label={label}
      {...(focusId ? focusNavAttributes({ id: focusId, neighbors: focusNeighbors }) : {})}
      className={`h-8 w-8 shrink-0 p-0 ${className}`}
    />
  );
}
