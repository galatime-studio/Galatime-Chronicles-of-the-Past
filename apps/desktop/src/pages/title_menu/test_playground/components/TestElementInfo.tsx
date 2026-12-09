import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ElementIcon } from '../../../../assets/GalatimeIcon';
import type { ElementData } from '../../../../types/ElementDataType';
import { TestElementRow } from './TestElementRow';

interface TestElementInfoProps {
    /** The element the panel has selected. */
    element: ElementData;
    /** Every element of the catalogue, so the trees can be named. */
    elements: readonly ElementData[];
    /** How the element's kind is spelled out. */
    typeLabel: string;
}

/**
 * The badge a kind wears.
 *
 * The catalogue may grow kinds the game has no colour for; those keep the quiet
 * neutral badge instead of borrowing the ones of the kinds that exist.
 */
const TYPE_BADGES: Record<string, string> = {
    natural: 'border-galatime-successHover text-galatime-successHover',
    corrupted: 'border-galatime-errorHover text-galatime-errorHover',
};

/**
 * What the catalogue says about the selected element: its name and kind, the prose that
 * describes it and the skill trees it opens — one row each, read from the top down.
 */
export function TestElementInfo({ element, elements, typeLabel }: TestElementInfoProps) {
    const { t } = useTranslation('playground');

    const elementsById = useMemo(
        () => new Map(elements.map((candidate) => [candidate.id, candidate])),
        [elements],
    );

    const trees = element.skillTrees
        .map((treeId) => elementsById.get(treeId))
        .filter((tree): tree is ElementData => tree !== undefined);

    return (
        <>
            <TestElementRow label={t('playground.elements.info.name')}>
                <span className="flex items-center gap-2">
                    <ElementIcon id={element.id} className="h-4 w-4" />
                    {element.name}
                </span>
            </TestElementRow>

            <TestElementRow label={t('playground.elements.info.type')}>
                <span
                    className={`inline-flex border-game px-2 py-0.5 text-xs uppercase tracking-[0.15em] ${TYPE_BADGES[element.type] ?? 'border-galatime-lineStrong text-galatime-inkMuted'}`}
                >
                    {typeLabel}
                </span>
            </TestElementRow>

            <TestElementRow label={t('playground.elements.info.description')}>
                <span className="text-galatime-ink">{element.description}</span>
            </TestElementRow>

            <TestElementRow label={t('playground.elements.info.skillTrees')}>
                {trees.length === 0 ? (
                    <span className="text-galatime-inkFaint">{t('playground.elements.info.noSkillTrees')}</span>
                ) : (
                    <ul className="flex flex-wrap gap-2">
                        {trees.map((tree) => (
                            <li
                                key={tree.id}
                                className="flex items-center gap-2 border-game border-galatime-line px-3 py-1.5 text-sm text-galatime-ink"
                            >
                                <ElementIcon id={tree.id} className="h-5 w-5" />
                                {tree.name}
                            </li>
                        ))}
                    </ul>
                )}
            </TestElementRow>
        </>
    );
}
