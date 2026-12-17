import {
    createDefaultProtagonistData,
    getProtagonistTabIds,
    isProtagonistElementSelection,
    PROTAGONIST_ANCIENT_BOOK_ITEM_ID,
    PROTAGONIST_LOADOUT_SLOT_COUNT,
    PROTAGONIST_VETUS_TAB_ID,
    PROTAGONIST_VIS_SKILLS_FOR_CHOSEN_TABS,
    PROTAGONIST_VIS_TAB_ID,
} from '../constants/ProtagonistConstants';
import type { PublicAttack } from '../types/AttackDataType';
import type { PlayerProgression } from '../types/ProgressionType';
import type { ProtagonistData, ProtagonistLoadout } from '../types/ProtagonistType';
import { getAttackList } from './attackContentService';

export type ProtagonistSkillError =
    | 'unknown_skill'
    | 'already_learned'
    | 'tab_locked'
    | 'missing_prerequisites'
    | 'not_enough_skill_points';

export interface LearnProtagonistSkillResult {
    ok: boolean;
    error?: ProtagonistSkillError;
    protagonist: ProtagonistData;
    progression: PlayerProgression;
}

function requiredSkillIds(skill: PublicAttack): string[] {
    const required = skill.learning_requirements?.required_attack_ids;
    return Array.isArray(required) ? required.filter((id): id is string => typeof id === 'string') : [];
}

function selectedTabs(protagonist: ProtagonistData): string[] {
    return getProtagonistTabIds(protagonist.elements);
}

/**
 * Confirms the one or two elements picked on the first Survival screen.
 *
 * The choice is immutable once confirmed: invalid selections or an already
 * chosen protagonist return `null`. The fresh selection starts with only the
 * base tabs open, so no chosen element tree is learnable before the Vis rule.
 */
export function chooseProtagonistElements(
    protagonist: ProtagonistData,
    elements: unknown,
): ProtagonistData | null {
    if (protagonist.elementsChosen || !isProtagonistElementSelection(elements)) return null;
    const base = createDefaultProtagonistData(elements);
    return {
        ...protagonist,
        elements: base.elements,
        elementsChosen: true,
        unlockedTabs: base.unlockedTabs,
    };
}

/** Whether the protagonist may currently learn from the given tree tab. */
export function isProtagonistTabUnlocked(protagonist: ProtagonistData, tabId: string): boolean {
    return protagonist.elementsChosen
        && selectedTabs(protagonist).includes(tabId)
        && protagonist.unlockedTabs.includes(tabId);
}

function evaluateLearn(
    protagonist: ProtagonistData,
    progression: PlayerProgression,
    skillId: string,
    skills: readonly PublicAttack[],
): ProtagonistSkillError | null {
    const skill = skills.find((entry) => entry.id === skillId);
    if (!skill) return 'unknown_skill';
    if (protagonist.learnedSkillIds.includes(skillId)) return 'already_learned';
    if (!isProtagonistTabUnlocked(protagonist, skill.element_id)) return 'tab_locked';

    const learned = new Set(protagonist.learnedSkillIds);
    if (!requiredSkillIds(skill).every((requiredId) => learned.has(requiredId))) {
        return 'missing_prerequisites';
    }

    const cost = skill.learning_cost?.experience_points ?? 0;
    if (progression.skillPoints < cost) return 'not_enough_skill_points';
    return null;
}

/** Checks every rule that can block learning a skill, loading the catalogue. */
export async function canLearnProtagonistSkill(
    protagonist: ProtagonistData,
    progression: PlayerProgression,
    skillId: string,
): Promise<ProtagonistSkillError | null> {
    return evaluateLearn(protagonist, progression, skillId, await getAttackList());
}

function withUnlockedTabs(protagonist: ProtagonistData, unlocked: Set<string>): string[] {
    return selectedTabs(protagonist).filter((tabId) => unlocked.has(tabId));
}

/**
 * Spends skill points to learn a skill and applies the tab-unlock rules:
 * learning the third Vis skill opens both chosen element trees.
 */
export async function learnProtagonistSkill(
    protagonist: ProtagonistData,
    progression: PlayerProgression,
    skillId: string,
): Promise<LearnProtagonistSkillResult> {
    const skills = await getAttackList();
    const error = evaluateLearn(protagonist, progression, skillId, skills);
    if (error) return { ok: false, error, protagonist, progression };

    const skill = skills.find((entry) => entry.id === skillId)!;
    const cost = skill.learning_cost?.experience_points ?? 0;
    const learnedSkillIds = [...protagonist.learnedSkillIds, skillId];
    const unlocked = new Set(protagonist.unlockedTabs);

    const learnedSkills = new Set(learnedSkillIds);
    const learnedVisSkills = skills.filter((entry) => (
        entry.element_id === PROTAGONIST_VIS_TAB_ID && learnedSkills.has(entry.id)
    )).length;
    if (learnedVisSkills >= PROTAGONIST_VIS_SKILLS_FOR_CHOSEN_TABS) {
        for (const elementId of protagonist.elements) {
            if (elementId !== null) unlocked.add(elementId);
        }
    }

    return {
        ok: true,
        protagonist: {
            ...protagonist,
            learnedSkillIds,
            unlockedTabs: withUnlockedTabs(protagonist, unlocked),
        },
        progression: {
            ...progression,
            skillPoints: progression.skillPoints - cost,
        },
    };
}

/**
 * Adds an unlocked tab without spending points. Vetus calls this after the
 * Ancient Book is consumed; chosen elements are opened by the Vis rule above.
 */
export function unlockProtagonistTab(protagonist: ProtagonistData, tabId: string): ProtagonistData {
    if (
        !protagonist.elementsChosen
        || !selectedTabs(protagonist).includes(tabId)
        || protagonist.unlockedTabs.includes(tabId)
    ) {
        return protagonist;
    }

    const unlocked = new Set([...protagonist.unlockedTabs, tabId]);
    return { ...protagonist, unlockedTabs: withUnlockedTabs(protagonist, unlocked) };
}

/** Places a learned skill in a loadout slot, moving it if it was elsewhere. */
export function equipProtagonistSkill(
    protagonist: ProtagonistData,
    skillId: string,
    slotIndex: number,
): ProtagonistData {
    if (slotIndex < 0 || slotIndex >= PROTAGONIST_LOADOUT_SLOT_COUNT) return protagonist;
    if (!protagonist.learnedSkillIds.includes(skillId)) return protagonist;

    const loadout = [...protagonist.loadout] as ProtagonistLoadout;
    for (let index = 0; index < loadout.length; index += 1) {
        if (loadout[index] === skillId) loadout[index] = null;
    }
    loadout[slotIndex] = skillId;

    return { ...protagonist, loadout };
}

/** Clears one loadout slot. */
export function unequipProtagonistSkill(protagonist: ProtagonistData, slotIndex: number): ProtagonistData {
    if (slotIndex < 0 || slotIndex >= PROTAGONIST_LOADOUT_SLOT_COUNT) return protagonist;
    if (protagonist.loadout[slotIndex] === null) return protagonist;

    const loadout = [...protagonist.loadout] as ProtagonistLoadout;
    loadout[slotIndex] = null;
    return { ...protagonist, loadout };
}

/** Result of spending an Ancient Book; `ok` is false when no book or tab is open. */
export interface ConsumeAncientBookResult {
    ok: boolean;
    protagonist: ProtagonistData;
    inventory: Record<string, number>;
}

/**
 * Consumes one Ancient Book from the run inventory and opens the Vetus tab.
 * Runs unchanged when the bag holds no book or Vetus is already open.
 */
export function consumeAncientBook(
    protagonist: ProtagonistData,
    inventory: Readonly<Record<string, number>>,
): ConsumeAncientBookResult {
    const count = inventory[PROTAGONIST_ANCIENT_BOOK_ITEM_ID] ?? 0;
    if (
        !protagonist.elementsChosen
        || count <= 0
        || protagonist.unlockedTabs.includes(PROTAGONIST_VETUS_TAB_ID)
    ) {
        return { ok: false, protagonist, inventory: { ...inventory } };
    }

    const nextInventory = { ...inventory };
    if (count <= 1) delete nextInventory[PROTAGONIST_ANCIENT_BOOK_ITEM_ID];
    else nextInventory[PROTAGONIST_ANCIENT_BOOK_ITEM_ID] = count - 1;

    return {
        ok: true,
        protagonist: unlockProtagonistTab(protagonist, PROTAGONIST_VETUS_TAB_ID),
        inventory: nextInventory,
    };
}

/** The tab id the Ancient Book unlocks. */
export const ANCIENT_BOOK_TAB_ID = PROTAGONIST_VETUS_TAB_ID;
