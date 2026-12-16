import { useState } from 'react';
import { motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { FolderIcon } from '../../assets/GalatimeIcon';
import { BackButton } from '../../components/common/BackButton';
import { playSfx } from '../../controllers/audioController';
import { focusNavAttributes } from '../../context/FocusNavigationContext';
import type { FocusNeighborMap } from '../../types/FocusNavigationType';

/**
 * Reveal of the folder shortcut: it starts tucked behind the label (shifted left, shrunk and
 * fully transparent) and slides out to its right, using the signature fast-start/silky-settle
 * ease shared by the rest of the title-menu chrome.
 */
const FOLDER_REVEAL_TRANSITION = { duration: 0.24, ease: [0.16, 1, 0.3, 1] as const };

/**
 * Grace period before the shortcut retracts. Without it the icon snaps away the instant the
 * pointer leaves the label, which reads as a glitch when the cursor merely drifts off the
 * title on its way somewhere else.
 */
const FOLDER_HIDE_DELAY = 0.6;

/** Same motion as the reveal, held back by {@link FOLDER_HIDE_DELAY}. */
const FOLDER_HIDE_TRANSITION = { ...FOLDER_REVEAL_TRANSITION, delay: FOLDER_HIDE_DELAY };

/** A shortcut beside the title that opens the OS folder a screen keeps its files in. */
export interface TitleMenuHeaderFolder {
    /** Accessible label and tooltip of the shortcut. */
    label: string;
    /** Opens the folder. The screen that owns the folder plays its own sound cue. */
    onOpen: () => void | Promise<void>;
}

interface TitleMenuHeaderProps {
    /** Header label. */
    title: string;
    /** The way back: the square at the leading edge and the `deny` control both call it. */
    onBack: () => void;
    /** Accessible label of the back square. Defaults to the shared "Back" copy. */
    backLabel?: string;
    /** Folder shortcut beside the title; left out by screens that keep no folder of their own. */
    folder?: TitleMenuHeaderFolder;
    /** Screen-specific arrow neighbours for the back square (merged with the folder's right path). */
    backFocusNeighbors?: FocusNeighborMap;
}

/**
 * The strip every title-menu page opens with: the way back on a square at the leading edge,
 * the title beside it, and a rule closing the strip underneath.
 *
 * A screen that keeps its files in an OS folder passes `folder`. Hovering the title, or
 * giving the shortcut keyboard focus, makes the folder icon emerge from behind the label and
 * settle to its right, where it becomes clickable. The shortcut therefore stays out of the
 * way until it is wanted, yet stays reachable without a mouse.
 */
export function TitleMenuHeader({ title, onBack, backLabel, folder, backFocusNeighbors }: TitleMenuHeaderProps) {
    const { t } = useTranslation('common');
    const [hovered, setHovered] = useState(false);
    const [focused, setFocused] = useState(false);
    const revealed = hovered || focused;

    return (
        <header className="flex shrink-0 items-center gap-3 border-b-game border-galatime-line px-2 pb-3">
            <BackButton
                label={backLabel ?? t('back')}
                onClick={onBack}
                focusId="title-menu-back"
                focusNeighbors={{ ...backFocusNeighbors, ...(folder ? { right: 'title-menu-folder' } : {}) }}
            />

            <div
                className="relative inline-flex items-center justify-center"
                onMouseEnter={() => setHovered(true)}
                onMouseLeave={() => setHovered(false)}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
            >
                <h1 className="relative z-10 pl-[0.18em] text-xl uppercase text-white sm:text-2xl">
                    {title}
                </h1>

                {folder && (
                    // Positioning shell: kept out of the layout flow so the label never shifts
                    // while the icon slides in. Its font-size mirrors the title's so the icon
                    // scales with it.
                    <div className="absolute left-full top-1/2 z-0 ml-1.5 -translate-y-1/2 text-xl sm:text-2xl">
                        <motion.button
                            type="button"
                            aria-label={folder.label}
                            title={folder.label}
                            onMouseEnter={() => playSfx('hover')}
                            onClick={() => void folder?.onOpen()}
                            {...focusNavAttributes({ id: 'title-menu-folder', neighbors: { left: 'title-menu-back' } })}
                            initial={false}
                            animate={revealed ? { opacity: 1, x: 0, scale: 1 } : { opacity: 0, x: -30, scale: 0.7 }}
                            transition={revealed ? FOLDER_REVEAL_TRANSITION : FOLDER_HIDE_TRANSITION}
                            className="flex items-center justify-center p-1 text-galatime-inkMuted transition-colors duration-300 ease-out hover:text-white focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-galatime-accent"
                            // Hidden means non-interactive too, otherwise an invisible button would
                            // swallow clicks aimed at the header.
                            style={{ pointerEvents: revealed ? 'auto' : 'none' }}
                        >
                            <FolderIcon />
                        </motion.button>
                    </div>
                )}
            </div>
        </header>
    );
}
