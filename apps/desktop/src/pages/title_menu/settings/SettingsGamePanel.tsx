import { useTranslation } from 'react-i18next';
import CommonSlider from '../../../components/common/CommonSlider';
import CommonSwitch from '../../../components/common/CommonSwitch';
import SettingsGroup from '../../../components/common/SettingsGroup';
import SettingsRow from '../../../components/common/SettingsRow';
import {
    DIALOGUE_TEXT_SPEED_MAX,
    DIALOGUE_TEXT_SPEED_MIN,
    flipDialogueTextSpeed,
} from '../../../constants/DialogueConstants';
import { getDialogueSpeedBand } from '../new_game/newGameFlowModel';
import type { SettingsPanelProps } from './types';

export function SettingsGamePanel({ settings, updateSettings }: SettingsPanelProps) {
    const { t } = useTranslation(['game', 'settings', 'newGame']);

    //region — Render
    return (
        <div>
            {/* Feedback — the on-screen cue toggles */}
            <SettingsGroup title={t('settings.groups.feedback')} count={3}>
                <SettingsRow title={t('game.settings.fightingTips.title')} description={t('game.settings.fightingTips.description')}>
                    <CommonSwitch
                        key={`fightingTips-${settings.fightingTooltipVisible}`}
                        focusId="settings-game-fighting-tips"
                        label={t('game.settings.fightingTips.title')}
                        defaultChecked={settings.fightingTooltipVisible}
                        onChange={(checked) => updateSettings({ fightingTooltipVisible: checked })}
                    />
                </SettingsRow>

                <SettingsRow title={t('game.settings.actionTips.title')} description={t('game.settings.actionTips.description')}>
                    <CommonSwitch
                        key={`actionTips-${settings.actionsTooltipVisible}`}
                        focusId="settings-game-action-tips"
                        label={t('game.settings.actionTips.title')}
                        defaultChecked={settings.actionsTooltipVisible}
                        onChange={(checked) => updateSettings({ actionsTooltipVisible: checked })}
                    />
                </SettingsRow>

                <SettingsRow title={t('game.settings.dialogueTips.title')} description={t('game.settings.dialogueTips.description')}>
                    <CommonSwitch
                        key={`dialogueTips-${settings.dialogueTooltipVisible}`}
                        focusId="settings-game-dialogue-tips"
                        label={t('game.settings.dialogueTips.title')}
                        defaultChecked={settings.dialogueTooltipVisible}
                        onChange={(checked) => updateSettings({ dialogueTooltipVisible: checked })}
                    />
                </SettingsRow>
            </SettingsGroup>

            {/* Presentation — motion and text pace */}
            <SettingsGroup title={t('settings.groups.presentation')} count={2}>
                <SettingsRow title={t('game.settings.combatAnimations.title')} description={t('game.settings.combatAnimations.description')}>
                    <CommonSwitch
                        key={`combatAnimations-${settings.combatAnimations}`}
                        focusId="settings-game-combat-animations"
                        label={t('game.settings.combatAnimations.title')}
                        defaultChecked={settings.combatAnimations}
                        onChange={(checked) => updateSettings({ combatAnimations: checked })}
                    />
                </SettingsRow>

                <SettingsRow title={t('game.settings.textSpeed.title')} description={t('game.settings.textSpeed.description')}>
                    <CommonSlider
                        focusId="settings-game-text-speed"
                        title={t('game.settings.textSpeed.title')}
                        titleClassName="hidden"
                        sliderContainerClassName="w-40 sm:w-56"
                        min={DIALOGUE_TEXT_SPEED_MIN}
                        max={DIALOGUE_TEXT_SPEED_MAX}
                        numBars={10}
                        value={flipDialogueTextSpeed(settings.dialogueTextSpeed)}
                        onChange={(value) => updateSettings({ dialogueTextSpeed: flipDialogueTextSpeed(value) })}
                        formatValue={(value) => t(`newGame.wizard.presentation.speed.${getDialogueSpeedBand(flipDialogueTextSpeed(value))}`, { ns: 'newGame' })}
                    />
                </SettingsRow>
            </SettingsGroup>
        </div>
    );
    //endregion — Render
}
