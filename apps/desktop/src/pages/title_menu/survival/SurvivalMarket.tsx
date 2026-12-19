import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import CommonButton from '@/components/common/CommonButton';
import CommonImage from '@/components/common/CommonImage';
import { UnknownIcon } from '@/assets/GalatimeIcon';
import { SURVIVAL_HEAL_COST, SURVIVAL_HEAL_FRACTION } from '@/constants/SurvivalConstants';
import { getEntityImages } from '@/services/entityImageService';
import { getItemDefinition } from '@/services/inventory/itemService';
import type { BaseStats, CharacterData, MobData } from '@/types/EntityDataType';
import type { PublicAttack } from '@/types/AttackDataType';
import type { ItemDefinition } from '@/types/InventoryType';
import type { PlayerProgression, PlayerStatKey } from '@/types/ProgressionType';
import type { ProtagonistData } from '@/types/ProtagonistType';
import type { SurvivalLine, SurvivalRun } from '@/types/SurvivalType';
import { playSfx } from '@/controllers/audioController';
import type { ProtagonistSkillError } from '@/services/protagonistService';
import {
    canBuySurvivalItem,
    isSurvivalOfferPurchased,
    type SurvivalMarketOffer,
    type SurvivalTeamMemberHealth,
} from './survivalModel';
import { SurvivalCharacter } from './SurvivalCharacter';
import { SurvivalSkillTree } from './SurvivalSkillTree';
import { SurvivalTeam } from './SurvivalTeam';
import { RARITY_CLASS, survivalEntityDisplay, survivalPackContentLines } from './survivalPresentation';

interface SurvivalMarketProps {
    run: SurvivalRun;
    currentHp: number;
    maxHp: number;
    /** Current and maximum health of every member on the formation. */
    teamHealth: readonly SurvivalTeamMemberHealth[];
    ready: boolean;
    canHeal: boolean;
    clearedRound: number | null;
    /** The supplies and packs drawn for this round. */
    stock: readonly SurvivalMarketOffer[];
    /** Experience and unspent skill points, shared with the character and skill-tree pages. */
    progression: PlayerProgression;
    /** Chosen elements, learned skills and loadout of the protagonist. */
    protagonist: ProtagonistData;
    /** Full skill catalogue, already loaded by the run's preparation stage. */
    attacks: readonly PublicAttack[];
    /** Arthur's authored stats, before bought increases. */
    baseStats: BaseStats | null;
    /** Every authored character, used by the team board and pack contents. */
    characters: readonly CharacterData[];
    /** Every authored mob, used by the team board and pack contents. */
    mobs: readonly MobData[];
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
    onSettings: () => void;
}

type MarketTabId = 'shop' | 'team' | 'inventory' | 'character' | 'skillTree' | 'fountain';

interface MarketTab {
    id: MarketTabId;
    labelKey: string;
    disabled: boolean;
}

interface OwnedItem {
    item: ItemDefinition;
    quantity: number;
}

const RESOURCE_LABEL: Record<string, string> = {
    hp: 'HP',
    mana: 'MP',
    stamina: 'SP',
};

/** A compact shelf label such as `HP +30 Â· MP +20`. */
function itemEffectSummary(item: ItemDefinition): string {
    return item.effects.flatMap((effect) => {
        if (effect.type === 'restore') {
            return [`${RESOURCE_LABEL[effect.resource]} +${effect.amount}`];
        }
        if (effect.type === 'restore_percent') {
            return [`${RESOURCE_LABEL[effect.resource]} +${effect.amountPercent}%`];
        }
        return [];
    }).join(' Â· ');
}

/**
 * A health meter with no visible numbers. The value stays in the ARIA payload
 * for assistive technology, but the player only reads the bar and its fill.
 */
function HealthMeter({ value, max, compact = false }: { value: number; max: number; compact?: boolean }) {
    const { t } = useTranslation(['survival']);
    const percentage = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;

    return (
        <div className={compact ? 'w-28 sm:w-52' : 'w-full max-w-md'}>
            <p className="mb-1 text-xs uppercase tracking-[0.2em] text-galatime-inkFaint">
                {t('survival.hp')}
            </p>
            <div
                className="relative h-2.5 border-game border-galatime-line bg-galatime-background p-0.5"
                role="progressbar"
                aria-label={t('survival.hp')}
                aria-valuemin={0}
                aria-valuemax={max}
                aria-valuenow={value}
            >
                <div
                    className="relative h-full bg-galatime-stats-health transition-[width] duration-300"
                    style={{ width: `${percentage}%` }}
                >
                    <span className="absolute left-full top-1/2 h-2.5 w-1 -translate-y-1/2 bg-galatime-ink" />
                </div>
            </div>
        </div>
    );
}

/** Item art does not exist yet; every shelf shows the shared unknown placeholder. */
function ShelfItemArt() {
    return (
        <div className="relative flex h-28 items-center justify-center" aria-hidden="true">
            <div className="absolute inset-x-4 bottom-2 h-1.5 border-t-game border-galatime-line bg-galatime-darkHover" />
            <UnknownIcon className="relative z-10 mb-3 h-12 w-12 text-galatime-line" />
        </div>
    );
}

/** Pack art placeholder, tinted so a sealed pack reads apart from a supply. */
function ShelfPackArt() {
    return (
        <div className="relative flex h-28 items-center justify-center" aria-hidden="true">
            <div className="absolute inset-x-4 bottom-2 h-1.5 border-t-game border-galatime-line bg-galatime-darkHover" />
            <div className="relative z-10 mb-3 flex size-14 items-center justify-center border-game border-galatime-accent/40 bg-galatime-accent/10">
                <UnknownIcon className="h-9 w-9 text-galatime-accent/50" />
            </div>
        </div>
    );
}

/**
 * The Survival Mode marketplace, drawn as a game shop instead of a settings card.
 *
 * Everything here is presentation: the shelves, the item selection, the bag and
 * the tab rail. The screen above owns the run, persistence and combat. The Shop,
 * the Inventory, the Character page and Sleep in Inn share the main panel; the
 * Skill Tree opens the protagonist's learnable trees and loadout.
 */
export function SurvivalMarket({
    run,
    currentHp,
    maxHp,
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
    onSettings,
}: SurvivalMarketProps) {
    const { t } = useTranslation(['survival', 'common', 'settings']);
    const [activeTab, setActiveTab] = useState<MarketTabId>('shop');
    const [selectedKey, setSelectedKey] = useState('');

    const portrait = useMemo(
        () => getEntityImages({ type: 'character', id: 'arthur', name: 'Arthur' })[0]?.url,
        [],
    );

    const owned = useMemo<OwnedItem[]>(() => (
        Object.entries(run.inventory)
            .flatMap(([itemId, quantity]) => {
                const item = getItemDefinition(itemId);
                return item && quantity > 0 ? [{ item, quantity }] : [];
            })
            .sort((a, b) => a.item.name.localeCompare(b.item.name))
    ), [run.inventory]);

    // A stale selection (the shelf rolled over) falls back to the first slot.
    const selected = stock.find((offer) => offer.key === selectedKey) ?? stock[0] ?? null;
    const selectedOwned = selected?.kind === 'item' ? run.inventory[selected.item.id] ?? 0 : 0;
    const selectedPurchased = selected !== null && isSurvivalOfferPurchased(run, selected.key);
    const selectedCanBuy = selected !== null && ready && !selectedPurchased && (
        selected.kind === 'item'
            ? canBuySurvivalItem(run, selected.item, selected.price)
            : run.coins >= selected.price
    );
    const buyHint = !selected
        ? undefined
        : selectedPurchased
            ? t('survival.shop.bought')
            : run.coins < selected.price
                ? t('survival.shop.needCoins')
                : selected.kind === 'item'
                    && selected.item.max_stack !== null
                    && selectedOwned >= selected.item.max_stack
                    ? t('survival.shop.stackFull')
                    : undefined;

    const healthFull = teamHealth.every((member) => member.currentHp >= member.maxHp);
    const healHint = healthFull
        ? t('survival.fountain.full')
        : run.coins < SURVIVAL_HEAL_COST
            ? t('survival.fountain.needCoins')
            : t('survival.fountain.description', { percent: Math.round(SURVIVAL_HEAL_FRACTION * 100) });
    const teamHealthRows = useMemo(() => {
        const roster = new Map(run.roster.map((entry) => [entry.uid, entry]));
        return teamHealth.map((member) => {
            const entry = roster.get(member.uid);
            const display = entry
                ? survivalEntityDisplay(entry.entityType, entry.entityId, characters, mobs)
                : null;
            return {
                ...member,
                name: display?.name ?? entry?.entityId ?? member.uid,
            };
        });
    }, [teamHealth, run.roster, characters, mobs]);

    const tabs: MarketTab[] = [
        {
            id: 'shop',
            labelKey: 'survival.tabs.shop',
            disabled: false,
        },
        {
            id: 'team',
            labelKey: 'survival.tabs.team',
            disabled: false,
        },
        {
            id: 'inventory',
            labelKey: 'survival.tabs.inventory',
            disabled: false,
        },
        {
            id: 'character',
            labelKey: 'survival.tabs.character',
            disabled: false,
        },
        {
            id: 'skillTree',
            labelKey: 'survival.tabs.skillTree',
            disabled: false,
        },
        {
            id: 'fountain',
            labelKey: 'survival.tabs.fountain',
            disabled: false,
        },
    ];

    return (
        <div className="flex h-full flex-col overflow-hidden bg-galatime-background text-white">
            <header className="flex shrink-0 items-center justify-between gap-3 border-b-game border-galatime-line bg-galatime-dark px-3 py-2 sm:px-5">
                <div className="flex min-w-0 items-center gap-3">
                    <div className="size-10 shrink-0 border-game border-galatime-line bg-galatime-darkHover p-0.5 sm:size-11">
                        {portrait && (
                            <CommonImage
                                src={portrait}
                                alt={t('survival.character')}
                                className="h-full w-full"
                            />
                        )}
                    </div>
                    <p className="truncate text-xs uppercase tracking-[0.22em] text-galatime-inkMuted">
                        {t('survival.character')}
                    </p>
                </div>

                <HealthMeter value={currentHp} max={maxHp} compact />
            </header>

            <div className="grid min-h-0 flex-1 gap-3 overflow-x-hidden overflow-y-auto p-3 sm:p-4 lg:grid-cols-[17rem_minmax(0,1fr)] lg:overflow-hidden">
                <aside className="flex min-w-0 flex-col gap-3 lg:min-h-0 lg:overflow-x-hidden lg:overflow-y-auto">
                    <nav className="grid min-w-0 grid-cols-2 gap-1.5 lg:flex lg:flex-col" aria-label={t('survival.tabs.label')}>
                        {tabs.map((tab) => {
                            const active = tab.id === activeTab;
                            return (
                                <CommonButton
                                    key={tab.id}
                                    variant="ghost"
                                    size="sm"
                                    disabled={tab.disabled}
                                    aria-current={active ? 'page' : undefined}
                                    title={tab.disabled ? t('survival.comingSoon') : undefined}
                                    onPress={() => setActiveTab(tab.id)}
                                    className={`min-w-0 justify-start border-0 px-2.5 py-1.5 text-left text-xs tracking-[0.08em] sm:px-3 sm:text-xs sm:tracking-[0.15em] ${active
                                        ? 'bg-white text-galatime-dark hover:bg-white hover:text-galatime-dark'
                                        : 'opacity-60 hover:opacity-100'}`}
                                >
                                    <span className="flex w-full items-center justify-between gap-2">
                                        <span className="flex min-w-0 items-center gap-2">
                                            <span className="truncate">{t(tab.labelKey)}</span>
                                        </span>
                                        {tab.disabled && (
                                            <span className="hidden shrink-0 text-xs uppercase tracking-[0.1em] text-galatime-warning/80 sm:inline">
                                                {t('survival.comingSoon')}
                                            </span>
                                        )}
                                    </span>
                                </CommonButton>
                            );
                        })}
                    </nav>

                    <div className="mt-auto border-game border-galatime-primary/40 bg-galatime-dark p-3">
                        <div className="flex items-end justify-between gap-3">
                            <div>
                                <p className="text-xs uppercase tracking-[0.2em] text-galatime-inkFaint">
                                    {t('survival.bestRound')}
                                </p>
                                <p className="text-base leading-none text-white">{run.bestRound}</p>
                            </div>
                            <div className="text-right">
                                <p className="text-xs uppercase tracking-[0.2em] text-galatime-inkFaint">
                                    {t('survival.nextRound')}
                                </p>
                                <p className="text-base leading-none text-galatime-warning">{run.round}</p>
                            </div>
                        </div>

                        <div
                            className="mt-3 flex items-center justify-between border-game border-galatime-warning/45 bg-galatime-background px-2.5 py-1.5 text-galatime-warning"
                            aria-label={t('survival.coinsAria', { coins: run.coins })}
                        >
                            <CommonImage src="/images/ui/coin.png" alt="" className="size-4" />
                            <span className="text-base leading-none">{run.coins}</span>
                        </div>

                        <CommonButton
                            variant="primary"
                            particles
                            className="mt-3 w-full justify-center"
                            disabled={!ready}
                            onPress={onStart}
                        >
                            {t('survival.start', { round: run.round })}
                        </CommonButton>

                        <CommonButton
                            variant="ghost"
                            size="sm"
                            className="mt-2 w-full justify-center"
                            onPress={onSettings}
                        >
                            {t('settings.title')}
                        </CommonButton>
                    </div>
                </aside>

                <section className="flex flex-col gap-3 lg:min-h-0">
                    {activeTab === 'team' ? (
                        <SurvivalTeam
                            run={run}
                            characters={characters}
                            mobs={mobs}
                            progression={progression}
                            baseStats={baseStats}
                            onSetSlot={onSetTeamSlot}
                            onSell={onSell}
                            onUpgrade={onUpgradeRecruit}
                        />
                    ) : activeTab === 'character' ? (
                        <SurvivalCharacter
                            progression={progression}
                            baseStats={baseStats}
                            onImproveStat={onImproveStat}
                        />
                    ) : activeTab === 'skillTree' ? (
                        <SurvivalSkillTree
                            protagonist={protagonist}
                            progression={progression}
                            inventory={run.inventory}
                            attacks={attacks}
                            onLearnSkill={onLearnSkill}
                            onUpgradeSkill={onUpgradeSkill}
                            onEquipSkill={onEquipSkill}
                            onUnequipSkill={onUnequipSkill}
                        />
                    ) : activeTab === 'fountain' ? (
                        <div className="flex flex-col border-game border-galatime-line bg-galatime-dark/50 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
                            <div className="flex shrink-0 items-center justify-between border-b-game border-galatime-line px-3 py-2">
                                <h2 className="text-xs uppercase tracking-[0.3em] text-galatime-inkFaint">
                                    {t('survival.fountain.title')}
                                </h2>
                            </div>

                            <div className="p-4 sm:p-6">
                                <div className="max-w-xl">
                                    <p className="mb-3 text-xs uppercase tracking-[0.2em] text-galatime-inkFaint">
                                        {t('survival.fountain.team')}
                                    </p>
                                    <div className="flex flex-col gap-3">
                                        {teamHealthRows.map((member) => (
                                            <div key={member.uid}>
                                                <p className="mb-1 text-xs uppercase tracking-[0.08em] text-white">
                                                    {member.name}
                                                </p>
                                                <HealthMeter value={member.currentHp} max={member.maxHp} />
                                            </div>
                                        ))}
                                    </div>
                                    <p className="mt-4 min-h-8 text-xs leading-relaxed text-galatime-inkFaint">
                                        {healHint}
                                    </p>
                                    <CommonButton
                                        variant="success"
                                        className="mt-4 justify-center sm:min-w-44"
                                        disabled={!ready || !canHeal}
                                        onPress={onHeal}
                                        icon={(
                                            <span className="flex items-center gap-1">
                                                <CommonImage src="/images/ui/coin.png" alt="" className="size-4" />
                                                <span>{SURVIVAL_HEAL_COST}</span>
                                            </span>
                                        )}
                                        iconPosition="right"
                                    >
                                        {t('survival.heal')}
                                    </CommonButton>
                                </div>
                            </div>
                        </div>
                    ) : activeTab === 'inventory' ? (
                        <div className="flex flex-col border-game border-galatime-line bg-galatime-dark/50 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
                            <div className="flex shrink-0 items-center justify-between border-b-game border-galatime-line px-3 py-2">
                                <h2 className="text-xs uppercase tracking-[0.3em] text-galatime-inkFaint">
                                    {t('survival.inventory.title')}
                                </h2>
                                <p className="text-xs uppercase tracking-[0.12em] text-galatime-inkFaint">
                                    {t('survival.inventory.count', { count: owned.length })}
                                </p>
                            </div>

                            <div className="p-3 sm:p-4">
                                    <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                                        {owned.map(({ item, quantity }) => (
                                            <li
                                                key={item.id}
                                                className="flex gap-3 border-game border-galatime-line bg-galatime-darkHover/70 p-2.5"
                                            >
                                                <div className="flex size-14 shrink-0 items-center justify-center border-game border-galatime-line bg-galatime-background">
                                                    <UnknownIcon className="h-7 w-7 text-galatime-line" />
                                                </div>
                                                <div className="flex min-w-0 flex-1 flex-col">
                                                    <div className="flex items-start justify-between gap-2">
                                                        <p className="truncate text-xs uppercase tracking-[0.08em] text-white">
                                                            {item.name}
                                                        </p>
                                                        <span className="shrink-0 text-xs leading-none text-galatime-inkMuted">
                                                            {t('survival.inventory.quantity', { quantity })}
                                                        </span>
                                                    </div>
                                                    <p className={`text-xs uppercase tracking-[0.16em] ${RARITY_CLASS[item.rarity]}`}>
                                                        {t(`survival.rarity.${item.rarity}`)}
                                                    </p>
                                                    <p className="mt-1 text-xs uppercase tracking-[0.12em] text-galatime-stats-health">
                                                        {itemEffectSummary(item)}
                                                    </p>
                                                    <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-galatime-inkFaint">
                                                        {item.description}
                                                    </p>
                                                </div>
                                            </li>
                                        ))}
                                    </ul>
                            </div>
                        </div>
                    ) : (
                        <>
                            <div className="flex flex-col border-game border-galatime-line bg-galatime-dark/50 lg:min-h-0 lg:flex-1 lg:overflow-hidden">
                                <div className="flex shrink-0 items-center justify-between border-b-game border-galatime-line px-3 py-2">
                                    <h2 className="text-xs uppercase tracking-[0.3em] text-galatime-inkFaint">
                                        {t('survival.shop.title')}
                                    </h2>
                                    {clearedRound !== null && (
                                        <p className="text-xs text-galatime-success">
                                            {t('survival.roundCleared', { round: clearedRound })}
                                        </p>
                                    )}
                                </div>

                                <div className="p-3 sm:p-4 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
                                    {stock.length === 0 ? (
                                        <p className="max-w-md text-xs leading-relaxed text-galatime-inkFaint">
                                            {t('survival.shop.empty')}
                                        </p>
                                    ) : (
                                        <div className="grid auto-rows-fr grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3 lg:h-full">
                                            {stock.map((offer) => {
                                                const active = offer.key === selected?.key;
                                                const purchased = isSurvivalOfferPurchased(run, offer.key);
                                                const name = offer.kind === 'item' ? offer.item.name : offer.pack.name;
                                                return (
                                                    <button
                                                        key={offer.key}
                                                        type="button"
                                                        aria-pressed={active}
                                                        aria-label={t('survival.shop.select', {
                                                            name,
                                                            price: offer.price,
                                                        })}
                                                        onMouseEnter={() => playSfx('hover')}
                                                        onClick={() => {
                                                            playSfx('click');
                                                            setSelectedKey(offer.key);
                                                        }}
                                                        className={`relative flex min-h-40 flex-col border-game bg-galatime-darkHover/70 p-2 text-left outline-offset-2 transition-colors duration-200 focus-visible:outline focus-visible:outline-game focus-visible:outline-galatime-primary ${active
                                                            ? 'border-galatime-warning outline outline-game outline-galatime-warning/40'
                                                            : 'border-galatime-line hover:border-galatime-primary/70'} ${purchased ? 'opacity-60' : ''}`}
                                                    >
                                                        <span className="absolute right-2 top-2 z-10 flex items-center gap-1 border-game border-galatime-warning/50 bg-galatime-background px-1.5 py-0.5 text-xs text-galatime-warning">
                                                            <CommonImage src="/images/ui/coin.png" alt="" className="size-3" />
                                                            {offer.price}
                                                        </span>

                                                        {purchased && (
                                                            <span className="absolute left-2 top-2 z-10 border-game border-galatime-success/50 bg-galatime-background px-1.5 py-0.5 text-xs uppercase tracking-[0.12em] text-galatime-success">
                                                                {t('survival.shop.bought')}
                                                            </span>
                                                        )}

                                                        {offer.kind === 'item' ? <ShelfItemArt /> : <ShelfPackArt />}

                                                        <span className="mt-3 px-0.5 text-xs uppercase tracking-[0.1em] text-white">
                                                            {name}
                                                        </span>
                                                        <span className={`mt-1 px-0.5 text-xs uppercase tracking-[0.12em] ${offer.kind === 'item' ? 'text-galatime-stats-health' : 'text-galatime-accent'}`}>
                                                            {offer.kind === 'item'
                                                                ? itemEffectSummary(offer.item)
                                                                : t('survival.shop.pack')}
                                                        </span>
                                                        <span className="mt-auto flex items-center justify-between gap-2 px-0.5 pt-3">
                                                            <span className="text-xs uppercase tracking-[0.2em] text-galatime-lineStrong">
                                                                {offer.kind === 'item' ? offer.item.category : t('survival.shop.contents')}
                                                            </span>
                                                            <span className={`text-xs uppercase tracking-[0.16em] ${RARITY_CLASS[offer.importance]}`}>
                                                                {t(`survival.rarity.${offer.importance}`)}
                                                            </span>
                                                        </span>
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>
                            </div>

                            {selected && (
                                <div className="grid shrink-0 gap-3 border-game border-galatime-line bg-galatime-dark p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                                    <div className="min-w-0">
                                        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                                            <p className="text-xs uppercase tracking-[0.12em] text-white">
                                                {selected.kind === 'item' ? selected.item.name : selected.pack.name}
                                            </p>
                                            <span className={`text-xs uppercase tracking-[0.16em] ${RARITY_CLASS[selected.importance]}`}>
                                                {t(`survival.rarity.${selected.importance}`)}
                                            </span>
                                            {selectedPurchased && (
                                                <span className="text-xs uppercase tracking-[0.12em] text-galatime-success">
                                                    {t('survival.shop.bought')}
                                                </span>
                                            )}
                                            {selectedOwned > 0 && (
                                                <span className="text-xs uppercase tracking-[0.12em] text-galatime-inkFaint">
                                                    {t('survival.inventory.quantity', { quantity: selectedOwned })}
                                                </span>
                                            )}
                                        </div>
                                        <p className="mt-1 text-xs leading-relaxed text-galatime-inkMuted">
                                            {selected.kind === 'item' ? selected.item.description : selected.pack.description}
                                        </p>
                                        {selected.kind === 'pack' && (
                                            <ul className="mt-2 grid gap-1 sm:grid-cols-2">
                                                {survivalPackContentLines(selected.pack, characters, mobs).map((line) => (
                                                    <li
                                                        key={line.key}
                                                        className="flex items-baseline justify-between gap-2 text-xs"
                                                    >
                                                        <span className="truncate text-galatime-inkMuted">
                                                            {line.label}
                                                            {line.quantity > 1 ? ` ×${line.quantity}` : ''}
                                                        </span>
                                                        <span className="shrink-0 text-galatime-inkFaint">
                                                            {Math.round(line.chance * 100)}%
                                                        </span>
                                                    </li>
                                                ))}
                                            </ul>
                                        )}
                                    </div>
                                    <div className="flex items-center justify-between gap-3 sm:justify-end">
                                        <span className="flex items-center gap-1.5 text-base text-galatime-warning">
                                            <CommonImage src="/images/ui/coin.png" alt="" className="size-4" />
                                            {selected.price}
                                        </span>
                                        <div className="flex flex-col items-end gap-1">
                                            <CommonButton
                                                variant="outline"
                                                disabled={!selectedCanBuy}
                                                title={buyHint}
                                                onPress={() => onBuy(selected)}
                                            >
                                                {t('survival.shop.buy')}
                                            </CommonButton>
                                            {buyHint && (
                                                <span className="text-xs uppercase tracking-[0.12em] text-galatime-inkFaint">
                                                    {buyHint}
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            )}
                        </>
                    )}
                </section>
            </div>
        </div>
    );
}
