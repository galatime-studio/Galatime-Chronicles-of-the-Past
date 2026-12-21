import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AnimatePresence, motion } from 'framer-motion';
import { ElementIcon, UnknownIcon } from '@/assets/GalatimeIcon';
import CommonButton from '@/components/common/CommonButton';
import CommonImage from '@/components/common/CommonImage';
import { BackButton } from '@/components/common/BackButton';
import { PAGE_FADE_TRANSITION } from '@/constants/AnimationConstants';
import { SURVIVAL_ARTHUR_UID, SURVIVAL_CHARACTER_ID } from '@/constants/SurvivalConstants';
import { useControlListener } from '@/context/GameContext';
import { playSfx } from '@/controllers/audioController';
import { usePrefersReducedMotion } from '@/hooks/usePrefersReducedMotion';
import { getEntityImages } from '@/services/entityImageService';
import { getElementDataSync } from '@/types/ElementDataType';
import type { PublicAttack } from '@/types/AttackDataType';
import type { BaseStats, CharacterData, MobData } from '@/types/EntityDataType';
import type { PlayerProgression, PlayerStatKey } from '@/types/ProgressionType';
import type { ProtagonistData } from '@/types/ProtagonistType';
import type { SurvivalLine, SurvivalRun } from '@/types/SurvivalType';
import type { ProtagonistSkillError } from '@/services/protagonistService';
import {
    survivalRoundKind,
    type SurvivalMarketOffer,
    type SurvivalTeamMemberHealth,
} from './survivalModel';
import { SurvivalBag } from './SurvivalBag';
import { SurvivalCharacter } from './SurvivalCharacter';
import { SurvivalHealthMeter } from './SurvivalHealthMeter';
import { SurvivalHub } from './SurvivalHub';
import { SurvivalShop, type ShopView } from './SurvivalShop';
import { SurvivalSkillTree } from './SurvivalSkillTree';
import { SurvivalTeam } from './SurvivalTeam';

type MarketArea = 'hub' | 'shop' | 'party' | 'bag' | 'character' | 'nextRound';
type CharacterTab = 'stats' | 'skillTree';

interface SurvivalMarketProps {
    run: SurvivalRun;
    teamHealth: readonly SurvivalTeamMemberHealth[];
    ready: boolean;
    canHeal: boolean;
    clearedRound: number | null;
    stock: readonly SurvivalMarketOffer[];
    progression: PlayerProgression;
    protagonist: ProtagonistData;
    attacks: readonly PublicAttack[];
    baseStats: BaseStats | null;
    characters: readonly CharacterData[] | null;
    mobs: readonly MobData[] | null;
    onHeal: () => void;
    onBuy: (offer: SurvivalMarketOffer) => void;
    onSetTeamSlot: (uid: string, line: SurvivalLine | null) => void;
    onSell: (uid: string, price: number) => void;
    onUpgradeRecruit: (uid: string) => void;
    onImproveStat: (stat: PlayerStatKey) => void;
    onLearnSkill: (skillId: string) => Promise<ProtagonistSkillError | null>;
    onUpgradeSkill: (skillId: string) => Promise<ProtagonistSkillError | null>;
    onEquipSkill: (skillId: string, slotIndex: number) => void;
    onUnequipSkill: (slotIndex: number) => void;
    onStart: () => void;
    onPause: () => void;
    onSellItem: (itemId: string, price: number) => void;
    onDropItem: (itemId: string) => void;
}

/**
 * The Survival marketplace: a hub with the Shop & Inn, Bag, Party, Character
 * and Next Round areas.
 *
 * Navigation is a small stack: areas return to the hub, and the Shop's
 * Buy/Sell/Rest views return to the Shop keeper first. `deny` walks back through
 * the stack and only pauses the run from the hub.
 */
export function SurvivalMarket({
    run,
    teamHealth,
    ready,
    canHeal,
    clearedRound,
    stock,
    progression,
    protagonist,
    attacks,
    baseStats,
    characters,
    mobs,
    onHeal,
    onBuy,
    onSetTeamSlot,
    onSell,
    onUpgradeRecruit,
    onImproveStat,
    onLearnSkill,
    onUpgradeSkill,
    onEquipSkill,
    onUnequipSkill,
    onStart,
    onPause,
    onSellItem,
    onDropItem,
}: SurvivalMarketProps) {
    const { t } = useTranslation(['survival', 'common']);
    const prefersReducedMotion = usePrefersReducedMotion();
    const [area, setArea] = useState<MarketArea>('hub');
    const [shopView, setShopView] = useState<ShopView>('talk');
    const [characterTab, setCharacterTab] = useState<CharacterTab>('stats');

    // Subpages register their own BackButton deny handler; the hub hands the key
    // to the shared pause menu.
    useControlListener(area === 'hub' ? { deny: onPause } : {}, { mutedByModal: true });

    const goBack = () => {
        playSfx('click');
        if (area === 'shop' && shopView !== 'talk') {
            setShopView('talk');
            return;
        }
        setArea('hub');
    };

    const areaTitle = area === 'hub'
        ? t('survival.hub.title')
        : area === 'shop'
            ? t('survival.hub.shopInn')
            : area === 'party'
                ? t('survival.hub.party')
                : area === 'bag'
                    ? t('survival.hub.bag')
                    : area === 'character'
                        ? t('survival.hub.character')
                        : t('survival.hub.nextRound');

    const nextRoundKind = survivalRoundKind(run.round);
    const nextRoundHint = nextRoundKind === 'boss'
        ? t('survival.nextRoundArea.hintBoss')
        : nextRoundKind === 'miniBoss'
            ? t('survival.nextRoundArea.hintMiniBoss')
            : t('survival.nextRoundArea.hintNormal');

    const arthurHealth = teamHealth.find((member) => member.uid === SURVIVAL_ARTHUR_UID)
        ?? teamHealth[0]
        ?? null;
    const arthurCurrentHp = arthurHealth?.currentHp ?? run.hp ?? run.maxHp;
    const arthurMaxHp = arthurHealth?.maxHp ?? run.maxHp;
    const portraitUrl = getEntityImages({
        type: 'character',
        id: SURVIVAL_CHARACTER_ID,
        name: 'Arthur',
    })[0]?.url;
    const elements = protagonist.elements.filter(
        (element): element is string => typeof element === 'string' && element.length > 0,
    );
    const xpProgress = progression.xpToNext > 0
        ? Math.max(0, Math.min(100, (progression.xp / progression.xpToNext) * 100))
        : 0;

    return (
        <div className="flex h-full flex-col overflow-hidden bg-gradient-to-b from-galatime-darkHover via-galatime-dark to-galatime-background text-white">
            <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b-game border-galatime-line px-4">
                <div className="flex min-w-0 items-center gap-2.5">
                    {area !== 'hub' ? (
                        <BackButton label={t('common.back')} onClick={goBack} />
                    ) : (
                        <span aria-hidden="true" className="h-8 w-8 shrink-0" />
                    )}
                    <h1 className="truncate text-lg uppercase tracking-[0.22em] text-white">
                        {areaTitle}
                    </h1>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                    <div
                        className="flex h-7 items-center gap-1.5 border-game border-galatime-line bg-galatime-dark/70 px-2.5 text-xs text-galatime-warning"
                        aria-label={t('survival.coinsAria', { coins: run.coins })}
                    >
                        <CommonImage src="/images/ui/coin.png" alt="" className="h-4 w-4" />
                        <span>{run.coins}</span>
                    </div>
                    <div className="flex h-7 items-center gap-1.5 border-game border-galatime-line bg-galatime-dark/70 px-2.5 text-xs text-galatime-accent">
                        {t('survival.characterPage.skillPointsOwned', {
                            total: progression.skillPoints,
                        })}
                    </div>
                </div>
            </header>

            <main className="relative min-h-0 flex-1 overflow-hidden p-3 sm:p-4">
                <AnimatePresence mode="wait" initial={false}>
                    <motion.div
                        key={area}
                        initial={prefersReducedMotion ? false : { opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={prefersReducedMotion ? undefined : { opacity: 0 }}
                        transition={PAGE_FADE_TRANSITION}
                        className="flex h-full min-h-0 flex-col"
                    >
                        {area === 'hub' && (
                            <SurvivalHub
                                clearedRound={clearedRound}
                                onOpenShop={() => {
                                    setShopView('talk');
                                    setArea('shop');
                                }}
                                onOpenBag={() => setArea('bag')}
                                onOpenParty={() => setArea('party')}
                                onOpenCharacter={() => setArea('character')}
                                onOpenNextRound={() => setArea('nextRound')}
                            />
                        )}

                        {area === 'shop' && (
                            <SurvivalShop
                                run={run}
                                stock={stock}
                                ready={ready}
                                canHeal={canHeal}
                                teamHealth={teamHealth}
                                characters={characters ?? []}
                                mobs={mobs ?? []}
                                view={shopView}
                                onViewChange={setShopView}
                                onHeal={onHeal}
                                onBuy={onBuy}
                                onSellItem={onSellItem}
                            />
                        )}

                        {area === 'party' && (
                            <SurvivalTeam
                                run={run}
                                characters={characters ?? []}
                                mobs={mobs ?? []}
                                progression={progression}
                                baseStats={baseStats}
                                teamHealth={teamHealth}
                                onSetSlot={onSetTeamSlot}
                                onSell={onSell}
                                onUpgrade={onUpgradeRecruit}
                            />
                        )}

                        {area === 'bag' && <SurvivalBag run={run} onDropItem={onDropItem} />}

                        {area === 'character' && (
                            <div className="grid h-full min-h-0 gap-4 lg:grid-cols-5">
                                <aside className="flex min-h-0 flex-col overflow-y-auto border-game border-galatime-line bg-galatime-dark/50 p-4 lg:col-span-2">
                                    <div className="flex items-center gap-3">
                                        {portraitUrl ? (
                                            <CommonImage
                                                src={portraitUrl}
                                                alt={t('survival.character')}
                                                className="h-20 w-20 shrink-0"
                                            />
                                        ) : (
                                            <UnknownIcon className="h-16 w-16 shrink-0 text-galatime-lineStrong" />
                                        )}
                                        <div className="min-w-0 flex-1">
                                            <p className="truncate text-xl uppercase tracking-[0.16em] text-white">
                                                {t('survival.character')}
                                            </p>
                                            <div className="mt-2 flex flex-wrap items-center gap-1.5">
                                                {elements.length > 0 ? (
                                                    elements.map((element) => (
                                                        <span
                                                            key={element}
                                                            className="flex items-center gap-1 bg-galatime-background px-2 py-1 text-xs text-white"
                                                        >
                                                            <ElementIcon id={element} className="h-3.5 w-3.5" />
                                                            {getElementDataSync(element)?.name ?? element}
                                                        </span>
                                                    ))
                                                ) : (
                                                    <span className="text-xs text-galatime-inkFaint">
                                                        {t('survival.characterArea.noElements')}
                                                    </span>
                                                )}
                                            </div>
                                        </div>
                                    </div>

                                    <div className="mt-4">
                                        <p className="text-2xs uppercase tracking-[0.18em] text-galatime-inkFaint">
                                            {t('survival.hp')}
                                        </p>
                                        <SurvivalHealthMeter
                                            value={arthurCurrentHp}
                                            max={arthurMaxHp}
                                            showLabel={false}
                                            className="mt-1.5 w-full"
                                        />
                                    </div>

                                    <div className="mt-4 border-game border-galatime-line bg-galatime-darkHover/40 p-3">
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
                                </aside>

                                <div className="flex min-h-0 flex-col gap-3 lg:col-span-3">
                                    <div
                                        role="tablist"
                                        aria-label={t('survival.characterArea.tabsLabel')}
                                        className="flex shrink-0 items-center gap-1.5"
                                    >
                                        {(['stats', 'skillTree'] as const).map((tab) => (
                                            <CommonButton
                                                key={tab}
                                                role="tab"
                                                aria-selected={characterTab === tab}
                                                variant="ghost"
                                                size="sm"
                                                selected={characterTab === tab}
                                                onPress={() => setCharacterTab(tab)}
                                                className="h-8 px-3 text-2xs"
                                            >
                                                {t(`survival.characterArea.${tab}`)}
                                            </CommonButton>
                                        ))}
                                    </div>
                                    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                                        {characterTab === 'stats' ? (
                                            <SurvivalCharacter
                                                progression={progression}
                                                baseStats={baseStats}
                                                embedded
                                                onImproveStat={onImproveStat}
                                            />
                                        ) : (
                                            <SurvivalSkillTree
                                                protagonist={protagonist}
                                                progression={progression}
                                                inventory={run.inventory}
                                                attacks={attacks}
                                                embedded
                                                onLearnSkill={onLearnSkill}
                                                onUpgradeSkill={onUpgradeSkill}
                                                onEquipSkill={onEquipSkill}
                                                onUnequipSkill={onUnequipSkill}
                                            />
                                        )}
                                    </div>
                                </div>
                            </div>
                        )}

                        {area === 'nextRound' && (
                            <div className="flex h-full items-center justify-center">
                                <div className="w-full max-w-md border-game border-galatime-primary/60 bg-galatime-dark/85 p-6 text-center shadow-[0_0_40px_rgba(109,114,202,0.18)]">
                                    <p className="text-xs uppercase tracking-[0.3em] text-galatime-inkFaint">
                                        {t('survival.hub.nextRound')}
                                    </p>
                                    <h2 className="mt-2 text-3xl uppercase tracking-[0.18em] text-white">
                                        {t('survival.round', { round: run.round })}
                                    </h2>
                                    <p className="mt-3 text-xs leading-6 text-galatime-inkMuted">
                                        {nextRoundHint}
                                    </p>
                                    <CommonButton
                                        variant="primary"
                                        size="lg"
                                        particles
                                        className="mt-5 w-full justify-center border-galatime-primaryHover bg-galatime-primary text-white hover:bg-galatime-primaryHover"
                                        disabled={!ready}
                                        onPress={onStart}
                                    >
                                        {t('survival.start', { round: run.round })}
                                    </CommonButton>
                                </div>
                            </div>
                        )}
                    </motion.div>
                </AnimatePresence>
            </main>
        </div>
    );
}
