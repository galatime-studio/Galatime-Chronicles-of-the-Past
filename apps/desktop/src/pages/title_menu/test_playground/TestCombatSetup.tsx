import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import CommonButton from '../../../components/common/CommonButton';
import { AI_DIFFICULTY_LEVELS } from '../../../constants/AiConstants';
import type { Difficulty } from '../../../constants/DifficultyConstants';
import {
    SETUP_LINES,
    SETUP_SIDES,
    SLOTS_PER_LINE,
    catalogueKey,
    countSide,
    defaultWeaponIds,
    holdLaneId,
    isSetupValid,
    setupLine,
    slotAt,
    type CatalogueEntity,
    type CombatSetup,
    type SetupLineId,
} from './combatSetupModel';
import type { CombatSide, CombatTimePhase } from '../../../types/CombatType';
import type { EntityInventoryState } from '../../../types/InventoryType';
import { TestCombatPickerPopup } from './components/TestCombatPickerPopup';
import { TestCombatSlot } from './components/TestCombatSlot';
import { TestSlotInventoryPopup } from './components/TestSlotInventoryPopup';

/** Roster position the entity picker is currently filling. */
interface PickerTarget {
    side: CombatSide;
    line: SetupLineId;
    index: number;
}

/** The four bands a fight can open in, in the order the day passes. */
const TIME_PHASES: readonly CombatTimePhase[] = ['dawn', 'day', 'dusk', 'night'];

interface TestCombatSetupProps {
    setup: CombatSetup;
    /** Catalogue indexed by {@link catalogueKey}, so a filled slot can show its sprite. */
    entities: ReadonlyMap<string, CatalogueEntity>;
    /** The band of the day the fight will open in. */
    timePhase: CombatTimePhase;
    /** Forces the band of the next fight; the world clock is left alone. */
    onTimePhaseChange: (timePhase: CombatTimePhase) => void;
    /** How well the opponents will play. Sent to the fight, not saved anywhere. */
    difficulty: Difficulty;
    onDifficultyChange: (difficulty: Difficulty) => void;
    onFill: (side: CombatSide, line: SetupLineId, index: number, entity: CatalogueEntity) => void;
    onClear: (side: CombatSide, line: SetupLineId, index: number) => void;
    onToggleControl: (side: CombatSide, line: SetupLineId, index: number) => void;
    onSetLoadout: (
        side: CombatSide,
        line: SetupLineId,
        index: number,
        inventory: EntityInventoryState,
        weapons: string[],
    ) => void;
    /** Appends another on-hold lane to a side's queue. */
    onAddHoldLane: (side: CombatSide) => void;
    /** Drops a side's on-hold lane; later lanes close the gap. */
    onRemoveHoldLane: (side: CombatSide, index: number) => void;
    onStart: () => void;
}

/**
 * Roster setup of the combat tab.
 *
 * Both sides get one row per battle line, each row a fixed number of positions that
 * mirror what the formation board can draw. Below the battlefield each side keeps
 * its on-hold lanes: waves that wait off the board until the rear line empties,
 * then enter together. Which position holds which character is the player's call,
 * and so is which of them they play â€” the control mark is the only thing that
 * decides whose actions the battle's HUD shows. Each filled slot also carries an
 * inventory the player stocks item by item: the only stock the fight will know,
 * because playground entities exist for one battle.
 */
export function TestCombatSetup({
    setup,
    entities,
    timePhase,
    onTimePhaseChange,
    difficulty,
    onDifficultyChange,
    onFill,
    onClear,
    onToggleControl,
    onSetLoadout,
    onAddHoldLane,
    onRemoveHoldLane,
    onStart,
}: TestCombatSetupProps) {
    const { t } = useTranslation(['playground', 'game']);
    const [target, setTarget] = useState<PickerTarget | null>(null);
    const [inventoryTarget, setInventoryTarget] = useState<PickerTarget | null>(null);

    const valid = isSetupValid(setup);
    const inventorySlot = inventoryTarget ? slotAt(setup, inventoryTarget.side, inventoryTarget.line, inventoryTarget.index) : null;
    const inventoryEntity = inventorySlot
        ? entities.get(catalogueKey(inventorySlot.entityType, inventorySlot.entityId))
        : undefined;

    /** One row of positions; the label names its battle line or its wave. */
    const renderRow = (side: CombatSide, line: SetupLineId, label: string) => {
        const slots = setupLine(setup, side, line);
        const filledCount = slots.filter((slot) => slot !== null).length;
        const showAddButton = filledCount < SLOTS_PER_LINE;
        /** First open position, so the lone "add" slot always lands in a gap. */
        const nextIndex = slots.findIndex((slot) => slot === null);

        return (
            <div key={line}>
                <p className="mb-1 text-xs uppercase tracking-[0.15em] text-galatime-inkFaint">
                    {label}
                </p>

                <div className="flex gap-2 overflow-x-auto pt-2 pr-2 pb-2">
                    {slots.map((slot, index) => {
                        if (!slot) return null;

                        const entity = entities.get(catalogueKey(slot.entityType, slot.entityId));

                        return (
                            <TestCombatSlot
                                key={index}
                                slot={slot}
                                entity={entity}
                                label={`${label} ${index + 1}`}
                                onAdd={() => setTarget({ side, line, index })}
                                onRemove={() => onClear(side, line, index)}
                                onToggleControl={() => onToggleControl(side, line, index)}
                                onOpenInventory={() => setInventoryTarget({ side, line, index })}
                            />
                        );
                    })}

                    {showAddButton && nextIndex >= 0 && (
                        <TestCombatSlot
                            slot={null}
                            label={`${label} ${nextIndex + 1}`}
                            onAdd={() => setTarget({ side, line, index: nextIndex })}
                            onRemove={() => {}}
                            onToggleControl={() => {}}
                            onOpenInventory={() => {}}
                        />
                    )}
                </div>
            </div>
        );
    };

    return (
        <div className="flex h-full min-h-0 flex-col gap-4">
            <div className="min-h-0 flex-1 overflow-y-auto pb-1">
                <div className="grid gap-4 md:grid-cols-2">
                    {SETUP_SIDES.map((side) => (
                        <section
                            key={side}
                            aria-label={t(`playground.combat.${side}`)}
                            className="flex flex-col gap-3 border-game border-galatime-line bg-galatime-panelRaised p-3"
                        >
                            <div className="flex items-baseline justify-between gap-2">
                                <h3 className="text-xs uppercase tracking-[0.15em] text-galatime-ink">
                                    {t(`playground.combat.${side}`)}
                                </h3>
                                <span className="font-pixel text-lg text-galatime-inkMuted">
                                    {countSide(setup, side)}
                                </span>
                            </div>

                            {SETUP_LINES.map((line) => {
                                // The rear only matters once somebody holds the front.
                                if (line === 'rear' && !setup[side].front.some((slot) => slot !== null)) {
                                    return null;
                                }

                                return renderRow(side, line, t(`playground.combat.${line}`));
                            })}

                            <div className="flex flex-col gap-1 border-t-game border-galatime-line pt-2">
                                {setup[side].hold.map((_, index) => (
                                    <div key={index} className="flex items-end gap-1">
                                        <div className="min-w-0 flex-1">
                                            {renderRow(
                                                side,
                                                holdLaneId(index),
                                                t('playground.combat.holdLane', { lane: index + 1 }),
                                            )}
                                        </div>
                                        <CommonButton
                                            variant="ghost"
                                            size="sm"
                                            aria-label={t('playground.combat.removeHoldLane')}
                                            onPress={() => onRemoveHoldLane(side, index)}
                                        >
                                            {t('playground.combat.remove')}
                                        </CommonButton>
                                    </div>
                                ))}

                                <CommonButton
                                    variant="ghost"
                                    size="sm"
                                    className="self-start"
                                    onPress={() => onAddHoldLane(side)}
                                >
                                    {t('playground.combat.addHoldLane')}
                                </CommonButton>
                            </div>
                        </section>
                    ))}
                </div>
            </div>

            <footer className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t-game border-galatime-line pt-3">
                <div className="flex flex-wrap items-center gap-8">
                    {/* The band of the day: a solar skill bites harder by day and a
                        lunar one at night, so the fight is worth opening in the light
                        the author had in mind. The phase is forced on the fight; the
                        world clock keeps whatever hour the story left it at. */}
                    <div
                        role="group"
                        aria-label={t('playground.combat.timeOfDay')}
                        className="flex items-center gap-2"
                    >
                        <span className="text-xs uppercase tracking-[0.15em] text-galatime-inkFaint">
                            {t('playground.combat.timeOfDay')}
                        </span>
                        <div className="flex gap-1">
                            {TIME_PHASES.map((phase) => (
                                <CommonButton
                                    key={phase}
                                    variant={phase === timePhase ? 'primary' : 'ghost'}
                                    size="sm"
                                    aria-pressed={phase === timePhase}
                                    onPress={() => onTimePhaseChange(phase)}
                                >
                                    {t(`playground.combat.phases.${phase}`)}
                                </CommonButton>
                            ))}
                        </div>
                    </div>

                    {/* How well the opponents play. The level is handed to the fight
                        and never written to the save, so the same roster can be tried
                        at every level without touching the game's own setting. */}
                    <div
                        role="group"
                        aria-label={t('playground.combat.difficulty')}
                        className="flex items-center gap-2"
                    >
                        <span className="text-xs uppercase tracking-[0.15em] text-galatime-inkFaint">
                            {t('playground.combat.difficulty')}
                        </span>
                        <div className="flex gap-1">
                            {AI_DIFFICULTY_LEVELS.map((level) => (
                                <CommonButton
                                    key={level}
                                    variant={level === difficulty ? 'primary' : 'ghost'}
                                    size="sm"
                                    aria-pressed={level === difficulty}
                                    onPress={() => onDifficultyChange(level)}
                                >
                                    {t(`game.settings.difficulty.${level}.label`)}
                                </CommonButton>
                            ))}
                        </div>
                    </div>
                </div>

                {/* Only a blocked start needs saying; a ready setup speaks for itself. */}
                <p aria-live="polite" className="text-xs text-galatime-warning">
                    {valid ? '' : t('playground.combat.needsBothSides')}
                </p>

                <CommonButton
                    variant="primary"
                    size="md"
                    disabled={!valid}
                    onPress={() => {
                        onStart();
                    }}
                >
                    {t('playground.combat.start')}
                </CommonButton>
            </footer>

            <TestCombatPickerPopup
                open={target !== null}
                catalogue={[...entities.values()]}
                onDismiss={() => setTarget(null)}
                onPick={(entity) => {
                    if (target) onFill(target.side, target.line, target.index, entity);
                    setTarget(null);
                }}
            />

            <TestSlotInventoryPopup
                open={inventoryTarget !== null && inventorySlot !== null}
                entityName={inventoryEntity?.name ?? inventorySlot?.entityId ?? ''}
                inventory={inventorySlot?.inventory ?? {}}
                weapons={inventorySlot ? (inventorySlot.weapons ?? (inventoryEntity ? defaultWeaponIds(inventoryEntity) : [])) : []}
                onDismiss={() => setInventoryTarget(null)}
                onConfirm={(inventory, weapons) => {
                    if (inventoryTarget) {
                        onSetLoadout(inventoryTarget.side, inventoryTarget.line, inventoryTarget.index, inventory, weapons);
                    }
                    setInventoryTarget(null);
                }}
            />
        </div>
    );
}

export default TestCombatSetup;
