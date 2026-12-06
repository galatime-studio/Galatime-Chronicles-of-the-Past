import React, { useState, useRef, useCallback } from 'react';

interface CommonSliderProps {
    title: string;
    min: number;
    max: number;
    value: number;
    onChange: (value: number) => void;
    /** Called when the user releases the slider with the final value. */
    onValueCommitted?: (value: number) => void;
    /** Number of segments the track is divided into; also the count of internal grid ticks. */
    numBars?: number;
    /** Snap the dragged value to the `numBars` grid points (0%, 10%, …, 100%). */
    snapToGrid?: boolean;
    /** Extra classes for the whole row. */
    className?: string;
    /** Extra classes for the track area (e.g. width overrides). */
    sliderContainerClassName?: string;
    /** Step used for keyboard and non-snapped values. */
    step?: number;
    /** Extra classes for the title label. */
    titleClassName?: string;
    /** Optional formatter for the current value; when provided, the value is shown next to the slider. */
    formatValue?: (value: number) => string;
}

/** Track length matching the mockup (300×20); call sites can override through `sliderContainerClassName`. */
const DEFAULT_TRACK_CLASS = 'h-[20px] w-[300px] max-w-full';

const CommonSlider: React.FC<CommonSliderProps> = ({
    title,
    min,
    max,
    value,
    onChange,
    onValueCommitted,
    numBars = 10,
    snapToGrid = true,
    className = '',
    sliderContainerClassName = '',
    step = 1,
    titleClassName = '',
    formatValue,
}) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const [isDragging, setIsDragging] = useState(false);
    const [dragValue, setDragValue] = useState<number | null>(null);

    const handleMove = useCallback((clientX: number) => {
        if (!containerRef.current) return;

        const rect = containerRef.current.getBoundingClientRect();
        const offsetX = Math.max(0, Math.min(clientX - rect.left, rect.width));
        const percentage = offsetX / rect.width;
        let rawValue = min + percentage * (max - min);

        if (snapToGrid) {
            // Mantém os pontos de snap em 0%, 10%, ..., 100%.
            const gridStep = (max - min) / numBars;
            const closestStep = Math.round((rawValue - min) / gridStep);
            rawValue = min + closestStep * gridStep;
        } else {
            rawValue = Math.round(rawValue / step) * step;
        }

        const newValue = Math.max(min, Math.min(max, rawValue));
        setDragValue(newValue);
        onChange(newValue);
    }, [min, max, snapToGrid, numBars, step, onChange]);

    const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        setIsDragging(true);
        setDragValue(null);
        handleMove(e.clientX);
    };

    const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
        const increment = e.shiftKey ? step * 5 : step;
        const direction = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0;
        if (direction === 0) return;

        e.preventDefault();
        onChange(Math.max(min, Math.min(max, value + direction * increment)));
    };

    const displayValue = dragValue !== null ? dragValue : value;
    const percentage = Math.max(0, Math.min(100, ((displayValue - min) / (max - min)) * 100));

    return (
        <div className={`common-slider ${className}`}>
            <span className={`common-slider-title ${titleClassName}`}>
                {title}
            </span>

            {/* Value readout prints before the track (mockup order: text first, then the bar). */}
            {formatValue ? (
                <span className="common-slider-value">
                    {formatValue(displayValue)}
                </span>
            ) : null}

            <div className="flex-1" />

            <div
                ref={containerRef}
                className={`common-slider-track group relative shrink-0 ${DEFAULT_TRACK_CLASS} ${sliderContainerClassName}`}
                role="slider"
                tabIndex={0}
                aria-label={title}
                aria-valuemin={min}
                aria-valuemax={max}
                aria-valuenow={displayValue}
                onPointerDown={onPointerDown}
                onPointerMove={(e) => { if (isDragging) handleMove(e.clientX); }}
                onPointerUp={() => {
                    const finalValue = dragValue !== null ? dragValue : value;
                    setIsDragging(false);
                    setDragValue(null);
                    onValueCommitted?.(finalValue);
                }}
                onPointerCancel={() => { setIsDragging(false); setDragValue(null); }}
                onKeyDown={onKeyDown}
            >
                {/* Inset track line the fill and ticks live in */}
                <div className="pointer-events-none absolute inset-x-0 top-[7px] h-[6px] bg-galatime-track outline outline-1 -outline-offset-1 outline-galatime-line">
                    {/* Filled portion — health green, exactly as long as the value */}
                    <div
                        className="absolute inset-y-0 left-0 bg-galatime-stats-health transition-[width] duration-75"
                        style={{ width: `${percentage}%` }}
                    />

                    {/* Internal grid ticks at every snap point */}
                    {Array.from({ length: numBars - 1 }, (_, i) => (
                        <span
                            key={i}
                            className="absolute top-[1px] h-[4px] w-[1px] bg-black/40"
                            style={{ left: `${((i + 1) / numBars) * 100}%` }}
                        />
                    ))}
                </div>

                {/* Handle — a lavender tab straddling the fill's end */}
                <span
                    aria-hidden="true"
                    className="pointer-events-none absolute top-0 h-[20px] w-[12px] bg-galatime-accent outline outline-1 -outline-offset-1 outline-black/50"
                    style={{ left: `calc(${percentage}% - 6px)` }}
                >
                    <span className="absolute left-[5px] top-[8px] h-[4px] w-[2px] bg-black/50" />
                </span>
            </div>
        </div>
    );
};

export default CommonSlider;
