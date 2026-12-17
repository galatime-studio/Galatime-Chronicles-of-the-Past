import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import CommonButton from '@/components/common/CommonButton';
import {
    getProtagonistElementChoices,
    isProtagonistElementSelection,
} from '@/constants/ProtagonistConstants';
import type { ProtagonistElements } from '@/types/ProtagonistType';
import { ProtagonistElementPicker } from '../new_game/ProtagonistElementPicker';

interface SurvivalElementChoiceProps {
    initialElements?: ProtagonistElements;
    onConfirm: (elements: ProtagonistElements) => void;
}

const INITIAL_ELEMENT_CHOICE: ProtagonistElements = [
    null,
    getProtagonistElementChoices()[0]?.id ?? null,
];

/**
 * The first Survival screen of a new chronicle: the player confirms the
 * protagonist elements before round 1 starts. The left dial opens on the empty
 * option and the right dial on the first element; a player may leave one slot
 * empty. The dials skip the other slot's element, so the pair can never repeat.
 */
export function SurvivalElementChoice({
    initialElements = INITIAL_ELEMENT_CHOICE,
    onConfirm,
}: SurvivalElementChoiceProps) {
    const { t } = useTranslation(['survival']);
    const [elements, setElements] = useState<ProtagonistElements>([
        initialElements[0],
        initialElements[1],
    ]);

    return (
        <div className="flex h-full items-center justify-center overflow-y-auto bg-galatime-background p-4 sm:p-6">
            <div className="w-full max-w-3xl border-game border-galatime-line bg-galatime-dark/70 p-5 sm:p-8">
                <ProtagonistElementPicker
                    value={elements}
                    onChange={setElements}
                    title={t('survival.elementChoice.title')}
                    description={t('survival.elementChoice.description')}
                    focusIdPrefix="survival-element"
                />
                <div className="mt-6 flex items-center justify-end border-t-game border-galatime-line pt-4">
                    <CommonButton
                        variant="primary"
                        particles
                        disabled={!isProtagonistElementSelection(elements)}
                        onPress={() => onConfirm(elements)}
                    >
                        {t('survival.elementChoice.confirm')}
                    </CommonButton>
                </div>
            </div>
        </div>
    );
}
