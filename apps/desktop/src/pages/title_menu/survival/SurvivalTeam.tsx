import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { AnimatePresence, motion } from 'framer-motion';
import CommonButton from '@/components/common/CommonButton';
import CommonImage from '@/components/common/CommonImage';
import CommonPopup from '@/components/common/CommonPopup';
import DialogueFrame from '@/components/common/DialogueFrame';
import { statQualityColor, statQualityLightColor } from '@/components/common/StatBar';
import {
  DeathIcon,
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
  isSurvivalRecruitFallen,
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
  rosterHealth: readonly SurvivalTeamMemberHealth[];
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
  dead: boolean;
  copy: string;
  sellPrice: number;
  upgrades: number;
  upgradeCost: number;
  upgradePercent: number;
  stats: Partial<Record<PlayerStatKey, number>>;
  baseStats: Partial<Record<PlayerStatKey, number>>;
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

/** How long the upgrade pulse (and its slider blink) stays visible after a purchase. */
const UPGRADE_PULSE_MS = 900;
/** Sell exit beat: the entity fades out while its coins rise, then the sale applies. */
const SELL_ANIMATION_MS = 1000;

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
const SELL_VARIANTS = {
  idle: { opacity: 1, y: 0, scale: 1 },
  vanish: {
    opacity: [1, 0.8, 0.25, 0],
    y: [0, -2, -5, -8],
    scale: [1, 1, 0.96, 0.94],
    transition: { duration: 0.28, times: [0, 0.3, 0.7, 1], ease: 'linear' as const },
  },
};

function EntityArt({
  display,
  className = '',
  characterSize = 'aspect-[5/6] h-[55%] w-auto max-w-none',
  mobSize = 'aspect-square h-auto max-h-full w-[105%] max-w-40',
  align = 'end',
  selling = false,
}: {
  display: SurvivalEntityDisplay;
  className?: string;
  characterSize?: string;
  mobSize?: string;
  align?: 'start' | 'end';
  /** Plays the stepped pixel dissolve while a confirmed sale animates out. */
  selling?: boolean;
}) {
  const alignment = align === 'start' ? 'items-start' : 'items-end';
  const reduceMotion = usePrefersReducedMotion();
  const variants = {
    idle: SELL_VARIANTS.idle,
    vanish: reduceMotion
      ? { ...SELL_VARIANTS.vanish, transition: { duration: 0 } }
      : SELL_VARIANTS.vanish,
  };

  const content = !display.imageUrl ? (
    <UnknownIcon className="h-8 w-8 text-galatime-inkFaint" />
  ) : (
    <CommonImage
      src={display.imageUrl}
      alt={display.name}
      className={
        display.entityType === 'mob'
          ? `${mobSize} transition-[width] duration-300 ease-out`
          : characterSize
      }
      style={display.entityType === 'mob' ? { imageRendering: 'pixelated' } : undefined}
    />
  );
  return (
    <motion.span
      initial={false}
      animate={selling ? 'vanish' : 'idle'}
      variants={variants}
      className={`flex justify-center ${alignment} ${className}`}
    >
      {content}
    </motion.span>
  );
}

/**
 * Upgrade feedback reads as a gold swell, matching the economy's yellow: a
 * bottom-up yellow gradient glow, rising "+" marks and a brief +N% gain word.
 * The host's sprite is never recoloured or resized; key={nonce} replays a clean
 * one-shot on repeat purchases.
 */
function UpgradeBurst({
  nonce,
  gain,
  gainClassName = 'top-[6%]',
  reduceMotion,
}: {
  nonce: number;
  gain: string;
  gainClassName?: string;
  reduceMotion: boolean;
}) {
  if (nonce <= 0) return null;
  const glowClass =
    'pointer-events-none absolute inset-x-0 bottom-[18%] z-[15] h-[62%] bg-gradient-to-t from-galatime-warning/75 via-galatime-gold/25 to-transparent';
  const gainClass = `absolute inset-x-0 flex justify-center text-2xs uppercase tracking-[0.12em] text-galatime-warningHover tabular-nums ${gainClassName}`;

  if (reduceMotion) {
    return (
      <>
        <span aria-hidden="true" className={glowClass} />
        <span aria-hidden="true" className={`pointer-events-none absolute inset-0 z-40 ${gainClass}`}>
          {gain}
        </span>
      </>
    );
  }

  return (
    <>
      <motion.span
        aria-hidden="true"
        initial={{ opacity: 0, bottom: '8%' }}
        animate={{ opacity: [0, 1, 0.85, 0], bottom: ['8%', '18%', '24%', '30%'] }}
        transition={{ duration: 0.72, times: [0, 0.22, 0.62, 1], ease: 'easeOut' }}
        className={glowClass}
      />
      <span aria-hidden="true" className="pointer-events-none absolute inset-0 z-40 overflow-hidden">
        {[
          { left: 'left-[18%]', delay: 0, top: '80%', size: 'text-xs' },
          { left: 'left-[38%]', delay: 0.06, top: '88%', size: 'text-sm' },
          { left: 'left-[58%]', delay: 0.03, top: '84%', size: 'text-sm' },
          { left: 'left-[76%]', delay: 0.1, top: '76%', size: 'text-xs' },
        ].map((plus, index) => (
          <motion.span
            key={index}
            initial={{ opacity: 0, bottom: '10%' }}
            animate={{ opacity: [0, 1, 1, 0], bottom: ['10%', '36%', '65%', plus.top] }}
            transition={{
              duration: 0.68,
              times: [0, 0.2, 0.62, 1],
              delay: plus.delay,
              ease: 'easeOut',
            }}
            className={`absolute ${plus.left} ${plus.size} font-custom leading-none text-galatime-warningHover`}
          >
            +
          </motion.span>
        ))}
        <motion.span
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: [0, 1, 1, 0], y: [6, 0, -10, -16] }}
          transition={{ duration: 0.62, times: [0, 0.18, 0.65, 1], ease: 'easeOut' }}
          className={gainClass}
        >
          {gain}
        </motion.span>
      </span>
    </>
  );
}

/** Gold bracket snap on the host whose recruit is selling out. */
function SellFrameSnap({ inset = 'compact' }: { inset?: 'compact' | 'edge' }) {
  return (
    <motion.span
      aria-hidden="true"
      initial={{ opacity: 0 }}
      animate={{ opacity: [0, 1, 0] }}
      transition={{ duration: 0.28, times: [0, 0.3, 1], delay: 0.06, ease: 'easeOut' }}
      className="pointer-events-none absolute inset-0 z-40"
    >
      <DialogueFrame
        inset={inset}
        cornerSize="sm"
        className="outline-galatime-warning [&>span]:border-galatime-warning"
      />
    </motion.span>
  );
}

/** Coin + price that rises and fades where a sold recruit stood. One-shot on mount. */
function SellCoinRise({ price, className = '' }: { price: number; className?: string }) {
  return (
    <motion.span
      aria-hidden="true"
      initial={{ opacity: 0, y: 8, scale: 0.9 }}
      animate={{ opacity: [0, 1, 1, 0], y: [8, 0, -22, -34], scale: [0.9, 1, 1, 1] }}
      transition={{ duration: 0.72, delay: 0.14, times: [0, 0.18, 0.68, 1], ease: 'easeOut' }}
      className={`pointer-events-none absolute inset-x-0 z-40 flex items-center justify-center gap-1 text-galatime-warning ${className}`}
    >
      <CommonImage src="/images/ui/coin.png" alt="" className="h-5 w-5" />
      <span className="text-xs tabular-nums">+{price}</span>
      {[-14, 14, 0].map((dx, index) => (
        <motion.span
          key={index}
          initial={{ opacity: 0, x: 0, y: 0 }}
          animate={{ opacity: [0, 1, 0], x: dx, y: -12 }}
          transition={{ duration: 0.34, delay: 0.18 + index * 0.04, times: [0, 0.3, 1], ease: 'easeOut' }}
          className="absolute h-1 w-1 bg-galatime-gold"
        />
      ))}
    </motion.span>
  );
}

/** Shared upgrade/sell overlay stack for the three portrait hosts. */
function HostFeedback({
  pulseNonce,
  sellingPrice,
  frameInset = 'compact',
  gain,
  gainClassName,
  coinClassName,
  reduceMotion,
}: {
  pulseNonce: number;
  sellingPrice: number | null;
  frameInset?: 'compact' | 'edge';
  gain: string;
  gainClassName?: string;
  coinClassName: string;
  reduceMotion: boolean;
}) {
  return (
    <>
      {pulseNonce > 0 && (
        <UpgradeBurst
          key={pulseNonce}
          nonce={pulseNonce}
          gain={gain}
          gainClassName={gainClassName}
          reduceMotion={reduceMotion}
        />
      )}
      {sellingPrice !== null && <SellFrameSnap inset={frameInset} />}
      {sellingPrice !== null && <SellCoinRise price={sellingPrice} className={coinClassName} />}
    </>
  );
}

export function SurvivalTeam({
  run,
  characters,
  mobs,
  progression,
  baseStats,
  rosterHealth,
  onSetSlot,
  onSell,
  onUpgrade,
}: SurvivalTeamProps) {
  const { t } = useTranslation(['survival', 'common']);
  const reduceMotion = usePrefersReducedMotion();
  const upgradeGain = t('survival.team.upgradeGain', {
    percent: survivalRecruitBonusPercent(1),
  });
  const [activeLane, setActiveLane] = useState<SurvivalLine>('front');
  const [popover, setPopover] = useState<PopoverState | null>(null);
  const [placing, setPlacing] = useState(false);
  const [sellTarget, setSellTarget] = useState<SellTarget | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const swapTimer = useRef<number | null>(null);
  const [upgradePulse, setUpgradePulse] = useState<{ uid: string; nonce: number } | null>(null);
  const upgradeTimer = useRef<number | null>(null);
  const [selling, setSelling] = useState<{ uid: string; price: number } | null>(null);
  const sellTimer = useRef<number | null>(null);
  const pendingSellRef = useRef<{ uid: string; price: number } | null>(null);
  const onSellRef = useRef(onSell);
  onSellRef.current = onSell;

  useEffect(
    () => () => {
      if (swapTimer.current !== null) window.clearTimeout(swapTimer.current);
      if (upgradeTimer.current !== null) window.clearTimeout(upgradeTimer.current);
      if (sellTimer.current !== null) window.clearTimeout(sellTimer.current);
      // Leaving Party mid-exit must not silently cancel a confirmed sale.
      const pending = pendingSellRef.current;
      if (pending) {
        pendingSellRef.current = null;
        onSellRef.current(pending.uid, pending.price);
      }
    },
    [],
  );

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
      let baseStatBlock: Partial<Record<PlayerStatKey, number>> = {};
      if (arthur) {
        stats = baseStats ? progressionStatOverlay(baseStats, progression.statBonuses, 1) : {};
        baseStatBlock = stats;
      } else if (entity) {
        stats = survivalRecruitStatOverlay(entity.base_stats, upgrades);
        baseStatBlock = survivalRecruitStatOverlay(entity.base_stats, 0);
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
          dead: isSurvivalRecruitFallen(run, entry.uid),
          copy: hashIndex >= 0 ? entry.uid.slice(hashIndex) : '',
          sellPrice: entity ? survivalEntitySellValue(entity, entry.entityType, upgrades) : 0,
          upgrades,
          upgradeCost: survivalRecruitNextUpgradeCost(entry),
          upgradePercent: survivalRecruitBonusPercent(upgrades),
          stats,
          baseStats: baseStatBlock,
          elements: entity?.elements ?? [],
        },
      ];
    });
  }, [run.roster, run.team, run.resting, run.memberHp, characters, mobs, progression.statBonuses, baseStats]);

  /** Selection lives with the popover; nothing is selected when Party opens. */
  const selectedView = useMemo(
    () => (popover ? roster.find((view) => view.uid === popover.uid) ?? null : null),
    [roster, popover],
  );

  const healthByUid = useMemo(() => {
    const map = new Map<string, SurvivalTeamMemberHealth>();
    for (const member of rosterHealth) map.set(member.uid, member);
    return map;
  }, [rosterHealth]);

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

  const pulseNonceFor = (uid: string) =>
    upgradePulse?.uid === uid ? upgradePulse.nonce : 0;

  /** Confirming a sale plays the disappear + coin-rise exit before the sale applies. */
  const confirmSell = () => {
    if (!sellTarget) return;
    const target = sellTarget;
    setSellTarget(null);
    closePopover();
    if (reduceMotion) {
      onSell(target.uid, target.price);
      return;
    }
    setSelling({ uid: target.uid, price: target.price });
    pendingSellRef.current = { uid: target.uid, price: target.price };
    if (sellTimer.current !== null) window.clearTimeout(sellTimer.current);
    sellTimer.current = window.setTimeout(() => {
      sellTimer.current = null;
      pendingSellRef.current = null;
      setSelling(null);
      onSell(target.uid, target.price);
    }, SELL_ANIMATION_MS);
  };

  /** Clicking the same card again clears the selection and closes the popover. */
  const handleRecruitClick = (uid: string, event: MouseEvent<HTMLElement>) => {
    if (selling?.uid === uid) return;
    const view = roster.find((entry) => entry.uid === uid);
    if (view?.resting || view?.dead) return;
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
      const sellingPrice = selling?.uid === view.uid ? selling.price : null;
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
            selling={sellingPrice !== null}
          />

          <HostFeedback
            pulseNonce={pulseNonceFor(view.uid)}
            sellingPrice={sellingPrice}
            gain={upgradeGain}
            gainClassName="top-[4%]"
            coinClassName="bottom-[54%]"
            reduceMotion={reduceMotion}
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
        const baseValue = Math.min(value, selectedView?.baseStats[stat] ?? value);
        const percent = meterPercent(value, SURVIVAL_STAT_DISPLAY_MAX[stat]);
        const basePercent = meterPercent(baseValue, SURVIVAL_STAT_DISPLAY_MAX[stat]);
        const extraPercent = Math.max(0, percent - basePercent);
        const blinking = upgradePulse?.uid === selectedView?.uid;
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
              className="relative mt-1.5 h-2 bg-galatime-panelInset"
              role="progressbar"
              aria-label={label}
              aria-valuemin={0}
              aria-valuemax={SURVIVAL_STAT_DISPLAY_MAX[stat]}
              aria-valuenow={value}
            >
              <div
                className={`absolute inset-y-0 left-0 transition-[width] duration-700 ease-out ${statQualityColor(basePercent)}`}
                style={{ width: `${basePercent}%` }}
              />
              {extraPercent > 0 && (
                <div
                  aria-hidden="true"
                  className={`absolute inset-y-0 transition-[left,width,background-color] duration-700 ease-out motion-reduce:transition-none ${statQualityLightColor(percent)} ${blinking ? 'animate-stat-preview motion-reduce:animate-none' : ''}`}
                  style={{ left: `${basePercent}%`, width: `${extraPercent}%` }}
                >
                  {blinking && (
                    <span aria-hidden="true" className="absolute inset-y-0 right-0 w-0.5 bg-galatime-warningHover" />
                  )}
                </div>
              )}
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
      {upgradePulse && selectedView?.uid === upgradePulse.uid && (
        <span key={upgradePulse.nonce} className="sr-only" aria-live="polite">
          {t('survival.team.upgradeAnnounce', {
            name: `${selectedView.display.name}${selectedView.copy}`,
            percent: selectedView.upgradePercent,
          })}
        </span>
      )}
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
            const active = selectedView?.uid === view.uid && !view.resting && !view.dead;
            const inParty = view.line !== null;
            const inActiveLane = view.line === activeLane;
            const resting = view.resting;
            const dead = view.dead;
            const unavailable = resting || dead;
            const sellingPrice = selling?.uid === view.uid ? selling.price : null;
            const rosterCharacterSize = 'aspect-[5/6] h-full w-auto max-w-full';
            const rosterMobSize = active
              ? 'h-14 w-14 group-hover:h-16 group-hover:w-16 sm:h-14 sm:w-14 sm:group-hover:h-16 sm:group-hover:w-16'
              : 'h-12 w-12 group-hover:h-14 group-hover:w-14 group-focus-visible:h-14 group-focus-visible:w-14 sm:h-12 sm:w-12 sm:group-hover:h-14 sm:group-hover:w-14';
            return (
              <li key={view.uid}>
                <button
                  type="button"
                  data-party-interactive={unavailable ? undefined : 'true'}
                  disabled={unavailable}
                  aria-pressed={unavailable ? undefined : active}
                  aria-label={`${view.display.name}${view.copy}${dead ? ` · ${t('survival.team.dead')}` : resting ? ` · ${t('survival.team.resting')}` : inParty ? ` · ${laneLabel(view.line!)}` : ''}`}
                  onMouseEnter={unavailable ? undefined : () => playSfx('hover')}
                  onClick={unavailable ? undefined : (event) => handleRecruitClick(view.uid, event)}
                  {...(unavailable ? {} : focusNavAttributes({ id: `party-roster-${index}` }))}
                  className={`group relative flex aspect-[5/6] w-full flex-col overflow-hidden bg-gradient-to-b transition-[filter,transform] duration-200 disabled:cursor-default ${
                    unavailable
                      ? 'from-galatime-panelSunken to-galatime-dark opacity-60'
                      : `from-galatime-panelRaised to-galatime-panelSunken hover:-translate-y-0.5 focus-visible:-translate-y-0.5 hover:brightness-125 focus-visible:brightness-125 ${active ? 'brightness-110' : ''}`
                  }`}
                >
                  <EntityArt
                    display={view.display}
                    className="min-h-0 flex-1"
                    characterSize={rosterCharacterSize}
                    mobSize={rosterMobSize}
                    selling={sellingPrice !== null}
                  />
                  <HostFeedback
                    pulseNonce={pulseNonceFor(view.uid)}
                    sellingPrice={sellingPrice}
                    gain={upgradeGain}
                    gainClassName="top-[6%]"
                    coinClassName="bottom-[40%]"
                    reduceMotion={reduceMotion}
                  />
                  {unavailable && (
                    <span
                      aria-hidden="true"
                      className={`pointer-events-none absolute inset-0 z-10 ${dead ? 'bg-galatime-dark/60' : 'bg-galatime-dark/50'}`}
                    />
                  )}
                  {dead && (
                    <span className="pointer-events-none absolute left-1 top-1 z-20 bg-galatime-dark/85 px-1 text-2xs uppercase tracking-[0.12em] text-galatime-error">
                      {t('survival.team.dead')}
                    </span>
                  )}
                  {view.copy && (
                    <span className="relative z-10 text-center text-2xs text-galatime-inkMuted">
                      {view.copy}
                    </span>
                  )}
                  {dead ? (
                    <span
                      aria-hidden="true"
                      className="absolute right-1 top-1 z-20 flex size-4 items-center justify-center bg-galatime-dark"
                    >
                      <DeathIcon className="h-3 w-3 text-galatime-error" />
                    </span>
                  ) : resting ? (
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
                  {!unavailable && (active ? (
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
              <span className="relative flex size-20 shrink-0">
                <span className="flex size-20 shrink-0 items-end justify-center overflow-hidden bg-galatime-panelSunken">
                  <EntityArt
                    display={selectedView.display}
                    className="h-full w-full"
                    characterSize="aspect-[5/6] h-[95%] w-auto max-w-none"
                    mobSize="h-full w-full"
                    selling={selling?.uid === selectedView.uid}
                  />
                </span>
                <HostFeedback
                  pulseNonce={pulseNonceFor(selectedView.uid)}
                  sellingPrice={selling?.uid === selectedView.uid ? selling.price : null}
                  frameInset="edge"
                  gain={upgradeGain}
                  gainClassName="top-[4%]"
                  coinClassName="bottom-1"
                  reduceMotion={reduceMotion}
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
            const view = selectedView?.uid === uid ? selectedView : roster.find((entry) => entry.uid === uid);
            if (!view || view.arthur || run.coins < view.upgradeCost) return;
            onUpgrade(uid);
            setUpgradePulse((pulse) => ({
              uid,
              nonce: (pulse?.uid === uid ? pulse.nonce : 0) + 1,
            }));
            if (upgradeTimer.current !== null) window.clearTimeout(upgradeTimer.current);
            upgradeTimer.current = window.setTimeout(() => {
              upgradeTimer.current = null;
              setUpgradePulse(null);
            }, UPGRADE_PULSE_MS);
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
        zClassName="z-[70]"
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
          onPress: confirmSell,
        }}
        cancelAction={{ label: t('common.cancel') }}
        onDismiss={() => setSellTarget(null)}
      />
    </div>
  );
}
