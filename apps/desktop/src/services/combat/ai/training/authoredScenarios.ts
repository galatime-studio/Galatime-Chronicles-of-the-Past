/**
 * Hand-authored reproduction scenarios.
 *
 * A generated scenario borrows an entity only for presentation and swaps its kit
 * for sampled stats, elements and skills. An authored scenario omits that
 * overlay, so every unit fights exactly as its YAML says - own stats, elements,
 * skills, weapon, opening statuses and `ai:` block. That is what makes a reported
 * fight replayable headlessly, without a save and without the Test Playground.
 */

import type {
    AiGeneratedUnitSpec,
    AiTrainingScenario,
} from '../../../../types/AiTrainingType';
import type {
    CombatEncounter,
    CombatEncounterMember,
    CombatEntityType,
    CombatLine,
    CombatSide,
} from '../../../../types/CombatType';

/** One slot of the roster, mounted from the entity catalogue as authored. */
interface AuthoredUnit {
    key: string;
    entityId: string;
    entityType: CombatEntityType;
    side: CombatSide;
    line: CombatLine;
    slot: number;
}

function mount(unit: AuthoredUnit): { spec: AiGeneratedUnitSpec; member: CombatEncounterMember } {
    return {
        spec: {
            key: unit.key,
            entityId: unit.entityId,
            entityType: unit.entityType,
            side: unit.side,
            line: unit.line,
            slot: unit.slot,
            isPlayerControlled: false,
        },
        member: {
            entityId: unit.entityId,
            entityType: unit.entityType,
            line: unit.line,
            isPlayerControlled: false,
        },
    };
}

function buildScenario(
    id: string,
    name: string,
    units: readonly AuthoredUnit[],
    expectedRounds: number,
): AiTrainingScenario {
    const mounted = units.map(mount);
    const encounter: CombatEncounter = {
        id,
        name,
        allies: mounted.filter((entry) => entry.spec.side === 'allies').map((entry) => entry.member),
        enemies: mounted.filter((entry) => entry.spec.side === 'enemies').map((entry) => entry.member),
    };

    return {
        id,
        seed: 1,
        split: 'test',
        encounter,
        units: mounted.map((entry) => entry.spec),
        formation: 'mixed',
        expectedRounds,
        // One round is one turn per living unit; the budget is generous on purpose
        // so a passive fight shows up as a stalemate instead of a truncated run.
        maxTurns: expectedRounds * units.length * 8,
    };
}

/**
 * The reported fight: Nicima and Duha in the rear line, Barasturon holding the
 * front line, against a lone Raphael in the front line.
 *
 * It exists to measure AI planning (resource pacing and lane choice) on a board
 * where both mistakes are expensive: the rear line can only be reached through a
 * flat accuracy penalty, and Barasturon's `corporis` soaks Raphael's lapis kit.
 */
export function raphaelBacklaneScenario(): AiTrainingScenario {
    return buildScenario(
        'raphael_backlane_reproduction',
        'Raphael vs the backline',
        [
            { key: 'nicima', entityId: 'nicima', entityType: 'character', side: 'allies', line: 'rear', slot: 0 },
            { key: 'duha', entityId: 'duha', entityType: 'character', side: 'allies', line: 'rear', slot: 1 },
            { key: 'barasturon', entityId: 'barasturon', entityType: 'character', side: 'allies', line: 'front', slot: 0 },
            { key: 'raphael', entityId: 'raphael', entityType: 'character', side: 'enemies', line: 'front', slot: 0 },
        ],
        10,
    );
}
