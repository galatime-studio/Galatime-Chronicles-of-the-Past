import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { autoUpdate, flip, offset, shift, size, useFloating } from '@floating-ui/react';
import { useTranslation } from 'react-i18next';
import { playSfx } from '../../controllers/audioController';
import { BUTTON_SFX_ID } from '../../constants/AudioConstants';
import { ChevronDown } from '../../assets/GalatimeIcon';
import { focusNavAttributes, useFocusable } from '../../context/FocusNavigationContext';
import { getViewportRect, useLayoutReference } from '../../hooks/useCursorTooltip';
import type { FocusNeighborMap } from '../../types/FocusNavigationType';

interface DropdownItem {
    id: string;
    /** i18n key (resolved through `ns`) or literal label of the option. */
    title?: string;
    /** Optional number printed on the right edge of the option row. */
    count?: number;
    /** Disabled options print faint and refuse selection. */
    disabled?: boolean;
}

interface CommonDropdownProps {
    /** List of options to pick from. */
    items: DropdownItem[];
    /** The id selected at mount (uncontrolled — remount with a `key` to re-sync). */
    defaultId?: string;
    /** Callback fired when an enabled option is picked. */
    onChange: (item: DropdownItem) => void;
    /** Screen-reader label for the trigger; the visible row title belongs to the caller. */
    label?: string;
    /** i18n namespace used to resolve item `title` keys. Defaults to 'common'. */
    ns?: string;
    /** Extra classes on the outer wrapper (width lives here — e.g. `w-56`). */
    containerClassName?: string;
    /** Extra classes on the trigger button. */
    buttonClassName?: string;
    /** Extra classes on the options panel. */
    optionsClassName?: string;
    /** Arrow-key navigation id; omit on pages that do not opt into focus navigation. */
    focusId?: string;
    /** Explicit arrow neighbour overrides for the navigation provider. */
    focusNeighbors?: FocusNeighborMap;
}

/** Gap between the trigger and the floating options panel. */
const PANEL_OFFSET = 8;

/**
 * The pixel dropdown from the inventory-filter mockup, generalised: a full-width trigger
 * carrying the selected label, the number of options and a chevron, opening a stacked list
 * where every option is a square-bullet row that wears the lavender fill when selected and
 * prints faint when disabled. The list is portaled to the body and pinned with floating-ui,
 * so it floats OVER any clipped/scrolling container instead of being cut by it (and flips
 * above the trigger when there is no room below). Pure control — the row's title/description
 * belong to the caller (see `SettingsRow`), and the wrapper owns the width through
 * `containerClassName`.
 */
const CommonDropdown: React.FC<CommonDropdownProps> = ({
    items,
    defaultId,
    onChange,
    label,
    ns = 'common',
    containerClassName = '',
    buttonClassName = '',
    optionsClassName = '',
    focusId,
    focusNeighbors,
}) => {
    const { t } = useTranslation(ns);
    const rootRef = useRef<HTMLDivElement>(null);
    const panelRef = useRef<HTMLDivElement | null>(null);
    const [currentId, setCurrentId] = useState(() => {
        const index = items.findIndex((item) => item.id === defaultId);
        return index !== -1 ? defaultId : items[0]?.id;
    });
    const [isOpen, setIsOpen] = useState(false);
    const [highlightIndex, setHighlightIndex] = useState(0);
    const highlightIndexRef = useRef(0);
    // The trigger is measured in layout pixels (the portal is sized in layout px too) and the
    // viewport boundary shares that space, so the list stays pinned at any render scale zoom.
    const viewportRect = getViewportRect();
    const { reference: anchorReference, setAnchorElement } = useLayoutReference();

    const { refs, floatingStyles, update } = useFloating({
        open: isOpen,
        placement: 'bottom-start',
        strategy: 'fixed',
        middleware: [
            offset(PANEL_OFFSET),
            flip({ rootBoundary: viewportRect }),
            shift({ padding: 8, rootBoundary: viewportRect }),
            // The list wears the trigger's width, so the options never read as a
            // separate, narrower surface than the button that opened them.
            size({
                apply({ rects, elements }) {
                    elements.floating.style.width = `${rects.reference.width}px`;
                },
            }),
        ],
        whileElementsMounted: autoUpdate,
    });

    const currentItem = useMemo(
        () => items.find((item) => item.id === currentId) ?? items[0],
        [items, currentId],
    );
    const resolveTitle = (item?: DropdownItem) => (item?.title ? t(item.title) : item?.id ?? '');

    // Close on an outside press or Escape while open; the portaled panel counts as inside.
    useEffect(() => {
        if (!isOpen) return;

        const handlePointerDown = (event: PointerEvent) => {
            const target = event.target as Node;
            if (!rootRef.current?.contains(target) && !panelRef.current?.contains(target)) setIsOpen(false);
        };
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.stopPropagation();
                setIsOpen(false);
            }
        };

        document.addEventListener('pointerdown', handlePointerDown);
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('pointerdown', handlePointerDown);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [isOpen]);

    const handleSelect = (item: DropdownItem) => {
        if (item.disabled) {
            playSfx('denied');
            return;
        }
        playSfx('click');
        setCurrentId(item.id);
        setIsOpen(false);
        onChange(item);
    };

    const setHighlight = (index: number) => {
        highlightIndexRef.current = index;
        setHighlightIndex(index);
    };

    const findEnabledIndex = (from: number, delta: 1 | -1): number => {
        if (items.length === 0) return -1;
        let index = from;
        for (let step = 0; step < items.length; step += 1) {
            index = (index + delta + items.length) % items.length;
            if (!items[index]?.disabled) return index;
        }
        return -1;
    };

    const openList = () => {
        const selectedIndex = items.findIndex((item) => item.id === currentId);
        const startIndex = selectedIndex !== -1 && !items[selectedIndex]?.disabled
            ? selectedIndex
            : items.findIndex((item) => !item.disabled);
        setHighlight(startIndex >= 0 ? startIndex : 0);
        setIsOpen(true);
        update();
    };

    const moveHighlight = (delta: 1 | -1) => {
        const next = findEnabledIndex(highlightIndexRef.current, delta);
        if (next === -1) return;
        setHighlight(next);
        playSfx(BUTTON_SFX_ID);
    };

    const confirmHighlight = () => {
        const item = items[highlightIndexRef.current];
        if (!item) return;
        handleSelect(item);
    };

    // The open list owns all four arrows and confirm; closed, the trigger falls through
    // to native button activation so confirm opens the list.
    useFocusable(focusId ? {
        id: focusId,
        onDirection: (direction) => {
            if (!isOpen) return false;
            if (direction === 'up' || direction === 'left') moveHighlight(-1);
            else moveHighlight(1);
            return true;
        },
        onConfirm: () => {
            if (!isOpen) return false;
            confirmHighlight();
            return true;
        },
        onCancel: () => {
            if (!isOpen) return false;
            setIsOpen(false);
            return true;
        },
    } : null);

    return (
        <div ref={rootRef} className={`relative select-none ${containerClassName}`}>
            {/* Trigger — the selected label, the number of options and the chevron */}
            <button
                type="button"
                ref={(node) => {
                    setAnchorElement(node);
                    refs.setReference(anchorReference);
                }}
                aria-haspopup="listbox"
                aria-expanded={isOpen}
                aria-label={label}
                {...(focusId ? focusNavAttributes({ id: focusId, neighbors: focusNeighbors, pointerKeep: isOpen }) : {})}
                onClick={() => {
                    playSfx('click');
                    if (isOpen) setIsOpen(false);
                    else openList();
                }}
                onMouseEnter={() => playSfx(BUTTON_SFX_ID)}
                className={`common-dropdown-trigger flex w-full cursor-pointer items-center justify-between gap-3 border-game border-galatime-line bg-galatime-dark px-4 py-3 text-left transition-colors duration-150 hover:bg-galatime-darkHover focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-galatime-accent ${buttonClassName}`}
            >
                <span className="truncate font-custom text-xs tracking-[0.2em] text-white">
                    {resolveTitle(currentItem)}
                </span>

                <span className="flex shrink-0 items-center gap-3">
                    <span className="font-custom text-2xs tabular-nums text-galatime-inkFaint">
                        {items.length}
                    </span>
                    <ChevronDown className={`text-galatime-inkMuted transition-transform duration-150 ${isOpen ? 'rotate-180' : ''}`} />
                </span>
            </button>

            {/* Options — stacked bullet rows floating over the container */}
            {isOpen &&
                createPortal(
                    <div
                        ref={(node) => {
                            panelRef.current = node;
                            refs.setFloating(node);
                        }}
                        role="listbox"
                        aria-label={label}
                        style={floatingStyles}
                        className={`z-40 border-game border-galatime-line bg-galatime-panel ${optionsClassName}`}
                    >
                        {items.map((item, index) => {
                            const isSelected = item.id === currentId;
                            const isHighlighted = index === highlightIndex;
                            return (
                                <button
                                    key={item.id}
                                    type="button"
                                    role="option"
                                    tabIndex={-1}
                                    aria-selected={isSelected}
                                    aria-disabled={item.disabled || undefined}
                                    onClick={() => handleSelect(item)}
                                    onMouseEnter={() => {
                                        if (item.disabled) return;
                                        setHighlight(index);
                                        playSfx(BUTTON_SFX_ID);
                                    }}
                                    className={`common-dropdown-option flex w-full items-center gap-3 border-b-game border-galatime-line px-4 py-3 text-left last:border-b-0 transition-colors duration-150 focus:outline-none ${
                                        isSelected
                                            ? 'bg-galatime-accent'
                                            : item.disabled
                                                ? 'cursor-not-allowed bg-galatime-panel'
                                                : `cursor-pointer bg-galatime-panel hover:bg-galatime-panelInset ${isHighlighted ? 'bg-galatime-panelInset outline outline-1 -outline-offset-1 outline-galatime-accent' : ''}`
                                    }`}
                                >
                                    {/* Square bullet — black on the selected row, faint when disabled */}
                                    <span
                                        aria-hidden="true"
                                        className={`h-2 w-2 shrink-0 ${
                                            isSelected
                                                ? 'bg-galatime-dark'
                                                : item.disabled
                                                    ? 'bg-galatime-line'
                                                    : 'bg-galatime-inkMuted'
                                        }`}
                                    />

                                    <span
                                        className={`min-w-0 flex-1 truncate font-custom text-xs tracking-[0.2em] ${
                                            isSelected
                                                ? 'text-galatime-dark'
                                                : item.disabled
                                                    ? 'text-galatime-inkFaint'
                                                    : 'text-white'
                                        }`}
                                    >
                                        {resolveTitle(item)}
                                    </span>

                                    {item.count !== undefined && (
                                        <span
                                            className={`shrink-0 font-custom text-2xs tabular-nums ${
                                                isSelected
                                                    ? 'text-galatime-dark/70'
                                                    : item.disabled
                                                        ? 'text-galatime-line'
                                                        : 'text-galatime-inkFaint'
                                            }`}
                                        >
                                            {item.count}
                                        </span>
                                    )}
                                </button>
                            );
                        })}
                    </div>,
                    document.body,
                )}
        </div>
    );
};

export default CommonDropdown;
