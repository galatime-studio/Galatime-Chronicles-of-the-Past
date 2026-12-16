import { useTranslation } from 'react-i18next';
import { playSfx } from '../../../controllers/audioController';
import { focusNavAttributes } from '../../../context/FocusNavigationContext';
import {
    ControlIcon,
    DisplayIcon,
    GameIcon,
    LanguageIcon,
    SoundIcon,
} from '../../../assets/GalatimeIcon';

export type SettingsTab = 'game' | 'controls' | 'display' | 'sound' | 'language';

interface SettingsSidebarProps {
    activeTab: SettingsTab;
    onChange: (tab: SettingsTab) => void;
    /** Called when a tab is confirmed from the keyboard, after `onChange`. */
    onActivate?: (tab: SettingsTab) => void;
    labels: Record<SettingsTab, string>;
}

/** Rail order: tab id and its glyph. */
const SECTIONS: { id: SettingsTab; icon: React.FC<{ className?: string }> }[] = [
    { id: 'game', icon: GameIcon },
    { id: 'controls', icon: ControlIcon },
    { id: 'display', icon: DisplayIcon },
    { id: 'sound', icon: SoundIcon },
    { id: 'language', icon: LanguageIcon },
];

/**
 * The settings rail: section rows with an icon and a 2px accent bar + sunken
 * body on the selected row.
 */
export function SettingsSidebar({ activeTab, onChange, onActivate, labels }: SettingsSidebarProps) {
    const { t } = useTranslation('settings');

    const press = (tab: SettingsTab) => {
        playSfx('click');
        onChange(tab);
    };

    return (
        <nav aria-label="Settings" className="flex h-full w-full shrink-0 flex-col md:w-[236px]">
            {/* Rail head */}
            <div aria-hidden="true" className="flex h-9 items-center px-3.5 font-custom text-2xs tracking-[0.14em] text-galatime-inkFaint">
                {t('settings.sections')}
            </div>

            {SECTIONS.map(({ id, icon: Icon }, index) => {
                const isSelected = activeTab === id;

                return (
                    <button
                        key={id}
                        type="button"
                        {...focusNavAttributes({
                            id: `settings-tab-${id}`,
                            neighbors: {
                                up: index === 0 ? 'title-menu-back' : `settings-tab-${SECTIONS[index - 1].id}`,
                                down: index === SECTIONS.length - 1 ? 'settings-reset' : `settings-tab-${SECTIONS[index + 1].id}`,
                            },
                        })}
                        data-focus-initial={isSelected ? 'true' : undefined}
                        onClick={(event) => {
                            press(id);
                            if (event.detail === 0) onActivate?.(id);
                        }}
                        onFocus={() => {
                            // Like the save slots: arrowing through the rail selects the
                            // section. Mouse focus is ignored; the click owns that path.
                            if (document.documentElement.dataset.focusModality !== 'keyboard') return;
                            if (activeTab !== id) onChange(id);
                        }}
                        onMouseEnter={() => playSfx('hover')}
                        aria-current={isSelected ? 'page' : undefined}
                        className={`relative flex h-[45px] w-full items-center gap-2.5 border-b-game border-galatime-line px-3 text-left font-custom transition-colors duration-150 focus:outline-none ${isSelected
                            ? 'bg-galatime-panelInset text-galatime-accent'
                            : 'text-galatime-inkMuted hover:bg-galatime-panel/60 hover:text-white'
                            }`}
                    >
                        {/* Selection bar */}
                        <span
                            aria-hidden="true"
                            className={`absolute left-0 top-0 h-full w-[2px] ${isSelected ? 'bg-galatime-accent' : 'bg-transparent'}`}
                        />

                        <Icon className="text-base" />
                        <span className="flex-1 truncate text-2xs tracking-[0.15em]">{labels[id]}</span>
                    </button>
                );
            })}
        </nav>
    );
}
