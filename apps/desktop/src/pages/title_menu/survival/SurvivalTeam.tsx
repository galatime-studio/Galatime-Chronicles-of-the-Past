import {
    useEffect,
    useMemo,
    useRef,
    useState,
    type PointerEvent as ReactPointerEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import CommonButton from '@/components/common/CommonButton';
import CommonImage from '@/components/common/CommonImage';
import CommonPopup from '@/components/common/CommonPopup';
import CommonTooltip from '@/components/common/CommonTooltip';
import StatBar from '@/components/common/StatBar';
import { ElementIcon, RemoveIcon, UnknownIcon } from '@/assets/GalatimeIcon';
import { PLAYER_STAT_ORDER } from '@/constants/ProgressionConstants';
import {
    SURVIVAL_RECRUIT_UPGRADE_RATE,
    SURVIVAL_STAT_DISPLAY_MAX,
    SURVIVAL_TEAM_LINE_SIZE,
} from '@/constants/SurvivalConstants';
import { progressionStatOverlay } from '@/services/progressionService';
import { getAllElementsData } from '@/types/ElementDataType';
import type { BaseStats, CharacterData, MobData } from '@/types/EntityDataType';
import type { PlayerProgression, PlayerStatKey } from '@/types/ProgressionType';
import type { SurvivalLine, SurvivalRun } from '@/types/SurvivalType';
import {
    isSurvivalArthur,
    survivalEntitySellValue,
    survivalRecruitBonusPercent,
    survivalRecruitNextUpgradeCost,
    survivalRecruitStatOverlay,
} from './survivalModel';
import {
    RARITY_BORDER,
    RARITY_CLASS,
    survivalEntityDisplay,
    type SurvivalEntityDisplay,
} from './survivalPresentation';

interface SurvivalTeamProps {
    run: SurvivalRun;
    characters: readonly CharacterData[];
    mobs: readonly MobData[];
    progression: PlayerProgression;
    baseStats: BaseStats | null;
    onSetSlot: (uid: string, line: SurvivalLine | null) => void;
    onSell: (uid: string, price: number) => void;
    onUpgrade: (uid: string) => void;
}

interface RosterView {
    uid: string;
    display: SurvivalEntityDisplay;
    arthur: boolean;
    line: SurvivalLine | null;
    copy: string;
    /** Coins the recruit sells for, derived from market prices plus its upgrades. */
    sellPrice: number;
    /** Bought coin upgrades and the next one's price. */
    upgrades: number;
    upgradeCost: number;
    upgradePercent: number;
    /** Effective stats after recruit coin upgrades or Arthur's progression overlay. */
    stats: Partial<Record<PlayerStatKey, number>>;
    /** Element ids authored on the entity. */
    elements: readonly string[];
}

interface SellTarget {
    uid: string;
    name: string;
    price: number;
}

type DropTarget = SurvivalLine | 'roster';

interface PointerDrag {
    uid: string;
    pointerId: number;
    startX: number;
    startY: number;
    active: boolean;
    target: DropTarget | null;
    x: number;
    y: number;
    line: SurvivalLine | null;
    arthur: boolean;
    laneCounts: Record<SurvivalLine, number>;
}

interface DragPreview {
    uid: string;
    target: DropTarget | null;
    x: number;
    y: number;
}

const LINES: readonly SurvivalLine[] = ['front', 'rear'];

function RosterTooltipContent({
    view,
    elementNames,
}: {
    view: RosterView;
    elementNames: Readonly<Record<string, string>>;
}) {
    const { t } = useTranslation(['survival']);
    const name = `${view.display.name}${view.copy}`;

    return (
        <div className="w-64 p-3">
            <p className="text-xs uppercase tracking-[0.08em] text-white">{name}</p>
            <p className={`text-xs uppercase tracking-[0.16em] ${RARITY_CLASS[view.display.rarity]}`}>
                {t(`survival.rarity.${view.display.rarity}`)}
            </p>
            <p className="mt-0.5 text-xs uppercase tracking-[0.14em] text-galatime-inkFaint">
                {t(`survival.team.type.${view.display.entityType}`)}
            </p>
            {view.upgrades > 0 && (
                <p className="mt-1 text-xs uppercase tracking-[0.12em] text-galatime-accent">
                    {t('survival.team.upgradeBonus', { percent: view.upgradePercent })}
                </p>
            )}

            <p className="mt-2 border-t-game border-galatime-line pt-2 text-xs uppercase tracking-[0.18em] text-galatime-inkFaint">
                {t('survival.team.tooltip.stats')}
            </p>
            <div className="mt-1 flex flex-col gap-1.5">
                {PLAYER_STAT_ORDER.map((stat) => (
                    <StatBar
                        key={stat}
                        label={t(`survival.characterPage.stats.${stat}`)}
                        value={view.stats[stat] ?? 0}
                        max={SURVIVAL_STAT_DISPLAY_MAX[stat]}
                        showValue={false}
                        compact
                    />
                ))}
            </div>

            <p className="mt-2 border-t-game border-galatime-line pt-2 text-xs uppercase tracking-[0.18em] text-galatime-inkFaint">
                {t('survival.team.tooltip.elements')}
            </p>
            <div className="mt-1 flex flex-wrap gap-1.5">
                {view.elements.length === 0 ? (
                    <span className="text-xs text-galatime-inkFaint">
                        {t('survival.team.tooltip.noElements')}
                    </span>
                ) : view.elements.map((element) => (
                    <span
                        key={element}
                        className="flex items-center gap-1 border-game border-galatime-line bg-galatime-background px-1.5 py-0.5 text-xs text-white"
                    >
                        <ElementIcon id={element} className="h-3.5 w-3.5" />
                        {elementNames[element] ?? element}
                    </span>
                ))}
            </div>
        </div>
    );
}

interface TeamCardProps {
    view: RosterView;
    elementNames: Readonly<Record<string, string>>;
    coins: number;
    dragging: boolean;
    onPointerDown: (event: ReactPointerEvent<HTMLElement>, view: RosterView) => void;
    onUpgrade: (uid: string) => void;
    onSellStart: (target: SellTarget) => void;
}

/**
 * One recruit card, shared by the lane slots and the recruit pool.
 *
 * The same roster entry is never printed twice: placed entries live on the
 * formation board and unplaced entries stay in the pool. Hovering or focusing
 * the card opens the shared tooltip with stat sliders, upgrade bonus and
 * elements. Dragging the card body (not its buttons) repositions it via
 * pointer events, so it works on every desktop and touch pointer.
 */
function TeamCard({
    view,
    elementNames,
    coins,
    dragging,
    onPointerDown,
    onUpgrade,
    onSellStart,
}: TeamCardProps) {
    const { t } = useTranslation(['survival']);
    const name = `${view.display.name}${view.copy}`;

    const card = (
        <li
            tabIndex={0}
            onPointerDown={(event) => onPointerDown(event, view)}
            className={`flex touch-none cursor-grab select-none flex-col border-game ${RARITY_BORDER[view.display.rarity]} bg-galatime-darkHover/60 p-2.5 transition-opacity active:cursor-grabbing ${dragging ? 'opacity-40' : ''}`}
        >
            <div className="flex gap-2.5">
                <div className="flex size-14 shrink-0 items-center justify-center border-game border-galatime-line bg-galatime-background">
                    {view.display.imageUrl ? (
                        <CommonImage
                            src={view.display.imageUrl}
                            alt=""
                            className="h-full w-full"
                        />
                    ) : (
                        <UnknownIcon className="h-7 w-7 text-galatime-line" />
                    )}
                </div>
                <div className="min-w-0 flex-1">
                    <p className="truncate text-xs uppercase tracking-[0.08em] text-white">
                        {name}
                    </p>
                    <p className={`text-xs uppercase tracking-[0.16em] ${RARITY_CLASS[view.display.rarity]}`}>
                        {t(`survival.rarity.${view.display.rarity}`)}
                    </p>
                    <p className="mt-0.5 text-xs uppercase tracking-[0.14em] text-galatime-inkFaint">
                        {t(`survival.team.type.${view.display.entityType}`)}
                    </p>
                    {view.upgrades > 0 && (
                        <p className="mt-0.5 text-xs uppercase tracking-[0.12em] text-galatime-accent">
                            {t('survival.team.upgradeBonus', {
                                percent: view.upgradePercent,
                            })}
                        </p>
                    )}
                </div>
            </div>

            <div className="mt-2 flex flex-wrap gap-1.5">
                {view.arthur ? (
                    <span className="ml-auto self-center text-xs uppercase tracking-[0.14em] text-galatime-primaryHover/70">
                        {t('survival.team.starter')}
                    </span>
                ) : (
                    <>
                        <CommonButton
                            variant="outline"
                            size="sm"
                            className="ml-auto px-2"
                            disabled={coins < view.upgradeCost}
                            title={coins < view.upgradeCost
                                ? t('survival.team.needCoins')
                                : t('survival.team.upgradeAria', {
                                    cost: view.upgradeCost,
                                    name,
                                    percent: Math.round(SURVIVAL_RECRUIT_UPGRADE_RATE * 100),
                                })}
                            onPress={() => onUpgrade(view.uid)}
                        >
                            {t('survival.team.upgrade', {
                                cost: view.upgradeCost,
                            })}
                        </CommonButton>
                        <CommonButton
                            variant="danger"
                            size="sm"
                            className="px-2"
                            onPress={() => onSellStart({
                                uid: view.uid,
                                name,
                                price: view.sellPrice,
                            })}
                        >
                            {t('survival.team.sell', {
                                price: view.sellPrice,
                            })}
                        </CommonButton>
                    </>
                )}
            </div>
        </li>
    );

    return (
        <CommonTooltip
            content={<RosterTooltipContent view={view} elementNames={elementNames} />}
            variant="panel"
            placement="right-start"
            tooltipClassName="pointer-events-none"
        >
            {card}
        </CommonTooltip>
    );
}

/**
 * The team board and the unplaced recruits.
 *
 * Each lane holds up to ten cards and has no empty-slot placeholders. Placed
 * entries appear only in their lane slot; unplaced entries wait in the recruit
 * pool, so every owned card exists once. Cards are dragged with pointer events
 * between lanes or back to the pool (never for Arthur, who is locked to the
 * team). A full lane refuses the drop, and hovering a card reveals its stat
 * sliders, upgrade bonus and elements. Every other recruit can be upgraded or
 * sold for coins priced by `market.yaml`'s `sell_prices` from its authored
 * `importance:` (or rarity when absent), rising with each bought upgrade.
 */
export function SurvivalTeam({
    run,
    characters,
    mobs,
    progression,
    baseStats,
    onSetSlot,
    onSell,
    onUpgrade,
}: SurvivalTeamProps) {
    const { t } = useTranslation(['survival', 'common']);
    const [sellTarget, setSellTarget] = useState<SellTarget | null>(null);
    const [dragPreview, setDragPreview] = useState<DragPreview | null>(null);
    const [elementNames, setElementNames] = useState<Record<string, string>>({});
    const dragRef = useRef<PointerDrag | null>(null);
    const cleanupDragRef = useRef<(() => void) | null>(null);

    useEffect(() => {
        let cancelled = false;
        void getAllElementsData().then((elements) => {
            if (cancelled) return;
            setElementNames(Object.fromEntries(elements.map((element) => [element.id, element.name])));
        });
        return () => {
            cancelled = true;
        };
    }, []);

    useEffect(() => () => {
        cleanupDragRef.current?.();
    }, []);

    const roster = useMemo<RosterView[]>(() => run.roster.flatMap((entry) => {
        const display = survivalEntityDisplay(entry.entityType, entry.entityId, characters, mobs);
        if (!display) return [];

        const copyIndex = entry.uid.indexOf('#');
        const slot = run.team.find((candidate) => candidate.uid === entry.uid);
        const arthur = isSurvivalArthur(entry.entityType, entry.entityId);
        const entity = entry.entityType === 'character'
            ? characters.find((candidate) => candidate.id === entry.entityId)
            : mobs.find((candidate) => candidate.id === entry.entityId);
        const upgrades = Math.max(0, Math.round(entry.upgrades ?? 0));

        let stats: Partial<Record<PlayerStatKey, number>> = {};
        if (arthur && baseStats) {
            stats = progressionStatOverlay(baseStats, progression.statBonuses, 1);
        } else if (entity) {
            stats = survivalRecruitStatOverlay(entity.base_stats, upgrades);
        }

        return [{
            uid: entry.uid,
            display,
            arthur,
            line: slot?.line ?? null,
            copy: copyIndex >= 0 ? entry.uid.slice(copyIndex) : '',
            sellPrice: survivalEntitySellValue(entity, entry.entityType, upgrades),
            upgrades,
            upgradeCost: survivalRecruitNextUpgradeCost(entry),
            upgradePercent: survivalRecruitBonusPercent(upgrades),
            stats,
            elements: entity?.elements ?? [],
        }];
    }), [run.roster, run.team, characters, mobs, progression, baseStats]);

    const byUid = useMemo(
        () => new Map(roster.map((view) => [view.uid, view])),
        [roster],
    );
    const unplaced = useMemo(
        () => roster.filter((view) => view.line === null),
        [roster],
    );

    const laneCount = (line: SurvivalLine) => (
        run.team.filter((slot) => slot.line === line).length
    );

    const resolveDropTarget = (clientX: number, clientY: number, drag: PointerDrag): DropTarget | null => {
        const element = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
        const holder = element?.closest<HTMLElement>('[data-team-drop]');
        const raw = holder?.dataset.teamDrop;
        if (raw === 'front' || raw === 'rear') {
            if (drag.line === raw) return null;
            return drag.laneCounts[raw] < SURVIVAL_TEAM_LINE_SIZE ? raw : null;
        }
        if (raw === 'roster') {
            if (drag.line === null || drag.arthur) return null;
            return 'roster';
        }
        return null;
    };

    const startDrag = (event: ReactPointerEvent<HTMLElement>, view: RosterView) => {
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        const target = event.target as HTMLElement | null;
        if (target?.closest('button, a, input, select, textarea, [role="button"]')) return;

        cleanupDragRef.current?.();

        const drag: PointerDrag = {
            uid: view.uid,
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            active: false,
            target: null,
            x: event.clientX,
            y: event.clientY,
            line: view.line,
            arthur: view.arthur,
            laneCounts: {
                front: laneCount('front'),
                rear: laneCount('rear'),
            },
        };
        dragRef.current = drag;

        const cleanup = () => {
            window.removeEventListener('pointermove', handleMove);
            window.removeEventListener('pointerup', finish);
            window.removeEventListener('pointercancel', finish);
            if (dragRef.current === drag) dragRef.current = null;
            cleanupDragRef.current = null;
            setDragPreview(null);
        };

        const handleMove = (moveEvent: PointerEvent) => {
            if (dragRef.current !== drag || moveEvent.pointerId !== drag.pointerId) return;
            const distance = Math.hypot(
                moveEvent.clientX - drag.startX,
                moveEvent.clientY - drag.startY,
            );
            if (!drag.active) {
                if (distance < 6) return;
                drag.active = true;
            }
            moveEvent.preventDefault();
            const nextTarget = resolveDropTarget(moveEvent.clientX, moveEvent.clientY, drag);
            drag.target = nextTarget;
            drag.x = moveEvent.clientX;
            drag.y = moveEvent.clientY;
            setDragPreview({
                uid: drag.uid,
                target: nextTarget,
                x: drag.x,
                y: drag.y,
            });
        };

        const finish = (finishEvent: PointerEvent) => {
            if (dragRef.current !== drag || finishEvent.pointerId !== drag.pointerId) return;
            cleanup();
            if (!drag.active) return;

            if (drag.target === 'front' || drag.target === 'rear') {
                if (drag.line !== drag.target
                    && drag.laneCounts[drag.target] < SURVIVAL_TEAM_LINE_SIZE) {
                    onSetSlot(drag.uid, drag.target);
                }
            } else if (drag.target === 'roster' && drag.line !== null && !drag.arthur) {
                onSetSlot(drag.uid, null);
            }
        };

        window.addEventListener('pointermove', handleMove, { passive: false });
        window.addEventListener('pointerup', finish);
        window.addEventListener('pointercancel', finish);
        cleanupDragRef.current = cleanup;
    };

    const renderCard = (view: RosterView) => (
        <TeamCard
            key={view.uid}
            view={view}
            elementNames={elementNames}
            coins={run.coins}
            dragging={dragPreview?.uid === view.uid}
            onPointerDown={startDrag}
            onUpgrade={onUpgrade}
            onSellStart={setSellTarget}
        />
    );

    const draggedView = dragPreview ? byUid.get(dragPreview.uid) ?? null : null;

    return (
        <div className="flex flex-col border-game border-galatime-line bg-galatime-dark/50 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
            <div className="flex shrink-0 items-center justify-between border-b-game border-galatime-line px-3 py-2">
                <h2 className="text-xs uppercase tracking-[0.3em] text-galatime-inkFaint">
                    {t('survival.team.title')}
                </h2>
                <p className="text-xs uppercase tracking-[0.12em] text-galatime-inkFaint">
                    {t('survival.team.rosterCount', { count: roster.length })}
                </p>
            </div>

            <div className="flex flex-col gap-4 p-3 sm:p-4">
                <section>
                    <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                        <p className="text-xs uppercase tracking-[0.24em] text-galatime-inkFaint">
                            {t('survival.team.formation')}
                        </p>
                        <p className="text-xs text-galatime-inkFaint">
                            {t('survival.team.dragHint')}
                        </p>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                        {LINES.map((line) => {
                            const slots = run.team
                                .filter((slot) => slot.line === line)
                                .flatMap((slot) => {
                                    const view = byUid.get(slot.uid);
                                    return view ? [view] : [];
                                });
                            const activeDrop = dragPreview?.target === line;

                            return (
                                <div
                                    key={line}
                                    data-team-drop={line}
                                    className={`border-game p-2.5 transition-colors ${activeDrop
                                        ? 'border-galatime-primary bg-galatime-primary/10'
                                        : 'border-galatime-line bg-galatime-background/60'}`}
                                >
                                    <p className="mb-2 text-xs uppercase tracking-[0.18em] text-galatime-primaryHover">
                                        {t(`survival.team.lines.${line}`)}
                                    </p>
                                    <ul className={`grid gap-2 ${slots.length === 0
                                        ? 'min-h-16 border-game border-dashed border-galatime-line/40'
                                        : ''}`}
                                    >
                                        {slots.map(renderCard)}
                                    </ul>
                                </div>
                            );
                        })}
                    </div>
                </section>

                <section
                    data-team-drop="roster"
                    className={`border-game p-2 transition-colors ${dragPreview?.target === 'roster'
                        ? 'border-galatime-primary bg-galatime-primary/10'
                        : 'border-transparent'}`}
                >
                    <p className="mb-2 text-xs uppercase tracking-[0.24em] text-galatime-inkFaint">
                        {t('survival.team.roster')}
                    </p>

                    {unplaced.length === 0 && (
                        <p className="mb-2 text-xs leading-relaxed text-galatime-inkFaint">
                            {roster.length <= 1
                                ? t('survival.team.noRecruits')
                                : t('survival.team.allPlaced')}
                        </p>
                    )}

                    {unplaced.length > 0 && (
                        <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                            {unplaced.map(renderCard)}
                        </ul>
                    )}
                </section>
            </div>

            {dragPreview && draggedView && createPortal(
                <div
                    className="pointer-events-none fixed z-9999"
                    style={{ left: dragPreview.x + 12, top: dragPreview.y + 12 }}
                >
                    <div
                        className={`flex items-center gap-2 border-game ${RARITY_BORDER[draggedView.display.rarity]} bg-galatime-dark px-2.5 py-1.5 shadow-[0_8px_26px_rgba(0,0,0,0.6)]`}
                    >
                        {draggedView.display.imageUrl && (
                            <CommonImage
                                src={draggedView.display.imageUrl}
                                alt=""
                                className="size-7"
                            />
                        )}
                        <span className="text-xs uppercase tracking-[0.08em] text-white">
                            {draggedView.display.name}{draggedView.copy}
                        </span>
                    </div>
                </div>,
                document.body,
            )}

            <CommonPopup
                open={sellTarget !== null}
                variant="danger"
                title={t('survival.team.sellTitle')}
                message={sellTarget
                    ? t('survival.team.sellMessage', {
                        name: sellTarget.name,
                        price: sellTarget.price,
                    })
                    : undefined}
                icon={<RemoveIcon className="h-4 w-4" />}
                confirmAction={{
                    label: t('survival.team.sellConfirm'),
                    variant: 'danger',
                    onPress: () => {
                        if (!sellTarget) return;
                        onSell(sellTarget.uid, sellTarget.price);
                        setSellTarget(null);
                    },
                }}
                cancelAction={{ label: t('common.cancel') }}
                onDismiss={() => setSellTarget(null)}
            />
        </div>
    );
}
