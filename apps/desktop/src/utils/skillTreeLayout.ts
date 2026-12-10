/**
 * Layout for the skill-tree playground.
 *
 * The learned-from relation is a DAG (a skill can require several others, including ones from a
 * different element), so dagre does the layering, the crossing minimisation and the coordinate
 * assignment. A skill therefore sits next to the branch it belongs to instead of in a fixed row
 * slot, which is what keeps the connector lines from criss-crossing the map.
 *
 * Edges are fed to dagre **reversed** and ranked with `longest-path`, then the map is flipped
 * vertically. In the forward direction dagre's longest-path ranker is sink-based, which would put
 * equal roots on different rows whenever their branches have different depths (Water above Freeze,
 * for example). Reversing turns the roots into sinks, so every root lands on rank 0 and a skill
 * always sits one row below its deepest prerequisite. Flipping restores prerequisites on top.
 *
 * Dagre's ordering is insertion-sensitive, and the catalogue hands us attacks alphabetically rather
 * than in authored order. A handful of base candidates are laid out first (natural order, long-edge
 * weighting, child-descending edges, and reversed node order with span-first or child-descending
 * edges). The winner is then refined for a couple of passes: the coordinates it produced are used
 * to derive new node orders (x order within each rank) and edge orders (parent/child extents), and
 * every derived order is laid out and compared. This is still deterministic and bounded, but it
 * lets the map settle into the order the previous pass implied instead of the alphabetical one.
 * A final sweep rotates the connector list through a fixed number of evenly spaced offsets; dagre
 * breaks ties by insertion order, so the rotation sometimes finds a clearly cleaner lane without
 * changing the skills or the levels.
 */

import { Graph, layout } from '@dagrejs/dagre';
import type { PublicAttack } from '../types/AttackDataType';
import type { ElementData } from '../types/ElementDataType';

/** Sentinel for "no element selected"; `inanus` opens no skill tree. */
export const INANUS_ID = 'inanus';

/** Box dagre reserves for a skill. The sprite is drawn inside it. */
export const SKILL_NODE_SIZE = 72;
/** Sprite box inside a node. */
export const SKILL_ICON_SIZE = 64;
/** Gap between two nodes of the same rank — 232px centre-to-centre, up from the old 220. */
export const HORIZONTAL_NODE_SPACING = 160;
/** Gap between two ranks — 242px centre-to-centre, up from the old 220. */
export const VERTICAL_RANK_SPACING = 170;
/** Gap kept between edges that run through the same rank. */
export const EDGE_SPACING = 50;
/** Empty space around the whole map. */
export const MAP_PADDING = 88;
/** Refinement passes after the base candidates; each pass lays out the derived orders once. */
const DERIVED_PASSES = 2;
/** Number of evenly spaced edge rotations tried after the base/refined layouts. */
const ROTATED_CANDIDATES = 50;

export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 1.5;
/** Fitting a deep tree can shrink the sprites past legibility, so fitting stops here. */
export const FIT_ZOOM_FLOOR = 0.25;
/** Share of the viewport a fitted tree fills. */
export const FIT_ZOOM_RATIO = 0.95;
/** Wheel-to-zoom response: `exp(-deltaY * this)`. */
export const ZOOM_WHEEL_SENSITIVITY = 0.0015;
/** Multiplier of the `+` / `-` buttons. */
export const ZOOM_BUTTON_STEP = 1.25;

export interface SkillTreeLayoutNode {
    skill: PublicAttack;
    /** Centre of the node, in map units. */
    x: number;
    y: number;
}

export interface SkillTreeLayoutEdge {
    parentId: string;
    childId: string;
}

export interface SkillTreeLayout {
    nodes: SkillTreeLayoutNode[];
    edges: SkillTreeLayoutEdge[];
    /** Size of the laid-out map, including `MAP_PADDING` on each side. */
    width: number;
    height: number;
}

export function getRequiredAttackIds(attack: PublicAttack): string[] {
    const ids = attack.learning_requirements?.required_attack_ids;
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
}

/**
 * Includes only skills whose entire prerequisite path can be learned from the
 * skill trees opened by the selected elements.
 */
export function getLearnableAttacks(
    attacks: PublicAttack[],
    selectedElements: readonly ElementData[],
): PublicAttack[] {
    const allowedElements = new Set(selectedElements.flatMap((element) => element.skillTrees));
    if (allowedElements.size === 0) return [];

    const attacksById = new Map(attacks.map((attack) => [attack.id, attack]));
    const availability = new Map<string, boolean>();

    function canLearn(attackId: string, activePath = new Set<string>()): boolean {
        const cached = availability.get(attackId);
        if (cached !== undefined) return cached;

        const attack = attacksById.get(attackId);
        if (!attack || !allowedElements.has(attack.element_id) || activePath.has(attackId)) {
            availability.set(attackId, false);
            return false;
        }

        activePath.add(attackId);
        const result = getRequiredAttackIds(attack).every((requiredId) => canLearn(requiredId, activePath));
        activePath.delete(attackId);
        availability.set(attackId, result);
        return result;
    }

    return attacks.filter((attack) => allowedElements.has(attack.element_id) && canLearn(attack.id));
}

/**
 * Places every attack with dagre and returns the node **centres** in map units.
 *
 * `rankdir: 'TB'` reads top to bottom. Edges are reversed before ranking (see the file comment),
 * `longest-path` gives every root rank 0 and every skill `max(prerequisite rank) + 1`, and the
 * resulting map is flipped so prerequisites are back on top.
 */
export function buildSkillTreeLayout(attacks: PublicAttack[]): SkillTreeLayout {
    if (attacks.length === 0) {
        return { nodes: [], edges: [], width: 0, height: 0 };
    }

    const edges = collectEdges(attacks);
    const levels = computeLevels(edges);
    const naturalNodeOrder = attacks.map((attack) => attack.id);
    const reversedNodeOrder = [...naturalNodeOrder].reverse();
    const spanOf = (edge: SkillTreeLayoutEdge) =>
        (levels.get(edge.childId) ?? 0) - (levels.get(edge.parentId) ?? 0);

    const baseCandidates: LayoutCandidateSpec[] = [
        { nodeOrder: naturalNodeOrder, edges, weightLongEdges: false },
        { nodeOrder: naturalNodeOrder, edges, weightLongEdges: true },
        {
            nodeOrder: naturalNodeOrder,
            edges: sortEdges(edges, (a, b) => compareIds(b.childId, a.childId)),
            weightLongEdges: false,
        },
        {
            nodeOrder: reversedNodeOrder,
            edges: sortEdges(edges, (a, b) => spanOf(b) - spanOf(a)),
            weightLongEdges: false,
        },
        {
            nodeOrder: reversedNodeOrder,
            edges: sortEdges(edges, (a, b) => compareIds(b.childId, a.childId)),
            weightLongEdges: false,
        },
    ];

    let best = layoutCandidate(attacks, baseCandidates[0], levels);
    for (let index = 1; index < baseCandidates.length; index += 1) {
        const result = layoutCandidate(attacks, baseCandidates[index], levels);
        if (isBetterLayout(result, best)) best = result;
    }

    for (let pass = 0; pass < DERIVED_PASSES && best.crossings > 0; pass += 1) {
        const refined = refineLayout(attacks, best, levels);
        if (!isBetterLayout(refined, best)) break;
        best = refined;
    }

    if (best.crossings > 1 && edges.length > 1) {
        const budget = Math.min(edges.length, ROTATED_CANDIDATES);
        for (let index = 0; index < budget; index += 1) {
            const offset = Math.floor((index * edges.length) / budget);
            const rotated = [
                ...edges.slice(offset),
                ...edges.slice(0, offset),
            ].reverse();
            const candidate = layoutCandidate(
                attacks,
                { nodeOrder: naturalNodeOrder, edges: rotated, weightLongEdges: true },
                levels,
            );
            if (isBetterLayout(candidate, best)) best = candidate;
            if (best.crossings <= 1) break;
        }
    }

    best = orientLayout(attacks, best);

    const nodes = attacks.map((skill) => {
        const position = best.positions.get(skill.id) ?? { x: 0, y: 0 };
        return { skill, x: position.x, y: position.y };
    });

    return {
        nodes,
        edges,
        width: best.width,
        height: best.height,
    };
}

interface LayoutCandidateSpec {
    /** Order the skills are handed to dagre; dagre's tie-breaking follows it. */
    nodeOrder: string[];
    edges: SkillTreeLayoutEdge[];
    /** Give prerequisite jumps longer than one rank more pull, so they hold a straighter lane. */
    weightLongEdges: boolean;
}

interface CandidateLayout extends LayoutCandidateSpec {
    positions: Map<string, { x: number; y: number }>;
    width: number;
    height: number;
    crossings: number;
}

function isBetterLayout(candidate: CandidateLayout, current: CandidateLayout): boolean {
    if (candidate.crossings !== current.crossings) return candidate.crossings < current.crossings;
    return candidate.width < current.width - 0.5;
}

/**
 * Keeps the widest branch on the left. Dagre flips horizontally between candidates without changing
 * crossings, and a reversed map makes the authored first branch read last. Mirroring the finished
 * positions is free and gives the tree a stable left-to-right orientation.
 */
function orientLayout(attacks: PublicAttack[], layoutResult: CandidateLayout): CandidateLayout {
    const childrenByParent = new Map<string, string[]>();
    const hasParent = new Set<string>();
    for (const { parentId, childId } of layoutResult.edges) {
        const children = childrenByParent.get(parentId);
        if (children) children.push(childId);
        else childrenByParent.set(parentId, [childId]);
        hasParent.add(childId);
    }

    const roots = attacks.filter((attack) => !hasParent.has(attack.id));
    if (roots.length < 2) return layoutResult;

    const descendantCount = (rootId: string) => {
        const seen = new Set<string>();
        const stack = [...(childrenByParent.get(rootId) ?? [])];
        while (stack.length > 0) {
            const id = stack.pop() as string;
            if (seen.has(id)) continue;
            seen.add(id);
            stack.push(...(childrenByParent.get(id) ?? []));
        }
        return seen.size;
    };

    let widest = roots[0];
    let widestCount = descendantCount(widest.id);
    let leftmost = widest;
    for (const root of roots) {
        const count = descendantCount(root.id);
        if (count > widestCount || (count === widestCount && compareIds(root.id, widest.id) < 0)) {
            widest = root;
            widestCount = count;
        }
        const x = layoutResult.positions.get(root.id)?.x ?? 0;
        if (x < (layoutResult.positions.get(leftmost.id)?.x ?? 0)) leftmost = root;
    }

    const widestX = layoutResult.positions.get(widest.id)?.x ?? 0;
    const leftmostX = layoutResult.positions.get(leftmost.id)?.x ?? 0;
    if (widestX <= leftmostX) return layoutResult;

    const positions = new Map<string, { x: number; y: number }>();
    for (const [id, position] of layoutResult.positions) {
        positions.set(id, { x: layoutResult.width - position.x, y: position.y });
    }
    return { ...layoutResult, positions };
}

/**
 * Re-runs the layout with orders derived from the previous coordinates. The x order within a rank
 * tells dagre what the previous pass decided, and the edge extents settle the long connectors; both
 * are stable inputs, so the result is deterministic.
 */
function refineLayout(
    attacks: PublicAttack[],
    current: CandidateLayout,
    levels: Map<string, number>,
): CandidateLayout {
    const edgeOrders = deriveEdgeOrders(current.edges, current.positions, levels);
    const nodeOrders = deriveNodeOrders(current.nodeOrder, attacks, current.positions, levels);

    let best = current;
    for (const edges of edgeOrders) {
        for (const nodeOrder of nodeOrders) {
            const candidate = layoutCandidate(
                attacks,
                { nodeOrder, edges, weightLongEdges: false },
                levels,
            );
            if (isBetterLayout(candidate, best)) best = candidate;
        }
    }
    return best;
}

function deriveEdgeOrders(
    edges: SkillTreeLayoutEdge[],
    positions: Map<string, { x: number; y: number }>,
    levels: Map<string, number>,
): SkillTreeLayoutEdge[][] {
    const x = (id: string) => positions.get(id)?.x ?? 0;
    const span = (edge: SkillTreeLayoutEdge) =>
        (levels.get(edge.childId) ?? 0) - (levels.get(edge.parentId) ?? 0);
    const mid = (edge: SkillTreeLayoutEdge) => (x(edge.parentId) + x(edge.childId)) / 2;
    const min = (edge: SkillTreeLayoutEdge) => Math.min(x(edge.parentId), x(edge.childId));
    const max = (edge: SkillTreeLayoutEdge) => Math.max(x(edge.parentId), x(edge.childId));

    return [
        sortEdges(edges, (a, b) =>
            x(a.parentId) - x(b.parentId)
            || x(a.childId) - x(b.childId)
            || compareIds(a.childId, b.childId)),
        sortEdges(edges, (a, b) =>
            min(a) - min(b)
            || max(a) - max(b)
            || compareIds(a.parentId, b.parentId)),
        sortEdges(edges, (a, b) =>
            max(a) - max(b)
            || min(a) - min(b)
            || compareIds(a.parentId, b.parentId)),
        sortEdges(edges, (a, b) =>
            span(b) - span(a)
            || mid(a) - mid(b)
            || compareIds(a.childId, b.childId)),
        sortEdges(edges, (a, b) =>
            span(b) - span(a)
            || x(a.childId) - x(b.childId)
            || compareIds(a.childId, b.childId)),
    ];
}

function deriveNodeOrders(
    currentOrder: string[],
    attacks: PublicAttack[],
    positions: Map<string, { x: number; y: number }>,
    levels: Map<string, number>,
): string[][] {
    const byLevel = new Map<number, string[]>();
    for (const attack of attacks) {
        const level = levels.get(attack.id) ?? 0;
        const ids = byLevel.get(level);
        if (ids) ids.push(attack.id);
        else byLevel.set(level, [attack.id]);
    }

    const xOrder: string[] = [];
    const maxLevel = Math.max(0, ...byLevel.keys());
    for (let level = 0; level <= maxLevel; level += 1) {
        const ids = byLevel.get(level);
        if (!ids) continue;
        ids.sort((a, b) =>
            (positions.get(a)?.x ?? 0) - (positions.get(b)?.x ?? 0)
            || compareIds(a, b));
        xOrder.push(...ids);
    }

    return [currentOrder, xOrder, [...xOrder].reverse()];
}

/** Unique `child <- parent` connectors for the attacks that are actually laid out. */
function collectEdges(attacks: PublicAttack[]): SkillTreeLayoutEdge[] {
    const laidOutIds = new Set(attacks.map((attack) => attack.id));
    const edges: SkillTreeLayoutEdge[] = [];

    for (const attack of attacks) {
        // A duplicated prerequisite would only add a second overlapping connector.
        for (const parentId of new Set(getRequiredAttackIds(attack))) {
            if (!laidOutIds.has(parentId)) continue;
            edges.push({ parentId, childId: attack.id });
        }
    }

    return edges;
}

/** Stable copy, so candidate ordering never mutates the connector list returned to the caller. */
function sortEdges(
    edges: SkillTreeLayoutEdge[],
    compare: (a: SkillTreeLayoutEdge, b: SkillTreeLayoutEdge) => number,
): SkillTreeLayoutEdge[] {
    return [...edges].sort(compare);
}

/** Top-down longest-path ranks: every root is 0, every child is `max(parent) + 1`. */
function computeLevels(edges: SkillTreeLayoutEdge[]): Map<string, number> {
    const parentsByChild = new Map<string, string[]>();
    for (const { parentId, childId } of edges) {
        const parents = parentsByChild.get(childId);
        if (parents) parents.push(parentId);
        else parentsByChild.set(childId, [parentId]);
    }

    const levels = new Map<string, number>();
    const resolve = (id: string, active: Set<string>): number => {
        const cached = levels.get(id);
        if (cached !== undefined) return cached;
        if (active.has(id)) return 0;

        active.add(id);
        const parents = parentsByChild.get(id) ?? [];
        const level = parents.length === 0
            ? 0
            : 1 + Math.max(...parents.map((parentId) => resolve(parentId, active)));
        active.delete(id);
        levels.set(id, level);
        return level;
    };

    for (const { parentId, childId } of edges) {
        resolve(parentId, new Set());
        resolve(childId, new Set());
    }
    return levels;
}

function layoutCandidate(
    attacks: PublicAttack[],
    candidate: LayoutCandidateSpec,
    levels: Map<string, number>,
): CandidateLayout {
    const graph = new Graph({ multigraph: false, compound: false });
    graph.setGraph({
        rankdir: 'TB',
        nodesep: HORIZONTAL_NODE_SPACING,
        ranksep: VERTICAL_RANK_SPACING,
        edgesep: EDGE_SPACING,
        marginx: MAP_PADDING,
        marginy: MAP_PADDING,
        ranker: 'longest-path',
    });
    graph.setDefaultEdgeLabel(() => ({}));

    for (const id of candidate.nodeOrder) {
        graph.setNode(id, { width: SKILL_NODE_SIZE, height: SKILL_NODE_SIZE });
    }

    for (const { parentId, childId } of candidate.edges) {
        const span = (levels.get(childId) ?? 0) - (levels.get(parentId) ?? 0);
        graph.setEdge(childId, parentId, {
            weight: candidate.weightLongEdges && span > 1 ? 3 : 1,
        });
    }

    layout(graph);

    const graphLabel = graph.graph();
    const mapHeight = graphLabel.height ?? 0;
    const positions = new Map<string, { x: number; y: number }>();
    for (const attack of attacks) {
        const node = graph.node(attack.id);
        positions.set(attack.id, {
            x: node?.x ?? 0,
            y: mapHeight - (node?.y ?? 0),
        });
    }

    return {
        ...candidate,
        positions,
        width: graphLabel.width ?? 0,
        height: mapHeight,
        crossings: countCrossings(candidate.edges, positions),
    };
}

/** Counts centre-to-centre connector intersections, ignoring connectors that share a skill. */
function countCrossings(
    edges: SkillTreeLayoutEdge[],
    positions: Map<string, { x: number; y: number }>,
): number {
    let crossings = 0;

    for (let i = 0; i < edges.length; i += 1) {
        const first = edges[i];
        const a = positions.get(first.parentId);
        const b = positions.get(first.childId);
        if (!a || !b) continue;

        for (let j = i + 1; j < edges.length; j += 1) {
            const second = edges[j];
            if (
                first.parentId === second.parentId
                || first.parentId === second.childId
                || first.childId === second.parentId
                || first.childId === second.childId
            ) {
                continue;
            }

            const c = positions.get(second.parentId);
            const d = positions.get(second.childId);
            if (c && d && segmentsIntersect(a, b, c, d)) crossings += 1;
        }
    }

    return crossings;
}

function segmentsIntersect(
    a: { x: number; y: number },
    b: { x: number; y: number },
    c: { x: number; y: number },
    d: { x: number; y: number },
): boolean {
    const orient = (p: { x: number; y: number }, q: { x: number; y: number }, r: { x: number; y: number }) =>
        (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);

    const o1 = orient(a, b, c);
    const o2 = orient(a, b, d);
    const o3 = orient(c, d, a);
    const o4 = orient(c, d, b);

    // Touching at an endpoint or lying collinear reads as a shared lane, not a crossing.
    if (o1 === 0 || o2 === 0 || o3 === 0 || o4 === 0) return false;
    return (o1 > 0) !== (o2 > 0) && (o3 > 0) !== (o4 > 0);
}

function compareIds(a: string, b: string): number {
    if (a < b) return -1;
    if (a > b) return 1;
    return 0;
}
