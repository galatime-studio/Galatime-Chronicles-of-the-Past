import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { focusNavAttributes } from '@/context/FocusNavigationContext';
import { ElementIcon, UNKNOWN_ELEMENT_ICON } from '@/assets/GalatimeIcon';
import CommonButton from '@/components/common/CommonButton';
import CommonImage from '@/components/common/CommonImage';
import CommonLoading from '@/components/common/CommonLoading';
import CommonTooltip from '@/components/common/CommonTooltip';
import DialogueFrame from '@/components/common/DialogueFrame';
import { SkillTreeMap, type SkillTreeNodeView } from '@/components/game/skills/SkillTreeMap';
import type { SkillNodeAction } from '@/components/game/skills/SkillNodeTooltip';
import { MAX_SKILL_LEVEL } from '@/constants/CombatConstants';
import {
    getProtagonistTabIds,
    PROTAGONIST_LOADOUT_SLOT_COUNT,
    PROTAGONIST_VETUS_TAB_ID,
    PROTAGONIST_VIS_SKILLS_FOR_CHOSEN_TABS,
    PROTAGONIST_VIS_TAB_ID,
} from '@/constants/ProtagonistConstants';
import { playSfx } from '@/controllers/audioController';
import { useSkillTreeLayout } from '@/hooks/useSkillTreeLayout';
import { applySkillLevel, skillLevelLabel, skillTierChangesOutput } from '@/services/combat/skillLevels';
import { getItemDefinition } from '@/services/inventory/itemService';
import {
    missingRequiredItemIds,
    protagonistSkillLevel,
    requiredItemIds,
    skillUpgradeCost,
    type ProtagonistSkillError,
} from '@/services/protagonistService';
import type { PublicAttack } from '@/types/AttackDataType';
import { getElementDataSync } from '@/types/ElementDataType';
import type { FocusNavAttributes } from '@/types/FocusNavigationType';
import type { PlayerProgression } from '@/types/ProgressionType';
import type { ProtagonistData } from '@/types/ProtagonistType';
import { getRequiredAttackIds } from '@/utils/skillTreeLayout';
import {
    getDefaultSurvivalSkillTreeTab,
    getVisibleSurvivalSkillTreeSkills,
    isSurvivalSkillTreeTabUnlocked,
} from './survivalSkillTreeModel';

interface SurvivalSkillTreeProps {
    protagonist: ProtagonistData;
    progression: PlayerProgression;
    /** The run bag, read for Vetus tomes when learning and opening the tab. */
    inventory: Readonly<Record<string, number>>;
    /** The full skill catalogue, already loaded by the run's preparation stage. */
    attacks: readonly PublicAttack[];
    onLearnSkill: (skillId: string) => Promise<ProtagonistSkillError | null>;
    onUpgradeSkill: (skillId: string) => Promise<ProtagonistSkillError | null>;
    onEquipSkill: (skillId: string, slotIndex: number) => void;
    onUnequipSkill: (slotIndex: number) => void;
    /** Hides the panel's own chrome when hosted inside the Character area. */
    embedded?: boolean;
}

/**
 * The protagonist's skill trees, opened from the Survival marketplace.
 *
 * Tabs cover the universal trees and the two chosen elements only. A tab shows
 * the roots of its tree, the learned skills and the children of learned skills;
 * every other node stays hidden until its parent is learned. Learning spends
 * SKP through the screen callback, which owns persistence; equipping fills one
 * of the four combat loadout slots.
 *
 * When embedded in Character, the tree drops its explanatory chrome: the map
 * fills the upper stage, four loadout slots sit along the bottom, hovering a
 * node offers Learn / Upgrade in its tooltip (double-click also activates it),
 * and selecting a learned skill then clicking a slot places or replaces it the
 * same way Party places a recruit.
 */
export function SurvivalSkillTree({
    protagonist,
    progression,
    inventory,
    attacks,
    onLearnSkill,
    onUpgradeSkill,
    onEquipSkill,
    onUnequipSkill,
    embedded = false,
}: SurvivalSkillTreeProps) {
    const { t } = useTranslation(['survival']);
    const [activeTab, setActiveTab] = useState(() => getDefaultSurvivalSkillTreeTab(protagonist));
    const [selectedSkillId, setSelectedSkillId] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [learnError, setLearnError] = useState<ProtagonistSkillError | null>(null);
    const [upgradeError, setUpgradeError] = useState<ProtagonistSkillError | null>(null);

    const tabIds = useMemo(
        () => getProtagonistTabIds(protagonist.elements),
        [protagonist.elements],
    );
    const attackById = useMemo(
        () => new Map(attacks.map((attack) => [attack.id, attack])),
        [attacks],
    );
    const learned = useMemo(
        () => new Set(protagonist.learnedSkillIds),
        [protagonist.learnedSkillIds],
    );
    const tabUnlocked = isSurvivalSkillTreeTabUnlocked(activeTab, attacks, protagonist, inventory);
    const visLearned = useMemo(
        () => attacks.filter((attack) => attack.element_id === PROTAGONIST_VIS_TAB_ID && learned.has(attack.id)).length,
        [attacks, learned],
    );
    const visibleSkills = useMemo(
        () => getVisibleSurvivalSkillTreeSkills(activeTab, attacks, protagonist, inventory),
        [activeTab, attacks, protagonist, inventory],
    );

    const { layout, loading: layoutLoading } = useSkillTreeLayout(
        visibleSkills.length > 0 ? visibleSkills : null,
    );

    const nodeViews = useMemo(() => {
        const views: Record<string, SkillTreeNodeView> = {};
        for (const skill of visibleSkills) {
            const required = getRequiredAttackIds(skill);
            const hasBooks = missingRequiredItemIds(skill, inventory).length === 0;
            const status = learned.has(skill.id)
                ? 'learned'
                : required.every((id) => learned.has(id)) && hasBooks
                    ? 'learnable'
                    : 'locked';
            const slot = protagonist.loadout.indexOf(skill.id);
            views[skill.id] = {
                status,
                equippedSlot: slot >= 0 ? slot : null,
                level: protagonistSkillLevel(protagonist, skill.id),
            };
        }
        return views;
    }, [visibleSkills, learned, inventory, protagonist]);

    const selected = selectedSkillId ? attackById.get(selectedSkillId) ?? null : null;
    const selectedNode = selected ? nodeViews[selected.id] : undefined;
    const selectedStatus = selectedNode?.status ?? (selected && learned.has(selected.id) ? 'learned' : 'locked');
    const selectedSlot = selected ? protagonist.loadout.indexOf(selected.id) : -1;
    const selectedLevel = selected ? protagonistSkillLevel(protagonist, selected.id) : 1;
    const selectedName = selected ? applySkillLevel(selected, selectedLevel).name : '';
    const cost = selected?.learning_cost?.experience_points ?? 0;
    const upgradeCost = selected ? skillUpgradeCost(selected) : 0;
    const upgradeAvailable = selected !== null
        && selectedStatus === 'learned'
        && selectedLevel < MAX_SKILL_LEVEL
        && skillTierChangesOutput(selected, selectedLevel + 1);
    const missingRequired = selected
        ? getRequiredAttackIds(selected).filter((id) => !learned.has(id))
        : [];
    const missingNames = missingRequired.map((id) => attackById.get(id)?.name ?? id);
    const missingRequiredItems = selected ? missingRequiredItemIds(selected, inventory) : [];
    const requiredItemNames = selected
        ? requiredItemIds(selected).map((itemId) => getItemDefinition(itemId)?.name ?? itemId)
        : [];
    const canLearn = selected !== null
        && selectedStatus !== 'learned'
        && missingRequired.length === 0
        && missingRequiredItems.length === 0
        && progression.skillPoints >= cost
        && !busy;
    const canUpgrade = upgradeAvailable
        && progression.skillPoints >= upgradeCost
        && !busy;

    function selectTab(tabId: string) {
        setActiveTab(tabId);
        setSelectedSkillId(null);
        setLearnError(null);
        setUpgradeError(null);
    }

    async function learnSkill(skillId: string) {
        if (busy) return;
        setBusy(true);
        setLearnError(null);
        try {
            const error = await onLearnSkill(skillId);
            if (error) {
                setLearnError(error);
                playSfx('denied');
            }
        } catch {
            setLearnError('unknown_skill');
            playSfx('denied');
        } finally {
            setBusy(false);
        }
    }

    async function upgradeSkill(skillId: string) {
        if (busy) return;
        setBusy(true);
        setUpgradeError(null);
        try {
            const error = await onUpgradeSkill(skillId);
            if (error) {
                setUpgradeError(error);
                playSfx('denied');
            }
        } catch {
            setUpgradeError('unknown_skill');
            playSfx('denied');
        } finally {
            setBusy(false);
        }
    }

    async function learnSelected() {
        if (!selected || !canLearn || busy) return;
        await learnSkill(selected.id);
    }

    async function upgradeSelected() {
        if (!selected || !canUpgrade || busy) return;
        await upgradeSkill(selected.id);
    }

    /** Per-node Learn / Upgrade action for the hover tooltip and double-click. */
    const getNodeAction = useCallback((skill: PublicAttack): SkillNodeAction | undefined => {
        const status = nodeViews[skill.id]?.status ?? (learned.has(skill.id) ? 'learned' : 'locked');
        const level = protagonistSkillLevel(protagonist, skill.id);
        if (status !== 'learned') {
            const skillCost = skill.learning_cost?.experience_points ?? 0;
            const ready = getRequiredAttackIds(skill).every((id) => learned.has(id))
                && missingRequiredItemIds(skill, inventory).length === 0
                && progression.skillPoints >= skillCost
                && !busy;
            return {
                label: t('survival.skillTree.detail.learnShort'),
                ariaLabel: t('survival.skillTree.detail.learnAria', { name: skill.name, cost: skillCost }),
                disabled: !ready,
                onPress: () => { void learnSkill(skill.id); },
            };
        }
        if (level < MAX_SKILL_LEVEL && skillTierChangesOutput(skill, level + 1)) {
            const skillUpgradeCostValue = skillUpgradeCost(skill);
            return {
                label: t('survival.skillTree.detail.upgradeShort'),
                ariaLabel: t('survival.skillTree.detail.upgradeAria', {
                    name: applySkillLevel(skill, level).name,
                    level: skillLevelLabel(level + 1),
                    cost: skillUpgradeCostValue,
                }),
                disabled: progression.skillPoints < skillUpgradeCostValue || busy,
                onPress: () => { void upgradeSkill(skill.id); },
            };
        }
        return undefined;
    }, [nodeViews, learned, protagonist, inventory, progression.skillPoints, busy, t]);

    const handleNodeSelect = (skill: PublicAttack) => {
        setSelectedSkillId((current) => current === skill.id ? null : skill.id);
        setLearnError(null);
        setUpgradeError(null);
    };

    const handleNodeActivate = (skill: PublicAttack) => {
        getNodeAction(skill)?.onPress();
    };

    /** Party-style placement: pick a learned skill, then click any slot to place or replace it. */
    const handleSlotClick = (index: number) => {
        playSfx('click');
        const source = selectedSkillId && learned.has(selectedSkillId) ? selectedSkillId : null;
        if (source) {
            onEquipSkill(source, index);
            setSelectedSkillId(null);
            return;
        }
        const occupant = protagonist.loadout[index];
        if (occupant) {
            setSelectedSkillId((current) => current === occupant ? null : occupant);
        }
    };

    const lockedMessage = activeTab === PROTAGONIST_VETUS_TAB_ID
        ? t('survival.skillTree.locked.vetus')
        : t('survival.skillTree.locked.chosen', {
            required: PROTAGONIST_VIS_SKILLS_FOR_CHOSEN_TABS,
            learned: visLearned,
        });

    const characterFocus = useCallback(
        (key: string, neighbors?: { up?: string | null }): FocusNavAttributes | undefined =>
            embedded ? focusNavAttributes({ id: `character-st-${key}`, neighbors }) : undefined,
        [embedded],
    );

    const elementRail = (
        <nav
            aria-label={t('survival.skillTree.tabsLabel')}
            className="absolute left-3 top-1/2 z-20 flex -translate-y-1/2 flex-col items-center gap-1 border-game border-galatime-line bg-black/50 p-1"
            onPointerDown={(event) => event.stopPropagation()}
        >
            {tabIds.map((tabId, index) => {
                const elementName = getElementDataSync(tabId)?.name ?? tabId;
                const active = tabId === activeTab;
                return (
                    <CommonTooltip key={tabId} content={elementName}>
                        <CommonButton
                            variant="ghost"
                            selected={active}
                            aria-pressed={active}
                            aria-label={elementName}
                            onPress={() => selectTab(tabId)}
                            {...characterFocus(`tab-${tabId}`, index === 0 ? { up: '@first:character-tabs' } : undefined)}
                            className="h-7 w-7 p-0"
                        >
                            <ElementIcon id={tabId} className="h-5 w-5" />
                        </CommonButton>
                    </CommonTooltip>
                );
            })}
        </nav>
    );

    const mapContent = !tabUnlocked ? (
        embedded ? (
            <div className="relative flex h-full items-center justify-center">
                <ElementIcon id={activeTab} className="h-14 w-14 opacity-50 grayscale" />
            </div>
        ) : (
            <div className="relative flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
                <ElementIcon id={activeTab} className="h-14 w-14 opacity-50 grayscale" />
                <p className="text-sm uppercase tracking-[0.16em] text-white">
                    {getElementDataSync(activeTab)?.name ?? activeTab}
                </p>
                <p className="max-w-sm text-xs leading-relaxed text-galatime-inkMuted">
                    {lockedMessage}
                </p>
            </div>
        )
    ) : visibleSkills.length === 0 ? (
        embedded ? null : (
            <div className="relative flex h-full items-center justify-center px-4 text-center text-sm text-galatime-inkFaint">
                {t('survival.skillTree.map.empty')}
            </div>
        )
    ) : layoutLoading || !layout ? (
        <div className="relative flex h-full items-center justify-center px-4">
            <CommonLoading
                variant="section"
                label={t('survival.skillTree.map.loadingLayout')}
            />
        </div>
    ) : (
        <SkillTreeMap
            layout={layout}
            labels={{
                zoomIn: t('survival.skillTree.map.zoomIn'),
                zoomOut: t('survival.skillTree.map.zoomOut'),
                fitView: t('survival.skillTree.map.fitView'),
            }}
            nodeViews={nodeViews}
            selectedSkillId={selectedSkillId}
            focusAttributes={embedded ? (key) => characterFocus(key) : undefined}
            onSelectNode={embedded ? handleNodeSelect : (skill) => {
                setSelectedSkillId(skill.id);
                setLearnError(null);
                setUpgradeError(null);
            }}
            onActivateNode={embedded ? handleNodeActivate : undefined}
            getNodeAction={embedded ? getNodeAction : undefined}
        />
    );

    const mapStage = (
        <div className={`relative overflow-hidden border-game border-galatime-line bg-gradient-to-b from-galatime-darkHover via-galatime-dark to-galatime-background ${
            embedded ? 'h-full min-h-0' : 'min-h-96 lg:min-h-0'
        }`}>
            <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-galatime-line opacity-20 [mask-image:linear-gradient(to_right,black_1px,transparent_1px),linear-gradient(to_bottom,black_1px,transparent_1px)] [mask-size:32px_32px]"
            />
            {elementRail}
            {mapContent}
        </div>
    );

    if (embedded) {
        const placing = selectedSkillId !== null && learned.has(selectedSkillId);
        return (
            <div data-focus-spatial-scope className="flex h-full min-h-0 flex-col gap-3 overflow-hidden">
                <div className="relative min-h-0 flex-1">{mapStage}</div>
                <div className="flex h-32 shrink-0 items-center justify-center gap-0.5">
                    {Array.from({ length: PROTAGONIST_LOADOUT_SLOT_COUNT }, (_, index) => {
                        const skillId = protagonist.loadout[index];
                        const skill = skillId ? attackById.get(skillId) : undefined;
                        const skillName = skill
                            ? applySkillLevel(skill, protagonistSkillLevel(protagonist, skill.id)).name
                            : undefined;
                        const highlighted = placing || (skillId !== null && selectedSkillId === skillId);
                        return (
                            <div key={index} className="flex min-w-0 justify-center">
                                <button
                                    type="button"
                                    aria-pressed={skillId !== null && selectedSkillId === skillId}
                                    aria-label={`${t('survival.skillTree.loadout.slot', { slot: index + 1 })}${skillName ? ` · ${skillName}` : ` · ${t('survival.skillTree.loadout.empty')}`}`}
                                    onMouseEnter={() => playSfx('hover')}
                                    onClick={() => handleSlotClick(index)}
                                    {...characterFocus(`loadout-slot-${index}`)}
                                    className="group relative flex size-24 flex-col items-center justify-center gap-1 bg-galatime-panelInset"
                                >
                                    <span className="absolute left-2 top-2 z-30 text-2xs text-galatime-ink">
                                        {index + 1}
                                    </span>
                                    {skill ? (
                                        <CommonImage
                                            src={`/images/skills/${skill.element_id}/${skill.id}.png`}
                                            alt=""
                                            className="h-12 w-12 shrink-0"
                                            fallbackSrc={UNKNOWN_ELEMENT_ICON}
                                        />
                                    ) : (
                                        <ElementIcon
                                            id={activeTab}
                                            aria-hidden="true"
                                            className="h-10 w-10 opacity-25"
                                        />
                                    )}
                                    {skillName && (
                                        <span className="w-full truncate px-1 text-center font-custom text-2xs capitalize text-galatime-inkMuted">
                                            {skillName}
                                        </span>
                                    )}
                                    {highlighted ? (
                                        <DialogueFrame inset="compact" cornerSize="sm" className="z-30" />
                                    ) : (
                                        <DialogueFrame
                                            inset="compact"
                                            cornerSize="sm"
                                            className="z-30 opacity-0 transition-opacity duration-200 group-hover:opacity-60 group-focus-visible:opacity-100"
                                        />
                                    )}
                                </button>
                            </div>
                        );
                    })}
                </div>
            </div>
        );
    }

    return (
        <div className="flex flex-col lg:min-h-0 lg:flex-1 lg:overflow-hidden border-game border-galatime-line bg-galatime-dark/50">
            <div className="flex shrink-0 items-center justify-between gap-3 border-b-game border-galatime-line px-3 py-2">
                <h2 className="text-xs uppercase tracking-[0.3em] text-galatime-inkFaint">
                    {t('survival.skillTree.title')}
                </h2>
                <p className="text-xs text-galatime-accent">
                    {t('survival.skillTree.skillPointsOwned', { total: progression.skillPoints })}
                </p>
            </div>

            <div className="grid min-h-0 flex-1 gap-3 p-3 sm:p-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
                {mapStage}

                <aside className="flex flex-col gap-3 lg:min-h-0 lg:overflow-y-auto">
                    <div className="border-game border-galatime-line bg-galatime-darkHover/40 p-3">
                        {!selected ? (
                            <p className="text-xs leading-relaxed text-galatime-inkFaint">
                                {t('survival.skillTree.detail.placeholder')}
                            </p>
                        ) : (
                            <>
                                <div className="flex items-start gap-2">
                                    <CommonImage
                                        src={`/images/skills/${selected.element_id}/${selected.id}.png`}
                                        alt=""
                                        className="h-10 w-10 shrink-0"
                                        fallbackSrc={UNKNOWN_ELEMENT_ICON}
                                    />
                                    <div className="min-w-0">
                                        <p className="text-xs uppercase tracking-[0.12em] text-white">
                                            {selectedName}
                                        </p>
                                        <p className={`mt-0.5 text-xs uppercase tracking-[0.12em] ${
                                            selectedStatus === 'learned'
                                                ? 'text-galatime-success'
                                                : selectedStatus === 'learnable'
                                                    ? 'text-galatime-accent'
                                                    : 'text-galatime-inkFaint'
                                        }`}>
                                            {t(`survival.skillTree.status.${selectedStatus}`)}
                                        </p>
                                    </div>
                                </div>

                                {selected.description?.trim() && (
                                    <p className="mt-2 text-xs leading-relaxed text-galatime-inkMuted">
                                        {selected.description.trim()}
                                    </p>
                                )}

                                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-galatime-inkFaint">
                                    <span>{t('survival.skillTree.detail.cost', { cost })}</span>
                                    {requiredItemNames.length > 0 && (
                                        <span>
                                            {t('survival.skillTree.detail.requiresItems', {
                                                items: requiredItemNames.join(', '),
                                            })}
                                        </span>
                                    )}
                                    {selectedSlot >= 0 && (
                                        <span className="text-galatime-accent">
                                            {t('survival.skillTree.detail.equipped', { slot: selectedSlot + 1 })}
                                        </span>
                                    )}
                                </div>

                                {missingNames.length > 0 && (
                                    <p className="mt-2 text-xs leading-relaxed text-galatime-warning">
                                        {t('survival.skillTree.detail.prerequisites', {
                                            skills: missingNames.join(', '),
                                        })}
                                    </p>
                                )}

                                {selectedStatus === 'learned' ? (
                                    <>
                                        <div className="mt-3 border-t-game border-galatime-line pt-2.5">
                                            <div className="flex items-center justify-between gap-2">
                                                <p className="text-xs uppercase tracking-[0.12em] text-galatime-inkFaint">
                                                    {t('survival.skillTree.detail.level', {
                                                        level: skillLevelLabel(selectedLevel),
                                                        max: skillLevelLabel(MAX_SKILL_LEVEL),
                                                    })}
                                                </p>
                                                {selectedLevel >= MAX_SKILL_LEVEL && (
                                                    <span className="text-xs uppercase tracking-[0.12em] text-galatime-accent">
                                                        {t('survival.skillTree.detail.maxLevel')}
                                                    </span>
                                                )}
                                            </div>
                                            {selectedLevel < MAX_SKILL_LEVEL && (
                                                upgradeAvailable ? (
                                                    <>
                                                        <CommonButton
                                                            variant="primary"
                                                            size="sm"
                                                            className="mt-2 w-full justify-center"
                                                            disabled={!canUpgrade}
                                                            aria-label={t('survival.skillTree.detail.upgradeAria', {
                                                                name: selectedName,
                                                                level: skillLevelLabel(selectedLevel + 1),
                                                                cost: upgradeCost,
                                                            })}
                                                            onPress={() => { void upgradeSelected(); }}
                                                        >
                                                            {t('survival.skillTree.detail.upgrade', { cost: upgradeCost })}
                                                        </CommonButton>
                                                        {(upgradeError || progression.skillPoints < upgradeCost) && (
                                                            <p className="mt-2 text-xs leading-relaxed text-galatime-warning">
                                                                {upgradeError
                                                                    ? t(`survival.skillTree.errors.${upgradeError}`)
                                                                    : t('survival.skillTree.errors.not_enough_skill_points')}
                                                            </p>
                                                        )}
                                                    </>
                                                ) : (
                                                    <p className="mt-2 text-xs leading-relaxed text-galatime-inkFaint">
                                                        {t('survival.skillTree.detail.noUpgrade')}
                                                    </p>
                                                )
                                            )}
                                        </div>

                                        <div className="mt-3">
                                            <p className="text-xs uppercase tracking-[0.12em] text-galatime-inkFaint">
                                                {t('survival.skillTree.loadout.title')}
                                            </p>
                                            <div className="mt-1.5 grid grid-cols-4 gap-1">
                                                {Array.from({ length: PROTAGONIST_LOADOUT_SLOT_COUNT }, (_, index) => {
                                                    const active = selectedSlot === index;
                                                    return (
                                                        <CommonButton
                                                            key={index}
                                                            variant="outline"
                                                            size="sm"
                                                            selected={active}
                                                            aria-pressed={active}
                                                            disabled={busy}
                                                            aria-label={t('survival.skillTree.detail.equipAria', {
                                                                name: selectedName,
                                                                slot: index + 1,
                                                            })}
                                                            onPress={() => {
                                                                if (!active) onEquipSkill(selected.id, index);
                                                            }}
                                                            className="justify-center px-1 text-xs"
                                                        >
                                                            {t('survival.skillTree.detail.equip', { slot: index + 1 })}
                                                        </CommonButton>
                                                    );
                                                })}
                                            </div>
                                            {selectedSlot >= 0 && (
                                                <CommonButton
                                                    variant="ghost"
                                                    size="sm"
                                                    className="mt-2 w-full justify-center"
                                                    onPress={() => onUnequipSkill(selectedSlot)}
                                                >
                                                    {t('survival.skillTree.detail.unequip')}
                                                </CommonButton>
                                            )}
                                        </div>
                                    </>
                                ) : (
                                    <div className="mt-3">
                                        <CommonButton
                                            variant="primary"
                                            className="w-full justify-center"
                                            disabled={!canLearn}
                                            aria-label={t('survival.skillTree.detail.learnAria', {
                                                name: selected.name,
                                                cost,
                                            })}
                                            onPress={() => { void learnSelected(); }}
                                        >
                                            {t('survival.skillTree.detail.learn', { cost })}
                                        </CommonButton>
                                        {(learnError
                                            || missingRequired.length > 0
                                            || missingRequiredItems.length > 0
                                            || progression.skillPoints < cost) && (
                                            <p className="mt-2 text-xs leading-relaxed text-galatime-warning">
                                                {learnError
                                                    ? t(`survival.skillTree.errors.${learnError}`)
                                                    : missingRequired.length > 0
                                                        ? t('survival.skillTree.errors.missing_prerequisites')
                                                        : missingRequiredItems.length > 0
                                                            ? t('survival.skillTree.errors.missing_required_items')
                                                            : t('survival.skillTree.errors.not_enough_skill_points')}
                                            </p>
                                        )}
                                    </div>
                                )}
                            </>
                        )}
                    </div>

                    <div className="border-game border-galatime-line bg-galatime-darkHover/40 p-3">
                        <p className="text-xs uppercase tracking-[0.2em] text-galatime-inkFaint">
                            {t('survival.skillTree.loadout.title')}
                        </p>
                        <ul className="mt-2 grid gap-1.5">
                            {protagonist.loadout.map((skillId, index) => {
                                const skill = skillId ? attackById.get(skillId) : undefined;
                                const skillName = skill
                                    ? applySkillLevel(skill, protagonistSkillLevel(protagonist, skill.id)).name
                                    : undefined;
                                return (
                                    <li
                                        key={index}
                                        className="flex items-center gap-2 border-game border-galatime-line bg-galatime-background p-1.5"
                                    >
                                        <span className="w-3 shrink-0 text-xs leading-none text-galatime-inkFaint">
                                            {index + 1}
                                        </span>
                                        {skill && (
                                            <CommonImage
                                                src={`/images/skills/${skill.element_id}/${skill.id}.png`}
                                                alt=""
                                                className="h-6 w-6 shrink-0"
                                                fallbackSrc={UNKNOWN_ELEMENT_ICON}
                                            />
                                        )}
                                        <span className="min-w-0 flex-1 truncate text-xs text-white">
                                            {skillName ?? t('survival.skillTree.loadout.empty')}
                                        </span>
                                        {skillId && (
                                            <CommonButton
                                                variant="ghost"
                                                size="sm"
                                                className="shrink-0 px-1.5 py-1 text-xs"
                                                aria-label={t('survival.skillTree.loadout.remove')}
                                                onPress={() => onUnequipSkill(index)}
                                            >
                                                {t('survival.skillTree.loadout.remove')}
                                            </CommonButton>
                                        )}
                                    </li>
                                );
                            })}
                        </ul>
                        <p className="mt-2 text-xs leading-relaxed text-galatime-inkFaint">
                            {t('survival.skillTree.loadout.hint')}
                        </p>
                    </div>
                </aside>
            </div>
        </div>
    );
}
