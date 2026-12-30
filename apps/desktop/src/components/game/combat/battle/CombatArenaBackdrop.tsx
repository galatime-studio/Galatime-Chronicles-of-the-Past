import { memo, useEffect, useState, type FC } from 'react';
import type { CombatTimePhase, EffectiveCombatTimePhase } from '../../../../types/CombatType';
import { timePhaseForHour } from '../../../../services/state/worldClock';

interface CombatArenaBackdropProps {
	hour?: number;
	timePhase?: EffectiveCombatTimePhase;
	/** Optional full-bleed arena art; falls back to the procedural scene on error. */
	backdropImage?: string | null;
	className?: string;
}

interface Building {
	x: number;
	width: number;
	height: number;
	cap: 'flat' | 'spire';
	windows: Array<{ x: number; y: number }>;
}

/** Deterministic pseudo random skyline so the city never jumps between renders. */
function buildSkyline(
	seed: number,
	count: number,
	maxHeight: number,
	width: number,
	viewHeight: number,
): Building[] {
	let state = seed;
	const next = () => {
		state = (state * 1664525 + 1013904223) % 4294967296;
		return state / 4294967296;
	};
	const buildings: Building[] = [];
	let x = 0;
	for (let index = 0; index < count; index += 1) {
		const boxWidth = 12 + next() * 46;
		if (x + boxWidth > width) break;
		const height = maxHeight * (0.24 + next() * 0.76);
		const roll = next();
		const windows: Array<{ x: number; y: number }> = [];
		if (boxWidth > 18) {
			const columns = Math.max(1, Math.floor(boxWidth / 10));
			const rows = Math.max(1, Math.floor(height / 16));
			for (let column = 0; column < columns; column += 1) {
				for (let row = 0; row < rows; row += 1) {
					if (next() > 0.55) {
						windows.push({
							x: x + 4 + column * 10,
							y: viewHeight - height + 8 + row * 14,
						});
					}
				}
			}
		}
		buildings.push({
			x,
			width: boxWidth,
			height,
			cap: roll > 0.84 ? 'spire' : 'flat',
			windows,
		});
		x += boxWidth + next() * 8;
	}
	return buildings;
}

const FAR_CITY = buildSkyline(20240917, 52, 88, 1280, 100);
const NEAR_CITY = buildSkyline(771133, 40, 56, 1280, 60);

const STARS = [
	{ left: 6, top: 8, size: 2, opacity: 0.7 },
	{ left: 13, top: 16, size: 1, opacity: 0.5 },
	{ left: 21, top: 6, size: 2, opacity: 0.8 },
	{ left: 29, top: 19, size: 1, opacity: 0.45 },
	{ left: 37, top: 11, size: 2, opacity: 0.65 },
	{ left: 45, top: 22, size: 1, opacity: 0.5 },
	{ left: 53, top: 7, size: 2, opacity: 0.75 },
	{ left: 62, top: 17, size: 1, opacity: 0.5 },
	{ left: 71, top: 9, size: 2, opacity: 0.6 },
	{ left: 84, top: 20, size: 1, opacity: 0.45 },
];

/**
 * The battlefield is painted from the same palette reference in both phases:
 * a pale daylight causeway and its cold night.
 *
 * Geometry is authored against a 1280 x 444 stage and expressed in percentages,
 * so the whole painting scales with the board instead of cropping.
 */
const PALETTE = {
	dawn: {
		sky: 'linear-gradient(180deg,#141B3E 0%,#3A3566 33.333%,#7E5478 66.667%,#E9A489 100%)',
		hills: '#5b4a68',
		hillsOpacity: 0.3,
		cityFar: '#463552',
		cityNear: '#2f2438',
		rim: '#f2b79a',
		rimOpacity: 0.22,
		window: '#f5c24a',
		windowOpacity: 0.45,
		towerBody: '#3b2e48',
		ground: 'linear-gradient(180deg,#3b3546 0%,#1d1926 100%)',
		turf: 'linear-gradient(180deg,#3e3549 0%,#332b3d 38%,#221c2b 72%,#16121e 100%)',
		causeway: '#E9A489',
		causewayOpacity: 0.09,
		ridge: '#100c18',
		mist: '#E9A489',
		edge: '#E9A489',
	},
	day: {
		sky: 'linear-gradient(180deg,#264F86 0%,#4F84B6 33.333%,#84AECB 66.667%,#B9D2DD 100%)',
		hills: '#5e7a8a',
		hillsOpacity: 0.27,
		cityFar: '#4e6a7c',
		cityNear: '#3a4e5e',
		rim: '#dceaef',
		rimOpacity: 0.18,
		window: '#f5c24a',
		windowOpacity: 0.4,
		towerBody: '#42596a',
		ground: 'linear-gradient(180deg,#38452F 0%,#1A2118 100%)',
		turf: 'linear-gradient(180deg,#31402A 0%,#28351F 38%,#1B2317 72%,#11160E 100%)',
		causeway: '#DCEAEF',
		causewayOpacity: 0.07,
		ridge: '#080D08',
		mist: '#DCEAEF',
		edge: '#DCEAEF',
	},
	dusk: {
		sky: 'linear-gradient(180deg,#1B1734 0%,#43305E 33.333%,#8E5070 66.667%,#E0864F 100%)',
		hills: '#5a4362',
		hillsOpacity: 0.32,
		cityFar: '#412f4d',
		cityNear: '#2b2036',
		rim: '#e0864f',
		rimOpacity: 0.22,
		window: '#f5c24a',
		windowOpacity: 0.6,
		towerBody: '#362a42',
		ground: 'linear-gradient(180deg,#3a3340 0%,#1c1721 100%)',
		turf: 'linear-gradient(180deg,#3c3344 0%,#2f2838 38%,#1f1a26 72%,#131019 100%)',
		causeway: '#E0864F',
		causewayOpacity: 0.09,
		ridge: '#100b16',
		mist: '#E0864F',
		edge: '#E0864F',
	},
	night: {
		sky: 'linear-gradient(180deg,#04061A 0%,#0B1130 33.333%,#151D3E 66.667%,#222C52 100%)',
		hills: '#2b3b4c',
		hillsOpacity: 0.4,
		cityFar: '#1b2733',
		cityNear: '#121a24',
		rim: '#9fb6c9',
		rimOpacity: 0.12,
		window: '#f5c24a',
		windowOpacity: 0.72,
		towerBody: '#26313c',
		ground: 'linear-gradient(180deg,#141A12 0%,#080A07 100%)',
		turf: 'linear-gradient(180deg,#182013 0%,#12180F 40%,#0B0F08 75%,#060804 100%)',
		causeway: '#9FB6C9',
		causewayOpacity: 0.05,
		ridge: '#050704',
		mist: '#8FA3AD',
		edge: '#8FA3AD',
	},
} as const;

/** The bodies a night or day can show, with the colour they take at that hour. */
const CELESTIAL_COLORS = {
	dawn: { sun: '#F7C3A1', sunCore: '#FFF0E2', sunGlow: '#E9A489', moon: '#D9D5E8', moonGlow: '#B9CBE8' },
	day: { sun: '#FFF6D8', sunCore: '#FFFFFF', sunGlow: '#FFF6D8', moon: '#DBE4F2', moonGlow: '#B9CBE8' },
	dusk: { sun: '#FFB27A', sunCore: '#FFE3C8', sunGlow: '#E0864F', moon: '#D7D3E6', moonGlow: '#B9CBE8' },
	night: { sun: '#FFF6D8', sunCore: '#FFFFFF', sunGlow: '#FFF6D8', moon: '#DBE4F2', moonGlow: '#B9CBE8' },
} as const;

/**
 * The sun's arc and the moon's arc both start low on the left and end low on
 * the right, staying above the skyline so a twilight body is never swallowed by
 * the city. Dawn/dusk show both bodies: the sun is rising/setting while the
 * moon sets/rises on the opposite side.
 */
const SUNRISE_HOUR = 5;
const SUNSET_HOUR = 19;
const MOONRISE_HOUR = 17;
const MOONSET_HOUR = 31;
const CELESTIAL_X_MIN = 7;
const CELESTIAL_X_MAX = 79;
const CELESTIAL_ARC_BASE = 28;
const CELESTIAL_ARC_TOP = 10;

/** Where a body sits on its arc: `t` 0 is the rise, 1 the set. */
function arcPoint(t: number): { x: number; y: number } {
	const clamped = Math.min(1, Math.max(0, t));
	return {
		x: CELESTIAL_X_MIN + clamped * (CELESTIAL_X_MAX - CELESTIAL_X_MIN),
		y: CELESTIAL_ARC_BASE - Math.sin(Math.PI * clamped) * CELESTIAL_ARC_TOP,
	};
}

function glowOf(color: string): string {
	return `radial-gradient(ellipse 50% 50% at 50% 50%,${color}66 0%,${color}00 100%)`;
}

const LEFT_POOL = 'radial-gradient(ellipse 50% 50% at 50% 50%,#FF5B4C10 0%,#00000000 100%)';
const RIGHT_POOL = 'radial-gradient(ellipse 50% 50% at 50% 50%,#4DE3A412 0%,#00000000 100%)';

const CombatArenaBackdropBase: FC<CombatArenaBackdropProps> = ({ hour, timePhase, backdropImage, className = '' }) => {
	// A failed image reverts to the painted scene; a new image retries the load.
	const [imageFailed, setImageFailed] = useState(false);
	useEffect(() => {
		setImageFailed(false);
	}, [backdropImage]);
	const trimmedBackdrop = typeof backdropImage === 'string' ? backdropImage.trim() : '';
	const backdropSrc = trimmedBackdrop.length > 0 && !imageFailed ? trimmedBackdrop : null;

	// The base band drives the palette and the sky: a `no_solar`/`no_lunar`
	// state still belongs to dawn, day, dusk or night.
	const basePhase: CombatTimePhase = timePhase
		? timePhase.startsWith('dawn')
			? 'dawn'
			: timePhase.startsWith('dusk')
				? 'dusk'
				: timePhase.startsWith('night')
					? 'night'
					: 'day'
		: timePhaseForHour(hour ?? 12);
	const palette = PALETTE[basePhase];
	const sunBlocked = timePhase === 'day_no_solar'
		|| timePhase === 'dawn_no_solar'
		|| timePhase === 'dusk_no_solar';
	const moonBlocked = timePhase === 'night_no_lunar'
		|| timePhase === 'dawn_no_lunar'
		|| timePhase === 'dusk_no_lunar';
	const hasSun = basePhase !== 'night' && !sunBlocked;
	const hasMoon = basePhase !== 'day' && !moonBlocked;
	const label = hour === undefined ? undefined : `${String(hour).padStart(2, '0')}:00`;

	// Both bodies follow opposite halves of the same arc. With no explicit hour
	// (a preview, the training harness) each band gets a representative hour.
	const phaseHour = hour ?? ({ dawn: 6, day: 12, dusk: 18, night: 0 } as const)[basePhase];
	const sunT = (phaseHour - SUNRISE_HOUR) / (SUNSET_HOUR - SUNRISE_HOUR);
	const sunPoint = arcPoint(sunT);
	// How high the sun is on its arc: 0 at the rise/set, 1 at the zenith.
	const sunIntensity = Math.sin(Math.PI * Math.min(1, Math.max(0, sunT)));
	const moonHour = phaseHour < MOONRISE_HOUR ? phaseHour + 24 : phaseHour;
	const moonPoint = arcPoint((moonHour - MOONRISE_HOUR) / (MOONSET_HOUR - MOONRISE_HOUR));
	const colors = CELESTIAL_COLORS[basePhase];
	const sunOpacity = basePhase === 'night' ? 0 : 0.9;
	const moonOpacity = basePhase === 'day'
		? 0
		: basePhase === 'night'
			? 1
			: basePhase === 'dawn'
				? 0.5
				: 0.55;
	const starOpacity = basePhase === 'night'
		? 1
		: basePhase === 'dawn' || basePhase === 'dusk'
			? 0.4
			: 0;
	const towerGlow = `radial-gradient(ellipse 50% 50% at 50% 50%,${palette.mist}1C 0%,#00000000 100%)`;
	const towerWindowGlow = basePhase === 'night' ? 0.14 : basePhase === 'day' ? 0.08 : 0.11;

	return (
		<div
			aria-hidden="true"
			data-combat-backdrop={basePhase}
			data-combat-hour={label}
			className={`pointer-events-none absolute inset-0 overflow-hidden select-none ${className}`}
		>
			{backdropSrc !== null ? (
				<>
					{/* Arena background art covers the whole board when it loads; the
					    foreground causeway, light pools, bluff and vignettes below
					    still layer over it so fighters stay grounded. */}
					<img
						src={backdropSrc}
						alt=""
						draggable={false}
						className="absolute inset-0 h-full w-full object-cover"
						onError={() => setImageFailed(true)}
					/>
					<div
						className="absolute inset-x-0 top-0"
						style={{
							height: '47.75%',
							backgroundImage: 'linear-gradient(180deg, rgba(9,9,26,0.32) 0%, rgba(9,9,26,0) 100%)',
						}}
					/>
					<div
						className="absolute inset-x-0 bottom-0"
						style={{
							top: '47.75%',
							backgroundImage: 'linear-gradient(180deg, rgba(9,9,26,0) 0%, rgba(9,9,26,0.35) 55%, rgba(9,9,26,0.62) 100%)',
						}}
					/>
				</>
			) : (
				<>
					{/* Sky */}
					<div
						className="absolute inset-x-0 top-0"
						style={{ height: '47.75%', backgroundImage: palette.sky }}
					/>

			{/* Stars, fully out at night and faint through the two twilights. */}
			{starOpacity > 0 && STARS.map((star) => (
				<span
					key={`${star.left}-${star.top}`}
					className="absolute bg-white"
					style={{
						left: `${star.left}%`,
						top: `${star.top}%`,
						width: star.size,
						height: star.size,
						opacity: star.opacity * starOpacity,
					}}
				/>
			))}

			{/* Sun and moon: each rides its own half of the arc, so the sky changes
			    through dawn, day, dusk and night instead of showing a fixed disc. */}
			{hasSun && (
				<>
					{/* A broad, colourless halo that only opens up near the zenith, so
					    the noon sun reads bright instead of merely pale. */}
					<div
						className="absolute rounded-[50%]"
						style={{
							left: `${sunPoint.x}%`,
							top: `${sunPoint.y}%`,
							width: '24%',
							height: '52%',
							transform: 'translate(-50%, -50%)',
							backgroundImage: glowOf(colors.sunCore),
							opacity: sunIntensity * sunIntensity * 0.6 * sunOpacity,
						}}
					/>
					<div
						className="absolute rounded-[50%]"
						style={{
							left: `${sunPoint.x}%`,
							top: `${sunPoint.y}%`,
							width: '17.2%',
							height: '42.1%',
							transform: 'translate(-50%, -50%)',
							backgroundImage: glowOf(colors.sunGlow),
							opacity: sunOpacity * (0.55 + 0.45 * sunIntensity),
						}}
					/>
					<div
						className="absolute rounded-full"
						style={{
							left: `${sunPoint.x}%`,
							top: `${sunPoint.y}%`,
							width: '4.4%',
							aspectRatio: '1 / 1',
							transform: 'translate(-50%, -50%)',
							backgroundColor: colors.sun,
							opacity: sunOpacity,
							filter: `brightness(${1 + 0.35 * sunIntensity})`,
						}}
					/>
					<div
						className="absolute rounded-full"
						style={{
							left: `${sunPoint.x}%`,
							top: `${sunPoint.y}%`,
							width: '1.7%',
							aspectRatio: '1 / 1',
							transform: 'translate(-50%, -50%)',
							backgroundColor: colors.sunCore,
							opacity: (0.7 + 0.3 * sunIntensity) * sunOpacity,
						}}
					/>
				</>
			)}
			{hasMoon && (
				<>
					<div
						className="absolute rounded-[50%]"
						style={{
							left: `${moonPoint.x}%`,
							top: `${moonPoint.y}%`,
							width: '13%',
							height: '31%',
							transform: 'translate(-50%, -50%)',
							backgroundImage: glowOf(colors.moonGlow),
							opacity: moonOpacity * 0.75,
						}}
					/>
					<div
						className="absolute rounded-full"
						style={{
							left: `${moonPoint.x}%`,
							top: `${moonPoint.y}%`,
							width: '3.4%',
							aspectRatio: '1 / 1',
							transform: 'translate(-50%, -50%)',
							backgroundColor: colors.moon,
							opacity: moonOpacity,
						}}
					>
						<span className="absolute left-[24%] top-[28%] h-[16%] w-[16%] rounded-full bg-black/10" />
						<span className="absolute left-[58%] top-[52%] h-[12%] w-[12%] rounded-full bg-black/10" />
						<span className="absolute left-[34%] top-[64%] h-[10%] w-[10%] rounded-full bg-black/10" />
					</div>
				</>
			)}

			{/* Horizon haze */}
			<div
				className="absolute inset-x-0"
				style={{
					top: '33.8%',
					height: '14.9%',
					backgroundImage: `linear-gradient(180deg,${palette.mist}22 0%,${palette.mist}00 100%)`,
				}}
			/>

			{/* Distant hills */}
			<svg
				viewBox="0 0 1280 78"
				preserveAspectRatio="none"
				className="absolute left-0 w-full"
				style={{ top: '30.6%', height: '17.6%' }}
			>
				<path
					d="M0 78v-34l96-10 92 16 98-20 106 18 78-10 96 16 98-18 96 14 98-16 92 18 96-14 102 10 132-16v46z"
					fill={palette.hills}
					fillOpacity={palette.hillsOpacity}
				/>
			</svg>

			{/* Far skyline */}
			<svg
				viewBox="0 0 1280 100"
				preserveAspectRatio="none"
				className="absolute left-0 w-full"
				style={{ top: '25.7%', height: '22.5%' }}
			>
				{FAR_CITY.map((building) => (
					<rect
						key={`far-${building.x}`}
						x={building.x}
						y={100 - building.height}
						width={building.width}
						height={building.height}
						fill={palette.cityFar}
					/>
				))}
			</svg>

			{/* Near skyline */}
			<svg
				viewBox="0 0 1280 60"
				preserveAspectRatio="none"
				className="absolute left-0 w-full"
				style={{ top: '34.7%', height: '13.5%' }}
			>
				{NEAR_CITY.map((building) => (
					<g key={`near-${building.x}`}>
						<rect
							x={building.x}
							y={60 - building.height}
							width={building.width}
							height={building.height}
							fill={palette.cityNear}
						/>
						{building.cap === 'spire' && (
							<path
								d={`M${building.x} ${60 - building.height}l${building.width / 2} -12l${building.width / 2} 12z`}
								fill={palette.cityNear}
							/>
						)}
					</g>
				))}
			</svg>

			{/* Rim light along the rooftops. Only every third roof catches it: a line on
			    every building turned the skyline into a grid of horizontals. */}
			<svg
				viewBox="0 0 1280 60"
				preserveAspectRatio="none"
				className="absolute left-0 w-full"
				style={{ top: '34.7%', height: '13.5%' }}
			>
				{NEAR_CITY.filter((_, index) => index % 3 === 0).map((building) => (
					<rect
						key={`rim-${building.x}`}
						x={building.x}
						y={60 - building.height - 0.6}
						width={building.width}
						height={0.8}
						fill={palette.rim}
						fillOpacity={palette.rimOpacity}
					/>
				))}
			</svg>

			{/* Lit windows */}
			<svg
				viewBox="0 0 1280 60"
				preserveAspectRatio="none"
				className="absolute left-0 w-full"
				style={{ top: '34.7%', height: '13.5%' }}
			>
				{NEAR_CITY.flatMap((building) => building.windows.map((window, index) => (
					<rect
						key={`window-${building.x}-${index}`}
						x={window.x}
						y={window.y}
						width={3}
						height={4}
						fill={palette.window}
						fillOpacity={palette.windowOpacity}
					/>
				)))}
			</svg>

			{/* The watchtower on the ridge — the one landmark the eye can hold. */}
			<div
				className="absolute rounded-[50%]"
				style={{ left: '81.1%', top: '13%', width: '9.4%', height: '27%', backgroundImage: towerGlow }}
			/>
			<svg
				viewBox="0 0 80 148"
				preserveAspectRatio="none"
				className="absolute"
				style={{ left: '84.1%', top: '15.8%', width: '6.25%', height: '33.3%' }}
			>
				<path
					d="M12 34h52v110H12zM0 134h80v10H0zM4 26h68v10H4zM6 14h8v12H6zM19 10h8v16h-8zM32 14h8v12h-8zM45 12h8v14h-8zM58 14h8v12h-8zM44 4h1v22h-1z"
					fill={palette.towerBody}
				/>
				<path
					d="M4 26h68v1H4zM6 14h8v1H6zM19 10h8v1h-8zM32 14h8v1h-8zM45 12h8v1h-8zM58 14h8v1h-8z"
					fill={palette.rim}
					fillOpacity={palette.rimOpacity}
				/>
				<path
					d="M32 58h16v22H32zM32 84h16v22H32z"
					fill={palette.window}
					fillOpacity={towerWindowGlow}
				/>
				<path d="M36 62h8v12h-8zM36 88h8v12h-8z" fill={palette.window} fillOpacity={palette.windowOpacity} />
				<path d="M45 5h10v3h-3v3h-7z" fill={palette.rim} fillOpacity={palette.rimOpacity} />
			</svg>

			{/* Ground starts exactly where the rooftops end. */}
			<div
				className="absolute inset-x-0 bottom-0"
				style={{ top: '47.75%', backgroundImage: palette.ground }}
			/>
			{/* The turf the fighters stand on: a green field that darkens towards the
			    camera, so the horizon reads as distance instead of a flat green slab. */}
			<div
				className="absolute inset-x-0 bottom-0"
				style={{ top: '52%', backgroundImage: palette.turf }}
			/>
				</>
			)}
			{/* Causeway: the lit path narrowing towards the horizon, so the ground has
			    a direction instead of reading as a flat lawn. */}
			<svg
				viewBox="0 0 1280 240"
				preserveAspectRatio="none"
				className="absolute inset-x-0 bottom-0 w-full"
				style={{ top: '52%' }}
			>
				<path
					d="M135 240L270 0H1010L1145 240Z"
					fill={palette.causeway}
					fillOpacity={palette.causewayOpacity}
				/>
				<path
					d="M135 240L270 0"
					stroke={palette.edge}
					strokeOpacity={0.22}
					strokeWidth={1.5}
					vectorEffect="non-scaling-stroke"
				/>
				<path
					d="M1145 240L1010 0"
					stroke={palette.edge}
					strokeOpacity={0.22}
					strokeWidth={1.5}
					vectorEffect="non-scaling-stroke"
				/>
			</svg>
			{/* Ridge edge and the haze hanging over it. */}
			<div
				className="absolute inset-x-0"
				style={{ top: '47.75%', height: 1, backgroundColor: palette.edge, opacity: 0.45 }}
			/>
			<div
				className="absolute inset-x-0"
				style={{
					top: '47.75%',
					height: '10%',
					backgroundImage: `linear-gradient(180deg, ${palette.mist}2E 0%, ${palette.mist}00 100%)`,
				}}
			/>

			{/* Faction light pools: red on the left, green on the right. */}
			<div
				className="absolute rounded-[50%]"
				style={{ left: 0, top: '53.2%', width: '43.75%', height: '51.8%', backgroundImage: LEFT_POOL }}
			/>
			<div
				className="absolute rounded-[50%]"
				style={{ left: '56.25%', top: '53.2%', width: '43.75%', height: '51.8%', backgroundImage: RIGHT_POOL }}
			/>

			{/* A dark bluff rises in front of the field: the arena's near edge, blurred
			    so it reads as depth rather than a wall. */}
			<svg
				viewBox="0 0 1280 90"
				preserveAspectRatio="none"
				className="absolute inset-x-0 bottom-0 w-full"
				style={{ height: '9%', filter: 'blur(2px)' }}
			>
				<path
					d="M0 90V66c78-11 148 5 232-3l88 13 94-11c108-11 198 4 292-2l104 11 98-9c89-8 173 6 277-2v27z"
					fill={palette.ridge}
				/>
			</svg>

			{/* The field dissolves into the command deck: the last strip fades to the
			    HUD's own background (`galatime.background`), so the scene has a soft
			    edge instead of a cut. */}
			<div
				className="absolute inset-x-0 bottom-0"
				style={{
					height: '12%',
					backgroundImage:
						'linear-gradient(180deg, rgba(18,18,27,0) 0%, rgba(18,18,27,0.28) 55%, rgba(18,18,27,0.72) 85%, #12121B 100%)',
				}}
			/>

			{/* Vignettes */}
			<div
				className="absolute inset-x-0 top-0"
				style={{ height: '27%', backgroundImage: 'linear-gradient(180deg,#00000038 0%,#00000000 100%)' }}
			/>
			<div
				className="absolute inset-x-0 bottom-0"
				style={{ height: '54%', backgroundImage: 'linear-gradient(0deg,#00000038 0%,#00000000 100%)' }}
			/>
		</div>
	);
};

/**
 * Memoised: the sky only reads `hour`/`timePhase`, which stay fixed through a
 * fight, so a state swap must not reconcile the whole city/star tree again.
 */
export const CombatArenaBackdrop = memo(CombatArenaBackdropBase);

export default CombatArenaBackdrop;
