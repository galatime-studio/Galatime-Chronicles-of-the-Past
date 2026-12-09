import React, { useEffect, useId, useMemo, useRef } from 'react';
import { MoveDirection, OutMode, type Container, type ISourceOptions } from '@tsparticles/engine';
import { createParticleLayer } from '../../utils/particlesEngine';
import { playSfx } from '../../controllers/audioController';
import { resolveButtonClasses, PARTICLE_COLORS, BUTTON_FRAMED_VARIANTS, type ButtonIconPosition, type ButtonSize, type ButtonVariant } from './commonButtonStyles';
import DialogueFrame from './DialogueFrame';
import CommonKeycap from './CommonKeycap';
import { useControlLabel } from '../../hooks/useControlLabel';
import type { ControlId } from '../../constants/ControlConstants';

interface CommonButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
    variant?: ButtonVariant;
    size?: ButtonSize;
    /**
     * Held selection state for the framed variants (`ghost`, `outline`): the button keeps the
     * solid lavender block it would only flash on press, and drops its hover frame. Use it for
     * tabs, tiles and toggles; `aria` for the selection is left to the caller so it can match
     * the role (`aria-selected` on a tab, `aria-pressed` on a tile).
     */
    selected?: boolean;
    /**
     * The key that presses this button, drawn as a cap pinned to an edge (combat card
     * language). The cap reacts to the button's own states — outline at rest, filled on
     * hover, inverted while held `selected` or pressed — so it never needs its own hover
     * handling. A light filled variant (`primary`, `warning`) inverts that language
     * instead: dark ink at rest, a dark chip while pressed. Pass the key already spelled
     * (`Q`, `Enter`).
     */
    hotkey?: string;
    /**
     * The control whose bound key presses this button, resolved from the live registry
     * (gamepad-aware, keyboard fallback) through `useControlLabel`. Pass this instead of
     * spelling a key, so a rebind in Settings updates every cap. Wins over `hotkey`.
     */
    hotkeyControl?: ControlId;
    /** Which edge carries the cap. Default `right`; the left cap rides just ahead of the label. */
    hotkeySide?: 'left' | 'right';
    /**
     * Whether a framed variant mounts the hover/focus corner frame. Default `true`.
     * Pass `false` for a transparent wrapper whose real surface is its child (the
     * settings keybind caps): the frame belongs to the cap, not the packer around it.
     */
    showFrame?: boolean;
    /** Extra utilities for the cap itself — per-site sizing beats the layered defaults. */
    hotkeyClassName?: string;
    /**
     * The bound key is physically down (resolve it with `useControlHeld`): the button holds
     * the same look its `:active` paints for the pointer, for exactly as long as the key is
     * down. A disabled button never lights up — the CSS guards on `:not(:disabled)`.
     */
    pressed?: boolean;
    onPress?: () => void;
    className?: string;
    /** Optional icon rendered alongside the label. Renders icon-only when there is no label at all. */
    icon?: React.ReactNode;
    /** Icon placement. Default: `left`. */
    iconPosition?: ButtonIconPosition;
    children?: React.ReactNode;
    /** When true, every click bursts square particles in the button's own colour. */
    particles?: boolean;
    /** Overrides the burst colour. Defaults to the per-variant tone from `PARTICLE_COLORS`. */
    particleColor?: string;
    /**
     * When true the button repeats while it is held: `onPress` fires on pointer down and keeps
     * firing until the pointer is released, which turns the button into a stepper.
     * The release does not fire `onPress` a second time.
     */
    holdRepeat?: boolean;
    /** How long the button must be held before it starts repeating. Default: {@link HOLD_REPEAT_DELAY}. */
    holdRepeatDelay?: number;
    /** Gap between two repeats once the hold starts. Default: {@link HOLD_REPEAT_INTERVAL}. */
    holdRepeatInterval?: number;
    /** Ref of the underlying button element, so the button can be a tooltip anchor. */
    ref?: React.Ref<HTMLButtonElement>;
}

/** How many square particles each click spawns. */
const PARTICLE_COUNT = 24;

/** How long a held button waits before it starts repeating. */
const HOLD_REPEAT_DELAY = 400;

/** Gap between two repeats of a held button. */
const HOLD_REPEAT_INTERVAL = 80;

const CommonButton: React.FC<CommonButtonProps> = ({
    variant = 'primary',
    size = 'md',
    selected = false,
    pressed = false,
    hotkey,
    hotkeyControl,
    hotkeySide = 'right',
    hotkeyClassName,
    showFrame = true,
    type = 'button',
    onPress,
    className = '',
    icon,
    iconPosition = 'left',
    children,
    disabled,
    particles = false,
    particleColor,
    holdRepeat = false,
    holdRepeatDelay = HOLD_REPEAT_DELAY,
    holdRepeatInterval = HOLD_REPEAT_INTERVAL,
    onClick,
    onMouseEnter,
    ...props
}) => {
    // tsParticles container created for this button, used to spawn the click burst.
    const burstContainer = useRef<Container | null>(null);
    // DOM node the particle canvas gets mounted into.
    const particleLayer = useRef<HTMLDivElement | null>(null);
    // Serialises load/destroy so a StrictMode remount cannot race the previous container.
    const particleLifecycle = useRef<Promise<void>>(Promise.resolve());
    // Timers of the hold-to-repeat: the delay before the first repeat, and the repeat itself.
    const holdTimeout = useRef<number | null>(null);
    const holdInterval = useRef<number | null>(null);
    // The handler and the disabled flag the repeat timer reads, so a re-render mid-hold never
    // leaves it calling a stale closure.
    const onPressRef = useRef(onPress);
    const disabledRef = useRef(disabled);

    useEffect(() => {
        onPressRef.current = onPress;
        disabledRef.current = disabled;
    }, [onPress, disabled]);

    // useId() may contain ':' which is awkward inside an element id, so it is stripped.
    const particlesId = `galatime-button-particles-${useId().replace(/:/g, '')}`;

    const burstColor = particleColor ?? PARTICLE_COLORS[variant];

    // Kept memoised on purpose: the React wrapper rebuilds the container whenever the
    // options (or the loaded callback) change identity.
    const particlesOptions = useMemo<ISourceOptions>(() => ({
        // Fill only the button box, never the whole viewport.
        fullScreen: { enable: false },
        fpsLimit: 60,
        particles: {
            // Nothing is emitted on its own — squares only appear when clicked.
            number: { value: 0 },
            shape: { type: 'square' },
            paint: { color: { value: burstColor } },
            size: { value: { min: 3, max: 6 } },
            opacity: {
                value: { min: 0, max: 1 },
                animation: {
                    enable: true,
                    startValue: 'max',
                    destroy: 'min',
                    speed: 3,
                    sync: false,
                },
            },
            rotate: {
                // Left un-rotated on purpose: the squares stay axis-aligned.
                value: 0,
            },
            life: {
                count: 1,
                // Safety net, in case a fade never reaches zero.
                duration: { value: { min: 0.8, max: 1.2 }, sync: true },
            },
            move: {
                enable: true,
                speed: { min: 1, max: 4 },
                direction: MoveDirection.none,
                outModes: { default: OutMode.destroy },
            },
        },
        // The overlay must stay invisible to the pointer so the button keeps its own clicks.
        interactivity: {
            events: {
                onHover: { enable: false },
                onClick: { enable: false },
            },
        },
    }), [burstColor]);

    // Mount the particle layer after paint. Deliberately imperative (rather than the
    // <ParticlesProvider> wrapper): the burst is decorative, so nothing here may delay
    // or block the rest of the interface from rendering.
    useEffect(() => {
        if (!particles) return;

        let cancelled = false;

        particleLifecycle.current = particleLifecycle.current
            .then(async () => {
                const layer = particleLayer.current;
                if (cancelled || !layer) return;

                const container = await createParticleLayer(layer, particlesOptions);
                if (!container) return;

                if (cancelled) {
                    container.destroy();
                    return;
                }

                burstContainer.current = container;
            })
            .catch(() => {
                // Particles are decorative: swallow failures instead of breaking the button.
            });

        return () => {
            cancelled = true;
            particleLifecycle.current = particleLifecycle.current
                .then(() => {
                    burstContainer.current?.destroy();
                    burstContainer.current = null;
                })
                .catch(() => { });
        };
    }, [particles, particlesOptions]);

    const spawnBurst = (point: { clientX: number; clientY: number; isKeyboard: boolean }) => {
        const container = burstContainer.current;
        if (!container) return;

        const canvasSize = container.canvas.size;
        // Keyboard activation reports (0, 0), so it falls back to a centred burst.
        let x = canvasSize.width / 2;
        let y = canvasSize.height / 2;

        const canvas = container.canvas.domElement;
        if (!point.isKeyboard && canvas) {
            const rect = canvas.getBoundingClientRect();
            if (rect.width > 0 && rect.height > 0) {
                // Ratios keep the origin correct under zoom / retina scaling.
                const ratioX = Math.min(Math.max((point.clientX - rect.left) / rect.width, 0), 1);
                const ratioY = Math.min(Math.max((point.clientY - rect.top) / rect.height, 0), 1);
                x = ratioX * canvasSize.width;
                y = ratioY * canvasSize.height;
            }
        }

        container.particles.push(PARTICLE_COUNT, { x, y });
    };

    /** Stops the hold-to-repeat timers, if any are running. */
    const clearHoldTimers = () => {
        if (holdTimeout.current !== null) {
            window.clearTimeout(holdTimeout.current);
            holdTimeout.current = null;
        }
        if (holdInterval.current !== null) {
            window.clearInterval(holdInterval.current);
            holdInterval.current = null;
        }
    };

    /** Starts the repeat: the first one lands after the delay, the rest follow the interval. */
    const startHoldRepeat = () => {
        clearHoldTimers();

        holdTimeout.current = window.setTimeout(() => {
            holdTimeout.current = null;
            holdInterval.current = window.setInterval(() => {
                // A button that went disabled mid-hold stops repeating: a disabled button
                // never receives the release event, so the timers have to end on their own.
                if (disabledRef.current) {
                    clearHoldTimers();
                    return;
                }
                onPressRef.current?.();
            }, holdRepeatInterval);
        }, holdRepeatDelay);
    };

    const handlePointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
        if (disabled) {
            playSfx('denied');
            return;
        }

        playSfx('click');

        if (!holdRepeat) return;

        // The press happens on the way down, so a held button counts up right away.
        if (particles) {
            spawnBurst({ clientX: event.clientX, clientY: event.clientY, isKeyboard: false });
        }
        onPressRef.current?.();
        startHoldRepeat();
    };

    const handleClick = (event: React.MouseEvent<HTMLButtonElement>) => {
        clearHoldTimers();

        // A held button already fired its press on pointer down, so the release must not fire
        // it again. A keyboard activation reports no pointer at all, and still needs its press.
        if (holdRepeat && event.detail > 0) {
            onClick?.(event);
            return;
        }

        if (particles) {
            spawnBurst({ clientX: event.clientX, clientY: event.clientY, isKeyboard: event.detail === 0 });
        }
        onPress?.();
        onClick?.(event);
    };

    const handleMouseEnter = () => {
        playSfx('hover');
    };

    // A button that unmounts mid-hold must not keep repeating in the background.
    useEffect(() => clearHoldTimers, []);

    // A control id resolves to the key the player actually bound (controller face button
    // when one is held), so the cap can never disagree with Settings. A literal `hotkey`
    // still covers keys that are not registry controls (the hardwired Escape).
    const resolvedHotkey = useControlLabel(hotkeyControl) ?? hotkey;

    // Framed variants (ghost, outline) trace the dialogue bracket corners on
    // hover/focus and fill solid on press — the combat card language. The frame
    // is a decorative overlay; CSS owns its visibility.
    const framed = BUTTON_FRAMED_VARIANTS.includes(variant);

    return (
        <button
            type={type}
            onClick={handleClick}
            onPointerDown={handlePointerDown}
            onPointerUp={clearHoldTimers}
            onPointerCancel={clearHoldTimers}
            onPointerLeave={clearHoldTimers}
            onMouseEnter={(event: React.MouseEvent<HTMLButtonElement>) => {
                handleMouseEnter();
                onMouseEnter?.(event);
            }}
            disabled={disabled}
            className={resolveButtonClasses({ variant, size, className, icon, children, selected, pressed, hotkey: Boolean(resolvedHotkey), hotkeySide })}
            {...props}
        >
            {framed && showFrame && !selected && (
                <DialogueFrame cornerSize="sm" inset="edge" className="common-button-frame" />
            )}
            {particles && (
                <div
                    ref={particleLayer}
                    id={particlesId}
                    /* Larger than the button so the burst can spread and fade instead of
                       being clipped by the (often very short) button box. */
                    className="common-button-particles pointer-events-none absolute -inset-7 z-20"
                />
            )}
            {resolvedHotkey && hotkeySide === 'left' && (
                /* A left cap rides just ahead of the label — the packed chip language. */
                <CommonKeycap aria-hidden className={`common-button-keycap ${hotkeyClassName ?? ''}`}>{resolvedHotkey}</CommonKeycap>
            )}
            <span className="common-button-content relative z-10 inline-flex min-w-0 items-center gap-2">
                {icon && iconPosition === 'left' && (
                    <span className="common-button-icon inline-flex shrink-0 items-center">{icon}</span>
                )}
                {children}
                {icon && iconPosition === 'right' && (
                    <span className="common-button-icon inline-flex shrink-0 items-center">{icon}</span>
                )}
            </span>
            {/* The key that presses the button, at the quiet right edge. Its look is
                owned by CSS off the button's own hover/selected/active states. */}
            {resolvedHotkey && hotkeySide !== 'left' && (
                <CommonKeycap aria-hidden className={`common-button-keycap ${hotkeyClassName ?? ''}`}>{resolvedHotkey}</CommonKeycap>
            )}
        </button>
    );
};

export default CommonButton;
