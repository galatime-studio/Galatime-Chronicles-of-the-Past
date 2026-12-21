import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import CommonButton from '@/components/common/CommonButton';
import CommonImage from '@/components/common/CommonImage';
import CommonPopup from '@/components/common/CommonPopup';
import { DESTRUCTIVE_GHOST_HOVER_CLASS } from '@/components/common/commonButtonStyles';
import { TrashIcon, UNKNOWN_ELEMENT_ICON } from '@/assets/GalatimeIcon';
import { playSfx } from '@/controllers/audioController';
import { getItemDefinition } from '@/services/inventory/itemService';
import type { ItemDefinition } from '@/types/InventoryType';
import type { SurvivalRun } from '@/types/SurvivalType';
import {
    RARITY_BORDER,
    RARITY_CLASS,
    RARITY_SURFACE,
    itemEffectSummary,
} from './survivalPresentation';

interface SurvivalBagProps {
    run: SurvivalRun;
    onDropItem: (itemId: string) => void;
}

interface BagEntry {
    item: ItemDefinition;
    quantity: number;
}

/**
 * The Bag: inventory tile grid + detail pane, mirroring the in-combat bag.
 *
 * Supplies are used in combat, so the marketplace bag only inspects them and
 * allows discarding a whole stack (with confirmation).
 */
export function SurvivalBag({ run, onDropItem }: SurvivalBagProps) {
    const { t } = useTranslation(['survival', 'common']);
    const [selectedId, setSelectedId] = useState('');
    const [dropTarget, setDropTarget] = useState<BagEntry | null>(null);

    const entries = useMemo<BagEntry[]>(() => Object.entries(run.inventory).flatMap(([itemId, quantity]) => {
        if (quantity <= 0) return [];
        const item = getItemDefinition(itemId);
        if (!item) return [];
        return [{ item, quantity }];
    }).sort((a, b) => a.item.name.localeCompare(b.item.name)), [run.inventory]);

    const selected = entries.find((entry) => entry.item.id === selectedId) ?? entries[0] ?? null;
    const summary = selected ? itemEffectSummary(selected.item) : '';

    if (entries.length === 0) {
        return (
            <div className="flex h-full min-h-0 items-center justify-center border-game border-galatime-line bg-galatime-dark/70 p-6">
                <p className="text-xs uppercase tracking-[0.2em] text-galatime-inkFaint">
                    {t('survival.inventory.empty')}
                </p>
            </div>
        );
    }

    return (
        <div className="grid h-full min-h-0 gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
            <section className="flex min-h-0 flex-col overflow-hidden border-game border-galatime-line bg-galatime-dark/70">
                <h2 className="shrink-0 border-b-game border-galatime-line px-4 py-2.5 text-xs uppercase tracking-[0.3em] text-galatime-inkFaint">
                    {t('survival.inventory.title')}
                </h2>
                <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4">
                    <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4">
                        {entries.map((entry) => {
                            const active = selected?.item.id === entry.item.id;
                            return (
                                <CommonButton
                                    key={entry.item.id}
                                    variant="ghost"
                                    selected={active}
                                    aria-pressed={active}
                                    onMouseEnter={() => playSfx('hover')}
                                    onPress={() => {
                                        playSfx('click');
                                        setSelectedId(entry.item.id);
                                    }}
                                    className={`relative flex aspect-square flex-col items-stretch justify-between p-2 text-left tracking-normal ${active ? '' : RARITY_BORDER[entry.item.rarity]}`}
                                >
                                    <span className={`text-2xs uppercase tracking-[0.14em] ${active ? 'text-galatime-dark/70' : RARITY_CLASS[entry.item.rarity]}`}>
                                        {t(`survival.rarity.${entry.item.rarity}`)}
                                    </span>
                                    <span className="flex flex-1 items-center justify-center">
                                        <CommonImage
                                            src={`/images/items/${entry.item.id}.png`}
                                            alt=""
                                            fallbackSrc={UNKNOWN_ELEMENT_ICON}
                                            className="h-9 w-9"
                                        />
                                    </span>
                                    <span className="flex items-end justify-between gap-1">
                                        <span className={`min-w-0 truncate text-2xs normal-case leading-none ${active ? 'text-galatime-dark' : 'text-white'}`}>
                                            {entry.item.name}
                                        </span>
                                        <span className={`shrink-0 text-2xs leading-none ${active ? 'text-galatime-dark/80' : 'text-galatime-inkMuted'}`}>
                                            {t('survival.inventory.quantity', { quantity: entry.quantity })}
                                        </span>
                                    </span>
                                </CommonButton>
                            );
                        })}
                    </div>
                </div>
            </section>

            <section className="flex min-h-0 flex-col overflow-hidden border-game border-galatime-line bg-galatime-dark/70">
                {selected && (
                    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4">
                        <div className="flex items-start justify-between gap-3">
                            <h2 className="text-2xl leading-none tracking-[0.06em] text-white">
                                {selected.item.name}
                            </h2>
                            <span className="shrink-0 text-sm text-galatime-warning">
                                {t('survival.inventory.quantity', { quantity: selected.quantity })}
                            </span>
                        </div>
                        <span className={`mt-2 inline-flex w-fit border-game px-1.5 py-0.5 text-2xs uppercase tracking-[0.16em] ${RARITY_BORDER[selected.item.rarity]} ${RARITY_SURFACE[selected.item.rarity]} ${RARITY_CLASS[selected.item.rarity]}`}>
                            {t(`survival.rarity.${selected.item.rarity}`)}
                        </span>

                        <div className="relative mt-3 flex h-48 shrink-0 items-center justify-center overflow-hidden border-game border-galatime-line bg-black/20 sm:h-56">
                            <div
                                className="pointer-events-none absolute inset-0"
                                style={{
                                    background: 'radial-gradient(circle at 50% 52%, rgba(245, 194, 74, 0.18), transparent 62%)',
                                }}
                            />
                            <CommonImage
                                src={`/images/items/${selected.item.id}.png`}
                                alt=""
                                fallbackSrc={UNKNOWN_ELEMENT_ICON}
                                className="relative h-36 w-36 sm:h-44 sm:w-44"
                            />
                        </div>

                        <p className="mt-4 text-xs leading-6 text-white/90">
                            {selected.item.description}
                        </p>

                        <div className="mt-4 flex flex-col gap-2">
                            {summary && (
                                <div className="flex items-baseline gap-2 text-2xs uppercase tracking-[0.14em]">
                                    <span className="text-galatime-inkFaint">
                                        {t('survival.inventory.effect')}
                                    </span>
                                    <span className="flex-1 -translate-y-[3px] border-b-game border-galatime-lineSoft" />
                                    <span className="text-xs normal-case text-galatime-stats-health">
                                        {summary}
                                    </span>
                                </div>
                            )}
                            <div className="flex items-baseline gap-2 text-2xs uppercase tracking-[0.14em]">
                                <span className="text-galatime-inkFaint">
                                    {t('survival.inventory.details')}
                                </span>
                                <span className="flex-1 -translate-y-[3px] border-b-game border-galatime-lineSoft" />
                                <span className={`text-xs ${RARITY_CLASS[selected.item.rarity]}`}>
                                    {t(`survival.rarity.${selected.item.rarity}`)}
                                </span>
                            </div>
                        </div>

                        <div className="mt-auto pt-5">
                            <CommonButton
                                variant="ghost"
                                size="lg"
                                icon={<TrashIcon className="h-4 w-4" />}
                                iconPosition="left"
                                className={`w-full justify-start ${DESTRUCTIVE_GHOST_HOVER_CLASS}`}
                                onPress={() => setDropTarget(selected)}
                            >
                                {t('survival.inventory.drop')}
                            </CommonButton>
                        </div>
                    </div>
                )}
            </section>

            <CommonPopup
                open={dropTarget !== null}
                variant="danger"
                size="sm"
                icon={<TrashIcon className="h-4 w-4" />}
                title={t('survival.inventory.dropTitle')}
                message={dropTarget
                    ? t('survival.inventory.dropMessage', { name: dropTarget.item.name })
                    : undefined}
                confirmAction={{
                    label: t('survival.inventory.dropConfirm'),
                    variant: 'danger',
                    onPress: () => {
                        if (!dropTarget) return;
                        onDropItem(dropTarget.item.id);
                        setDropTarget(null);
                    },
                }}
                cancelAction={{ label: t('common.cancel') }}
                onDismiss={() => setDropTarget(null)}
            />
        </div>
    );
}
