import React from 'react';

interface SettingsGroupProps {
    /** Group name shown in the header strip. */
    title: string;
    /** Number of options inside, printed at the right of the header strip. */
    count?: number;
    /** The rows (typically `SettingsRow`s). */
    children: React.ReactNode;
    /** Extra classes for the whole group. */
    className?: string;
}

/**
 * A named block of settings rows: a darker header strip (name + option count) over the row
 * stack. Groups sit flush against each other inside the bordered island the page draws, so the
 * block owns no outer margin, outline or background of its own. The body's bottom divider only
 * separates the next group — the last one in the island drops it, because the island's own
 * outline already closes the stack and two outlines must not sit one on top of the other.
 */
const SettingsGroup: React.FC<SettingsGroupProps> = ({ title, count, children, className = '' }) => (
    <section className={`group/rows ${className}`}>
        <header className="flex h-8 items-center justify-between border-b-game border-galatime-lineSoft bg-galatime-panel px-5">
            <h2 className="font-custom text-2xs tracking-[0.16em] text-galatime-inkMuted">{title}</h2>
            {typeof count === 'number' && (
                <span className="font-custom text-2xs text-galatime-inkFaint">{count}</span>
            )}
        </header>

        <div className="border-b-game border-galatime-lineSoft group-last/rows:border-b-0">
            {children}
        </div>
    </section>
);

export default SettingsGroup;
