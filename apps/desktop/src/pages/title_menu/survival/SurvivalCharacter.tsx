import { useTranslation } from 'react-i18next';
import CommonButton from '@/components/common/CommonButton';
import { PLAYER_STAT_ORDER } from '@/constants/ProgressionConstants';
import {
    canImproveStat,
    progressionStatOverlay,
    statBonusPercent,
    statUpgradeCost,
} from '@/services/progressionService';
import type { BaseStats } from '@/types/EntityDataType';
import type { PlayerProgression, PlayerStatKey } from '@/types/ProgressionType';

interface SurvivalCharacterProps {
    progression: PlayerProgression;
    baseStats: BaseStats | null;
    currentHp: number;
    maxHp: number;
    onImproveStat: (stat: PlayerStatKey) => void;
}

/**
 * The character page opened from the marketplace.
 *
 * Each parameter is upgraded separately with skill points: one purchase adds a
 * fixed flat gain, and its price rises from 1 to 4 SKP as the accumulated bonus
 * grows relative to the parameter's base value. Skill learning spends the same
 * points, so every card offers its own purchase button.
 */
export function SurvivalCharacter({
    progression,
    baseStats,
    currentHp,
    maxHp,
    onImproveStat,
}: SurvivalCharacterProps) {
    const { t } = useTranslation(['survival']);
    const xpProgress = progression.xpToNext > 0
        ? Math.max(0, Math.min(100, (progression.xp / progression.xpToNext) * 100))
        : 0;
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

    const statValue = (stat: PlayerStatKey): string => {
        if (stat === 'maxHp') return `${currentHp} / ${maxHp}`;
        const value = overlay[combatKey[stat]];
        return typeof value === 'number' ? Math.round(value).toLocaleString() : '-';
    };

    return (
        <div className="flex flex-col border-game border-galatime-line bg-galatime-dark/50 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
            <div className="flex shrink-0 items-center justify-between gap-3 border-b-game border-galatime-line px-3 py-2">
                <h2 className="text-xs uppercase tracking-[0.3em] text-galatime-inkFaint">
                    {t('survival.characterPage.title')}
                </h2>
                <p className="text-xs text-galatime-accent">
                    {t('survival.characterPage.skillPointsOwned', { total: progression.skillPoints })}
                </p>
            </div>

            <div className="p-3 sm:p-4">
                <div className="border-game border-galatime-line bg-galatime-darkHover/40 p-3">
                    <div className="flex items-baseline justify-between gap-3">
                        <p className="text-xs uppercase tracking-[0.2em] text-galatime-inkFaint">
                            {t('survival.characterPage.experience')}
                        </p>
                        <p className="text-xs leading-none text-galatime-inkMuted">
                            {t('survival.characterPage.experienceProgress', {
                                xp: progression.xp,
                                next: progression.xpToNext,
                            })}
                        </p>
                    </div>
                    <div
                        className="relative mt-2 h-2.5 border-game border-galatime-line bg-galatime-background p-0.5"
                        role="progressbar"
                        aria-label={t('survival.characterPage.experience')}
                        aria-valuemin={0}
                        aria-valuemax={progression.xpToNext}
                        aria-valuenow={progression.xp}
                    >
                        <div
                            className="relative h-full bg-galatime-primary transition-[width] duration-300"
                            style={{ width: `${xpProgress}%` }}
                        >
                            <span className="absolute left-full top-1/2 h-2.5 w-1 -translate-y-1/2 bg-galatime-ink" />
                        </div>
                    </div>
                </div>

                <div className="mt-3 border-game border-galatime-line bg-galatime-darkHover/40 p-3">
                    <p className="text-xs uppercase tracking-[0.12em] text-galatime-inkFaint">
                        {progression.skillPoints > 0
                            ? t('survival.characterPage.hint')
                            : t('survival.characterPage.noPoints')}
                    </p>
                </div>

                <ul className="mt-3 grid gap-2 sm:grid-cols-2">
                    {PLAYER_STAT_ORDER.map((stat) => {
                        const label = t(`survival.characterPage.stats.${stat}`);
                        const bonus = progression.statBonuses[stat] ?? 0;
                        const percent = baseStats
                            ? Math.round(statBonusPercent(progression, stat, baseStats) * 10) / 10
                            : 0;
                        const cost = baseStats ? statUpgradeCost(progression, stat, baseStats) : 1;
                        const canImprove = baseStats !== null
                            && canImproveStat(progression, stat, baseStats);
                        return (
                            <li
                                key={stat}
                                className="flex flex-col gap-1 border-game border-galatime-line bg-galatime-darkHover/40 p-2.5"
                            >
                                <p className="truncate text-xs uppercase tracking-[0.16em] text-galatime-inkFaint">
                                    {label}
                                </p>
                                <p className="mt-1 text-base leading-none text-white">
                                    {statValue(stat)}
                                </p>
                                <p
                                    className={`text-xs leading-none ${
                                        bonus > 0 ? 'text-galatime-accent' : 'text-galatime-inkFaint'
                                    }`}
                                >
                                    {t('survival.characterPage.bonus', {
                                        bonus: `+${bonus}`,
                                        percent: `${percent}%`,
                                    })}
                                </p>
                                <CommonButton
                                    variant="outline"
                                    size="sm"
                                    className="mt-1 w-full justify-center"
                                    disabled={!canImprove}
                                    title={canImprove
                                        ? t('survival.characterPage.improveAria', { cost, stat: label })
                                        : t('survival.characterPage.noPoints')}
                                    onPress={() => onImproveStat(stat)}
                                >
                                    {t('survival.characterPage.improve', { cost })}
                                </CommonButton>
                            </li>
                        );
                    })}
                </ul>
            </div>
        </div>
    );
}
