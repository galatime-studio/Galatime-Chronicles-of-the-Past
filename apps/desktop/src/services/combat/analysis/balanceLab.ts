/**
 * Balance Lab — reproducible combat balance experiments.
 *
 * Three questions, three families of test:
 *
 * 1. **Healing value**: an identical duel is replayed with the healer allowed to
 *    heal and with healing forbidden (same kit, same seeds). The win-rate delta is
 *    the value of the heal *actions*; the throughput ratios say how far one heal
 *    cast is from paying for the damage one enemy action deals.
 * 2. **Buff / debuff impact**: the same mirror duel with a buff or a debuff in the
 *    kit, allowed vs forbidden, plus the exact multiplicative effect measured
 *    through `effectiveStats` and `resolveDamage`.
 * 3. **Stats vs power**: deterministic damage sweeps that isolate the elasticity of
 *    attack, power and defence, and prove whether `+10% ATK` and `+10% PW` are
 *    interchangeable.
 * 4. **Support economics**: whether a support cast repays the turn it costs at its
 *    authored window and strength, and the cheapest mana it could charge — the
 *    question the AI's own appetite cannot answer.
 * 5. **Stats models**: four candidate damage formulas evaluated against the real
 *    character/mob roster, so a change to stat weight is compared on paper before
 *    it touches every fight.
 *
 * The module is deliberately free of test-framework imports; the gated runner in
 * `balanceLab.runner.test.ts` drives it. It lives under `src/` (not `__tests__/`,
 * which is gitignored) so the harness survives for future balance passes.
 */

import { decideCombatAction } from '@/services/combat/ai/aiDecider';
import type { AiScoredCandidate } from '@/services/combat/ai/aiDecider';
import { utilityAiPolicy } from '@/services/combat/ai/training/baselinePolicies';
import { resetHeadlessSessions, runHeadlessCombat } from '@/services/combat/ai/training/headlessRunner';
import { createCombatActionFromWeapon } from '@/services/combat/actionFactory';
import { buildElementDamageIndex, resolveDamage } from '@/services/combat/damageCalculator';
import { createStatusEffect, effectiveStats } from '@/services/combat/effectResolver';
import { createCombatUnit } from '@/services/combat/unitFactory';
import type { CombatEntitySource } from '@/services/combat/unitFactory';
import { getAllElementsDataService } from '@/services/elementService';
import { getAllCharactersData, getAllMobsData } from '@/services/entityService';
import { resolveWeapon } from '@/services/weaponCatalogService';
import type {
    AiGeneratedUnitSpec,
    AiHeadlessActionPolicy,
    AiTrainingScenario,
    AiTurnHistoryEntry,
} from '@/types/AiTrainingType';
import type {
    CombatAction,
    CombatActionRequest,
    CombatEncounter,
    CombatSide,
    CombatStats,
    CombatUnit,
} from '@/types/CombatType';

/** The shell entity. Only the sprite/name/abilities are borrowed; everything else is overlaid. */
const SHELL_ENTITY_ID = 'alice';
const SHELL_ENTITY_TYPE = 'character' as const;

/**
 * One neutral benchmark body, used by every duel so the only variable is the kit.
 *
 * `inanus` is neutral in both directions, so the mirror never meets an element
 * immunity. The weapon is the standard zero-cooldown `rusty_sword` (power 40).
 */
const BENCHMARK_STATS: CombatStats = {
    maxHp: 900,
    maxMana: 120,
    maxStamina: 60,
    physicalAttack: 80,
    magicalAttack: 30,
    physicalDefense: 60,
    magicalDefense: 40,
    speed: 70,
    accuracy: 100,
    evasion: 5,
    critChance: 5,
};

const BENCHMARK_ELEMENTS = ['inanus'];
const BENCHMARK_WEAPONS = ['rusty_sword'];

/**
 * The body a healer fights on.
 *
 * MATK is the reference a percent-of-max heal is authored against
 * (`HEAL_REFERENCE_MATK = 70` in `CombatConstants`), so the heal arms use it
 * instead of the bruiser's unrepresentative 30. Everything else is identical to
 * the benchmark, which keeps a heal arm comparable to its own `forbid` arm.
 */
const HEALER_STATS: Partial<CombatStats> = { magicalAttack: 70 };

/**
 * The enemy the healer faces: a 25% attack edge over the benchmark.
 *
 * Without pressure the mirror duel is a 9-round race that never puts the healer
 * below its 35% self-heal gate, so the heal arms would all read identically.
 */
const HEAL_PRESSURE: Partial<CombatStats> = { physicalAttack: 100 };

const HEAL_ACTIONS = ['regrowth', 'bloom', 'enduring_bloom', 'garden_of_renewal'] as const;
const BUFF_ACTIONS = ['verdant_rite', 'greenfire_focus', 'erosion', 'ironbark'] as const;

const IDLE_ACTIONS = new Set(['rest', 'defend']);

/* ------------------------------------------------------------------ */
/* Duel scenarios                                                      */
/* ------------------------------------------------------------------ */

export interface DuelKit {
    label: string;
    skillIds: string[];
    /** Partial overlay on top of {@link BENCHMARK_STATS}. */
    stats?: Partial<CombatStats>;
}

export interface DuelPolicyConfig {
    /** The side this policy controls; the other side uses the plain Utility AI. */
    side: CombatSide;
    heals: 'allow' | 'forbid' | 'demand';
    /** Only meaningful for `demand` / `forbid`: heal only below this HP fraction. */
    healBelow?: number;
    buffs: 'allow' | 'forbid';
    /** Cast the first legal buff on this round, then behave normally. */
    forceBuffRound?: number;
    /** Actions the policy treats as heals / buffs even when the AI ranks them low. */
    healActionIds: readonly string[];
    buffActionIds: readonly string[];
}

function buildDuelScenario(
    id: string,
    seed: number,
    ally: DuelKit,
    enemy: DuelKit,
    maxTurns: number,
): AiTrainingScenario {
    const spec = (kit: DuelKit, side: CombatSide): AiGeneratedUnitSpec => ({
        key: side === 'allies' ? 'ally' : 'enemy',
        entityId: SHELL_ENTITY_ID,
        entityType: SHELL_ENTITY_TYPE,
        side,
        line: 'front',
        slot: 0,
        isPlayerControlled: false,
        elementIds: [...BENCHMARK_ELEMENTS],
        stats: { ...BENCHMARK_STATS, ...kit.stats },
        skillIds: [...kit.skillIds],
    });
    const members = [spec(ally, 'allies'), spec(enemy, 'enemies')].map((unit) => ({
        entityId: unit.entityId,
        entityType: unit.entityType,
        line: unit.line,
        name: unit.side === 'allies' ? ally.label : enemy.label,
        weapons: [...BENCHMARK_WEAPONS],
        isPlayerControlled: false,
    }));

    const encounter: CombatEncounter = {
        id,
        name: id,
        allies: members.filter((_, index) => index === 0),
        enemies: members.filter((_, index) => index === 1),
    };

    return {
        id,
        seed,
        split: 'test',
        encounter,
        units: [spec(ally, 'allies'), spec(enemy, 'enemies')],
        formation: 'mixed',
        expectedRounds: 20,
        maxTurns,
    };
}

function requestFor(candidate: AiScoredCandidate): CombatActionRequest {
    return candidate.targetId
        ? { actionId: candidate.actionId, targetId: candidate.targetId }
        : { actionId: candidate.actionId };
}

/**
 * A Utility-AI policy with one switchboard bolted on.
 *
 * The switchboard only ever *replaces* the AI's choice, never invents an illegal
 * one: every replacement is an already-ranked candidate for the same actor.
 */
export function createDuelPolicy(config: DuelPolicyConfig): AiHeadlessActionPolicy {
    const heals = new Set(config.healActionIds);
    const buffs = new Set(config.buffActionIds);
    const forced = new Set<string>();

    return {
        selectAction(observation) {
            const decision = decideCombatAction(observation.context);
            const { actor, state } = observation.context;
            if (actor.side !== config.side || !decision.request) return decision.request;

            const chosen = decision.request.actionId;
            const ranking = decision.ranking;
            const hpFraction = actor.currentHp / Math.max(1, actor.stats.maxHp);
            const bestHeal = ranking.find((candidate) => heals.has(candidate.actionId));
            const bestBuff = ranking.find((candidate) => buffs.has(candidate.actionId));
            const bestNonHeal = ranking.find((candidate) => !heals.has(candidate.actionId));
            const bestPlain = ranking.find(
                (candidate) => !heals.has(candidate.actionId) && !buffs.has(candidate.actionId),
            );

            if (config.forceBuffRound !== undefined
                && state.round === config.forceBuffRound
                && bestBuff
                && !forced.has(actor.id)) {
                forced.add(actor.id);
                return requestFor(bestBuff);
            }

            if (heals.has(chosen)) {
                if (config.heals === 'forbid') {
                    return bestNonHeal ? requestFor(bestNonHeal) : decision.request;
                }
                if (config.heals === 'demand'
                    && config.healBelow !== undefined
                    && hpFraction >= config.healBelow) {
                    return bestNonHeal ? requestFor(bestNonHeal) : decision.request;
                }
            }

            if (config.heals === 'demand'
                && bestHeal
                && config.healBelow !== undefined
                && hpFraction < config.healBelow
                && !heals.has(chosen)) {
                return requestFor(bestHeal);
            }

            // A forced run measures *one* buff: after that cast the kit behaves as
            // if buffs were forbidden, so the value of a single cast is isolated.
            const buffsForbidden = config.buffs === 'forbid'
                || (config.forceBuffRound !== undefined && forced.has(actor.id));
            if (buffs.has(chosen) && buffsForbidden) {
                return bestPlain ? requestFor(bestPlain) : decision.request;
            }

            return decision.request;
        },
    };
}

function sidePolicy(config: DuelPolicyConfig): AiHeadlessActionPolicy {
    return createDuelPolicy(config);
}

/* ------------------------------------------------------------------ */
/* Duel metrics                                                        */
/* ------------------------------------------------------------------ */

export interface SideMetrics {
    damageDealt: number;
    damageTaken: number;
    healingDone: number;
    turns: number;
    /** HP still standing at the last recorded state. */
    hpLeft: number;
    attackActions: number;
    healActions: number;
    buffActions: number;
    idleActions: number;
}

export interface DuelResult {
    seed: number;
    winner: 'allies' | 'enemies' | 'draw';
    rounds: number;
    stoppedReason: string;
    allies: SideMetrics;
    enemies: SideMetrics;
}

function emptyMetrics(): SideMetrics {
    return {
        damageDealt: 0,
        damageTaken: 0,
        healingDone: 0,
        turns: 0,
        hpLeft: 0,
        attackActions: 0,
        healActions: 0,
        buffActions: 0,
        idleActions: 0,
    };
}

function readDuel(
    seed: number,
    units: readonly CombatUnit[],
    history: readonly AiTurnHistoryEntry[],
    outcome: string | null,
    stoppedReason: string,
    stateRound: number,
    heals: ReadonlySet<string>,
    buffs: ReadonlySet<string>,
): DuelResult {
    const byId = new Map(units.map((unit) => [unit.id, unit]));
    const sides: Record<CombatSide, SideMetrics> = {
        allies: emptyMetrics(),
        enemies: emptyMetrics(),
    };

    for (const entry of history) {
        const actor = byId.get(entry.actorId);
        if (!actor) continue;
        const row = sides[actor.side];
        row.turns += 1;
        const actionId = entry.action?.id ?? entry.request?.actionId ?? '';
        if (entry.action?.dealsDamage) row.attackActions += 1;
        if (heals.has(actionId)) row.healActions += 1;
        if (buffs.has(actionId)) row.buffActions += 1;
        if (IDLE_ACTIONS.has(actionId)) row.idleActions += 1;

        for (const event of entry.events) {
            if (event.type === 'attack_resolved') {
                const attacker = byId.get(event.resolution.attackerId);
                const target = byId.get(event.resolution.targetId);
                if (attacker) sides[attacker.side].damageDealt += event.resolution.finalDamage;
                if (target) sides[target.side].damageTaken += event.resolution.finalDamage;
            } else if (event.type === 'damage_reflected') {
                const source = byId.get(event.sourceId);
                const target = byId.get(event.targetId);
                if (source) sides[source.side].damageDealt += event.amount;
                if (target) sides[target.side].damageTaken += event.amount;
            } else if (event.type === 'healed') {
                // A HoT pays with `sourceId` set to the *effect* id, not the
                // caster's unit id, so credit the side of the unit that gained
                // the HP. Healing received is the number the lab compares.
                const target = byId.get(event.resolution.targetId);
                if (target) sides[target.side].healingDone += event.resolution.amount;
            }
        }
    }

    const winner: DuelResult['winner'] = outcome === 'victory'
        ? 'allies'
        : outcome === 'defeat'
            ? 'enemies'
            : 'draw';

    for (const unit of units) {
        if (unit.status !== 'alive') continue;
        sides[unit.side].hpLeft += Math.max(0, unit.currentHp);
    }

    return {
        seed,
        winner,
        rounds: stateRound,
        stoppedReason,
        allies: sides.allies,
        enemies: sides.enemies,
    };
}

function healSet(): Set<string> {
    return new Set<string>(HEAL_ACTIONS);
}

function buffSet(): Set<string> {
    return new Set<string>(BUFF_ACTIONS);
}

/* ------------------------------------------------------------------ */
/* 1. Damage maths — stats vs power                                    */
/* ------------------------------------------------------------------ */

export interface SweepPoint {
    input: number;
    damage: number;
}

export interface DamageMathReport {
    base: {
        attack: number;
        defense: number;
        power: number;
        damage: number;
        mitigation: number;
        elementMultiplier: number;
        /** `true` when the authored chain reproduces `mitigation x power`. */
        chainMatches: boolean;
    };
    attackSweep: SweepPoint[];
    powerSweep: SweepPoint[];
    defenseSweep: SweepPoint[];
    /** Log-log slope of damage against the swept input (1 = linear, -1 = inverse). */
    elasticity: { attack: number; power: number; defense: number };
    /** `+20% ATK` vs `+20% PW`: equal when the ratio is exactly 1. */
    equivalence: { attackDamage: number; powerDamage: number; ratio: number };
    /** Marginal damage removed by `+10 DEF` at each defence level. */
    defenseMarginal: Array<{ from: number; reductionPct: number }>;
}

function logLogSlope(points: readonly SweepPoint[]): number {
    const first = points[0];
    const last = points[points.length - 1];
    if (!first || !last || first.input <= 0 || last.input <= 0 || first.damage <= 0 || last.damage <= 0) {
        return 0;
    }
    return Math.log(last.damage / first.damage) / Math.log(last.input / first.input);
}

function sweep(from: number, to: number, step: number): number[] {
    const values: number[] = [];
    for (let value = from; value <= to; value += step) values.push(value);
    return values;
}

async function runDamageMath(): Promise<DamageMathReport> {
    const weapon = await resolveWeapon(BENCHMARK_WEAPONS[0]);
    if (!weapon) throw new Error('[balanceLab] rusty_sword is missing from the weapon catalogue.');
    const [baseAction] = createCombatActionFromWeapon(weapon);
    if (!baseAction) throw new Error('[balanceLab] the benchmark weapon produced no action.');

    const elements = await getAllElementsDataService();
    const elementIndex = buildElementDamageIndex(elements);

    const damageWith = (overrides: {
        action?: Partial<CombatAction>;
        attack?: number;
        defense?: number;
    }): number => {
        const action: CombatAction = { ...baseAction, ...overrides.action };
        const attackerStats: CombatStats = {
            ...BENCHMARK_STATS,
            physicalAttack: overrides.attack ?? BENCHMARK_STATS.physicalAttack,
        };
        const defenderStats: CombatStats = {
            ...BENCHMARK_STATS,
            physicalDefense: overrides.defense ?? BENCHMARK_STATS.physicalDefense,
        };
        return resolveDamage({
            action,
            attackerStats,
            defenderStats,
            defenderElementIds: [],
            elementIndex,
            attackerLine: 'front',
            defenderLine: 'front',
            sameSide: false,
            defenderDefending: false,
            modifier: { multiplier: 1, immune: false },
            random: () => 0.5,
            timePhase: 'day',
            roll: false,
        }).finalDamage;
    };

    const base = resolveDamage({
        action: baseAction,
        attackerStats: BENCHMARK_STATS,
        defenderStats: BENCHMARK_STATS,
        defenderElementIds: [],
        elementIndex,
        attackerLine: 'front',
        defenderLine: 'front',
        sameSide: false,
        defenderDefending: false,
        modifier: { multiplier: 1, immune: false },
        random: () => 0.5,
        timePhase: 'day',
        roll: false,
    });

    const attackSweep = sweep(40, 160, 20).map((attack) => ({ input: attack, damage: damageWith({ attack }) }));
    const powerSweep = sweep(10, 100, 10).map((power) => ({
        input: power,
        damage: damageWith({ action: { power } }),
    }));
    const defenseSweep = sweep(20, 200, 20).map((defense) => ({ input: defense, damage: damageWith({ defense }) }));

    const attackPlus20Pct = damageWith({ attack: Math.round(BENCHMARK_STATS.physicalAttack * 1.2) });
    const powerPlus20Pct = damageWith({ action: { power: Math.round(baseAction.power * 1.2) } });

    const defenseMarginal = sweep(20, 180, 20).map((from) => {
        const before = damageWith({ defense: from });
        const after = damageWith({ defense: from + 10 });
        return {
            from,
            reductionPct: before === 0 ? 0 : (1 - after / before) * 100,
        };
    });

    return {
        base: {
            attack: BENCHMARK_STATS.physicalAttack,
            defense: BENCHMARK_STATS.physicalDefense,
            power: baseAction.power,
            damage: base.finalDamage,
            mitigation: base.mitigation,
            elementMultiplier: base.elementMultiplier,
            chainMatches: base.finalDamage === Math.round(base.mitigation * baseAction.power * base.elementMultiplier),
        },
        attackSweep,
        powerSweep,
        defenseSweep,
        elasticity: {
            attack: logLogSlope(attackSweep),
            power: logLogSlope(powerSweep),
            defense: logLogSlope(defenseSweep),
        },
        equivalence: {
            attackDamage: attackPlus20Pct,
            powerDamage: powerPlus20Pct,
            ratio: powerPlus20Pct === 0 ? 0 : attackPlus20Pct / powerPlus20Pct,
        },
        defenseMarginal,
    };
}

/* ------------------------------------------------------------------ */
/* 2. Buff / debuff mechanics                                          */
/* ------------------------------------------------------------------ */

export interface EffectMechanicsReport {
    /** `+12% ATK` on the benchmark attacker: damage before/after and the per-attack gain. */
    attackBuff: {
        actionId: string;
        percent: number;
        before: number;
        after: number;
        gainPct: number;
        /** Damage the buff must earn back over its life to pay for the cast. */
        breakEvenAttacks: number;
    };
    /** `-8 DEF` on the benchmark defender. */
    defenseDebuff: {
        actionId: string;
        flat: number;
        before: number;
        after: number;
        gainPct: number;
        breakEvenAttacks: number;
    };
    /** `effectiveStats` checks: exact flat and multiplicative application. */
    checks: Array<{ label: string; expected: number; actual: number; matches: boolean }>;
}

function benchmarkUnit(): CombatUnit {
    const entity = {
        name: 'Benchmark',
        base_stats: {
            hp: BENCHMARK_STATS.maxHp,
            mana: BENCHMARK_STATS.maxMana,
            stamina: BENCHMARK_STATS.maxStamina,
            physical_attack: BENCHMARK_STATS.physicalAttack,
            magical_attack: BENCHMARK_STATS.magicalAttack,
            physical_defense: BENCHMARK_STATS.physicalDefense,
            magical_defense: BENCHMARK_STATS.magicalDefense,
            speed: BENCHMARK_STATS.speed,
        },
    } as CombatEntitySource;
    return createCombatUnit({
        id: 'bench',
        entityId: SHELL_ENTITY_ID,
        entityType: SHELL_ENTITY_TYPE,
        entity,
        side: 'allies',
        line: 'front',
        slot: 0,
        actions: [],
        stats: BENCHMARK_STATS,
        elementIds: [...BENCHMARK_ELEMENTS],
    });
}

async function runEffectMechanics(): Promise<EffectMechanicsReport> {
    const weapon = await resolveWeapon(BENCHMARK_WEAPONS[0]);
    if (!weapon) throw new Error('[balanceLab] rusty_sword is missing from the weapon catalogue.');
    const [baseAction] = createCombatActionFromWeapon(weapon);
    if (!baseAction) throw new Error('[balanceLab] the benchmark weapon produced no action.');
    const elements = await getAllElementsDataService();
    const elementIndex = buildElementDamageIndex(elements);

    const damageAgainst = (attackerStats: CombatStats, defenderStats: CombatStats): number => resolveDamage({
        action: baseAction,
        attackerStats,
        defenderStats,
        defenderElementIds: [],
        elementIndex,
        attackerLine: 'front',
        defenderLine: 'front',
        sameSide: false,
        defenderDefending: false,
        modifier: { multiplier: 1, immune: false },
        random: () => 0.5,
        timePhase: 'day',
        roll: false,
    }).finalDamage;

    const baseDamage = damageAgainst(BENCHMARK_STATS, BENCHMARK_STATS);

    // +12% attack multiplier, exactly as `verdant_rite` authors it.
    const buffedAttacker = benchmarkUnit();
    buffedAttacker.effects.push(createStatusEffect({
        effectId: 'lab:verdant_rite',
        sourceId: 'lab',
        statusEffect: 'verdant_rite',
        turns: 3,
        statMultipliers: { physical_attack: 1.12 },
        polarity: 'positive',
    }));
    const buffedStats = effectiveStats(buffedAttacker);
    const buffedDamage = damageAgainst(buffedStats, BENCHMARK_STATS);

    // -8 physical defence, exactly as `erosion` authors it.
    const debuffedDefender = benchmarkUnit();
    debuffedDefender.effects.push(createStatusEffect({
        effectId: 'lab:erosion',
        sourceId: 'lab',
        statusEffect: 'erosion',
        turns: 4,
        debuff: { physical_defense: 8 },
        polarity: 'negative',
    }));
    const debuffedStats = effectiveStats(debuffedDefender);
    const debuffedDamage = damageAgainst(BENCHMARK_STATS, debuffedStats);

    const attackGain = buffedDamage - baseDamage;
    const defenseGain = debuffedDamage - baseDamage;

    const stacked = benchmarkUnit();
    stacked.effects.push(createStatusEffect({
        effectId: 'lab:flat',
        sourceId: 'lab',
        buff: { physical_attack: 10 },
        polarity: 'positive',
    }));
    stacked.effects.push(createStatusEffect({
        effectId: 'lab:mult',
        sourceId: 'lab',
        statMultipliers: { physical_attack: 1.12 },
        polarity: 'positive',
    }));
    const stackedAttack = effectiveStats(stacked).physicalAttack;
    const stackedExpected = (BENCHMARK_STATS.physicalAttack + 10) * 1.12;
    const near = (actual: number, expected: number) => Math.abs(actual - expected) < 0.001;

    const checks: EffectMechanicsReport['checks'] = [
        {
            label: '+12% PATK reads 89.6 on an 80 PATK body',
            expected: 89.6,
            actual: buffedStats.physicalAttack,
            matches: near(buffedStats.physicalAttack, 89.6),
        },
        {
            label: '-8 PDEF reads 52 on a 60 PDEF body',
            expected: 52,
            actual: debuffedStats.physicalDefense,
            matches: near(debuffedStats.physicalDefense, 52),
        },
        {
            label: '+12% PATK multiplies a flat +10 buff too',
            expected: stackedExpected,
            actual: stackedAttack,
            matches: near(stackedAttack, stackedExpected),
        },
    ];

    return {
        attackBuff: {
            actionId: 'verdant_rite',
            percent: 12,
            before: baseDamage,
            after: buffedDamage,
            gainPct: baseDamage === 0 ? 0 : ((buffedDamage / baseDamage) - 1) * 100,
            breakEvenAttacks: attackGain <= 0 ? Number.POSITIVE_INFINITY : baseDamage / attackGain,
        },
        defenseDebuff: {
            actionId: 'erosion',
            flat: 8,
            before: baseDamage,
            after: debuffedDamage,
            gainPct: baseDamage === 0 ? 0 : ((debuffedDamage / baseDamage) - 1) * 100,
            breakEvenAttacks: defenseGain <= 0 ? Number.POSITIVE_INFINITY : baseDamage / defenseGain,
        },
        checks,
    };
}

/* ------------------------------------------------------------------ */
/* 3. Duel experiments                                                 */
/* ------------------------------------------------------------------ */

export interface DuelExperiment {
    label: string;
    runs: DuelResult[];
}

export interface Aggregate {
    runs: number;
    wins: number;
    losses: number;
    draws: number;
    winRate: number;
    stopped: Record<string, number>;
    avgRounds: number;
    avgDamageDealt: number;
    avgDamageTaken: number;
    avgHealing: number;
    avgHealActions: number;
    avgBuffActions: number;
    avgAttackActions: number;
    avgIdleActions: number;
    /** Per-attack output the *opposing* side produced; the heal benchmark's yardstick. */
    avgEnemyDamageDealt: number;
    avgEnemyAttackActions: number;
    /** Average HP the ally still held when the fight stopped. */
    avgHpLeft: number;
}

export function aggregate(runs: readonly DuelResult[]): Aggregate {
    const sum = (pick: (run: DuelResult) => number): number =>
        runs.reduce((total, run) => total + pick(run), 0);
    const wins = runs.filter((run) => run.winner === 'allies').length;
    const losses = runs.filter((run) => run.winner === 'enemies').length;
    const draws = runs.length - wins - losses;
    const stopped: Record<string, number> = {};
    for (const run of runs) stopped[run.stoppedReason] = (stopped[run.stoppedReason] ?? 0) + 1;
    return {
        runs: runs.length,
        wins,
        losses,
        draws,
        winRate: runs.length === 0 ? 0 : wins / runs.length,
        stopped,
        avgRounds: sum((run) => run.rounds) / Math.max(1, runs.length),
        avgDamageDealt: sum((run) => run.allies.damageDealt) / Math.max(1, runs.length),
        avgDamageTaken: sum((run) => run.allies.damageTaken) / Math.max(1, runs.length),
        avgHealing: sum((run) => run.allies.healingDone) / Math.max(1, runs.length),
        avgHealActions: sum((run) => run.allies.healActions) / Math.max(1, runs.length),
        avgBuffActions: sum((run) => run.allies.buffActions) / Math.max(1, runs.length),
        avgAttackActions: sum((run) => run.allies.attackActions) / Math.max(1, runs.length),
        avgIdleActions: sum((run) => run.allies.idleActions) / Math.max(1, runs.length),
        avgEnemyDamageDealt: sum((run) => run.enemies.damageDealt) / Math.max(1, runs.length),
        avgEnemyAttackActions: sum((run) => run.enemies.attackActions) / Math.max(1, runs.length),
        avgHpLeft: sum((run) => run.allies.hpLeft) / Math.max(1, runs.length),
    };
}

/**
 * Runs one arm of an experiment.
 *
 * `makePolicy` is a factory because a policy instance carries per-run state (the
 * "already forced this buff" set); reusing one across seeds would silently stop
 * forcing after the first run.
 */
async function runDuels(
    prefix: string,
    ally: DuelKit,
    enemy: DuelKit,
    makePolicy: () => AiHeadlessActionPolicy,
    seeds: readonly number[],
    maxTurns: number,
): Promise<DuelResult[]> {
    const results: DuelResult[] = [];
    for (const seed of seeds) {
        resetHeadlessSessions();
        const scenario = buildDuelScenario(`${prefix}_${seed}`, seed, ally, enemy, maxTurns);
        // `normal` widens the pick to the top two and blurs their scores, which
        // lets an idle turn beat a 0.96-scored attack. The lab wants the read,
        // not the difficulty degradation, so every arm runs on `hard`
        // (deterministic top-1). Difficulty never touches the numbers.
        const result = await runHeadlessCombat({ scenario, policy: makePolicy(), difficulty: 'hard' });
        results.push(readDuel(
            seed,
            result.state.units,
            result.history,
            result.state.outcome,
            result.stoppedReason,
            result.state.round,
            healSet(),
            buffSet(),
        ));
    }
    return results;
}

export interface LabOptions {
    seeds?: number;
    maxTurns?: number;
    log?: (line: string) => void;
}

export interface HealKitReport {
    kit: DuelKit;
    allowed: Aggregate;
    forbidden: Aggregate;
    demanded: Aggregate;
    /** Damage one enemy action deals on average, from the control runs. */
    damagePerEnemyAction: number;
    /** Health one heal action restores on average. */
    healingPerHealAction: number;
    /** `healingPerHealAction / damagePerEnemyAction`; below 1 means a heal loses tempo. */
    throughputRatio: number;
    /** Multiplier on the current heal for one cast to match one enemy attack action. */
    breakEvenHealBuff: number;
    /** Effective fraction of the authored per-cast output actually restored. */
    effectiveHealFraction: number;
}

export interface HealReport {
    kits: HealKitReport[];
    control: Aggregate;
}

export interface BuffKitReport {
    kit: DuelKit;
    allowed: Aggregate;
    forbidden: Aggregate;
    forced: Aggregate;
}

export interface StatsDuelReport {
    label: string;
    allyAttack: number;
    enemyAttack: number;
    aggregate: Aggregate;
}

export interface BalanceLabReport {
    damage: DamageMathReport;
    effects: EffectMechanicsReport;
    heal: HealReport;
    buffs: BuffKitReport[];
    stats: StatsDuelReport[];
    support: SupportEconomicsReport;
    models: StatsModelReport;
}

function seedRange(count: number): number[] {
    return Array.from({ length: count }, (_, index) => index + 1);
}

const BRUISER: DuelKit = { label: 'Bruiser', skillIds: [] };

const HEAL_KITS: DuelKit[] = [
    { label: 'Regrowth', skillIds: ['regrowth'] },
    { label: 'Bloom', skillIds: ['bloom'] },
    { label: 'EnduringBloom', skillIds: ['enduring_bloom'] },
    { label: 'Garden', skillIds: ['garden_of_renewal'] },
];

const BUFF_KITS: DuelKit[] = [
    { label: 'VerdantRite', skillIds: ['verdant_rite'] },
    { label: 'Greenfire', skillIds: ['greenfire_focus'] },
    { label: 'Erosion', skillIds: ['erosion'] },
    { label: 'Ironbark', skillIds: ['ironbark'] },
];

/**
 * Authored output of one cast, as a fraction of the 900-HP benchmark (or a flat
 * total). A HoT's total is its per-tick value times its `turns`, so a five-turn
 * 8% regen is authored at 40% per cast, not 8%.
 */
const AUTHORED_HEAL_FRACTION: Record<string, number> = {
    regrowth: 0.14,
    enduring_bloom: 0.10 * 5,
    garden_of_renewal: 0.09 + 0.05 * 2,
};

/** Authored flat output of one cast, for a skill whose heal is not a percentage. */
const AUTHORED_HEAL_FLAT: Record<string, number> = {
    bloom: 66 * 3,
};

async function runHealReport(seeds: readonly number[], maxTurns: number): Promise<HealReport> {
    // Every heal arm shares one body (the reference-MATK healer) and one enemy
    // (a 25% attack edge), so the only difference between arms is whether the
    // heal is allowed, forbidden or demanded.
    const healer: DuelKit = { label: 'Healer', skillIds: [], stats: HEALER_STATS };
    const pressure: DuelKit = { label: 'Brute', skillIds: [], stats: HEAL_PRESSURE };

    const control = aggregate(await runDuels(
        'lab_heal_control',
        healer,
        pressure,
        () => utilityAiPolicy,
        seeds,
        maxTurns,
    ));

    const kitReports: HealKitReport[] = [];
    for (const kit of HEAL_KITS) {
        const arm: DuelKit = { ...kit, stats: HEALER_STATS };
        const makePolicy = (heals: DuelPolicyConfig['heals'], healBelow?: number) => () => sidePolicy({
            side: 'allies',
            heals,
            healBelow,
            buffs: 'allow',
            healActionIds: HEAL_ACTIONS,
            buffActionIds: BUFF_ACTIONS,
        });

        const allowed = aggregate(await runDuels(
            `lab_heal_${kit.label}_allow`,
            arm,
            pressure,
            makePolicy('allow'),
            seeds,
            maxTurns,
        ));
        const forbidden = aggregate(await runDuels(
            `lab_heal_${kit.label}_forbid`,
            arm,
            pressure,
            makePolicy('forbid'),
            seeds,
            maxTurns,
        ));
        const demanded = aggregate(await runDuels(
            `lab_heal_${kit.label}_demand`,
            arm,
            pressure,
            makePolicy('demand', 0.5),
            seeds,
            maxTurns,
        ));

        // The yardstick is the enemy the healer actually faced: one enemy attack
        // action's worth of damage, measured on the no-heal arm. Healing per cast
        // is read from the arm that actually heals — the natural policy refuses
        // to mend at all in this scenario.
        const damagePerEnemyAction = forbidden.avgEnemyDamageDealt
            / Math.max(1, forbidden.avgEnemyAttackActions);
        const healingArm = demanded.avgHealActions > 0 ? demanded : allowed;
        const healingPerHealAction = healingArm.avgHealing / Math.max(1, healingArm.avgHealActions);
        const skillId = kit.skillIds[0] ?? '';
        const authoredFraction = AUTHORED_HEAL_FRACTION[skillId];
        const authoredFlat = AUTHORED_HEAL_FLAT[skillId];
        const expectedPerCast = authoredFraction !== undefined
            ? authoredFraction * BENCHMARK_STATS.maxHp
            : (authoredFlat ?? 0);
        const effectiveHealFraction = expectedPerCast === 0
            ? 0
            : (healingPerHealAction / expectedPerCast) * 100;

        kitReports.push({
            kit,
            allowed,
            forbidden,
            demanded,
            damagePerEnemyAction,
            healingPerHealAction,
            throughputRatio: damagePerEnemyAction === 0 ? 0 : healingPerHealAction / damagePerEnemyAction,
            breakEvenHealBuff: healingPerHealAction <= 0 ? Infinity : damagePerEnemyAction / healingPerHealAction,
            effectiveHealFraction,
        });
    }

    return { kits: kitReports, control };
}

/* ------------------------------------------------------------------ */
/* 3b. Support economics — does a cast pay for the turn it costs?      */
/* ------------------------------------------------------------------ */

/**
 * Mana a typical damaging skill costs. Buffs are read against it because the
 * question is not "is 22 mana a lot" but "is it more than an attack".
 */
const REFERENCE_ATTACK_MANA = 6;

/** Defence the debuff/defence-buff gain is computed against. */
const REFERENCE_SUPPORT_DEFENSE = 60;

export type SupportKind = 'heal' | 'buff' | 'debuff';

export interface SupportValueRow {
    id: string;
    kind: SupportKind;
    /**
     * Output of one cast measured in turns of its own action.
     *
     * Buffs/debuffs: `1 / gain` — the number of empowered turns needed to win
     * back the turn spent casting. Heals: enemy attack actions one cast offsets
     * (`damage per enemy action / heal per cast`); below 1 is already a profit.
     */
    paybackTurns: number;
    /** Authored duration in own turns (1 for an instant heal). */
    windowTurns: number;
    /**
     * `gain x window` for buffs/debuffs, `heal / damage per enemy action` for
     * heals. At or above 1 the cast repays the turn; below 1 it loses tempo.
     */
    windowValue: number;
    /** Duration the effect needs at its authored strength. */
    requiredWindowTurns: number;
    /** Strength needed if the window stays as authored (0.33 = +33%). */
    requiredMagnitude: number;
    manaCost: number;
    /** Authored mana over a reference attack's mana. */
    costVsAttack: number;
    /** Mana the effect could charge and still be a fair trade at this window. */
    maxRationalMana: number;
    verdict: 'pays' | 'short' | 'loses';
    note: string;
}

export interface SupportEconomicsReport {
    rows: SupportValueRow[];
    referenceAttackMana: number;
}

interface SupportSpec {
    id: string;
    kind: SupportKind;
    mana: number;
    turns: number;
    /** Authored offensive gain, as a fraction (`0.12` = +12% damage). */
    gain?: number;
    /** Defence delta read against `REFERENCE_SUPPORT_DEFENSE`. */
    defenseDelta?: number;
    note?: string;
}

const SUPPORT_SPECS: SupportSpec[] = [
    { id: 'regrowth', kind: 'heal', mana: 8, turns: 1, note: '14% instant' },
    { id: 'bloom', kind: 'heal', mana: 6, turns: 3, note: '66 HP/turn' },
    { id: 'enduring_bloom', kind: 'heal', mana: 14, turns: 5, note: '10%/turn' },
    { id: 'garden_of_renewal', kind: 'heal', mana: 28, turns: 3, note: '9% + 5%/turn' },
    { id: 'verdant_rite', kind: 'buff', mana: 11, turns: 5, gain: 0.12, note: '+12% ATK' },
    { id: 'greenfire_focus', kind: 'buff', mana: 7, turns: 5, gain: 0.15, note: '+15% ATK' },
    { id: 'erosion', kind: 'debuff', mana: 3, turns: 6, defenseDelta: 8, note: '-8 PDEF' },
    { id: 'ironbark', kind: 'buff', mana: 6, turns: 5, defenseDelta: 16, note: '+16 PDEF (prevention)' },
];

/**
 * Builds the "is this worth a turn?" table from authored numbers plus the
 * measured heal throughput.
 *
 * The turn is the price: a buff that lifts damage by 12% for three turns returns
 * 0.36 of one attack, so it cannot repay its own cast inside its window no matter
 * how cheap it is. The table therefore reports the window (or the strength) the
 * effect would need, and the most mana it could charge at the authored window.
 */
export function buildSupportEconomics(heal: HealReport): SupportEconomicsReport {
    const rows = SUPPORT_SPECS.map((spec): SupportValueRow => {
        const costVsAttack = spec.mana / REFERENCE_ATTACK_MANA;

        if (spec.kind === 'heal') {
            const kit = heal.kits.find((entry) => entry.kit.skillIds.includes(spec.id));
            const perCast = kit?.healingPerHealAction ?? 0;
            const perEnemyAction = kit?.damagePerEnemyAction ?? 0;
            const throughput = perEnemyAction <= 0 ? 0 : perCast / perEnemyAction;
            return {
                id: spec.id,
                kind: spec.kind,
                paybackTurns: perCast <= 0 ? Infinity : perEnemyAction / perCast,
                windowTurns: spec.turns,
                windowValue: throughput,
                requiredWindowTurns: 0,
                requiredMagnitude: throughput <= 0 ? Infinity : 1 / throughput,
                manaCost: spec.mana,
                costVsAttack,
                maxRationalMana: REFERENCE_ATTACK_MANA * Math.min(1, throughput),
                verdict: throughput >= 1 ? 'pays' : throughput >= 0.75 ? 'short' : 'loses',
                note: spec.note ?? '',
            };
        }

        const gain = supportGain(spec);
        const windowValue = gain * spec.turns;
        return {
            id: spec.id,
            kind: spec.kind,
            paybackTurns: gain <= 0 ? Infinity : 1 / gain,
            windowTurns: spec.turns,
            windowValue,
            requiredWindowTurns: gain <= 0 ? Infinity : Math.ceil(1 / gain),
            requiredMagnitude: 1 / Math.max(1, spec.turns),
            manaCost: spec.mana,
            costVsAttack,
            maxRationalMana: REFERENCE_ATTACK_MANA * Math.min(1, windowValue),
            verdict: windowValue >= 1 ? 'pays' : windowValue >= 0.75 ? 'short' : 'loses',
            note: spec.note ?? '',
        };
    });

    return { rows, referenceAttackMana: REFERENCE_ATTACK_MANA };
}

/**
 * Offensive gain of a non-heal support cast, as a fraction.
 *
 * A buff lifts damage by its authored percentage; a debuff lifts it by cutting
 * the defender's defence (`def/(def - delta) - 1`); a defensive buff lifts the
 * *effective* HP pool by `1 - def/(def + delta)`.
 */
function supportGain(spec: SupportSpec): number {
    if (spec.gain !== undefined) return spec.gain;
    if (spec.defenseDelta === undefined) return 0;
    if (spec.kind === 'debuff') {
        return REFERENCE_SUPPORT_DEFENSE / Math.max(1, REFERENCE_SUPPORT_DEFENSE - spec.defenseDelta) - 1;
    }
    return 1 - REFERENCE_SUPPORT_DEFENSE / (REFERENCE_SUPPORT_DEFENSE + spec.defenseDelta);
}

/* ------------------------------------------------------------------ */
/* 3c. Stats models over the real roster                               */
/* ------------------------------------------------------------------ */

export type StatsModelId = 'current' | 'atk125' | 'atk125cap8' | 'pwBounded';

interface StatsModel {
    id: StatsModelId;
    label: string;
    /** Highest mitigation the model allows. */
    cap: number;
    /** Attack/defence factor after the model's shape, before the clamp. */
    rawMitigation(attack: number, defense: number): number;
    /** Multiplier the authored power becomes. */
    powerFactor(power: number): number;
}

function clampRatio(raw: number, cap: number): number {
    return Math.min(cap, Math.max(0.15, raw));
}

/** `PW 40` stays 1.0 so a benchmark weapon keeps its damage scale. */
const PW_REFERENCE = 40;

const STATS_MODELS: StatsModel[] = [
    {
        id: 'current',
        label: 'current     ratio^1.0 cap 5',
        cap: 5,
        rawMitigation: (attack, defense) => attack / Math.max(1, defense),
        powerFactor: (power) => power,
    },
    {
        id: 'atk125',
        label: 'ATK^1.25    ratio^1.25 cap 5',
        cap: 5,
        rawMitigation: (attack, defense) => Math.max(0, attack / Math.max(1, defense)) ** 1.25,
        powerFactor: (power) => power,
    },
    {
        id: 'atk125cap8',
        label: 'ATK^1.25    ratio^1.25 cap 8',
        cap: 8,
        rawMitigation: (attack, defense) => Math.max(0, attack / Math.max(1, defense)) ** 1.25,
        powerFactor: (power) => power,
    },
    {
        id: 'pwBounded',
        label: 'bounded PW  ratio^1.0 cap 5',
        cap: 5,
        rawMitigation: (attack, defense) => attack / Math.max(1, defense),
        // A 3x power skill lands ~1.38x, so attributes outweigh skills.
        powerFactor: (power) => PW_REFERENCE * (1 + 0.35 * Math.log(Math.max(1, power) / PW_REFERENCE)),
    },
];

export interface StatsModelRow {
    id: StatsModelId;
    label: string;
    cap: number;
    /** `+1 ATK` against PDEF 35, PWR 40, at three attack levels. */
    marginal: Array<{ attack: number; gainPct: number; absolute: number; atCap: boolean }>;
    /** ATK 120 / PWR 40 versus ATK 40 / PWR 120, both against PDEF 60. */
    symmetry: { attackHeavy: number; powerHeavy: number; ratio: number };
    /** Share of the character x mob pairs already pinned at the cap. */
    saturationPct: number;
    /** Strongest character hit against the weakest mob. */
    decimation: { attacker: string; defender: string; damage: number; hpPct: number };
    /** Damage removed by `+10 PDEF` at three defence levels (ATK 80, PWR 40). */
    defenseValue: Array<{ defense: number; reductionPct: number }>;
}

export interface StatsModelReport {
    characters: number;
    mobs: number;
    characterAttack: { min: number; median: number; max: number };
    mobDefense: { min: number; median: number; max: number };
    mobHealth: { min: number; median: number; max: number };
    ratio: { median: number; p90: number };
    models: StatsModelRow[];
}

interface RosterEntity {
    name: string;
    hp: number;
    attack: number;
    defense: number;
}

function band(values: number[]): { min: number; median: number; max: number } {
    const sorted = [...values].sort((a, b) => a - b);
    if (sorted.length === 0) return { min: 0, median: 0, max: 0 };
    return {
        min: sorted[0],
        median: sorted[Math.floor(sorted.length / 2)],
        max: sorted[sorted.length - 1],
    };
}

/** Evaluates every candidate formula against the authored roster. */
export async function runStatsModels(): Promise<StatsModelReport> {
    const [characters, mobs] = await Promise.all([getAllCharactersData(), getAllMobsData()]);
    const charRows: RosterEntity[] = characters.map((entry) => ({
        name: entry.name ?? entry.id,
        hp: entry.base_stats.hp,
        attack: entry.base_stats.physical_attack,
        defense: entry.base_stats.physical_defense,
    }));
    const mobRows: RosterEntity[] = mobs.map((entry) => ({
        name: entry.name ?? entry.id,
        hp: entry.base_stats.hp,
        attack: entry.base_stats.physical_attack,
        defense: entry.base_stats.physical_defense,
    }));

    const ratios: number[] = [];
    for (const character of charRows) {
        for (const mob of mobRows) {
            ratios.push(character.attack / Math.max(1, mob.defense));
        }
    }
    ratios.sort((a, b) => a - b);

    const strongest = charRows.reduce((best, entry) => (entry.attack > best.attack ? entry : best), charRows[0]);
    const frailest = mobRows.reduce((worst, entry) => (entry.hp < worst.hp ? entry : worst), mobRows[0]);

    const models = STATS_MODELS.map((model): StatsModelRow => {
        const damage = (attack: number, defense: number, power: number): number =>
            clampRatio(model.rawMitigation(attack, defense), model.cap) * model.powerFactor(power);

        const marginal = [40, 80, 120].map((attack) => {
            const before = damage(attack, 35, 40);
            const after = damage(attack + 1, 35, 40);
            return {
                attack,
                gainPct: before <= 0 ? 0 : ((after - before) / before) * 100,
                absolute: after - before,
                atCap: model.rawMitigation(attack, 35) >= model.cap,
            };
        });

        const saturation = ratios.filter((ratio) => ratio >= model.cap).length;
        const hit = damage(strongest.attack, frailest.defense, 40);

        return {
            id: model.id,
            label: model.label,
            cap: model.cap,
            marginal,
            symmetry: {
                attackHeavy: damage(120, 60, 40),
                powerHeavy: damage(40, 60, 120),
                ratio: damage(40, 60, 120) <= 0 ? Infinity : damage(120, 60, 40) / damage(40, 60, 120),
            },
            saturationPct: ratios.length === 0 ? 0 : (saturation / ratios.length) * 100,
            decimation: {
                attacker: strongest.name,
                defender: frailest.name,
                damage: hit,
                hpPct: frailest.hp <= 0 ? 0 : (hit / frailest.hp) * 100,
            },
            defenseValue: [20, 60, 110].map((defense) => {
                const before = damage(80, defense, 40);
                const after = damage(80, defense + 10, 40);
                return { defense, reductionPct: before <= 0 ? 0 : (1 - after / before) * 100 };
            }),
        };
    });

    return {
        characters: charRows.length,
        mobs: mobRows.length,
        characterAttack: band(charRows.map((entry) => entry.attack)),
        mobDefense: band(mobRows.map((entry) => entry.defense)),
        mobHealth: band(mobRows.map((entry) => entry.hp)),
        ratio: {
            median: ratios[Math.floor(ratios.length / 2)] ?? 0,
            p90: ratios[Math.floor(ratios.length * 0.9)] ?? 0,
        },
        models,
    };
}

async function runBuffReport(seeds: readonly number[], maxTurns: number): Promise<BuffKitReport[]> {
    const reports: BuffKitReport[] = [];
    for (const kit of BUFF_KITS) {
        const makePolicy = (buffs: 'allow' | 'forbid', forceBuffRound?: number) => () => sidePolicy({
            side: 'allies',
            heals: 'allow',
            buffs,
            forceBuffRound,
            healActionIds: HEAL_ACTIONS,
            buffActionIds: BUFF_ACTIONS,
        });

        reports.push({
            kit,
            allowed: aggregate(await runDuels(
                `lab_buff_${kit.label}_allow`,
                kit,
                BRUISER,
                makePolicy('allow'),
                seeds,
                maxTurns,
            )),
            forbidden: aggregate(await runDuels(
                `lab_buff_${kit.label}_forbid`,
                kit,
                BRUISER,
                makePolicy('forbid'),
                seeds,
                maxTurns,
            )),
            forced: aggregate(await runDuels(
                `lab_buff_${kit.label}_forced`,
                kit,
                BRUISER,
                makePolicy('allow', 1),
                seeds,
                maxTurns,
            )),
        });
    }
    return reports;
}

async function runStatsReport(seeds: readonly number[], maxTurns: number): Promise<StatsDuelReport[]> {
    const pairs: Array<{ label: string; ally: number; enemy: number }> = [
        { label: 'ATK 80 vs 60 (-25% enemy)', ally: 80, enemy: 60 },
        { label: 'ATK 120 vs 80 (+50% ally)', ally: 120, enemy: 80 },
        { label: 'ATK 60 vs 120 (-50% ally)', ally: 60, enemy: 120 },
    ];

    const reports: StatsDuelReport[] = [];
    for (const pair of pairs) {
        const ally: DuelKit = { ...BRUISER, label: 'Ally', stats: { physicalAttack: pair.ally } };
        const enemy: DuelKit = { ...BRUISER, label: 'Enemy', stats: { physicalAttack: pair.enemy } };
        const runs = await runDuels(`lab_stats_${pair.ally}_${pair.enemy}`, ally, enemy, () => utilityAiPolicy, seeds, maxTurns);
        reports.push({
            label: pair.label,
            allyAttack: pair.ally,
            enemyAttack: pair.enemy,
            aggregate: aggregate(runs),
        });
    }
    return reports;
}

/** Runs every experiment. `log` receives progress lines so long runs stay visible. */
export async function runBalanceLab(options: LabOptions = {}): Promise<BalanceLabReport> {
    const seedCount = options.seeds ?? 8;
    const maxTurns = options.maxTurns ?? 200;
    const seeds = seedRange(seedCount);
    const log = options.log ?? (() => {});

    log(`[balanceLab] damage maths...`);
    const damage = await runDamageMath();

    log(`[balanceLab] effect mechanics...`);
    const effects = await runEffectMechanics();

    log(`[balanceLab] healing duels (${HEAL_KITS.length} kits x 3 modes x ${seedCount} seeds)...`);
    const heal = await runHealReport(seeds, maxTurns);

    log(`[balanceLab] buff duels (${BUFF_KITS.length} kits x 3 modes x ${seedCount} seeds)...`);
    const buffs = await runBuffReport(seeds, maxTurns);

    log(`[balanceLab] stat duels...`);
    const stats = await runStatsReport(seeds, maxTurns);

    log(`[balanceLab] support economics...`);
    const support = buildSupportEconomics(heal);

    log(`[balanceLab] stats models over the roster...`);
    const models = await runStatsModels();

    return { damage, effects, heal, buffs, stats, support, models };
}

/* ------------------------------------------------------------------ */
/* Report formatting                                                   */
/* ------------------------------------------------------------------ */

function pct(value: number, digits = 1): string {
    return `${value.toFixed(digits)}%`;
}

function fixed(value: number, digits = 1): string {
    return Number.isFinite(value) ? value.toFixed(digits) : 'inf';
}

function stoppedText(value: Aggregate): string {
    return Object.entries(value.stopped)
        .map(([reason, count]) => `${reason}=${count}`)
        .join(' ');
}

function bar(value: number, scale: number, width = 20): string {
    const filled = Math.max(0, Math.min(width, Math.round((value / Math.max(scale, 1e-9)) * width)));
    return `${'#'.repeat(filled)}${'.'.repeat(width - filled)}`;
}

/** Human-readable report, printed by the gated runner. */
export function formatBalanceLabReport(report: BalanceLabReport): string[] {
    const lines: string[] = [];
    const push = (line = '') => lines.push(line);

    push('==============================================================');
    push(' BALANCE LAB — healing, buffs and stats');
    push('==============================================================');

    push('');
    push('--- 1. DAMAGE MATHS (deterministic, roll:false) ---');
    push(`Benchmark: ATK ${report.damage.base.attack} vs DEF ${report.damage.base.defense}, PWR ${report.damage.base.power}`);
    push(`Damage ${report.damage.base.damage} = mitigation ${report.damage.base.mitigation.toFixed(3)} x PWR ${report.damage.base.power}`
        + ` x element ${report.damage.base.elementMultiplier} (chain ${report.damage.base.chainMatches ? 'exact' : 'MISMATCH'})`);
    push(`Elasticity — ATK ${report.damage.elasticity.attack.toFixed(3)}, PWR ${report.damage.elasticity.power.toFixed(3)},`
        + ` DEF ${report.damage.elasticity.defense.toFixed(3)}`);
    push(`+20% ATK = ${report.damage.equivalence.attackDamage} dmg | +20% PWR = ${report.damage.equivalence.powerDamage} dmg`
        + ` | ratio ${report.damage.equivalence.ratio.toFixed(3)}`);
    push('');
    push('ATK sweep (DEF 60, PWR 40):');
    for (const point of report.damage.attackSweep) {
        push(`  ATK ${String(point.input).padStart(3)} -> ${String(point.damage).padStart(4)} ${bar(point.damage, 120)}`);
    }
    push('PWR sweep (ATK 80, DEF 60):');
    for (const point of report.damage.powerSweep) {
        push(`  PWR ${String(point.input).padStart(3)} -> ${String(point.damage).padStart(4)} ${bar(point.damage, 90)}`);
    }
    push('DEF sweep (ATK 80, PWR 40):');
    for (const point of report.damage.defenseSweep) {
        push(`  DEF ${String(point.input).padStart(3)} -> ${String(point.damage).padStart(4)} ${bar(point.damage, 90)}`);
    }
    push('Marginal value of +10 DEF:');
    for (const point of report.damage.defenseMarginal) {
        push(`  DEF ${String(point.from).padStart(3)} -> ${String(point.from + 10).padStart(3)}: -${pct(point.reductionPct)} damage`);
    }

    push('');
    push('--- 2. BUFF / DEBUFF MECHANICS ---');
    push(`+${report.effects.attackBuff.percent}% ATK: ${report.effects.attackBuff.before} -> ${report.effects.attackBuff.after}`
        + ` (${pct(report.effects.attackBuff.gainPct)}), break-even after ${fixed(report.effects.attackBuff.breakEvenAttacks, 2)} attacks`);
    push(`-${report.effects.defenseDebuff.flat} DEF: ${report.effects.defenseDebuff.before} -> ${report.effects.defenseDebuff.after}`
        + ` (${pct(report.effects.defenseDebuff.gainPct)}), break-even after ${fixed(report.effects.defenseDebuff.breakEvenAttacks, 2)} attacks`);
    for (const check of report.effects.checks) {
        push(`  [${check.matches ? 'ok' : 'FAIL'}] ${check.label} -> ${check.actual.toFixed(2)}`);
    }

    push('');
    push('--- 3. HEALING DUELS (reference-MATK healer vs a +25% ATK bruiser) ---');
    push(`Control (no heal skills): win ${pct(report.heal.control.winRate * 100)}`
        + ` rounds ${report.heal.control.avgRounds.toFixed(1)}`
        + ` dealt ${report.heal.control.avgDamageDealt.toFixed(0)}`
        + ` taken ${report.heal.control.avgDamageTaken.toFixed(0)}`
        + ` hpLeft ${report.heal.control.avgHpLeft.toFixed(0)}`
        + ` [${stoppedText(report.heal.control)}]`);
    push(`Damage per enemy attack action: ${report.heal.kits[0]?.damagePerEnemyAction.toFixed(1) ?? '0'}`);
    for (const entry of report.heal.kits) {
        push('');
        push(`${entry.kit.label} (${entry.kit.skillIds.join(', ') || 'weapon only'})`);
        const row = (label: string, value: Aggregate) => push(
            `  ${label.padEnd(10)} win ${pct(value.winRate * 100).padStart(6)}`
            + ` rounds ${value.avgRounds.toFixed(1).padStart(4)}`
            + ` dealt ${value.avgDamageDealt.toFixed(0).padStart(4)}`
            + ` taken ${value.avgDamageTaken.toFixed(0).padStart(4)}`
            + ` hpLeft ${value.avgHpLeft.toFixed(0).padStart(4)}`
            + ` heal ${value.avgHealing.toFixed(0).padStart(4)}`
            + ` healActs ${value.avgHealActions.toFixed(1)}`
            + ` atkActs ${value.avgAttackActions.toFixed(1)}`,
        );
        row('allowed', entry.allowed);
        row('forbidden', entry.forbidden);
        row('demand50', entry.demanded);
        push(`  stops: allowed [${stoppedText(entry.allowed)}] forbidden [${stoppedText(entry.forbidden)}]`
            + ` demand [${stoppedText(entry.demanded)}]`);
        push(`  heal/action ${entry.healingPerHealAction.toFixed(1)} vs damage/enemy action`
            + ` ${entry.damagePerEnemyAction.toFixed(1)} -> throughput ${entry.throughputRatio.toFixed(2)}x`);
        push(`  AI heal appetite: allowed ${entry.allowed.avgHealActions.toFixed(1)} casts/run,`
            + ` demanded ${entry.demanded.avgHealActions.toFixed(1)}`);
        push(`  effective heal per cast: ${pct(entry.effectiveHealFraction)} of authored per cast`
            + ` | break-even buff x${fixed(entry.breakEvenHealBuff, 2)}`);
        push(`  heal value: win-rate delta ${(entry.allowed.winRate - entry.forbidden.winRate >= 0 ? '+' : '')}`
            + `${pct((entry.allowed.winRate - entry.forbidden.winRate) * 100)} (allowed vs forbidden),`
            + ` ${(entry.demanded.winRate - entry.forbidden.winRate >= 0 ? '+' : '')}`
            + `${pct((entry.demanded.winRate - entry.forbidden.winRate) * 100)} (demanded vs forbidden)`);
    }

    push('');
    push('--- 4. BUFF / DEBUFF DUELS ---');
    for (const entry of report.buffs) {
        push('');
        push(`${entry.kit.label} (${entry.kit.skillIds.join(', ')})`);
        const row = (label: string, value: Aggregate) => push(
            `  ${label.padEnd(9)} win ${pct(value.winRate * 100).padStart(6)}`
            + ` rounds ${value.avgRounds.toFixed(1).padStart(4)}`
            + ` dealt ${value.avgDamageDealt.toFixed(0).padStart(4)}`
            + ` taken ${value.avgDamageTaken.toFixed(0).padStart(4)}`
            + ` buffActs ${value.avgBuffActions.toFixed(1)}`
            + ` atkActs ${value.avgAttackActions.toFixed(1)}`,
        );
        row('allowed', entry.allowed);
        row('forbidden', entry.forbidden);
        row('forced r1', entry.forced);
    }

    push('');
    push('--- 5. STATS DUELS (same kit, only ATK differs) ---');
    for (const entry of report.stats) {
        const allyHit = entry.aggregate.avgDamageDealt / Math.max(1, entry.aggregate.avgAttackActions);
        const enemyHit = entry.aggregate.avgEnemyDamageDealt / Math.max(1, entry.aggregate.avgEnemyAttackActions);
        push(`  ${entry.label.padEnd(28)} win ${pct(entry.aggregate.winRate * 100).padStart(6)}`
            + ` rounds ${entry.aggregate.avgRounds.toFixed(1).padStart(4)}`
            + ` dealt ${entry.aggregate.avgDamageDealt.toFixed(0).padStart(4)}`
            + ` taken ${entry.aggregate.avgDamageTaken.toFixed(0).padStart(4)}`
            + ` | per attack ${allyHit.toFixed(1)} vs ${enemyHit.toFixed(1)}`
            + ` (${(allyHit / Math.max(1e-9, enemyHit)).toFixed(2)}x)`);
    }

    push('');
    push('--- 6. SUPPORT ECONOMICS (does a cast pay for its turn?) ---');
    push(`Reference attack mana ${report.support.referenceAttackMana}.`);
    push('window value >= 1 repays the cast turn; below 0.75 the cast loses tempo outright.');
    push('heals: value = heal / damage per enemy action. buffs/debuffs: value = gain x duration.');
    push('');
    push('  id                    kind    window  value  needs   mana  vsAtk  maxMana  verdict');
    for (const row of report.support.rows) {
        const needs = Number.isFinite(row.requiredWindowTurns) ? `${row.requiredWindowTurns}t` : '--';
        push(`  ${row.id.padEnd(20)}  ${row.kind.padEnd(6)}  ${`${row.windowTurns}t`.padStart(5)}`
            + `  ${row.windowValue.toFixed(2).padStart(5)}`
            + `  ${needs.padStart(5)}`
            + `  ${String(row.manaCost).padStart(4)}`
            + `  ${`${row.costVsAttack.toFixed(1)}x`.padStart(5)}`
            + `  ${row.maxRationalMana.toFixed(1).padStart(6)}`
            + `  ${row.verdict.padEnd(6)} ${row.note}`);
    }
    push('  needs = duration the effect would require at its authored strength.');
    push('  maxMana = most mana it could charge and still be a fair trade at this window.');

    push('');
    push('--- 7. STATS MODELS OVER THE ROSTER ---');
    const models = report.models;
    push(`Roster: ${models.characters} characters, ${models.mobs} mobs.`);
    push(`  char ATK ${models.characterAttack.min}/${models.characterAttack.median}/${models.characterAttack.max}`
        + ` | mob PDEF ${models.mobDefense.min}/${models.mobDefense.median}/${models.mobDefense.max}`
        + ` | mob HP ${models.mobHealth.min}/${models.mobHealth.median}/${models.mobHealth.max}`);
    push(`  ATK/PDEF ratio: median ${models.ratio.median.toFixed(2)}, p90 ${models.ratio.p90.toFixed(2)}`);
    push('');
    push('  model                             +1ATK@40   @80    @120   ATK-heavy/PW-heavy  cap%  decimation');
    for (const row of models.models) {
        const [at40, at80, at120] = row.marginal;
        const mark = (value: { gainPct: number; atCap: boolean }) =>
            `${value.gainPct.toFixed(2)}${value.atCap ? '*' : ' '}`.padStart(8);
        const defense = row.defenseValue
            .map((entry) => `+10@${entry.defense} -${entry.reductionPct.toFixed(1)}%`)
            .join(' ');
        push(`  ${row.label.padEnd(32)} ${mark(at40)} ${mark(at80)} ${mark(at120)}`
            + `  ${row.symmetry.ratio.toFixed(2)}x`.padEnd(10)
            + `  ${row.saturationPct.toFixed(0).padStart(4)}`
            + `  ${row.decimation.defender} ${row.decimation.hpPct.toFixed(0)}% HP`);
        push(`    ATK heavy ${row.symmetry.attackHeavy.toFixed(0)} vs PW heavy ${row.symmetry.powerHeavy.toFixed(0)}`
            + ` | decimation ${row.decimation.attacker} -> ${row.decimation.damage.toFixed(0)} dmg`
            + ` | ${defense}`);
    }
    push('  * = already at the mitigation cap: further attack is worth nothing.');
    push('  ATK-heavy/PW-heavy = ATK 120 + PWR 40 over ATK 40 + PWR 120 (1.00 = interchangeable).');

    push('');
    push('==============================================================');
    return lines;
}
