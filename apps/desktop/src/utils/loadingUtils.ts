/**
 * Staged loading helpers.
 *
 * Games load content in visible stages instead of blocking the interface with one
 * combined promise: each stage hands the frame back to the browser so the loading
 * state paints, then the next stage runs. The helpers are environment-safe — they
 * use `scheduler.yield` where available, a paint frame in browsers, and a timer in
 * tests or workers — so the same loading model runs on desktop, web and Vitest.
 */

/** One step of a staged load. */
export interface LoadStage {
    /** Stable id the caller uses to route the stage's result or loading copy. */
    id: string;
    /** Work performed when the stage runs. */
    run: () => Promise<unknown> | unknown;
}

/** Position of the stage currently running, handed to the progress callbacks. */
export interface StagedLoadProgress {
    stageId: string;
    stageIndex: number;
    stageCount: number;
}

export interface RunStagedLoadOptions {
    /** Called before the frame is yielded and the stage starts. */
    onStageStart?: (progress: StagedLoadProgress) => void;
    /** Called after the stage resolves, before the next stage begins. */
    onStageComplete?: (progress: StagedLoadProgress, result: unknown) => void;
    /** Cancels the sequence between stages. */
    signal?: AbortSignal;
}

/** Thrown when a staged load is aborted before finishing. */
export class StagedLoadCancelledError extends Error {
    constructor() {
        super('Staged load cancelled');
        this.name = 'StagedLoadCancelledError';
    }
}

interface SchedulerWithYield {
    yield?: () => Promise<void>;
}

/** Hands the frame to the browser so pending UI updates can paint. */
export function yieldToMainThread(): Promise<void> {
    const scheduler = (globalThis as { scheduler?: SchedulerWithYield }).scheduler;
    if (typeof scheduler?.yield === 'function') {
        try {
            return scheduler.yield();
        } catch {
            // Some embedded engines reject `yield` outside a task; fall through.
        }
    }

    if (typeof requestAnimationFrame === 'function') {
        return new Promise((resolve) => {
            requestAnimationFrame(() => {
                setTimeout(resolve, 0);
            });
        });
    }

    return new Promise((resolve) => {
        setTimeout(resolve, 0);
    });
}

function throwIfCancelled(signal?: AbortSignal): void {
    if (signal?.aborted) throw new StagedLoadCancelledError();
}

/**
 * Runs stages one after another, yielding to the main thread before each one and
 * reporting progress, so a screen can paint each stage's result before the next
 * stage starts.
 */
export async function runStagedLoad(
    stages: readonly LoadStage[],
    options: RunStagedLoadOptions = {},
): Promise<unknown[]> {
    const results: unknown[] = [];

    for (let index = 0; index < stages.length; index += 1) {
        throwIfCancelled(options.signal);

        const stage = stages[index];
        const progress: StagedLoadProgress = {
            stageId: stage.id,
            stageIndex: index,
            stageCount: stages.length,
        };

        options.onStageStart?.(progress);
        await yieldToMainThread();
        throwIfCancelled(options.signal);

        const result = await stage.run();
        throwIfCancelled(options.signal);

        results.push(result);
        options.onStageComplete?.(progress, result);
    }

    return results;
}
