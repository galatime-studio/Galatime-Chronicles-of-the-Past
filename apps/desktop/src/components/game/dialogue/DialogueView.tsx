import type { ReactNode } from 'react';
import type { DialogueEndResult } from '../../../types/DialogueType';
import type { WorldStateInput } from '../../../types/WorldStateType';
import type { DialogueSessionSnapshot } from '../../../hooks/useDialogueSession';
import { DialogueBox } from './DialogueBox';

/**
 * The full-window dialogue surface: the stage, the cast, the options and the box.
 *
 * Everything that decides what an input means — and every state the box can be
 * in — lives in `DialogueBox`. This wrapper supplies the conversation's default
 * stage: the game background, the measured cast and optional idle content.
 */

export interface DialogueViewProps {
    /** Dialogue to run. `null` leaves the surface idle. */
    dialogueId: string | null;
    /**
     * What the conversation may read.
     *
     * Read when a conversation starts, never on render — passing an inline object
     * must not restart the dialogue. Use `sessionKey` to restart deliberately.
     */
    worldState?: WorldStateInput;
    /** Changing this starts the conversation again, even for the same id. */
    sessionKey?: string | number;
    textSpeed?: number;
    /** Reveals text instantly and skips entrance travel. */
    reduceMotion?: boolean;
    /** Reports the session state so tooling can render its own readout. */
    onSessionChange?: (snapshot: DialogueSessionSnapshot) => void;
    /** The conversation ended and was closed; the caller gets the state to keep. */
    onFinished?: (result: DialogueEndResult) => void;
    /** The conversation was dismissed before it ended. */
    onExit?: () => void;
    /** Shown on the stage while there is no conversation. */
    idleContent?: ReactNode;
    /**
     * Holds the ended conversation open instead of closing it.
     *
     * The box's result panel is the *player's* ending: it announces the
     * outcome and closes the conversation behind a Close button. Tooling that
     * reports the end in a readout of its own (through `onSessionChange`)
     * wants the session to stay on `completed` instead — so with this on the
     * surface draws no result panel, ignores the press that would close it,
     * and skips the auto-close hold. Escape still leaves through `onExit`.
     */
    holdEndSession?: boolean;
    className?: string;
    stageClassName?: string;
}

export function DialogueView(props: DialogueViewProps) {
    return <DialogueBox {...props} />;
}

export default DialogueView;
