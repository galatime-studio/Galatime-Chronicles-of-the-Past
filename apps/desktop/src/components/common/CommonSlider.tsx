import React, { useState, useRef, useCallback, useEffect } from 'react';
import { focusNavAttributes, useFocusable } from '../../context/FocusNavigationContext';
import type { FocusNeighborMap } from '../../types/FocusNavigationType';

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
    /** Arrow-key navigation id; omit on pages that do not opt into focus navigation. */
    focusId?: string;
    /** Explicit arrow neighbour overrides for the navigation provider. */
    focusNeighbors?: FocusNeighborMap;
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
    focusId,
    focusNeighbors,
}) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const [isDragging, setIsDragging] = useState(false);
    const [dragValue, setDragValue] = useState<number | null>(null);
    // Keyboard editing is a two-step gesture: confirm enters edit, arrows preview the new
    // value, confirm again commits it (and Escape/blur drops the draft). Pointer dragging
    // keeps its live on-change + release commit behaviour.
    const editingRef = useRef(false);
    const keyboardValueRef = useRef<number | null>(null);
    const [isKeyboardEditing, setIsKeyboardEditing] = useState(false);
    const [keyboardValue, setKeyboardValue] = useState<number | null>(null);

    function clampValue(raw: number): number {
        return Math.max(min, Math.min(max, raw));
    }

    function enterKeyboardEditing() {
        editingRef.current = true;
        keyboardValueRef.current = value;
        setKeyboardValue(value);
        setIsKeyboardEditing(true);
    }

    function commitKeyboardEditing() {
        const next = keyboardValueRef.current ?? value;
        editingRef.current = false;
        keyboardValueRef.current = null;
        setKeyboardValue(null);
        setIsKeyboardEditing(false);
        onChange(next);
        onValueCommitted?.(next);
    }

    function cancelKeyboardEditing() {
        if (!editingRef.current) return;
        editingRef.current = false;
        keyboardValueRef.current = null;
        setKeyboardValue(null);
        setIsKeyboardEditing(false);
    }

    function adjustKeyboardValue(direction: -1 | 1) {
        if (!editingRef.current) return;
        const base = keyboardValueRef.current ?? value;
        const next = clampValue(base + direction * step);
        if (next === base) return;
        keyboardValueRef.current = next;
        setKeyboardValue(next);
    }

    const { focused } = useFocusable(focusId ? {
        id: focusId,
        onDirection: (direction) => {
            if (!editingRef.current) return false;
            if (direction === 'left' || direction === 'down') adjustKeyboardValue(-1);
            else adjustKeyboardValue(1);
            return true;
        },
        onConfirm: () => {
            if (!editingRef.current) enterKeyboardEditing();
            else commitKeyboardEditing();
            return true;
        },
        onCancel: () => {
            if (!editingRef.current) return false;
            cancelKeyboardEditing();
            return true;
        },
    } : null);

    // Losing focus (pointer hover or moving to another item) drops an unconfirmed draft.
    useEffect(() => {
        if (focused || !editingRef.current) return;
        editingRef.current = false;
        keyboardValueRef.current = null;
        setKeyboardValue(null);
        setIsKeyboardEditing(false);
    }, [focused]);

    const handleMove = useCallback((clientX: number) => {
        if (!containerRef.current) return;

        const rect = containerRef.current.getBoundingClientRect();
        const offsetX = Math.max(0, Math.min(clientX - rect.left, rect.width));
        const percentage = offsetX / rect.width;
        let rawValue = min + percentage * (max - min);

        if (snapToGrid) {
            // Mantém os pontos de snap em 0%, 10%, …, 100%.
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
        cancelKeyboardEditing();
        e.currentTarget.setPointerCapture(e.pointerId);
        setIsDragging(true);
        setDragValue(null);
        handleMove(e.clientX);
    };

    const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
        // Once a slider is registered with the navigation provider, arrows are handled
        // there (navigate when focused, edit after confirm). The local fallback stays for
        // unregistered usages on pages without focus navigation.
        if (focusId) return;

        const increment = e.shiftKey ? step * 5 : step;
        const direction = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0;
        if (direction === 0) return;

        e.preventDefault();
        onChange(Math.max(min, Math.min(max, value + direction * increment)));
    };

    const displayValue = dragValue !== null ? dragValue : isKeyboardEditing && keyboardValue !== null ? keyboardValue : value;
    const percentage = Math.max(0, Math.min(100, ((displayValue - min) / (max - min)) * 100));

    return (
        <div className={`common-slider ${className}`}>
            <span className={`common-slider-title ${titleClassName}`}>
                {title}
            </span>

            {/* Value readout prints before the track (mockup order: text first, then the bar). */}
            {formatValue ? (
                <span className={`common-slider-value ${isKeyboardEditing ? 'text-galatime-accent' : ''}`}>
                    {formatValue(displayValue)}
                </span>
            ) : null}

            <div className="flex-1" />

            <div
                ref={containerRef}
                {...(focusId ? focusNavAttributes({ id: focusId, neighbors: focusNeighbors }) : { tabIndex: 0 })}
                className={`common-slider-track group relative shrink-0 ${DEFAULT_TRACK_CLASS} ${sliderContainerClassName} ${isKeyboardEditing ? 'ring-2 ring-galatime-accent' : ''}`}
                role="slider"
                aria-label={title}
                aria-valuemin={min}
                aria-valuemax={max}
                aria-valuenow={displayValue}
                aria-valuetext={formatValue ? formatValue(displayValue) : undefined}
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
