import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useFloating, autoUpdate, offset, flip, shift } from '@floating-ui/react';
import { createPortal } from 'react-dom';
import { ArrowRight, ChangeIcon, DefendIcon, InventoryIcon, MeleeTypeIcon, PhysicalTypeIcon, RestIcon, ElementIcon, UNKNOWN_ELEMENT_ICON } from '../../../../assets/GalatimeIcon';
import CommonImage from '../../../common/CommonImage';
import CommonKeycap from '../../../common/CommonKeycap';
import CommonTooltipCard from '../../../common/CommonTooltipCard';
import DialogueFrame from '../../../common/DialogueFrame';
import { useCursorTooltip, getViewportRect } from '../../../../hooks/useCursorTooltip';
import { useControlHeld } from '../../../../hooks/useControlHeld';
import type { ControlId } from '../../../../constants/ControlConstants';

import type { CombatMovementWeapon } from './CombatHUD';

const ICON_MAP: Record<string, React.FC<{ className?: string }>> = {
    defend: DefendIcon,
    rest: RestIcon,
    // The weapon movement is a melee strike, so it wears the melee glyph; the
    // carried weapons in the bag keep `WeaponIcon`. A bow shot or a throw is
    // not melee and keeps the physical glyph (see the `melee` flag below).
    weapon: MeleeTypeIcon,
    inventory: InventoryIcon,
    switch_line: ChangeIcon,
    // No dedicated runner glyph yet; the arrow reads as "leave the fight".
    flee: ArrowRight,
};

/** At or below this durability the weapon is about to break, and the card says so. */
export const BREAK_WARNING_DURABILITY = 15;

/** `umbra` → `Umbra`, matching how elements are spelled elsewhere on the board. */
function displayElementName(id: string) {
    return id.replace(/[_-]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

interface ExtraMovementCardProps {
    iconKind: string;
    title: string;
    /** What the movement does, shown on hover. */
    description?: string;
    /** The equipped weapon, when the movement is the weapon strike. */
    weapon?: CombatMovementWeapon | null;
    onClick?: () => void;
    onMouseEnter?: () => void;
    onMouseLeave?: () => void;
    /** Drawn as the action being aimed: the row is drawn solid. */
    selected?: boolean;
    /** Another action is being aimed, so this card recedes behind it. */
    dimmed?: boolean;
    /**
     * The backend refuses this movement right now (a cost the pools cannot pay, a cooldown…).
     *
     * The card stays on the HUD, drawn much darker, and cannot be picked.
     */
    disabled?: boolean;
    /** Why the movement is out of reach; carried as the card's tooltip. */
    disabledReason?: string;
    /** Key that presses this card, spelled as a key cap (`Q`, `E`); omitted when unbound. */
    hotkey?: string | null;
    /** The control behind that key, so a held key can paint the card pressed. */
    controlId?: ControlId | null;
    className?: string;
}

const ExtraMovementCard: React.FC<ExtraMovementCardProps> = ({
    iconKind,
    title,
    description,
    weapon,
    onClick,
    onMouseEnter,
    onMouseLeave,
    selected = false,
    dimmed = false,
    disabled = false,
    disabledReason,
    hotkey,
    controlId,
    className = "",
}) => {
    const { t } = useTranslation('combat');
    const IconComponent = iconKind === 'weapon' && weapon && !weapon.melee
        ? PhysicalTypeIcon
        : ICON_MAP[iconKind] ?? DefendIcon;
    const [isHovered, setIsHovered] = useState(false);
    const [isTooltipVisible, setIsTooltipVisible] = useState(false);
    const aboutToBreak = weapon != null
        && !weapon.indestructible
        && weapon.durability != null
        && weapon.durability < BREAK_WARNING_DURABILITY;
    /** Hover traces the frame and fills the keycap; being aimed draws the row solid instead.
     *  The card's own key counts as an aim for as long as it is physically down, so a
     *  keyboard press lights the card the way the pointer's click does. */
    const pressed = useControlHeld(controlId) && !disabled;
    const aimed = selected || pressed;
    const highlighted = isHovered || selected;

    const { reference, track, release, setAnchorElement } = useCursorTooltip();
    // Candidates are positioned in layout pixels; the viewport boundary must use
    // the same space or the zoom makes `flip`/`shift` pin the bubble to the edge.
    const viewportRect = getViewportRect();

    const { refs, floatingStyles, update } = useFloating({
        open: isTooltipVisible,
        onOpenChange: setIsTooltipVisible,
        placement: 'right-start',
        whileElementsMounted: autoUpdate,
        // Matches the skill cards: the gap leaves roughly 32 visual px between
        // the cursor and the bubble at the current 80% render scale.
        middleware: [offset(40), flip({ rootBoundary: viewportRect }), shift({ padding: 12, rootBoundary: viewportRect })],
    });

    // The weapon strike is the committed action of the row, and fleeing reads as
    // dangerous; the other universal movements stay quiet. Being aimed draws the
    // card solid — one flat lavender block with dark copy and the keycap
    // inverted — the same treatment the skill cards take when aimed.
    const toneClass = aboutToBreak && !disabled
        ? 'bg-galatime-error/10 text-galatime-error outline-galatime-error animate-pulse motion-reduce:animate-none'
        : aimed
            ? 'bg-galatime-accent text-galatime-dark outline-galatime-accent'
            : disabled
                ? 'bg-galatime-panelSunken text-galatime-inkFaint outline-galatime-line'
                : iconKind === 'flee'
                    ? 'bg-galatime-panelCard text-galatime-error outline-galatime-error/40 hover:bg-galatime-error/10 hover:outline-galatime-error/70'
                    : 'bg-galatime-panelCard text-galatime-inkMuted outline-galatime-line hover:bg-galatime-panelInset hover:text-white hover:outline-galatime-lineStrong';

    return (
        <div
            ref={(node) => {
                setAnchorElement(node);
                // Anchor the bubble to the cursor (or the card, before the pointer moves).
                refs.setReference(reference);
            }}
            onClick={() => {
                if (!disabled) onClick?.();
            }}
            onMouseEnter={(event) => {
                setIsHovered(true);
                onMouseEnter?.();
                track(event);
                setIsTooltipVisible(true);
            }}
            // Trail the bubble under the pointer while it stays on the card.
            onMouseMove={(event) => {
                track(event);
                if (isTooltipVisible) update();
            }}
            onMouseLeave={() => {
                setIsHovered(false);
                onMouseLeave?.();
                release();
                setIsTooltipVisible(false);
            }}
            aria-disabled={disabled || undefined}
            title={disabled ? disabledReason : undefined}
            className={`group relative flex w-full items-center transition-[opacity,filter] duration-200 ${disabled ? 'cursor-not-allowed opacity-35 grayscale' : dimmed ? 'cursor-pointer opacity-50 grayscale' : 'cursor-pointer'} ${className}`}
        >
            <div className={`relative flex h-8 w-max max-w-full flex-row items-center justify-center gap-2 overflow-hidden px-2 outline-game transition-colors @5xl:h-10 @5xl:gap-2.5 @5xl:px-3 ${toneClass}`}>
                <DialogueFrame
                    cornerSize="sm"
                    inset="edge"
                    className={`transition-opacity duration-300 ${highlighted && !aimed ? 'opacity-100' : 'opacity-0'}`}
                />

                <div className="flex shrink-0 items-center justify-center">
                    <IconComponent className="h-3 w-3 @5xl:h-4 @5xl:w-4" />
                </div>

                <div className="flex min-w-0 items-center truncate text-left font-custom text-xs uppercase leading-none tracking-[0.12em]">
                    {title}
                </div>

                {/* The key that presses the card, at the quiet right edge of the row.
                    At rest it is an outline cap; hovering fills it with the cap's own
                    colour, and the solid aim turns it into a dark cap with a lavender
                    glyph. */}
                {hotkey && (
                    <CommonKeycap className={`h-5 min-w-5 shrink-0 rounded-md px-1 text-2xs transition-colors ${aimed ? 'border-transparent bg-galatime-dark text-galatime-accent' : highlighted ? '' : 'border-galatime-line bg-transparent text-galatime-inkMuted'}`}>
                        {hotkey}
                    </CommonKeycap>
                )}

                {aboutToBreak && !disabled && (
                    <span className="shrink-0 font-custom text-xs tabular-nums text-galatime-error">
                        {weapon?.durability}
                    </span>
                )}
            </div>

            {/* Hover tooltip: what the movement does. A weapon movement draws the
                weapon's sprite on the left (the path is derived from the id, never
                authored) with name, element and description to its right; the
                universal movements spell out what picking them does. */}
            {isTooltipVisible && (description || weapon) && createPortal(
                <div
                    ref={refs.setFloating}
                    style={floatingStyles}
                    className="pointer-events-none z-50"
                >
                    <CommonTooltipCard className="flex max-w-[min(20rem,calc(100vw-2rem))] items-start gap-2.5 px-2.5 py-1.5">
                        {weapon && (
                            <CommonImage
                                src={`/images/weapons/${weapon.id}.png`}
                                fallbackSrc={UNKNOWN_ELEMENT_ICON}
                                alt={weapon.name}
                                className="h-14 w-14 shrink-0 object-contain"
                            />
                        )}
                        <div className="flex min-w-0 flex-col gap-y-1">
                            <span className="whitespace-nowrap font-custom text-xs leading-none tracking-[0.1em]">
                                {weapon?.name ?? title}
                            </span>
                            {aboutToBreak && (
                                <span className="font-custom text-2xs uppercase tracking-[0.08em] text-galatime-error">
                                    {t('combat.weaponAboutToBreak')} · {weapon?.durability}
                                </span>
                            )}
                            {weapon && (
                                <span className="flex items-center gap-1 font-custom text-2xs text-galatime-inkMuted">
                                    <ElementIcon id={weapon.elementId} className="h-3.5 w-3.5" />
                                    {displayElementName(weapon.elementId)}
                                </span>
                            )}
                            {description && (
                                <span className="font-custom text-xs leading-snug text-galatime-inkMuted">
                                    {description}
                                </span>
                            )}
                        </div>
                    </CommonTooltipCard>
                </div>,
                document.body,
            )}
        </div>
    );
};

export default ExtraMovementCard;
