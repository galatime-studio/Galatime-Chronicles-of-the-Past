/**
 * Skill-tree layout service.
 *
 * Lays out the playground's skill-tree map asynchronously: the heavy candidate
 * search runs in a module worker so the page never freezes while a tree is
 * arranged, and results are cached per skill set so switching between element
 * pages and tabs is instant. Where workers are unavailable (Vitest), the same
 * computation runs on the main thread after yielding a frame.
 */

import type { PublicAttack } from '@/types/AttackDataType';
import { buildSkillTreeLayout, type SkillTreeLayout } from '@/utils/skillTreeLayout';
import { yieldToMainThread } from '@/utils/loadingUtils';

export interface SkillTreeLayoutRequest {
    id: number;
    attacks: PublicAttack[];
}

export interface SkillTreeLayoutResponse {
    id: number;
    layout?: SkillTreeLayout;
    error?: string;
}

interface PendingLayout {
    resolve: (layout: SkillTreeLayout) => void;
    reject: (error: Error) => void;
}

let worker: Worker | null = null;
let nextRequestId = 1;
const pending = new Map<number, PendingLayout>();
const layoutCache = new Map<string, SkillTreeLayout>();

/** Stable identity of the laid-out tree: the skill ids in layout order. */
export function skillTreeLayoutKey(attacks: readonly PublicAttack[]): string {
    return attacks.map((attack) => attack.id).join('|');
}

function getWorker(): Worker | null {
    if (typeof Worker === 'undefined') return null;
    if (worker) return worker;

    try {
        worker = new Worker(new URL('../workers/skillTreeLayout.worker.ts', import.meta.url), {
            type: 'module',
        });

        worker.onmessage = (event: MessageEvent<SkillTreeLayoutResponse>) => {
            const { id, layout, error } = event.data;
            const entry = pending.get(id);
            if (!entry) return;
            pending.delete(id);

            if (layout) entry.resolve(layout);
            else entry.reject(new Error(error ?? 'Skill tree layout failed'));
        };

        worker.onerror = (event) => {
            const error = new Error(event.message || 'Skill tree layout worker failed');
            const entries = [...pending.values()];
            pending.clear();
            worker?.terminate();
            worker = null;
            for (const entry of entries) entry.reject(error);
        };
    } catch {
        worker = null;
    }

    return worker;
}

/** Cached layout for a skill set, or `null` when it still has to be arranged. */
export function getCachedSkillTreeLayout(attacks: readonly PublicAttack[]): SkillTreeLayout | null {
    return layoutCache.get(skillTreeLayoutKey(attacks)) ?? null;
}

/** Clears the layout cache and stops the worker (tests and development reloads). */
export function clearSkillTreeLayoutCache(): void {
    layoutCache.clear();
}

export interface PreloadSkillTreeLayoutsOptions {
    signal?: AbortSignal;
}

/**
 * Warms the layout cache for several skill sets ahead of time.
 *
 * The Survival loading screen passes the visible skills of every unlocked tab,
 * so opening the Skill Tree page (or switching tabs) finds the arranged map in
 * the cache instead of running the worker search on demand. Cancellation is
 * checked between sets; a single failing set is skipped because the screen can
 * still arrange it when it is actually opened.
 */
export async function preloadSkillTreeLayouts(
    skillSets: readonly (readonly PublicAttack[])[],
    options: PreloadSkillTreeLayoutsOptions = {},
): Promise<void> {
    for (const attacks of skillSets) {
        if (options.signal?.aborted) return;
        if (attacks.length === 0) continue;
        if (getCachedSkillTreeLayout(attacks)) continue;

        try {
            await layoutSkillTreeAsync([...attacks]);
        } catch {
            // The on-demand layout path remains available if preloading fails.
        }
    }
}

/**
 * Arranges a set of skills into the skill-tree map layout.
 *
 * Empty sets settle immediately. A cached layout is returned as-is; otherwise the
 * worker receives a copy of the attacks and the caller awaits the response. If the
 * worker fails, the main-thread computation runs after yielding a frame so the map
 * still draws.
 */
export async function layoutSkillTreeAsync(attacks: PublicAttack[]): Promise<SkillTreeLayout> {
    if (attacks.length === 0) {
        return { nodes: [], edges: [], width: 0, height: 0 };
    }

    const key = skillTreeLayoutKey(attacks);
    const cached = layoutCache.get(key);
    if (cached) return cached;

    const activeWorker = getWorker();
    if (!activeWorker) {
        await yieldToMainThread();
        const layout = buildSkillTreeLayout(attacks);
        layoutCache.set(key, layout);
        return layout;
    }

    const id = nextRequestId;
    nextRequestId += 1;

    return new Promise<SkillTreeLayout>((resolve, reject) => {
        pending.set(id, {
            resolve: (layout) => {
                layoutCache.set(key, layout);
                resolve(layout);
            },
            reject,
        });
        activeWorker.postMessage({ id, attacks } satisfies SkillTreeLayoutRequest);
    }).catch(async () => {
        await yieldToMainThread();
        const fallback = buildSkillTreeLayout(attacks);
        layoutCache.set(key, fallback);
        return fallback;
    });
}
