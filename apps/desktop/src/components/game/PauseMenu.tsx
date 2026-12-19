import { useEffect, useId, useRef, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import CommonButton from '@/components/common/CommonButton';
import DialogueFrame from '@/components/common/DialogueFrame';
import { ArrowRight, LeaveIcon } from '@/assets/GalatimeIcon';
import { useModalControls } from '@/context/GameContext';
import { usePrefersReducedMotion } from '@/hooks/usePrefersReducedMotion';
import { DESTRUCTIVE_GHOST_HOVER_CLASS, type ButtonVariant } from '@/components/common/commonButtonStyles';

/** A mode-specific entry a pause menu can add between Options and Exit. */
export interface PauseMenuAction {
    /** Stable key for the row. */
    id: string;
    /** Visible label. */
    label: string;
    /** Action run when the row is pressed. The menu itself does not close; the owner decides. */
    onPress: () => void;
    /** Optional leading glyph. */
    icon?: ReactNode;
    /** Button style. Default `ghost`. */
    variant?: ButtonVariant;
    disabled?: boolean;
}

export interface PauseMenuProps {
    /** Whether the pause sheet is on screen. */
    open: boolean;
    /** Resume/close the pause. Also bound to the shared `deny` control (Escape). */
    onResume: () => void;
    /** Opens the options/settings sheet. Omit to hide the entry. */
    onOptions?: () => void;
    /** Leaves the current run/game. Omit to hide the entry. */
    onExit?: () => void;
    /** Label of the exit entry; defaults to the shared "Exit game" copy. */
    exitLabel?: string;
    /** Extra entries owned by the mode (achievements, multiplayer, stats, …). */
    actions?: readonly PauseMenuAction[];
    /** Heading override; defaults to the shared "Paused" copy. */
    title?: string;
}

const TITLE_FADE = { duration: 0.18, ease: 'easeOut' } as const;
const TITLE_FADE_OUT = { duration: 0.14, ease: 'easeIn' } as const;
const PANEL_EASE = [0.16, 1, 0.3, 1] as const;

/**
 * The shared pause overlay for any game mode.
 *
 * Draws a framed panel over the frozen scene in the game's own chrome
 * (`dialogue-panel` wash, `DialogueFrame` corner brackets, pixel button
 * language) with the three standard entries — return to game, options, exit —
 * plus whatever mode-specific `actions` the owner passes. The overlay is a
 * modal layer, so `deny` (Escape / east face button) closes the menu itself
 * and screen-level listeners behind it stay muted for that press.
 *
 * Pausing the simulation is the owner's job: it keeps the live encounter
 * mounted and passes `paused`, exactly as the settings overlay does.
 */
export function PauseMenu({
    open,
    onResume,
    onOptions,
    onExit,
    exitLabel,
    actions,
    title,
}: PauseMenuProps) {
    const { t } = useTranslation('common');
    const reduceMotion = usePrefersReducedMotion();
    const titleId = useId();
    const heading = title ?? t('pause.title');

    // Modal layer + Escape/deny answers "resume". Registering the layer also keeps
    // the opener's own `mutedByModal` listener quiet for the same press.
    //
    // The menu stays mounted while closed (only its overlay is conditional), so its
    // control listener is already registered when the opening press reaches the
    // window. React can flush that open between native listeners of the same
    // keydown, letting this very press reach the freshly armed `deny` and close the
    // menu again before it ever paints. The handler is therefore armed on the next
    // macrotask: the opening press is ignored, the next `deny` (or `ignoreRepeat`
    // guarded repeat) resumes. Helpers in the tree that mount listeners only while
    // open are immune because a listener added during dispatch is not invoked.
    const resumeArmed = useRef(false);
    useEffect(() => {
        resumeArmed.current = false;
        if (!open) return undefined;
        const timer = window.setTimeout(() => {
            resumeArmed.current = true;
        }, 0);
        return () => window.clearTimeout(timer);
    }, [open]);

    useModalControls(
        {
            deny: () => {
                if (resumeArmed.current) onResume();
            },
        },
        open,
        { ignoreRepeat: true },
    );

    const fadeIn = reduceMotion ? { duration: 0 } : TITLE_FADE;
    const fadeOut = reduceMotion ? { duration: 0 } : TITLE_FADE_OUT;

    return (
        <AnimatePresence>
            {open && (
                <motion.div
                    key="pause-menu"
                    className="fixed inset-0 z-[9990] flex items-center justify-center bg-galatime-background/80 px-4 py-8 backdrop-blur-sm"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1, transition: fadeIn }}
                    exit={{ opacity: 0, transition: fadeOut }}
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby={titleId}
                    onMouseDown={(event) => {
                        if (event.target === event.currentTarget) onResume();
                    }}
                >
                    <motion.div
                        initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 12 }}
                        animate={{
                            opacity: 1,
                            scale: 1,
                            y: 0,
                            transition: { duration: reduceMotion ? 0 : 0.22, ease: PANEL_EASE },
                        }}
                        exit={reduceMotion
                            ? { opacity: 0, transition: fadeOut }
                            : { opacity: 0, scale: 0.97, y: 8, transition: { duration: 0.14, ease: 'easeIn' } }}
                        className="dialogue-panel relative w-full max-w-xs border-game border-galatime-line font-custom text-white sm:max-w-sm"
                    >
                        <DialogueFrame cornerSize="sm" inset="compact" />

                        <div className="relative flex flex-col gap-5 px-6 pb-6 pt-7 sm:px-8 sm:pb-8">
                            <h2
                                id={titleId}
                                className="text-center text-xl uppercase tracking-[0.3em] text-white sm:text-2xl"
                            >
                                {heading}
                            </h2>

                            <div className="flex flex-col gap-7">
                                <div className="flex flex-col gap-2">
                                    <CommonButton
                                        variant="ghost"
                                        size="lg"
                                        autoFocus
                                        icon={<ArrowRight className="text-sm" />}
                                        onPress={onResume}
                                        className="w-full justify-center py-3 text-center uppercase tracking-[0.16em]"
                                    >
                                        {t('pause.resume')}
                                    </CommonButton>
                                </div>

                                {(onOptions || (actions && actions.length > 0)) && (
                                    <div className="flex flex-col gap-2">
                                        {onOptions && (
                                            <CommonButton
                                                variant="ghost"
                                                size="lg"
                                                onPress={onOptions}
                                                className="w-full justify-center text-center uppercase tracking-[0.16em]"
                                            >
                                                {t('pause.options')}
                                            </CommonButton>
                                        )}

                                        {actions?.map((action) => (
                                            <CommonButton
                                                key={action.id}
                                                variant={action.variant ?? 'ghost'}
                                                size="lg"
                                                icon={action.icon}
                                                disabled={action.disabled}
                                                onPress={action.onPress}
                                                className="w-full justify-center text-center uppercase tracking-[0.16em]"
                                            >
                                                {action.label}
                                            </CommonButton>
                                        ))}
                                    </div>
                                )}

                                {onExit && (
                                    <div className="flex flex-col gap-2">
                                        <CommonButton
                                            variant="ghost"
                                            size="lg"
                                            icon={<LeaveIcon className="text-sm" />}
                                            onPress={onExit}
                                            className={`w-full justify-center text-center uppercase tracking-[0.16em] ${DESTRUCTIVE_GHOST_HOVER_CLASS}`}
                                        >
                                            {exitLabel ?? t('pause.exit')}
                                        </CommonButton>
                                    </div>
                                )}
                            </div>
                        </div>
                    </motion.div>
                </motion.div>
            )}
        </AnimatePresence>
    );
}

export default PauseMenu;
