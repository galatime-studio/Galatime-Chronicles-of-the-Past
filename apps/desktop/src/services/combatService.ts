/**
 * Combat session service.
 *
 * The backend entry point for a fight: it builds the units from an authored
 * encounter, owns the in-memory sessions (mirroring the dialogue engine, which
 * also runs in process) and drives the turn loop. Turn *rules* live in
 * `services/combat/*` and action *resolution* in `services/actionResolver`; this
 * module is the state machine that stitches them together.
 */

import { MAX_CARRIED_WEAPONS, MAX_LOG_ENTRIES, MAX_UNITS_PER_LINE } from '../constants/CombatConstants';
import { AI_BEST_TUNING } from '../constants/AiConstants';
import type {
    CombatAction,
    CombatActionImpact,
    CombatActionPreview,
    CombatActionRequest,
    CombatElementIndex,
    CombatEncounter,
    CombatEncounterMember,
    CombatErrorCode,
    CombatEvent,
    CombatHoldLane,
    CombatLine,
    CombatOutcome,
    CombatRandom,
    CombatResult,
    CombatSide,
    CombatState,
    CarriedWeapon,
    CombatTurnResult,
    CombatUnit,
    CombatUnitOverride,
    StartCombatOptions,
} from '../types/CombatType';
import { combatFail, combatOk, createCombatError, trimLog } from '../utils/combatUtils';
import type { AiDecisionContext } from '../types/AiType';
import type { LootEntry } from '../types/EntityDataType';
import { createBaggedCombatRandom } from './combat/bagRandom';
import { resolveCombatAction } from './actionResolver';
import { createUniversalActions } from './combat/actionFactory';
import { passiveTriggerContext } from './combat/abilityContext';
import { advanceBossMechanics, prepareBossMechanics, tickBossRegen } from './combat/bossMechanics';
import {
    resolveAbilityEvent,
    resolveBattleStartAbilities,
    resolveRoundStartAbilities,
    resolveUnitTurnEnd,
    resolveUnitTurnStart,
    tickRoundAbilityCooldowns,
} from './combat/abilityTriggers';
import { getElementDamageIndexService } from './elementService';
import { previewImpact } from './combat/damagePreview';
import { reapDefeated } from './combat/defeatResolver';
import { deployHoldLanes, sideHasLivingUnits } from './combat/holdLanes';
import { checkInterrupt, dealFlatDamage, resolveTurnStartMechanics } from './combat/chaosMechanics';
import {
    changeResource,
    applyActionTriggers,
    applySpendTriggers,
    areSkillsPrevented,
    effectiveStats,
    expireRoundBoundEffects,
    expireTurnEndEffects,
    isActionPrevented,
    isHealBlocked,
    preventedActionKinds,
    preventedActionRanges,
    preventedActionElements,
    preventedDamageChannels,
    compiledEffectFor,
    resolveEffectTargets,
    tickRoundBasedEffects,
    tickUnitEffects,
    tickTurnEndEffects,
} from './combat/effectResolver';
import { recordTimelineSnapshot, rewindUnit } from './combat/rewind';
import {
    anchorForAction,
    isSuspended,
    nextActionBonusFor,
    resolveCasterEchoes,
    resolveRiftMarks,
    resolveTurnEndEchoes,
    tickSuspension,
} from './combat/spatiumMechanics';
import { tickWeather } from './combat/weather';
import { effectiveTimePhase, tickPhaseOverride } from './combat/phaseOverride';
import { canAttemptFlee, fleeRuleFor } from './combat/fleeRules';
import { resolveFightHour, timePhaseForHour } from './state/worldClock';
import { tickResourceRegen } from './combat/resourceRegen';
import { getEncounter, getAllEncounters } from './combat/encounterLoader';
import { lootChanceMultiplier, rollCombatLoot } from './combat/lootService';
import {
    canPlaceInLine,
    isRangeAllowedFromLine,
    wouldLeaveFrontLineEmpty,
} from './combat/positionRules';
import { legalTargetIds, reachableTargets, validateTargetRule } from './combat/targetResolver';
import { advanceTurnIndex, planTurnOrder } from './combat/turnOrderService';
import { effectiveActionCost } from './combat/weaponEffects';
import { effectiveThresholds, resolveAiTuning } from './combat/ai/aiDifficulty';
import { createAiProfile } from './combat/ai/aiProfileFactory';
import { instantiateUnit, loadUnitBlueprint, preloadAbilityBlueprints, resolveSkillActionsFromIds } from './combat/unitBlueprint';
import {
    equipCarriedWeapon,
    isWeaponUsable,
    resolveCarriedWeapon,
    unequipCarriedWeapon,
} from './combat/weaponLoadout';
import { getCharacterData, getMobData } from './entityService';
import { getInventory, PLAYER_ENTITY_ID } from './inventory/entityInventoryStore';
import { removeItem } from './inventory/entityInventoryService';
import { countAmmoUnits } from './inventory/ammoService';
import { canUseInCombat, useItemInCombat } from './inventory/inventoryCombatService';
import { getItemDefinition } from './inventory/itemService';
import { legalItemTargetIds } from './inventory/itemTargetResolver';
import type { InventoryErrorCode, ItemTargetRule } from '../types/InventoryType';
import type { WeaponAmmo } from '../types/WeaponType';
import type { Difficulty } from '../constants/DifficultyConstants';

/**
 * Appends one step's events to both fight records.
 *
 * The visible log is capped at {@link MAX_LOG_ENTRIES}, but the AI's `damage`
 * preference prices what a unit has done over the whole fight. The ledger is
 * updated here, once per appended event, so it survives the trim.
 */
function appendCombatLog(state: CombatState, events: readonly CombatEvent[]): void {
    for (const event of events) {
        if (event.type !== 'attack_resolved') continue;
        const { attackerId, finalDamage } = event.resolution;
        if (!Number.isFinite(finalDamage) || finalDamage <= 0) continue;
        state.damageDealt ??= {};
        state.damageDealt[attackerId] = (state.damageDealt[attackerId] ?? 0) + finalDamage;
    }

    state.log.push(...events);
    trimLog(state.log, MAX_LOG_ENTRIES);
}

interface CombatSession {
    state: CombatState;
    elementIndex: CombatElementIndex;
    random: CombatRandom;
    /**
     * Live inventories, keyed by unit id, for THIS fight.
     *
     * Scoped to the session rather than to the unit id: two sessions can hold units
     * with the same id (a remount, or two fights of the same roster), and a shared
     * map let one session's teardown wipe the other's items.
     *
     * Every party unit's entry is the SAME map ({@link partyInventory}): the party
     * shares one pool, so any of them uses and spends carried items.
     */
    inventories: Map<string, Record<string, number>>;
    /** The unified party pool: the live inventory every party unit shares. */
    partyInventory: Record<string, number>;
    /** Loot table of every unit in the fight, keyed by unit id. */
    loot: Map<string, LootEntry[]>;
    /**
     * Whether the fight's inventories are flushed back to the entity store when it
     * ends. The Test Playground starts its fights with `false`: its entities are
     * called up for one battle, so their stock dies with the session.
     */
    persistInventories: boolean;
    /** How well the opponents play; read by `getCombatDecisionContext`. */
    difficulty: Difficulty;
    /**
     * The side the player commands. The party always plays at full strength;
     * only the other side reads `difficulty`.
     */
    playerSide: CombatSide;
}

const sessions = new Map<string, CombatSession>();
let sessionCounter = 0;

/** One item in the combat picker: what it is, how many, and who it hits. */
export interface CombatInventoryEntry {
    itemId: string;
    name: string;
    description: string;
    quantity: number;
    /** Whether the item can be used in combat at all; the picker dims the rest. */
    usable: boolean;
    /** Default target scope of the item. */
    target: ItemTargetRule;
    /** Unit ids the item may be aimed at; empty when it needs no target. */
    targetIds: string[];
}

/**
 * One carried weapon in the combat picker.
 *
 * A unit can carry several copies of the same weapon, each with its own durability,
 * so an entry is identified by its `index` in the unit's carried list, not by weapon id.
 */
export interface CombatWeaponEntry {
    /** Position in the unit's carried weapons; what a swap is addressed by. */
    index: number;
    weaponId: string;
    name: string;
    /** Flavour copy for the detail pane, falling back to the short rule line. */
    description: string;
    /** Remaining durability, or `null` when the weapon has none. */
    durability: number | null;
    maxDurability: number | null;
    indestructible: boolean;
    /** The swing's stats, as the HUD's attack card shows them. */
    power: number;
    accuracy: number;
    manaCost: number;
    staminaCost: number;
    /** The weapon the unit has in hand. */
    equipped: boolean;
    /** Whether it can be drawn. A broken weapon stays listed, but cannot be drawn. */
    usable: boolean;
}

/** Inventory error codes mapped onto the combat vocabulary. */
const ITEM_ERROR_TO_COMBAT_ERROR: Record<InventoryErrorCode, CombatErrorCode> = {
    item_not_found: 'item_not_found',
    insufficient_quantity: 'insufficient_quantity',
    item_not_usable_in_combat: 'item_not_usable_in_combat',
    item_not_usable_outside_combat: 'item_not_usable_outside_combat',
    inventory_full: 'inventory_full',
    invalid_quantity: 'invalid_quantity',
    entity_not_found: 'entity_not_found',
    target_required: 'target_required',
    invalid_target: 'target_invalid',
    no_target_available: 'target_invalid',
    max_stack_exceeded: 'inventory_full',
};

/**
 * Player-facing reasons for an unavailable action, keyed by error code.
 *
 * Exported because the HUD quotes the same sentence on a card it draws as disabled
 * (`combatBattleView`): the reason a card is out of reach must read the same whether it is
 * shown on the card or in the notice bar after a click.
 */
export const AVAILABILITY_MESSAGES: Partial<Record<CombatErrorCode, string>> = {
    action_on_cooldown: 'This action is still on cooldown.',
    insufficient_mana: 'Not enough mana.',
    insufficient_stamina: 'Not enough stamina.',
    out_of_ammo: 'No ammunition left.',
    out_of_range: 'This action cannot be used from this line.',
    target_invalid: 'There is nothing this action can hit.',
    flee_unavailable: 'You can only flee when badly wounded.',
    not_implemented: 'This action is not available yet.',
};

/** The unit whose turn it is, or `null` when the order points at nobody. */
function currentUnit(state: CombatState): CombatUnit | null {
    return state.units.find((unit) => unit.id === state.order[state.turnIndex]) ?? null;
}

/** Whether a live status grants its holder a free line change (`Cloudstep`/`Windborne`). */
function laneChangeFree(unit: CombatUnit): boolean {
    return unit.effects.some((effect) => effect.laneChangeFree === true);
}

function findUnit(state: CombatState, unitId: string): CombatUnit | null {
    return state.units.find((unit) => unit.id === unitId) ?? null;
}

/**
 * Whether an action can be taken right now, and why not when it cannot.
 *
 * Does not consider whose turn it is — {@link submitCombatAction} owns that.
 */
/** Pool a unit can still absorb of a resource, before its maximum. */
function missingResource(unit: CombatUnit, resource: 'hp' | 'mana' | 'stamina'): number {
    const stats = effectiveStats(unit);
    if (resource === 'hp') return Math.max(0, stats.maxHp - unit.currentHp);
    if (resource === 'mana') return Math.max(0, stats.maxMana - unit.currentMana);
    return Math.max(0, stats.maxStamina - unit.currentStamina);
}

/**
 * What a skill's `resource_transfer` clauses promise to take from the caster
 * beyond the skill's own costs, and how many units can still receive them.
 *
 * The recipient set mirrors the resolver: an effect with a `target` scope
 * follows the action's own targeting (a named-target skill pays for the one
 * unit it names, so it owes a single amount), while the team scopes read the
 * battlefield directly and pay once per eligible recipient.
 */
function transferObligation(
    state: CombatState,
    actor: CombatUnit,
    action: CombatAction,
): {
    totals: { hp: number; mana: number; stamina: number };
    recipients: number;
    transferEffects: number;
} {
    const totals = { hp: 0, mana: 0, stamina: 0 };
    let recipients = 0;
    let transferEffects = 0;

    for (const effect of action.effects) {
        const compiled = compiledEffectFor(effect);
        const spec = compiled.resourceTransfer;
        if (!spec) continue;
        transferEffects += 1;

        const applyTo = compiled.applyTo;
        const scope = applyTo === null || applyTo === 'target'
            ? reachableTargets(state.units, actor, action)
            : resolveEffectTargets(applyTo, actor, null, state.units);

        const eligible = scope.filter((unit) => (
            unit.status === 'alive'
            && unit.id !== actor.id
            && !(spec.resource === 'hp' && isHealBlocked(unit))
            && missingResource(unit, spec.resource) > 0
        ));

        // A named-target action pays for the one unit it names; the team
        // scopes pay once per eligible recipient.
        const pays = action.targeting === 'any_one'
            ? Math.min(1, eligible.length)
            : eligible.length;

        totals[spec.resource] += spec.amount * pays;
        recipients += eligible.length;
    }

    return { totals, recipients, transferEffects };
}

/** Result of validating one action: why it is unusable, plus targets it already resolved. */
interface ActionEvaluation {
    reason: CombatErrorCode | null;
    /**
     * Legal target ids computed while validating a target-needing action, or
     * `null` when validation ended without computing them.
     */
    targetIds: string[] | null;
}

/**
 * Validates one action once, sharing the legal-target list with the preview
 * builder: a target-needing action used to be resolved twice per preview.
 */
function evaluateCombatAction(
    state: CombatState,
    actor: CombatUnit,
    action: CombatAction,
): ActionEvaluation {
    const denied = (reason: CombatErrorCode): ActionEvaluation => ({ reason, targetIds: null });

    if (actor.status !== 'alive') return denied('unit_not_found');
    // A `silenced`-style status forbids the action outright; the reference schema
    // uses `attack` as the umbrella for the offensive kinds.
    if (isActionPrevented(action, preventedActionKinds(actor))) return denied('action_unavailable');
    // A harbour-bound status forbids its damage channel outright (the ice wall
    // stops physical attacks while it stands). Universal moves are tagged with
    // a channel too, but they deal no damage: a brace or a rest must remain
    // legal even while that channel is sealed, or the unit is left with nothing
    // it can do.
    if (action.dealsDamage && preventedDamageChannels(actor).includes(action.damageType)) {
        return denied('action_unavailable');
    }
    // An earth trap forbids a reach or an element outright (buried units cannot
    // use short-range or Corporis actions).
    if (preventedActionRanges(actor).includes(action.range)) return denied('action_unavailable');
    if (preventedActionElements(actor).includes(action.elementId)) return denied('action_unavailable');
    // A sealed unit may not use its skills, though it may still brace or rest.
    if (action.kind === 'skill' && areSkillsPrevented(actor)) return denied('action_unavailable');
    // Running is a panic move: only a unit below its own health gate may pick it.
    if (action.kind === 'flee' && !canAttemptFlee(actor)) return denied('flee_unavailable');
    if ((actor.cooldowns[action.id] ?? 0) > 0) return denied('action_on_cooldown');

    // A ranged weapon with no rounds left cannot be fired (Fairy Bow).
    if (action.kind === 'weapon' && action.weapon?.ammo
        && (!actor.weapon || (actor.weapon.ammo ?? 0) <= 0)) {
        return denied('out_of_ammo');
    }

    // A weapon can discount the cost (Staff of God: mana of aqua/lapis skills), so
    // affordability is judged on the effective cost the holder actually pays.
    const costs = effectiveActionCost(actor, action);
    if (actor.currentMana < costs.mana) return denied('insufficient_mana');
    if (actor.currentStamina < costs.stamina) return denied('insufficient_stamina');
    // A skill that costs blood cannot be paid for with more blood than there is:
    // the price would kill its own user.
    if (costs.hp > 0 && costs.hp >= actor.currentHp) return denied('action_unavailable');

    // A transfer skill pays its recipients out of the caster's own pocket: the
    // promise must be affordable next to the skill's own costs, and a pure
    // transfer skill needs somebody who can still receive it.
    const transfer = transferObligation(state, actor, action);
    if (actor.currentMana < costs.mana + transfer.totals.mana) return denied('insufficient_mana');
    if (actor.currentStamina < costs.stamina + transfer.totals.stamina) return denied('insufficient_stamina');
    if (transfer.totals.hp > 0 && actor.currentHp <= costs.hp + transfer.totals.hp) {
        return denied('action_unavailable');
    }
    if (transfer.transferEffects > 0
        && transfer.transferEffects === action.effects.length
        && !action.dealsDamage
        && transfer.recipients === 0) {
        return denied('target_invalid');
    }

    if (!isRangeAllowedFromLine(action.range, actor.line)) return denied('out_of_range');

    if (action.kind === 'switch_line') {
        const targetLine = actor.line === 'front' ? 'rear' : 'front';
        if (!canPlaceInLine(state.units, actor.side, targetLine)) return denied('action_unavailable');
        // The moving unit does not count as the living front-line company it
        // leaves behind; neither do the fallen.
        if (wouldLeaveFrontLineEmpty(state.units, actor, targetLine)) return denied('action_unavailable');
    }

    const needsTarget = action.targeting === 'any_one'
        || action.targeting === 'enemies_all'
        || action.targeting === 'both_teams';
    let targetIds: string[] | null = null;
    if (needsTarget) {
        targetIds = legalTargetIds(state, actor, action);
        if (targetIds.length === 0) return denied('target_invalid');
    }

    // A skill that borrows its power from the sky only works while the
    // natural hour is the one it was written for; eclipse blocks do not change
    // the natural day/night for this gate.
    if (action.onlyDuringDay && state.timePhase !== 'day') return denied('action_unavailable');
    if (action.onlyDuringNight && state.timePhase !== 'night') return denied('action_unavailable');

    return { reason: null, targetIds };
}

export function actionAvailability(state: CombatState, actor: CombatUnit, action: CombatAction): CombatErrorCode | null {
    return evaluateCombatAction(state, actor, action).reason;
}

/** Removes the action's resource costs and starts its cooldown. */
function payCosts(actor: CombatUnit, action: CombatAction): CombatEvent[] {
    const costs = effectiveActionCost(actor, action);
    const events: CombatEvent[] = [
        ...changeResource(actor, 'mana', -costs.mana),
        ...changeResource(actor, 'stamina', -costs.stamina),
    ];

    // A skill that costs health takes it from its own user.
    if (costs.hp > 0) events.push(...changeResource(actor, 'hp', -costs.hp));

    // A cast starts its cooldown counting from the *next* round boundary: the
    // boundary closing the cast round must not eat the first round of wait, or
    // a 1-round cooldown would never block the following round. The extra step
    // is consumed by that boundary tick.
    if (costs.cooldown > 0) actor.cooldowns[action.id] = costs.cooldown + 1;
    return events;
}

/**
 * Advances every action cooldown one round.
 *
 * Cooldowns are measured in rounds, not in the bearer's own turns: a 3-round
 * cooldown must cost the same real time to a speed-40 unit and a speed-90 unit.
 * `payCosts` banks one extra step so this tick cannot erase the cast round's
 * own cooldown: an authored cooldown of N blocks the next N whole rounds.
 * Suspended units are filtered by the caller so stasis does not refill them.
 */
function tickRoundCooldowns(units: CombatUnit[]): void {
    for (const unit of units) {
        for (const actionId of Object.keys(unit.cooldowns)) {
            const remaining = unit.cooldowns[actionId] - 1;
            if (remaining <= 0) delete unit.cooldowns[actionId];
            else unit.cooldowns[actionId] = remaining;
        }
    }
}

/**
 * Opens a unit's own turn.
 *
 * The `defending` flag clears and timed effects expire — which is where a
 * status pays out its `damage_per_turn` and where `on_status_removed` and
 * `turn_start` abilities fire. Action cooldowns are not ticked here; they run
 * on the round clock in `advanceToNextUnit`.
 */
function beginUnitTurn(state: CombatState, unit: CombatUnit, random: CombatRandom): CombatEvent[] {
    unit.defending = false;

    // A suspended unit's turn is skipped whole: timed effects do not advance
    // (`stasis`, `time_lock`). `advanceToNextUnit` pays the turn; the round
    // cooldown tick skips suspended units too.
    if (isSuspended(unit)) return [];

    const events: CombatEvent[] = [];
    // A perpetual rewind (`rewind`, `deep_rewind`, `fixed_rewind`) restores the
    // bearer before its own turn is recorded, so the state it returns to stays
    // one turn behind.
    for (const effect of unit.effects) {
        if (!effect.rewindEachTurn) continue;
        events.push(...rewindUnit(unit, effect.rewindEachTurn));
    }
    recordTimelineSnapshot(unit);

    // Repeating echoes owned by this unit resolve when its turn opens.
    resolveCasterEchoes(state, unit, events);
    resolveRiftMarks(state, unit, events);

    // Idle regen pays FIRST: a status that drains mana this same turn must not
    // also erase the streak the regen was just paid from.
    events.push(...tickResourceRegen(unit));

    const ticked = tickUnitEffects(unit, random, state);
    events.push(...ticked);

    // Marks that detonate when their bearer's turn arrives resolve here, after
    // the ordinary status tick and before the turn is handed over.
    const detonated = resolveTurnStartMechanics(state, unit, random);
    events.push(...detonated);

    // One `on_status_removed` per status that wore off this turn.
    const removed = [...ticked, ...detonated]
        .filter((event) => event.type === 'effect_expired').length;
    for (let index = 0; index < removed; index += 1) {
        events.push(...resolveAbilityEvent(state, unit, 'on_status_removed', passiveTriggerContext(random, state.units)));
    }

    events.push(...resolveUnitTurnStart(state, unit, random));
    return events;
}

/**
 * Pays the delayed aftershocks scheduled by `tremor` at the round boundary.
 *
 * Every living unit is caught, allies and caster included — the same
 * battlefield-wide identity the tremor itself has.
 */
function tickAftershocks(
    state: CombatState,
    events: CombatEvent[],
    random: CombatRandom,
): void {
    if (!state.pendingAftershocks?.length) return;

    const due: typeof state.pendingAftershocks = [];
    const remaining: typeof state.pendingAftershocks = [];
    for (const pending of state.pendingAftershocks) {
        pending.rounds -= 1;
        if (pending.rounds <= 0) due.push(pending);
        else remaining.push(pending);
    }
    state.pendingAftershocks = remaining;

    for (const pending of due) {
        const source = state.units.find((unit) => unit.id === pending.sourceId);
        if (!source) continue;
        for (const target of state.units) {
            if (target.status !== 'alive') continue;
            dealFlatDamage(events, source, target, pending.power, 'aftershock', 'magical', random);
        }
    }
}

/**
 * Moves the queue to the next unit that can actually act.
 *
 * A unit can be dropped by its own status damage the moment its turn begins, so
 * the reap runs inside the loop: a corpse never gets handed a turn.
 */
function advanceToNextUnit(
    state: CombatState,
    random: CombatRandom,
): { events: CombatEvent[]; unit: CombatUnit | null } {
    const events: CombatEvent[] = [];

    for (let guard = 0; guard < MAX_UNITS_PER_LINE * 4; guard += 1) {
        const previousRound = state.round;
        const advance = advanceTurnIndex(state);
        state.turnIndex = advance.turnIndex;
        state.round = advance.round;
        state.order = advance.order;
        state.turnGauges = advance.gauges;

        // A forced phase lasts whole rounds; spend one at every round boundary.
        if (advance.round !== previousRound) {
            tickPhaseOverride(state);
            // The weather runs one round forward: the opposing side pays its
            // chip damage and the countdown falls, clearing at zero. A felled
            // unit is reaped on the sweeping pass below.
            events.push(...tickWeather(state));

            // Cooldowns and round-based control (stuns, action locks) share the
            // slowest-entity clock: they lose one step per round, no matter how
            // many turns a fast bearer gets.
            const clocked = state.units.filter((unit) => unit.status === 'alive' && !isSuspended(unit));
            tickRoundCooldowns(clocked);
            tickRoundAbilityCooldowns(clocked);

            // `round_end` statuses (`Gale Force`) drop the moment a new round
            // is planned, whoever set them. Round-duration statuses spend one
            // step on the same boundary.
            const expired = [
                ...expireRoundBoundEffects(state.units),
                ...tickRoundBasedEffects(clocked, random, state),
            ];
            events.push(...expired);
            for (const event of expired) {
                if (event.type !== 'effect_expired') continue;
                const bearer = state.units.find((unit) => unit.id === event.unitId);
                if (bearer) {
                    events.push(...resolveAbilityEvent(state, bearer, 'on_status_removed', passiveTriggerContext(random, state.units)));
                }
            }
            tickAftershocks(state, events, random);
            // Boss mechanics share the round clock: regeneration pays first,
            // then a threshold crossed by the sweep above opens or closes a
            // phase before the next turn is handed out.
            tickBossRegen(state, events);
            advanceBossMechanics(state, events);
            // `round_start` abilities fire once per round for every living
            // unit, after the boundary ticks above have settled.
            events.push(...resolveRoundStartAbilities(state, random));
        }

        if (!advance.unit) return { events, unit: null };

        events.push(...beginUnitTurn(state, advance.unit, random));
        if (isSuspended(advance.unit)) {
            tickSuspension(state, advance.unit, events, random);
            events.push({ type: 'turn_skipped', unitId: advance.unit.id });
            continue;
        }
        if (advance.unit.currentHp > 0) {
            // A detonation mark may cost its bearer the turn outright
            // (`time_bomb`); the skip is set while the turn opens.
            if (advance.unit.flags.skipTurn === true) {
                delete advance.unit.flags.skipTurn;
                events.push({ type: 'turn_skipped', unitId: advance.unit.id });
                continue;
            }
            // A full status lock (`Frozen` misses its next turn) skips the
            // turn outright: nobody is handed a turn they cannot legally act.
            if (!anyActionAvailable(state, advance.unit)) {
                events.push({ type: 'turn_skipped', unitId: advance.unit.id });
                continue;
            }
            return { events, unit: advance.unit };
        }

        reapDefeated(state, events, random);
    }

    return { events, unit: null };
}

/** Whether the unit holds at least one action it may legally take right now. */
function anyActionAvailable(state: CombatState, unit: CombatUnit): boolean {
    return unit.actions.some((action) => actionAvailability(state, unit, action) === null);
}

/**
 * The first turn in a freshly planned order that can actually act.
 *
 * Battle-start abilities can freeze or seal a unit before the queue opens.
 * Handing that unit the turn would leave the presentation waiting for an action
 * it can never submit. The mid-fight advance already skips such units, so the
 * opening pass mirrors it and records the same `turn_skipped` events.
 */
function firstActionableTurn(
    state: CombatState,
    order: readonly string[],
): { index: number; unit: CombatUnit | null; events: CombatEvent[] } {
    const events: CombatEvent[] = [];

    for (let index = 0; index < order.length; index += 1) {
        const unit = findUnit(state, order[index]);
        if (!unit || unit.status !== 'alive') continue;

        if (!anyActionAvailable(state, unit)) {
            events.push({ type: 'turn_skipped', unitId: unit.id });
            continue;
        }

        return { index, unit, events };
    }

    return { index: 0, unit: null, events };
}

function evaluateOutcome(state: CombatState): CombatOutcome | null {
    // Hold lanes count as living: a side is not beaten while a wave it authored
    // is still waiting to enter the field.
    const alliesAlive = sideHasLivingUnits(state, 'allies');
    const enemiesAlive = sideHasLivingUnits(state, 'enemies');

    if (!alliesAlive) return 'defeat';
    if (!enemiesAlive) return 'victory';
    return null;
}

function outcomeReason(outcome: CombatOutcome): string {
    switch (outcome) {
        case 'victory':
            return 'Every enemy was defeated.';
        case 'defeat':
            return 'Every ally was defeated.';
        case 'fled':
            return 'The party escaped.';
    }
}

/**
 * Closes the fight when the turn fresh from `advanceToNextUnit` has no living side.
 *
 * A turn-start effect tick, a round-boundary effect, a field trap or a boss wave
 * change can defeat the last unit of a side without an action landing the blow.
 * The outcome is re-checked here so the fight ends (with its loot/defeat
 * reporting) instead of handing the turn to nobody and leaving the board stuck.
 * When the fight is still alive, the next unit's `turn_started` is emitted here.
 */
function settleOutcomeAfterAdvance(
    state: CombatState,
    events: CombatEvent[],
    random: CombatRandom,
    session: CombatSession,
    advanceUnit: CombatUnit | null,
): void {
    const outcome = evaluateOutcome(state);
    if (outcome) {
        state.phase = 'finished';
        state.outcome = outcome;
        flushUnitInventoriesToStore(session);
        events.push({ type: 'combat_ended', outcome, reason: outcomeReason(outcome) });
        if (outcome === 'victory') events.push(...resolveLootOnVictory(state, random, session.loot));
        return;
    }
    if (advanceUnit) {
        events.push({ type: 'turn_started', unitId: advanceUnit.id, round: state.round });
    }
}

/** What building a roster produces: the units and the stock each was given. */
interface BuiltRoster {
    units: CombatUnit[];
    /** Waves waiting off the field, one entry per authored lane. */
    holdLanes: CombatHoldLane[];
    /**
     * Opening inventory per unit id, but only for members that declared one
     * (`CombatEncounterMember.inventory`). Members without an entry fall back to
     * the entity store when the fight starts.
     */
    inventories: Map<string, Record<string, number>>;
}

/** Loads every member's blueprint and builds the roster. */
async function buildUnits(
    encounter: CombatEncounter,
    unitOverrides?: readonly CombatUnitOverride[],
): Promise<CombatResult<BuiltRoster>> {
    const units: CombatUnit[] = [];
    const holdLanes: CombatHoldLane[] = [];
    const declaredInventories = new Map<string, Record<string, number>>();
    const overridesBySlot = new Map(
        (unitOverrides ?? []).map((override) => [
            `${override.side}:${override.line}:${override.slot}`,
            override,
        ]),
    );
    const groups: Array<{ side: CombatSide; members: CombatEncounterMember[] }> = [
        { side: 'allies', members: encounter.allies },
        { side: 'enemies', members: encounter.enemies },
    ];

    for (const { side, members } of groups) {
        const lineCounts: Record<CombatLine, number> = { front: 0, rear: 0 };
        /** Filled positions per on-hold lane: each lane is its own row. */
        const holdCounts = new Map<number, number>();

        for (const member of members) {
            // A hold member is off the field: its authored `line` is ignored and
            // its slot counts inside its wave instead of inside a battle line.
            const holdLane = member.hold;
            const line: CombatLine = holdLane === undefined ? member.line : 'rear';
            const held = holdLane === undefined ? 0 : holdCounts.get(holdLane) ?? 0;
            const filled = holdLane === undefined ? lineCounts[line] : held;

            if (filled >= MAX_UNITS_PER_LINE) {
                return combatFail(createCombatError(
                    'encounter_invalid',
                    holdLane === undefined
                        ? `The ${side} ${line} line already holds ${MAX_UNITS_PER_LINE} units.`
                        : `The ${side} on-hold lane ${holdLane} already holds ${MAX_UNITS_PER_LINE} units.`,
                    { encounterId: encounter.id, member },
                ));
            }

            // Blueprints resolve the entity's skills, weapon and abilities once,
            // and are cached, so a summon/transform can reuse the same projection.
            const blueprint = await loadUnitBlueprint(member.entityId, member.entityType);
            if (!blueprint) {
                return combatFail(createCombatError(
                    'encounter_invalid',
                    `Entity "${member.entityId}" (${member.entityType}) was not found.`,
                    { entityId: member.entityId, entityType: member.entityType },
                ));
            }

            const slot = filled;
            if (holdLane === undefined) lineCounts[line] += 1;
            else holdCounts.set(holdLane, held + 1);

            const id = holdLane === undefined
                ? `${side}_${line}_${slot}_${member.entityId}`
                : `${side}_hold${holdLane}_${slot}_${member.entityId}`;
            if (member.inventory) {
                declaredInventories.set(id, { ...member.inventory });
            }

            // Generated units replace authored field slots. A wave keeps its
            // authored members: it is authored off the board, not placed on it.
            const override = holdLane === undefined
                ? overridesBySlot.get(`${side}:${line}:${slot}`)
                : undefined;
            // Generated units replace the authored loadout: the blueprint still
            // supplies the sprite, abilities and default weapon, while skills,
            // stats, elements and opening statuses come from the overlay.
            const declaredSkillIds = member.skillIds ?? override?.skillIds;
            const generatedActions = declaredSkillIds
                ? [...await resolveSkillActionsFromIds(declaredSkillIds), ...createUniversalActions()]
                : undefined;

            // A declared loadout replaces the entity's own weapon; without one the
            // blueprint's default weapon is what the unit carries.
            let weapons: CarriedWeapon[] | undefined;
            if (member.weapons) {
                if (member.weapons.length > MAX_CARRIED_WEAPONS) {
                    return combatFail(createCombatError(
                        'encounter_invalid',
                        `A unit can carry at most ${MAX_CARRIED_WEAPONS} weapons.`,
                        { entityId: member.entityId, count: member.weapons.length },
                    ));
                }
                weapons = [];
                for (const weaponId of member.weapons) {
                    const carried = await resolveCarriedWeapon(weaponId);
                    if (!carried) {
                        return combatFail(createCombatError(
                            'encounter_invalid',
                            `Weapon "${weaponId}" was not found.`,
                            { weaponId, entityId: member.entityId },
                        ));
                    }
                    weapons.push(carried);
                }
            }

            const unit = instantiateUnit(blueprint, {
                id,
                side,
                line,
                slot,
                isPlayerControlled: override?.isPlayerControlled
                    ?? member.isPlayerControlled
                    ?? side === 'allies',
                isProtagonist: override?.isProtagonist ?? member.isProtagonist ?? false,
                name: override?.name ?? member.name,
                hp: member.hp,
                currentHp: member.currentHp,
                weapons,
                actions: generatedActions,
                stats: override?.stats ?? member.stats,
                elementIds: override?.elementIds ?? member.elementIds,
                startingEffects: override?.startingEffects,
                aiProfile: override?.aiStyle
                    ? createAiProfile({ style: override.aiStyle }, blueprint.abilities)
                    : undefined,
            });

            // The boss mechanic is opt-in per encounter: the same entity fights
            // normally unless this member was marked as the fight's boss.
            if (member.boss) unit.flags.bossFight = true;
            if (member.bossMinionScale !== undefined) {
                unit.flags.bossMinionScale = member.bossMinionScale;
            }
            if (member.bossPhases !== undefined) {
                unit.flags.bossPhases = member.bossPhases;
            }
            if (member.bossRegenPercentPerRound !== undefined) {
                unit.flags.bossRegenPercentPerRound = member.bossRegenPercentPerRound;
            }

            if (holdLane === undefined) {
                units.push(unit);
            } else {
                const lane = holdLanes.find(
                    (entry) => entry.side === side && entry.lane === holdLane,
                );
                if (lane) lane.units.push(unit);
                else holdLanes.push({ side, lane: holdLane, units: [unit] });
            }
        }
    }

    if (units.length === 0 && holdLanes.length === 0) {
        return combatFail(createCombatError('encounter_invalid', 'The encounter has no members.', {
            encounterId: encounter.id,
        }));
    }

    // Deployment walks the lanes in numeric order, so the roster is sorted the
    // way the author numbered the waves.
    holdLanes.sort((a, b) => (a.side === b.side ? a.lane - b.lane : 0));

    return combatOk({ units, holdLanes, inventories: declaredInventories });
}

/**
 * Starts a fight from an encounter id (or a supplied definition) and returns its
 * opening state.
 */
export async function startCombat(
    encounterId: string,
    options: StartCombatOptions = {},
): Promise<CombatResult<CombatState>> {
    const encounter = options.encounter ?? await getEncounter(encounterId);
    if (!encounter) {
        return combatFail(createCombatError('encounter_not_found', `Encounter "${encounterId}" was not found.`, {
            encounterId,
        }));
    }

    const built = await buildUnits(encounter, options.unitOverrides);
    if (!built.ok) return built;

    // A summon or transform resolves its target entity by id at trigger time and
    // must be synchronous, so the blueprints its abilities can reach are fetched
    // now, while the fight is still being set up. Off-field waves are included:
    // a battle-start ability can reach them too.
    const units = built.data.units;
    const holdUnits = built.data.holdLanes.flatMap((lane) => lane.units);
    await preloadAbilityBlueprints([...units, ...holdUnits]);

    // Boss mechanics are armed before the state exists: the first health floor
    // must hold from the opening hit, and every wave's minions must be loadable
    // synchronously when a threshold is crossed.
    const bossMechanics = await prepareBossMechanics([...units, ...holdUnits]);

    const elementIndex = await getElementDamageIndexService();

    const inventories = new Map<string, Record<string, number>>();
    const loot = new Map<string, LootEntry[]>();
    const allUnits = [...units, ...holdUnits];
    const playerSide: CombatSide = units.find((unit) => unit.isPlayerControlled)?.side ?? 'allies';

    const entities = new Map<string, Awaited<ReturnType<typeof getEntityData>>>();
    for (const unit of allUnits) {
        entities.set(unit.id, await getEntityData(unit.entityId, unit.entityType));
    }

    // The party shares ONE live inventory for the whole fight, so any member can
    // spend what the party carries. A fight whose party declares stock on its
    // encounter members (the Test Playground's slots, Survival's run bag plus
    // recruit ammo) starts from the merged declared stock; every other fight
    // starts from the unified party store — the source of truth between fights —
    // with the entity YAML's `inventory` block as the initial fallback. Either way
    // the session works on a private pool, written back to the store when the
    // fight ends and `persistInventories` allows it.
    const partyUnits = allUnits.filter((unit) => unit.side === playerSide);
    const hasDeclaredPartyInventory = partyUnits.some((unit) => built.data.inventories.has(unit.id));
    const partyInventory: Record<string, number> = {};

    if (hasDeclaredPartyInventory) {
        for (const unit of partyUnits) {
            const declared = built.data.inventories.get(unit.id);
            if (!declared) continue;
            for (const [itemId, quantity] of Object.entries(declared)) {
                if (quantity > 0) partyInventory[itemId] = (partyInventory[itemId] ?? 0) + quantity;
            }
        }
    } else {
        Object.assign(partyInventory, getInventory(PLAYER_ENTITY_ID));
        if (Object.keys(partyInventory).length === 0) {
            for (const unit of partyUnits) {
                const fallback = entities.get(unit.id)?.inventory;
                if (fallback) Object.assign(partyInventory, fallback);
            }
        }
    }

    for (const unit of allUnits) {
        const entity = entities.get(unit.id);

        // Opponents never read the party store: they carry whatever their member
        // declared or their YAML block, in a private copy of their own.
        const unitInventory = unit.side === playerSide
            ? partyInventory
            : { ...(built.data.inventories.get(unit.id) ?? entity?.inventory ?? {}) };
        inventories.set(unit.id, unitInventory);

        if (Array.isArray(entity?.loot) && entity.loot.length > 0) {
            loot.set(unit.id, entity.loot);
        }
        // Seed every ranged weapon's ammo from the items the unit can reach, so a
        // bow with no arrows is honestly out of ammo rather than infinitely
        // supplied. Every item of the ammo's type counts (plain, iron, … arrows
        // alike).
        for (const carried of unit.carriedWeapons) {
            const { ammoItem, ammoType } = carried.state;
            if (!ammoItem && !ammoType) continue;

            const ammo: WeaponAmmo = {
                item: ammoItem ?? undefined,
                item_type: ammoType ?? undefined,
            };
            carried.state.ammo = Math.max(0, countAmmoUnits(unitInventory, ammo));
        }
    }

    sessionCounter += 1;
    const sessionId = `combat_${sessionCounter}`;
    const random = createBaggedCombatRandom(options.random ?? Math.random);

    // The hour of the day the fight happens at: the world clock's hour, unless
    // the fight (or the caller) says otherwise. The sun does not move while two
    // people are hitting each other, so the fight keeps this hour.
    const hour = resolveFightHour(options.hour);
    const timePhase = options.timePhase ?? encounter.timePhase ?? timePhaseForHour(hour);

    const state: CombatState = {
        sessionId,
        encounterId: encounter.id,
        encounterName: encounter.name,
        round: 1,
        turnIndex: 0,
        order: [],
        turnGauges: {},
        units,
        ...(built.data.holdLanes.length > 0 ? { holdLanes: built.data.holdLanes } : {}),
        ...(bossMechanics.length > 0 ? { bossMechanics } : {}),
        hour,
        timePhase,
        phaseOverride: null,
        weather: null,
        phase: 'active',
        outcome: null,
        log: [],
        damageDealt: {},
    };

    // `battle_start` abilities can summon or transform, so the turn queue is
    // planned AFTER they have run — otherwise a unit that joined at the opening
    // would sit out the whole first round.
    const opening: CombatEvent[] = [];
    opening.push(...resolveBattleStartAbilities(state, random));
    reapDefeated(state, opening, random);
    // A side that authored every member off the field opens with its first wave
    // already standing; nothing about the trigger changes at battle start.
    deployHoldLanes(state, opening);
    // An authored boss that already starts below a threshold phases at once.
    advanceBossMechanics(state, opening);
    // Round 1 opens after `battle_start`, on the same round clock as later rounds.
    opening.push(...resolveRoundStartAbilities(state, random));
    reapDefeated(state, opening, random);

    const plan = planTurnOrder(state.units);
    state.order = plan.order;
    state.turnGauges = plan.gauges;
    opening.unshift({ type: 'combat_started', round: 1, order: plan.order });

    const first = firstActionableTurn(state, plan.order);
    state.turnIndex = first.index;
    opening.push(...first.events);
    if (first.unit) opening.push({ type: 'turn_started', unitId: first.unit.id, round: 1 });
    appendCombatLog(state, opening);

    sessions.set(sessionId, {
        state,
        elementIndex,
        random,
        inventories,
        partyInventory,
        loot,
        persistInventories: options.persistInventories ?? true,
        difficulty: options.difficulty ?? 'normal',
        playerSide,
    });
    return combatOk(state);
}

/** Returns the current fight state. */
export function getCombatState(sessionId: string): CombatResult<CombatState> {
    const session = sessions.get(sessionId);
    if (!session) {
        return combatFail(createCombatError('session_not_found', `Session "${sessionId}" was not found.`, { sessionId }));
    }
    return combatOk(session.state);
}

/**
 * Every action of a unit, tagged with usability and legal targets.
 *
 * Shared by the HUD (`getCombatActions`) and the AI
 * (`getCombatDecisionContext`), so both see the exact same list — the AI never
 * re-validates a rule the service already checked.
 */
function buildActionPreviews(state: CombatState, actor: CombatUnit): CombatActionPreview[] {
    return actor.actions
        .filter((action) => action.kind !== 'flee' || fleeRuleFor(actor) !== null)
        .map((action) => {
            const evaluation = evaluateCombatAction(state, actor, action);
            return {
                action,
                usable: evaluation.reason === null,
                reason: evaluation.reason,
                targetIds: evaluation.reason === null
                    ? evaluation.targetIds ?? legalTargetIds(state, actor, action)
                    : [],
            };
        });
}

/**
 * Lists the actions of a unit with their usability and legal targets.
 *
 * Defaults to the active unit, which is what the HUD shows.
 */
export function getCombatActions(sessionId: string, unitId?: string): CombatResult<CombatActionPreview[]> {
    const session = sessions.get(sessionId);
    if (!session) {
        return combatFail(createCombatError('session_not_found', `Session "${sessionId}" was not found.`, { sessionId }));
    }

    const { state } = session;
    const actor = unitId ? findUnit(state, unitId) : currentUnit(state);
    if (!actor) {
        return combatFail(createCombatError('unit_not_found', `Unit "${unitId ?? 'active'}" was not found.`, { unitId }));
    }

    return combatOk(buildActionPreviews(state, actor));
}

/** Lists the unit ids an action may be aimed at right now. */
export function getCombatTargets(
    sessionId: string,
    actionId: string,
    unitId?: string,
): CombatResult<string[]> {
    const session = sessions.get(sessionId);
    if (!session) {
        return combatFail(createCombatError('session_not_found', `Session "${sessionId}" was not found.`, { sessionId }));
    }

    const { state } = session;
    const actor = unitId ? findUnit(state, unitId) : currentUnit(state);
    if (!actor) {
        return combatFail(createCombatError('unit_not_found', `Unit "${unitId ?? 'active'}" was not found.`, { unitId }));
    }

    const action = actor.actions.find((candidate) => candidate.id === actionId);
    if (!action) {
        return combatFail(createCombatError('action_not_found', `Action "${actionId}" is not known to this unit.`, {
            actionId,
            actorId: actor.id,
        }));
    }

    return combatOk(legalTargetIds(state, actor, action));
}

/**
 * Lists everything a unit carries, with their legal targets.
 *
 * Backs the combat item picker: one entry per item in stock — not only the
 * usable ones, so the player sees the whole bag. Items that cannot be used in
 * combat sort to the end, where the picker draws them dimmed.
 */
export function getCombatInventory(
    sessionId: string,
    unitId?: string,
): CombatResult<CombatInventoryEntry[]> {
    const session = sessions.get(sessionId);
    if (!session) {
        return combatFail(createCombatError('session_not_found', `Session "${sessionId}" was not found.`, { sessionId }));
    }

    const { state } = session;
    const actor = unitId ? findUnit(state, unitId) : currentUnit(state);
    if (!actor) {
        return combatFail(createCombatError('unit_not_found', `Unit "${unitId ?? 'active'}" was not found.`, { unitId }));
    }

    const entries: CombatInventoryEntry[] = Object.entries(getUnitInventory(session, actor))
        .filter(([, quantity]) => quantity > 0)
        .flatMap(([itemId, quantity]) => {
            const item = getItemDefinition(itemId);
            if (!item) return [];

            const usable = canUseInCombat(item);
            return [{
                itemId,
                name: item.name,
                description: item.description,
                quantity,
                usable,
                target: item.target,
                targetIds: usable ? legalItemTargetIds(state, actor, item.target) : [],
            }];
        })
        // Usable items lead; the rest trail at the end. `sort` is stable, so
        // each group keeps the inventory's own order.
        .sort((a, b) => Number(b.usable) - Number(a.usable));

    return combatOk(entries);
}

/**
 * Lists every weapon a unit carries, equipped or not.
 *
 * Backs the weapon tab of the combat picker. Broken weapons stay in the list so
 * the player can see what they lost; they are just not drawable.
 */
export function getCombatWeapons(
    sessionId: string,
    unitId?: string,
): CombatResult<CombatWeaponEntry[]> {
    const session = sessions.get(sessionId);
    if (!session) {
        return combatFail(createCombatError('session_not_found', `Session "${sessionId}" was not found.`, { sessionId }));
    }

    const { state } = session;
    const actor = unitId ? findUnit(state, unitId) : currentUnit(state);
    if (!actor) {
        return combatFail(createCombatError('unit_not_found', `Unit "${unitId ?? 'active'}" was not found.`, { unitId }));
    }

    return combatOk(actor.carriedWeapons.map((carried, index) => {
        // The swing is the weapon's own attack; a throw is a second action and is not shown.
        const swing = carried.actions.find((action) => action.weapon && !action.weapon.throw)
            ?? carried.actions[0];
        const costs = swing ? effectiveActionCost(actor, swing) : { mana: 0, stamina: 0, cooldown: 0 };

        return {
            index,
            weaponId: carried.weaponId,
            name: carried.state.name,
            // Prefer the authored description; weapons that only carry a short
            // rule line still give the detail pane something to print.
            description: carried.state.description || carried.state.summary,
            durability: carried.state.durability,
            maxDurability: carried.state.maxDurability,
            indestructible: carried.state.indestructible,
            power: swing?.power ?? 0,
            accuracy: swing?.accuracy ?? 0,
            manaCost: costs.mana,
            staminaCost: costs.stamina,
            equipped: carried.state === actor.weapon,
            usable: isWeaponUsable(carried),
        };
    }));
}

/**
 * Switches the weapon the active unit has in hand.
 *
 * Costs no turn: the fight stays on the same unit, the swap is logged as a
 * `weapon_equipped` event, and the caller gets the refreshed state back. Only
 * player-controlled units can do it, on their own turn.
 */
export function submitWeaponSwitch(
    sessionId: string,
    index: number,
): CombatResult<CombatTurnResult> {
    const session = sessions.get(sessionId);
    if (!session) {
        return combatFail(createCombatError('session_not_found', `Session "${sessionId}" was not found.`, { sessionId }));
    }

    const { state } = session;
    if (state.phase === 'finished') {
        return combatFail(createCombatError('session_finished', 'This fight is already over.', { sessionId }));
    }

    const actor = currentUnit(state);
    if (!actor) {
        return combatFail(createCombatError('unit_not_found', 'The fight has no active unit.', { sessionId }));
    }

    if (!actor.isPlayerControlled) {
        return combatFail(createCombatError('not_your_turn', 'Only the player can change weapon on this turn.', {
            actorId: actor.id,
        }));
    }

    const carried = actor.carriedWeapons[index];
    if (!carried) {
        return combatFail(createCombatError('weapon_not_found', `No weapon at position ${index} is carried by this unit.`, {
            index,
            actorId: actor.id,
        }));
    }

    if (carried.state === actor.weapon) {
        return combatFail(createCombatError('weapon_already_equipped', `"${carried.state.name}" is already in hand.`, {
            index,
            actorId: actor.id,
        }));
    }

    if (!isWeaponUsable(carried)) {
        return combatFail(createCombatError('weapon_broken', `"${carried.state.name}" is broken.`, {
            index,
            actorId: actor.id,
        }));
    }

    const previousWeaponId = actor.weapon?.id ?? null;
    equipCarriedWeapon(actor, carried);

    const events: CombatEvent[] = [{
        type: 'weapon_equipped',
        unitId: actor.id,
        weaponId: carried.weaponId,
        weaponName: carried.state.name,
        previousWeaponId,
    }];

    appendCombatLog(state, events);

    return combatOk({ state, events, outcome: state.outcome });
}

/**
 * Puts the weapon the active unit has in hand away.
 *
 * Like a swap, it costs no turn and stays on the same unit. The weapon remains
 * carried, so it can be drawn again later; until then the unit fights with its
 * bare hands. Only player-controlled units can do it, on their own turn.
 */
export function submitWeaponUnequip(
    sessionId: string,
): CombatResult<CombatTurnResult> {
    const session = sessions.get(sessionId);
    if (!session) {
        return combatFail(createCombatError('session_not_found', `Session "${sessionId}" was not found.`, { sessionId }));
    }

    const { state } = session;
    if (state.phase === 'finished') {
        return combatFail(createCombatError('session_finished', 'This fight is already over.', { sessionId }));
    }

    const actor = currentUnit(state);
    if (!actor) {
        return combatFail(createCombatError('unit_not_found', 'The fight has no active unit.', { sessionId }));
    }

    if (!actor.isPlayerControlled) {
        return combatFail(createCombatError('not_your_turn', 'Only the player can put a weapon away on this turn.', {
            actorId: actor.id,
        }));
    }

    if (!actor.weapon) {
        return combatFail(createCombatError('weapon_not_found', 'This unit has no weapon in hand.', {
            actorId: actor.id,
        }));
    }

    const previousWeaponId = actor.weapon.id;
    const bare = unequipCarriedWeapon(actor);

    const events: CombatEvent[] = [{
        type: 'weapon_equipped',
        unitId: actor.id,
        weaponId: bare.id,
        weaponName: bare.name,
        previousWeaponId,
    }];

    appendCombatLog(state, events);

    return combatOk({ state, events, outcome: state.outcome });
}

/**
 * Discards one unit of a carried item.
 *
 * Like a weapon swap, it costs no turn and stays on the same unit. The item is
 * removed from the session's live inventory, so at the end of the fight the
 * save is flushed without it. Only player-controlled units can do it, on their
 * own turn.
 */
export function submitItemDrop(
    sessionId: string,
    itemId: string,
): CombatResult<CombatTurnResult> {
    const session = sessions.get(sessionId);
    if (!session) {
        return combatFail(createCombatError('session_not_found', `Session "${sessionId}" was not found.`, { sessionId }));
    }

    const { state } = session;
    if (state.phase === 'finished') {
        return combatFail(createCombatError('session_finished', 'This fight is already over.', { sessionId }));
    }

    const actor = currentUnit(state);
    if (!actor) {
        return combatFail(createCombatError('unit_not_found', 'The fight has no active unit.', { sessionId }));
    }

    if (!actor.isPlayerControlled) {
        return combatFail(createCombatError('not_your_turn', 'Only the player can drop an item on this turn.', {
            actorId: actor.id,
        }));
    }

    const item = getItemDefinition(itemId);
    if (!item) {
        return combatFail(createCombatError('item_not_found', `Item "${itemId}" does not exist.`, {
            itemId,
            actorId: actor.id,
        }));
    }

    const removal = removeItem(getUnitInventory(session, actor), itemId, 1);
    if (!removal.ok) {
        return combatFail(createCombatError(
            ITEM_ERROR_TO_COMBAT_ERROR[removal.error.code],
            removal.error.message,
            { itemId, actorId: actor.id, reason: removal.error.code },
        ));
    }

    const events: CombatEvent[] = [{
        type: 'item_dropped',
        unitId: actor.id,
        itemId,
        itemName: item.name,
        quantity: 1,
        remaining: removal.data.next,
    }];

    appendCombatLog(state, events);

    return combatOk({ state, events, outcome: state.outcome });
}

/**
 * Removes a carried weapon for the rest of the fight.
 *
 * If the weapon was in hand, the unit falls back to its bare hands before the
 * weapon leaves its carried list. Costs no turn, so the fight stays on the same
 * unit. Only player-controlled units can do it, on their own turn.
 */
export function submitWeaponDrop(
    sessionId: string,
    index: number,
): CombatResult<CombatTurnResult> {
    const session = sessions.get(sessionId);
    if (!session) {
        return combatFail(createCombatError('session_not_found', `Session "${sessionId}" was not found.`, { sessionId }));
    }

    const { state } = session;
    if (state.phase === 'finished') {
        return combatFail(createCombatError('session_finished', 'This fight is already over.', { sessionId }));
    }

    const actor = currentUnit(state);
    if (!actor) {
        return combatFail(createCombatError('unit_not_found', 'The fight has no active unit.', { sessionId }));
    }

    if (!actor.isPlayerControlled) {
        return combatFail(createCombatError('not_your_turn', 'Only the player can drop a weapon on this turn.', {
            actorId: actor.id,
        }));
    }

    const carried = actor.carriedWeapons[index];
    if (!carried) {
        return combatFail(createCombatError('weapon_not_found', `No weapon at position ${index} is carried by this unit.`, {
            index,
            actorId: actor.id,
        }));
    }

    const equipped = carried.state === actor.weapon;
    if (equipped) unequipCarriedWeapon(actor);
    actor.carriedWeapons.splice(index, 1);

    const events: CombatEvent[] = [{
        type: 'weapon_dropped',
        unitId: actor.id,
        weaponId: carried.weaponId,
        weaponName: carried.state.name,
        equipped,
    }];

    appendCombatLog(state, events);

    return combatOk({ state, events, outcome: state.outcome });
}

/**
 * Everything an AI unit needs to decide one turn.
 *
 * The session's `elementIndex` and `random` are module-private, so this seam is
 * what lets the decider (`services/combat/combatAi`) stay a pure function while
 * still reading the same maths and the same RNG stream the real fight uses. It
 * also folds the profile and the difficulty knobs in, so a consideration never
 * has to re-derive them. The player's side always gets `AI_BEST_TUNING`; the
 * difficulty only degrades the opponents.
 */
export function getCombatDecisionContext(
    sessionId: string,
    unitId?: string,
): CombatResult<AiDecisionContext> {
    const session = sessions.get(sessionId);
    if (!session) {
        return combatFail(createCombatError('session_not_found', `Session "${sessionId}" was not found.`, { sessionId }));
    }

    const { state, elementIndex, random, difficulty, playerSide } = session;
    const actor = unitId ? findUnit(state, unitId) : currentUnit(state);
    if (!actor) {
        return combatFail(createCombatError('unit_not_found', `Unit "${unitId ?? 'active'}" was not found.`, { unitId }));
    }

    const tuning = actor.side === playerSide ? AI_BEST_TUNING : resolveAiTuning(difficulty);
    return combatOk({
        state,
        actor,
        previews: buildActionPreviews(state, actor),
        elementIndex,
        random,
        difficulty,
        profile: actor.aiProfile,
        tuning,
        thresholds: effectiveThresholds(actor.aiProfile, tuning),
        history: { recentEvents: state.log.slice(-60) },
        inventory: getUnitInventory(session, actor),
    });
}

/**
 * What an action would do to one target, without rolling randomness.
 *
 * For the HUD's target preview, so it never advances the fight. Damage comes
 * whole from the damage chain; healing is the action's flat `heal`, which is
 * all the resolver pays out in one go.
 */
export function previewCombatDamage(
    sessionId: string,
    actorUnitId: string,
    actionId: string,
    targetUnitId: string,
): CombatResult<CombatActionImpact> {
    const session = sessions.get(sessionId);
    if (!session) {
        return combatFail(createCombatError('session_not_found', `Session "${sessionId}" was not found.`, { sessionId }));
    }

    const { state, elementIndex, random } = session;
    const actor = findUnit(state, actorUnitId);
    const target = findUnit(state, targetUnitId);
    if (!actor || !target) {
        return combatFail(createCombatError('unit_not_found', 'Attacker or target was not found.', {
            actorUnitId,
            targetUnitId,
        }));
    }

    const action = actor.actions.find((candidate) => candidate.id === actionId);
    if (!action) {
        return combatFail(createCombatError('action_not_found', `Action "${actionId}" is not known to this unit.`, {
            actionId,
            actorId: actor.id,
        }));
    }

    // One preview chain for the whole game: `damagePreview` reads the same inputs
    // a real hit would use, minus the dice, and without the fight's spent state
    // (health lost, guard, lanes), so the HUD shows a stable number.
    return combatOk(previewImpact({
        actor,
        action,
        target,
        units: state.units,
        elementIndex,
        random,
        timePhase: effectiveTimePhase(state),
        weather: state.weather ?? null,
        nominal: true,
    }));
}

/**
 * Submits the active unit's action and advances the fight.
 *
 * The returned events are only the ones this step produced; `state.log` keeps
 * the whole fight.
 */
export function submitCombatAction(
    sessionId: string,
    request: CombatActionRequest,
): CombatResult<CombatTurnResult> {
    const session = sessions.get(sessionId);
    if (!session) {
        return combatFail(createCombatError('session_not_found', `Session "${sessionId}" was not found.`, { sessionId }));
    }

    const { state, elementIndex, random } = session;
    if (state.phase === 'finished') {
        return combatFail(createCombatError('session_finished', 'This fight is already over.', { sessionId }));
    }

    const actor = currentUnit(state);
    if (!actor) {
        return combatFail(createCombatError('unit_not_found', 'The fight has no active unit.', { sessionId }));
    }

    const action = actor.actions.find((candidate) => candidate.id === request.actionId);
    if (!action) {
        return combatFail(createCombatError('action_not_found', `Action "${request.actionId}" is not known to this unit.`, {
            actionId: request.actionId,
            actorId: actor.id,
        }));
    }

    const availability = actionAvailability(state, actor, action);
    if (availability) {
        return combatFail(createCombatError(
            availability,
            AVAILABILITY_MESSAGES[availability] ?? 'This action cannot be used now.',
            { actionId: action.id, actorId: actor.id },
        ));
    }

    if (action.kind === 'inventory') {
        return submitInventoryAction(session, actor, request);
    }

    const validation = validateTargetRule(state, actor, action, request.targetId);
    if (validation.error) return combatFail(validation.error);

    // An anchor mark consumes itself and cancels the bearer's action, spending
    // the turn without paying costs.
    const anchor = anchorForAction(actor, action.kind);
    if (anchor) {
        actor.effects = actor.effects.filter((effect) => effect !== anchor);
        const events: CombatEvent[] = [
            { type: 'effect_expired', unitId: actor.id, effectId: anchor.effectId },
            { type: 'action_cancelled', unitId: actor.id, actionId: action.id, effectId: anchor.effectId },
            { type: 'turn_ended', unitId: actor.id },
        ];
        const outcome = evaluateOutcome(state);
        if (outcome) {
            state.phase = 'finished';
            state.outcome = outcome;
            events.push({ type: 'combat_ended', outcome, reason: outcomeReason(outcome) });
        } else {
            const advance = advanceToNextUnit(state, random);
            events.push(...advance.events);
            settleOutcomeAfterAdvance(state, events, random, session, advance.unit);
        }
        appendCombatLog(state, events);
        return combatOk({ state, events, outcome: state.outcome });
    }

    // A stored impulse (`temporal_impulse`) sharpens the next matching skill or
    // takes a turn off its cooldown.
    const impulse = nextActionBonusFor(actor, action.elementId);
    const effectiveAction = impulse && impulse.accuracy > 0
        ? { ...action, accuracy: Math.min(100, action.accuracy + impulse.accuracy) }
        : action;

    // A status granting a free crossing (`Cloudstep`, `Windborne`) lets its
    // holder step to the other line without spending the turn: the move
    // resolves on the spots and the turn keeps going, like a weapon switch.
    if (action.kind === 'switch_line' && laneChangeFree(actor)) {
        const resolved = resolveCombatAction({
            state,
            actor,
            action: effectiveAction,
            target: validation.target,
            elementIndex,
            random,
        });
        appendCombatLog(state, resolved.events);
        return combatOk({
            state,
            events: resolved.events,
            outcome: resolved.outcome ?? state.outcome,
        });
    }

    // A `shock`-style status may interrupt the action as it begins. The costs
    // are still paid, the status is consumed and the turn ends without an
    // action resolving.
    const interrupt = checkInterrupt(actor, effectiveAction, random);

    // The action's resource costs. A `hangover`-style status charges the
    // spender once the pools actually dropped: paying mana or stamina
    // triggers any spend trigger the payer carries.
    const poolsBefore = { mana: actor.currentMana, stamina: actor.currentStamina };
    const events: CombatEvent[] = payCosts(actor, effectiveAction);
    if (impulse && impulse.cooldown > 0 && actor.cooldowns[action.id] !== undefined) {
        const remaining = actor.cooldowns[action.id] - impulse.cooldown;
        if (remaining <= 0) delete actor.cooldowns[action.id];
        else actor.cooldowns[action.id] = remaining;
    }
    const spentMana = Math.max(0, poolsBefore.mana - actor.currentMana);
    const spentStamina = Math.max(0, poolsBefore.stamina - actor.currentStamina);
    if (spentMana > 0 || spentStamina > 0) {
        events.push(...applySpendTriggers(state, actor, { mana: spentMana, stamina: spentStamina }));
    }

    let actionOutcome: CombatOutcome | null = null;
    if (interrupt) {
        actor.effects = actor.effects.filter((effect) => effect !== interrupt);
        events.push({ type: 'effect_expired', unitId: actor.id, effectId: interrupt.effectId });
        events.push({
            type: 'action_interrupted',
            unitId: actor.id,
            actionId: action.id,
            effectId: interrupt.effectId,
            statusEffect: interrupt.statusEffect,
        });
    } else {
        // A field trap the actor carries (Standing On Thin Ice / Frozen Earth)
        // rolls as the action begins: the trip costs health, never the turn.
        events.push(...applyActionTriggers(state, actor, effectiveAction, random));
        const resolved = resolveCombatAction({
            state,
            actor,
            action: effectiveAction,
            target: validation.target,
            elementIndex,
            random,
            mode: request.mode,
            // Ammo is spent against the actor's live inventory, so arrows shot in
            // this fight leave the quiver when it is flushed back to the store.
            unitInventory: getUnitInventory(session, actor),
        });
        events.push(...resolved.events);
        actionOutcome = resolved.outcome;
    }

    // The actor's own turn ends: its turn-scoped abilities bank the turn and may
    // fire (a soul transforms, a tree summons). A unit killed by its own action
    // (a reflection) does not get a turn end.
    if (!actionOutcome && actor.status === 'alive') {
        events.push(...resolveUnitTurnEnd(state, actor, random));
        // Burn pays at the END of its bearer's turn; Overheat gains its stack
        // and may burst here.
        events.push(...tickTurnEndEffects(actor, random));
        // Pending echo marks resolve at their bearer's turn end.
        resolveTurnEndEchoes(actor, events, random);
        // `turn_end` statuses (`Ranged Veil`) expire right after their holder
        // acts — they guard exactly one of the holder's turns.
        events.push(...expireTurnEndEffects(actor));
    }

    // A phase transition must resolve before the outcome: a wave called in by a
    // threshold keeps the fight alive, and a cleared wave brings the boss back
    // instead of leaving it warded in the rear.
    advanceBossMechanics(state, events);
    const outcome = actionOutcome ?? evaluateOutcome(state);
    events.push({ type: 'turn_ended', unitId: actor.id });

    if (outcome) {
        state.phase = 'finished';
        state.outcome = outcome;
        flushUnitInventoriesToStore(session);
        events.push({ type: 'combat_ended', outcome, reason: outcomeReason(outcome) });
        if (outcome === 'victory') events.push(...resolveLootOnVictory(state, random, session.loot));
    } else {
        const advance = advanceToNextUnit(state, random);
        events.push(...advance.events);
        settleOutcomeAfterAdvance(state, events, random, session, advance.unit);
    }

    appendCombatLog(state, events);

    return combatOk({ state, events, outcome: state.outcome });
}

/**
 * Submits an inventory action: uses an item from the actor's inventory.
 *
 * Items are consumed from the unit's inventory and their effects are applied
 * immediately. The turn ends after use.
 */
function submitInventoryAction(
    session: CombatSession,
    actor: CombatUnit,
    request: CombatActionRequest,
): CombatResult<CombatTurnResult> {
    const { state, random } = session;

    if (!request.itemId) {
        return combatFail(createCombatError('item_not_found', 'No item was specified.', {
            actorId: actor.id,
        }));
    }

    const unitInventory = getUnitInventory(session, actor);
    const itemUse = useItemInCombat(
        state,
        actor,
        unitInventory,
        { item_id: request.itemId, target_id: request.targetId },
        { elementIndex: session.elementIndex, random },
    );

    if (!itemUse.success) {
        const inventoryCode = itemUse.error?.code;
        return combatFail(createCombatError(
            inventoryCode ? ITEM_ERROR_TO_COMBAT_ERROR[inventoryCode] : 'item_not_usable',
            itemUse.error?.message ?? 'Item cannot be used.',
            { itemId: request.itemId, actorId: actor.id, reason: inventoryCode },
        ));
    }

    const events: CombatEvent[] = [
        {
            type: 'action_used',
            actorId: actor.id,
            actionId: 'inventory',
            actionName: itemUse.item_id,
            kind: 'inventory',
            targetIds: itemUse.target_id ? [itemUse.target_id] : [],
        },
        ...itemUse.events,
    ];

    if (actor.status === 'alive') {
        events.push(...resolveUnitTurnEnd(state, actor, random));
        events.push(...tickTurnEndEffects(actor, random));
        events.push(...expireTurnEndEffects(actor));
    }

    // Item heals can cross a boss threshold too; resolve the phase before the
    // outcome so the wave is already on the field when the turn is checked.
    advanceBossMechanics(state, events);
    const outcome = evaluateOutcome(state);
    events.push({ type: 'turn_ended', unitId: actor.id });

    if (outcome) {
        state.phase = 'finished';
        state.outcome = outcome;
        flushUnitInventoriesToStore(session);
        events.push({ type: 'combat_ended', outcome, reason: outcomeReason(outcome) });
        if (outcome === 'victory') events.push(...resolveLootOnVictory(state, random, session.loot));
    } else {
        const advance = advanceToNextUnit(state, random);
        events.push(...advance.events);
        settleOutcomeAfterAdvance(state, events, random, session, advance.unit);
    }

    appendCombatLog(state, events);

    return combatOk({ state, events, outcome: state.outcome });
}

/** Gets a unit's live inventory within one session (the shared pool for party units). */
function getUnitInventory(session: CombatSession, unit: CombatUnit): Record<string, number> {
    return session.inventories.get(unit.id)
        ?? (unit.side === session.playerSide ? session.partyInventory : {});
}

/**
 * Writes the unified party inventory back to the store.
 *
 * Called whenever a fight ends — victory, defeat, flee or abandon — so items spent
 * during the fight (and any that were added) survive into the next one. The store
 * map is mutated in place, so a reference taken earlier stays valid. Opponent
 * stocks never persist.
 *
 * Fights started with `persistInventories: false` skip this entirely: their
 * entities were called up for one battle, and what they carried dies with it.
 */
function flushUnitInventoriesToStore(session: CombatSession): void {
    if (!session.persistInventories) return;

    const stored = getInventory(PLAYER_ENTITY_ID);
    for (const key of Object.keys(stored)) delete stored[key];
    for (const [itemId, quantity] of Object.entries(session.partyInventory)) {
        if (quantity > 0) stored[itemId] = quantity;
    }
}

/**
 * Rolls the defeated enemies' loot when a fight ends in victory.
 *
 * The party's best loot bonus (King's Longsword) multiplies every chance, so the weapon a
 * survivor carries decides how generous the drop is.
 */
function resolveLootOnVictory(
    state: CombatState,
    random: CombatRandom,
    lootTables: Map<string, LootEntry[]>,
): CombatEvent[] {
    const defeated = state.units
        .filter((unit) => unit.side === 'enemies' && unit.status !== 'alive')
        // A unit that ran away kept what it was carrying.
        .filter((unit) => unit.flags.fled !== true)
        .map((unit) => ({ unit, loot: lootTables.get(unit.id) ?? [] }))
        .filter((entry) => entry.loot.length > 0);

    if (defeated.length === 0) return [];
    return rollCombatLoot(defeated, lootChanceMultiplier(state.units), random);
}

async function getEntityData(entityId: string, entityType: 'character' | 'mob') {
    return entityType === 'mob' ? await getMobData(entityId) : await getCharacterData(entityId);
}

/**
 * Refills every living player-controlled unit's mana and stamina to its maximum.
 *
 * Used by the in-combat secret code. Costs no turn and keeps the active unit where
 * it is; only the resource pools change, through `changeResource` so the arena and
 * log receive the same `resource_changed` feedback as any other restore.
 */
export function restoreCombatResources(sessionId: string): CombatResult<CombatTurnResult> {
    const session = sessions.get(sessionId);
    if (!session) {
        return combatFail(createCombatError('session_not_found', `Session "${sessionId}" was not found.`, { sessionId }));
    }

    const { state } = session;
    if (state.phase === 'finished') {
        return combatFail(createCombatError('session_finished', 'This fight is already over.', { sessionId }));
    }

    const events: CombatEvent[] = [];
    for (const unit of state.units) {
        if (unit.status !== 'alive' || !unit.isPlayerControlled) continue;

        const stats = effectiveStats(unit);
        events.push(...changeResource(unit, 'mana', stats.maxMana - unit.currentMana));
        events.push(...changeResource(unit, 'stamina', stats.maxStamina - unit.currentStamina));
    }

    if (events.length > 0) appendCombatLog(state, events);
    return combatOk({ state, events, outcome: state.outcome });
}

/** Abandons a fight and releases its session. */
export function endCombat(sessionId: string): CombatResult<CombatState> {
    const session = sessions.get(sessionId);
    if (!session) {
        return combatFail(createCombatError('session_not_found', `Session "${sessionId}" was not found.`, { sessionId }));
    }

    const { state } = session;
    state.phase = 'finished';
    flushUnitInventoriesToStore(session);
    sessions.delete(sessionId);
    return combatOk(state);
}

/** Releases every session (tests, returning to the title screen). */
export function clearCombatSessions(): void {
    for (const session of sessions.values()) {
        flushUnitInventoriesToStore(session);
    }

    sessions.clear();
    sessionCounter = 0;
}

/** Lists every authored encounter. */
export function listEncounters(): Promise<CombatEncounter[]> {
    return getAllEncounters();
}

/** Reads one authored encounter, or `null` when it does not exist. */
export function readEncounter(encounterId: string): Promise<CombatEncounter | null> {
    return getEncounter(encounterId);
}
