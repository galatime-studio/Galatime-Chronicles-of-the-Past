import { motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { PAGE_ENTER_TRANSITION, PAGE_FADE_TRANSITION } from '../../constants/AnimationConstants';
import { gtStudioLogoUrl } from '../../assets/GalatimeIcon';
import CommonImage from '../../components/common/CommonImage';
import { TitleMenuHeader } from './TitleMenuHeader';

/** One credited role and the names under it. A role without a label stands for itself. */
interface CreditEntry {
    role?: string;
    names: string[];
}

/** One column of the sheet: a category and the roles it gathers. */
interface CreditGroup {
    key: string;
    title: string;
    entries: CreditEntry[];
}

interface CreditsScreenProps {
    onBack: () => void;
}

function CreditSection({ group, className = '' }: { group: CreditGroup; className?: string }) {
    return (
        <section className={className}>
            <h2 className="pl-[0.3em] text-center text-xs uppercase tracking-[0.3em] text-galatime-inkMuted">
                {group.title}
            </h2>

            <div aria-hidden="true" className="mt-2 border-t-game border-galatime-lineStrong" />

            {/* Each name on its own line under its role, the way the sheet lists them. */}
            <ul className="mt-4 space-y-4">
                {group.entries.map((entry) => (
                    <li key={entry.role ?? entry.names.join(', ')} className="text-center">
                        {entry.role && (
                            <h3 className="mb-1 pl-[0.18em] text-2xs uppercase tracking-[0.18em] text-galatime-inkFaint">
                                {entry.role}
                            </h3>
                        )}
                        {entry.names.map((name) => (
                            <p key={name} className="text-sm text-white">
                                {name}
                            </p>
                        ))}
                    </li>
                ))}
            </ul>
        </section>
    );
}

export function CreditsScreen({ onBack }: CreditsScreenProps) {
    const { t } = useTranslation('credits');

    // Names are literals rather than copy: a person's name is never translated.
    const groups: CreditGroup[] = [
        {
            key: 'story',
            title: t('credits.groups.story'),
            entries: [
                { role: t('credits.roles.narrativeWriter'), names: ['Sérgio Gabriel', 'GamerKnight64'] },
                { role: t('credits.roles.storyWriter'), names: ['Sérgio Gabriel', 'GamerKnight64'] },
            ],
        },
        {
            key: 'artDesign',
            title: t('credits.groups.artDesign'),
            entries: [
                { role: t('credits.roles.environment'), names: ['Sérgio Gabriel'] },
                { role: t('credits.roles.visualEffects'), names: ['Sérgio Gabriel', 'GamerKnight64'] },
                { role: t('credits.roles.extras'), names: ['Sérgio Gabriel', 'GamerKnight64'] },
                { role: t('credits.roles.characterDesign'), names: ['Sérgio Gabriel', 'GamerKnight64', 'Mr Sann'] },
                { role: t('credits.roles.gameEnvironmentDesigner'), names: ['Sérgio Gabriel', 'GamerKnight64'] },
            ],
        },
        {
            key: 'development',
            title: t('credits.groups.development'),
            entries: [{ role: t('credits.roles.programmer'), names: ['Sérgio Gabriel'] }],
        },
        {
            key: 'sound',
            title: t('credits.groups.sound'),
            entries: [
                { role: t('credits.roles.composer'), names: ['Nihhiu', 'Lukas R'] },
                { role: t('credits.roles.producer'), names: ['Nihhiu'] },
                { role: t('credits.roles.soundEffects'), names: ['Nihhiu', 'Lukas R'] },
            ],
        },
        {
            key: 'localization',
            title: t('credits.groups.localization'),
            entries: [{ names: ['Sérgio Gabriel'] }],
        },
    ];

    return (
        <motion.main
            data-focus-nav-root
            className="relative h-dvh overflow-y-auto overflow-x-hidden"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: PAGE_ENTER_TRANSITION }}
            exit={{ opacity: 0, transition: PAGE_FADE_TRANSITION }}
        >
            <div className="relative z-10 mx-auto flex min-h-full w-full max-w-7xl flex-col px-6 py-5 sm:px-10 sm:py-6">
                <TitleMenuHeader title={t('credits.title')} onBack={onBack} />

                {/* The grid reads its own width rather than the window's, so a render scale
                    other than 100% still lays the columns out on what is really visible. */}
                <div className="@container flex flex-1 flex-col justify-center gap-8 py-6">
                    <div className="grid gap-x-8 gap-y-8 @lg:grid-cols-2 @3xl:grid-cols-3 @6xl:grid-cols-5 @6xl:gap-x-0">
                        {groups.map((group) => (
                            <CreditSection
                                key={group.key}
                                group={group}
                                className="@6xl:border-l-game @6xl:border-galatime-lineStrong @6xl:first:border-l-0"
                            />
                        ))}
                    </div>

                    {/* Special Thanks — the closing block, its title set into a full-width rule. */}
                    <section>
                        <div className="flex items-center gap-4">
                            <span aria-hidden="true" className="flex-1 border-t-game border-galatime-lineStrong" />
                            <h2 className="shrink-0 pl-[0.3em] text-xs uppercase tracking-[0.3em] text-galatime-inkMuted">
                                {t('credits.groups.thanks')}
                            </h2>
                            <span aria-hidden="true" className="flex-1 border-t-game border-galatime-lineStrong" />
                        </div>
                        <p className="mt-4 text-center text-sm text-white">
                            {t('credits.thanks.playtesters')}
                        </p>
                        <p className="mt-1 text-center text-sm text-white">
                            {t('credits.thanks.contributors')}
                        </p>
                    </section>
                </div>

                <footer className="shrink-0 border-t-game border-galatime-line pt-4 text-center">
                    <CommonImage
                        src={gtStudioLogoUrl}
                        alt={t('splash.teamAlt')}
                        className="mx-auto h-14 w-auto max-w-[70vw] sm:h-16"
                    />
                    <p className="mt-3 text-xs uppercase tracking-[0.25em] text-galatime-inkFaint">
                        {t('credits.madeWith')}
                    </p>
                </footer>
            </div>
        </motion.main>
    );
}
