import { useTranslation } from 'react-i18next';
import CommonButton from '@/components/common/CommonButton';
import CommonImage from '@/components/common/CommonImage';
import { UnknownIcon } from '@/assets/GalatimeIcon';
import { SURVIVAL_PACK_PRICE } from '@/constants/SurvivalConstants';
import type { SurvivalRun } from '@/types/SurvivalType';
import { isSurvivalArthur, survivalPackOdds, type SurvivalPackEntity } from './survivalModel';
import { RARITY_BAR, RARITY_CLASS } from './survivalPresentation';

interface SurvivalPacksProps {
    run: SurvivalRun;
    /** Every entity this run's pack may draw. */
    pool: readonly SurvivalPackEntity[];
    onBuy: () => void;
}

/**
 * The recruit pack stand.
 *
 * A single pack tier: one fixed price, one draw from the combined character and
 * mob pool. The odds panel reflects the pool that actually exists this run, so
 * a missing rarity is never advertised.
 */
export function SurvivalPacks({ run, pool, onBuy }: SurvivalPacksProps) {
    const { t } = useTranslation(['survival']);
    const odds = survivalPackOdds(pool);
    const empty = pool.length === 0;
    const affordable = run.coins >= SURVIVAL_PACK_PRICE;
    const canBuy = !empty && affordable;
    const recruits = run.roster.filter((entry) => (
        !isSurvivalArthur(entry.entityType, entry.entityId)
    )).length;

    return (
        <div className="flex flex-col border-game border-white/10 bg-galatime-dark/50 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
            <div className="flex shrink-0 items-center justify-between border-b-game border-white/10 px-3 py-2">
                <h2 className="text-[0.65rem] uppercase tracking-[0.3em] text-white/45">
                    {t('survival.packs.title')}
                </h2>
                <p className="text-[0.6rem] uppercase tracking-[0.12em] text-white/35">
                    {t('survival.packs.collection', { count: recruits })}
                </p>
            </div>

            <div className="grid gap-3 p-3 sm:p-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
                <div className="flex flex-col border-game border-galatime-primary/40 bg-galatime-darkHover/70 p-3 sm:p-4">
                    <div className="relative flex min-h-44 items-center justify-center border-game border-white/10 bg-galatime-background">
                        <span className="absolute left-3 top-3 text-[0.55rem] uppercase tracking-[0.24em] text-galatime-accent/80">
                            {t('survival.packs.kicker')}
                        </span>
                        <UnknownIcon className="h-20 w-20 text-galatime-primary/45" />
                    </div>

                    <div className="mt-4 flex flex-1 flex-col">
                        <p className="text-sm uppercase tracking-[0.12em] text-white">
                            {t('survival.packs.name')}
                        </p>
                        <p className="mt-2 max-w-xl text-sm leading-relaxed text-white/50">
                            {t('survival.packs.description')}
                        </p>

                        <div className="mt-auto flex flex-wrap items-center justify-between gap-3 pt-4">
                            <span className="flex items-center gap-1.5 text-lg text-galatime-warning">
                                <CommonImage src="/images/ui/coin.png" alt="" className="size-4" />
                                {SURVIVAL_PACK_PRICE}
                            </span>
                            <div className="flex flex-col items-end gap-1">
                                <CommonButton
                                    variant="primary"
                                    particles
                                    disabled={!canBuy}
                                    onPress={onBuy}
                                >
                                    {t('survival.packs.buy')}
                                </CommonButton>
                                {empty ? (
                                    <span className="text-[0.6rem] uppercase tracking-[0.12em] text-white/35">
                                        {t('survival.packs.empty')}
                                    </span>
                                ) : !affordable ? (
                                    <span className="text-[0.6rem] uppercase tracking-[0.12em] text-white/35">
                                        {t('survival.packs.needCoins')}
                                    </span>
                                ) : null}
                            </div>
                        </div>
                    </div>
                </div>

                <div className="border-game border-white/10 bg-galatime-background/60 p-3">
                    <p className="text-[0.6rem] uppercase tracking-[0.24em] text-white/40">
                        {t('survival.packs.odds')}
                    </p>

                    {odds.length === 0 ? (
                        <p className="mt-3 text-sm leading-relaxed text-white/45">
                            {t('survival.packs.empty')}
                        </p>
                    ) : (
                        <ul className="mt-3 flex flex-col gap-2.5">
                            {odds.map((odd) => (
                                <li key={odd.rarity}>
                                    <div className="flex items-center justify-between gap-2 text-[0.65rem] uppercase tracking-[0.14em]">
                                        <span className={RARITY_CLASS[odd.rarity]}>
                                            {t(`survival.rarity.${odd.rarity}`)}
                                        </span>
                                        <span className="text-white/55">
                                            {Math.round(odd.chance * 100)}%
                                        </span>
                                    </div>
                                    <div className="mt-1 h-1.5 bg-white/10">
                                        <div
                                            className={`h-full ${RARITY_BAR[odd.rarity]}`}
                                            style={{ width: `${Math.round(odd.chance * 100)}%` }}
                                        />
                                    </div>
                                </li>
                            ))}
                        </ul>
                    )}

                    <p className="mt-4 text-[0.6rem] uppercase leading-relaxed tracking-[0.1em] text-white/30">
                        {t('survival.packs.oddsLabel')}
                    </p>
                </div>
            </div>
        </div>
    );
}
