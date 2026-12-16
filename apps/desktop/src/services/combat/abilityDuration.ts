/**
 * Lifetime of an effect an ability applies.
 *
 * Shared by every action that writes a status (`add_status`, `modify_stat`,
 * `prevent_action`), so a duration authored under `action.duration` or at the
 * ability's top level means the same thing everywhere.
 */

import type { AbilityDefinition } from '../../types/AbilityType';

export interface AbilityEffectDuration {
    /** Turns (or rounds) the effect lasts, or `null` for "until it is cleared". */
    turns: number | null;
    /** Which clock the countdown follows. */
    unit: 'turn' | 'round';
}

/**
 * Lifetime of the effect the ability applies.
 *
 * `instant`, `until_death`, `until_battle_end` and `permanent` all read as
 * `null`: they outlive the unit that owns them, and death clears its effects
 * anyway. `action.duration` wins over the ability's own `duration`. A `rounds`
 * duration ticks at the round boundary, so it keeps the status alive for whole
 * rounds however many turns its bearer gets.
 */
export function abilityEffectDuration(definition: AbilityDefinition): AbilityEffectDuration {
    const duration = definition.action.duration ?? definition.duration;
    if (duration?.type !== 'turns' && duration?.type !== 'rounds') {
        return { turns: null, unit: 'turn' };
    }

    const value = Math.round(duration.value ?? 0);
    return {
        turns: value > 0 ? value : 1,
        unit: duration.type === 'rounds' ? 'round' : 'turn',
    };
}

/** Turns the effect lasts, or `null` for "until it is cleared". */
export function abilityEffectTurns(definition: AbilityDefinition): number | null {
    return abilityEffectDuration(definition).turns;
}
