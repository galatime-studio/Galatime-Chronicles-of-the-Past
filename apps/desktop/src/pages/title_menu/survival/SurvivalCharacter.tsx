import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import CommonButton from '@/components/common/CommonButton';
import { statQualityColor } from '@/components/common/StatBar';
import { SURVIVAL_STAT_DISPLAY_MAX } from '@/constants/SurvivalConstants';
import { focusNavAttributes } from '@/context/FocusNavigationContext';
import {
    canImproveStat,
    progressionStatOverlay,
    statGain,
    statUpgradeCost,
} from '@/services/progressionService';
import type { BaseStats } from '@/types/EntityDataType';
import type { PlayerProgression, PlayerStatKey } from '@/types/ProgressionType';
import { statIcon } from './survivalStatIcons';

interface SurvivalCharacterProps {
    progression: PlayerProgression;
    baseStats: BaseStats | null;
    onImproveStat: (stat: PlayerStatKey) => void;
}

/** Each row pairs a stat from the left column with one from the right: HP + SPD, SN + MN, PATK + MATK, PDEF + MDEF. */
const STAT_COLUMNS: readonly (readonly PlayerStatKey[])[] = [
    ['maxHp', 'maxStamina', 'physicalAttack', 'physicalDefense'],
    ['speed', 'maxMana', 'magicalAttack', 'magicalDefense'],
];

function statFocusId(stat: PlayerStatKey): string {
    return `character-stat-${stat}`;
}

function statNeighbors(column: number, row: number) {
    const up = row > 0 ? statFocusId(STAT_COLUMNS[column][row - 1]) : '@first:character-tabs';
    const down = row < STAT_COLUMNS[column].length - 1
        ? statFocusId(STAT_COLUMNS[column][row + 1])
        : null;
    const left = column === 1 ? statFocusId(STAT_COLUMNS[0][row]) : '@first:character-tabs';
    const right = column === 0 ? statFocusId(STAT_COLUMNS[1][row]) : null;
    return { up, down, left, right };
}

/**
 * Arthur's eight parameters as a compact two-column ledger inside the Character area.
 *
 * Each parameter is upgraded separately with skill points: one purchase adds a
 * fixed flat gain, and its price rises from 1 to 4 SKP as the accumulated bonus
 * grows relative to the parameter's base value. Skill learning spends the same
 * points, so every row offers its own purchase button.
 */
export function SurvivalCharacter({
    progression,
    baseStats,
    onImproveStat,
}: SurvivalCharacterProps) {
    const { t } = useTranslation(['survival']);
    const [previewStat, setPreviewStat] = useState<PlayerStatKey | null>(null);
    const overlay = baseStats
        ? progressionStatOverlay(baseStats, progression.statBonuses, 1)
        : {};
    const combatKey: Record<PlayerStatKey, keyof typeof overlay> = {
        maxHp: 'maxHp',
        maxMana: 'maxMana',
        maxStamina: 'maxStamina',
        physicalAttack: 'physicalAttack',
        magicalAttack: 'magicalAttack',
        physicalDefense: 'physicalDefense',
        magicalDefense: 'magicalDefense',
        speed: 'speed',
    };

    const statValue = (stat: PlayerStatKey): number => {
        const value = overlay[combatKey[stat]];
        return typeof value === 'number' ? value : 0;
    };

    return (
        <div
            data-focus-spatial-scope
            className="grid h-full min-h-0 grid-cols-2 divide-x divide-galatime-lineSoft overflow-y-auto"
        >
            {STAT_COLUMNS.map((column, columnIndex) => (
                <ul key={columnIndex} className="flex min-h-0 flex-col">
                    {column.map((stat, rowIndex) => {
                        const label = t(`survival.characterPage.stats.${stat}`);
                        const cost = baseStats ? statUpgradeCost(progression, stat, baseStats) : 1;
                        const canImprove = baseStats !== null
                            && canImproveStat(progression, stat, baseStats);
                        const value = statValue(stat);
                        const max = SURVIVAL_STAT_DISPLAY_MAX[stat];
                        const currentPercent = Math.min(100, (value / max) * 100);
                        const previewPercent = Math.min(
                            100,
                            (Math.min(max, value + statGain(stat)) / max) * 100,
                        );
                        const deltaPercent = Math.max(0, previewPercent - currentPercent);
                        return (
                            <li
                                key={stat}
                                className={`relative flex flex-col justify-center gap-2.5 px-3 py-2.5 ${
                                    rowIndex < column.length - 1 ? 'border-b-game border-galatime-lineSoft' : ''
                                }`}
                            >
                                <div className="flex min-w-0 items-center gap-2">
                                    {statIcon(stat)}
                                    <span className="truncate font-custom text-xs capitalize text-galatime-inkMuted">
                                        {label}
                                    </span>
                                </div>
                                <div className="flex items-center gap-2">
                                    <div
                                        className="relative h-2 min-w-0 flex-1 bg-galatime-panelInset"
                                        role="progressbar"
                                        aria-label={label}
                                        aria-valuemin={0}
                                        aria-valuemax={max}
                                        aria-valuenow={value}
                                    >
                                        <div
                                            className={`h-full transition-[width] duration-300 ${statQualityColor(currentPercent)}`}
                                            style={{ width: `${currentPercent}%` }}
                                        />
                                        {previewStat === stat && deltaPercent > 0 && (
                                            <div
                                                aria-hidden="true"
                                                className="animate-stat-preview motion-reduce:animate-none absolute inset-y-0 bg-white/60"
                                                style={{
                                                    left: `${currentPercent}%`,
                                                    width: `${deltaPercent}%`,
                                                }}
                                            />
                                        )}
                                    </div>
                                    <CommonButton
                                        variant="ghost"
                                        size="sm"
                                        className="h-7 shrink-0 px-1.5 text-2xs"
                                        disabled={!canImprove}
                                        title={canImprove
                                            ? t('survival.characterPage.improveAria', { cost, stat: label })
                                            : t('survival.characterPage.noPoints')}
                                        onPress={() => onImproveStat(stat)}
                                        onMouseEnter={() => setPreviewStat(stat)}
                                        onMouseLeave={() => setPreviewStat(null)}
                                        onFocus={() => setPreviewStat(stat)}
                                        onBlur={() => setPreviewStat(null)}
                                        {...focusNavAttributes({
                                            id: statFocusId(stat),
                                            neighbors: statNeighbors(columnIndex, rowIndex),
                                        })}
                                    >
                                        {t('survival.characterPage.improve', { cost })}
                                    </CommonButton>
                                </div>
                            </li>
                        );
                    })}
                </ul>
            ))}
        </div>
    );
}
