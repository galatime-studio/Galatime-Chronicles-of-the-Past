/**
 * Initiative and turn progression.
 *
 * Turn frequency is proportional to speed. Every living unit banks its speed at
 * the start of a round; a turn costs {@link SPEED_PER_TURN} points, so a unit
 * with speed 60 acts three times while one with speed 20 acts once. What a unit
 * does not spend carries into the next round, so a speed that does not divide
 * evenly still keeps its edge.
 *
 * The result is a *queue*, not a roster: a unit that acts several times appears
 * several times in {@link CombatState.order}, and its turns are spread evenly
 * through the round so a fast unit interleaves with a slow one instead of
 * running its turns back to back.
 *
 * Nothing here is random — a fight replays identically from the same roster.
 */

import { EXTRA_TURN_RATIO, SPEED_PER_TURN } from '../../constants/CombatConstants';
import type { CombatState, CombatTurnGauges, CombatUnit } from '../../types/CombatType';
import { effectiveStats } from './effectResolver';

/** One scheduled turn, and where in the round it falls. */
interface QueuedTurn {
    unitId: string;
    /** Fraction of the round at which the turn happens, in `[0, 1)`. */
    position: number;
    unit: CombatUnit;
}

/** A round's turn queue, plus the speed each unit banks towards the next one. */
export interface TurnOrderPlan {
    /** Unit ids in the order they act; a faster unit repeats. */
    order: string[];
    /** Speed left over per unit, to be spent in the following round. */
    gauges: CombatTurnGauges;
}

/**
 * Builds the turn queue for one round from the units still standing.
 *
 * Every living unit acts at least once. Extra turns are earned based on
 * {@link SPEED_PER_TURN} and {@link EXTRA_TURN_RATIO}: with ratio `2`, a unit
 * needs twice the base to earn a second turn; with ratio `3`, it needs three
 * times the base, and so on. Exact ties resolve towards the player (allies,
 * front line, lower slot) so a round is reproducible.
 */
export function planTurnOrder(
    units: readonly CombatUnit[],
    gauges: CombatTurnGauges = {},
): TurnOrderPlan {
    const living = units.filter((unit) => unit.status === 'alive');
    const banked: CombatTurnGauges = {};
    const queued: QueuedTurn[] = [];

    for (const unit of living) {
        const total = (gauges[unit.id] ?? 0) + Math.max(0, effectiveStats(unit).speed);
        const base = SPEED_PER_TURN;
        const ratio = Math.max(1, EXTRA_TURN_RATIO);

        let turns = 1;
        if (base > 0) {
            if (ratio <= 1) {
                turns = Math.max(1, Math.floor(total / base));
            } else if (ratio === 2) {
                turns = Math.max(1, Math.floor(total / base));
            } else {
                // ratio > 2: first turn at base, each additional turn needs base * ratio^(k)
                // e.g. ratio 3 => turn 2 needs 60, turn 3 needs 180
                if (total < base * ratio) {
                    turns = 1;
                } else {
                    turns = 1;
                    let threshold = base;
                    while (true) {
                        threshold *= ratio;
                        if (total < threshold) break;
                        turns += 1;
                        if (turns > 20) break; // safety
                    }
                }
            }
        }

        // Keep gauge behavior consistent: carry over remainder relative to base cost
        if (base > 0) {
            if (ratio === 2 || ratio <= 1) {
                banked[unit.id] = Math.max(0, total - turns * base);
            } else {
                // For ratio > 2, carry over from the last threshold reached
                let cost = base;
                for (let i = 1; i < turns; i += 1) cost += base * ratio ** i;
                banked[unit.id] = Math.max(0, total - cost);
            }
        } else {
            banked[unit.id] = 0;
        }

        for (let turn = 0; turn < turns; turn += 1) {
            // Evenly spread turns, so multiple turns of a fast unit surround the
            // single turn of a slow one rather than bunching up at the start.
            queued.push({ unitId: unit.id, position: (turn + 0.5) / turns, unit });
        }
    }

    queued.sort((a, b) => {
        if (a.position !== b.position) return a.position - b.position;

        // Same moment in the round: the faster unit goes first, then the stable
        // battle order keeps the sequence reproducible.
        const speed = effectiveStats(b.unit).speed - effectiveStats(a.unit).speed;
        if (speed !== 0) return speed;
        if (a.unit.side !== b.unit.side) return a.unit.side === 'allies' ? -1 : 1;
        if (a.unit.line !== b.unit.line) return a.unit.line === 'front' ? -1 : 1;
        if (a.unit.slot !== b.unit.slot) return a.unit.slot - b.unit.slot;
        return a.unit.id.localeCompare(b.unit.id);
    });

    return { order: applyTurnOffsets(queued.map((turn) => turn.unitId), living), gauges: banked };
}

/**
 * How many places a unit's place in the order is pushed by its live effects.
 *
 * A `turn_offset` effect moves the unit one place forward or back in the
 * queue: positive is earlier, negative is later.
 */
function turnOffsetOf(unit: CombatUnit): number {
    return unit.effects.reduce((sum, effect) => sum + (effect.turnOffset ?? 0), 0);
}

/**
 * Applies the turn offsets to the queue.
 *
 * The offset moves the unit's *first* turn in the round, which is the one the
 * order speaks about: a unit pushed back acts later, a unit pulled forward
 * acts sooner.
 */
function applyTurnOffsets(order: string[], units: readonly CombatUnit[]): string[] {
    const result = [...order];

    for (const unit of units) {
        const offset = turnOffsetOf(unit);
        if (offset === 0) continue;

        const index = result.indexOf(unit.id);
        if (index < 0) continue;

        result.splice(index, 1);
        const target = Math.min(Math.max(index + offset, 0), result.length);
        result.splice(target, 0, unit.id);
    }

    return result;
}

/**
 * Whether the unit has already acted in the current round.
 *
 * The queue speaks in slots: every occurrence of the unit's id before the
 * current slot is a turn it has already taken, repeated turns included.
 */
export function hasActedThisRound(state: CombatState, unitId: string): boolean {
    return state.order.slice(0, state.turnIndex).includes(unitId);
}

/**
 * The living units that act next, starting from the live slot.
 *
 * The queue is a list of slots, not a roster: a fast unit appears more than
 * once, and a unit that fell keeps its slots until the round is replanned. The
 * current slot is `turnIndex`, never a lookup by id — the first occurrence of a
 * unit may already be spent.
 *
 * When the current round's tail cannot fill `limit`, the window continues into
 * the next round using the same planner the wrap itself will call. Only the
 * units still alive are projected, so a strip never fills up with placeholders
 * just because the current round is nearly over.
 */
export function upcomingTurnIds(state: CombatState, limit: number): string[] {
    if (limit <= 0) return [];

    const living = state.units.filter((unit) => unit.status === 'alive');
    if (living.length === 0) return [];

    const livingById = new Map(living.map((unit) => [unit.id, unit]));
    const queue = state.order.length > 0 ? state.order : living.map((unit) => unit.id);
    const startIndex = Math.min(Math.max(state.turnIndex, 0), Math.max(queue.length - 1, 0));
    const ids: string[] = [];

    for (let index = startIndex; index < queue.length && ids.length < limit; index += 1) {
        const unitId = queue[index];
        if (!livingById.has(unitId)) continue;
        ids.push(unitId);
    }

    if (ids.length < limit) {
        const nextRound = planTurnOrder(state.units, state.turnGauges);
        for (const unitId of nextRound.order) {
            if (ids.length >= limit) break;
            ids.push(unitId);
        }
    }

    return ids;
}

/**
 * Pushes the unit's next turn this round back through the live queue.
 *
 * The unit's first upcoming occurrence after the current slot is lifted out
 * and reinserted `slots` places later, clamped to the round's end; a unit with
 * no pending turn stays put. Returns how many places the turn actually moved.
 */
export function postponeUnitTurn(state: CombatState, unitId: string, slots: number): number {
    if (slots <= 0) return 0;

    const index = state.order.findIndex((id, position) => position > state.turnIndex && id === unitId);
    if (index < 0) return 0;

    state.order.splice(index, 1);
    const target = Math.min(state.order.length, index - 1 + slots);
    state.order.splice(target, 0, unitId);
    return target - (index - 1);
}

export interface TurnAdvance {
    /** Queue for the round the next unit acts in. */
    order: string[];
    /** Banked speed after the round that just ended. */
    gauges: CombatTurnGauges;
    turnIndex: number;
    round: number;
    /** The unit whose turn is starting, or `null` when nobody can act. */
    unit: CombatUnit | null;
    /** `true` when a new round was planned to reach `unit`. */
    wrapped: boolean;
}

/**
 * Finds the next living unit, planning a fresh round when the queue runs out.
 *
 * Defeated units are skipped wherever they sit in the queue; a round that ends
 * with survivors is replanned from whoever is left, counting their banked speed.
 */
export function advanceTurnIndex(state: CombatState): TurnAdvance {
    let turnIndex = state.turnIndex;
    let round = state.round;
    let order = state.order;
    let gauges = state.turnGauges;
    let wrapped = false;

    // One step per queued turn, plus one so a full round can still roll over.
    for (let step = 0; step <= state.order.length; step += 1) {
        turnIndex += 1;

        if (turnIndex >= order.length) {
            round += 1;
            wrapped = true;
            const plan = planTurnOrder(state.units, gauges);
            order = plan.order;
            gauges = plan.gauges;
            turnIndex = 0;
        }

        if (order.length === 0) break;

        const unit = state.units.find((candidate) => candidate.id === order[turnIndex]) ?? null;
        if (unit && unit.status === 'alive') {
            return { order, gauges, turnIndex, round, unit, wrapped };
        }
    }

    return { order, gauges, turnIndex, round, unit: null, wrapped };
}
