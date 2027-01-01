import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import CommonButton from '@/components/common/CommonButton';
import CommonLoadingScreen from '@/components/common/CommonLoadingScreen';
import AutosaveIndicator from '@/components/game/AutosaveIndicator';
import { CombatEncounter } from '@/components/game/combat/CombatEncounter';
import { PauseMenu } from '@/components/game/PauseMenu';
import { PAGE_FADE_TRANSITION } from '@/constants/AnimationConstants';
import {
    SURVIVAL_ARTHUR_UID,
    SURVIVAL_CHARACTER_ID,
    SURVIVAL_MARKET_SAVE_DEBOUNCE_MS,
    SURVIVAL_XP_MULTIPLIER,
} from '@/constants/SurvivalConstants';
import { stopAllAudio } from '@/controllers/audioController';
import { fetchCombatInventory } from '@/controllers/combatController';
import { fetchAllCharacters, fetchAllMobs } from '@/controllers/entityController';
import { getAttackList } from '@/services/attackContentService';
import { createSeededCombatRandom } from '@/services/combat/ai/training/seededRandom';
import { loadUnitBlueprint } from '@/services/combat/unitBlueprint';
import { resolveUnitSprite } from '@/services/combatSpriteService';
import { getElementDamageIndexService } from '@/services/elementService';
import { getAllEntitySpriteUrls } from '@/services/entityImageService';
import { loadItemCatalogue } from '@/services/inventory/itemService';
import { unloadSessionContent } from '@/services/sessionContentService';
import { preloadSkillTreeLayouts } from '@/services/skillTreeLayoutService';
import { preloadSpriteUrls } from '@/services/spriteCacheService';
import { loadSurvivalArenas } from '@/services/survival/arenaService';
import { loadSurvivalMarket } from '@/services/survival/marketService';
import { loadSurvivalWaves } from '@/services/survival/waveService';
import type { SaveData } from '@/services/saveService';
import { runStagedLoad, StagedLoadCancelledError, yieldToMainThread, type StagedLoadProgress } from '@/utils/loadingUtils';
import {
    chooseProtagonistElements,
    equipProtagonistSkill,
    learnProtagonistSkill,
    pickVetusBookDrop,
    unequipProtagonistSkill,
    upgradeProtagonistSkill,
    type ProtagonistSkillError,
} from '@/services/protagonistService';
import {
    defeatedEnemyExperience,
    gainExperience,
    improveStat,
    progressionStatOverlay,
    progressionUpgradeCount,
} from '@/services/progressionService';
import type { PlayerStatKey } from '@/types/ProgressionType';
import type { PublicAttack } from '@/types/AttackDataType';
import type { BaseStats, CharacterData, MobData } from '@/types/EntityDataType';
import type { EntityInventoryState } from '@/types/InventoryType';
import type {
    CombatEncounter as CombatEncounterData,
    CombatOutcome,
    CombatState,
    CombatStats,
} from '@/types/CombatType';
import type { SurvivalArenaOffer, SurvivalLine, SurvivalRun } from '@/types/SurvivalType';
import { useControlListener } from '@/context/GameContext';
import { SettingsScreen } from '../SettingsScreen';
import { rollSurvivalArenaOffers } from './arenaModel';
import { SurvivalArenaChoice, resolveArenaBackgroundUrl } from './SurvivalArenaChoice';
import { SurvivalDefeat, type SurvivalDefeatSummary } from './SurvivalDefeat';
import { SurvivalElementChoice } from './SurvivalElementChoice';
import { SurvivalMarket } from './SurvivalMarket';
import { SurvivalPackReveal } from './SurvivalPackReveal';
import { SurvivalVictory, type SurvivalVictorySummary } from './SurvivalVictory';
import {
    buySurvivalItem,
    canSkipSurvivalRound,
    countGoldCoins,
    createSurvivalEncounter,
    dropSurvivalItem,
    isSurvivalArthur,
    isSurvivalOfferPurchased,
    markSurvivalOfferPurchased,
    openSurvivalPack,
    raiseSurvivalMaxHp,
    resolveSurvivalDefeatSave,
    resolveSurvivalVictory,
    restSurvivalMembers,
    rollSurvivalArthurStats,
    sellSurvivalEntity,
    sellSurvivalItem,
    setSurvivalTeamSlot,
    skipSurvivalRound,
    survivalAmmoInventories,
    survivalArenaEconomy,
    survivalMaxHp,
    survivalPackPool,
    survivalRecruitStatOverlay,
    survivalRoundHour,
    survivalRoundKind,
    survivalRosterHealth,
    survivalRoundReward,
    survivalShopStock,
    survivalTeamHealth,
    survivalVictoryIncome,
    upgradeSurvivalRecruit,
    type SurvivalMarketOffer,
} from './survivalModel';
import {
    survivalRevealDisplay,
    type SurvivalRevealDisplay,
} from './survivalPresentation';
import { getSurvivalSkillTreeVisibleSets } from './survivalSkillTreeModel';

interface SurvivalRunScreenProps {
    save: SaveData;
    onSave: (data: SaveData) => Promise<void>;
    /** Leaves the run for the title menu, used by Pause → Exit and the defeat screen. */
    onQuit: () => void;
}

type SurvivalPhase = 'market' | 'combat' | 'victory' | 'defeat' | 'arenaChoice';

/** How a persisted record reaches disk: immediately or after market coalescing. */
type PersistMode = 'immediate' | 'debounced';

/** Copy shown on the loading screen while one preparation stage runs. */
const LOAD_STAGE_LABEL_KEYS: Record<string, string> = {
    entities: 'survival.loadingStages.entities',
    skills: 'survival.loadingStages.skills',
    market: 'survival.loadingStages.market',
    ammo: 'survival.loadingStages.ammo',
    units: 'survival.loadingStages.units',
    sprites: 'survival.loadingStages.sprites',
    trees: 'survival.loadingStages.trees',
};

/**
 * Survival Mode: fight a wave, return to the marketplace, fight the next one.
 *
 * The screen owns only navigation and persistence. The wave composition lives
 * in `survivalModel`, the fight itself in `CombatEncounter`; the save is written
 * after every decision that changes the run (heal, start, victory, defeat).
 *
 * The first round has no marketplace: opening a fresh run drops the player
 * straight into the fight, and the market appears only after a wave has been
 * cleared.
 */
export function SurvivalRunScreen({ save, onSave, onQuit }: SurvivalRunScreenProps) {
    const { t } = useTranslation(['survival', 'common']);
    const [record, setRecord] = useState(save);
    const [phase, setPhase] = useState<SurvivalPhase>(() => (
        save.survival.pendingArenaChoice ? 'arenaChoice' : 'market'
    ));
    const [pauseOpen, setPauseOpen] = useState(false);
    const [settingsOpen, setSettingsOpen] = useState(false);
    /** Whether the open Settings sheet was reached through Pause → Options. */
    const settingsFromPause = useRef(false);
    const [encounter, setEncounter] = useState<CombatEncounterData | null>(null);
    const [summary, setSummary] = useState<SurvivalDefeatSummary | null>(null);
    const [victory, setVictory] = useState<SurvivalVictorySummary | null>(null);
    // Every mob in the catalogue; entities without sprites still stand in the
    // arena through the unknown-entity fallback image.
    const [allMobs, setAllMobs] = useState<MobData[] | null>(null);
    const waveMobs = allMobs;
    const [characters, setCharacters] = useState<CharacterData[] | null>(null);
    const [allAttacks, setAllAttacks] = useState<PublicAttack[] | null>(null);
    const [recruitInventories, setRecruitInventories] = useState<Record<string, EntityInventoryState> | null>(null);
    const [arthurBaseStats, setArthurBaseStats] = useState<BaseStats | null>(null);
    const [packReveal, setPackReveal] = useState<SurvivalRevealDisplay | null>(null);
    // The first-round launch must happen once, even across the state updates it causes.
    const autoStarted = useRef(false);
    /** Guards the pack against a double click paying twice. */
    const packOpening = useRef(false);
    /** Enemies authored into the current wave, fixed before any split can add units. */
    const waveEnemiesPlaced = useRef(0);
    /** Latest run record, readable by the playtime checkpoint without a render. */
    const recordRef = useRef(record);
    /** Latest parent save callback, so the checkpoint never closes over a stale one. */
    const onSaveRef = useRef(onSave);
    /** Moment the previous playtime checkpoint was stamped. */
    const lastTickRef = useRef(Date.now());
    /** Current preparation stage, shown on the loading screen. */
    const [loadProgress, setLoadProgress] = useState<StagedLoadProgress | null>(null);
    const [loadFailed, setLoadFailed] = useState(false);
    /** Non-null while the run is saving and unloading for the title screen. */
    const [leavingStage, setLeavingStage] = useState<'saving' | 'unloading' | null>(null);
    const leavingRef = useRef(false);
    /** Serialises writes so a later save can never be overtaken by an older one. */
    const saveChainRef = useRef<Promise<void>>(Promise.resolve());
    /** Pending coalesced save from market actions. */
    const marketSaveTimerRef = useRef<number | null>(null);
    /** Whether a save is in flight, shown by the corner autosave indicator. */
    const [saving, setSaving] = useState(false);
    const pendingSavesRef = useRef(0);
    const savingHideTimerRef = useRef<number | null>(null);
    const mountedRef = useRef(true);

    const run = record.survival;

    // Prepares the chronicle in visible stages behind the loading screen so the
    // browser can paint between them. Stale session caches are released first;
    // the unmount cleanup releases the ones this run loaded.
    useEffect(() => {
        let active = true;
        const controller = new AbortController();

        void (async () => {
            unloadSessionContent();
            try {
                let loadedCharacters: CharacterData[] = [];
                let loadedMobs: MobData[] = [];
                let loadedAttacks: PublicAttack[] = [];
                let loadedAmmo: Record<string, EntityInventoryState> = {};

                await runStagedLoad(
                    [
                        {
                            id: 'entities',
                            run: async () => {
                                const [mobs, characters] = await Promise.all([
                                    fetchAllMobs(),
                                    fetchAllCharacters(),
                                ]);
                                loadedMobs = mobs;
                                loadedCharacters = characters;
                            },
                        },
                        {
                            id: 'skills',
                            run: async () => {
                                loadedAttacks = await getAttackList().catch(() => []);
                            },
                        },
                        {
                            id: 'market',
                            run: () => {
                                loadItemCatalogue();
                                loadSurvivalMarket();
                                loadSurvivalWaves();
                                loadSurvivalArenas();
                            },
                        },
                        {
                            id: 'ammo',
                            run: async () => {
                                loadedAmmo = await survivalAmmoInventories(
                                    loadedCharacters,
                                    loadedMobs,
                                );
                            },
                        },
                        {
                            id: 'units',
                            run: async () => {
                                await getElementDamageIndexService();
                                const entities = [
                                    ...loadedCharacters.map((character) => ({
                                        id: character.id,
                                        type: 'character' as const,
                                    })),
                                    ...loadedMobs.map((mob) => ({
                                        id: mob.id,
                                        type: 'mob' as const,
                                    })),
                                ];
                                // Resolve the combat blueprints in small batches so the
                                // loading glyph keeps animating through the heaviest stage.
                                for (let index = 0; index < entities.length; index += 8) {
                                    const batch = entities.slice(index, index + 8);
                                    await Promise.all(batch.map((entity) => (
                                        loadUnitBlueprint(entity.id, entity.type)
                                    )));
                                    await yieldToMainThread();
                                }
                            },
                        },
                        {
                            id: 'sprites',
                            run: async () => {
                                await preloadSpriteUrls(getAllEntitySpriteUrls(), {
                                    signal: controller.signal,
                                });
                            },
                        },
                        {
                            id: 'trees',
                            run: async () => {
                                const visibleSets = getSurvivalSkillTreeVisibleSets(
                                    loadedAttacks,
                                    save.protagonist,
                                    save.survival.inventory,
                                );
                                await preloadSkillTreeLayouts(visibleSets, {
                                    signal: controller.signal,
                                });
                            },
                        },
                    ],
                    {
                        signal: controller.signal,
                        onStageStart: (progress) => {
                            if (active) setLoadProgress(progress);
                        },
                    },
                );

                if (!active) return;
                setAllMobs(loadedMobs);
                setCharacters(loadedCharacters);
                setAllAttacks(loadedAttacks);
                setRecruitInventories(loadedAmmo);
                const arthur = loadedCharacters.find((character) => character.id === SURVIVAL_CHARACTER_ID);
                setArthurBaseStats(arthur ? arthur.base_stats : null);
            } catch (error) {
                if (error instanceof StagedLoadCancelledError || !active) return;
                console.error('Failed to prepare Survival data:', error);
                setLoadFailed(true);
            }
        })();

        return () => {
            active = false;
            controller.abort();
            unloadSessionContent();
        };
    }, []);

    useEffect(() => {
        onSaveRef.current = onSave;
    }, [onSave]);

    const queueSave = useCallback((data: SaveData): Promise<void> => {
        pendingSavesRef.current += 1;
        if (mountedRef.current && !leavingRef.current) {
            setSaving(true);
        }
        if (savingHideTimerRef.current !== null) {
            window.clearTimeout(savingHideTimerRef.current);
            savingHideTimerRef.current = null;
        }

        const next = saveChainRef.current.then(() => onSaveRef.current(data));
        saveChainRef.current = next.catch(() => {});
        const settle = () => {
            pendingSavesRef.current = Math.max(0, pendingSavesRef.current - 1);
            if (pendingSavesRef.current > 0) return;
            if (!mountedRef.current || leavingRef.current) return;
            savingHideTimerRef.current = window.setTimeout(() => {
                savingHideTimerRef.current = null;
                if (mountedRef.current && pendingSavesRef.current === 0) setSaving(false);
            }, 600);
        };
        next.then(settle, settle);
        return next;
    }, []);

    const cancelScheduledSave = useCallback(() => {
        if (marketSaveTimerRef.current !== null) {
            window.clearTimeout(marketSaveTimerRef.current);
            marketSaveTimerRef.current = null;
        }
    }, []);

    const scheduleMarketSave = useCallback(() => {
        cancelScheduledSave();
        marketSaveTimerRef.current = window.setTimeout(() => {
            marketSaveTimerRef.current = null;
            if (!mountedRef.current) return;
            void queueSave(recordRef.current);
        }, SURVIVAL_MARKET_SAVE_DEBOUNCE_MS);
    }, [cancelScheduledSave, queueSave]);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            if (savingHideTimerRef.current !== null) {
                window.clearTimeout(savingHideTimerRef.current);
            }
            if (leavingRef.current) return;

            const hadScheduledSave = marketSaveTimerRef.current !== null;
            cancelScheduledSave();
            const now = Date.now();
            const elapsed = Math.max(0, now - lastTickRef.current);
            if (!hadScheduledSave && elapsed <= 0) return;

            lastTickRef.current = now;
            const current = recordRef.current;
            const stamped: SaveData = elapsed > 0
                ? { ...current, playtimeMs: current.playtimeMs + elapsed }
                : current;
            recordRef.current = stamped;
            void queueSave(stamped);
        };
    }, [cancelScheduledSave, queueSave]);

    const persist = useCallback(async (
        next: SaveData,
        mode: PersistMode = 'debounced',
    ) => {
        const now = Date.now();
        const elapsed = Math.max(0, now - lastTickRef.current);
        lastTickRef.current = now;

        const previous = recordRef.current;
        const stamped: SaveData = {
            ...next,
            playtimeMs: Math.max(previous.playtimeMs, next.playtimeMs) + elapsed,
        };
        recordRef.current = stamped;
        if (!leavingRef.current) setRecord(stamped);

        if (mode === 'immediate') {
            cancelScheduledSave();
            await queueSave(stamped);
            return;
        }
        scheduleMarketSave();
    }, [cancelScheduledSave, queueSave, scheduleMarketSave]);

    const flushOnExit = useCallback(async (): Promise<void> => {
        cancelScheduledSave();
        const now = Date.now();
        const elapsed = Math.max(0, now - lastTickRef.current);
        lastTickRef.current = now;
        const current = recordRef.current;
        const stamped: SaveData = elapsed > 0
            ? { ...current, playtimeMs: current.playtimeMs + elapsed }
            : current;
        recordRef.current = stamped;
        if (elapsed > 0 && !leavingRef.current) setRecord(stamped);
        await queueSave(stamped);
    }, [cancelScheduledSave, queueSave]);

    // Arthur begins every chronicle weakened; the roll is derived from the save
    // seed, so it is stable across reloads and differs between saves.
    const rolledArthurBaseStats = useMemo(
        () => (arthurBaseStats ? rollSurvivalArthurStats(arthurBaseStats, record.seed) : null),
        [arthurBaseStats, record.seed],
    );

    // Stat upgrades travel with Arthur into the arena but the health pool also
    // lives on the run, so the camp bar survives between waves. The overlay
    // carries the whole stat block, not only the delta.
    const characterStats = useMemo(
        () => (rolledArthurBaseStats
            ? progressionStatOverlay(
                rolledArthurBaseStats,
                record.progression.statBonuses,
                1,
            )
            : {}),
        [rolledArthurBaseStats, record.progression.statBonuses],
    );
    const recruitStats = useMemo(() => {
        const overlays: Record<string, Partial<CombatStats>> = {};
        for (const entry of run.roster) {
            if (isSurvivalArthur(entry.entityType, entry.entityId)) continue;
            const upgrades = entry.upgrades ?? 0;
            if (upgrades <= 0) continue;
            const entity = entry.entityType === 'character'
                ? characters?.find((character) => character.id === entry.entityId)
                : allMobs?.find((mob) => mob.id === entry.entityId);
            if (!entity) continue;
            overlays[entry.uid] = survivalRecruitStatOverlay(entity.base_stats, upgrades);
        }
        return overlays;
    }, [run.roster, characters, allMobs]);
    const recruitMaxHp = useMemo(() => {
        const maximums: Record<string, number> = {};
        for (const entry of run.roster) {
            if (isSurvivalArthur(entry.entityType, entry.entityId)) continue;
            const entity = entry.entityType === 'character'
                ? characters?.find((character) => character.id === entry.entityId)
                : allMobs?.find((mob) => mob.id === entry.entityId);
            if (!entity) continue;
            const overlay = survivalRecruitStatOverlay(entity.base_stats, entry.upgrades ?? 0);
            if (typeof overlay.maxHp === 'number' && overlay.maxHp > 0) {
                maximums[entry.uid] = Math.max(1, Math.round(overlay.maxHp));
            }
        }
        return maximums;
    }, [run.roster, characters, allMobs]);
    const baseMaxHp = typeof characterStats.maxHp === 'number'
        ? characterStats.maxHp
        : (rolledArthurBaseStats?.hp ?? 0);
    const maxHp = survivalMaxHp(run, Math.max(1, baseMaxHp));
    const teamHealth = useMemo(
        () => survivalTeamHealth(run, maxHp, recruitMaxHp),
        [run, maxHp, recruitMaxHp],
    );
    const rosterHealth = useMemo(
        () => survivalRosterHealth(run, maxHp, recruitMaxHp),
        [run, maxHp, recruitMaxHp],
    );
    const ready = rolledArthurBaseStats !== null
        && allMobs !== null
        && waveMobs !== null
        && waveMobs.length > 0
        && characters !== null
        && recruitInventories !== null;
    const bossCharacters = useMemo(
        () => (characters ?? []).filter((character) => character.id !== SURVIVAL_CHARACTER_ID),
        [characters],
    );
    const packPool = useMemo(
        () => survivalPackPool(characters ?? [], allMobs ?? []),
        [characters, allMobs],
    );
    const market = useMemo(() => loadSurvivalMarket(), []);
    const waves = useMemo(() => loadSurvivalWaves(), []);
    const arenas = useMemo(() => loadSurvivalArenas(), []);
    const catalogue = useMemo(() => [...loadItemCatalogue().values()], []);
    const arenaEconomy = useMemo(
        () => survivalArenaEconomy(run, arenas),
        [run, arenas],
    );
    const rarityWeights = arenaEconomy.economy.rarityWeights ?? waves.rarityWeights;
    // The shelf is derived from the save seed, the round and the arena, so it
    // changes only when the run advances — never between two renders of the
    // same visit.
    const shopStock = useMemo(
        () => survivalShopStock(
            run.round,
            market,
            catalogue,
            packPool,
            `${record.seed}:arena-${run.arenaId}:caveat-${run.arenaCaveatId ?? 'none'}`,
            rarityWeights,
        ),
        [
            run.round,
            run.arenaId,
            run.arenaCaveatId,
            market,
            catalogue,
            packPool,
            record.seed,
            rarityWeights,
        ],
    );

    // One stream per wave: reloading the same round restarts the same fight
    // instead of rerolling its misses and crits.
    const combatStartOptions = useMemo(() => ({
        difficulty: record.difficulty,
        persistInventories: false,
        hour: survivalRoundHour(run.round),
        random: createSeededCombatRandom(`survival-combat:${record.seed}:${run.round}`),
    }), [record.difficulty, record.seed, run.round]);

    const buyOffer = useCallback((offer: SurvivalMarketOffer) => {
        if (isSurvivalOfferPurchased(run, offer.key)) return;

        if (offer.kind === 'item') {
            const nextRun = buySurvivalItem(run, offer.item, offer.price);
            if (nextRun === run) return;
            void persist({
                ...record,
                survival: markSurvivalOfferPurchased(nextRun, offer.key),
            });
            return;
        }

        if (packOpening.current || packReveal || !characters || !allMobs) return;

        const result = openSurvivalPack(
            run,
            offer.pack,
            packPool,
            catalogue,
            createSeededCombatRandom(`survival-pack:${record.seed}:${offer.pack.id}:${run.packPulls}`),
        );
        if (!result) return;

        const display = survivalRevealDisplay(result.prize, characters, allMobs);
        if (!display) return;

        packOpening.current = true;
        setPackReveal(display);
        void persist({
            ...record,
            survival: markSurvivalOfferPurchased(result.run, offer.key),
        });
    }, [
        run,
        record,
        packPool,
        catalogue,
        packReveal,
        characters,
        allMobs,
        persist,
    ]);

    const closePackReveal = useCallback(() => {
        packOpening.current = false;
        setPackReveal(null);
    }, []);

    const setTeamSlot = useCallback((uid: string, line: SurvivalLine | null, index?: number) => {
        const nextRun = setSurvivalTeamSlot(run, uid, line, index);
        if (nextRun === run) return;
        void persist({ ...record, survival: nextRun });
    }, [run, record, persist]);

    const sellEntity = useCallback((uid: string, price: number) => {
        const nextRun = sellSurvivalEntity(run, uid, price);
        if (nextRun === run) return;
        void persist({ ...record, survival: nextRun });
    }, [run, record, persist]);

    const upgradeRecruit = useCallback((uid: string) => {
        const nextRun = upgradeSurvivalRecruit(run, uid);
        if (nextRun === run) return;
        void persist({ ...record, survival: nextRun });
    }, [run, record, persist]);

    const sellItem = useCallback((itemId: string, price: number) => {
        const nextRun = sellSurvivalItem(run, itemId, price);
        if (nextRun === run) return;
        void persist({ ...record, survival: nextRun });
    }, [run, record, persist]);

    const dropItem = useCallback((itemId: string) => {
        const nextRun = dropSurvivalItem(run, itemId);
        if (nextRun === run) return;
        void persist({ ...record, survival: nextRun });
    }, [run, record, persist]);

    /** Applies the arena picked at a boss milestone and returns to the market. */
    const chooseArena = useCallback((offer: SurvivalArenaOffer) => {
        const current = recordRef.current;
        const nextRun: SurvivalRun = {
            ...current.survival,
            arenaId: offer.arenaId,
            arenaCaveatId: offer.caveatId ? offer.caveatId : null,
            pendingArenaChoice: null,
        };
        void persist({ ...current, survival: nextRun }, 'immediate');
        setPhase('market');
    }, [persist]);

    const improveCharacterStat = useCallback((stat: PlayerStatKey) => {
        if (!rolledArthurBaseStats) return;
        const improvement = improveStat(record.progression, stat, rolledArthurBaseStats);
        if (!improvement.improved) return;

        // The health pool is also carried on the run, so a health upgrade has
        // to raise the camp maximum and the current health, not only the unit.
        const oldMaxHp = progressionStatOverlay(
            rolledArthurBaseStats,
            record.progression.statBonuses,
            1,
        ).maxHp ?? rolledArthurBaseStats.hp;
        const newMaxHp = progressionStatOverlay(
            rolledArthurBaseStats,
            improvement.progression.statBonuses,
            1,
        ).maxHp ?? rolledArthurBaseStats.hp;
        const nextRun = raiseSurvivalMaxHp(
            run,
            newMaxHp - oldMaxHp,
            Math.max(1, oldMaxHp),
        );

        void persist({
            ...record,
            progression: improvement.progression,
            survival: nextRun,
        });
    }, [record, run, rolledArthurBaseStats, persist]);

    const learnSkill = useCallback(async (skillId: string): Promise<ProtagonistSkillError | null> => {
        const current = recordRef.current;
        const result = await learnProtagonistSkill(
            current.protagonist,
            current.progression,
            skillId,
            current.survival.inventory,
        );
        if (!result.ok) return result.error ?? 'unknown_skill';

        // Learning a skill reveals its children, so warm the next visible tree
        // before the updated protagonist swaps the map in.
        if (allAttacks && allAttacks.length > 0) {
            const visibleSets = getSurvivalSkillTreeVisibleSets(
                allAttacks,
                result.protagonist,
                result.inventory,
            );
            await preloadSkillTreeLayouts(visibleSets);
        }

        await persist({
            ...current,
            protagonist: result.protagonist,
            progression: result.progression,
            survival: { ...current.survival, inventory: result.inventory },
        }, 'immediate');
        return null;
    }, [allAttacks, persist]);

    const upgradeSkill = useCallback(async (skillId: string): Promise<ProtagonistSkillError | null> => {
        const current = recordRef.current;
        const result = await upgradeProtagonistSkill(
            current.protagonist,
            current.progression,
            skillId,
        );
        if (!result.ok) return result.error ?? 'unknown_skill';

        await persist({
            ...current,
            protagonist: result.protagonist,
            progression: result.progression,
        }, 'immediate');
        return null;
    }, [persist]);

    const equipSkill = useCallback((skillId: string, slotIndex: number) => {
        const current = recordRef.current;
        const protagonist = equipProtagonistSkill(current.protagonist, skillId, slotIndex);
        if (protagonist === current.protagonist) return;
        void persist({ ...current, protagonist });
    }, [persist]);

    const chooseElements = useCallback((elements: [string | null, string | null]) => {
        const current = recordRef.current;
        const protagonist = chooseProtagonistElements(current.protagonist, elements);
        if (!protagonist) return;
        void persist({ ...current, protagonist }, 'immediate');
    }, [persist]);

    const unequipSkill = useCallback((slotIndex: number) => {
        const current = recordRef.current;
        const protagonist = unequipProtagonistSkill(current.protagonist, slotIndex);
        if (protagonist === current.protagonist) return;
        void persist({ ...current, protagonist });
    }, [persist]);

    const startRound = useCallback(() => {
        if (!ready || !waveMobs) return;

        const nextRun: SurvivalRun = {
            ...run,
            maxHp: run.maxHp > 0 ? run.maxHp : maxHp,
            active: true,
        };
        if (canSkipSurvivalRound(nextRun)) {
            const skipped = skipSurvivalRound(nextRun, {
                arthurMaxHp: maxHp,
                memberMaxHp: recruitMaxHp,
            });
            setSummary(null);
            setVictory(null);
            void persist({ ...record, survival: skipped }, 'immediate');
            return;
        }
        if (nextRun.team.length === 0) return;
        const nextRecord: SaveData = { ...record, survival: nextRun };

        setSummary(null);
        setVictory(null);
        const kind = survivalRoundKind(nextRun.round);
        const arenaLabel = t(arenaEconomy.arena.nameKey);
        const kindLabel = kind === 'boss'
            ? t('survival.bossArena')
            : kind === 'miniBoss'
                ? t('survival.miniBossArena')
                : t('survival.arena');
        const arenaName = kind === 'normal'
            ? arenaLabel
            : `${kindLabel} · ${arenaLabel}`;
        const nextEncounter = createSurvivalEncounter({
            round: nextRun.round,
            run: nextRun,
            mobs: waveMobs,
            name: arenaName,
            characterStats,
            protagonist: record.protagonist,
            recruitStats,
            recruitInventories: recruitInventories ?? undefined,
            characters: bossCharacters,
            allyControl: record.allyControl,
            difficulty: record.difficulty,
            teamProgress: progressionUpgradeCount(record.progression),
            arena: arenaEconomy.arena,
            caveat: arenaEconomy.caveat,
            random: createSeededCombatRandom(`survival-wave:${record.seed}:${nextRun.round}`),
        });
        waveEnemiesPlaced.current = nextEncounter.enemies.length;
        setEncounter(nextEncounter);
        setPhase('combat');
        void persist(nextRecord, 'immediate');
    }, [
        ready,
        waveMobs,
        run,
        maxHp,
        recruitMaxHp,
        characterStats,
        recruitStats,
        recruitInventories,
        bossCharacters,
        record,
        arenaEconomy,
        t,
        persist,
    ]);

    // A fresh run opens directly on round 1 — after the element choice — and
    // later rounds open on the market.
    useEffect(() => {
        if (
            autoStarted.current
            || !ready
            || phase !== 'market'
            || run.round !== 1
            || run.pendingArenaChoice
            || !record.protagonist.elementsChosen
        ) return;
        autoStarted.current = true;
        startRound();
    }, [ready, phase, run.round, run.pendingArenaChoice, record.protagonist.elementsChosen, startRound]);

    const rest = (uids: string[]) => {
        const next = restSurvivalMembers(run, uids, maxHp, recruitMaxHp);
        if (next === run) return;
        void persist({ ...record, survival: next });
    };

    const finishRound = (outcome: CombatOutcome, state: CombatState) => {
        // The authored roster, not `state.units`: a slime that split added units
        // that must not be paid for again.
        const enemiesPlaced = waveEnemiesPlaced.current;
        setEncounter(null);

        // Arthur's fall ends the run even when the recruits finish the wave:
        // the run's health, bag and progression belong to him alone. An Arthur
        // resting this round is absent from combat by design, not fallen.
        const arthur = state.units.find((unit) => (
            unit.side === 'allies' && unit.entityId === SURVIVAL_CHARACTER_ID
        ));
        const arthurResting = (run.resting ?? []).includes(SURVIVAL_ARTHUR_UID);
        const arthurFell = arthur
            ? arthur.currentHp <= 0 || (arthur.status !== undefined && arthur.status !== 'alive')
            : !arthurResting;

        if (outcome === 'victory' && !arthurFell) {
            // The party shares one combat inventory, so the remaining bag has to
            // be read back before the session is closed. Only what the run bag
            // already held is kept: the recruits' per-match ammo lives in the
            // same pool but is granted fresh every wave, so carrying its
            // leftovers would pile up in the saved bag.
            const inventoryUnit = arthur
                ?? state.units.find((unit) => unit.side === 'allies');
            const carried = inventoryUnit
                ? fetchCombatInventory(state.sessionId, inventoryUnit.id)
                : null;
            const inventory = carried?.ok
                ? Object.fromEntries(
                    carried.data
                        .filter((entry) => entry.quantity > 0 && entry.itemId in run.inventory)
                        .map((entry) => [entry.itemId, entry.quantity]),
                )
                : undefined;

            const vetusBookDropId = allAttacks && record.protagonist
                ? pickVetusBookDrop(
                    record.protagonist,
                    allAttacks,
                    createSeededCombatRandom(`survival-boss-book:${record.seed}:${run.round}`),
                )
                : null;
            const resolvedRun = resolveSurvivalVictory(
                run,
                state,
                run.round,
                inventory,
                enemiesPlaced,
                vetusBookDropId,
                arenaEconomy.economy.coinMultiplier ?? 1,
                {
                    arthurMaxHp: maxHp,
                    memberMaxHp: recruitMaxHp,
                },
            );
            const nextRun: SurvivalRun = survivalRoundKind(run.round) === 'boss'
                ? {
                    ...resolvedRun,
                    pendingArenaChoice: {
                        options: rollSurvivalArenaOffers(
                            run.arenaId,
                            arenas,
                            run.round,
                            `${record.seed}:arena-choice:${run.round}`,
                        ),
                        bossRound: run.round,
                    },
                }
                : { ...resolvedRun, pendingArenaChoice: null };
            const gain = gainExperience(
                record.progression,
                defeatedEnemyExperience(state) * SURVIVAL_XP_MULTIPLIER,
            );
            setVictory({
                round: run.round,
                roundKind: survivalRoundKind(run.round),
                defeated: enemiesPlaced,
                loot: countGoldCoins(state),
                income: survivalVictoryIncome(enemiesPlaced),
                bonus: survivalRoundReward(run.round),
                coins: nextRun.coins,
                nextRound: nextRun.round,
                xpGained: gain.xpGained,
                xp: gain.progression.xp,
                xpToNext: gain.progression.xpToNext,
                skillPoints: gain.progression.skillPoints,
                skillPointsGained: gain.skillPointsGained,
            });
            setPhase('victory');
            void persist({ ...record, survival: nextRun, progression: gain.progression }, 'immediate');
            return;
        }

        const bestRound = Math.max(run.bestRound, run.round);
        setSummary({
            round: run.round,
            bestRound,
            coins: run.coins + countGoldCoins(state),
            retreated: outcome === 'fled',
        });
        setPhase('defeat');
        // The loss ends the run for good: the next one gets a fresh seed and a
        // reset progression, so the Retry button can start it straight away.
        void persist(resolveSurvivalDefeatSave(record, run.round), 'immediate');
    };

    /** Starts the next run immediately from round 1, without leaving the screen. */
    const retryRun = useCallback(() => {
        if (!ready) return;
        autoStarted.current = false;
        packOpening.current = false;
        settingsFromPause.current = false;
        waveEnemiesPlaced.current = 0;
        setEncounter(null);
        setPackReveal(null);
        setVictory(null);
        setSummary(null);
        setPauseOpen(false);
        setSettingsOpen(false);
        setPhase('market');
    }, [ready]);

    /**
     * Saves the chronicle and returns to the title menu.
     *
     * The loading screen is shown before the save starts and stays up through
     * the teardown, so the player never watches a frozen interface after the
     * quit press. Pending saves are awaited first; the session caches are only
     * released once the latest record is on disk.
     */
    const leaveToTitle = useCallback(() => {
        if (leavingRef.current) return;
        leavingRef.current = true;
        setPauseOpen(false);
        setSettingsOpen(false);
        setPackReveal(null);
        setSaving(false);
        cancelScheduledSave();
        setLeavingStage('saving');

        void (async () => {
            await yieldToMainThread();
            try {
                await flushOnExit();
                await saveChainRef.current;
            } catch (error) {
                console.error('Failed to save before leaving the chronicle:', error);
            }
            setLeavingStage('unloading');
            await yieldToMainThread();
            stopAllAudio();
            unloadSessionContent();
            await yieldToMainThread();
            onQuit();
        })();
    }, [cancelScheduledSave, flushOnExit, onQuit]);

    /**
     * `deny` (Escape / the east face button) pauses the fight through the
     * shared `PauseMenu` overlay. The marketplace owns its own Escape chain
     * (subpages walk back, the hub hands the key to Pause via `onPause`).
     *
     * Combat keeps first claim on the key: its own Escape capture still cancels a
     * pending selection or a pinned unit, so Pause is only reached with nothing
     * left to back out of. A popup mutes this the same way it mutes Back.
     */
    useControlListener(
        pauseOpen
            || settingsOpen
            || packReveal !== null
            || leavingStage !== null
            || phase !== 'combat'
            ? {}
            : { deny: () => setPauseOpen(true) },
        { mutedByModal: true },
    );

    /** Closes Settings; when reached from Pause → Options, returns to the pause sheet. */
    const closeSettings = () => {
        setSettingsOpen(false);
        if (!settingsFromPause.current) return;
        settingsFromPause.current = false;
        setPauseOpen(true);
    };

    const openSettingsFromPause = () => {
        settingsFromPause.current = true;
        setPauseOpen(false);
        setSettingsOpen(true);
    };

    const settingsScreen = (
        <SettingsScreen onBack={closeSettings} />
    );

    const pauseMenu = (
        <PauseMenu
            open={pauseOpen}
            onResume={() => setPauseOpen(false)}
            onOptions={openSettingsFromPause}
            onExit={leaveToTitle}
            exitLabel={t('common:pause.saveAndQuit')}
        />
    );

    const autosaveIndicator = (
        <AutosaveIndicator saving={saving && leavingStage === null} />
    );

    // Saving and unloading happen behind the loading screen, so it replaces the
    // live phase instead of sitting beside it.
    if (leavingStage) {
        return (
            <CommonLoadingScreen
                label={t(leavingStage === 'saving'
                    ? 'survival.loadingStages.saving'
                    : 'survival.loadingStages.unloading')}
                progress={leavingStage === 'saving' ? 0.5 : 1}
            />
        );
    }

    // A new chronicle picks its two elements before anything else in Survival:
    // no round starts and no market opens until the pair is confirmed.
    if (!record.protagonist.elementsChosen) {
        return (
            <motion.div
                key="survival-elements"
                className="relative h-full overflow-hidden"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={PAGE_FADE_TRANSITION}
            >
                <SurvivalElementChoice onConfirm={chooseElements} />
                {pauseMenu}
                {autosaveIndicator}
                <AnimatePresence>
                    {settingsOpen && (
                        <motion.div
                            key="survival-settings"
                            className="absolute inset-0 z-9999 bg-galatime-background"
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            transition={PAGE_FADE_TRANSITION}
                        >
                            {settingsScreen}
                        </motion.div>
                    )}
                </AnimatePresence>
            </motion.div>
        );
    }

    if (phase === 'combat' && encounter) {
        return (
            <motion.div
                key="survival-combat"
                className="relative h-full"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={PAGE_FADE_TRANSITION}
            >
                <CombatEncounter
                    key={encounter.id}
                    encounter={encounter}
                    resolveSpriteUrl={resolveUnitSprite}
                    leftSide="enemies"
                    startOptions={combatStartOptions}
                    inventoryPicker
                    coins={run.coins}
                    showFlee={false}
                    paused={pauseOpen || settingsOpen}
                    backdropImage={resolveArenaBackgroundUrl(arenaEconomy.arena.background)}
                    onFinish={finishRound}
                    className="h-full"
                />
                {pauseMenu}
                {autosaveIndicator}
                {/* Settings covers the fight instead of replacing it: unmounting the
                    encounter ends the session, and closing Settings would restart the
                    wave from the beginning. Kept mounted through its exit so the fade
                    plays before the fight comes back. */}
                <AnimatePresence>
                    {settingsOpen && (
                        <motion.div
                            key="survival-settings"
                            className="absolute inset-0 z-9999 bg-galatime-background"
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            transition={PAGE_FADE_TRANSITION}
                        >
                            {settingsScreen}
                        </motion.div>
                    )}
                </AnimatePresence>
            </motion.div>
        );
    }

    if (phase === 'victory' && victory) {
        return (
            <motion.div
                key="survival-victory"
                className="relative h-full overflow-hidden"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={PAGE_FADE_TRANSITION}
            >
                <SurvivalVictory
                    summary={victory}
                    onContinue={() => {
                        setVictory(null);
                        setPhase(run.pendingArenaChoice ? 'arenaChoice' : 'market');
                    }}
                />
                {autosaveIndicator}
            </motion.div>
        );
    }

    if (phase === 'defeat' && summary) {
        return (
            <motion.div
                key="survival-defeat"
                className="relative h-full overflow-hidden"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={PAGE_FADE_TRANSITION}
            >
                <SurvivalDefeat summary={summary} onRetry={retryRun} onMainMenu={leaveToTitle} />
                {autosaveIndicator}
            </motion.div>
        );
    }

    if (phase === 'arenaChoice' && run.pendingArenaChoice) {
        return (
            <motion.div
                key="survival-arena-choice"
                className="relative h-full overflow-hidden"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={PAGE_FADE_TRANSITION}
            >
                <SurvivalArenaChoice
                    options={run.pendingArenaChoice.options}
                    currentArenaId={run.arenaId}
                    bossRound={run.pendingArenaChoice.bossRound}
                    arenas={arenas}
                    onSelect={chooseArena}
                />
                {autosaveIndicator}
            </motion.div>
        );
    }

    if (loadFailed) {
        return (
            <CommonLoadingScreen label={t('survival.loadingError')}>
                <CommonButton variant="ghost" onPress={leaveToTitle}>
                    {t('common:back')}
                </CommonButton>
            </CommonLoadingScreen>
        );
    }

    // Round 1 waits for its automatic launch; later rounds wait for Arthur's data.
    if (!ready || run.round === 1) {
        const stageKey = loadProgress ? LOAD_STAGE_LABEL_KEYS[loadProgress.stageId] : null;
        const progress = loadProgress
            ? (loadProgress.stageIndex + 1) / loadProgress.stageCount
            : undefined;

        return (
            <CommonLoadingScreen
                label={stageKey ? t(stageKey) : t('survival.loadingTitle')}
                detail={loadProgress
                    ? t('survival.loadingProgress', {
                        current: loadProgress.stageIndex + 1,
                        total: loadProgress.stageCount,
                    })
                    : undefined}
                progress={progress ?? 0}
            />
        );
    }

    return (
        <motion.div
            key="survival-market"
            className="relative h-full overflow-hidden"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={PAGE_FADE_TRANSITION}
        >
            <SurvivalMarket
                run={run}
                teamHealth={teamHealth}
                rosterHealth={rosterHealth}
                ready={ready}
                stock={shopStock}
                progression={record.progression}
                protagonist={record.protagonist}
                attacks={allAttacks ?? []}
                baseStats={rolledArthurBaseStats}
                characters={characters ?? []}
                mobs={allMobs ?? []}
                onRest={rest}
                onBuy={buyOffer}
                onSetTeamSlot={setTeamSlot}
                onSell={sellEntity}
                onUpgradeRecruit={upgradeRecruit}
                onImproveStat={improveCharacterStat}
                onLearnSkill={learnSkill}
                onUpgradeSkill={upgradeSkill}
                onEquipSkill={equipSkill}
                onUnequipSkill={unequipSkill}
                onStart={startRound}
                onPause={() => setPauseOpen(true)}
                onSellItem={sellItem}
                onDropItem={dropItem}
            />

            {pauseMenu}
            {autosaveIndicator}

            {packReveal && (
                <SurvivalPackReveal display={packReveal} onContinue={closePackReveal} />
            )}

            {/* Settings sits over the market too, so the stall keeps its scroll,
                stock and team while the panel is open. */}
            <AnimatePresence>
                {settingsOpen && (
                    <motion.div
                        key="survival-settings"
                        className="absolute inset-0 z-9999 bg-galatime-background"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={PAGE_FADE_TRANSITION}
                    >
                        {settingsScreen}
                    </motion.div>
                )}
            </AnimatePresence>
        </motion.div>
    );
}
