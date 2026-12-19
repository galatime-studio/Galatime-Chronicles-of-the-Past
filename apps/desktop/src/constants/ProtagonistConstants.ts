import { MAX_SKILL_LEVEL } from './CombatConstants';
import { getAllElementsDataSync, getElementDataSync, type ElementData } from '../types/ElementDataType';
import type {
    ProtagonistData,
    ProtagonistElements,
    ProtagonistLoadout,
} from '../types/ProtagonistType';

/** The Vetus tree tab, available while one of its skills can be learned or is learned. */
export const PROTAGONIST_VETUS_TAB_ID = 'vetus';

/** The tree whose learned skills open the chosen element tabs. */
export const PROTAGONIST_VIS_TAB_ID = 'vis';

/** Rune tome: every Rune skill consumes one when learned. */
export const PROTAGONIST_VETUS_BOOK_RUNES_ITEM_ID = 'book_of_runes';

/** Chant tome: every Chant skill consumes one when learned. */
export const PROTAGONIST_VETUS_BOOK_CHANTS_ITEM_ID = 'book_of_chants';

/** Oath tome: every Oath skill consumes one when learned. */
export const PROTAGONIST_VETUS_BOOK_OATHS_ITEM_ID = 'book_of_oaths';

/** The three Vetus tomes carried by the player and dropped by bosses. */
export const PROTAGONIST_VETUS_BOOK_ITEM_IDS = [
    PROTAGONIST_VETUS_BOOK_RUNES_ITEM_ID,
    PROTAGONIST_VETUS_BOOK_CHANTS_ITEM_ID,
    PROTAGONIST_VETUS_BOOK_OATHS_ITEM_ID,
] as const;

/** Starting knowledge: every prerequisite-free Corporis skill. */
export const PROTAGONIST_STARTING_SKILL_IDS = [
    'punch',
    'kick',
    'guard',
    'steady_breath',
    'rage',
] as const;

/** Starting combat loadout: two attacks and two buffs. */
export const PROTAGONIST_STARTING_LOADOUT: ProtagonistLoadout = ['punch', 'kick', 'guard', 'rage'];

/** Number of learned Vis skills needed to open both chosen element trees. */
export const PROTAGONIST_VIS_SKILLS_FOR_CHOSEN_TABS = 3;

/** Number of combat loadout slots (hotkeys 1–4). */
export const PROTAGONIST_LOADOUT_SLOT_COUNT = 4;

/** Legacy saves and Story saves fall back to Arthur's authored elements. */
export const PROTAGONIST_DEFAULT_ELEMENTS: ProtagonistElements = ['chaos', 'ignis'];

/**
 * The elements a protagonist may choose: every element the catalogue marks
 * with `selectable: true`, in catalogue order.
 */
export function getProtagonistElementChoices(): ElementData[] {
    return getAllElementsDataSync().filter((element) => element.selectable);
}

/**
 * Whether the two slots form a valid, non-repeating choice: one or two
 * eligible elements, at least one present. A `null` slot is the empty option.
 */
export function isProtagonistElementSelection(value: unknown): value is ProtagonistElements {
    if (!Array.isArray(value) || value.length !== 2) return false;
    const [first, second] = value;
    const validIds = new Set(getProtagonistElementChoices().map((element) => element.id));
    let chosen = 0;

    for (const slot of [first, second]) {
        if (slot === null) continue;
        if (typeof slot !== 'string' || !validIds.has(slot)) return false;
        chosen += 1;
    }

    if (chosen === 0) return false;
    return first === null || second === null || first !== second;
}

/** The non-empty element slots of a selection, in slot order. */
function chosenElementIds(elements: readonly (string | null)[]): string[] {
    return elements.filter((elementId): elementId is string => (
        typeof elementId === 'string' && elementId.length > 0
    ));
}

/** Every tree the chosen elements open, deduplicated in authored order. */
function openedSkillTrees(elements: readonly (string | null)[]): string[] {
    const trees: string[] = [];
    for (const elementId of chosenElementIds(elements)) {
        for (const treeId of getElementDataSync(elementId)?.skillTrees ?? []) {
            if (!trees.includes(treeId)) trees.push(treeId);
        }
    }
    return trees;
}

/** The shared trees every protagonist starts with, read from `skill_trees`. */
export function getProtagonistBaseTabIds(elements: readonly (string | null)[]): string[] {
    const chosen = new Set(chosenElementIds(elements));
    return openedSkillTrees(elements).filter((treeId) => (
        !chosen.has(treeId) && treeId !== PROTAGONIST_VETUS_TAB_ID
    ));
}

/**
 * Every tab that can ever appear for this element choice, in display order:
 * the two chosen element trees, then the shared base trees (Corporis, Vis),
 * then Vetus. Vetus is never repeated when it was itself chosen as an element.
 */
export function getProtagonistTabIds(elements: readonly (string | null)[]): string[] {
    const chosen = chosenElementIds(elements);
    const trees = openedSkillTrees(elements);
    const baseTabs = getProtagonistBaseTabIds(elements);
    const chosenTabs = chosen.filter((elementId, index) => (
        trees.includes(elementId)
        && !baseTabs.includes(elementId)
        && chosen.indexOf(elementId) === index
    ));
    const vetusTabs = trees.includes(PROTAGONIST_VETUS_TAB_ID) && !chosenTabs.includes(PROTAGONIST_VETUS_TAB_ID)
        ? [PROTAGONIST_VETUS_TAB_ID]
        : [];
    return [...chosenTabs, ...baseTabs, ...vetusTabs];
}

/** A fresh chronicle's protagonist customisation for the chosen elements. */
export function createDefaultProtagonistData(
    elements: ProtagonistElements = PROTAGONIST_DEFAULT_ELEMENTS,
    elementsChosen = true,
): ProtagonistData {
    const resolved = isProtagonistElementSelection(elements) ? elements : PROTAGONIST_DEFAULT_ELEMENTS;
    return {
        elements: [resolved[0], resolved[1]],
        elementsChosen,
        learnedSkillIds: [...PROTAGONIST_STARTING_SKILL_IDS],
        loadout: [...PROTAGONIST_STARTING_LOADOUT] as ProtagonistLoadout,
        unlockedTabs: getProtagonistBaseTabIds(resolved),
        skillLevels: {},
    };
}

/**
 * A brand-new chronicle before its first Survival visit. The empty left slot
 * and first element on the right are the selection screen's starting dials
 * until the player confirms a choice.
 */
export function createUnchosenProtagonistData(): ProtagonistData {
    const firstChoice = getProtagonistElementChoices()[0]?.id ?? null;
    return createDefaultProtagonistData([null, firstChoice], false);
}

/** Clears learned skills, loadout and tabs while keeping the fixed elements. */
export function resetProtagonistProgress(protagonist: ProtagonistData): ProtagonistData {
    return {
        ...createDefaultProtagonistData(protagonist.elements),
        elementsChosen: protagonist.elementsChosen,
    };
}

function normalizeElements(raw: unknown): ProtagonistElements {
    return isProtagonistElementSelection(raw)
        ? [raw[0], raw[1]]
        : [PROTAGONIST_DEFAULT_ELEMENTS[0], PROTAGONIST_DEFAULT_ELEMENTS[1]];
}

function normalizeLearnedSkills(raw: unknown): string[] {
    const learned = new Set<string>(PROTAGONIST_STARTING_SKILL_IDS);
    if (Array.isArray(raw)) {
        for (const id of raw) {
            if (typeof id === 'string' && id.length > 0) learned.add(id);
        }
    }
    return [...learned];
}

function normalizeLoadout(raw: unknown, learnedSkillIds: readonly string[]): ProtagonistLoadout {
    if (!Array.isArray(raw)) {
        return [...PROTAGONIST_STARTING_LOADOUT] as ProtagonistLoadout;
    }

    const learned = new Set(learnedSkillIds);
    const used = new Set<string>();
    const loadout: ProtagonistLoadout = [null, null, null, null];

    for (let index = 0; index < PROTAGONIST_LOADOUT_SLOT_COUNT; index += 1) {
        const value = raw[index];
        if (typeof value === 'string' && learned.has(value) && !used.has(value)) {
            loadout[index] = value;
            used.add(value);
        }
    }

    return loadout;
}

/**
 * Keeps only levels above 1 for learned skills, clamped to the mastery cap.
 * Unknown ids, non-numeric values and the implicit level 1 are dropped.
 */
function normalizeSkillLevels(raw: unknown, learnedSkillIds: readonly string[]): Record<string, number> {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const learned = new Set(learnedSkillIds);
    const levels: Record<string, number> = {};

    for (const [skillId, rawLevel] of Object.entries(raw as Record<string, unknown>)) {
        if (!learned.has(skillId) || typeof rawLevel !== 'number' || !Number.isFinite(rawLevel)) continue;
        const level = Math.min(Math.max(Math.floor(rawLevel), 1), MAX_SKILL_LEVEL);
        if (level > 1) levels[skillId] = level;
    }

    return levels;
}

function normalizeUnlockedTabs(raw: unknown, elements: ProtagonistElements): string[] {
    const allowed = getProtagonistTabIds(elements);
    const baseTabs = new Set(getProtagonistBaseTabIds(elements));
    const rawIds = new Set(Array.isArray(raw)
        ? raw.filter((id): id is string => typeof id === 'string')
        : []);
    const unlocked: string[] = [...baseTabs];

    for (const id of allowed) {
        if (baseTabs.has(id) || id === PROTAGONIST_VETUS_TAB_ID) continue;
        if (rawIds.has(id)) unlocked.push(id);
    }

    return unlocked;
}

/**
 * Normalises protagonist data read from a save.
 *
 * Legacy saves without the block receive the starting kit and Arthur's
 * elements (treated as already chosen). New chronicles carry
 * `elementsChosen: false` until the player confirms their pair in Survival.
 * Starting skills are always restored, so a corrupted save can never lose
 * the basic kit.
 */
export function normalizeProtagonistData(raw: unknown): ProtagonistData {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return createDefaultProtagonistData();
    }

    const data = raw as Partial<ProtagonistData>;
    const elements = normalizeElements(data.elements);
    const learnedSkillIds = normalizeLearnedSkills(data.learnedSkillIds);
    const elementsChosen = typeof data.elementsChosen === 'boolean' ? data.elementsChosen : true;

    return {
        elements,
        elementsChosen,
        learnedSkillIds,
        loadout: normalizeLoadout(data.loadout, learnedSkillIds),
        unlockedTabs: normalizeUnlockedTabs(data.unlockedTabs, elements),
        skillLevels: normalizeSkillLevels(data.skillLevels, learnedSkillIds),
    };
}
