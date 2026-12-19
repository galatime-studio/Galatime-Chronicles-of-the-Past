/**
 * Turns the events of one resolved combat step into an ordered choreography.
 *
 * The backend resolves an action in a single call and hands back both the new state and
 * the events it produced, so the arena cannot watch the fight unfold on its own. This
 * module is the missing narration: it reads those events once and describes *what* to
 * show, in the order the backend reported it, leaving `CombatEncounter` to decide *when*
 * the state swaps and the components to draw each beat.
 *
 * The sequence carries an explicit timeline (`animations`): typed beats with a start and a
 * duration, laid out one after another with a short gap. An attack finishes before the
 * death it caused, the death before the ability the death triggered, the ability before a
 * lane change, and so on.
 */

import {
    ARENA_ANIMATION_GAP_MS,
    ARENA_BIRTH_MS,
    ARENA_BIRTH_STAGGER_MS,
    ARENA_DEFEND_MS,
    ARENA_DEATH_SINK_MS,
    ARENA_DEATH_STAGGER_MS,
    ARENA_ENTER_MS,
    ARENA_ENTER_STAGGER_MS,
    ARENA_FLIGHT_MS,
    ARENA_HIT_STAGGER_MS,
    ARENA_HOLD_ADVANCE_MS,
    ARENA_HOLD_DEPLOY_MS,
    ARENA_IMPACT_MS,
    ARENA_MULTI_HIT_STAGGER_MS,
    ARENA_QUIET_TOTAL_MS,
    ARENA_REST_MS,
    ARENA_SETTLE_MS,
    ARENA_SHAKE_RATIO,
    ARENA_STATUS_MS,
    ARENA_STATUS_STAGGER_MS,
    ARENA_STEP_MS,
    ARENA_STEP_STAGGER_MS,
    ARENA_TICK_MS,
    ARENA_TOTAL_MS,
    ARENA_TRANSFORM_MS,
    ARENA_TRANSFORM_STAGGER_MS,
} from '../../../../constants/CombatAnimationConstants';
import type { CombatEvent, CombatSide, CombatState, CombatUnit } from '../../../../types/CombatType';
import { isMarkerOnlyStatusEffect } from '../../../../services/combat/effectResolver';

/** One unit taking damage or being healed, already totalled per source. */
export interface ArenaHit {
    targetId: string;
    /** Damage dealt (positive) or health restored, already resolved. */
    amount: number;
    kind: 'damage' | 'heal';
    /** `false` when the blow missed; the reaction is then a "MISS", not a number. */
    isHit: boolean;
    /**
     * A shield, ward or intercept swallowed the whole blow.
     *
     * The target did lose nothing, but printing `0` reads like a bug: the arena
     * says `BLOCKED` so the layer that took the hit is visible.
     */
    blocked?: boolean;
    /** The target is immune to this damage, so the hit lands for nothing. */
    immune?: boolean;
    /**
     * The blow was dodged rather than merely off target.
     *
     * A dodge has its own reaction: the unit slips aside, while an accuracy miss
     * only drifts a MISS past an unmoving sprite.
     */
    evaded: boolean;
    /** Element of the action, for the flash/spark tint. */
    elementId: string | null;
    /** Element efficacy (`x0`…`x1.6`), read by the damage number's colour. */
    multiplier: number;
    /** The hit brought the target to 0. */
    fatal: boolean;
    /**
     * How many individual blows this entry stands for.
     *
     * A multi-hit action rolls once and reports its strike count.
     */
    hits: number;
    /**
     * Damage of each blow, in blow order.
     *
     * A flurry is drawn blow by blow: the arena rattles the target once per blow
     * and prints that blow's own number, so the player reads how many hits landed
     * and what each one was worth.
     */
    blows: number[];
    /**
     * The reaction waits this long after the impact.
     *
     * Consecutive targets of one action are staggered so the numbers do not all
     * appear on the same frame.
     */
    delayMs: number;
    /**
     * A health tick that did not come from a direct action: a damage-over-time,
     * a regen, an upkeep or an item. Drawn smaller, without a knockback or sparks.
     */
    ambient: boolean;
}

/** A status effect landing on a unit, or being shrugged off. */
export interface ArenaStatusBeat {
    unitId: string;
    label: string | null;
    /** How the effect reads: a buff, a debuff, or neither. */
    tone: 'buff' | 'debuff' | 'neutral';
    /** Element the effect came from, for the label's outline. */
    elementId: string | null;
    /** The target resisted the effect; the label says so instead of naming it. */
    resisted: boolean;
    /** The applied effect made the unit untargetable: the flight animation. */
    flight: boolean;
    /** When the status animation starts, in ms from the start of the sequence. */
    startMs: number;
}

/** Damage thrown back at the unit that dealt it. */
export interface ArenaReflectBeat {
    unitId: string;
    amount: number;
}

/**
 * A unit born out of a corpse.
 *
 * A death-triggered summon (a slime splitting, a tree bursting into flowerlings) does
 * not pop in with the blow: it is born after the body has sunk, emerging from the spot
 * the corpse left and travelling to its own post.
 */
export interface ArenaBirth {
    unitId: string;
    /** The unit that died and left the spot this birth starts from. */
    sourceId: string;
    /** Delay after the source death's beat began. */
    delayMs: number;
}

/** Every kind of beat the ordered choreography can hold. */
export type ArenaAnimationType =
    /** The actor's lunge and the blows it lands. */
    | 'attack'
    /** The actor braces: a barrier rises around it with a DEFEND badge. */
    | 'defend'
    /** The actor rests: its sprite squashes and stretches vertically. */
    | 'rest'
    /** A positive status effect landing on a unit. */
    | 'buff'
    /** A negative status effect landing on a unit. */
    | 'debuff'
    /** A neutral effect, or one the target resisted. */
    | 'status'
    /** An effect tick (DoT, regen, upkeep) draining or restoring health. */
    | 'tick'
    /** Harpy's Skyward Shelter: the unit climbs out of reach. */
    | 'flight'
    /** A defeated unit sinking out of the board. */
    | 'death'
    /** A death split (slime split): the brood born out of the corpse. */
    | 'birth'
    /** A summon arriving beside its living summoner (e.g. the tree's flowerling). */
    | 'summon'
    /** A soul transformation (the ___ Soul inversion). */
    | 'transform'
    /** A unit re-placing itself after its battle line changed. */
    | 'laneSwitch'
    /** A waiting hold lane stepping onto the field. */
    | 'holdDeploy'
    /** The next waiting lane sliding forward in the hold strip. */
    | 'holdAdvance';

/** One scheduled animation of the sequence. */
export interface ArenaAnimation {
    type: ArenaAnimationType;
    /** Start of the animation, in ms from the start of the sequence. */
    startMs: number;
    durationMs: number;
    /** Units the beat is about. */
    unitIds: string[];
}

/** Everything one resolved step should show on the board. */
export interface ArenaSequence {
    /** Monotonic id, so a component can tell one sequence from the next. */
    id: number;
    actorId: string | null;
    actorName: string | null;
    actionName: string | null;
    /** When the blow lands, in ms from the start of the sequence. */
    impactAtMs: number;
    /** When the whole sequence is over and the next turn may begin. */
    totalMs: number;
    /** The ordered animation list, in backend event order. */
    animations: ArenaAnimation[];
    hits: ArenaHit[];
    statuses: ArenaStatusBeat[];
    defeated: string[];
    reflected: ArenaReflectBeat[];
    summoned: string[];
    transformed: string[];
    /** Summons born out of a corpse this step, in event order. */
    births: ArenaBirth[];
    /**
     * Units whose battle line changed this step.
     *
     * The rear line steps up into an emptied front slot when the front one is wiped, and
     * a movement effect can re-place a unit outright. The node remounts into its new row
     * when the state swaps, so the row hands the entrance animation its part.
     */
    stepped: string[];
    /** Hold lanes that stepped onto the field this step, grouped by semantic side. */
    holdDeployed: Array<{ side: CombatSide; unitIds: string[] }>;
    /** Units of the next waiting lane sliding into the first hold lane's spot. */
    holdAdvanced: string[];
    /** The board should jolt: a fatal blow, or one that took a huge share of a health pool. */
    shake: boolean;
}

/** The element of an action, read off whichever unit still carries it. */
function findActionElement(units: readonly CombatUnit[], actionId: string): string | null {
    for (const unit of units) {
        const action = unit.actions.find((candidate) => candidate.id === actionId);
        if (action) return action.elementId || null;
    }
    return null;
}

/**
 * How one applied effect reads once the new state is in place.
 *
 * The event names the effect but not its tone; the instance carries the derived
 * polarity and the element, so the label can be drawn in the same colours as the
 * status chips already are.
 */
function findAppliedEffect(
    units: readonly CombatUnit[],
    unitId: string,
    effectId: string,
): {
    tone: ArenaStatusBeat['tone'];
    elementId: string | null;
    label: string | null;
    markerOnly: boolean;
    untargetable: boolean;
} {
    const effect = units
        .find((unit) => unit.id === unitId)
        ?.effects.find((candidate) => candidate.effectId === effectId);

    if (!effect) {
        return { tone: 'neutral', elementId: null, label: null, markerOnly: false, untargetable: false };
    }

    return {
        tone: effect.polarity === 'positive' ? 'buff' : effect.polarity === 'negative' ? 'debuff' : 'neutral',
        elementId: effect.elementId,
        label: effect.statusEffect,
        // A drain rider has nothing to announce: the health it moved was already
        // shown as a heal on the caster.
        markerOnly: isMarkerOnlyStatusEffect(effect),
        // The boss phase lock is also untargetable but warded in place: only a
        // plain untargetable status (Skyward Shelter) lifts the unit off the ground.
        untargetable: effect.untargetable === true && effect.invulnerable !== true,
    };
}

/** A status beat before the scheduler gives it a start time. */
type StatusDraft = Omit<ArenaStatusBeat, 'startMs'>;

/** One event-level beat kept in encounter order while the timeline is laid out. */
type OrderedRecord =
    | { kind: 'status'; beat: StatusDraft }
    | { kind: 'tick'; hit: ArenaHit }
    | { kind: 'death'; unitId: string }
    | { kind: 'summon'; unitId: string; sourceId: string }
    | { kind: 'transform'; unitId: string }
    | { kind: 'laneSwitch'; unitId: string }
    | { kind: 'holdDeploy'; unitIds: string[] }
    | { kind: 'holdAdvance' };

/** How consecutive records are coalesced into one group of the same animation kind. */
function groupKeyOf(record: OrderedRecord, defeated: ReadonlySet<string>): string {
    switch (record.kind) {
        case 'summon':
            return defeated.has(record.sourceId) ? 'birth' : 'summon';
        case 'holdAdvance':
            return 'holdAdvance';
        default:
            return record.kind;
    }
}

/** The animation type a status beat carries. */
function statusAnimationType(beat: StatusDraft): ArenaAnimationType {
    if (beat.flight) return 'flight';
    if (beat.resisted) return 'status';
    if (beat.tone === 'buff') return 'buff';
    if (beat.tone === 'debuff') return 'debuff';
    return 'status';
}

/**
 * Builds the choreography for one resolved step.
 *
 * Returns `null` when the step has nothing to show — an empty event list, or events that
 * only move bookkeeping (a turn starting, a cooldown ticking) — in which case the caller
 * applies the new state immediately instead of waiting on an animation.
 */
export function buildArenaSequence(
    id: number,
    events: readonly CombatEvent[],
    state: CombatState,
): ArenaSequence | null {
    const actionUsed = events.find((event) => event.type === 'action_used');

    // Direct blows are merged per target: a chain or splash can land more than one
    // `attack_resolved` on the same unit, and the board should print one total, not
    // one number per hop. Ambient ticks (DoT, regen, upkeep) are kept apart so they
    // never borrow the action's element colour.
    const directHitsMap = new Map<string, ArenaHit>();
    const ambientHits = new Map<string, ArenaHit>();
    const records: OrderedRecord[] = [];
    const defeated: string[] = [];
    const defeatedSet = new Set<string>();
    const reflected: ArenaReflectBeat[] = [];
    const holdDeployed: Array<{ side: CombatSide; unitIds: string[] }> = [];
    const holdDeployedSides: CombatSide[] = [];
    const holdAdvanced: string[] = [];
    const seenSummons = new Set<string>();
    const seenTransforms = new Set<string>();
    const seenSteps = new Set<string>();
    let shake = false;

    const pushDirectHit = (
        key: string,
        hit: Omit<ArenaHit, 'delayMs' | 'ambient'>,
    ) => {
        const existing = directHitsMap.get(key);
        if (!existing) {
            directHitsMap.set(key, { ...hit, hits: hit.isHit ? hit.hits : 0, delayMs: 0, ambient: false });
            return;
        }

        existing.amount += hit.amount;
        existing.isHit = existing.isHit || hit.isHit;
        existing.evaded = existing.evaded || hit.evaded;
        existing.blocked = (existing.blocked ?? false) || (hit.blocked ?? false);
        existing.immune = (existing.immune ?? false) || (hit.immune ?? false);
        existing.fatal = existing.fatal || hit.fatal;
        // A missed hop still produces a resolution; it must not count as a blow.
        existing.hits += hit.isHit ? hit.hits : 0;
        // The blows keep their own numbers: a hop that lands on an already-struck
        // unit adds one more impact to the same flurry.
        existing.blows = [...existing.blows, ...hit.blows];
    };

    for (const event of events) {
        switch (event.type) {
            case 'attack_resolved': {
                const { resolution } = event;
                const target = state.units.find((unit) => unit.id === resolution.targetId);
                const maxHp = target?.stats.maxHp ?? 0;
                const fatal = resolution.targetHpAfter <= 0;
                const immune = resolution.immune || resolution.elementMultiplier === 0;
                /** A landed blow that cost no health: a wall, a ward or a full intercept. */
                const blocked = resolution.isHit && resolution.finalDamage <= 0 && !immune;

                if (fatal || (maxHp > 0 && resolution.finalDamage >= maxHp * ARENA_SHAKE_RATIO)) {
                    shake = true;
                }

                pushDirectHit(`damage:${resolution.targetId}`, {
                    targetId: resolution.targetId,
                    amount: resolution.finalDamage,
                    kind: 'damage',
                    isHit: resolution.isHit,
                    blocked,
                    immune,
                    evaded: resolution.evaded === true,
                    elementId: findActionElement(state.units, resolution.actionId),
                    multiplier: resolution.elementMultiplier,
                    fatal,
                    hits: Math.max(1, resolution.hits),
                    blows: resolution.hitDamages.length > 0
                        ? resolution.hitDamages
                        : [resolution.finalDamage],
                });
                break;
            }
            case 'healed': {
                const { resolution } = event;
                pushDirectHit(`heal:${resolution.targetId}`, {
                    targetId: resolution.targetId,
                    amount: resolution.amount,
                    kind: 'heal',
                    isHit: true,
                    evaded: false,
                    elementId: findActionElement(state.units, resolution.actionId),
                    multiplier: 1,
                    fatal: false,
                    hits: 1,
                    blows: [resolution.amount],
                });
                break;
            }
            case 'resource_changed': {
                // Only health is choreographed: the idle mana/stamina curve runs every
                // turn and would bury the board in numbers.
                if (event.resource !== 'hp' || event.previous === event.next) break;

                const amount = Math.abs(event.next - event.previous);
                const kind: ArenaHit['kind'] = event.next < event.previous ? 'damage' : 'heal';
                const fatal = kind === 'damage' && event.next <= 0;
                const key = `${kind}:${event.unitId}`;
                const existing = ambientHits.get(key);

                if (fatal) shake = true;

                if (existing) {
                    existing.amount += amount;
                    existing.fatal = existing.fatal || fatal;
                } else {
                    const ambient: ArenaHit = {
                        targetId: event.unitId,
                        amount,
                        kind,
                        isHit: true,
                        evaded: false,
                        elementId: null,
                        multiplier: 1,
                        fatal,
                        hits: 1,
                        blows: [amount],
                        delayMs: 0,
                        ambient: true,
                    };
                    ambientHits.set(key, ambient);
                    // Effect damage/heal ticks are their own beat in the list, so an
                    // effect killing a unit reads as damage → death → line adjustment.
                    records.push({ kind: 'tick', hit: ambient });
                }
                break;
            }
            case 'effect_applied': {
                const applied = findAppliedEffect(state.units, event.unitId, event.effectId);
                // A drain rider has nothing to announce: the health it moved already
                // showed up as a heal on the caster.
                if (applied.markerOnly) break;

                records.push({
                    kind: 'status',
                    beat: {
                        unitId: event.unitId,
                        label: event.statusEffect ?? applied.label,
                        tone: applied.tone,
                        elementId: applied.elementId,
                        resisted: false,
                        flight: applied.untargetable,
                    },
                });
                break;
            }
            case 'effect_resisted':
                records.push({
                    kind: 'status',
                    beat: {
                        unitId: event.unitId,
                        label: event.statusEffect,
                        tone: 'neutral',
                        elementId: actionUsed?.elementId ?? null,
                        resisted: true,
                        flight: false,
                    },
                });
                break;
            case 'unit_defeated':
                if (!defeatedSet.has(event.unitId)) {
                    defeatedSet.add(event.unitId);
                    defeated.push(event.unitId);
                    records.push({ kind: 'death', unitId: event.unitId });
                }
                break;
            case 'damage_reflected':
                reflected.push({ unitId: event.sourceId, amount: event.amount });
                break;
            case 'unit_summoned':
                if (!seenSummons.has(event.unitId)) {
                    seenSummons.add(event.unitId);
                    records.push({ kind: 'summon', unitId: event.unitId, sourceId: event.sourceId });
                }
                break;
            case 'unit_transformed':
                if (!seenTransforms.has(event.unitId)) {
                    seenTransforms.add(event.unitId);
                    records.push({ kind: 'transform', unitId: event.unitId });
                }
                break;
            case 'unit_line_changed':
                if (!seenSteps.has(event.unitId)) {
                    seenSteps.add(event.unitId);
                    records.push({ kind: 'laneSwitch', unitId: event.unitId });
                }
                break;
            case 'hold_lane_deployed': {
                const existing = holdDeployed.find((group) => group.side === event.side);
                if (existing) {
                    existing.unitIds.push(...event.unitIds.filter((unitId) => !existing.unitIds.includes(unitId)));
                } else {
                    holdDeployed.push({ side: event.side, unitIds: [...event.unitIds] });
                }
                if (!holdDeployedSides.includes(event.side)) holdDeployedSides.push(event.side);
                records.push({ kind: 'holdDeploy', unitIds: [...event.unitIds] });
                break;
            }
            default:
                break;
        }
    }

    // After a lane deploys, the next waiting lane slides into the first hold
    // lane's visible spot. The post-state still lists it off the field. It is a
    // consequence of the deploy, so it sits right after that beat in the list.
    for (const side of holdDeployedSides) {
        const nextLane = (state.holdLanes ?? [])
            .filter((lane) => lane.side === side && lane.units.some((unit) => unit.status === 'alive'))
            .sort((a, b) => a.lane - b.lane)[0];
        if (!nextLane) continue;
        for (const unit of nextLane.units) {
            if (unit.status === 'alive' && !holdAdvanced.includes(unit.id)) {
                holdAdvanced.push(unit.id);
            }
        }
    }
    if (holdAdvanced.length > 0) {
        let insertAfter = -1;
        records.forEach((record, index) => {
            if (record.kind === 'holdDeploy') insertAfter = index;
        });
        records.splice(insertAfter + 1, 0, { kind: 'holdAdvance' });
    }

    // One stagger step per target, in the order the attack reached them. Ambient
    // effect ticks are scheduled as their own records later, so they do not take a
    // slot in the attack's target order.
    const directHits = [...directHitsMap.values()];
    const targetOrder = new Map<string, number>();
    for (const hit of directHits) {
        if (!targetOrder.has(hit.targetId)) targetOrder.set(hit.targetId, targetOrder.size);
    }
    for (const hit of directHits) {
        hit.delayMs = (targetOrder.get(hit.targetId) ?? 0) * ARENA_HIT_STAGGER_MS;
    }

    const hits: ArenaHit[] = [...directHits, ...ambientHits.values()];

    const actorId = actionUsed?.actorId ?? null;
    const actorName = actorId
        ? state.units.find((unit) => unit.id === actorId)?.name ?? null
        : null;

    const worthShowing = actionUsed !== undefined
        || hits.length > 0
        || records.length > 0
        || reflected.length > 0
        || holdAdvanced.length > 0;

    if (!worthShowing) return null;

    // Nothing to react to (a brace, a reposition with no line step): the actor's
    // motion is the whole beat.
    const quiet = hits.length === 0
        && records.length === 0
        && reflected.length === 0
        && holdAdvanced.length === 0;

    // ---- Lay the ordered animation list out on the clock ----------------------
    const animations: ArenaAnimation[] = [];
    const statuses: ArenaStatusBeat[] = [];
    const summoned: string[] = [];
    const transformed: string[] = [];
    const stepped: string[] = [];
    const births: ArenaBirth[] = [];
    const deathStartByUnit = new Map<string, number>();

    const defendAction = actionUsed?.kind === 'defend' && directHits.length === 0;
    const restAction = actionUsed?.kind === 'rest' && directHits.length === 0;
    const hasAttack = directHits.length > 0
        || (actionUsed !== undefined && !defendAction && !restAction);
    let cursorEnd = 0;

    if (defendAction || restAction) {
        const durationMs = defendAction ? ARENA_DEFEND_MS : ARENA_REST_MS;
        animations.push({
            type: defendAction ? 'defend' : 'rest',
            startMs: 0,
            durationMs,
            unitIds: actorId ? [actorId] : [],
        });
        cursorEnd = durationMs;
    } else if (hasAttack) {
        const lastHitDelay = directHits.reduce((latest, hit) => Math.max(
            latest,
            // The last blow of a flurry lands after the stagger of the blows before it,
            // so the beat has to wait for that one as well.
            hit.delayMs + Math.max(0, hit.blows.length - 1) * ARENA_MULTI_HIT_STAGGER_MS,
        ), 0);
        const attackMs = directHits.length > 0
            ? ARENA_IMPACT_MS + lastHitDelay + ARENA_SETTLE_MS
            : ARENA_QUIET_TOTAL_MS;
        animations.push({
            type: 'attack',
            startMs: 0,
            durationMs: attackMs,
            unitIds: actorId ? [actorId] : [],
        });
        cursorEnd = attackMs;
    } else {
        // With no action to animate, the first beat still waits for the state swap.
        cursorEnd = ARENA_IMPACT_MS;
    }

    let recordIndex = 0;
    while (recordIndex < records.length) {
        const key = groupKeyOf(records[recordIndex], defeatedSet);
        let nextIndex = recordIndex + 1;
        while (nextIndex < records.length && groupKeyOf(records[nextIndex], defeatedSet) === key) {
            nextIndex += 1;
        }
        const group = records.slice(recordIndex, nextIndex);
        const groupStart = cursorEnd + ARENA_ANIMATION_GAP_MS;
        let groupEnd = groupStart;

        switch (key) {
            case 'status': {
                const beats = group.filter(
                    (record): record is Extract<OrderedRecord, { kind: 'status' }> => record.kind === 'status',
                );
                beats.forEach((record, index) => {
                    // Only the first four chips are drawn; extra statuses share the
                    // last stagger so they never push the turn further out.
                    const startMs = groupStart + Math.min(index, 3) * ARENA_STATUS_STAGGER_MS;
                    const durationMs = record.beat.flight
                        ? Math.max(ARENA_FLIGHT_MS, ARENA_STATUS_MS)
                        : ARENA_STATUS_MS;
                    statuses.push({ ...record.beat, startMs });
                    animations.push({
                        type: statusAnimationType(record.beat),
                        startMs,
                        durationMs,
                        unitIds: [record.beat.unitId],
                    });
                    groupEnd = Math.max(groupEnd, startMs + durationMs);
                });
                break;
            }
            case 'tick': {
                const ticks = group.filter(
                    (record): record is Extract<OrderedRecord, { kind: 'tick' }> => record.kind === 'tick',
                );
                ticks.forEach((record, index) => {
                    const startMs = groupStart + index * ARENA_HIT_STAGGER_MS;
                    // The entity times ambient numbers from the impact like every hit,
                    // so shift the hit's delay to land it on this later beat.
                    record.hit.delayMs = Math.max(0, startMs - ARENA_IMPACT_MS);
                    animations.push({
                        type: 'tick',
                        startMs,
                        durationMs: ARENA_TICK_MS,
                        unitIds: [record.hit.targetId],
                    });
                    groupEnd = Math.max(groupEnd, startMs + ARENA_TICK_MS);
                });
                break;
            }
            case 'death': {
                const deaths = group.filter(
                    (record): record is Extract<OrderedRecord, { kind: 'death' }> => record.kind === 'death',
                );
                deaths.forEach((record, index) => {
                    const startMs = groupStart + index * ARENA_DEATH_STAGGER_MS;
                    deathStartByUnit.set(record.unitId, groupStart);
                    animations.push({
                        type: 'death',
                        startMs,
                        durationMs: ARENA_DEATH_SINK_MS,
                        unitIds: [record.unitId],
                    });
                    groupEnd = Math.max(groupEnd, startMs + ARENA_DEATH_SINK_MS);
                });
                break;
            }
            case 'birth': {
                const birthsInGroup = group.filter(
                    (record): record is Extract<OrderedRecord, { kind: 'summon' }> => record.kind === 'summon',
                );
                birthsInGroup.forEach((record, index) => {
                    const startMs = groupStart + index * ARENA_BIRTH_STAGGER_MS;
                    const deathStart = deathStartByUnit.get(record.sourceId);
                    births.push({
                        unitId: record.unitId,
                        sourceId: record.sourceId,
                        delayMs: deathStart === undefined ? startMs : startMs - deathStart,
                    });
                    animations.push({
                        type: 'birth',
                        startMs,
                        durationMs: ARENA_BIRTH_MS,
                        unitIds: [record.unitId],
                    });
                    groupEnd = Math.max(groupEnd, startMs + ARENA_BIRTH_MS);
                });
                break;
            }
            case 'summon': {
                const summons = group.filter(
                    (record): record is Extract<OrderedRecord, { kind: 'summon' }> => record.kind === 'summon',
                );
                summons.forEach((record, index) => {
                    const startMs = groupStart + index * ARENA_ENTER_STAGGER_MS;
                    summoned.push(record.unitId);
                    animations.push({
                        type: 'summon',
                        startMs,
                        durationMs: ARENA_ENTER_MS,
                        unitIds: [record.unitId],
                    });
                    groupEnd = Math.max(groupEnd, startMs + ARENA_ENTER_MS);
                });
                break;
            }
            case 'transform': {
                const transforms = group.filter(
                    (record): record is Extract<OrderedRecord, { kind: 'transform' }> => record.kind === 'transform',
                );
                transforms.forEach((record, index) => {
                    const startMs = groupStart + index * ARENA_TRANSFORM_STAGGER_MS;
                    transformed.push(record.unitId);
                    animations.push({
                        type: 'transform',
                        startMs,
                        durationMs: ARENA_TRANSFORM_MS,
                        unitIds: [record.unitId],
                    });
                    groupEnd = Math.max(groupEnd, startMs + ARENA_TRANSFORM_MS);
                });
                break;
            }
            case 'laneSwitch': {
                const steps = group.filter(
                    (record): record is Extract<OrderedRecord, { kind: 'laneSwitch' }> => record.kind === 'laneSwitch',
                );
                steps.forEach((record, index) => {
                    const startMs = groupStart + index * ARENA_STEP_STAGGER_MS;
                    stepped.push(record.unitId);
                    animations.push({
                        type: 'laneSwitch',
                        startMs,
                        durationMs: ARENA_STEP_MS,
                        unitIds: [record.unitId],
                    });
                    groupEnd = Math.max(groupEnd, startMs + ARENA_STEP_MS);
                });
                break;
            }
            case 'holdDeploy': {
                const deployedIds = [...new Set(group.flatMap(
                    (record) => (record.kind === 'holdDeploy' ? record.unitIds : []),
                ))];
                deployedIds.forEach((unitId, index) => {
                    const startMs = groupStart + index * ARENA_STEP_STAGGER_MS;
                    animations.push({
                        type: 'holdDeploy',
                        startMs,
                        durationMs: ARENA_HOLD_DEPLOY_MS,
                        unitIds: [unitId],
                    });
                    groupEnd = Math.max(groupEnd, startMs + ARENA_HOLD_DEPLOY_MS);
                });
                break;
            }
            case 'holdAdvance': {
                const startMs = groupStart;
                animations.push({
                    type: 'holdAdvance',
                    startMs,
                    durationMs: ARENA_HOLD_ADVANCE_MS,
                    unitIds: [...holdAdvanced],
                });
                groupEnd = Math.max(groupEnd, startMs + ARENA_HOLD_ADVANCE_MS);
                break;
            }
            default:
                break;
        }

        cursorEnd = groupEnd;
        recordIndex = nextIndex;
    }

    const totalMs = Math.max(quiet ? ARENA_QUIET_TOTAL_MS : ARENA_TOTAL_MS, cursorEnd);

    return {
        id,
        actorId,
        actorName,
        actionName: actionUsed?.actionName ?? null,
        impactAtMs: ARENA_IMPACT_MS,
        totalMs,
        animations,
        hits,
        statuses,
        defeated,
        reflected,
        summoned,
        transformed,
        births,
        stepped,
        holdDeployed,
        holdAdvanced,
        shake,
    };
}

/** Every beat a unit took in a sequence: the direct hit first, then any ambient tick. */
export function hitsFor(
    sequence: ArenaSequence | null | undefined,
    unitId: string,
): ArenaHit[] {
    if (!sequence) return [];
    return sequence.hits.filter((hit) => hit.targetId === unitId);
}

/** The direct hit a unit took in a sequence, if any (ambient ticks excluded). */
export function hitFor(
    sequence: ArenaSequence | null | undefined,
    unitId: string,
): ArenaHit | undefined {
    return hitsFor(sequence, unitId).find((hit) => !hit.ambient);
}

/**
 * The first scheduled animation of a type (optionally for one unit).
 *
 * Components read their start time from the timeline through this helper instead
 * of rebuilding the arithmetic, so the list stays the single source of timing.
 */
export function findAnimation(
    sequence: ArenaSequence | null | undefined,
    type: ArenaAnimationType,
    unitId?: string,
): ArenaAnimation | undefined {
    if (!sequence) return undefined;
    return sequence.animations.find((animation) => animation.type === type
        && (unitId === undefined || animation.unitIds.includes(unitId)));
}

/** Time to wait after the state swap before a beat starts, clamped at zero. */
export function animationDelayAfterImpact(
    sequence: ArenaSequence | null | undefined,
    animation: ArenaAnimation | undefined,
): number {
    if (!sequence || !animation) return 0;
    return Math.max(0, animation.startMs - sequence.impactAtMs);
}
