/**
 * Opt-in runner for the campaign ladder simulation.
 *
 * Skipped unless `CAMPAIGN_SIM=1`, so `npm run test` stays fast. Usage:
 *
 * ```powershell
 * cd apps/desktop
 * $env:CAMPAIGN_SIM="1"; $env:CAMPAIGN_SIM_SEEDS="4"
 * npx vitest run src/services/combat/analysis/campaignSim.runner.test.ts --reporter=verbose --silent=false
 * ```
 *
 * `CAMPAIGN_SIM_SEEDS` defaults to 4; the report prints one block per stat mode ×
 * mob scale and a verdict line naming the first scale that breaks the party.
 */

import { describe, expect, it } from 'vitest';
import { formatCampaignReport, runCampaignReport } from './campaignSim';

const enabled = process.env.CAMPAIGN_SIM === '1';
const parsedSeeds = Number(process.env.CAMPAIGN_SIM_SEEDS ?? '4');
const seeds = Number.isFinite(parsedSeeds) ? Math.max(1, Math.round(parsedSeeds)) : 4;

describe.skipIf(!enabled)('campaign sim', () => {
    it('runs the four-party ladder up to Kelly', async () => {
        const report = await runCampaignReport({ seeds, log: (line) => console.log(line) });
        console.log(formatCampaignReport(report).join('\n'));
        expect(report.ladders).toHaveLength(6);
        expect(report.ladders.every((ladder) => ladder.battles.length === 10)).toBe(true);
    }, 1_800_000);
});
