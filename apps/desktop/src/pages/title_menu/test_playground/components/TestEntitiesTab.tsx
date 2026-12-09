import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useFloating, autoUpdate, offset, flip, shift } from '@floating-ui/react';
import { createPortal } from 'react-dom';
import type {
    AbilityEntry,
    BaseStats,
    CharacterData,
    EntitySkillReference,
    LootEntry,
    MobData,
} from '../../../../types/EntityDataType';
import type { EntityImage } from '../../../../types/EntityImageType';
import type { PublicAttack } from '../../../../types/AttackDataType';
import { fetchResolvedEntitySkill } from '../../../../controllers/attackController';
import { ChevronLeft, ChevronRight, ElementIcon, UnknownIcon } from '../../../../assets/GalatimeIcon';
import CommonHoverElement from '../../../../components/common/CommonHoverElement';
import CommonButton from '../../../../components/common/CommonButton';
import CommonImage from '../../../../components/common/CommonImage';
import StatBar from '../../../../components/common/StatBar';
import SettingsGroup from '../../../../components/common/SettingsGroup';
import { useGame } from '../../../../context/GameContext';
import { getEntityImages } from '../../../../services/entityImageService';
import type { EntityItem } from '../types';

/**
 * Renders any raw YAML value as text.
 *
 * The entity files are authored by hand, so a field the UI expects to be a string can come
 * back as an object, an array or `null`. Without this guard React throws
 * "Objects are not valid as a React child".
 */
function toText(value: unknown, fallback = '\u2014'): string {
    if (value === null || value === undefined) return fallback;
    if (typeof value === 'string') return value.trim() === '' ? fallback : value;
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    return fallback;
}

interface TestEntitiesTabProps {
    item: EntityItem;
}

/**
 * Detail page of the Test Entities playground: one entity, full width. The panel owns the
 * page's scrollbar and header, so this only renders the entity itself.
 */
export function TestEntitiesTab({ item }: TestEntitiesTabProps) {
    // Keyed by entity so the gallery page and the element tooltip reset with it.
    return <EntityDetail key={`${item.type}-${item.id}`} item={item} />;
}

function EntityDetail({ item }: { item: EntityItem }) {
    const { t } = useTranslation('playground');
    const data = item.data;
    const isCharacter = item.type === 'character';
    const charData = isCharacter ? (data as CharacterData) : null;
    const mobData = !isCharacter ? (data as MobData) : null;

    // Normalize every collection once: hand-written YAML may omit them entirely.
    const elements = (Array.isArray(data.elements) ? data.elements : []).filter(
        (el): el is string => typeof el === 'string'
    );
    const baseStats = (data.base_stats ?? {}) as BaseStats;
    // A skill is either a catalogue id or an inline definition on the entity.
    const skills = (Array.isArray(data.skills) ? data.skills : []).filter(
        (skill): skill is EntitySkillReference =>
            typeof skill === 'string'
            || (typeof skill === 'object' && skill !== null && typeof skill.id === 'string')
    );
    const abilities: AbilityEntry[] = Array.isArray(data.abilities) ? data.abilities : [];
    const loot: LootEntry[] = Array.isArray(data.loot) ? data.loot : [];

    const weapon = data.weapon ?? null;
    const weaponLabel = toText(
        typeof weapon === 'string' ? weapon : weapon?.name ?? weapon?.id,
        t('playground.entities.none'),
    );

    // Sprites are discovered from the files on disk, not declared in the YAML.
    const images = getEntityImages(item);

    // Whether the multipliers table should be shown on hover is decided in Settings.
    const { gameState } = useGame();
    const fightingTooltipVisible = gameState.settings.fightingTooltipVisible;

    const [isElementTooltipVisible, setIsElementTooltipVisible] = useState(false);
    const { refs: elementRefs, floatingStyles: elementFloatingStyles } = useFloating({
        open: isElementTooltipVisible,
        onOpenChange: setIsElementTooltipVisible,
        placement: 'right-end',
        whileElementsMounted: autoUpdate,
        middleware: [offset(8), flip(), shift()],
    });

    // Resolve every reference the same way combat does: catalogue ids (including
    // upgrade tiers such as `freeze_ii`) and inline definitions on the entity.
    const [attacksByIndex, setAttacksByIndex] = useState<Map<number, PublicAttack>>(new Map());
    const skillsKey = JSON.stringify(skills);
    useEffect(() => {
        if (skills.length === 0) return;
        let cancelled = false;
        Promise.all(skills.map(async (skill, index) => {
            const resolved = await fetchResolvedEntitySkill(skill);
            return [index, resolved?.attack ?? null] as const;
        }))
            .then((entries) => {
                if (cancelled) return;
                const found = entries.filter(
                    (entry): entry is readonly [number, PublicAttack] => entry[1] !== null
                );
                setAttacksByIndex(new Map(found));
            })
            .catch((error) => console.error('Failed to resolve entity skills:', error));
        return () => {
            cancelled = true;
        };
    }, [skillsKey]);

    return (
        <div className="flex flex-col gap-4 p-2">
            {/* Identity: the name and its description on the left, the entity's sprites to their
                right. The row wraps so a narrow window drops the gallery below instead of
                squeezing the text into a column one word wide. */}
            <div className="flex flex-wrap items-start gap-6">
                <div className="min-w-48 flex-1">
                    <h2 className="text-2xl font-bold text-white">{item.name}</h2>
                    <p className="text-sm text-galatime-inkFaint">{toText(data.description, '')}</p>
                </div>

                <EntityImageGallery images={images} />
            </div>

            {/* Everything factual lives in one bordered island of groups, the way the Settings
                sheet stacks its sections: a header strip per group, one divider between rows. */}
            <div className="border-game border-galatime-line bg-galatime-panelSunken">
                <SettingsGroup
                    title={t('playground.entities.sections.elements')}
                    count={elements.length}
                >
                    {/* `w-fit` matters: the tooltip anchor must hug the icons. While this box
                        stretched across the full row, `right-end` anchored the bubble to that edge
                        and it opened far to the right, detached from the icons. */}
                    <div
                        ref={elementRefs.setReference}
                        onMouseEnter={() => setIsElementTooltipVisible(true)}
                        onMouseLeave={() => setIsElementTooltipVisible(false)}
                        className="w-fit px-5 py-4"
                    >
                        <div className="flex gap-2">
                            {elements.length > 0 ? (
                                elements.map((el) => <ElementIcon key={el} id={el} className="h-8 w-8" />)
                            ) : (
                                <span className="text-xs text-galatime-inkFaint">
                                    {t('playground.entities.none')}
                                </span>
                            )}
                        </div>

                        {/* Tooltip. Portalled to `<body>`, so it escapes the panel's `overflow-y-auto`
                            and may spill past the tab, over the sidebar — `flip()`/`shift()` only
                            measure against the viewport, not against the tab. */}
                        {isElementTooltipVisible && elements.length > 0 && createPortal(
                            <div
                                ref={elementRefs.setFloating}
                                style={elementFloatingStyles}
                                className="z-50 pointer-events-none"
                            >
                                <CommonHoverElement
                                    elementIds={elements}
                                    elementName={elements}
                                    isVisible={true}
                                    isTooltip={fightingTooltipVisible}
                                    isAttack={false}
                                />
                            </div>,
                            document.body
                        )}
                    </div>
                </SettingsGroup>

            {/* Character-specific */}
            {charData && (
                <SettingsGroup title={t('playground.entities.sections.characterInfo')}>
                    <InfoRow label={t('playground.entities.fields.gender')} value={toText(charData.gender)} />
                    <InfoRow label={t('playground.entities.fields.age')} value={toText(charData.age)} />
                    <InfoRow
                        label={t('playground.entities.fields.birthday')}
                        value={toText(charData.birthday, t('playground.entities.unknown'))}
                    />
                    <InfoRow label={t('playground.entities.fields.origin')} value={toText(charData.origin)} />
                    <InfoRow
                        label={t('playground.entities.fields.friendship')}
                        value={toText(charData.starting_relationships?.liking ?? charData.friendship, '0')}
                    />
                    <InfoRow
                        label={t('playground.entities.fields.trust')}
                        value={toText(charData.starting_relationships?.trust ?? charData.trust, '0')}
                    />
                    <InfoRow label={t('playground.entities.fields.weapon')} value={weaponLabel} />
                </SettingsGroup>
            )}

            {/* Mob-specific */}
            {mobData && (
                <SettingsGroup title={t('playground.entities.sections.mobInfo')}>
                    <InfoRow label={t('playground.entities.fields.rarity')} value={toText(mobData.rarity)} />
                    <InfoRow label={t('playground.entities.fields.basicAttack')} value={weaponLabel} />
                </SettingsGroup>
            )}

            {/* Abilities (mobs): each entry is an object, not a string. */}
            {abilities.length > 0 && (
                <SettingsGroup
                    title={t('playground.entities.sections.abilities')}
                    count={abilities.length}
                >
                    {abilities.map((ability, i) => (
                        <div
                            key={i}
                            className="flex items-center border-b-game border-galatime-lineSoft px-5 py-3 text-xs last:border-b-0"
                        >
                            <span className="text-white">
                                {toText(ability?.name, t('playground.entities.unnamed'))}
                            </span>
                        </div>
                    ))}
                </SettingsGroup>
            )}

            {/* Skills */}
            {skills.length > 0 && (
                <SettingsGroup
                    title={t('playground.entities.sections.skills')}
                    count={skills.length}
                >
                    {skills.map((skill, index) => {
                        const id = typeof skill === 'string' ? skill : skill.id;
                        const attack = attacksByIndex.get(index) ?? null;
                        const name = attack?.name
                            ?? (typeof skill === 'string' ? id : skill.name ?? id);
                        return (
                            <div
                                key={`${id}-${index}`}
                                className="flex items-center justify-between gap-4 border-b-game border-galatime-lineSoft px-5 py-3 text-xs last:border-b-0"
                            >
                                <span className="min-w-0 truncate leading-normal text-white">{name}</span>
                                <span className="shrink-0 text-galatime-inkFaint">
                                    {attack ? id : t('playground.entities.notInCatalogue')}
                                </span>
                            </div>
                        );
                    })}
                </SettingsGroup>
            )}

            {/* Base Stats */}
            <SettingsGroup
                title={t('playground.entities.sections.baseStats')}
                count={Object.keys(baseStats).length}
            >
                <div className="space-y-3 px-5 py-4">
                    {Object.entries(baseStats).map(([key, value]) => {
                        const isHp = key.toLowerCase() === 'hp';
                        const max = isHp ? 1200 : 150;
                        return (
                            <StatBar
                                key={key}
                                label={key}
                                value={value}
                                max={max}
                            />
                        );
                    })}
                </div>
            </SettingsGroup>

            {/* Loot */}
            <SettingsGroup
                title={t('playground.entities.sections.loot')}
                count={loot.length}
            >
                <div className="px-5 py-4">
                    {loot.length > 0 ? (
                        <div className="flex flex-wrap gap-2">
                            {loot.map((l, i) => (
                                <span key={i} className="rounded bg-galatime-panelInset px-2 py-1 text-xs text-galatime-inkMuted">
                                    {toText(l.item ?? l.item_id, t('playground.entities.unknown'))} (
                                    {(Math.max(0, Math.min(1, Number(l.chance) || 0)) * 100).toFixed(0)}%)
                                </span>
                            ))}
                        </div>
                    ) : (
                        <p className="text-xs text-galatime-inkFaint">
                            {t('playground.entities.noLoot')}
                        </p>
                    )}
                </div>
            </SettingsGroup>
            </div>
        </div>
    );
}

function InfoRow({ label, value }: { label: string; value: string }) {
    return (
        <div className="flex items-center justify-between gap-4 border-b-game border-galatime-lineSoft px-5 py-3 text-xs last:border-b-0">
            <span className="shrink-0 text-galatime-inkFaint">{label}</span>
            <span className="min-w-0 truncate text-right leading-normal text-white">{value}</span>
        </div>
    );
}

/** Height of the sprite box: the sprites are 250x300, so this shows them near native size. */
const GALLERY_HEIGHT = 'h-72';

/**
 * The gallery's reading order. Combat sprites come first, then the dialogue set, and the
 * page opens on the resting face: stepping left walks into the combat poses, stepping right
 * through the expressions. `getEntityImages` sorts by folder and lifts `neutral` to index 0
 * because the portrait and combat resolvers read `[0]`, so the reorder has to live here.
 */
function toGalleryImages(images: EntityImage[]): { ordered: EntityImage[]; start: number } {
    const combat = images.filter((image) => image.url.includes('/combat/'));
    const dialogue = images.filter((image) => !image.url.includes('/combat/'));

    const neutral = dialogue.reduce<EntityImage | null>((best, image) => {
        if (!image.name.toLowerCase().startsWith('neutral')) {
            return best;
        }
        if (!best || image.name.length < best.name.length) {
            return image;
        }
        if (image.name.length === best.name.length && image.name.localeCompare(best.name) < 0) {
            return image;
        }
        return best;
    }, null);

    const ordered = [...combat, ...dialogue];
    return { ordered, start: neutral ? ordered.indexOf(neutral) : 0 };
}

/**
 * Sprites of one entity, one at a time, with the file name underneath.
 *
 * Entities whose folder holds more than one sprite get chevrons to page through them; those
 * without any fall back to the "unknown" glyph, since a missing sprite is worth showing.
 */
function EntityImageGallery({ images }: { images: EntityImage[] }) {
    const { ordered, start } = toGalleryImages(images);
    const [index, setIndex] = useState(start);

    const current = ordered[index] ?? null;
    const hasMultiple = ordered.length > 1;

    const step = (delta: number) => {
        const next = index + delta;
        if (next < 0 || next >= ordered.length) {
            return;
        }
        setIndex(next);
    };

    return (
        <div className="flex w-72 max-w-full shrink-0 flex-col items-center gap-2">
            <div className="flex w-full items-center gap-1">
                {hasMultiple && (
                    <GalleryChevron direction="left" disabled={index === 0} onClick={() => step(-1)} />
                )}

                <div className={`flex ${GALLERY_HEIGHT} min-w-0 flex-1 items-center justify-center`}>
                    {current ? (
                        <CommonImage
                            src={current.url}
                            alt={current.name}
                            title={current.name}
                            className="h-full w-full"
                        />
                    ) : (
                        <UnknownIcon className="h-24 w-24 text-galatime-lineStrong" />
                    )}
                </div>

                {hasMultiple && (
                    <GalleryChevron
                        direction="right"
                        disabled={index === ordered.length - 1}
                        onClick={() => step(1)}
                    />
                )}
            </div>

            {current && (
                <span className="w-full truncate text-center text-xs leading-normal text-galatime-inkMuted" title={current.name}>
                    {current.name}
                </span>
            )}
        </div>
    );
}

/**
 * Chevron that pages the gallery, sized and coloured like the ones in `CommonSelector` so both
 * read as the same control.
 */
function GalleryChevron({ direction, disabled, onClick }: {
    direction: 'left' | 'right';
    disabled: boolean;
    onClick: () => void;
}) {
    const Chevron = direction === 'left' ? ChevronLeft : ChevronRight;

    return (
        <CommonButton
            variant="ghost"
            icon={<Chevron />}
            disabled={disabled}
            aria-label={direction === 'left' ? 'Previous image' : 'Next image'}
            className={`shrink-0 ${disabled
                ? 'cursor-not-allowed disabled:bg-transparent disabled:text-galatime-inkFaint'
                : 'opacity-70 hover:opacity-100'
                }`}
            onPress={onClick}
        />
    );
}
