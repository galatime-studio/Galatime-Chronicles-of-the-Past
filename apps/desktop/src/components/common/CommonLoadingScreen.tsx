import type { ReactNode } from 'react';
import { motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import CommonImage from '@/components/common/CommonImage';
import CommonLoading from '@/components/common/CommonLoading';
import DialogueFrame from '@/components/common/DialogueFrame';
import { usePrefersReducedMotion } from '@/hooks/usePrefersReducedMotion';

interface CommonLoadingScreenProps {
    /** Already translated status line under the loading glyph. */
    label?: string;
    /** Optional progress detail under the label, e.g. `2 / 5`. */
    detail?: string;
    /** 0..1 progress; omit for an indeterminate loading screen. */
    progress?: number;
    /** Extra content such as a recovery action shown under the progress bar. */
    children?: ReactNode;
    className?: string;
}

/**
 * Full-screen loading transition shown before entering a save and while leaving
 * one.
 *
 * Styled as a small piece of the game's own chrome: the title logo over a framed
 * panel that holds the shared loading glyph, the current stage line and, when the
 * caller knows it, a progress bar. The screen is opaque and covers the whole
 * window so the transition hides data preparation and teardown instead of letting
 * the interface freeze between screens.
 */
export function CommonLoadingScreen({
    label,
    detail,
    progress,
    children,
    className = '',
}: CommonLoadingScreenProps) {
    const { t } = useTranslation(['common', 'titleMenu']);
    const reduceMotion = usePrefersReducedMotion();
    const clampProgress =
        typeof progress === 'number' && Number.isFinite(progress)
            ? Math.max(0, Math.min(1, progress))
            : null;

    return (
        <motion.div
            className={`fixed inset-0 z-[10000] flex items-center justify-center bg-galatime-background px-6 py-8 font-custom text-white ${className}`}
            aria-busy="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.18, ease: 'easeOut' }}
        >
            <div className="flex w-full max-w-md flex-col items-center gap-6 text-center">
                <CommonImage
                    src="/images/ui/menu-title.png"
                    alt={t('titleMenu:logoAlt')}
                    className="w-full max-w-64"
                />

                <div className="dialogue-panel relative w-full border-game border-galatime-line px-6 py-6 sm:px-8">
                    <DialogueFrame cornerSize="sm" inset="compact" />

                    <div className="relative flex flex-col items-center gap-4">
                        <CommonLoading label={label} detail={detail} />

                        {clampProgress !== null && (
                            <div
                                className="h-1.5 w-full overflow-hidden border-game border-galatime-line bg-galatime-panelSunken"
                                role="progressbar"
                                aria-valuemin={0}
                                aria-valuemax={100}
                                aria-valuenow={Math.round(clampProgress * 100)}
                            >
                                <motion.div
                                    className="h-full bg-galatime-primary"
                                    animate={{ width: `${clampProgress * 100}%` }}
                                    transition={{ duration: reduceMotion ? 0 : 0.2, ease: 'easeOut' }}
                                />
                            </div>
                        )}

                        {children}
                    </div>
                </div>
            </div>
        </motion.div>
    );
}

export default CommonLoadingScreen;
