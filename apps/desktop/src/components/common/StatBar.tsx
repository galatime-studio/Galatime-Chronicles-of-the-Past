import React from 'react';

interface StatBarProps {
    label: string;
    value: number;
    max: number;
    /** Hide the trailing number so the bar reads as a pure meter. */
    showValue?: boolean;
    /** Tighter row used inside cards and tooltips. */
    compact?: boolean;
    /** Reserved slot before the label for a caller-supplied stat glyph. */
    icon?: React.ReactNode;
    /** Overrides the default compact/regular label width and size. */
    labelClassName?: string;
    /** Overrides the threshold-based fill colour. */
    barClassName?: string;
}

/** Quality-based meter colour shared by stat bars and custom stat ledgers. */
export function statQualityColor(percentage: number): string {
    if (percentage < 25) return 'bg-galatime-error';
    if (percentage < 50) return 'bg-galatime-warning';
    if (percentage < 80) return 'bg-galatime-success';
    return 'bg-galatime-accent';
}

/** Lighter partner of each quality tier, for upgraded portions of a meter. */
export function statQualityLightColor(percentage: number): string {
    if (percentage < 25) return 'bg-galatime-errorHover';
    if (percentage < 50) return 'bg-galatime-warningHover';
    if (percentage < 80) return 'bg-galatime-successHover';
    return 'bg-galatime-stats-manaFrom';
}

const StatBar: React.FC<StatBarProps> = ({
    label,
    value,
    max,
    showValue = true,
    compact = false,
    icon,
    labelClassName,
    barClassName,
}) => {
    const percentage = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;

    const barColor = barClassName ?? statQualityColor(percentage);

    return (
        <div className={compact ? 'flex items-center gap-2' : 'flex items-center gap-4'}>
            {icon}
            <span
                className={`${labelClassName ?? (compact ? 'w-24 text-2xs' : 'w-36 text-xs')} shrink-0 truncate whitespace-nowrap text-galatime-inkMuted font-custom capitalize`}
            >
                {label.replace(/_/g, ' ')}
            </span>
            <div className={`flex-1 overflow-hidden bg-galatime-panelInset ${compact ? 'h-1.5' : 'h-2'}`}>
                <div
                    className={`h-full transition-all duration-300 ${barColor}`}
                    style={{ width: `${percentage}%` }}
                />
            </div>
            {showValue && (
                <span className="w-10 text-right text-xs font-custom text-white">
                    {value}
                </span>
            )}
        </div>
    );
};

export default StatBar;
