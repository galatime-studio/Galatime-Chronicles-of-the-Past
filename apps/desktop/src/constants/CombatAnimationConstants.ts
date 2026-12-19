/**
 * Tunables of the combat arena choreography.
 *
 * One resolved step is narrated as an ordered list of animations, built in the
 * order the backend reported its events. Every animation has a type, a start
 * (in ms from the moment the sequence is handed over) and a duration; a gap
 * separates consecutive animations so the board never plays two beats at once.
 *
 *   t = 0            the action begins: the actor lunges, hits land at IMPACT
 *   t = IMPACT       the state swaps in (health drains, effects appear)
 *   attack → status/death/birth/summon/transform/lane/... in backend order
 *   t = totalMs      the last animation is over and the next turn may begin
 *
 * A death-triggered summon (slime split) is a beat of its own after the death
 * sink; an ordinary summon, a transformation, a line change and status changes
 * all wait for the beat that came before them.
 *
 * The beats are driven from `CombatEncounter` (which swaps the state at IMPACT)
 * and read by the presentation layer, so a single set of numbers keeps the
 * visuals and the turn loop in step.
 */

import { MoveDirection, OutMode, type ISourceOptions } from '@tsparticles/engine';
import type { CombatTimePhase, EffectiveCombatTimePhase } from '../types/CombatType';

/** How long the actor's lunge lasts, forward and back. */
export const ARENA_LUNGE_MS = 320;

/** When the blow lands, i.e. the delay applied to every impact reaction. */
export const ARENA_IMPACT_MS = 140;

/** How long the reactions play after the impact before the next turn is allowed. */
export const ARENA_SETTLE_MS = 760;

/** Total length of one action's choreography when only the actor moves. */
export const ARENA_TOTAL_MS = ARENA_IMPACT_MS + ARENA_SETTLE_MS;

/**
 * Breath between two consecutive animations of the ordered list.
 *
 * The next beat of the choreography only starts once the previous one is over and
 * this gap has passed, so an attack finishes before a death plays, which in turn
 * finishes before the ability it triggered.
 */
export const ARENA_ANIMATION_GAP_MS = 120;

/** Extra delay between consecutive defeated units of the same step. */
export const ARENA_DEATH_STAGGER_MS = 90;

/** How long a soul transformation plays. */
export const ARENA_TRANSFORM_MS = 560;

/** Extra delay between consecutive transforming units of the same step. */
export const ARENA_TRANSFORM_STAGGER_MS = 100;

/** How long an untargetable unit's flight (Skyward Shelter) takes to lift off. */
export const ARENA_FLIGHT_MS = 720;

/**
 * How long a step with nothing to react to is held.
 *
 * A brace or a reposition has no hit to wait for, so the turn is handed on as soon as the
 * actor's motion is done instead of sitting through the full settle.
 */
export const ARENA_QUIET_TOTAL_MS = ARENA_IMPACT_MS + ARENA_LUNGE_MS;

/** How long one unit takes to enter the field: a fade plus a drop onto the ground. */
export const ARENA_ENTER_MS = 480;

/** Extra delay between consecutive entering units of the same event. */
export const ARENA_ENTER_STAGGER_MS = 130;

/**
 * How long the selection contour takes to fade in or out.
 *
 * Mirrors the `sprite-outline-in` / `sprite-outline-out` animations in
 * `styles/globals.css`; the entity keeps the fading class mounted for this long
 * before dropping it from the DOM.
 */
export const ARENA_OUTLINE_FADE_MS = 200;

/**
 * How long a defeated unit takes to sink out of the board.
 *
 * Matches the corpse's `delay-1000` + `duration-700` in `CombatFormationEntity`. The
 * choreography reads it to know when a death-spawned unit may be born.
 */
export const ARENA_DEATH_SINK_MS = 1700;

/**
 * How long a unit born out of a corpse takes to travel from the body's spot to its post.
 */
export const ARENA_BIRTH_MS = 520;

/** Extra delay between two consecutive units born out of the same corpse. */
export const ARENA_BIRTH_STAGGER_MS = 120;

/**
 * When the first birth starts, measured from the impact.
 *
 * A short gap past the sink so the corpse has already been taken off its line: the
 * spot it leaves is where the brood emerges from.
 */
export const ARENA_BIRTH_DELAY_MS = ARENA_DEATH_SINK_MS + ARENA_ANIMATION_GAP_MS;

/** How long a unit takes to re-place itself after its battle line changed. */
export const ARENA_STEP_MS = 460;

/** Extra delay between consecutive line-changed units of the same event. */
export const ARENA_STEP_STAGGER_MS = 110;

/** How long a deployed hold lane takes to run from its waiting lane into the rear line. */
export const ARENA_HOLD_DEPLOY_MS = 620;

/** How long the next hold lane takes to slide into the first hold lane's spot. */
export const ARENA_HOLD_ADVANCE_MS = 480;

/**
 * Extra delay between consecutive targets of the same action.
 *
 * A multi-target blow would otherwise pop every number on the same frame. Staggering
 * them by target reads as a wave travelling across the board, and the health pools
 * still drain together when the state swaps at the impact.
 */
export const ARENA_HIT_STAGGER_MS = 110;

/**
 * The rhythm of a multi-hit blow: the gap between two blows of the same strike.
 *
 * A flurry is one rhythm from beginning to end — the knocks, the numbers and the
 * sparks all step on it. The gap is also how long one knock of the flurry lasts, so
 * the knocks tile instead of overlapping: a knock that started while the previous
 * one was still running would be overridden by it, and the unit would snap back to
 * rest between blows.
 */
export const ARENA_MULTI_HIT_STAGGER_MS = 130;

/**
 * How long the knock of a struck unit lasts.
 *
 * A single blow gets the full knock, the one a reader can follow. A blow of a flurry
 * gets the rhythm instead (`ARENA_MULTI_HIT_STAGGER_MS`): the flurry is read through
 * its numbers, and its knocks are a rattle.
 */
export const ARENA_HIT_MS = 420;

/**
 * How long a dodged unit's slip lasts.
 *
 * Shorter than a knock: the unit leaves the line of the blow and is back before the
 * next beat, so a dodge reads as a movement, not as a stagger.
 */
export const ARENA_EVADE_MS = 380;

/** How long a buff/debuff label lingers over the unit it just landed on. */
export const ARENA_STATUS_MS = 760;

/**
 * How long after the impact the buff/debuff label appears.
 *
 * The damage number owns the first beat: reading the hit, then seeing the status
 * that came with it, is easier to follow than both popping on the same frame.
 */
export const ARENA_STATUS_DELAY_MS = 360;

/** Extra delay between two status labels landing on the same unit. */
export const ARENA_STATUS_STAGGER_MS = 90;

/**
 * Scale of the rear line on the two-row ground plane.
 *
 * Documentation only: the live value is the CSS var `--arena-row-scale` in
 * `styles/globals.css`, so the drawn rows and the step-forward entrance read the
 * same depth out of one number.
 */
export const ARENA_ROW_SCALE_REAR = 0.9;

/** Square particles thrown off by a landed hit. */
export const ARENA_HIT_PARTICLES = 20;

/** Square particles thrown off by a death. */
export const ARENA_DUST_PARTICLES = 30;

/**
 * A single hit this large — as a share of the target's maximum health — shakes the board.
 *
 * A fatal blow always shakes it; this covers the merely enormous.
 */
export const ARENA_SHAKE_RATIO = 0.25;

/**
 * Colour each element's hit flash and spark is tinted with.
 *
 * There is no element palette in the codebase (the element sprites are images), so the
 * tints live here. Anything unknown falls back to white.
 */
export const ELEMENT_TINTS: Record<string, string> = {
    aqua: '#3FB6F0',
    caeli: '#7FE3F0',
    chaos: '#E8556B',
    corporis: '#E0B48A',
    florere: '#5FD08A',
    ignis: '#FF7A2F',
    inanus: '#6A6A80',
    lapis: '#C79A5B',
    lux: '#FFE580',
    spatium: '#6D72CA',
    umbra: '#9B6BE0',
    vetus: '#B0A98F',
    vis: '#D42B42',
};

/** The tint for an element id, or white when it has none. */
export function elementTint(elementId: string | null | undefined): string {
    if (!elementId) return '#FFFFFF';
    return ELEMENT_TINTS[elementId] ?? '#FFFFFF';
}

/**
 * Wash applied to every combat sprite at each band of the day.
 *
 * The arena already paints its own sky and ground; the fighters would otherwise stay
 * lit for noon at midnight. The filter follows the same palette: dawn warms the
 * sprites a little, dusk pushes them toward orange, night cools and darkens them so
 * the moon's light reads. Day needs no wash, so it keeps the untouched sprite.
 */
export const TIME_PHASE_SPRITE_FILTERS: Record<CombatTimePhase, string> = {
    dawn: 'brightness(0.92) sepia(0.16) saturate(1.08) hue-rotate(-8deg)',
    day: 'none',
    dusk: 'brightness(0.84) sepia(0.28) saturate(1.14) hue-rotate(-14deg)',
    night: 'brightness(0.62) saturate(0.7) hue-rotate(14deg)',
};

/** The natural band behind an effective phase (an eclipse keeps its own band). */
export function baseTimePhaseOf(timePhase: EffectiveCombatTimePhase): CombatTimePhase {
    if (timePhase.startsWith('dawn')) return 'dawn';
    if (timePhase.startsWith('dusk')) return 'dusk';
    if (timePhase.startsWith('night')) return 'night';
    return 'day';
}

/** The sprite wash for an effective phase, or `undefined` when there is none to show. */
export function spriteFilterForTimePhase(timePhase: EffectiveCombatTimePhase | undefined): string | undefined {
    if (!timePhase) return undefined;
    return TIME_PHASE_SPRITE_FILTERS[baseTimePhaseOf(timePhase)];
}

/**
 * Base options of the hit sparks.
 *
 * Nothing is emitted on its own (`number.value` is 0): a burst is pushed at the point of
 * impact, in the element's tint, so the same container serves every element without being
 * rebuilt. Kept module-level so its identity never changes — a new options object would
 * make the particle layer tear the container down and rebuild it.
 */
export const ARENA_HIT_SPARK_OPTIONS: ISourceOptions = {
    fullScreen: { enable: false },
    fpsLimit: 60,
    particles: {
        number: { value: 0 },
        shape: { type: 'square' },
        size: { value: { min: 2, max: 5 } },
        opacity: {
            value: { min: 0, max: 1 },
            animation: { enable: true, startValue: 'max', destroy: 'min', speed: 3, sync: false },
        },
        rotate: { value: 0 },
        life: { count: 1, duration: { value: { min: 0.4, max: 0.7 }, sync: true } },
        move: {
            enable: true,
            speed: { min: 2, max: 7 },
            direction: MoveDirection.none,
            outModes: { default: OutMode.destroy },
        },
    },
    interactivity: {
        events: { onHover: { enable: false }, onClick: { enable: false } },
    },
};

/** Base options of the death dust: slower, bigger, and gone before the corpse has sunk. */
export const ARENA_DEATH_DUST_OPTIONS: ISourceOptions = {
    fullScreen: { enable: false },
    fpsLimit: 60,
    particles: {
        number: { value: 0 },
        shape: { type: 'square' },
        paint: { color: { value: '#8A8A96' } },
        size: { value: { min: 2, max: 4 } },
        opacity: {
            value: { min: 0, max: 0.85 },
            animation: { enable: true, startValue: 'max', destroy: 'min', speed: 2, sync: false },
        },
        rotate: { value: 0 },
        life: { count: 1, duration: { value: { min: 0.6, max: 1 }, sync: true } },
        move: {
            enable: true,
            speed: { min: 1, max: 3.5 },
            direction: MoveDirection.none,
            outModes: { default: OutMode.destroy },
        },
    },
    interactivity: {
        events: { onHover: { enable: false }, onClick: { enable: false } },
    },
};
