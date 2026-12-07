import type { FC } from 'react';
import { useTranslation } from 'react-i18next';
import type { CombatSide, CombatState } from '../../../../types/CombatType';
import { upcomingTurnIds } from '../../../../services/combat/turnOrderService';

interface CombatTurnOrderBarProps {
	/** Live combat state; the encounter name, the round counter and the turn queue are read from it. */
	state: CombatState;
	/** Which side the board draws on the left; the token colours follow the board. */
	leftSide: CombatSide;
	/** What the fight is waiting on (target prompt, acting notice or outcome). */
	hint?: string;
	/** How many upcoming turns to show. */
	maxTokens?: number;
	className?: string;
}

interface TurnToken {
	key: string;
	initials: string;
	name: string;
	/** Drawn on the left of the board, so it takes the left (green) tone. */
	left: boolean;
	active: boolean;
	/** A closed slot at the end of the known queue. */
	unknown?: boolean;
}

const DEFAULT_MAX_TOKENS = 4;

/** Two uppercase letters taken from the first two words of a name. */
function initialsOf(name: string): string {
	const words = name
		.split(/[^\p{L}\p{N}]+/u)
		.filter((word) => word.length > 0);

	if (words.length === 0) {
		return '??';
	}

	return words
		.slice(0, 2)
		.map((word) => word.charAt(0).toUpperCase())
		.join('');
}

/**
 * The battle header: where the fight happens on the left of the eye and who acts
 * next on the right.
 *
 * The site takes the centre — its name, and under it the round — because it is the
 * one caption the player reads without looking away from the board. The turn queue
 * sits on the right with each unit's name under its token, so the order reads at a
 * glance instead of through a hover.
 */
export const CombatTurnOrderBar: FC<CombatTurnOrderBarProps> = ({
	state,
	leftSide,
	hint,
	maxTokens = DEFAULT_MAX_TOKENS,
	className = '',
}) => {
	const { t } = useTranslation('combat');

	const unitsById = new Map(state.units.map((unit) => [unit.id, unit]));
	const realSlots = Math.max(0, maxTokens - 1);
	const upcoming: TurnToken[] = upcomingTurnIds(state, realSlots).map((unitId, index) => {
		const unit = unitsById.get(unitId);
		const name = unit?.name ?? t('combat.turnBar.unknown');

		return {
			key: `${unitId}:${index}`,
			initials: initialsOf(name),
			name,
			left: unit?.side === leftSide,
			active: index === 0,
		};
	});

	// The last slot is always the closed `?`: the round's tail is known, but the
	// next one is replanned from whoever survives, so it must stay unspoken.
	const tokens: TurnToken[] = [...upcoming];
	while (tokens.length < maxTokens) {
		tokens.push({
			key: `unknown:${tokens.length}`,
			initials: '?',
			name: t('combat.turnBar.unknown'),
			left: false,
			active: false,
			unknown: true,
		});
	}

	return (
		<div
			aria-label={t('combat.turnBar.order')}
			className={`pointer-events-none grid grid-cols-1 items-start justify-items-center gap-1.5 border-b border-galatime-line bg-gradient-to-b from-black/80 via-black/45 to-transparent px-4 pb-2 pt-1.5 backdrop-blur-sm sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:items-start sm:justify-items-stretch sm:gap-4 ${className}`}
		>
			<div aria-hidden="true" className="hidden min-w-0 sm:col-start-1 sm:row-start-1 sm:block" />

			<div className="flex min-w-0 flex-col items-center gap-0.5 text-center sm:col-start-2 sm:row-start-1 sm:self-start">
				<h2 className="max-w-[84vw] truncate font-custom text-base leading-normal tracking-[0.28em] text-galatime-ink sm:max-w-[42vw]">
					{state.encounterName}
				</h2>
				<span className="font-custom text-2xs leading-none tracking-[0.24em] text-galatime-inkFaint">
					{t('combat.turnBar.turn')} {String(state.round).padStart(2, '0')}
				</span>

				{/* What the fight is waiting on sits under the turn line without
				    pushing the title or turn around. */}
				{hint && (
					<span className="mt-0.5 flex min-w-0 max-w-[min(100%,22rem)] items-center gap-2 border-game border-galatime-warning/50 bg-black/60 px-2 py-1 backdrop-blur-sm">
						<span className="h-1 w-1 shrink-0 bg-galatime-warning" />
						<p
							aria-live="polite"
							className="min-w-0 truncate font-custom text-2xs leading-normal tracking-[0.14em] text-galatime-warning"
						>
							{hint}
						</p>
					</span>
				)}
			</div>

			<div className="flex min-w-0 flex-col items-end gap-1 sm:col-start-3 sm:row-start-1">
				<span className="font-custom text-2xs leading-none tracking-[0.22em] text-galatime-inkFaint">
					{t('combat.turnBar.order')}
				</span>

				<ol className="flex shrink-0 items-end gap-1.5 sm:gap-2">
					{tokens.map((token) => (
						<li key={token.key} className="flex w-9 flex-col items-center gap-0 sm:w-10">
							<svg
								aria-hidden="true"
								viewBox="0 0 8 5"
								className={`h-[5px] w-2 ${token.active ? 'text-galatime-warning' : 'text-transparent'}`}
							>
								<path d="M0 0l4 5 4-5z" fill="currentColor" />
							</svg>

							<span
								title={token.name}
								className={`flex h-9 w-9 items-center justify-center border-game font-custom text-sm uppercase leading-none ${
									token.unknown
										? 'border-galatime-lineMid bg-black/30 text-galatime-inkFaint'
										: token.active
											? 'border-galatime-warning bg-galatime-warning/15 text-galatime-warning'
											: token.left
												? 'border-galatime-successHover/70 bg-black/45 text-galatime-successHover'
												: 'border-galatime-error/60 bg-black/45 text-galatime-error'
								}`}
							>
								{token.initials}
							</span>

							<span
								title={token.name}
								className={`mt-0.5 w-full truncate text-center font-custom text-2xs leading-normal tracking-[0.04em] ${
									token.active
										? 'text-galatime-warning'
										: token.unknown
											? 'text-galatime-lineStrong'
											: 'text-galatime-inkMuted'
								}`}
							>
								{token.name}
							</span>
						</li>
					))}
				</ol>
			</div>
		</div>
	);
};

export default CombatTurnOrderBar;
