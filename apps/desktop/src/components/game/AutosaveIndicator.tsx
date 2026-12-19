import { AnimatePresence, motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { usePrefersReducedMotion } from '@/hooks/usePrefersReducedMotion';

interface AutosaveIndicatorProps {
    /** Whether a save is still in flight. */
    saving: boolean;
}

/**
 * Quiet "Saving..." caption pinned to the bottom-right corner while the run's
 * autosave is writing.
 *
 * Non-interactive on purpose: it never steals focus or a click, and it drops the
 * pulse when the player asked for reduced motion.
 */
export function AutosaveIndicator({ saving }: AutosaveIndicatorProps) {
    const { t } = useTranslation('common');
    const reduceMotion = usePrefersReducedMotion();

    return (
        <AnimatePresence>
            {saving && (
                <motion.div
                    key="autosave"
                    role="status"
                    aria-live="polite"
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 4 }}
                    transition={{ duration: reduceMotion ? 0 : 0.16, ease: 'easeOut' }}
                    className="pointer-events-none fixed bottom-2 right-3 z-50 flex items-center gap-1.5 text-2xs uppercase tracking-[0.18em] text-galatime-inkFaint"
                >
                    <span
                        aria-hidden="true"
                        className={`size-1.5 bg-galatime-accent ${reduceMotion ? '' : 'animate-pulse'}`}
                    />
                    {t('autosave.saving')}
                </motion.div>
            )}
        </AnimatePresence>
    );
}

export default AutosaveIndicator;
