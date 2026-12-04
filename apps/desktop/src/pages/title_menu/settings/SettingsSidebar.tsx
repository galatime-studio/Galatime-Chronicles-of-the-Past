import { useTranslation } from 'react-i18next';
import { playSfx } from '../../../controllers/audioController';
import { UnknownIcon } from '../../../assets/GalatimeIcon';
import { LogOutIcon } from '../../../assets/GalatimeSettingsIcon';

export type SettingsTab = 'game' | 'controls' | 'display' | 'sound' | 'language';

interface SettingsSidebarProps {
    activeTab: SettingsTab;
    onChange: (tab: SettingsTab) => void;
    labels: Record<SettingsTab, string>;
    /** Shown below the tabs when Settings is opened from inside a run. */
    exitLabel?: string;
    onExitGame?: () => void;
}

/** Rail order: tab id and its glyph. */
const SECTIONS: { id: SettingsTab }[] = [
    { id: 'game' },
    { id: 'controls' },
    { id: 'display' },
    { id: 'sound' },
    { id: 'language' },
];

/**
 * The settings rail: section rows with an icon, a 2px accent bar + sunken body on the selected
 * row, and the optional exit action pinned at the bottom. The per-section glyphs have no art of
 * their own yet, so every row wears the shared {@link UnknownIcon} from `GalatimeIcon` until it
 * does.
 */
export function SettingsSidebar({ activeTab, onChange, labels, exitLabel, onExitGame }: SettingsSidebarProps) {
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

            {SECTIONS.map(({ id }) => {
                const isSelected = activeTab === id;

                return (
                    <button
                        key={id}
                        type="button"
                        onClick={() => press(id)}
                        onMouseEnter={() => playSfx('hover')}
                        aria-current={isSelected ? 'page' : undefined}
                        className={`relative flex h-[45px] w-full items-center gap-2.5 border-b border-galatime-line px-3 text-left font-custom transition-colors duration-150 focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-2 focus-visible:outline-galatime-accent ${isSelected
                            ? 'bg-galatime-panelInset text-galatime-accent'
                            : 'text-galatime-inkMuted hover:bg-galatime-panel/60 hover:text-white'
                            }`}
                    >
                        {/* Selection bar */}
                        <span
                            aria-hidden="true"
                            className={`absolute left-0 top-0 h-full w-[2px] ${isSelected ? 'bg-galatime-accent' : 'bg-transparent'}`}
                        />

                        <UnknownIcon className="text-sm" />
                        <span className="flex-1 truncate tracking-[0.15em]">{labels[id]}</span>
                    </button>
                );
            })}

            {/* Exit — only offered when Settings opens over a live run */}
            {onExitGame && exitLabel && (
                <button
                    type="button"
                    onClick={() => { playSfx('click'); onExitGame(); }}
                    onMouseEnter={() => playSfx('hover')}
                    className="mt-auto flex h-[45px] w-full items-center gap-2.5 border-t border-galatime-line px-3 text-left font-custom text-2xs tracking-[0.15em] text-galatime-inkMuted transition-colors duration-150 hover:text-white focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-2 focus-visible:outline-galatime-accent"
                >
                    <LogOutIcon className="text-base" />
                    {exitLabel}
                </button>
            )}
        </nav>
    );
}
