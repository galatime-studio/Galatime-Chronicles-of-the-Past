import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { setChannelVolume, setMasterVolume } from '../../../controllers/audioController';
import CommonSlider from '../../../components/common/CommonSlider';
import CommonSwitch from '../../../components/common/CommonSwitch';
import CommonPopupCard, { type PopupMode } from '../../../components/common/CommonPopupCard';
import SettingsGroup from '../../../components/common/SettingsGroup';
import SettingsRow from '../../../components/common/SettingsRow';
import type { SettingsPanelProps } from './types';

/** Volume at which the sliders sit on the far right. */
const MAX_VOLUME = 100;

/** Volume at or below which a slider counts as "practically muted". */
const QUIET_THRESHOLD = 20;

/** Which running joke the player just triggered; drives the card's copy and tone. */
type VolumeHintId = 'turnItUp' | 'sneaky' | 'masterMuted' | 'fullBlast';

/** Tone of each hint: warnings for the jabs, a cheerful card for the full-volume payoff. */
const HINT_MODES: Record<VolumeHintId, PopupMode> = {
    turnItUp: 'warning',
    sneaky: 'warning',
    masterMuted: 'warning',
    fullBlast: 'success',
};

interface VolumeHint {
    id: VolumeHintId;
    mode: PopupMode;
    /** Bumped on every trigger so the card remounts and its auto-close timer restarts. */
    seq: number;
}

export function SettingsSoundPanel({ settings, updateSettings }: SettingsPanelProps) {
    const { t } = useTranslation('settings');

    //region — Bits of state the joke needs to remember
    // Last value of every channel, so a raise can be told from a drop without trusting the
    // props, which lag behind the rapid stream of onChange events a slider drag produces.
    const lastVolumesRef = useRef({ ...settings.audio });
    // Set once the player drops the music slider: unlocks the master-volume jab later on.
    const musicLoweredRef = useRef(false);
    // Set when the player raises the music back up after that drop — the setup for the jab.
    const musicRestoredRef = useRef(false);
    // Latch so the "master is muted" jab only fires once per muted streak.
    const masterMutedRef = useRef(false);
    // Latch so the "music at max" celebration only fires once per full-volume streak.
    const fullBlastRef = useRef(false);

    const [hint, setHint] = useState<VolumeHint | null>(null);
    const [hintOpen, setHintOpen] = useState(false);
    //endregion — Bits of state the joke needs to remember

    //region — Helpers
    const showHint = useCallback((id: VolumeHintId) => {
        setHint((previous) => ({ id, mode: HINT_MODES[id], seq: (previous?.seq ?? 0) + 1 }));
        setHintOpen(true);
    }, []);

    /**
     * Runs the running gag alongside the actual volume update.
     *
     * The joke only lands when the player plays out the whole sequence: they drop the music into
     * the "practically muted" zone (and get scolded for it), raise it back above that zone as if
     * they had listened, and then quietly drop the master into the same zone instead. Only that
     * final move earns the "I know what you're doing" line. Raising the music while the master is
     * at zero earns a knowing jab instead, and pinning the music slider at the top earns a
     * congratulatory card once there is actually something to hear.
     */
    const checkVolumeGag = (channel: keyof typeof settings.audio, value: number, previous: number) => {
        const crossedDown = previous > QUIET_THRESHOLD && value <= QUIET_THRESHOLD;
        const crossedUp = previous <= QUIET_THRESHOLD && value > QUIET_THRESHOLD;

        if (channel === 'music') {
            if (crossedDown) {
                musicLoweredRef.current = true;
                musicRestoredRef.current = false;
                showHint('turnItUp');
            } else if (crossedUp && musicLoweredRef.current) {
                // Music was put back up after the scolding: the player is now "trusted" again.
                musicRestoredRef.current = true;
            }
        }

        if (channel === 'master' && crossedDown && musicRestoredRef.current) {
            musicRestoredRef.current = false;
            showHint('sneaky');
        }

        const { music, master } = lastVolumesRef.current;

        if (channel === 'music' && value > previous && master <= 0) {
            if (!masterMutedRef.current) {
                masterMutedRef.current = true;
                showHint('masterMuted');
            }
        } else if (master > 0) {
            masterMutedRef.current = false;
        }

        if (master > 0 && music >= MAX_VOLUME) {
            if (!fullBlastRef.current) {
                fullBlastRef.current = true;
                showHint('fullBlast');
            }
        } else {
            fullBlastRef.current = false;
        }
    };

    const updateVolume = (channel: keyof typeof settings.audio, value: number) => {
        const previous = lastVolumesRef.current[channel];
        lastVolumesRef.current = { ...lastVolumesRef.current, [channel]: value };

        checkVolumeGag(channel, value, previous);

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
                        label={t('settings.sound.nowPlaying.title')}
                        defaultChecked={settings.showNowPlayingMusic}
                        onChange={(checked) => updateSettings({ showNowPlayingMusic: checked })}
                    />
                </SettingsRow>

                {volumeRow('master')}
            </SettingsGroup>

            {/* Mix — one slider per channel; the gag card still sneaks in from the corner. */}
            <SettingsGroup title={t('settings.groups.mix')} count={3}>
                {(['music', 'sfx', 'ambient'] as const).map(volumeRow)}
            </SettingsGroup>

            {hint && (
                <CommonPopupCard
                    key={hint.seq}
                    isOpen={hintOpen}
                    mode={hint.mode}
                    message={t(`settings.sound.hints.${hint.id}`)}
                    showLoading={false}
                    position="bottom-right"
                    autoCloseTime={3000}
                    messageClassName="whitespace-normal"
                    onClose={() => setHintOpen(false)}
                />
            )}
        </div>
    );
    //endregion — Render
}
