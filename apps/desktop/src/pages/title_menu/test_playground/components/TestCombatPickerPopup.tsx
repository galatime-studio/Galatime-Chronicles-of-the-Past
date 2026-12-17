import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import CommonImage from '../../../../components/common/CommonImage';
import CommonButton from '../../../../components/common/CommonButton';
import CommonInput from '../../../../components/common/CommonInput';
import CommonPopup from '../../../../components/common/CommonPopup';
import { UnknownIcon } from '../../../../assets/GalatimeIcon';
import { filterCatalogue, type CatalogueEntity } from '../combatSetupModel';

interface TestCombatPickerPopupProps {
    open: boolean;
    /** Every entity the picker can offer, characters and mobs together. */
    catalogue: readonly CatalogueEntity[];
    onDismiss: () => void;
    onPick: (entity: CatalogueEntity) => void;
}

/**
 * Entity picker of the combat setup.
 *
 * Type an id and the catalogue narrows under the field; picking a suggestion fills
 * the slot straight away. The primary action repeats the top suggestion so the id
 * can also be confirmed without reaching for the pointer.
 */
export function TestCombatPickerPopup({ open, catalogue, onDismiss, onPick }: TestCombatPickerPopupProps) {
    const { t } = useTranslation('playground');
    const [query, setQuery] = useState('');

    // Every open starts from a clean field, so the next slot is not filtered by the last search.
    useEffect(() => {
        if (open) setQuery('');
    }, [open]);

    const suggestions = useMemo(() => filterCatalogue(catalogue, query), [catalogue, query]);
    const topSuggestion = suggestions[0];

    const pick = (entity: CatalogueEntity) => {
        onPick(entity);
    };

    return (
        <CommonPopup
            open={open}
            onDismiss={onDismiss}
            title={t('playground.combat.pickerTitle')}
            size="md"
            confirmAction={{
                label: t('playground.combat.pickerAdd'),
                disabled: !topSuggestion,
                onPress: () => {
                    if (topSuggestion) pick(topSuggestion);
                },
            }}
            cancelAction={{ label: t('playground.combat.cancel'), variant: 'ghost' }}
        >
            <div className="mx-auto w-full max-w-sm">
                <CommonInput
                    title={t('playground.combat.pickerInput')}
                    value={query}
                    onChange={setQuery}
                    placeholder={t('playground.combat.pickerPlaceholder')}
                    maxCharacters={40}
                />
            </div>

            <p className="mt-4 text-xs uppercase tracking-[0.15em] text-galatime-inkFaint">
                {t('playground.combat.pickerSuggestions')}
            </p>

            <ul className="mt-2 max-h-64 overflow-y-auto border-t-game border-galatime-line">
                {suggestions.map((entry) => (
                    <li key={`${entry.entityType}:${entry.entityId}`}>
                        <CommonButton
                            variant="ghost"
                            onPress={() => pick(entry)}
                            className="w-full justify-start gap-3 tracking-normal px-2 py-1.5 text-left border-0"
                        >
                            {entry.spriteUrl ? (
                                <CommonImage
                                    src={entry.spriteUrl}
                                    alt=""
                                    className="h-7 w-7 shrink-0"
                                />
                            ) : (
                                <UnknownIcon className="h-7 w-7 shrink-0 text-galatime-line" />
                            )}
                            <span className="min-w-0 flex-1 truncate normal-case text-xs">{entry.name}</span>
                            <span className="shrink-0 font-pixel text-xs normal-case">{entry.entityId}</span>
                            <span className="shrink-0 border-game border-galatime-line px-1.5 py-0.5 text-xs uppercase tracking-[0.12em]">
                                {entry.entityType}
                            </span>
                        </CommonButton>
                    </li>
                ))}

                {suggestions.length === 0 && (
                    <li className="px-2 py-3 text-xs text-galatime-inkFaint">{t('playground.combat.pickerNoResults')}</li>
                )}
            </ul>
        </CommonPopup>
    );
}

export default TestCombatPickerPopup;
