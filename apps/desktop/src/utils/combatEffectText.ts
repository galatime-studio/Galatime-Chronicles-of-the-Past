import type { TFunction } from 'i18next';

import type { CombatEffectInstance, CombatStatDelta } from '@/types/CombatType';
import { ceilCombatValue } from '@/utils/combatUtils';

/**
 * Short stat names used when an effect is spelled out.
 *
 * The same abbreviations the skill cards and the HUD tracks use, so a hovered
 * status reads in the vocabulary the player already sees on screen.
 */
const STAT_LABEL_KEYS: Record<keyof CombatStatDelta, string> = {
    hp: 'combat.stat.hp',
    mana: 'combat.stat.mana',
    stamina: 'combat.stat.stamina',
    physical_attack: 'combat.stat.attack',
    magical_attack: 'combat.stat.magicAttack',
    physical_defense: 'combat.stat.defense',
    magical_defense: 'combat.stat.magicDefense',
    speed: 'combat.stat.speed',
    accuracy: 'combat.stat.accuracy',
    evasion: 'combat.stat.evasion',
    crit_chance: 'combat.stat.crit',
};

/** `+12`, `−8` — whole numbers only; the sign is the point, so it is always drawn. */
function signed(value: number): string {
    const rounded = ceilCombatValue(value);
    return `${rounded > 0 ? '+' : rounded < 0 ? '−' : ''}${Math.abs(rounded)}`;
}

/** `0.75` → `−25`, `1.4` → `+40`. */
function multiplierPercent(multiplier: number): string {
    return signed(Math.round((multiplier - 1) * 100));
}

/** `x0.25` reads better than the authored `0.25` when nothing changed the number. */
function multiplierValue(multiplier: number): string {
    return multiplier > 0 ? `×${Number(multiplier.toFixed(2))}` : '×0';
}

/**
 * Spells out what a live effect does, for the status chips' hover tooltip.
 *
 * The status name alone (`Wet`, `Burning`) only tells a player who has already
 * memorised the catalogue what to expect; the numbers on the effect are the
 * answer. Authored effects are assembled from those numbers instead of a
 * per-status copy table, so a new status added to a YAML gets a readable
 * tooltip without another translation pass.
 *
 * Lines are ordered by what the player checks first: the stat movement, then
 * the per-turn damage or recovery, then the behavioural locks.
 */
export function describeCombatEffect(effect: CombatEffectInstance, t: TFunction<'combat'>): string {
    const lines: string[] = [];

    const statName = (stat: string) => {
        const key = STAT_LABEL_KEYS[stat as keyof CombatStatDelta];
        return key ? t(key) : stat;
    };

    const appendDelta = (delta: CombatStatDelta | null, negative: boolean) => {
        if (!delta) return;

        for (const [stat, raw] of Object.entries(delta)) {
            if (!raw) continue;
            lines.push(t('combat.effect.statDelta', {
                stat: statName(stat),
                value: signed(negative ? -Math.abs(raw) : raw),
            }));
        }
    };

    appendDelta(effect.buff, false);
    appendDelta(effect.debuff, true);

    if (effect.statMultipliers) {
        for (const [stat, multiplier] of Object.entries(effect.statMultipliers)) {
            if (!multiplier) continue;
            lines.push(t('combat.effect.statMultiplier', {
                stat: statName(stat),
                value: multiplierPercent(multiplier),
            }));
        }
    }

    if (effect.damagePerTurn > 0) {
        lines.push(t('combat.effect.damagePerTurn', { value: effect.damagePerTurn }));
    }

    if (effect.regenPerTurn) {
        for (const [stat, raw] of Object.entries(effect.regenPerTurn)) {
            if (!raw) continue;
            lines.push(t('combat.effect.regenPerTurn', {
                stat: statName(stat),
                value: Math.abs(raw),
            }));
        }
    }

    if (effect.regenPerTurnPercent) {
        for (const [stat, raw] of Object.entries(effect.regenPerTurnPercent)) {
            if (!raw) continue;
            lines.push(t('combat.effect.regenPercent', {
                stat: statName(stat),
                value: Math.abs(raw),
            }));
        }
    }

    const shield = effect.shieldRemaining ?? 0;
    if (shield > 0) {
        lines.push(t('combat.effect.shield', { value: Math.round(shield) }));
    } else if ((effect.shieldPercentOfMaxHp ?? 0) > 0) {
        lines.push(t('combat.effect.shieldPercent', { value: effect.shieldPercentOfMaxHp }));
    }

    if (effect.preventActions?.length) lines.push(t('combat.effect.cannotAct'));
    if (effect.preventSkills) lines.push(t('combat.effect.cannotUseSkills'));
    if (effect.untargetable) lines.push(t('combat.effect.untargetable'));
    if (effect.invulnerable) lines.push(t('combat.effect.invulnerable'));
    if (effect.healBlock) lines.push(t('combat.effect.healBlocked'));
    if (effect.counter) lines.push(t('combat.effect.reflect'));
    if (effect.locksTarget) lines.push(t('combat.effect.locksTarget'));
    if (effect.turnOffset) {
        lines.push(t('combat.effect.turnOrder', { value: signed(effect.turnOffset) }));
    }
    if (effect.immunities?.length) {
        lines.push(t('combat.effect.immune', { value: effect.immunities.join(', ') }));
    }
    if (effect.elementModulation) {
        for (const [element, multiplier] of Object.entries(effect.elementModulation)) {
            if (!multiplier) continue;
            lines.push(t('combat.effect.elementModifier', {
                element,
                value: multiplierValue(multiplier),
            }));
        }
    }
    if (effect.elementScoreShift) {
        for (const [element, points] of Object.entries(effect.elementScoreShift)) {
            if (!points) continue;
            lines.push(t('combat.effect.elementShift', {
                element,
                value: signed(points),
            }));
        }
    }

    // The chip's tooltip stays a glance, not a sheet: the first six lines are the
    // ones a player acts on.
    return lines.slice(0, 6).join('\n');
}
