# Galatime - Chronicles of the Past v0.2.0

**Early access · test build.** This is a bigger release than the previous patches: v0.2.0 turns the vertical slice into a playable **Survival Mode** loop. Create a chronicle, pick your protagonist's elements, fight waves of monsters, shop between rounds, recruit allies and grow your skills across multiple runs.

## What's in this build

### Survival Mode

- Endless wave runs with a danger-budget wave generator: ordinary mobs weighted by rarity, mini-bosses, and authored bosses (including Kelly's phased fight with its own mechanics).
- A rotating marketplace between rounds: item offers, recruit packs and themed packs whose contents are revealed on purchase, plus selling recruits for the gold in their loot.
- Roster and team management: duplicate recruits, front/rear lane placement, three recruits per lane, an Arthur lock and auto lane placement on recruit.
- A persisted run inventory, Life Fountain healing, round rewards and an animated victory spoils screen.

### Protagonist, elements and skill trees

- Choose one or two of eight elements when a new chronicle first enters Survival; elemental weaknesses and the combination matrix are viewable in the Test Playground.
- Elemental skill trees with learned/equipped loadouts, per-skill mastery upgrades and skill learning costs.
- XP, skill points and per-stat upgrades for the team, plus per-recruit coin upgrades.

### Combat

- Turn-based lane combat with front-line/rear-line rules, elemental strengths, status effects and mechanics for all element trees, weapon durability and ammunition, and the Corporis bare-hands fallback.
- Boss mechanics: threshold phases, damage floors, warded invulnerability and encounter-scaled wave bodies.
- Shuffled per-unit hit/crit/damage-variance bags for fairer raw rolls.
- Reworked combat AI: utility scoring, support and healing decisions, difficulty-tuned targeting, item use and team revive.

### Presentation and UI

- Rebuilt title menu, save slots with a progress dial and save editor, and a New Game wizard with an optional seed.
- Rebuilt Settings with a live dialogue preview, plus a pause menu reachable in Survival battles and the market.
- New combat HUD and action cards, in-combat inventory popup, arena backdrop with time-of-day lighting, combat animations, reduced-motion support and keycap/hotkey hints.
- Dialogue presentation improvements (staging, captions, deliveries, close `near` placement).

## Install (Windows 10/11, x64)

1. Download either the NSIS `.exe` installer (recommended) or the `.msi` package.
2. Run it and follow the installer. It installs per user; no admin rights are required.
3. Launch **Galatime - Chronicles of the Past** from the Start menu or the desktop shortcut.

> [!WARNING]
> The PC build is not code-signed, so Windows SmartScreen may warn on first launch. Choose **More info → Run anyway** if you trust the source.

## Known limitations

- **Only Survival Mode is playable.** Story and Normal modes are not implemented yet and are disabled in this build.
- Windows only (x64) for now; macOS and Linux builds are not published yet. You can run the game from source.
- English only.
- Balance and encounter tuning are still in flux, and early builds may reset or change save compatibility.

## Reporting issues

Please open an issue at https://github.com/galatime-studio/Galatime-Chronicles-of-the-Past/issues with what you did, what you expected and what happened.

---

## Disclosure

This project was developed with the assistance of Artificial Intelligence **for code only**, not for design, art, story, logic or documentation. We disclose this upfront for transparency, especially for those who object to the use of AI in software development. If you choose not to play due to AI assistance in code, we fully respect that decision.
