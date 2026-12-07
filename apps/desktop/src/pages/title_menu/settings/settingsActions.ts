/**
 * Names the settings change that just happened, so the preview column can pick
 * the reaction authored for it in `data/settings/preview_dialogues.yaml`.
 *
 * The action ids are the contract with that file: adding a new actionable
 * setting means naming it here and listing it beside a reaction (or letting the
 * catch-all answer it). `null` means the change is not something the preview
 * comments on.
 */

import type { GameSettings } from '../../../context/GameContext';

/** The direction suffix shared by the sliders and their display toggle. */
function direction(next: number, previous: number): 'up' | 'down' {
    return next > previous ? 'up' : 'down';
}

/** The switch suffix for booleans, named as the YAML spells it. */
function toggle(next: boolean): 'on' | 'off' {
    return next ? 'on' : 'off';
}

/**
 * Compares two settings snapshots.
 *
 * One panel edit touches one nested object or one top-level flag, so the checks
 * run in the order the panels sit on the rail. A patch that changed nothing
 * readable returns `null`.
 */
export function detectSettingsAction(previous: GameSettings, next: GameSettings): string | null {
    if (previous.audio !== next.audio) {
        for (const channel of ['master', 'music', 'sfx', 'ambient'] as const) {
            if (previous.audio[channel] !== next.audio[channel]) {
                return `audio.${channel}.${direction(next.audio[channel], previous.audio[channel])}`;
            }
        }
    }

    if (previous.controls !== next.controls) return 'bindings';

    if (previous.display !== next.display) {
        if (previous.display.fullscreen !== next.display.fullscreen) {
            return `fullscreen.${toggle(next.display.fullscreen)}`;
        }
        if (previous.display.imageRendering !== next.display.imageRendering) return 'imageRendering';
        if (previous.display.renderScale !== next.display.renderScale) {
            return `renderScale.${direction(next.display.renderScale, previous.display.renderScale)}`;
        }
    }

    if (previous.language !== next.language) return 'language';

    if (previous.showNowPlayingMusic !== next.showNowPlayingMusic) {
        return `nowPlaying.${toggle(next.showNowPlayingMusic)}`;
    }

    if (previous.dialogueTextSpeed !== next.dialogueTextSpeed) return 'textSpeed';

    if (previous.fightingTooltipVisible !== next.fightingTooltipVisible) {
        return `fightingTips.${toggle(next.fightingTooltipVisible)}`;
    }
    if (previous.actionsTooltipVisible !== next.actionsTooltipVisible) {
        return `actionTips.${toggle(next.actionsTooltipVisible)}`;
    }
    if (previous.dialogueTooltipVisible !== next.dialogueTooltipVisible) {
        return `dialogueTips.${toggle(next.dialogueTooltipVisible)}`;
    }
    if (previous.combatAnimations !== next.combatAnimations) {
        return `combatAnimations.${toggle(next.combatAnimations)}`;
    }

    return null;
}
