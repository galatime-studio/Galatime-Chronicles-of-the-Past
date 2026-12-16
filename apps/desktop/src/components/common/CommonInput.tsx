import React, { useCallback, useId, useMemo, useRef, useState } from 'react';
import CommonTooltip from './CommonTooltip';
import { focusNavAttributes, useFocusable, useSuspendFocusNavigation } from '../../context/FocusNavigationContext';
import type { FocusNeighborMap } from '../../types/FocusNavigationType';

/** Visual arrangement of the input relative to its title. */
export type CommonInputVariant =
    /** Title centered above the input (default). */
    | 'title-top'
    /** Title to the left of the input. */
    | 'title-left'
    /** No visible title — only the input field. */
    | 'bare';

interface CommonInputProps {
    /**
     * Title displayed with the input: above it for `title-top`, to its left for `title-left`.
     * For `bare` it is not rendered — it only becomes the input's accessible label.
     */
    title?: string;
    /** Optional description */
    description?: string;
    /** Current value */
    value: string;
    /** Called whenever the value changes */
    onChange: (value: string) => void;
    /** Placeholder */
    placeholder?: string;
    /** Maximum visible characters (graphemes). Omit for no limit. */
    maxCharacters?: number;
    /** Disable the input */
    disabled?: boolean;
    /** Let the browser check the spelling of the value. Defaults to `false`. */
    spellCheck?: boolean;
    /** Input type */
    type?: React.HTMLInputTypeAttribute;
    /** Layout of the input. Defaults to `'title-top'`. */
    variant?: CommonInputVariant;
    /** Show description */
    showDescription?: boolean;
    /**
     * Character counter. Shown automatically whenever `maxCharacters` is set;
     * pass `false` to hide it on a limited field.
     */
    showCounter?: boolean;
    /** Container classes */
    containerClassName?: string;
    /** Title classes */
    titleClassName?: string;
    /** Input classes */
    inputClassName?: string;
    /** Description classes */
    descriptionClassName?: string;
    /** Counter classes */
    counterClassName?: string;
    /**
     * The field itself, for a caller that needs to focus it.
     *
     * A question the game asks should have the caret in it from the start, so
     * the player can answer without reaching for the mouse.
     */
    inputRef?: React.Ref<HTMLInputElement>;
    /** Arrow-key navigation id; omit on pages that do not opt into focus navigation. */
    focusId?: string;
    /** Explicit arrow neighbour overrides for the navigation provider. */
    focusNeighbors?: FocusNeighborMap;
}

const segmenter =
    typeof Intl !== 'undefined' && 'Segmenter' in Intl
        ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
        : null;

const splitGraphemes = (text: string): string[] => {
    if (!segmenter) {
        return Array.from(text);
    }

    return [...segmenter.segment(text)].map((s) => s.segment);
};

const CommonInput: React.FC<CommonInputProps> = ({
    title,
    description,
    value,
    onChange,
    placeholder = '',
    maxCharacters,
    disabled = false,
    spellCheck = false,
    type = 'text',
    variant = 'title-top',
    showDescription = false,
    showCounter = true,
    containerClassName = '',
    titleClassName = '',
    inputClassName = '',
    descriptionClassName = '',
    counterClassName = '',
    inputRef,
    focusId,
    focusNeighbors,
}) => {
    const isTitleLeft = variant === 'title-left';
    const isBare = variant === 'bare';
    const showTitle = !isBare && Boolean(title);
    const showInlineDescription =
        !isTitleLeft && showDescription && Boolean(description);

    const descriptionId = useId();
    const [isFocused, setIsFocused] = useState(false);
    // Keyboard editing is a two-step gesture: confirm enters edit (the field becomes
    // writable), Enter/Escape/blur leave it. While editing the navigation provider is
    // suspended so arrows move the caret and typing reaches the field untouched.
    const [isEditing, setIsEditing] = useState(false);
    const editingRef = useRef(false);
    const startValueRef = useRef(value);
    const localInputRef = useRef<HTMLInputElement | null>(null);

    const assignInputRef = useCallback((node: HTMLInputElement | null) => {
        localInputRef.current = node;
        if (typeof inputRef === 'function') {
            inputRef(node);
        } else if (inputRef && typeof inputRef === 'object') {
            (inputRef as React.MutableRefObject<HTMLInputElement | null>).current = node;
        }
    }, [inputRef]);

    function enterEditing(selectAll: boolean) {
        if (disabled || editingRef.current) return;
        startValueRef.current = value;
        editingRef.current = true;
        setIsEditing(true);
        if (selectAll) {
            window.requestAnimationFrame(() => {
                const field = localInputRef.current;
                if (!field) return;
                field.focus();
                field.select();
            });
        }
    }

    function exitEditing(commit: boolean) {
        if (!editingRef.current) return;
        editingRef.current = false;
        setIsEditing(false);
        if (!commit) onChange(startValueRef.current);
    }

    useFocusable(focusId ? {
        id: focusId,
        onDirection: () => editingRef.current,
        onConfirm: () => {
            if (!editingRef.current) enterEditing(true);
            return true;
        },
        onCancel: () => editingRef.current,
    } : null);

    useSuspendFocusNavigation(isEditing);

    const characters = useMemo(() => splitGraphemes(value), [value]);
    const characterCount = characters.length;
    const hasText = characterCount > 0;
    const isActive = hasText || isFocused;

    const hasCustomAlign =
        /\btext-(left|center|right|justify|start|end)\b/.test(inputClassName);
    const alignClassName = hasCustomAlign ? '' : 'text-left';

    const hasCustomItems =
        /\bitems-(start|end|center|baseline|stretch)\b/.test(
            containerClassName,
        );

    const numberFieldClassName =
        type === 'number'
            ? '[-webkit-appearance:textfield] [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none'
            : '';

    const hasLimit = maxCharacters !== undefined;
    const showCharacterCounter = hasLimit && showCounter;

    const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
        const nextCharacters = splitGraphemes(event.target.value);

        if (maxCharacters === undefined || nextCharacters.length <= maxCharacters) {
            onChange(event.target.value);
        } else {
            onChange(nextCharacters.slice(0, maxCharacters).join(''));
        }
    };

    return (
        <div
            className={`${
                isTitleLeft
                    ? 'flex w-full flex-row items-start justify-between gap-4'
                    : `flex w-full flex-col ${
                          hasCustomItems ? '' : 'items-center'
                      }`
            } ${containerClassName}`}
        >
            {showTitle && (
                <div className={isTitleLeft ? 'flex-1' : 'w-full'}>
                    <h2
                        className={`${
                            isTitleLeft
                                ? 'text-base text-white'
                                : 'text-center text-xl text-galatime-inkMuted'
                        } ${titleClassName}`}
                    >
                        {title}
                    </h2>
                </div>
            )}

            <div
                className={`relative flex min-w-0 flex-col items-center justify-center ${
                    showTitle && !isTitleLeft ? 'mt-1' : ''
                } ${isTitleLeft ? 'flex-1' : 'w-full'}`}
            >
                <CommonTooltip
                    content={description}
                    disabled={!isTitleLeft || !showDescription}
                    textClassName={descriptionClassName}
                >
                    <div
                        className={`flex h-10 w-full max-w-full items-center border-game bg-galatime-panelSunken px-4 transition-colors duration-150 ${
                            isFocused
                                ? 'border-galatime-accent'
                                : 'border-galatime-line'
                        } ${disabled ? 'cursor-not-allowed opacity-50' : ''}`}
                    >
                        {/* Terminal-style prompt */}
                        <span
                            aria-hidden="true"
                            className={`mr-4 shrink-0 select-none text-sm leading-none transition-colors duration-150 ${
                                isActive
                                    ? 'text-galatime-element-strong'
                                    : 'text-galatime-inkFaint'
                            }`}
                        >
                            &gt;
                        </span>

                        <input
                            ref={assignInputRef}
                            type={type}
                            value={value}
                            onChange={handleChange}
                            onFocus={() => setIsFocused(true)}
                            onBlur={() => {
                                setIsFocused(false);
                                if (editingRef.current) exitEditing(true);
                            }}
                            onMouseDown={() => {
                                if (focusId && !disabled && !editingRef.current) enterEditing(false);
                            }}
                            onKeyDown={(event) => {
                                if (!focusId || !editingRef.current) return;
                                if (event.key === 'Tab') {
                                    event.preventDefault();
                                    event.stopPropagation();
                                    return;
                                }
                                if (event.key === 'Enter') {
                                    event.preventDefault();
                                    event.stopPropagation();
                                    exitEditing(true);
                                    return;
                                }
                                if (event.key === 'Escape') {
                                    event.preventDefault();
                                    event.stopPropagation();
                                    exitEditing(false);
                                }
                            }}
                            readOnly={focusId ? !isEditing : undefined}
                            disabled={disabled}
                            spellCheck={spellCheck}
                            autoComplete="off"
                            autoCorrect="off"
                            autoCapitalize="off"
                            placeholder={placeholder}
                            aria-label={title}
                            aria-describedby={
                                showInlineDescription
                                    ? descriptionId
                                    : undefined
                            }
                            {...(focusId ? focusNavAttributes({ id: focusId, neighbors: focusNeighbors, disabled, pointerKeep: isEditing }) : {})}
                            className={`min-w-0 flex-1 border-0 bg-transparent p-0 text-xs leading-none text-white caret-galatime-accent outline-none placeholder:text-galatime-inkFaint placeholder:opacity-100 focus:outline-none focus:ring-0 disabled:cursor-not-allowed ${alignClassName} ${numberFieldClassName} ${inputClassName}`}
                        />

                        {showCharacterCounter && (
                            <div className="ml-8 flex h-10 shrink-0 items-center">
                                {isActive && (
                                    <span
                                        aria-hidden="true"
                                        className="mr-6 h-6 w-0.5 shrink-0 bg-galatime-accent"
                                    />
                                )}

                                {/* The widest possible count reserves the slot, and the live
                                    count is laid over it: a shorter "0/60" can never pull the
                                    separator line towards the field's edge. */}
                                <div
                                    className={`relative inline-flex whitespace-nowrap text-sm leading-none tracking-[0.16em] text-galatime-inkMuted ${counterClassName}`}
                                >
                                    <span
                                        aria-hidden="true"
                                        className="invisible tabular-nums"
                                    >
                                        {maxCharacters}/{maxCharacters}
                                    </span>
                                    <div
                                        className="absolute inset-0 text-right tabular-nums"
                                        aria-live="polite"
                                    >
                                        {characterCount}/{maxCharacters}
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>
                </CommonTooltip>

                {showInlineDescription && (
                    <div
                        id={descriptionId}
                        className={`mt-1 max-w-xs text-center text-xs text-galatime-accent ${descriptionClassName}`}
                    >
                        {description}
                    </div>
                )}
            </div>
        </div>
    );
};

export default CommonInput;