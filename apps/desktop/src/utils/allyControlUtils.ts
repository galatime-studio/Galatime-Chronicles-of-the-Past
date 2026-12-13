import type { AllyControl } from '../constants/AllyControlConstants';
import type { CombatEncounterMember } from '../types/CombatType';

/**
 * Applies the save's ally-control preference to the allies a fight starts with.
 *
 * - `alliesPlayer` — the player commands the protagonist and every ally.
 * - `player` — only the protagonist is played; allies stay on the field under AI control.
 * - `playerOnly` — no ally joins the fight at all, only the protagonist.
 *
 * The caller identifies the protagonist, because the protagonist differs by mode
 * (Arthur in Survival, the authored hero elsewhere). The protagonist is also
 * flagged on the returned member, so the opponents can discount them as a target.
 */
export function applyAllyControl(
    allies: readonly CombatEncounterMember[],
    allyControl: AllyControl,
    isProtagonist: (member: CombatEncounterMember) => boolean,
): CombatEncounterMember[] {
    if (allyControl === 'playerOnly') {
        return allies
            .filter((member) => isProtagonist(member))
            .map((member) => ({ ...member, isProtagonist: true }));
    }

    const controlsAllies = allyControl === 'alliesPlayer';
    return allies.map((member) => {
        const protagonist = isProtagonist(member);
        return {
            ...member,
            isPlayerControlled: controlsAllies || protagonist,
            ...(protagonist ? { isProtagonist: true } : {}),
        };
    });
}
