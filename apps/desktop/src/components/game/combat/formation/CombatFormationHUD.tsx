import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useGame } from '../../../../context/GameContext';
import { ARENA_IMPACT_MS, spriteFilterForTimePhase } from '../../../../constants/CombatAnimationConstants';
import { CombatArenaBackdrop } from '../battle/CombatArenaBackdrop';
import { CombatArenaParticles } from '../battle/CombatArenaParticles';
import { CombatFormationSide } from './CombatFormationSide';
import type { CombatFormationEntity, CombatFormationHUDProps } from './CombatFormationHUD.types';

export type {
    CombatFormationEntity,
    CombatFormationHUDProps,
    CombatFormationHoldLane,
    CombatFormationLanes,
} from './CombatFormationHUD.types';

type FocusedEntity = { key: string; entity: CombatFormationEntity } | null;

export function CombatFormationHUD({
    allies,
    adversaries,
    alliesHold,
    adversariesHold,
    leftSide = 'allies',
    activeUnitId,
    targetableIds,
    targetPreviews,
    sequence,
    impacted = false,
    animationsEnabled = true,
    onEntitySelect,
    className = '',
    tooltipVisible,
    hour,
    timePhase,
    backdropImage,
}: CombatFormationHUDProps & { backdropImage?: string | null }) {
    const { gameState, isModalLayerOpen } = useGame();
    const [hoveredEntity, setHoveredEntity] = useState<FocusedEntity>(null);
    /** The board the particle layer measures its bursts against. */
    const boardRef = useRef<HTMLElement | null>(null);
    /**
     * The pinned unit, kept as key + id.
     *
     * The key is how the board addresses it, the id is how its death is noticed — a key alone
     * would have to be parsed back apart to answer "is this unit still alive?".
     */
    const [pinnedEntity, setPinnedEntity] = useState<{ key: string; id: string } | null>(null);
    const showDetails = tooltipVisible ?? gameState.settings.fightingTooltipVisible;
    /** Time-of-day wash, so the fighters are lit like the sky behind them. */
    const spriteFilter = spriteFilterForTimePhase(timePhase);
    const pinnedKey = pinnedEntity?.key ?? null;
    const focusedKey = pinnedKey ?? hoveredEntity?.key ?? null;
    const targetable = useMemo(
        () => (targetableIds ? new Set(targetableIds) : null),
        [targetableIds],
    );
    /** Whether the player is choosing a target, i.e. only `targetableIds` stay live. */
    const targeting = targetable !== null;
    /**
     * On entering a target choice, drop any inspection the player had open.
     *
     * While choosing, only the selectable units answer the pointer. A tooltip pinned before
     * the choice began would otherwise hover over a unit that is no longer live, and a
     * hovered one would keep the whole board dimmed for a sprite the player cannot pick.
     */
    const wasTargeting = useRef(false);
    useEffect(() => {
        if (!targeting) {
            wasTargeting.current = false;
            return;
        }
        if (wasTargeting.current) return;

        wasTargeting.current = true;
        setHoveredEntity(null);
        setPinnedEntity(null);
    }, [targeting]);

    /** Whether each unit is still fighting, by id. */
    const aliveById = useMemo(() => {
        const alive = new Map<string, boolean>();
        for (const entity of [...allies.front, ...allies.rear, ...adversaries.front, ...adversaries.rear]) {
            alive.set(entity.id, entity.status !== 'defeated');
        }
        return alive;
    }, [allies, adversaries]);

    /**
     * Drops the open tooltip and the pin of a unit that has just died.
     *
     * Neither could be closed the usual way: a corpse no longer answers the pointer, so the hover
     * would never clear, and a pin left behind would keep the whole board dimmed for a unit that
     * is not there any more.
     */
    useEffect(() => {
        if (hoveredEntity && aliveById.get(hoveredEntity.entity.id) === false) {
            setHoveredEntity(null);
        }
        if (pinnedEntity && aliveById.get(pinnedEntity.id) === false) {
            setPinnedEntity(null);
            onEntitySelect?.(null);
        }
    }, [hoveredEntity, pinnedEntity, aliveById, onEntitySelect]);

    const clearPin = useCallback(() => {
        setPinnedEntity(null);
        onEntitySelect?.(null);
    }, [onEntitySelect]);

    const handleFocus = useCallback((value: FocusedEntity) => {
        setHoveredEntity(value);
    }, []);

    const handleClearHover = useCallback((key: string) => {
        setHoveredEntity((current) => (current?.key === key ? null : current));
    }, []);

    useEffect(() => {
        if (!pinnedKey) return undefined;

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                // A modal surface on top (the pause menu, a prompt) owns Escape first.
                if (isModalLayerOpen()) return;
                event.preventDefault();
                event.stopImmediatePropagation();
                setPinnedEntity(null);
                onEntitySelect?.(null);
            }
        };

        // A pinned entity owns Escape so the app's screen-level Back control does not also fire.
        window.addEventListener('keydown', handleKeyDown, true);
        return () => window.removeEventListener('keydown', handleKeyDown, true);
    }, [pinnedKey, onEntitySelect, isModalLayerOpen]);

    const togglePin = useCallback((key: string, entity: CombatFormationEntity) => {
        // While a target is being chosen, a click on a legal target *is* that choice:
        // it must not be swallowed as a pin toggle, or the first click on an already
        // pinned unit would do nothing but close its tooltip.
        if (targetable?.has(entity.id)) {
            onEntitySelect?.(entity);
            return;
        }

        if (pinnedKey === key) {
            clearPin();
            return;
        }
        setPinnedEntity({ key, id: entity.id });
        onEntitySelect?.(entity);
    }, [targetable, pinnedKey, clearPin, onEntitySelect]);

    return (
        <section
            ref={boardRef}
            aria-label="Combat formation"
            style={sequence?.shake ? { animation: `combat-board-shake 320ms ease-out ${ARENA_IMPACT_MS}ms both` } : undefined}
            className={`combat-arena-board relative isolate flex h-full min-h-56 w-full items-center justify-center bg-galatime-background text-white ${className}`}
            onClick={clearPin}
        >
            {/* The battlefield itself: sky, sun or moon, the city on the
                horizon and the ground the combatants stand on. */}
            <CombatArenaBackdrop hour={hour} timePhase={timePhase} backdropImage={backdropImage} />

            {/* Sparks and dust for the whole board, in one pair of canvases. */}
            <CombatArenaParticles sequence={sequence ?? null} boardRef={boardRef} />

            {/* Depth vignette: the arena darkens toward its edges, so the two rows read
                as standing on a lit ground instead of floating on flat colour. z-0 puts
                it under every sprite (they all carry a z-index of their own) but above
                the board's background colour. */}
            <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 z-0"
                style={{ background: 'radial-gradient(115% 90% at 50% 32%, transparent 55%, rgba(0,0,0,0.5) 100%)' }}
            />

            <div className="mx-auto grid h-full min-h-56 w-full max-w-7xl grid-cols-[minmax(0,1fr)_3rem_minmax(0,1fr)] items-center sm:grid-cols-[minmax(0,1fr)_5rem_minmax(0,1fr)]">
                {/* The battle is drawn as a 45-degree view onto the field: four depth
                    rows run back to front from left-rear, left-front, right-front to
                    right-rear, the player's party on the left of the field and the
                    enemies on the right. */}
                <CombatFormationSide
                    side="allies"
                    semanticSide={leftSide}
                    lanes={allies}
                    holdLane={alliesHold}
                    spriteFilter={spriteFilter}
                    activeUnitId={activeUnitId}
                    focusedKey={focusedKey}
                    pinnedKey={pinnedKey}
                    showDetails={showDetails}
                    sequence={sequence}
                    impacted={impacted}
                    animationsEnabled={animationsEnabled}
                    targetableIds={targetable}
                    targetPreviews={targetPreviews}
                    targetingActive={targeting}
                    onFocus={handleFocus}
                    onTogglePin={togglePin}
                    onClearHover={handleClearHover}
                />
                <div aria-hidden="true" />
                <CombatFormationSide
                    side="adversaries"
                    semanticSide={leftSide === 'allies' ? 'enemies' : 'allies'}
                    lanes={adversaries}
                    holdLane={adversariesHold}
                    spriteFilter={spriteFilter}
                    activeUnitId={activeUnitId}
                    focusedKey={focusedKey}
                    pinnedKey={pinnedKey}
                    showDetails={showDetails}
                    sequence={sequence}
                    impacted={impacted}
                    animationsEnabled={animationsEnabled}
                    targetableIds={targetable}
                    targetPreviews={targetPreviews}
                    targetingActive={targeting}
                    onFocus={handleFocus}
                    onTogglePin={togglePin}
                    onClearHover={handleClearHover}
                />
            </div>
        </section>
    );
}

export default CombatFormationHUD;
