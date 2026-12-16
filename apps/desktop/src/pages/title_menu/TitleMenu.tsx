import { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { DEFAULT_MUSIC_TRACK_ID } from '../../constants/AudioConstants';
import {
    SPLASH_TITLE_CONTAINER_VARIANTS,
    SPLASH_TITLE_ITEM_VARIANTS,
    SPLASH_TO_TITLE_TRANSITION,
    PAGE_ENTER_TRANSITION,
    PAGE_FADE_TRANSITION,
} from '../../constants/AnimationConstants';
import { playMusic, playSfx } from '../../controllers/audioController';
import CommonButton from '../../components/common/CommonButton';
import CommonImage from '../../components/common/CommonImage';
import { CommonPopup } from '../../components/common/CommonPopup';
import { ArrowRight, CloseIcon } from '../../assets/GalatimeIcon';
import { useSecretCode } from '../../hooks/useSecretCode';
import { useGame, useControlListener } from '../../context/GameContext';
import { focusNavAttributes } from '../../context/FocusNavigationContext';
import { hasAnySave } from '../../services/saveService';
import { invoke } from '@tauri-apps/api/core';

interface TitleMenuProps {
    onNewGame: () => void;
    onContinue: () => void;
    onSettings: () => void;
    onCredits: () => void;
    onPlayground: () => void;
}

//region — Helpers
async function exitGame(): Promise<void> {
    try {
        await invoke('exit_app');
        return;
    } catch {
        // Browser preview and older builds use the window fallback below.
    }

    try {
        const { getCurrentWindow } = await import('@tauri-apps/api/window');
        await getCurrentWindow().close();
        return;
    } catch {
        window.close();
    }
}
//endregion — Helpers

/**
 * Tracks whether the splash -> title reveal has already played for this app session. Kept at module
 * level so it survives `TitleMenu` re-mounts (returning from Settings/Credits) and the reveal stays
 * exclusive to the very first handoff from the splash screen.
 */
let titleRevealed = false;

export function TitleMenu({ onNewGame, onContinue, onSettings, onCredits, onPlayground }: TitleMenuProps) {
    const { t } = useTranslation(['titleMenu', 'common']);
    const [confirmExit, setConfirmExit] = useState(false);
    const { gameState, setGameState, settingsHydrated } = useGame();

    // The AI disclosure shows once, on the very first launch of the game. It waits for the
    // saved settings, otherwise the first-run default would open the popup for players who
    // already saw it.
    const showAiDisclosure = settingsHydrated && !gameState.settings.aiDisclosureSeen;

    /** Acknowledges the disclosure: it never shows again. */
    const dismissAiDisclosure = useCallback(() => {
        setGameState((previous) => ({
            ...previous,
            settings: { ...previous.settings, aiDisclosureSeen: true },
        }));
    }, [setGameState]);

    // `deny` (Escape / the east face button) mirrors the Exit button: it opens the very same
    // confirmation. `mutedByModal` keeps this listener quiet while that popup is up, so the
    // popup answers `deny` itself — cancelling — instead of the menu reopening the prompt.
    useControlListener({ deny: () => setConfirmExit(true) }, { mutedByModal: true });

    //region — Music Hooks
    const musicStarted = useRef(false);
    const musicPending = useRef(false);
    const [isMusicReady, setMusicReady] = useState(false);

    const startMusic = useCallback(async () => {
        if (musicStarted.current || musicPending.current) return;
        musicPending.current = true;
        const started = await playMusic(DEFAULT_MUSIC_TRACK_ID);
        musicPending.current = false;
        if (started) {
            musicStarted.current = true;
            setMusicReady(true);
        }
    }, []);

    // Play the main theme automatically as soon as the menu appears.
    useEffect(() => {
        void startMusic();
    }, [startMusic]);

    // Browsers can block autoplay until the first interaction; retry silently
    // on any input instead of asking the player to press a button.
    useEffect(() => {
        if (isMusicReady) return;

        const retry = () => void startMusic();
        window.addEventListener('pointerdown', retry);
        window.addEventListener('keydown', retry);
        return () => {
            window.removeEventListener('pointerdown', retry);
            window.removeEventListener('keydown', retry);
        };
    }, [isMusicReady, startMusic]);
    //endregion — Music Hooks

    //region — Menu Data
    // Whether any slot holds a save decides what the first entry says, and that is only
    // known once the slots have been read: `null` keeps the entry unseen until then, so a
    // player who has saves never sees "New Game" flash before "Continue".
    const [hasSave, setHasSave] = useState<boolean | null>(null);

    useEffect(() => {
        let active = true;
        void hasAnySave()
            .then((found) => {
                if (active) setHasSave(found);
            })
            .catch(() => {
                if (active) setHasSave(false);
            });
        return () => {
            active = false;
        };
    }, []);

    const menuItems: {
        id: string;
        label: string;
        onClick: () => void;
        disabled?: boolean;
        /** Keeps the entry's space while its label is still being decided. */
        pending?: boolean;
    }[] = [
        {
            id: 'start',
            label: hasSave ? t('titleMenu.continue') : t('titleMenu.newGame'),
            onClick: hasSave ? onContinue : onNewGame,
            pending: hasSave === null,
        },
        { id: 'settings', label: t('titleMenu.settings'), onClick: onSettings },
        { id: 'credits', label: t('titleMenu.credits'), onClick: onCredits },
    ];

    // The hidden code reveals the Test Playground for the rest of the session, wherever
    // it is typed. The sound and the reveal animation belong to the press that completes
    // it; a menu re-mounted after a visit finds the code already entered and shows the
    // button in place.
    const [justUnlockedPlayground, setJustUnlockedPlayground] = useState(false);
    const unlockPlayground = useCallback(() => {
        setJustUnlockedPlayground(true);
        void playSfx('learn_skill');
    }, []);
    const playgroundUnlocked = useSecretCode('playground', unlockPlayground);
    //endregion — Menu Data

    //region — Render
    // The splash -> title handoff is a one-time reveal: it plays only when the menu is reached
    // straight from the splash and never again on later re-mounts (e.g. returning from Settings).
    const [fromSplash] = useState(() => !titleRevealed);
    if (fromSplash) titleRevealed = true;

    return (
        <motion.main
            data-focus-nav-root
            className="relative flex min-h-screen items-center justify-center px-6 py-10"
            initial={fromSplash ? 'hidden' : { opacity: 0 }}
            animate={fromSplash ? 'visible' : { opacity: 1, transition: PAGE_ENTER_TRANSITION }}
            exit={{ opacity: 0, transition: PAGE_FADE_TRANSITION }}
            variants={fromSplash ? SPLASH_TITLE_CONTAINER_VARIANTS : undefined}
            transition={fromSplash ? SPLASH_TO_TITLE_TRANSITION : undefined}
        >
            <div className="w-full max-w-sm text-center">
                {/* Logo */}
                <motion.div
                    className="mx-auto mb-12 w-full max-w-76"
                    variants={SPLASH_TITLE_ITEM_VARIANTS}
                >
                    <CommonImage
                        src="/images/ui/menu-title.png"
                        alt={t('titleMenu.logoAlt')}
                        className="w-full"
                    />
                </motion.div>

                {/* Menu Buttons */}
                <div className="flex flex-col items-stretch gap-2">
                    {menuItems.map((item) => (
                        <motion.div
                            key={item.id}
                            variants={SPLASH_TITLE_ITEM_VARIANTS}
                            className={item.pending ? 'invisible' : undefined}
                        >
                            <CommonButton
                                variant="ghost"
                                size="lg"
                                disabled={item.disabled || item.pending}
                                onPress={item.onClick}
                                particles={true}
                                {...focusNavAttributes({ id: `title-menu-${item.id}`, disabled: item.disabled || item.pending })}
                                className="w-full text-center uppercase tracking-[0.16em]"
                            >
                                {item.label}
                            </CommonButton>
                        </motion.div>
                    ))}

                    {/* Test Playground — hidden until the secret code is typed */}
                    {playgroundUnlocked && (
                        <motion.div
                            key="playground"
                            initial={justUnlockedPlayground ? { opacity: 0, height: 0, scale: 0.96 } : false}
                            animate={{ opacity: 1, height: 'auto', scale: 1 }}
                            transition={{ duration: 0.35, ease: 'easeOut' }}
                            className="overflow-hidden"
                        >
                            <CommonButton
                                variant="ghost"
                                size="lg"
                                onPress={onPlayground}
                                particles={true}
                                {...focusNavAttributes({ id: 'title-menu-playground' })}
                                className="w-full text-center uppercase tracking-[0.16em]"
                            >
                                {t('titleMenu.playground')}
                            </CommonButton>
                        </motion.div>
                    )}

                    {/* Exit Button */}
                    <motion.div variants={SPLASH_TITLE_ITEM_VARIANTS}>
                        <CommonButton
                            variant="ghost"
                            size="lg"
                            onPress={() => setConfirmExit(true)}
                            particles={true}
                            {...focusNavAttributes({ id: 'title-menu-exit' })}
                            className="mt-4 w-full text-center uppercase tracking-[0.16em]"
                        >
                            {t('titleMenu.exit')}
                        </CommonButton>
                    </motion.div>
                </div>
            </div>

            {/* AI Disclosure — shown on the first launch of the game only */}
            <CommonPopup
                open={showAiDisclosure}
                title={t('titleMenu.aiDisclosureTitle')}
                message={t('titleMenu.aiDisclosureMessage')}
                onDismiss={dismissAiDisclosure}
                confirmAction={{ label: t('titleMenu.aiDisclosureAccept'), onPress: dismissAiDisclosure }}
            />

            {/* Exit Confirmation */}
            <CommonPopup
                open={confirmExit}
                variant="danger"
                size="lg"
                headerLabel={t('titleMenu.exit')}
                title={t('titleMenu.exitTitle')}
                message={t('titleMenu.exitMessage')}
                icon={<CloseIcon className="h-4 w-4" />}
                onDismiss={() => setConfirmExit(false)}
                cancelAction={{
                    label: t('cancel'),
                    icon: <CloseIcon className="h-3.5 w-3.5" />,
                    onPress: () => setConfirmExit(false),
                }}
                confirmAction={{
                    label: t('confirm'),
                    variant: 'danger',
                    icon: <ArrowRight className="h-3.5 w-3.5" />,
                    onPress: () => void exitGame(),
                }}
            />
        </motion.main>
    );
    //endregion — Render
}
