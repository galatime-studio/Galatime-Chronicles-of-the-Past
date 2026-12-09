import type { FC } from 'react';
import { useTranslation } from 'react-i18next';
import { playSfx } from '../../../controllers/audioController';
import {
    ArrowRight,
    CheckIcon,
    ImportantIcon,
    ItemsIcon,
    MagicalTypeIcon,
    MusicNote,
    PersonIcon,
    WeaponIcon,
} from '../../../assets/GalatimeIcon';
import type { PlaygroundTab } from './types';

interface TestPlaygroundSidebarProps {
    activeTab: PlaygroundTab;
    onChange: (tab: PlaygroundTab) => void;
    labels: Record<PlaygroundTab, string>;
}

/** Rail order, mirroring the Settings sidebar: every section pairs its tab id with a glyph. */
const SECTIONS: { id: PlaygroundTab; icon: FC<{ className?: string }> }[] = [
    { id: 'music', icon: MusicNote },
    { id: 'entities', icon: PersonIcon },
    { id: 'dialogue', icon: ImportantIcon },
    { id: 'elements', icon: MagicalTypeIcon },
    { id: 'combat', icon: WeaponIcon },
    { id: 'items', icon: ItemsIcon },
    { id: 'objectives', icon: CheckIcon },
    { id: 'movement', icon: ArrowRight },
];

/**
 * The playground rail: the same section language as the Settings sidebar — an icon per row, a
 * 2px accent bar plus a sunken body on the selected row — so both screens navigate alike.
 */
export function TestPlaygroundSidebar({ activeTab, onChange, labels }: TestPlaygroundSidebarProps) {
    const { t } = useTranslation('playground');

    const press = (tab: PlaygroundTab) => {
        playSfx('click');
        onChange(tab);
    };

    return (
        <nav
            aria-label={t('playground.title')}
            className="flex h-full w-full shrink-0 flex-col md:w-[236px]"
        >
            <div
                aria-hidden="true"
                className="flex h-9 shrink-0 items-center px-3.5 font-custom text-2xs tracking-[0.14em] text-galatime-inkFaint"
            >
                {t('playground.sections')}
            </div>
            {SECTIONS.map(({ id, icon: Icon }) => {
                const isSelected = activeTab === id;

                return (
                    <button
                        key={id}
                        type="button"
                        onClick={() => press(id)}
                        onMouseEnter={() => playSfx('hover')}
                        aria-current={isSelected ? 'page' : undefined}
                        className={`relative flex h-[45px] w-full shrink-0 items-center gap-2.5 border-b-game border-galatime-line px-3 text-left font-custom transition-colors duration-150 focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-2 focus-visible:outline-galatime-accent ${isSelected
                                ? 'bg-galatime-panelInset text-galatime-accent'
                                : 'text-galatime-inkMuted hover:bg-galatime-panel/60 hover:text-white'
                            }`}
                    >
                        <span
                            aria-hidden="true"
                            className={`absolute left-0 top-0 h-full w-[2px] ${isSelected ? 'bg-galatime-accent' : 'bg-transparent'}`}
                        />
                        <Icon className="text-base" />
                        <span className="flex-1 truncate text-2xs leading-normal tracking-[0.15em]">{labels[id]}</span>
                    </button>
                );
            })}
        </nav>
    );
}
