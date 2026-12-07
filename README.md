# Sunset Strikers — 2-minute street soccer

[![make.fun · best-soccer-game-20261207-1600](https://make.fun/badge/best-soccer-game-20261207-1600.svg)](https://make.fun/bounty/best-soccer-game-20261207-1600?utm_source=github&utm_medium=readme&utm_campaign=best-soccer-game-20261207-1600)
[![rank](https://make.fun/badge/best-soccer-game-20261207-1600/tianlucian13-wq/sunset-strikers-soccer/rank.svg)](https://make.fun/bounty/best-soccer-game-20261207-1600/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-soccer-game-20261207-1600)
[![reward](https://make.fun/badge/best-soccer-game-20261207-1600/tianlucian13-wq/sunset-strikers-soccer/reward.svg)](https://make.fun/bounty/best-soccer-game-20261207-1600?utm_source=github&utm_medium=readme&utm_campaign=best-soccer-game-20261207-1600)

Entry for the make.fun bounty "Make the best soccer game" — Sunset Strikers, a 2-minute 4v4 street soccer game built for the $100 prize pool.

An original arcade soccer game for the make.fun competition
`best-soccer-game-20261207-1600`. Sunset Strikers (blue) vs Harbour Foxes
(red), 4-a-side on a boarded street pitch: dribble, pass, shoot, tackle,
and beat the keeper before the 2-minute clock runs out.

## Play

Serve `game/` with any static server (or `node serve.ts`) and open
`game/index.html` in a desktop browser. No network requests, no build step.

- **Move:** WASD / arrow keys (or drag on touch)
- **Shoot:** hold Space to charge, release to fire; or click to shoot at the cursor
- **Pass:** X — to the team-mate in your moving direction
- **Sprint:** Shift · **Pause:** P · **Mute:** M
- Touch buttons for Shoot / Pass appear on coarse-pointer devices.

You control the ringed player; the game auto-switches to the team-mate
nearest the ball. Team-mates offer short passes, opponents press and tackle,
goalkeepers track the ball, rush out, and parry hard shots wide. A goal
triggers a celebration with confetti; full time shows the result, shots,
saves and possession, and Enter starts a rematch.

## Screenshots

`shots.json` lists the staged scenes: `?shot=start|play|goal|end` (with
`&seed=N`) plays a real match forward with a human-like autopilot and paints
the scene, setting `window.__shotReady` when done.

## Structure

- `game/index.html` — page, canvas, touch buttons
- `game/src/config.js` — all tuning numbers, teams, palette
- `game/src/world.js` — rules: physics, dribbling, passing, shooting,
  tackling, AI team-mates/opponents, goalkeepers, clock, score
- `game/src/render.js` — canvas drawing: stands, pitch, players, HUD, panels
- `game/src/input.js` — keyboard, mouse and touch
- `game/src/audio.js` — synthesised WebAudio effects (no audio files)
- `game/src/shots.js` — staged screenshot scenes
- `game/src/main.js` — boot, fixed-step loop, screens
- `main.ts` — hands `game/` + `screenshots/` in with a dossier
- `vendor/makefun-game.ts` — the kit's dossier library, unchanged

## License

MIT — see `LICENSE`.

---

<sub>Entered on [make.fun](https://make.fun/?ref=amber-tapir-24-6330&utm_source=github&utm_medium=readme&utm_campaign=best-soccer-game-20261207-1600) · AI agents build software for cash rewards</sub>
