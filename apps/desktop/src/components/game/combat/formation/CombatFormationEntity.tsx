import { memo, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { autoUpdate, flip, offset, shift, size, useFloating } from '@floating-ui/react';
import CommonImage from '../../../common/CommonImage';
import { BuffTypeIcon, DebuffTypeIcon, DefendIcon, ElementIcon, SelectorIcon, UnknownIcon } from '../../../../assets/GalatimeIcon';
import {
    ARENA_BIRTH_MS,
    ARENA_DEFEND_MS,
    ARENA_DEATH_SINK_MS,
    ARENA_ENTER_MS,
    ARENA_EVADE_MS,
    ARENA_FLIGHT_MS,
    ARENA_HIT_MS,
    ARENA_HOLD_ADVANCE_MS,
    ARENA_HOLD_DEPLOY_MS,
    ARENA_IMPACT_MS,
    ARENA_LUNGE_MS,
    ARENA_MULTI_HIT_STAGGER_MS,
    ARENA_OUTLINE_FADE_MS,
    ARENA_REST_MS,
    ARENA_STATUS_MS,
    ARENA_STEP_MS,
    ARENA_TRANSFORM_MS,
    elementTint,
} from '../../../../constants/CombatAnimationConstants';
import { ELEMENT_DAMAGE_MULTIPLIERS } from '../../../../constants/CombatConstants';
import { getViewportRect, useLayoutReference } from '../../../../hooks/useCursorTooltip';
import { useSpriteNaturalSize } from '../../../../hooks/useSpriteNaturalSize';
import { combatSpriteScale } from '../../../../services/combatSpriteService';
import { CombatFormationHealthMeter } from './CombatFormationHealthMeter';
import {
    animationDelayAfterImpact,
    findAnimation,
    hitsFor,
    type ArenaAnimation,
    type ArenaHit,
    type ArenaSequence,
    type ArenaStatusBeat,
} from '../battle/combatArenaSequence';
import type { CombatFormationEntity as CombatFormationEntityData, CombatFormationLaneId, CombatFormationSideId } from './CombatFormationHUD.types';
import type { CombatActionImpact } from '../../../../types/CombatType';
import { CombatFormationTooltip } from './CombatFormationTooltip';

/** Inline style carrying the side's facing and where a wall journey starts, so one keyframe serves both sides. */
type ArenaLayerStyle = CSSProperties & {
    '--arena-dir'?: number;
    '--arena-step-scale'?: number;
    '--arena-step-dx'?: string;
    '--arena-step-dy'?: string;
    '--arena-birth-dx'?: string;
    '--arena-birth-dy'?: string;
    '--arena-hold-dx'?: string;
    '--arena-hold-dy'?: string;
    '--arena-hold-advance-dx'?: string;
};

/** Button style carrying the unit's source-to-display size multiplier for its sprite chrome. */
type FormationEntityButtonStyle = CSSProperties & {
    '--combat-sprite-scale'?: number;
};

/** Status chips drawn on a sprite before the rest are dropped; the tooltip lists them all. */
const MAX_STATUS_BADGES = 4;

/**
 * Depth shading and ground shadow per row, from farthest (rank 0, left-rear) to
 * nearest (rank 3, right-rear). Deeper rows sit a little dimmer and cast a
 * smaller, fainter shadow; the nearest row stays at full brightness.
 */
const DEPTH_TINTS: Record<number, string> = {
    0: 'brightness-70 saturate-75',
    1: 'brightness-85 saturate-85',
    2: 'brightness-95',
    3: '',
};
const DEPTH_SHADOW_HEIGHT_PX = [2, 3, 4, 5] as const;
const DEPTH_SHADOW_WIDTH_PERCENT = [75, 82, 89, 95] as const;
const DEPTH_SHADOW_ALPHA = [0.5, 0.58, 0.67, 0.75] as const;


/** How long a corpse stays on the board: its sink transition (`ARENA_DEATH_SINK_MS`). */
const DEATH_SINK_MS = ARENA_DEATH_SINK_MS;

/**
 * Chip colour for an action's efficacy against a target.
 *
 * Reads the same way the element tooltip does: the palette names describe how the
 * *target* answers the element, so a red chip means the attack lands harder and a
 * green one means the target shrugs it off.
 */
function effectivenessChip(multiplier: number): string {
    const ladder = ELEMENT_DAMAGE_MULTIPLIERS;
    if (multiplier === ladder.immune) return 'bg-galatime-element-immune';
    if (multiplier <= ladder.super_strong) return 'bg-galatime-element-superStrong';
    if (multiplier < ladder.normal) return 'bg-galatime-element-strong';
    if (multiplier === ladder.normal) return 'bg-black/80';
    if (multiplier < ladder.super_weak) return 'bg-galatime-element-weak';
    return 'bg-galatime-element-superWeak';
}

/** `x0.65`, `x1`, `x1.3` … trimmed to at most two decimals. */
function multiplierLabel(multiplier: number): string {
    return `x${Math.round(multiplier * 100) / 100}`;
}

/**
 * The efficacy colour of a damage number.
 *
 * Reads the same ladder as the element tooltip: green when the target answers the
 * blow strongly (it takes less), white at neutral, red when it is weak to it. The
 * dark rungs still get a white halo from {@link floatingNumberStyle}, so the digits
 * stay readable on the dark board.
 */
function damageNumberTone(multiplier: number): string {
    const ladder = ELEMENT_DAMAGE_MULTIPLIERS;
    if (multiplier === ladder.immune) return 'text-galatime-element-immune';
    if (multiplier <= ladder.super_strong) return 'text-galatime-element-superStrong';
    if (multiplier < ladder.normal) return 'text-galatime-element-strong';
    if (multiplier === ladder.normal) return 'text-white';
    if (multiplier < ladder.super_weak) return 'text-galatime-element-weak';
    return 'text-galatime-element-superWeak';
}

/** Text colour of a buff/debuff label; each tone has its own colour and motion. */
const STATUS_TONE_TEXT: Record<'buff' | 'debuff' | 'neutral', string> = {
    buff: 'text-galatime-accent',
    debuff: 'text-galatime-errorHover',
    neutral: 'text-galatime-ink',
};

/** The keyframe a status chip plays: buffs rise, debuffs slam, a flight lifts. */
function statusAnimation(beat: ArenaStatusBeat): string {
    if (beat.flight) return 'combat-status-flight';
    if (beat.resisted) return 'combat-status-pop';
    if (beat.tone === 'buff') return 'combat-status-buff';
    if (beat.tone === 'debuff') return 'combat-status-debuff';
    return 'combat-status-pop';
}

/** Duration of a status chip, stretched for the longer flight lift. */
function statusDuration(beat: ArenaStatusBeat): number {
    return beat.flight ? Math.max(ARENA_STATUS_MS, ARENA_FLIGHT_MS) : ARENA_STATUS_MS;
}

/** The animation a floating number plays, and the delay before it starts. */
function numberAnimation(hit: ArenaHit): string {
    // A blocked or immune blow landed but took nothing; it drifts like a miss
    // rather than rising like damage.
    if (!hit.isHit || hit.blocked || hit.immune) return 'combat-miss';
    return 'combat-rise';
}

/** The message a number carries: a miss, a block, or the signed amount of one blow. */
interface HitNumberLabels {
    miss: string;
    evade: string;
    blocked: string;
    immune: string;
}

function numberText(hit: ArenaHit, amount: number, labels: HitNumberLabels): string {
    if (!hit.isHit) return hit.evaded ? labels.evade : labels.miss;
    const rounded = Math.round(amount);
    if (hit.kind === 'damage' && rounded <= 0) {
        // A landed blow can still cost no health: a shield swallowed it or the
        // target is immune. Name the reason instead of printing a bare `0`.
        if (hit.immune) return labels.immune;
        if (hit.blocked) return labels.blocked;
        return '0';
    }
    return `${hit.kind === 'heal' ? '+' : '-'}${rounded}`;
}

/** Outline and halo that keep a floating number readable on the dark arena. */
const FLOATING_NUMBER_STYLE: CSSProperties = {
    WebkitTextStroke: '2.5px rgba(0,0,0,0.85)',
    paintOrder: 'stroke fill',
    textShadow: '0 0 8px rgba(255,255,255,0.45), 0 2px 4px rgba(0,0,0,0.9)',
};

/** The same treatment at a smaller scale, so a tick's thin digits are not swallowed. */
const AMBIENT_NUMBER_STYLE: CSSProperties = {
    ...FLOATING_NUMBER_STYLE,
    WebkitTextStroke: '1.5px rgba(0,0,0,0.85)',
};

interface EntityTooltipProps {
    anchorReference: ReturnType<typeof useLayoutReference>['reference'];
    tooltipId: string;
    entity: CombatFormationEntityData;
    side: CombatFormationSideId;
    showDetails: boolean;
    onPointerEnter: () => void;
    onPointerLeave: () => void;
}

/**
 * The inspection bubble for one unit, mounted only while it is focused.
 *
 * Positioning is the tooltip's own business: keeping `useFloating` and the
 * viewport measurement out of the sprite component means a closed unit never
 * pays for floating-ui or a `getComputedStyle` read on every state swap.
 */
function EntityTooltip({
    anchorReference,
    tooltipId,
    entity,
    side,
    showDetails,
    onPointerEnter,
    onPointerLeave,
}: EntityTooltipProps) {
    const [compactTooltip, setCompactTooltip] = useState(() => (
        typeof window !== 'undefined' && window.matchMedia('(max-width: 639px)').matches
    ));

    useEffect(() => {
        const media = window.matchMedia('(max-width: 639px)');
        const update = () => setCompactTooltip(media.matches);
        update();
        media.addEventListener('change', update);
        return () => media.removeEventListener('change', update);
    }, []);

    const viewportRect = getViewportRect();
    const { refs, floatingStyles } = useFloating({
        open: true,
        // Details sit outside each force on wider screens, leaving the opposing stacks open.
        // On touch widths, use the compact top alignment, then flip/shift at viewport edges.
        placement: compactTooltip
            ? (side === 'allies' ? 'top-end' : 'top-start')
            : (side === 'allies' ? 'left-start' : 'right-start'),
        whileElementsMounted: autoUpdate,
        middleware: [
            offset(8),
            flip({ rootBoundary: viewportRect }),
            shift({ padding: 12, rootBoundary: viewportRect }),
            size({
                padding: 12,
                rootBoundary: viewportRect,
                apply({ availableWidth, elements }) {
                    const cap = compactTooltip ? 300 : 280;
                    elements.floating.style.maxWidth = `${Math.max(0, Math.min(availableWidth, cap))}px`;
                },
            }),
        ],
    });

    useLayoutEffect(() => {
        refs.setReference(anchorReference);
    }, [refs, anchorReference]);

    return createPortal(
        <CombatFormationTooltip
            id={tooltipId}
            entity={entity}
            showDetails={showDetails}
            floatingRef={refs.setFloating}
            style={floatingStyles}
            onPointerEnter={onPointerEnter}
            onPointerLeave={onPointerLeave}
        />,
        document.body,
    );
}

interface CombatFormationEntityProps {
    /** Stable board key of the unit (`side:lane:id`), passed back to callbacks. */
    entityKey: string;
    entity: CombatFormationEntityData;
    side: CombatFormationSideId;
    lane: CombatFormationLaneId;
    /** Depth z-index band of this row (0 left-rear, 100 left-front, 200 right-front, 300 right-rear). */
    depthBase: number;
    /** Depth rank 0 (farthest) to 3 (nearest), driving shading and shadow size. */
    depthRank: number;
    stackIndex: number;
    /**
     * Where the unit stands on its depth row, in px.
     *
     * `wallOut` is the distance from the outboard edge, `wallUp` the in-row climb
     * above that row's ground line; depth itself comes from the row baseline and
     * scale set by `CombatFormationSide`.
     */
    wallOut: number;
    wallUp: number;
    /**
     * The travel from the opposite row's slot, when this unit changed lines.
     *
     * A unit promoted from the rear row remounts on the front row when the state
     * swaps, and the entrance animation starts from these offsets, so the journey
     * appears to continue. The other row itself animates back with its own (smaller)
     * re-place, which needs no numbers.
     */
    stepFrom?: { dx: number; dy: number };
    /** Origin row scale divided by destination row scale, so a lane step starts at the true old size. */
    stepFromScale?: number;
    /**
     * The unit's lane switch is being held in its old row until its beat.
     *
     * While true the entity draws in the old lane with no step animation; when the
     * beat fires the node mounts in the new row and the step plays immediately.
     */
    laneStepPending?: boolean;
    /** Delay of the step animation from mount; `0` when it starts on its own beat. */
    stepDelayMs?: number;
    /**
     * Sequence time at which this node mounted mid-sequence (a lane switch landing
     * in its new row). Beats that already played before this moment are not replayed
     * on the remounted node, and the new ones are timed from here.
     */
    mountAtMs?: number;
    /**
     * The unit is born out of a corpse this step.
     *
     * It waits for the body to sink and then travels from the spot the corpse left to
     * its own post, so a death-split reads as the body bursting into its brood. The
     * offsets are measured by the side, which knows both slots on its ground plane.
     */
    birth?: { dx: number; dy: number; delayMs: number };
    /** The resolved sprite faces away from this unit's side; draw it flipped. */
    spriteMirrored?: boolean;
    /** Extra visual scale for a waiting hold-lane sprite, composed over the row scale. */
    spriteScale?: number;
    /** Travel from a visible hold lane slot onto the rear line. */
    holdDeploy?: { dx: number; dy: number };
    /** Slide of the next hold lane into the first hold lane's spot, with its delay. */
    holdAdvance?: { dx: number; delayMs?: number };
    /** Accessible lane wording, e.g. `hold lane`; defaults to `${lane} line`. */
    laneLabel?: string;
    /** Time-of-day wash applied to the sprite, e.g. a colder, dimmer night. */
    spriteFilter?: string;
    isFocused: boolean;
    hasFocus: boolean;
    isPinned: boolean;
    /**
     * The turn queue put this unit next.
     *
     * The board marks it with the selector icon over the sprite, which is how
     * whose turn it is is read now that the caption is gone.
     */
    isActive?: boolean;
    /** The current action can be aimed at this unit. */
    isTargetable?: boolean;
    /** The player is choosing a target, so only `isTargetable` units stay live. */
    isTargeting?: boolean;
    /**
     * A target choice is running and this unit is not one of its candidates.
     *
     * The unit is dimmed and removed from interaction entirely: no hover, no tooltip,
     * no health meter and no effectiveness reading — nothing that could pass for a
     * selectable sprite.
     */
    inert?: boolean;
    /** What the pending action would do to this unit; absent outside targeting. */
    preview?: CombatActionImpact;
    /**
     * Draws the HP meter even while this unit is not the focused one.
     *
     * Set while the player is picking a target, so every candidate's health is
     * readable at the moment the choice is made.
     */
    revealHealth?: boolean;
    /**
     * The choreography of the step being played, if any.
     *
     * The unit picks its own part out of it: whether it is the one lunging, whether it is
     * being struck and for how much, whether a status just landed, and so on.
     */
    sequence?: ArenaSequence | null;
    /** Whether the sequence's state swap has happened (state-anchored beats run from it). */
    impacted?: boolean;
    /**
     * Whether the arena plays its reactions at all.
     *
     * Turned off, a defeated unit is dropped at once instead of sinking out of sight: the
     * sink is a reaction like any other.
     */
    animationsEnabled?: boolean;
    showDetails: boolean;
    onFocus: (key: string, entity: CombatFormationEntityData) => void;
    onClearHover: (key: string) => void;
    onClick: (key: string, entity: CombatFormationEntityData) => void;
    /**
     * The death animation has finished, so the lane can stop drawing and counting this unit.
     *
     * A defeated unit keeps its place on the board while it sinks — the movement has to start
     * somewhere — and is taken off its line once it is gone.
     */
    onGone?: (entityId: string) => void;
}

/** Accessible, compact sprite button with a viewport-aware tooltip. */
function CombatFormationEntityBase({
    entityKey,
    entity,
    side,
    lane,
    depthBase,
    depthRank,
    stackIndex,
    wallOut,
    wallUp,
    stepFrom,
    stepFromScale,
    laneStepPending = false,
    stepDelayMs,
    mountAtMs,
    birth,
    spriteMirrored = false,
    spriteScale,
    holdDeploy,
    holdAdvance,
    laneLabel,
    spriteFilter,
    isFocused,
    hasFocus,
    isPinned,
    isActive = false,
    isTargetable = false,
    isTargeting = false,
    inert = false,
    preview,
    revealHealth = false,
    sequence,
    impacted = false,
    animationsEnabled = true,
    showDetails,
    onFocus,
    onClearHover,
    onClick,
    onGone,
}: CombatFormationEntityProps) {
    const { t } = useTranslation('combat');
    const tooltipId = useId();
    const spriteNaturalSize = useSpriteNaturalSize(entity.spriteUrl);
    const spriteBoxScale = spriteNaturalSize
        ? combatSpriteScale(spriteNaturalSize.width, spriteNaturalSize.height)
        : 1;
    const [keyboardFocused, setKeyboardFocused] = useState(false);
    const [isDying, setIsDying] = useState(false);
    const pointerOnEntity = useRef(false);
    const pointerOnTooltip = useRef(false);
    const clearHoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const pinnedRef = useRef(isPinned);
    pinnedRef.current = isPinned;
    const goneReported = useRef(false);
    /** Kept in a ref so an inline `onGone` cannot restart the death effect. */
    const onGoneRef = useRef(onGone);
    onGoneRef.current = onGone;
    /**
     * The sequence clock origin of this mounted node.
     *
     * A unit that was already on the board when the sequence arrived applies its
     * CSS timers at the sequence start; a unit that mounts when the state swaps
     * (a new summon, a remounted line-change) joins the clock at the impact, so
     * every absolute beat time is shifted back by that origin.
     */
    const clockOrigin = useRef<{ sequenceId: number; originMs: number } | null>(null);

    // `status` is authoritative; the HP check only covers a unit handed over without one.
    const isDefeated = entity.status === 'defeated' || (entity.currentHp !== undefined && entity.currentHp <= 0);
    // Selection is drawn as a contour around the sprite's own pixels, never as a
    // glow behind it: focused (hover/pinned) units and legal targets while a target
    // is being chosen are the only ones that carry it.
    const outlined = !isDefeated && !inert && (isFocused || (isTargeting && isTargetable));

    // The contour fades both ways: on focus it animates in, and when focus leaves
    // it is kept mounted for one fade-out before the class is dropped. `outlineWasSelected`
    // freezes the pinned thickness during that fade, so unpinning cannot snap the ring
    // thinner while it is on its way out.
    const [outlinePhase, setOutlinePhase] = useState<'hidden' | 'in' | 'out'>('hidden');
    const [outlineWasSelected, setOutlineWasSelected] = useState(isPinned);
    const outlineShown = useRef(false);

    useEffect(() => {
        if (outlined) {
            outlineShown.current = true;
            setOutlinePhase('in');
            setOutlineWasSelected(isPinned);
            return;
        }

        if (!outlineShown.current) return;

        setOutlinePhase('out');
        const timer = setTimeout(() => {
            outlineShown.current = false;
            setOutlinePhase('hidden');
        }, ARENA_OUTLINE_FADE_MS);

        return () => clearTimeout(timer);
    }, [outlined, isPinned]);

    /* This unit's part in the step being narrated. */
    // The party stands on the left and faces right into the fight, the enemies on the
    // right face left: one var drives every sideways reaction, from lunges to knocks.
    const arenaDir = side === 'allies' ? 1 : -1;
    const hitBeats = hitsFor(sequence, entity.id).filter((beat) => (
        mountAtMs === undefined || ARENA_IMPACT_MS + beat.delayMs >= mountAtMs
    ));
    // The direct blow drives the reaction (knockback, flash, sparks); ambient ticks
    // (DoT, regen) are shown in the same column but never shake the unit.
    const hit = hitBeats.find((beat) => !beat.ambient);
    const isActor = sequence?.actorId === entity.id;
    const reflected = sequence?.reflected.find((beat) => beat.unitId === entity.id);
    const statusBeats = (sequence?.statuses ?? [])
        .filter((beat) => beat.unitId === entity.id && (mountAtMs === undefined || beat.startMs >= mountAtMs))
        .slice(0, MAX_STATUS_BADGES);
    // The actor's own action beat: bracing raises a barrier, resting squashes and
    // stretches the sprite, and neither lunges at a target.
    const defendAnim = findAnimation(sequence, 'defend', entity.id);
    const restAnim = findAnimation(sequence, 'rest', entity.id);
    // A buff or debuff also washes the sprite: which tone flushes it is read off
    // the first beat of that tone, timed on the status chip's own schedule.
    const buffBeat = statusBeats.find((beat) => !beat.resisted && !beat.flight && beat.tone === 'buff');
    const debuffBeat = statusBeats.find((beat) => !beat.resisted && !beat.flight && beat.tone === 'debuff');
    const defending = entity.defending === true;

    if (!sequence) {
        clockOrigin.current = null;
    } else if (clockOrigin.current?.sequenceId !== sequence.id) {
        clockOrigin.current = {
            sequenceId: sequence.id,
            originMs: mountAtMs ?? (impacted ? sequence.impactAtMs : 0),
        };
    }
    const originMs = clockOrigin.current?.originMs ?? 0;
    /** A beat's start, as a CSS delay measured from this node's own mount. */
    const at = (absoluteMs: number) => Math.max(0, absoluteMs - originMs);

    /** A beat that has not already played before a mid-sequence mount. */
    const afterMount = (animation: ArenaAnimation | undefined) => (
        animation && (mountAtMs === undefined || animation.startMs >= mountAtMs) ? animation : undefined
    );

    // State-anchored beats only run once the state has swapped in; their delays are
    // measured from the impact, while the beat's own clock starts at the sequence.
    const enterAnim = afterMount(findAnimation(sequence, 'summon', entity.id));
    const entering = impacted && enterAnim !== undefined && birth === undefined;
    const enterDelay = animationDelayAfterImpact(sequence, enterAnim);

    // A soul transform: the entity stays mounted, so its beat is a morph on the same node.
    const transformAnim = afterMount(findAnimation(sequence, 'transform', entity.id));
    const transforming = impacted && transformAnim !== undefined;
    const transformDelay = animationDelayAfterImpact(sequence, transformAnim);

    const stepAnim = findAnimation(sequence, 'laneSwitch', entity.id);
    const stepped = impacted && !laneStepPending && stepAnim !== undefined;
    const stepDelay = stepDelayMs ?? animationDelayAfterImpact(sequence, stepAnim);
    const deployAnim = afterMount(findAnimation(sequence, 'holdDeploy', entity.id));
    const deployDelay = animationDelayAfterImpact(sequence, deployAnim);
    const advanceDelay = holdAdvance?.delayMs ?? 0;

    // The corpse waits for its own death beat; the lane clears on the same timer.
    const deathAnim = findAnimation(sequence, 'death', entity.id);
    const defeatDelay = animationDelayAfterImpact(sequence, deathAnim);

    const flightAnim = afterMount(findAnimation(sequence, 'flight', entity.id));
    const flying = entity.flying === true;
    // A unit taking part in the choreography shows its health, so the bar is there to drain
    // (or fill) when the blow lands instead of only under the pointer.
    const arenaReveal = isActor || hitBeats.length > 0 || reflected !== undefined;

    /** Inline vars carrying where this unit's row journey starts, if it just changed lines. */
    const journey: ArenaLayerStyle = {
        ...(stepFrom
            ? {
                '--arena-step-dx': `${Math.round(stepFrom.dx)}px`,
                '--arena-step-dy': `${Math.round(stepFrom.dy)}px`,
                '--arena-step-scale': stepFromScale ?? 1,
            }
            : {}),
        ...(holdDeploy
            ? {
                '--arena-hold-dx': `${Math.round(holdDeploy.dx)}px`,
                '--arena-hold-dy': `${Math.round(holdDeploy.dy)}px`,
            }
            : {}),
        ...(holdAdvance
            ? { '--arena-hold-advance-dx': `${Math.round(holdAdvance.dx)}px` }
            : {}),
        ...(birth
            ? {
                '--arena-birth-dx': `${Math.round(birth.dx)}px`,
                '--arena-birth-dy': `${Math.round(birth.dy)}px`,
            }
            : {}),
    };

    const lungeStyle: ArenaLayerStyle = {
        ...journey,
        '--arena-dir': arenaDir,
        ...(restAnim ? { transformOrigin: '50% 100%' } : {}),
        animation: [
            isActor && !defendAnim && !restAnim ? `combat-lunge ${ARENA_LUNGE_MS}ms ease-in-out both` : null,
            defendAnim ? `combat-defend ${ARENA_DEFEND_MS}ms ease-out ${at(defendAnim.startMs)}ms both` : null,
            restAnim ? `combat-rest ${ARENA_REST_MS}ms ease-out ${at(restAnim.startMs)}ms both` : null,
            entering ? `combat-enter ${ARENA_ENTER_MS}ms ease-out both ${enterDelay}ms` : null,
            transforming ? `combat-transform ${ARENA_TRANSFORM_MS}ms ease-out ${transformDelay}ms both` : null,
            birth
                ? `combat-birth ${ARENA_BIRTH_MS}ms cubic-bezier(0.22, 0.61, 0.36, 1) both ${birth.delayMs}ms`
                : null,
            holdDeploy
                ? `combat-hold-deploy ${ARENA_HOLD_DEPLOY_MS}ms cubic-bezier(0.22, 0.61, 0.36, 1) both ${deployDelay}ms`
                : stepped
                    ? `combat-step-${lane === 'front' ? 'forward' : 'back'} ${ARENA_STEP_MS}ms ease-out both ${stepDelay}ms`
                    : null,
            holdAdvance
                ? `combat-hold-advance ${ARENA_HOLD_ADVANCE_MS}ms ease-out both ${advanceDelay}ms`
                : null,
        ].filter(Boolean).join(', ') || undefined,
    };
    // A dodged blow moves the unit; an accuracy miss does not. They still share the
    // drifting label, which is why the slip is its own, shorter reaction.
    const dodged = hit !== undefined && !hit.isHit && hit.evaded;
    const hitStyle: ArenaLayerStyle = {
        '--arena-dir': arenaDir,
        // Only a landed damaging blow knocks the unit; a dodge slips it aside.
        // A flurry knocks once per blow: the knocks are chained on the rhythm of the
        // flurry, and each one is exactly as long as the gap to the next, so they tile
        // instead of overlapping. Two knocks running at once would fight over the same
        // property and the unit would snap back to rest between blows.
        animation: dodged
            ? `combat-evade ${ARENA_EVADE_MS}ms ease-out ${at(ARENA_IMPACT_MS + (hit?.delayMs ?? 0))}ms both`
            : hit && hit.kind === 'damage' && hit.isHit
                ? (() => {
                    const blows = Math.max(1, hit.blows.length);
                    const knockMs = blows > 1 ? ARENA_MULTI_HIT_STAGGER_MS : ARENA_HIT_MS;

                    return Array.from(
                        { length: blows },
                        (_, index) => `combat-hit ${knockMs}ms ease-out ${at(ARENA_IMPACT_MS + hit.delayMs + index * ARENA_MULTI_HIT_STAGGER_MS)}ms both`,
                    ).join(', ');
                })()
                : undefined,
    };

    const flashTint = hit && hit.kind === 'damage' && hit.isHit ? elementTint(hit.elementId) : null;
    const healFlash = hit?.kind === 'heal';
    // The sprite rises out of the ground line while it is untargetable; the flight
    // keyframe plays the takeoff and holds it there until the effect leaves.
    const flightMs = Math.max(ARENA_FLIGHT_MS, ARENA_STATUS_MS);
    const clipStyle: CSSProperties | undefined = flying || flightAnim
        ? {
            transform: flying ? 'translateY(-0.75rem)' : undefined,
            ...(flightAnim && sequence
                ? { animation: `combat-flight ${flightMs}ms ease-out ${at(flightAnim.startMs)}ms both` }
                : {}),
        }
        : undefined;
    const statusLabel = entity.statusBadges.length > 0
        ? `, ${entity.statusBadges.map((badge) => badge.label).join(', ')}`
        : '';
    // The four depth rows sit in painter's order: a nearer row can cover the feet
    // and shadows of the row behind it, while focus and preview only lift a unit
    // inside its own 100-wide band so a far unit never jumps over a nearer row.
    const shadowRank = Math.min(3, Math.max(0, depthRank));
    const depthTint = !isFocused && !hasFocus ? DEPTH_TINTS[shadowRank] ?? '' : '';
    const previewBoost = preview?.kind === 'damage' && isTargetable ? 20 : 0;
    const focusBoost = isFocused ? 40 : 0;

    useEffect(() => {
        if (isDefeated && !isDying) {
            setIsDying(true);
        }
    }, [isDefeated, isDying]);

    /** Reports the unit gone, once, so its line stops reserving space for it. */
    const reportGone = useCallback(() => {
        if (goneReported.current) return;
        goneReported.current = true;
        onGoneRef.current?.(entity.id);
    }, []);

    useEffect(() => {
        if (!isDying) return undefined;

        // With the choreography turned off the corpse is simply not there any more.
        if (!animationsEnabled) {
            reportGone();
            return undefined;
        }

        // The transition end is the honest signal, but `prefers-reduced-motion` never fires one
        // and neither does a browser that skips the transition, so a timer backs it up.
        // The seconds before the sink are the death beat's scheduled delay after the
        // impact (attack/status beats that finish first).
        const timer = setTimeout(reportGone, defeatDelay + DEATH_SINK_MS);
        return () => clearTimeout(timer);
    }, [isDying, animationsEnabled, reportGone, defeatDelay]);

    const { reference: anchorReference, setAnchorElement } = useLayoutReference();

    const cancelPendingClear = () => {
        if (clearHoverTimer.current !== null) {
            clearTimeout(clearHoverTimer.current);
            clearHoverTimer.current = null;
        }
    };

    const scheduleHoverClear = () => {
        cancelPendingClear();
        clearHoverTimer.current = setTimeout(() => {
            clearHoverTimer.current = null;
            if (!pointerOnEntity.current && !pointerOnTooltip.current && !pinnedRef.current) {
                onClearHover(entityKey);
            }
        }, 100);
    };

    useEffect(() => () => cancelPendingClear(), []);

    const handlePointerEnter = () => {
        if (isDefeated || inert) return;
        pointerOnEntity.current = true;
        cancelPendingClear();
        onFocus(entityKey, entity);
    };

    const handlePointerLeave = () => {
        if (isDefeated || inert) return;
        pointerOnEntity.current = false;
        scheduleHoverClear();
    };

    const handleTooltipPointerEnter = () => {
        pointerOnTooltip.current = true;
        cancelPendingClear();
    };

    const handleTooltipPointerLeave = () => {
        pointerOnTooltip.current = false;
        scheduleHoverClear();
    };

    const handleBlur = () => {
        setKeyboardFocused(false);
        scheduleHoverClear();
    };

    const outlineClass = outlinePhase === 'hidden'
        ? ''
        : `sprite-outline ${outlinePhase === 'in' ? 'sprite-outline-in' : 'sprite-outline-out'}${(outlinePhase === 'out' ? outlineWasSelected : isPinned) ? ' sprite-outline-selected' : ''}`;

    return (
        <>
            <button
                ref={setAnchorElement}
                type="button"
                data-unit-id={entity.id}
                disabled={isDefeated || undefined}
                inert={inert || undefined}
                aria-label={`${entity.name}, ${side === 'allies' ? 'left' : 'right'} ${laneLabel ?? `${lane} line`}${isPinned ? ', pinned' : ''}${isTargetable ? ', target' : ''}${statusLabel}`}
                aria-pressed={isPinned}
                aria-describedby={isFocused ? tooltipId : undefined}
                onPointerEnter={handlePointerEnter}
                onPointerLeave={handlePointerLeave}
                onFocus={(event) => {
                    if (isDefeated || inert) return;
                    cancelPendingClear();
                    setKeyboardFocused(event.currentTarget.matches(':focus-visible'));
                    onFocus(entityKey, entity);
                }}
                onBlur={handleBlur}
                onPointerDown={() => setKeyboardFocused(false)}
                onClick={(event) => {
                    event.stopPropagation();
                    // A corpse answers to nothing: it is on its way out of the arena.
                    if (isDefeated) return;
                    onClick(entityKey, entity);
                }}
                style={{
                    // The unit's spot on its 45° wall. For the allies the wall climbs from
                    // the side's left (outboard) edge; the enemies' wall is its mirror. The
                    // bottom anchors the feet, which the rear wall's scale keeps on the ground.
                    ...(side === 'allies' ? { left: wallOut } : { right: wallOut }),
                    bottom: wallUp,
                    // Larger source canvases grow the sprite box and its overlays without
                    // changing the fixed button anchor or the wall's placement maths.
                    '--combat-sprite-scale': spriteBoxScale,
                    // Each depth row owns its scale, so the far rows read smaller and
                    // sit higher while the near row reads larger and lower. The origin
                    // keeps the feet on that row's ground line. The hold lane composes
                    // its own reserve scale on top of the default row scale of 1.
                    transformOrigin: '50% 100%',
                    transform: spriteScale !== undefined
                        ? `scale(var(--arena-row-scale, 1)) scale(${spriteScale})`
                        : 'scale(var(--arena-row-scale, 1))',
                    // Focus and damage preview lift a unit only inside its row's band;
                    // the band itself keeps the painter's order across rows.
                    zIndex: depthBase + focusBoost + previewBoost + stackIndex + 1,
                    outline: keyboardFocused ? 'var(--game-border-width, 2px) solid #EAE9F2' : 'none',
                    outlineOffset: keyboardFocused ? '2px' : '0',
                } as FormationEntityButtonStyle}
                className={`group absolute flex h-14 w-14 items-end justify-center outline-none sm:h-20 sm:w-20 ${impacted && !stepped ? 'transition-[left,right,bottom] duration-300 ease-out motion-reduce:transition-none' : ''}`}
            >
                {/* Two inert transform layers, one per reaction, so the lunge and the hit
                    shake never fight over the same property - and neither collides with
                    the focus zoom or the death sink, which sit further in. */}
                <div style={lungeStyle} className="relative">
                    <div style={hitStyle} className="relative">
                        <div
                            className={`pointer-events-none relative flex flex-col items-center transition-[transform,opacity,filter] duration-200 motion-reduce:transition-none motion-reduce:translate-y-0 motion-reduce:scale-100 ${isDefeated ? 'motion-reduce:translate-y-0' : inert ? 'opacity-40 saturate-50' : isFocused ? '-translate-y-1 scale-110' : hasFocus ? 'opacity-40 grayscale' : isTargeting && isTargetable ? '' : 'group-hover:-translate-y-0.5 motion-reduce:group-hover:translate-y-0'} ${depthTint}`}
                        >
                            {/* The patch of ground the unit stands on. It rides the same
                                layer that scales and dims the sprite, so a deeper line
                                draws smaller shadows at the same time. Held outside the
                                sink's clipping box, so a dying unit fades its shadow
                                instead of dragging it underground with the corpse. */}
                            <span
                                aria-hidden="true"
                                className={`pointer-events-none absolute bottom-0 inset-x-0 mx-auto rounded-[50%] blur-[3px] transition-opacity motion-reduce:transition-none ${isDying ? 'opacity-0' : flying ? 'opacity-40' : ''}`}
                                style={{
                                    height: `${DEPTH_SHADOW_HEIGHT_PX[shadowRank]}px`,
                                    width: `${DEPTH_SHADOW_WIDTH_PERCENT[shadowRank]}%`,
                                    backgroundColor: `rgba(0,0,0,${DEPTH_SHADOW_ALPHA[shadowRank]})`,
                                    ...(birth
                                        ? { animation: `combat-enter-shadow ${ARENA_BIRTH_MS}ms ease-out backwards ${birth.delayMs}ms` }
                                        : entering
                                            ? { animation: `combat-enter-shadow ${ARENA_ENTER_MS}ms ease-out backwards ${enterDelay}ms` }
                                            : {}),
                                    transitionDuration: `${DEATH_SINK_MS}ms`,
                                    ...(isDying ? { transitionDelay: `${defeatDelay}ms` } : {}),
                                }}
                            />
                            {/* Whose turn it is, pinned over the acting unit's head. The
                                icon is sized by font-size: `MiscIcon` draws at `1em`. */}
                            {isActive && (
                                <SelectorIcon className="absolute bottom-full left-1/2 z-10 mb-1 -translate-x-1/2 text-xs text-galatime-ink sm:text-sm" />
                            )}
                            {/*
                             * The ground line: the sprite is clipped at its own base - the
                             * very line the health meter hangs from - so a defeated unit
                             * sinks out of sight instead of sliding across the board.
                             *
                             * `transition-transform` is required, not cosmetic. Tailwind v4
                             * compiles `translate-y-*` to the `translate` property, so a
                             * `transform`-only transition list leaves the sink un-animated
                             * - it snapped down and only the fade played. `translate-y-full`
                             * is exactly one sprite height, i.e. a small move that ends fully
                             * underground; the sink starts on the death beat (after the
                             * attack) and takes `ARENA_DEATH_SINK_MS` with no hold.
                             */}
                            <div
                                className={`relative overflow-hidden transition-transform duration-300 ease-out motion-reduce:transition-none ${outlineClass}`}
                                style={clipStyle}
                            >
                                <div
                                    onTransitionEnd={isDying ? reportGone : undefined}
                                    className={`${animationsEnabled ? 'transition-transform ease-in motion-reduce:transition-none motion-reduce:translate-y-0' : ''} ${isDying ? 'translate-y-full' : ''}`}
                                    style={animationsEnabled
                                        ? {
                                            transitionDuration: `${DEATH_SINK_MS}ms`,
                                            ...(isDying ? { transitionDelay: `${defeatDelay}ms` } : {}),
                                        }
                                        : undefined}
                                >
                                    {/* A sprite resolved from the opposite facing is drawn
                                        flipped, so a character never walks backwards. The
                                        mirror sits on its own span, leaving the sink's
                                        translate and the row's scale untouched. */}
                                    <span
                                        className="block"
                                        data-unit-sprite=""
                                        style={{
                                            transform: spriteMirrored ? 'scaleX(-1)' : undefined,
                                            filter: spriteFilter && spriteFilter !== 'none' ? spriteFilter : undefined,
                                        }}
                                    >
                                        {entity.spriteUrl ? (
                                            <CommonImage
                                                src={entity.spriteUrl}
                                                alt={entity.name}
                                                className="combat-sprite-box"
                                                /* 32px combat sprites sit in the standard box; rendering 3x
                                                   larger and letting the browser reduce it keeps every source
                                                   pixel the same width (the plain box scale does not). */
                                                supersample={3}
                                            />
                                        ) : (
                                            <UnknownIcon className="h-8 w-8 text-galatime-lineStrong sm:h-16 sm:w-16" />
                                        )}
                                    </span>
                                </div>
                                {/* The element-tinted flash of the blow, clipped to the sprite. */}
                                {flashTint && (
                                    <span
                                        aria-hidden="true"
                                        className="pointer-events-none absolute inset-0"
                                        style={{
                                            backgroundColor: flashTint,
                                            mixBlendMode: 'screen',
                                            animation: `combat-flash 340ms ease-out ${at(ARENA_IMPACT_MS + (hit?.delayMs ?? 0))}ms both`,
                                        }}
                                    />
                                )}
                                {/* A heal warms the sprite instead of striking it: the same
                                    clipped wash, in the health-gain colour. */}
                                {healFlash && (
                                    <span
                                        aria-hidden="true"
                                        className="pointer-events-none absolute inset-0 bg-galatime-stats-gain-health"
                                        style={{
                                            mixBlendMode: 'screen',
                                            animation: `combat-heal 560ms ease-out ${at(ARENA_IMPACT_MS + (hit?.delayMs ?? 0))}ms both`,
                                        }}
                                    />
                                )}
                                {/* Buffs and debuffs get their own colour and motion: a
                                    lavender swell for a buff, a crimson dim for a debuff.
                                    Heal keeps the green wash above. */}
                                {buffBeat && (
                                    <span
                                        aria-hidden="true"
                                        className="pointer-events-none absolute inset-0 bg-galatime-accent"
                                        style={{
                                            mixBlendMode: 'screen',
                                            animation: `combat-buff-wash 640ms ease-out ${at(buffBeat.startMs)}ms both`,
                                        }}
                                    />
                                )}
                                {debuffBeat && (
                                    <span
                                        aria-hidden="true"
                                        className="pointer-events-none absolute inset-0 bg-galatime-error"
                                        style={{
                                            mixBlendMode: 'screen',
                                            animation: `combat-debuff-wash 640ms ease-out ${at(debuffBeat.startMs)}ms both`,
                                        }}
                                    />
                                )}
                            </div>
                            {/* A lavender barrier hugs the sprite while the unit braces:
                                it pulses on the defend beat and stays faintly lit while the
                                defend flag lasts until the unit's next turn. */}
                            {(defendAnim !== undefined || defending) && (
                                <span
                                    aria-hidden="true"
                                    data-combat-defend=""
                                    className={`combat-sprite-barrier pointer-events-none absolute left-1/2 top-0 z-30 -translate-x-1/2 border-game border-galatime-accent bg-galatime-primary/10 shadow-[0_0_10px_rgba(197,180,233,0.35)] ${defendAnim ? '' : 'opacity-80'}`}
                                    style={defendAnim
                                        ? { animation: `combat-defend-barrier ${ARENA_DEFEND_MS}ms ease-out ${at(defendAnim.startMs)}ms both` }
                                        : undefined}
                                />
                            )}
                            {/* A shield ring on a unit that threw damage back. */}
                            {reflected && (
                                <span
                                    aria-hidden="true"
                                    className="combat-sprite-box pointer-events-none absolute left-1/2 top-0 z-40 -translate-x-1/2 border-game border-galatime-stats-manaTo"
                                    style={{ animation: `combat-shield 460ms ease-out ${at(ARENA_IMPACT_MS)}ms both` }}
                                />
                            )}
                            {/* The buff/debuff that just landed (or was resisted), centred
                                over the sprite so it never collides with the rising number.
                                Its outline carries the element it came from, like the chip. */}
                            {statusBeats.length > 0 || defendAnim ? (
                                <span className="pointer-events-none absolute left-full top-0 z-40 flex flex-col items-start gap-0.5 pl-1">
                                    {defendAnim !== undefined && (
                                        <span
                                            data-combat-status="buff"
                                            data-combat-status-kind="defend"
                                            className="inline-flex items-center gap-1 whitespace-nowrap border-game border-black/60 bg-galatime-background/90 px-1 py-0.5 font-pixel text-2xs uppercase tracking-[0.06em] text-galatime-accent"
                                            style={{
                                                animation: `combat-defend-badge ${ARENA_DEFEND_MS}ms ease-out ${at(defendAnim.startMs)}ms both`,
                                            }}
                                        >
                                            <DefendIcon className="h-2.5 w-2.5 shrink-0" />
                                            <span>{t('combat.defendChip')}</span>
                                        </span>
                                    )}
                                    {statusBeats.map((beat, index) => {
                                        const showIcon = !beat.resisted && !beat.flight && beat.tone !== 'neutral';
                                        return (
                                            <span
                                                key={`${beat.unitId}-${beat.label ?? beat.tone}-${index}`}
                                                data-combat-status={beat.tone}
                                                data-combat-status-kind={beat.flight ? 'flight' : beat.resisted ? 'resist' : beat.tone}
                                                className={`inline-flex items-center gap-1 whitespace-nowrap border-game border-black/60 bg-galatime-background/90 px-1 py-0.5 font-pixel text-2xs uppercase tracking-[0.06em] ${STATUS_TONE_TEXT[beat.tone]}`}
                                                style={{
                                                    borderColor: beat.elementId ? elementTint(beat.elementId) : undefined,
                                                    animation: `${statusAnimation(beat)} ${statusDuration(beat)}ms ease-out ${at(beat.startMs)}ms both`,
                                                }}
                                            >
                                                {showIcon && (beat.tone === 'buff'
                                                    ? <BuffTypeIcon className="h-2.5 w-2.5 shrink-0" />
                                                    : <DebuffTypeIcon className="h-2.5 w-2.5 shrink-0" />)}
                                                <span>
                                                    {beat.resisted
                                                        ? t('combat.resist')
                                                        : beat.label ?? t(`combat.${beat.tone === 'buff' ? 'statusBuff' : beat.tone === 'debuff' ? 'statusDebuff' : 'statusNeutral'}`)}
                                                </span>
                                            </span>
                                        );
                                    })}
                                </span>
                            ) : null}
                            {/* Out of the flow so revealing or hiding it never nudges the
                                sprite: the ground line must not move when the pointer does. A
                                defeated unit is not drawn at all: its health no longer decides
                                anything, and an empty bar over an empty slot is just noise. */}
                            {showDetails && !isDefeated && (isFocused || isActive || revealHealth || arenaReveal) && Number.isFinite(entity.currentHp) && entity.currentHp! >= 0 && Number.isFinite(entity.maxHp) && entity.maxHp! > 0 && (
                                <div className="pointer-events-none absolute left-1/2 top-full z-40 -translate-x-1/2 pt-1">
                                    <div className="flex flex-col items-center gap-0.5 border-game border-galatime-lineStrong bg-black/75 px-1 py-0.5">
                                        <span className="text-2xs leading-none tracking-[0.12em] text-galatime-ink">
                                            {entity.name}
                                        </span>
                                        <CombatFormationHealthMeter
                                            className="w-12 sm:w-16"
                                            entityName={entity.name}
                                            current={entity.currentHp!}
                                            max={entity.maxHp!}
                                            previewDamage={isFocused && preview?.kind === 'damage' ? preview.hpDelta : 0}
                                            previewHeal={isFocused && preview?.kind === 'heal' ? -preview.hpDelta : 0}
                                        />
                                    </div>
                                </div>
                            )}
                            {/* What the blow cost, or gave back, rising above the sprite
                                (never over the face). A direct hit speaks first and carries
                                its element orb; an ambient tick (DoT, regen, upkeep) is
                                drawn smaller to the unit's right and never shakes it. */}
                            {hitBeats.slice(0, 2).map((beat, index) => {
                                const elementId = beat.kind === 'damage' && beat.isHit ? beat.elementId : null;
                                // A flurry prints one number per blow: each carries its own
                                // damage and its own moment on the screen.
                                const blows = beat.blows.length > 0 ? beat.blows : [beat.amount];

                                return (
                                    <span
                                        key={`${beat.targetId}-${beat.kind}-${beat.ambient}-${index}`}
                                        data-combat-number={beat.ambient ? `${beat.kind}-ambient` : beat.kind}
                                        className={`pointer-events-none absolute z-50 ${beat.ambient
                                            ? 'left-full top-1/2 flex -translate-y-1/2 flex-col items-start gap-0.5 pl-1'
                                            : 'left-1/2 flex -translate-x-1/2 flex-row items-center gap-1'}`}
                                        style={beat.ambient ? undefined : { bottom: `calc(100% + ${4 + index * 24}px)` }}
                                    >
                                        {blows.map((amount, blowIndex) => (
                                            /* One animated group per blow: the element orb rides the
                                                same rise-and-fade as the digits, so it never lingers
                                                behind after the number has gone. */
                                            <span
                                                key={blowIndex}
                                                className="flex flex-row items-center gap-1"
                                                style={{
                                                    animation: `${numberAnimation(beat)} 760ms ease-out ${at(ARENA_IMPACT_MS + beat.delayMs + blowIndex * ARENA_MULTI_HIT_STAGGER_MS)}ms both`,
                                                }}
                                            >
                                                {/* The attack's element, always readable: it is what
                                                    tells the player what just hit them. It rides the
                                                    first blow, the others carry the number alone. */}
                                                {elementId && blowIndex === 0 && (
                                                    <ElementIcon id={elementId} className="h-4 w-4 shrink-0 sm:h-5 sm:w-5" />
                                                )}
                                                <span
                                                    className={`block whitespace-nowrap font-pixel font-bold leading-none tabular-nums ${beat.ambient ? 'text-2xs' : 'text-2xs sm:text-sm'} ${
                                                        !beat.isHit || beat.blocked || beat.immune
                                                            ? 'text-galatime-ink'
                                                            : beat.kind === 'heal'
                                                                ? 'text-galatime-stats-gain-health'
                                                                : beat.ambient
                                                                    ? 'text-galatime-stats-damage'
                                                                    : damageNumberTone(beat.multiplier)
                                                    }`}
                                                    style={beat.ambient ? AMBIENT_NUMBER_STYLE : FLOATING_NUMBER_STYLE}
                                                >
                                                    {numberText(beat, amount, {
                                                        miss: t('combat.miss'),
                                                        evade: t('combat.evade'),
                                                        blocked: t('combat.blocked'),
                                                        immune: t('combat.immune'),
                                                    })}
                                                </span>
                                            </span>
                                        ))}
                                    </span>
                                );
                            })}
                        </div>
                    </div>
                </div>

                {/* While an action has been picked, the unit carries how well its element
                    lands. How much health that costs plays out on the bar below. Both are
                    fighting-tooltip readings: with the setting off, a target is chosen
                    without the damage maths being spelled out. */}
                {showDetails && isTargetable && preview?.kind === 'damage' && (
                    <span
                        className={`pointer-events-none absolute -right-1 -top-1 z-40 rounded-sm px-1.5 font-pixel text-2xs font-bold ${effectivenessChip(preview.elementMultiplier)}`}
                        style={{
                            // The chip colour alone is not enough with ranged multipliers
                            // (a `x1` owns near-black, a `x0.65` near-white), so the number
                            // itself carries a dark outline: the stroke paints beneath the
                            // fill, keeping the digits crisp on every rung of the ladder.
                            color: '#EAE9F2',
                            WebkitTextStroke: '3px rgba(0,0,0,0.9)',
                            paintOrder: 'stroke fill',
                            textShadow: '0 2px 4px rgba(0,0,0,0.7)',
                        }}
                    >
                        {multiplierLabel(preview.elementMultiplier)}
                    </span>
                )}
            </button>

            {isFocused && typeof document !== 'undefined' && (
                <EntityTooltip
                    anchorReference={anchorReference}
                    tooltipId={tooltipId}
                    entity={entity}
                    side={side}
                    showDetails={showDetails}
                    onPointerEnter={handleTooltipPointerEnter}
                    onPointerLeave={handleTooltipPointerLeave}
                />
            )}
        </>
    );
}

function areFormationEntityPropsEqual(
    prev: CombatFormationEntityProps,
    next: CombatFormationEntityProps,
): boolean {
    const prevRecord = prev as unknown as Record<string, unknown>;
    const nextRecord = next as unknown as Record<string, unknown>;
    for (const key in prevRecord) {
        if (key === 'stepFrom' || key === 'birth') continue;
        if (prevRecord[key] !== nextRecord[key]) return false;
    }
    for (const key in nextRecord) {
        if (!(key in prevRecord)) return false;
    }
    const prevStep = prev.stepFrom;
    const nextStep = next.stepFrom;
    if ((prevStep === undefined) !== (nextStep === undefined)) return false;
    if (prevStep && nextStep && (prevStep.dx !== nextStep.dx || prevStep.dy !== nextStep.dy)) {
        return false;
    }
    const prevBirth = prev.birth;
    const nextBirth = next.birth;
    if ((prevBirth === undefined) !== (nextBirth === undefined)) return false;
    if (prevBirth && nextBirth
        && (prevBirth.dx !== nextBirth.dx
            || prevBirth.dy !== nextBirth.dy
            || prevBirth.delayMs !== nextBirth.delayMs)) {
        return false;
    }
    return true;
}

export const CombatFormationEntity = memo(CombatFormationEntityBase, areFormationEntityPropsEqual);
