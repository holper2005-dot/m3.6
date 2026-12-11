# Architecture

```
web/                      the game (runs in any WebGL2 browser and in the Android WebView)
  src/sim/                PURE simulation: no DOM, no rendering, no Math.random
  src/engine/             WebGL2 renderer, geometry, procedural textures, math
  src/input/              keyboard + touch -> one command per tick
  src/game/               level data and the Session seam
  src/main.js             fixed-timestep loop wiring it all together
android/                  Kotlin WebView shell; copies web/ into the APK as assets
tests/unit/               Node tests for sim + math
tools/e2e.py              headless-browser test
```

## Design rules (multiplayer-ready)
1. **Sim is separate from presentation.** `Sim.step(commands)` is the only way state changes.
2. **Commands in, snapshots out.** Input is reduced to a small serialisable command per player per tick. State snapshots are plain JSON.
3. **Player ids everywhere.** State lives in `Map<id, player>`, stepped in id order, never "the player" singleton.
4. **Seeded RNG owned by the sim.** The host picks the seed (ghost type, events). `Math.random` is banned in `src/sim`.
5. **Don't trust input.** Commands are sanitised in the sim (NaN, range clamps) because remote clients will be untrusted.
6. **Session seam.** The renderer/HUD only use `session.local`, `session.prev`, `session.tick()`. A networked session can replace `LocalSession` without touching them.

## Multiplayer plan (not implemented)
Host-authoritative, up to 4 players. The host runs the sim and the ghost AI; clients send commands and receive snapshots, with client-side prediction for the local player and interpolation for remote players. Transport would be WebRTC data channels or WebSocket via a relay. Determinism is only used for tests and desync detection, not lockstep.

## Renderer
Forward renderer, one draw call per material. Per-pixel lighting from up to 4 point lights plus a shadow-mapped spot flashlight. Exponential fog, Reinhard tone mapping, gamma-correct textures. Rendering uses interpolated positions between sim ticks.

## M2 additions
- **Object model.** Static definitions live in the level (`doors`, `containers`, `items`, `switches`, `lights`) and are registered in `World.defs` (`id -> def`, ids must be unique; `validateLevel` and the `World` constructor both enforce it). Mutable state lives in `Sim.state` (`id -> state`) and is part of every snapshot, hash and `restore()`.
  - door `{t, target, locked, blocked}` · container `{t, target, locked}` · item `{loc: 'world' | 'cont:<id>' | 'inv:<playerId>', used, read}` · switch `{on}`
- **Interaction.** `findFocus(sim, player)` (in `sim/objects.js`) is the single source of truth: reach, aim cone, line of sight (static boxes + other doors). The HUD calls it to show prompts; `performInteract` calls it when a Use command arrives, so what you see is what you get. Outcomes are emitted as events (`open`, `close`, `unlock`, `fail`, `pickup`, `note_read`, `switch`) that the UI turns into toasts/notes.
- **Doors.** A door is a thin oriented box rotating about a hinge (`doorPose`). Closed/open leaves are collision obstacles for players. A door refuses to advance into a player (no squeezing through walls).
- **Rendering.** The level is split into spatial chunks x materials with AABBs; each frame chunks and dynamic objects are frustum-culled (also for the flashlight shadow pass). At most 4 lights are shaded per frame (nearest first) and each room light is clipped to its room rectangle.
- **UI.** `game/ui.js` reads state via the session and never writes to the sim. While a note/inventory is open the game receives neutral commands.

## M3 additions
- **Ghost (`sim/ghost.js`)** is part of the simulation: state machine, room graph (`level.links`), detection (`lineClear`), events. All randomness is `sim.rng`; the ghost lives in snapshots/hash/`restore()`. Paranormal events change sim state (doors, light flicker timers, item offsets) and emit `paranormal` events.
- **Presentation never feeds back.** Audio (`audio/engine.js`, `game/audioDirector.js`), ghost model, bloom/dust/grain and light strobing read sim state/events only and use their own random sources. A test asserts the sim hash is identical with and without the audio director.
- **Audio.** `audio/manifest.js` lists every sound (variants, bus, voice limits); the engine loads files, reports missing ones, applies distance gain, panning, wall muffling, fades and voice stealing.
- **Renderer.** `engine/quality.js` (pure) turns settings into parameters; `Renderer.configure()` rebuilds shader variants (PCF taps, bump, specular), shadow map and post targets. Passes: flashlight shadow -> scene (-> bright -> blur x2 -> composite). Textures are validated at load and replaced by fallbacks.
