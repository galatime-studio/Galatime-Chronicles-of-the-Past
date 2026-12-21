import { useTranslation } from 'react-i18next';
import CommonButton from '@/components/common/CommonButton';
import StatBar from '@/components/common/StatBar';
import { PLAYER_STAT_ORDER } from '@/constants/ProgressionConstants';
import { SURVIVAL_STAT_DISPLAY_MAX } from '@/constants/SurvivalConstants';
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
    /** Hides the panel's own title strip when hosted inside the Character area. */
    embedded?: boolean;
    onImproveStat: (stat: PlayerStatKey) => void;
}

/**
 * The character stats panel opened from the marketplace.
 *
 * Each parameter is upgraded separately with skill points: one purchase adds a
 * fixed flat gain, and its price rises from 1 to 4 SKP as the accumulated bonus
 * grows relative to the parameter's base value. Skill learning spends the same
 * points, so every card offers its own purchase button.
 */
export function SurvivalCharacter({
    progression,
    baseStats,
    embedded = false,
    onImproveStat,
}: SurvivalCharacterProps) {
    const { t } = useTranslation(['survival']);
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
        <div className="flex flex-col border-game border-galatime-line bg-galatime-dark/50 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
            {!embedded && (
                <div className="flex shrink-0 items-center justify-between gap-3 border-b-game border-galatime-line px-3 py-2">
                    <h2 className="text-xs uppercase tracking-[0.3em] text-galatime-inkFaint">
                        {t('survival.characterPage.title')}
                    </h2>
                    <p className="text-xs text-galatime-accent">
                        {t('survival.characterPage.skillPointsOwned', { total: progression.skillPoints })}
                    </p>
                </div>
            )}

            <div className="p-3 sm:p-4">
                <div className="border-game border-galatime-line bg-galatime-darkHover/40 p-3">
                    <p className="text-xs uppercase tracking-[0.12em] text-galatime-inkFaint">
                        {progression.skillPoints > 0
                            ? t('survival.characterPage.hint')
                            : t('survival.characterPage.noPoints')}
                    </p>
                </div>

                <ul className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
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
                                <StatBar
                                    label={label}
                                    value={statValue(stat)}
                                    max={SURVIVAL_STAT_DISPLAY_MAX[stat]}
                                    showValue={false}
                                    compact
                                />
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
