/**
 * Shuffled-bag randomness for the essential combat rolls.
 *
 * A fair coin flip produces clumps (three misses in a row at 85% accuracy),
 * which reads as anything but random to a player. A bag draws each outcome
 * without replacement until the deck is empty, then reshuffles: every card in a
 * deck still has the authored probability, but a long streak cannot hide all
 * the hits, and the result stays uniform over a full cycle.
 *
 * Chance bags use the smallest denominator of the probability fraction: an 80%
 * roll becomes a 5-card deck (4 hits, 1 miss), an 85% roll a 20-card deck (17
 * hits, 3 misses), and only fractions that do not reduce (37%) keep a 100-card
 * deck. Continuous quantile bags (`variance`, `power`) keep
 * {@link COMBAT_BAG_SIZE} points.
 *
 * Decks are keyed per unit and per roll family (`hit`, `crit`, `variance`,
 * `power`), with chance decks also carrying their reduced fraction, so one
 * unit's hit deck never moves a target's or an ally's deck. The bag only
 * activates when the `CombatRandom` is bag-enabled (live fights wrap their RNG
 * in {@link createBaggedCombatRandom}); plain function RNGs used by pure tests
 * and previews keep their exact `random()` behaviour.
 */

import type { CombatRandom } from '../../types/CombatType';

/** Cards in a continuous quantile bag; also the cap for chance denominators. */
export const COMBAT_BAG_SIZE = 100;

/** Largest denominator used when approximating a percentage chance. */
export const MAX_CHANCE_BAG_DENOMINATOR = COMBAT_BAG_SIZE;

/** Essential roll families that draw from per-unit bags. */
export type CombatBagDeck = 'hit' | 'crit' | 'variance' | 'power';

/** A percentage chance as a reduced `numerator / denominator` probability. */
export interface CombatChanceFraction {
    numerator: number;
    denominator: number;
}

/** Stable key for one unit's shuffled bag of a roll family. */
export function unitBagKey(ownerId: string | null | undefined, deck: CombatBagDeck): string {
    return `unit:${ownerId ?? 'global'}:${deck}`;
}

interface BagDeck<T> {
    values: T[];
    cursor: number;
}

/**
 * Reduced fraction closest to a percentage chance, with the smallest
 * denominator up to {@link MAX_CHANCE_BAG_DENOMINATOR}.
 *
 * Integer percentages reduce exactly (`20%` → `1/5`, `85%` → `17/20`); a
 * fractional chance such as `83.33%` lands on `5/6` when that denominator is
 * small and stays within the 100-card granularity otherwise.
 */
export function chanceFraction(chance: number): CombatChanceFraction {
    if (!Number.isFinite(chance) || chance <= 0) return { numerator: 0, denominator: 1 };
    if (chance >= 100) return { numerator: 1, denominator: 1 };

    const probability = chance / 100;
    let bestNumerator = 0;
    let bestDenominator = 1;
    let bestError = Number.POSITIVE_INFINITY;

    for (let denominator = 1; denominator <= MAX_CHANCE_BAG_DENOMINATOR; denominator += 1) {
        const numerator = Math.round(probability * denominator);
        const error = Math.abs(numerator / denominator - probability);
        if (error < bestError - 1e-12) {
            bestNumerator = numerator;
            bestDenominator = denominator;
            bestError = error;
            if (error < 1e-12) break;
        }
    }

    return { numerator: bestNumerator, denominator: bestDenominator };
}

function shuffleValues<T>(values: T[], random: CombatRandom): BagDeck<T> {
    for (let index = values.length - 1; index > 0; index -= 1) {
        const sample = Math.min(0.999999999999, Math.max(0, random()));
        const swap = Math.floor(sample * (index + 1));
        [values[index], values[swap]] = [values[swap], values[index]];
    }

    return { values, cursor: 0 };
}

/** Shuffled quantile midpoints `(i + 0.5) / COMBAT_BAG_SIZE` in `[0, 1)`. */
function shuffleQuantileDeck(random: CombatRandom): BagDeck<number> {
    return shuffleValues(
        Array.from(
            { length: COMBAT_BAG_SIZE },
            (_, index) => (index + 0.5) / COMBAT_BAG_SIZE,
        ),
        random,
    );
}

/** Shuffled binary deck holding exactly `numerator` true cards. */
function shuffleChanceDeck(
    random: CombatRandom,
    numerator: number,
    denominator: number,
): BagDeck<boolean> {
    return shuffleValues(
        Array.from({ length: denominator }, (_, index) => index < numerator),
        random,
    );
}

/**
 * Wraps a base RNG with lazily-built per-key shuffled bags.
 *
 * Creating the wrapper starts a fresh set of decks, so each fight owns its
 * bags while the base stream continues deterministically from where it was.
 */
export function createBaggedCombatRandom(base: CombatRandom): CombatRandom {
    const quantileDecks = new Map<string, BagDeck<number>>();
    const chanceDecks = new Map<string, BagDeck<boolean>>();

    const random = (() => base()) as CombatRandom;
    random.bagQuantile = (key: string): number => {
        let deck = quantileDecks.get(key);
        if (!deck || deck.cursor >= deck.values.length) {
            deck = shuffleQuantileDeck(base);
            quantileDecks.set(key, deck);
        }
        const quantile = deck.values[deck.cursor];
        deck.cursor += 1;
        return quantile;
    };
    random.bagChance = (key: string, chance: number): boolean => {
        const { numerator, denominator } = chanceFraction(chance);
        if (numerator <= 0) return false;
        if (numerator >= denominator) return true;

        const deckKey = `${key}:${numerator}/${denominator}`;
        let deck = chanceDecks.get(deckKey);
        if (!deck || deck.cursor >= deck.values.length) {
            deck = shuffleChanceDeck(base, numerator, denominator);
            chanceDecks.set(deckKey, deck);
        }
        const outcome = deck.values[deck.cursor];
        deck.cursor += 1;
        return outcome;
    };

    return random;
}

/**
 * Draws one quantile from the keyed bag when the RNG supports it.
 *
 * Plain RNGs (unit tests, deterministic helpers) fall through to `random()`,
 * keeping direct calls to the damage chain unchanged.
 */
export function drawBagQuantile(random: CombatRandom, key?: string): number {
    if (key && typeof random.bagQuantile === 'function') return random.bagQuantile(key);
    return random();
}
