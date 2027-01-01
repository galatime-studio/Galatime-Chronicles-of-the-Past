import React, { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import CommonImage from '../components/common/CommonImage';

// Checked-in UI glyphs, hashed by Vite at build time (or inlined as data URIs when small).
// They all live flat in `src/assets/images/ui/`; the file name is the icon's identity.
import addUrl from './images/ui/add.svg';
import arrowLeftUrl from './images/ui/arrow_left.svg';
import bagUrl from './images/ui/bag.svg';
import buffUrl from './images/ui/buff.svg';
import checkUrl from './images/ui/check.svg';
import chevronLeftUrl from './images/ui/chevron_left.svg';
import closeUrl from './images/ui/close.svg';
import controlsUrl from './images/ui/controls.svg';
import deathUrl from './images/ui/death.svg';
import debuffUrl from './images/ui/debuff.svg';
import defendUrl from './images/ui/defend.svg';
import displayUrl from './images/ui/display.svg';
import editUrl from './images/ui/edit.svg';
import fitUrl from './images/ui/fit.svg';
import folderUrl from './images/ui/folder.svg';
import gameUrl from './images/ui/game.svg';
import importantUrl from './images/ui/important.svg';
import itemsUrl from './images/ui/items.svg';
import keyUrl from './images/ui/key.svg';
import languageUrl from './images/ui/language.svg';
import leaveUrl from './images/ui/leave.svg';
import magicalAttackUrl from './images/ui/magical_attack.svg';
import magicalDefenseUrl from './images/ui/magical_defense.svg';
import magicalUrl from './images/ui/magical.svg';
import meleeUrl from './images/ui/melee.svg';
import musicNoteUrl from './images/ui/music_note.svg';
import personUrl from './images/ui/person.svg';
import physicalAttackUrl from './images/ui/physical_attack.svg';
import physicalDefenseUrl from './images/ui/physical_defense.svg';
import physicalUrl from './images/ui/physical.svg';
import potionsUrl from './images/ui/potions.svg';
import reloadUrl from './images/ui/reload.svg';
import removeUrl from './images/ui/remove.svg';
import restUrl from './images/ui/rest.svg';
import selectorUrl from './images/ui/selector.svg';
import staminaUrl from './images/ui/stamina.svg';
import soundUrl from './images/ui/sound.svg';
import switchUrl from './images/ui/switch.svg';
import trashUrl from './images/ui/trash.svg';
import unknownUrl from './images/ui/unknown.svg';
import weaponsUrl from './images/ui/weapons.svg';
import gtStudioSvgUrl from './images/gt-studio.svg';

// Element orbs, from `src/assets/images/combat/elements/` â€” the vector set that replaced the
// old `public/images/elements/*.png` sprites (now deleted), so combat renders vectors everywhere.
//
// The folder is discovered with `import.meta.glob` instead of one import per file: publishing a
// new element is just dropping an `<element id>.svg` in there â€” no code edit, no registry to
// keep in sync, exactly the discipline the runtime-built paths had. Vite re-scans the glob when
// the dev server reloads and on every build, and each file still flows through the module graph
// (hashed or inlined like the direct imports above), so it cannot drift off the build.
// The unknown orb is a fixed, always-present fallback, imported directly.
import elementUnknownUrl from './images/combat/elements/unknown.svg';

/** Every scanned element orb, keyed by the path Vite matched (`â€¦/elements/aqua.svg`). */
const COMBAT_ELEMENT_RESOURCES = import.meta.glob<string>('./images/combat/elements/*.svg', {
  eager: true,
  query: '?url',
  import: 'default',
});

/**
 * URL of the orb of an element id, or `undefined` when the folder has no sprite for it (the
 * caller decides what to show instead â€” {@link ElementIcon} falls back to the unknown orb).
 */
function combatElementResource(elementId: string): string | undefined {
  return COMBAT_ELEMENT_RESOURCES[`./images/combat/elements/${elementId}.svg`];
}

/**
 * The unknown-element orb, exported for any sprite that has none of its own: the same glyph the
 * old `/images/elements/unknown.png` string constant pointed at, now hashed by Vite.
 */
export const UNKNOWN_ELEMENT_ICON: string = elementUnknownUrl;

/**
 * URL of the GT Studio logo (`src/assets/images/gt-studio.svg`), hashed by Vite. It replaced the
 * `public/GT_Team_logo.png`, which was the same square art rasterised at 3100Ã—3100.
 */
export const gtStudioLogoUrl: string = gtStudioSvgUrl;

// --- App Icon (GenÃ©rico) ---
interface AppIconProps {
  src: string;
  alt?: string;
  className?: string;
}

export const AppIcon: React.FC<AppIconProps> = ({ src, alt = '', className = '' }) => (
  <CommonImage
    src={src}
    alt={alt}
    fallbackSrc={UNKNOWN_ELEMENT_ICON}
    className={`object-contain ${className}`}
  />
);

// --- Mask Icon (shared glyph renderer) ---
interface MaskIconProps {
  className?: string;
  /** Size box classes, so an icon can default to a size relative to the text it sits in. */
  sizeClass?: string;
  /** Rotation in degrees; used when one SVG stands in for several orientations. */
  rotate?: number;
}

/**
 * Renders one of the SVGs imported above as a CSS mask, filled with `currentColor` so it
 * follows the tone of whatever renders it.
 *
 * The `src` is the Vite-resolved URL of an imported `.svg`, so production builds get hashed
 * filenames (or an inlined data URI) while a dev server keeps a dev URL â€” either way the icon
 * cannot drift from the module graph the way a hand-typed `public/` path could.
 *
 * Icons are sized in `em` by default (the `em`-based size classes beat a plain `text-*`
 * font-size; pass `h-*`/`w-*` classes to force concrete sizes).
 */
const MaskIcon: React.FC<MaskIconProps & { src: string }> = ({ src, sizeClass = 'h-[1em] w-[1em]', className = '', rotate = 0 }) => (
  <span
    aria-hidden="true"
    className={`block ${sizeClass} bg-current ${className}`}
    style={{
      // The URL must stay quoted: inlined SVG assets arrive as data URIs containing raw
      // `'` characters (the inline derives from the file, where `"` was swapped for `'`),
      // and an unquoted `url(â€¦)` token rejects them â€” the browser would drop the whole
      // declaration and the icon would render as a plain block of `bg-current`.
      maskImage: `url("${src}")`,
      WebkitMaskImage: `url("${src}")`,
      maskRepeat: 'no-repeat',
      WebkitMaskRepeat: 'no-repeat',
      maskPosition: 'center',
      WebkitMaskPosition: 'center',
      maskSize: 'contain',
      WebkitMaskSize: 'contain',
      transform: rotate ? `rotate(${rotate}deg)` : undefined,
    }}
  />
);

// --- Chevron Icons ---
interface ChevronIconProps {
  className?: string;
}

/**
 * The chevron from `src/assets/images/ui/chevron_left.svg` points left in the source art, so
 * the right variant is the same glyph rotated a half turn (and the down variant a quarter).
 */
export const ChevronLeft: React.FC<ChevronIconProps> = ({ className = '' }) => (
  <MaskIcon src={chevronLeftUrl} sizeClass="h-[1.1em] w-[1.1em]" className={className} />
);

export const ChevronRight: React.FC<ChevronIconProps> = ({ className = '' }) => (
  <MaskIcon src={chevronLeftUrl} sizeClass="h-[1.1em] w-[1.1em]" className={className} rotate={180} />
);

/** The same chevron turned down for dropdown triggers. */
export const ChevronDown: React.FC<ChevronIconProps> = ({ className = '' }) => (
  <MaskIcon src={chevronLeftUrl} sizeClass="h-[1.1em] w-[1.1em]" className={className} rotate={-90} />
);

// --- Arrow Icons ---
interface ArrowIconProps {
  className?: string;
}

/**
 * The arrow from `src/assets/images/ui/arrow_left.svg`, applied as a CSS mask and filled with
 * `currentColor` so it follows the tone of whatever renders it.
 *
 * It is sized in `em`, so the font-size of the surrounding text decides how big it is â€” pass a
 * `text-*` class to the wrapper rather than a `h-*`/`w-*` one (an arbitrary `[0.8em]` height
 * beats a plain Tailwind size, the same trap `MaskIcon` documents). The source art points left,
 * so the other directions are the same glyph rotated.
 */
export const ArrowLeft: React.FC<ArrowIconProps> = ({ className = '' }) => <MaskIcon src={arrowLeftUrl} sizeClass="h-[1.1em] w-[1.1em]" className={className} />;

export const ArrowRight: React.FC<ArrowIconProps> = ({ className = '' }) => <MaskIcon src={arrowLeftUrl} sizeClass="h-[1.1em] w-[1.1em]" className={className} rotate={180} />;

/** Used to mark a statistic a status effect has raised. */
export const ArrowUp: React.FC<ArrowIconProps> = ({ className = '' }) => <MaskIcon src={arrowLeftUrl} sizeClass="h-[1.1em] w-[1.1em]" className={className} rotate={90} />;

/** Used to mark a statistic a status effect has lowered. */
export const ArrowDown: React.FC<ArrowIconProps> = ({ className = '' }) => <MaskIcon src={arrowLeftUrl} sizeClass="h-[1.1em] w-[1.1em]" className={className} rotate={-90} />;

// --- Music Note Icon ---
interface MusicNoteIconProps {
  className?: string;
}

/**
 * Music note from `src/assets/images/ui/music_note.svg`, used by the "now playing" card.
 *
 * The file paints its own path white, so it is applied as a CSS mask by {@link MaskIcon} and
 * filled with `currentColor` instead of being embedded with `<img>`: that keeps it following the
 * accent tone of whatever renders it.
 */
export const MusicNote: React.FC<MusicNoteIconProps> = ({ className = '' }) => (
  <MaskIcon src={musicNoteUrl} sizeClass="h-[1.2em] w-[1.2em]" className={className} />
);

// --- Folder Icon ---
interface FolderIconProps {
  className?: string;
}

/**
 * Folder from `src/assets/images/ui/folder.svg`, used by the Settings header to open the
 * folder that stores `settings.json`.
 *
 * Like {@link MusicNote}, the file paints its own path white, so {@link MaskIcon} applies it as
 * a CSS mask filled with `currentColor` instead of embedding it with `<img>`: that keeps it
 * following the accent tone of whatever renders it.
 *
 * The default size is deliberately small and relative (`em`), so the icon scales with the text
 * it sits next to while staying a quiet accent rather than a second focal point. Pass a
 * `h-*`/`w-*` class to resize it for other uses.
 */
export const FolderIcon: React.FC<FolderIconProps> = ({ className = '' }) => (
  <MaskIcon src={folderUrl} sizeClass="h-[0.6em] w-[0.6em]" className={className} />
);

// --- Unknown Icon ---
interface UnknownIconProps {
  className?: string;
}

/**
 * Question mark from `src/assets/images/ui/unknown.svg`, shown wherever an entity has no
 * sprite of its own.
 *
 * Like {@link MusicNote}, the file paints its own path white, so {@link MaskIcon} applies it as
 * a CSS mask filled with `currentColor` instead of embedding it with `<img>`: that keeps it
 * following the tone of whatever renders it. Pass a `h-*`/`w-*` class to size it.
 */
export const UnknownIcon: React.FC<UnknownIconProps> = ({ className = '' }) => (
  <MaskIcon src={unknownUrl} className={className} />
);

// --- Misc UI icons (from `src/assets/images/ui/`) ---
interface MiscIconProps {
  className?: string;
}

export const AddIcon: React.FC<MiscIconProps> = ({ className = '' }) => <MaskIcon src={addUrl} className={className} />;
export const BagIcon: React.FC<MiscIconProps> = ({ className = '' }) => <MaskIcon src={bagUrl} className={className} />;
export const CheckIcon: React.FC<MiscIconProps> = ({ className = '' }) => <MaskIcon src={checkUrl} className={className} />;
export const CloseIcon: React.FC<MiscIconProps> = ({ className = '' }) => <MaskIcon src={closeUrl} className={className} />;
export const ControlIcon: React.FC<MiscIconProps> = ({ className = '' }) => <MaskIcon src={controlsUrl} className={className} />;
export const DisplayIcon: React.FC<MiscIconProps> = ({ className = '' }) => <MaskIcon src={displayUrl} className={className} />;
export const EditIcon: React.FC<MiscIconProps> = ({ className = '' }) => <MaskIcon src={editUrl} className={className} />;
export const FitIcon: React.FC<MiscIconProps> = ({ className = '' }) => <MaskIcon src={fitUrl} className={className} />;
export const GameIcon: React.FC<MiscIconProps> = ({ className = '' }) => <MaskIcon src={gameUrl} className={className} />;
export const ImportantIcon: React.FC<MiscIconProps> = ({ className = '' }) => <MaskIcon src={importantUrl} className={className} />;
export const ItemsIcon: React.FC<MiscIconProps> = ({ className = '' }) => <MaskIcon src={itemsUrl} className={className} />;
export const KeyIcon: React.FC<MiscIconProps> = ({ className = '' }) => <MaskIcon src={keyUrl} className={className} />;
export const LanguageIcon: React.FC<MiscIconProps> = ({ className = '' }) => <MaskIcon src={languageUrl} className={className} />;
export const LeaveIcon: React.FC<MiscIconProps> = ({ className = '' }) => <MaskIcon src={leaveUrl} className={className} />;
export const PersonIcon: React.FC<MiscIconProps> = ({ className = '' }) => <MaskIcon src={personUrl} className={className} />;
export const PotionsIcon: React.FC<MiscIconProps> = ({ className = '' }) => <MaskIcon src={potionsUrl} className={className} />;
export const ReloadIcon: React.FC<MiscIconProps> = ({ className = '' }) => <MaskIcon src={reloadUrl} className={className} />;
export const RemoveIcon: React.FC<MiscIconProps> = ({ className = '' }) => <MaskIcon src={removeUrl} className={className} />;
export const SelectorIcon: React.FC<MiscIconProps> = ({ className = '' }) => <MaskIcon src={selectorUrl} className={className} />;
export const SoundIcon: React.FC<MiscIconProps> = ({ className = '' }) => <MaskIcon src={soundUrl} className={className} />;
export const TrashIcon: React.FC<MiscIconProps> = ({ className = '' }) => <MaskIcon src={trashUrl} className={className} />;

// --- Element Icon ---
interface ElementIconProps {
  id: string;
  className?: string;
}

/**
 * The element's orb from `src/assets/images/combat/elements/`, hashed by Vite.
 *
 * The orb is discovered by scanning the folder (`import.meta.glob`), so an unregistered element â€”
 * or one whose SVG has not been authored yet â€” falls back to the unknown orb rather than waiting
 * for a load failure. Authoring a new element's orb needs no code change: the file name's stem
 * (`<element id>.svg`) is the id `ElementIcon` looks up.
 */
export const ElementIcon: React.FC<ElementIconProps> = ({ id, className = '' }) => (
  <CommonImage
    src={combatElementResource(id) ?? elementUnknownUrl}
    alt={id}
    fallbackSrc={elementUnknownUrl}
    className={`object-contain ${className}`}
  />
);

// --- Combat Icons ---
interface CombatIconProps {
  className?: string;
}

export const DefendIcon: React.FC<CombatIconProps> = ({ className = '' }) => <MaskIcon src={defendUrl} className={className} />;
export const RestIcon: React.FC<CombatIconProps> = ({ className = '' }) => <MaskIcon src={restUrl} className={className} />;
export const DeathIcon: React.FC<CombatIconProps> = ({ className = '' }) => <MaskIcon src={deathUrl} className={className} />;
export const WeaponIcon: React.FC<CombatIconProps> = ({ className = '' }) => <MaskIcon src={weaponsUrl} className={className} />;
export const InventoryIcon: React.FC<CombatIconProps> = ({ className = '' }) => <MaskIcon src={bagUrl} className={className} />;

/** The two-way swap glyph, worn by the `switch_line` action. */
export const ChangeIcon: React.FC<CombatIconProps> = ({ className = '' }) => <MaskIcon src={switchUrl} className={className} />;

// --- Combat Attack Type Icons ---
// The traced type glyphs applied as CSS masks, so they follow `currentColor` and sit in
// the same colour as the label beside them (`magical`, `buff`â€¦). Size is a call-site class.
export const MagicalTypeIcon: React.FC<CombatIconProps> = ({ className = '' }) => <MaskIcon src={magicalUrl} className={className} />;
export const PhysicalTypeIcon: React.FC<CombatIconProps> = ({ className = '' }) => <MaskIcon src={physicalUrl} className={className} />;
export const MeleeTypeIcon: React.FC<CombatIconProps> = ({ className = '' }) => <MaskIcon src={meleeUrl} className={className} />;
export const BuffTypeIcon: React.FC<CombatIconProps> = ({ className = '' }) => <MaskIcon src={buffUrl} className={className} />;
export const DebuffTypeIcon: React.FC<CombatIconProps> = ({ className = '' }) => <MaskIcon src={debuffUrl} className={className} />;

// --- Stat Glyphs (from `src/assets/images/ui/`) ---
// One glyph per stat, applied as a CSS mask so it follows `currentColor`.
export const StaminaIcon: React.FC<MiscIconProps> = ({ className = '' }) => <MaskIcon src={staminaUrl} className={className} />;
export const PhysicalAttackIcon: React.FC<MiscIconProps> = ({ className = '' }) => <MaskIcon src={physicalAttackUrl} className={className} />;
export const MagicalAttackIcon: React.FC<MiscIconProps> = ({ className = '' }) => <MaskIcon src={magicalAttackUrl} className={className} />;
export const PhysicalDefenseIcon: React.FC<MiscIconProps> = ({ className = '' }) => <MaskIcon src={physicalDefenseUrl} className={className} />;
export const MagicalDefenseIcon: React.FC<MiscIconProps> = ({ className = '' }) => <MaskIcon src={magicalDefenseUrl} className={className} />;

// --- Loading Component ---
interface LoadingProps {
  images?: string[];
  interval?: number;
  loadingText?: string;
  subtext?: string;
  containerClassName?: string;
  textClassName?: string;
  imageClassName?: string;
  subtextClassName?: string;
}

const DEFAULT_LOADING_IMAGES: string[] = [reloadUrl];

export const Loading: React.FC<LoadingProps> = ({
  images = DEFAULT_LOADING_IMAGES,
  interval = 500,
  loadingText,
  subtext,
  containerClassName = '',
  textClassName = '',
  imageClassName = '',
  subtextClassName = '',
}) => {
  const { t } = useTranslation('common');
  const [currentIndex, setCurrentIndex] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentIndex((prevIndex) => (prevIndex + 1) % images.length);
    }, interval);

    return () => clearInterval(timer);
  }, [images.length, interval]);

  const displayText = loadingText ? t(loadingText) : null;
  const altText = t('loading.alt');

  return (
    <div
      className={`flex flex-col items-center justify-center select-none ${containerClassName}`}
    >
      <div className="flex items-center justify-center">
        <CommonImage
          src={images[currentIndex]}
          alt={altText}
          className={`h-12 w-auto transition-all duration-75 ${imageClassName}`}
        />
      </div>

      {displayText && (
        <h1 className={`font-pixel text-lg animate-pulse ${textClassName}`}>
          {displayText}
        </h1>
      )}

      {subtext && (
        <div className={`mt-4 text-base text-center max-w-md px-4 ${subtextClassName}`}>
          {subtext}
        </div>
      )}
    </div>
  );
};
