import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { Container, ISourceOptions } from '@tsparticles/engine';
import { createParticleLayer } from '../../utils/particlesEngine';

interface TitleMenuLayoutProps {
    children: React.ReactNode;
}

/** Falling-dust particle layer rendered behind every title-menu page. */
const PARTICLES_OPTIONS: ISourceOptions = {
    fullScreen: { enable: false },
    detectRetina: true,
    fpsLimit: 60,
    background: { color: 'transparent' },
    particles: {
        number: { value: 45, density: { enable: true } },
        color: { value: ['#C5B4E9', '#8F92D6', '#FFFFFF'] },
        shape: { type: 'circle' },
        opacity: {
            value: { min: 0.08, max: 0.4 },
            animation: { enable: true, speed: 0.4, minimumValue: 0.05, sync: false },
        },
        size: { value: { min: 1, max: 2.6 } },
        move: {
            enable: true,
            direction: 'bottom',
            speed: { min: 0.4, max: 1.4 },
            random: true,
            straight: false,
            outModes: { default: 'out' },
        },
        wobble: { enable: true, distance: 12, speed: 2 },
    },
    interactivity: { events: { onHover: { enable: false }, onClick: { enable: false } } },
};

/**
 * Shared shell for all title-menu pages: the global `galatime-background`
 * plus a live falling-particles layer. Because this component stays mounted
 * while pages inside it fade in and out (AnimatePresence in App), the
 * background and particles never re-animate between transitions â€” only the
 * page content changes.
 */
export function TitleMenuLayout({ children }: TitleMenuLayoutProps) {
    const { t } = useTranslation();
    const particlesRef = useRef<HTMLDivElement>(null);
    // tsParticles container behind every page, kept so it can be torn down on unmount.
    const particlesContainer = useRef<Container | null>(null);
    // Serialises load/destroy so a StrictMode remount cannot race the previous container.
    // Both mounts load into the SAME element, and the engine keys a container by that
    // element, so the second load hands back the first one's container. Unserialised, the
    // first mount's cleanup then destroys the canvas the second mount believes it owns and
    // the shell is left with no background at all.
    const particlesLifecycle = useRef<Promise<void>>(Promise.resolve());

    useEffect(() => {
        let cancelled = false;
        let retryTimer: number | null = null;

        const scheduleRetry = () => {
            if (cancelled || retryTimer !== null) return;
            retryTimer = window.setTimeout(() => {
                retryTimer = null;
                ensureLayer();
            }, 400);
        };

        /** Mounts the layer if the element has no live canvas (first mount, failure or external destroy). */
        const ensureLayer = () => {
            particlesLifecycle.current = particlesLifecycle.current
                .then(async () => {
                    const element = particlesRef.current;
                    if (cancelled || !element) return;
                    if (element.querySelector('canvas') && particlesContainer.current && !particlesContainer.current.destroyed) {
                        return;
                    }

                    const existing = particlesContainer.current;
                    if (existing && !existing.destroyed) {
                        // Canvas vanished while the container was still alive: drop the
                        // orphaned container before mounting a replacement.
                        existing.destroy();
                    }
                    particlesContainer.current = null;

                    const container = await createParticleLayer(element, PARTICLES_OPTIONS);
                    if (!container) {
                        // A failed/dead load would otherwise leave the shell with no background
                        // until the next full mount; try again shortly.
                        scheduleRetry();
                        return;
                    }

                    // Only ever destroy our own container: on a StrictMode remount this one is
                    // the discarded layer's, while the survivor is the successor's.
                    if (cancelled) {
                        container.destroy();
                        return;
                    }

                    particlesContainer.current = container;
                })
                .catch(() => {
                    // The layer is decorative: swallow failures instead of breaking the shell.
                    scheduleRetry();
                });
        };

        ensureLayer();

        // Self-heal if the container ever gets torn down or its canvas removed while the
        // layout is still mounted (for example by another particle layer colliding with it).
        const element = particlesRef.current;
        const observer = element
            ? new MutationObserver(() => {
                if (cancelled) return;
                const layer = particlesRef.current;
                if (!layer || layer.querySelector('canvas')) return;
                const current = particlesContainer.current;
                if (current?.destroyed) particlesContainer.current = null;
                ensureLayer();
            })
            : null;
        if (element && observer) observer.observe(element, { childList: true });

        return () => {
            cancelled = true;
            observer?.disconnect();
            if (retryTimer !== null) window.clearTimeout(retryTimer);
            particlesLifecycle.current = particlesLifecycle.current
                .then(() => {
                    particlesContainer.current?.destroy();
                    particlesContainer.current = null;
                })
                .catch(() => { });
        };
    }, []);

    return (
        <div className="relative min-h-screen overflow-hidden bg-galatime-background font-custom text-white">
            {/* Particles layer â€” decorative, always behind page content. */}
            <div ref={particlesRef} aria-hidden="true" className="pointer-events-none absolute inset-0 z-0" />
            <div className="relative z-10">{children}</div>

            {/* Build stamp â€” pinned to the shell's bottom-left corner (rather than the page's), so it
                survives the page transitions untouched. Kept faint and non-interactive on purpose: it
                is a signature, not a control, so it must never steal a click from the page above. */}
            <p className="pointer-events-none absolute bottom-2 left-3 z-20 select-none text-2xs uppercase tracking-[0.2em] text-galatime-lineStrong">
                {t('buildInfo.version', { version: __APP_VERSION__ })}
                <span aria-hidden="true"> · </span>
                {t('buildInfo.developedBy')}
            </p>
        </div>
    );
}
