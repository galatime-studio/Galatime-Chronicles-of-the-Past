/**
 * A whole fight, playable, in one component.
 *
 * Drop it on any screen with an encounter and it runs the battle end to end: it
 * opens a session through `controllers/combatController`, walks the turn queue,
 * hands the player their own turns, plays everyone else's, and closes the session
 * when the fight is over. The caller supplies the fight, the side drawn on the
 * left, a sprite resolver and an `onFinish` callback. `onFinish` reports the
 * outcome from the player's point of view, not the semantic allies side.
 *
 * Whose turn it is decides what is drawn. A unit the player controls gets the
 * action HUD and picks an action (and, when the action needs one, a target on the
 * board); while anybody else is acting the arena stands alone. `CombatBattle` owns
 * that rule, so any screen composing it inherits the same behaviour.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import {
    endCombatSession,
    fetchCombatActions,
    fetchCombatDecisionContext,
    fetchCombatInventory,
    fetchCombatWeapons,
    restoreCombatResources,
    startCombatEncounter,
    takeCombatAction,
    takeCombatItemDrop,
    takeCombatWeaponDrop,
    takeCombatWeaponSwitch,
    takeCombatWeaponUnequip,
    type CombatInventoryEntry,
    type CombatWeaponEntry,
} from '../../../controllers/combatController';
import { previewCombatAttack } from '../../../controllers/damageController';
import { playSfx } from '../../../controllers/audioController';
import { elementSfxId } from '../../../utils/elementSfx';
import { DAMAGE_SFX_ID, LANE_CHANGE_SFX_ID } from '../../../constants/CombatSoundConstants';
import { chooseCombatAction } from '../../../services/combat/combatAi';
import { snapshotCombatState } from './battle/combatSnapshot';
import CommonButton from '../../common/CommonButton';
import CommonPopup from '../../common/CommonPopup';
import type {
    CombatAction,
    CombatActionImpact,
    CombatActionPreview,
    CombatActionRequest,
    CombatEncounter as CombatEncounterData,
    CombatEvent,
    CombatOutcome,
    CombatSide,
    CombatState,
    StartCombatOptions,
} from '../../../types/CombatType';
import { useGame, useControlListener } from '../../../context/GameContext';
import type { ControlId } from '../../../constants/ControlConstants';
import { useSecretCode } from '../../../hooks/useSecretCode';
import { usePrefersReducedMotion } from '../../../hooks/usePrefersReducedMotion';
import { resolveCombatControlAction } from '../../../utils/combatHotkeys';
import { CombatInventoryPopup, type CombatFallenAlly } from './hud/CombatInventoryPopup';
import { buildArenaSequence, type ArenaSequence } from './battle/combatArenaSequence';
import { CombatBattle } from './battle/CombatBattle';
import { outcomeForPlayer, selectTurnUnit, toAttackCards } from './battle/combatBattleView';
import type { CombatSpriteResolver } from './battle/combatBattleView';

/**
 * How long an opponent's move is left on screen before it resolves.
 *
 * Kept short: the arena's own choreography now supplies the pacing after the move, so a
 * long pre-move pause would only make every enemy turn drag.
 */
const DEFAULT_AI_DELAY_MS = 350;

export interface CombatEncounterProps {
    /** Authored fight to run. Use `encounterId` instead to load one from disk. */
    encounter?: CombatEncounterData;
    /** Id of an authored encounter in `data/combat/encounters`. */
    encounterId?: string;
    /** Resolves a unit's sprite; supplied by the app, which owns the sprite index. */
    resolveSpriteUrl?: CombatSpriteResolver;
    /** Called once when the fight ends, with its outcome and final state. */
    onFinish?: (outcome: CombatOutcome, state: CombatState) => void;
    /**
     * Called after every resolved step with only the events that step produced,
     * plus the fight as it stands. Goal: a screen can narrate the maths.
     *
     * Held in a ref internally, so passing an inline closure does not restart the
     * fight.
     */
    onEvents?: (events: readonly CombatEvent[], state: CombatState) => void;
    /** Overrides `gameState.settings.fightingTooltipVisible` for previews. */
    tooltipVisible?: boolean;
    /** Attack grid shape; defaults to the HUD's 2x2. */
    gridConfig?: { columns: number; rows: number };
    /**
     * Whether the player is offered the flee movement.
     *
     * Survival sets it to `false`: a run is fought to the last body, so there is
     * no escape from a wave. Defaults to `true`.
     */
    showFlee?: boolean;
    /**
     * Which semantic side is drawn on the left of the board.
     *
     * There is no canonical orientation in the generalized battle: the caller
     * chooses where each side stands. The other side is drawn on the right.
     */
    leftSide: CombatSide;
    /**
     * Overrides `gameState.settings.combatAnimations` for this fight.
     *
     * Survival Mode keeps the choice with the save, so opening a save applies its
     * own preference even when the running settings belong to another chronicle.
     */
    animationsEnabled?: boolean;
    /** Pause before an opponent's move, so the player can follow what happened. */
    aiDelayMs?: number;
    /**
     * Opens the inventory popup when the player chooses the `inventory` action, so
     * an item or weapon can be picked and, for targeted items, a target chosen on
     * the board. Off by default; Survival and the Test Playground turn it on.
     */
    inventoryPicker?: boolean;
    /**
     * Coins shown in the inventory header. Omitted where no economy exists (the
     * Test Playground), which hides the purse instead of showing a fake zero.
     */
    coins?: number;
    /**
     * Optional full-bleed arena backdrop art (Survival arenas). When it is
     * absent or fails to load, the board falls back to the procedural sky.
     */
    backdropImage?: string | null;
    /**
     * Extra options for the `startCombat` call, read once when the fight opens.
     *
     * Held in a ref like `onEvents`, so an inline object does not restart the
     * fight on every render of the screen that owns it.
     */
    startOptions?: StartCombatOptions;
    /**
     * The fight is covered by another surface (Settings over a Survival run): the
     * opponents hold their turns instead of playing on unseen.
     *
     * The session itself stays alive — only the timers that would move the fight
     * forward are dropped — so closing the surface resumes the same wave rather
     * than restarting it.
     */
    paused?: boolean;
    className?: string;
}

export function CombatEncounter({
    encounter,
    encounterId,
    resolveSpriteUrl,
    onFinish,
    onEvents,
    tooltipVisible,
    gridConfig,
    showFlee = true,
    leftSide,
    animationsEnabled,
    aiDelayMs = DEFAULT_AI_DELAY_MS,
    inventoryPicker = false,
    coins,
    backdropImage,
    startOptions,
    paused = false,
    className = '',
}: CombatEncounterProps) {
    const { t } = useTranslation('combat');
    const { gameState, isModalLayerOpen } = useGame();
    const reduceMotion = usePrefersReducedMotion();
    const [state, setState] = useState<CombatState | null>(null);
    const [failed, setFailed] = useState(false);
    /** Action the player picked that still needs a target named. */
    const [pending, setPending] = useState<CombatActionPreview | null>(null);
    /** The items and weapons carried, while the inventory popup is open. */
    const [inventoryChoices, setInventoryChoices] = useState<CombatInventoryEntry[] | null>(null);
    /** The weapons the active unit carries, read when the inventory popup opens. */
    const [weaponChoices, setWeaponChoices] = useState<CombatWeaponEntry[]>([]);
    /** The bag's help guide is layered over it; owning the flag here keeps Escape ordered. */
    const [helpOpen, setHelpOpen] = useState(false);
    /** An item chosen from the inventory that still needs a target on the board. */
    const [pendingItem, setPendingItem] = useState<{ itemId: string; name: string; targetIds: string[] } | null>(null);
    /** A revive item picked in the bag: its fallen-ally picker takes over the body. */
    const [pendingRevive, setPendingRevive] = useState<CombatInventoryEntry | null>(null);
    const [pendingFate, setPendingFate] = useState<{ actionId: string; name: string } | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    /**
     * The step being narrated, or `null` when the board is ready for the next turn.
     *
     * The backend resolves an action in one go, so this is what stops the fight from
     * jumping straight to its result: the new state is only swapped in when the blow lands.
     */
    const [sequence, setSequence] = useState<ArenaSequence | null>(null);
    /**
     * Whether the state of the playing sequence has swapped in (the impact beat).
     *
     * Reactions that depend on the new state (line changes, entrances, deaths) only
     * start once the swap has happened, so their CSS timers are measured from it.
     */
    const [impacted, setImpacted] = useState(false);

    /** Session already reported through `onFinish`, so it is only reported once. */
    const reported = useRef<string | null>(null);
    /** Kept in a ref so an inline `onEvents` never invalidates the opening effect. */
    const onEventsRef = useRef(onEvents);
    onEventsRef.current = onEvents;
    /** Start options read once at fight open, so an inline object cannot restart it. */
    const startOptionsRef = useRef(startOptions);
    startOptionsRef.current = startOptions;
    /** The resolved step waiting for its impact beat, with the events it produced. */
    const pendingRef = useRef<{ state: CombatState; events: readonly CombatEvent[] } | null>(null);
    /** Source of sequence ids, so a component can tell one step from the next. */
    const sequenceId = useRef(0);

    /** Whether the arena narrates its steps or resolves them instantly. */
    const animate = (animationsEnabled ?? gameState.settings.combatAnimations ?? true) && !reduceMotion;

    /** A step is being played: the turn has not really moved on yet. */
    const busy = sequence !== null;
    const turnUnit = state ? selectTurnUnit(state) : null;
    const playerTurn = !busy && turnUnit?.isPlayerControlled === true;

    /**
     * Every ally the open revive item may call back, carrying the same sprite
     * the board would draw for them. The bag lists them because a fallen unit
     * leaves the board — there is no corpse left there to click.
     */
    const fallenAllies = useMemo<CombatFallenAlly[]>(() => {
        if (!state || !pendingRevive) return [];

        const unitsById = new Map(state.units.map((unit) => [unit.id, unit]));
        return pendingRevive.targetIds.flatMap((unitId) => {
            const unit = unitsById.get(unitId);
            if (!unit) return [];

            return [{
                id: unit.id,
                name: unit.name,
                line: unit.line,
                spriteUrl: resolveSpriteUrl?.(unit, unit.side === leftSide ? 'left' : 'right')?.url,
            }];
        });
    }, [state, pendingRevive, resolveSpriteUrl, leftSide]);

    /** The player's actions, with usability and legal targets, for the HUD. */
    const previews = useMemo(() => {
        if (!state || !playerTurn || !turnUnit) return undefined;

        const result = fetchCombatActions(state.sessionId, turnUnit.id);
        return result.ok ? result.data : undefined;
    }, [state, playerTurn, turnUnit]);

    /**
     * What the pending action would do to each unit it may be aimed at.
     *
     * Worked out for the whole target list rather than on hover, so the board has
     * the numbers the moment the pointer arrives instead of a frame later.
     */
    const targetPreviews = useMemo(() => {
        if (!state || !pending || !turnUnit) return undefined;

        const previewsByUnit = new Map<string, CombatActionImpact>();
        for (const targetId of pending.targetIds) {
            const result = previewCombatAttack(state.sessionId, turnUnit.id, pending.action.id, targetId);
            if (result.ok) previewsByUnit.set(targetId, result.data);
        }

        return previewsByUnit;
    }, [state, pending, turnUnit]);

    /* Opening the fight — once per encounter, abandoned cleanly on unmount. */
    useEffect(() => {
        let cancelled = false;
        let opened: string | null = null;

        reported.current = null;
        setState(null);
        setPending(null);
        setPendingItem(null);
        setPendingRevive(null);
        setInventoryChoices(null);
        setNotice(null);
        setFailed(false);
        setSequence(null);
        setImpacted(false);

        void (async () => {
            // The game's difficulty decides how well the opponents play. A caller
            // that injects its own `startOptions.difficulty` still wins.
            const difficulty = gameState.settings.difficulty ?? 'normal';
            const result = encounterId
                ? await startCombatEncounter(encounterId, { difficulty, ...startOptionsRef.current })
                : encounter
                    ? await startCombatEncounter(encounter.id, { encounter, difficulty, ...startOptionsRef.current })
                    : null;

            if (!result) return;

            if (cancelled) {
                // The screen went away while the encounter was loading.
                if (result.ok) endCombatSession(result.data.sessionId);
                return;
            }

            if (!result.ok) {
                setFailed(true);
                return;
            }

            opened = result.data.sessionId;
            const opening = snapshotCombatState(null, result.data);
            setState(opening);
            onEventsRef.current?.(opening.log, opening);
        })();

        return () => {
            cancelled = true;
            if (opened) endCombatSession(opened);
            opened = null;
        };
    }, [encounter, encounterId]);

    /**
     * Sends one action and starts narrating what it did.
     *
     * The backend resolves the whole step at once, so the arena is driven from its events:
     * a choreography is built and played out, and only when it is over does the next turn
     * begin. With animations turned off — or the system asking for less motion — the new
     * state is applied immediately and the fight moves straight on.
     */
    const submit = useCallback((request: CombatActionRequest) => {
        // A step already in flight owns the board until it is done.
        if (!state || sequence) return;

        const result = takeCombatAction(state.sessionId, request);
        if (!result.ok) {
            setNotice(result.error.message);
            return;
        }

        // Play the skill/weapon sound when the action is submitted. A skill may
        // author its own track; otherwise the action's element is the fallback.
        const usedEvent = result.data.events.find((event) => event.type === 'action_used') as
            | {
                type: 'action_used';
                actionId: string;
                actionName: string;
                elementId?: string | null;
                sfxId?: string | null;
            }
            | undefined;
        if (usedEvent) {
            const id = usedEvent.sfxId
                ?? elementSfxId(usedEvent.elementId, usedEvent.actionName ?? usedEvent.actionId);
            if (id) void playSfx(id);
        }

        // A line change is choreographed at the impact when animations are on;
        // without them there is no impact to wait for, so it follows the swap.
        const lineChanged = result.data.events.some((event) => event.type === 'unit_line_changed');

        const next = snapshotCombatState(state, result.data.state);
        setNotice(null);
        setPending(null);
        setPendingItem(null);
        setPendingRevive(null);
        setInventoryChoices(null);

        const arena = animate
            ? buildArenaSequence(++sequenceId.current, result.data.events, next)
            : null;

        if (!arena) {
            if (lineChanged) void playSfx(LANE_CHANGE_SFX_ID);
            setImpacted(false);
            setState(next);
            onEventsRef.current?.(result.data.events, next);
            return;
        }

        pendingRef.current = { state: next, events: result.data.events };
        setImpacted(false);
        setSequence(arena);
    }, [state, sequence, animate]);

    /**
     * The hidden in-combat code refills the player's mana and stamina.
     *
     * It costs no turn, so the active unit stays put and the HUD simply redraws
     * from the new snapshot. A step mid-choreography is left alone: its pending
     * snapshot is already holding the next state, so the code can be entered
     * again once the board settles.
     */
    const restoreResourcesFromSecretCode = useCallback(() => {
        if (!state || state.phase !== 'active' || sequence) return;

        const result = restoreCombatResources(state.sessionId);
        if (!result.ok || result.data.events.length === 0) return;

        const next = snapshotCombatState(state, result.data.state);
        setNotice(null);
        setState(next);
        onEventsRef.current?.(result.data.events, next);
        void playSfx('learn_skill');
    }, [state, sequence]);

    useSecretCode('combatRestore', restoreResourcesFromSecretCode);

    /**
     * Plays the choreography: the blow lands at IMPACT, the turn resumes at TOTAL.
     *
     * Holding the new state back until the impact is what lets the health bars drain *with*
     * the hit instead of the instant the action is submitted.
     */
    useEffect(() => {
        if (!sequence) return undefined;

        const impact = window.setTimeout(() => {
            const pendingStep = pendingRef.current;
            if (!pendingStep) return;

            // The sound only lands with the reaction it narrates: a landed
            // damaging hit. Line changes play their cue when their own beat starts.
            if (sequence.hits.some((hit) => hit.kind === 'damage' && hit.isHit)) {
                void playSfx(DAMAGE_SFX_ID);
            }

            pendingRef.current = null;
            setImpacted(true);
            setState(pendingStep.state);
            onEventsRef.current?.(pendingStep.events, pendingStep.state);
        }, sequence.impactAtMs);

        // A line-change beat is scheduled after whatever caused it (a death, an
        // attack), so its sound follows the same clock as its animation.
        const laneStart = sequence.animations.reduce((earliest, animation) => (
            animation.type === 'laneSwitch'
            || animation.type === 'holdDeploy'
            || animation.type === 'holdAdvance'
                ? Math.min(earliest, animation.startMs)
                : earliest
        ), Number.POSITIVE_INFINITY);
        const laneCue = Number.isFinite(laneStart)
            ? window.setTimeout(() => {
                void playSfx(LANE_CHANGE_SFX_ID);
            }, laneStart)
            : undefined;

        const settle = window.setTimeout(() => {
            pendingRef.current = null;
            setSequence(null);
            setImpacted(false);
        }, sequence.totalMs);

        return () => {
            window.clearTimeout(impact);
            window.clearTimeout(settle);
            if (laneCue !== undefined) window.clearTimeout(laneCue);
        };
    }, [sequence]);

    /** Everyone the player does not own takes their turn on a short timer. */
    useEffect(() => {
        // Covered by another surface: the timer is cancelled rather than left
        // running, so no opponent moves while the player cannot see the board.
        if (paused) return undefined;
        if (!state || state.phase !== 'active' || !turnUnit || playerTurn) return undefined;
        // The next turn waits for the current one to finish playing.
        if (sequence) return undefined;

        const timer = window.setTimeout(() => {
            const context = fetchCombatDecisionContext(state.sessionId, turnUnit.id);
            const request = context.ok ? chooseCombatAction(context.data) : null;

            if (request) submit(request);
            else setNotice(t('combat.stalled'));
        }, turnUnit.aiProfile?.pace ?? aiDelayMs);

        return () => window.clearTimeout(timer);
    }, [state, turnUnit, playerTurn, aiDelayMs, submit, t, sequence, paused]);

    /* Reporting the end of the fight, once — after the last blow has been shown. */
    useEffect(() => {
        if (!state || sequence || state.phase !== 'finished' || !state.outcome) return;
        if (reported.current === state.sessionId) return;

        reported.current = state.sessionId;
        onFinish?.(outcomeForPlayer(state, state.outcome) ?? state.outcome, state);
    }, [state, sequence, onFinish]);

    /** Playing a card: resolve it, or start choosing who it lands on. */
    const handleAction = useCallback((action: CombatAction) => {
        // Nothing may be picked while the previous step is still playing.
        if (sequence) return;

        const preview = previews?.find((candidate) => candidate.action.id === action.id);

        // A card the backend already refused is drawn disabled, but a click must never slip
        // through and spend the turn on a rejection.
        if (preview && !preview.usable) return;

        // While an action is waiting for its target, only that action can be clicked again
        // (to cancel it). Every other card is dimmed and must not respond.
        if (pending) {
            if (pending.action.id === action.id) setPending(null);
            return;
        }

        // Same for an item whose target is being picked on the board.
        if (pendingItem || pendingRevive) return;

        setPendingFate(null);

        // The inventory is not an attack: the popup chooses the item, and — for a
        // single-target item — the board then chooses who it lands on.
        if (action.kind === 'inventory') {
            if (!inventoryPicker || !state || !turnUnit) return;

            const result = fetchCombatInventory(state.sessionId, turnUnit.id);
            if (!result.ok) {
                setNotice(result.error.message);
                return;
            }

            const weapons = fetchCombatWeapons(state.sessionId, turnUnit.id);
            if (!weapons.ok) {
                setNotice(weapons.error.message);
                return;
            }

            // An empty bag still opens the popup: the player sees the panel and
            // its empty state rather than a notice that flashes and is gone.
            setPending(null);
            setWeaponChoices(weapons.data);
            setInventoryChoices(result.data);
            return;
        }

        // Rune of Fate offers its two techniques before the cast is submitted.
        if (action.runeFate) {
            setPending(null);
            setPendingFate({ actionId: action.id, name: action.name });
            return;
        }

        if (action.targeting !== 'any_one') {
            submit({ actionId: action.id });
            return;
        }

        setPending(preview ?? null);
    }, [pending, pendingItem, pendingRevive, previews, submit, inventoryPicker, state, turnUnit, sequence]);

    /**
     * Keyboard shorthand for the HUD cards.
     *
     * Each card answers to a control (`Q` for the weapon, `E` for the bag, `1`–`4` for the
     * skills, …), so a turn can be played without the pointer. The action is resolved in the
     * card order the HUD draws, so the key printed on a card presses exactly that card.
     */
    const runHotkey = useCallback((controlId: ControlId) => {
        // Another unit's turn, a narrated step or a surface on top owns the board.
        if (!state || !turnUnit || !playerTurn || paused) return;
        // The rune choice owns the board until one of its techniques is picked.
        if (pendingFate) return;
        // The bag is a surface of its own: its key closes it, the other keys wait.
        if (inventoryChoices) {
            if (controlId === 'inventory') {
                setPendingRevive(null);
                setHelpOpen(false);
                setInventoryChoices(null);
            }
            return;
        }

        const skillIds = toAttackCards(turnUnit.actions, previews, turnUnit).map((card) => card.id);
        const action = resolveCombatControlAction(controlId, turnUnit.actions, skillIds);
        if (action) handleAction(action);
    }, [state, turnUnit, playerTurn, paused, pendingFate, inventoryChoices, previews, handleAction]);

    useControlListener({
        melee: () => runHotkey('melee'),
        inventory: () => runHotkey('inventory'),
        defend: () => runHotkey('defend'),
        rest: () => runHotkey('rest'),
        switchLine: () => runHotkey('switchLine'),
        skill1: () => runHotkey('skill1'),
        skill2: () => runHotkey('skill2'),
        skill3: () => runHotkey('skill3'),
        skill4: () => runHotkey('skill4'),
    }, { mutedByModal: true });

    /**
     * An item was chosen: submit it, or hide the inventory while the player picks
     * its target on the board. Cancelling that target brings the inventory back.
     *
     * A revive skips the board: fallen units are already gone from it, so the bag
     * itself becomes the picker and lists the allies the item may call back.
     */
    const handleInventoryChoice = useCallback((entry: CombatInventoryEntry) => {
        if (entry.target === 'dead_ally') {
            if (entry.targetIds.length === 0) return;
            setPendingItem(null);
            setPendingRevive(entry);
            return;
        }

        if (entry.targetIds.length === 0) {
            setInventoryChoices(null);
            submit({ actionId: 'inventory', itemId: entry.itemId });
            return;
        }

        setPendingItem({ itemId: entry.itemId, name: entry.name, targetIds: entry.targetIds });
    }, [submit]);

    /** A fallen ally was picked: spend the revive on them and put the bag away. */
    const handleReviveTarget = useCallback((entry: CombatInventoryEntry, unitId: string) => {
        if (!entry.targetIds.includes(unitId)) return;

        setPendingRevive(null);
        setHelpOpen(false);
        setInventoryChoices(null);
        submit({ actionId: 'inventory', itemId: entry.itemId, targetId: unitId });
    }, [submit]);

    /**
     * Refreshes the lists behind an open inventory. Equipping and unequipping
     * keep the popup up, so its badges, costs and action button must follow the
     * new loadout without closing and reopening it.
     */
    const refreshInventoryChoices = useCallback((sessionId: string, unitId: string) => {
        const inventory = fetchCombatInventory(sessionId, unitId);
        if (inventory.ok) setInventoryChoices(inventory.data);

        const weapons = fetchCombatWeapons(sessionId, unitId);
        if (weapons.ok) setWeaponChoices(weapons.data);
    }, []);

    /**
     * A weapon was chosen: it is swapped into hand straight away.
     *
     * Costs no turn, so the fight is not advanced and no opponent moves. The
     * refreshed state is applied immediately, which re-derives the weapon card and
     * the swings the HUD offers.
     */
    const handleWeaponChoice = useCallback((entry: CombatWeaponEntry) => {
        if (!state || !turnUnit || sequence || pendingItem || pending) return;
        if (!entry.usable || entry.equipped) return;

        const result = takeCombatWeaponSwitch(state.sessionId, entry.index);
        if (!result.ok) {
            setNotice(result.error.message);
            return;
        }

        const next = snapshotCombatState(state, result.data.state);
        setNotice(null);
        setState(next);
        onEventsRef.current?.(result.data.events, next);
        refreshInventoryChoices(next.sessionId, turnUnit.id);
    }, [state, sequence, pending, pendingItem, turnUnit, refreshInventoryChoices]);

    /**
     * The weapon in hand is put away: the unit is left bare-handed but keeps the
     * weapon carried, so it can be drawn again later. Like a swap, it costs no
     * turn and the refreshed state replaces the board immediately.
     */
    const handleWeaponUnequip = useCallback(() => {
        if (!state || !turnUnit || sequence || pendingItem || pending) return;

        const result = takeCombatWeaponUnequip(state.sessionId);
        if (!result.ok) {
            setNotice(result.error.message);
            return;
        }

        const next = snapshotCombatState(state, result.data.state);
        setNotice(null);
        setState(next);
        onEventsRef.current?.(result.data.events, next);
        refreshInventoryChoices(next.sessionId, turnUnit.id);
    }, [state, sequence, pending, pendingItem, turnUnit, refreshInventoryChoices]);

    /**
     * One unit of the selected item is discarded. It costs no turn, so the popup
     * stays open and its grid/detail refresh from the service's live inventory.
     */
    const handleItemDrop = useCallback((entry: CombatInventoryEntry) => {
        if (!state || !turnUnit || sequence || pendingItem || pending) return;

        const result = takeCombatItemDrop(state.sessionId, entry.itemId);
        if (!result.ok) {
            setNotice(result.error.message);
            return;
        }

        const next = snapshotCombatState(state, result.data.state);
        setNotice(null);
        setState(next);
        onEventsRef.current?.(result.data.events, next);
        refreshInventoryChoices(next.sessionId, turnUnit.id);
    }, [state, sequence, pending, pendingItem, turnUnit, refreshInventoryChoices]);

    /**
     * The selected weapon leaves the carried list for the rest of the fight. If it
     * was in hand, the service has already fallen back to bare hands. No turn is
     * spent, so the bag stays open on the refreshed loadout.
     */
    const handleWeaponDrop = useCallback((entry: CombatWeaponEntry) => {
        if (!state || !turnUnit || sequence || pendingItem || pending) return;

        const result = takeCombatWeaponDrop(state.sessionId, entry.index);
        if (!result.ok) {
            setNotice(result.error.message);
            return;
        }

        const next = snapshotCombatState(state, result.data.state);
        setNotice(null);
        setState(next);
        onEventsRef.current?.(result.data.events, next);
        refreshInventoryChoices(next.sessionId, turnUnit.id);
    }, [state, sequence, pending, pendingItem, turnUnit, refreshInventoryChoices]);

    /** Closing the bag also drops any help layer or revive picker still stacked over it. */
    const closeInventory = useCallback(() => {
        setHelpOpen(false);
        setPendingRevive(null);
        setInventoryChoices(null);
    }, []);

    /**
     * Backs out of the current choice: a pending target goes first, then the
     * inventory itself. Cancelling an item target brings the inventory back, and
     * backing out of the revive picker likewise returns to the bag.
     */
    const cancelSelection = useCallback(() => {
        if (pendingRevive) {
            setPendingRevive(null);
            return;
        }
        if (pending || pendingItem || pendingFate) {
            setPending(null);
            setPendingItem(null);
            setPendingFate(null);
            return;
        }
        setInventoryChoices(null);
    }, [pending, pendingItem, pendingRevive, pendingFate]);

    /**
     * Escape cancels the selection in progress, the same as the ESC button.
     *
     * Registered in the capture phase and stops propagation, so while a selection is
     * open the screen's Back control (bound to the same key) does not also fire. Back
     * only gets Escape once nothing here is left to cancel.
     */
    useEffect(() => {
        if (helpOpen || (!pending && !pendingItem && !pendingRevive && !pendingFate && !inventoryChoices)) return undefined;

        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            // A prompt layered over the selection (the drop confirmation) owns
            // Escape while it is open; the bag only backs out once it has closed.
            if (isModalLayerOpen()) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            cancelSelection();
        };

        window.addEventListener('keydown', onKeyDown, true);
        return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [helpOpen, pending, pendingItem, pendingRevive, pendingFate, inventoryChoices, cancelSelection, isModalLayerOpen]);

    /** A sprite was clicked: it is a target only while one is being chosen. */
    const handleEntitySelect = useCallback((unitId: string) => {
        if (sequence) return;

        if (pendingItem) {
            if (pendingItem.targetIds.includes(unitId)) {
                submit({ actionId: 'inventory', itemId: pendingItem.itemId, targetId: unitId });
            }
            return;
        }

        if (!pending || !pending.targetIds.includes(unitId)) return;
        submit({ actionId: pending.action.id, targetId: unitId });
    }, [sequence, pending, pendingItem, submit]);

    if (failed) {
        return <p className={`text-2xs text-galatime-inkMuted ${className}`}>{t('combat.startFailed')}</p>;
    }

    if (!state) {
        return <p className={`text-2xs text-galatime-inkMuted ${className}`}>{t('combat.loading')}</p>;
    }

    // Whose turn it is is no longer announced here: the board marks the acting
    // unit with the selector icon itself. What remains is what the fight waits on.
    const label = notice
        ?? (!busy && state.phase === 'finished' && state.outcome
            ? t(`combat.outcome.${outcomeForPlayer(state, state.outcome) ?? state.outcome}`)
            : busy && sequence?.actionName
                ? (sequence.actorName
                    ? t('combat.acting', { actor: sequence.actorName, action: sequence.actionName })
                    : sequence.actionName)
                : pendingFate
                    ? t('combat.fateChoice', { action: pendingFate.name })
                    : pendingItem
                    ? t('combat.pickTarget', { action: pendingItem.name })
                    : pending
                        ? t('combat.pickTarget', { action: pending.action.name })
                        : '');

    return (
        <section className={`relative flex min-h-0 flex-col ${className}`}>
            {/* The board carries the fight; whose turn it is decides what sits under it */}
            <CombatBattle
                state={state}
                sequence={sequence}
                impacted={impacted}
                animationsEnabled={animate}
                previews={previews}
                pendingActionId={pending?.action.id ?? null}
                targetIds={pending?.targetIds ?? pendingItem?.targetIds}
                targetPreviews={targetPreviews}
                resolveSpriteUrl={resolveSpriteUrl}
                onActionSelect={handleAction}
                onExtraMovementSelect={handleAction}
                onEntitySelect={handleEntitySelect}
                hint={label}
                onCancelSelection={pending || pendingItem || pendingFate ? cancelSelection : undefined}
                tooltipVisible={tooltipVisible}
                gridConfig={gridConfig}
                showFlee={showFlee}
                leftSide={leftSide}
                backdropImage={backdropImage}
                className="h-full"
            />

            {/* Rune of Fate asks which half of the rune line to open. */}
            {pendingFate && (
                <div className="absolute inset-x-0 bottom-4 z-40 flex justify-center gap-2">
                    <CommonButton
                        variant="primary"
                        onPress={() => {
                            submit({ actionId: pendingFate.actionId, mode: 'burst' });
                            setPendingFate(null);
                        }}
                    >
                        {t('combat.fateBurst')}
                    </CommonButton>
                    <CommonButton
                        variant="outline"
                        onPress={() => {
                            submit({ actionId: pendingFate.actionId, mode: 'reversal' });
                            setPendingFate(null);
                        }}
                    >
                        {t('combat.fateReversal')}
                    </CommonButton>
                </div>
            )}
            {/* The inventory popup: centred over the board. A targeted item hides
                it while the board picks the target; cancelling brings it back.
                A revive item keeps the bag and turns its body into the fallen-
                ally picker, because defeat already took those units off the board. */}
            <AnimatePresence>
                {inventoryChoices && turnUnit && !pendingItem && (
                    <CombatInventoryPopup
                        key="combat-inventory"
                        unit={turnUnit}
                        items={inventoryChoices}
                        weapons={weaponChoices}
                        coins={coins}
                        onUseItem={handleInventoryChoice}
                        onBeginRevive={handleInventoryChoice}
                        reviveEntry={pendingRevive}
                        fallenAllies={fallenAllies}
                        onPickReviveTarget={handleReviveTarget}
                        onCancelRevive={() => setPendingRevive(null)}
                        onEquipWeapon={handleWeaponChoice}
                        onUnequipWeapon={handleWeaponUnequip}
                        onDropItem={handleItemDrop}
                        onDropWeapon={handleWeaponDrop}
                        onOpenHelp={() => setHelpOpen(true)}
                        onClose={closeInventory}
                    />
                )}
            </AnimatePresence>
            {/* The bag's own guide, layered above it. The capture listener that
                normally backs out of the bag stands down while this is open, so
                Escape closes only the guide and leaves the bag underneath. */}
            <CommonPopup
                open={helpOpen && inventoryChoices !== null}
                title={t('combat.inventory.helpTitle')}
                message={t('combat.inventory.helpIntro')}
                size="sm"
                glow={false}
                zClassName="z-[60]"
                className="font-custom"
                titleClassName="text-lg tracking-[0.12em]"
                messageClassName="text-xs leading-relaxed tracking-[0.06em]"
                confirmAction={{ label: t('combat.inventory.helpClose') }}
                onDismiss={() => setHelpOpen(false)}
            >
                <dl className="flex flex-col gap-3">
                    <div className="grid grid-cols-[6rem_minmax(0,1fr)] items-baseline gap-3">
                        <dt className="text-2xs uppercase tracking-[0.14em] text-galatime-accent">
                            {t('combat.inventory.helpUse')}
                        </dt>
                        <dd className="text-xs leading-relaxed tracking-[0.04em] text-galatime-ink">
                            {t('combat.inventory.helpUseCopy')}
                        </dd>
                    </div>
                    <div className="grid grid-cols-[6rem_minmax(0,1fr)] items-baseline gap-3">
                        <dt className="text-2xs uppercase tracking-[0.14em] text-galatime-accent">
                            {t('combat.inventory.helpEquip')}
                        </dt>
                        <dd className="text-xs leading-relaxed tracking-[0.04em] text-galatime-ink">
                            {t('combat.inventory.helpEquipCopy')}
                        </dd>
                    </div>
                    <div className="grid grid-cols-[6rem_minmax(0,1fr)] items-baseline gap-3">
                        <dt className="text-2xs uppercase tracking-[0.14em] text-galatime-accent">
                            {t('combat.inventory.helpDrop')}
                        </dt>
                        <dd className="text-xs leading-relaxed tracking-[0.04em] text-galatime-ink">
                            {t('combat.inventory.helpDropCopy')}
                        </dd>
                    </div>
                    <div className="grid grid-cols-[6rem_minmax(0,1fr)] items-baseline gap-3">
                        <dt className="text-2xs uppercase tracking-[0.14em] text-galatime-accent">
                            {t('combat.inventory.helpKeys')}
                        </dt>
                        <dd className="text-xs leading-relaxed tracking-[0.04em] text-galatime-ink">
                            {t('combat.inventory.helpKeysCopy')}
                        </dd>
                    </div>
                </dl>
            </CommonPopup>
        </section>
    );
}

export default CombatEncounter;
