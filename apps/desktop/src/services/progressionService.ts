/**
 * Experience and skill points.
 *
 * A defeated enemy is worth experience proportional to the threat it carried in
 * the fight, using the same reading Survival prices its waves with. Experience
 * fills a bar; when the bar fills it resets, the player earns one skill point,
 * and the bar's limit grows.
 */

import {
    PLAYER_LEVEL_STAT_GROWTH,
    PLAYER_STAT_COST,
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

/** What one skill point bought. */
export interface StatImprovement {
    /** The progression after the purchase. */
    progression: PlayerProgression;
    /** Whether a skill point was actually spent. */
    improved: boolean;
    /** The stat raised. */
    stat: PlayerStatKey;
    /** How much the stat rose. */
    amount: number;
}

/** What one whole-level purchase did. */
export interface LevelImprovement {
    /** The progression after the purchase. */
    progression: PlayerProgression;
    /** Whether a skill point was actually spent. */
    improved: boolean;
    /** The level reached; unchanged when the purchase was refused. */
    level: number;
}

/** How much one skill point raises the given stat. */
export function statGain(stat: PlayerStatKey): number {
    return PLAYER_STAT_GAINS[stat];
}

/** Whether the player has a skill point to spend. */
export function canImproveStat(progression: PlayerProgression): boolean {
    return progression.skillPoints >= PLAYER_STAT_COST;
}

/**
 * Spends one skill point on a permanent stat increase.
 *
 * An unaffordable purchase returns the progression untouched, so callers can
 * persist only when `improved` is true.
 */
export function improveStat(progression: PlayerProgression, stat: PlayerStatKey): StatImprovement {
    const amount = statGain(stat);
    if (!canImproveStat(progression)) {
        return { progression, improved: false, stat, amount };
    }

    return {
        progression: {
            ...progression,
            skillPoints: progression.skillPoints - PLAYER_STAT_COST,
            statBonuses: {
                ...progression.statBonuses,
                [stat]: (progression.statBonuses[stat] ?? 0) + amount,
            },
        },
        improved: true,
        stat,
        amount,
    };
}

/**
 * Spends one skill point on a whole level.
 *
 * A level is the progression unit the player chooses instead of a skill: it
 * raises every authored stat by the growth configured for the calling mode
 * (campaign uses `PLAYER_LEVEL_STAT_GROWTH`, Survival its own), so the curve
 * cannot drift into a health-only build. The refusal path mirrors `improveStat`.
 */
export function improveLevel(progression: PlayerProgression): LevelImprovement {
    if (!canImproveStat(progression)) {
        return { progression, improved: false, level: progression.level };
    }

    const level = progression.level + 1;
    return {
        progression: {
            ...progression,
            skillPoints: progression.skillPoints - PLAYER_STAT_COST,
            level,
        },
        improved: true,
        level,
    };
}

/**
 * The combat-stat overlay a character gets from its progression level.
 *
 * The overlay carries the full authored values scaled by the level, not just
 * the delta, so the encounter can merge it over the entity's base stats.
 * `startScale` is the campaign's opening fraction of the authored block
 * (`0.50`); Survival uses the default `1`, because its protagonist already
 * starts at the authored stats. At `startScale = 0.50` level 20 reaches the
 * authored block exactly; the first of the four bosses is fought at level five
 * (62.5%). Legacy flat `statBonuses` from old saves are added on
 * top. `levelGrowth` defaults to the campaign's `PLAYER_LEVEL_STAT_GROWTH`;
 * Survival passes its own steeper growth. Accuracy, evasion and crit are
 * intentionally not scaled: they are combat modifiers, not the eight pool stats
 * a level trains.
 */
export function levelStatOverlay(
    base: BaseStats,
    level: number,
    bonuses: PlayerStatBonuses = {},
    startScale = 1,
    levelGrowth = PLAYER_LEVEL_STAT_GROWTH,
): Partial<CombatStats> {
    const growth = Number.isFinite(levelGrowth) ? Math.max(0, levelGrowth) : PLAYER_LEVEL_STAT_GROWTH;
    const factor = Math.max(0, startScale + Math.max(0, level) * growth);
    const overlay: Partial<CombatStats> = {
        maxHp: Math.max(1, Math.round(base.hp * factor)),
        maxMana: Math.max(0, Math.round(base.mana * factor)),
        maxStamina: Math.max(0, Math.round(base.stamina * factor)),
        physicalAttack: Math.max(0, Math.round(base.physical_attack * factor)),
        magicalAttack: Math.max(0, Math.round(base.magical_attack * factor)),
        physicalDefense: Math.max(0, Math.round(base.physical_defense * factor)),
        magicalDefense: Math.max(0, Math.round(base.magical_defense * factor)),
        speed: Math.max(0, Math.round(base.speed * factor)),
    };

    for (const [key, amount] of Object.entries(bonuses)) {
        if (typeof amount !== 'number' || amount <= 0) continue;
        const stat = key as keyof CombatStats;
        const current = overlay[stat];
        if (typeof current === 'number') overlay[stat] = current + amount;
    }

    return overlay;
}

/**
 * The legacy flat stat increases as a combat-unit overlay.
 *
 * `PlayerStatKey` uses the same names as the matching `CombatStats` fields, so
 * the overlay is the bonuses themselves; only positive entries are carried.
 * New levels use {@link levelStatOverlay} instead.
 */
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
