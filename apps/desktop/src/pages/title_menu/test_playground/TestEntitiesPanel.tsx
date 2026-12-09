import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fetchAllCharacters, fetchAllMobs } from '../../../controllers/entityController';
import type { CharacterData, MobData } from '../../../types/EntityDataType';
import CommonButton from '../../../components/common/CommonButton';
import type { EntityItem } from './types';
import { TestEntitiesList } from './components/TestEntitiesList';
import { TestEntitiesTab } from './components/TestEntitiesTab';

export function TestEntitiesPanel() {
    const { t } = useTranslation('playground');
    const [characters, setCharacters] = useState<CharacterData[]>([]);
    const [mobs, setMobs] = useState<MobData[]>([]);
    const [selected, setSelected] = useState<EntityItem | null>(null);
    const [search, setSearch] = useState('');
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        async function load() {
            setLoading(true);
            const [chars, mobsData] = await Promise.all([fetchAllCharacters(), fetchAllMobs()]);
            setCharacters(chars);
            setMobs(mobsData);
            setLoading(false);
        }
        load();
    }, []);

    if (loading) {
        return <p className="text-xs text-galatime-inkMuted">{t('playground.entities.loading')}</p>;
    }

    /*
     * Two pages, one at a time: the catalogue, or the entity opened from it. The header of the
     * detail page keeps the row id in view and offers the way back, like the dialogue bench's
     * loaded state; the search lives here so returning lands on the same filtered catalogue.
     */
    if (!selected) {
        return (
            <TestEntitiesList
                characters={characters}
                mobs={mobs}
                search={search}
                onSearchChange={setSearch}
                onSelect={setSelected}
            />
        );
    }

    return (
        <div className="flex h-full min-h-0 flex-col gap-4">
            <header className="flex shrink-0 flex-wrap items-end justify-between gap-3 border-b-game border-galatime-line pb-3">
                <div className="min-w-0">
                    <p className="settings-label">{t('playground.entities.entity')}</p>
                    <p className="truncate text-xs leading-normal text-white">{selected.id}</p>
                </div>

                <CommonButton
                    variant="ghost"
                    size="sm"
                    onPress={() => setSelected(null)}
                    className="px-4 py-1"
                >
                    {t('playground.entities.back')}
                </CommonButton>
            </header>

            <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto pr-1">
                <TestEntitiesTab item={selected} />
            </div>
        </div>
    );
}
