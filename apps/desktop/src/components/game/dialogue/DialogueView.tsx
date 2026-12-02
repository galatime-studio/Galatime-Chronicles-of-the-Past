import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { DialogueCastEvent, DialogueEndResult } from '../../../types/DialogueType';
import type { StateChange, WorldStateInput } from '../../../types/WorldStateType';
import { useControlListener, useGame } from '../../../context/GameContext';
import { playSfx } from '../../../controllers/audioController';
import { formatControlKey } from '../../../utils/controlUtils';
import { getGamepadButtonLabel } from '../../../utils/gamepadUtils';
import {
    useDialogueSession,
    type DialogueSessionSnapshot,
} from '../../../hooks/useDialogueSession';
import { useElementWidth } from '../../../hooks/useElementWidth';
import { resolveVisibleCharacterCap } from '../../../services/dialogueCastService';
import { DIALOGUE_AUTO_CLOSE_HOLD_MS } from '../../../constants/DialogueConstants';
import GameDialogue, { type GameDialogueHandle } from './GameDialogue';
import { DialogueChoiceList } from './DialogueChoiceList';
import { DialogueCastStage } from './DialogueCastStage';
import { DialoguePlayerInput } from './DialoguePlayerInput';
import {
    DialogueErrorPanel,
    DialogueLoadingPanel,
    DialogueResultPanel,
} from './DialogueStatusPanels';

/**
 * The dialogue surface: the stage, the cast, the options and the box.
 *
 * It is the only part of the frontend that decides what an input means, because
 * the meaning changes with the state — one press finishes a page, turns a page,
 * confirms a choice, or closes the conversation. Everything below it draws; this
 * is where the routing happens.
 *
 * It is also the only part that talks to `dialogueController`, through
 * `useDialogueSession`. Nothing here writes narrative state: the state the
 * conversation produced is handed to `onFinished`.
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

const NO_EVENTS: DialogueCastEvent[] = [];
const NO_CHANGES: StateChange[] = [];

export function DialogueView({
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
    className = '',
    stageClassName = '',
}: DialogueViewProps) {
    const { registerModalLayer, gameState, controls, gamepad } = useGame();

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
     * A connected gamepad names its own face button (`A`, `✕`, `B`), because that
     * is what the player is holding. Otherwise the keyboard binding is spelled out,
     * so the cap says `Space` instead of drawing a symbol the player has to decode.
     */
    const advanceKeyLabel = useMemo(() => {
        const padButton = controls.advance?.gamepad?.[0];

        if (gamepad && padButton) {
            return getGamepadButtonLabel(padButton, gamepad.family);
        }

        const keyboardCode = controls.advance?.keyboard?.[0];

        return keyboardCode ? formatControlKey(keyboardCode) : null;
    }, [controls.advance, gamepad]);

    /**
     * A question the game asks has no line to type, so it takes the place of
     * the box rather than sitting under it.
     */
    const inputRequest = node?.type === 'player_input' ? node.input_request : null;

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
    const showBox = status !== 'error'
        && status !== 'completed'
        && node !== null
        && inputRequest === null;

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

    // While a conversation is running it owns the controls: the screen underneath
    // must not also answer the same press. That is what keeps Escape ending the
    // dialogue instead of leaving the screen that hosts it.
    const isActive = status !== 'idle';

    useEffect(() => {
        if (!isActive) {
            return undefined;
        }

        return registerModalLayer();
    }, [isActive, registerModalLayer]);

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
                    // Held sessions belong to the caller's readout: there is no
                    // panel to close and nothing to leave yet.
                    if (!holdEndSession) {
                        closeSession('finished');
                    }
                    return;

                default:
                    // `loading`, `processing_action`, `error` and `idle` all mean
                    // the surface is not taking input.
                    return;
            }
        });
    }, [runOnce, status, dialogueRef, advance, choices, selectedIndex, choose, closeSession, holdEndSession]);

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

    useControlListener({
        advance: handleAdvance,
        confirm: handleAdvance,
        up: () => moveSelection(-1),
        down: () => moveSelection(1),
        deny: () => runOnce(() => closeSession('dismissed')),
    }, { ignoreRepeat: true });

    // A conversation that ran itself off the end of a self-advancing line is not
    // waiting for a click to dismiss the result panel either. Anything that
    // reached the ending from a line the player had to advance still waits.
    // A held session waits forever: its end is the readout's to report, so the
    // closing hold never runs.
    useEffect(() => {
        if (status !== 'completed' || !lastNodeAutoAdvance.current || holdEndSession) {
            return undefined;
        }

        const timer = window.setTimeout(
            () => closeSession('finished'),
            DIALOGUE_AUTO_CLOSE_HOLD_MS,
        );

        return () => window.clearTimeout(timer);
    }, [status, closeSession, holdEndSession]);

    return (
        <div className={`relative flex flex-col overflow-hidden bg-galatime-background ${className}`}>
            {/*
              Stage. The cast stands here, and the box overlays its lower edge.

              `z-0 isolate` makes the stage its own stacking context, so the layers
              the cast gives its characters stay inside it and can never outrank the
              box below. The clip is on the inner frame rather than on the stage, so
              the artwork is cut off at the stage's edges while the options — which
              grow upwards from the box and may be taller than the stage — are not.
            */}
            <div ref={stageRef} className={`relative isolate z-0 min-h-0 flex-1 ${stageClassName}`}>
                <div className="absolute inset-0 overflow-hidden">
                    {/*
                      No background artwork exists yet, so the stage is the game's own
                      background. Backgrounds belong to the scene system; a conversation
                      only draws the characters taking part in it.
                    */}
                    <div className="absolute inset-0 bg-galatime-background" />

                    <DialogueCastStage
                        characters={castCharacters}
                        castEvents={response?.cast_events ?? NO_EVENTS}
                        speakerId={node?.speaker_id ?? null}
                        speakerEmotion={emotion}
                        reduceMotion={reduceMotion}
                        maxVisibleCharacters={maxVisibleCharacters}
                    />

                    {/* Only while idle: once a conversation starts, the panels below take over. */}
                    {status === 'idle' && idleContent}
                </div>

                {/*
                  The options float over the stage rather than sitting in the flow
                  above the box. In the flow they would shorten the stage to nothing
                  and take the cast with them, which is exactly the moment the player
                  wants to see who is talking to them. `z-20` puts them above every
                  character, whose layers live inside the isolated stage.
                */}
                {status === 'showing_choices' && (
                    <div className="absolute inset-x-0 bottom-0 z-20 flex justify-end px-4 pb-1">
                        <DialogueChoiceList
                            choices={choices}
                            selectedIndex={selectedIndex}
                            onHighlight={setSelectedIndex}
                            onSelect={(choice) => choose(choice.choice_id)}
                        />
                    </div>
                )}
            </div>

            {/*
              The box, and the panels that replace it.

              The right inset is wider than the left so the advance key badge —
              which straddles the frame's right edge and hangs half of its width
              past the panel — stays inside the bar instead of being cut off by
              the surface's clip.
            */}
            <div className="relative z-10 flex shrink-0 flex-col items-end pl-4 pr-8 pb-4">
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
                        speakerName={speakerName}
                        segments={segments}
                        // The line's own voice: a thought has to stay soft even
                        // where a piece of it is bold, coloured or shouted.
                        delivery={node?.delivery ?? 'spoken'}
                        textSpeed={baseTextSpeed}
                        // A choice node is answered by the list, not by the box.
                        showIndicator={node?.next_action === 'continue'}
                        advanceKeyLabel={advanceKeyLabel}
                        // The line drives itself when the author said so; a choice
                        // node never does, which is why the backend reports false.
                        autoAdvance={node?.auto_advance ?? false}
                        disabled={status === 'processing_action' || status === 'loading'}
                        reduceMotion={reduceMotion}
                        onInteraction={interact}
                        onAdvance={advance}
                        onTypingChange={reportTyping}
                    />
                )}

                {!showBox && status === 'loading' && <DialogueLoadingPanel />}

                {!showBox && status === 'error' && error && (
                    <DialogueErrorPanel
                        error={error}
                        onDismiss={() => closeSession('dismissed')}
                    />
                )}

                {!holdEndSession && !showBox && status === 'completed' && (
                    <DialogueResultPanel
                        result={result}
                        changes={response?.state_changes ?? NO_CHANGES}
                        onClose={() => closeSession('finished')}
                    />
                )}
            </div>
        </div>
    );
}

export default DialogueView;
