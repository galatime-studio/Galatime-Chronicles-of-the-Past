import { useEffect, useMemo, useState } from 'react';
import { motion, type Variants } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import CommonButton from '@/components/common/CommonButton';
import { usePrefersReducedMotion } from '@/hooks/usePrefersReducedMotion';
import {
    combineArenaModifiers,
    getSurvivalArena,
    getSurvivalArenaCaveat,
} from '@/services/survival/arenaService';
import type {
    SurvivalArenaId,
    SurvivalArenaOffer,
    SurvivalArenasConfig,
    SurvivalArenaStatModifiers,
} from '@/types/SurvivalType';

export interface SurvivalArenaChoiceProps {
    options: [SurvivalArenaOffer, SurvivalArenaOffer];
    currentArenaId: SurvivalArenaId;
    bossRound: number;
    arenas: SurvivalArenasConfig;
    onSelect: (offer: SurvivalArenaOffer) => void;
}

/** Stat keys an arena modifier may change, in the order they are printed. */
const ARENA_STAT_KEYS: readonly (keyof SurvivalArenaStatModifiers)[] = [
    'maxHp',
    'maxMana',
    'maxStamina',
    'physicalAttack',
    'magicalAttack',
    'physicalDefense',
    'magicalDefense',
    'speed',
];

/**
 * Normalises an authored arena background into a URL the browser can load.
 * Absolute URLs and data URIs are kept as-is; relative public paths gain a
 * leading slash. An empty or missing value yields `null`.
 */
export function resolveArenaBackgroundUrl(background: string | null | undefined): string | null {
    if (!background) return null;
    const trimmed = background.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith('data:') || trimmed.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
        return trimmed;
    }
    return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

/** Formats an authored fractional delta (`0.1`) as a signed whole percent (`+10`). */
function formatSignedPercent(delta: number): string {
    const percent = Math.round(delta * 100);
    return percent > 0 ? `+${percent}` : `${percent}`;
}

/** Formats an absolute reward multiplier (`1.2`) as a whole percent (`120`). */
function formatMultiplierPercent(multiplier: number): string {
    return `${Math.round(multiplier * 100)}`;
}

interface ArenaPreviewProps {
    src: string | null;
}

/** Framed arena art with a token-only gradient fallback when the image fails. */
function ArenaPreview({ src }: ArenaPreviewProps) {
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        setFailed(false);
    }, [src]);

    const showImage = src !== null && !failed;

    return (
        <div className="relative h-36 w-full shrink-0 overflow-hidden border-b-game border-galatime-line bg-galatime-darkHover">
            <div
                aria-hidden="true"
                className="absolute inset-0 bg-gradient-to-br from-galatime-primary/25 via-galatime-darkHover to-galatime-dark"
            />
            <div
                aria-hidden="true"
                className="absolute inset-0 bg-galatime-line opacity-10 [mask-image:linear-gradient(to_right,black_1px,transparent_1px),linear-gradient(to_bottom,black_1px,transparent_1px)] [mask-size:16px_16px]"
            />
            {showImage && src !== null && (
                <img
                    src={src}
                    alt=""
                    draggable={false}
                    className="absolute inset-0 h-full w-full object-cover"
                    onError={() => setFailed(true)}
                />
            )}
            <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-galatime-dark/85 to-transparent"
            />
        </div>
    );
}

/**
 * The boss-milestone fork: two rolled arenas, each paired with its caveat.
 *
 * Presentation only — the run screen has already rolled and persisted the
 * pending choice, and applies the selected offer when a card is confirmed.
 */
export function SurvivalArenaChoice({
    options,
    currentArenaId,
    bossRound,
    arenas,
    onSelect,
}: SurvivalArenaChoiceProps) {
    const { t } = useTranslation(['survival', 'common']);
    const reduceMotion = usePrefersReducedMotion();

    const container: Variants = {
        hidden: {},
        visible: {
            transition: {
                delayChildren: reduceMotion ? 0 : 0.08,
                staggerChildren: reduceMotion ? 0 : 0.1,
            },
        },
    };
    const item: Variants = {
        hidden: reduceMotion ? { opacity: 1 } : { opacity: 0, y: 18 },
        visible: {
            opacity: 1,
            y: 0,
            transition: { duration: reduceMotion ? 0 : 0.36, ease: 'easeOut' },
        },
    };

    const cards = useMemo(() => options.map((offer, index) => {
        const arena = getSurvivalArena(offer.arenaId, arenas);
        const caveat = getSurvivalArenaCaveat(arena, offer.caveatId);
        const combined = combineArenaModifiers(arena, caveat);
        const combatLines: string[] = [];

        const sides: Array<[string, SurvivalArenaStatModifiers | undefined]> = [
            ['survival.arenaChoice.side.ally', combined.combat.allyStats],
            ['survival.arenaChoice.side.enemy', combined.combat.enemyStats],
        ];
        for (const [sideKey, modifiers] of sides) {
            if (!modifiers) continue;
            for (const stat of ARENA_STAT_KEYS) {
                const delta = modifiers[stat];
                if (typeof delta !== 'number' || !Number.isFinite(delta) || delta === 0) continue;
                combatLines.push(t('survival.arenaChoice.statMod', {
                    side: t(sideKey),
                    stat: t(`survival.characterPage.stats.${stat}`),
                    value: formatSignedPercent(delta),
                }));
            }
        }

        const economyLines: string[] = [];
        const coinMultiplier = combined.economy.coinMultiplier;
        if (typeof coinMultiplier === 'number' && Number.isFinite(coinMultiplier) && coinMultiplier !== 1) {
            economyLines.push(t('survival.arenaChoice.coinMultiplier', {
                value: formatMultiplierPercent(coinMultiplier),
            }));
        }

        const entityName = (entityId: string) => t(`entities.${entityId}.name`, { defaultValue: entityId });
        const mobs = arena.mobs.map((entry) => entityName(entry.entityId));
        const miniBosses = arena.miniBosses.map((entry) => entityName(entry.entityId));
        const bosses = arena.bosses.map((entry) => entityName(entry.id));

        return {
            key: `${offer.arenaId}:${offer.caveatId}:${index}`,
            offer,
            arena,
            caveat,
            combatLines,
            economyLines,
            mobs,
            miniBosses,
            bosses,
        };
    }), [arenas, options, t]);

    return (
        <div className="flex h-full flex-col overflow-y-auto bg-galatime-background font-custom text-white">
            <motion.div
                className="mx-auto flex min-h-full w-full max-w-6xl flex-col justify-center px-4 py-8 sm:px-8"
                variants={container}
                initial="hidden"
                animate="visible"
            >
                <motion.header variants={item} className="flex flex-col items-center text-center">
                    <p className="text-xs uppercase tracking-[0.35em] text-galatime-accent/85">
                        {t('survival.round', { round: bossRound })}
                    </p>
                    <h1 className="mt-2 text-3xl uppercase tracking-wide text-white sm:text-4xl">
                        {t('survival.arenaChoice.title')}
                    </h1>
                    <p className="mt-3 max-w-2xl text-xs text-galatime-inkMuted">
                        {t('survival.arenaChoice.subtitle', { boss: t('survival.bossArena') })}
                    </p>
                </motion.header>

                <div className="mt-8 grid grid-cols-1 gap-4 lg:grid-cols-2">
                    {cards.map((card) => {
                        const isCurrent = card.arena.id === currentArenaId;
                        const arenaName = t(card.arena.nameKey);
                        return (
                            <motion.article
                                key={card.key}
                                variants={item}
                                aria-label={arenaName}
                                className={`flex min-h-0 flex-col overflow-hidden border-game bg-galatime-dark ${isCurrent
                                    ? 'border-galatime-primaryHover/70'
                                    : 'border-galatime-line'}`}
                            >
                                <ArenaPreview src={resolveArenaBackgroundUrl(card.arena.background)} />

                                <div className="flex min-h-0 flex-1 flex-col gap-3 p-4">
                                    <div className="flex items-start justify-between gap-3">
                                        <div className="min-w-0">
                                            <h2 className="truncate text-xl uppercase leading-none tracking-[0.14em] text-white">
                                                {arenaName}
                                            </h2>
                                            {isCurrent && (
                                                <p className="mt-1.5 text-2xs uppercase tracking-[0.18em] text-galatime-primaryHover">
                                                    {t('survival.arenaChoice.current')}
                                                </p>
                                            )}
                                        </div>
                                    </div>

                                    <p className="text-xs leading-relaxed text-galatime-inkMuted">
                                        {t(card.arena.descriptionKey)}
                                    </p>

                                    {card.caveat && (
                                        <div className="border-game border-galatime-accent/30 bg-galatime-panelRaised/60 p-3">
                                            <p className="text-2xs uppercase tracking-[0.18em] text-galatime-accent">
                                                {t('survival.arenaChoice.caveat', {
                                                    caveat: t(card.caveat.nameKey),
                                                })}
                                            </p>
                                            <p className="mt-1.5 text-xs leading-relaxed text-galatime-inkMuted">
                                                {t(card.caveat.descriptionKey)}
                                            </p>
                                        </div>
                                    )}

                                    <div className="grid gap-2 sm:grid-cols-2">
                                        <div className="min-h-[3.25rem] border-game border-galatime-lineSoft bg-galatime-background/60 p-2.5">
                                            <p className="text-2xs uppercase tracking-[0.16em] text-galatime-inkFaint">
                                                {t('survival.arenaChoice.combatModifiers')}
                                            </p>
                                            {card.combatLines.length > 0 && (
                                                <ul className="mt-1 space-y-0.5">
                                                    {card.combatLines.map((line) => (
                                                        <li key={line} className="text-2xs text-galatime-inkMuted">
                                                            {line}
                                                        </li>
                                                    ))}
                                                </ul>
                                            )}
                                        </div>
                                        <div className="min-h-[3.25rem] border-game border-galatime-lineSoft bg-galatime-background/60 p-2.5">
                                            <p className="text-2xs uppercase tracking-[0.16em] text-galatime-inkFaint">
                                                {t('survival.arenaChoice.economyModifiers')}
                                            </p>
                                            {card.economyLines.length > 0 && (
                                                <ul className="mt-1 space-y-0.5">
                                                    {card.economyLines.map((line) => (
                                                        <li key={line} className="text-2xs text-galatime-inkMuted">
                                                            {line}
                                                        </li>
                                                    ))}
                                                </ul>
                                            )}
                                        </div>
                                    </div>

                                    <dl className="mt-auto space-y-1.5 border-t-game border-galatime-lineSoft pt-3 text-2xs">
                                        {card.mobs.length > 0 && (
                                            <div className="flex gap-2">
                                                <dt className="shrink-0 uppercase tracking-[0.14em] text-galatime-inkFaint">
                                                    {t('survival.arenaChoice.mobs')}
                                                </dt>
                                                <dd className="min-w-0 text-galatime-inkMuted">
                                                    {card.mobs.join(' · ')}
                                                </dd>
                                            </div>
                                        )}
                                        {card.miniBosses.length > 0 && (
                                            <div className="flex gap-2">
                                                <dt className="shrink-0 uppercase tracking-[0.14em] text-galatime-inkFaint">
                                                    {t('survival.arenaChoice.miniBosses')}
                                                </dt>
                                                <dd className="min-w-0 text-galatime-inkMuted">
                                                    {card.miniBosses.join(' · ')}
                                                </dd>
                                            </div>
                                        )}
                                        {card.bosses.length > 0 && (
                                            <div className="flex gap-2">
                                                <dt className="shrink-0 uppercase tracking-[0.14em] text-galatime-inkFaint">
                                                    {t('survival.arenaChoice.bosses')}
                                                </dt>
                                                <dd className="min-w-0 text-galatime-inkMuted">
                                                    {card.bosses.join(' · ')}
                                                </dd>
                                            </div>
                                        )}
                                    </dl>

                                    <CommonButton
                                        variant="primary"
                                        particles
                                        className="mt-1 w-full justify-center"
                                        onPress={() => onSelect(card.offer)}
                                    >
                                        {t('survival.arenaChoice.select', { arena: arenaName })}
                                    </CommonButton>
                                </div>
                            </motion.article>
                        );
                    })}
                </div>
            </motion.div>
        </div>
    );
}
