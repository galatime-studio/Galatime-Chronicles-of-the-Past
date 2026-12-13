/**
 * Boss fight mechanics.
 *
 * A boss mechanic belongs to the fight, not to the boss's action list: it opens
 * on health thresholds and changes the battlefield without the boss spending a
 * turn. Kelly's fight is the first user — she calls in a minion wave and retreats
 * behind it at 65% and again at 35% health.
 *
 * The definition is authored on the entity YAML (`kelly.yaml`) under a `boss:`
 * block, so any character can be given one without touching the encounter data.
 */

export interface BossMechanicMinion {
    /** File id in `data/entities/characters` or `data/entities/mobs`. */
    entityId: string;
    entityType: 'character' | 'mob';
    /** How many copies join the wave. */
    count: number;
}

export interface BossMechanicPhase {
    /** Health fraction (`0…1`) the boss must fall to before this phase opens. */
    threshold: number;
    /** Units that stand between the boss and the party while it is phased. */
    minions: BossMechanicMinion[];
}

export interface BossMechanicData {
    /** Optional authored id; the cache key is the entity type and id. */
    id?: string;
    /**
     * Max-HP percent the boss recovers at every round boundary.
     *
     * Authored as a percentage (`0.5` = half a percent), so the value stays
     * readable when a boss is retuned.
     */
    regenPercentPerRound?: number;
    /** Thresholds from the highest to the lowest; the next one opens each time. */
    phases: BossMechanicPhase[];
}

/** Whether the boss is fighting or has stepped behind its minion wave. */
export type BossPhaseRuntimeState = 'engaged' | 'phased';

/** Live boss mechanic state kept on {@link CombatState}. */
export interface CombatBossPhaseState {
    /** The unit that owns the mechanic. */
    unitId: string;
    /** Cache key of the authored definition (`character:kelly`). */
    mechanicId: string;
    /** Index of the threshold the boss is currently working through. */
    phaseIndex: number;
    state: BossPhaseRuntimeState;
    /** Encounter scale applied to this fight's wave minions (`1` = authored stats). */
    summonScale?: number;
}
