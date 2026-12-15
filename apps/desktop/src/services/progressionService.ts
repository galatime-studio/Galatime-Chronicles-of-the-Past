/**
 * Experience and skill points.
 *
 * A defeated enemy is worth experience proportional to the threat it carried in
 * the fight, using the same reading Survival prices its waves with. Experience
 * fills a bar; when the bar fills it resets, the player earns one skill point,
 * and the bar's limit grows.
 *
 * Skill points buy permanent flat increases on one chosen stat. Each upgrade
 * adds the stat's fixed gain; its cost rises with the accumulated bonus as a
 * percentage of the stat's base value.
 */

import {
    PLAYER_STAT_COSTS,
    PLAYER_STAT_COST_THRESHOLDS,
    PLAYER_STAT_GAINS,
    PLAYER_STAT_ORDER,
    PLAYER_XP_THREAT_DIVISOR,
    xpThresholdAfter,
} from '../constants/ProgressionConstants';
import type { CombatState, CombatStats } from '../types/CombatType';
import type { BaseStats } from '../types/EntityDataType';
import type { PlayerProgression, PlayerStatKey, PlayerStatBonuses } from '../types/ProgressionType';
import { threatScore } from './combat/threatScore';

/** What one award of experience did to the bar. */
export interface ExperienceGain {
    /** The progression after the award. */
    progression: PlayerProgression;
    /** Experience added before any threshold was consumed. */
    xpGained: number;
    /** Skill points earned by filling the bar, possibly more than one. */
    skillPointsGained: number;
}

/** What one stat purchase did. */
export interface StatImprovement {
    /** The progression after the purchase. */
    progression: PlayerProgression;
    /** Whether the purchase was actually made. */
    improved: boolean;
    /** The stat raised. */
    stat: PlayerStatKey;
    /** How much the stat rose. */
    amount: number;
    /** Skill points the purchase costs (or would have cost when refused). */
    cost: number;
}

const BASE_STAT_FIELDS: Record<PlayerStatKey, keyof BaseStats> = {
    maxHp: 'hp',
    maxMana: 'mana',
    maxStamina: 'stamina',
    physicalAttack: 'physical_attack',
    magicalAttack: 'magical_attack',
    physicalDefense: 'physical_defense',
    magicalDefense: 'magical_defense',
    speed: 'speed',
};

/** How much one upgrade raises the given stat. */
export function statGain(stat: PlayerStatKey): number {
    return PLAYER_STAT_GAINS[stat];
}

/** The base value a stat's upgrade cost is measured against. */
export function statBaseValue(baseStats: BaseStats, stat: PlayerStatKey): number {
    const value = baseStats[BASE_STAT_FIELDS[stat]];
    return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0;
}

/** The stat's accumulated flat bonus as a percentage of its base value. */
export function statBonusPercent(
    progression: PlayerProgression,
    stat: PlayerStatKey,
    baseStats: BaseStats,
): number {
    const bonus = progression.statBonuses[stat] ?? 0;
    if (bonus <= 0) return 0;
    const base = statBaseValue(baseStats, stat);
    return base > 0 ? (bonus / base) * 100 : Number.POSITIVE_INFINITY;
}

/** Skill points the next upgrade of this stat costs. */
export function statUpgradeCost(
    progression: PlayerProgression,
    stat: PlayerStatKey,
    baseStats: BaseStats,
): number {
    const percent = statBonusPercent(progression, stat, baseStats);
    let cost = PLAYER_STAT_COSTS[0] ?? 1;
    for (let index = 0; index < PLAYER_STAT_COST_THRESHOLDS.length; index += 1) {
        const threshold = PLAYER_STAT_COST_THRESHOLDS[index] ?? 0;
        if (percent >= threshold) cost = PLAYER_STAT_COSTS[index + 1] ?? cost;
    }
    return cost;
}

/** Whether the player can afford the next upgrade of this stat. */
export function canImproveStat(
    progression: PlayerProgression,
    stat: PlayerStatKey,
    baseStats: BaseStats,
): boolean {
    return progression.skillPoints >= statUpgradeCost(progression, stat, baseStats);
}

/**
 * Spends the stat's current price on a permanent flat stat increase.
 *
 * An unaffordable purchase returns the progression untouched, so callers can
 * persist only when `improved` is true.
 */
export function improveStat(
    progression: PlayerProgression,
    stat: PlayerStatKey,
    baseStats: BaseStats,
): StatImprovement {
    const amount = statGain(stat);
    const cost = statUpgradeCost(progression, stat, baseStats);
    if (progression.skillPoints < cost) {
        return { progression, improved: false, stat, amount, cost };
    }

    return {
        progression: {
            ...progression,
            skillPoints: progression.skillPoints - cost,
            statBonuses: {
                ...progression.statBonuses,
                [stat]: (progression.statBonuses[stat] ?? 0) + amount,
            },
        },
        improved: true,
        stat,
        amount,
        cost,
    };
}

/** Total upgrades bought across every stat; used for Survival's boss minion conditions. */
export function progressionUpgradeCount(progression: PlayerProgression): number {
    let count = 0;
    for (const stat of PLAYER_STAT_ORDER) {
        const bonus = progression.statBonuses[stat] ?? 0;
        const gain = PLAYER_STAT_GAINS[stat];
        if (bonus > 0 && gain > 0) count += Math.max(0, Math.round(bonus / gain));
    }
    return count;
}

/**
 * The combat-stat overlay a character gets from its flat progression bonuses.
 *
 * The overlay carries the full authored values scaled by `startScale`, not just
 * the delta, so the encounter can merge it over the entity's base stats.
 * `startScale` is the campaign's opening fraction of the authored block
 * (`0.50`); Survival uses the default `1`, because its protagonist already
 * starts at the rolled stats. Bought flat `statBonuses` are added on top.
 * Accuracy, evasion and crit are intentionally not scaled: they are combat
 * modifiers, not the eight pool stats upgrades train.
 */
export function progressionStatOverlay(
    base: BaseStats,
    bonuses: PlayerStatBonuses = {},
    startScale = 1,
): Partial<CombatStats> {
    const scale = Number.isFinite(startScale) ? Math.max(0, startScale) : 1;
    const overlay: Partial<CombatStats> = {
        maxHp: Math.max(1, Math.round(base.hp * scale)),
        maxMana: Math.max(0, Math.round(base.mana * scale)),
        maxStamina: Math.max(0, Math.round(base.stamina * scale)),
        physicalAttack: Math.max(0, Math.round(base.physical_attack * scale)),
        magicalAttack: Math.max(0, Math.round(base.magical_attack * scale)),
        physicalDefense: Math.max(0, Math.round(base.physical_defense * scale)),
        magicalDefense: Math.max(0, Math.round(base.magical_defense * scale)),
        speed: Math.max(0, Math.round(base.speed * scale)),
    };

    for (const [key, amount] of Object.entries(bonuses)) {
        if (typeof amount !== 'number' || amount <= 0) continue;
        const stat = key as keyof CombatStats;
        const current = overlay[stat];
        if (typeof current === 'number') overlay[stat] = current + amount;
    }

    return overlay;
}

/** The flat stat bonuses as a combat-unit overlay. */
export function combatStatBonuses(bonuses: PlayerProgression['statBonuses']): Partial<CombatStats> {
    const overlay: Partial<CombatStats> = {};

    for (const stat of PLAYER_STAT_ORDER) {
        const amount = bonuses[stat] ?? 0;
        if (amount > 0) overlay[stat] = amount;
    }

    return overlay;
}

/** Experience a body of the given threat is worth; every body pays at least one. */
export function experienceForThreat(threat: number): number {
    return Math.max(1, Math.round(Math.max(0, threat) / PLAYER_XP_THREAT_DIVISOR));
}

/** Experience a combat stat block is worth. */
export function experienceForStats(stats: CombatStats): number {
    return experienceForThreat(threatScore({
        hp: stats.maxHp,
        physicalAttack: stats.physicalAttack,
        magicalAttack: stats.magicalAttack,
        physicalDefense: stats.physicalDefense,
        magicalDefense: stats.magicalDefense,
    }));
}

/**
 * Experience earned from every enemy left defeated on the field.
 *
 * Unlike the round purse, this counts the bodies actually killed: a slime that
 * split still pays for the slimes born from it, because those are bodies the
 * player had to defeat.
 */
export function defeatedEnemyExperience(state: CombatState): number {
    return state.units.reduce((total, unit) => (
        unit.side === 'enemies' && unit.status === 'defeated'
            ? total + experienceForStats(unit.stats)
            : total
    ), 0);
}

/**
 * Adds experience to the bar, consuming as many thresholds as it fills.
 *
 * The remainder carries, so a large award can earn several skill points at once
 * instead of wasting the overflow.
 */
export function gainExperience(progression: PlayerProgression, amount: number): ExperienceGain {
    const xpGained = Number.isFinite(amount) ? Math.max(0, Math.round(amount)) : 0;
    let xp = progression.xp + xpGained;
    let xpToNext = Math.max(1, progression.xpToNext);
    let skillPoints = progression.skillPoints;
    let skillPointsGained = 0;

    while (xp >= xpToNext) {
        xp -= xpToNext;
        skillPoints += 1;
        skillPointsGained += 1;
        xpToNext = xpThresholdAfter(xpToNext);
    }

    return {
        progression: { ...progression, xp, xpToNext, skillPoints },
        xpGained,
        skillPointsGained,
    };
}
