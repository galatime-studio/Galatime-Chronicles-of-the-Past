/**
 * Physical key-hold tracking for press feedback.
 *
 * A button that prints a key (`CommonButton`'s `hotkey`, the combat cards) shows the
 * pointer's pressed look while the mouse button is down, but a keyboard press fires
 * through `useControlListener` and leaves no trace on the surface. These hooks listen
 * to the raw keydown/keyup of the bound keys so a held key can paint its button
 * pressed for exactly as long as it is physically down.
 *
 * Matching mirrors the control registry itself (`event.code || event.key`), so a
 * rebound control still answers its own key.
 */

import { useEffect, useMemo, useState } from 'react';
import type { ControlId } from '../constants/ControlConstants';
import { useControls } from '../context/GameContext';

/**
 * True while any of the given keyboard codes is currently held down.
 *
 * The subscription keys off the codes' content rather than the array identity, so a
 * literal passed at the call site does not resubscribe on every render. Auto-repeat
 * keydowns are ignored (the key is already down), and losing the window mid-hold
 * clears the state, since the keyup is never seen.
 */
export function useKeyHeld(codes: readonly string[]): boolean {
    const [held, setHeld] = useState(false);
    const signature = codes.join('\n');

    useEffect(() => {
        const list = signature.length === 0 ? [] : signature.split('\n');
        if (list.length === 0) {
            setHeld(false);
            return undefined;
        }

        const matches = (event: KeyboardEvent) => list.includes(event.code || event.key);

        const handleKeyDown = (event: KeyboardEvent) => {
            if (!event.repeat && matches(event)) setHeld(true);
        };
        const handleKeyUp = (event: KeyboardEvent) => {
            if (matches(event)) setHeld(false);
        };
        // A keydown followed by a focus loss never delivers its keyup.
        const reset = () => setHeld(false);

        window.addEventListener('keydown', handleKeyDown);
        window.addEventListener('keyup', handleKeyUp);
        window.addEventListener('blur', reset);
        return () => {
            window.removeEventListener('keydown', handleKeyDown);
            window.removeEventListener('keyup', handleKeyUp);
            window.removeEventListener('blur', reset);
            setHeld(false);
        };
    }, [signature]);

    return held;
}

/**
 * True while the first keyboard key bound to a control is physically down.
 *
 * Combat's hotkeyed surfaces are keyboard-only (their controls carry no gamepad
 * binding), so only the keyboard side of the registry is tracked here.
 */
export function useControlHeld(controlId: ControlId | null | undefined): boolean {
    const { controls } = useControls();
    const codes = useMemo(
        () => (controlId ? controls[controlId]?.keyboard ?? [] : []),
        [controlId, controls],
    );
    return useKeyHeld(codes);
}
