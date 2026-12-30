import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { AnimatePresence, motion } from 'framer-motion';
import CommonButton from '@/components/common/CommonButton';
import CommonImage from '@/components/common/CommonImage';
import CommonPopup from '@/components/common/CommonPopup';
import DialogueFrame from '@/components/common/DialogueFrame';
import { statQualityColor } from '@/components/common/StatBar';
import {
  ElementIcon,
  PersonIcon,
  RemoveIcon,
  RestIcon,
  UnknownIcon,
} from '@/assets/GalatimeIcon';
import { PLAYER_STAT_ORDER } from '@/constants/ProgressionConstants';
import { SURVIVAL_STAT_DISPLAY_MAX, SURVIVAL_TEAM_LINE_SIZE } from '@/constants/SurvivalConstants';
import { focusNavAttributes } from '@/context/FocusNavigationContext';
import { playSfx } from '@/controllers/audioController';
import { usePrefersReducedMotion } from '@/hooks/usePrefersReducedMotion';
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
  RARITY_CLASS,
  survivalEntityDisplay,
  type SurvivalEntityDisplay,
} from './survivalPresentation';
import { SurvivalPartyPopover } from './SurvivalPartyPopover';
import { statIcon } from './survivalStatIcons';

interface SurvivalTeamProps {
  run: SurvivalRun;
  characters: readonly CharacterData[];
  mobs: readonly MobData[];
  progression: PlayerProgression;
  baseStats: BaseStats | null;
  teamHealth: readonly SurvivalTeamMemberHealth[];
  onSetSlot: (uid: string, line: SurvivalLine | null, index?: number) => void;
  onSell: (uid: string, price: number) => void;
  onUpgrade: (uid: string) => void;
}

interface RosterView {
  uid: string;
  name: string;
  display: SurvivalEntityDisplay;
  arthur: boolean;
  line: SurvivalLine | null;
  resting: boolean;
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

interface PopoverState {
  uid: string;
  anchor: HTMLElement;
  pointer: { clientX: number; clientY: number } | null;
}

const SLOT_INDICES = Array.from({ length: SURVIVAL_TEAM_LINE_SIZE }, (_, index) => index);

/** Percentage of a meter, clamped to the track. */
function meterPercent(value: number, max: number): number {
  return max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
}

/**
 * Recruit artwork for roster tiles, both formation ranks and the detail header.
 * Character busts are bottom-anchored at 55% of the art row and crop horizontally
 * at the card edges; mobs (32×32 or 64×64) share one normalised pixelated square
 * that fills the card width so the two resolutions read at the same on-screen size.
 */
function EntityArt({
  display,
  className = '',
  characterSize = 'aspect-[5/6] h-[55%] w-auto max-w-none',
  mobSize = 'aspect-square h-auto max-h-full w-[105%] max-w-40',
  align = 'end',
}: {
  display: SurvivalEntityDisplay;
  className?: string;
  characterSize?: string;
  mobSize?: string;
  align?: 'start' | 'end';
}) {
  const alignment = align === 'start' ? 'items-start' : 'items-end';
  if (!display.imageUrl) {
    return (
      <span className={`flex justify-center ${alignment} ${className}`}>
        <UnknownIcon className="h-8 w-8 text-galatime-inkFaint" />
      </span>
    );
  }
  const mob = display.entityType === 'mob';
  return (
    <span className={`flex justify-center ${alignment} ${className}`}>
      <CommonImage
        src={display.imageUrl}
        alt={display.name}
        className={mob ? `${mobSize} transition-[width] duration-300 ease-out` : characterSize}
        style={mob ? { imageRendering: 'pixelated' } : undefined}
      />
    </span>
  );
}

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
  const reduceMotion = usePrefersReducedMotion();
  const [activeLane, setActiveLane] = useState<SurvivalLine>('front');
  const [popover, setPopover] = useState<PopoverState | null>(null);
  const [placing, setPlacing] = useState(false);
  const [sellTarget, setSellTarget] = useState<SellTarget | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const swapTimer = useRef<number | null>(null);

  useEffect(() => () => {
    if (swapTimer.current !== null) window.clearTimeout(swapTimer.current);
  }, []);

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
          name: display.name,
          display,
          arthur,
          line: slot?.line ?? null,
          resting: (run.resting ?? []).includes(entry.uid),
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
  }, [run.roster, run.team, run.resting, characters, mobs, progression.statBonuses, baseStats]);

  /** Selection lives with the popover; nothing is selected when Party opens. */
  const selectedView = useMemo(
    () => (popover ? roster.find((view) => view.uid === popover.uid) ?? null : null),
    [roster, popover],
  );

  const healthByUid = useMemo(() => {
    const map = new Map<string, SurvivalTeamMemberHealth>();
    for (const member of teamHealth) map.set(member.uid, member);
    return map;
  }, [teamHealth]);

  const membersByLane = useMemo(() => {
    const result: Record<SurvivalLine, RosterView[]> = { front: [], rear: [] };
    for (const slot of run.team) {
      if (slot.line !== 'front' && slot.line !== 'rear') continue;
      const view = roster.find((entry) => entry.uid === slot.uid);
      if (view) result[slot.line].push(view);
    }
    return result;
  }, [run.team, roster]);

  const otherLane: SurvivalLine = activeLane === 'front' ? 'rear' : 'front';
  const laneLabel = (lane: SurvivalLine) => t(`survival.team.lines.${lane}`);

  const closePopover = useCallback(() => {
    setPopover(null);
    setPlacing(false);
    setNotice(null);
  }, []);

  const switchLane = (lane: SurvivalLine) => {
    if (lane === activeLane) return;
    if (!reduceMotion && swapTimer.current !== null) window.clearTimeout(swapTimer.current);
    setActiveLane(lane);
    setPlacing(false);
    setNotice(null);
  };

  const openPopover = (uid: string, event: MouseEvent<HTMLElement>) => {
    const pointer = event.detail > 0 ? { clientX: event.clientX, clientY: event.clientY } : null;
    setPopover({ uid, anchor: event.currentTarget, pointer });
    setPlacing(false);
    setNotice(null);
  };

  /** Clicking the same card again clears the selection and closes the popover. */
  const handleRecruitClick = (uid: string, event: MouseEvent<HTMLElement>) => {
    if (roster.find((entry) => entry.uid === uid)?.resting) return;
    playSfx('click');
    if (popover?.uid === uid) {
      closePopover();
      return;
    }
    openPopover(uid, event);
  };

  const placeAt = (uid: string, line: SurvivalLine, index: number) => {
    playSfx('click');
    onSetSlot(uid, line, index);
    closePopover();
  };

  /**
   * Both ranks are built from the same full cards and column geometry. The active
   * lane sits lower, larger and in front; the other lane recedes slightly upward
   * (-14%), dimmed inside its own cards, so the selected rank visibly occludes
   * the other one while both stay high in the stage.
   */
  const renderRank = (lane: SurvivalLine, foreground: boolean) => {
    const columnClass = 'min-w-0 flex-1';
    const cards = SLOT_INDICES.map((index) => {
      const view = membersByLane[lane][index];
      if (!view) {
        const verticalLabel = (
          <span className="rotate-180 text-xs uppercase tracking-[0.12em] [writing-mode:vertical-rl] text-galatime-inkMuted">
            {t('survival.team.noneSelected')}
          </span>
        );
        if (placing && popover) {
          return (
            <button
              key={`${lane}-empty-${index}`}
              type="button"
              data-party-interactive="true"
              aria-label={t('survival.team.slotLabel', { slot: index + 1 })}
              onMouseEnter={() => playSfx('hover')}
              onClick={() => placeAt(popover.uid, lane, index)}
              {...focusNavAttributes({ id: `party-slot-${lane}-${index}` })}
              className={`group relative flex h-[72%] ${columnClass} flex-col items-center justify-center gap-3 bg-galatime-panelInset text-galatime-inkMuted transition-colors hover:bg-galatime-panelCard`}
            >
              {verticalLabel}
              <span className="absolute left-2 top-2 z-30 text-2xs text-galatime-ink">
                {index + 1}
              </span>
              <DialogueFrame inset="compact" cornerSize="sm" className="z-30" />
            </button>
          );
        }
        return (
          <div
            key={`${lane}-empty-${index}`}
            className={`relative flex h-[72%] ${columnClass} flex-col items-center justify-center gap-3 bg-galatime-panelInset opacity-70`}
          >
            {verticalLabel}
            {!foreground && (
              <span aria-hidden="true" className="pointer-events-none absolute inset-0 z-20 bg-galatime-dark/45" />
            )}
          </div>
        );
      }

      const selected = foreground && selectedView?.uid === view.uid;
      const health = healthByUid.get(view.uid);
      const maxHp = health?.maxHp ?? view.stats.maxHp ?? 0;
      const currentHp = health?.currentHp ?? maxHp;
      // Three distinct card states: rest, hover/keyboard focus, and selected.
      // Both ranks use the same card; the receding rank is only darkened.
      const cardClass = `group relative flex ${columnClass} flex-col overflow-hidden text-left transition-[height,filter] duration-300 ease-out ${
        foreground
          ? `${selected ? 'h-full' : 'h-[84%] hover:h-[93%] focus-visible:h-[93%]'} bg-gradient-to-b from-galatime-panelRaised via-galatime-panelCard to-galatime-panelSunken ${selected ? 'hover:brightness-105' : 'hover:brightness-110'}`
          : 'h-[84%] bg-gradient-to-b from-galatime-panelRaised via-galatime-panelCard to-galatime-panelSunken'
      }`;
      const content = (
        <>
          {/* Oversized, nearly transparent element orbs crop at the card edges. */}
          <span aria-hidden="true">
            {view.elements.map((element, elementIndex) => (
              <ElementIcon
                key={element}
                id={element}
                className={`pointer-events-none absolute opacity-15 ${
                  elementIndex % 2 === 0 ? '-right-8 -top-8 h-36 w-36' : '-left-8 top-1/4 h-32 w-32'
                }`}
              />
            ))}
          </span>

          {/* Oversized vertical name, deliberately cropped and flush right. */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute bottom-0 right-0 z-0 rotate-180 whitespace-nowrap text-7xl leading-none tracking-[0.06em] [writing-mode:vertical-rl] text-galatime-ink/25"
          >
            {view.display.name}
            {view.copy}
          </span>

          <EntityArt
            display={view.display}
            align="end"
            className="relative z-10 min-h-0 flex-1"
          />

          <span className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-[45%] bg-gradient-to-t from-galatime-dark/90 via-galatime-dark/20 to-transparent" />
          <span className="relative z-20 shrink-0 bg-galatime-dark/80 pt-1">
            <span className="block truncate px-1.5 py-1 text-center text-xs leading-normal text-galatime-ink">
              {view.display.name}
              {view.copy}
            </span>
            <span className="block space-y-2 px-2 py-2">
              <span className="block">
                <span className="flex items-center gap-1.5 text-xs text-galatime-inkMuted">
                  {statIcon('maxHp')}
                  {t('survival.hp')}
                </span>
                <span className="mt-1 block h-2 bg-galatime-panelInset">
                  <span
                    className="block h-full bg-galatime-stats-health"
                    style={{ width: `${meterPercent(currentHp, maxHp)}%` }}
                  />
                </span>
              </span>
              <span className="block">
                <span className="flex items-center gap-1.5 text-xs text-galatime-inkMuted">
                  {statIcon('maxMana')}
                  {t('survival.team.mp')}
                </span>
                <span className="mt-1 block h-2 bg-galatime-panelInset">
                  <span className="block h-full bg-gradient-to-r from-galatime-stats-manaFrom to-galatime-stats-manaTo" />
                </span>
              </span>
              <span className="block">
                <span className="flex items-center gap-1.5 text-xs text-galatime-inkMuted">
                  {statIcon('maxStamina')}
                  {t('survival.team.sp')}
                </span>
                <span className="mt-1 block h-2 bg-galatime-panelInset">
                  <span className="block h-full bg-galatime-stats-stamina" />
                </span>
              </span>
            </span>
          </span>
          {!foreground && (
            <span aria-hidden="true" className="pointer-events-none absolute inset-0 z-20 bg-galatime-dark/45" />
          )}

          {selected || placing ? (
            <>
              <DialogueFrame inset="compact" cornerSize="sm" className="z-30" />
              {placing && (
                <span className="absolute left-2 top-2 z-30 text-2xs text-galatime-ink">
                  {index + 1}
                </span>
              )}
            </>
          ) : foreground ? (
            <DialogueFrame
              inset="compact"
              cornerSize="sm"
              className="z-30 opacity-0 transition-opacity duration-200 group-hover:opacity-60 group-focus-visible:opacity-100"
            />
          ) : null}
        </>
      );

      if (!foreground) {
        return (
          <div key={`${lane}-${view.uid}-${index}`} className={cardClass}>
            {content}
          </div>
        );
      }
      return (
        <button
          key={`${lane}-${view.uid}-${index}`}
          type="button"
          data-party-interactive="true"
          aria-pressed={selected}
          aria-label={t('survival.team.slotLabel', { slot: index + 1 }) + ` · ${view.display.name}${view.copy}`}
          onMouseEnter={() => playSfx('hover')}
          onClick={(event) => {
            playSfx('click');
            if (placing && popover) {
              placeAt(popover.uid, lane, index);
              return;
            }
            handleRecruitClick(view.uid, event);
          }}
          {...focusNavAttributes({ id: `party-card-${lane}-${index}` })}
          className={cardClass}
        >
          {content}
        </button>
      );
    });

    return (
      <div
        aria-hidden={!foreground}
        className="flex h-full w-full items-end gap-3 px-3 sm:px-4"
      >
        {cards}
      </div>
    );
  };

  const statLedger = (
    <ul className="divide-y divide-galatime-lineSoft bg-galatime-panelSunken/40">
      {PLAYER_STAT_ORDER.map((stat, index) => {
        const label = t(`survival.characterPage.stats.${stat}`);
        const value = selectedView?.stats[stat] ?? 0;
        const percent = meterPercent(value, SURVIVAL_STAT_DISPLAY_MAX[stat]);
        return (
          <li
            key={stat}
            className={`px-2 py-2 ${index === 2 ? 'border-b-game border-galatime-line' : ''}`}
          >
            <div className="flex min-w-0 items-center gap-1.5">
              {statIcon(stat)}
              <span className="truncate font-custom text-xs capitalize text-galatime-inkMuted">
                {label}
              </span>
            </div>
            <div
              className="mt-1.5 h-2 bg-galatime-panelInset"
              role="progressbar"
              aria-label={label}
              aria-valuemin={0}
              aria-valuemax={SURVIVAL_STAT_DISPLAY_MAX[stat]}
              aria-valuenow={value}
            >
              <div
                className={`h-full transition-[width] duration-300 ${statQualityColor(percent)}`}
                style={{ width: `${percent}%` }}
              />
            </div>
          </li>
        );
      })}
    </ul>
  );

  const cue = placing
    ? t('survival.team.chooseSlot')
    : notice
      ?? (selectedView
        ? `${selectedView.display.name}${selectedView.copy} · ${laneLabel(activeLane)}`
        : t('survival.team.selectSomeone'));

  const instant = reduceMotion ? 0 : undefined;
  const backgroundVariants = {
    enterFromLeft: { x: '-45%', y: '-14%', scale: 0.92, opacity: 0 },
    recede: {
      x: '0%',
      y: '-14%',
      scale: 0.92,
      opacity: 1,
      transition: { duration: instant ?? 0.38, delay: instant ?? 0.34, ease: 'easeOut' as const },
    },
    leave: {
      opacity: 0,
      transition: { duration: instant ?? 0.16, ease: 'easeIn' as const },
    },
  };
  const foregroundVariants = {
    enterFromBack: { y: '-14%', scale: 0.92, opacity: 0.8 },
    advance: {
      y: '0%',
      scale: 1,
      opacity: 1,
      transition: { duration: instant ?? 0.42, delay: instant ?? 0.18, ease: 'easeOut' as const },
    },
    leaveLeft: {
      x: '-45%',
      opacity: 0,
      transition: { duration: instant ?? 0.32, ease: 'easeIn' as const },
    },
  };

  return (
    <div
      data-focus-nav-root
      data-focus-spatial-scope
      className="grid h-full min-h-0 gap-5 lg:grid-cols-[15rem_minmax(0,1fr)_20rem]"
    >
      <section aria-label={t('survival.team.roster')} className="flex min-h-0 flex-col">
        <header className="flex shrink-0 items-center justify-between gap-2 border-b-game border-galatime-line px-1 pb-2">
          <h2 className="text-xs uppercase tracking-[0.3em] text-galatime-inkMuted">
            {t('survival.team.roster')}
          </h2>
          <span className="text-xs text-galatime-inkMuted">
            {t('survival.team.rosterCount', { count: roster.length })}
          </span>
        </header>
        <ul className="grid min-h-0 flex-1 grid-cols-3 content-start gap-2 overflow-y-auto p-1.5">
          {roster.map((view, index) => {
            const active = selectedView?.uid === view.uid && !view.resting;
            const inParty = view.line !== null;
            const inActiveLane = view.line === activeLane;
            const resting = view.resting;
            const rosterCharacterSize = 'aspect-[5/6] h-full w-auto max-w-full';
            const rosterMobSize = active
              ? 'h-14 w-14 group-hover:h-16 group-hover:w-16 sm:h-14 sm:w-14 sm:group-hover:h-16 sm:group-hover:w-16'
              : 'h-12 w-12 group-hover:h-14 group-hover:w-14 group-focus-visible:h-14 group-focus-visible:w-14 sm:h-12 sm:w-12 sm:group-hover:h-14 sm:group-hover:w-14';
            return (
              <li key={view.uid}>
                <button
                  type="button"
                  data-party-interactive={resting ? undefined : 'true'}
                  disabled={resting}
                  aria-pressed={resting ? undefined : active}
                  aria-label={`${view.display.name}${view.copy}${resting ? ` · ${t('survival.team.resting')}` : inParty ? ` · ${laneLabel(view.line!)}` : ''}`}
                  onMouseEnter={resting ? undefined : () => playSfx('hover')}
                  onClick={resting ? undefined : (event) => handleRecruitClick(view.uid, event)}
                  {...(resting ? {} : focusNavAttributes({ id: `party-roster-${index}` }))}
                  className={`group relative flex aspect-[5/6] w-full flex-col overflow-hidden bg-gradient-to-b transition-[filter,transform] duration-200 disabled:cursor-default ${
                    resting
                      ? 'from-galatime-panelSunken to-galatime-dark opacity-60'
                      : `from-galatime-panelRaised to-galatime-panelSunken hover:-translate-y-0.5 focus-visible:-translate-y-0.5 hover:brightness-125 focus-visible:brightness-125 ${active ? 'brightness-110' : ''}`
                  }`}
                >
                  <EntityArt
                    display={view.display}
                    className="min-h-0 flex-1"
                    characterSize={rosterCharacterSize}
                    mobSize={rosterMobSize}
                  />
                  {resting && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 z-10 bg-galatime-dark/50"
                    />
                  )}
                  {view.copy && (
                    <span className="relative z-10 text-center text-2xs text-galatime-inkMuted">
                      {view.copy}
                    </span>
                  )}
                  {resting ? (
                    <span
                      aria-hidden="true"
                      className="absolute right-1 top-1 z-20 flex size-4 items-center justify-center bg-galatime-dark"
                    >
                      <RestIcon className="h-3 w-3 text-galatime-inkMuted" />
                    </span>
                  ) : inParty ? (
                    <span
                      aria-hidden="true"
                      className="absolute right-1 top-1 flex size-4 items-center justify-center bg-galatime-dark"
                    >
                      <PersonIcon
                        className={`h-3 w-3 ${inActiveLane ? 'text-galatime-accent' : 'text-galatime-inkMuted'}`}
                      />
                    </span>
                  ) : null}
                  {!resting && (active ? (
                    <DialogueFrame inset="compact" cornerSize="sm" className="z-30" />
                  ) : (
                    <DialogueFrame
                      inset="compact"
                      cornerSize="sm"
                      className="z-30 opacity-0 transition-opacity duration-200 group-hover:opacity-60 group-focus-visible:opacity-100"
                    />
                  ))}
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      <section
        aria-label={t('survival.team.formation')}
        className="relative flex min-h-0 flex-col overflow-hidden border-game border-galatime-line bg-gradient-to-b from-galatime-darkHover via-galatime-dark to-galatime-background"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-galatime-line opacity-20 [mask-image:linear-gradient(to_right,black_1px,transparent_1px),linear-gradient(to_bottom,black_1px,transparent_1px)] [mask-size:32px_32px]"
        />
        <header className="relative z-20 flex shrink-0 items-center justify-between gap-2 border-b-game border-galatime-line bg-galatime-dark/60 px-3 py-2">
          <p aria-live="polite" className="min-w-0 truncate text-2xs text-galatime-inkMuted">
            {cue}
          </p>
          <div className="flex shrink-0 items-center gap-1.5">
            {(['front', 'rear'] as const).map((lane, index) => (
              <CommonButton
                key={lane}
                variant="ghost"
                size="sm"
                data-party-interactive="true"
                selected={activeLane === lane}
                aria-pressed={activeLane === lane}
                data-focus-initial={index === 0 ? 'true' : undefined}
                onPress={() => switchLane(lane)}
                {...focusNavAttributes({ id: `party-lane-${lane}` })}
                className="h-7 px-2.5 text-2xs"
              >
                {laneLabel(lane)}
              </CommonButton>
            ))}
          </div>
        </header>
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
          {/* Rear rank: full cards receding behind the active rank; clicking it swaps lanes. */}
          <AnimatePresence initial={false}>
            <motion.div
              key={`bg-${otherLane}`}
              initial="enterFromLeft"
              animate="recede"
              exit="leave"
              variants={backgroundVariants}
              className="absolute inset-x-0 bottom-0 z-0 h-[96%] origin-bottom"
            >
              {renderRank(otherLane, false)}
              <button
                type="button"
                data-party-interactive="true"
                aria-label={t('survival.team.switchLane', { lane: laneLabel(otherLane) })}
                onMouseEnter={() => playSfx('hover')}
                onClick={() => switchLane(otherLane)}
                className="absolute inset-0 z-20 cursor-pointer"
              />
            </motion.div>
          </AnimatePresence>
          {/* Active rank: enters from the back into the foreground, exits left with fade out. */}
          <AnimatePresence initial={false}>
            <motion.div
              key={`fg-${activeLane}`}
              initial="enterFromBack"
              animate="advance"
              exit="leaveLeft"
              variants={foregroundVariants}
              className="absolute inset-x-0 bottom-0 z-10 h-[96%] origin-bottom"
            >
              {renderRank(activeLane, true)}
            </motion.div>
          </AnimatePresence>
        </div>
      </section>

      <aside aria-label={selectedView?.display.name} className="flex min-h-0 flex-col">
        {selectedView ? (
          <>
            <header className="relative flex shrink-0 items-center gap-3 overflow-hidden border-b-game border-galatime-line bg-gradient-to-br from-galatime-panelRaised via-galatime-panelCard to-galatime-panelSunken px-3 py-3">
              {selectedView.elements[0] && (
                <span aria-hidden="true" className="pointer-events-none absolute -right-4 -top-4 h-28 w-28 opacity-10">
                  <ElementIcon id={selectedView.elements[0]} className="h-full w-full" />
                </span>
              )}
              <span className="flex size-20 shrink-0 items-end justify-center overflow-hidden bg-galatime-panelSunken">
                <EntityArt
                  display={selectedView.display}
                  className="h-full w-full"
                  characterSize="aspect-[5/6] h-[95%] w-auto max-w-none"
                  mobSize="h-full w-full"
                />
              </span>
              <span className="relative min-w-0">
                <span className="block truncate text-lg leading-normal text-galatime-ink">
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
              </span>
            </header>

            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
              {selectedView.elements.length > 0 && (
                <div
                  role="list"
                  aria-label={t('survival.characterArea.elements')}
                  className="flex flex-wrap gap-2"
                >
                  {selectedView.elements.map((element) => (
                    <span
                      key={element}
                      role="listitem"
                      className="flex items-center gap-1.5 border-game border-galatime-line bg-galatime-panelCard px-1.5 py-1 text-xs text-galatime-inkMuted"
                    >
                      <ElementIcon id={element} className="h-4 w-4" />
                      {getElementDataSync(element)?.name ?? element}
                    </span>
                  ))}
                </div>
              )}

              {!selectedView.arthur && selectedView.upgrades > 0 && (
                <p className="text-xs text-galatime-accent">
                  {t('survival.team.upgradeBonus', { percent: selectedView.upgradePercent })}
                </p>
              )}

              <div aria-label={t('survival.team.statsTitle')}>{statLedger}</div>
            </div>
          </>
        ) : (
          <div className="flex flex-1" />
        )}
      </aside>

      {popover && selectedView && (
        <SurvivalPartyPopover
          view={{
            uid: selectedView.uid,
            name: selectedView.display.name,
            copy: selectedView.copy,
            arthur: selectedView.arthur,
            line: selectedView.line,
            sellPrice: selectedView.sellPrice,
            upgrades: selectedView.upgrades,
            upgradeCost: selectedView.upgradeCost,
            upgradePercent: selectedView.upgradePercent,
          }}
          anchor={popover.anchor}
          pointer={popover.pointer}
          runCoins={run.coins}
          lane={activeLane}
          placing={placing}
          slots={membersByLane[activeLane]}
          onClose={closePopover}
          onStartPlacement={() => setPlacing(true)}
          onUpgrade={(uid) => {
            onUpgrade(uid);
            closePopover();
          }}
          onSell={() =>
            setSellTarget({
              uid: selectedView.uid,
              name: `${selectedView.display.name}${selectedView.copy}`,
              price: selectedView.sellPrice,
            })
          }
          onRemoveFromParty={(uid) => {
            onSetSlot(uid, null);
            closePopover();
          }}
          onPlaceAt={placeAt}
        />
      )}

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
            closePopover();
          },
        }}
        cancelAction={{ label: t('common.cancel') }}
        onDismiss={() => setSellTarget(null)}
      />
    </div>
  );
}
