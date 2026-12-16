import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { useGame, DEFAULT_SETTINGS, useControlListener } from '../../context/GameContext';
import { focusNavAttributes, useFocusNavigation } from '../../context/FocusNavigationContext';
import { cloneControlBindings } from '../../constants/ControlConstants';
import { normalizeControlKeys } from '../../utils/controlUtils';
import { useControlLabel } from '../../hooks/useControlLabel';
import { DIALOGUE_DEFAULT_POSITION } from '../../constants/DialogueVocabulary';
import { PAGE_ENTER_TRANSITION, PAGE_FADE_TRANSITION } from '../../constants/AnimationConstants';
import { playSfx } from '../../controllers/audioController';
import { usePrefersReducedMotion } from '../../hooks/usePrefersReducedMotion';
import CommonButton from '../../components/common/CommonButton';
import DialogueFrame from '../../components/common/DialogueFrame';
import GameDialogue from '../../components/game/dialogue/GameDialogue';
import DialogueSurface from '../../components/game/dialogue/DialogueSurface';
import { DialogueCastStage } from '../../components/game/dialogue/DialogueCastStage';
import { CheckIcon, CloseIcon, ImportantIcon, ReloadIcon } from '../../assets/GalatimeIcon';
import { CommonPopup } from '../../components/common/CommonPopup';
import { pickSettingsPreviewDialogue, pickSettingsReaction } from '../../services/settingsPreviewService';
import { revealSettingsFolder } from '../../services/settingsService';
import type { DialogueCastEvent, DialogueCastMemberView, DialogueSegment } from '../../types/DialogueType';
import type { PreviewDialogue } from '../../types/SettingsPreviewType';
import { SettingsSidebar, type SettingsTab } from './settings/SettingsSidebar';
import { TitleMenuHeader } from './TitleMenuHeader';
import { SettingsControlsPanel } from './settings/SettingsControlsPanel';
import { SettingsDisplayPanel } from './settings/SettingsDisplayPanel';
import { SettingsGamePanel } from './settings/SettingsGamePanel';
import { SettingsLanguagePanel } from './settings/SettingsLanguagePanel';
import { SettingsSoundPanel } from './settings/SettingsSoundPanel';
import { detectSettingsAction, settingsActionValue } from './settings/settingsActions';

interface SettingsScreenProps {
    onBack: () => void;
}

/** Rail order — mirrors `SettingsSidebar`'s section list. */
const TAB_ORDER: SettingsTab[] = ['game', 'controls', 'display', 'sound', 'language'];

/** The preview never plays an authored movement, so its cast has no events. */
const NO_CAST_EVENTS: DialogueCastEvent[] = [];

export function SettingsScreen({ onBack }: SettingsScreenProps) {
    const { t } = useTranslation(['settings', 'common']);
    const { gameState, setGameState } = useGame();
    const nav = useFocusNavigation();
    const navRef = useRef(nav);
    navRef.current = nav;
    const [activeTab, setActiveTab] = useState<SettingsTab>('game');
    const activeTabRef = useRef(activeTab);
    activeTabRef.current = activeTab;
    // Set when a rail tab is confirmed from the keyboard: focus waits for the outgoing
    // panel to unmount, then enters the first item of the newly mounted tab.
    const pendingPanelFocusRef = useRef(false);
    // True while `AnimatePresence` is swapping the panel after an active-tab change.
    const panelSwappingRef = useRef(false);
    const [confirmReset, setConfirmReset] = useState(false);
    // Every time Settings opens, the column draws a fresh dialogue from a fresh
    // character: one random pick at mount, nothing more. The viewer drives it —
    // the box types a beat and holds it on screen until the next advance, exactly
    // like the game. The sprite wears that beat's expression.
    const [preview] = useState(() => pickSettingsPreviewDialogue());
    // A settings change replaces the opening dialogue with the chosen
    // character's authored reaction to it. The speaker never changes; advancing
    // past the reaction returns to the dialogue the screen opened with.
    const [reaction, setReaction] = useState<PreviewDialogue | null>(null);
    // Bumped on every reaction so re-triggering the same authored reply (the
    // same id) still remounts the box and replays the line from the start.
    const [reactionNonce, setReactionNonce] = useState(0);
    const [beat, setBeat] = useState(0);
    // The last snapshot the reaction watcher saw, an action queued by a
    // handler that changes many settings at once (restore defaults), and the
    // debounce timer a burst of slider steps keeps resetting.
    const previousSettingsRef = useRef(gameState.settings);
    const pendingActionRef = useRef<string | null>(null);
    const reactionTimerRef = useRef<number | null>(null);
    const reducedMotion = usePrefersReducedMotion();
    // The preview box lives inside this wrapper; the keyboard route for the
    // advance key clicks the panel through it, so the key and the pointer share
    // one handler and can never disagree about what the next press does.
    const previewBoxRef = useRef<HTMLDivElement | null>(null);

    const activeDialogue = reaction ?? preview?.dialogue ?? null;
    const currentSegment = activeDialogue
        ? activeDialogue.segments[Math.min(beat, activeDialogue.segments.length - 1)]
        : null;

    // One beat of the pool becomes one pass of the real box: the lines share a
    // single text segment, because consecutive segments would run onto the same
    // line — the box keeps hard line breaks inside one text piece.
    const beatSegments = useMemo<DialogueSegment[]>(
        () => (currentSegment ? [{ type: 'text', value: currentSegment.lines.join('\n') }] : []),
        [currentSegment],
    );

    // The preview draws through the real cast stage, so a beat is a one-person
    // cast: the speaker in the middle slot wearing that beat's emotion. The stage
    // lays the sprite out, fades the expression change and falls back to the
    // missing artwork — the same path the game takes.
    const previewCast = useMemo<DialogueCastMemberView[]>(
        () => (preview && currentSegment
            ? [{
                character_id: preview.character.id,
                position: DIALOGUE_DEFAULT_POSITION,
                emotion: currentSegment.emotion,
                layer: 0,
                pose: null,
                depth: null,
                depth_of: null,
                near: null,
            }]
            : []),
        [preview, currentSegment],
    );

    // The cap on the box's edge names the player's own advance binding, exactly
    // as the dialogue view spells it out in game — keyboard only here, since a
    // preview is read, not played.
    const previewAdvanceKey = useControlLabel('advance', { keyboardOnly: true });

    const advanceBeat = () => {
        if (activeDialogue && beat + 1 < activeDialogue.segments.length) {
            setBeat(beat + 1);
            return;
        }
        // A reaction is an aside, not a replacement: past its last beat the
        // column returns to the dialogue the screen opened with, from the top.
        if (reaction) {
            setReaction(null);
            setBeat(0);
            return;
        }
        // The opening dialogue has been told; pressing on replays it.
        setBeat(0);
    };

    //region — Helpers
    const updateSettings = (patch: Partial<typeof gameState.settings>) => {
        setGameState((state) => ({ ...state, settings: { ...state.settings, ...patch } }));
    };

    const restoreDefaults = () => {
        // The reset rewrites every panel at once, so it is named instead of
        // inferred from the diff (which would only see the first changed field).
        pendingActionRef.current = 'reset';
        setGameState((state) => ({ ...state, settings: { ...DEFAULT_SETTINGS, audio: { ...DEFAULT_SETTINGS.audio }, controls: cloneControlBindings(DEFAULT_SETTINGS.controls), display: { ...DEFAULT_SETTINGS.display } } }));
        setConfirmReset(false);
    };

    const handleTabChange = (tab: SettingsTab) => {
        if (tab !== activeTabRef.current) panelSwappingRef.current = true;
        pendingPanelFocusRef.current = false;
        setActiveTab(tab);
    };

    const selectTab = (tab: SettingsTab) => {
        playSfx('click');
        handleTabChange(tab);
    };

    const focusPanelWhenReady = useCallback((attempt = 0) => {
        const run = (remaining: number) => {
            window.requestAnimationFrame(() => {
                if (navRef.current.focusFirstInZone('settings-panel')) return;
                if (remaining > 0) run(remaining - 1);
            });
        };
        run(attempt);
    }, []);

    const handleTabActivate = (tab: SettingsTab) => {
        if (tab === activeTabRef.current) {
            if (panelSwappingRef.current) {
                // The panel is still swapping to this tab; wait for the new one to mount.
                pendingPanelFocusRef.current = true;
                return;
            }
            focusPanelWhenReady();
            return;
        }
        pendingPanelFocusRef.current = true;
    };

    // The new panel's ref callback runs when the real new panel is in the DOM — after
    // AnimatePresence has removed the old one. Focusing from the old panel's exit callback
    // (or a fixed frame delay) could land on a control that is about to unmount and lose focus.
    const handlePanelMount = useCallback((node: HTMLDivElement | null) => {
        if (!node) return;
        panelSwappingRef.current = false;
        if (!pendingPanelFocusRef.current) return;
        pendingPanelFocusRef.current = false;
        focusPanelWhenReady();
    }, [focusPanelWhenReady]);

    /** The title's folder shortcut: opens the OS folder that stores `settings.json`. */
    const openFolder = async () => {
        playSfx('click');
        await revealSettingsFolder();
    };

    /**
     * Watches the settings for a change and asks the pool for the reaction to
     * it. A short trailing delay lets a slider drag settle on one direction
     * instead of restarting the line on every step; the last change of a burst
     * is the one answered. The value the change landed on travels with the
     * action, so a reaction can scope itself with `below` / `above`.
     */
    useEffect(() => {
        const previous = previousSettingsRef.current;
        if (previous === gameState.settings) return;

        previousSettingsRef.current = gameState.settings;

        const action = pendingActionRef.current ?? detectSettingsAction(previous, gameState.settings);
        pendingActionRef.current = null;
        // A settings write that changed nothing readable — a click landing on
        // the slider's current step, for example — must not cancel a reaction
        // already waiting out its debounce.
        if (!action || !preview) return;

        if (reactionTimerRef.current !== null) window.clearTimeout(reactionTimerRef.current);

        const next = gameState.settings;
        reactionTimerRef.current = window.setTimeout(() => {
            reactionTimerRef.current = null;
            // Each character authors its own lines for each action, so the
            // speaker stays whoever the screen drew; only the lines change.
            const nextReaction = pickSettingsReaction(
                preview.character.id,
                action,
                settingsActionValue(action, next),
            );
            if (!nextReaction) return;
            setReaction(nextReaction);
            setReactionNonce((nonce) => nonce + 1);
            setBeat(0);
        }, 350);
    }, [gameState.settings, preview]);

    // Leaving the screen mid-debounce must not write to an unmounted component.
    useEffect(() => () => {
        if (reactionTimerRef.current !== null) window.clearTimeout(reactionTimerRef.current);
    }, []);
    //endregion — Helpers

    //region — Keyboard Navigation
    /**
     * Escape leaves Settings exactly like the Done button, without printing a cap on
     * Done: the way out is taught by the keybind, not by decorating the primary action.
     * `mutedByModal` keeps a confirmation popup's own deny in charge while it is open,
     * and the controls panel's capture listener keeps a pending rebinding from leaving.
     */
    useControlListener({ deny: onBack }, { mutedByModal: true });

    /**
     * The rail's promise from the footer hints: number keys jump to a section and W / S walk
     * the list. Escape is left to the bound `deny` control above, and the controls panel stops
     * key events while a rebinding is pending, so the list here never fights the rebinder.
     */
    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
            if (confirmReset) return;

            const tag = (event.target as HTMLElement | null)?.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA') return;

            // The advance key answers the preview box too: hand the press to the
            // box's own click handler so one press skips typing, turns a page, or
            // takes the next beat — never more, exactly like in game.
            const pressed = normalizeControlKeys([event.code || event.key])[0];
            if (pressed && gameState.settings.controls.advance?.keyboard?.includes(pressed)) {
                event.preventDefault();
                previewBoxRef.current?.querySelector('.dialogue-box')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
                return;
            }

            const digit = Number(event.key);
            if (Number.isInteger(digit) && digit >= 1 && digit <= TAB_ORDER.length) {
                selectTab(TAB_ORDER[digit - 1]);
                return;
            }

            const key = event.key.toLowerCase();
            if (key === 'w' || key === 's') {
                const index = TAB_ORDER.indexOf(activeTab);
                const next = key === 's' ? Math.min(index + 1, TAB_ORDER.length - 1) : Math.max(index - 1, 0);
                if (next !== index) {
                    playSfx('hover');
                    setActiveTab(TAB_ORDER[next]);
                }
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [activeTab, confirmReset, gameState.settings.controls.advance]);
    //endregion — Keyboard Navigation

    //region — Tab Data
    const labels: Record<SettingsTab, string> = {
        game: t('settings.tabs.game'),
        controls: t('settings.tabs.controls'),
        display: t('settings.tabs.display'),
        sound: t('settings.tabs.sound'),
        language: t('settings.tabs.language'),
    };

    const panel = {
        game: <SettingsGamePanel settings={gameState.settings} updateSettings={updateSettings} />,
        controls: <SettingsControlsPanel settings={gameState.settings} updateSettings={updateSettings} />,
        display: <SettingsDisplayPanel settings={gameState.settings} updateSettings={updateSettings} />,
        sound: <SettingsSoundPanel settings={gameState.settings} updateSettings={updateSettings} />,
        language: <SettingsLanguagePanel settings={gameState.settings} updateSettings={updateSettings} />,
    }[activeTab];
    //endregion — Tab Data

    //region — Render
    return (
        <motion.main
            data-focus-nav-root
            className="relative h-dvh overflow-hidden font-custom"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: PAGE_ENTER_TRANSITION }}
            exit={{ opacity: 0, transition: PAGE_FADE_TRANSITION }}
        >
            <div className="relative z-10 flex h-full w-full flex-col px-4 py-4 sm:px-6 sm:py-5">
                {/* Header — the chevron at the leading edge leaves the sheet, the title
                    carries the folder shortcut and DONE closes it from the footer's right
                    edge. */}
                <TitleMenuHeader
                    title={t('settings.title')}
                    onBack={onBack}
                    folder={{ label: t('settings.openFolder'), onOpen: openFolder }}
                    backFocusNeighbors={{ down: `settings-tab-${activeTab}` }}
                />

                {/* Body — rail · options · preview. From lg on the preview holds a fixed
                    2/5 of the sheet's width (no wider share at xl — the user corrected
                    the half-width step back). The single row is pinned to the sheet
                    height (`minmax(0, 1fr)`), so the preview's stage can measure itself:
                    percentage heights only resolve inside a definite row, otherwise the
                    sprite's aspect box grows past the grid and paints over the footer. */}
                <div className="grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)] grid-cols-1 overflow-hidden md:grid-cols-[236px_minmax(0,1fr)] lg:grid-cols-[236px_minmax(0,3fr)_minmax(0,2fr)]">
                    {/* Rail — Up from the first tab reaches the back square, Down from
                        Back returns to the active tab, and Right enters the active panel. */}
                    <div
                        className="flex min-h-0 flex-col border-b-game border-galatime-line md:border-b-0 md:border-r md:border-r-game"
                        data-focus-target-right="@first:settings-panel"
                    >
                        <SettingsSidebar
                            activeTab={activeTab}
                            onChange={handleTabChange}
                            onActivate={handleTabActivate}
                            labels={labels}
                        />
                    </div>

                    {/* Options — the group stack floats as one bordered island, set apart from
                        the rail by the column padding. The island is as tall as its content and
                        only starts scrolling once the viewport runs out of room. */}
                    <section className="flex min-h-0 min-w-0 flex-col py-4 pl-4 pr-4 md:pl-6">
                        <div className="min-h-0 overflow-x-hidden overflow-y-auto border-game border-galatime-line bg-galatime-panelSunken">
                            <AnimatePresence mode="wait">
                                <motion.div
                                    key={activeTab}
                                    ref={handlePanelMount}
                                    data-focus-zone="settings-panel"
                                    data-focus-spatial-scope
                                    data-focus-target-left={`settings-tab-${activeTab}`}
                                    data-focus-edge-down="settings-done"
                                    initial={{ opacity: 0 }}
                                    animate={{ opacity: 1 }}
                                    exit={{ opacity: 0 }}
                                    transition={{ duration: 0.18 }}
                                >
                                    {panel}
                                </motion.div>
                            </AnimatePresence>
                        </div>
                    </section>

                    {/* Live preview — a miniature of the dialogue view itself: the speaker's
                        sprite on a stage, the real dialogue box beneath it holding the selected
                        character's lines. Nothing advances on its own: the viewer turns beats
                        with clicks or their own advance key. The character is chosen once, when
                        the screen opens, and never changes; a settings change only swaps in the
                        lines that character authored for it, and the opening dialogue resumes
                        when those are done. The old TEST line stays only as the fallback when
                        the pool cannot be read. */}
                    <aside className="hidden min-h-0 min-w-0 flex-col border-l-game border-galatime-line lg:flex">
                        <div className="flex h-9 shrink-0 items-center border-b-game border-galatime-line px-5">
                            <span className="text-2xs tracking-[0.2em] text-galatime-accent">{t('settings.livePreview')}</span>
                        </div>

                        {preview && currentSegment ? (
                            <DialogueSurface
                                className="min-h-0 flex-1"
                                stageContent={
                                    <DialogueCastStage
                                        characters={previewCast}
                                        castEvents={NO_CAST_EVENTS}
                                        speakerId={preview.character.id}
                                        speakerEmotion={currentSegment.emotion}
                                        reduceMotion={reducedMotion}
                                        maxVisibleCharacters={1}
                                    />
                                }
                            >
                                {/* The box is the game's own; remounting per beat
                                    restarts the typewriter with the new lines, and the
                                    tight gutter keeps the prose inside the narrow
                                    column. */}
                                <div ref={previewBoxRef} className="w-full">
                                    <GameDialogue
                                        key={`${activeDialogue?.id}:${beat}:${reactionNonce}`}
                                        speakerName={preview.character.name}
                                        segments={beatSegments}
                                        textSpeed={gameState.settings.dialogueTextSpeed}
                                        advanceKeyLabel={previewAdvanceKey}
                                        reduceMotion={reducedMotion}
                                        onAdvance={advanceBeat}
                                    />
                                </div>
                            </DialogueSurface>
                        ) : (
                            <div className="flex min-h-0 flex-1 flex-col justify-end p-5">
                                <div className="relative bg-galatime-dark px-4 py-3">
                                    <DialogueFrame cornerSize="sm" inset="compact" />
                                    <p className="font-custom text-sm leading-relaxed text-white">{t('settings.previewLine')}</p>
                                </div>
                            </div>
                        )}
                    </aside>
                </div>

                {/* Page footer — the sheet's bottom edge: the reset on the left, the way out on
                    the right. The ghost hotkey cap is a packed chip: `w-auto` cancels the
                    stretched-card default of the right-cap language. */}
                <footer className="flex shrink-0 items-center gap-x-6 pt-3">
                    <CommonButton
                        variant="ghost"
                        icon={<ReloadIcon className="text-sm" />}
                        onPress={() => setConfirmReset(true)}
                        {...focusNavAttributes({ id: 'settings-reset', neighbors: { up: 'settings-tab-language' } })}
                        className="w-auto justify-center px-4 py-1.5 text-xs"
                    >
                        {t('settings.restoreDefaults')}
                    </CommonButton>
                    <CommonButton
                        variant="primary"
                        icon={<CheckIcon className="text-sm" />}
                        onPress={onBack}
                        {...focusNavAttributes({ id: 'settings-done', neighbors: { up: '@last:settings-panel' } })}
                        className="ml-auto px-4 py-1.5 text-xs"
                    >
                        {t('settings.done')}
                    </CommonButton>
                </footer>
            </div>

            {/* Confirmation Dialog — Restore Defaults */}
            <CommonPopup
                open={confirmReset}
                variant="warning"
                size="lg"
                headerLabel={t('settings.title')}
                title={t('settings.restoreTitle')}
                message={t('settings.restoreMessage')}
                icon={<ImportantIcon className="h-4 w-4" />}
                onDismiss={() => setConfirmReset(false)}
                cancelAction={{ label: t('cancel'), icon: <CloseIcon className="h-3.5 w-3.5" />, onPress: () => setConfirmReset(false) }}
                confirmAction={{ label: t('confirm'), variant: 'warning', icon: <CheckIcon className="h-3.5 w-3.5" />, onPress: restoreDefaults }}
            />
        </motion.main>
    );
    //endregion — Render
}
