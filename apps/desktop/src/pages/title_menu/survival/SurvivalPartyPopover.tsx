import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { autoUpdate, flip, offset, shift, useFloating } from '@floating-ui/react';
import { useTranslation } from 'react-i18next';
import CommonButton from '@/components/common/CommonButton';
import CommonImage from '@/components/common/CommonImage';
import CommonTooltipCard from '@/components/common/CommonTooltipCard';
import { RemoveIcon } from '@/assets/GalatimeIcon';
import { DESTRUCTIVE_GHOST_HOVER_CLASS } from '@/components/common/commonButtonStyles';
import { getViewportRect, useCursorTooltip } from '@/hooks/useCursorTooltip';
import type { SurvivalLine } from '@/types/SurvivalType';

/** The subset of a roster entry the party popover displays and acts on. */
export interface SurvivalPartyView {
  uid: string;
  name: string;
  copy: string;
  arthur: boolean;
  line: SurvivalLine | null;
  sellPrice: number;
  upgrades: number;
  upgradeCost: number;
  upgradePercent: number;
}

interface SurvivalPartyPopoverProps {
  view: SurvivalPartyView;
  anchor: HTMLElement | null;
  pointer: { clientX: number; clientY: number } | null;
  runCoins: number;
  lane: SurvivalLine;
  placing: boolean;
  slots: readonly (SurvivalPartyView | undefined)[];
  onClose: () => void;
  onStartPlacement: () => void;
  onUpgrade: (uid: string) => void;
  onSell: () => void;
  onRemoveFromParty: (uid: string) => void;
  onPlaceAt: (uid: string, lane: SurvivalLine, index: number) => void;
}

/** The coin glyph and amount shown on the right edge of coin-spending actions. */
function CoinAmount({ amount, sign = '' }: { amount: number; sign?: string }) {
  return (
    <span className="flex items-center gap-0.5 text-galatime-warning">
      <CommonImage src="/images/ui/coin.png" alt="" className="h-4 w-4" />
      {sign}
      {amount}
    </span>
  );
}

/**
 * The action/slot popover opened at the clicked recruit card. It is mounted only
 * while a recruit is selected, so the floating controller only exists while the
 * bubble is open. The cursor-tracked reference keeps it where the player clicked;
 * keyboard activation falls back to the clicked button's rect.
 */
export function SurvivalPartyPopover({
  view,
  anchor,
  pointer,
  runCoins,
  lane,
  placing,
  slots,
  onClose,
  onStartPlacement,
  onUpgrade,
  onSell,
  onRemoveFromParty,
  onPlaceAt,
}: SurvivalPartyPopoverProps) {
  const { t } = useTranslation(['survival', 'common']);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const cursor = useCursorTooltip();
  const viewportRect = useMemo(() => getViewportRect(), []);

  // Record the click position once on mount; the popover then stays put.
  useEffect(() => {
    cursor.setAnchorElement(anchor);
    if (pointer) cursor.track(pointer);
    else cursor.release();
  }, [anchor, cursor, pointer]);

  const { refs, floatingStyles } = useFloating({
    open: true,
    placement: 'right-start',
    strategy: 'fixed',
    middleware: [offset(12), flip({ rootBoundary: viewportRect }), shift({ padding: 8, rootBoundary: viewportRect })],
    whileElementsMounted: autoUpdate,
  });

  useLayoutEffect(() => {
    refs.setReference(cursor.reference);
  }, [cursor.reference, refs]);

  useEffect(() => {
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (panelRef.current?.contains(target as Node)) return;
      // Cards, roster tiles and lane buttons handle their own click (including placement).
      if (target?.closest('[data-party-interactive]')) return;
      onClose();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  const name = `${view.name}${view.copy}`;
  const canUpgrade = !view.arthur && runCoins >= view.upgradeCost;

  return createPortal(
    <CommonTooltipCard
      ref={(node) => {
        panelRef.current = node;
        refs.setFloating(node);
      }}
      style={floatingStyles}
      className="pointer-events-auto z-[60] w-56 bg-galatime-panelCard p-2.5"
    >
      <p className="mb-2 truncate border-b-game border-galatime-line pb-2 text-xs text-galatime-ink">
        {name}
      </p>
      {placing ? (
        <div className="space-y-1.5">
          <p className="text-2xs uppercase tracking-[0.12em] text-galatime-inkMuted">
            {t('survival.team.chooseSlot')}
          </p>
          {slots.map((occupant, index) => (
            <CommonButton
              key={index}
              variant="ghost"
              size="sm"
              className="w-full justify-between"
              aria-label={t('survival.team.slotLabel', { slot: index + 1 })}
              onPress={() => onPlaceAt(view.uid, lane, index)}
            >
              <span>{index + 1}</span>
              <span className="min-w-0 truncate text-2xs text-galatime-inkMuted">
                {occupant ? `${occupant.name}${occupant.copy}` : t('survival.team.noneSelected')}
              </span>
            </CommonButton>
          ))}
        </div>
      ) : (
        <div className="space-y-1.5">
          <CommonButton
            variant="ghost"
            size="sm"
            className="w-full justify-center"
            onPress={onStartPlacement}
          >
            {view.line === lane ? t('survival.team.swapPosition') : t('survival.team.placeInParty')}
          </CommonButton>
          {!view.arthur && (
            <>
              <CommonButton
                variant="outline"
                size="sm"
                className="w-full justify-center"
                disabled={!canUpgrade}
                aria-label={
                  canUpgrade
                    ? t('survival.team.upgradeAria', {
                        cost: view.upgradeCost,
                        name,
                        percent: view.upgradePercent + 5,
                      })
                    : t('survival.team.needCoins')
                }
                icon={<CoinAmount amount={view.upgradeCost} />}
                iconPosition="right"
                onPress={() => onUpgrade(view.uid)}
              >
                {t('survival.team.upgrade')}
              </CommonButton>
              <CommonButton
                variant="ghost"
                size="sm"
                className={`w-full justify-center ${DESTRUCTIVE_GHOST_HOVER_CLASS}`}
                icon={<CoinAmount amount={view.sellPrice} sign="+" />}
                iconPosition="right"
                aria-label={t('survival.team.sellAria', { name, price: view.sellPrice })}
                onPress={onSell}
              >
                {t('survival.team.sell')}
              </CommonButton>
              {view.line && (
                <CommonButton
                  variant="ghost"
                  size="sm"
                  className="w-full justify-center"
                  icon={<RemoveIcon className="h-3.5 w-3.5" />}
                  onPress={() => onRemoveFromParty(view.uid)}
                >
                  {t('survival.team.removeFromParty')}
                </CommonButton>
              )}
            </>
          )}
        </div>
      )}
    </CommonTooltipCard>,
    document.body,
  );
}
