import { MAX_SKILL_LEVEL } from '../constants/CombatConstants';
import {
    createDefaultProtagonistData,
    getProtagonistTabIds,
    isProtagonistElementSelection,
    PROTAGONIST_LOADOUT_SLOT_COUNT,
    PROTAGONIST_VETUS_TAB_ID,
    PROTAGONIST_VIS_SKILLS_FOR_CHOSEN_TABS,
    PROTAGONIST_VIS_TAB_ID,
} from '../constants/ProtagonistConstants';
import type { PublicAttack } from '../types/AttackDataType';
import type { PlayerProgression } from '../types/ProgressionType';
import type { ProtagonistData, ProtagonistLoadout } from '../types/ProtagonistType';
import { getAttackList } from './attackContentService';
import { skillIdForLevel, skillTierChangesOutput } from './combat/skillLevels';

export type ProtagonistSkillError =
    | 'unknown_skill'
    | 'already_learned'
    | 'not_learned'
    | 'max_level'
    | 'no_upgrade'
    | 'tab_locked'
    | 'missing_prerequisites'
    | 'missing_required_items'
    | 'not_enough_skill_points';

export interface LearnProtagonistSkillResult {
    ok: boolean;
    error?: ProtagonistSkillError;
    protagonist: ProtagonistData;
    progression: PlayerProgression;
    /** The run bag after consuming the required tomes; unchanged on failure. */
    inventory: Record<string, number>;
}

export interface UpgradeProtagonistSkillResult {
    ok: boolean;
    error?: ProtagonistSkillError;
    protagonist: ProtagonistData;
    progression: PlayerProgression;
}

/** Current mastery level (1–5) of a learned skill; missing means level 1. */
export function protagonistSkillLevel(protagonist: ProtagonistData, skillId: string): number {
    const level = protagonist.skillLevels?.[skillId] ?? 1;
    if (typeof level !== 'number' || !Number.isFinite(level)) return 1;
    return Math.min(Math.max(Math.floor(level), 1), MAX_SKILL_LEVEL);
}

/**
 * Skill points the next upgrade step costs: the skill's authored learning
 * cost, so the quality band that prices learning also prices mastery.
 */
export function skillUpgradeCost(skill: PublicAttack): number {
    const cost = skill.learning_cost?.experience_points ?? 0;
    return Math.max(1, Math.round(cost));
}

/** The equipped skill ids with each learned skill's tier suffix applied. */
export function protagonistLoadoutSkillIds(protagonist: ProtagonistData): string[] {
    return protagonist.loadout
        .filter((skillId): skillId is string => skillId !== null)
        .map((skillId) => skillIdForLevel(skillId, protagonistSkillLevel(protagonist, skillId)));
}

function requiredSkillIds(skill: PublicAttack): string[] {
    const required = skill.learning_requirements?.required_attack_ids;
    return Array.isArray(required) ? required.filter((id): id is string => typeof id === 'string') : [];
}

export function requiredItemIds(skill: PublicAttack): string[] {
    const required = skill.learning_requirements?.required_item_ids;
    return Array.isArray(required)
        ? [...new Set(required.filter((id): id is string => typeof id === 'string'))]
        : [];
}

/** The tomes the player still lacks to pay for learning this skill (one of each). */
export function missingRequiredItemIds(
    skill: PublicAttack,
    inventory: Readonly<Record<string, number>>,
): string[] {
    return requiredItemIds(skill).filter((itemId) => (inventory[itemId] ?? 0) < 1);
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

/** Whether the protagonist may currently learn from the given unlocked tree tab. */
export function isProtagonistTabUnlocked(protagonist: ProtagonistData, tabId: string): boolean {
    return protagonist.elementsChosen
        && tabId !== PROTAGONIST_VETUS_TAB_ID
        && selectedTabs(protagonist).includes(tabId)
        && protagonist.unlockedTabs.includes(tabId);
}

/**
 * Whether the Vetus tab should be open. Vetus has no stored unlock: it appears
 * as soon as one of its skills can actually be learned (prerequisites met and
 * the right tome in the bag) and stays open once any Vetus skill is learned, so
 * the tree never hides progress when the last tome is spent.
 */
export function isVetusTabAvailable(
    protagonist: ProtagonistData,
    inventory: Readonly<Record<string, number>>,
    skills: readonly PublicAttack[],
): boolean {
    if (!protagonist.elementsChosen || !selectedTabs(protagonist).includes(PROTAGONIST_VETUS_TAB_ID)) {
        return false;
    }

    const learned = new Set(protagonist.learnedSkillIds);
    const vetusSkills = skills.filter((skill) => skill.element_id === PROTAGONIST_VETUS_TAB_ID);
    if (vetusSkills.some((skill) => learned.has(skill.id))) return true;

    return vetusSkills.some((skill) => (
        !learned.has(skill.id)
        && requiredSkillIds(skill).every((id) => learned.has(id))
        && missingRequiredItemIds(skill, inventory).length === 0
    ));
}

function evaluateLearn(
    protagonist: ProtagonistData,
    progression: PlayerProgression,
    skillId: string,
    skills: readonly PublicAttack[],
    inventory: Readonly<Record<string, number>>,
): ProtagonistSkillError | null {
    const skill = skills.find((entry) => entry.id === skillId);
    if (!skill) return 'unknown_skill';
    if (protagonist.learnedSkillIds.includes(skillId)) return 'already_learned';

    if (skill.element_id === PROTAGONIST_VETUS_TAB_ID) {
        if (!protagonist.elementsChosen || !selectedTabs(protagonist).includes(skill.element_id)) {
            return 'tab_locked';
        }
    } else if (!isProtagonistTabUnlocked(protagonist, skill.element_id)) {
        return 'tab_locked';
    }

    const learned = new Set(protagonist.learnedSkillIds);
    if (!requiredSkillIds(skill).every((requiredId) => learned.has(requiredId))) {
        return 'missing_prerequisites';
    }

    if (missingRequiredItemIds(skill, inventory).length > 0) {
        return 'missing_required_items';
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
    inventory: Readonly<Record<string, number>> = {},
): Promise<ProtagonistSkillError | null> {
    return evaluateLearn(protagonist, progression, skillId, await getAttackList(), inventory);
}

function evaluateUpgrade(
    protagonist: ProtagonistData,
    progression: PlayerProgression,
    skillId: string,
    skills: readonly PublicAttack[],
): ProtagonistSkillError | null {
    const skill = skills.find((entry) => entry.id === skillId);
    if (!skill) return 'unknown_skill';
    if (!protagonist.learnedSkillIds.includes(skillId)) return 'not_learned';
    const level = protagonistSkillLevel(protagonist, skillId);
    if (level >= MAX_SKILL_LEVEL) return 'max_level';
    if (!skillTierChangesOutput(skill, level + 1)) return 'no_upgrade';

    if (progression.skillPoints < skillUpgradeCost(skill)) return 'not_enough_skill_points';
    return null;
}

/** Checks every rule that can block upgrading a learned skill, loading the catalogue. */
export async function canUpgradeProtagonistSkill(
    protagonist: ProtagonistData,
    progression: PlayerProgression,
    skillId: string,
): Promise<ProtagonistSkillError | null> {
    return evaluateUpgrade(protagonist, progression, skillId, await getAttackList());
}

/**
 * Spends skill points to raise one learned skill by a tier (up to V).
 *
 * Upgrading never consumes tomes: the tome gates learning the skill, mastery
 * is paid in SKP. Failure leaves both inputs untouched.
 */
export async function upgradeProtagonistSkill(
    protagonist: ProtagonistData,
    progression: PlayerProgression,
    skillId: string,
): Promise<UpgradeProtagonistSkillResult> {
    const skills = await getAttackList();
    const error = evaluateUpgrade(protagonist, progression, skillId, skills);
    if (error) return { ok: false, error, protagonist, progression };

    const skill = skills.find((entry) => entry.id === skillId)!;
    const cost = skillUpgradeCost(skill);
    const nextLevel = protagonistSkillLevel(protagonist, skillId) + 1;

    return {
        ok: true,
        protagonist: {
            ...protagonist,
            skillLevels: { ...protagonist.skillLevels, [skillId]: nextLevel },
        },
        progression: {
            ...progression,
            skillPoints: progression.skillPoints - cost,
        },
    };
}

function withUnlockedTabs(protagonist: ProtagonistData, unlocked: Set<string>): string[] {
    return selectedTabs(protagonist).filter((tabId) => (
        tabId !== PROTAGONIST_VETUS_TAB_ID && unlocked.has(tabId)
    ));
}

/**
 * Spends skill points to learn a skill. Vetus skills also consume one tome of
 * their branch; learning the third Vis skill opens both chosen element trees.
 */
export async function learnProtagonistSkill(
    protagonist: ProtagonistData,
    progression: PlayerProgression,
    skillId: string,
    inventory: Readonly<Record<string, number>> = {},
): Promise<LearnProtagonistSkillResult> {
    const skills = await getAttackList();
    const error = evaluateLearn(protagonist, progression, skillId, skills, inventory);
    if (error) {
        return { ok: false, error, protagonist, progression, inventory: { ...inventory } };
    }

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

    const nextInventory: Record<string, number> = { ...inventory };
    for (const itemId of requiredItemIds(skill)) {
        const count = nextInventory[itemId] ?? 0;
        if (count <= 1) delete nextInventory[itemId];
        else nextInventory[itemId] = count - 1;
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
        inventory: nextInventory,
    };
}

/** Books whose Vetus branch still has at least one unlearned skill. */
export function unlearnedVetusBookIds(
    protagonist: ProtagonistData,
    skills: readonly PublicAttack[],
): string[] {
    const learned = new Set(protagonist.learnedSkillIds);
    const bookIds: string[] = [];
    for (const skill of skills) {
        if (skill.element_id !== PROTAGONIST_VETUS_TAB_ID || learned.has(skill.id)) continue;
        for (const itemId of requiredItemIds(skill)) {
            if (!bookIds.includes(itemId)) bookIds.push(itemId);
        }
    }
    return bookIds;
}

/** Picks one tome for a branch the protagonist has not finished, or `null`. */
export function pickVetusBookDrop(
    protagonist: ProtagonistData,
    skills: readonly PublicAttack[],
    random: () => number,
): string | null {
    const candidates = unlearnedVetusBookIds(protagonist, skills);
    if (candidates.length === 0) return null;
    const index = Math.min(candidates.length - 1, Math.floor(random() * candidates.length));
    return candidates[Math.max(0, index)];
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
