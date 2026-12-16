import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { ALLY_CONTROLS } from '../../constants/AllyControlConstants';
import { DIFFICULTIES } from '../../constants/DifficultyConstants';
import { GAME_MODES } from '../../constants/GameModeConstants';
import { PAGE_ENTER_TRANSITION, PAGE_FADE_TRANSITION } from '../../constants/AnimationConstants';
import CommonButton from '../../components/common/CommonButton';
import { DESTRUCTIVE_GHOST_HOVER_CLASS } from '../../components/common/commonButtonStyles';
import { CommonPopup } from '../../components/common/CommonPopup';
import { useGame } from '../../context/GameContext';
import { focusNavAttributes } from '../../context/FocusNavigationContext';
import { AddIcon, TrashIcon } from '../../assets/GalatimeIcon';
import { createSave, deleteSave, readSave, revealSavesFolder, SAVE_SLOTS, type SaveData, type SaveSlot } from '../../services/saveService';
import { playSfx } from '../../controllers/audioController';
import { createNewGameDraft } from './new_game/newGameFlowModel';
import { NewGameFlow } from './new_game/NewGameFlow';
import { EditSaveScreen } from './new_game/EditSaveScreen';
import { SurvivalRunScreen } from './survival/SurvivalRunScreen';
import { TitleMenuHeader } from './TitleMenuHeader';
import { AnalogClock } from './AnalogClock';
import { usePrefersReducedMotion } from '../../hooks/usePrefersReducedMotion';

const EMPTY_SLOTS: Record<SaveSlot, SaveData | null> = { 1: null, 2: null, 3: null, 4: null, 5: null };

interface FlowState {
    slot: SaveSlot;
    /** The save being edited, or `null` when this flow is creating a new one. */
    save: SaveData | null;
}

/** A save opened for play; currently only Survival Mode has a run to open. */
interface RunState {
    slot: SaveSlot;
    save: SaveData;
}

/** Formats stored playtime as hours and minutes (`0h 00m`); seconds are never shown. */
function formatPlaytime(ms: number): string {
    const totalMinutes = Math.floor(Math.max(0, ms) / 60_000);
    const h = Math.floor(totalMinutes / 60);
    const m = totalMinutes % 60;
    return `${h}h ${String(m).padStart(2, '0')}m`;
}

/** Formats a save's creation date as `DD/MM · HH:MM`. */
function formatCreatedAt(iso: string): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return `${dd}/${mm} · ${hh}:${mi}`;
}

interface NewGameScreenProps {
    onBack: () => void;
    /**
     * Open on the setup wizard instead of the slot list. The main menu's "New Game" takes this
     * path: it only shows while no chronicle exists, so there is nothing to pick from yet.
     * Leaving the setup then leaves the screen.
     */
    startInSetup?: boolean;
}

export function NewGameScreen({ onBack, startInSetup = false }: NewGameScreenProps) {
    const { t } = useTranslation(['newGame', 'game', 'common']);
    const { gameState, setGameState } = useGame();
    const reducedMotion = usePrefersReducedMotion();
    const [saves, setSaves] = useState<Record<SaveSlot, SaveData | null>>(EMPTY_SLOTS);
    const [flow, setFlow] = useState<FlowState | null>(() => (startInSetup ? { slot: 1, save: null } : null));
    const [run, setRun] = useState<RunState | null>(null);
    const [deleteSlot, setDeleteSlot] = useState<SaveSlot | null>(null);
    const [focusedSlot, setFocusedSlot] = useState<SaveSlot>(1);

    const selectedSave = saves[focusedSlot];

    // TODO: derive the dial's progress from the selected save once progression
    // tracking lands. Until then the dial rests at the start; Survival saves
    // keep their hands spinning instead.
    const clockProgress = 0;

    const openFolder = async () => {
        playSfx('click');
        await revealSavesFolder();
    };

    useEffect(() => {
        let active = true;
        void Promise.all(SAVE_SLOTS.map(async (slot) => [slot, await readSave(slot)] as const)).then((entries) => {
            if (!active) return;
            const loaded = Object.fromEntries(entries) as Record<SaveSlot, SaveData | null>;
            setSaves(loaded);
            // The setup a screen opens with starts before the slots were read, so it settles
            // on the first free one once they are: never on a chronicle that already exists.
            if (!startInSetup) return;
            const freeSlot = SAVE_SLOTS.find((slot) => loaded[slot] === null) ?? 1;
            setFlow((previous) => (previous && previous.save === null ? { ...previous, slot: freeSlot } : previous));
        });
        return () => { active = false; };
    }, [startInSetup]);

    const removeSave = async () => {
        if (deleteSlot === null) return;
        const slot = deleteSlot;
        await deleteSave(slot);
        setSaves((previous) => ({ ...previous, [slot]: null }));
        setDeleteSlot(null);
        // Move focus to the nearest occupied slot, or stay on the emptied one.
        const remaining = SAVE_SLOTS.filter((s) => s !== slot && saves[s] !== null);
        const next = remaining.length
            ? remaining.reduce((best, candidate) =>
                Math.abs(candidate - slot) < Math.abs(best - slot) ? candidate : best,
            )
            : slot;
        setFocusedSlot(next);
    };

    /** Opens a run from a survival save; other modes have no gameplay screen yet. */
    const openRun = (slot: SaveSlot, save: SaveData) => {
        if (save.gameMode !== 'survival') return;
        playSfx('click');
        setRun({ slot, save });
    };

    /** Loads one save — opens the survival run, or is a no-op for modes without a screen. */
    const loadSaveForSlot = (slot: SaveSlot) => {
        const save = saves[slot];
        if (!save) return;
        if (save.gameMode === 'survival') {
            openRun(slot, save);
        }
        // Story / Normal modes have no gameplay screen yet; the save is loaded into state
        // so downstream screens can pick it up when they are built.
    };

    /** Loads the focused save. */
    const loadSave = () => loadSaveForSlot(focusedSlot);

    /** Starts the wizard in the given slot when it is empty, else in the first free one. */
    const createFlowForSlot = (slot: SaveSlot) => {
        const emptySlot = saves[slot] === null
            ? slot
            : SAVE_SLOTS.find((candidate) => saves[candidate] === null) ?? 1;
        setFlow({ slot: emptySlot, save: null });
    };

    /** Starts the wizard in the focused slot when it is empty, else in the first free one. */
    const openCreateFlow = () => {
        playSfx('click');
        createFlowForSlot(focusedSlot);
    };

    /**
     * Leaving the setup returns to the slot list — except when the setup is the page the
     * screen opened on, in which case there is no list behind it and the player goes back.
     */
    const leaveSetup = () => (startInSetup ? onBack() : setFlow(null));

    /** Writes a run's progress back to its slot without leaving the run. */
    const saveRun = async (data: SaveData) => {
        if (!run) return;

        const slot = run.slot;
        await createSave(slot, data);
        setSaves((previous) => ({ ...previous, [slot]: data }));
    };

    /**
     * Writes the setup to the slot and applies it to the running settings.
     *
     * A newly created Survival save opens its run straight away, so its first
     * round can start without a detour through the slot list. Editing a save and
     * every other mode still return to the list. The hint and presentation
     * questions the wizard asks are machine-wide settings and were already
     * applied live while the player answered them.
     */
    const completeFlow = async (data: SaveData) => {
        if (!flow) return;

        const slot = flow.slot;
        const creating = flow.save === null;
        await createSave(slot, data);
        setSaves((previous) => ({ ...previous, [slot]: data }));
        setGameState((previous) => ({
            ...previous,
            settings: {
                ...previous.settings,
                saveName: data.name,
                gameMode: data.gameMode,
                difficulty: data.difficulty,
                allyControl: data.allyControl,
            },
        }));
        setFlow(null);
        if (creating && data.gameMode === 'survival') {
            setRun({ slot, save: data });
        }
    };

    return (
        <motion.main
            data-focus-nav-root
            className="relative h-dvh overflow-hidden font-custom"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: PAGE_ENTER_TRANSITION }}
            exit={{ opacity: 0, transition: PAGE_FADE_TRANSITION }}
        >
            <AnimatePresence mode="wait" initial={false}>
                {run ? (
                    <SurvivalRunScreen
                        key={`survival-${run.slot}`}
                        save={run.save}
                        onSave={saveRun}
                        onQuit={onBack}
                    />
                ) : flow ? (
                    flow.save ? (
                        <EditSaveScreen
                            key="edit-save"
                            save={flow.save}
                            onSubmit={completeFlow}
                            onCancel={() => setFlow(null)}
                        />
                    ) : (
                        <NewGameFlow
                            key="new-game-flow"
                            initialDraft={createNewGameDraft(gameState.settings)}
                            onSubmit={completeFlow}
                            onCancel={leaveSetup}
                        />
                    )
                ) : (
                    <motion.div
                        key="save-slots"
                        className="flex h-full flex-col px-4 py-4 sm:px-6 sm:py-5"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={PAGE_FADE_TRANSITION}
                    >
                        {/* Header — the way back on the square, the title carrying the folder
                            shortcut, exactly like Settings. */}
                        <TitleMenuHeader
                            title={t('newGame.title')}
                            onBack={onBack}
                            folder={{ label: t('newGame.openFolder'), onOpen: openFolder }}
                            backFocusNeighbors={{ down: `save-slot-${focusedSlot}` }}
                        />

                        {/* Body — save island on the left, clock on the right, no separator line. */}
                        <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)_auto] gap-x-4 gap-y-3 overflow-hidden py-4 md:grid-cols-[minmax(0,1fr)_minmax(0,0.62fr)] md:grid-rows-1 lg:gap-x-6">
                            <section className="flex min-h-0 min-w-0 flex-col pl-2">
                                <div className="flex min-h-0 max-h-full flex-col overflow-hidden border-game border-galatime-line bg-galatime-panelSunken">
                                    <div className="flex h-9 shrink-0 items-center border-b-game border-galatime-line px-4 text-2xs uppercase tracking-[0.14em] text-galatime-inkFaint">
                                        {t('newGame.saveSlots')}
                                    </div>

                                    <div className="min-h-0 overflow-y-auto">
                                        {SAVE_SLOTS.map((slot) => {
                                            const save = saves[slot];
                                            const isSelected = focusedSlot === slot;
                                            const isEmpty = save === null;
                                            const valueTone = isSelected ? 'text-galatime-accent' : 'text-white';
                                            // Only the answers a mode actually asked for are meaningful.
                                            const details = save
                                                ? [
                                                    ...(GAME_MODES[save.gameMode].hasCombat
                                                        ? [t(DIFFICULTIES[save.difficulty].title)]
                                                        : []),
                                                    ...(GAME_MODES[save.gameMode].configuresAllyControl
                                                        ? [t(ALLY_CONTROLS[save.allyControl].title)]
                                                        : []),
                                                ]
                                                : [];

                                            return (
                                                <button
                                                    key={slot}
                                                    type="button"
                                                    {...focusNavAttributes({
                                                        id: `save-slot-${slot}`,
                                                        neighbors: slot === SAVE_SLOTS[0] ? { up: 'title-menu-back' } : undefined,
                                                    })}
                                                    data-focus-initial={slot === focusedSlot ? 'true' : undefined}
                                                    onClick={(event) => {
                                                        setFocusedSlot(slot);
                                                        if (event.detail === 0) {
                                                            if (save) {
                                                                loadSaveForSlot(slot);
                                                            } else {
                                                                playSfx('click');
                                                                createFlowForSlot(slot);
                                                            }
                                                            return;
                                                        }
                                                        playSfx('click');
                                                    }}
                                                    onFocus={() => setFocusedSlot(slot)}
                                                    onMouseEnter={() => playSfx('hover')}
                                                    aria-pressed={isSelected}
                                                    className={`relative flex min-h-[88px] w-full items-center gap-4 border-b-game border-galatime-line px-4 py-3 text-left transition-colors duration-150 last:border-b-0 focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-2 focus-visible:outline-galatime-accent ${isSelected
                                                        ? 'bg-galatime-panelInset'
                                                        : isEmpty
                                                            ? 'bg-black/40 hover:bg-black/50'
                                                            : 'hover:bg-galatime-panel/60'
                                                        }`}
                                                >
                                                    {/* Selection bar */}
                                                    <span
                                                        aria-hidden="true"
                                                        className={`absolute left-0 top-0 h-full w-[2px] ${isSelected ? 'bg-galatime-accent' : 'bg-transparent'}`}
                                                    />

                                                    {/* Slot */}
                                                    <span className={`w-8 shrink-0 self-start pt-0.5 text-lg tabular-nums ${isSelected ? 'text-galatime-accent' : isEmpty ? 'text-galatime-inkFaint' : 'text-white'}`}>
                                                        {String(slot).padStart(2, '0')}
                                                    </span>

                                                    {/* Mode and per-save details */}
                                                    <span className="min-w-0 flex-1">
                                                        <span className={`block truncate text-sm ${isSelected
                                                            ? 'text-galatime-accent'
                                                            : save
                                                                ? 'text-white'
                                                                : 'text-galatime-inkFaint'
                                                            }`}>
                                                            {save ? t(GAME_MODES[save.gameMode].title) : t('newGame.emptySlot')}
                                                        </span>
                                                        <span className="mt-0.5 block truncate text-2xs tracking-[0.1em] text-galatime-inkFaint">
                                                            {save
                                                                ? details.join(' · ') || t('newGame.labels.notApplicable')
                                                                : t('newGame.noData')}
                                                        </span>
                                                    </span>

                                                    {/* Playtime and creation date only exist on occupied slots. */}
                                                    {save && (
                                                        <>
                                                            <span className="w-[78px] shrink-0 text-right">
                                                                <span className={`block text-sm tabular-nums ${valueTone}`}>
                                                                    {formatPlaytime(save.playtimeMs)}
                                                                </span>
                                                                <span className="mt-0.5 block text-2xs uppercase tracking-[0.14em] text-galatime-inkFaint">
                                                                    {t('newGame.playtime')}
                                                                </span>
                                                            </span>

                                                            <span className="hidden w-[104px] shrink-0 text-right sm:block">
                                                                <span className={`block text-2xs tabular-nums ${valueTone}`}>
                                                                    {formatCreatedAt(save.createdAt)}
                                                                </span>
                                                                <span className="mt-0.5 block text-2xs uppercase tracking-[0.14em] text-galatime-inkFaint">
                                                                    {t('newGame.created')}
                                                                </span>
                                                            </span>
                                                        </>
                                                    )}
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            </section>

                            <aside className="relative flex min-h-0 min-w-0 flex-col justify-center">
                                <div className="hidden min-h-0 w-full flex-1 items-center justify-center md:flex">
                                    <AnimatePresence mode="wait" initial={false}>
                                        {selectedSave && (
                                            <motion.div
                                                key={focusedSlot}
                                                className="flex h-full w-full items-center justify-center"
                                                initial={reducedMotion ? false : { opacity: 0, scale: 0.96 }}
                                                animate={{ opacity: 1, scale: 1 }}
                                                exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96 }}
                                                transition={{ duration: reducedMotion ? 0 : 0.18 }}
                                            >
                                                <AnalogClock
                                                    progress={clockProgress}
                                                    spinning={selectedSave.gameMode === 'survival'}
                                                    label={t('newGame.progress')}
                                                />
                                            </motion.div>
                                        )}
                                    </AnimatePresence>
                                </div>
                            </aside>
                        </div>

                        {/* Footer — only the contextual save actions, kept at the right edge;
                            the way back is the header's square. */}
                        <footer className="flex shrink-0 items-center pt-3">
                            <div className="ml-auto flex items-center">
                                <AnimatePresence mode="wait" initial={false}>
                                    {selectedSave ? (
                                        <motion.div
                                            key="occupied-actions"
                                            className="flex items-center gap-2"
                                            initial={reducedMotion ? false : { opacity: 0, y: 4 }}
                                            animate={{ opacity: 1, y: 0 }}
                                            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 4 }}
                                            transition={{ duration: reducedMotion ? 0 : 0.15 }}
                                        >
                                            <CommonButton
                                                variant="ghost"
                                                icon={<TrashIcon className="text-sm" />}
                                                onPress={() => {
                                                    playSfx('click');
                                                    setDeleteSlot(focusedSlot);
                                                }}
                                                {...focusNavAttributes({ id: 'save-action-remove' })}
                                                className={`w-auto justify-center px-4 py-1.5 text-xs ${DESTRUCTIVE_GHOST_HOVER_CLASS}`}
                                            >
                                                {t('newGame.remove')}
                                            </CommonButton>
                                            <CommonButton
                                                variant="primary"
                                                onPress={loadSave}
                                                {...focusNavAttributes({ id: 'save-action-load' })}
                                                className="px-4 py-1.5 text-xs"
                                            >
                                                {t('newGame.loadSave')}
                                            </CommonButton>
                                        </motion.div>
                                    ) : (
                                        <motion.div
                                            key="empty-actions"
                                            className="flex items-center"
                                            initial={reducedMotion ? false : { opacity: 0, y: 4 }}
                                            animate={{ opacity: 1, y: 0 }}
                                            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 4 }}
                                            transition={{ duration: reducedMotion ? 0 : 0.15 }}
                                        >
                                            <CommonButton
                                                variant="primary"
                                                icon={<AddIcon className="text-sm" />}
                                                onPress={openCreateFlow}
                                                {...focusNavAttributes({ id: 'save-action-create' })}
                                                className="w-auto justify-center px-4 py-1.5 text-xs"
                                            >
                                                {t('newGame.createNewSave')}
                                            </CommonButton>
                                        </motion.div>
                                    )}
                                </AnimatePresence>
                            </div>
                        </footer>
                    </motion.div>
                )}
            </AnimatePresence>

            <CommonPopup
                open={deleteSlot !== null}
                variant="danger"
                title={t('newGame.removeTitle')}
                message={t('newGame.removeMessage')}
                icon={<TrashIcon className="h-4 w-4" />}
                onDismiss={() => setDeleteSlot(null)}
                cancelAction={{ label: t('common:cancel'), onPress: () => setDeleteSlot(null) }}
                confirmAction={{ label: t('common:confirm'), variant: 'danger', onPress: () => void removeSave() }}
            />
        </motion.main>
    );
}
