import { useTranslation } from 'react-i18next';
import CommonDropdown from '../../../components/common/CommonDropdown';
import SettingsGroup from '../../../components/common/SettingsGroup';
import SettingsRow from '../../../components/common/SettingsRow';
import type { SettingsPanelProps } from './types';

const LANGUAGES = [{ id: 'en-US', title: 'settings.language.english' }];

export function SettingsLanguagePanel({ settings, updateSettings }: SettingsPanelProps) {
    const { t } = useTranslation('settings');

    //region — Render
    return (
        <div>
            <SettingsGroup title={t('settings.groups.locale')} count={1}>
                <SettingsRow title={t('settings.language.title')}>
                    <CommonDropdown
                        focusId="settings-language-dropdown"
                        items={LANGUAGES}
                        defaultId={settings.language}
                        onChange={(item) => updateSettings({ language: item.id })}
                        ns="settings"
                        label={t('settings.language.title')}
                        containerClassName="w-40 sm:w-56"
                    />
                </SettingsRow>
            </SettingsGroup>
        </div>
    );
    //endregion — Render
}
