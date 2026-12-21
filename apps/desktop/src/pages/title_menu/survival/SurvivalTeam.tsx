import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import CommonButton from '@/components/common/CommonButton';
import CommonImage from '@/components/common/CommonImage';
import CommonPopup from '@/components/common/CommonPopup';
import StatBar from '@/components/common/StatBar';
import { ElementIcon, RemoveIcon, UnknownIcon } from '@/assets/GalatimeIcon';
import { PLAYER_STAT_ORDER } from '@/constants/ProgressionConstants';
import { SURVIVAL_STAT_DISPLAY_MAX, SURVIVAL_TEAM_LINE_SIZE } from '@/constants/SurvivalConstants';
import { progressionStatOverlay } from '@/services/progressionService';
import { getElementDataSync } from '@/types/ElementDataType';
import type { BaseStats, CharacterData, MobData } from '@/types/EntityDataType';
import type { PlayerProgression, PlayerStatKey } from '@/types/ProgressionType';
import type { SurvivalLine, SurvivalRun } from '@/types/SurvivalType';
import {
  isSurvivalArthur,
  survivalEntitySellValue,
  survivalRecruitBonusPercent,
  survivalRecruitNextUpgradeCost,
  survivalRecruitStatOverlay,
  type SurvivalTeamMemberHealth,
} from './survivalModel';
import {
  RARITY_BORDER,
  RARITY_CLASS,
  survivalEntityDisplay,
  type SurvivalEntityDisplay,
} from './survivalPresentation';
import { SurvivalHealthMeter } from './SurvivalHealthMeter';
import { playSfx } from '@/controllers/audioController';

interface SurvivalTeamProps {
  run: SurvivalRun;
  characters: readonly CharacterData[];
  mobs: readonly MobData[];
  progression: PlayerProgression;
  baseStats: BaseStats | null;
  teamHealth: readonly SurvivalTeamMemberHealth[];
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
  sellPrice: number;
  upgrades: number;
  upgradeCost: number;
  upgradePercent: number;
  stats: Partial<Record<PlayerStatKey, number>>;
  elements: readonly string[];
}

interface SellTarget {
  uid: string;
  name: string;
  price: number;
}

const SLOT_INDICES = Array.from({ length: SURVIVAL_TEAM_LINE_SIZE }, (_, index) => index);

export function SurvivalTeam({
  run,
  characters,
  mobs,
  progression,
  baseStats,
  teamHealth,
  onSetSlot,
  onSell,
  onUpgrade,
}: SurvivalTeamProps) {
  const { t } = useTranslation(['survival', 'common']);
  const [activeLane, setActiveLane] = useState<SurvivalLine>('front');
  const [selectedUid, setSelectedUid] = useState<string | null>(null);
  const [sellTarget, setSellTarget] = useState<SellTarget | null>(null);

  const roster = useMemo<RosterView[]>(() => {
    return run.roster.flatMap((entry) => {
      const display = survivalEntityDisplay(entry.entityType, entry.entityId, characters, mobs);
      if (!display) return [];
      const slot = run.team.find((member) => member.uid === entry.uid);
      const arthur = isSurvivalArthur(entry.entityType, entry.entityId);
      const entity =
        entry.entityType === 'character'
          ? characters.find((character) => character.id === entry.entityId)
          : mobs.find((mob) => mob.id === entry.entityId);
      const upgrades = Math.max(0, Math.round(entry.upgrades ?? 0));
      let stats: Partial<Record<PlayerStatKey, number>> = {};
      if (arthur) {
        stats = baseStats ? progressionStatOverlay(baseStats, progression.statBonuses, 1) : {};
      } else if (entity) {
        stats = survivalRecruitStatOverlay(entity.base_stats, upgrades);
      }
      const hashIndex = entry.uid.indexOf('#');
      return [
        {
          uid: entry.uid,
          display,
          arthur,
          line: slot?.line ?? null,
          copy: hashIndex >= 0 ? entry.uid.slice(hashIndex) : '',
          sellPrice: entity ? survivalEntitySellValue(entity, entry.entityType, upgrades) : 0,
          upgrades,
          upgradeCost: survivalRecruitNextUpgradeCost(entry),
          upgradePercent: survivalRecruitBonusPercent(upgrades),
          stats,
          elements: entity?.elements ?? [],
        },
      ];
    });
  }, [run.roster, run.team, characters, mobs, progression.statBonuses, baseStats]);

  const selectedView = useMemo(() => {
    if (selectedUid) {
      const found = roster.find((view) => view.uid === selectedUid);
      if (found) return found;
    }
    return roster.find((view) => view.line !== null) ?? roster[0] ?? null;
  }, [roster, selectedUid]);

  useEffect(() => {
    if (selectedUid && roster.some((view) => view.uid === selectedUid)) return;
    const first = roster.find((view) => view.line !== null) ?? roster[0] ?? null;
    setSelectedUid(first?.uid ?? null);
  }, [roster, selectedUid]);

  const healthByUid = useMemo(() => {
    const map = new Map<string, SurvivalTeamMemberHealth>();
    for (const member of teamHealth) map.set(member.uid, member);
    return map;
  }, [teamHealth]);

  const laneMembers = useMemo(() => {
    return run.team
      .filter((slot) => slot.line === activeLane)
      .map((slot) => roster.find((view) => view.uid === slot.uid))
      .filter((view): view is RosterView => view !== undefined);
  }, [run.team, activeLane, roster]);

  const placeSelected = (line: SurvivalLine) => {
    if (!selectedView) return;
    if (selectedView.line === line) return;
    onSetSlot(selectedView.uid, line);
  };

  const handleSlotClick = (uid: string | undefined) => {
    if (uid) {
      setSelectedUid(uid);
      return;
    }
    if (!selectedView) return;
    placeSelected(activeLane);
  };

  const selectedHealth = selectedView ? healthByUid.get(selectedView.uid) : undefined;

  return (
    <div className="grid h-full min-h-0 gap-4 lg:grid-cols-[15rem_minmax(0,1fr)_19rem]">
      <section className="flex min-h-0 flex-col border-game border-galatime-line bg-galatime-dark/60">
        <header className="flex shrink-0 items-center justify-between gap-2 border-b-game border-galatime-line px-3 py-2">
          <h2 className="text-xs uppercase tracking-[0.3em] text-galatime-inkFaint">
            {t('survival.team.roster')}
          </h2>
          <span className="text-xs text-galatime-inkMuted">{roster.length}</span>
        </header>
        <p className="border-b-game border-galatime-line px-3 py-2 text-2xs leading-5 text-galatime-inkMuted">
          {t('survival.team.selectHint')}
        </p>
        <ul className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-2.5">
          {roster.map((view) => {
            const active = selectedView?.uid === view.uid;
            return (
              <li key={view.uid}>
                <button
                  type="button"
                  aria-pressed={active}
                  onMouseEnter={() => playSfx('hover')}
                  onClick={() => {
                    playSfx('click');
                    setSelectedUid(view.uid);
                  }}
                  className={`flex w-full items-center gap-2.5 border-game px-2 py-1.5 text-left transition-colors ${
                    active
                      ? 'border-galatime-accent bg-galatime-accent/15'
                      : 'border-galatime-line bg-galatime-panelCard hover:border-galatime-primary/70'
                  }`}
                >
                  <span className="flex size-11 shrink-0 items-center justify-center">
                    {view.display.imageUrl ? (
                      <CommonImage
                        src={view.display.imageUrl}
                        alt={view.display.name}
                        className="h-10 w-10"
                      />
                    ) : (
                      <UnknownIcon className="h-6 w-6 text-galatime-line" />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs text-white">
                      {view.display.name}
                      {view.copy}
                    </span>
                    <span className={`block text-2xs uppercase tracking-[0.14em] ${RARITY_CLASS[view.display.rarity]}`}>
                      {t(`survival.rarity.${view.display.rarity}`)}
                    </span>
                  </span>
                  {view.line && (
                    <span className="shrink-0 border-game border-galatime-primary/70 bg-galatime-primary/15 px-1.5 py-0.5 text-2xs uppercase tracking-[0.12em] text-galatime-accent">
                      {t(`survival.team.lines.${view.line}`)}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="flex min-h-0 flex-col border-game border-galatime-line bg-galatime-dark/60">
        <header className="flex shrink-0 items-center justify-between gap-3 border-b-game border-galatime-line px-3 py-2">
          <h2 className="text-xs uppercase tracking-[0.3em] text-galatime-inkFaint">
            {t('survival.team.formation')}
          </h2>
          <div className="flex items-center gap-1.5">
            {(['front', 'rear'] as const).map((lane) => (
              <CommonButton
                key={lane}
                variant="ghost"
                size="sm"
                selected={activeLane === lane}
                onPress={() => {
                  playSfx('click');
                  setActiveLane(lane);
                }}
                className="h-7 px-2.5 text-2xs"
              >
                {t(`survival.team.lines.${lane}`)}
              </CommonButton>
            ))}
          </div>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4">
          <p className="mb-3 text-2xs leading-5 text-galatime-inkMuted">
            {t('survival.team.dragHint')}
          </p>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-5">
            {SLOT_INDICES.map((index) => {
              const view = laneMembers[index];
              if (!view) {
                return (
                  <button
                    key={`empty-${index}`}
                    type="button"
                    aria-label={t('survival.team.emptySlot')}
                    onMouseEnter={() => playSfx('hover')}
                    onClick={() => handleSlotClick(undefined)}
                    className="flex min-h-36 flex-col items-center justify-center gap-2 border-game border-dashed border-galatime-lineMid bg-galatime-panelSunken/60 p-2 text-galatime-inkFaint transition-colors hover:border-galatime-primary/70 hover:text-galatime-accent"
                  >
                    <span className="flex size-10 items-center justify-center">
                      <span className="text-lg leading-none">+</span>
                    </span>
                    <span className="text-2xs uppercase tracking-[0.12em]">
                      {t('survival.team.emptySlot')}
                    </span>
                  </button>
                );
              }
              const active = selectedView?.uid === view.uid;
              const health = healthByUid.get(view.uid);
              return (
                <button
                  key={view.uid}
                  type="button"
                  aria-pressed={active}
                  onMouseEnter={() => playSfx('hover')}
                  onClick={() => {
                    playSfx('click');
                    handleSlotClick(view.uid);
                  }}
                  className={`flex min-h-36 flex-col gap-2 border-game p-2 text-left transition-colors ${
                    active
                      ? 'border-galatime-accent bg-galatime-accent/15'
                      : `${RARITY_BORDER[view.display.rarity]} bg-galatime-panelCard hover:border-galatime-primary/70`
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <span className="flex size-11 shrink-0 items-center justify-center">
                      {view.display.imageUrl ? (
                        <CommonImage
                          src={view.display.imageUrl}
                          alt={view.display.name}
                          className="h-10 w-10"
                        />
                      ) : (
                        <UnknownIcon className="h-6 w-6 text-galatime-line" />
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs text-white">
                        {view.display.name}
                        {view.copy}
                      </span>
                      <span className={`block text-2xs uppercase tracking-[0.12em] ${RARITY_CLASS[view.display.rarity]}`}>
                        {t(`survival.rarity.${view.display.rarity}`)}
                      </span>
                    </span>
                  </span>

                  <span className="flex flex-wrap items-center gap-1">
                    {view.elements.length > 0 ? (
                      view.elements.map((element) => (
                        <span
                          key={element}
                          title={getElementDataSync(element)?.name ?? element}
                          className="flex size-5 items-center justify-center text-white"
                        >
                          <ElementIcon id={element} className="h-3 w-3" />
                        </span>
                      ))
                    ) : (
                      <span className="text-2xs text-galatime-inkFaint">
                        {t('survival.characterArea.noElements')}
                      </span>
                    )}
                  </span>

                  <span className="mt-auto block">
                    {health ? (
                      <SurvivalHealthMeter
                        value={health.currentHp}
                        max={health.maxHp}
                        showLabel={false}
                        className="w-full"
                      />
                    ) : (
                      <span className="block text-2xs text-galatime-inkFaint">—</span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      <aside className="flex min-h-0 flex-col border-game border-galatime-line bg-galatime-dark/60 lg:overflow-y-auto">
        {selectedView ? (
          <>
            <header className="flex shrink-0 items-center gap-3 border-b-game border-galatime-line px-3 py-3">
              <span className="flex size-16 shrink-0 items-center justify-center">
                {selectedView.display.imageUrl ? (
                  <CommonImage
                    src={selectedView.display.imageUrl}
                    alt={selectedView.display.name}
                    className="h-14 w-14"
                  />
                ) : (
                  <UnknownIcon className="h-8 w-8 text-galatime-line" />
                )}
              </span>
              <span className="min-w-0">
                <span className="block truncate text-lg leading-none text-white">
                  {selectedView.display.name}
                  {selectedView.copy}
                </span>
                <span className="mt-1 block text-2xs uppercase tracking-[0.16em] text-galatime-inkMuted">
                  {t(`survival.team.type.${selectedView.display.entityType}`)}
                  {' · '}
                  <span className={RARITY_CLASS[selectedView.display.rarity]}>
                    {t(`survival.rarity.${selectedView.display.rarity}`)}
                  </span>
                </span>
                {selectedView.arthur && (
                  <span className="mt-1 inline-block border-game border-galatime-accent/60 px-1.5 py-0.5 text-2xs uppercase tracking-[0.12em] text-galatime-accent">
                    {t('survival.team.starter')}
                  </span>
                )}
              </span>
            </header>

            <div className="space-y-3 p-3">
              {selectedHealth && (
                <div>
                  <p className="mb-1 text-2xs uppercase tracking-[0.18em] text-galatime-inkFaint">
                    {t('survival.hp')}
                  </p>
                  <SurvivalHealthMeter
                    value={selectedHealth.currentHp}
                    max={selectedHealth.maxHp}
                    showLabel={false}
                    className="w-full"
                  />
                </div>
              )}

              <div>
                <p className="mb-1.5 text-2xs uppercase tracking-[0.18em] text-galatime-inkFaint">
                  {t('survival.characterArea.elements')}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {selectedView.elements.length > 0 ? (
                    selectedView.elements.map((element) => (
                      <span
                        key={element}
                        className="flex items-center gap-1 bg-galatime-background px-1.5 py-0.5 text-xs text-white"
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

              {!selectedView.arthur && selectedView.upgrades > 0 && (
                <p className="text-xs text-galatime-accent">
                  {t('survival.team.upgradeBonus', { percent: selectedView.upgradePercent })}
                </p>
              )}

              <div>
                <p className="mb-1.5 text-2xs uppercase tracking-[0.18em] text-galatime-inkFaint">
                  {t('survival.team.statsTitle')}
                </p>
                <ul className="grid grid-cols-2 gap-1.5">
                  {PLAYER_STAT_ORDER.map((stat) => (
                    <li
                      key={stat}
                      className="border-game border-galatime-line bg-galatime-panelCard p-2"
                    >
                      <StatBar
                        label={t(`survival.characterPage.stats.${stat}`)}
                        value={selectedView.stats[stat] ?? 0}
                        max={SURVIVAL_STAT_DISPLAY_MAX[stat]}
                        showValue={false}
                        compact
                      />
                    </li>
                  ))}
                </ul>
              </div>

              {!selectedView.arthur && (
                <div className="space-y-1.5 border-t-game border-galatime-line pt-3">
                  <CommonButton
                    variant="outline"
                    size="sm"
                    className="w-full justify-center"
                    disabled={run.coins < selectedView.upgradeCost}
                    title={
                      run.coins < selectedView.upgradeCost
                        ? t('survival.team.needCoins')
                        : t('survival.team.upgradeAria', {
                            cost: selectedView.upgradeCost,
                            name: `${selectedView.display.name}${selectedView.copy}`,
                            percent: selectedView.upgradePercent + 5,
                          })
                    }
                    onPress={() => onUpgrade(selectedView.uid)}
                  >
                    {t('survival.team.upgrade', { cost: selectedView.upgradeCost })}
                  </CommonButton>
                  <CommonButton
                    variant="danger"
                    size="sm"
                    className="w-full justify-center"
                    icon={<RemoveIcon className="h-3.5 w-3.5" />}
                    onPress={() =>
                      setSellTarget({
                        uid: selectedView.uid,
                        name: `${selectedView.display.name}${selectedView.copy}`,
                        price: selectedView.sellPrice,
                      })
                    }
                  >
                    {t('survival.team.sell', { price: selectedView.sellPrice })}
                  </CommonButton>
                  {selectedView.line && (
                    <CommonButton
                      variant="ghost"
                      size="sm"
                      className="w-full justify-center"
                      onPress={() => onSetSlot(selectedView.uid, null)}
                    >
                      {t('survival.team.removeFromParty')}
                    </CommonButton>
                  )}
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="flex flex-1 items-center justify-center p-4 text-center text-xs text-galatime-inkMuted">
            {t('survival.team.selectHint')}
          </div>
        )}
      </aside>

      <CommonPopup
        open={sellTarget !== null}
        variant="danger"
        title={t('survival.team.sellTitle')}
        message={
          sellTarget
            ? t('survival.team.sellMessage', {
                name: sellTarget.name,
                price: sellTarget.price,
              })
            : undefined
        }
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
