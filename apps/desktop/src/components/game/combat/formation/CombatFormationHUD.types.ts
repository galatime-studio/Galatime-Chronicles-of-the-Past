import type { AbilityDisplayEntry } from '../../../../types/AbilityType';
import type { CombatActionImpact, CombatSide, CombatStats, CombatUnitStatus, EffectiveCombatTimePhase } from '../../../../types/CombatType';
import type { ArenaSequence } from '../battle/combatArenaSequence';

/**
 * One status effect drawn as a chip on the unit's sprite.
 *
 * The tooltip already spells the effect out; this is the at-a-glance read — which units
 * are buffed, crippled, poisoned — without having to hover each one.
 */
export interface CombatStatusBadge {
    id: string;
    /** The authored label (`Frozen`, `Wet`), or a generic one for a pure stat change. */
    label: string;
    /**
     * Whether the effect carries an authored name.
     *
     * A named effect (`Wet`, `Frozen`, `Burning`) is worth listing as a status in the
     * tooltip; an unnamed one is only a stat delta, already summarised by
     * {@link CombatStatModifier}, so listing it would repeat the same information twice.
     */
    named: boolean;
    /** Element the effect came from, used for the chip's tint. */
    elementId: string | null;
    /**
     * What the effect does, spelled out from its own numbers (`ATK −8`,
     * `6 damage per turn`). Empty when the effect carries nothing to describe.
     */
    description: string;
    tone: 'buff' | 'debuff' | 'neutral';
    /** Remaining turns; `null` means "until the fight ends". */
    turns: number | null;
    /**
     * The effect is only damage over time (a bleed, poison, burn…).
     *
     * The HUD lifts these next to the health bar instead of burying them in the
     * status chips, so "is this unit bleeding?" is answered at a glance.
     */
    damageOverTime: boolean;
}

/**
 * One stat the unit's live effects have moved.
 *
 * `delta` is signed — a positive number is a buff, a negative one a debuff — and is the
 * difference between the stat with every effect folded in and the unit's own base value, so a
 * multiplier surfaces as the real amount it shifted instead of an abstract factor.
 */
export interface CombatStatModifier {
    stat: keyof CombatStats;
    delta: number;
}

/** The equipped weapon, flattened for the tooltip. */
export interface CombatWeaponDisplay {
    name: string;
    type: string;
    /** The weapon's special rule (`display.summary`). */
    summary?: string;
    /** Remaining durability, or `null` when the weapon has none. */
    durability: number | null;
    maxDurability: number | null;
    indestructible: boolean;
    /** Ammo item and rounds left, or `null` when the weapon takes no ammo. */
    ammo: { item: string; remaining: number } | null;
}

/** A skill the unit carries into the fight, flattened for the tooltip. */
export interface CombatFormationSkill {
    id: string;
    name: string;
    /** The element the skill was authored with, cached on the unit's action. */
    elementId: string;
}

/** Display-only entity data. Supply HP only when live current/max values are available. */
export interface CombatFormationEntity {
    id: string;
    name: string;
    elementIds: string[];
    /** The unit's resolved skills, read from the actions it was built with. */
    skills: CombatFormationSkill[];
    /** Authored abilities, already resolved to their display strings. */
    abilities: AbilityDisplayEntry[];
    /** The unit's equipped weapon, or `null` for an unarmed unit. */
    weapon?: CombatWeaponDisplay | null;
    /**
     * Whether the unit is still fighting.
     *
     * A defeated unit is on its way out: it plays its sink animation where it stands and the
     * lane then drops it, so it stops occupying a position on the board.
     */
    status: CombatUnitStatus;
    /** Net stat changes from live effects; empty while the unit is unmodified. */
    modifiers: CombatStatModifier[];
    /** Live status effects, drawn as chips on the sprite. */
    statusBadges: CombatStatusBadge[];
    spriteUrl?: string;
    /** The resolved sprite faces away from the unit's side and is drawn CSS-mirrored. */
    spriteMirrored?: boolean;
    /** Whether the unit is currently untargetable through an ongoing flight effect. */
    flying?: boolean;
    /** The unit is braced by the defend action until its next turn. */
    defending?: boolean;
    currentHp?: number;
    maxHp?: number;
}

/** Front and rear rosters for one side of the formation. */
export interface CombatFormationLanes {
    front: CombatFormationEntity[];
    rear: CombatFormationEntity[];
}

/** The next waiting wave, drawn at a side's outboard edge. */
export interface CombatFormationHoldLane {
    lane: number;
    units: CombatFormationEntity[];
}

export interface CombatFormationHUDProps {
    allies: CombatFormationLanes;
    adversaries: CombatFormationLanes;
    /** The first waiting hold lane of the left (visual allies) side, if any. */
    alliesHold?: CombatFormationHoldLane | null;
    /** The first waiting hold lane of the right (visual adversaries) side, if any. */
    adversariesHold?: CombatFormationHoldLane | null;
    /** Semantic side drawn on the left; maps deployment events to visual sides. */
    leftSide?: CombatSide;
    /**
     * The unit the turn queue put next, if any.
     *
     * The board marks it with a selector icon over its sprite, so whose turn it
     * is reads off the battlefield instead of a caption.
     */
    activeUnitId?: string;
    /**
     * Units the current action may be aimed at, if the player is choosing one.
     *
     * A single-target action may name anyone on the field, the actor's own side
     * included, so this is not simply "the other team". Highlighting is
     * display-only: it says which sprites answer a click, the same way
     * `onEntitySelect` reports the click itself.
     */
    targetableIds?: readonly string[];
    /**
     * What the pending action would do to each unit, keyed by unit id.
     *
     * Held apart from the entities because it belongs to the *action*, not to the
     * unit: it changes wholesale when the player picks a different attack.
     */
    targetPreviews?: ReadonlyMap<string, CombatActionImpact>;
    /**
     * The choreography of the step being played, if any.
     *
     * Present only while an action is being narrated; every reaction on the board (lunge,
     * hit, flash, numbers, entrance, shake, particles) is driven from it.
     */
    sequence?: ArenaSequence | null;
    /** Whether the sequence's state swap has happened (reactions run from it). */
    impacted?: boolean;
    /** Turns the reactions off entirely; a defeated unit then leaves at once. */
    animationsEnabled?: boolean;
    /**
     * The hour of the day the fight happens at.
     *
     * Shown on the board so a ×0.5 the player cannot explain is not filed as a
     * bug: a solar skill is worth less at night, and the board says so.
     */
    hour?: number;
    /** The effective combat time state (natural phase plus any eclipse block). */
    timePhase?: EffectiveCombatTimePhase;
    /** Selection is visual-only; clearing a pin reports `null`. */
    onEntitySelect?: (entity: CombatFormationEntity | null) => void;
    className?: string;
    /** Overrides `gameState.settings.fightingTooltipVisible` for previews. */
    tooltipVisible?: boolean;
}

export type CombatFormationSideId = 'allies' | 'adversaries';
export type CombatFormationLaneId = 'front' | 'rear';
