import { clearElementCache } from '../types/ElementDataType';
import { clearAttackContentCache } from './attackContentService';
import { clearCharacterPortraitCache } from './characterPortraitService';
import { clearCombatSessions } from './combatService';
import { clearEncounterCache } from './combat/encounterLoader';
import { clearUnitBlueprintCache } from './combat/unitBlueprint';
import { clearCharacterRegistry } from './dialogue/characterRegistryService';
import { clearDialogueCache } from './dialogue/loaderService';
import { clearDialogueSessions } from './dialogue/sessionService';
import { clearElementDamageIndexCache } from './elementService';
import { clearEntityCache } from './entityService';
import { clearImageRenderingCache } from './imageRenderingService';
import { clearEntityInventoryStore } from './inventory/entityInventoryStore';
import { clearItemCache } from './inventory/itemService';
import { clearSkillTreeLayoutCache } from './skillTreeLayoutService';
import { resetWorldClock } from './state/worldClock';
import { clearSurvivalArenasCache } from './survival/arenaService';
import { clearSurvivalMarketCache } from './survival/marketService';
import { clearSurvivalWavesCache } from './survival/waveService';
import { clearWeaponCatalogCache } from './weaponCatalogService';

/**
 * Releases every catalogue, layout, session and render cache a play session
 * keeps in memory.
 *
 * A chronicle loads its entity, skill, item, market and wave data once and keeps
 * it cached while the run is open. Clearing all of them when the player leaves
 * (and before the next chronicle prepares its own data) keeps a session's memory
 * from accumulating across saves, and guarantees the next entry reads the
 * authored data fresh. Combat and dialogue sessions are closed first so their
 * pending inventories flush before the inventory store is cleared.
 */
export function unloadSessionContent(): void {
    clearCombatSessions();
    clearDialogueSessions();
    clearCharacterRegistry();
    clearDialogueCache();
    clearEncounterCache();
    clearUnitBlueprintCache();
    clearEntityInventoryStore();
    clearAttackContentCache();
    clearItemCache();
    clearWeaponCatalogCache();
    clearSurvivalArenasCache();
    clearSurvivalMarketCache();
    clearSurvivalWavesCache();
    clearEntityCache();
    clearElementDamageIndexCache();
    clearElementCache();
    clearCharacterPortraitCache();
    clearSkillTreeLayoutCache();
    clearImageRenderingCache();
    resetWorldClock();
}
