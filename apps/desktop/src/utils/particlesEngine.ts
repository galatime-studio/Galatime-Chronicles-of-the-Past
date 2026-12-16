import { tsParticles, type Container, type ISourceOptions } from '@tsparticles/engine';
import { loadSlim } from '@tsparticles/slim';

/** Loads the tsParticles plugins exactly once per app lifetime. */
let pluginsPromise: Promise<void> | null = null;

function initParticlesEngine(): Promise<void> {
    pluginsPromise ??= loadSlim(tsParticles);
    return pluginsPromise;
}

// tsParticles keys its containers by id and treats an empty id as a real key: every
// id-less layer therefore shares the same slot, and loading one destroys whichever
// layer was loaded before it (e.g. the arena bursts tearing down the title background).
// The random suffix keeps ids unique even if HMR reloads this module while containers
// from the previous instance are still alive.
let layerCounter = 0;

function nextLayerId(): string {
    layerCounter += 1;
    return `galatime-particle-layer-${layerCounter}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Mounts a particle layer inside `element` and returns its container.
 *
 * Particles are purely decorative, so this never rejects: if the engine or the plugins
 * fail to load, the caller simply ends up without a burst instead of a broken button.
 * The element is passed directly (instead of an id) so the engine can never fall back to
 * appending a stray canvas to `document.body`.
 */
export async function createParticleLayer(
    element: HTMLElement,
    options: ISourceOptions,
): Promise<Container | undefined> {
    try {
        await initParticlesEngine();

        const container = await tsParticles.load({ element, id: element.id || nextLayerId(), options });

        return container && !container.destroyed ? container : undefined;
    } catch {
        return undefined;
    }
}
