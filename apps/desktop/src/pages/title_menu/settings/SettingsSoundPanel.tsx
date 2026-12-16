import { useTranslation } from 'react-i18next';
import { setChannelVolume, setMasterVolume } from '../../../controllers/audioController';
import CommonSlider from '../../../components/common/CommonSlider';
import CommonSwitch from '../../../components/common/CommonSwitch';
import SettingsGroup from '../../../components/common/SettingsGroup';
import SettingsRow from '../../../components/common/SettingsRow';
import type { SettingsPanelProps } from './types';

export function SettingsSoundPanel({ settings, updateSettings }: SettingsPanelProps) {
    const { t } = useTranslation('settings');

    //region — Helpers
    const updateVolume = (channel: keyof typeof settings.audio, value: number) => {
        updateSettings({ audio: { ...settings.audio, [channel]: value } });
        if (channel === 'master') setMasterVolume(value);
        else setChannelVolume(channel, value);
    };
    //endregion — Helpers

    //region — Render
    /** One volume channel as a row: name + description on the left, the slider on the right. */
    const volumeRow = (channel: 'master' | 'music' | 'sfx' | 'ambient') => (
        <SettingsRow
            key={channel}
            title={t(`settings.sound.${channel}`)}
            description={t(`settings.sound.${channel}Description`)}
        >
            <CommonSlider
                focusId={`settings-sound-${channel}`}
                title={t(`settings.sound.${channel}`)}
                titleClassName="hidden"
                sliderContainerClassName="w-40 sm:w-56"
                min={0}
                max={100}
                value={settings.audio[channel]}
                onChange={(value) => updateVolume(channel, value)}
                formatValue={(value) => `${value}%`}
            />
        </SettingsRow>
    );

    return (
        <div>
            {/* Output — the now playing card and the master volume in front of it */}
            <SettingsGroup title={t('settings.groups.output')} count={2}>
                <SettingsRow title={t('settings.sound.nowPlaying.title')} description={t('settings.sound.nowPlaying.description')}>
                    <CommonSwitch
                        key={`nowPlaying-${settings.showNowPlayingMusic}`}
                        focusId="settings-sound-now-playing"
                        label={t('settings.sound.nowPlaying.title')}
                        defaultChecked={settings.showNowPlayingMusic}
                        onChange={(checked) => updateSettings({ showNowPlayingMusic: checked })}
                    />
                </SettingsRow>

                {volumeRow('master')}
            </SettingsGroup>

            {/* Mix — one slider per channel. */}
            <SettingsGroup title={t('settings.groups.mix')} count={3}>
                {(['music', 'sfx', 'ambient'] as const).map(volumeRow)}
            </SettingsGroup>
        </div>
    );
    //endregion — Render
}
