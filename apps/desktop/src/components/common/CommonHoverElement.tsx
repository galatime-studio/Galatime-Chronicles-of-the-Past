import React, { useEffect, useState } from 'react';
import { getElementsWeaknesses, ElementMultiplierResult, getElementsDamage } from '../../controllers/elementController';
import { ElementIcon } from '../../assets/GalatimeIcon';
import { ELEMENT_DAMAGE_MULTIPLIERS } from '../../constants/CombatConstants';
import CommonTooltipCard from './CommonTooltipCard';

interface CommonHoverElementProps {
    /** Single element ID (backwards-compatible) */
    elementId?: string;
    /** Multiple element IDs — takes precedence over elementId */
    elementIds?: string[];
    /** Display name(s) for the element(s). String for single, array for multi. */
    elementName?: string | string[];
    isVisible: boolean;
    isTooltip?: boolean;
    isAttack?: boolean;
    className?: string;
}

const CommonHoverElement: React.FC<CommonHoverElementProps> = ({
    elementId,
    elementIds,
    elementName,
    isVisible,
    isTooltip = false,
    isAttack = true,
    className = '',
}) => {
    const [data, setData] = useState<ElementMultiplierResult | null>(null);
    const [loading, setLoading] = useState<boolean>(false);

    // Resolve to a normalised array of element IDs
    const resolvedIds: string[] = elementIds ?? (elementId ? [elementId] : []);
    // Stable key so we re-fetch when the combination changes
    const idsKey = resolvedIds.join(',');

    // Fetch tooltip data
    useEffect(() => {
        if (isVisible && resolvedIds.length > 0 && isTooltip && !loading) {
            const fetchData = async () => {
                setLoading(true);
                try {
                    let result: any;
                    if (isAttack) {
                        result = await getElementsDamage(resolvedIds);
                    } else {
                        result = await getElementsWeaknesses(resolvedIds);
                    }
                    setData(result);
                } catch (error) {
                    console.error('Failed to fetch element weaknesses:', error);
                } finally {
                    setLoading(false);
                }
            };
            fetchData();
        }
    }, [idsKey, isVisible, isTooltip, isAttack]);

    if (!isVisible || loading) return null;

    // Helper to determine color and weight based on multiplier
    const getMultiplierStyle = (multiplier: number) => {
        const ladder = ELEMENT_DAMAGE_MULTIPLIERS;
        if (multiplier === ladder.immune) return 'text-galatime-element-immune font-bold';
        if (multiplier <= ladder.super_strong) return 'text-galatime-element-superStrong font-bold';
        if (multiplier < ladder.normal) return 'text-galatime-element-strong font-bold';
        if (multiplier === ladder.normal) return 'text-galatime-element-normal';
        if (multiplier < ladder.super_weak) return 'text-galatime-element-weak font-bold';
        return 'text-galatime-element-superWeak font-bold';
    };

    // Both attack and defense tooltips read the same filtered list: the controller leaves
    // out every element the catalogue marks as hidden.
    const entries = data ? Object.entries(data.multipliers) : [];

    // The ladder only ever produces the handful of stacked multipliers, so trimming the
    // float keeps a tidy `x0.65` instead of a long tail.
    const formatMultiplier = (score: number) => Number(score.toFixed(2)).toString();

    // Resolve display names
    const displayName = Array.isArray(elementName)
        ? elementName.join(' / ')
        : (elementName || resolvedIds.join(' / ') || elementId || '');

    return (
        <CommonTooltipCard className={`flex min-w-[10rem] flex-col z-50 ${className}`}>
            {/* Header: Name(s) and Icon(s) */}
            <div className="flex items-center justify-center gap-2 border-b border-galatime-line px-3 pb-1.5 pt-2">
                <h2 className="text-xs font-bold text-white uppercase tracking-wider">
                    {displayName}
                </h2>
                {resolvedIds.map((id) => (
                    <ElementIcon key={id} id={id} className="w-5 h-5" />
                ))}
            </div>

            {/* Weakness table: one element per row, two balanced columns. */}
            {isTooltip && (
                <div className="grid w-full grid-cols-2 gap-x-4 gap-y-1 px-3 pb-2.5 pt-2">
                    {entries.map(([id, multiplier]) => (
                        <div key={id} className="flex items-center gap-1.5 whitespace-nowrap">
                            <ElementIcon id={id} className="h-4 w-4 shrink-0" />
                            <span
                                className={`font-custom text-2xs leading-none tabular-nums ${getMultiplierStyle(multiplier.score)}`}
                            >
                                x{formatMultiplier(multiplier.score)}
                            </span>
                        </div>
                    ))}
                </div>
            )}
        </CommonTooltipCard>
    );
};

export default CommonHoverElement;