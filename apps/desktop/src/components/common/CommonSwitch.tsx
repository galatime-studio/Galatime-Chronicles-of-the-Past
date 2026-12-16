import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { playSfx } from '../../controllers/audioController';
import { focusNavAttributes } from '../../context/FocusNavigationContext';
import type { FocusNeighborMap } from '../../types/FocusNavigationType';

interface CommonSwitchProps {
    /** Initial state of the switch (uncontrolled — remount with a `key` to re-sync). */
    defaultChecked?: boolean;
    /** Callback function called when the state changes */
    onChange: (checked: boolean) => void;
    /** Whether to print the ON / OFF word before the pill. Defaults to true. */
    showState?: boolean;
    /** Whether the switch is disabled */
    disabled?: boolean;
    /** Screen-reader label; the visible title lives in the row around the switch. */
    label?: string;
    /** Extra classes on the outer wrapper. */
    containerClassName?: string;
    /** Extra classes on the pill button itself. */
    switchClassName?: string;
    /** Arrow-key navigation id; omit on pages that do not opt into focus navigation. */
    focusId?: string;
    /** Explicit arrow neighbour overrides for the navigation provider. */
    focusNeighbors?: FocusNeighborMap;
}

/**
 * The pixel pill toggle from the settings mockup, generalised.
 *
 * It is a pure control: the row's title/description belong to the caller (see `SettingsRow`),
 * while the switch itself is just the optional state word + the pill. The pill follows the
 * framed surface language — lavender filled with a dark knob and etched notches when on, a
 * sunken panel with a 1px hairline outline when off, and a dimmed variant when disabled.
 */
const CommonSwitch: React.FC<CommonSwitchProps> = ({
    defaultChecked = false,
    onChange,
    showState = true,
    disabled = false,
    label,
    containerClassName = '',
    switchClassName = '',
    focusId,
    focusNeighbors,
}) => {
    const { t } = useTranslation('common');
    const [isChecked, setIsChecked] = useState(defaultChecked);

    const handlePointerDown = () => {
        if (disabled) {
            playSfx('denied');
        } else {
            playSfx('click');
        }
    };

    const handleToggle = () => {
        if (disabled) return;
        const newState = !isChecked;
        setIsChecked(newState);
        onChange(newState);
    };

    const handleMouseEnter = () => {
        if (!disabled) playSfx('hover');
    };

    const stateWord = isChecked ? t('switch.on') : t('switch.off');

    return (
        <div className={`select-none inline-flex items-center gap-3 ${containerClassName}`}>
            {/* State word */}
            {showState && (
                <span
                    aria-hidden="true"
                    className={`font-custom text-2xs uppercase tracking-[0.12em] ${disabled
                        ? 'text-galatime-inkFaint'
                        : isChecked
                            ? 'text-galatime-accent'
                            : 'text-galatime-inkMuted'
                        }`}
                >
                    {stateWord}
                </span>
            )}

            {/* Pill */}
            <button
                type="button"
                role="switch"
                aria-checked={isChecked}
                aria-label={label ? `${t('switch.toggle')} ${label}` : undefined}
                onClick={handleToggle}
                onPointerDown={handlePointerDown}
                onMouseEnter={handleMouseEnter}
                disabled={disabled}
                {...(focusId ? focusNavAttributes({ id: focusId, neighbors: focusNeighbors, disabled }) : {})}
                className={`relative h-[22px] w-[46px] shrink-0 cursor-pointer transition-colors duration-150 focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-galatime-accent ${disabled
                    ? 'cursor-not-allowed bg-galatime-panel outline outline-1 -outline-offset-1 outline-galatime-line/25'
                    : isChecked
                        ? 'bg-galatime-accent'
                        : 'bg-galatime-panel outline outline-1 -outline-offset-1 outline-galatime-line'
                    } ${switchClassName}`}
            >
                {/* Etched track notches — only visible on the filled (on) state */}
                {isChecked && !disabled && (
                    <span aria-hidden="true" className="pointer-events-none absolute left-[6px] top-[9px] h-[4px] w-[2px] bg-black/20" />
                )}

                {/* Knob — 16×14, 3px inset from each end, glides between them */}
                <span
                    aria-hidden="true"
                    className={`pointer-events-none absolute top-[4px] h-[14px] w-[16px] transition-all duration-150 ${isChecked ? 'left-[27px]' : 'left-[3px]'} ${disabled
                        ? 'bg-galatime-line'
                        : isChecked
                            ? 'bg-galatime-panel'
                            : 'bg-galatime-panelLabel'
                        }`}
                >
                    {/* Center notch on the knob while on (mirrors the mockup's etched pair) */}
                    {isChecked && !disabled && (
                        <span className="absolute left-[7px] top-[5px] h-[4px] w-[2px] bg-black/20" />
                    )}
                </span>
            </button>
        </div>
    );
};

export default CommonSwitch;
