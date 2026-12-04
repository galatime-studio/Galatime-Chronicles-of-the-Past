/** @type {import('tailwindcss').Config} */
export default {
    content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
    theme: {
        extend: {
            fontFamily: {
                custom: ['"macs Minecraft.ttf"', '"Trebuchet MS"', '"Segoe UI"', 'Tahoma', 'Geneva', 'Verdana', 'sans-serif'],
            },
            colors: {
                // The game's light ink. Overrides Tailwind's pure `white` for the
                // whole app, so `text-white`, `border-white` and `white/60` all
                // resolve to the mockup's off-white instead of #FFFFFF.
                white: '#EAE9F2',
                galatime: {
                    primary: '#6D72CA',
                    primaryHover: '#8F92D6',
                    accent: '#C5B4E9',
                    dark: '#09091A',
                    darkHover: '#14152E',
                    background: '#06060A',
                    success: '#236050',
                    successHover: '#36967C',
                    warning: '#FFBB00',
                    warningHover: '#FFD869',
                    error: '#A42132',
                    errorHover: '#D42B42',
                    // Combat command-panel chrome (Hollow Causeway mockup). Surfaces,
                    // rules, text and the gold accent that heads the panel; the
                    // health/mana/stamina fills keep their `stats.*` tokens.
                    panel: '#08080E',
                    panelSunken: '#0C0C14',
                    panelRaised: '#14141E',
                    panelInset: '#1B1B27',
                    // Card surface and quiet labels shared by the skill, movement
                    // and entity hovers: the page tone behind the game, with the
                    // stat/type captions sunk below the muted ink.
                    panelCard: '#12121B',
                    panelLabel: '#3D3D57',
                    track: '#101019',
                    line: '#2B2A35',
                    lineMid: '#33334B',
                    lineSoft: '#23233A',
                    lineStrong: '#4A4A66',
                    ink: '#EAE8F2',
                    inkMuted: '#8A87A3',
                    inkFaint: '#5A5675',
                    gold: '#F5C24A',
                    goldDeep: '#241E0C',
                    goldLine: '#5A4A1E',
                    element: {
                        immune: '#1B4B3E',
                        superStrong: '#236050',
                        strong: '#44BB9B',
                        normal: '#FFFFFF',
                        weak: '#D42B42',
                        superWeak: '#A42132',
                    },
                    stats: {
                        health: '#44BB9B',
                        manaFrom: '#D5B7F7',
                        manaTo: '#93FBFC',
                        stamina: '#459FED',
                        damage: '#D42B42',
                        gain: {
                            health: '#8FD6C3',
                            mana: '#CDFDFE',
                            stamina: '#74B7F1',
                        }
                    }
                }
            }
        },
    },
    plugins: [],
};
