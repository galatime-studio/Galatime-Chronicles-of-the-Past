/**
 * Campaign Run Sim â€” a whole journey, not a ladder of isolated fights.
 *
 * `campaignSim` measures each authored encounter on its own. This module asks
 * the question that actually decides whether a chapter feels like a JRPG: can a
 * party walk from the first chaff fight to the boss on one tank of health, a
 * finite bag of potions and the skill points it earned on the way?
 *
 * The model is deliberately close to PokÃ©mon's route + town rhythm:
 *
 * - **Stretches and hubs.** Battles 1â€“3, 4â€“6 and 7â€“9 are stretches; the party
 *   is fully healed before each one. The last stretch is the gauntlet 7 â†’ 10:
 *   whatever health is left after the ninth fight is what enters Kelly's arena.
 *   A `fresh` arm heals before the boss instead, for comparison.
 * - **Attrition.** Current HP is carried through `CombatEncounterMember.currentHp`.
 *   Mana and stamina are rebuilt by the combat service and cannot be carried
 *   through the encounter API, so only HP is modelled as an inter-fight pool.
 * - **Finite economy.** The party starts with a small stock and some gold, earns
 *   one coin per `gold_coin` loot drop, and shops at hubs. Potions are consumed
 *   from a shared stock; every party member can reach the bag, but the wrapper
 *   policy refuses to spend more than the shared stock holds.
 * - **Progression.** Three arms separate the questions:
 *   - `fixed`    â€” authored stats from the first fight (the old baseline);
 *   - `target`   â€” the chapter's own 50% â†’ 62% ramp, to test that curve;
 *   - `authored` â€” 50% of stats plus the skill points the actual XP awards buy
 *                  with today's gains. This is the run a player actually has.
 *
 * Only the opponents read the `difficulty` option: the party's AI always plays
 * at full strength, exactly as it does in the real combat service.
 *
 * A defeat ends the run. A party member defeated in a won fight is treated as
 * getting back up at 25% max HP for the next one; a hub heals everyone fully.
 *
 * The module has no test-framework imports; `campaignRunSim.runner.test.ts`
 * drives it and is skipped unless `CAMPAIGN_RUN_SIM=1`.
 */

import {
    buildAiCandidates,
} from '@/services/combat/ai/aiCandidates';
import {
    requestFromCandidate,
    utilityAiPolicy,
} from '@/services/combat/ai/training/baselinePolicies';
import { decideCombatAction } from '@/services/combat/ai/aiDecider';
import { resetHeadlessSessions, runHeadlessCombat } from '@/services/combat/ai/training/headlessRunner';
import { buildCombatStats } from '@/services/combat/unitFactory';
import { getAllCharactersData, getAllMobsData } from '@/services/entityService';
import { getItemDefinition } from '@/services/inventory/itemService';
import {
    canImproveStat,
    combatStatBonuses,
    defeatedEnemyExperience,
    gainExperience,
    improveLevel,
    improveStat,
} from '@/services/progressionService';
import {
    createDefaultProgression,
    PLAYER_LEVEL_STAT_GROWTH,
} from '@/constants/ProgressionConstants';
import type { Difficulty } from '@/constants/DifficultyConstants';
import {
    BOSS_MINION_SCALE,
    CAMPAIGN_LADDER,
    CAMPAIGN_PARTY,
    KELLY_STORY_PARTY,
    type PartySlot,
} from './campaignSim';
import type {
    AiCandidate,
} from '@/types/AiType';
import type {
    AiGeneratedUnitSpec,
    AiHeadlessActionPolicy,
    AiPolicyObservation,
    AiTrainingScenario,
    AiTurnHistoryEntry,
} from '@/types/AiTrainingType';
import type {
    CombatActionRequest,
    CombatEncounterMember,
    CombatLine,
    CombatStats,
    CombatUnit,
} from '@/types/CombatType';
import type { CharacterData, MobData } from '@/types/EntityDataType';
import type { ItemDefinition } from '@/types/InventoryType';
import type { PlayerProgression, PlayerStatKey } from '@/types/ProgressionType';

type Line = CombatLine;
type Side = 'allies' | 'enemies';

/**
 * The party starts at 50% of its authored stat block. The campaign has four
 * bosses, so 100% is reached only after the last one; the first chapter is the
 * second quarter of the block.
 */
export const RUN_START_SCALE = 0.50;

/**
 * Kelly is the first of four bosses. The chapter ends at 62% of the authored
 * block; the remaining 38% is for the later chapters and bosses.
 */
export const RUN_CHAPTER_END_SCALE = 0.62;

/**
 * Raphael joins the Kelly fight at this fraction of his authored stats. The
 * story has him replace Duha at full strength; this knob exists so later
 * passes can compare a weaker or stronger arrival.
 */
export const RAPHAEL_BOSS_SCALE = 1;

/** Battles whose index starts a stretch; the party is healed before these. */
const HUB_BATTLES: ReadonlySet<number> = new Set([0, 3, 6]);

/** The boss is the final ladder battle. */
const BOSS_INDEX = CAMPAIGN_LADDER.length - 1;

/** Gold the party starts the chapter with. */
export const RUN_START_GOLD = 20;

/** The bag the party starts with, before any shopping. */
const RUN_START_STOCK: Readonly<Record<string, number>> = {
    hp_potion: 3,
    hp_potion_plus: 1,
};

/** Shop priority: the best HP-per-coin item first. */
const SHOP_ORDER: readonly string[] = ['mega_hp_potion', 'hp_potion_plus', 'hp_potion'];

/** A potion is considered when a living ally is below this fraction. */
const POTION_THRESHOLD = 0.45;

/**
 * Skill points are spent along this fixed, party-wide purchase plan.
 *
 * The order interleaves health, attack and defence so the early points do not
 * all land in the health pool. Spending four health points before the first
 * attack point made a generous-but-flat progression look like a wall of HP with
 * paper offence; that was a property of the test plan, not of the authored
 * gains.
 */
const SPEND_CYCLE: readonly PlayerStatKey[] = [
    'maxHp',
    'physicalAttack',
    'physicalDefense',
    'maxHp',
    'magicalAttack',
    'magicalDefense',
    'maxHp',
    'physicalAttack',
    'magicalAttack',
    'physicalDefense',
    'magicalDefense',
    'maxHp',
    'speed',
];



/** The bag used to measure a boss profile in isolation. */
const BOSS_KIT: Readonly<Record<string, number>> = {
    mega_hp_potion: 2,
    hp_potion_plus: 2,
    hp_potion: 3,
    phoenix_feather: 1,
};

const SCALED_FIELDS: readonly (keyof CombatStats)[] = [
    'maxHp',
    'physicalAttack',
    'magicalAttack',
    'physicalDefense',
    'magicalDefense',
    'speed',
];

const STAT_FRACTION_FIELDS: readonly (keyof CombatStats)[] = [
    'maxHp',
    'physicalAttack',
    'magicalAttack',
    'physicalDefense',
    'magicalDefense',
    'speed',
];

export type RunMode = 'fixed' | 'target' | 'authored';
export type BossEntry = 'gauntlet' | 'fresh';

export interface RunArm {
    mode: RunMode;
    bossEntry: BossEntry;
    /** Optional boss profile applied to the ladder's final battle. */
    bossProfileId?: string;
    /**
     * How a skill point is spent. `cycle` buys one stat at a time (the current
     * Character-tab model); `level` buys the whole stat spread, which is the
     * candidate replacement for the 37.5 â†’ 100 curve.
     */
    spendPlan?: 'cycle' | 'level';
    /**
     * Simulation-only multiplier on the stats a skill point buys. `1` is the
     * authored rule; larger values test a more generous progression curve
     * without touching `PLAYER_STAT_GAINS`.
     */
    gainMultiplier?: number;
}

/**
 * The default comparison set. `target`/`fresh` exists to separate "the ramp is
 * too hard" from "the gauntlet is too hard"; `authored` is the real run.
 */
export const DEFAULT_RUN_ARMS: readonly RunArm[] = [
    { mode: 'fixed', bossEntry: 'gauntlet' },
    { mode: 'target', bossEntry: 'gauntlet' },
    { mode: 'target', bossEntry: 'fresh' },
    { mode: 'authored', bossEntry: 'gauntlet', spendPlan: 'level' },
    { mode: 'authored', bossEntry: 'fresh', spendPlan: 'level' },
];

export interface BossProfile {
    id: string;
    label: string;
    /** Kelly's max HP multiplier. */
    hpMultiplier: number;
    /** Multiplier on the escorts' stats. */
    escortScale: number;
    /** Whether a fourth enemy joins the boss arena. */
    extraEscort: boolean;
    /** Multiplier on Kelly's physical and magical attack. */
    corruptScale: number;
    /**
     * A simulated second Kelly. The engine cannot inject `abilities` through an
     * encounter member, so a summon/phase is approximated by a second body that
     * starts on the field. Its HP and attack are separate from the main Kelly's.
     */
    clone?: { hpMultiplier: number; attackScale: number };
}

export const BOSS_PROFILES: readonly BossProfile[] = [
    {
        id: 'base',
        label: 'authored Kelly, no escorts',
        hpMultiplier: 1,
        escortScale: 1,
        extraEscort: false,
        corruptScale: 1,
    },
    {
        id: 'bulwark',
        label: 'Kelly 2x HP',
        hpMultiplier: 2,
        escortScale: 1,
        extraEscort: false,
        corruptScale: 1,
    },
    {
        id: 'bulwark_corrupt',
        label: 'Kelly 2x HP + dmg x1.25',
        hpMultiplier: 2,
        escortScale: 1,
        extraEscort: false,
        corruptScale: 1.25,
    },
    {
        id: 'bulwark_corrupt_strong',
        label: 'Kelly 2x HP + dmg x1.5',
        hpMultiplier: 2,
        escortScale: 1,
        extraEscort: false,
        corruptScale: 1.5,
    },
    {
        id: 'court',
        label: 'Kelly 2x HP + shade x1.5',
        hpMultiplier: 2,
        escortScale: 1.5,
        extraEscort: true,
        corruptScale: 1,
    },
    {
        id: 'court_corrupt',
        label: 'Kelly 2x HP + shade x1.5 + dmg x1.25',
        hpMultiplier: 2,
        escortScale: 1.5,
        extraEscort: true,
        corruptScale: 1.25,
    },
    {
        id: 'court_base',
        label: 'Kelly 2x HP + shade + dmg x1.25',
        hpMultiplier: 2,
        escortScale: 1,
        extraEscort: true,
        corruptScale: 1.25,
    },
    {
        id: 'clone',
        label: 'Kelly 2x HP + 0.5x clone',
        hpMultiplier: 2,
        escortScale: 1,
        extraEscort: false,
        corruptScale: 1,
        clone: { hpMultiplier: 0.5, attackScale: 0.75 },
    },
];

export type BattleOutcome = 'win' | 'defeat' | 'stall';
export type RunEndReason = 'boss' | 'defeat' | 'stall' | null;

/** One unit's contribution to a single battle, allies and enemies alike. */
export interface BattleUnitTrace {
    unitId: string;
    entityId: string;
    entityType: string;
    name: string;
    side: Side;
    line: Line;
    slot: number;
    maxHp: number;
    endHp: number;
    hpFraction: number;
    survived: boolean;
    /** Round the unit fell, or `null` when it never went down. */
    defeatedRound: number | null;
    damageDealt: number;
    damageTaken: number;
    /** Healing the unit produced for anybody. */
    healingDone: number;
    /** Healing the unit received, including its own. */
    healingReceived: number;
    actions: number;
    items: number;
    actionCounts: Record<string, number>;
}

export interface BattleTrace {
    battleId: string;
    label: string;
    outcome: BattleOutcome;
    startHpPct: number;
    endHpPct: number;
    potionsUsed: number;
    goldBefore: number;
    goldEarned: number;
    rounds: number;
    damageDealt: number;
    damageTaken: number;
    healingDone: number;
    stopReason: string;
    skillPointsGained: number;
    xpGained: number;
    statFraction: number;
    /** Per-unit read of the battle, for deep analysis and CSV export. */
    units: BattleUnitTrace[];
    /** Compact survivor report, filled for a non-victory that is not a wipe. */
    stallDetail?: string;
}

export interface RunTrace {
    seed: number;
    battles: BattleTrace[];
    battlesCleared: number;
    reachedBoss: boolean;
    bossWon: boolean;
    endReason: RunEndReason;
    goldEarned: number;
    goldSpent: number;
    goldLeft: number;
    potionsUsed: number;
    skillPointsEarned: number;
    lastStatFraction: number;
    finalHpPct: number;
}

export interface RunBattleSummary {
    battleId: string;
    label: string;
    reached: number;
    wins: number;
    winRate: number;
    stalls: number;
    avgStartHpPct: number;
    avgEndHpPct: number;
    avgPotions: number;
    avgRounds: number;
    avgDamageDealt: number;
    avgDamageTaken: number;
    avgHealing: number;
    stops: string;
    stallDetail?: string;
}

export interface RunArmSummary {
    mode: RunMode;
    bossEntry: BossEntry;
    bossProfileId?: string;
    spendPlan: 'cycle' | 'level';
    gainMultiplier: number;
    label: string;
    seeds: number;
    runs: RunTrace[];
    battlesCleared: number;
    reachedBoss: number;
    bossWins: number;
    wipes: number;
    stalls: number;
    avgPotionsUsed: number;
    avgGoldEarned: number;
    avgGoldSpent: number;
    avgGoldLeft: number;
    avgSkillPoints: number;
    avgStatFraction: number;
    /** Stats and HP of the runs that actually reached the boss. */
    avgBossStatFraction: number;
    avgBossEntryHpPct: number;
    avgFinalHpPct: number;
    battles: RunBattleSummary[];
}

export interface BossRun {
    seed: number;
    won: boolean;
    rounds: number;
    stoppedReason: string;
    hpLeftPct: number;
    fallen: number;
    potionsUsed: number;
    damageDealt: number;
    damageTaken: number;
    healingDone: number;
    /** Per-unit read of the boss fight, so Kelly and her escorts can be compared. */
    units: BattleUnitTrace[];
}

export interface BossSummary {
    profile: BossProfile;
    /** Fraction of the authored party stats used for this run. */
    partyScale: number;
    runs: number;
    winRate: number;
    avgRounds: number;
    avgHpLeftPct: number;
    avgFallen: number;
    avgPotions: number;
    avgDamageTaken: number;
    avgDamageDealt: number;
    avgHealing: number;
    wipes: number;
    stalls: number;
    stops: string;
    /** Every individual run, with per-unit detail. */
    traces: BossRun[];
}

export interface CampaignRunOptions {
    seeds?: number;
    maxTurns?: number;
    /** Boss profiles need more actions than a route fight to resolve a 4v4. */
    bossMaxTurns?: number;
    /** Party stat fractions used by the isolated boss profiles. */
    bossPartyScales?: readonly number[];
    /** Overrides {@link RAPHAEL_BOSS_SCALE} for this report (sweeps). */
    raphaelBossScale?: number;
    /** Overrides {@link BOSS_MINION_SCALE} for this report (sweeps). */
    bossMinionScale?: number;
    /** Nicima sits out the Kelly fight only, to price the healer slot. */
    withoutNicima?: boolean;
    /** How well the opponents play. The party always uses the best tuning. */
    difficulty?: Difficulty;
    arms?: readonly RunArm[];
    bossProfiles?: readonly BossProfile[];
    log?: (line: string) => void;
}

export interface CampaignRunReport {
    seeds: number;
    difficulty: Difficulty;
    party: { id: string; line: Line; slot: number; stats: CombatStats }[];
    arms: RunArmSummary[];
    bosses: BossSummary[];
}

interface RunContext {
    characters: Map<string, CharacterData>;
    mobs: Map<string, MobData>;
}

interface PartyBase {
    member: PartySlot;
    character: CharacterData;
    stats: CombatStats;
    /**
     * When set, the member fights at this fraction of its authored stats and
     * ignores the chapter's party scale. Raphael uses it to arrive at 100%.
     */
    absoluteScale?: number;
}

interface BattleSetup {
    scenario: AiTrainingScenario;
    partyStats: Map<string, CombatStats>;
    inventory: Record<string, number>;
}

// ---------------------------------------------------------------------------
// Small numeric helpers
// ---------------------------------------------------------------------------

function scaleStats(base: CombatStats, factor: number): CombatStats {
    if (factor === 1) return base;
    const stats: CombatStats = { ...base };
    for (const field of SCALED_FIELDS) {
        stats[field] = Math.max(1, Math.round(base[field] * factor));
    }
    return stats;
}

function applyBonuses(base: CombatStats, bonuses: Partial<CombatStats>): CombatStats {
    const stats: CombatStats = { ...base };
    for (const field of SCALED_FIELDS) {
        const bonus = bonuses[field];
        if (typeof bonus === 'number' && bonus !== 0) stats[field] += bonus;
    }
    return stats;
}

function mergeInventories(...sources: ReadonlyArray<Readonly<Record<string, number>> | undefined>): Record<string, number> {
    const merged: Record<string, number> = {};
    for (const source of sources) {
        for (const [itemId, quantity] of Object.entries(source ?? {})) {
            if (quantity > 0) merged[itemId] = (merged[itemId] ?? 0) + quantity;
        }
    }
    return merged;
}

function totalOf(stats: CombatStats, fields: readonly (keyof CombatStats)[]): number {
    return fields.reduce((sum, field) => sum + stats[field], 0);
}

function statFraction(stats: CombatStats, base: CombatStats): number {
    const denominator = totalOf(base, STAT_FRACTION_FIELDS);
    return denominator > 0 ? totalOf(stats, STAT_FRACTION_FIELDS) / denominator : 1;
}

function hpFraction(units: readonly CombatUnit[], side: Side): number {
    const party = units.filter((unit) => unit.side === side);
    const maximum = party.reduce((sum, unit) => sum + unit.stats.maxHp, 0);
    const current = party.reduce(
        (sum, unit) => sum + (unit.status === 'alive' ? Math.max(0, unit.currentHp) : 0),
        0,
    );
    return maximum > 0 ? current / maximum : 0;
}

function avg(values: readonly number[]): number {
    return values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

function pct(value: number): string {
    return `${(value * 100).toFixed(0)}%`.padStart(4);
}

// ---------------------------------------------------------------------------
// Progression
// ---------------------------------------------------------------------------

function spendSkillPoints(
    progression: PlayerProgression,
    plan: 'cycle' | 'level',
): { progression: PlayerProgression; spent: number } {
    let current = progression;
    let spent = 0;
    let cursor = 0;

    while (canImproveStat(current)) {
        if (plan === 'level') {
            const result = improveLevel(current);
            if (!result.improved) break;
            current = result.progression;
            spent += 1;
            continue;
        }

        const stat = SPEND_CYCLE[cursor % SPEND_CYCLE.length];
        cursor += 1;
        const result = improveStat(current, stat);
        if (!result.improved) break;
        current = result.progression;
        spent += 1;
    }

    return { progression: current, spent };
}

function scaledStatBonuses(
    bonuses: PlayerProgression['statBonuses'],
    multiplier: number,
): Partial<CombatStats> {
    const overlay = combatStatBonuses(bonuses);
    if (multiplier === 1) return overlay;

    const scaled: Partial<CombatStats> = {};
    for (const [key, value] of Object.entries(overlay)) {
        if (typeof value === 'number' && value > 0) {
            scaled[key as keyof CombatStats] = Math.max(1, Math.round(value * multiplier));
        }
    }
    return scaled;
}

function partyStatsFor(
    mode: RunMode,
    battleIndex: number,
    battleCount: number,
    base: CombatStats,
    progression: PlayerProgression,
    gainMultiplier = 1,
): CombatStats {
    const factor = mode === 'fixed'
        ? 1
        : mode === 'target'
            ? RUN_START_SCALE
                + (RUN_CHAPTER_END_SCALE - RUN_START_SCALE)
                * (battleIndex / Math.max(1, battleCount - 1))
            : RUN_START_SCALE + progression.level * PLAYER_LEVEL_STAT_GROWTH * gainMultiplier;
    const scaled = scaleStats(base, factor);
    return mode === 'authored'
        ? applyBonuses(scaled, scaledStatBonuses(progression.statBonuses, gainMultiplier))
        : scaled;
}

/** Resolves a party member, honouring a member that arrives outside the chapter scale. */
function statsForBase(
    base: PartyBase,
    mode: RunMode,
    battleIndex: number,
    battleCount: number,
    progression: PlayerProgression,
    gainMultiplier = 1,
): CombatStats {
    if (base.absoluteScale !== undefined) {
        return scaleStats(base.stats, base.absoluteScale);
    }
    return partyStatsFor(mode, battleIndex, battleCount, base.stats, progression, gainMultiplier);
}

// ---------------------------------------------------------------------------
// Economy
// ---------------------------------------------------------------------------

function buyPotions(
    gold: number,
    stock: Record<string, number>,
): { gold: number; spent: number } {
    let remaining = gold;
    let spent = 0;

    for (const itemId of SHOP_ORDER) {
        const price = getItemDefinition(itemId)?.price ?? 0;
        if (price <= 0) continue;
        const count = Math.floor(remaining / price);
        if (count <= 0) continue;
        stock[itemId] = (stock[itemId] ?? 0) + count;
        remaining -= count * price;
        spent += count * price;
    }

    return { gold: remaining, spent };
}

// ---------------------------------------------------------------------------
// Potion policy
// ---------------------------------------------------------------------------

function isPotionAvailable(
    stock: Readonly<Record<string, number>>,
    used: Readonly<Record<string, number>>,
    itemId: string,
): boolean {
    return (stock[itemId] ?? 0) - (used[itemId] ?? 0) > 0;
}

function hpRestoreOf(item: ItemDefinition, target: CombatUnit): number {
    let amount = 0;
    for (const effect of item.effects) {
        if (effect.type === 'restore' && effect.resource === 'hp') {
            amount += effect.amountMax ? (effect.amount + effect.amountMax) / 2 : effect.amount;
        } else if (effect.type === 'restore_percent' && effect.resource === 'hp') {
            amount += target.stats.maxHp * (effect.amountPercent / 100);
        }
    }
    return amount;
}

function revivePercentOf(item: ItemDefinition): number | null {
    for (const effect of item.effects) {
        if (effect.type === 'revive') return effect.amountPercent;
    }
    return null;
}

function candidateUnits(
    observation: AiPolicyObservation,
    candidate: AiCandidate,
): CombatUnit[] {
    const byId = new Map(observation.context.state.units.map((unit) => [unit.id, unit]));
    return candidate.targetIds
        .map((id) => byId.get(id))
        .filter((unit): unit is CombatUnit => unit !== undefined);
}

/**
 * The bag policy a player would follow: let a unit with a real healing skill
 * cast it, otherwise spend an item when somebody is in trouble. The shared
 * stock is reserved at decision time so two allies cannot spend the same potion
 * in one battle.
 */
function createRunPolicy(
    stock: Readonly<Record<string, number>>,
    used: Record<string, number>,
): AiHeadlessActionPolicy {
    return {
        selectAction(observation: AiPolicyObservation): CombatActionRequest | null {
            const { context } = observation;
            const actor = context.actor;
            if (actor.side !== 'allies') return utilityAiPolicy.selectAction(observation);
            if (actor.status !== 'alive') return utilityAiPolicy.selectAction(observation);

            const candidates = buildAiCandidates(context);
            const allies = context.state.units.filter(
                (unit) => unit.side === actor.side && unit.status === 'alive',
            );
            const deadAllies = context.state.units.filter(
                (unit) => unit.side === actor.side && unit.status !== 'alive',
            );

            const reserve = (candidate: AiCandidate): CombatActionRequest => {
                const itemId = candidate.itemId;
                if (itemId) used[itemId] = (used[itemId] ?? 0) + 1;
                return requestFromCandidate(candidate);
            };

            // A revive is worth a turn before any ordinary healing.
            if (deadAllies.length > 0) {
                let best: { candidate: AiCandidate; value: number } | null = null;
                for (const candidate of candidates) {
                    if (!candidate.itemId || !isPotionAvailable(stock, used, candidate.itemId)) continue;
                    const item = getItemDefinition(candidate.itemId);
                    if (!item) continue;
                    const percent = revivePercentOf(item);
                    if (percent === null) continue;
                    const targets = candidateUnits(observation, candidate);
                    const value = targets
                        .filter((target) => target.status !== 'alive')
                        .reduce((bestValue, target) => Math.max(bestValue, target.stats.maxHp * (percent / 100)), 0);
                    if (value <= 0) continue;
                    if (!best || value > best.value) best = { candidate, value };
                }
                if (best) return reserve(best.candidate);
            }

            // A unit that can heal should spend its turn healing, not drinking.
            const hasHeal = context.previews.some((preview) => preview.usable && preview.action.heals);
            if (!hasHeal) {
                const injured = allies.filter(
                    (unit) => unit.currentHp / Math.max(1, unit.stats.maxHp) < POTION_THRESHOLD,
                );
                if (injured.length > 0) {
                    let best: { candidate: AiCandidate; score: number } | null = null;
                    for (const candidate of candidates) {
                        if (!candidate.itemId || !isPotionAvailable(stock, used, candidate.itemId)) continue;
                        const item = getItemDefinition(candidate.itemId);
                        if (!item) continue;
                        if (revivePercentOf(item) !== null) continue;
                        const targets = candidateUnits(observation, candidate);
                        let effective = 0;
                        let raw = 0;
                        for (const target of targets) {
                            if (target.side !== actor.side || target.status !== 'alive') continue;
                            const missing = Math.max(0, target.stats.maxHp - target.currentHp);
                            if (missing <= 0) continue;
                            const heal = hpRestoreOf(item, target);
                            if (heal <= 0) continue;
                            raw += heal;
                            effective += Math.min(missing, heal);
                        }
                        if (effective <= 0) continue;
                        // Mild penalty for pouring a mega potion into a scratch.
                        const score = effective - Math.max(0, raw - effective) * 0.25;
                        if (!best || score > best.score) best = { candidate, score };
                    }
                    if (best) return reserve(best.candidate);
                }
            }

            const decision = decideCombatAction(context);
            const request = decision.request;
            if (!request) return null;
            if (request.itemId && !isPotionAvailable(stock, used, request.itemId)) {
                return decideCombatAction({ ...context, inventory: undefined }).request;
            }
            if (request.itemId) used[request.itemId] = (used[request.itemId] ?? 0) + 1;
            return request;
        },
    };
}

function itemUsesFromHistory(
    units: readonly CombatUnit[],
    history: readonly AiTurnHistoryEntry[],
): Record<string, number> {
    const byId = new Map(units.map((unit) => [unit.id, unit]));
    const uses: Record<string, number> = {};

    for (const entry of history) {
        for (const event of entry.events) {
            if (event.type !== 'action_used' || event.kind !== 'inventory') continue;
            const actor = byId.get(event.actorId);
            if (actor?.side !== 'allies') continue;
            uses[event.actionName] = (uses[event.actionName] ?? 0) + 1;
        }
    }

    return uses;
}

function goldFromHistory(history: readonly AiTurnHistoryEntry[]): number {
    let gold = 0;
    for (const entry of history) {
        for (const event of entry.events) {
            if (event.type === 'loot_gained' && event.itemId === 'gold_coin') {
                gold += event.quantity;
            }
        }
    }
    return gold;
}

function unitTotals(
    units: readonly CombatUnit[],
    history: readonly AiTurnHistoryEntry[],
): BattleUnitTrace[] {
    const traces = new Map<string, BattleUnitTrace>();
    for (const unit of units) {
        traces.set(unit.id, {
            unitId: unit.id,
            entityId: unit.entityId,
            entityType: unit.entityType,
            name: unit.name,
            side: unit.side,
            line: unit.line,
            slot: unit.slot,
            maxHp: unit.stats.maxHp,
            endHp: Math.max(0, Math.round(unit.currentHp)),
            hpFraction: Math.max(0, Math.min(1, unit.currentHp / Math.max(1, unit.stats.maxHp))),
            survived: unit.status === 'alive',
            defeatedRound: null,
            damageDealt: 0,
            damageTaken: 0,
            healingDone: 0,
            healingReceived: 0,
            actions: 0,
            items: 0,
            actionCounts: {},
        });
    }

    for (const entry of history) {
        for (const event of entry.events) {
            if (event.type === 'attack_resolved') {
                const { attackerId, targetId, finalDamage } = event.resolution;
                const attacker = traces.get(attackerId);
                if (attacker) attacker.damageDealt += finalDamage;
                const target = traces.get(targetId);
                if (target) target.damageTaken += finalDamage;
            } else if (event.type === 'damage_reflected') {
                const source = traces.get(event.sourceId);
                if (source) source.damageDealt += event.amount;
                const target = traces.get(event.targetId);
                if (target) target.damageTaken += event.amount;
            } else if (event.type === 'healed') {
                const caster = traces.get(entry.actorId);
                if (caster) caster.healingDone += event.resolution.amount;
                const target = traces.get(event.resolution.targetId);
                if (target) target.healingReceived += event.resolution.amount;
            } else if (event.type === 'action_used') {
                const actor = traces.get(event.actorId);
                if (actor) {
                    actor.actions += 1;
                    if (event.kind === 'inventory') actor.items += 1;
                    actor.actionCounts[event.actionName] = (actor.actionCounts[event.actionName] ?? 0) + 1;
                }
            } else if (event.type === 'unit_defeated') {
                const fallen = traces.get(event.unitId);
                if (fallen && fallen.defeatedRound === null) fallen.defeatedRound = entry.round;
            }
        }
    }

    return [...traces.values()];
}

function damageTotals(
    traces: readonly BattleUnitTrace[],
): { dealt: number; taken: number; healing: number } {
    let dealt = 0;
    let taken = 0;
    let healing = 0;

    for (const trace of traces) {
        if (trace.side !== 'allies') continue;
        dealt += trace.damageDealt;
        taken += trace.damageTaken;
        healing += trace.healingReceived;
    }

    return { dealt, taken, healing };
}

/** Total quantity of the tracked items actually spent in a battle. */
function potionUses(uses: Readonly<Record<string, number>>): number {
    let total = 0;
    for (const [itemId, quantity] of Object.entries(uses)) {
        const item = getItemDefinition(itemId);
        if (item && item.effects.some((effect) => (
            (effect.type === 'restore' && effect.resource === 'hp')
            || (effect.type === 'restore_percent' && effect.resource === 'hp')
            || effect.type === 'revive'
        ))) {
            total += quantity;
        }
    }
    return total;
}

// ---------------------------------------------------------------------------
// Scenario building
// ---------------------------------------------------------------------------

function unitSpec(
    key: string,
    entityId: string,
    entityType: 'mob' | 'character',
    side: Side,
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

function partyInventory(
    character: CharacterData,
    stock: Readonly<Record<string, number>>,
): Record<string, number> {
    return mergeInventories(character.inventory, stock);
}

interface EnemyBuild {
    units: AiGeneratedUnitSpec[];
    members: CombatEncounterMember[];
}

/**
 * Fields an encounter scale is allowed to touch: a weaker body has less bulk
 * and hits softer, but keeps the sheet's defences and turn order. Scaling speed
 * in particular reorders the whole fight rather than weakening one body.
 */
const ENCOUNTER_SCALED_FIELDS: readonly (keyof CombatStats)[] = [
    'maxHp',
    'physicalAttack',
    'magicalAttack',
];

function scaleEncounter(stats: CombatStats, scale: number): CombatStats {
    if (scale === 1) return stats;
    const result: CombatStats = { ...stats };
    for (const field of ENCOUNTER_SCALED_FIELDS) {
        result[field] = Math.max(1, Math.round(stats[field] * scale));
    }
    return result;
}

function buildLadderEnemies(
    battle: (typeof CAMPAIGN_LADDER)[number],
    context: RunContext,
    bossMinionScale: number,
): EnemyBuild {
    const units = battle.enemies.map((enemy) => {
        const source = enemy.type === 'character'
            ? context.characters.get(enemy.id)
            : context.mobs.get(enemy.id);
        if (!source) throw new Error(`[campaignRunSim] unknown ${enemy.type} "${enemy.id}"`);
        return unitSpec(
            `enemy_${enemy.id}_${enemy.line}_${enemy.slot}`,
            enemy.id,
            enemy.type,
            'enemies',
            enemy.line,
            enemy.slot,
            scaleEncounter(buildCombatStats(source), enemy.scale ?? 1),
        );
    });

    return {
        units,
        members: units.map((unit, index) => {
            const enemy = battle.enemies[index];
            return {
                entityId: unit.entityId,
                entityType: unit.entityType,
                line: unit.line,
                isPlayerControlled: false,
                ...(enemy?.boss ? { boss: true } : {}),
                ...(enemy?.minionScale !== undefined ? { bossMinionScale } : {}),
            };
        }),
    };
}

/** The boss body and its escorts after a profile has been applied. */
function buildProfileEnemies(
    profile: BossProfile,
    context: RunContext,
    bossMinionScale: number,
): EnemyBuild {
    const battle = CAMPAIGN_LADDER[BOSS_INDEX];
    if (!battle) throw new Error('[campaignRunSim] boss battle is missing');

    const units: AiGeneratedUnitSpec[] = [];
    const members: CombatEncounterMember[] = [];

    for (const enemy of battle.enemies) {
        const source = enemy.type === 'character'
            ? context.characters.get(enemy.id)
            : context.mobs.get(enemy.id);
        if (!source) throw new Error(`[campaignRunSim] unknown ${enemy.type} "${enemy.id}"`);
        const baseStats = scaleEncounter(buildCombatStats(source), enemy.scale ?? 1);
        const isKelly = enemy.id === 'kelly';
        let stats = isKelly
            ? { ...baseStats, maxHp: Math.round(baseStats.maxHp * profile.hpMultiplier) }
            : scaleStats(baseStats, profile.escortScale);
        if (isKelly && profile.corruptScale !== 1) {
            stats = {
                ...stats,
                physicalAttack: Math.round(stats.physicalAttack * profile.corruptScale),
                magicalAttack: Math.round(stats.magicalAttack * profile.corruptScale),
            };
        }

        units.push(unitSpec(
            `enemy_${enemy.id}_${enemy.line}_${enemy.slot}`,
            enemy.id,
            enemy.type,
            'enemies',
            enemy.line,
            enemy.slot,
            stats,
        ));
        members.push({
            entityId: enemy.id,
            entityType: enemy.type,
            line: enemy.line,
            isPlayerControlled: false,
            ...(isKelly ? { hp: stats.maxHp } : {}),
            ...(enemy.boss ? { boss: true } : {}),
            ...(enemy.minionScale !== undefined ? { bossMinionScale } : {}),
        });
    }

    if (profile.extraEscort) {
        const mob = context.mobs.get('shade');
        if (mob) {
            const stats = scaleStats(buildCombatStats(mob), profile.escortScale);
            units.push(unitSpec(
                'enemy_shade_rear_1',
                'shade',
                'mob',
                'enemies',
                'rear',
                1,
                stats,
            ));
            members.push({
                entityId: 'shade',
                entityType: 'mob',
                line: 'rear',
                isPlayerControlled: false,
            });
        }
    }

    if (profile.clone && !profile.extraEscort) {
        const source = context.characters.get('kelly');
        if (source) {
            const kellyScale = battle.enemies.find((enemy) => enemy.id === 'kelly')?.scale ?? 1;
            const baseStats = scaleEncounter(buildCombatStats(source), kellyScale);
            const stats: CombatStats = {
                ...baseStats,
                maxHp: Math.round(baseStats.maxHp * profile.hpMultiplier * profile.clone.hpMultiplier),
                physicalAttack: Math.round(baseStats.physicalAttack * profile.corruptScale * profile.clone.attackScale),
                magicalAttack: Math.round(baseStats.magicalAttack * profile.corruptScale * profile.clone.attackScale),
            };
            units.push(unitSpec(
                'enemy_kelly_rear_1',
                'kelly',
                'character',
                'enemies',
                'rear',
                1,
                stats,
            ));
            members.push({
                entityId: 'kelly',
                entityType: 'character',
                line: 'rear',
                isPlayerControlled: false,
                hp: stats.maxHp,
            });
        }
    }

    return { units, members };
}

function buildBattleSetup(
    battleIndex: number,
    mode: RunMode,
    hpByMember: Readonly<Record<string, number>>,
    stock: Readonly<Record<string, number>>,
    progression: PlayerProgression,
    bases: readonly PartyBase[],
    context: RunContext,
    bossEntry: BossEntry,
    bossProfile: BossProfile | null,
    gainMultiplier: number,
    maxTurns: number,
    battleCount: number,
    bossMinionScale: number,
): BattleSetup {
    const battle = CAMPAIGN_LADDER[battleIndex];
    if (!battle) throw new Error(`[campaignRunSim] unknown battle index ${battleIndex}`);

    const partyStats = new Map<string, CombatStats>();
    const partyUnits: AiGeneratedUnitSpec[] = [];
    const partyMembers: CombatEncounterMember[] = [];

    for (const base of bases) {
        const stats = statsForBase(base, mode, battleIndex, battleCount, progression, gainMultiplier);
        partyStats.set(base.member.id, stats);
        const maxHp = stats.maxHp;
        const currentHp = Math.min(maxHp, Math.max(1, Math.round(hpByMember[base.member.id] ?? maxHp)));
        const inventory = partyInventory(base.character, stock);

        partyUnits.push(unitSpec(
            `party_${base.member.id}`,
            base.member.id,
            'character',
            'allies',
            base.member.line,
            base.member.slot,
            stats,
            base.member.id === 'arthur',
        ));
        partyMembers.push({
            entityId: base.member.id,
            entityType: 'character',
            line: base.member.line,
            isPlayerControlled: false,
            isProtagonist: base.member.id === 'arthur',
            currentHp,
            inventory,
        });
    }

    const enemyBuild = battleIndex === BOSS_INDEX && bossProfile
        ? buildProfileEnemies(bossProfile, context, bossMinionScale)
        : buildLadderEnemies(battle, context, bossMinionScale);

    return {
        partyStats,
        inventory: stock as Record<string, number>,
        scenario: {
            id: `${battle.id}:${mode}:${bossEntry}${bossProfile ? `:${bossProfile.id}` : ''}`,
            seed: battleIndex + 1,
            split: 'test',
            encounter: {
                id: battle.id,
                name: battle.label,
                allies: partyMembers,
                enemies: enemyBuild.members,
            },
            units: [...partyUnits, ...enemyBuild.units],
            formation: 'mixed',
            expectedRounds: 12,
            maxTurns,
        },
    };
}

// ---------------------------------------------------------------------------
// One run
// ---------------------------------------------------------------------------

interface RunSeedInput {
    seed: number;
    mode: RunMode;
    bossEntry: BossEntry;
    bossProfile: BossProfile | null;
    spendPlan: 'cycle' | 'level';
    gainMultiplier: number;
    maxTurns: number;
    bossMaxTurns: number;
    difficulty: Difficulty;
    bases: readonly PartyBase[];
    bossBases: readonly PartyBase[];
    bossMinionScale: number;
    context: RunContext;
    log: (line: string) => void;
}

async function runOneSeed(input: RunSeedInput): Promise<RunTrace> {
    const {
        seed,
        mode,
        bossEntry,
        bossProfile,
        spendPlan,
        gainMultiplier,
        maxTurns,
        bossMaxTurns,
        difficulty,
        bases,
        bossBases,
        bossMinionScale,
        context,
        log,
    } = input;

    let progression = createDefaultProgression();
    let gold = RUN_START_GOLD;
    let goldEarned = 0;
    let goldSpent = 0;
    let potionsUsed = 0;
    const stock: Record<string, number> = { ...RUN_START_STOCK };
    const hpByMember: Record<string, number> = {};
    const battles: BattleTrace[] = [];
    let bossWon = false;
    let lastStatFraction = 0;

    for (let index = 0; index < CAMPAIGN_LADDER.length; index += 1) {
        const battle = CAMPAIGN_LADDER[index];
        const isHub = HUB_BATTLES.has(index);
        const isBoss = index === BOSS_INDEX;
        const isFreshBoss = isBoss && bossEntry === 'fresh';
        const battleBases = isBoss ? bossBases : bases;

        if (isHub) {
            for (const base of battleBases) {
                const stats = statsForBase(base, mode, index, CAMPAIGN_LADDER.length, progression, gainMultiplier);
                hpByMember[base.member.id] = stats.maxHp;
            }
            if (index > 0) {
                const purchase = buyPotions(gold, stock);
                gold = purchase.gold;
                goldSpent += purchase.spent;
            }
        }
        if (isFreshBoss) {
            for (const base of battleBases) {
                const stats = statsForBase(base, mode, index, CAMPAIGN_LADDER.length, progression, gainMultiplier);
                hpByMember[base.member.id] = stats.maxHp;
            }
            const purchase = buyPotions(gold, stock);
            gold = purchase.gold;
            goldSpent += purchase.spent;
        }

        const setup = buildBattleSetup(
            index,
            mode,
            hpByMember,
            stock,
            progression,
            battleBases,
            context,
            bossEntry,
            bossProfile,
            gainMultiplier,
            isBoss ? bossMaxTurns : maxTurns,
            CAMPAIGN_LADDER.length,
            bossMinionScale,
        );
        const statsFraction = avg(
            battleBases.map((base) => {
                const stats = setup.partyStats.get(base.member.id) ?? base.stats;
                return statFraction(stats, base.stats);
            }),
        );
        lastStatFraction = statsFraction;

        const startHpPct = avg(battleBases.map((base) => {
            const stats = setup.partyStats.get(base.member.id) ?? base.stats;
            const hp = Math.min(stats.maxHp, Math.max(1, Math.round(hpByMember[base.member.id] ?? stats.maxHp)));
            return hp / Math.max(1, stats.maxHp);
        }));

        const used: Record<string, number> = {};
        const policy = createRunPolicy(stock, used);
        const result = await runHeadlessCombat({
            scenario: setup.scenario,
            policy,
            protagonistId: 'party_arthur',
            seed: seed * 1000 + index,
            difficulty,
        });
        resetHeadlessSessions();

        const outcome: BattleOutcome = result.state.outcome === 'victory'
            ? 'win'
            : result.state.outcome === 'defeat'
                ? 'defeat'
                : 'stall';
        const won = outcome === 'win';
        const uses = itemUsesFromHistory(result.state.units, result.history);
        const battlePotions = potionUses(uses);
        potionsUsed += battlePotions;
        const earned = goldFromHistory(result.history);
        goldEarned += earned;
        gold += earned;
        const unitTraces = unitTotals(result.state.units, result.history);
        const totals = damageTotals(unitTraces);
        const endHpPct = hpFraction(result.state.units, 'allies');
        const detail = outcome === 'win' ? undefined : stallDetail(result.state.units, result.history);

        let skillPointsGained = 0;
        let xpGained = 0;
        if (won) {
            xpGained = defeatedEnemyExperience(result.state);
            const gain = gainExperience(progression, xpGained);
            progression = gain.progression;
            skillPointsGained = gain.skillPointsGained;
            if (skillPointsGained > 0) {
                const spent = spendSkillPoints(progression, spendPlan);
                progression = spent.progression;
            }
        }

        // What the party carries into the next fight. A defeated member gets back
        // up at a quarter of its maximum, unless a hub heals the party first.
        for (const unit of result.state.units) {
            if (unit.side !== 'allies') continue;
            const maxHp = unit.stats.maxHp;
            hpByMember[unit.entityId] = unit.status === 'alive'
                ? Math.max(1, Math.min(maxHp, Math.round(unit.currentHp)))
                : Math.max(1, Math.round(maxHp * 0.25));
        }

        battles.push({
            battleId: battle.id,
            label: battle.label,
            outcome,
            startHpPct,
            endHpPct,
            potionsUsed: battlePotions,
            goldBefore: gold - earned,
            goldEarned: earned,
            rounds: result.state.round,
            damageDealt: totals.dealt,
            damageTaken: totals.taken,
            healingDone: totals.healing,
            stopReason: result.stoppedReason,
            skillPointsGained,
            xpGained,
            statFraction: statsFraction,
            units: unitTraces,
            ...(detail ? { stallDetail: detail } : {}),
        });

        log(
            `  seed ${seed} ${mode}/${bossEntry}${gainMultiplier !== 1 ? ` g${gainMultiplier}` : ''} ${battle.label.padEnd(20)}`
            + ` ${outcome === 'win' ? 'win  ' : outcome === 'defeat' ? 'WIPE ' : 'STALL'}`
            + ` hp ${pct(startHpPct)}â†’${pct(endHpPct)}`
            + ` pots ${battlePotions} gold ${gold} sp ${progression.skillPoints}`
            + ` stats ${pct(statsFraction)}`
            + (detail ? ` | ${detail}` : ''),
        );

        if (!won) {
            return {
                seed,
                battles,
                battlesCleared: battles.filter((entry) => entry.outcome === 'win').length,
                reachedBoss: battles.some((entry) => entry.battleId === 'kelly'),
                bossWon,
                endReason: outcome === 'defeat' ? 'defeat' : 'stall',
                goldEarned,
                goldSpent,
                goldLeft: gold,
                potionsUsed,
                skillPointsEarned: progression.skillPoints
                    + battles.reduce((sum, entry) => sum + entry.skillPointsGained, 0),
                lastStatFraction,
                finalHpPct: endHpPct,
            };
        }
        if (index === BOSS_INDEX) bossWon = true;
    }

    const last = battles[battles.length - 1];
    return {
        seed,
        battles,
        battlesCleared: battles.filter((battle) => battle.outcome === 'win').length,
        reachedBoss: battles.some((battle) => battle.battleId === 'kelly'),
        bossWon,
        endReason: bossWon ? 'boss' : null,
        goldEarned,
        goldSpent,
        goldLeft: gold,
        potionsUsed,
        skillPointsEarned: progression.skillPoints + battles.reduce((sum, battle) => sum + battle.skillPointsGained, 0),
        lastStatFraction,
        finalHpPct: last?.endHpPct ?? 0,
    };
}

/** A compact read of what was still standing when a fight ran out of turns. */
function stallDetail(
    units: readonly CombatUnit[],
    history: readonly AiTurnHistoryEntry[],
): string {
    const byId = new Map(units.map((unit) => [unit.id, unit]));
    const survivors = units
        .filter((unit) => unit.side === 'enemies' && unit.status === 'alive')
        .map((unit) => {
            const effects = unit.effects.length > 0 ? ` [${unit.effects.length}fx]` : '';
            const untargetable = unit.effects.some((effect) => effect.untargetable) ? ' untargetable' : '';
            return `${unit.entityId} ${Math.round(unit.currentHp)}/${unit.stats.maxHp}${effects}${untargetable}`;
        });
    const recent = history.slice(-8).map((entry) => {
        const actor = byId.get(entry.actorId);
        const targets = entry.targetIds
            .map((id) => byId.get(id)?.entityId ?? id)
            .join(',');
        const actionId = entry.action?.id ?? entry.request?.actionId ?? '?';
        return `${entry.actorSide}:${actor?.entityId ?? entry.actorId} ${actionId}${targets ? `>${targets}` : ''}`;
    });
    const standing = survivors.length > 0 ? `survivors: ${survivors.join(', ')}` : 'no enemy survivors';
    return recent.length > 0 ? `${standing}; last: ${recent.join(' | ')}` : standing;
}

// ---------------------------------------------------------------------------
// Boss-only comparison
// ---------------------------------------------------------------------------

function buildBossScenario(
    profile: BossProfile,
    bases: readonly PartyBase[],
    context: RunContext,
    maxTurns: number,
    stock: Readonly<Record<string, number>>,
    seed: number,
    partyScale: number,
    bossMinionScale: number,
): AiTrainingScenario {
    const partyUnits: AiGeneratedUnitSpec[] = [];
    const partyMembers: CombatEncounterMember[] = [];

    for (const base of bases) {
        const stats = base.absoluteScale !== undefined
            ? scaleStats(base.stats, base.absoluteScale)
            : scaleStats(base.stats, partyScale);
        partyUnits.push(unitSpec(
            `party_${base.member.id}`,
            base.member.id,
            'character',
            'allies',
            base.member.line,
            base.member.slot,
            stats,
            base.member.id === 'arthur',
        ));
        partyMembers.push({
            entityId: base.member.id,
            entityType: 'character',
            line: base.member.line,
            isPlayerControlled: false,
            isProtagonist: base.member.id === 'arthur',
            currentHp: stats.maxHp,
            inventory: partyInventory(base.character, stock),
        });
    }

    const enemyBuild = buildProfileEnemies(profile, context, bossMinionScale);

    return {
        id: `boss:${profile.id}`,
        seed,
        split: 'test',
        encounter: {
            id: `boss_${profile.id}`,
            name: 'Kelly â€” boss profile',
            allies: partyMembers,
            enemies: enemyBuild.members,
        },
        units: [...partyUnits, ...enemyBuild.units],
        formation: 'mixed',
        expectedRounds: 14,
        maxTurns,
    };
}

async function runBossProfile(
    profile: BossProfile,
    bases: readonly PartyBase[],
    context: RunContext,
    seeds: number,
    maxTurns: number,
    difficulty: Difficulty,
    partyScale: number,
    bossMinionScale: number,
): Promise<BossSummary> {
    const runs: BossRun[] = [];

    for (let seed = 1; seed <= seeds; seed += 1) {
        const stock: Record<string, number> = { ...BOSS_KIT };
        const used: Record<string, number> = {};
        const policy = createRunPolicy(stock, used);
        const result = await runHeadlessCombat({
            scenario: buildBossScenario(profile, bases, context, maxTurns, stock, seed, partyScale, bossMinionScale),
            policy,
            protagonistId: 'party_arthur',
            seed: seed * 5000 + 1,
            difficulty,
        });
        resetHeadlessSessions();

        const unitTraces = unitTotals(result.state.units, result.history);
        const totals = damageTotals(unitTraces);
        const uses = itemUsesFromHistory(result.state.units, result.history);
        const units = result.state.units;
        runs.push({
            seed,
            won: result.state.outcome === 'victory',
            rounds: result.state.round,
            stoppedReason: result.stoppedReason,
            hpLeftPct: hpFraction(units, 'allies'),
            fallen: units.filter((unit) => unit.side === 'allies' && unit.status !== 'alive').length,
            potionsUsed: potionUses(uses),
            damageDealt: totals.dealt,
            damageTaken: totals.taken,
            healingDone: totals.healing,
            units: unitTraces,
        });
    }

    const stops: Record<string, number> = {};
    for (const run of runs) stops[run.stoppedReason] = (stops[run.stoppedReason] ?? 0) + 1;

    return {
        profile,
        partyScale,
        runs: runs.length,
        winRate: runs.filter((run) => run.won).length / Math.max(1, runs.length),
        avgRounds: avg(runs.map((run) => run.rounds)),
        avgHpLeftPct: avg(runs.map((run) => run.hpLeftPct)),
        avgFallen: avg(runs.map((run) => run.fallen)),
        avgPotions: avg(runs.map((run) => run.potionsUsed)),
        avgDamageTaken: avg(runs.map((run) => run.damageTaken)),
        avgDamageDealt: avg(runs.map((run) => run.damageDealt)),
        avgHealing: avg(runs.map((run) => run.healingDone)),
        wipes: runs.filter((run) => run.stoppedReason === 'combat_ended' && !run.won).length,
        stalls: runs.filter((run) => run.stoppedReason !== 'combat_ended').length,
        stops: Object.entries(stops).map(([reason, count]) => `${reason} ${count}`).join(', '),
        traces: runs,
    };
}

// ---------------------------------------------------------------------------
// Summaries
// ---------------------------------------------------------------------------

function summariseArm(
    arm: RunArm,
    runs: readonly RunTrace[],
    seeds: number,
): RunArmSummary {
    const battles: RunBattleSummary[] = [];

    for (const battle of CAMPAIGN_LADDER) {
        const traces = runs
            .map((run) => run.battles.find((entry) => entry.battleId === battle.id))
            .filter((entry): entry is BattleTrace => entry !== undefined);
        if (traces.length === 0) {
            battles.push({
                battleId: battle.id,
                label: battle.label,
                reached: 0,
                wins: 0,
                winRate: 0,
                stalls: 0,
                avgStartHpPct: 0,
                avgEndHpPct: 0,
                avgPotions: 0,
                avgRounds: 0,
                avgDamageDealt: 0,
                avgDamageTaken: 0,
                avgHealing: 0,
                stops: 'not reached',
            });
            continue;
        }

        const stops: Record<string, number> = {};
        for (const trace of traces) stops[trace.stopReason] = (stops[trace.stopReason] ?? 0) + 1;
        const wins = traces.filter((trace) => trace.outcome === 'win').length;
        const stalls = traces.filter((trace) => trace.outcome === 'stall').length;
        const firstStallDetail = traces.find((trace) => trace.stallDetail)?.stallDetail;

        battles.push({
            battleId: battle.id,
            label: battle.label,
            reached: traces.length,
            wins,
            winRate: wins / traces.length,
            stalls,
            avgStartHpPct: avg(traces.map((trace) => trace.startHpPct)),
            avgEndHpPct: avg(traces.map((trace) => trace.endHpPct)),
            avgPotions: avg(traces.map((trace) => trace.potionsUsed)),
            avgRounds: avg(traces.map((trace) => trace.rounds)),
            avgDamageDealt: avg(traces.map((trace) => trace.damageDealt)),
            avgDamageTaken: avg(traces.map((trace) => trace.damageTaken)),
            avgHealing: avg(traces.map((trace) => trace.healingDone)),
            stops: Object.entries(stops).map(([reason, count]) => `${reason} ${count}`).join(', '),
            ...(firstStallDetail ? { stallDetail: firstStallDetail } : {}),
        });
    }

    const bossRuns = runs.filter((run) => run.reachedBoss);
    const bossBattles = bossRuns
        .map((run) => run.battles.find((entry) => entry.battleId === CAMPAIGN_LADDER[BOSS_INDEX]?.id))
        .filter((entry): entry is BattleTrace => entry !== undefined);

    const label = `${arm.mode}/${arm.bossEntry}`;
    return {
        mode: arm.mode,
        bossEntry: arm.bossEntry,
        ...(arm.bossProfileId ? { bossProfileId: arm.bossProfileId } : {}),
        spendPlan: arm.spendPlan ?? 'cycle',
        gainMultiplier: arm.gainMultiplier ?? 1,
        label,
        seeds,
        runs: [...runs],
        battlesCleared: avg(runs.map((run) => run.battlesCleared)),
        reachedBoss: runs.filter((run) => run.reachedBoss).length,
        bossWins: runs.filter((run) => run.bossWon).length,
        wipes: runs.filter((run) => run.endReason === 'defeat').length,
        stalls: runs.filter((run) => run.endReason === 'stall').length,
        avgPotionsUsed: avg(runs.map((run) => run.potionsUsed)),
        avgGoldEarned: avg(runs.map((run) => run.goldEarned)),
        avgGoldSpent: avg(runs.map((run) => run.goldSpent)),
        avgGoldLeft: avg(runs.map((run) => run.goldLeft)),
        avgSkillPoints: avg(runs.map((run) => run.skillPointsEarned)),
        avgStatFraction: avg(runs.map((run) => run.lastStatFraction)),
        avgBossStatFraction: avg(bossBattles.map((battle) => battle.statFraction)),
        avgBossEntryHpPct: avg(bossBattles.map((battle) => battle.startHpPct)),
        avgFinalHpPct: avg(runs.map((run) => run.finalHpPct)),
        battles,
    };
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

export async function runCampaignRunReport(
    options: CampaignRunOptions = {},
): Promise<CampaignRunReport> {
    const seeds = Math.max(1, Math.round(options.seeds ?? 6));
    const maxTurns = Math.max(10, Math.round(options.maxTurns ?? 300));
    const bossMaxTurns = Math.max(maxTurns, Math.round(options.bossMaxTurns ?? 480));
    const arms = options.arms ?? DEFAULT_RUN_ARMS;
    const bossProfiles = options.bossProfiles ?? BOSS_PROFILES;
    const bossPartyScales = options.bossPartyScales ?? [RUN_CHAPTER_END_SCALE, 1];
    const raphaelBossScale = options.raphaelBossScale ?? RAPHAEL_BOSS_SCALE;
    const bossMinionScale = options.bossMinionScale ?? BOSS_MINION_SCALE;
    const withoutNicima = options.withoutNicima ?? false;
    const difficulty = options.difficulty ?? 'hard';
    const log = options.log ?? (() => undefined);

    const characters = await getAllCharactersData();
    const mobs = await getAllMobsData();
    const context: RunContext = {
        characters: new Map(characters.map((character) => [character.id, character])),
        mobs: new Map(mobs.map((mob) => [mob.id, mob])),
    };

    const makeBases = (party: readonly PartySlot[], raphaelScale: number): PartyBase[] => party.map((member) => {
        const character = context.characters.get(member.id);
        if (!character) throw new Error(`[campaignRunSim] unknown character "${member.id}"`);
        return {
            member,
            character,
            stats: buildCombatStats(character),
            ...(member.id === 'raphael' ? { absoluteScale: raphaelScale } : {}),
        };
    });
    const campaignParty = CAMPAIGN_PARTY;
    const storyParty = withoutNicima
        ? KELLY_STORY_PARTY.filter((member) => member.id !== 'nicima')
        : KELLY_STORY_PARTY;
    const bases = makeBases(campaignParty, raphaelBossScale);
    const bossBases = makeBases(storyParty, raphaelBossScale);

    const summaries: RunArmSummary[] = [];
    for (const arm of arms) {
        const runBossProfile = arm.bossProfileId
            ? BOSS_PROFILES.find((profile) => profile.id === arm.bossProfileId) ?? null
            : null;
        if (arm.bossProfileId && !runBossProfile) {
            throw new Error(`[campaignRunSim] unknown boss profile "${arm.bossProfileId}"`);
        }
        log(`campaign run ${arm.mode}/${arm.bossEntry}${arm.bossProfileId ? `, boss ${arm.bossProfileId}` : ''}`);
        const runs: RunTrace[] = [];
        for (let seed = 1; seed <= seeds; seed += 1) {
            runs.push(await runOneSeed({
                seed,
                mode: arm.mode,
                bossEntry: arm.bossEntry,
                bossProfile: runBossProfile,
                spendPlan: arm.spendPlan ?? 'cycle',
                gainMultiplier: arm.gainMultiplier ?? 1,
                maxTurns,
                bossMaxTurns,
                difficulty,
                bases,
                bossBases,
                bossMinionScale,
                context,
                log,
            }));
        }
        summaries.push(summariseArm(arm, runs, seeds));
    }

    const bosses: BossSummary[] = [];
    if (bossProfiles.length > 0) {
        log('boss profiles');
        for (const profile of bossProfiles) {
            for (const partyScale of bossPartyScales) {
                bosses.push(await runBossProfile(
                    profile,
                    bossBases,
                    context,
                    seeds,
                    bossMaxTurns,
                    difficulty,
                    partyScale,
                    bossMinionScale,
                ));
            }
        }
    }

    return {
        seeds,
        difficulty,
        party: bases.map((base) => ({
            id: base.member.id,
            line: base.member.line,
            slot: base.member.slot,
            stats: base.stats,
        })),
        arms: summaries,
        bosses,
    };
}

function armTitle(arm: RunArmSummary): string {
    const mode = arm.mode === 'fixed'
        ? 'FIXED â€” endgame authored stats (100%)'
        : arm.mode === 'target'
            ? `TARGET â€” ${Math.round(RUN_START_SCALE * 100)}% â†’ ${Math.round(RUN_CHAPTER_END_SCALE * 100)}% chapter ramp`
            : `AUTHORED â€” ${Math.round(RUN_START_SCALE * 100)}% + XP levels`;
    const boss = arm.bossProfileId ? ` | boss: ${arm.bossProfileId}` : '';
    const plan = arm.spendPlan === 'level' ? ' | levels' : ' | single-stat';
    const gains = arm.gainMultiplier !== 1 ? ` | gains x${arm.gainMultiplier}` : '';
    return `${mode} | boss entry: ${arm.bossEntry}${boss}${plan}${gains}`;
}

export function formatCampaignRunReport(report: CampaignRunReport): string[] {
    const lines: string[] = [];
    lines.push('');
    lines.push('=======================================================================');
    lines.push(' CAMPAIGN RUN SIM â€” one chapter, hubs, potions and a boss');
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
    lines.push(
        `  seeds: ${report.seeds} | difficulty: ${report.difficulty} | start bag: ${Object.entries(RUN_START_STOCK)
            .map(([item, count]) => `${item} x${count}`).join(', ')} | start gold: ${RUN_START_GOLD}`,
    );
    lines.push('  hubs before battles 1, 4 and 7; the gauntlet reaches Kelly with whatever HP is left.');
    lines.push('');

    for (const arm of report.arms) {
        lines.push('-----------------------------------------------------------------------');
        lines.push(` ${armTitle(arm)}`);
        lines.push('-----------------------------------------------------------------------');
        lines.push(
            `  reached boss ${arm.reachedBoss}/${arm.seeds} | boss wins ${arm.bossWins}/${arm.seeds}`
            + ` | wipes ${arm.wipes} | stalls ${arm.stalls}`
            + ` | cleared ${arm.battlesCleared.toFixed(1)}/10`
            + ` | potions ${arm.avgPotionsUsed.toFixed(1)}`
            + ` | gold earned/spent/left ${arm.avgGoldEarned.toFixed(0)}/${arm.avgGoldSpent.toFixed(0)}/${arm.avgGoldLeft.toFixed(0)}`
            + ` | SKP ${arm.avgSkillPoints.toFixed(1)} | stats ${pct(arm.avgStatFraction)}`
            + ` | boss-entry stats ${arm.reachedBoss > 0 ? pct(arm.avgBossStatFraction) : 'n/a '}`
            + ` / hp ${arm.reachedBoss > 0 ? pct(arm.avgBossEntryHpPct) : 'n/a '}`
            + ` | final hp ${pct(arm.avgFinalHpPct)}`,
        );
        lines.push('  battle                 reach  win stall  startHp  endHp   pots  rounds   taken  healed  stops');
        for (const battle of arm.battles) {
            if (battle.reached === 0) {
                lines.push(`  ${battle.label.padEnd(20)} ${'0/'.concat(String(arm.seeds)).padStart(6)}  not reached`);
                continue;
            }
            lines.push(
                `  ${battle.label.padEnd(20)}`
                + ` ${`${battle.reached}/${arm.seeds}`.padStart(6)}`
                + ` ${pct(battle.winRate)}`
                + ` ${String(battle.stalls).padStart(5)}`
                + ` ${pct(battle.avgStartHpPct)}`
                + ` ${pct(battle.avgEndHpPct)}`
                + ` ${battle.avgPotions.toFixed(1).padStart(6)}`
                + ` ${battle.avgRounds.toFixed(1).padStart(6)}`
                + ` ${battle.avgDamageTaken.toFixed(0).padStart(7)}`
                + ` ${battle.avgHealing.toFixed(0).padStart(7)}`
                + `  ${battle.stops}`,
            );
            if (battle.stallDetail) lines.push(`    â†³ ${battle.stallDetail}`);
        }
        lines.push('');
    }

    if (report.bosses.length > 0) {
        lines.push('-----------------------------------------------------------------------');
        lines.push(' BOSS PROFILES â€” party at the chapter end and at 100%, full HP, boss kit');
        lines.push('-----------------------------------------------------------------------');
        lines.push(
            `  kit: ${Object.entries(BOSS_KIT).map(([item, count]) => `${item} x${count}`).join(', ')}`
            + ` | ${report.seeds} seeds | hard AI`,
        );
        lines.push('  party  profile                                      win  rounds  hpLeft  fallen   pots   dealt   taken  healed  stops');
        for (const boss of report.bosses) {
            lines.push(
                `  ${pct(boss.partyScale)}  ${boss.profile.label.padEnd(43)}`
                + ` ${pct(boss.winRate)}`
                + ` ${boss.avgRounds.toFixed(1).padStart(6)}`
                + ` ${pct(boss.avgHpLeftPct)}`
                + ` ${boss.avgFallen.toFixed(1).padStart(6)}`
                + ` ${boss.avgPotions.toFixed(1).padStart(6)}`
                + ` ${boss.avgDamageDealt.toFixed(0).padStart(7)}`
                + ` ${boss.avgDamageTaken.toFixed(0).padStart(7)}`
                + ` ${boss.avgHealing.toFixed(0).padStart(7)}`
                + `  ${boss.stops}`,
            );
        }
        lines.push('');
    }

    lines.push('Notes: HP only carries between fights (mana/stamina are rebuilt per combat');
    lines.push('by the encounter API). A member defeated in a won fight gets back up at 25% max HP;');
    lines.push('a defeat ends the run as a wipe, and a max_turns/stalemate ends it as a stall (not a death).');
    lines.push('Stat fraction is the party sum over the authored sum.');
    lines.push('');
    return lines;
}
