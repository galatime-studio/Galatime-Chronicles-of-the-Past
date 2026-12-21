import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import CommonButton from '@/components/common/CommonButton';
import CommonImage from '@/components/common/CommonImage';
import CommonTooltipCard from '@/components/common/CommonTooltipCard';
import { DialogueFrame } from '@/components/common/DialogueFrame';
import {
    BagIcon,
    ItemsIcon,
    PersonIcon,
    RestIcon,
    UNKNOWN_ELEMENT_ICON,
    UnknownIcon,
} from '@/assets/GalatimeIcon';
import { SURVIVAL_HEAL_COST, SURVIVAL_HEAL_FRACTION } from '@/constants/SurvivalConstants';
import { playSfx } from '@/controllers/audioController';
import { getItemDefinition } from '@/services/inventory/itemService';
import { loadSurvivalMarket } from '@/services/survival/marketService';
import type { CharacterData, MobData } from '@/types/EntityDataType';
import type { ItemDefinition } from '@/types/InventoryType';
import type { SurvivalRun } from '@/types/SurvivalType';
import {
    canBuySurvivalItem,
    isSurvivalOfferPurchased,
    survivalItemSellPrice,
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
    canHeal: boolean;
    teamHealth: readonly SurvivalTeamMemberHealth[];
    characters: readonly CharacterData[];
    mobs: readonly MobData[];
    view: ShopView;
    onViewChange: (view: ShopView) => void;
    onHeal: () => void;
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
 * close behind the counter, her line in a dialogue box below the stage). The
 * shelf is scenery except in Buy, where its wares can be selected and the
 * selected ware floats its description tooltip underneath. The right column
 * swaps between the talk actions and the Buy / Sell / Rest panels.
 */
export function SurvivalShop({
    run,
    stock,
    ready,
    canHeal,
    teamHealth,
    characters,
    mobs,
    view,
    onViewChange,
    onHeal,
    onBuy,
    onSellItem,
}: SurvivalShopProps) {
    const { t } = useTranslation(['survival']);
    const [selectedOfferKey, setSelectedOfferKey] = useState(stock[0]?.key ?? '');
    const [selectedSellId, setSelectedSellId] = useState('');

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

    const healthFull = teamHealth.length > 0 && teamHealth.every((member) => member.currentHp >= member.maxHp);
    const healHint = healthFull
        ? t('survival.fountain.full')
        : run.coins < SURVIVAL_HEAL_COST
            ? t('survival.fountain.needCoins')
            : t('survival.fountain.description', {
                percent: Math.round(SURVIVAL_HEAL_FRACTION * 100),
            });

    const teamHealthRows = useMemo(() => {
        const roster = new Map(run.roster.map((entry) => [entry.uid, entry]));
        return teamHealth.flatMap((member) => {
            const entry = roster.get(member.uid);
            if (!entry) return [];
            const display = survivalEntityDisplay(entry.entityType, entry.entityId, characters, mobs);
            const healAmount = Math.max(
                0,
                Math.min(
                    member.maxHp,
                    member.currentHp + Math.round(member.maxHp * SURVIVAL_HEAL_FRACTION),
                ) - member.currentHp,
            );
            return [{
                ...member,
                name: display?.name ?? entry.entityId ?? member.uid,
                imageUrl: display?.imageUrl,
                healAmount,
            }];
        });
    }, [teamHealth, run.roster, characters, mobs]);

    const speechLine = view === 'talk'
        ? t('survival.shopkeeper.talk')
        : view === 'buy'
            ? t('survival.shopkeeper.buy')
            : view === 'sell'
                ? t('survival.shopkeeper.sell')
                : t('survival.shopkeeper.rest');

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
            {/* Left column: stage + dialogue box underneath */}
            <div className="flex min-h-0 flex-col gap-3">
                <section className="relative flex min-h-0 flex-1 flex-col overflow-hidden border-game border-galatime-line bg-galatime-dark/70">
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

                    <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-4 pb-2">
                        {/* Shelf: scenery in every view, selectable only in Buy */}
                        <div className="relative z-30 w-full max-w-md">
                            <div className="flex items-end justify-center gap-4 px-2">
                                {shelfEntries.length === 0 && (
                                    <p className="py-3 text-xs text-galatime-inkFaint">
                                        {t('survival.shop.empty')}
                                    </p>
                                )}
                                {shelfEntries.map((entry) => {
                                    const art = (
                                        <>
                                            {entry.item ? (
                                                <ItemArt itemId={entry.item.id} className="h-9 w-9" />
                                            ) : (
                                                <UnknownIcon className="h-7 w-7 text-galatime-accent/60" />
                                            )}
                                        </>
                                    );
                                    return (
                                        <div key={entry.key} className="relative flex flex-col items-center">
                                            {view === 'buy' ? (
                                                <button
                                                    type="button"
                                                    aria-label={entry.label}
                                                    aria-pressed={entry.selected}
                                                    onMouseEnter={() => playSfx('hover')}
                                                    onClick={() => {
                                                        playSfx('click');
                                                        setSelectedOfferKey(entry.key);
                                                    }}
                                                    className={`flex size-12 items-center justify-center rounded-full bg-black/30 transition-opacity duration-150 hover:bg-black/45 ${entry.selected ? 'opacity-100' : 'opacity-75'}`}
                                                >
                                                    {art}
                                                </button>
                                            ) : (
                                                <span className="flex size-12 items-center justify-center rounded-full bg-black/25 opacity-80">
                                                    {art}
                                                </span>
                                            )}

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
                                <div className="h-2.5 w-full border-x-game border-t-game border-galatime-goldLine bg-galatime-goldDeep" />
                                <div className="h-1 w-full bg-black/40" />
                            </div>
                        </div>

                        {/* Olivia close below the shelf, behind the counter */}
                        <div className="relative z-10 -mt-1 flex items-center justify-center">
                            <UnknownIcon className="h-24 w-24 text-galatime-lineStrong sm:h-32 sm:w-32" />
                        </div>
                        <div className="relative z-20 flex w-full max-w-sm flex-col items-center">
                            <div className="h-2 w-full border-x-game border-t-game border-galatime-goldLine bg-galatime-goldDeep" />
                            <div className="border-x-game border-b-game border-galatime-goldLine bg-galatime-darkHover px-4 py-1.5">
                                <p className="text-2xs uppercase tracking-[0.25em] text-galatime-ink">
                                    {t('survival.shopkeeper.name')}
                                </p>
                            </div>
                        </div>
                    </div>
                </section>

                <div className="dialogue-box relative flex w-full shrink-0 flex-col overflow-hidden">
                    <DialogueFrame />
                    <div className="w-full px-10 pt-5">
                        <span className="text-2xl text-white">
                            {t('survival.shopkeeper.name')}
                        </span>
                    </div>
                    <div className="flex min-h-0 w-full flex-1 flex-col overflow-hidden pt-3 pb-6">
                        <p className="pl-20 pr-16 font-custom text-sm text-white/80 whitespace-pre-wrap">
                            &ldquo;{speechLine}&rdquo;
                        </p>
                    </div>
                </div>
            </div>

            {/* Right column: actions or the active shop view */}
            <section className="flex min-h-0 flex-col overflow-hidden border-game border-galatime-line bg-galatime-dark/70">
                {view === 'talk' && (
                    <div className="flex flex-1 flex-col gap-2 p-3 sm:p-4">
                        <h2 className="text-xs uppercase tracking-[0.3em] text-galatime-inkFaint">
                            {t('survival.shopActions.label')}
                        </h2>
                        <div className="mt-1 flex flex-col gap-2" role="group" aria-label={t('survival.shopActions.label')}>
                            {actions.map((action) => (
                                <CommonButton
                                    key={action.id}
                                    variant="ghost"
                                    size="lg"
                                    className="h-12 w-full justify-start px-4 tracking-normal"
                                    icon={action.icon}
                                    iconPosition="left"
                                    onPress={() => onViewChange(action.id)}
                                >
                                    <span className="flex-1 text-left text-sm normal-case">
                                        {action.label}
                                    </span>
                                </CommonButton>
                            ))}
                        </div>
                    </div>
                )}

                {view === 'buy' && (
                    <div className="flex min-h-0 flex-1 flex-col">
                        <h2 className="shrink-0 border-b-game border-galatime-line px-4 py-2.5 text-xs uppercase tracking-[0.3em] text-galatime-inkFaint">
                            {t('survival.shopActions.buyTitle')}
                        </h2>
                        <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto p-3">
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
                        <div className="shrink-0 px-4 pb-3">
                            <p className="min-h-[1rem] text-center text-2xs uppercase tracking-[0.14em] text-galatime-inkMuted">
                                {buyHint ?? ''}
                            </p>
                        </div>
                    </div>
                )}

                {view === 'sell' && (
                    <div className="flex min-h-0 flex-1 flex-col">
                        <h2 className="shrink-0 border-b-game border-galatime-line px-4 py-2.5 text-xs uppercase tracking-[0.3em] text-galatime-inkFaint">
                            {t('survival.shopActions.sellTitle')}
                        </h2>
                        <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto p-3">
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
                        <div className="shrink-0 border-t-game border-galatime-line p-3">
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
                    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3 sm:p-4">
                        <h2 className="text-xs uppercase tracking-[0.3em] text-galatime-inkFaint">
                            {t('survival.shopActions.restTitle')}
                        </h2>
                        <div className="mt-3 border-game border-galatime-line bg-galatime-darkHover/40 p-3">
                            <p className="text-sm text-white">
                                {t('survival.shopActions.restOffer', {
                                    percent: Math.round(SURVIVAL_HEAL_FRACTION * 100),
                                })}
                            </p>
                            <p className="mt-1 text-2xs uppercase tracking-[0.14em] text-galatime-inkMuted">
                                {t('survival.shopActions.restSubline', { price: SURVIVAL_HEAL_COST })}
                            </p>
                        </div>
                        <ul className="mt-3 flex flex-col gap-2">
                            {teamHealthRows.map((row) => (
                                <li
                                    key={row.uid}
                                    className="flex items-center gap-3 border-game border-galatime-line bg-galatime-darkHover/40 p-2"
                                >
                                    <span className="flex size-10 shrink-0 items-center justify-center">
                                        {row.imageUrl ? (
                                            <CommonImage src={row.imageUrl} alt="" className="h-9 w-9" />
                                        ) : (
                                            <UnknownIcon className="h-7 w-7 text-galatime-lineStrong" />
                                        )}
                                    </span>
                                    <span className="min-w-0 flex-1">
                                        <span className="block truncate text-xs text-white">{row.name}</span>
                                        <SurvivalHealthMeter
                                            value={row.currentHp}
                                            max={row.maxHp}
                                            compact
                                            showLabel={false}
                                            className="mt-1 w-full"
                                        />
                                    </span>
                                    <span className="shrink-0 text-xs text-galatime-stats-gain-health">
                                        {row.healAmount > 0
                                            ? `+${row.healAmount} ${t('survival.hp')}`
                                            : '—'}
                                    </span>
                                </li>
                            ))}
                        </ul>
                        <div className="mt-auto pt-4">
                            <p className="mb-2 text-center text-2xs uppercase tracking-[0.14em] text-galatime-inkMuted">
                                {healHint}
                            </p>
                            <CommonButton
                                variant="primary"
                                size="lg"
                                particles
                                className="w-full justify-center"
                                disabled={!ready || !canHeal}
                                title={healHint}
                                onPress={onHeal}
                            >
                                {t('survival.shopActions.restAction', { price: SURVIVAL_HEAL_COST })}
                            </CommonButton>
                        </div>
                    </div>
                )}
            </section>
        </div>
    );
}
