/**
 * Settings "Live preview" dialogue pool.
 *
 * Loads `data/settings/preview_dialogues.yaml` once and normalises it into the
 * character list the preview column draws. Names are not authored in the pool:
 * each id is looked up in the character entity catalogue, so the preview speaks
 * with the same name the game gives the character. `pickSettingsPreviewDialogue`
 * answers the screen's opening question: one character at random, one of their
 * dialogues at random. A malformed entry is dropped rather than leaked into the
 * bubble.
 */

import * as yaml from 'js-yaml';
import type { PreviewCharacter, PreviewDialogue, PreviewSegment, SettingsPreviewSelection } from '@/types/SettingsPreviewType';
import { asRecord, readString } from '@/utils/combatUtils';

// Vite's `import.meta.glob` needs a literal pattern. `eager` + `?raw` keeps the
// pool readable synchronously, the same contract as the market catalogue.
const previewModules = import.meta.glob(
    '../data/settings/preview_dialogues.yaml',
    { query: '?raw', import: 'default', eager: true },
) as Record<string, string>;

// The entity catalogue is read the same eager way just for the display name; the
// full CharacterData stays with entityService, which loads it asynchronously.
const characterModules = import.meta.glob(
    '../data/entities/characters/*.yaml',
    { query: '?raw', import: 'default', eager: true },
) as Record<string, string>;

let charactersCache: PreviewCharacter[] | null = null;
let namesByEntityId: Map<string, string> | null = null;

/** Reads `name` from every character entity file once, keyed by file name (= id). */
function characterDisplayName(characterId: string): string {
    if (!namesByEntityId) {
        namesByEntityId = new Map();
        for (const [path, source] of Object.entries(characterModules)) {
            const fileId = (path.split('/').pop() ?? '').replace(/\.yaml(\?raw)?$/, '');
            if (!fileId || namesByEntityId.has(fileId)) continue;
            try {
                const name = readString(asRecord(yaml.load(source))?.name);
                if (name) namesByEntityId.set(fileId, name);
            } catch {
                // A malformed entity file leaves the preview id as the name.
            }
        }
    }

    return namesByEntityId.get(characterId) ?? characterId;
}

/** Reads one beat of a segment: its expression and its non-empty copy. */
function normalizeSegment(raw: unknown): PreviewSegment | null {
    const record = asRecord(raw);
    if (!record || !Array.isArray(record.lines)) return null;

    const lines = record.lines
        .map((line) => readString(line))
        .filter((line) => line.length > 0);
    if (lines.length === 0) return null;

    // An absent or blank expression still plays: the resting sprite stands in.
    // The same emotion may repeat across beats — nothing here merges or dedupes.
    const emotion = readString(record.emotion) || 'neutral';
    return { emotion, lines };
}

/** Reads one dialogue, dropping it when no segment survives. */
function normalizeDialogue(raw: unknown): PreviewDialogue | null {
    const record = asRecord(raw);
    if (!record) return null;

    const id = readString(record.id);
    if (!id || !Array.isArray(record.segments)) return null;

    const segments = record.segments
        .map(normalizeSegment)
        .filter((segment): segment is PreviewSegment => segment !== null);
    return segments.length > 0 ? { id, segments } : null;
}

/** Reads one character, dropping it when no dialogue survives. */
function normalizeCharacter(raw: unknown): PreviewCharacter | null {
    const record = asRecord(raw);
    if (!record) return null;

    const id = readString(record.id);
    if (!id || !Array.isArray(record.dialogues)) return null;

    const dialogues = record.dialogues
        .map(normalizeDialogue)
        .filter((dialogue): dialogue is PreviewDialogue => dialogue !== null);
    if (dialogues.length === 0) return null;

    // The pool names no one: the entity catalogue answers the display name.
    return { id, name: characterDisplayName(id), dialogues };
}

/** Parses the authored pool file, or `null` when it cannot be read. */
function parsePool(source: string): PreviewCharacter[] | null {
    try {
        const file = asRecord(yaml.load(source));
        if (!file || !Array.isArray(file.characters)) return null;

        return file.characters
            .map(normalizeCharacter)
            .filter((character): character is PreviewCharacter => character !== null);
    } catch (error) {
        console.error('Failed to parse the settings preview dialogue pool:', error);
        return null;
    }
}

/** Loads and caches the preview pool (empty when the file is missing or broken). */
export function loadSettingsPreviewCharacters(): PreviewCharacter[] {
    if (charactersCache) return charactersCache;

    for (const source of Object.values(previewModules)) {
        const parsed = parsePool(source);
        if (parsed) {
            charactersCache = parsed;
            return charactersCache;
        }
    }

    charactersCache = [];
    return charactersCache;
}

/** Clears the pool and entity-name caches (tests, development reloads). */
export function clearSettingsPreviewCache(): void {
    charactersCache = null;
    namesByEntityId = null;
}

/**
 * Picks one character at random and one of its dialogues at random.
 *
 * `rng` is injectable so tests (or a seeded future caller) decide the draw;
 * returns `null` when the pool is empty, leaving the caller a fallback.
 */
export function pickSettingsPreviewDialogue(rng: () => number = Math.random): SettingsPreviewSelection | null {
    const characters = loadSettingsPreviewCharacters();
    if (characters.length === 0) return null;

    const character = characters[Math.floor(rng() * characters.length)];
    const dialogue = character.dialogues[Math.floor(rng() * character.dialogues.length)];
    if (!character || !dialogue) return null;

    return { character, dialogue };
}
