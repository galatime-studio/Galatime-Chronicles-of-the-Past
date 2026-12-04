import React from 'react';

/**
 * Small interface glyphs for the settings redesign.
 *
 * Standard lucide stroke paths on a 24×24 box. Everything paints with `currentColor` and is
 * sized in `em`, so the wrapper's font-size decides how big the glyph is — pass a `text-*`
 * class to the parent (or `h-*`/`w-*` here) rather than a pixel size baked in. The rail's
 * section icons are NOT here: they have no art yet and render the shared `UnknownIcon` from
 * `GalatimeIcon` instead.
 */

interface SettingsIconProps {
    className?: string;
}

const em = 'h-[1em] w-[1em]';

interface StrokeIconProps extends SettingsIconProps {
    paths: string[];
    /** Extra elements (circles) the path shorthand cannot express. */
    children?: React.ReactNode;
}

const StrokeIcon: React.FC<StrokeIconProps> = ({ className = '', paths, children }) => (
    <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className={`${em} ${className}`}
    >
        {paths.map((d) => <path key={d} d={d} />)}
        {children}
    </svg>
);

export const LogOutIcon: React.FC<SettingsIconProps> = ({ className = '' }) => (
    <StrokeIcon className={className} paths={[
        'm16 17 5-5-5-5',
        'M21 12H9',
        'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4',
    ]} />
);

/** Counter-clockwise rotate — the restore-defaults arrow. */
export const RotateIcon: React.FC<SettingsIconProps> = ({ className = '' }) => (
    <StrokeIcon className={className} paths={[
        'M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8',
        'M3 3v5h5',
    ]} />
);

export const InfoIcon: React.FC<SettingsIconProps> = ({ className = '' }) => (
    <StrokeIcon className={className} paths={['M12 16v-4', 'M12 8h.01']}>
        <circle cx="12" cy="12" r="10" />
    </StrokeIcon>
);

export const CheckIcon: React.FC<SettingsIconProps> = ({ className = '' }) => (
    <StrokeIcon className={className} paths={['M20 6 9 17l-5-5']} />
);
