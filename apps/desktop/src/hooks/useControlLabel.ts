/**
 * The keycap label of a control's first bound input.
 *
 * Mirrors how the game speaks about its bindings: a connected controller names its
 * own face button (what the player is holding), otherwise the keyboard binding is
 * spelled out with `formatControlKey`. Returns `null` when the control is unbound,
 * so a caller can hide the cap instead of printing an empty one.
 */

import { useMemo } from 'react';
import type { ControlId } from '../constants/ControlConstants';
import { useGame } from '../context/GameContext';
import { formatControlKey } from '../utils/controlUtils';
import { getGamepadButtonLabel } from '../utils/gamepadUtils';

export interface ControlLabelOptions {
    /**
     * Ignore the controller and spell the keyboard binding, for surfaces no pad can
     * reach (the combat HUD and the bag keep no gamepad binding on purpose).
     */
    keyboardOnly?: boolean;
}

/**
 * `formatControlKey`/`getGamepadButtonLabel` of the control, resolved from the live
 * registry — never a physical key. Components ask for the `ControlId` here so a
 * rebind in Settings is reflected on every cap at once.
 */
export function useControlLabel(id: ControlId | null | undefined, options: ControlLabelOptions = {}): string | null {
    const { controls, gamepad } = useGame();
    const { keyboardOnly = false } = options;

    return useMemo(() => {
        if (!id) return null;

        const binding = controls[id];

        if (!keyboardOnly && gamepad) {
            const padButton = binding?.gamepad?.[0];
            if (padButton) return getGamepadButtonLabel(padButton, gamepad.family);
        }

        const keyboardCode = binding?.keyboard?.[0];
        return keyboardCode ? formatControlKey(keyboardCode) : null;
    }, [id, controls, gamepad, keyboardOnly]);
}
