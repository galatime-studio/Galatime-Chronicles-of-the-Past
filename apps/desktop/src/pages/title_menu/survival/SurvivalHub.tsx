import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
    ArrowRight,
    BagIcon,
    ChevronRight,
    GameIcon,
    PersonIcon,
} from '@/assets/GalatimeIcon';
import CommonButton from '@/components/common/CommonButton';

interface SurvivalHubProps {
    clearedRound: number | null;
    /** Resolved name of the run's current arena, when known. */
    arenaName?: string;
    /** Resolved name of the active arena caveat, if any. */
    caveatName?: string | null;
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
 * Every entry is a framed `CommonButton` sharing the same hover bracket frame.
 * The Shop & Inn card carries a token-built storefront (no background art) and
 * the four tiles on the right fill its height in two equal rows. Each tile stacks
 * a large glyph above the label row, with a trailing chevron at the right edge;
 * the leading glyph is a bag, person, gamepad or arrow, with Next Round in the
 * primary lavender to mark it as the progression action.
 */
export function SurvivalHub({
    clearedRound,
    arenaName,
    caveatName,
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
            icon: <BagIcon className="text-3xl" />,
            primary: false,
            onPress: onOpenBag,
        },
        {
            id: 'party',
            label: t('survival.hub.party'),
            icon: <PersonIcon className="text-3xl" />,
            primary: false,
            onPress: onOpenParty,
        },
        {
            id: 'character',
            label: t('survival.hub.character'),
            icon: <GameIcon className="text-3xl" />,
            primary: false,
            onPress: onOpenCharacter,
        },
        {
            id: 'nextRound',
            label: t('survival.hub.nextRound'),
            icon: <ArrowRight className="text-3xl" />,
            primary: true,
            onPress: onOpenNextRound,
        },
    ];

    return (
        <div className="flex h-full min-h-0 flex-col items-center justify-center gap-4 overflow-y-auto">
            {(clearedRound !== null || arenaName || caveatName) && (
                <div className="flex shrink-0 flex-col items-center gap-1 text-center">
                    {clearedRound !== null && (
                        <p className="text-xs uppercase tracking-[0.12em] text-galatime-success">
                            {t('survival.roundCleared', { round: clearedRound })}
                        </p>
                    )}
                    {(arenaName || caveatName) && (
                        <p className="flex flex-wrap items-center justify-center gap-x-3 gap-y-0.5 text-2xs uppercase tracking-[0.12em] text-galatime-inkMuted">
                            {arenaName && <span>{t('survival.hub.arena', { arena: arenaName })}</span>}
                            {caveatName && <span>{t('survival.hub.caveat', { caveat: caveatName })}</span>}
                        </p>
                    )}
                </div>
            )}

            <div className="grid w-full max-w-5xl gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
                <CommonButton
                    variant="outline"
                    aria-label={t('survival.hub.shopInn')}
                    onPress={onOpenShop}
                    className="group common-button-anchor h-64 w-full overflow-hidden p-0 text-left tracking-normal sm:h-72"
                >
                    <span className="flex h-full w-full min-h-0 flex-col p-4">
                        <span className="flex min-h-0 flex-1 items-center justify-center" aria-hidden="true">
                            <span className="relative block w-40 sm:w-48">
                                <span className="grid h-4 grid-cols-8 overflow-hidden border-game border-galatime-line">
                                    {Array.from({ length: 8 }).map((_, index) => (
                                        <span
                                            key={index}
                                            className={index % 2 === 0 ? 'bg-galatime-primary' : 'bg-galatime-accent'}
                                        />
                                    ))}
                                </span>
                                <span className="block border-x-game border-b-game border-galatime-line bg-galatime-darkHover/80 px-2.5 pb-2.5 pt-2.5">
                                    <span className="grid grid-cols-[1fr_0.6fr] gap-1.5">
                                        <span className="flex flex-col gap-1 border-game border-galatime-line bg-galatime-background p-1">
                                            <span className="h-1 bg-galatime-lineMid" />
                                            <span className="h-1 bg-galatime-lineMid" />
                                        </span>
                                        <span className="block border-game border-galatime-line bg-galatime-dark" />
                                    </span>
                                    <span className="mt-2 block h-1.5 border-game border-galatime-line bg-galatime-panelRaised" />
                                </span>
                            </span>
                        </span>

                        <span className="mt-3 flex w-full items-center gap-3">
                            <span className="text-xl uppercase leading-none tracking-[0.18em] text-white sm:text-2xl">
                                {t('survival.hub.shopInn')}
                            </span>
                            <ChevronRight className="ml-auto shrink-0 text-xl text-galatime-inkMuted transition-colors group-hover:text-white" />
                        </span>
                    </span>
                </CommonButton>

                <div className="grid grid-cols-2 grid-rows-2 gap-3">
                    {tiles.map((tile) => (
                        <CommonButton
                            key={tile.id}
                            variant="outline"
                            aria-label={tile.label}
                            onPress={tile.onPress}
                            className={`group common-button-anchor h-full min-h-24 w-full overflow-hidden p-0 tracking-normal ${tile.primary
                                ? 'border-galatime-primaryHover bg-galatime-primary text-white hover:border-galatime-primaryHover hover:bg-galatime-primaryHover hover:text-white focus-visible:border-galatime-primaryHover focus-visible:bg-galatime-primaryHover focus-visible:text-white active:border-galatime-dark active:bg-galatime-accent active:text-galatime-dark'
                                : ''}`}
                        >
                            <span className="flex h-full w-full flex-col justify-center gap-2.5 px-4">
                                <span
                                    className={`flex shrink-0 items-center justify-start transition-colors ${tile.primary
                                        ? 'text-white'
                                        : 'text-galatime-accent/80 group-hover:text-galatime-accent'}`}
                                >
                                    {tile.icon}
                                </span>
                                <span className="flex w-full items-center gap-2">
                                    <span className="text-base leading-none uppercase tracking-[0.14em] text-white">
                                        {tile.label}
                                    </span>
                                    <ChevronRight
                                        className={`ml-auto shrink-0 text-base transition-colors ${tile.primary
                                            ? 'text-white'
                                            : 'text-galatime-inkMuted group-hover:text-white'}`}
                                    />
                                </span>
                            </span>
                        </CommonButton>
                    ))}
                </div>
            </div>
        </div>
    );
}
