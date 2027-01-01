/**
 * Generalized battle screen.
 *
 * The single component the game composes a fight with: the battlefield where the
 * characters stand, and below it the active character's HUD (vitals, four attack
 * slots and the extra movements). Everything it draws is derived from a
 * `CombatState` produced by the combat backend, so it is the seam between
 * `services/combatService` and the presentation components.
 *
 * Whose turn it is does not remove the action area: a player-owned unit gets the
 * usable actions, and during anybody else's turn the same HUD stays on screen with
 * the player's reserve unit, inert, so the battlefield never changes size.
 */

import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { CombatAction, CombatSide, CombatUnit } from '../../../../types/CombatType';
import { effectiveTimePhase } from '../../../../services/combat/phaseOverride';
import { useControls } from '../../../../context/GameContext';
import { useKeyHeld } from '../../../../hooks/useControlHeld';
import { controlKeyLabel, movementControl, skillControl } from '../../../../utils/combatHotkeys';
import CommonButton from '../../../common/CommonButton';
import type { CombatBattleProps } from './CombatBattle.types';
import type { CombatFormationEntity } from '../formation/CombatFormationHUD.types';
import { CombatFormationHUD } from '../formation/CombatFormationHUD';
import { CombatHUD } from '../hud/CombatHUD';
import {
    indexActionsById,
    selectTurnUnit,
    toAttackCards,
    toExtraMovements,
    toFormationHoldLane,
    toFormationSides,
    toHudStats,
    toHudSummary,
} from './combatBattleView';
import { CombatTurnOrderBar } from './CombatTurnOrderBar';

export type { CombatBattleProps } from './CombatBattle.types';
export type { CombatFormationSides, CombatSpriteResolver } from './combatBattleView';

export function CombatBattle({
    state,
    sequence,
    impacted = false,
    animationsEnabled = true,
    previews,
    pendingActionId = null,
    targetIds,
    targetPreviews,
    resolveSpriteUrl,
    onActionSelect,
    onExtraMovementSelect,
    onEntitySelect,
    hint,
    onCancelSelection,
    tooltipVisible,
    gridConfig,
    showFlee = true,
    leftSide,
    backdropImage,
    className = '',
}: CombatBattleProps & { backdropImage?: string | null }) {
    const { t } = useTranslation('combat');
    const { controls } = useControls();
    // The Deselect cancel is hardwired to the physical Escape key in the encounter
    // (capture-phase, `event.key === 'Escape'`), so the button tracks the key itself,
    // not a control — a rebound `deny` must not light it.
    const escHeld = useKeyHeld(['Escape']);
    const turnUnit = useMemo(() => selectTurnUnit(state), [state]);
    // While a step is being narrated the turn has not really moved on yet: the actor keeps
    // the marker and nobody is offered actions until the choreography finishes.
    const busy = sequence != null;
    // Only the player's own idle turn offers actions; an opponent's turn is watched.
    const playerTurn = !busy && turnUnit?.isPlayerControlled === true;
    // The HUD never goes away: during a turn the player does not own it keeps showing
    // that player's reserve unit, just with every action out of reach.
    const playerOwnsTurn = turnUnit?.isPlayerControlled === true;

    /**
     * The first living player-controlled unit, in turn order.
     *
     * Used as the HUD unit while the turn belongs to an opponent: there is nobody to
     * hand actions to, but the player's own vitals stay readable.
     */
    const reserveUnit = useMemo(() => {
        for (const id of state.order) {
            const unit = state.units.find((candidate) => candidate.id === id);
            if (unit?.isPlayerControlled && unit.status === 'alive') return unit;
        }
        return state.units.find((unit) => unit.isPlayerControlled && unit.status === 'alive') ?? null;
    }, [state]);

    /** The HUD shows the acting player unit; during an opponent's turn, the reserve unit. */
    const hudUnit = playerOwnsTurn ? turnUnit : reserveUnit;

    const sides = useMemo(() => {
        // The caller decides which semantic side stands on the left. Sprite facing
        // follows the drawn side, so tell the resolver where each unit is drawn
        // instead of assuming a canonical orientation and flipping the rest.
        const resolve = resolveSpriteUrl
            ? (unit: CombatUnit) => resolveSpriteUrl(
                unit,
                unit.side === leftSide ? 'left' : 'right',
            )
            : undefined;
        const formation = toFormationSides(state.units, t, resolve);

        return leftSide === 'allies'
            ? formation
            : { allies: formation.adversaries, adversaries: formation.allies };
    }, [state.units, resolveSpriteUrl, leftSide, t]);
    const holds = useMemo(() => {
        const resolve = resolveSpriteUrl
            ? (unit: CombatUnit) => resolveSpriteUrl(
                unit,
                unit.side === leftSide ? 'left' : 'right',
            )
            : undefined;
        const pick = (semanticSide: CombatSide) => {
            const lane = (state.holdLanes ?? [])
                .filter((entry) => entry.side === semanticSide)
                .sort((a, b) => a.lane - b.lane)
                .find((entry) => entry.units.some((unit) => unit.status !== 'defeated'));
            return toFormationHoldLane(lane, t, resolve);
        };
        const left = pick(leftSide);
        const right = pick(leftSide === 'allies' ? 'enemies' : 'allies');
        return { allies: left, adversaries: right };
    }, [state.holdLanes, resolveSpriteUrl, leftSide, t]);
    const stats = useMemo(() => toHudStats(hudUnit), [hudUnit]);
    // Cards are only usable on the player's own (idle) turn; while a step plays out they are
    // shown as out of reach, so the HUD can stay on screen without inviting a click.
    const attacks = useMemo(
        () => toAttackCards(hudUnit?.actions ?? [], previews, hudUnit).map((attack, slot) => {
            // The key a card prints — and the control that presses it — come from the
            // card's grid slot in Settings, so a rebound key still answers its card.
            const control = skillControl(slot);
            const card = control
                ? { ...attack, hotkey: controlKeyLabel(controls, control), controlId: control }
                : attack;
            return playerTurn ? card : { ...card, disabled: true, disabledReason: undefined };
        }),
        [hudUnit, previews, playerTurn, controls],
    );
    const extraMovements = useMemo(
        () => toExtraMovements(hudUnit?.actions ?? [], previews, hudUnit)
            .filter((movement) => showFlee || movement.kind !== 'flee')
            .map((movement) => {
                // The weapon, bag and universal movements each carry their own key —
                // and the control behind it, so a held key can paint the card pressed.
                const control = movementControl(movement.kind);
                const card = control
                    ? { ...movement, hotkey: controlKeyLabel(controls, control), controlId: control }
                    : movement;
                return playerTurn ? card : { ...card, disabled: true, disabledReason: undefined };
            }),
        [hudUnit, previews, playerTurn, showFlee, controls],
    );
    const actionsById = useMemo(() => indexActionsById(hudUnit?.actions ?? []), [hudUnit]);
    const hudSummary = useMemo(() => toHudSummary(hudUnit, t, resolveSpriteUrl), [hudUnit, t, resolveSpriteUrl]);
    // The unit the board is currently narrating (or the one whose turn it is).
    // Elements read as the unit's plate under its name; the lane is the gold
    // position line beneath it. Both are already on the combat unit.
    const hudSubtitle = hudUnit && hudUnit.elementIds.length > 0
        ? hudUnit.elementIds.join(' · ').toUpperCase()
        : undefined;

    /** Traces a clicked card back to the action it stands for. */
    const emitAction = (actionId: string, handler?: (action: CombatAction) => void) => {
        const action = actionsById.get(actionId);
        if (action) handler?.(action);
    };
    const handleFormationSelect = useCallback((entity: CombatFormationEntity | null) => {
        if (entity) onEntitySelect?.(entity.id);
    }, [onEntitySelect]);

    return (
        <section
            aria-label={state.encounterName}
            className={`flex h-full min-h-0 flex-col bg-galatime-background text-white ${className}`}
        >
            {/* Battlefield — where the characters stand */}
            <div className="relative min-h-0 flex-1">
                <CombatTurnOrderBar
                    state={state}
                    leftSide={leftSide}
                    hint={hint}
                    className="absolute inset-x-0 top-0 z-20"
                />
                <CombatFormationHUD
                    allies={sides.allies}
                    adversaries={sides.adversaries}
                    alliesHold={holds.allies}
                    adversariesHold={holds.adversaries}
                    leftSide={leftSide}
                    activeUnitId={sequence?.actorId ?? turnUnit?.id}
                    targetableIds={playerTurn ? targetIds : undefined}
                    targetPreviews={targetPreviews}
                    sequence={sequence}
                    impacted={impacted}
                    animationsEnabled={animationsEnabled}
                    hour={state.hour}
                    timePhase={effectiveTimePhase(state)}
                    backdropImage={backdropImage}
                    onEntitySelect={handleFormationSelect}
                    tooltipVisible={tooltipVisible}
                    className="h-full"
                />

                {/* The Deselect floats outside the HUD, over the battlefield's lower-right
                    corner, so cancelling an aimed action never competes with the deck for
                    space. It only exists while a selection is pending — the encounter only
                    hands a cancel down then — and grows to a comfortable size that the
                    Orders row never had room for. */}
                {onCancelSelection && (
                    <CommonButton
                        variant="outline"
                        pressed={escHeld}
                        hotkey={t('combat.escKey')}
                        hotkeySide="left"
                        className="absolute right-3 bottom-2.5 z-[500]"
                        onPress={onCancelSelection}
                    >
                        {t('combat.cancelSelection')}
                    </CommonButton>
                )}
            </div>

            {/* Combat HUD — the active character's vitals, attacks and movements.
                It stays on screen for the whole fight: on an opponent's turn it holds
                the player's reserve unit with every action inert. */}
            <div
                aria-label="Combat actions"
                className={`shrink-0 border-t border-galatime-line bg-galatime-background ${playerTurn ? '' : 'pointer-events-none'}`}
            >
                {hudUnit && (
                    <CombatHUD
                        unitId={hudUnit.id}
                        unitName={hudSummary?.name}
                        unitSpriteUrl={hudSummary?.spriteUrl}
                        unitSubtitle={hudSubtitle}
                        unitLane={hudUnit.line}
                        waiting={!playerTurn}
                        waitingFor={turnUnit?.name}
                        statusBadges={hudSummary?.statusBadges}
                        hp={stats.hp}
                        mana={stats.mana}
                        stamina={stats.stamina}
                        attacks={attacks}
                        extraMovements={extraMovements}
                        gridConfig={gridConfig}
                        selectedActionId={pendingActionId}
                        onAttackClick={(attack) => emitAction(String(attack.id), onActionSelect)}
                        onExtraMovementClick={(movement) => emitAction(movement.id, onExtraMovementSelect)}
                    />
                )}
            </div>
        </section>
    );
}

export default CombatBattle;
