import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ElementIcon } from '../../../../assets/GalatimeIcon';
import type { ElementData } from '../../../../types/ElementDataType';
import { TestElementRow } from './TestElementRow';

interface TestElementRelationsProps {
    /** The element the panel has selected. */
    element: ElementData;
    /** Every element of the catalogue, so the targets can be named. */
    elements: readonly ElementData[];
}

/** The relation kinds the catalogue may author, from the strongest to the weakest. */
const RELATIONS = [
    { key: 'immune', labelKey: 'relationImmune' },
    { key: 'super_strong', labelKey: 'relationSuperStrong' },
    { key: 'strong', labelKey: 'relationStrong' },
    { key: 'weak', labelKey: 'relationWeak' },
    { key: 'super_weak', labelKey: 'relationSuperWeak' },
] as const;

/**
 * How the selected element fares against the others, one row per relation kind.
 *
 * Only the kinds the catalogue actually authored become rows, so the section is as long as the
 * element is opinionated — an element with no relations says so in a single quiet line.
 */
export function TestElementRelations({ element, elements }: TestElementRelationsProps) {
    const { t } = useTranslation('playground');

    const elementsById = useMemo(
        () => new Map(elements.map((candidate) => [candidate.id, candidate])),
        [elements],
    );

    const rows = RELATIONS
        .map((relation) => ({ ...relation, targets: element.relations[relation.key] ?? [] }))
        .filter((relation) => relation.targets.length > 0);

    if (rows.length === 0) {
        return (
            <p className="px-5 py-3 text-xs text-galatime-inkFaint">
                {t('playground.elements.info.noRelations')}
            </p>
        );
    }

    return (
        <>
            {rows.map((relation) => (
                <TestElementRow key={relation.key} label={t(`playground.elements.info.${relation.labelKey}`)}>
                    <ul className="flex flex-wrap gap-2">
                        {relation.targets.map((targetId) => (
                            <li
                                key={targetId}
                                className="flex items-center gap-2 border-game border-galatime-line px-3 py-1.5 text-sm text-galatime-ink"
                            >
                                <ElementIcon id={targetId} className="h-5 w-5" />
                                {elementsById.get(targetId)?.name ?? targetId}
                            </li>
                        ))}
                    </ul>
                </TestElementRow>
            ))}
        </>
    );
}
