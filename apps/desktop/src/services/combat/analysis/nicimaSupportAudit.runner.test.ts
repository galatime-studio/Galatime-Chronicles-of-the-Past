/**
 * Opt-in support audit for Nicima. It runs the campaign party with four
 * different Nicima kits and reports what her turns actually produce.
 *
 * Skipped unless `NICIMA_AUDIT=1`:
 *
 * ```powershell
 * cd apps/desktop
 * $env:NICIMA_AUDIT="1"; $env:NICIMA_AUDIT_SEEDS="12"
 * npx vitest run src/services/combat/analysis/nicimaSupportAudit.runner.test.ts --reporter=verbose --silent=false
 * ```
 */

import { describe, expect, it } from 'vitest';
import { utilityAiPolicy } from '@/services/combat/ai/training/baselinePolicies';
import { resetHeadlessSessions, runHeadlessCombat } from '@/services/combat/ai/training/headlessRunner';
import { buildCombatStats } from '@/services/combat/unitFactory';
import { getAllCharactersData, getAllMobsData } from '@/services/entityService';
import { CAMPAIGN_LADDER, CAMPAIGN_PARTY } from '@/services/combat/analysis/campaignSim';
import type { AiGeneratedUnitSpec, AiTrainingScenario } from '@/types/AiTrainingType';
import type { CombatLine, CombatStats, CombatUnit } from '@/types/CombatType';
import type { CharacterData, MobData } from '@/types/EntityDataType';

const enabled = process.env.NICIMA_AUDIT === '1';
const parsedSeeds = Number(process.env.NICIMA_AUDIT_SEEDS ?? '12');
const seeds = Number.isFinite(parsedSeeds) ? Math.max(1, Math.round(parsedSeeds)) : 12;

const NICIMA_ID = 'nicima';
const NICIMA_UNIT_ID = 'allies_rear_1_nicima';

type KitId = 'support' | 'damage' | 'heals' | 'buffs';

const KITS: Record<KitId, string[]> = {
    support: ['radiant_mend', 'morning_blessing', 'ward_of_light', 'smite'],
    damage: ['smite'],
    heals: ['radiant_mend', 'smite'],
    buffs: ['morning_blessing', 'ward_of_light', 'smite'],
};

const BUFF_EFFECTS = new Set(['morning_blessing_effect', 'ward_of_light_effect']);

interface AuditRun {
    won: boolean;
    rounds: number;
    hpLeftPct: number;
    fallen: number;
    nicimaHealing: number;
    partyHealing: number;
    buffApplications: number;
    nicimaActions: Record<string, number>;
    healingByAction: Record<string, number>;
}

interface AuditSummary {
    kit: KitId;
    battle: string;
    scale: number;
    runs: number;
    winRate: number;
    avgRounds: number;
    avgHpLeftPct: number;
    avgFallen: number;
    avgNicimaHealing: number;
    avgPartyHealing: number;
    avgBuffApplications: number;
    actions: Record<string, number>;
    healingByAction: Record<string, number>;
}

const SCALED_FIELDS: readonly (keyof CombatStats)[] = [
    'maxHp',
    'physicalAttack',
    'magicalAttack',
    'physicalDefense',
    'magicalDefense',
    'speed',
];

function scaleStats(base: CombatStats, factor: number): CombatStats {
    if (factor === 1) return base;
    const stats: CombatStats = { ...base };
    for (const field of SCALED_FIELDS) {
        stats[field] = Math.max(1, Math.round(base[field] * factor));
    }
    return stats;
}

function unitSpec(
    key: string,
    entityId: string,
    entityType: 'mob' | 'character',
    side: 'allies' | 'enemies',
    line: CombatLine,
    slot: number,
    stats: CombatStats,
    skillIds?: string[],
): AiGeneratedUnitSpec {
    return {
        key,
        entityId,
        entityType,
        side,
        line,
        slot,
        isPlayerControlled: false,
        stats,
        ...(skillIds ? { skillIds } : {}),
    };
}

function buildScenario(
    battleIndex: number,
    kit: KitId,
    scale: number,
    seed: number,
    characters: Map<string, CharacterData>,
    mobs: Map<string, MobData>,
): AiTrainingScenario {
    const battle = CAMPAIGN_LADDER[battleIndex];
    if (!battle) throw new Error(`unknown battle ${battleIndex}`);

    const partyUnits = CAMPAIGN_PARTY.map((member) => {
        const character = characters.get(member.id);
        if (!character) throw new Error(`unknown character ${member.id}`);
        return unitSpec(
            `party_${member.id}`,
            member.id,
            'character',
            'allies',
            member.line,
            member.slot,
            scaleStats(buildCombatStats(character), scale),
            member.id === NICIMA_ID ? KITS[kit] : undefined,
        );
    });

    const enemyUnits = battle.enemies.map((enemy) => {
        const source = enemy.type === 'character'
            ? characters.get(enemy.id)
            : mobs.get(enemy.id);
        if (!source) throw new Error(`unknown enemy ${enemy.id}`);
        return unitSpec(
            `enemy_${enemy.id}_${enemy.line}_${enemy.slot}`,
            enemy.id,
            enemy.type,
            'enemies',
            enemy.line,
            enemy.slot,
            scaleStats(buildCombatStats(source), 1),
        );
    });

    return {
        id: `${battle.id}:${kit}:${scale}:${seed}`,
        seed,
        split: 'test',
        encounter: {
            id: battle.id,
            name: battle.label,
            allies: partyUnits.map((unit) => ({
                entityId: unit.entityId,
                entityType: unit.entityType,
                line: unit.line,
                isPlayerControlled: false,
            })),
            enemies: enemyUnits.map((unit) => ({
                entityId: unit.entityId,
                entityType: unit.entityType,
                line: unit.line,
                isPlayerControlled: false,
            })),
        },
        units: [...partyUnits, ...enemyUnits],
        formation: 'mixed',
        expectedRounds: 12,
        maxTurns: 220,
    };
}

function hpFraction(units: readonly CombatUnit[]): number {
    const party = units.filter((unit) => unit.side === 'allies');
    const maximum = party.reduce((sum, unit) => sum + unit.stats.maxHp, 0);
    const current = party.reduce(
        (sum, unit) => sum + (unit.status === 'alive' ? Math.max(0, unit.currentHp) : 0),
        0,
    );
    return maximum > 0 ? current / maximum : 0;
}

function readRun(
    units: readonly CombatUnit[],
    history: Awaited<ReturnType<typeof runHeadlessCombat>>['history'],
    outcome: string | null,
    rounds: number,
): AuditRun {
    const nicimaActions: Record<string, number> = {};
    const healingByAction: Record<string, number> = {};
    let nicimaHealing = 0;
    let partyHealing = 0;
    let buffApplications = 0;

    const byId = new Map(units.map((unit) => [unit.id, unit]));

    for (const entry of history) {
        for (const event of entry.events) {
            if (event.type === 'action_used' && event.actorId === NICIMA_UNIT_ID) {
                nicimaActions[event.actionId] = (nicimaActions[event.actionId] ?? 0) + 1;
            } else if (event.type === 'healed') {
                const target = byId.get(event.resolution.targetId);
                if (target?.side === 'allies') {
                    partyHealing += event.resolution.amount;
                    if (event.resolution.sourceId === NICIMA_UNIT_ID) {
                        nicimaHealing += event.resolution.amount;
                        healingByAction[event.resolution.actionId] = (
                            healingByAction[event.resolution.actionId] ?? 0
                        ) + event.resolution.amount;
                    }
                }
            } else if (event.type === 'effect_applied' && BUFF_EFFECTS.has(event.effectId)) {
                buffApplications += 1;
            }
        }
    }

    return {
        won: outcome === 'victory',
        rounds,
        hpLeftPct: hpFraction(units),
        fallen: units.filter((unit) => unit.side === 'allies' && unit.status !== 'alive').length,
        nicimaHealing,
        partyHealing,
        buffApplications,
        nicimaActions,
        healingByAction,
    };
}

function mergeCounts(target: Record<string, number>, source: Record<string, number>): void {
    for (const [key, value] of Object.entries(source)) target[key] = (target[key] ?? 0) + value;
}

function summarise(
    kit: KitId,
    battle: string,
    scale: number,
    runs: readonly AuditRun[],
): AuditSummary {
    const count = Math.max(1, runs.length);
    const actions: Record<string, number> = {};
    const healingByAction: Record<string, number> = {};
    for (const run of runs) {
        mergeCounts(actions, run.nicimaActions);
        mergeCounts(healingByAction, run.healingByAction);
    }

    return {
        kit,
        battle,
        scale,
        runs: runs.length,
        winRate: runs.filter((run) => run.won).length / count,
        avgRounds: runs.reduce((sum, run) => sum + run.rounds, 0) / count,
        avgHpLeftPct: runs.reduce((sum, run) => sum + run.hpLeftPct, 0) / count,
        avgFallen: runs.reduce((sum, run) => sum + run.fallen, 0) / count,
        avgNicimaHealing: runs.reduce((sum, run) => sum + run.nicimaHealing, 0) / count,
        avgPartyHealing: runs.reduce((sum, run) => sum + run.partyHealing, 0) / count,
        avgBuffApplications: runs.reduce((sum, run) => sum + run.buffApplications, 0) / count,
        actions,
        healingByAction,
    };
}

function pct(value: number): string {
    return `${(value * 100).toFixed(0)}%`.padStart(4);
}

function printReport(summaries: readonly AuditSummary[]): void {
    console.log('');
    console.log('NICIMA SUPPORT AUDIT');
    console.log('====================');

    for (const summary of summaries) {
        console.log('');
        console.log(
            `${summary.battle} @ ${Math.round(summary.scale * 100)}%`
            + ` | ${summary.kit} | ${summary.runs} seeds`,
        );
        console.log(
            `  win ${pct(summary.winRate)} | rounds ${summary.avgRounds.toFixed(1)}`
            + ` | hp left ${pct(summary.avgHpLeftPct)} | fallen ${summary.avgFallen.toFixed(1)}`
            + ` | Nicima heal ${summary.avgNicimaHealing.toFixed(0)}`
            + ` | party heal ${summary.avgPartyHealing.toFixed(0)}`
            + ` | buff apps ${summary.avgBuffApplications.toFixed(1)}`,
        );
        console.log(
            `  Nicima actions: ${Object.entries(summary.actions)
                .sort((a, b) => b[1] - a[1])
                .map(([action, count]) => `${action} ${count}`)
                .join(', ') || '-'}`,
        );
        console.log(
            `  heal by action: ${Object.entries(summary.healingByAction)
                .sort((a, b) => b[1] - a[1])
                .map(([action, amount]) => `${action} ${Math.round(amount)}`)
                .join(', ') || '-'}`,
        );
    }
    console.log('');
}

describe.skipIf(!enabled)('Nicima support audit', () => {
    it('measures heals, buffs and kit value', async () => {
        const characters = await getAllCharactersData();
        const mobs = await getAllMobsData();
        const characterMap = new Map(characters.map((character) => [character.id, character]));
        const mobMap = new Map(mobs.map((mob) => [mob.id, mob]));

        const scenarios: { battleIndex: number; scale: number }[] = [
            { battleIndex: 2, scale: 1 },
            { battleIndex: 2, scale: 0.625 },
            { battleIndex: 9, scale: 1 },
            { battleIndex: 9, scale: 0.625 },
        ];

        const summaries: AuditSummary[] = [];
        for (const scenario of scenarios) {
            for (const kit of Object.keys(KITS) as KitId[]) {
                const runs: AuditRun[] = [];
                for (let seed = 1; seed <= seeds; seed += 1) {
                    const result = await runHeadlessCombat({
                        scenario: buildScenario(
                            scenario.battleIndex,
                            kit,
                            scenario.scale,
                            seed,
                            characterMap,
                            mobMap,
                        ),
                        policy: utilityAiPolicy,
                        protagonistId: 'party_arthur',
                        seed: seed * 1000 + scenario.battleIndex,
                        difficulty: 'hard',
                    });
                    resetHeadlessSessions();
                    runs.push(readRun(
                        result.state.units,
                        result.history,
                        result.state.outcome,
                        result.state.round,
                    ));
                }
                summaries.push(summarise(
                    kit,
                    CAMPAIGN_LADDER[scenario.battleIndex]?.label ?? `battle ${scenario.battleIndex}`,
                    scenario.scale,
                    runs,
                ));
            }
        }

        printReport(summaries);
        expect(summaries).toHaveLength(scenarios.length * Object.keys(KITS).length);
    }, 1_800_000);
});
