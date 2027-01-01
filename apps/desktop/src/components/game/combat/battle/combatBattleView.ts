/**
 * View-model adapters for `CombatBattle`.
 *
 * The combat backend describes a fight with `CombatState`; the presentation
 * components expect the shapes they were built with (formation lanes, attack
 * cards, extra movement cards). Translating between the two lives here, as pure
 * functions, so neither side has to know about the other.
 */

import type {
    CombatAction,
    CombatActionPreview,
    CombatErrorCode,
    CombatHoldLane,
    CombatLine,
    CombatOutcome,
    CombatSide,
    CombatState,
    CombatStats,
    CombatUnit,
} from '../../../../types/CombatType';
import type { TFunction } from 'i18next';
import { effectiveStats, isMarkerOnlyStatusEffect } from '../../../../services/combat/effectResolver';
import { effectiveActionCost } from '../../../../services/combat/weaponEffects';
import { AVAILABILITY_MESSAGES } from '../../../../services/combatService';
import { describeCombatEffect } from '../../../../utils/combatEffectText';
import type { Attack } from '../hud/AttackCard';
import type { CombatExtraMovement } from '../hud/CombatHUD';
import type {
    CombatFormationEntity,
    CombatFormationHoldLane,
    CombatFormationLanes,
    CombatStatModifier,
    CombatStatusBadge,
    CombatWeaponDisplay,
} from '../formation/CombatFormationHUD.types';

/** Attack slots the HUD grid shows (a 2x2 grid). */
export const MAX_ATTACK_SLOTS = 4;

/**
 * Resolves the sprite a unit is drawn with.
 *
 * Supplied by the app, which owns the sprite index (`entityImageService`), so
 * the adapters stay free of I/O.
 */
export interface CombatSpriteSelection {
    url: string;
    /**
     * The sprite faces away from the unit's battlefield side and is drawn flipped.
     *
     * This is only a fallback for an entity that has no sprite for the side it is
     * drawn on. Entities normally ship both facings; the resolver picks the right
     * one instead of mirroring it.
     */
    mirrored?: boolean;
}

export type CombatSpriteResolver = (
    unit: CombatUnit,
    /** Board side the unit is drawn on. Defaults to its semantic combat side. */
    visualSide?: 'left' | 'right',
) => CombatSpriteSelection | undefined;

/** Both sides of the battlefield, split into their two lanes. */
export interface CombatFormationSides {
    allies: CombatFormationLanes;
    adversaries: CombatFormationLanes;
}

/**
 * Reads a backend outcome from the player's point of view.
 *
 * The backend names `victory`/`defeat` after the semantic `allies` side, but the
 * generalized battle does not assume which side the player owns. If the player
 * owns exactly one side, flip the outcome when that side is `enemies`. Flee stays
 * as it is, and an ambiguous or ownerless board keeps the backend outcome.
 */
export function outcomeForPlayer(
    state: CombatState,
    outcome: CombatOutcome | null,
): CombatOutcome | null {
    if (outcome !== 'victory' && outcome !== 'defeat') return outcome;

    const units = [
        ...state.units,
        ...(state.holdLanes ?? []).flatMap((lane) => lane.units),
    ];
    const playerSide = units.find((unit) => unit.isPlayerControlled)?.side;
    if (!playerSide) return outcome;
    if (units.some((unit) => unit.isPlayerControlled && unit.side !== playerSide)) {
        return outcome;
    }

    const playerWon = (outcome === 'victory') === (playerSide === 'allies');
    return playerWon ? 'victory' : 'defeat';
}

/**
 * The unit the turn queue puts next, or `null` when nobody is left to act.
 *
 * Whose turn it is decides everything the battle screen shows: a unit the player
 * owns gets the action HUD, any other unit is watched from the arena alone.
 */
export function selectTurnUnit(state: CombatState): CombatUnit | null {
    if (state.order.length === 0) return null;

    const activeId = state.order[state.turnIndex];
    return state.units.find((unit) => unit.id === activeId && unit.status === 'alive') ?? null;
}

/**
 * The stats a modifier row lists, in reading order.
 *
 * Buffs and debuffs are grouped at display time, so this order only decides how the entries
 * inside one group follow each other.
 */
const MODIFIER_STAT_ORDER: Array<keyof CombatStats> = [
    'physicalAttack',
    'magicalAttack',
    'physicalDefense',
    'magicalDefense',
    'speed',
    'maxHp',
    'maxMana',
    'maxStamina',
];

/**
 * How much the unit's live effects have moved each stat, buffs first.
 *
 * Measured against the unit's own base block rather than read off the effects, so a flat buff
 * and a multiplier both arrive as the real amount the stat changed by.
 */
function toStatModifiers(unit: CombatUnit): CombatStatModifier[] {
    if (unit.effects.length === 0) return [];

    const effective = effectiveStats(unit);
    const modifiers: CombatStatModifier[] = [];
    for (const stat of MODIFIER_STAT_ORDER) {
        const delta = effective[stat] - unit.stats[stat];
        if (delta !== 0) modifiers.push({ stat, delta });
    }

    // Raises before drops; `sort` is stable, so each group keeps the reading order above.
    return modifiers.sort((a, b) => Number(b.delta > 0) - Number(a.delta > 0));
}

/** Flattens a unit's equipped weapon for the tooltip, or `null` when unarmed. */function toWeaponDisplay(unit: CombatUnit): CombatWeaponDisplay | null {
    const weapon = unit.weapon;
    if (!weapon) return null;

    return {
        name: weapon.name,
        type: weapon.type,
        summary: weapon.summary || undefined,
        durability: weapon.durability,
        maxDurability: weapon.maxDurability,
        indestructible: weapon.indestructible,
        // The label is the pinned item id, or the ammo *type* the weapon feeds on.
        ammo: (weapon.ammoItem || weapon.ammoType) && weapon.ammo !== null
            ? { item: weapon.ammoItem ?? weapon.ammoType ?? 'ammo', remaining: weapon.ammo }
            : null,
    };
}

/**
 * A unit's live effects as the compact chips drawn on its sprite.
 *
 * The tone is read from the effect's own shape: a flat buff or a multiplier raises a stat,
 * a flat debuff or a forbidden action kind lowers it, and an effect that does neither (a
 * plain status such as `Wet`) is neutral. The label is the authored status name, falling
 * back to a generic word for a pure stat change; it feeds the sprite's accessible name,
 * since the chip itself is too small to carry text.
 */
/**
 * A status whose only payload is damage over time (Bleeding, Poison, Burn…).
 *
 * The HUD draws these beside the health bar rather than as a generic status chip,
 * so a bleed is read at the same glance as the health it is eating.
 */
function isDamageOnlyEffect(effect: CombatUnit['effects'][number]): boolean {
    return effect.damagePerTurn > 0
        && !effect.buff
        && !effect.debuff
        && !effect.statMultipliers
        && !effect.regenPerTurn
        && !effect.selfUpkeep
        && !effect.deferredCost
        && !(effect.immunities?.length)
        && !(effect.preventActions?.length)
        && !effect.preventSkills
        && !effect.untargetable
        && !effect.healBlock
        && !effect.counter
        && effect.turnOffset === 0
        && effect.cooldownTick === 0
        && !effect.move
        && !effect.rewind
        && !effect.healOnKill
        && !effect.confuse
        && !effect.bonusVsHpBelow
        && !effect.locksTarget
        && !(effect.damageImmunities?.length)
        && !effect.elementModulation
        && !effect.elementScoreShift;
}

function toStatusBadges(unit: CombatUnit, t: TFunction<'combat'>): CombatStatusBadge[] {
    // Drain riders (`Soul Siphon` and friends) only record that a blow drained
    // health; they have no per-turn clause, so a chip would promise an effect the
    // status never has. They stay in the unit state for capture and AI history.
    const statuses = unit.effects.filter((effect) => !isMarkerOnlyStatusEffect(effect));
    return statuses.map((effect) => {
        const buffed = effect.buff !== null || effect.statMultipliers !== null;
        const debuffed = effect.debuff !== null || (effect.preventActions?.length ?? 0) > 0;
        // The authored polarity wins when it says something: an authored `Wet` is neutral,
        // while an ability or training status declares its own sign. Authored attack
        // statuses leave it neutral, so the shape of the effect remains the fallback.
        const derived: CombatStatusBadge['tone'] = buffed && !debuffed
            ? 'buff'
            : debuffed && !buffed
                ? 'debuff'
                : 'neutral';
        const tone: CombatStatusBadge['tone'] = effect.polarity === 'positive'
            ? 'buff'
            : effect.polarity === 'negative'
                ? 'debuff'
                : derived;

        return {
            id: effect.effectId,
            label: effect.statusEffect
                ?? (tone === 'buff'
                    ? t('combat.effect.fallbackBuff')
                    : tone === 'debuff'
                        ? t('combat.effect.fallbackDebuff')
                        : t('combat.effect.fallbackEffect')),
            named: effect.statusEffect !== null,
            elementId: effect.elementId,
            description: describeCombatEffect(effect, t),
            tone,
            // A standing timed effect keeps a positive counter; clamp defensively
            // so an unexpected zero never reads as "already gone".
            turns: effect.turns === null ? null : Math.max(1, effect.turns),
            damageOverTime: isDamageOnlyEffect(effect),
        };
    });
}

interface FormationEntityCacheEntry {
    t: TFunction<'combat'>;
    resolveSpriteUrl?: CombatSpriteResolver;
    entity: CombatFormationEntity;
}

const formationEntityCache = new WeakMap<CombatUnit, FormationEntityCacheEntry>();

/** One unit as the formation HUD renders it. */
export function toFormationEntity(
    unit: CombatUnit,
    t: TFunction<'combat'>,
    resolveSpriteUrl?: CombatSpriteResolver,
): CombatFormationEntity {
    const cached = formationEntityCache.get(unit);
    if (cached && cached.t === t && cached.resolveSpriteUrl === resolveSpriteUrl) {
        return cached.entity;
    }

    const sprite = resolveSpriteUrl?.(unit);

    const entity: CombatFormationEntity = {
        id: unit.id,
        name: unit.name,
        elementIds: unit.elementIds,
        // The unit was built with its skills already resolved into actions; the
        // tooltip reads that cached list instead of re-resolving ids per hover.
        skills: [...new Map(
            unit.actions
                .filter((action) => action.kind === 'skill')
                .map((action) => [action.id, {
                    id: action.id,
                    name: action.name,
                    elementId: action.elementId,
                }]),
        ).values()],
        // Abilities already carry their display strings; no catalogue lookup is
        // needed here either.
        abilities: unit.abilities
            .filter((ability) => ability.definition.display?.visible !== false)
            .map((ability) => ({
                id: ability.definition.id,
                name: ability.definition.name,
                description: ability.definition.description,
            })),
        weapon: toWeaponDisplay(unit),
        status: unit.status,
        modifiers: toStatModifiers(unit),
        statusBadges: toStatusBadges(unit, t),
        spriteUrl: sprite?.url,
        spriteMirrored: sprite?.mirrored === true,
        flying: unit.effects.some((effect) => effect.untargetable && !effect.invulnerable),
        defending: unit.defending,
        currentHp: unit.currentHp,
        maxHp: unit.stats.maxHp,
    };
    formationEntityCache.set(unit, { t, resolveSpriteUrl, entity });
    return entity;
}

function laneUnits(
    units: readonly CombatUnit[],
    side: CombatSide,
    line: CombatLine,
    t: TFunction<'combat'>,
    resolveSpriteUrl?: CombatSpriteResolver,
): CombatFormationEntity[] {
    return units
        .filter((unit) => unit.side === side && unit.line === line)
        .sort((a, b) => a.slot - b.slot)
        .map((unit) => toFormationEntity(unit, t, resolveSpriteUrl));
}

/** Splits the units into the mirrored lanes the formation board draws. */
export function toFormationSides(
    units: readonly CombatUnit[],
    t: TFunction<'combat'>,
    resolveSpriteUrl?: CombatSpriteResolver,
): CombatFormationSides {
    return {
        allies: {
            front: laneUnits(units, 'allies', 'front', t, resolveSpriteUrl),
            rear: laneUnits(units, 'allies', 'rear', t, resolveSpriteUrl),
        },
        adversaries: {
            front: laneUnits(units, 'enemies', 'front', t, resolveSpriteUrl),
            rear: laneUnits(units, 'enemies', 'rear', t, resolveSpriteUrl),
        },
    };
}

/** Converts a backend hold lane into the waiting roster drawn on the board. */
export function toFormationHoldLane(
    lane: CombatHoldLane | undefined,
    t: TFunction<'combat'>,
    resolveSpriteUrl?: CombatSpriteResolver,
): CombatFormationHoldLane | null {
    if (!lane) return null;
    const units = lane.units
        .filter((unit) => unit.status !== 'defeated')
        .sort((a, b) => a.slot - b.slot)
        .map((unit) => toFormationEntity(unit, t, resolveSpriteUrl));
    return units.length > 0 ? { lane: lane.lane, units } : null;
}

/** The icon/colour family an attack card shows. */
function attackType(action: CombatAction): Attack['type'] {
    if (action.heals) return 'buff';
    if (action.effects.some((effect) => effect.debuff)) return 'debuff';
    return action.damageType === 'physical' ? 'physical' : 'magical';
}

/**
 * The short labels of the traits an action carries.
 *
 * A solar skill, a guaranteed critical or a pierce are invisible in the
 * numbers on the card, so the card names them: the player can then read a
 * ×0.5 at night as the hour of the day rather than as a bug.
 */
function toTraitLabels(action: CombatAction): string[] {
    const labels: string[] = [];

    if (action.solar) labels.push('Solar');
    if (action.lunar) labels.push('Lunar');
    if (action.ignoreAccuracy) labels.push('Always hits');
    if (action.critChance > 0) labels.push(`Crit ${Math.round(action.critChance)}%`);
    if (action.defensePierce > 0) labels.push(`Pierce ${Math.round(action.defensePierce * 100)}%`);
    if (action.bonusVsHpBelow) {
        labels.push(`Exec ${Math.round(action.bonusVsHpBelow.threshold * 100)}%`);
    }

    return labels;
}

/** One backend action as an attack card. */
export function toAttackCard(action: CombatAction, actor?: CombatUnit | null): Attack {
    const costs = actor ? effectiveActionCost(actor, action) : action.costs;
    const cooldownTotal = Math.max(0, Math.round(costs.cooldown));
    const rawCooldown = actor?.cooldowns?.[action.id] ?? 0;
    // The stored counter carries the cast round's grace step, so cap the
    // displayed countdown at the authored length (a fresh cast shows full).
    const cooldownRemaining = rawCooldown > 0
        ? Math.max(1, Math.min(rawCooldown, cooldownTotal > 0 ? cooldownTotal : rawCooldown))
        : undefined;
    return {
        id: action.id,
        title: action.name,
        elementId: action.elementId,
        type: attackType(action),
        power: action.power,
        accuracy: action.accuracy,
        mana_cost: costs.mana,
        stamina_cost: costs.stamina,
        description: action.description || undefined,
        traits: toTraitLabels(action),
        ...(cooldownRemaining === undefined
            ? {}
            : {
                cooldownRemaining,
                cooldownTotal: Math.max(cooldownRemaining, cooldownTotal),
            }),
    };
}

/**
 * Reasons that keep an action off the HUD entirely.
 *
 * `not_implemented` is the only one: an item system that does not exist yet would offer a card
 * that can never succeed, in every turn of every fight. Every other refusal — a cost the unit
 * cannot pay, a cooldown still running, a line out of reach — describes *this* turn, so the card
 * is drawn disabled instead of disappearing.
 */
const HIDDEN_ACTION_REASONS: ReadonlySet<CombatErrorCode> = new Set<CombatErrorCode>(['not_implemented']);

/** Previews indexed for lookup, or `null` when the backend did not supply any. */
function indexPreviewsById(
    previews?: readonly CombatActionPreview[],
): Map<string, CombatActionPreview> | null {
    return previews ? new Map(previews.map((preview) => [preview.action.id, preview])) : null;
}

/** Whether an action stays off the HUD, and how a kept-but-unusable one is drawn. */
function toCardAvailability(preview: CombatActionPreview | undefined): {
    hidden: boolean;
    disabled: boolean;
    disabledReason?: string;
} {
    // Without a preview nothing is known about affordability, so the card is offered and the
    // backend gets to reject the click (the reason then arrives in the notice bar).
    if (!preview || preview.usable) return { hidden: false, disabled: false };

    return {
        hidden: preview.reason !== null && HIDDEN_ACTION_REASONS.has(preview.reason),
        disabled: true,
        disabledReason: preview.reason === null ? undefined : AVAILABILITY_MESSAGES[preview.reason],
    };
}

/**
 * The skills filling the attack grid.
 *
 * Only `skill` actions take a slot; the weapon and the universal movements are extra movements.
 * When the backend supplies previews, an action it reports as unusable keeps its place in the
 * grid and is drawn disabled — a card that vanishes and comes back as the pools drain is worse
 * than one that stays put and reads as out of reach.
 */
export function toAttackCards(
    actions: readonly CombatAction[],
    previews?: readonly CombatActionPreview[],
    actor?: CombatUnit | null,
): Attack[] {
    const previewsById = indexPreviewsById(previews);

    return actions
        .filter((action) => action.kind === 'skill')
        .map((action) => ({ action, availability: toCardAvailability(previewsById?.get(action.id)) }))
        .filter((entry) => !entry.availability.hidden)
        .slice(0, MAX_ATTACK_SLOTS)
        .map(({ action, availability }) => ({
            ...toAttackCard(action, actor),
            disabled: availability.disabled,
            disabledReason: availability.disabledReason,
        }));
}

/**
 * The weapon and universal movements, in the order the backend lists them.
 *
 * Affordability is carried the same way the attack grid carries it: the card stays, drawn
 * disabled, with the reason the backend gave for refusing it.
 */
export function toExtraMovements(
    actions: readonly CombatAction[],
    previews?: readonly CombatActionPreview[],
    actor?: CombatUnit | null,
): CombatExtraMovement[] {
    const previewsById = indexPreviewsById(previews);

    return actions
        .filter((action) => action.kind !== 'skill')
        .map((action) => ({ action, availability: toCardAvailability(previewsById?.get(action.id)) }))
        .filter((entry) => !entry.availability.hidden)
        .map(({ action, availability }) => {
            const costs = actor ? effectiveActionCost(actor, action) : action.costs;
            return {
                id: action.id,
                title: action.name,
                iconKind: action.kind,
                kind: action.kind,
                staminaCost: costs.stamina,
                manaCost: costs.mana,
                // The tooltip reads what the movement does; a weapon movement also
                // names the weapon, whose sprite the game derives as
                // `/images/weapons/<id>.png` — the path is never authored.
                description: action.description || undefined,
                weapon: action.kind === 'weapon' && action.weapon
                    ? {
                        id: action.weapon.weaponId,
                        name: action.name,
                        elementId: action.elementId,
                        durability: actor?.weapon?.durability ?? null,
                        indestructible: actor?.weapon?.indestructible,
                        // A bow shot or a thrown weapon is not a melee strike, so
                        // only the swing itself wears the melee glyph.
                        melee: !action.weapon.throw && action.weapon.type !== 'bow',
                    }
                    : undefined,
                disabled: availability.disabled,
                disabledReason: availability.disabledReason,
            };
        });
}

/** The vitals the HUD bars read; a missing unit yields empty bars rather than `NaN`. */
export function toHudStats(unit: CombatUnit | null): {
    hp: { current: number; max: number };
    mana: { current: number; max: number };
    stamina: { current: number; max: number };
} {
    return {
        hp: { current: unit?.currentHp ?? 0, max: Math.max(1, unit?.stats.maxHp ?? 0) },
        mana: { current: unit?.currentMana ?? 0, max: Math.max(1, unit?.stats.maxMana ?? 0) },
        stamina: { current: unit?.currentStamina ?? 0, max: Math.max(1, unit?.stats.maxStamina ?? 0) },
    };
}

/** Indexes a unit's actions by id, so a card click can be traced back to its action. */
export function indexActionsById(actions: readonly CombatAction[]): Map<string, CombatAction> {
    return new Map(actions.map((action) => [action.id, action]));
}

/** The identity bits the HUD needs about the unit whose turn it is. */
export interface CombatHudSummary {
	name: string;
	spriteUrl?: string;
	statusBadges: CombatFormationEntity['statusBadges'];
}

/** Name, sprite and status badges for the command panel's vitals column. */
export function toHudSummary(
	unit: CombatUnit | null,
	t: TFunction<'combat'>,
	resolveSpriteUrl?: CombatSpriteResolver,
): CombatHudSummary | null {
	if (!unit) {
		return null;
	}

	const entity = toFormationEntity(unit, t, resolveSpriteUrl);

	return {
		name: entity.name,
		spriteUrl: entity.spriteUrl,
		statusBadges: entity.statusBadges,
	};
}
