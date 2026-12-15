/**
 * Opt-in deep Survival analysis: AI-player runs per difficulty and per lever
 * arm, written to a CSV bundle and an automatic Portuguese Markdown report.
 *
 * Skipped unless `SURVIVAL_DEEP=1`:
 *
 * ```powershell
 * cd apps/desktop
 * $env:SURVIVAL_DEEP="1"; $env:SURVIVAL_DEEP_SEEDS="20"
 * npx vitest run src/services/combat/analysis/survivalDeepAnalysis.runner.test.ts --reporter=verbose --silent=false
 * ```
 *
 * Optional:
 * - `SURVIVAL_DEEP_SEEDS=20`
 * - `SURVIVAL_DEEP_DIFFICULTIES=easy,normal,hard`
 * - `SURVIVAL_DEEP_ARMS=baseline,xp2,coin2,...` (default all arms)
 * - `SURVIVAL_DEEP_OUT=<path>` (default `<repo>/analysis/survival-deep-<seeds>seeds-<stamp>`)
 * - `SURVIVAL_DEEP_MAX_ROUND=80` (safety cap)
 * - `SURVIVAL_DEEP_LOG=1` for one line per battle.
 */

import { describe, expect, it } from 'vitest';
import { isDifficulty, type Difficulty } from '../../../constants/DifficultyConstants';
import {
    DEFAULT_SURVIVAL_ARMS,
    type SurvivalArm,
} from './survivalRunSim';
import {
    formatSurvivalDeepReport,
    runSurvivalDeepAnalysis,
} from './survivalDeepAnalysis';

const enabled = process.env.SURVIVAL_DEEP === '1';
const parsedSeeds = Number(process.env.SURVIVAL_DEEP_SEEDS ?? '20');
const seeds = Number.isFinite(parsedSeeds) ? Math.max(1, Math.round(parsedSeeds)) : 20;
const parsedDifficulties = (process.env.SURVIVAL_DEEP_DIFFICULTIES ?? 'easy,normal,hard')
    .split(',')
    .map((value) => value.trim())
    .filter((value): value is Difficulty => isDifficulty(value));
const difficulties = parsedDifficulties.length > 0 ? parsedDifficulties : ['easy', 'normal', 'hard'] as Difficulty[];
const armFilter = (process.env.SURVIVAL_DEEP_ARMS ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
const arms: SurvivalArm[] = armFilter.length > 0
    ? DEFAULT_SURVIVAL_ARMS.filter((arm) => armFilter.includes(arm.id))
    : [...DEFAULT_SURVIVAL_ARMS];
const selectedArms = arms.length > 0 ? arms : DEFAULT_SURVIVAL_ARMS;
const outputDir = process.env.SURVIVAL_DEEP_OUT;
const parsedMaxRound = Number(process.env.SURVIVAL_DEEP_MAX_ROUND ?? '80');
const maxRound = Number.isFinite(parsedMaxRound) && parsedMaxRound >= 1 ? Math.round(parsedMaxRound) : 80;

describe.skipIf(!enabled)('survival deep analysis', () => {
    it('runs every difficulty and arm and writes the CSV bundle', async () => {
        const verbose = process.env.SURVIVAL_DEEP_LOG === '1';
        const report = await runSurvivalDeepAnalysis({
            seeds,
            difficulties,
            arms: selectedArms,
            ...(outputDir ? { outputDir } : {}),
            maxRound,
            log: verbose ? (line) => console.log(line) : () => undefined,
        });
        console.log(formatSurvivalDeepReport(report).join('\n'));
        expect(report.results).toHaveLength(difficulties.length);
        for (const entry of report.results) {
            expect(entry.arms).toHaveLength(selectedArms.length);
            for (const arm of entry.arms) {
                expect(arm.runs).toHaveLength(seeds);
            }
        }
    }, 7_200_000);
});
