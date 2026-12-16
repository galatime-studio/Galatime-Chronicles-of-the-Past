/**
 * Shuffled-bag randomness for the essential combat rolls.
 *
 * A fair coin flip produces clumps (three misses in a row at 85% accuracy),
 * which reads as anything but random to a player. A bag draws each outcome
 * without replacement until the deck is empty, then reshuffles: every card in a
 * `COMBAT_BAG_SIZE` deck still has the authored probability, but a long streak
 * cannot hide all the hits, and the result stays uniform over a full cycle.
 *
 * Decks are keyed per unit and per roll family (`hit`, `crit`, `variance`,
 * `power`), so one unit's hit deck never moves a target's or an ally's deck.
 * The bag only activates when the `CombatRandom` is bag-enabled (live fights
 * wrap their RNG in {@link createBaggedCombatRandom}); plain function RNGs used
 * by pure tests and previews keep their exact `random()` behaviour.
 */

import type { CombatRandom } from '../../types/CombatType';

/** Cards in one bag; also the granularity of the quantile values. */
export const COMBAT_BAG_SIZE = 100;

/** Essential roll families that draw from per-unit bags. */
export type CombatBagDeck = 'hit' | 'crit' | 'variance' | 'power';

/** Stable key for one unit's shuffled bag of a roll family. */
export function unitBagKey(ownerId: string | null | undefined, deck: CombatBagDeck): string {
    return `unit:${ownerId ?? 'global'}:${deck}`;
}

interface BagDeck {
    values: number[];
    cursor: number;
}

/** Shuffled quantile midpoints `(i + 0.5) / size` in `[0, 1)`. */
function shuffleDeck(random: CombatRandom): BagDeck {
    const values = Array.from(
        { length: COMBAT_BAG_SIZE },
        (_, index) => (index + 0.5) / COMBAT_BAG_SIZE,
    );

    for (let index = values.length - 1; index > 0; index -= 1) {
        const sample = Math.min(0.999999999999, Math.max(0, random()));
        const swap = Math.floor(sample * (index + 1));
        [values[index], values[swap]] = [values[swap], values[index]];
    }

    return { values, cursor: 0 };
}

/**
 * Wraps a base RNG with lazily-built per-key shuffled bags.
 *
 * Creating the wrapper starts a fresh set of decks, so each fight owns its
 * bags while the base stream continues deterministically from where it was.
 */
export function createBaggedCombatRandom(base: CombatRandom): CombatRandom {
    const decks = new Map<string, BagDeck>();

    const random = (() => base()) as CombatRandom;
    random.bagQuantile = (key: string): number => {
        let deck = decks.get(key);
        if (!deck || deck.cursor >= deck.values.length) {
            deck = shuffleDeck(base);
            decks.set(key, deck);
        }
        const quantile = deck.values[deck.cursor];
        deck.cursor += 1;
        return quantile;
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
