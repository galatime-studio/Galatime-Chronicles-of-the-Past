/**
 * React snapshots of the live combat state.
 *
 * The combat service mutates its state in place, so the UI needs a new outer
 * object to re-render. Cloning every unit on every step also broke memoization
 * down the tree: unchanged units arrived as new objects and their HUD entity
 * adapters re-ran. This snapshot keeps the previous copy of any unit whose
 * presentation-relevant fields did not change, so memoized entities and
 * formation adapters can skip them.
 */

import type { CombatEffectInstance, CombatState, CombatUnit } from '../../../../types/CombatType';

/**
 * Fields of a live status that can change while it stays on a unit.
 *
 * Everything else on the instance describes the authored clause and is fixed
 * at creation; comparing references plus this compact fingerprint avoids
 * walking/styling all ~80 fields of every effect on every snapshot.
 */
function deltaKey(delta: CombatEffectInstance['buff']): string {
    if (!delta) return '';
    let key = '';
    const record = delta as unknown as Record<string, number>;
    for (const stat in record) key += stat + '=' + record[stat] + ',';
    return key;
}

function effectDynamicKey(effect: CombatEffectInstance): string {
    const buff = deltaKey(effect.buff);
    const debuff = deltaKey(effect.debuff);
    const statMultipliers = deltaKey(effect.statMultipliers);
    return [
        effect.effectId,
        effect.sourceId,
        effect.statusEffect ?? '',
        effect.elementId ?? '',
        effect.turns ?? '',
        effect.durationUnit,
        effect.stacks,
        effect.chargeMax ?? '',
        effect.shieldRemaining ?? '',
        effect.shieldHitsRemaining ?? '',
        effect.polarity,
        effect.damagePerTurn,
        effect.healPercentOfMax ?? '',
        effect.appliedTurnCount ?? '',
        effect.hasTicked ? 1 : 0,
        effect.projectileReroll?.used ?? '',
        effect.chant?.charges ?? '',
        effect.chant?.targetId ?? '',
        effect.runeStore?.stored ?? '',
        effect.runeReturn?.stored ?? '',
        effect.cleanseOnHeal?.triggers ?? '',
        effect.suspend?.deferredStatuses?.length ?? '',
        effect.untargetable ? 1 : 0,
        effect.invulnerable ? 1 : 0,
        buff,
        debuff,
        statMultipliers,
    ].join('|');
}

/** Presentation-relevant fingerprint of one live unit. */
function unitPresentationKey(unit: CombatUnit): string {
    const weapon = unit.weapon;
    const key = [
        unit.id,
        unit.status,
        unit.side,
        unit.line,
        unit.slot,
        unit.currentHp,
        unit.currentMana,
        unit.currentStamina,
        unit.defending ? 1 : 0,
        unit.isPlayerControlled ? 1 : 0,
        unit.isProtagonist ? 1 : 0,
        unit.name,
        unit.entityId ?? '',
        unit.entityType ?? '',
        unit.elementIds.join(','),
        Object.values(unit.stats).join(','),
        unit.flags ? JSON.stringify(unit.flags) : '',
        unit.cooldowns ? JSON.stringify(unit.cooldowns) : '',
        unit.resourceIdleTurns ?? 0,
        unit.resourceSpentSinceTurnStart
            ? JSON.stringify(unit.resourceSpentSinceTurnStart)
            : '',
        weapon
            ? `${weapon.name}|${weapon.type}|${weapon.durability}|${weapon.ammo ?? ''}|${weapon.indestructible ? 1 : 0}`
            : '',
        unit.actions.length,
        unit.abilities.length,
    ].join('|');

    if (unit.effects.length === 0) return key;
    let effectsKey = key;
    for (const effect of unit.effects) {
        effectsKey += '|e:' + effectDynamicKey(effect);
    }
    return effectsKey;
}

interface SnapshotUnitMeta {
    key: string;
    unit: CombatUnit;
    effectRefs: readonly CombatEffectInstance[];
    actionsRef: CombatUnit['actions'];
    actionsLength: number;
    abilitiesRef: CombatUnit['abilities'];
    elementIdsRef: CombatUnit['elementIds'];
}

function unitEffectsReplaced(meta: SnapshotUnitMeta, unit: CombatUnit): boolean {
    if (meta.effectRefs.length !== unit.effects.length) return true;
    for (let index = 0; index < meta.effectRefs.length; index += 1) {
        if (meta.effectRefs[index] !== unit.effects[index]) return true;
    }
    return false;
}

const snapshotMeta = new WeakMap<CombatState, Map<string, SnapshotUnitMeta>>();

/**
 * Copies the live state for React, reusing the previous snapshot unit object
 * whenever its presentation-relevant fields are unchanged.
 */
export function snapshotCombatState(previous: CombatState | null, live: CombatState): CombatState {
    const previousMeta = previous ? snapshotMeta.get(previous) : undefined;
    const meta = new Map<string, SnapshotUnitMeta>();
    const units = live.units.map((unit) => {
        const key = unitPresentationKey(unit);
        const prior = previousMeta?.get(unit.id);
        if (prior
            && prior.key === key
            && !unitEffectsReplaced(prior, unit)
            && prior.actionsRef === unit.actions
            && prior.actionsLength === unit.actions.length
            && prior.abilitiesRef === unit.abilities
            && prior.elementIdsRef === unit.elementIds) {
            meta.set(unit.id, prior);
            return prior.unit;
        }
        const copy = { ...unit };
        meta.set(unit.id, {
            key,
            unit: copy,
            effectRefs: [...unit.effects],
            actionsRef: unit.actions,
            actionsLength: unit.actions.length,
            abilitiesRef: unit.abilities,
            elementIdsRef: unit.elementIds,
        });
        return copy;
    });

    // Hold lanes are mutated in place when a wave deploys (splice + push). Copy
    // their containers so the previous snapshot keeps the pre-deploy roster.
    const holdLanes = live.holdLanes?.map((lane) => ({
        ...lane,
        units: [...lane.units],
    }));
    const snapshot = {
        ...live,
        units,
        ...(holdLanes === undefined ? {} : { holdLanes }),
    };
    snapshotMeta.set(snapshot, meta);
    return snapshot;
}
