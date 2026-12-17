/**
 * Boss-fight mechanics.
 *
 * A boss mechanic is not an ability: the boss never spends a turn on it. It is
 * authored on the entity (`boss:` in the YAML), prepared when the fight starts
 * and then watched by the turn pipeline. When the boss falls to a threshold it
 * steps behind a minion wave — untargetable, invulnerable and unable to act —
 * and returns to the front line once that summoned wave is gone. The wave, not
 * the encounter's escorts, is the shield: the phase turns on the bodies it
 * called in.
 *
 * The health floor set here is what makes the sequence reliable: damage is
 * clamped at the next threshold, so a burst cannot skip a phase and kill the
 * boss through the wave it was supposed to call in.
 */

import { MAX_UNITS_PER_LINE } from '../../constants/CombatConstants';
import type { CombatEvent, CombatState, CombatUnit } from '../../types/CombatType';
import type {
    BossMechanicData,
    BossMechanicMinion,
    BossMechanicPhase,
    CombatBossPhaseState,
} from '../../types/BossMechanicType';
import { asRecord, clamp, readNumber, readString } from '../../utils/combatUtils';
import { findSummonPlacement, uniqueUnitId } from './abilitySummon';
import {
    createStatusEffect,
    effectiveStats,
    healResource,
    unitHpFraction,
} from './effectResolver';
import { unitsInLine } from './positionRules';
import { buildCombatStats } from './unitFactory';
import { getUnitBlueprint, instantiateUnit, loadUnitBlueprint, preloadAbilityBlueprints } from './unitBlueprint';
import type { UnitBlueprint } from './unitBlueprint';

/** Authored definitions keyed by `${entityType}:${entityId}`. */
const mechanicCache = new Map<string, BossMechanicData>();

/** The action kinds a phased boss is barred from using. */
const PHASED_PREVENTED_ACTIONS = [
    'skill',
    'weapon',
    'defend',
    'rest',
    'flee',
    'inventory',
    'switch_line',
];

function mechanicKey(unit: Pick<CombatUnit, 'entityId' | 'entityType'>): string {
    return `${unit.entityType}:${unit.entityId}`;
}

/**
 * Reads the tolerant `boss:` block an entity may carry.
 *
 * Thresholds must be fractions between 0 and 1 and are kept highest first, so
 * the first wave opens at 65% and the second at 35% regardless of YAML order.
 * Malformed minions are skipped; a block with no usable phase is ignored.
 */
function parseBossMechanic(raw: unknown): BossMechanicData | null {
    const record = asRecord(raw);
    if (!record) return null;

    const rawPhases = Array.isArray(record.phases) ? record.phases : [];
    const phases: BossMechanicPhase[] = [];

    for (const rawPhase of rawPhases) {
        const phaseRecord = asRecord(rawPhase);
        if (!phaseRecord) continue;

        const threshold = readNumber(phaseRecord.threshold, 0);
        if (!(threshold > 0 && threshold < 1)) continue;

        const minions: BossMechanicMinion[] = [];
        const rawMinions = Array.isArray(phaseRecord.minions) ? phaseRecord.minions : [];
        for (const rawMinion of rawMinions) {
            const minionRecord = asRecord(rawMinion);
            if (!minionRecord) continue;

            // Authored YAML uses snake_case (`entity_id`); encounter overrides
            // arrive as typed `BossMechanicMinion` objects in camelCase.
            const entityId = readString(minionRecord.entity_id ?? minionRecord.entityId, '').trim();
            if (!entityId) continue;

            const rawEntityType = minionRecord.entity_type ?? minionRecord.entityType;
            const entityType = readString(rawEntityType, 'mob').trim().toLowerCase() === 'character'
                ? 'character'
                : 'mob';
            const count = Math.max(1, Math.round(readNumber(minionRecord.count, 1)));

            minions.push({ entityId, entityType, count });
        }

        phases.push({ threshold, minions });
    }

    if (phases.length === 0) return null;

    phases.sort((left, right) => right.threshold - left.threshold);
    // Equal thresholds would open two waves at once; keep the first one only.
    const uniquePhases = phases.filter((phase, index) => index === 0 || phase.threshold < phases[index - 1].threshold);

    const id = readString(record.id, '').trim();
    return {
        ...(id ? { id } : {}),
        regenPercentPerRound: Math.max(0, readNumber(record.regen_percent_per_round, 0)),
        phases: uniquePhases,
    };
}

/**
 * Prepares every boss mechanic the fight will need.
 *
 * Runs once at battle start: it reads the definitions from the unit
 * blueprints, pre-loads each wave's minion blueprint so a threshold can summon
 * synchronously, and arms the first health floor on the boss. The returned
 * runtimes are stored on the {@link CombatState}.
 */
export async function prepareBossMechanics(
    units: readonly CombatUnit[],
): Promise<CombatBossPhaseState[]> {
    const prepared: CombatBossPhaseState[] = [];

    for (const unit of units) {
        // Only the encounter's declared boss runs its fight script; the same
        // character in any other battle is an ordinary enemy.
        if (unit.side !== 'enemies' || unit.flags.bossFight !== true) continue;

        const blueprint = await loadUnitBlueprint(unit.entityId, unit.entityType);
        if (!blueprint) continue;

        const authored = parseBossMechanic((blueprint.entity as { boss?: unknown }).boss);
        let phases = authored?.phases ?? [];
        if (Array.isArray(unit.flags.bossPhases)) {
            const override = parseBossMechanic({ phases: unit.flags.bossPhases });
            if (override) phases = override.phases;
        }
        if (phases.length === 0) continue;

        const rawRegen = unit.flags.bossRegenPercentPerRound;
        const regenPercentPerRound = typeof rawRegen === 'number' && Number.isFinite(rawRegen)
            ? Math.max(0, rawRegen)
            : authored?.regenPercentPerRound ?? 0;
        const mechanic: BossMechanicData = {
            ...(authored?.id ? { id: authored.id } : {}),
            regenPercentPerRound,
            phases,
        };

        const hasOverride = Array.isArray(unit.flags.bossPhases) || typeof rawRegen === 'number';
        const key = hasOverride
            ? `${mechanicKey(unit)}#${JSON.stringify({ phases, regenPercentPerRound })}`
            : mechanicKey(unit);
        mechanicCache.set(key, mechanic);

        // A phase resolves its summons synchronously, so every blueprint it can
        // reach must already be in the cache before the threshold opens.
        const waveBlueprints: UnitBlueprint[] = [];
        for (const phase of mechanic.phases) {
            for (const minion of phase.minions) {
                const blueprint = await loadUnitBlueprint(minion.entityId, minion.entityType);
                if (blueprint) waveBlueprints.push(blueprint);
            }
        }
        await preloadAbilityBlueprints([], waveBlueprints);

        unit.flags.bossDamageFloor = mechanic.phases[0].threshold;
        // The encounter scale lives on the boss's own stat block: use the ratio
        // back to its authored HP so a wave body enters at the same bulk as the
        // boss it is shielding, instead of at full authored strength. An
        // encounter may lower the wave quality further without touching the
        // boss, which is what `bossMinionScale` is for.
        const baseHp = buildCombatStats(blueprint.entity).maxHp;
        const encounterScale = baseHp > 0
            ? clamp(unit.stats.maxHp / baseHp, 0.05, 3)
            : 1;
        const minionScale = typeof unit.flags.bossMinionScale === 'number'
            ? unit.flags.bossMinionScale
            : 1;
        const summonScale = clamp(encounterScale * minionScale, 0.05, 3);
        prepared.push({
            unitId: unit.id,
            mechanicId: key,
            phaseIndex: 0,
            state: 'engaged',
            summonScale,
        });
    }

    return prepared;
}

/** The lowest HP the boss may fall to while the current threshold holds. */
function thresholdFloorHp(boss: CombatUnit, threshold: number): number {
    return Math.max(1, Math.ceil(effectiveStats(boss).maxHp * threshold));
}

/** Bulk fields scaled with the encounter; accuracy and crit are modifiers, not bulk. */
const SUMMON_SCALED_FIELDS: readonly (keyof CombatUnit['stats'])[] = [
    'maxHp',
    'physicalAttack',
    'magicalAttack',
    'physicalDefense',
    'magicalDefense',
    'speed',
];

/**
 * Brings a summoned wave body down (or up) to the encounter's scale.
 *
 * The wave is instantiated before this runs, so its pools start at the authored
 * maxima. Scaling the bulk fields and refilling HP is enough: mana and stamina
 * are authored costs, not bulk, and stay untouched.
 */
function applySummonScale(unit: CombatUnit, scale: number | undefined): void {
    if (scale === undefined || !Number.isFinite(scale) || scale <= 0) return;
    if (Math.abs(scale - 1) < 1e-6) return;

    for (const field of SUMMON_SCALED_FIELDS) {
        unit.stats[field] = Math.max(1, Math.round(unit.stats[field] * scale));
    }
    unit.currentHp = unit.stats.maxHp;
}

/** First slot without a unit (the boss itself excluded) in one line. */
function firstFreeSlotInLine(
    state: CombatState,
    side: CombatUnit['side'],
    line: CombatUnit['line'],
    excludeId: string,
): number {
    const taken = new Set(
        unitsInLine(state.units, side, line)
            .filter((unit) => unit.id !== excludeId)
            .map((unit) => unit.slot),
    );

    for (let slot = 0; slot < MAX_UNITS_PER_LINE; slot += 1) {
        if (!taken.has(slot)) return slot;
    }
    return MAX_UNITS_PER_LINE;
}

/** Steps the boss behind the coming wave and calls the wave in. */
function enterPhase(
    state: CombatState,
    boss: CombatUnit,
    runtime: CombatBossPhaseState,
    phase: BossMechanicPhase,
    events: CombatEvent[],
): void {
    runtime.state = 'phased';
    boss.flags.bossPhased = true;
    delete boss.flags.bossDamageFloor;

    // The lock is what the HUD and the tooltip read: warded, untargetable and
    // unable to act while the wave stands.
    const lock = createStatusEffect({
        effectId: `boss_phase_${boss.id}`,
        sourceId: boss.id,
        statusEffect: 'Warded',
        turns: null,
        polarity: 'positive',
        untargetable: true,
        invulnerable: true,
        preventActions: PHASED_PREVENTED_ACTIONS,
    });
    boss.effects.push(lock);
    events.push({
        type: 'effect_applied',
        unitId: boss.id,
        effectId: lock.effectId,
        statusEffect: lock.statusEffect,
        turns: lock.turns,
    });

    if (boss.line !== 'rear') {
        // Scripted move, not `moveUnitToLine`: the front line may be empty for
        // this instant and the inviting minions arrive in the same beat.
        boss.line = 'rear';
        boss.slot = firstFreeSlotInLine(state, boss.side, 'rear', boss.id);
        events.push({ type: 'unit_line_changed', unitId: boss.id, line: boss.line, slot: boss.slot });
    }

    for (const minion of phase.minions) {
        const blueprint = getUnitBlueprint(minion.entityId, minion.entityType);
        if (!blueprint) continue;

        for (let index = 0; index < minion.count; index += 1) {
            const placement = findSummonPlacement(state, boss, 'front');
            if (!placement) break;

            const unit = instantiateUnit(blueprint, {
                id: uniqueUnitId(state, `${placement.side}_${placement.line}_${placement.slot}_${blueprint.entityId}`),
                side: placement.side,
                line: placement.line,
                slot: placement.slot,
                isPlayerControlled: boss.isPlayerControlled,
            });

            applySummonScale(unit, runtime.summonScale);
            // The wave is the phase's shield, and a wave body must not multiply
            // into a second wave through its own death split.
            unit.flags.bossWave = boss.id;
            unit.flags.bossWaveNoSummon = true;

            state.units.push(unit);
            events.push({
                type: 'unit_summoned',
                sourceId: boss.id,
                unitId: unit.id,
                entityId: unit.entityId,
                name: unit.name,
                side: unit.side,
                line: unit.line,
                slot: unit.slot,
            });
        }
    }
}

/** Lifts the ward and brings the boss back once its wave has been cleared. */
function completePhase(
    state: CombatState,
    boss: CombatUnit,
    runtime: CombatBossPhaseState,
    mechanic: BossMechanicData,
    events: CombatEvent[],
): void {
    runtime.state = 'engaged';
    runtime.phaseIndex += 1;
    delete boss.flags.bossPhased;

    const lockId = `boss_phase_${boss.id}`;
    if (boss.effects.some((effect) => effect.effectId === lockId)) {
        boss.effects = boss.effects.filter((effect) => effect.effectId !== lockId);
        events.push({ type: 'effect_expired', unitId: boss.id, effectId: lockId });
    }

    // The next threshold arms a new floor; the last one leaves the boss mortal.
    const nextPhase = mechanic.phases[runtime.phaseIndex];
    if (nextPhase) boss.flags.bossDamageFloor = nextPhase.threshold;
    else delete boss.flags.bossDamageFloor;

    if (boss.line !== 'front') {
        boss.line = 'front';
        boss.slot = firstFreeSlotInLine(state, boss.side, 'front', boss.id);
        events.push({ type: 'unit_line_changed', unitId: boss.id, line: boss.line, slot: boss.slot });
    }
}

/**
 * Watches every prepared boss for a threshold transition.
 *
 * Called after damage resolves, at the round boundary and before the outcome
 * is evaluated: entering a phase must summon its wave before the fight could be
 * mistaken for won, and completing one must restore the boss before it is
 * mistaken for lost.
 */
export function advanceBossMechanics(state: CombatState, events: CombatEvent[]): void {
    const runtimes = state.bossMechanics;
    if (!runtimes?.length) return;

    for (const runtime of runtimes) {
        const boss = state.units.find((unit) => unit.id === runtime.unitId);
        if (!boss || boss.status !== 'alive') continue;

        const mechanic = mechanicCache.get(runtime.mechanicId);
        if (!mechanic) continue;

        const phase = mechanic.phases[runtime.phaseIndex];
        if (!phase) continue;

        if (runtime.state === 'engaged') {
            const floorHp = thresholdFloorHp(boss, phase.threshold);
            const crossed = boss.currentHp <= floorHp || unitHpFraction(boss) <= phase.threshold;
            if (!crossed) continue;
            enterPhase(state, boss, runtime, phase, events);
            continue;
        }

        // The wave is the boss's shield: the phase ends once the bodies it
        // summoned are gone. Encounter escorts are a separate fight and do not
        // hold the phase open; a waiting hold lane still counts as wave.
        const waveAlive = state.units.some((unit) => (
            unit.side === boss.side
            && unit.id !== boss.id
            && unit.status === 'alive'
            && unit.flags.bossWave === boss.id
        ));
        const waitingWave = state.holdLanes?.some((lane) => (
            lane.side === boss.side && lane.units.some((unit) => unit.status === 'alive')
        )) ?? false;
        if (waveAlive || waitingWave) continue;

        completePhase(state, boss, runtime, mechanic, events);
    }
}

/**
 * Pays the boss's slow regeneration at each round boundary.
 *
 * The value is a percent of max HP per round (`0.5` = half a percent), so it
 * erodes the party's progress without ever undoing a phase.
 */
export function tickBossRegen(state: CombatState, events: CombatEvent[]): void {
    const runtimes = state.bossMechanics;
    if (!runtimes?.length) return;

    for (const runtime of runtimes) {
        const boss = state.units.find((unit) => unit.id === runtime.unitId);
        if (!boss || boss.status !== 'alive') continue;

        const percent = mechanicCache.get(runtime.mechanicId)?.regenPercentPerRound ?? 0;
        if (percent <= 0) continue;

        const amount = Math.max(1, Math.round(effectiveStats(boss).maxHp * percent / 100));
        events.push(...healResource(boss, amount, boss.id, 'boss_regen'));
    }
}
