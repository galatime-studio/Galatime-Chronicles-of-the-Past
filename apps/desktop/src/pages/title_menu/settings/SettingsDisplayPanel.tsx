import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    IMAGE_RENDERING_OPTIONS,
    RENDER_SCALE_MAX,
    RENDER_SCALE_MIN,
    RENDER_SCALE_STEP,
    type ImageRenderingMode,
} from '../../../constants/DisplayConstants';

import CommonSelector from '../../../components/common/CommonSelector';
import CommonSlider from '../../../components/common/CommonSlider';
import CommonSwitch from '../../../components/common/CommonSwitch';
import SettingsGroup from '../../../components/common/SettingsGroup';
import SettingsRow from '../../../components/common/SettingsRow';
import type { SettingsPanelProps } from './types';

export function SettingsDisplayPanel({ settings, updateSettings }: SettingsPanelProps) {
    const { t } = useTranslation('settings');

    //region — Helpers
    const [draftScale, setDraftScale] = useState(settings.display.renderScale);

    const updateDisplay = (patch: Partial<typeof settings.display>) => updateSettings({ display: { ...settings.display, ...patch } });
    //endregion — Helpers

    //region — Render
    return (
        <div>
            <SettingsGroup title={t('settings.groups.output')} count={3}>
                {/* Fullscreen Toggle */}
                <SettingsRow title={t('settings.display.fullscreen')}>
                    <CommonSwitch
                        key={`fullscreen-${settings.display.fullscreen}`}
                        focusId="settings-display-fullscreen"
                        label={t('settings.display.fullscreen')}
                        defaultChecked={settings.display.fullscreen}
                        onChange={(checked) => updateDisplay({ fullscreen: checked })}
                    />
                </SettingsRow>

                {/* Image Rendering Selector — each mode keeps its tooltip description. */}
                <SettingsRow title={t('settings.display.imageRendering')}>
                    <CommonSelector
                        focusId="settings-display-image-rendering"
                        title={t('settings.display.imageRendering')}
                        titleClassName="hidden"
                        items={IMAGE_RENDERING_OPTIONS}
                        defaultId={settings.display.imageRendering}
                        onChange={(item) => updateDisplay({ imageRendering: item.id as ImageRenderingMode })}
                        orientation="horizontal"
                        showDescription
                        ns="settings"
                        containerClassName="w-auto justify-end gap-2"
                        optionsWidthClassName="w-24 flex-none"
                    />
                </SettingsRow>

                {/* Render Scale Slider — commits when the drag is released. */}
                <SettingsRow title={t('settings.display.scale')} description={t('settings.display.scaleDescription')}>
                    <CommonSlider
                        focusId="settings-display-scale"
                        title={t('settings.display.scale')}
                        titleClassName="hidden"
                        sliderContainerClassName="w-40 sm:w-56"
                        min={RENDER_SCALE_MIN}
                        max={RENDER_SCALE_MAX}
                        step={RENDER_SCALE_STEP}
                        numBars={10}
                        value={draftScale}
                        onChange={(val) => setDraftScale(val)}
                        onValueCommitted={(val) => updateDisplay({ renderScale: val })}
                        formatValue={(val) => `${val}%`}
                    />
                </SettingsRow>
            </SettingsGroup>
        </div>
    );
    //endregion — Render
}
