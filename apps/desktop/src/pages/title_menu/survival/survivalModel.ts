/**
 * Survival Mode rules.
 *
 * The screen owns the presentation and the combat engine owns the fight; this
 * module is the small, testable seam between them: what a wave contains, what
 * carries over after a victory, what a camp heal costs, and what a defeat does
 * to the run.
 */

import type { AllyControl } from '../../../constants/AllyControlConstants';
import {
    SURVIVAL_ARTHUR_STAT_MAX,
    SURVIVAL_ARTHUR_STAT_MIN,
    SURVIVAL_BOSS_INTERVAL,
    SURVIVAL_BOSS_REWARD_BASE,
    SURVIVAL_BOSS_REWARD_PER_ROUND,
    SURVIVAL_CHARACTER_ID,
    SURVIVAL_FIRST_BOSS_ROUND,
    SURVIVAL_FIRST_MINI_BOSS_ROUND,
    SURVIVAL_HEAL_COST,
    SURVIVAL_HEAL_FRACTION,
    SURVIVAL_MINI_BOSS_INTERVAL,
    SURVIVAL_MINI_BOSS_REWARD_BASE,
    SURVIVAL_MINI_BOSS_REWARD_PER_ROUND,
    SURVIVAL_MINI_BOSS_STAT_SCALE,
    SURVIVAL_ROUND_SCALING,
    SURVIVAL_TEAM_LINE_SIZE,
    SURVIVAL_WAVE_BUDGET_BASE,
    SURVIVAL_WAVE_BUDGET_GROWTH,
    SURVIVAL_WAVE_COST_DIVISOR,
    createDefaultSurvivalRun,
    isItemRarity,
} from '../../../constants/SurvivalConstants';
import { threatScore } from '../../../services/combat/threatScore';
import { createSeededCombatRandom } from '../../../services/combat/ai/training/seededRandom';
import { addItem } from '../../../services/inventory/entityInventoryService';
import { applyAllyControl } from '../../../utils/allyControlUtils';
import type { BaseStats, CharacterData, EntitiesData, MobData } from '../../../types/EntityDataType';
import type { EntityInventoryState, ItemDefinition, ItemRarity } from '../../../types/InventoryType';
import type {
    SurvivalEntityType,
    SurvivalLine,
    SurvivalMarketConfig,
    SurvivalMarketPack,
    SurvivalPackContent,
    SurvivalRun,
} from '../../../types/SurvivalType';
import type {
    CombatEncounter,
    CombatEncounterMember,
    CombatEvent,
    CombatState,
    CombatStats,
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
    /** Characters that may headline a boss round. */
    characters?: readonly CharacterData[];
    /** Who commands the team; defaults to the most hands-on option. */
    allyControl?: AllyControl;
    /** Injectable randomness, so tests can pin a composition. */
    random?: () => number;
}

/** The four hours a Survival run walks through, one per round. */
const SURVIVAL_ROUND_HOURS = [6, 12, 18, 0] as const;

/**
 * The hour a Survival round fights at.
 *
 * Rounds cycle dawn → day → dusk → night, so the arena's sky changes every wave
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
 * Every third round from 4 is a mini boss (4, 7, 10, …). Every fourth mini boss
 * becomes a full boss instead (13, 25, 37, …), so the boss cadence is twelve
 * rounds and the mini-boss cadence stays three.
 */
export function survivalRoundKind(round: number): SurvivalRoundKind {
    const safeRound = Math.max(1, Math.round(round));

    if (
        safeRound >= SURVIVAL_FIRST_BOSS_ROUND
        && (safeRound - SURVIVAL_FIRST_BOSS_ROUND) % SURVIVAL_BOSS_INTERVAL === 0
    ) {
        return 'boss';
    }

    if (
        safeRound >= SURVIVAL_FIRST_MINI_BOSS_ROUND
        && (safeRound - SURVIVAL_FIRST_MINI_BOSS_ROUND) % SURVIVAL_MINI_BOSS_INTERVAL === 0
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
 * the camp bar and the Fountain of Life read `run.maxHp` between rounds. The
 * current health rises by the same amount so the purchase is felt immediately;
 * an untouched run (`hp === null`) stays at full health.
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

/** Whether the camp heal is useful and affordable. */
export function canHealSurvivalRun(run: SurvivalRun, maxHp: number): boolean {
    return run.coins >= SURVIVAL_HEAL_COST && survivalCurrentHp(run, maxHp) < maxHp;
}

/** Spends coins for a fixed percentage of health. */
export function healSurvivalRun(run: SurvivalRun, maxHp: number): SurvivalRun {
    if (!canHealSurvivalRun(run, maxHp)) return run;

    const healed = survivalCurrentHp(run, maxHp) + Math.round(maxHp * SURVIVAL_HEAL_FRACTION);
    return {
        ...run,
        hp: Math.min(maxHp, healed),
        coins: run.coins - SURVIVAL_HEAL_COST,
    };
}

/**
 * Rolls the weakened Arthur a chronicle begins with.
 *
 * Each stat is multiplied by a uniform roll in
 * `[SURVIVAL_ARTHUR_STAT_MIN, SURVIVAL_ARTHUR_STAT_MAX]`, so the expected value
 * is roughly half the authored stat. The stream is derived from the save seed,
 * which makes the starting body stable across reloads without storing it.
 */
export function rollSurvivalArthurStats(base: BaseStats, seed: number): BaseStats {
    const random = createSeededCombatRandom(`survival-arthur:${seed >>> 0}`);
    const roll = () => SURVIVAL_ARTHUR_STAT_MIN
        + random() * (SURVIVAL_ARTHUR_STAT_MAX - SURVIVAL_ARTHUR_STAT_MIN);
    const scaled = (value: number, minimum: number) => Math.max(
        minimum,
        Math.round(value * roll()),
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
    /** Shelf key (`item:<id>`), unique across item and pack offers. */
    key: string;
    item: ItemDefinition;
    /** Price authored in the market, independent of the item's own price. */
    price: number;
    importance: ItemRarity;
}

/** One sealed pack on a round's shelf. */
export interface SurvivalPackOffer {
    kind: 'pack';
    /** Shelf key (`pack:<id>`), unique across item and pack offers. */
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

/** Returns a shuffled copy, leaving the caller's pool untouched. */
function shuffleCopy<T>(pool: readonly T[], random: () => number): T[] {
    const shuffled = [...pool];
    for (let index = shuffled.length - 1; index > 0; index -= 1) {
        const swap = Math.min(index, Math.floor(random() * (index + 1)));
        [shuffled[index], shuffled[swap]] = [shuffled[swap], shuffled[index]];
    }
    return shuffled;
}

/** Draws up to `count` distinct entries uniformly, without replacement. */
function drawUniform<T>(pool: readonly T[], count: number, random: () => number): T[] {
    if (count <= 0 || pool.length === 0) return [];

    return shuffleCopy(pool, random).slice(0, Math.min(count, pool.length));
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

/**
 * The offers a round's shelf holds.
 *
 * The market catalogue is the only source of stock. Packs and supplies are
 * filtered by the ladder's `minRound`, drawn uniformly without replacement, and
 * the combined result is shuffled, so no rarity and no shelf position is
 * guaranteed. The draw is seeded by the round and, when the save has one, by its
 * save seed: the shelf is stable while the player shops, differs between saves,
 * and rolls over only when the run advances.
 */
export function survivalShopStock(
    round: number,
    market: SurvivalMarketConfig,
    catalogue: readonly ItemDefinition[],
    packPool: readonly SurvivalPackEntity[],
    seed?: number,
): SurvivalMarketOffer[] {
    const safeRound = Math.max(1, Math.round(round));
    const random = createSeededCombatRandom(
        seed === undefined ? `survival-shop:${safeRound}` : `survival-shop:${seed}:${safeRound}`,
    );
    const catalogueById = new Map(catalogue.map((item) => [item.id, item]));

    const eligiblePacks = market.packs
        .filter((pack) => (
            importanceUnlocked(market, pack.importance, safeRound)
            && pack.contents.some((content) => contentAvailable(content, catalogueById, packPool))
        ))
        .sort((a, b) => a.id.localeCompare(b.id));

    const packCount = Math.min(
        market.packsPerShelf,
        market.shelfSize,
        eligiblePacks.length,
    );
    const packs = drawUniform(eligiblePacks, packCount, random);

    const eligibleItems = market.items
        .flatMap((entry) => {
            const item = catalogueById.get(entry.itemId);
            return item && importanceUnlocked(market, entry.importance, safeRound)
                ? [{ entry, item }]
                : [];
        })
        .sort((a, b) => a.entry.itemId.localeCompare(b.entry.itemId));

    const items = drawUniform(
        eligibleItems,
        Math.max(0, market.shelfSize - packs.length),
        random,
    );

    const offers: SurvivalMarketOffer[] = [
        ...items.map(({ entry, item }): SurvivalMarketOffer => ({
            kind: 'item',
            key: `item:${item.id}`,
            item,
            price: entry.price,
            importance: entry.importance,
        })),
        ...packs.map((pack): SurvivalMarketOffer => ({
            kind: 'pack',
            key: `pack:${pack.id}`,
            pack,
            price: pack.price,
            importance: pack.importance,
        })),
    ];

    return shuffleCopy(offers, random);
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
 * (duplicates get a `#2`, `#3`, … uid). Contents the current catalogue or pool
 * cannot supply are dropped before the roll, so a pack never charges for a
 * prize it cannot give.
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

    return {
        run: {
            ...run,
            coins: run.coins - pack.price,
            roster: [
                ...run.roster,
                { uid, entityType: pulled.entityType, entityId: pulled.entityId },
            ],
            packPulls: run.packPulls + 1,
        },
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

/** Gold coins the entity's own loot table carries. */
export function survivalLootValue(entity: EntitiesData | null | undefined): number {
    return (entity?.loot ?? []).reduce((total, entry) => {
        const itemId = entry.item_id ?? entry.item;
        if (itemId !== 'gold_coin') return total;

        const quantity = Math.max(1, Math.round(entry.quantity ?? 1));
        return total + quantity;
    }, 0);
}

/** Whether a roster entry is Arthur, who is never removable or sellable. */
export function isSurvivalArthur(entityType: SurvivalEntityType, entityId: string): boolean {
    return entityType === 'character' && entityId === SURVIVAL_CHARACTER_ID;
}

/** Sells one owned recruit for its loot gold; Arthur, unknown uids and invalid amounts are refused. */
export function sellSurvivalEntity(run: SurvivalRun, uid: string, price: number): SurvivalRun {
    const entry = run.roster.find((candidate) => candidate.uid === uid);
    if (!entry || isSurvivalArthur(entry.entityType, entry.entityId)) return run;
    if (!Number.isFinite(price) || price < 0) return run;

    return {
        ...run,
        coins: run.coins + Math.round(price),
        roster: run.roster.filter((candidate) => candidate.uid !== uid),
        team: run.team.filter((slot) => slot.uid !== uid),
    };
}

/**
 * Places or moves a recruit, or removes it with `null`.
 *
 * Arthur may move between lanes but can never leave the team. A target lane
 * refuses the move when it already holds three other recruits.
 */
export function setSurvivalTeamSlot(
    run: SurvivalRun,
    uid: string,
    line: SurvivalLine | null,
): SurvivalRun {
    const entry = run.roster.find((candidate) => candidate.uid === uid);
    if (!entry) return run;

    const arthur = isSurvivalArthur(entry.entityType, entry.entityId);
    if (line === null) {
        if (arthur || !run.team.some((slot) => slot.uid === uid)) return run;
        return { ...run, team: run.team.filter((slot) => slot.uid !== uid) };
    }

    const current = run.team.find((slot) => slot.uid === uid);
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
 * The allies a wave starts with.
 *
 * Every recruit on the formation is built, but who the player commands follows
 * the save's ally-control preference: the protagonist plus every recruit under
 * `alliesPlayer`, only Arthur under `player`, and Arthur alone — no recruits on
 * the field — under `playerOnly`. Only Arthur carries the run's inventory,
 * bought stat increases and current health into the fight; recruits always
 * enter at full health. Arthur is unshifted if a malformed run somehow lacks
 * him.
 */
export function survivalAllies(
    run: SurvivalRun,
    characterStats?: Partial<CombatStats>,
    allyControl: AllyControl = 'alliesPlayer',
): CombatEncounterMember[] {
    const roster = new Map(run.roster.map((entry) => [entry.uid, entry]));
    const allies: CombatEncounterMember[] = [];

    for (const slot of run.team) {
        const entry = roster.get(slot.uid);
        if (!entry) continue;

        const arthur = isSurvivalArthur(entry.entityType, entry.entityId);
        allies.push({
            entityId: entry.entityId,
            entityType: entry.entityType,
            line: slot.line,
            isPlayerControlled: true,
            ...(arthur ? {
                inventory: { ...run.inventory },
                ...(characterStats ? { stats: characterStats } : {}),
                ...(run.hp === null ? {} : { currentHp: run.hp }),
            } : {}),
        });
    }

    if (!allies.some((ally) => isSurvivalArthur(ally.entityType, ally.entityId))) {
        allies.unshift({
            entityId: SURVIVAL_CHARACTER_ID,
            entityType: 'character',
            line: 'front',
            isPlayerControlled: true,
            inventory: { ...run.inventory },
            ...(characterStats ? { stats: characterStats } : {}),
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

/** How many enemies stand on the battlefield this round. */
function fieldEnemyCount(round: number): number {
    return Math.min(6, 2 + Math.ceil((round - 1) / 2));
}

/** How many off-field waves this round hides behind the battlefield. */
function holdLaneCount(round: number): number {
    return round < 3 ? 0 : Math.min(3, 1 + Math.floor((round - 3) / 3));
}

/** How many slimes wait in each off-field wave. */
function holdLaneSize(round: number): number {
    return Math.min(3, 1 + Math.floor((round - 3) / 4));
}

/** The stat block an entity fights with at this round's scale. */
function scaledStats(base: BaseStats, scale: number): Partial<CombatStats> {
    const scaled = (value: number) => Math.max(0, Math.round(value * scale));

    return {
        maxHp: Math.max(1, scaled(base.hp)),
        maxMana: Math.max(0, Math.round(base.mana)),
        maxStamina: Math.max(0, Math.round(base.stamina)),
        physicalAttack: scaled(base.physical_attack),
        magicalAttack: scaled(base.magical_attack),
        // Defences grow too, but never below the authored floor.
        physicalDefense: Math.max(1, scaled(base.physical_defense)),
        magicalDefense: Math.max(1, scaled(base.magical_defense)),
        speed: Math.max(1, scaled(base.speed)),
    };
}

/** The stat block a mob fights with at this round's scale. */
function scaledMobStats(mob: MobData, scale: number): Partial<CombatStats> {
    return scaledStats(mob.base_stats, scale);
}

/**
 * How much pressure a mob applies before it dies — the wave's threat score.
 *
 * Both terms ride the engine's own mitigation ratio
 * (`attackDefenseFactor`, see `combat-damage-formula`), so the score reads
 * like the combat it describes:
 *
 * - **pressure** — the mob's strongest attack (`max(physical, magical)`)
 *   against a reference defense, because the mob swings with its best stat
 *   while Arthur's player exploits the weaker axis.
 * - **durability** — the mob's HP divided by the hits-to-kill through its
 *   weakest defense against a reference attack: effective HP against Arthur.
 *
 * The product approximates how much damage the mob can apply over its
 * lifetime, which is what a wave budget should buy.
 */
export function mobThreat(mob: MobData): number {
    const base = mob.base_stats;

    return threatScore({
        hp: base.hp,
        physicalAttack: base.physical_attack,
        magicalAttack: base.magical_attack,
        physicalDefense: base.physical_defense,
        magicalDefense: base.magical_defense,
    });
}

/** A mob's price in wave difficulty points; every mob costs at least one. */
export function mobWaveCost(mob: MobData): number {
    return Math.max(1, Math.round(mobThreat(mob) / SURVIVAL_WAVE_COST_DIVISOR));
}

/** The difficulty points a round's wave may spend on enemies. */
export function survivalWaveBudget(round: number): number {
    return SURVIVAL_WAVE_BUDGET_BASE + Math.max(0, round - 1) * SURVIVAL_WAVE_BUDGET_GROWTH;
}

/**
 * The wave pool, weakest first.
 *
 * The catalogue the caller passes *is* the pool — no id list lives here — so a
 * new mob in `src/data/entities/mobs` joins the waves without a code change.
 * Sorting by threat gives the draws a stable order (and reads like a bestiary
 * entry order: fodder first, bosses last).
 */
function wavePool(mobs: readonly MobData[]): MobData[] {
    return [...mobs].sort((a, b) => mobThreat(a) - mobThreat(b) || a.id.localeCompare(b.id));
}

/**
 * One random mob the remaining budget can afford.
 *
 * No pick may cost more than half of what is left, so a wave is never one
 * expensive body eating the whole round: the budget always buys at least two
 * mobs while the pool has anything cheap enough.
 */
function pickWaveMob(pool: readonly MobData[], remaining: number, random: () => number): MobData | null {
    if (pool.length === 0 || remaining <= 0) return null;

    const cap = Math.ceil(remaining / 2);
    const affordable = pool.filter((mob) => mobWaveCost(mob) <= cap);
    if (affordable.length === 0) return null;

    const index = Math.min(affordable.length - 1, Math.floor(random() * affordable.length));
    return affordable[index];
}

/**
 * A strong body for a mini-boss slot.
 *
 * A boosted slime does not read as a mini-boss, so the elite slot draws from
 * the strongest three mobs the remaining budget can afford instead of the whole
 * affordable pool. The rest of the wave still uses {@link pickWaveMob}.
 */
function pickEliteMob(pool: readonly MobData[], remaining: number, random: () => number): MobData | null {
    if (pool.length === 0 || remaining <= 0) return null;

    const cap = Math.ceil(remaining / 2);
    const affordable = pool.filter((mob) => mobWaveCost(mob) <= cap);
    if (affordable.length === 0) return null;

    const candidates = affordable.slice(Math.max(0, affordable.length - 3));
    const index = Math.min(candidates.length - 1, Math.floor(random() * candidates.length));
    return candidates[index];
}

/**
 * The character headlining a boss round.
 *
 * Arthur never fights himself, and the pick is weighted toward the stronger
 * characters: the three highest threat scores are the candidate pool, then one
 * is drawn with the round's seeded randomness.
 */
function pickBossCharacter(
    characters: readonly CharacterData[] | undefined,
    random: () => number,
): CharacterData | null {
    if (!characters || characters.length === 0) return null;

    const pool = characters
        .filter((character) => character.id !== SURVIVAL_CHARACTER_ID)
        .map((character) => ({ character, threat: entityThreat(character) }))
        .sort((a, b) => b.threat - a.threat || a.character.id.localeCompare(b.character.id))
        .slice(0, 3)
        .map((entry) => entry.character);

    if (pool.length === 0) return null;

    return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))];
}

function memberOf(
    mob: MobData,
    line: 'front' | 'rear',
    scale: number,
    hold?: number,
    elite = false,
): CombatEncounterMember {
    const finalScale = elite ? scale * SURVIVAL_MINI_BOSS_STAT_SCALE : scale;

    return {
        entityId: mob.id,
        entityType: 'mob',
        line,
        ...(hold === undefined ? {} : { hold }),
        stats: scaledMobStats(mob, finalScale),
    };
}

/**
 * Builds the encounter for one round.
 *
 * The team fights under the save's ally-control preference; only Arthur carries
 * the run's health, inventory and bought stat increases. The enemies are drawn
 * from the mob catalogue the caller passes until the round's difficulty budget
 * runs out: a growing field group plus, from the third round on, off-field
 * waves that deploy as the rear line empties. Each pick costs {@link mobWaveCost}
 * points and may cost at most half of the remaining budget, so stronger bodies
 * only appear on later rounds — and only alongside cheaper ones.
 */
export function createSurvivalEncounter({
    round,
    run,
    mobs,
    name,
    characterStats,
    characters,
    allyControl,
    random = Math.random,
}: SurvivalWaveOptions): CombatEncounter {
    const safeRound = Math.max(1, round);
    const kind = survivalRoundKind(safeRound);
    const scale = 1 + Math.max(0, safeRound - 1) * SURVIVAL_ROUND_SCALING;
    const allies = survivalAllies(run, characterStats, allyControl);

    // A boss round fields one strong character instead of a wave of mobs.
    const boss = kind === 'boss' ? pickBossCharacter(characters, random) : null;
    if (boss) {
        return {
            id: `survival_round_${safeRound}`,
            name,
            allies,
            enemies: [{
                entityId: boss.id,
                entityType: 'character',
                line: 'front',
                stats: scaledStats(boss.base_stats, scale),
            }],
        };
    }

    const fieldCount = fieldEnemyCount(safeRound);
    const frontCount = Math.ceil(fieldCount / 2);
    const pool = wavePool(mobs);
    let remaining = survivalWaveBudget(safeRound);
    let elitePending = kind === 'miniBoss';

    const takeMob = (): MobData | null => {
        const mob = pickWaveMob(pool, remaining, random);
        if (mob) remaining -= mobWaveCost(mob);
        return mob;
    };

    const takeEliteMob = (): MobData | null => {
        const mob = pickEliteMob(pool, remaining, random);
        if (mob) remaining -= mobWaveCost(mob);
        return mob;
    };

    const enemies: CombatEncounterMember[] = [];
    for (let index = 0; index < fieldCount; index += 1) {
        const mob = elitePending ? takeEliteMob() : takeMob();
        if (!mob) break;

        const elite = elitePending;
        elitePending = false;
        enemies.push(memberOf(mob, index < frontCount ? 'front' : 'rear', scale, undefined, elite));
    }

    const lanes = holdLaneCount(safeRound);
    const laneSize = holdLaneSize(safeRound);
    for (let lane = 1; lane <= lanes; lane += 1) {
        for (let index = 0; index < laneSize; index += 1) {
            const mob = takeMob();
            if (!mob) break;
            enemies.push(memberOf(mob, 'rear', scale, lane));
        }
    }

    // A pool whose cheapest mob exceeds the cap still has to field a fight.
    if (enemies.length === 0 && pool.length > 0) {
        const cheapest = pool.reduce((best, mob) => (mobWaveCost(mob) < mobWaveCost(best) ? mob : best));
        enemies.push(memberOf(cheapest, 'front', scale, undefined, elitePending));
    }

    return {
        id: `survival_round_${safeRound}`,
        name,
        allies,
        enemies,
    };
}

/**
 * The run after clearing one wave: health, coins and whatever is left in the
 * bag carry; everything else resets. The purse gains the fight's gold coins plus
 * the round's bonus when it was a mini boss or a boss. Bought offers unlock
 * because the next round rotates the shelf.
 */
export function resolveSurvivalVictory(
    run: SurvivalRun,
    state: CombatState,
    round: number,
    inventory: EntityInventoryState = run.inventory,
): SurvivalRun {
    const arthur = state.units.find((unit) => (
        unit.side === 'allies' && unit.entityId === SURVIVAL_CHARACTER_ID
    ));

    return {
        ...run,
        round: round + 1,
        hp: arthur ? Math.max(1, Math.round(arthur.currentHp)) : run.hp,
        maxHp: arthur ? Math.max(1, Math.round(arthur.stats.maxHp)) : run.maxHp,
        coins: run.coins + countGoldCoins(state) + survivalRoundReward(round),
        inventory: { ...inventory },
        purchased: [],
        bestRound: Math.max(run.bestRound, round),
        active: true,
    };
}

/** The run after a defeat: the best round is kept and the next run starts fresh. */
export function resolveSurvivalDefeat(run: SurvivalRun, round: number): SurvivalRun {
    return {
        ...createDefaultSurvivalRun(),
        bestRound: Math.max(run.bestRound, round),
    };
}
