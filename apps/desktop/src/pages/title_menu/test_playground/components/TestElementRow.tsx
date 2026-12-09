import type { ReactNode } from 'react';

interface TestElementRowProps {
    /** Row label, held in a fixed gutter on the left. */
    label: string;
    /** Row content, laid out from the label's right edge. */
    children: ReactNode;
}

/**
 * One labelled line of the element page.
 *
 * The playground reads like the Settings sheet: every fact is a row of its group, separated from
 * its neighbour by a hairline. The label keeps a fixed gutter, so the values of a section line up
 * even when the rows are different heights.
 */
export function TestElementRow({ label, children }: TestElementRowProps) {
    return (
        <div className="flex items-start gap-6 border-b-game border-galatime-lineSoft px-5 py-3 last:border-b-0">
            <span className="w-32 shrink-0 text-xs text-galatime-inkFaint">{label}</span>
            <span className="min-w-0 flex-1 text-sm text-white">{children}</span>
        </div>
    );
}
