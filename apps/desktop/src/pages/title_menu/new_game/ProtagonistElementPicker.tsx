import { useTranslation } from 'react-i18next';
import { motion } from 'framer-motion';
import { ChevronDown, ElementIcon, UnknownIcon } from '../../../assets/GalatimeIcon';
import CommonButton from '../../../components/common/CommonButton';
import { getProtagonistElementChoices } from '../../../constants/ProtagonistConstants';
import { focusNavAttributes } from '../../../context/FocusNavigationContext';
import { usePrefersReducedMotion } from '../../../hooks/usePrefersReducedMotion';
import { getElementDataSync } from '../../../types/ElementDataType';
import type { ProtagonistData } from '../../../types/ProtagonistType';

interface ProtagonistElementPickerProps {
    value: ProtagonistData['elements'];
    onChange: (elements: ProtagonistData['elements']) => void;
    /** Heading override; defaults to the shared element-choice copy. */
    title?: string;
    description?: string;
    /** Prefix for the arrow buttons' focus-navigation ids. */
    focusIdPrefix?: string;
}

const SLOTS = [0, 1] as const;
/** The dial ring: the empty option first, then every selectable element. */
const ELEMENT_RING: ReadonlyArray<string | null> = [
    null,
    ...getProtagonistElementChoices().map((element) => element.id),
];

/**
 * Moves through the ring, skipping the element held by the other slot and
 * refusing to empty both slots at once.
 */
function stepElement(
    currentId: string | null,
    blockedId: string | null,
    delta: 1 | -1,
): string | null {
    const currentIndex = ELEMENT_RING.findIndex((id) => id === currentId);
    if (currentIndex < 0) return currentId;

    for (let step = 1; step <= ELEMENT_RING.length; step += 1) {
        const index = ((currentIndex + delta * step) % ELEMENT_RING.length + ELEMENT_RING.length) % ELEMENT_RING.length;
        const candidate = ELEMENT_RING[index];
        if (candidate !== null && candidate === blockedId) continue;
        if (candidate === null && blockedId === null) continue;
        return candidate;
    }

    return currentId;
}

/**
 * Two clock-style element dials. Each dial cycles the selectable elements and
 * the empty option up and down without repeating the other slot's element.
 */
export function ProtagonistElementPicker({
    value,
    onChange,
    title,
    description,
    focusIdPrefix = 'new-game-element',
}: ProtagonistElementPickerProps) {
    const { t } = useTranslation(['newGame']);
    const reducedMotion = usePrefersReducedMotion();

    const cycleSlot = (slot: 0 | 1, delta: 1 | -1) => {
        const otherId = slot === 0 ? value[1] : value[0];
        const nextId = stepElement(value[slot], otherId, delta);
        if (nextId === value[slot]) return;

        onChange(slot === 0 ? [nextId, value[1]] : [value[0], nextId]);
    };

    return (
        <div>
            <header className="mb-5 text-center">
                <h2 className="text-xl uppercase tracking-[0.12em] text-white sm:text-2xl">
                    {title ?? t('newGame.wizard.elements.title')}
                </h2>
                <p className="mx-auto mt-1 max-w-lg text-sm text-galatime-inkMuted">
                    {description ?? t('newGame.wizard.elements.description')}
                </p>
            </header>

            <div className="grid gap-4 sm:grid-cols-2 sm:gap-6">
                {SLOTS.map((slot) => {
                    const elementId = value[slot];
                    const element = elementId === null ? null : getElementDataSync(elementId);
                    const name = elementId === null
                        ? t('newGame.elements.none.name')
                        : t(`newGame.elements.${elementId}.name`, { defaultValue: element?.name ?? elementId });
                    const description = elementId === null
                        ? t('newGame.elements.none.description')
                        : t(`newGame.elements.${elementId}.description`, { defaultValue: element?.description ?? '' });

                    return (
                        <section
                            key={slot}
                            aria-label={t('newGame.wizard.elements.slot', { slot: slot + 1 })}
                            className="flex flex-col items-center border-game border-galatime-line bg-galatime-panelSunken px-4 py-5"
                        >
                            <span className="text-xs uppercase tracking-[0.18em] text-galatime-inkMuted">
                                {t('newGame.wizard.elements.slot', { slot: slot + 1 })}
                            </span>

                            <div className="mt-2 flex flex-col items-center">
                                <CommonButton
                                    variant="ghost"
                                    className="flex h-10 w-10 items-center justify-center"
                                    icon={<ChevronDown className="h-7 w-7 rotate-180" />}
                                    aria-label={t('newGame.wizard.elements.previous', { element: name })}
                                    onPress={() => cycleSlot(slot, -1)}
                                    {...focusNavAttributes({ id: `${focusIdPrefix}-${slot}-up` })}
                                />

                                <motion.div
                                    key={elementId ?? 'empty'}
                                    className="flex h-32 w-32 items-center justify-center"
                                    initial={reducedMotion ? false : { opacity: 0, y: -8 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    transition={{ duration: reducedMotion ? 0 : 0.18 }}
                                >
                                    {elementId === null ? (
                                        <span aria-hidden="true" className="flex h-full w-full items-center justify-center border-game border-dashed border-galatime-line bg-galatime-darkHover/30">
                                            <UnknownIcon className="h-16 w-16 text-galatime-line" />
                                        </span>
                                    ) : (
                                        <span aria-hidden="true" className="flex h-full w-full items-center justify-center">
                                            <ElementIcon id={elementId} className="h-full w-full" />
                                        </span>
                                    )}
                                </motion.div>

                                <CommonButton
                                    variant="ghost"
                                    className="flex h-10 w-10 items-center justify-center"
                                    icon={<ChevronDown className="h-7 w-7" />}
                                    aria-label={t('newGame.wizard.elements.next', { element: name })}
                                    onPress={() => cycleSlot(slot, 1)}
                                    {...focusNavAttributes({ id: `${focusIdPrefix}-${slot}-down` })}
                                />
                            </div>

                            <div className="mt-2 min-h-[4.5rem] text-center" aria-live="polite">
                                <div className="text-lg uppercase tracking-[0.1em] text-white">{name}</div>
                                <p className="mt-1 text-sm text-galatime-inkMuted">{description}</p>
                            </div>
                        </section>
                    );
                })}
            </div>
        </div>
    );
}
