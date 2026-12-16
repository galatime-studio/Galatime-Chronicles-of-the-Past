import { getAllElementsDataSync, type ElementData } from '../types/ElementDataType';
import type { ProtagonistData, ProtagonistLoadout } from '../types/ProtagonistType';

/** The tabs every protagonist can learn from from the start. */
export const PROTAGONIST_BASE_TAB_IDS = ['corporis', 'vis'] as const;

/** The tab unlocked by spending an Ancient Book. */
export const PROTAGONIST_VETUS_TAB_ID = 'vetus';

/** Key item consumed once to open the Vetus tab. */
export const PROTAGONIST_ANCIENT_BOOK_ITEM_ID = 'ancient_book';

/** Tabs that are not offered as the protagonist's two element choices. */
const RESERVED_ELEMENT_IDS = new Set(['corporis', 'vis', 'vetus', 'inanus']);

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
export const PROTAGONIST_DEFAULT_ELEMENTS: [string, string] = ['chaos', 'ignis'];

/**
 * The elements a protagonist may choose at New Game: selectable natural
 * elements that are neither universal nor the hidden sentinel.
 */
export function getProtagonistElementChoices(): ElementData[] {
    return getAllElementsDataSync().filter((element) => (
        element.selectable
        && element.type === 'natural'
        && element.tooltipVisible
        && !RESERVED_ELEMENT_IDS.has(element.id)
    ));
}

/** Whether the two ids form a valid, non-repeating choice. */
export function isProtagonistElementSelection(value: unknown): value is [string, string] {
    if (!Array.isArray(value) || value.length !== 2) return false;
    const [first, second] = value;
    if (typeof first !== 'string' || typeof second !== 'string' || first === second) return false;
    const validIds = new Set(getProtagonistElementChoices().map((element) => element.id));
    return validIds.has(first) && validIds.has(second);
}

/** Every tab that can ever appear for this element pair, in display order. */
export function getProtagonistTabIds(elements: readonly [string, string]): string[] {
    return [
        ...PROTAGONIST_BASE_TAB_IDS,
        ...elements,
        PROTAGONIST_VETUS_TAB_ID,
    ];
}

/** A fresh chronicle's protagonist customisation for the chosen elements. */
export function createDefaultProtagonistData(
    elements: [string, string] = PROTAGONIST_DEFAULT_ELEMENTS,
    elementsChosen = true,
): ProtagonistData {
    const resolved = isProtagonistElementSelection(elements) ? elements : PROTAGONIST_DEFAULT_ELEMENTS;
    return {
        elements: [resolved[0], resolved[1]],
        elementsChosen,
        learnedSkillIds: [...PROTAGONIST_STARTING_SKILL_IDS],
        loadout: [...PROTAGONIST_STARTING_LOADOUT] as ProtagonistLoadout,
        unlockedTabs: [...PROTAGONIST_BASE_TAB_IDS],
    };
}

/**
 * A brand-new chronicle before its first Survival visit. The element pair is a
 * placeholder until the player confirms it on the in-game selection screen.
 */
export function createUnchosenProtagonistData(): ProtagonistData {
    return createDefaultProtagonistData(PROTAGONIST_DEFAULT_ELEMENTS, false);
}

/** Clears learned skills, loadout and tabs while keeping the fixed elements. */
export function resetProtagonistProgress(protagonist: ProtagonistData): ProtagonistData {
    return {
        ...createDefaultProtagonistData(protagonist.elements),
        elementsChosen: protagonist.elementsChosen,
    };
}

function normalizeElements(raw: unknown): [string, string] {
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

function normalizeUnlockedTabs(raw: unknown, elements: readonly [string, string]): string[] {
    const allowed = getProtagonistTabIds(elements);
    const rawIds = new Set(Array.isArray(raw)
        ? raw.filter((id): id is string => typeof id === 'string')
        : []);
    const unlocked: string[] = [...PROTAGONIST_BASE_TAB_IDS];

    for (const id of allowed) {
        if (id === PROTAGONIST_BASE_TAB_IDS[0] || id === PROTAGONIST_BASE_TAB_IDS[1]) continue;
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
    };
}
