import { useEffect, useRef, useState } from 'react';
import type { PublicAttack } from '@/types/AttackDataType';
import {
    getCachedSkillTreeLayout,
    layoutSkillTreeAsync,
    skillTreeLayoutKey,
} from '@/services/skillTreeLayoutService';
import type { SkillTreeLayout } from '@/utils/skillTreeLayout';

export interface SkillTreeLayoutState {
    /** Arranged map for the current skill set; `null` while it is being computed. */
    layout: SkillTreeLayout | null;
    /** `true` while the tree for the current skills is still being arranged. */
    loading: boolean;
}

/**
 * Lays out a skill tree off the main thread.
 *
 * The hook only reports a layout that belongs to the current skill set: switching
 * trees clears the previous map and shows the loading indicator instead of leaving
 * the old tree on screen under the new tab. `null` disables the work (catalogue
 * still loading or no tree selected).
 */
export function useSkillTreeLayout(attacks: PublicAttack[] | null): SkillTreeLayoutState {
    const key = attacks && attacks.length > 0 ? skillTreeLayoutKey(attacks) : null;
    const attacksRef = useRef(attacks);
    attacksRef.current = attacks;

    const [state, setState] = useState<{
        key: string | null;
        layout: SkillTreeLayout | null;
        loading: boolean;
    }>({ key: null, layout: null, loading: false });

    useEffect(() => {
        if (key === null) {
            setState({ key: null, layout: null, loading: false });
            return undefined;
        }

        const currentAttacks = attacksRef.current;
        if (!currentAttacks) {
            setState({ key: null, layout: null, loading: false });
            return undefined;
        }

        const cached = getCachedSkillTreeLayout(currentAttacks);
        if (cached) {
            setState({ key, layout: cached, loading: false });
            return undefined;
        }

        let cancelled = false;
        setState({ key, layout: null, loading: true });

        void layoutSkillTreeAsync(currentAttacks)
            .then((layout) => {
                if (!cancelled) setState({ key, layout, loading: false });
            })
            .catch(() => {
                if (!cancelled) setState({ key, layout: null, loading: false });
            });

        return () => {
            cancelled = true;
        };
    }, [key]);

    const matches = key !== null && key === state.key;

    return {
        layout: matches ? state.layout : null,
        loading: key !== null && (!matches || state.loading),
    };
}
