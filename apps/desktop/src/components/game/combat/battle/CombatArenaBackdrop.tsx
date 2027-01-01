import { memo, useEffect, useState, type FC } from 'react';
import type { CombatTimePhase, EffectiveCombatTimePhase } from '../../../../types/CombatType';
import { timePhaseForHour } from '../../../../services/state/worldClock';
import { TIME_PHASE_SPRITE_FILTERS } from '../../../../constants/CombatAnimationConstants';

interface CombatArenaBackdropProps {
	hour?: number;
	timePhase?: EffectiveCombatTimePhase;
	/** Optional full-bleed arena art; falls back to the plains scene on error. */
	backdropImage?: string | null;
	className?: string;
}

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
 * Sky palettes for the four time bands. The plains art supplies the far skyline and
 * the ground itself, so the painted scene only owns the sky above the horizon.
 */
const PALETTE = {
	dawn: {
		sky: 'linear-gradient(180deg,#141B3E 0%,#3A3566 33.333%,#7E5478 66.667%,#E9A489 100%)',
		mist: '#E9A489',
	},
	day: {
		sky: 'linear-gradient(180deg,#264F86 0%,#4F84B6 33.333%,#84AECB 66.667%,#B9D2DD 100%)',
		mist: '#DCEAEF',
	},
	dusk: {
		sky: 'linear-gradient(180deg,#1B1734 0%,#43305E 33.333%,#8E5070 66.667%,#E0864F 100%)',
		mist: '#E0864F',
	},
	night: {
		sky: 'linear-gradient(180deg,#04061A 0%,#0B1130 33.333%,#182142 66.667%,#2A3A66 100%)',
		mist: '#8FA3AD',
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
 * the right, staying inside the sky panel above the plains horizon.
 * Dawn/dusk show both bodies: the sun is rising/setting while the moon
 * sets/rises on the opposite side.
 */
const SUNRISE_HOUR = 5;
const SUNSET_HOUR = 19;
const MOONRISE_HOUR = 17;
const MOONSET_HOUR = 31;
const CELESTIAL_X_MIN = 7;
const CELESTIAL_X_MAX = 79;
const CELESTIAL_ARC_BASE = 58;
const CELESTIAL_ARC_TOP = 20;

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

/**
 * The plains scene is pixel art authored at 320x23 (far skyline) and 320x110
 * (ground: grass rows 0-92, sand shore rows 93-109). It is shown at a fixed 3x
 * nearest-neighbour scale: one source pixel is always a 3x3 CSS block, never
 * resampled to fit the board. The horizon is fixed at 38% down the board; the
 * ground strip is pinned to it and overflows the bottom on short boards, while
 * sand-coloured fill continues below it on tall boards. The strips repeat
 * horizontally, so a wider board simply shows more tiles and a narrower one
 * crops the outer tiles; nothing stretches or shrinks. The combat rows read the
 * same horizon token and sit on the grass band above the sand.
 */
const PLAINS_SCALE = 3;
const PLAINS_TILE_WIDTH = 320 * PLAINS_SCALE;
const PLAINS_FAR_HEIGHT = 23 * PLAINS_SCALE;
const PLAINS_GROUND_HEIGHT = 110 * PLAINS_SCALE;
/** Top edge of the ground (base of the far skyline), shared with the combat rows. */
const PLAINS_HORIZON_TOP = 'var(--arena-horizon, 38%)';
/** Bottom row colour of `ground.png`, used for the sand below tall boards. */
const PLAINS_SAND_COLOR = '#F5D4A7';
const PLAINS_FAR_URL = '/images/arena/plains/far.png';
const PLAINS_GROUND_URL = '/images/arena/plains/ground.png';

/** Lighter time-of-day wash for the field art so the ground stays readable. */
const PLAINS_GROUND_FILTERS: Record<CombatTimePhase, string | undefined> = {
	dawn: 'brightness(0.95) sepia(0.12) saturate(1.05) hue-rotate(-6deg)',
	day: undefined,
	dusk: 'brightness(0.9) sepia(0.2) saturate(1.1) hue-rotate(-10deg)',
	night: 'brightness(0.82) saturate(0.85) hue-rotate(10deg)',
};

const CombatArenaBackdropBase: FC<CombatArenaBackdropProps> = ({ hour, timePhase, backdropImage, className = '' }) => {
	// A failed image reverts to the plains scene; a new image retries the load.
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
	const sceneFilter = TIME_PHASE_SPRITE_FILTERS[basePhase];
	const plainsFilter = sceneFilter === 'none' ? undefined : sceneFilter;
	const groundFilter = PLAINS_GROUND_FILTERS[basePhase];
	const farTileStyle = {
		backgroundRepeat: 'repeat-x',
		backgroundPosition: 'center bottom',
		imageRendering: 'pixelated',
		filter: plainsFilter,
	} as const;
	const groundTileStyle = {
		backgroundRepeat: 'repeat-x',
		backgroundPosition: 'center top',
		imageRendering: 'pixelated',
		filter: groundFilter,
	} as const;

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
					    light pools, fade and vignettes below still layer over it so
					    fighters stay grounded. */}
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
					{/* Sky panel: extends down to the ground edge, behind the far strip's
					    transparent top, so no dark band opens behind the skyline. The sun,
					    moon and stars stay in the sky as the board grows or shrinks. */}
					<div
						className="absolute inset-x-0 top-0"
						style={{ height: PLAINS_HORIZON_TOP, backgroundImage: palette.sky }}
					>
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
										aspectRatio: '24 / 21',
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
										aspectRatio: '1 / 1',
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
										aspectRatio: '1 / 1',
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

						{/* Horizon haze: strongest at the ground edge and gone overhead, so it
						    never ends in a visible line across the sky. */}
						<div
							className="absolute inset-x-0 bottom-0"
							style={{
								height: '31%',
								backgroundImage: `linear-gradient(0deg,${palette.mist}22 0%,${palette.mist}00 100%)`,
							}}
						/>
					</div>

					{/* Far skyline: distant buildings seated on the ground's top edge, at the
					    same 3x pixel scale as the field so their repeat periods line up. */}
					<div
						className="absolute inset-x-0"
						style={{
							...farTileStyle,
							top: `calc(${PLAINS_HORIZON_TOP} - ${PLAINS_FAR_HEIGHT}px)`,
							height: PLAINS_FAR_HEIGHT,
							backgroundImage: `url("${PLAINS_FAR_URL}")`,
							backgroundSize: `${PLAINS_TILE_WIDTH}px ${PLAINS_FAR_HEIGHT}px`,
						}}
					/>

					{/* Sand extension below the ground strip: the bottom row colour of the
					    ground fills the rest of a tall board without scaling the art. */}
					<div
						className="absolute inset-x-0"
						style={{
							top: PLAINS_HORIZON_TOP,
							bottom: 0,
							backgroundColor: PLAINS_SAND_COLOR,
						}}
					/>

					{/* Ground: grass field over the sand shore, top edge pinned to the
					    horizon. It overflows the board bottom on short boards instead of
					    shrinking; the sand shore is simply cropped off there. */}
					<div
						className="absolute inset-x-0"
						style={{
							...groundTileStyle,
							top: PLAINS_HORIZON_TOP,
							height: PLAINS_GROUND_HEIGHT,
							backgroundColor: '#3c7d47',
							backgroundImage: `url("${PLAINS_GROUND_URL}")`,
							backgroundSize: `${PLAINS_TILE_WIDTH}px ${PLAINS_GROUND_HEIGHT}px`,
						}}
					/>

					{/* Atmospheric perspective: haze settles over the skyline's base and the
					    top of the grass, softening the seam where the tiles meet. */}
					<div
						className="absolute inset-x-0"
						style={{
							top: `calc(${PLAINS_HORIZON_TOP} - ${PLAINS_FAR_HEIGHT}px)`,
							height: PLAINS_FAR_HEIGHT,
							backgroundImage: `linear-gradient(180deg,${palette.mist}00 0%,${palette.mist}18 55%,${palette.mist}44 100%)`,
						}}
					/>
					<div
						className="absolute inset-x-0"
						style={{
							top: PLAINS_HORIZON_TOP,
							height: '18%',
							backgroundImage: `linear-gradient(180deg,${palette.mist}42 0%,${palette.mist}16 45%,${palette.mist}00 100%)`,
						}}
					/>

					{/* Ground depth: the field darkens toward the viewer. */}
					<div
						className="absolute inset-x-0 bottom-0"
						style={{
							top: PLAINS_HORIZON_TOP,
							backgroundImage: 'linear-gradient(180deg,rgba(0,0,20,0) 0%,rgba(0,0,20,0.1) 55%,rgba(0,0,20,0.25) 100%)',
						}}
					/>

					{/* Central path and soft outer lane dividers: CSS perspective cues drawn
					    over the grass, never warping the pixel art underneath. */}
					<div
						className="absolute inset-0"
						style={{
							background: 'rgba(255,255,255,0.05)',
							clipPath: 'polygon(44% 38%, 56% 38%, 88% 100%, 12% 100%)',
							filter: 'drop-shadow(1px 0 0 rgba(0,0,0,0.16)) drop-shadow(-1px 0 0 rgba(0,0,0,0.16))',
						}}
					/>
					<div
						className="absolute inset-0"
						style={{
							background: 'rgba(255,255,255,0.03)',
							clipPath: 'polygon(35% 38%, 35.6% 38%, 4% 100%, 0% 100%)',
							filter: 'blur(1.5px)',
						}}
					/>
					<div
						className="absolute inset-0"
						style={{
							background: 'rgba(255,255,255,0.03)',
							clipPath: 'polygon(64.4% 38%, 65% 38%, 100% 100%, 96% 100%)',
							filter: 'blur(1.5px)',
						}}
					/>
				</>
			)}

			{/* Faction light pools: red on the left, green on the right. */}
			<div
				className="absolute rounded-[50%]"
				style={{ left: 0, top: '44%', width: '43.75%', height: '56%', backgroundImage: LEFT_POOL }}
			/>
			<div
				className="absolute rounded-[50%]"
				style={{ left: '56.25%', top: '44%', width: '43.75%', height: '56%', backgroundImage: RIGHT_POOL }}
			/>

			{/* The field dissolves into the command deck: the last strip fades to the
			    HUD's own background (`galatime.background`), capped so it stays
			    below the nearest row's feet even on a short board. */}
			<div
				className="absolute inset-x-0 bottom-0"
				style={{
					height: 'min(8%, calc((var(--arena-grass-end, 0px) + var(--arena-floor-inset, 3rem)) * 0.6))',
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
 * fight, so a state swap must not reconcile the backdrop tree again.
 */
export const CombatArenaBackdrop = memo(CombatArenaBackdropBase);

export default CombatArenaBackdrop;
