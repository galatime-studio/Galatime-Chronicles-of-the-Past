import type { SecretCodeDefinition } from '../types/SecretCodeType';

/**
 * Every hidden sequence in the game.
 *
 * Add a code here and subscribe to its id where the effect belongs. `global`
 * codes listen anywhere (even before their consumer mounts); scoped codes only
 * listen while a component in that scope is mounted.
 */
export const SECRET_CODES: readonly SecretCodeDefinition[] = [
    {
        id: 'playground',
        sequence: [
            'ArrowUp',
            'ArrowUp',
            'ArrowDown',
            'ArrowDown',
            'ArrowLeft',
            'ArrowRight',
            'ArrowLeft',
            'ArrowRight',
            'b',
            'a',
        ],
        scope: 'global',
        oncePerSession: true,
    },
    {
        id: 'combatRestore',
        sequence: ['a', 'ArrowDown', 'ArrowUp', 'a', 'ArrowDown', 'ArrowUp'],
        scope: 'combat',
    },
];
