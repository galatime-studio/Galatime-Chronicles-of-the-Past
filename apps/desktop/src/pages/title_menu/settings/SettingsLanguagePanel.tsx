import { useTranslation } from 'react-i18next';
import CommonSelector from '../../../components/common/CommonSelector';
import SettingsGroup from '../../../components/common/SettingsGroup';
import SettingsRow from '../../../components/common/SettingsRow';
import type { SettingsPanelProps } from './types';

const LANGUAGES = [{ id: 'en-US', title: 'settings.language.english' }];

export function SettingsLanguagePanel({ settings, updateSettings }: SettingsPanelProps) {
    const { t } = useTranslation('settings');

    //region — Render
    return (
        <div className="pt-1">
            <SettingsGroup title={t('settings.groups.locale')} count={1}>
                <SettingsRow title={t('settings.language.title')}>
                    <CommonSelector
                        title={t('settings.language.title')}
                        titleClassName="hidden"
                        items={LANGUAGES}
                        defaultId={settings.language}
                        onChange={(item) => updateSettings({ language: item.id })}
                        orientation="horizontal"
                        ns="settings"
                        containerClassName="w-auto justify-end gap-2"
                        optionsWidthClassName="w-24 flex-none"
                    />
                </SettingsRow>
            </SettingsGroup>
        </div>
    );
    //endregion — Render
}
