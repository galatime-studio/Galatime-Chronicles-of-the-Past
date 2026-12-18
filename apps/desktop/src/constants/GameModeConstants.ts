/**
 * The three ways a chronicle can be played.
 *
 * The mode is chosen when a save is created and shapes the whole New Game setup:
 * the capabilities below decide which questions are worth asking at all. A mode
 * without combat must not ask for a difficulty or combat animations, and a mode
 * without dialogue must not ask for a text speed.
 *
 * Keep the capabilities and the questions in sync through `newGameFlowModel`, which
 * derives the step list from this table instead of hard-coding one per mode.
 *
 * `hasAllies` describes the mode at runtime; `configuresAllyControl` says whether
 * the setup asks who controls them. Survival fields recruited allies, so its
 * saved ally-control choice now governs who the player commands in a wave.
 *
 * `implemented` gates what the player can actually choose: Story and Normal have
 * no gameplay screen yet, so the New Game wizard only offers implemented modes.
 * Flip the flag when a mode's runtime lands.
 */
export const GAME_MODES = {
  story: {
    id: 'story',
    title: 'newGame.modes.story.title',
    description: 'newGame.modes.story.description',
    hasCombat: false,
    hasDialogue: true,
    hasExploration: true,
    hasAllies: false,
    configuresAllyControl: false,
    implemented: false,
  },
  normal: {
    id: 'normal',
    title: 'newGame.modes.normal.title',
    description: 'newGame.modes.normal.description',
    hasCombat: true,
    hasDialogue: true,
    hasExploration: true,
    hasAllies: true,
    configuresAllyControl: true,
    implemented: false,
  },
  survival: {
    id: 'survival',
    title: 'newGame.modes.survival.title',
    description: 'newGame.modes.survival.description',
    hasCombat: true,
    hasDialogue: false,
    hasExploration: false,
    hasAllies: true,
    configuresAllyControl: true,
    implemented: true,
  },
} as const;

export type GameMode = keyof typeof GAME_MODES;
export type GameModeItem = (typeof GAME_MODES)[GameMode];

/** Display order of the modes, from the most narrative to the most combat-focused. */
export const GAME_MODE_ORDER: readonly GameMode[] = ['story', 'normal', 'survival'];

/** The modes the player can create and play today, in display order. */
export const IMPLEMENTED_GAME_MODES: readonly GameMode[] = GAME_MODE_ORDER.filter(
  (mode) => GAME_MODES[mode].implemented,
);

/** Narrows an untrusted value, such as one read from a save file or settings JSON. */
export function isGameMode(value: unknown): value is GameMode {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(GAME_MODES, value);
}
