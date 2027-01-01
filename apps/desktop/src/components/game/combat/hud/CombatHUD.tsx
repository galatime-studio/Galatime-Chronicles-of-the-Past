import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import CommonImage from '../../../common/CommonImage';
import CommonTooltip from '../../../common/CommonTooltip';
import { ElementIcon, UNKNOWN_ELEMENT_ICON } from '../../../../assets/GalatimeIcon';
import type { CombatActionKind, CombatLine } from '../../../../types/CombatType';
import type { ControlId } from '../../../../constants/ControlConstants';
import type { CombatStatusBadge } from '../formation/CombatFormationHUD.types';
import AttackCard, { type Attack } from './AttackCard';
import CombatStatsBar from './CombatStatsBar';
import ExtraMovementCard from './ExtraMovementCard';

export type { Attack } from './AttackCard';

export interface CombatMovementWeapon {
	id: string;
	name: string;
	elementId: string;
	durability?: number | null;
	indestructible?: boolean;
	/** `true` when the swing is a melee strike (not a bow shot or a throw), so it wears the melee glyph. */
	melee?: boolean;
}

export interface CombatExtraMovement {
	id: string;
	title: string;
	iconKind: CombatActionKind;
	kind: string;
	staminaCost: number;
	manaCost: number;
	description?: string;
	weapon?: CombatMovementWeapon | null;
	disabled?: boolean;
	disabledReason?: string;
	/** Key that presses this card, spelled as a key cap; omitted when unbound. */
	hotkey?: string | null;
	/** The control behind that key, so a held key can paint the card pressed. */
	controlId?: ControlId | null;
}

/** Fallback movements used when the encounter does not supply its own list. */
export const DEFAULT_EXTRA_MOVEMENTS: CombatExtraMovement[] = [
	{ id: 'defend', title: 'Defend', iconKind: 'defend', kind: 'defend', staminaCost: 0, manaCost: 0 },
	{ id: 'weapon', title: 'Weapon', iconKind: 'weapon', kind: 'weapon', staminaCost: 0, manaCost: 0 },
	{ id: 'rest', title: 'Rest', iconKind: 'rest', kind: 'rest', staminaCost: 0, manaCost: 0 },
	{ id: 'inventory', title: 'Bag', iconKind: 'inventory', kind: 'inventory', staminaCost: 0, manaCost: 0 },
	{ id: 'switch_line', title: 'Switch line', iconKind: 'switch_line', kind: 'switch_line', staminaCost: 0, manaCost: 0 },
	{ id: 'flee', title: 'Flee', iconKind: 'flee', kind: 'flee', staminaCost: 0, manaCost: 0 },
];

interface CombatHUDProps {
	hp: { current: number; max: number };
	mana: { current: number; max: number };
	stamina: { current: number; max: number };
	unitId?: string;
	unitName?: string;
	unitSpriteUrl?: string;
	unitSubtitle?: string;
	/** Lane the unit stands in, drawn as the gold position line under its name. */
	unitLane?: CombatLine;
	/** The turn belongs to somebody else (or a resolved step is playing). */
	waiting?: boolean;
	/** Name of the unit the fight is waiting on, when `waiting` is set. */
	waitingFor?: string;
	statusBadges?: readonly CombatStatusBadge[];
	attacks: Attack[];
	extraMovements?: CombatExtraMovement[];
	selectedActionId?: string | number | null;
	onAttackClick: (attack: Attack) => void;
	onExtraMovementClick: (movement: CombatExtraMovement) => void;
	gridConfig?: { columns: number; rows: number };
	className?: string;
}

const BADGE_TONE_CLASS: Record<CombatStatusBadge['tone'], string> = {
	buff: 'border-galatime-success/70 text-galatime-success',
	debuff: 'border-galatime-error/70 text-galatime-error',
	neutral: 'border-galatime-lineStrong text-galatime-inkMuted',
};

const BADGE_TONE_DOT: Record<CombatStatusBadge['tone'], string> = {
	buff: 'bg-galatime-success',
	debuff: 'bg-galatime-error',
	neutral: 'bg-galatime-inkMuted',
};

interface VitalRow {
	key: string;
	label: string;
	pool: { current: number; max: number };
	labelClass: string;
	fillClass: string;
	restoreClass: string;
	/** Height of the framed track; mana/stamina stay thinner than health. */
	frameClass: string;
	/** Height of the fill inside the framed track. */
	barClass: string;
	/** Cost the aimed action would spend from this pool, previewed on the track. */
	preview?: number;
	/** Paint a gradient fill across the whole track so it does not move as the pool drains. */
	fillSpansTrack?: boolean;
}

/**
 * Bottom command panel: the wounded unit on the left (portrait, name, health,
 * mana and stamina), the attack grid on the right and the movement row below.
 */
export const CombatHUD: React.FC<CombatHUDProps> = ({
	hp,
	mana,
	stamina,
	unitId,
	unitName,
	unitSpriteUrl,
	unitSubtitle,
	unitLane,
	waiting = false,
	waitingFor,
	statusBadges,
	attacks,
	extraMovements = DEFAULT_EXTRA_MOVEMENTS,
	selectedActionId = null,
	onAttackClick,
	onExtraMovementClick,
	gridConfig = { columns: 2, rows: 2 },
	className = '',
}) => {
	const { t } = useTranslation('combat');
	const [hoveredActionId, setHoveredActionId] = useState<string | number | null>(null);

	const { columns, rows } = gridConfig;
	const totalSlots = columns * rows;
	const aiming = selectedActionId !== null;

	const displayAttacks = useMemo(() => {
		const slots: (Attack | null)[] = attacks.slice(0, totalSlots);
		while (slots.length < totalSlots) {
			slots.push(null);
		}
		return slots;
	}, [attacks, totalSlots]);

	const findActionCost = (id: string | number | null) => {
		if (id === null) {
			return null;
		}
		const attack = attacks.find((entry) => entry.id === id);
		if (attack) {
			return attack.disabled ? null : { mana: attack.mana_cost, stamina: attack.stamina_cost };
		}
		const movement = extraMovements.find((entry) => entry.id === id);
		if (!movement || movement.disabled) {
			return null;
		}
		return { mana: movement.manaCost, stamina: movement.staminaCost };
	};

	const previewedCost = findActionCost(selectedActionId) ?? findActionCost(hoveredActionId);
	const previewMana = previewedCost?.mana ? previewedCost.mana : undefined;
	const previewStamina = previewedCost?.stamina ? previewedCost.stamina : undefined;

	useEffect(() => {
		setHoveredActionId(null);
	}, [mana.current, stamina.current]);

	const badges = statusBadges ?? [];
	const damageBadges = badges.filter((badge) => badge.damageOverTime);
	const statusOnlyBadges = badges.filter((badge) => !badge.damageOverTime);
	const aimedAttack = selectedActionId === null
		? null
		: attacks.find((attack) => attack.id === selectedActionId) ?? null;
	const aimedMovement = selectedActionId === null
		? null
		: extraMovements.find((movement) => movement.id === selectedActionId) ?? null;
	const aimedName = aimedAttack?.title ?? aimedMovement?.title ?? null;

	// While somebody else acts (or the resolved step is still playing) there is
	// nothing to aim: the header reports the wait instead of inviting an action.
	const headerChip = waiting
		? t('combat.hud.waiting')
		: aimedName ?? t('combat.hud.ready');
	const headerPrompt = waiting
		? waitingFor
			? waitingFor === unitName
				? t('combat.hud.resolving')
				: t('combat.waitingFor', { unit: waitingFor })
			: t('combat.hud.waitingPrompt')
		: aimedName
			? t('combat.hud.aiming')
			: t('combat.hud.noAction');
	const laneLabel = unitLane === 'front'
		? t('combat.hud.frontLane')
		: unitLane === 'rear'
			? t('combat.hud.rearLane')
			: null;

	const vitals: VitalRow[] = [
		{
			key: 'hp',
			label: t('combat.hud.hp'),
			pool: hp,
			labelClass: 'text-galatime-stats-health',
			fillClass: 'bg-galatime-stats-health',
			restoreClass: 'bg-galatime-stats-gain-health',
			frameClass: 'h-3 @5xl:h-3.5',
			barClass: 'h-3 @5xl:h-3.5',
		},
		{
			key: 'mana',
			label: t('combat.hud.mana'),
			pool: mana,
			labelClass: 'text-galatime-stats-manaTo',
			fillClass: 'bg-gradient-to-r from-galatime-stats-manaFrom to-galatime-stats-manaTo',
			restoreClass: 'bg-galatime-stats-gain-mana',
			frameClass: 'h-2 @5xl:h-2.5',
			barClass: 'h-2 @5xl:h-2.5',
			preview: previewMana,
			fillSpansTrack: true,
		},
		{
			key: 'stamina',
			label: t('combat.hud.stamina'),
			pool: stamina,
			labelClass: 'text-galatime-stats-stamina',
			fillClass: 'bg-galatime-stats-stamina',
			restoreClass: 'bg-galatime-stats-gain-stamina',
			frameClass: 'h-2 @5xl:h-2.5',
			barClass: 'h-2 @5xl:h-2.5',
			preview: previewStamina,
		},
	];

	const fleeMovements = extraMovements.filter((movement) => movement.kind === 'flee');
	const commandMovements = extraMovements.filter((movement) => movement.kind !== 'flee');
	// The footer row reads as one cluster: the four universal actions, a
	// divider, then the line switch — all equally spaced — with fleeing kept
	// apart at the far right.
	const unitMovements = commandMovements.slice(0, 4);
	const lineMovements = commandMovements.slice(4);

	const renderMovement = (movement: CombatExtraMovement) => (
		<div key={movement.id} className="min-w-[6.75rem]">
			<ExtraMovementCard
				iconKind={movement.iconKind}
				title={movement.title}
				description={movement.description}
				weapon={movement.weapon}
				selected={movement.id === selectedActionId}
				dimmed={aiming && movement.id !== selectedActionId}
				disabled={movement.disabled}
				disabledReason={movement.disabledReason}
				hotkey={movement.hotkey}
				controlId={movement.controlId}
				onMouseEnter={() => setHoveredActionId(movement.id)}
				onMouseLeave={() =>
					setHoveredActionId((current) => (current === movement.id ? null : current))
				}
				onClick={() => onExtraMovementClick(movement)}
			/>
		</div>
	);

	return (
		// A size container cannot query its own width, so the responsive spacing
		// of the panel's own rows lives on this inner wrapper while the outer
		// element stays the @container every descendant measures against.
		<div
			className={`@container w-full border-t-game border-galatime-lineSoft bg-galatime-panel px-3 pb-2 pt-2 shadow-[0_-10px_26px_rgba(0,0,0,0.7)] sm:px-7 ${className}`}
		>
			<div className="mx-auto flex w-full flex-col gap-1.5 @5xl:gap-2">
				{/* Panel header: the aimed action (or the idle Orders label) and its cost. */}
				<div className="flex items-center justify-between gap-3">
					<div className="flex min-w-0 items-center gap-2.5">
						<span className={`flex min-w-0 items-center gap-1.5 px-1.5 py-0.5 outline-game @5xl:px-2 @5xl:py-1 ${waiting ? 'bg-galatime-panelSunken outline-galatime-line' : 'bg-galatime-goldDeep outline-galatime-gold/70'}`}>
							<span className={`h-1 w-1 @5xl:h-1.5 @5xl:w-1.5 ${waiting ? 'bg-galatime-inkFaint' : 'bg-galatime-gold'}`} />
							<span className={`truncate font-custom text-2xs leading-none tracking-[0.16em] ${waiting ? 'text-galatime-inkMuted' : 'text-galatime-gold'}`}>
								{headerChip}
							</span>
						</span>
						<span aria-hidden="true" className="h-3 w-px shrink-0 bg-galatime-line @5xl:h-4" />
						<span className="truncate font-custom text-2xs leading-none tracking-[0.1em] text-galatime-inkMuted">
							{headerPrompt}
						</span>
					</div>

					<div className="flex shrink-0 items-center gap-2 @5xl:gap-3">
						{(previewMana !== undefined || previewStamina !== undefined) && (
							<div className="flex items-center gap-2.5 font-custom text-xs leading-none tabular-nums @5xl:gap-3">
								{previewMana !== undefined && (
									<span className="text-galatime-stats-manaTo">
										{`−${previewMana} ${t('combat.hud.manaShort')}`}
									</span>
								)}
								{previewStamina !== undefined && (
									<span className="text-galatime-stats-stamina">
										{`−${previewStamina} ${t('combat.hud.staminaShort')}`}
									</span>
								)}
							</div>
						)}
					</div>
				</div>

				{/* Panel body: vitals on the left, the four action cards on the right. */}
				<div className="flex min-w-0 flex-col gap-1.5 lg:flex-row lg:items-stretch lg:gap-2 @5xl:gap-2">
					<div className="flex w-full shrink-0 flex-col gap-1.5 outline-game outline-galatime-line bg-galatime-panelCard p-1.5 lg:w-[16rem] @5xl:w-[20rem] @5xl:gap-2 @5xl:p-2">
						<div className="flex min-w-0 flex-row items-center gap-2 @5xl:gap-2.5">
							<div className="relative h-11 w-11 shrink-0 overflow-hidden bg-galatime-panelRaised outline-game outline-galatime-stats-health/70 @5xl:h-14 @5xl:w-14">
								<CommonImage
									src={unitSpriteUrl ?? UNKNOWN_ELEMENT_ICON}
									alt={unitName ?? ''}
									fallbackSrc={UNKNOWN_ELEMENT_ICON}
									className="h-full w-full object-contain p-0.5"
									supersample={2}
								/>
							</div>
							<div className="flex min-w-0 flex-1 flex-col gap-0.5 @5xl:gap-1">
								<span className="truncate font-custom text-lg leading-none tracking-[0.12em] text-galatime-ink">
									{unitName ?? '—'}
								</span>
								{unitSubtitle && (
									<span className="truncate font-custom text-2xs leading-none tracking-[0.16em] text-galatime-inkMuted">
										{unitSubtitle}
									</span>
								)}
								{laneLabel && (
									<span className="truncate font-custom text-2xs leading-none tracking-[0.16em] text-galatime-gold">
										{laneLabel}
									</span>
								)}
							</div>
						</div>

						<div aria-hidden="true" className="h-px w-full bg-galatime-line" />

						<div className="flex flex-col gap-1 @5xl:gap-1.5">
							{vitals.map((vital) => {
								// Pure DoTs read inline beside HEALTH, where the plate's
								// condition word would sit, instead of beside the track.
								const inlineBadges = vital.key === 'hp' ? damageBadges : [];
								return (
									<div key={vital.key} className="flex flex-col gap-0.5">
										<div className="flex min-w-0 items-center gap-1.5">
											<span className={`shrink-0 font-custom text-2xs uppercase leading-none tracking-[0.14em] ${vital.labelClass}`}>
												{vital.label}
											</span>
											{inlineBadges.length > 0 && (
												<span className="flex min-w-0 items-center gap-1 overflow-hidden font-custom text-2xs leading-none tracking-[0.08em]">
													{inlineBadges.map((badge, index) => (
														<span key={badge.id} className="flex shrink-0 items-baseline gap-0.5 text-galatime-error">
															{index > 0 && <span aria-hidden="true" className="text-galatime-error/40">·</span>}
															<span>{badge.label}</span>
															{badge.turns != null && (
																<span className="tabular-nums text-galatime-error/70">{badge.turns}</span>
															)}
														</span>
													))}
												</span>
											)}
											<span aria-hidden="true" className="min-w-2 flex-1 border-b border-dotted border-galatime-lineMid" />
									</div>

										<div className={`relative min-w-0 bg-galatime-track outline-game outline-galatime-line ${vital.frameClass}`}>
											<CombatStatsBar
												key={`${unitId ?? 'unit'}:${vital.key}`}
												current={vital.pool.current}
												max={vital.pool.max}
												showTitle={false}
												orientation="ltr"
												className={vital.barClass}
												trackHeightClass={vital.barClass}
												trackClass="bg-transparent"
												healthClass={vital.fillClass}
												restoreClass={vital.restoreClass}
												fillSpansTrack={vital.fillSpansTrack}
												previewDeplete={vital.preview}
												previewDepleteClass="bg-black/60"
											/>
											{/* Two notches split the track into its critical, watch and comfortable bands. */}
											<div aria-hidden="true" className="pointer-events-none absolute inset-0 flex">
												<span className="flex-1 border-r border-black/60" />
												<span className="flex-1 border-r border-black/60" />
												<span className="flex-1" />
											</div>
										</div>
									</div>
								);
							})}
						</div>

						<div className="mt-auto flex h-4 items-center gap-1.5 @5xl:h-[18px]">
							<span className="shrink-0 font-custom text-2xs leading-none tracking-[0.14em] text-galatime-inkMuted">
								{t('combat.hud.status')}
							</span>
							<div className="flex min-w-0 shrink items-center gap-1 overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
								{statusOnlyBadges.length > 0 ? (
									statusOnlyBadges.map((badge) => (
										<CommonTooltip
											key={badge.id}
											content={badge.description || badge.label}
											textClassName="whitespace-pre-line font-custom text-2xs leading-snug"
										>
											<span
												aria-label={badge.label}
												className={`flex h-4 shrink-0 items-center gap-1 border-game bg-galatime-panel px-1 @5xl:h-[18px] @5xl:gap-1.5 @5xl:px-1.5 ${BADGE_TONE_CLASS[badge.tone]}`}
											>
												{badge.elementId ? (
													<ElementIcon id={badge.elementId} className="h-2 w-2 @5xl:h-2.5 @5xl:w-2.5" />
												) : (
													<span className={`h-1 w-1 shrink-0 @5xl:h-1.5 @5xl:w-1.5 ${BADGE_TONE_DOT[badge.tone]}`} />
												)}
												{badge.named && (
													<span className="font-custom text-2xs leading-none tracking-[0.08em]">
														{badge.label}
													</span>
												)}
												{badge.turns != null && (
													<span className="font-custom text-2xs leading-none tabular-nums text-galatime-inkMuted">
														{badge.turns}
													</span>
												)}
											</span>
										</CommonTooltip>
									))
								) : (
									<span className="flex h-4 shrink-0 items-center border-game border-galatime-lineMid px-1.5 font-custom text-2xs leading-none tracking-[0.12em] text-galatime-inkFaint @5xl:h-[18px]">
										{t('combat.hud.noStatus')}
									</span>
								)}
							</div>
							<span aria-hidden="true" className="min-w-2 flex-1 border-b border-dotted border-galatime-lineMid" />
						</div>
					</div>

					<div
						className="grid min-w-0 flex-1 gap-1.5 @5xl:gap-2"
						style={{
							gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
							gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`,
						}}
					>
						{displayAttacks.map((attack, index) =>
							attack ? (
								<div
									key={attack.id}
									className="min-w-0"
									onMouseEnter={() => setHoveredActionId(attack.id)}
									onMouseLeave={() =>
										setHoveredActionId((current) => (current === attack.id ? null : current))
									}
								>
									<AttackCard
										attack={attack}
										selected={attack.id === selectedActionId}
										dimmed={aiming && attack.id !== selectedActionId}
										disabled={attack.disabled}
										disabledReason={attack.disabledReason}
										hotkey={attack.hotkey}
										controlId={attack.controlId}
										onClick={() => onAttackClick(attack)}
									/>
								</div>
							) : (
								<div
									key={`empty-${index}`}
									className="h-full min-h-16 bg-galatime-panelSunken/60 outline-game outline-dashed outline-galatime-line"
								/>
							),
						)}
					</div>
				</div>

				{/* Movements: the four universal actions, a divider, then the line
				    switch — all equally spaced — with fleeing pushed to the far right. */}
				<div
					aria-label={t('combat.hud.actions')}
					className="flex flex-wrap items-center gap-1.5 @5xl:gap-2"
				>
					{unitMovements.map(renderMovement)}
					<span aria-hidden="true" className="hidden h-5 w-px shrink-0 bg-galatime-line sm:block @5xl:h-6" />
					{lineMovements.map(renderMovement)}
					{fleeMovements.length > 0 && (
						<>
							<span aria-hidden="true" className="hidden flex-1 sm:block" />
							<span aria-hidden="true" className="hidden h-5 w-px bg-galatime-line sm:block @5xl:h-6" />
							{fleeMovements.map(renderMovement)}
						</>
					)}
				</div>
			</div>
		</div>
	);
};

export default CombatHUD;
