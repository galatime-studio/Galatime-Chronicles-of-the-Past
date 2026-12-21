import { getEntityImages } from './entityImageService';
import type { CombatUnit } from '../types/CombatType';
import type { CombatSpriteSelection } from '../components/game/combat/battle/combatBattleView';

/** Source canvas size of the standard combat sprite; larger canvases draw proportionally larger. */
export const COMBAT_SPRITE_BASE_SIZE = 32;

/**
 * Display-size multiplier for a source bitmap.
 *
 * Combat sprites are authored at 32x32 (and larger entities at 64x64). Keeping the
 * same pixels-per-source-pixel means a 64x64 canvas renders at twice the box of a
 * 32x32 one instead of being squeezed into the same display size.
 */
export function combatSpriteScale(naturalWidth: number, naturalHeight: number): number {
    const longestSide = Math.max(naturalWidth, naturalHeight);
    if (!Number.isFinite(longestSide) || longestSide <= 0) return 1;
    return Math.max(1, longestSide / COMBAT_SPRITE_BASE_SIZE);
}

/**
 * Sprite a combat unit is drawn with, resolved from the bundled sprite index.
 *
 * The battle is drawn side-view with both sides facing the centre. Characters use
 * sprites from their `combat/` subfolder, mobs use sprites from their root folder.
 * The entity ships one sprite per facing, so the resolver picks the sprite for the
 * side of the board the unit is drawn on: left units face right, right units face
 * left. `visualSide` is supplied when a mirrored board draws the semantic sides on
 * the opposite side.
 *
 * `mirrored` is only a fallback for an entity that is missing the facing it needs.
 */
export function resolveUnitSprite(
    unit: CombatUnit,
    visualSide?: 'left' | 'right',
): CombatSpriteSelection | undefined {
    const images = getEntityImages({ type: unit.entityType, id: unit.entityId, name: unit.name });
    const drawnOn = visualSide ?? (unit.side === 'allies' ? 'left' : 'right');
    const wanted = drawnOn === 'left' ? 'right' : 'left';
    const opposite = wanted === 'right' ? 'left' : 'right';

    const byFacing = images.find((image) => image.name.includes(wanted));
    if (byFacing) return { url: byFacing.url };

    const byOppositeFacing = images.find((image) => image.name.includes(opposite));
    if (byOppositeFacing) return { url: byOppositeFacing.url, mirrored: true };

    const fallback = images.find((image) => image.url.includes('/combat/'))?.url ?? images[0]?.url;
    return fallback ? { url: fallback } : undefined;
}
