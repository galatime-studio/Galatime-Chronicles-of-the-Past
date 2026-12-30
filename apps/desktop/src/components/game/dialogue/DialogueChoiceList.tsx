import { motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import type { DialogueChoiceView } from '../../../types/DialogueType';
import { playSfx } from '../../../controllers/audioController';
import {
    DIALOGUE_CHOICE_CONTAINER_VARIANTS,
    DIALOGUE_CHOICE_ITEM_VARIANTS,
} from '../../../constants/DialogueAnimationConstants';
import { DIALOGUE_CHOICE_STACK_GAP_CLASS } from '../../../constants/DialogueConstants';
import { DialogueFrame } from '../../common/DialogueFrame';

/**
 * The options of a `choice` node.
 *
 * It sits outside the dialogue box on purpose: the box belongs to whoever is
 * speaking, and the options belong to the player, so keeping them apart makes it
 * obvious at a glance which half of the screen is waiting for a decision.
 *
 * The list renders whatever the backend sent and never filters: an option the
 * backend marked unavailable is still shown, because "you cannot say that yet"
 * is information the player needs. Only `visible_if` failures are absent, and
 * those the backend already removed.
 */

export interface DialogueChoiceListProps {
    choices: DialogueChoiceView[];
    /** Index into `choices` of the highlighted option. */
    selectedIndex: number;
    /** The pointer or keyboard moved onto another option. */
    onHighlight: (index: number) => void;
    onSelect: (choice: DialogueChoiceView) => void;
    /** True while a step is in flight, so a second pick cannot be queued. */
    disabled?: boolean;
    /**
     * How the chips sit in their host. `end` (default) hugs the right edge as
     * the stage overlay; `stretch` makes each chip a full-width row, for a host
     * that gives the options their own panel.
     */
    align?: 'end' | 'stretch';
    className?: string;
}

export function DialogueChoiceList({
    choices,
    selectedIndex,
    onHighlight,
    onSelect,
    disabled = false,
    align = 'end',
    className = '',
}: DialogueChoiceListProps) {
    const { t } = useTranslation('dialogue');

    if (choices.length === 0) {
        return null;
    }

    return (
        <motion.div
            role="group"
            aria-label={t('dialogue.choicesHint')}
            variants={DIALOGUE_CHOICE_CONTAINER_VARIANTS}
            initial="hidden"
            animate="visible"
            className={`flex flex-col ${align === 'stretch' ? 'items-stretch' : 'items-end'} ${DIALOGUE_CHOICE_STACK_GAP_CLASS} ${className}`}
        >
            {choices.map((choice, index) => {
                const isSelected = index === selectedIndex;
                const isLocked = !choice.enabled;

                // The reason is only worth showing on the highlighted option:
                // printing it under every locked option turns the list into a wall.
                const showReason = isLocked && isSelected && Boolean(choice.disabled_reason);

                return (
                    <motion.div
                        key={choice.choice_id}
                        variants={DIALOGUE_CHOICE_ITEM_VARIANTS}
                        // The wrapper takes the entrance motion and keeps the chip on the
                        // list's right edge; the selected shift lives on the button, so the
                        // column never reflows and framer-motion never fights it.
                        className={`flex ${align === 'stretch' ? 'w-full' : 'justify-end'}`}
                    >
                        <button
                            type="button"
                            // Not `disabled`: a locked option must stay reachable so the
                            // player can find out why it is locked, which is exactly what
                            // a disabled button would hide from them.
                            aria-disabled={isLocked || disabled}
                            onMouseEnter={() => {
                                if (disabled) {
                                    return;
                                }

                                if (!isLocked) {
                                    void playSfx('hover');
                                }

                                onHighlight(index);
                            }}
                            onFocus={() => {
                                if (!disabled) {
                                    onHighlight(index);
                                }
                            }}
                            onClick={(event) => {
                                event.stopPropagation();

                                if (disabled) {
                                    return;
                                }

                                if (isLocked) {
                                    void playSfx('denied');
                                    return;
                                }

                                void playSfx('click');
                                onSelect(choice);
                            }}
                            // Options are the one thing here that is genuinely pressable,
                            // so they carry the pointer cursor themselves â€” the dialogue
                            // box deliberately does not hand it down to its prose.
                            //
                            // The selected chip steps left, towards the stage: the frame
                            // says which one the pointer is on, and the movement says it
                            // again without the list changing size.
                            className={`dialogue-surface relative flex items-center justify-end gap-2 px-6 py-4 text-right transition duration-300 ease-out ${
                                align === 'stretch' ? 'w-full' : ''
                            } ${
                                isSelected ? '-translate-x-3' : ''
                            } ${
                                isLocked || disabled
                                    ? 'cursor-not-allowed text-galatime-lineStrong'
                                    : isSelected
                                        ? 'cursor-pointer text-white'
                                        : 'cursor-pointer text-galatime-inkMuted hover:text-white'
                            }`}
                        >
                            {/*
                              The dialogue panel drawn small: the same hairline frame and
                              corner brackets, at the compact inset, so an option reads as a
                              piece of the same surface without the margin swallowing it.
                            */}
                            <DialogueFrame
                                cornerSize="sm"
                                inset="compact"
                                className={`transition-opacity duration-300 ${isSelected ? 'opacity-100' : 'opacity-0'}`}
                            />

                            <span className="flex flex-col items-end">
                                <span className="text-xs font-custom">{choice.text}</span>

                                {showReason && (
                                    <span className="text-xs text-galatime-inkFaint">
                                        {choice.disabled_reason}
                                    </span>
                                )}
                            </span>
                        </button>
                    </motion.div>
                );
            })}
        </motion.div>
    );
}

export default DialogueChoiceList;
