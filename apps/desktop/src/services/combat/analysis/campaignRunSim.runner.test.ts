/**
 * Opt-in runner for the campaign run simulation.
 *
 * Skipped unless `CAMPAIGN_RUN_SIM=1`, so `npm run test` stays fast:
 *
 * ```powershell
 * cd apps/desktop
 * $env:CAMPAIGN_RUN_SIM="1"; $env:CAMPAIGN_RUN_SIM_SEEDS="6"
 * npx vitest run src/services/combat/analysis/campaignRunSim.runner.test.ts --reporter=verbose --silent=false
 * ```
 *
 * `CAMPAIGN_RUN_SIM_SEEDS` defaults to 6; `CAMPAIGN_RUN_SIM_MAX_TURNS` defaults
 * to 300, and the boss profiles get at least 480. `CAMPAIGN_RUN_SIM_DIFFICULTY`
 * picks easy/normal/hard/hardcore for the opponents; the party's AI is always at
 * full strength.
 */

import { describe, expect, it } from 'vitest';
import { isDifficulty } from '../../../constants/DifficultyConstants';
import {
    formatCampaignRunReport,
    runCampaignRunReport,
    type RunArm,
} from './campaignRunSim';

const enabled = process.env.CAMPAIGN_RUN_SIM === '1';
const parsedSeeds = Number(process.env.CAMPAIGN_RUN_SIM_SEEDS ?? '6');
const seeds = Number.isFinite(parsedSeeds) ? Math.max(1, Math.round(parsedSeeds)) : 6;
const parsedTurns = Number(process.env.CAMPAIGN_RUN_SIM_MAX_TURNS ?? '300');
const maxTurns = Number.isFinite(parsedTurns) ? Math.max(10, Math.round(parsedTurns)) : 300;
const armMode = process.env.CAMPAIGN_RUN_SIM_ARMS ?? 'default';
const difficultyEnv = process.env.CAMPAIGN_RUN_SIM_DIFFICULTY ?? 'hard';
const difficulty = isDifficulty(difficultyEnv) ? difficultyEnv : 'hard';

/** Optional comma-separated party scales for the isolated boss profiles. */
const bossPartyScales = (process.env.CAMPAIGN_RUN_SIM_BOSS_SCALES ?? '')
    .split(',')
    .map((value) => Number(value.trim()))
    .filter((value) => Number.isFinite(value) && value > 0);

/** The target curve against the boss shapes that looked promising in isolation. */
const BOSS_ARMS: readonly RunArm[] = [
    { mode: 'target', bossEntry: 'gauntlet', bossProfileId: 'bulwark_corrupt_strong' },
    { mode: 'target', bossEntry: 'gauntlet', bossProfileId: 'court_base' },
    { mode: 'target', bossEntry: 'gauntlet', bossProfileId: 'clone' },
    { mode: 'target', bossEntry: 'fresh', bossProfileId: 'clone' },
];

/** Cycle vs whole-level spending, against the target curve's clone boss. */
const GAIN_ARMS: readonly RunArm[] = [
    { mode: 'target', bossEntry: 'gauntlet', bossProfileId: 'clone' },
    { mode: 'authored', bossEntry: 'gauntlet', bossProfileId: 'clone', gainMultiplier: 1 },
    { mode: 'authored', bossEntry: 'gauntlet', bossProfileId: 'clone', spendPlan: 'level', gainMultiplier: 0.75 },
    { mode: 'authored', bossEntry: 'gauntlet', bossProfileId: 'clone', spendPlan: 'level', gainMultiplier: 1 },
    { mode: 'authored', bossEntry: 'gauntlet', bossProfileId: 'clone', spendPlan: 'level', gainMultiplier: 1.25 },
];

const customArms = armMode === 'boss' ? BOSS_ARMS : armMode === 'gains' ? GAIN_ARMS : null;

describe.skipIf(!enabled)('campaign run sim', () => {
    it('runs the chapter with hubs, potions and boss profiles', async () => {
        const verbose = process.env.CAMPAIGN_RUN_SIM_LOG === '1';
        const report = await runCampaignRunReport({
            seeds,
            maxTurns,
            difficulty,
            ...(bossPartyScales.length > 0 ? { bossPartyScales } : {}),
            ...(customArms ? { arms: customArms, bossProfiles: [] } : {}),
            log: verbose ? (line) => console.log(line) : () => undefined,
        });
        console.log(formatCampaignRunReport(report).join('\n'));
        const expectedBosses = customArms
            ? 0
            : 8 * (bossPartyScales.length > 0 ? bossPartyScales.length : 2);
        expect(report.arms).toHaveLength(customArms ? customArms.length : 5);
        expect(report.bosses).toHaveLength(expectedBosses);
    }, 3_600_000);
});
