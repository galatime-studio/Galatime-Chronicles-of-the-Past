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
    SURVIVAL_CHARACTER_ID,
    SURVIVAL_HEAL_COST,
    SURVIVAL_HEAL_FRACTION,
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
import type { CharacterData, EntitiesData, MobData } from '../../../types/EntityDataType';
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
 * An importance's relative weight on this round; `0` means it is still gated.
 *
 * Passing `round` applies the ladder's `minRound`; omitting it reads the raw
 * weight.
 */
function importanceWeight(
    market: SurvivalMarketConfig,
    rarity: ItemRarity,
    round?: number,
): number {
    const entry = market.importance.find((candidate) => candidate.id === rarity);
    if (!entry) return 0;
    if (round !== undefined && entry.minRound > round) return 0;
    return Math.max(0, entry.weight);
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
 * The market catalogue is the only source of stock: eligible packs first, then
 * supplies filling the rest of the shelf. Both are gated by their importance's
 * `minRound` and weighted by its `weight`. The draw is seeded by the round and,
 * when the save has one, by its save seed, so the shelf is stable while the
 * player shops, differs between saves, and rolls over only when the run
 * advances. The first supply slot prefers a common, so a shelf is never six
 * luxury offers the player cannot afford.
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
            importanceWeight(market, pack.importance, safeRound) > 0
            && pack.contents.some((content) => contentAvailable(content, catalogueById, packPool))
        ))
        .sort((a, b) => a.id.localeCompare(b.id));

    const packs = drawWeighted(
        eligiblePacks,
        Math.min(market.packsPerShelf, eligiblePacks.length),
        (pack) => importanceWeight(market, pack.importance, safeRound),
        random,
    );

    const eligibleItems = market.items
        .flatMap((entry) => {
            const item = catalogueById.get(entry.itemId);
            return item && importanceWeight(market, entry.importance, safeRound) > 0
                ? [{ entry, item }]
                : [];
        })
        .sort((a, b) => a.entry.itemId.localeCompare(b.entry.itemId));

    const items = drawWeighted(
        eligibleItems,
        Math.max(0, market.shelfSize - packs.length),
        ({ entry }) => importanceWeight(market, entry.importance, safeRound),
        random,
        ({ entry }) => entry.importance === 'common',
    );

    return [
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

/** The stat block a mob fights with at this round's scale. */
function scaledMobStats(mob: MobData, scale: number): Partial<CombatStats> {
    const base = mob.base_stats;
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

function memberOf(mob: MobData, line: 'front' | 'rear', scale: number, hold?: number): CombatEncounterMember {
    return {
        entityId: mob.id,
        entityType: 'mob',
        line,
        ...(hold === undefined ? {} : { hold }),
        stats: scaledMobStats(mob, scale),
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
    allyControl,
    random = Math.random,
}: SurvivalWaveOptions): CombatEncounter {
    const scale = 1 + Math.max(0, round - 1) * SURVIVAL_ROUND_SCALING;
    const fieldCount = fieldEnemyCount(Math.max(1, round));
    const frontCount = Math.ceil(fieldCount / 2);
    const pool = wavePool(mobs);
    let remaining = survivalWaveBudget(Math.max(1, round));

    const takeMob = (): MobData | null => {
        const mob = pickWaveMob(pool, remaining, random);
        if (mob) remaining -= mobWaveCost(mob);
        return mob;
    };

    const enemies: CombatEncounterMember[] = [];
    for (let index = 0; index < fieldCount; index += 1) {
        const mob = takeMob();
        if (!mob) break;
        enemies.push(memberOf(mob, index < frontCount ? 'front' : 'rear', scale));
    }

    const lanes = holdLaneCount(Math.max(1, round));
    const laneSize = holdLaneSize(Math.max(1, round));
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
        enemies.push(memberOf(cheapest, 'front', scale));
    }

    return {
        id: `survival_round_${round}`,
        name,
        allies: survivalAllies(run, characterStats, allyControl),
        enemies,
    };
}

/**
 * The run after clearing one wave: health, coins and whatever is left in the
 * bag carry; everything else resets. The purse gains only the gold coins in the
 * fight's loot log — the entities' own `loot:` tables are the sole payout.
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
        coins: run.coins + countGoldCoins(state),
        inventory: { ...inventory },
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
