/**
 * Light decoded-sprite cache.
 *
 * `CommonImage` draws a raster sprite into a canvas, so every mount used to build a fresh
 * `Image` and decode the bitmap again. Keeping the loaded image objects in a small bounded
 * map lets a sprite be redrawn immediately after it has been seen once, and lets the
 * Survival loading screen warm the entity sprites before a fight or the market needs them.
 *
 * This is deliberately the one cache that survives a session change: the images are tiny
 * (the whole entity manifest is under a megabyte) and they belong to the authored assets,
 * not to a save, so re-entering a chronicle stays instant without keeping catalogue data
 * alive. It is bounded and can be cleared explicitly for tests and development reloads.
 */

const MAX_CACHE_ENTRIES = 512;

interface SpriteCacheEntry {
    /** Set once the image loaded and decoded. */
    image: HTMLImageElement | null;
    /** Shared load promise; resolved for every caller asking for the same URL. */
    promise: Promise<HTMLImageElement>;
}

const spriteCache = new Map<string, SpriteCacheEntry>();

function canUseImages(): boolean {
    return typeof Image !== 'undefined';
}

function remember(src: string, entry: SpriteCacheEntry): void {
    if (!spriteCache.has(src) && spriteCache.size >= MAX_CACHE_ENTRIES) {
        const oldest = spriteCache.keys().next().value;
        if (oldest !== undefined) {
            spriteCache.delete(oldest);
        }
    }
    spriteCache.set(src, entry);
}

/** The loaded image for a URL, or `null` when it still has to be fetched or is absent. */
export function getCachedSprite(src: string): HTMLImageElement | null {
    return spriteCache.get(src)?.image ?? null;
}

/**
 * Loads and decodes one sprite, sharing the in-flight request with parallel callers.
 *
 * A failed load is dropped from the cache so the next attempt can retry instead of
 * replaying the same rejection forever.
 */
export function loadSpriteImage(src: string): Promise<HTMLImageElement> {
    const cached = spriteCache.get(src);
    if (cached) {
        return cached.promise;
    }

    if (!canUseImages()) {
        return Promise.reject(new Error('Sprite images are unavailable in this environment.'));
    }

    const image = new Image();
    image.decoding = 'async';

    const promise = new Promise<HTMLImageElement>((resolve, reject) => {
        image.onload = () => {
            const finish = () => resolve(image);
            if (typeof image.decode === 'function') {
                image.decode().then(finish, finish);
            } else {
                finish();
            }
        };
        image.onerror = () => reject(new Error(`Failed to load sprite: ${src}`));
    });

    const entry: SpriteCacheEntry = { image: null, promise };
    promise.then(
        (loaded) => {
            entry.image = loaded;
        },
        () => {
            if (spriteCache.get(src) === entry) {
                spriteCache.delete(src);
            }
        },
    );
    remember(src, entry);
    image.src = src;

    return promise;
}

export interface PreloadSpritesOptions {
    signal?: AbortSignal;
    /** URLs started at once; defaults to 8. */
    batchSize?: number;
    onProgress?: (loaded: number, total: number) => void;
}

/**
 * Warms a list of sprite URLs in small batches so the main thread keeps animating
 * the loading screen between batches. Individual failures are ignored: a missing
 * sprite already degrades to the call site's fallback.
 */
export async function preloadSpriteUrls(
    urls: readonly string[],
    options: PreloadSpritesOptions = {},
): Promise<void> {
    if (!canUseImages()) return;

    const unique = [...new Set(urls.filter((url) => url.length > 0))];
    const batchSize = Math.max(1, Math.round(options.batchSize ?? 8));
    let loaded = 0;

    for (let index = 0; index < unique.length; index += batchSize) {
        if (options.signal?.aborted) return;
        const batch = unique.slice(index, index + batchSize);
        await Promise.allSettled(batch.map((src) => loadSpriteImage(src)));
        loaded += batch.length;
        options.onProgress?.(loaded, unique.length);
    }
}

/** Drops the sprite cache (tests and development reloads). */
export function clearSpriteCache(): void {
    spriteCache.clear();
}
