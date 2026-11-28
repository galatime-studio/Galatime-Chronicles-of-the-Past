import { getEntityImages } from '@/services/entityImageService';
import type { CharacterData, MobData } from '@/types/EntityDataType';
import type { ItemRarity } from '@/types/InventoryType';
import type { SurvivalEntityType } from '@/types/SurvivalType';
import { characterRarity, mobRarity } from './survivalModel';

/** Everything a card or the reveal screen needs to show one recruited entity. */
export interface SurvivalEntityDisplay {
    entityType: SurvivalEntityType;
    entityId: string;
    name: string;
    description: string;
    rarity: ItemRarity;
    imageUrl?: string;
}

/** Rarity is a colour cue everywhere it is printed. */
export const RARITY_CLASS: Record<ItemRarity, string> = {
    common: 'text-white/50',
    uncommon: 'text-galatime-success',
    rare: 'text-galatime-primaryHover',
    epic: 'text-galatime-accent',
    legendary: 'text-galatime-warning',
};

/** Framed surfaces tinted by rarity. */
export const RARITY_BORDER: Record<ItemRarity, string> = {
    common: 'border-white/25',
    uncommon: 'border-galatime-success/60',
    rare: 'border-galatime-primaryHover/60',
    epic: 'border-galatime-accent/60',
    legendary: 'border-galatime-warning/60',
};

/** Subtle fills behind rarity-tinted art. */
export const RARITY_SURFACE: Record<ItemRarity, string> = {
    common: 'bg-white/5',
    uncommon: 'bg-galatime-success/10',
    rare: 'bg-galatime-primaryHover/10',
    epic: 'bg-galatime-accent/10',
    legendary: 'bg-galatime-warning/10',
};

/** Solid rarity bars for the odds panel. */
export const RARITY_BAR: Record<ItemRarity, string> = {
    common: 'bg-white/30',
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
