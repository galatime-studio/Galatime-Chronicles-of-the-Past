/**
 * Survival Mode rules.
 *
 * The screen owns the presentation and the combat engine owns the fight; this
 * module is the small, testable seam between them: what a wave contains, what
 * carries over after a victory, what a camp heal costs, and what a defeat does
 * to the run.
 */

import type { AllyControl } from '../../../constants/AllyControlConstants';
import type { Difficulty } from '../../../constants/DifficultyConstants';
import {
    SURVIVAL_ARTHUR_STAT_MAX,
    SURVIVAL_ARTHUR_STAT_MIN,
    SURVIVAL_ARTHUR_UID,
    SURVIVAL_ARTHUR_STAT_MULTIPLIER,
    SURVIVAL_BOSS_REWARD_BASE,
    SURVIVAL_BOSS_REWARD_PER_ROUND,
    SURVIVAL_CHARACTER_ID,
    SURVIVAL_REST_RECOVERY_LOW_MAX,
    SURVIVAL_REST_RECOVERY_MID_MAX,
    SURVIVAL_REST_RECOVERY_THRESHOLD_LOW,
    SURVIVAL_REST_RECOVERY_THRESHOLD_MID,
    SURVIVAL_MINI_BOSS_REWARD_BASE,
    SURVIVAL_MINI_BOSS_REWARD_PER_ROUND,
    SURVIVAL_DIFFICULTY_TUNING,
    SURVIVAL_ENEMY_INCOME,
    SURVIVAL_ENEMY_STAT_MULTIPLIER,
    SURVIVAL_MINI_BOSS_STAT_SCALE,
    SURVIVAL_RECRUIT_AMMO_COUNT,
    SURVIVAL_RECRUIT_UPGRADE_RATE,
    SURVIVAL_SELL_UPGRADE_BONUS,
    SURVIVAL_ROUND_INCOME,
    SURVIVAL_RARITY_ORDER,
    SURVIVAL_TEAM_LINE_SIZE,
    createDefaultSurvivalRun,
    isItemRarity,
    survivalBossesDefeatedByRound,
    survivalRecruitUpgradeCost,
    survivalRestCost,
    survivalRoundRecovery,
    survivalWaveDangerTarget,
} from '../../../constants/SurvivalConstants';
import { MAX_UNITS_PER_LINE } from '../../../constants/CombatConstants';
import { createDefaultProgression } from '../../../constants/ProgressionConstants';
import { resetProtagonistProgress } from '../../../constants/ProtagonistConstants';
import { protagonistLoadoutSkillIds } from '../../../services/protagonistService';
import type { SaveData } from '../../../services/saveService';
import { progressionStatOverlay } from '../../../services/progressionService';
import { threatScore } from '../../../services/combat/threatScore';
import { loadSurvivalMarket } from '../../../services/survival/marketService';
import { loadSurvivalWaves } from '../../../services/survival/waveService';
import {
    combineArenaModifiers,
    getSurvivalArena,
    getSurvivalArenaCaveat,
} from '../../../services/survival/arenaService';
import { createSeededCombatRandom } from '../../../services/combat/ai/training/seededRandom';
import { addItem, removeItem } from '../../../services/inventory/entityInventoryService';
import { loadItemCatalogue } from '../../../services/inventory/itemService';
import { itemIsAmmo } from '../../../services/inventory/ammoService';
import { resolveWeaponReference } from '../../../services/weaponCatalogService';
import { applyAllyControl } from '../../../utils/allyControlUtils';
import { createRandomSeed } from '../../../utils/seedUtils';
import { arenaRarityWeights, applyArenaStatModifiers } from './arenaModel';
import type { BaseStats, CharacterData, EntitiesData, MobData } from '../../../types/EntityDataType';
import type { EntityInventoryState, ItemDefinition, ItemRarity } from '../../../types/InventoryType';
import type { ProtagonistData } from '../../../types/ProtagonistType';
import type {
    SurvivalArenaCaveat,
    SurvivalArenaCombatModifiers,
    SurvivalArenaConfig,
    SurvivalArenaEconomyModifiers,
    SurvivalArenasConfig,
    SurvivalArenaStatModifiers,
    SurvivalBossEntry,
    SurvivalBossPhaseEntry,
    SurvivalBossWhen,
    SurvivalEntityType,
    SurvivalLine,
    SurvivalMarketConfig,
    SurvivalMarketPack,
    SurvivalMiniBossEntry,
    SurvivalPackContent,
    SurvivalRosterEntry,
    SurvivalRun,
    SurvivalWaveMobEntry,
    SurvivalWavesConfig,
} from '../../../types/SurvivalType';
import type { BossMechanicPhase } from '../../../types/BossMechanicType';
import type {
    CombatEncounter,
    CombatEncounterMember,
    CombatEvent,
    CombatState,
    CombatStats,
    CombatUnit,
} from '../../../types/CombatType';

/** One randomly composed wave. */
export interface SurvivalWaveOptions {
    round: number;
    run: SurvivalRun;
    /** The mob catalogue (`src/data/entities/mobs`); every entry may be drawn. */
    mobs: readonly MobData[];
    /** The encounter name shown in the arena. */
    name: string;
    /** Bought stat increases applied to Arthur on top of his authored stats. */
    characterStats?: Partial<CombatStats>;
    /** Chosen elements and loadout sent to combat for Arthur. */
    protagonist?: ProtagonistData;
    /** Coin-upgrade overlays for recruitable allies, keyed by roster uid. */
    recruitStats?: Readonly<Record<string, Partial<CombatStats>>>;
    /** Per-match inventories for recruits, keyed by `entityType:entityId`. */
    recruitInventories?: Readonly<Record<string, EntityInventoryState>>;
    /** Characters that may headline a boss round. */
    characters?: readonly CharacterData[];
    /** Who commands the team; defaults to the most hands-on option. */
    allyControl?: AllyControl;
    /** Difficulty shaping stats and enemy count; defaults to normal. */
    difficulty?: Difficulty;
    /** Total bought stat upgrades, used by boss minion conditions; defaults to 0. */
    teamProgress?: number;
    /** Optional parsed wave catalogue override (tests); defaults to `waves.yaml`. */
    waves?: SurvivalWavesConfig;
    /** Arena shaping this round; defaults to the base arena. */
    arena?: SurvivalArenaConfig | null;
    /** Caveat rolled with the arena; defaults to none. */
    caveat?: SurvivalArenaCaveat | null;
    /** Injectable randomness, so tests can pin a composition. */
    random?: () => number;
}

/** The four hours a Survival run walks through, one per round. */
const SURVIVAL_ROUND_HOURS = [6, 12, 18, 0] as const;

/**
 * The hour a Survival round fights at.
 *
 * Rounds cycle dawn â†’ day â†’ dusk â†’ night, so the arena's sky changes every wave
 * and the solar/lunar rules matter differently from round to round.
 */
export function survivalRoundHour(round: number): number {
    return SURVIVAL_ROUND_HOURS[(Math.max(1, Math.round(round)) - 1) % SURVIVAL_ROUND_HOURS.length];
}

/** What kind of wave a round fields. */
export type SurvivalRoundKind = 'normal' | 'miniBoss' | 'boss';

/**
 * The kind of wave a round fields.
 *
 * Every third round from 4 is a mini boss (4, 7, 10, ...). A full boss round
 * takes precedence every ninth round from 10 (10, 19, 28, 37, ...).
 */
export function survivalRoundKind(round: number, waves?: SurvivalWavesConfig): SurvivalRoundKind {
    const safeRound = Math.max(1, Math.round(round));
    const schedule = (waves ?? loadSurvivalWaves()).schedule;

    if (
        safeRound >= schedule.bossFirstRound
        && (safeRound - schedule.bossFirstRound) % schedule.bossInterval === 0
    ) {
        return 'boss';
    }

    if (
        safeRound >= schedule.miniBossFirstRound
        && (safeRound - schedule.miniBossFirstRound) % schedule.miniBossInterval === 0
    ) {
        return 'miniBoss';
    }

    return 'normal';
}

/** Coins awarded for clearing a round, on top of the loot it drops. */
export function survivalRoundReward(round: number): number {
    const safeRound = Math.max(1, Math.round(round));
    const kind = survivalRoundKind(safeRound);

    if (kind === 'boss') {
        return SURVIVAL_BOSS_REWARD_BASE + safeRound * SURVIVAL_BOSS_REWARD_PER_ROUND;
    }

    if (kind === 'miniBoss') {
        return SURVIVAL_MINI_BOSS_REWARD_BASE + safeRound * SURVIVAL_MINI_BOSS_REWARD_PER_ROUND;
    }

    return 0;
}

/**
 * Adds a bought health increase to the carried run.
 *
 * The new maximum has to live on the run, not only on the next combat unit:
 * the camp bar and Sleep in Inn read `run.maxHp` between rounds. The current
 * health rises by the same amount so the purchase is felt immediately; an
 * untouched run (`hp === null`) stays at full health.
 */
export function raiseSurvivalMaxHp(run: SurvivalRun, amount: number, fallbackMaxHp: number): SurvivalRun {
    const gain = Math.max(0, Math.round(amount));
    if (gain <= 0) return run;

    const maxHp = Math.max(1, run.maxHp > 0 ? run.maxHp : fallbackMaxHp) + gain;
    return {
        ...run,
        maxHp,
        hp: run.hp === null ? null : Math.min(maxHp, run.hp + gain),
    };
}

/** Health shown in the camp; `0` means the run has not recorded it yet. */
export function survivalMaxHp(run: SurvivalRun, fallback: number): number {
    return run.maxHp > 0 ? run.maxHp : fallback;
}

/** Health the next wave starts with. `null` means untouched full health. */
export function survivalCurrentHp(run: SurvivalRun, maxHp: number): number {
    return run.hp === null ? maxHp : Math.max(0, Math.min(maxHp, Math.round(run.hp)));
}

/** Maximum health of each recruit, keyed by roster uid. */
export type SurvivalMemberMaxHp = Readonly<Record<string, number>>;

/** One team member's health as shown in the inn. */
export interface SurvivalTeamMemberHealth {
    uid: string;
    currentHp: number;
    maxHp: number;
}

/**
 * Whether an owned recruit is fallen.
 *
 * A fallen recruit is stored with zero health in `memberHp`, is kept out of
 * `team`, and can only return through a paid rest. Absent health reads as full.
 */
export function isSurvivalRecruitFallen(run: SurvivalRun, uid: string): boolean {
    const entry = run.roster.find((candidate) => candidate.uid === uid);
    if (!entry || isSurvivalArthur(entry.entityType, entry.entityId)) return false;
    const stored = run.memberHp?.[uid];
    return typeof stored === 'number' && Number.isFinite(stored) && stored <= 0;
}

/** Current health of one roster member; absent recruit health reads as full. */
export function survivalMemberCurrentHp(
    run: SurvivalRun,
    uid: string,
    maxHp: number,
): number {
    const safeMax = Math.max(1, Math.round(maxHp));
    const entry = run.roster.find((candidate) => candidate.uid === uid);
    if (!entry) return 0;
    if (isSurvivalArthur(entry.entityType, entry.entityId)) {
        return survivalCurrentHp(run, safeMax);
    }

    const stored = run.memberHp?.[uid];
    if (typeof stored !== 'number' || !Number.isFinite(stored)) return safeMax;
    return Math.max(0, Math.min(safeMax, Math.round(stored)));
}

/** Health of every member on the formation, in team order. */
export function survivalTeamHealth(
    run: SurvivalRun,
    arthurMaxHp: number,
    memberMaxHp: SurvivalMemberMaxHp = {},
): SurvivalTeamMemberHealth[] {
    const roster = new Map(run.roster.map((entry) => [entry.uid, entry]));
    const safeArthurMaxHp = Math.max(1, Math.round(arthurMaxHp));
    const members: SurvivalTeamMemberHealth[] = [];

    for (const slot of run.team) {
        const entry = roster.get(slot.uid);
        if (!entry) continue;

        if (isSurvivalArthur(entry.entityType, entry.entityId)) {
            members.push({
                uid: entry.uid,
                currentHp: survivalCurrentHp(run, safeArthurMaxHp),
                maxHp: safeArthurMaxHp,
            });
            continue;
        }

        const maxHp = memberMaxHp[entry.uid];
        if (typeof maxHp !== 'number' || !Number.isFinite(maxHp) || maxHp <= 0) continue;
        const safeMax = Math.max(1, Math.round(maxHp));
        members.push({
            uid: entry.uid,
            currentHp: survivalMemberCurrentHp(run, entry.uid, safeMax),
            maxHp: safeMax,
        });
    }

    return members;
}

/** Health of every owned roster member, including recruits resting or benched. */
export function survivalRosterHealth(
    run: SurvivalRun,
    arthurMaxHp: number,
    memberMaxHp: SurvivalMemberMaxHp = {},
): SurvivalTeamMemberHealth[] {
    const safeArthurMaxHp = Math.max(1, Math.round(arthurMaxHp));
    const members: SurvivalTeamMemberHealth[] = [];
    for (const entry of run.roster) {
        if (isSurvivalArthur(entry.entityType, entry.entityId)) {
            members.push({
                uid: entry.uid,
                currentHp: survivalCurrentHp(run, safeArthurMaxHp),
                maxHp: safeArthurMaxHp,
            });
            continue;
        }
        const maxHp = memberMaxHp[entry.uid];
        if (typeof maxHp !== 'number' || !Number.isFinite(maxHp) || maxHp <= 0) continue;
        const safeMax = Math.max(1, Math.round(maxHp));
        members.push({
            uid: entry.uid,
            currentHp: survivalMemberCurrentHp(run, entry.uid, safeMax),
            maxHp: safeMax,
        });
    }
    return members;
}

/** Coin price per resting character, by bosses defeated in this run. */
export { survivalRestCost };

/**
 * Bosses cleared in `run`, falling back to the count implied by its round
 * for runs built without the persisted counter.
 */
export function runBossesDefeated(run: SurvivalRun): number {
    return typeof run.bossesDefeated === 'number' && Number.isFinite(run.bossesDefeated)
        ? Math.max(0, Math.round(run.bossesDefeated))
        : survivalBossesDefeatedByRound(run.round);
}

/** Fraction of maximum health a resting character is restored up to. */
export function survivalRestTargetFraction(currentHp: number, maxHp: number): number {
    const safeMax = Math.max(1, Math.round(maxHp));
    const ratio = Math.max(0, Math.round(currentHp)) / safeMax;
    if (ratio < SURVIVAL_REST_RECOVERY_THRESHOLD_LOW) return SURVIVAL_REST_RECOVERY_LOW_MAX;
    if (ratio < SURVIVAL_REST_RECOVERY_THRESHOLD_MID) return SURVIVAL_REST_RECOVERY_MID_MAX;
    return 1;
}

/** Health a character reaches after resting from `currentHp`. */
export function survivalRestHealedHp(currentHp: number, maxHp: number): number {
    const safeMax = Math.max(1, Math.round(maxHp));
    const current = Math.max(0, Math.min(safeMax, Math.round(currentHp)));
    const target = Math.round(safeMax * survivalRestTargetFraction(current, safeMax));
    return Math.min(safeMax, Math.max(current, target));
}

/** Health a character reaches after the end-of-round passive recovery. */
export function survivalRecoveredHp(
    currentHp: number,
    maxHp: number,
    participated: boolean,
): number {
    const safeMax = Math.max(1, Math.round(maxHp));
    const current = Math.max(0, Math.min(safeMax, Math.round(currentHp)));
    return Math.min(safeMax, current + survivalRoundRecovery(safeMax, participated));
}

/** Everything the end-of-round recovery needs to resolve idle max health pools. */
export interface SurvivalRoundRecoveryContext {
    /** Arthur's resolved max HP, used when he sat the round out. */
    arthurMaxHp?: number;
    /** Recruit max HP keyed by roster uid, used for members outside the fight. */
    memberMaxHp?: SurvivalMemberMaxHp;
}

/**
 * Applies the idle end-of-round recovery to every roster member in `run`.
 *
 * Used by the skipped-round path, where nobody fights: living roster members
 * recover as non-participants; fallen recruits stay at zero.
 */
export function applySurvivalIdleRecovery(
    run: SurvivalRun,
    recovery: SurvivalRoundRecoveryContext = {},
): SurvivalRun {
    const arthurMaxHp = Math.max(1, Math.round(
        run.maxHp > 0 ? run.maxHp : (recovery.arthurMaxHp ?? 1),
    ));
    const hp = run.hp === null
        ? null
        : survivalRecoveredHp(run.hp, arthurMaxHp, false);
    const memberHp = { ...(run.memberHp ?? {}) };
    for (const entry of run.roster) {
        if (isSurvivalArthur(entry.entityType, entry.entityId)) continue;
        const stored = run.memberHp?.[entry.uid];
        if (typeof stored === 'number' && Number.isFinite(stored) && stored <= 0) continue;
        const rawMax = recovery.memberMaxHp?.[entry.uid];
        if (typeof rawMax !== 'number' || !Number.isFinite(rawMax) || rawMax <= 0) continue;
        const maxHp = Math.max(1, Math.round(rawMax));
        const current = typeof stored === 'number' && Number.isFinite(stored)
            ? Math.max(1, Math.min(maxHp, Math.round(stored)))
            : maxHp;
        const healed = survivalRecoveredHp(current, maxHp, false);
        if (healed >= maxHp) delete memberHp[entry.uid];
        else memberHp[entry.uid] = healed;
    }
    return { ...run, hp, memberHp };
}

/** Whether the selected active team members can be sent to rest now. */
export function canRestSurvivalMembers(
    run: SurvivalRun,
    uids: readonly string[],
    maxHp: number,
    memberMaxHp: SurvivalMemberMaxHp = {},
): boolean {
    const selected = [...new Set(uids.filter((uid) => typeof uid === 'string' && uid.length > 0))];
    if (selected.length === 0) return false;
    const rosterUids = new Set(run.roster.map((entry) => entry.uid));
    const teamUids = new Set(run.team.map((slot) => slot.uid));
    const restingUids = new Set(run.resting ?? []);
    if (!selected.every((uid) => (
        rosterUids.has(uid)
        && !restingUids.has(uid)
        && (teamUids.has(uid) || isSurvivalRecruitFallen(run, uid))
    ))) {
        return false;
    }
    const cost = survivalRestCost(runBossesDefeated(run)) * selected.length;
    if (!Number.isFinite(run.coins) || run.coins < cost) return false;
    if (
        survivalRoundKind(run.round) !== 'normal'
        && run.team.length > 0
        && run.team.every((slot) => selected.includes(slot.uid))
    ) {
        return false;
    }
    // Every selected member must resolve a usable health pool.
    const roster = new Map(run.roster.map((entry) => [entry.uid, entry]));
    for (const uid of selected) {
        const entry = roster.get(uid);
        if (!entry) return false;
        if (!isSurvivalArthur(entry.entityType, entry.entityId)) {
            const rawMax = memberMaxHp[uid];
            if (typeof rawMax !== 'number' || !Number.isFinite(rawMax) || rawMax <= 0) return false;
        }
    }
    const safeArthurMax = Math.max(1, Math.round(maxHp));
    return safeArthurMax > 0;
}

/**
 * Sends the selected active team members to rest for the round. They are
 * healed up to the band cap, removed from `team`, recorded in `resting` and
 * each one charges the rest price for the bosses defeated so far. The rest cannot be reverted.
 */
export function restSurvivalMembers(
    run: SurvivalRun,
    uids: readonly string[],
    maxHp: number,
    memberMaxHp: SurvivalMemberMaxHp = {},
): SurvivalRun {
    if (!canRestSurvivalMembers(run, uids, maxHp, memberMaxHp)) return run;
    const restingUids = new Set(run.resting ?? []);
    const teamUids = new Set(run.team.map((slot) => slot.uid));
    const selected = new Set(uids.filter((uid) => (
        run.roster.some((entry) => entry.uid === uid)
        && !restingUids.has(uid)
        && (teamUids.has(uid) || isSurvivalRecruitFallen(run, uid))
    )));
    const arthurMaxHp = Math.max(1, Math.round(maxHp));
    const memberHp = { ...(run.memberHp ?? {}) };
    let arthurHp = run.hp;

    for (const uid of selected) {
        const entry = run.roster.find((candidate) => candidate.uid === uid);
        if (!entry) continue;
        if (isSurvivalArthur(entry.entityType, entry.entityId)) {
            const current = survivalCurrentHp(run, arthurMaxHp);
            const healed = survivalRestHealedHp(current, arthurMaxHp);
            arthurHp = healed >= arthurMaxHp ? null : healed;
            continue;
        }
        const rawMax = memberMaxHp[uid];
        if (typeof rawMax !== 'number' || !Number.isFinite(rawMax) || rawMax <= 0) continue;
        const safeMax = Math.max(1, Math.round(rawMax));
        const current = survivalMemberCurrentHp(run, uid, safeMax);
        const healed = survivalRestHealedHp(current, safeMax);
        if (healed >= safeMax) delete memberHp[uid];
        else memberHp[uid] = healed;
    }

    const resting = [...(run.resting ?? [])];
    for (const uid of selected) {
        if (!resting.includes(uid)) resting.push(uid);
    }

    return {
        ...run,
        hp: arthurHp,
        memberHp,
        team: run.team.filter((slot) => !selected.has(slot.uid)),
        resting,
        coins: run.coins - survivalRestCost(runBossesDefeated(run)) * selected.size,
    };
}

/** Returns every resting roster member to the formation after their round. */
export function restoreRestingToTeam(run: SurvivalRun): SurvivalRun {
    const resting = [...new Set(run.resting ?? [])];
    if (resting.length === 0) return run;
    const roster = new Map(run.roster.map((entry) => [entry.uid, entry]));
    const front = run.team.filter((slot) => slot.line === 'front');
    const rear = run.team.filter((slot) => slot.line === 'rear');
    const placed = new Set(run.team.map((slot) => slot.uid));

    for (const uid of resting) {
        const entry = roster.get(uid);
        if (!entry || placed.has(uid)) continue;
        const arthur = isSurvivalArthur(entry.entityType, entry.entityId);
        if (front.length < SURVIVAL_TEAM_LINE_SIZE) {
            const slot = { uid, line: 'front' as const };
            if (arthur) front.unshift(slot);
            else front.push(slot);
            placed.add(uid);
        } else if (rear.length < SURVIVAL_TEAM_LINE_SIZE) {
            const slot = { uid, line: 'rear' as const };
            if (arthur) rear.unshift(slot);
            else rear.push(slot);
            placed.add(uid);
        }
    }

    return { ...run, team: [...front, ...rear], resting: [] };
}

/** Whether the whole party is resting on a round that can be skipped. */
export function canSkipSurvivalRound(run: SurvivalRun): boolean {
    return survivalRoundKind(run.round) === 'normal'
        && run.team.length === 0
        && (run.resting ?? []).length > 0;
}

/**
 * Skips a normal round when the whole party is resting: no fight, loot or
 * rewards, everyone recovers the idle end-of-round health, then the next round
 * begins with everyone back from rest.
 */
export function skipSurvivalRound(
    run: SurvivalRun,
    recovery: SurvivalRoundRecoveryContext = {},
): SurvivalRun {
    if (!canSkipSurvivalRound(run)) return run;
    const restored = restoreRestingToTeam(run);
    const recovered = applySurvivalIdleRecovery(restored, recovery);
    return {
        ...recovered,
        round: run.round + 1,
        purchased: [],
        active: true,
    };
}

/**
 * Rolls the weakened Arthur a chronicle begins with.
 *
 * Each stat is multiplied by a uniform roll in
 * `[SURVIVAL_ARTHUR_STAT_MIN, SURVIVAL_ARTHUR_STAT_MAX]` and the founder bonus
 * `SURVIVAL_ARTHUR_STAT_MULTIPLIER`, so Arthur starts weakened but still able
 * to clear the opening wave. The stream is derived from the save seed, which
 * makes the starting body stable across reloads without storing it.
 */
export function rollSurvivalArthurStats(base: BaseStats, seed: number): BaseStats {
    const random = createSeededCombatRandom(`survival-arthur:${seed >>> 0}`);
    const roll = () => SURVIVAL_ARTHUR_STAT_MIN
        + random() * (SURVIVAL_ARTHUR_STAT_MAX - SURVIVAL_ARTHUR_STAT_MIN);
    const scaled = (value: number, minimum: number) => Math.max(
        minimum,
        Math.round(value * SURVIVAL_ARTHUR_STAT_MULTIPLIER * roll()),
    );

    return {
        hp: scaled(base.hp, 1),
        mana: scaled(base.mana, 0),
        stamina: scaled(base.stamina, 0),
        physical_attack: scaled(base.physical_attack, 0),
        magical_attack: scaled(base.magical_attack, 0),
        physical_defense: scaled(base.physical_defense, 0),
        magical_defense: scaled(base.magical_defense, 0),
        speed: scaled(base.speed, 0),
    };
}

/** One supply on a round's shelf. */
export interface SurvivalItemOffer {
    kind: 'item';
    /** Shelf key (`item:<id>:<slot>`), unique per shelf slot so duplicates can be bought separately. */
    key: string;
    item: ItemDefinition;
    /** Price authored in the market, independent of the item's own price. */
    price: number;
    importance: ItemRarity;
}

/** One sealed pack on a round's shelf. */
export interface SurvivalPackOffer {
    kind: 'pack';
    /** Shelf key (`pack:<id>:<slot>`), unique per shelf slot so duplicates can be bought separately. */
    key: string;
    pack: SurvivalMarketPack;
    price: number;
    importance: ItemRarity;
}

/** Anything the shelf can sell: one supply or one sealed pack. */
export type SurvivalMarketOffer = SurvivalItemOffer | SurvivalPackOffer;

/**
 * Whether an importance is unlocked on this round.
 *
 * Every unlocked offer is equally likely; the ladder only delays the rarer
 * rungs until the run has a budget that can afford them.
 */
function importanceUnlocked(
    market: SurvivalMarketConfig,
    rarity: ItemRarity,
    round: number,
): boolean {
    const entry = market.importance.find((candidate) => candidate.id === rarity);
    return entry !== undefined && entry.minRound <= round;
}

/** Draws up to `count` distinct entries, weighted and without replacement. */
function drawWeighted<T>(
    pool: readonly T[],
    count: number,
    weightOf: (value: T) => number,
    random: () => number,
    prefer?: (value: T) => boolean,
): T[] {
    const remaining = [...pool];
    const picked: T[] = [];

    while (picked.length < count && remaining.length > 0) {
        const preferred = picked.length === 0 && prefer ? remaining.filter(prefer) : [];
        const candidates = preferred.length > 0 ? preferred : remaining;
        const totalWeight = candidates.reduce(
            (total, value) => total + Math.max(0, weightOf(value)),
            0,
        );
        if (totalWeight <= 0) break;

        let roll = random() * totalWeight;
        let chosen = candidates[candidates.length - 1];
        for (const value of candidates) {
            roll -= Math.max(0, weightOf(value));
            if (roll < 0) {
                chosen = value;
                break;
            }
        }

        picked.push(chosen);
        remaining.splice(remaining.indexOf(chosen), 1);
    }

    return picked;
}

/** Whether a pack content can resolve with the current catalogue and pool. */
function contentAvailable(
    content: SurvivalPackContent,
    catalogue: ReadonlyMap<string, ItemDefinition>,
    pool: readonly SurvivalPackEntity[],
): boolean {
    if (content.kind === 'item') return catalogue.has(content.itemId);

    return pool.some((entry) => (
        entry.entityType === content.entityType
        && entry.entityId === content.entityId
    ));
}

type ShelfCandidate =
    | {
        kind: 'item';
        entry: SurvivalMarketConfig['items'][number];
        item: ItemDefinition;
    }
    | {
        kind: 'pack';
        pack: SurvivalMarketPack;
    };

/**
 * The offers a round's shelf holds.
 *
 * The market catalogue is the only source of stock. Packs and supplies are
 * filtered by the ladder's `minRound`. Each shelf slot first rolls one unlocked
 * rarity (only rarities that have at least one eligible offer), weighted by
 * `rarityWeights` when supplied and uniformly otherwise, then draws among that
 * rarity's items and packs. A pack's authored `weight` still biases it against
 * its rarity neighbours, while items weigh 1.
 *
 * Slots draw independently, so the same item or pack can appear several times
 * on one shelf. Each offer key carries its slot (`item:<id>:<slot>` /
 * `pack:<id>:<slot>`) so duplicates remain separately selectable and buyable.
 * The draw is seeded by the round and, when the save has one, by its save seed:
 * the shelf is stable while the player shops, differs between saves, and rolls
 * over only when the run advances.
 */
export function survivalShopStock(
    round: number,
    market: SurvivalMarketConfig,
    catalogue: readonly ItemDefinition[],
    packPool: readonly SurvivalPackEntity[],
    seed?: number | string,
    rarityWeights?: Partial<Record<ItemRarity, number>>,
): SurvivalMarketOffer[] {
    const safeRound = Math.max(1, Math.round(round));
    const random = createSeededCombatRandom(
        seed === undefined ? `survival-shop:${safeRound}` : `survival-shop:${seed}:${safeRound}`,
    );
    const catalogueById = new Map(catalogue.map((item) => [item.id, item]));
    const candidatesByRarity = new Map<ItemRarity, ShelfCandidate[]>();

    const pushCandidate = (rarity: ItemRarity, candidate: ShelfCandidate) => {
        const list = candidatesByRarity.get(rarity);
        if (list) list.push(candidate);
        else candidatesByRarity.set(rarity, [candidate]);
    };

    const eligiblePacks = market.packs
        .filter((pack) => (
            importanceUnlocked(market, pack.importance, safeRound)
            && pack.contents.some((content) => contentAvailable(content, catalogueById, packPool))
        ))
        .sort((a, b) => a.id.localeCompare(b.id));
    for (const pack of eligiblePacks) {
        pushCandidate(pack.importance, { kind: 'pack', pack });
    }

    const eligibleItems = market.items
        .flatMap((entry) => {
            const item = catalogueById.get(entry.itemId);
            return item && importanceUnlocked(market, entry.importance, safeRound)
                ? [{ entry, item }]
                : [];
        })
        .sort((a, b) => a.entry.itemId.localeCompare(b.entry.itemId));
    for (const { entry, item } of eligibleItems) {
        pushCandidate(entry.importance, { kind: 'item', entry, item });
    }

    if (candidatesByRarity.size === 0) return [];

    const unlockedRarities = SURVIVAL_RARITY_ORDER.filter(
        (rarity) => (candidatesByRarity.get(rarity)?.length ?? 0) > 0,
    );
    if (unlockedRarities.length === 0) return [];

    const shelfSize = Math.max(0, market.shelfSize);
    const offers: SurvivalMarketOffer[] = [];
    const rarityOptions: WeightedOption<ItemRarity>[] = unlockedRarities.map((rarity) => {
        const configured = rarityWeights?.[rarity];
        const weight = configured === undefined
            ? 1
            : typeof configured === 'number' && Number.isFinite(configured) && configured > 0
                ? configured
                : 0;
        return { value: rarity, weight };
    });

    for (let slot = 0; slot < shelfSize; slot += 1) {
        const rarity = pickWeighted(rarityOptions, random);
        if (!rarity) continue;
        const candidates = candidatesByRarity.get(rarity) ?? [];
        const [picked] = drawWeighted(
            candidates,
            1,
            (candidate) => candidate.kind === 'pack' ? candidate.pack.weight ?? 1 : 1,
            random,
        );
        if (!picked) continue;

        if (picked.kind === 'item') {
            offers.push({
                kind: 'item',
                key: `item:${picked.item.id}:${slot}`,
                item: picked.item,
                price: picked.entry.price,
                importance: picked.entry.importance,
            });
        } else {
            offers.push({
                kind: 'pack',
                key: `pack:${picked.pack.id}:${slot}`,
                pack: picked.pack,
                price: picked.pack.price,
                importance: picked.pack.importance,
            });
        }
    }

    return offers;
}

/**
 * Resolves the run's current arena, caveat and merged modifiers.
 *
 * The arena and caveat join through `arenaService`, and the combined economy
 * weights are sanitised to positive values so shelf and coin helpers can apply
 * them without extra checks.
 */
export function survivalArenaEconomy(
    run: SurvivalRun,
    arenas?: SurvivalArenasConfig,
): {
    combat: SurvivalArenaCombatModifiers;
    economy: SurvivalArenaEconomyModifiers;
    arena: SurvivalArenaConfig;
    caveat: SurvivalArenaCaveat | null;
} {
    const arena = getSurvivalArena(run.arenaId, arenas);
    const caveat = getSurvivalArenaCaveat(arena, run.arenaCaveatId);
    const combined = combineArenaModifiers(arena, caveat);
    const rarityWeights = arenaRarityWeights(combined.economy.rarityWeights);
    const economy: SurvivalArenaEconomyModifiers = { ...combined.economy };
    if (rarityWeights === undefined) delete economy.rarityWeights;
    else economy.rarityWeights = rarityWeights;

    return {
        combat: combined.combat,
        economy,
        arena,
        caveat,
    };
}

/** Whether the run can pay for one more of an item and still carry it. */
export function canBuySurvivalItem(
    run: SurvivalRun,
    item: ItemDefinition,
    price = item.price,
): boolean {
    if (run.coins < price) return false;
    const owned = run.inventory[item.id] ?? 0;
    return item.max_stack === null || owned < item.max_stack;
}

/** Buys one item into the run's bag; returns the run unchanged when illegal. */
export function buySurvivalItem(
    run: SurvivalRun,
    item: ItemDefinition,
    price = item.price,
): SurvivalRun {
    if (!canBuySurvivalItem(run, item, price)) return run;

    const inventory = { ...run.inventory };
    const added = addItem(inventory, item.id, 1);
    if (!added.ok) return run;

    return { ...run, coins: run.coins - price, inventory };
}

/** What the shop pays for one unit of an item: half its market price, rounded. */
export function survivalItemSellPrice(
    item: ItemDefinition,
    market: SurvivalMarketConfig = loadSurvivalMarket(),
): number {
    const marketPrice = market.items.find((entry) => entry.itemId === item.id)?.price;
    const price = marketPrice ?? item.price;
    if (!Number.isFinite(price) || price <= 0) return 0;
    return Math.max(1, Math.round(price / 2));
}

/** Sells one unit of an owned item for coins; returns the run unchanged when illegal. */
export function sellSurvivalItem(run: SurvivalRun, itemId: string, price: number): SurvivalRun {
    if (!Number.isFinite(price) || price < 0) return run;
    const owned = run.inventory[itemId] ?? 0;
    if (owned <= 0) return run;

    const inventory = { ...run.inventory };
    const removed = removeItem(inventory, itemId, 1);
    if (!removed.ok) return run;

    return { ...run, coins: run.coins + Math.round(price), inventory };
}

/** Discards the whole owned stack of an item; returns the run unchanged when absent. */
export function dropSurvivalItem(run: SurvivalRun, itemId: string): SurvivalRun {
    const owned = run.inventory[itemId] ?? 0;
    if (owned <= 0) return run;

    const inventory = { ...run.inventory };
    const removed = removeItem(inventory, itemId, owned);
    if (!removed.ok) return run;

    return { ...run, inventory };
}

/** Whether this offer was already bought on the current round. */
export function isSurvivalOfferPurchased(run: SurvivalRun, key: string): boolean {
    return run.purchased.includes(key);
}

/** Remembers a bought offer until the next round starts. */
export function markSurvivalOfferPurchased(run: SurvivalRun, key: string): SurvivalRun {
    const trimmed = key.trim();
    if (!trimmed || run.purchased.includes(trimmed)) return run;

    return { ...run, purchased: [...run.purchased, trimmed] };
}

/** Threat score of any entity, used when a character has no authored rarity. */
export function entityThreat(entity: EntitiesData): number {
    const base = entity.base_stats;

    return threatScore({
        hp: base.hp,
        physicalAttack: base.physical_attack,
        magicalAttack: base.magical_attack,
        physicalDefense: base.physical_defense,
        magicalDefense: base.magical_defense,
    });
}

/** Threat points that buy one danger point when a mob has no authored danger. */
const DANGER_THREAT_DIVISOR = 10;

/**
 * Fallback danger value for an entity without an authored wave entry.
 *
 * The authored `danger` in `waves.yaml` is the tuning surface; this derivation
 * keeps entities added outside the catalogue priced from their own stat block.
 */
export function entityDanger(entity: EntitiesData): number {
    return Math.max(1, Math.round(entityThreat(entity) / DANGER_THREAT_DIVISOR));
}

/** Threat thresholds that map a character without authored rarity onto a band. */
const RARITY_THREAT_BANDS: ReadonlyArray<{ rarity: ItemRarity; minimum: number }> = [
    { rarity: 'legendary', minimum: 2200 },
    { rarity: 'epic', minimum: 1400 },
    { rarity: 'rare', minimum: 800 },
    { rarity: 'uncommon', minimum: 400 },
];

/** A character's recruit rarity: authored when valid, otherwise derived from threat. */
export function characterRarity(character: CharacterData): ItemRarity {
    if (isItemRarity(character.rarity)) return character.rarity;

    const threat = entityThreat(character);
    return RARITY_THREAT_BANDS.find((band) => threat >= band.minimum)?.rarity ?? 'common';
}

/** A mob's authored rarity, or `null` when the YAML is malformed. */
export function mobRarity(mob: MobData): ItemRarity | null {
    return isItemRarity(mob.rarity) ? mob.rarity : null;
}

/** One entity that can come out of a recruit pack. */
export interface SurvivalPackEntity {
    entityType: SurvivalEntityType;
    entityId: string;
    rarity: ItemRarity;
}

/** An item drawn from an opened pack. */
export interface SurvivalPackItemPrize {
    kind: 'item';
    itemId: string;
    quantity: number;
    rarity: ItemRarity;
}

/** A recruit drawn from an opened pack. */
export interface SurvivalPackEntityPrize {
    kind: 'entity';
    entityType: SurvivalEntityType;
    entityId: string;
    rarity: ItemRarity;
}

/** Anything a pack can yield. */
export type SurvivalPackPrize = SurvivalPackItemPrize | SurvivalPackEntityPrize;

/** The outcome of opening a pack. */
export interface SurvivalPackResult {
    run: SurvivalRun;
    pack: SurvivalMarketPack;
    prize: SurvivalPackPrize;
    /** Roster uid of an entity prize; `null` when the prize is an item. */
    uid: string | null;
}

/**
 * Everything a pack may draw this run.
 *
 * Arthur is excluded (the player already owns him), characters use their
 * authored rarity with a threat fallback, and mobs with an invalid rarity are
 * skipped. Sorting by type then id keeps seeded draws stable.
 */
export function survivalPackPool(
    characters: readonly CharacterData[],
    mobs: readonly MobData[],
): SurvivalPackEntity[] {
    const entries: SurvivalPackEntity[] = [];
    const seen = new Set<string>();

    const add = (entityType: SurvivalEntityType, entityId: string, rarity: ItemRarity) => {
        const key = `${entityType}:${entityId}`;
        if (seen.has(key)) return;
        seen.add(key);
        entries.push({ entityType, entityId, rarity });
    };

    for (const character of characters) {
        if (character.id === SURVIVAL_CHARACTER_ID) continue;
        add('character', character.id, characterRarity(character));
    }
    for (const mob of mobs) {
        const rarity = mobRarity(mob);
        if (rarity) add('mob', mob.id, rarity);
    }

    return entries.sort((a, b) => (
        a.entityType.localeCompare(b.entityType) || a.entityId.localeCompare(b.entityId)
    ));
}

/**
 * Opens one pack: pay, draw one weighted content, then resolve it.
 *
 * An item content lands in the run bag, an entity content joins the roster
 * and takes the first free lane slot, front first then rear (duplicates get a
 * `#2`, `#3`, â€¦ uid). Contents the current catalogue or pool cannot supply are
 * dropped before the roll, so a pack never charges for a prize it cannot give.
 */
export function openSurvivalPack(
    run: SurvivalRun,
    pack: SurvivalMarketPack,
    pool: readonly SurvivalPackEntity[],
    catalogue: readonly ItemDefinition[],
    random: () => number = Math.random,
): SurvivalPackResult | null {
    if (run.coins < pack.price) return null;

    const catalogueById = new Map(catalogue.map((item) => [item.id, item]));
    const available = pack.contents.filter((content) => (
        contentAvailable(content, catalogueById, pool)
    ));
    const [content] = drawWeighted(available, 1, (entry) => entry.weight, random);
    if (!content) return null;

    if (content.kind === 'item') {
        const item = catalogueById.get(content.itemId);
        if (!item) return null;

        const inventory = { ...run.inventory };
        const added = addItem(inventory, item.id, content.quantity);
        if (!added.ok) return null;

        return {
            run: {
                ...run,
                coins: run.coins - pack.price,
                inventory,
                packPulls: run.packPulls + 1,
            },
            pack,
            prize: {
                kind: 'item',
                itemId: item.id,
                quantity: content.quantity,
                rarity: item.rarity,
            },
            uid: null,
        };
    }

    const pulled = pool.find((entry) => (
        entry.entityType === content.entityType
        && entry.entityId === content.entityId
    ));
    if (!pulled) return null;

    const baseUid = `${pulled.entityType}:${pulled.entityId}`;
    const used = new Set(run.roster.map((entry) => entry.uid));
    let uid = baseUid;
    let copy = 2;
    while (used.has(uid)) {
        uid = `${baseUid}#${copy}`;
        copy += 1;
    }

    const recruited: SurvivalRun = {
        ...run,
        coins: run.coins - pack.price,
        roster: [
            ...run.roster,
            { uid, entityType: pulled.entityType, entityId: pulled.entityId },
        ],
        packPulls: run.packPulls + 1,
    };
    const frontCount = run.team.filter((slot) => slot.line === 'front').length;
    const rearCount = run.team.filter((slot) => slot.line === 'rear').length;
    const freeLine: SurvivalLine | null = frontCount < SURVIVAL_TEAM_LINE_SIZE
        ? 'front'
        : rearCount < SURVIVAL_TEAM_LINE_SIZE
            ? 'rear'
            : null;

    return {
        run: freeLine ? setSurvivalTeamSlot(recruited, uid, freeLine) : recruited,
        pack,
        prize: {
            kind: 'entity',
            entityType: pulled.entityType,
            entityId: pulled.entityId,
            rarity: pulled.rarity,
        },
        uid,
    };
}

/**
 * Coins an entity sells for: authored importance, else its rarity; characters
 * always resolve a rarity. Prices come from `market.yaml`'s `sell_prices`, and
 * every bought upgrade adds `SURVIVAL_SELL_UPGRADE_BONUS` coins.
 */
export function survivalEntitySellValue(
    entity: EntitiesData | null | undefined,
    entityType: SurvivalEntityType,
    upgrades = 0,
    sellPrices: Readonly<Record<ItemRarity, number>> = loadSurvivalMarket().sellPrices,
): number {
    if (!entity) return 0;
    const rarity = isItemRarity(entity.importance)
        ? entity.importance
        : entityType === 'character'
            ? characterRarity(entity as CharacterData)
            : mobRarity(entity as MobData);
    if (!rarity) return 0;

    const basePrice = sellPrices[rarity] ?? 0;
    if (basePrice <= 0) return 0;

    const upgradeCount = typeof upgrades === 'number' && Number.isFinite(upgrades)
        ? Math.max(0, Math.round(upgrades))
        : 0;
    return basePrice + upgradeCount * SURVIVAL_SELL_UPGRADE_BONUS;
}

/** Whether a roster entry is Arthur, who is never removable or sellable. */
export function isSurvivalArthur(entityType: SurvivalEntityType, entityId: string): boolean {
    return entityType === 'character' && entityId === SURVIVAL_CHARACTER_ID;
}

/** Sells one owned recruit for its sell price; Arthur, unknown uids and invalid amounts are refused. */
export function sellSurvivalEntity(run: SurvivalRun, uid: string, price: number): SurvivalRun {
    const entry = run.roster.find((candidate) => candidate.uid === uid);
    if (!entry || isSurvivalArthur(entry.entityType, entry.entityId)) return run;
    if (run.resting?.includes(uid) || isSurvivalRecruitFallen(run, uid)) return run;
    if (!Number.isFinite(price) || price < 0) return run;

    const memberHp = { ...(run.memberHp ?? {}) };
    delete memberHp[uid];
    return {
        ...run,
        coins: run.coins + Math.round(price),
        memberHp,
        roster: run.roster.filter((candidate) => candidate.uid !== uid),
        team: run.team.filter((slot) => slot.uid !== uid),
        resting: (run.resting ?? []).filter((restingUid) => restingUid !== uid),
    };
}

/** The next coin price of this recruit's upgrade. */
export function survivalRecruitNextUpgradeCost(entry: SurvivalRosterEntry): number {
    return survivalRecruitUpgradeCost(entry.upgrades ?? 0);
}

/** The percentage bonus one recruit's upgrades add to every base stat. */
export function survivalRecruitBonusPercent(upgrades: number): number {
    const count = typeof upgrades === 'number' && Number.isFinite(upgrades)
        ? Math.max(0, Math.round(upgrades))
        : 0;
    return Math.round(count * SURVIVAL_RECRUIT_UPGRADE_RATE * 1000) / 10;
}

/**
 * The full combat-stat overlay for a recruit with coin-bought upgrades.
 *
 * Each upgrade adds `SURVIVAL_RECRUIT_UPGRADE_RATE` (5%) to every base stat,
 * additive on the authored/rolled base. With zero upgrades there is no overlay.
 */
export function survivalRecruitStatOverlay(
    base: BaseStats,
    upgrades: number,
): Partial<CombatStats> {
    const count = typeof upgrades === 'number' && Number.isFinite(upgrades)
        ? Math.max(0, Math.round(upgrades))
        : 0;
    return progressionStatOverlay(base, {}, 1 + count * SURVIVAL_RECRUIT_UPGRADE_RATE);
}

/**
 * Buys one coin upgrade for a recruit: every base stat rises by 5%, and the
 * next upgrade costs one more coin. Arthur, unknown uids and unaffordable
 * purchases return the run untouched.
 */
export function upgradeSurvivalRecruit(run: SurvivalRun, uid: string): SurvivalRun {
    const entry = run.roster.find((candidate) => candidate.uid === uid);
    if (!entry || isSurvivalArthur(entry.entityType, entry.entityId)) return run;
    if (run.resting?.includes(uid) || isSurvivalRecruitFallen(run, uid)) return run;
    const upgrades = Math.max(0, Math.round(entry.upgrades ?? 0));
    const cost = survivalRecruitUpgradeCost(upgrades);
    if (!Number.isFinite(run.coins) || run.coins < cost) return run;

    return {
        ...run,
        coins: run.coins - cost,
        roster: run.roster.map((candidate) => (
            candidate.uid === uid
                ? { ...candidate, upgrades: upgrades + 1 }
                : candidate
        )),
    };
}

/**
 * Places or moves a recruit, or removes it with `null`.
 *
 * Arthur may move between lanes but can never leave the team. Without an explicit
 * `index`, a recruit appends to the target lane and a full lane refuses the move.
 * With an `index`, a same-lane move swaps two positions, a cross-lane move swaps
 * with the slot already at `index`, and placing from the bench sends that slot's
 * occupant back to the bench.
 */
export function setSurvivalTeamSlot(
    run: SurvivalRun,
    uid: string,
    line: SurvivalLine | null,
    index?: number,
): SurvivalRun {
    const entry = run.roster.find((candidate) => candidate.uid === uid);
    if (!entry) return run;
    if (run.resting?.includes(uid) || isSurvivalRecruitFallen(run, uid)) return run;

    const arthur = isSurvivalArthur(entry.entityType, entry.entityId);
    if (line === null) {
        if (arthur || !run.team.some((slot) => slot.uid === uid)) return run;
        return { ...run, team: run.team.filter((slot) => slot.uid !== uid) };
    }

    const current = run.team.find((slot) => slot.uid === uid);

    if (index !== undefined) {
        if (current?.line === line) {
            const lane = run.team.filter((slot) => slot.line === line);
            const from = lane.findIndex((slot) => slot.uid === uid);
            const to = Math.max(0, Math.min(index, lane.length - 1));
            if (from < 0 || from === to) return run;
            const reordered = [...lane];
            [reordered[from], reordered[to]] = [reordered[to], reordered[from]];
            return {
                ...run,
                team: line === 'front'
                    ? [...reordered, ...run.team.filter((slot) => slot.line === 'rear')]
                    : [...run.team.filter((slot) => slot.line === 'front'), ...reordered],
            };
        }

        const front = run.team.filter((slot) => slot.line === 'front' && slot.uid !== uid);
        const rear = run.team.filter((slot) => slot.line === 'rear' && slot.uid !== uid);
        const target = line === 'front' ? front : rear;
        const source = current ? (current.line === 'front' ? front : rear) : null;
        const insertAt = Math.max(0, Math.min(index, target.length));
        const displaced = insertAt < target.length ? target[insertAt] : null;
        if (!displaced && target.length >= SURVIVAL_TEAM_LINE_SIZE) return run;

        if (displaced) {
            target[insertAt] = { uid, line };
            if (source && current) {
                const sourceIndex = run.team
                    .filter((slot) => slot.line === current.line)
                    .findIndex((slot) => slot.uid === uid);
                source.splice(Math.min(sourceIndex, source.length), 0, {
                    uid: displaced.uid,
                    line: current.line,
                });
            }
        } else {
            target.push({ uid, line });
        }

        return { ...run, team: [...front, ...rear] };
    }

    if (current?.line === line) return run;

    const occupied = run.team.filter((slot) => slot.line === line && slot.uid !== uid).length;
    if (occupied >= SURVIVAL_TEAM_LINE_SIZE) return run;

    const front = run.team.filter((slot) => slot.line === 'front' && slot.uid !== uid);
    const rear = run.team.filter((slot) => slot.line === 'rear' && slot.uid !== uid);
    const target = line === 'front' ? front : rear;
    target.push({ uid, line });

    return { ...run, team: [...front, ...rear] };
}

/**
 * Ammo inventory for every recruitable ammo-consuming entity.
 *
 * Gives each weapon with an `ammo` rule `SURVIVAL_RECRUIT_AMMO_COUNT` units of
 * the first catalogue item matching it, keyed by `entityType:entityId`. Arthur
 * is excluded because he carries the run's own bag.
 */
export async function survivalAmmoInventories(
    characters: readonly CharacterData[],
    mobs: readonly MobData[],
): Promise<Record<string, EntityInventoryState>> {
    const sortedItems = [...loadItemCatalogue().values()]
        .sort((a, b) => a.id.localeCompare(b.id));
    const entries: Array<{ entityType: SurvivalEntityType; entity: EntitiesData }> = [
        ...characters
            .filter((character) => character.id !== SURVIVAL_CHARACTER_ID)
            .map((character) => ({ entityType: 'character' as const, entity: character })),
        ...mobs.map((mob) => ({ entityType: 'mob' as const, entity: mob })),
    ];
    const result: Record<string, EntityInventoryState> = {};

    for (const { entityType, entity } of entries) {
        if (!entity.weapon) continue;
        try {
            const weapon = await resolveWeaponReference(entity.weapon);
            const ammo = weapon?.ammo;
            if (!ammo) continue;
            const ammoItem = sortedItems.find((item) => itemIsAmmo(item, ammo));
            if (!ammoItem) continue;
            result[`${entityType}:${entity.id}`] = {
                [ammoItem.id]: SURVIVAL_RECRUIT_AMMO_COUNT,
            };
        } catch (error) {
            console.error(`Failed to resolve weapon ammo for ${entityType}:${entity.id}`, error);
        }
    }
    return result;
}

const ARENA_ALLY_STAT_KEYS: readonly (keyof SurvivalArenaStatModifiers)[] = [
    'maxHp',
    'maxMana',
    'maxStamina',
    'physicalAttack',
    'magicalAttack',
    'physicalDefense',
    'magicalDefense',
    'speed',
];

function hasEffectiveArenaStatModifiers(modifiers: SurvivalArenaStatModifiers): boolean {
    return ARENA_ALLY_STAT_KEYS.some((key) => {
        const value = modifiers[key];
        return typeof value === 'number' && Number.isFinite(value) && value !== 0;
    });
}

/**
 * The allies a wave starts with.
 *
 * Every recruit on the formation is built, with its progression overlay when
 * supplied, but who the player commands follows the save's ally-control
 * preference: the protagonist plus every recruit under `alliesPlayer`, only
 * Arthur under `player`, and Arthur alone — no recruits on the field — under
 * `playerOnly`. Arthur carries the run's inventory, bought stat increases and
 * current health into the fight; recruits carry their saved current health from
 * `run.memberHp` (absent reads as full) and receive their per-match ammo
 * inventory when supplied. When an arena supplies ally stat modifiers, every
 * ally's overlay is modified in place on a copy, deriving a full overlay from
 * the entity's base stats when the caller supplied none. Combat unifies the
 * party's declared stock into one shared pool, so any member can use the run
 * bag or the recruits' ammo. Arthur is unshifted if a malformed run somehow
 * lacks him.
 */
export function survivalAllies(
    run: SurvivalRun,
    characterStats?: Partial<CombatStats>,
    allyControl: AllyControl = 'alliesPlayer',
    recruitStats?: Readonly<Record<string, Partial<CombatStats>>>,
    recruitInventories?: Readonly<Record<string, EntityInventoryState>>,
    protagonist?: ProtagonistData,
    arenaStatModifiers?: SurvivalArenaStatModifiers | null,
    baseStatsFor?: (entityType: SurvivalEntityType, entityId: string) => BaseStats | null,
): CombatEncounterMember[] {
    const roster = new Map(run.roster.map((entry) => [entry.uid, entry]));
    const allies: CombatEncounterMember[] = [];
    const protagonistLoadout = protagonist
        ? {
            skillIds: protagonistLoadoutSkillIds(protagonist),
            elementIds: protagonist.elements.filter((elementId): elementId is string => elementId !== null),
        }
        : {};
    const hasArenaModifiers = arenaStatModifiers !== undefined
        && arenaStatModifiers !== null
        && hasEffectiveArenaStatModifiers(arenaStatModifiers);

    const resolveAllyStats = (
        entry: SurvivalRosterEntry,
        arthur: boolean,
        overlay: Partial<CombatStats> | undefined,
    ): Partial<CombatStats> | undefined => {
        let stats = overlay;
        if (!stats && hasArenaModifiers) {
            const base = baseStatsFor?.(entry.entityType, entry.entityId);
            if (base) {
                stats = arthur
                    ? progressionStatOverlay(base, {}, 1)
                    : survivalRecruitStatOverlay(base, entry.upgrades ?? 0);
            }
        }
        if (!stats) return undefined;
        return applyArenaStatModifiers(stats, arenaStatModifiers ?? undefined);
    };

    const resting = new Set(run.resting ?? []);
    for (const slot of run.team) {
        const entry = roster.get(slot.uid);
        if (!entry || resting.has(slot.uid) || isSurvivalRecruitFallen(run, slot.uid)) continue;

        const arthur = isSurvivalArthur(entry.entityType, entry.entityId);
        const recruitInventory = arthur
            ? undefined
            : recruitInventories?.[`${entry.entityType}:${entry.entityId}`];
        const savedHp = arthur ? undefined : run.memberHp?.[entry.uid];
        const stats = resolveAllyStats(
            entry,
            arthur,
            arthur ? characterStats : recruitStats?.[entry.uid],
        );
        allies.push({
            entityId: entry.entityId,
            entityType: entry.entityType,
            line: slot.line,
            isPlayerControlled: true,
            ...(arthur ? {
                inventory: { ...run.inventory },
                ...protagonistLoadout,
                ...(stats ? { stats } : {}),
                ...(run.hp === null ? {} : { currentHp: run.hp }),
            } : {
                ...(stats ? { stats } : {}),
                ...(recruitInventory ? { inventory: { ...recruitInventory } } : {}),
                ...(typeof savedHp === 'number' && Number.isFinite(savedHp)
                    ? { currentHp: savedHp }
                    : {}),
            }),
        });
    }

    if (
        !resting.has(SURVIVAL_ARTHUR_UID)
        && !allies.some((ally) => isSurvivalArthur(ally.entityType, ally.entityId))
    ) {
        const fallbackArthur: SurvivalRosterEntry = {
            uid: SURVIVAL_ARTHUR_UID,
            entityType: 'character',
            entityId: SURVIVAL_CHARACTER_ID,
        };
        const stats = resolveAllyStats(fallbackArthur, true, characterStats);
        allies.unshift({
            entityId: SURVIVAL_CHARACTER_ID,
            entityType: 'character',
            line: 'front',
            isPlayerControlled: true,
            inventory: { ...run.inventory },
            ...protagonistLoadout,
            ...(stats ? { stats } : {}),
            ...(run.hp === null ? {} : { currentHp: run.hp }),
        });
    }

    return applyAllyControl(
        allies,
        allyControl,
        (member) => isSurvivalArthur(member.entityType, member.entityId),
    );
}

/** Gold coins found in the fight's final log. */
export function countGoldCoins(state: CombatState): number {
    return state.log.reduce((total, event: CombatEvent) => (
        event.type === 'loot_gained' && event.itemId === 'gold_coin'
            ? total + event.quantity
            : total
    ), 0);
}

/** Chance a field enemy starts in the front line; the rear line takes the rest. */
const SURVIVAL_FIELD_FRONT_BIAS = 0.65;

/**
 * Splits the field roster between the front and rear lines.
 *
 * Front carries more weight while the rear stays varied per enemy, so a wave no
 * longer fills both lines evenly one-by-one. Each line caps at
 * `MAX_UNITS_PER_LINE`, and at least one field enemy always holds the front.
 */
function assignFieldLines(
    fieldSlots: number,
    bossInFront: boolean,
    random: () => number,
): Array<'front' | 'rear'> {
    const lines: Array<'front' | 'rear'> = [];
    let frontCount = 0;
    let rearCount = 0;

    for (let index = 0; index < fieldSlots; index += 1) {
        if (index === 0 && bossInFront) {
            lines.push('front');
            frontCount += 1;
            continue;
        }

        const frontRoom = frontCount < MAX_UNITS_PER_LINE;
        const rearRoom = rearCount < MAX_UNITS_PER_LINE;
        const line: 'front' | 'rear' = !frontRoom
            ? 'rear'
            : !rearRoom
                ? 'front'
                : random() < SURVIVAL_FIELD_FRONT_BIAS
                    ? 'front'
                    : 'rear';

        if (line === 'front') frontCount += 1;
        else rearCount += 1;
        lines.push(line);
    }

    if (frontCount === 0 && lines.length > 0) {
        const firstRear = lines.indexOf('rear');
        if (firstRear >= 0) lines[firstRear] = 'front';
    }

    return lines;
}

/** The stat block an entity fights with at this round's scale. */
function scaledStats(
    base: BaseStats,
    scale: number,
    enemyStatMultiplier = SURVIVAL_ENEMY_STAT_MULTIPLIER,
): Partial<CombatStats> {
    const effective = scale * enemyStatMultiplier;
    const scaled = (value: number) => Math.max(0, Math.round(value * effective));

    return {
        maxHp: Math.max(1, scaled(base.hp)),
        maxMana: Math.round(base.mana),
        maxStamina: Math.round(base.stamina),
        physicalAttack: scaled(base.physical_attack),
        magicalAttack: scaled(base.magical_attack),
        physicalDefense: Math.max(1, scaled(base.physical_defense)),
        magicalDefense: Math.max(1, scaled(base.magical_defense)),
        speed: Math.max(1, scaled(base.speed)),
    };
}

/** The stat block a mob fights with at this round's scale. */
function scaledMobStats(
    mob: MobData,
    scale: number,
    enemyStatMultiplier = SURVIVAL_ENEMY_STAT_MULTIPLIER,
): Partial<CombatStats> {
    return scaledStats(mob.base_stats, scale, enemyStatMultiplier);
}

interface WeightedOption<T> {
    value: T;
    weight: number;
}

/** Draws one weighted option; clamps a random roll of exactly 1. */
function pickWeighted<T>(options: readonly WeightedOption<T>[], random: () => number): T | null {
    if (options.length === 0) return null;

    let total = 0;
    for (const option of options) {
        if (Number.isFinite(option.weight) && option.weight > 0) total += option.weight;
    }
    if (total <= 0) {
        const index = Math.min(options.length - 1, Math.max(0, Math.floor(random() * options.length)));
        return options[index].value;
    }

    const roll = Math.min(total - Number.EPSILON, Math.max(0, random() * total));
    let cursor = 0;
    for (const option of options) {
        if (!Number.isFinite(option.weight) || option.weight <= 0) continue;
        cursor += option.weight;
        if (roll < cursor) return option.value;
    }
    return options[options.length - 1].value;
}

function allowsDifficulty(difficulties: Difficulty[] | undefined, difficulty: Difficulty): boolean {
    return difficulties === undefined || difficulties.includes(difficulty);
}

/** One normal-wave mob candidate: the body, its danger cost and its draw weight. */
interface WaveMobOption {
    mob: MobData;
    danger: number;
    weight: number;
}

/** Danger value of one wave mob: authored in `waves.yaml`, else derived from its stats. */
function waveMobDanger(mob: MobData, entry: SurvivalWaveMobEntry | undefined): number {
    return entry?.danger !== undefined && entry.danger > 0 ? entry.danger : entityDanger(mob);
}

/** Normal-wave pool: YAML membership, authored danger and mob rarity weight. */
function weightedWaveMobs(
    waves: SurvivalWavesConfig,
    mobs: readonly MobData[],
    difficulty: Difficulty,
    entryPool?: readonly SurvivalWaveMobEntry[],
): WaveMobOption[] {
    const mobsById = new Map(mobs.map((mob) => [mob.id, mob]));
    const legacyWaves = waves as SurvivalWavesConfig & { mobs?: SurvivalWaveMobEntry[] };
    const poolEntries = entryPool ?? legacyWaves.mobs ?? [];
    const eligible: WaveMobOption[] = [];

    for (const entry of poolEntries) {
        const mob = mobsById.get(entry.entityId);
        if (!mob) continue;
        if (!allowsDifficulty(entry.difficulties, difficulty)) continue;

        const rarity = mobRarity(mob);
        if (!rarity) continue;
        const weight = (waves.rarityWeights[rarity] ?? 0) * entry.weight;
        if (!(weight > 0)) continue;
        eligible.push({ mob, danger: waveMobDanger(mob, entry), weight });
    }

    if (eligible.length > 0) return eligible;

    // A custom/partial YAML still has to field a fight: fall back to configured
    // mobs present in the catalogue, then to the passed mob catalogue itself.
    const fallback: WaveMobOption[] = [];
    for (const entry of poolEntries) {
        const mob = mobsById.get(entry.entityId);
        if (!mob) continue;
        fallback.push({
            mob,
            danger: waveMobDanger(mob, entry),
            weight: entry.weight > 0 ? entry.weight : 1,
        });
    }
    if (fallback.length > 0) return fallback;
    return mobs.map((mob) => ({ mob, danger: entityDanger(mob), weight: 1 }));
}

/** Draws one body whose danger fits the remaining budget, or `null` when none does. */
function pickWaveMob(
    pool: readonly WaveMobOption[],
    remaining: number,
    random: () => number,
): WaveMobOption | null {
    if (remaining <= 0) return null;

    const affordable = pool.filter((option) => option.danger <= remaining);
    if (affordable.length === 0) return null;

    return pickWeighted(
        affordable.map((option) => ({ value: option, weight: option.weight })),
        random,
    );
}

function findEntityForWave(
    entityType: SurvivalEntityType,
    entityId: string,
    mobs: readonly MobData[],
    characters: readonly CharacterData[] | undefined,
): MobData | CharacterData | null {
    if (entityType === 'mob') return mobs.find((mob) => mob.id === entityId) ?? null;

    return characters?.find((character) => (
        character.id === entityId && character.id !== SURVIVAL_CHARACTER_ID
    )) ?? null;
}

function bossWhenMatches(
    when: SurvivalBossWhen,
    difficulty: Difficulty,
    teamSize: number,
    teamProgress: number,
): boolean {
    if (!allowsDifficulty(when.difficulties, difficulty)) return false;
    if (when.minTeamSize !== undefined && teamSize < when.minTeamSize) return false;
    if (when.maxTeamSize !== undefined && teamSize > when.maxTeamSize) return false;
    if (when.minLevel !== undefined && teamProgress < when.minLevel) return false;
    if (when.maxLevel !== undefined && teamProgress > when.maxLevel) return false;
    return true;
}

function resolveBossPhases(
    entries: readonly SurvivalBossPhaseEntry[],
    difficulty: Difficulty,
    teamSize: number,
    teamProgress: number,
): BossMechanicPhase[] {
    return entries.map((phase) => {
        const override = phase.overrides.find((candidate) => (
            bossWhenMatches(candidate.when, difficulty, teamSize, teamProgress)
        ));
        const source = override ? override.minions : phase.minions;
        return {
            threshold: phase.threshold,
            minions: source.map((minion) => ({ ...minion })),
        };
    });
}

function memberOf(
    mob: MobData,
    line: 'front' | 'rear',
    scale: number,
    hold?: number,
    enemyStatMultiplier = SURVIVAL_ENEMY_STAT_MULTIPLIER,
    statModifiers?: SurvivalArenaStatModifiers,
): CombatEncounterMember {
    return {
        entityId: mob.id,
        entityType: 'mob',
        line,
        ...(hold === undefined ? {} : { hold }),
        stats: applyArenaStatModifiers(
            scaledMobStats(mob, scale, enemyStatMultiplier),
            statModifiers,
        ),
    };
}

/**
 * Builds the encounter for one round.
 *
 * The team fights under the save's ally-control preference; only Arthur carries
 * the run's health, inventory and bought stat increases. Wave composition comes
 * from the run's arena (`data/survival/arenas/*.yaml`) over the shared schedule
 * in `data/survival/waves.yaml`: every round has a danger target
 * (`survivalWaveDangerTarget`) and the wave spends it body by body. Normal mobs
 * are drawn by their rarity weight times the entry weight among those whose
 * authored danger fits the remaining target, so there is no earliest-round gate
 * and a heavy body simply needs a bigger target. Mini-boss rounds first draw an
 * elite from the arena's explicit roster whose elite cost (danger times the
 * elite scale) fits the target, then spend the rest on normal mobs without
 * repeating the elite. Boss rounds draw a boss ref from the arena resolved
 * against the shared boss definitions with `boss: true`, so its authored boss
 * mechanic runs, and the YAML may override its phase minions by difficulty,
 * team size and bought stat upgrades. Enemy stat modifiers from the combined
 * arena/caveat apply to every enemy overlay after round scaling; ally stat
 * modifiers apply to every ally overlay. Field enemies are split randomly
 * between the front and rear lines (at least one front, 10 per line); bodies
 * beyond the 20 field slots wait in off-field hold lanes of up to 10 each.
 */
export function createSurvivalEncounter({
    round,
    run,
    mobs,
    name,
    characterStats,
    protagonist,
    recruitStats,
    recruitInventories,
    characters,
    allyControl,
    difficulty = 'normal',
    teamProgress = 0,
    waves = loadSurvivalWaves(),
    arena: arenaOption,
    caveat: caveatOption,
    random = Math.random,
}: SurvivalWaveOptions): CombatEncounter {
    const safeRound = Math.max(1, round);
    const kind = survivalRoundKind(safeRound, waves);
    const tuning = SURVIVAL_DIFFICULTY_TUNING[difficulty] ?? SURVIVAL_DIFFICULTY_TUNING.normal;
    const scale = 1 + Math.max(0, safeRound - 1) * tuning.roundScaling;
    const arena = arenaOption ?? getSurvivalArena(null);
    const caveat = caveatOption ?? null;
    const modifiers = combineArenaModifiers(arena, caveat).combat;
    const enemyStatModifiers = modifiers.enemyStats;
    const legacyWaves = waves as SurvivalWavesConfig & {
        mobs?: SurvivalWaveMobEntry[];
        miniBosses?: SurvivalMiniBossEntry[];
    };
    const waveMobEntries = legacyWaves.mobs ?? [];
    const waveMiniBosses = legacyWaves.miniBosses ?? [];
    // Callers that do not opt into an arena keep the legacy catalogue-wide
    // roster (or their own explicit wave pools); only arena-aware calls restrict
    // spawns to that arena's authored mob and mini-boss tables.
    const arenaMobEntries = arenaOption
        ? (arena.mobs.length > 0 ? arena.mobs : waveMobEntries)
        : waveMobEntries;
    const arenaMiniBosses = arenaOption
        ? (arena.miniBosses.length > 0 ? arena.miniBosses : waveMiniBosses)
        : waveMiniBosses;
    const baseStatsFor = (entityType: SurvivalEntityType, entityId: string): BaseStats | null => {
        if (entityType === 'mob') return mobs.find((mob) => mob.id === entityId)?.base_stats ?? null;
        return characters?.find((character) => character.id === entityId)?.base_stats ?? null;
    };
    const allies = survivalAllies(
        run,
        characterStats,
        allyControl,
        recruitStats,
        recruitInventories,
        protagonist,
        modifiers.allyStats,
        baseStatsFor,
    );
    const teamSize = run.team.length;
    const progress = Math.max(0, teamProgress);

    if (kind === 'boss') {
        const candidates: WeightedOption<{
            entry: SurvivalBossEntry;
            entity: MobData | CharacterData;
        }>[] = [];
        const collectBossCandidates = (refs: ReadonlyArray<{ id: string; weight?: number }>) => {
            for (const ref of refs) {
                const entry = waves.bosses.find((boss) => boss.entityId === ref.id);
                if (!entry) continue;
                if (!allowsDifficulty(entry.difficulties, difficulty)) continue;
                const entity = findEntityForWave(entry.entityType, entry.entityId, mobs, characters);
                if (!entity) continue;
                candidates.push({
                    value: { entry, entity },
                    weight: ref.weight ?? entry.weight,
                });
            }
        };
        collectBossCandidates(
            arena.bosses.length > 0
                ? arena.bosses
                : waves.bosses.map((entry) => ({ id: entry.entityId, weight: entry.weight })),
        );
        if (candidates.length === 0 && arena.bosses.length > 0) {
            collectBossCandidates(
                waves.bosses.map((entry) => ({ id: entry.entityId, weight: entry.weight })),
            );
        }

        const picked = pickWeighted(candidates, random);
        if (picked) {
            const { entry, entity } = picked;
            const phases = entry.phases
                ? resolveBossPhases(entry.phases, difficulty, teamSize, progress)
                : undefined;
            return {
                id: `survival_round_${safeRound}`,
                name,
                allies,
                enemies: [{
                    entityId: entry.entityId,
                    entityType: entry.entityType,
                    line: 'front',
                    boss: true,
                    ...(entry.minionScale === undefined ? {} : { bossMinionScale: entry.minionScale }),
                    ...(phases === undefined ? {} : { bossPhases: phases }),
                    ...(entry.regenPercentPerRound === undefined
                        ? {}
                        : { bossRegenPercentPerRound: entry.regenPercentPerRound }),
                    stats: applyArenaStatModifiers(
                        scaledStats(entity.base_stats, scale, tuning.enemyStatMultiplier),
                        enemyStatModifiers,
                    ),
                }],
            };
        }
    }

    const target = survivalWaveDangerTarget(safeRound, difficulty);
    let remaining = target;
    const pool = weightedWaveMobs(waves, mobs, difficulty, arenaMobEntries);
    const mobEntriesById = new Map(arenaMobEntries.map((entry) => [entry.entityId, entry]));
    const miniBossDanger = (
        entry: SurvivalMiniBossEntry,
        entity: MobData | CharacterData,
    ): number => {
        if (entry.danger !== undefined && entry.danger > 0) return entry.danger;
        if (entry.entityType === 'mob') {
            return waveMobDanger(entity as MobData, mobEntriesById.get(entry.entityId));
        }
        return entityDanger(entity);
    };

    let miniBossMember: CombatEncounterMember | null = null;
    let eliteMobId: string | null = null;
    if (kind === 'miniBoss') {
        const candidates: WeightedOption<{
            entry: SurvivalMiniBossEntry;
            entity: MobData | CharacterData;
            eliteScale: number;
            cost: number;
        }>[] = [];
        for (const entry of arenaMiniBosses) {
            if (!allowsDifficulty(entry.difficulties, difficulty)) continue;
            const entity = findEntityForWave(entry.entityType, entry.entityId, mobs, characters);
            if (!entity) continue;
            const eliteScale = entry.scale ?? SURVIVAL_MINI_BOSS_STAT_SCALE;
            const cost = Math.max(1, Math.round(miniBossDanger(entry, entity) * eliteScale));
            if (cost > remaining) continue;
            candidates.push({ value: { entry, entity, eliteScale, cost }, weight: entry.weight });
        }

        const picked = pickWeighted(candidates, random);
        if (picked) {
            const { entry, entity, eliteScale, cost } = picked;
            remaining = Math.max(0, remaining - cost);
            if (entry.entityType === 'mob') eliteMobId = entry.entityId;
            miniBossMember = {
                entityId: entry.entityId,
                entityType: entry.entityType,
                line: 'front',
                stats: applyArenaStatModifiers(
                    scaledStats(entity.base_stats, scale * eliteScale, tuning.enemyStatMultiplier),
                    enemyStatModifiers,
                ),
            };
        }
    }

    // The elite never repeats as a normal filler on the same wave.
    const fillerPool = eliteMobId === null
        ? pool
        : pool.filter((option) => option.mob.id !== eliteMobId);
    const picks: WaveMobOption[] = [];
    while (remaining > 0) {
        const option = pickWaveMob(fillerPool, remaining, random);
        if (!option) break;
        picks.push(option);
        remaining -= option.danger;
    }

    const totalEnemies = picks.length + (miniBossMember ? 1 : 0);
    const fieldSlots = Math.min(totalEnemies, MAX_UNITS_PER_LINE * 2);
    const fieldLines = assignFieldLines(fieldSlots, miniBossMember !== null, random);
    const enemies: CombatEncounterMember[] = [];

    for (let index = 0; index < totalEnemies; index += 1) {
        if (index === 0 && miniBossMember) {
            enemies.push(miniBossMember);
            continue;
        }

        const option = picks[miniBossMember ? index - 1 : index];
        if (!option) break;

        if (index < fieldSlots) {
            const line = fieldLines[index] ?? 'front';
            enemies.push(memberOf(
                option.mob,
                line,
                scale,
                undefined,
                tuning.enemyStatMultiplier,
                enemyStatModifiers,
            ));
        } else {
            const holdLane = 1 + Math.floor((index - fieldSlots) / MAX_UNITS_PER_LINE);
            enemies.push(memberOf(
                option.mob,
                'rear',
                scale,
                holdLane,
                tuning.enemyStatMultiplier,
                enemyStatModifiers,
            ));
        }
    }

    if (enemies.length === 0) {
        const cheapest = fillerPool.length > 0
            ? fillerPool.reduce((best, option) => (
                option.danger < best.danger
                || (option.danger === best.danger && option.mob.id.localeCompare(best.mob.id) < 0)
                    ? option
                    : best
            ))
            : null;
        const fallback = cheapest?.mob ?? mobs[0];
        if (fallback) {
            enemies.push(memberOf(
                fallback,
                'front',
                scale,
                undefined,
                tuning.enemyStatMultiplier,
                enemyStatModifiers,
            ));
        }
    }

    return {
        id: `survival_round_${safeRound}`,
        name,
        allies,
        enemies,
    };
}
/** Coins a cleared wave pays from its round base plus one per enemy laid. */
export function survivalVictoryIncome(enemiesDefeated: number): number {
    return SURVIVAL_ROUND_INCOME
        + Math.max(0, Math.round(enemiesDefeated)) * SURVIVAL_ENEMY_INCOME;
}

/**
 * The run after clearing one wave: Arthur's health, every deployed recruit's
 * remaining health, coins and whatever is left in the bag carry; everything
 * else resets. A full-health recruit is dropped from `memberHp` so it reads as
 * untouched. A fallen recruit is removed from `team` and stays at `0` health in
 * `memberHp` — it is not auto-rested or healed and its rest price is not
 * charged; it only returns through a paid rest. Every surviving roster member
 * recovers at the end of the round: participants recover a share of max HP and
 * members who sat out recover more; fallen recruits stay at zero. The purse gains the fight's
 * gold coins, the wave income when the caller reports the enemy count, and the
 * round's bonus when it was a mini boss or a boss. The arena/caveat coin
 * multiplier applies only to those earned rewards, never to the carried purse
 * or the fight's loot. Clearing a boss round may also drop one Vetus tome
 * chosen by the caller for a branch still left to learn. Bought offers unlock
 * because the next round rotates the shelf.
 */
export function resolveSurvivalVictory(
    run: SurvivalRun,
    state: CombatState,
    round: number,
    inventory: EntityInventoryState = run.inventory,
    enemiesDefeated?: number,
    vetusBookDropId?: string | null,
    coinMultiplier = 1,
    recovery: SurvivalRoundRecoveryContext = {},
): SurvivalRun {
    const arthur = state.units.find((unit) => (
        unit.side === 'allies' && unit.entityId === SURVIVAL_CHARACTER_ID
    ));
    const nextInventory = { ...inventory };
    if (survivalRoundKind(round) === 'boss' && vetusBookDropId) {
        addItem(nextInventory, vetusBookDropId, 1);
    }

    // `buildUnits` gives each deployed ally a deterministic id from its line,
    // slot and entity id; rebuilding the same ids maps surviving recruits back
    // to their roster uids (duplicates included) without relying on entity ids.
    const roster = new Map(run.roster.map((entry) => [entry.uid, entry]));
    const expectedAllies: Array<{ entry: SurvivalRosterEntry; line: SurvivalLine }> = [];
    for (const slot of run.team) {
        const entry = roster.get(slot.uid);
        if (entry) expectedAllies.push({ entry, line: slot.line });
    }
    const arthurResting = (run.resting ?? []).includes(SURVIVAL_ARTHUR_UID);
    if (
        !arthurResting
        && !expectedAllies.some(({ entry }) => isSurvivalArthur(entry.entityType, entry.entityId))
    ) {
        expectedAllies.unshift({
            entry: {
                uid: SURVIVAL_ARTHUR_UID,
                entityType: 'character',
                entityId: SURVIVAL_CHARACTER_ID,
            },
            line: 'front',
        });
    }
    const lineSlots: Record<SurvivalLine, number> = { front: 0, rear: 0 };
    const allyByUnitId = new Map<string, SurvivalRosterEntry>();
    for (const { entry, line } of expectedAllies) {
        const slot = lineSlots[line];
        lineSlots[line] += 1;
        allyByUnitId.set(`allies_${line}_${slot}_${entry.entityId}`, entry);
    }

    const participants = new Set(expectedAllies.map(({ entry }) => entry.uid));
    const allyUnitByUid = new Map<string, CombatUnit>();
    for (const unit of state.units) {
        if (unit.side !== 'allies') continue;
        if (isSurvivalArthur(unit.entityType, unit.entityId)) continue;
        const entry = allyByUnitId.get(unit.id);
        if (!entry || allyUnitByUid.has(entry.uid)) continue;
        allyUnitByUid.set(entry.uid, unit);
    }

    const restored = restoreRestingToTeam(run);
    let team = restored.team;
    const memberHp = { ...(run.memberHp ?? {}) };
    for (const entry of run.roster) {
        if (isSurvivalArthur(entry.entityType, entry.entityId)) continue;
        const unit = allyUnitByUid.get(entry.uid);
        // A unit taken out by a flee-below-HP effect keeps positive HP, so the
        // status decides as much as the health pool.
        if (unit && (unit.currentHp <= 0 || (unit.status !== undefined && unit.status !== 'alive'))) {
            team = team.filter((slot) => slot.uid !== entry.uid);
            memberHp[entry.uid] = 0;
            continue;
        }
        const stored = run.memberHp?.[entry.uid];
        // A fallen member stays dead until a paid rest revives it.
        if (!unit && typeof stored === 'number' && Number.isFinite(stored) && stored <= 0) continue;

        let maxHp: number | undefined;
        if (unit) {
            maxHp = Math.max(1, Math.round(unit.stats.maxHp));
        } else {
            const rawMax = recovery.memberMaxHp?.[entry.uid];
            if (typeof rawMax === 'number' && Number.isFinite(rawMax) && rawMax > 0) {
                maxHp = Math.max(1, Math.round(rawMax));
            }
        }
        if (maxHp === undefined) continue;

        const currentHp = unit
            ? Math.min(maxHp, Math.max(1, Math.round(unit.currentHp)))
            : typeof stored === 'number' && Number.isFinite(stored)
                ? Math.min(maxHp, Math.max(1, Math.round(stored)))
                : maxHp;
        const healed = survivalRecoveredHp(currentHp, maxHp, participants.has(entry.uid));
        if (healed >= maxHp) delete memberHp[entry.uid];
        else memberHp[entry.uid] = healed;
    }

    let nextArthurHp = run.hp;
    let nextArthurMaxHp = run.maxHp;
    if (arthur) {
        const maxHp = Math.max(1, Math.round(arthur.stats.maxHp));
        const currentHp = Math.min(maxHp, Math.max(1, Math.round(arthur.currentHp)));
        nextArthurHp = survivalRecoveredHp(currentHp, maxHp, true);
        nextArthurMaxHp = maxHp;
    } else if (run.hp !== null && Number.isFinite(run.hp)) {
        const maxHp = Math.max(1, Math.round(
            run.maxHp > 0 ? run.maxHp : (recovery.arthurMaxHp ?? 1),
        ));
        nextArthurHp = survivalRecoveredHp(run.hp, maxHp, false);
        if (run.maxHp <= 0) nextArthurMaxHp = maxHp;
    }

    const baseReward = survivalRoundReward(round)
        + (enemiesDefeated === undefined ? 0 : survivalVictoryIncome(enemiesDefeated));
    const multiplier = Number.isFinite(coinMultiplier) ? coinMultiplier : 1;
    const reward = Math.max(0, Math.round(baseReward * multiplier));
    const earned = run.coins + countGoldCoins(state) + reward;

    return {
        ...run,
        round: round + 1,
        hp: nextArthurHp,
        maxHp: nextArthurMaxHp,
        memberHp,
        team,
        resting: [],
        coins: Math.max(0, earned),
        inventory: nextInventory,
        purchased: [],
        bestRound: Math.max(run.bestRound, round),
        active: true,
        bossesDefeated: runBossesDefeated(run) + (survivalRoundKind(round) === 'boss' ? 1 : 0),
    };
}

/** The run after a defeat: the best round is kept and the next run starts fresh. */
export function resolveSurvivalDefeat(run: SurvivalRun, round: number): SurvivalRun {
    return {
        ...createDefaultSurvivalRun(),
        bestRound: Math.max(run.bestRound, round),
    };
}

/**
 * The save after a defeat: the next run starts from a fresh seed and a reset
 * progression, so every run rolls new Arthur stats, waves, shelves and combat
 * streams. Only the chronicle identity and its best round survive.
 */
export function resolveSurvivalDefeatSave(
    save: SaveData,
    round: number,
    nextSeed: number = createRandomSeed(),
): SaveData {
    return {
        ...save,
        seed: nextSeed >>> 0,
        progression: createDefaultProgression(),
        protagonist: resetProtagonistProgress(save.protagonist),
        survival: resolveSurvivalDefeat(save.survival, round),
    };
}
