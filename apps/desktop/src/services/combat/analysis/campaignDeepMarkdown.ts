/**
 * Markdown report for the deep campaign analysis.
 *
 * The report is built from the same in-memory traces that feed the CSV bundle,
 * so the tables never depend on a human re-reading the files. It is written next
 * to the CSVs as `REPORT.md`.
 */

import type { CampaignDeepReport, DifficultyDeepRun } from './campaignDeepAnalysis';
import {
    RUN_CHAPTER_END_SCALE,
    type BattleTrace,
    type BattleUnitTrace,
    type BossRun,
    type RunTrace,
} from './campaignRunSim';
import { CAMPAIGN_LADDER } from './campaignSim';

const BOSS_BATTLE_ID = CAMPAIGN_LADDER[CAMPAIGN_LADDER.length - 1]?.id ?? 'kelly';
const ORDER = ['easy', 'normal', 'hard'] as const;
type OrderDifficulty = (typeof ORDER)[number];

function avg(values: readonly number[]): number {
    if (values.length === 0) return 0;
    return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function f1(value: number): string {
    return value.toFixed(1).replace('.', ',');
}

function f0(value: number): string {
    return String(Math.round(value));
}

function pct(value: number): string {
    return `${f1(value * 100)}%`;
}

function md(value: string): string {
    return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function mdTable(headers: readonly string[], rows: readonly (readonly string[])[]): string {
    return [
        `| ${headers.join(' | ')} |`,
        `| ${headers.map(() => '---').join(' | ')} |`,
        ...rows.map((row) => `| ${row.map((cell) => md(cell)).join(' | ')} |`),
    ].join('\n');
}

// ---------------------------------------------------------------------------
// Trace helpers
// ---------------------------------------------------------------------------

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
    hpFractionSum: number;
    actionCounts: Record<string, number>;
}

function aggregateUnits(
    traces: readonly BattleUnitTrace[],
    side?: BattleUnitTrace['side'],
): UnitAggregate[] {
    const byId = new Map<string, UnitAggregate>();
    for (const trace of traces) {
        if (side && trace.side !== side) continue;
        let aggregate = byId.get(trace.unitId);
        if (!aggregate) {
            aggregate = {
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
                hpFractionSum: 0,
                actionCounts: {},
            };
            byId.set(trace.unitId, aggregate);
        }
        aggregate.battles += 1;
        if (!trace.survived || trace.defeatedRound !== null) aggregate.deaths += 1;
        aggregate.damageDealt += trace.damageDealt;
        aggregate.damageTaken += trace.damageTaken;
        aggregate.healingDone += trace.healingDone;
        aggregate.healingReceived += trace.healingReceived;
        aggregate.actions += trace.actions;
        aggregate.hpFractionSum += trace.hpFraction;
        for (const [name, count] of Object.entries(trace.actionCounts)) {
            aggregate.actionCounts[name] = (aggregate.actionCounts[name] ?? 0) + count;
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

function campaignBossBattle(run: RunTrace): BattleTrace | undefined {
    return run.battles.find((battle) => battle.battleId === BOSS_BATTLE_ID);
}

function campaignBossTraces(entry: DifficultyDeepRun): BattleTrace[] {
    return entry.campaign.runs
        .map(campaignBossBattle)
        .filter((battle): battle is BattleTrace => battle !== undefined);
}

function topActions(counts: Readonly<Record<string, number>>, limit = 5): string {
    const entries = Object.entries(counts)
        .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
        .slice(0, limit);
    return entries.length > 0
        ? entries.map(([name, count]) => `${name} ×${count}`).join('; ')
        : '—';
}

function topAction(counts: Readonly<Record<string, number>>): string {
    const [best] = Object.entries(counts)
        .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]));
    return best ? `${best[0]} ×${best[1]}` : '—';
}

/** Drop the ordinary win reason so the route table only shows interesting stops. */
function stopNotes(stops: string): string {
    const parts = stops
        .split(',')
        .map((part) => part.trim())
        .filter((part) => part.length > 0 && !part.startsWith('combat_ended'));
    return parts.length > 0 ? parts.join('; ') : '—';
}

interface FirstDeath {
    total: number;
    withDeath: number;
    avgRound: number;
    hero: string;
    heroCount: number;
}

function firstDeath(unitSets: readonly (readonly BattleUnitTrace[])[]): FirstDeath {
    const rounds: number[] = [];
    const heroes = new Map<string, number>();
    let withDeath = 0;
    for (const units of unitSets) {
        const dead = units.filter((unit) => (
            unit.side === 'allies' && (!unit.survived || unit.defeatedRound !== null)
        ));
        if (dead.length === 0) continue;
        withDeath += 1;
        dead.sort((left, right) => (
            (left.defeatedRound ?? Number.POSITIVE_INFINITY)
            - (right.defeatedRound ?? Number.POSITIVE_INFINITY)
        ));
        const first = dead[0]!;
        if (first.defeatedRound !== null) rounds.push(first.defeatedRound);
        heroes.set(first.name, (heroes.get(first.name) ?? 0) + 1);
    }
    const [top] = [...heroes.entries()]
        .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]));
    return {
        total: unitSets.length,
        withDeath,
        avgRound: avg(rounds),
        hero: top?.[0] ?? '—',
        heroCount: top?.[1] ?? 0,
    };
}

function supportCoverage(traces: readonly BattleUnitTrace[]): number {
    const healing = traces
        .filter((trace) => trace.side === 'allies')
        .reduce((sum, trace) => sum + trace.healingDone, 0);
    const taken = traces
        .filter((trace) => trace.side === 'allies')
        .reduce((sum, trace) => sum + trace.damageTaken, 0);
    return taken > 0 ? healing / taken : 0;
}

function kellyStats(entry: DifficultyDeepRun): {
    wins: number;
    losses: number;
    avgDamage: number;
    avgActions: number;
    avgHpOnLoss: number;
    first: FirstDeath;
} {
    const runs = entry.boss.traces;
    const losses = runs.filter((run) => !run.won);
    const kellyTraces = runs
        .map((run) => run.units.find((unit) => unit.entityId === 'kelly' && unit.side === 'enemies'))
        .filter((unit): unit is BattleUnitTrace => unit !== undefined);
    const lossKelly = losses
        .map((run) => run.units.find((unit) => unit.entityId === 'kelly' && unit.side === 'enemies'))
        .filter((unit): unit is BattleUnitTrace => unit !== undefined);
    return {
        wins: runs.length - losses.length,
        losses: losses.length,
        avgDamage: avg(kellyTraces.map((unit) => unit.damageDealt)),
        avgActions: avg(kellyTraces.map((unit) => unit.actions)),
        avgHpOnLoss: avg(lossKelly.map((unit) => unit.hpFraction)),
        first: firstDeath(losses.map((run) => run.units)),
    };
}

// ---------------------------------------------------------------------------
// Pairing / exact McNemar
// ---------------------------------------------------------------------------

function winsBySeedCampaign(entry: DifficultyDeepRun): Map<number, boolean> {
    return new Map<number, boolean>(
        entry.campaign.runs.map((run) => [run.seed, run.bossWon] as const),
    );
}

function winsBySeedBoss(entry: DifficultyDeepRun): Map<number, boolean> {
    return new Map<number, boolean>(
        entry.boss.traces.map((run) => [run.seed, run.won] as const),
    );
}

function binomialTwoSided(b: number, c: number): number {
    const n = b + c;
    if (n === 0) return 1;
    const k = Math.min(b, c);
    let term = Math.pow(0.5, n);
    let sum = term;
    for (let i = 1; i <= k; i += 1) {
        term = (term * (n - i + 1)) / i;
        sum += term;
    }
    return Math.min(1, 2 * sum);
}

function mcnemar(
    a: ReadonlyMap<number, boolean>,
    b: ReadonlyMap<number, boolean>,
): { onlyA: number; onlyB: number; p: number } {
    let onlyA = 0;
    let onlyB = 0;
    for (const [seed, aWin] of a) {
        const bWin = b.get(seed);
        if (bWin === undefined) continue;
        if (aWin && !bWin) onlyA += 1;
        else if (!aWin && bWin) onlyB += 1;
    }
    return { onlyA, onlyB, p: binomialTwoSided(onlyA, onlyB) };
}

function pText(p: number): string {
    return p < 0.001 ? '< 0,001' : p.toFixed(3).replace('.', ',');
}

function verdict(p: number): string {
    return p < 0.05 ? 'diferença estatística' : 'sem diferença estatística';
}

function isMonotonic(rates: readonly number[]): boolean {
    return rates.every((rate, index) => index === 0 || rate <= rates[index - 1]!);
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

export function renderCampaignDeepMarkdown(
    report: Pick<
        CampaignDeepReport,
        'seeds' | 'raphaelBossScale' | 'bossMinionScale' | 'withoutNicima' | 'difficulties'
    >,
): string {
    const entries = report.difficulties;
    const byDifficulty = new Map<DifficultyDeepRun['difficulty'], DifficultyDeepRun>(
        entries.map((entry) => [entry.difficulty, entry] as const),
    );
    const ordered = ORDER
        .map((difficulty) => byDifficulty.get(difficulty))
        .filter((entry): entry is DifficultyDeepRun => entry !== undefined);

    const lines: string[] = [];
    lines.push(`# Análise profunda da campanha — ${report.seeds} seeds por dificuldade`);
    lines.push('');
    lines.push(`- **Data:** ${new Date().toISOString()}`);
    lines.push(`- **Runs:** ${report.seeds} de campanha + ${report.seeds} de Kelly isolada por dificuldade.`);
    lines.push(`- **Dificuldades:** ${entries.map((entry) => entry.difficulty).join(', ')}`);
    lines.push(`- **Campanha:** stats authored + XP; na Kelly Duha sai e Raphael entra a ${Math.round(report.raphaelBossScale * 100)}%${report.withoutNicima ? ', e a Nicima fica de fora apenas da luta da Kelly' : ''}; a party joga sempre em \`AI_BEST_TUNING\`.`);
    lines.push(`- **Kelly isolada:** perfil \`base\` (Kelly a 100%, ondas a ${Math.round(report.bossMinionScale * 100)}%, sem escoltas) com a party a ${Math.round(RUN_CHAPTER_END_SCALE * 100)}% e Raphael a ${Math.round(report.raphaelBossScale * 100)}%, HP cheio e boss kit.`);
    lines.push('- **Fonte:** as tabelas abaixo são geradas automaticamente a partir das mesmas traces que alimentam os CSVs; não há análise manual.');
    lines.push('');

    // 1. Campaign headline.
    lines.push('## 1. Campanha');
    lines.push('');
    lines.push(mdTable(
        [
            'Dificuldade',
            'Seeds',
            'Chegou à Kelly',
            'Vitórias',
            '% de quem chegou',
            'Wipes (totais)',
            'Stalls (totais)',
            'Batalhas limpas (média)',
            'HP de entrada',
            'Rounds da Kelly',
            'Poções na Kelly',
        ],
        ordered.map((entry) => {
            const boss = campaignBossTraces(entry);
            return [
                entry.difficulty,
                String(entry.campaign.seeds),
                String(entry.campaign.reachedBoss),
                String(entry.campaign.bossWins),
                pct(entry.campaign.bossWins / Math.max(1, entry.campaign.reachedBoss)),
                String(entry.campaign.wipes),
                String(entry.campaign.stalls),
                f1(entry.campaign.battlesCleared),
                pct(entry.campaign.avgBossEntryHpPct),
                f1(avg(boss.map((battle) => battle.rounds))),
                f1(avg(boss.map((battle) => battle.potionsUsed))),
            ];
        }),
    ));
    lines.push('');

    // 2. Isolated Kelly headline.
    lines.push('## 2. Kelly isolada');
    lines.push('');
    lines.push(mdTable(
        [
            'Dificuldade',
            'Runs',
            'Vitórias',
            'Taxa',
            'Rounds',
            'HP restante',
            'Caídos',
            'Poções',
            'Dano da party',
            'Dano recebido pela party',
            'Cura da party',
        ],
        ordered.map((entry) => {
            const wins = entry.boss.traces.filter((run) => run.won).length;
            return [
                entry.difficulty,
                String(entry.boss.traces.length),
                String(wins),
                pct(entry.boss.winRate),
                f1(entry.boss.avgRounds),
                pct(entry.boss.avgHpLeftPct),
                f1(entry.boss.avgFallen),
                f1(entry.boss.avgPotions),
                f0(entry.boss.avgDamageDealt),
                f0(entry.boss.avgDamageTaken),
                f0(entry.boss.avgHealing),
            ];
        }),
    ));
    lines.push('');

    // 3. Campaign vs isolated.
    lines.push('## 3. Campanha vs Kelly isolada');
    lines.push('');
    lines.push(mdTable(
        ['Dificuldade', 'Campanha: % de quem chegou', 'Kelly isolada: %', 'Δ', 'HP de entrada na campanha'],
        ordered.map((entry) => {
            const campaignRate = entry.campaign.bossWins / Math.max(1, entry.campaign.reachedBoss);
            const delta = entry.boss.winRate - campaignRate;
            return [
                entry.difficulty,
                pct(campaignRate),
                pct(entry.boss.winRate),
                `${delta >= 0 ? '+' : ''}${f1(delta * 100)} p.p.`,
                pct(entry.campaign.avgBossEntryHpPct),
            ];
        }),
    ));
    lines.push('');

    // 4. Campaign heroes.
    lines.push('## 4. Heróis na campanha');
    lines.push('');
    const heroRows: string[][] = [];
    for (const entry of ordered) {
        const allies = aggregateUnits(entry.campaign.runs.flatMap(campaignUnits), 'allies');
        const totalDealt = allies.reduce((sum, unit) => sum + unit.damageDealt, 0);
        for (const unit of allies) {
            heroRows.push([
                entry.difficulty,
                unit.name,
                pct(unit.damageDealt / Math.max(1, totalDealt)),
                f0(unit.damageDealt / Math.max(1, unit.battles)),
                f0(unit.damageTaken / Math.max(1, unit.battles)),
                f0(unit.healingDone / Math.max(1, unit.battles)),
                `${unit.deaths}/${unit.battles}`,
                pct(unit.hpFractionSum / Math.max(1, unit.battles)),
                f1(unit.damageDealt / Math.max(1, unit.actions)),
                topAction(unit.actionCounts),
            ]);
        }
    }
    lines.push(mdTable(
        [
            'Dificuldade',
            'Herói',
            '% do dano',
            'Dano/batalha',
            'Dano recebido/batalha',
            'Cura/batalha',
            'Mortes/batalhas',
            'HP final',
            'Dano/ação',
            'Ação principal',
        ],
        heroRows,
    ));
    lines.push('');

    // 5. Isolated units.
    lines.push('## 5. Kelly isolada — ambos os lados');
    lines.push('');
    const isolatedRows: string[][] = [];
    for (const entry of ordered) {
        const units = aggregateUnits(entry.boss.traces.flatMap(bossUnits))
            .sort((left, right) => {
                if (left.side !== right.side) return left.side === 'allies' ? -1 : 1;
                return left.name.localeCompare(right.name);
            });
        for (const unit of units) {
            isolatedRows.push([
                entry.difficulty,
                unit.name,
                unit.side === 'allies' ? 'aliados' : 'inimigos',
                f0(unit.damageDealt / Math.max(1, unit.battles)),
                f0(unit.damageTaken / Math.max(1, unit.battles)),
                f0(unit.healingDone / Math.max(1, unit.battles)),
                `${unit.deaths}/${unit.battles}`,
                pct(unit.hpFractionSum / Math.max(1, unit.battles)),
                f1(unit.actions / Math.max(1, unit.battles)),
            ]);
        }
    }
    lines.push(mdTable(
        [
            'Dificuldade',
            'Unidade',
            'Lado',
            'Dano/run',
            'Recebido/run',
            'Cura/run',
            'Mortes/runs',
            'HP final',
            'Ações/run',
        ],
        isolatedRows,
    ));
    lines.push('');

    // 6. Kelly specifics.
    lines.push('## 6. A Kelly');
    lines.push('');
    lines.push(mdTable(
        [
            'Dificuldade',
            'Vitórias',
            'Derrotas',
            'Rounds',
            'Dano da Kelly/run',
            'Ações da Kelly/run',
            'HP da Kelly nas derrotas',
            'Caídos da party',
            'HP final da party',
            '1.ª morte (round)',
            '1.ª morte (herói)',
        ],
        ordered.map((entry) => {
            const stats = kellyStats(entry);
            return [
                entry.difficulty,
                String(stats.wins),
                String(stats.losses),
                f1(entry.boss.avgRounds),
                f0(stats.avgDamage),
                f1(stats.avgActions),
                stats.losses > 0 ? pct(stats.avgHpOnLoss) : '—',
                f1(entry.boss.avgFallen),
                pct(entry.boss.avgHpLeftPct),
                stats.first.withDeath > 0 ? f1(stats.first.avgRound) : '—',
                stats.first.withDeath > 0
                    ? `${stats.first.hero} (${stats.first.heroCount}/${stats.first.withDeath})`
                    : '—',
            ];
        }),
    ));
    lines.push('');

    // 7. Route.
    lines.push('## 7. Rota da campanha');
    lines.push('');
    const routeRows: string[][] = [];
    for (const entry of ordered) {
        for (const battle of entry.campaign.battles) {
            routeRows.push([
                entry.difficulty,
                battle.label,
                String(battle.reached),
                String(battle.wins),
                pct(battle.winRate),
                pct(battle.avgStartHpPct),
                pct(battle.avgEndHpPct),
                f1(battle.avgRounds),
                String(Math.max(0, battle.reached - battle.wins)),
                stopNotes(battle.stops),
            ]);
        }
    }
    lines.push(mdTable(
        [
            'Dificuldade',
            'Batalha',
            'Chegaram',
            'Vitórias',
            'Taxa',
            'HP início',
            'HP fim',
            'Rounds',
            'Falhas',
            'Stops',
        ],
        routeRows,
    ));
    lines.push('');

    // 8. Action mix.
    lines.push('## 8. Ações mais usadas');
    lines.push('');
    lines.push(mdTable(
        ['Dificuldade', 'Party (aliados)', 'Kelly'],
        ordered.map((entry) => {
            const party = aggregateUnits(
                entry.campaign.runs.flatMap(campaignUnits),
                'allies',
            );
            const partyCounts: Record<string, number> = {};
            for (const unit of party) {
                for (const [name, count] of Object.entries(unit.actionCounts)) {
                    partyCounts[name] = (partyCounts[name] ?? 0) + count;
                }
            }
            const kelly = aggregateUnits(entry.boss.traces.flatMap(bossUnits))
                .find((unit) => unit.entityId === 'kelly' && unit.side === 'enemies');
            return [
                entry.difficulty,
                topActions(partyCounts),
                topActions(kelly?.actionCounts ?? {}),
            ];
        }),
    ));
    lines.push('');

    // 9. Paired comparisons.
    lines.push('## 9. Comparações pareadas');
    lines.push('');
    const comparisons: string[][] = [];
    const pairKinds: readonly [string, (entry: DifficultyDeepRun) => Map<number, boolean>][] = [
        ['Campanha', winsBySeedCampaign],
        ['Kelly isolada', winsBySeedBoss],
    ];
    const pairs: readonly [OrderDifficulty, OrderDifficulty][] = [
        ['easy', 'normal'],
        ['normal', 'hard'],
        ['easy', 'hard'],
    ];
    for (const [a, b] of pairs) {
        const entryA = byDifficulty.get(a);
        const entryB = byDifficulty.get(b);
        if (!entryA || !entryB) continue;
        for (const [kind, getWins] of pairKinds) {
            const result = mcnemar(getWins(entryA), getWins(entryB));
            comparisons.push([
                `${kind}: ${a} vs ${b}`,
                String(result.onlyA),
                String(result.onlyB),
                pText(result.p),
                verdict(result.p),
            ]);
        }
    }
    for (const entry of entries) {
        const result = mcnemar(winsBySeedCampaign(entry), winsBySeedBoss(entry));
        comparisons.push([
            `Campanha vs Kelly isolada (${entry.difficulty})`,
            String(result.onlyA),
            String(result.onlyB),
            pText(result.p),
            verdict(result.p),
        ]);
    }
    lines.push(mdTable(
        ['Comparação', 'Só A ganha', 'Só B ganha', 'p (McNemar exato)', 'Leitura'],
        comparisons,
    ));
    lines.push('');

    // 10. Auto readings.
    lines.push('## 10. Leituras automáticas');
    lines.push('');
    const campaignRates = ordered.map((entry) => (
        entry.campaign.bossWins / Math.max(1, entry.campaign.reachedBoss)
    ));
    const isolatedRates = ordered.map((entry) => entry.boss.winRate);
    lines.push(`- **Ordem easy > normal > hard:** campanha ${isMonotonic(campaignRates) ? 'PASS' : 'FAIL'} (${ordered.map((entry, index) => `${entry.difficulty} ${pct(campaignRates[index]!)}`).join(' > ')}); Kelly isolada ${isMonotonic(isolatedRates) ? 'PASS' : 'FAIL'} (${ordered.map((entry, index) => `${entry.difficulty} ${pct(isolatedRates[index]!)}`).join(' > ')}).`);

    const normal = byDifficulty.get('normal');
    const hard = byDifficulty.get('hard');
    if (normal && hard) {
        const campaignNh = mcnemar(winsBySeedCampaign(normal), winsBySeedCampaign(hard));
        const isolatedNh = mcnemar(winsBySeedBoss(normal), winsBySeedBoss(hard));
        lines.push(`- **Normal vs hard:** campanha p=${pText(campaignNh.p)} (${verdict(campaignNh.p)}); Kelly isolada p=${pText(isolatedNh.p)} (${verdict(isolatedNh.p)}) com ${report.seeds} seeds.`);
    }

    const easy = byDifficulty.get('easy');
    if (easy && normal && hard) {
        lines.push(`- **Kelly isolada:** easy ${pct(easy.boss.winRate)} de vitórias; normal ${pct(normal.boss.winRate)}; hard ${pct(hard.boss.winRate)}. ${normal.boss.winRate < 0.85 || hard.boss.winRate < 0.85 ? 'É um desafio real no normal/hard.' : 'Não é um desafio real em nenhuma dificuldade.'}`);
    }

    const supportBoss = ordered.map((entry) => `${entry.difficulty} ${pct(supportCoverage(entry.boss.traces.flatMap(bossUnits)))}`);
    const supportCampaign = ordered.map((entry) => `${entry.difficulty} ${pct(supportCoverage(entry.campaign.runs.flatMap(campaignUnits)))}`);
    lines.push(`- **Cobertura de cura:** na Kelly isolada ${supportBoss.join(', ')}; na campanha ${supportCampaign.join(', ')}.`);

    const routeNotes = ordered.map((entry) => {
        const preBoss = entry.campaign.battles.slice(0, -1);
        const strong = preBoss.filter((battle) => battle.reached > 0 && battle.winRate >= 0.95).length;
        const exceptions = preBoss
            .filter((battle) => battle.reached > 0 && battle.winRate < 0.95)
            .map((battle) => `${battle.label} ${pct(battle.winRate)}`)
            .join(', ');
        return `${entry.difficulty} ${strong}/${preBoss.length}${exceptions ? ` (exceções: ${exceptions})` : ''}`;
    });
    lines.push(`- **Rota:** batalhas pré-boss com ≥95% de vitórias — ${routeNotes.join('; ')}.`);

    const campaignFirst = ordered.map((entry) => {
        const losses = entry.campaign.runs
            .filter((run) => run.reachedBoss && !run.bossWon)
            .map((run) => campaignBossBattle(run)?.units ?? []);
        const first = firstDeath(losses);
        return first.withDeath > 0
            ? `${entry.difficulty} ${first.hero} (${first.heroCount}/${first.withDeath}, round ${f1(first.avgRound)})`
            : `${entry.difficulty} sem mortes`;
    });
    lines.push(`- **1.ª morte nas derrotas da Kelly (campanha):** ${campaignFirst.join('; ')}.`);

    const bossFirst = ordered.map((entry) => {
        const first = kellyStats(entry).first;
        return first.withDeath > 0
            ? `${entry.difficulty} ${first.hero} (${first.heroCount}/${first.withDeath}, round ${f1(first.avgRound)})`
            : `${entry.difficulty} sem mortes`;
    });
    lines.push(`- **1.ª morte nas derrotas da Kelly (isolada):** ${bossFirst.join('; ')}.`);

    lines.push('');
    return `${lines.join('\n')}\n`;
}
