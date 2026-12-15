/**
 * Deep campaign analysis — 200 real chapter runs per difficulty plus the
 * isolated Kelly fight, exported as CSVs and an automatic Markdown report.
 *
 * The engine is `campaignRunSim`: this module only drives it, aggregates the
 * per-unit traces and writes them out. The campaign arm is the run a player
 * actually gets (`authored` stats + XP stat upgrades, gauntlet into the boss), and the
 * isolated arm is the boss profile at the chapter-end party scale
 * ({@link RUN_CHAPTER_END_SCALE}) with Raphael at his story scale, full HP and
 * the boss kit.
 *
 * The party always plays at `AI_BEST_TUNING`; only the opponents read the
 * difficulty, exactly like the game (`ai-difficulty` spec).
 *
 * Driven by `campaignDeepAnalysis.runner.test.ts`, skipped unless
 * `CAMPAIGN_DEEP=1`.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Difficulty } from '@/constants/DifficultyConstants';
import { renderCampaignDeepMarkdown } from './campaignDeepMarkdown';
import { BOSS_MINION_SCALE, CAMPAIGN_LADDER } from './campaignSim';
import {
    BOSS_PROFILES,
    RAPHAEL_BOSS_SCALE,
    RUN_CHAPTER_END_SCALE,
    runCampaignRunReport,
    type BattleTrace,
    type BattleUnitTrace,
    type BossProfile,
    type BossRun,
    type BossSummary,
    type RunArm,
    type RunArmSummary,
    type RunTrace,
} from './campaignRunSim';

/** Seeds per difficulty used by the opt-in runner unless overridden. */
export const DEFAULT_DEEP_SEEDS = 200;

/** The real chapter run: authored stats plus the stat upgrades the XP actually buys. */
export const DEEP_RUN_ARM: RunArm = {
    mode: 'authored',
    bossEntry: 'gauntlet',
};

/** The boss in isolation: authored Kelly + two escorts, all at 85% bulk. */
const DEEP_BOSS_PROFILE: BossProfile = (() => {
    const profile = BOSS_PROFILES.find((entry) => entry.id === 'base');
    if (!profile) throw new Error('[campaignDeepAnalysis] boss profile "base" is missing');
    return profile;
})();

const BOSS_BATTLE_ID = CAMPAIGN_LADDER[CAMPAIGN_LADDER.length - 1]?.id ?? 'kelly';

/** Default folder: `<repo>/analysis/campaign-deep-<stamp>`. */
function defaultOutputRoot(): string {
    const here = path.dirname(fileURLToPath(import.meta.url));
    return path.resolve(here, '../../../../../../analysis');
}

function stamp(): string {
    const now = new Date();
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-`
        + `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

export interface CampaignDeepOptions {
    /** Seeds per difficulty. */
    seeds: number;
    difficulties: readonly Difficulty[];
    /** Overrides the timestamped folder; the difficulty runs all land together. */
    outputDir?: string;
    maxTurns?: number;
    bossMaxTurns?: number;
    /** Overrides the default Raphael boss scale (1 = authored stats). */
    raphaelBossScale?: number;
    /** Overrides the boss wave minion quality (1 = authored stats). */
    bossMinionScale?: number;
    /** Nicima sits out the Kelly fight only. */
    withoutNicima?: boolean;
    log?: (line: string) => void;
    /** Set to false to run without writing files (tests). */
    writeFiles?: boolean;
}

export interface DifficultyDeepRun {
    difficulty: Difficulty;
    campaign: RunArmSummary;
    boss: BossSummary;
}

export interface CampaignDeepReport {
    seeds: number;
    /** Fraction of Raphael's authored stats used in the Kelly fight. */
    raphaelBossScale: number;
    /** Quality of the boss wave minions (1 = authored stats). */
    bossMinionScale: number;
    /** Whether Nicima sat out the Kelly fight. */
    withoutNicima: boolean;
    outputDir: string | null;
    difficulties: DifficultyDeepRun[];
    files: string[];
}

// ---------------------------------------------------------------------------
// Aggregation
// ---------------------------------------------------------------------------

type CsvValue = string | number | boolean | null;
type CsvRow = readonly CsvValue[];

function avg(values: readonly number[]): number {
    if (values.length === 0) return 0;
    return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function pct(value: number): number {
    return Math.round(value * 10000) / 100;
}

function csvCell(value: CsvValue): string {
    if (value === null) return '';
    const text = String(value);
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function csvDocument(rows: readonly CsvRow[]): string {
    // The BOM keeps Excel from mangling accented names.
    return `\uFEFF${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

function actionLine(counts: Readonly<Record<string, number>>): string {
    return Object.entries(counts)
        .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
        .slice(0, 8)
        .map(([name, count]) => `${name} x${count}`)
        .join('; ');
}

interface UnitAggregate {
    unitId: string;
    entityId: string;
    name: string;
    side: BattleUnitTrace['side'];
    battles: number;
    deaths: number;
    damageDealt: number;
    damageTaken: number;
    healingDone: number;
    healingReceived: number;
    actions: number;
    items: number;
    hpFractionSum: number;
    actionCounts: Record<string, number>;
}

function emptyAggregate(trace: BattleUnitTrace): UnitAggregate {
    return {
        unitId: trace.unitId,
        entityId: trace.entityId,
        name: trace.name,
        side: trace.side,
        battles: 0,
        deaths: 0,
        damageDealt: 0,
        damageTaken: 0,
        healingDone: 0,
        healingReceived: 0,
        actions: 0,
        items: 0,
        hpFractionSum: 0,
        actionCounts: {},
    };
}

function foldUnit(aggregate: UnitAggregate, trace: BattleUnitTrace): void {
    aggregate.battles += 1;
    if (!trace.survived || trace.defeatedRound !== null) aggregate.deaths += 1;
    aggregate.damageDealt += trace.damageDealt;
    aggregate.damageTaken += trace.damageTaken;
    aggregate.healingDone += trace.healingDone;
    aggregate.healingReceived += trace.healingReceived;
    aggregate.actions += trace.actions;
    aggregate.items += trace.items;
    aggregate.hpFractionSum += trace.hpFraction;
    for (const [name, count] of Object.entries(trace.actionCounts)) {
        aggregate.actionCounts[name] = (aggregate.actionCounts[name] ?? 0) + count;
    }
}

function aggregateUnits(
    traces: readonly BattleUnitTrace[],
    side?: BattleUnitTrace['side'],
): UnitAggregate[] {
    const byId = new Map<string, UnitAggregate>();
    for (const trace of traces) {
        if (side && trace.side !== side) continue;
        const existing = byId.get(trace.unitId);
        if (existing) foldUnit(existing, trace);
        else {
            const aggregate = emptyAggregate(trace);
            foldUnit(aggregate, trace);
            byId.set(trace.unitId, aggregate);
        }
    }
    return [...byId.values()];
}

function campaignUnits(run: RunTrace): BattleUnitTrace[] {
    return run.battles.flatMap((battle) => battle.units);
}

function bossUnits(run: BossRun): BattleUnitTrace[] {
    return run.units;
}

// ---------------------------------------------------------------------------
// CSV rows
// ---------------------------------------------------------------------------

const RUN_HEADER: CsvRow = [
    'difficulty',
    'seed',
    'mode',
    'boss_entry',
    'battles_cleared',
    'reached_boss',
    'boss_won',
    'end_reason',
    'gold_earned',
    'gold_spent',
    'gold_left',
    'potions_used',
    'skill_points_earned',
    'last_stat_fraction',
    'final_hp_pct',
    'boss_entry_hp_pct',
    'boss_rounds',
    'boss_end_hp_pct',
    'boss_potions',
];

function runRow(difficulty: Difficulty, arm: RunArmSummary, run: RunTrace): CsvRow {
    const boss = run.battles.find((battle) => battle.battleId === BOSS_BATTLE_ID);
    return [
        difficulty,
        run.seed,
        arm.mode,
        arm.bossEntry,
        run.battlesCleared,
        run.reachedBoss,
        run.bossWon,
        run.endReason ?? '',
        run.goldEarned,
        run.goldSpent,
        run.goldLeft,
        run.potionsUsed,
        run.skillPointsEarned,
        pct(run.lastStatFraction),
        pct(run.finalHpPct),
        boss ? pct(boss.startHpPct) : '',
        boss ? boss.rounds : '',
        boss ? pct(boss.endHpPct) : '',
        boss ? boss.potionsUsed : '',
    ];
}

const BATTLE_HEADER: CsvRow = [
    'difficulty',
    'seed',
    'battle_id',
    'label',
    'outcome',
    'mode',
    'rounds',
    'start_hp_pct',
    'end_hp_pct',
    'damage_dealt',
    'damage_taken',
    'healing_done',
    'potions_used',
    'gold_earned',
    'xp_gained',
    'skill_points_gained',
    'stat_fraction',
    'stop_reason',
    'stall_detail',
];

function battleRow(difficulty: Difficulty, arm: RunArmSummary, seed: number, battle: BattleTrace): CsvRow {
    return [
        difficulty,
        seed,
        battle.battleId,
        battle.label,
        battle.outcome,
        arm.mode,
        battle.rounds,
        pct(battle.startHpPct),
        pct(battle.endHpPct),
        battle.damageDealt,
        battle.damageTaken,
        battle.healingDone,
        battle.potionsUsed,
        battle.goldEarned,
        battle.xpGained,
        battle.skillPointsGained,
        pct(battle.statFraction),
        battle.stopReason,
        battle.stallDetail ?? '',
    ];
}

const UNIT_HEADER: CsvRow = [
    'difficulty',
    'seed',
    'battle_id',
    'unit_id',
    'entity_id',
    'name',
    'side',
    'line',
    'slot',
    'max_hp',
    'end_hp',
    'hp_pct',
    'survived',
    'defeated_round',
    'damage_dealt',
    'damage_taken',
    'healing_done',
    'healing_received',
    'actions',
    'items',
];

function unitRow(
    difficulty: Difficulty,
    seed: number,
    battleId: string,
    unit: BattleUnitTrace,
): CsvRow {
    return [
        difficulty,
        seed,
        battleId,
        unit.unitId,
        unit.entityId,
        unit.name,
        unit.side,
        unit.line,
        unit.slot,
        unit.maxHp,
        unit.endHp,
        pct(unit.hpFraction),
        unit.survived,
        unit.defeatedRound ?? '',
        unit.damageDealt,
        unit.damageTaken,
        unit.healingDone,
        unit.healingReceived,
        unit.actions,
        unit.items,
    ];
}

const ACTION_HEADER: CsvRow = [
    'difficulty',
    'seed',
    'battle_id',
    'unit_id',
    'entity_id',
    'side',
    'action',
    'count',
];

function actionRows(
    difficulty: Difficulty,
    seed: number,
    battleId: string,
    units: readonly BattleUnitTrace[],
): CsvRow[] {
    return units.flatMap((unit) => Object.entries(unit.actionCounts)
        .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
        .map(([action, count]) => [
            difficulty,
            seed,
            battleId,
            unit.unitId,
            unit.entityId,
            unit.side,
            action,
            count,
        ]));
}

const BOSS_RUN_HEADER: CsvRow = [
    'difficulty',
    'seed',
    'won',
    'rounds',
    'stopped_reason',
    'hp_left_pct',
    'fallen',
    'potions_used',
    'damage_dealt',
    'damage_taken',
    'healing_done',
];

function bossRunRow(difficulty: Difficulty, run: BossRun): CsvRow {
    return [
        difficulty,
        run.seed,
        run.won,
        run.rounds,
        run.stoppedReason,
        pct(run.hpLeftPct),
        run.fallen,
        run.potionsUsed,
        run.damageDealt,
        run.damageTaken,
        run.healingDone,
    ];
}

const BOSS_UNIT_HEADER: CsvRow = [
    'difficulty',
    'seed',
    'unit_id',
    'entity_id',
    'name',
    'side',
    'line',
    'slot',
    'max_hp',
    'end_hp',
    'hp_pct',
    'survived',
    'defeated_round',
    'damage_dealt',
    'damage_taken',
    'healing_done',
    'healing_received',
    'actions',
    'items',
];

function bossUnitRow(difficulty: Difficulty, seed: number, unit: BattleUnitTrace): CsvRow {
    return [
        difficulty,
        seed,
        unit.unitId,
        unit.entityId,
        unit.name,
        unit.side,
        unit.line,
        unit.slot,
        unit.maxHp,
        unit.endHp,
        pct(unit.hpFraction),
        unit.survived,
        unit.defeatedRound ?? '',
        unit.damageDealt,
        unit.damageTaken,
        unit.healingDone,
        unit.healingReceived,
        unit.actions,
        unit.items,
    ];
}

const BOSS_ACTION_HEADER: CsvRow = [
    'difficulty',
    'seed',
    'unit_id',
    'entity_id',
    'side',
    'action',
    'count',
];

function bossActionRowsFor(
    difficulty: Difficulty,
    seed: number,
    units: readonly BattleUnitTrace[],
): CsvRow[] {
    return units.flatMap((unit) => Object.entries(unit.actionCounts)
        .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
        .map(([action, count]) => [
            difficulty,
            seed,
            unit.unitId,
            unit.entityId,
            unit.side,
            action,
            count,
        ]));
}

const ROUTE_HEADER: CsvRow = [
    'difficulty',
    'battle_id',
    'label',
    'reached',
    'wins',
    'win_rate',
    'stalls',
    'avg_start_hp_pct',
    'avg_end_hp_pct',
    'avg_rounds',
    'avg_damage_dealt',
    'avg_damage_taken',
    'avg_healing',
    'avg_potions',
    'stops',
];

const HERO_HEADER: CsvRow = [
    'difficulty',
    'unit_id',
    'entity_id',
    'name',
    'side',
    'battles',
    'deaths',
    'damage_dealt',
    'avg_damage_dealt',
    'damage_taken',
    'avg_damage_taken',
    'healing_done',
    'avg_healing_done',
    'healing_received',
    'actions',
    'items',
    'avg_end_hp_pct',
    'top_actions',
];

const SUMMARY_HEADER: CsvRow = [
    'difficulty',
    'seeds',
    'campaign_reached_boss',
    'campaign_boss_wins',
    'campaign_boss_win_rate',
    'campaign_wipes',
    'campaign_stalls',
    'campaign_avg_battles_cleared',
    'campaign_avg_boss_entry_hp_pct',
    'campaign_avg_boss_rounds',
    'campaign_avg_potions',
    'isolated_kelly_wins',
    'isolated_kelly_win_rate',
    'isolated_avg_rounds',
    'isolated_avg_hp_left_pct',
    'isolated_avg_fallen',
    'isolated_avg_potions',
    'isolated_avg_damage_dealt',
    'isolated_avg_damage_taken',
    'isolated_avg_healing',
];

// ---------------------------------------------------------------------------
// Running
// ---------------------------------------------------------------------------

export async function runCampaignDeepAnalysis(
    options: CampaignDeepOptions,
): Promise<CampaignDeepReport> {
    const seeds = Math.max(1, Math.round(options.seeds));
    const maxTurns = Math.max(10, Math.round(options.maxTurns ?? 300));
    const bossMaxTurns = Math.max(maxTurns, Math.round(options.bossMaxTurns ?? 480));
    const raphaelBossScale = options.raphaelBossScale ?? RAPHAEL_BOSS_SCALE;
    const bossMinionScale = options.bossMinionScale ?? BOSS_MINION_SCALE;
    const withoutNicima = options.withoutNicima ?? false;
    const log = options.log ?? (() => undefined);
    const writeFiles = options.writeFiles ?? true;
    const outputDir = options.outputDir
        ?? path.join(defaultOutputRoot(), `campaign-deep-${seeds}seeds-${stamp()}`);

    if (writeFiles) mkdirSync(outputDir, { recursive: true });

    const runs: DifficultyDeepRun[] = [];
    for (const difficulty of options.difficulties) {
        log(`deep run: ${difficulty} (${seeds} seeds)`);
        const report = await runCampaignRunReport({
            seeds,
            maxTurns,
            bossMaxTurns,
            difficulty,
            arms: [DEEP_RUN_ARM],
            bossProfiles: [DEEP_BOSS_PROFILE],
            bossPartyScales: [RUN_CHAPTER_END_SCALE],
            raphaelBossScale,
            bossMinionScale,
            withoutNicima,
            log: (line) => log(`  ${line}`),
        });
        const campaign = report.arms[0];
        const boss = report.bosses[0];
        if (!campaign || !boss) {
            throw new Error(`[campaignDeepAnalysis] missing ${difficulty} campaign or boss arm`);
        }
        runs.push({ difficulty, campaign, boss });
    }

    const runRows: CsvRow[] = [RUN_HEADER];
    const battleRows: CsvRow[] = [BATTLE_HEADER];
    const unitRows: CsvRow[] = [UNIT_HEADER];
    const actionCsvRows: CsvRow[] = [ACTION_HEADER];
    const bossRunRows: CsvRow[] = [BOSS_RUN_HEADER];
    const bossUnitRows: CsvRow[] = [BOSS_UNIT_HEADER];
    const bossActionRows: CsvRow[] = [BOSS_ACTION_HEADER];
    const routeRows: CsvRow[] = [ROUTE_HEADER];
    const heroRows: CsvRow[] = [HERO_HEADER];
    const bossHeroRows: CsvRow[] = [HERO_HEADER];
    const summaryRows: CsvRow[] = [SUMMARY_HEADER];

    for (const { difficulty, campaign, boss } of runs) {
        for (const run of campaign.runs) {
            runRows.push(runRow(difficulty, campaign, run));
            for (const battle of run.battles) {
                battleRows.push(battleRow(difficulty, campaign, run.seed, battle));
                for (const unit of battle.units) {
                    unitRows.push(unitRow(difficulty, run.seed, battle.battleId, unit));
                }
                actionCsvRows.push(...actionRows(
                    difficulty,
                    run.seed,
                    battle.battleId,
                    battle.units,
                ));
            }
        }

        const bossBattleRows = campaign.runs
            .map((run) => run.battles.find((battle) => battle.battleId === BOSS_BATTLE_ID))
            .filter((battle): battle is BattleTrace => battle !== undefined);

        for (const battle of campaign.battles) {
            routeRows.push([
                difficulty,
                battle.battleId,
                battle.label,
                battle.reached,
                battle.wins,
                pct(battle.winRate),
                battle.stalls,
                pct(battle.avgStartHpPct),
                pct(battle.avgEndHpPct),
                Math.round(battle.avgRounds * 10) / 10,
                Math.round(battle.avgDamageDealt),
                Math.round(battle.avgDamageTaken),
                Math.round(battle.avgHealing),
                Math.round(battle.avgPotions * 10) / 10,
                battle.stops,
            ]);
        }

        const allyAggregates = aggregateUnits(
            campaign.runs.flatMap((run) => campaignUnits(run)),
            'allies',
        );
        for (const aggregate of allyAggregates) {
            heroRows.push([
                difficulty,
                aggregate.unitId,
                aggregate.entityId,
                aggregate.name,
                aggregate.side,
                aggregate.battles,
                aggregate.deaths,
                aggregate.damageDealt,
                Math.round(aggregate.damageDealt / Math.max(1, aggregate.battles)),
                aggregate.damageTaken,
                Math.round(aggregate.damageTaken / Math.max(1, aggregate.battles)),
                aggregate.healingDone,
                Math.round(aggregate.healingDone / Math.max(1, aggregate.battles)),
                aggregate.healingReceived,
                aggregate.actions,
                aggregate.items,
                pct(aggregate.hpFractionSum / Math.max(1, aggregate.battles)),
                actionLine(aggregate.actionCounts),
            ]);
        }

        for (const run of boss.traces) {
            bossRunRows.push(bossRunRow(difficulty, run));
            for (const unit of run.units) {
                bossUnitRows.push(bossUnitRow(difficulty, run.seed, unit));
            }
            bossActionRows.push(...bossActionRowsFor(
                difficulty,
                run.seed,
                run.units,
            ));
        }

        const bossAggregates = aggregateUnits(boss.traces.flatMap((run) => bossUnits(run)));
        for (const aggregate of bossAggregates) {
            bossHeroRows.push([
                difficulty,
                aggregate.unitId,
                aggregate.entityId,
                aggregate.name,
                aggregate.side,
                aggregate.battles,
                aggregate.deaths,
                aggregate.damageDealt,
                Math.round(aggregate.damageDealt / Math.max(1, aggregate.battles)),
                aggregate.damageTaken,
                Math.round(aggregate.damageTaken / Math.max(1, aggregate.battles)),
                aggregate.healingDone,
                Math.round(aggregate.healingDone / Math.max(1, aggregate.battles)),
                aggregate.healingReceived,
                aggregate.actions,
                aggregate.items,
                pct(aggregate.hpFractionSum / Math.max(1, aggregate.battles)),
                actionLine(aggregate.actionCounts),
            ]);
        }

        summaryRows.push([
            difficulty,
            campaign.seeds,
            campaign.reachedBoss,
            campaign.bossWins,
            pct(campaign.bossWins / Math.max(1, campaign.seeds)),
            campaign.wipes,
            campaign.stalls,
            Math.round(campaign.battlesCleared * 10) / 10,
            pct(campaign.avgBossEntryHpPct),
            Math.round(avg(bossBattleRows.map((battle) => battle.rounds)) * 10) / 10,
            Math.round(campaign.avgPotionsUsed * 10) / 10,
            bossSectionWins(boss),
            pct(boss.winRate),
            Math.round(boss.avgRounds * 10) / 10,
            pct(boss.avgHpLeftPct),
            Math.round(boss.avgFallen * 10) / 10,
            Math.round(boss.avgPotions * 10) / 10,
            Math.round(boss.avgDamageDealt),
            Math.round(boss.avgDamageTaken),
            Math.round(boss.avgHealing),
        ]);
    }

    const files: string[] = [];
    if (writeFiles) {
        const tables: [string, readonly CsvRow[]][] = [
            ['campaign_runs.csv', runRows],
            ['campaign_battles.csv', battleRows],
            ['campaign_units.csv', unitRows],
            ['campaign_actions.csv', actionCsvRows],
            ['campaign_route_summary.csv', routeRows],
            ['campaign_hero_summary.csv', heroRows],
            ['boss_runs.csv', bossRunRows],
            ['boss_units.csv', bossUnitRows],
            ['boss_actions.csv', bossActionRows],
            ['boss_hero_summary.csv', bossHeroRows],
            ['summary.csv', summaryRows],
        ];
        for (const [name, rows] of tables) {
            const target = path.join(outputDir, name);
            writeFileSync(target, csvDocument(rows), 'utf8');
            files.push(target);
        }
        const readme = path.join(outputDir, 'README.md');
        writeFileSync(
            readme,
            deepReadme(seeds, options.difficulties, raphaelBossScale, bossMinionScale, withoutNicima),
            'utf8',
        );
        files.push(readme);

        const reportPath = path.join(outputDir, 'REPORT.md');
        writeFileSync(reportPath, renderCampaignDeepMarkdown({
            seeds,
            raphaelBossScale,
            bossMinionScale,
            withoutNicima,
            difficulties: runs,
        }), 'utf8');
        files.push(reportPath);

        log(`deep run: wrote ${files.length} files to ${outputDir}`);
    }

    return {
        seeds,
        raphaelBossScale,
        bossMinionScale,
        withoutNicima,
        outputDir: writeFiles ? outputDir : null,
        difficulties: runs,
        files,
    };
}

function bossSectionWins(summary: BossSummary): number {
    return summary.traces.filter((run) => run.won).length;
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

function deepReadme(
    seeds: number,
    difficulties: readonly Difficulty[],
    raphaelBossScale: number,
    bossMinionScale: number,
    withoutNicima: boolean,
): string {
    return `# Campaign deep analysis

- Seeds per difficulty: ${seeds}
- Difficulties: ${difficulties.join(', ')}
- Campaign arm: authored stats + XP stat upgrades (gauntlet into Kelly); before Kelly, Duha leaves and Raphael joins at ${Math.round(raphaelBossScale * 100)}%${withoutNicima ? ', and Nicima sits out the Kelly fight' : ''}. The party always plays on \`AI_BEST_TUNING\`.
- Isolated Kelly: \`base\` profile (Kelly at 100%, waves at ${Math.round(bossMinionScale * 100)}%, no escorts) with the party at ${Math.round(RUN_CHAPTER_END_SCALE * 100)}% and Raphael at ${Math.round(raphaelBossScale * 100)}%, full HP, boss kit.
- Only the opponents read the difficulty; the party never downgrades.

## Files

| File | One row per | Notable columns |
| --- | --- | --- |
| \`campaign_runs.csv\` | campaign run | outcome, battles cleared, boss entry HP, boss rounds, potions |
| \`campaign_battles.csv\` | battle inside a run | outcome, rounds, HP before/after, damage, healing, stop reason |
| \`campaign_units.csv\` | unit in a battle (both sides) | damage dealt/taken, healing, HP, actions, items |
| \`campaign_actions.csv\` | unit + action in a battle | how often each action was used |
| \`campaign_route_summary.csv\` | battle across all runs | win rate, HP curve, rounds, damage taken |
| \`campaign_hero_summary.csv\` | hero across all campaign battles | totals, per-battle averages, deaths, top actions |
| \`boss_runs.csv\` | isolated Kelly run | won, rounds, HP left, fallen, damage, potions |
| \`boss_units.csv\` | unit in an isolated Kelly run | same per-unit fields |
| \`boss_actions.csv\` | unit + action in the boss fight | action usage |
| \`boss_hero_summary.csv\` | unit across all isolated boss runs | heroes and Kelly/escorts side by side |
| \`summary.csv\` | difficulty | campaign and isolated win rates, averages |
| \`REPORT.md\` | — | automatic Markdown tables: headline, heroes, Kelly, route, actions, paired McNemar, readings |

HP/fractions are percentages (0–100). \`damageDealt\` and \`damageTaken\` are post-mitigation HP loss; \`healingDone\` is attributed to the acting unit and \`healingReceived\` to the target. Reflect damage is attributed to its source and target.
`;
}

export function formatCampaignDeepReport(report: CampaignDeepReport): string[] {
    const lines: string[] = [];
    lines.push('');
    lines.push('=======================================================================');
    lines.push(` CAMPAIGN DEEP ANALYSIS — heroes and Kelly, ${report.seeds} real runs per difficulty`);
    lines.push('=======================================================================');
    lines.push(`  seeds per difficulty: ${report.seeds}`
        + ` | campaign: authored + XP stat upgrades / gauntlet${report.withoutNicima ? ' / no Nicima at Kelly' : ''}`
        + ` | isolated Kelly at ${Math.round(RUN_CHAPTER_END_SCALE * 100)}% party stats + Raphael ${Math.round(report.raphaelBossScale * 100)}%`
        + ` | waves ${Math.round(report.bossMinionScale * 100)}%`);
    lines.push('');
    lines.push('  difficulty  campaign boss wins   wipes  stalls  cleared  boss entry hp  boss rounds  isolated Kelly  rounds  hp left  fallen  potions');
    for (const { difficulty, campaign, boss } of report.difficulties) {
        const bossRows = campaign.runs
            .map((run) => run.battles.find((battle) => battle.battleId === BOSS_BATTLE_ID))
            .filter((battle): battle is BattleTrace => battle !== undefined);
        const bossRounds = avg(bossRows.map((battle) => battle.rounds));
        lines.push(
            `  ${difficulty.padEnd(10)}`
            + ` ${`${campaign.bossWins}/${campaign.seeds}`.padStart(17)}`
            + ` ${String(campaign.wipes).padStart(7)}`
            + ` ${String(campaign.stalls).padStart(7)}`
            + ` ${campaign.battlesCleared.toFixed(1).padStart(8)}`
            + ` ${pct(campaign.avgBossEntryHpPct).toFixed(1).padStart(14)}%`
            + ` ${bossRounds.toFixed(1).padStart(12)}`
            + ` ${`${bossSectionWins(boss)}/${boss.runs}`.padStart(15)}`
            + ` ${boss.avgRounds.toFixed(1).padStart(7)}`
            + ` ${pct(boss.avgHpLeftPct).toFixed(1).padStart(8)}%`
            + ` ${boss.avgFallen.toFixed(1).padStart(7)}`
            + ` ${boss.avgPotions.toFixed(1).padStart(8)}`,
        );
    }

    lines.push('');
    lines.push('  Campaign heroes (per battle averages across every reached fight):');
    lines.push('  difficulty  hero          dealt  taken  healing  deaths  hp left  actions  top action');
    for (const { difficulty, campaign } of report.difficulties) {
        const traces = campaign.runs.flatMap((run) => campaignUnits(run)).filter((trace) => trace.side === 'allies');
        const aggregates = aggregateUnits(traces, 'allies');
        for (const aggregate of aggregates) {
            const top = Object.entries(aggregate.actionCounts)
                .sort((left, right) => right[1] - left[1])[0];
            lines.push(
                `  ${difficulty.padEnd(10)}  ${aggregate.entityId.padEnd(12)}`
                + ` ${String(Math.round(aggregate.damageDealt / Math.max(1, aggregate.battles))).padStart(6)}`
                + ` ${String(Math.round(aggregate.damageTaken / Math.max(1, aggregate.battles))).padStart(6)}`
                + ` ${String(Math.round(aggregate.healingDone / Math.max(1, aggregate.battles))).padStart(8)}`
                + ` ${String(aggregate.deaths).padStart(7)}`
                + ` ${pct(aggregate.hpFractionSum / Math.max(1, aggregate.battles)).toFixed(1).padStart(7)}%`
                + ` ${String(aggregate.actions).padStart(8)}`
                + `  ${top ? `${top[0]} x${top[1]}` : '—'}`,
            );
        }
    }

    lines.push('');
    lines.push('  Isolated Kelly — both sides (per boss run averages):');
    lines.push('  difficulty  unit          side     dealt  taken  healing  deaths  hp left  actions');
    for (const { difficulty, boss } of report.difficulties) {
        const aggregates = aggregateUnits(boss.traces.flatMap((run) => bossUnits(run)));
        for (const aggregate of aggregates) {
            lines.push(
                `  ${difficulty.padEnd(10)}  ${aggregate.entityId.padEnd(12)}`
                + ` ${aggregate.side.padEnd(7)}`
                + ` ${String(Math.round(aggregate.damageDealt / Math.max(1, aggregate.battles))).padStart(6)}`
                + ` ${String(Math.round(aggregate.damageTaken / Math.max(1, aggregate.battles))).padStart(6)}`
                + ` ${String(Math.round(aggregate.healingDone / Math.max(1, aggregate.battles))).padStart(8)}`
                + ` ${String(aggregate.deaths).padStart(7)}`
                + ` ${pct(aggregate.hpFractionSum / Math.max(1, aggregate.battles)).toFixed(1).padStart(7)}%`
                + ` ${String(aggregate.actions).padStart(8)}`,
            );
        }
    }

    lines.push('');
    lines.push('  Expectation check: campaign and isolated wins should fall easy > normal > hard.');
    lines.push(`  campaign: ${winOrder(report, (entry) => entry.campaign.bossWins, (entry) => entry.campaign.seeds)}`);
    lines.push(`  isolated: ${winOrder(report, (entry) => bossSectionWins(entry.boss), (entry) => entry.boss.runs)}`);
    if (report.outputDir) {
        lines.push('');
        lines.push(`  CSVs: ${report.outputDir}`);
        for (const file of report.files) lines.push(`    ${path.basename(file)}`);
    }
    lines.push('');
    return lines;
}

function winOrder(
    report: CampaignDeepReport,
    wins: (entry: DifficultyDeepRun) => number,
    total: (entry: DifficultyDeepRun) => number,
): string {
    const order: Difficulty[] = ['easy', 'normal', 'hard'];
    const entries = order
        .map((difficulty) => report.difficulties.find((entry) => entry.difficulty === difficulty))
        .filter((entry): entry is DifficultyDeepRun => entry !== undefined);
    const values = entries.map((entry) => ({
        difficulty: entry.difficulty,
        rate: wins(entry) / Math.max(1, total(entry)),
        wins: wins(entry),
        total: total(entry),
    }));
    const monotonic = values.every((value, index) => (
        index === 0 || value.rate <= values[index - 1]!.rate
    ));
    return `${values.map((value) => `${value.difficulty} ${value.wins}/${value.total}`).join('  >  ')}`
        + `  —  ${monotonic ? 'monotonic (PASS)' : 'NOT monotonic (FAIL)'}`;
}
