/**
 * Campaign Sim — the party-level companion to the Balance Lab.
 *
 * The lab answers questions about one mechanic at a time on a synthetic body.
 * This module asks the next question: with a real four-character party against a
 * full ladder of authored enemies, does the content still fight back?
 *
 * Two things are measured, each on the same ten-battle ladder that ends at Kelly:
 *
 * 1. **Authored stats** — the party at the stats in its YAML files. If this wins
 *    every battle at full health, the authored content is trivial for four units.
 * 2. **Growing stats** — the same party starting at {@link GROWTH_START} of its
 *    stats and improving linearly to 100% on the last battle, which is what a
 *    player who spends skill points between fights looks like.
 *
 * Both are replayed at several `mobScale` values (the same battles with enemy
 * stats multiplied), because a ladder that only works when enemies are doubled is
 * telling you something different from one that works as authored. The scale that
 * first produces close fights is the interesting number.
 *
 * Everything runs through `runHeadlessCombat` with the same Utility AI on both
 * sides, so the comparison is about numbers, not about who has the better policy.
 *
 * The module has no test-framework imports; `campaignSim.runner.test.ts` drives it
 * and is skipped unless `CAMPAIGN_SIM=1`. It lives under `src/` because
 * `__tests__/` is gitignored.
 */

import { utilityAiPolicy } from '@/services/combat/ai/training/baselinePolicies';
import { resetHeadlessSessions, runHeadlessCombat } from '@/services/combat/ai/training/headlessRunner';
import { buildCombatStats } from '@/services/combat/unitFactory';
import { getAllCharactersData, getAllMobsData } from '@/services/entityService';
import type { AiGeneratedUnitSpec, AiTrainingScenario, AiTurnHistoryEntry } from '@/types/AiTrainingType';
import type { CombatLine, CombatStats, CombatUnit } from '@/types/CombatType';
import type { CharacterData, MobData } from '@/types/EntityDataType';

type Line = CombatLine;

/** The party under test: Arthur and Barasturon hold the front, Duha and Nicima the back. */
export interface PartySlot {
    id: string;
    line: Line;
    slot: number;
}

export const CAMPAIGN_PARTY: readonly PartySlot[] = [
    { id: 'arthur', line: 'front', slot: 0 },
    { id: 'barasturon', line: 'front', slot: 1 },
    { id: 'duha', line: 'rear', slot: 0 },
    { id: 'nicima', line: 'rear', slot: 1 },
];

/**
 * The party that actually faces Kelly in the story: Duha has left the group
 * and Raphael takes the third front slot, with Nicima staying behind
 * Barasturon. Raphael joins at his authored stats, independent of the
 * chapter's party scale.
 */
export const KELLY_STORY_PARTY: readonly PartySlot[] = [
    { id: 'arthur', line: 'front', slot: 0 },
    { id: 'barasturon', line: 'front', slot: 1 },
    { id: 'raphael', line: 'front', slot: 2 },
    { id: 'nicima', line: 'rear', slot: 1 },
];

interface BattleEnemy {
    id: string;
    type: 'mob' | 'character';
    line: Line;
    slot: number;
    /**
     * Fraction of the entity sheet this encounter actually fields.
     *
     * A mob sheet is reused across the ladder and across the rest of the game,
     * so an early encounter that should not yet meet the full body scales it
     * here instead of editing the sheet everywhere.
     */
    scale?: number;
    /**
     * Marks this enemy as the fight's boss, activating the mechanic authored on
     * its entity. The ladder's Kelly is the first user.
     */
    boss?: boolean;
    /**
     * Quality of the bodies the boss summons, separate from the boss's own
     * scale. Omitted, the waves inherit the boss's encounter scale.
     */
    minionScale?: number;
}

export interface CampaignBattle {
    id: string;
    label: string;
    /** One line describing what the fight is meant to test. */
    note: string;
    enemies: readonly BattleEnemy[];
}

/**
 * Quality of the bodies Kelly summons. The boss herself stays at her authored
 * 100%; this knob only lets an encounter field weaker reinforcements.
 */
export const BOSS_MINION_SCALE = 0.75;

/**
 * Ten fights, three enemies each, ordered by the threat their kits actually put
 * out: chaff, a grove, cold bruisers, casters, an ambush, a wall with a healer,
 * a frost court, souls that drain, a sustain choir, then Kelly alone. The enemy
 * count is fixed at three on purpose: four characters against two enemies is not
 * a fight, it is a formality, and the ladder should not pretend otherwise.
 */
export const CAMPAIGN_LADDER: readonly CampaignBattle[] = [
    {
        id: 'first_steps',
        label: '1. First Steps',
        note: 'Chaff: nothing here should threaten a coordinated party.',
        enemies: [
            { id: 'shade', type: 'mob', line: 'front', slot: 0 },
            { id: 'small_slime', type: 'mob', line: 'front', slot: 1 },
            { id: 'hopper', type: 'mob', line: 'rear', slot: 0 },
        ],
    },
    {
        id: 'the_grove',
        label: '2. The Grove',
        note: 'Slow bodies with reach: checks whether the party clears without chip damage.',
        enemies: [
            { id: 'slime', type: 'mob', line: 'front', slot: 0 },
            { id: 'cave_crab', type: 'mob', line: 'front', slot: 1 },
            { id: 'flowerling', type: 'mob', line: 'rear', slot: 0 },
        ],
    },
    {
        id: 'cold_front',
        label: '3. Cold Front',
        note: 'Snowvers hit hard and slowly; the elder casts from the back.',
        enemies: [
            { id: 'snowver', type: 'mob', line: 'front', slot: 0 },
            { id: 'cave_crab', type: 'mob', line: 'front', slot: 1 },
            { id: 'elder_snowver', type: 'mob', line: 'rear', slot: 0 },
        ],
    },
    {
        id: 'casters',
        label: '4. Casters',
        note: 'Two casters behind an imp: the first fight that punishes ignoring the back line.',
        enemies: [
            { id: 'imp', type: 'mob', line: 'front', slot: 0 },
            { id: 'crystal_mage', type: 'mob', line: 'rear', slot: 0 },
            { id: 'fire_cloak', type: 'mob', line: 'rear', slot: 1 },
        ],
    },
    {
        id: 'ambush',
        label: '5. Ambush',
        note: 'Fast bodies with evasion; accuracy and speed start to matter.',
        enemies: [
            { id: 'shadow', type: 'mob', line: 'front', slot: 0 },
            { id: 'harpy', type: 'mob', line: 'front', slot: 1 },
            { id: 'shade', type: 'mob', line: 'rear', slot: 0 },
        ],
    },
    {
        id: 'the_wall',
        label: '6. The Wall',
        note: 'A 445 HP bruiser plus a healing totem: the first sustain check.',
        enemies: [
            { id: 'big_slime', type: 'mob', line: 'front', slot: 0 },
            { id: 'rock_ant', type: 'mob', line: 'front', slot: 1 },
            { id: 'totem', type: 'mob', line: 'rear', slot: 0 },
        ],
    },
    {
        id: 'frost_court',
        label: '7. Frost Court',
        note: 'A wyvern and an elder behind a snowver: heavy magic from two lanes.',
        enemies: [
            { id: 'snowver', type: 'mob', line: 'front', slot: 0 },
            { id: 'snow_wyvern', type: 'mob', line: 'rear', slot: 0 },
            { id: 'elder_snowver', type: 'mob', line: 'rear', slot: 1 },
        ],
    },
    {
        id: 'hungry_souls',
        label: '8. Hungry Souls',
        note: 'Drains and curses: the party is now fighting its own resource pool.',
        enemies: [
            { id: 'corrupted_soul', type: 'mob', line: 'front', slot: 0 },
            { id: 'bad_soul', type: 'mob', line: 'rear', slot: 0 },
            { id: 'greedy_soul', type: 'mob', line: 'rear', slot: 1 },
        ],
    },
    {
        id: 'radiant_choir',
        label: '9. Radiant Choir',
        note: 'Three supports: can the party out-damage a fight that keeps healing itself?',
        enemies: [
            { id: 'pure_soul', type: 'mob', line: 'front', slot: 0 },
            { id: 'good_soul', type: 'mob', line: 'rear', slot: 0 },
            { id: 'charitable_soul', type: 'mob', line: 'rear', slot: 1 },
        ],
    },
    {
        id: 'kelly',
        label: '10. Kelly (boss)',
        note: 'Kelly at her authored 100% with two weaker waves and no escorts: the last fight is the one the ladder is for.',
        enemies: [
            {
                id: 'kelly',
                type: 'character',
                line: 'front',
                slot: 0,
                boss: true,
                minionScale: BOSS_MINION_SCALE,
            },
        ],
    },
];

export type StatMode = 'fixed' | 'growth';

/** A party that starts at 70% of its stats and reaches 100% on the last battle. */
export const GROWTH_START = 0.7;

/** Enemy stat multipliers applied to every authored battle. */
export const MOB_SCALES: readonly number[] = [1, 1.5, 2];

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

/** Linear ramp: battle 1 reads `GROWTH_START`, the last battle reads 1. */
export function growthFactor(battleIndex: number, battleCount: number): number {
    if (battleCount <= 1) return 1;
    return GROWTH_START + (1 - GROWTH_START) * (battleIndex / (battleCount - 1));
}

export interface BattleRun {
    seed: number;
    winner: 'party' | 'enemies' | 'draw';
    rounds: number;
    stoppedReason: string;
    hpLeftPct: number;
    fallen: number;
    enemiesFallen: number;
    damageDealt: number;
    damageTaken: number;
    healingDone: number;
    partyStats: Readonly<Record<string, number>>;
}

export interface BattleSummary {
    battleId: string;
    label: string;
    runs: number;
    winRate: number;
    avgRounds: number;
    avgHpLeftPct: number;
    worstHpLeftPct: number;
    avgFallen: number;
    avgDamageDealt: number;
    avgDamageTaken: number;
    avgHealing: number;
    stops: string;
    challenging: boolean;
}

export interface LadderSummary {
    statMode: StatMode;
    mobScale: number;
    battles: BattleSummary[];
    winRate: number;
    avgHpLeftPct: number;
    challengingBattles: number;
}

export interface CampaignReport {
    seeds: number;
    party: { id: string; line: Line; slot: number; stats: CombatStats }[];
    ladders: LadderSummary[];
    /** First mob scale that makes the ladder non-trivial, per stat mode. */
    breakEven: Record<StatMode, number | null>;
}

export interface CampaignOptions {
    seeds?: number;
    maxTurns?: number;
    log?: (line: string) => void;
}

interface RunContext {
    characters: Map<string, CharacterData>;
    mobs: Map<string, MobData>;
}

function unitSpec(
    key: string,
    entityId: string,
    entityType: 'mob' | 'character',
    side: 'allies' | 'enemies',
    line: Line,
    slot: number,
    stats: CombatStats,
    isProtagonist = false,
): AiGeneratedUnitSpec {
    return {
        key,
        entityId,
        entityType,
        side,
        line,
        slot,
        isPlayerControlled: false,
        isProtagonist,
        stats,
    };
}

function buildScenario(
    battle: CampaignBattle,
    battleIndex: number,
    battleCount: number,
    statMode: StatMode,
    mobScale: number,
    seed: number,
    context: RunContext,
): AiTrainingScenario {
    const partyFactor = statMode === 'growth' ? growthFactor(battleIndex, battleCount) : 1;

    const partyUnits = CAMPAIGN_PARTY.map((member) => {
        const character = context.characters.get(member.id);
        if (!character) throw new Error(`[campaignSim] unknown character "${member.id}"`);
        return unitSpec(
            `party_${member.id}`,
            member.id,
            'character',
            'allies',
            member.line,
            member.slot,
            scaleStats(buildCombatStats(character), partyFactor),
            member.id === 'arthur',
        );
    });

    const enemyUnits = battle.enemies.map((enemy) => {
        const source = enemy.type === 'character'
            ? context.characters.get(enemy.id)
            : context.mobs.get(enemy.id);
        if (!source) throw new Error(`[campaignSim] unknown ${enemy.type} "${enemy.id}"`);
        return unitSpec(
            `enemy_${enemy.id}_${enemy.line}_${enemy.slot}`,
            enemy.id,
            enemy.type,
            'enemies',
            enemy.line,
            enemy.slot,
            scaleStats(buildCombatStats(source), mobScale),
        );
    });

    return {
        id: `${battle.id}:${statMode}:${mobScale}`,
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
                isProtagonist: unit.isProtagonist,
            })),
            enemies: enemyUnits.map((unit, index) => {
                const enemy = battle.enemies[index];
                return {
                    entityId: unit.entityId,
                    entityType: unit.entityType,
                    line: unit.line,
                    isPlayerControlled: false,
                    ...(enemy?.boss ? { boss: true } : {}),
                    ...(enemy?.minionScale !== undefined ? { bossMinionScale: enemy.minionScale } : {}),
                };
            }),
        },
        units: [...partyUnits, ...enemyUnits],
        formation: 'mixed',
        expectedRounds: 12,
        maxTurns: 160,
    };
}

function readBattleRun(
    seed: number,
    units: readonly CombatUnit[],
    history: readonly AiTurnHistoryEntry[],
    outcome: string | null,
    stoppedReason: string,
    rounds: number,
): BattleRun {
    const byId = new Map(units.map((unit) => [unit.id, unit]));
    let damageDealt = 0;
    let damageTaken = 0;
    let healingDone = 0;

    for (const entry of history) {
        for (const event of entry.events) {
            if (event.type === 'attack_resolved') {
                const { attackerId, targetId, finalDamage } = event.resolution;
                const attacker = byId.get(attackerId);
                if (attacker?.side === 'allies') damageDealt += finalDamage;
                else if (byId.get(targetId)) damageTaken += finalDamage;
            } else if (event.type === 'damage_reflected') {
                const source = byId.get(event.sourceId);
                if (source?.side === 'allies') damageDealt += event.amount;
                else damageTaken += event.amount;
            } else if (event.type === 'healed') {
                const target = byId.get(event.resolution.targetId);
                if (target?.side === 'allies') healingDone += event.resolution.amount;
            }
        }
    }

    const party = units.filter((unit) => unit.side === 'allies');
    const enemies = units.filter((unit) => unit.side === 'enemies');
    const partyMaxHp = party.reduce((sum, unit) => sum + unit.stats.maxHp, 0);
    const partyHp = party.reduce((sum, unit) => sum + (unit.status === 'alive' ? Math.max(0, unit.currentHp) : 0), 0);

    const stats: Record<string, number> = {};
    for (const unit of party) stats[unit.id] = unit.status === 'alive' ? unit.currentHp : 0;

    return {
        seed,
        winner: outcome === 'victory' ? 'party' : outcome === 'defeat' ? 'enemies' : 'draw',
        rounds,
        stoppedReason,
        hpLeftPct: partyMaxHp > 0 ? partyHp / partyMaxHp : 0,
        fallen: party.filter((unit) => unit.status !== 'alive').length,
        enemiesFallen: enemies.filter((unit) => unit.status !== 'alive').length,
        damageDealt,
        damageTaken,
        healingDone,
        partyStats: stats,
    };
}

function summarise(battle: CampaignBattle, runs: readonly BattleRun[]): BattleSummary {
    const count = Math.max(1, runs.length);
    const avg = (pick: (run: BattleRun) => number): number => runs.reduce((sum, run) => sum + pick(run), 0) / count;
    const stops: Record<string, number> = {};
    for (const run of runs) stops[run.stoppedReason] = (stops[run.stoppedReason] ?? 0) + 1;
    const avgHpLeftPct = avg((run) => run.hpLeftPct);
    const avgFallen = avg((run) => run.fallen);

    return {
        battleId: battle.id,
        label: battle.label,
        runs: runs.length,
        winRate: runs.filter((run) => run.winner === 'party').length / count,
        avgRounds: avg((run) => run.rounds),
        avgHpLeftPct,
        worstHpLeftPct: Math.min(...runs.map((run) => run.hpLeftPct)),
        avgFallen,
        avgDamageDealt: avg((run) => run.damageDealt),
        avgDamageTaken: avg((run) => run.damageTaken),
        avgHealing: avg((run) => run.healingDone),
        stops: Object.entries(stops).map(([reason, total]) => `${reason} ${total}`).join(', '),
        challenging: avgHpLeftPct < 0.7 || avgFallen > 0,
    };
}

/**
 * Runs the whole ladder for every stat mode × mob scale. Fights are isolated
 * (`persistInventories: false`), so Duha's quiver refills each battle and the
 * ladder never compounds attrition across fights — it measures the fight, not the
 * camping trip.
 */
export async function runCampaignReport(options: CampaignOptions = {}): Promise<CampaignReport> {
    const seeds = Math.max(1, Math.round(options.seeds ?? 4));
    const log = options.log ?? (() => undefined);
    const characters = await getAllCharactersData();
    const mobs = await getAllMobsData();
    const context: RunContext = {
        characters: new Map(characters.map((character) => [character.id, character])),
        mobs: new Map(mobs.map((mob) => [mob.id, mob])),
    };

    const partyBases = CAMPAIGN_PARTY.map((member) => {
        const character = context.characters.get(member.id);
        if (!character) throw new Error(`[campaignSim] unknown character "${member.id}"`);
        return { ...member, stats: buildCombatStats(character) };
    });

    const ladders: LadderSummary[] = [];
    const breakEven: Record<StatMode, number | null> = { fixed: null, growth: null };

    for (const statMode of ['fixed', 'growth'] as const) {
        for (const mobScale of MOB_SCALES) {
            log(`campaign ${statMode} @ mob x${mobScale}`);
            const battles: BattleSummary[] = [];

            for (const [index, battle] of CAMPAIGN_LADDER.entries()) {
                const runs: BattleRun[] = [];
                for (let seed = 1; seed <= seeds; seed += 1) {
                    const scenario = buildScenario(battle, index, CAMPAIGN_LADDER.length, statMode, mobScale, seed, context);
                    const result = await runHeadlessCombat({
                        scenario,
                        policy: utilityAiPolicy,
                        protagonistId: 'party_arthur',
                        seed,
                    });
                    resetHeadlessSessions();
                    runs.push(readBattleRun(
                        seed,
                        result.state.units,
                        result.history,
                        result.state.outcome,
                        result.stoppedReason,
                        result.state.round,
                    ));
                }
                battles.push(summarise(battle, runs));
            }

            const challenging = battles.filter((battle) => battle.challenging).length;
            const avgHpLeftPct = battles.reduce((sum, battle) => sum + battle.avgHpLeftPct, 0) / Math.max(1, battles.length);
            const winRate = battles.reduce((sum, battle) => sum + battle.winRate, 0) / Math.max(1, battles.length);
            ladders.push({ statMode, mobScale, battles, winRate, avgHpLeftPct, challengingBattles: challenging });

            if (breakEven[statMode] === null && (challenging > 0 || winRate < 1)) {
                breakEven[statMode] = mobScale;
            }
        }
    }

    return { seeds, party: partyBases, ladders, breakEven };
}

function pct(value: number): string {
    return `${(value * 100).toFixed(0)}%`.padStart(4);
}

export function formatCampaignReport(report: CampaignReport): string[] {
    const lines: string[] = [];
    lines.push('');
    lines.push('=======================================================================');
    lines.push(' CAMPAIGN SIM — four-party ladder up to Kelly');
    lines.push('=======================================================================');
    lines.push('');
    lines.push('Party (authored stats):');
    for (const member of report.party) {
        const stats = member.stats;
        lines.push(
            `  ${member.id.padEnd(12)} ${member.line.padEnd(5)} hp ${String(stats.maxHp).padStart(4)}`
            + ` atk ${String(stats.physicalAttack).padStart(3)}/${String(stats.magicalAttack).padStart(3)}`
            + ` def ${String(stats.physicalDefense).padStart(3)}/${String(stats.magicalDefense).padStart(3)}`
            + ` spd ${String(stats.speed).padStart(3)}`,
        );
    }
    lines.push(`  seeds: ${report.seeds} | growth mode starts at ${pct(GROWTH_START).trim()} of stats`);

    for (const statMode of ['fixed', 'growth'] as const) {
        lines.push('');
        lines.push(`--- ${statMode === 'fixed' ? 'FIXED PARTY STATS' : 'GROWING PARTY STATS'} ---`);
        for (const ladder of report.ladders.filter((entry) => entry.statMode === statMode)) {
            lines.push('');
            lines.push(`  mob x${ladder.mobScale}  (win ${pct(ladder.winRate)} | avg hp left ${pct(ladder.avgHpLeftPct)} | challenging ${ladder.challengingBattles}/${ladder.battles.length})`);
            lines.push('  battle                 win  rounds  hpLeft  worst  fallen   dealt   taken  healed  stops');
            for (const battle of ladder.battles) {
                lines.push(
                    `  ${battle.label.padEnd(20)}`
                    + ` ${pct(battle.winRate)}`
                    + ` ${battle.avgRounds.toFixed(1).padStart(6)}`
                    + ` ${pct(battle.avgHpLeftPct)}`
                    + ` ${pct(battle.worstHpLeftPct)}`
                    + ` ${battle.avgFallen.toFixed(1).padStart(6)}`
                    + ` ${battle.avgDamageDealt.toFixed(0).padStart(7)}`
                    + ` ${battle.avgDamageTaken.toFixed(0).padStart(7)}`
                    + ` ${battle.avgHealing.toFixed(0).padStart(7)}`
                    + `  ${battle.stops}`,
                );
            }
        }
    }

    lines.push('');
    lines.push('--- VERDICT ---');
    for (const statMode of ['fixed', 'growth'] as const) {
        const scale = report.breakEven[statMode];
        lines.push(
            `  ${statMode.padEnd(7)}: ${scale === null
                ? 'no mob scale in the sweep breaks the party — content needs a structural answer'
                : `first non-trivial scale is mob x${scale}`}`,
        );
    }
    lines.push('  challenging = the party ends a fight below 70% average HP or loses a member.');
    lines.push('');

    return lines;
}
