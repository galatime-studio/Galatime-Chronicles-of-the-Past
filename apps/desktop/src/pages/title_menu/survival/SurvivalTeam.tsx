import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import CommonButton from '@/components/common/CommonButton';
import CommonImage from '@/components/common/CommonImage';
import CommonPopup from '@/components/common/CommonPopup';
import { RemoveIcon, UnknownIcon } from '@/assets/GalatimeIcon';
import {
    SURVIVAL_RECRUIT_UPGRADE_RATE,
    SURVIVAL_TEAM_LINE_SIZE,
} from '@/constants/SurvivalConstants';
import type { CharacterData, MobData } from '@/types/EntityDataType';
import type { SurvivalLine, SurvivalRun } from '@/types/SurvivalType';
import {
    isSurvivalArthur,
    survivalLootValue,
    survivalRecruitBonusPercent,
    survivalRecruitNextUpgradeCost,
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
    /** Gold coins the recruit's own loot table carries. */
    sellPrice: number;
    /** Bought coin upgrades and the next one's price. */
    upgrades: number;
    upgradeCost: number;
    upgradePercent: number;
}

interface SellTarget {
    uid: string;
    name: string;
    price: number;
}

const LINES: readonly SurvivalLine[] = ['front', 'rear'];

/**
 * The team board and the owned roster.
 *
 * The board always has three places per lane, so an empty lane reads as space
 * to fill rather than a missing section. Arthur can be moved between lanes but
 * never removed or sold; every other recruit can be repositioned or sold for
 * the gold coins its own `loot:` table carries.
 */
export function SurvivalTeam({
    run,
    characters,
    mobs,
    onSetSlot,
    onSell,
    onUpgrade,
}: SurvivalTeamProps) {
    const { t } = useTranslation(['survival', 'common']);
    const [sellTarget, setSellTarget] = useState<SellTarget | null>(null);

    const roster = useMemo<RosterView[]>(() => run.roster.flatMap((entry) => {
        const display = survivalEntityDisplay(entry.entityType, entry.entityId, characters, mobs);
        if (!display) return [];

        const copyIndex = entry.uid.indexOf('#');
        const slot = run.team.find((candidate) => candidate.uid === entry.uid);
        const entity = entry.entityType === 'character'
            ? characters.find((candidate) => candidate.id === entry.entityId)
            : mobs.find((candidate) => candidate.id === entry.entityId);

        const upgrades = Math.max(0, Math.round(entry.upgrades ?? 0));
        return [{
            uid: entry.uid,
            display,
            arthur: isSurvivalArthur(entry.entityType, entry.entityId),
            line: slot?.line ?? null,
            copy: copyIndex >= 0 ? entry.uid.slice(copyIndex) : '',
            sellPrice: survivalLootValue(entity),
            upgrades,
            upgradeCost: survivalRecruitNextUpgradeCost(entry),
            upgradePercent: survivalRecruitBonusPercent(upgrades),
        }];
    }), [run.roster, run.team, characters, mobs]);

    const byUid = useMemo(
        () => new Map(roster.map((view) => [view.uid, view])),
        [roster],
    );

    const laneCount = (line: SurvivalLine) => (
        run.team.filter((slot) => slot.line === line).length
    );

    const move = (view: RosterView, line: SurvivalLine) => {
        if (view.line === line || laneCount(line) >= SURVIVAL_TEAM_LINE_SIZE) return;
        onSetSlot(view.uid, line);
    };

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
                    <p className="mb-2 text-xs uppercase tracking-[0.24em] text-galatime-inkFaint">
                        {t('survival.team.formation')}
                    </p>
                    <div className="grid gap-3 sm:grid-cols-2">
                        {LINES.map((line) => {
                            const slots = run.team.filter((slot) => slot.line === line);

                            return (
                                <div
                                    key={line}
                                    className="border-game border-galatime-line bg-galatime-background/60 p-2.5"
                                >
                                    <p className="mb-2 text-xs uppercase tracking-[0.18em] text-galatime-primaryHover">
                                        {t(`survival.team.lines.${line}`)}
                                    </p>
                                    <ul className="grid gap-2">
                                        {Array.from({ length: SURVIVAL_TEAM_LINE_SIZE }, (_, index) => {
                                            const slot = slots[index];
                                            const view = slot ? byUid.get(slot.uid) : null;

                                            if (!slot || !view) {
                                                return (
                                                    <li
                                                        key={`${line}-${index}`}
                                                        className="flex h-16 items-center justify-center border-game border-dashed border-galatime-line text-xs uppercase tracking-[0.16em] text-galatime-line"
                                                    >
                                                        {t('survival.team.emptySlot')}
                                                    </li>
                                                );
                                            }

                                            return (
                                                <li
                                                    key={slot.uid}
                                                    className={`flex h-16 items-center gap-2 border-game ${RARITY_BORDER[view.display.rarity]} bg-galatime-darkHover/60 p-1.5`}
                                                >
                                                    <div className="flex size-12 shrink-0 items-center justify-center border-game border-galatime-line bg-galatime-background">
                                                        {view.display.imageUrl ? (
                                                            <CommonImage
                                                                src={view.display.imageUrl}
                                                                alt=""
                                                                className="h-full w-full"
                                                            />
                                                        ) : (
                                                            <UnknownIcon className="h-6 w-6 text-galatime-line" />
                                                        )}
                                                    </div>
                                                    <div className="min-w-0 flex-1">
                                                        <p className="truncate text-xs uppercase tracking-[0.08em] text-white">
                                                            {view.display.name}{view.copy}
                                                        </p>
                                                        <p className={`text-xs uppercase tracking-[0.16em] ${RARITY_CLASS[view.display.rarity]}`}>
                                                            {t(`survival.rarity.${view.display.rarity}`)}
                                                        </p>
                                                    </div>
                                                    {!view.arthur && (
                                                        <CommonButton
                                                            variant="ghost"
                                                            size="sm"
                                                            className="shrink-0 px-2"
                                                            onPress={() => onSetSlot(view.uid, null)}
                                                        >
                                                            {t('survival.team.remove')}
                                                        </CommonButton>
                                                    )}
                                                </li>
                                            );
                                        })}
                                    </ul>
                                </div>
                            );
                        })}
                    </div>
                </section>

                <section>
                    <p className="mb-2 text-xs uppercase tracking-[0.24em] text-galatime-inkFaint">
                        {t('survival.team.roster')}
                    </p>

                    {roster.length <= 1 && (
                        <p className="mb-2 text-xs leading-relaxed text-galatime-inkFaint">
                            {t('survival.team.noRecruits')}
                        </p>
                    )}

                    {roster.length > 0 && (
                        <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                            {roster.map((view) => (
                                <li
                                    key={view.uid}
                                    className={`flex flex-col border-game ${RARITY_BORDER[view.display.rarity]} bg-galatime-darkHover/60 p-2.5`}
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
                                                {view.display.name}{view.copy}
                                            </p>
                                            <p className={`text-xs uppercase tracking-[0.16em] ${RARITY_CLASS[view.display.rarity]}`}>
                                                {t(`survival.rarity.${view.display.rarity}`)}
                                            </p>
                                            <p className="mt-0.5 text-xs uppercase tracking-[0.14em] text-galatime-inkFaint">
                                                {t(`survival.team.type.${view.display.entityType}`)}
                                                {view.line ? ` Â· ${t(`survival.team.lines.${view.line}`)}` : ''}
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
                                        {LINES.map((line) => (
                                            <CommonButton
                                                key={line}
                                                variant="ghost"
                                                size="sm"
                                                className="px-2"
                                                disabled={view.line === line || laneCount(line) >= SURVIVAL_TEAM_LINE_SIZE}
                                                title={view.line !== line && laneCount(line) >= SURVIVAL_TEAM_LINE_SIZE
                                                    ? t('survival.team.laneFull')
                                                    : undefined}
                                                onPress={() => move(view, line)}
                                            >
                                                {t(`survival.team.lines.${line}`)}
                                            </CommonButton>
                                        ))}

                                        {view.line && !view.arthur && (
                                            <CommonButton
                                                variant="ghost"
                                                size="sm"
                                                className="px-2"
                                                onPress={() => onSetSlot(view.uid, null)}
                                            >
                                                {t('survival.team.remove')}
                                            </CommonButton>
                                        )}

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
                                                    disabled={run.coins < view.upgradeCost}
                                                    title={run.coins < view.upgradeCost
                                                        ? t('survival.team.needCoins')
                                                        : t('survival.team.upgradeAria', {
                                                            cost: view.upgradeCost,
                                                            name: `${view.display.name}${view.copy}`,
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
                                                    onPress={() => setSellTarget({
                                                        uid: view.uid,
                                                        name: `${view.display.name}${view.copy}`,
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
                            ))}
                        </ul>
                    )}
                </section>
            </div>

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
