/**
 * Party inventory store.
 *
 * The single accessor for "which items does the party carry". The game keeps
 * ONE {@link EntityInventoryState} shared by every party member (the player and
 * their companions alike), in memory for the session. The entity id argument is
 * kept for call-site compatibility but every entity resolves to the same map.
 *
 * The same map is exposed to the dialogue layer as `WorldState.inventory`, so
 * both views agree without duplicating a quantity anywhere.
 *
 * Single Responsibility: this module owns the registry and nothing else. Item
 * rules live in `entityInventoryService`; combat use in `inventoryCombatService`.
 */

import type { EntityInventoryState, InventoryResult, InventorySlot } from '../../types/InventoryType';
import { addItem, clearInventory, removeItem, transferItem } from './entityInventoryService';

/** Entity id of the player, whose inventory is also `WorldState.inventory`. */
export const PLAYER_ENTITY_ID = 'player';

const partyInventory: EntityInventoryState = {};

/**
 * The shared party inventory.
 *
 * Always the same live map, so a caller that took a reference earlier keeps
 * seeing the current quantities.
 */
export function getInventory(_entityId: string): EntityInventoryState {
    return partyInventory;
}

/**
 * Replaces the party inventory's contents in place.
 *
 * Mutating the shared map instead of swapping references keeps every holder of
 * `getInventory(...)` valid.
 */
export function setInventory(_entityId: string, inventory: EntityInventoryState): void {
    clearInventory(partyInventory);
    Object.assign(partyInventory, inventory);
}

/** Adds items to the party inventory, enforcing the catalogue stack limit. */
export function addEntityItem(
    entityId: string,
    itemId: string,
    quantity: number = 1,
): InventoryResult<{ previous: InventorySlot; next: InventorySlot }> {
    return addItem(getInventory(entityId), itemId, quantity);
}

/** Removes items from the party inventory. */
export function removeEntityItem(
    entityId: string,
    itemId: string,
    quantity: number = 1,
): InventoryResult<{ previous: InventorySlot; next: InventorySlot }> {
    return removeItem(getInventory(entityId), itemId, quantity);
}

/**
 * Moves items between entities.
 *
 * With a unified inventory both ends are the same pool, so the transfer is a
 * validated no-op that leaves the quantities untouched.
 */
export function moveEntityItem(
    fromEntityId: string,
    toEntityId: string,
    itemId: string,
    quantity: number = 1,
): InventoryResult<{
    fromPrevious: InventorySlot;
    fromNext: InventorySlot;
    toPrevious: InventorySlot;
    toNext: InventorySlot;
}> {
    return transferItem(getInventory(fromEntityId), getInventory(toEntityId), itemId, quantity);
}

/** Drops the party inventory (tests, returning to the title screen). */
export function clearEntityInventoryStore(): void {
    clearInventory(partyInventory);
}

/**
 * A snapshot of every registered inventory, shaped for `WorldState.entityInventories`.
 *
 * There is one unified inventory now, exposed as `WorldState.inventory`, so no
 * per-entity entries are produced.
 */
export function snapshotWorldInventories(): Record<string, EntityInventoryState> {
    return {};
}

/**
 * Copies legacy world-state entity inventories into the party inventory.
 *
 * Called when a dialogue ends, so items it granted or spent are visible to
 * combat. Entity entries are additive over the shared pool; normally the state
 * carries none because entity item effects now target `WorldState.inventory`.
 */
export function adoptWorldInventories(
    entityInventories: Record<string, EntityInventoryState> | undefined,
): void {
    if (!entityInventories) return;

    for (const inventory of Object.values(entityInventories)) {
        for (const [itemId, quantity] of Object.entries(inventory)) {
            if (quantity > 0) partyInventory[itemId] = (partyInventory[itemId] ?? 0) + quantity;
        }
    }
}
