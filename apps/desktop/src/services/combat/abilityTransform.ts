/**
 * Transform action.
 *
 * Replaces the unit in place with another entity. The new form keeps the unit's
 * id, side, line and slot — the fight's turn queue still refers to the same unit
 * — and starts on the same fraction of its health.
 *
 * A stat overlay the old form carried (Survival recruitment upgrades and wave
 * scaling, generated-unit stats) is inherited proportionally, so the new form
 * keeps the same percentage bonuses over its own base stats.
 *
 * Effects and immunities are NOT carried over: the transformation is a new body,
 * and its abilities (including a transform back) start from scratch, so a soul
 * that flips forms gets a full cycle before it flips again.
 */

import type { AbilityDefinition } from '../../types/AbilityType';
import type { CombatState, CombatStats, CombatUnit } from '../../types/CombatType';
import { readString } from '../../utils/combatUtils';
import { readAbilityEntityTarget } from './abilityFactory';
import { abilityNotFired } from './abilityResult';
import type { AbilityActionResult } from './abilityResult';
import { unitHpFraction } from './effectResolver';
import { buildCombatStats } from './unitFactory';
import { getUnitBlueprint, instantiateUnit } from './unitBlueprint';
import type { UnitBlueprint } from './unitBlueprint';

type InheritedStatKey =
    | 'maxHp'
    | 'maxMana'
    | 'maxStamina'
    | 'physicalAttack'
    | 'magicalAttack'
    | 'physicalDefense'
    | 'magicalDefense'
    | 'speed';

const INHERITED_STAT_KEYS: readonly InheritedStatKey[] = [
    'maxHp',
    'maxMana',
    'maxStamina',
    'physicalAttack',
    'magicalAttack',
    'physicalDefense',
    'magicalDefense',
    'speed',
];

const INHERITED_MODIFIER_KEYS = ['accuracy', 'evasion', 'critChance'] as const;

/**
 * The uniform multiplier every base stat was scaled by, or `null` when the
 * overlay is not a single scale (e.g. Survival's enemy scaling that leaves
 * mana/stamina alone, or a flat bonus). The anchor is the largest base stat so
 * a single rounded pixel of it distorts the recovered scale the least.
 */
function uniformOverlayScale(
    unit: CombatUnit,
    sourceBase: CombatStats,
): number | null {
    let anchor: InheritedStatKey | null = null;
    for (const key of INHERITED_STAT_KEYS) {
        if (sourceBase[key] <= 0) continue;
        if (anchor === null || sourceBase[key] > sourceBase[anchor]) anchor = key;
    }
    if (anchor === null) return null;

    const scale = unit.stats[anchor] / sourceBase[anchor];
    if (!Number.isFinite(scale) || scale <= 0) return null;

    for (const key of INHERITED_STAT_KEYS) {
        const base = sourceBase[key];
        const live = unit.stats[key];
        if (base <= 0) {
            if (live !== base) return null;
            continue;
        }
        const expected = Math.max(key === 'maxHp' ? 1 : 0, Math.round(base * scale));
        if (Math.abs(live - expected) > 1) return null;
    }

    return scale;
}

/**
 * Re-applies the old form's stat overlay over the target form's base stats.
 *
 * A uniform overlay (Survival's +5% per recruit upgrade) is recovered as one
 * multiplier and applied to the target's base, keeping the upgrade percentage
 * exact. Per-stat overlays fall back to each stat's own ratio. Without an
 * overlay the ratio is 1 and the target simply uses its own base stats.
 */
function inheritedStatOverlay(
    unit: CombatUnit,
    targetBlueprint: UnitBlueprint,
): Partial<CombatStats> | undefined {
    const sourceBlueprint = getUnitBlueprint(unit.entityId, unit.entityType);
    if (!sourceBlueprint) return undefined;

    const sourceBase = buildCombatStats(sourceBlueprint.entity);
    const targetBase = buildCombatStats(targetBlueprint.entity);
    const overlay: Partial<CombatStats> = {};
    const uniformScale = uniformOverlayScale(unit, sourceBase);

    for (const key of INHERITED_STAT_KEYS) {
        const sourceValue = sourceBase[key];
        const liveValue = unit.stats[key];
        const targetValue = targetBase[key];
        const next = uniformScale !== null
            ? targetValue * uniformScale
            : sourceValue > 0
                ? targetValue * (liveValue / sourceValue)
                : targetValue + (liveValue - sourceValue);
        overlay[key] = Math.max(key === 'maxHp' ? 1 : 0, Math.round(next));
    }

    for (const key of INHERITED_MODIFIER_KEYS) {
        const delta = unit.stats[key] - sourceBase[key];
        if (delta !== 0) overlay[key] = targetBase[key] + delta;
    }

    return overlay;
}

/** Parameters: `entity_id`, `entity_type` and an optional display `name`. */
export function transformUnit(
    state: CombatState,
    unit: CombatUnit,
    definition: AbilityDefinition,
): AbilityActionResult {
    const target = readAbilityEntityTarget(definition);
    if (!target) return abilityNotFired();

    const blueprint = getUnitBlueprint(target.entityId, target.entityType);
    if (!blueprint) return abilityNotFired();

    const hpRatio = unitHpFraction(unit);
    const name = readString(definition.action.parameters?.name, '') || undefined;
    const stats = inheritedStatOverlay(unit, blueprint);

    const replacement = instantiateUnit(blueprint, {
        id: unit.id,
        side: unit.side,
        line: unit.line,
        slot: unit.slot,
        isPlayerControlled: unit.isPlayerControlled,
        isProtagonist: unit.isProtagonist,
        name,
        hpRatio,
        stats,
    });

    const index = state.units.findIndex((candidate) => candidate.id === unit.id);
    if (index >= 0) state.units[index] = replacement;

    return {
        fired: true,
        targetIds: [replacement.id],
        replaced: true,
        events: [{
            type: 'unit_transformed',
            unitId: replacement.id,
            entityId: replacement.entityId,
            name: replacement.name,
        }],
    };
}
