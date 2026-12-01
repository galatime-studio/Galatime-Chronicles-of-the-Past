import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import CommonPopupCard from './CommonPopupCard';
import { MusicNote } from '../../assets/GalatimeIcon';
import { subscribeToMusicStarted } from '../../controllers/audioController';
import { useGame } from '../../context/GameContext';
import type { AudioTrackDefinition } from '../../types/AudioType';

/**
 * Announces the music that just started playing, using the same `CommonPopupCard` as the rest
 * of the interface. It is opt-in through the "Now Playing" switch in the Sound settings
 * (`showNowPlayingMusic`, on by default) and mounted once at the app root, so the card shows
 * on every screen — splash, title menu, settings and credits alike.
 *
 * It reads as a compact music card: a fixed width, a quiet micro-caption for "Now Playing" and
 * the track name as the loudest line. Names wider than the card scroll leftwards in a loop so
 * the whole title is readable instead of being cut off.
 */
export function NowPlayingCard() {
    const { t } = useTranslation('settings');
    const { gameState } = useGame();
    const enabled = gameState.settings.showNowPlayingMusic;

    const [track, setTrack] = useState<AudioTrackDefinition | null>(null);

    useEffect(() => {
        // Turning the switch off drops whatever card is on screen and stops listening.
        if (!enabled) {
            setTrack(null);
            return;
        }

        return subscribeToMusicStarted(setTrack);
    }, [enabled]);

    const handleClose = useCallback(() => setTrack(null), []);

    return (
        <CommonPopupCard
            isOpen={enabled && track !== null}
            title={t('settings.sound.nowPlaying.title')}
            titleClassName="text-2xs"
            message={track?.title ?? track?.id ?? ''}
            messageMarquee
            icon={<MusicNote />}
            iconAnimation="music"
            mode="normal"
            position="top-left"
            className="w-72"
            autoCloseTime={6000}
            onClose={handleClose}
        />
    );
}

export default NowPlayingCard;
