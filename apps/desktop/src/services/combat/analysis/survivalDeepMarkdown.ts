import type { Difficulty } from '@/constants/DifficultyConstants';
import { PLAYER_XP_BASE_THRESHOLD } from '@/constants/ProgressionConstants';
import {
    SURVIVAL_ARTHUR_STAT_MAX,
    SURVIVAL_ARTHUR_STAT_MIN,
    SURVIVAL_ARTHUR_STAT_MULTIPLIER,
    SURVIVAL_DIFFICULTY_TUNING,
    SURVIVAL_ENEMY_INCOME,
    SURVIVAL_REST_RECOVERY_LOW_MAX,
    SURVIVAL_RECRUIT_UPGRADE_BASE_COST,
    SURVIVAL_ROUND_INCOME,
    SURVIVAL_STARTING_COINS,
    SURVIVAL_XP_MULTIPLIER,
} from '@/constants/SurvivalConstants';
import { loadSurvivalMarket } from '@/services/survival/marketService';
import type { SurvivalRunTrace, SurvivalArm } from './survivalRunSim';

function recruitPackPrice(): number {
    return loadSurvivalMarket().packs.find((pack) => pack.id === 'recruit')?.price ?? 0;
}

function tuningSummary(): string {
    return (Object.entries(SURVIVAL_DIFFICULTY_TUNING) as Array<[string, typeof SURVIVAL_DIFFICULTY_TUNING[Difficulty]]>)
        .map(([difficulty, tuning]) => (
            `${difficulty} ${(tuning.enemyStatMultiplier * 100).toFixed(0)}% stats, `
            + `${(tuning.roundScaling * 100).toFixed(0)}%/rodada, `
            + `perigo ${(tuning.dangerTargetMultiplier * 100).toFixed(0)}%`
        ))
        .join('; ');
}

export interface SurvivalArmSummary {
    seeds: number;
    avgEndRound: number;
    medianEndRound: number;
    p25EndRound: number;
    p75EndRound: number;
    maxEndRound: number;
    avgRoundsCleared: number;
    defeats: number;
    stalls: number;
    maxRoundEnds: number;
    reachedMiniBoss: number;
    reachedBoss: number;
    bossWins: number;
    avgFinalTeam: number;
    avgMaxTeam: number;
    avgUpgrades: number;
    avgSkillPointsSpent: number;
    avgRecruitPacks: number;
    avgSupplyPacks: number;
    avgItemsBought: number;
    avgHealsBought: number;
    runsWithRecruit: number;
    avgCoinsEarned: number;
    avgCoinsSpent: number;
    avgCoinsLeft: number;
    avgXp: number;
    avgBattleRounds: number;
}

export interface SurvivalArmReport {
    arm: SurvivalArm;
    runs: SurvivalRunTrace[];
    summary: SurvivalArmSummary;
}

export interface SurvivalDifficultyReport {
    difficulty: Difficulty;
    arms: SurvivalArmReport[];
}

export interface SurvivalDeepReport {
    seeds: number;
    difficulties: Difficulty[];
    arms: SurvivalArm[];
    outputDir: string | null;
    files: string[];
    results: SurvivalDifficultyReport[];
}

const MILESTONES = [1, 2, 3, 5, 8, 10, 13, 16, 20, 25, 30, 40];
const FAILURE_BUCKETS: ReadonlyArray<{ label: string; min: number; max: number }> = [
    { label: '1-3', min: 1, max: 3 },
    { label: '4-6', min: 4, max: 6 },
    { label: '7-9', min: 7, max: 9 },
    { label: '10-12', min: 10, max: 12 },
    { label: '13-15', min: 13, max: 15 },
    { label: '16-20', min: 16, max: 20 },
    { label: '21-30', min: 21, max: 30 },
    { label: '31+', min: 31, max: Number.MAX_SAFE_INTEGER },
];

const ACTION_LABELS: Record<string, string> = {
    attack: 'Ataque',
    weapon_attack: 'Ataque com arma',
    defend: 'Defender',
    rest: 'Descansar',
    move: 'Mover',
    flee: 'Fugir',
};

function avg(values: readonly number[]): number {
    return values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

function f1(value: number): string {
    return value.toFixed(1).replace('.', ',');
}

function f0(value: number): string {
    return value.toFixed(0);
}

function pct(value: number): string {
    return `${(value * 100).toFixed(1).replace('.', ',')}%`;
}

function md(value: string | number): string {
    return String(value).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function mdTable(headers: readonly string[], rows: ReadonlyArray<readonly (string | number)[]>): string[] {
    const lines = [
        `| ${headers.map(md).join(' | ')} |`,
        `| ${headers.map(() => '---').join(' | ')} |`,
    ];
    for (const row of rows) {
        lines.push(`| ${row.map(md).join(' | ')} |`);
    }
    return lines;
}

function quantile(values: readonly number[], fraction: number): number {
    if (values.length === 0) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const index = Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * fraction)));
    return sorted[index] ?? 0;
}

export function summariseArmRuns(runs: readonly SurvivalRunTrace[]): SurvivalArmSummary {
    const endRounds = runs.map((run) => run.endRound);
    const sorted = [...endRounds].sort((a, b) => a - b);
    const median = sorted.length === 0
        ? 0
        : sorted.length % 2 === 1
            ? sorted[Math.floor(sorted.length / 2)] ?? 0
            : ((sorted[sorted.length / 2 - 1] ?? 0) + (sorted[sorted.length / 2] ?? 0)) / 2;
    return {
        seeds: runs.length,
        avgEndRound: avg(endRounds),
        medianEndRound: median,
        p25EndRound: quantile(endRounds, 0.25),
        p75EndRound: quantile(endRounds, 0.75),
        maxEndRound: sorted.length > 0 ? sorted[sorted.length - 1] ?? 0 : 0,
        avgRoundsCleared: avg(runs.map((run) => run.roundsCleared)),
        defeats: runs.filter((run) => run.endReason === 'defeat').length,
        stalls: runs.filter((run) => run.endReason === 'stall').length,
        maxRoundEnds: runs.filter((run) => run.endReason === 'maxRound').length,
        reachedMiniBoss: runs.filter((run) => run.reachedMiniBoss).length,
        reachedBoss: runs.filter((run) => run.reachedBoss).length,
        bossWins: runs.filter((run) => run.bossWon).length,
        avgFinalTeam: avg(runs.map((run) => run.finalTeamSize)),
        avgMaxTeam: avg(runs.map((run) => run.maxTeamSize)),
        avgUpgrades: avg(runs.map((run) => run.upgrades)),
        avgSkillPointsSpent: avg(runs.map((run) => run.skillPointsSpent)),
        avgRecruitPacks: avg(runs.map((run) => run.recruitPacks)),
        avgSupplyPacks: avg(runs.map((run) => run.supplyPacks)),
        avgItemsBought: avg(runs.map((run) => run.itemsBought)),
        avgHealsBought: avg(runs.map((run) => run.healsBought)),
        runsWithRecruit: runs.filter((run) => run.recruitedEntities.length > 0).length,
        avgCoinsEarned: avg(runs.map((run) => run.coinsEarned)),
        avgCoinsSpent: avg(runs.map((run) => run.coinsSpent)),
        avgCoinsLeft: avg(runs.map((run) => run.coinsLeft)),
        avgXp: avg(runs.map((run) => run.xpTotal)),
        avgBattleRounds: avg(runs.map((run) => run.totalBattleRounds)),
    };
}

interface UnitAggregate {
    entityId: string;
    key: string;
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

function aggregateUnits(runs: readonly SurvivalRunTrace[], side: 'allies' | 'enemies'): UnitAggregate[] {
    const map = new Map<string, UnitAggregate>();
    for (const run of runs) {
        for (const round of run.rounds) {
            for (const unit of round.units) {
                if (unit.side !== side) continue;
                const entityKey = `${unit.entityType}:${unit.entityId}`;
                let aggregate = map.get(entityKey);
                if (!aggregate) {
                    aggregate = {
                        entityId: unit.entityId,
                        key: entityKey,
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
                    map.set(entityKey, aggregate);
                }
                aggregate.battles += 1;
                if (!unit.survived) aggregate.deaths += 1;
                aggregate.damageDealt += unit.damageDealt;
                aggregate.damageTaken += unit.damageTaken;
                aggregate.healingDone += unit.healingDone;
                aggregate.healingReceived += unit.healingReceived;
                aggregate.actions += unit.actions;
                aggregate.items += unit.items;
                aggregate.hpFractionSum += unit.hpFraction;
                for (const [action, count] of Object.entries(unit.actionCounts)) {
                    aggregate.actionCounts[action] = (aggregate.actionCounts[action] ?? 0) + count;
                }
            }
        }
    }
    return [...map.values()];
}

function actionLines(counts: Record<string, number>, limit = 8): string {
    return Object.entries(counts)
        .sort((a, b) => b[1] - a[1])
        .slice(0, limit)
        .map(([name, count]) => `${ACTION_LABELS[name] ?? name} x${count}`)
        .join('; ');
}

function marketStats(runs: readonly SurvivalRunTrace[]): {
    marketRounds: number;
    recruitOffered: number;
    recruitBought: number;
    recruitNoCoins: number;
    recruitTeamFull: number;
    recruitOther: number;
    supplyBought: number;
    itemOffersBought: number;
    heals: number;
    avgUpgradesMarket: number;
} {
    let marketRounds = 0;
    let recruitOffered = 0;
    let recruitBought = 0;
    let recruitNoCoins = 0;
    let recruitTeamFull = 0;
    let recruitOther = 0;
    let supplyBought = 0;
    let itemOffersBought = 0;
    let heals = 0;
    let upgradeSum = 0;

    for (const run of runs) {
        for (const round of run.rounds) {
            const market = round.market;
            if (!market) continue;
            marketRounds += 1;
            upgradeSum += market.upgrades;
            heals += market.healCount;
            for (const purchase of market.purchases) {
                if (purchase.kind === 'pack' && purchase.id === 'recruit') recruitBought += 1;
                if (purchase.kind === 'pack' && purchase.id === 'supply') supplyBought += 1;
                if (purchase.kind === 'item') itemOffersBought += 1;
            }
            if (market.recruitOffered) {
                recruitOffered += 1;
                const bought = market.purchases.some((purchase) => purchase.kind === 'pack' && purchase.id === 'recruit');
                if (!bought) {
                    if (market.teamSizeBefore >= 6) recruitTeamFull += 1;
                    else if (market.coinsBefore < recruitPackPrice()) recruitNoCoins += 1;
                    else recruitOther += 1;
                }
            }
        }
    }

    return {
        marketRounds,
        recruitOffered,
        recruitBought,
        recruitNoCoins,
        recruitTeamFull,
        recruitOther,
        supplyBought,
        itemOffersBought,
        heals,
        avgUpgradesMarket: marketRounds > 0 ? upgradeSum / marketRounds : 0,
    };
}

function baselineArm(report: SurvivalDifficultyReport): SurvivalArmReport {
    return report.arms.find((arm) => arm.arm.id === 'baseline') ?? report.arms[0]!;
}

function survivalCurveTable(runs: readonly SurvivalRunTrace[]): string[] {
    const rows = MILESTONES
        .filter((milestone) => runs.some((run) => run.endRound >= milestone || run.roundsCleared >= milestone - 1))
        .map((milestone) => {
            const reached = runs.filter((run) => run.endRound >= milestone).length;
            const cleared = runs.filter((run) => run.roundsCleared >= milestone).length;
            return [
                milestone,
                `${reached}/${runs.length}`,
                `${cleared}/${runs.length}`,
                pct(runs.length > 0 ? cleared / runs.length : 0),
            ];
        });
    return mdTable(['Rodada', 'Alcançaram', 'Limparam', '% que limpou'], rows);
}

function failureTable(runs: readonly SurvivalRunTrace[]): string[] {
    const rows = FAILURE_BUCKETS.map((bucket) => {
        const failures = runs.filter(
            (run) => run.endRound >= bucket.min && run.endRound <= bucket.max && run.endReason !== 'maxRound',
        );
        const defeats = failures.filter((run) => run.endReason === 'defeat').length;
        const stalls = failures.filter((run) => run.endReason === 'stall').length;
        return [
            bucket.label,
            defeats,
            stalls,
            pct(runs.length > 0 ? failures.length / runs.length : 0),
        ];
    });
    return mdTable(['Faixa de rodada', 'Derrotas', 'Stalls', '% das runs'], rows);
}

function roundProfileTable(runs: readonly SurvivalRunTrace[]): string[] {
    const ranges: ReadonlyArray<{ label: string; min: number; max: number }> = [
        { label: '1-3', min: 1, max: 3 },
        { label: '4-6', min: 4, max: 6 },
        { label: '7-9', min: 7, max: 9 },
        { label: '10-12', min: 10, max: 12 },
        { label: '13-18', min: 13, max: 18 },
        { label: '19-30', min: 19, max: 30 },
        { label: '31+', min: 31, max: Number.MAX_SAFE_INTEGER },
    ];
    const rows = ranges.map((range) => {
        const rounds = runs.flatMap((run) => run.rounds).filter(
            (round) => round.round >= range.min && round.round <= range.max,
        );
        return [
            range.label,
            rounds.length,
            f1(avg(rounds.map((round) => round.upgrades))),
            f1(avg(rounds.map((round) => round.teamSize))),
            f1(avg(rounds.map((round) => round.enemyCount))),
            f1(avg(rounds.map((round) => round.scale))),
            f1(avg(rounds.map((round) => round.hpPctBefore * 100))),
            f0(avg(rounds.map((round) => round.coinsBefore))),
            pct(rounds.length > 0 ? rounds.filter((round) => round.outcome === 'win').length / rounds.length : 0),
        ];
    });
    return mdTable(
        ['Faixa', 'Lutas', 'Upgrades', 'Time', 'Inimigos', 'Escala inimiga', 'HP inicial %', 'Moedas antes', 'Vitória %'],
        rows,
    );
}

function unitsTable(runs: readonly SurvivalRunTrace[], side: 'allies' | 'enemies'): string[] {
    const aggregates = aggregateUnits(runs, side)
        .sort((a, b) => b.damageDealt - a.damageDealt)
        .slice(0, 12);
    const totalDamage = aggregates.reduce((sum, entry) => sum + entry.damageDealt, 0);
    const rows = aggregates.map((entry) => [
        entry.entityId,
        entry.battles,
        entry.deaths,
        f0(entry.damageDealt),
        pct(totalDamage > 0 ? entry.damageDealt / totalDamage : 0),
        f0(entry.damageTaken),
        f0(entry.healingDone),
        entry.actions,
        entry.items,
        actionLines(entry.actionCounts, 4),
    ]);
    return mdTable(
        ['Entidade', 'Lutas', 'Mortes', 'Dano causado', '% dano', 'Dano sofrido', 'Cura', 'Ações', 'Itens', 'Ações principais'],
        rows,
    );
}

function readings(report: SurvivalDeepReport): string[] {
    const lines: string[] = [];
    const baselineByDifficulty = report.results.map((entry) => ({
        difficulty: entry.difficulty,
        arm: baselineArm(entry),
    }));

    lines.push(
        `- **Alcance atual (baseline):** `
        + baselineByDifficulty
            .map(({ difficulty, arm }) => (
                `${difficulty} mediana R${f1(arm.summary.medianEndRound)} (média ${f1(arm.summary.avgEndRound)}, máx R${arm.summary.maxEndRound})`
            ))
            .join('; ')
        + '.',
    );

    {
        const baselineRuns = baselineByDifficulty.flatMap((entry) => entry.arm.runs);
        const allRounds = baselineRuns.flatMap((run) => run.rounds);
        const round1 = allRounds.filter((round) => round.round === 1);
        const round1Wins = round1.filter((round) => round.outcome === 'win').length;
        const round2 = allRounds.filter((round) => round.round === 2);
        const round2Wins = round2.filter((round) => round.outcome === 'win').length;
        const visits = allRounds.flatMap((round) => (round.market ? [round.market] : []));
        const recruitPrice = recruitPackPrice();
        const affordable = visits.filter((visit) => visit.coinsBefore >= recruitPrice).length;
        const recruitBought = visits
            .flatMap((visit) => visit.purchases)
            .filter((purchase) => purchase.kind === 'pack' && purchase.id === 'recruit').length;
        const maxXp = baselineRuns.reduce((best, run) => Math.max(best, run.xpTotal), 0);
        lines.push(
            `- **Gargalo comum (baseline, todas as dificuldades):** rodada 1 limpa por ${round1Wins}/${round1.length} runs; `
            + `dessas, a rodada 2 é limpa por ${round2Wins}/${round2.length} (média de `
            + `${f1(round2.length > 0 ? round2.reduce((sum, round) => sum + round.enemyCount, 0) / round2.length : 0)} inimigos contra `
            + `${f1(round2.length > 0 ? round2.reduce((sum, round) => sum + round.teamSize, 0) / round2.length : 0)} aliado). `
            + `Visitas ao mercado com moedas para o pacote de recrutas (${recruitPrice}): ${affordable}/${visits.length}; `
            + `pacotes de recrutas comprados: ${recruitBought}. XP máximo ${f0(maxXp)} contra `
            + `${PLAYER_XP_BASE_THRESHOLD} do primeiro ponto (XP de combate x${SURVIVAL_XP_MULTIPLIER}).`,
        );
    }

    const ordered = baselineByDifficulty.map((entry) => entry.arm.summary.avgEndRound);
    const monotonic = ordered.every((value, index) => index === 0 || value <= ordered[index - 1]!);
    lines.push(
        `- **Ordem fácil > normal > difícil:** ${monotonic ? 'respeitada' : 'NÃO respeitada'} `
        + `(médias ${ordered.map(f1).join(' / ')}).`,
    );

    for (const { difficulty, arm } of baselineByDifficulty) {
        const summary = arm.summary;
        const market = marketStats(arm.runs);
        const buyRate = market.marketRounds > 0 ? market.recruitBought / market.marketRounds : 0;
        const offerConversion = market.recruitOffered > 0 ? market.recruitBought / market.recruitOffered : 0;
        const round1 = arm.runs.flatMap((run) => run.rounds).filter((round) => round.round === 1);
        const round2 = arm.runs.flatMap((run) => run.rounds).filter((round) => round.round === 2);
        const round1Wins = round1.filter((round) => round.outcome === 'win').length;
        const round2Wins = round2.filter((round) => round.outcome === 'win').length;
        const marketVisits = arm.runs.flatMap((run) => run.rounds).flatMap((round) => (round.market ? [round.market] : []));
        const recruitPrice = recruitPackPrice();
        const affordableVisits = marketVisits.filter((visit) => visit.coinsBefore >= recruitPrice).length;
        const maxXp = arm.runs.reduce((best, run) => Math.max(best, run.xpTotal), 0);
        lines.push(
            `- **${difficulty}: parede inicial.** Rodada 1: ${round1Wins}/${round1.length} vitórias; `
            + `rodada 2: ${round2Wins}/${round2.length} vitórias (média de ${f1(
                round2.length > 0 ? round2.reduce((sum, round) => sum + round.enemyCount, 0) / round2.length : 0,
            )} inimigos contra time de ${f1(
                round2.length > 0 ? round2.reduce((sum, round) => sum + round.teamSize, 0) / round2.length : 0,
            )}); XP máximo ${f0(maxXp)} contra os ${PLAYER_XP_BASE_THRESHOLD} XP do primeiro ponto.`,
        );
        lines.push(
            `- **${difficulty}: moedas no primeiro mercado.** ${marketVisits.length} visitas; `
            + `moedas médias antes de comprar ${f1(
                marketVisits.length > 0 ? marketVisits.reduce((sum, visit) => sum + visit.coinsBefore, 0) / marketVisits.length : 0,
            )}; visitas com ${recruitPrice}+ moedas (preço do pacote de recrutas): ${affordableVisits}/${marketVisits.length}.`,
        );
        lines.push(
            `- **${difficulty}: companheiros.** Pacote de recrutas oferecido em ${market.recruitOffered} de ${market.marketRounds} visitas `
            + `(${(market.marketRounds > 0 ? market.recruitOffered / market.marketRounds * 100 : 0).toFixed(1).replace('.', ',')}%), `
            + `comprado ${market.recruitBought} vezes (${pct(offerConversion)} das ofertas, ${pct(buyRate)} das visitas); `
            + `sem moedas em ${market.recruitNoCoins} ofertas, time cheio em ${market.recruitTeamFull}. `
            + `Runs com ao menos um recruta: ${summary.runsWithRecruit}/${summary.seeds}; time final médio ${f1(summary.avgFinalTeam)}, `
            + `máximo ${f1(summary.avgMaxTeam)}.`,
        );
        const tuning = SURVIVAL_DIFFICULTY_TUNING[difficulty] ?? SURVIVAL_DIFFICULTY_TUNING.normal;
        const endScale = summary.avgEndRound > 0
            ? tuning.enemyStatMultiplier * (1 + (summary.avgEndRound - 1) * tuning.roundScaling)
            : tuning.enemyStatMultiplier;
        lines.push(
            `- **${difficulty}: progressão.** XP médio ${f0(summary.avgXp)}, upgrades médios finais ${f1(summary.avgUpgrades)} `
            + `(escala inimiga ${(endScale * 100).toFixed(0)}% na rodada média de queda; os upgrades são ganhos fixos por atributo com custo crescente de 1 a 4 SKP). `
            + `Pacotes de suprimento ${f1(summary.avgSupplyPacks)}, itens diretos ${f1(summary.avgItemsBought)}, curas ${f1(summary.avgHealsBought)}; `
            + `moedas ganhas ${f0(summary.avgCoinsEarned)}, gastas ${f0(summary.avgCoinsSpent)}, sobrando ${f0(summary.avgCoinsLeft)}.`,
        );
        const failureRound = arm.runs.find((run) => run.endReason !== 'maxRound');
        if (failureRound) {
            const defeatRound = arm.runs.reduce((worst, run) => (run.endRound < worst.endRound ? run : worst), arm.runs[0]!);
            lines.push(
                `- **${difficulty}: onde trava.** Menor rodada alcançada: R${defeatRound.endRound} (${defeatRound.endReason}), `
                + `derrotas ${summary.defeats}, stalls ${summary.stalls}, chegaram ao chefe ${summary.reachedBoss}/${summary.seeds} `
                + `(vitórias ${summary.bossWins}).`,
            );
        }
    }

    const baselineId = 'baseline';
    const armLines: string[] = [];
    for (const entry of report.results) {
        const baseline = entry.arms.find((arm) => arm.arm.id === baselineId) ?? entry.arms[0];
        if (!baseline) continue;
        const deltas = entry.arms
            .filter((arm) => arm.arm.id !== baseline.arm.id)
            .map((arm) => {
                const delta = arm.summary.avgEndRound - baseline.summary.avgEndRound;
                const pctDelta = baseline.summary.avgEndRound > 0 ? delta / baseline.summary.avgEndRound : 0;
                return `${arm.arm.id} ${delta >= 0 ? '+' : ''}${f1(delta)} (${pctDelta >= 0 ? '+' : ''}${pct(pctDelta)})`;
            });
        const best = [...entry.arms].sort((a, b) => b.summary.avgEndRound - a.summary.avgEndRound)[0];
        armLines.push(
            `  - **${entry.difficulty}:** melhor alavanca = ${best ? best.arm.id : '-'} (média R${best ? f1(best.summary.avgEndRound) : '-'}); `
            + `deltas vs baseline: ${deltas.join(', ')}.`,
        );
    }
    lines.push('- **Alavancas (delta de rodada média vs baseline):**', ...armLines);
    return lines;
}

export function renderSurvivalDeepMarkdown(report: SurvivalDeepReport): string {
    const lines: string[] = [];
    lines.push('# Análise profunda do Survival');
    lines.push('');
    lines.push(
        `Runs por dificuldade e por braço: **${report.seeds}**; dificuldades: **${report.difficulties.join(', ')}**; `
        + `braços: **${report.arms.map((arm) => arm.id).join(', ')}**.`,
    );
    lines.push('');
    lines.push(
        'O simulador usa as regras reais de `survivalModel` (mercado, pacotes, time, escala de rodada, recompensas e XP) '
        + 'e o serviço de combate real via `runHeadlessCombat`. O baseline já inclui o pacote inicial: Arthur com rolagem '
        + `${SURVIVAL_ARTHUR_STAT_MIN}-${SURVIVAL_ARTHUR_STAT_MAX} x${SURVIVAL_ARTHUR_STAT_MULTIPLIER}, `
        + `${SURVIVAL_STARTING_COINS} moedas iniciais, renda de ${SURVIVAL_ROUND_INCOME} + ${SURVIVAL_ENEMY_INCOME} por inimigo, `
        + `descanso curando até ${Math.round(SURVIVAL_REST_RECOVERY_LOW_MAX * 100)}% por personagem, recrutas custando ${recruitPackPrice()} e recebendo upgrades próprios com moedas (+5% em todos os atributos por compra, preço `
        + `${SURVIVAL_RECRUIT_UPGRADE_BASE_COST}, ${SURVIVAL_RECRUIT_UPGRADE_BASE_COST * 2}, ${SURVIVAL_RECRUIT_UPGRADE_BASE_COST * 3}… moedas), `
        + `${SURVIVAL_XP_MULTIPLIER}x XP, upgrades de Arthur separados com ganho fixo e custo de 1 a 4 SKP conforme o bônus sobre o valor base. `
        + `A dificuldade define a escala e o alvo de perigo das ondas (${tuningSummary()}), sem máximo fixo de inimigos. `
        + 'O jogador é uma política heurística determinística: compra recrutas enquanto há vaga, cura no mercado quando o HP '
        + 'cai abaixo de 55%, compra suprimentos de cura, gasta todos os pontos de habilidade nos upgrades de atributo mais baratos e usa moedas excedentes (acima da reserva de cura) em upgrades de recrutas. O lado do jogador '
        + 'usa sempre `AI_BEST_TUNING`; a dificuldade afeta também o alvo de perigo e a escala das ondas, além da IA inimiga (os valores de perigo vêm de `data/survival/waves.yaml`).',
    );
    lines.push('');
    lines.push('Este arquivo é gerado automaticamente pelo runner; não edite à mão.');
    lines.push('');

    lines.push('## 1. Visão geral: até onde a IA vai');
    lines.push('');
    for (const entry of report.results) {
        lines.push(`### ${entry.difficulty}`);
        lines.push('');
        const rows = entry.arms.map((arm) => {
            const s = arm.summary;
            return [
                arm.arm.id,
                s.seeds,
                f1(s.avgEndRound),
                f1(s.medianEndRound),
                `${f1(s.p25EndRound)}-${f1(s.p75EndRound)}`,
                s.maxEndRound,
                s.reachedMiniBoss,
                `${s.reachedBoss}/${s.seeds}`,
                s.bossWins,
                f1(s.avgFinalTeam),
                f1(s.avgRecruitPacks),
                f1(s.avgUpgrades),
                `${f0(s.avgCoinsEarned)}/${f0(s.avgCoinsSpent)}/${f0(s.avgCoinsLeft)}`,
                s.defeats,
                s.stalls,
            ];
        });
        lines.push(...mdTable(
            [
                'Braço', 'Runs', 'Rodada média', 'Mediana', 'p25-p75', 'Máx', 'Mini-chefe',
                'Chefe', 'Venceu chefe', 'Time final', 'Pac. recruta', 'Upgrades',
                'Moedas ganhas/gastas/sobra', 'Derrotas', 'Stalls',
            ],
            rows,
        ));
        lines.push('');
    }

    lines.push('## 2. Por dificuldade (braço baseline)');
    lines.push('');
    for (const entry of report.results) {
        const arm = baselineArm(entry);
        const label = arm.arm.label;
        const summary = arm.summary;
        const market = marketStats(arm.runs);
        lines.push(`### ${entry.difficulty} — ${arm.arm.id} (${label})`);
        lines.push('');
        lines.push('#### Curva de sobrevivência');
        lines.push('');
        lines.push(...survivalCurveTable(arm.runs));
        lines.push('');
        lines.push('#### Onde as runs terminam');
        lines.push('');
        lines.push(...failureTable(arm.runs));
        lines.push('');
        lines.push('#### Perfil das lutas por faixa de rodada');
        lines.push('');
        lines.push(...roundProfileTable(arm.runs));
        lines.push('');
        lines.push('#### Mercado, companheiros e economia');
        lines.push('');
        lines.push(
            `- Visitas ao mercado: ${market.marketRounds}; pacote de recrutas oferecido em ${market.recruitOffered} `
            + `(${pct(market.marketRounds > 0 ? market.recruitOffered / market.marketRounds : 0)} das visitas); `
            + `comprado ${market.recruitBought} vezes (${pct(market.recruitOffered > 0 ? market.recruitBought / market.recruitOffered : 0)} das ofertas).`,
        );
        lines.push(
            `- Ofertas de recrutas não compradas: sem moedas ${market.recruitNoCoins}, time cheio ${market.recruitTeamFull}, outros ${market.recruitOther}. `
            + `Pacotes de suprimento comprados ${market.supplyBought}; itens diretos ${market.itemOffersBought}; curas na fonte ${market.heals}.`,
        );
        lines.push(
            `- Médias por run: pacotes de recrutas ${f1(summary.avgRecruitPacks)}, suprimento ${f1(summary.avgSupplyPacks)}, `
            + `itens ${f1(summary.avgItemsBought)}, curas ${f1(summary.avgHealsBought)}; time final ${f1(summary.avgFinalTeam)} `
            + `(máximo ${f1(summary.avgMaxTeam)}); runs com recruta ${summary.runsWithRecruit}/${summary.seeds}.`,
        );
        lines.push(
            `- Moedas por run: ganhas ${f0(summary.avgCoinsEarned)}, gastas ${f0(summary.avgCoinsSpent)}, `
            + `sobrando no fim ${f0(summary.avgCoinsLeft)}. XP médio ${f0(summary.avgXp)}; upgrades médios finais ${f1(summary.avgUpgrades)}; `
            + `SKP gastos ${f1(summary.avgSkillPointsSpent)}.`,
        );
        lines.push('');
        lines.push('#### Progressão vs escala inimiga');
        lines.push('');
        const tuning = SURVIVAL_DIFFICULTY_TUNING[entry.difficulty] ?? SURVIVAL_DIFFICULTY_TUNING.normal;
        const endScale = summary.avgEndRound > 0
            ? tuning.enemyStatMultiplier * (1 + (summary.avgEndRound - 1) * tuning.roundScaling)
            : tuning.enemyStatMultiplier;
        const enemyPerRound = (tuning.roundScaling * 100).toFixed(1).replace('.', ',');
        lines.push(
            `- Escala média inimiga na rodada de queda: ${(endScale * 100).toFixed(1).replace('.', ',')}% `
            + `(${tuning.enemyStatMultiplier} x (1 + (rodada - 1) x ${enemyPerRound}%)); upgrades médios finais do jogador: ${f1(summary.avgUpgrades)} `
            + '(ganhos fixos por atributo, preço de 1 a 4 SKP conforme o bônus acumulado sobre o valor base).',
        );
        lines.push('');
        lines.push('#### Unidades aliadas (agregado das runs baseline)');
        lines.push('');
        lines.push(...unitsTable(arm.runs, 'allies'));
        lines.push('');
        lines.push('#### Ameaças inimigas (agregado das runs baseline)');
        lines.push('');
        lines.push(...unitsTable(arm.runs, 'enemies'));
        lines.push('');
    }

    lines.push('## 3. Comparação de alavancas');
    lines.push('');
    lines.push(
        'Cada braço aplica apenas a alavanca indicada sobre as regras atuais; `baseline` é o jogo de hoje. '
        + 'As alavancas são opções do simulador, não mudanças no código do jogo.',
    );
    lines.push('');
    for (const entry of report.results) {
        const baseline = baselineArm(entry);
        lines.push(`### ${entry.difficulty}`);
        lines.push('');
        const rows = entry.arms.map((arm) => {
            const s = arm.summary;
            return [
                arm.arm.id,
                arm.arm.label,
                f1(s.avgEndRound),
                f1(s.avgEndRound - baseline.summary.avgEndRound),
                f1(s.medianEndRound),
                s.maxEndRound,
                s.reachedBoss,
                s.bossWins,
                f1(s.avgRecruitPacks),
                f1(s.avgFinalTeam),
                f1(s.avgUpgrades),
            ];
        });
        lines.push(...mdTable(
            ['Braço', 'Descrição', 'Rodada média', 'Δ vs baseline', 'Mediana', 'Máx', 'Chefe', 'Venceu', 'Pac. recruta', 'Time final', 'Upgrades'],
            rows,
        ));
        lines.push('');
    }

    lines.push('## 4. Leituras automáticas');
    lines.push('');
    lines.push(...readings(report));
    lines.push('');

    return `${lines.join('\n')}\n`;
}
