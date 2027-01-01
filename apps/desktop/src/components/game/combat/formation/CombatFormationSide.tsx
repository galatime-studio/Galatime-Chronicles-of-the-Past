import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { ARENA_IMPACT_MS } from '../../../../constants/CombatAnimationConstants';
import { CombatFormationEntity } from './CombatFormationEntity';
import { findAnimation, type ArenaSequence } from '../battle/combatArenaSequence';
import type {
    CombatFormationEntity as CombatFormationEntityData,
    CombatFormationHoldLane,
    CombatFormationLaneId,
    CombatFormationLanes,
    CombatFormationSideId,
} from './CombatFormationHUD.types';
import type { CombatActionImpact, CombatSide } from '../../../../types/CombatType';

export interface CombatFormationSideProps {
    side: CombatFormationSideId;
    /** Semantic side this visual formation draws; maps hold deployment events. */
    semanticSide?: CombatSide;
    lanes: CombatFormationLanes;
    /** The first waiting hold lane of this side, drawn at its outboard edge. */
    holdLane?: CombatFormationHoldLane | null;
    /** Unit id the board marks as the one acting, if any. */
    activeUnitId?: string;
    focusedKey: string | null;
    pinnedKey: string | null;
    showDetails: boolean;
    /** The choreography of the step being played, if any. */
    sequence?: ArenaSequence | null;
    /** Whether the step's state swap has happened (state-anchored beats run from it). */
    impacted?: boolean;
    /** Turns the reactions off entirely; a defeated unit then leaves at once. */
    animationsEnabled?: boolean;
    /** Time-of-day wash applied to every sprite on this side. */
    spriteFilter?: string;
    /** Unit ids the current action can be aimed at, or `null` outside targeting. */
    targetableIds?: ReadonlySet<string> | null;
    /** What the pending action would do to each unit, keyed by unit id. */
    targetPreviews?: ReadonlyMap<string, CombatActionImpact>;
    /**
     * Whether the player is choosing a target.
     *
     * Only the units in `targetableIds` stay live: everybody else is drawn dimmed and
     * stops answering the pointer, so a unit that cannot be picked cannot be mistaken
     * for one that can.
     */
    targetingActive?: boolean;
    onFocus: (value: { key: string; entity: CombatFormationEntityData } | null) => void;
    onTogglePin: (key: string, entity: CombatFormationEntityData) => void;
    onClearHover: (key: string) => void;
}

function entityKey(side: CombatFormationSideId, lane: CombatFormationLaneId, entity: CombatFormationEntityData) {
    return `${side}:${lane}:${entity.id}`;
}

/**
 * Depth placement of one combat row, in painter's order from back to front:
 * left-rear, left-front, right-front, right-rear. `depthBase` bands the unit
 * z-indexes so a far unit can never paint over a nearer row, even while focused
 * (+40) or showing a damage preview (+20); `scale` is written to the row's
 * `--arena-row-scale` var and inherited by its units.
 */
interface ArenaRowLayer {
    className: string;
    depthBase: number;
    depthRank: number;
    scale: number;
}

const ROW_LAYERS: Record<CombatFormationSideId, Record<CombatFormationLaneId, ArenaRowLayer>> = {
    allies: {
        rear: { className: 'combat-arena-row--left-rear', depthBase: 0, depthRank: 0, scale: 0.82 },
        front: { className: 'combat-arena-row--left-front', depthBase: 100, depthRank: 1, scale: 0.92 },
    },
    adversaries: {
        front: { className: 'combat-arena-row--right-front', depthBase: 200, depthRank: 2, scale: 1 },
        rear: { className: 'combat-arena-row--right-rear', depthBase: 300, depthRank: 3, scale: 1.08 },
    },
};

type ArenaRowStyle = CSSProperties & {
    '--arena-row-scale': number;
};

/**
 * Breathing room kept between a wall and its column's edges, horizontally on both
 * sides and vertically above its crest.
 */
const WALL_EDGE_PX = 10;

/** Airiest spacing a wall may keep between two of its units, in sprite widths. */
const MAX_STEP_WIDTHS = 0.75;

/**
 * How far the front row leans in toward the centre.
 *
 * The rear row keeps the depth gap as extra outboard room, so the two rows
 * separate on both axes: the front sits nearer the gap, the back is further out.
 */
const FRONT_INBOARD_PX = 32;

/**
 * Deepest a crowded wall may nest its units past each other, keeping this share
 * of each sprite visible — or a full line-up turns into one blob.
 */
const MAX_WALL_OVERLAP = 0.7;

/**
 * Slight climb inside one depth row: every pixel a row advances sideways rises
 * this many. The 45-degree read comes from the four row baselines and their
 * scales, not from tilting each line into a wall, so the diagonal is kept tiny
 * and a row stays on its own ground band.
 */
const WALL_CLIMB = 0.08;

/**
 * Diagonal distance between two consecutive units of one wall.
 *
 * A wall divides its column by the units that share it, so the spacing follows the
 * roster instead of being fixed: three units stand far apart, eight stand closer,
 * ten nestle together — the wall filling its slope either way. The result is a
 * magnitude: it sets how far apart the slots spread, never which end is which.
 */
function wallStep(count: number, availableWidth: number, availableHeight: number, entitySize: number): number {
    if (count < 2 || entitySize <= 0) return 0;
    // A wall advancing `step` only climbs `step * WALL_CLIMB`, so the tighter of
    // the two surfaces — the ground it covers, or the height it climbs — decides.
    const groundBudget = availableWidth - entitySize;
    const verticalBudget = Math.max(0, (availableHeight - entitySize) / WALL_CLIMB);
    const budget = Math.min(groundBudget, verticalBudget);
    if (budget >= 0) return Math.min(budget / (count - 1), entitySize * MAX_STEP_WIDTHS);
    return Math.min(-budget / (count - 1), entitySize * MAX_WALL_OVERLAP);
}

/** Scale the visible hold lane is drawn at, matching `combat-hold-deploy`. */
const HOLD_LANE_SCALE = 0.65;

/** Maximum share of a side's width the hold lane may reserve from the field walls. */
const HOLD_LANE_WIDTH_RATIO = 0.36;

/** Gap between the hold lane strip and the field walls. */
const HOLD_LANE_GAP_PX = 8;

/** Visual step between two hold-lane columns, in scaled sprite widths. */
const HOLD_LANE_COLUMN_STEP = 0.82;

/** Visual step between two hold-lane rows, in scaled sprite heights. */
const HOLD_LANE_ROW_STEP = 0.68;

/** Most units one hold-lane column carries before a second column opens. */
const HOLD_LANE_MAX_ROWS = 5;

interface HoldLaneMetrics {
    height: number;
    laneWidth: number;
    entitySize: number;
    spriteSize: number;
    frontBottom: number;
}

/** Drawn footprint of a unit: its button anchor or a larger source sprite, whichever is wider. */
function unitFootprint(metrics: Pick<HoldLaneMetrics, 'entitySize' | 'spriteSize'>): number {
    return Math.max(metrics.entitySize, metrics.spriteSize);
}

/** Scaled visual size of a hold-lane unit and its offset from the button box's left edge. */
function holdLaneVisual(metrics: HoldLaneMetrics): { visual: number; inset: number } {
    const visual = unitFootprint(metrics) * HOLD_LANE_SCALE;
    const inset = (metrics.entitySize - visual) / 2;
    return { visual, inset };
}

/** Fixed strip width reserved for a side's visible hold lane. */
function holdLaneReservedWidth(metrics: HoldLaneMetrics): number {
    const { visual, inset } = holdLaneVisual(metrics);
    const extent = inset + visual * (1 + HOLD_LANE_COLUMN_STEP);
    return Math.max(visual, Math.min(extent, metrics.laneWidth * HOLD_LANE_WIDTH_RATIO));
}

/** Compact vertical stack of the waiting lane, ordered bottom to top. */
function holdLaneSlots(count: number, metrics: HoldLaneMetrics): Array<{ out: number; up: number }> {
    if (count <= 0) return [];
    const { visual, inset } = holdLaneVisual(metrics);
    const columns = count > HOLD_LANE_MAX_ROWS ? 2 : 1;
    const rows = Math.ceil(count / columns);
    const width = holdLaneReservedWidth(metrics);
    const columnStep = columns > 1 ? Math.max(0, width - inset - visual) / (columns - 1) : 0;
    const availableHeight = Math.max(0, metrics.height - metrics.frontBottom - WALL_EDGE_PX - visual);
    const verticalStep = rows > 1
        ? Math.min(visual * HOLD_LANE_ROW_STEP, availableHeight / (rows - 1))
        : 0;
    return Array.from({ length: count }, (_, index) => ({
        out: WALL_EDGE_PX + (index % columns) * columnStep,
        up: metrics.frontBottom + Math.floor(index / columns) * verticalStep,
    }));
}

/** One side of the formation: its two depth rows, the party on the left of the field. */
export function CombatFormationSide({
    side,
    semanticSide = side === 'allies' ? 'allies' : 'enemies',
    lanes,
    holdLane,
    activeUnitId,
    focusedKey,
    pinnedKey,
    showDetails,
    sequence,
    impacted = false,
    animationsEnabled = true,
    spriteFilter,
    targetableIds,
    targetPreviews,
    targetingActive = false,
    onFocus,
    onTogglePin,
    onClearHover,
}: CombatFormationSideProps) {
    // The two rows of this side are absolutely placed on their own ground bands, so
    // this order is only for a stable layout and ref wiring, not a facing.
    const rows: CombatFormationLaneId[] = ['rear', 'front'];

    const boardRef = useRef<HTMLDivElement | null>(null);
    const frontLaneRef = useRef<HTMLDivElement | null>(null);
    const rearLaneRef = useRef<HTMLDivElement | null>(null);
    const laneRefs: Record<CombatFormationLaneId, typeof frontLaneRef> = {
        front: frontLaneRef,
        rear: rearLaneRef,
    };

    /**
     * Where each unit was last drawn, in board pixels (distance from the side's bottom).
     *
     * A corpse leaves the roster once it is buried, but a death-split's brood is born
     * from the spot it left — a spot only knowable while the body is still standing, or
     * right after it is gone.
     */
    const lastSlots = useRef(new Map<string, { out: number; up: number }>());

    /**
     * Brood that has reached its birth beat.
     *
     * A death-split's units stay off the wall until the corpse has finished sinking:
     * joining at the state swap would re-space the line under the body and drag it out
     * of its own death. They are released together, on the group's first beat.
     */
    const [born, setBorn] = useState<ReadonlySet<string>>(() => new Set<string>());

    /** Each death-split unit and the absolute beat its group emerges on. */
    const birthGroups = useMemo(() => {
        const groups = new Map<string, { start: number; unitIds: string[] }>();
        for (const birth of sequence?.births ?? []) {
            const start = findAnimation(sequence, 'birth', birth.unitId)?.startMs
                ?? ARENA_IMPACT_MS + birth.delayMs;
            const group = groups.get(birth.sourceId);
            if (group) {
                group.start = Math.min(group.start, start);
                group.unitIds.push(birth.unitId);
            } else {
                groups.set(birth.sourceId, { start, unitIds: [birth.unitId] });
            }
        }
        return groups;
    }, [sequence]);

    const birthsByUnit = useMemo(
        () => new Map((sequence?.births ?? []).map((birth) => [birth.unitId, birth] as const)),
        [sequence],
    );

    /** Transform beat start times, in sequence time. */
    const transformStarts = useMemo(() => {
        const starts = new Map<string, number>();
        for (const animation of sequence?.animations ?? []) {
            if (animation.type !== 'transform') continue;
            for (const unitId of animation.unitIds) {
                if (!starts.has(unitId)) starts.set(unitId, animation.startMs);
            }
        }
        return starts;
    }, [sequence]);

    /**
     * Units whose transform beat has already played.
     *
     * Until that beat the side keeps drawing the previous form of the unit, so a
     * soul switching after its attack does not show its new sprite before the
     * attack animation has finished.
     */
    const [transformedDone, setTransformedDone] = useState<ReadonlySet<string>>(() => new Set<string>());
    const lastShownEntities = useRef(new Map<string, CombatFormationEntityData>());

    /** Lane-switch beat start times, in sequence time. */
    const laneMoveStarts = useMemo(() => {
        const starts = new Map<string, number>();
        for (const animation of sequence?.animations ?? []) {
            if (animation.type !== 'laneSwitch') continue;
            for (const unitId of animation.unitIds) {
                if (!starts.has(unitId)) starts.set(unitId, animation.startMs);
            }
        }
        return starts;
    }, [sequence]);

    /**
     * Units whose lane-switch beat has already fired.
     *
     * Until then a unit that changed line keeps being drawn in its old lane, so the
     * rows do not re-space before the death (or attack) that moved it has finished.
     */
    const [laneMoved, setLaneMoved] = useState<ReadonlySet<string>>(() => new Set<string>());
    /** The lane a unit left, for every unit whose lane switch is being held back. */
    const laneFrom = useRef(new Map<string, CombatFormationLaneId>());
    /** Last drawn lane and row order of each unit (lane holds need the previous layout). */
    const lastLanes = useRef(new Map<string, CombatFormationLaneId>());
    const lastOrders = useRef<Record<CombatFormationLaneId, string[]>>({ front: [], rear: [] });

    /**
     * Step and birth travels measured once per sequence.
     *
     * The offsets are read off the spot the unit held on its previous render; a
     * later hover/re-render must not recompute them to zero mid-animation.
     */
    const stepOffsets = useRef(new Map<string, { dx: number; dy: number }>());
    const birthOffsets = useRef(new Map<string, { dx: number; dy: number }>());

    /** Corpses still holding their slot for a brood that has not been born yet. */
    const pendingSources = new Set(
        (sequence?.births ?? [])
            .filter((birth) => !born.has(birth.unitId))
            .map((birth) => birth.sourceId),
    );

    /**
     * Measured ground of the side.
     *
     * None of these numbers is in the markup: the side's box comes from the screen
     * around it, the sprite's size from the breakpoint, and each row's ground line
     * lives in the arena classes — so they are *read* off the rendered boxes
     * (`frontBottom`/`rearBottom`) rather than duplicated here. A row dividing its
     * width by its unit count needs all of them (`wallStep`).
     */
    const [metrics, setMetrics] = useState({
        height: 0,
        laneWidth: 0,
        entitySize: 0,
        spriteSize: 0,
        frontBottom: 0,
        rearBottom: 0,
    });
    const holdUnits = holdLane?.units ?? [];
    const rosterSize = lanes.front.length + lanes.rear.length + holdUnits.length;

    /**
     * Units whose death animation has finished, i.e. that are no longer on the board.
     *
     * A defeated unit is dropped from its line only once it has sunk out of sight: the movement
     * needs somewhere to start, and re-spacing the survivors under a body that is still falling
     * would look like the line flinched.
     */
    const [buried, setBuried] = useState<ReadonlySet<string>>(() => new Set<string>());

    const bury = useCallback((id: string) => {
        setBuried((current) => {
            if (current.has(id)) return current;
            const next = new Set(current);
            next.add(id);
            return next;
        });
    }, []);

    const notifyFocus = useCallback(
        (key: string, entity: CombatFormationEntityData) => onFocus({ key, entity }),
        [onFocus],
    );
    const notifyClearHover = useCallback(
        (key: string) => onClearHover(key),
        [onClearHover],
    );
    const notifyTogglePin = useCallback(
        (key: string, entity: CombatFormationEntityData) => onTogglePin(key, entity),
        [onTogglePin],
    );

    // The mark belongs to one fight: once the unit has left the roster it means nothing, and
    // keeping it would hide a later unit that happened to reuse the id.
    useEffect(() => {
        const present = new Set([...lanes.front, ...lanes.rear].map((entity) => entity.id));
        setBuried((current) => {
            const stale = [...current].some((id) => !present.has(id));
            return stale ? new Set([...current].filter((id) => present.has(id))) : current;
        });
    }, [lanes]);

    // The spot table only serves the step being narrated: once the choreography ends
    // nothing can be born from it, so no stale position survives into the next fight.
    useEffect(() => {
        if (sequence) return;
        lastSlots.current.clear();
        stepOffsets.current.clear();
        birthOffsets.current.clear();
        lastShownEntities.current.clear();
        laneFrom.current.clear();
        lastLanes.current.clear();
        lastOrders.current = { front: [], rear: [] };
    }, [sequence]);

    // The brood joins the wall on its birth beat, not at the state swap. The beat is
    // already on the sequence clock, so its timer starts the same moment.
    useEffect(() => {
        setBorn((current) => (current.size === 0 ? current : new Set<string>()));
        if (birthGroups.size === 0) return undefined;

        const timers = [...birthGroups.values()].map((group) => setTimeout(() => {
            setBorn((current) => {
                const missing = group.unitIds.filter((id) => !current.has(id));
                if (missing.length === 0) return current;
                const next = new Set(current);
                for (const id of missing) next.add(id);
                return next;
            });
        }, group.start));

        return () => {
            for (const timer of timers) clearTimeout(timer);
        };
    }, [birthGroups]);

    // A transforming unit keeps its previous form until its own scheduled beat.
    useEffect(() => {
        setTransformedDone((current) => (current.size === 0 ? current : new Set<string>()));
        if (transformStarts.size === 0) return undefined;

        const timers = [...transformStarts.entries()].map(([unitId, startMs]) => setTimeout(() => {
            setTransformedDone((current) => {
                if (current.has(unitId)) return current;
                const next = new Set(current);
                next.add(unitId);
                return next;
            });
        }, startMs));

        return () => {
            for (const timer of timers) clearTimeout(timer);
        };
    }, [transformStarts]);

    // A lane-changing unit keeps standing in its old row until its step beat is due;
    // only then do both rows re-space (after the attack/death beats before it).
    useEffect(() => {
        setLaneMoved((current) => (current.size === 0 ? current : new Set<string>()));
        if (laneMoveStarts.size === 0) return undefined;

        const timers = [...laneMoveStarts.entries()].map(([unitId, startMs]) => setTimeout(() => {
            setLaneMoved((current) => {
                if (current.has(unitId)) return current;
                const next = new Set(current);
                next.add(unitId);
                return next;
            });
        }, startMs));

        return () => {
            for (const timer of timers) clearTimeout(timer);
        };
    }, [laneMoveStarts]);

    useLayoutEffect(() => {
        const board = boardRef.current;
        if (!board) return undefined;

        const measure = () => {
            const boardRect = board.getBoundingClientRect();
            const frontLane = frontLaneRef.current?.getBoundingClientRect();
            const rearLane = rearLaneRef.current?.getBoundingClientRect();
            // Rect bottoms, not boxes: the rows are bottom-anchored absolute boxes of zero
            // height, so their *ground line* is the bottom edge. Each side has its own
            // pair of depth baselines (left rear is highest, right rear is lowest).
            const frontBottom = frontLane ? Math.round(boardRect.bottom - frontLane.bottom) : 0;
            const rearBottom = rearLane ? Math.round(boardRect.bottom - rearLane.bottom) : 0;
            // `offsetWidth`, not a rect: an animation running on that button (a lunge, an
            // entrance, the rear wall's scale) would otherwise be measured mid-transform.
            const entitySize = board.querySelector('button')?.offsetWidth ?? 0;
            // The *drawn* sprite rides the button's bottom, so the wall's build-up and
            // centring are measured on the sprites themselves, not the button box. The sprite
            // is tagged rather than matched as `button img`: a raster sprite is a canvas, and
            // the damage number's element orb is an `<img>` inside the same button — measuring
            // that would re-centre the whole wall the moment a blow lands. A larger source
            // canvas (64x64 entities) grows this box, so the side watches the widest one.
            let spriteSize = 0;
            for (const sprite of board.querySelectorAll<HTMLElement>('[data-unit-sprite]')) {
                spriteSize = Math.max(spriteSize, sprite.offsetWidth, sprite.offsetHeight);
            }
            const laneWidth = frontLaneRef.current?.clientWidth ?? board.clientWidth;

            setMetrics((current) => (
                current.height === boardRect.height
                && current.laneWidth === laneWidth
                && current.entitySize === entitySize
                && current.spriteSize === spriteSize
                && current.frontBottom === frontBottom
                && current.rearBottom === rearBottom
                    ? current
                    : {
                        height: boardRect.height,
                        laneWidth,
                        entitySize,
                        spriteSize,
                        frontBottom,
                        rearBottom,
                    }
            ));
        };

        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(board);
        // A sprite can change size after layout: a larger bitmap settles its natural size once
        // decoded, or a unit remounts after a lane change. Watch each tagged sprite and re-hook
        // newly mounted ones so the wall metrics follow without waiting for a roster change.
        const observedSprites = new Set<Element>();
        const observeSprites = () => {
            for (const sprite of board.querySelectorAll('[data-unit-sprite]')) {
                if (observedSprites.has(sprite)) continue;
                observedSprites.add(sprite);
                observer.observe(sprite);
            }
        };
        observeSprites();
        const mutations = new MutationObserver(() => {
            observeSprites();
            measure();
        });
        mutations.observe(board, { childList: true, subtree: true });
        // Crossing a breakpoint resizes the sprites without resizing the side.
        window.addEventListener('resize', measure);
        return () => {
            observer.disconnect();
            mutations.disconnect();
            window.removeEventListener('resize', measure);
        };
    }, [rosterSize]);

    /** Screen-reader label of the side: the field names sides by position, `left`/`right`. */
    const sideLabel = side === 'allies' ? 'left' : 'right';

    // Birth travel is read off the spot each unit held on the *previous* render: the
    // table below is rewritten for the current one (the brood re-spaces the line), so
    // a snapshot keeps the corpse's true last spot instead of its re-spaced position.
    const previousSlots = new Map(lastSlots.current);
    const previousLanes = new Map(lastLanes.current);
    const previousOrders: Record<CombatFormationLaneId, string[]> = {
        front: [...lastOrders.current.front],
        rear: [...lastOrders.current.rear],
    };
    const rawById = new Map<string, CombatFormationEntityData>();
    const stateLaneById = new Map<string, CombatFormationLaneId>();
    for (const lane of rows) {
        for (const entity of lanes[lane] ?? []) {
            rawById.set(entity.id, entity);
            stateLaneById.set(entity.id, lane);
        }
    }
    // Register a lane change the first time it shows up after the state swap; the
    // unit stays in its old row until its laneSwitch beat fires.
    for (const [unitId, stateLane] of stateLaneById) {
        if (laneMoved.has(unitId) || laneFrom.current.has(unitId)) continue;
        const previousLane = previousLanes.get(unitId);
        if (previousLane !== undefined && previousLane !== stateLane) {
            laneFrom.current.set(unitId, previousLane);
        }
    }
    const pendingLaneMoves = new Set<string>();
    for (const unitId of laneFrom.current.keys()) {
        if (!laneMoved.has(unitId)) pendingLaneMoves.add(unitId);
    }
    const nextLanes = new Map<string, CombatFormationLaneId>();
    const nextOrders: Record<CombatFormationLaneId, string[]> = { front: [], rear: [] };

    // The hold lane waits on the side's nearer depth baseline; its slots are measured
    // from that ground line just like the field rows.
    const holdMetrics = { ...metrics, frontBottom: metrics.rearBottom };
    const holdReserved = holdUnits.length > 0
        ? holdLaneReservedWidth(holdMetrics) + HOLD_LANE_GAP_PX
        : 0;
    const holdSlots = holdLaneSlots(holdUnits.length, holdMetrics);
    const holdPlaced = holdUnits.map((entity, index) => ({
        entity,
        out: holdSlots[index]?.out ?? WALL_EDGE_PX,
        up: holdSlots[index]?.up ?? holdMetrics.frontBottom,
    }));
    const holdDeployedGroup = sequence?.holdDeployed.find((group) => group.side === semanticSide);
    const holdDeployedIds = holdDeployedGroup?.unitIds ?? [];
    const holdDeployedSlots = holdLaneSlots(holdDeployedIds.length, holdMetrics);
    const holdLayer = ROW_LAYERS[side].rear;
    const rowGap = Math.abs(metrics.rearBottom - metrics.frontBottom);

    return (
        <div ref={boardRef} role="group" aria-label={`${sideLabel} formation`} className="relative h-full min-w-0">
            {rows.map((lane) => {
                // A corpse holds its place while it sinks and loses it afterwards, so the
                // survivors take over the slope instead of a slot being held by somebody
                // who is no longer there. Only a *defeated* unit can be filtered out: were
                // the mark ever to outlive its fight, the same id coming back alive must
                // still be drawn.
                const rawRoster = (lanes[lane] ?? []).filter((entity) => {
                    // A held lane-change still belongs to its old row until its beat.
                    if (pendingLaneMoves.has(entity.id) && laneFrom.current.get(entity.id) !== lane) return false;
                    // The brood waits off the wall until its beat: joining at the state
                    // swap would re-space the line under the corpse that is still sinking.
                    if (birthsByUnit.has(entity.id) && !born.has(entity.id)) return false;
                    // The body keeps its slot until its brood is born, so the line changes
                    // once — the corpse leaves and the brood enters in the same render.
                    if (entity.status === 'defeated' && buried.has(entity.id) && !pendingSources.has(entity.id)) {
                        return false;
                    }
                    return true;
                });
                const entries = rawRoster.map((rawEntity) => {
                    const pendingTransform = transformStarts.has(rawEntity.id) && !transformedDone.has(rawEntity.id);
                    const entity = pendingTransform
                        ? lastShownEntities.current.get(rawEntity.id) ?? rawEntity
                        : rawEntity;
                    return { entity, pendingLaneMove: false };
                });
                // Put lane-change units still held here back in their old row at the spot
                // they held in the previous layout, so nothing shifts before their beat.
                const heldHere = [...pendingLaneMoves].filter((id) => laneFrom.current.get(id) === lane);
                if (heldHere.length > 0) {
                    const prevOrder = previousOrders[lane];
                    for (const id of heldHere) {
                        if (entries.some((entry) => entry.entity.id === id)) continue;
                        const rawEntity = rawById.get(id);
                        const entity = lastShownEntities.current.get(id) ?? rawEntity;
                        if (!rawEntity || !entity) continue;
                        const previousIndex = prevOrder.indexOf(id);
                        let insertAt = entries.length;
                        if (previousIndex >= 0) {
                            const nextIndex = entries.findIndex((entry) => {
                                const index = prevOrder.indexOf(entry.entity.id);
                                return index >= 0 && index > previousIndex;
                            });
                            insertAt = nextIndex >= 0 ? nextIndex : entries.length;
                        }
                        entries.splice(insertAt, 0, { entity, pendingLaneMove: true });
                    }
                }
                const roster = entries.map((entry) => entry.entity);
                const isRearWall = lane === 'rear';
                const layer = ROW_LAYERS[side][lane];
                const laneBottom = isRearWall ? metrics.rearBottom : metrics.frontBottom;
                const step = wallStep(
                    roster.length,
                    metrics.laneWidth - WALL_EDGE_PX * 2,
                    metrics.height - laneBottom - WALL_EDGE_PX,
                    unitFootprint(metrics),
                );
                const groundSpan = (roster.length - 1) * step;
                // The rear row uses half the slight in-row climb: its extra depth already
                // comes from the higher/lower baseline and its smaller/larger scale.
                const climb = isRearWall ? WALL_CLIMB * 0.5 : WALL_CLIMB;
                // The *drawn* wall — sprite bottom to sprite crest — is what the player
                // reads, so it is that surface, not the button boxes, that gets centred
                // horizontally. Vertically the walls stand on the ground line of their
                // row: the board keeps its height for the sky and the horizon above the
                // fighters, and only the diagonal climb lifts the deeper slots.
                const graphicSize = metrics.spriteSize > 0 ? metrics.spriteSize : Math.round(metrics.entitySize * 0.6);
                const feetBase = 0;
                const usableWidth = metrics.laneWidth - WALL_EDGE_PX * 2 - holdReserved;
                const lowOut = Math.max(0, (usableWidth - groundSpan - graphicSize) / 2);
                /** Front leans in; rear keeps the depth gap as extra outboard room. */
                const rowShift = isRearWall ? -rowGap : FRONT_INBOARD_PX;
                const outboardStart = WALL_EDGE_PX + holdReserved;
                // The wall runs out from its low end: the last slot stands on
                // the wall's own ground, every earlier slot a step higher
                // and — along the flattened diagonal — the same distance
                // further inboard. Slot 0 rides the crest, the one nearest
                // the central gap's top.
                const placed = entries.map((entry, index) => ({
                    entity: entry.entity,
                    pendingLaneMove: entry.pendingLaneMove,
                    up: Math.max(0, feetBase - laneBottom)
                        + (roster.length - 1 - index) * step * climb,
                    out: Math.max(
                        outboardStart,
                        outboardStart + lowOut + rowShift,
                    ) + (roster.length - 1 - index) * step,
                }));
                // Remember every drawn spot, corpses included: the born units read the
                // body's last place from here once it has left the roster.
                for (const unit of placed) {
                    lastSlots.current.set(`${side}:${unit.entity.id}`, {
                        out: unit.out,
                        up: unit.up + laneBottom,
                    });
                    lastShownEntities.current.set(unit.entity.id, unit.entity);
                    nextLanes.set(unit.entity.id, lane);
                    nextOrders[lane].push(unit.entity.id);
                }
                lastLanes.current = new Map([...lastLanes.current, ...nextLanes]);
                lastOrders.current = { ...lastOrders.current, [lane]: nextOrders[lane] };

                const rowStyle: ArenaRowStyle = { '--arena-row-scale': layer.scale };

                return (
                    <div
                        key={lane}
                        ref={laneRefs[lane]}
                        role="group"
                        aria-label={`${sideLabel} ${lane} line`}
                        className={`combat-arena-row ${layer.className}`}
                        style={rowStyle}
                    >
                        {placed.map(({ entity, pendingLaneMove, up, out }, index) => {
                            const key = entityKey(side, lane, entity);
                            // A birth emerges from the corpse's last spot: the side knows
                            // both slots on its own ground plane, so it hands the entity
                            // the travel it must play. The group's first beat is the mount;
                            // later siblings stagger only the keyframe.
                            const birthBeat = birthsByUnit.get(entity.id);
                            const groupStart = birthBeat
                                ? birthGroups.get(birthBeat.sourceId)?.start ?? 0
                                : 0;
                            const birthAnim = birthBeat
                                ? findAnimation(sequence, 'birth', entity.id)
                                : undefined;
                            let birth = birthBeat ? birthOffsets.current.get(entity.id) : undefined;
                            if (birthBeat && !birth) {
                                const source = previousSlots.get(`${side}:${birthBeat.sourceId}`);
                                birth = {
                                    dx: source ? Math.round(side === 'allies' ? source.out - out : out - source.out) : 0,
                                    dy: source ? Math.round(up + laneBottom - source.up) : 0,
                                };
                                birthOffsets.current.set(entity.id, birth);
                            }
                            const birthTravel = birth && birthBeat
                                ? {
                                    ...birth,
                                    delayMs: birthAnim ? Math.max(0, birthAnim.startMs - groupStart) : 0,
                                }
                                : undefined;
                            // A line step starts from the spot the unit held on the last
                            // rendered frame, so the move reads as a slide instead of a jump.
                            // While the lane switch is still held in the old row, no step
                            // animation is applied; when its beat fires the node mounts in
                            // the new row and the step starts immediately (`stepDelayMs = 0`).
                            const laneChangedHere = laneFrom.current.has(entity.id);
                            const stepAnim = impacted && !pendingLaneMove
                                ? findAnimation(sequence, 'laneSwitch', entity.id)
                                : undefined;
                            const laneMountAtMs = impacted && stepAnim && laneChangedHere && laneMoved.has(entity.id)
                                ? laneMoveStarts.get(entity.id)
                                : undefined;
                            const stepFromOriginScale = ROW_LAYERS[side][lane === 'front' ? 'rear' : 'front'].scale;
                            const stepScale = stepFromOriginScale / layer.scale;
                            let stepFrom: { dx: number; dy: number } | undefined;
                            if (stepAnim) {
                                const cached = stepOffsets.current.get(entity.id);
                                if (cached) {
                                    stepFrom = cached;
                                } else {
                                    const previous = previousSlots.get(`${side}:${entity.id}`);
                                    if (previous) {
                                        stepFrom = {
                                            dx: Math.round(side === 'allies' ? previous.out - out : out - previous.out),
                                            dy: Math.round(up + laneBottom - previous.up),
                                        };
                                    } else {
                                        const inboard = FRONT_INBOARD_PX + rowGap;
                                        // Destination baseline minus origin baseline: the positive or
                                        // negative travel differs per side now that the nearest rows
                                        // are right-rear and left-rear.
                                        const stepDy = lane === 'front'
                                            ? metrics.frontBottom - metrics.rearBottom
                                            : metrics.rearBottom - metrics.frontBottom;
                                        stepFrom = lane === 'front'
                                            ? { dx: side === 'allies' ? -inboard : inboard, dy: stepDy }
                                            : { dx: side === 'allies' ? inboard : -inboard, dy: stepDy };
                                    }
                                    stepOffsets.current.set(entity.id, stepFrom);
                                }
                            }
                            const stepDelayMs = laneMountAtMs !== undefined ? 0 : undefined;
                            // A target choice only keeps its own candidates live: everyone else
                            // is inert and dimmed, with neither health nor a preview on them.
                            const isTargetable = targetableIds?.has(entity.id) === true;
                            const inert = targetingActive && !isTargetable;
                            const holdDeployIndex = holdDeployedIds.indexOf(entity.id);
                            const holdSource = holdDeployIndex >= 0
                                ? holdDeployedSlots[holdDeployIndex]
                                : undefined;
                            const holdDeploy = holdSource
                                ? {
                                    dx: side === 'allies'
                                        ? holdSource.out - out
                                        : out - holdSource.out,
                                    dy: up + laneBottom - holdSource.up,
                                }
                                : undefined;

                            return (
                                <CombatFormationEntity
                                    key={key}
                                    entityKey={key}
                                    entity={entity}
                                    side={side}
                                    lane={lane}
                                    depthBase={layer.depthBase}
                                    depthRank={layer.depthRank}
                                    spriteMirrored={entity.spriteMirrored}
                                    spriteFilter={spriteFilter}
                                    stackIndex={index}
                                    wallOut={out}
                                    wallUp={up}
                                    stepFrom={stepFrom}
                                    stepFromScale={stepScale}
                                    laneStepPending={pendingLaneMove}
                                    stepDelayMs={stepDelayMs}
                                    mountAtMs={laneMountAtMs}
                                    birth={birthTravel}
                                    holdDeploy={holdDeploy}
                                    // A corpse cannot be inspected: it is on its way off the board.
                                    isFocused={focusedKey === key && entity.status !== 'defeated'}
                                    hasFocus={focusedKey !== null}
                                    isPinned={pinnedKey === key}
                                    isActive={entity.id === activeUnitId}
                                    isTargetable={isTargetable}
                                    isTargeting={targetingActive}
                                    inert={inert}
                                    preview={isTargetable ? targetPreviews?.get(entity.id) : undefined}
                                    revealHealth={targetingActive && isTargetable}
                                    sequence={sequence}
                                    impacted={impacted}
                                    animationsEnabled={animationsEnabled}
                                    showDetails={showDetails}
                                    onFocus={notifyFocus}
                                    onClearHover={notifyClearHover}
                                    onClick={notifyTogglePin}
                                    onGone={bury}
                                />
                            );
                        })}
                    </div>
                );
            })}
            {holdPlaced.length > 0 && (
                <div
                    key="hold"
                    role="group"
                    aria-label={`${sideLabel} hold lane`}
                    className="combat-arena-row opacity-80"
                    style={{ bottom: 0 }}
                >
                    {holdPlaced.map(({ entity, out, up }, index) => {
                        const key = `${side}:hold:${entity.id}`;
                        const advanceAnim = sequence?.holdAdvanced.includes(entity.id)
                            ? findAnimation(sequence, 'holdAdvance', entity.id)
                            : undefined;
                        const holdAdvance = advanceAnim
                            ? {
                                dx: side === 'allies'
                                    ? -Math.round(unitFootprint(metrics) * 0.9 + 24)
                                    : Math.round(unitFootprint(metrics) * 0.9 + 24),
                                delayMs: Math.max(0, advanceAnim.startMs - (sequence?.impactAtMs ?? ARENA_IMPACT_MS)),
                            }
                            : undefined;

                        return (
                            <CombatFormationEntity
                                key={key}
                                entityKey={key}
                                entity={entity}
                                side={side}
                                lane="front"
                                depthBase={holdLayer.depthBase}
                                depthRank={holdLayer.depthRank}
                                laneLabel="hold lane"
                                spriteMirrored={entity.spriteMirrored}
                                spriteFilter={spriteFilter}
                                spriteScale={HOLD_LANE_SCALE}
                                stackIndex={index}
                                wallOut={out}
                                wallUp={up}
                                holdAdvance={holdAdvance}
                                isFocused={focusedKey === key && entity.status !== 'defeated'}
                                hasFocus={focusedKey !== null}
                                isPinned={pinnedKey === key}
                                revealHealth={false}
                                sequence={null}
                                impacted={impacted}
                                animationsEnabled={animationsEnabled}
                                showDetails={showDetails}
                                onFocus={notifyFocus}
                                onClearHover={notifyClearHover}
                                onClick={notifyTogglePin}
                            />
                        );
                    })}
                </div>
            )}
        </div>
    );
}
