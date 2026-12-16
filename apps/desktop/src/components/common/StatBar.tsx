import React from 'react';

interface StatBarProps {
    label: string;
    value: number;
    max: number;
    /** Hide the trailing number so the bar reads as a pure meter. */
    showValue?: boolean;
    /** Tighter row used inside cards and tooltips. */
    compact?: boolean;
}

const StatBar: React.FC<StatBarProps> = ({
    label,
    value,
    max,
    showValue = true,
    compact = false,
}) => {
    const percentage = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;

    let barColor = 'bg-galatime-accent';
    if (percentage < 25) {
        barColor = 'bg-galatime-error';
    } else if (percentage < 50) {
        barColor = 'bg-galatime-warning';
    } else if (percentage < 80) {
        barColor = 'bg-galatime-success';
    }

    return (
        <div className={compact ? 'flex items-center gap-2' : 'flex items-center gap-4'}>
            <span
                className={`${compact ? 'w-24 text-2xs' : 'w-36 text-xs'} shrink-0 truncate whitespace-nowrap text-galatime-inkMuted font-custom capitalize`}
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
