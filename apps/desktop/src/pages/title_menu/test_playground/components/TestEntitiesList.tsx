import { useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight } from '../../../../assets/GalatimeIcon';
import CommonButton from '../../../../components/common/CommonButton';
import CommonInput from '../../../../components/common/CommonInput';
import type { CharacterData, MobData } from '../../../../types/EntityDataType';
import type { EntityItem } from '../types';

interface TestEntitiesListProps {
    characters: CharacterData[];
    mobs: MobData[];
    search: string;
    onSearchChange: (value: string) => void;
    onSelect: (item: EntityItem) => void;
}

/**
 * The entity catalogue: the first of the two Entity pages. It lists every character and mob,
 * searchable, and reports the chosen row; the panel swaps to the detail page from there.
 *
 * The search text lives on the panel: opening a row unmounts this page, and coming back to it
 * should land on the same filtered catalogue rather than an empty field.
 */
export function TestEntitiesList({ characters, mobs, search, onSearchChange, onSelect }: TestEntitiesListProps) {
    const { t } = useTranslation('playground');

    const needle = search.trim().toLowerCase();

    const filteredCharacters = useMemo(() => {
        if (!needle) return characters;
        return characters.filter(
            (c) =>
                c.id.toLowerCase().includes(needle) ||
                c.name.toLowerCase().includes(needle) ||
                c.surname.toLowerCase().includes(needle) ||
                `${c.name} ${c.surname}`.toLowerCase().includes(needle),
        );
    }, [characters, needle]);

    const filteredMobs = useMemo(() => {
        if (!needle) return mobs;
        return mobs.filter(
            (m) => m.id.toLowerCase().includes(needle) || m.name.toLowerCase().includes(needle),
        );
    }, [mobs, needle]);

    const isEmpty = filteredCharacters.length === 0 && filteredMobs.length === 0;

    return (
        <div className="flex h-full min-h-0 flex-col gap-4">
            <div className="w-full max-w-md shrink-0">
                <CommonInput
                    variant="bare"
                    title={t('playground.entities.searchTitle')}
                    value={search}
                    onChange={onSearchChange}
                    placeholder={t('playground.entities.searchPlaceholder')}
                    maxCharacters={40}
                    showCounter={false}
                />
            </div>

            {isEmpty ? (
                <p className="text-xs text-galatime-inkFaint">{t('playground.entities.noResults')}</p>
            ) : (
                <div className="grid min-h-0 flex-1 grid-cols-1 content-start gap-x-10 gap-y-6 overflow-x-hidden overflow-y-auto pr-1 md:grid-cols-2">
                    <EntityGroup title={t('playground.entities.characters')} count={filteredCharacters.length}>
                        {filteredCharacters.map((character) => {
                            const name = `${character.name} ${character.surname}`.trim();
                            return (
                                <EntityRow
                                    key={character.id}
                                    id={character.id}
                                    label={name}
                                    onPress={() => onSelect({ id: character.id, name, type: 'character', data: character })}
                                />
                            );
                        })}
                    </EntityGroup>

                    <EntityGroup title={t('playground.entities.mobs')} count={filteredMobs.length}>
                        {filteredMobs.map((mob) => (
                            <EntityRow
                                key={mob.id}
                                id={mob.id}
                                label={mob.name}
                                onPress={() => onSelect({ id: mob.id, name: mob.name, type: 'mob', data: mob })}
                            />
                        ))}
                    </EntityGroup>
                </div>
            )}
        </div>
    );
}

/** One band of the catalogue: its heading with the row count, then the rows themselves. */
function EntityGroup({ title, count, children }: { title: string; count: number; children: ReactNode }) {
    return (
        <section className="flex min-w-0 flex-col">
            <h3 className="mb-2 flex items-baseline justify-between gap-3 border-b-game border-galatime-line pb-1.5 text-2xs uppercase tracking-[0.15em] text-galatime-inkFaint">
                <span>{title}</span>
                <span className="tabular-nums">{count}</span>
            </h3>
            <div className="flex flex-col gap-1">{children}</div>
        </section>
    );
}

/** A catalogue row: the name on the left, the id and the enter chevron on the right. */
function EntityRow({ id, label, onPress }: { id: string; label: string; onPress: () => void }) {
    return (
        <CommonButton
            variant="ghost"
            onPress={onPress}
            className="w-full justify-start px-3 py-2 normal-case tracking-normal"
        >
            <span className="flex w-full min-w-0 items-center justify-between gap-4">
                <span className="min-w-0 flex-1 truncate text-xs leading-normal">{label}</span>
                <span className="flex min-w-0 items-center gap-2 text-2xs leading-normal text-galatime-inkFaint">
                    <span className="truncate">{id}</span>
                    <ArrowRight className="shrink-0 text-2xs" />
                </span>
            </span>
        </CommonButton>
    );
}
