import type { CSSProperties, Ref } from 'react';
import { createPortal } from 'react-dom';
import { ElementIcon } from '../../../assets/GalatimeIcon';
import CommonTooltipCard from '../../common/CommonTooltipCard';
import { applySkillLevel } from '@/services/combat/skillLevels';
import type { PublicAttack } from '../../../types/AttackDataType';

interface SkillNodeTooltipProps {
    skill: PublicAttack;
    /** Mastery level (1–5); the card shows the tiered name and numbers. */
    level?: number;
    open: boolean;
    floatingRef: Ref<HTMLDivElement>;
    floatingStyles: CSSProperties;
}

/**
 * Hover card of a skill node.
 *
 * The skill name is the heading and the element is only a badge next to it, so nothing is repeated.
 * The stat row reuses the in-game attack card's notation (`PW` / `MN` / `SN`) and adds the XP the
 * skill costs to learn. It is portalled because the map clips its own overflow.
 */
export function SkillNodeTooltip({ skill, level = 1, open, floatingRef, floatingStyles }: SkillNodeTooltipProps) {
    if (!open) return null;

    const displayed = applySkillLevel(skill, level);

    return createPortal(
        <CommonTooltipCard
            ref={floatingRef}
            style={floatingStyles}
            role="tooltip"
            className="z-100 flex w-72 flex-col"
        >
            <div className="flex items-center gap-2 px-3 pb-2 pt-2.5">
                <ElementIcon id={displayed.element_id} className="h-6 w-6 shrink-0" />
                <h2 className="text-base font-bold uppercase tracking-wide">{displayed.name}</h2>
            </div>

            {displayed.description?.trim() ? (
                <p className="px-3 pb-2 text-xs text-galatime-inkMuted">{displayed.description.trim()}</p>
            ) : null}

            <dl className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 pb-2.5 text-sm">
                <SkillStat label="PW" value={readPower(displayed)} />
                <SkillStat label="MN" value={readNumber(displayed.costs?.mana)} />
                <SkillStat label="SN" value={readNumber(displayed.costs?.stamina)} />
                <SkillStat label="XP" value={readNumber(displayed.learning_cost?.experience_points)} />
            </dl>
        </CommonTooltipCard>,
        document.body,
    );
}

/** One stat of the card, laid out as `PW: 55`. */
function SkillStat({ label, value }: { label: string; value: number }) {
    return (
        <div className="flex items-baseline gap-1">
            <dt className="text-galatime-inkFaint">{label}:</dt>
            <dd className="font-bold text-white">{value}</dd>
        </div>
    );
}

function readNumber(value: unknown): number {
    return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/**
 * Power lives under `damage` as `{ kind: 'fixed', value }`; a ranged power (`{ min, max }`) is
 * summarised by its upper bound. Attacks without damage (wards, heals) report 0.
 */
function readPower(skill: PublicAttack): number {
    const power = skill.damage?.power ?? skill.power;
    if (typeof power === 'number') return power;
    if (!power || typeof power !== 'object') return 0;

    const { value, max } = power as { value?: unknown; max?: unknown };
    if (typeof value === 'number') return value;
    return typeof max === 'number' ? max : 0;
}
