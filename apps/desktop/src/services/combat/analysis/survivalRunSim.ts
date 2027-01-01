/**
 * Survival Run Sim — an AI player walks the endless Survival mode one wave at a
 * time using the real `survivalModel` rules, the real combat service and the
 * real progression service.
 *
 * The simulator plays the player's side (market choices, skill points, item
 * usage) with a deterministic heuristic policy and fights every wave through
 * `runHeadlessCombat`. It exists to answer two questions:
 *
 * - how far does the AI get before Arthur falls?
 * - which lever (companions, XP, coins, round scaling, player damage by
 *   difficulty) moves that distance the most?
 *
 * Every lever is an option on the simulation, not a change to the live rules.
 */

import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAiCandidates } from '@/services/combat/ai/aiCandidates';
import { decideCombatAction } from '@/services/combat/ai/aiDecider';
import { expectedDamageFor } from '@/services/combat/ai/aiImpacts';
import {
    requestFromCandidate,
    utilityAiPolicy,
} from '@/services/combat/ai/training/baselinePolicies';
import { resetHeadlessSessions, runHeadlessCombat } from '@/services/combat/ai/training/headlessRunner';
import { createSeededCombatRandom } from '@/services/combat/ai/training/seededRandom';
import { buildCombatStats } from '@/services/combat/unitFactory';
import { getAllCharactersData, getAllMobsData } from '@/services/entityService';
import { getItemDefinition, loadItemCatalogue } from '@/services/inventory/itemService';
import {
    canImproveStat,
    defeatedEnemyExperience,
    gainExperience,
    improveStat,
    progressionStatOverlay,
    progressionUpgradeCount,
    statUpgradeCost,
} from '@/services/progressionService';
import { loadSurvivalMarket } from '@/services/survival/marketService';
import {
    createDefaultProgression,
    PLAYER_STAT_ORDER,
} from '@/constants/ProgressionConstants';
import type { Difficulty } from '@/constants/DifficultyConstants';
import type { AllyControl } from '@/constants/AllyControlConstants';
import {
    SURVIVAL_DIFFICULTY_TUNING,
    SURVIVAL_ENEMY_INCOME,
    SURVIVAL_ROUND_INCOME,
    SURVIVAL_STARTING_COINS,
    SURVIVAL_XP_MULTIPLIER,
    createDefaultSurvivalRun,
    survivalRestCost,
} from '@/constants/SurvivalConstants';
import {
    raiseSurvivalMaxHp,
    restSurvivalMembers,
    runBossesDefeated,
    restoreRestingToTeam,
    survivalMemberCurrentHp,
    survivalCurrentHp,
    survivalMaxHp,
    survivalRoundHour,
    survivalRoundKind,
    createSurvivalEncounter,
    resolveSurvivalVictory,
    resolveSurvivalDefeat,
    survivalShopStock,
    buySurvivalItem,
    openSurvivalPack,
    setSurvivalTeamSlot,
    markSurvivalOfferPurchased,
    isSurvivalArthur,
    isSurvivalOfferPurchased,
    survivalAmmoInventories,
    survivalPackPool,
    rollSurvivalArthurStats,
    survivalRecruitNextUpgradeCost,
    survivalRecruitStatOverlay,
    upgradeSurvivalRecruit,
} from '@/pages/title_menu/survival/survivalModel';
import type {
    SurvivalMarketOffer,
    SurvivalPackEntity,
} from '@/pages/title_menu/survival/survivalModel';
import type {
    SurvivalMarketConfig,
    SurvivalRun,
} from '@/types/SurvivalType';
import type { AiCandidate } from '@/types/AiType';
import type {
    AiGeneratedUnitSpec,
    AiHeadlessActionPolicy,
    AiPolicyObservation,
    AiTrainingScenario,
    AiTurnHistoryEntry,
} from '@/types/AiTrainingType';
import type {
    CombatActionRequest,
    CombatEncounter,
    CombatEncounterMember,
    CombatLine,
    CombatStats,
    CombatUnit,
} from '@/types/CombatType';
import type { CharacterData, MobData } from '@/types/EntityDataType';
import type { EntityInventoryState, ItemDefinition } from '@/types/InventoryType';
import type { PlayerProgression } from '@/types/ProgressionType';
import type { PlayerStatKey } from '@/types/ProgressionType';

type Side = 'allies' | 'enemies';
type Line = CombatLine;

const ANALYSIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const ENTITY_IMAGE_ROOT = path.resolve(ANALYSIS_DIR, '../../../../public/images/entities');

const DEFAULT_MAX_ROUND = 80;
// The live game has no turn cap; 300 steps is only ~20 rounds for a full 6v10
// fight, so a generous cap avoids classifying large-team losses as stalls.
const DEFAULT_MAX_TURNS = 2000;
const HEAL_THRESHOLD = 0.55;
const RECRUIT_PACK_ID = 'recruit';
const SUPPLY_PACK_ID = 'supply';
const ITEM_BUY_PRIORITY: readonly string[] = [
    'mega_hp_potion',
    'team_hp_potion',
    'hp_potion_plus',
    'elixir',
    'hp_potion',
    'phoenix_feather',
];

export interface SurvivalUnitTrace {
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
    defeatedRound: number | null;
    damageDealt: number;
    damageTaken: number;
    healingDone: number;
    healingReceived: number;
    actions: number;
    items: number;
    actionCounts: Record<string, number>;
}

export interface SurvivalPurchaseTrace {
    round: number;
    kind: 'item' | 'pack' | 'heal' | 'upgrade';
    id: string;
    price: number;
    prizeKind?: 'item' | 'entity';
    prizeId?: string;
}

export interface SurvivalMarketTrace {
    round: number;
    coinsBefore: number;
    coinsAfter: number;
    spent: number;
    hpPctBefore: number;
    hpPctAfter: number;
    teamSizeBefore: number;
    teamSizeAfter: number;
    rosterSize: number;
    upgrades: number;
    skillPoints: number;
    offers: string[];
    purchases: SurvivalPurchaseTrace[];
    healCount: number;
    recruitOffered: boolean;
}

export interface SurvivalRoundTrace {
    round: number;
    kind: 'normal' | 'miniBoss' | 'boss';
    hour: number;
    scale: number;
    teamSize: number;
    rosterSize: number;
    upgrades: number;
    hpBefore: number;
    maxHp: number;
    hpPctBefore: number;
    coinsBefore: number;
    enemyCount: number;
    enemyNames: string[];
    enemyIds: string[];
    outcome: 'win' | 'defeat' | 'stall';
    stopReason: string;
    combatRounds: number;
    damageDealt: number;
    damageTaken: number;
    healingDone: number;
    potionsUsed: number;
    xpGained: number;
    skillPointsGained: number;
    arthurFell: boolean;
    market?: SurvivalMarketTrace;
    units: SurvivalUnitTrace[];
    actionCounts: Record<string, number>;
}

export interface SurvivalRunTrace {
    seed: number;
    difficulty: Difficulty;
    armId: string;
    armLabel: string;
    endRound: number;
    roundsCleared: number;
    endReason: 'defeat' | 'stall' | 'maxRound';
    reachedMiniBoss: boolean;
    reachedBoss: boolean;
    bossWon: boolean;
    finalTeamSize: number;
    maxTeamSize: number;
    upgrades: number;
    skillPointsSpent: number;
    xpTotal: number;
    xpMultiplier: number;
    coinMultiplier: number;
    coinsEarned: number;
    coinsSpent: number;
    coinsLeft: number;
    recruitPacks: number;
    supplyPacks: number;
    itemsBought: number;
    healsBought: number;
    recruitedEntities: string[];
    totalBattleRounds: number;
    totalDamageDealt: number;
    totalDamageTaken: number;
    totalHealingDone: number;
    finalHpPct: number;
    rounds: SurvivalRoundTrace[];
}

export interface SurvivalSimOptions {
    seed: number;
    difficulty: Difficulty;
    armId?: string;
    armLabel?: string;
    maxRound?: number;
    maxTurns?: number;
    xpMultiplier?: number;
    coinMultiplier?: number;
    startingCoins?: number;
    recruitPackPrice?: number;
    playerDamageByDifficulty?: Partial<Record<Difficulty, number>>;
    roundScaling?: number;
    enemyStatsMultiplier?: number;
    arthurStatMultiplier?: number;
    enemyCountCap?: number;
    coinsPerRound?: number;
    coinsPerEnemy?: number;
    fullHeal?: boolean;
    log?: (line: string) => void;
}

export interface SurvivalArm {
    id: string;
    label: string;
    xpMultiplier?: number;
    coinMultiplier?: number;
    startingCoins?: number;
    recruitPackPrice?: number;
    playerDamageByDifficulty?: Partial<Record<Difficulty, number>>;
    roundScaling?: number;
    enemyStatsMultiplier?: number;
    arthurStatMultiplier?: number;
    enemyCountCap?: number;
    coinsPerRound?: number;
    coinsPerEnemy?: number;
    fullHeal?: boolean;
}

/** The comparison set run by default. All values are simulation-only levers. */
export const DEFAULT_SURVIVAL_ARMS: readonly SurvivalArm[] = [
    { id: 'baseline', label: 'regras atuais (pacote inicial aplicado)' },
    { id: 'xp8', label: 'XP x8 (dobro do atual x4)', xpMultiplier: SURVIVAL_XP_MULTIPLIER * 2 },
    { id: 'income10', label: '+10 moedas por rodada (total 10 + 1/inimigo)', coinsPerRound: 10 },
    { id: 'enemy_income2', label: '+2 moedas por inimigo', coinsPerEnemy: 2 },
    { id: 'no_income', label: 'sem renda de rodada', coinsPerRound: 0, coinsPerEnemy: 0 },
    { id: 'start_coins', label: 'começa com 20 moedas', startingCoins: 20 },
    { id: 'arthur_25', label: 'Arthur +25% adicional', arthurStatMultiplier: 1.25 },
    { id: 'enemies_weaker', label: 'inimigos com 90% dos stats atuais', enemyStatsMultiplier: 0.9 },
    { id: 'round_03', label: 'escala inimiga 3% por rodada', roundScaling: 0.03 },
    { id: 'round_08', label: 'escala inimiga 8% por rodada', roundScaling: 0.08 },
    {
        id: 'favor_player',
        label: 'dano do jogador por dificuldade (fácil 1.5, normal 1.25, difícil 1)',
        playerDamageByDifficulty: { easy: 1.5, normal: 1.25, hard: 1, hardcore: 1 },
    },
];

export interface SurvivalContext {
    characters: CharacterData[];
    mobs: MobData[];
    waveMobs: MobData[];
    bossCharacters: CharacterData[];
    arthur: CharacterData;
    charactersById: Map<string, CharacterData>;
    mobsById: Map<string, MobData>;
    catalogue: ItemDefinition[];
    catalogueById: Map<string, ItemDefinition>;
    packPool: SurvivalPackEntity[];
    recruitInventories: Record<string, EntityInventoryState>;
    market: SurvivalMarketConfig;
    imageRoot: string;
}

function hasSprite(entityType: 'character' | 'mob', id: string, imageRoot = ENTITY_IMAGE_ROOT): boolean {
    return existsSync(path.join(imageRoot, entityType === 'character' ? 'characters' : 'mobs', id));
}

export async function loadSurvivalContext(): Promise<SurvivalContext> {
    const characters = await getAllCharactersData();
    const mobs = await getAllMobsData();
    const arthur = characters.find((character) => character.id === 'arthur');
    if (!arthur) throw new Error('[survivalRunSim] arthur is missing');
    const waveMobs = mobs.filter((mob) => hasSprite('mob', mob.id));
    const bossCharacters = characters.filter(
        (character) => character.id !== 'arthur' && hasSprite('character', character.id),
    );
    const catalogue = [...loadItemCatalogue().values()];
    return {
        characters,
        mobs,
        waveMobs,
        bossCharacters,
        arthur,
        charactersById: new Map(characters.map((character) => [character.id, character])),
        mobsById: new Map(mobs.map((mob) => [mob.id, mob])),
        catalogue,
        catalogueById: new Map(catalogue.map((item) => [item.id, item])),
        packPool: survivalPackPool(characters, waveMobs),
        recruitInventories: await survivalAmmoInventories(characters, mobs),
        market: loadSurvivalMarket(),
        imageRoot: ENTITY_IMAGE_ROOT,
    };
}

export function hasEntitySprite(entityType: 'character' | 'mob', id: string, imageRoot?: string): boolean {
    return hasSprite(entityType, id, imageRoot);
}

function marketWithOverrides(
    market: SurvivalMarketConfig,
    price: number | undefined,
): SurvivalMarketConfig {
    if (price === undefined) return market;
    return {
        ...market,
        packs: market.packs.map((pack) => (
            pack.id === RECRUIT_PACK_ID ? { ...pack, price: Math.max(0, Math.round(price)) } : pack
        )),
    };
}

function scaleBaseStats(
    base: CharacterData['base_stats'],
    factor: number,
): CharacterData['base_stats'] {
    if (factor === 1) return base;
    return {
        hp: Math.max(1, Math.round(base.hp * factor)),
        mana: Math.max(0, Math.round(base.mana * factor)),
        stamina: Math.max(0, Math.round(base.stamina * factor)),
        physical_attack: Math.max(0, Math.round(base.physical_attack * factor)),
        magical_attack: Math.max(0, Math.round(base.magical_attack * factor)),
        physical_defense: Math.max(0, Math.round(base.physical_defense * factor)),
        magical_defense: Math.max(0, Math.round(base.magical_defense * factor)),
        speed: Math.max(0, Math.round(base.speed * factor)),
    };
}

const ENEMY_STAT_FIELDS: readonly (keyof CombatStats)[] = [
    'maxHp',
    'maxMana',
    'maxStamina',
    'physicalAttack',
    'magicalAttack',
    'physicalDefense',
    'magicalDefense',
    'speed',
];

function scaleEncounterEnemies(
    encounter: CombatEncounter,
    factor: number,
): CombatEncounter {
    if (factor === 1) return encounter;
    return {
        ...encounter,
        enemies: encounter.enemies.map((member) => {
            if (!member.stats) return member;
            const stats: Partial<CombatStats> = { ...member.stats };
            for (const field of ENEMY_STAT_FIELDS) {
                const value = stats[field];
                if (typeof value === 'number') {
                    const min = field === 'maxHp' || field === 'physicalDefense' || field === 'magicalDefense' || field === 'speed' ? 1 : 0;
                    stats[field] = Math.max(min, Math.round(value * factor));
                }
            }
            return { ...member, stats };
        }),
    };
}

/** Survival's overlay uses startScale 1 over the rolled base stats. */
function arthurOverlay(
    base: CharacterData['base_stats'],
    bonuses: PlayerProgression['statBonuses'],
): Partial<CombatStats> {
    return progressionStatOverlay(base, bonuses, 1);
}

function recruitOverlays(
    run: SurvivalRun,
    context: SurvivalContext,
): Record<string, Partial<CombatStats>> {
    const overlays: Record<string, Partial<CombatStats>> = {};
    for (const entry of run.roster) {
        if (entry.entityType === 'character' && entry.entityId === 'arthur') continue;
        const upgrades = entry.upgrades ?? 0;
        if (upgrades <= 0) continue;
        const entity = entry.entityType === 'character'
            ? context.charactersById.get(entry.entityId)
            : context.mobsById.get(entry.entityId);
        if (!entity) continue;
        overlays[entry.uid] = survivalRecruitStatOverlay(entity.base_stats, upgrades);
    }
    return overlays;
}

function recruitMaxHpMap(
    run: SurvivalRun,
    context: SurvivalContext,
): Record<string, number> {
    const maximums: Record<string, number> = {};
    for (const entry of run.roster) {
        if (isSurvivalArthur(entry.entityType, entry.entityId)) continue;
        const entity = entry.entityType === 'character'
            ? context.charactersById.get(entry.entityId)
            : context.mobsById.get(entry.entityId);
        if (!entity) continue;
        const overlay = survivalRecruitStatOverlay(entity.base_stats, entry.upgrades ?? 0);
        if (typeof overlay.maxHp === 'number' && overlay.maxHp > 0) {
            maximums[entry.uid] = Math.max(1, Math.round(overlay.maxHp));
        }
    }
    return maximums;
}

function spendSkillPoints(
    run: SurvivalRun,
    progression: PlayerProgression,
    rolledBase: CharacterData['base_stats'],
): { run: SurvivalRun; progression: PlayerProgression; skillPointsSpent: number } {
    let currentRun = run;
    let currentProgression = progression;
    let skillPointsSpent = 0;
    let guard = 0;

    while (guard < 200) {
        guard += 1;
        let chosen: PlayerStatKey | null = null;
        let chosenCost = Number.POSITIVE_INFINITY;
        for (const stat of PLAYER_STAT_ORDER) {
            if (!canImproveStat(currentProgression, stat, rolledBase)) continue;
            const cost = statUpgradeCost(currentProgression, stat, rolledBase);
            if (cost < chosenCost) {
                chosen = stat;
                chosenCost = cost;
            }
        }
        if (!chosen) break;

        const oldMaxHp = Math.max(1, arthurOverlay(rolledBase, currentProgression.statBonuses).maxHp ?? 1);
        const improved = improveStat(currentProgression, chosen, rolledBase);
        if (!improved.improved) break;
        currentProgression = improved.progression;
        skillPointsSpent += improved.cost;
        if (chosen === 'maxHp') {
            const newMaxHp = Math.max(1, arthurOverlay(rolledBase, currentProgression.statBonuses).maxHp ?? 1);
            currentRun = raiseSurvivalMaxHp(currentRun, newMaxHp - oldMaxHp, oldMaxHp);
        }
    }

    return { run: currentRun, progression: currentProgression, skillPointsSpent };
}

function subtractInventory(
    inventory: Readonly<Record<string, number>>,
    uses: Readonly<Record<string, number>>,
): Record<string, number> {
    const remaining: Record<string, number> = {};
    for (const [itemId, quantity] of Object.entries(inventory)) {
        const left = quantity - (uses[itemId] ?? 0);
        if (left > 0) remaining[itemId] = left;
    }
    return remaining;
}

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

function candidateUnits(observation: AiPolicyObservation, candidate: AiCandidate): CombatUnit[] {
    const byId = new Map(observation.context.state.units.map((unit) => [unit.id, unit]));
    return candidate.targetIds
        .map((id) => byId.get(id))
        .filter((unit): unit is CombatUnit => unit !== undefined);
}

/** Same bag policy as the campaign run sim, with the shared stock reserved per battle. */
function createSurvivalPolicy(
    stock: Readonly<Record<string, number>>,
    used: Record<string, number>,
): AiHeadlessActionPolicy {
    return {
        selectAction(observation: AiPolicyObservation): CombatActionRequest | null {
            const { context } = observation;
            const actor = context.actor;
            if (actor.side !== 'allies') return utilityAiPolicy.selectAction(observation);
            if (actor.status !== 'alive') return utilityAiPolicy.selectAction(observation);

            // Survival waves are fought to the last body: the HUD hides flee.
            // Remove the flee preview so the AI never picks it in headless sims.
            const decisionContext = context.previews.some((preview) => preview.action.kind === 'flee')
                ? { ...context, previews: context.previews.filter((preview) => preview.action.kind !== 'flee') }
                : context;
            const candidates = buildAiCandidates(decisionContext);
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

            const hasHeal = decisionContext.previews.some((preview) => preview.usable && preview.action.heals);
            if (!hasHeal) {
                const injured = allies.filter(
                    (unit) => unit.currentHp / Math.max(1, unit.stats.maxHp) < 0.45,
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
                        const score = effective - Math.max(0, raw - effective) * 0.25;
                        if (!best || score > best.score) best = { candidate, score };
                    }
                    if (best) return reserve(best.candidate);
                }
            }

            const enemyIds = new Set(
                context.state.units
                    .filter((unit) => unit.side !== actor.side && unit.status === 'alive')
                    .map((unit) => unit.id),
            );
            let bestAttack: { candidate: AiCandidate; score: number } | null = null;
            for (const candidate of candidates) {
                if (!candidate.action.dealsDamage) continue;
                let score = 0;
                for (const target of candidateUnits(observation, candidate)) {
                    if (!enemyIds.has(target.id)) continue;
                    const damage = expectedDamageFor(decisionContext, candidate.action, target);
                    if (damage <= 0) continue;
                    score += Math.min(damage, target.currentHp) + (damage / Math.max(1, target.stats.maxHp)) * 100;
                    if (damage >= target.currentHp) score += 1000;
                }
                if (score > 0 && (!bestAttack || score > bestAttack.score)) bestAttack = { candidate, score };
            }
            if (bestAttack) return reserve(bestAttack.candidate);

            const decision = decideCombatAction(decisionContext);
            const request = decision.request;
            if (!request) return null;
            if (request.itemId && !isPotionAvailable(stock, used, request.itemId)) {
                return decideCombatAction({ ...decisionContext, inventory: undefined }).request;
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

function healingItemCount(
    inventory: Readonly<Record<string, number>>,
    catalogueById: ReadonlyMap<string, ItemDefinition>,
): number {
    let total = 0;
    for (const [itemId, quantity] of Object.entries(inventory)) {
        const item = catalogueById.get(itemId);
        if (!item) continue;
        const restoresHp = item.effects.some((effect) => (
            (effect.type === 'restore' && effect.resource === 'hp')
            || (effect.type === 'restore_percent' && effect.resource === 'hp')
            || effect.type === 'revive'
        ));
        if (restoresHp) total += quantity;
    }
    return total;
}

function unitTotals(
    units: readonly CombatUnit[],
    history: readonly AiTurnHistoryEntry[],
): SurvivalUnitTrace[] {
    const traces = new Map<string, SurvivalUnitTrace>();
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

function damageTotals(traces: readonly SurvivalUnitTrace[]): { dealt: number; taken: number; healing: number } {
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

function aggregateActions(traces: readonly SurvivalUnitTrace[]): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const trace of traces) {
        for (const [action, count] of Object.entries(trace.actionCounts)) {
            counts[action] = (counts[action] ?? 0) + count;
        }
    }
    return counts;
}

interface ScenarioBuildResult {
    scenario: AiTrainingScenario;
    protagonistId: string | null;
}

function buildScenario(
    round: number,
    encounter: CombatEncounter,
    context: SurvivalContext,
    seed: number,
    maxTurns: number,
    playerDamageMultiplier: number,
): ScenarioBuildResult {
    const units: AiGeneratedUnitSpec[] = [];
    let protagonistId: string | null = null;

    const addSide = (members: readonly CombatEncounterMember[], side: Side): void => {
        const lineCounts: Record<Line, number> = { front: 0, rear: 0 };
        for (const member of members) {
            if (member.hold !== undefined) continue;
            const entity = member.entityType === 'character'
                ? context.charactersById.get(member.entityId)
                : context.mobsById.get(member.entityId);
            if (!entity) throw new Error(`[survivalRunSim] unknown ${member.entityType} ${member.entityId}`);
            const line = member.line;
            const slot = lineCounts[line];
            lineCounts[line] += 1;
            const isArthur = side === 'allies' && member.entityType === 'character' && member.entityId === 'arthur';
            const base = buildCombatStats(entity);
            let merged: CombatStats = { ...base, ...(member.stats ?? {}) };
            if (side === 'allies' && playerDamageMultiplier !== 1) {
                merged.physicalAttack = Math.max(1, Math.round(merged.physicalAttack * playerDamageMultiplier));
                merged.magicalAttack = Math.max(1, Math.round(merged.magicalAttack * playerDamageMultiplier));
            }
            const key = `${side}_${member.entityId}_${line}_${slot}`;
            if (isArthur) protagonistId = key;
            units.push({
                key,
                entityId: member.entityId,
                entityType: member.entityType,
                side,
                line,
                slot,
                isPlayerControlled: side === 'allies' ? (member.isPlayerControlled ?? true) : false,
                isProtagonist: isArthur,
                stats: merged,
            });
        }
    };

    addSide(encounter.allies, 'allies');
    addSide(encounter.enemies, 'enemies');

    return {
        protagonistId,
        scenario: {
            id: `survival_${seed}_${round}`,
            seed,
            split: 'test',
            encounter: {
                ...encounter,
                // The scenario units own the effective stats; keep the member
                // payloads so Arthur's inventory and current HP survive.
                allies: encounter.allies,
                enemies: encounter.enemies,
            },
            units,
            formation: 'mixed',
            expectedRounds: 12,
            maxTurns,
        },
    };
}

interface MarketResult {
    run: SurvivalRun;
    progression: PlayerProgression;
    trace: SurvivalMarketTrace;
    recruitedEntities: string[];
    recruitPacks: number;
    supplyPacks: number;
    itemsBought: number;
    healsBought: number;
    coinsEarned?: number;
    coinsSpent: number;
    skillPointsSpent: number;
}

function placeUnplacedRecruits(run: SurvivalRun): SurvivalRun {
    let current = run;
    for (const entry of current.roster) {
        if (current.team.some((slot) => slot.uid === entry.uid)) continue;
        const frontCount = current.team.filter((slot) => slot.line === 'front').length;
        const rearCount = current.team.filter((slot) => slot.line === 'rear').length;
        const line = frontCount < 3 ? 'front' : rearCount < 3 ? 'rear' : null;
        if (!line) break;
        current = setSurvivalTeamSlot(current, entry.uid, line);
    }
    return current;
}

function runMarket(
    inputRun: SurvivalRun,
    inputProgression: PlayerProgression,
    context: SurvivalContext,
    options: {
        seed: number;
        market: SurvivalMarketConfig;
        mediaRollBase: CharacterData['base_stats'];
        fullHeal: boolean;
    },
): MarketResult {
    const purchases: SurvivalPurchaseTrace[] = [];
    const recruitedEntities: string[] = [];
    let recruitPacks = 0;
    let supplyPacks = 0;
    let itemsBought = 0;
    let healsBought = 0;
    let skillPointsSpent = 0;
    let coinsSpent = 0;

    const round = inputRun.round;
    const coinsBefore = inputRun.coins;
    const rolledOverlay = arthurOverlay(options.mediaRollBase, inputProgression.statBonuses);
    const fallbackMaxHp = Math.max(1, rolledOverlay.maxHp ?? 1);
    const hpBefore = survivalCurrentHp(inputRun, survivalMaxHp(inputRun, fallbackMaxHp));
    const maxHpBefore = Math.max(1, survivalMaxHp(inputRun, fallbackMaxHp));
    const hpPctBefore = hpBefore / maxHpBefore;
    const teamSizeBefore = inputRun.team.length;
    const offers = survivalShopStock(round, options.market, context.catalogue, context.packPool, options.seed);
    const offerKeys = offers.map((offer) => offer.key);

    let run = inputRun;
    let progression = inputProgression;

    const upgraded = spendSkillPoints(run, progression, options.mediaRollBase);
    run = upgraded.run;
    progression = upgraded.progression;
    skillPointsSpent += upgraded.skillPointsSpent;

    const currentMaxHp = (): number => {
        const overlay = arthurOverlay(options.mediaRollBase, progression.statBonuses);
        return Math.max(1, survivalMaxHp(run, Math.max(1, overlay.maxHp ?? 1)));
    };

    const markPurchased = (nextRun: SurvivalRun, key: string): SurvivalRun => (
        markSurvivalOfferPurchased(nextRun, key)
    );

    const buyOffer = (offer: SurvivalMarketOffer): boolean => {
        if (isSurvivalOfferPurchased(run, offer.key)) return false;
        if (offer.kind === 'item') {
            const next = buySurvivalItem(run, offer.item, offer.price);
            if (next === run) return false;
            coinsSpent += offer.price;
            run = markPurchased(next, offer.key);
            itemsBought += 1;
            purchases.push({ round, kind: 'item', id: offer.item.id, price: offer.price });
            return true;
        }
        const next = openSurvivalPack(
            run,
            offer.pack,
            context.packPool,
            context.catalogue,
            createSeededCombatRandom(`survival-pack:${options.seed}:${offer.pack.id}:${run.packPulls}`),
        );
        if (!next) return false;
        coinsSpent += offer.pack.price;
        run = markPurchased(next.run, offer.key);
        if (next.prize.kind === 'entity') {
            recruitedEntities.push(next.prize.entityId);
        }
        if (offer.pack.id === RECRUIT_PACK_ID) recruitPacks += 1;
        else if (offer.pack.id === SUPPLY_PACK_ID) supplyPacks += 1;
        purchases.push({
            round,
            kind: 'pack',
            id: offer.pack.id,
            price: offer.pack.price,
            prizeKind: next.prize.kind,
            prizeId: next.prize.kind === 'entity' ? next.prize.entityId : next.prize.itemId,
        });
        return true;
    };

    const canSpend = (price: number, reserve = 0): boolean => run.coins >= price && run.coins - price >= reserve;

    // 1. Prefer a companion while the team still has an empty place.
    const recruitOffer = offers.find(
        (offer): offer is Extract<SurvivalMarketOffer, { kind: 'pack' }> => (
            offer.kind === 'pack' && offer.pack.id === RECRUIT_PACK_ID
        ),
    );
    let boughtRecruit = false;
    if (recruitOffer && run.team.length < 6 && !isSurvivalOfferPurchased(run, recruitOffer.key) && run.coins >= recruitOffer.price) {
        boughtRecruit = buyOffer(recruitOffer);
    }

    // 2. Rest wounded members before spending on supplies when badly hurt.
    let healCount = 0;
    {
        let safety = 0;
        while (safety < 4) {
            safety += 1;
            const maxHp = currentMaxHp();
            const hp = survivalCurrentHp(run, maxHp);
            if (hp / maxHp >= HEAL_THRESHOLD) break;
            const restPrice = survivalRestCost(runBossesDefeated(run));
            const memberMaxHp = recruitMaxHpMap(run, context);
            const restUids = run.team.map((slot) => slot.uid).filter((uid) => {
                const entry = run.roster.find((candidate) => candidate.uid === uid);
                if (!entry) return false;
                const max = isSurvivalArthur(entry.entityType, entry.entityId)
                    ? maxHp
                    : memberMaxHp[uid];
                return typeof max === 'number'
                    && survivalMemberCurrentHp(run, uid, max) < max;
            });
            const next = options.fullHeal
                ? (run.coins >= restPrice
                    ? { ...run, coins: run.coins - restPrice, hp: maxHp }
                    : run)
                : (restUids.length > 0
                    ? restoreRestingToTeam(restSurvivalMembers(run, restUids, maxHp, memberMaxHp))
                    : run);
            if (next === run) break;
            const spent = Math.max(0, run.coins - next.coins);
            run = next;
            coinsSpent += spent;
            healsBought += 1;
            healCount += 1;
            purchases.push({ round, kind: 'heal', id: 'fountain', price: spent || restPrice });
        }
    }

    // 3. Buy useful supplies. While the team is incomplete, keep enough coins
    //    for the next recruit pack, but do not walk into a wave with no healing
    //    supply at all.
    const recruitPrice = options.market.packs.find((pack) => pack.id === RECRUIT_PACK_ID)?.price ?? 0;
    const reserve = run.team.length < 6 ? recruitPrice : 0;
    let changed = true;
    let guard = 0;
    while (changed && guard < 8) {
        changed = false;
        guard += 1;
        const emergencySupply = healingItemCount(run.inventory, context.catalogueById) === 0;
        const supplyPack = offers.find(
            (offer): offer is Extract<SurvivalMarketOffer, { kind: 'pack' }> => (
                offer.kind === 'pack' && offer.pack.id === SUPPLY_PACK_ID
            ),
        );
        if (
            supplyPack
            && !isSurvivalOfferPurchased(run, supplyPack.key)
            && healingItemCount(run.inventory, context.catalogueById) < 3
            && canSpend(supplyPack.price, reserve)
        ) {
            if (buyOffer(supplyPack)) changed = true;
        }
        for (const itemId of ITEM_BUY_PRIORITY) {
            const offer = offers.find(
                (candidate): candidate is Extract<SurvivalMarketOffer, { kind: 'item' }> => (
                    candidate.kind === 'item' && candidate.item.id === itemId
                ),
            );
            if (!offer) continue;
            if (isSurvivalOfferPurchased(run, offer.key)) continue;
            const affordable = canSpend(offer.price, reserve)
                || (emergencySupply && run.coins >= offer.price && (itemId === 'hp_potion' || itemId === 'hp_potion_plus'));
            if (!affordable) continue;
            if ((run.inventory[itemId] ?? 0) >= 3 && itemId !== 'phoenix_feather') continue;
            if (itemId === 'phoenix_feather' && (run.inventory[itemId] ?? 0) >= 1) continue;
            if (buyOffer(offer)) changed = true;
        }
        // Save coins for the next shelf once the team is incomplete.
        if (run.team.length < 6 && run.coins <= reserve && !boughtRecruit) break;
    }

    // 4. Spend surplus coins on recruiting stat upgrades, keeping a heal reserve.
    {
        let guard = 0;
        let changedUpgrade = true;
        while (changedUpgrade && guard < 300) {
            guard += 1;
            changedUpgrade = false;
            let best: { uid: string; cost: number; upgrades: number } | null = null;
            for (const entry of run.roster) {
                if (entry.entityType === 'character' && entry.entityId === 'arthur') continue;
                const upgrades = Math.max(0, Math.round(entry.upgrades ?? 0));
                const cost = survivalRecruitNextUpgradeCost(entry);
                if (run.coins - cost < survivalRestCost(runBossesDefeated(run))) continue;
                if (
                    !best
                    || cost < best.cost
                    || (cost === best.cost && upgrades < best.upgrades)
                ) {
                    best = { uid: entry.uid, cost, upgrades };
                }
            }
            if (!best) break;
            const next = upgradeSurvivalRecruit(run, best.uid);
            if (next === run) break;
            run = next;
            coinsSpent += best.cost;
            purchases.push({ round, kind: 'upgrade', id: best.uid, price: best.cost });
            changedUpgrade = true;
        }
    }

    run = placeUnplacedRecruits(run);

    const maxHpAfter = currentMaxHp();
    const hpAfter = survivalCurrentHp(run, maxHpAfter);
    const trace: SurvivalMarketTrace = {
        round,
        coinsBefore,
        coinsAfter: run.coins,
        spent: coinsSpent,
        hpPctBefore,
        hpPctAfter: hpAfter / Math.max(1, maxHpAfter),
        teamSizeBefore,
        teamSizeAfter: run.team.length,
        rosterSize: run.roster.length,
        upgrades: progressionUpgradeCount(progression),
        skillPoints: progression.skillPoints,
        offers: offerKeys,
        purchases,
        healCount,
        recruitOffered: recruitOffer !== undefined,
    };

    return {
        run,
        progression,
        trace,
        recruitedEntities,
        recruitPacks,
        supplyPacks,
        itemsBought,
        healsBought,
        coinsSpent,
        skillPointsSpent,
    };
}

function roundKindLabel(round: number): 'normal' | 'miniBoss' | 'boss' {
    return survivalRoundKind(round);
}

export async function runSurvivalRunSim(options: SurvivalSimOptions): Promise<SurvivalRunTrace> {
    const context = await loadSurvivalContext();
    return runSurvivalRunSimWithContext(options, context);
}

export function runSurvivalRunSimWithContext(
    options: SurvivalSimOptions,
    context: SurvivalContext,
): Promise<SurvivalRunTrace> {
    return simulateRun(options, context);
}

async function simulateRun(
    options: SurvivalSimOptions,
    context: SurvivalContext,
): Promise<SurvivalRunTrace> {
    const seed = options.seed >>> 0;
    const difficulty = options.difficulty;
    const maxRound = options.maxRound ?? DEFAULT_MAX_ROUND;
    const maxTurns = options.maxTurns ?? DEFAULT_MAX_TURNS;
    const xpMultiplier = options.xpMultiplier ?? SURVIVAL_XP_MULTIPLIER;
    const coinMultiplier = options.coinMultiplier ?? 1;
    const startingCoins = options.startingCoins ?? SURVIVAL_STARTING_COINS;
    const market = marketWithOverrides(
        context.market,
        options.recruitPackPrice,
    );
    const playerDamageMultiplier = options.playerDamageByDifficulty?.[difficulty] ?? 1;
    const tuning = SURVIVAL_DIFFICULTY_TUNING[difficulty] ?? SURVIVAL_DIFFICULTY_TUNING.normal;
    const roundScaling = options.roundScaling ?? tuning.roundScaling;
    const enemyStatsMultiplier = options.enemyStatsMultiplier ?? 1;
    const enemyCountCap = options.enemyCountCap !== undefined && options.enemyCountCap > 0
        ? Math.floor(options.enemyCountCap)
        : undefined;
    const arthurStatMultiplier = options.arthurStatMultiplier ?? 1;
    const coinsPerRound = Math.max(0, Math.round(options.coinsPerRound ?? SURVIVAL_ROUND_INCOME));
    const coinsPerEnemy = Math.max(0, Math.round(options.coinsPerEnemy ?? SURVIVAL_ENEMY_INCOME));
    const fullHeal = options.fullHeal ?? true;
    const log = options.log ?? (() => undefined);
    const armId = options.armId ?? 'baseline';
    const armLabel = options.armLabel ?? armId;

    const rolledBase = scaleBaseStats(
        rollSurvivalArthurStats(context.arthur.base_stats, seed),
        arthurStatMultiplier,
    );
    let progression: PlayerProgression = createDefaultProgression();
    let run: SurvivalRun = {
        ...createDefaultSurvivalRun(),
        coins: startingCoins,
    };

    const rounds: SurvivalRoundTrace[] = [];
    const recruitedEntities: string[] = [];
    let totalRecruitPacks = 0;
    let totalSupplyPacks = 0;
    let totalItemsBought = 0;
    let totalHealsBought = 0;
    let totalCoinsEarned = 0;
    let totalCoinsSpent = 0;
    let totalSkillPointsSpent = 0;
    let totalXp = 0;
    let totalBattleRounds = 0;
    let totalDamageDealt = 0;
    let totalDamageTaken = 0;
    let totalHealingDone = 0;
    let maxTeamSize = run.team.length;
    let reachedMiniBoss = false;
    let reachedBoss = false;
    let bossWon = false;
    let endReason: SurvivalRunTrace['endReason'] = 'maxRound';
    let finalHpPct = 0;
    let roundsCleared = 0;
    let coinsRemaining = startingCoins;
    let lastTeamSize = run.team.length;

    for (let loop = 0; loop < maxRound; loop += 1) {
        const round = run.round;
        if (round > maxRound) {
            endReason = 'maxRound';
            break;
        }
        const kind = roundKindLabel(round);
        if (kind === 'miniBoss') reachedMiniBoss = true;
        if (kind === 'boss') reachedBoss = true;

        // Market opens before every round after the first.
        let marketTrace: SurvivalMarketTrace | undefined;
        if (round > 1) {
            const marketResult = runMarket(run, progression, context, {
                seed,
                market,
                mediaRollBase: rolledBase,
                fullHeal,
            });
            run = marketResult.run;
            progression = marketResult.progression;
            marketTrace = marketResult.trace;
            totalRecruitPacks += marketResult.recruitPacks;
            totalSupplyPacks += marketResult.supplyPacks;
            totalItemsBought += marketResult.itemsBought;
            totalHealsBought += marketResult.healsBought;
            totalCoinsSpent += marketResult.coinsSpent;
            totalSkillPointsSpent += marketResult.skillPointsSpent;
            recruitedEntities.push(...marketResult.recruitedEntities);
            maxTeamSize = Math.max(maxTeamSize, run.team.length);
        }

        const overlay = arthurOverlay(rolledBase, progression.statBonuses);
        const arthurMaxHp = Math.max(1, overlay.maxHp ?? 1);
        const runMaxHp = Math.max(1, survivalMaxHp(run, arthurMaxHp));
        const hpBefore = survivalCurrentHp(run, runMaxHp);
        const startRun: SurvivalRun = {
            ...run,
            maxHp: runMaxHp,
            active: true,
        };

        const rawEncounter = createSurvivalEncounter({
            round,
            difficulty,
            run: startRun,
            mobs: context.waveMobs,
            name: `Survival round ${round}`,
            characterStats: overlay,
            recruitStats: recruitOverlays(run, context),
            recruitInventories: context.recruitInventories,
            characters: context.bossCharacters,
            allyControl: 'alliesPlayer' satisfies AllyControl,
            teamProgress: progressionUpgradeCount(progression),
            random: createSeededCombatRandom(`survival-wave:${seed}:${round}`),
        });
        const enemyScaleFactor = enemyStatsMultiplier
            * (1 + (round - 1) * roundScaling)
            / (1 + (round - 1) * tuning.roundScaling);
        const scaledEncounter = scaleEncounterEnemies(rawEncounter, enemyScaleFactor);
        const encounter = enemyCountCap !== undefined && scaledEncounter.enemies.length > enemyCountCap
            ? { ...scaledEncounter, enemies: scaledEncounter.enemies.slice(0, enemyCountCap) }
            : scaledEncounter;

        const built = buildScenario(
            round,
            encounter,
            context,
            seed,
            maxTurns,
            playerDamageMultiplier,
        );

        const used: Record<string, number> = {};
        const stock = startRun.inventory;
        const policy = createSurvivalPolicy(stock, used);
        const result = await runHeadlessCombat({
            scenario: built.scenario,
            policy,
            protagonistId: built.protagonistId,
            seed: `survival-combat:${seed}:${round}`,
            difficulty,
            hour: survivalRoundHour(round),
        });
        resetHeadlessSessions();

        const outcome: SurvivalRoundTrace['outcome'] = result.state.outcome === 'victory'
            ? 'win'
            : result.state.outcome === 'defeat'
                ? 'defeat'
                : 'stall';

        const uses = itemUsesFromHistory(result.state.units, result.history);
        const battlePotions = potionUses(uses);
        const unitTraces = unitTotals(result.state.units, result.history);
        const totals = damageTotals(unitTraces);
        const arthurUnit = result.state.units.find(
            (unit) => unit.side === 'allies' && unit.entityId === 'arthur',
        );
        const arthurFell = !arthurUnit || arthurUnit.currentHp <= 0;
        const won = outcome === 'win' && !arthurFell;

        let xpGained = 0;
        let skillPointsGained = 0;
        let coinsGained = 0;
        let nextRun = run;
        let roundEndReason: SurvivalRoundTrace['outcome'] = outcome;
        const fightUpgrades = progressionUpgradeCount(progression);

        if (won) {
            const remainingInventory = subtractInventory(stock, uses);
            const rawXp = defeatedEnemyExperience(result.state);
            const scaledXp = Math.max(0, Math.round(rawXp * xpMultiplier));
            const gain = gainExperience(progression, scaledXp);
            progression = gain.progression;
            xpGained = gain.xpGained;
            skillPointsGained = gain.skillPointsGained;
            totalXp += xpGained;

            const beforeCoins = startRun.coins;
            nextRun = resolveSurvivalVictory(startRun, result.state, round, remainingInventory, undefined, undefined, 1, {
                arthurMaxHp: runMaxHp,
                memberMaxHp: recruitMaxHpMap(run, context),
            });
            if (coinMultiplier !== 1) {
                const lootCoins = countGoldFromHistory(result.history);
                nextRun = {
                    ...nextRun,
                    coins: nextRun.coins + Math.max(0, Math.round(lootCoins * (coinMultiplier - 1))),
                };
            }
            const income = coinsPerRound + coinsPerEnemy * encounter.enemies.length;
            if (income > 0) {
                nextRun = { ...nextRun, coins: nextRun.coins + income };
            }
            coinsGained = nextRun.coins - beforeCoins;
            totalCoinsEarned += Math.max(0, coinsGained);
            if (kind === 'boss') bossWon = true;
            roundsCleared += 1;

            // Spend skill points right away (the market visit starts the next round).
            const upgraded = spendSkillPoints(nextRun, progression, rolledBase);
            nextRun = upgraded.run;
            progression = upgraded.progression;
            totalSkillPointsSpent += upgraded.skillPointsSpent;
        } else {
            roundEndReason = arthurFell && outcome === 'win' ? 'defeat' : outcome;
            nextRun = resolveSurvivalDefeat(startRun, round);
        }

        const trace: SurvivalRoundTrace = {
            round,
            kind,
            hour: survivalRoundHour(round),
            scale: tuning.enemyStatMultiplier * enemyStatsMultiplier * (1 + (round - 1) * roundScaling),
            teamSize: encounter.allies.length,
            rosterSize: startRun.roster.length,
            upgrades: fightUpgrades,
            hpBefore,
            maxHp: runMaxHp,
            hpPctBefore: hpBefore / runMaxHp,
            coinsBefore: startRun.coins,
            enemyCount: encounter.enemies.length,
            enemyNames: encounter.enemies.map((enemy) => enemy.entityId),
            enemyIds: encounter.enemies.map((enemy) => `${enemy.entityType}:${enemy.entityId}`),
            outcome: roundEndReason,
            stopReason: result.stoppedReason,
            combatRounds: result.state.round,
            damageDealt: totals.dealt,
            damageTaken: totals.taken,
            healingDone: totals.healing,
            potionsUsed: battlePotions,
            xpGained,
            skillPointsGained,
            arthurFell,
            ...(marketTrace ? { market: marketTrace } : {}),
            units: unitTraces,
            actionCounts: aggregateActions(unitTraces),
        };
        rounds.push(trace);

        totalBattleRounds += result.state.round;
        totalDamageDealt += totals.dealt;
        totalDamageTaken += totals.taken;
        totalHealingDone += totals.healing;

        log(
            `  seed ${seed} ${difficulty}/${armId} R${String(round).padStart(2)} ${kind.padEnd(8)}`
            + ` ${roundEndReason === 'win' ? 'win  ' : roundEndReason === 'stall' ? 'STALL' : 'LOSE '}`
            + ` team ${encounter.allies.length} upg ${progressionUpgradeCount(progression)}`
            + ` hp ${(hpBefore / runMaxHp * 100).toFixed(0)}%`
            + ` enemies ${encounter.enemies.length}`
            + ` dmg ${Math.round(totals.dealt)}/${Math.round(totals.taken)}`
            + (xpGained > 0 ? ` xp ${xpGained}` : '')
            + ` coins ${nextRun.coins}`,
        );

        lastTeamSize = encounter.allies.length;
        coinsRemaining = won ? nextRun.coins : startRun.coins;
        run = nextRun;
        if (!won) {
            endReason = roundEndReason === 'stall' ? 'stall' : 'defeat';
            finalHpPct = rowsLastHp(unitTraces);
            break;
        }
        finalHpPct = arthurUnit
            ? Math.max(0, Math.min(1, arthurUnit.currentHp / Math.max(1, arthurUnit.stats.maxHp)))
            : 0;
    }

    return {
        seed,
        difficulty,
        armId,
        armLabel,
        endRound: rounds[rounds.length - 1]?.round ?? 0,
        roundsCleared,
        endReason,
        reachedMiniBoss,
        reachedBoss,
        bossWon,
        finalTeamSize: lastTeamSize,
        maxTeamSize,
        upgrades: progressionUpgradeCount(progression),
        skillPointsSpent: totalSkillPointsSpent,
        xpTotal: totalXp,
        xpMultiplier,
        coinMultiplier,
        coinsEarned: totalCoinsEarned,
        coinsSpent: totalCoinsSpent,
        coinsLeft: coinsRemaining,
        recruitPacks: totalRecruitPacks,
        supplyPacks: totalSupplyPacks,
        itemsBought: totalItemsBought,
        healsBought: totalHealsBought,
        recruitedEntities,
        totalBattleRounds,
        totalDamageDealt,
        totalDamageTaken,
        totalHealingDone,
        finalHpPct,
        rounds,
    };
}

function rowsLastHp(unitTraces: readonly SurvivalUnitTrace[]): number {
    const arthur = unitTraces.find((trace) => trace.side === 'allies' && trace.entityId === 'arthur');
    return arthur ? arthur.hpFraction : 0;
}

function countGoldFromHistory(history: readonly AiTurnHistoryEntry[]): number {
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

export const SURVIVAL_ANALYSIS_ENTITY_IMAGE_ROOT = ENTITY_IMAGE_ROOT;
