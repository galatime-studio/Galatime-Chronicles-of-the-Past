/**
 * Survival deep analysis: an opt-in harness that plays many Survival runs per
 * difficulty and per tuning arm with the real Survival rules and the real
 * combat/progression services, then writes a CSV bundle plus an automatic
 * Portuguese Markdown report.
 *
 * Skipped unless `SURVIVAL_DEEP=1`:
 *
 * ```powershell
 * cd apps/desktop
 * $env:SURVIVAL_DEEP="1"; $env:SURVIVAL_DEEP_SEEDS="20"
 * npx vitest run src/services/combat/analysis/survivalDeepAnalysis.runner.test.ts --reporter=verbose --silent=false
 * ```
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Difficulty } from '@/constants/DifficultyConstants';
import {
    DEFAULT_SURVIVAL_ARMS,
    loadSurvivalContext,
    runSurvivalRunSimWithContext,
    type SurvivalArm,
    type SurvivalRunTrace,
} from './survivalRunSim';
import {
    renderSurvivalDeepMarkdown,
    summariseArmRuns,
    type SurvivalArmReport,
    type SurvivalDeepReport,
    type SurvivalDifficultyReport,
} from './survivalDeepMarkdown';

export const DEFAULT_SURVIVAL_SEEDS = 20;
export const DEFAULT_SURVIVAL_DIFFICULTIES: readonly Difficulty[] = ['easy', 'normal', 'hard'];

const ANALYSIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_OUTPUT_ROOT = path.resolve(ANALYSIS_DIR, '../../../../../../analysis');

export interface SurvivalDeepOptions {
    seeds?: number;
    difficulties?: readonly Difficulty[];
    arms?: readonly SurvivalArm[];
    outputDir?: string;
    maxRound?: number;
    maxTurns?: number;
    log?: (line: string) => void;
    writeFiles?: boolean;
}

function stamp(date = new Date()): string {
    const pad = (value: number): string => String(value).padStart(2, '0');
    return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`
        + `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function csvCell(value: string | number | boolean | null | undefined): string {
    if (value === null || value === undefined) return '';
    const text = String(value);
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function csvDocument(rows: ReadonlyArray<ReadonlyArray<string | number | boolean | null | undefined>>): string {
    return `\uFEFF${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

function seedFor(index: number): number {
    return (1000 + index * 7919) >>> 0;
}

interface UnitAggregateRow {
    difficulty: Difficulty;
    armId: string;
    side: string;
    entityType: string;
    entityId: string;
    battles: number;
    deaths: number;
    damageDealt: number;
    damageTaken: number;
    healingDone: number;
    healingReceived: number;
    actions: number;
    items: number;
}

function aggregateUnits(runs: readonly SurvivalRunTrace[], difficulty: Difficulty, armId: string): UnitAggregateRow[] {
    const map = new Map<string, UnitAggregateRow>();
    for (const run of runs) {
        for (const round of run.rounds) {
            for (const unit of round.units) {
                const key = `${unit.side}|${unit.entityType}|${unit.entityId}`;
                let row = map.get(key);
                if (!row) {
                    row = {
                        difficulty,
                        armId,
                        side: unit.side,
                        entityType: unit.entityType,
                        entityId: unit.entityId,
                        battles: 0,
                        deaths: 0,
                        damageDealt: 0,
                        damageTaken: 0,
                        healingDone: 0,
                        healingReceived: 0,
                        actions: 0,
                        items: 0,
                    };
                    map.set(key, row);
                }
                row.battles += 1;
                if (!unit.survived) row.deaths += 1;
                row.damageDealt += unit.damageDealt;
                row.damageTaken += unit.damageTaken;
                row.healingDone += unit.healingDone;
                row.healingReceived += unit.healingReceived;
                row.actions += unit.actions;
                row.items += unit.items;
            }
        }
    }
    return [...map.values()].sort((a, b) => (
        a.side.localeCompare(b.side)
        || a.entityId.localeCompare(b.entityId)
    ));
}

function aggregateActions(runs: readonly SurvivalRunTrace[], difficulty: Difficulty, armId: string): Array<[Difficulty, string, string, string, number]> {
    const map = new Map<string, { side: string; action: string; count: number }>();
    for (const run of runs) {
        for (const round of run.rounds) {
            for (const unit of round.units) {
                for (const [action, count] of Object.entries(unit.actionCounts)) {
                    const key = `${unit.side}|${action}`;
                    const row = map.get(key) ?? { side: unit.side, action, count: 0 };
                    row.count += count;
                    map.set(key, row);
                }
            }
        }
    }
    return [...map.values()]
        .sort((a, b) => b.count - a.count)
        .map((row) => [difficulty, armId, row.side, row.action, row.count]);
}

function purchasesText(run: SurvivalRunTrace): string {
    const parts: string[] = [];
    for (const round of run.rounds) {
        if (!round.market) continue;
        for (const purchase of round.market.purchases) {
            parts.push(`R${round.round}:${purchase.kind}:${purchase.id}:${purchase.price}${purchase.prizeId ? `->${purchase.prizeId}` : ''}`);
        }
    }
    return parts.join('; ');
}

export async function runSurvivalDeepAnalysis(options: SurvivalDeepOptions = {}): Promise<SurvivalDeepReport> {
    const seeds = Math.max(1, Math.round(options.seeds ?? DEFAULT_SURVIVAL_SEEDS));
    const difficulties = options.difficulties && options.difficulties.length > 0
        ? [...options.difficulties]
        : [...DEFAULT_SURVIVAL_DIFFICULTIES];
    const arms = options.arms && options.arms.length > 0
        ? [...options.arms]
        : [...DEFAULT_SURVIVAL_ARMS];
    const log = options.log ?? (() => undefined);
    const context = await loadSurvivalContext();

    const results: SurvivalDifficultyReport[] = [];

    for (const difficulty of difficulties) {
        const armReports: SurvivalArmReport[] = [];
        for (const arm of arms) {
            const runs: SurvivalRunTrace[] = [];
            log(`[survival-deep] ${difficulty} / ${arm.id} (${seeds} seeds)`);
            for (let index = 0; index < seeds; index += 1) {
                const run = await runSurvivalRunSimWithContext(
                    {
                        seed: seedFor(index),
                        difficulty,
                        armId: arm.id,
                        armLabel: arm.label,
                        maxRound: options.maxRound,
                        maxTurns: options.maxTurns,
                        xpMultiplier: arm.xpMultiplier,
                        coinMultiplier: arm.coinMultiplier,
                        levelGrowth: arm.levelGrowth,
                        startingCoins: arm.startingCoins,
                        recruitPackPrice: arm.recruitPackPrice,
                        playerDamageByDifficulty: arm.playerDamageByDifficulty,
                        roundScaling: arm.roundScaling,
                        enemyStatsMultiplier: arm.enemyStatsMultiplier,
                        packsPerShelf: arm.packsPerShelf,
                        arthurStatMultiplier: arm.arthurStatMultiplier,
                        startingLevel: arm.startingLevel,
                        enemyCountCap: arm.enemyCountCap,
                        coinsPerRound: arm.coinsPerRound,
                        coinsPerEnemy: arm.coinsPerEnemy,
                        fullHeal: arm.fullHeal,
                        allyLevelScaling: arm.allyLevelScaling,
                        log: (line) => log(line),
                    },
                    context,
                );
                runs.push(run);
                log(
                    `  -> seed ${run.seed}: fim R${run.endRound} (${run.endReason}) `
                    + `time ${run.finalTeamSize} nivel ${run.level} recrutas ${run.recruitPacks} `
                    + `moedas ${run.coinsLeft} xp ${run.xpTotal}`,
                );
            }
            armReports.push({
                arm,
                runs,
                summary: summariseArmRuns(runs),
            });
        }
        results.push({ difficulty, arms: armReports });
    }

    const baseReport: SurvivalDeepReport = {
        seeds,
        difficulties,
        arms,
        outputDir: null,
        files: [],
        results,
    };

    const shouldWrite = options.writeFiles !== false;
    if (!shouldWrite) return baseReport;

    const folder = options.outputDir
        ?? path.join(DEFAULT_OUTPUT_ROOT, `survival-deep-${seeds}seeds-${stamp()}`);
    mkdirSync(folder, { recursive: true });

    const runRows: Array<Array<string | number | boolean | null | undefined>> = [[
        'difficulty', 'arm', 'seed', 'endRound', 'roundsCleared', 'endReason',
        'reachedMiniBoss', 'reachedBoss', 'bossWon', 'finalTeamSize', 'maxTeamSize',
        'level', 'skillPointsSpent', 'xpTotal', 'xpMultiplier', 'coinMultiplier',
        'coinsEarned', 'coinsSpent', 'coinsLeft', 'recruitPacks', 'supplyPacks',
        'itemsBought', 'healsBought', 'recruitedEntities', 'totalBattleRounds',
        'totalDamageDealt', 'totalDamageTaken', 'totalHealingDone', 'finalHpPct', 'purchases',
    ]];
    const roundRows: Array<Array<string | number | boolean | null | undefined>> = [[
        'difficulty', 'arm', 'seed', 'round', 'kind', 'hour', 'scale', 'teamSize', 'rosterSize',
        'level', 'hpBefore', 'maxHp', 'hpPctBefore', 'coinsBefore', 'enemyCount', 'enemyNames',
        'outcome', 'stopReason', 'combatRounds', 'damageDealt', 'damageTaken', 'healingDone',
        'potionsUsed', 'xpGained', 'skillPointsGained', 'arthurFell',
        'marketOffers', 'marketPurchases', 'marketCoinsBefore', 'marketCoinsAfter',
        'marketHpPctBefore', 'marketHpPctAfter', 'marketTeamSizeBefore', 'marketTeamSizeAfter',
    ]];
    const marketRows: Array<Array<string | number | boolean | null | undefined>> = [[
        'difficulty', 'arm', 'seed', 'round', 'coinsBefore', 'coinsAfter', 'spent',
        'hpPctBefore', 'hpPctAfter', 'teamSizeBefore', 'teamSizeAfter', 'rosterSize',
        'level', 'skillPoints', 'offers', 'purchases', 'healCount', 'recruitOffered',
    ]];
    const unitRows: Array<Array<string | number | boolean | null | undefined>> = [[
        'difficulty', 'arm', 'side', 'entityType', 'entityId', 'battles', 'deaths',
        'damageDealt', 'damageTaken', 'healingDone', 'healingReceived', 'actions', 'items',
    ]];
    const actionRows: Array<Array<string | number | boolean | null | undefined>> = [[
        'difficulty', 'arm', 'side', 'action', 'count',
    ]];
    const summaryRows: Array<Array<string | number | boolean | null | undefined>> = [[
        'difficulty', 'arm', 'label', 'seeds', 'avgEndRound', 'medianEndRound', 'p25EndRound',
        'p75EndRound', 'maxEndRound', 'avgRoundsCleared', 'defeats', 'stalls', 'maxRoundEnds',
        'reachedMiniBoss', 'reachedBoss', 'bossWins', 'avgFinalTeam', 'avgMaxTeam', 'avgLevel',
        'avgSkillPointsSpent', 'avgRecruitPacks', 'avgSupplyPacks', 'avgItemsBought',
        'avgHealsBought', 'runsWithRecruit', 'avgCoinsEarned', 'avgCoinsSpent', 'avgCoinsLeft',
        'avgXp', 'avgBattleRounds',
    ]];

    for (const difficultyReport of results) {
        for (const armReport of difficultyReport.arms) {
            const { difficulty } = difficultyReport;
            const { arm, runs, summary } = armReport;
            summaryRows.push([
                difficulty, arm.id, arm.label, summary.seeds, summary.avgEndRound,
                summary.medianEndRound, summary.p25EndRound, summary.p75EndRound,
                summary.maxEndRound, summary.avgRoundsCleared, summary.defeats,
                summary.stalls, summary.maxRoundEnds, summary.reachedMiniBoss,
                summary.reachedBoss, summary.bossWins, summary.avgFinalTeam,
                summary.avgMaxTeam, summary.avgLevel, summary.avgSkillPointsSpent,
                summary.avgRecruitPacks, summary.avgSupplyPacks, summary.avgItemsBought,
                summary.avgHealsBought, summary.runsWithRecruit, summary.avgCoinsEarned,
                summary.avgCoinsSpent, summary.avgCoinsLeft, summary.avgXp,
                summary.avgBattleRounds,
            ]);
            for (const run of runs) {
                const recruited = run.recruitedEntities.join(';');
                runRows.push([
                    difficulty, arm.id, run.seed, run.endRound, run.roundsCleared, run.endReason,
                    run.reachedMiniBoss, run.reachedBoss, run.bossWon, run.finalTeamSize,
                    run.maxTeamSize, run.level, run.skillPointsSpent, run.xpTotal,
                    run.xpMultiplier, run.coinMultiplier, run.coinsEarned, run.coinsSpent,
                    run.coinsLeft, run.recruitPacks, run.supplyPacks, run.itemsBought,
                    run.healsBought, recruited, run.totalBattleRounds, run.totalDamageDealt,
                    run.totalDamageTaken, run.totalHealingDone, run.finalHpPct,
                    purchasesText(run),
                ]);
                for (const round of run.rounds) {
                    const market = round.market;
                    roundRows.push([
                        difficulty, arm.id, run.seed, round.round, round.kind, round.hour,
                        round.scale, round.teamSize, round.rosterSize, round.level,
                        round.hpBefore, round.maxHp, round.hpPctBefore, round.coinsBefore,
                        round.enemyCount, round.enemyNames.join(';'), round.outcome,
                        round.stopReason, round.combatRounds, round.damageDealt,
                        round.damageTaken, round.healingDone, round.potionsUsed,
                        round.xpGained, round.skillPointsGained, round.arthurFell,
                        market ? market.offers.join(';') : '',
                        market
                            ? market.purchases.map((purchase) => `${purchase.kind}:${purchase.id}`).join(';')
                            : '',
                        market ? market.coinsBefore : '',
                        market ? market.coinsAfter : '',
                        market ? market.hpPctBefore : '',
                        market ? market.hpPctAfter : '',
                        market ? market.teamSizeBefore : '',
                        market ? market.teamSizeAfter : '',
                    ]);
                    if (market) {
                        marketRows.push([
                            difficulty, arm.id, run.seed, market.round, market.coinsBefore,
                            market.coinsAfter, market.spent, market.hpPctBefore,
                            market.hpPctAfter, market.teamSizeBefore, market.teamSizeAfter,
                            market.rosterSize, market.level, market.skillPoints,
                            market.offers.join(';'),
                            market.purchases
                                .map((purchase) => `${purchase.kind}:${purchase.id}:${purchase.price}${purchase.prizeId ? `->${purchase.prizeId}` : ''}`)
                                .join(';'),
                            market.healCount, market.recruitOffered,
                        ]);
                    }
                }
            }
            for (const row of aggregateUnits(runs, difficulty, arm.id)) {
                unitRows.push([
                    row.difficulty, row.armId, row.side, row.entityType, row.entityId,
                    row.battles, row.deaths, row.damageDealt, row.damageTaken,
                    row.healingDone, row.healingReceived, row.actions, row.items,
                ]);
            }
            actionRows.push(...aggregateActions(runs, difficulty, arm.id));
        }
    }

    const files: Array<{ name: string; content: string }> = [
        { name: 'survival_runs.csv', content: csvDocument(runRows), },
        { name: 'survival_rounds.csv', content: csvDocument(roundRows), },
        { name: 'survival_market.csv', content: csvDocument(marketRows), },
        { name: 'survival_units.csv', content: csvDocument(unitRows), },
        { name: 'survival_actions.csv', content: csvDocument(actionRows), },
        { name: 'summary.csv', content: csvDocument(summaryRows), },
    ];

    const report: SurvivalDeepReport = {
        ...baseReport,
        outputDir: folder,
        files: [...files.map((file) => file.name), 'README.md', 'REPORT.md'],
    };

    files.push({
        name: 'REPORT.md',
        content: renderSurvivalDeepMarkdown(report),
    });
    files.push({
        name: 'README.md',
        content: renderReadme(report),
    });

    for (const file of files) {
        writeFileSync(path.join(folder, file.name), file.content, 'utf8');
    }

    return report;
}

function renderReadme(report: SurvivalDeepReport): string {
    return [
        '# Survival deep analysis',
        '',
        `Generated automatically by \`survivalDeepAnalysis.runner.test.ts\`.`,
        '',
        `- Seeds per difficulty and arm: ${report.seeds}`,
        `- Difficulties: ${report.difficulties.join(', ')}`,
        `- Arms: ${report.arms.map((arm) => `${arm.id} (${arm.label})`).join(', ')}`,
        '',
        '## Files',
        '',
        '- `REPORT.md` — automatic Portuguese report with the survival curve, failure profile, market/companion economics, progression vs enemy scaling, unit tables and lever comparison.',
        '- `summary.csv` — one row per difficulty and arm.',
        '- `survival_runs.csv` — one row per simulated run (final round, reason, team, level, coins, XP, purchases).',
        '- `survival_rounds.csv` — one row per attempted wave (enemies, outcome, damage, XP, market snapshot).',
        '- `survival_market.csv` — one row per market visit (offers, purchases, team size, HP, coins).',
        '- `survival_units.csv` — aggregated unit contribution per difficulty and arm.',
        '- `survival_actions.csv` — aggregated action counts per difficulty and arm.',
        '',
        '## Notes',
        '',
        '- The simulator plays with the real Survival rules (`survivalModel`), the real combat service and the real progression service, including the current early-game package.',
        '- The player side uses `AI_BEST_TUNING`; difficulty only changes the opponent AI tuning.',
        '- The player heuristic heals to full below 90% HP, buys the recruit pack while the team has a slot, reserves the current recruit-pack price for the next recruit pack while the team is incomplete and spends all skill points on levels.',
        '- Baseline is the live game; lever arms are simulation-only options applied on top of it and do not modify the live game rules.',
        '',
    ].join('\n');
}

export function formatSurvivalDeepReport(report: SurvivalDeepReport): string[] {
    const lines: string[] = [];
    lines.push(`Survival deep analysis — ${report.seeds} seeds; difficulties ${report.difficulties.join(', ')}`);
    if (report.outputDir) lines.push(`Output: ${report.outputDir}`);
    for (const difficultyReport of report.results) {
        lines.push(`  ${difficultyReport.difficulty}:`);
        for (const armReport of difficultyReport.arms) {
            const summary = armReport.summary;
            lines.push(
                `    ${armReport.arm.id.padEnd(15)} avg R${summary.avgEndRound.toFixed(1)} `
                + `med R${summary.medianEndRound.toFixed(1)} max R${summary.maxEndRound} `
                + `team ${summary.avgFinalTeam.toFixed(1)} recr ${summary.avgRecruitPacks.toFixed(1)} `
                + `lvl ${summary.avgLevel.toFixed(1)} boss ${summary.bossWins}/${summary.seeds}`,
            );
        }
    }
    if (report.files.length > 0) lines.push(`Files: ${report.files.join(', ')}`);
    return lines;
}
