import { useTranslation } from 'react-i18next';

interface SurvivalHealthMeterProps {
    value: number;
    max: number;
    /** Projected future health, drawn in light green behind the current fill. */
    previewValue?: number;
    compact?: boolean;
    showLabel?: boolean;
    className?: string;
}

/**
 * A health meter with no visible numbers. The value stays in the ARIA payload
 * for assistive technology, but the player only reads the bar and its fill.
 */
export function SurvivalHealthMeter({
    value,
    max,
    previewValue,
    compact = false,
    showLabel = true,
    className = '',
}: SurvivalHealthMeterProps) {
    const { t } = useTranslation(['survival']);
    const percentage = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
    const previewPercentage = typeof previewValue === 'number' && Number.isFinite(previewValue)
        ? max > 0
            ? Math.max(percentage, Math.min(100, (previewValue / max) * 100))
            : 0
        : percentage;

    return (
        <div className={className || (compact ? 'w-28 sm:w-52' : 'w-full max-w-md')}>
            {showLabel && (
                <p className="mb-1 text-xs uppercase tracking-[0.2em] text-galatime-inkFaint">
                    {t('survival.hp')}
                </p>
            )}
            <div
                className="relative h-2.5 border-game border-galatime-line bg-galatime-background p-0.5"
                role="progressbar"
                aria-label={t('survival.hp')}
                aria-valuemin={0}
                aria-valuemax={max}
                aria-valuenow={value}
            >
                <div className="relative h-full">
                    {previewPercentage > percentage && (
                        <div
                            aria-hidden="true"
                            className="absolute inset-y-0 left-0 bg-galatime-stats-gain-health transition-[width] duration-300"
                            style={{ width: `${previewPercentage}%` }}
                        />
                    )}
                    <div
                        className="absolute inset-y-0 left-0 bg-galatime-stats-health transition-[width] duration-300"
                        style={{ width: `${percentage}%` }}
                    >
                        <span className="absolute left-full top-1/2 h-2.5 w-1 -translate-y-1/2 bg-galatime-ink" />
                    </div>
                </div>
            </div>
        </div>
    );
}
