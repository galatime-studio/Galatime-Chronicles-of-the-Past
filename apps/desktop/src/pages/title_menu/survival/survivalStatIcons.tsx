import type { FC } from 'react';
import {
  AddIcon,
  ArrowRight,
  MagicalAttackIcon,
  MagicalDefenseIcon,
  MagicalTypeIcon,
  PhysicalAttackIcon,
  PhysicalDefenseIcon,
  StaminaIcon,
} from '@/assets/GalatimeIcon';
import type { PlayerStatKey } from '@/types/ProgressionType';

/** One glyph per stat, with HP/MP/SP reusing the pool glyphs. */
export const STAT_ICONS: Record<PlayerStatKey, FC<{ className?: string }>> = {
  maxHp: AddIcon,
  maxMana: MagicalTypeIcon,
  maxStamina: StaminaIcon,
  physicalAttack: PhysicalAttackIcon,
  magicalAttack: MagicalAttackIcon,
  physicalDefense: PhysicalDefenseIcon,
  magicalDefense: MagicalDefenseIcon,
  speed: ArrowRight,
};

/** The stat glyph in a fixed box so ledger labels stay aligned. */
export function statIcon(stat: PlayerStatKey, toneClassName = 'text-galatime-inkMuted') {
  const Icon = STAT_ICONS[stat];
  return (
    <span
      className={`flex size-3.5 shrink-0 items-center justify-center text-sm ${toneClassName}`}
      aria-hidden="true"
    >
      <Icon />
    </span>
  );
}
