import { useEffect } from 'react';
import { motion, type Variants } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import CommonButton from '@/components/common/CommonButton';
import CommonImage from '@/components/common/CommonImage';
import { usePrefersReducedMotion } from '@/hooks/usePrefersReducedMotion';
import { UnknownIcon } from '@/assets/GalatimeIcon';
import {
    RARITY_BORDER,
    RARITY_CLASS,
    RARITY_SURFACE,
    type SurvivalRevealDisplay,
} from './survivalPresentation';

interface SurvivalPackRevealProps {
    display: SurvivalRevealDisplay;
    onContinue: () => void;
}

/**
 * The full-screen pack opening.
 *
 * The draw has already been resolved and persisted by the screen above this
 * overlay; the reveal is pure presentation, so closing it can never lose or
 * duplicate a recruit.
 */
export function SurvivalPackReveal({ display, onContinue }: SurvivalPackRevealProps) {
    const { t } = useTranslation(['survival']);
    const reduceMotion = usePrefersReducedMotion();
    const kicker = display.kind === 'item'
        ? t('survival.reveal.kickerItem')
        : t('survival.reveal.kicker');

    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') onContinue();
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [onContinue]);

    const overlay: Variants = {
        hidden: { opacity: 0 },
        visible: { opacity: 1, transition: { duration: reduceMotion ? 0 : 0.22 } },
    };
    const card: Variants = {
        hidden: reduceMotion ? { opacity: 1 } : { opacity: 0, scale: 0.92, y: 20 },
        visible: {
            opacity: 1,
            scale: 1,
            y: 0,
            transition: { duration: reduceMotion ? 0 : 0.42, ease: 'easeOut' },
        },
    };
    const art: Variants = {
        hidden: reduceMotion ? { opacity: 1 } : { opacity: 0, scale: 0.82 },
        visible: {
            opacity: 1,
            scale: 1,
            transition: {
                duration: reduceMotion ? 0 : 0.5,
                delay: reduceMotion ? 0 : 0.16,
                ease: 'easeOut',
            },
        },
    };

    return (
        <motion.div
            className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-galatime-background/95 px-4 py-8 text-white backdrop-blur-sm"
            variants={overlay}
            initial="hidden"
            animate="visible"
            role="dialog"
            aria-modal="true"
            aria-label={kicker}
        >
            <motion.div
                variants={card}
                initial="hidden"
                animate="visible"
                className={`flex w-full max-w-xl flex-col items-center border-game ${RARITY_BORDER[display.rarity]} bg-galatime-dark p-5 text-center sm:p-8`}
            >
                <motion.div variants={art} className="flex flex-col items-center">
                    <p className="text-xs uppercase tracking-[0.34em] text-galatime-inkFaint">
                        {kicker}
                    </p>

                    <div className={`mt-4 flex w-full max-w-sm items-center justify-center border-game ${RARITY_BORDER[display.rarity]} ${RARITY_SURFACE[display.rarity]} p-4`}>
                        {display.imageUrl ? (
                            <CommonImage
                                src={display.imageUrl}
                                alt={display.name}
                                className="h-48 w-48 sm:h-56 sm:w-56"
                                style={{ imageRendering: 'pixelated' }}
                            />
                        ) : (
                            <div className="flex h-48 w-48 items-center justify-center text-4xl text-galatime-line sm:h-56 sm:w-56">
                                <UnknownIcon className="h-24 w-24 text-galatime-line" />
                            </div>
                        )}
                    </div>

                    <p className={`mt-5 text-xs uppercase tracking-[0.24em] ${RARITY_CLASS[display.rarity]}`}>
                        {t(`survival.rarity.${display.rarity}`)}
                        {' · '}
                        {display.kind === 'item'
                            ? t('survival.reveal.typeItem')
                            : t(`survival.team.type.${display.entityType}`)}
                    </p>
                    <h2 className="mt-1 text-xl uppercase tracking-[0.08em] text-white sm:text-2xl">
                        {display.name}
                        {(display.quantity ?? 1) > 1 ? ` ×${display.quantity}` : ''}
                    </h2>
                    <p className="mt-3 max-w-md text-xs leading-relaxed text-galatime-inkMuted">
                        {display.description}
                    </p>
                </motion.div>

                <CommonButton
                    variant="primary"
                    particles
                    className="mt-6 min-w-44 justify-center"
                    autoFocus
                    onPress={onContinue}
                >
                    {t('survival.reveal.continue')}
                </CommonButton>
            </motion.div>
        </motion.div>
    );
}
