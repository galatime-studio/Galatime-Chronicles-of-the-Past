/**
 * Opt-in deep campaign analysis: 200 real runs per difficulty plus the isolated
 * Kelly fight, written to CSVs and an automatic Markdown report.
 *
 * Skipped unless `CAMPAIGN_DEEP=1`:
 *
 * ```powershell
 * cd apps/desktop
 * $env:CAMPAIGN_DEEP="1"; $env:CAMPAIGN_DEEP_SEEDS="200"
 * npx vitest run src/services/combat/analysis/campaignDeepAnalysis.runner.test.ts --reporter=verbose --silent=false
 * ```
 *
 * Optional:
 * - `CAMPAIGN_DEEP_DIFFICULTIES=easy,normal,hard` (default all three)
 * - `CAMPAIGN_DEEP_OUT=<path>` (default `<repo>/analysis/campaign-deep-<seeds>seeds-<stamp>`)
 * - `CAMPAIGN_DEEP_RAPHAEL_SCALE=0.7` to test a weaker Raphael arrival (default 1).
 * - `CAMPAIGN_DEEP_MINION_SCALE=1.5` to test tougher boss waves (default 0.75).
 * - `CAMPAIGN_DEEP_NO_NICIMA=1` to sit Nicima out of the Kelly fight only.
 * - `CAMPAIGN_DEEP_LOG=1` for one line per battle.
 */

import { describe, expect, it } from 'vitest';
import { isDifficulty, type Difficulty } from '../../../constants/DifficultyConstants';
import {
    DEFAULT_DEEP_SEEDS,
    formatCampaignDeepReport,
    runCampaignDeepAnalysis,
} from './campaignDeepAnalysis';

const enabled = process.env.CAMPAIGN_DEEP === '1';
const parsedSeeds = Number(process.env.CAMPAIGN_DEEP_SEEDS ?? String(DEFAULT_DEEP_SEEDS));
const seeds = Number.isFinite(parsedSeeds) ? Math.max(1, Math.round(parsedSeeds)) : DEFAULT_DEEP_SEEDS;
const difficulties = (process.env.CAMPAIGN_DEEP_DIFFICULTIES ?? 'easy,normal,hard')
    .split(',')
    .map((value) => value.trim())
    .filter((value): value is Difficulty => isDifficulty(value));
const outputDir = process.env.CAMPAIGN_DEEP_OUT;
const parsedRaphaelScale = Number(process.env.CAMPAIGN_DEEP_RAPHAEL_SCALE);
const raphaelBossScale = Number.isFinite(parsedRaphaelScale) && parsedRaphaelScale > 0
    ? parsedRaphaelScale
    : undefined;
const parsedMinionScale = Number(process.env.CAMPAIGN_DEEP_MINION_SCALE);
const bossMinionScale = Number.isFinite(parsedMinionScale) && parsedMinionScale > 0
    ? parsedMinionScale
    : undefined;
const withoutNicima = process.env.CAMPAIGN_DEEP_NO_NICIMA === '1';

describe.skipIf(!enabled)('campaign deep analysis', () => {
    it('runs every difficulty and writes the CSV bundle', async () => {
        const verbose = process.env.CAMPAIGN_DEEP_LOG === '1';
        const report = await runCampaignDeepAnalysis({
            seeds,
            difficulties: difficulties.length > 0 ? difficulties : ['easy', 'normal', 'hard'],
            ...(outputDir ? { outputDir } : {}),
            ...(raphaelBossScale !== undefined ? { raphaelBossScale } : {}),
            ...(bossMinionScale !== undefined ? { bossMinionScale } : {}),
            ...(withoutNicima ? { withoutNicima } : {}),
            log: verbose ? (line) => console.log(line) : () => undefined,
        });
        console.log(formatCampaignDeepReport(report).join('\n'));
        expect(report.difficulties).toHaveLength(difficulties.length > 0 ? difficulties.length : 3);
        for (const entry of report.difficulties) {
            expect(entry.campaign.runs).toHaveLength(seeds);
            expect(entry.boss.traces).toHaveLength(seeds);
        }
    }, 7_200_000);
});
