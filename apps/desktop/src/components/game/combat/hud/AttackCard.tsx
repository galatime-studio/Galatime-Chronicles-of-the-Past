import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useFloating, autoUpdate, offset, flip, shift } from '@floating-ui/react';
import { createPortal } from 'react-dom';

import CommonHoverElement from '../../../common/CommonHoverElement';
import CommonImage from '../../../common/CommonImage';
import CommonKeycap from '../../../common/CommonKeycap';
import CommonTooltipCard from '../../../common/CommonTooltipCard';
import DialogueFrame from '../../../common/DialogueFrame';
import { ElementIcon, UNKNOWN_ELEMENT_ICON, MagicalTypeIcon, PhysicalTypeIcon, BuffTypeIcon, DebuffTypeIcon } from '../../../../assets/GalatimeIcon';
import { useCursorTooltip, getViewportRect } from '../../../../hooks/useCursorTooltip';
import { useControlHeld } from '../../../../hooks/useControlHeld';
import type { ControlId } from '../../../../constants/ControlConstants';

import { useGame } from '../../../../context/GameContext';

export interface Attack {
    id: string | number;
    title: string;
    elementId: string;
    type: 'magical' | 'physical' | 'buff' | 'debuff';
    power: number;
    accuracy: number;
    mana_cost: number;
    stamina_cost: number;
    /**
     * What the action does, printed as the card's own single truncated line and
     * spelled out in full by the hover bubble.
     */
    description?: string;
    /**
     * The short labels of the action's traits (`Solar`, `Crit 30%`).
     *
     * The traits change what the numbers on the card are worth, so they are
     * named on the card itself rather than hidden in a tooltip.
     */
    traits?: string[];
    /** The backend refuses this action right now, so the card is drawn out of reach. */
    disabled?: boolean;
    /** Why it is refused, in the player's words (`Not enough mana.`). */
    disabledReason?: string;
    /** Whole rounds left before this skill leaves cooldown; absent when ready. */
    cooldownRemaining?: number;
    /** Authored cooldown length in rounds, used for the countdown ring. */
    cooldownTotal?: number;
    /** Key that presses this card, spelled as a key cap (`Q`, `1`); omitted when unbound. */
    hotkey?: string | null;
    /** The control behind that key, so a held key can paint the card pressed. */
    controlId?: ControlId | null;
}

interface AttackCardProps {
    attack: Attack;
    onClick?: (attack: Attack) => void;
    /** Drawn as the action being aimed: the card is drawn solid. */
    selected?: boolean;
    /** Another action is being aimed, so this card recedes behind it. */
    dimmed?: boolean;
    /**
     * The backend refuses this action right now (no mana/stamina, a cooldown, a line out of
     * reach…).
     *
     * The card keeps its place in the grid — the player must be able to see what their kit
     * holds — but it is drawn much darker and cannot be picked.
     */
    disabled?: boolean;
    /** Why the action is out of reach; carried as the card's tooltip. */
    disabledReason?: string;
    /** Key that presses this card, spelled as a key cap (`Q`, `1`); omitted when unbound. */
    hotkey?: string | null;
    /** The control behind that key, so a held key can paint the card pressed. */
    controlId?: ControlId | null;
    className?: string;
}

/** The traced type glyph follows the label's colour, so the pair reads as one. */
const ATTACK_TYPE_ICONS: Record<Attack['type'], React.FC<{ className?: string }>> = {
    magical: MagicalTypeIcon,
    physical: PhysicalTypeIcon,
    buff: BuffTypeIcon,
    debuff: DebuffTypeIcon,
};

const ATTACK_TYPE_KEYS: Record<Attack['type'], string> = {
    magical: 'combat.hud.typeMagical',
    physical: 'combat.hud.typePhysical',
    buff: 'combat.hud.typeBuff',
    debuff: 'combat.hud.typeDebuff',
};

/** The cooldown ring geometry, shared by the four skill cards. */
const COOLDOWN_RING_RADIUS = 16;
const COOLDOWN_RING_CIRCUMFERENCE = 2 * Math.PI * COOLDOWN_RING_RADIUS;

const AttackCard: React.FC<AttackCardProps> = ({
    attack,
    onClick,
    selected = false,
    dimmed = false,
    disabled = false,
    disabledReason,
    hotkey,
    controlId,
    className = "",
}) => {
    const { t } = useTranslation('combat');
    const { title, elementId, type, power, accuracy, mana_cost, stamina_cost, description, cooldownRemaining, cooldownTotal } = attack;
    const onCooldown = disabled && (cooldownRemaining ?? 0) > 0;
    // A cooldown card keeps its readable ring only while the refusal is
    // explained (the unit's own turn). An inert deck (another unit's turn or a
    // resolving step) disables cards without a reason, so the card and its ring
    // fall back to the same grayscale as the rest of the HUD.
    const readableCooldown = onCooldown && Boolean(disabledReason);
    const cooldownFraction = onCooldown
        ? Math.max(0.05, Math.min(1, (cooldownRemaining ?? 1) / Math.max(1, cooldownTotal ?? cooldownRemaining ?? 1)))
        : 0;
    const [isHovered, setIsHovered] = useState(false);
    const [isElementTooltipVisible, setIsElementTooltipVisible] = useState(false);
    const [isDescriptionVisible, setIsDescriptionVisible] = useState(false);

    const TypeIcon = ATTACK_TYPE_ICONS[type];
    // Skill sprites live under `public/images/skills/<element>/<skill>.png`, the same
    // convention the skill tree uses. A skill without a sprite shows the unknown glyph.
    const mainIconPath = `/images/skills/${elementId}/${attack.id}.png`;

    const { gameState } = useGame();
    const TooltipIsVisible = gameState.settings.fightingTooltipVisible;

    // One cursor-tracking reference per hover surface: the card's description and
    // the element glyph are anchored independently, each trailing its own pointer.
    const descCursor = useCursorTooltip();
    const elemCursor = useCursorTooltip();
    // Bubbles are positioned in layout pixels, so the overflow boundary must be
    // measured in that same space; feeding visual pixels pins them to the edge.
    const viewportRect = getViewportRect();

    const { refs: elementRefs, floatingStyles: elementFloatingStyles, update: elementUpdate } = useFloating({
        open: isElementTooltipVisible,
        onOpenChange: setIsElementTooltipVisible,
        placement: 'right-start',
        whileElementsMounted: autoUpdate,
        // The gap clears the cursor glyph and leaves about 32 visual px at the
        // current 80% render scale. The card copy itself matches the inventory
        // tooltip: compact padding, one tracked pixel-font line for the name.
        middleware: [offset(40), flip({ rootBoundary: viewportRect }), shift({ padding: 12, rootBoundary: viewportRect })],
    });

    const { refs: descriptionRefs, floatingStyles: descriptionFloatingStyles, update: descriptionUpdate } = useFloating({
        open: isDescriptionVisible,
        onOpenChange: setIsDescriptionVisible,
        placement: 'right-start',
        whileElementsMounted: autoUpdate,
        // Same cursor-clearing gap as the element bubble above.
        middleware: [offset(40), flip({ rootBoundary: viewportRect }), shift({ padding: 12, rootBoundary: viewportRect })],
    });

    // Hover and aim share one emphasis: the frame is traced and the keycap fills
    // whenever the pointer rests on the card or the action is being aimed. The
    // aimed card itself is drawn solid instead: one flat lavender block, dark
    // copy, the keycap inverted — no hover shade, no extra outline, no frame.
    // The card's own key counts as an aim for as long as it is physically down,
    // so a keyboard press lights the card the way the pointer's click does.
    const pressed = useControlHeld(controlId) && !disabled;
    const aimed = selected || pressed;
    const highlighted = isHovered || selected;

    // The card's own description yields to the element bubble so the two hover
    // surfaces never stack on top of each other.
    const showDescription = Boolean(description)
        && isDescriptionVisible
        && !isElementTooltipVisible;

    const statValue = (value: number, suffix = '') => (value === 0 ? '–' : `${value}${suffix}`);

    const stat = (caption: string, value: React.ReactNode, valueClass: string) => (
        <span className="flex flex-col items-start gap-0.5">
            <span className={`font-custom text-2xs uppercase leading-none tracking-[0.1em] ${aimed ? 'text-galatime-dark/80' : 'text-galatime-panelLabel'}`}>
                {caption}
            </span>
            <span className={`font-custom text-xs leading-none tabular-nums ${valueClass}`}>{value}</span>
        </span>
    );

    return (
        <div
            ref={(node) => {
                descCursor.setAnchorElement(node);
                descriptionRefs.setReference(descCursor.reference);
            }}
            onClick={() => {
                if (!disabled) onClick?.(attack);
            }}
            onMouseEnter={(event) => {
                setIsHovered(true);
                descCursor.track(event);
                if (description) setIsDescriptionVisible(true);
            }}
            onMouseMove={(event) => {
                descCursor.track(event);
                if (isDescriptionVisible) descriptionUpdate();
            }}
            onMouseLeave={() => {
                setIsHovered(false);
                descCursor.release();
                setIsDescriptionVisible(false);
            }}
            aria-disabled={disabled || undefined}
            title={disabled ? disabledReason : undefined}
            className={`group h-full min-w-0 transition-[opacity,filter] duration-200 ${disabled ? (readableCooldown ? 'cursor-not-allowed opacity-85' : 'cursor-not-allowed opacity-35 grayscale') : dimmed ? 'cursor-pointer opacity-50 grayscale' : 'cursor-pointer'} ${className}`}
        >
            <div
                className={`@container relative flex h-full w-full min-w-0 flex-row items-center gap-2 p-2 outline-game transition-colors @5xl:gap-3.5 @5xl:p-3 ${aimed ? 'bg-galatime-accent outline-galatime-accent' : disabled ? 'bg-galatime-panelSunken outline-galatime-line' : 'bg-galatime-panelCard outline-galatime-line hover:bg-galatime-panelInset hover:outline-galatime-lineStrong'}`}
            >
                {/*
                    The dialogue panel drawn small: the same hairline frame and corner
                    brackets, traced whenever the pointer rests on the card. The solid
                    card is its own emphasis, so the aimed card carries no frame.
                */}
                <DialogueFrame
                    cornerSize="sm"
                    inset="edge"
                    className={`transition-opacity duration-300 ${highlighted && !aimed ? 'opacity-100' : 'opacity-0'}`}
                />

                {/* The skill's own art, bare: no slot frame around it. A cooling
                    skill keeps a readable countdown ring and rounds-left number
                    over its sprite instead of fading into the generic disabled look. */}
                <div className="relative flex aspect-square w-[clamp(44px,3.5vw,56px)] shrink-0 items-center justify-center">
                    <CommonImage
                        src={mainIconPath}
                        alt={title}
                        fallbackSrc={UNKNOWN_ELEMENT_ICON}
                        className={`h-full w-full object-contain ${onCooldown ? 'opacity-45 grayscale' : ''}`}
                    />
                    {onCooldown && (
                        <>
                            <span
                                aria-hidden="true"
                                className="pointer-events-none absolute inset-0 bg-galatime-dark/55"
                            />
                            <svg
                                aria-hidden="true"
                                viewBox="0 0 40 40"
                                className="pointer-events-none absolute inset-0 h-full w-full"
                            >
                                <circle
                                    cx="20"
                                    cy="20"
                                    r={COOLDOWN_RING_RADIUS}
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="2.5"
                                    className="text-galatime-lineMid"
                                />
                                <circle
                                    cx="20"
                                    cy="20"
                                    r={COOLDOWN_RING_RADIUS}
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="2.5"
                                    strokeLinecap="round"
                                    strokeDasharray={`${COOLDOWN_RING_CIRCUMFERENCE * cooldownFraction} ${COOLDOWN_RING_CIRCUMFERENCE}`}
                                    transform="rotate(-90 20 20)"
                                    className="text-galatime-warning"
                                />
                            </svg>
                            <span
                                aria-hidden="true"
                                className="pointer-events-none absolute inset-0 flex items-center justify-center font-custom text-sm leading-none tabular-nums text-galatime-warningHover"
                            >
                                {cooldownRemaining}
                            </span>
                            <span className="sr-only">
                                {t('combat.hud.cooldownLeft', { count: cooldownRemaining })}
                            </span>
                        </>
                    )}
                </div>

                <div className="flex min-w-0 flex-1 flex-col justify-center gap-1.5 @5xl:gap-2.5">
                    {/* Element glyph and the action's name. */}
                    <div className="flex min-w-0 items-center gap-1.5">
                        <div
                            ref={(node) => {
                                elemCursor.setAnchorElement(node);
                                elementRefs.setReference(elemCursor.reference);
                            }}
                            onMouseEnter={(event) => {
                                if (disabled) return;
                                elemCursor.track(event);
                                setIsElementTooltipVisible(true);
                            }}
                            onMouseMove={(event) => {
                                elemCursor.track(event);
                                if (isElementTooltipVisible) elementUpdate();
                            }}
                            onMouseLeave={() => {
                                elemCursor.release();
                                setIsElementTooltipVisible(false);
                            }}
                            className="flex shrink-0 items-center justify-center"
                        >
                            <ElementIcon id={elementId} className="h-4 w-4 object-contain @5xl:h-5 @5xl:w-5" />
                        </div>

                        <span className={`min-w-0 truncate font-custom text-sm leading-normal tracking-[0.06em] ${aimed ? 'text-galatime-dark' : 'text-galatime-ink'}`}>
                            {title}
                        </span>
                    </div>

                    {/* The action's own description, one truncated line. */}
                    {description && (
                        <span className={`min-w-0 truncate font-custom text-2xs leading-normal tracking-[0.08em] ${aimed ? 'text-galatime-dark/80' : 'text-galatime-inkMuted'} @5xl:text-xs`}>
                            {description}
                        </span>
                    )}

                    <div className="grid grid-cols-[repeat(4,max-content)] items-end gap-x-4 gap-y-1.5 @5xl:gap-x-6">
                        {stat(t('combat.hud.powerShort'), statValue(power), aimed ? 'text-galatime-dark' : 'text-white')}
                        {stat(t('combat.hud.accuracyShort'), statValue(accuracy, '%'), aimed ? 'text-galatime-dark' : 'text-white')}
                        {stat(t('combat.hud.manaShort'), statValue(mana_cost), aimed ? 'text-galatime-dark' : 'text-galatime-stats-manaTo')}
                        {stat(t('combat.hud.staminaShort'), statValue(stamina_cost), aimed ? 'text-galatime-dark' : 'text-galatime-stats-stamina')}
                    </div>
                </div>

                {/* The kind of action on top, the key that presses the card underneath. */}
                <div className={`flex shrink-0 flex-col items-end justify-between gap-2 self-stretch @5xl:gap-3 ${aimed ? 'text-galatime-dark' : 'text-galatime-panelLabel'}`}>
                    <div className="flex items-center gap-1 @5xl:gap-2">
                        <TypeIcon className="h-3 w-3" />
                        <span className="font-custom text-2xs leading-none tracking-[0.12em]">
                            {t(ATTACK_TYPE_KEYS[type])}
                        </span>
                    </div>

                    {hotkey && (
                        <CommonKeycap
                            className={`pointer-events-none h-5 min-w-5 rounded-md px-1 text-2xs transition-colors ${aimed ? 'border-transparent bg-galatime-dark text-galatime-accent' : highlighted ? '' : 'border-galatime-line bg-transparent text-galatime-inkMuted'}`}
                        >
                            {hotkey}
                        </CommonKeycap>
                    )}
                </div>

                {/* The element bubble is fighting-tooltip content: with the setting off
                    the hover stays silent instead of opening a bare name card. */}
                {isElementTooltipVisible && TooltipIsVisible && createPortal(
                    <div
                        ref={elementRefs.setFloating}
                        style={elementFloatingStyles}
                        className="z-50 pointer-events-none"
                    >
                        <CommonHoverElement
                            elementId={elementId}
                            elementName={elementId}
                            isVisible={true}
                            isTooltip={TooltipIsVisible}
                            isAttack={true}
                        />
                    </div>,
                    document.body
                )}
            </div>

            {showDescription && createPortal(
                <div
                    ref={descriptionRefs.setFloating}
                    style={descriptionFloatingStyles}
                    className="pointer-events-none z-50"
                >
                    <CommonTooltipCard className="flex max-w-[min(22rem,calc(100vw-2rem))] flex-col gap-1 px-2.5 py-1.5">
                        <span className="whitespace-nowrap font-custom text-xs leading-none tracking-[0.1em]">
                            {title}
                        </span>
                        <span className="font-custom text-xs leading-snug text-galatime-inkMuted">
                            {description}
                        </span>
                    </CommonTooltipCard>
                </div>,
                document.body,
            )}
        </div>
    );
};

export default AttackCard;
