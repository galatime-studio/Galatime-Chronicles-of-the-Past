/**
 * Status abilities: `add_status`, `remove_status`, `dispel` and `prevent_action`.
 *
 * `add_status` is the reference schema's general-purpose effect — a named status
 * carrying stat changes, a damage-over-time and/or forbidden action kinds. It
 * reuses the skill catalogue's {@link CombatEffectInstance}, so a status applied
 * by an ability and one applied by a skill are the same thing at runtime.
 */

import type { AbilityDefinition, AbilityStacking, AbilityStatusEffect } from '../../types/AbilityType';
import type {
    CombatEffectPolarity,
    CombatStatDelta,
    CombatUnit,
} from '../../types/CombatType';
import { asRecord, ceilCombatValue, readNumber, readString } from '../../utils/combatUtils';
import { abilityEffectDuration } from './abilityDuration';
import { abilityNotFired } from './abilityResult';
import type { AbilityActionResult } from './abilityResult';
import type { EffectAppliedEvent } from './effectResolver';
import {
    clearUnitEffects,
    createStatusEffect,
    dispelEffects,
    findStatusEffect,
} from './effectResolver';

/** Reads `parameters.effects[]` into additive deltas and multipliers. */
function readStatusEffects(raw: unknown, outputMultiplier = 1): {
    buff: CombatStatDelta | null;
    multipliers: CombatStatDelta | null;
} {
    if (!Array.isArray(raw)) return { buff: null, multipliers: null };

    const buff: Record<string, number> = {};
    const multipliers: Record<string, number> = {};

    for (const entry of raw) {
        const effect = asRecord(entry) as AbilityStatusEffect | null;
        if (!effect) continue;

        const stat = readString(effect.stat, '');
        const value = readNumber(effect.value, Number.NaN);
        if (!stat || !Number.isFinite(value)) continue;

        // A multiplicative factor stays as authored; a flat magnitude is the
        // holder's output and is scaled by its weapon (Asclepius Wand).
        if (effect.mode === 'multiply') multipliers[stat] = value;
        else buff[stat] = ceilCombatValue(value * outputMultiplier);
    }

    return {
        buff: Object.keys(buff).length > 0 ? buff : null,
        multipliers: Object.keys(multipliers).length > 0 ? multipliers : null,
    };
}

/** The list of statuses a `remove_status`/`dispel` may look for. */
function readStatusId(definition: AbilityDefinition): string {
    return readString(definition.action.parameters?.status_id, '');
}

/** Reads a non-empty string list out of `parameters`. */
function readStringList(value: unknown): string[] | null {
    if (!Array.isArray(value)) return null;
    const strings = value
        .filter((entry): entry is string => typeof entry === 'string')
        .map((entry) => entry.trim())
        .filter((entry) => entry !== '');
    return strings.length > 0 ? strings : null;
}

/** Everything one status needs; both `add_status` and `prevent_action` build it. */
interface StatusSpec {
    statusId: string;
    label: string;
    turns: number | null;
    durationUnit: 'turn' | 'round';
    buff: CombatStatDelta | null;
    multipliers: CombatStatDelta | null;
    preventActions: string[] | null;
    untargetable: boolean;
    damagePerTurn: number;
    stacks: number;
    stacking: AbilityStacking;
    polarity: CombatEffectPolarity;
    sourceId: string;
}

/** Reads the authored polarity, falling back to what the status actually does. */
function readStatusPolarity(value: unknown, fallback: CombatEffectPolarity): CombatEffectPolarity {
    return value === 'positive' || value === 'negative' || value === 'neutral' ? value : fallback;
}

/**
 * Writes a status onto a unit, honouring `stacking`:
 *
 * - `replace` (the default) overwrites the live status with the new one;
 * - `refresh` keeps it but resets its duration;
 * - `stack` adds a stack and takes the longer of the two durations;
 * - `ignore` leaves a live status completely untouched.
 *
 * Returns the feedback event, or `null` when `ignore` swallowed the write.
 */
function writeStatus(unit: CombatUnit, spec: StatusSpec): EffectAppliedEvent | null {
    const incoming = createStatusEffect({
        effectId: spec.statusId,
        sourceId: spec.sourceId,
        statusEffect: spec.label,
        turns: spec.turns,
        durationUnit: spec.durationUnit,
        buff: spec.buff,
        statMultipliers: spec.multipliers,
        polarity: spec.polarity,
        preventActions: spec.preventActions,
        untargetable: spec.untargetable,
        damagePerTurn: spec.damagePerTurn,
        stacks: spec.stacks,
        canStack: spec.stacking === 'stack',
    });

    const active = findStatusEffect(unit, spec.statusId);
    const index = active ? unit.effects.indexOf(active) : -1;
    let written = incoming;

    if (index < 0) {
        unit.effects.push(incoming);
    } else if (spec.stacking === 'ignore') {
        return null;
    } else if (spec.stacking === 'refresh') {
        written = { ...unit.effects[index], turns: incoming.turns };
        unit.effects[index] = written;
    } else if (spec.stacking === 'stack') {
        const current = unit.effects[index];
        const longest = Math.max(current.turns ?? incoming.turns ?? 0, incoming.turns ?? 0);
        written = {
            ...incoming,
            stacks: current.stacks + incoming.stacks,
            turns: longest > 0 ? longest : null,
        };
        unit.effects[index] = written;
    } else {
        unit.effects[index] = incoming;
    }

    return {
        type: 'effect_applied',
        unitId: unit.id,
        effectId: spec.statusId,
        statusEffect: spec.label,
        turns: written.turns,
    };
}

/** Applies a status to each target that accepted it. */
function applyStatusToTargets(
    targets: readonly CombatUnit[],
    definition: AbilityDefinition,
    overrides: Partial<StatusSpec> = {},
    outputMultiplier = 1,
): AbilityActionResult {
    const statusId = overrides.statusId ?? readStatusId(definition);
    if (!statusId) return abilityNotFired();

    const parameters = definition.action.parameters ?? {};
    const { buff, multipliers } = readStatusEffects(parameters.effects, outputMultiplier);
    const duration = abilityEffectDuration(definition);

    const merged: Omit<StatusSpec, 'polarity'> = {
        statusId,
        label: readString(parameters.status_label, '') || statusId,
        turns: duration.turns,
        durationUnit: duration.unit,
        buff,
        multipliers,
        preventActions: readStringList(parameters.prevent_actions),
        untargetable: parameters.untargetable === true,
        damagePerTurn: Math.max(0, readNumber(parameters.damage_per_turn, 0)),
        stacks: Math.max(1, Math.round(readNumber(parameters.stacks, 1))),
        stacking: definition.action.stacking ?? 'replace',
        sourceId: definition.id,
        ...overrides,
    };

    // A status is a gift when it buffs and a curse when it hurts or forbids; the
    // author may override that through `parameters.polarity`.
    const spec: StatusSpec = {
        ...merged,
        polarity: readStatusPolarity(
            parameters.polarity,
            merged.damagePerTurn > 0 || merged.preventActions ? 'negative' : merged.buff ? 'positive' : 'neutral',
        ),
    };

    const events: EffectAppliedEvent[] = [];
    const targetIds: string[] = [];

    for (const target of targets) {
        const applied = writeStatus(target, spec);
        if (!applied) continue;
        events.push(applied);
        targetIds.push(target.id);
    }

    if (targetIds.length === 0) return abilityNotFired();
    return { fired: true, targetIds, events, appliedEffectIds: [statusId] };
}

/** `parameters.status_id` + `effects[]` + `prevent_actions[]` + `damage_per_turn`. */
export function addStatusAbility(
    targets: readonly CombatUnit[],
    definition: AbilityDefinition,
    outputMultiplier = 1,
): AbilityActionResult {
    return applyStatusToTargets(targets, definition, {}, outputMultiplier);
}

/**
 * `parameters.actions[]` — a status whose only job is to forbid action kinds.
 *
 * It is an `add_status` under the hood, so `silenced` from `prevent_action` and
 * `silenced` from an authored `add_status` are enforced by the same check.
 */
export function preventActionAbility(
    targets: readonly CombatUnit[],
    definition: AbilityDefinition,
): AbilityActionResult {
    const actions = readStringList(definition.action.parameters?.actions);
    if (!actions) return abilityNotFired();

    return applyStatusToTargets(targets, definition, {
        statusId: readStatusId(definition) || definition.id,
        preventActions: actions,
    });
}

/** `parameters.status_id` — drops that status wherever it is live on the target. */
export function removeStatusAbility(
    targets: readonly CombatUnit[],
    definition: AbilityDefinition,
): AbilityActionResult {
    const statusId = readStatusId(definition);
    if (!statusId) return abilityNotFired();

    const events: AbilityActionResult['events'] = [];
    const targetIds: string[] = [];

    for (const target of targets) {
        const removed = dispelEffects(target, { statusId });
        if (removed.length === 0) continue;

        events.push(...removed);
        targetIds.push(target.id);
    }

    if (targetIds.length === 0) return abilityNotFired();
    return { fired: true, targetIds, events };
}

/** Strips every status effect from each target. */
export function dispelAbility(targets: readonly CombatUnit[]): AbilityActionResult {
    const events: AbilityActionResult['events'] = [];
    const targetIds: string[] = [];

    for (const target of targets) {
        const removed = clearUnitEffects(target);
        if (removed.length === 0) continue;

        events.push(...removed);
        targetIds.push(target.id);
    }

    if (targetIds.length === 0) return abilityNotFired();
    return { fired: true, targetIds, events };
}
