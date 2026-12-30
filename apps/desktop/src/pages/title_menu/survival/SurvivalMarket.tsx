import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AnimatePresence, motion } from 'framer-motion';
import { ElementIcon, UnknownIcon } from '@/assets/GalatimeIcon';
import CommonButton from '@/components/common/CommonButton';
import CommonImage from '@/components/common/CommonImage';
import { BackButton } from '@/components/common/BackButton';
import DialogueFrame from '@/components/common/DialogueFrame';
import { PAGE_FADE_TRANSITION } from '@/constants/AnimationConstants';
import { SURVIVAL_ARTHUR_UID, SURVIVAL_CHARACTER_ID } from '@/constants/SurvivalConstants';
import { focusNavAttributes } from '@/context/FocusNavigationContext';
import { useControlListener } from '@/context/GameContext';
import { playSfx } from '@/controllers/audioController';
import { usePrefersReducedMotion } from '@/hooks/usePrefersReducedMotion';
import {
    getSurvivalArena,
    getSurvivalArenaCaveat,
    loadSurvivalArenas,
} from '@/services/survival/arenaService';
import { getEntityImages } from '@/services/entityImageService';
import { getElementDataSync } from '@/types/ElementDataType';
import type { PublicAttack } from '@/types/AttackDataType';
import type { BaseStats, CharacterData, MobData } from '@/types/EntityDataType';
import type { PlayerProgression, PlayerStatKey } from '@/types/ProgressionType';
import type { ProtagonistData } from '@/types/ProtagonistType';
import type { SurvivalLine, SurvivalRun } from '@/types/SurvivalType';
import type { ProtagonistSkillError } from '@/services/protagonistService';
import {
    canSkipSurvivalRound,
    survivalRoundKind,
    type SurvivalMarketOffer,
    type SurvivalTeamMemberHealth,
} from './survivalModel';
import { SurvivalBag } from './SurvivalBag';
import { SurvivalCharacter } from './SurvivalCharacter';
import { SurvivalHub } from './SurvivalHub';
import { SurvivalShop, type ShopView } from './SurvivalShop';
import { SurvivalSkillTree } from './SurvivalSkillTree';
import { SurvivalTeam } from './SurvivalTeam';
import { statIcon } from './survivalStatIcons';

type MarketArea = 'hub' | 'shop' | 'party' | 'bag' | 'character' | 'nextRound';
const CHARACTER_TABS = ['stats', 'skillTree'] as const;
type CharacterTab = (typeof CHARACTER_TABS)[number];

interface SurvivalMarketProps {
    run: SurvivalRun;
    teamHealth: readonly SurvivalTeamMemberHealth[];
    rosterHealth: readonly SurvivalTeamMemberHealth[];
    ready: boolean;
    clearedRound: number | null;
    stock: readonly SurvivalMarketOffer[];
    progression: PlayerProgression;
    protagonist: ProtagonistData;
    attacks: readonly PublicAttack[];
    baseStats: BaseStats | null;
    characters: readonly CharacterData[] | null;
    mobs: readonly MobData[] | null;
    onRest: (uids: string[]) => void;
    onBuy: (offer: SurvivalMarketOffer) => void;
    onSetTeamSlot: (uid: string, line: SurvivalLine | null, index?: number) => void;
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
 * Every area returns to the hub; the top-left Back (and `deny`) leaves the area
 * outright, including from the Shop's Buy/Sell/Rest views, and only pauses the
 * run from the hub.
 */
export function SurvivalMarket({
    run,
    teamHealth,
    rosterHealth,
    ready,
    clearedRound,
    stock,
    progression,
    protagonist,
    attacks,
    baseStats,
    characters,
    mobs,
    onRest,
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
    const previousTabRef = useRef<CharacterTab>('stats');

    // Subpages register their own BackButton deny handler; the hub hands the key
    // to the shared pause menu.
    useControlListener(area === 'hub' ? { deny: onPause } : {}, { mutedByModal: true });

    const selectCharacterTab = (tab: CharacterTab) => {
        if (tab === characterTab) return;
        previousTabRef.current = characterTab;
        setCharacterTab(tab);
    };
    const tabDirection = CHARACTER_TABS.indexOf(characterTab)
        >= CHARACTER_TABS.indexOf(previousTabRef.current) ? 1 : -1;

    const goBack = () => {
        playSfx('click');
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

    const activeArenaDisplay = useMemo(() => {
        const arenas = loadSurvivalArenas();
        const arena = getSurvivalArena(run.arenaId, arenas);
        const caveat = getSurvivalArenaCaveat(arena, run.arenaCaveatId);
        return {
            arenaName: t(arena.nameKey),
            caveatName: caveat ? t(caveat.nameKey) : null,
        };
    }, [run.arenaId, run.arenaCaveatId, t]);

    const nextRoundKind = survivalRoundKind(run.round);
    const skipNextRound = canSkipSurvivalRound(run);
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
    const hpPercent = arthurMaxHp > 0
        ? Math.max(0, Math.min(100, (arthurCurrentHp / arthurMaxHp) * 100))
        : 0;

    return (
        <div data-focus-nav-root className="flex h-full flex-col overflow-hidden bg-gradient-to-b from-galatime-darkHover via-galatime-dark to-galatime-background text-white">
            <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b-game border-galatime-line px-4">
                <div className="flex min-w-0 items-center gap-2.5">
                    {area !== 'hub' ? (
                        <BackButton label={t('common:back')} focusId="title-menu-back" onClick={goBack} />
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
                                arenaName={activeArenaDisplay.arenaName}
                                caveatName={activeArenaDisplay.caveatName}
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
                                rosterHealth={rosterHealth}
                                characters={characters ?? []}
                                mobs={mobs ?? []}
                                view={shopView}
                                onViewChange={setShopView}
                                onRest={onRest}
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
                            <div className="grid h-full min-h-0 gap-5 lg:grid-cols-[minmax(15rem,0.6fr)_minmax(0,1.4fr)]">
                                <section
                                    aria-label={t('survival.character')}
                                    className="relative flex min-h-0 flex-col overflow-hidden border-b-game border-galatime-line"
                                >
                                    <div
                                        aria-hidden="true"
                                        className="pointer-events-none absolute inset-0 bg-galatime-line opacity-10 [mask-image:linear-gradient(to_right,black_1px,transparent_1px),linear-gradient(to_bottom,black_1px,transparent_1px)] [mask-size:32px_32px]"
                                    />
                                    <div className="relative flex min-h-0 flex-1 items-end justify-center overflow-hidden">
                                        {elements[0] && (
                                            <ElementIcon
                                                id={elements[0]}
                                                aria-hidden="true"
                                                className="pointer-events-none absolute -right-10 -top-8 z-0 h-48 w-48 opacity-15"
                                            />
                                        )}
                                        {elements[1] && (
                                            <ElementIcon
                                                id={elements[1]}
                                                aria-hidden="true"
                                                className="pointer-events-none absolute -left-10 top-1/4 z-0 h-40 w-40 opacity-15"
                                            />
                                        )}
                                        <span
                                            aria-hidden="true"
                                            className="pointer-events-none absolute bottom-0 right-0 z-0 rotate-180 whitespace-nowrap text-7xl leading-none tracking-[0.06em] text-galatime-ink/25 [writing-mode:vertical-rl]"
                                        >
                                            {t('survival.character')}
                                        </span>
                                        {portraitUrl ? (
                                            <CommonImage
                                                src={portraitUrl}
                                                alt={t('survival.character')}
                                                className="relative z-10 aspect-[5/6] h-[115%] w-auto max-w-none"
                                            />
                                        ) : (
                                            <UnknownIcon className="relative z-10 mb-4 h-32 w-32 text-galatime-lineStrong" />
                                        )}
                                        <span
                                            aria-hidden="true"
                                            className="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-[45%] bg-gradient-to-t from-galatime-dark/90 via-galatime-dark/20 to-transparent"
                                        />
                                        <DialogueFrame
                                            inset="compact"
                                            cornerSize="sm"
                                            className="z-30 opacity-40"
                                        />
                                    </div>

                                    <div className="relative z-30 shrink-0 space-y-2 bg-galatime-dark/80 px-2 pb-2 pt-3">
                                        <div className="flex items-end justify-between gap-2">
                                            <h2 className="min-w-0 truncate text-2xl uppercase leading-none tracking-[0.06em] text-white">
                                                {t('survival.character')}
                                            </h2>
                                            <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5 pb-0.5">
                                                {elements.length > 0 ? (
                                                    elements.map((element) => (
                                                        <span
                                                            key={element}
                                                            className="flex items-center gap-1 text-2xs text-galatime-inkMuted"
                                                        >
                                                            <ElementIcon id={element} className="h-4 w-4" />
                                                            {getElementDataSync(element)?.name ?? element}
                                                        </span>
                                                    ))
                                                ) : (
                                                    <span className="text-2xs text-galatime-inkFaint">
                                                        {t('survival.characterArea.noElements')}
                                                    </span>
                                                )}
                                            </div>
                                        </div>
                                        <div className="border-b-game border-galatime-lineSoft pb-2">
                                            <div className="flex items-baseline justify-between gap-3">
                                                <p className="text-2xs uppercase tracking-[0.18em] text-galatime-inkFaint">
                                                    {t('survival.characterPage.experience')}
                                                </p>
                                                <p className="text-2xs text-galatime-inkMuted">
                                                    {t('survival.characterPage.experienceProgress', {
                                                        xp: progression.xp,
                                                        next: progression.xpToNext,
                                                    })}
                                                </p>
                                            </div>
                                            <div
                                                className="relative mt-2 h-2 bg-galatime-panelInset"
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
                                        <div className="block">
                                            <span className="flex items-center gap-1.5 text-xs text-galatime-inkMuted">
                                                {statIcon('maxHp')}
                                                {t('survival.hp')}
                                            </span>
                                            <span
                                                className="mt-1 block h-2 bg-galatime-panelInset"
                                                role="progressbar"
                                                aria-label={t('survival.hp')}
                                                aria-valuemin={0}
                                                aria-valuemax={arthurMaxHp}
                                                aria-valuenow={arthurCurrentHp}
                                            >
                                                <span
                                                    className="block h-full bg-galatime-stats-health transition-[width] duration-300"
                                                    style={{ width: `${hpPercent}%` }}
                                                />
                                            </span>
                                        </div>
                                        <div className="block">
                                            <span className="flex items-center gap-1.5 text-xs text-galatime-inkMuted">
                                                {statIcon('maxMana')}
                                                {t('survival.team.mp')}
                                            </span>
                                            <span aria-hidden="true" className="mt-1 block h-2 bg-galatime-panelInset">
                                                <span className="block h-full bg-gradient-to-r from-galatime-stats-manaFrom to-galatime-stats-manaTo" />
                                            </span>
                                        </div>
                                        <div className="block">
                                            <span className="flex items-center gap-1.5 text-xs text-galatime-inkMuted">
                                                {statIcon('maxStamina')}
                                                {t('survival.team.sp')}
                                            </span>
                                            <span aria-hidden="true" className="mt-1 block h-2 bg-galatime-panelInset">
                                                <span className="block h-full bg-galatime-stats-stamina" />
                                            </span>
                                        </div>
                                    </div>

                                </section>

                                <div className="flex min-h-0 flex-col gap-2">
                                    <div
                                        role="tablist"
                                        aria-label={t('survival.characterArea.tabsLabel')}
                                        data-focus-zone="character-tabs"
                                        className="flex shrink-0 items-center gap-1.5 border-b-game border-galatime-line px-1 pb-2"
                                    >
                                        {CHARACTER_TABS.map((tab, index) => (
                                            <CommonButton
                                                key={tab}
                                                id={`character-tab-button-${tab}`}
                                                role="tab"
                                                aria-selected={characterTab === tab}
                                                aria-controls="character-panel"
                                                variant="ghost"
                                                size="sm"
                                                selected={characterTab === tab}
                                                data-focus-initial={characterTab === tab ? 'true' : undefined}
                                                onPress={() => selectCharacterTab(tab)}
                                                {...focusNavAttributes({
                                                    id: `character-tab-${tab}`,
                                                    neighbors: {
                                                        up: 'title-menu-back',
                                                        down: '@first:character-body',
                                                        left: index === 0 ? null : 'character-tab-stats',
                                                        right: index === 0 ? 'character-tab-skillTree' : null,
                                                    },
                                                })}
                                                className="h-8 px-3 text-2xs"
                                            >
                                                {t(`survival.characterArea.${tab}`)}
                                            </CommonButton>
                                        ))}
                                    </div>
                                    <div
                                        id="character-panel"
                                        role="tabpanel"
                                        aria-labelledby={`character-tab-button-${characterTab}`}
                                        data-focus-zone="character-body"
                                        data-focus-target-left="@first:character-tabs"
                                        className="min-h-0 flex-1 overflow-hidden"
                                    >
                                        <AnimatePresence mode="wait" initial={false}>
                                            <motion.div
                                                key={characterTab}
                                                initial={prefersReducedMotion
                                                    ? false
                                                    : { opacity: 0, x: tabDirection * 12 }}
                                                animate={{ opacity: 1, x: 0 }}
                                                exit={prefersReducedMotion
                                                    ? undefined
                                                    : { opacity: 0, x: -tabDirection * 12 }}
                                                transition={{
                                                    duration: prefersReducedMotion ? 0 : 0.18,
                                                    ease: 'easeOut',
                                                }}
                                                className="h-full min-h-0"
                                            >
                                                {characterTab === 'stats' ? (
                                                    <SurvivalCharacter
                                                        progression={progression}
                                                        baseStats={baseStats}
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
                                            </motion.div>
                                        </AnimatePresence>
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
                                        {skipNextRound
                                            ? t('survival.skipRound', { round: run.round })
                                            : t('survival.start', { round: run.round })}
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
