import { useEffect, useState } from 'react';
import { getCachedSprite, loadSpriteImage } from '../services/spriteCacheService';

export interface SpriteNaturalSize {
    width: number;
    height: number;
}

interface LoadedSpriteSize extends SpriteNaturalSize {
    src: string;
}

function sizeFromImage(image: HTMLImageElement | null): SpriteNaturalSize | null {
    if (!image || image.naturalWidth <= 0 || image.naturalHeight <= 0) return null;
    return { width: image.naturalWidth, height: image.naturalHeight };
}

function cachedSize(src: string | undefined): SpriteNaturalSize | null {
    if (!src) return null;
    return sizeFromImage(getCachedSprite(src));
}

/**
 * Natural bitmap dimensions of a sprite URL.
 *
 * Reads the shared decoded-image cache synchronously when possible so a preloaded sprite
 * settles on its true size on the first render; otherwise it follows the shared load promise.
 * Returns `null` while the bitmap is unavailable or failed to load.
 */
export function useSpriteNaturalSize(src: string | undefined): SpriteNaturalSize | null {
    const [loaded, setLoaded] = useState<LoadedSpriteSize | null>(null);
    const cached = cachedSize(src);

    useEffect(() => {
        if (!src || getCachedSprite(src)) return undefined;

        let cancelled = false;
        void loadSpriteImage(src).then(
            (image) => {
                if (cancelled) return;
                setLoaded({
                    src,
                    width: image.naturalWidth,
                    height: image.naturalHeight,
                });
            },
            () => {
                // A failed sprite already degrades to the call site's fallback.
            },
        );
        return () => {
            cancelled = true;
        };
    }, [src]);

    if (cached) return cached;
    if (loaded && loaded.src === src) {
        return { width: loaded.width, height: loaded.height };
    }
    return null;
}
