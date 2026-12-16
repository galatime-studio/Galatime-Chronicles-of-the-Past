/**
 * Per-decision board index for the AI.
 *
 * A decision scores dozens of candidates against the same battlefield without
 * mutating it, yet every consideration rebuilds the same lookups: a
 * `unitsById` map per `candidateTargetUnits` call, `effectiveStats` for every
 * unit it touches, `legalTargetIds` per threat read and the same prevented-kind
 * scan. This index computes each of those once per decision (and shares itself
 * into the attacker-derived contexts the threat model builds) and lives in a
 * WeakMap keyed by the context, which is fresh per turn — so nothing leaks
 * between turns.
 */

import type { AiDecisionContext } from '../../../types/AiType';
import type {
    CombatAction,
    CombatState,
    CombatStats,
    CombatUnit,
} from '../../../types/CombatType';
import { preventedActionKinds } from '../effectResolver';
import { createBoardView, type BoardView } from '../boardView';
import { legalTargetIds as resolveLegalTargetIds } from '../targetResolver';

export interface AiBoardIndex extends BoardView {
    legalTargetIds(actor: CombatUnit, action: CombatAction): readonly string[];
    preventedKindsOf(unit: CombatUnit): readonly string[];
}

function buildIndex(state: CombatState): AiBoardIndex {
    const view = createBoardView(state);
    const legalTargetsByAction = new Map<string, readonly string[]>();
    const preventedKindsByUnit = new WeakMap<CombatUnit, readonly string[]>();

    return {
        ...view,
        legalTargetIds(actor, action) {
            const key = `${actor.id}::${action.id}`;
            const cached = legalTargetsByAction.get(key);
            if (cached) return cached;
            const targets = resolveLegalTargetIds(state, actor, action);
            legalTargetsByAction.set(key, targets);
            return targets;
        },
        preventedKindsOf(unit) {
            const cached = preventedKindsByUnit.get(unit);
            if (cached) return cached;
            const kinds = preventedActionKinds(unit);
            preventedKindsByUnit.set(unit, kinds);
            return kinds;
        },
    };
}

const indexCache = new WeakMap<AiDecisionContext, AiBoardIndex>();

/** The board index of a decision context, built on first use. */
export function boardIndexOf(context: AiDecisionContext): AiBoardIndex {
    const cached = indexCache.get(context);
    if (cached) return cached;
    const index = buildIndex(context.state);
    indexCache.set(context, index);
    return index;
}

/** Lets an attacker-derived context reuse the parent's board index (same state). */
export function shareBoardIndex(target: AiDecisionContext, source: AiDecisionContext): void {
    indexCache.set(target, boardIndexOf(source));
}

/** Convenience: the cached effective stats of a unit inside this decision. */
export function statsOf(context: AiDecisionContext, unit: CombatUnit): CombatStats {
    return boardIndexOf(context).statsOf(unit);
}
