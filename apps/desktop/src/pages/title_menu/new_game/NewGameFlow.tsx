import { useCallback, useMemo, useState } from 'react';
import { AnimatePresence, motion, type Variants } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { BackButton } from '../../../components/common/BackButton';
import CommonButton from '../../../components/common/CommonButton';
import CommonInput from '../../../components/common/CommonInput';
import CommonSelector from '../../../components/common/CommonSelector';
import CommonSlider from '../../../components/common/CommonSlider';
import CommonSwitch from '../../../components/common/CommonSwitch';
import SettingsRow from '../../../components/common/SettingsRow';
import { PAGE_FADE_TRANSITION } from '../../../constants/AnimationConstants';
import {
    DIALOGUE_TEXT_SPEED_MAX,
    DIALOGUE_TEXT_SPEED_MIN,
} from '../../../constants/DialogueConstants';
import { isAllyControl } from '../../../constants/AllyControlConstants';
import {
    isDifficulty,
} from '../../../constants/DifficultyConstants';
import {
    GAME_MODES,
    IMPLEMENTED_GAME_MODES,
    isGameMode,
    type GameMode,
} from '../../../constants/GameModeConstants';
import { playSfx } from '../../../controllers/audioController';
import { useGame } from '../../../context/GameContext';
import { focusNavAttributes } from '../../../context/FocusNavigationContext';
import { usePrefersReducedMotion } from '../../../hooks/usePrefersReducedMotion';
import type { SaveData } from '../../../services/saveService';
import {
    canAdvanceNewGameStep,
    fromSliderTextSpeed,
    getDialogueSpeedBand,
    getNewGameSteps,
    toSaveData,
    toSliderTextSpeed,
    withGameMode,
    type NewGameDraft,
} from './newGameFlowModel';
import { ALLY_ITEMS, DIFFICULTY_ITEMS } from './newGameOptions';

/** Signature fast-start, silky-settle easing shared by the title-menu chrome. */
const STEP_EASE = [0.16, 1, 0.3, 1] as const;

interface NewGameFlowProps {
    initialDraft: NewGameDraft;
    onSubmit: (data: SaveData) => Promise<void>;
    onCancel: () => void;
}

const MODE_ITEMS = IMPLEMENTED_GAME_MODES.map((mode) => ({
    id: mode,
    title: GAME_MODES[mode].title,
    description: GAME_MODES[mode].description,
}));

export function NewGameFlow({ initialDraft, onSubmit, onCancel }: NewGameFlowProps) {
    const { t } = useTranslation(['newGame', 'game', 'settings', 'common']);
    const { gameState, setGameState } = useGame();
    const reducedMotion = usePrefersReducedMotion();
    const [draft, setDraft] = useState(initialDraft);
    const [stepIndex, setStepIndex] = useState(0);
    const [saving, setSaving] = useState(false);

    const steps = useMemo(() => getNewGameSteps(draft.gameMode), [draft.gameMode]);
    const activeIndex = Math.min(stepIndex, steps.length - 1);
    const step = steps[activeIndex];
    const capabilities = GAME_MODES[draft.gameMode];
    const canContinue = !saving && canAdvanceNewGameStep(step, draft);
    const isLastStep = activeIndex === steps.length - 1;

    const updateDraft = useCallback((patch: Partial<NewGameDraft>) => {
        setDraft((previous) => ({ ...previous, ...patch }));
    }, []);

    // The hint and presentation toggles the wizard shows are the machine-wide
    // settings; answering them here is a reminder, not a save-specific choice.
    const updateSettings = useCallback((patch: Partial<typeof gameState.settings>) => {
        setGameState((previous) => ({
            ...previous,
            settings: { ...previous.settings, ...patch },
        }));
    }, [setGameState]);

    const selectMode = (mode: GameMode) => {
        setDraft((previous) => withGameMode(previous, mode));
    };

    const goBack = useCallback(() => {
        if (saving) return;

        if (activeIndex === 0) {
            onCancel();
            return;
        }

        setStepIndex(activeIndex - 1);
    }, [activeIndex, onCancel, saving]);

    const goNext = useCallback(() => {
        if (!canContinue) return;

        if (isLastStep) {
            setSaving(true);
            void onSubmit(toSaveData(draft)).then(
                () => setSaving(false),
                () => setSaving(false),
            );
            return;
        }

        playSfx('click');
        setStepIndex(activeIndex + 1);
    }, [activeIndex, canContinue, draft, isLastStep, onSubmit]);

    const stepVariants = useMemo<Variants>(() => ({
        enter: {
            opacity: 0,
            scale: reducedMotion ? 1 : 0.98,
            filter: reducedMotion ? 'blur(0px)' : 'blur(4px)',
        },
        center: {
            opacity: 1,
            scale: 1,
            filter: 'blur(0px)',
            transition: { duration: reducedMotion ? 0.01 : 0.3, ease: STEP_EASE },
        },
        exit: {
            opacity: 0,
            scale: reducedMotion ? 1 : 0.96,
            filter: reducedMotion ? 'blur(0px)' : 'blur(6px)',
            transition: { duration: reducedMotion ? 0.01 : 0.18, ease: 'easeIn' },
        },
    }), [reducedMotion]);

    //region â€” Step content
    const renderModeStep = () => (
        <CommonSelector
            focusId="new-game-mode"
            items={MODE_ITEMS}
            defaultId={draft.gameMode}
            title={t('newGame.labels.mode')}
            onChange={(item) => {
                if (isGameMode(item.id)) selectMode(item.id);
            }}
            orientation="vertical"
            showDescription
            ns="newGame"
            containerClassName="py-2"
        />
    );

    const renderDifficultyStep = () => (
        <CommonSelector
            focusId="new-game-difficulty"
            items={DIFFICULTY_ITEMS}
            defaultId={draft.difficulty}
            title={t('newGame.labels.difficulty')}
            onChange={(item) => {
                if (isDifficulty(item.id)) updateDraft({ difficulty: item.id });
            }}
            orientation="vertical"
            showDescription
            ns="game"
            containerClassName="py-2"
        />
    );

    const renderTooltipStep = () => (
        <div className="space-y-2">
            {capabilities.hasCombat && (
                <SettingsRow title={t('game.settings.fightingTips.title')} description={t('game.settings.fightingTips.description')}>
                    <CommonSwitch
                        key={`fighting-tooltip-${gameState.settings.fightingTooltipVisible}`}
                        focusId="new-game-fighting-tips"
                        label={t('game.settings.fightingTips.title')}
                        defaultChecked={gameState.settings.fightingTooltipVisible}
                        onChange={(fightingTooltipVisible) => updateSettings({ fightingTooltipVisible })}
                    />
                </SettingsRow>
            )}
            {capabilities.hasExploration && (
                <SettingsRow title={t('game.settings.actionTips.title')} description={t('game.settings.actionTips.description')}>
                    <CommonSwitch
                        key={`action-tooltip-${gameState.settings.actionsTooltipVisible}`}
                        focusId="new-game-action-tips"
                        label={t('game.settings.actionTips.title')}
                        defaultChecked={gameState.settings.actionsTooltipVisible}
                        onChange={(actionsTooltipVisible) => updateSettings({ actionsTooltipVisible })}
                    />
                </SettingsRow>
            )}
            {capabilities.hasDialogue && (
                <SettingsRow title={t('game.settings.dialogueTips.title')} description={t('game.settings.dialogueTips.description')}>
                    <CommonSwitch
                        key={`dialogue-tooltip-${gameState.settings.dialogueTooltipVisible}`}
                        focusId="new-game-dialogue-tips"
                        label={t('game.settings.dialogueTips.title')}
                        defaultChecked={gameState.settings.dialogueTooltipVisible}
                        onChange={(dialogueTooltipVisible) => updateSettings({ dialogueTooltipVisible })}
                    />
                </SettingsRow>
            )}
        </div>
    );

    const renderAllyStep = () => (
        <CommonSelector
            focusId="new-game-allies"
            items={ALLY_ITEMS}
            defaultId={draft.allyControl}
            title={t('newGame.labels.allies')}
            onChange={(item) => {
                if (isAllyControl(item.id)) updateDraft({ allyControl: item.id });
            }}
            orientation="vertical"
            showDescription
            ns="game"
            containerClassName="py-2"
        />
    );

    const renderPresentationStep = () => (
        <div className="space-y-2">
            {capabilities.hasCombat && (
                <SettingsRow title={t('game.settings.combatAnimations.title')} description={t('game.settings.combatAnimations.description')}>
                    <CommonSwitch
                        key={`combat-animations-${gameState.settings.combatAnimations}`}
                        focusId="new-game-combat-animations"
                        label={t('game.settings.combatAnimations.title')}
                        defaultChecked={gameState.settings.combatAnimations}
                        onChange={(combatAnimations) => updateSettings({ combatAnimations })}
                    />
                </SettingsRow>
            )}
            {capabilities.hasDialogue && (
                <SettingsRow title={t('game.settings.textSpeed.title')} description={t('game.settings.textSpeed.description')}>
                    <CommonSlider
                        focusId="new-game-text-speed"
                        title={t('game.settings.textSpeed.title')}
                        titleClassName="hidden"
                        sliderContainerClassName="w-40 sm:w-56"
                        min={DIALOGUE_TEXT_SPEED_MIN}
                        max={DIALOGUE_TEXT_SPEED_MAX}
                        numBars={10}
                        value={toSliderTextSpeed(gameState.settings.dialogueTextSpeed)}
                        onChange={(sliderValue) => updateSettings({ dialogueTextSpeed: fromSliderTextSpeed(sliderValue) })}
                        formatValue={(sliderValue) => t(`newGame.wizard.presentation.speed.${getDialogueSpeedBand(fromSliderTextSpeed(sliderValue))}`)}
                    />
                </SettingsRow>
            )}
            <SettingsRow title={t('settings.sound.nowPlaying.title')} description={t('settings.sound.nowPlaying.description')}>
                <CommonSwitch
                    key={`now-playing-${gameState.settings.showNowPlayingMusic}`}
                    focusId="new-game-now-playing"
                    label={t('settings.sound.nowPlaying.title')}
                    defaultChecked={gameState.settings.showNowPlayingMusic}
                    onChange={(showNowPlayingMusic) => updateSettings({ showNowPlayingMusic })}
                />
            </SettingsRow>
        </div>
    );

    const renderNameStep = () => (
        <div className="mx-auto flex max-w-md flex-col items-center">
            <CommonInput
                focusId="new-game-name"
                title={t('newGame.wizard.name.label')}
                value={draft.saveName}
                onChange={(saveName) => updateDraft({ saveName })}
                placeholder={t('newGame.wizard.name.placeholder')}
                maxCharacters={32}
                spellCheck={false}
                containerClassName="w-full"
                inputClassName="text-xl"
            />
            <div className="mt-6 w-full border-t-game border-galatime-line pt-6">
                <CommonInput
                    focusId="new-game-seed"
                    title={t('newGame.wizard.seed.label')}
                    value={draft.seedInput}
                    onChange={(seedInput) => updateDraft({ seedInput })}
                    placeholder={t('newGame.wizard.seed.placeholder')}
                    maxCharacters={64}
                    spellCheck={false}
                    containerClassName="w-full"
                />
            </div>
        </div>
    );

    //endregion â€” Step content

    //region â€” Render
    return (
        <motion.div
            className="relative h-full overflow-hidden"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={PAGE_FADE_TRANSITION}
        >
            <div className="relative z-10 mx-auto flex h-full w-full max-w-5xl flex-col overflow-hidden px-6 py-5 sm:px-10 sm:py-6">
                <header className="grid shrink-0 grid-cols-[1fr_auto_1fr] items-center">
                    <div className="justify-self-start">
                        <BackButton label={t('back')} onClick={onCancel} focusId="new-game-back" />
                    </div>
                    <div className="text-center">
                        <h1 className="pl-[0.18em] text-2xl uppercase text-white sm:text-3xl">
                            {t('newGame.setupTitle')}
                        </h1>
                    </div>
                    <span aria-hidden="true" />
                </header>

                <div
                    className="mt-4 h-0.5 w-full shrink-0 overflow-hidden bg-galatime-panelInset"
                    role="progressbar"
                    aria-valuemin={1}
                    aria-valuemax={steps.length}
                    aria-valuenow={activeIndex + 1}
                >
                    <motion.div
                        className="h-full bg-galatime-primary"
                        animate={{ width: `${((activeIndex + 1) / steps.length) * 100}%` }}
                        transition={reducedMotion ? { duration: 0 } : { duration: 0.35, ease: STEP_EASE }}
                    />
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
                    <div className="flex min-h-full items-center justify-center py-8">
                        <AnimatePresence mode="wait" initial={false}>
                            <motion.section
                                key={step}
                                variants={stepVariants}
                                initial="enter"
                                animate="center"
                                exit="exit"
                                className="w-full"
                            >
                                <div className="mx-auto w-full max-w-3xl">
                                    {step === 'mode' && renderModeStep()}
                                    {step === 'difficulty' && renderDifficultyStep()}
                                    {step === 'tooltips' && renderTooltipStep()}
                                    {step === 'allies' && renderAllyStep()}
                                    {step === 'presentation' && renderPresentationStep()}
                                    {step === 'name' && renderNameStep()}
                                </div>
                            </motion.section>
                        </AnimatePresence>
                    </div>
                </div>

                <footer className="flex shrink-0 items-center justify-end gap-2 border-t-game border-galatime-line pt-4">
                    <CommonButton
                        variant="ghost"
                        disabled={activeIndex === 0 || saving}
                        onPress={goBack}
                        {...focusNavAttributes({ id: 'new-game-previous', disabled: activeIndex === 0 || saving })}
                    >
                        {t('newGame.wizard.previous')}
                    </CommonButton>
                    <CommonButton
                        variant="primary"
                        particles
                        disabled={!canContinue}
                        onPress={goNext}
                        {...focusNavAttributes({ id: 'new-game-continue', disabled: !canContinue })}
                    >
                        {saving
                            ? t('newGame.wizard.saving')
                            : isLastStep
                                ? t('newGame.wizard.start')
                                : t('newGame.wizard.continue')}
                    </CommonButton>
                </footer>
            </div>
        </motion.div>
    );
    //endregion â€” Render
}
