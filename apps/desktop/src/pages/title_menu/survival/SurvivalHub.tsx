import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
    BagIcon,
    ChevronRight,
    GameIcon,
    PersonIcon,
} from '@/assets/GalatimeIcon';
import { playSfx } from '@/controllers/audioController';

interface SurvivalHubProps {
    clearedRound: number | null;
    onOpenShop: () => void;
    onOpenBag: () => void;
    onOpenParty: () => void;
    onOpenCharacter: () => void;
    onOpenNextRound: () => void;
}

interface HubTile {
    id: string;
    label: string;
    icon: ReactNode;
    primary: boolean;
    onPress: () => void;
}

/**
 * The Crossroads: the hub between waves where the player picks the next area.
 *
 * Compact centred buttons: the Shop & Inn card carries a token-built
 * storefront (no background art) and the four tiles on the right are a soft
 * icon over a large centred label, with Next Round in the primary lavender to
 * mark it as the progression action.
 */
export function SurvivalHub({
    clearedRound,
    onOpenShop,
    onOpenBag,
    onOpenParty,
    onOpenCharacter,
    onOpenNextRound,
}: SurvivalHubProps) {
    const { t } = useTranslation(['survival']);

    const tiles: HubTile[] = [
        {
            id: 'bag',
            label: t('survival.hub.bag'),
            icon: <BagIcon className="h-8 w-8" />,
            primary: false,
            onPress: onOpenBag,
        },
        {
            id: 'party',
            label: t('survival.hub.party'),
            icon: <PersonIcon className="h-8 w-8" />,
            primary: false,
            onPress: onOpenParty,
        },
        {
            id: 'character',
            label: t('survival.hub.character'),
            icon: <GameIcon className="h-8 w-8" />,
            primary: false,
            onPress: onOpenCharacter,
        },
        {
            id: 'nextRound',
            label: t('survival.hub.nextRound'),
            icon: <ChevronRight className="h-9 w-9" />,
            primary: true,
            onPress: onOpenNextRound,
        },
    ];

    return (
        <div className="flex h-full min-h-0 flex-col items-center justify-center gap-4 overflow-y-auto">
            {clearedRound !== null && (
                <p className="shrink-0 text-xs uppercase tracking-[0.12em] text-galatime-success">
                    {t('survival.roundCleared', { round: clearedRound })}
                </p>
            )}

            <div className="grid w-full max-w-3xl gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
                <button
                    type="button"
                    aria-label={t('survival.hub.shopInn')}
                    onMouseEnter={() => playSfx('hover')}
                    onClick={() => {
                        playSfx('click');
                        onOpenShop();
                    }}
                    className="group relative flex h-56 flex-col overflow-hidden border-game border-galatime-line bg-galatime-dark/70 p-4 text-left outline-offset-2 transition-colors duration-200 hover:border-galatime-primary/70 focus-visible:outline focus-visible:outline-game focus-visible:outline-galatime-primary"
                >
                    <div className="flex min-h-0 flex-1 items-center justify-center" aria-hidden="true">
                        <div className="relative w-32 sm:w-40">
                            <div className="grid h-4 grid-cols-8 overflow-hidden border-game border-galatime-line">
                                {Array.from({ length: 8 }).map((_, index) => (
                                    <span
                                        key={index}
                                        className={index % 2 === 0 ? 'bg-galatime-primary' : 'bg-galatime-accent'}
                                    />
                                ))}
                            </div>
                            <div className="border-x-game border-b-game border-galatime-line bg-galatime-darkHover/80 px-2.5 pb-2.5 pt-2.5">
                                <div className="grid grid-cols-[1fr_0.6fr] gap-1.5">
                                    <div className="flex flex-col gap-1 border-game border-galatime-line bg-galatime-background p-1">
                                        <span className="h-1 bg-galatime-lineMid" />
                                        <span className="h-1 bg-galatime-lineMid" />
                                    </div>
                                    <div className="border-game border-galatime-line bg-galatime-dark" />
                                </div>
                                <div className="mt-2 h-1.5 border-game border-galatime-line bg-galatime-panelRaised" />
                            </div>
                        </div>
                    </div>

                    <div className="mt-3 flex items-center justify-center gap-2">
                        <span className="text-base uppercase tracking-[0.18em] text-white">
                            {t('survival.hub.shopInn')}
                        </span>
                        <ChevronRight className="h-4 w-4 shrink-0 text-galatime-inkMuted transition-colors group-hover:text-white" />
                    </div>
                </button>

                <div className="grid grid-cols-2 gap-3">
                    {tiles.map((tile) => (
                        <button
                            key={tile.id}
                            type="button"
                            aria-label={tile.label}
                            onMouseEnter={() => playSfx('hover')}
                            onClick={() => {
                                playSfx('click');
                                tile.onPress();
                            }}
                            className={`group flex h-24 flex-col items-center justify-center gap-2 border-game px-3 outline-offset-2 transition-colors duration-200 focus-visible:outline focus-visible:outline-game focus-visible:outline-galatime-primary ${tile.primary
                                ? 'border-galatime-primaryHover bg-galatime-primary text-white hover:bg-galatime-primaryHover'
                                : 'border-galatime-line bg-galatime-dark/70 text-white hover:border-galatime-primary/70'}`}
                        >
                            <span
                                className={`flex items-center justify-center transition-colors ${tile.primary
                                    ? 'text-white'
                                    : 'text-galatime-accent/80 group-hover:text-galatime-accent'}`}
                            >
                                {tile.icon}
                            </span>
                            <span className="text-center text-base leading-none uppercase tracking-[0.16em]">
                                {tile.label}
                            </span>
                        </button>
                    ))}
                </div>
            </div>
        </div>
    );
}
