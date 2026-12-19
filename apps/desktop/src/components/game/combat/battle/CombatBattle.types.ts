/** Props of the generalized {@link CombatBattle} screen. */

import type {
    CombatAction,
    CombatActionImpact,
    CombatActionPreview,
    CombatSide,
    CombatState,
} from '../../../../types/CombatType';
import type { ArenaSequence } from './combatArenaSequence';
import type { CombatSpriteResolver } from './combatBattleView';

export interface CombatBattleProps {
    /** A fight described by the combat backend (`services/combatService`). */
    state: CombatState;
    /**
     * The choreography of the step being played, if any.
     *
     * While it is set the board is *busy*: the action area stays hidden and the marker
     * stays on the actor, so the turn cannot be handed on until the animation is over.
     */
    sequence?: ArenaSequence | null;
    /**
     * Whether the sequence's state swap has happened.
     *
     * State-anchored reactions (line steps, entrances, deaths, transformations) only
     * play after the swap, so their start delays are measured from the impact.
     */
    impacted?: boolean;
    /**
     * Whether the arena plays its reactions at all.
     *
     * Turned off, a defeated unit is dropped at once instead of sinking out of sight.
     */
    animationsEnabled?: boolean;
    /** Backend previews; when supplied, unusable actions are left out of the grid. */
    previews?: CombatActionPreview[];
    /** Id of the action being aimed, so the HUD can single it out. */
    pendingActionId?: string | null;
    /** Units the pending action may be aimed at; highlighted on the board. */
    targetIds?: readonly string[];
    /**
     * What the pending action would do to each unit, keyed by unit id.
     *
     * Supplied by the caller, which owns the fight session the preview is read
     * from; the board only draws the numbers.
     */
    targetPreviews?: ReadonlyMap<string, CombatActionImpact>;
    /** Resolves a unit's sprite. Supplied by the app, which owns the sprite index. */
    resolveSpriteUrl?: CombatSpriteResolver;
    /** Called with the action behind an attack card. */
    onActionSelect?: (action: CombatAction) => void;
    /** Called with the action behind an extra movement card. */
    onExtraMovementSelect?: (action: CombatAction) => void;
    /** Called with the unit id behind a sprite the player clicks. */
    onEntitySelect?: (unitId: string) => void;
    /** What the fight is waiting on (target prompt, acting notice or outcome). */
    hint?: string;
    /** Cancels a pending selection; the header shows Deselect when set. */
    onCancelSelection?: () => void;
    /** Overrides `gameState.settings.fightingTooltipVisible` for previews. */
    tooltipVisible?: boolean;
    /** Attack grid shape; defaults to the HUD's 2x2. */
    gridConfig?: { columns: number; rows: number };
    /**
     * Whether the HUD offers the flee movement.
     *
     * Survival hides it because a run is fought to the last body: there is no
     * escape from a wave. Defaults to `true`.
     */
    showFlee?: boolean;
    /**
     * Which semantic side is drawn on the left of the board.
     *
     * The generalized battle has no canonical orientation: the caller chooses
     * where each side stands, and the other side is drawn on the right. Sprite
     * facing follows the drawn side, so a unit on the left uses its right-facing
     * sprite and a unit on the right uses its left-facing sprite.
     */
    leftSide: CombatSide;
    className?: string;
}
