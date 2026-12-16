import { Loading } from '@/assets/GalatimeIcon';
import { usePrefersReducedMotion } from '@/hooks/usePrefersReducedMotion';

export type CommonLoadingVariant = 'page' | 'section';

interface CommonLoadingProps {
    /** Already translated status line under the glyph. */
    label?: string;
    /** Optional progress detail under the label, e.g. `1 / 2`. */
    detail?: string;
    /** `page` centres in the available panel; `section` is a compact block inside a section. */
    variant?: CommonLoadingVariant;
    className?: string;
}

const VARIANT_CLASSES: Record<CommonLoadingVariant, string> = {
    page: 'gap-3',
    section: 'gap-2',
};

const IMAGE_CLASSES: Record<CommonLoadingVariant, string> = {
    page: 'h-10',
    section: 'h-6',
};

/**
 * Shared loading state for data-driven screens and sections.
 *
 * Reuses the game's loading glyph and does not pin a height, so a page can show it
 * before its first stage and replace it with content as each stage arrives. The
 * `role="status"` live region announces the label to assistive technology; the pulse
 * is dropped when reduced motion is requested.
 */
export function CommonLoading({ label, detail, variant = 'page', className = '' }: CommonLoadingProps) {
    const reducedMotion = usePrefersReducedMotion();

    return (
        <div
            role="status"
            aria-live="polite"
            className={`flex flex-col items-center justify-center text-center ${VARIANT_CLASSES[variant]} ${className}`}
        >
            <Loading
                containerClassName="gap-2"
                imageClassName={`${IMAGE_CLASSES[variant]} ${reducedMotion ? '' : 'animate-pulse'}`}
            />
            {label && (
                <p className="text-xs text-galatime-inkMuted">{label}</p>
            )}
            {detail && (
                <p className="text-2xs uppercase tracking-[0.15em] text-galatime-inkFaint">{detail}</p>
            )}
        </div>
    );
}

export default CommonLoading;
