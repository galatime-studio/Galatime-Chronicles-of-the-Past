import { motion } from 'framer-motion';
import { usePrefersReducedMotion } from '@/hooks/usePrefersReducedMotion';

interface AnalogClockProps {
    /** Progress in the selected save, from 0 to 1. */
    progress?: number;
    /** Survival saves have no fixed progress, so their hands keep turning. */
    spinning?: boolean;
    /** Accessible name. */
    label: string;
}

const CENTRE = 50;
const HAND_WIDTH = 4;
const SHORT_HAND_LENGTH = 18;
const LONG_HAND_LENGTH = 30;
/** Survival hands turn at different rates; the long hand laps the short one twelve times. */
const SPIN_SHORT_DURATION = 24;
const SPIN_LONG_DURATION = SPIN_SHORT_DURATION / 12;

/** A classic 10:10 resting pose makes both hands visible while Survival spins. */
const SPIN_SHORT_ANGLE = -60;
const SPIN_LONG_ANGLE = 60;

function clamp01(value: number): number {
    if (!Number.isFinite(value)) return 0;
    return Math.min(1, Math.max(0, value));
}

/**
 * A pixel-art progress dial.
 *
 * The short hand completes one turn over the whole chronicle, while the long
 * hand turns twelve times as fast — the same relationship as the hour and
 * minute hands of a clock. Both hands are sharp rectangles of equal thickness
 * and different lengths.
 *
 * Survival saves have no fixed progression, so their hands — held in a 10:10
 * pose — turn at different rates, the long hand twelve times per short-hand lap.
 *
 * TODO: feed `progress` with the selected save's real progression.
 */
export function AnalogClock({ progress = 0, spinning = false, label }: AnalogClockProps) {
    const reducedMotion = usePrefersReducedMotion();
    const value = clamp01(progress);
    const rotate = spinning && !reducedMotion;

    const shortAngle = spinning ? SPIN_SHORT_ANGLE : value * 360;
    const longAngle = spinning ? SPIN_LONG_ANGLE : (value * 360 * 12) % 360;

    return (
        <div className="flex h-full w-full items-center justify-center">
            <svg
                viewBox="0 0 100 100"
                className="h-[240px] w-[240px] max-h-full max-w-full sm:h-[300px] sm:w-[300px] lg:h-[340px] lg:w-[340px]"
                aria-label={label}
                role="img"
                shapeRendering="crispEdges"
            >
                {/* Face */}
                <circle
                    cx="50"
                    cy="50"
                    r="46"
                    className="fill-galatime-dark stroke-galatime-line"
                    strokeWidth="3"
                />

                {/* Hour ticks — square blocks, heavier on the quarters. */}
                {Array.from({ length: 12 }).map((_, i) => {
                    const width = i % 3 === 0 ? 2 : 1;
                    return (
                        <rect
                            key={i}
                            x={CENTRE - width / 2}
                            y={i % 3 === 0 ? 6 : 8.5}
                            width={width}
                            height={i % 3 === 0 ? 6 : 3}
                            className="fill-white"
                            transform={`rotate(${i * 30} ${CENTRE} ${CENTRE})`}
                        />
                    );
                })}

                {/* Short hand */}
                <motion.g
                    style={{ transformBox: 'view-box', transformOrigin: '50px 50px' }}
                    initial={false}
                    animate={{ rotate: rotate ? [0, 360] : 0 }}
                    transition={rotate
                        ? { duration: SPIN_SHORT_DURATION, repeat: Infinity, ease: 'linear' }
                        : { duration: 0 }}
                >
                    <rect
                        x={CENTRE - HAND_WIDTH / 2}
                        y={CENTRE - SHORT_HAND_LENGTH}
                        width={HAND_WIDTH}
                        height={SHORT_HAND_LENGTH}
                        className="fill-white"
                        transform={`rotate(${shortAngle} ${CENTRE} ${CENTRE})`}
                    />
                </motion.g>

                {/* Long hand */}
                <motion.g
                    style={{ transformBox: 'view-box', transformOrigin: '50px 50px' }}
                    initial={false}
                    animate={{ rotate: rotate ? [0, 360] : 0 }}
                    transition={rotate
                        ? { duration: SPIN_LONG_DURATION, repeat: Infinity, ease: 'linear' }
                        : { duration: 0 }}
                >
                    <rect
                        x={CENTRE - HAND_WIDTH / 2}
                        y={CENTRE - LONG_HAND_LENGTH}
                        width={HAND_WIDTH}
                        height={LONG_HAND_LENGTH}
                        className="fill-white"
                        transform={`rotate(${longAngle} ${CENTRE} ${CENTRE})`}
                    />
                </motion.g>

                {/* Square centre cap, keeping the pixel-art silhouette. */}
                <rect x="47" y="47" width="6" height="6" className="fill-galatime-accent" />
            </svg>
        </div>
    );
}
