import type { ReactNode } from 'react';
import { motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import CommonImage from '@/components/common/CommonImage';
import CommonLoading from '@/components/common/CommonLoading';
import { usePrefersReducedMotion } from '@/hooks/usePrefersReducedMotion';

interface CommonLoadingScreenProps {
    /** Already translated status line. Shown beside the bar, or centred with `children`. */
    label?: string;
    /** Optional progress detail under the label, e.g. `2 / 5`. */
    detail?: string;
    /** 0..1 progress; omit for a static status screen (for example an error). */
    progress?: number;
    /** Extra content such as a recovery action shown under the centred status. */
    children?: ReactNode;
    className?: string;
}

/**
 * Full-screen loading transition shown before entering a save and while leaving
 * one.
 *
 * The game's title logo sits over the loading glyph in the centre; the current
 * stage sits at the bottom left beside a progress bar that spans the screen's
 * bottom margin, with the quiet "Loading" caption tucked into the bottom-right
 * corner. The screen is opaque and covers the whole window so the transition
 * hides data preparation and teardown instead of letting the interface freeze
 * between screens.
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
    const showProgress = clampProgress !== null;
    const progressPercent = Math.round((clampProgress ?? 0) * 100);

    return (
        <motion.div
            className={`fixed inset-0 z-[10000] flex items-center justify-center bg-galatime-background px-6 pb-24 pt-10 font-custom text-white ${className}`}
            aria-busy="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.18, ease: 'easeOut' }}
        >
            <div className="flex w-full max-w-md flex-col items-center gap-7 text-center">
                <CommonImage
                    src="/images/ui/menu-title.png"
                    alt={t('titleMenu:logoAlt')}
                    className="w-full max-w-64"
                />

                <CommonLoading label={showProgress ? undefined : label} />

                {!showProgress && children ? (
                    <div className="flex flex-col items-center gap-3">
                        {children}
                    </div>
                ) : null}
            </div>

            {showProgress && (
                <div className="absolute inset-x-0 bottom-0 px-5 pb-4 sm:px-8 sm:pb-5">
                    <div className="mb-2 flex items-end justify-between gap-4 text-2xs uppercase tracking-[0.2em]">
                        <span
                            role="status"
                            aria-live="polite"
                            className="min-w-0 truncate text-galatime-inkFaint"
                        >
                            {label}
                            {detail ? (
                                <span className="ml-2 tracking-[0.14em] text-galatime-inkFaint/70">
                                    {detail}
                                </span>
                            ) : null}
                        </span>
                        <span className="shrink-0 text-galatime-inkMuted">
                            {t('loading.text')}
                        </span>
                    </div>

                    <div
                        className="h-2.5 w-full border-game border-galatime-line bg-galatime-panelSunken p-0.5"
                        role="progressbar"
                        aria-label={t('loading.text')}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={progressPercent}
                    >
                        <motion.div
                            className="h-full bg-galatime-primary"
                            animate={{ width: `${progressPercent}%` }}
                            transition={{ duration: reduceMotion ? 0 : 0.2, ease: 'easeOut' }}
                        />
                    </div>
                </div>
            )}
        </motion.div>
    );
}

export default CommonLoadingScreen;
