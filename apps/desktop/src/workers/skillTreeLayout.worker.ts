/**
 * Off-main-thread layout for the skill-tree map.
 *
 * The deterministic candidate/rotation search in `buildSkillTreeLayout` runs dozens
 * of dagre layouts, which blocks the UI thread for hundreds of milliseconds on a
 * large tree. The worker keeps the page responsive while the map is computed; the
 * service falls back to a yielded main-thread pass where workers are unavailable
 * (tests, for example).
 */

import { buildSkillTreeLayout } from '@/utils/skillTreeLayout';
import type { SkillTreeLayoutRequest, SkillTreeLayoutResponse } from '@/services/skillTreeLayoutService';

interface LayoutWorkerScope {
    onmessage: ((event: MessageEvent<SkillTreeLayoutRequest>) => void) | null;
    postMessage: (message: SkillTreeLayoutResponse) => void;
}

const scope = self as unknown as LayoutWorkerScope;

scope.onmessage = (event) => {
    const { id, attacks } = event.data;

    try {
        scope.postMessage({ id, layout: buildSkillTreeLayout(attacks) });
    } catch (error) {
        scope.postMessage({
            id,
            error: error instanceof Error ? error.message : String(error),
        });
    }
};
