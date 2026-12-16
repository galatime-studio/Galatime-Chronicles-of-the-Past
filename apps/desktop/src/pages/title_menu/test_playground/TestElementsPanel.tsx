import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ElementIcon } from '../../../assets/GalatimeIcon';
import CommonButton from '../../../components/common/CommonButton';
import CommonInput from '../../../components/common/CommonInput';
import CommonLoading from '../../../components/common/CommonLoading';
import CommonTooltip from '../../../components/common/CommonTooltip';
import SettingsGroup from '../../../components/common/SettingsGroup';
import { fetchAttacks } from '../../../controllers/attackController';
import { useSkillTreeLayout } from '../../../hooks/useSkillTreeLayout';
import { getAllElementsDataService } from '../../../services/elementService';
import type { ElementData } from '../../../types/ElementDataType';
import type { PublicAttack } from '../../../types/AttackDataType';
import { getLearnableAttacks } from '../../../utils/skillTreeLayout';
import { runStagedLoad } from '../../../utils/loadingUtils';
import { TestElementInfo } from './components/TestElementInfo';
import { TestElementRelations } from './components/TestElementRelations';
import { TestElementWeaknessMatrix } from './components/TestElementWeaknessMatrix';
import { TestSkillTreeMap } from './components/TestSkillTreeMap';
import { groupElementsByType, humanizeElementType } from './elementGroups';

/** The element the page opens on. */
const DEFAULT_ELEMENT_ID = 'aqua';

/**
 * How tall the skill tree map is drawn inside the scrolling page.
 *
 * The map pans and zooms on its own, so it needs a frame of its own: left to the
 * page it would grow with the tree and the page would never stop scrolling.
 */
const SKILL_TREE_FRAME = 'h-[30rem]';

/**
 * The element page of the playground: every element of the catalogue, one at a time, and the
 * four things worth knowing about the selected one — what it is, how it relates to the other
 * elements, how it fares against them and the skill trees it opens — all on one page, which
 * scrolls.
 *
 * Loading is staged instead of combined: the element catalogue paints the page first, the
 * skill catalogue fills the tree section once it is ready, and the map itself is laid out off
 * the main thread behind its own loading state, so opening a page with a large tree never
 * freezes the interface.
 */
export function TestElementsPanel() {
    const { t } = useTranslation('playground');
    const [elements, setElements] = useState<ElementData[] | null>(null);
    const [attacks, setAttacks] = useState<PublicAttack[] | null>(null);
    const [selectedElementId, setSelectedElementId] = useState(DEFAULT_ELEMENT_ID);
    const [activeTreeId, setActiveTreeId] = useState<string | null>(null);
    const [query, setQuery] = useState('');
    const [loadFailed, setLoadFailed] = useState(false);

    useEffect(() => {
        const controller = new AbortController();

        async function load() {
            try {
                await runStagedLoad(
                    [
                        {
                            id: 'elements',
                            run: () => getAllElementsDataService(),
                        },
                        {
                            id: 'skills',
                            run: () => fetchAttacks(),
                        },
                    ],
                    {
                        signal: controller.signal,
                        onStageComplete: ({ stageId }, result) => {
                            // Each stage paints as soon as it lands: the page appears with the
                            // catalogue and the skill tree section keeps its own loading state
                            // until the skills arrive.
                            if (stageId === 'elements') setElements(result as ElementData[]);
                            if (stageId === 'skills') setAttacks(result as PublicAttack[]);
                        },
                    },
                );
            } catch (error) {
                if (controller.signal.aborted) return;
                console.error('Failed to load the element playground:', error);
                setLoadFailed(true);
            }
        }

        void load();

        return () => {
            controller.abort();
        };
    }, []);

    /**
     * The label a kind is shown under.
     *
     * A kind the game has no word for keeps its own name, spelled out: the bands of
     * the picker are read from the catalogue, not from a list written here.
     */
    const labelForType = useMemo(
        () => (type: string) => t(`playground.elements.groups.${type}`, {
            defaultValue: humanizeElementType(type),
        }),
        [t],
    );

    /** The catalogue, filtered by the search and grouped by kind. */
    const groups = useMemo(() => {
        if (!elements) return [];
        const needle = query.trim().toLowerCase();
        const matches = needle
            ? elements.filter((element) => element.name.toLowerCase().includes(needle)
                || element.id.toLowerCase().includes(needle))
            : elements;
        return groupElementsByType(matches, labelForType);
    }, [elements, query, labelForType]);

    const selectedElement = useMemo(
        () => (elements
            ? elements.find((element) => element.id === selectedElementId) ?? elements[0] ?? null
            : null),
        [elements, selectedElementId],
    );

    /** The skill trees the selected element opens; each one is a page of its own. */
    const trees = selectedElement?.skillTrees ?? [];
    const activeTree = activeTreeId && trees.includes(activeTreeId) ? activeTreeId : trees[0] ?? null;

    const visibleAttacks = useMemo(() => {
        if (!attacks || !selectedElement || !activeTree) return [];
        // The learnability rules stay shared: the set of learnable skills is computed against the
        // selected element, then filtered by the tree on screen.
        const learnable = getLearnableAttacks(attacks, [selectedElement]);
        return learnable.filter((attack) => attack.element_id === activeTree);
    }, [attacks, selectedElement, activeTree]);

    const { layout, loading: layoutLoading } = useSkillTreeLayout(
        attacks && selectedElement ? visibleAttacks : null,
    );

    function selectElement(element: ElementData) {
        setSelectedElementId(element.id);
        // The page follows the element just picked: it opens on the tree that element heads.
        setActiveTreeId(element.skillTrees[0] ?? null);
    }

    if (elements === null) {
        if (loadFailed) {
            return (
                <div
                    role="alert"
                    className="flex h-full items-center justify-center text-sm text-red-200/80"
                >
                    {t('playground.elements.loadError')}
                </div>
            );
        }

        return (
            <div className="flex h-full items-center justify-center">
                <CommonLoading label={t('playground.elements.loading')} />
            </div>
        );
    }

    if (!selectedElement) {
        return (
            <div className="flex h-full items-center justify-center text-sm text-galatime-inkFaint">
                {t('playground.elements.empty')}
            </div>
        );
    }

    const skillsLoaded = attacks !== null;

    return (
        <div className="flex h-full min-h-0 flex-col gap-3">
            {/* The picker holds the whole catalogue — the playground is a dev bench, so nothing
                is hidden from it — and only one element is selected at a time. It is a single
                horizontal strip: the catalogue is long, the information of the element is what
                the page is about, and a strip that only scrolls sideways leaves the height of
                the page to the thing the reader came for. */}
            <div className="flex shrink-0 items-center gap-3">
                <div className="w-56 shrink-0">
                    <CommonInput
                        variant="bare"
                        title={t('playground.elements.search')}
                        placeholder={t('playground.elements.search')}
                        value={query}
                        onChange={setQuery}
                        maxCharacters={40}
                        containerClassName="items-stretch"
                        inputClassName="text-sm"
                    />
                </div>

                <div className="min-w-0 flex-1 overflow-x-auto pb-2 pl-1">
                    {groups.length === 0 ? (
                        <p className="text-xs text-galatime-inkFaint">{t('playground.elements.searchEmpty')}</p>
                    ) : (
                        <div className="flex items-center gap-4">
                            {groups.map((group) => (
                                <div key={group.type} className="flex shrink-0 items-center gap-2">
                                    {/* The band names its own elements: the header stands at the
                                        head of the band and scrolls with it. */}
                                    <span className="flex shrink-0 items-center gap-1.5 pr-1">
                                        <span className="text-xs uppercase tracking-[0.15em] text-galatime-inkFaint">
                                            {group.label}
                                        </span>
                                        <span className="text-xs text-galatime-lineStrong">{group.elements.length}</span>
                                    </span>
                                    <div className="flex shrink-0 items-center gap-1.5">
                                        {group.elements.map((element) => {
                                            const isSelected = element.id === selectedElement.id;

                                            return (
                                                <CommonButton
                                                    key={element.id}
                                                    variant="ghost"
                                                    size="md"
                                                    selected={isSelected}
                                                    aria-pressed={isSelected}
                                                    onPress={() => selectElement(element)}
                                                    className="normal-case tracking-normal gap-2 px-3 py-1.5"
                                                >
                                                    <ElementIcon id={element.id} className="h-6 w-6" />
                                                    <span className="normal-case">{element.name}</span>
                                                </CommonButton>
                                            );
                                        })}
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            </div>

            {/* One page, one scroll: the information, the relations, the weakness table and the
                skill tree of the selected element, stacked as the Settings sheet stacks its groups
                inside one bordered island — same header strip, same dividers, same rhythm. */}
            <div className="min-h-0 flex-1 overflow-y-auto pr-1">
                <div className="border-game border-galatime-line bg-galatime-panelSunken">
                    <SettingsGroup title={t('playground.elements.sections.info')}>
                        <TestElementInfo
                            element={selectedElement}
                            elements={elements}
                            typeLabel={labelForType(selectedElement.type)}
                        />
                    </SettingsGroup>

                    <SettingsGroup title={t('playground.elements.info.relations')}>
                        <TestElementRelations element={selectedElement} elements={elements} />
                    </SettingsGroup>

                    <SettingsGroup title={t('playground.elements.sections.weaknesses')} count={elements.length}>
                        <div className="px-5 py-5">
                            <TestElementWeaknessMatrix element={selectedElement} elements={elements} />
                        </div>
                    </SettingsGroup>

                    <SettingsGroup
                        title={t('playground.elements.sections.skillTree')}
                        count={skillsLoaded ? visibleAttacks.length : undefined}
                    >
                        <div className="px-5 py-5">
                            <div className={`relative ${SKILL_TREE_FRAME} overflow-hidden border-game border-galatime-line bg-galatime-background`}>
                                <div className="pointer-events-none absolute inset-0 opacity-30 bg-[linear-gradient(to_right,rgba(255,255,255,0.035)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.035)_1px,transparent_1px)] bg-size-[32px_32px]" />
                                {!skillsLoaded ? (
                                    loadFailed ? (
                                        <div
                                            role="alert"
                                            className="relative flex h-full items-center justify-center px-4 text-center text-sm text-red-200/80"
                                        >
                                            {t('playground.elements.skillTree.loadError')}
                                        </div>
                                    ) : (
                                        <div className="relative flex h-full items-center justify-center px-4">
                                            <CommonLoading
                                                variant="section"
                                                label={t('playground.elements.skillTree.loadingCatalogue')}
                                            />
                                        </div>
                                    )
                                ) : !activeTree || visibleAttacks.length === 0 ? (
                                    <div className="relative flex h-full items-center justify-center px-4 text-center text-sm text-galatime-inkFaint">
                                        {t('playground.elements.skillTree.empty')}
                                    </div>
                                ) : layoutLoading || !layout ? (
                                    <div className="relative flex h-full items-center justify-center px-4">
                                        <CommonLoading
                                            variant="section"
                                            label={t('playground.elements.skillTree.loadingLayout')}
                                        />
                                    </div>
                                ) : (
                                    <TestSkillTreeMap layout={layout} />
                                )}

                                {/* Pagination: one page per skill tree the element opens. It is the
                                    same island the zoom controls use, standing on the other side of
                                    the map and wrapping its own pages. */}
                                {trees.length > 0 && (
                                    <nav
                                        aria-label={t('playground.elements.skillTree.pages')}
                                        className="absolute left-3 top-1/2 z-10 flex -translate-y-1/2 flex-col items-center gap-1 border-game border-galatime-line bg-black/50 p-1"
                                        onPointerDown={(event) => event.stopPropagation()}
                                    >
                                        {trees.map((treeId) => {
                                            const tree = elements.find((element) => element.id === treeId);
                                            const isActive = treeId === activeTree;

                                            return (
                                                <CommonTooltip key={treeId} content={tree?.name ?? treeId}>
                                                    <CommonButton
                                                        variant="ghost"
                                                        selected={isActive}
                                                        aria-pressed={isActive}
                                                        aria-label={tree?.name ?? treeId}
                                                        onPress={() => setActiveTreeId(treeId)}
                                                        className="h-7 w-7 p-0"
                                                    >
                                                        <ElementIcon id={treeId} className="h-5 w-5" />
                                                    </CommonButton>
                                                </CommonTooltip>
                                            );
                                        })}
                                    </nav>
                                )}
                            </div>
                        </div>
                    </SettingsGroup>
                </div>
            </div>
        </div>
    );
}
