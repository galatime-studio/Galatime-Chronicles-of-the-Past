import {
    getProtagonistTabIds,
    PROTAGONIST_VETUS_TAB_ID,
} from '@/constants/ProtagonistConstants';
import {
    isProtagonistTabUnlocked,
    isVetusTabAvailable,
} from '@/services/protagonistService';
import type { PublicAttack } from '@/types/AttackDataType';
import type { ProtagonistData } from '@/types/ProtagonistType';
import { getRequiredAttackIds } from '@/utils/skillTreeLayout';

/** Whether one Survival skill-tree tab can be opened with the current save. */
export function isSurvivalSkillTreeTabUnlocked(
    tabId: string,
    attacks: readonly PublicAttack[],
    protagonist: ProtagonistData,
    inventory: Readonly<Record<string, number>>,
): boolean {
    return tabId === PROTAGONIST_VETUS_TAB_ID
        ? isVetusTabAvailable(protagonist, inventory, attacks)
        : isProtagonistTabUnlocked(protagonist, tabId);
}

/**
 * The skills shown on one Survival tab: learned nodes plus the next learnable
 * frontier (roots and children of learned skills).
 */
export function getVisibleSurvivalSkillTreeSkills(
    tabId: string,
    attacks: readonly PublicAttack[],
    protagonist: ProtagonistData,
    inventory: Readonly<Record<string, number>>,
): PublicAttack[] {
    if (!isSurvivalSkillTreeTabUnlocked(tabId, attacks, protagonist, inventory)) {
        return [];
    }

    const learned = new Set(protagonist.learnedSkillIds);
    return attacks.filter((attack) => {
        if (attack.element_id !== tabId) return false;
        if (learned.has(attack.id)) return true;
        const required = getRequiredAttackIds(attack);
        return required.length === 0 || required.some((id) => learned.has(id));
    });
}

/** The tab the screen opens on: the first unlocked tree, else the leading tab. */
export function getDefaultSurvivalSkillTreeTab(protagonist: ProtagonistData): string {
    const tabs = getProtagonistTabIds(protagonist.elements);
    return tabs.find((tabId) => isProtagonistTabUnlocked(protagonist, tabId)) ?? tabs[0] ?? '';
}

/**
 * Visible skill sets for every unlocked tab, in tab order.
 *
 * Used by the loading screen to warm each tab's skill-tree layout before the
 * marketplace opens, so switching tabs or opening the Skill Tree page finds the
 * arranged map in the layout cache instead of showing its loading state.
 */
export function getSurvivalSkillTreeVisibleSets(
    attacks: readonly PublicAttack[],
    protagonist: ProtagonistData,
    inventory: Readonly<Record<string, number>>,
): PublicAttack[][] {
    return getProtagonistTabIds(protagonist.elements)
        .map((tabId) => getVisibleSurvivalSkillTreeSkills(tabId, attacks, protagonist, inventory))
        .filter((skills) => skills.length > 0);
}
