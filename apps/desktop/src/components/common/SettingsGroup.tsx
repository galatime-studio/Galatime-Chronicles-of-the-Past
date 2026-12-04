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
 * A named block of settings rows with the mockup's header strip: sunken label bar (name +
 * option count) over the bordered row stack.
 */
const SettingsGroup: React.FC<SettingsGroupProps> = ({ title, count, children, className = '' }) => (
    <section className={`mb-8 ${className}`}>
        <header className="flex h-8 items-center justify-between border-b border-galatime-line bg-galatime-panel px-5">
            <h2 className="font-custom text-2xs tracking-[0.16em] text-galatime-inkMuted">{title}</h2>
            {typeof count === 'number' && (
                <span className="font-custom text-2xs text-galatime-inkFaint">{count}</span>
            )}
        </header>

        <div className="border-b border-galatime-line">
            {children}
        </div>
    </section>
);

export default SettingsGroup;
