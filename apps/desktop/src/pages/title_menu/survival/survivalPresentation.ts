import { getItemDefinition } from '@/services/inventory/itemService';
import { getEntityImages } from '@/services/entityImageService';
import type { CharacterData, MobData } from '@/types/EntityDataType';
import type { ItemDefinition, ItemRarity } from '@/types/InventoryType';
import type {
    SurvivalEntityType,
    SurvivalMarketPack,
} from '@/types/SurvivalType';
import { characterRarity, mobRarity, type SurvivalPackPrize } from './survivalModel';

/** Everything a card or the reveal screen needs to show one recruited entity. */
export interface SurvivalEntityDisplay {
    entityType: SurvivalEntityType;
    entityId: string;
    name: string;
    description: string;
    rarity: ItemRarity;
    imageUrl?: string;
}

const RESOURCE_LABEL: Record<string, string> = {
    hp: 'HP',
    mana: 'MP',
    stamina: 'SP',
};

/** A compact shelf label such as `HP +30 · MP +20`. */
export function itemEffectSummary(item: ItemDefinition): string {
    return item.effects
        .flatMap((effect) => {
            if (effect.type === 'restore') {
                return [`${RESOURCE_LABEL[effect.resource]} +${effect.amount}`];
            }
            if (effect.type === 'restore_percent') {
                return [`${RESOURCE_LABEL[effect.resource]} +${effect.amountPercent}%`];
            }
            return [];
        })
        .join(' · ');
}

/** Rarity is a colour cue everywhere it is printed. */
export const RARITY_CLASS: Record<ItemRarity, string> = {
    common: 'text-galatime-inkFaint',
    uncommon: 'text-galatime-success',
    rare: 'text-galatime-primaryHover',
    epic: 'text-galatime-accent',
    legendary: 'text-galatime-warning',
};

/** Framed surfaces tinted by rarity. */
export const RARITY_BORDER: Record<ItemRarity, string> = {
    common: 'border-galatime-lineMid',
    uncommon: 'border-galatime-success/60',
    rare: 'border-galatime-primaryHover/60',
    epic: 'border-galatime-accent/60',
    legendary: 'border-galatime-warning/60',
};

/** Subtle fills behind rarity-tinted art. */
export const RARITY_SURFACE: Record<ItemRarity, string> = {
    common: 'bg-galatime-panelRaised',
    uncommon: 'bg-galatime-success/10',
    rare: 'bg-galatime-primaryHover/10',
    epic: 'bg-galatime-accent/10',
    legendary: 'bg-galatime-warning/10',
};

/** Solid rarity bars for the odds panel. */
export const RARITY_BAR: Record<ItemRarity, string> = {
    common: 'bg-galatime-lineStrong',
    uncommon: 'bg-galatime-success',
    rare: 'bg-galatime-primaryHover',
    epic: 'bg-galatime-accent',
    legendary: 'bg-galatime-warning',
};

/**
 * Resolves one owned or pack entity into display data.
 *
 * Returns `null` when the catalogue no longer knows the entity or a mob carries
 * an invalid rarity, so callers can skip a stale roster entry instead of
 * rendering a broken card.
 */
export function survivalEntityDisplay(
    entityType: SurvivalEntityType,
    entityId: string,
    characters: readonly CharacterData[],
    mobs: readonly MobData[],
): SurvivalEntityDisplay | null {
    if (entityType === 'character') {
        const character = characters.find((candidate) => candidate.id === entityId);
        if (!character) return null;

        return {
            entityType,
            entityId,
            name: character.name,
            description: character.description,
            rarity: characterRarity(character),
            imageUrl: getEntityImages({
                type: 'character',
                id: character.id,
                name: character.name,
            })[0]?.url,
        };
    }

    const mob = mobs.find((candidate) => candidate.id === entityId);
    if (!mob) return null;

    const rarity = mobRarity(mob);
    if (!rarity) return null;

    return {
        entityType,
        entityId,
        name: mob.name,
        description: mob.description,
        rarity,
        imageUrl: getEntityImages({
            type: 'mob',
            id: mob.id,
            name: mob.name,
        })[0]?.url,
    };
}

/** Everything the reveal screen needs, whether the prize is a recruit or an item. */
export interface SurvivalRevealDisplay {
    kind: 'entity' | 'item';
    name: string;
    description: string;
    rarity: ItemRarity;
    imageUrl?: string;
    entityType?: SurvivalEntityType;
    quantity?: number;
}

/** Resolves an opened pack's prize into reveal data; `null` when stale. */
export function survivalRevealDisplay(
    prize: SurvivalPackPrize,
    characters: readonly CharacterData[],
    mobs: readonly MobData[],
): SurvivalRevealDisplay | null {
    if (prize.kind === 'entity') {
        const entity = survivalEntityDisplay(
            prize.entityType,
            prize.entityId,
            characters,
            mobs,
        );
        if (!entity) return null;

        return {
            kind: 'entity',
            name: entity.name,
            description: entity.description,
            rarity: entity.rarity,
            imageUrl: entity.imageUrl,
            entityType: entity.entityType,
        };
    }

    const item = getItemDefinition(prize.itemId);
    if (!item) return null;

    return {
        kind: 'item',
        name: item.name,
        description: item.description,
        rarity: prize.rarity,
        quantity: prize.quantity,
    };
}

/** One line of a pack's contents, ready to render with its odds. */
export interface SurvivalPackContentLine {
    key: string;
    /** Resolved item or entity name. */
    label: string;
    quantity: number;
    /** Share of the pack, from 0 to 1. */
    chance: number;
}

/**
 * Flattens a pack's weighted contents into display lines.
 *
 * Chances are each content's share of the pack. Unavailable contents are
 * dropped before the draw, so a displayed share is optimistic when the current
 * pool cannot supply that line.
 */
export function survivalPackContentLines(
    pack: SurvivalMarketPack,
    characters: readonly CharacterData[],
    mobs: readonly MobData[],
): SurvivalPackContentLine[] {
    const totalWeight = pack.contents.reduce((total, content) => total + content.weight, 0);
    if (totalWeight <= 0) return [];

    return pack.contents.map((content, index) => {
        const chance = content.weight / totalWeight;

        if (content.kind === 'item') {
            return {
                key: `${index}:item:${content.itemId}`,
                label: getItemDefinition(content.itemId)?.name ?? content.itemId,
                quantity: content.quantity,
                chance,
            };
        }

        const display = survivalEntityDisplay(
            content.entityType,
            content.entityId,
            characters,
            mobs,
        );

        return {
            key: `${index}:entity:${content.entityType}:${content.entityId}`,
            label: display?.name ?? content.entityId,
            quantity: 1,
            chance,
        };
    });
}
