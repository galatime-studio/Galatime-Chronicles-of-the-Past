import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import CommonButton from '@/components/common/CommonButton';
import CommonImage from '@/components/common/CommonImage';
import CommonTooltipCard from '@/components/common/CommonTooltipCard';
import DialogueFrame from '@/components/common/DialogueFrame';
import { DialogueBox } from '@/components/game/dialogue/DialogueBox';
import {
    BagIcon,
    ChevronLeft,
    ChevronRight,
    DeathIcon,
    ItemsIcon,
    PersonIcon,
    RestIcon,
    UNKNOWN_ELEMENT_ICON,
    UnknownIcon,
} from '@/assets/GalatimeIcon';
import { SURVIVAL_ARTHUR_UID } from '@/constants/SurvivalConstants';
import { playSfx } from '@/controllers/audioController';
import type { DialogueSessionSnapshot } from '@/hooks/useDialogueSession';
import { getItemDefinition } from '@/services/inventory/itemService';
import { loadSurvivalMarket } from '@/services/survival/marketService';
import type { CharacterData, MobData } from '@/types/EntityDataType';
import type { ItemDefinition } from '@/types/InventoryType';
import type { SurvivalRun } from '@/types/SurvivalType';
import {
    canBuySurvivalItem,
    canRestSurvivalMembers,
    isSurvivalOfferPurchased,
    isSurvivalRecruitFallen,
    runBossesDefeated,
    survivalItemSellPrice,
    survivalRestCost,
    survivalRestHealedHp,
    survivalRoundKind,
    type SurvivalMarketOffer,
    type SurvivalTeamMemberHealth,
} from './survivalModel';
import {
    RARITY_CLASS,
    itemEffectSummary,
    survivalEntityDisplay,
} from './survivalPresentation';
import { SurvivalHealthMeter } from './SurvivalHealthMeter';

export type ShopView = 'talk' | 'buy' | 'sell' | 'rest';

interface SurvivalShopProps {
    run: SurvivalRun;
    stock: readonly SurvivalMarketOffer[];
    ready: boolean;
    rosterHealth: readonly SurvivalTeamMemberHealth[];
    characters: readonly CharacterData[];
    mobs: readonly MobData[];
    view: ShopView;
    onViewChange: (view: ShopView) => void;
    onRest: (uids: string[]) => void;
    onBuy: (offer: SurvivalMarketOffer) => void;
    onSellItem: (itemId: string, price: number) => void;
}

interface OwnedItem {
    item: ItemDefinition;
    quantity: number;
    sellPrice: number;
}

const SHELF_SLOTS = 6;

/** Item icon, falling back to the unknown glyph when art is missing. */
function ItemArt({ itemId, className }: { itemId: string; className: string }) {
    return (
        <CommonImage
            src={`/images/items/${itemId}.png`}
            alt=""
            fallbackSrc={UNKNOWN_ELEMENT_ICON}
            className={className}
        />
    );
}

/**
 * Shop & Inn: two columns throughout.
 *
 * Left column is the counter stage (wares resting on the shelf board, Olivia
 * behind the counter, and the real dialogue box below the stage driven by
 * `survival_shop.yaml`). The shelf is scenery except in Buy, where its wares
 * can be selected and the selected ware floats its description tooltip
 * underneath. The right column swaps between the talk actions and the
 * Buy / Sell / Rest panels.
 */
export function SurvivalShop({
    run,
    stock,
    ready,
    rosterHealth,
    characters,
    mobs,
    view,
    onViewChange,
    onRest,
    onBuy,
    onSellItem,
}: SurvivalShopProps) {
    const { t } = useTranslation(['survival', 'common']);
    const [selectedOfferKey, setSelectedOfferKey] = useState(stock[0]?.key ?? '');
    const [selectedSellId, setSelectedSellId] = useState('');
    const [selectedRestUids, setSelectedRestUids] = useState<string[]>([]);
    const [talkActive, setTalkActive] = useState(false);
    const [dialogueEpoch, setDialogueEpoch] = useState(0);
    const [choiceSlot, setChoiceSlot] = useState<HTMLElement | null>(null);

    const market = useMemo(() => loadSurvivalMarket(), []);

    const owned = useMemo<OwnedItem[]>(() => Object.entries(run.inventory).flatMap(([itemId, quantity]) => {
        if (quantity <= 0) return [];
        const item = getItemDefinition(itemId);
        if (!item) return [];
        return [{
            item,
            quantity,
            sellPrice: survivalItemSellPrice(item, market),
        }];
    }).sort((a, b) => a.item.name.localeCompare(b.item.name)), [run.inventory, market]);

    const shelfOffers = useMemo(() => stock.slice(0, SHELF_SLOTS), [stock]);

    const selectedOffer = shelfOffers.find((offer) => offer.key === selectedOfferKey)
        ?? shelfOffers[0]
        ?? null;
    const selectedSellItem = owned.find((entry) => entry.item.id === selectedSellId)
        ?? owned[0]
        ?? null;

    const selectedOwned = selectedOffer?.kind === 'item'
        ? run.inventory[selectedOffer.item.id] ?? 0
        : 0;
    const selectedPurchased = selectedOffer !== null && isSurvivalOfferPurchased(run, selectedOffer.key);
    const selectedCanBuy = selectedOffer !== null
        && ready
        && !selectedPurchased
        && (
            selectedOffer.kind === 'item'
                ? canBuySurvivalItem(run, selectedOffer.item, selectedOffer.price)
                : run.coins >= selectedOffer.price
        );
    const buyHint = !selectedOffer
        ? undefined
        : selectedPurchased
            ? t('survival.shop.bought')
            : run.coins < selectedOffer.price
                ? t('survival.shop.needCoins')
                : selectedOffer.kind === 'item'
                    && selectedOffer.item.max_stack !== null
                    && selectedOwned >= selectedOffer.item.max_stack
                    ? t('survival.shop.stackFull')
                    : undefined;

    const restingUids = run.resting ?? [];
    const selectedRest = selectedRestUids.filter((uid) => (
        !restingUids.includes(uid)
        && (
            run.team.some((slot) => slot.uid === uid)
            || isSurvivalRecruitFallen(run, uid)
        )
    ));
    const restCostPerCharacter = survivalRestCost(runBossesDefeated(run));
    const restTotalCost = restCostPerCharacter * selectedRest.length;
    const restMemberMaxHp = useMemo(
        () => Object.fromEntries(rosterHealth.map((member) => [member.uid, member.maxHp])),
        [rosterHealth],
    );
    const restArthurMaxHp = restMemberMaxHp[SURVIVAL_ARTHUR_UID] ?? 1;
    const canPayRest = ready && canRestSurvivalMembers(
        run,
        selectedRest,
        restArthurMaxHp,
        restMemberMaxHp,
    );
    const restingWholeTeam = run.team.length > 0
        && run.team.every((slot) => selectedRest.includes(slot.uid));
    const restHint = selectedRest.length === 0
        ? undefined
        : run.coins < restTotalCost
            ? t('survival.shopActions.needCoins')
            : survivalRoundKind(run.round) !== 'normal' && restingWholeTeam
                ? t('survival.shopActions.restBlocked')
                : undefined;

    const restRows = useMemo(() => {
        const healthByUid = new Map(rosterHealth.map((member) => [member.uid, member]));
        return run.roster.flatMap((entry) => {
            const resting = restingUids.includes(entry.uid);
            const fallen = isSurvivalRecruitFallen(run, entry.uid);
            const inTeam = run.team.some((slot) => slot.uid === entry.uid);
            if (!resting && !inTeam && !fallen) return [];
            const health = healthByUid.get(entry.uid);
            if (!health) return [];
            const display = survivalEntityDisplay(entry.entityType, entry.entityId, characters, mobs);
            return [{
                uid: entry.uid,
                name: display?.name ?? entry.entityId ?? entry.uid,
                imageUrl: display?.imageUrl,
                entityType: display?.entityType === 'mob' ? 'mob' as const : 'character' as const,
                currentHp: health.currentHp,
                maxHp: health.maxHp,
                healedHp: survivalRestHealedHp(health.currentHp, health.maxHp),
                resting,
                dead: fallen,
                selected: selectedRest.includes(entry.uid),
            }];
        });
    }, [run, restingUids, rosterHealth, characters, mobs, selectedRest]);

    const toggleRestUid = (uid: string) => {
        playSfx('click');
        setSelectedRestUids((current) => (
            current.includes(uid)
                ? current.filter((candidate) => candidate !== uid)
                : [...current, uid]
        ));
    };

    const inTalk = talkActive && view === 'talk';
    const dialogueScene = view === 'talk' ? (inTalk ? 'talk' : 'greeting') : view;
    const dialogueSessionKey = `${dialogueScene}:${dialogueEpoch}`;

    // Leaving the Talk page ends an active conversation without restarting it
    // when the player comes back later.
    useEffect(() => {
        if (view !== 'talk') {
            setTalkActive(false);
        }
    }, [view]);

    const handleDialogueSessionChange = useCallback((snapshot: DialogueSessionSnapshot) => {
        // A finished Talk conversation returns the page to Olivia's greeting.
        if (snapshot.status === 'completed') {
            setTalkActive(false);
        }
    }, []);

    const handleDialogueExit = useCallback(() => {
        setTalkActive(false);
        setDialogueEpoch((epoch) => epoch + 1);
    }, []);

    const handleAction = (action: ShopView) => {
        if (action === 'talk') {
            setTalkActive(true);
            setDialogueEpoch((epoch) => epoch + 1);
            return;
        }

        setTalkActive(false);
        onViewChange(action);
    };

    const actions: Array<{ id: ShopView; label: string; icon: ReactNode }> = [
        { id: 'talk', label: t('survival.shopActions.talk'), icon: <PersonIcon className="h-5 w-5" /> },
        { id: 'buy', label: t('survival.shopActions.buy'), icon: <BagIcon className="h-5 w-5" /> },
        { id: 'sell', label: t('survival.shopActions.sell'), icon: <ItemsIcon className="h-5 w-5" /> },
        { id: 'rest', label: t('survival.shopActions.rest'), icon: <RestIcon className="h-5 w-5" /> },
    ];

    const shelfEntries = shelfOffers.map((offer) => ({
        key: offer.key,
        label: offer.kind === 'item' ? offer.item.name : offer.pack.name,
        item: offer.kind === 'item' ? offer.item : null,
        selected: selectedOffer?.key === offer.key,
    }));

    const shelfTooltip = view === 'buy'
        ? selectedOffer?.kind === 'item' ? {
            name: selectedOffer.item.name,
            rarity: selectedOffer.item.rarity,
            summary: itemEffectSummary(selectedOffer.item),
            description: selectedOffer.item.description,
            owned: selectedOwned,
        } : selectedOffer?.kind === 'pack' ? {
            name: selectedOffer.pack.name,
            rarity: selectedOffer.importance,
            summary: t('survival.shop.pack'),
            description: selectedOffer.pack.description,
            owned: 0,
        } : null
        : null;

    return (
        <div className="grid h-full min-h-0 gap-4 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
            {/* Left column: dialogue stage with the shop scenery around the cast */}
            <DialogueBox
                dialogueId="survival_shop"
                worldState={{ flags: { shop_scene: dialogueScene } }}
                sessionKey={dialogueSessionKey}
                controlMode={inTalk ? 'modal' : 'ambient'}
                retainEndedLine
                choiceContainer={inTalk ? choiceSlot : null}
                choiceAlign="stretch"
                onSessionChange={handleDialogueSessionChange}
                onExit={handleDialogueExit}
                className="h-full min-h-0"
                stageClassName="min-h-0"
                renderStage={({ cast }) => (
                    <div className="absolute inset-0 flex flex-col overflow-hidden">
                        <div className="pointer-events-none flex shrink-0 justify-center gap-4 px-6 pt-4">
                            {Array.from({ length: 9 }).map((_, index) => (
                                <span
                                    key={index}
                                    className={`h-1.5 w-1.5 rounded-full ${
                                        index % 2 === 0 ? 'bg-galatime-accent/70' : 'bg-galatime-primary/70'
                                    }`}
                                />
                            ))}
                        </div>

                        <div className="relative min-h-0 flex-1">
                            {/* Shelf: scenery behind the cast, blurred until Buy brings it into focus */}
                            <div className={`absolute inset-x-0 top-6 flex flex-col items-center px-4 transition duration-300 ${view === 'buy' ? 'z-30' : 'pointer-events-none z-10 opacity-50 blur-[2px]'}`}>
                                <div className="relative w-full max-w-2xl">
                                    <div className="flex items-end justify-center gap-3 px-3 sm:gap-5">
                                        {shelfEntries.length === 0 && (
                                            <p className="py-3 text-xs text-galatime-inkFaint">
                                                {t('survival.shop.empty')}
                                            </p>
                                        )}
                                        {shelfEntries.map((entry) => {
                                            const art = (
                                                <>
                                                    {entry.item ? (
                                                        <ItemArt itemId={entry.item.id} className="h-10 w-10 sm:h-12 sm:w-12" />
                                                    ) : (
                                                        <UnknownIcon className="h-8 w-8 text-galatime-accent/60 sm:h-10 sm:w-10" />
                                                    )}
                                                </>
                                            );
                                            const interactive = view === 'buy';
                                            return (
                                                <div key={entry.key} className="relative flex flex-col items-center">
                                                    {/* One stable element across views so the sprite never remounts (and flashes) */}
                                                    <button
                                                        type="button"
                                                        aria-label={entry.label}
                                                        aria-pressed={interactive ? entry.selected : undefined}
                                                        tabIndex={interactive ? undefined : -1}
                                                        onMouseEnter={interactive ? () => playSfx('hover') : undefined}
                                                        onClick={interactive ? () => {
                                                            playSfx('click');
                                                            setSelectedOfferKey(entry.key);
                                                        } : undefined}
                                                        className={`flex size-14 items-center justify-center rounded-full transition-opacity duration-150 sm:size-16 ${interactive
                                                            ? `bg-black/30 hover:bg-black/45 ${entry.selected ? 'opacity-100' : 'opacity-75'}`
                                                            : 'pointer-events-none bg-black/25 opacity-80'}`}
                                                    >
                                                        {art}
                                                    </button>

                                                    {view === 'buy' && entry.selected && shelfTooltip && (
                                                        <div className="pointer-events-none absolute left-1/2 top-full z-50 mt-2 w-56 -translate-x-1/2">
                                                            <CommonTooltipCard className="w-full p-2.5">
                                                                <p className="text-sm leading-none text-white">{shelfTooltip.name}</p>
                                                                <p className={`mt-1 text-2xs uppercase tracking-[0.18em] ${RARITY_CLASS[shelfTooltip.rarity]}`}>
                                                                    {t(`survival.rarity.${shelfTooltip.rarity}`)}
                                                                </p>
                                                                {shelfTooltip.summary && (
                                                                    <p className="mt-1.5 text-2xs uppercase tracking-[0.14em] text-galatime-stats-health">
                                                                        {shelfTooltip.summary}
                                                                    </p>
                                                                )}
                                                                {shelfTooltip.description && (
                                                                    <p className="mt-1.5 text-xs leading-5 text-white/90">
                                                                        {shelfTooltip.description}
                                                                    </p>
                                                                )}
                                                                {shelfTooltip.owned > 0 && (
                                                                    <p className="mt-1.5 text-2xs uppercase tracking-[0.14em] text-galatime-inkMuted">
                                                                        {t('survival.shopActions.owned', { quantity: shelfTooltip.owned })}
                                                                    </p>
                                                                )}
                                                            </CommonTooltipCard>
                                                        </div>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                    {/* Wooden shelf board right under the wares */}
                                    <div className="relative -mt-1">
                                        <div className="h-3 w-full border-x-game border-t-game border-galatime-goldLine bg-galatime-goldDeep sm:h-3.5" />
                                        <div className="h-1 w-full bg-black/40 sm:h-1.5" />
                                    </div>
                                </div>
                            </div>

                            {/* Cast in front of the shelf, dimmed while Buy focuses the wares */}
                            <div className={`pointer-events-none absolute inset-0 z-20 transition duration-300 ${view === 'buy' ? 'opacity-60 blur-[2px]' : ''}`}>
                                {cast}
                            </div>
                        </div>
                    </div>
                )}
            />

            {/* Right column: one panel whose header and content follow the active shop view */}
            <section className="flex min-h-0 flex-col overflow-hidden">
                <header className="flex shrink-0 items-center gap-2 border-b-game border-galatime-line px-1 pb-2">
                    {view !== 'talk' || inTalk ? (
                        <CommonButton
                            variant="ghost"
                            size="sm"
                            icon={<ChevronLeft />}
                            aria-label={t('common:back')}
                            className="h-7 w-7 shrink-0 p-0"
                            onPress={() => {
                                playSfx('click');
                                if (inTalk) {
                                    handleDialogueExit();
                                } else {
                                    onViewChange('talk');
                                }
                            }}
                        />
                    ) : (
                        <span aria-hidden="true" className="h-7 w-7 shrink-0" />
                    )}
                    <h2 className="truncate text-xs uppercase tracking-[0.3em] text-galatime-inkMuted">
                        {view === 'talk'
                            ? inTalk
                                ? t('survival.shopActions.talk')
                                : t('survival.shopActions.label')
                            : view === 'buy'
                                ? t('survival.shopActions.buyTitle')
                                : view === 'sell'
                                    ? t('survival.shopActions.sellTitle')
                                    : t('survival.shopActions.restTitle')}
                    </h2>
                </header>

                {view === 'talk' && !inTalk && (
                    <div className="flex flex-1 flex-col gap-2 p-3 sm:p-4">
                        <div className="mt-1 flex flex-col gap-2" role="group" aria-label={t('survival.shopActions.label')}>
                            {actions.map((action) => (
                                <CommonButton
                                    key={action.id}
                                    variant="ghost"
                                    size="lg"
                                    className="group h-12 w-full justify-start px-4 tracking-normal [&>.common-button-content]:w-full"
                                    icon={action.icon}
                                    iconPosition="left"
                                    onPress={() => handleAction(action.id)}
                                >
                                    <span className="flex-1 text-left text-sm normal-case">
                                        {action.label}
                                    </span>
                                    <ChevronRight className="ml-auto shrink-0 text-base text-galatime-inkMuted transition-colors group-hover:text-white" />
                                </CommonButton>
                            ))}
                        </div>
                    </div>
                )}

                {view === 'talk' && inTalk && (
                    <div className="flex min-h-0 flex-1 flex-col">
                        {/* The dialogue box portals its choice list here while Arthur talks. */}
                        <div
                            ref={setChoiceSlot}
                            className="flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto p-3 sm:p-4"
                        />
                    </div>
                )}

                {view === 'buy' && (
                    <div className="flex min-h-0 flex-1 flex-col">
                        <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto p-3 sm:p-4">
                            {stock.length === 0 && (
                                <p className="p-3 text-xs text-galatime-inkFaint">
                                    {t('survival.shop.empty')}
                                </p>
                            )}
                            {stock.map((offer) => {
                                const selected = selectedOffer?.key === offer.key;
                                const purchased = isSurvivalOfferPurchased(run, offer.key);
                                const name = offer.kind === 'item' ? offer.item.name : offer.pack.name;
                                return (
                                    <div
                                        key={offer.key}
                                        className={`flex h-14 w-full shrink-0 items-center gap-2 px-2 transition-colors ${selected ? 'bg-galatime-accent/10' : 'hover:bg-galatime-panelRaised/60'} ${purchased ? 'opacity-60' : ''}`}
                                    >
                                        <button
                                            type="button"
                                            aria-pressed={selected}
                                            onMouseEnter={() => playSfx('hover')}
                                            onClick={() => {
                                                playSfx('click');
                                                setSelectedOfferKey(offer.key);
                                            }}
                                            className="flex min-w-0 flex-1 items-center gap-2.5 py-1 text-left"
                                        >
                                            <span className="flex size-9 shrink-0 items-center justify-center">
                                                {offer.kind === 'item' ? (
                                                    <ItemArt itemId={offer.item.id} className="h-8 w-8" />
                                                ) : (
                                                    <UnknownIcon className="h-7 w-7 text-galatime-accent/60" />
                                                )}
                                            </span>
                                            <span className="min-w-0 flex-1">
                                                <span className="block truncate text-sm leading-none text-white">
                                                    {name}
                                                </span>
                                                <span className={`mt-1 block text-2xs uppercase tracking-[0.16em] ${RARITY_CLASS[offer.importance]}`}>
                                                    {purchased ? t('survival.shop.bought') : t(`survival.rarity.${offer.importance}`)}
                                                </span>
                                            </span>
                                        </button>
                                        <span className="flex w-20 shrink-0 items-center justify-end">
                                            {selected && (
                                                <CommonButton
                                                    variant="primary"
                                                    size="sm"
                                                    particles
                                                    className="h-8 w-full justify-center px-2"
                                                    disabled={!selectedCanBuy}
                                                    title={buyHint}
                                                    onPress={() => onBuy(offer)}
                                                >
                                                    {t('survival.shopActions.buy')}
                                                </CommonButton>
                                            )}
                                        </span>
                                        <span className="flex shrink-0 items-center gap-1 text-xs text-galatime-warning">
                                            <CommonImage src="/images/ui/coin.png" alt="" className="h-4 w-4" />
                                            {offer.price}
                                        </span>
                                    </div>
                                );
                            })}
                        </div>
                        <div className="shrink-0 px-3 pb-3 sm:px-4 sm:pb-4">
                            <p className="min-h-[1rem] text-center text-2xs uppercase tracking-[0.14em] text-galatime-inkMuted">
                                {buyHint ?? ''}
                            </p>
                        </div>
                    </div>
                )}

                {view === 'sell' && (
                    <div className="flex min-h-0 flex-1 flex-col">
                        <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto p-3 sm:p-4">
                            {owned.length === 0 && (
                                <p className="p-3 text-xs text-galatime-inkFaint">
                                    {t('survival.shopActions.emptySell')}
                                </p>
                            )}
                            {owned.map((entry) => {
                                const selected = selectedSellItem?.item.id === entry.item.id;
                                return (
                                    <button
                                        key={entry.item.id}
                                        type="button"
                                        aria-pressed={selected}
                                        onMouseEnter={() => playSfx('hover')}
                                        onClick={() => {
                                            playSfx('click');
                                            setSelectedSellId(entry.item.id);
                                        }}
                                        className={`flex h-14 w-full shrink-0 items-center gap-2.5 px-2 text-left transition-colors ${selected ? 'bg-galatime-accent/10' : 'hover:bg-galatime-panelRaised/60'}`}
                                    >
                                        <span className="flex size-9 shrink-0 items-center justify-center">
                                            <ItemArt itemId={entry.item.id} className="h-8 w-8" />
                                        </span>
                                        <span className="min-w-0 flex-1">
                                            <span className="block truncate text-sm leading-none text-white">
                                                {entry.item.name}
                                            </span>
                                            <span className="mt-1 block text-2xs uppercase tracking-[0.16em] text-galatime-inkMuted">
                                                {t('survival.inventory.quantity', { quantity: entry.quantity })}
                                            </span>
                                        </span>
                                        <span className="flex shrink-0 items-center gap-1 text-xs text-galatime-success">
                                            +{entry.sellPrice}
                                            <CommonImage src="/images/ui/coin.png" alt="" className="h-4 w-4" />
                                        </span>
                                    </button>
                                );
                            })}
                        </div>
                        <div className="shrink-0 p-3 sm:p-4">
                            <CommonButton
                                variant="primary"
                                size="lg"
                                particles
                                className="w-full justify-center"
                                disabled={!ready || !selectedSellItem}
                                onPress={() => {
                                    if (!selectedSellItem) return;
                                    onSellItem(selectedSellItem.item.id, selectedSellItem.sellPrice);
                                }}
                            >
                                {t('survival.shopActions.sellAction', { price: selectedSellItem?.sellPrice ?? 0 })}
                            </CommonButton>
                        </div>
                    </div>
                )}

                {view === 'rest' && (
                    <div className="flex min-h-0 flex-1 flex-col">
                        <div className="min-h-0 flex-1 overflow-y-auto p-2 sm:p-3">
                            {restRows.length === 0 ? (
                                <p className="p-3 text-xs text-galatime-inkFaint">
                                    {t('survival.shopActions.emptyRest')}
                                </p>
                            ) : (
                                <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                                    {restRows.map((row) => (
                                        <li key={row.uid}>
                                            <button
                                                type="button"
                                                disabled={row.resting}
                                                aria-pressed={row.resting ? undefined : row.selected}
                                                aria-label={row.resting
                                                    ? t('survival.shopActions.restingAria', { name: row.name })
                                                    : t('survival.shopActions.restSelectAria', { name: row.name })}
                                                onMouseEnter={row.resting ? undefined : () => playSfx('hover')}
                                                onClick={row.resting ? undefined : () => toggleRestUid(row.uid)}
                                                className={`group relative flex aspect-[5/6] w-full flex-col overflow-hidden text-left transition-[filter,opacity,transform] duration-200 disabled:cursor-default ${
                                                    row.resting
                                                        ? 'opacity-60'
                                                        : row.selected
                                                            ? 'brightness-110'
                                                            : 'cursor-pointer hover:-translate-y-0.5 hover:brightness-110 focus-visible:-translate-y-0.5 focus-visible:brightness-110'
                                                }`}
                                            >
                                                <span
                                                    aria-hidden="true"
                                                    className={`absolute inset-0 bg-gradient-to-b ${
                                                        row.resting
                                                            ? 'from-galatime-panelSunken to-galatime-dark'
                                                            : 'from-galatime-panelRaised via-galatime-panelCard to-galatime-panelSunken'
                                                    }`}
                                                />
                                                {(row.resting || row.dead) && (
                                                    <span
                                                        aria-hidden="true"
                                                        className={`absolute inset-0 z-20 ${row.dead ? 'bg-galatime-dark/65' : 'bg-galatime-dark/60'}`}
                                                    />
                                                )}
                                                {row.dead && (
                                                    <span className="pointer-events-none absolute left-1 top-1 z-30 bg-galatime-dark/85 px-1 text-2xs uppercase tracking-[0.12em] text-galatime-error">
                                                        {t('survival.team.dead')}
                                                    </span>
                                                )}
                                                <span className="relative z-10 flex min-h-0 flex-1 items-end justify-center">
                                                    {row.imageUrl ? (
                                                        <CommonImage
                                                            src={row.imageUrl}
                                                            alt=""
                                                            className={row.entityType === 'mob'
                                                                ? 'h-16 w-16 sm:h-20 sm:w-20'
                                                                : 'aspect-[5/6] h-[92%] w-auto max-w-none'}
                                                            style={row.entityType === 'mob'
                                                                ? { imageRendering: 'pixelated' }
                                                                : undefined}
                                                        />
                                                    ) : (
                                                        <UnknownIcon className="mb-4 h-12 w-12 text-galatime-lineStrong" />
                                                    )}
                                                </span>
                                                <span className="relative z-20 block bg-galatime-dark/80 px-2 pb-2 pt-1.5">
                                                    <span className="block truncate text-center text-xs text-galatime-ink">
                                                        {row.name}
                                                    </span>
                                                    <SurvivalHealthMeter
                                                        value={row.currentHp}
                                                        max={row.maxHp}
                                                        previewValue={row.selected ? row.healedHp : undefined}
                                                        compact
                                                        showLabel={false}
                                                        className="mt-1.5 w-full"
                                                    />
                                                </span>
                                                {row.selected ? (
                                                    <DialogueFrame
                                                        inset="compact"
                                                        cornerSize="sm"
                                                        className="z-30"
                                                    />
                                                ) : !row.resting ? (
                                                    <DialogueFrame
                                                        inset="compact"
                                                        cornerSize="sm"
                                                        className="z-30 opacity-0 transition-opacity duration-200 group-hover:opacity-60 group-focus-visible:opacity-100"
                                                    />
                                                ) : null}
                                                {row.resting ? (
                                                    <RestIcon
                                                        aria-hidden="true"
                                                        className="absolute right-2 top-2 z-30 h-4 w-4 text-galatime-inkMuted"
                                                    />
                                                ) : row.dead ? (
                                                    <DeathIcon
                                                        aria-hidden="true"
                                                        className="absolute right-2 top-2 z-30 h-4 w-4 text-galatime-error"
                                                    />
                                                ) : null}
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>
                        <div className="flex shrink-0 flex-col gap-1.5 px-2 pb-2 pt-3 sm:px-3 sm:pb-3">
                            <div className="flex items-center justify-between gap-3">
                                <span className="flex items-center gap-1.5 text-xs text-galatime-warning">
                                    <CommonImage src="/images/ui/coin.png" alt="" className="h-4 w-4" />
                                    {restCostPerCharacter}
                                    <span className="text-galatime-inkMuted">
                                        {t('survival.shopActions.restPerCharacter')}
                                    </span>
                                </span>
                                {restHint && (
                                    <span className="text-2xs uppercase tracking-[0.14em] text-galatime-inkMuted">
                                        {restHint}
                                    </span>
                                )}
                            </div>
                            <CommonButton
                                variant="primary"
                                size="lg"
                                particles
                                className="w-full justify-center"
                                disabled={!canPayRest}
                                title={restHint}
                                onPress={() => {
                                    if (!canPayRest || selectedRest.length === 0) return;
                                    onRest(selectedRest);
                                    setSelectedRestUids([]);
                                }}
                            >
                                <span className="flex items-center justify-center gap-2">
                                    <span>{t('survival.shopActions.rest')}</span>
                                    <CommonImage src="/images/ui/coin.png" alt="" className="h-4 w-4" />
                                    <span>{restTotalCost}</span>
                                </span>
                            </CommonButton>
                        </div>
                    </div>
                )}
            </section>
        </div>
    );
}
