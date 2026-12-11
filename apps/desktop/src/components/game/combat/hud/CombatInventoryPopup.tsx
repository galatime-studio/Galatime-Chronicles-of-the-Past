/**
 * The in-combat bag: everything a unit carries, opened from the inventory action.
 *
 * The surface borrows the dialogue box's skin — a top-to-bottom wash, a hairline
 * frame inset from the edge with heavier corner brackets, and white ink — and the
 * tiles/tabs/actions borrow the extra-movement card's behaviour: hovering traces
 * the bracket frame, and the active selection is a flat lavender block.
 *
 * The panel is presentation only. Using an item, swapping a weapon or dropping
 * something is handed back to `CombatEncounter`, which owns the session, the
 * target picker and the help surface.
 */

import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { CombatLine, CombatUnit } from '@/types/CombatType';
import type { CombatInventoryEntry, CombatWeaponEntry } from '@/controllers/combatController';
import type { ItemDefinition, ItemEffect, ItemResourceId } from '@/types/InventoryType';
import { getItemDefinition } from '@/services/inventory/itemService';
import {
    InventoryIcon,
    ItemsIcon,
    KeyIcon,
    PotionsIcon,
    TrashIcon,
    UNKNOWN_ELEMENT_ICON,
    UnknownIcon,
    WeaponIcon,
} from '@/assets/GalatimeIcon';
import CommonButton from '@/components/common/CommonButton';
import { CommonCloseButton } from '@/components/common/CommonCloseButton';
import CommonImage from '@/components/common/CommonImage';
import CommonPopup from '@/components/common/CommonPopup';
import CommonTooltip from '@/components/common/CommonTooltip';
import DialogueFrame from '@/components/common/DialogueFrame';
import { usePrefersReducedMotion } from '@/hooks/usePrefersReducedMotion';
import { useControlHeld } from '@/hooks/useControlHeld';
import { useControlListener } from '@/context/GameContext';

/** Beads drawn by the durability meter. Display only: the meter is never dragged. */
const DURABILITY_BEADS = 10;

/** Stand-in portrait for a fallen ally whose sprite the caller cannot resolve. */
const UNKNOWN_ENTITY_IMAGE = '/images/ui/misc/unknown.png';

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
                            : 'bg-galatime-line'
                    }`}
                />
            ))}
        </div>
    );
}

type InventoryTab = 'potions' | 'items' | 'weapons' | 'keyItems';

const INVENTORY_TABS: readonly InventoryTab[] = ['potions', 'items', 'weapons', 'keyItems'];

/** The glyph for a page's tab: flask, supplies, weapon and key. */
const TAB_ICON: Record<InventoryTab, React.FC<{ className?: string }>> = {
    potions: PotionsIcon,
    items: ItemsIcon,
    weapons: WeaponIcon,
    keyItems: KeyIcon,
};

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

const TONE_CLASS: Record<DetailTone, string> = {
    positive: 'text-galatime-successHover',
    negative: 'text-galatime-errorHover',
    neutral: 'text-white',
};

/** Ammunition is a carried item, but it is neither a potion nor a key item. */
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

/** Sort rank inside the pages that mix kinds: the weapon in hand leads. */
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
        case 'potions':
            return entries.filter((entry) => (
                entry.kind === 'item'
                && entry.definition?.category === 'consumable'
                && !isAmmo(entry.definition)
            ));
        case 'items':
            // The catch-all page: carried supplies that are neither potions,
            // weapons/ammunition, nor key items.
            return entries.filter((entry) => (
                entry.kind === 'item'
                && !isAmmo(entry.definition)
                && entry.definition?.category !== 'consumable'
                && entry.definition?.category !== 'key_item'
                && entry.definition?.usable_in_combat !== false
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
        // The potions, items and key pages hold one kind, so their names are
        // enough. The weapons page mixes weapons and ammunition, so kind leads.
        if (tab === 'weapons') {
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

/** One fallen ally the revive picker can call back. */
export interface CombatFallenAlly {
    id: string;
    name: string;
    line: CombatLine;
    spriteUrl?: string;
}

interface FallenAllyPickerProps {
    /** The revive item that opened the picker. */
    entry: CombatInventoryEntry;
    allies: readonly CombatFallenAlly[];
    /** Max-HP percentage the revive restores; 0 when the item authors none. */
    percent: number;
    onPick: (unitId: string) => void;
    onCancel: () => void;
}

/**
 * The revive item's target step, drawn in the bag instead of on the board.
 *
 * A fallen unit leaves the board (and sinks out of it), so a corpse cannot be
 * clicked there. This view takes over the bag's body instead: one row per ally
 * the item can bring back, wearing the same ghost-bracket language as its tiles.
 */
function FallenAllyPicker({ entry, allies, percent, onPick, onCancel }: FallenAllyPickerProps) {
    const { t } = useTranslation('combat');

    return (
        <div className="flex min-h-0 flex-1 flex-col gap-4">
            <div className="flex shrink-0 items-center gap-3">
                <span className="text-2xs uppercase tracking-[0.2em] text-white">
                    {t('combat.inventory.reviveTitle')}
                </span>
                <span className="flex-1 border-t-game border-galatime-line" />
                <span className="shrink-0 text-2xs tabular-nums tracking-[0.1em] text-galatime-accent">
                    +{percent}%
                </span>
            </div>

            <p className="shrink-0 text-xs leading-6 text-white/90">
                {t('combat.inventory.reviveIntro', { item: entry.name, percent })}
            </p>

            {allies.length === 0 ? (
                <p className="border-game border-galatime-line bg-black/20 px-4 py-3 text-xs leading-6 text-galatime-inkMuted">
                    {t('combat.inventory.reviveEmpty')}
                </p>
            ) : (
                <div className="grid min-h-0 flex-1 content-start gap-2 overflow-y-auto sm:grid-cols-2">
                    {allies.map((ally, index) => (
                        <CommonButton
                            key={ally.id}
                            variant="ghost"
                            autoFocus={index === 0}
                            aria-label={t('combat.inventory.reviveActionFor', { name: ally.name })}
                            onPress={() => onPick(ally.id)}
                            className="common-button-anchor h-20 w-full p-0"
                        >
                            <span className="flex h-full w-full items-center gap-3 px-3">
                                <span className="flex h-14 w-14 shrink-0 items-center justify-center border-game border-galatime-line bg-black/20">
                                    <CommonImage
                                        src={ally.spriteUrl || UNKNOWN_ENTITY_IMAGE}
                                        alt=""
                                        fallbackSrc={UNKNOWN_ENTITY_IMAGE}
                                        className="h-12 w-12"
                                    />
                                </span>
                                <span className="flex min-w-0 flex-1 flex-col items-start gap-1">
                                    <span className="max-w-full truncate text-sm tracking-[0.06em]">
                                        {ally.name}
                                    </span>
                                    <span className="text-2xs uppercase tracking-[0.16em] opacity-70">
                                        {t(`combat.inventory.lane.${ally.line}`)}
                                    </span>
                                </span>
                                <span className="shrink-0 text-2xs uppercase tracking-[0.14em] opacity-80">
                                    {t('combat.inventory.reviveAction')}
                                </span>
                            </span>
                        </CommonButton>
                    ))}
                </div>
            )}

            <div className="mt-auto flex shrink-0 justify-end pt-2">
                <CommonButton
                    variant="ghost"
                    size="lg"
                    onPress={onCancel}
                    className="h-9 min-w-40"
                >
                    {t('combat.inventory.reviveBack')}
                </CommonButton>
            </div>
        </div>
    );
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
    /** A revive item was picked: the caller opens its fallen-ally picker. */
    onBeginRevive: (entry: CombatInventoryEntry) => void;
    /** The revive picker is open for this item; `null` shows the bag. */
    reviveEntry: CombatInventoryEntry | null;
    /** Every ally the open revive item may call back. */
    fallenAllies: readonly CombatFallenAlly[];
    /** A fallen ally was picked: the caller submits the revive at that unit. */
    onPickReviveTarget: (entry: CombatInventoryEntry, unitId: string) => void;
    /** The picker backs out to the bag. */
    onCancelRevive: () => void;
    /** A weapon was picked: the caller swaps it into hand. */
    onEquipWeapon: (entry: CombatWeaponEntry) => void;
    /** The weapon in hand is put away; the caller leaves the unit bare-handed. */
    onUnequipWeapon: () => void;
    /** One unit of the selected item is discarded. */
    onDropItem: (entry: CombatInventoryEntry) => void;
    /** The selected weapon is removed from the carried list for this fight. */
    onDropWeapon: (entry: CombatWeaponEntry) => void;
    /** The help guide is opened; the caller owns the layer so Escape closes it first. */
    onOpenHelp: () => void;
    onClose: () => void;
}

/** First two letters of a name, so "Arthur" reads "AR" in the plate. */
function initials(name: string): string {
    return name.replace(/\s+/g, '').slice(0, 2).toUpperCase();
}

export function CombatInventoryPopup({
    unit,
    items,
    weapons,
    coins,
    onUseItem,
    onBeginRevive,
    reviveEntry,
    fallenAllies,
    onPickReviveTarget,
    onCancelRevive,
    onEquipWeapon,
    onUnequipWeapon,
    onDropItem,
    onDropWeapon,
    onOpenHelp,
    onClose,
}: CombatInventoryPopupProps) {
    const { t } = useTranslation('combat');
    const reduceMotion = usePrefersReducedMotion();
    const [tab, setTab] = useState<InventoryTab>('potions');
    const [selectedKey, setSelectedKey] = useState<string | null>(null);
    /** The entry the player asked to drop, held while the confirmation is open. */
    const [dropTarget, setDropTarget] = useState<InventoryEntry | null>(null);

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
        if (selectedEntry.definition) {
            rows.push({
                label: t('combat.inventory.value'),
                value: t('combat.inventory.valueCoins', { count: selectedEntry.definition.price }),
                tone: 'neutral',
            });
        }

        return rows;
    }, [selectedEntry, t]);

    const selectedWeapon = selectedEntry?.kind === 'weapon' ? selectedEntry.weapon : null;

    const description = selectedEntry?.kind === 'item'
        ? selectedEntry.item.description || selectedEntry.definition?.description || ''
        : selectedWeapon?.description || '';

    // The primary verb: potions are drunk, other items used, weapons drawn or put away.
    // A revive consumable is used, not drunk, even though it shares the potion page.
    const isReviveTarget = selectedEntry?.kind === 'item'
        && selectedEntry.item.target === 'dead_ally';
    const isPotion = selectedEntry?.kind === 'item'
        && selectedEntry.definition?.category === 'consumable'
        && !isReviveTarget;
    const primaryLabel = !selectedEntry
        ? ''
        : selectedEntry.kind === 'weapon'
            ? selectedEntry.weapon.equipped
                ? t('combat.inventory.unequip')
                : t('combat.inventory.equip')
            : isPotion
                ? t('combat.inventory.drink')
                : t('combat.inventory.use');
    const primaryDisabled = !selectedEntry
        || (selectedEntry.kind === 'item' && (
            !selectedEntry.item.usable
            || (selectedEntry.item.target === 'dead_ally' && selectedEntry.item.targetIds.length === 0)
        ))
        || (selectedEntry.kind === 'weapon' && !selectedEntry.weapon.usable);

    // A revive item has no single percentage: the effect is authored per item, so
    // read it for the picker's heading. Missing effects read as 0 rather than a lie.
    const revivePercent = useMemo(() => {
        if (!reviveEntry) return 0;
        const definition = getItemDefinition(reviveEntry.itemId);
        const effect = definition?.effects.find(
            (candidate): candidate is Extract<ItemEffect, { type: 'revive' }> => candidate.type === 'revive',
        );
        return effect?.amountPercent ?? 0;
    }, [reviveEntry]);
    // The primary verb is "Unequip" only for the weapon in hand. That button is held
    // in its active (solid lavender) look so the equipped state reads without hovering.
    const primaryIsUnequip = selectedWeapon?.equipped ?? false;

    const selectTab = (nextTab: InventoryTab) => {
        setTab(nextTab);
        setSelectedKey(null);
    };

    const handlePrimary = () => {
        if (!selectedEntry || reviveEntry) return;
        if (selectedEntry.kind === 'item') {
            // A dead-ally item cannot be aimed at the board (fallen units leave it),
            // so it swaps the bag's body for its own fallen-ally picker.
            if (selectedEntry.item.target === 'dead_ally') {
                onBeginRevive(selectedEntry.item);
                return;
            }
            onUseItem(selectedEntry.item);
            return;
        }
        if (selectedEntry.weapon.equipped) {
            onUnequipWeapon();
            return;
        }
        onEquipWeapon(selectedEntry.weapon);
    };

    /** Asks before discarding: the entry stays selected while the prompt is open. */
    const handleDrop = () => {
        if (!selectedEntry) return;
        setDropTarget(selectedEntry);
    };

    /** Confirms the pending drop, then clears the detail pane. */
    const confirmDrop = () => {
        if (!dropTarget) return;
        const target = dropTarget;
        setDropTarget(null);
        if (target.kind === 'item') {
            onDropItem(target.item);
        } else {
            onDropWeapon(target.weapon);
        }
        setSelectedKey(null);
    };

    // The action button prints the real, rebindable key from the control registry
    // (never a hardcoded letter), and that key fires exactly what the click does.
    // Only the primary action is bound; Drop has no key of its own.
    // The action button reads as pressed while its key is physically down, the
    // same cue a held pointer gives it. A disabled action stays quiet (the
    // pressed look is guarded on `:not(:disabled)` in the button's own CSS).
    const useItemHeld = useControlHeld('useItem');
    useControlListener({
        useItem: () => {
            if (!primaryDisabled && !reviveEntry) handlePrimary();
        },
    }, { mutedByModal: true });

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
                style={{
                    backgroundImage:
                        'linear-gradient(to bottom, var(--dialogue-panel-from), var(--dialogue-panel-to))',
                }}
                className="relative flex h-[min(92vh,48rem)] w-full max-w-[1180px] overflow-hidden font-custom text-white shadow-2xl"
            >
                {/* The dialogue frame: a hairline inset from the card's own edge, so the
                    wash shows as the margin between the line and the panel. */}
                <DialogueFrame inset="panel" className="z-10 opacity-100" />

                <div className="relative z-20 flex h-full w-full flex-col p-7 sm:p-8">
                    <header className="flex shrink-0 items-center gap-4">
                        <div className="flex min-w-0 items-center gap-4">
                            <span className="flex h-12 w-12 shrink-0 items-center justify-center bg-galatime-accent text-lg tracking-[0.1em] text-galatime-dark">
                                {initials(unit.name)}
                            </span>
                            <div className="min-w-0">
                                <h2 className="truncate text-2xl tracking-[0.18em] text-white">
                                    {t('combat.inventory.title')}
                                </h2>
                                <p className="truncate text-2xs uppercase tracking-[0.2em] text-galatime-inkFaint">
                                    {unit.name} · {t(`combat.inventory.lane.${unit.line}`)}
                                </p>
                            </div>
                        </div>

                        <div className="ml-auto flex shrink-0 items-center gap-2.5">
                            {coins !== undefined && (
                                <div
                                    title={t('combat.inventory.coins')}
                                    className="flex h-9 items-center gap-2 border-game border-galatime-line px-3"
                                >
                                    <CommonImage
                                        src="/images/ui/coin.png"
                                        alt=""
                                        className="h-4 w-4"
                                    />
                                    <span className="text-2xs tabular-nums tracking-[0.1em] text-galatime-gold">
                                        {coins}
                                    </span>
                                </div>
                            )}

                            <CommonButton
                                variant="ghost"
                                icon={<UnknownIcon className="h-4 w-4" />}
                                aria-label={t('combat.inventory.help')}
                                onPress={onOpenHelp}
                                className="h-9 w-9 shrink-0"
                            />

                            <CommonCloseButton
                                label={t('combat.inventory.close')}
                                onClick={onClose}
                                autoFocus
                                className="h-9 w-9"
                            />
                        </div>
                    </header>

                    <div className="my-4 shrink-0 border-t-game border-galatime-line" />

                    {reviveEntry ? (
                        <FallenAllyPicker
                            entry={reviveEntry}
                            allies={fallenAllies}
                            percent={revivePercent}
                            onPick={(unitId) => onPickReviveTarget(reviveEntry, unitId)}
                            onCancel={onCancelRevive}
                        />
                    ) : (
                    <div className="grid min-h-0 flex-1 grid-cols-1 gap-5 overflow-y-auto lg:grid-cols-[auto_minmax(0,1fr)_minmax(0,1.65fr)] lg:grid-rows-[minmax(0,1fr)] lg:gap-6 lg:overflow-hidden">
                        {/* Pages: an island of icon-only tabs down the left, as tall as the row. */}
                        <nav
                            role="tablist"
                            aria-orientation="vertical"
                            aria-label={t('combat.inventory.title')}
                            className="flex flex-row gap-2 border-game border-galatime-line p-2 lg:h-full lg:flex-col"
                        >
                            {INVENTORY_TABS.map((tabId) => {
                                const active = tab === tabId;
                                const IconComponent = TAB_ICON[tabId];

                                return (
                                    <CommonButton
                                        key={tabId}
                                        variant="ghost"
                                        role="tab"
                                        aria-selected={active}
                                        aria-label={t(`combat.inventory.tabs.${tabId}`)}
                                        selected={active}
                                        onPress={() => selectTab(tabId)}
                                        icon={<IconComponent className="h-5 w-5" />}
                                        className="h-11 w-11 shrink-0"
                                    />
                                );
                            })}
                        </nav>

                        {/* The carried list for the open page. */}
                        <div className="flex min-w-0 flex-col gap-3 lg:min-h-0 lg:overflow-y-auto lg:pr-1">
                            <div className="flex shrink-0 items-center gap-3">
                                <span className="text-2xs uppercase tracking-[0.2em] text-white">
                                    {t(`combat.inventory.tabs.${tab}`)}
                                </span>
                                <span className="flex-1 border-t-game border-galatime-line" />
                                <span className="shrink-0 text-2xs tabular-nums text-white">
                                    {tabEntries.length}
                                </span>
                            </div>

                            <AnimatePresence mode="wait" initial={false}>
                                <motion.div
                                    key={tab}
                                    initial={reduceMotion ? false : { opacity: 0, y: 6 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    exit={reduceMotion ? { opacity: 1 } : { opacity: 0, y: -6 }}
                                    transition={{ duration: reduceMotion ? 0 : 0.15 }}
                                    className="grid grid-cols-4 gap-2 sm:grid-cols-5"
                                >
                                    {tabEntries.map((entry) => {
                                        const selected = entry.key === selectedEntry?.key;
                                        const name = entryName(entry);

                                        return (
                                            <CommonTooltip
                                                key={entry.key}
                                                variant="panel"
                                                gap={16}
                                                tooltipClassName="px-2.5 py-1.5"
                                                content={(
                                                    // The compact hover bar carries the entry's
                                                    // name only; it is informational, so the
                                                    // tiles need no action hint.
                                                    <span className="whitespace-nowrap font-custom text-xs leading-none tracking-[0.1em]">
                                                        {name}
                                                    </span>
                                                )}
                                            >
                                                <CommonButton
                                                    variant="ghost"
                                                    aria-pressed={selected}
                                                    aria-label={name}
                                                    selected={selected}
                                                    onPress={() => setSelectedKey((current) => (
                                                        current === entry.key ? null : entry.key
                                                    ))}
                                                    className="common-button-anchor aspect-square p-0"
                                                >
                                                    {/* The anchor mode stretches the button's
                                                        content span over the tile, so the badge
                                                        pins to the tile's own bottom-right corner
                                                        (the icon stays centred by the span). */}
                                                    <CommonImage
                                                        src={entryIconSrc(entry)}
                                                        alt=""
                                                        fallbackSrc={UNKNOWN_ELEMENT_ICON}
                                                        className="h-9 w-9"
                                                    />
                                                    {entry.kind === 'weapon' && entry.weapon.equipped ? (
                                                        <span className={`absolute bottom-1 right-1.5 text-2xs leading-none ${
                                                            selected ? 'text-galatime-dark' : 'text-galatime-ink'
                                                        }`}
                                                        >
                                                            {t('combat.inventory.equippedShort')}
                                                        </span>
                                                    ) : entry.kind === 'item' ? (
                                                        <span className={`absolute bottom-1 right-1.5 text-2xs leading-none tabular-nums ${
                                                            selected ? 'text-galatime-dark' : 'text-galatime-inkMuted'
                                                        }`}
                                                        >
                                                            ×{entry.item.quantity}
                                                        </span>
                                                    ) : null}
                                                </CommonButton>
                                            </CommonTooltip>
                                        );
                                    })}
                                </motion.div>
                            </AnimatePresence>
                        </div>

                        {/* Detail: the selected entry, its useful facts and its actions. */}
                        <aside className="flex min-w-0 flex-col gap-4 lg:min-h-0 lg:overflow-y-auto lg:pl-1">
                            {selectedEntry ? (
                                <>
                                    {/* The display: the sprite fills the plate up to a fixed
                                        margin, so the glow and the art share the frame
                                        instead of the art floating small at its centre. */}
                                    <div className="relative flex h-64 shrink-0 items-center justify-center border-game border-galatime-line bg-black/20">
                                        <span
                                            aria-hidden="true"
                                            className="absolute h-52 w-52 rounded-full blur-2xl"
                                            style={{
                                                background:
                                                    'radial-gradient(circle, rgba(245,194,74,0.28), transparent 70%)',
                                            }}
                                        />
                                        <CommonImage
                                            src={entryIconSrc(selectedEntry)}
                                            alt=""
                                            fallbackSrc={UNKNOWN_ELEMENT_ICON}
                                            className="relative h-52 w-52"
                                        />
                                    </div>

                                    <div className="flex min-w-0 items-baseline gap-3">
                                        <h3 className="min-w-0 flex-1 truncate text-2xl tracking-[0.06em] text-white">
                                            {entryName(selectedEntry)}
                                        </h3>
                                        {selectedEntry.kind === 'item' && (
                                            <span className="shrink-0 text-sm tabular-nums text-galatime-gold">
                                                ×{selectedEntry.item.quantity}
                                            </span>
                                        )}
                                        {selectedWeapon?.equipped && (
                                            <span className="shrink-0 text-2xs uppercase tracking-[0.14em] text-galatime-accent">
                                                {t('combat.inventory.equippedTag')}
                                            </span>
                                        )}
                                    </div>

                                    {description && (
                                        <p className="text-xs leading-6 text-white/90">
                                            {description}
                                        </p>
                                    )}

                                    {selectedEntry.kind === 'item'
                                        && selectedEntry.item.target === 'dead_ally'
                                        && selectedEntry.item.targetIds.length === 0 && (
                                            <p className="text-2xs leading-5 tracking-[0.06em] text-galatime-inkMuted">
                                                {t('combat.inventory.reviveEmpty')}
                                            </p>
                                        )}

                                    {selectedWeapon && (
                                        <div className="flex items-center gap-3">
                                            <span className="shrink-0 text-2xs uppercase tracking-[0.14em] text-galatime-inkFaint">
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

                                    <div className="border-t-game border-galatime-line" />

                                    <div className="flex flex-col gap-1.5">
                                        {detailRows.map((row, index) => (
                                            <div
                                                key={`${row.label}-${index}`}
                                                className="flex items-baseline gap-2 text-2xs uppercase tracking-[0.14em]"
                                            >
                                                <span className="shrink-0 text-galatime-inkFaint">{row.label}</span>
                                                <span className="-translate-y-[3px] flex-1 border-b-game border-solid border-galatime-lineSoft" />
                                                <span className={`shrink-0 text-xs tracking-[0.08em] ${TONE_CLASS[row.tone]}`}>
                                                    {row.value}
                                                </span>
                                            </div>
                                        ))}
                                    </div>

                                    <div className="mt-auto grid grid-cols-2 gap-3 pt-2">
                                        <CommonButton
                                            variant="ghost"
                                            size="lg"
                                            disabled={primaryDisabled}
                                            selected={primaryIsUnequip}
                                            pressed={useItemHeld}
                                            hotkeyControl="useItem"
                                            onPress={handlePrimary}
                                            icon={selectedEntry.kind === 'item'
                                                ? <InventoryIcon className="h-4 w-4" />
                                                : <WeaponIcon className="h-4 w-4" />}
                                            className="h-9 min-w-0"
                                        >
                                            {primaryLabel}
                                        </CommonButton>
                                        {/* Drop carries no keycap: it is a destructive
                                            extra, not part of the turn's main verb. Its
                                            copy is pinned left to line up with the primary
                                            action (whose keycap occupies the right edge). */}
                                        <CommonButton
                                            variant="ghost"
                                            size="lg"
                                            icon={<TrashIcon className="h-4 w-4" />}
                                            onPress={handleDrop}
                                            className="h-9 min-w-0 justify-start hover:border-galatime-errorHover hover:bg-galatime-error/15 hover:text-galatime-errorHover focus-visible:border-galatime-errorHover focus-visible:bg-galatime-error/15 focus-visible:text-galatime-errorHover active:border-galatime-error active:bg-galatime-error active:text-white"
                                        >
                                            {t('combat.inventory.drop')}
                                        </CommonButton>
                                    </div>
                                </>
                            ) : null}
                        </aside>
                    </div>
                    )}
                </div>
            </motion.div>

            {/* The destructive prompt is portalled out of the card so the bag's
                transformed/overflow-hidden shell can never clip it. */}
            {createPortal(
                <div onClick={(event) => event.stopPropagation()}>
                    <CommonPopup
                        open={dropTarget !== null}
                        variant="danger"
                        size="sm"
                        glow={false}
                        zClassName="z-[60]"
                        className="font-custom"
                        icon={<TrashIcon className="h-5 w-5" />}
                        title={dropTarget
                            ? t('combat.inventory.dropTitle', { name: entryName(dropTarget) })
                            : undefined}
                        message={dropTarget?.kind === 'weapon'
                            ? t('combat.inventory.dropWeaponMessage')
                            : t('combat.inventory.dropItemMessage')}
                        titleClassName="text-lg tracking-[0.12em]"
                        messageClassName="text-xs leading-relaxed tracking-[0.06em]"
                        confirmAction={{
                            label: t('combat.inventory.drop'),
                            variant: 'danger',
                            onPress: confirmDrop,
                        }}
                        cancelAction={{ label: t('combat.inventory.cancel') }}
                        onDismiss={() => setDropTarget(null)}
                    />
                </div>,
                document.body,
            )}
        </motion.div>
    );
}

export default CombatInventoryPopup;
