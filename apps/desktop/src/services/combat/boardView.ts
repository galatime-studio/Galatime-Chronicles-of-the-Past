/**
 * Read-only indexed view of a battlefield snapshot.
 *
 * A single decision, preview pass or resolution loop repeatedly looks up the
 * same units and their effective stats without mutating the state in between.
 * Building this view once avoids re-scanning `state.units` and re-folding
 * statuses per lookup; callers must not reuse it across a mutation pass.
 */

import type { CombatState, CombatStats, CombatUnit } from '../../types/CombatType';
import { effectiveStats } from './effect/effectQuery';

export interface BoardView {
    readonly state: CombatState;
    readonly unitsById: ReadonlyMap<string, CombatUnit>;
    unit(id: string): CombatUnit | undefined;
    units(ids: readonly string[]): CombatUnit[];
    statsOf(unit: CombatUnit): CombatStats;
}

/** Builds a read-only view over one state snapshot. */
export function createBoardView(state: CombatState): BoardView {
    const unitsById = new Map<string, CombatUnit>();
    for (const unit of state.units) unitsById.set(unit.id, unit);

    const statsByUnit = new WeakMap<CombatUnit, CombatStats>();

    return {
        state,
        unitsById,
        unit(id) {
            return unitsById.get(id);
        },
        units(ids) {
            const result: CombatUnit[] = [];
            for (const id of ids) {
                const unit = unitsById.get(id);
                if (unit) result.push(unit);
            }
            return result;
        },
        statsOf(unit) {
            const cached = statsByUnit.get(unit);
            if (cached) return cached;
            const stats = effectiveStats(unit);
            statsByUnit.set(unit, stats);
            return stats;
        },
    };
}
