/**
 * The in-combat inventory: everything a unit carries, opened from the inventory
 * action card.
 *
 * The popup is centred over the board so the carried grid and the item detail are
 * read together. The left column is deliberately narrow: only the weapon in hand
 * and the skills the unit can use, not a full character sheet. The tabs are the
 * same entries filtered by kind; the detail pane owns the action.
 *
 * The panel is presentation only. Using an item or swapping a weapon is handed
 * back to `CombatEncounter`, which owns the session and the target picker.
 */

import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { CombatUnit } from '@/types/CombatType';
import type { CombatInventoryEntry, CombatWeaponEntry } from '@/controllers/combatController';
import type { ItemDefinition, ItemEffect, ItemRarity, ItemResourceId } from '@/types/InventoryType';
import { getItemDefinition } from '@/services/inventory/itemService';
import {
    CloseIcon,
    InventoryIcon,
    UNKNOWN_ELEMENT_ICON,
    WeaponIcon,
} from '@/assets/GalatimeIcon';
import CommonButton from '@/components/common/CommonButton';
import CommonImage from '@/components/common/CommonImage';
import { usePrefersReducedMotion } from '@/hooks/usePrefersReducedMotion';

/** Beads drawn by the durability meter. Display only: the meter is never dragged. */
const DURABILITY_BEADS = 10;

/** Colour of a durability meter bead, by remaining fraction. */
function durabilityTone(percent: number): string {
    if (percent <= 20) return 'bg-galatime-error';
    if (percent <= 50) return 'bg-galatime-warning';
    return 'bg-galatime-success';
}

interface DurabilityMeterProps {
    durability: number | null;
    maxDurability: number | null;
    indestructible: boolean;
    /** Accessible name of the meter. */
    label: string;
    className?: string;
}

/** Read-only slider-style durability meter: fixed beads, no numbers on screen. */
function DurabilityMeter({
    durability,
    maxDurability,
    indestructible,
    label,
    className = '',
}: DurabilityMeterProps) {
    const max = Math.max(1, maxDurability ?? 1);
    const current = indestructible || durability === null
        ? max
        : Math.max(0, Math.min(max, durability));
    const percent = (current / max) * 100;
    const filled = indestructible
        ? DURABILITY_BEADS
        : Math.round((percent / 100) * DURABILITY_BEADS);

    return (
        <div
            role="img"
            aria-label={`${label} ${Math.round(percent)}%`}
            className={`flex h-2 items-center gap-1 ${className}`}
        >
            {Array.from({ length: DURABILITY_BEADS }, (_, index) => (
                <span
                    key={index}
                    aria-hidden="true"
                    className={`h-full flex-1 ${
                        index < filled
                            ? indestructible
                                ? 'bg-galatime-accent'
                                : durabilityTone(percent)
                            : 'bg-white/15'
                    }`}
                />
            ))}
        </div>
    );
}

type InventoryTab = 'all' | 'consumables' | 'weapons' | 'keyItems';

const INVENTORY_TABS: readonly InventoryTab[] = ['all', 'consumables', 'weapons', 'keyItems'];

type InventoryEntry =
    | {
        kind: 'item';
        key: string;
        item: CombatInventoryEntry;
        definition: ItemDefinition | null;
    }
    | {
        kind: 'weapon';
        key: string;
        weapon: CombatWeaponEntry;
    };

type DetailTone = 'positive' | 'negative' | 'neutral';

interface DetailRow {
    label: string;
    value: string;
    tone: DetailTone;
}

const RARITY_CLASS: Record<ItemRarity, string> = {
    common: 'text-galatime-inkMuted',
    uncommon: 'text-galatime-success',
    rare: 'text-galatime-primaryHover',
    epic: 'text-galatime-accent',
    legendary: 'text-galatime-warning',
};

const TONE_CLASS: Record<DetailTone, string> = {
    positive: 'text-galatime-success',
    negative: 'text-galatime-error',
    neutral: 'text-galatime-ink',
};

/** Ammunition is a carried item, but it is neither a consumable nor a key item. */
function isAmmo(definition: ItemDefinition | null): boolean {
    return definition?.item_type === 'arrow';
}

/** Builds the flat list of everything the unit carries: weapons first, then items. */
function buildEntries(
    items: readonly CombatInventoryEntry[],
    weapons: readonly CombatWeaponEntry[],
): InventoryEntry[] {
    return [
        ...weapons.map((weapon) => ({
            kind: 'weapon' as const,
            key: `weapon:${weapon.index}`,
            weapon,
        })),
        ...items.map((item) => ({
            kind: 'item' as const,
            key: `item:${item.itemId}`,
            item,
            definition: getItemDefinition(item.itemId),
        })),
    ];
}

function entryName(entry: InventoryEntry): string {
    return entry.kind === 'weapon' ? entry.weapon.name : entry.item.name;
}

function entryIconSrc(entry: InventoryEntry): string {
    return entry.kind === 'weapon'
        ? `/images/weapons/${entry.weapon.weaponId}.png`
        : `/images/items/${entry.item.itemId}.png`;
}

/** Sort rank inside the bag and the weapons tab: the weapon in hand leads. */
function entryRank(entry: InventoryEntry): number {
    if (entry.kind === 'weapon') return entry.weapon.equipped ? 0 : 1;

    if (isAmmo(entry.definition)) return 2;

    switch (entry.definition?.category) {
        case 'consumable':
            return 3;
        case 'throwable':
            return 4;
        case 'buff':
            return 5;
        case 'debuff':
            return 6;
        case 'key_item':
            return 7;
        default:
            return 8;
    }
}

function filterEntries(entries: readonly InventoryEntry[], tab: InventoryTab): InventoryEntry[] {
    switch (tab) {
        case 'all':
            return [...entries];
        case 'consumables':
            return entries.filter((entry) => (
                entry.kind === 'item'
                && entry.definition?.category === 'consumable'
                && !isAmmo(entry.definition)
            ));
        case 'weapons':
            return entries.filter((entry) => (
                entry.kind === 'weapon'
                || (entry.kind === 'item' && isAmmo(entry.definition))
            ));
        case 'keyItems':
            return entries.filter((entry) => (
                entry.kind === 'item'
                && !isAmmo(entry.definition)
                && (entry.definition?.category === 'key_item'
                    || entry.definition?.usable_in_combat === false)
            ));
    }
}

function sortEntries(entries: readonly InventoryEntry[], tab: InventoryTab): InventoryEntry[] {
    const sorted = [...entries];

    sorted.sort((left, right) => {
        // The filtered tabs hold one kind, so their names are enough. The bag and
        // the weapons tab mix weapons and ammunition, so the kind leads first.
        if (tab === 'all' || tab === 'weapons') {
            const rank = entryRank(left) - entryRank(right);
            if (rank !== 0) return rank;
        }

        return entryName(left).localeCompare(entryName(right));
    });

    return sorted;
}

function resourceLabel(resource: ItemResourceId, t: TFunction): string {
    return t(`combat.inventory.resource.${resource}`);
}

function turnLabel(turns: number | null, t: TFunction): string {
    return turns === null
        ? t('combat.inventory.untilEnd')
        : t('combat.inventory.turns', { count: turns });
}

function effectRow(effect: ItemEffect, t: TFunction): DetailRow {
    switch (effect.type) {
        case 'restore': {
            const amount = effect.amountMax !== undefined
                ? `+${effect.amount}–${effect.amountMax}`
                : `+${effect.amount}`;
            return {
                label: t('combat.inventory.effect.restore'),
                value: `${amount} ${resourceLabel(effect.resource, t)}`,
                tone: 'positive',
            };
        }
        case 'restore_percent':
            return {
                label: t('combat.inventory.effect.restorePercent'),
                value: `${effect.amountPercent}% ${resourceLabel(effect.resource, t)}`,
                tone: 'positive',
            };
        case 'damage':
            return {
                label: t('combat.inventory.effect.damage'),
                value: `${effect.amount}${effect.element ? ` ${effect.element.toUpperCase()}` : ''}`,
                tone: 'negative',
            };
        case 'status':
            return {
                label: effect.statusEffect,
                value: turnLabel(effect.turns, t),
                tone: effect.debuff ? 'negative' : effect.buff ? 'positive' : 'neutral',
            };
        case 'revive':
            return {
                label: t('combat.inventory.effect.revive'),
                value: `${effect.amountPercent}%`,
                tone: 'positive',
            };
        case 'cleanse':
            return {
                label: t('combat.inventory.effect.cleanse'),
                value: t('combat.inventory.all'),
                tone: 'positive',
            };
        case 'drain':
            return {
                label: t('combat.inventory.effect.drain'),
                value: `${effect.amount}${effect.drainPercent !== undefined ? ` · ${effect.drainPercent}%` : ''}`,
                tone: 'negative',
            };
        case 'mystery':
            return {
                label: t('combat.inventory.effect.mystery'),
                value: turnLabel(effect.turns, t),
                tone: 'neutral',
            };
    }
}

export interface CombatInventoryPopupProps {
    /** The unit whose bag is open. */
    unit: CombatUnit;
    /** Everything the unit carries, as the combat service reports it. */
    items: readonly CombatInventoryEntry[];
    /** The weapons the unit carries, including the one in hand. */
    weapons: readonly CombatWeaponEntry[];
    /** Coins shown in the top-right corner. Omitted outside an economy. */
    coins?: number;
    /** An item was picked: the caller submits it or starts its target picker. */
    onUseItem: (entry: CombatInventoryEntry) => void;
    /** A weapon was picked: the caller swaps it into hand. */
    onEquipWeapon: (entry: CombatWeaponEntry) => void;
    /** The weapon in hand is put away; the caller leaves the unit bare-handed. */
    onUnequipWeapon: () => void;
    onClose: () => void;
}

export function CombatInventoryPopup({
    unit,
    items,
    weapons,
    coins,
    onUseItem,
    onEquipWeapon,
    onUnequipWeapon,
    onClose,
}: CombatInventoryPopupProps) {
    const { t } = useTranslation('combat');
    const reduceMotion = usePrefersReducedMotion();
    const [tab, setTab] = useState<InventoryTab>('all');
    const [selectedKey, setSelectedKey] = useState<string | null>(null);

    const allEntries = useMemo(() => buildEntries(items, weapons), [items, weapons]);
    const tabEntries = useMemo(
        () => sortEntries(filterEntries(allEntries, tab), tab),
        [allEntries, tab],
    );
    // Nothing is selected until the player picks a tile. The detail pane stays
    // blank on open and after a tab change instead of jumping to the first entry.
    const selectedEntry = useMemo(
        () => tabEntries.find((entry) => entry.key === selectedKey) ?? null,
        [tabEntries, selectedKey],
    );

    // The weapon list is the authoritative carried set, but a unit with a natural
    // weapon can reach the popup with no carried entry at all. Fall back to the
    // runtime weapon so the left column never claims the unit is unarmed.
    const equippedWeapon = useMemo(() => {
        const carried = weapons.find((weapon) => weapon.equipped);
        if (carried) {
            return {
                weaponId: carried.weaponId,
                name: carried.name,
                type: unit.weapon?.type ?? null,
                durability: carried.durability,
                maxDurability: carried.maxDurability,
                indestructible: carried.indestructible,
            };
        }

        if (!unit.weapon) return null;

        return {
            weaponId: unit.weapon.id,
            name: unit.weapon.name,
            type: unit.weapon.type,
            durability: unit.weapon.durability,
            maxDurability: unit.weapon.maxDurability,
            indestructible: unit.weapon.indestructible,
        };
    }, [unit.weapon, weapons]);

    const equippedSkills = useMemo(
        () => unit.actions.filter((action) => action.kind === 'skill'),
        [unit.actions],
    );

    const detailRows = useMemo<DetailRow[]>(() => {
        if (!selectedEntry) return [];

        if (selectedEntry.kind === 'weapon') {
            const weapon = selectedEntry.weapon;
            return [
                { label: t('combat.inventory.power'), value: String(weapon.power), tone: 'neutral' },
                { label: t('combat.inventory.accuracy'), value: String(weapon.accuracy), tone: 'neutral' },
                { label: t('combat.inventory.manaCost'), value: String(weapon.manaCost), tone: 'neutral' },
                { label: t('combat.inventory.staminaCost'), value: String(weapon.staminaCost), tone: 'neutral' },
            ];
        }

        const rows = (selectedEntry.definition?.effects ?? []).map((effect) => effectRow(effect, t));
        if (selectedEntry.item.usable) {
            rows.push({
                label: t('combat.inventory.apCost'),
                value: t('combat.inventory.oneAction'),
                tone: 'neutral',
            });
        }
        rows.push({
            label: t('combat.inventory.stack'),
            value: String(selectedEntry.item.quantity),
            tone: 'neutral',
        });

        return rows;
    }, [selectedEntry, t]);

    const selectedSlot = selectedEntry ? tabEntries.indexOf(selectedEntry) + 1 : null;
    const quantityLabel = selectedEntry?.kind === 'item'
        ? `×${selectedEntry.item.quantity}`
        : '';
    const selectedWeapon = selectedEntry?.kind === 'weapon' ? selectedEntry.weapon : null;

    const categoryLabel = selectedEntry?.kind === 'weapon'
        ? t('combat.inventory.category.weapon')
        : selectedEntry?.kind === 'item'
            ? selectedEntry.definition?.item_type === 'arrow'
                ? t('combat.inventory.category.ammo')
                : selectedEntry.definition?.category === 'key_item'
                    ? t('combat.inventory.category.keyItem')
                    : selectedEntry.definition
                        ? t(`combat.inventory.category.${selectedEntry.definition.category}`)
                        : t('combat.inventory.category.item')
            : '';

    const description = selectedEntry?.kind === 'item'
        ? selectedEntry.item.description || selectedEntry.definition?.description || ''
        : '';

    const selectTab = (nextTab: InventoryTab) => {
        setTab(nextTab);
        setSelectedKey(null);
    };

    return (
        <motion.div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.18 }}
            onClick={onClose}
        >
            <motion.div
                role="dialog"
                aria-modal="true"
                aria-label={t('combat.inventory.title')}
                initial={reduceMotion ? false : { opacity: 0, scale: 0.98, y: 10 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={reduceMotion ? undefined : { opacity: 0, scale: 0.98, y: 10 }}
                transition={{ duration: reduceMotion ? 0 : 0.18 }}
                onClick={(event) => event.stopPropagation()}
                className="flex h-[min(90vh,44rem)] w-full max-w-[1180px] flex-col overflow-hidden border-game border-galatime-lineStrong bg-galatime-panelSunken font-custom text-galatime-ink shadow-2xl"
            >
                <header className="flex shrink-0 items-center gap-4 border-b border-galatime-line px-5 py-4 sm:px-6">
                    <div className="min-w-0">
                        <h2 className="truncate text-lg uppercase tracking-[0.2em] text-galatime-ink">
                            {t('combat.inventory.title')}
                        </h2>
                        <p className="truncate text-xs tracking-[0.06em] text-galatime-inkMuted">
                            {unit.name}
                        </p>
                    </div>

                    <div className="ml-auto flex shrink-0 items-center gap-3">
                        {coins !== undefined && (
                            <div
                                title={t('combat.inventory.coins')}
                                className="flex h-10 items-center gap-2 border-game border-galatime-line bg-galatime-panel px-3"
                            >
                                <CommonImage
                                    src="/images/ui/coin.png"
                                    alt=""
                                    className="h-5 w-5"
                                />
                                <span className="text-xs tabular-nums text-galatime-gold">
                                    {coins}
                                </span>
                            </div>
                        )}

                        <CommonButton
                            variant="ghost"
                            autoFocus
                            icon={<CloseIcon className="h-5 w-5" />}
                            aria-label={t('combat.inventory.close')}
                            onPress={onClose}
                            className="shrink-0 p-1 opacity-60 hover:opacity-100"
                        />
                    </div>
                </header>

                <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-galatime-line px-5 py-3 sm:px-6">
                    <div
                        role="tablist"
                        aria-label={t('combat.inventory.title')}
                        className="flex flex-wrap items-center gap-1"
                    >
                        {INVENTORY_TABS.map((tabId) => {
                            const active = tab === tabId;

                            // Same selection language as the Settings sidebar: the
                            // active tab keeps the white fill, the resting ones lean on
                            // opacity so the ghost hover still applies.
                            return (
                                <CommonButton
                                    key={tabId}
                                    variant="ghost"
                                    size="sm"
                                    role="tab"
                                    aria-selected={active}
                                    onPress={() => selectTab(tabId)}
                                    className={`border-0 px-3 py-1.5 tracking-[0.15em] ${
                                        active
                                            ? 'bg-white font-semibold text-galatime-dark'
                                            : 'opacity-60 hover:opacity-100'
                                    }`}
                                >
                                    {t(`combat.inventory.tabs.${tabId}`)}
                                </CommonButton>
                            );
                        })}
                    </div>

                    <span className="ml-auto text-2xs tabular-nums text-galatime-gold">
                        {t('combat.inventory.itemCount', { count: allEntries.length })}
                    </span>
                </div>

                <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-5 sm:p-6 lg:flex-row lg:overflow-hidden">
                    <aside className="flex shrink-0 flex-col gap-4 lg:min-h-0 lg:w-72 lg:overflow-y-auto lg:pr-1">
                        <section className="flex flex-col gap-2">
                            <div className="flex items-center gap-3">
                                <span className="text-2xs uppercase tracking-[0.08em] text-galatime-inkMuted">
                                    {t('combat.inventory.equippedWeapon')}
                                </span>
                                <span className="h-px flex-1 bg-galatime-line" />
                            </div>

                            {equippedWeapon ? (
                                <div className="flex items-center gap-3 border-game border-galatime-line bg-galatime-panel p-3">
                                    <CommonImage
                                        src={`/images/weapons/${equippedWeapon.weaponId}.png`}
                                        alt=""
                                        fallbackSrc={UNKNOWN_ELEMENT_ICON}
                                        className="h-10 w-10 shrink-0"
                                    />
                                    <div className="min-w-0 flex-1">
                                        <div className="truncate text-xs text-galatime-ink">
                                            {equippedWeapon.name}
                                        </div>
                                        {equippedWeapon.type && (
                                            <div className="mt-1 truncate text-2xs uppercase text-galatime-inkFaint">
                                                {equippedWeapon.type}
                                            </div>
                                        )}
                                        <div className="mt-1.5 flex items-center gap-2">
                                            <span className="shrink-0 text-2xs uppercase tracking-[0.08em] text-galatime-inkFaint">
                                                {t('combat.inventory.durability')}
                                            </span>
                                            <DurabilityMeter
                                                durability={equippedWeapon.durability}
                                                maxDurability={equippedWeapon.maxDurability}
                                                indestructible={equippedWeapon.indestructible}
                                                label={t('combat.inventory.durability')}
                                                className="flex-1"
                                            />
                                        </div>
                                    </div>
                                </div>
                            ) : (
                                <p className="text-2xs text-galatime-inkFaint">
                                    {t('combat.inventory.noWeapon')}
                                </p>
                            )}
                        </section>

                        <section className="flex flex-col gap-2">
                            <div className="flex items-center gap-3">
                                <span className="text-2xs uppercase tracking-[0.08em] text-galatime-inkMuted">
                                    {t('combat.inventory.equippedSkills')}
                                </span>
                                <span className="h-px flex-1 bg-galatime-line" />
                            </div>

                            {equippedSkills.length === 0 ? (
                                <p className="text-2xs text-galatime-inkFaint">
                                    {t('combat.inventory.noSkills')}
                                </p>
                            ) : (
                                <ul className="flex flex-col gap-2">
                                    {equippedSkills.map((skill) => {
                                        const costs: string[] = [];
                                        if (skill.costs.mana > 0) {
                                            costs.push(`${t('combat.inventory.resource.mana')} ${skill.costs.mana}`);
                                        }
                                        if (skill.costs.stamina > 0) {
                                            costs.push(`${t('combat.inventory.resource.stamina')} ${skill.costs.stamina}`);
                                        }
                                        if (skill.costs.hp > 0) {
                                            costs.push(`${t('combat.inventory.resource.hp')} ${skill.costs.hp}`);
                                        }

                                        return (
                                            <li
                                                key={skill.id}
                                                className="border-game border-galatime-line bg-galatime-panel px-3 py-2"
                                            >
                                                <div className="truncate text-2xs text-galatime-ink">
                                                    {skill.name}
                                                </div>
                                                <div className="mt-1 text-2xs text-galatime-inkFaint">
                                                    {costs.length > 0
                                                        ? costs.join(' · ')
                                                        : t('combat.inventory.noCost')}
                                                </div>
                                            </li>
                                        );
                                    })}
                                </ul>
                            )}
                        </section>
                    </aside>

                    <div className="grid min-w-0 flex-1 gap-5 lg:min-h-0 lg:grid-cols-[minmax(0,1fr)_23rem] lg:grid-rows-1">
                        <div className="min-w-0 lg:min-h-0 lg:overflow-y-auto lg:pr-1">
                            <div className="mb-3 flex items-center gap-3">
                                <span className="text-2xs uppercase tracking-[0.08em] text-galatime-inkMuted">
                                    {t('combat.inventory.carried')}
                                </span>
                                <span className="h-px flex-1 bg-galatime-line" />
                                <span className="hidden text-2xs text-galatime-inkFaint sm:inline">
                                    {t('combat.inventory.inspect')}
                                </span>
                            </div>

                            <AnimatePresence mode="wait" initial={false}>
                                <motion.div
                                    key={tab}
                                    initial={reduceMotion ? false : { opacity: 0, y: 6 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    exit={reduceMotion ? { opacity: 1 } : { opacity: 0, y: -6 }}
                                    transition={{ duration: reduceMotion ? 0 : 0.15 }}
                                >
                                    <div className="grid grid-cols-5 gap-2 sm:grid-cols-6">
                                        {tabEntries.map((entry) => {
                                            const selected = entry.key === selectedEntry?.key;

                                            return (
                                                <button
                                                    key={entry.key}
                                                    type="button"
                                                    aria-pressed={selected}
                                                    aria-label={entryName(entry)}
                                                    onClick={() =>
                                                        setSelectedKey((current) =>
                                                            current === entry.key ? null : entry.key,
                                                        )
                                                    }
                                                    className={`relative flex aspect-square items-center justify-center border-game transition-colors ${
                                                        selected
                                                            ? 'border-galatime-gold bg-white text-galatime-dark'
                                                            : 'border-galatime-line bg-galatime-panel hover:border-galatime-lineStrong'
                                                    }`}
                                                >
                                                    <CommonImage
                                                        src={entryIconSrc(entry)}
                                                        alt=""
                                                        fallbackSrc={UNKNOWN_ELEMENT_ICON}
                                                        className="h-8 w-8"
                                                    />
                                                    {entry.kind === 'weapon' && entry.weapon.equipped ? (
                                                        <span
                                                            className={`absolute bottom-0 right-0 flex h-4 min-w-4 items-center justify-center px-0.5 text-2xs leading-none ${
                                                                selected
                                                                    ? 'bg-galatime-dark text-white'
                                                                    : 'bg-white text-galatime-dark'
                                                            }`}
                                                        >
                                                            {t('combat.inventory.equippedShort')}
                                                        </span>
                                                    ) : entry.kind === 'item' ? (
                                                        <span
                                                            className={`absolute inset-x-0 bottom-0 pr-1.5 text-right text-2xs leading-5 tabular-nums ${
                                                                selected ? 'text-galatime-dark' : 'text-galatime-ink'
                                                            }`}
                                                        >
                                                            {entry.item.quantity}
                                                        </span>
                                                    ) : null}
                                                </button>
                                            );
                                        })}
                                    </div>
                                </motion.div>
                            </AnimatePresence>
                        </div>

                        <aside className="flex min-w-0 flex-col gap-4 lg:min-h-0 lg:overflow-y-auto lg:pr-1">
                            {selectedEntry && (
                                <>
                                    <div
                                        className={`relative flex items-center justify-center border-game border-galatime-line bg-galatime-panel ${
                                            selectedWeapon ? 'h-52' : 'h-[120px]'
                                        }`}
                                    >
                                        <CommonImage
                                            src={entryIconSrc(selectedEntry)}
                                            alt=""
                                            fallbackSrc={UNKNOWN_ELEMENT_ICON}
                                            className={selectedWeapon
                                                ? 'h-full w-full object-contain p-4'
                                                : 'h-14 w-14'}
                                        />
                                        {selectedWeapon && (
                                            <span className="absolute left-2 top-2 text-2xs uppercase tracking-[0.08em] text-galatime-inkFaint">
                                                {categoryLabel}
                                            </span>
                                        )}
                                        {!selectedWeapon && (
                                            <span className="absolute bottom-2 left-2 text-2xs uppercase tracking-[0.08em] text-galatime-inkFaint">
                                                {t('combat.inventory.pouchSlot', {
                                                    slot: String(selectedSlot ?? 1).padStart(2, '0'),
                                                })}
                                            </span>
                                        )}
                                    </div>

                                    <div className="flex min-w-0 items-center gap-2">
                                        <span className="min-w-0 flex-1 truncate text-xs text-galatime-ink">
                                            {entryName(selectedEntry)}
                                        </span>
                                        {quantityLabel && (
                                            <span className="shrink-0 text-sm tabular-nums text-galatime-gold">
                                                {quantityLabel}
                                            </span>
                                        )}
                                        {selectedWeapon?.equipped && (
                                            <span className="shrink-0 bg-white px-1.5 py-0.5 text-2xs uppercase tracking-[0.08em] text-galatime-dark">
                                                {t('combat.inventory.equippedTag')}
                                            </span>
                                        )}
                                    </div>

                                    {selectedEntry.kind === 'item' && selectedEntry.definition && (
                                        <div className="truncate text-2xs uppercase tracking-[0.08em] text-galatime-inkFaint">
                                            <span>{categoryLabel}</span>
                                            <span className={RARITY_CLASS[selectedEntry.definition.rarity]}>
                                                {' · '}
                                                {t(`combat.inventory.rarity.${selectedEntry.definition.rarity}`)}
                                            </span>
                                        </div>
                                    )}

                                    {selectedWeapon && (
                                        <div className="flex items-center gap-2">
                                            <span className="shrink-0 text-2xs uppercase tracking-[0.08em] text-galatime-inkFaint">
                                                {t('combat.inventory.durability')}
                                            </span>
                                            <DurabilityMeter
                                                durability={selectedWeapon.durability}
                                                maxDurability={selectedWeapon.maxDurability}
                                                indestructible={selectedWeapon.indestructible}
                                                label={t('combat.inventory.durability')}
                                                className="flex-1"
                                            />
                                        </div>
                                    )}

                                    {description && (
                                        <p className="text-xs leading-6 text-galatime-inkMuted">
                                            {description}
                                        </p>
                                    )}

                                    <div className="h-px bg-galatime-line" />

                                    <div className="flex flex-col gap-1.5">
                                        {detailRows.map((row, index) => (
                                            <div
                                                key={`${row.label}-${index}`}
                                                className="flex min-h-6 items-center gap-3 text-2xs uppercase tracking-[0.06em] text-galatime-inkFaint"
                                            >
                                                <span className="shrink-0">{row.label}</span>
                                                <span className="h-px flex-1 bg-galatime-line/60" />
                                                <span className={`shrink-0 text-xs ${TONE_CLASS[row.tone]}`}>
                                                    {row.value}
                                                </span>
                                            </div>
                                        ))}
                                    </div>

                                    <div className="mt-auto flex pt-2">
                                        {selectedEntry.kind === 'item' ? (
                                            <CommonButton
                                                variant="ghost"
                                                icon={<InventoryIcon className="h-4 w-4" />}
                                                disabled={!selectedEntry.item.usable}
                                                onPress={() => onUseItem(selectedEntry.item)}
                                                className="h-10 flex-1 border-game border-galatime-gold bg-galatime-success/15 text-xs uppercase tracking-[0.1em] text-galatime-gold hover:bg-galatime-success/25 disabled:opacity-40"
                                            >
                                                {t('combat.inventory.use')}
                                            </CommonButton>
                                        ) : selectedEntry.weapon.equipped ? (
                                            <CommonButton
                                                variant="ghost"
                                                icon={<WeaponIcon className="h-4 w-4" />}
                                                onPress={onUnequipWeapon}
                                                className="h-10 flex-1 border-game border-galatime-gold bg-galatime-success/15 text-xs uppercase tracking-[0.1em] text-galatime-gold hover:bg-galatime-success/25 disabled:opacity-40"
                                            >
                                                {t('combat.inventory.unequip')}
                                            </CommonButton>
                                        ) : (
                                            <CommonButton
                                                variant="ghost"
                                                icon={<WeaponIcon className="h-4 w-4" />}
                                                disabled={!selectedEntry.weapon.usable}
                                                onPress={() => onEquipWeapon(selectedEntry.weapon)}
                                                className="h-10 flex-1 border-game border-galatime-gold bg-galatime-success/15 text-xs uppercase tracking-[0.1em] text-galatime-gold hover:bg-galatime-success/25 disabled:opacity-40"
                                            >
                                                {t('combat.inventory.equip')}
                                            </CommonButton>
                                        )}
                                    </div>
                                </>
                            )}
                        </aside>
                    </div>
                </div>

                <footer className="flex shrink-0 items-center gap-3 border-t border-galatime-line px-5 py-3 text-2xs uppercase tracking-[0.06em] text-galatime-inkFaint sm:px-6">
                    <span>{t('combat.inventory.hints')}</span>
                </footer>
            </motion.div>
        </motion.div>
    );
}

export default CombatInventoryPopup;
