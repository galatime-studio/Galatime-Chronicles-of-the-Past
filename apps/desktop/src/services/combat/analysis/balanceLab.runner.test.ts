/**
 * Gated runner for the Balance Lab.
 *
 * Skipped on a normal `npm run test`; run it explicitly when a balance question
 * needs evidence:
 *
 * ```powershell
 * $env:BALANCE_LAB=1; npx vitest run src/services/combat/analysis/balanceLab.runner.test.ts
 * ```
 *
 * Optional knobs: `BALANCE_LAB_SEEDS` (default 8) and `BALANCE_LAB_MAX_TURNS`
 * (default 200). The experiments themselves live in `balanceLab.ts`.
 */

import { describe, it } from 'vitest';

import { formatBalanceLabReport, runBalanceLab } from './balanceLab';

const enabled = process.env.BALANCE_LAB === '1';
const seeds = Number(process.env.BALANCE_LAB_SEEDS ?? '8');
const maxTurns = Number(process.env.BALANCE_LAB_MAX_TURNS ?? '200');

describe.skipIf(!enabled)('balance lab', () => {
    it('reports healing, buffs and stats', async () => {
        const report = await runBalanceLab({
            seeds: Number.isFinite(seeds) && seeds > 0 ? seeds : 8,
            maxTurns: Number.isFinite(maxTurns) && maxTurns > 0 ? maxTurns : 200,
            log: (line) => console.log(line),
        });
        for (const line of formatBalanceLabReport(report)) console.log(line);
    }, 1_800_000);
});
