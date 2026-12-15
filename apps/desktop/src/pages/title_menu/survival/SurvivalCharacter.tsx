import { useTranslation } from 'react-i18next';
import CommonButton from '@/components/common/CommonButton';
import {
    PLAYER_STAT_COST,
    PLAYER_STAT_ORDER,
} from '@/constants/ProgressionConstants';
import { SURVIVAL_LEVEL_STAT_GROWTH } from '@/constants/SurvivalConstants';
import { canImproveStat, levelStatOverlay } from '@/services/progressionService';
import type { BaseStats } from '@/types/EntityDataType';
import type { PlayerProgression, PlayerStatKey } from '@/types/ProgressionType';

interface SurvivalCharacterProps {
    progression: PlayerProgression;
    baseStats: BaseStats | null;
    currentHp: number;
    maxHp: number;
    onLevelUp: () => void;
}

/**
 * The character page opened from the marketplace.
 *
 * One skill point buys one level: every combat stat rises by the same
 * proportion, so a level can never become a health-only purchase. Skill
 * learning spends the same points, which is why the page presents a single
 * choice instead of eight stat buttons. The flat legacy bonuses still show up
 * in the values for saves made before levels existed.
 */
export function SurvivalCharacter({
    progression,
    baseStats,
    currentHp,
    maxHp,
    onLevelUp,
}: SurvivalCharacterProps) {
    const { t } = useTranslation(['survival']);
    const canImprove = canImproveStat(progression);
    const xpProgress = progression.xpToNext > 0
        ? Math.max(0, Math.min(100, (progression.xp / progression.xpToNext) * 100))
        : 0;
    const overlay = baseStats
        ? levelStatOverlay(
            baseStats,
            progression.level,
            progression.statBonuses,
            1,
            SURVIVAL_LEVEL_STAT_GROWTH,
        )
        : {};
    const levelPercent = Math.round(SURVIVAL_LEVEL_STAT_GROWTH * 1000) / 10;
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
                    <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                            <p className="text-xs uppercase tracking-[0.16em] text-galatime-inkFaint">
                                {t('survival.characterPage.level', { level: progression.level })}
                            </p>
                            <p className="mt-1 text-base leading-none text-white">
                                {t('survival.characterPage.levelGain', { percent: levelPercent })}
                            </p>
                        </div>
                        <CommonButton
                            variant="outline"
                            size="sm"
                            className="shrink-0 justify-center"
                            disabled={!canImprove}
                            title={canImprove
                                ? t('survival.characterPage.levelUpAria', {
                                    cost: PLAYER_STAT_COST,
                                    percent: levelPercent,
                                })
                                : t('survival.characterPage.noPoints')}
                            onPress={onLevelUp}
                        >
                            {t('survival.characterPage.levelUp', { cost: PLAYER_STAT_COST })}
                        </CommonButton>
                    </div>
                    <p className="mt-3 text-xs uppercase tracking-[0.12em] text-galatime-inkFaint">
                        {canImprove
                            ? t('survival.characterPage.hint', { cost: PLAYER_STAT_COST })
                            : t('survival.characterPage.noPoints')}
                    </p>
                </div>

                <ul className="mt-3 grid gap-2 sm:grid-cols-2">
                    {PLAYER_STAT_ORDER.map((stat) => {
                        const label = t(`survival.characterPage.stats.${stat}`);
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
                            </li>
                        );
                    })}
                </ul>
            </div>
        </div>
    );
}
