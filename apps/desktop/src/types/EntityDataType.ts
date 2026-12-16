import type { AbilityDefinition } from './AbilityType';
import type { AiProfileDefinition } from './AiType';
import type { BossMechanicData } from './BossMechanicType';
import type { AttackSkill } from './AttackDataType';
import type { EntityInventoryState, ItemRarity } from './InventoryType';
import type { WeaponDefinition, WeaponReference } from './WeaponType';

export interface BaseStats {
    hp: number;
    mana: number;
    stamina: number;
    physical_attack: number;
    magical_attack: number;
    physical_defense: number;
    magical_defense: number;
    speed: number;
}

export interface LootEntry {
    /** Some entities declare the item by display name, others by id. */
    item?: string;
    item_id?: string;
    quantity?: number;
    chance: number;
}

/**
 * A passive/triggered mob ability (not a skill: it has a trigger, a condition
 * and an action). Authored inline in the entity YAML; the shape lives in
 * `types/AbilityType.ts` so the combat engine can normalise it once.
 */
export type AbilityEntry = AbilityDefinition;

/**
 * A skill authored on an entity.
 *
 * A string is a catalogue id (`freeze`); an object is the entity's own
 * definition. An object that only carries `id` is a catalogue reference too —
 * the missing fields are exactly what makes it "omitted".
 */
export type EntitySkillReference = string | (Partial<AttackSkill> & { id: string });

/** Fields shared by characters and mobs (both are "entities"). */
export interface EntitiesData {
    /** Injected by `entityService` from the file name; YAML files do not declare it. */
    id: string;
    height: string;
    weight: string;
    description: string;
    elements: string[];
    base_stats: BaseStats;
    /**
     * The entity's skills. A string points at the shared catalogue
     * (`data/combat/skills/*.yaml`); an inline object defines a unique skill
     * on the entity itself. An object with only an `id` falls back to the
     * catalogue, so the omitted fields are what opt into the pool.
     */
    skills: EntitySkillReference[];
    /** Not every entity defines loot. */
    loot?: LootEntry[];
    /**
     * Both characters and mobs can carry a weapon; some declare none.
     *
     * A string is a catalogue id (`weapon: rusty_sword`); an object is an inline
     * definition (natural mob attacks and legacy blocks).
     */
    weapon?: WeaponReference | null;
    /** Characters and mobs declare triggered abilities inline. */
    abilities?: AbilityDefinition[];
    /**
     * The unit's combat personality, authored inline like `abilities:`.
     *
     * Optional and read tolerantly: an absent or malformed block degrades to the
     * default (balanced) profile. See `docs/ai/PLANO_DESENVOLVIMENTO_IA_COMBATE.md`.
     */
    ai?: AiProfileDefinition;
    /**
     * A boss-fight mechanic authored on the boss itself.
     *
     * It is not an action or a passive: the combat engine reads it when the
     * fight starts and watches it for threshold transitions. See
     * `types/BossMechanicType.ts`.
     */
    boss?: BossMechanicData;
    /** Items this entity carries. Key is item id, value is quantity. */
    inventory?: EntityInventoryState;
    /** Explicit Survival importance; when valid it overrides rarity for sell price. */
    importance?: ItemRarity;
}

/**
 * An inline weapon definition.
 *
 * Kept as the name the rest of the codebase already imports; the authoritative
 * shape is {@link WeaponDefinition} in `types/WeaponType.ts`.
 */
export type WeaponEntry = WeaponDefinition;

export interface CharacterData extends EntitiesData {
    name: string;
    surname: string;
    gender: string;
    age: number | null;
    birthday: string | null;
    origin: string;
    /** Recruit rarity; absence falls back to a threat-score band. */
    rarity?: ItemRarity;
    starting_relationships?: { liking?: number; trust?: number };
    /** Legacy flat friendship/trust; newer files use `starting_relationships`. */
    friendship?: number;
    trust?: number;
}

export interface MobData extends EntitiesData {
    name: string;
    rarity: string;
}
