/**
 * Keyboard shortcuts for the battle HUD.
 *
 * The HUD draws four skill cards and a row of movements; every one of them answers to a
 * `ControlId` declared in `ControlConstants`, so the key printed on a card is the key the
 * player rebound in Settings. This module is the single mapping between a control and the
 * card it fires, shared by the encounter (which dispatches the press) and the battle view
 * (which labels the cards).
 */

import type { CombatAction, CombatActionKind } from '../types/CombatType';
import type { ControlBindings, ControlId } from '../constants/ControlConstants';
import { formatControlKey } from './controlUtils';

/**
 * Movement kinds that carry a key of their own.
 *
 * `flee` is deliberately absent: leaving a fight is not something to reach for by a stray
 * keystroke, so it stays a click.
 */
export const COMBAT_MOVEMENT_CONTROLS: Partial<Record<CombatActionKind, ControlId>> = {
    weapon: 'melee',
    inventory: 'inventory',
    defend: 'defend',
    rest: 'rest',
    switch_line: 'switchLine',
};

/** Controls of the skill grid, in card order (left to right, top to bottom). */
export const COMBAT_SKILL_CONTROLS: readonly ControlId[] = ['skill1', 'skill2', 'skill3', 'skill4'];

/** The control that fires a movement kind, or `null` when the movement has no key. */
export function movementControl(kind: CombatActionKind | string): ControlId | null {
    return COMBAT_MOVEMENT_CONTROLS[kind as CombatActionKind] ?? null;
}

/** The control of a skill slot, or `null` past the last card. */
export function skillControl(slot: number): ControlId | null {
    return COMBAT_SKILL_CONTROLS[slot] ?? null;
}

/** First keyboard key bound to a control, spelled the way the settings key cap spells it. */
export function controlKeyLabel(
    bindings: ControlBindings,
    id: ControlId | null | undefined,
): string | null {
    if (!id) return null;

    const code = bindings[id]?.keyboard?.[0];
    return code ? formatControlKey(code) : null;
}

/**
 * The action a control fires, given the unit's actions and the skill ids the HUD shows.
 *
 * `skillIds` is the card order the HUD renders (the output of `toAttackCards`), not the
 * order the backend lists the skills, so `1` always presses the card numbered `1` on
 * screen even when an earlier skill is hidden from the grid.
 */
export function resolveCombatControlAction(
    controlId: ControlId,
    actions: readonly CombatAction[],
    skillIds: readonly (string | number)[],
): CombatAction | null {
    const slot = COMBAT_SKILL_CONTROLS.indexOf(controlId);
    if (slot >= 0) {
        const id = skillIds[slot];
        return id === undefined ? null : actions.find((action) => action.id === id) ?? null;
    }

    for (const [kind, id] of Object.entries(COMBAT_MOVEMENT_CONTROLS)) {
        if (id === controlId) return actions.find((action) => action.kind === kind) ?? null;
    }

    return null;
}
