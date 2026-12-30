import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ReactNode } from 'react';
import type {
    DialogueCastEvent,
    DialogueDelivery,
    DialogueEndResult,
    DialogueSegment,
} from '../../../types/DialogueType';
import type { StateChange, WorldStateInput } from '../../../types/WorldStateType';
import { useControlListener, useGame, type ControlHandlers } from '../../../context/GameContext';
import { playSfx } from '../../../controllers/audioController';
import { useControlLabel } from '../../../hooks/useControlLabel';
import {
    useDialogueSession,
    type DialogueSessionSnapshot,
    type DialogueStatus,
} from '../../../hooks/useDialogueSession';
import { useElementWidth } from '../../../hooks/useElementWidth';
import { resolveVisibleCharacterCap } from '../../../services/dialogueCastService';
import { DIALOGUE_AUTO_CLOSE_HOLD_MS } from '../../../constants/DialogueConstants';
import GameDialogue, { type GameDialogueHandle } from './GameDialogue';
import DialogueSurface from './DialogueSurface';
import { DialogueChoiceList } from './DialogueChoiceList';
import { DialogueCastStage } from './DialogueCastStage';
import { DialoguePlayerInput } from './DialoguePlayerInput';
import {
    DialogueErrorPanel,
    DialogueLoadingPanel,
    DialogueResultPanel,
} from './DialogueStatusPanels';

/**
 * The dialogue box and everything it needs to mean something.
 *
 * `DialogueBox` owns the session, the input routing and the box itself: the
 * typewriter, pagination, advance keycap, choices, input prompt and status
 * panels. The stage is replaceable through `renderStage`, so a screen can keep
 * its own scenery around the cast while the text behaves exactly like a
 * conversation does. `DialogueView` is the full-window stage built on it.
 *
 * It is also the only part that talks to `dialogueController`, through
 * `useDialogueSession`. Nothing here writes narrative state: the state the
 * conversation produced is handed to `onFinished`.
 */

export interface DialogueBoxStageContext {
    /** The cast, already measured and rendered for the current step. */
    cast: ReactNode;
    /** What the conversation is doing right now. */
    status: DialogueStatus;
    /** How many characters the measured stage can fit at once. */
    maxVisibleCharacters: number;
}

/**
 * Who owns the controls while the box is running.
 *
 * - `modal`: the conversation owns every control (including `deny`) and mutes
 *   the screen underneath while a session exists. This is the full-window
 *   dialogue behaviour.
 * - `ambient`: the box only takes the advance and option controls while there
 *   is a line to drive. It never registers a modal layer and leaves `deny` to
 *   the host screen, so Back still leaves the page.
 */
export type DialogueBoxControlMode = 'modal' | 'ambient';

export interface DialogueBoxProps {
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
    /** Shown on the default stage while there is no conversation. */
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
    /**
     * Keeps the last line in the box after the conversation ends.
     *
     * Used by screens whose dialogue box is also a page caption: the line is
     * read, advanced to the end node, and stays on screen with no result panel
     * or advance keycap. The host restarts the box through `sessionKey`.
     */
    retainEndedLine?: boolean;
    /** Who owns the controls while the box is running. Default: `modal`. */
    controlMode?: DialogueBoxControlMode;
    /**
     * A DOM node that hosts the options instead of the stage overlay.
     *
     * When set, the choice list is portalled into that node (the host owns its
     * layout and scrolling). The stage stays clear for the cast, and `Control`
     * still drives selection from the box. `null` keeps the default overlay.
     */
    choiceContainer?: HTMLElement | null;
    /** How the options sit in their host. Default: `end` (stage style). */
    choiceAlign?: 'end' | 'stretch';
    /**
     * Replaces the default stage (background + cast + idleContent).
     *
     * The returned node fills the stage's inner absolute layer. `cast` is the
     * same `DialogueCastStage` the default stage draws, already sized for the
     * measured stage and highlighted for the current speaker.
     */
    renderStage?: (context: DialogueBoxStageContext) => ReactNode;
    className?: string;
    stageClassName?: string;
}

interface RetainedLine {
    speakerName: string;
    segments: DialogueSegment[];
    delivery: DialogueDelivery;
    speakerId: string | null;
    emotion: string | null;
}

const NO_EVENTS: DialogueCastEvent[] = [];
const NO_CHANGES: StateChange[] = [];
const NO_HANDLERS: ControlHandlers = {};

export function DialogueBox({
    dialogueId,
    worldState,
    sessionKey,
    textSpeed,
    reduceMotion = false,
    onSessionChange,
    onFinished,
    onExit,
    idleContent,
    holdEndSession = false,
    retainEndedLine = false,
    controlMode = 'modal',
    choiceContainer = null,
    choiceAlign = 'end',
    renderStage,
    className = '',
    stageClassName = '',
}: DialogueBoxProps) {
    const { registerModalLayer, gameState } = useGame();

    /**
     * What the line types at when the caller pinned no speed of its own: the
     * player's setting, so Settings → Game sets the tempo of every conversation.
     * `GameDialogue` still falls back to the default when neither is there.
     */
    const baseTextSpeed = textSpeed ?? gameState.settings.dialogueTextSpeed;

    const session = useDialogueSession({ reduceMotion });
    const dialogueRef = useRef<GameDialogueHandle>(null);
    const [selectedIndex, setSelectedIndex] = useState(0);

    /**
     * The stage box, measured so the cast fits it.
     *
     * How many characters stand on the stage and how large each of them is are
     * the same decision — see `DIALOGUE_SPRITE_MIN_HEIGHT_PX` — so the stage
     * has to be measured rather than assumed. It is the whole window in the game
     * and one column in the playground, and the render scale shrinks both, so
     * there is no constant that would be right in every one of those cases.
     */
    const stageRef = useRef<HTMLDivElement>(null);
    const stageWidth = useElementWidth(stageRef);
    const maxVisibleCharacters = resolveVisibleCharacterCap(stageWidth);

    const {
        status,
        sessionId,
        response,
        error,
        speakerName,
        segments,
        emotion,
        castCharacters,
        choices,
        result,
        start,
        advance,
        choose,
        interact,
        submit,
        reportTyping,
        finish,
    } = session;

    const node = response?.current_node ?? null;

    /**
     * The key that advances the conversation, as the cap names it.
     *
     * Resolved from the registry: a connected gamepad names its own face button (`A`,
     * `✕`, `B`), because that is what the player is holding; otherwise the keyboard
     * binding is spelled out, so the cap says `Space` instead of drawing a symbol the
     * player has to decode.
     */
    const advanceKeyLabel = useControlLabel('advance');

    /**
     * A question the game asks has no line to type, so it takes the place of
     * the box rather than sitting under it.
     */
    const inputRequest = node?.type === 'player_input' ? node.input_request : null;

    /**
     * The last line the player saw, kept for hosts that leave the box on screen
     * after the end node. A completed response carries no current node, so the
     * snapshot has to be taken while the line is still there.
     */
    const lastLineRef = useRef<RetainedLine | null>(null);

    if (node && segments.length > 0) {
        lastLineRef.current = {
            speakerName,
            segments,
            delivery: node.delivery ?? 'spoken',
            speakerId: node.speaker_id ?? null,
            emotion: node.emotion ?? null,
        };
    }

    const retainedLine = retainEndedLine && status === 'completed'
        ? lastLineRef.current
        : null;

    /**
     * Whether the box is drawn.
     *
     * A held staging node has no line and no speaker: it is the beat that lets an
     * entrance or an exit be watched. The box stays mounted and empty through it
     * rather than closing and giving its height back to the stage. Unmounting it
     * would grow the stage by the box's height and shrink it again on the next
     * line, and the cast would visibly resize on every beat.
     *
     * The error and result panels take the box's place, so a failed step never
     * leaves the last line sitting above its own error.
     */
    const showBox = retainedLine !== null || (
        status !== 'error'
        && status !== 'completed'
        && node !== null
        && inputRequest === null
    );

    const worldStateRef = useRef(worldState);
    worldStateRef.current = worldState;

    /**
     * Whether the node the player last saw was self-advancing.
     *
     * Kept in a ref because it is needed exactly when there is no node left: a
     * self-advancing line walks into the `end` node in the same step, so the
     * response that reports `completed` carries `current_node: null` and the
     * decision "should this close itself?" has to be remembered from before.
     */
    const lastNodeAutoAdvance = useRef(false);

    useEffect(() => {
        if (node) {
            lastNodeAutoAdvance.current = node.auto_advance;
        }
    }, [node]);

    // Starting is keyed on the id and the caller's key, so a re-render never
    // restarts a conversation that is already running.
    useEffect(() => {
        if (!dialogueId) {
            return;
        }

        void start(dialogueId, worldStateRef.current);
    }, [dialogueId, sessionKey, start]);

    // While a modal conversation is running it owns the controls: the screen
    // underneath must not also answer the same press. That is what keeps Escape
    // ending the dialogue instead of leaving the screen that hosts it.
    const isActive = status !== 'idle';
    const modal = controlMode === 'modal';

    useEffect(() => {
        if (!modal || !isActive) {
            return undefined;
        }

        return registerModalLayer();
    }, [modal, isActive, registerModalLayer]);

    useEffect(() => {
        onSessionChange?.({ status, sessionId, response, error });
    }, [onSessionChange, status, sessionId, response, error]);

    // A new set of options always starts on the first one.
    useEffect(() => {
        setSelectedIndex(0);
    }, [choices]);

    /**
     * One press means one action.
     *
     * A controller's south button is bound to both `confirm` and `advance`, and a
     * key shared by two controls fires both handlers, so a single press would
     * otherwise advance twice. The lock lifts on the next frame: it swallows the
     * duplicate produced by one press, not a genuine second one.
     */
    const inputLocked = useRef(false);

    const runOnce = useCallback((action: () => void) => {
        if (inputLocked.current) {
            return;
        }

        inputLocked.current = true;
        window.requestAnimationFrame(() => {
            inputLocked.current = false;
        });

        action();
    }, []);

    const closeSession = useCallback((reason: 'finished' | 'dismissed') => {
        const outcome = finish();

        if (reason === 'finished' && outcome) {
            onFinished?.(outcome);
            return;
        }

        onExit?.();
    }, [finish, onFinished, onExit]);

    const handleAdvance = useCallback(() => {
        runOnce(() => {
            switch (status) {
                case 'typing':
                    // The page is still appearing, so the press means "show me all
                    // of it" rather than "move on".
                    dialogueRef.current?.skipTyping();
                    return;

                case 'waiting_for_input':
                    advance();
                    return;

                case 'awaiting_answer':
                    // The game is asking something: the answer comes from the
                    // question panel, not from the advance control.
                    return;

                case 'showing_choices': {
                    const choice = choices[selectedIndex];
                    if (choice) {
                        choose(choice.choice_id);
                    }
                    return;
                }

                case 'completed':
                    // Held sessions belong to the caller's readout, and retained
                    // lines are page captions: neither has a panel to close.
                    if (!holdEndSession && !retainEndedLine) {
                        closeSession('finished');
                    }
                    return;

                default:
                    // `loading`, `processing_action`, `error` and `idle` all mean
                    // the surface is not taking input.
                    return;
            }
        });
    }, [
        runOnce,
        status,
        dialogueRef,
        advance,
        choices,
        selectedIndex,
        choose,
        closeSession,
        holdEndSession,
        retainEndedLine,
    ]);

    const moveSelection = useCallback((step: number) => {
        runOnce(() => {
            if (status !== 'showing_choices' || choices.length === 0) {
                return;
            }

            // Wraps, so a short list never traps the highlight at one end.
            const next = (selectedIndex + step + choices.length) % choices.length;

            if (next === selectedIndex) {
                return;
            }

            void playSfx('hover');
            setSelectedIndex(next);
        });
    }, [runOnce, status, choices.length, selectedIndex]);

    const advanceHandlers: ControlHandlers = {
        advance: handleAdvance,
        confirm: handleAdvance,
        up: () => moveSelection(-1),
        down: () => moveSelection(1),
    };

    const ambientActive = status === 'typing'
        || status === 'waiting_for_input'
        || status === 'showing_choices'
        || status === 'awaiting_answer'
        || status === 'processing_action';

    useControlListener(
        modal
            ? {
                ...advanceHandlers,
                deny: () => runOnce(() => closeSession('dismissed')),
            }
            : ambientActive ? advanceHandlers : NO_HANDLERS,
        { ignoreRepeat: true },
    );

    // A conversation that ran itself off the end of a self-advancing line is not
    // waiting for a click to dismiss the result panel either. Anything that
    // reached the ending from a line the player had to advance still waits.
    // A held or retained session waits forever: its end belongs to the caller.
    useEffect(() => {
        if (
            status !== 'completed'
            || !lastNodeAutoAdvance.current
            || holdEndSession
            || retainEndedLine
        ) {
            return undefined;
        }

        const timer = window.setTimeout(
            () => closeSession('finished'),
            DIALOGUE_AUTO_CLOSE_HOLD_MS,
        );

        return () => window.clearTimeout(timer);
    }, [status, closeSession, holdEndSession, retainEndedLine]);

    const liveSpeakerId = node?.type === 'line' || node?.type === 'choice'
        ? node.speaker_id ?? null
        : null;
    const liveSpeakerEmotion = node?.type === 'line' || node?.type === 'choice'
        ? emotion
        : null;
    const activeSpeakerId = retainedLine ? retainedLine.speakerId : liveSpeakerId;
    const activeSpeakerEmotion = retainedLine ? retainedLine.emotion : liveSpeakerEmotion;

    const cast = (
        <DialogueCastStage
            characters={castCharacters}
            castEvents={response?.cast_events ?? NO_EVENTS}
            speakerId={activeSpeakerId}
            speakerEmotion={activeSpeakerEmotion}
            reduceMotion={reduceMotion}
            maxVisibleCharacters={maxVisibleCharacters}
        />
    );

    const choiceList = status === 'showing_choices' ? (
        <DialogueChoiceList
            choices={choices}
            selectedIndex={selectedIndex}
            onHighlight={setSelectedIndex}
            onSelect={(choice) => choose(choice.choice_id)}
            align={choiceAlign}
        />
    ) : null;

    return (
        <>
        <DialogueSurface
            stageRef={stageRef}
            stageClassName={stageClassName}
            className={className}
            stageContent={renderStage ? renderStage({
                cast,
                status,
                maxVisibleCharacters,
            }) : (
                <>
                    {/*
                      No background artwork exists yet, so the stage is the game's own
                      background. Backgrounds belong to the scene system; a conversation
                      only draws the characters taking part in it.
                    */}
                    <div className="absolute inset-0 bg-galatime-background" />

                    {cast}

                    {/* Only while idle: once a conversation starts, the panels below take over. */}
                    {status === 'idle' && idleContent}
                </>
            )}
            stageOverlay={
                /*
                  The options float over the stage rather than sitting in the flow
                  above the box. In the flow they would shorten the stage to nothing
                  and take the cast with them, which is exactly the moment the player
                  wants to see who is talking to them. `z-20` puts them above every
                  character, whose layers live inside the isolated stage.
                */
                choiceContainer === null && choiceList && (
                    <div className="absolute inset-x-0 bottom-0 z-20 flex justify-end px-4 pb-1">
                        {choiceList}
                    </div>
                )
            }
        >
                {inputRequest && (
                    <DialoguePlayerInput
                        request={inputRequest}
                        onSubmit={submit}
                        disabled={status === 'processing_action'}
                        className="w-full"
                    />
                )}

                {showBox && (
                    <GameDialogue
                        ref={dialogueRef}
                        speakerName={retainedLine ? retainedLine.speakerName : speakerName}
                        segments={retainedLine ? retainedLine.segments : segments}
                        // The line's own voice: a thought has to stay soft even
                        // where a piece of it is bold, coloured or shouted.
                        delivery={retainedLine ? retainedLine.delivery : node?.delivery ?? 'spoken'}
                        textSpeed={baseTextSpeed}
                        // A choice node is answered by the list, not by the box.
                        showIndicator={retainedLine ? false : node?.next_action === 'continue'}
                        // A retained line is a resting caption: its keycap is gone.
                        advanceKeyLabel={retainedLine ? null : advanceKeyLabel}
                        // The line drives itself when the author said so; a choice
                        // node never does, which is why the backend reports false.
                        autoAdvance={retainedLine ? false : node?.auto_advance ?? false}
                        disabled={retainedLine
                            ? true
                            : status === 'processing_action' || status === 'loading'}
                        reduceMotion={reduceMotion}
                        onInteraction={retainedLine ? undefined : interact}
                        onAdvance={retainedLine ? undefined : advance}
                        onTypingChange={retainedLine ? undefined : reportTyping}
                    />
                )}

                {!showBox && status === 'loading' && <DialogueLoadingPanel />}

                {!showBox && status === 'error' && error && (
                    <DialogueErrorPanel
                        error={error}
                        onDismiss={() => closeSession('dismissed')}
                    />
                )}

                {!holdEndSession && !retainEndedLine && !showBox && status === 'completed' && (
                    <DialogueResultPanel
                        result={result}
                        changes={response?.state_changes ?? NO_CHANGES}
                        onClose={() => closeSession('finished')}
                    />
                )}
        </DialogueSurface>

        {choiceContainer !== null && choiceList && createPortal(choiceList, choiceContainer)}
        </>
    );
}

export default DialogueBox;
