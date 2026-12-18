import type { GameSettings } from '../../../context/GameContext';
import type { SaveData } from '../../../services/saveService';
import type { AllyControl } from '../../../constants/AllyControlConstants';
import { flipDialogueTextSpeed } from '../../../constants/DialogueConstants';
import { createDefaultProgression } from '../../../constants/ProgressionConstants';
import { createUnchosenProtagonistData } from '../../../constants/ProtagonistConstants';
import { createDefaultSurvivalRun } from '../../../constants/SurvivalConstants';
import type { Difficulty } from '../../../constants/DifficultyConstants';
import { GAME_MODES, IMPLEMENTED_GAME_MODES, type GameMode } from '../../../constants/GameModeConstants';
import { resolveSeed } from '../../../utils/seedUtils';

/** The answers the New Game wizard collects for the save itself. */
export interface NewGameDraft {
  saveName: string;
  /** The seed exactly as typed; `toSaveData` resolves it to the stored number. */
  seedInput: string;
  gameMode: GameMode;
  difficulty: Difficulty;
  allyControl: AllyControl;
}

/** The parts of the current settings a new save starts from. */
export type NewGameDefaults = Pick<
  GameSettings,
  'difficulty' | 'allyControl'
>;

export type NewGameStepId =
  | 'mode'
  | 'difficulty'
  | 'tooltips'
  | 'allies'
  | 'presentation'
  | 'name';

/**
 * The steps a mode actually needs.
 *
 * The mode is asked first when more than one mode is implemented, then only the
 * questions its capabilities make meaningful: Story has no combat, so no
 * difficulty question and no fighting hint; Survival has no dialogue, so no
 * text speed or dialogue hint. The hint and presentation toggles write to the
 * machine-wide settings, not the save — they are asked here to remind the
 * player they exist. Ally control is asked whenever the mode configures it,
 * even if no allies exist yet.
 */
export function getNewGameSteps(mode: GameMode): readonly NewGameStepId[] {
  const capabilities = GAME_MODES[mode];
  const steps: NewGameStepId[] = IMPLEMENTED_GAME_MODES.length > 1 ? ['mode'] : [];

  if (capabilities.hasCombat) {
    steps.push('difficulty');
  }
  steps.push('tooltips');
  if (capabilities.configuresAllyControl) steps.push('allies');
  steps.push('presentation');
  steps.push('name');

  return steps;
}

export function createNewGameDraft(defaults: NewGameDefaults): NewGameDraft {
  return {
    saveName: '',
    // Optional: blank asks `resolveSeed` for a fresh random seed, so the field
    // starts empty and only fills when the player wants a known one.
    seedInput: '',
    // A new save starts on the first implemented mode; only an edit reopens a
    // different (possibly unimplemented) stored mode.
    gameMode: IMPLEMENTED_GAME_MODES[0],
    difficulty: defaults.difficulty,
    allyControl: defaults.allyControl,
  };
}

export function createDraftFromSave(save: SaveData): NewGameDraft {
  return withGameMode(
    {
      saveName: save.name,
      // The stored seed is already resolved; editing never changes it.
      seedInput: String(save.seed),
      gameMode: save.gameMode,
      difficulty: save.difficulty,
      allyControl: save.allyControl,
    },
    save.gameMode,
  );
}

/**
 * Changes the mode and clears the answers the new mode will never ask.
 *
 * Without this, switching Normal -> Story and back could silently carry a
 * difficulty the player never chose for the Story run into a combat save.
 */
export function withGameMode(draft: NewGameDraft, mode: GameMode): NewGameDraft {
  const capabilities = GAME_MODES[mode];

  return {
    ...draft,
    gameMode: mode,
    difficulty: capabilities.hasCombat ? draft.difficulty : 'normal',
    allyControl: capabilities.configuresAllyControl ? draft.allyControl : 'player',
  };
}

/** Whether the player may leave the given step. Only the name is required. */
export function canAdvanceNewGameStep(step: NewGameStepId, draft: NewGameDraft): boolean {
  if (step === 'name') return draft.saveName.trim().length > 0;
  return true;
}

/** The three bands the text-speed slider is labelled with in the review step. */
export type DialogueSpeedBand = 'fast' | 'normal' | 'slow';

export function getDialogueSpeedBand(msPerChar: number): DialogueSpeedBand {
  if (msPerChar <= 20) return 'fast';
  if (msPerChar <= 40) return 'normal';
  return 'slow';
}

/**
 * Converts the draft into the record written to the slot.
 *
 * `previous` supplies the original `createdAt`, so editing a save keeps its
 * place in time instead of pretending it was created again.
 */
export function toSaveData(draft: NewGameDraft, previous?: SaveData | null): SaveData {
  return {
    version: 1,
    name: draft.saveName.trim(),
    // Editing keeps the author's seed: letting it change mid-save would
    // reroll the current round's shelves and waves.
    seed: previous?.seed ?? resolveSeed(draft.seedInput),
    gameMode: draft.gameMode,
    difficulty: draft.difficulty,
    allyControl: draft.allyControl,
    survival: previous?.survival ?? createDefaultSurvivalRun(),
    // A new chronicle picks its elements on the first Survival screen; editing
    // setup must never reroll the protagonist.
    protagonist: previous?.protagonist ?? createUnchosenProtagonistData(),
    progression: previous?.progression ?? createDefaultProgression(),
    // Playtime accumulates while the chronicle is played; editing its setup
    // must never reset it.
    playtimeMs: previous?.playtimeMs ?? 0,
    createdAt: previous?.createdAt || new Date().toISOString(),
  };
}

/** A slider-space value (low = slow, high = fast) for the stored milliseconds. */
export function toSliderTextSpeed(msPerChar: number): number {
  return flipDialogueTextSpeed(msPerChar);
}

/** The stored milliseconds from a slider-space value. */
export function fromSliderTextSpeed(sliderValue: number): number {
  return flipDialogueTextSpeed(sliderValue);
}
