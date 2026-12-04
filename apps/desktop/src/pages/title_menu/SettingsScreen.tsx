import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { useGame, DEFAULT_SETTINGS } from '../../context/GameContext';
import { cloneControlBindings } from '../../constants/ControlConstants';
import { PAGE_ENTER_TRANSITION, PAGE_FADE_TRANSITION } from '../../constants/AnimationConstants';
import { playSfx } from '../../controllers/audioController';
import CommonButton from '../../components/common/CommonButton';
import DialogueFrame from '../../components/common/DialogueFrame';
import { UnknownIcon } from '../../assets/GalatimeIcon';
import { CommonPopup } from '../../components/common/CommonPopup';
import { SettingsSidebar, type SettingsTab } from './settings/SettingsSidebar';
import { SettingsHeaderTitle } from './settings/SettingsHeaderTitle';
import { SettingsControlsPanel } from './settings/SettingsControlsPanel';
import { SettingsDisplayPanel } from './settings/SettingsDisplayPanel';
import { SettingsGamePanel } from './settings/SettingsGamePanel';
import { SettingsLanguagePanel } from './settings/SettingsLanguagePanel';
import { SettingsSoundPanel } from './settings/SettingsSoundPanel';

interface SettingsScreenProps {
    onBack: () => void;
    /** Present when Settings is opened from inside a run. */
    onExitGame?: () => void;
}

/** Rail order — mirrors `SettingsSidebar`'s section list. */
const TAB_ORDER: SettingsTab[] = ['game', 'controls', 'display', 'sound', 'language'];

export function SettingsScreen({ onBack, onExitGame }: SettingsScreenProps) {
    const { t } = useTranslation(['settings', 'common']);
    const { gameState, setGameState } = useGame();
    const [activeTab, setActiveTab] = useState<SettingsTab>('game');
    const [confirmReset, setConfirmReset] = useState(false);

    //region — Helpers
    const updateSettings = (patch: Partial<typeof gameState.settings>) => {
        setGameState((state) => ({ ...state, settings: { ...state.settings, ...patch } }));
    };

    const restoreDefaults = () => {
        setGameState((state) => ({ ...state, settings: { ...DEFAULT_SETTINGS, audio: { ...DEFAULT_SETTINGS.audio }, controls: cloneControlBindings(DEFAULT_SETTINGS.controls), display: { ...DEFAULT_SETTINGS.display } } }));
        setConfirmReset(false);
    };

    const selectTab = (tab: SettingsTab) => {
        playSfx('click');
        setActiveTab(tab);
    };
    //endregion — Helpers

    //region — Keyboard Navigation
    /**
     * The rail's promise from the footer hints: number keys jump to a section and W / S walk
     * the list. Escape is left to the bound `deny` control (which already steps back out of
     * Settings), and the controls panel stops key events while a rebinding is pending, so the
     * list here never fights the rebinder.
     */
    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
            if (confirmReset) return;

            const tag = (event.target as HTMLElement | null)?.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA') return;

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
    }, [activeTab, confirmReset]);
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
            className="relative h-dvh overflow-hidden bg-galatime-background font-custom"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: PAGE_ENTER_TRANSITION }}
            exit={{ opacity: 0, transition: PAGE_FADE_TRANSITION }}
        >
            <div className="relative z-10 mx-auto flex h-full w-full max-w-[1600px] flex-col px-4 py-4 sm:px-6 sm:py-5">
                {/* Header — the title carries the folder shortcut; closing lives in the
                    DONE action at the footer's right edge. */}
                <header className="flex shrink-0 items-center border-b-game border-galatime-line px-2 pb-3">
                    <SettingsHeaderTitle />
                </header>

                {/* Body — rail · options · preview */}
                <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[236px_minmax(0,1fr)] lg:grid-cols-[236px_minmax(0,1fr)_340px]">
                    {/* Rail */}
                    <div className="flex min-h-0 flex-col border-b-game border-galatime-line md:border-b-0 md:border-r md:border-r-game">
                        <SettingsSidebar
                            activeTab={activeTab}
                            onChange={setActiveTab}
                            labels={labels}
                            exitLabel={onExitGame ? t('settings.exitGame') : undefined}
                            onExitGame={onExitGame}
                        />
                    </div>

                    {/* Options — the group stack floats as one bordered island, set apart from
                        the rail by the column padding. The island is as tall as its content and
                        only starts scrolling once the viewport runs out of room. */}
                    <section className="flex min-h-0 min-w-0 flex-col py-4 pl-4 pr-4 md:pl-6">
                        <div className="min-h-0 overflow-x-hidden overflow-y-auto border-game border-galatime-line bg-galatime-panelSunken">
                            <AnimatePresence mode="wait">
                                <motion.div key={activeTab} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}>{panel}</motion.div>
                            </AnimatePresence>
                        </div>
                    </section>

                    {/* Live preview — a short dialogue in the dialogue's own skin. The line is a
                        placeholder until real preview dialogue flows through this column. */}
                    <aside className="hidden min-w-0 flex-col border-l-game border-galatime-line lg:flex">
                        <div className="flex h-9 shrink-0 items-center border-b-game border-galatime-line px-5">
                            <span className="text-2xs tracking-[0.2em] text-galatime-accent">{t('settings.livePreview')}</span>
                        </div>

                        <div className="flex min-h-0 flex-1 flex-col justify-end p-5">
                            <div className="relative bg-galatime-dark px-4 py-3">
                                <DialogueFrame cornerSize="sm" inset="compact" />
                                <p className="font-custom text-sm leading-relaxed text-white">{t('settings.previewLine')}</p>
                            </div>
                        </div>
                    </aside>
                </div>

                {/* Page footer — the sheet's bottom edge: the reset on the left, the way out on
                    the right. The ghost hotkey cap is a packed chip: `w-auto` cancels the
                    stretched-card default of the right-cap language. */}
                <footer className="flex shrink-0 items-center gap-x-6 pt-3">
                    <CommonButton
                        variant="ghost"
                        icon={<UnknownIcon className="text-sm" />}
                        hotkey="R"
                        onPress={() => setConfirmReset(true)}
                        className="w-auto justify-center px-4 py-1.5 text-xs"
                    >
                        {t('settings.restoreDefaults')}
                    </CommonButton>
                    <CommonButton
                        variant="primary"
                        icon={<UnknownIcon className="text-sm" />}
                        onPress={onBack}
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
                title={t('settings.restoreTitle')}
                message={t('settings.restoreMessage')}
                onDismiss={() => setConfirmReset(false)}
                cancelAction={{ label: t('cancel'), onPress: () => setConfirmReset(false) }}
                confirmAction={{ label: t('confirm'), variant: 'warning', onPress: restoreDefaults }}
            />
        </motion.main>
    );
    //endregion — Render
}
