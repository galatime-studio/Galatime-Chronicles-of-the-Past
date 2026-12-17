import { useCallback, useState } from 'react';
import { motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { ElementIcon } from '../../../assets/GalatimeIcon';
import { BackButton } from '../../../components/common/BackButton';
import CommonButton from '../../../components/common/CommonButton';
import CommonInput from '../../../components/common/CommonInput';
import CommonSelector from '../../../components/common/CommonSelector';
import { PAGE_FADE_TRANSITION } from '../../../constants/AnimationConstants';
import { isAllyControl } from '../../../constants/AllyControlConstants';
import { isDifficulty } from '../../../constants/DifficultyConstants';
import { GAME_MODES } from '../../../constants/GameModeConstants';
import { focusNavAttributes } from '../../../context/FocusNavigationContext';
import type { SaveData } from '../../../services/saveService';
import { getElementDataSync } from '../../../types/ElementDataType';
import {
    createDraftFromSave,
    toSaveData,
    type NewGameDraft,
} from './newGameFlowModel';
import { ALLY_ITEMS, DIFFICULTY_ITEMS } from './newGameOptions';

interface EditSaveScreenProps {
    save: SaveData;
    onSubmit: (data: SaveData) => Promise<void>;
    onCancel: () => void;
}

/**
 * Editing a save is deliberately a single page instead of the New Game
 * wizard: the mode is fixed once the save exists, so there is no sequence of
 * decisions left to walk through.
 */
export function EditSaveScreen({ save, onSubmit, onCancel }: EditSaveScreenProps) {
    const { t } = useTranslation(['newGame', 'common']);
    const [draft, setDraft] = useState(() => createDraftFromSave(save));
    const [saving, setSaving] = useState(false);
    const capabilities = GAME_MODES[save.gameMode];

    const updateDraft = useCallback((patch: Partial<NewGameDraft>) => {
        setDraft((previous) => ({ ...previous, ...patch }));
    }, []);

    const canSave = !saving && draft.saveName.trim().length > 0;

    const cancel = useCallback(() => {
        if (!saving) onCancel();
    }, [onCancel, saving]);

    const commit = useCallback(() => {
        if (!canSave) return;

        setSaving(true);
        void onSubmit(toSaveData({ ...draft, gameMode: save.gameMode }, save)).then(
            () => setSaving(false),
            () => setSaving(false),
        );
    }, [canSave, draft, onSubmit, save]);

    return (
        <motion.div
            className="relative h-full overflow-hidden"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={PAGE_FADE_TRANSITION}
        >
            <div className="relative z-10 mx-auto flex h-full w-full max-w-5xl flex-col overflow-hidden px-6 py-5 sm:px-10 sm:py-6">
                <header className="grid shrink-0 grid-cols-[1fr_auto_1fr] items-center">
                    <div className="justify-self-start">
                        <BackButton label={t('back')} onClick={cancel} focusId="edit-save-back" />
                    </div>
                    <div className="text-center">
                        <h1 className="pl-[0.18em] text-2xl uppercase text-white sm:text-3xl">
                            {t('newGame.editTitle')}
                        </h1>
                    </div>
                    <span aria-hidden="true" />
                </header>

                <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
                    <div className="mx-auto w-full max-w-3xl py-8">
                        <div className="border-b-game border-galatime-line pb-4">
                            <CommonInput
                                focusId="edit-save-name"
                                title={t('newGame.wizard.name.label')}
                                value={draft.saveName}
                                onChange={(saveName) => updateDraft({ saveName })}
                                placeholder={t('newGame.wizard.name.placeholder')}
                                maxCharacters={32}
                                spellCheck={false}
                                containerClassName="w-full"
                                inputClassName="text-xl"
                            />
                        </div>

                        <div className="setting-line border-b-game border-galatime-line py-4">
                            <div>
                                <span className="text-base text-white">{t('newGame.labels.mode')}</span>
                            </div>
                            <span className="shrink-0 text-galatime-inkMuted">{t(GAME_MODES[save.gameMode].title)}</span>
                        </div>

                        <div className="setting-line border-b-game border-galatime-line py-4">
                            <div>
                                <span className="text-base text-white">{t('newGame.labels.seed')}</span>
                            </div>
                            <span className="shrink-0 text-galatime-inkMuted">{save.seed}</span>
                        </div>

                        <div className="space-y-2">
                            {capabilities.hasCombat && save.protagonist.elementsChosen && (
                                <div className="setting-line border-b-game border-galatime-line py-4">
                                    <div>
                                        <span className="text-base text-white">{t('newGame.labels.elements')}</span>
                                    </div>
                                    <div className="flex shrink-0 items-center gap-3">
                                        {save.protagonist.elements
                                            .filter((elementId): elementId is string => elementId !== null)
                                            .map((elementId) => {
                                                const element = getElementDataSync(elementId);
                                                const name = t(`newGame.elements.${elementId}.name`, { defaultValue: element?.name ?? elementId });
                                                return (
                                                    <span key={elementId} className="flex items-center gap-1.5 text-galatime-inkMuted">
                                                        <span aria-hidden="true" className="flex h-5 w-5 items-center justify-center">
                                                            <ElementIcon id={elementId} className="h-full w-full" />
                                                        </span>
                                                        {name}
                                                    </span>
                                                );
                                            })}
                                    </div>
                                </div>
                            )}

                            {capabilities.hasCombat && (
                                <CommonSelector
                                    focusId="edit-save-difficulty"
                                    items={DIFFICULTY_ITEMS}
                                    defaultId={draft.difficulty}
                                    title={t('newGame.labels.difficulty')}
                                    onChange={(item) => {
                                        if (isDifficulty(item.id)) updateDraft({ difficulty: item.id });
                                    }}
                                    orientation="vertical"
                                    showDescription
                                    ns="game"
                                    containerClassName="border-b-game border-galatime-line py-4"
                                />
                            )}

                            {capabilities.configuresAllyControl && (
                                <CommonSelector
                                    focusId="edit-save-allies"
                                    items={ALLY_ITEMS}
                                    defaultId={draft.allyControl}
                                    title={t('newGame.labels.allies')}
                                    onChange={(item) => {
                                        if (isAllyControl(item.id)) updateDraft({ allyControl: item.id });
                                    }}
                                    orientation="vertical"
                                    showDescription
                                    ns="game"
                                    containerClassName="border-b-game border-galatime-line py-4"
                                />
                            )}
                        </div>
                    </div>
                </div>

                <footer className="flex shrink-0 items-center justify-end gap-2 border-t-game border-galatime-line pt-4">
                    <CommonButton
                        variant="ghost"
                        disabled={saving}
                        onPress={cancel}
                        {...focusNavAttributes({ id: 'edit-save-cancel', disabled: saving })}
                    >
                        {t('cancel')}
                    </CommonButton>
                    <CommonButton
                        variant="primary"
                        particles
                        disabled={!canSave}
                        onPress={commit}
                        {...focusNavAttributes({ id: 'edit-save-save', disabled: !canSave })}
                    >
                        {saving ? t('newGame.wizard.saving') : t('newGame.save')}
                    </CommonButton>
                </footer>
            </div>
        </motion.div>
    );
}
