import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { PAGE_ENTER_TRANSITION, PAGE_FADE_TRANSITION } from '../../constants/AnimationConstants';
import { BackButton } from '../../components/common/BackButton';
import { TestPlaygroundSidebar } from './test_playground/TestPlaygroundSidebar';
import type { PlaygroundTab } from './test_playground/types';
import { TestMusicPanel } from './test_playground/TestMusicPanel';
import { TestDialoguePanel } from './test_playground/TestDialoguePanel';
import { TestObjectivesPanel, TestMovementPanel } from './test_playground/TestPlaceholderPanels';
import { TestCombatPanel } from './test_playground/TestCombatPanel';
import { TestEntitiesPanel } from './test_playground/TestEntitiesPanel';
import { TestItemsPanel } from './test_playground/TestItemsPanel';
import { TestElementsPanel } from './test_playground/TestElementsPanel';

interface TestPlaygroundScreenProps {
    onBack: () => void;
}

export function TestPlaygroundScreen({ onBack }: TestPlaygroundScreenProps) {
    const { t } = useTranslation(['playground', 'common']);
    const [activeTab, setActiveTab] = useState<PlaygroundTab>('music');

    //region — Tab Data
    const labels: Record<PlaygroundTab, string> = {
        music: t('playground.tabs.music'),
        dialogue: t('playground.tabs.dialogue'),
        combat: t('playground.tabs.combat'),
        objectives: t('playground.tabs.objectives'),
        movement: t('playground.tabs.movement'),
        entities: t('playground.tabs.entities'),
        elements: t('playground.tabs.elements'),
        items: t('playground.tabs.items'),
    };

    const panels: Record<PlaygroundTab, React.ReactNode> = {
        music: <TestMusicPanel />,
        // Resolves its own labels, like the music and entities panels: the dialogue
        // panel now owns enough strings that passing them all down would be noise.
        dialogue: <TestDialoguePanel />,
        combat: <TestCombatPanel />,
        objectives: <TestObjectivesPanel />,
        movement: <TestMovementPanel />,
        entities: <TestEntitiesPanel />,
        elements: <TestElementsPanel />,
        items: <TestItemsPanel />,
    };

    const panel = panels[activeTab];
    //endregion — Tab Data

    //region — Render
    return (
        <motion.main
            className="relative h-dvh overflow-hidden"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: PAGE_ENTER_TRANSITION }}
            exit={{ opacity: 0, transition: PAGE_FADE_TRANSITION }}
        >
            <div className="relative z-10 mx-auto flex h-full w-full flex-col overflow-hidden px-6 py-5 sm:px-10 sm:py-6">
                {/* Header */}
                <header className="grid shrink-0 grid-cols-[1fr_auto_1fr] items-center">
                    <div className="justify-self-start">
                        <BackButton label={t('back')} onClick={onBack} />
                    </div>
                    <div
                        className="relative inline-flex items-center text-center justify-center"
                    >
                        <h1 className="relative z-10 pl-[0.18em] text-2xl uppercase text-white sm:text-3xl">
                            {t('playground.title')}
                        </h1>
                    </div>
                    <span aria-hidden="true" />
                </header>

                {/* Content — the Settings sheet's two columns: rail on the left, panel on the right. */}
                <div className="flex min-h-0 flex-1 flex-col gap-4 py-6 md:flex-row md:gap-0">
                    {/* Rail — on narrow screens it sits above the panel and scrolls inside itself. */}
                    <div className="flex min-h-0 shrink-0 flex-col border-b-game border-galatime-line max-md:max-h-[38vh] max-md:overflow-y-auto md:border-b-0 md:border-r md:border-r-game">
                        <TestPlaygroundSidebar activeTab={activeTab} onChange={setActiveTab} labels={labels} />
                    </div>

                    {/* Tab Panel */}
                    <section className="min-h-0 min-w-0 flex-1 scrollbar-gutter-stable overflow-x-hidden overflow-y-auto p-2 md:pl-6">
                        <AnimatePresence mode="wait">
                            <motion.div
                                key={activeTab}
                                className="h-full"
                                initial={{ opacity: 0 }}
                                animate={{ opacity: 1 }}
                                exit={{ opacity: 0 }}
                                transition={{ duration: 0.18 }}
                            >
                                {panel}
                            </motion.div>
                        </AnimatePresence>
                    </section>
                </div>
            </div>
        </motion.main>
    );
    //endregion — Render
}
