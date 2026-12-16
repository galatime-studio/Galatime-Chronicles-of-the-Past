import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { playSfx } from '../../controllers/audioController';
import { BUTTON_SFX_ID } from '../../constants/AudioConstants';
import { ChevronLeft, ChevronRight } from '../../assets/GalatimeIcon';
import CommonTooltip from './CommonTooltip';
import { focusNavAttributes, useFocusable } from '../../context/FocusNavigationContext';
import type { FocusNeighborMap } from '../../types/FocusNavigationType';

interface SelectorItem {
    id: string;
    title?: string;
    description?: string;
}

interface CommonSelectorProps {
    /** List of items to select from */
    items: SelectorItem[];
    /** The ID of the item to select by default */
    defaultId?: string;
    /** The title displayed above the selector */
    title: string;
    /** Callback function called when the selection changes */
    onChange: (item: SelectorItem) => void;
    /** Custom class for the main container */
    containerClassName?: string;
    /** Custom class for the title text */
    titleClassName?: string;
    /** Custom class for the options text container */
    optionsClassName?: string;
    /** Custom width class for the options text container (keeps chevrons from shifting) */
    optionsWidthClassName?: string;
    /** Custom class for the description text */
    descriptionClassName?: string;
    /** Orientation of the selector: 'horizontal' or 'vertical' */
    orientation?: 'horizontal' | 'vertical';
    /** Whether to show the description or not */
    showDescription?: boolean;
    /** i18n namespace used to resolve item `title`/`description` keys. Defaults to 'common'. */
    ns?: string;
    /** Arrow-key navigation id; omit on pages that do not opt into focus navigation. */
    focusId?: string;
    /** Explicit arrow neighbour overrides for the navigation provider. */
    focusNeighbors?: FocusNeighborMap;
}

const CommonSelector: React.FC<CommonSelectorProps> = ({
    items,
    defaultId,
    title,
    onChange,
    orientation = 'horizontal',
    containerClassName = '',
    titleClassName = '',
    optionsClassName = '',
    optionsWidthClassName = '',
    descriptionClassName = '',
    showDescription = false,
    ns = 'common',
    focusId,
    focusNeighbors,
}) => {
    const { t } = useTranslation('common');
    // Find the initial index based on defaultId or fallback to 0
    const initialIndex = items.findIndex((item) => item.id === defaultId);
    const [currentIndex, setCurrentIndex] = useState(initialIndex !== -1 ? initialIndex : 0);
    // Keyboard selection is a two-step gesture: confirm enters edit, arrows preview the
    // choice, confirm again saves it (Escape/blur drops the draft). Mouse chevrons keep
    // their immediate selection.
    const editingRef = useRef(false);
    const draftIndexRef = useRef(0);
    const [isEditing, setIsEditing] = useState(false);
    const [draftIndex, setDraftIndex] = useState(0);

    const displayIndex = isEditing ? draftIndex : currentIndex;
    const currentItem = items[displayIndex] ?? items[currentIndex];
    const currentLabel = currentItem?.title ? t(currentItem.title, { ns }) : currentItem?.id;
    const isHorizontal = orientation === 'horizontal';
    const descriptionText = showDescription && currentItem?.description ? t(currentItem.description, { ns }) : undefined;

    function clampIndex(raw: number): number {
        return Math.max(0, Math.min(Math.max(0, items.length - 1), raw));
    }

    function enterEditing() {
        editingRef.current = true;
        draftIndexRef.current = currentIndex;
        setDraftIndex(currentIndex);
        setIsEditing(true);
    }

    function adjustDraft(delta: -1 | 1) {
        if (!editingRef.current) return;
        const next = clampIndex(draftIndexRef.current + delta);
        if (next === draftIndexRef.current) return;
        draftIndexRef.current = next;
        setDraftIndex(next);
        playSfx('click');
    }

    function commitEditing() {
        if (!editingRef.current) return;
        const next = clampIndex(draftIndexRef.current);
        editingRef.current = false;
        setIsEditing(false);
        if (next !== currentIndex) {
            setCurrentIndex(next);
            onChange(items[next]);
        }
        playSfx('click');
    }

    function cancelEditing() {
        if (!editingRef.current) return;
        editingRef.current = false;
        setIsEditing(false);
    }

    const { focused } = useFocusable(focusId ? {
        id: focusId,
        onDirection: (direction) => {
            if (!editingRef.current) return false;
            if (direction === 'left' || direction === 'up') adjustDraft(-1);
            else adjustDraft(1);
            return true;
        },
        onConfirm: () => {
            if (!editingRef.current) enterEditing();
            else commitEditing();
            return true;
        },
        onCancel: () => {
            if (!editingRef.current) return false;
            cancelEditing();
            return true;
        },
    } : null);

    // Losing focus (pointer hover or moving to another item) drops an unconfirmed draft.
    useEffect(() => {
        if (focused || !editingRef.current) return;
        editingRef.current = false;
        setIsEditing(false);
    }, [focused]);

    const selectWithMouse = (nextIndex: number) => {
        editingRef.current = false;
        setIsEditing(false);
        setCurrentIndex(nextIndex);
        onChange(items[nextIndex]);
        playSfx('click');
    };

    const handlePrev = () => {
        if (currentIndex > 0) selectWithMouse(currentIndex - 1);
    };

    const handleNext = () => {
        if (currentIndex < items.length - 1) selectWithMouse(currentIndex + 1);
    };

    const isAtStart = currentIndex === 0;
    const isAtEnd = currentIndex === items.length - 1;

    return (
        <div
            className={`select-none ${isHorizontal
                    ? 'flex flex-row items-center justify-between w-full'
                    : 'flex flex-col items-center justify-center'
                } ${containerClassName}`}
        >
            {/* Title */}
            <h2
                className={`${isHorizontal ? 'text-base text-white' : 'text-xl text-galatime-inkMuted'
                    } ${titleClassName}`}
            >
                {title}
            </h2>

            {/* Options + Description wrapper */}
            <div
                className={`relative flex flex-col items-center justify-center ${isHorizontal ? '' : 'mt-1'}`}
            >
                {/* Description floats above the layout so it is never clipped by the tab panel */}
                <CommonTooltip
                    content={descriptionText}
                    disabled={!isHorizontal}
                    textClassName={descriptionClassName}
                >
                    {/* Chevron + Option + Chevron */}
                    <div
                        {...(focusId ? focusNavAttributes({ id: focusId, neighbors: focusNeighbors }) : {})}
                        role={focusId ? 'spinbutton' : undefined}
                        aria-label={focusId ? title : undefined}
                        aria-valuemin={focusId ? 0 : undefined}
                        aria-valuemax={focusId ? Math.max(0, items.length - 1) : undefined}
                        aria-valuenow={focusId ? displayIndex : undefined}
                        aria-valuetext={focusId ? currentLabel : undefined}
                        className={`flex items-center justify-center ${focusId ? 'focus:outline-none' : ''} ${focused ? 'outline outline-1 outline-galatime-accent' : ''}`}
                    >
                        {/* Left Chevron */}
                        <button
                            type="button"
                            tabIndex={-1}
                            onClick={handlePrev}
                            onMouseEnter={() => playSfx(BUTTON_SFX_ID)}
                            disabled={isAtStart}
                            className={`mr-2 transition-colors duration-200 ${isAtStart
                                    ? 'text-galatime-line cursor-not-allowed'
                                    : 'text-galatime-inkMuted cursor-pointer hover:text-white'
                                }`}
                            aria-label={t('selector.previous')}
                        >
                            <ChevronLeft />
                        </button>

                        {/* Selected Option Title */}
                        <div className={`text-base text-center ${isEditing ? 'text-galatime-accent' : 'text-white'} ${optionsWidthClassName} ${optionsClassName}`}>
                            {currentLabel}
                        </div>

                        {/* Right Chevron */}
                        <button
                            type="button"
                            tabIndex={-1}
                            onClick={handleNext}
                            onMouseEnter={() => playSfx(BUTTON_SFX_ID)}
                            disabled={isAtEnd}
                            className={`ml-2 transition-colors duration-200 ${isAtEnd
                                    ? 'text-galatime-line cursor-not-allowed'
                                    : 'text-galatime-inkMuted cursor-pointer hover:text-white'
                                }`}
                            aria-label={t('selector.next')}
                        >
                            <ChevronRight />
                        </button>
                    </div>
                </CommonTooltip>

                {/* Description Section — vertical layouts keep the text inline */}
                {!isHorizontal && descriptionText && (
                    <div className={`mt-1 text-2xs text-center max-w-md text-galatime-accent ${descriptionClassName}`}>
                        {descriptionText}
                    </div>
                )}
            </div>
        </div>
    );
};

export default CommonSelector;
