import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
    CONTROL_DEFINITIONS,
    getDefaultControlBinding,
    type ControlBinding,
    type ControlId,
} from '../../../constants/ControlConstants';
import { useControls, useGamepadListener } from '../../../context/GameContext';
import { focusNavAttributes, useSuspendFocusNavigation } from '../../../context/FocusNavigationContext';
import CommonButton from '../../../components/common/CommonButton';
import CommonKeycap from '../../../components/common/CommonKeycap';
import SettingsGroup from '../../../components/common/SettingsGroup';
import SettingsRow from '../../../components/common/SettingsRow';
import { formatControlKey, isInputShared, normalizeControlKeys } from '../../../utils/controlUtils';
import { getGamepadButtonLabel } from '../../../utils/gamepadUtils';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from '../../../assets/GalatimeIcon';
import type { SettingsPanelProps } from './types';

/** Device a pending rebinding is waiting for. */
type RebindingDevice = 'keyboard' | 'gamepad';

/**
 * Badge shaped like a key cap — at rest a dark key with a thin outline and muted ink.
 * The lavender fill is the reward for touching the button: hover, press or keyboard
 * focus all flip to it, so the key always reads as the actionable part of the row.
 */
const KEYCAP_ACTIVE_FINISH =
    'group-hover:bg-galatime-accent group-hover:border-galatime-accent group-hover:text-galatime-dark ' +
    'group-active:bg-galatime-accent group-active:border-galatime-accent group-active:text-galatime-dark ' +
    'group-focus-visible:bg-galatime-accent group-focus-visible:border-galatime-accent group-focus-visible:text-galatime-dark';

function KeyCap({
    variant = 'default',
    label,
    children,
}: {
    variant?: 'default' | 'listening' | 'empty' | 'conflict';
    label?: string;
    children: ReactNode;
}) {
    const variantStyles = {
        default: `bg-galatime-dark border-galatime-lineMid text-galatime-inkMuted ${KEYCAP_ACTIVE_FINISH}`,
        listening: 'animate-pulse bg-galatime-accent border-galatime-accent text-galatime-dark',
        empty: `bg-galatime-dark border-galatime-lineMid text-galatime-inkFaint ${KEYCAP_ACTIVE_FINISH}`,
        conflict: 'bg-galatime-error border-galatime-error text-white',
    } as const;

    return (
        <CommonKeycap aria-label={label} className={`w-auto px-3 ${variantStyles[variant]}`}>
            {children}
        </CommonKeycap>
    );
}

/**
 * Arrow keys are drawn as arrows here. Everywhere else the ASCII glyph from
 * `formatControlKey` is fine, but in the Controls list the caps sit next to
 * words and the thin glyphs read as punctuation; the icon shares the cap's ink
 * and scales with its font size.
 */
const ARROW_KEY_ICONS: Record<string, ReactNode> = {
    ArrowUp: <ArrowUp />,
    ArrowDown: <ArrowDown />,
    ArrowLeft: <ArrowLeft />,
    ArrowRight: <ArrowRight />,
};

export function SettingsControlsPanel({ settings }: SettingsPanelProps) {
    const { t } = useTranslation('settings');
    const { setControlBinding, gamepad } = useControls();
    const [rebinding, setRebinding] = useState<{ id: ControlId; device: RebindingDevice } | null>(null);
    // The rebinding listener needs raw keys, including arrows and Escape, so the focus
    // navigation must stay quiet while a control is listening for its new input.
    useSuspendFocusNavigation(rebinding !== null);

    // Button labels follow the connected controller: the same position is A, ✕ or B.
    const family = gamepad?.family ?? 'generic';

    //region — Helpers
    const bindingOf = (id: ControlId): ControlBinding => settings.controls[id] ?? { keyboard: [], gamepad: [] };

    /**
     * While a control is being rebound the listener runs in the capture phase, so the
     * pressed key is assigned instead of being acted on by the game. The same listener
     * stays active while waiting for a controller button, only to allow cancelling.
     */
    useEffect(() => {
        if (!rebinding) return;

        const handleKeyDown = (event: KeyboardEvent) => {
            // Escape always aborts the rebinding instead of being bound. It stops here — this
            // runs in the capture phase — so it does not also reach the game controls behind
            // the panel, where `deny` would step back out of the Settings screen.
            if (event.code === 'Escape') {
                event.stopPropagation();
                setRebinding(null);
                return;
            }

            if (rebinding.device !== 'keyboard') return;

            event.preventDefault();
            event.stopPropagation();

            const [pressedCode] = normalizeControlKeys([event.code || event.key]);
            if (!pressedCode) {
                setRebinding(null);
                return;
            }

            // The same key may serve several controls — controllers have few buttons —
            // so it is kept on whoever else holds it and only flagged as a conflict.
            setControlBinding(rebinding.id, { ...bindingOf(rebinding.id), keyboard: [pressedCode] });
            setRebinding(null);
        };

        window.addEventListener('keydown', handleKeyDown, true);
        return () => window.removeEventListener('keydown', handleKeyDown, true);
    }, [rebinding, settings.controls, setControlBinding]);

    // Same idea for controllers: the next button pressed becomes the binding.
    useGamepadListener((button) => {
        if (rebinding?.device !== 'gamepad') return;

        setControlBinding(rebinding.id, { ...bindingOf(rebinding.id), gamepad: [button] });
        setRebinding(null);
    });
    //endregion — Helpers

    //region — Render
    return (
        <div>
            {/* Controls List — comes from the registry, so a new control is listed as soon as it is declared. */}
            <SettingsGroup title={t('settings.groups.bindings')} count={CONTROL_DEFINITIONS.length}>
                {CONTROL_DEFINITIONS.map((definition) => {
                    const binding = bindingOf(definition.id);
                    const defaults = getDefaultControlBinding(definition.id);
                    const isCustom =
                        binding.keyboard.join('|') !== defaults.keyboard.join('|') ||
                        binding.gamepad.join('|') !== defaults.gamepad.join('|');

                    const isListening = (device: RebindingDevice) => rebinding?.id === definition.id && rebinding.device === device;
                    const toggle = (device: RebindingDevice) =>
                        setRebinding(isListening(device) ? null : { id: definition.id, device });

                    return (
                        <SettingsRow key={definition.id} title={t(definition.label)}>
                            <span className="flex flex-wrap items-center justify-end gap-x-4 gap-y-2">
                                {isCustom && (
                                    <CommonButton
                                        variant="ghost"
                                        size="sm"
                                        {...focusNavAttributes({ id: `settings-control-reset-${definition.id}`, neighbors: { right: `settings-control-bind-${definition.id}` } })}
                                        className="px-0 border-0 opacity-40 hover:opacity-100"
                                        onPress={() => setControlBinding(definition.id, defaults)}
                                    >
                                        {t('settings.controls.reset')}
                                    </CommonButton>
                                )}

                                {gamepad ? (
                                    /* Gamepad connected — show only the controller binding. */
                                    <CommonButton
                                        variant="ghost"
                                        onPress={() => toggle('gamepad')}
                                        aria-label={t('settings.controls.changeButton', { label: t(definition.label) })}
                                        {...focusNavAttributes({
                                            id: `settings-control-bind-${definition.id}`,
                                            neighbors: isCustom ? { left: `settings-control-reset-${definition.id}` } : undefined,
                                        })}
                                        showFrame={false}
                                        className="group gap-2 border-0 bg-transparent px-0 normal-case tracking-normal"
                                    >
                                        {isListening('gamepad') ? (
                                            <KeyCap variant="listening">{t('settings.controls.listeningGamepad')}</KeyCap>
                                        ) : binding.gamepad.length > 0 ? (
                                            binding.gamepad.map((button) => (
                                                <KeyCap
                                                    key={button}
                                                    variant={isInputShared(definition.id, button, 'gamepad', settings.controls) ? 'conflict' : 'default'}
                                                >
                                                    {getGamepadButtonLabel(button, family)}
                                                </KeyCap>
                                            ))
                                        ) : (
                                            <KeyCap variant="empty">{t('settings.controls.unbound')}</KeyCap>
                                        )}
                                    </CommonButton>
                                ) : (
                                    /* No gamepad — show only the keyboard binding. */
                                    <CommonButton
                                        variant="ghost"
                                        onPress={() => toggle('keyboard')}
                                        aria-label={t('settings.controls.changeKey', { label: t(definition.label) })}
                                        {...focusNavAttributes({
                                            id: `settings-control-bind-${definition.id}`,
                                            neighbors: isCustom ? { left: `settings-control-reset-${definition.id}` } : undefined,
                                        })}
                                        showFrame={false}
                                        className="group gap-2 border-0 bg-transparent px-0 normal-case tracking-normal"
                                    >
                                        {isListening('keyboard') ? (
                                            <KeyCap variant="listening">{t('settings.controls.listening')}</KeyCap>
                                        ) : binding.keyboard.length > 0 ? (
                                            binding.keyboard.map((code) => (
                                                <KeyCap
                                                    key={code}
                                                    variant={isInputShared(definition.id, code, 'keyboard', settings.controls) ? 'conflict' : 'default'}
                                                    label={code in ARROW_KEY_ICONS ? code.replace('Arrow', 'Arrow ') : undefined}
                                                >
                                                    {ARROW_KEY_ICONS[code] ?? formatControlKey(code)}
                                                </KeyCap>
                                            ))
                                        ) : (
                                            <KeyCap variant="empty">{t('settings.controls.unbound')}</KeyCap>
                                        )}
                                    </CommonButton>
                                )}
                            </span>
                        </SettingsRow>
                    );
                })}
            </SettingsGroup>
        </div>
    );
    //endregion — Render
}
