import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useFloating, autoUpdate, offset, flip, shift } from '@floating-ui/react';
import { createPortal } from 'react-dom';

import CommonHoverElement from '../../../common/CommonHoverElement';
import CommonImage from '../../../common/CommonImage';
import CommonTooltipCard from '../../../common/CommonTooltipCard';
import { ElementIcon, UNKNOWN_ELEMENT_ICON } from '../../../../assets/GalatimeIcon';
import buffTypeUrl from '../../../../assets/images/combat/type/buff.svg';
import debuffTypeUrl from '../../../../assets/images/combat/type/debuff.svg';
import magicalTypeUrl from '../../../../assets/images/combat/type/magical.svg';
import physicalTypeUrl from '../../../../assets/images/combat/type/physical.svg';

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
    /** What the action does, shown when the card is hovered. */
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
    /** Key that presses this card, spelled as a key cap (`Q`, `1`); omitted when unbound. */
    hotkey?: string | null;
}

interface AttackCardProps {
    attack: Attack;
    onClick?: (attack: Attack) => void;
    /** Drawn as the action being aimed. */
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
    className?: string;
}

const ATTACK_TYPE_ICONS: Record<Attack['type'], string> = {
    magical: magicalTypeUrl,
    physical: physicalTypeUrl,
    buff: buffTypeUrl,
    debuff: debuffTypeUrl,
};

const ATTACK_TYPE_KEYS: Record<Attack['type'], string> = {
    magical: 'combat.hud.typeMagical',
    physical: 'combat.hud.typePhysical',
    buff: 'combat.hud.typeBuff',
    debuff: 'combat.hud.typeDebuff',
};

const AttackCard: React.FC<AttackCardProps> = ({
    attack,
    onClick,
    selected = false,
    dimmed = false,
    disabled = false,
    disabledReason,
    hotkey,
    className = "",
}) => {
    const { t } = useTranslation('combat');
    const { title, elementId, type, power, accuracy, mana_cost, stamina_cost, description } = attack;
    const [isElementTooltipVisible, setIsElementTooltipVisible] = useState(false);
    const [isDescriptionVisible, setIsDescriptionVisible] = useState(false);

    const typeIconPath = ATTACK_TYPE_ICONS[type];
    // Skill sprites live under `public/images/skills/<element>/<skill>.png`, the same
    // convention the skill tree uses. A skill without a sprite shows the unknown glyph.
    const mainIconPath = `/images/skills/${elementId}/${attack.id}.png`;

    const { gameState } = useGame();
    const TooltipIsVisible = gameState.settings.fightingTooltipVisible;

    const { refs: elementRefs, floatingStyles: elementFloatingStyles } = useFloating({
        open: isElementTooltipVisible,
        onOpenChange: setIsElementTooltipVisible,
        placement: 'right-end',
        whileElementsMounted: autoUpdate,
        middleware: [offset(8), flip(), shift()],
    });

    const { refs: descriptionRefs, floatingStyles: descriptionFloatingStyles } = useFloating({
        open: isDescriptionVisible,
        onOpenChange: setIsDescriptionVisible,
        placement: 'top',
        whileElementsMounted: autoUpdate,
        middleware: [offset(8), flip(), shift({ padding: 12 })],
    });

    // The card's own description yields to the element bubble so the two hover
    // surfaces never stack on top of each other.
    const showDescription = Boolean(description)
        && isDescriptionVisible
        && !isElementTooltipVisible;

    const statValue = (value: number, suffix = '') => (value === 0 ? '–' : `${value}${suffix}`);

    const stat = (caption: string, value: React.ReactNode, valueClass: string) => (
        <span className="flex flex-col items-start gap-0.5">
            <span className="font-custom text-2xs uppercase leading-none tracking-[0.1em] text-galatime-inkMuted">
                {caption}
            </span>
            <span className={`font-custom text-xs leading-none tabular-nums ${valueClass}`}>{value}</span>
        </span>
    );

    return (
        <div
            ref={descriptionRefs.setReference}
            onClick={() => {
                if (!disabled) onClick?.(attack);
            }}
            onMouseEnter={() => {
                if (description && TooltipIsVisible) setIsDescriptionVisible(true);
            }}
            onMouseLeave={() => setIsDescriptionVisible(false)}
            aria-disabled={disabled || undefined}
            title={disabled ? disabledReason : undefined}
            className={`group h-full min-w-0 transition-[opacity,filter] duration-200 ${disabled ? 'cursor-not-allowed opacity-35 grayscale' : dimmed ? 'cursor-pointer opacity-50 grayscale' : 'cursor-pointer'} ${className}`}
        >
            <div
                className={`@container flex h-full w-full min-w-0 flex-row items-center gap-2 p-1.5 outline-game transition-colors @5xl:gap-3.5 @5xl:p-3 ${selected ? 'bg-white/10 outline-white' : disabled ? 'bg-galatime-panelSunken outline-galatime-line' : 'bg-galatime-panelRaised outline-galatime-line hover:bg-galatime-panelInset hover:outline-galatime-lineStrong'}`}
            >
                {/* The skill's own art in the slot a hotkey box would occupy. */}
                <div className="relative flex aspect-square w-[clamp(40px,3.2vw,52px)] shrink-0 items-center justify-center">
                    <CommonImage
                        src={mainIconPath}
                        alt={title}
                        fallbackSrc={UNKNOWN_ELEMENT_ICON}
                        className="h-full w-full object-contain"
                    />
                    {/* The key that presses the card, pinned to the art's corner. */}
                    {hotkey && (
                        <kbd className="pointer-events-none absolute left-0 top-0 flex h-4 min-w-4 items-center justify-center border-game border-white/30 bg-galatime-background/90 px-0.5 font-pixel text-2xs leading-none text-white/80">
                            {hotkey}
                        </kbd>
                    )}
                </div>

                <div className="flex min-w-0 flex-1 flex-col justify-center gap-1.5 @5xl:gap-2.5">
                    {/* Element glyph, name, and the kind of action on the right. */}
                    <div className="flex min-w-0 w-full items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5">
                            <div
                                ref={elementRefs.setReference}
                                onMouseEnter={() => {
                                    if (!disabled) setIsElementTooltipVisible(true);
                                }}
                                onMouseLeave={() => setIsElementTooltipVisible(false)}
                                className="flex shrink-0 items-center justify-center"
                            >
                                <ElementIcon id={elementId} className="h-4 w-4 object-contain @5xl:h-5 @5xl:w-5" />
                            </div>

                            <span className="min-w-0 truncate font-custom text-sm uppercase leading-none tracking-[0.04em] text-galatime-ink">
                                {title}
                            </span>
                        </div>

                        <div className="flex shrink-0 items-center gap-1 @5xl:gap-2">
                            <span className="font-custom text-2xs uppercase leading-none tracking-[0.12em] text-galatime-inkMuted">
                                {t(ATTACK_TYPE_KEYS[type])}
                            </span>
                            <div className="flex items-center justify-center">
                                <CommonImage
                                    src={typeIconPath}
                                    alt={type}
                                    className="h-3 w-3 object-contain"
                                />
                            </div>
                        </div>

                        {isElementTooltipVisible && createPortal(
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

                    <div className="grid grid-cols-[repeat(4,max-content)] items-end gap-x-4 gap-y-1.5">
                        {stat(t('combat.hud.power'), statValue(power), 'text-white')}
                        {stat(t('combat.hud.accuracy'), statValue(accuracy, '%'), 'text-white')}
                        {stat(t('combat.hud.mana'), statValue(mana_cost), 'text-galatime-stats-manaTo')}
                        {stat(t('combat.hud.stamina'), statValue(stamina_cost), 'text-galatime-stats-stamina')}
                    </div>
                </div>
            </div>

            {showDescription && createPortal(
                <div
                    ref={descriptionRefs.setFloating}
                    style={descriptionFloatingStyles}
                    className="pointer-events-none z-50"
                >
                    <CommonTooltipCard className="flex max-w-[min(22rem,calc(100vw-2rem))] flex-col gap-1 px-3 py-2">
                        <span className="font-custom text-2xs uppercase tracking-[0.08em] sm:text-xs">
                            {title}
                        </span>
                        <span className="font-custom text-xs leading-snug text-white/70">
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
