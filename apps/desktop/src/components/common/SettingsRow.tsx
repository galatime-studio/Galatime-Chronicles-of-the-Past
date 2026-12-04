import React from 'react';

interface SettingsRowProps {
    /** Visible option name (rendered sentence-case by the style). */
    title: string;
    /** Short secondary line under the title. */
    description?: string;
    /** The control(s) pinned to the right edge (switch, slider, selector, buttons…). */
    children: React.ReactNode;
    /** Extra classes for the row. */
    className?: string;
}

/**
 * One option inside a settings group: title + description on the left, the control floating on
 * the right, separated from the next row by a single hairline. Generalised from the settings
 * mockup's tall option rows so every tab (and the New Game wizard) speaks the same language.
 */
const SettingsRow: React.FC<SettingsRowProps> = ({ title, description, children, className = '' }) => (
    <div className={`flex flex-wrap items-center justify-between gap-4 border-b border-galatime-line px-5 py-5 last:border-b-0 ${className}`}>
        <div className="min-w-0">
            <h3 className="font-custom text-sm tracking-[0.08em] text-white">{title}</h3>
            {description && (
                <p className="mt-1 font-custom text-2xs tracking-[0.06em] text-galatime-inkMuted">{description}</p>
            )}
        </div>

        <div className="flex shrink-0 items-center gap-3">
            {children}
        </div>
    </div>
);

export default SettingsRow;
