# Caelancraft — Module Contracts (NORMATIVE)

Every implementer codes against this document. If `docs/SPEC-gameplay.md`, `docs/SPEC-engine.md` or
`docs/PLAN-build.md` disagree with this file on a name, path, signature, constant or convention, **this file wins**.
If you believe a contract is wrong, do NOT change it: add a `// CONTRACT-ISSUE: ...` comment at the top of your own
file explaining the problem, implement the contract as written, and move on. The integration agent adjudicates.

Plain JavaScript ES modules with JSDoc. No TypeScript. No new npm dependencies. Only `renderer.js` and `atlas.js`
import `three`. Pure modules never touch `window`, `document`, `performance` (except `world.js`, see §9), or `Math.random`.

> **v0.2 — the honeycomb revision.** Caelancraft's world is a honeycomb: every cell is a vertical **hexagonal prism**,
> not a cube. The hex geometry is the fundamental unit of storage, generation, meshing, physics and interaction.
> Where the SPEC documents still describe cubes (block AABBs, 6 faces, Amanatides–Woo), this file supersedes them.
>
> **v0.3 — commands and Rune Blocks.** A typed command console (§26, §28) and a programmable **Rune Block** (§27) whose
> script runs on interact (R), step-on, a repeat timer and/or chains to its neighbours — all four exposed in its editor.
>
> **v0.8 — block physics.** Falling sand and gravel, flowing water, collapsing structures, falling trees and blast barrels,
> all driven by ONE scheduler (§33) with pluggable rules; falling blocks and their rendering (§34); water (§35), support
> and trees (§36), explosives (§37). Design rationale: `docs/DESIGN-physics.md` (its §10 lists the plug-in interfaces).
>
> **Save slots.** Up to six worlds, one localStorage key each, listed on the title screen's Worlds panel (§41); the old single
> save moves into slot 1.
>
> **v0.9 — Survival.** A per-world Creative / Survival mode (§42): the body (§45), items, the pack and containers (§43),
> harvesting (§44), making and fire (§46), world generation 2 (§47), the survival screens, rendering and sound (§48) and main's
> wiring (§49). Design: `docs/DESIGN-survival.md`. Creative and every existing world behave exactly as before.
>
> **v0.10 — black holes v2, powder kegs, circuits and the creative inventory.** Real-world circuits (§50–§53): powder fuses and
> torches, and a single-wire, earth-return electrical model that obeys Ohm's law, with batteries, switches, buttons, clockwork
> timers, relays, igniters, lamps, bells and spark radio; a Collapsar Charge that flashes, implodes and becomes a spiralling vortex
> that visibly eats blocks and mobs (§54); powder kegs that burn in place and are lit by fuse, igniter or flame, never by R (§55);
> the honeycomb picker (§56), the device panel (§57) and main's wiring (§58). Design: `docs/DESIGN-circuits.md` (the user named
> its Linstock a Torch).

## 0. Conventions (apply everywhere)

- Axes: +Y up. +X east, −X west, +Z south, −Z north. Angles in the XZ plane are measured from +X toward +Z.
- **Cells are hexagonal prisms**, pointy-top (corners along ±Z), exactly 1 wide across the flats (`HEX_INRADIUS = 0.5`,
  circumradius `HEX_SIZE = 1/√3 ≈ 0.577`) and 1 tall. A cell is addressed by **axial coordinates `(q, r)` plus integer `y`**
  and occupies `[y, y+1)` vertically. Its centre is `hexToWorld(q, r) = (x, z) = (q + r/2, r·√3/2)`; rows (fixed `r`) run
  along +X one unit apart, consecutive rows are `√3/2` apart in Z and shifted by half a cell. The cell containing a world
  point is `worldToHex(x, z)` (cube rounding; exact nearest centre). Everything geometric lives in `src/hex.js`.
- **Faces:** `0..5` are the sides, counter-clockwise seen from +Y with +X right and +Z down: `E, SE, SW, W, NW, NE`.
  Side `j` has outward unit normal `(cos 60°j, 0, sin 60°j)`, which equals the world offset of its neighbour
  `HEX_DIRS[j]` ∈ `[1,0],[0,1],[−1,1],[−1,0],[0,−1],[1,−1]`. Face `6` = top (+Y), face `7` = bottom (−Y).
  `FACE_OPPOSITE = [3,4,5,0,1,2,7,6]`. Corner `k` (0..5) is at angle `60°k − 30°` (`HEX_CORNERS`); side `j` spans corners
  `j` and `j+1`. Exactly three cells meet at every vertical edge, and they are mutually adjacent.
  (v0.9 note: on a picture seen from above with +X right and +Z down — north up — increasing angle from +X toward +Z, and so
  increasing face and corner index, turns CLOCKWISE. The indices and angles are what is normative; "clockwise from the north corner"
  in §48 means corners 5, 0, 1, 2, 3, 4.)
- **World positions** are floats `(x, y, z)`; **cell coordinates** are integers `(q, y, r)`. Every signature below says
  which it takes. `World.getBlock/setBlock` take cells; `World.update/hasChunkAt/isReadyAt/getBlockAt` take world positions.
- Chunk of a cell coordinate `w` (q or r) is `Math.floor(w / 16)`; local coordinate is `w − c*16`. **Never** use `%`, `|0`,
  `~~`, `Math.trunc` or `Math.round` for these — they are wrong for negatives.
- Yaw/pitch: yaw rotates about +Y; **yaw = 0 faces −Z**; positive yaw turns LEFT (counter-clockwise seen from above).
  Pitch positive looks UP, clamped to ±`PITCH_LIMIT`. Camera: `rotation.order = 'YXZ'`, `rotation.set(pitch, yaw, 0)`.
- Chunk = 16 (q) × 128 (Y) × 16 (r). Block ids are integers 0..255 in a `Uint8Array`. `0` is AIR. A chunk's footprint is a
  parallelogram; the chunk lattice is itself a regular hex lattice with spacing 16 in world units, so **chunk distances are
  hex distances**: `hexLength(dcq, dcr) = max(|dq|, |dr|, |dq+dr|)`. The six hex-adjacent chunks of `(cq, cr)` are
  `(cq + HEX_DIRS[j][0], cr + HEX_DIRS[j][1])`; the index-space corners `(±1, ±1)` are NOT adjacent and are never needed.
- Chunk key: the string `` `${cq},${cr}` ``.
- Local index: `localIndex(lq, ly, lr) = (lq * 16 + lr) * 128 + ly` (Y innermost; a column is a contiguous run).
- Per-column arrays (biomes, heights) use index `lq * 16 + lr`.
- Texture atlas: 256×256 px, 16×16 tiles of 16 px. Tile `t` is at pixel `((t % 16) * 16, Math.floor(t / 16) * 16)`.
  `texture.flipY = false`, so UV `v` grows DOWN the image: `v0 = top of tile image`.
- Time of day `t ∈ [0,1)`: 0 = midnight, 0.25 = 06:00, 0.5 = noon, 0.75 = 18:00.
- Distances in blocks (metres), time in seconds, angles in radians. Colours handed between modules are `[r,g,b]`
  floats 0..1 in sRGB unless stated.
- Every function that receives cell coordinates accepts negatives.

## 1. Files and ownership

| File | Kind | Owner | Test file |
|---|---|---|---|
| `src/config.js` | PURE, constants | Wave 0 (done) | `tests/unit/wave0.test.js` |
| `src/types.js` | PURE, JSDoc typedefs only | Wave 0 (done) | — |
| `src/hex.js` | PURE, hex geometry | v0.2 | `tests/unit/hex.test.js` |
| `src/coords.js` | PURE | Wave 0 (done) | `tests/unit/wave0.test.js` |
| `src/blocks.js` | PURE | Wave 0 (done) | `tests/unit/wave0.test.js` |
| `src/chunk.js` | PURE | Wave 0 (done) | `tests/unit/wave0.test.js` |
| `src/noise.js` | PURE | A-noise | `tests/unit/noise.test.js` |
| `src/worldgen.js` | PURE | A-worldgen | `tests/unit/worldgen.test.js` |
| `src/mesher.js` | PURE | A-mesher | `tests/unit/mesher.test.js` |
| `src/world.js` | PURE (+`performance.now` fallback) | A-world | `tests/unit/world.test.js` |
| `src/raycast.js` | PURE | A-raycast | `tests/unit/raycast.test.js` |
| `src/physics.js` | PURE | A-physics | `tests/unit/physics.test.js` |
| `src/daynight.js` | PURE | A-daynight | `tests/unit/daynight.test.js` |
| `src/storage.js` | PURE (storage injected); save slots (§41) | A-storage | `tests/unit/storage.test.js`, `tests/unit/saveSlots.test.js` |
| `src/tiles.js` | PURE (pixel painters) | A-tiles | `tests/unit/tiles.test.js` |
| `src/tileVariants.js` | PURE: which tiles have several pictures, their atlas slots, how a face may turn, the per-block brightness roll (§90) | §90 | `tests/unit/tilesHD.test.js` |
| `src/tilesHD.js` | PURE: the 32-px painters of the world's blocks, several pictures each (§90) | §90 | `tests/unit/tilesHD.test.js` |
| `src/commands.js` | PURE, command language | v0.3 | `tests/unit/commands.test.js` |
| `src/runes.js` | PURE, rune store + runner | v0.3 | `tests/unit/runes.test.js` |
| `src/blockphysics.js` | PURE, physics scheduler + rule registry (§33); the features together (§38) | v0.8 | `tests/unit/blockphysics.test.js`, `tests/integration/physics.test.js` |
| `src/fallingblocks.js` | PURE, fallers / tumblers / gravity rule (§34) | v0.8 | `tests/unit/fallingblocks.test.js` |
| `src/fluids.js` | PURE, flowing water: rule, floor trigger, reseeder, drain, currents (§35) | v0.8 | `tests/unit/fluids.test.js` |
| `src/support.js` | PURE, load-bearing predicates + support search + collapse (§36) | v0.8 | `tests/unit/support.test.js` |
| `src/trees.js` | PURE, falling trees + leaf decay (§36) | v0.8 | `tests/unit/trees.test.js` |
| `src/explosions.js` | PURE, blast barrels (§37) | v0.8 | `tests/unit/explosions.test.js` |
| `src/fallingRenderer.js` | three, moving cells + explosion light (§34.4) | v0.8 | `tests/unit/physicsRender.test.js` |
| `src/particles.js` | three, one particle system (§34.5) | v0.8 | `tests/unit/physicsRender.test.js` |
| `src/zombies.js` | PURE, zombies: spawning, AI, daylight, hits (§39) | zombies | `tests/unit/zombies.test.js` |
| `src/zombieRenderer.js` | three, the zombies drawn instanced, one mesh per part and kind, their poses and glow (§39.2, §74, §86, §104) | zombies, characters | `tests/unit/zombieRenderer.test.js` |
| `src/zombieModel.js` | PURE, the three zombies' hex-faceted models part by part, their painted atlases and glow images (§104) | characters | `tests/unit/zombieModel.test.js` |
| `src/avatars.js` | PURE, the avatars as data, the avatar preference (§91) | avatars | `tests/unit/avatars.test.js` |
| `src/modelKit.js` | PURE, the model kit: closed faceted solids, the shape language (chiselled blocks, §107), transforms, merges, atlas uvs (§91.2) | characters | `tests/unit/modelKit.test.js` |
| `src/paintKit.js` | PURE, the paint kit: seeded RGBA painters and a padded atlas (§91.2) | characters | `tests/unit/paintKit.test.js` |
| `src/figureKit.js` | PURE, what figures share: the Skin atlas, the shapes, heads, hair fitted to a block skull (§91.2, §107) | characters | `tests/unit/avatarModel.test.js` |
| `src/avatarModel.js` | PURE, the avatars' hex-faceted models bone by bone, their atlases, the first-person hand (§91.2, §91.4) | characters | `tests/unit/avatarModel.test.js` |
| `src/fishing.js` | PURE, the Fishing Rod: the cast, the float, a fish that comes, nibbles and bites, the hook; the spear's shallow-water limit (§106) | hunting | `tests/unit/fishing.test.js` |
| `src/fishingRenderer.js` | three, the rod's line and its float (§106) | hunting | `tests/unit/fishing.test.js` |
| `src/plantKit.js` | PURE, what plants are built of: stems, leaf cards, whorls, sprays, blades, fronds, discs, gems, the bake (§105.1) | characters | `tests/unit/plantAtlas.test.js` |
| `src/plantAtlas.js` | PURE, the painted plant atlas: its layout, pictures and mips (§105.2) | characters | `tests/unit/plantAtlas.test.js` |
| `src/plantModels.js` | PURE, every plant, crop and piece of litter as a kit model in three levels of detail; the furniture's box models (§105.3, §85) | characters | `tests/unit/plantModels.test.js`, `tests/unit/plantsNotFood.test.js` |
| `src/plantViewer.js` | three + DOM, the dev page `plants.html` (§105.7; not built) | characters | — |
| `src/avatarMotion.js` | PURE, the avatar's walk, look, swing and stances (§91) | avatars | `tests/unit/viewCamera.test.js` |
| `src/viewCamera.js` | PURE, the view modes, their preference, the third-person boom (§91) | avatars | `tests/unit/viewCamera.test.js` |
| `src/avatarRenderer.js` | three, the avatar's model, the first-person hand, the item in hand and the chooser's portraits (§91, §98.4) | avatars, characters | `tests/unit/avatarRenderer.test.js` |
| `src/avatarMenu.js` | DOM, the Avatar chooser and the pause menu's View button (§91) | avatars | `tests/unit/avatarRenderer.test.js` |
| `src/watcher.js` | PURE, the Hollow Watcher: sightings, placement, vanishing, traces (§40) | watcher | `tests/unit/watcher.test.js` |
| `src/watcherRenderer.js` | three, the Watcher's figure — hollow hex rings, hex lantern with fog-free lights, smoke wisp — and its shader pre-warm (§40.4, §104) | watcher | `tests/unit/watcherRenderer.test.js` |
| `src/watcherModel.js` | PURE, the Watcher's figure from the kit (chamfered hex bands, the lantern, the crystal, the wisp) and its painted stone (§104) | characters | `tests/unit/watcherRenderer.test.js` |
| `src/atlas.js` | DOM + three | A-atlas | — |
| `src/renderer.js` | three | A-renderer | `tests/unit/renderer.test.js` |
| `src/controls.js` | DOM | A-controls | — |
| `src/hud.js` | DOM | A-hud | — |
| `src/menus.js` | DOM (+ pure Worlds-panel text helpers, §41) | A-menus | `tests/unit/worldsMenu.test.js` (helpers), `tests/unit/styles.test.js` (layout) |
| `src/audio.js` | DOM (WebAudio) | A-audio | `tests/unit/explosionsAudio.test.js` (v0.8 feature sounds) |
| `src/diagnostics.js` | DOM | A-diagnostics | — |
| `src/console.js` | DOM | v0.3 | — |
| `src/runeEditor.js` | DOM | v0.3 | — |
| `src/main.js` | DOM glue | A-main | `tests/integration/harness.test.js`, `tests/integration/survival.test.js` |
| `src/items.js` | PURE, the item registry, tiers, tags (§43) | v0.9 W0 | `tests/unit/items.test.js` |
| `src/inventory.js` | PURE, `Pack`, `slotClick`, stacks, spoilage (§43) | v0.9 B | `tests/unit/inventory.test.js` |
| `src/containers.js` | PURE, baskets and belongings (§43) | v0.9 B | `tests/unit/containers.test.js` |
| `src/harvest.js` | PURE, BLOCK_RULES, break times, drops, picking, tapping, regrowth, mob drops (§44) | v0.9 B | `tests/unit/harvest.test.js` |
| `src/survivalControl.js` | PURE, dig / use state machines, the R priority, belongings cell, pack view (§44) | v0.9 B | `tests/unit/survivalControl.test.js` |
| `src/crafting.js` | PURE, RECIPES, findStations, listRecipes, CraftQueue lanes (§46) | v0.9 C | `tests/unit/crafting.test.js` |
| `src/cooking.js` | PURE, FIRE_TRANSFORMS, FireSlots (spots and fuel) (§46) | v0.9 C | `tests/unit/cooking.test.js` |
| `src/climate.js` | PURE, air / felt / body-target temperature, heat sources, salinity (§45) | v0.9 D | `tests/unit/climate.test.js` |
| `src/vitals.js` | PURE, stat dynamics, status, damage formulas (§45) | v0.9 D | `tests/unit/vitals.test.js` |
| `src/survival.js` | PURE, `Survival`: mode, vitals, step, death and waking, export (§45) | v0.9 D | `tests/unit/survival.test.js` |
| `src/itemArt.js` | PURE pixel painters, one 16 × 16 icon per non-block item (§48) | v0.9 E | `tests/unit/itemArt.test.js` |
| `src/itemIcons.js` | DOM, the item icon sheet (§48) | v0.9 E | — |
| `src/packUI.js` | DOM (+ pure geometry / label helpers), the Pack & Making screen (§48) | v0.9 E | `tests/unit/packUI.test.js` |
| `src/handbook.js` | PURE, the Survival Handbook's chapters (hand-written prose + tables generated from the data), `ensureHandbook` (§43) | v0.9 H | `tests/unit/handbook.test.js` |
| `src/handbookUI.js` | DOM (+ pure page layout helpers), the two Handbook readers: the Guide and the field book (§48) | v0.9 H | `tests/unit/handbookUI.test.js` |
| — | survival data closure, first day, harness (§42–§49) | v0.9 I | `tests/integration/survivalData.test.js`, `tests/integration/survival.test.js` |
| `src/circuitParts.js` | PURE, the part table, predicates, connection rules, input faces, wavelengths, tips (§50) | v0.10 K0 | `tests/unit/circuitParts.test.js` |
| `src/circuitTiles.js` | PURE painters, the 35 circuit tiles and the keg's two (§53) | v0.10 K0 → C | `tests/unit/circuitTiles.test.js` |
| `src/circuitStore.js` | PURE, the configured parts and their JSON (§51) | v0.10 B | `tests/unit/circuitStore.test.js` |
| `src/circuits.js` | PURE, the circuit engine: fuses, flames, the electrical model, devices, radio (§52) | v0.10 B | `tests/unit/circuits.test.js`, `tests/unit/circuitsBudget.test.js`, `tests/integration/circuits.test.js` |
| `src/infall.js` | PURE, eaten blocks and swallowed mobs spiralling in (§54) | v0.10 A | `tests/unit/infall.test.js` |
| `src/vortexMath.js` | PURE, the vortex shaders' JS mirrors (§54) | v0.10 A | `tests/unit/vortexMath.test.js` |
| `src/vortexRenderer.js` | three, the vortices (§54) | v0.10 A | `tests/unit/vortexRenderer.test.js` |
| `src/circuitGeometry.js` | PURE, the wiring's segments and knobs, overlay poses (§53) | v0.10 C | `tests/unit/circuitGeometry.test.js` |
| `src/circuitRenderer.js` | three, the wiring and the overlays (§53) | v0.10 C | `tests/unit/circuitRenderer.test.js` |
| `src/circuitSounds.js` | PURE data, the sound recipes (§53) | v0.10 C | `tests/unit/circuitSounds.test.js` |
| `src/pickerModel.js` | PURE, the picker's sections, families, search, layout, navigation (§56) | v0.10 D | `tests/unit/pickerModel.test.js` |
| `src/pickerUI.js` | DOM, the honeycomb picker (§56) | v0.10 D | `tests/unit/pickerUI.test.js` |
| `src/devicePanel.js` | DOM (+ pure field helpers), the device panel (§57) | v0.10 D | `tests/unit/devicePanel.test.js` |
| `src/weather.js` | PURE, the calendar (wet and dry season), rain in showers, what rain reaches, the sky under rain (§84) | seasons and rain | `tests/unit/weather.test.js`, `tests/unit/rainEffects.test.js` |
| `src/homestead.js` | PURE, springs, wells and rain barrels: what R does, what brings their water back (§85) | a place to stay | `tests/unit/homestead.test.js`, `tests/unit/worldgenHomestead.test.js` |
| `src/rainRenderer.js` | three (+ the pure `RainField`), rain and snow as one mesh of quads (§84) | seasons and rain | `tests/unit/rainRenderer.test.js` |
| `src/sleep.js` | PURE, sleep spots, lying down, a sleep and its reasons to wake, the secure place, the night attack, the effects of being awake too long (§87) | sleep | `tests/unit/sleep.test.js` |
| `src/phantomRenderer.js` | three, the figure at the edge of sight: a dark person-shaped shadow from the kit, drawing only (§87, §104) | sleep, characters | `tests/unit/sleep.test.js` |
| `src/populations.js` | PURE, animals that live in the world: zones and their land, live and dormant animals, births on the logistic curve, wanderers, the `fauna` save field (§88) | populations | `tests/unit/populations.test.js` |
| — | circuits integration, the worked examples (§58) | v0.10 I | `tests/integration/circuits.test.js`, `tests/integration/harness.test.js` |
| `tests/helpers/fixtures.js` | test helpers | Wave 0 (done) | — |
| `tests/helpers/circuitWorld.js` | a fake world wired to a Circuits like main's hooks (v0.10 B) | v0.10 B | — |
| `tests/helpers/fakeDom.js` | a small fake DOM for the DOM modules under Node (v0.9 E) | v0.9 E | — |

Import graph (must stay acyclic):
```
config, types, noise, tiles        → (nothing)
hex                                → config
coords                             → config
blocks                             → config, hex
chunk                              → config, coords
daynight                           → config, noise
raycast                            → config, hex, blocks
physics                            → config, coords, hex, blocks
commands                           → config, coords, hex, blocks, physics, daynight (formatTime), watcher (WATCHER_HEIGHT)
runes                              → config, coords, hex, blocks, commands, physics
fluids, support, trees, explosions → config, blocks (+ hex, coords, physics as needed); never blockphysics
trees                              → … and support (isLoadBearing)
explosions                         → … + noise (hash3), support (isLoadBearing, isAnchorCell)
fallingblocks                      → config, blocks, hex, physics
blockphysics                       → config, blocks, hex, coords, noise (mulberry32), fallingblocks, fluids, support, trees, explosions
fallingRenderer                    → blocks (BLOCK), mesher (buildCellMesh), three
particles                          → config, blocks, tiles (averageColor, paintTile), mesher (BIOME_TINT, isTintedFace), three
mesher                             → config, coords, hex, blocks, tileVariants (§90)
worldgen                           → config, coords, hex, blocks, noise
world                              → config, coords, hex, blocks, chunk, noise (normalizeSeed), worldgen, mesher
storage                            → config, blocks (DEFAULT_HOTBAR), runes (normalizeRunesJSON, validateRunesJSON)
atlas                              → config, blocks, hex, tiles, tilesHD, tileVariants (§90), three
renderer                           → config, hex, three
controls                           → config
hud                                → config, blocks, atlas
menus                              → config, blocks, atlas, storage (defaultWorldName)
audio                              → blocks
diagnostics                        → config, blocks, coords, hex, runes (runeKey)
console                            → config
runeEditor                         → config, commands (parseScript)
zombies                            → config, physics, hex, blocks, pigs (fireAhead, shoreYaw, isOpen, wrapAngle, SWIM_REAIM_S)
zombieRenderer                     → config, zombies (SWING_S…), prewarm, lightShader, zombieModel, three (§104)
watcher                            → config, hex, blocks, raycast, physics (playerIntersectsBlock), daynight (isDayTime), support (isLoadBearing)
watcherRenderer                    → watcher (WATCHER_EYE_Y), watcherModel, three (§104)
main                               → everything except three (renderer, atlas, pigRenderer, campfireRenderer,
                                     fallingRenderer, particles, zombieRenderer and watcherRenderer are the three-importing
                                     modules)
# v0.9 Survival (§42–§49). Beyond DESIGN-survival §9.1, these edges were adjudicated in (all leaf-ward; still acyclic):
#   harvest → coords (forEachEditedCell), survivalControl → hex (HEX_DIRS), containers → inventory (stack helpers),
#   vitals → blocks, climate (soft landings, bodyTarget), climate → hex (hexToWorld), particles → tiles (paintTile).
items                              → blocks
inventory                          → config, items
containers                         → config, blocks, inventory
harvest                            → config, blocks, items, coords
survivalControl                    → config, blocks, items, harvest, hex
crafting                           → config, blocks, hex, items         (pack access through PackOps only)
cooking                            → config, blocks
climate                            → config, blocks, hex
vitals                             → config, blocks, climate
survival                           → config, items, vitals, climate
itemArt                            → (nothing)
itemIcons                          → config, items, atlas, itemArt
packUI                             → config, items            (the ItemIcons are handed in by main)
storage                            → … + items, cooking (fire-spot validation)
commands                           → … + items
hud                                → … + items, itemIcons
handbook                           → config, blocks, items, crafting, harvest, climate, vitals, cooking (read-only data and pure functions)
handbookUI                         → handbook (buildChapters, inlineParts)
main                               → … + all of the above, handbook and handbookUI (static imports, §49)
# v0.10 circuits (§50–§58; DESIGN-circuits §6.1). Adjudicated beyond the design (all leaf-ward; still acyclic): infall → blocks,
#   hex; circuitGeometry → coords; audio → circuitSounds; devicePanel → circuitStore, circuits (pure helpers), atlas.
circuitParts                       → config, blocks, hex
circuitTiles, circuitSounds        → (nothing)
tiles                              → … + circuitTiles
circuitStore                       → config, blocks, coords, circuitParts
circuits                           → config, blocks, coords, hex, noise, circuitParts, circuitStore
infall                             → config, blocks, hex
vortexMath                         → config
vortexRenderer                     → three, config, vortexMath
circuitGeometry                    → config, blocks, hex, noise, coords, circuitParts
circuitRenderer                    → three, config, circuitGeometry
pickerModel                        → blocks, circuitParts
pickerUI                           → config, blocks, atlas, pickerModel
devicePanel                        → config, circuitParts, circuitStore, circuits, atlas
menus                              → … + pickerUI
storage                            → … + circuitStore
audio                              → … + circuitSounds
main                               → … + all of the above (vortexRenderer and circuitRenderer import three)
# §91 avatars and the third-person view (all leaf-ward; still acyclic):
avatars                            → (nothing)
modelKit, paintKit                 → (nothing)
figureKit                          → modelKit, paintKit
avatarModel                        → modelKit, paintKit, figureKit, avatars
avatarMotion                       → config
viewCamera                         → config, blocks, raycast
avatarRenderer                     → three, config, avatars, avatarModel, avatarMotion, lightShader, prewarm, heldItem
# §104 the zombies, the Watcher and the figure (all leaf-ward; still acyclic):
zombieModel                        → modelKit, paintKit, figureKit
watcherModel                       → modelKit, paintKit, figureKit
phantomRenderer                    → three, prewarm, sleep, modelKit, figureKit
pilotModels                        → modelKit, paintKit, figureKit, avatarModel, avatars, zombieModel (the pilot's walker is the game's)
avatarMenu                         → avatars
diagnostics                        → … + avatars, viewCamera, creativePicks (the ?avatar=, ?view= and ?hold= params)
main                               → … + avatars, avatarMotion, avatarRenderer, avatarMenu, viewCamera, physics (isUnderSurface)
```

## 2. `src/config.js` (exact — already written)

See the file. Names used below: `CHUNK_SIZE, WORLD_HEIGHT, CHUNK_AREA, CHUNK_VOLUME, SEA_LEVEL, MIN_TERRAIN_HEIGHT,
MAX_TERRAIN_HEIGHT, RENDER_DISTANCE, DATA_RADIUS_EXTRA, UNLOAD_RADIUS_EXTRA, BUILD_BUDGET_MS, MAX_BUILDS_PER_UPDATE,
LOADING_BUDGET_MS, REACH, BREAK_REPEAT_S, PLACE_REPEAT_S, ATLAS_TILE_PX, ATLAS_TILES_PER_ROW, ATLAS_SIZE_PX, TILE_UV,
UV_INSET, WATER_SURFACE_HEIGHT, AO_CURVE, TOP_UV_SCALE, FOG_FAR_CHUNK_MARGIN, PLAYER_WIDTH, PLAYER_HEIGHT, EYE_HEIGHT,
SNEAK_EYE_HEIGHT, GRAVITY, JUMP_VELOCITY, TERMINAL_VELOCITY, WALK_SPEED, SPRINT_SPEED, SNEAK_SPEED, FLY_SPEED,
FLY_SPRINT_SPEED, FLY_VERTICAL_SPEED, GROUND_ACCEL, AIR_ACCEL, WATER_ACCEL, WATER_GRAVITY, WATER_MAX_SINK, SWIM_UP_SPEED,
SWIM_EXIT_JUMP, WATER_SPEED_FACTOR, MAX_SUBSTEP_DT, MAX_FRAME_DT, COLLISION_EPS, FOV, SPRINT_FOV, CAMERA_NEAR,
CAMERA_FAR, MOUSE_SENSITIVITY, PITCH_LIMIT, MAX_PIXEL_RATIO, DOUBLE_TAP_MS, DOUBLE_TAP_SPACE_MS, DAY_LENGTH_SECONDS,
START_TIME, AUTOSAVE_INTERVAL_S, HOTBAR_SIZE, VERSION`; save slots (§41): `SAVE_SLOTS = 6, MAX_WORLD_NAME_CHARS = 24,
STORAGE_QUOTA_ESTIMATE = 5 * 1024 * 1024`.
`VERSION = '0.10.0'`; `package.json` and `package-lock.json` carry the same version and the title footer in `index.html` reads
`Caelancraft v<major>.<minor>` (`v0.10`) — bump all four together (wave0.test.js checks they agree). Render/data/unload radii are
**hex distances** in chunk coordinates. `FACE_SHADE` moved to `hex.js` (it derives from the face normals).
`TOP_UV_SCALE = √3/2` (hex caps are inscribed in their tile).
Commands / runes: `GAME_SECONDS_PER_DAY, MAX_FILL_CELLS, MAX_TOTAL_EDITS, MAX_CELLS_PER_FRAME, MAX_COMMANDS_PER_FRAME,
MAX_RUNNING_SCRIPTS, MAX_CHAIN_HOPS, CHAIN_DELAY_S, MAX_RUNES, MAX_RUNE_SCRIPT_CHARS, MAX_RUNE_SCRIPT_LINES, MAX_RUNE_LABEL_CHARS,
WAIT_MIN_S, WAIT_MAX_S, REPEAT_MIN_S, REPEAT_MAX_S, STEP_COOLDOWN_MAX_S, AREA_MAX_RADIUS, AREA_MAX_HEIGHT, MAX_CONSOLE_LINES,
CONSOLE_HISTORY, CHAT_LINES, CHAT_LINE_MS` (values in the file; §26–§28 use them by name).
Block physics (v0.8, §33–§38): `PHYSICS_TICK_S, WATER_TICKS, PHYSICS_TICK_BUDGET_MS, MAX_CELL_UPDATES_PER_TICK,
MAX_SUPPORT_VISITS_PER_TICK, SUPPORT_STARVED_VISITS, MAX_PARKED_UPDATES, MAX_PENDING_SUPPORT_SEEDS, LAZY_COALESCE_UPDATES,
UNDO_WINDOW_S, UNDO_MAX_CELLS, LAZY_MESH_BUDGET_MS, MAX_FALLING, MAX_TUMBLING, MAX_COLUMN_FALL, FALLER_RADIUS, FALLER_HEIGHT,
TUMBLE_SUBSTEP, TUMBLE_AIR_DRAG, TUMBLE_GROUND_FRICTION, LANDING_DUST_PER_FRAME, PARTICLE_CAPACITY, PHYSICS_SOUND_RANGE,
BOOM_SOUND_RANGE, SPLASH_MIN_INTERVAL_S, HISS_MIN_INTERVAL_S, FIZZLE_MIN_INTERVAL_S, WATER_CURRENT, DRAIN_MAX_RADIUS, DRAIN_DEFAULT_RADIUS, SUPPORT_LIMIT,
TREE_MAX_CELLS, TREE_MAX_TOPPLING, TREE_QUEUE_GAP_S, TREE_SHAKE_S, TREE_THETA0, TREE_CAUSE_RANGE, BARREL_FUSE_S, MAX_LIT_BARRELS,
MAX_EXPLOSIONS_PER_FRAME, MAX_DEBRIS, BLAST_RADIUS, BLAST_MAX_RADIUS, BLAST_CHAIN_WINDOW_S, BLAST_CHAIN_DISTANCE, BLAST_IMPULSE,
BLAST_MIN_UP, BLAST_SHAKE_RANGE, BLAST_FLASH_S`; water as built (§35): `WATER_SOURCE_NEIGHBOURS, WADE_DEPTH, WADE_SPEED_FACTOR`;
collapse and trees as built (§36): `TREE_LEAF_RADIUS, TREE_LEAF_ABOVE, TREE_MAX_QUEUED, TREE_SHAKE_ANGLE, TREE_SHAKE_WOBBLES,
TREE_SUBSTEP_S, TREE_KNOCK_RADIUS, TREE_KNOCK_SPEED, TREE_KNOCK_UP, TREE_LEAF_PARTICLES, LEAF_DECAY_RANGE, LEAF_DECAY_S`; explosives
as built (§37): `BARREL_TIMER_FUSE_MIN_S, BARREL_TIMER_FUSE_MAX_S, MAX_FUSE_TIMERS, BARREL_HISS_S, BARREL_PULSE_SCALE,
BARREL_PULSE_HZ, BLAST_JITTER, DEBRIS_SPEED_MIN, DEBRIS_SPEED_MAX, DEBRIS_UP_MIN, DEBRIS_UP_MAX, DEBRIS_SPIN, BLAST_DUST_CELLS,
BLAST_FLASH_INTENSITY, BLAST_SHAKE_S, BLAST_SHAKE_AMPLITUDE`
(values in the file, section "Block physics"). Every physics tunable lives there.
`PLAYER_WIDTH = 0.56`: `PLAYER_WIDTH / 2` MUST stay below `HEX_SIZE / 2 ≈ 0.289` (physics.js throws at import otherwise) — every
1-cell-wide passage is pinched to exactly one edge length (`HEX_SIZE ≈ 0.577`) by the two wall corners flanking the shared edge, and
the player must fit through it; that bound also implies the `< HEX_INRADIUS` bound the 7-column collider needs. `FOG_FAR_CHUNK_MARGIN = -1`.
v0.9 Survival (section "Survival (§42–§49)", values per DESIGN-survival §9.2): `GEN_LATEST 2; PACK_SLOTS 27, WEAR_SLOTS 3, BASKET_SLOTS
18, REMAINS_SLOTS 30, MAX_CONTAINERS 1024; FIRE_SPOTS 7, MAX_FIRE_SLOTS 256; CAMPFIRE_FUEL_START_S 300, CAMPFIRE_FUEL_MAX_S 1200,
FUEL_STICK_S 40, FUEL_LOG_S 300, RELIGHT_HOLD_S 3; STATION_RANGE 3, STATION_WORK_RANGE 16, MAX_CRAFT_JOBS 8; STAT_MAX 100, BREATH_MAX_S
20, BREATH_REFILL_PER_S 5; BODY_TEMP_NORMAL 37, BODY_TEMP_MIN 25, BODY_TEMP_MAX 45, SICK_MAX_S 600, HEAL_MAX 50; FALL_SAFE_SPEED 13.5,
FALL_DAMAGE_K 0.1, CRUSH_DAMAGE_PER_CELL 6; ATTACK_REPEAT_S 0.55, DIG_TICK_S 0.25, USE_REPEAT_GAP_S 0.25, GULP_GAP_S 0.5, TAP_HOLD_S 4;
PIG_HEALTH 5, PIG_REPOP_CHECK_S 150, PIG_REPOP_TARGET 3, PIG_REPOP_RADIUS 64, PIG_REPOP_MIN 24, PIG_REPOP_MAX 48; ZOMBIE_DAMAGE 8,
FIRE_BURN_DAMAGE 4; REGROW_MEAN_S 600, MAX_REGROW_TRACKED 4096`. HOTBAR_SIZE (9) is also the pack's hotbar.
(`GEN_LATEST` is 5 since §85: 3 in §76, 4 in §79.)

## 3. `src/types.js` (exact — already written)

Typedefs: `BlockId, ChunkKey, FaceIndex (0..7), RenderLayer, Vec3, GetBlockFn ((q, y, r) → BlockId), ChunkData, GetChunkDataFn
((cq, cr) → ChunkData|null), MeshData (+ indexCount), ChunkMeshData, RaycastHit ({q, y, r, face, nx, ny, nz, distance, blockId}),
ColumnInfo, WorldGen (getColumn(q, r), generateChunk(cq, cr)), PlayerState, PlayerInput, SkyState, EditsJSON, Rune, RunesJSON,
SaveData (version 2, optional `runes`), SmokeResult, GameContext (+ runCommand, runes, runner)`. Import in JSDoc as `/** @typedef {import('./types.js').MeshData} MeshData */`.
v0.9: `ItemStack, ItemDef, ToolDef, FoodDef, WearDef, SurvivalJSON, ContainersJSON, FireSlotsJSON`; `SaveData` gains `gen?, mode?,
survival?, containers?` and `version: 2|3`; `PlayerState.landSpeed?`; `PlayerInput.speedFactor?`; `GameContext` lists the v0.8 / v0.9 members main hands to
diagnostics (`physics?, zombies?, watcher?, survival?, pack?, setMode?, getMode?, urlMode?, selectSlot?, interact?, digTargeted?,
useSelected?`, §49). (worldgen.js types its generator locally as `SurvivalWorldGen`.)

## 4. `src/coords.js` (exact — already written)

`floorDiv(a,n)`, `mod(a,n)`, `worldToChunk(w)` (cell coordinate → chunk coordinate), `worldToLocal(w)`, `chunkKey(cq,cr)`,
`parseChunkKey(key)` (strict inverse: anything not matching `/^(-?\d+),(-?\d+)$/` → `[NaN, NaN]`), `localIndex(lq,ly,lr)`,
`indexToLocal(index)`, `columnIndex(lq,lr)`, `inHeightRange(y)`,
`yawToForward(yaw) → [fx,fz] = [-sin, -cos]`, `yawToRight(yaw) → [cos, -sin]`,
`lookDirection(yaw,pitch) → [-sin(yaw)cos(pitch), sin(pitch), -cos(yaw)cos(pitch)]`,
`forEachEditedCell(edits, id, fn(q, y, r))` (v0.7: every World.edits entry with that id; malformed chunk keys skipped);
`forEachEditedCellIn(edits, cq, cr, id, fn(q, y, r))` (the same for one chunk's edits: the pennants' and campfires'
`onChunkLoaded`, §101.4).
v0.8: `packCell(q, y, r)` → `((q + 2^20)·2^21 + (r + 2^20))·128 + y`, one exact double below 2^49 (the physics queues'
numeric cell key); `unpackCell(key, out = [0,0,0])` → `out = [q, y, r]`.
The cube face tables (`FACE_*`, `FACE_VERTS`) are gone; face geometry is in `hex.js`.

## 4a. `src/hex.js` (exact — already written)

```js
export const SQRT3, HEX_SIZE = 1/√3, HEX_INRADIUS = 0.5, HEX_ROW_SPACING = √3/2, HEX_AREA = √3/2;
export const SIDE_FACE_COUNT = 6, FACE_TOP = 6, FACE_BOTTOM = 7, FACE_COUNT = 8;
export const HEX_DIRS            // [[1,0],[0,1],[-1,1],[-1,0],[0,-1],[1,-1]]  index = side face
export const FACE_OPPOSITE       // [3,4,5,0,1,2,7,6]
export const FACE_NAMES          // ['E','SE','SW','W','NW','NE','top','bottom']
export const FACE_NORMALS        // [nx,ny,nz] × 8; side j = (cos 60°j, 0, sin 60°j) exactly (0.5 / √3/2 literals)
export const HEX_CORNERS         // [dx,dz] × 6; corner k at angle 60°k − 30°, |corner| = HEX_SIZE
export const SHADE_KEY_ANGLE = π/12 // 15°: not a multiple of 30°, so no two side faces share a shade
export const FACE_SHADE          // top 1.0, bottom 0.55, sides 0.8 + 0.1·(n · key) with key at SHADE_KEY_ANGLE (rounded to 3 dp): all six distinct
export const CHUNK_SPACING = 16, CHUNK_RING_INRADIUS = 16·√3/2;
export function hexToWorld(q, r) → [x, z]              // (q + r/2, r·√3/2)
export function worldToHexFrac(x, z) → [qf, rf]
export function hexRound(qf, rf) → [q, r]              // cube rounding; never −0
export function worldToHex(x, z) → [q, r]
export function hexLength(dq, dr), hexDistance(q1, r1, q2, r2), hexNormSq(dq, dr) (= dq² + dq·dr + dr² ∝ world distance²)
export function hexNeighbor(q, r, j) → [q, r];  faceNeighbor(q, y, r, face) → [q, y, r];  hexDiscCount(radius) = 3r² + 3r + 1
export function chunkOrigin(cq, cr) → [x, z]           // = hexToWorld(cq*16, cr*16): where the renderer places the chunk mesh
export function hexSignedDistance(hx, hz, px, pz)      // < 0 inside, 0 on the boundary, > 0 outside (to the nearest edge segment)
export function hexContains(q, r, px, pz)
export function hexCircleContact(hx, hz, px, pz, radius, out) // STRICT overlap decided on depth = radius − dist (> 0 on every true; an exactly
                                                       // tangent circle is NOT a contact); writes out.depth, out.nx/out.nz (unit push, hexagon → circle)
```
Invariants: `worldToHex(hexToWorld(q, r) + any offset inside the hexagon) === [q, r]`; `hexToWorld(HEX_DIRS[j])` is a unit
vector equal to `FACE_NORMALS[j]`; the midpoint of corners `j, j+1` equals `FACE_NORMALS[j] · HEX_INRADIUS`.

## 5. `src/blocks.js` (exact — already written)

> **v0.10 amendment (§50):** ids 95–114 (the circuit parts), `BLOCK_COUNT` 115, tiles 160–194, `BlockDef.icon`, `POWDER_KEG` (= BLAST_BARREL 75) and `BLOCK_ALIASES`, BLACK_HOLE unplaceable and unmeshed, `PICKER_ORDER` 99.
>
> **v0.10 amendment (§59):** `BlockDef.shape` (`'prism'` default | `'cross'` | `'decal'`) and `getBlockShape(id)`; the wild plants are crossed sprites and the ground litter floor decals.
>
> **v0.15 amendment (§78):** the wild plants are `'model'` (small 3D models, `plantModels.js`); `'cross'` is withdrawn. The shapes are `'prism'` | `'model'` | `'decal'` | `'litter'`.
> **§105 amendment:** every plant, farm block and piece of litter (`'model'` or `'litter'`) is a hex-faceted kit model on the plant atlas, in three levels of detail; `'model'` without a kit model is the furniture's box model (§85).
>
> **Farming amendment (§80):** ids 133–150 (nine planted blocks, nine sprouts: `'model'`, not placeable), `BLOCK_COUNT` 151, tiles 205–206, `CROP_ROWS`, `FARM_IDS`, `isFarmBlock`; `isPopOff` and `POP_OFF_IDS` (39 ids) include them, `isPlant` and `PLANT_IDS` do not.
>
> **Plants amendment (§81):** ids 151–158 (FERN … ALOE: eight more wild plants, `'model'`; the picked Nightshade not placeable), `BLOCK_COUNT` 159, tiles 218–224 (`TILE_IDS` 183), `PICKER_ORDER` 115; `isPlant` / `PLANT_IDS` (25 ids) and `isPopOff` / `POP_OFF_IDS` (47 ids) include them.
>
> **Water amendment (§83):** ids 159–162 (`WATER_LOW`, `WATER_SHALLOW`, `TAINTED_WATER_LOW`, `TAINTED_WATER_SHALLOW`: sources at a lower depth, not placeable), `BLOCK_COUNT` 163; `isWater`, `isWaterSource`, `isFallThrough` include them; `waterLevel` 5 and 3, `waterSurfaceHeight` 0.55 and 0.22; new `isTaintedWater`, `waterDepth`, `waterAtDepth`.
>
> **Aquifer amendment (§89):** id 173 (`AQUIFER`: a solid opaque prism of wet rock, not breakable, not placeable), `BLOCK_COUNT` 174, tiles 238–239 (`TILE_IDS` 195); new `isDeepRock` (BEDROCK or AQUIFER: what nothing breaks).
>
> **Homestead amendment (§85):** ids 163–172 (`SPRING`, `SPRING_DRAWN`: solid opaque prisms, not placeable; `WELL`, `WELL_DRAWN`, `RAIN_BARREL`, `RAIN_BARREL_1`..`_3`: solid `'model'` blocks; `GRASS_BED`, `BED`: walk-over `'model'` blocks), `BLOCK_COUNT` 173, tiles 207, 225–227 and 232–237 (`TILE_IDS` 193), `PICKER_ORDER` 119; new `HOMESTEAD_IDS`, `FURNITURE_MODEL_IDS`, `isSpring`, `isWell`, `isRainBarrel`. `'model'` is no longer only the plants' shape.
>
> **Light amendment (§62):** GLOWSTONE now really glows: it, the CAMPFIRE and the TORCH emit block light (15, 14, 13); leaves, water and ice dim light (`light.js` LIGHT_EMISSION / LIGHT_OPACITY).

Block ids (`BLOCK.*`): `AIR 0, STONE 1, GRASS_BLOCK 2, DIRT 3, COBBLESTONE 4, OAK_PLANKS 5, BEDROCK 6, WATER 7,
SAND 8, GRAVEL 9, OAK_LOG 10, OAK_LEAVES 11, GLASS 12, COAL_ORE 13, IRON_ORE 14, GOLD_ORE 15, DIAMOND_ORE 16,
SANDSTONE 17, SNOW_BLOCK 18, SNOWY_GRASS 19, BRICKS 20, BOOKSHELF 21, STONE_BRICKS 22, WOOL_WHITE 23, WOOL_RED 24,
RUNE_BLOCK 25`, then the v0.4 batch (appended so v2 saves keep their ids): `SPRUCE_LOG 26, SPRUCE_PLANKS 27, SPRUCE_LEAVES 28,
BIRCH_LOG 29, BIRCH_PLANKS 30, BIRCH_LEAVES 31, GRANITE 32, DIORITE 33, ANDESITE 34, SLATE 35, MOSSY_COBBLESTONE 36,
MOSSY_STONE_BRICKS 37, OBSIDIAN 38, CLAY 39, RED_SAND 40, ICE 41, PACKED_ICE 42, COAL_BLOCK 43, IRON_BLOCK 44, GOLD_BLOCK 45,
DIAMOND_BLOCK 46, COPPER_BLOCK 47, GLOWSTONE 48, HONEYCOMB_BLOCK 49, HAY_BALE 50, PUMPKIN 51, WOOL_ORANGE 52, WOOL_YELLOW 53,
WOOL_LIME 54, WOOL_GREEN 55, WOOL_CYAN 56, WOOL_LIGHT_BLUE 57, WOOL_BLUE 58, WOOL_PURPLE 59, WOOL_MAGENTA 60, WOOL_PINK 61,
WOOL_BROWN 62, WOOL_BLACK 63, WOOL_GRAY 64, WOOL_LIGHT_GRAY 65`, v0.5 `BLACK_HOLE 66` (§29), v0.7 `CAMPFIRE 67` (§32).
v0.8 (block physics, §33–§37): `WATER_FLOW_1 … WATER_FLOW_6 68…73, WATER_FALL 74, BLAST_BARREL 75`; **`BLOCK_COUNT = 76`**
(68 before v0.8). All v0.4 blocks are solid, breakable and
placeable, use existing sound groups, and are never emitted by worldgen. Spruce/birch leaves are cutout with `cullSame: false`
(like oak); ICE is solid, non-opaque, `LAYER_TRANSLUCENT`, `cullSame: true`; PACKED_ICE is opaque. Logs and hay bales use
`tiles(side, end)`; pumpkin `tiles(side, top)`. GLOWSTONE only looks lit (no block-light engine). `RUNE_BLOCK` ("Rune Block") is solid, opaque, breakable, placeable, soundGroup stone, tile
RUNE on all faces; its script lives in `runes.js` (§27), never in the chunk array. Worldgen never emits it.

Tile ids (`TILE.*`): `STONE 0, DIRT 1, GRASS_TOP 2, GRASS_SIDE 3, COBBLESTONE 4, OAK_PLANKS 5, BEDROCK 6, WATER 7,
SAND 8, GRAVEL 9, OAK_LOG_SIDE 10, OAK_LOG_END 11, OAK_LEAVES 12, GLASS 13, COAL_ORE 14, IRON_ORE 15, GOLD_ORE 16,
DIAMOND_ORE 17, SANDSTONE_TOP 18, SANDSTONE_SIDE 19, SNOW 20, SNOWY_GRASS_SIDE 21, BRICKS 22, BOOKSHELF 23,
STONE_BRICKS 24, WOOL_WHITE 25, WOOL_RED 26, RUNE 27`, v0.4 `SPRUCE_LOG_SIDE 28, SPRUCE_LOG_END 29, SPRUCE_PLANKS 30,
SPRUCE_LEAVES 31, BIRCH_LOG_SIDE 32, BIRCH_LOG_END 33, BIRCH_PLANKS 34, BIRCH_LEAVES 35, GRANITE 36, DIORITE 37, ANDESITE 38,
SLATE 39, MOSSY_COBBLESTONE 40, MOSSY_STONE_BRICKS 41, OBSIDIAN 42, CLAY 43, RED_SAND 44, ICE 45, PACKED_ICE 46, COAL_BLOCK 47,
IRON_BLOCK 48, GOLD_BLOCK 49, DIAMOND_BLOCK 50, COPPER_BLOCK 51, GLOWSTONE 52, HONEYCOMB 53, HAY_BALE_SIDE 54, HAY_BALE_TOP 55,
PUMPKIN_SIDE 56, PUMPKIN_TOP 57, WOOL_ORANGE 58 … WOOL_LIGHT_GRAY 71` (wool in BLOCK order), v0.5 `BLACK_HOLE 72`, v0.7 `CAMPFIRE_SIDE 73, CAMPFIRE_TOP 74`, `MISSING 255`.
v0.8 `BARREL_SIDE 75, BARREL_TOP 76`. `TILE_IDS` = array of all 78 tile ids.
**Water family** (WATER, FLOW_1..6, FALL): `liquid: true, solid: false, opaque: false, LAYER_TRANSLUCENT, breakable: false`;
FLOW/FALL are `placeable: false`, named `water_flow_k` / `water_fall`, tiles = WATER on every face. **BLAST_BARREL** ("Blast
Barrel"): solid, opaque, placeable, breakable, soundGroup wood, `tiles(BARREL_SIDE, BARREL_TOP)` (lid on top and bottom).
`BlockDef.gravity` (default false) is true for SAND, RED_SAND, GRAVEL. `UNLOADED = 255` is the sentinel `World.peekBlock`
returns for unloaded chunks (never a block id; every predicate treats it like AIR). v0.8 helpers: `isGravityBlock(id)`,
`isWater(id)` (the family), `isWaterSource(id)` (WATER only), `waterLevel(id)` (WATER, FALL → 7; FLOW_k → k; else 0),
`isFallThrough(id)` (AIR, CAMPFIRE and the whole water family — a WATER source too since the water feature, §35.6 — NOT UNLOADED),
`isLeaves(id)`, `isLog(id)` (oak, spruce, birch), `waterSurfaceHeight(id, aboveId)` (§35.4: 0 for non-water; 1 when `aboveId` is water;
else `WATER_SURFACE_HEIGHT` for WATER / FALL and `k/7 · WATER_SURFACE_HEIGHT` for FLOW_k).

Layers: `LAYER_OPAQUE 0` (everything else), `LAYER_CUTOUT 1` (OAK/SPRUCE/BIRCH_LEAVES, GLASS), `LAYER_TRANSLUCENT 2` (WATER, ICE).

Biomes: `BIOME.OCEAN 0, BEACH 1, PLAINS 2, FOREST 3, DESERT 4, SNOWY 5, MOUNTAINS 6, SNOWY_PEAKS 7`, `BIOME_NAMES`.

v0.9 Survival (§47): blocks 76–94 (COPPER_ORE … FIRE_PIT, **`BLOCK_COUNT = 95`**), tiles 77–104 (`TILE_IDS` 115 entries; 250–252 are the
Watcher's, 240–245 the zombie's), `PICKER_ORDER` 80 entries, `PLANT_IDS`, `POP_OFF_IDS` and `isPlant, isLitter, isPopOff, isStation,
isContainerBlock`. Plants, litter, REMAINS and FIRE_PIT are cutout, walk-through, not replaceable and not fall-through.

`BLOCKS[id]` → `{ id, name, displayName, tiles:[8], solid, opaque, liquid, breakable, placeable, cullSame, layer, soundGroup }`.
`tiles` has **8 entries indexed by face**: six sides, then top (6), then bottom (7).
Functions: `getBlockDef(id)` (unknown → the AIR def), `isSolid, isOpaque, isLiquid, isBreakable, isPlaceable,
isReplaceable (AIR or liquid), isTargetable (not AIR and not liquid), getRenderLayer, getFaceTile(id, face 0..7),
shouldRenderFace(a, b), tileToUV(tile) → [u0, v0, u1, v1]`. Re-exports `FACE_TOP, FACE_BOTTOM` from hex.js.
Constants: `DEFAULT_HOTBAR` (9 ids), `PICKER_ORDER` (all 67 placeable ids, once each, grouped stone / earth / wood / minerals /
wool / special, ending CAMPFIRE, BLAST_BARREL, BLACK_HOLE, RUNE_BLOCK, WATER), `SOUND_GROUPS`.
v0.7: `BlockDef.meshed` (default true) and `isMeshed(id)`. A block with `meshed: false` (only CAMPFIRE) is skipped by the mesher
and drawn by its own model; its tiles are used only for icons.

Culling rule (`shouldRenderFace(a, b)`, `a` = this block, `b` = neighbour across the face):
```
if a === AIR            → false
if isOpaque(a)          → !isOpaque(b)
if b === a              → !BLOCKS[a].cullSame        (water/glass: cull; leaves: render)
otherwise               → !isOpaque(b)
```
UV rule: `tileToUV(t)`: `tx = t % 16, ty = floor(t/16)`, `u0 = tx*TILE_UV + UV_INSET`, `u1 = (tx+1)*TILE_UV − UV_INSET`,
`v0 = ty*TILE_UV + UV_INSET` (image top), `v1 = (ty+1)*TILE_UV − UV_INSET` (image bottom).

## 6. `src/chunk.js` (exact — already written)

> **Light amendment (§62):** a Chunk also has `light` (Uint8Array(CHUNK_VOLUME) | null — sky << 4 | block per cell, same index as `blocks`), `lightTop` (Uint8Array(CHUNK_AREA) | null) and `lightSlot` (−1); World's LightEngine fills them.

```js
export class Chunk {
  constructor(cq, cr, data)   // data: ChunkData; arrays adopted, not copied. Missing data → zero-filled arrays.
  cq; cr; key;                // key = chunkKey(cq, cr)
  blocks; biomes; heights;    // Uint8Array(CHUNK_VOLUME), Uint8Array(CHUNK_AREA), Uint8Array(CHUNK_AREA)
  dirty = true;               // needs (re)meshing
  lazy = false;               // v0.8: dirty only through lazy writes (World §9.2) — re-meshed under LAZY_MESH_BUDGET_MS
  coalesce = false;           // … and only through 'coalesce' writes (World §9.2): waits LAZY_COALESCE_UPDATES calls between meshes
  meshedAt = -Infinity;       // World.update call count of its last mesh
  meshed = false;             // has been handed to the renderer at least once
  get(lq, ly, lr)             // BlockId; returns AIR (0) when out of range
  set(lq, ly, lr, id)         // returns true iff the value changed (then dirty = true); false when out of range
}
```
A `Chunk` structurally satisfies `ChunkData`.

## 7. `src/noise.js`

```js
export function hashString(str)            // FNV-1a 32-bit over UTF-16 code units → uint32
export function normalizeSeed(seed)        // number: integer → >>>0; other number → hashString(String(n));
                                           // string matching /^-?\d+$/ → Number(s) >>> 0; other string → hashString(s);
                                           // undefined/null → 0
export function mulberry32(seed)           // → () => number in [0,1). Deterministic for a given uint32 seed.
export function hash2(x, z, seed)          // → uint32; inputs coerced with |0
export function hash3(x, y, z, seed)       // → uint32
export function rand2(x, z, seed)          // hash2 / 2^32 in [0,1)
export function rand3(x, y, z, seed)       // hash3 / 2^32 in [0,1)
export function lerp(a, b, t)
export function clamp(x, lo, hi)
export function smoothstep(e0, e1, x)      // Hermite; 0 for x<=e0, 1 for x>=e1
export function createNoise(seed)          // seed uint32 → NoiseFn
/** @typedef {{ noise2D(x,y):number, noise3D(x,y,z):number,
 *   fbm2D(x,y,octaves=4,lacunarity=2,gain=0.5):number, fbm3D(x,y,z,octaves=4,lacunarity=2,gain=0.5):number }} NoiseFn */
```
Algorithm: Gustavson simplex noise (public domain). Permutation table shuffled with `mulberry32(seed)`.
2D: `F2 = 0.5*(√3−1)`, `G2 = (3−√3)/6`, 12 gradients, result ×70; 3D: `F3 = 1/3`, `G3 = 1/6`, result ×32. Clamp to [−1,1].
fBm sums octaves with amplitude `gain^i`, frequency `lacunarity^i`, divided by Σ amplitude so range stays [−1,1].
Hash (additive pre-mix — an XOR pre-mix makes hash(x,z) === hash(-x,-z) for a third of all cells, mirroring trees/ores around spawn):
`h = (imul(x|0, 0x27d4eb2d) + imul(y|0, 0x165667b1) + imul(z|0, 0x9e3779b1) + (seed|0)) | 0; h = imul(h ^ (h>>>15), 0x85ebca6b);
h = imul(h ^ (h>>>13), 0xc2b2ae35); h ^= h>>>16; return h>>>0` (hash2 = hash3 with y = 0x5bd1e995).
Different seeds must give uncorrelated fields. Never call `Math.random`.

## 8. `src/worldgen.js`

```js
export function createWorldGen(seed)       // seed: string|number → WorldGen
/** @typedef {{ seed:number, getColumn(q,r):ColumnInfo, generateChunk(cq,cr):ChunkData }} WorldGen */
/** @typedef {{ height:number, biome:number, temperature:number, humidity:number }} ColumnInfo */
export const TREE_CELL = 6;
export const TREE_DENSITY = [0, 0, 0.06, 0.7, 0, 0.06, 0, 0];   // index = BIOME id
export const ORE_TABLE = [ /* see below */ ];
```
`seed` is normalised with `normalizeSeed`. Internal noise instances use derived seeds `hash3(seed, salt, 0, 0)`,
salts 1..8: `nCont, nDetail, nMount, nTemp, nHumid, nCaveA, nCaveB, nCavern`.

**Continuous noise is sampled at the cell's WORLD position** `(wx, wz) = hexToWorld(q, r)` so terrain, climate and caves are
isotropic (not sheared along the axial axes). **Discrete hashes** (bedrock, dirt depth, ores, trees) use the integer cell
coordinates `(q, r)`.

### 8.1 `getColumn(q, r)` — pure per column. All chunk decisions that must agree across chunk borders
(trees, spawn) depend ONLY on this function.
```
(wx, wz) = hexToWorld(q, r)
c    = nCont.fbm2D(wx/500, wz/500, 3)
d    = nDetail.fbm2D(wx/50, wz/50, 2)
mRaw = nMount.fbm2D(wx/250, wz/250, 2);  m = clamp((mRaw - 0.25) / 0.75, 0, 1)
T    = nTemp.fbm2D(wx/400 + 1000, wz/400, 2)
H    = nHumid.fbm2D(wx/400, wz/400 + 1000, 2)
isDesert = T > 0.35 && H < 0
height = clamp(round(66 + c*14 + d*(isDesert ? 2 : 4) + m*m*48), MIN_TERRAIN_HEIGHT, MAX_TERRAIN_HEIGHT)
biome  = height <= SEA_LEVEL-2 ? OCEAN : height <= SEA_LEVEL+2 ? BEACH : height >= 92 ? SNOWY_PEAKS
       : height >= 84 ? MOUNTAINS : T < -0.35 ? SNOWY : isDesert ? DESERT : H > 0.15 ? FOREST : PLAINS
return { height, biome, temperature: T, humidity: H }
```
### 8.2 `generateChunk(cq, cr)` → fresh `ChunkData` (never reuses arrays). Steps, in order:
1. **Columns.** For each `lq, lr`: `q = cq*16+lq, r = cr*16+lr`, `col = getColumn(q, r)`; `heights[ci] = col.height`,
   `biomes[ci] = col.biome` (`ci = columnIndex(lq, lr)`). Fill `y = 0..height`:
   - `y === 0` → BEDROCK; `y === 1` → BEDROCK if `rand3(q,1,r,seed) < 0.5`; `y === 2` → BEDROCK if `rand3(q,2,r,seed) < 0.15`.
   - top block (`y === height`) and filler (`height-fillerDepth <= y < height`) by biome:
     OCEAN: top/filler = `height >= 58 ? SAND : GRAVEL`, depth 3. BEACH: SAND, depth 3. PLAINS/FOREST: top GRASS_BLOCK,
     filler DIRT depth `3 + (hash2(q, r, seed) & 1)`. SNOWY: top SNOWY_GRASS, filler DIRT depth 3. DESERT: top SAND,
     filler SAND depth 3, then SANDSTONE for the next 3 blocks below the sand. MOUNTAINS: STONE everywhere.
     SNOWY_PEAKS: top SNOW_BLOCK, STONE below. Everything else STONE.
   - Then `y = height+1 .. SEA_LEVEL` → WATER (only when `height < SEA_LEVEL`).
2. **Caves.** For each column with `(wx, wz) = hexToWorld(q, r)`, `y = 6 .. height-4` (inclusive), skipping
   `y > SEA_LEVEL-12` when biome is OCEAN or BEACH: `a = nCaveA.noise3D(wx/40, y/28, wz/40)`,
   `b = nCaveB.noise3D(wx/40 + 300, y/28, wz/40 − 300)`, `taper = y < 12 ? (y-6)/6 : 1`. Carve (set AIR) if
   `|a| < 0.12*taper && |b| < 0.12*taper`, or if `y < 45 && nCavern.fbm3D(wx/70, y/50, wz/70, 2) > 0.55`. Never carve BEDROCK.
3. **Ores.** `ORE_TABLE = [ {id:COAL_ORE, attempts:18, minY:8, maxY:100, minSize:6, maxSize:10},
   {id:IRON_ORE, attempts:12, minY:4, maxY:60, minSize:4, maxSize:8}, {id:GOLD_ORE, attempts:3, minY:4, maxY:30, minSize:3, maxSize:6},
   {id:DIAMOND_ORE, attempts:1, minY:2, maxY:14, minSize:2, maxSize:5}, {id:GRAVEL, attempts:4, minY:8, maxY:70, minSize:10, maxSize:16},
   {id:DIRT, attempts:6, minY:8, maxY:90, minSize:10, maxSize:16} ]`.
   For table row `o` (index `oi`) and attempt `i`: `rng = mulberry32(hash3(cq, cr, oi*1000 + i, seed))`;
   origin `lq = floor(rng()*16), lr = floor(rng()*16), y = minY + floor(rng()*(maxY-minY+1))`; `size = minSize + floor(rng()*(maxSize-minSize+1))`;
   random walk `size` steps, each step `dir = floor(rng()*8)`: `0..5` → move to `HEX_DIRS[dir]`, `6` → `y+1`, `7` → `y−1`;
   at every visited cell inside this chunk with `0 <= y < WORLD_HEIGHT`, if the block is STONE set `o.id`.
4. **Trees.** For `kq = floorDiv(cq*16 - 3, TREE_CELL) .. floorDiv(cq*16 + 18, TREE_CELL)` and same for `kr`:
   `hsh = hash2(kq, kr, seed ^ 0x7ee5)`; `tq = kq*6 + 1 + (hsh & 3)`; `tr = kr*6 + 1 + ((hsh >>> 2) & 3)`;
   `trunk = 4 + ((hsh >>> 4) % 3)`; `roll = ((hsh >>> 8) & 0xffff) / 65536`; `col = getColumn(tq, tr)`.
   Valid iff `roll < TREE_DENSITY[col.biome] && col.height >= SEA_LEVEL + 2 && col.height + trunk + 2 < WORLD_HEIGHT`.
   Stamp (only cells inside this chunk; convert cell → local): with `base = col.height + 1`, `T = col.height + trunk`,
   `d = hexLength(dq, dr)` the hex distance from the trunk:
   OAK_LOG at `(tq, y, tr)` for `y = base..T` (overwrites anything); OAK_LEAVES where the cell is AIR at:
   `y ∈ {T-1, T}`: all `d <= 2` except the six ring-2 corners (`d === 2 && (dq === 0 || dr === 0 || dq + dr === 0)`) → 13 cells;
   `y = T+1`: `d <= 1` (7 cells); `y = T+2`: the trunk column plus the neighbours across side faces 0, 2, 4 (4 cells).
   Because caves never carve above `height-4` and ores only replace STONE, every chunk agrees on every tree.

Cost target: ≤ 8 ms per chunk in Node on this machine.

v0.9 (§47): `createWorldGen(seed, { gen = 1 })`. Generation 1 (the default) is byte-identical to the above; generation 2 appends
`ORE_TABLE_GEN2` (copper, tin, clay), hex ponds, tree species (`treeTrunkAt`) and the `FLORA_TABLE` surface pass, and the generator
exposes `gen, pondAt, treeTrunkAt, FLORA_TABLE`. A warm generation-2 chunk is also held to ≤ 8 ms.

## 9. `src/world.js`

> **Light amendment (§62):** `light` (the LightEngine), `lightAt(q, y, r)` (packed, flushes first), `flushLight()`; update() re-lights the frame's edits first (step 0); `_generate` lights each chunk as it registers it (before onChunkGenerated); setBlock and loaded importEdits note the cell for the next flush; light that changes another meshed chunk dirties it lazily.
> **§105 amendment:** each chunk's plants are meshed at a level of detail by its distance from the player (`chunkNearestDistance`; NEAR / FAR / CARD at 16 / 48 m, 4 m of slack); update() step 2b re-meshes the PLANTS ALONE (`_meshPlants`: a `plantsOnly` mesh to onChunkMesh) of the chunks within the mesh radius whose level changed, nearest first, under `PLANT_LOD_BUDGET_MS` (at least one a call); `chunk.plantLod`, `chunk.plants`, `chunk.plantCards` (§105.5).

```js
export class World {
  constructor(opts)   // { seed: string|number, renderDistance?: number = RENDER_DISTANCE, edits?: EditsJSON,
                      //   worldGen?: WorldGen (tests inject a trivial one), now?: () => number (ms clock; default performance.now) }
  seed;               // normalised uint32
  renderDistance;     // hex distance in chunks
  worldGen;           // WorldGen
  chunks;             // Map<ChunkKey, Chunk>
  edits;              // Map<ChunkKey, Map<number, BlockId>>  (inner key = localIndex)
  origins;            // v0.8: Map<ChunkKey, Map<number, BlockId>> — each edited cell's id before its first edit (§9.2)
  editVersion = 0;    // incremented on every successful setBlock (autosave uses it)
  onChunkMesh   = (key, cq, cr, meshData) => {};   // assignable hook, called synchronously from update()
  onChunkUnload = (key) => {};                     // assignable hook
  onBlockChange = (q, y, r, prev, next) => {};     // assignable hook, called synchronously from setBlock ONLY, after the edit is
                                                   // recorded and chunks are dirtied; never from importEdits / applying saved edits
  onChunkGenerated = (cq, cr) => {};               // v0.8 assignable hook: end of _generate, after the chunk is registered and its
                                                   // saved edits are applied (block physics re-queues parked updates, re-seeds)
  get editCount()            // total recorded edit entries across all chunks (area commands budget against MAX_TOTAL_EDITS); O(1) (v0.8)
  peekBlock(q, y, r)         // v0.8: like getBlock but UNLOADED (255) for a cell in an unloaded chunk; AIR outside 0..127 and for NaN y
  hasEdit(q, y, r)           // v0.8: the cell has a recorded edit (loaded or not)
  originAt(q, y, r)          // v0.8: recorded origin of an edited cell, else its current id (UNLOADED when unknown)
  terrainHeightAt(q, r)      // v0.8: chunk.heights of the column (generated terrain height), −1 when not loaded
  isNaturalGround(q, y, r)   // v0.8: loaded && no edit && y ≤ terrainHeightAt && isSolid(block) — untouched terrain (§36)
  getBlock = (q, y, r) => BlockId;      // ARROW PROPERTY. CELL coords. AIR when y out of range or chunk not loaded. Never allocates.
  getChunkData = (cq, cr) => Chunk|null; // ARROW PROPERTY.
  getBlockAt(x, y, z)        // WORLD position convenience: getBlock(...worldToHex(x, z), floor(y)); AIR for non-finite input
  setBlock(q, y, r, id, lazy = false) // CELL coords. boolean: false if y out of range, id not an integer 0..255, chunk not loaded, or unchanged.
                             // On success: chunk.set, edits record (§9.2: origin on the first edit, deleted when written back to its
                             // origin), editVersion++, and marks dirty (lazily when `lazy` — true or 'coalesce', §9.2) every
                             // LOADED chunk containing the cell or one of its 6 HEX_DIRS neighbours (dedupes to 1–4 chunks; 4 only
                             // for the index-space corner cells lq=15,lr=0 and lq=0,lr=15).
  getChunk(cq, cr)           // Chunk|undefined
  hasChunkAt(wx, wz)         // WORLD position → chunk of worldToHex loaded?   hasChunkAtCell(q, r) takes a cell
  isReadyAt(wx, wz)          // WORLD position: chunk exists, !dirty, meshed    isReadyAtCell(q, r) takes a cell
  get chunkCount()           // number of loaded chunks
  update(px, pz, budgetMs = BUILD_BUDGET_MS)  // WORLD position; streaming step; returns { generated, meshed, unloaded, pendingGen, pendingMesh }
                             // (all zero, nothing touched, when px/pz is not finite)
  findSpawn()                // Vec3 WORLD position: hex spiral from cell (0,0) in 4-cell steps (ring n visits the 6n cells at hex distance n,
                             // starting at n·HEX_DIRS[4] and walking HEX_DIRS[0..5]) until worldGen.getColumn(q, r) has height >= SEA_LEVEL+2
                             // and biome not OCEAN/BEACH; returns [x, height+1, z] with (x, z) = hexToWorld(q, r).
                             // Bounded: after 128 rings fall back to [0, max(getColumn(0,0).height, SEA_LEVEL)+1, 0]
  getSurfaceHeight(q, r)     // worldGen.getColumn(...).height (ignores edits)
  getBiome(q, r)             // biome id from worldGen.getColumn
  exportEdits()              // EditsJSON: { "cq,cr": [localIndex, id, localIndex, id, ...] }
  importEdits(editsJson)     // merge (last write wins); for loaded chunks also apply and mark dirty (+ neighbours)
  setRenderDistance(n)       // clamp 1..16, recompute ring offsets
  dispose()                  // remove all chunks, firing onChunkUnload for meshed ones
  // v0.9 (§47): constructor opts.gen (normalised: an integer ≥ 1, clamped to GEN_LATEST; with an injected worldGen,
  //   opts.gen ?? worldGen.gen ?? 1) → `gen`; columnAt(q, r) → { height, biome, temperature } (a fresh object from the generator);
  //   findSurvivalSpawn() → Vec3 (findSpawn's spiral, PLAINS / FOREST at height ≥ SEA_LEVEL + 2 only, else findSpawn(); cached; copies)
}
```
### 9.1 `update(px, pz, budgetMs)` (normative)
```
(pq, pr) = worldToHex(px, pz); pcq = floor(pq/16), pcr = floor(pr/16); start = now(); builds = 0
overBudget = () => builds >= MAX_BUILDS_PER_UPDATE || now() - start >= budgetMs
1. Unload every chunk with hexLength(cq-pcq, cr-pcr) > renderDistance + UNLOAD_RADIUS_EXTRA:
   chunks.delete(key); if chunk.meshed → onChunkUnload(key). (Edits stay in `edits`.)
2. Re-mesh edited chunks: every loaded chunk with dirty && meshed && all 6 hex neighbours loaded and NOT lazy → mesh now (ignores
   budget). v0.8: the ones that are lazy are sorted by squared world distance from (px, pz) to their centre cell
   `hexToWorld(cq·16+8, cr·16+8)` and meshed in that order until `now() − lazyStart ≥ LAZY_MESH_BUDGET_MS`, always at least one.
   A lazy chunk with `coalesce` is left out (still pending) while `calls − meshedAt < LAZY_COALESCE_UPDATES`, where `calls` counts
   update() calls (this one included) and `_mesh` sets `meshedAt = calls` (every mesh, any step).
3. Walk RING_OFFSETS = all (dq,dr) with hexLength(dq,dr) <= renderDistance + DATA_RADIUS_EXTRA, sorted by hexNormSq(dq,dr)
   ascending (ties: dr then dq ascending). For each: cq = pcq+dq, cr = pcr+dr, chunk = chunks.get(key):
   if !chunk: data = worldGen.generateChunk(cq,cr); chunk = new Chunk(cq,cr,data); apply edits.get(key) (blocks[li] = id per pair);
              chunks.set(key, chunk); builds++; generated++; if overBudget() break
   if hexLength(dq,dr) <= renderDistance && chunk.dirty && !(chunk.meshed && chunk.lazy) && all 6 hex neighbours loaded:
              m = buildChunkMesh(cq, cr, this.getChunkData); chunk.dirty = false; chunk.meshed = true;
              onChunkMesh(key, cq, cr, m); builds++; meshed++; if overBudget() break
   pendingGen / pendingMesh = counts of remaining ring entries that still need work (computed cheaply at the end or as the walk proceeds);
   a meshed lazily-dirty chunk counts as pendingMesh (step 2 meshes it on a later call).
```
Guarantee: at least one build per call when work is pending (budget is checked after each build). With `budgetMs = Infinity`
and `MAX_BUILDS_PER_UPDATE` respected, repeated calls converge to `pendingGen === 0 && pendingMesh === 0`: `hexDiscCount(rd)`
meshed chunks and `hexDiscCount(rd + DATA_RADIUS_EXTRA)` loaded. Because a chunk is meshed only once its 6 hex neighbours
exist (the mesher never reads anything else), generation never invalidates an existing mesh.
Missing `performance` (Node < 16) → use `Date.now`. Tests pass `now: () => 0` and `budgetMs = Infinity`.
### 9.2 Origins, edit pruning and lazy re-meshing (v0.8, normative)
1. `setBlock` success: if the cell has no edit → add the edit, record `origins[key][li] = prev`, `editCount++`. If it has one and
   `id === origin` → delete the edit and the origin, `editCount--` (empty per-chunk maps are deleted). Otherwise update the edit.
   An edit without a recorded origin is never pruned.
2. `importEdits` into a LOADED chunk uses the same bookkeeping (a pair equal to the current block is skipped); into an unloaded
   chunk it only records the edit (no origin). `_generate` gives every recorded edit of the new chunk its origin (the generated
   id) and DROPS edits equal to the generated id, then fires `onChunkGenerated(cq, cr)`. Edits and origins survive unloading.
3. Lazy marks: for each loaded chunk to dirty, a non-lazy write sets `dirty = true, lazy = false, coalesce = false`; a lazy write
   (`lazy` true or 'coalesce') sets `dirty = true, lazy = true, coalesce = (lazy === 'coalesce')` only when the chunk was clean
   (non-lazy wins), and a `lazy = true` write to a dirty chunk sets `coalesce = false` (a plain lazy write never waits). Meshing
   clears all three. Block physics, black-hole eats and explosions write lazily; the player, commands and runes do not.
   'coalesce' (physics' `coalesceMesh`, §33.3): a big crumble's instant part (§36.3.1), whose chunks were re-meshed once per
   physics tick for seconds (an 8 000-cell box: world.update 125–139 → 720–853 ms in game, frame p50 4.5 → 12–14 ms; now
   271–433 ms and 5.6–7.7 ms, §38.4.4); with nothing animated standing in for those cells, a chunk may show them up to
   LAZY_COALESCE_UPDATES frames (⅓ s at 60 fps) late instead.
4. `editCount` is a running count equal to Σ `edits` sizes at all times.

## 10. `src/mesher.js`

> **Light amendment (§62):** every MeshData layer also carries `light` (Uint8Array, 2 per vertex: sky level · 17, block level · 17), read from the chunks' `light` arrays (open sky without them) and smoothed per vertex over the see-through AO samples in front of the face; a second padded volume like §10.1's holds the levels.

```js
export function buildChunkMesh(cq, cr, getChunkData)   // → ChunkMeshData { opaque, cutout, translucent } (null layer when 0 faces)
                                                        //   cells whose block is not isMeshed emit nothing (v0.7); neighbours still
                                                        //   apply shouldRenderFace against them (non-opaque → their faces render)
                                                        //   v0.10 (§59): a 'cross' / 'decal' cell emits its crossed sprite / floor
                                                        //   decal into its layer instead of a prism (no AO, no culling either way)
                                                        //   v0.15 (§78): a 'model' cell emits its plant model (the crossed sprite is gone)
                                                        //   §105: buildChunkMesh(cq, cr, getChunkData, { plantLod }) — a plant, farm block or piece of
                                                        //   litter emits its kit model at that level of detail (plant-atlas uvs + PLANT_UV_OFFSET, a
                                                        //   CARD's too) into the result's `plantLayer`, with `plants`, `plantTris`, `plantCards` when
                                                        //   it drew any; buildChunkPlants(cq, cr, getChunkData, { plantLod }) → those alone (§105.4)
export function vertexAO(side1, side2, corner)          // (side1 && side2) ? 0 : 3 - (side1 + side2 + corner); args 0|1  (side faces)
export function hexCornerAO(sideA, sideB)               // 3 - (sideA + sideB)                                            (hex caps)
export function isTintedFace(id, face)                  // OAK_LEAVES: every face; GRASS_BLOCK: FACE_TOP only
export const BIOME_TINT                                 // [r,g,b] × 8 biomes, multiplied into tinted faces
export function createMeshBuilder(initialVertices = 1024) // growable buffer helper; ensure(vertices, indices), reset(), build()
export function buildCellMesh(id)                       // v0.8: ChunkMeshData of ONE fully exposed cell of `id` (plains tint, no AO), centred on
                                                        //   the origin (x/z around 0, y −0.5..0.5); fresh arrays; fallingRenderer caches per id
/** MeshData = { positions: Float32Array (3/vertex, chunk-LOCAL relative to chunkOrigin(cq, cr): x ∈ [−0.5, 24.5], y ∈ [0,128],
 *   z ∈ [−0.58, 13.86+0.58]), normals (3/vertex = FACE_NORMALS[f]), uvs (2/vertex), colors (3/vertex, 0..1),
 *   indices: Uint32Array (6 per side quad, 18 per hex cap), vertexCount, indexCount, faceCount } */
```
### 10.1 Padded volume (normative so tests agree)
`padded = Uint8Array(18*18*WORLD_HEIGHT)`, `pIndex(pq,py,pr) = (pq*18 + pr)*WORLD_HEIGHT + py`; local `(lq,ly,lr)` ↔ padded
`(lq+1, ly, lr+1)`. Fill: for `pq,pr ∈ [0,18)`: source chunk `(cq + floorDiv(pq-1,16), cr + floorDiv(pr-1,16))`, source local
`(mod(pq-1,16), mod(pr-1,16))`; if `getChunkData` returns null → zeros (AIR); else copy the whole column with `subarray`.
`getChunkData` is called for the centre and the 6 hex-adjacent chunks only — the index-space corners `(±1,±1)` are never
requested (nothing in the chunk is adjacent to them) and stay AIR. Lookup `P(pq,py,pr)`: `py < 0 → BEDROCK` (so y=0 bottoms
are culled), `py >= WORLD_HEIGHT → AIR`, else `padded[...]`. Reuse one module-level scratch buffer between calls (fill with 0 first).
The centre chunk's `biomes` array (if present, length ≥ 256) supplies the per-column tint; otherwise PLAINS.
### 10.2 Emission for block `a` at local `(lq,ly,lr)`, centre `C = (lq + lr/2, lr·√3/2)`, neighbour `Q` across face `f`
(`Q = P + HEX_DIRS[f]` for sides, `±1` in y for caps). Emit iff `shouldRenderFace(a, P(Q))` — except between the water family
(v0.8, §35.4): when `a` is water (`isWater`), its top face is emitted iff the cell above is NOT water and either its `topY < 1` (a lowered
surface leaves a gap, so it is drawn even under an opaque block) or `shouldRenderFace(a, above)` (a full-height cell under an
opaque block has no top face), its bottom face iff `!isWater(below) && shouldRenderFace(a, below)`, and a side face toward a
water neighbour `Q` iff `topY(Q) < topY(a)`, spanning only `bottomY = topY(Q) .. topY(a)` (2a) — `topY(Q)` by the same step 1 with Q's
own upper neighbour (one `waterTopY(id, above)` for both), so two full cells that are both covered draw nothing between them (before:
each took the other at 0.875 and both drew a strip, a honeycomb of coincident pairs under a glass floor over a pool).
1. `topY = isWater(a) && !isWater(P(above)) ? waterSurfaceHeight(a, P(above)) : 1` (WATER / FALL `WATER_SURFACE_HEIGHT`, FLOW_k
   `k/7` of it) — except that a FULL cell (WATER or WATER_FALL) under a block meshed as a full prism (`isMeshed(above)` and not AIR:
   stone, and also see-through glass, ice, leaves, a black hole) stays at 1, so a submerged see-through block shows no fake surface
   ledge (its top cap is drawn flush with that block's bottom face); only a free surface (AIR, or a block drawn by its own model:
   campfire) lowers a full cell. Flowing levels keep their own height everywhere. Applies to EVERY top vertex of that water cell:
   the top corners of all six side quads and the whole top hexagon sit at `ly + topY`. A block resting ON the surface leaves
   the full cell under it 0.125 above the open water around; that step is drawn by the water-to-water side strips (2a), so no
   dark band shows. (A rule that lowers the cell when the block above has no water beside it was tried and rejected: it brings
   the fake ledge back under every submerged structure three or more cells wide.)
2. **Side face `j`** (quad, 4 vertices, CCW from outside): `v0 = bottom corner j+1`, `v1 = bottom corner j`, `v2 = top corner j`,
   `v3 = top corner j+1` (so v0/v3 are the LEFT edge seen from outside, v1/v2 the RIGHT). Position `C + HEX_CORNERS[k]`,
   `y = ly` or `ly + topY`; normal `FACE_NORMALS[j]`. AO per vertex with `third` = the neighbour sharing that corner's vertical
   edge (`HEX_DIRS[j+1]` for corner j+1, `HEX_DIRS[j−1]` for corner j) and `dy = top ? +1 : −1`:
   `s1 = isOpaque(third, ly)`, `s2 = isOpaque(Q, ly+dy)`, `c = isOpaque(third, ly+dy)`; `ao = vertexAO(s1, s2, c)`.
   UV: `uMid = (u0+u1)/2`, `uHalf = (u1−u0)·HEX_SIZE/2` (texel density 1 tile per unit); left vertices `u = uMid − uHalf`,
   right `uMid + uHalf`; bottom `v = v1`, top `v = v0` (a lowered / partial water face cuts the window to its span: height t in the
   cell → `v = v1 − (v1 − v0)·t`; the bottom vertices sit at `ly + bottomY`, 0 unless 2a). Indices with `b` = vertexCount before the quad:
   if `ao0 + ao2 >= ao1 + ao3` push `b,b+1,b+2, b,b+2,b+3` else `b+1,b+2,b+3, b+1,b+3,b`.
3. **Cap faces** (`FACE_TOP`, `FACE_BOTTOM`): 7 vertices — the centre `C` first, then the six corners in order `0,5,4,3,2,1`
   for the top (CCW seen from +Y) and `0,1,2,3,4,5` for the bottom; normal `(0, ±1, 0)`; `y = ly + topY` (top) or `ly` (bottom).
   Corner `k` AO: the two side neighbours sharing corner k are `HEX_DIRS[k−1]` and `HEX_DIRS[k]`, sampled at `ly ± 1`:
   `ao = hexCornerAO(sA, sB)`. The centre vertex colour is the MEAN of the six corner colours.
   UV: corner `u = u0 + (u1−u0)·(0.5 ± TOP_UV_SCALE·dx)` (`+` for the top, `−` for the mirrored bottom),
   `v = v0 + (v1−v0)·(0.5 + TOP_UV_SCALE·dz)`; centre `(uMid, vMid)`. Indices: fan `(b, b+1+m, b+1+((m+1) mod 6))` for `m = 0..5`.
4. Colour per vertex: `tint · FACE_SHADE[f] · AO_CURVE[ao]` where `tint = BIOME_TINT[column biome]` when `isTintedFace(a, f)`,
   else `(1,1,1)`.
5. Append to layer `getRenderLayer(a)`.
Build with growable typed buffers; convert once at the end. Never throws; empty chunk → all three null.
Perf target: a real worldgen chunk in ≤ 25 ms in Node.

## 11. `src/raycast.js`

```js
export function raycastHex(getBlock, ox, oy, oz, dx, dy, dz, maxDistance, isHit = isTargetable)  // → RaycastHit|null
export const UNBOUNDED_ITERATION_CAP = 1 << 16;
/** RaycastHit = { q, y, r (integers), face: FaceIndex|-1, nx, ny, nz (unit outward normal of the entered face), distance, blockId } */
```
Direction normalised internally (zero/non-finite → null). Start cell `(q, r) = worldToHex(ox, oz)`, `y = floor(oy)`. If
`isHit(getBlock(q,y,r))` at the start → `{q,y,r, face:-1, nx:0,ny:0,nz:0, distance:0, blockId}`.
Each step computes the exit of the current prism from scratch: for every side `j` with `d·n_j > 1e-12`,
`t_j = (HEX_INRADIUS − (o − c)·n_j) / (d·n_j)` where `c = hexToWorld(q, r)`; top `t = (y+1−oy)/dy` if `dy > 0`, bottom
`t = (y−oy)/dy` if `dy < 0`. Exit through the smallest `t` (**ties → lowest face index**; sides before caps). Clamp
`t = max(t, tPrev)` (never walk backwards; never −0). If `t > maxDistance` → null. Step to the neighbour across the exit face;
entered face = `FACE_OPPOSITE[exit]`, normal = `FACE_NORMALS[entered]`. Return null early if `y < 0 && dy <= 0` or
`y >= WORLD_HEIGHT && dy >= 0`. If `isHit(getBlock(q,y,r))` → hit with `distance = t`. Iteration cap
`min(ceil(maxDistance*6)+6, UNBOUNDED_ITERATION_CAP = 65536)` — a finite `maxDistance` above ~10 921 is truncated rather than allowed to
spin (REACH is 5). Consecutive visited cells are always hex- or vertically adjacent.

## 12. `src/physics.js`

```js
export const PLAYER_RADIUS = PLAYER_WIDTH / 2;         // must be < HEX_INRADIUS (throws at import otherwise)
export function createPlayer(x, y, z)                 // PlayerState at feet position (WORLD); velocities 0; onGround false; flying false
export function stepPlayer(p, input, getBlock, dt)     // mutates p. dt clamped to MAX_FRAME_DT and split into ceil(dt/MAX_SUBSTEP_DT) equal substeps
export function getEyeHeight(p)                        // (p.sneaking && !p.flying) ? SNEAK_EYE_HEIGHT : EYE_HEIGHT
export function playerAABB(p, out = {})                // bounding box of the cylinder: ±PLAYER_RADIUS around (x,z), y..y+PLAYER_HEIGHT
export function playerIntersectsBlock(p, q, y, r)      // strict: hexCircleContact(cell centre, p.x, p.z, bodyRadius(p)) && p.y < y+1 && p.y+bodyHeight(p) > y
// v0.6 per-body sizes: every routine below reads bodyRadius(p) = p.radius ?? PLAYER_RADIUS and bodyHeight(p) = p.height ?? PLAYER_HEIGHT
// (including the substep collider; the chest sample is p.y + min(1.0, 0.6·height)), so a plain PlayerState behaves exactly as before.
export const MAX_BODY_RADIUS = 0.5                     // the 7-column collider is exact below HEX_SIZE (≈0.577)
export function createBody(x, y, z, { radius, height, mass = 1 })   // createPlayer + size; RangeError unless 0 < radius ≤ MAX_BODY_RADIUS, height, mass > 0
export function displaceBody(p, dx, dy, dz, getBlock)  // terrain-aware shove: moveHorizontal(dx, dz) then moveVertical(dy); a floor/ceiling hit
                                                       //   zeroes vy toward it (floor → onGround). → { hitWall, hitFloorOrCeiling }
// isFreeAt(getBlock, x, cy, z, radius = PLAYER_RADIUS, height = PLAYER_HEIGHT) and findFreeY(..., maxUp = 2, radius, height) take a size.
export function findStandingY(getBlock, x, z, fromY)   // in the cell column under WORLD (x,z): scan down from fromY for the first y where
                                                       // block(y-1) solid and blocks y, y+1 not solid; null if none / non-finite input
export function isFreeAt(getBlock, x, cy, z)           // cylinder with feet at (x, cy, z) overlaps no solid cell (7-column test)
export function findFreeY(getBlock, x, z, fromY, maxUp = 2) // first free feet height among fromY, fromY+1, …, fromY+maxUp; null if none
export function isUnderSurface(getBlock, q, py, r)     // v0.8 (§35.4): the point at height py in column (q, r) is below its cell's waterSurfaceHeight
export function isSwimWater(getBlock, q, y, r)         // v0.8 (§35.4): standing at y (or one step down) means swimming (≥ 2 deep / surface > WADE_DEPTH)
export function supportingCells(p, getBlock, out = [])  // [q,y,r] of the cells under the player's footprint whose cell at floor(p.y − 1e-3)
                                                       // is solid (empty when airborne); the step-on trigger is edge-triggered on this set
/** PlayerState = { x,y,z, vx,vy,vz, onGround, flying, sneaking, sprinting, inWater, headInWater, hitWall }
 *  PlayerInput = { forward: -1|0|1, strafe: -1|0|1, jump, sneak, sprint: boolean, yaw: number, pullX?, pullY?, pullZ?: number }
 *  pull* (v0.5, black holes) are accelerations in m/s², default 0, felt every substep in EVERY mode (§12.1 steps 2–3). Where
 *  velocity relaxes toward a target (horizontal always, vertical while flying) the pull moves the target by pull / GROUND_ACCEL,
 *  so it adds a drift of exactly pull / GROUND_ACCEL whatever h and accel are (the v0.5 rule, a raw pull·h, drifted pull·h/k:
 *  18 % more on the ground at 60 Hz and 5× more airborne, so hopping away from a hole was far worse than walking). Where vy is
 *  ballistic (falling, swimming) it is a plain acceleration: vy = max(vy + pullY·h, TERMINAL_VELOCITY) after the vertical rule. */
```
The player is a **vertical cylinder** of radius `PLAYER_RADIUS` and height `PLAYER_HEIGHT`. Because the radius is smaller than
a cell's inradius, the footprint can only overlap the cell containing `(x, z)` and its six neighbours; the collider examines
exactly those 7 columns (`gatherColumns`).
v0.9 (§45): `stepPlayer` zeroes `p.landSpeed` on entry (after its dt guard: a dt ≤ 0 / NaN step changes nothing) and, in every mode,
records `landSpeed = max(landSpeed, −vy)` whenever a substep's downward move hits a floor, before vy is zeroed (standing records one
substep of gravity). **Consume semantics:** `survival.step` reads it and sets it to 0; main zeroes it whenever it sets fallGrace.
`input.speedFactor` (clamped 0..1, absent 1) multiplies the horizontal target speed after the sneak / sprint / water choice, never in
flight. `bodies.standOn` records `landSpeed` on the rider it stops.
### 12.1 Substep of `h` seconds (normative)
```
1. Environment (v0.8 water surfaces, §35.4): (bq, br) = worldToHex(x, z); fy = floor(y+0.1); feet = getBlock(bq, fy, br)
   under(py) = isLiquid(cell at floor(py)) && py − floor(py) < waterSurfaceHeight(that cell, the cell above it)   // isUnderSurface
   inWater = (isLiquid(feet) && isSwimWater(getBlock, bq, fy, br)) || under(y + min(1.0, 0.6·height))
     — depth is measured over the floor of the feet column, so a body floating near the top of deep water still swims (keeps
     buoyancy and SWIM_EXIT_JUMP); a body standing in a film wades
   wading = isLiquid(feet) && !inWater;  headInWater = under(y + getEyeHeight(p))
   sneaking = input.sneak && !flying;  sprinting = input.sprint && input.forward > 0 && !sneaking
2. Horizontal: [fx,fz] = yawToForward(input.yaw); [rx,rz] = yawToRight(input.yaw)
   wx = fx*forward + rx*strafe; wz = fz*forward + rz*strafe; normalise (wx,wz) if its length > 1
   speed = flying ? (sprinting ? FLY_SPRINT_SPEED : FLY_SPEED) : sneaking ? SNEAK_SPEED : sprinting ? SPRINT_SPEED : WALK_SPEED
   if (inWater && !flying) speed *= WATER_SPEED_FACTOR; else if (wading && !flying) speed *= WADE_SPEED_FACTOR   // wading: no swim mode
   accel = (flying || onGround) ? GROUND_ACCEL : inWater ? WATER_ACCEL : AIR_ACCEL;  k = 1 - exp(-accel*h)
   vx += (wx*speed + pullX/GROUND_ACCEL - vx)*k;  vz += (wz*speed + pullZ/GROUND_ACCEL - vz)*k
3. Vertical:
   flying:  target = ((jump?1:0) - (sneak?1:0)) * FLY_VERTICAL_SPEED + pullY/GROUND_ACCEL;  vy += (target - vy) * (1 - exp(-GROUND_ACCEL*h))
   inWater: if jump: vy = (hitWall && !input.noExitJump) ? SWIM_EXIT_JUMP : SWIM_UP_SPEED;  else vy = max(vy + WATER_GRAVITY*h, WATER_MAX_SINK)
   else:    if (jump && onGround) vy = JUMP_VELOCITY;  vy = max(vy + GRAVITY*h, TERMINAL_VELOCITY)
   not flying, pullY ≠ 0: vy = max(vy + pullY*h, TERMINAL_VELOCITY)
4. Move, vertical then horizontal; before moving: onGround = false, hitWall = false
   moveVertical(vy*h): collision moving down → onGround = true; any collision → vy = 0
   moveHorizontal(vx*h, vz*h): any collision → hitWall = true (velocity into each wall removed, tangential kept)
   If flying and a downward collision happened → flying = false (landing ends flight).
```
`moveVertical(delta)`: `y += delta`; for each of the 7 columns whose hexagon STRICTLY overlaps the footprint circle
(`hexCircleContact`), for `cy = floor(y) .. ceil(y+PLAYER_HEIGHT)-1`, collect solid cells. If any: `delta > 0` →
`y = min(cellBottom) − PLAYER_HEIGHT − COLLISION_EPS`; `delta < 0` → `y = max(cellTop) + COLLISION_EPS`.
`moveHorizontal(dx, dz)`: remember `(x0, z0)`; `x += dx; z += dz`; up to 8 passes: among the 7 columns with a solid cell in the
height range, find the DEEPEST `hexCircleContact` and push the player out along its `(nx, nz)` by `depth + COLLISION_EPS`; remove the
velocity component into that normal (`if v·n < 0: v −= (v·n) n`). Stop as soon as nothing overlaps. If something STILL overlaps
after the 8th push (two near-antiparallel contacts), **refuse the move**: `x = x0, z = z0, vx = vz = 0`, hitWall. Every move
therefore ends overlap-free, which is what lets `moveVertical` treat any overlapping cell as one the sweep crossed. Non-finite
state → reset velocities to 0 and `console.warn` once. Sneak edge-prevention is NOT implemented.

## 13. `src/daynight.js`

```js
export const KEYFRAMES = [ /* from docs/SPEC-gameplay.md §6 table: { t, zenith, horizon, fog, sunColor, sun, amb, daylight, stars } with colours as [r,g,b] 0..1 */ ];
export function advanceTime(time, dt, dayLengthSeconds = DAY_LENGTH_SECONDS)   // (time + dt/dayLength) mod 1
export function computeSky(time)          // → SkyState (pure; linear interpolation between keyframes, wrapping 1 → 0)
export function formatTime(time)          // "HH:MM" (0.25 → "06:00")
export function sunDirection(time)        // Vec3 unit: θ = (time-0.25)*2π; normalize(cos θ, sin θ, 0.25)  (rises at +X)
export function isDayTime(time)           // SkyState.isDay without the sky: 0.25 <= wrapped t < 0.75 (zombies, §39)
/** SkyState = { time, isDay (0.25 <= t < 0.75), sunDir (toward sun by day, toward moon = -sun by night), sunColor, sunIntensity,
 *   hemiIntensity (= amb), zenithColor, horizonColor, fogColor, daylight (0..1), stars (0..1) } */
```
Keyframe values: use the table in `docs/SPEC-gameplay.md` §6 verbatim (`sun` → `sunIntensity`, `amb` → `hemiIntensity`).
Invariants: intensities ≥ 0; every colour channel in [0,1]; `computeSky(0)` equals `computeSky(1)`; continuous in `t`.

## 14. `src/storage.js`

> **v0.10 amendment (§58):** the optional fields `blackholes`, `circuits` (booleans; absent → on) and `circuitParts` (CircuitPartsJSON, §51) are written after `containers` and before `meta`; no version change. Saved item stacks read `items.ITEM_ALIASES`.

```js
export const SAVE_KEY = 'caelancraft:v2:save';      // the ONE save of the versions before save slots (= LEGACY_SAVE_KEY, §41.3)
export const SAVE_VERSION = 2;                      // v2: edits are keyed by hex (q, r) chunks; v1 cube saves are not loadable
export function serializeSave(data)                 // SaveData → JSON string (keys in stable order)
export function deserializeSave(text)               // string → SaveData|null (null on parse error, wrong version, missing/invalid fields)
export function saveGame(data, storage = globalThis.localStorage)   // boolean; false when storage missing or setItem throws
export function loadGame(storage = globalThis.localStorage)         // SaveData|null
export function hasSave(storage = globalThis.localStorage)          // boolean
export function clearSave(storage = globalThis.localStorage)        // void
//   saveGame / loadGame / hasSave / clearSave work on SAVE_KEY only and are kept for tests and old data: main saves through the
//   slot API (§41: listSlots, loadSlot, saveSlot, deleteSlot, renameSlot, duplicateSlot, migrateLegacySave, storageUsage).
/** SaveData = { version: 2, seed: number, time: number, day: number, player: {x,y,z (WORLD),yaw,pitch,flying}, hotbar: number[9],
 *   selected: number, edits: EditsJSON, runes?: RunesJSON, pigs?: PigJSON[], physics?: PhysicsSwitches, zombies?: boolean,
 *   watcher?: boolean, watcherNight?: number, meta?: { name?: string, createdAt?: number, lastPlayed?: number } }
 *   EditsJSON = { "cq,cr": [localIndex, id, localIndex, id, ...] } */
```
**v0.9 Survival (§42).** `serializeSave` writes, after `watcherNight` and before `meta`, in this order: `gen` (an integer ≥ 2 only),
`mode` (`'creative' | 'survival'`), `survival` (an object, canonicalised by `normalizeSurvivalJSON`: `{ health, satiation, hydration,
temp, breath, wet, sick, heal, healRate, spawn: [q,y,r]|null, deaths, dead?, pack: (ItemStack|null)[27], wear: (ItemStack|null)[3],
fires: { "q,y,r": { s: ({k, t}|null)[7], f? } }, had?: string[] }`, numbers to 3 dp; `had`: §94.4a) and `containers` (only when non-empty after
`normalizeContainersJSON`: `{ "q,y,r": { kind: 'basket'|'remains', slots } }`). **`version: 3` exactly when `gen ≥ 2` or `survival`
is present, else 2**; `deserializeSave` reads 2 and 3; `gen > GEN_LATEST` is unloadable (`unloadableReason`: "gen 3: made by a newer
version of Caelancraft"). `serializeSave` throws a TypeError for `gen > GEN_LATEST` or a non-object `survival` / `containers` (never
writes what loading would reject). Every other repair is a warning, never a null save: a bad `gen` (treated as 1), a bad `mode`
(Creative), a non-object `survival`, a bad stat (its fresh value), a bad pack / wear stack (null, with its reason), a wrong pack
length, fire entries (malformed key, more than MAX_FIRE_SLOTS, not 7 spots, bad fuel, **a cell that is not CAMPFIRE or FIRE_PIT in the
repaired edits**; a spot is emptied when its item cannot be on that kind of spot — the transform chain, §46 — or its `t` is bad),
containers (malformed key, unknown kind, too many slots, a cell not recorded in the repaired edits as its block; bad stacks become
null; not capped by MAX_CONTAINERS — deaths bypass it). A `mode: 'survival'` save below generation 2 loads in Creative with the §42
warning. Exports `SURVIVAL_SAVE_VERSION, SAVE_MODES, DEATH_CAUSES, SURVIVAL_STATS, normalizeSurvivalJSON, normalizeContainersJSON,
isSurvivalSave, unloadableReason`. A Creative world that never entered Survival writes none of the four and serialises
byte-identically to before (tested). Rename / duplicate / migrate keep all four; the slot index records `mode: 'survival'` for a
Survival world (`isSurvivalSave`: mode survival and gen ≥ 2) from both entry paths, and `SlotInfo.mode` lets the Worlds panel say
"· Survival".
`meta` (§41) is OPTIONAL: the world's name and times, so a slot's document alone says what the Worlds screen lists.
`serializeSave` writes it LAST whenever `data.meta != null` (a non-object throws a TypeError), canonicalised by
`normalizeWorldMeta(raw)`: `{ name?, createdAt?, lastPlayed? }` in this order, `name` through `cleanWorldName` (control characters
→ spaces, trimmed, cut to MAX_WORLD_NAME_CHARS code points, trimmed again; '' = unusable), times as integer ms ≥ 0; unusable fields
are left out and an empty result omits `meta`, so documents without it serialise byte-identically to before. `deserializeSave`
keeps what normalizeWorldMeta keeps, warning `meta.name: not a usable name, ignored` / `meta.<createdAt|lastPlayed>: not a timestamp,
ignored`; a non-object is dropped with `meta: not an object, ignored`. Exports `cleanWorldName, defaultWorldName, normalizeWorldName,
normalizeWorldMeta`.
`physics` (v0.8) is OPTIONAL: `{ falling, water, collapse, explosions }` booleans. `serializeSave` writes it whenever
`data.physics != null`, canonicalised by `normalizePhysicsSwitches(raw)` (exactly these four keys in this order; anything not
`=== false` is on). `deserializeSave` keeps it when it is a plain object (non-boolean switches warn `physics.<name>: not a boolean,
treated as on`); a non-object is dropped with the warning `physics: not an object, ignored`. **Absent means the world was saved
before v0.8**: main then starts it with collapse OFF (§33.8). Exports `PHYSICS_SWITCH_NAMES`, `DEFAULT_PHYSICS_SWITCHES`.
`zombies` (§39) is OPTIONAL: the world's zombies switch. `serializeSave` writes it whenever `data.zombies != null` (anything not
`=== false` is `true`); `deserializeSave` keeps a boolean and drops anything else with the warning `zombies: not a boolean, treated
as on`. Absent means on (new worlds and saves from before zombies). Zombies themselves are never saved.
`watcher` (§40) is OPTIONAL: the world's Hollow Watcher switch, by exactly the same rules as `zombies` (written whenever
`data.watcher != null`, anything not `=== false` is `true`; a non-boolean is dropped with the warning `watcher: not a boolean,
treated as on`; absent — new worlds and older saves — means on). The Watcher itself is a sighting and is never saved.
`watcherNight` (§40.1) is OPTIONAL: the night (`watcher.nightKey(time, day)`) of the world's last natural Watcher sighting, so a reload
in the same night cannot bring a second one. `serializeSave` writes it (after `watcher`, before `meta`) only when it is a whole number
≥ 0 (`Number.isSafeInteger`); anything else, null included, is left out, so documents without it serialise byte-identically to
before. `deserializeSave` keeps such a number and drops anything else with the warning `watcherNight: not a night number, ignored`
(never a null save); absent — no sighting yet, or a save from before the field — means none. It goes through renameSlot /
duplicateSlot / migrateLegacySave unchanged (§41: they re-serialise the parsed document). With `!==` against the current night key
(§40.1), even a corrupt in-range value can only ever block that one night.
`runes` (v0.3) is OPTIONAL and the version stays 2: `serializeSave` writes it only when `runes.normalizeRunesJSON(data.runes)` is
non-empty (keys sorted by (q, y, r), non-default fields only, so untouched worlds serialise byte-identically to before);
`deserializeSave` validates it with `runes.validateRunesJSON(raw.runes, edits)` — malformed keys, non-object entries, entries whose
cell is not recorded as `RUNE_BLOCK` in the repaired `edits` (orphans) are dropped with warnings — and keeps the field only when
non-empty. A non-object `runes` is ignored with a warning, never a null save.
Validation on load: each edits entry must be an even-length array of integers with `0 <= localIndex < CHUNK_VOLUME` and
`0 <= id <= 255`; invalid pairs are dropped (count them in a `warnings` array attached as a non-enumerable property is optional).
`hotbar` must be 9 integers, `selected` 0..8, else defaults.

## 15. `src/tiles.js` (pure pixel painters)

> **§90 amendment:** the atlas holds every tile at 32 px; the world's blocks are painted by `tilesHD.js` (several pictures each), the other tiles by these 16-px painters, doubled.

```js
export const TILE_NAMES = { 0:'stone', 1:'dirt', ..., 26:'wool_red', 27:'rune', 255:'missing' };   // matches TILE in blocks.js
export function paintTile(tile)          // → Uint8ClampedArray(16*16*4), RGBA, idx = (y*16 + x)*4. Deterministic. Unknown tile → 'missing' checker.
export function averageColor(tile)       // → [r,g,b] 0..255 mean over pixels with alpha >= 128
export function createTilePainters()     // → Map<tile, () => Uint8ClampedArray> (optional convenience)
```
Recipe 27 `rune` (v0.3): dark slate `0x2a2633` + noise 6, a pointy-top hexagon outline of radius 6 around (7.5, 7.5) in `0x7be8ff`
with a `0x355a6b` halo one pixel outward, spokes to corners 0/2/4 in `0x5fc8e8`, and a 2×2 centre dot `0xd8f8ff`; alpha 255.
v0.8 recipes 75 `barrel_side` / 76 `barrel_top` (tiles.js comments are normative; original art, alpha 255): four wooden staves
with dark seams, two dark iron bands with rivets on rows 1–3 and 12–14, and a red pointy-top hazard hexagon with a pale
exclamation mark between them; the lid is horizontal planks inside a dark iron rim, a fuse socket in the middle and a short fuse
whose tip burns yellow-orange.
§40 recipes 250–252 (`watcher_stone`, `watcher_cracks` — the stone's glow mask, read one tile right of it — and `watcher_smoke`)
are the Hollow Watcher's (tiles.js comments are normative). v0.4 recipes 28–71 live in tiles.js (its comments are normative): spruce/birch reuse the oak plank, bark, log-end and leaves layouts
in new colours (birch bark is its own recipe); mossy cobblestone / stone bricks paint the base tile with ITS seed, then moss clumps;
storage blocks share a bevelled-plate recipe; honeycomb is a small hex-cell Voronoi; wool 58–71 use the white/red weave. Alpha:
spruce/birch leaves have oak-style ~22% holes, ICE is alpha 200 everywhere, all other v0.4 tiles alpha 255.
Recipes: `docs/SPEC-gameplay.md` §2.3–§2.4 verbatim, including the alpha rules (water alpha 178 everywhere; glass interior
alpha 0 with opaque frame; leaves ~22% alpha-0 holes; everything else alpha 255). Use private copies of `mulberry32` and
`fnv1a` (do not import noise.js). `paintTile` never depends on the world seed.

## 16. `src/atlas.js` (DOM + three)

> **v0.10 amendment (§53):** `icon: 'flat'` blocks draw as one nearest-neighbour copy of their top tile; the keg's tiles are painted in `circuitTiles.js`.
> **§90 amendment:** the atlas is 1024 × 1024 px of 32-px slots (tile t in slot t, extra pictures from slot 256), built by `createAtlasPixels`, and the texture is a mipmapped `DataTexture` (`buildAtlasMips`); see §90.1.

```js
export function createAtlasCanvas()                        // 256×256 canvas; every id in TILE_IDS painted via paintTile at its tile origin
export function createAtlasTexture(canvas)                 // THREE.CanvasTexture: magFilter = minFilter = NearestFilter, generateMipmaps = false,
                                                           //   flipY = false, colorSpace = SRGBColorSpace, wrapS/T = ClampToEdgeWrapping, needsUpdate = true
export function drawBlockIcon(ctx, atlasCanvas, blockId, size)   // hexagonal-PRISM icon (see below) scaled to size×size at (0,0); AIR → blank
export function makeBlockIconCanvas(atlasCanvas, blockId, size)  // new canvas with the icon
export function iconTopCorner(k)                           // screen position of top corner k on the 32×32 reference canvas
export function makeTiledBackgroundDataURL(atlasCanvas, tile, repeats = 4)   // PNG data URL of tile repeated repeats×repeats
export function drawTitleLogo(logoCanvas, atlasCanvas)     // "Caelancraft" stone-pattern text per SPEC-gameplay §5.3
export function makeSunCanvas()                            // 32×32 per §2.5
export function makeMoonCanvas()
```
Icon (replaces SPEC-gameplay §2.5's cube): on the 32×32 reference canvas the top hexagon's corner `k` projects to
`(16 + 26·dx_k, 9 + 8·dz_k / HEX_SIZE)` → `k0 (29,5) k1 (29,13) k2 (16,17) k3 (3,13) k4 (3,5) k5 (16,1)`; the two front sides
(SW = face 2 on the left, corners 3→2, shade 0.2; SE = face 1 on the right, corners 2→1, shade 0.4) are parallelograms 14 px tall
below their top edge, drawn with `setTransform` from the 16×16 tile; the top tile is drawn over the hexagon's bounding box
(x 3..29, y 1..17) clipped to the hexagon. Shades use `source-atop` so transparent texels stay transparent.

## 17. `src/renderer.js` (three)

> **Light amendment (§62):** `setLightField(field | null)`; `buildLayerGeometry` adds the `caelLight` attribute; the three chunk materials are patched by `lightShader.applyChunkLight` and every other lit material by `installObjectLighting` (sun, moon and sky × the sky level's brightness, block light added, a floor in the dark); `setSky` also sets the `caelDaylight` uniform.

```js
export function createRenderer(canvas, atlasTexture, opts = {})   // opts: { sunCanvas?, moonCanvas?, renderDistance? }
export function fogRangeForRenderDistance(chunks)   // far = max(CHUNK_RING_INRADIUS, (chunks + FOG_FAR_CHUNK_MARGIN) * CHUNK_RING_INRADIUS), near = far * 0.55
/** Renderer = {
 *  three: { renderer, scene, camera },
 *  setChunkMesh(key, cq, cr, meshData: ChunkMeshData),  // replaces existing meshes for key; null layers → no mesh. Geometry from typed arrays
 *                                                       //   (index count = meshData.indexCount), mesh.position = (chunkOrigin(cq, cr)[0], 0, chunkOrigin(cq, cr)[1]),
 *                                                       //   matrixAutoUpdate=false + updateMatrix(), computeBoundingSphere()
 *  removeChunkMesh(key),                                // no-op if unknown; scene.remove + geometry.dispose() (never dispose shared materials)
 *  setCamera(x, y, z, yaw, pitch),                      // eye position (WORLD); rotation.order 'YXZ'; rotation.set(pitch, yaw, 0)
 *  setFov(fov),                                         // updates projection when changed
 *  setHighlight(hit: RaycastHit|null),                  // black wireframe HEX PRISM (EdgesGeometry of CylinderGeometry(HEX_SIZE·1.002, HEX_SIZE·1.002, 1.002, 6))
 *                                                       //   at (hexToWorld(hit.q, hit.r), hit.y + 0.5); hidden when null
 *  setSky(sky: SkyState),                               // lights, sky dome (gradient + sun glow), fog colours
 *  setUnderwater(on),                                   // fog near 1 / far 22 colour #204A8C when on; normal fog otherwise
 *  setRenderDistance(chunks),                           // fog range per fogRangeForRenderDistance
 *  resize(width, height),
 *  render(),
 *  getStats(),                                          // { chunkMeshes, triangles, drawCalls, geometries }
 *  onContextRestored,                                   // assignable hook: fired after a WebGL context restore once every chunk mesh was dropped
 *  dispose() } */
```
Wiring: `new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })` (MSAA keeps the many hex edges
clean); `setPixelRatio(min(devicePixelRatio, MAX_PIXEL_RATIO))`; `setSize(w, h, false)`. Leave `outputColorSpace` default.
Three shared materials: `opaque = MeshLambertMaterial({ map, vertexColors: true })`, `cutout = MeshLambertMaterial({ map, vertexColors: true,
alphaTest: 0.5, side: DoubleSide })`, `translucent = MeshLambertMaterial({ map, vertexColors: true, transparent: true, depthWrite: false,
side: DoubleSide })` (renderOrder 1). Lights: `DirectionalLight` (position = sunDir*200, target origin), `HemisphereLight(horizon, ground)`.
`setSky`: `dir.intensity = sunIntensity`, `dir.color.setRGB(...sunColor, SRGBColorSpace)`, `hemi.intensity = hemiIntensity`, fog/background
via `setRGB(..., SRGBColorSpace)`. Sky: `SphereGeometry(500,16,8)` BackSide dome following the camera with uniforms `uZenith, uHorizon,
uSunDir (true sun direction), uSunColor, uGlow (= SKY_GLOW · daylight)`; fragment = `mix(zenith, horizon, (1−h)³) + sunColor·glow·(0.35·s⁸ + 0.5·s⁶⁴)`
with `s = max(dot(dir, sunDir), 0)`, then `#include <colorspace_fragment>`; `fog: false`, `depthWrite: false`, `renderOrder -3`.
Sun/moon sprites: `depthTest:false / depthWrite:false / fog:false / renderOrder −1`, `transparent: false, alphaTest: 0.5` so they render in the
OPAQUE pass before terrain, which then overdraws them. Stars per §6. Fog: `new Fog(color, near, far)`.
Camera: `PerspectiveCamera(FOV, w/h, CAMERA_NEAR, CAMERA_FAR)`. Stats from `renderer.info`.
v0.9 (§48): `setDigProgress(hit | null, p)` — the honey dig trace (`digTraceVertexCount`, `digTracePositions`,
`DIG_TRACE_CORNER_ORDER`).

## 18. `src/controls.js` (DOM)

```js
export function createControls(canvas, doc = document)   // → Controls
/** Controls = {
 *  yaw, pitch,                       // radians, mutable (main restores from save); pitch clamped ±PITCH_LIMIT
 *  locked,                           // doc.pointerLockElement === canvas
 *  lock(), unlock(),                 // requestPointerLock / exitPointerLock; errors swallowed
 *  isDown(code),                     // KeyboardEvent.code
 *  consumePressed(code),             // true once per keydown edge (queued even if consumed later in the same frame)
 *  consumeMouse(),                   // { left, right, middle (held), leftPressed, rightPressed, middlePressed (edges), wheel (integer notches, +1 = scrolled down) }; edges/wheel reset
 *  consumeFlyToggle(),               // true once when Space was double-tapped within DOUBLE_TAP_SPACE_MS or KeyF pressed
 *  isSprinting(),                    // W double-tapped within DOUBLE_TAP_MS and still held
 *  getInput(),                       // PlayerInput: forward (W/ArrowUp = +1, S/ArrowDown = -1), strafe (D/ArrowRight = +1, A/ArrowLeft = -1),
 *                                    //   jump = Space, sneak = ShiftLeft|ShiftRight, sprint = isSprinting(), yaw
 *  onLockChange: (locked) => {},     // assignable
 *  setEnabled(on),                   // when false, game keys are ignored and state cleared (menus open)
 *  dispose() } */
```
Mouse look only while locked: `yaw -= movementX * MOUSE_SENSITIVITY; pitch -= movementY * MOUSE_SENSITIVITY`. Listen on `doc` for
`mousemove, keydown, keyup, pointerlockchange`, on `canvas` for `mousedown, mouseup, wheel ({passive:true}), contextmenu (preventDefault)`.
Clear held keys on unlock and on `window blur`. `keydown` for game keys calls `preventDefault()` while locked (Space, Tab, F3, digits, WASD, Shift,
E, F, M, T, R, Slash). A keydown whose `key === '/'` but whose code is not `Slash` (DE: Shift+7 = Digit7, numpad divide) queues a synthetic
`Slash` edge INSTEAD of its physical code, so typing `/` never also selects a hotbar slot.
Digit keys 1–9 are read by main via `consumePressed('Digit1')`. Do not bind Ctrl.

> **§95 amendment (touch):** `touchMode`, `setTouchMode(on)` (a virtual lock: `lock()` / `unlock()` set it at once and
> `onLockChange` fires a microtask later; window blur or a hidden page lets go of it; no mouse look), and the virtual input
> the on-screen controls feed — `virtualKey`, `virtualButton`, `virtualLook`, `setVirtualMove`, `setVirtualJump` — merged
> into `getInput()`. A desktop not in touch mode is unchanged.

## 19. `src/hud.js` (DOM)

> **v0.10 amendment (§58):** `setFlashOverlay(level, 'white'|'void')` (`#flash-overlay`, DOM touched on 1/32 steps), pure `flashStep(state, dt, trigger)` and `createFlashState()`.

```js
export function createHUD(doc, atlasCanvas)   // binds to the ids in index.html (#hud, #crosshair, #hotbar, #block-toast, #save-toast, #debug-overlay, #underwater-overlay, #error-banner,
                                              //   #target-hint, #chat-log)
/** HUD = {
 *  setHotbar(ids: number[9], selected),   // redraws slot icons (drawBlockIcon at 32px; AIR → blank) and selection
 *  setSelected(i),
 *  showBlockToast(text),                   // 1.5 s then .fade 0.3 s then .hidden; restarts timer
 *  setDebugText(text), setDebugVisible(on), toggleDebug(), isDebugVisible(),
 *  setUnderwater(on),
 *  showSaveToast(text, isError = false),   // 1.5 s
 *  showError(text),                        // appends a line to #error-banner and unhides it
 *  setPickerOpen(on),                      // toggles #hud.picker-open
 *  setTargetHint(text|null),               // persistent line under the crosshair (#target-hint); null hides it; DOM touched only on change
 *  addChatLine(text, isError = false, ms?),  // #chat-log: last CHAT_LINES lines, each fades after CHAT_LINE_MS, or `ms` when given
 *                                            // (main: the Survival intro lines stay INTRO_LINE_MS 20 s, §49); multi-line text is split
 *  setHurtFlash(level),                    // §39: red screen-edge vignette #hurt-overlay (created in #hud when index.html has none),
 *                                          //   opacity = level 0..1 in 1/32 steps, hidden at 0; DOM touched only on change
 *  onSlotClick: (slot) => {},              // assignable; fired when a hotbar slot is clicked (only while picker open)
 *  dispose() } */
```
v0.9 (§48): `setSurvivalVisible, setVitals, setHotbarStacks, setActionProgress, setJobChip, addPickup` and the pure `vitalsKey`, …;
elements `#vitals-left`, `#vitals-right`, `#status-chips`, `#job-chip`, `#action-ring`, `#pickup-layer`, `#pack-glyph`. `setHotbar`
while the survival hotbar is shown only remembers the ids (Creative's hotbar comes back from them).

## 20. `src/menus.js` (DOM)

> **v0.10 amendment (§56, §58):** the picker is `pickerUI.js` (menus builds it once; its API to main is unchanged); the pause menu's Devices row (`setDeviceSwitches`, `getDeviceSwitches`, `onSetCircuits`, `onSetBlackHoles`); the merged RMB / R / Shift R controls-sheet rows.

```js
export const SPLASHES = [ /* 18 strings from SPEC-gameplay §5.4 */ ];
export function createMenus(doc, atlasCanvas, callbacks)
/** callbacks = { onPlayWorld(slot), onNewWorld(slot, name, seedText), onRenameWorld(slot, name), onDuplicateWorld(slot), onDeleteWorld(slot) (§41: the
 *              Worlds panel; name / seed text untrimmed, main normalises), onResume(), onSave(), onStopRunes(), onQuit(), onClickToPlay(),
 *              onPickBlock(blockId, slot|null), onPickerClose(),
 *              onPhysicsToggle(name) (v0.8: 'falling'|'water'|'collapse'|'explosions'), onUndoPhysics() (v0.8), onZombiesToggle() (§39) }
 *  (#btn-stop-runes "Stop All Rune Scripts" in the pause menu fires onStopRunes; CONTROLS_SHEET lists T, /, R and Shift+R)
 *  Menus = {
 *   showTitle(slots, opts?), hideTitle(),   // sets a random splash, dirt background (makeTiledBackgroundDataURL DIRT), draws the logo, renders the controls sheet,
 *                                           //   closes any open form / dialog and shows the Worlds panel (setWorlds); hideTitle also blurs a focused control in it
 *   setWorlds(slots, opts?),                // §41: re-render the Worlds panel only; slots = storage.listSlots(), opts = WorldsOptions { now, usage
 *                                           //   (storage.storageUsage), readOnly (?nosave), defaultSeed (?seed), message, isError, focusSlot }
 *   showWorldsMessage(text, isError?), isConfirmOpen(),
 *   showLoading(done, total), hideLoading(),
 *   showClickToPlay(), hideClickToPlay(),
 *   showPause(seed, physics?, worldName?), hidePause(),   // v0.8 physics = PhysicsMenuState { switches, canUndo, undoKind? } refreshes the row first;
 *                                           //   §41 worldName → #pause-world under the title (hidden when empty); resets setQuitUnsaved(false)
 *   setQuitUnsaved(on),                     // §41: #btn-quit QUIT_LABEL "Save & Quit", or QUIT_UNSAVED_LABEL "Quit Without Saving" + class `danger`
 *   setPhysicsState(physics),               // v0.8: the Physics row (#btn-phys-falling|water|collapse|explosions: "<Label>: ON|OFF", class
 *                                           //   `off`, aria-pressed) and #btn-undo-physics (undoButtonLabel(canUndo, kind); disabled when !canUndo)
 *   setZombiesState(on),                    // §39: #btn-zombies "Zombies: ON|OFF" (class `off`, aria-pressed) in #pause-creatures
 *   showPicker(hotbar, selected), hidePicker(), isPickerOpen(),   // scrollable grid of PICKER_ORDER icons (64px canvases shown at 52px); click → onPickBlock(id, null); Digit1-9 while hovering → onPickBlock(id, slot)
 *                                           // styles.css: .picker-panel is a border-box flex column with max-height max(180px, calc(100vh − 8vh − 72px))
 *                                           //   and overflow-y auto; only #picker-grid (min-height 64px = one row, flex 0 1 auto, max-height 420px)
 *                                           //   shrinks and scrolls. At viewport heights ≥ 274px the panel ends above the hotbar (bottom 60px), which
 *                                           //   stays visible and clickable. Below that the panel stays 180px (chrome with a two-line hint, 116px, plus
 *                                           //   one row) so a block can always be picked, and only then overlaps the hotbar; if the hint wraps further
 *                                           //   (very narrow too), the panel scrolls
 *   getSeedInput(),                         // the open New World form's seed text ('' when no form is open)
 *   dispose() } */
```
New World is offered on empty slots only, so it never overwrites a world and asks nothing; Delete always goes through the in-game
`#confirm-dialog` (§41.4) — the game uses no `window.confirm`. Pure exports for the panel's text (tested): `formatBytes, formatLastPlayed,
slotDetailText, usageLabel, usageLevel, deleteConfirmText, latestSlot` (§41.4).
v0.8 pause menu (index.html, below "Stop All Rune Scripts"): `#pause-physics.physics-row` = label "Physics" + four `.mc-button.toggle`
buttons, then `#btn-undo-physics`. CONTROLS_SHEET row R: "Run a Rune Block · light a Blast Barrel".
v0.9 (§48): callbacks `onNewWorld(slot, name, seedText, { survivalResources })`, `onModeSelect(mode)`, `onWake()`, `onDeathQuit()`
(and §14's `onGuide()`); Menus adds `setModeState, getModeState, confirm(opts) → Promise<boolean>, showDeath, hideDeath, isDeathOpen`;
`PhysicsMenuState.survival` disables Undo ("Undo (not in Survival)"); the Worlds rows show "· Survival"; CONTROLS_SHEET keeps 17 rows
(LMB `Break block (hold) · Survival: hold to dig`, RMB `Place block · Survival: use the item in hand`, E `Blocks · Survival: pack &
making`, R `Use: rune, barrel, fire, water, plants, basket`, Space Space `Double-tap: fly (or F) · Creative`).

## 21. `src/audio.js` (WebAudio, optional feel)

> **v0.10 amendment (§53):** `playRecipe(recipeOrName, volume)` and `startLoop(recipe)`.
>
> **v0.16 amendment (§82):** `playBreak`, `playDig`, `playPlace`, `playOink`, `playSqueal`, `playCrackle`, `playGroan`,
> `playZombieHurt` and `playZombieDown` play sound-bank recipes (soundBank.js); what is written below about those nine
> sounds is history. `BREAK_CUTOFF_HZ`, `breakCutoffFor` and the constants of the old break, place, pig and zombie sounds are
> gone; `normalizeSoundGroup(group)` → one of `SOUND_GROUPS` (anything else: `DEFAULT_SOUND_GROUP` 'stone'). The recipe
> format grew (§82.1); `MAX_GRAINS` 16, `MIN_GRAIN_S` 0.004. Import edge audio → soundBank.

```js
export function createAudio()   // → Audio; everything is a no-op when AudioContext is unavailable
/** Audio = { resume() (call on first user gesture), playBreak(soundGroup), playPlace(soundGroup), playClick(), setMuted(b), toggleMuted() → boolean, get muted,
 *   playOink(v), playSqueal(v), playCrackle(v), playThud(v) (v0.8: sine 110 → 45 Hz 160 ms + 500 Hz noise knock),
 *   playSplash(v) (v0.8: 0.35 s 1.6 kHz noise wash + two rising blips),
 *   playBoom(v) (v0.8 §37: sine thump 72 → 26 Hz 1.1 s + 0.9 s 420 Hz noise body + slowed 150 Hz rumble from +0.12 s + 60 ms 3.2 kHz crack),
 *   playHiss(v) (0.3 s 7 kHz noise breath), playFizzle(v) (0.45 s 2.5 kHz noise wash over a sine sagging 700 → 180 Hz),
 *   playCreak(v) (§36, below),
 *   playGroan(v) (§39: a 1 s sawtooth moan 92 → 118 → 70 Hz through a 520 Hz lowpass, a detuned fifth above it, a breathy noise),
 *   playZombieHurt(v) (0.22 s 170 → 230 → 110 Hz bark over a 50 ms noise slap),
 *   playZombieDown(v) (0.8 s moan sinking 130 → 40 Hz, a 300 Hz noise poof, a 90 → 40 Hz thump),
 *   playWatcherVanish(v) (§40: faint and low — two sines 68 → 30 and 71.5 → 31.5 Hz over 1.6 s beating against each other,
 *     a 1.3 s 240 Hz noise breath and a 0.25 s 900 Hz air rush; peak gain WATCHER_VANISH_GAIN 0.2) }
 *   — volume v in 0..1, every sound scales linearly with it. main calls the physics sounds (§33.7) through PhysicsHooks.sound. */
```
Synthesis per SPEC-gameplay §9.
v0.8 trees: `playCreak(v)` (a tree starts to topple, §36.5.3): a 0.6 s sawtooth 85 → 135 → 60 Hz through a 700 Hz lowpass plus a 0.25 s
1.2 kHz noise rasp. (The explosives branch also wrote a `playCreak`; the merge kept this one, §38.1.2.)
v0.9 (§48): `playHurt(v), playDeath(v?), playEat(v?), playDrink(v?), playDig(group, v), playCraft(v?), playToolBreak(v?),
playSizzle(v), playPick(v?)`.

## 22. `src/diagnostics.js` (DOM)

> **v0.10 amendment (§58):** `?ui=device`, `?scene=vortex|circuits` (`readSceneParam`, `circuitSceneWrites`), the smoke scenes, the F3 circuits and black-hole lines, and the debug handle's `circuits, circuitStore, blackHoles, infall`.
>
> **v0.16 amendment (§82.4):** `Params.soundTest` (boolean): `?ui=sounds` opens the Sound Test at once; `Params.ui` stays null for it.

```js
export function parseParams(search = location.search)   // → Params { seed: string|null, rd: number|null (1..16), smoke, autoplay, nosave, debug, fly: boolean, time: number|null,
                                                         //            yaw: number|null (degrees), pitch: number|null (degrees, ±89.9), ui: 'console'|'editor'|null,
                                                         //            slot: number|null (§41: an integer 1..SAVE_SLOTS, anything else null — never clamped) }
export function installErrorCapture(win, onError)        // window 'error' + 'unhandledrejection' → onError({message, stack})
export function installDebugHandle(win, game)            // win.__caelancraft = { version, ready:false, seed, world, player, controls, renderer, stats, errors:[], smoke:null,
                                                         //   getBlock(x,y,z) / setBlock(x,y,z,id) over WORLD positions (cell derived with worldToHex), getCell(x,z) → [q,r],
                                                         //   runCommand(line) → {ok, message}|null, runes (RuneStore), runner (RuneRunner|null), teleport, setTime,
                                                         //   v0.8: physics (BlockPhysics|null, refreshed like world), stepFrame(dt) (one synchronous simulation +
                                                         //   render step, for screenshot drivers under a virtual-time budget) }
export function updateDebugHandle(win, stats)            // refresh stats + ready flag (called by main every ~250 ms)
export function buildDebugText(game, stats)              // the F3 text block: XYZ (world), Cell (q y r) + chunk/local, facing, biome/seed, chunks,
                                                         //   target cell + face name + the cell's world centre (x z), time, mode; v0.8: a last line
                                                         //   `Physics: [PAUSED] queued N falling N tumbling N tick X ms [off: …]` when game.physics exists
export function runSmokeTest(game, win = window)         // Promise<SmokeResult>; drives the sequence in docs/PLAN-build.md §4 (hex cells: hit.q/y/r, faceNeighbor for the
                                                         //   placement target, world.isReadyAtCell) plus step 9b: a rune block placed by `setblock`, scripted via game.runes,
                                                         //   triggered by `run`, its `setblock @ @1 @ stone` observed, then cleaned up; sets win.__caelancraft.smoke, console.log('SMOKE_OK'|'SMOKE_FAIL', JSON),
                                                         //   writes #smoke-result (created if missing) and a green/red banner
/** GameContext (types.js) = { world, player, controls, renderer, hud, getTime(), setTime(t), getHit(), breakTargeted() → boolean, placeSelected() → boolean,
 *   teleport(x,y,z), setLook(yaw,pitch), getState() → 'title'|'loading'|'clickToPlay'|'playing'|'paused'|'picker'|'console'|'editor', stepFrame?(dt),
 *   runCommand?(line), runes?, runner? } */
```
v0.9 (§49): `Params.mode` (`readModeParam`), `ui: 'pack'`; the F3 `Survival:` line (`survivalDebugLine`); the debug handle's
`survival`, `pack` and survival helpers; GameContext's survival members and the states `'pack' | 'book' | 'dead'`; the smoke test's
switch to Creative and its optional survival step.

## 23. `src/main.js` (glue; owns the game loop)

> **v0.10 amendment (§57, §58):** `STATE.DEVICE`; right-click operates controls (the control latch, Shift places); the R key's order (a part, a rune, the pocket key, the keg explanation); a left-click snuffs a keg burning in place.

Boot: `params = parseParams()`; unless `params.nosave`, `migrateLegacySave()` (§41.3; a status other than 'none' / 'migrated' is a
console warning); `currentSlot = params.slot ?? 1`; DOM handles; `atlasCanvas`, `atlasTexture`, `renderer`, `hud`, `menus`, `controls`, `audio`.
State machine: `title → loading → clickToPlay → playing ⇄ paused`, `playing ⇄ picker`, `playing ⇄ console`, `playing ⇄ editor`.
Console/editor are modal like the picker: `setState` BEFORE `controls.unlock()`, controls disabled, simulation frozen (the rune runner too),
rendering continues. Closing any modal goes through `enterPlayingFromModal()`: `enterPlaying()` then, if the pointer lock is not back after
`RELOCK_CHECK_MS` (Esc is not a user activation, so the request may be refused), the click-to-play overlay is shown instead of a dead playing state.
- **Title = the Worlds screen (§41)**: `menus.showTitle(listSlots(…, { repair: !nosave }), { now, usage: storageUsage(slots), readOnly: nosave,
  defaultSeed: params.seed, focusSlot })`. Play → `loadSlot(slot)` (null → status line "World N could not be loaded" and a re-list), then
  `currentSlot = slot`, the name / createdAt from `save.meta`, start with the save. New World (slot, name, seedText) → refused with a status line
  when the slot is no longer empty (not under nosave), else `currentSlot = slot`, `worldName = normalizeWorldName(name, slot)`, `worldCreatedAt =
  Date.now()`, seed from the text (`seedFromInput`: `normalizeSeed` on trimmed text; empty → random `Math.floor(Math.random()*2**31)`), start.
  Rename / Duplicate / Delete → `renameSlot` / `duplicateSlot` / `deleteSlot`, then `menus.setWorlds` with a status line (`worldsFailMessage` on
  failure) and that row focused; under nosave they only say "Saving is off (?nosave=1): worlds cannot be changed".
  `params.autoplay || params.smoke` → skip the title and play slot `currentSlot`: `save = nosave ? null : loadSlot(currentSlot)`; a DAMAGED slot sets
  `params.nosave` (warning: never overwritten from a URL); then `params.seed ?? save?.seed ?? random` exactly as before (a different ?seed than the
  slot's save sets nosave), the name from the save's meta (else "World N").
- **Loading**: `world = new World({ seed, renderDistance: params.rd ?? RENDER_DISTANCE, edits: save?.edits })`; `world.onChunkMesh = renderer.setChunkMesh;
  world.onChunkUnload = renderer.removeChunkMesh`; spawn = save?.player ?? world.findSpawn() (WORLD position); each frame `world.update(spawn.x, spawn.z, LOADING_BUDGET_MS)`,
  show progress = meshed chunks within HEX distance `min(2, rd)` of the spawn chunk out of `hexDiscCount(that radius)` (19 by default);
  when `world.isReadyAt(spawn.x, spawn.z)` → create player (`createPlayer`, or restore), `controls.yaw = save?.player.yaw ?? Math.PI` (face +Z),
  then `clickToPlay` (or straight to `playing` when autoplay/smoke).
- **Playing** loop (`requestAnimationFrame` timestamp; `dt = min((t - last)/1000, MAX_FRAME_DT)`): `input = controls.getInput()`; handle
  `consumeFlyToggle()` → `player.flying = !player.flying; player.vy = 0`; digits/wheel → hotbar; `KeyE` → picker; `F3` → debug; `KeyM` → mute;
  mouse edges/holds → break (repeat `BREAK_REPEAT_S`) / place (repeat `PLACE_REPEAT_S`) / pick; `if (world.hasChunkAt(player.x, player.z)) stepPlayer(...)`;
  `time = advanceTime(time, dt)` (frozen when `params.time != null`); **`runner.update(dt)`** (rune scripts: after physics, before
  streaming, so their edits re-mesh this frame); `world.update(player.x, player.z)`; eye/dir/`raycastHex` (`REACH`);
  Keys: `KeyT` → console (empty), `Slash` → console prefilled `/`; `KeyR` → `interactTarget()` (rune block targeted: `runner.trigger(key,
  'interact')`, or a chat line explaining why not), `Shift+R` → `editTarget()` (opens the editor; `ensure` creates the default entry);
  placing a RUNE_BLOCK opens its editor at once. `hud.setTargetHint` each frame: `[label · ]R run · Shift+R edit` (variants for disabled /
  no Interact trigger).
  `renderer.setCamera/setFov(sprinting ? SPRINT_FOV : FOV, smoothed)/setHighlight/setSky/setUnderwater`; HUD; `renderer.render()`; stats every 250 ms.
- **Paused**: entered when pointer lock is lost while playing (and not opening the picker); simulation and clock freeze; keep rendering. Resume re-locks.
- Break rule: `hit && isBreakable(hit.blockId)` → `world.setBlock(hit.q, hit.y, hit.r, AIR)`; `audio.playBreak(group)`. Place rule: `hit && hit.face >= 0`;
  target `(tq, ty, tr) = faceNeighbor(hit.q, hit.y, hit.r, hit.face)`; require `inHeightRange(ty)`, `isReplaceable(world.getBlock(tq,ty,tr))`, and
  `!(isSolid(sel) && playerIntersectsBlock(player, tq,ty,tr))`; `audio.playPlace`.
  Pick (middle): if `hit` and placeable: select the slot containing it, else assign to the selected slot.
- Autosave every `AUTOSAVE_INTERVAL_S` when `world.editVersion` or `runeStore.version` changed or the player moved, plus on `pagehide`,
  `visibilitychange(hidden)`, pause, Save, Quit. Skipped when `params.nosave`. `buildSaveData` includes `runes: runeStore.export()` and (§41)
  `meta: { name: worldName, createdAt: worldCreatedAt, lastPlayed: Date.now() }`. Every save goes to `saveSlot(currentSlot, data)` — the current
  slot only; a failure shows the red toast `saveFailMessage(reason)` ('quota' → "Save failed: storage full — delete a world on the Worlds screen
  to make room") and the slot keeps its previous save. `finishLoading` saves a NEW world at once (it claims its slot; a no-op under nosave).
  The pause menu shows `menus.showPause(seed, physics, worldName)` (+ " · not saving" under nosave); "Save & Quit" (`#btn-quit`) saves and returns
  to the Worlds screen with that world's row focused. A Save & Quit whose save FAILS does not quit: the red toast explains, the world stays
  open and the button turns into "Quit Without Saving" (`menus.setQuitUnsaved(true)`, reset by the next pause); pressing it saves once more
  and, failing again, quits with the Worlds status line `“<name>” was not saved (storage full) — its last save is kept. Delete a world to
  make room.` (the world is never closed without the player choosing to lose the unsaved part).
- Runes lifecycle in main: ONE `RuneStore` for the session; `startLoading` sets `world.onBlockChange = onBlockChanged` (RUNE_BLOCK appears →
  `store.ensure`; RUNE_BLOCK disappears → `runner.cancel(key)`, `store.delete(key)`, close the editor if it shows that rune), resets the runner
  and calls `runeStore.replaceAll(save.runes)`; `finishLoading` builds the `CommandContext` (§26.3), creates the `RuneRunner`, wires
  `runner.onLog → logLine` (console + chat) and `runner.onTrigger` (click sound for interact/step), and `runner.seedStep()`; `quitToTitle` /
  `dispose` reset the runner and clear the store. `game.teleport` also calls `runner.seedStep()` (arriving is not stepping on). The pause menu's
  "Stop All Rune Scripts" calls `runner.stopAll()`. `game.runCommand(line)`, `game.runes`, `game.runner` are exposed for diagnostics.
- `?ui=console|editor|picker` (screenshot aid, autoplay only, ignored under `?smoke=1`; use with `?nosave=1`): after entering playing, `showDebugUi()` opens the console
  with `help` printed, opens the block picker (`picker`, no world writes), or runs `setblock q y r rune_block` three cells ahead, stores a sample rune (label "lift", stepOn + chain) and opens
  its editor — i.e. it WRITES to the world.
- The relock fallback (click-to-play after a refused lock) and `saveOnLeave` both save in any state that has a player, and `saveOnLeave`
  first flushes an open editor's fields into the store, so edits made in a modal are never lost when the page is left. A pointer lock that
  arrives while in click-to-play (a late grant of the modal-close request) enters playing directly. Modal keys (E, T, /) are consumed before
  the hotbar digits each frame. The editor's "Enabled" switch turned off cancels the rune's running script, like `rune q y r off`.
- **Block physics (v0.8, §33–§37).** `startLoading` creates ONE `BlockPhysics(world, physicsHooks)` right after the World (before any
  chunk generates), sets `world.onChunkGenerated → blockPhysics.onChunkGenerated`, and imports the save's switches — a restored save
  WITHOUT a `physics` field gets `importSwitches({ collapse: false })` and, once playable, the chat line OLD_WORLD_PHYSICS_NOTE
  ("New: block physics! Collapse is off for this older world — turn it on in Esc → Physics"); new worlds start all on.
  `onBlockChanged` forwards every change to `blockPhysics.onBlockChange` LAST (after black holes, campfires, runes). Black-hole eats
  write lazily. physicsHooks: `say` → logLine; `areaJobsActive` → `runner.hasActiveJobs()`; `bodies` → [player, pigs in loaded
  chunks]; `player`; `sound(name, x, y, z, v)` → `audio['play' + Name]` when it exists (`break:<group>` → playBreak), volume ·
  (1 − d/range) with range BOOM_SOUND_RANGE for 'boom' else PHYSICS_SOUND_RANGE (d from the player's chest), splash / hiss / fizzle
  throttled by SPLASH_MIN_INTERVAL_S / HISS_MIN_INTERVAL_S / FIZZLE_MIN_INTERVAL_S; `particles` → `particles.emit`; `knock(body, vx,
  vy, vz, fromX, fromZ)` adds the velocity — a pig also gets `pigs.hit(pig, fromX, fromZ, false)` (flash and flee, NO kick: a blast
  or a log pushes every body the same) and a squeal within 16 units, at most ONE per frame (the loudest, played after
  `blockPhysics.step`: a blast through a herd took every audio voice from the boom).
  `stepPlaying` order: input & interaction → player (pull = black holes + `fluids.currentAt(player feet + 0.1)`; pigs' pullAt adds
  `currentAt(feet + 0.1)` too) → black holes → pigs → **`blockPhysics.step(dt)`** → campfires → `resolveBodies([player, pigs…,
  …blockPhysics.bodies()])` → **unstick player** (when `!isFreeAt(player)`: `findFreeY(…, floor(y)+1, 3)`, vy ≥ 0) → time → runes →
  streaming. `renderFrame`: `fallingRenderer.sync(blockPhysics.renderItems())`, `explosions.flash(out)` → `fallingRenderer.setFlash`,
  `explosions.shakeOffset(eye, out)` added to the camera position, `particles.update(dt)` (0 unless playing with physics not paused).
  Interaction: player break / place go through `blockPhysics.asPlayer(() => world.setBlock(…))`; with WATER selected (and the eye
  cell not water — §35.5) the crosshair ray uses `isHit = isTargetable(id) || isWaterSource(id)` and left-click on a source sets it to AIR; `explosions.raycast` runs after
  the pig ray (up to the nearer hit) and a lit barrel under the crosshair takes it (left-click → `explosions.snuff(target)`); R on a
  BLAST_BARREL → `blockPhysics.asPlayer(() => explosions.lightAt(q, y, r))` (chat line when explosions are off); target hints
  `Blast Barrel · R: light` / `Blast Barrel · burning! click: break it` (`explosions.isBurning`, §38.2) / `Blast Barrel (explosions
  are off)` / `lit barrel · click: put it out`.
  Saving: `edits: blockPhysics.exportEdits()` (never the live world, §33.9), `physics: blockPhysics.exportSwitches()`; autosave also
  fires when `blockPhysics.switchVersion` changed. Pause menu: `menus.showPause(seed, physicsMenuState())`; `onPhysicsToggle(name)`
  flips the switch (click + toast), `onUndoPhysics` → `blockPhysics.undo()` (chat line + toast). The CommandContext gets
  `physics` (getter). `game.physics` exposes it. `quitToTitle` / `dispose` drop it and clear the renderers.
- **Zombies (§39.3)**: `stepZombies` runs right after `stepPigs` (so the order is player → black holes → pigs → zombies →
  blockPhysics → campfires → resolveBodies); zombies join `resolveBodies` and PhysicsHooks.bodies; `renderFrame` calls
  `zombieRenderer.sync(zombies.list)` and fades the HUD hurt flash.
- **The Hollow Watcher (§40.4)**: `stepWatcher` runs right after `stepZombies` (… → zombies → watcher → blockPhysics → …); it is not
  a body. `renderFrame` calls `watcherRenderer.sync(watcher.figure, player.x, eyeY, player.z, fxTime)`.
- Diagnostics: `installErrorCapture` → `hud.showError`; `installDebugHandle`; if `params.smoke` → `runSmokeTest(game)` once playing.
- `window.resize` → `renderer.resize(innerWidth, innerHeight)`.
- **Survival (v0.9)**: states `pack`, `book`, `dead`; the frame order with its death checkpoints, the queued mode switch, the second
  `waterHit` ray, hold-to-dig, the R priorities, RMB use, the pack screen, lanes, fire spots and fuel, damage, death and waking,
  saving and loading: **§49**. Creative's code paths are unchanged.

## 26. `src/commands.js` (PURE — the command language)

```js
export const COMMANDS                 // CommandSpec[] { name, usage, summary, args: kind[], min, scriptOnly? } — `help` renders it, tests iterate it
export const HELP_FOOTER, COMPASS     // COMPASS = { north: 0, west: 90, south: 180, east: -90 } (yaw degrees as F3 shows them)
export function parseLine(text, lineNo = 1)   // → ParsedCommand { line, name, args, raw } | ParseError { line, message } | null (blank / comment)
export function parseScript(text)             // → { commands: ParsedCommand[], errors: ParseError[] }; never throws; lines beyond
                                              //   MAX_RUNE_SCRIPT_LINES → one error "too many lines (N > 128); the rest is ignored"
export function resolveBlock(token)           // → { id } | { error }
export function parseTimeSpec(token)          // → day fraction | null ;  parseDurationSpec(token) → GAME seconds | null
export function yawToDegrees(yaw)             // radians → [-180, 180)
export function hexAreaCells(q, y0, r, radius, height, ring)  // [q,y,r][] of the disc / ring, y0 .. y0+height-1
export function executeCommand(cmd, ctx)      // → CommandResult { ok, message, wait?, stop?, job? }; never throws
```
### 26.1 Grammar (normative)
`line := WS* ( '#' .* | '/'? NAME (WS+ ARG)* )? WS*` over `text.split(/\r?\n/)`. `#` is a comment ONLY as the first non-blank character.
NAME is matched case-insensitively. `say` takes the rest of the line verbatim (trimmed; no quoting; `#` not special inside).
`NUMBER := ('~' | '@') SIGNED? | SIGNED`, `SIGNED := [+-]? ( \d+ (\.\d*)? | \.\d+ )` — no exponent, hex, Infinity or NaN.
Argument kinds: `cell` (must resolve to an integer; `~`/`@` allowed), `num` (float; `~`/`@`), `angle` (`num` or an OWN key of COMPASS — never
`constructor`), `int` (plain integer literal, no `~`/`@`), `block`, `word`, `choice:a|b`, `rest`. Parse-time checks: unknown command →
`unknown command "x" (try help)`; arg count → `<name>: expected <usage args> (got N args) — usage: <usage>` where `<usage args>` is the first
form of the usage (forms are separated by ` | ` with spaces; the `|` inside a choice list is kept); number syntax per kind; a bad choice →
`<name>: expected one of a, b, got "x" — usage: …`; choices lower-cased. `parseScript` keeps the first MAX_RUNE_SCRIPT_LINES lines and reports
`too many lines (N > 128); lines after 128 are dropped` (the store and the editor really drop them).
Every execution failure is `<name>: <message> — usage: <usage>`.
### 26.2 Resolution
`~` = the PLAYER: for cell args `worldToHex(p.x, p.z)` / `floor(p.y)`; for `tpw` the world position; for `look` the degrees F3 shows.
`@` = the EXECUTING RUNE's cell (`ctx.rune`); for `tpw` its centre and `y + 1`; in the console (`ctx.rune === null`) it is the error
`@ is only valid inside a rune script`. Offsets may be negative (`~-1`). A cell arg that is not an integer after resolution →
`expected an integer for <arg>, got "~0.5"`. Block tokens: exact `name` → `displayName` with `_` for spaces → unique prefix (name or
display name) → unique substring → integer id `0 ≤ id < BLOCK_COUNT`; `minecraft:` prefix stripped; ambiguity lists the candidates;
unknown → `unknown block "x" (type blocks to list them)`.
### 26.3 CommandContext (built by main, §23)
`{ world, player, controls {yaw, pitch}, getTime(), setTime(t) (never touches day), addTime(gameSeconds) (day += floor when passing
midnight forwards), timeFrozen, hotbar, selected, setHotbarSlot(slot, id), say(text), teleport(x, y, z), setFlying(on), runes: RuneStore,
runner: RuneRunner, rune: Rune|null, running: Running|null, seed, physics?: BlockPhysics (v0.8), pigs?: Pigs, zombies?: Zombies (§39),
watcher?: Watcher, watcherWorld?: WatcherWorld (§40; main's getter refreshes the view first) }`. The runner sets `rune`/`running` around each script command; the
console executes with both `null`.
### 26.4 Commands (exact behaviour)

> **v0.10 amendment (§58; DESIGN-circuits §6.5):** `switch`, `timer`, `radio`, `volts`, `circuits`, `blackholes`; `ignite` lights a keg (3 s, in place), a fuse or a charge through `ctx.circuits`; `give black_hole` explains; `resolveBlock` accepts `BLOCK_ALIASES`.
| command | behaviour |
|---|---|
| `help [cmd]` | all usages + summaries + HELP_FOOTER, or one command's usage |
| `blocks` | `id name (Display Name)` for AIR and every placeable block |
| `pos` | `cell q y r · world x y z (2 dp) · yaw d pitch d` |
| `seed`, `edits` | the seed; `N edited cells (≈ KB, budget MAX_TOTAL_EDITS)` |
| `tp q y r` | feet to the centre of cell (q, r) at the first free height `findFreeY(y, 2)`; refuses `y` outside `0..WORLD_HEIGHT−2`, `target is not loaded` (chunk), `target is inside a block` |
| `tp q r` | onto the surface: `findStandingY(…, WORLD_HEIGHT − 2)`; `no ground at (q, r)` |
| `tpw x y z` | world floats, `y` in `0..WORLD_HEIGHT−2`, same loaded/free rules |
| `look yaw pitch` | degrees (F3 convention), yaw may be a COMPASS word; yaw wrapped, pitch clamped to ±PITCH_LIMIT |
| `setblock q y r <block>` | refuses `bedrock cannot be placed` (BEDROCK as the block), out-of-range y, unloaded chunk, `that cell is occupied by you` (solid block intersecting the player), `bedrock cannot be replaced`; same block → ok "already"; RUNE_BLOCK allowed (the hook creates/deletes the rune) |
| `fill q1 y1 r1 q2 y2 r2 <block>` | inclusive axial box (corner order irrelevant), `(dq+1)(dy+1)(dr+1)` cells |
| `hexfill q y r radius height <block>` | `hexDiscCount(radius) · height` cells, layers `y .. y+height−1`; radius `0..AREA_MAX_RADIUS`, height `1..AREA_MAX_HEIGHT` |
| `hexring q y r radius height <block>` | the ring at exactly hex distance radius: `(radius === 0 ? 1 : 6·radius) · height` cells |
| `time set <spec>` | noon 0.5, midnight 0, day 0.25, night 0.75, `HH:MM` (0..23:0..59), bare integer 0..24 = hours (24 → 0), a number with a decimal point in [0,1] = fraction; `time is frozen by ?time=` |
| `time add <dur>` | GAME seconds (86400/day): `HH:MM`, `Nh`, `Nm`, `Ns`, a signed number with a decimal point ≤ 1 = fraction of a day, a signed integer = seconds; negatives allowed; `day` bumps only forwards |
| `fly on|off|toggle` | `setFlying` |
| `give <block|item> [slot]` | placeable blocks, or (§98) any item that is not a block (Creative); slot `1..9` integer literal (default: selected) |
| `say <text>` | `ctx.say(text)`; the result message is empty |
| `run q y r` | `runner.trigger(key, running ? 'run' : 'console', running ? { wave, hops + 1 } : undefined)`; failure reason is the message |
| `wait <s>` | scripts only; `WAIT_MIN_S..WAIT_MAX_S` → `{ wait }` |
| `stop` | scripts only → `{ stop }` (the script ends WITHOUT chaining) |
| `stopall` / `resume` | `runner.stopAll()` (cancel all + pause every automatic trigger) / `runner.resume()` |
| `runes` | one line per stored rune: `q y r · label · triggers|OFF · running|idle` (first 50) |
| `rune q y r on|off` | sets `enabled` (creates the entry); off also cancels its script |
| `summon zombie [q y r]` | §39, needs `ctx.zombies` (`zombies are not available here`); refuses while switched off (`zombies are off in this world (zombies on to allow them)`), at ZOMBIE_MAX, unloaded targets, 2–3 args; like `summon pig` with the zombie's size, facing the player; works by day too (it then burns under open sky) |
| `zombies [clear\|on\|off]` | §39: `N zombies (max 16) · zombies are on\|off in this world`; `clear` → `removed N zombies`; `on`/`off` → `setEnabled` → `zombies on (saved with this world)` / `zombies off (saved with this world)[: removed N zombies]` / `zombies are already on\|off` |
| `summon watcher [q y r]` | §40, needs `ctx.watcher` and `ctx.watcherWorld` (`the Watcher is not available here`); refuses while switched off (`the Watcher is off in this world (watcher on to allow it)`), while one is present (`the Watcher is already here`), 2–3 args. Alone: `watcher.summon(watcherWorld)` — far away in view at any time of day; none found → `no open ground for it out there in view (try another direction, or a render distance of 4 or more)`. With a cell: y in `0..WORLD_HEIGHT−3`, loaded (`target is not loaded`), feet at `findFreeY(y, 2, radius 0.2, WATCHER_HEIGHT)` (`target is inside a block`) → `summonAt`. Ok: `summoned the Watcher at q y r, N away` |
| `watcher [on\|off]` | §40: `the Watcher is on\|off in this world · it is here, N away` / `· it is not here`; `on`/`off` → `setEnabled` → `the Watcher on (saved with this world)` / `the Watcher off (saved with this world)[: it is gone]` / `the Watcher is already on\|off` |
| `physics status\|on\|off` | v0.8, needs `ctx.physics`: `status` → `physics.statusText()`; `off` / `on` → `setPaused` ("block physics paused: nothing falls, flows or explodes until physics on (not saved)" / "block physics running"); a lone feature name reports `<f> is on\|off` |
| `physics <falling\|water\|collapse\|explosions> on\|off` | `setSwitch` → `<f> on\|off (saved with this world)` or `(already)`; an unknown feature fails |
| `undo` | `physics.undo()`: its message (ok) or failure (`nothing to undo …`, `… too late to undo`); in Survival `not in Survival` (§33.8) |
| `ignite q y r` | y in range and the cell loaded, then `physics.explosions.ignite(q, y, r)` → its `{ ok, message }` |
| `drain [radius]` | radius `0..DRAIN_MAX_RADIUS` (default DRAIN_DEFAULT_RADIUS) around the rune's cell in scripts, the player's cell (`worldToHex`, `floor(y)`) in the console → `physics.fluids.drain(q, y, r, radius)` |
All four fail with `block physics is not available here` when the context has no `physics`.
**v0.9 Survival** (through the optional `ctx.survival`, §49): `mode [creative|survival]` — the new flag **`consoleOnly: true`**
(only `mode` has it; no command is both scriptOnly and consoleOnly): `executeCommand` fails `mode is only valid in the console` while
`ctx.running` (a rune's step-on script could otherwise reload the world under the runner); no args → `mode: creative` / `mode: survival
(Health 87 · Nourishment 64 · Hydration 51 · 36.9 °C)`; with one → `ctx.survival.setMode(m)` (queued) and its message. `vitals
[full|health|nourishment|hydration|temp|breath] [value]` (prints stats and labels, or sets one, clamped; `~` relative; `full`
restores all; without a state `no survival state in this world (try mode survival)`). `pack [list|add|clear] [item] [count]` (`add`
through `resolveItem`, counts 1–9999, `added 12 Rock` / `… (3 did not fit)`; a `packAdd` result with `refused` fails with that text —
main's `consolePackAdd` (§49) refuses a second Handbook: `the pack already has a handbook`, `one handbook is enough` for a count above
1; `clear` empties the pack and the worn items and then the Handbook comes back, `consolePackClear`). `items [filter]` (8 keys a
line). In Survival `fly` and `undo` fail `not in Survival` and `give` fails `in Survival use: pack add <item> [count]`.
**Area commands** (fill/hexfill/hexring) validate BEFORE writing anything: `total > MAX_FILL_CELLS` → `too large: N cells (max M)`;
`rune_block` as the fill block → `use setblock for rune blocks`; `bedrock` → `bedrock cannot be placed`; any addressed `y` outside `0..WORLD_HEIGHT−1` → refused; ATOMIC across
chunks: every covered chunk column must be loaded, else `N cells are in unloaded chunks (nothing changed)`; `world.editCount + total >
MAX_TOTAL_EDITS` → `world edit budget exceeded …`. Then they return an `AreaJob` whose `step(maxCells)` writes cells in chunk-major order
(`(cq, cr)`, then q, r, y) and SKIPS cells that already hold the block (`unchanged`), RUNE_BLOCK cells (`skippedRune`), BEDROCK
(`skippedBedrock`) and — for solid blocks — cells intersecting the player (`skippedPlayer`); `summary()` →
`<name>: N cells set to <block> (… unchanged, skipped …)`. The runner advances jobs under `MAX_CELLS_PER_FRAME` per frame.

## 27. `src/runes.js` (PURE — Rune Blocks)

```js
export const RUNE_DEFAULTS   // { script:'', label:'', enabled:true, interact:true, stepOn:false, stepCooldown:1, repeat:false, repeatInterval:5, chain:false }
export const SOURCE          // { INTERACT:'interact', STEP:'step', REPEAT:'repeat', CHAIN:'chain', RUN:'run', CONSOLE:'console' }
export function runeKey(q, y, r) → `${q},${y},${r}`;  parseRuneKey(key) → [q, y, r] | null  (strict /^(-?\d+),(-?\d+),(-?\d+)$/, y in range, q/r safe integers, never −0)
export function clampScript(text)                      // ≤ MAX_RUNE_SCRIPT_CHARS chars AND ≤ MAX_RUNE_SCRIPT_LINES lines
export function normalizeRune(q, y, r, partial)        // complete Rune: unknown fields dropped, booleans coerced, stepCooldown 0..3600, repeatInterval 0.25..3600, label ≤ 32, non-finite → default
export function runeToJSON(rune)                       // non-default fields only, in order script, label, enabled, interact, stepOn, stepCooldown, repeat, repeatInterval, chain
export function isDefaultRune(rune)
export function normalizeRunesJSON(raw)                // → { runes: RunesJSON, warnings } — canonical keys (last write wins), pristine entries dropped, ≤ MAX_RUNES kept in key order
export function validateRunesJSON(raw, edits)          // normalizeRunesJSON + drop entries whose cell is not `[localIndex, RUNE_BLOCK]` in edits (orphans)
export function hasRuneEdit(edits, q, y, r)
export class RuneStore {
  constructor(max = MAX_RUNES); map; version; max      // version bumps on every change; replaceAll resets it to 0 (like World.editVersion)
  size; storedCount (non-pristine entries); get(key); has(key); ensure(q,y,r) → Rune (always; pristine entries are free); set(q,y,r,partial) → Rune|null
  (merges only the DEFINED fields of partial; null when the result would be a NEW stored rune beyond the cap); delete(key) → boolean; clear()
  replaceAll(json) → warnings; export() → RunesJSON (sorted, non-pristine, non-default fields); list() → Rune[] sorted by (q,y,r)
  sweep(world) → n   // drops entries whose cell is LOADED and not RUNE_BLOCK; never touches unloaded cells
}
export class RuneRunner {
  constructor(store, ctx); setContext(ctx); onLog = (line, isError) => {}; onTrigger = (key, source) => {}
  trigger(key, source, { wave?, hops? } = {}) → { ok, reason? }
  runConsoleLine(line) → { ok, message }   // synchronous; an area command's job is queued as a `console#N` Running
  cancel(key); cancelAll(); stopAll() (cancelAll + paused = true); resume(); reset(); seedStep(); isRunning(key); getLastRun(key); update(dt) → { executed, fired }
  hasActiveJobs() → boolean   // v0.8: some running script / console job still has an area job (block physics batches its support seeds)
}
```
### 27.1 Semantics (normative)
- A RUNE_BLOCK cell with no entry behaves as the default Rune; `ensure` creates the (pristine) entry on placement / first interact / edit.
  Only stored (non-pristine) runes count toward `MAX_RUNES`: `set` returns null when it would create one more stored rune beyond the cap
  (the block still exists; main toasts "Too many rune blocks"). The cap therefore means the same thing before and after a reload.
- `trigger` refuses, in this order, with these reasons: invalid key; `rune at (q,y,r) is not loaded`; `no rune block at (q,y,r)` (and deletes
  the entry); `rune at (q,y,r) is disabled`; `rune triggers are paused (press R on a rune or run resume)` (unless source is interact/console);
  `rune at (q,y,r) is already running`; `chain limit reached (32 hops)`; `rune at (q,y,r) already ran in this activation` (same wave);
  `too many running scripts (64)`. Interact/console sources clear `paused` and start a NEW wave; chain/run propagate the caller's wave.
  Parse errors of the script are logged at start (`[q,y,r:LINE] message`, at most 3 per run) and the well-formed lines still run; runtime
  command failures are logged with their own cap of 3 per run (the first excess of either kind becomes `… more parse|command errors suppressed`).
- `update(dt)` phases: (1) cancel scripts whose LOADED cell is no longer RUNE_BLOCK (and delete the entry); (2) `waitLeft -= dt` for every
  running script, then round-robin passes over a snapshot in start order — one command per live script per pass — until
  `MAX_COMMANDS_PER_FRAME` commands or `MAX_CELLS_PER_FRAME` job cells are spent (a script whose wait just ended resumes this frame; a
  job is advanced by `step(remainingCells)`); a failing command logs `[q,y,r:LINE] message` and the script CONTINUES; (3) pending chain
  entries age by dt and fire FIFO when due; (4) repeat: for each stored rune with `enabled && repeat` whose chunk is loaded and which is not
  running: `acc += dt`; at `acc ≥ repeatInterval` → `acc = 0`, trigger (unless paused); acc is held at 0 while the script runs and frozen
  while the chunk is unloaded; (5) step-on: cooldowns age by dt; the set S of RUNE_BLOCK keys among `supportingCells(player)` (empty unless
  `onGround`) is compared with last frame's set; for each key in S \ S_prev with `enabled && stepOn`, no cooldown left and not paused →
  trigger and set the cooldown to `stepCooldown`; `S_prev = S` every frame. `seedStep()` (spawn, teleport — also when the teleport is
  executed by a script mid-frame) seeds `S_prev` from the current position ignoring `onGround` and marks the seed PENDING; while pending,
  phase 5 leaves `S_prev` untouched and adopts `S` without firing on the first frame the player is `onGround` again — so arriving by
  teleport, including the landing after a mid-air teleport, is never a step-on.
- A script FINISHES when its cursor passes the last command → if the rune's LIVE store entry (the editor may have replaced it mid-run) has
  `chain && enabled`, enqueue `faceNeighbor(q, y, r, f)` for
  `f = 0..7` in face order with `due = CHAIN_DELAY_S`, the same wave and `hops + 1`; `stop` finishes WITHOUT chaining; CANCEL (block replaced,
  `stopall`, `rune … off`, reset) never chains. Chain targets that are not loaded rune blocks are skipped silently. Running scripts are
  detached from streaming: a chunk unloading does not cancel them (their commands simply report "not loaded").
- Nothing of the runner is ever saved: after a load no script runs, every accumulator is 0 and every cooldown has elapsed.

## 28. `src/console.js` and `src/runeEditor.js` (DOM)

```js
export function createConsole(doc, { onLine(line) → {ok,message}|void, onClose() })
/** Console = { open(prefill = ''), close(), isOpen(), log(text, isError = false), clear(), dispose() } */
export function createRuneEditor(doc, { onChange(key, partial), onRun(key), onClose(key) })
/** RuneEditor = { open(rune, lastRun = null), close(), isOpen(), getKey(), getFields(), dispose() } */
```
Console: binds `#console`, `#console-log`, `#console-input`. `open` shows the layer and, on the NEXT tick, focuses the input and sets the
prefill (so the keypress that opened it never lands in the line). Enter: empty → `onClose`; else push to history (≤ CONSOLE_HISTORY, no
consecutive duplicates), echo `> line`, call `onLine`, log `result.message` (red when `ok === false`), clear the input, stay open. Esc →
`onClose`. ↑/↓ walk the history (the unsent draft is restored below the newest entry). The scrollback keeps ≤ MAX_CONSOLE_LINES lines;
multi-line text is split. Keydown events on the input never bubble. A document-capture fallback handles Esc/Enter while the console is
open but the input lost focus (a click on the scrollback or the canvas), and refocuses the input on a printable key.
Editor: binds `#rune-editor`, `#rune-cell`, `#rune-label`, `#rune-script`, `#rune-counter`, `#rune-errors`, `#rune-enabled`, `#rune-interact`,
`#rune-stepon`, `#rune-cooldown`, `#rune-repeat`, `#rune-interval`, `#rune-chain`, `#rune-lastrun`, `#rune-run`, `#rune-done`, `#rune-revert`.
`open(rune, lastRun)` fills every field, remembers the original for Revert and shows `last run (source): finished|cancelled after N commands,
M errors` / `never run`. Typing in the script/label calls `onChange(key, fields)` after EDITOR_DEBOUNCE_MS; checkbox/number changes call it
immediately; `Run` → flush + `onRun`; `Done` → flush + `onClose`; `Revert` → original fields + flush; Esc (document capture) → flush +
`onClose`. The counter shows `n / 128 lines · m / 4096 chars`; `#rune-errors` lists `line N: message` from `parseScript` live. Typing past
MAX_RUNE_SCRIPT_LINES lines trims the textarea on input (chars are capped by `maxlength`), so what the editor shows is exactly what the store
keeps; edits are therefore never lost (main writes them to the store), and main treats Esc/Done/Run as "close" only.

## 29. `src/blackholes.js` (PURE — Black Holes, v0.5)

> **v0.10: superseded where they differ by §54** (the Collapsar Charge, activation, phases, the swirl and its escape rule, the switch, events, the vortex renderer).
> **§109 supersedes both where they differ**: the pull (now a flow from one model), the radii, what is swallowed and when, the timings, breaking a hole, and everything about masses, motion, mergers, the Hawking Seed and the memory.

`BLACK_HOLE` ("Black Hole", tile 72 `black_hole`: starfield + two-armed orange→violet accretion swirl around a black horizon, alpha 255)
is placeable and breakable, `solid: false, opaque: false`, layer OPAQUE, soundGroup glass. Worldgen never emits it, so every hole is a
recorded edit.

```js
export function holeKey(q, y, r)           // "q,y,r"
export function canSwallow(id)             // false for AIR, liquids, BEDROCK, RUNE_BLOCK, BLACK_HOLE; true otherwise
export const EAT_OFFSETS                   // frozen [dq,dy,dr] list: hex distance ≤ R and centre distance ≤ R (R = BLACK_HOLE_EAT_RADIUS),
                                           //   centre excluded, sorted by distance, then dy, dq, dr
export function columnHasEdits(edits, q, r) // true when World.edits records any cell of column (q, r) (128 lookups, y innermost)
export class BlackHoles {
  holes: Map<key, {key,q,y,r,cx,cy,cz,due,offset}>; size; inert   // inert = BLACK_HOLE cells refused at the cap (do nothing)
  add(q,y,r) / remove(q,y,r) / clear()     // add refuses duplicates; past BLACK_HOLE_MAX_TRACKED (256) it records the cell as inert
                                           //   instead. remove forgets the cell (tracked or inert); when it frees a tracked slot,
                                           //   the oldest inert holes are added until the cap is full again (no reload needed)
  onBlockChange(q,y,r,prev,next)           // BLACK_HOLE appears → add; disappears → remove; a swallowable cell appears → every hole whose
                                           //   ball (|dy| ≤ R, hex distance ≤ R) contains it restarts its search (offset = 0)
  loadFromEdits(world.edits)               // clear, then add every edit whose id is BLACK_HOLE
  pullAt(x,y,z,out?) → [ax,ay,az]          // Σ over holes with 0 < d < BLACK_HOLE_PULL_RADIUS: toward the centre, magnitude STRENGTH·(1−d/R)²
  swallowing(player) → hole|null           // first hole with playerIntersectsBlock(player, q, y, r)
  nearestDistance(x,y,z,stopBelow=0)       // distance to the nearest hole centre (Infinity: none); may return early once below stopBelow
  respawnPoint(spawn, {getBlock,isLoaded,surfaceHeight,hasEdits}) → [x,y,z]   // see below
  update(dt, {getBlock,setBlock,isLoaded}) → [{q,y,r,id}]   // see below
}
```
`update` eats in rounds on one shared clock (`_clock`, set to BLACK_HOLE_EAT_INTERVAL_S when the first hole is added and by `clear`):
`clock −= dt`; when `clock ≤ 0`, `clock += INTERVAL` (reset to INTERVAL if still ≤ 0: one round per call at most) and every hole
gets `due = true` (one owed eat; owed eats never pile up). Holes are then visited round-robin from the cursor; a hole that is not
due, whose search is exhausted (offset past EAT_OFFSETS) or whose column is unloaded is skipped (staying due). Otherwise, while
fewer than BLACK_HOLE_MAX_EATS_PER_FRAME (64) cells were eaten this call, the hole scans EAT_OFFSETS from `offset` for the first
`canSwallow` cell — stopping (no cell) at one whose column is unloaded. An eat dirties the chunks of its column and its six side
neighbours (what `World.setBlock` marks); after the call's first eat, an eat that would bring the call's dirtied chunks above
max(BLACK_HOLE_MAX_EAT_CHUNKS_PER_FRAME (1), chunks dirtied so far) is held back (world.update re-meshes every dirtied chunk at
once, §9.1 step 2, so eats inside the frame's chunks are free and one frame re-meshes one chunk, or the 2–4 a border eat touches).
A held-back hole stays due, and the first one held back by either limit is where the next call starts (else the cursor advances
by one), so crowds in different chunks take turns. Otherwise `due = false` and the cell (if any) is set to AIR via `setBlock`,
reporting the old id. Because holes stay in step, a chunk full of holes is re-meshed once a round, not every frame.

`respawnPoint(spawn, world)`: columns over the hex rings 0..BLACK_HOLE_RESPAWN_RINGS (32) around spawn's column (ring n from
n × HEX_DIRS[4], n steps along each direction, like findSpawn) give candidates. A loaded column is searched UPWARD from its
natural ground, feet = `surfaceHeight(q, r) + 1` (worldgen; for spawn's own column that is findSpawn's height): the first feet
y with a solid cell at y − 1, AIR at y and y + 1 (water, a campfire or a hole there do not count) and `y + PLAYER_HEIGHT ≤
WORLD_HEIGHT`. The search climbs through solid cells and one-cell gaps, but two non-solid cells in a row that are no place to
stand end it (no candidate): the ground spot is taken by water, a hole or a fire, or was dug away, and anything higher would be
a roof, a sky platform or a canopy over that gap. So edits count — blocks stacked on the ground lift you onto them, ground a hole
ate is out — and a house built over spawn keeps you inside it, while a roof, a platform or leaves above a free spot never lift
you. An unloaded column without recorded edits (`hasEdits`) stands at its worldgen surface + 1 when the surface is ≥ SEA_LEVEL. The first candidate whose body middle (feet + PLAYER_HEIGHT/2) is at least
BLACK_HOLE_PULL_RADIUS from every tracked hole is returned (no pull there, and no eat ball reaches its floor, so a player standing
still is never swallowed); else the candidate farthest from every hole; else `spawn`.

v0.8: main's `blackHoleWorld.setBlock` writes LAZILY (`world.setBlock(q, y, r, id, true)`), and every eat reaches block physics
through onBlockChange like any removal (support seeds, gravity / water triggers).
main (§23): one `BlackHoles` for the session; `startLoading` calls `loadFromEdits(world.edits)` right after wiring
`world.onBlockChange`, whose handler forwards every change to `blackHoles.onBlockChange` first. `stepPlaying` writes
`pullAt(player.x, player.y + PLAYER_HEIGHT/2, player.z)` into `input.pullX/Y/Z` before `stepPlayer`, then (if any hole exists)
teleports a swallowed player to `respawnPoint(world.findSpawn(), view)` (view: live `getBlock`, `hasChunkAtCell`,
`getSurfaceHeight`, `columnHasEdits(world.edits, …)`); the chat line "You were swallowed by a black hole!" and the glass break
sound play at most once per BLACK_HOLE_SWALLOW_LINE_S (2 s, `fxTime`). When `inert` becomes non-zero it logs once (again only
after it has dropped to 0) "Only 256 black holes can be active at once: the rest do nothing until some are broken." Then it runs
`update`, playing at most one break sound per frame for an eaten cell within 16 units. `placeSelected` refuses a BLACK_HOLE that
would intersect the player (like solid blocks). Constants live in config.js (`BLACK_HOLE_*`); with the §12 pull rule, walking,
hopping, sprinting or flying away from a hole on the floor escapes from 1.5 units out, and standing still never does.

## 30. `src/pigs.js` (PURE) and `src/pigRenderer.js` (three) — Pigs, v0.5

A pig is `createBody(x, y, z, { radius: PIG_RADIUS 0.42, height: PIG_HEIGHT 0.9, mass: PIG_MASS 0.7 })` plus
`{ id, yaw, targetYaw, mode: 'idle'|'walk'|'flee', timer, hurt, walkPhase, oinkIn }`, moved by `stepPlayer` (so it collides with
terrain as its own cylinder, swims, hops one-cell ledges and feels black-hole pull). It fits under one-cell overhangs but not
through one-cell tunnels. At the start of each update a pig that overlaps a solid cell is lifted to `findFreeY(…, floor(y)+1, 3)`
with its own size (blocks filled into it by commands).
Pigs never die **in Creative**; in Survival see §45 (`health`, `wound`, `pruneFar`, `spawnNatural(…, surfaces)`) and §49 (hunting
and repopulation). Constants `PIG_*` live in config.js.
```js
export function seededRng(seed)                // mulberry32
export function validatePigsJSON(raw)          // → { pigs: [{x,y,z,yaw}], warnings }: finite numbers, y ≥ −16 (above
                                               //   WORLD_HEIGHT is clamped to it, not dropped), ≤ PIG_MAX kept
export const PIG_HEAD_BOX                      // { x: 0.22, y0: 0.49, y1: 1.0, z0: −0.78, z1: −0.33 }: the drawn head, snout
                                               //   and ears in pig space (facing −Z, feet at y 0), outside the cylinder
export function rayHeadBox(pig, ox, oy, oz, dx, dy, dz) → number   // entry distance into PIG_HEAD_BOX turned by pig.yaw
                                               //   (0 inside, Infinity on a miss)
export class Pigs {
  list, size, clear()
  spawn(x, y, z, yaw = 0) → Pig|null           // null at PIG_MAX or non-finite input; mode idle
  remove(pig) → boolean
  update(dt, { getBlock, isLoaded(x, z), pullAt?, hasCampfires? }) → Pig[]   // oinks due this frame; pigs with y < −16 are
                                               //   removed; pigs whose chunk is unloaded are frozen; hasCampfires() false =
                                               //   the world has no CAMPFIRE cell at all (absent: assume it may)
  hit(pig, fromX, fromZ, kick = true) → boolean  // false during the PIG_HURT_S flash; else knockback PIG_KNOCKBACK away, vy ≥ 5
                                               //   (only with `kick`; main's physics knock hook passes false, §23), hurt flash,
                                               //   mode flee for PIG_FLEE_S facing away
  raycast(ox, oy, oz, dx, dy, dz, maxDist) → { pig, distance }|null   // the nearer of the body cylinder PIG_RADIUS ×
                                               //   PIG_HEIGHT at the feet and PIG_HEAD_BOX (rayHeadBox)
  export() → PigJSON[] (mm-rounded; y clamped to ≤ WORLD_HEIGHT) ; load(validatedList)
  spawnNatural(count, q0, r0, seed, getBlock, isLoadedCell, minDist = 4, maxDist = 18) → placed   // grass surfaces only, seeded
}
// Shared with zombies (§39): fireAhead(getBlock, x, z, yaw, fy) (AI step 3's fire look-ahead; Pigs._fireAhead delegates),
// shoreYaw(getBlock, x, y, z) → yaw|null (the bank search of step 1; Pigs._shoreYaw delegates), isOpen(id), wrapAngle(a).
```
AI per frame (`canHop` = the pig has no `carrier` and no pig in the list has it as `carrier`, both links from the end of last
frame — §31; a pig standing on or carrying another body never hops, so pigs cannot climb a wall on each other's backs):
1. **In water** (`inWater`, mode not flee): the pig swims — mode walk. A re-aim is due when the mode was not walk, the timer ran
   out or the timer exceeds SWIM_REAIM_S 0.75 (it just fell in); at most SHORE_SEARCHES_PER_UPDATE (2) pigs re-aim per update
   (a due pig past that budget keeps its heading and re-aims on a later frame), so pigs that fell in together do not all search
   in one frame. A re-aim sets the timer to SWIM_REAIM_S and `targetYaw` toward the pig's **bank target** (below); when there is
   none the heading is KEPT (it crosses open water in a straight line instead of circling), except that a pig that touched a
   wall since its previous re-aim (`wallSinceAim`, set whenever `hitWall` after its physics step, cleared at every re-aim — a
   swimmer pressed into a high wall exit-jumps and touches it only on some frames) turns randomly within ±0.75π. No edge rule;
   steps 2–3 are skipped. "Open" for a bank (and for hopping) means not solid, not CAMPFIRE, and not water a pig would swim in:
   a flowing film whose surface is at most WADE_DEPTH (levels 1–3) counts as open, so a beach under a thin flow is still a bank.
   **Bank target**: wy = the topmost liquid cell of the pig's column, starting from floor(y) or floor(y) + 1 (neither liquid: no
   target). Columns are read at wy: *water* = liquid at wy and not solid at wy + 1; *bank* = not liquid at wy and either solid at
   wy with wy + 1 and wy + 2 open (stand at wy + 1, level with the surface) or solid at wy + 1 with wy + 2 and wy + 3 open (stand
   at wy + 2, which SWIM_EXIT_JUMP clears), open = not solid, liquid or CAMPFIRE. A breadth-first search runs from the pig's column
   over water columns up to SHORE_SEARCH (20) hex steps away (≤ 1261 columns, one window of reads per search); a step from a
   searched column to a neighbour that is water or a bank is refused when BOTH cells flanking their shared edge block it — not
   water, and solid at wy or wy + 1 for a step into water, at the bank's stand level for a step onto a bank (a one-cell gap is too
   narrow for a pig). So a bank always borders water the pig can reach. The first BFS layer that reaches a bank ends the search,
   and its bank nearest the pig (world distance) is the goal. The pig heads for the farthest node of the path back from the goal
   (the bank, then the water columns toward the pig, not its own column) whose straight line from the pig, sampled every 0.25,
   lies only in water columns (the pig's own and that node's column excepted); at worst the path's first step.
2. Timer expiry alternates idle (1–5 s) and walk (1.5–5.5 s, new heading within ±π).
3. A walking, grounded pig stops (idle 0.5–1.5 s) and turns away by 0.5–1.5π when the cell (q, r) 0.8 ahead at feet level
   fy = floor(y + 0.01) is water the pig would swim in (`physics.isSwimWater`: two cells deep, or a surface more than WADE_DEPTH
   above the floor — v0.8; shallow films are walked through), or is solid unless `canHop` and fy + 1 there is open (a one-cell ledge),
   or is open with no solid at fy − 1 or fy − 2 (a drop), or when any point 0.25, 0.5 or 0.8 ahead (FIRE_LOOK) lies within
   FIRE_MARGIN 0.15 (`hexCircleContact`) of a CAMPFIRE cell at fy or fy − 1. Order (cheap where there is no fire): the cell under
   the point is read (not again when it is the previous point's); a neighbour is read only when the point is nearer than
   FIRE_MARGIN to their shared edge (the neighbour lies beyond it, so it is farther than that otherwise), and the contact is
   computed only for a neighbour that IS a campfire. The whole fire check is skipped while `hasCampfires()` returns false.
Turning is capped at PIG_TURN_RATE; it moves forward only when within 1.2 rad of its heading, at sneak speed when walking and walk
speed when fleeing. `jump = inWater || (moving && hitWall && canHop && the cell 0.8 ahead is solid at fy and open at fy + 1)`:
a pig in water always paddles up (it floats; pressing into a bank gives SWIM_EXIT_JUMP — unless `!canHop`: `input.noExitJump`, so
a pig carrying or riding another cannot launch it over a pool's rim, play-test PB-1), and on land it hops only a one-cell
ledge straight ahead. `walkPhase` advances by 4 × horizontal distance (mod 2π); when the pig moved less than LEG_SETTLE_SPEED
0.2 m/s · dt it eases toward the nearest multiple of π by `1 − exp(−LEG_SETTLE_RATE 10 · dt)` (the legs stand straight again).
`oinkIn` resets to 6–18 s.

> **§69.1 amendment (phase 3, hex-faceted):** the pig is drawn from `animalModels.js` over the animals' shared atlas —
> `pig-skin` (the trunk and tail), `pig-head` (it roots while the pig stands idle), `pig-legs`, their hurt twins, and
> `pig-tusks`, `pig-tag` (tame), `pig-snare` (snared); `pig-features` is gone, the colours are painted. Still 3 draw calls.
> The paragraph below is the original.

`createPigRenderer(scene, capacity = PIG_MAX)` → `{ sync(pigs), count(), dispose(), group }`: the first `capacity` pigs are drawn
with five shared InstancedMeshes in `group` — `pig-skin` (body, head, ears, tail merged; PINK), `pig-features` (snout, nostrils,
eyes, pupils merged with vertex colours), `pig-legs` (4 instances per pig, pivoting at the hip) and their twins `pig-skin-hurt` /
`pig-legs-hurt` (emissive 0xff2a2a × 0.6), which draw the pigs with `hurt > 0` — so any number of pigs costs 3 draw calls (5 while
one flashes). Each pig's matrix is translate(x, y, z) · rotateY(yaw) of a model built facing −Z; the body is a hexagonal prism
(6-sided cylinder lying along Z, flat side down); diagonal leg pairs swing by ±`sin(walkPhase)` · 0.6 rad. `count()` = pigs drawn
by the last sync; meshes with no instances are hidden; frustum culling is off (instances move every frame).

Saves: optional `pigs: PigJSON[]` (version stays 2). serializeSave writes it whenever `data.pigs` is given — EMPTY included —
after validatePigsJSON; deserializeSave keeps any validated array (warnings for dropped entries). An absent field means the world
has never had pigs: main then places PIG_NATURAL_COUNT pigs with `spawnNatural` around the spawn cell in finishLoading.

main: `updateHit` also ray-casts pigs up to the block hit's distance (or REACH); a pig in front sets `pigTarget` and clears
`hit`. `breakTargeted` hits `pigTarget` (squeal) instead of breaking. `stepPigs` runs after `stepBlackHoles`: update (with
`blackHoles.pullAt` and `hasCampfires: () => campfires.total > 0`, §32), at most one oink per frame within 16 units (volume 1 − d/16), and pigs a black hole swallows are removed.
`renderFrame` calls `pigRenderer.sync(pigs.list)`. `placeSelected` refuses a solid block that would intersect a pig. Commands (§26):
`summon pig [q y r]` (no cell: two units ahead along the yaw, `findFreeY` with the pig's size from the feet cell; refuses at PIG_MAX, unloaded targets, or 2–3 args) and `pigs [clear]`; both fail when the
context has no `pigs`. audio: `playOink(volume)`, `playSqueal(volume)`.

## 31. `src/bodies.js` (PURE — body-to-body physics, v0.6)

Bodies are PlayerStates (physics §12) with optional `radius`, `height`, `mass` (PLAYER_MASS = 1 when absent), and the ride link
`carrier` / `carrierAt` that resolveBodies keeps (typed in types.js; read by pigs.js `canHop`, §30).
```js
export function bodyMass(b)
export function pairAngle(i, j)                // fixed, well-spread direction (radians) of the pair at list indices i < j (integer hash)
export function bodyOverlap(a, b, angle = 0) → { horizontal: rA + rB − dist, vertical: min(tops) − max(feet), nx, nz, dist }
       // n = unit(d + max(0, BODY_NEAR_DIST − dist)·(cos angle, sin angle)), d = b − a in xz: the line a→b, blended toward the
       // pair's own direction below BODY_NEAR_DIST 0.25 (exactly it when coincident; +x by default; +x if the sum is 0)
export function resolveBodies(bodies, getBlock) → contacts   // pairs overlapping on the first pass
export function detachBody(body, others)       // body.carrier = null and every o.carrier === body → null (teleports)
// BODY_NEAR_DIST 0.25, BODY_MAX_PUSH 0.25, BODY_MAX_SHOVE 0.5, CARRY_STEP 0.25, CARRY_MAX_MOVE 8 are exported from bodies.js
```
`resolveBodies`, once per frame after every body has been stepped:
1. **Carry**: for each body with `carrier` set last frame that is still in `bodies`: d = the carrier's movement since `carrierAt`;
   if |d| ≤ CARRY_MAX_MOVE (more than any body moves in a MAX_FRAME_DT frame: the carrier teleported, its rider stays), `displaceBody`
   by d in ceil(|d| / CARRY_STEP) equal steps (so a rider slides along walls, never tunnels) and remember the carrier; then
   `carrier = null`.
2. **Separate**, BODY_PASSES (3) sweeps over pairs i < j (stop early when a sweep finds nothing), with
   `bodyOverlap(a, b, pairAngle(i, j))`. `upper` = the body with the higher feet.
   (v0.8) A pair whose bodies have the same non-null `group` (PlayerState.group) is skipped: lit barrels (§37) push the player and
   pigs but never each other.
   - No horizontal overlap → nothing. No vertical overlap → nothing, except a REST: gap < 0.01, horizontal overlap > 0.05 and
     `upper.vy ≤ lower.vy` → stand (below).
   - STAND when vertical < horizontal, horizontal > 0.05 and `upper.y ≥ lower.y + 0.5·height(lower)`: `displaceBody(upper, 0,
     vertical + COLLISION_EPS, 0)`; if the full lift happened → stand: `onGround = true`, `vy = max(vy, min(lower.vy, 0))` (never
     falling faster than the carrier, but a RISING carrier does not hand over its speed: the carry already lifts the rider, and both
     launched it off a jumping carrier), `carrier = lower`, `carrierAt = [lower.x, lower.y, lower.z]`. A lift cut short by a
     ceiling is undone and falls through to a push.
   - (v0.8) A rider's `vx, vz` are relative to its carrier (step 1 carries it, step 3 hands the carrier's back). So a NEW ride —
     `lower` is not the carrier the body had at the start of this call — does the mirror of step 3: `vx −= lower.vx, vz −=
     lower.vz` (and a ride begun earlier in the same call and now replaced gives its carrier's back first). Landing on a moving
     body, or being caught by one in mid-air, keeps the rider's motion over the ground instead of adding the carrier's on top; a
     link that breaks and re-forms frame after frame no longer speeds the rider up. Both stand paths (rest and lift) do this.
   - PUSH: total = min(horizontal + COLLISION_EPS, BODY_MAX_PUSH); B moves `total · mA/(mA+mB)` along n, A moves the rest along −n,
     and if A could not (walls) B tries to take what is left — all through `displaceBody`, so nobody is pushed into terrain, and no
     body is pushed more than BODY_MAX_SHOVE in total per call (each push is cut to the body's remaining budget). So a pile of
     bodies on one point eases apart in every direction over a few frames instead of popping out along one line. Then if the normal
     relative velocity `(vB − vA)·n < 0`, a perfectly inelastic impulse `j = −vrel / (1/mA + 1/mB)` (vA −= j/mA·n, vB += j/mB·n).
3. **Release**: a body carried in step 1 whose `carrier` is no longer that carrier (it jumped or walked off) adds the carrier's
   `vx, vz` to its own, so it keeps moving with it.
main: after `stepPigs`, `resolveBodies([player, …pigs in loaded chunks], world.getBlock)`. So the player shoves pigs (and pigs nudge
the player), pigs crowd without overlapping, and either can stand on and ride the other. `game.teleport` calls
`detachBody(player, pigs.list)` (tp, tpw and the black-hole respawn: a pig on the player's head stays behind and falls).
Constants: PLAYER_MASS, BODY_PASSES, PIG_*.

## 32. `src/campfires.js` (PURE) and `src/campfireRenderer.js` (three) — Campfires, v0.7

`CAMPFIRE` ("Campfire", soundGroup wood) is placeable, breakable and targetable, `solid: false, opaque: false`, layer CUTOUT,
`meshed: false`. Tiles 73 `campfire_side` / 74 `campfire_top` (icon only; alpha-0 backgrounds — logs with a flame, and three crossed
logs on an ember bed; recipes in tiles.js are normative). Worldgen never emits it.
```js
export function campfireKey(q, y, r)
export function flicker(t, seed)            // 1 + 0.12·sin(7.3t+s) + 0.08·sin(13.1t+1.7s) + 0.05·sin(23.7t+2.9s) ∈ [0.75, 1.25]
export function scorchPlayer(player, getBlock, awayDir) → boolean   // the burn rule below; reads the BLOCK (tracked or not)
export function wouldDouseCampfire(getBlock, id, q, y, r) → boolean // the water rule below
export class Campfires {
  fires: Map<key, { key, q, y, r, x, z (cell floor centre), seed ∈ [0, 2π) hashed from the cell, slot, mark (internal) }>
                                            // TRACKED, ≤ CAMPFIRE_MAX_TRACKED
  known: Map<key, same>                     // every CAMPFIRE cell, tracked or not (only add/remove change it)
  refused                                   // read-only view { size, has(key), get(key), values() } of known − fires (empty below the cap)
  size (tracked); total (known.size); clear(); has(q, y, r) (tracked)
  add(q, y, r) → tracked?                   // duplicates ignored; past CAMPFIRE_MAX_TRACKED (1024) the fire is refused (known, untracked)
  remove(q, y, r) → known?                  // forgets the cell, tracked or not
  onBlockChange(q, y, r, prev, next)        // CAMPFIRE appears → add; disappears → remove
  loadFromEdits(world.edits)                // clear, then forEachEditedCell(edits, CAMPFIRE, add)
  onChunkLoaded(cq, cr, world.edits, getBlock) // World.onChunkGenerated (main, §101.4 as the pennants): remove a known
                                            // fire in the chunk whose cell is no CAMPFIRE now, then
                                            // forEachEditedCellIn(edits, cq, cr, CAMPFIRE, add) — a server's cells for a
                                            // chunk not generated here fire no onBlockChange (World.applyServerCell, §96)
  retrack(x, y, z) → finished?              // advances or finishes a re-pick; see "Tracking cap"
  nearest(x, y, z, maxDist, limit = ∞)      // [{ fire, dist }] over TRACKED fires, by distance to (x, y + 0.3, z) of the fire, nearest first (ties by key)
}
export function createCampfireRenderer(scene, { makeCanvas, capacity = CAMPFIRE_MAX_MODELS })
  → { sync(near, t, dt), count(), idle(), prewarm(webglRenderer, camera) → Promise, dispose() }
```
Tracking cap: `nearest` scans every tracked fire each frame, so at most CAMPFIRE_MAX_TRACKED are tracked. While `refused` is not empty,
`retrack(x, y, z)` (a no-op otherwise) re-picks the tracked set as the CAMPFIRE_MAX_TRACKED fires nearest (x, y, z) (same distance as
`nearest`, compared squared, ties by key; the rest are refused). A re-pick starts when a fire was refused or a tracked one removed
since the last one started (or the last one ended short, below), or (x, y, z) is CAMPFIRE_RETRACK_DISTANCE (8) or more from where the
last one measured. It never sorts all fires: it keeps the nearest in a bounded max-heap on (squared distance, key). It first offers
the tracked fires (stamped `mark = −pass`; with a full tracked set the heap starts full, its root no farther than the farthest tracked
fire), then walks every known fire's position from dense typed arrays (slot order; a removal swaps the last fire into its slot),
skipping at one compare any fire farther than the heap's root and the fires offered up front, at most CAMPFIRE_RETRACK_BATCH (16384)
per call, measuring from where it started. Fires added meanwhile are visited too; a fire moved by a removal from the part not yet
walked into the walked part is offered at once; a removed fire is never kept. When the walk has seen every fire, the tracked set
becomes exactly the kept fires (only fires that change side go in or out of `fires`; `known` is untouched; kept fires get
`mark = ++marks`) and `retrack` returns true; calls that only advance a walk return false. The kept fires are always the nearest that
exist; if removals during the walk left fewer than min(cap, total), another re-pick follows. So per-frame cost stays bounded (about
a millisecond at 100 000 fires) while the result equals a full sort's. The fires around the player always have their model, light
and crackle, and fires refused at the cap come back as others go. Nothing that burns depends on tracking (`scorchPlayer`, pigs).

Renderer: each fire in `near` (at most `capacity`; extra entries are ignored) sits at its cell floor — six 6-sided stones on the cell
corners (0.72·HEX_SIZE), three 6-sided logs crossing at 60° (the middle one charred), seven embers, five 6-sided flame cones
(MeshBasicMaterial; scale/rotation driven by `flicker` and per-flame sines; inner tongues drawn over outer, renderOrder 2–6), and
SMOKE_PER_FIRE (6) camera-facing puffs cycling over 3.2 s (rise 0.85 m/s, size 0.25 → 1.0, opacity peaking at 0.32; renderOrder 10).
Fires not in `near` lose their model at once.
1. Draw calls: every part is ONE InstancedMesh shared by all fires under a Group named `campfires` — stones, logs (log/char by instance
   colour), embers, one per flame tongue, smoke (a quad billboarded in the vertex shader like a Sprite, with a per-instance `aOpacity`
   attribute) — so any number of fires costs the same 9 draw calls (0 while none is modelled: parts are hidden). Flame materials are
   transparent DoubleSide with `forceSinglePass` (one colour at one opacity blends the same in either order). Fires keep a dense slot
   each (instances [0, count)); a fire that leaves is swap-removed.
2. Shader programs: geometries and materials are created once and only disposed by `dispose()` (never when fires come and go).
   `prewarm(webglRenderer, camera)` (main calls it while the game loads, once every renderer that adds a light — this one and the falling
   renderer's explosion flash — exists, since the PointLight count is part of every program's key) compiles every campfire
   material against the real scene's lights and fog (`compileAsync(root, camera, scene)` when present, else `compile`), and makes each
   part draw one hidden instance (micro-scaled, 10 000 below the world) in the next rendered frame, then nothing until `sync` gives it
   fires — ANGLE/D3D11 only finishes a program's executables on its first draw. Never throws.
3. Lights: a fixed pool of CAMPFIRE_LIGHTS (4) PointLights (0xff9a40, distance CAMPFIRE_LIGHT_RANGE 14, decay 1.6), created once, at
   +0.6 above their fire with intensity `CAMPFIRE_LIGHT_INTENSITY · flicker · smoothstep(level)`. The wanted fires are the four
   nearest in `near` by `dist`, a fire that already holds a light counting CAMPFIRE_LIGHT_HYSTERESIS (0.5) nearer. A light on a wanted
   fire keeps it and rises; a light whose fire is no longer wanted (or gone) fades out where it is; a wanted fire without a light takes
   one that was free at the start of the frame, rising from 0; `level` moves by dt / CAMPFIRE_LIGHT_FADE_S (0.25 s) per frame. A light
   only changes fire at level 0, so a hand-over is a fade-out then a fade-in, never a pop.
`count()` = fires with a model; `idle()` = no model and no light holding a fire.

main: ONE `Campfires` for the session; `startLoading` calls `loadFromEdits` next to black holes and `onBlockChanged` forwards to
it. `renderFrame` advances `fxTime` by dt, calls `campfires.retrack(player eye)` and, while any fire is tracked or the renderer is not
`idle()`, syncs the renderer with `nearest(player eye, CAMPFIRE_MODEL_RANGE 64)` filtered to loaded columns and cut to
CAMPFIRE_MAX_MODELS (48). `stepCampfires` (after `stepPigs`), burn rule (`scorchPlayer`, for EVERY campfire cell, tracked or not): a
non-flying player whose feet cell (`floor(y + 0.05)`) is a campfire is bounced out — horizontal 5 m/s away from the cell centre
(backwards along the yaw at dead centre), `vy ≥ 5` — with the chat line "Ouch! That campfire is hot." at most every 2 s and a crackle;
then, if any fire is tracked, the nearest within CAMPFIRE_CRACKLE_RANGE (10) crackles with probability CAMPFIRE_CRACKLES_PER_S·dt at
volume 1 − d/10 (`audio.playCrackle`). `placeSelected` refuses a campfire that would intersect the player.
Water rule (`wouldDouseCampfire`, hand placement only): `placeSelected` refuses a campfire whose target cell is a liquid or has a
liquid directly above it, and a liquid whose target cell is directly above a campfire — water would put the fire out — with the chat
line "Water would put the campfire out." at most every 2 s. Console / rune commands write blocks as told (as they may also bury the
player), and block physics then treats what they wrote like any other block: water puts out a campfire it reaches, whoever placed
it (§35.2 — one written into or under water, beside water that spreads into its cell, or with water written on top of it, is replaced
by water with a hiss + steam), and a campfire over water or another fall-through cell breaks (§34.1). Such a campfire stays lit only
while the water switch is off (on a floor) or physics is paused (`physics off`).
Pigs: a walking pig treats a heading as unsafe when a point 0.25, 0.5 or 0.8 ahead comes within FIRE_MARGIN 0.15 of a campfire
cell at its feet level or one below (§30 AI step 3; main skips that look-ahead while `campfires.total` is 0 — every CAMPFIRE cell,
tracked or refused, is in `campfires`, so it costs nothing in a world without fire); a pig whose feet cell is a campfire (and is not already hurt) is
`hit` from the cell centre and listed in `pigs.scorched` for that update (main plays a squeal within 16 units).
**v0.9 Survival (§46):** every campfire has seven fire spots (six skewers, the embers), drawn by `campfireRenderer.sync(…, spotsView)`
(§48); fires **placed in Survival** need fuel and burn out into the meshed FIRE_PIT block (which campfires.js never tracks: no heat,
light, smoke or safe zone), relit with a fire drill. Fires placed in Creative or saved before v0.9 have no fuel entry and burn forever
as above. A scorch in Survival also deals FIRE_BURN_DAMAGE (§45).

## 33. `src/blockphysics.js` (PURE) — the block-physics scheduler, v0.8

One `BlockPhysics` per World. It owns the feature modules and every queue; features plug in through the registry and never
edit this file. Rationale and measurements: `docs/DESIGN-physics.md` §2; the plug-in reference is its §10.
```js
export const RINGS = ['fall', 'water', 'misc'], RING_DELAY = [1, WATER_TICKS, 1]       // ticks from schedule() to update
export const FEATURES = ['falling', 'water', 'collapse', 'explosions']
export const WRITE_EXTERNAL = 0, WRITE_PHYSICS = 1, WRITE_QUIET = 2                      // the `mode` triggers receive
export const CAUSE_WORLD = { kind: 'world' }, CAUSE_PHYSICS = { kind: 'physics' }, CAUSE_AREA = { kind: 'area' }
export class SeedQueue        // support seeds: priority lane + normal lane, cell-level dedupe; size, push(seed), shift(), peek(), clear(),
                              //   list() → the pending seeds in shift() order, none removed
export class SaveOverlay      // copy-on-write save view (world, { keepFlow }): peek(q,y,r), set(q,y,r,id), toJSON() → EditsJSON (§33.9)
export class BlockPhysics {
  constructor(world, hooks = {}, { now }?)   // hooks: PhysicsHooks (§33.7), missing ones are no-ops; now: ms clock (default world._now)
  world; hooks; ctx (RuleContext, §33.3); fallers; fluids; support; trees; explosions   // the feature modules (§34–§37)
  switches { falling, water, collapse, explosions }; switchVersion; paused; tickCount; time; stats; seeds (SeedQueue); lastEvent
  coalesceMesh = false      // set by support around a crumble's instant part: writes reach setBlock as lazy 'coalesce' (§33.3)
  registerRule(name, { ring | rings, feature?, ids?, update(ctx, q, y, r, id) }); unregisterRule(name); ruleNames(ring)
  addTrigger(name, feature, fn(q, y, r, prev, next, mode)); removeTrigger(name)
  addReseeder(name, feature, ids, fn(ctx, q, y, r, id)); removeReseeder(name)
  schedule(ring, q, y, r, delay?) → boolean; queued(ring?) → n; isQueued(ring, q, y, r); get parkedCount
  isEnabled(feature); setSwitch(name, on) → changed; setPaused(on); exportSwitches(); importSwitches(raw)
  onBlockChange(q, y, r, prev, next); onChunkGenerated(cq, cr)          // main forwards World's hooks
  seedSupport(cells, { priority?, cause?, removed? }) → queued; seedRemoval(q, y, r, prev, opts?); collectAreaSeed(q, y, r, prev);
  flushAreaSeeds(); get areaSeedCount; seedRemovals(cells: [q, y, r, prev][], opts?) → queued   // ONE seed for a gravity column
  pendingSupportSeeds() → SupportSeed[]   // seeds.list() plus the unflushed area removals as their seed; nothing is taken
  asPlayer(fn); withCause(cause, fn); get cause
  beginEvent(kind, cause?) → PhysicsEvent; endEvent(); get openEventId; enterEvent(id) → token; exitEvent(token); withEvent(id|ev, fn);
  get canUndo; undo() → { ok, message, restored }
  step(dt); tick(); renderItems() → { items: RenderItem[], count }; bodies(out = []) → out; exportEdits() → EditsJSON;
  status(); statusText(); clear()
}
```
### 33.1 Tick and rings
1. `step(dt)`: `time += dt` (always); nothing else while `paused`; `acc += dt`; if `acc ≥ PHYSICS_TICK_S`: `acc = min(acc −
   PHYSICS_TICK_S, PHYSICS_TICK_S)` and run ONE `tick()`; then `fallers.step(dt)`, `trees.step(dt)`, `explosions.step(dt)`.
2. A ring is a FIFO of `packCell` keys with their due tick, deduplicated per ring (`schedule` of a queued cell returns false and keeps
   the earlier slot). Every entry of a ring has the same delay, so a ring is sorted by due tick: `tick()` pops from the head while
   `due ≤ tickCount`. `schedule` refuses y outside 0..WORLD_HEIGHT−1; `delay` (integer ≥ 1) overrides the ring's delay.
3. `tick()`: `tickCount++`; flush the area seeds when `!hooks.areaJobsActive()` (§33.6); drain `fall`, then `misc`; when collapse is
   on and (`seeds.size > 0 || support.busy`) → `support.step(ctx, seeds, MAX_SUPPORT_VISITS_PER_TICK)` — or with `maxVisits =
   SUPPORT_STARVED_VISITS` when the rings already spent the whole budget (one huge update) — then drain `water`; then, while budget
   is left, drain `fall` and `misc` again. FAIR SHARES (v0.8 review, CORE-2 / §38.4): while a later consumer has work due (a due misc
   entry, a pending collapse, a due water entry), `fall` stops at FALL_SHARE = ½ of the budget, `misc` at MISC_SHARE = ⅝ (cumulative,
   counts and time), and the support step's `ctx.deadline` is `start + SUPPORT_SHARE·budget` (⅞) while water is due; the water ring
   gets the rest, and the second pass hands what is left back to fall and misc. A ring with due updates runs at least
   MIN_RING_UPDATES = 8 of them (or one update that wrote ≥ 32 cells) per tick even when an earlier one overran: a saturated ring
   slows the others down, it never stops them (a 631-source rain used to hold water and misc for ~450 ticks).
4. Budget: one per tick across all rings: stop when `MAX_CELL_UPDATES_PER_TICK` updates ran, or — checked before every 32nd update
   AND after any update that wrote ≥ 32 cells since the last check (a gravity column, §34.1) — when `now() − start ≥
   PHYSICS_TICK_BUDGET_MS`. Leftovers stay at the head (FIFO: nothing starves; there is NO per-chunk cap). `ctx.deadline = start +
   PHYSICS_TICK_BUDGET_MS` for the support search, whose every part stops on it (§36.1.4).
5. Running a popped cell: `id = world.peekBlock`; UNLOADED → park it on its own chunk (§33.4). Otherwise every rule of that ring, in
   registration order, whose feature switch is on and whose `ids` include `id` runs `update(ctx, q, y, r, id)`; after a rule that
   wrote, later rules see the re-read id. A rule that throws is skipped (one `console.warn` per rule); the tick goes on.
### 33.2 Rules
`registerRule(name, spec)` replaces a rule of the same name. `ring` (or `rings`) names one or more rings; `feature` gates it (null =
always); `ids` limits it (omitted = every id, including AIR). The gravity rule (§34) is `fall`/'falling'/[SAND, RED_SAND, GRAVEL,
CAMPFIRE]. Water (§35) registers ONE rule on `['water', 'fall']`; ignition (§37) on `misc` with [BLAST_BARREL].
### 33.3 RuleContext (`physics.ctx`, one object)
`physics, world, hooks, tick, time, deadline, now()`, `peek(q, y, r)` (World.peekBlock; remembers the last UNLOADED cell),
`write(q, y, r, id)` / `writeQuiet(q, y, r, id)` → `'ok' | 'failed' | 'capped'`, `schedule(ring, q, y, r, delay?)`, `park(q?, r?)`,
`random()` (mulberry32 seeded from the world seed), `say(text)`, `sound(name, x, y, z, volume = 1)`, `particles(kind, x, y, z,
count = 8, opts)`, and the getters `fallers, fluids, support, trees, explosions`.
**Writes** (`_write`): y outside 0..127 or an UNLOADED cell → `'failed'`; current id === id → `'ok'` (nothing written);
`world.editCount ≥ MAX_TOTAL_EDITS && !world.hasEdit(cell)` (it would add a NEW entry) → `'capped'`, with ONE chat line through
`hooks.say` (re-armed once editCount < 95 % of the cap); else `world.setBlock(q, y, r, id, true)` (lazy) with the write mode set for
the triggers (`write` → WRITE_PHYSICS, `writeQuiet` → WRITE_QUIET) and, when an event is open (§33.8), recorded into it. While
`coalesceMesh` is set the write is `world.setBlock(q, y, r, id, 'coalesce')` instead (World §9.2: its chunks re-mesh in coalesced
steps; §36.3.1).
### 33.4 Parking and re-seeding
1. `ctx.park()` parks the CURRENT update on the chunk of the last UNLOADED cell `ctx.peek` returned (or of column (q, r) when given):
   it leaves the ring and waits in `parked[chunkKey]` (a Set of `ringIndex·2^50 + key`), at most MAX_PARKED_UPDATES in total
   (beyond: dropped and counted in `parkedDropped` — re-seeding covers them).
2. `onChunkGenerated(cq, cr)` re-queues every update parked on that chunk (due next tick), calls `support.onChunkGenerated(cq, cr)`
   while collapse is on (the collapse cells parked on it, §36.3.5), then hands every EDITED cell of the chunk whose id a reseeder
   lists to `fn(ctx, q, y, r, id)` (reseeders of switched-off features are skipped).
3. Built-in reseeders: 'gravity' (falling): SAND/RED_SAND/GRAVEL/CAMPFIRE over a fall-through cell → `fall`, and every edited
   fall-through cell (AIR, CAMPFIRE, any water) whose origin is NOT fall-through (`!isFallThrough(world.originAt(…))`: it was dug out —
   exactly when the live 'gravity' trigger fired, §33.5.2) with a gravity block or a campfire above it → that cell into `fall` (the rings
   are not saved: natural sand dug out from under just before a save — always so under `physics off` — falls after the reload). A cell
   generated fall-through (cave air, the sea) that only changed to another fall-through id — a source or campfire put under natural sand
   — queues nothing: live play never moved that sand, so a reload or stream-in does not either (*re-queuing above ANY edited fall-through
   cell dropped worldgen's natural sand on cave air onto the player's water or campfire on reload and stream-in only*). The save cannot
   tell more: a cell back at its generated id carries no edit, so a fall still queued over a cave cell filled and dug out again right
   before a save is lost; 'water' (water):
   WATER → its open neighbours (AIR, CAMPFIRE, FLOW, FALL) per §33.5.2, FLOW/FALL → `scheduleWaterAround` (fluids.js replaces it
   by name with a superset, §35.3). There is **no 'ignite' reseeder** (v0.10, pitfall 37: loading never lights anything; it
   re-queued every barrel beside a campfire on load, so a barrel laid there while explosions were off went off on the next reload
   or stream-in although switching explosions on had not lit it): a barrel and a campfire light only through the 'ignite'
   trigger, on a block change.
### 33.5 Triggers (`onBlockChange`, every change from any source)
1. Registered triggers run in order, each only while its feature is on, with `(q, y, r, prev, next, mode)`.
2. Built-ins: **'gravity'** (falling): `!isFallThrough(prev) && isFallThrough(next)` and the cell above is a gravity block or a
   campfire → `fall` (above); `next` is a gravity block or a campfire and the cell below is fall-through → `fall` (this cell).
   **'water'** (water): `isWater(prev) || isWater(next)`, or fall-through-ness or solidity changed and a neighbour is water (read with
   `peekNeighbours`, §36: straight from the written cell's chunk, which onBlockChange looks up ONCE per write for the built-in
   triggers and the area collector) →
   `scheduleWaterAround(q, y, r)`: the cell and its 8 neighbours, each only if it is water, AIR or CAMPFIRE, into `fall` when it is
   FALL or a non-source cell with water above, else into `water`. **'ignite'** (explosions): `next === CAMPFIRE` → every BLAST_BARREL
   neighbour into `misc`; `next === BLAST_BARREL` with a CAMPFIRE neighbour → itself into `misc`.
3. Then the support seed (§33.6). Neighbours are the 6 HEX_DIRS sides, then above, then below.
### 33.6 Support seeds (the search itself is support.js, §36)
1. A change with `isLoadBearing(prev) && !isLoadBearing(next)` while collapse is on: mode QUIET → nothing (physics' own crumble /
   topple / blast removals queue ONE boundary search themselves); mode EXTERNAL with no cause set and `hooks.areaJobsActive()` →
   `collectAreaSeed`; otherwise `seedRemoval(q, y, r, prev, { cause, priority: cause.kind === 'player' })` with cause =
   the asPlayer / withCause cause, else CAUSE_WORLD (external) / CAUSE_PHYSICS.
2. `seedRemoval` seeds the load-bearing neighbours (none → nothing) with `removed: [[q, y, r, prev, wasAnchor]]`, where wasAnchor =
   `y === 0 || prev === BEDROCK || (isSolid(prev) && y ≤ terrainHeightAt(q, r) && originAt(q, y, r) === prev)` — the removed cell
   was untouched terrain.
3. `seedSupport(cells, opts)` queues a SupportSeed `{ cells (copy), removed (default []), cause (default: current cause or
   CAUSE_PHYSICS), priority, event: openEventId, tick }`; dropped while collapse is off. The SeedQueue omits cells already pending in
   an earlier seed, drops a seed left with no cells and no removals, holds ≤ MAX_PENDING_SUPPORT_SEEDS (`dropped` counts the rest);
   `shift()` returns the oldest priority seed, else the oldest normal one, and its cells stop being pending.
4. Area batching: `collectAreaSeed` appends only the removal `[q, y, r, prev, wasAnchor]` — no neighbour reads (the search looks at
   the 8 neighbours of every removal itself, §36.1.1, and by then most are cells the same job removed); `flushAreaSeeds()` (automatic
   at the start of the first tick with no active area job, O(1)) queues them as ONE seed with cause CAUSE_AREA, `cells: []` and every
   removal in `removed`. A `fill … air` of MAX_FILL_CELLS used to cost ~8× its pre-v0.8 per-cell time and a 0.2–0.4 s freeze after it.
5. Switching collapse off clears every pending seed and the area batch.
6. `seedRemovals(cells, opts)` (collapse on, cells non-empty): ONE seed `{ cells: [], removed: cells with their wasAnchor }` — the
   gravity rule's column (§34.1).
### 33.7 Hooks (PhysicsHooks)
`say(text)`, `areaJobsActive()`, `bodies()` (player + pigs in loaded chunks; never buried by a landing: lifted on top of it, and the lift
reported through `lifted(body, cells)` — v0.9, main turns the player's into `crush` damage after the step, §45), `player()`, `sound(name, x, y,
z, volume)` with names 'thud' | 'splash' | 'boom' | 'hiss' | 'creak' | 'fizzle' | 'crackle' | 'break:<soundGroup>', `particles(kind,
x, y, z, count, opts)` (§34.5), `knock(body, vx, vy, vz, fromX, fromZ)` (default: add the velocity, onGround = false).
### 33.8 Switches, pause, causes, events and undo

> **v0.10 amendment (§55):** undo's restore-last list also takes every `hooks.isIgnitable(prev)` cell (fuses, charges), and skips any beside a CAMPFIRE or where `hooks.ignitesAt(q, y, r)` holds.
1. `setSwitch` changes a FEATURES switch (`switchVersion++`) and calls the owning module's `onSwitch(on)` (falling → fallers, water
   → fluids, collapse → support and trees, explosions → explosions). A switched-off feature drops its triggers, reseeders and rules
   (queued updates are skipped when popped) — switching it on again never acts on what happened meanwhile, with ONE exception:
   switching **falling** back on runs the 'falling' reseeders over every loaded chunk's edits (`_reseedChunk(cq, cr, 'falling')`,
   the pass a chunk gets when it generates), so sand left hanging while it was off falls at once — live play then matches what a
   stream-in or reload would do (play-test G4). `importSwitches(raw)`:
   each switch = `raw[name]` when boolean, else true; it does not bump switchVersion. New worlds: all on; saves without `physics`:
   collapse off (main, §23).
2. `paused` (console `physics off`): no ticks, entities frozen; triggers still queue; not saved.
3. `beginEvent(kind, cause)` makes a new PhysicsEvent `{ id, kind, cause, time, cells: Map<packCell, prev·256 + wrote>, truncated }`
   the ONLY undoable one (`lastEvent`) and records every write into it until `endEvent()` (nestable). A cell keeps the id from before
   the event's first write and the id of its last write; beyond UNDO_MAX_CELLS cells `truncated = true`. `openEventId` is stamped on
   fallers / tumblers / seeds created meanwhile; `enterEvent(id)` / `withEvent(id, fn)` record later writes (landings) into event `id`
   only while it is still `lastEvent`.
4. `undo()`: no event → `{ ok: false, 'nothing to undo (only the last explosion, collapse or falling tree can be undone)' }`; older
   than UNDO_WINDOW_S of `time` → refused (`… too late to undo`) and forgotten. Else `lastEvent = null`; `cancelEvent(id)` on fallers
   and trees (entities in flight removed) and support (a crumble still coming down into the event stops, §36.3.2); then every recorded cell whose current id is still the id the event wrote — or is
   water-family where the event wrote AIR (§38.3) — is written back (quiet, lazy, ignoring the edit cap), the cells whose old id is
   BLAST_BARREL LAST; then `explosions.cancelEvent(id, writeBarrel)` (§37.4.3: the event's burning barrels stop, its lit barrels are
   given back in the cells they were lit in, through the same quiet uncapped write). So no barrel takes a cell the restore needs (a
   campfire it fell into, sand that dropped into its lit cell).
   **Undo never leaves an unlit BLAST_BARREL next to a CAMPFIRE** (8-neighbourhood, as the world stands after the other restores): it
   would only catch again — through the 'ignite' trigger at once (a reload would not light it: no reseeder) — and blow the restored
   scene up a second time. Such a barrel cell is not restored, such a used-up barrel is not given back (both counted as "not given
   back"), and a barrel of the event still burning there keeps burning as the campfire's (§37.4.3).
   Message: `undid the <kind>: restored N block(s)[, removed M still in flight][ (K changed since, left alone)][ (U in unloaded
   chunks)][ (F barrel(s) next to a campfire not given back)][ (L barrel(s) found no room)]` — N counts the event's cells (not the
   barrels given back), M includes the event's lit barrels put out.
   **v0.9: Undo is disabled in Survival** (SV): it restores every cell the event wrote, which would duplicate whatever the player mined
   from a toppled tree or a collapse. The pause menu shows `#btn-undo-physics` disabled as "Undo (not in Survival)" and main's
   `onUndoPhysics` refuses (§42, §49). The console `undo` fails `not in Survival` too (§26.4; it would duplicate mined debris just
   the same). A world switched back to Creative may undo again.
### 33.9 Saving (`exportEdits`, never touches the live world)
`overlay = new SaveOverlay(world, { keepFlow: !switches.water })`; `fallers.settleInto(overlay)`, `support.settleInto(overlay)` (what a collapse has not brought
down yet is saved fallen, §36.6.4), `trees.settleInto(overlay)`, `explosions.settleInto(overlay)`;
return `overlay.toJSON()`: world.edits overridden by the overlay's cells, where an edit of FLOW_1..6 / FALL is DROPPED when its origin
is AIR or WATER (the cell reloads as generated: a refilled hole in a lake is lake again) and saved as AIR otherwise (sources and
the AIR next to natural water re-flow through the 'water' reseeder on load, §35.3) — UNLESS `keepFlow` (water switched off):
then FLOW/FALL edits are saved as they stand, since nothing re-flows them on load while water is off; the reload shows the same
frozen flow as the live world (play-test G3). `overlay.peek` = overlay cell, else
`world.peekBlock`; `overlay.set` refuses y outside 0..127.
*§83: "its origin is … WATER" now means a source of the SEA (`fluids.editIsNaturalSea`); flowing water over the generated
cell of a pond or a stream is saved as AIR, or a reload would bring back water that had run out.*
### 33.10 Rendering and status
`renderItems()` fills a pooled list `{ items, count }` (`RenderItem = { id, x, y, z, rx, ry, rz, scale }`, centre + Euler 'YXZ' +
uniform scale) from `fallers.renderItems(push)`, `trees.renderItems(push)`, `explosions.renderItems(push)` with
`push(id, x, y, z, rx = 0, ry = 0, rz = 0, scale = 1)`. `bodies(out)` appends `explosions.bodies(out)`. `status()` → `{ paused,
switches, queued: { fall, water, misc }, parked, seeds, fallers, tumblers, trees, litBarrels, edits, tick, lastTickMs,
lastTickUpdates, canUndo }`; `statusText()` is its one-line form (console `physics status`).

## 34. `src/fallingblocks.js` (PURE), `src/fallingRenderer.js` and `src/particles.js` (three) — falling blocks, v0.8

```js
export const GRAVITY_RULE_IDS        // [SAND, RED_SAND, GRAVEL, ...POP_OFF_IDS] (v0.9; POP_OFF_IDS begins with CAMPFIRE)
export class FallingBlocks {         // physics.fallers
  constructor(physics)               // registers the 'gravity' rule (fall ring, feature falling)
  count; get tumblerCount; tumblers: Tumbler[]
  spawn(id, q, y, r, { vy = 0, event = openEventId }?) → animates?   // a column faller with its bottom at y; the cell is NOT touched
  crumble(cells: [q,y,r][], { event, settle }?) → n                   // writeQuiet AIR (lowest first), then drop them (§34.2)
  settleNow(id, q, y, r, { event }?) → placed                         // instant column drop with the landing rules
  spawnTumbler(id, x, y, z, vx = 0, vy = 0, vz = 0, { spin?: [wx,wy,wz], persistent?, event?, data? }?) → Tumbler|null
  removeTumbler(t) → boolean; cancelEvent(id) → n; reset(); faller(i) → { id, q, y, r, vy, event }|null
  step(dt); renderItems(push); settleInto(overlay)
}
/** Tumbler = { id, body (createBody FALLER_RADIUS × FALLER_HEIGHT), rx, ry, rz, wx, wy, wz, scale, persistent, event, data } */
```
### 34.1 Gravity rule (`fall` ring)
For a cell holding a gravity block or a campfire: below = `ctx.peek(q, y−1, r)`; UNLOADED → park; not fall-through, or a cell a lit
barrel entity rests in (`explosions.occupiesCell`, §37.4.5) → nothing. A
CAMPFIRE breaks: `ctx.write(AIR)`, 10 'smoke' particles at y + 0.3, sound 'break:wood'. A gravity block drops its whole column:
from y upward while the cells are gravity blocks (at most MAX_COLUMN_FALL), each is written AIR with `ctx.writeQuiet` (stop at the
first refused write) and becomes a faller at its own cell — so the column falls together, at one speed — and the column queues ONE
support seed with all its removals (`physics.seedRemovals`; cause = the current cause, priority for a player cause) instead of one
per cell (a cut 217-column sand tower used to queue thousands). When fewer than n slots are free, the LOWEST (n − free) settle
instantly (`settleNow`) and the rest animate. The scheduler reads its clock after such an update (≥ 32 writes, §33.1.4), so a tick
overruns its budget by at most about one column. Falling into a campfire or any water passes through it (v0.8 water,
§35.6: sand sinks through sources to the bottom; the landing cell's water is crushed).
**v0.9 pop-off blocks (§47):** every `isPopOff` id (CAMPFIRE, FIRE_PIT, the plants and the litter) behaves as the campfire does here:
the gravity rule, the blockphysics falling trigger and the gravity reseeder test `isPopOff(id)`, the cell is written AIR, and
`popOffEffect(id)` gives its puff and sound (a campfire keeps its smoke and 'break:wood'). Popped blocks drop nothing. The `ignite`
trigger stays CAMPFIRE only. A Survival placement of a pop-off block over a non-solid cell is refused (`needs solid ground`, §44).
### 34.2 Column fallers
1. Kept in typed arrays (id, q, r, y, vy, event) sorted by y (insertion sort per frame — or one index sort when more than 32 were
   spawned since the last sort: columns spawned bottom-up one after another made the insertion sort quadratic) and processed LOWEST
   FIRST, so a stack landing in one frame piles up exactly. Frozen while `!world.hasChunkAtCell(q, r)`.
2. Per frame: `vy = max(vy + GRAVITY·dt, TERMINAL_VELOCITY)`, `y1 = y0 + vy·dt`. If the cell containing the bottom
   (`c0 = floor(y0)`, when y0 is not an integer) is not fall-through, land at `c0 + 1`. Otherwise sweep `b = c0 − 1 … floor(y1)`
   (b ≥ 0) and land at `b + 1` on the first cell that is not fall-through. No landing and `y1 < 0` → removed. Else `y = y1`.
   Throughout §34 (this sweep, landing, `settleNow`, `settleInto`), a cell a lit barrel entity rests in
   (`explosions.occupiesCell`) counts as NOT fall-through: blocks pile on top of a burning barrel instead of landing in its cell,
   which used to pop the barrel up through the pile one cell per landing (play-test B3).
3. **Landing** in cell C (`_placeLanded`): if C is not fall-through, move up (≤ 4 cells) to the first fall-through cell, else break.
   For a solid id, every body in `hooks.bodies()` that `playerIntersectsBlock` C is lifted to `liftFreeY(world + C, body, 3)`: the
   first feet height floor(y)+1, +2, +3 (its own radius and height) that is free, reached STRAIGHT UP — at each height that is not
   free, the body's newly entered top layer (`ceil(h + height) − 1`) must be non-solid in every footprint column, else there is no
   lift (so a body under a 1- or 2-thick roof is never carried through it; a block that landed in the body's own cells is not in
   the way and the body pops on top of it, play-test SAND-1); if any body has no lift the block BREAKS (dust, nothing placed). Then `ctx.write(C, id)` inside
   `enterEvent(faller.event)`; `'capped'` / `'failed'` → break. Lifted bodies: `y = freeY`, `vy = max(vy, 0)`, then
   `hooks.lifted(body, max(1, ceil(freeY − y)))` for each (v0.9: the body is free before `unstickPlayer` runs, so this is the only word
   main gets of the lift). Placed: dust (the first
   LANDING_DUST_PER_FRAME landings of a frame) and one 'thud' per frame at the landing nearest `hooks.player()`.
4. `crumble(cells, { settle })`: AIR / UNLOADED cells skipped; sorted by (y, q, r); removed with `ctx.writeQuiet(AIR)` inside
   `enterEvent(event)`; the lowest `max(0, n − (MAX_FALLING − count), settle)` settle instantly, the rest animate (one that finds no
   free slot settles too). `spawn` beyond MAX_FALLING settles instantly. `settleNow` first settles every column faller still in
   flight BELOW it in its column (lowest first: a block never lands under one that was beneath it — a column cut again while it
   falls, a crumble slice at the cap), then drops from `floor(y)` (clamped) while the cell below is fall-through; below 0 → gone.
5. Saving (`settleInto(overlay)`): fallers lowest first; from `floor(y)` move up past non-fall-through overlay cells, then down while
   the cell below is fall-through, and `overlay.set` the id there (columns in unloaded chunks are skipped). Debris is not saved;
   persistent tumblers are their owner's (explosions saves lit barrels).
### 34.3 Tumblers
`MAX_TUMBLING` at once (`spawnTumbler` → null beyond; callers turn extra debris into dust). Per frame (frozen in unloaded chunks):
`vy = max(vy + GRAVITY·dt, TERMINAL_VELOCITY)`; velocity × `TUMBLE_AIR_DRAG^(60·dt)`; on the ground horizontal velocity and spin ×
`TUMBLE_GROUND_FRICTION^(60·dt)`; move with `displaceBody` in `n = ceil(max|Δ| / TUMBLE_SUBSTEP)` equal substeps; rotation += spin·dt.
A non-persistent tumbler that hits a floor while moving down vanishes in 10 dust particles; any tumbler below y = −16 is removed.
### 34.4 `createFallingRenderer(scene, atlasTexture)` → `{ sync(items, count = items.length), setFlash(x, y, z, intensity), count(), meshCount(), prewarm(webglRenderer, camera) → Promise, dispose() }`

> **v0.10 amendment (§54):** `setFlash(x, y, z, intensity, color = 0xffd49a)` — the colour is set only when it changes.
> **§105 amendment:** a kit model (a plant, the litter, a farm block) moves as its FAR model in the cutout layer, plant-atlas
> uvs; the cutout material binds the plant atlas beside the block atlas (`applyPlantAtlas` after the object light, program key
> `PLANT_CACHE_KEY`; the page's one `createPlantAtlasTexture()`, fetched when a moving cell first `usesPlantAtlas`) and never
> turns a plant's normal round (§105.4).
One InstancedMesh per (block id, render layer) from `mesher.buildCellMesh(id)` (ids with no geometry — CAMPFIRE — draw nothing),
three Lambert materials like the chunks' (opaque; cutout alphaTest 0.5 DoubleSide; translucent transparent, depthWrite false,
DoubleSide, renderOrder 1) on the shared atlas texture (never disposed here), `frustumCulled = false`, DynamicDrawUsage. Capacity
starts at 16 and doubles (a new InstancedMesh on the same geometry, inside the sync that needs it: the matrices that sync already
wrote are copied into the new mesh, so no block of that id is drawn at the world origin for a frame). `sync` composes position
(x, y, z), `Euler(rx, ry, rz, 'YXZ')` and scale for items[0 .. count); meshes with no instance are hidden. One PointLight (0xffd49a,
distance 28, decay 1.4, intensity 0) is created at construction for the explosion flash (a constant light count).
`prewarm(webglRenderer, camera)` (main calls it while loading, after every renderer that adds a light exists, like the campfires' §32.2) builds the meshes of
`PREWARM_IDS` = [SAND, GLASS, ICE] — one per layer, so the three materials' InstancedMesh programs — compiles them against the real
scene (`compileAsync(mesh, camera, scene)` when present, else `compile`), and makes each draw one hidden instance (micro-scaled,
10 000 below the world) until it has been rendered once (`onAfterRender`) or its id has instances of its own; `sync` keeps that
instance (main's `sync([], 0)` on load included). So the first falling block of a session (and the first of each layer) compiles
nothing mid-frame. Never throws.
### 34.5 `createParticles(scene, { capacity = PARTICLE_CAPACITY, random })` → `{ emit, update(dt), count(), clear(), prewarm(webglRenderer, camera) → Promise, dispose(), points }`

> **v0.10 amendment (§54):** `emitOrbit(kind, cx, cy, cz, count, opts)` and the kind `infall`; renderOrder 3.
ONE `THREE.Points` (ShaderMaterial: world-unit point sizes, soft round sprites, terrain fog, transparent, depthWrite false,
frustumCulled false); `emit(kind, x, y, z, count = 8, { id?, color?, spread = 0.35, speed = 1, vx, vy, vz })` with kinds
`PARTICLE_KINDS = ['dust', 'leaves', 'smoke', 'sparks', 'steam']` overwrites the oldest particle when full. Dust / leaves with `id`
take `blockParticleColor(id)`: the sRGB mean of the block's top tile, × the plains BIOME_TINT when the mesher tints that face. `update(0)`
freezes; a particle fades over its life and is dead (size 0, alpha 0) after it; the Points is hidden while none live — except after
`prewarm(webglRenderer, camera)` (main, with the falling renderer's): it compiles the Points (`compileAsync(points, camera, scene)`,
else `compile`) and draws one dead point (palpha 0 → `gl_PointSize` 0) until it has been rendered once (`update` and `clear` keep
that draw), so the first particle of a session compiles nothing mid-frame. Never throws.

## 35. `src/fluids.js` (PURE) — flowing water, v0.8

> **§83 amendment (the laws of water).** What this section says of FLOWING water stands. What it says of a SOURCE does
> not: a source is no longer permanent. One with nothing under it falls (it does not hang and pour), one that is not
> walled in spills dry, and the two rules that made sources (§35.2 rule 2a: a cell generated as water, and
> `WATER_SOURCE_NEIGHBOURS` sources beside a flowing cell) are the SEA's alone. Sources come in three depths with
> E 7, 5 and 3. Where the consequences below place "one source" and watch its flow, read: a FED source — the sea, or
> running water (a stream's cell) — which is what `tests/unit/fluids.test.js` now uses. See §83.

Rationale and measurements: `docs/DESIGN-physics.md` §4. Water is a FAMILY (§5): WATER is a **source** (it never changes by itself);
WATER_FLOW_1..6 (level k) and WATER_FALL (water with water above it that its sides do not feed better) are derived from their
neighbourhood, never placed by hand and never saved (§33.9). Wired elsewhere: the scheduler's 'water' trigger (§33.5), main's
WATER-selected ray, source removal and current pulls (§23), `drain` (§26), the surfaces in the mesher (§10.2) and physics (§12.1). A lit
barrel touching water is put out by explosions.js (§37), which reads `isWater` itself — fluids exports no hook for it.
```js
export const WATER_RULE_IDS          // [AIR, CAMPFIRE, WATER, WATER_FLOW_1..6, WATER_FALL]
export function isFlowingWater(id)   // WATER_FLOW_1..6
export function isWaterFloor(id)     // water standing on it spreads sideways: id === WATER || isSolid(id)   (UNLOADED → false)
export function flowId(level)        // WATER_FLOW_level for 1..6 (floored, ≥ 7 → FLOW_6); < 1 → AIR
export function fallLevel(ctx, q, y, r) // E of the FALL at (q, y, r): walk up its FALL column; WATER on top → 7, FLOW_k → k, else 0
export class Fluids {                // physics.fluids
  constructor(physics)               // registers rule 'water' { rings: ['water', 'fall'], feature: 'water', ids: WATER_RULE_IDS },
                                     //   trigger 'water-floor' (feature water) and replaces the reseeder 'water' (§35.3)
  maxDrainRadius;                    // DRAIN_MAX_RADIUS
  stats;                             // { updates, writes } of the rule
  drain(q, y, r, radius) → { ok, message }
  currentAt(x, y, z, out) → out [ax, ay, az]
  reset(); onSwitch(on)              // no state is held between updates: the world is the state
}
```
### 35.1 Definitions
`E(n)`: 7 for WATER, k for FLOW_k, and for FALL `fallLevel` — the level of the water pouring in at the top of its column (the first
non-FALL cell above: WATER → 7, FLOW_k → k, anything else → 0). A cell with water above whose sides feed it better than that is FLOW,
not FALL (§35.2 2b–c), so every water cell's E is the best of what falls into it and what its sides feed it, and **more water never
lowers a level**. *With E(FALL) = fallLevel alone, a FLOW_1 trickle dripping onto a FLOW_5 channel cell made it FALL (1) and dried the
whole stream downstream (review water-3 regression), and a reload's reflow — every source at once — ran a stream past such a cut
before its trickle arrived, putting out a campfire live play kept lit.* A water cell n **spreads** (feeds its six side neighbours) iff
the cell below n is a floor (`isWaterFloor`): solid or a WATER source — never over FALL, FLOW, AIR, a campfire or UNLOADED. *This one
predicate bounds waterfalls: falling water only spreads where it lands. And falling keeps a stream's level, it never refreshes it: with
E(FALL) = 7 every 1-high step of a hillside restarted a full reach-6 disc, and one source on seed 7's highest hilltop wet 9,999 cells down
to the sea (24,409 on a synthetic 40-step staircase); now every FLOW_k is within 7 − k cells of a source and the same source wets 150.*
### 35.2 The rule (`update(ctx, q, y, r, id)` on the `water` and `fall` rings)
Every input is read before anything is written. A side neighbour that is UNLOADED: when `id` is water, `ctx.schedule('water', that
cell)` (it parks on its own chunk), then `ctx.park(its q, r)` and return — both re-run when that chunk is generated. The target:
1. `id === WATER` → WATER.
2. Otherwise, with `sources` = the WATER side neighbours and `fed = max(E(n) − 1)` over the side neighbours n that spread:
   a. `id` is FLOW_k or FALL, and either `sources ≥ WATER_SOURCE_NEIGHBOURS` (3) with the cell below a floor (infinite source), or
      the cell was generated as WATER (`world.originAt(q, y, r) === WATER`: natural sea / lake water coming back — the save drops such
      an edit anyway, §33.9, so the live world and a reload agree) → **WATER**;
   b. else the cell above is water and `fed === 0 || fallLevel(ctx, q, y, r) ≥ fed` → FALL;
   c. else `fed ≥ 1` → FLOW_fed (also with water above: fed better from its sides than by the fall — a trickle landing in a stream
      keeps the stream's level);
   d. else AIR (a CAMPFIRE stays a CAMPFIRE).
3. `target !== id` → `ctx.write(target)`; when 'ok': a replaced CAMPFIRE → `ctx.sound('hiss', centre)` + 12 'steam' particles; an empty
   cell that became FALL over a floor, or FLOW_6 → `ctx.sound('splash', centre, 0.8 | 0.4)` (main throttles). Then return (also on
   'capped': physics holds water back). The trigger queues the cell below new water on the `fall` ring, so **a waterfall advances
   exactly one cell per tick**.
4. Unchanged, the target is WATER or FLOW_k, `y > 0` and the cell below is AIR, CAMPFIRE or FLOW_j with `j ≤ waterLevel(target)` (7 for
   WATER) → `ctx.write(below, FALL)` (a campfire there: hiss + steam). A higher FLOW below is fed better from its sides (2c): left alone.
Consequences (`tests/unit/fluids.test.js`): one source on flat ground → exactly 126 FLOW cells, level `7 − hex distance`; one source in
mid-air → a FALL column landing at full strength (E 7) and those 126 FLOW cells around where it lands; one source on a 10-high, radius-3
plateau → 367 water cells (240 falling: the FLOW_3 over the edge lands as 3 and spreads FLOW_2, FLOW_1), and none — with every edit pruned
— once the source is removed; down a staircase (or seed 7's hillside) every FLOW cell is `7 − its hex distance` from the source, within
reach 6; a FLOW_1 trickle falling into a one-wide FLOW channel leaves it `W 6 5 4 3 2 1` (the landing FLOW_5 under the fall, whichever
source came first), a source on the trickle's tip makes the landing FALL (7) and the channel past it 6 5 4 3 2 1, and taking either
source away leaves exactly the other's water; since more water never lowers a level, a reload's reflow only ever rises to the live state
(nothing it wets ends dry, no campfire goes out that live play keeps lit — trickle and stepped-terrain checks in `saving and
reloading`); two adjacent sources stay two sources (their two shared neighbours see only 2); three around a hole make 7 and stop; a hole
next to a straight sea edge fills (FLOW_6, over FALL when deeper); a drained patch of open sea refills to the generated sea and leaves
no edits — over a flat or an uneven seabed (before natural water healed by 2a, `drain 6` over seed 42's sloping seabed left 163 cells
AIR and 369 edits: the surface ring stood on FALL, the bottom ring touched sand instead of three sources).
### 35.3 Trigger and reseeder
1. **'water-floor'** (feature water): `isWaterFloor(prev) !== isWaterFloor(next)` and the cell above is water → wake each side neighbour of
   that water cell which is AIR, CAMPFIRE, FLOW, FALL or UNLOADED. Also: `prev !== next`, either is water and the cell below is FALL → walk
   down that FALL column (its `fallLevel` changed all the way down): wake each FALL of it that has a side neighbour that spreads (2b
   compares the fall with that feed); then, under its lowest FALL, wake a FLOW (fed better from its sides: it compares again), or — when
   that cell is a floor — wake the landing's side neighbours the same way. (*The scheduler's 'water' trigger covers the changed cell and
   its 8 neighbours; the rule also reads the cells below its side neighbours and the column above itself and a falling neighbour.*)
   **Wake** = `schedule('fall', …)` for FALL or a non-source cell with water above, else `schedule('water', …)`.
2. **Reseeder 'water'** (replaces the built-in of §33.4 by name; feature water) — EDITED cells of a generated chunk: AIR → wake it when the
   cell above or a side neighbour is water, or a side neighbour is UNLOADED (*a hole dug beside the sea: flow is never saved*); WATER → wake
   its 8 neighbours that are AIR / CAMPFIRE / FLOW / FALL / UNLOADED; FLOW / FALL → wake itself and those neighbours. A woken UNLOADED cell
   parks on its own chunk and runs when it loads.
### 35.4 Surfaces: rendering, wading and swimming
`waterSurfaceHeight(id, above)` (blocks.js, §5) is the one surface rule. The mesher draws it (§10.2: lowered tops always drawn, nothing
between two water cells but the strip of the higher surface above the lower one). physics.js (§12.1): a body is `inWater` (swims) only
when its feet cell is water deep enough to swim in (`isSwimWater`: two cells deep, or a surface more than `WADE_DEPTH` (0.4) above
the floor) or its chest point is under a surface; shallower water is
**wading** — walking and jumping as on land at `WADE_SPEED_FACTOR` (0.85); `headInWater` = the eye point under a surface
(`isUnderSurface(getBlock, q, py, r)`). So a level-1..3 film is wading, level ≥ 4, sources and falling water are swimming. Pigs avoid only
water they would swim in (`isSwimWater(getBlock, q, y, r)`: the water at y, or one step down at y − 1, is two cells deep or its surface is
more than WADE_DEPTH above its floor; §30).
### 35.5 Taking water away, drain, currents
- WATER selected: the crosshair ray also stops on WATER sources — unless the eye cell is water (the ray would stop at once) — and
  left-click sets the source to AIR (`blockPhysics.asPlayer`, main §23); the flow it fed drains by itself; a natural sea / lake cell
  refills as a source as soon as water flows back into it (rule 2a), a placed source does not.
- `drain(q, y, r, radius)`: `radius` an integer 0..DRAIN_MAX_RADIUS (else `{ ok: false }`). Every water cell with hex distance ≤ radius from
  (q, r) and |dy| ≤ radius (y clamped to 0..127), in loaded columns, → `ctx.write(AIR)`, stopping at 'capped'. Message (`ok: true`):
  `no water to drain within R`, else `drained N water cell(s) within R` + ` — the water around it flows back in` (unedited sources were
  removed and water remains in the ring at R + 1 or the layer above) + ` (stopped: the world already has too many edited cells)` +
  ` (K column(s) not loaded)`.
- `currentAt(x, y, z, out)`: (x, y, z) = a body's feet + 0.1 (main adds it to the player's pull; pigs through `pigWorld.pullAt`). Zero
  unless the water switch is on; in FALL `[0, −WATER_CURRENT, 0]`; in FLOW_k `WATER_CURRENT` along the normalised sum of the directions
  (FACE_NORMALS) of the side neighbours with the lowest level below k (solid and UNLOADED cells skipped, non-water counts 0); else zero.
### 35.6 Saving and sinking
FLOW / FALL are never saved (§33.9: dropped when the origin is AIR or WATER, else AIR); the reseeder resumes the flow on load. A WATER
source is fall-through (§5): sand, gravel, debris and logs sink to the bottom and crush the water cell they land in; a hole left in a lake
refills as lake (rule 2a: natural water, whatever the floor), so no air pocket persists and the live world matches what a reload makes.

## 36. `src/support.js` and `src/trees.js` (PURE) — collapsing structures and falling trees, v0.8

Rationale and measurements: `docs/DESIGN-physics.md` §5–§6. The scheduler side (seeds, `support.step` in the tick) is §33.6.
```js
// support.js
export const COLLAPSE_TIP            // 'Builds must touch the ground! (Esc → Physics to turn collapse off)'
export function isLoadBearing(id)    // isSolid && !isLeaves && id !== RUNE_BLOCK   (UNLOADED, AIR, liquids, CAMPFIRE, BLACK_HOLE → false)
export function isSelfAnchored(id)   // RUNE_BLOCK or BLACK_HOLE: never fall, hold nothing up
export function isAnchorCell(world, q, y, r)   // y === 0 || BEDROCK || world.isNaturalGround(q, y, r)
export class SupportSolver {         // physics.support
  constructor(physics)               // registers the trigger 'support' (feature collapse, §36.1.5)
  get busy                           // a batch is open or a crumble comes down (§36.3.1)
  get crumbleCount; get parkedCount; tipSaid                                     // crumbles in progress; cells parked (§36.3.5)
  stats { batches, searches, visits, floating, crumbled, toppled, restarts, parked, parkedDropped, resumed, watched }
  step(ctx, seeds: SeedQueue, maxVisits) → visits; reset(); onSwitch(on)       // off → reset()
  cancelEvent(id) → 0; settleInto(overlay); onChunkGenerated(cq, cr)   // undo / saving / streaming (§36.3.2, §36.6.4, §36.3.5)
}
export const CRUMBLE_SLICE           // 64: a big crumble's cells between two deadline checks (§36.3.1)
export function peekNeighbours(world, q, y, r, out, chunk?) → out   // the 8 neighbour ids (6 sides, above, below) as peekBlock gives
                                     // them, read straight from the chunk when the cell is off its edges (one lookup, not eight);
                                     // a cell of an unloaded chunk reads its 6 sides one by one (they may be loaded)
/** FloatingComponent = { cells: [q, y, r, id][], cause: Cause, event: number } */
// trees.js (imports isLoadBearing from support.js)
export function tiltEuler(kx, kz, theta, out = [0, 0, 0]) → [rx, ry, rz]   // Euler 'YXZ' of a rotation by θ about axis (kx, 0, kz)
export function shakeAngle(t) → θ                                          // tilt t s into the shake (§36.5.3)
export class Trees {                 // physics.trees
  constructor(physics); maxToppling (= TREE_MAX_TOPPLING); get count (falling + waiting); get decayCount
  get jobs → { dir, phase: 'queued'|'shake'|'fall', theta, logs, cells, event }[]   // read-only view (tests, diagnostics)
  stats { toppled, impacts, decayed }
  test(component) → TreeInfo|null    // TreeInfo = { logs: [q,y,r,id][], leaves: [q,y,r,id][], cut: [q,y,r], pivot: [x,y,z] }
  topple(tree, component, { cause?, event? }) → boolean   // false → the caller crumbles the component
  decayHangingLeaves(cells, { event?, naturalOnly? }?) → n   // after a crumble, a topple, a batch's log removals (§36.6.1)
  step(dt); renderItems(push); settleInto(overlay); cancelEvent(id) → n; reset(); onSwitch(on)
}
```
### 36.1 Batches and the search
1. `step(ctx, seeds, maxVisits)`: when no batch is open and `seeds.size > 0`, a BATCH opens with a fresh memo (a supported set and a
   floating map) and takes the seeds pending at that moment (`seeds.shift()`, the priority lane first; over several ticks when there
   are thousands). Its start cells, in this order: each seed's `cells`, then the 8 neighbours of each of its `removed` cells (the
   queue leaves out cells already pending elsewhere) — generated from a cursor as the sweep goes and deduplicated by the memo; a
   removal whose 8 neighbours hold nothing load-bearing (inside a dug-out volume: one `peekNeighbours`) is passed over at once.
2. A start cell already in the memo is skipped; UNLOADED, or load-bearing and `isAnchorCell` → supported; not load-bearing →
   skipped. Otherwise a DFS starts from it: neighbours are pushed in the order above, the 6 sides (HEX_DIRS), below — so the cell
   below is popped first, then the sides, then the one above. A popped cell that is no longer load-bearing is skipped; else it counts
   one visit and each neighbour with y in 0..127 not pushed yet is checked: in the supported memo, UNLOADED, or load-bearing and an
   anchor → the search ends SUPPORTED; load-bearing → pushed. `SUPPORT_LIMIT` visits in one search → SUPPORTED. Empty stack →
   FLOATING.
3. SUPPORTED: every pushed cell joins the supported memo. FLOATING: the pushed cells are one component (with the seed of its start
   cell). A cell that already belonged to an earlier component marks that one stale. A verdict over more than 512 cells is written
   into the memo 512 at a time under the budget below, before the next start cell (a block placed next to such a component meanwhile
   still marks it stale).
4. Budget: EVERY part of a batch keeps a cursor and stops on the tick's budget (v0.8 review, CORE-1 / F1 / FR-2): taking seeds in,
   the start-cell sweep, the DFS, writing a verdict into the memo, the rule's passes (§36.2.5) and the collapse (§36.3.1). A step
   stops when `maxVisits` visits ran, when `maxVisits · 8` units of cheap work ran (a seed taken in, a start cell looked at, 8 per
   removal scanned by the rule, 1 per cell written into the memo), or when `ctx.now() ≥ ctx.deadline` — checked every 256 visits and
   every 256 cheap units, so a step always does at least that much. The batch, memo and the current DFS are kept (`busy` is true
   while a batch is open or a crumble comes down); a batch ends once its last component has begun to collapse (a crumble goes on
   by itself, §36.3.1), and when budget is left the next one starts. A 30 000-removal
   `fill … air` batch takes ~10 ticks of ≤ 3 ms instead of one 150–400 ms tick.
5. Trigger 'support' (collapse): while a batch is open, an EXTERNAL write (mode `WRITE_EXTERNAL`) that makes a cell load-bearing
   restarts the current DFS when the cell touches one of its pushed cells (`stats.restarts`), and marks a found component next to it
   stale (never collapsed). Physics' own writes are ignored there; removals need nothing (they seed the next batch). While crumbles
   come down, every non-quiet write that makes a cell load-bearing is also checked against them (§36.3.6).
### 36.2 Which components collapse (the disconnected-by-this-removal rule)
1. A removal `[q, y, r, prevId, wasAnchor]` of the batch is SUPPORTED when `wasAnchor === 1` or one of its 8 neighbours is in the
   supported memo or UNLOADED.
2. A (not stale) floating component next to a supported removal COLLAPSES; every removal next to a collapsing component or to a
   supported removal is supported too — propagated until nothing changes (several cells cut at once: area commands, craters).
3. A component found from a seed with no `removed` (an explicit `seedSupport`, e.g. a crater rim) collapses outright.
4. Every other floating component stays: a build that already floated (old saves, `fill`, physics-off builds) is never brought
   down by breaking one of its blocks. Placing blocks is never checked.
5. It runs as three resumable passes over the batch's removals (index them by cell; find the supported ones and the components each
   touches; spread through removals and components) — skipped when no component floated.
### 36.3 Collapse
1. Collapsing components are handled in the order they were found; after each one `ctx.now() ≥ ctx.deadline` leaves the rest
   for the next tick. A component of ≤ TREE_MAX_CELLS cells is re-read whole: only cells still load-bearing make the
   FloatingComponent `[q, y, r, id]` (none → skipped) for the tree test (a cell of it in an unloaded chunk by now: §36.3.5). A
   crumble goes CRUMBLE_SLICE cells at a time in (y, q, r) order (one numeric sort of `y·2^42 + packed column`), each slice re-read
   (cells no longer load-bearing are skipped): a big build comes down from the bottom over a few ticks — what is not down yet hangs
   meanwhile — instead of freezing one frame (an 8 000-cell box took 110–250 ms). It is committed once begun and LEAVES THE BATCH
   (FR-2 follow-up): its first slice comes down at once, the rest is a crumble of its own (`crumbleCount`), so the batch ends and
   later batches go on beside it — a tree cut during an 8 000-cell crumble used to wait 2–6 s (up to SUPPORT_LIMIT / CRUMBLE_SLICE
   ticks). Per step, while crumbles come down: a batch with work first gets BATCH_SHARE = ½ of what is left of the step
   (`ctx.deadline` lowered for it), then the crumbles take the rest, one slice each in turn (round-robin, resumed where the last
   step stopped), the deadline checked after each slice, at least one slice per step; once they are all down, budget still left
   goes back to the batches. A slice's instant part (its cells below `settle`) is written with `physics.coalesceMesh` set (World
   §9.2: those chunks re-mesh once per LAZY_COALESCE_UPDATES frames instead of once a tick); its animated part is not (the faller
   drawn there would show next to a stale copy).
2. Undo: the writes record into the seed's `event` while it is still `physics.lastEvent` (a blast's rim search records into the blast);
   otherwise into the batch's own event, opened once per batch with `beginEvent('collapse', seed.cause)` (later components and slices
   re-enter it; a big crumble chooses it at its first slice with a live cell). Its kind is `'falling tree'` while it holds only
   toppled trees and `'collapse'` once something crumbled. The batch's event is shared with the crumbles that outlive it.
   `cancelEvent(id)` (undo of that event) stops only what records into it: a crumble whose event is `id` — or, before its first
   live slice, whose seed's event or batch's event is `id` — is dropped with the cells it parked; the open batch's components still
   to come are dropped when its own event is `id`, and no component found from a seed whose `event` is `id` collapses
   (`batch.cancelled`, in any phase: the undo put back what cut it loose); cells parked into `id` are dropped. What still hangs
   stays where it is, like everything undo puts back; the rest of the batch and every other crumble go on (an undo used to end the
   whole batch, and the other collapses queued in it hung for good).
3. `tree = trees.test(component)`; `tree && trees.topple(tree, component, { cause, event })` → `stats.toppled++`; else the crumble:
   each slice is `fallers.crumble(instant, { event, settle: instant.length })` (with `coalesceMesh` set) then `fallers.crumble(rest,
   { event, settle: 0 })`, where `instant` holds the slice's cells among the lowest `settle = max(0, n − free slots when it began)`
   cells of the whole component — they settle instantly — and the rest animate (§34.2.4: the pile keeps its order across slices);
   once every cell is down, `trees.decayHangingLeaves` runs over the component's cells (256 at a time). The first slice that removed
   a cell counts `stats.crumbled++`, and the first such crumble of this SupportSolver (one per loaded world) says COLLAPSE_TIP
   (`tipSaid`). A BLAST_BARREL cell for which `ctx.explosions.hangBurning(q, y, r)` is true (it burns in place) is left out
   (integration, §38.2).
4. Rune blocks and black holes are never part of a component (not load-bearing): they stay where they are, and what rests on them
   lands on them. Campfires, water and anything else above follow through the normal triggers (§33.5). No boundary search follows a
   collapse: a component is maximal, so removing it cannot leave another load-bearing cell floating — except a cell that became
   load-bearing next to a crumble while it came down (§36.3.6).
5. Streaming (FR-2 follow-up): a collapse cell that reads UNLOADED when its turn comes — a cell of a crumble's slice, or any cell
   of a small component at its collapse (then nothing of that component collapses now) — is PARKED on its chunk (`ParkedCells {
   keys, cause, event, crumble }`; at most MAX_PARKED_UPDATES cells, beyond: `stats.parkedDropped`). A crumble's parked cells wait
   until it is down (a search of them meanwhile would meet its own hanging rest), then take its event. `onChunkGenerated(cq, cr)` —
   and the end of the crumble that parked them — re-seeds the cells parked on a chunk once it and its 6 hex neighbours are all
   loaded (a search must not stop on an UNLOADED cell next to them): ONE `seedSupport(cells, { cause, priority: cause is the
   player })` without removals inside `withEvent(event)`, so what it finds floating collapses outright (§36.2.3), into the original
   event while that is still undoable (`stats.resumed`). A crumble whose chunks unloaded part-way (the player teleporting away) used
   to leave the rest hanging for good: 7 616 of an 8 000-cell box.
6. What lands on a crumble: while crumbles come down, trigger 'support' takes every write but a quiet one (EXTERNAL or PHYSICS) that
   makes a cell load-bearing; each crumble — other than the one whose slice is being written (its own settling cells) — that still
   has to bring down one of the cell's 8 neighbours (its `order` from `at`, binary search) adds the cell to its `watch` set
   (`stats.watched`). When that crumble is done its watched cells are ONE seed without removals (its cause and event): a faller, log
   or other crumble that landed on the hanging part, or a block placed against it, would float once it was gone.
### 36.4 Tree test (`trees.test(component)`)
1. A tree has 3 … TREE_MAX_CELLS cells, every one a log (`isLog`), in at most 2 (q, r) columns that are hex-adjacent; anything else
   (a log cabin, a trunk with a plank platform) → null, and the component crumbles.
2. `logs` = the cells sorted by (y, q, r). `leaves` = every `isLeaves` cell in a column within hex distance TREE_LEAF_RADIUS of a log
   column, with y from the lowest log to the top log + TREE_LEAF_ABOVE, unless ANOTHER log column is strictly nearer: a log outside
   the tree's columns at hex distance < d_own (the leaf's distance to the nearest own column) and |dy| ≤ TREE_LEAF_ABOVE. Ties stay
   with this tree. logs + leaves > TREE_MAX_CELLS → null.
3. `cut` = the cell below the lowest log; `pivot` = `[q + r/2, lowest log y, r·HEX_ROW_SPACING]` of the cut column (its top centre).
### 36.5 Topple (`trees.topple`, `trees.step`)
1. `topple` returns false for a malformed TreeInfo, logs + leaves > TREE_MAX_CELLS, TREE_MAX_QUEUED trees already waiting, or when no
   log could be removed. Otherwise, inside `enterEvent(event)`, every log, then leaf, still holding its id is removed with
   `ctx.writeQuiet(AIR)` (a refused cell stays in the world and out of the tree); the tree becomes a JOB (every cell as its centre minus
   the pivot) and its surroundings are queued for leaf decay (§36.6.1). The job starts at once when fewer than `maxToppling` jobs
   shake / fall and none waits; else it WAITS, drawn standing. Waiting jobs start in order, one per TREE_QUEUE_GAP_S, as slots free.
2. Direction: the side direction j (FACE_NORMALS index 0..5) with the largest dot product with "away from" (first maximum): the
   cause's (x, z) for an explosion cause; else the player when within TREE_CAUSE_RANGE (3D, of the pivot) — the cause's position for a
   player cause, otherwise `hooks.player()`; else `floor(ctx.random()·6)`. The rotation axis is k = up × dir = (dz, 0, −dx).
3. A starting job SHAKES for TREE_SHAKE_S with `ctx.sound('creak', pivot raised by half the trunk)`; its tilt is
   `shakeAngle(t) = TREE_THETA0·u² + TREE_SHAKE_ANGLE·sin(2π·TREE_SHAKE_WOBBLES·u)`, u = t / TREE_SHAKE_S (ends at TREE_THETA0).
4. Then it FALLS from θ = TREE_THETA0, ω = 0: per frame `n = ceil(dt / TREE_SUBSTEP_S)` substeps of h = dt / n: `ω += (3·|GRAVITY| /
   2H)·sin θ·h`, `θ' = min(θ + ω·h, π/2)`, H = top log y + 1 − pivot y. Before θ' is accepted every LOG centre `pivot + R(θ')·offset`
   (Rodrigues about k) is tested: y < 0, or its cell (worldToHex, floor y) UNLOADED or solid and not leaves → IMPACT at θ (the last
   free pose). θ' = π/2 → impact there. Leaves never collide, so other trees' canopies never stop a fall.
5. Impact: each log, lowest first, snaps to the cell its centre is in when that cell is fall-through and not taken by another log;
   else to the first such cell on points 0.35 apart toward the pivot; else up the pivot column — and becomes `ctx.fallers.spawn(logId,
   q, y, r, { event })` (the trunk ends up lying on the ground along the fall direction). Each leaf emits `max(1,
   ⌊TREE_LEAF_PARTICLES / leaves⌋)` 'leaves' particles at its centre (`{ id, spread: 0.6 }`). Each body of `hooks.bodies()` whose
   centre (feet + height/2) is within TREE_KNOCK_RADIUS of a snapped log's DROP PATH — the vertical segment of cell centres from the
   snapped cell down to the cell it lands in (down while the cell below is fall-through), so a tree cut at eye level knocks the
   bodies it drops onto instead of lifting them onto the trunk (play-test G7) — is knocked once: `hooks.knock(body, TREE_KNOCK_SPEED ·
   away (horizontal, from that log; the fall direction when on top of it), TREE_KNOCK_UP, …, logX, logZ)`. One `ctx.sound('thud')` at
   the middle log. Landing logs never bury a body (the faller landing rules, §34.2.3).
6. A job is frozen while the chunk of its cut column is unloaded; nothing moves while physics is paused (§33.1.1).
### 36.6 Leaf decay, drawing, saving, undo
1. Decay is queued (each cell once) after a topple for every leaf in a column within LEAF_DECAY_RANGE (hex) of a removed log column,
   with y within LEAF_DECAY_RANGE of the removed logs' span, that has no log at hex distance ≤ LEAF_DECAY_RANGE and |dy| ≤
   LEAF_DECAY_RANGE; and after a crumble (`decayHangingLeaves(cells)`) for every cluster of leaves next to the crumbled cells —
   connected through leaves (8-neighbourhood), ≤ TREE_MAX_CELLS — that touches no load-bearing and no UNLOADED cell (a hedge on the
   ground or a canopy held by its trunk stays). After a topple the same cluster test also runs on the removed logs and leaves
   (`decayHangingLeaves(cells, { naturalOnly: true })`), queuing only leaves with no edit: a canopy leaf that a trunk lying on the
   ground below kept from both rules above (it is "nearer another log", §36.4.2) does not float, and a player's leaves are never
   taken by it. And when a support batch ends (after its collapses), the same `naturalOnly` test runs on the LOG cells each of its
   seeds took in as removals (`prevId` a log; seeds of an undone event skipped, `event` = the seed's): a canopy whose logs were
   chopped top-down, blasted or cut by an area command never toppled, and used to float forever (play-test G5). In the cluster
   test a load-bearing cell that itself rests on leaves (the cell under it is leaves — a felled log lying on a canopy) holds
   nothing (play-test G6).
2. A queued leaf decays after `LEAF_DECAY_S·(0.15 + 0.85·ctx.random())` s: when it still holds its id, `ctx.writeQuiet(AIR)` inside
   `enterEvent(event)` and 4 'leaves' particles; when the cell above it is load-bearing, `physics.seedSupport([[q, y + 1, r]])`
   (still inside the event), so a block that rested on the leaf comes down if nothing else holds it (G6). Leaves never become
   falling blocks.
3. `renderItems(push)`: every job (falling, then waiting) pushes each cell at `pivot + R(θ)·offset` with `tiltEuler(kx, kz, θ)`, scale 1
   (θ: 0 while waiting, `shakeAngle` while shaking).
4. support's `settleInto(overlay)` (after fallers'): the cells a collapse has not brought down yet — the rest of every crumble, the
   open batch's components still to come (not stale, not cancelled) and the parked cells — still load-bearing in the overlay are
   saved fallen, lowest first, down their columns (a burning barrel is explosions'); a cell of an unloaded chunk falls through that
   chunk as it will generate (`world.worldGen.generateChunk` with `world.edits` and the overlay's cells on top; a world without a
   worldGen saves it where it hangs). THEN the support work still waiting (while collapse is on) runs as ONE batch of a scratch
   SupportSolver that reads the overlay (`peekBlock` = `overlay.peek`; natural ground only where the overlay has no cell): the open
   batch's seeds when it has not decided yet (cancelled ones left out), `physics.pendingSupportSeeds()`, and per crumble a seed of
   its watched cells without removals (36.3.6). The same search and rule pick its components, whose cells are saved fallen the same
   way. A cut saved before its search ran used to hang forever after a reload, and later breaks found it "already floating"
   (play-test B1); so did a block placed against a crumble part-way down (G2). Nothing live changes (the seeds stay queued, the
   batch keeps its state), so a save costs one synchronous search of whatever is pending. Trees' `settleInto(overlay)` (saving;
   never the live world): per job, its logs snapped
   like an impact at the current θ against
   `overlay.peek`, then lowest first moved up past non-fall-through cells and down while the cell below is fall-through, and
   `overlay.set` there (a column in an unloaded chunk is skipped); leaves are not saved; leaves waiting to decay are saved as AIR.
5. `cancelEvent(id)` (undo): removes the jobs (falling or waiting) and the leaf decays of event id; returns the jobs removed. `reset()`
   drops everything. `onSwitch(on)` does nothing: trees already out of the world finish their fall (the scheduler stops new seeds).
### 36.7 Deviations from DESIGN-physics §5–§6 (and why)
1. A batch is "every seed pending when it starts" (searched over as many ticks as it needs) rather than "the seeds of one tick": the
   memo has to outlive a tick for the resumable search; new seeds wait for the next batch's fresh memo.
2. The disconnected-by-this-removal rule propagates through the removals and components of a batch (§36.2.2): with several cells cut
   at once, a part held only through other cut cells would otherwise never be judged "was supported".
3. Seeds without `removed` collapse what they find (§36.2.3): §37's blast rim seed (`seedSupport(rim, { cause })`) carries no removals.
4. One undo event per batch, and a collapse found from a blast's rim records into the blast's event (§36.3.2): one undo restores
   everything one action brought down.
5. The tree test requires every cell to be a log (a trunk with planks attached crumbles); collisions use "solid and not leaves" so
   rune blocks and barrels stop a fall too.
6. Away from a blast takes precedence over the player (§7 "away from the blast" for trees a blast fells).
7. Waiting trees leave the world at once and are drawn standing (no stale floating tree the player can still edit), and the queue is
   capped (TREE_MAX_QUEUED, beyond → crumble) so a `fill air` through a forest cannot queue minutes of toppling.
8. The shake eases into TREE_THETA0 (no 7° jump when the fall starts).
9. Hanging leaves also decay after a crumble (§36.6.1): the design only decays leaves after a topple, which left leaf roofs floating.
10. The first-collapse tip is per loaded world (not saved — that would need a save field) and only for crumbles, not trees.
11. No boundary `seedSupport` after a collapse (DESIGN §10.3 suggested one): a floating component is maximal, so nothing load-bearing
    next to it is left without support by its removal.
12. Batches, searches and crumbles are spread over ticks part by part (§36.1.4, §36.3.1; review CORE-1, F1, FR-2): DESIGN §2 budgets
    only the DFS visits, which left the batch build, the rule and the collapse of one component unbounded.
13. Hanging canopy leaves also decay after a topple (§36.6.1): ownership (§36.4.2) and the topple decay count any log, so a trunk
    felled earlier and lying on the ground under a canopy kept single leaves floating (about one per 5 trees felled in a dense forest).
    Natural leaves only: the rules above already decide a player's leaves.
14. A crumble outlives its batch, parks what streams out and re-searches what lands on it (§36.3.1, §36.3.5–6): DESIGN §5 crumbles a
    component in one call, so nothing could happen to a half-crumbled build there.

## 37. `src/explosions.js` (PURE) — blast barrels, v0.8

> **v0.10: amended by §55** (Powder Kegs: burning in place, `igniteInPlace`, `snuff(q, y, r)`, `onCharge`, the messages; the R key no longer lights a keg).

Rationale: `docs/DESIGN-physics.md` §7. Wired elsewhere: the 'ignite' trigger (§33.5; v0.10: no reseeder, §33.4.3), R / left-click / raycast /
flash / shake / bodies in main (§23), `ignite` (§26), the BLAST_BARREL block and tiles (§5, §15), `group` in resolveBodies (§31).
```js
export const BLAST_PROOF_IDS         // AIR, WATER, WATER_FLOW_1..6, WATER_FALL, BEDROCK, OBSIDIAN, RUNE_BLOCK, BLACK_HOLE
export function isBlastProof(id)     // BLAST_PROOF_IDS, UNLOADED or any liquid
export function blastRadius(n)       // min(BLAST_MAX_RADIUS, BLAST_RADIUS·∛max(1, n))
export const LIT_BARREL_GROUP = 'lit-barrel'
export class Explosions {            // physics.explosions
  constructor(physics)               // registers rule 'ignite' (misc, feature explosions, ids [BLAST_BARREL]) and trigger 'barrel-timers'
  lit: LitBarrel[]; timers: Map<packCell, LitBarrel>; blastCount; lastBlast: BlastInfo|null; get litCount (lit + timers)
  lightAt(q, y, r) → boolean; ignite(q, y, r) → { ok, message }
  isBurning(q, y, r) → boolean                  // a fuse timer burns in that cell (main's hint, §23)
  hangBurning(q, y, r) → boolean                // isBurning, and marks the timer `hung` (support.js asks before a crumble, §38.2)
  raycast(ox, oy, oz, dx, dy, dz, maxDist) → { target: LitBarrel, distance }|null; snuff(target) → boolean
  step(dt); renderItems(push) (nothing: lit barrels are tumblers, timers are blocks); bodies(out); settleInto(overlay)
  occupiesCell(q, y, r) → boolean               // a lit barrel entity rests in that cell (§37.4.5; fallers treat it as solid)
  cancelEvent(id, write = ctx.writeQuiet-based) → BarrelUndo     // undo, AFTER the event's cells are restored (§33.8.4, §37.4.3)
  flash(out { x, y, z, intensity }) → out; shakeOffset(x, y, z, out [dx, dy, dz]) → out; reset(); onSwitch(on)
}
/** LitBarrel = { tumbler: Tumbler|null (null = fuse timer), q, y, r (entities: the cell it was LIT in), fuse (s left), event (blast
 *               that lit it — or caught it burning, §37.3.3 — 0 = none), phase, sparkIn, hung (timers: a collapse left it hanging,
 *               §38.2), hungEvent (timers: lastEvent's id when it was hung, 0 = none) }
 *  BarrelUndo = { putOut (lit barrels of the event stopped), burnt (not given back: a CAMPFIRE next to the cell), lost (no loaded
 *               cell with room in the column) }
 *  BlastInfo = { x, y, z, radius, barrels, destroyed, debris, lit (barrels it set burning), knocked, rim, capped, event } */
```
### 37.1 Lighting
1. `lightAt` (R; main wraps it in `asPlayer`): false while explosions are off. `_light(q, y, r)`: the cell must hold BLAST_BARREL and
   not already burn (no timer); while `lit.length < MAX_LIT_BARRELS` and `fallers.tumblerCount < MAX_TUMBLING`, `ctx.writeQuiet(AIR)`
   and `fallers.spawnTumbler(BLAST_BARREL, cell floor centre, 0, 0, 0, { persistent: true, event: 0, data: rec })` with
   `body.group = LIT_BARREL_GROUP`, fuse BARREL_FUSE_S, a 'hiss' and 6 sparks (a null tumbler puts the block back); otherwise a
   **fuse timer** in place (fuse BARREL_FUSE_S; the block stays). Quiet: lighting never seeds a support search.
2. Rule 'ignite' (`misc`): a barrel with a CAMPFIRE among its 8 neighbours → `_light`; no campfire but an UNLOADED neighbour → park.
3. `ignite(q, y, r)` (console / rune): `{ ok: false }` with `explosions are off — …`, `cell … is not loaded`, `there is no blast barrel at
   (q, y, r)`, `the barrel at (q, y, r) is already burning` (a fuse timer there, or a lit entity resting there — `occupiesCell`,
   37.4.5; it used to read "no blast barrel", play-test L1); else `lit the blast barrel at (q, y, r) — 3 s fuse`.
4. `_addTimer(q, y, r, fuse, event)`: an existing timer keeps the SHORTER fuse and, when `event > 0`, takes that event (a barrel lit by R,
   a campfire or `ignite` that a blast catches joins the blast's chain: one undo, §37.3.1); at most MAX_FUSE_TIMERS (beyond: stays
   unlit). Trigger
   'barrel-timers': a cell that stops being BLAST_BARREL drops its timer (broken, crumbled, swallowed barrels stop burning).
### 37.2 Lit barrels per frame (`step(dt)`, after fallers and trees; nothing while paused)
1. Entities: a tumbler no longer in `fallers.tumblers` (fell below y = −16, reset) is forgotten; frozen while its column is unloaded;
   WATER-family at `floor(y + 0.1)` or `floor(y + 0.6)` of its column → put out (steam). Else `fuse −= dt`; pulse `scale = 1 +
   BARREL_PULSE_SCALE·sin(phase)`, phase at BARREL_PULSE_HZ × (1 + 2·min(1, 1 − fuse)) over the last second; 2 sparks at the lid every
   0.12 s. Timers (loaded only): `fuse −= dt`, 1 spark every 0.2 s (≤ 24 per frame).
2. Every BARREL_HISS_S one 'hiss' (volume 0.7) at the burning barrel nearest `hooks.player()`.
3. **Merged chains**, ≤ MAX_EXPLOSIONS_PER_FRAME per frame: the loaded barrel with the smallest fuse; if that fuse ≤ 0, the group = every
   loaded barrel (entities and timers) with `fuse ≤ earliest + BLAST_CHAIN_WINDOW_S` whose centre (entity: body centre; timer: cell
   centre) is within BLAST_CHAIN_DISTANCE of the earliest's. Timers whose cell is no longer a barrel are dropped; timers with water above
   or beside them fizzle (8 steam each for the first 16 of the group; ONE 'fizzle' per group, at the fizzled timer nearest
   `hooks.player()`, emitted AFTER the group's blast — a wet pile sent ~100 fizzles in one frame and they took every audio voice from
   the boom; main also throttles 'fizzle', §23); the rest go off as ONE blast at the mean centre, radius `blastRadius(n)`.
4. **Putting out** (`snuff`, water, switch off): the tumbler is removed, 'fizzle' + 8 smoke (steam when wet), and a BLAST_BARREL is left
   (outside any event — not in the event of a blast that caught it, whose undo would take it away without giving it back)
   in the first fall-through or liquid cell at `floor(y + 0.05)` … +3 of its column: over a fall-through cell → `fallers.spawn` (it
   drops); in a fall-through cell → `fallers.settleNow` (never buries a body). Water is fall-through (§35.6), so a barrel put out
   in a lake sinks to the bottom; `ctx.write` into the cell remains only as the fallback for any other liquid.
### 37.3 The blast (`_explode` → `_blast`)
1. Event: when a barrel of the group was lit by the blast that is still `physics.lastEvent`, the writes go into THAT event (`enterEvent`:
   a chain is one undo); else `beginEvent('explosion', { kind: 'explosion', x, y, z })`. The group's entities are removed (the cells
   they were LIT in kept for the undo refund — not where they went off: two lit in one stack fall into one cell, a knocked one goes
   off in mid-air) and its timer cells written AIR (quiet).
2. Cells: every column within `R + BLAST_JITTER` horizontally that is loaded, y within reach; a cell whose centre distance d satisfies
   `d ≤ R + jitter`, `jitter = (hash3(q, y, r, salt) / 2^32 · 2 − 1) · BLAST_JITTER` with `salt` from `ctx.random()` once per blast, and
   that is not blast-proof, is a candidate; candidates are handled NEAREST FIRST: BLAST_BARREL → `_addTimer(fuse ∈
   [BARREL_TIMER_FUSE_MIN_S, MAX_S) seeded, event)`; anything else (campfires and leaves included) → `ctx.writeQuiet(AIR)`; the first
   `'capped'` stops all further breaking (barrels still catch).
3. Bodies within 2R: `j = BLAST_IMPULSE·(1 − d/2R)` with d from the blast centre to the body centre (feet + height/2), along the unit
   direction (straight up when d ≈ 0), `vy = max(j·ny, BLAST_MIN_UP)`. The player and pigs (`hooks.bodies()`) through
   `hooks.knock(body, vx, vy, vz, cx, cz)` (main: pigs squeal and flee); every tumbler (lit barrels, debris) gets it added directly
   (`onGround = false`, ± DEBRIS_SPIN/2 spin about x and z). A knocked body riding a knocked carrier (`body.carrier`, §31) then has the
   carrier's `vx, vz` change taken off again — a rider's velocity is relative to its carrier, so it ends up with exactly its own
   impulse over the ground, not its own plus the carrier's (a player on a pig was thrown ~2.5× as far; all changes are taken
   before any is corrected). A lit barrel whose centre is within R gets `fuse = min(fuse, a timer fuse)` and `event` = the blast's
   (it joins the chain like a barrel block caught as a timer). Column fallers are not pushed.
4. Debris: up to MAX_DEBRIS destroyed SOLID cells, picked at random (`ctx.random`), become tumblers of their block (feet at y + 0.01,
   outward from the centre at DEBRIS_SPEED_MIN…MAX, up DEBRIS_UP_MIN…MAX, spin ±DEBRIS_SPIN, event = the blast's): they vanish in dust
   where they land (§34.3); a null tumbler → 6 dust. Of the other destroyed cells an even spread of at most BLAST_DUST_CELLS puffs 3 dust
   (campfires: smoke).
5. Support: ONE `physics.seedSupport(rim, { cause, removed })` inside the event — `rim` = every load-bearing, not destroyed 8-neighbour of
   a destroyed cell; `removed` = `[q, y, r, prevId, wasAnchor]` for each destroyed load-bearing cell (and each timer barrel, wasAnchor 0),
   wasAnchor = `isAnchorCell` read before the write. Trees the collapse fells topple away from `cause` (§36).
6. Effects: 'boom' at volume `min(1, 0.6 + 0.4·(R − BLAST_RADIUS)/(BLAST_MAX_RADIUS − BLAST_RADIUS))`; `16 + 8R` smoke (spread 0.5R, speed ×2.2)
   and `24 + 6R` sparks (speed ×1.6) at the centre. `flash(out)`: position = centre + (0, 1, 0), intensity `BLAST_FLASH_INTENSITY·R/BLAST_RADIUS·(1 −
   age/BLAST_FLASH_S)²` (0 outside); `shakeOffset`: `a = BLAST_SHAKE_AMPLITUDE·√(R/BLAST_RADIUS)·(1 − d/BLAST_SHAKE_RANGE)·(1 −
   age/BLAST_SHAKE_S)²`, `out = a·[sin(53t + 0.7), 0.6·sin(61t + 2.1), sin(47t + 4.2)]` (t = age). Ages run on step(dt) time, so a pause
   freezes them. `blastCount++`, `lastBlast = BlastInfo`.
### 37.4 Bodies, saving, undo, switches
1. `bodies(out)` pushes every lit entity's body (`group = LIT_BARREL_GROUP`, so resolveBodies never pairs two of them).
2. `settleInto(overlay)`: each lit entity is saved as BLAST_BARREL at `floor(y + 0.05)` moved up past cells that are neither fall-through
   nor liquid, then down while the cell below is fall-through (unloaded columns skipped); fuse timers are not saved (they are barrels),
   except that a `hung` timer's barrel, lowest first, is saved moved down its column while the cell below is fall-through (§38.2).
3. `cancelEvent(id, write)` (undo, AFTER the scheduler restored the event's cells, §33.8.4; `write(q, y, r)` writes a BLAST_BARREL
   block — undo passes its quiet uncapped write): timers of event `id` are dropped (still barrels; a `hung` one queues
   `physics.seedSupport([[q, y, r]])`, §38.2) and lit entities of it are removed — except one whose cell (an entity: its lit cell) has a
   CAMPFIRE neighbour, which keeps burning with `event = 0` (put out it would only catch again); `putOut` counts the rest. Then every
   barrel to give back — the entities used up by the event's blasts and the entities just removed — goes back into the cell it was
   LIT in, lowest first: moved up past cells that are neither AIR nor water (sand that dropped into the cell, a barrel given back
   there already: two from one stack come back stacked), then down while the cell below is AIR or water (never floating); an
   unloaded column or one full to the top → `lost`; a CAMPFIRE next to the final cell → not given back (`burnt`, §33.8.4);
   else `write`.
4. `onSwitch(false)`: every lit entity is put out (37.2.4), every timer dropped (a `hung` one queues its support seed, §38.2). A timer
   that fizzles in water (37.2.3) does the same. The hung seed joins the undoable event (`withEvent`) while `canUndo` and that event is
   the timer's `event`, its `hungEvent`, or recorded a cell next to the barrel (a collapse begun just after `hangBurning`): the barrel's
   fall belongs to what left it hanging. Otherwise its crumble began a 'collapse' event of its own, which replaced the blast as the one
   undoable event — the crater could no longer be undone. `reset()`: lit entities removed from the fallers, timers,
   refunds, flash and shake cleared (and the occupied cells of 37.4.5).
5. Occupied cells (play-test B3): each lit entity rests in the cell `floor(y + 0.05)` at its body's (q, r) (as 37.4.2 saves it),
   recorded when it is lit and rebuilt at the end of every `step` (also with dt 0). `occupiesCell(q, y, r)` is true while a lit
   entity still in `lit` rests there (one put out or gone off this frame no longer counts). Fallers treat such cells as solid
   (§34.2.2). A cell a barrel left since the last step (rolled, thrown, went off, put out and dropping) queues `(q, y + 1, r)` on the
   `fall` ring, so a pile that rested on the barrel falls into its cell.

## 38. Block physics integration (v0.8) — the features together

The five feature modules were built in parallel against stubs of each other (DESIGN-physics §10). These rules are what their
combination needs on top of §33–§37; `tests/integration/physics.test.js` checks each of them headless (Map-backed fake worlds, plus a
real World for saving and reloading).
### 38.1 Wiring (as merged)
1. Construction order in `BlockPhysics`: fallers, fluids, support, trees, explosions. Rings: `fall` = ['gravity', 'water'], `water` =
   ['water'], `misc` = ['ignite']. Triggers, in order: 'gravity', 'water', 'ignite' (built in), 'water-floor' (fluids), 'support'
   (collapse), 'barrel-timers' (explosions). Reseeders: 'gravity', 'water' (fluids' replacement); none for explosions (§33.4.3).
2. Shared files: `audio.js` has ONE `playCreak` (the trees feature's sawtooth groan; the explosives branch's copy was dropped) beside
   `playThud`, `playSplash`, `playBoom`, `playHiss`, `playFizzle`; `config.js` keeps one "Block physics" section with a block per
   feature; main's frame order is §23 / DESIGN §9 unchanged.
3. Water is fall-through (§35.6): sand, crumble pieces, logs and put-out barrels sink to the bottom of a lake and crush the source they
   land in; a lit barrel entity in any water cell goes out (§37.2.1) and its barrel block sinks the same way.
### 38.2 Barrels burning in place and collapses
1. A blast that sets barrels burning (fuse timers, §37.3.2) usually also cuts what holds them up, and the rim search (§37.3.5) runs a
   tick later — before the 0.3–0.8 s fuses end. `support._collapse` asks `explosions.hangBurning(q, y, r)` for every BLAST_BARREL cell
   of a collapsing component: a burning one is left out of the crumble and stays where it is (marked `hung`) until it goes off; the
   rest of the component crumbles around it (what rested on it lands on it). Without this the crumble removed the barrel cell, the
   'barrel-timers' trigger dropped its fuse, and a pile caught by a blast landed in the crater as dead barrels.
2. A `hung` timer that stops burning WITHOUT going off — fizzled by water (§37.2.3), explosions switched off (§37.4.4), undo
   (§37.4.3) — queues `physics.seedSupport([[q, y, r]], { cause: { kind: 'physics' } })`: a seed without removals collapses the
   floating component it finds outright (§36.2.3), so the barrel falls after all instead of floating forever. The seed is queued
   inside the blast's event while that is still undoable (§37.4.4), so the crumble records into it (§36.3) instead of opening a
   'collapse' event that would take the undo away from the crater.
3. Saving (§37.4.2): a `hung` timer's barrel is saved dropped down its column (a reloaded barrel has no fuse and would float).
4. main's crosshair hint on a burning barrel: `Blast Barrel · burning! click: break it` (`explosions.isBurning`); breaking it drops its
   fuse ('barrel-timers').
### 38.3 Water, craters and undo
1. Blast writes are quiet (no support seed of their own) but every trigger still runs, so the 'water' / 'water-floor' triggers queue
   the water next to a crater and it flows in (a crater beside the sea or a pond floods; sources form by the ≥ 3 rule).
2. `undo()` (§33.8.4) also restores a recorded cell the event made AIR when it now holds water (any water-family id): the crater fills
   back in instead of leaving pockets of water inside the restored ground, and the drained flow edits prune away.
3. What the GRAVITY rule moved after a blast or a collapse (sand from a crater rim) is not part of the event: it stays where it fell, and
   a crater cell it fell into is reported as `changed since, left alone`. One undo restores the blast, the collapse it caused (§36.3.2)
   and the trees it felled; a chain is one event (§37.3.1) — including the barrels it caught that were already burning (§37.3.3,
   §37.1.4) and the fall of hung barrels that fizzled (§38.2.2) — and gives the lit barrels back in their lit cells (§37.4.3), never
   next to a campfire (§33.8.4).
### 38.4 Scheduling
1. The fall ring carries falling water as well as gravity blocks (§33.5.2), so a long waterfall can spend the whole tick budget.
   Fair shares (§33.1.3) replaced the support-only starvation guard (SUPPORT_STARVE_TICKS): the fall ring stops at half the budget
   while misc, support or water have work due, every ring with due updates gets at least a small slice, and support gets a step every
   tick (SUPPORT_STARVED_VISITS visits when the rings overran) — measured with a 631-source rain at y = 125 (seed 42): a new source
   beside it flows after 12–13 ticks (was 443–461) and a barrel by a campfire lights after 1 tick (was 438–456); a cut tree next to
   a waterfall falls at once.
2. Measured (headless Chrome in real time on a loaded machine, seed 42, 200 barrels from one `fill`, one lit): 5 merged blasts (1, 15,
   110, 69, 1 barrels; 4 barrels at the far corner of the box are never in reach and stay), physics step worst 22–25 ms (the
   radius-8 blast's ~700 writes) and mean ≈ 0.7 ms, world.update worst 13–15 ms (lazy re-meshing), whole frame worst 40–94 ms with
   headless software rendering.
3. Measured after the review's performance pass (Node, real worldgen, seed 42, on a shared machine with 4–11 ms GC pauses): a
   32 768-cell `fill … air` in stone — worst physics step after the job 5–10 ms (was 150–470 ms), area-job writes ~1–2.5× their
   pre-v0.8 per-cell cost (were ~8×); a cut 37 × 64 / 217 × 40 sand tower — worst tick 4–14 ms (was 34–113 ms), no frame over 16 ms;
   an 8 000-cell floating box crumbling — worst physics step ~6 ms warm (was 110–243 ms), down over ~3 s; a 15 000-cell sand
   `fill` in the air — no tick over 16 ms (were 10 per run). Final column stacks equal the old code's in every one of these.
4. Measured after the crumble follow-up (§36.3.1–§36.3.6; headless Chrome in real time on a shared machine, seed 42, a 20 × 20 × 20
   stone box on one pillar, 4 reps each, interleaved with the FR-2 build and the pre-FR-2 one): world.update during the crumble
   271–433 ms (FR-2: 674–889, pre-FR-2: 82–169), frame p50 5.6–7.7 ms (10.9–11.9; 4.2–5.1), 40–55 re-meshes (73–101; 12–24) —
   19–26 over the 75–114 frames its lowest cells settle, where FR-2 re-meshed every frame — worst physics step 9–35 ms (8.5–41;
   up to 272), nothing lost. A trunk cut 6 ticks into it falls after 1 tick (FR-2: 36); teleporting away 5 ticks in and back leaves
   0 of its 400 top cells hanging (FR-2: 400). Final stacks and edits equal FR-2's and the pre-FR-2 code's in the verifier's five
   equivalence scenarios on both clocks.

## 39. `src/zombies.js` (PURE) and `src/zombieRenderer.js` (three) — Zombies

A zombie is `createBody(x, y, z, { radius: ZOMBIE_RADIUS 0.27, height: ZOMBIE_HEIGHT 1.9, mass: ZOMBIE_MASS 1.2 })` plus
`{ id, yaw, targetYaw, mode: 'idle'|'walk'|'chase'|'avoid', timer, hurt, hits, walkPhase, groanIn, attackIn, swing, burn,
smoking, exposed, sunIn, fireIn, fireX, fireY, fireZ, detour, detourYaw, side (±1), stuck, tilt, wallSinceAim }`, moved by `stepPlayer` like a pig
(§30): it collides as its own cylinder, swims, hops one-cell ledges and feels `world.pullAt` (black holes + water currents, sampled
at feet + 0.5 exactly like pigs). The radius is just under PLAYER_RADIUS (< HEX_SIZE / 2), so a zombie fits through the player's
one-cell, two-high doorways. Each update first lifts a zombie that overlaps a solid cell (`findFreeY(…, floor(y)+1, 3)` with its
size). Zombies are night mobs: they are NEVER saved; the per-world switch is (`enabled`, below). There is no health anywhere:
nobody dies, a zombie is knocked out, burns away or is swallowed. Constants `ZOMBIE_*` live in config.js.
```js
export function openSky(getBlock, q, y0, r)       // no solid cell in column (q, r) from y0 to the top of the world
export function zombieVolume(zb, listener)        // 1 − d/ZOMBIE_SOUND_RANGE (3D distance), 0 at and beyond the range
export function loudestVolume(list, listener)     // max zombieVolume over list, 0 for none in range (one voice a frame)
export class Zombies {
  list, size, clear(), events                      // events: the ZombieEvents object update() returns (arrays reused)
  enabled; setEnabled(on) → changed?; switchVersion // the saved switch: off clears the list, summon and spawning refuse
  spawn(x, y, z, yaw = 0) → Zombie|null            // null when off, at ZOMBIE_MAX (16) or for non-finite input; mode idle
  remove(zb) → boolean
  update(dt, ZombieWorld) → ZombieEvents           // below
  hit(zb, fromX, fromZ) → 'hit'|'ko'|null          // the player's punch; null during the ZOMBIE_HURT_S flash
  knock(zb, vx, vy, vz) → 'hit'|'ko'               // a block-physics impulse (blasts, landing logs)
  raycast(ox, oy, oz, dx, dy, dz, maxDist) → { zombie, distance }|null   // cylinder ZOMBIE_TARGET_RADIUS 0.3 × ZOMBIE_HEIGHT
  spawnHeightAt(world, q, r) → feet y|null         // the natural-spawn test for one column
}
/** ZombieWorld = { getBlock, isLoaded(x, z), player?, isDay?, pullAt?, hasCampfires?, nearestFire?(x, y, z, maxDist, out) → dist|∞,
 *    isLoadedCell?(q, r), groundHeight?(q, r) (World.terrainHeightAt), isNaturalGround?(q, y, r), columnEdited?(q, r) }
 *  ZombieEvents = { attacks, groans, ignited, burned, knockedOut, scorched, spawned: Zombie[], despawned: number } */
```
### 39.1 Update (normative order)
1. **Natural spawning** (only while `enabled`, a player exists, `!isDay` and `groundHeight` is given): `_spawnIn` counts down; at 0 it
   is reset to ZOMBIE_SPAWN_INTERVAL_MIN_S + rng·(MAX − MIN) (8–20 s: a few zombies a minute) and one attempt runs: 1 zombie, or 2
   with probability 0.35 (the second 1.5–3.5 from the first), over at most ZOMBIE_SPAWN_TRIES (12) random columns at a horizontal
   distance ZOMBIE_SPAWN_MIN 16 … ZOMBIE_SPAWN_MAX 40 from the player (cell centre at least 16 away), while fewer than ZOMBIE_MAX
   exist. `spawnHeightAt` accepts column (q, r) when it is loaded, h = `groundHeight(q, r)` ≥ 0 with h + 3 < WORLD_HEIGHT,
   `isNaturalGround(q, h, r)` (untouched, solid), cells h + 1 and h + 2 are AIR (no water, fire, logs or leaves there),
   `columnEdited(q, r)` is false (never in a column the player has built in: houses are safe), no campfire within
   ZOMBIE_SPAWN_FIRE_CLEAR (8) of the floor centre at h + 1, and the body is free there; it stands at h + 1 facing the player ±90°.
2. Per zombie (list walked from the end): y < −16 → removed; horizontal distance to the player > ZOMBIE_DESPAWN_DIST (80) →
   removed (`despawned`); chunk not loaded → frozen (skipped); unstick.
3. **Daylight**: while `isDay`, every SUN_CHECK_S (0.25 s; the first check after night is immediate) `exposed` = not wet (inWater,
   or liquid at floor(y + 0.1) or floor(y − 0.5): a swimmer bobbing out of the surface) and `openSky(column, ceil(y + height))`.
   Exposed: `smoking` (the first frame reports `ignited`), `burn += dt`, and at ZOMBIE_BURN_S (4) it is removed (`burned`). Not
   exposed (shade, water, night): `smoking = false`, `burn` cools by dt. So a zombie in shade survives until it walks into light.
4. **AI** (`_think`), `canHop` as for pigs (§30: no carrier, carrying nobody — from the end of last frame):
   - Campfires are safe zones: the **zone** of a campfire is everything within ZOMBIE_FIRE_FEAR (4) of its floor centre, measured
     from a body's y + 1 (`nearestFire(x, y + 1, z, …)`; on the fire's own level a horizontal radius of √15 ≈ 3.87). Every
     FIRE_CHECK_S (0.2 s), while `hasCampfires()`, a zombie looks up the nearest fire within ZOMBIE_FIRE_FEAR + FIRE_WATCH (2) and
     remembers its floor centre in `fireX, fireY, fireZ` (fireX NaN: none; also NaN while `hasCampfires()` is false); when it is
     inside that fire's zone it turns straight away from it, mode `avoid` for AVOID_S (0.8 s) at chase speed; it stops early (idle)
     when, facing its heading, the way ahead is unsafe (below). Between checks it steers by the remembered fire (`_intoFire`,
     below), so a chaser walks along the edge of a zone instead of into it. Nobody inside a zone is struck (step 7).
   - **Chase** (`_canChase`): the player exists, is not flying, is at most ZOMBIE_CHASE_MAX_RISE (5) above the zombie's feet and
     within ZOMBIE_SIGHT (24, 3D). Entering chase moves the next groan to 0.2–0.8 s. Heading: straight at the player (kept when
     closer than 0.35 horizontally), or the detour heading while a detour runs. Whenever it would step (on the ground, heading within
     MOVE_CONE 1.2 rad of its yaw) and the way ahead is unsafe, a **detour** starts: `detourYaw = yaw + side·(π/3)(1 + rng)` for
     DETOUR_S + rng·DETOUR_RAND_S (0.5–1.1 s), always toward the zombie's own `side` (chosen at spawn), so repeated blocks walk it
     around an obstacle; pressing into a wall it cannot hop for STUCK_S (0.25 s) also starts one. A chaser in water swims straight
     at the player.
   - Otherwise in water: swim for the nearest bank exactly like a pig (`pigs.shoreYaw`, re-aimed every SWIM_REAIM_S, at most
     ZOMBIE_SHORE_SEARCHES (1) searches per update); else idle ↔ walk like a pig (idle 1–5 s, walk 1.5–5.5 s within ±π), a walking
     grounded zombie whose way ahead is unsafe stops (0.5–1.5 s) and turns away by 0.5–1.5π.
   - **Unsafe ahead** (`_safeAhead`, the cell 0.8 along the yaw, feet level fy = floor(y + 0.01)): water it would swim in
     (`isSwimWater`; wanderers only — a chaser wades in after you); a campfire on its next steps (`pigs.fireAhead`, the pig rule
     §30 step 3, skipped while `hasCampfires()` is false); a step deeper into the remembered fire's zone (`_intoFire`, skipped
     while `hasCampfires()` is false: the point 0.8 along the yaw is within ZOMBIE_FIRE_FEAR of (fireX, fireY, fireZ), measured
     from y + 1, and nearer to it than the zombie is; walking out of a zone or along its edge is fine); a solid cell unless
     `canHop` and fy + 1, fy + 2 are open (`pigs.isOpen`: a one-cell ledge with room for its height); a solid cell at fy + 1 over
     an open fy (too low); a drop of more than ZOMBIE_MAX_DROP (3) cells: no solid cell at fy − 1 … fy − (ZOMBIE_MAX_DROP + 1)
     (ground at fy − d is a drop of d − 1 cells; liquid met first counts as ground for a chaser only, and ends the search as
     unsafe for anyone else). So a zombie walks down a 3-cell drop and never off a 4-cell one.
5. **Move**: turn toward `targetYaw` at ZOMBIE_TURN_RATE (3.5 rad/s); step forward only when not idle, not hurt (stunned), not right
   under/over the player and within MOVE_CONE of the heading — `forward` ZOMBIE_CHASE_SPEED (0.82 × WALK_SPEED ≈ 3.5 m/s, the
   player walks 4.3) in chase / avoid, else 1 with `sneak` (1.31 m/s shamble); `jump = inWater || (moving && hitWall && canHop &&
   a one-cell ledge with two open cells on it straight ahead)`. `walkPhase` advances by 3.2 × distance (mod 2π) and settles to a
   multiple of π below 0.2 m/s.
6. **Campfire scorch**: a zombie (not flashing) whose feet cell floor(y + 0.05) is a CAMPFIRE is `hit` from the cell centre —
   `scorched`, or `knockedOut` (removed) when that was its last hit.
7. **Attack**: not hurt, `attackIn` ≤ 0, not in `avoid`, the player not riding this zombie (`player.carrier !== zombie`), within
   ZOMBIE_REACH (1.3) horizontally, heights overlapping (the player's feet more than ZOMBIE_REACH_OVERLAP 0.1 below the zombie's
   top, so a rider sunk a few mm into its head is never struck), and
   no solid cell at chest height (the mean feet + 1.2) at 1/3 and 2/3 of the way; then, while `hasCampfires()`, two live
   `nearestFire` look-ups (never the remembered fire): the player inside a zone refuses it (looked up once per update, at the first
   strike due), and the zombie inside a zone refuses it and starts `avoid` away from that fire (as in step 4) — so a strike needs
   both outside every tracked campfire's zone, and a player standing in a zone (on the fire's level: within 3.87 of it, the fire's
   cell and its three rings) is never struck. A refused strike keeps `attackIn` ≤ 0. A strike SETS the player's horizontal
   velocity to ZOMBIE_HIT_PUSH (6 m/s) straight away from the zombie, `vy = max(vy, ZOMBIE_HIT_LIFT 4)`, `onGround = false`;
   `attackIn = ZOMBIE_ATTACK_COOLDOWN_S` (1), `swing = SWING_S` (0.35 s, the renderer's lurch); reported in `attacks`. No damage in Creative; in Survival main deals
   ZOMBIE_DAMAGE (8) per strike (§45, §49) — zombies.js stays mode-agnostic and the push is unchanged.
   Zombies never attack pigs.
8. Groans: `groanIn` counts down; due → reported (`groans`), reset to 3–8 s while chasing, else 6–16 s.
`hit(zb, fromX, fromZ, power = 1)` (v0.9: the tool's power, §45; anything not a positive number counts 1): ignored (null) while
`hurt > 0`; `hits += power`; the ZOMBIE_HITS-th (4) hit removes it ('ko'); otherwise velocity
ZOMBIE_KNOCKBACK (6.5) away from the hitter, `vy ≥ ZOMBIE_KNOCK_LIFT` (4.5), `hurt = ZOMBIE_HURT_S` (0.45 s: red flash and stun,
`attackIn ≥ hurt`), detour cleared. `knock(zb, v)`: |v| ≥ ZOMBIE_KO_KNOCK (9 m/s) removes it ('ko') — a blast's §37 impulse
BLAST_IMPULSE·(1 − d/2R) reaches that within about the blast radius R (its BLAST_MIN_UP floor adds a little); weaker knocks add the
velocity and count as a hit (unless flashing), which can also be the knock-out.
### 39.2 Rendering
*Replaced by §61, §74 and §104 (the hex-faceted zombies); the API below stands.*
`createZombieRenderer(scene, atlasTexture, capacity = ZOMBIE_MAX)` → `{ sync(zombies), count(), dispose(), group }`. The model
faces −Z with its origin at the feet (matrix translate(x, y, z) · rotateY(yaw), like pigs) and is four hexagonal prisms from
`hexPrismGeometry(R, h, y0, { front, sides, top, bottom })` (corners at 60°·k from +X toward +Z, so side face 4 — normal −Z — is the
front; each side shows a whole atlas tile upright and unmirrored seen from outside, caps an inscribed hexagon; UV_INSET):
two feet (R FOOT_R 0.145, h 0.56, centres ±FOOT_X 0.152 — together as wide as the torso — hanging from the hip so they swing ±0.55
rad with sin(walkPhase) in opposite phase; `zombie_trousers` sides and top, `zombie_sole` below), a torso on the hips (R 0.3,
h 0.76, `zombie_shirt` all round; leaning −0.05 rad, −0.14 in a chase, plus a −0.32·sin(π·swing/SWING_S) lurch after an attack, and
swaying with the stride) and a head on the torso (R 0.28, h 0.58: the face tile `zombie_face` on the FRONT side only,
`zombie_head_side` on the other five and below, `zombie_scalp` on top; rolled by its own `tilt` and nodding with the stride);
0.56 + 0.76 + 0.58 = ZOMBIE_HEIGHT. Draw calls: three InstancedMeshes in group `zombies` — `zombie-feet` (2 per zombie),
`zombie-torso`, `zombie-head` (MeshLambertMaterial, map = the atlas, a faint self-light `emissive NIGHT_GLOW 0x8c8c8c ×
emissiveMap = the atlas` that keeps them readable at night) — and their twins `-hurt` (emissive 0xff2a2a × 1.6 through the
texture: zombies with `hurt > 0`) and `-burn` (colour 0x8a7c72 soot, emissive 0xff6a1a × 0.9 through the texture: `smoking`
zombies), so any number of zombies costs 3 draw calls (up to 9 while some flash or burn); meshes with no instances are hidden;
frustum culling off. Tiles (tiles.js recipes are normative; original art, alpha 255; atlas row 15, not block faces): 240
`zombie_face` (grey-green rotting skin, matted fringe, a stitched forehead scar, two dark eye sockets with a sickly yellow glint —
the right one droops — nostril holes, a crooked dark mouth with two pale teeth), 241 `zombie_head_side`, 242 `zombie_scalp`, 243
`zombie_shirt` (faded teal, two tears showing skin, a stain, a torn hem), 244 `zombie_trousers` (ragged brown, frayed hem, bare
ankle, battered dark shoe), 245 `zombie_sole`. Side faces are about twice as tall as wide, so features are drawn short and wide.
### 39.3 Integration
main: ONE `Zombies` for the session. `startLoading` clears it and sets `setEnabled(save?.zombies !== false)` (new worlds and saves
from before zombies: on); `buildSaveData` writes `zombies: zombies.enabled`; autosave also fires when `switchVersion` changed;
`quitToTitle` / `dispose` clear it. `stepZombies` runs right after `stepPigs`: `zombieWorld.player = player`, `isDay =
daynight.isDayTime(time)`, `update(dt, zombieWorld)` (getBlock / isLoaded / pullAt / hasCampfires shared with pigs; `nearestFire`
over the tracked `campfires.fires`; `isLoadedCell` = hasChunkAtCell, `groundHeight` = World.terrainHeightAt, `isNaturalGround`,
`columnEdited` = blackholes.columnHasEdits(world.edits, …)); an attack sets the HUD hurt flash to 1 (fading over HURT_FLASH_S 0.45 s
in renderFrame, `hud.setHurtFlash`) and plays `audio.playThud(1)`; at most one groan a frame within ZOMBIE_SOUND_RANGE (24, volume
`zombieVolume` = 1 − d/24); `ignited` → ONE playHiss a frame and `scorched` → ONE playZombieHurt a frame, each at
`loudestVolume(list, player)` (a crowd ignites on the same frame at dawn); `burned` / `knockedOut` → `zombieGone` (a puff: dust
grey-green for a knock-out, ash + smoke + sparks for a burn), which only raises `zombieDownVolume` to its `zombieVolume`: ONE
`playZombieDown(zombieDownVolume)` a frame, the loudest, played in `stepBlockPhysics` after the physics step like `knockSqueal`
(so punches, burns, black holes and blasts on one frame are one voice); smouldering zombies emit smoke (and now and then a spark)
every frame; zombies a black hole swallows (`blackHoles.swallowing(zb)`) are removed with a puff. `resolveBodies([player, pigs…, zombies…, lit barrels…])` (loaded
chunks only) and PhysicsHooks.bodies include them, so they push and are pushed, can be stood on and are lifted out of landing blocks.
PhysicsHooks.knock on a zombie → `zombies.knock` (a 'ko' puffs it away). `updateHit` ray-casts zombies after pigs, up to the pig's
or block's distance; a zombie in front takes the crosshair (target hint `Zombie · click: hit it`), lit barrels in front of it take
it from the zombie; `breakTargeted` hits it (`playZombieHurt`, or `zombieGone` on 'ko'). `placeSelected` refuses a solid block
that would intersect a zombie. `game.teleport` also `detachBody(player, zombies.list)`; `game.zombies` and the debug handle's
`zombies` expose the instance. Pause menu: `#pause-creatures.physics-row` (label "Creatures", below the Undo button) with
`#btn-zombies` ("Zombies: ON|OFF", class `off`, aria-pressed; `menus.setZombiesState(on)` after `showPause`); `onZombiesToggle`
flips the switch (off removes every zombie), click + toast. The CommandContext gets `zombies`.

## 40. `src/watcher.js` (PURE) and `src/watcherRenderer.js` (three) — the Hollow Watcher

Caelancraft's own legend (original: nothing about it borrows another game's character): a figure (WATCHER_HEIGHT 2.6) built
from the world's own cell shape — a floating stack of hollow hexagonal rings of weathered ash-grey stone with thin glowing cyan
cracks, a hex lantern for a head with two small cyan lights inside that shine through fog and darkness, and a wisp of dark smoke
trailing to the ground where legs would be (§40.4). It is a SIGHTING, not a creature: at most one exists, it is never a body (no
collisions, not in `resolveBodies`, not targetable), it never moves, never attacks and never writes a block while it is there — only
its head turns. The figure is never saved; the world keeps the per-world switch (`enabled`, §14 `watcher`) and the night of the last
natural sighting (`lastNight`, §14 `watcherNight`). Its tunables `WATCHER_*` live in watcher.js (exported; nothing else reads them).
```js
export function nightKey(time, day)          // t ≥ 0.75 → day, else day − 1: one key from dusk to the next dusk (main bumps day at midnight)
export function blocksSight(id)              // isOpaque(id) || isLeaves(id): air, water and glass let sight through
export function lineOfSight(getBlock, ex, ey, ez, tx, ty, tz)   // raycastHex(…, d − 0.35, blocksSight) === null (d ≤ 0.35 → true)
export function isDeepUnderground(world)     // eye y ≤ groundHeight(player column) + 1 − WATCHER_CAVE_DEPTH (8) and a solid cell above the eye
export function viewTangents(world, fovDeg = world.fov) → [tanH, tanV]   // tan of half the view: tanV = tan(fov / 2) (fov: fovDeg, else config FOV 70°),
                                             // tanH = tanV · aspect (world.aspect, else WATCHER_DEFAULT_ASPECT 16 / 9)
export function screenPos(world, x, y, z, out, fovDeg = world.fov) → boolean   // out = [sx, sy]: the point's camera-space x and y over its depth, divided by
                                             // tanH / tanV (|s| ≤ 1 on screen); false behind the eye (§40.1.2)
export function inView(world, x, y, z, margin = 0, fovDeg = world.fov) → boolean   // screenPos and |sx|, |sy| ≤ 1 − margin
export function surfaceFeetY(world, q, r) / caveFeetY(world, q, r, fy)   // standing spots (§40.1.2)
export function traceWritable(world, q, y, r) // y in range, loaded, no edit (hasEdit false), ≥ WATCHER_SPAWN_CLEAR (16) from `spawn`,
                                             // not in the player's body, not occupied()
export function planPillar / planDeadFire(world, x, y, z, rng), planUproot(world, x, y, z), planUprootAt(world, q, h, r) → WatcherTrace|null
export function planTrace(world, x, y, z, rng, kinds = TRACE_KINDS) → WatcherTrace|null   // TRACE_KINDS = ['pillar', 'deadfire', 'uprooted']
export class Watcher {
  constructor(rng = Math.random)
  figure: WatcherFigure|null; present; events   // events: the WatcherEvents object update() returns (reused)
  enabled; setEnabled(on) → changed?; switchVersion   // off removes the figure at once (no puff, no trace), nothing appears, summon refuses
  clear()                                      // a new world: no figure, no pending roll, no night used (the switch is kept)
  lastNight → number|null; setLastNight(n) → accepted?   // the night of the last natural sighting (saved: §40.4); n a whole number ≥ 0 or null
  sightingMode(world) → 'cave'|'night'|null    // null with no player or the head under water; 'cave' when isDeepUnderground; 'night' when !isDayTime
  findSpot(world, cave, { edgeMin?, edgeMax?, hiddenOk? }?) → { x, y, z, los }|null
  summon(world) → WatcherFigure|null; summonAt(world, q, y, r) → WatcherFigure|null   // kind 'summon', any time of day
  update(dt, world) → WatcherEvents
}
/** WatcherWorld = { getBlock, isLoadedCell(q, r), groundHeight(q, r) (World.terrainHeightAt), isNaturalGround(q, y, r), hasEdit(q, y, r)
 *    (without it no trace is made), occupied?(q, y, r) (a creature's body), player, eye: [x, y, z], look: [dx, dy, dz] (unit), yaw,
 *    fov? (the vertical FOV, degrees, a sighting must START inside), viewFov? (the camera's real vertical FOV now; fov when absent:
 *    the seen test, §40.2), aspect? (width / height), time, day, fogFar, spawn?: [x, z]|null }
 *  WatcherFigure = { x, y, z (feet: its cell centre), q, r, yaw (faces the player as it appears; never changes), headYaw, headPitch,
 *    kind: 'night'|'cave'|'summon', los, age, gaze, unseen, seen, wispIn }
 *  WatcherEvents = { appeared: WatcherFigure|null, vanished: { x, y, z, reason: 'gaze'|'near'|'unseen'|'dawn'|'unloaded', trace }|null, wisp }
 *  WatcherTrace = { kind, at: [q, y, r], writes: [q, y, r, id][] (main applies them in order) } */
```
### 40.1 Appearing
1. `update(dt, world)` (nothing for `dt ≤ 0` or no player): with a figure present it only runs §40.2. Otherwise, while `enabled`:
   `key = nightKey(time, day)`; a new key drops a pending roll. A remembered night AHEAD of `key` (the console's `time set` rewinds
   the hour but keeps the day; a bad save) becomes `key`: it counts as tonight — no second sighting in the night the player is in,
   and no block on the nights to come. Nothing more when `sightingMode` is null or `key` is the key of the
   last natural sighting (**at most one per in-game night**). Every WATCHER_CHECK_S (5 s) of such time one check: unless a roll is
   already pending, `rng() < WATCHER_CHECK_CHANCE` = 1 − (1 − WATCHER_NIGHT_CHANCE ⅓)^(5 / 300) ≈ 0.00673 makes one pending — so a
   night (DAY_LENGTH_SECONDS / 2 = 300 s, ~5 real minutes, 60 checks) brings a sighting with probability ⅓; a pending roll is placed
   by `findSpot(world, mode === 'cave')` at this and every later check of the night until a spot is found — a natural sighting
   **only ever starts on screen and in sight** (§40.1.2), so while there is none (walled in, a cave, looking at the ground) the roll
   stays pending instead of being spent on a figure nobody could see. Placing it records the key (`lastNight`), reports `appeared`
   and returns — **it never vanishes on the update it appears in**. The key is saved with the world (§40.4), so a reload in the
   same night brings no second sighting while the next night still can (main saves `time` and `day`, so the key is the same after
   a reload).
2. `findSpot(world, cave, { edgeMin = WATCHER_EDGE_MIN 0.4, edgeMax = WATCHER_EDGE_MAX 0.85, hiddenOk = false })`:
   `dMin = max(WATCHER_MIN_DIST 30, WATCHER_FOG_MIN 0.75 · fogFar)`, `dMax = WATCHER_FOG_MAX 0.95 · fogFar` (main's fogFar is
   `fogRangeForRenderDistance(rd).far`: 27.7 at rd 3 → no spot at all, 41.6 at rd 4, 83.1 at rd 7); none when dMin > dMax (or without
   player, eye or look). Up to WATCHER_PLACE_TRIES (24) columns: aim at yaw ± atan(u · tanH · cos(pitch)) with u = edgeMin … edgeMax
   — the point at the horizon u of the screen's half-width out from its middle (`viewTangents`; cos(pitch) = |look| in the
   horizontal plane): natural sightings toward the edge of the view, the corner of the eye (≈ 26°–47° aside in a 16:9 window at
   FOV 70°) — at a distance dMin … dMax, take that point's cell, which must be loaded with its
   centre within dMin … dMax horizontally; feet = `caveFeetY(…, floor(player y))` in a cave (the nearest level fy, fy + 1, fy − 1, …
   within WATCHER_CAVE_SPAN 8 with a standable floor — solid, not leaves, not liquid — and three AIR cells) else `surfaceFeetY` (the
   highest standable cell from groundHeight + 8 down to groundHeight − 6, and only if three AIR cells stand on it); 3D distance ≥ 30;
   and **on screen**: its feet (x, y, z) and the top of its head (y + WATCHER_HEIGHT) both `inView(…, WATCHER_VIEW_MARGIN 0.1)` —
   inside the camera's view (screenPos: the eye, `look`, no roll, as main's camera is rotated (pitch, yaw, 0) 'YXZ'; `fov` and
   `aspect` from WatcherWorld, config FOV 70° and 16 : 9 when absent) shrunk by 10 % of its half-width and half-height, so the
   vertical counts too (looking at the ground the horizon is off screen: no spot). The first such spot with line of sight (eye → its
   eyes at WATCHER_EYE_Y 2.38, or its centre at 1.3) wins; none in sight → null — natural sightings never fall back to a hidden spot
   (play-test: underground nearly every sighting appeared where it could not be seen and went 30 s later, using up the night). Only
   `hiddenOk` (summon) takes the first in-view spot without line of sight (`los: false`). It faces the player (`yaw = headYaw`
   toward the player).
3. `summon(world)` (a testing command): enabled, none present, a player → `findSpot(world, isDeepUnderground(world), { edgeMin:
   tan(WATCHER_SUMMON_SIDE_MIN 8°) / tanH, edgeMax: tan(WATCHER_SUMMON_SIDE_MAX 25°) / tanH (both at most 1 − WATCHER_VIEW_MARGIN),
   hiddenOk: true })`: 8°–25° aside on screen (plainly in view, never dead centre), and on screen like a natural one. A spot in
   sight is preferred; only when there is none (walled in, a cave) it stands hidden in the view (`los: false`; the console says
   "(out of sight)"; it goes after WATCHER_UNSEEN_S like any sighting nobody sees), so it can still be tried anywhere. Nothing in
   view (the horizon off screen, a fog far too short) → null. It does NOT use up the night's natural sighting. `summonAt(world, q,
   y, r)`: feet at (hexToWorld(q, r), y), wherever that is (`los` says whether it is in sight).
### 40.2 While it is there, and vanishing (the order of checks per update)
`age += dt`; its chunk unloaded → gone (`unloaded`: no puff, no trace); the player within WATCHER_NEAR_VANISH (20, 3D feet to feet) →
`near`; a `night` sighting once `isDayTime` (and the player is not deep underground) → `dawn`. Seen: it is ON SCREEN (`seen`) when
its centre (y + 1.3) or its eyes (y + WATCHER_EYE_Y) is `inView` (margin 0, fovDeg = `viewFov` — the camera's real view now, wider
while sprinting, and its window — not a cone,
so 48° aside is on screen in a 16:9 window and 40° above the view's middle is not) with line of sight to that point (rays only for a
point on screen); `cos` of the angle between `look` and eye → its centre inside WATCHER_GAZE_CONE (6°) with line of sight to its
CENTRE: the player is looking straight at it: `gaze += dt` (else `gaze = 0`), and at
WATCHER_GAZE_S (0.4 s) → `gaze`. `unseen` = seconds since it was last on screen; at WATCHER_UNSEEN_S (30 s) → `unseen`. Then its head
turns toward the player at WATCHER_HEAD_TURN_RATE (0.6 rad/s), at most WATCHER_HEAD_MAX_TURN (1.3 rad) from the body's yaw, and tilts
toward the player's eye (±WATCHER_HEAD_MAX_PITCH 0.35) at the same rate; every WATCHER_WISP_MIN_S … MAX_S (1.2–3.6 s) `wisp` is
reported. It never changes x, y, z or yaw, never touches the player and has no way to write a block. Vanishing reports
`{ x, y, z, reason, trace }` where trace = `rng() < WATCHER_TRACE_CHANCE (0.35) ? planTrace(world, x, y, z, rng) : null` (never for
`unloaded`).
### 40.3 Traces (`planTrace`: a random kind first, then the others in random order — Fisher–Yates over `kinds` — the first that fits)
Plain world edits, applied by main in order with `World.setBlock` (so they are saved and trigger block physics like any external
write; they are not physics events and `undo` does not take them back). **A trace only ever changes untouched natural terrain and
natural trees** (play-test: an uprooting turned a player's block under a root into dirt — deleting a Rune Block — and pillars filled
player-dug shafts): every cell it writes and every cell it relies on has no edit (`hasEdit` false; `isNaturalGround` cells are
unedited by definition), so a placed block, a dug hole or shaft (edited AIR), a Rune Block or anything else the player made is never
written, filled or stood on. Every written cell passes `traceWritable` (so also never the player's cell, never a creature's, never
within 16 of spawn) and none has a liquid among its 8 neighbours. Each kind is laid out so it cannot bring anything else down:
- `pillar`: WATCHER_PILLAR_MIN … MAX (4–6, from rng) OBSIDIAN cells stacked on natural ground, bottom first, every one AIR before.
  The column: the figure's own cell, then the rings 1 … WATCHER_TRACE_NEAR (3) around it (each ring walked from a random cell), each
  with its ground = the highest `isNaturalGround` cell from floor(y) + 1 down to floor(y) − 4, kept when UNTOUCHED AIR (no edit)
  stands on it — the floor of a hole or shaft the player dug is not open ground, and every obsidian cell is untouched AIR. `at` = the
  bottom obsidian cell. Nothing is removed, so nothing can fall.
- `deadfire` (a dead campfire, never a lit CAMPFIRE): in the first such column with ground g ≥ 1 whose g + 1, g + 2 are untouched
  AIR and g − 1 standable and unedited (the ash never rests on a player's block), and whose six neighbours all have natural ground at
  exactly g with untouched AIR at g + 1 and g + 2 (never in a pit the player dug): COBBLESTONE on the six neighbours at g + 1 (faces
  0..5), then the centre floor (q, g, r) → GRAVEL (cold ash; it rests on a solid cell, so it never falls). `at` = [q, g, r]; the
  centre cell above stays empty.
- `uprooted`: the nearest (horizontal distance to the trunk centre ≤ WATCHER_TREE_RANGE 8; ties by q, r) column whose cell over
  `groundHeight` h is a log for which `planUprootAt(world, q, h, r)` holds: h ≥ 1, natural ground at h, a single trunk of
  WATCHER_TRUNK_MIN … MAX (3–8) unedited logs from h + 1 crowned by leaves; against every trunk cell AND the root only natural
  ground, leaves or non-solid cells (no build hangs on it or is set into the ground beside its root, no other trunk touches it —
  else this tree is skipped), no liquid; the cell under the root standable, unedited natural ground. **An edited root or cell under
  it skips the whole tree** (not just the dirt write): with a player's block under the root — a Rune Block, a tunnel's ceiling — the
  hole alone would still open onto it and the tree no longer stands on untouched ground; another tree or kind is taken instead.
  Its leaves: unedited leaves in columns within WATCHER_LEAF_RADIUS (2) of the trunk from the top log − 1 to + 3, except
  those with another UNEDITED log (any y within ±3) in a column at a hex distance ≤ their own distance from the trunk (shared or
  nearer leaves stay with that natural tree; a log the player placed, or one felled onto the canopy, keeps none — it holds nothing
  up; the player's own leaves stay too); the whole canopy must be loaded and writable; no edited cell that it leaves rests on one it
  removes (the player's gravel on a leaf would fall — the tree is skipped); and the leaf decay block physics runs on the removed logs
  afterwards (§36.6.1 — mirrored on the world as the trace leaves it: clusters of leaves next to the logs, through leaves, that touch
  no unloaded cell and no load-bearing cell other than one resting on leaves) must find nothing but AIR or leaves on any natural leaf
  that would decay — else the tree is skipped (a review found player blocks on such leaves falling 6 cells). Writes: the leaves top
  down → AIR, the logs top down → AIR, the root (q, h, r) → AIR and (q, h − 1, r) → DIRT unless it already is: a hole over dirt
  where the tree stood. `at` = [q, h, r].
  Logs and the root are removed together in one frame, so the support search finds nothing floating (§36.2) and no tree topples.
### 40.4 Rendering and integration
*Amended by §104: the figure is built from the kit and paints its own stone (watcherModel.js); the tiles 250–252 stay
painted, unused, and `atlasTexture` is ignored. Its parts, names, sizes, motion, lights and pre-warm below stand.*
`createWatcherRenderer(scene, atlasTexture)` → `{ sync(figure|null, camX, camY, camZ, time), visible(), prewarm(webgl, camera),
warmPending(), dispose(), group, head, rings, lantern, core, smoke, eyes, glows }`: ONE group `watcher` of 12 parts (10 meshes, 2
sprites — it is one figure, so a handful of draw calls), hidden when `figure` is null; origin at the feet (the cell floor),
translate(x, y, z) · rotateY(yaw), facing −Z like the zombies. Built from the world's cell shape and hollow; nothing humanoid (no
legs, arms or face). `time` (s; main passes fxTime) drives the rings, the smoke and the pulse.
- Body: RING_COUNT 5 open hex rings `watcher-ring-0..4` — thin-walled hex bands (outer circumradius RING_R = [0.19, 0.26, 0.3, 0.26,
  0.2], widest in the middle; wall RING_WALL 0.035 across the flats; height RING_H 0.12; nothing across the middle), pointy-top like
  the cells at rest (corner 0 at −30°) — floating with RING_GAP 0.14 open between them: ring i's underside at `ringBaseY(i)` =
  RING_BASE_Y 0.72 + i·(RING_H + RING_GAP) + RING_BOB 0.02 · sin(2πt / RING_BOB_S 5.5 − RING_BOB_STEP 1.1 · i), turned
  RING_PHASE[i] + RING_SPIN[i]·t about its axis (RING_PHASE [0, 0.33, 0.12, 0.47, 0.21], RING_SPIN [0.045, −0.03, 0.02, −0.035,
  0.05] rad/s: each its own slow way). WATCHER_CENTRE_Y 1.3 falls on the middle ring.
- Head: the pivot `watcher-head-pivot` at HEAD_Y = RING_BASE_Y + 5·RING_H + 4·RING_GAP + NECK_GAP 0.16 = 2.04 (rotation 'YXZ' =
  (headPitch, headYaw − yaw, 0)) holds a hex LANTERN, LANTERN_H 0.56 tall (HEAD_Y + LANTERN_H = WATCHER_HEIGHT), flat front (corner 0
  on +X, so side 4 faces −Z): `watcher-lantern`, a heavier rim top and bottom (R LANTERN_R 0.22, wall LANTERN_WALL 0.05, height
  LANTERN_RIM_H 0.07) and six slim corner posts (hex prisms R POST_R 0.017) on the rims' middle line, its sides open; inside,
  `watcher-core`, the dim inner glow (hex prism R CORE_R 0.075, pivot y CORE_Y 0.24 … + CORE_H 0.2; MeshBasicMaterial CORE_COLOR
  0x0f4c55, opacity CORE_OPACITY 0.55 · (1 + 0.5 · CRACK_PULSE · the pulse), normal blending, depthWrite false, fogged — a faint teal
  light at night, a muted crystal by day); in front of the core, inside the front window, the two lights `watcher-eye-l/r`: small
  pointy-top hexagons (CircleGeometry(EYE_R 0.021, 6, π/2)) at (±EYE_X 0.045, WATCHER_EYE_Y, EYE_Z −0.14),
  `MeshBasicMaterial({ color: EYE_COLOR 0x7ff8ff, fog: false })` — unlit and fog-free, so they stay bright through fog and darkness:
  the only bright features — and a Sprite each (`watcher-glow-l/r`: a 32×32 DataTexture radial glow, `color GLOW_COLOR 0x39d8f0,
  fog: false, depthWrite: false, Additive`) scaled `max(GLOW_MIN 0.16, distance · GLOW_PER_M 0.012)` m (about six pixels at 720p,
  however far), its opacity breathing 0.9 ± 0.1. Intended: at sighting distances (30–80 m; it is gone within WATCHER_NEAR_VANISH 20 m)
  the two glows overlap (glow width / light spacing = d / 7.5 ≥ 4), so a player sees ONE cyan point at the top of a faint column;
  the two lights only separate up close (summonAt at a few metres, screenshots).
- Smoke: `watcher-smoke`, three stacked hex tubes under the lowest ring (SMOKE: y 0.46…0.7, 0.24…0.44, 0.02…0.22 above the feet;
  radius 0.11 → 0.025 and vertex alpha 0.4 → 0.04 shrinking toward the ground), watcher_smoke texels, MeshBasicMaterial(map,
  vertexColors with alpha, transparent, depthWrite false, DoubleSide, forceSinglePass), turning SMOKE_SPIN 0.3 rad/s.
- Stone: the rings and the lantern share ONE MeshLambertMaterial(map = the atlas, vertexColors = a shade per face: 1 outer walls,
  0.9 tops, 0.72 undersides, 0.5 inner walls, so the hollow reads; emissive white × emissiveMap = a clone of the atlas — same Source,
  so one GPU texture — with offset (TILE_UV, 0): every stone texel's glow is read from the tile to its right, watcher_cracks),
  emissiveIntensity CRACK_GLOW 0.75 · (1 + CRACK_PULSE 0.35 · sin(2πt / CRACK_PULSE_S 6.5)) — the cracks pulse slowly. Untextured
  (tests): colour 0x8b8984, no emission. Every face shows a window of its tile, FACE_PX 12 pixels along its longer side and as many
  along the other as keep the texels square, placed (and mirrored) by a per-face seed, so the cracks fall differently on each face.
Tiles (tiles.js recipes are normative; original art, alpha 255; atlas row 15, not block faces): 250 `watcher_stone` (weathered
ash-grey stone 0x8a8884, mottled and porous, with two short thin cracks as dark teal-grey grooves), 251 `watcher_cracks` (its glow
mask, so it must sit right of 250 in the same row: the same stone at 0.4 of its brightness — a faint self-light, so by night the
figure reads as pale stone, never a black shape — with the same crack pixels bright cyan 0x5ae6f0), 252 `watcher_smoke` (dark
neutral soot with lighter wisps rising).
`prewarm(webgl, camera)` pays every Watcher shader cost while the game loads, not on the frame of the first sighting: it compiles
the group against the real scene (`compileAsync(group, camera, scene)` when present, else `compile`) — the scene's lights are part
of every program's key, so it must run once every light exists — and makes every part (rings, smoke, lantern, core, lights, glow
sprites) draw ONCE in the next rendered frame, because ANGLE/D3D11 only finishes a program on its first draw: the group is shown as
a speck (scale WARM_SCALE 1e-6 at y WARM_Y −10 000) with frustum culling off until each part's `onAfterRender` has fired. `sync(null)`
keeps the speck meanwhile; a figure shown before then takes its place (its own first draw is the warm-up); afterwards the group is
hidden at full size with normal culling and stays so. `warmPending()` counts the parts still owing that draw. Never throws.
`dispose()` frees its geometries, materials, the glow texture and the crack-map clone (never the shared atlas).
main: ONE `Watcher()` for the session and a persistent `watcherWorld` (getBlock, isLoadedCell = hasChunkAtCell, groundHeight =
terrainHeightAt, isNaturalGround, hasEdit, `occupied` = a pig's or zombie's body intersects the cell); `refreshWatcherWorld()` sets
player, eye (player.y + getEyeHeight), look = `lookDirection(controls.yaw, controls.pitch)` (written in place), yaw, fov = `min(fov,
FOV)` (the eased camera FOV, never wider than the walking one: a spot found while sprinting at SPRINT_FOV stays on screen when the
sprint ends), viewFov = the eased camera FOV itself (what is on screen now, for the seen test), aspect = the camera's (`renderer.three.camera.aspect`, kept by `resize`), time, day and fogFar =
`fogRangeForRenderDistance(world.renderDistance).far` (the NORMAL fog: no sighting starts while the head is under water). `startLoading`
calls `watcher.clear()`, `setEnabled(save?.watcher !== false)`, `setLastNight(save?.watcherNight ?? null)` (absent — an older save —
means none; storage has already validated it) and stores `spawn` = world.findSpawn()'s (x, z); `buildSaveData` writes `watcher:
watcher.enabled` and `watcherNight: watcher.lastNight` (left out when null); autosave also fires when its `switchVersion` or its
`lastNight` changed since the last save (so a sighting is on disk soon even without a page-leave save); `quitToTitle` / `dispose`
clear it.
main creates the renderer with the others and calls `watcherRenderer.prewarm` after the campfire, falling-block and particle
renderers exist (after their prewarms): the campfire and explosion PointLights must be in the scene when it compiles.
`stepWatcher(dt)` runs after `stepZombies`: `update(dt, refreshWatcherWorld())`; `wisp` → 2 'smoke' particles (ash grey [0.11,
0.11, 0.12], spread 0.15, speed × 0.4) from its smoke wisp, 0.1–0.7 above its feet; `vanished` (not `unloaded`) → the puff: a column
of dark 'smoke' — 8 particles ([0.07, 0.07, 0.08], spread 0.4, speed × 1.2) every 0.45 from 0.3 above its feet up to WATCHER_HEIGHT —
plus 18 falling ash-grey 'dust' motes ([0.42, 0.42, 0.41]) at its middle, `audio.playWatcherVanish(max(0.4, 1 − d / 100))` (d = its distance from the player), then
`trace.writes` through `world.setBlock` in order. The CommandContext gets `watcher` and a `watcherWorld` getter (refreshes first);
`game.watcher` and the debug handle's `watcher` expose the instance. There is no pause-menu toggle (console `watcher on|off`).

## 41. Save slots — `src/storage.js` (PURE), the Worlds panel in `src/menus.js` and `index.html`, wiring in `src/main.js`

Up to SAVE_SLOTS (6) worlds side by side in the browser's localStorage. Each slot is ONE serializeSave document (§14) under its own
key; its `meta` carries the name and times, so the document alone is the truth. A small index key only caches what the Worlds screen
lists and is never trusted blindly. Every function takes the storage last (default `globalThis.localStorage`), never throws, and the
only clock is a `now` argument (default `Date.now()`).
```js
export const SAVE_SLOTS, MAX_WORLD_NAME_CHARS, STORAGE_QUOTA_ESTIMATE   // re-exported from config (6, 24, 5 × 1024 × 1024 characters)
export const LEGACY_SAVE_KEY = SAVE_KEY;          // 'caelancraft:v2:save', the single save of the versions before slots
export const SLOT_KEY_PREFIX = 'caelancraft:v2:slot:';   export function slotKey(n)  // 'caelancraft:v2:slot:1' … ':6'
export const SLOT_INDEX_KEY = 'caelancraft:v2:slots';    export const SLOT_INDEX_VERSION = 1;
export const MIGRATED_WORLD_NAME = 'My World';  export const COPY_SUFFIX = ' (copy)';
export function isSlot(n)                         // integer 1..SAVE_SLOTS
export function copyWorldName(name)               // "<name> (copy)", the name shortened first so the result keeps ≤ MAX_WORLD_NAME_CHARS
export function textHash(text)                    // 32-bit FNV-1a over the UTF-16 code units (uint32)
export function isQuotaError(err)                 // name QuotaExceededError | NS_ERROR_DOM_QUOTA_REACHED, or code 22 | 1014
export function listSlots(storage, { repair = true } = {})   // → SlotInfo[SAVE_SLOTS] in slot order
export function loadSlot(slot, storage)           // → SaveData|null; the result always has meta { name, createdAt, lastPlayed } (fallbacks below)
export function saveSlot(slot, data, storage)     // → SlotResult { ok, bytes } | { ok: false, reason: 'invalid'|'unavailable'|'quota'|'error' }
export function deleteSlot(slot, storage)         // → boolean: the slot is empty afterwards
export function renameSlot(slot, name, storage)   // → { ok, name, bytes } | { ok: false, reason: 'invalid'|'empty'|'damaged'|'quota'|'error'|… }
export function duplicateSlot(slot, storage, now) // → { ok, slot, name, bytes } | { ok: false, reason: …|'full' }
export function firstEmptySlot(storage)           // → 1..SAVE_SLOTS, 0 when none (a damaged slot is not empty)
export function migrateLegacySave(storage, now)   // → { status, slot?, reason?, legacyKept? } (§41.3)
export function storageUsage(slots)               // → { used: Σ slot bytes, quota: STORAGE_QUOTA_ESTIMATE, fraction: min(1, used / quota) }
/** SlotInfo = { slot, status: 'empty'|'world'|'damaged', name ('' unless world), seed (null unless world), createdAt, lastPlayed (ms, 0 =
 *   unknown), bytes (stored characters, 0 when empty), legacy (slot 1 still read from LEGACY_SAVE_KEY) } */
```

### 41.1 Slots, names and the index
1. A slot is EMPTY when its key is absent or ''; DAMAGED when it holds text that `deserializeSave` rejects (unparsable, wrong version,
   missing fields — e.g. a v1 cube save or a half-written blob); otherwise a WORLD. A damaged slot is never read, written over, renamed or
   copied: the Worlds panel offers only Delete. Names: `normalizeWorldName(raw, slot)` = `cleanWorldName(raw)` (§14) or, when that is
   empty, `defaultWorldName(slot)` "World N"; duplicates are allowed. A document without a name lists as "World N" — or MIGRATED_WORLD_NAME
   while it is still the legacy save (§41.3).
2. Index `SLOT_INDEX_KEY` = `{ "version": 1, "slots": [entry|null × SAVE_SLOTS] }`, entry `{ name, seed, createdAt, lastPlayed, bytes,
   hash }` or `{ damaged: true, bytes, hash }` (bytes = the slot text's length, hash = textHash of it). `listSlots` uses an entry ONLY when
   it is well-formed and both `bytes` and `hash` match the slot's current text; otherwise (missing / corrupt / foreign-version index, ghost
   entries for empty slots, a slot changed behind its back) the slot's document is parsed and the entry rebuilt. With `repair` the rebuilt
   index is written back when it differs (best effort; never when the index is absent and every slot empty); `repair: false` (?nosave)
   writes nothing. Writers refresh their slot's entry after a successful write (best effort: a failed index write only means a rebuild).
   **v0.9 (adjudicated, C's CONTRACT-ISSUE):** a cached `{ damaged: true }` entry is NOT trusted even when bytes and hash match — the
   slot is parsed again. A v0.8 tab lists a version-3 (Survival) world as damaged in the shared index, and trusting that would offer a
   good world for deletion only. **v0.9 play-test fix:** the entry WRITTEN for a version-3 document (`isVersionThree`: `gen ≥ 2` or
   `survival` present) is itself `{ damaged: true, bytes, hash }` (`indexEntryOf`), from `saveSlot`, `renameSlot`, `duplicateSlot`,
   the legacy move and a `listSlots` repair alike — never the rich entry, which v0.8 would trust and list as a normal world (its
   `?autoplay` boot then saved a fresh generation-1 world over the Survival save). This client lists such a slot by parsing it (one
   `JSON.parse` per version-3 slot per Worlds-screen render); a version-2 document keeps its rich entry byte for byte.

### 41.2 Writing (never lose the previous save)
`saveSlot` serialises first (a TypeError → 'invalid', nothing touched), writes the whole document with ONE `setItem` (Web Storage leaves
a key untouched when setItem throws, so a full storage keeps the old save byte for byte), then reads it back: a write that threw but
changed the key anyway, or stuck as something else, is put back to the previous text (or removed when there was none) and reported
('quota' for a quota error, else 'error'). No temporary second copy is written — it would need room for the save twice. `renameSlot`
rewrites the document with `meta.name` replaced (content and times unchanged); `duplicateSlot` writes into `firstEmptySlot` with `meta
{ name: copyWorldName(src name), createdAt: now, lastPlayed: src lastPlayed ?? now }` and writes nothing when there is no empty slot
('full') or no room ('quota').

### 41.3 Moving the old single save (`migrateLegacySave`; main calls it at boot unless ?nosave)
1. Nothing under LEGACY_SAVE_KEY → 'none'. A slot already holding the same world (`meta` aside; or the identical text) → an earlier run
   copied it but could not remove the legacy key: remove it now → 'migrated' (no second copy).
2. Target = slot 1 when its key is empty, else the first empty slot; none → 'no-room' (legacy key untouched). A loadable save is written
   with `meta` (its own fields, else name MIGRATED_WORLD_NAME "My World" and both times `now`); a damaged one VERBATIM (it then lists as
   damaged; the player decides).
3. The legacy key is removed ONLY after the copy was written and read back identical → 'migrated' (`legacyKept: true` when the removal
   failed; finished on the next boot by 1). A copy that throws → 'deferred' (`reason`; any partial copy removed, legacy untouched); one
   that reads back different → 'failed' ('verify'; the copy removed, legacy untouched).
4. While slot 1's own key is empty and the legacy key holds text, SLOT 1 IS THE LEGACY SAVE: listSlots / loadSlot / saveSlot / renameSlot /
   deleteSlot / duplicateSlot read and write LEGACY_SAVE_KEY in place (`SlotInfo.legacy = true`). That keeps a save too big to exist twice
   (e.g. > half the quota: 'deferred' with 'quota') playable and saveable; the move is retried on every boot. A legacy save that appears
   after the move (an old tab saving on close) becomes another world in the first empty slot, never merged into slot 1.

### 41.4 The Worlds panel (title screen: `index.html`, `menus.js`, `styles.css`)
`#title-screen` = logo, splash, `.title-main` (flex row, wraps) = `#worlds-panel.worlds-panel` (min(640px, 100%) wide: `.worlds-head`
"Worlds" + `#worlds-count` "N of 6 slots used", `ol#worlds-list`, `.usage-row` "Storage" + `#usage-bar` (role meter) / `#usage-fill`
(class `warn` from 75 %, `full` from 90 %) + `#usage-text` usageLabel "1.1 MB of ~5 MB (23%)", `#worlds-message` status line, red with
class `error`) beside `#title-controls`; at 1280×720 both fit side by side without scrolling, narrower windows stack them and scroll.
Rows `li.world-slot.<status>[.latest][.editing][data-slot]` (min-height 50px; `.latest` = latestSlot, the most recently played):
`.slot-num`, `.slot-body` (`.slot-name`: the name / "Empty" / "Damaged world"; `.slot-detail`: slotDetailText "Seed 77 · played
yesterday · 1.1 MB", "Can't be read · 2 KB", "No world yet"; formatLastPlayed: just now / N minutes|hours ago / yesterday / N days|
months|years ago, '' when unknown) and `.slot-actions`: world → Play, Rename, Duplicate (only while an empty slot exists), Delete;
damaged → Delete; empty → New World. Under `readOnly` Rename / Duplicate / Delete are disabled. Buttons carry `data-action` /
`data-slot` (one delegated listener) and an aria-label naming the world.
New World and Rename replace the row's text and buttons with an inline `form.slot-form`: `#world-name-input` (maxlength 24; New World
prefilled "World N", Rename the current name; focused and selected), for New World also `#seed-input` (placeholder "random", prefilled
from ?seed), then Create / Save (submit, Enter) and Cancel (Esc). One form at a time. Delete opens `#confirm-dialog` (z 60, role
alertdialog): deleteConfirmText — `Delete “<name>”?` / `Slot N · seed S. This cannot be undone.` (damaged: `Delete the damaged world
in slot N?`) — with Delete (`#confirm-yes`, fires onDeleteWorld) and Cancel (`#confirm-no`, focused; Esc and a click on the backdrop
cancel and give the focus back; Tab stays on the two buttons). Keyboard: every control is a real button / input; ArrowUp / ArrowDown
move between rows (same button position), ArrowLeft / ArrowRight along a row; showTitle focuses `focusSlot`'s row, else the last played
world's Play, else the first New World. `#splash-text` has `pointer-events: none` (it can sit over the panel in narrow windows).

## 42. Survival mode (v0.9) — the switch, generation 2, the save fields, and Creative's guarantees

Design and rationale: `docs/DESIGN-survival.md` (its §13 Decisions and §14 Handbook win over its earlier text); this section and
§43–§49 are the normative summary as merged. **Creative and every existing world keep working exactly as before.**
- **SV / S.** "In Survival" (SV) = `survival.inSurvival` (mode `'survival'`, dead or alive): it drives every UI and input branch.
  "Survival active" (S) = `survival.active` (in Survival and not dead): it gates the vitals, the craft lanes, fire spots and fuel,
  regrowth, spoilage and pig repopulation. Nothing survival steps otherwise, and nothing catches up on a backlog (pitfall 28).
  The stat stored as `satiation` is shown as **Nourishment** everywhere; the key stays `satiation`.
- **The switch.** Pause menu `[ Creative | Survival ]` (`#btn-mode`, §48), console `mode creative|survival` (console only, §49),
  URL `?mode=` (first world only, with `?autoplay`/`?smoke`, §49). Every one calls main's `requestMode(mode)`, which only sets
  `pendingModeSwitch`; main applies it at the top of the next frame while PLAYING, PAUSED, CONSOLE or EDITOR (an open console or
  editor is closed first). Never switched inside a command, a hook or a step (pitfall 31). The death screen is modal: no switch
  while dead.
- **Creative → Survival** (`survival.setMode`): a generation-1 world is upgraded first (below). Without a survival state one begins
  (§45 new values; an empty pack plus the Handbook in slot 8, §43) with the chat line `SURVIVAL_INTRO` (shown INTRO_LINE_MS 20 s, not
  CHAT_LINE_MS: it is the only pointer to the Handbook) (+ `HANDBOOK_INTRO` when the
  Handbook was given; in DESERT, SNOWY, MOUNTAINS, SNOWY_PEAKS also "This land is harsh: green land lies near q Q, r R." from
  `world.findSurvivalSpawn()`); with one, it comes back exactly as left. Flight off, `fallGrace` set (`landSpeed` zeroed), the HUD swaps
  to the hex hotbar and the vitals, Undo is disabled (§33.8).
  **Survival → Creative**: the survival state (vitals, pack, wear, fire spots and fuel, Sleeping Hide) is frozen and kept in the save;
  the creative `hotbar` comes back unchanged. No item ever moves between the two inventories (pitfall 30). The world is shared.
- **Generation 2** (§47). `gen` save field: absent = 1 (today's terrain, byte for byte); `gen: 2` adds the survival resources. New
  worlds: the New World form's checkbox "Survival resources (wild plants, ponds, copper and tin)", checked by default → GEN_LATEST
  (2), unchecked → 1 (`main.loadingGen`). Old worlds stay generation 1 until first switched to Survival: the pause menu asks
  (`menus.confirm(UPGRADE_CONFIRM)`: "Bring survival resources into this world?" / "Copper, tin, clay, wild plants, ponds and new
  trees will appear wherever the land is untouched — near your builds too. This cannot be undone." / `Bring them` / `Cancel`; after the
  await it continues only if still PAUSED in the same world); the console does not ask. The upgrade, exactly:
  `data = buildSaveData(); data.gen = GEN_LATEST; data.mode = 'survival'; data.player.flying = false; if (!nosave) saveSlot(currentSlot,
  data); startLoading(world.seed, data)` — gen and mode reach the store together — then the chat line "Survival resources have come
  to this world." A save with `mode: 'survival'` and no `gen ≥ 2` (hand-edited) loads in Creative with the warning
  `mode: survival needs generation 2; loaded in Creative` (storage.js and `main.loadingMode` both apply it).
- **Save fields** (§14), after `watcherNight`, before `meta`, in this order: `gen` (integer ≥ 2 only), `mode` (only once the world has a
  survival state), `survival` (§45 vitals + `pack`, `wear` + `fires`, §46), `containers` (§43, only when non-empty). **Version 3**
  exactly when `gen ≥ 2` or `survival` is present, else 2 — so an older client shows such a slot as damaged (never overwritten)
  instead of silently regenerating gen-1 terrain under gen-2 edits; its slot-index entry is written in the damaged form too (§41.1),
  so a v0.8 tab sharing the index also lists it as damaged, and **a Creative world that never entered Survival serialises
  byte-identically to before, still version 2** (tested). `main.survivalSaveFields({ gen, survival, pack, fireSlots, containers })`
  builds the four fields.

## 43. Items, the pack and containers — `src/items.js`, `src/inventory.js`, `src/containers.js` (PURE)

```js
// items.js (imports blocks only; deep-frozen; Map lookups, so '__proto__' is just unknown; throws at import on a duplicate key or name)
export const TIER /* {HAND 0, STONE 1, FLINT 2, COPPER 3, BRONZE 4, IRON 5, STEEL 6} */, TIER_NAMES, TIER_SPEED /* §99: [1,2.2,4.4,6.4,9,12.5,17] */,
  TOOL_TYPES, WEAR_SLOT_NAMES /* ['head','body','feet'] */, TAGS /* log, planks, fuel (coal then charcoal), tinder, knapstone, sand */;
export const ITEMS, ITEM_KEYS   // display order: tools, materials, food, heal, wear, then blocks in PICKER_ORDER order
export function getItem(key), isItemKey(key), stackSize(key) /* 0 unknown */, maxDurability(key) /* 0 none */, itemForBlock(id),
  blockForItem(key) /* −1 */, hasTag(key, tag), itemName(key, n?) /* '?'; n === 1 → SINGULAR_NAMES ("Honeyberry") */,
  resolveItem(token) /* {key}|{error} */
/** ItemDef = { key, name, kind: 'block'|'material'|'food'|'heal'|'wear'|'tool', stack, block?, tool?: {type, tier, durability, power},
 *   food?: {satiation, hydration, sick (fraction), useS, temp?, returns?, spoilS?}, heal?: {hp, rate, useS},
 *   wear?: {slot, insulation, sunShade}, tags? }   ItemStack = { k, n ≥ 1, d? (durability left; absent = new) } */
```
Every placeable block except WATER has a block item (key = block name, stack 64); `honeyberry_bush` / `prickly_pear` place their
picked (`_BARE`) block, and both variants map back to the ripe item (a transplant must regrow). LOOSE_STONES, FALLEN_BRANCHES,
FIRE_PIT and REMAINS have no item. Tools have stack 1 and never stack; two stacks merge with the same `k`, no `d`, within the stack
size. The full registry is DESIGN-survival §5.1 (tested item by item).
**The Pack** (`new Pack()`): `slots` (PACK_SLOTS 27; 0–8 the hotbar = HOTBAR_SIZE) and `wear` (3: head, body, feet); `version` bumps on
every change (`touch()` after an in-place change). `add(stack)` merges into same-key stacks 0 → 26, then fills empties 0 → 26, returns
the overflow (main: "Pack full: 2 Rock left behind", once per 2 s); `addAll`. PackOps (what crafting.js and the actions use): `count,
countTag, take / takeTag` (from slot 26 back to 0; tag members in TAGS order; return the count taken), `canGive(list)` (all together,
nothing changes), `canExchange(takes, gives)` (v0.9 play-test: would `gives` fit once the `[key, n]` `takes` are gone, taken as `take`
would; crafting's "Pack full" uses it, so a recipe that frees its own slot — scrape_salt — completes in a full pack), `give(key, n) →
leftover count`, `hasTool(type, minTier)`, `useTool(type, minTier) → {key, broke}|null` (the lowest
qualifying tier, ties to the least durability left, then the higher slot). Also `toolAt(i), consume(i, n), damage(i, n) → {key,
broke}|null` (breaks at 0), `equip(i)` (swap with the worn item of its slot), `unequip(w)`, `insulation()` (Σ I), `sunShade()` (max),
`dumpAll()` (death; v0.9 §14: `KEEP_ON_DEATH` items stay), `spoil(dt, random)`, `hotbarSlotOf(key)` (middle mouse), `export() → {pack,
wear}`, `load(json) → warnings`. Pure `slotClick(session, area, index, button, shift) → {changed, container, discarded[, refused]}`
implements every pack-screen rule (left: pick up / put / merge / swap; right: half / one; wear slots take only their wear items; shift
quick-moves pack → open container, else hotbar ↔ rosette, container → pack, wear → pack; `'discard'` destroys the cursor stack — never
the Handbook, which comes back with `refused` "The handbook stays with you."), and `returnCursor(session)` (closing with a cursor
stack). main calls `containers.touch()` when `container` is true. **Spoilage** is stateless: while S, once a second, each perishable
stack loses 1 with probability `min(1, n·dt / food.spoilS)`, in the pack (chat "1 Raw Pork went bad.", once per 2 s) and in every
basket / belongings entry whose chunk is loaded.
**Containers** (`new Containers()`, keys `"q,y,r"`): kinds `basket` (WICKER_BASKET, BASKET_SLOTS 18) and `remains` ("Your Belongings",
REMAINS, ≤ REMAINS_SLOTS 30). `onBlockChange` (main forwards every write, in every mode): a cell becoming WICKER_BASKET gets an empty
entry (at most MAX_CONTAINERS 1024; beyond it the basket has no storage: hint `Basket · too many containers in this world`); a cell
with an entry changing to anything else releases its stacks — into the pack when the player broke it in Survival (main's
`releaseToPack`), otherwise lost. `ensureBasket, hasItems, contents, takeAll(q, y, r, pack) → {moved, empty}` (overflow stays inside;
main writes AIR when empty), `addRemains(q, y, r, stacks)` (a death always gets its entry, beyond the cap), `spoil(dt, random,
isLoadedCell)`, `size, version, touch, export()` (keys sorted; empty baskets too) / `load(json) → warnings`. Saved as `containers`,
validated against the repaired `edits` like runes (§14).
**The Survival Handbook** (DESIGN-survival §14; `src/handbook.js`, PURE): item `handbook` (non-block, stack 1, never spoils, no
recipe makes or takes it). API: `HANDBOOK_KEY 'handbook'`, `HANDBOOK_CHAT_LINE` (main's `HANDBOOK_INTRO`, the §1.2 sentence "Your
handbook is in the last hotbar slot — hold it and press R to read."), `buildChapters() → Chapter[]` (cached; eleven chapters since §73 `{ id, title,
short, icon, pages: Block[][] }` of hand-written prose and tables GENERATED from RECIPES, ITEMS, BLOCK_RULES, the climate and vitals
tables — each table names its `source` and its rows' `keys`, so a test can walk it against the data; `TABLE_ROWS_PER_PAGE 10` splits
long ones), `chapterIds()`, `ensureHandbook(pack, preferSlot = 8) → boolean` (gives one when the pack — slots and wear — has none:
`preferSlot` if empty, else the last empty slot; false when it already has one or is full), plus the pure formatters (`fmtNum,
fmtTemp, fmtDuration, inlineParts, plainText, describeDrops, …`). **Rules:** when a survival state begins, and again on waking,
`ensureHandbook(pack)`; death never puts it into Your Belongings (`inventory.KEEP_ON_DEATH = ['handbook']`: `dumpAll` leaves it in its
slot); the discard hex and every move into a container refuse it (`slotClick` changes nothing and reports `refused` =
`inventory.KEEP_REFUSED` "The handbook stays with you."; `returnCursor` never leaves it behind); the console cannot mint a second copy
(§26.4, main's `consolePackAdd`) and `pack clear` gives it back. **Reading** (§44 `interactKind` priority 10, after every other R
target, before today's barrel and rune behaviour: `{ kind: 'read', hint: HINT.read }` = `Handbook · R: read`; `useActionOf` →
`{ kind: 'read', needS: 0 }` so RMB opens it at once): R or RMB with it selected, or `onRead` in the pack screen, open the field book
(§48, §49); the Guide is the same text from the menus.

## 44. Harvesting — `src/harvest.js` and `src/survivalControl.js` (PURE)

```js
// harvest.js
export const BLOCK_RULES                      // index = block id: { h (s by hand), tool, tier (0 = hands allowed), drops: DropGroup[] } | null
export function ruleFor(id), canHarvest(id, tool), breakSeconds(id, tool, underwater) /* Infinity = cannot */, harvestHint(id)
export function rollDrops(id, tool, { natural, knifeInPack }, random) → ItemStack[]   // aggregated by key; [] when it cannot
export const PICKABLE; export function isPickable(id), pick(id, ctx, random) → { to, drops } | null
export const HAND_GATHER /* id → 'pull' | 'dig' */, DIG_TOOL_TYPES /* axe shovel pick knife hammer */
export function handGatherHint(id) → 'Tussock Grass · hold LMB: pull' | null, withArticle(noun) → 'an iron hammer'
export function tap(id, selectedKey, knifeInPack) → { gives: 'pot_sap', takes: 'clay_pot', wears: 'knife' } | null
export class Tapped { canTap(key, day), mark(key, day), clear() }          // once per birch cell per game day; not saved
export class Regrowth { track, untrack, onBlockChange, loadFromEdits(edits), step(dt, random, isLoadedCell) → [{q,y,r,id}], clear, size }
export const MOB_DROPS; export function rollMobDrops(kind, random), toolPower(tool) /* hand 1 */, ripeOf(id)
// §99: work costs time, food, water and the tool
export const WEAR_PER_WORK_S /* 0.75 */, SLOW_HINT_S /* 3 */, SLOW_TIER_MAX /* 1 */
export function workTier(id, tool) /* 0 hand or no help */, digWear(id, tool) /* uses lost */, slowHint(id, tool) /* string|null */
```
`breakSeconds = max(0.05, h / speed) × (underwater ? 2.5 : 1)`, `speed = TIER_SPEED[tier]` with the rule's tool type, else 1;
a rule with `tier > 0` needs that tool type of at least that tier (else Infinity: hint `Iron Ore · needs a bronze pick or better`).
Drops are groups; each group gives the first branch whose condition holds (tool type, or `knifeInPack` = a knife ≥ 2 anywhere in the
pack); `natural` items only from a cell that had **no edit before the break** — main computes `!world.hasEdit(q, y, r)` BEFORE
writing AIR (the write records an edit; checking after would make every natural drop, and all flint, impossible). The table is
DESIGN-survival §6.3 (every block id has an entry; AIR, BEDROCK and the water family are null = unbreakable). Highlights: there is no
stone pick (rock needs a flint pick, tier 2); leaves give a stick and themselves only to an axe; loose stones rock 1–2 + flint p 0.5
natural; STONE rock 2 + flint p 0.05 natural; obsidian and gems need only a flint pick; tin a copper pick; iron and gold a bronze pick.
Regrowth tracks picked bushes and pears (≤ MAX_REGROW_TRACKED 4096); while S main calls `step(1, …)` once a second and writes each
returned cell's ripe id LAZILY (`world.setBlock(q, y, r, id, true)`, which prunes a wild bush's edit) when the cell still holds the
picked id. Broken plants and litter never come back.
**survivalControl.js** (main's input state machines and choices, unit-tested instead of hand-written into main):
`DigState.step(dt, target, held, need, handKey) → { progress, done, tick }` (accumulates on the same cell + id + hand; any change,
a release or `reset()` resets; ticks on the first frame and every DIG_TICK_S, every 0.5 s for a block it cannot break; `done` stays
until `reset()`, which main calls after a break and when a modal opens); `UseState.step(dt, action, held) → { progress, done }` (one
use per `needS`, the next after USE_REPEAT_GAP_S; `repeat: false` once per hold); `handKeyOf(selected, stack)` (durability left
out: wear does not reset a dig, a tool breaking does); `useActionOf(stack)` (RMB: eat / drink (food that returns a pot) / bandage /
wear (needS 0, once) / place); `placeRefusal(getBlock, id, q, y, r)` (`needs solid ground` for a pop-off block over a non-solid
cell); `strikeKind(mob, tool)` (bare hands only shove a pig); `chooseBelongingsCell` (§45); `buildPackView` (§48); `HINT`,
`STATION_OF_BLOCK`, `STATION_TABS`, `KNIFE_TIER` 2, `waterHint`; v0.9 play-test: `relightMissing(pack) → ['a fire drill', 'tinder',
'2 more sticks']` (what a relight still lacks, RELIGHT_STICKS 3), `wearsFromDigging(tool)` (an axe, shovel, pick, knife or hammer:
`harvest.DIG_TOOL_TYPES`), `wearsFromStriking(tool)` (everything but `KIT_TOOL_TYPES` firestarter / crucible / mold).
**`interactKind(ctx)`** — R in Survival, the first that applies: 1 CAMPFIRE → `fire_put` (a skewer food or centre pot selected and a
free spot of that kind) / `fire_feed` (a stick or `#log`) / `fire_take` / `fire_hint`; 2 FIRE_PIT → `pit_take` / `pit_relight`
(drill, 1 `#tinder`, 3 sticks; held RELIGHT_HOLD_S; hint `HINT.pit`) / `pit_hint` (hint `Cold Fire Pit · relight needs a fire drill
and 1 more stick`, from `relightMissing`; main's `pitHintText(act, status)` shows `act.hint` for both, and `Cold Fire Pit · <status>
· R: take` for `pit_take`); 3 ripe bush, prickly pear, loose stones, fallen branches → `pick`
(whatever is in the hand); 4 BIRCH_LOG → `tap` (empty clay pot selected, knife ≥ 2 in the pack, not tapped today; held TAP_HOLD_S) /
`tap_hint`; 5 WICKER_BASKET → `basket`, REMAINS → `belongings`; 6 SLEEPING_HIDE → `hide`; 7 a workplace → `station`, or
`station_far` (hint `Kiln · step within 3 cells to work here`; main does nothing on R) when `ctx.stationNear(id)` is false — R reaches
REACH 5 but Making counts a workplace as near only within STATION_RANGE 3 (§7.2), so a far kiln no longer opens a Making full of
"build a Kiln nearby" cards; 8 water →
`fill` (empty clay pot selected) / `drink` (anything else in hand); 9 head under water → `drink_here`; 10 (§14) the Handbook
selected → `read`; null → today's barrel and rune behaviour. **Adjudicated (B's CONTRACT-ISSUE):** where DESIGN-survival §9.4
lists cases 1–7 before water and §4.2 says R uses `waterHit` whenever its water is nearer than `hit`, §4.2 wins: water in front of a
block takes the R (they differ only for a block seen through water). ctx = `{ hit, waterHit, headInWater, selectedKey, pack,
fireView (cooking FireSlots.view), fireSpotKind (main: cooking.isSkewerFood → 'skewer', isCentrePot → 'centre'), tappedToday,
salty (climate.isSaltyBiome of the column), stationNear? (main: `!!stations[id]`; absent → every workplace counts as near) }`.

## 45. The body — `src/vitals.js`, `src/climate.js`, `src/survival.js` (PURE); physics, bodies, pigs and zombies additions

Every number is DESIGN-survival §2–§3, by name: `vitals.RATES`, `climate.*` constants, `config` (STAT_MAX, BREATH_MAX_S 20,
BREATH_REFILL_PER_S 5, BODY_TEMP_NORMAL 37, BODY_TEMP_MIN 25 / MAX 45, SICK_MAX_S 600, HEAL_MAX 50, FALL_SAFE_SPEED 13.5, FALL_DAMAGE_K
0.1, CRUSH_DAMAGE_PER_CELL 6, ZOMBIE_DAMAGE 8, FIRE_BURN_DAMAGE 4). Rates are per real second.
- **Stats** health 0–100, satiation ("Nourishment") 0–100, hydration 0–100, temp 25–45 °C, breath 0–20 s, wet 0–1, sick 0–600 s,
  heal (pending bandage HP) 0–50. New: 100 / 80 / 80 / 37 / 20. **Waking**: health 60, satiation and hydration max(current, 50),
  37 °C, full breath, dry, well, nothing pending.
- **Drain** satiation 0.0556 × activity × coldFactor × sickFactor, hydration 0.0833 × activity × heatFactor × sickFactor; activity is
  the largest of still 1, walking 1.4, breaking (§99: `WORK_ACTIVITY[workTier]`, 3 by hand … 1.5 with steel; was 1.8),
  swimming 2.2, sprinting 2.5. heatFactor and coldFactor are the only temperature
  terms. **Regeneration** 0.12 HP/s (× 2 still ≥ 3 s within 4 of a burning campfire) needs satiation ≥ 50, hydration ≥ 50, body
  35.5–38.5, not sick, breath > 0; each HP costs 0.25 satiation. Bandages pay out queued HP at 1.5 / 2.5 HP/s whatever else holds.
- **`statusOf(v, {headInWater, buried}) → { canSprint, moveFactor (≥ 0.6), regen, labels }`** (§2.3 table). Of each pair only the
  worse label shows (Starving replaces Hungry, Parched replaces Thirsty) — D's choice, kept. **Adjudicated:** Hypothermic (< 31 °C)
  also forbids sprinting (the milder Cold and Freezing rows do; the table omitted it). Main applies `input.sprint &&= canSprint` and
  `input.speedFactor = moveFactor` while S (1 otherwise).
- **Damage over time** starve 0.35, thirst 0.7, cold 0.4 (Freezing) / 1.5 (Hypothermic), heat 0.4 (Overheating) / 1.5
  (Heatstroke), drown / buried 8 at breath 0, sick 0.15 (never below 10 HP: sickness never kills alone).
- **Climate** (`climate.js`): `baseTemperature(biome, T) = 12 + 22·T` (DESERT +4, SNOWY −4, OCEAN/BEACH halfway to 16);
  `airTemperature` adds the diurnal swing A[biome]·cos(2π(t − 14:00)) and −0.25 °C per cell above y 64, except underground (the daily
  mean); `feltTemperature(ClimateInput) → {air, felt}` adds sun (open sky, by day, × (1 − sunShade)), shelter +3 (no open sky and air
  < 10), heat sources (Σ heat·(1 − d/radius)², ≤ 30, from the chest = feet + CHEST_HEIGHT; campfire 20/6 measured to fire.y + 0.3,
  kiln 12/4, bloomery 16/4, forge 22/5 while their lane runs a job), insulation I·(1 − 0.6w)·(1 − 0.5·wet), exertion (+1/+2/+2/+4),
  ground −2 on snow or ice, −6·wet (wet: 1 in water, drying out of it; §84.7 adds the rain as a second source); in water
  `waterTemp + 0.25·I + 2`. `bodyTarget(felt, inWater)`; body temp moves with τ 120 s away
  from 37, 40 s back, × 0.3 in water. `isSaltyBiome(biome)`: OCEAN or BEACH water is salt, all other water fresh.
- **`Survival`** (`survival.js`): `mode, hasState, switchVersion, vitals, spawn ([q,y,r] Sleeping Hide | null), deaths, dead (cause |
  null), fallGrace, felt, air`; getters `inSurvival, active, status`; `setMode(mode) → changed` (only main's switch calls it; begins a
  state on first entry; refused while dead), `begin()`, `step(dt, SurvivalEnv) → { damage, causes, died, felt, air, fall, pulse }`
  (order: the fall — `landSpeed` consumed, no damage under fallGrace, any landing clears it; breath; wet; felt and body temperature;
  drains, regeneration, bandages; damage over time; death by the cause that dealt the most), `damage(amount, cause) → killed`,
  `eat(key, random) → { ok, message?, returns? }`, `drink(salty, random) → line` (fresh +8 with 1 % Sick; salt −4, "Salt water only
  makes you thirstier." at most once per 5 s), `bandage(key)`, `respawn()`, `setVital(name, v)`, `restoreVitals()`, `export()` (§14
  canonical order, 3 dp, `dead` only while dead) / `import(json)` (null → no state). `DEATH_TITLES` / `deathTitle(cause)`,
  `BELONGINGS_KEPT`, `BELONGINGS_LOST`. SurvivalEnv = `{ player, softFactor, breaking, workTier? (§99), moving?, still?, buried, climate: {biome, climateT,
  openSky, underground, groundChill}, heat, nearFire, insulation, sunShade, time, random }`.
- **Damage sources** (cause keys, `vitals.DAMAGE_CAUSES`): `fall` `0.1·(v² − 14²)` × the softest landing factor under the feet
  (SNOW_BLOCK 0.4, leaves and HAY_BALE 0.6, wool 0.7, SLEEPING_HIDE 0.9) — FALL_SAFE_SPEED 14 (v0.9 play-test; was 13.5): a 3-cell
  drop (13.07) and a jump off a 2-cell ledge (13.70) are safe, 4 cells (14.93) costs 2.7, 21 is survivable from full health, 22
  kills (102.9); water cushions; `drown`, `buried` (findFreeY null and the eye cell solid); `crush` 6 × cells the player was lifted —
  by a landing block (`hooks.lifted`, summed into `pendingCrush` during `blockPhysics.step` and applied right after it) or by
  unstickPlayer (a block written by anything else) — not on a teleport frame, under fallGrace or on top of a blast / log hit; `fire` 4
  per scorch (≤ 1 / 0.5 s); `zombie` 8 per strike; `blast` /
  `log` `knockDamage(|Δv|) = 6·max(0, |Δv| − 5)`; `blackhole` and `void` (feet below y −32): death, belongings lost; `starve`,
  `thirst`, `cold`, `heat`, `sick`; `command` (`vitals health 0`). Death titles: DESIGN-survival §2.5 table.
- **Physics** (§12): `stepPlayer` sets `p.landSpeed = 0` on entry (after its dt guard) and records the fastest downward impact before
  zeroing vy (in every mode; standing records one substep of gravity, ≈ 0.47 m/s — harmless, and it lets "any landing clears
  fallGrace" work). **Consume semantics:** `survival.step` reads `landSpeed` and sets it to 0, so a stale value is never applied twice;
  main zeroes it whenever it sets fallGrace (switching to Survival, loading it, every `game.teleport`). `input.speedFactor` (0..1,
  absent 1) scales the horizontal target speed on foot, never in flight. `bodies.standOn` records `landSpeed` too (landing on a mob
  counts).
- **Pigs** (§30): `spawn` sets `health = PIG_HEALTH` 5 (not saved: pigs heal on reload); `wound(pig, power, fromX, fromZ) → 'hit' |
  'dead' | null` (null during `hurt`); `pruneFar(x, z, isLoadedCell, minDist)`; `spawnNatural(…, surfaces = [GRASS_BLOCK])`. Creative
  only ever calls `hit`, so pigs never die there. **Zombies** (§39): `hit(zb, fromX, fromZ, power = 1)`; mode-agnostic — main applies
  the damage.

## 46. Making and fire — `src/crafting.js`, `src/cooking.js` (PURE)

```js
// crafting.js (PackOps only: no inventory import)
export const STATION_IDS /* hand, stump, kiln, bloomery, forge */, STATION_BLOCKS, STATION_NAMES, RECIPES /* 89 */, TAG_LABELS;
export function stationOfBlock(id), findStations(getBlock, q, y, r) → { hand: true, stump?: [q,y,r], kiln?, bloomery?, forge? },
  getRecipe(id), recipeName(rec), inputLabel(inp), toolLabel(type, tier), withArticle(label) /* "an iron hammer or better" */,
  listRecipes(pack, stations, { station?, queue? }) → RecipeView[]
export class CraftQueue { enqueue(recipeId, times, pack, stations) → { ok, message, queued }, step(dt, pack, stationCheck, playerCell)
  → { done, failed, broke, lost, messages }, cancel(lane, i), lanes(), jobs(), chipText(), clear(), size, version }
```
Recipes: DESIGN-survival §7.3 (37 hand, 12 stump, 21 kiln, 4 bloomery, 15 forge; ids unique; a packing recipe uses 3, 6, 7 or 12 of an
input, never 4 or 9 — tested). A workplace is **near** within hex distance STATION_RANGE 3 of the feet cell and |dy| ≤ 2
(`findStations`, refreshed every CLIMATE_SAMPLE_S and when the pack screen opens). **Lanes:** one per station; each lane's head job
runs alongside the others. Queueing needs the station near (the job remembers its cell), room under MAX_CRAFT_JOBS 8 across all
lanes, the tools, and the inputs of every queued job in every lane plus this one (exact keys first, then tags in TAGS order); ×5
queues as many as fit. A head job runs while its station cell still holds the station and lies within STATION_WORK_RANGE 16 of the
feet column at any height (else it waits, "Kiln too far"); hand jobs never wait for range; a vanished station fails the job ("Couldn't
make Charcoal: the Kiln is gone."). Completion is atomic: wait while the outputs do not fit ("Pack full": judged with
`pack.canExchange(alloc.takes, outputs)` when the pack has it, else `canGive`), fail on missing inputs or
tools, else take the inputs (the queue-wide allocation), wear each tool once, give the outputs. Inputs are only consumed on
completion, so lanes are never saved or refunded (a reload, a death or a switch to Creative drops them). **Adjudicated (C's
CONTRACT-ISSUE):** `step`'s third argument is a block reader `stationCheck(q, y, r) → id` (main passes `world.peekBlock`: UNLOADED or
a non-integer reads as not loaded → the job waits) — a findStations result only covers 3 cells, not the 16-cell work range.
**Adjudicated (B's and C's CONTRACT-ISSUE): `lanes()` → `[{ station, label, jobs: [{ id, name, progress 0..1, secondsLeft, waiting:
boolean, reason }] }]`** (busy lanes only, station order) is the one shape; `survivalControl.buildPackView` maps it to the screen's
`{ name, progress, waiting }`. `chipText()` = the HUD job chip (`Kiln · Copper Ingot 12 s`, `+2` with two more lanes busy).
```js
// cooking.js
export const FIRE_TRANSFORMS /* key → { to, seconds, spot: 'skewer'|'centre' } */, SKEWER_FOODS, CENTRE_POTS, SKEWER_ANGLES, SKEWER_SPOTS 6, EMBERS_SPOT 6;
export function isSkewerFood(k), isCentrePot(k), spotKind(i), spotAccepts(i, k), hasCooked(k), fuelSeconds(k), formatFuel(s),
  fireKey(q, y, r), parseCellKey(key), normalizeFiresJSON(raw, { prefix?, cellOk? }), fireHint(view)
export class FireSlots { put(q, y, r, key, facing) → spot | −1, canPut, takeReady(q, y, r, give?) → ItemStack[], hasItems, light(q, y, r, fuel),
  addFuel(q, y, r, s) → 'ok'|'full'|'untracked', fuel(q, y, r), step(dt, isBurning, isLoaded) → { burntOut, cooking },
  onBlockChange(q, y, r, prev, next) → ItemStack[], view(q, y, r) → { spots: ({k, progress, secondsLeft, next}|null)[7], fuel } | null,
  export(), load(json), clear(), size, version }
```
Every CAMPFIRE has FIRE_SPOTS 7 spots: 0–5 green-wood skewers at the corner stones (angle 60k − 90°), one skewer food each; 6 the
embers, one pot. `put` takes ONE item to the free spot of its kind nearest `facing` (main: the angle from the fire toward the player).
Each spot has its own timer and transforms chain (raw pork → roast 20 s → charred 40 s more). `takeReady` takes every spot that has
finished at least one transform, or everything when none has; with `give` (main: `pack.add(...) === null`) what does not fit stays.
**Fuel (Survival-placed fires only):** a campfire placed while in Survival gets `light(…, CAMPFIRE_FUEL_START_S 300)`; feeding adds
FUEL_STICK_S 40 / FUEL_LOG_S 300 up to CAMPFIRE_FUEL_MAX_S 1200 (`full` → hint `The fire is fully fed`); fuel counts down only while S
and the chunk is loaded; at 0 `step` reports it in `burntOut` ONCE and main writes FIRE_PIT (a plain `world.setBlock`). A fire pit is a
meshed cutout block: no heat, light, smoke or safe zone; its spots stay, frozen (R takes them). Relighting (hold R RELIGHT_HOLD_S 3 on
an empty pit with a fire drill, 1 `#tinder`, 3 sticks; costs the drill 1 wear) writes CAMPFIRE with `playerSetBlock` and
`light(…, 300)`. **Fires with no fuel entry** (placed in Creative, or from before v0.9) burn forever (`untracked` → `This fire needs
no fuel`); a Survival visit never turns them into pits. `onBlockChange` keeps the spots across CAMPFIRE ↔ FIRE_PIT (a burn-out drops
the fuel entry; an entry left with nothing is forgotten) and releases them on any other change — into the pack when the player broke it
in Survival, else lost. Runtime cap MAX_FIRE_SLOTS 256 (a 257th new fire burns forever, as a reload would). **Adjudicated (C's
CONTRACT-ISSUE):** a saved spot is kept when its item can be on that kind of spot — anything put there or anything the fire makes of it
(`spotAccepts`, the transform chain), not only keys with a FIRE_TRANSFORMS entry, which would throw every finished item away on reload.

## 47. World generation 2 — blocks 76–94, tiles 77–104, ores, ponds, flora, species, pop-off

- **Blocks** (§5): COPPER_ORE 76, TIN_ORE 77, HONEYBERRY_BUSH 78, HONEYBERRY_BUSH_BARE 79 (not placeable), TUSSOCK 80, CATTAILS 81,
  TUBER_PLANT 82, PRICKLY_PEAR 83, PRICKLY_PEAR_BARE 84 (not placeable), WORK_STUMP 85, KILN 86, BLOOMERY 87, FORGE 88, WICKER_BASKET 89,
  SLEEPING_HIDE 90, REMAINS 91 ("Your Belongings"), LOOSE_STONES 92, FALLEN_BRANCHES 93, FIRE_PIT 94 ("Cold Fire Pit") — the last four not
  placeable; **BLOCK_COUNT 95**. PLANT = solid false, opaque false, LAYER_CUTOUT, cullSame false, sound leaves unless stated; REMAINS,
  litter and FIRE_PIT use the same flags. They are walk-through, not load-bearing, NOT replaceable (break first) and NOT fall-through.
  Predicates: `isPlant` (78–84, `PLANT_IDS`), `isLitter`, `isPopOff` (CAMPFIRE, FIRE_PIT, plants, litter — `POP_OFF_IDS`, 11 ids),
  `isStation` (the four workplaces), `isContainerBlock` (WICKER_BASKET, REMAINS). PICKER_ORDER has 80 entries (copper and tin ore after
  DIAMOND_ORE; the five plants after PUMPKIN; the six workplaces and containers before CAMPFIRE; RUNE_BLOCK, WATER last).
- **Tiles** 77–104 (`TILE_IDS` 115); original procedural art (tiles.js comments are normative). Short blocks (FIRE_PIT; before §59
  also TUSSOCK, TUBER_PLANT, LOOSE_STONES and FALLEN_BRANCHES, which now draw one tile on every face) have the all-clear `PLANT_TOP_CLEAR` (101) on top and bottom, so `averageColor` of their top is
  [0, 0, 0]: **particles.blockParticleColor falls back to the side tile when the top has no opaque texel** (v0.9 fix; dust is never black).
- **`createWorldGen(seed, { gen = 1 })`** (§8): anything not an integer ≥ 1 is 1, above GEN_LATEST clamped. Generation 1 is byte-identical
  to before (pinned checksums). Generation 2, in order inside `generateChunk`: `ORE_TABLE_GEN2` rows appended after ORE_TABLE (oi 6–8;
  copper y 30–80, tin y 20–64, clay y 52–62 replacing sand, gravel and dirt; every gen-1 vein unchanged); hex **ponds** (POND_CELL 20
  jittered grid; a centre in PLAINS / FOREST / SNOWY with every column within 2 at height ≥ H, those biomes, no trunk within 2: WATER
  (SNOWY: ICE) at y = H within distance 1, CLAY under it, cattails / loose stones on part of the rim); **trees** through `treeTrunkAt(kq,
  kr) → { tq, tr, height, trunk, biome, species } | null` (exactly the gen-1 acceptance test; never consults ponds) with species SNOWY →
  spruce, FOREST → birch when `((hsh >>> 24) & 3) === 0`, else oak; the surface pass `placeFlora` from `FLORA_TABLE` — an array indexed
  by BIOME id (null for OCEAN and SNOWY_PEAKS) of `{ surface, rows: [{ id, chance, top?, minHeight?, maxHeight?, besideBelow? }] }`,
  one roll per column compared with cumulative chances (`top: true` replaces the surface with GRAVEL; plants and litter go at height + 1).
  The generator exposes `gen`, `pondAt(q, r)` (true only for pond water columns), `treeTrunkAt`, `FLORA_TABLE`; the module also
  `ORE_TABLE_GEN2, FLORA_TABLE, POND_CELL, POND_SALT, FLORA_SALT`. A warm gen-2 chunk stays within the 8 ms budget.
- **World** (§9): `new World({ …, gen })`, `world.gen`; `columnAt(q, r) → { height, biome, temperature }` (a fresh object from the
  generator); `findSurvivalSpawn()` — findSpawn's spiral accepting only PLAINS / FOREST at height ≥ SEA_LEVEL + 2, falling back to
  `findSpawn()`, cached per world, returns copies; `findSpawn` and Creative are unchanged.
- **Pop-off** (§34): `fallingblocks.GRAVITY_RULE_IDS = [SAND, RED_SAND, GRAVEL, ...POP_OFF_IDS]`; the gravity rule, the falling trigger
  and the gravity reseeder treat `isPopOff(id)` like CAMPFIRE: the cell is written AIR when its floor becomes fall-through, with
  `popOffEffect(id)`'s puff (plants 6 leaves, prickly pear green dust, stones and the pit grey dust, branches bark dust; sounds
  break:leaves / break:stone / break:wood); popped blocks drop nothing. The `ignite` trigger stays CAMPFIRE only.

## 48. Survival screens, rendering and sound — hud, menus, packUI, itemIcons, itemArt, handbookUI, renderer, campfireRenderer, audio

- **Look** (DESIGN-survival §11): every survival element uses the pack palette (dark #1c1a24, honey #e8b04a, ember #d0582a) and
  `.hex-button`; none uses `.mc-button` or `.picker-panel` (tested). No hearts, drumsticks, bubble rows, square slot grids, crack
  textures or diagonal tool icons.
- **hud.js** adds (each touches the DOM only when its rounded value changes: health / nourishment / hydration to integers,
  temperature and felt to 0.1, breath to its edge count `ceil(breath / (BREATH_MAX_S / 6))`; pure `vitalsKey`):
  `setSurvivalVisible(on)`, `setVitals({ health, satiation, hydration, temp, felt, breath, labels, target? })` (the bookends
  `#vitals-left` Health + Nourishment and `#vitals-right` Hydration + the body-temperature gauge with a ▲/▼ trend; Breath is the Health
  cell's six-edge border, ember-pulsing at 0; `#status-chips` coloured by kind), `setHotbarStacks(pack.slots | null, selected,
  version)` (the hex survival hotbar, slots 0–8, redrawn when `version` or `selected` changes; null → Creative's hotbar back from the
  ids last given to `setHotbar`; main passes the live array every frame, no copy), `setActionProgress(p | null)` (`#action-ring`),
  `setJobChip(text | null)` (`#job-chip`), `addPickup(key, n, {x, y} | null)` (a 16 px hex token flies to its slot, or the pack
  glyph, which pulses). **Adjudicated (E):** the bookend cells are 38 × 44 px pointy-top hexes (a 44-wide cell is 51 tall, which left
  13 px for the chips under `#chat-log`), bottoms 8–52 px, chips 54–70 px.
- **menus.js** adds: the Mode switch (`#pause-mode` row after Creatures, `#btn-mode` with halves `#btn-mode-creative` /
  `#btn-mode-survival`, the active one honey with `aria-pressed="true"`; `setModeState(mode)`, `getModeState()`; callback
  `onModeSelect(mode)` from the inactive half only); `PhysicsMenuState.survival` (Undo disabled, `undoButtonLabel(canUndo, kind,
  survival)` → "Undo (not in Survival)"); the death screen `#death-screen` (z 33: a honeycomb SVG mask closing ring by ring over 1.2 s
  on #1c1a24 at 85 %, `#death-title` in honey, `#death-detail`, `#death-where` hidden when empty, `#btn-wake` "Wake up" as a
  `.hex-button`, `#btn-death-quit` "Save & quit" as a text link; `showDeath(title, detail, where?)`, `hideDeath()`, `isDeathOpen()`,
  callbacks `onWake`, `onDeathQuit`); `confirm({ title, detail, yes, no, danger }) → Promise<boolean>` on `#confirm-dialog` (every call
  resets its labels; `hidePause`, `showTitle`, `dispose` and a newer question resolve a pending one false; the world-delete flow runs
  on it); the New World form's checkbox → `onNewWorld(slot, name, seedText, { survivalResources })`; Worlds rows append `· Survival`
  (`SlotInfo.mode`); the controls sheet keeps 17 rows with the survival wording. §14 (package H): a Guide button on the title screen and
  in the pause menu → `onGuide()`.
- **packUI.js**: `createPackUI(doc, itemIcons, callbacks) → { open(view), refresh(view), close(), isOpen(), dispose() }`; callbacks
  `onSlot(area, index, button, shift)`, `onDiscard()`, `onMake(recipeId, times)`, `onCancelJob(lane, i)`, `onTab(id | 'all')`,
  `onClose()` (Esc, E or the close hex; a document listener only while open, repeats ignored), `onRead()` (§14). `#pack-screen` z 20
  (the picker's layer; never open together): flat-top hexes — an 18-slot rosette (slots 9–26, ring 1 then ring 2, clockwise from the
  top; pure `rosetteCells`) around a centre info hex, a 9-cell zig-zag hotbar strip, the head / body / feet wear chain and a red discard
  hex; a basket opens as a second rosette replacing the Making panel; Making = station tabs (far ones dimmed), mini-rosette recipe
  cards (output in the middle, inputs with have/need, the tool chip, time, Make / ×5 — §99: ×5 only for what stacks) and the busy lanes with ✕. **Adjudicated (E):**
  the centre hex shows the icon with its wear outline; the name and "45/90" sit on the line under the rosette. All item logic stays in
  main, survivalControl and inventory.js; the view is `survivalControl.buildPackView({ pack, selected, cursor, hover, container,
  stations, tab, recipes: crafting.listRecipes(…, { queue }), lanes: craftQueue.lanes(), message? })`; `demoPackView()` is the `?ui=pack`
  demo; `.pack-message` (role status, under the hotbar strip) shows `view.message`. `.pack-right` is `flex: 1 1 320px`, 300–520 px,
  so the Making column shrinks before it wraps under the board (1024-wide windows, play-test).
- **itemIcons.js / itemArt.js**: `createItemIcons(doc, atlasCanvas) → { draw(ctx, key, size), canvas(key, size) }` — block items with
  `drawBlockIcon` (**adjudicated (E):** the two bush items show the RIPE bush, `iconBlockFor`, although `blockForItem` returns the
  picked block), every other item from a lazily painted 16-column sheet of `itemArt.paintItem(key)` (16 × 16 RGBA, deterministic; tools
  upright with the haft in columns 7–8, the tier in the head colour AND the binding; hexagonal ingots; unknown keys the magenta
  checker).
- **The Handbook readers** (§14.4, `handbookUI.js`; imports handbook only): `createHandbookUI(doc, { chapters?, onClose? }) →
  { openGuide(chapterId?), openRustic(chapterId?), close(), isOpen() → 'guide'|'rustic'|null, handleKey(e) → boolean, position() →
  { mode, chapter, page, spread }, dispose() }`; chapters default to the pure `handbook.buildChapters()` (generated tables come from
  the data tables, so the book never disagrees with the game); either reader replaces the other without an `onClose`; `onClose(kind)`
  fires once when a reader closes (Esc, the close hex, a click on the backdrop, R in the field book, or `close()`). **The Guide**
  (`#guide`, the survival palette and `.hex-button` chrome): a chapter list and a scrollable page; ↑/↓ chapters, PgUp/PgDn and ←/→
  pages; opened by `menus.onGuide(from)` from `#btn-guide-title` and `#btn-guide-pause` ("Survival Guide" `.hex-button.guide-button`,
  both modes; the screen underneath stays). **The field book** (`#handbook`, the item): parchment from CSS gradients and a
  procedural grain canvas (`paintPaperGrain`), a two-page spread (`bookPages`: a title page and contents, every chapter on a left-hand
  page; one page at a time below `SINGLE_PAGE_BELOW_PX` 900), chapter tabs, ←/→ and the page corners turn, tips and warnings in the
  pencilled margin; opened by R / RMB with the item or the pack screen's "Read" hex (`packUI.onRead`). **Pages fit** (v0.9 play-test):
  on open and whenever the measured page size changes (`refit`, keyed by the columns' clientWidth × clientHeight; skipped when the
  book has no layout), every chapter is re-paged with the pure `fitChapterPages(chapters, fits)` / `fitPage(blocks, fits)` — `fits`
  renders the blocks into the left page and compares scrollHeight with clientHeight AND every rendered `.hb-table-wrap`'s
  scrollWidth with its clientWidth (a margin note narrows the text column to 71 %: "Food and drink" beside its "Goes bad" tip was
  370 px in 317); a page is cut after the last block that fits, a heading never ends a page, a table too tall for a page is split
  by rows under its caption "(continued)", a table that fits alone but not beside its notes is split so its last rows carry them,
  and when no split helps the table takes a page alone and the notes follow on their own (the last resort; the book's own pages
  avoid it — the food table's pages carry no note, "Goes bad" is explained under "Spoilage and salt") — so no page scrolls
  (`.hb-columns` keeps `overflow-y: auto` as a last resort and `overflow-x: hidden`, `.hb-table-wrap` `overflow-x: auto`, table heads
  wrap, `.hb-book` is capped at 760 px). The title and contents pages are not re-paged: below a 600 px viewport
  (`@media (max-height: 600px)`) the contents list is compact (14px/1.3, 1 px padding) so its ten entries fit the 285 px page an
  800×600 window gives.
  While a reader is open `#title-screen` and `#pause-menu` are `inert` (`INERT_BENEATH`; only the ones it made inert are freed on
  close). **z-order** (styles.test):
  `#handbook` 21 (over the HUD 10 and the pack screen 20; under the console 22, the pause menu 30 and the death screen 33); `#guide`
  32 (over the pause menu, under the death screen), lifted to 55 with `.over-title` while the title screen (50) shows, still under
  the confirm dialog (60). main routes keydowns to `handleKey` first (a capture listener) while a reader is open; the reader's own
  document listener and that route act on an event once.
- **renderer.js**: `setDigProgress(hit | null, p)` — a honey `LineSegments` of the highlight prism's 6 vertical and 6 top edges, drawn
  to `2·ceil(12·p)` vertices (`digTraceVertexCount`), renderOrder 3, hidden for null or p ≤ 0, disposed in `dispose()` and rebuilt after
  a context restore. **Adjudicated (F's CONTRACT-ISSUE):** "clockwise from the north corner" = `DIG_TRACE_CORNER_ORDER [5, 0, 1, 2, 3,
  4]`, increasing corner angle measured from +X toward +Z, which turns CLOCKWISE on a north-up picture seen from above (see the note in
  §0).
- **campfireRenderer.js** (§32): `sync(near, t, dt, spotsView?)` with `spotsView(fire) → fireSlots.view(…)`; 12 InstancedMeshes (9 + skewers,
  food chunks coloured raw → cooked #8a5a2b → burnt #2a2018, terracotta hex pots), all in `prewarm()`; a fire with nothing on its spots
  still costs 9 draw calls; while spot 6 holds a pot the flames are squashed (POT_FLAME_SQUASH 0.35, widened × 1.25) so the pot shows.
  `SPOT_ITEMS` copies FIRE_TRANSFORMS' keys (the renderer may not import cooking.js; a test checks them against each other).
- **audio.js** adds `playHurt(v), playDeath(), playEat(), playDrink(), playDig(group, v)` (reuses BREAK_CUTOFF_HZ), `playCraft(),
  playToolBreak(), playSizzle(v), playPick()` — synthesised, every one with an optional volume, silent when muted.

## 49. Survival integration — `src/main.js` and `src/diagnostics.js`

**Objects** (one per session, reloaded from every save in `startLoading`): `survival, pack, containers, fireSlots, regrowth, tapped,
craftQueue, digState, useState` (RMB), `holdState` (R holds), `stations`, `climateSample`, and the slots `releaseToPack, pendingDeath,
pendingKnock, pendingModeSwitch, waterHit`. States add `PACK 'pack'`, `BOOK 'book'` (the rustic Handbook) and `DEAD 'dead'`.
**`stepFrame(dt)`**: a queued mode switch first (`applyModeSwitch`: in PLAYING / PAUSED / CONSOLE / EDITOR; an upgrade calls
`startLoading` and ends the frame); then PLAYING, PACK and BOOK run `stepPlaying` (PACK and BOOK with the controls disabled, so the
player stands still while the world runs: lanes progress, fires cook, vitals drain, zombies come); DEAD and every other state step
nothing (`main.stateSimulates`). The pack screen refreshes when `pack.version`, `craftQueue.version`, `containers.version`, the
stations or the tab change.
**`stepPlaying(dt)`**, SV = `survival.inSurvival`, S = `survival.active`:
1. fly toggle only if !SV; KeyE → SV ? pack screen : picker; T, /, digits, F3, M as before.
2. R: Shift+R → editor (both modes); SV → `survivalR` (§44 `interactKind`; tap and relight held through `holdState`; put, feed and
   gulps repeat every R_REPEAT_S 0.25 while held, a gulp at most every GULP_GAP_S; with nothing to do → `interactTarget()`: barrels and
   runes as today); Creative → `interactTarget()`.
3. Mouse: Creative exactly as before. SV: LMB → a lit barrel is snuffed (as today); a zombie or pig is struck on the press and every
   ATTACK_REPEAT_S 0.55 while held (`strikeKind`: zombies `hit(zb, x, z, power)`, a 'ko' drops a Grave Rag 50 %; pigs `wound` with a
   tool (a 'dead' pig: grey-pink dust, a squeal, raw pork 2–3, rawhide, pig fat 60 %, straight into the pack), `hit` by hand; each hit
   that lands wears the tool 1); else hold-to-dig (`digState` with `breakSeconds(id, tool, headInWater)`; every DIG_TICK_S
   `playDig(group, 0.35)` and 3 dust motes `{ id }` at the hit face; a block the hand cannot break: a dull `playDig(group, 0.15)` every
   0.5 s). **Finishing**, in order: `natural = !world.hasEdit` (BEFORE), `rollDrops`, `pack.canGive(drops + container contents + fire
   spots)` else the hint `Pack full` and the dig stays complete, the break `playerSetBlock(AIR)` inside `releaseToPack = true`,
   `playBreak`, the drops with pickup tokens, 1 wear on the selected tool when it is a digging tool (`wearsFromDigging`: axe, shovel,
   pick, knife, hammer — a spear, a sword and the kiln kit never wear from a dig; a blow that lands wears all but the kit,
   `wearsFromStriking`) ("Your Flint Axe broke." + `playToolBreak`). RMB → the
   Handbook opens at once; a block item places (Creative's rules, `placeRefusal`'s `needs solid ground`, `pack.consume(selected, 1)`,
   a campfire gets `fireSlots.light(…, 300)`; PLACE_REPEAT_S when held); food / pots / bandages / wear through `useState` (a drunk pot
   comes back into the hand). MMB → `pack.hotbarSlotOf(itemForBlock(id))` only (never conjures).
4. While S: `input.sprint &&= status.canSprint`, `input.speedFactor = status.moveFactor` (else 1).
5. Physics, then `stepBlackHoles` (S: swallowed → `pendingDeath ??= 'blackhole'`, no teleport) → **checkpoint** → pigs → zombies (S:
   `hurt(ZOMBIE_DAMAGE × attacks, 'zombie')`) → watcher → `stepBlockPhysics` (`b0 = explosions.blastCount`; `blockPhysics.step`; the
   knock hook's player branch only records `pendingKnock = max(…, |Δv|)`, the lifted hook's `pendingCrush += cells`; then S →
   `hurt(knockDamage(pendingKnock), blastCount ≠ b0 ? 'blast' : 'log')`; `pendingKnock = 0`; then `hurt(crushDamage(pendingCrush),
   'crush')` under the §45 guards; `pendingCrush = 0`) → `stepCampfires` (S: a scorch → `hurt(FIRE_BURN_DAMAGE, 'fire')`, ≤ 1 / 0.5 s) →
   **checkpoint** → bodies → `unstickPlayer() → { lifted, buried }` (crush per §45) → the clock → while S `stepSurvival(dt, buried)`
   → **checkpoint** → `runner.update` (PLAYING only) → **checkpoint** → streaming, `updateHit`, `autosaveTick`.
6. **`stepSurvival`**: every CLIMATE_SAMPLE_S 0.5 `main.sampleClimate(world, player)` (feet column `world.columnAt`, `zombies.openSky`
   over the eye, underground, ground chill) + heat sources (burning campfires within 8, working kiln / bloomery / forge lanes) at the
   chest, `nearFire` (a campfire within NEAR_FIRE_CELLS 4) and `findStations`; the soft-landing factor from `physics.supportingCells` on a
   hard landing; `survival.step` (`fall` → hurt flash and sound, `pulse` → flash 0.4 and `playHurt(0.4)`, any damage closes the field
   book, `died` → `pendingDeath ??= died`); `craftQueue.step(dt, pack, world.peekBlock, feetCell)` (failure lines to chat, broken tools,
   `playCraft`); `fireSlots.step(dt, isBurning, isLoadedCell)` (burnt-out → `world.setBlock(FIRE_PIT)` + smoke; smoke over meat, steam
   over pots and a sizzle within 6 cells); once a second regrowth (lazy writes) and spoilage; pig repopulation every PIG_REPOP_CHECK_S
   150 in daylight (at PIG_MAX prune one far unloaded pig beyond 2·PIG_REPOP_RADIUS; with fewer than PIG_REPOP_TARGET 3 within
   PIG_REPOP_RADIUS 64, `spawnNatural(2, …, seed ^ (day·7919 + n), …, PIG_REPOP_MIN 24, PIG_REPOP_MAX 48, [GRASS_BLOCK, SNOWY_GRASS])`);
   feet below VOID_Y −32 → `pendingDeath ??= 'void'`.
**`hurt(amount, cause)`**: nothing unless S; `survival.damage`; a lethal hit only sets `pendingDeath ??= cause` and returns (die()
closes the field book itself, so a lethal hit while reading never requests pointer lock under the death screen); else the flash
`min(1, 0.4 + dmg/20)`, `playHurt` (≤ 1 / 0.3 s) and the field book closes. **Never `die()` from a hook, a command, a rune or an
explosion.**
**`die(cause)`** (checkpoints only): close the pack screen (cursor back; overflow lost) and the field book; `pack.dumpAll()` into a
REMAINS cell from `chooseBelongingsCell(getBlock, feet)` (scan down ≤ 8 to ground, then that cell, up to 3 above, then the 6 side
neighbours; the first replaceable — else, a burial, the first of the same candidates that is solid and not BEDROCK: the heap replaces
the block that killed the player, v0.9 play-test) written with `world.setBlock` and `containers.addRemains` — none for `blackhole` /
`void` or when every candidate is bedrock (lost); `survival.dead = cause`, `deaths++`, lanes cleared, inputs reset; `setState(DEAD)`
BEFORE `controls.unlock()`;
`menus.showDeath(deathTitle(cause), "Your belongings lie where you fell." | "Your belongings are lost." | "You carried nothing.",
"Your belongings lie at q Q, r R, height Y.")` (`main.deathScreenText`); `playDeath()`; `doSave(false)`. **Wake up**: `survival.respawn()`,
the Handbook back if missing, then the Sleeping Hide (its chunk loaded for ≤ 200 ms behind the screen; on the hide with `findFreeY(…,
hideY + 1, 3)`; still unloaded → trust it; gone → "Your Sleeping Hide is gone.") or `blackHoles.respawnPoint(world.findSurvivalSpawn(),
…)`; `game.teleport` (fallGrace), hide the screen, `enterPlayingFromModal()`. **Save & quit** saves, then quits to the Worlds screen. A
save with `survival.dead` reloads straight onto the death screen (`main.stateAfterLoading`): never click-to-play or play;
`enterPlaying()` returns early while dead. The reloaded screen names the nearest REMAINS entry, if any.
**`updateHit`**: `hit` as before (Creative's WATER-selected source ray stays Creative-only); in SV with a dry eye a second ray
`waterHit` stops at any water (`isTargetable || isWater`; kept only when it is water; dropped when a mob or a lit barrel takes the
crosshair). **Target hints** (SV): `Pig · click: hunt it` / `… shove it (hunting needs a tool)`, the campfire line (`Campfire · 3
roasting (next 14 s) · 2 done · fuel 4:10 · R: take`; the fuel part only for fires with fuel), the pit, `<Plant> · R: pick`, birch,
water (`Fresh water · R: drink`, `Sea water (salty) · R: drink`, `… · R: fill the pot`), basket, `Your Belongings · R: take back`,
`Sleeping Hide · R: wake here`, `Kiln · R: open Making` or `Kiln · step within 3 cells to work here` (§44 `station_far`), `Handbook ·
R: read`, the tier hint (`Iron Ore · needs a bronze pick or better`, `… needs an iron …`: `harvest.withArticle`), then the bare-hand
gathering hint `harvest.handGatherHint` (`Tussock Grass · hold LMB: pull`, `Gravel · hold LMB: dig`; HAND_GATHER: tussock, cattails,
tuber plant, gravel, clay — the Handbook's first-day targets that R does not pick; ordinary blocks still have no dig hint), `Pack
full`, then barrels and runes as before; short-lived refusals (`needs solid ground`, `The fire is fully fed`, …) for 1.6 s — while the
pack screen is open the target hint is not drawn, so its refusals (`The handbook stays with you.`) and Make results go to the screen's
own `.pack-message` line (`packSay`, PACK_MESSAGE_S 3, cleared on open; the view's `message: { text, error }`). Creative:
`breakTargeted` refuses — with `Holds survival items · switch to Survival to empty it` — a WICKER_BASKET or REMAINS
that holds items and a CAMPFIRE or FIRE_PIT whose spots hold anything.
**`onBlockChanged`** (after campfires, before blockPhysics): `containers.onBlockChange`, `fireSlots.onBlockChange` (released stacks to
the pack while `releaseToPack`), `regrowth.onBlockChange`. **`renderFrame`**: `renderer.setDigProgress(digHit, progress)`,
`campfireRenderer.sync(…, spotsView)`, `hud.setSurvivalVisible(SV)`, `hud.setHotbarStacks(SV ? pack.slots : null, selected,
pack.version)`, and in SV `setVitals` (with `target = bodyTarget(felt, inWater)`), `setActionProgress` (dig, else RMB use, else R hold),
`setJobChip(craftQueue.chipText())`.
**Loading** (`startLoading(seed, restoring, { survivalResources })`): `gen = main.loadingGen(…)`; `new World({ …, gen })`;
`survival.import(save.survival)`; `survival.mode = main.loadingMode(save, gen).mode`; a Survival world without a state begins one;
`pack.load`, `fireSlots.load(save.survival.fires)`, `containers.load(save.containers)`, `regrowth.loadFromEdits(world.edits)`, everything
else cleared. `finishLoading`: `?mode` (first world only, `main.consumeModeParam`); in SV `flying = false` (whatever ?fly says),
`landSpeed = 0`, fallGrace; the upgrade note and the begin lines (with `ensureHandbook`); then DEAD, autoplay or click-to-play.
**Saving**: `buildSaveData` spreads `main.survivalSaveFields(…)`; `autosaveTick` also saves every interval while S and when
`survival.switchVersion`, `pack.version`, `containers.version` or `fireSlots.version` changed. **Pause**: `menus.setModeState(mode)`;
the physics state carries `survival: SV` (`main.physicsMenuStateFor`); `onUndoPhysics` refuses in SV. `quitToTitle` / `dispose` clear
every survival object, close the pack screen, the death screen and any reader, and hide the survival HUD.
**CommandContext.survival** (§26): `{ mode, hasState, setMode(m) → { ok, message }` (queued; "already m", "adding survival resources to
this world: reloading…", "m (saved with this world)"; refused while dead), `vitals() → {…vitals, labels} | null, setVital(name, v)`
(health 0 → `pendingDeath ??= 'command'`, never a death inside the command), `restoreVitals(), packAdd(key, n) → leftovers | null,
packClear(), packList() }`.
**GameContext** (diagnostics; types.js's typedef lists them, §3): `survival, pack, setMode(mode)` (queued), `getMode()`,
`urlMode`, `selectSlot(i)`, `interact()` (one R press), `digTargeted(dt)` / `useSelected(dt)` (one frame of the real hold-to-dig /
hold-to-use paths). The debug handle adds `survival`, `pack` (refreshed like `world`), `getMode / setMode / selectSlot / digTargeted /
useSelected / interact`.
**The Handbook wiring** (§14.4; `handbook.js` and `handbookUI.js` are static imports — `HANDBOOK_KEY, HANDBOOK_CHAT_LINE,
buildChapters, ensureHandbook` and `createHandbookUI`; the readers are built with the other screens, so a failure there is a failure
to start): `menus.onGuide` → `openGuide()` from the title or the pause menu (both modes; the menu stays underneath); R `read` and RMB
with the Handbook → `openBook()` (state BOOK; the world keeps running; damage closes it, `closeRusticBook`); `packUI.onRead` → close
the pack, open the book; while a reader is open keydowns go to `handleKey` first; `ensureHandbook(pack)` after a state begins (the
chat line's Handbook sentence only when it was given) and after waking; `quitToTitle` / `dispose` close any reader. The console's
`pack add` / `pack clear` go through the pure `consolePackAdd(pack, key, n)` / `consolePackClear(pack)` (§26.4).
**Diagnostics** (§22): `parseParams` adds `mode` (`readModeParam`: 'creative' | 'survival' | null) and `ui: 'pack'` (the pack screen in
Survival; under ?nosave an empty pack is stocked with `demoPackView()`'s kit). `?mode=` applies only to the first world, only with
`?autoplay` / `?smoke` (`main.modeParamPlan`: always for Creative; Survival for a new slot, any world under ?nosave — its generation may
be raised — or a generation-2 world; an older saved world loads as it is with `?mode=survival ignored: this older world needs the
in-game upgrade (Esc → Mode)`); then `params.mode` is null. F3 adds, while S, `Survival: HP 87 · Nourishment 64 · Hydration 51 · Breath
20 · body 36.9 °C · felt 12.3 °C (air 9.8) · Chilled` after `Mode:` (`survivalDebugLine`). The smoke test switches to Creative first
when needed (queued; waits for it); with `?mode=survival` it ends with the survival step: back to Survival, `setblock ~ ~-1 ~ stone`,
`pack add flint_pick`, hold-dig the cell below (AIR, rock in the pack), `pack add honeyberries 2`, hold to eat one.

## 50. Circuit parts — `src/circuitParts.js` (PURE), the blocks and tiles

Design: `docs/DESIGN-circuits.md` (§1, §4.2, §4.4, §4.5). The user named the design's "Linstock" a **Torch**: key `torch`,
`BLOCK.TORCH` 97, tile 164 `TORCH`; every rule written for the Linstock applies to it.

**Blocks** (§5 amendment): 20 new ids 95–114, `BLOCK_COUNT` 115 — `COLLAPSAR_CHARGE 95, POWDER_FUSE, TORCH, COPPER_WIRE, BROWN_WIRE,
WHITE_WIRE, EARTH_WIRE, TERMINAL_BOARD, VOLTAIC_BATTERY, BLASTING_MACHINE, SELENIUM_PANEL, KNIFE_SWITCH, PUSH_BUTTON,
CLOCKWORK_TIMER, RELAY, IGNITER, FILAMENT_LAMP, ELECTRIC_BELL, SPARK_TRANSMITTER, COHERER_RECEIVER 114`.
- The six THIN parts (the fuse, the torch, the four wires) are not solid, not opaque, cutout, **unmeshed** (circuitRenderer draws
  them), `icon: 'flat'`, with `CIRCUIT_CLEAR` (160) on their sides and bottom. The 14 devices carry the **MODEL** flags (the art
  redo; they replace the design's CAB set): solid, not opaque, cutout, `cullSame: false`, **unmeshed** — circuitRenderer draws each
  as a small 3D model (circuitGeometry `MODELS`, §53) — and `icon: 'flat'`. Tile triples are unchanged (side, top, bottom = top):
  each `*_top` is a 16 × 16 picture of its model (alpha 0 or 255, `DEVICE_PICTURES`), each `*_side` a swatch of its main colour
  that nothing draws (`DEVICE_SWATCHES`). No icon sits on a hexagon (§56, §57). Consequences (KNOWN-ISSUES): a device does not
  shade a Selenium Panel below it (only opaque blocks shade), vortex infall skips it like any unmeshed block, and a block or a
  body resting on a short device sits at the full cell top.
- `BlockDef.icon` (`'prism'` default | `'flat'`). `BLOCK.POWDER_KEG = 75` is the keg's canonical key (name `powder_keg`, "Powder Keg");
  `BLAST_BARREL = 75` stays as an alias, and `BLOCK_ALIASES = { blast_barrel: POWDER_KEG }` is read by `commands.resolveBlock`.
- `BLACK_HOLE` (66) is no longer placeable and is unmeshed (vortexRenderer draws it). `PICKER_ORDER` has 99 entries: the black
  hole is gone; the 20 new ids follow `POWDER_KEG`, then `RUNE_BLOCK`, then `WATER`. `DEFAULT_HOTBAR` is unchanged.
- Tiles 160–194 (`CIRCUIT_TILE_NAMES` in `src/circuitTiles.js`, §53); the keg's two painters moved there too.

**The part table** `PARTS` (22 entries: the 20 new ids, the keg, and the campfire as a flame only — and since §110.5 a 23rd,
the Portal Generator, a load) carries role
(`wire|junction|source|contact|load|fuse|flame|ignitable`), `volts/vMin/amps`, `input/earth/control`, the store fields (§51) in
canonical JSON order, an origin line and a tip (§4.13; the Torch's is the user's torch). API exactly as DESIGN-circuits §6.2.1:
`partOf, partByKey, isPart, isFlame, isIgnitable, isControl, isEarth, signalKind, conductorAccepts, joins, liveFaces, sidesTouch,
DEFAULT_INPUT_FACE = 3, inputFaceFromYaw, wavelengthOf, parseChannel, partTip, partOrigin`, plus `buildEarthTable(blocks)` (the
256-entry earth table; exported for its test). Adjudicated: `PartDef.earth` is true for the relay, timer and coherer (their inputs
need earth); `partByKey('campfire')` is null; `inputFaceFromYaw` gives a tie (due north / south) to the lower face index;
`wavelengthOf` rounds and clamps to channels 1–16; `parseChannel` accepts a number and leading zeros.

**Earth** (§4.4): a device's earth terminal is its bottom face plus any face touching an Earth Wire. Earthed = its column walks down
through ≤ `EARTH_WALK_CELLS` 8 earth cells (`isEarth`, from block names) to a natural (non-edit) earth block or the world's bottom,
or an earth terminal touches a grounded earth net. Wood, glass, air and the parts are insulators.
**Connections** (§4.5, normative): wires join same-colour wires on every face (copper ↔ copper, brown ↔ brown, white ↔ white); a
Terminal Board joins every colour; contacts (switch, button, timer and relay contacts, coherer) take any colour on every face but
their input face; a source or load attaches to the conductor on each live face. Devices that merely touch never join. A face
touching an Earth Wire never attaches a signal conductor.

## 51. `src/circuitStore.js` (PURE) — the configured parts

`PartState = { key, q, y, r, k, l, on?, nc?, f?, s?, m?, run?, ch?, c? }`, only the fields of its kind (`PartDef.fields`); `k` is the
PartDef key. `partKey(q, y, r)` "q,y,r"; `parsePartKey` strict (like `parseRuneKey`); `defaultPart(k)`; `normalizePart(k, raw)`
clamps every field (`s` 0.5–3600 in 0.5 s steps, `ch` 1–16, `c` 0–BATTERY_CAPACITY, `f` 0–6, `m` per kind, labels trimmed to 24);
`partToJSON(state)` (non-default fields with `k` first; null when pristine); `normalizePartsJSON(json, max = MAX_CIRCUIT_PARTS)` and
`validatePartsJSON(json, edits, perChunk?)` (every §6.4 warning; the orphan check builds one per-chunk map, or reuses
deserializeSave's, never a per-entry scan). `class CircuitStore`: `version, size` (non-pristine), `get, has, ensure, set, setCharge,
delete, clear, replaceAll (version → 0), export (sorted, pristine omitted), list`. `setCharge` (not in the design) is the battery
drain; it bumps `version` only when a whole percent is crossed. **Save field** `circuitParts` (§14 amendment, §58).

## 52. `src/circuits.js` (PURE) — the circuit engine

DESIGN-circuits §4.3–§4.9, §6.2.3. `new Circuits(store, hooks)`; `enabled, switchVersion, geometryVersion, tickCount`;
`setEnabled, loadFromEdits, onBlockChange (bookkeeping only — pitfall 34), onChunkLoaded, step(dt) (≤ 2 ticks), tick, interact(q, y,
r, 'r'|'use'), hold, pocketSend, radio, ignite, wouldIgnite, switchAt, timerAt, setInputFace, applySettings, refill, panelView, probe,
hintFor, overlays, geometryView, burningAt, stats, status, reset, clear`, and the pure `formatVolts, exactVolts, batteryUnits,
repeatClosedTicks, repeatClosedSeconds`.
- **The tick** (`CIRCUIT_TICK_S` 50 ms, in order): clocks (presses, hand-pushes, relay flips, timers, the blaster, radio arrivals,
  igniter refires), burning fuses (8 ticks a cell, branching, ≤ 32 lazy AIR writes and 24 puffs a tick, sparks for the nearest 16),
  the flame queue (Torch and Campfire light fuses, kegs and charges beside them; a campfire beside a keg is explosions' rule),
  selenium every 20th tick, networks (BFS through the index, Dial's bucket queue dropping `w = ⌈I_net⌉` VOLT_UNITs per wire cell),
  deferred effects, battery drain, and every 20th tick the unload check.
- **Budget**: 6000 visits and 2 ms (`hooks.now`) a tick, checked between networks; networks past 8192 cells are truncated (one chat
  line) and form a BFS boundary.
- **Settling** (pitfall 37): cells dirtied by `loadFromEdits`, `onChunkLoaded` or `setEnabled(true)` are solved with no edge
  actions; a network that reaches an unloaded chunk, or touches a relay whose coil cannot be known yet, is frozen. Such a batch is
  dirtied **relays first**, and settling marks that wait — past `MAX_SETTLE_PASSES`, or in a settling pass the budget cut short,
  whose unreached cells are kept, never dropped — go to the **front** of the dirty FIFO, so a settle under way is finished before
  the rest of a big load. That does not make every relay take its coil's state before a network is built on its contacts:
  expanding a relay also builds the networks on its 8 neighbours, and one of them may run through the contacts of another relay
  of the batch still at its rest position (two relays in series: an energised NC dead-man relay reads closed until its own turn).
  So **an igniter's refire clock waits while any settle is under way** (`_settlePending`: settling marks in the FIFO or for the
  next pass, or settling seeds not built yet — a count, never a scan), as it does on a frozen feed; an igniter left powered on
  stale contacts never lives out its 0.5 s refire clock. The cost: a steadily powered igniter's refire pauses while a load or a
  stream-in settles (usually a tick).
- **The flame rule acts on block changes only** (pitfalls 28 and 37; amends DESIGN-circuits §4.3 "Load and stream-in"):
  `onBlockChange` queues the flame candidates; `loadFromEdits`, `onChunkLoaded` and `setEnabled(true)` queue none. A fuse, keg or
  charge resting beside a Torch — laid while circuits were off, or refused while black holes or explosions were off — is lit only
  by a new change beside it, never by switching on, a reload or a stream-in. A queued cell in an unloaded chunk parks in the queue
  until it loads (beyond `MAX_FLAME_QUEUE` it is dropped).
- **Also** (this integration): `placementInputFace(q, y, r, preferred)` (main's partPlaced: `preferred` unless a source stands
  across it, then the nearest side face round from it with open air across, else with no part across); `partSnapshot(q, y, r)`
  and `restorePart(q, y, r, snap)` (undo's part settings, §55); `burnVersion` and `geometryBuilt()`: a burnt-out fuse cell's
  own AIR write bumps `burnVersion` instead of `geometryVersion`, and `overlays()` draws that cell's full char over its stale cord
  until main calls `geometryBuilt()` after its next wiring rebuild (§58). `spent` is a Map (cell → the flame's entry face).
- **Hooks** (`CircuitHooks`; main builds them with `main.makeCircuitHooks`, §58): `peek, setBlock (lazy), isLoaded, isEdit, now,
  igniteKeg(q, y, r, fuse?), activateCharge, kegBurning, chargeArming, daylight, sound, particles, say`. Adjudicated (B's
  CONTRACT-ISSUE): `igniteKeg` takes the fuse (`ignite` lights a keg for BARREL_FUSE_S 3 s; undefined → KEG_DIRECT_FUSE_S 0.25 s);
  `chargeArming` is new (the `collapsing!` hint; main → `blackHoles.isArming`); nearest-first sparks and repeating sounds (bell,
  timer tick, fuse hiss) use the eye of the last `overlays()` call, which main makes every frame.
- **`wouldIgnite(q, y, r)`**: a flame or a powered igniter among the 8 neighbours. v0.10 integration: when an igniter neighbour is
  there and cells are waiting, the waiting cells are first solved **settling** (`_settleNow`), so undo (§55) sees a restored igniter
  whose circuit is still live as powered (the quarry on a battery and a closed switch).
- **Overlays** (`OverlayItem = { type, q, y, r, a, b, glow?, staff? }`, ≤ 512 nearest first; the meanings are circuitGeometry's,
  §53): blade a = closed 0/1, b = seconds since it moved; cap a = pressed, b = NC; hand a = left / delay, b = holding; arm a =
  energised or pushed, b = NC; plunger a = travel (0 cocked … 1 home); hammer a = ringing; bulb a = brightness; glow per `glow`
  (`lamp, igniter, ember, spark, coherer, charge, fuse` — fuse a = burnt fraction, b = entry face, −1 lit in place, or 8
  `FUSE_AT_BUNG` on a keg burning in place); staff `torch` (the design's `linstock` is accepted too), `filament`, `char`.
- **Hints** (§4.9's table; `hintFor` is null for the keg and the campfire — main owns those, §55). Strings the design left open
  (earth reasons, the strap, a flat battery, the blaster's pulse, a repeat timer, a latched coherer, the Torch, the ignition refusal)
  are worded in circuits.js. Earth reasons for a device standing on a part: `a Copper Wire is a live wire, not earth` (signal
  wires, the Terminal Board, contacts), `a Voltaic Battery is not earth` (any other part). The `source-on-input` diagnostic
  (`probe().diag`): a timer, relay or coherer with a source across its input face hints `the Voltaic Battery is on its input face
  and feeds nothing there — move it, or turn the input face (Shift+R key)` (panel: `Input face: …`). A part in, attached to or
  switching a **frozen** network adds `· waiting: the circuit reaches an unloaded area` to its hint (panel: `Frozen: the circuit
  reaches an unloaded area — it acts again once that area loads`). Sound names it emits: `switchClack, buttonClick, relayClick, timerWind, timerTick, timerDing, bellRing,
  sparkZap, plunger, igniterPop, fuseLight, fuseHiss` (main: `fuseHiss` → `audio.playHiss`, the rest → `audio.playRecipe`).
- Performance: the budget is checked between networks, so a network once started is finished: one 8192-cell network rebuilt every
  tick (a relay buzzer on a terminal-board field) costs about 10–20 ms a tick on an idle machine, and an 8100-cell rebuild is bound
  by Map lookups (about 150 ms on a loaded one); KNOWN-ISSUES C4.

## 53. Circuit look and sound — circuitGeometry, circuitRenderer, circuitTiles, circuitSounds, audio, flat icons

- **`src/circuitTiles.js`** (PURE painters, no imports): `CIRCUIT_TILE_NAMES` (160–194, all 35 ids and names kept by the art redo)
  and `CIRCUIT_RECIPES` (those 35 plus `barrel_side` and `barrel_top`, the keg's copper-hoop art); tiles.js spreads both last. The
  six thin parts' flat pictures, the 14 device pictures (`DEVICE_PICTURES`: each `*_top`, a bold outlined picture of the model on a
  clear background, never a hexagon) and `circuit_clear` have alpha 0 or 255 only; each device's `*_side` is a plain swatch of its
  main colour (`DEVICE_SWATCHES`, alpha 255, drawn by nothing); no violet, no red/blue/green/yellow signal wire. (§15/§16 amendment:
  the keg's tiles live here; tiles.test.js exempts `CIRCUIT_TILE_NAMES` from "alpha 255 everywhere" and skips pairs of fully
  transparent tiles in "every tile differs" — `circuit_clear` equals survival's `plant_top_clear`.)
- **`src/circuitGeometry.js`** (PURE): `wireSegments(view, x, y, z, range, out)` — knob-and-tube signal wires (a porcelain knob per
  cell, the wire at groove height to every joined or attached face, a tube for an upward join), striped green-and-yellow earth
  cord with ground straps and a copper clamp where `grounded`, kinked powder fuses (seeded `hash3`, a frayed tuft at a free end)
  running into kegs and charges, and every device as its **model**: `MODELS` (per id: `parts`, `foot`, `top`, `topPosts`; the
  origin on the cell's floor centre, the front along local +x), `MODEL_IDS`, `hasModel`, `faceYaw`, `modelPoses`, `PAL`. A wire,
  cord or fuse reaching a device carries on into its cell as a short lead to the model's foot, ending on a brass stud (a copper
  clamp for earth); relays, timers and receivers turn to face their input face and show two brass binding posts at the foot of
  that side (`POST_H`, `STUD_H`; `POST_PROUD` / `POST_Y` are gone). The output gains `body` (`BODY_STRIDE 11`: the model parts)
  and `turn` (`TURN_STRIDE 4`: q, y, r, input face), created on a reused output that lacks them. Devices are drawn out to
  `DEVICE_DRAW_RANGE` 96 (wires to the `range` passed, CIRCUIT_DRAW_RANGE 64). `overlayPose(item, t, out, face?)` (the optional
  face turns a relay's armature and a timer's hand with the model; poses carry `batch`, an index into `BATCHES` / `BATCH`: box,
  hex, cyl, ball, bell, glass, lit, lit-box, glow), with `CAP_Y, HAND_HUB, ARM_PIVOT, ARM_LEN, PLUNGER_BASE, HAMMER_PIVOT,
  HAMMER_BALL, RING_BLINK_HZ, BULB_Y, BULB_D, GLASS_ALPHA`; the engine's blade a = closed and plunger a = travel match it (no 1 − a).
  `SEGMENT_STRIDE 8, KNOB_STRIDE 5, SEGMENT_COLOURS`, `FUSE_AT_BUNG 8` (the engine's −2 reads the same), `MAX_POSES`. Imports
  `coords` too (adjudicated: `geometryView().cellsNear` returns packCells).
- **`src/circuitRenderer.js`** (three): `createCircuitRenderer(scene) → { setGeometry(geo|null), syncOverlays(items, t, dt),
  syncMoving(items|null, count?), prewarm, count, dispose }`; 17 InstancedMeshes (`MESH_NAMES`: one static mesh per
  `STATIC_BATCHES` entry — every batch but the glow — rebuilt by setGeometry only, and one animated mesh per batch rewritten by
  syncOverlays / syncMoving), so at most 17 draw calls however many parts are in view (an empty mesh costs none);
  `frustumCulled = false`, doubling capacity without losing what a frame already wrote, nothing allocated per frame once grown;
  `prewarm` compiles all four materials; never adds a light (pitfall 36). **`syncMoving(items, count)`** draws the device blocks
  among the falling renderer's moving items as their models (devices are unmeshed, so fallingRenderer draws nothing for them):
  main passes the same list it gives `fallingRenderer.sync` every frame, and `null` wherever it clears that renderer (§58).
- **`src/circuitSounds.js`** (pure data): `SOUND_RECIPES` — every §2.11 and §4.12 recipe. Schema `{ dur, gain, layers: [{ type,
  f0, f1?, lp?, hp?, bp?, q?, gain, delay?, attack? (0.002), decay, lfoHz?, lfoDepth? }], repeat? }`; `lp/hp/bp` a number or a
  `[from, to]` sweep; every low black-hole sound carries a partial ≥ 100 Hz. `bellRing` is one strike (the engine repeats it).
- **`src/audio.js`** (§21 amendment): `playRecipe(recipeOrName, volume = 1)` (one voice per layer within MAX_VOICES; muted → no-op)
  and `startLoop(recipe) → { set(volume, rate), stop() }` (one persistent voice; volume 0 suspends it; a no-op handle without
  WebAudio). Import edge audio → circuitSounds.
- **Flat icons** (§16 amendment): `drawBlockIcon` draws an `icon: 'flat'` block as one nearest-neighbour copy of its top tile over
  the whole square; prism icons are unchanged.

## 54. Black holes v2 — `src/blackholes.js`, `src/infall.js`, `src/vortexMath.js` (PURE), `src/vortexRenderer.js` (three)

Amends §29. Design: DESIGN-circuits §2.
**§109 supersedes this section where they differ** (the pull and its escape rule, FLASH and its timings, the charge copy, `breakable`).
- **Two blocks.** The Collapsar Charge (95) is a plain dormant block (blast-proof: a blast sets it off through
  `explosions.onCharge`). BLACK_HOLE (66) is the active vortex, made only by activation, `setblock`/`fill … black_hole` or an old
  save; it is unplaceable and unmeshed.
- **Activation** `activate(q, y, r, world) → { ok, message, quiet? }`, refused while switched off, unloaded, not a charge, or
  (quietly) already arming. Set off by: a burning fuse finishing beside it, a powered igniter (rising edge and every
  IGNITER_REFIRE_S), a flame beside it (Torch, Campfire), a blast, `ignite`. Never by R, a mouse button or water.
- **Phases** (`PHASE`, `phaseAt(age)`, ages advance only in `update`): ARM 0.4 s (the charge glows; breaking it cancels) → FLASH
  0.3 s (`update` places BLACK_HOLE with `world.place`, non-lazily for the first 2 a call; the light, the screen flash, a crack, 24
  sparks; the charge copy swells) → IMPLODE 1.2 s (pull × s², the charge copy shrinks and spins, the shell of light collapses,
  64 orbit particles rush in, the camera pinches) → VORTEX forever (the vortex look, streaming particles, the drone, pull with
  swirl, eating, swallowing). `onBlockChange` adds a hole at FLASH (`fromCharge` when the cell held a charge); `add()` and
  `loadFromEdits` give a VORTEX at once (survival's tests unchanged). Phases are not saved.
- **Pull** `pullAt`: the v0.5 radial pull × the phase factor, plus a swirl along +θ: `BLACK_HOLE_SWIRL · g · min(1, ρ /
  BLACK_HOLE_SWIRL_CORE)`. Re-measured with the real stepPlayer: steering straight away escapes from 1.5 units in every mode; a fixed
  heading from 1.5 is swallowed; from 3 every mode escapes.
- **Switch** `setEnabled(on)` / `enabled` / `switchVersion` (saved as `blackholes`, §58): off → no pull, no eating, no swallowing,
  `activate` refuses, arming charges cancel, forming holes jump to VORTEX, vortices drawn at strength 0.2.
- **Events** `drainEvents(out)`: `arm, flash, implode, formed, collapsed, cancelled` with the cell and centre (capped at 1024,
  oldest dropped). Effects: `flash(out)` (light + colour), `cameraFx(x, y, z, out)` (pinch, stretch, shake: the strongest, not a
  sum), `vortexViews(...)` (nearest first, `full` for the nearest VORTEX_MAX_MODELS, inert holes at 0.2 from a cached scan),
  `renderItems(push)` (the charge copy; blockphysics' positional push), `status()`, `list()`, `busy`, `arming`, and (v0.10
  integration) `isArming(q, y, r)`.
- **`src/infall.js`**: `infallDuration, infallPose, class Infall { addBlock(rec, eye…), addMob(kind, body, cx, cy, cz), step(dt) →
  { gone, mobsDone } (one reused object), renderItems(push), ghosts(kind, out) (appends), size, blocks, mobs, clear }`; eaten blocks
  tear loose from their cell and ride the disk's spiral in; ≤ 96 blocks, ≤ 8 mob ghosts (`renderScale`, `renderSpin`). Imports
  blocks (`isMeshed`) and hex (`hexToWorld`) too (adjudicated).
- **`src/vortexMath.js`**: `diskPattern, diskArms, diskFlow, flowPhase, beamVector, bandSense` (the shaders mirror them).
- **`src/vortexRenderer.js`**: `createVortexRenderer(scene) → { sync(views, t, eye), prewarm, count, dispose }`; 4 InstancedMeshes
  (core, billboard, disk, shell), capacity 16 doubling to 256, `aCentre / aParams / aFull`, `frustumCulled = false`, renderOrder 2.
  Adjudicated deviations (A's CONTRACT-ISSUEs): the shell also draws the FLASH bloom (§2.3's row) and uses premultiplied blending
  with IcosahedronGeometry(1, 3); the disk constants are tuned (arm edges smoothstep(0.12, 0.8), lanes pow(1 − a, 8) fading
  before the rim, a darkening throat, near-opaque lanes); the lensed band is a thin arc weighted over the shadow; the three shaders
  write sRGB literals (no `colorspace_fragment`).
- **Particles** (§34.5 amendment): `emitOrbit(kind, cx, cy, cz, count, { rMin, rMax, hMax, spin, inward, radial, spherical, color,
  hot })` and the kind `infall`; `emit` clears a recycled slot's orbit flag; particles draw at renderOrder 3 (after the vortices).
- **Renderers** (§34.4 amendment): `fallingRenderer.setFlash(x, y, z, intensity, color = 0xffd49a)` (the one flash light, shared:
  pitfall 36); `createPigRenderer(scene, capacity)` / `createZombieRenderer(scene, atlas, capacity)` and a body's optional
  `renderScale` / `renderSpin`.

## 55. Powder kegs — `src/explosions.js` amendments (§37) and the undo hooks (§33.8.4)

Names: every player-visible "Blast Barrel" / "barrel" is "Powder Keg" / "keg" (hints, chat, console, the handbook's danger
table, blockphysics' undo notes `(N kegs or fuses next to a fire not given back)`, `(N kegs found no room)` and status `lit kegs`).
- **Lighting**: the R key never lights a keg (§58: it explains). Every way of lighting one makes it **burn in place**
  (`igniteInPlace(q, y, r, fuse = KEG_DIRECT_FUSE_S)`; `quiet` when it already burns): a fuse finishing beside it, a powered igniter
  or a Torch 0.25 s; a campfire beside it and `ignite` 3 s; a blast's own timers as before. The lit-keg entity (`lightAt`) is
  programmatic only; its hint `lit keg · left-click: put it out` stays.
- **Snuffing**: `snuff(q, y, r)` pinches out a keg burning in place and keeps the keg; `snuff(target)` still puts out an entity
  (both forms, told apart by a numeric first argument; `snuff.length` stays 1). Main: a left-click (Survival: a left press, no dig)
  on a keg burning in place snuffs it.
- **Charges**: `COLLAPSAR_CHARGE` is blast-proof; a blast reaching one calls `onCharge(q, y, r)` (main → `blackHoles.activate`);
  `BlastInfo.charges` counts them.
- **Messages**: `there is no powder keg at (q, y, r)` · `the keg at (q, y, r) is already burning` · `lit the powder keg at (q, y, r) —
  3 s fuse`; hints (main, `kegHintText`): `Powder Keg · light it with a fuse, a torch or an igniter`, `Powder Keg (explosions are
  off)`, `Powder Keg · burning! left-click: pinch out the fuse`.
- **Undo never relights a restored scene** (§33.8.4 amendment): PhysicsHooks gain optional `isIgnitable(id)` (main →
  `circuitParts.isIgnitable`) and `ignitesAt(q, y, r)` (main → `circuits.wouldIgnite`). Undo restores kegs, fuses and charges last,
  each as its own block, and skips (counts in the note) any beside a CAMPFIRE or where `ignitesAt` holds.
- **Undo gives a blasted part back with its settings**: PhysicsHooks gain optional `partState(q, y, r)` (main →
  `circuits.partSnapshot`: the part's non-default store fields and id, read before the event's first write to the cell and kept in
  `PhysicsEvent.parts`) and `restorePart(q, y, r, state)` (main → `circuits.restorePart`, called right after undo writes the part
  back, before the kegs' look-ahead): an NC relay stays NC, a timer keeps its delay, mode and input face, a battery its charge, a
  label its text, a Knife Switch where it was set. **Settings, never running state**: a Clockwork Timer comes back stopped and
  unlatched (`run` and `on` are left out) and a Coherer Receiver unlatched (`on`) — a repeat timer given back running would close
  on its own and light the keg undo had just given back (the "quarry clock": 30 s repeat → igniter → kegs). Only undo restores:
  a part broken and placed again still starts at its defaults (DESIGN-circuits §4.8).
- **Survival**: `POWDER_KEG` keeps the BLAST_BARREL harvest row; old `blast_barrel` item stacks load as `powder_keg` (§58).

## 56. Creative inventory — `src/pickerModel.js` (PURE), `src/pickerUI.js` (DOM)

Amends §20's picker. `PICKER_SECTIONS` (11 sections by block name; unknown or unplaceable names skipped; one-member families
become singles; an "Other" section for anything unnamed), `PICKER_ALIASES` (the Torch answers to "linstock", "slow match", "match",
"pitch torch"; the keg to "barrel", "blast barrel"; …), `buildPickerModel, searchBlocks, layoutPicker (full rows of `cols` slots, the last of a section shorter;
nothing indented, and a CellsRow has no `indent`; an open family's members in drawer rows after its row; Show all flattens; a search
is one flat grid), navigate (← →; ↑ ↓ keep the column or take a shorter row's last slot; PageUp/PageDown, Home/End), pushRecent,
blurbFor, familyLine, pickerCols, normalizeQuery`, `PICKER_SLOT_PX` 56, `PICKER_GAP_PX` 6, `PICKER_COL_W` = `PICKER_ROW_H` 62
(`PICKER_CELL_W`, `PICKER_CELL_H` and `PICKER_INDENT` are gone). `pickerCols(w) = max(4, floor((w + 6) / 62))` (`w` = the scroll
region's `clientWidth − 16`: 14 columns at 1280 × 720). `createPickerUI(doc, els, atlasCanvas, callbacks)`: a scrollable grid of
**56 px rounded square slots** 6 px apart (a 48 px icon, a chunky shadow, a 2 px lift and a honey border on hover — the user chose
square slots: no icon sits on a hexagon in the picker or the device panel), sticky section headers each with a
`.picker-section-icon` chip (`PICKER_HEAD_ICON_PX` 32, a pickerUI export), a rail of 34 px rounded square buttons (a honey ring on
the current section), a family as one slot drawn as a stack of cards (three fanned member icons, a round `.picker-count` badge
and ▸) whose drawer `.picker-drawer` is a rounded honey tray below its row with a notch at `--notch-col` (also `data-tile-col`),
search (Enter picks the first; Esc clears, then closes), drag to a hotbar slot, 20 px round honey slot badges, Show all and a
Recent row. No picker or panel CSS rule uses clip-path. (§48's "no square slot grids" is Survival's screens only.) `menus.js` builds it once and maps `showPicker, hidePicker, isPickerOpen, onPickBlock(id, slot), onPickerClose` onto it
(unchanged for main). `.picker-panel` keeps 980 px and a fixed height of `max(180px, min(880px, 100vh − 8vh − 72px))`.

## 57. The device panel — `src/devicePanel.js` (DOM) and `STATE.DEVICE`

`createDevicePanel(doc, { onChange(key, partial), onAction(key, action), onClose() }, atlasCanvas?) → { open(view), refresh(view),
close(), isOpen(), getKey(), dispose() }`; pure `panelFields(view)`, `clampSetting(k, field, value)`, `readoutPairs`. The third
argument (the 48 px part icon) and the imports circuitStore, circuits (pure helpers) and atlas are adjudicated additions. Survival
palette, rounded `.cc-btn` buttons everywhere (never `.hex-button`, `.mc-button` or `.picker-panel`), `.cc-panel` for the container,
`#device-panel` at z 24. The header icon sits in `.cc-icon`, a 60 px rounded square with a honey border (no hexagon badge); timer
presets are pill chips and segmented controls pills in one rounded track; the 16 wavelengths are `.cc-btn.cc-wave` rounded square
keys (600 m in ember); the battery's charge bar is a small battery with a nub; the reading sits in a rounded inset card; the
input-face picker stays a hexagon DIAGRAM of the cell's six sides (plain wedges, `.cc-face-name` labels outside, a round "top"
button for face 6, the chosen face in honey) — it is not an icon.
Contents: header (icon, name, cell, a 24-character label), live reading, settings by kind (timer: delay + presets, `Pulse | Hold |
Repeat`, input face; relay: `NO | NC` + input face; button: `NO | NC`; transmitter / receiver: the 16-wavelength dial; receiver:
`Pulse | Latch` + the tapper face; switch: `Open | Closed`; battery: the charge bar), actions (Start/Stop, Send, Tap, Refill in
Creative only: chunky keys in the sticky foot, `.cc-foot .cc-actions`, before Done `.cc-done`, so they stay in view and the timer
and receiver panels fit 1280 × 720 — the design put Start/Stop under the timer's settings), About (origin and tip), Done. Esc, Enter in a field and the Shift+R key close it (its own capture-phase listener).
**`STATE.DEVICE = 'device'`** (§23 amendment): main sets it before `controls.unlock()` (pitfall 24). In Creative the world is
frozen under it (`stateSimulates(DEVICE, false)` is false); in Survival it keeps stepping with the controls disabled, and the
reading refreshes every `DEVICE_REFRESH_S` 0.25 s. If the part's cell changes while it is open (a blast, a vortex, a setblock), main
closes it (`panelCellChanged`, from `onBlockChanged` step 5). **Dying with it open** (Survival: a black hole, a zombie, a keg the
timer being set lights): `die()` closes it first (`screenClosedOnDeath(state)` → `'device'`, with the pack screen and the field
book; `closeDevicePanel(false)`: the label flushes, play is not resumed) — its key capture must never outlive it.
`closeDevicePanel` closes a panel still showing in any state, and resumes play only from STATE.DEVICE.

## 58. Circuits integration — `src/main.js` and `src/diagnostics.js`

**Objects.** Session: `circuitStore` (outlives worlds), `infall`, `vortexRenderer`, `circuitRenderer`, `devicePanel`, `droneLoop`,
`pocketChannel` (1), `tipsShown`, `flashState` / `flashKind`, the `ControlLatch`, `rHeldCell`. Per world: `circuits` (null until
`startLoading`). The pure parts are exported for the tests: `makeCircuitHooks, makeBlackHoleWorld, physicsCircuitHooks, rKeyStep,
ControlLatch, rightMouseStep, leftMouseStep, repeatBlocked, hasRAction, kegHintText, burningKegHint, explainLine, snuffsKeg,
panelCellChanged, screenClosedOnDeath, screenFlashLevel, wiringRebuildDue, daylightAt, hotbarFrom`, `FUSE_REBUILD_S` and the texts
`KEG_EXPLAIN, CHARGE_EXPLAIN, SWALLOWED_LINE`. `physicsCircuitHooks` gives `isIgnitable, ignitesAt, partState, restorePart` (§55).
**Renderers.** vortexRenderer and circuitRenderer are created after particles and prewarmed after the falling renderer (neither
adds a light); pigRenderer / zombieRenderer get `PIG_MAX + MAX_INFALL_MOBS` / `ZOMBIE_MAX + MAX_INFALL_MOBS`.
**`startLoading`**: `explosions.onCharge → blackHoles.activate`; `circuitStore.replaceAll(save.circuitParts)`; `new Circuits(store,
hooks)`; `circuits.setEnabled(save.circuits !== false)`, `blackHoles.setEnabled(save.blackholes !== false)`; `world.onChunkGenerated`
also calls `circuits.onChunkLoaded`; `blackHoles.loadFromEdits` then `circuits.loadFromEdits` (settling); `hotbarFrom` maps
BLACK_HOLE (66) to COLLAPSAR_CHARGE.
**`onBlockChanged`** order: black holes, campfires, runes, **circuits**, the device panel (close when its cell changed), survival's
trackers, block physics last. All bookkeeping (pitfall 34).
**`stepPlaying`** additions:
1. **The R key** (Creative, `rKeyStep`): the targeted part's own action (`circuits.interact 'r'`: controls, the Relay's armature,
   the Coherer's tapper, a fuse), else a rune, else the **pocket key** when the selected slot holds a Spark Transmitter (whatever is
   targeted, a keg included; `circuits.pocketSend(pocketChannel, player…)`), else on a keg or a charge the explanation
   (`KEG_EXPLAIN` / `CHARGE_EXPLAIN`, at most once per 4 s). A held R key keeps the Push Button or Relay it pressed held
   (`circuits.hold`) while the crosshair stays on it. **Survival**: `survivalControl.interactKind` gains step 7b (`partR` → `circuit`;
   a Powder Fuse without a Fire Drill → `fuse_hint` `Powder Fuse · needs a Fire Drill (R key)`; lighting one wears the drill once) and
   step 10b (`spark_transmitter` selected → `pocket`); its null case is the rune, then the explanation. **Shift+R** on a part opens
   the device panel (on a rune block, the editor).
2. **The left mouse button**: on a keg burning in place, `explosions.snuff(q, y, r)` instead of breaking (both modes). Creative's
   `leftMouseStep`: a press breaks or snuffs, holding repeats the break every BREAK_REPEAT_S, and a snuff holds the repeat off
   until the button is released (the hold never breaks the keg it just saved).
3. **The right mouse button** (`rightMouseStep`; Survival: `ControlLatch.press` / `holding` at the top of `survivalRight`, before
   the Handbook's read and "use the item in hand"): a press on a control (`isControl`, no Shift) operates it
   (`circuits.interact 'use'`, its message logged, a transmitter's wavelength becomes the pocket wavelength) and latches; while
   latched nothing is placed, used or operated again, except that a Push Button is kept pressed while the crosshair stays on it;
   the hold-repeat never places against a control without Shift; Shift+right-click places as usual.
4. **Placing a part** (both modes): a part with an input face takes `circuits.placementInputFace(q, y, r, inputFaceFromYaw(yaw))`
   — the face back at the player unless a source stands across it (built walking east, battery first, the battery is behind the
   device: worked examples 2 and 5), then the nearest free face round from it; the first placement this session of each part says
   `Tip — <tip>`.
5. **Black holes** run while `size > 0 || busy`: a Creative swallow teleports, the void flash (`hud.setFlashOverlay(0.75, 'void')`),
   `bhSwallow` and `You were swallowed by a black hole!`; Survival → `pendingDeath`. Eaten blocks → `infall.addBlock`. Events, the
   nearest 4 of each type a frame: arm → `bhArm`; flash → the screen-flash trigger `screenFlashLevel(d, facing, covered)` (one
   `raycastHex` from the eye; ≤ 0.75; `flashStep`'s 0.5 s gap), `bhFlash`, 24 white sparks; implode → `bhImplode`, the spherical
   inward burst of 64; collapsed → an outward burst, `bhCollapse`. The 4 nearest vortices within 48 units stream 40 particles/s.
   Swallowed pigs and zombies become infall ghosts; the squeal or knock-out puff comes when the ghost ends.
6. **`stepCircuits`** after the campfires: `circuits.step(dt)`, then `infall.step(dt)` (3 `infall` particles per gone point).
7. **Autosave** also on `circuitStore.version`, `circuits.switchVersion` and `blackHoles.switchVersion`.
**`stepFrame`**: STATE.DEVICE steps the world only in Survival.
**`renderFrame`**: fallingRenderer gets block physics' items, then the charge copies, then the infall (one pooled list, positional
push), and `circuitRenderer.syncMoving` the same list (the devices among it — the charge's swelling and crumpling copy, device
debris — are drawn as models; both renderers are cleared together, `syncMoving(null)`); the flash light is the brighter of the blast's and the charge's (with its colour); shake = blast + `cameraFx`; FOV +
`cameraFx.fov`; `vortexRenderer.sync(blackHoles.vortexViews(eye, 128, 16, 256))`; the wiring is rebuilt (`wireSegments`) when
`geometryVersion` changes or the eye moved 16 units, and when only `burnVersion` changed at most every `FUSE_REBUILD_S` 1 s
(`wiringRebuildDue`; a rebuild near a big wired area costs 10–20 ms and a burning fuse loses a cell every 0.4 s), then
`circuits.geometryBuilt()`; the overlays (within CIRCUIT_OVERLAY_RANGE 64, the wiring's range) synced every frame; the screen flash (`flashStep`); the drone at
the nearest vortex within 24 units (`0.5·(1 − d/24)`, pitch +10 % within 3); pigs and zombies drawn with their ghosts.
**Hints** (`targetHintText`): lit keg entity, zombie, (protected cell), keg (§55), a part (`circuits.hintFor`), Black Hole `Black
Hole · walk straight away · left-click: break its core`, rune. Survival's hint falls through to the same, but shows a keg burning
in place (`burningKegHint`) before any tool requirement: the snuff needs no tool.
**Saving** (§14 amendment): `buildSaveData` adds `blackholes, circuits, circuitParts` (storage writes them after `containers` and
before `meta`; absent → on / none; an older client ignores them). A save with `BLACK_HOLE` edits loads full vortices; `hotbar` 66
loads as the charge; old `black_hole` / `blast_barrel` item stacks load as `collapsar_charge` / `powder_keg`
(`items.ITEM_ALIASES`, read by storage, inventory and containers; `resolveItem` too).
**Pause menu** (§20 amendment): the Devices row (`#pause-devices`, after the Mode row): `[ Circuits: On | Off ]` and `[ Black holes:
On | Off ]`, `menus.setDeviceSwitches({ circuits, blackholes })` on every pause, `onSetCircuits(on)` / `onSetBlackHoles(on)` → the
switch, a click and a toast. **HUD** (§19 amendment): `hud.setFlashOverlay(level, 'white'|'void')`, pure `flashStep` and
`createFlashState`. **Controls sheet**: the merged §7.1 RMB / R / Shift R texts (17 rows).
**CommandContext** (§26 amendment): `circuits` (the world's Circuits; `switch, timer, radio, volts, circuits` and `ignite` use it)
and `blackHoles` (`blackholes [status|on|off|list]`); `give black_hole` explains; `resolveBlock` accepts `BLOCK_ALIASES`.
**Survival data** (DESIGN-circuits §8): harvest rows for every part (wires and fuse 0.2 s, torch 0.3 s, cabinets 1.0 s axe or
1.2 s pick, panel and coherer 0.6 s, charge 1.5 s pick; all drop themselves); materials `pyrite` (coal ore, p 0.25, natural),
`saltpetre` (stone with a pick, p 0.06, natural and `deep`: y ≤ SEA_LEVEL − 14), `sulfur`, `selenium`, `black_powder`,
`carbon_filament`, `iron_filings`, each with an itemArt icon; 25 recipes (§8.2; 114 in all; the Collapsar Charge has none).
**Diagnostics** (§22 amendment): `?ui=device` (a demo timer's panel), `?scene=vortex` (a charge 8 cells ahead, set off 2 s after
loading), `?scene=circuits` (`circuitSceneWrites`: the doorbell, the timed keg, one-key firing and the dusk lamp on flattened stone
10 cells ahead, rows `SCENE_ROW_GAP` 6 apart — more than a keg's blast, so one row's keg leaves the others standing — over
`circuitSceneWrites().bounds` plus 2); the smoke test builds its scene after its own steps (`circuits`: the doorbell rings; `vortex`: one hole 3 s
later); F3 lines `circuitsDebugLine` / `blackHolesDebugLine`; the debug handle adds `circuits, circuitStore, blackHoles, infall`
and the drivers `rightClick(pressed, dt), rightRelease, editTarget, buildScene(name)`.

## 59. Plant shapes — crossed sprites and floor decals (`src/blocks.js`, `src/mesher.js`, `src/tiles.js`)

Amends §2, §10, §16 and §47. The terrain stays hexagonal prisms; only the wild plants and the ground litter change, so grass reads
as grass, not a hex ring.

- **`BlockDef.shape`** — `'prism'` (default), `'cross'` or `'decal'`; `getBlockShape(id)`. Both new shapes draw the block's **TOP
  tile** and carry `icon: 'flat'` (the picker / hotbar shows that tile as a picture). `'cross'`: HONEYBERRY_BUSH(_BARE), TUSSOCK,
  CATTAILS, TUBER_PLANT, PRICKLY_PEAR(_BARE) — `tiles(T.X)` (one tile on all 8 faces; CATTAILS uses CATTAILS_SIDE, so tile 83
  `cattails_top` stays painted but no face names it). `'decal'`: LOOSE_STONES, FALLEN_BRANCHES. FIRE_PIT stays a prism.
  Every other flag (cutout, walk-through, pop-off, harvest) is unchanged.
- **Mesher** (exports `CROSS_PLANES 3`, `CROSS_HALF_WIDTH 0.48`, `CROSS_JITTER 0.05`, `CROSS_ROOT_SHADE 0.72`, `DECAL_Y 0.02`,
  `cellHash(q, r, salt = 0) → [0, 1)`, `emitCross`): a cross cell emits 3 vertical quads (4 verts, 2 triangles each; faceCount
  +3) through the cell centre, 60° apart, turned by `cellHash(wq, wr) · π/3` and nudged ±CROSS_JITTER in x and z by two more
  salts, each CROSS_HALF_WIDTH to either side, from the cell floor y to y + 1; u across the quad, v1 at the floor, v0 at the top;
  normals (0, 1, 0) (lit like a top face); vertex colour FACE_SHADE[FACE_TOP] × tint, × CROSS_ROOT_SHADE on the bottom pair. A
  decal cell emits one top hex face at floor + DECAL_Y. Both go to the block's layer (cutout: alphaTest 0.5, DoubleSide), use the
  top face's tint flag, have no AO and cull nothing (neighbours still treat the cell as non-opaque).
- **Tiles** (tiles.js comments normative): `honeyberry_bush` (79) is a round bush silhouette on alpha 0 (four leaf discs, a 2-px
  stem on rows 13–15 at x 7–8, the lower rows darker) with 6–8 berry clusters inside the leaves; `honeyberry_bush_bare` (80) the
  same silhouette from the same foliage seed, thinned, with twigs; `loose_stones` (102) and `fallen_branches` (103) are drawn
  from ABOVE inside the tile's inscribed hexagon (pebbles with a flint; crossed sticks with twigs, shadows and lichen) so the
  decal reads as litter lying on the ground. `tussock`, `cattails_side`, `tuber_plant`, `prickly_pear(_bare)` keep their art.
- **Icons**: `icon: 'flat'` now also covers the 7 cross plants and the 2 decals.

## 60. Loose items — `src/looseItems.js` (PURE), `src/looseItemRenderer.js` (three); drop and throw

Amends §43–§45, §48, §49 and §26 (commands). What a dig, a pick or a kill gives is no longer added to the pack on the spot:
it flies out of the cell to the player and enters the pack **only when it crosses the player's threshold**.

- **`LooseItems`** (`list`, `count`, `clear`, `spawnDrop(stack, x, y, z, { block?, ghost? })`, `launch(stack, x, y, z, vx, vy,
  vz, { block?, ghost?, power?, hold?, thrower? })`, `inFlight() → ItemStack[]`, `release()`, `step(dt, env)`,
  `serialize()`, `load(list, blockOf?)`). An item is a stack copy, a position (its centre), a velocity and a mode: `pop`
  (POP_S 0.16 s hop: up POP_SPEED 2.6 m/s, sideways ≤ POP_SIDE 0.8), `home` (straight at the chest point PICKUP_CHEST 0.9
  above the feet, HOME_SPEED 2 + HOME_ACCEL 26·t up to HOME_MAX 16 m/s; within **PICKUP_RADIUS 0.6** it is collected, and
  after HOME_MAX_S 3 wherever it is), `fly` (gravity ITEM_GRAVITY −16, in water at most WATER_SINK 1.5 down and a drag;
  sub-steps of ≤ MAX_STEP 0.1 m; per axis against `env.solid` with ITEM_RADIUS 0.12; a bounce keeps BOUNCE 0.3, a landing
  slower than LAND_SPEED 3 settles) and `rest` (falls again when the cell under it goes; within COLLECT_RADIUS 1.5 of the
  chest point, after its `hold`, and when `env.room(stack)`, it homes). A thrown or dropped item has hold THROW_HOLD_S 1.2
  and `away` false: it is collected only after the player has once been more than COLLECT_RADIUS + AWAY_MARGIN 0.5 from it
  (a dropped stack is never picked straight back up).
  A collect that returns a leftover (a full pack) puts it at the player's feet as a falling item with that hold. With
  `env.player` null (dead) or no `env.collect` (Creative) a real homing item falls instead. Items whose column is not
  loaded (`env.loaded`) are frozen; below FLOOR_Y −8 they are gone. Items a callback adds during a step are kept.
- **Ghosts** (Creative): the animation only — never collected, gone at the threshold, fade GHOST_REST_S 1.2 after landing,
  at most GHOST_MAX 48 (the oldest goes). Creative breaks spawn a ghost of the broken block (liquids none); Creative throws
  a ghost of the hotbar block and takes nothing.
- **Projectiles**: `power > 0` and at least HIT_MIN_SPEED 4 m/s: each sub-step tests `env.hitMob(segment)` first; a hit calls
  `env.onHit(item, mob)` once (true: the item breaks and is removed), spends the power, and bounces it back; a wall or the
  ground also spends it. **`throwOf(key)`**: STONE_KEYS (rock, flint, obsidian_shard) THROW_ROCK `{ speed 13, power 1 }`;
  DART_KEYS (`flint_dart`) THROW_DART `{ 21, 2 }`; any spear (ToolDef.type 'spear') THROW_SPEAR `{ 17, 4 }`; anything
  else THROW_CHUCK `{ 6, 0 }` (a block or a stick is just chucked a short way). Main: a zombie takes `zombies.hit(zb, from,
  power)`; a pig `pigs.wound(pig, power, …)` in Survival (`pigs.hit` in Creative); kills fly their drops to the player; a
  dart breaks with DART_BREAK_P 0.3; a spear takes 1 wear (it breaks at 0: toolBroke).
- **Main**: `flyStacks(stacks, x, y, z)` replaces giveStacks for digs (finishDig), picks (pickAt), a broken basket's or
  fire's contents and mob drops; finishDig and pickAt check `pack.canGive([...loose.inFlight(), …])`. On arrival
  `collectLoose`: `pack.add`, `hud.addPickup(key, n, pickupFrom())` (the token starts just below the crosshair) and the
  SOUND_PICKUP blip; leftovers keep leftBehind's line. `stepLoose(dt)` runs after the bodies resolve. Drawing: block items
  (`looseBlockOf`: a block item's meshed block, the ripe bush for the bush items) go through fallingRenderer at
  LOOSE_BLOCK_SCALE 0.25, spinning (and bobbing at rest); every other item is a Sprite of its item icon (SPRITE_SIZE 0.38,
  per-key SpriteMaterial, alphaTest 0.5). `die` and entering Creative call `release()`.
- **Debug handle**: `__caelancraft.loose` (live) and `handAction(kind, n)`.
- **Keys** (controls.GAME_KEYS + `KeyQ`, `KeyG`): **Q** drops one of the item in hand in front of the feet (DROP_SPEED 3
  forward, 2 up: it lands about 2 m ahead), **Shift+Q** the whole stack; **G** throws one where the crosshair points (`throwOf` speed along the
  look, +1.5 up, plus the player's velocity) from just in front of the eye (from the eye when that point is solid). The
  Handbook is never dropped or thrown (KEEP_REFUSED). The title sheet keeps 17 rows: `Q / G` joins, and F3 and M share one row (`F3 · M`).
- **Commands** (console only): `drop [count|all]` and `throw [count]` (1–THROW_MAX 16, one after another with a little spread)
  through `ctx.hands.act(kind, n) → { ok, message }`; without `hands` they fail.
- **Items**: `flint_dart` "Flint Dart" (material, stack 16, an itemArt icon); recipe `flint_dart` at hand: flint + stick +
  plant_fibre → 4, hammer 1, 2 s (115 recipes; 44 at hand).
- **Save**: `survival.loose` — `[{ k, n, d?, x, y, z }]` (storage `normalizeLooseJSON`: canonical key order, x y z rounded
  to 3 places, bad entries dropped with `survival.loose[i]: invalid, dropped`, at most LOOSE_SAVE_MAX 2000), written only
  when non-empty, so every older save is unchanged. Loaded items fall where they were (hold 0). Ghosts are never saved.

## 61. Zombie kinds and the cartoon zombie — `src/zombies.js`, `src/zombieRenderer.js`

*The model described here was replaced by §74 and then by §104 (the hex-faceted zombies); the kinds, spawning, hordes and the
animation's angles stand.*

Amends §39 (and §26's `summon`). The zombie is no longer four hexagonal-prism blocks with atlas tiles (tiles 240–245 stay
painted, unused).

- **Kinds** (`ZOMBIE_KINDS` walker | runner | alpha; `Zombie.kind`, `Zombie.rallied`; `kindOf(zb)` → 'walker' for anything
  else; `statsOf(zb)` → `KIND_STATS[kind]`): walker `{ chase ZOMBIE_CHASE_SPEED, hits ZOMBIE_HITS 4, damage 1, groan 1,
  drops 1 }`; runner `{ chase 1 with sprint (SPRINT_SPEED), factor 0.95, hits 3, damage 1, groan 0.7, drops 1 }`; alpha
  `{ chase 1, factor 0.97, hits 12, damage 1.75, groan 1.4, drops 3 }`. While chasing (or avoiding a fire) `input.forward =
  chase` (a rallied walker 1), `input.sprint = sprint`, `input.speedFactor = factor`; wandering is unchanged (sneak speed).
  `hit` and `knock` knock out at `statsOf(zb).hits`; an alpha needs a knock of ALPHA_KO_KNOCK 1.6 × ZOMBIE_KO_KNOCK to go at
  once. Groan intervals × `groan`.
- **Spawning**: `spawn(x, y, z, yaw, kind = 'walker')`; a natural spawn is a runner with RUNNER_P 0.12. **Hordes**: every
  HORDE_CHECK_S 2 (`_hordeCheck`) walkers within ALPHA_RALLY 14 of an alpha are `rallied`; then, while fewer than ALPHA_MAX 1
  alphas exist, the first runner with at least HORDE_SIZE 6 zombies (itself included) within HORDE_RADIUS 10 becomes the
  alpha with ALPHA_CONVERT_P 0.03 (its hits reset to 0) and is pushed to `events.alphas`.
- **Main**: a strike hurts `round(Σ ZOMBIE_DAMAGE × damage)`; a knocked-out zombie's drops are rolled `drops` times
  (`zombieDrops`); `events.alphas` → one chat line, `SOUND_ROAR` (zombies.js, audio.playRecipe data) and a dark red dust puff.
  `summon pig|zombie|runner|alpha|watcher [q y r]` (`zombie` = a walker).
- **Model** (zombieRenderer; per-vertex colours, `boxesGeometry(boxes)` merges `[w, h, d, x, y, z, colour, rotZ?]` boxes;
  `zombieGeometries()` → leg, torso, arm, head, eyes): legs (LEG_H 0.66, at ±LEG_X 0.12) in ragged trousers with shoes and
  a bare ankle; a torso (TORSO_W 0.5 × TORSO_H 0.6 × TORSO_D 0.28) in a torn shirt with a belt, a collar, a hole and a flap,
  and a neck; arms (ARM_L 0.58, from shoulders at ±SHOULDER_X 0.32, SHOULDER_Y) with sleeves and hands; a big head (HEAD_W
  0.5 × HEAD_H 0.46 × HEAD_D 0.44) with mismatched googly eyes and pupils, cocked brows, a nose, a crooked mouth with two teeth,
  ears and hair tufts on its −Z face. MODEL_HEIGHT ≤ ZOMBIE_HEIGHT. InstancedMeshes `zombie-legs` (2 per zombie),
  `zombie-arms` (2), `zombie-torso`, `zombie-head` with instance colours, their `-hurt` / `-burn` twins, and
  `zombie-alpha-eyes` (MeshBasicMaterial ALPHA_EYES, drawn on each alpha's head). Kinds: tint KIND_TINT; runner narrower
  (RUNNER_WIDTH 0.88 in x and z), alpha ALPHA_SCALE 1.22. Animation: legs swing with walkPhase (walker 0.5 with the right
  leg's stride × 0.55 — a limp; runner 0.95; alpha 0.55); the torso leans (walker −0.08, chasing −0.17, runner −0.42, alpha
  −0.3) and sways, lurching LURCH −0.32 × sin(π·swing/SWING_S) after a strike; the arms reach out (1.5 rad + a bob, minus
  0.6 × lean) — a runner's pump instead — and swipe up 0.55 rad in a strike; the head lolls by `tilt` and looks up against the
  lean. `renderScale` / `renderSpin` as before. The atlas argument is ignored.

## 62. Light — sky and block light per cell (`src/light.js` PURE, `src/lightShader.js` three; chunk, world, mesher, renderer, main)

Amends §1, §5, §6, §9, §10, §17 and §23. Being underground is dark in the daytime; glowstone, campfires and torches light
what is around them. Before this, chunk faces were lit only by the DirectionalLight (sun / moon) and the HemisphereLight, so
a cave at noon was as bright as the surface.

- **Levels.** Every cell has a SKY level and a BLOCK level, 0..LIGHT_MAX (15). A lit chunk holds them in `chunk.light`
  (Uint8Array(CHUNK_VOLUME), index = localIndex, one byte = `sky << 4 | block`), with `chunk.lightTop` (per column: the
  lowest y of the unbroken run of sky-15 cells from the top of the world, WORLD_HEIGHT when the top cell is dark) and
  `chunk.lightSlot` (the engine's handle). `FULL_SKY = 0xF0` (15, 0) is what unloaded space, a chunk without light and
  everything above the world read as; below the world reads 0. The light is cached with the chunk and goes when it unloads.
- **Propagation** (`LIGHT_OPACITY[id]`, `LIGHT_EMISSION[id]`): a breadth-first flood over a cell's 8 neighbours (6 sides,
  up, down). Entering a cell costs `max(1, opacity)` levels; opacity LIGHT_MAX (every `isOpaque` block) takes no light.
  Sky light enters at the top of the world at 15 and **falls straight down for free** from a sky-15 cell into a cell of
  opacity 0 (air, glass, plants, litter, campfire, thin parts, device models), so an open column is 15 down to the first
  opaque or dimming cell; from there it floods sideways and down. Leaves (`isLeaves`), the whole water family and ice have
  opacity 1 (LEAVES_ / WATER_ / ICE_LIGHT_OPACITY): no free fall through them — a lake's floor d cells down gets 15 − d,
  the column under a single leaf is lit sideways at 14. Emitters hold their level in their own cell, opaque or not:
  GLOWSTONE 15, CAMPFIRE 14, TORCH 13 (GLOWSTONE_LIGHT, CAMPFIRE_LIGHT, TORCH_LIGHT; the Torch always burns,
  circuitParts). A cold FIRE_PIT, the FILAMENT_LAMP and every other block emit nothing.
- **`LightEngine(source)`** (`source.getChunkData(cq, cr)`; World is the source): `lightChunk(chunk)` → Chunk[] — the sky
  column pass, the emitters, seeds only where light can move (a lit cell beside a darker see-through one, inside the chunk
  and both ways across every border with a loaded, lit hex neighbour), then one flood, which may brighten the neighbours
  too; `releaseChunk(chunk)`; `clear()`; `noteChange(chunk, li)` (a written cell, after the write); `flush()` → Chunk[] —
  every noted cell is darkened and the standard removal flood runs with the old levels (a neighbour no brighter than the
  lost level goes dark too, and so does a sky-15 cell straight below a lost 15; brighter ones re-seed), then the emitters,
  the top of the world and every noted cell's neighbours re-seed one flood, and the edited columns' `lightTop` is
  recomputed; `hasPending`, `chunkCount`, `version` (bumps whenever a level changed); `get(q, y, r)` (packed), `skyAt`,
  `blockAt`, `sampleWorld(x, y, z)`; `fillVolume(q0, r0, n, out)` (layout `((dq·n) + dr)·WORLD_HEIGHT + y`; FULL_SKY where
  nothing is lit). Both operations return the chunks whose meshes may show the change: a changed cell's chunk and, for a
  cell on a chunk border, the chunks across it (their faces sample it). Helpers: `lightOpacity(id)`, `lightEmission(id)`,
  `skyLevel(p)`, `blockLevel(p)`, `lightBrightness(level)` = x / (1 + LIGHT_CURVE_K·(1 − x)) with x = level / 15 (1 at 15,
  0.5 at 12, 0.18 at 7, 0 at 0) — the curve the shaders use.
- **Unloaded neighbours count as nothing** (no cells, no light), not as sky-lit borders. Adding a chunk can then only ADD
  light anywhere, so loading never needs a removal pass, and the result does not depend on the order chunks load in (tested
  against a brute-force reference). Light that should arrive from a chunk that is not loaded yet arrives when it loads, and
  the meshed chunks it reaches re-mesh lazily. A meshed chunk always has its six hex neighbours loaded (§9.1), so only light
  routed through a neighbour from two chunks away (a corner path, rare) can arrive late. Light an unloaded chunk gave its
  neighbours stays there (the same light returns when it reloads; an edit near the border re-floods it from what is loaded).
- **World** (§9): `world.light`; `_generate` lights each chunk as it registers it (before `onChunkGenerated`) and lazily
  dirties every OTHER meshed chunk the light reached; `setBlock` (and `importEdits` into a loaded chunk) notes the cell;
  **`update()` starts with `flushLight()`** (step 0, before unloading and meshing), so every mesh it builds sees light that
  matches its blocks, and a batch of physics writes is re-lit once per frame, not once per write. Chunks dirtied only by
  light are dirtied lazily ('coalesce' when every write of the batch was a 'coalesce' one); the written cells' own chunks
  keep the write's flag (§9.2), so a player's edit and the light around it re-mesh at once. `lightAt(q, y, r)` flushes
  first.
- **Mesher** (§10): every layer has `light` (Uint8Array, 2 per vertex, sky·17 and block·17: whole levels are exact, 255 =
  15). A second padded 18×18×WORLD_HEIGHT volume is filled from the chunks' `light` (FULL_SKY without). A vertex's level is
  the MEAN over the face's front cell — the face's own cell when the front is opaque (a lowered water surface under a block)
  — and those AO samples that are not opaque: a side vertex adds the third cell, the front cell at ly ± 1 and the third
  cell at ly ± 1 (that diagonal only when the two sides are not both opaque); a cap corner adds its two side cells at
  ly ± 1; the cap centre is the mean of its corners. Cross plants and decals use their own cell's level. An emitter's own
  faces carry at least its emission (glowstone's faces are 255). Why per-vertex smoothing rather than one level per face:
  it reuses the AO samples, costs ≈ 0.4 ms of a real chunk's ≈ 3.2 ms, and flat per-face levels show hard hexagonal steps
  across every floor and wall a light falls on.
- **Shaders** (`lightShader.js`): `applyChunkLight(material)` (the three chunk materials: attribute `caelLight` →
  `vCaelLight`, cache key 'caelancraft-chunk-light'); `installObjectLighting()` (createRenderer, once per page) gives
  `THREE.Material.prototype` an onBeforeCompile that patches every MeshLambert / Phong / Standard / Toon material WITHOUT one
  of its own — pigs, zombies, the Watcher, falling blocks and loose block items, campfire and circuit models — to read
  `vCaelLight` per vertex from the **light volume**: an R8 `Data3DTexture` of LIGHT_VOLUME_QR × LIGHT_VOLUME_QR columns
  (q, r) × WORLD_HEIGHT around the camera (width = y, height = r, depth = q; the packed byte), sampled at the vertex's world
  position + 0.3 along its normal, or 0.5 above it when that is brighter (feet on a floor, a block on the ground); outside
  the volume everything reads open sky. Fragment (both): `caelSky = curve(sky)`, `caelBlock = curve(block) · (1 −
  BLOCK_LIGHT_DAY_WASH · caelDaylight · caelSky)`; three's `lights_fragment_begin` is patched so the DirectionalLight colour
  (and a SunLight's) and every HemisphereLight irradiance are × caelSky, and the irradiance gains `BLOCK_LIGHT_COLOR` (sRGB
  → linear) × BLOCK_LIGHT_INTENSITY × caelBlock + LIGHT_FLOOR × (1 − caelSky) — through the material's diffuse term, so ×
  the texture albedo and the vertex colour (shade, AO, tint). PointLights (the campfire pool, the flash) are untouched. The
  day / night cycle stays in the lights' computeSky intensities and the `caelDaylight` uniform (SkyState.daylight): nothing
  re-meshes when the time changes. Sky 15 with no block light ⇒ caelSky = 1 and nothing added: the surface by day and by
  night looks exactly as before. `patchLightsFragmentBegin` throws when three's chunk has lost one of its anchors (tests
  check the installed three).
- **Renderer** (§17): `setLightField(field | null)` (`{ version, fillVolume }`; null → the volume is off: open sky);
  `render()` keeps the volume centred: refilled when the camera's cell is LIGHT_VOLUME_RECENTRE (hex distance) from its
  centre, or — at most every LIGHT_VOLUME_MIN_S — when `version` changed. `buildLayerGeometry` adds `caelLight`
  (normalised Uint8 × 2; a layer without `light` gets open sky, 255 / 0). `setSky` sets `caelDaylight`.
- **Main** (§23): `renderer.setLightField(world.light)` right after creating the world. Nothing else.
- **Config** (section "Light (§62)"): LIGHT_MAX, GLOWSTONE_LIGHT, CAMPFIRE_LIGHT, TORCH_LIGHT, LEAVES_LIGHT_OPACITY,
  WATER_LIGHT_OPACITY, ICE_LIGHT_OPACITY, LIGHT_CURVE_K, LIGHT_FLOOR, BLOCK_LIGHT_COLOR, BLOCK_LIGHT_INTENSITY,
  BLOCK_LIGHT_DAY_WASH, LIGHT_VOLUME_QR, LIGHT_VOLUME_RECENTRE, LIGHT_VOLUME_MIN_S.
- **Imports** (§1): light → config, hex, blocks; lightShader → three, config; world → … + light; mesher → … + light;
  renderer → … + lightShader. Tests: `tests/unit/light.test.js`.
- **Cost**: lighting a real worldgen chunk takes ≈ 0.6–1 ms in Node, outside worldgen and the mesher (their ≤ 8 ms and
  ≤ 25 ms budgets are unchanged); an edit's flush is a local flood; a volume refill copies 64·64 columns and uploads 512 KB.
- **Not yet** (follow-ups): the Filament Lamp's light (its brightness lives in circuits.js; it needs an emission hook and a
  `noteChange` when a lamp crosses lit / unlit — pitfall 33: at most a few re-meshes a second); burning fuses and kegs;
  coloured block light; the campfire's PointLight now adds to its block light (kept for the flicker).
## 63. Loose item despawns — `src/looseItems.js`

Amends §60. A real item lying loose (`fly` or `rest`: thrown, dropped, turned away by a full pack, or loaded from a save)
ages by dt while its column is loaded (`LooseItem.age`; drops flying home and ghosts never age; frozen items do not age).

- **Timer**: at LOOSE_DESPAWN_S 300 it despawns (`env.onDespawn(it, 'time')`). For the last LOOSE_BLINK_S 10 it blinks:
  `blinkHidden(it, time)` is true for every other 1 / (2 × LOOSE_BLINK_HZ 4) s, and both main's block-item loop and
  looseRenderer skip it then.
- **Fire**: a real item whose centre is in a lit fire (`env.burning`; main: the cell is a CAMPFIRE) despawns at once
  (`'fire'`: main puffs smoke and plays the sizzle).
- **Cap**: after each step, past LOOSE_MAX 256 real items the oldest lying ones (by age) despawn (`'cap'`).
- **Clear**: `despawnNear(x, y, z, radius = Infinity, onDespawn?)` despawns the lying real items within radius (`'clear'`)
  and returns how many; drops flying home and ghosts are spared. Command `despawn [radius]` (radius 0–256; none: all) —
  around the player from the console, around the rune's cell from a Rune Block (so a rune trigger can sweep an area);
  through `ctx.loose.despawnNear`; without `loose` it fails.
- **Save**: `survival.loose` entries gain `a` (whole seconds lying loose, 1–LOOSE_AGE_MAX 300; 0 is not written), in the
  key order `k, n, d?, a?, x, y, z`; `load` restores it as the age.

## 64. Normative tool names — `src/items.js` and everything that names a tool

The tools carry their everyday names (amends §43–§47 and every table that lists them): `hammerstone` → **`stone_hammer`**
"Stone Hammer", `stone_chopper` → **`stone_axe`** "Stone Axe", `digging_stick` → **`wooden_shovel`** "Wooden Shovel", every
`*_spade` → **`*_shovel`** "… Shovel", and the tool type `spade` → **`shovel`** (TOOL_TYPES, harvest rules, recipe tool
requirements, itemArt's TOOL_ART and paintShovel). Recipe ids follow their outputs. Old keys read through `ITEM_ALIASES`
(`canonicalItemKey`): saved pack, wear, basket, remains and loose stacks and typed item names (`pack add hammerstone`) land
on the new keys. Prose in CONTRACTS, DESIGN-survival and the handbook uses the new names.

## 65. Zombies by day and by night; leaps — `src/zombies.js`, `src/zombieRenderer.js`

Amends §39 and §61. **Daylight no longer burns zombies**: `burn` stays 0, `smoking` false, `events.ignited` and
`events.burned` stay empty (kept for compatibility). The sun check still sets `exposed` (open sky, out of water, by day), and
`daylit = exposed`; a zombie in shade, underground or at night is at full strength.

- **Dormant walkers** (`isDormant(zb)`: a walker, daylit, `provoked` 0, not `rallied`): `_think` keeps it idle in place (no
  wandering), and `_canChase` wakes it only for a player within WALKER_WAKE_RANGE 4 (instead of ZOMBIE_SIGHT). `hit` and
  `knock` set `provoked = PROVOKE_S 20` (it counts down each update); a walker within ALPHA_RALLY of an alpha is rallied.
  The renderer draws a dormant walker with its arms hanging (reach 0.12) and its head drooped (−0.45 rad).
- **Gait** (`gaitOf(zb)` → `{ chase, sprint, factor }`): a daylit runner shambles — `{ ZOMBIE_CHASE_SPEED, no sprint, 1 }` —
  but keeps the normal sight and reach; a daylit alpha keeps `chase 1` with DAY_ALPHA_FACTOR 0.82; otherwise its kind's
  stats (a rallied walker chases at 1). **Damage** (`damageOf(zb)`): an alpha's DAY_ALPHA_DAMAGE 1.25 by day, else its
  kind's; main hurts `round(Σ ZOMBIE_DAMAGE × damageOf)`.
- **Leaps** (`maxClimb(zb)` from CLIMB): walker 1 / 1, runner 2 at night / 1 by day, alpha 4 at night / 2 by day (cells).
  `_climbAt(zb, getBlock, q, fy, r)` → the height of the solid run starting at the cell ahead when it is ≤ maxClimb, with
  two open cells on top and, for a leap of 2 or more, open cells over its own column up to fy + h + 1; else 0. `_safeAhead`
  accepts a climbable wall; in `update` a wall of 1 is the normal hop (`input.jump`), one of h ≥ 2 sets
  `vy = sqrt(2 × −GRAVITY × (h + LEAP_MARGIN 0.35))` from the ground.
- **Block light** (§86) is a weaker kind of day: it multiplies `gaitOf().factor` and `damageOf()`, and gives the day
  climb from light 8 up; `daylit`, dormancy and the burrow are the sun's alone.

## 66. Raw water poisons; boiling makes it safe — `src/vitals.js`, `src/items.js`, `src/survival.js`

Amends §45 (sickness, gulps) and §43 (food). Sickness is now called **Poisoned** (the status label; hud maps it to the
`sick` class). Its rates and effects stand (SICK_S 45 s per case up to SICK_MAX, SICK_DPS 0.15 HP/s never below SICK_FLOOR
10, no regeneration, hunger and thirst ×SICK_FACTOR 1.6), and every case now also hits at once: `makeSick` adds
POISON_THIRST −8 Hydration and POISON_HUNGER −4 Nourishment (clamped). Raw water is the risk: a hand gulp of fresh water
poisons with GULP_FRESH_SICK **0.06** (was 0.01); a Pot of Water (`pot_water`) with `sick` **0.2** (was 0.03). Boiling stays
the cure: `pot_water` on a campfire's centre spot becomes `pot_boiled` (sick 0) in 15 s (cooking FIRE_TRANSFORMS, unchanged).
`SICK_MESSAGE` is "Your stomach turns: you are poisoned."; the first raw-water poisoning of a session (a gulp, or a Pot of
Water) also logs `BOIL_TIP`. The handbook's numbers follow from the constants.

## 67. The Workbench — advanced circuits come later (`src/blocks.js`, `src/tiles.js`, `src/crafting.js` and the station lists)

Amends §47, §50 and DESIGN-circuits §8.2. A new workplace block **WORKBENCH 115** (`workbench`, "Workbench", appended so ids
stay positional; **BLOCK_COUNT 116**), a solid wood-sounding prism with tiles **195 `workbench_side`** (the bench front:
oak top, drawers with brass knobs, an iron vice, a coil of copper wire, legs before a dark recess) and **196
`workbench_top`** (planks with a flask, a wire coil, a cell and screws), bottom OAK_PLANKS (TILE_IDS 152). It is a station
everywhere the others are: `isStation`, crafting `STATION_IDS` (… 'forge', **'workbench'**), `STATION_BLOCKS`,
`STATION_NAMES` ("Workbench"), survivalControl `STATION_OF_BLOCK` / `STATION_TABS` and packUI `STATION_TABS` (tab
"Bench"), the picker's Workplaces family and PICKER_ORDER (after FORGE; 100 entries), harvest (axe tier 1, 3.0 s, drops
itself), and the handbook's workplace and recipe tables.

- **Recipe**: `workbench` at hand — 5 #planks + 2 steel_bar + 2 glass + 12 copper_wire + 2 tin_ingot, hammer 5, 20 s (after
  the Forge).
- **At the Workbench** (8), each built on an elementary part: relay (knife_switch + wrought_iron + 6 copper_wire, hammer 4),
  selenium_panel (terminal_board + selenium + glass + 3 copper_wire), igniter (terminal_board + carbon_filament + 2
  copper_wire + fired_brick), clockwork_timer (terminal_board + steel_bar + 3 bronze_ingot + glass, hammer 5),
  electric_bell (push_button + relay + steel_bar, hammer 4), blasting_machine (push_button + terminal_board + 2 steel_bar +
  12 copper_wire, hammer 5), spark_transmitter (push_button + relay + voltaic_battery + 12 copper_wire + 2 bronze_ingot,
  hammer 3), coherer_receiver (relay + terminal_board + glass + 6 iron_filings, hammer 3).
- **Unchanged**: the elementary parts (knife_switch, push_button, terminal_board, voltaic_battery at the stump), the
  consumables (powder_fuse, torch and the wires at hand; copper_wire, black_powder, iron_filings and the powder_keg at the
  stump), the filament_lamp (bloomery) and the materials. 116 recipes: hand 44, stump 20, kiln 24, bloomery 5, forge 15,
  workbench 8.

## 68. A longer, kinder day — `src/config.js`, `src/daynight.js`, `src/zombies.js` and the time users

Amends §8 (day/night), §39, §40, §45 (climate) and §65. **One real minute is one game hour**: DAY_LENGTH_SECONDS **1440**
(24 real minutes), the clock linear (`advanceTime` unchanged in form). **DAYLIGHT_HOURS 15** centred on noon: SUNRISE_TIME
0.1875 (04:30), SUNSET_TIME 0.8125 (19:30); DAYTIME_SECONDS 900 (15 min) and NIGHT_SECONDS 540 (9 min).

- **Sky on solar time**: `solarTime(clock)` maps the clock piecewise linearly onto the SPEC-gameplay §6 solar day (midnight
  0 → 0, SUNRISE → 0.25, noon → 0.5, SUNSET → 0.75); `clockTime(solar)` is its inverse. `computeSky` interpolates the
  keyframes at the solar time (`SkyState.time` stays the clock, new `SkyState.solar`), `sunDirection` uses
  θ = (solarTime(t) − 0.25)·2π, the stars turn with `sky.solar`, and `isDayTime` / `isDay` are SUNRISE ≤ t < SUNSET.
  `realSecondsBetween(from, to)` gives real seconds between clock times.
- **Everything else that meant 06:00 / 18:00 follows**: climate DAY_START / DAY_END (the sun's warmth) = SUNRISE_TIME /
  SUNSET_TIME; the Watcher's `nightKey` turns at SUNSET_TIME and WATCHER_CHECK_CHANCE spreads over NIGHT_SECONDS; `time set
  day` / `night` are SUNRISE_TIME / SUNSET_TIME; the handbook's first-day line reads the sunset and the hour from config.
- **Zombies**: natural spawning stays night-only, every 14–36 s (ZOMBIE_SPAWN_INTERVAL_MIN_S / MAX_S, was 8–20) so a
  9-minute night brings about as many as the old 5-minute one. ZOMBIE_CHASE_SPEED **0.7** (≈ 3.0 m/s, was 0.82). **By day
  the idle ones burrow away**: a zombie that is daylit and not chasing adds dt to `daylitFor` (shade or night winds it down);
  at its own `burrowAt` (DAWN_BURROW_MIN_S 10 + up to DAWN_BURROW_RAND_S 20, drawn at spawn) it is removed and pushed to
  `events.burrowed` (main: a soil-coloured dust puff, no sound). One chasing you stays (nerfed, §65) until it gives up.
- REGROW_MEAN_S stays 600 (a picked bush now regrows in about 10 real minutes, under half a game day).

## 69. Animals — `src/animals.js` (PURE), `src/animalRenderer.js` (three); snares; wary pigs

> **§88 amendment (animals that live in the world):** no herd appears near the player and no animal despawns: every
> animal lives in a 64 × 64-cell zone (populations.js), live near the player (at most LIVE_MAX 64, ANIMAL_MAX is 64) and
> a dormant record far away; populations grow by births (a male and a female, food and water near, the logistic curve)
> and wanderers. Cattle and sheep are tamed by three feeds (pigs too, `Pigs.feed`); every animal has a sex and an age.
> HERD_CHECK_S, HERD_CHANCE, HERD_TARGET, HERD_RADIUS, HERD_MIN, HERD_MAX, DESPAWN_DIST and PIG_REPOP_* below are retired.
> The save field `animals` is read but no longer written (`fauna`).

> **v0.16 amendment (stalking from behind):** an animal sees `WARY_VIEW_HALF_ANGLE` (120°) to either side of where it
> faces (`coords.isBehind(yaw, dx, dz, halfAngle)`); the third of the circle at its back is blind. A SNEAKING player in
> that arc (`animals.blindTo(a, player)`) is noticed at `WARY_BEHIND_FACTOR` (0.5) of the sneaking distance:
> `noticeRange = notice × SNEAK_NOTICE × BEHIND_NOTICE`. Walking or sprinting from behind changes nothing (it hears you),
> and an animal that turns its head sees you at once. Pigs follow the same rule. So a deer (16 walking, 6.4 sneaking)
> can be reached from behind (3.2 cells). The guide's "How near you can come" table has a "From behind" column.
>
> **v0.16 amendment (reach by tool):** in Survival a STRIKE reaches as far as what is in the hand
> (`survivalControl.STRIKE_REACH`, cells from the eye to the body): bare hands (and anything that is not one of these
> tools) 2, knife 3, hammer 3, axe 4, pick 4, shovel 4, sword 5, spear 6. `strikeReach(tool)`; `STRIKE_REACH_MAX` 6. The
> crosshair looks for a mob up to `max(REACH, STRIKE_REACH_MAX)` away, so a far mob still takes the crosshair and its
> hint, but LMB strikes it only within the hand's reach; beyond it the hint reads `Deer · out of reach: your Flint Knife
> reaches 3 cells` and nothing is hit or worn. Digging, placing, picking and R (feeding, shearing, riding) keep
> `REACH` 5; Creative strikes within `REACH`. So a deer stalked from behind (3.2) takes an axe's reach or more, and in
> front of it (6.4 sneaking) only a thrown weapon.

Cattle, sheep, horses and wolves: bodies through stepPlayer like the pigs (§30), in `Animals` (`list`, `spawn(kind, x, y,
z, yaw)`, `remove`, `update(dt, world) → events`, `wound`, `feed`, `shear`, `mount` / `dismount` / `ride`, `raycast`,
`export` / `load`, `validateAnimalsJSON`). At most ANIMAL_MAX 24.

- **Species** (`SPECIES`): cow (r 0.44 × h 1.3, health 10, notice 9, runs 1.0 × WALK_SPEED, herd 2–4), sheep (0.36 × 0.95, 6,
  10, 1.1 × walk, 2–4), horse (0.44 × 1.55, 12, 13, 1.45 × SPRINT_SPEED, 2–3, tame 3), wolf (0.3 × 0.8, 8, 11, 1.15 × sprint,
  2–3, tame 3). `lure`: PLANT_LURE (wild_tuber, honeyberries, tussock, cattail_root) for the grazers, MEAT_LURE (pork, beef,
  mutton, raw or roast) for the wolf. physics gains a body's optional **`speedScale`** (on foot only).
- **Wary** (`noticeRange`): a wild animal runs from an on-foot player nearer than its `notice` — × SNEAK_NOTICE 0.4 when the
  player sneaks, × SPRINT_NOTICE 1.35 when sprinting (config WARY_*_FACTOR) — and the others of its kind within HERD_ALARM
  12 run with it (`events.startled`), until the player is CALM_FACTOR 2.2 × notice away. Running, it swings aside at an
  edge, water, a wall or a fire. A flying player scares nothing.
- **Lure and feed**: the player holding its food (`world.heldKey`) and not sprinting: it does not run and comes within
  LURE_STOP 2.2 from LURE_RANGE 11. `feed(a, key)`: cattle and sheep stay calm FED_CALM_S 40; a horse or a wolf gains trust
  and is **tamed** at its `tame` feeds; food heals a tame animal 3.
- **Tame**: never runs, never despawns. A tame horse grazes within HOME_RANGE 4 of where it was left and is ridden: `mount`
  makes its body RIDER_HEIGHT 1.25 taller, `ride(a, input, getBlock, dt)` steers it by the rider's input at RIDE_SCALE 1.55 ×
  the walking / sprinting speed, hopping ledges and leaping RIDE_LEAP 2.2 cells on jump; the rider sits SADDLE_Y 1.15 above
  its feet. A tame wolf follows beyond FOLLOW_NEAR 3.5 (running beyond 9, brought back beyond FOLLOW_TELEPORT 32), sits when
  told, and goes for a `world.threats` body within WOLF_GUARD 9: `events.bites` every WOLF_BITE_S 1 within 1.25 (main:
  `zombies.hit` with WOLF_BITE 2).
- **Hunting**: `wound(a, power, fromX, fromZ)` → 'hit' | 'dead' | null (ANIMAL_HURT_S 0.5 flash; knockback; the herd runs
  HIT_FLEE_S 6). Main: like a pig only a tool wounds (a bare hand shoves), thrown stones, darts and spears wound, a tame
  animal is not struck; drops fly to the player — harvest MOB_DROPS cow (raw_beef 3–5, rawhide 1–2), sheep (raw_mutton 1–2,
  wool_white 1–2), horse (rawhide 1–2), wolf (rawhide 1). `shear(sheep)` → SHEAR_WOOL 1–2 wool, regrown in SHEAR_REGROW_S 300
  (main: R with a knife in the pack; 1 knife wear).
- **Snares**: blocks SNARE 116 (placeable; hand recipe 2 cord + 3 stick), SNARE_BAITED 117, SNARE_SPRUNG 118 (floor decals,
  tiles 197–199; all three give the Snare; BLOCK_COUNT 119). R on a Snare with food baits it. A wild animal whose feet cell
  is a SNARE or SNARE_BAITED is caught (`events.caught` → main writes SNARE_SPRUNG): held in place TRAP_HOLD_S 90, then
  free (`events.freed` → main writes SNARE) and immune TRAP_IMMUNE_S 20; breaking the snare or the animal's death frees it at
  once. A calm animal walks to a SNARE_BAITED within BAIT_RANGE 7 cells (checked every 2 s). Pigs are snared the same way
  (main `stepSnaredPigs`, `Pig.trapped`).
- **Herds** (`_spawnHerd`): every HERD_CHECK_S 60 with HERD_CHANCE 0.45, while fewer than HERD_TARGET 5 wild animals are
  within HERD_RADIUS 96: one herd of a kind HERD_WEIGHTS gives the biome (plains: cow, sheep, horse; forest: wolf, sheep,
  cow; mountains: sheep, wolf; snowy: wolf, sheep), HERD_MIN 34..HERD_MAX 64 from the player on natural grass. A wild animal
  beyond DESPAWN_DIST 150 goes.
- **Pigs are wary and scarcer**: a pig runs from a walking player within PIG_NOTICE 6 (same sneak / sprint factors);
  PIG_NATURAL_COUNT 3, PIG_REPOP_TARGET 2, PIG_REPOP_CHECK_S 240.
- **Main**: `animalTarget` (crosshair, between pigs and zombies), hints, R (`animalR`: feed / shear / ride / sit; Creative
  tames at once; `snareR`), riding (`stepRide`: Shift gets off, the player is carried and left out of resolveBodies), voices
  (`SOUNDS`), the save field **`animals`** (written only when non-empty; storage validates it), `summon cow|sheep|horse|wolf`,
  the debug handle's `animals`, `animalR()`, `getRiding()`.
- **Items**: raw_beef / roast_beef (36), raw_mutton / roast_mutton (26), roasted on a skewer (24 s / 18 s), spoiling like
  pork; 211 items, 117 recipes.
- **Models** (animalRenderer `MODELS`, zombieRenderer.boxesGeometry): per species a body (and an `alt`: shorn sheep, saddled
  horse, collared wolf) and four legs swinging in diagonal pairs; red-flash twins for `hurt`. *Replaced by §69.1 (phase 3):
  hex-faceted parts over one painted atlas; the strides and twins stay.*

### 69.1 The models, hex-faceted (phase 3 of docs/DESIGN-characters.md) — `src/animalModels.js` (PURE), `src/animalRenderer.js`, `src/pigRenderer.js` (three), `src/paintKit.js`, `src/diagnostics.js`, `src/main.js`, `src/gallery.js`, `src/pilotModels.js`

> **§107 amendment:** the figures are CHISELLED BLOCKS now: every hexagonal column, faceted head, pyramid, sweep and
> card described below has a rectangular cross-section (its rings, tapers and points kept), and the triangle counts are
> §107.4's. The painted atlases, the rigs, the poses and the renderers are unchanged.

Amends §30's and §69's models, §76.4's and §88.4's "Models" (the boxes coloured per vertex are gone; `zombieRenderer`'s
`boxesGeometry` is no longer used by the animals). The look is §91's **A, hex-faceted**; only the look changed: the
colliders, heights, the pig's head box, the AI, the strides, the rear-up and the wings are as they were.

- **`animalModels.js`** (PURE) builds every kind from the kit (`modelKit.js`, `figureKit.js`'s `Skin`): `MODEL_KINDS` =
  animals.js's ten and `'pig'`. Each kind is a **trunk** (a hexagonal loft lying along it, rump to chest, its rings
  swelling at the ribs and the quarters and pinching at the waist, the back arched where the animal's is), a **head
  group** (a neck and a faceted head loft — phase 0, a ridge down the nose, the muzzle painted on its front cap — with
  wedge or pyramid ears, swept horns, a ram's curl, a stag's beam and tines, a horse's mane and forelock, a bird's beak, a
  tom's snood and wattle), **one leg** (a loft from its hip at the origin down to −legH, reaching 0.06–0.15 up into the
  body; the hind leg's hock bends back), a bird's **wing** (a flattened loft along +x from its shoulder) and swept or
  carded tails, fins and fans (a `card` is a flat elongated hexagon, both faces painted the same way up). Every part's uvs
  are on **ONE atlas**, `ANIMAL_ATLAS` **1024** square, about two-thirds painted (`ANIMAL_DENSITY`: trunks 112, heads 190,
  legs 150 texels a metre; small parts denser): short hair laid in strokes along the body over a seamless mottle, the back
  lit and the belly shaded (or a paler belly blended in), a cow's white patches, a deer's dark back line, white rump and a
  fawn's spots, a wolf's dark saddle, pale mask and amber eyes, a bear's grizzled stripe and pale chest and claws, wool
  in big lit puffs with dark hollows and curls in them (`puffs`, read across a field), the clipper's stubble, a bird's
  `plumage` (single overlapping feathers, `Painter.feather`: small on the breast, larger on the back, and a FOLDED WING
  on each flank — coverts with pale edges, a bold bar, long barred flight feathers toward the tail, a shadow under its
  edge; the hen pheasant's dark centres, the cock's black crescents and blue-grey rump, the turkey hen's pale tips, the
  tom's black tips, his bronze barring; the chest's first rows and the trunk's caps plain and soft, `softCap`, so the
  strip gathering at the breast makes no rosette or knob), a spread wing's long feathers (`spreadWing`), a cock
  pheasant's green head, white collar and red wattles, a turkey's bare warty neck, scales (`Painter.scales`), hooves and
  muddy trotters, eyes with a
  catchlight and lids, muzzles with nostrils. Deterministic (a seed per picture): the same bytes every build.
- `ANIMAL_RIGS[kind]`: `legH`, `legW` (the snare loop's size), `legX`, `legZ` [front, back], `swing`, `turn` (true: a front
  leg is the hind leg turned half round — cow, sheep, horse, wolf, deer; the rabbit, the bear and the pig have a front to
  their paws and trotters and are drawn as they are), and the optional `legs`, `hop`, `wiggle`, `wing { pivot, len, chord,
  flap }`, `rear { y, z, angle, arms, swipe }`, `head { pivot, level, graze, alert }` and `lie { mid, up }` (the fish's,
  §100) — the joints of the old models, kept (§69, §76.4).
- `buildAnimalModels()` → `{ image, atlas: [1024, 1024], texels, kinds, snare }`; `animalModels()` builds once a page and
  returns the same (both renderers and the gallery share it; about half a second). `kinds[kind]` = `{ parts, variants }`:
  `parts` its geometries in MODEL space (metres, feet at the origin, facing −Z) by name — `body`, `alt`, `male`, `young`,
  `head`, `head-male`, `head-alt`, `head-maleAlt`, `legs`, `legs-male`, `wings`, `tag`, `tusks` as the kind has them —
  and `variants` maps each bodyVariant (and `young`) to [trunk part, head part (null: none), legs part (absent: `legs`)]:
  cow body [body, head], male [male, head-male, legs-male] (the bull: bigger, darker, a rise over the shoulders, wide horns,
  a brass ring in his nose, no udder); sheep body [body, head] (the fleece: twelve corners, every other one drawn in —
  `lumpy`'s notch, a parting along the spine — and every corner pushed in or out a little, closed by a low point at each
  end: seen end on, six puffs round it, not a hexagonal block; its neck a closed solid that rounds off into the back of the
  head and a closed woolly tuft on the poll — no open shell, not at a lamb's larger head), alt [alt, head-alt] (shorn, its neck too),
  male [body, head-male] (the ram's curled horns), maleAlt [alt, head-maleAlt]; horse body, alt [alt, head-alt] (a blanket
  round the back, a saddle with a pommel and a cantle; a bridle painted on the head and reins to the withers); wolf body,
  alt [body, head]; deer body, male [body, head-male] (antlers, a darker maned neck), young [young, head] (the spotted
  fawn); pheasant and turkey body / male (the cock's copper body and long barred tail, his green head; the tom's bronze
  body, his fan of two rows of barred, white-tipped feathers, his bare blue head, snood and wattle; both birds hold their
  heads clear of the breast on a neck: the turkey's rises about a quarter of a metre over her back); rabbit, bear, fish
  (no head part: a fish never turns its head) and pig body. `tag`: a tame cow's leather collar and brass bell, a tame
  ewe's blue ribbon, bow and bell, a tame wolf's red collar and brass tag, a tame pig's green ribbon and bow. `tusks`: the
  boar's. `snare`: a loop of cord and its trailing end, at unit size (scaled by a rig's `legW`).
- **Budgets**: a whole animal in any variant — trunk, head, `legs` legs, and a bird's two wings — at most **800**
  triangles (`variantTriangles`): cow 680, bull 762, ewe 612, ram 744, shorn ewe 526, horse 636, saddled horse 788, wolf
  542, doe 576, stag 748, rabbit 426, pheasant 422 / 446 and turkey 458 / 650 (hen / male, their wings counted), bear
  544, fish 134 (it is small and under water), pig 542 (+ 44 the tusks). `variantBounds(m, kind, variant)` (the trunk's and head's reach at rest) and
  `restModel(kind, variant)` (a kind standing at rest as one geometry: the pilot's and the gallery's form) are for tests
  and tools.
- **`animalRenderer.js`**: `faunaAssets()` builds the atlas texture (sRGB, `LinearFilter` / `LinearMipmapLinearFilter`,
  mipmaps, anisotropy 4) and one BufferGeometry per part once a page, shared with pigRenderer (`disposeFaunaAssets` for
  tests). `faunaMaterial(map, emissive, intensity)`: a Lambert material over the atlas lit like the avatars
  (`avatarRenderer.patchAvatarShader`: the light volume and the warm fill — a shaded facet stays warm, and the animal still
  goes dark at night and in a cave), program key `FAUNA_PROGRAM`; the animals' base material keeps the faint
  `NIGHT_GLOW` 0x1a1a1a, the hurt twin 0xff2a2a × 0.7. Meshes: per kind and part `${kind}-${part}` and its twin
  `${kind}-${part}-hurt` (the legs' capacity × legs, the wings' × 2), `${kind}-tag` (no twin) and one `animal-snare` for
  every kind. `sync(animals, dt?)` (dt: seconds since the last sync for the heads' easing; measured with `performance` when
  absent — main passes none): per animal its variant's trunk, head and legs (a young deer: `young`); the trunk at
  translate · rotateY(yaw + renderSpin) · scale (size × renderScale), the bear's rear as before, then a `stranded` fish's
  roll onto its side (§100: · T(0, lie.up, 0) · Rz(π/2) · T(0, −lie.mid, 0): its trunk on the bed, a side fin at most
  0.05 in the mud; its side fins are swept back along the flanks for it); the **head group** at
  the trunk's matrix · T(pivot) · Rx(pitch − rear · angle · level) · S(head scale) · T(−pivot); the legs as before (diagonal
  pairs, a bird's tucked in the air, a reared bear's forelegs on the body), a front leg of a `turn` rig turned half round
  after its swing; the wings as before. `MODELS` = the animals' rigs (ANIMAL_KINDS order); `bodyVariant` and `legCount`
  unchanged.
- **The head shows what it does** (§100): `headPitch(a, rig)` = `rig.head.alert` (0.15–0.3, up) while it stares
  (`mode` 'watch'), `rig.head.graze` (down: −1.15 to −1.3 for the grazers, −0.85 to −0.9 for the birds' pecking, −0.35
  to −0.5 for the wolf's, the bear's and the rabbit's sniffing; −0.1 for the pig's rooting, a nod that keeps its head
  inside `PIG_HEAD_BOX`) while it stands `idle` on the ground (not
  ridden, sitting, snared, in water or in the air), 0 otherwise; the drawn pitch eases toward it at `HEAD_RATE` 5/s (a
  WeakMap per renderer keyed by the body: nothing is written on the animal; a body seen for the first time starts at its
  target).
- **The young** (`youthOf(a)`: 0 grown .. 1 at YOUNG_SCALE): drawn at its size as before, its head `1 + YOUNG_HEAD`
  (0.3) × youth larger about the pivot and its trunk `YOUNG_ROUND` [1.08, 1.06, 0.94] (rounder, shorter) about its middle,
  easing out as it grows; a fawn on the spotted coat.
- **Tame and snared**: a tame animal whose kind has a `tag` wears it on its head group (the saddled horse needs none). An
  animal (or a pig) with `trapped > 0` gets the snare's loop on its left hind leg (a bird's left leg: both of a bird's
  legs count as front ones), at the ankle, scaled by `legW` (one more draw call while one is held; the sprung snare is
  drawn by the mesher as before).
- **`pigRenderer.js`** keeps its API, `renderScaleOf`, `pigSizeOf`, `renderSpinOf`, LEG_H 0.3, the hips and the diagonal
  swing (±sin(walkPhase) · 0.6): meshes `pig-skin` (the trunk and the tail), `pig-head` (head, snout disc, ears; it roots
  while the pig stands idle — headPitch, eased), `pig-legs` (4 per pig), their twins `pig-skin-hurt`, `pig-head-hurt`,
  `pig-legs-hurt` (0xff2a2a × 0.6; the base material's emissive is 0), `pig-tusks` (a grown boar's, on the head),
  `pig-tag` (a tame pig's ribbon), `pig-snare` (a snared pig's loop) — any number of pigs is **3 draw calls** (6 while one
  flashes, one more each while a boar, a tame pig or a snared pig is in view). A piglet's head is larger and its body
  rounder, as an animal's. Its head as drawn stays inside `PIG_HEAD_BOX` (within 0.025, the part ahead of the box's
  back) at rest, rooting and between: the pig only nods (`graze` −0.1), so a click on its lowered snout still finds the
  pig and not the block behind it (PB-3; the box is gameplay and unchanged).
- **Screenshots** (`diagnostics.ANIMAL_SCENES`, main `buildAnimalScene` / `holdScene`): `?scene=animals` (with
  `?autoplay=1`; use `?nosave=1` and `?fly=1`) flattens a meadow of grass at the player's feet level ahead and puts every
  kind there — cow and bull, horse, doe and stag, bear behind; ewe and ram, wolf, sow and boar, the turkeys; the rabbit,
  the pheasants and a fish in a dug cell of water in front — each facing the player turned a little, and HOLDS them every
  frame (place, turn, mode 'walk', legs straight, its fields). `?scene=animal-variants`: a ewe and her lamb, a shorn ewe
  and ram, a cow and calf, a doe and fawn, a saddled horse, a rearing bear, a tame wolf, cow and ewe, a tame sow, a
  piglet, a snared pig on a sprung snare, a grazing deer (idle) and a staring one (watch). `?scene=animal-close`: the
  sheep (a ewe facing the player, a lamb, a ram, a shorn ewe) and the birds (both turkeys, both pheasants) two to four
  metres off, where wool and feathers are read. `readSceneParam` accepts the keys of `ANIMAL_SCENES` (own keys only). The gallery (`gallery.html?row=fauna`, `&set=variants|far`, `&only=`, `&cols=`, `&az=`, `&target=x,y,z`, `&dist=`,
  `&time=`) shows them through the game's own renderers; the pilot's `sheep` and `pig` are `restModel`'s.
- Tests: `animalModels.test.js` (the parts, the atlas, budgets, variants, heights, the coats' colours, the heads' poses,
  the young, tags and snares), `animals.test.js`, `fauna.test.js` and `populations.test.js` (the meshes by name, the bold
  features measured on the geometry: antlers, ears, the cock's tail, the tom's fan, the bear's bulk, the fish's fin),
  `pigRenderer.test.js`, `paintKit.test.js` (one feather, overlapping feathers with no seam, scales), `pilotModels.test.js`;
  `animalModels.test.js` also: the sheep's head and fleece closed, the fleece's outline lumpy end on, the birds' heads
  clear of their bodies, every snareable kind's loop, the stranded fish on its side, the screenshot scenes.

## 70. Flint you can see; bolder ground litter — `src/blocks.js`, `src/mesher.js`, `src/tiles.js`, `src/harvest.js`

- **`flintAt(q, r)`** (blocks.js; FLINT_SHARE 0.5): a fixed coin toss per column. The mesher draws the loose stones of
  those columns with tile **200 `loose_stones_flint`** (`decalUV`), and main passes `decided: { flint: flintAt(q, r) }` to
  `rollDrops` / `pick` for LOOSE_STONES, so the stones that show a flint nodule give flint and the others do not
  (harvest `DropContext.decided`: a chance item the caller has decided is not rolled). The hint reads "Loose Stones with
  Flint · R: pick". The 5 % flint from mined stone is unchanged.
- **Tiles**: 102 `loose_stones` (four pebbles with a dark LITTER_OUTLINE rim, lit upper left, shaded lower right, a glint;
  no flint), 200 the same with the big pebble a blue-black flint nodule in a chalk-white cortex, 103 `fallen_branches`
  (three outlined sticks with pale cut ends and green leaves). TILE_IDS 156.

## 71. A calmer zombie — `src/zombieRenderer.js`, `src/audio.js`, `src/zombies.js`

*The model and the face described here were replaced by §74 (v0.13); the sounds stand.*

Amends §61. The face is level and weary, not goofy and not frightening: two equal half-lidded eyes (a pale eye, a small low
pupil, a heavy lid), plain brows, a small nose, a short closed mouth, no teeth, under a cap of dark hair; the head is a
little smaller (HEAD_W 0.46 × HEAD_H 0.44 × HEAD_D 0.42); the skin is a muted grey-green. The walker sways less (0.045 rad)
and holds its arms lower (1.15 rad). The alpha's eye glow is a warm amber (ALPHA_EYES 0xffb648), never red; KIND_TINT
runner 0xfff0d6, alpha 0xa2928a. Sounds: the groan is a muffled, sagging "mmmh" (GROAN_CUTOFF_HZ 320, GROAN_GAIN 0.22,
0.9 s) with a soft octave and a breath; the hurt grunt and the knock-out are softer (GRUNT_GAIN 0.22, ZOMBIE_DOWN_GAIN
0.24); the alpha's SOUND_ROAR is a deep slow call (gain 0.34, no rattle).

## 72. Closing the backlog — milk, holes that swallow animals, lamp light, prewarm, floating, save-slot nits

**Milk.** `Animals.milk(a)` gives true for a cow not milked in the last `MILK_REGROW_S` (240 s) and stamps `a.milked`
(saved as `m`). In main's `animalR()`, R on a cow with a `clay_pot` in hand consumes the pot and gives `pot_milk` (food:
satiation 12, hydration 20, never sickens, returns the `clay_pot`). The cow's hint says so.

**Black holes swallow animals.** After `stepSnaredPigs()`, every animal with `blackHoles.swallowing(a)` is removed
(a ridden horse dismounts its rider first) and handed to `infall.addMob('animal', a, cx, cy, cz)`; `mobsDone` accepts
`'animal'`. The animal renderer is sized `ANIMAL_MAX + MAX_INFALL_MOBS` and draws `infall.ghosts('animal', …)`, honouring
each ghost's `renderScale` / `renderSpin`. No drops, as for pigs and zombies.

**Extra light emitters; lit lamps shine.** `LightEngine.setEmitter(q, y, r, level)` (0 clears) and `emitterAt(q, y, r)`
keep a per-chunk map of cells that emit block light on top of their block's own `light` (`chunk.lightExtra`; used by
`lightChunk`, `flush` and the un-spread pass; dropped by `clear()` and `releaseChunk`). `Circuits.litLamps(out)` returns
flat `[q, y, r, brightness]` for every Filament Lamp with brightness > 0. Every 6th frame main's `syncLampLight()` sets
each lit lamp's emitter to `round(LAMP_LIGHT_MIN + (LAMP_LIGHT_MAX − LAMP_LIGHT_MIN) × brightness)` (7..14) and clears
the ones that went dark; the set is emptied on load. Emitters are not saved: they are rebuilt from the circuit state.

**Prewarm.** `prewarm.compileHidden(objects, webgl, camera, scene)` shows each object (an InstancedMesh gets count ≥ 1),
compiles (`compileAsync` when the renderer has it, else `compile`), restores what it changed, and never rejects.
`renderer.prewarm()` covers the block highlight, the dig trace and the three chunk materials (through a hidden
one-triangle layer mesh); `zombieRenderer`, `pigRenderer` and `animalRenderer` each have `prewarm(webgl, camera)`. main
calls all four while loading, so the first crosshair hit and the first mob of a session do not freeze the game.

**The zombie's target.** `ALPHA_SCALE` (1.22) lives in zombies.js (zombieRenderer re-exports it). `Zombies.raycast` tests
a cylinder of radius `(ZOMBIE_TARGET_RADIUS + ZOMBIE_TARGET_PAD) × k` and height `ZOMBIE_HEIGHT × k`, k = `ALPHA_SCALE`
for an alpha and 1 otherwise; `ZOMBIE_TARGET_PAD` is 0.1, so a blow aimed at the drawn arms lands.

**Floating** (amends §30, §39 and §69). `physics.shouldPaddle(getBlock, body)` is true only for a body in water whose
float point — `FLOAT_POINT` (0.45) of its height above its feet — is under the surface, or that presses into a bank
(`hitWall`, the exit jump). Pigs, zombies and animals jump on `shouldPaddle(…) || (!inWater && <their ledge rule>)`.
Right after `stepPlayer` each calls `physics.settleFloat(getBlock, body, dt)`: it does nothing on the ground, at a bank,
during an exit jump (`vy > SWIM_UP_SPEED`), where the column has no water surface between head and feet, or for a body
more than `(1 − FLOAT_POINT) × height` above its float line; otherwise a body above the line sinks to it at
`FLOAT_SETTLE` (2 m/s) with `vy ≤ 0`, and a body within `FLOAT_NEAR` (0.25) below it rises at no more than `FLOAT_RISE`
(0.8 m/s). A swimmer therefore rides about 45% under water, steady to a few centimetres. The player is not affected.

**Save slots.** `quitUnsavedMessage(name, reason, hasSave)` builds the "not saved" line from storage's failure reason
(`'quota'`, `'unavailable'`, other) and says whether an earlier save is kept or the world is gone. `cleanWorldName` also
strips format characters (`\p{Cf}`), so an invisible-only name is empty; `.slot-name` is `unicode-bidi: isolate`.
`#title-footer` has `pointer-events: none`. When `?autoplay`'s own guard switches saving off (a damaged slot, or a
`?seed` that is not the slot's), main marks it `autoNoSave`; picking or creating a world on the Worlds screen calls
`resumeSaving()`, and the toast says "Saving is off for this world (its slot is protected)" instead of blaming `?nosave`.

**Diagnostics.** The debug handle gains `breakTargeted()`, `animalR()` and `getRiding()`. The smoke test's place step
retries `placeSelected()` for up to `SMOKE_HIT_RETRY_FRAMES` frames (a wary pig may be standing in the hole).

## 73. The Survival Guide, rewritten — `src/handbook.js`, `tests/unit/handbook.test.js`

Amends §43 (the Handbook), §48 and §1 (imports); DESIGN-survival §14.1's chapter list gains one. The prose now tells the game of
§59–§72; the readers (handbookUI) are unchanged.

- **Eleven chapters** (`chapterIds()`; twelve since §84, which puts `seasons` "Seasons and rain" after water): first-day, water,
  food, warmth, ages, making, **animals** ("Animals", icon `hex`, after the workplaces), dangers, death, controls, modes. Hunting moved from *Food and fire* (which keeps "Meat and milk") to *Animals*.
- **Animals**: shy herds by land, the notice distances (walking / sneaking / sprinting), luring and feeding, hunting (only a tool
  wounds), milk and wool, taming and riding a horse, the wolf (follow, guard, sit), snares, and that a black hole swallows animals.
- **Dangers**: zombies come out only at night; the three kinds; daylight does not burn them (dormant walkers that wake within
  WALKER_WAKE_RANGE, when hit or near an alpha; shambling runners; a weaker alpha; the burrow after DAWN_BURROW_MIN_S to
  + DAWN_BURROW_RAND_S); leaps; fighting back. Healing names Poisoned; the danger table gives the alpha's strike.
- **Elsewhere**: the day (one real minute is one game hour, DAYTIME_SECONDS / NIGHT_SECONDS, sunrise and sunset from config);
  raw water and Poisoned (§66); flint from the stones that show a nodule (§70); "Light underground" (§62: caves and sealed rooms
  are dark, CAMPFIRE_LIGHT / TORCH_LIGHT, a lit Filament Lamp, the torch and its saltpetre); "The Workbench" (§67); Controls: Q / G,
  the riding keys, R on animals and snares first, "Dropping and throwing", "Things on the ground" (§60, §63).
- **Tables** (id · source): `animals`, `wary`, `blows-animals` · animals; `zombies`, `blows-zombies` · zombies; `throws` · loose;
  `keys-ride` (hand-written); `power` is now [In your hand, Power]; `keys-hands` has Q and G. `TABLE_SOURCES` gains 'animals',
  'zombies', 'loose'. The gathering row for Loose Stones reads "Flint (if a dark nodule shows, wild only)" (`FLINT_SEEN`).
- **Exports added**: `FLINT_SEEN`, `ANIMAL_R`, `HERD_WORDS`, `ELEMENTARY_PARTS`, `toolPowers()`, `huntTargets()`, `zombieTargets()`,
  `herdBiomes(kind)`, `lureText(lure)`, `zombieStrike(kind) → { night, day }`; `describeDrops(groups, prose, seen)`,
  `listJoin(parts, word = 'and')`.
- **Imports** (§1): handbook → config, blocks, items, crafting, harvest, climate, daynight, vitals, cooking, zombies, animals,
  looseItems, survivalControl (constants and pure functions only).
- **Rules the tests keep**: every number the new prose quotes is read from a constant or a recipe; every clock time in the prose is
  one the game defines; no sentence pairs the sun with burning unless it says "does not burn"; the status is "Poisoned" (never
  "sick"); no old tool name and no item key in prose or cells; a page holds at most 220 words of text (110 beside a table) and 14
  table rows; the three widest new tables (`blows-animals`, `blows-zombies`, `zombies`) share their page with no margin note.
- **Still hand-written** (no exported constant to read): the workplace reach "2 up or down", the marker's "about 20 cells", zombies
  rising "one or two at a time", the pig's "grass and snowy grass", and "within half a minute" for a snowy swim.

## 74. Zombies: pixel-art dead people, spooky not frightening — `src/zombieSkin.js` (PURE), `src/zombieRenderer.js`

*The skin and the box model described here were replaced by §104 (characters, phase 2): `zombieSkin.js` is gone. What stands:
the look's rules (a dead person under moonlight, narrow slits in sunken hollows, nothing gory, nothing red), the kinds'
characters, SHIRT_TINTS by id, the bearing (`ARMS`, `WALKER_DROOP`, `RUNNER_COCK`, `twitchOf`) and `sync(zombies, t, dark)`.*

Replaces §71's model and face (its sounds stand) and amends §61. A zombie is a dead PERSON under moonlight — not a green
child, not a golem, and not another game's zombie: a few plain boxes wrapped in pixel art in the terrain's style. Nothing
is gory (no blood, wounds, bones or fangs) and no texel is red or pure white.

**The skin** (`zombieSkin.js`, no three, no DOM). `paintZombieAtlas() → { width, height, data, glow }`: two RGBA sheets
`ATLAS_W` 128 × `ATLAS_H` 192 (sRGB bytes, row 0 at the top), a `SKIN_W` 128 × `SKIN_H` 64 page per kind in `SKIN_KINDS`
order (walker, runner, alpha); the same bytes every call. A texel is `SKIN_TEXEL` = 1/32 m. `PARTS` gives each box in
texels and where it unwraps on a page: head 13 × 13 × 12, `hair` (a layer round the head), leg 7 × 24 × 7, torso
16 × 20 × 8, `coat` (a layer round the torso), upperArm 5 × 11 × 5, foreArm 5 × 12 × 5. `faceRect(part, face)` is the
usual unwrap: top and bottom side by side (each w × d) over a strip of right, front, left, back (h tall); the right
side's last column and the left side's first are the ones next to the front. Body parts are painted solid; `hair` and
`coat` have alpha 0 where there is none, and only the alpha has a coat (open down the front).

- **Every kind has narrow eye slits** on the head's front face at row `EYE_ROW` 6, columns `EYE_COLS` (1–4 and 8–11), in
  a shadowed hollow under an eyebrow — never a round eye.
  - *Walker — vacant.* Two level slits of `SLIT` (0x0c0e0c), four texels wide and one tall; a slack mouth hanging open.
  - *Runner — wired.* One brow hitched up, a four-texel and a three-texel slit, one pale pinprick in each, dark rings, a
    row of clenched teeth, wild straw hair.
  - *Alpha — ominous.* A black scowl stepping down to the nose; four amber texels a side, the inner two a row lower than
    the outer two; a hard down-turned mouth, a heavy jaw, an old scar, long dark hair, a ragged dark coat.
- **Clothes.** A buttoned shirt with a collar, a pocket, a tear and a tail hanging out, a belt with a buckle, trousers
  frayed above a bare ankle, old shoes; a sleeve torn off below the elbow over a thin forearm and a hand. Cloth is painted
  as folds, skin as a light mottle. Each kind has its own hair colour; the walker's and the runner's shirt cloth is the
  same pale grey, because it is tinted per zombie.
- **The glow sheet.** `NIGHT_GLOW` (0x1c2418) wherever `data` is opaque, nothing where it is not, and `EYE_GLOW` on the
  eyes: walker 0x6aa873 (a faint marsh green, on its slits), runner 0xdfe6a8 (its two pinpricks), alpha 0xffa42e (amber).

**The model** (`zombieRenderer.js`). Sizes come from `PARTS` × `SKIN_TEXEL`: LEG_H 0.75, LEG_X 0.125, TORSO 0.5 × 0.625
× 0.25, HEAD 0.406 × 0.406 × 0.375, UPPER_L 0.344 + FORE_L 0.375 = ARM_L, SHOULDER_X 0.328, SHOULDER_Y = TORSO_H − one
texel; `MODEL_HEIGHT` 1.80 ≤ ZOMBIE_HEIGHT. `skinBox(part, kind, { puff, x, y, z })` is a box with each side mapped to
that face of the unwrap on `kind`'s page (UVs inset 0.02 texel; the front is −Z). `zombieGeometries(kind)` → `{ leg,
upperArm, foreArm, torso, head }`: the head carries its hair box (`HAIR_PUFF` half a texel larger) and the alpha's torso
its coat box (`COAT_PUFF` 0.7 texel). `boxesGeometry` stays for the animals.

- **Meshes.** Per kind and per state: `zombie-legs-<kind>`, `zombie-upper-arms-<kind>`, `zombie-forearms-<kind>`,
  `zombie-torso-<kind>`, `zombie-head-<kind>` (+ `-hurt`, `-burn`). One DataTexture (nearest, no mipmaps, sRGB) and one
  MeshLambertMaterial for all of them (`alphaTest` 0.5; `emissive` white × the glow sheet as `emissiveMap`); the hurt
  and burn twins share the map and have a plain emissive. A crowd of one kind costs 5 draw calls.
- **Shirts.** A walker's or a runner's torso, upper arms and forearms take the instance colour `SHIRT_TINTS[id mod 7]`
  (pale, so the hands barely change); legs and heads stay white; the alpha is as painted. RUNNER_WIDTH 0.9; the alpha
  is ALPHA_SCALE bigger.
- **Bearing** (`ARMS`: `reach` at the shoulder, `bend` at the elbow, `spread` to the sides, radians). A walker's arms
  hang (`hang` 0.16 / 0.3) until its mode is `chase`, then come up in front (`chase` 1.0 / 0.4); dormant by day they hang
  straight. A runner pumps bent elbows (`runner` bend 1.25), its head cocked `RUNNER_COCK` (0.16) and jerking:
  `twitchOf(t, id)` is 0 except for a sharp jerk `TWITCH_HZ` (1.7) times a second, lasting `TWITCH_PART` (0.16) of the
  beat and reaching `TWITCH_ANGLE` (0.26), to alternate sides. The alpha's arms are spread wide with the forearms up
  (`alpha` 0.6 / 0.95 / spread 0.36) and it holds its head low and steady. A walker with nobody to chase lets its head
  hang `WALKER_DROOP` (0.14).
- **API.** `sync(zombies, t = 0, dark = 1)`: `t` is seconds on any steady clock (main passes `fxTime`), `dark` runs from
  0 in full daylight to 1 at night (main passes `1 − sky.daylight`) and sets the base material's `emissiveIntensity` to
  `GLOW_DAY` (0.2) + (1 − GLOW_DAY) × dark — by day a walker's slits are black, in the dark they glow.

## 75. Rocks and sticks in 3D; flint in gravel — `src/mesher.js`, `src/blocks.js`, `src/worldgen.js`, `src/harvest.js`, `src/tiles.js`, `src/itemArt.js`

Amends §59 (litter), §70 (visible flint) and DESIGN-survival §6.3 / §8.3.

> **§105 amendment:** the litter (the stones, the branches, the nests) is drawn by kit models on the plant atlas
> (faceted stone lumps — a flint one where `flintAt` —, hex sticks with sawn ends and dead leaves, a woven ring with
> eggs), in levels of detail; `emitLitter`, `LITTER_ROCKS`, `LITTER_STICKS` and `LITTER_GROUND_SHADE` below are gone.

**Litter is 3D.** LOOSE_STONES and FALLEN_BRANCHES have `BlockDef.shape` `'litter'` (the snares keep `'decal'`): the
mesher's `emitLitter` builds them from small boxes in the cutout layer, lit by their own cell, turned and placed per world
cell by `cellHash`, so no two cells look alike. Their flat pictures (tiles 102, 103, 200) remain their icons.

- **Stones** (`LITTER_ROCKS`: distance from the cell's middle, width, height, depth, cap scale, cap height): three lumps —
  0.36 × 0.15 × 0.29 with a cap, 0.25 × 0.115 × 0.2 with a cap, and a 0.15 × 0.085 × 0.13 pebble — standing on the floor;
  the tallest reaches 0.235 m. Where `flintAt(q, r)` the middle stone is a dark flint nodule (skin tile LITTER_FLINT).
- **Branches** (`LITTER_STICKS`: length, thickness, offset along the first, turn, pitch, height of its middle): a 0.8 m
  stick lying flat, a 0.56 m one resting across it (pitch 0.17), a 0.26 m twig standing off it (pitch 0.6), and a short
  0.3 m piece beside them.
- **Boxes.** A piece lying flat has 5 faces (no underside), a tilted one 6. Each face is cut from its skin tile (LITTER_ROCK
  201, LITTER_FLINT 202, LITTER_STICK 203; 16 texels to the metre, sized by the face) with real normals, wound
  counter-clockwise from outside, and a baked shade: brightest on top, darker by where the face looks, and
  × `LITTER_GROUND_SHADE` (0.78) on vertices within 3 cm of the floor.
- **Icons.** The `rock` and `stick` item pictures (the pack, and the loose items in the world) are repainted with a 3D
  pop: a dark rim, a lit upper-left plane, a shaded lower-right one and a ground shadow; the stick is a stout branch with
  a twig, a knot and pale cut ends.

**Flint is rarer and lives in gravel.**

- **Flinty Gravel** — block FLINT_GRAVEL 119 (`flint_gravel`, tile 204: gravel with five glossy blue-black nodules), solid,
  `gravity: true`, `placeable: false` (no item, not in the picker). It is in every gravel list: GRAVITY_RULE_IDS, the
  gravity reseeder, circuit earth, HAND_GATHER 'dig', the clay veins' `replaces`. BLOCK_COUNT 120; TILE_IDS 160.
- **Where** (generation 2 only; generation 1 has none). `blocks.flintPileAt(q, y, r, seed)`: a pile is the cells sharing
  `q >> 3, y >> 3, r >> 3` (`FLINT_PILE_SHIFT`), and `FLINT_PILE_SHARE` (0.4) of piles hold flint.
  `blocks.flintGravelAt(q, y, r, seed)`: in such a pile, `FLINT_GRAVEL_SHARE` (0.3) of the cells. Worldgen writes
  FLINT_GRAVEL instead of GRAVEL where it is true, for vein gravel (ORE_TABLE) and for the surface gravel of the flora
  pass; no rng stream changes. Ocean-floor gravel stays plain. So not every pile has flint, and those that do show it.
- **Drops.** FLINT_GRAVEL (1.2 s by hand, a shovel is faster): with a shovel `gravel`, otherwise 2 `rock`; and always 1
  `flint`, natural or not. The gravel it gives is plain, so it cannot be dug twice. Plain GRAVEL never gives flint. STONE
  no longer gives flint (it was 5 %). Loose stones: `FLINT_SHARE` 0.06 (it was 0.5), still decided by `flintAt` and shown.
- **How much.** Expected within hex distance 20 on plains or forest: about 3–4 flint (it was 6–7), more than two thirds of
  it in gravel.
- **Guide.** The first-day step and "Stone and flint" name Flinty Gravel, quote the three shares, and say plain gravel and
  mined stone give none; the gathering table lists Flinty Gravel in place of plain gravel (still ten rows).

## 76. The harder Survival — generation 3: flint from gravel, food in bunches, tainted water and streams, more animals

v0.14. Survival is meant to be harder. Everything about how the LAND is made is behind generation 3 (`GEN_LATEST` 3;
`gen3` inside createWorldGen): new worlds get it, existing worlds keep generation 2 and their land, byte for byte. Rules
about items, drops and animals apply to every world.

### 76.1 Flint by chance from gravel (amends §70, §75)

v0.13's Flinty Gravel read as coal and is withdrawn: nothing generates or places block 119 any more. The id stays for saves
made in between as plain gravel (`displayName` "Gravel", the GRAVEL tile, `gravity`, `placeable: false`, the gravel
rule); `flintPileAt` / `flintGravelAt` and tile 204 are gone. Digging WILD gravel (`ctx.natural`) gives a Flint with
chance `harvest.GRAVEL_FLINT_P` (0.12), with or without a shovel, on top of the gravel (shovel) or 2 rock (hand); gravel
that was placed or that fell gives none, so it cannot be dug over and over. Loose stones keep `FLINT_SHARE` 0.06, shown
as a nodule; mined stone gives no flint. Expected within hex distance 20 on plains or forest: about 3 flint.

### 76.2 Wild food in bunches — mushrooms, roots, nuts, fruit and a healing herb

Amends §43 (items), §44 (harvest), §45 (eating), §46 (fire, recipes), §47 (blocks, tiles, worldgen) and §59 (sprites).

**Blocks** 122–131, all `SPRITE` (crossed sprite, flat icon, PLANT flags), one tile each (208–217, same order):
HONEYCAP_MUSHROOM 122 "Honeycap Mushroom", FRECKLECAP_MUSHROOM 123 "Frecklecap Mushroom", ONION_PLANT 124 "Wild Onion
Plant", CARROT_PLANT 125 "Wild Carrot Plant", HAZEL_THICKET 126 / HAZEL_THICKET_BARE 127 ("Picked Hazel Thicket"),
CRAB_APPLE_BUSH 128 / CRAB_APPLE_BUSH_BARE 129 ("Picked Crab Apple Bush"), HEALWORT_PLANT 130 / HEALWORT_PLANT_BARE 131
("Cut Healwort Plant"). The three `*_BARE` blocks are not placeable; the other seven follow PRICKLY_PEAR in PICKER_ORDER
and in the picker's Wild Plants family. `isPlant` / `PLANT_IDS` (17 ids) and `isPopOff` / `POP_OFF_IDS` (21 ids, in id
order) include all ten.

**Sprites** (tiles.js comments normative). The two mushrooms share one layout (a big mushroom and a small one) and differ
in three places: the Honeycap has a smooth honey-gold dome, a pale yellow sponge under it and a fat plain stem; the
Frecklecap a flatter, peaked, duller tawny cap with pale freckles, white gills with dark lines, and a thin stem with a
ring and a bulb. No block or item name says which one poisons. Every other plant has a sign no other has: white bulbs
and a white flower head (onion), an orange root under ferny fronds (carrot), pale-husked nuts on a yellow-green shrub
(hazel), red apples on a small dark-crowned tree (crab apple), violet flower spikes over a silver rosette (healwort).
A picked or cut variant is the same picture without its crop.

**Items** (FOOD_ROWS, after pot_milk; satiation / hydration): honeycap 3 / +1 (spoilS 1500), roasted_honeycap 7 / 0;
frecklecap 3 / +1 and roasted_frecklecap 7 / 0, both `sick: 1`; wild_onion 2 / +1, roasted_onion 5 / 0; wild_carrot
3 / +1, roasted_carrot 7 / 0; hazelnuts 3 / 0 (stack 32, never spoil), roasted_hazelnuts 5 / 0; crab_apple 2 / +3
(spoilS 2400), baked_crab_apple 5 / +2; healwort 0 / −2 with `cures: true` (useS 1.2); pot_healwort_tea 0 / +30 with
`cures: true`, returns clay_pot. The hazel_thicket, crab_apple_bush and healwort_plant items place their `*_BARE` block.

**Cure.** `FoodDef.cures` (boolean): `vitals.eatFood` ends a poisoning (`sick = 0`) before the sickness roll and returns
`{ sick, cured }`; `vitals.cureSick(v)`. What the poison already took is not given back. `Survival.eat` returns
`CURED_MESSAGE` when a poisoning was ended.

**Harvest.** R picks all seven ripe plants (`PICKABLE`): Honeycap / Frecklecap → AIR, 1–2 of its mushroom; onion → AIR,
1–2 wild_onion; carrot → AIR, 1 wild_carrot; hazel → HAZEL_THICKET_BARE, 1–3 hazelnuts; crab apple →
CRAB_APPLE_BUSH_BARE, 2–3 crab_apple; healwort → HEALWORT_PLANT_BARE, 1 healwort. `RIPE_OF` maps the three `*_BARE`
blocks back; `Regrowth` tracks every key of `RIPE_OF`. Breaking by hand gives the pick's drops and destroys the plant
(a thicket also gives 2–3 sticks, a bush 1–2). A shovel gives 2–3 wild_onion or 1–2 wild_carrot, and lifts a thicket,
a bush or a Healwort as its block item (ripe or picked). Break times: mushrooms 0.2 s, roots 0.4 s, thicket and bush
0.6 s, Healwort 0.3 s; tool `shovel` except the mushrooms (none); tier 0.

**Fire and recipes.** FIRE_TRANSFORMS (skewer): honeycap → roasted_honeycap 15 s, frecklecap → roasted_frecklecap 15 s,
wild_onion → roasted_onion 15 s, wild_carrot → roasted_carrot 20 s, hazelnuts → roasted_hazelnuts 12 s, crab_apple →
baked_crab_apple 18 s; none of the results chars. Hand recipe `pot_healwort_tea`: healwort + pot_boiled →
pot_healwort_tea, 2 s.

**Worldgen (generation 3).** The per-column flora roll is unchanged except that a roll landing on a FOOD row
(an id that PATCH_TABLE places: HONEYBERRY_BUSH, TUBER_PLANT, PRICKLY_PEAR, CATTAILS) places nothing. Food comes from
`PATCH_TABLE`, rows `{ key, id, cell, chance[8 by BIOME], radius, fill, ring?, mixId?, mixShares?, edgeBelow?,
minHeight?, maxHeight?, besideBelow? }`. For row i and grid cell (kq, kr): `h = hash3(kq, kr, PATCH_SALT + i, seed)`;
centre `(kq·cell + ((h & 255)·cell >> 8), kr·cell + (((h >>> 8) & 255)·cell >> 8))`; the patch exists when
`(h >>> 16) / 65536 < chance[biome of the centre]` (0 for a FOREST centre whose humidity ≥ `edgeBelow`). A column within
`radius` of the centre (exactly at `radius` when `ring`) whose own biome has a chance above 0 takes the plant when
`rand3(q, r, PATCH_SALT + i, seed) < fill`; it is `mixId` instead when the patch's share
`mixShares[hash3(kr, kq, PATCH_SALT + PATCH_MIX_STEP + i, seed) % length]` is above
`rand3(q, r, PATCH_SALT + PATCH_MIX_STEP + i, seed)`. The first row (then the first patch in grid order kq, kr) to
claim a column has it. The surface pass places the claimed plant under the usual conditions (the biome's surface with
AIR above, and the row's height / shore conditions); otherwise the column takes its ordinary roll.
Rows: honeyberry (32; PLAINS 0.19, FOREST 0.62, SNOWY 0.25; r 2; fill 0.35), tuber (36; PLAINS 0.42, FOREST 0.27; 2;
0.3), prickly_pear (28; DESERT 0.45; 2; 0.4), cattails (24; BEACH 0.6; 3; 0.7; the §47 shore conditions), mushrooms
(36; FOREST 0.6; ring at 2; 0.7; mixId FRECKLECAP_MUSHROOM, mixShares `FRECKLECAP_SHARES` [0, 0.15, 0.3, 0.5, 1]),
onion (40; PLAINS 0.2, FOREST 0.27; 2; 0.4; edgeBelow `FOREST_EDGE_HUMIDITY` 0.22), carrot (40; PLAINS 0.31, FOREST
0.31; 2; 0.35; same edge), hazel (40; FOREST 0.43; 1; 0.8), crab_apple (44; PLAINS 0.46, FOREST 0.46; 2; 0.22),
healwort (64; PLAINS 0.4, FOREST 0.4, SNOWY 0.2; 1; 0.45). `PATCH_SALT` 0x9a7c00, `PATCH_MIX_STEP` 64.
`CAVE_TROOP` (cell 28, chance 0.3 in any biome, radius 2, fill 0.5, the same mix; row index PATCH_TABLE.length), run
last: a covered column gets a mushroom in the first AIR cell with a non-AIR cell under it, looking down from
height − 4 to y 7, and only when that cell under it is STONE. The generator exposes `PATCH_TABLE`; the module also
exports `PATCH_SALT, PATCH_MIX_STEP, FOREST_EDGE_HUMIDITY, FRECKLECAP_SHARES, CAVE_TROOP`. Pond-rim cattails (§47) are
unchanged. Measured (worldgenFlora.test.js, 736 chunks): 47 % of generation 2's food plants; 94 % of them have another
of their kind within 3 cells (35 % in generation 2); 67 % of mostly-land chunks hold no food plant (16 %).

### 76.3 Tainted water, streams, water that spoils

> **§83 amendment.** Tainted water has three depths too (TAINTED_WATER_LOW 161, TAINTED_WATER_SHALLOW 162). A new
> source is made only by the SEA (rule 2a below is the sea's alone); a pond's cell does not refill as itself. A
> stream's source is *running water*: fed, it neither falls nor spills (which is what keeps a lip's source over its
> shaft), and a scooped-out stream cell holds flowing water until the rain brings it back. `waterKind`'s `salty` is
> now "the water is the sea, or was generated in a salt biome", decided by `waterBodies.waterAt`; main no longer asks
> `worldGen.streamAt` for it. A FLOW / FALL edit over a source origin is dropped only when that origin is the sea's.

Blocks, tiles, fluids, blockphysics, mesher, worldgen, vitals, survival, survivalControl, items, inventory, cooking, main.

**Block and tile.** `TAINTED_WATER` 120 (`tainted_water`, "Tainted Water"): WATER's flags (not solid, not opaque, liquid,
unbreakable, LAYER_TRANSLUCENT, sound water), tile `TAINTED_WATER` 204 on every face, **not placeable** (no picker entry, no
item; `setblock … tainted_water`). `isWater`, `isWaterSource` (WATER or TAINTED_WATER), `waterLevel` 7, `isFallThrough`,
`isLiquid` hold for it; `isEarth` too. Tile 204: olive base 0x566029, 2×2 clouding, six dark smears 0x3d4220, scum flecks
0x93a658 / 0x7c9048, alpha 216 everywhere. The mesher culls it against the rest of the water family by surface height (no wall
between fresh and tainted water) and keeps a full cell full under a meshed block (`FULL_WATER`: level 7). Block 121 is a
placeholder (`reserved_121`, plain stone, never generated or placed) until the animals' block lands.

**Fluids (amends §33.9, §35).** Wherever §35 says "WATER source" read `isWaterSource`. `WATER_RULE_IDS` ends with TAINTED_WATER.
Rule 2a: a FLOW / FALL cell generated as a source becomes THAT source again (`_naturalSource`: `world.originAt` is WATER or
TAINTED_WATER); else with ≥ WATER_SOURCE_NEIGHBOURS source side neighbours over a floor it becomes TAINTED_WATER when any of
them is, else WATER. §33.9: a FLOW / FALL edit is dropped when its origin is AIR or a source. Flowing and falling water out of
a tainted source are the ordinary WATER_FLOW_k / WATER_FALL blocks (so it LOOKS like any water: only the hint tells).
`waterQualityAt(getBlock, q, y, r) → 'fresh' | 'tainted'` (QUALITY_TRACE_MAX 256 cells): TAINTED_WATER → tainted; WATER or not
water → fresh; WATER_FALL is fed by the water above it; WATER_FLOW_k by every side neighbour that spreads with E = k + 1 and by
any water above it; tainted when ANY source reached is tainted, else fresh (also when no source is found). So a spillway
never makes a pond fresh.

**Drinking.** `RATES.GULP_TAINTED_SICK` 0.4 (fresh stays `GULP_FRESH_SICK` 0.06). `gulpWater(v, quality, random)` and
`Survival.drink(quality, random)`: quality 'fresh' | 'salt' | 'tainted' (a boolean is the old salty flag); tainted = fresh's
+8 with the 0.4 chance; one `random()` per fresh or tainted gulp, none for salt. Item `pot_tainted` "Pot of Tainted Water"
(food, stack 1, hydration 30, sick 0.6, useS 1, returns clay_pot, never spoils; the last food).
`FIRE_TRANSFORMS.pot_tainted = { to: 'pot_boiled', seconds: 15, spot: 'centre' }`; `CENTRE_POTS` ends with it.
survivalControl: `WaterQuality`, `waterKind(tainted, salty, stream = false)` (tainted wins; a generated stream's column is
never salt; else the biome), `WATER_POTS { fresh: 'pot_water', salt: 'pot_seawater', tainted: 'pot_tainted' }`,
`waterHint(quality | salty, potSelected)` → `Fresh water` / `Sea water (salty)` / `Tainted water` + ` · R: drink` (tainted:
`drink (risky)`) or ` · R: fill the pot`. `interactKind`: with `ctx.waterQuality(q, y, r)` the fill / drink action carries
`quality`, `salty` (quality === 'salt') and the hint; without it `ctx.salty` works as before. main:
`waterQualityOf(q, y, r) = waterKind(waterQualityAt(…) === 'tainted', isSaltyBiome(biome), worldGen.streamAt(q, r))`; fill
gives `WATER_POTS[quality]`; drinking with the head under water uses the eye cell; the boil tip also follows a poisoning by
`pot_tainted`.

**Spoiling into.** `FoodDef.spoilsTo` (item key): a spoiled item turns INTO it. `spoilSlots(slots, dt, random, spoiled,
itemOf = getItem)`: one `random()` per perishable stack, probability `min(1, n·dt / spoilS)`, as before; with `spoilsTo` a
stack of one becomes `{ k: spoilsTo, n: 1 }` in place, one of a bigger stack is put with `fitStack` over the same slot array
and, when it does not fit, nothing spoils that time; `spoiled` counts the original key. `pot_water`: `spoilS`
`POT_WATER_SPOIL_S` 2880 (2 × DAY_LENGTH_SECONDS), `spoilsTo: 'pot_tainted'`. `main.spoiledText`: lost items as before, then
`N <name> stood too long: now <spoilsTo name>.` per turning key. This is an item rule: it holds in every Survival world.

**Generation 3 ponds.** A liquid pond is TAINTED_WATER when `rand3(kq, POND_TAINT_SALT 0x7a1, kr, seed ^ POND_SALT) <
POND_TAINTED_SHARE` (0.75), the whole pond; a SNOWY pond stays ICE. `worldGen.pondTaintedAt(q, r)`: true for the pond water
columns of a tainted pond (false below generation 3).

**Generation 3 streams.** Constants: `STREAM_CELL` 48, `STREAM_SALT` 0x57e4, `STREAM_CHANCE` 0.5, `STREAM_ASCENT` 12,
`STREAM_SPRING_MIN_HEIGHT` SEA_LEVEL + 3, `STREAM_SPRING_MAX_HEIGHT` 83, `STREAM_MAX_LEN` 64, `STREAM_MIN_LEN` 10,
`STREAM_REACH` = ASCENT + MAX_LEN + 1, `STREAM_MARGIN` 2, `STREAM_MAP_SIDE` 20.
1. *Where.* Grid cell (kq, kr) has a candidate when `((hash2(kq, kr, seed ^ STREAM_SALT) >>> 8) & 0xffff) / 65536 <
   STREAM_CHANCE`, at `(kq·48 + spot % 48, kr·48 + (spot >>> 8) % 48)`, `spot = hash3(kq, 1, kr, seed ^ STREAM_SALT)`; none
   when that column is sea or above 83. It climbs up to STREAM_ASCENT columns to the highest neighbour by `rawHeight` (getColumn's
   height before rounding), never above 83; the spring must be PLAINS / FOREST / SNOWY, at least SEA_LEVEL + 3 high and not
   within 2 of an accepted pond centre. The channel steps to the lowest neighbour by `rawHeight` while one is lower; it ends
   before a sea column (height < SEA_LEVEL), before a column within 2 of an accepted pond centre (that column is included, and
   ends it, only when its own level equals the pond's), in a hollow, or at STREAM_MAX_LEN columns. Fewer than STREAM_MIN_LEN
   columns: no stream. In a hollow the neighbours of the last column join as a pool when their height is its level or one above,
   their own level equals it and they are not on a pond's ground.
2. *Level.* A stream column's WATER source is at `level = max(SEA_LEVEL, min(height of the column and of its six neighbours))`.
3. *Steps.* `streamBottom`: with a lower stream column beside it, a column holds WATER_FALL below its source down to one cell
   below the lowest such neighbour's level; else nothing below the source. `stampStreams(blocks, heights, map)`: AIR from
   level + 1 to height + 1, WATER at level, WATER_FALL down to the bottom, STONE in the bed cell when it is not solid; and for
   every stream column in the chunk or one column outside it, AIR in this chunk beside one of its water cells becomes STONE,
   except from a neighbouring stream column's own lowest water cell up.

`generateChunk` (generation 3): ores (with §77's coal seams), ponds, **streams**, trees (a tree whose trunk column is a stream
column is left out; `treeTrunkAt` is unchanged, so callers that place things by it also check `streamAt`), flora (skips
stream columns: their top is not the biome's surface). `chunk.heights` stays the generated terrain height. Streams are traced
once per grid cell and stream-level maps kept per chunk (bounded caches; pure). `worldGen.streamAt(q, r)`,
`worldGen.streamLevelAt(q, r)` (the source's y, or −1): pure, false / −1 below generation 3. **At rest:** the real water rule
run on every generated water cell changes nothing. Measured: stream columns are about 0.4–0.5 % of the land; from a plains or
forest start the nearest stream is a median 25–29 columns away, within 60 for about nine starts in ten.

### 76.4 Game animals — deer, rabbits, pheasants, wild turkeys, the bear, fish (`src/animals.js`, `src/animalRenderer.js`)

> **§88 amendment:** the spawning below (`_spawnHerd` per pool, SMALL_CHANCE, SMALL_TARGET, BEAR_NEAR, the schools of
> fish and FISH_CHECK_S … FISH_CAP, the fish's `despawn`) is retired: the game animals live in their zones and are born
> like the others (birds too: the eggs of a Ground Nest never hatch). A stag is a grown male deer (`sex`; drawn on the
> deer's `male` body; `variant` 1 is kept for the old field); every grown hen lays (NEST_HEN_P is retired); fish live in
> the streams and the untainted ponds of their zone.

Amends §69 and §72. Six kinds join `SPECIES` (`ANIMAL_KINDS`: cow, sheep, horse, wolf, deer, rabbit, pheasant, turkey, bear,
fish). None is lured or tamed (`lure: NO_LURE`, `tame: 0`). Optional species fields: `pool` ('herd' when absent, 'small',
'fish'; `poolOf(kind)`), `calm` (its own CALM_FACTOR), `zigzag`, `flush` ('fly' | 'glide') with `cruise` (m above the
ground), `nests`, `predator`, `snare: false`, `water`, `pad` (extra crosshair reach), `despawn`, `alarm`. ANIMAL_MAX 40.

- **Species**: deer (r 0.36 × h 1.25, health 8, notice 16, 1.3 × SPRINT_SPEED, herd 3–5, calm 2.5), rabbit (0.18 × 0.4, 2,
  8, 1.3 × sprint, 1–3, small, zigzag), pheasant (0.2 × 0.5, 2, 7, 2–4, small, flush 'fly', cruise 2.6, nests), turkey
  ("Wild Turkey", 0.28 × 0.8, 4, 9, 1.2 × sprint, 2–4, small, flush 'glide', cruise 0.9, nests), bear (0.48 × 1.45, 30,
  notice 9, 1.1 × sprint, 1–1, predator, snare false), fish (0.16 × 0.2, 2, 4.5, 2–4, pool fish, water, snare false, pad
  0.14, despawn 70, alarm 4).
- **Deer** run until `notice × calm` (40 m) away. A natural herd's first deer is a stag: `variant` 1 (saved `v: 1`; drawn on
  the `alt` body, antlers). **Rabbits** in flight swerve ZIG_ANGLE 0.7 rad to one side of straight away and change side
  every ZIG_S 0.3–0.6 s.
- **Flush**: `_startle` gives a bird on the ground `air` = FLUSH_S 2.4–3.2 s (pheasant) or TURKEY_GLIDE_S 0.9 (turkey) and
  queues `events.flushed`. While `air ≠ 0` the body is `flying` (physics: no gravity, config FLY_SPEED = FLUSH_SPEED): it
  goes forward only once it has turned to within 1.2 rad of its line, and its height is steered through `input.pullY`
  toward `cruise` above what lies below (climb ≤ FLUSH_CLIMB 6.5, sink ≤ FLUSH_SINK 3.5; a wall ahead: climb; over water
  up to FLUSH_OVER_WATER_S 2.5 longer), then down at FLUSH_SINK until stepPlayer lands it (`air` 0). Water ends a flight.
  `walkPhase` beats at WING_BEAT 26 rad/s in the air.
- **Nests**: blocks GROUND_NEST **121** and GROUND_NEST_EMPTY **132** (shape 'litter', not placeable, not pop-off; tiles
  228–231: the two pictures, the straw skin, the egg skin; mesher `emitNest`: a bed, NEST_WALL.count 6 bundles in a ring,
  NEST_EGGS 3 eggs only in the full one). NEST_HEN_P 0.5 of spawned pheasants and turkeys have a finite `nestIn`
  (NEST_FIRST_S 60–180, then NEST_EVERY_S 240–420; a failed try: NEST_RETRY_S 30). `_layNest`: a calm, wild bird on the
  ground, nobody within NEST_PRIVACY 10, no GROUND_NEST within NEST_SPACING 6 cells; a GROUND_NEST_EMPTY that near is
  refilled, else its own empty cell over solid ground → `events.laid { cell, refill }` (main writes GROUND_NEST). harvest:
  PICKABLE GROUND_NEST → GROUND_NEST_EMPTY with raw_egg 1–3 and feather 50 %; rules h 0.3 by hand (full: raw_egg 1–2 +
  plant_fibre; empty: plant_fibre). World generation places no nest.
- **Bear** (`_bear`; modes 'warn', 'charge'): no reaction beyond `bearRange(a, player)` = max(noticeRange, BEAR_CHARGE_DIST
  3.5 + BEAR_SNEAK_MARGIN 1.5). Inside: 'warn' (`events.warned`; it stands, faces the player; `rear` eases to 1 at REAR_RATE
  5/s) for BEAR_WARN_S 2.5; then 'charge' if the player is within range × BEAR_BACK_OFF 1.35, else it stands down. Within
  BEAR_CHARGE_DIST, or on any `wound`, it charges at once (`_provoke`, `events.charged`; `chase` = BEAR_CHASE_S 9). In
  reach (BEAR_REACH 1.7, heights overlapping, no wall) it mauls every BEAR_MAUL_S 1.4: the player is thrown BEAR_PUSH 8 /
  BEAR_LIFT 5, `events.mauls` (main: BEAR_DAMAGE 18, cause **'bear'**). After a maul it does not advance for BEAR_RECOVER_S
  1. The charge ends when `chase` is out, the player is beyond BEAR_GIVE_UP 24 or gone: `rest` = BEAR_REST_S 8, during which
  it neither warns nor charges unless hurt. A blow moves it BEAR_KNOCK 0.35 × ANIMAL_KNOCKBACK and never makes it run. No
  snare holds or draws it. Swim water, a burning campfire in its path and a two-high wall stop a charge. Its model has ONE
  smooth back (a thin paler strip from shoulders to rump): no hump.
- **Fish** (`_fish`, never stepPlayer): `fishDepth(getBlock, q, r, y)` is the feet height FISH_UNDER 0.24 below the water
  surface of that column (a cell up or down counts), NaN without water or where it is shallower than FISH_MIN_WATER 0.3.
  A fish moves only to where fishDepth is a number, swinging aside or holding still where the water ends, and is removed
  when its own cell has none. Cruise FISH_CRUISE 0.9; a player inside `notice` makes the school (alarm 4) dart at FISH_DART
  5.5 for FISH_DART_S 1.1, then it holds still FISH_REST_S 1.5. `wound` neither knocks nor lifts it. Main: only a spear
  (thrust or thrown) wounds a fish; a fish is left out of resolveBodies and the block-physics bodies; a fish under the
  crosshair does not take R from the water.
- **Spawning**: HERD_WEIGHTS gains deer, bear, rabbit, pheasant, turkey; a kind is weighed against its own pool only. Each
  HERD_CHECK_S: `_spawnHerd(player, world, 'herd')` (HERD_CHANCE 0.35, HERD_TARGET 5 herd animals within HERD_RADIUS) and
  `(…, 'small')` (SMALL_CHANCE 0.4, SMALL_TARGET 4); no bear while BEAR_NEAR 1 is within the radius. Fish: `world.streamAt`
  (AnimalWorld, optional; main: worldGen.streamAt, §76.3) every FISH_CHECK_S 20 with FISH_CHANCE 0.6, in stream water
  FISH_MIN 8..FISH_MAX 30 from the player, while fewer than FISH_TARGET 5 are within FISH_RADIUS 40; FISH_CAP 10. Fish
  therefore live only in generation-3 worlds.
- **Events**: `flushed`, `warned`, `charged`, `mauls`, `laid`. `freed`, `flushed` and `charged` may be queued between two
  updates (remove, wound); each entry is reported by exactly one update (this also ends §69's `freed` entries being
  repeated for good, which reset a snare the moment it caught a second time).
- **Drops** (harvest MOB_DROPS): deer raw_venison 2–3 + rawhide; rabbit raw_rabbit + rawhide 40 %; pheasant raw_fowl +
  feather 2–4; turkey raw_fowl 2–3 + feather 2–4; bear raw_bear 6–8 + rawhide 2–3; fish raw_fish.
- **Items**: materials feather, fletched_dart; foods raw/roast venison (6 / 32), rabbit (4 / 16), fowl (4 / 20), fish
  (4 / 18), bear (7 / 34), egg (5 / 14); raw ones poison 25–35 %. cooking: each raw → roast on a skewer (venison 22 s,
  rabbit 14, fowl 16, fish 12, bear 26, egg 12); the five roasts char in 40 s, a roast egg does not. looseItems:
  THROW_FLETCHED { speed 26, power 3 }, FLETCHED_BREAK_P 0.15, `dartBreakP(key)`, DART_KEYS + fletched_dart. crafting:
  `fletched_dart` at hand, flint + stick + 2 feather + plant_fibre → 4, hammer 1, 3 s. MEAT_LURE gains venison, rabbit,
  fowl and bear, raw and roast. campfireRenderer SPOT_ITEMS gains them (and beef and mutton, which were missing).
- **Damage**: vitals DAMAGE_CAUSES, storage DEATH_CAUSES and survival DEATH_TITLES gain 'bear' ("A bear brought you down.").
- **Models** (animalRenderer MODELS): optional `legs` (2 birds, 0 fish), `hop`, `wiggle`, `wing` (two boards drawn only
  while `air ≠ 0`, legs tucked), `rear` (the body pitches up about the hips by `animal.rear`, the forelegs with it; `swipe`
  swings them) and `head` (its own mesh, kept level while the body rears). `bodyVariant`: a stag is `alt`. *§69.1: every
  kind but the fish now has a head group of its own (it grazes and stares, §100); the wings are feathered lofts.*
- **Commands**: `summon deer|stag|rabbit|pheasant|turkey|bear|fish [q y r]`; a fish only into water.
- **Save**: the `animals` field gains `v` (1 = stag, deer only); at most ANIMAL_MAX 40; a list written before v0.14 validates
  to itself. `air`, the bear's warn / chase / rest and a fish's dart are not saved.

### 76.5 Totals and the guide

After the three parts: BLOCK_COUNT 133 (120 Tainted Water, 121 Ground Nest, 122–131 the plants, 132 Empty Nest); TILE_IDS
174; 248 items (34 tools, 48 materials, 52 foods, 2 heals, 5 wear, 107 blocks), the foods running plants, game, then the Pot
of Tainted Water last; 119 recipes (47 at hand). The Survival Guide tells all of it: "Fresh, tainted and salt", "Water that
stands", "Food in bunches", "What gates what", "Deer and small game", "Fish", "The bear", and a line on older worlds;
handbook.test.js pins each new sentence's numbers to the constants above.

## 77. The build tree: a purpose for every tool, real gates, coal — `src/purpose.js` (PURE), `src/harvest.js`, `src/crafting.js`, `src/worldgen.js`

**A purpose line.** `purpose.PURPOSE` maps an item key to one sentence of at most `PURPOSE_MAX` (64) characters on what
the thing is for and what it unlocks: every tool (a test checks all of them), the five workplaces ("Workplace: …") and the
key parts (cord, campfire, snare, bellows, clay pot, charcoal, torch, sleeping hide, basket). `purposeOf(key)` → the line
or ''. `crafting.listRecipes` puts it on every RecipeView as `purpose` (of the main output); packUI draws it on the card
as `.card-purpose` under the name, with the whole line as its tooltip. Tests check each gate a line names against
`BLOCK_RULES` and `RECIPES`.

**The gates.** Each step of the ladder opens something no lesser tool does:

- **Shovel 1.** CLAY needs a shovel (tier 1; `harvestHint`: "Clay · needs a wooden shovel or better" — `gateToolName`
  names the real tool). Clay builds the Kiln, so the first shovel gates it. Clay is no longer a bare-hand job
  (not in `HAND_GATHER`).
- **Picks.** Flint (2): stone, coal ore, copper ore, obsidian. Copper (3): tin ore. Bronze (4): iron ore. Iron (5): gold
  ore (it was 4). Steel (6): diamond ore (it was 2).
- **Coal.** Smelting and casting copper and bronze burn `coal` itself, not `#fuel`: copper_ingot (2), tin_ingot (1),
  bronze_ingot (3), copper_block (1), gold_block (2) and the eleven copper and bronze tools (1 each). Firing clay (pot,
  bricks, crucible, mold) and the kiln's other jobs still take `#fuel` (coal or charcoal); the Bloomery and the Forge
  still take charcoal only. So coal — a flint pick's work — gates the metal ages.
- Unchanged gates, now tested: hammer 1 knaps flint; axe 1 for logs and the Work Stump, axe 2 for planks; knife 2 for
  leather; hammer 3 draws wire, 4 works iron, 5 forges steel and builds the Workbench, 6 sets gems; the crucible and the
  mold cast; the bellows build the Bloomery and the Forge.
- A gate is "a tool of that kind at that tier OR BETTER": a flint axe stands in for the stone axe, any knife cuts
  leather, a steel pick mines gold. `tests/integration/progression.test.js` works out everything obtainable from bare
  hands in a generated world, checks that every tool, workplace and recipe is reachable, and that taking any gate away
  (with every better tool of its kind) closes exactly the next step.

**Coal seams you can see (generation 3).** `ORE_TABLE_GEN3`, run after ORE_TABLE_GEN2 with `oi` continuing (older veins
keep their rng streams): COAL_ORE, 8 attempts a chunk, y SEA_LEVEL − 4 … SEA_LEVEL + 18, 12–20 cells, replacing STONE
and DIRT. About 30 cells a chunk, of which about one is open to the air: seams show in cliff sides, stream banks and on
bare rock.

## 78. Wild plants in 3D — `src/plantModels.js` (PURE), `src/mesher.js`, `src/blocks.js`

> **§105 amendment (phase 4 of the characters):** the plants below are no longer boxes and cards cut from their 16-px
> tiles: each is a hex-faceted KIT model (faceted stems, leaf cards in whorls and sprays with gaps, blades, fronds,
> discs, gems) painted from the plant atlas, in three levels of detail, its variant chosen per cell (§105). The turn,
> nudge and size per cell, the cutout layer, the own-cell light, no tint, no AO and no culling stand. The parts, the
> compiler and the limits of this section now serve only the furniture (§85), under new names (§105.3); a plant's
> 16 × 16 tile stays its Pack picture (far away it is a picture of its own model: §105.3's card).

Amends §59 (the plants' shape), §75 (it follows the litter's style) and §76.2. No block, tile, item or recipe is added.

**The shape.** The seventeen wild plant blocks (ids 78–84 and 122–131, picked ones included; §81 adds eight, 151–158)
have `BlockDef.shape` `'model'`. `'cross'` — three crossed pictures — is withdrawn: no block uses it, and the mesher's `emitCross` and its
`CROSS_*` constants are gone. A plant keeps `icon: 'flat'`: its 16 × 16 tile is still its picture in the Pack, and it is
the skin every face of its model is cut from, so the two are plainly the same plant.

**A model** (`plantModels.js`, pure data) is a list of parts, sized in TEXELS (`PLANT_TEXELS` 16 to the metre; x and z
from the middle of the cell, y up from its floor):

- `box` — `at` (the middle of its base), `size [w, h, d]`, `side` (a tile rect `[u, v, w, h]`, v down, shown on its four
  sides), optional `end` (the two faces across its x axis), `top` (default `side`; `null` when something sits on it) and
  `under` (only a part that overhangs has an underside). Five faces by default.
- `card` — one upright picture across the part's z axis (`size [w, h]`, `side` its rect), for a leaf, a blade or a frond;
  `taper` narrows its top (a pointed leaf). The cutout material shows both its sides.
- `group` — members in a frame of their own (a pad of the prickly pear, a flower spike).
- Any part: `yaw` (about +y; its +x turns to (cos yaw, −sin yaw)), `lean` (its top tips toward its +x, about its base),
  `shade` (a multiplier), `fruit` (left off a picked plant).

`compilePlantModel(parts, bare)` → a Float32Array of `PLANT_QUAD_STRIDE` (24) floats per quad: four corners (x, y, z in
metres, then u, v in texels of the tile; corner 0 bottom-left, 1 bottom-right, 2 top-right, 3 top-left, counter-clockwise
seen from the normal's side), the unit normal, the shade. A box face has its true normal. A card's normal is its upper
face's with the tilt × `CARD_NORMAL_LIFT` (0.5), so the underside of a leaning leaf is dim, not black.
`plantModel(id)` → the compiled model of a block, or null; `plantModelTile(id)` → the tile to cut from when it is not the
block's own TOP tile, else null; `PLANT_MODELS` → `{ parts, bare?, tile? }` by block id.

**The mesher** (`emitModel`, cutout layer). Per world cell the model is turned by `cellHash(q, r) · 2π`, moved off the
middle by up to `MODEL_JITTER` (0.04 m; salts 1 and 2) and sized between `MODEL_SCALE_MIN` (0.9) and `MODEL_SCALE_MAX`
(1.05; salt 5). Every vertex is lit by the plant's own cell (§62) and coloured grey by the litter's rule (§75): a shade
from where the face looks (top brightest) × the quad's shade, × `LITTER_GROUND_SHADE` on vertices within 3 cm of the
floor. No biome tint. A plant never culls a neighbour and has no ambient occlusion.

**Limits** (plantModels.test.js): before sizing, a model stands on the floor (lowest y = 0), is 0.3–0.95 m tall, reaches
at most 0.54 m from the middle and is at least 0.3 m across both ways; every face is cut from whole texels, more than
30 % of them opaque; at most 80 quads, and the tussock (it grows everywhere) at most 12.

**The plants.**

| Plant | Model |
|---|---|
| Honeycap | a cream foot and stem, a golden cap in three steps (10, 8, 5 wide) with pale gills under it; a small one beside it |
| Frecklecap | a thin white stem with a ring, a wide flat freckled cap (11) with a low peak, gills under it; a small one beside it |
| Wild Onion | three bulbs in a ring, each with two leaf cards; a white flower ball on a tall stalk |
| Wild Carrot | the orange crown of the root; six feathery frond cards leaning out |
| Hazel Thicket | four stems, three of them leaning; a crown of one big lump, a top and three side lumps; five nuts standing out of it |
| Crab Apple | a trunk on a foot; a round dark crown in lumps; five red apples standing out of it |
| Healwort | a pale core and seven pointed leaves lying out in a rosette; three violet flower spikes (the fruit) |
| Honeyberry | a short trunk, a low wide crown with a top and two side lumps; five berry clusters |
| Tussock | three crossed cards of the tuft and six tapering, golden-tipped blades splaying out |
| Cattails | three stalks of different heights, each with a brown head and a tip; five long blades at their feet |
| Wild Tuber | ten broad veined leaves in two tiers, lying low; the tuber just showing |
| Prickly Pear | a pad built of four slabs, two more pads leaning out of its top, five red fruit on their rims |

**Picked plants.** A picked plant is its own block with its own tile; its model is the fruiting one compiled with
`bare` (the same quads in the same places, less the fruit), so picking visibly takes the nuts, apples, berries, fruit
or flower spikes away. The picked Honeyberry's own tile is too sparse to wrap a box, so its lumps are cut from a
berry-free corner of the bush's tile (`tile: TILE.HONEYBERRY_BUSH`).

## 79. The lean Survival: generation 4, sparser animals, riskier raw water — `src/worldgen.js`, `src/animals.js`, `src/config.js`, `src/vitals.js`, `src/items.js`

> **§88 amendment:** the "sparser animals" table's chances, targets and pig repopulation are retired (populations.js:
> each zone holds its carrying capacity, seeded at 0.6 of it). The group sizes remain as the guide's words for a herd.

Amends §76 (the harder Survival) and §66 (raw water). With §80 (plants that spread, farming) and §81 (plants that are not
food) it is the answer to "food is too plentiful": less to find, more to look after.

**Generation 4** (`GEN_LATEST` 4, new worlds only; generations 1–3 are byte for byte what they were). It is generation 3
with most of its food taken away:

- `PATCH_TABLE_GEN4` begins with `PATCH_TABLE` row for row with the same salts, each `chance` × `LEAN_PATCH_CHANCE`
  (0.45) and each `fill` × `LEAN_PATCH_FILL` (0.8). The Healwort (no food, already rare) keeps its chances and only gets
  the thinner fill. `CAVE_TROOP_GEN4` is the cave troop with both factors. (§81: two of those rows gain a look-alike,
  and four rows of plants that are not food follow them.)
- Because the rolls are the same, a patch of generation 4 is always a patch of generation 3 of the same seed, and each
  of its plants stands where it stood there. Where a patch plant is gone, the per-column flora roll decides the cell as
  it would have without the patch (nothing, tussock, stones, a branch, a gravel patch).
- Streams, ponds, tainted ponds, trees, ores and every other rule are generation 3's.
- Measured on the test seed over 162 chunks: 310 patch plants in generation 3, 106 in generation 4 (about one in 390
  columns; 103 since §81, which turned three of them into a look-alike). `worldGen.PATCH_TABLE` is the table of the
  world's own generation.

**Sparser animals** (every Survival world):

| | was | is |
|---|---|---|
| `HERD_CHANCE` / `HERD_TARGET` | 0.35 / 5 | 0.2 / 3 |
| `SMALL_CHANCE` / `SMALL_TARGET` | 0.4 / 4 | 0.25 / 3 |
| `FISH_CHANCE` / `FISH_TARGET` | 0.6 / 5 | 0.4 / 3 |
| group sizes: cow, sheep | 2–4 | 1–3 |
| horse, wolf | 2–3 | 1–2 |
| deer | 3–5 | 2–3 |
| rabbit | 1–3 | 1–2 |
| pheasant, turkey, fish | 2–4 | 1–3 |
| `PIG_NATURAL_COUNT` | 3 | 2 |
| `PIG_REPOP_CHECK_S` / `PIG_REPOP_TARGET` | 240 / 2 | 420 / 1 |
| pigs a repopulation brings (`PIG_REPOP_COUNT`) | 2 | 1 |

The bear stays alone (1). `ANIMAL_MAX`, the distances and the weights by biome are unchanged.

**Raw water.** `RATES.GULP_FRESH_SICK` 0.2 (it was 0.06): one raw gulp of fresh water in five poisons. A raw Pot of Water
poisons 0.4 of the time (it was 0.2). Tainted water is unchanged (0.4 a gulp, 0.6 a pot) and stays the worse choice;
boiled water stays safe. The guide quotes all four numbers from the tables.

## 80. Plants that spread; farming; slower regrowth — `src/farming.js` (PURE), `src/spread.js` (PURE), `src/harvest.js`, `src/blocks.js`, `src/tiles.js`, `src/plantModels.js`, `src/items.js`, `src/itemArt.js`, `src/survivalControl.js`, `src/main.js`, `src/handbook.js`

Amends §44 (harvest: picking, regrowth), §47 (blocks, tiles), §49 (main), §73 (the guide), §76.2 (flora) and §78 (plant
models). Everything here is a rule of the game, not of how the land is made: it holds in every Survival world, whatever
its generation. Nothing new is saved: a planted cell is its block id, a new wild plant is an ordinary edit, and every
step is a memoryless chance per second.

### 80.1 Slower regrowth

`config.REGROW_MEAN_S` is **2880** (two game days; it was 600). `Regrowth` is otherwise unchanged.

### 80.2 Seeds

Three materials, stack 32, after `fletched_dart`, each with a picture in itemArt.js: `carrot_seeds` "Carrot Seeds",
`onion_seeds` "Onion Seeds", `healwort_seeds` "Healwort Seeds" (`SINGULAR_NAMES`: Carrot Seed, Onion Seed, Healwort
Seed). `harvest.SEED_DROPS`: `carrot` = 1–2 carrot_seeds with p 0.5, `onion` = 1–2 onion_seeds with p 0.5, `healwort` =
1 healwort_seeds with p 0.35. Each is one more drop group, after the plant's own, of BOTH the `PICKABLE` row and the
`BLOCK_RULES` row of CARROT_PLANT, ONION_PLANT and HEALWORT_PLANT (the ripe one), so breaking still gives what a pick
gives. Its chance roll comes after the crop's rolls, then its count roll.

### 80.3 The crops (`farming.js`)

`CROPS` (nine `CropDef`s in block-id order; the order, the kind keys and the names come from `blocks.CROP_ROWS`) and
`PLANTABLE` (item key → kind key):

| kind | name | planted from (`from`) | `back` | `grown` | `soil` |
|---|---|---|---|---|---|
| carrot | Wild Carrot | carrot_seeds | carrot_seeds | CARROT_PLANT | GRASS_BLOCK, DIRT |
| onion | Wild Onion | onion_seeds, wild_onion | onion_seeds | ONION_PLANT | GRASS_BLOCK, DIRT |
| tuber | Wild Tuber | wild_tuber | wild_tuber | TUBER_PLANT | GRASS_BLOCK, DIRT |
| honeyberry | Honeyberry Bush | honeyberries | honeyberries | HONEYBERRY_BUSH_BARE | GRASS_BLOCK, DIRT |
| hazel | Hazel Thicket | hazelnuts | hazelnuts | HAZEL_THICKET_BARE | GRASS_BLOCK, DIRT |
| crab_apple | Crab Apple Bush | crab_apple | crab_apple | CRAB_APPLE_BUSH_BARE | GRASS_BLOCK, DIRT |
| healwort | Healwort | healwort_seeds | healwort_seeds | HEALWORT_PLANT_BARE | GRASS_BLOCK, DIRT |
| prickly_pear | Prickly Pear | cactus_fruit, unpeeled_cactus_fruit | unpeeled_cactus_fruit | PRICKLY_PEAR_BARE | SAND, RED_SAND |
| cattails | Cattails | cattail_root | cattail_root | CATTAILS | GRASS_BLOCK, DIRT, SAND |

A `CropDef` is `{ key, index, name, from, back, planted, sprout, grown, soil, reed }`; `reed` is true for cattails only.
A crop's name is the display name of its ripe plant less a closing " Plant". A bush, a thicket, a Healwort and a
prickly pear grow up PICKED (`*_BARE`): `Regrowth` tracks the write and brings the first fruit. Mushrooms cannot be
planted. Exports: `SOIL_EARTH`, `SOIL_SAND`, `SOIL_SHORE`, `SOIL_WORDS`, `cropOf(kind)`, `cropOfItem(key)`,
`cropOfBlock(id)`, `isPlanted(id)`, `isSprout(id)`, `soilWords(soil)` ("grass or dirt", "grass, dirt or sand").

### 80.4 Farm blocks, tiles and models

**Blocks.** `PLANTED_<KIND>` 133–141 (`planted_carrot`, "Planted Wild Carrot", …) and `<KIND>_SPROUT` 142–150
(`carrot_sprout`, "Wild Carrot Sprout", …), in CROP_ROWS order. (The sprout keys are `CARROT_SPROUT` …, not
`SPROUT_CARROT`: a BLOCK key is its block's name in capitals, wave0.) Flags: `SPRITE` (the PLANT flags, shape `'model'`,
flat icon), `placeable: false`, soundGroup `'grass'`. They have no picker entry and no item. `FARM_IDS` (18 ids, in id
order), `isFarmBlock(id)`. They are pop-off blocks (`isPopOff`, `POP_OFF_IDS` 39 ids; `popOffEffect`: 4 earth-brown
dust, `'break:grass'`) but not wild plants (`isPlant` false: nothing generates them and R does not pick them).
BLOCK_COUNT 151.

**Break rules.** A planted block: 0.3 s by hand, no tool, tier 0, one group: its crop's `back` item with p
`SEED_BACK_P` (0.5). A sprout: 0.3 s, no drops.

**Tiles** (tiles.js comments normative): `SEEDBED` 205 and `SPROUT` 206; every face of every planted block is the
first, of every sprout the second. Both are cut-outs (alpha 0 or 255) on one shared mound of dark tilled earth (rows
10–15, painted with the "seedbed" seed, so the two are the same earth pixel for pixel). The seedbed adds a marker twig
with a pale rag and nothing green; the sprout a green stem and two seed leaves. TILE_IDS 176 (207 is free).

> **§105 amendment:** the seedbed and the sprouts are kit models: one faceted mound of tilled earth under all eighteen,
> the seedbed's marker twig and rag on it, and each sprout a seedling of ITS OWN crop (carrot fronds, onion leaves, a
> tuber leaf, a twig of its bush or tree, a silver rosette, a little pad, reeds). The paragraph below is history.

**Models** (plantModels.js, §78's parts; one model for all nine planted blocks, one for all nine sprouts). The mound:
two steps, 10 × 1.5 × 10 and 7 × 1.5 × 7 texels. The seedbed (21 quads, 0.57 m): the mound, a twig 1.5 × 6 × 1.5
leaning a little, a rag 0.75 × 2 × 3 tied to it. The sprout (27 quads, 0.63 m): the mound, a stem 1.5 × 4 × 1.5, two
leaf boxes 5 × 1 × 3.5 lifting away from the stem. Every face is cut from solid texels. Both meet §78's limits
unrelaxed.

### 80.5 Planting

`farming.plantAt(getBlock, key, q, y, r)` → `{ crop, block, cell: [q, y + 1, r], hint }` when `key` is plantable, the
block at (q, y, r) is in its crop's `soil` and the cell above is AIR; else null. Hint: `Grass Block · R: plant Carrot
Seeds`. `wrongGroundHint(getBlock, key, q, y, r)` → `Carrot Seeds grow in grass or dirt` (`grows` for a name that does
not end in s) when the item is plantable, the cell above is AIR and the block is not its soil; else null.

`survivalControl.interactKind` step **7c** (after the circuit parts, before water): with `ctx.getBlock`, a plantable
`selectedKey` and `hit.face === FACE_TOP`, `plantAt` on the hit cell gives `{ kind: 'plant', q, y, r, key, block,
hint }`. Soil is none of the blocks of steps 1–7b, so no earlier R changes: a pickable plant under the crosshair is
still picked, water nearer than the soil is still drunk. Food is eaten with the use button (RMB), never R. R does not
repeat planting while held.

main `plantSeed(q, y, r)`: `plantAt` again, `placeRefusal`, then `placeBlockAt(block, cell)` (the path a player's block
placement takes: `playerSetBlock`, the place sound, `updateHit`), then one item is used up. The target hint shows the
action's hint; on the wrong ground, after the tool and hand-gather hints, `wrongGroundHint` (top face only).

### 80.6 Water and sky

- `hasSky(getBlock, q, y, r, top?)`: no opaque block anywhere above the cell in its column. Leaves, glass and water let
  the light through.
- `waterNear(getBlock, q, y, r, reach, isFresh?)`: a water cell (`isWater`) within `reach` cells (hex distance) of the
  plant's cell at y (one above the soil), y − 1 (the soil's level) or y − 2 (one below); with `isFresh`, only a cell it
  accepts.
- `cropState(getBlock, waterQuality, q, y, r, crop)` → `{ sky, watered, reed }`. `watered`: water within
  `FARM_WATER_REACH` (**4**) whose `waterQuality(q, y, r)` is `'fresh'` (main passes `waterQualityOf`, the drinking
  code's judgement: neither tainted nor salt; without the callback every water counts). `reed`: true unless the crop is
  a reed with no water of any kind within `REED_WATER_REACH` (**1**).
- `farmHint(id, state)`: `<block name> · needs open sky` (no sky), else `· needs water beside it` (a reed without it),
  else `· watered`, else `· dry: slow, and it may not take` (planted) or `· dry: slow` (a sprout). main shows it for a
  farm block in the crosshair and keeps the answer for 0.5 s per block.

### 80.7 Growth

`farming.Growth` is modelled on `Regrowth`: `cells` ("q,y,r" → `{ q, y, r, id }`), `size`, `has`, `track(q, y, r, id)`
(farm ids only; at most `MAX_GROWTH_TRACKED` 4096; a known cell takes the new id), `untrack`, `onBlockChange(q, y, r,
prev, next)`, `loadFromEdits(edits)` (every FARM_IDS cell of World.edits), `clear`, and

`step(dt, random, isLoadedCell, getBlock, waterQuality?)` → `GrowthEvent[]` `{ q, y, r, from, to, crop, took }`:

- Cells in unloaded chunks are frozen: no roll.
- Every other tracked cell draws one `random()` `u`, in tracking order. Its moment comes when `u < min(1, dt / mean)`:
  `SPROUT_MEAN_S` for a planted block (**1440** watered, **4320** dry), `GROW_MEAN_S` for a sprout (**2880** watered,
  **7200** dry).
- Nothing happens without open sky, nor to a reed without water within 1 cell.
- The world is looked at only when `u` is below the watered chance (the outcome is the same as looking first; a big
  field costs nothing).
- At its moment a planted block draws once more: it takes with probability `SEED_TAKES` (**0.8** watered, **0.35**
  dry) and `to` is its sprout; else `to` is AIR and `took` is false. A sprout's `to` is its crop's `grown` block.
- A cell with an event stops being tracked; main's write tracks a sprout again through onBlockChange.

`failLine(crop)`: `A planted Wild Carrot did not take.` (`A planted Cattail did not take.`).

### 80.8 Plants that spread (`spread.js`)

**Kinds** (`SPREAD_KINDS`, one frozen row each: `{ key, index, blocks, born, soil, cap, shade, cave, reed }`). The nine
crops in CROPS order, each born as its crop's `grown` block on its crop's soil, then the two mushrooms, born ripe:

| kind | blocks (ripe and picked count alike) | cap |
|---|---|---|
| carrot | CARROT_PLANT | 8 |
| onion | ONION_PLANT | 8 |
| tuber | TUBER_PLANT | 6 |
| honeyberry | HONEYBERRY_BUSH, HONEYBERRY_BUSH_BARE | 5 |
| hazel | HAZEL_THICKET, HAZEL_THICKET_BARE | 4 |
| crab_apple | CRAB_APPLE_BUSH, CRAB_APPLE_BUSH_BARE | 4 |
| healwort | HEALWORT_PLANT, HEALWORT_PLANT_BARE | 3 |
| prickly_pear | PRICKLY_PEAR, PRICKLY_PEAR_BARE | 5 |
| cattails | CATTAILS (`reed`) | 10 |
| honeycap | HONEYCAP_MUSHROOM (`shade`; soil GRASS_BLOCK, DIRT; `cave` STONE) | 8 |
| frecklecap | FRECKLECAP_MUSHROOM (`shade`; the same) | 6 |

The tussock, the farm blocks and everything else do not spread. A new kind is one more row (§81.5 adds four: hemlock,
nightshade, flax and aloe, which are no crops).

**Constants.** `SPREAD_SAMPLES` 48, `SPREAD_RANGE` 48, `SPREAD_RADIUS` 6, `SPREAD_STEP` 3, `SPREAD_RISE` 4,
`SPREAD_MEAN_S` 4320, `SPREAD_COLUMNS` = hexDiscCount(SPREAD_RANGE) = 7057, `SPREAD_BIRTH` = SPREAD_COLUMNS /
(SPREAD_SAMPLES × SPREAD_MEAN_S) ≈ 0.034, `SPONTANEOUS_MEAN_S` 14400, `SPONTANEOUS_CLEAR` 3.

**The chance.** `crowding(n, cap)` = `(cap − n) / (cap − 1)` clamped to 0..1: 1 for a plant alone, 0 at the cap, a
straight line between. `birthChance(n, cap, dt = 1)` = `min(1, SPREAD_BIRTH × crowding × dt)`. A given column is
sampled SPREAD_SAMPLES / SPREAD_COLUMNS times a second, so a plant alone on open ground gives a new plant every
SPREAD_MEAN_S on average (three game days), whatever its kind's cap. (The factor is not `1 − n / cap`: with n counting
the plant itself that would make a lone plant's mean SPREAD_MEAN_S ÷ (1 − 1 / cap), 3.3 to 4.5 days by kind.)

**Looking at the world.**

- `discCells(radius)`: the cells within `radius` of (0, 0) as (dq, dr) pairs, dq rising then dr rising; the middle
  entry is (0, 0). A roll `x` picks entry `min(n − 1, floor(x × n))`.
- `spreaderAt(getBlock, q, r, top?)` → `{ y, kind }` or null: the highest spreading plant of the column that can seed,
  looking down from `top`. A kind that needs the sky does not seed from under an opaque block (leaves are no roof); a
  `shade` kind seeds from anywhere. The look goes on down past the ground and past a roofed plant, so a mushroom in a
  cave is found.
- `countKind(getBlock, kind, q, y, r)`: the columns within SPREAD_RADIUS that hold a block of the kind within
  SPREAD_RISE cells above or below y (the plant's own column included).
- `canGrowAt(getBlock, kind, q, y, r, top?)`: the cell is AIR and y ≥ 1; a sky kind needs its soil below, `hasSky`,
  and (a reed) water within REED_WATER_REACH; a shade kind needs its soil below under leaves or an opaque block, or its
  `cave` ground below under an opaque block.
- `siteNear(getBlock, kind, q, r, y, top?)`: the highest cell of the column within SPREAD_RISE of y where `canGrowAt`
  holds, or −1.
- `surfaceCell(getBlock, q, r, top?)`: the cell above the first block that is neither AIR nor leaves, looking down
  from `top`, when that cell is AIR; else −1.
- `plantNear(getBlock, q, y, r, reach)`: any spreading plant within `reach` columns, SPREAD_RISE up or down.

**One step.** `spreadStep(dt, random, world)` with `world = { getBlock, isLoadedCell, q, r, top? }` (the player's
column) returns one `Birth` `{ q, y, r, id, kind, seeded, parent }` or null:

1. SPREAD_SAMPLES times: one `random()` picks a column of `discCells(SPREAD_RANGE)` round the player. An unloaded
   column is skipped. In a column whose `spreaderAt` is a plant with `birthChance(countKind, cap, dt)` above 0, one
   more `random()` below that chance makes it seed (no roll at or above the cap); a third picks one of the 36 other
   columns within SPREAD_STEP. When that column is loaded and has a `siteNear` the parent's height, the birth is
   `{ id: kind.born, seeded: true, parent: [q, y, r] }` and the step ends. A seed with no site is lost.
2. With no birth so far, one `random()` below `min(1, dt / SPONTANEOUS_MEAN_S)` is the moment for a plant from
   nothing: one more picks a column in range; when it is loaded, has a `surfaceCell`, and no spreading plant stands
   within SPONTANEOUS_CLEAR cells (`plantNear`), one more picks among the kinds for which `canGrowAt` holds there, if
   any (`seeded: false`, `parent: null`).

So there is at most one birth a second, a birth is only ever into AIR, and nothing is written here. `Spread` is the
session's object: `step(dt, random, world)` is `spreadStep` and counts `seeded`, `spontaneous`, `births` and `last`;
`clear()`.

Measured (spread.test.js, seeded): 37 lone plants over 40 000 s give births 0.97–0.98 of SPREAD_MEAN_S apart; a patch
of three onions left alone is eight onions after five days and is still eight after forty (births land within three
cells, so a small patch stays inside its own radius and stops at its cap); bare land gets 2 plants from nothing in
forty days.

### 80.9 main.js

- State: `growth` (Growth) and `spread` (Spread), one per session. `onBlockChanged` calls `growth.onBlockChange` after
  `regrowth.onBlockChange`; `loadSurvival` calls `growth.loadFromEdits(world.edits)` and `spread.clear()`;
  `clearSurvival` clears both.
- `farmSecondOn(dt, random, { world, growth, spread, isLoadedCell, waterQuality, q, r, say? })` (exported) →
  `{ sprouted, grown, failed, births }`: every Growth event is written with `world.setBlock(q, y, r, to, true)` when
  the cell still holds `from`; a seed that did not take is told through `say(failLine(crop))` when the player's column
  is within `FAIL_NOTICE_CELLS` (24) of it; then `spread.step`, and its birth is written (lazily) only into a cell that
  is AIR. `stepSurvival` calls it once a second, right after regrowth, with Math.random: Survival only, any generation.
- Debug handle (`window.__caelancraft`, GameContext): `growth`, `spread`, and `farmStep(seconds)`: `farmSecondOn` in
  1 s steps, at most `FARM_STEP_MAX_S` (14400), returning the summed counts and `seconds`. Nothing else ages.

### 80.10 Totals and the guide

BLOCK_COUNT 151; TILE_IDS 176; 251 items (34 tools, 51 materials, 52 foods, 2 heals, 5 wear, 107 blocks); recipes
unchanged. (§81.6 has the totals after the plants that are not food: 159, 183, 261.) The Survival Guide's Food and fire
chapter gains two pages after "Food in bunches" (§81 puts two more between them): "Leave some to seed"
(`handbook.patchCaps()`, `SPREAD_WORDS`) and "Planting"; "Foraging" says a picked bush fruits again on average after
about 2 game days. handbook.test.js pins every number of the three to the constants above.

## 81. Plants that are not food — greenery, poisonous look-alikes, useful plants — `src/blocks.js`, `src/tiles.js`, `src/plantModels.js`, `src/items.js`, `src/itemArt.js`, `src/harvest.js`, `src/worldgen.js`, `src/spread.js`, `src/fallingblocks.js`, `src/pickerModel.js`, `src/handbook.js`

Amends §44 (harvest), §43 (items), §47 (blocks, tiles), §76.2 (flora), §78 (plant models), §79 (generation 4), §80.8
(plants that spread) and §73 (the guide). The land of the lean Survival stays full of plants; only some of them are food.
Three kinds are added: greenery that is simply there, two poisonous look-alikes that have to be told from the food they
imitate, and two plants worth gathering for something other than eating. The rules about blocks, items, drops and
spreading hold in every world; only generation 4 GROWS the plants (generations 1–3 are byte for byte what they were).

### 81.1 Blocks, tiles and items

**Blocks** 151–158, appended in id order, all `SPRITE` (the PLANT flags, shape `'model'`, a flat icon):

| id | key | display name | sound | what it is |
|---|---|---|---|---|
| 151 | FERN | Fern | grass | forest-floor greenery |
| 152 | MEADOW_DAISIES | Meadow Daisies | grass | greenery of the plains |
| 153 | THISTLE | Thistle | grass | greenery of plains and mountains |
| 154 | HEMLOCK | Hemlock | grass | the Wild Carrot's look-alike; it poisons |
| 155 | NIGHTSHADE_BUSH | Nightshade Bush | leaves | the Honeyberry Bush's look-alike; it poisons |
| 156 | NIGHTSHADE_BUSH_BARE | Picked Nightshade Bush | leaves | picked; it regrows. Not placeable |
| 157 | FLAX | Flax | grass | the fibre plant |
| 158 | ALOE | Aloe | grass | its leaf heals |

BLOCK_COUNT 159. `isPlant` and `PLANT_IDS` (25 ids, in id order) include all eight; so do `isPopOff` and `POP_OFF_IDS`
(47 ids: the eight follow the farm blocks). `popOffEffect`: six leaves, `'break:leaves'`, each its leaf colour (the
Nightshade the Honeyberry's). The seven placeable ones follow HEALWORT_PLANT in PICKER_ORDER (115 entries) and in the
picker's Wild Plants family, and are block items; the `nightshade_bush` item places NIGHTSHADE_BUSH_BARE (it must
regrow, like the Honeyberry) and both Nightshade blocks give it. No block or item name says which plants poison: the
words poison, toxic, deadly, venom, bad, fool, false, death and sick appear in none (flora.test.js).

**Tiles** 218–224 in the same order (the picked Nightshade shows HONEYBERRY_BUSH_BARE, tile 80); TILE_IDS 183; 207 and
225–227 stay free. Each is a cut-out on alpha 0 with RGB 0, alpha 0 or 255 only, 99–136 opaque pixels, standing on the
bottom row, with clear corners; tiles.js comments are normative. Five are written out pixel for pixel (`paintPicture`:
16 rows of 16 characters and a palette):

- **fern**: a feathery upright frond and two tiers of fronds arching out either side with drooping tips; deep green
  with a dark rib and light toothed edges, and nothing on it but green.
- **meadow_daisies**: three flowers on thin stems over a tuft of leaves, and a bud. A flower is 3 × 3: four white
  petals, shaded corners, a yellow heart.
- **thistle**: a stout stalk with three pairs of jagged leaves ending in pale spines, a scaly green bulb, a purple tuft.
- **flax**: a sheaf of slender dark stems carrying five sky-blue flowers (3 × 3, a pale heart). No other plant is sky
  blue.
- **aloe**: a rosette of thick pointed leaves, sea green with a lit left edge and a dark right edge, eight pale teeth.

The two look-alikes are painted FROM the plant each imitates, so what differs is exactly this and nothing else:

| | the food | its look-alike |
|---|---|---|
| leaves | Wild Carrot: five feathery fronds (`paintCarrotFronds`) | Hemlock: the same fronds, pixel for pixel (the "carrot_plant" seed) |
| flowers | none | three flat white heads, each a white row over a shaded row: 6 wide on rows 0–1, 4 wide either side on rows 2–3 |
| stem | a thin green rib | a stalk 2 px wide from row 2 to row 11 with five purple blotches |
| root | an orange crown (`paintRootCrown`) | the same crown, pale |
| bush | Honeyberry: the berry foliage in the bush's silhouette | Nightshade: the same foliage and silhouette (the "honeyberry_bush" seed) |
| berries | long, pale blue, in clusters | seven round 2 × 2 berries, black-purple, a pale glint on the upper left of each |
| flowers | none | three purple stars: a yellow heart with a petal above, below, left and right |

`paintCarrotPlant` is `paintCarrotFronds` then `paintRootCrown` (its picture is unchanged, byte for byte).

**Items** (261 in all: 34 tools, 51 materials, 54 foods, 3 heals, 5 wear, 114 blocks), each with a picture in itemArt.js:

- `hemlock_root` "Hemlock Root" and `nightshade_berries` "Nightshade Berries" (singular "Nightshade Berry"), foods, after
  `pot_healwort_tea`. Each is the food it imitates in every number but one: `hemlock_root` is `wild_carrot`
  (3 / +1, useS 1.0, stack 16) and `nightshade_berries` is `honeyberries` (4 / +2, useS 0.8, spoilS 1800, stack 32),
  both with `sick: 1` — they always poison, as the Frecklecap does. Neither is in FIRE_TRANSFORMS or any recipe: there is
  no roasting the poison away. Healwort cures it.
- `aloe_leaf` "Aloe Leaf", a heal, after `rag_bandage`: `{ hp: 6, rate: 1.5, useS: 1.0 }`, stack 16. It is put on with
  the use button like a bandage (`useActionOf` → `'bandage'`), heals less than the Fibre Bandage (15 HP, 1.5 s) and
  needs no making.
- Icons: the root is the carrot's shape, pale, under the stub of a purple-blotched stem; the berries are round and
  black on the honeyberry's twig; the leaf is one thick sea-green leaf with pale teeth, cut at its base.

### 81.2 Models (plantModels.js; §78's parts and limits, unrelaxed)

> **§105 amendment:** the eight are kit models (§105.3's table); the tells are kept in 3D and measured in the plant atlas
> (§105.3's limits). The quad counts below are history.

| Plant | Model | quads |
|---|---|---|
| Fern | a low crown; three young fronds standing in it; eight fronds arching out in two tiers, each a feather card with a narrower one drooping from its end | 29 |
| Meadow Daisies | a tuft of four leaves lying out; three stems of different heights (two crossed cards each), each with a flat 4 × 1 × 4 flower tipped outward, its top the whole 3 × 3 flower | 30 |
| Thistle | a stalk, a scaly bulb, a purple tuft in two steps; six leaves in two tiers, each two slabs with a pale end | 78 |
| Hemlock | the carrot's crown (pale) and five leaning frond cards; a purple-blotched stalk with a 6 × 1 × 6 white plate on top, and two more plates on leaning stems | 45 |
| Nightshade Bush | the Honeyberry's model part for part (its picture has a berry in the same corner, so the five berries stand where the honeyberry's do, black); three purple star flowers, one on top and two on the sides | 67 |
| Picked Nightshade Bush | the picked Honeyberry, quad for quad (`bare`, `tile: TILE.HONEYBERRY_BUSH`) | 27 |
| Flax | a foot; five thin stems leaning apart, each with a small leaf and a flat sky-blue flower tipped outward | 60 |
| Aloe | a foot; one upright leaf, three leaning out of the middle and four lying out low round them, each two slabs (the upper narrower), their edges cut from a pale-toothed strip | 77 |

The fern and the daisies grow on about every twentieth column of their biome, so their models are kept light (at most
32 quads; the tussock's limit of 12 stays its own). The tells show in 3D, not only in the picture: the Hemlock has three upward faces of pure white in its upper half and
the carrot none; the Hemlock's crown is pale and the carrot's orange; the Nightshade's five berry boxes are black and the
Honeyberry's blue, in the very same places; the Nightshade's flowers are `fruit` and go with the berries when it is
picked. plantsNotFood.test.js measures each of these in the texels the quads are cut from.

### 81.3 Harvest

- **R picks** (`PICKABLE`): HEMLOCK → AIR, 1 `hemlock_root`; NIGHTSHADE_BUSH → NIGHTSHADE_BUSH_BARE, 2–4
  `nightshade_berries`; FLAX → AIR, 3–4 `plant_fibre`; ALOE → AIR, 1–2 `aloe_leaf`. No seed drops. `RIPE_OF` maps
  NIGHTSHADE_BUSH_BARE back, so `Regrowth` tracks it. The fern, the daisies and the thistle are not picked.
- **Breaking** (`BLOCK_RULES`; tool `shovel`, tier 0): a shovel lifts each of the eight whole (its block item; the
  Nightshade, ripe or picked, as `nightshade_bush`, with its berries and 1–2 sticks as the Honeyberry). By hand: fern
  0.2 s, 1 `plant_fibre` with p `FERN_FIBRE_P` (0.3); daisies and thistle 0.2 s, nothing; hemlock 0.4 s, 1 hemlock_root;
  nightshade 0.5 s, 2–4 berries and 1–2 sticks (picked: the sticks); flax 0.3 s, 3–4 plant_fibre; aloe 0.3 s, 1–2
  aloe_leaf. So breaking gives what a pick gives.
- **Hints.** The target hint of a pickable one is its display name and `R: pick` (`Hemlock · R: pick`): no rule adds a
  warning (`handGatherHint` and `harvestHint` are null for all eight).

### 81.4 Where they grow — generation 4 only (`worldgen.js`)

- **Greenery, by the per-column roll.** `FLORA_TABLE_GEN4` is `FLORA_TABLE` with `GREENERY_GEN4`'s rows after each
  biome's own: PLAINS MEADOW_DAISIES 0.04 and THISTLE 0.01, FOREST FERN 0.05, MOUNTAINS THISTLE 0.01. Every older row
  keeps its slice of the roll, so nothing that grows in generation 3 moves; the new rows take slices that were empty.
  `worldGen.FLORA_TABLE` is the table of the world's own generation.
- **Look-alikes in the food patches.** In `PATCH_TABLE_GEN4` the carrot row has `mixId: HEMLOCK` with `mixShares`
  `HEMLOCK_SHARES` [0, 0.25, 0.5, 0.5] and the honeyberry row `mixId: NIGHTSHADE_BUSH` with `NIGHTSHADE_SHARES`
  [0, 0, 0.25, 0.5]. The look-alike roll of §76.2 decides which plant a column holds; where it stands does not change,
  so a look-alike stands where generation 3 has the plant it imitates.
- **Four patch rows of their own**, `PLANT_PATCHES_GEN4`, after PATCH_TABLE's ten in `PATCH_TABLE_GEN4`. A row's salt
  is `PATCH_SALT +` its index, or `+` its own `salt` when it has one: the new rows have `PLANT_PATCH_SALT`
  (PATCH_TABLE.length + 1 = 11) + 0…3, clear of the old rows (0–9) and of the cave troops (10).

  | key | plant | cell | chance | radius | fill | |
  |---|---|---|---|---|---|---|
  | hemlock | HEMLOCK | 40 | PLAINS and FOREST: the carrot row's generation-4 chance (0.1395) | 1 | 0.35 | `edgeBelow` FOREST_EDGE_HUMIDITY |
  | nightshade | NIGHTSHADE_BUSH | 32 | FOREST: the honeyberry row's generation-4 chance (0.279) | 1 | 0.35 | |
  | flax | FLAX | 40 | PLAINS 0.2 (the onion row's generation-3 chance) | 1 | 0.65 | |
  | aloe | ALOE | 28 | DESERT 0.225 (half the prickly pear row's generation-3 chance) | 1 | 0.43 | |

- **Order in the surface pass**, for a column whose top is still its biome's surface with AIR above:
  1. a patch of one of PATCH_TABLE's ten rows that claims the column and fits places its plant (as in generation 3);
  2. else the roll runs over the rows generation 3 has, exactly as there;
  3. generation 4 only, and only when the surface is still the biome's own with AIR above: a patch of a new row that
     claims the column places its plant;
  4. else, when the roll fell in no slice of step 2, it runs on into the greenery rows.

  So a plant that is not food only ever takes a cell that everything older left empty, on ground that did not change.
  Against generation 3 of the same seed: a food plant stands where generation 3 has the same plant; a look-alike where
  it has the plant it imitates; every new plant on a cell that is AIR there or a patch plant; nothing else differs but
  what §79 already allows.
- **Measured** (worldgenLean.test.js; seed 4242, 1 089 chunks: 126 000 columns of plains, 50 000 of forest, 32 000 of
  desert): ferns on 4.9 % of forest columns; daisies on 4.1 % and thistles on 1.0 % of plains columns, thistles on 1.0 %
  of mountain columns. 27 Hemlock to 39 Wild Carrots (41 %; 47 % over three seeds). In the forest 47 Nightshade to 55
  Honeyberry bushes; elsewhere 12 to 61. Flax: 48 plants in patches of 3–6, one in 2 600 plains columns (the wild onion
  of generation 3: one in 800, in bigger patches). Aloe: 36 plants in patches of 2–4, one in 880 desert columns (the
  prickly pear: one in 220 in generation 3, one in 810 in generation 4).

### 81.5 Spreading (`spread.js`, §80.8)

Four more rows of `SPREAD_KINDS` (15 in all), after the mushrooms. None is a crop: `farming.PLANTABLE` is unchanged and
none of the eight can be planted.

| kind | blocks | born | soil | cap |
|---|---|---|---|---|
| hemlock | HEMLOCK | HEMLOCK | GRASS_BLOCK, DIRT | 6 |
| nightshade | NIGHTSHADE_BUSH, NIGHTSHADE_BUSH_BARE | NIGHTSHADE_BUSH_BARE | GRASS_BLOCK, DIRT | 4 |
| flax | FLAX | FLAX | GRASS_BLOCK, DIRT | 8 |
| aloe | ALOE | ALOE | SAND, RED_SAND | 4 |

They need open sky like every kind but the mushrooms, and take their turn among the kinds a plant from nothing can be.
The fern, the daisies and the thistle do not spread.

### 81.6 The guide and the totals

The Food and fire chapter gains two pages after "Food in bunches": **"Know your plants"** (most plants are not food; the
two pairs and their tells; a Hemlock Root or Nightshade Berries poison every time for `RATES.SICK_S` seconds and cannot
be roasted; Healwort cures; about half of what looks like a wild carrot is Hemlock; the hint names the plant; and, as a
warning, "Outdoors, never eat a wild plant unless a grown-up who knows plants says it is safe.") and **"Plants worth
knowing"** (flax for fibre and what fibre is for; the Aloe Leaf with its three numbers beside the Fibre Bandage's; both
spread; the greenery is simply part of the land). "Leave some to seed" lists the four new kinds with their maxima
(`SPREAD_WORDS`); the bandage table is "Bandages and the Aloe Leaf" (`PICKED_WORDS` "picked, not made" where there is no
recipe); the older-worlds line says only the newest worlds grow them. handbook.test.js pins every number.

Totals: BLOCK_COUNT 159; TILE_IDS 183; 261 items (34 tools, 51 materials, 54 foods, 3 heals, 5 wear, 114 blocks);
PICKER_ORDER 115; PLANT_IDS 25; POP_OFF_IDS 47; 43 plant models; 15 spreading kinds; recipes unchanged.

## 82. Sounds: materials, footsteps, voices, ambience — `src/soundBank.js` (PURE), `src/worldSounds.js` (PURE), `src/soundTest.js` (DOM), `src/audio.js`, `src/circuitSounds.js`, `tests/helpers/offlineAudio.js`

> **v0.16 amendment (a calmer bed):** the user found the running water and the campfire's hum abrasive. `ambStream` is
> now a soft wash (four bands swelling at 0.2–0.8 Hz, little above 2.5 kHz, 6 dB quieter; its 3.8 Hz bubbling pumped),
> `ambFire` a slow low glow (no 7 Hz flutter, 6 dB quieter), and `fireCrackle` four rounded pops (attack ≥ 2 ms, nothing
> brighter than 2.8 kHz, 5–8 dB softer) at `CAMPFIRE_CRACKLES_PER_S` 1.5 (it was 5). soundBank.test.js pins that no loop's
> level swings more than 0.07 between 2 and 12 Hz.

Amends §21 (audio.js), §22 (`Params.soundTest`), §23 (main's hook), §53 (the recipe format), §69 and §76 (the animals'
voices) and §71 (the zombie's voice: the constants are gone, its intent stands). Every sound is still synthesised: there
is no audio file. No block, item, save field or game rule is added.

**Nobody who built this could listen.** So each sound follows a known synthesis recipe, and the game's own audio code is
rendered without WebAudio and measured (below). The Sound Test screen is there for a person to judge by ear.

### 82.1 The recipe format (circuitSounds.js's header is the reference)

A recipe is still `{ dur, gain, layers, repeat? }`, one voice per layer. New, all optional (an old recipe plays as it did):

| On a layer | |
|---|---|
| `hold` | seconds at `gain` between the attack and the decay. A layer's length is attack + hold + decay. |
| `glide` | a pitch contour replacing `f1`: `[[part, Hz], …]`, the frequency reaching each Hz at that part (0..1, rising) of the layer, by exponential ramps. |
| `vibHz`, `vibDepth`, `vibShape?` | vibrato: the pitch swings ± `vibDepth` of itself (an LFO on the oscillators' `detune`, in cents). |
| `lfoShape?` | the amplitude wobble's wave: `'sine'` (default), `'tri'`, `'square'`, `'saw'` (`LFO_SHAPES`). `lfoDepth` may reach 2. |
| `partials` | `[[ratio, gain, fade?], …]`: more sines at ratio × the layer's frequency (following sweep, glide and vibrato); with `fade` < 1 one dies away over that part of the layer. |
| `formants` | `[[Hz or [from, to], q, gain], …]`: band-passes side by side, each with its gain, summed; after `hp` and `bp`, before `lp`. |
| `grains` | the layer struck several times inside its ONE voice: `{ count (n or [min, max]), over, jitter? (1), gainVar?, pitchVar? }` scattered at random, or a list `[[at, pitch, gain], …]` at fixed times. |
| `type: 'tri'` | a triangle oscillator (`LAYER_TYPES`). |

| On a recipe | |
|---|---|
| `variants` | `[recipe, …]` in place of `layers`: each play picks one at random, never the one played last. The parent's `gain` multiplies; its `vary`, `stretch` and `spare` hold for a variant without its own. |
| `vary` | each play is pitched by a random factor in [1 − vary, 1 + vary], oscillators and filters alike (at most 0.5). |
| `stretch` | each play's times are scaled by a random factor in [1 − stretch, 1 + stretch]; `dur` covers the longest. |
| `spare` | the recipe is not played at all unless `voices + its voices + spare ≤ MAX_VOICES`. |

Engine rules (audio.js):
- **The amplitude wobble is a gain stage of its own** in front of the envelope (base 1, the LFO adding ± lfoDepth/2), so
  it scales with the envelope and ends with it. (Before, the LFO was added to the envelope's own gain and did not decay:
  every wobbling one-shot ended with a click.) A loop keeps the LFO on its layer gain, which is the same thing there.
- **Grains**: at most `MAX_GRAINS` (16) strikes; two closer than `MIN_GRAIN_S` (0.004 s) are one; a strike is cut short
  where the next begins, its attack, hold and decay squeezed in proportion; each strike sets the oscillator's and the
  filters' frequencies × its pitch and runs their sweeps again; a random grain's gain is 1 − gainVar·random (at least
  0.05). The layer ends by delay + `over` (or the last `at`) + one strike's length.
- **The floor**: a strike's envelope starts from and decays to `min(DECAY_FLOOR 0.001, 0.01 × its peak)`, so a faint
  sound still dies away by 40 dB.
- **Loops** (`startLoop`): `vary`, `stretch`, `grains`, `hold`, `glide`, the vibrato and the fades of `partials` do
  nothing; the rate given to `set(volume, rate)` now moves the loop's filters with its oscillators and its noise.
  `startLoop` of a recipe of variants, or of an unknown name, returns a handle that does nothing.
- `playRecipe` and `startLoop` take the names of `SOUND_RECIPES` (circuitSounds) and of `SOUND_BANK`.
- Random choices use `Math.random`. Nothing throws into the game loop (§21).

### 82.2 The sound bank — `src/soundBank.js` (pure data, no imports)

`SOUND_BANK` (frozen; `BANK_NAMES`; `BANK_FAMILIES { materials, movement, voices, ambience }`), `materialSound(action,
group)` → `'breakStone'` (`MATERIAL_ACTIONS` break, dig, place, step × blocks.SOUND_GROUPS: 44 recipes),
`VOICE_RECIPES` (animals.js voice name → bank name), `BIRD_SONGS`, `AMBIENCE_LOOPS`, `voicesOf(recipe)` (the most voices
a play can take), `layerEnd(layer)`, `STEP_SPARE` 12, `AMBIENT_SPARE` 14. Each recipe's `dur` is worked out from its
layers. Every one-shot has `vary`; a recipe has at most four layers.

**Materials.** An impact is a short broadband crack, a few damped sine modes (`partials` fading at their own rates) and
a tail of debris (noise `grains`); soft ground is shaped noise with a small thud kept above 85 Hz.

| Group | Its character |
|---|---|
| stone | a bright crack, inharmonic modes from 1.15 kHz up (× 1.63, 2.41, 3.3) gone in 0.1 s, four to six bits of rubble |
| wood | a knock with modes at 230 Hz (× 1.78, 2.9, 3.9), quick decay; a break adds two to four splinter cracks |
| glass | modes at 2.15 kHz (× 1.57, 2.31, 2.93) ringing 0.3 s, six to nine shard tinkles at random pitches, a scatter of noise |
| dirt | a dull band of noise near 400 Hz and three to five crumbling grains, all under 1.5 kHz |
| grass | the dirt's thud, lighter, under three to five dry blades near 3.6 kHz |
| sand | a hiss sweeping 4.2 → 1.9 kHz that dies away over 0.26 s |
| gravel | seven to ten tiny clicks near 2.3 kHz scattered over 0.17 s, over a low crunch |
| snow | three or four crunching grains sweeping 1.5 → 0.8 kHz, a thin squeak near 2.6 kHz, a soft thud |
| leaves | five to seven rustling grains between 2 and 6 kHz, a twig snap |
| cloth | a soft puff near 400 Hz; a break tears a little (noise wobbling at 55 Hz) |
| water | a rising bloop and a wash when taken, a falling plop when poured; its step is the wade |

`playBreak(group, v)`, `playDig(group, v)` and `playPlace(group)` play `break…`, `dig…`, `place…` (an unknown group is
stone). A dig is a lighter, shorter break; a place is the material set down (lower, with a thud).

**Movement.** `step<Group>` (2–3 voices, `spare` STEP_SPARE), `jump`, `landThud`, `swim`, `swimUnder`, `splashIn`,
`splashOut`. `stepWater` is the wading step.

**Voices.** A voice is a sawtooth with a pitch glide and vibrato through formants, beside breath noise; roughness is a
fast amplitude wobble, a bleat or a gobble a slow deep one.

| Recipe (animals.js voice) | What it is |
|---|---|
| `pigOink`, `pigSqueal` | two grunts, three quick ones or one long snuffle: nasal (a formant near 1 kHz), roughened at 33 Hz; hit: a cry rising 620 → 1100 Hz and falling |
| `cowMoo` (moo) | 90–130 Hz, 1–1.4 s, opening from "mm" to "oo" (formants 270 → 430 and 750 → 980 Hz); three takes |
| `sheepBaa` (baa) | 250–370 Hz with a 8–11 Hz tremolo of depth 1.3 and vibrato in step; three takes (ewe, lamb, old ewe) |
| `horseNeigh` (neigh) | a whinny falling 1.5 kHz → 440 Hz with 12 Hz vibrato and tremolo; or a snort (noise fluttering at 27 Hz); or a low nicker |
| `wolfBark` (woof), `wolfWhine` (whine), `wolfHowl` | a bark falling 360 → 175 Hz, single or double; a rising whine; the howl: a triangle rising to about 500 Hz, held with a slight vibrato and falling, 2.1–2.8 s |
| `deerBark` (bleat) | a short hoarse bark 470 → 300 Hz, or a fawn's mew |
| `rabbitThump` (squeak) | two soft thumps of the hind foot, or one and a sniff |
| `pheasantCrow` (cackle) | two harsh notes 0.2 s apart, the second higher, then a short drum of wings |
| `turkeyGobble` (gobble) | a 13 Hz wobble on a pitch falling 690 → 380 Hz, or a few clucks |
| `bearGrunt`, `bearGrowl`, `bearRoar` (grunt, growl, roar) | 65–85 Hz, rough at 23 Hz; the growl 1.4 s; the roar higher (165 → 86 Hz), brighter and the loudest voice |
| `fishPlop` (plop), `wingFlush` (flush) | a falling plop and a ripple; noise beating 19 times a second and fading |
| `zombieGroan`, `zombieHurt`, `zombieDown` | a low (78–104 Hz), muffled (low-passed at 1.1–1.3 kHz), breathy "uhh" that comes in over 0.15–0.3 s, wobbles slowly and sags; an "mmm-uh"; a sigh. Hit: a short soft "oof". Down: a falling "ohh" and a puff |

`playOink`, `playSqueal`, `playGroan`, `playZombieHurt`, `playZombieDown` and `playCrackle` play `pigOink`, `pigSqueal`,
`zombieGroan`, `zombieHurt`, `zombieDown` and `fireCrackle`. The zombie stays "spooky, not frightening" (§71, §74): its
sounds are quieter than a wolf's bark and a bear's growl.

**Ambience.** (§84.6 adds a fourth loop, `ambRain`, and the one-shots `rainPatter` and `thunderRoll`.) Loops: `ambWind` (noise
in bands at 420 and 950 Hz and below 180 Hz, each swelling at its own slow rate),
`ambStream` (four bands, each wobbling at its own rate between 2 and 9 Hz), `ambFire` (a fluttering roar under 240 Hz,
a flicker, a thin hiss). One-shots: `streamBlip`, `fireCrackle` (four takes: snaps, a pop with a knock, a flurry of
ticks, a crack with a hiss), `birdTit`, `birdWarbler`, `birdFinch`, `birdBlackbird`, `birdSparrow`, `birdDove` (a sine
whose notes are grains at fixed times), `cricketChirp` (three or four pulses of 4.6 kHz, 30 a second).

**Levels** (the loudest 46 ms, A-weighted, at the output; a full-scale 1 kHz sine is 0 dB). Effects are where they
were: a break −24 (glass) to −32 dB (cloth); a dig and a place about 3 dB under their break; a step 9–11 dB under it;
voices −36 (the rabbit) to −24 dB (the bear's roar), most near −27; the zombie −30 to −33. Ambience is clearly below:
birds −40, crickets −44, bubbles −42, and the loops at full level −36 to −39. No rendered sound peaks above 0.5.

### 82.3 The world's sounds — `src/worldSounds.js` (pure; plays through the audio handed in)

- `ANIMAL_VOICES`: every key of animals.js `SOUNDS`, with the bank's recipe where `VOICE_RECIPES` has one (animals.js's
  own for `snare` and `tame`). main imports it as `ANIMAL_SOUNDS`, so every call it already made plays the new voice.
  `ambientCall(kind, voice, daylight, random?)`: the species' voice, but for a wolf when daylight < `HOWL_BELOW_DAYLIGHT`
  (0.3) a howl `HOWL_CHANCE` (0.65) of the time.
- **`MoveSounds(audio).update(dt, MoveSample)`**, once a frame while the world steps; `reset()`. The sample: x, y, z, vy,
  onGround, flying, sneaking, sprinting, inWater (swimming), wading, headInWater, ground (a sound group or null), riding.
  - Steps only on the ground while moving, by distance: one every `STRIDE_M` (2.15 m; sneaking `SNEAK_STRIDE_M` 1.0), so
    walking makes two a second and sprinting 2.6. Volume `STEP_VOLUME` walk 0.8, sprint 1, sneak 0.35. The sound is the
    ground's `step…` (unknown: stone); wading, `stepWater`. None below `STEP_MIN_SPEED` (0.5 m/s), none above
    `STEP_MAX_SPEED` (30 m/s: a teleport), none flying or riding. After `STILL_S` (0.25 s) of standing the next step
    comes after 0.4 of a stride.
  - A jump: leaving the ground with vy > `JUMP_MIN_VY` (4) plays `jump` at 0.7.
  - A landing (after `LAND_MIN_AIR_S` 0.12 s in the air, or at `LAND_MIN_SPEED` 4 m/s): the ground's step at
    0.45 + 0.55·h and, when h ≥ `LAND_THUD_FROM` (0.3), `landThud` at h, with h = (speed − 4) / 12 clamped to 0..1.
    A one-block drop (7.5 m/s) is a step only; a jump's landing (8.5) thumps softly.
  - Water: entering deep water after `SPLASH_GAP_S` (0.6 s) out of it plays `splashIn` at 0.3 + fall speed / 16;
    a stroke (`swim`, or `swimUnder` with the head under) every `SWIM_STROKE_M` (1.9 m) swum; `splashOut` once,
    `OUT_AFTER_S` (0.3 s) after leaving water swum in for `OUT_MIN_SWIM_S` (0.8 s).
  - The first update after a reset only looks.
- **`sampleSurroundings(world, x, y, z, eyeY)`** → `{ biome, openSky, underground, trees, grass, streamDist }`: the feet
  column's biome; open sky (no solid cell above the eye: leaves are cover); underground (no open sky and the land's
  surface ≥ 4 cells above the eye); trees (columns with leaves among the player's and two rings of six at 3 and 6 cells,
  up to 10 cells above the feet; `TREES_FULL` 4 = 1); grass (the part of the feet column and six at 2 cells whose ground
  is a `grass` block); `streamDist` (metres to the nearest column within `STREAM_RANGE` 9 cells that is a generated
  stream, `world.streamAt`, or holds flowing or falling water within 3 cells below and 1 above the feet; still water is
  silent). main calls it every 0.5 s.
- **`ambienceTargets(sample)`** → `{ wind, stream, fire, birds, crickets }`, 0..1 each (and `rain`, §84.6, which also
  silences the birds and the crickets):
  - wind: `WIND_BY_BIOME` (peaks 1, mountains 0.85, ocean, beach and snow 0.6, desert 0.55, plains 0.5, forest 0.22)
    + 0.01 a cell above 20 over the sea (at most 0.3), × (1 − 0.5·trees), × 1 under open sky, `WIND_UNDER_ROOF` 0.5
    under cover, `WIND_UNDERGROUND` 0.06 underground;
  - birds: by day (daylight 0.3 → 0.6), never underground: max(`BIRDS_BY_BIOME`, trees) (forest 1, plains 0.7, the
    rest 0.05–0.3), halved under a roof without trees;
  - crickets: by night (daylight 0.4 → 0.15), on grass (1.5 × grass, at most 1), not in snow, never underground;
  - stream: (1 − streamDist / 9)^1.5; fire: (1 − fireDist / `FIRE_RANGE` 10)^1.5;
  - head under water: wind, stream and fire × `UNDERWATER_AMBIENCE` 0.15; no birds, no crickets.
- **`Ambience(audio, { random? })`**: `update(dt, sample | null)`, `setEnabled(on)`, `stop()`, `voices()`, `level`.
  Each level follows its target with a time constant (`AMBIENCE_TAU`: wind 2 s, stream 0.8, fire 0.6, birds and
  crickets 3); with a null sample or switched off everything falls with `AMBIENCE_FADE_TAU` 0.25 s. The loops are set
  every update (`ambWind` at level × a gust drifting in 0.55..1, at a rate drifting in 0.85..1.3; `ambStream` and
  `ambFire` at their level) and switched off below `AMBIENCE_OFF` 0.004. One-shots: a bird sings one to three phrases
  (0.8–2.4 s between them) at level × its nearness (0.45..1), then another kind takes over after 2.5–8.5 s / level;
  two crickets chirp every 0.5–0.8 s at 0.9 and 0.55 of the level for 6–19 chirps, then rest 1.5–6.5 s; beside a
  stream about 3 × level bubbles a second. **Budget:** the audible loops plus the one-shots still sounding never
  exceed `AMBIENCE_MAX_VOICES` (5); a one-shot that would is not played.
- `loadAmbiencePref(storage)` / `saveAmbiencePref(storage, on)`: the Ambience switch under `AMBIENCE_PREF_KEY`
  `'caelancraft:v2:ambience'` (`'off'`, or absent for on); never throws.

### 82.4 The Sound Test — `src/soundTest.js` (DOM), `#sound-test`, the pause menu's Sound row

`createSoundTest(doc, audio, { ambienceOn?, onAmbience?, win?, random? })` → `{ open, close, isOpen, setAmbience,
handleKey, scene, dispose }`. `SOUND_SECTIONS` lists every sound under five headings — Digging and placing, Footsteps
and movement, Animals and zombies, Ambience, Other (the sounds that were not changed) — as rows of items `{ label,
method?, args?, recipe?, volume?, also?, times?, everyMs? }`; every bank recipe, every `play*` method and every circuit
recipe has a button. A walk is `WALK_STEPS` (4) steps `WALK_STEP_MS` apart. `AMBIENCE_SCENES` (Day, Night, By a stream,
By a campfire at night, On a mountain, Underground) each run the screen's own `Ambience` for a made-up sample, ticked
every `SCENE_TICK_MS` (50 ms), until Off, another scene or Close.

- The pause menu's `#pause-sound` row (after the physics Undo, before Creatures): `#btn-ambience` (`.hex-button`,
  "Ambience: On" / "Off", aria-pressed) and `#btn-sound-test`. The module shows the switch's state and reports clicks
  through `onAmbience`; main applies and stores it.
- `?ui=sounds` (`Params.soundTest`; `Params.ui` stays null) opens the screen as soon as the page has loaded, over the
  title screen; no world is needed.
- The screen is built on first opening: a dialog (z 32, over the title screen 55) with a text button per sound
  (`.snd-btn`; no icons, no `.mc-button`), a hint under each heading, a muted notice with "Turn sound on". Every click
  calls `audio.resume()`. Esc, Close or a click on the backdrop shut it, stop a running scene and cancel repeats still
  to come, and give the focus back; while it is open the title screen and the pause menu are `inert` and it takes
  keydowns in the capture phase.
- A press while `audio.running` is false (the first after `?ui=sounds`: a browser starts audio only on a gesture) plays
  `WAKE_MS` (150 ms) later, so the first sound asked for is heard. `Audio.running` (§21): the context exists and runs.

### 82.5 main.js

One section owns `moveSounds`, `ambience`, `soundTest` and three functions; the rest of main calls them from five
lines. `stepWorldSounds(dt, live)` (renderFrame, after `computeSky`): in a menu state (paused, dead, click-to-play,
loading, title), dead, or without a world, `ambience.update(dt, null)`; otherwise `moveSounds.update` when the world
stepped this frame, the surroundings every 0.5 s (with the nearest campfire within FIRE_RANGE), and
`ambience.update(dt, sample)` — so the ambience carries on under the picker, the console, the pack and the book.
`animalCall(a)` (stepAnimals' unprompted calls) plays `ambientCall` at 0.7 of the distance volume. `quietWorldSounds()`
on leaving a world and on dispose. The Ambience switch is read from and written to localStorage (not under `?nosave`).

### 82.6 The offline renderer and the tests

`tests/helpers/offlineAudio.js`: `OfflineContext`, a pure-JS stand-in for the part of WebAudio audio.js uses, which
renders — oscillators (sawtooth and square band-limited), looping buffer sources, biquads by the specification's formulas
(Q in dB for lowpass and highpass), gains, automation (set, linear, exponential, setTarget), nodes connected to
parameters, `detune`, 128-frame quanta, `onended`. `createAudio({ AudioContextClass: OfflineContext })` therefore runs
the game's own graph. `measure(samples)` → peak, rms, dc, `loud` (the loudest 46 ms, A-weighted), `level`, centroid,
lowShare, duration (within 40 dB of the peak), head, tail, silentAfter; `tremoloOf`, `pitchOf`, `burstsOf`, `bandShare`,
`strongestHz`, `renderSound(play, { createAudio, seconds, seed })` (Math.random seeded for the rendering).

What the tests hold every bank sound to (soundBank.test.js, three seeds each): audible; peak ≤ 0.5; over by `dur` with
every voice ended; the last 2 ms under 5 % of the peak (no click); no DC offset; less than 80 % of its energy below
150 Hz; two plays never identical and within 6 dB of each other. And each family to its character: glass brighter than
stone brighter than wood, stone well above dirt, leaves between 2 and 6 kHz, gravel in four or more clicks; a step at
least 8 dB under its break; a cow at 85–135 Hz for a second or more and lower than a sheep; a bleat's tremolo at
7.5–12.5 Hz; a howl over 1.8 s, rising and falling, five times a bark's length; a growl at 60–95 Hz and rough; a groan
at 75–110 Hz, muffled, slow to come in; birds in separate notes between 2 and 6 kHz; a cricket's three or four pulses.
soundEngine.test.js checks each new field on the graph and by ear's proxy; worldSounds.test.js the steps, the targets,
the engine's smoothness and its budget; soundTest.test.js the catalogue and the screen; offlineAudio.test.js the
renderer against signals whose numbers are known.

## 83. The laws of water; pools that run out — `src/fluids.js` (PURE), `src/waterBodies.js` (PURE), `src/blocks.js`, `src/blockphysics.js`, `src/survivalControl.js`, `src/circuitParts.js`, `src/main.js`, `src/diagnostics.js`, `src/handbook.js`

> **Amendment (by the lead, on merging §83 with §84):** (1) the cycle's `env` is the real weather: `rain(q, r)` is
> `weather.rainAt(now, biome of the column)` and `dryness()` is `seasonOf(day + time).dryness`, both only while the
> real weather is on (Survival); otherwise rain 0 and dryness 1. (2) **A stream never dries at its head.** When a
> stream that is all shallow dries, its `STREAM_HEAD_CELLS` (3) highest cells stay shallow (ties: smaller q, then r)
> and only the rest becomes AIR (`waterBodies.streamDryWrites`); a stream that is only its head loses nothing more.
> The dry bed below it fills again in the rain as any dry bed does. This is the user's choice ("only the spring at a
> stream's head keeps a little water all year") and what keeps a dry season survivable before wells and barrels.

> **Amendment (§89, the aquifer):** Law 3 has ONE exception besides the rain: the AQUIFER, a block of wet rock under
> every stream head, every natural spring and one fresh pond in three (generation 6). Through the water cycle
> (`waterBodies.feedStep`, run in `waterSecond`), an aquifer feeds the fresh water standing on it — up to full in the
> rains and low in the dry season, at `AQUIFER_FLOW` cell-levels a game hour — and fills a dry basin dug over it; the
> sun dries a fed pool no lower than that target and drinking stops at shallow. The fluid rule itself is unchanged: to
> it an aquifer is a solid block, and it still never makes water. In a world with aquifers the stream head kept in a
> drought is the cell over the aquifer (`streamDryWrites`), not the three highest cells. See §89.

Amends §5 (blocks), §33 (the scheduler: one more context write, the fall ring, saving, undo), §35 (the water rule),
§44 (the water hint) and §76.3 (tainted water, streams). World generation is untouched: every generation is byte for
byte what it was, and its water is at rest under these laws.

Water was endless: a source never changed, a source set in the air hung there with a waterfall under it, a pond whose
bank was dug away ran flowing water for ever, and three sources beside a flowing cell made a fourth. Now standing water
obeys three laws, has three depths, and is used up.

### 83.1 Three depths: blocks 159–162 (`blocks.js`)

`WATER_LOW` 159 "Low Water", `WATER_SHALLOW` 160 "Shallow Water", `TAINTED_WATER_LOW` 161 "Low Tainted Water",
`TAINTED_WATER_SHALLOW` 162 "Shallow Tainted Water"; `BLOCK_COUNT` 163. They are SOURCES with the flags and the tiles of
their full block (WATER 7, TAINTED_WATER 120): not solid, not opaque, liquid, unbreakable, LAYER_TRANSLUCENT, sound
water; **not placeable**, no picker entry, no item, no dig rule. Only how much is in the cell differs:

| depth | fresh / tainted | `waterSurfaceHeight` (no water above) | `waterLevel` = E in the water rule |
|---|---|---|---|
| 3 full | WATER / TAINTED_WATER | `WATER_SURFACE_HEIGHT` 0.875 | 7 |
| 2 low | WATER_LOW / TAINTED_WATER_LOW | `WATER_LOW_SURFACE` 0.55 | `WATER_LOW_LEVEL` 5 |
| 1 shallow | WATER_SHALLOW / TAINTED_WATER_SHALLOW | `WATER_SHALLOW_SURFACE` 0.22 | `WATER_SHALLOW_LEVEL` 3 |
| 0 dry | AIR | | |

```js
export function isWater(id)            // the six sources, WATER_FLOW_1..6, WATER_FALL
export function isWaterSource(id)      // the six sources
export function isTaintedWater(id)     // the three tainted sources
export function waterDepth(id)         // 3 | 2 | 1; 0 for anything that is not a source (flowing water too)
export function waterAtDepth(quality, depth) // 'tainted' | true → the tainted family, else fresh; depth ≥ 3 full, 2 low, 1 shallow, < 1 AIR
export const WATER_DEPTH_FULL = 3, WATER_DEPTH_LOW = 2, WATER_DEPTH_SHALLOW = 1, WATER_DEPTH_WORDS = ['dry', 'shallow', 'low', 'full']
```
`isFallThrough` is AIR, CAMPFIRE or any water. Under water every depth's surface is 1 (§35.4). What flows out of a
source starts at E − 1: FLOW_6 from full water, FLOW_4 from low, FLOW_2 from shallow; falling water carries the E of
the source it pours from (`fallLevel`). Everything that reads the helpers follows by itself (physics, pigs, zombies,
the watcher, fish, light, raycast, explosions' blast-proof test, the falling blocks); taught by hand: `WATER_RULE_IDS`
and the reseeders' id lists (four more ids), the mesher's comment (a low or shallow source is not `FULL_WATER`: like a
flowing level it keeps its lowered surface under any block), circuitParts' earth names (standing water of any depth
conducts). Commands resolve the four names; `water` and `tainted_water` are still exact names.
**Wading:** shallow water (0.22 ≤ `WADE_DEPTH` 0.4) is waded — walked through at `WADE_SPEED_FACTOR`; low water (0.55)
is deep enough to swim by the standing rule of §35.4, like a flowing level of its height; a shallow surface over more
water is deep water.

### 83.2 Bodies, the sea, running water (`fluids.js`)

```js
export const BODY_MAX_CELLS = 128, SPILL_STEP_S = 4, SPILL_TICKS = 80, MAX_SPILLS_PER_TICK = 4
export function isOpenToWater(id)   // AIR, CAMPFIRE, WATER_FLOW_1..6, WATER_FALL: water can move into it
export function makeSpringLookup(getWorldGen) → springLevelAt(q, r)   // worldGen.streamLevelAt, remembered a chunk at a time; −1 without streams; .clear()
export function waterBodyAt(peek, q, y, r, springAt = null) → WaterBody | null
export function waterSourceOf(getBlock, q, y, r, first = false) → { q, y, r, id, tainted } | null
export function naturalSeaAt(world, q, y, r, springAt = null) → { id, sea, truncated, unloaded } | null
export function editIsNaturalSea(world, chunkKey, localIndex, springAt = null) → boolean
```
- **A body is one level of a pool**: the sources of one quality (fresh or tainted) joined side by side at one height.
  `WaterBody = { cells (q, y, r triples, the asked cell first), count, quality, tainted, depth (its deepest cell),
  minDepth, levels (cells at each depth 0..3), units (the sum of the depths), sea, stream, contained, covered, cover ([q, y, r] of a source standing over
  one of its cells | null), truncated, unloaded }`. The search stops at `BODY_MAX_CELLS` cells.
  *Why one level and not everything that touches: a breach lets out the water above it, not the water below it; a
  source set on a pond must not drain the pond; and the three depths belong to a surface — a cell under water is full.*
- **Contained**: every side neighbour of every cell is solid or a source (of any quality). A plant, a torch, a
  campfire or flowing water beside a cell does not contain it.
- **The sea**: a body of more than `BODY_MAX_CELLS` cells, and a body under one (`cover`, followed upward). It is fed:
  it never falls, never spills dry, never changes depth, is never used up, and is SALT whatever the biome.
- **Running water**: a fresh source in the cell a stream was generated in (`springLevelAt(q, r) === y`). Its body is
  the stream: such cells joined from column to column along it, whatever the step between them. It is fed by its
  spring: it neither falls nor spills, does not level, is not used up; only the cycle (§83.6) changes its depth. To a
  standing body beside it, it is a wall of water. A tainted source in such a cell is not running water.
- `truncated`: the body touches an unloaded chunk and is not known to be the sea. Nothing is decided about it until
  that chunk loads (the update parks; a spill looks again a step later; the cycle and a gulp leave it alone).
- `waterSourceOf` is §76.3's upstream trace returning the FIRST source reached (what a gulp of flowing water is taken
  from), `tainted` when any source reached is; `waterQualityAt` is built on it and answers as before.
- `naturalSeaAt`: the cell was generated as a source whose generated body (`waterBodyAt` over `world.originAt`) is the sea.

### 83.3 The three laws (the water rule on a source, `fluids.js` `_updateSource`)

**Law 1: water with nothing under it falls.** A source whose cell below is open (`isOpenToWater`) and that is not fed
moves down: `ctx.write(AIR)` in its cell, then `ctx.writeForced(the source)` below — taken away first and put down past
the edit cap, so a fall never makes two of it and never loses it ('capped' on the first write: it stays whole where it
is). One cell per `fall` tick (a source that came down this tick waits for the next), a campfire below is put out, a
landing on a floor splashes. At y 0 it rests. It rests on a solid block, on a source, and on any block water cannot
enter (a plant, a wire: as they hold sand). A fed source over an open cell pours as before (FALL below it).
**Standing on water of its own kind that is not full**, the body under it fills from the body it is part of (joined
vessels): with `room = 3 × count − units` of the lower body, `min(units, room)` levels of the upper body come down —
the upper body is spread anew over what it keeps (a cell left with nothing becomes AIR), then the lower one over what
it has gained, both as levelling spreads water (below): not a level is lost. Under the sea the lower body simply
fills. Other kinds do not mix: tainted water rests on fresh water.

**Law 2: a pool holds only inside a basin.** A source that is not contained is given an appointment
`SPILL_STEP_S` (4 s, `SPILL_TICKS` 80) later. Then, if it is still a source and still open, and its body is neither
the sea nor running water: **the whole body drops one level of depth** (a shallow cell becomes AIR) — or, while water
stands over it (`cover`), the body over it does: a pool drains from the top down to the breach, and what lies below the
breach stays. One drop per body every `SPILL_STEP_S` however many of its cells stand open (the cells of a body that
dropped are stamped; an appointment that comes up sooner is moved to a full step after the stamp); at most
`MAX_SPILLS_PER_TICK` bodies are searched in a tick. So a breached pond is dry in 12 s and a source poured on open
ground is gone in 12 s, its flow shrinking with it; a canal holds while its banks do; a breach closed in time stops
the spill where it stands. Flowing water is what leaving water looks like: it never becomes a source.
**Levelling:** a source with a source of its own kind and another depth beside it looks at its body. While no two
cells of the body differ by more than one depth it is level enough. Else its water is spread evenly
(`Fluids._distribute`): every cell takes `floor(units / count)` and the `units mod count` levels left over go one each
to the cells that stood deepest (ties: the lower q, then the lower r); the cells that come down are written first.
Exactly the water that was there: 3 + 1 → 2 + 2; 3, 3, 3, 1 → 3, 3, 2, 2. (The sea: its shallower cells are filled
up.) *Depth is one of three steps, so a pool is level to within one of them; with the mean rounded down for every
cell a full source put into a low pond of seven was rounded away each time, and the pond could never be filled by
hand.*
**A body at two depths comes out even:** wherever a body loses a level (a spill step, a dry spell, a gulp) it loses it
from its DEEPEST cells, and where it gains one (rain) it gains it in its SHALLOWEST — every cell of a level body, and
of a body at two depths only the cells that make it even again. `WaterBody.levels[d]` counts its cells at depth d.

**Law 3: water never comes from nothing.** The two rules that made water are the sea's alone: a FLOW / FALL cell
generated as sea (`naturalSeaAt`) becomes that source again, and one with `WATER_SOURCE_NEIGHBOURS` side neighbours
that are sources of the sea, over a floor, becomes a source (tainted when one of them is). A cell generated as a pond's
or a stream's water does not fill again by itself, and sources beside a flowing cell of a pool make no source. Fresh
water appears only through the cycle (§83.6) and through edits.

Measured by the invariants of `tests/unit/waterLaws.test.js` (344 random scenes on the real rule, with running water
and beside a sea): at rest no source that is not fed has an open cell under it, no body that is not fed stands open,
every such body is level to within one depth and full under water of its kind; and at no write did the count of
sources or the sum of their depths stand above what the edits made.

### 83.4 The scheduler's part (`blockphysics.js`, amends §33, §35.3)

- `RuleContext.writeForced(q, y, r, id)`: `write` that the edit cap never refuses (the second half of a move).
- `tick()` calls `fluids.tick(ctx)` first, while the water switch is on: the appointments of law 2. `fluids.pendingSpills`
  counts them; `fluids.stats` is `{ updates, writes, moved, spilled, levelled }`. Switching water off drops them.
- A source over an open cell is queued on the `fall` ring (`_scheduleWaterCell`, `Fluids._wake`), else on `water`.
- An open cell (AIR, CAMPFIRE) under a SOURCE does not turn into falling water by itself: it wakes the source, which
  falls into it or — fed — pours into it. (On a reload nothing else wakes a generated source over a dug hole.)
- A rule update on a cell that holds no source voids an appointment made for that cell.
- The 'water' reseeder wakes edited sources themselves too (one saved in mid-fall, or standing open).
- **Saving (§33.9):** a FLOW / FALL edit whose origin is AIR, or a source of the SEA (`editIsNaturalSea`; also when
  that cannot be told), is dropped; any other is saved as AIR — flowing water standing in a dry pond's bed must not
  reload as the pond. `SaveOverlay(world, { keepFlow, springLevelAt })`.
- **Undo (§33.8.4, §38.3):** while the last event can still be undone, every write of the laws to standing water is
  recorded with it (`Fluids._put`), so `undo` puts back a pool the blast breached, also while it is still running out.
- `drain` says `the water around it flows back in` only when it removed generated SEA.

### 83.5 Using water uses it up (`waterBodies.js`, `survivalControl.js`)

```js
export const CELL_GULPS = 6, POT_GULPS = 4
export function waterAt(w, q, y, r) → WaterInfo | null      // { quality, depth, sea, stream, flowing, source, body }
export function drawWater(w, q, y, r, gulps, random) → { info, body, dropped, writes } | null
export function topBody(w, body) → WaterBody | null           // the body water is taken from first: up through `cover`
export function depthWrites(w, body, by) → number[]           // (q, y, r, id) quadruples: every cell `by` levels deeper or lower
export function applyWaterWrites(world, writes) → number      // lazy setBlock of each cell that is still water or AIR
```
`w` is `{ peek, springLevelAt?, originAt?, saltyAt? }`. **What water is:** tainted when any source that feeds it is;
else SALT when its body is the sea, or when it was generated as water in a salt biome (`saltyAt` of the source's
column and `originAt` a source: a lagoon on a beach) and is not running water; else fresh. Rain caught on a beach is
fresh. Flowing and falling water is the body of the first source that feeds it; with none it is fresh, depth 0.
**A gulp** takes 1, **filling a pot** `POT_GULPS`. No count is kept: a body of N cells drops one level with
probability `min(1, gulps / (N × CELL_GULPS))`, one `random()` — on average N × 6 gulps a level: 42 a level and 126
in all for a 7-cell pond, 18 for one cell. (N is the cells that drop: the deeper ones of a body at two depths.) The
sea and running water are never used up (no roll); water under water is taken from the top of its pool; a truncated
body waits.
**Hint (§44):** `waterHint(quality, potSelected, depth = 0)` → `Fresh water · full · R: drink`, `Tainted water · low ·
R: drink (risky)`, `Fresh water · shallow · R: fill the pot`; sea water and an unknown depth name none (`Sea water
(salty) · R: drink`). `InteractContext.waterDepth(q, y, r)` gives the depth to `interactKind`.

### 83.6 The cycle: sun and rain (`waterBodies.js`)

```js
export const CYCLE_SAMPLES = 48, CYCLE_RANGE = 48, CYCLE_COLUMNS = 7057, DRY_MEAN_S = 4320, STREAM_DRY_MEAN_S = 2880,
  ROOF_DRY_FACTOR = 10, FILL_MEAN_S = 360, WATER_STEP_MAX_S = 14400
export function columnWater(w, q, r, beds = false) → { kind: 'water' | 'spring' | 'bed' | 'basin', y, sky } | null
export function dryBedAt(w, q, y, r, spring) → { cells, count, tainted } | null
export function clayBasinAt(w, q, y, r) → { cells, count, tainted } | null
export function cycleStep(dt, random, w, env) → CycleEvent | null   // { kind: 'dry' | 'fill' | 'bed' | 'basin', q, y, r, count, stream, quality, writes }
export class WaterCycle { dried; filled; beds; basins; drawn; last; events; step(dt, random, w, env); used(); clear() }
```
`env = { rain(q, r) → 0..1, dryness() → number }`, injected. `w` adds `isLoadedCell`, the player's `q`, `r`, and
optionally `top` and `column(q, r, out)` (a column's cells straight from its chunk). One step, **at most one event**:
`CYCLE_SAMPLES` times one `random()` picks a column within `CYCLE_RANGE` of the player (`spread.discCells` order). A
loaded column holds (`columnWater`): the stream's own cell where a stream runs — its water, or, in rain and under the
open sky, its dry bed; else its highest source; else, in rain and under the open sky, an open cell lying on a block —
a `bed` when it was generated as a source over a solid block, a `basin` when it is AIR on CLAY. Then one more
`random()` is the roll: an event with a mean of M seconds for a thing of N cells takes a roll below
`dt × CYCLE_COLUMNS / (CYCLE_SAMPLES × M × N)` — the thing is found through each of its N columns, so the mean is per
BODY, whatever its size. (For a body of water N is the cells that would change — its deepest when it dries, its
shallowest when it fills: all of a level body — and it is found through those cells only.)
- **Drying** (`rain(q, r)` is 0): a body loses a level every `DRY_MEAN_S / dryness` (three game days at dryness 1) —
  `× ROOF_DRY_FACTOR` when no cell of it has the open sky (`farming.hasSky`: leaves and glass let it through);
  running water every `STREAM_DRY_MEAN_S / dryness`. Dryness 0: nothing dries.
- **Filling** (rain > 0): a body that is not full and has a cell under the open sky gains a level every
  `FILL_MEAN_S / rain`, up to full. Running water too.
- **Dry beds fill again** (rain): `dryBedAt` — the connected open cells generated as one body's water (a pool's: at
  one height, of the generated quality, each on a solid block or on FULL water; a stream's: along the stream) become
  shallow water of the generated quality, every `FILL_MEAN_S / rain`. Never a cell that was not generated as water:
  that is a natural pool's local maximum. A bed whose generated body is the sea is none.
- **Clay holds rain** (rain): `clayBasinAt` — the connected AIR cells at one height that lie on CLAY, when every
  other side neighbour of every one is solid or a source (at most `BODY_MAX_CELLS` cells; an open side, a cell off
  the clay or a plant in the wall: no basin) become WATER_SHALLOW, as often; a cell of it that was generated as
  tainted water comes back tainted. From then on it is a body like any other.
The sea never changes; a body under water (`covered`) neither dries nor fills; a truncated body waits.
A body is searched (`waterBodyAt`) only when the roll could win: not above the chance of a one-cell body; not, in
rain, for a full cell (nothing to gain); and not above a nineteenth of that chance for a cell with standing water of
its kind and depth all round it two cells out (19 such cells at least). The outcome is the same as searching first;
the sea, which most samples on a coast find, costs almost nothing.

### 83.7 Main, the debug handle, the guide

Main: `waterCycle = new WaterCycle()`, and **`const waterEnv = { rain: (_q, _r) => 0, dryness: () => 1 };`** — a
stand-in until the weather is wired in (it never rains: pools only dry and are used up); the real weather replaces
that one object. `waterSecond(dt, random, env = waterEnv)` runs one step round the player and writes the event with
`applyWaterWrites`; it is called once a second in Survival, after the farm work. `useWater(q, y, r, gulps)` after a
drink (1; the head's cell when drinking under water) and after filling a pot (`POT_GULPS`). `waterQualityOf` and
`waterDepthOf` read `waterAt` (remembered until `world.editVersion` changes). Debug handle
(`window.__caelancraft`): `waterCycle`, `waterBodyAt(q, y, r)` → `{ cells, depth, quality, sea, stream, contained,
covered, list }` or null, `waterStep(seconds, env?)` → `{ seconds, dried, filled, beds, basins }` (1 s steps, at most
`WATER_STEP_MAX_S`, ten game days a call; `env` such as `{ rain: 1, dryness: 1 }`, numbers or functions).
Guide: the Water chapter's first page (the sea is any water whose surface is more than 128 cells; the hint names the
depth) and two new pages after "Water that stands": "Water runs out" and "Holding water"; every number from the
constants above (handbook.test.js).

Measured: a cycle second on a real generation-4 world 0.05–0.15 ms (by a stream, on a coast; dry and in rain); the spill step of a 7-cell
pond 0.1–0.3 ms, of the largest pool there can be (128 cells) about 1 ms.

## 84. Seasons and rain — `src/weather.js` (PURE), `src/rainRenderer.js` (three), `src/farming.js`, `src/campfires.js`, `src/climate.js`, `src/survival.js`, `src/soundBank.js`, `src/worldSounds.js`, `src/soundTest.js`, `src/hud.js`, `src/renderer.js`, `src/main.js`, `src/diagnostics.js`, `src/handbook.js`, `src/handbookUI.js`

> **Amendment (a fair start, by the lead):** no shower falls in the first `FAIR_START_DAYS` (2) game days of a world
> and the night that follows them (`FAIR_START_SLOTS` 14: slots 0–13 never fall, to 08:00 on the third morning), so the
> first two nights are dry: the first fire needs no roof and nobody
> starts wet and cold. The calendar is not moved (day 1 is the first day of the rains) and later years are not spared.
> The rain loop is 2 dB lower and rolled off above 4.4 kHz, and the patter's ticks start softly (§82's calmer bed).

Amends §13 (the sky), §19 and §48 (the HUD), §23 and §49 (main), §32 (campfires), §45 (the body: wet), §73 (the guide),
§80.6–§80.7 (farming: watered) and §82 (the ambience). A calendar with a wet and a dry season, rain in showers, how it
looks and sounds, and what it does: it waters crops, puts out unsheltered fires, and makes the player wet and cold.

**No block, tile, item or save field is added.** The weather is a function of the world's seed and the world's clock;
the clock is the day counter and the time of day, which every save already holds (`SaveData.day`, from 1, and
`SaveData.time`), so the season survives a reload. The water blocks, the fluid rule and drinking are not touched: this
section hands the water system an `env` (84.2) and wires nothing into it.

**The real weather is part of Survival** (`survival.inSurvival`): in Creative the sky stays clear, nothing is drawn or
heard and the HUD shows no calendar (§42: Creative keeps working as before). Weather forced through the debug handle
(84.8) shows in either mode. The effects of 84.7 run only while Survival is active, like every other survival step.
The rule holds in every Survival world, whatever its generation.

**Nobody who built this could see or hear it.** The look of rain and its sound are untested by eye and ear
(docs/KNOWN-ISSUES.md); what is tested is everything that can be measured.

### 84.1 The clock and the calendar (`weather.js`)

- `worldSeconds(day, time)` = `(day − 1 + time) × DAY_LENGTH_SECONDS`: 0 at midnight before day 1. main's `weatherNow()`.
- `YEAR_DAYS` **28**. **The rains** are the first `RAINS_DAYS` **10** days of the year, **the dry season** the other
  `DRY_DAYS` 18. A new world (day 1) starts on the first day of the rains. `yearDay(day)` = `(day − 1) mod 28`, in
  days since the rains began; `day` may carry the time of day as its fraction everywhere.
- `seasonOf(day)` → `{ key: 'rains' | 'dry', name: 'The rains' | 'The dry season' (SEASON_NAMES), dayOfSeason (from 1),
  days (10 or 18), daysLeft (days − dayOfSeason: 0 on the season's last day), dryness, year (from 1), dayOfYear }`.
- `drynessAt(yearDay)`: `DRYNESS_RAINS` **0.3** in the rains, `DRYNESS_DRY` **1** in the dry season, moving by a
  smoothstep over the `SEASON_TURN_DAYS` **2** days around each turn, one before it and one after: it is 0.65 at the
  midnight that starts day 11 and at the one that starts day 1 (and 29, 57, …). It is smooth only when the day carries
  its fraction; with a whole day it steps at midnight (1 → 0.65 → 0.3).

### 84.2 Rain (`weather.js`)

`createWeather(seed)` → `{ seed, rainAt(worldSeconds, biome) → 0..1, rainedWithin(worldSeconds, biome, seconds) →
boolean, nextChange(worldSeconds, biome) → { at, rain } | null, showers(from, to, biome) → Shower[], force(mode),
forced }`. Every answer depends only on the seed and the arguments (and on `force`): no clock, no `Math.random`.

**The share of the time it rains** (`RAIN_SHARE[biome][season]`, `rainShare(biome, season)`; an unknown biome is PLAINS):

| biome | in the rains | in the dry season |
|---|---|---|
| FOREST | 45 % | 5 % |
| MOUNTAINS | 40 % | 5 % |
| PLAINS, BEACH, OCEAN | 35 % | 3 % |
| SNOWY, SNOWY_PEAKS (`fallsAsSnow`: the look only, none of 84.7) | 30 % | 5 % |
| DESERT | 8 % | 0 % |

The share changes at the midnight between day 10 and day 11 (and at the year's end); only the dryness blends.

**Showers.** Time is cut into slots of `SHOWER_SLOT_S` **240** s (four game hours; `SLOTS_PER_DAY` 6), aligned to
midnight. Every slot has one possible shower, the same for every biome, from seeded hashes of the slot's number:

- its length: `SHOWER_MIN_S` 60 + (`SHOWER_MAX_S` 240 − 60) · v^skew for a v in 0..1, `SHOWER_SKEW` 1 in the rains
  (evenly one to four game hours; mean `SHOWER_MEAN_S.rains` 150 s) and 0.25 in the dry season (mostly long; mean 204 s);
- its start: anywhere that keeps it inside its slot, so no shower crosses a slot's edge, a midnight or a turn of the
  season;
- its `peak`: `SHOWER_PEAK_MIN` 0.35 to 1;
- its **rank**, 0..1. The shower falls on a biome when its rank is below `showerChance(biome, season)` = share ×
  SHOWER_SLOT_S / SHOWER_MEAN_S[season] (at most 1). So the share of the time it rains is the table's, exactly in the
  mean; a shower that reaches the desert reaches every land; and the forest, whose chance is the highest in both
  seasons, has every shower there is.

**The ranks are dealt, not rolled.** A deal is a seeded shuffle of 0..n − 1 over n slots; a slot's rank is (its card +
a seeded jitter in 0..1) / n. Every `RAINS_DEAL_DAYS` **2** days of the rains are one deal (12 slots; five deals a
season) and the whole dry season is one deal (108 slots). So a deal holds ⌊chance × n⌋ or ⌈chance × n⌉ showers, never
fewer and never more:

- in the rains, wherever the chance is 5 in 12 or more (every land but the desert), each two days hold five showers at
  least, so the rains never go `RAINS_MAX_DRY_DAYS` **3** days without rain (measured: never two on the plains, in the
  forest or on the mountains; 1.6 days at the worst in snowy land);
- in the dry season the plains get exactly three or four showers, long ones, and a stretch of six days or more without
  rain in most dry seasons (measured: 85 % of them). The desert gets none.

**Strength.** While a shower falls on the biome, `rainAt` = peak × smoothstep(min(t − start, end − t) /
`SHOWER_RAMP_S` **20**) × (`SHOWER_SWELL_MIN` 0.8 + 0.2 × a smooth seeded wave over `SHOWER_SWELL_S` 37 s): it is 0 at
both ends, comes on and dies away over 20 s each, and never moves by more than 0.08 in a second. Else 0. It rains
exactly while `rainAt` > 0.

- `rainedWithin(t, biome, seconds)`: some shower on the biome overlaps (t − seconds, t).
- `nextChange(t, biome)`: `{ at: its start, rain: true }` for the next shower when it is dry, `{ at: its end, rain:
  false }` while it rains; null when nothing changes within `NEXT_CHANGE_HORIZON_S` (two years).
- `showers(from, to, biome)`: every shower `{ start, end, peak }` overlapping [from, to), in order.
- `force('rain' | 'dry' | null)` (debug, not saved): `'rain'` makes `rainAt` 1 for every biome and moment,
  `rainedWithin` true, `nextChange` null and `showers` empty; `'dry'` makes them 0, false, null, empty; null (or
  anything else) gives the real weather back. `forced` says which.

**The water system's env.** `weatherEnv(weather, getNow, getDay, biomeAt)` → `{ rain: (q, r) =>
weather.rainAt(getNow(), biomeAt(q, r)), dryness: () => seasonOf(getDay()).dryness }`. `rain` is what falls on the
column, snow included; `fallsAsSnow(biome)` tells them apart. main builds one for the live world on request
(`weatherEnvNow()` = `weatherEnv(theWeather(), weatherNow, () => day + time, (q, r) => world.getBiome(q, r))`) and uses
it for nothing: it is for the water system's owner. It is the plain weather whatever the mode.

### 84.3 What the rain reaches (`weather.js`)

One rule for the drops and for every effect, so what is seen is what happens:

- `rainExposure(getBlock, q, y, r, top?)`: how much of the rain reaches cell (q, y, r) from above. Looking up its
  column from y + 1: any solid block that is not leaves, or any liquid, makes it **0** (a roof: planks, stone, **glass
  too**; a cave; water overhead); else leaves anywhere above make it `LEAF_COVER` **0.35**; else **1**. What is not
  solid (plants, a torch, a fire) is no cover. *(Not farming's `hasSky`, which asks about light: glass lets light
  through and stops rain.)*
- `rainColumn(getBlock, q, r, top?)` → `{ floor, canopy }`, looking down the column: `floor` is the top of the highest
  solid block that is not leaves (y + 1), or the water's surface (y + 1 − `WATER_SURFACE_DROP` 0.1), or 0; `canopy` is
  the top of the highest leaves above it, or −1.
- `rainReaching(weather, now, world, q, y, r)` = `rainAt` at the column's biome × `rainExposure`, and 0 where it falls
  as snow. `rainedOnCell(weather, now, world, q, y, r, seconds)`: it rained (not snowed) on the column within
  `seconds`, and the cell's exposure is above 0 as the roofs stand now. `world` is `{ getBlock, getBiome }`.

### 84.4 The HUD line and the log

- `calendarLine(day)` → `Day 12 · The dry season, day 2 of 18`. `weatherWord(intensity, biome)` → `'Rain'`, `'Snow'`
  where it falls as snow, `''` when nothing falls. `hudLine(day, word)` → the calendar line, plus ` · Rain`.
- `hud.setCalendar(text | null)`: `#calendar-line` (`.calendar-line`; made in `#hud` when the page has none), words
  only, top centre of the screen (top 6 px), shown only while the survival HUD is (`setSurvivalVisible`); the DOM is
  touched only when the text changes. main shows `hudLine(day, word)`, the word from `RAIN_WORD_MIN` 0.03 up.
- `SEASON_LINES`: `rains` "The rains have come.", `dry` "The dry season has begun.", `ending` "The rains are ending.
  Water will be scarce." `seasonNews(prevDay, day)` → the lines of a day that moved forward: the new season's line when
  the season turned (days 11, 29, 39, 57, …), and `ending` on the last day of the rains (days 10, 38, …: one day
  before the dry season). Nothing for a null `prevDay` (a load), the same day or an earlier one. main says them in
  Survival, each for `SEASON_LINE_MS` 12 s.

### 84.5 Seeing it (`rainRenderer.js`, `weather.rainSky`, `renderer.setSky`)

**The drops.** `RainField` (no three: typed arrays) and `createRainRenderer(scene, opts?)` → `{ field, mesh,
update(dt, view), count(), prewarm(webgl, camera), clear(), dispose() }`. `view` = `{ x, y, z (the eye), intensity,
snow, getBlock, daylight? }`.

- **The budget.** `RAIN_MAX_DROPS` **480** drops and `RAIN_MAX_SPLASHES` **48** splashes, made once and reused; ONE
  mesh of (480 + 48) quads in one geometry with one unlit, fogged, transparent `MeshBasicMaterial` (vertex colours
  with alpha, no depth write, render order 3): one draw call whatever the weather, hidden while nothing falls. An
  update bears at most `RAIN_BIRTHS` 48 drops and looks at `RAIN_COLUMN_SCANS` **8** columns at the most (a
  `rainColumn` each, kept `RAIN_COLUMN_TTL_S` 2 s, `RAIN_COLUMNS_KEPT` 1024 at the most; full, it forgets the columns
  farther than `RAIN_COLUMNS_NEAR` 13 m from the eye, §101.3). Measured on the offline
  test: 0.025 ms and 160–240 block reads a frame in the heaviest rain.
- **Where.** A drop is born at the top of a cylinder round the eye (`RAIN_RADIUS` 10 m, `RAIN_TOP` 9 m above it), in a
  column whose `rainColumn` is known, falls **straight down** (`RAIN_SPEED` 13–17 m/s) and dies at the column's
  `floor`. So no drop is ever under a roof. Under leaves `LEAF_COVER` of the drops go on to the floor; the rest stop on
  the canopy. A column whose floor is above the cylinder bears no drops. A drop that falls `RAIN_BELOW` 14 m under the
  eye, or is left behind, is dropped.
- **How many.** The pool × intensity^`RAIN_DENSITY_POWER` 0.7 (a shower at the lightest peak, 0.35, already shows
  half the pool). The number rises by at most RAIN_BIRTHS a frame, and when the rain stops the drops in the air finish
  their fall.
- **The look.** A raindrop is a streak: an upright quad `RAIN_WIDTH` 0.028 m wide and `RAIN_LENGTH` 0.45–0.8 m long,
  turned toward the eye, opaque at its head and clear at its tail, `RAIN_COLOR` at `RAIN_ALPHA` 0.55. Near the eye it
  is narrower and fainter: never wider than `RAIN_NEAR_ANGLE` 0.005 × its distance (a flake than `SNOW_NEAR_ANGLE`
  0.02 ×), and within `RAIN_NEAR_M` 3 m fading toward `RAIN_NEAR_ALPHA` 0.3 of its opacity. One landing in
  `SPLASH_EVERY` 3 within `SPLASH_RANGE` 7 m makes a splash: a square lying on what the drop hit, growing 0.08 → 0.3 m
  and fading over `SPLASH_S` 0.22 s. **Snow** (`view.snow`): flakes, squares of `SNOW_SIZE` 0.05–0.09 m falling at
  `SNOW_SPEED` 1.1–1.9 m/s with a sway of `SNOW_SWAY` 0.1 m, `SNOW_DENSITY` 0.75 of the pool at the most, white at
  0.9, no splashes. By night everything keeps `RAIN_NIGHT_LIGHT` 0.3 of its brightness (it is unlit: it must not glow).
- With `dt` 0 (a menu) nothing moves and the world is not read.

**The sky.** `rainSky(sky, overcast, out)` fills `out` and never touches `sky`: the zenith, the horizon and the fog go
`OVERCAST_GREY` 0.85 × overcast of the way to a blue-grey of `OVERCAST_DARKEN` 0.72 of their own luminance; the sun's
(or moon's) light loses `OVERCAST_SUN_LOSS` 0.55 × overcast, the sky's `OVERCAST_SKY_LOSS` 0.2 × overcast; the stars
fade out; `daylight`, `isDay` and the sun's direction are kept; `out.overcast` is set. `SkyState.overcast` (optional)
is read by `renderer.setSky`: the dome's sun glow × (1 − overcast), the sun and moon sprites tinted toward the mean
of the zenith and the horizon by it, and hidden from `renderer.OVERCAST_HIDES_SUN` 0.75 up (their material is
alpha-tested, not blended, so they cannot fade). Without the field the renderer is as it was. `approach(level, target, dt, tau)`
moves a level toward its target.

main keeps two smoothed levels of what falls on the player's biome: `shown` (τ `RAIN_SHOWN_TAU_S` 2.5 s) for the drops
and `overcast` (τ `OVERCAST_TAU_S` 6 s) for the sky, and hands `renderer.setSky` the greyed copy; `sky` itself stays as
`computeSky` made it, so the zombies, the animals and the birds keep the real daylight.

### 84.6 Hearing it (`soundBank.js`, `worldSounds.js`, `soundTest.js`; amends §82)

- **The bank.** `AMBIENCE_LOOPS` is `['ambWind', 'ambStream', 'ambFire', 'ambRain']`. `ambRain`: three bands of noise
  (a hiss above 1.8 kHz, a body round 1.3 kHz, a wash below 420 Hz), each swelling at its own slow rate; at full level
  as loud as the stream (−39 dB), centroid near 3.9 kHz, almost nothing under 150 Hz. One-shots, both with `spare`
  AMBIENT_SPARE: `rainPatter` (three to six dull ticks near 2.6 kHz in a third of a second; one voice) and
  `thunderRoll` (two layers of low noise that come in over 0.3–0.5 s, waver and die away over three seconds; its peak
  comes after 0.3 s and it is quieter than every animal's voice).
- **`AmbienceSample.rain`** (0..1: how hard it rains where the player is; main gives 0 where it falls as snow).
  `ambienceTargets` returns `rain` too: √rain × (1 under the open sky, `RAIN_UNDER_ROOF` 0.4 under cover,
  `RAIN_UNDERGROUND` 0.05 underground), × UNDERWATER_AMBIENCE with the head under water. **Birds fall silent in the
  rain**, and the crickets: both × (1 − smoothstep(0, `RAIN_HUSH` 0.25, rain)).
- **`Ambience`.** A fourth loop, `ambRain`, at `level.rain` (τ `AMBIENCE_TAU.rain` 1.5 s), its rate sliding from 1
  under the open sky to `RAIN_ROOF_RATE` 0.7 under cover (every band lower: a duller sound). Among trees (and not
  underground) `rainPatter` plays about `RAIN_PATTER_PER_S` 4 × level × trees times a second at half to all of the
  level. While `sample.rain` ≥ `THUNDER_FROM` 0.75 (not underground, not under water): a first `thunderRoll` after
  `THUNDER_FIRST_S` 6–30 s, then one every `THUNDER_EVERY_S` 35–90 s, at `THUNDER_VOLUME` 0.5–1 of the level. The
  budget stands: never more than AMBIENCE_MAX_VOICES (5), the four loops counted. Without rain no roll is drawn for
  it, so a dry day sounds exactly as before.
- **The Sound Test.** A seventh scene, `rain` "Rain" (a heavy shower at the edge of the woods), and two buttons under
  Small sounds: "Rain on leaves" and "Far thunder".

### 84.7 What rain does

Everything here uses `rainReaching` / `rainedOnCell` (84.3): under a roof nothing happens, under leaves 35 % of it,
and where it falls as snow nothing.

- **It waters the crops** (`farming.js`). `RAIN_WATERS_S` **1440** (one game day). `cropState(getBlock, waterQuality,
  q, y, r, crop, rained?)` and `Growth.step(dt, random, isLoadedCell, getBlock, waterQuality?, rained?)` take
  `rained(q, y, r) → boolean` (main: `rainedOnCell(…, RAIN_WATERS_S)`); farming.js does not import weather.js. With no
  fresh water in reach a cell that `rained` accepts is `watered`, and its state has `rain: true` (the key is absent
  otherwise; the rain is not asked when water is in reach, nor before the roll could matter). `farmHint`: `… ·
  watered by rain` for such a cell. Rain is not water for a reed to stand in. `farmSecondOn`'s `f.rained` is handed on.
- **It puts out open fires** (`campfires.js`). `RAIN_DOUSE_MEAN_S` **30**. `rainDouseChance(dt, rain)` = 1 −
  e^(−dt · min(1, rain) / 30): a fire in steady rain lasts 30 s ÷ (strength × exposure) on average, whatever the step.
  `Campfires.rainStep(dt, random, rainOn)` → the tracked fires to put out: one `random()` each, in tracking order;
  `rainOn(fire)` is asked only when the roll is below the chance at full rain. `main.rainSecondOn(dt, random, { world,
  campfires, isLoadedCell, rainOn, sound?, particles?, say?, x, y, z })` → the number put out: each fire that is still
  a CAMPFIRE becomes a **FIRE_PIT** by a plain write (as a fire that burnt out: what was on its skewers stays, its
  fuel entry goes, it must be lit again), with `sound('hiss', centre, y + 0.5, 1)` and 12 `'steam'` particles at
  y + 0.6 (`{ spread: 0.3, speed: 1.2 }`), exactly a fire that water reached (§35); `say(RAIN_DOUSE_LINE)` ("The rain
  put the campfire out.") once when one of them was within `RAIN_DOUSE_NOTICE_M` 24 m of the player. A fire in an
  unloaded chunk is left alone. Only the tracked fires are looked at (the CAMPFIRE_MAX_TRACKED nearest). A lit fire's
  target hint ends ` · the rain will put it out` (`RAIN_DOUSE_HINT`) while rain reaches it.
- **It makes you wet and cold** (`climate.js`, `survival.js`). The wet of §45 (0..1, the `Wet` label above 0.2, saved
  and validated with the vitals as before) has a second source. `RAIN_WET_S` **20**; `wetRate(rain, heat, openSky,
  time)`: with no rain reaching the player, −`dryingRate` (unchanged: 1 / `WET_DRY_S` **90** a second under a roof or
  by night, twice that in the sun, × (1 + heat / 5) beside a heat source); while rain reaches them, +rain / 20 −
  (heat / 5) / 90 (neither the air nor the sun dries anything in the rain; a fire's heat still does).
  `SurvivalEnv.rain` (0..1, default 0) is the rain reaching the player's head; `step` adds `wetRate × dt`, clamped to
  0..1; swimming still sets 1. Wet skin feels `WET_CHILL` **6** °C colder (`WET_CHILL_C` is the same number) and wet
  clothes keep half their warmth, as before.
- Animals, zombies and pigs: nothing changes.

### 84.8 main.js and the debug handle

One section owns `weather` (made from `world.seed` the first time it is asked for in a world: `theWeather()`),
`rainRenderer`, `weatherFx` and these functions; the rest of main reaches them from seven lines.

- `weatherNow()` = `worldSeconds(day, time)`. `weatherOn()` = in Survival, or the weather is forced.
- `stepWeather(dt, live, eyeY)` (renderFrame, after `computeSky`, before `stepWorldSounds`) → the SkyState for
  `renderer.setSky`: says `seasonNews` when the day moved on (Survival); every `WEATHER_SAMPLE_S` 0.5 s takes the
  player's biome and the `rainExposure` over their head; sets `weatherFx.falling` (`rainAt` there, 0 while the weather
  is off) and `weatherFx.onPlayer` (falling × cover, 0 in snow); smooths `shown` and `overcast`; sets
  `ambienceSample.rain` (0 in snow); updates the rain renderer (`dt` 0 unless the world stepped); sets the HUD line.
- `stepSurvival`: `env.rain = weatherFx.onPlayer`; once a second, after `farmSecond`, `rainSecond(1, Math.random)`
  (`rainSecondOn` with `rainOnCell` and `playPhysicsSound`; RAIN_DOUSE_LINE at most once per 5 s).
- `farmSecond` passes `rained: rainedOn`; `cropHintText` passes `rainedOn` to `cropState`; `survivalHintText` wraps
  the campfire's hint in `rainFireHint` (looked up at most every 0.5 s per fire).
- **Debug handle** (`window.__caelancraft`, GameContext): `weather` (the object; null without a world), `season()`
  (`seasonOf(day + time)`), `weatherEnv()` (`weatherEnvNow()`; null without a world), `setWeather('rain' | 'dry' | null)` → what is forced (`weather.force`: the look, the
  sound and every effect follow, and so does an `env` built from the same object), `setDay(n)` → the day (a whole
  number from 1; the season, the HUD line and the log follow).
- **F3** (`diagnostics.weatherDebugLine(game)`, after the Survival line): `Season: The rains, day 3 of 10 · dryness
  0.30 · rain 0.62`, with ` (forced rain)` while the weather is forced; `game.rainNow()` is `weatherFx.falling`.

### 84.9 The guide, the totals and the tests

- **The guide**: a twelfth chapter, `seasons` "Seasons and rain" (tab "Seasons", glyph `rain`), after `water`: "The
  year", the table `rain` (source `'weather'`, `handbook.RAIN_LANDS`), "What rain does", "Living with the seasons".
  The `status` table's Wet row reads "out of the water, or rained on", and "Your first night" (first-day) gains a tip:
  a new world begins in the rains, so roof the campfire (measured over 2,000 seeds: it rains during the first night on
  the plains in 91 % of worlds, and an open fire lit at sunset is out by morning in 77 %). The water pages are not
  touched.
- **Totals**: blocks, tiles, items and recipes unchanged. Four ambience loops (three before), 12 guide chapters (11),
  7 Sound Test scenes (6), two more bank one-shots.
- **Imports** (leaf-ward, still acyclic): `weather → config, blocks, noise`; `rainRenderer → three, config, hex,
  weather`; `handbook → … + weather, campfires`; `main → … + weather, rainRenderer`. farming, campfires, climate,
  survival and worldSounds import nothing new.
- **Tests**: weather.test.js (the calendar, the words, the shares by simulation over 8 seeds × 30 years, determinism,
  the ramps, rainedWithin, nextChange, forcing, the env, exposure, the sky), rainRenderer.test.js (the budget, no drop
  under a roof, the share under leaves, the quads, the cost), rainEffects.test.js (crops, fires, wet, the HUD line,
  main's wiring read from the source, the debug handle), and additions to soundBank, worldSounds, soundTest and
  handbook tests.

## 86. Zombies and light — `src/zombies.js`, `src/zombieRenderer.js`, `src/main.js`, `src/handbook.js`

> **Amendment (sanctuary, by the lead):** a walker or a runner does not CHASE a player who stands in block light ≥
> `ZOMBIE_DREAD_LIGHT` (`_canChase` reads the light of the player's own cell once an update), unless it was struck within
> `PROVOKE_S`. Without this a crowd waited at the edge of the glow, and a waiting crowd with a runner in it raises an
> alpha, the one kind light does not stop: light attracted the worst zombie. The alpha is not put off and comes on,
> weakened, as below. A player in light 9 or less is chased as before, and the zombies' own dread rules are unchanged.

Amends §39, §61, §65 and §73. **Light is a defence.** Block light — a Torch (13), a burning Campfire (14), a lit
Filament Lamp (7–14), Glowstone (15); §62, §72 — is a weaker kind of day: no zombie comes up on lit ground, walkers and
runners will not step into strong light, idle zombies keep off lit ground and drift away from it, and a zombie standing
in light is slower, hits softer and climbs lower in proportion to it. SKY light and daylight are not this light: the day
rules of §65 and §68 stand exactly as they are, and the two multiply. Light that an opaque block stops does not count
(the light model's own rule), so a torch protects the side it shines on.

- **The world view.** `ZombieWorld.blockLight?(q, y, r)` → the BLOCK light 0..LIGHT_MAX of a cell. main gives
  `world.light.blockAt` (the levels the chunks hold; nothing is recomputed; it does not flush, so an edit shows from the
  next `World.update`). zombies.js stays pure and imports no light. Without the accessor every cell counts as dark and
  nothing below applies — every earlier test is such a world. `standLight(blockLight, q, y, r)` is the light a zombie
  with its feet in cell (q, y, r) stands in: the brighter of that cell and the one above it (its head).
- **Constants** (zombies.js): `GLARE_CHECK_S` 0.5, `ZOMBIE_SPAWN_LIGHT_MAX` 7, `ZOMBIE_DREAD_LIGHT` 10,
  `ALPHA_DREAD_LIGHT` 13, `ZOMBIE_SHY_LIGHT` 6, `GLARE_SLOW` 0.5, `GLARE_WEAK` 0.7, `GLARE_CLIMB` 0.5, `DRIFT_SPREAD` 0.5,
  `SHIELD_RATE` 5. Light falls by 1 a cell, so on open, level ground: walkers and runners keep 3 cells off a torch and 4
  off a campfire (CAMPFIRE_LIGHT − ZOMBIE_DREAD_LIGHT = ZOMBIE_FIRE_FEAR), nothing comes up within 6 cells of a torch,
  and the alpha keeps off the torch's own cell only.
- **Glare.** `Zombie.light` (0..LIGHT_MAX) and `Zombie.glare` = light / LIGHT_MAX are read from its own cell
  (`standLight` at feet level floor(y + 0.01)) every GLARE_CHECK_S (`glareIn`; the first look is immediate, at its first
  update). `glareOf(zb)` → 0..1 (0 for anything that has none).
- **1. No spawning in the light.** `spawnHeightAt` refuses a column whose `standLight` at h + 1 is ≥
  ZOMBIE_SPAWN_LIGHT_MAX (tested after `columnEdited`, before the campfire and the room). `_spawnNear` then accepts a
  column of light l > 0 with probability `spawnChance(l)` = 1 − l / ZOMBIE_SPAWN_LIGHT_MAX: ONE `rng` roll, drawn only
  when l > 0 (the dark draws nothing: spawning in a dark world is draw for draw what it was). `spawnChanceAt(world, q, r)`
  → 0 where `spawnHeightAt` refuses, else `spawnChance`. `spawnReport(q, r, world = zombies.world)` → `{ y, why, light,
  chance }` for the console: `why` is '' or one of `SPAWN_REFUSALS` ('no spawning hooks', 'not loaded', 'no ground',
  'ground not natural', 'not open air above', 'column built in', 'lit', 'campfire near', 'no room'); `zombies.world` is
  the world view of the last `update` (null before).
- **2. Dread.** `dreadLight(zb)` is ALPHA_DREAD_LIGHT for an alpha, else ZOMBIE_DREAD_LIGHT. `_safeAhead` (§39.1 step 4)
  is now: not swim water (wanderers), no fire ahead, then `_standLevel(zb, getBlock, q, fy, r, canHop, chasing)` — the
  feet level it would stand at in the cell ahead: fy + h on a wall it can climb, fy − d + 1 down a drop of at most
  ZOMBIE_MAX_DROP cells (water to land in for a chaser), else null (the terrain rules of §39 and §65, unchanged) — and
  not `_lightBars(zb, q, sy, r, chasing)`. **`_lightBars`**: with `ahead` = `standLight` where it would stand and `own`
  = `standLight` where it stands (read only when `ahead` ≥ ZOMBIE_SHY_LIGHT; the cell it is already in never bars it):
  `ahead ≥ dreadLight(zb)` bars the step unless `ahead < own` (a step into darker light is its way out; in mode `avoid`
  — already backing out — unless `ahead ≤ own`: it may step along light as bright as its own while it turns, never into
  brighter). A barred step is an unsafe way ahead like a drop or a wall: a chaser detours, a wanderer stops and turns,
  one walking away from a fire stops. **Out of the light:** when a look (above) finds `light ≥ dreadLight(zb)` and the
  zombie is not a walker dormant by day, `_turnFromLight(zb, getBlock, canHop, back = false)` turns it to `_darkerYaw` —
  the yaw toward the centre of the darkest of the six columns beside it that it can go into (`_standLevel` as a wanderer
  with no swim water there; for a zombie that is in the water, swim water counts, at its own level) and that is darker
  than its own; among equally dark ones the least turn; NaN when none is darker — in mode `avoid` for AVOID_S, like
  turning from a campfire (so it does not strike while it backs out, §39.1 step 7); with nowhere darker beside it, it
  stays as it is (with `back`: it turns straight round instead). **Off its feet:** a chaser in the water (the swim
  branch of §39.1 step 4, which tests nothing ahead) or on land but not on the ground (bobbing at the surface, mid-hop,
  knocked back), within MOVE_CONE of its heading, tests `_litAhead` — `_lightBars` as a chaser for the cell 0.8 ahead,
  read at its own level or on top of a bank up to two cells above that — and when that bars it, `_turnFromLight(…,
  true)` and it is not chasing for that update: water is no way round a light. None of this draws from `rng`, and
  none of it does anything where the light ahead is below ZOMBIE_SHY_LIGHT.
- **3. Shy.** In `_lightBars`, for one that is not chasing (`chasing` false: wandering, or walking away from a fire):
  `ahead ≥ ZOMBIE_SHY_LIGHT` bars the step when `ahead > own` — it does not step from darker ground into such light;
  along it or down it, it may. **Drift:** an idle zombie that starts a walk (§39.1 step 4) while its `light` > 0 heads
  for `_darkerYaw` ± DRIFT_SPREAD × (the same draw that would have chosen its heading) instead of a random heading, so
  with nobody to chase it walks off lit ground altogether. The draws are the same in number and order as before.
- **4. Weaker in the light.** With g = `glareOf(zb)`: `glareSpeed(zb)` = 1 − GLARE_SLOW × g multiplies `gaitOf(zb).factor`
  (on top of the kind, the day and the rally) and is the `speedFactor` of a wanderer too; `damageOf(zb)` is × (1 −
  GLARE_WEAK × g); `maxClimb(zb)` is the day height from g ≥ GLARE_CLIMB (light 8) up. `strikeDamage(zb, base =
  ZOMBIE_DAMAGE)` = max(1, round(base × damageOf(zb))) is what one strike costs: **main** sums `strikeDamage` over
  `events.attacks` (it used to round the sum of ZOMBIE_DAMAGE × damageOf). In full light (15) a zombie moves at half
  its pace and strikes for three tenths; a walker in the brightest light it will stand in (9) at 70 % for 5 HP, an alpha
  beside a torch (12) at 60 % for 6.
- **5. The campfire's rules stand** (§39): the safe zone ZOMBIE_FIRE_FEAR keeps every kind out (the alpha too, which
  the fire's light alone would keep only 1 cell off), nobody inside it is struck, and none comes up within
  ZOMBIE_SPAWN_FIRE_CLEAR (8; its light alone reaches 7). A FIRE_PIT gives no light and no protection.
- **The arm across the face** (zombieRenderer; a cue that the light is working). `shieldTarget(zb)` = clamp01((light −
  ZOMBIE_SHY_LIGHT) / (dreadLight(zb) − ZOMBIE_SHY_LIGHT)); `Zombie.shield` follows it every update at SHIELD_RATE (0
  without the accessor). By `shieldOf(zb)` the renderer brings the arm on the zombie's own `side` from its bearing to
  `SHIELD_ARM` (`reach` 1.75, `bend` 1.4, `spread` 0, and `twist` 0.65 — 0.8 on the box rig before §104.2: the forearm
  turned in about the upper arm, a rotation about Y at the elbow applied only while shield > 0), so that the forearm
  slants up across that half of the face with the hand before the eye, and the head from its own nod and roll to
  `SHIELD_NOD` 0.05 and `SHIELD_ROLL` 0.12 away from that arm; the strike's swipe and the runner's twitch fade out of that
  arm as it rises. A dormant walker does none of it. At shield 0 every matrix is exactly what it was.
- **Main** (§23): `zombieWorld.blockLight`, and the strike's damage (above). Nothing else.
- **Guide** (§73, the Dangers chapter): two pages after "Zombies by day" — "Light keeps them off" with the table
  `lights` (source `zombies`; head Light, Strength, Walkers and runners keep, None comes up within; one row per block
  with `LIGHT_EMISSION` > 0 and one for the lit Filament Lamp, weakest first; `zombieLights()` → `{ key, name, min, max,
  keep, clear }`, keep = max − ZOMBIE_DREAD_LIGHT and clear = max − ZOMBIE_SPAWN_LIGHT_MAX, the campfire's not less than
  its own ZOMBIE_FIRE_FEAR and ZOMBIE_SPAWN_FIRE_CLEAR), and "Weaker in the light" (the walker at the edge of a glow,
  the day leap from light 8, the alpha beside a torch, the shy idlers, the paragraph "Making a home safe at night": a
  floor, walls by kind, a torch every 2 × (TORCH_LIGHT − ZOMBIE_DREAD_LIGHT) + 1 = 7 cells, a campfire; and that light
  behind a wall does not count). Every number is read from a constant.
- **Imports** (§1): handbook → … + light (LIGHT_EMISSION); zombieRenderer and zombies as before.
- **Cost**: in the dark two light reads a zombie a frame for the way ahead, walking, swimming or in the air (one more
  pair where the way ahead is lit) and two every GLARE_CHECK_S; `_darkerYaw` (six columns) only when it turns from
  light and at the start of an idle walk in light. `blockAt` is one Map look-up and one array read (≈ 36 ns): ≈ 38
  reads an update for ZOMBIE_MAX zombies, under 2 µs.
- **Tests**: `tests/unit/zombieLight.test.js` (the numbers; spawning around a real torch and by simulation; dread, the
  walk round, the alpha, a home ringed with torches, a swimmer; leaving bright light; shy and drift; speed, damage and
  climb at several levels, by night and by day; a wall in the way, a lamp, a burned-out fire on a real World and
  LightEngine; the campfire's rules; the cost, counted and timed), `zombieRenderer.test.js` (the shield pose),
  `handbook.test.js` (the table and the prose).

## 85. A place to stay: springs, wells, rain barrels, watering by hand; gravel in patches — `src/homestead.js` (PURE), `src/worldgen.js`, `src/config.js`, `src/blocks.js`, `src/tiles.js`, `src/plantModels.js`, `src/items.js`, `src/itemArt.js`, `src/harvest.js`, `src/crafting.js`, `src/purpose.js`, `src/farming.js`, `src/survivalControl.js`, `src/pickerModel.js`, `src/main.js`, `src/diagnostics.js`, `src/handbook.js`, `src/handbookUI.js`

> **Amendment (§89, the aquifer):** generation 6 lays an AQUIFER under every natural spring (the block under the
> SPRING). A spring's draws are unchanged (§85.4): the aquifer is why it never runs dry, and it feeds nothing there (the
> SPRING is solid). `deepHint` also answers for the aquifer (`AQUIFER_DEEP_HINT`). See §89.

Amends §5 (blocks, tiles), §8 and §79 (world generation: generation 5), §43 (items), §44 (harvest, the R priority),
§46 (recipes), §73 (the guide), §77 (purposes), §78 (the models), §80 (farming: watering by hand) and §83.6 (the dug
cistern, documented and tested end to end; no rule of it changes).

The land favours moving on: pools dry (§83), food comes back slowly (§80), herds are few (§79). Staying in one place
takes water all the year, and this section is where it comes from: a **spring** (rare, found, a few draws a day), a
**well** and a **rain barrel** (built), the **cistern** of §83.6, and **watering by hand**. It also registers two
places to sleep as furniture and moves surface gravel into small beds.

**Nothing is saved.** A drawn spring, a drawn well and what a barrel holds are each a block id, and everything that
comes back does so by a memoryless chance per second (as `harvest.Regrowth` does). The rules about blocks, items and
recipes hold in every world; only generation 5 GROWS springs and lays gravel in beds (generations 1–4 are byte for
byte what they were: worldgenHomestead.test.js holds their digests).

**Nobody who built this could see it.** The pictures and models were looked at as software renderings, never in the
game (docs/KNOWN-ISSUES.md).

### 85.1 Blocks, tiles, the item

**Blocks** 163–172, appended in id order; `BLOCK_COUNT` 173. `HOMESTEAD_IDS` (the ten), `FURNITURE_MODEL_IDS` (165–172);
`isSpring`, `isWell`, `isRainBarrel`.

| id | key | display name | what it is |
|---|---|---|---|
| 163 | SPRING | Spring | a natural spring, welling |
| 164 | SPRING_DRAWN | Spring (drawn) | just drawn from: wet rock and a trickle |
| 165 | WELL | Well | a full well |
| 166 | WELL_DRAWN | Well (drawn) | drawn, filling |
| 167 | RAIN_BARREL | Rain Barrel | empty |
| 168–170 | RAIN_BARREL_1, _2, _3 | Rain Barrel (1 pot), (2 pots), (3 pots) | holding that many pots |
| 171 | GRASS_BED | Grass Bed | a heap of dry grass on three sticks |
| 172 | BED | Bed | a frame, a mattress, a pillow, a blanket |

- **The spring is ground**: a solid, opaque hexagonal prism (sound stone; side `SPRING_SIDE`, bottom STONE, top
  `SPRING_TOP` or `SPRING_DRAWN_TOP`). It is NOT water: not liquid, no part of the fluid rule, `isWater` false, it
  waters no crop. Not placeable, no item, `breakable` true (Creative may remove one) and no harvest rule, so
  Survival cannot break it.
- **The well and the rain barrel** are SOLID blocks drawn as 3D models (`FURNITURE` flags: not opaque,
  `LAYER_CUTOUT`, `cullSame` false, shape `'model'`, a flat icon): the cell collides, carries what is put on it and is
  a wall to a pool of water. Sound stone / wood. Placeable: WELL and RAIN_BARREL only.
- **The beds** are low models that are walked over (the PLANT flags, shape `'model'`, a flat icon; sound grass / wood),
  one cell each, both placeable. They are not pop-off blocks: digging under one does not destroy it. *(The Sleeping
  Hide is a full solid prism; a hex prism a metre high reads badly as a bed, so these are low.)* No sleep rule is
  defined here: the sleep rules read `BLOCK.GRASS_BED` and `BLOCK.BED`.
- The four placeable ones follow SNARE in `PICKER_ORDER` (119 entries: GRASS_BED, BED, WELL, RAIN_BARREL) and in the
  picker's Camp & Crafts section, and are block items. `items.SAME_ITEM`: WELL_DRAWN gives `well`, every barrel
  `rain_barrel`.

**Tiles** (tiles.js comments normative), in the ids §81 left free and the six after the nest's; `TILE_IDS` 193; 238
and 239 stay free:

| tile | id | |
|---|---|---|
| SPRING_SIDE | 207 | darkened stone, a rim of pale stones along the top, water running down the middle |
| SPRING_TOP | 225 | eight rim stones (bold pebbles) round a pool of bright clear water, white where it wells up |
| SPRING_DRAWN_TOP | 226 | the same rim stone for stone; the pool's wet dark bed and a trickle |
| WELL | 227 | picture: a ring of stones in two courses, two posts and a beam, a clay pot on a cord |
| WELL_SKIN | 232 | masonry, water, a stone's top, a post, the cord, the dark of the shaft, the pot's clay, the beam |
| RAIN_BARREL | 233 | picture: an open barrel of staves with two cord hoops, water in it, a raindrop falling in |
| RAIN_BARREL_SKIN | 234 | staves with the two hoops, water, the dark bottom boards, the staves' cut tops |
| GRASS_BED | 235 | picture and skin in one: a heap of straw on stick ends |
| BED | 236 | picture: headboard, pillow, striped red blanket, mattress, frame and legs, from the side |
| BED_SKIN | 237 | boards, the blanket, the mattress's ticking, the pillow, leg wood |

A PICTURE is a cut-out on alpha 0 with RGB 0 (alpha 0 or 255): the Pack's icon. A SKIN and the spring's three faces
are opaque. The pool of a spring is far lighter than the water tile: it is meant to be seen from a distance.

> **§105 amendment:** these are box models still, under new names: `FURNITURE_MODELS[id].tile` names the skin,
> `furnitureModel(id)` compiles one (`compileBoxModel`), the mesher's `emitModel` draws it (`BOX_GROUND_SHADE`).

**Models** (plantModels.js; §78's parts and limits, unrelaxed; `PLANT_MODELS[id].tile` names the skin). A hexagonal
ring of six wall boxes is the well's stones and the barrel's staves; neighbouring walls differ in height, so two box
tops that overlap at a corner never lie in one plane.

| block | model | quads |
|---|---|---|
| WELL | six stones 3 × 7 (or 6) × 7 texels at radius 5.25; the dark of the shaft 1.5 up; water 5 up (`fruit`); two posts on opposite stones and a beam across at 13; a coil of cord on the beam and a cord down the shaft; the pot and its rim hanging at 6–10 (`fruit`) | 76 |
| WELL_DRAWN | the well compiled `bare`: no water, no pot — the cord runs down into the dark | 59 |
| RAIN_BARREL, _1.._3 | six staves 2 × 13 (or 12.5) × 6.2 at radius 4.5, open at the top; inside a plate 7.1 × 8.2: the dark bottom 1 up, or water 1 + 3.5 × pots up (4.5, 8, 11.5) | 35 |
| GRASS_BED | three sticks 14.5 long side by side; heaps of straw 13 × 3 × 9, 10 × 2 × 7 and a bolster 4 × 1.5 × 6 at the head; 0.5 m high | 30 |
| BED | four legs, a frame 13 × 2 × 9, a headboard 8 high and a footboard 4 high, a mattress, a pillow, the blanket; 0.69 m high at the headboard, the blanket's top 0.5 m up | 47 |

A model is turned, nudged and sized per cell like a plant (§78), so a bed cannot be aimed.

**Item** `pot_spring` "Pot of Spring Water", a food, the last one (after `pot_tainted`): `{ satiation 0, hydration 30,
sick 0, useS 1, returns clay_pot }`, no `spoilS` — the Pot of Boiled Water's numbers exactly. Its icon: the pot with
the spring's bright water, a white heart and a four-point sparkle over the rim. 266 items (34 tools, 51 materials, 55
foods, 3 heals, 5 wear, 118 blocks).

### 85.2 Recipes, purposes, breaking

`TAGS.wool`: the sixteen wool items, `wool_white` first (`TAG_LABELS.wool` "Any Wool"). 123 recipes (48 at hand, 23 at
the stump):

| id | station | inputs | tools | s | purpose line |
|---|---|---|---|---|---|
| grass_bed | hand | 8 plant_fibre + 3 stick | | 4 | A poor place to sleep. Better than none. |
| well | stump | 12 cobblestone + 3 cord + 2 #planks + clay_pot | shovel 1 | 12 | Water all year, a few pots a day. Dig it into earth. |
| rain_barrel | stump | 6 #planks + 2 cord | axe 1 | 8 | Catches rain. Stores 3 pots of water that never spoil. |
| bed | stump | 6 #planks + 3 cord + 3 #wool + leather | knife 2 | 12 | The best sleep: you heal most and need the fewest hours. |

*(The Work Stump, not the Workbench: the Workbench is the late electrical bench and takes steel. 3 cord and 3 sticks,
not 4: no recipe that makes a block takes 4 or 9 of one input, crafting.test.js.)*

`BLOCK_RULES`: WELL and WELL_DRAWN 3.0 s, `pick`, tier 0 (the kiln's row); the four barrels 1.5 s, `axe`, 0; GRASS_BED
0.4 s, no tool; BED 1.5 s, `axe`, 0 — each drops its item. **Breaking a barrel spills what it holds**: the item is the
empty barrel. SPRING and SPRING_DRAWN have no rule; `homestead.deepHint(id)` → `Spring · the rock runs deep: it cannot
be broken`, which main shows while the dig is held on one.

`survivalControl.placeRefusal`: a WELL is refused (`WELL_GROUND_HINT` "A Well is dug into earth, sand, gravel or
clay") unless the block under it is in `WELL_GROUND`: GRASS_BLOCK, SNOWY_GRASS, DIRT, SAND, RED_SAND, GRAVEL, CLAY.
Creative places one anywhere.

### 85.3 What R does (`homestead.homesteadAction`, `survivalControl.interactKind` steps 7d and 7e)

`homesteadAction(id, selectedKey, q, y, r)` → `{ kind: 'draw' | 'homestead_hint', q, y, r, source: 'spring' | 'well' |
'barrel', mode?: 'drink' | 'fill' | 'pour', gives?, gulps?, safe?, to?, hint }` or null for any other block. Step 7d
(after planting, before water) returns it; none of these blocks is one of steps 1–7c.

| block | in hand | action | hint |
|---|---|---|---|
| SPRING | an empty Clay Pot | fill: `pot_spring`; → SPRING_DRAWN | `Spring · R: fill the pot` |
| SPRING | anything else | drink `SPRING_DRAUGHT` **3** gulps, `safe`; → SPRING_DRAWN | `Spring · R: drink` |
| SPRING_DRAWN | | (hint) | `Spring · drawn, it wells up again` |
| WELL | an empty Clay Pot | fill: `pot_water`; → WELL_DRAWN | `Well · full · R: fill the pot` |
| WELL | anything else | drink `WELL_GULPS` **2** gulps, raw; → WELL_DRAWN | `Well · full · R: drink` |
| WELL_DRAWN | | (hint) | `Well · drawn, it is filling` |
| a barrel holding n > 0 | an empty Clay Pot | fill: `pot_water`; → n − 1 | `Rain Barrel · 2 pots of 3 · R: fill the pot` |
| a barrel holding n < 3 | `WATERING_POTS` | pour: `clay_pot` back; → n + 1 | `Rain Barrel · empty · R: pour it in` |
| a full barrel | `WATERING_POTS` | (hint) | `Rain Barrel · 3 pots of 3 · full` |
| a barrel | anything else | (hint) | `Rain Barrel · 1 pot of 3 · R with an empty pot: take water`, `Rain Barrel · empty: it fills in the rain` |

`WATERING_POTS` = `pot_water`, `pot_boiled`, `pot_spring` (never tainted or salt water). Whatever is poured in comes
out as a Pot of Water: fresh and raw. **Water in a barrel does not spoil** (it is the block, not an item).

main `homesteadDraw(act)`: `homesteadAction` again on the block as it stands and what is in the hand; a drink waits for
`GULP_GAP_S`, writes `to` with `playerSetBlock`, then `survival.drink('fresh', random)` once a gulp — with `() => 1` for a
`safe` draught, so a spring can never poison (3 × `RATES.GULP_FRESH` = +24 Hydration), with `Math.random` at a well
(the usual `GULP_FRESH_SICK` a gulp; `SICK_MESSAGE` and the boil tip as at a pond). A fill or a pour writes the block,
then uses up the pot in hand and gives the other. `draw` acts on the press and does not repeat while R is held.

### 85.4 What comes back (`homestead.Refill`, `homesteadSecondOn`)

`Refill` is modelled on Regrowth: `cells` ("q,y,r" → `{ q, y, r, id }`), `size`, `has`, `track` (only `REFILL_IDS`:
SPRING_DRAWN, WELL, WELL_DRAWN, RAIN_BARREL, _1, _2; at most `MAX_REFILL_TRACKED` 1024), `untrack`, `onBlockChange`,
`loadFromEdits(edits)`, `clear`, `wellsNear(q, r)` and

`step(dt, random, isLoadedCell, env)` → `RefillEvent[]` `{ q, y, r, from, to }`, with `env = { dryness() → number,
biome(q, r) → BIOME, rain(q, y, r) → 0..1 }`:

- Cells in unloaded chunks are frozen (no roll). A full WELL draws none: it is tracked only to be counted.
- Every other tracked cell draws one `random()` `u`, in tracking order.
- **A drawn spring** wells up when `u < dt / SPRING_MEAN_S` (**288** s, a fifth of a game day: about five draws a
  day). The season and the land do not change it.
- **A drawn well** is full when `u < dt / wellMeanS(dryness, biome, wells)`: `WELL_MEAN_S.rains` **240** s at dryness
  0.3 (`DRYNESS_RAINS`) to `WELL_MEAN_S.dry` **720** s at dryness 1, in a straight line between and no further; ×
  `WELL_DESERT_FACTOR` **3** in the DESERT; × `wellsNear`: the tracked wells, full or drawn, whose column is within
  `WELL_SHARE` **12** cells (hex distance, any height), itself included. So one well gives about six pots a game day
  in the rains and two in the dry season, and two wells close together give what one gives.
- **A barrel with room** gains a pot when `u < dt × rain / BARREL_FILL_MEAN_S` (**240** s), `rain` being what
  REACHES it. It holds `BARREL_POTS` **3**. Nothing ever lowers it: the sun takes nothing.
- The weather is asked only when `u` is below the chance at its best (the outcome is the same as asking first).
- A cell with an event takes the block it becomes: a spring is forgotten, a full barrel too, a well stays (full).

`homesteadSecondOn(dt, random, { world, refill, isLoadedCell, env })` → `{ springs, wells, barrels }`: each event is
written lazily (`world.setBlock(q, y, r, to, true)`) when the cell still holds `from`. A spring welling up prunes its
edit, as a regrown wild bush does.

main: `const refill = new Refill()`; `onBlockChanged`, `loadSurvival` (`loadFromEdits`) and `clearSurvival` keep it;
`stepSurvival` calls `homesteadSecond(1, Math.random)` once a second after `waterSecond`: Survival only, any
generation. `homesteadEnv`: `dryness` is the water cycle's (`waterEnv.dryness`: the season's while the weather is on,
else 1), `biome` the column's, `rain` is `rainOnCell` (`weather.rainReaching`: 0 under a roof, glass too; `LEAF_COVER`
under leaves; 0 where it falls as snow). Debug handle: `refill`, and `homesteadStep(seconds, env?)` → `{ seconds,
springs, wells, barrels }` (1 s steps, at most `WATER_STEP_MAX_S`; `env` such as `{ rain: 1, dryness: 0.3 }`, numbers
or functions); `diagnostics.installDebugHandle` hands both to `window.__caelancraft`.

### 85.5 Watering by hand (`farming.js`)

`HAND_WATER_S` **720** (half a game day). `handWaterChance(id)` = `min(1, HAND_WATER_S / mean)`, the mean being
`SPROUT_MEAN_S.watered` for a planted block (0.5) and `GROW_MEAN_S.watered` for a sprout (0.25): `Growth.step`'s roll
for that long on watered ground. `handWater(getBlock, q, y, r, random)` → null when the cell holds no farm block; `{ ok:
false, why: 'sky' | 'reed', event: null }` without open sky, or for a reed with no water within `REED_WATER_REACH`
(no roll: water cannot give what it is not); else one `random()` below the chance is the crop's moment — a planted
seed draws once more and takes with `SEED_TAKES.watered` (else `to` is AIR, `took` false), a sprout becomes its
crop's `grown` block — `{ ok: true, event: GrowthEvent | null }`.

`interactKind` step **7e**: a `WATERING_POTS` item selected and the block a planted seed or a sprout → `{ kind:
'water_crop', q, y, r, key, id }`. Tainted and salt water give no action. main `waterCrop(act)`: `handWater`; not `ok`
→ the crop's hint, nothing used; else the pot is used up and `clay_pot` comes back, a splash, and the event is written
(a seed that did not take says `failLine`). The target hint is the crop's own with ` · R: water it` (not when it
`needs` sky or water beside it).

### 85.6 The dug cistern (§83.6: documented and tested, not changed)

A pit under the open sky, every cell of it on CLAY and every side solid, takes shallow water in the rain and is a
pool from then on. A player can build one from bare ground: CLAY is dug with the first shovel (6 `clay_lump`), pressed
back into a block by hand (recipe `clay`) and set down as a block. homestead.test.js builds one of seven cells, fills
it in the rain, waters a field from it, draws it dry in pots, fills it again and lets the dry season take it. A well
or a rain barrel in its wall holds it (they are solid); a bed does not.

### 85.7 Generation 5 (`worldgen.js`; `GEN_LATEST` 5)

Generation 5 is generation 4 with two changes, both in the surface pass (`placeFlora`), so heights, biomes, ores,
caves, ponds, streams and trees are generation 4's, and so is everything under the ground. Against generation 4 of
the same seed a column differs only in its surface block and the cell on it.

**Gravel in small beds.** A roll that lands in a gravel slice of the per-column roll (`FLORA_TABLE`'s `top` rows)
places nothing, so every other row stays where it is. Surface gravel comes from `GRAVEL_PATCHES_GEN5`, two patch rows
(§76.2's rule: the same centres, rolls and fill; salts `PATCH_SALT + GRAVEL_PATCH_SALT` (15) and + 16):

| key | cell | radius | fill | chance: BEACH / PLAINS / FOREST / SNOWY / MOUNTAINS |
|---|---|---|---|---|
| gravel_bed | 10 | 1 | 0.9 | 0.84 / 0.085 / 0.115 / 0.115 / 0.34 |
| gravel_spread | 24 | 2 | 0.85 | 0.5 / 0.07 / 0.1 / 0.1 / 0.3 |

A column a bed covers, whose own biome has gravel and whose top is still its biome's surface under AIR, has GRAVEL
for its surface block, and nothing grows on it (the beds are decided before the food patches and the roll). The
gravel under the ground (the veins, the sea floor) is untouched. A bed is wild gravel: digging it gives a Flint with
`GRAVEL_FLINT_P` (0.12) as before. Measured (worldgenHomestead.test.js; seed 4242, 441 chunks): 48 % of generation
4's surface gravel (1 651 columns for 3 469), about half in every biome; 99.6 % of gravel columns have gravel beside
them (37 % before; on the plains 7 %); 245 beds, nine in ten of 6 or 7 columns, the largest 35 (two that met).

**Natural springs.** Constants: `NATURAL_SPRING_CELL` 64, `NATURAL_SPRING_SALT` 0x5b21, `NATURAL_SPRING_CHANCE` by
biome (PLAINS, FOREST, MOUNTAINS 0.5; SNOWY 0.25; DESERT 0.15; OCEAN, BEACH, SNOWY_PEAKS 0),
`NATURAL_SPRING_SEARCH` 6, `NATURAL_SPRING_MIN_HIGHER` 2, `NATURAL_SPRING_CLEAR` 4.

1. Grid cell (kq, kr): `h = hash3(kq, kr, NATURAL_SPRING_SALT, seed)`; its roll is `(h >>> 16) / 65536` and its spot
   `(kq·64 + ((h & 255)·64 >> 8), kr·64 + (((h >>> 8) & 255)·64 >> 8))`. It has a spring only when the roll is below
   the chance of the spot's biome.
2. The spring rises where the ground suits it: among the columns within `NATURAL_SPRING_SEARCH` of the spot, nearest
   first (then dq, then dr rising), the one with the MOST of its six neighbours standing higher than it — the foot of
   a slope; six of six is a hollow — and at least `NATURAL_SPRING_MIN_HIGHER`; in a biome whose chance is above 0;
   with no neighbour more than one cell lower (not a ledge); and free: no tree trunk in it, not within 2 of an
   accepted pond's centre, and no stream column within `NATURAL_SPRING_CLEAR` (a spring is not a stream's head). The
   first column to reach a count keeps it. No such column: no spring.
3. The surface pass writes SPRING at the column's generated height in place of whatever is there, before the flora.

`worldGen.naturalSpringOf(kq, kr)` → `{ q, r, y }` or null (remembered; bounded cache) and `naturalSpringAt(q, r)` →
boolean: pure, null / false below generation 5, and exact — the land holds a SPRING block in exactly those columns.
Measured (seed 4242, 2 401 grid cells): 0.30 springs a cell, one in 13 600 columns; from a point on land the nearest
is a median 52 cells away (a quarter under 33, a quarter over 76): `homestead.SPRING_NEAREST_CELLS` [40, 80], what
the guide tells. 85 % stand on plains or in forest; none in the sea, on a beach or on the peaks; nine in ten have
three of their six neighbours above them; a stream runs within 10 cells of about one in five. A warm chunk of
generation 5 costs what one of generation 4 does (1.9 ms).

### 85.8 The guide, the totals and the tests

- **The guide**: a thirteenth chapter, `homestead` "A place to stay" (tab "Home", glyph `home`), after `making`:
  "Why the land moves you on", "What a homestead needs", "Springs", "The well", "The rain barrel", "The cistern",
  "Watering by hand". It teaches the real ideas in plain words: a spring is ground water coming up by itself,
  filtered by the ground; a well is a hole dug down to it; a barrel and a cistern catch the rain for the dry months;
  clay does not let water through. "Older worlds" says where springs and gravel beds are. The guide may now say
  "Grass Bed" and "Bed", as the names of these two things only (handbook.test.js still forbids "bed" otherwise).
- **Totals**: BLOCK_COUNT 173; TILE_IDS 193; 266 items; 123 recipes (48 at hand, 23 at the stump); PICKER_ORDER 119;
  51 models; `TAGS` 7; 13 guide chapters; GEN_LATEST 5. PLANT_IDS, POP_OFF_IDS and FARM_IDS are unchanged.
- **Imports** (leaf-ward, still acyclic): `homestead → config, blocks, hex, coords, weather`; `survivalControl → … +
  homestead`; `handbook → … + homestead`; `main → … + homestead`. farming.js imports nothing new.
- **Tests**: homestead.test.js (the blocks, tiles and models; the item and the recipes; the spring: safe, the
  draught, the pot, the mean by simulation, unbreakable, never waters a crop; the well: its ground, its yields by
  season by simulation, sharing; the barrel: only in rain under the open sky, in and out, never spoils, spills; the
  tracker; watering by hand; a cistern built end to end; main's wiring read from the source), worldgenHomestead.test.js
  (the digests of generations 1–4; generation 5 against generation 4 cell by cell; the gravel measured in both; the
  springs: exact, the same from every chunk, where the ground suits, away from streams, their rarity), and additions
  to handbook.test.js (every number of the chapter) and to the tests that pin totals.

## 87. Sleep — `src/sleep.js` (PURE), `src/phantomRenderer.js` (three), `src/vitals.js`, `src/survival.js`, `src/storage.js`, `src/survivalControl.js`, `src/hud.js`, `src/soundBank.js`, `src/soundTest.js`, `src/main.js`, `src/diagnostics.js`, `src/handbook.js`, `src/handbookUI.js`

Amends §19 and §48 (the HUD), §23 and §49 (main), §43 and §73 (the guide), §44 (the R priority: the hide), §45 (the body,
the save field), §82 (the bank). A new part of the body, **tiredness**, grows while you are awake and has four
worsening stages; **sleeping** on a sleep spot takes it off again while game time runs fast, and heals; asleep at night
in a place that is not **secure** the night may come for you, less often by light, never in a secure place.

**No block, tile, item or recipe is added.** A sleep spot is looked up by its block KEY, so the two beds that another
package registers (`GRASS_BED`, `BED`) become sleep spots the moment their blocks exist; today the only one is the
Sleeping Hide. One number is added to the save (`survival.fatigue`, optional: an older save has none).

**It is played by a child.** Every effect is announced a stage ahead (Tired is only a warning), nothing appears close
or moves toward the player, no sound is loud, the blur moves in one slow wave and the screen never flashes. **Nobody
who built this could see or hear it** (docs/KNOWN-ISSUES.md): what is tested is everything that can be measured.

### 87.1 Tiredness (`vitals.js`, `survival.js`, `storage.js`)

- `Vitals.fatigue`: game hours awake, 0..`FATIGUE_MAX` **72**. `GAME_HOUR_S` = DAY_LENGTH_SECONDS / 24 = 60.
  `createVitals()` starts at 0. `stepVitals` adds `dt / GAME_HOUR_S` (whatever the activity), capped; with
  `VitalsInput.sleep` (`{ recover, heal }`, a sleep spot) it takes off `recover × dt / GAME_HOUR_S` instead, never below
  0. A value that is not a number counts as 0.
- **Stages.** `TIRED_AT` **20**, `EXHAUSTED_AT` **32** (twelve hours in deficit), `WEAK_AT` **40**, `DELIRIOUS_AT` **48**.
  `fatigueStage(v)` → 0..4 for a body or for its hours; `FATIGUE_STAGES` = `['', 'Tired', 'Exhausted', 'Weak', 'Seeing
  things']`, `FATIGUE_FROM` their thresholds. Each stage keeps the effects of the ones before it:

  | stage | from | effect |
  |---|---|---|
  | Tired | 20 h | a label, a yawn now and then (87.5). No penalty: the warning. |
  | Exhausted | 32 h | sight blurs softly (87.5); `statusOf(v).regen` is false (no natural healing; a bandage still pays out). |
  | Weak | 40 h | `statusOf(v).moveFactor` × `WEAK_MOVE` **0.85**; `digFactorOf(v)` `WEAK_DIG` **0.7** (main divides the dig's seconds by it); `strikeFactorOf(v)` `WEAK_STRIKE` **0.75** (main multiplies a strike's power: zombies, animals, pigs; throws are not strikes). |
  | Seeing things | 48 h | sounds with nothing there, a figure at the edge of sight, nods (87.5). |

  `statusOf` adds the stage's name as the LAST label (after Wet); the shape of `VitalsStatus` is unchanged.
  `hud.chipKind` → `'tired'` for the four names.
- **Balance.** A day of 20 hours awake and 4 hours in a Bed (recover 5) comes back to where it started: "4 hours is
  minimum per day". On a Sleeping Hide the same day needs 4.8 hours, on a Grass Bed 6.
- **Death.** `wakeVitals` leaves at most `WAKE_MAX_FATIGUE` (= TIRED_AT): dying is no rest, and you never wake with a
  penalty. `restoreVitals` (`vitals full`) sets 0; `Survival.setVital('fatigue', h)` clamps to 0..72.
- **`SurvivalEnv.sleep`** (`{ recover, heal } | null`): `Survival.step` hands it to `stepVitals` and, with it, takes the
  body as lying still (no moving, sprinting or breaking, whatever the player's velocity says).
- **Asleep, the body** (`stepVitals` with `sleep`): hunger and thirst at `SLEEP_DRAIN` **0.5** of their RESTING rate (the
  cold, heat and poison factors still apply); body temperature, wet, breath, poison and bandages exactly as awake (a
  sleeper in the rain with no roof chills: there is no special rule); NO natural regeneration; instead `heal × dt /
  GAME_HOUR_S` HP whatever the other conditions (hungry, cold, exhausted) and at no cost in Nourishment — unless
  Poisoned at the start of the step.
- **Saved.** `Survival.export()` writes `fatigue` (3 decimals, clamped) after `healRate`; `import` takes a number in
  0..72, else 0. `storage.SURVIVAL_STATS` gains the row `['fatigue', 0, 72, 0]`; `SURVIVAL_STATS_OPTIONAL` =
  `['fatigue']`: a save without the field loads as 0 with NO warning (an older save); a bad value is reset with
  `survival.fatigue: invalid, reset`. `SurvivalJSON.fatigue` (types.js).
- **The log** (`sleep.STAGE_LINES`, `stageNews(prev, next)`): entering a stage says its line (`You are tired. Find a
  place to sleep.` …; two crossed at once: the worse one), falling back under Tired while awake says `You are no longer
  tired.`, nothing on a load (`prev` null), nothing while asleep (the waking line says the state).

### 87.2 Sleep spots and lying down (`sleep.js`, `survivalControl.js`)

- `SPOT_ROWS`: `['GRASS_BED', { name: 'Grass Bed', recover: 3, heal: 2 }]`, `['SLEEPING_HIDE', { name: 'Sleeping Hide',
  recover: 4, heal: 4 }]`, `['BED', { name: 'Bed', recover: 5, heal: 6 }]` — hours of tiredness taken off, and HP, per
  game hour of sleep. `sleepSpots(blocks = BLOCK)` → the rows whose key the block table has, as `{ key, id, name,
  recover, heal }`; `SPOTS` = `sleepSpots()`; `spotOf(id, spots?)`, `isSleepSpot(id)`, `spotHint(spot)` →
  `Sleeping Hide · R: sleep`. There is no sleeping on bare ground.
- **R** (`interactKind` case 6): any sleep spot → `{ kind: 'hide', q, y, r, hint: spotHint(spot) }` (`HINT.hide` is
  `Sleeping Hide · R: sleep`; it read `… · R: wake here`). main's `sleepOn(q, y, r)`: the spot becomes the waking place
  (`survival.spawn`, as before; `You will wake at this Sleeping Hide.` only when it changed); then
  `sleepRefusal(...)`, shown as a 2.5 s target hint; else the player is put on the spot (`findFreeY` from on top of a
  solid spot, `game.teleport`; left where they stand when there is no room), `SecureWatch` looks at the place once,
  `sleep.lie(spot, cell)`, and the controls are switched off. Waking after a death (§49) accepts any sleep spot; when it
  is gone: `Your sleeping place is gone.` A spot is not assumed to be solid: the Sleeping Hide is a solid prism a metre
  high (you lie and wake on top of it), the beds are low models you walk over (§85: you lie and wake in their own cell;
  `isSolid(id) ? y + 1 : y` in both places).
- **`sleepRefusal({ vitals, inWater, riding, x, y, z, zombies })`** → the first that holds, or null: `fatigue <
  SLEEP_MIN_FATIGUE` **6** → `You are not tired.`; riding → `Get off your horse to sleep.`; in water → `You cannot
  sleep in water.`; a zombie in mode `chase` within `SLEEP_ZOMBIE_NEAR` **12** → `You cannot sleep now: a zombie is
  after you.`; Poisoned with health above RATES.SICK_FLOOR (the poison is still taking health) → `You cannot sleep
  while the poison is hurting you.`; Nourishment < RATES.STARVING or Hydration < RATES.PARCHED (the levels that would
  wake a sleeper at once) → `You are too hungry to sleep. Eat first.` / `You are too thirsty to sleep. Drink first.`
- **The target hint** of a sleep spot (main `sleepSpotHint`): `<hint> · secure here` or `<hint> · not secure: <reason>`
  (87.3; worked out again at most once a second while it stays under the crosshair, and when a block changes); in a
  world whose zombies are switched off, the bare hint.

### 87.3 A sleep (`sleep.js` `Sleep`; main `stepSleep`)

`Sleep`: `phase` `'awake' | 'falling' | 'asleep'`, `spot`, `cell`, `seconds` (game seconds slept), `hours`, `active`
(not awake), `asleep`, `wokeBy`, `lastHours`; `lie(spot, cell)`, `wake(reason)`, `step(dt, hooks)`, `advance(seconds,
hooks)`, `reset()`.

- **Lying down**: `'falling'` for `SLEEP_FADE_S` **1.5** real seconds (the view goes dark: `sleepDark(level, down, dt)`,
  back over `WAKE_FADE_S` 0.8 on waking), then `'asleep'`.
- **Asleep**, game time runs at `SLEEP_RATE` **30** game seconds per real second (8 hours in 16 s), in ticks of ONE game
  second: `hooks.second()` → `{ hurt, died, satiation, hydration, fatigue, isDay }`. At most `SLEEP_TICKS_PER_FRAME`
  **4** a frame, never more than that owed, and none after the frame's ticks have taken `SLEEP_FRAME_BUDGET_MS` **4**
  (by `hooks.now`): what a frame cannot tick is dropped, so a slow machine only sleeps slower. main's frame of 0.1 s
  at the longest owes 3.
- **main's game second** (`sleepSecond`): the clock and the day counter (`advanceTime(time, 1)`), then
  `stepSurvival(1, false)` with `env.sleep = sleep.spot`: the body (87.1) and every once-a-second system of Survival —
  regrowth, farming and spreading, the rain on the fires, the water cycle (§83 `waterSecond`), spoilage in the pack and
  in the containers — and the fires' fuel and what cooks on them (`fireSlots.step`). The making lanes wait
  (`craftQueue.step` is skipped while asleep) and a fire's smoke and sizzle are not played. **Nothing else is stepped
  while lying down or asleep**: not the player's physics, not the animals, pigs, zombies or the Watcher (they stand
  where they are), not block physics, the circuits or the runes. `stepPlaying` begins `if (stepSleep(dt)) return;`;
  `stepSleep` still runs the death checkpoint, `world.update`, `updateHit` and the autosave.
- **Waking** (`wakeReason(second, hours)`, the first that holds after a tick; then the hourly roll of 87.4):
  `died`; `hurt` (any damage that second: the cold, poison, starving); `hunger` / `thirst` (under RATES.STARVING /
  RATES.PARCHED = 10); `max` (`SLEEP_MAX_H` **10** hours); `rested` (tiredness 0 AND (`SLEEP_FULL_H` **8** hours slept
  OR the sun is up)). Also `asked` — any key but Esc (which pauses as usual; a held key's repeats do not count) or a
  click, while playing — and `attack` (87.4), and `stopped` (a mode switch). Healing goes on as long as the sleep
  lasts and tiredness is gone in 4 to 7 hours, so eight hours is the best night.
- **On waking** main says `Something is near.` after an attack, then ONE line, `wakeLine(hours, vitals, reason)`:
  `You slept 7 hours.` (whole hours; under one: `You hardly slept.`), then `Pain woke you.` / `Hunger woke you.` /
  `Thirst woke you.` when that was why, then the state: `You are rested.` (tiredness 0), `You feel better.` (under
  Tired), or `You are still tired.` / `exhausted.` / `weak.` / `seeing things.`; and plays `wakeSoft`.
- **The screen** (hud `setSleepView`): `#sleep-overlay` at the sleep's darkness, with `Sleeping · 3 h`
  (`sleepingLine`) and `press any key to wake`; it covers the whole HUD. Pausing works as usual: the sleep stands
  still under the menu and goes on after it.
- Nothing of a sleep is saved: a world left asleep is loaded awake, at the time it had reached.

### 87.4 A secure place; the night attack (`sleep.js`)

- **`secureAt(env, q, y, r)`** → `{ secure, reason, cells }` for the sleep spot in cell (q, y, r); `env` = `{ getBlock,
  spawnY?(q, r), groundHeight?(q, r) }`. The OPEN cells (not solid; a bed, walked over, is open) are flood-filled from
  where the sleeper lies — the spot's own cell (a bed), or the one above a solid spot (the Sleeping Hide), or the open
  cells beside a spot with a block on it — through the six side neighbours and up and down, the cell farthest from the spot first. The fill never enters a
  cell above the first `SECURE_RISE` **5** layers (y … y + 4: no zombie climbs more than 4, so a wall five high, or a
  roof, closes a place and the open sky above such a wall is not a way in). It ends as NOT secure with
  `SECURE_REASONS.open` `open to the outside` when it would step into an open cell farther than `SECURE_RADIUS` **12**
  cells from the spot (hex distance), or more than 12 below it; with `.big` `too big a place to keep watch over` when
  it has gone through more than `SECURE_MAX_CELLS` **800** cells. A fill that ended by itself is still not secure,
  `.ground` `zombies can come up from the ground inside`, when one of its cells is where `env.spawnY` (main:
  `zombies.spawnHeightAt(zombieWorld, q, r)`) says a zombie may come up: untouched natural ground with two cells of air
  above, not in a column that was built in, not lit to ZOMBIE_SPAWN_LIGHT_MAX, not near a burning campfire (§39, §86:
  the zombies' own rule, so a floor laid over the ground, or light, mends it; and a fire that burns out unmends it).
  Otherwise the place is secure. `secureWords(result)` → `secure here` / `not secure: <reason>`.
- **`SecureWatch`**: `watch(q, y, r)`, `get(env)` (worked out when first asked, then kept), `blockChanged(q, y, r)` (a
  block within `SECURE_WATCH` = SECURE_RADIUS + 8 cells makes it stale: the fill's reach plus a light's), `touch()`,
  `clear()`, `computed`. main keeps one for the sleeper (looked at when lying down, when a block changes, and again
  before each hour's roll) and one for the target hint; `onBlockChanged` calls `sleepBlockChanged`.
- **The roll.** Each time a whole game hour of sleep has built up (`hooks.hour`; `Sleep.sinceRoll` carries over from one
  sleep to the next, so short naps dodge nothing): `rollNightAttack({ isDay, secure, zombiesOn, light }, random)` — false with NO draw by day, in a secure place, or with the world's zombies switched off; else one draw
  against `nightAttackChance(light)` = `NIGHT_ATTACK_P` **0.2** × (1 − `LIGHT_GUARD` **0.75** × min(1, light /
  `LIGHT_GUARD_FULL` **12**)). `light` is the BLOCK light where the sleeper lies (`zombies.standLight`): a Torch or a
  burning campfire in the next cell gives the full guard, a quarter of the risk; nothing but a secure place makes it
  nothing. Over a night of eight hours: attacked 83 % of the time in the dark, 34 % beside a fire.
- **The attack** (`placeNightAttack(zombies, zworld, x, z, random)` → the zombies placed): the columns between
  `ATTACK_MIN` **10** and `ATTACK_MAX` **18** cells from the sleeper are looked at in a random order until one is a
  place `zombies.spawnHeightAt` allows (all of them when none is); there `zombies.spawnChanceAt` below 1 (dim light)
  may refuse it with one more draw; one zombie comes up (a runner with `ATTACK_RUNNER_P` = RUNNER_P, facing the
  sleeper), and with `ATTACK_PAIR_P` **0.35** a second within `ATTACK_PAIR` 3.5 of it, found the same way. They are
  ordinary zombies in `zombies.list` from then on. With no valid ground in the ring, the draw refused, the list full or
  the zombies off, nothing is placed and the sleep goes on: lit ground is never a place they come from.

### 87.5 Awake too long (`sleep.js` `TiredFx`, `phantomRenderer.js`, hud)

`TiredFx.step(dt, view, random)` → `{ sounds: [name, volume][] }`; `view` = `{ stage, awake, x, y, z (the eye), yaw,
pitch, standAt(q, r) }`. Every timer runs only while its stage holds and the player is awake; with `dt` 0 (a menu)
nothing changes; asleep, dead or below the stage everything is cleared and the timers start afresh.

- **Yawns** (stage ≥ Tired): `['yawn', YAWN_VOLUME 0.7]` every `YAWN_EVERY_S` 50–110 s.
- **Blur** (stage ≥ Exhausted; `blurPx(stage, t)`): at most `BLUR_PX` [0, 0, 1.4, 1.9, 2.4] CSS px by stage, as
  `BLUR_FLOOR` 0.2 + 0.8 × a raised cosine of period `BLUR_WAVE_S` **9** s. hud puts it on `#game-canvas` as a CSS
  `filter` in steps of `BLUR_STEP_PX` 0.2.
- **Seeing things** only:
  - a sound with nothing there every `PHANTOM_SOUND_EVERY_S` 25–55 s: one of `PHANTOM_SOUNDS` — `zombieGroan` at 0.2,
    `stepGrass` at 0.6, `digWood` at 0.18 (a far groan, a footstep, a twig): existing recipes at the level of the
    birds;
  - a **nod** every `NOD_EVERY_S` 20–40 s: `TiredFx.dark` = `nodDark(left)`: the screen closes for `NOD_S` **0.4** s,
    going dark and coming back over `NOD_EDGE_S` 0.1 each;
  - **the figure** (`TiredFx.figure`: `{ x, y, z, yaw, age, alpha, d0 }` or null): at most one, the next no sooner than
    `FIGURE_EVERY_S` 20–40 s after the last appeared; `FIGURE_MIN` **12** to `FIGURE_MAX` **20** cells away, `FIGURE_SIDE`
    0.52–0.73 rad (30°–42°) to the left or right of where the player looks, in the middle of a cell where
    `view.standAt` finds a place to stand (main: `phantomStandAt(getBlock, q, r, player.y)`; none: no figure, and
    another try `FIGURE_RETRY_S` 4 later). Its opacity `figureAlpha(age)` rises over `FIGURE_IN_S` 0.4 to `FIGURE_ALPHA`
    **0.5** and fades to nothing by `FIGURE_S` **2** s. It is gone AT ONCE when the middle of the view comes within
    `FIGURE_LOOK` **0.44** rad (25°) of it (`angleFromView`, pitch counted), when the player comes `FIGURE_NEARER` 0.25
    nearer than it appeared at, or nearer than FIGURE_MIN. It never moves. **It is drawing only**: a place and an
    opacity; it is in no list, has no body, cannot be targeted or struck, and sleep.js makes no zombie for it.
  - **In a world whose zombies are switched off** (`view.spooky` false; main: `zombies.enabled`) there is no groan
    (`PHANTOM_SOUNDS_CALM`: the footstep and the twig) and no figure; the nods and the blur stay.
- **`phantomRenderer.js`**: `createPhantomRenderer(scene)` → `{ group, material, tris, sync(figure | null),
  prewarm(webgl, camera), dispose() }`: since §104 a dark person-shaped shadow from the kit (`phantomGeometry()`;
  `PHANTOM_PARTS` [name, from, to]: legs, body, head, its crown at `FIGURE_HEIGHT` 1.8) — no face, no eyes, its arms
  hanging, never held out — drawn twice: depth only, then one unlit, transparent `MeshBasicMaterial` (`PHANTOM_COLOR`
  near black, no depth write) where it is the nearest surface; hidden without a figure.

### 87.6 The HUD and the sounds

- **`hud.setTiredness(view | null)`**: `#tiredness` (made in `#hud` when the page has none): `Awake 14 h`
  (`sleep.tirednessView(fatigue)` → `{ hours, text, level, stage }`) over a thin bar that is full at `TIRED_BAR_FULL`
  = DELIRIOUS_AT hours, with a mark at each of `TIRED_BAR_MARKS` (Tired, Exhausted, Weak); right of the right-hand
  vitals (`left: calc(50% + 285px)`, bottom 8 px); words and a bar, no hexagon, no icon; shown only while the survival
  HUD is; the DOM is touched only when `tirednessKey` changes (once a game hour).
- **`hud.setSleepView({ dark, blur, line, sub } | null)`**: `#sleep-overlay` (made as the last thing in `#hud`; z 8
  inside it: over the hotbar's own layers, under every menu) at opacity `dark` in 1/32 steps, with `.sleep-line` and
  `.sleep-sub`; the blur on `#game-canvas` (`BLUR_TARGET_ID`). The DOM is touched only when a step or a line changes.
- **The bank** (§82): `yawn` (a slow breath in and a soft falling "aah", attack ≥ 0.25 s, `spare` STEP_SPARE) and
  `wakeSoft` (two soft sine notes a fifth apart, attack 0.08 s), both in the movement family; the Sound Test has a
  `Sleep` row (Yawn, Wake) under Footsteps and movement.

### 87.7 main.js, the debug handle, the guide

- One section owns `sleep`, `tiredFx`, the two `SecureWatch`es, `sleepFx`, `secureEnv`, the wake listeners (`keydown`
  and `mousedown` on the document) and its functions. The rest of main reaches them from: `stepPlaying` (`stepSleep`),
  `renderFrame` (`sleepFrame(dt, live, eyeY)`: the stage lines, `tiredFx.step(live ? dt : 0, …)`, the sounds,
  `phantomRenderer.sync`, `hud.setTiredness`, `hud.setSleepView`), `stepSurvival` (`env.sleep`, `sleepNote(ev)`, the
  two `!sleep.asleep` guards), `doInteract` (`sleepOn`), `survivalHintText` (`sleepSpotHint`), `wake` (`spotOf`),
  `onBlockChanged` (`sleepBlockChanged`), `digStep` (`/ digFactorNow()`), `strike` (`× strikeFactorNow()`, three
  times), `clearSurvival` and the loading reset (`resetSleep`), `dispose` (`disposeSleep`).
- **Debug handle** (`window.__caelancraft`, GameContext): `sleep` (the `Sleep`), `tiredFx`, `setFatigue(hours)` → the
  hours (null without a survival state), `sleepHere()` → true or why not (the spot under the crosshair, else the
  nearest within 4 cells), `secureAt(q, y, r)` → `{ secure, reason, cells }`, `sleepStep(hours)` → `{ hours, woke }`
  (`Sleep.advance`: that many game hours at once, with every reason to wake; null when nobody sleeps). To see a stage:
  `setFatigue(20 | 32 | 40 | 48)`; to see an effect now: `tiredFx.yawnIn = 0`, `.figureIn = 0`, `.nodIn = 0`,
  `.soundIn = 0`.
- **F3** (`diagnostics.sleepDebugLine(game)`, after the Survival line): `Sleep: awake 21.4 h`, and ` · asleep 3.2 h on a
  Sleeping Hide` while there is a sleep.
- **The guide**: a thirteenth chapter, `sleep` "Sleep" (tab "Sleep", glyph `moon`), after `warmth`: "Why you sleep"
  (the table `tired`, source `vitals`), "Where to sleep" (the table `sleep-spots`, source `'sleep'`: one row per spot
  of `SPOTS`), "A night's sleep", "The night comes for you", "A safe place to sleep". The Sleeping Hide's page (Death
  and waking) and the R list (Controls) say it is a place to sleep; the warnings page of Dangers points to the chapter.
  **The guide's own-words check** (handbook.test.js) still forbids `bed`, but `Bed` and `Grass Bed` written so are the
  names of two sleep spots and may be named.
- **Totals**: blocks, tiles, items and recipes unchanged. 13 guide chapters (12), two more bank one-shots, one more
  Sound Test row, one more save field.
- **Imports** (leaf-ward, still acyclic): `sleep → blocks, hex, vitals`; `vitals → config (DAY_LENGTH_SECONDS), blocks,
  climate` as before; `survivalControl → … + sleep`; `phantomRenderer → three, prewarm, sleep`; `handbook → … + sleep`;
  `main → … + sleep, phantomRenderer`. hud imports nothing new (main hands it the view).
- **Cost**: a sleeping frame is at most 4 game seconds of `stepSurvival(1)` — what an ordinary frame pays once a second
  — inside a 4 ms budget; `secureAt` is under a millisecond for a camp (it stops at 800 cells) and a dozen cells in the
  open; `placeNightAttack` looks at about 800 columns only when no ground is valid.
- **Tests**: `tests/unit/sleep.test.js` (tiredness: rates, the balance, the stages and what they do, death, the save
  and old saves; the spots and an injected block table; lying down; a sleep: the rate, the caps, the body, healing,
  every reason to wake, the lines; secure: a sealed room, a doorway, low walls, a yard, bare ground, light, caves, the
  reach, the cap, the watch; the night attack: the chance, by simulation, the placing; TiredFx and the figure; the
  renderer; the HUD; the sounds; main's wiring read from the source; the debug handle; F3), and additions to
  `handbook.test.js` (the chapter, its tables and numbers) and to the pins of vitals, survival, storage,
  survivalControl, physicsInterfaces and handbookUI tests.

## 88. Animals that live in the world — `src/populations.js` (PURE), `src/animals.js`, `src/pigs.js`, `src/animalRenderer.js`, `src/pigRenderer.js`, `src/storage.js`, `src/types.js`, `src/commands.js`, `src/main.js`, `src/diagnostics.js`, `src/handbook.js`

> **Amendment (by the lead, before release):** (1) density: `BASE_K` halved (rabbit 6, deer 4, sheep 4, pheasant 3,
> turkey 3, cow 3, pig 3, horse 2, wolf 2, bear 1), fish one per `FISH_CELLS` 12 fresh water columns up to `FISH_K_MAX` 6,
> and `SEED_SHARE` 0.35: a new zone starts with about four to six animals and fills toward K over weeks (at the first
> numbers a grassy zone with water held 20–30, ten times the old herds near the player). (2) Livestock can be
> BUTCHERED: a strike with a tool wounds a tame cow, sheep or pig as it would a wild one (the hint adds
> `click: butcher`); bare hands and thrown things never hurt a tame animal, and a tame horse or wolf is never struck.

Amends §30 (pigs), §69 (animals), §72, §76.4 (the game animals) and §79 (sparser animals). The user's words: "Persisting
mobs in the world efficiently where the growth rate is log-logistic within a given biome or zone. When you get far away,
the mobs stop moving and persist a stateful points on the grid and return to liveness when a player is in proximity.
Breeding is related. Growth requires male and female counterparts, food and water nearby." With the guide's line for
it: few animals have few young, a full place has no room for more, leave a pair and they come back.

**No animal appears out of nowhere and none despawns**: only death removes one (a blow, a black hole, a fish whose water
is gone, a fall below the world). The natural herds near the player (`_spawnHerd`, `_pickKind`, HERD_CHECK_S,
HERD_CHANCE, HERD_TARGET, HERD_RADIUS, HERD_MIN, HERD_MAX, HERD_TRIES, DESPAWN_DIST, SMALL_CHANCE, SMALL_TARGET,
BEAR_NEAR), the schools of fish (`_spawnFish`, FISH_CHECK_S, FISH_CHANCE, FISH_TARGET, FISH_RADIUS, FISH_MIN, FISH_MAX,
FISH_TRIES, FISH_CAP, the fish's `despawn`), the laying-hen coin toss (NEST_HEN_P), the pigs' natural placement and
Survival repopulation (`Pigs.spawnNatural`, `Pigs.pruneFar`, main's `repopulatePigs`, `SURVIVAL_PIG_GROUND`) are
retired. (config.js still holds PIG_NATURAL_COUNT and the PIG_REPOP_* numbers, read by nothing but wave0.test.js.)
`summon` stays.

### 88.1 Live and dormant (`Fauna`)

- `new Fauna({ animals, pigs, rng?, life? })` keeps `zones` (Map key `"zq,zr"` → Zone). `update(dt, env)` every frame:
  a timer; every **SCAN_S 0.5** real seconds a `scan`; every **STEP_DAYS** (one game hour) of game time the zones in range
  breed (§88.3). `env` is a FaunaWorld: `now()` (the world clock in game days: weather.worldSeconds / DAY_LENGTH_SECONDS),
  `player`, `getBlock`, `isLoadedCell`, `groundHeight`, `isNaturalGround`, `getBiome`, `gen` (the world generator),
  `seed`. Main's animal world view carries them; the store also sets `animals.now` and `pigs.now` (a feed is stamped).
- **Live**: a body in `animals.list` or `pigs.list` (AI and physics as before) within **LIVE_RADIUS 72** m of the player
  in a loaded chunk, at most **LIVE_MAX 64** of both lists together (ANIMAL_MAX is now 64, the Animals list's own cap;
  PIG_MAX 32 the Pigs list's), the nearest first: when full, a sleeper nearer than the farthest live one by SWAP_MARGIN
  8 m takes its place (four a scan). **Dormant** beyond **SLEEP_RADIUS 88** m (the hysteresis) or in an unloaded chunk.
  The horse being ridden and a tame wolf that follows never sleep.
- A dormant animal is a **record** in its zone's `list` (FaunaRecord: kind, sex, born, x y z, yaw, `placed`, health,
  tamed, trust, home, shorn / milked / trapped seconds left, trapCell, sitting, restUntil, fedAt, habBits, `slept`,
  `since`). It does not move and nothing reads it between scans; a scan reads only the zones in range. `sleep(body)`
  takes a body out (`Animals.detach`: a snare that holds it stays sprung) after bringing its zone up to now; `wake(rec)`
  spawns it where it was with its state, its seconds run down by the game time it slept (a snare that held it and whose
  time ran out is let go: `events.freed`, escaped). A record whose `placed` is false (a column: seeded, a wanderer, the
  young of such a mother) is put down when it wakes: the first column within six cells (in rings) of natural grass or
  snowy grass with two open cells and room for its body, else any solid top it fits on; a fish in water within three
  cells (`Animals.fishSpotAt`), else it stays asleep.
- A scan: the zones within SLEEP_RADIUS (`zoneDistance`, exact for the zone's parallelogram) are made when missing and
  **caught up** (§88.3) as they come into range, before anything wakes from them; live bodies too far sleep; dormant ones
  in range wake; young ones grow; one missing zone within PRECREATE_RADIUS (SLEEP_RADIUS + 64) is made ahead; over
  **ZONE_MAX 256** zones the farthest that holds no tame animal and is not in range is forgotten (it is seeded afresh if
  ever needed again). Without a player nothing changes.

- **Costs** (measured in Node on the development machine, `tests/unit/populations.test.js` pins the bounds): a frame
  between scans is a timer (under 0.001 ms); a scan with 64 live and ~400 asleep in range about 0.15 ms (median), more on
  the scan that makes a zone ahead (a zone's land: about 4 ms, at most one a scan); a zone waking after 120 days: median
  0.33 ms, the slowest of 169 zones 2.6 ms (3.3 ms on a cold start); the live update of 64 animals and pigs about 1.6 ms a
  frame (40: 1.1 ms; the cost of an animal is what it was).

### 88.2 Zones, their land, their first animals

- `zoneOf(q, r) = [floorDiv(q, 64), floorDiv(r, 64)]` (ZONE_SIZE 64). A zone's land (`zoneLand(gen, zq, zr)`) is worked
  out once, when the zone is first needed, from the generator only (the same seed gives the same land; chunks are not
  read): 16 × 16 columns sampled 4 apart give the biome mix and the grazing (grass 1, snowy grass ½, under the sea level
  and every other surface 0); streams are read on every column of the zone and WATER_BESIDE 8 cells round it, untainted
  ponds on every other column (each pond's seven columns hold one of that lattice), natural springs from their grid.
- **K** per kind = round(BASE_K × biomeShare × foodFactor × waterFactor): BASE_K rabbit 12, deer 8, sheep 8, pheasant 6,
  turkey 6, cow 6, pig 6, horse 4, wolf 3, bear 1. biomeShare is the mean over the samples of `suitability(kind,
  biome)` = its HERD_WEIGHTS weight there over its best weight anywhere (pigs: PIG_LANDS forest 2, plains 1); a land
  that never had the kind gives 0. foodFactor (grazers) is the grazing of the samples of a suitable land; for wolves
  and the bear 1 in the cache, and their K in use is scaled by how full their prey is (`kOf`: wolf — deer, rabbit, sheep,
  pheasant, turkey, pig; bear — deer, rabbit, sheep, pig, fish; N over K of those). waterFactor 1 with fresh water in or
  beside the zone, else **DRY_WATER 0.35**. Fish: one per FISH_CELLS 8 fresh water columns of the zone, at most FISH_K_MAX
  10 (a zone keeps up to six of its water columns, `ws`, for its fish).
- **Seeding** (`seedZone`): round(K × **SEED_SHARE 0.6**) of each kind, about half of each sex (at least one of each from
  two up, the sexes alternating so each group of two has both), in one to three groups (one per four) round columns of a
  land that suits it and grazes (fish: round its water columns), within four cells of their centre, as columns; a quarter
  of them young. A function of the seed, the zone and the game day it was made (`t0`).

### 88.3 Births, the young, wanderers

- Every animal has a **sex** ('f' / 'm') and a **born** day (game days); `size` = YOUNG_SCALE 0.55 at birth, growing
  evenly to 1 at its kind's **YOUTH_DAYS** (rabbit 1, pheasant 2, turkey 2, fish 2, pig 2, sheep 3, deer 3, cow 4, wolf 4,
  horse 5, bear 8); a young animal's body radius and height are scaled by it (a piglet keeps the pig's collider). A
  spawned animal is a grown female unless told otherwise (`spawn(…, sex)`; ADULT_AGE 100 days old).
- A female is **able** at t: grown, not resting (`restUntil`: **REST_DAYS** = YOUTH_DAYS after a birth), a grown male of
  her kind within **MATE_RANGE 12** m (in her zone; a live one also any live male), and food and water within
  **FEED_RANGE 12** cells. A live animal looks round itself (`scanHabitat`, at most once a game hour: food — grass, snowy
  grass, any wild plant, a crop, a hay bale; water — fresh water (not tainted, not in an ocean or beach column), a welling
  spring, a rain barrel with water). A feed by hand within **FED_DAYS 1** is food. Wolves and the bear: prey in the zone
  is food. A dormant TAME animal keeps what it had round it when last seen (`habBits`); a dormant WILD one roams its
  zone: food when the zone grazes, water when it has fresh water, else DRY_WATER of the time. Fish need nothing.
- Births are a **thinned Poisson process** (`_advanceKind`): candidates at BIRTH_RATE × the females of the kind a game
  day (rabbit 0.5, fish 0.4, pheasant 0.3, turkey 0.3, pig 0.2, sheep 0.15, cow 0.12, deer 0.12, horse 0.08, wolf 0.1,
  bear 0.03), each a random female who gives birth when able and with probability (1 − N / K) — wild N (all of her kind
  in her zone) against K; a **tame** mother's tame N against **TAME_CAP** (cow 8, sheep 10, pig 10, horse 6, wolf 4): the
  keeper's food stands in for the land's. LITTER rabbit 2–4, pig 2–4, wolf 1–3, fish 2–4, others 1. The young are born
  beside her, live when she is (and there is room), else records; tame when she is; she rests. Birds give birth like
  the others: the Ground Nests' eggs do not hatch (they need tracking a block in a sleeping zone).
- The same loop runs live (the zones in range, every game hour: so the hours slept in a bed are bred on waking) and for
  a zone **catching up** when it comes into range: from its `t` to now, at most **CATCH_UP_DAYS 120**. Each zone
  remembers `t` (saved). The clock set back: nothing happens, `t` follows it.
- **Wanderers**: while a zone lacks a male or a female of a kind with K ≥ 1 and N < K, one comes in from each neighbour
  (of the eight, in memory) with at least **WANDER_SOURCE_MIN 4** of that kind (one of them dormant) at one a
  **WANDER_DAYS 6** game days: a dormant record moved as a column beside one of its kind already there, else at the edge
  facing where it came from (a fish: into the zone's water). A lone one has no young: it takes a second.
- **Too many** (N > K: animals brought in, a litter over the cap): no births; the surplus wanders out at (N − K) a
  WANDER_DAYS to the neighbour with the most room (N < its K), in the same way. Nobody dies of it.

### 88.4 Livestock, names, models

- `SPECIES.cow.tame` and `sheep.tame` are **3**; pigs: `Pigs.feed(pig, key)` with **PLANT_LURE** (now in pigs.js, re-
  exported by animals.js), **PIG_TAME 3** (PIG_FED_CALM_S 40). A wild pig comes to PLANT_LURE in the hand of a walking
  player within PIG_LURE_RANGE 11 and waits PIG_LURE_STOP 2.2 away, and does not run then (nor within 40 s of a feed).
- A tame horse, cow or sheep (`Animals._kept`) or pig never runs, follows the player who holds its food (to the lure's
  stop; where it ends up is its new home) and otherwise stays within HOME_RANGE 4 (pigs: PIG_HOME_RANGE 4) of home. Tame
  animals are not struck (a tame pig too: main). A pen is a wall two cells high: they hop one.
- `feed` stamps `fedAt`; a tame cow, sheep or pig can always be fed (a horse or a wolf only when hurt, as before). Milk:
  a grown cow only; shearing: a grown sheep, tame or wild; a foal is not ridden. A young animal gives half (rounded up)
  of every stack (`youngDrops`). Hens: every grown female pheasant and turkey lays (a chick does not).
- `NAMES` / `nameOf(kind, sex, young)` / `animalName(body)`: Cow / Bull / Calf, Ewe / Ram / Lamb, Sow / Boar / Piglet,
  Mare / Stallion / Foal, Doe / Stag / Fawn, Hen Pheasant / Cock Pheasant / Chick, Hen Turkey / Tom Turkey / Poult, Wolf
  (she-wolf) / Wolf / Pup, Rabbit (doe) / Rabbit (buck) / Kit, Bear / Bear / Cub, Fish / Fish / Fry. Main's hints use them
  (`Bull · click: hunt it · feed it to tame (0/3)`, `Your Ewe · it follows the food in your hand · R with a knife:
  shear`, `Sow · …`), with their old actions; R on a pig feeds it.
- **Models**: a model's optional `male` (and the sheep's `maleAlt`, shorn) is the grown male's body: the bull (bigger,
  darker, a hump, wide horns, no udder), the ram (curled horns), the stag (antlers: the deer's old `alt`), the cock
  pheasant (the old body; the hen is drab brown with a short tail), the tom turkey (the old body with its fan; the hen
  is plainer, her tail low). `bodyVariant` gives 'body' | 'alt' | 'male' | 'maleAlt'; a young animal is drawn at its
  `size` on the female's body. Pigs: a grown boar's tusks (`pig-tusks`, one more draw call); a piglet drawn at its size.
  Horses, wolves, rabbits, the bear and fish look alike. *§69.1: the male's look is its variant's trunk or head (a ram is the
  ewe's fleece with the horned head); the young are drawn larger-headed and rounder, a fawn spotted; a tame cow, ewe, wolf
  or pig wears a tag.* `variant` 1 still marks a stag (a male deer) for the old field.

### 88.5 The save, the debug handle, the guide

- Save field **`fauna`**: `{ v: 1, z: [zone…] }`, a zone `{ q, r, t, K?, g?, w?, c?, ws?, u?: 1, t0?, a?: [record…] }`.
  `u: 1` a zone not seeded yet — or seeded and untouched since, which is the same thing: its animals are not written and
  loading seeds it again as of `t0`. A record: placed `{ k, s, b, x, y, z, w? }` or a column `{ k, s, b, q, r }`, then
  `h` (below full health), `t` / `hx` / `hz` / `tr`, `sh`, `mi`, `tp` / `tc`, `sit`, `rs` (resting until), `fd` (fed at),
  `hb` (a tame one's habitat bits), `d` (when it went to sleep, only with a timer that runs down), `sn` (when it came into
  the zone, when later than the zone's clock). The live bodies are written as records in their zones (they stay live).
  `validateFaunaJSON`: a bad zone or record is dropped with a warning; at most ZONE_MAX 256 zones of ZONE_ANIMALS_MAX 200.
  Measured: about 54 bytes an animal; a 1.5 km walk leaves ~210 zones in memory, ~110 KB; the worst case (256 zones,
  every one touched and full) ~330 KB.
- Main writes `fauna` and no longer `animals` or `pigs`; storage still reads (and validates) both, and `Fauna.load`
  moves an older save's animals and pigs into their zones exactly as they stood (a stag a male, the others a sex at
  random, all grown); they wake where they were. A save from before §88 therefore loads unchanged, and zones round it
  are seeded as anywhere else.
- Debug handle: `fauna` (the store), `zoneReport(q, r)` → `{ zone: [zq, zr], biomes, water, kinds: { kind: { N, K, f, m,
  young, able } } }`, `faunaStep(days)` (every zone in memory as if `days` game days had passed, at most 365, with
  Math.random; the clock does not move). `summon <kind> [q y r] [f|m]` (a stag is a male; without a sex, either). F3:
  `Fauna: zone 0 -1 · rabbit 7/12 · deer 3/8 · live 21 · asleep 340`.
- The guide's Animals chapter: "Animals come and go" (squares of ZONE_SIZE, the S-curve in words, WANDER_DAYS,
  WANDER_SOURCE_MIN, hunters leave breeding animals), "Male and female, young" (the features, YOUTH_DAYS, MATE_RANGE,
  FEED_RANGE), "Keeping animals" (taming livestock, a pen, food and water within FEED_RANGE, TAME_CAP); "Shy herds" no
  longer says herds appear; cattle, sheep and pigs are tamed; the table's pig row (forest, plains; tamed in 3) and fish
  (streams and ponds).
- Tests: `tests/unit/populations.test.js` (zones and their land, seeding, persistence, the live cap and hysteresis, the
  S-curve by simulation, pairs, food and water, the young, the catch-up against live growth, wanderers, the surplus,
  livestock in a pen, names and models, the save and old saves, the debug handle, the costs), and the pins of animals,
  fauna, pigs, pigRenderer, commands, physicsInterfaces and handbook tests.

## 89. The aquifer — `src/blocks.js`, `src/tiles.js`, `src/config.js`, `src/worldgen.js`, `src/waterBodies.js` (PURE), `src/fluids.js`, `src/harvest.js`, `src/explosions.js`, `src/blackholes.js`, `src/support.js`, `src/blockphysics.js`, `src/survivalControl.js`, `src/homestead.js`, `src/main.js`, `src/diagnostics.js`, `src/types.js`, `src/handbook.js`

Amends §5 (a block, two tiles), §8, §76.3 and §85.7 (world generation 6), §29 and §54 (black holes), §36 (support),
§37 (blast-proof cells), §44 and §85.2 (what cannot be dug), §45/§2.5 (the belongings heap), §73 (the guide) and §83
(Law 3's one exception, drinking, the cycle). The user: "Pools of fresh water drain and must be replenished through
underground springs or rain (to their local max)", and "for running water, we're going to have to think about an
elegant unminable underground source block". Of three designs they chose **the aquifer under springs**: a wet-rock
block that cannot be dug lies under every stream head, every natural spring and some ponds, and feeds the water above
it — full in the rains, less in the dry season, never dry; dig down to one and build a basin over it for water all year.

Until now water came only from the rain (§83.6: Law 3). The aquifer is the one other source of water, and it acts
only through the water cycle: the fluid rule (§35, §83.3) treats it as any solid block and still never makes water.

**Nobody who built this could see it.** The two tiles were looked at as software renderings, never in the game
(docs/KNOWN-ISSUES.md).

### 89.1 The block (`blocks.js`, `tiles.js`)

`AQUIFER` **173** "Aquifer" (`BLOCK_COUNT` **174**): a solid, opaque hexagonal prism of wet rock, `LAYER_OPAQUE`, sound
stone, `tiles(AQUIFER_SIDE, AQUIFER_TOP)` (the bottom is the top tile). `breakable: false`, `placeable: false`: no
item, no picker entry, no harvest rule (`BLOCK_RULES[173]` is null). It is no water block (`isWater`,
`isWaterSource` false; it waters no crop).

**Tiles** in the two ids §85 left free (`TILE_IDS` **195**; tiles.js comments normative): `AQUIFER_SIDE` 238 — dark
slate-blue rock (`0x3b4753`, cell noise 2 / 16, noise 6) with three black cracks and a thread of the spring's bright
water running from each down to the bottom edge beside a dark wet streak, white glints on it; `AQUIFER_TOP` 239 — the
same rock from above, a web of black cracks, the three biggest brimming with water. Both alpha 255.

**Nothing breaks it, in either mode** — everywhere BEDROCK is spared, the aquifer is: `isDeepRock(id)` (blocks.js) is
BEDROCK or AQUIFER.

| what | how |
|---|---|
| Survival digging | no harvest rule; `homestead.deepHint(AQUIFER)` = `AQUIFER_DEEP_HINT` `Aquifer · water rises through this rock: it cannot be dug`, shown while the dig is held (main, as for a spring) |
| Creative digging | `breakable: false` (main's Creative break returns at once, as on bedrock) |
| a blast | `explosions.BLAST_PROOF_IDS` lists it |
| a black hole (swallowing, the vortex's pull) | `blackholes.canSwallow` is false for `isDeepRock` |
| collapses | `support.isAnchorCell` and `BlockPhysics._wasAnchor`: an anchor like bedrock, also one a command set |
| the belongings heap | `survivalControl.chooseBelongingsCell` never replaces it |
| commands | `setblock` and `fill` may set it and set over it (bedrock: neither) |

### 89.2 Where it is: generation 6 (`worldgen.js`, `config.js`)

`GEN_LATEST` **6**. Generation 6 is generation 5 with aquifers, stamped last in `generateChunk`, each in place of one
block that every earlier pass left solid: against generation 5 of the same seed a chunk differs in exactly those
cells. Generations 1–5 are byte for byte what they were (aquifer.test.js pins generation 5's digests at 68227cf;
worldgenHomestead.test.js keeps 1–4's).

```js
export const POND_AQUIFER_SHARE = 1 / 3, POND_AQUIFER_SALT = 0xa91f
worldGen.aquifersIn(cq, cr) → AquiferSite[]      // { q, y, r, kind: 'stream' | 'spring' | 'pond' }; [] below generation 6
worldGen.streamHeadOf(kq, kr) → { q, r, level } | null   // the first column of the stream of spring-grid cell (kq, kr); null below 3
```
- **Under every stream head** (`streamHeadOf`: the stream's first column, where it rises): the FLOOR of the head
  column — its bed, one cell under its lowest water cell (`streamBottom`): directly under the source, or, where the
  head is a lip, under its falling water. The stream's water is not moved.
- **Under every natural spring** (§85.7, `naturalSpringOf`): the block under the SPRING.
- **Under the middle of one fresh pond in three**: the clay at H − 1 under the centre of an accepted pond that is not
  tainted and not frozen (§76.3, §8.4) and whose roll `rand3(kq, POND_AQUIFER_SALT, kr, seed ^ POND_SALT)` is below
  `POND_AQUIFER_SHARE`. Only fresh ponds are rolled for, so **a pond on an aquifer is always fresh** and every pond
  keeps the water generation 5 gave it.
- A cell two of them share (two streams rising in one column) is listed once. The list is pure in (seed, cq, cr).

Measured (seed 4242; aquifer.test.js): the 169 chunks round the origin hold 10 (6 stream heads, one a lip; 3 springs;
1 pond); the 441 round it 34. Of 174 fresh ponds over 6 400 pond-grid cells, 62 lie on an aquifer (36 %). Every stream
head's bed and every spring's footing was dirt. A chunk's aquifers cost what its streams and springs already cost
(both are remembered).

### 89.3 What it does: feeding (`waterBodies.js`)

```js
export const AQUIFER_HOUR_S = 60, AQUIFER_FLOW = { rains: 12, dry: 3 }, AQUIFER_FULL_BELOW = 0.65, AQUIFER_FLOOR = 1,
  AQUIFER_NEAR_MAX = 256
export function aquiferFlow(dryness) → number             // cell-levels a game hour
export function aquiferTarget(dryness) → 3 | 2
export function aquiferUnder(peek, q, y, r) → boolean     // the first cell under (q, y, r) that is not WATER_FALL is an AQUIFER
export function bodyFed(w, body) → boolean               // fresh, not the sea, a cell aquiferUnder
export function aquiferBasinAt(w, q, y, r) → { cells, count, tainted: false } | null
export function aquiferFeeds(w, q, y, r) → { kind: 'stream' | 'pool' | 'basin' | 'none', y, open }
export function feedStep(dt, random, w, env, aquifers) → CycleEvent[]     // kinds 'feed' and 'seep'
export function aquiferInfo(w, q, y, r, env) → AquiferInfo                // { q, y, r, feeds, cells, depth, target, fed }
export class AquiferIndex { chunks; near(w, q, r, range) → number[]; changed(q, r); clear() }
WaterCycle: + aquifers (AquiferIndex), fed, seeped; feed(dt, random, w, env) → CycleEvent[]; onBlockChange(q, y, r, prev, next)
```
`CycleWorld` gains `chunkBlocks(cq, cr) → Uint8Array | null` (a loaded chunk's blocks) and, for worlds that list
their aquifers themselves (tests), `aquifers(q, r, range) → (q, y, r) triples`. `CycleEvent.kind` adds `'feed'` and
`'seep'`.

- **The flow.** An aquifer gives `aquiferFlow(dryness)` cell-levels of water a game hour (`AQUIFER_HOUR_S` 60 s):
  `AQUIFER_FLOW.rains` **12** at the rains' dryness (`DRYNESS_RAINS` 0.3), `.dry` **3** at the dry season's (1), in a
  straight line between and no further either way (not a number: the dry season's).
- **The target.** A fed body rises to `aquiferTarget(dryness)`: **3 (full)** while the dryness is below
  `AQUIFER_FULL_BELOW` (half way, the turn of the season: 0.65), **2 (low)** from it on.
- **What an aquifer feeds** (`aquiferFeeds`): where a stream runs in its column above it (`springLevelAt(q, r) > y`),
  the stream's own cell (`open` when that cell and everything between are AIR or falling water); else the cell on it:
  a fresh source (`pool`), AIR (`basin`), anything else `none` (a tainted pool, a SPRING, earth).
- **One step** (`feedStep`), in list order, each aquifer in a loaded chunk that feeds something (not `none`, not a
  stream whose cell holds water) draws ONE `random()` `u`; with N the cells that would change, an event that adds N
  cell-levels takes `u < min(1, dt × flow / (N × AQUIFER_HOUR_S))`, so it comes on average every N / flow game hours:
  - **feed**: the body on it (`waterBodyAt`) — contained, not the sea, not running water, not under water, not cut by an
    unloaded chunk — below its target gains a level in its shallowest cells (`depthWrites(+1)`; N those cells);
  - **seep**: the dry basin on it (`aquiferBasinAt`: the connected AIR cells at that height, each on a solid block,
    every outside side solid or a source, no stream's own cell, at most `BODY_MAX_CELLS`) takes its first water, every
    cell `WATER_SHALLOW` at once (N its cells) — as a clay basin does in the rain, but in any weather and under a roof;
  - **seep**: a stream's head that someone emptied takes `WATER_SHALLOW` again (N 1): running water, held by its spring.
  The roll is drawn before any body is searched; a body is searched only when `u` is below the chance for one cell.
  Two aquifers under one body each give their flow.
- **Never below its target by the sun, never below shallow by use.** In `cycleStep` a dry event of a fed standing body
  (`bodyFed`) whose depth is at or below the target does not happen (asked only once the roll has won). In `drawWater`
  a fed body at `AQUIFER_FLOOR` (shallow) pays nothing: the gulp is drunk, the pool stays. Spilling (law 2) is not
  stopped: a fed pool with a breach runs dry, and its basin, open, takes nothing (the laws hold).
- **Streams.** A stream is not raised by the flow: it follows the rain as before (§83.6). Its head is fed: when a
  stream that is all shallow dries (`streamDryWrites`), the cells kept are those `aquiferUnder` (the head, over the
  aquifer at the floor of its column, through the falling water of a lip); a stream with none keeps the
  `STREAM_HEAD_CELLS` (3) highest as before (generations 3–5, and a stream cut by the 128-cell search before its head).
- **Fed water is fresh.** A tainted body on an aquifer is not fed (no flow, no floor, no target): it dries, is drunk
  and spills like any; once it is gone its basin takes fresh water. Nothing purifies water.
- **Natural springs** keep their draws (§85.4); the aquifer under one is why it never runs dry, and it feeds nothing
  (the SPRING is solid).
- **Where the aquifers are** (`AquiferIndex`): every AQUIFER cell of a loaded chunk, found by scanning its blocks
  (`Uint8Array.indexOf`) the first time it is asked about and remembered while the chunk keeps the same blocks array
  (a chunk loaded again or a new world is scanned again; at most 4 096 chunks remembered). `changed(q, r)` forgets the
  chunk of a column: `WaterCycle.onBlockChange` calls it when a block becomes or stops being an AQUIFER (a command).
  `WaterCycle.feed` asks `w.aquifers` when the world lists them, else `this.aquifers.near(w, w.q, w.r, CYCLE_RANGE)`.
  `clear()` clears the index too. `events` counts `fed` and `seeped` as well.

Nothing new is saved: the aquifers are generated blocks (a command-set one is an ordinary edit), and what they feed is
the blocks of the pool (a pool fed back to full prunes its edits).

### 89.4 Main and the debug handle

- `waterSecond` (§83.7) calls `aquiferSecond(dt, random, q, r, env)` after the cycle's step: `waterCycle.feed` with
  `aquiferWorld(q, r)` (`waterWorld` + `isLoadedCell`, the player's column and `chunkBlocks: world.getChunk(cq,
  cr)?.blocks ?? null`), each event written with `applyWaterWrites` (lazy). So it runs once a second in Survival, near
  the player, in the real weather's `env`, and in every `waterStep`.
- `onBlockChanged`: `waterCycle.onBlockChange(q, y, r, prev, next)` (after the refill tracker's line).
- **Debug handle** (`window.__caelancraft`, GameContext, `diagnostics.installDebugHandle`): `aquiferNear(radius)` → the
  aquifers within `radius` cells of the player (CYCLE_RANGE when not given; 0..`AQUIFER_NEAR_MAX`), nearest first, each
  `aquiferInfo` in the season now plus `distance`: `{ q, y, r, feeds, cells, depth, target, fed, distance }`; null
  without a world. `waterStep(seconds, env)` runs the feeding (it runs `waterSecond`) and its result adds `fed` and
  `seeped` (`{ seconds, dried, filled, beds, basins, fed, seeped }`).

### 89.5 The guide

The Water chapter gains a page after "Holding water": **"Where water comes from"** — rain soaks into the ground and is
held in rock, an aquifer; it comes up at springs and at stream heads, and an aquifer lies under each and under the
middle of some clear ponds; no tool and no blast can break it; a pool on one is full in the rains, low in the dry
season and never dry (the sun takes it no lower, drinking stops at shallow); every game hour an aquifer gives enough to
raise `AQUIFER_FLOW.rains` cells by a depth in the rains and `.dry` in the dry season, so a pond of seven cells gains a
depth in about 35 seconds in the rains, 2½ minutes in the dry season; a tip: build a basin over one, every wall whole,
for water all year — the best place for a homestead. handbook.test.js pins every sentence and number.

### 89.6 Totals, imports, tests

- **Totals**: `BLOCK_COUNT` 174; `TILE_IDS` 195; items, recipes, `PICKER_ORDER` unchanged; `GEN_LATEST` 6; the Water
  chapter has nine pages.
- **Imports** (leaf-ward, still acyclic): `waterBodies → … + config (CHUNK_SIZE, DAY_LENGTH_SECONDS), hex (hexLength),
  weather (DRYNESS_RAINS, DRYNESS_DRY)`; blackholes, support, blockphysics and survivalControl import `isDeepRock`.
- **Measured**: a second of the aquifers round the player a few microseconds (one `random()` an aquifer with
  something to feed; a body search only when the roll could win); the first scan of the ~50 loaded chunks within
  CYCLE_RANGE well under 10 ms, once.
- **Tests**: `tests/unit/aquifer.test.js` (the block and its tiles; unbreakable: isDeepRock, the dig rule and hint,
  Creative, blast, black hole, support, the belongings heap, commands; generation 6: generations 1–5 by digest, 6 = 5
  but for the aquifers, every stream head (lips too), every natural spring, one fresh pond in three and only fresh
  ones; the constants; what an aquifer feeds; the rolls; the flow by simulation — basins of 1, 7 and 19 cells fill in
  15 / 105 / 285 s to full in the rains and 40 / 280 / 760 s to low in the dry season, within 15 %; the seasonal
  target; the shallow floor; tainted water; basins; on the real rule a dug basin fills and holds, an open one does
  not; streams in a drought; a real generation-6 world: the index, a pond drunk and fed back, saving and loading; the
  cost; main's wiring read from the source; the debug handle), additions to `waterLaws.test.js` (60 random scenes with
  aquifers in the ground and under ponds and the aquifers' step between the edits: the rule never makes water, the
  laws hold at rest), `explosions.test.js` and `blackholes.test.js` (the aquifer survives a real blast and a real
  black hole), `harvest.test.js`, `handbook.test.js`, and the pins of BLOCK_COUNT, TILE_IDS and GEN_LATEST.

## 90. Better blocks: 32-px pictures, several of each, varied cell by cell — `src/tilesHD.js` (PURE), `src/tileVariants.js` (PURE), `src/atlas.js`, `src/mesher.js`, `src/config.js`

The user's kid asked for "better textures for all the blocks. Minor natural variations between blocks of the same type",
then "higher res too". Three changes, each on its own: a finer atlas, new pictures for the world's blocks, and the mesher
varying every cell.

### 90.1 The atlas (`config.js`, `atlas.js`, `blocks.js`)
- `ATLAS_SLOT_PX` = 32: every slot of the atlas is 32 × 32 px; `ATLAS_TILES_PER_ROW` = 32, so the atlas is
  `ATLAS_SIZE_PX` = 1024 px square with 1024 slots and `TILE_UV` = 1/32. `UV_INSET` = 1/8192 (an eighth of a texel).
  `ATLAS_TILE_PX` stays 16: the grid tiles.js, the item art and the model cutters (plant models, litter boxes, the
  Watcher's windows) draw on — they work in fractions of a tile and are unchanged.
- Slot t is tile t for t < 256 (`tileToUV(t)`, `atlas.tileOrigin(t)` take a slot). The extra pictures of the varied tiles
  take the slots from `FIRST_EXTRA_SLOT` = 256 up, packed in the order of tileVariants' table.
- `atlas.paintSlot(tile, k)` is tilesHD's picture k when it has a painter, else the 16-px tile doubled pixel for pixel
  (`tilesHD.upscale16`): every tile without a new painter looks exactly as before. `createAtlasPixels()` (PURE) paints
  every tile id in `TILE_IDS` and every extra picture; `createAtlasCanvas()` puts them on the canvas the 2D users read
  (block icons, backgrounds, the logo — all now draw a 32-px slot).
- `createAtlasTexture(canvas)` is a `DataTexture` with its OWN mip chain, `buildAtlasMips(pixels)` (PURE): `ATLAS_MIP_LEVELS`
  = 6 levels, 1024 → 32 px, the last one texel per slot. Each texel of a level is its 2 × 2 children: colour the
  alpha-weighted mean (cut-out edges keep their colour), alpha the MOST opaque child (a leaf canopy, a glass frame or a
  plant's thin parts stay solid far away instead of fading through the alpha test). Slots are powers of two, so a level
  never mixes two slots. `magFilter` Nearest (crisp up close), `minFilter` NearestMipmapLinear (no shimmer far away),
  anisotropy 1 (a wider footprint could reach the next slot). three uploads the levels with `texStorage2D(levels)`, so the
  chain ends at 32 px and is complete.

### 90.2 The pictures (`tilesHD.js`)
- `paintTileHD(tile, k)` → `Uint8ClampedArray(32·32·4)` or null (no painter). PURE and deterministic: a private
  mulberry32 seeded with `fnv1a("hd:<tile id>#<k>")`; never the world seed. The house style: a height field (soft value
  noise, Voronoi cells, boards, courses of bricks) lit from the top-left by an emboss of itself, quantised onto a short
  palette (5–7 shades) with a light 4 × 4 ordered dither — chunky pixel art with depth, not photo noise. Its comments
  are normative for the recipes.
- It paints exactly the tiles in tileVariants' table (`HD_TILES`): stone and its kin (granite, diorite, andesite, slate,
  obsidian, bedrock, clay, the aquifer), the ores, dirt, grass (top and side), snow and the snowy side, sand and red
  sand, gravel, sandstone, the three woods' planks, bark and log ends, the three leaves, cobblestone and mossy
  cobblestone, bricks, stone bricks and mossy stone bricks, the bookshelf, the 16 wools, the five storage blocks, glass,
  glowstone, honeycomb, hay, pumpkin, ice and packed ice, water and tainted water.
- Two facts of the honeycomb shape the art: a SIDE shows the middle `HEX_SIZE` (58 %) of the tile's width, so what must
  be seen (ore nuggets, rivets, glints) sits in the band x ≈ 7..25 and a block's frame is its top and bottom rows; a CAP
  shows the pointy-top hexagon inscribed in the tile, so log rings and the pumpkin's ribs follow that hexagon.
- §15's alpha rules hold: water and tainted water 178 everywhere, ice 200 everywhere, glass a clear (alpha 0) interior in
  an opaque frame, leaves 12–32 % holes (alpha 0), everything else 255. Each material keeps close to its 16-px average
  colour (tilesHD.test.js), the grass cap stays the untinted greens the biome tint multiplies, and the grass side's
  overhang is those greens under the plains tint.

### 90.3 Variants (`tileVariants.js`)
- The table `[tile, pictures (1..MAX_VARIANTS = 4), VARY_* bits]`; append only (its order fixes the extra slots).
  `tileVariants(tile)` → `{ count, mode, slots }` or null; `variantCount`, `variantSlot(tile, k)` (k wraps),
  `variantMode`, `extraSlots()`.
- `VARY_CAP`: a cap may be mirrored left-right and top-bottom (the inscribed hexagon maps onto itself). `VARY_MIRROR`: a
  side may be mirrored left-right. `VARY_SHIFT`: a side's window may slide up to `floor((0.5 − HEX_SIZE/2) · 32)` = 6
  whole pixels either way and stay inside its picture. Sides are never flipped top to bottom. Water, tainted water,
  glass, the storage blocks and the pumpkin's cap never vary; nor does any tile not in the table (devices, plants,
  furniture, mobs).
- `BLOCK_JITTER[id]`: the ± brightness of block `id` (0.015–0.06; 0 for water, glass, metal and every device). The three
  leaves (`LEAFY`) also drift their red channel by ± `LEAF_HUE_SHIFT` (0.05) × a second roll: yellower or bluer-green.
- `variantHash(q, y, r, salt)`: a well-mixed uint32 of a world cell.

### 90.4 The mesher
- For every prism cell whose block varies (`VARIES[id]`: a face with several pictures or a VARY bit, or a brightness
  roll), `buildChunkMesh` rolls per face f (side 0..5, cap 6..7) `h = variantHash(q, y, r, f + 1)` on the WORLD cell:
  picture `h % count`; mirror bit 8; a cap's flip bit 9; a side's slide `((h >>> 10) % 13) − 6` px (when its tile has
  the bit). The cell's brightness roll is `variantHash(q, y, r, 0)`: `1 + amp · ((h & 0xffff) / 32767.5 − 1)` on r, g
  and b, and for leaves the red channel also × `1 + LEAF_HUE_SHIFT · (((h >>> 16) & 0xffff) / 32767.5 − 1)`. Vertex
  colours are clamped to ≤ 1 (they stay in (0, 1]). Plants, litter and decals never vary.
- So a block keeps its look through every re-mesh, reload and neighbour change, and two cells of one block differ.
  Moving blocks (`buildCellMesh`: falling sand, toppling trees) show the roll of the scratch cell they are meshed at.
- `setCellVariation(on)` / `cellVariationEnabled()`: on by default. Off, every face shows its tile's first picture,
  unturned, at its exact colour (the mesher tests of AO, light and UV windows run with it off; chunks meshed before the
  call keep their look until re-meshed).

### 90.5 Cost
Painting the whole atlas is about 100 ms (Node, warm) at boot, the mip chain about 35 ms; the atlas texture is 1024² RGBA
(4 MB, 5.3 MB with mips). Meshing gains one hash per exposed face of a varied cell.

## 24. Test fixtures (`tests/helpers/fixtures.js`, already written)

`makeGetBlock(map, fill = AIR)` (map keyed `"q,y,r"`), `makeChunkDataGetter(chunks)` (Map keyed chunkKey → ChunkData|Chunk),
`makeChunkData()` (zeroed ChunkData), `setWorldBlock(chunks, q, y, r, id)`, `flatIsSolid(groundY)`, `flatGetBlock(groundY, id = STONE)`,
`countFaces(meshData)` (sum of `faceCount` over layers), `trivialWorldGen()` (all-AIR chunks with heights 0, biome PLAINS),
`flatWorldGen(groundY, id = STONE)`.
v0.8: `makeFakeWorld({ groundY = −1, groundId = STONE, seed, now })` — a Map-backed world with World's physics surface (peekBlock,
getBlock, setBlock(…, lazy) with edits / origins / pruning / editCount, hasChunkAtCell / hasChunkAt, hasEdit, originAt,
terrainHeightAt, isNaturalGround, onBlockChange, onChunkGenerated), a `writes` log, `unload(cq, cr)` / `load(cq, cr)` (fires
onChunkGenerated) and `put(q, y, r, id)` (terrain without an edit or hook); `attachPhysics(world, BlockPhysics, hooks?, opts?)`
forwards onBlockChange / onChunkGenerated like main.
v0.10: `tests/helpers/circuitWorld.js` — `makeCircuitWorld(opts)` (a fake world wired to a Circuits with recording ignition hooks
and a fake clock; `put`, `ticks`) and `reload(env)` (a fresh Circuits over the same world and store, settling).

## 25. Pitfall checklist (read before coding)

1. Floor/mod for negatives (see §0). `-1 % 16 === -1` in JS. `hexRound` must never return −0.
2. World positions vs cell coordinates: never `Math.floor(x)` a world coordinate to get a cell — use `worldToHex(x, z)`.
3. Chunk-edge culling reads neighbours via `getChunkData`; mesh only when all 6 HEX neighbours exist (world.js); the index-space
   corner chunks `(±1, ±1)` are not neighbours — do not wait for them and do not read them.
4. AO quad flip: diagonal joins the brighter pair; do not "fix" one order by reversing it. Cap faces are fans with a centre vertex.
5. Water top: lower ALL top vertices of a water cell with non-water above (six side quads and the top hexagon) to
   `waterSurfaceHeight`; never draw faces between two water cells except the strip of the higher surface above the lower one.
6. Leaves and glass are cutout (`alphaTest 0.5`, depth write on). Water is the only translucent layer.
7. Texture bleeding: NearestFilter both filters, no mipmaps, `UV_INSET`; cap UVs stay inside the tile because the hexagon is inscribed (`TOP_UV_SCALE`).
8. `flipY = false` ⇔ the UV assignment in §10.2 (v1 at the bottom of side quads; +z → +v on caps).
9. Colour spaces: atlas `colorSpace = SRGBColorSpace`; `Color.setRGB(r,g,b, SRGBColorSpace)` for spec colours.
10. Physical light units: no `useLegacyLights`; sun ≈ 2 at noon, hemisphere ≈ 1.4.
11. Unloading: `scene.remove` + `geometry.dispose()`; never dispose shared materials/texture.
12. Pointer lock only from a user gesture; catch promise rejections; clear key state on unlock/blur.
13. dt: clamp to `MAX_FRAME_DT`; sub-step physics; use the rAF timestamp.
14. `getBlock` returns AIR in unloaded chunks → guard physics with `world.hasChunkAt` (WORLD position).
15. Apply saved edits right after `generateChunk`, before the chunk is visible to `getBlock`.
16. Indices are `Uint32Array` with `indexCount` entries (not `faceCount * 6`); hand Three `new BufferAttribute(indices, 1)`.
17. Never bind Ctrl (`Ctrl+W` closes the tab). Sprint is double-tap W.
18. Column arrays use `lq*16 + lr`.
19. Tree validity depends only on `getColumn` — never on chunk block data.
20. `PLAYER_RADIUS < HEX_SIZE / 2` (hence `< HEX_INRADIUS`) is what lets the player through 1-cell passages and makes the 7-column
    collider exact; do not widen the player without revisiting physics. Horizontal moves must END overlap-free (refuse, never
    leave a residual) or the vertical sweep turns the residual into a snap through walls.
21. Streaming distances are HEX distances in chunk coordinates measured between chunk ORIGIN cells, so the meshed region is
    off-centre by up to one chunk footprint; the fog far must stay below `(rd − 1)` rings (`fogRangeForRenderDistance`).
22. Every block write goes through `World.setBlock` so `onBlockChange` keeps the rune store and black holes honest; never write `chunk.blocks` directly
    from gameplay code. Area commands skip RUNE_BLOCK cells and are never allowed to mint rune blocks.
23. Rune scripts use `@` for their own cell; `~` is the player. A chain fan-out is bounded by the wave rule (once per activation), not by
    the hop cap. Runner state is never persisted. Repeat/step/chain are suppressed after `stopall` until an interact/console trigger.
24. Modal states (picker, console, editor) are set BEFORE `controls.unlock()`; closing goes through `enterPlayingFromModal()`.
25. (v0.8) Physics never writes `chunk.blocks` or calls `world.setBlock` directly: rules use `ctx.write` / `ctx.writeQuiet` (lazy,
    capped, event-recorded). Read through `ctx.peek` and treat `UNLOADED` as "not there yet" (park), never as AIR.
26. (v0.8) Physics modules are PURE: no `Math.random` (use `ctx.random()`), no clocks (use `ctx.now()` / `ctx.deadline`), no audio
    or three — effects go through `ctx.sound` / `ctx.particles` / hooks. Feature modules never import blockphysics.js.
27. (v0.8) Saving never mutates the live world: build saves with `blockPhysics.exportEdits()` (a copy with fallers settled), never by
    landing entities "for real".
28. (v0.8) A switched-off feature DROPS its triggers; switching it back on must never act on what happened meanwhile.
    (v0.9: Survival is such a feature — in Creative or while dead nothing survival steps, and nothing catches up afterwards.)
29. (§41) Never trust the slot index without checking it against the slot's text (bytes + hash), never write a save as two copies (no
    room for that), never remove the legacy save before its copy reads back identical, and never let a URL (?autoplay) overwrite a
    damaged slot. Under ?nosave nothing at all is written: not the migration, not the index repair.
30. (v0.9) Survival state is frozen in Creative; never convert between the two inventories (the creative `hotbar` of block ids and
    the survival pack of item stacks never exchange anything).
31. (v0.9) Never die, switch mode or reload a world from inside a hook, a command or a rune: queue it (`pendingDeath`,
    `pendingModeSwitch`) and act at the frame's checkpoints (§49).
32. (v0.9) Compute `natural = !world.hasEdit(q, y, r)` BEFORE a Survival break or pick writes the cell: the write itself records an
    edit, and checking afterwards makes every natural drop (all flint) impossible.
33. (v0.10) Never put circuit state in block ids: a relay toggling 10 times a second would re-mesh its chunk 10 times a second.
    State lives in `CircuitStore` or in the engine and is drawn by overlays. (DESIGN-circuits §6.8 numbers these six 32–37;
    survival took 32.)
34. (v0.10) `Circuits.onBlockChange` and `BlackHoles.onBlockChange` do bookkeeping only. A write from inside them recurses into
    `World.setBlock`.
35. (v0.10) Wires never glow. Show electricity with lamps, bells and the volts readout.
36. (v0.10) There is one PointLight for flashes: share it (`setFlash` colour), and never add a renderer that adds a light without
    re-running the prewarm order.
37. (v0.10) Loading never fires anything: cells that load, and networks that span an unloaded chunk, are solved settling, with no
    edge actions (§52). Undo's look-ahead (`wouldIgnite`) settles too. The tick budget may split a settle, never drop it: relays
    are dirtied first, settling marks that wait go to the front, and igniter refires wait until no settle is under way. Loading
    queues no flames (only block changes do): neither the circuits' flame queue (a Torch) nor block physics (a Campfire; there is
    no 'ignite' reseeder, §33.4.3).
38. (v0.10) On a hex, cells on neighbouring side faces touch. Any rule or test about "the two sides" of a device must name its faces.

## 91. Avatars and the third-person view — `src/avatars.js`, `src/avatarModel.js`, `src/figureKit.js`, `src/modelKit.js`, `src/paintKit.js`, `src/avatarMotion.js`, `src/viewCamera.js` (PURE), `src/avatarRenderer.js` (three), `src/avatarMenu.js` (DOM), `src/main.js`, `src/controls.js`, `src/diagnostics.js`, `src/menus.js`, `src/handbook.js`, `src/config.js`, `index.html`, `src/styles.css`

The player has an **avatar** they can see: their own hand in first person, and their whole self from behind or from in front
(the key **V**). Three avatars to start, chosen on the title screen or in the pause menu: **Caelan**, **Brayden** and
**Annabelle**. Customisable skins and wardrobes come later: an avatar is DATA, so a new one (or a new look for one) is an
entry in `AVATARS`, not new code. The game is played by a child: everything here is cheerful, and nothing is frightening.

**The look** (docs/DESIGN-characters.md, phase 1; style A, HEX-FACETED, chosen by the user): limbs and torsos are tapered
hexagonal columns with flat facets, the head a faceted loft with a flat face plane, hair a poofy mass or a scalp cap with big
swept clumps, hands and shoes chamfered blocks — every part a closed solid over one painted 256² atlas (cloth weave, denim,
knit, seams, stitching, a face with irises and catchlights), drawn with linear filtering and mipmaps. Not boxes in pixel art.

**Unchanged (normative).** An avatar is only how the player LOOKS. Physics is the same for all of them: the one collider
(`PLAYER_HEIGHT` 1.8, `PLAYER_WIDTH` 0.56), the eye at `EYE_HEIGHT` 1.62 (`SNEAK_EYE_HEIGHT` sneaking), speeds, reach. Aiming,
the block highlight, digging, placing, striking, the R key, throws and every mob's view of the player go from the EYE along
the look, in every view mode: only the camera moves. Nothing is added to the save: the avatar and the view are the player's
own preferences, the same in every world. The ids, names, order, heights, `normalizeAvatarId`, the preferences and the
server's `avatar` field (§96) are the same as before the new look.

### 91.1 The avatars as data (`avatars.js`, PURE)

`AVATARS` (frozen, chooser order): `{ id, displayName, blurb, height, scale, body, head, hair, hands, outfit, palette }`.
`AVATAR_IDS`, `DEFAULT_AVATAR` `'caelan'`, `normalizeAvatarId(v)` (one of the ids, any case, trimmed; else null),
`avatarById(id)` (the default for an unknown id), `avatarHeight(def)` = (`head.y` + `head.h` + `hair.crown`) × `scale`
(metres; `height` equals it to within 1/32 m).

- `body` — the BUILD in metres (the model faces −Z, its feet at the origin, x to its right; it is drawn at `scale`, so the top
  of its hair is `height`): `legX` (each leg's middle), `ankle` (the leg's lower end), `leg { rx, rz, len }` (ankle to the hip
  joint), `hips { y0, y1, rx, rz }` (the seat), `torso { y0, h, rx, rz }`, `neck { y0, y1, r }`, the right `shoulder`, `elbow`
  and `wrist` at rest ([x, y, z]; the left mirrors them), `upper { rx, rz }`, `fore { rx, rz }`.
- `head` — `{ y (the chin), h, rx, rz, eyeAt, eyeX, eyeW, mouthAt, noseAt }`.
- `hair` — `{ style: 'poofy'|'silky'|'longWavy', cut, crown }`: a cut of its style (avatarModel `HAIR_CUTS`: poofy **C1**
  cloud | **C2** tousled; silky **B1** side sweep | **B2** curtain; longWavy **A1** long waves | **A2** low ponytail) and how far
  it stands over the top of the head.
- `hands` — `palm`, `fingers`, `thumb` ([w, h, d]).
- `outfit` — `kind` `'tee'|'dress'`; `top` [light, mid, dark], `trim`, `detail` `'stripe'|'pocket'|'collar'`, `sleeve` (the share
  of the upper arm it covers), `puff?` (a short sleeve standing out ×), `cuffAt?` (a long sleeve pushed up: its cuff, a share of
  the forearm from the wrist — on the model and on the first-person forearm alike; without it both forearms are bare); a tee's `bottom` [l, m, d], `fabric` `'denim'|'cloth'`, `belt`; a dress's `sash`, `skirt { y0,
  y1, r0, r1 }` (pleated, waist to hem), `socks { color, up }`; `shoes { style: 'sneaker'|'laceup'|'strap', size, colors:
  [upper, sole, flash?] }`.
- `palette` — `skin` [light, mid, dark, deep], `hair` [highlight, light, mid, dark], `eyes` [iris, deep], `brows`, `mouth`,
  `blush`, `lashes?`, `freckles?`. Colours are 0xRRGGBB, sRGB.

| avatar | height | scale | look |
|---|---|---|---|
| Caelan | 1.625 m | 0.955 | a young boy, tapered (shoulders over a narrower seat): a MILD OLIVE skin (light #ead0b0, mid #dab894; its shadows a muted olive-brown, never grey or orange), a few freckles, a dirty-blonde POOFY mop (C2: one faceted mass, never locks, taller at the front), green-blue-grey eyes; a green long-sleeved tee with a white stripe, its sleeves pushed up to a knit cuff, jeans with a belt, white sneakers with a red flash |
| Brayden | 1.781 m | 0.972 | a tall slender boy (narrow shoulders, long legs and arms): fair skin, SILKY auburn hair in a side sweep (B1: smooth panels from a parting across the brow), brown eyes; a blue tee with a pocket and short sleeves, khaki trousers, brown leather lace-ups |
| Annabelle | 1.719 m | 1.009 | a taller sturdy girl: fair skin, golden-blonde LONG WAVY hair (A1: a fringe, a framing lock each side, a curtain of six waving ribbons to mid-back), blue eyes with lashes; a rose dress with puffed sleeves, a round white collar, a sash with a bow at the back, a pleated skirt with a white hem, white socks, red strap shoes |

Brayden and Annabelle are visibly taller than Caelan; every avatar is at most `PLAYER_HEIGHT` tall.

**The preference.** `AVATAR_PREF_KEY` `'caelancraft:v2:avatar'` (localStorage; the id). `loadAvatarPref(storage)` → the
stored id, else `DEFAULT_AVATAR` (no store, an unknown id, a store that throws); `saveAvatarPref(storage, id)` stores a known
id, never throws, returns whether it did. Main passes the store the Ambience switch uses (§82): `null` under `?nosave`.

### 91.2 The models (`avatarModel.js`; the kit: `figureKit.js`, `modelKit.js`, `paintKit.js` — PURE)

> **§107 amendment:** the figures are CHISELLED BLOCKS now: every hexagonal column, faceted head, pyramid, sweep and
> card described below has a rectangular cross-section (its rings, tapers and points kept), and the triangle counts are
> §107.4's. The painted atlases, the rigs, the poses and the renderers are unchanged.

- **The kit.** `modelKit.js` makes closed, outward-wound solids in typed arrays (n-gon lofts, prisms and pyramids — six sides,
  flat facets — chamfered boxes, wedges, sweeps along a curve, transforms, merges, atlas uvs). `paintKit.js` paints RGBA
  pictures from a seed (cloth, denim, knit, skin, hair strands, stone; seams, hems, stitches; faces; §69.1: a single
  feather — quill root, lit vane, pale fringe round a rounded tip, bars — and loose overlapping rows of them, sized by
  region and seamless round a strip when asked; scales) and packs them on an atlas with gutters bled for the mipmaps. `figureKit.js` is what figures share: `Skin` (one model's atlas: rectangles asked
  for by name — a strip round a column and its caps, a box's faces, a plain picture — packed tallest first, painted once),
  `shapes(STYLES.hex)` (columns, chamfered blocks, nubs), the faceted head (`HEAD_CORNERS`, `KID_HEAD`, `headSkin` paints the
  face on its front plane, `addHead` adds a nose wedge and hex ears; each avatar may carry its own profile as
  `head.shape` — `avatars.ROUND_HEAD` for Caelan, a broad face with a wide soft jaw; `avatars.OVAL_HEAD` for Brayden, a long
  oval tapering to a narrower chin; Annabelle keeps `KID_HEAD` — and the head, the hair masses, caps and clumps are all
  laid on that profile, so `hairGaps` stays 0) and the hair (`hairMass` a mass or cap laid off the head
  so the skull never shows, `clump` a swept ribbon lying on it, `hairline`, `capYaws` (§107: was `CAP_YAWS`), `CAP_RINGS`).
- `paintAvatar(def)` → the `Skin`: the same bytes for the same entry; `AVATAR_ATLAS` **256**.
- `buildAvatarModel(def, { cut?, parts? })` → `{ id, cut, bones, rig, fp, image, tris, hairTris, texels, atlas }`. `bones`: ONE
  geometry per bone (`AVATAR_BONES`), each in its joint's frame and scaled: `hips` (the seat; a skirt), `torso` (with the
  neck, a sash and a bow), `head` (the head, nose, ears and hair), `hairBack` (long hair's back curtain or ponytail; null for
  short hair), `legL`/`legR` (the leg, a trouser cuff, the shoe — toes turned out a little), `upperL`/`upperR` (the upper arm,
  a puffed sleeve), `foreL`/`foreR` (the forearm, a pushed-up sleeve's cuff, the hand: a palm block, a finger block curled
  in, a thumb wedge). Every part is a closed solid wound outward. About 1.4k (Caelan) to 2.1k (Annabelle) triangles;
  `hairTris` at most 900. `cut` builds another cut of the same style (a cut of another style is a `RangeError`); `parts`
  keeps every part on its own (tests).
- `rig` (metres, scaled; the right side, the left mirrors x): `hipY` (the hip joints: the hips' and the torso's origin),
  `legX`, `shoulder` (from the hips), `elbow` (from the shoulder), `head` (the head's pivot, `HEAD_PIVOT` 0.12 of the head's
  height over the chin, from the hips; the back hair's too), `grip` (where a haft passes through the right fist, from the
  elbow), `lieY` (lying on its back, the hips this high: the back of the head and the shoulders on the ground, the hair
  sinking in a little, a skirt and long back hair pressed flat), `height` (the top of the hair), `scale`.
- `avatarModel(def)` builds once per definition and returns the same model after (the renderers share it);
  `restPlacements(rig)` and `restGeometry(model)` put the bones at rest (the gallery, tests); `hairGaps(def, cut?)` counts
  head corners showing through the hair (0 for every cut).

### 91.3 Motion (`avatarMotion.js`, PURE)

`new AvatarMotion()`; `step(dt, { yaw, pitch, vx, vz, onGround, sneaking?, swimming?, flying?, riding?, sleeping?, draw? })`
→ the reused `AvatarPose`; `swing()` (restarts only past the middle of a swing); `reset(yaw)` (a world loads). dt 0 changes
nothing (a paused world).

- **Walk**: the phase advances π per `AVATAR_STRIDE_M` **0.9** m walked (on the ground or swimming); the leg swing is
  `LEG_SWING` **0.6** rad × min(1, speed / WALK_SPEED) (up to `LEG_SWING_SPRINT` 0.8 at a sprint), the right leg `+legSwing`,
  the left `−legSwing`; the arms swing `ARM_SHARE` 0.75 of it against the legs. A positive swing is forward.
- **Breath** while standing: the arms a little out and the torso up by up to 5 mm (`chestLift`); the feet never move.
- **Look**: `headPitch` = the look pitch clamped to ±`AVATAR_HEAD_PITCH_MAX` **0.7**. The head turns at once; the body yaw
  eases after it at `AVATAR_BODY_TURN` **5**/s (×2 while moving faster than 0.5 m/s) and is pulled along so the head is
  never turned more than `AVATAR_HEAD_YAW_MAX` **0.9** from it (`headYaw` = look − body).
- **Swing**: `AVATAR_SWING_S` **0.3** s; the right arm reaches forward by `SWING_REACH` 1.9 × sin(π s^0.7) and turns in; the
  torso turns toward it. `fpSwing` is the swing's progress 0..1 (−1 between swings) for the first-person hand; `fpBobX`,
  `fpBobY` its bob while walking. `reachR` is the swing's alone (never negative).
- **Draw** (§100): `pose.draw` (0..1) follows `MotionInput.draw` up no faster than `DRAW_RISE_S` **1** s to full (=
  looseItems `DRAW_FULL_S`: the player's own draw is followed as it is; a remote player's pose only says "drawing", 1, and
  their arms come up at the same pace) and down in `DRAW_FALL_S` **0.15** s once it is let go — so the throw's swing, started
  on the same frame, sets out from the drawn arm instead of jumping to it. 0 asleep. The renderer turns it into the pose of
  what is drawn (§91.4).
- **Stances**, each easing in: sneaking (on the ground) leans the torso 0.5 rad forward and lowers the hips 8 cm; swimming
  (in water, not standing) tips the body forward up to 1.2 rad with flutter kicks and a stroke; flying spreads the arms a
  little; riding sits (both legs 1.3 rad forward, spread); asleep (§87) the body lies on its back (`bodyPitch` π/2).

### 91.4 The model and the first-person hand (`avatarRenderer.js`, three)

`createAvatarRenderer(scene, { avatar? })` → `{ setAvatar(id), avatarId(), setHeld(key), heldKey() (§98.4), sync(frame), group,
armGroup, prewarm(webgl, camera), dispose() }`: `avatar` (default the default one) is the figure built and shown first — the
only one built until another is asked for (another player's renderer is made with theirs, §96). One model and one hand are
shown at most.

- **Shared resources.** `avatarAssets(def)` builds an avatar's resources ONCE per definition for the page: its bones'
  geometries, its first-person hand's (`arm`, `grip`, `relaxed`), its atlas texture (sRGB, `LinearFilter` /
  `LinearMipmapLinearFilter` with mipmaps, anisotropy 4) and the model's material. `prewarm` builds every avatar's while the
  game loads (about 15–60 ms each on a desktop), so another player who joins with an avatar not yet seen, or the chooser's
  portraits, never stall a frame building one. Every renderer — the player's and each other player's (§96) — makes only
  groups and meshes over them; `dispose()` frees the renderer's own things (the first-person materials, the held items'
  geometries), never the shared ones (`disposeAvatarAssets()`, tests).
- **The model**: `avatar-<id>` (built when first shown), one mesh per bone hung from today's joints — the root at the feet
  turned by `bodyYaw`; `avatar-hips` at `hipY` (lowered by `hipDrop`; `RIDE_HIP_Y` 0.1 m over the feet on a horse; lying, `lieY`
  + `LIE_LIFT` 0.01), tipped by `bodyPitch`, with the seat (and a skirt: a dress caps the leg swing at `SKIRT_LEG_SWING` 0.42 so
  the legs stay inside it; on a horse the seat and its skirt tip forward about the waist by `SKIRT_RIDE.tip` **0.85** rad ×
  `ride` and are `SKIRT_RIDE.length` **0.72** of their length, so the skirt lies over the thighs and they leave it through the
  hem); `avatar-hip-l|r` from (±legX, 0); `avatar-torso` (lean, twist, `chestLift`); `avatar-shoulder-l|r` at the rig's
  shoulders, `avatar-elbow-l|r` under them (the right one bent `0.15 × clamp(reachR, 0, 1)` more on a reach, never less);
  `avatar-neck` at the head's pivot turned by `headYaw` and nodded by `headPitch` (less the torso's lean and twist);
  `avatar-hair-back` (long hair) at the same pivot, following the head's turn `HAIR_BACK_FOLLOW.yaw` 0.4 of the way and its nod
  only downward (0.8 of it: looking up would swing it into the back), pressed flat lying down. About 9 draw calls.
- **The draw** (§100; `pose.draw` eased in by a smoothstep, `w`): by what is in hand — `drawOf(heldKey).bow` draws as a bow,
  anything else as a throw — `DRAW_POSE[kind]` gives, in the BODY's frame (+x the model's right, −z ahead), each hand's grip
  place from its shoulder (in shares of the arm's length, shoulder to elbow plus elbow to the fist's grip), which way its elbow
  points, the torso's `twist` and the item's lie (`dir` its length from the grip, the slab's +y; `face` its +z; `cant`). Each
  arm's shoulder turn and elbow bend come from `reachArm(elbowAt, grip, target, pole, out)` (a two-bone reach: the bend that
  puts the fist at the target's distance, halved for, 0..`ELBOW_MAX` 2.5; then the turn taking the fist's way and the elbow's
  side to the target's and the pole's), the target and pole carried into the twisted torso's frame; the shoulder is slerped
  from the walk/swing pose toward it by `w`, the elbow mixed by `w`, and the held item (`avatar-held`) turned from its rest in
  the fist toward the drawn lie by `w`. **A throw** (twist −0.35): the right fist cocked by the ear (0.06, 0.36, 0.12) with its
  elbow out to the side, the left arm pointing ahead, the spear or dart level over the shoulder pointing ahead. **A bow**
  (twist 0.7, side-on; held in the right hand as every item is): the right arm straight ahead (−0.12, 0.04, −0.95) holding it
  upright, its string toward the archer; the left hand drawn back to the chin (0.22, 0.15, −0.3) with its elbow up and out.
  Let go, the throw's swing (main: `avatarSwing`, not for a bow) carries the arm through from there as the draw falls in
  `DRAW_FALL_S`: no joint turns more than about 0.4 rad a frame at 60 fps.
- **Its light**: one `MeshLambertMaterial` per avatar (program key `AVATAR_PROGRAM` 'caelancraft-avatar') lit like every
  object — `patchObjectShader` (§62), so it darkens in a cave and a torch or a fire lights it — plus a WARM FILL
  (`patchAvatarShader`): after three's light accumulation, `AVATAR_FILL.strength` **0.14** × the luminance of the light
  reaching the cell (the hemisphere light's mean of sky and ground, the sun's or moon's light, both × `caelSky`, and the block
  light and floor of `caelExtra`) comes back in `AVATAR_FILL.color` (1, 0.82, 0.62) through the albedo, so a facet turned
  from the sun stays warm, never grey. It is in proportion to the light — no emissive, no glow: at night and in a cave it
  fades with everything else.
- **The first-person hand** (`avatar-arm-<id>`, built the first time the hand is shown or prewarmed; never for another
  player): in CAMERA space, `FP_HAND` (avatarModel.js) holds every tunable: the fist (`grip` (0.25, −0.19, −0.5) m, low at the
  right of the view, clear of the hotbar), the forearm's way back toward the elbow (`arm`, out to the right more than at the
  eye, so the wrist and the cuff show), the back of the hand (`back`), the wrist's tip of the fist forward (`deviate` −1.1 rad
  holding something, `deviateEmpty` −0.6 with nothing), `handScale` 1, the held tool (`toolTurn` 0.85 about the haft toward
  the eye, `toolScale` 0.55 — smaller than the model's), a held lump (`lumpAt`, `lumpScale` 0.45), the chop (`forearm` 0.25:
  the elbow; `swingArm` −0.5, `swingIn` 0.3, `swingWrist` −0.5, `swingPush` 0.05), `bob` 1, the draw (`drawThrow`,
  `drawBow`, below) and `touchGap` 0.1 (below). Two meshes over the avatar's own atlas: `avatar-fp-arm-<id>` — the forearm,
  dressed as the model's: skin to `outfit.cuffAt` and the pushed-up sleeve's cloth past it with its knit cuff ring there
  (Caelan); all skin under a short sleeve, which ends on the upper arm, out of the view (Brayden, Annabelle) — and
  `avatar-fp-hand-<id>` in the wrist's frame (`avatar-fp-wrist`): a palm, four fingers of three hex segments and a two-segment
  thumb, CURLED round the haft when something is held (`fp.grip`), loosely open when nothing is (`fp.relaxed`). About 440
  triangles.
- **The chop**: `fpStroke(fpSwing)` = sin(π · fpSwing^0.6) (0 between swings: fast down, slower back); `fpHandFrame(stroke,
  empty, draw?, bow?)` → `{ arm, hand, wrist }`: the forearm turns about the elbow by `swingArm` × stroke and pushes ahead a
  little, the wrist bends by `deviate` + `swingWrist` × stroke — the wrist leads (the haft turns further than the forearm), the
  fist moves less than 10 cm: visible but quiet. The walk's bob (`fpBobX`, `fpBobY` × `FP_HAND.bob`) moves the whole hand in
  camera space.
- **The draw in first person** (§100, `pose.draw`, by the held item's kind as on the model): the forearm's frame is blended
  (`blendFrames`: slerp, the origin along a line) from the rest-and-chop frame toward `fpDrawnArm(bow)` by a smoothstep of
  the draw, the wrist's chop bend fading with it; nothing changes with an empty hand. `fpDrawnItem(bow)` is where the held
  slab lies at a full draw and `fpDrawnArm` the forearm that puts it there (the wrist bent as at rest, the slab in the hand as
  `fp.tool` places it). A throw: the fist up and back toward the eye at `drawThrow.grip` (0.23, −0.09, −0.36), the point toward
  `drawThrow.aim` (−0.1, 0.45, −1.5) — ahead and above the crosshair, so its length shows — its picture to the eye. A bow: the
  fist at `drawBow.grip` (0.15, −0.1, −0.4), the bow held up before the eye, its limbs in the view's plane canted `drawBow.cant`
  0.5 rad (the top leaning right, as it lies in the hand at rest: it turns up the short way and is never seen edge-on), its
  string toward the eye, the picture turned `drawBow.turn` 1.2 rad from edge-on. Both keep the forearm leaving the view at the
  lower right.
- **On a tablet** (§95): `sync`'s `fpClear` `{ left, top }` (the right cluster of buttons' left and top edges in NDC; main gives
  it in touch mode from `touchClusterRect`) moves the whole hand along the camera's x by `fpClearShift(clear, aspect, fov)`:
  0 when the fist at rest is already `touchGap` (NDC) left of the cluster or above it, else the move that puts it there — so the
  fist and the tool stay clear of the glass buttons in landscape and in portrait (the forearm still runs under them to the
  corner).
- **Its light and depth**: its material (program key `FP_ARM_PROGRAM` 'caelancraft-avatar-arm') is the model's (the light
  volume, the warm fill) with the light read from the light volume at the EYE (`caelArmEye`) and `gl_Position.z = mix(−w, z,
  FP_DEPTH 0.02)`: its depth squeezed to the front of the range — always in front of the world, never clipped by a block,
  still hiding its own far side. `renderOrder` `FP_RENDER_ORDER` 10, never frustum-culled. It adds no light: it is prewarmed
  with the others (§72).
- `sync({ x, y, z, pose, showModel, showArm, camera?, eyeX?, eyeY?, eyeZ?, fpClear? })`; `prewarm` builds every avatar's
  shared resources and the current avatar's model and hand (with the held item's meshes) and compiles their programs
  (`compileHidden`).
- **Portraits**: `renderAvatarPortraits(webgl, { size = PORTRAIT.size 192, ids })` → `{ [id]: { width, height, data } }` (RGBA,
  sRGB, not premultiplied, row 0 at the top): each avatar drawn once by the game's renderer — head and shoulders, turned
  `PORTRAIT.turn` 0.38, lit by a warm sun from the front and a soft sky — into a render target twice the size above the world
  (the light volume reads open sky there), on a clear background, averaged down 2 × 2 and made sRGB; the renderer's target and
  clear colour are put back.

### 91.5 The view modes and the camera (`viewCamera.js`, PURE; main)

- `VIEW_MODES` `['first', 'behind', 'front']`; **V** (`KeyV`, in `GAME_KEYS`) while playing switches to `nextViewMode`: first
  person → third person behind → third person in front (looking back at the avatar's face) → first person, with a toast
  (`VIEW_LABELS`: "First person view", "Third person view", "Front view"). The pause menu's View button does the same.
  `normalizeViewMode` takes the three names in any case and `'third'` for behind.
- **The preference**: `VIEW_PREF_KEY` `'caelancraft:v2:view'`; `loadViewPref` → `'first'` when absent or unreadable;
  `saveViewPref` removes the key for first person. Same store as the avatar.
- **The boom** (third person): from the eye along `boomDirection` (behind: −look; front: +look), `VIEW_BOOM_LENGTH` **4**.
  `boomLength(getBlock, eye, yaw, pitch, mode)` casts five rays with `raycastHex` (§11) against `blocksCamera` (solid OR
  opaque cells): one to the camera point, four to the corners of a square `VIEW_BOOM_SPREAD` **0.2** round it (across the
  boom, along the camera's level right and its up), each reaching `VIEW_BOOM_MARGIN` **0.2** beyond it; the boom is the
  nearest hit (as a share of the boom) less the margin, never below 0 — so the near plane never cuts into a block, beside
  the camera as well as behind it. `easeBoom(current, target, dt)`: shorter at once (the camera never passes through a
  block), longer by easing at `VIEW_BOOM_EASE` **5**/s. Switching to behind starts the boom at 0, so it slides out.
- `cameraPose(eye, yaw, pitch, mode, boom)`: first person at the eye along the look; behind at eye − look × boom, looking
  along the look; in front at eye + look × boom, looking back (yaw + π, −pitch). Main adds the camera shake and the black
  holes' camera effects to it as before.
- **What is drawn**: first person — the hand (not while dead or asleep), no model; third person — the model when the boom is
  at least `VIEW_BOOM_HIDE` **0.7** (else the camera would be in its head), no hand; neither while dead. The crosshair shows
  in first person and behind, never in front. The underwater fog and tint follow the CAMERA: in third person they come
  from the camera's own cell (`physics.isUnderSurface`), in first person from the eye as before.

### 91.6 Choosing (`avatarMenu.js`, DOM; `index.html`, `styles.css`)

- `#btn-avatar-title` (the title screen, a text `.hex-button` at the right end of the Survival Guide button's line, out of
  the flow so the title column is no taller) and `#btn-avatar-pause` (the pause menu's "You" row `#pause-you`, after Back to
  Game, with `#btn-view`) open the chooser; both say "Avatar: <name>" (`avatarButtonLabel`); `#btn-view` says
  "View: First person | Third person | Front".
- `#avatar-chooser` (z 32 like the Guide; `.over-title` 55 over the title screen; the screens under it `inert`): "Who do you
  want to be?", one `.av-card` per avatar — a button (`role="radio"`, `aria-checked`) on a plain ROUNDED SQUARE (never a
  hexagon), with its portrait (a `canvas.av-portrait` at `PORTRAIT_PX` 120 CSS px, smoothly scaled), the name and the blurb;
  the chosen one lit in honey. A click or Enter / Space chooses; ← → (↑ ↓) choose the next card; Done, Esc or a click on the
  backdrop closes it and gives the focus back. `createAvatarMenu(doc, { current, onChoose, onView, viewLabel, portrait })` →
  `{ open, close, isOpen, current, setCurrent, setView, handleKey, dispose }`; `onChoose(id)` only for a change: main stores
  it and swaps the model at once (under the pause menu too). `portrait(id)` → a picture (`{ width, height, data }`) or null,
  asked for each card when the chooser is first built (main: `renderAvatarPortraits` with the game's renderer, once, at the
  first opening); none, or one that throws, leaves the card's plain sky background.
- The controls sheet's last row is `F3 · M · V` "Debug overlay · mute / unmute · first / third person view" (still 17 rows,
  still two that wrap); the Survival Guide's Controls chapter lists V.

### 91.7 Main's wiring and the screenshot aids

- `renderFrame`: `viewCamera` (the pose from the boom) → `renderer.setCamera` → `setFov` → `drawAvatar` (the motion steps only
  while the world runs, `live`). The hand chops and the model's arm swings (`avatarSwing`) on a Creative break press or
  repeat, a control operated, a block placed (both modes), a strike (Survival), each dig tick, and a throw (a drawn spear or
  dart too; a bow's shot is let down, not swung). `avatarMotion.reset(yaw)` when a world loads. In touch mode `drawAvatar`
  gives the renderer `fpClear` from `touchClusterRect(innerWidth, innerHeight)` (worked out again when the size changes).
- URL (diagnostics `parseParams`): `?view=first|third|front` and `?avatar=caelan|brayden|annabelle` set the view and the
  avatar for this visit (not stored); `?ui=avatars` opens the chooser over the title screen, or with `?autoplay` over the
  pause menu once the world is loaded; `?hold=<item>` (`readHoldParam`: an item that is not a block, any case, an old key
  under its new name; else null) puts that item in the selected hotbar slot once a world has loaded in Creative (as `give`
  does, without its toast) — the first-person hand and the model hold it (screenshots).
- The debug handle (`window.__caelancraft`): `getView()`, `setView(mode)`, `getBoom()`, `getAvatar()`, `setAvatar(id)`,
  `avatarSwing()` (nothing stored).
- **Tests**: `tests/unit/avatars.test.js` (the data, the picks, Caelan's mild olive, the heights, the builds, the preference),
  `tests/unit/avatarModel.test.js` (every part closed and wound outward, one geometry per bone, budgets, heights, the rig,
  the atlas's determinism, the shared build, the hair cuts and their gaps, long hair; the first-person hand: `FP_HAND`, the
  cuff on screen, the forearm dressed as the model's, the chop, the draw (a bow up and never edge-on, a throw cocked), the
  tablet's clearance at 4:3, 3:4 and other iPad sizes, its parts, the tool and the lump at the fist),
  `tests/unit/viewCamera.test.js` (the modes and their key, the params with `?hold`, the view preference, the boom, the camera
  pose; the motion, the draw's pace in and out), and `tests/unit/avatarRenderer.test.js` (the bones and their joints, height
  and facing, the skirt walking and on a horse, lying down, the back hair, shared resources between renderers, the atlas's
  filtering and the warm fill, the hand's placement, chop, bob, draw, tablet move, grip and shader, the held item at the grip
  in both, prewarm building every avatar, the draw on the model (a bow, a throw, the release with no jump, the elbows,
  `reachArm`), the other players' models and their draw, the portraits on a fake renderer, the chooser on a fake DOM from
  index.html). `tests/unit/pilotModels.test.js` keeps the art pilot's other models.

## 93. Bricks: a rectangular lattice over the honeycomb — `src/bricks.js` (PURE), `src/brickmesher.js` (PURE), `src/world.js`, `src/chunk.js`, `src/blocks.js`, `src/fluids.js`, `src/waterBodies.js`, `src/blockphysics.js`, `src/mesher.js`, `src/physics.js`, `src/renderer.js`, `src/harvest.js`, `src/storage.js`, `src/main.js`, `src/controls.js`, `src/config.js`, `src/diagnostics.js`

The world stays a honeycomb: terrain and raw resources are hexagonal prisms. BUILDING MATERIALS are laid as **bricks** on a
second, rectangular lattice fixed to the hexes, so walls run straight along X and along Z and meet at right angles. A brick
is 1 wide, `BRICK_DEPTH` = `HEX_SIZE` = 1/√3 deep (half a hex's point-to-point height) and 1 tall, on the hexes' layers.

**Unchanged (normative).** Hex storage, generation, the hex mesher's prisms, the hex raycast, mobs, support, falling blocks
and every system that reads `world.getBlock` keep their code: they meet brickwork through its SHADOW in the hex cells
(§93.3). Only rendering, aiming and the player read the bricks exactly; water reads the shadows piece by piece (§93.9). A
world with no bricks behaves, meshes and saves exactly as before.

### 93.1 Geometry (`bricks.js`)

- Brick (i, y, n) fills x ∈ [i, i + 1), z ∈ [n·s, (n + 1)·s), y ∈ [y, y + 1) (s = BRICK_DEPTH). `worldToBrick(x, z)`,
  `brickOrigin(i, n)`.
- **The shifted layout.** Horizontal seams run through an even row's top point, centre and bottom point, and along an odd
  row's vertical faces; vertical seams run through even rows' centres and along odd rows' E and W faces. The pattern repeats
  every 3 brick rows = 2 hex rows; 24 brick rows are 16 hex rows exactly.
- **Pieces.** A brick covers exactly ONE piece of each hex it touches. An even row's hex is cut through its centre both ways
  into quarters `PIECE_NW` 1, `PIECE_NE` 2, `PIECE_SW` 4, `PIECE_SE` 8; an odd row's into `PIECE_TOP` 1 (the top point),
  `PIECE_MID` 2 (between the vertical faces) and `PIECE_BOT` 4. `fullPieceMask(r)` 15 / 7; `facePieces(r, j)` the pieces
  side face j meets (an even row's E face: NE | SE; an odd row's E face: MID; its NE and NW faces: TOP …).
- `hexesOfBrick(i, n)`, with m = ⌊n / 3⌋, t = n − 3m: t = 1 → MID of (i − m, 2m + 1) alone; t = 0 → SE of (i − m, 2m), SW
  of (i + 1 − m, 2m), TOP of (i − m, 2m + 1); t = 2 → NE of (i − m − 1, 2m + 2), NW of (i − m, 2m + 2), BOT of
  (i − m, 2m + 1). Each entry is [q, r, piece]. `bricksOfHex(q, r)` is the inverse: four bricks over an even row's hex, three
  over an odd row's.
- Faces in cube order: `BRICK_FACE_NORMALS` / `_DIRS` / `_OPPOSITE` (0 +X, 1 −X, 2 +Y, 3 −Y, 4 +Z, 5 −Z),
  `BRICK_FACE_TOP` 2, `BRICK_FACE_BOTTOM` 3; `BRICK_FACE_SHADE` is the hex FACE_SHADE rule applied to those normals.

### 93.2 Storage (`BrickGrid`)

`world.bricks`: chunks of `BRICK_CHUNK_I` 16 × `BRICK_CHUNK_N` 24 bricks × WORLD_HEIGHT, key `"ci,cn"`,
`brickLocalIndex(li, y, ln)` = (li·24 + ln)·128 + y. `getBlock(i, y, n)` (AIR where none; an arrow property with a
one-chunk cache, safe to hand around), `setBlock` (dirties the chunk and the neighbours it borders), `pruneEmpty()`,
`list()` (sorted by key), `export()` → `{ "ci,cn": [localIndex, id, …] }`, `load(json)`. `brickChunksOfHexChunk(cq, cr)`:
the brick chunks that can touch hex chunk (cq, cr).

### 93.3 Shadows in the hex world

- `chunk.cover` (null until a brick touches the chunk): per hex cell, its pieces under a brick (the low 4 bits) and under an
  OPAQUE brick (the high 4). `world.coverAt(q, y, r)`.
- A hex cell a brick touches holds a DERIVED id — never an edit, never saved, placed, broken, targeted or drawn by the hex
  mesher (`isBrickShadow` is true of all three): **BRICK_FILL** 175 when every piece is under an opaque brick (solid,
  opaque); **BRICK_GAP** 176 when the rest of it is ONE open space (`holdsWater`: not two pieces that meet at a point only —
  an even row's NW + SE or NE + SW, an odd row's TOP + BOT); **BRICK_SHADOW** 174 otherwise. All three are solid and the
  last two see-through. A gap may hold water instead (§93.9). `BLOCK_COUNT` **177**.
- `world.setBrick(i, y, n, id)` (AIR removes) stores it and re-derives each hex it touches: a cell left with no piece covered
  that holds a shadow becomes AIR; a liquid displaced is first recorded as an edit to AIR (so a reload agrees); a solid hex is
  never overwritten. A change of a cell's pieces re-meshes round it and fires `world.onCoverChange(q, y, r)`. A generated
  chunk gets its shadows from the bricks after its edits and before it is lit.
- `setBlock` and loaded `importEdits` never write over BRICK_SHADOW or BRICK_FILL and never write a shadow id where no
  brick is. Into a gap, or a gap holding water, they write water only — or AIR, which stores the gap again; the edit they
  record says AIR wherever the cell holds a gap.

### 93.4 The brick mesher (`brickmesher.js`)

`buildBrickMesh(chunk, { getBrick, getHex, lightAt })` → `{ opaque, cutout, translucent }` in the hex mesher's MeshData
(positions local to (16·ci, 0, 24·cn·s); 2 light bytes a vertex). A face is culled against a neighbour brick by
`shouldRenderFace`; with no brick there, when every hex the neighbouring brick cell touches is opaque natural ground; and
below y 0. Faces 0.577 wide crop their tile's middle as hex side faces do. AO samples opaque bricks (with no brick, opaque
ground at the cell's centre); light comes from the hex light field just off the face. `world.update()` meshes the dirty brick
chunks whose centre lies in a meshed hex chunk (`onBrickMesh` / `onBrickUnload`, the renderer's `setBrickMesh` /
`removeBrickMesh`); every hex re-mesh dirties the brick chunks round it, so bricks follow the light.

### 93.5 Aiming, placing, digging

- `raycastBricks(getBrick, ox, oy, oz, dx, dy, dz, maxDistance, isHit)` (Amanatides–Woo on 1 × 1 × s cells) → `{ layer: 'brick', i, y,
  n, face, nx, ny, nz, distance, px, py, pz, blockId }`. The nearer of the brick and the hex hit is the target; a mob or a lit
  keg nearer than both wins as before. The renderer outlines a brick with a box 1 × 1 × s.
- `world.brickBlocker(i, y, n)` → `'height'` | `'brick'` (one is there) | `'unloaded'` | `'blocked'` (a hex it touches holds
  anything but AIR, a liquid or brickwork) | null.
- A brick is laid across the targeted brick face, or just outside the targeted hex face; against a hex SIDE a blocked brick
  is raised one layer when that one is free (a brick laid against a slope sits on the higher ground); else "Bricks need
  clear ground: dig it out first". Never inside the player or a mob.
- Building materials (`BRICK_MATERIAL_IDS`: the planks, cobblestone, the bricks, glass, the bookshelf, every wool, the metal
  and gem blocks, honeycomb, hay) are only ever bricks: the player lays them as bricks in both modes, and no block type is
  laid both as a hex and as a brick (there is no switch). A hex may be placed against a brick face. Amending §26, no
  command or rune sets one in a hex either: `setblock`, `fill`, `hexfill` and `hexring` take their block through
  `resolveHexBlock`, which refuses one with "‹Name› is a building material: it is only ever laid as bricks, never set in a
  hex"; `give` still hands one out (it is laid as a brick from the hotbar), and `blocks` marks them "· bricks only". (A
  building-material hex in an older save stays as it is until it is broken.)
- A brick is dug in Survival by its block's harvest rule (time, tool, drops, which fly from the hit point); Creative breaks
  it at once; pick takes its block.

### 93.6 The player

`stepPlayer(p, input, getBlock, dt, getBrick)` and `displaceBody(…, getBrick)`: given `getBrick` (main: `world.bricks.getBlock`;
a body pushed by bodies.js uses its own `p.brickLookup`) the body collides with bricks exactly — a circle against
rectangles sideways, tops and bottoms vertically — and passes through the shadows. Without it (every mob) the shadows are
solid hexes: mobs stop up to half a cell short of a brick wall.

### 93.7 Materials and terraforming (Survival)

- Raw natural blocks (`RAW_HEX_IDS`: the stone kinds, grass, logs, leaves, ores, sandstone, ice, glowstone, pumpkins) are
  never placed in Survival: "‹Name› is raw: work it into building materials first". Stone breaks into rocks with a flint pick
  or better, and into 1–2 STONE BRICKS with a copper (tier 3) or better HAMMER, hardness 32 (§99; 4.0 before it) (`harvest` `alt`: a second tool
  with its own time and drops; `canHarvest`, `breakSeconds` and `rollDrops` take whichever rule the tool satisfies).
- Loose ground (`TERRAFORM_IDS`: dirt, sand, gravel, snow block, clay, red sand) is placed as hexes, at most
  `TERRAFORM_MAX_RISE` **3** layers above the column's generated surface ("Loose ‹name› will not heap any higher here"):
  berms and ditch spoil, never mountains. Digging has no such limit.
- Everything else (stations, containers, fire, furniture, snares, circuit parts, plants) is placed as hexes in both modes.

### 93.8 Saves

An optional `bricks` field right after `edits`: `BrickGrid.export()`, written only when there is a brick (a world without
bricks serialises exactly as before). `normalizeBricksJSON(raw)` → `{ bricks, warnings }` drops bad keys, indices and ids
(deserializeSave adds its warnings). The bricks load before the first chunk is generated.

### 93.9 Water in brickwork

Water sees brickwork piece by piece, so it stands against a brick wall where the wall is, runs along a channel one brick
wide, and leaks through a hole one brick wide.

- **Where water may stand.** In a BRICK_GAP (§93.3), never in a BRICK_SHADOW or BRICK_FILL. To the water rule a gap is AIR
  (`WATER_RULE_IDS` includes it): water flows, falls and stands in it, and the cell then holds the water's own id while its
  pieces stay in `chunk.cover`; AIR written there stores the gap again. A brick set in water keeps it when the rest of the
  cell is one space, else displaces it (an edit to AIR).
- **Where water crosses.** Between two side neighbours only where an open piece meets the shared face on BOTH sides
  (`waterCrossesFace(a, rA, j, b, rB)`: a brick that spans a face covers both sides of it at once, so the sides disagree
  only on an odd row's E and W faces, the seams between middle bricks); between two layers of a column only where their open
  pieces overlap (`waterCrossesLayer`). Every read of a neighbour by fluids.js goes through `waterSide` / `waterBelow` /
  `waterAbove` (`waterPieces` gives a cell's own pieces): they return **BRICK_FILL** — a wall — across a closed face, AIR for
  a gap. `waterBodyAt(peek, q, y, r, springAt, cover)` and `waterSourceOf(getBlock, q, y, r, first, cover)` take `cover`
  (`world.coverAt`; null: no bricks) and join cells, count a pool as contained and trace water only across open faces;
  waterBodies.js passes its world's `cover`. Fluids reads `world.coverAt` only while the world has a brick.
- **A pool reaches into the gaps beside it** (`_intoGaps`, on a source's update, after law 1 and joined vessels): a cell
  under bricks across an open face, dry or holding flowing water, over a floor, is taken into the body — the body's water is
  spread over its cells and those (`_distribute`: not a level lost or made; the sea fills them). So a pool against a brick
  wall stays contained (§83 law 2), at a depth that pays for the gaps (a small pool may stand a level lower, or at two depths
  a level apart). A gap that also opens on to anything else leaves the body standing open: it spills, and a hole in
  brickwork drains a pool like a dug channel. Running water (a spring's) does not reach in: flowing water fills the gaps
  beside it by the flow rule.
- **Waking.** `world.onCoverChange` → `BlockPhysics.onCoverChange(q, y, r)` (main wires it) queues the water round the cell
  (a face may have opened or closed without the id changing); the scheduler queues gaps like AIR.
- **Drawing** (`mesher.js`, a third padded volume of the chunks' `cover`): water in a cell under bricks draws its cap and
  floor over its open pieces only (a fan per piece, the cap texture laid as on the whole hexagon) — and no cap where a
  brick's floor lies on the surface, no floor on a brick's top; a side only across an open face, cut to its half when only
  one of an even row's two quarters meets it; none toward a BRICK_SHADOW. In a BRICK_SHADOW each open piece that meets water
  beyond an open face is drawn full of that water, to the highest such surface (`waterTopY`), unless water goes on above it
  or a brick lies on it: the points brickwork splits off still meet the surface at the wall.

### 93.10 Debug handle

`getBrick(x, y, z)` / `setBrick(x, y, z, id)` at WORLD positions (the brick containing the point; setBrick checks
`brickBlocker`, AIR removes).

## 94. The Lab, the Work Stump's flint, the Making search and the build tree — `src/crafting.js`, `src/buildTree.js` (PURE), `src/packUI.js`, `src/blocks.js`, `src/tiles.js`, `src/survivalControl.js`, `src/pickerModel.js`, `src/harvest.js`, `src/purpose.js`, `src/handbook.js`, `src/main.js`, `src/diagnostics.js`, `src/styles.css`; §94.4a–b, §94.5a: `src/survival.js`, `src/storage.js`, `src/types.js`

Amends §47, §50, §67 and DESIGN-circuits §8.2. The workplaces now read as a road: hands, Work Stump, Kiln, Bloomery, Forge,
Workbench and a new **Lab**, and the Making panel shows the road itself.

### 94.1 Recipes move

- **The flint tools are knapped at the Work Stump**: flint_knife, flint_axe, flint_pick, flint_shovel and flint_spear are
  `stump` recipes (inputs, tools and times unchanged). The stump needs no flint (a log and a stone axe), so it now comes
  before them. The darts (flint_dart, fletched_dart) stay at hand.
- **The simple circuit parts move to the Workbench**: terminal_board, voltaic_battery, knife_switch, push_button
  (unchanged otherwise). The consumables stay early: powder_fuse, torch and the three braided wires at hand; copper_wire,
  black_powder, iron_filings and the powder_keg at the stump; the filament_lamp at the bloomery.
- **The devices move to the Lab**: relay, selenium_panel, igniter, clockwork_timer, electric_bell, blasting_machine,
  spark_transmitter, coherer_receiver (unchanged otherwise).
- **The Lab** is made at the Workbench: 3 glass + 2 steel_bar + 3 bronze_ingot + 6 copper_wire + voltaic_battery + 5
  #planks, hammer 5, 30 s.
- 124 recipes: hand 43, stump 24, kiln 24, bloomery 5, forge 15, workbench 5, lab 8. `STATION_IDS` (… 'workbench',
  **'lab'**), `STATION_BLOCKS.lab` LAB, `STATION_NAMES.lab` "Lab".
- **A stone strikes flint; a hafted tool takes cord.** The tier-1 hammer is the **Hammerstone** (`hammerstone`, "Hammerstone",
  hammer tier 1, durability 60, power 1): one rock, by hand, 1 s, no tool — a plain cobble with a pale strike scar. It is
  what every `hammer 1` need names ("hammerstone or better", "Hammerstone+"). There is no Stone Hammer any more:
  `ITEM_ALIASES` reads the §64 key `stone_hammer` as `hammerstone` (the §64 alias the other way is withdrawn). The **Stone
  Axe** is 2 rock + stick + cord, hammer 1, 4 s. Every hafted stone and flint tool takes a stick and cord (the flint
  tools as before; the fire drill too), and so do the darts: flint_dart is flint + stick + cord, fletched_dart flint +
  stick + 2 feather + cord.
- The handbook follows: the first-day kit (§7.5) is cord ×6, the Hammerstone, the Stone Axe, the Work Stump, the three flint
  tools, the fire drill and a campfire — 9 rock, 4 flint, 13 fibre, 9 sticks and a log, 34 s of making; its bullets pick
  the hammerstone, twist cord and haft the axe, then shape the stump before knapping; the workplaces chapter has a Lab
  section and table, and `ELEMENTARY_PARTS` are the Workbench's.

### 94.2 The Lab block

**LAB 177** (`lab`, "Lab", appended; **BLOCK_COUNT 178**): a solid wood-sounding prism, tiles **105 `lab_side`** (a pale
scrubbed bench top over a dark cabinet with three glass-fronted doors, jars of green, amber and blue behind them) and
**106 `lab_top`** (a scrubbed board with a round-bottomed flask, a rack of three test tubes, a battery jar and a coil of
copper wire), bottom OAK_PLANKS (TILE_IDS 197). A station everywhere the others are: `isStation`, the crafting tables,
survivalControl `STATION_OF_BLOCK` / `STATION_TABS` and packUI `STATION_TABS` (tab "Lab"), the picker's Workplaces family
and PICKER_ORDER (after the Workbench; 120 entries), harvest (axe tier 1, 3.0 s, drops itself), purpose ("Workplace: the
advanced electrical devices."; the Workbench's line now names its parts and the Lab).

### 94.3 The Making search (and two columns)

The recipe list is always two columns of cards (`repeat(2, minmax(0, 1fr))`): Making keeps room for two (`.pack-right` at
least 436 px; on a narrower screen it wraps under the pack instead of narrowing to one column), and the pack's key hint
wraps under the hotbar strip so the two sides fit side by side from a 1024 px window up.


A search box in the Making heading (`.making-search`). The list shows the recipes of the tab whose search text holds every
word typed, in any order and case: `recipeSearchText(r)` — the output's name and key, every input's label and name (a
tag's members too), the tools' labels, the workplace's name and the purpose line; `searchRecipes(recipes, query)` (an empty
query keeps all). Typing into an empty box sends the tab back to All (`onTab('all')`); a tab clicked while searching
narrows the result. Keys typed into the box never reach the screen (E is a letter there); Esc empties a non-empty box,
and on an empty one closes the pack as ever. With nothing found: "Nothing here matches “…”". The search text lives in the
screen, not the view; `setQuery(text)` sets it.

### 94.4 The build tree (`buildTree.js`, PURE)

`buildTreeModel()` → `{ nodes, byId, edges }`: one COLUMN per workplace in `TREE_STATIONS` order (stump, kiln, bloomery,
forge, workbench, lab), headed by the workplace (lane 'place', id `@station`), and two LANES under it (`TREE_LANES`):
**gather** (raw materials) and **build** (what is made on the way). Starting from each workplace's own recipe, every input
and tool is followed down (a tool need becomes `toolItemFor(type, tier)`: the lowest tool of that type good enough), and
each item is placed in the column of the FIRST workplace that needs it, so a column is exactly what it takes to set up its
workplace; an item is never placed twice (later uses are edges back). **A workplace is never an edge or a level**: where a
thing is made is its `station` (shown as colour, §94.5), and a workplace's own recipe is its `needs` (`[{ id, n }]`, n 0
for a tool) — no edge touches an `@station` node.

- A **raw** item has no recipe (`makerOf(k)`: the first recipe making it), or lies about to be picked up with R (sticks,
  rocks: gathered though the stump can split sticks). `gatherOf(k)` says how: "picked up" (PICKABLE), "by hand" or "with
  a ‹tool›" (the easiest block that breaks into it, never a made block giving itself back), "from animals" (MOB_DROPS),
  "fill a Clay Pot at the sea" (the pot of seawater; the pot is its tool); the gathering tool is a node with an edge to it
  (a log wants an axe, coal a flint pick, tin ore a copper pick, iron ore a bronze pick).
- A member of a raw tag stands for the tag (Oak Log → "Any Log"; the log, sand and wool tags); a tag whose members are all
  made (Any Planks) is built by its first member's recipe. What a campfire makes (the salt crust boiled out of seawater,
  cooking.FIRE_TRANSFORMS) is built "on a campfire", from its pot and a campfire.
- A node: `{ id, lane, column, label, icon, recipe, station, how, tool, depth, unlocks, needs }`; a workplace's `unlocks`
  are the outputs of its recipes that are not in the tree.
- `treeStates(model, facts)` → per node 'have' (carried; a tool of that type at that tier or better; a tag's member; a
  workplace near or carried), 'ready' (its recipe could start now), 'gather' (raw, not carried) or 'locked'.
  `columnProgress` → per column the nodes had, of how many, and whether its workplace is there.
- `layoutTree(model)` → node centres, columns (side by side, at most `TREE_MAX_ROWS` 3 rows a lane and 2–5 nodes across)
  and lanes (bands across the whole tree under the column heads, `TREE_HEAD_H` 150 tall, each lane as tall as its fullest
  column); a workplace sits at its column's centre, `TREE_PLACE_Y` 40 down its head. The height stays within 640 px.
- A model carries its columns' workplaces, `stations` (a node's `column` indexes it); `layoutTree` and `columnProgress`
  follow them.

**§94.4a The tree reveals itself** (the user: "Don't show advanced items in the build tree automatically"). The pack
screen no longer draws every recipe of the game: `revealTree(model, { states, had, canMake? })` → `{ shown, open, reached,
unlocks, hidden }` (pure), from `treeStates`, the world's has-had set and (`canMake`, the TreeFacts') the recipes that could
start now.
- **Had**: the node's key is in `had`, or it is 'have' now; a tag by any member, a tool by any tool of its type at that tier
  or better (a copper axe had is a stone axe had), a workplace by its block item (made, or carried) or by being near.
- **Got now**: had, or 'ready' (makeable now), or raw with its gathering tool had (rock and sticks lie about: always). An
  item with no node (what an unlocked recipe takes) is got now when had, when a recipe making it could start now
  (`canMake`), or when it is raw and its gathering tool is had; a tag when any member is.
- **One step away**: every input and tool of its recipe (its in-edges) is had or got now, and its workplace is had or got
  now or could be built (every need had or got now, and where it is built had: by hand, or the Workbench for the Lab); a
  raw thing whose gathering tool could be got now. A workplace is in sight (`open`) when it is had, got now or one step
  away. A workplace built (its block item had, or stood at) is had by itself, whatever its own needs.
- **What a workplace unlocks** (its `unlocks`, not nodes) follows the same rule (`unlocks[c]`, in its order): an output is
  shown when it is had (a tool by any of its type at its tier or better), when one of that workplace's recipes for it could
  start now, or when one of them takes only what is had or got now (inputs and tools) and the workplace is had or could
  be built; and its column is reached. So an in-sight Work Stump shows the flint shovel and spear, not the bow (it wants a
  flint knife, then a stave); a Kiln a step away shows none of its copper or bronze (they want ingots), a Forge a step
  away no steel.
- A column is **reached** when anything in it (or anything its workplace unlocks) has been had, or a build node in it or
  its workplace is had, got now or one step away (a raw thing alone does not reach a column: flint, rawhide and sand wait
  for theirs). A column can be reached while its workplace is not in sight: the fire drill, tinder and sand sit in the
  Workbench's column (glass needs them), so they show early under the Workbench's dim head.
- A gather or build node is **shown** when it is had, got now or one step away and its column is reached; everything else
  is hidden. `hidden[c]` counts each column's hidden nodes and its workplace's hidden unlocks.
- `revealedTree(model, reveal)` → the TreeModel drawn: every column's head (a copy marked `reached`, `veiled` while its
  workplace is not in sight, its `unlocks` only those shown), the shown nodes in model order, then (when any are hidden)
  a marker node `moreId(station)` = `?station` in the build lane: `{ lane: 'build', label: 'N more to discover', more: N,
  icon: '' }` (treeStates gives it 'more'; columnProgress leaves it out). Only edges between two drawn nodes are kept, so
  a shown node whose only uses are hidden has no edge (no dangling link), and no edge reaches a marker.
- At the start of a world (the handbook alone) the Work Stump column shows rock, stick, plant fibre, cord and the
  hammerstone ("20 more to discover": the stone axe, a log and the stump's 18 recipes); every other column is a dim head.
  Twisting cord and shaping a hammerstone bring the stone axe, and the fire drill with tinder and sand (the Workbench's
  column, its head still dim). A stone axe made (or makeable now) brings the log, the Work Stump into sight (its head lit,
  unlocking the flint shovel and spear), the flint tools, flint, rawhide and pig fat (the Bloomery's column) and the
  wooden shovel (the Kiln's); a flint knife had adds the bow stave to the stump's unlocks and leather, and a stave had the
  bow.

**The has-had set** (`survival.had`, a `Set<string>`): every item key that has ever entered the pack in this world's
Survival, and every workplace stood at. `Survival.noteHad(keys)` adds known keys (an old name under its new one; @returns
whether it grew); main notes the pack's keys (`survivalControl.heldKeys(pack, containers?, extra?)`: the slots, the worn,
the containers' slots and loose stacks, sorted, once each) and the near workplaces' block items
(`survivalControl.nearWorkplaceKeys(stations)`, of the findStations result: one built by another player counts) whenever
`pack.version` or the stations change in Survival, and the cursor's while the pack is open; `begin()` (a new survival
state) empties it; dying keeps it. Saved as `survival.had` (sorted; written only when non-empty, after
`loose`): `normalizeSurvivalJSON` keeps it sorted and unique, aliases read under their new keys, unknown keys dropped with
`survival.had: N unknown items, dropped`, a non-list ignored with `survival.had: not a list, ignored`. **An older save** has
no `had` (no warning): on loading main adds `heldKeys(pack, containers)`, everything the pack and the baskets hold, and
`placedWorkplaceKeys(world.edits)`, the block item of every workplace set down in the world (its Kiln and Forge built long
ago stay in sight away from base). It does so for every save: what they hold, and what was built, has been had. Main's
stations key (what makes `stations` and `stationsVersion` change) covers every workplace, the Workbench and the Lab too.
`SurvivalJSON.had?` (types.js).

**§94.4b The circuits switch.** `buildTreeModel({ circuits: false })` — the world's circuits off (the pause menu's Devices
row, `circuits.setEnabled`) — leaves out every circuit key and the Lab's column: `stations` is `stump … workbench`;
nothing is followed through a circuit (no node, no edge: the copper wire, the copper hammer that only draws it, the
battery), no workplace unlocks one (the Workbench then unlocks nothing; the stump keeps black powder and the keg), and no
workplace's `needs` name one: the Workbench's strip and tooltip have no copper wire (the tree shows no circuit at all; the
Making list still shows its whole recipe), and the reveal judges it on its planks, steel bars, glass, tin and iron hammer.
The copper hammer is a metal tool like the others: with the circuits off it is one of the Kiln's unlocks. **The circuit keys** (`CIRCUIT_KEYS`, sorted; `isCircuitKey(k)`; `CIRCUIT_STATIONS` `['lab']`):
the item of every `circuitParts.PARTS` entry whose role carries electricity (`wire`, `junction`, `source`, `contact`,
`load`): `copper_wire`, `brown_wire`, `white_wire`, `earth_wire`, `terminal_board`, `voltaic_battery`, `blasting_machine`,
`selenium_panel`, `knife_switch`, `push_button`, `clockwork_timer`, `relay`, `igniter`, `filament_lamp`, `electric_bell`,
`spark_transmitter`, `coherer_receiver`; the materials only they are made of, `carbon_filament`, `selenium` and
`iron_filings`; and `lab`. Black powder, the Powder Fuse, the Torch, the Powder Keg (role `fuse`, `flame`, `ignitable`),
sulfur and saltpetre are not circuits: they burn, and stay. `buildTreeModel()` (circuits on) is the whole tree, as before.

### 94.5 The build tree on screen (`packUI.js`)

"Build tree" in the Making heading opens it over the pack screen (`.build-tree`, built the first time): a heading, a
legend, and a scrolling canvas with the lanes named on the left.

- **Colour is the workplace.** Each workplace has a colour (`ws-<station>`: Work Stump wood brown, Kiln clay orange,
  Bloomery ember red, Forge steel blue, Workbench patina teal, Lab violet; by hand a stone tan; gathered things a
  neutral grey). A node's hex is FILLED with the colour of where it is made; a link takes the colour of what it leads
  into; each column is tinted with its own workplace's colour, its head (a banner) more strongly. The legend names the
  colours.
- **The ring is the state**: the outer hex round the fill is green with a ✓ after the name (have it), gold and pulsing
  (can make now), blue (to gather), or dark with the node dimmed (not yet).
- **A column's head** is its workplace: its hex in its own colour, its name, "built by hand" / "built at the Workbench",
  a strip of what it is built from (icons, "×n", a tool unnumbered) and "unlocks" with up to 6 icons and "+N" (of those
  shown, §94.4a); in its corner "done / total" of the column's nodes, "set up ✓" once the workplace is there.
- Links inside a column are always drawn, a link between columns only while one of its ends is under the mouse. A link
  from something had to something not yet had is bold (the next steps); between two things had, faint. The mouse over a
  node lights its links and their other ends. A click on a node closes the tree and searches the list for it
(a workplace by its name, anything else by its item's name). Esc goes back from the tree to Making; E closes the pack.
The states come from the view: `treeFactsFromView(view)` (counts over the pack, the worn and the cursor; tools by type and
tier; `view.ready` — survivalControl.buildPackView's ids of every recipe, whatever the tab, that could start now; the near
workplaces). `?ui=tree` (with `?autoplay` in Survival) opens the pack with the tree over it, for screenshots.

**§94.5a What is drawn (§94.4a, §94.4b).** The PackView carries `had` (survival.had, sorted; absent: only what is carried
counts) and `circuits` (the world's switch; absent: on). Each time the tree is shown or the view changes, the screen takes
the whole tree for that switch (built once each), its states and `revealTree`, and draws `revealedTree` — again only when
`revealSignature(model, reveal)` (packUI, pure: the columns, the shown nodes, the workplaces in sight, the columns reached,
the hidden counts and the unlocks shown) changes, keeping the scroll; the states, edges and counts are set every time.
`revealTree` is given the view's `canMake` (treeFactsFromView).
- The columns, lanes, colours and state rings are as before. A column not reached (`.tree-col.unreached`) is barely
  tinted. A workplace not in sight (`veiled`: `.tree-col.veiled` dims its banner, `.tree-node.veiled` its head) is a dim
  head: its workplace, "built by hand", and what it needs; a column can be reached under a dim head (the fire drill under
  the Workbench's). The "unlocks" strip draws only the unlocks shown (none: no strip); the head's tooltip counts them.
  Every need is a node of the whole tree (shown or not), coloured by where it is made.
- The tree's listeners are delegated, once, on `.build-tree` (a click on "✕ Making", `data-tree-close`, goes back; on a
  node, it searches; mouseover lights a node's links, mouseleave clears them): drawing it again as it grows adds none, and
  `dispose` removes them with the rest.
- The marker `?station` is a "?" hex in its column's colour (`.tree-node-more`, state 'more'), "N more" / "to discover";
  a click on it does nothing. The legend adds a dashed "still to discover" ring and lists only the columns drawn (no Lab
  while the circuits are off). The heading's line: "… The next steps show as you go. …". The corner count stays "done /
  total" of the whole column.
- Creative has no build tree (it is the Survival pack's): the picker and its lists are unchanged.
- Screenshot aids (diagnostics.parseParams): `?kit=none` or `?kit=<key>[:n],…` (with `?ui=pack|tree` and `?nosave`) stocks
  the pack with exactly that kit instead of the screen's demo kit (none: the handbook alone, the start of a world); old
  names read as new, unknown keys skipped, n 1..999. `?circuits=off|on` sets the first world's circuits switch after the save's.
- The handbook's Making page says the tree "grows as you go, showing the next steps".

## 95. Touch controls (iPad) — `src/touchControls.js` (PURE + DOM), `src/controls.js`, `src/main.js`, `index.html`, `src/styles.css`, `public/manifest.webmanifest`, `public/apple-touch-icon.png`, `public/icons/`, `scripts/make-touch-icons.mjs`

The game plays on an iPad by touch (docs/DESIGN-multiplayer.md §5), in Safari and as a home-screen web app. Touch is an
INPUT layer only: the on-screen controls feed the same Controls API (§18) that the keyboard and the mouse feed, so main
reads one input whatever the device, and nothing else in the game knows about touch. A desktop that is not in touch mode
behaves exactly as before.

### 95.1 Touch mode

- **Detection** (once, at boot): `detectTouchMode(win)` → `touchModeFor({ param, coarse, fine, maxTouchPoints })`.
  `?touch=` wins: `1`, `true`, `on`, `yes` or a bare `?touch` turn it on, `0`, `false`, `off`, `no` turn it off
  (`readTouchParam`); anything else detects. Otherwise touch mode is on when the primary pointer is coarse
  (`matchMedia('(pointer: coarse)')`), or when `navigator.maxTouchPoints > 1` and no pointer anywhere is fine
  (`(any-pointer: fine)`): iPadOS Safari calls itself a Mac (`MacIntel`) but has touch points and no mouse. A PC with a
  touch screen and a mouse or trackpad stays a desktop. Anything missing or throwing counts as absent.
- **View distance**: `TOUCH_RENDER_DISTANCE` **4** chunks in touch mode; `?rd=` still wins.
- **No pointer lock.** Main calls `controls.setTouchMode(true)`. The lock is then VIRTUAL: `lock()` and `unlock()` set it at
  once (no `requestPointerLock`), `locked` reads it, and `onLockChange` fires a microtask later, as a real
  `pointerlockchange` arrives after its request, with the held state cleared as for a real change. Main's state machine is
  unchanged: entering play locks, every modal unlocks, and the relock check after a modal finds the lock held, so nothing
  pauses for want of a pointer lock. The window's `blur` and the page becoming hidden (`visibilitychange`) let go of the
  lock, so the game pauses when the iPad switches app, as a desktop pauses when it loses its lock. Mouse look is off (a
  tap's compatibility `mousemove` never turns the view); a hardware keyboard plays as on a desktop.
- **Starting**: "Click to play" reads "Tap to play"; a tap on it starts play (that tap is also the gesture that lets the
  sound start). The title screen, the menus, the pack screen, the Handbook and the pickers are DOM and work by tapping.

### 95.2 The virtual input (`controls.js`)

Added to Controls: `touchMode` (read), `setTouchMode(on)` (any lock is released first), and:

- `virtualKey(code, down)` — exactly a keydown or keyup of `code` with no auto-repeat: held, one queued edge (so `KeyF` is
  the fly toggle, and `KeyR` is held for R's repeat).
- `virtualButton(button, down)` — a mouse button on the canvas (0 left, 1 middle, 2 right): held and pressed edges.
- `virtualLook(dYaw, dPitch)` — turns the look by radians (positive yaw turns left, positive pitch looks up; pitch clamped).
- `setVirtualMove(forward, strafe, sprint)` — the stick: each clamped to −1..1 (non-finite 0); sprint only with forward > 0.
- `setVirtualJump(on)` — a held jump.

Each is honoured only while locked and enabled, like real input; releases always count; whatever clears the held keys
clears these too. `getInput()`: `forward` / `strafe` are the keys' value wherever a key moves the player, else the stick's
analog value (physics scales the wish direction by its length, clamped to 1, so a half push walks at half speed); `jump`
= Space or the virtual jump; `sneak` = Shift (the Sneak button holds `ShiftLeft`); `sprint` (and `isSprinting()`) = W
double-tapped or the stick's sprint.

### 95.3 The controls (`touchControls.js`)

`TouchPad(sink, hooks)` is the PURE half: it takes pointers (`down(id, x, y, zoneX, buttonId)`, `move`, `up`, `reset`)
and button presses and calls the sink (the Controls above). `createTouchUI(doc, controls, hooks)` is the DOM half:
`#touch-ui` and `#touch-back`, Pointer Events on them, the drawing. Main gives it `onPause` (its `pause()`), `onBack`
(closes the block picker or the console) and `onTouch` (wakes a sleeper, as a click does), and calls
`update({ playing, back, survival, flying })` once a frame, before the step reads the input.

| control | where | what it does |
|---|---|---|
| Stick | the left half: it appears where the thumb lands (a faint rim rests bottom left) | analog forward / strafe. Nothing inside `STICK_DEAD` 0.12 of `STICK_RADIUS` 60 px, then linear to full at the rim; from `STICK_SPRINT` 0.9 of the radius, pointing within about 45° of straight ahead (`STICK_SPRINT_COS` 0.7), it sprints at full speed. The knob stays on the rim; lifting stops |
| Look | a drag anywhere that is not a button (the right half; also the left half while the stick is held) | turns by `TOUCH_LOOK_SENSITIVITY` **0.005** rad per CSS px: dragging right turns right, dragging up looks up, as the mouse does. No inertia |
| Jump | right cluster, the corner | held = Space: jumps, rises while flying, paddles up in water; two presses within DOUBLE_TAP_SPACE_MS toggle flight in Creative, as a double-tapped Space (§97.5); lit while flying |
| Mine (§97: was Dig) | right cluster | held = the left mouse button held: breaks, digs, strikes |
| Place | right cluster | the right mouse button: a tap places or uses, held keeps using |
| Action (§97: was R) | right cluster | the R key (drink, open, feed, …); held repeats |
| Crouch (§97: was Sneak) | right cluster | a TOGGLE on the ground, lit while on; while flying it is held to go down and reads "Down", and taking off clears the toggle. It is the Shift of Shift+R (a part's panel, a rune's editor), Shift+right (place against a control) and Shift+Q (drop the stack) |
| ~~Fly~~ | removed (§97.5) | a double tap of Jump flies |
| Drop | right cluster | the Q key |
| Menu (§97: was Pause) | top bar | main's `pause()` (the pause menu) |
| Pack | top bar | the E key: the pack in Survival; reads "Blocks" and opens the block picker in Creative |
| Camera (§97: was View) | top bar | the V key: first person, behind, in front |
| Chat | top bar | the T key: the console (a tap on its field brings up the keyboard) |
| Back | top left, only over the block picker and the console | closes them: an iPad has no Esc |
| Hotbar | the hotbar itself | a tap on a slot is that slot's digit key (`hotbarCode`) |

Sneak is a toggle because both thumbs are busy — one on the stick, the other looking, digging or placing — and a held
Sneak would need a third; going down while flying is held, the mirror of Jump.

- **Multi-touch.** Every pointer is followed by its `pointerId`, so moving, looking and holding Dig work at once. A pointer
  landing in the open left of `STICK_ZONE` 0.5 of the width takes the stick if it is free, else the look if that is free;
  elsewhere it takes the look if free; a pointer that finds both taken does nothing, and so does a second finger on a
  button already held. The layer captures its pointers; `pointercancel` and a lost capture count as a lift.
- **Shown only while playing** (main's PLAYING state). Otherwise the controls are hidden and everything held is let go;
  the Sneak toggle is kept and held again when play resumes, and so are the stick and a held Jump after anything clears
  the controls' state.
- **One tap, one action.** A tap that began on a button never also clicks what lies under the finger when it lifts (the
  pack, the field book, a menu it opened): the next click within `CLICK_SWALLOW_MS` 400 is swallowed unless it lands on
  the controls or on Back.

### 95.4 The page

- `index.html`: `<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no,
  viewport-fit=cover">`; `apple-mobile-web-app-capable` (and `mobile-web-app-capable`) `yes`,
  `apple-mobile-web-app-status-bar-style` `black-translucent`, `apple-mobile-web-app-title`, `theme-color` `#1c1a24`;
  `<link rel="manifest" href="/manifest.webmanifest">` and `<link rel="apple-touch-icon" href="/apple-touch-icon.png">`.
- `public/manifest.webmanifest`: `display` `fullscreen`, `orientation` `landscape`, the dark panel colour, icons of 192
  and 512 px. The icons and the 180-px apple-touch-icon are drawn by `scripts/make-touch-icons.mjs` (a grass-topped
  hexagonal prism on the dark panel colour with a soft honey glow; plain Node, nothing downloaded). Safari opens a
  home-screen app standalone (it ignores `fullscreen`) under a see-through status bar: hence the safe-area insets below.
- **No scrolling, zooming or callouts on the game**: `#game-canvas` and `#touch-ui` have `touch-action: none` and no
  long-press callout; in touch mode (`html.touch`) the page has no text selection, callouts or tap highlight,
  `touch-action: manipulation` (no double-tap zoom; the menus still scroll) and `overscroll-behavior: none`, Safari's
  `gesturestart` (pinch) is prevented, and text fields stay selectable.
- **Safe areas**: the touch controls and, in touch mode, the HUD's bottom band (hotbar, vitals, tiredness, chips, block
  toast, chat log) and its top items (calendar line, save toast) keep clear of `env(safe-area-inset-*)`. Under 900 px wide
  the calendar line drops below the top bar.
- **Look**: the game's own — honey `#e8b04a` rims on the dark panel colour `rgba(28,26,36,…)` at about half opacity,
  bold monospace words, NO icons. Every button is at least 64 px (Jump and Dig 92, Place 78, the rest 66): round in the
  right cluster, rounded squares in the top bar. Held = filled honey and a little smaller; toggled on = a honey glow. The
  stick's rim is a plain hexagon (nothing drawn on it) with a round honey knob, brighter while sprinting. The right
  cluster sits 92 px above the bottom (104 px in portrait), clear of the HUD's bottom band; the top bar is at the top left.
  `TOUCH_CLUSTER` `{ right 14, bottom 92, bottomPortrait 104, width 276, height 190 }` (touchControls.js) mirrors where
  styles.css puts its buttons (Drop's left edge, Place's top; a test reads the CSS) and `touchClusterRect(width, height)` →
  `{ left, top, right, bottom }` (CSS px, portrait when height ≥ width, safe-area insets aside) is the box they cover: the
  first-person hand keeps left of it (§91.4).
- **Layers**: `#touch-ui` z 9 (over the canvas, under the HUD, which lets touches through; in touch mode the hotbar
  takes its own taps); `#touch-back` z 26 (over the block picker and the console, under the pause menu).

### 95.5 Not yet

A switch for touch mode in the menus (the design's "a switch in the menu"; `?touch=` for now) and a view-distance control
in the menus (`?rd=` for now). The controls sheets on the title screen and in the pause menu still list keys. The layout
is for tablets; a phone's short landscape screen is cramped. Pick (middle click) and Throw (G) have no button.

Tests: `tests/unit/touchControls.test.js` (detection, the stick and the look, the button table, TouchPad on a real
Controls, the DOM layer on the fake DOM, the page) and `tests/unit/controlsTouch.test.js` (the virtual lock and input).

## 96. Multiplayer, phase 1: one server, a shared Creative world — `server/index.js`, `server/game.js` (Node), `src/protocol.js` (PURE), `src/net.js` (PURE), `src/remotePlayerRenderer.js` (three), `src/serverPanel.js` (DOM), `src/world.js`, `src/main.js`, `src/diagnostics.js`, `index.html`, `src/styles.css`

The design is docs/DESIGN-multiplayer.md; this section is what phase 1 built. Single-player is unchanged: nothing here runs
until the player joins a server.

### 96.1 The server (`npm run server`)

- `node server/index.js [--port 4180] [--host 0.0.0.0] [--world home] [--seed S] [--client dist] [--worlds server/worlds]`
  (`parseArgs`: a port 1..65535, a world name of letters, digits, `_` and `-`). One port serves the built game (`dist/`:
  the page `no-cache`, the rest a year; never a path outside the folder: 403), `GET /api/info` (`ServerGame.info()`:
  `{ name, version, players, mode }`, `Access-Control-Allow-Origin: *`) and the WebSocket at `/ws` (a client message over
  `MAX_CLIENT_MESSAGE` = 16 KiB is dropped).
- `start(opts)` → `{ game, server, wss, stop, saveFile }`; `opts.log` replaces the console. The game ticks every `TICK_S`
  (50 ms); the world is saved to `<worlds>/<world>/world.json` (written beside and renamed: never half a file) every 30 s
  while `game.dirty`, on `stop()` (SIGINT / SIGTERM) and when a new world is made; every 30 min it is copied to
  `backups/world-<ISO time>.json`, the newest 10 kept.
- **`ServerGame`** (no networking: a socket is `{ send(text), close(code, reason) }`): a headless `World` (`mesh: false`,
  renderDistance `SIM_RADIUS` 4) and its `BlockPhysics` with the save's switches. `mode` is `'creative'` in phase 1. The
  save (`toJSON`) is `{ format: 'caelancraft-server-world', v: 1, name, seed, gen, mode, time, day, edits
  (physics.exportEdits: in-flight motion settled), bricks, physics, players: { <token>: { name, avatar, pose } } }`.
- **Joining** (`join(socket, hello)`): a first message that is not `hello` is refused ("expected hello"), another `v` is
  refused (the version named), a full server (`MAX_PLAYERS` 8) is refused; each refusal is `{ t: 'refused', reason }` and a
  close with 4000. A token already playing is replaced (that connection closed with 4001). The name is `cleanName(hello)`,
  else the record's, else the avatar's name; the pose is the record's, else the spawn facing +Z. The welcome: `{ t:
  'welcome', v, id, token, world: { name, seed, gen, mode, time, day }, edits (world.exportEdits: as the world stands,
  flowing water included), bricks, spawn, you: { name, avatar, pose }, players: [{ id, name, avatar, pose }] }`; the others
  get `join`. Leaving keeps the record and tells the others `leave`.
- **Intents** (`onMessage`): `set` `{ q, y, r, id }` is applied (as the player's: `physics.asPlayer`) when its chunk is
  loaded, the cell's centre is within `REACH + 3` of the player's eye (feet + 1.6), `id < BLOCK_COUNT`, not a building
  material (§93.5), not a brick shadow, not bedrock, and the cell is not bedrock — Creative: any state of a block (a door
  opened) may be written. `brick` `{ i, y, n, id }`: AIR takes a brick away, a building material is laid where
  `brickBlocker` allows, within the same reach. A refused (or unchanged) intent is answered to that player alone with the
  true value (`cells` / `bricks` of one entry), which puts their copy right. `pose` replaces the player's pose (a
  `POSE_SWING` not yet broadcast survives a newer pose in the same tick). `chat` goes to everyone as `{ t: 'chat', from,
  text }`; `ping` `{ at }` is answered `pong`. Anything malformed is ignored.
- **The tick** (`tick(dt)`): with players, the world streams round every one of them (`World.updateCentres`, 12 ms of
  generating), the physics steps and the clock runs; then `bricks` (flat `[i, y, n, id, …]`) before `cells` (flat `[q, y,
  r, id, …]`, every hex cell changed since the last tick, a brick's derived shadow left out but `BRICK_GAP` kept), each
  player the others' `poses` (`packPose` arrays) when someone moved (the swing bit sent once), and `time` every
  `TIME_SYNC_S` (5 s).

### 96.2 The wire (`protocol.js`)

`PROTOCOL_VERSION` 1, `DEFAULT_PORT` 4180, `WS_PATH` '/ws', `INFO_PATH` '/api/info', `POSE_HZ` 15. A message is a JSON
object with a string `t` (`decode` → it or null). The cleaners never trust a number: `cleanName` (no control characters or
`<>`, trimmed, `MAX_NAME` 20), `cleanChat` (`MAX_CHAT` 200), `cleanPose` (finite x, y, z, yaw, pitch; |x|, |z| ≤ 1e7; y in
[−64, WORLD_HEIGHT + 256]; yaw wrapped to [0, 2π), pitch clamped to ±π/2, vx / vz to ±100, flags to `POSE_FLAGS` 63 (6 bits):
FLYING 1, SNEAKING 2, ON_GROUND 4, SWING 8, SWIMMING 16, DRAWING 32 (§100: Place held with a spear, a dart or a bow; a
state like SNEAKING, not a once-only like SWING; the shape is unchanged, so `PROTOCOL_VERSION` stays 1)), `cleanCell` /
`cleanBrick` (integers, y inside the world, id a byte),
`unflatten4` (the sound quadruples of a flat list), `packPose` / `unpackPose` (`[id, x, y, z, yaw, pitch, flags, vx, vz]`,
3 decimals).

### 96.3 The client

- **Finding a server**: at boot (not under ?autoplay / ?smoke) `probeServer` asks the page's own host (or `?server=host[:port]`)
  for `/api/info`; when it answers, the title screen shows **Play together** above the Worlds (`#server-panel`: the server's name, mode and
  players, a name box kept as `caelancraft:v2:mp-name`, Join, a status line). Another version says "reload the page".
  `?join=<name>` joins at once (with ?autoplay straight into play).
- **Joining** (`joinServer`): a `NetClient` to `serverWsUrl` (ws: or wss: by the page) with the name, the chosen avatar and
  the browser's token (`caelancraft:v2:mp-token`, kept even under ?nosave). Its inbox is drained once a frame, in every
  state, before the state's step (`netStep`). The welcome becomes a save (`restoringFromWelcome`: seed, gen, edits, bricks,
  time, day, the pose; mode Creative; physics, zombies, the Watcher, circuits and black holes off; no runes) and loads with
  `startLoading` — the terrain is generated here from the seed. The world's name is the server's.
- **On a server** (`net` set): `stepPlaying` moves the player only — black holes, fauna, pigs, animals, zombies, the
  Watcher, block physics, campfires, circuits and rune scripts do not step (the server's world, or phase 2). Every cell that
  changes here and is not the server's own (`applyingServer`) is sent as a `set` (from `onBlockChanged`, so a break, a
  place, a door, a lever; never a shadow); `placeBrickAt` / `breakBrick` send `brick`. The server's `cells` are applied with
  `World.applyServerCell` (a loaded cell at once; else an edit kept for that chunk), its `bricks` with `setBrick`; under
  any menu the world is still updated so they show. `time` sets the clock (unless ?time). Saving does nothing ("The server
  saves this world"); Quit leaves at once; the pause menu's physics, zombie, device and mode switches and Undo are not
  shown on a server (§97.3; their handlers still say "On a server the host’s world decides that"); rune blocks neither run nor open their editor. T opens the chat: a line is said
  to everyone (`<name> text` in the chat lines), a `/command` is refused. The pause menu's world line says "· on a server".
- **The others** (`RemotePlayers`): each one's poses (12 kept) are drawn `REMOTE_DELAY_S` (0.12 s) in the past,
  interpolated (yaw the short way round); `remotePlayerRenderer` gives each one an avatar renderer made with their avatar
  (`createAvatarRenderer(scene, { avatar })`: no other figure is built), an `AvatarMotion` stepped from the pose's flags and
  speed (the arm swings when a SWING pose arrives; DRAWING is `draw` 1, which the motion brings in at a draw's pace, §91.3,
  in the pose of what they hold) and a name tag over the head, and drops them when they leave. The player's pose goes out 15
  times a second while it changes (once a second when it does not); main sets DRAWING while `drawState` is held.
- **Leaving**: Quit to Title closes the connection; a lost or refused connection returns to the title with the reason
  ("Left the server: …" / "Could not join: …").

## 97. Glass: the menus and the tablet controls — `src/styles.css`, `index.html`, `src/touchControls.js`, `src/hud.js`, `src/remotePlayerRenderer.js`, `src/net.js`, `src/protocol.js`, `server/game.js`, `src/main.js`, `src/diagnostics.js`

The menus, the title screen and the tablet controls take one look, after Apple's Liquid Glass: translucent layers that blur
and brighten the world behind them, a light rim along the top edge, soft depth below, rounded type, and honey as the one
accent. The survival screens keep their honey hexagons (the pack, the handbook, the death screen, the Survival hotbar).

Why not a UI framework: the leading game-UI kits are engine-native (Coherent Gameface, NoesisGUI, RmlUi, Unity UI
Toolkit) and do not run in a browser page; the emergent web one for three.js, pmndrs/uikit (with an Apple Vision Pro–like
"apfel" kit), draws its panels in WebGL, where nothing can blur the world behind a panel without an extra render pass, and
its text fields do not bring up the iPad keyboard the way a DOM field does. Liquid Glass's defining trait — the blurred,
brightened world behind the glass — is exactly CSS `backdrop-filter` over the canvas. So the menus stay DOM (with every
test that drives them) and the look is a small set of tokens and rules in styles.css. SVG refraction (`backdrop-filter:
url(#…)`) is Chromium-only, and Safari parses it and draws nothing, so it is not used.

### 97.1 The tokens and the rules

- `:root` (once): `--ui-font` (ui-rounded → SF Pro Rounded on Apple devices, then Nunito, Segoe UI, system-ui),
  `--glass-dark`, `--glass-panel` (a dark tinted gradient: white words stay legible over sky and over dirt),
  `--glass-button`, `--glass-button-hover`, `--glass-control` (a tablet button over the world), `--glass-rim`,
  `--glass-rim-soft`, `--glass-shine` (inset top highlight), `--glass-depth` (soft drop shadow), `--glass-text-dim`,
  `--glass-text-faint`, `--honey`, `--honey-tint`, `--honey-rim`, `--honey-solid` (the primary button's fill).
- Every `backdrop-filter` is written twice, `-webkit-backdrop-filter` with the same LITERAL value (Safari reads only the
  prefixed one, and a custom property does not resolve inside it); `tests/unit/glass.test.js` holds every rule to it.
- No glass where it cannot be drawn (`@supports not (backdrop-filter…)`: a solid dark tint) or is not wanted
  (`prefers-reduced-transparency: reduce`: solid, no blur).
- `.mc-button` everywhere is a glass button (rounded 14 px, the rounded type; `.toggle` a pill, honey-tinted while on,
  dark while `.off`; `.danger` red on hover). `.hex-button` stays a honey hexagon except inside `#pause-menu` and
  `#title-screen`, where it is a glass capsule. Panels: the pause menu's `.menu-panel` (a 500 px sheet, radius 30), the
  Worlds and Play together panels, `.dialog-panel`, `.console-panel`, `.picker-panel`; the Creative `#hotbar` is a glass
  tray with a white-and-honey selected slot; the chat lines are small glass chips; "Click to play" a glass capsule.
- The title screen lays a soft sky over its dirt (`#title-screen::before`, behind the panels). Play together is one
  compact band (its name and the server's line on the left, the name box and a honey Join on the right; stacked under
  620 px). On a tablet the Guide and Avatar buttons sit side by side.

### 97.2 The tablet controls

The buttons say what they do: **Jump, Mine, Place, Action, Crouch, Drop**, and along the top **Menu, Pack (Blocks in
Creative), Camera, Chat** (`TOUCH_BUTTONS`; the ids are unchanged). Round buttons are dark glass with a sheen; pressed is
honey, latched (Crouch on, flying) a honey ring. The top bar is one glass capsule of words, 44 px tall; Back is a glass
capsule. The stick's hexagon is a light rim on dark glass with a white glass knob (honey while sprinting). In touch mode
the hints use the same words: `hud.setHintWords(touchWords)` rewrites every hint — "R" → "Action" ("R key" → "Action
button"), "Shift+R" → "Crouch + Action", "LMB" → "Mine", "RMB" and "right-click" → "Place" — whole words only, so a name
with an R in it is untouched — and a " · G: …" clause is left out (there is no button for G: §100.2's "G: throw at
once"). The key sheets (title and pause menu) are not shown on a tablet, nor the picker's key hint.
Remote players' name tags are white words on a dark glass capsule with a light rim.

### 97.3 The pause menu on a server

Under `html.on-server` (set when the welcome arrives, cleared on leaving) the pause menu shows **Playing here** (you, then
the others by name; `#pause-players`, refreshed on pausing and on every join and leave), Back to Game (honey), You
(Avatar, View), Sound, the Guide and **Leave Server** — and not Save World, Stop All Rune Scripts, Physics, Undo,
Creatures, Mode, Devices or the seed: the host's world decides those. The console is the chat: "Say something to
everyone…", "Enter: send · Esc: close", in the rounded type. `?ui=pause` (with ?autoplay or ?join) opens the pause menu
for screenshots.

### 97.4 Joining again

A connection that drops while playing (Wi-Fi, an iPad that slept, the server restarting) is joined again by itself:
back to the title, "Connection lost: joining again… (n of 3)", and the same name again after `REJOIN_GAP_S` (2 s), up to
`REJOIN_TRIES` (3) — `net.shouldRejoin(reason, { refused, inWorld, tries })`. Never after a refusal (full, another
version) or when this browser joined again elsewhere (`REPLACED_REASON`, "joined again from elsewhere", the server's 4001
close: two tabs would take turns for ever); a first join that fails is not retried. Leaving by the menu never rejoins.

### 97.5 Flight is a double tap of Jump

There is no Fly button: two presses of Jump within `DOUBLE_TAP_SPACE_MS` (300 ms) toggle flight in Creative, exactly as a
double-tapped Space does (`controls.setVirtualJump`'s rising edge goes through the same `jumpTap` as Space's keydown; each
toggle consumes both taps; main ignores the toggle in Survival). Jump glows (`.on`) while flying.

## 98. Every item in Creative, and the item in hand — `src/creativePicks.js` (PURE), `src/storage.js`, `src/hud.js`, `src/main.js`, `src/protocol.js`, `src/net.js`, `server/game.js`, `src/remotePlayerRenderer.js`, `src/types.js`, `src/commands.js`

Creative offers every item of the game, not only blocks (the user: "there're no tools available in creative"; chosen:
every item, shown in the hand and on the avatar).

### 98.1 What a Creative hotbar slot holds

A **pick** is a block id (a number, as before) or the KEY of an item whose kind is not `'block'` (a string: a tool, a
weapon, food, a material, clothes, a bandage). A block's item is always its block id. `creativePicks.js`:
`isItemPick(v)`, `isHotbarPick(v)` (a block id 0..255 or an item pick), `normalizePick(v)` (an old key under its new
name, §64 aliases; null for anything else), `pickItemKey(v)` (the item in hand: a block's item, the item itself, null for
AIR), `pickName(v)`. The Creative `hotbar` is `Array<number|string>`; saves keep it (`storage.validHotbarCopy`: every slot
a block id or a normalised item pick, else the default hotbar as before; `SaveData.hotbar`), `main.hotbarFrom` likewise.
The HUD draws an item pick with the item icon sheet (`itemIcons.draw`) and a block as before; the slot toast names it.

### 98.2 Using items in Creative

Blocks still break at once whatever is in hand. **Mine** on a zombie strikes with the tool's power (`strikeKind('zombie',
tool).power`: a sword hits harder than a bare hand; animals are still only shoved in Creative). **Place** with a rock, a
dart or a spear in hand throws it (`useCreativeItem`: `throwOf(key).power > 0`; Creative never runs out; G throws any item
as before); with anything else it does nothing. **Action** (R) feeds, shears and baits through `heldItemKey()`, which is
now the item pick itself. **Drop** drops it (a Creative drop is a ghost, §60).

### 98.3 The item in hand, for everyone

`main.drawAvatar` gives `avatarRenderer.setHeld(heldItemKey())` every frame (null on the death screen): the item shows in
the first-person hand and on the avatar model, in both modes. On a server the client sends `{ t: 'held', item }` when it
changes (`NetClient.sendHeld`; again after every welcome); the server keeps `player.held` (`protocol.cleanHeld`: an item
key of the game, else null), tells the others `{ t: 'held', id, item }` when it changes, and puts `held` in the welcome's
`players`. `RemotePlayers` keeps `held` (`join`, `setHeld`); `remotePlayerRenderer` gives it to that player's avatar
renderer.

### 98.4 The item in hand, drawn (`heldItem.js` PURE, `avatarRenderer.js`)

Only a non-block item with its own picture is drawn; a block item, an unknown key or an empty hand shows nothing (blocks
in hand come later).

- `extrudeItemArt(rgba, size, { pixel = HELD_PIXEL, grip = [size/2, size/2], turn = 0 })` → `{ positions, normals,
  colors }` (Float32Array, non-indexed triangles wound counter-clockwise seen from outside): every solid pixel (alpha >
  127) has a front (+z) and a back (−z) square, and a side square only where the neighbour on that side is empty or off
  the picture — a closed slab one pixel thick (z ±pixel/2) with no inner faces. Each face takes its pixel's colour made
  linear (`srgbByteToLinear`). The picture stands upright (row 0 at the top); the grip point `[u, v]` (art pixels from the
  top-left; pixel (x, y) covers [x, x+1] × [y, y+1]) sits at the origin; then the whole is turned `turn` radians about z.
  An empty picture gives empty arrays.
- `heldGrip(rgba, size, { wielded, handleTop })` → `{ style, grip, turn, pixel }`, from the pixels: **'tool'** — a wielded
  picture (`heldWielded(key)`: a `tool` def, or a dart) with a haft at its handle end (one of the `HELD_HAFT_ROWS` 4 rows
  there at most `HELD_HAFT_PX` 4 pixels across; the bottom, the top for a shovel), gripped `HELD_GRIP_IN` 3 pixels in from
  that end, turned so the middle of its solid pixels lies straight ahead of the grip, `pixel` `HELD_PIXEL` 0.025 m (a
  16-pixel pick is 0.4 m: a child's tool); **'lump'** — everything else (food, materials, pots, the hammerstone, the fire
  drill, the crucible, the mold), held at the middle of its solid pixels, unturned, `HELD_PIXEL × HELD_LUMP_SCALE` 0.7.
- `heldItemShown(key)`, `heldItemGeometry(key)` → `{ style, grip, turn, pixel, positions, normals, colors }` or null.
- `setHeld(key)` / `heldKey()`: one cached `BufferGeometry` per key (freed by `dispose()`); two meshes:
  - `avatar-held` on the current model's right forearm (`avatar-elbow-r`), its grip at the FIST's grip point (`rig.grip`,
    §91.2: where a haft passes through the right hand) — moved `ahead` along −z for a lump — posed by `HELD_POSE` (a tool
    ahead and a little up, its face to the side; a lump upright in front of the fist); it follows the walk, every stance and
    the action swing, and is turned to `DRAW_POSE`'s lie by a draw (§91.4: a spear level and ahead, a bow upright).
    `MeshLambertMaterial({ vertexColors: true })` (the prototype hook lights it). The other players'
    models hold theirs the same way (§96: their avatar renderers).
  - `avatar-fp-held` in the first-person fist's frame (`avatar-fp-wrist`, §91.4), placed by the avatar model's
    `fp.tool` — the slab's grip at the fist, its haft along the hand's +y (out of the fist between the thumb and the index
    finger), its picture in the chop's plane turned `FP_HAND.toolTurn` toward the eye, scaled `FP_HAND.toolScale` — or
    `fp.lump` (a lump standing on the fist, its picture upright and facing the eye, `FP_HAND.lumpScale`); the fingers curl
    round it (`fp.grip`; open, `fp.relaxed`, when nothing is held). It chops and bobs with the hand. Drawn like the hand
    (the light volume at the eye, `FP_DEPTH`, `FP_RENDER_ORDER`, never culled; no warm fill).
  `setAvatar` moves both. Programs `FP_ARM_PROGRAM` 'caelancraft-avatar-arm' (the hand) and `FP_HELD_PROGRAM`
  'caelancraft-avatar-held', both compiled by `prewarm` with the model's (an empty slab stands in before anything is held).
- Tests: `tests/unit/heldItem.test.js`, `tests/unit/avatarRenderer.test.js`, `tests/unit/creativeItems.test.js`.

### 98.5 Every item in the picker (`pickerModel.js` PURE, `pickerUI.js`, `menus.js`)

Amends §56. A picker pick is the §98.1 pick (`pickerModel.Pick`, `number|string`); an item key is never a number, so `===`
tells them apart. `buildPickerModel(blocks = BLOCKS, items = ITEMS)` keeps its shape with picks (`order: Pick[]`,
`info: Map<Pick, {name, displayName, section, family, text}>`, `Family.ids: Pick[]`, `PickerSection.iconId: Pick`), a new
entry `{ type: 'item', key }`, and `entryOf(pick)`. After the 11 block sections (and the blocks' "Other") come
`PICKER_ITEM_SECTIONS`: **Tools** (families Picks, Axes, Shovels, Hammers, Knives in tier order, unit "tools"; the fire
drill, the crucible, the casting mold, the handbook), **Weapons** (Swords; the spear; Darts; the rock), **Food** (Meat, Fish
& Eggs, Fruit & Nuts, Roots & Tubers, Mushrooms, Pots; snow), **Materials** (Flint & Obsidian, Wood & Fibre, Fuel,
Minerals, Metals, Hide & Rag, Clay & Pottery, Powder & Parts, Seeds; singles) and **Clothes & Healing**; then "Other Items"
(`OTHER_ITEMS_SECTION_ID` 'other-items': any item no table names; empty today). Each item section is at most 14 entries.
Search finds an item by its name, key, family, section, singular, old keys, its tool type's words (`PICKER_TOOL_WORDS`:
pick → pickaxe; shovel → spade; …) and `PICKER_ITEM_ALIASES`; the count reads "2 blocks · 10 items"; the placeholder is
"Search blocks and items ( / )". `blurbFor(pick)` for an item: `purposeOf(key)`, else `PICKER_ITEM_LINES[key]`, else a line
from its data (food: "+4 Nourishment, +2 Hydration." — never a sick chance, so a look-alike reads like the food it
imitates). An item cell is `.picker-cell.picker-item` with `data-item-key`, drawn with `itemIcons`; `onPickBlock(pick,
slot)` passes the number or the string unchanged. On a window under 900 px tall the rail's buttons are 26 px (§56's 34 px
above) so all 16 fit. The console's `give <block|item> [slot]` hands out an item too (Creative).

## 99. Work costs time, food, water and the tool — `src/items.js`, `src/harvest.js`, `src/vitals.js`, `src/survival.js` (PURE), `src/packUI.js`, `src/hud.js`, `src/styles.css`, `src/main.js`, `src/handbook.js`

Amends §43 (`TIER_SPEED`), §44 (the hardness of the land's blocks; wear on a dig), §45 (the breaking activity; tiredness),
§48 (the Making cards), §73 (the guide), §93.7 (the hammer's dressed stone) and DESIGN-survival §6.3's times. docs/DESIGN-hunting.md §1. The user: "Digging by
hand should be a long, energy sapping process. Cutting a tree down with a stone axe should also be labor intensive and
impact axe durability significantly. Flint is better, and so. The difference along each era should be noticeable and a
strong motivator to level up." **No block, item or recipe is added; nothing new is saved.**

### 99.1 Time: the tier speeds and the hardness

- `breakSeconds` keeps its formula (`max(0.05, h / TIER_SPEED[tier]) × (underwater ? 2.5 : 1)`, the right type of tool,
  else 1; main still divides by `digFactorOf` when Weak, §87).
- **`items.TIER_SPEED`** `[1, 2.2, 4.4, 6.4, 9, 12.5, 17]` (was `[1, 1.5, 2, 2.6, 3.4, 4.5, 6]`). A stone tool more than
  doubles the hand, flint doubles stone, and every metal is about 1.4 times the one before (each at least a quarter less
  time, tested).
- **Hardness** (`BlockRule.h`: seconds by bare hand; for a block that needs a tool, what the hand would take). The land's
  own materials are real work; the made building blocks are harder too, less so. Everything not listed keeps its §44 /
  §85 / §94 hardness: workplaces and furniture (taken up whole), plants, leaves, litter, the circuit parts, glowstone, the
  rune block, the beds and barrels.

  | block | was | now |
  |---|---|---|
  | Dirt | 0.9 | 4.5 |
  | Grass Block, Snowy Grass | 1.0 | 5.0 |
  | Sand, Red Sand | 0.8 | 3.5 |
  | Gravel (and FLINT_GRAVEL) | 1.2 | 4.0 |
  | Clay (shovel 1) | 1.4 | 7.0 |
  | Snow Block | 0.5 | 2.0 |
  | Ice | 1.0 | 4.0 |
  | Packed Ice | 2.0 | 16 |
  | Logs (oak, spruce, birch) | 3.0 | 24 |
  | Planks (three woods) | 2.0 | 6.0 |
  | Stone | 3.0 | 24 |
  | Stone dressed into bricks, hammer 3 (§93 `alt`) | 4.0 | 32 |
  | Cobblestone, Mossy Cobblestone, Stone Bricks, Mossy Stone Bricks, Bricks | 3.0 | 12 |
  | Granite, Diorite, Andesite, Slate | 3.5 | 28 |
  | Sandstone | 2.0 | 16 |
  | Obsidian | 2.5 | 20 |
  | Coal Ore | 3.5 | 28 |
  | Copper Ore, Tin Ore | 4.0 | 32 |
  | Iron Ore, Gold Ore | 5.0 | 40 |
  | Diamond Ore | 4.0 | 32 |
  | Block of Coal; Copper, Gold, Diamond Blocks; Block of Iron | 4; 5; 6 | 16; 20; 24 |

  The tool and tier of every rule are unchanged, so the gates are as before (no stone pick; flint opens stone, coal and
  copper ore; copper tin; bronze iron; iron gold; steel gems; clay wants the Wooden Shovel).
- **Seconds to break, with the right kind of tool of each age** (✕ cannot; — no tool of that kind in that age):

  | block | Hand | Stone | Flint | Copper | Bronze | Iron | Steel |
  |---|---|---|---|---|---|---|---|
  | Dirt | 4.5 | 2.05 | 1.02 | 0.7 | 0.5 | 0.36 | 0.26 |
  | Grass Block | 5 | 2.27 | 1.14 | 0.78 | 0.56 | 0.4 | 0.29 |
  | Sand | 3.5 | 1.59 | 0.8 | 0.55 | 0.39 | 0.28 | 0.21 |
  | Gravel | 4 | 1.82 | 0.91 | 0.63 | 0.44 | 0.32 | 0.24 |
  | Clay | ✕ | 3.18 | 1.59 | 1.09 | 0.78 | 0.56 | 0.41 |
  | Snow Block | 2 | 0.91 | 0.45 | 0.31 | 0.22 | 0.16 | 0.12 |
  | Ice | 4 | — | 0.91 | 0.63 | 0.44 | 0.32 | 0.24 |
  | Packed Ice | ✕ | — | 3.64 | 2.5 | 1.78 | 1.28 | 0.94 |
  | Log | ✕ | **10.91** | **5.45** | 3.75 | 2.67 | 1.92 | 1.41 |
  | Planks | ✕ | 2.73 | 1.36 | 0.94 | 0.67 | 0.48 | 0.35 |
  | Stone | ✕ | — | 5.45 | 3.75 | 2.67 | 1.92 | 1.41 |
  | Cobblestone, bricks | ✕ | — | 2.73 | 1.88 | 1.33 | 0.96 | 0.71 |
  | Granite (and kin), Coal Ore | ✕ | — | 6.36 | 4.38 | 3.11 | 2.24 | 1.65 |
  | Sandstone | ✕ | — | 3.64 | 2.5 | 1.78 | 1.28 | 0.94 |
  | Obsidian | ✕ | — | 4.55 | 3.13 | 2.22 | 1.6 | 1.18 |
  | Copper Ore | ✕ | — | 7.27 | 5 | 3.56 | 2.56 | 1.88 |
  | Tin Ore | ✕ | — | ✕ | 5 | 3.56 | 2.56 | 1.88 |
  | Iron Ore | ✕ | — | ✕ | ✕ | 4.44 | 3.2 | 2.35 |
  | Gold Ore | ✕ | — | ✕ | ✕ | ✕ | 3.2 | 2.35 |
  | Diamond Ore | ✕ | — | ✕ | ✕ | ✕ | ✕ | 1.88 |
  | Stone dressed into bricks (hammer) | ✕ | ✕ | — | 5 | 3.56 | 2.56 | 1.88 |

  A tool of another type counts as the hand (a stone axe digs dirt in 4.5 s). Under water ×2.5, Weak ÷0.7, as before.

### 99.2 Energy: the work's activity, and tiredness (`vitals.js`, `survival.js`)

- **`vitals.WORK_ACTIVITY`** `[3, 2.6, 2.2, 1.9, 1.7, 1.6, 1.5]`, index = the **work tier**: the tier of the tool doing the
  work (`harvest.workTier(id, tool)`: the tool's tier when it is the block's own tool — the rule's, or the §93 `alt`'s it
  breaks by — else 0: a bare hand, or a tool that does not help, works like the hand; 0 too for a block it cannot
  break). `workActivity(tier)`: a value that is not an integer → the hand; clamped to 0..6. It replaces §45's flat
  breaking 1.8 (`RATES.ACTIVITY_BREAK` is gone): `activityFactor({ breaking, workTier, … })` takes `workActivity(workTier)`
  for breaking (absent → the hand, 3); the largest factor still wins, so digging by hand (3) outweighs a sprint (2.5).
  The exertion heat (`climate.activityHeat`, breaking +2) is unchanged.
- **Tiredness.** `VitalsInput.work` (the work activity while breaking, else 0 or absent). Awake, `stepVitals` adds
  `dt / GAME_HOUR_S × fatigueRate(work)`, `fatigueRate(w) = 1 + max(0, w − 1) × WORK_TIRES` with **`WORK_TIRES` 0.5** (1
  when not working). Asleep it counts for nothing (§87 as before).
- **The numbers** (comfortable weather; the cold, heat and poison factors multiply as ever):

  | work tier | activity | Nourishment / min | Hydration / min | tiredness / hour | hours of steady work, from rested, to Tired (20) |
  |---|---|---|---|---|---|
  | none (standing) | 1 | 3.3 | 5.0 | 1 | 20 |
  | 0 hand | 3.0 | 10.0 | 15.0 | 2.0 | 10 |
  | 1 stone | 2.6 | 8.7 | 13.0 | 1.8 | 11.1 |
  | 2 flint | 2.2 | 7.3 | 11.0 | 1.6 | 12.5 |
  | 3 copper | 1.9 | 6.3 | 9.5 | 1.45 | 13.8 |
  | 4 bronze | 1.7 | 5.7 | 8.5 | 1.35 | 14.8 |
  | 5 iron | 1.6 | 5.3 | 8.0 | 1.3 | 15.4 |
  | 6 steel | 1.5 | 5.0 | 7.5 | 1.25 | 16 |

  Felt within minutes: three minutes of digging by hand cost 30 Nourishment and 45 Hydration (standing still, 10 and 15).
  Per block: dirt by hand 1.1 Hydration, with the Wooden Shovel 0.44, with flint 0.19; a log with a stone axe 2.4, with
  flint 1.0, with steel 0.18.
- **`Hard work`** (`vitals.HARD_WORK_LABEL`): `statusOf(v, { …, work })` adds it after Wet and before the tiredness stage
  (which stays last) while `work ≥ HARD_WORK_AT` **2.5** — a bare hand or a stone tool; flint is the relief. It changes
  nothing else. `Survival` keeps `_flags.work`: the label shows once the hard work has gone on **`HARD_WORK_SHOW_S` 1.5** s
  (gaps shorter than the hold do not end it), and is held **`WORK_LABEL_HOLD_S` 1.5** s after the hard work stops, so it
  does not flicker between one block and the next. A quick pull — a torch, a fern, loose stones, a snare (everything no
  tool speeds takes at most 1 s on land, and works like the hand whatever is held) — never shows it (its drain, at the
  hand's rate for that moment, is a few hundredths of a point). Asleep there is no work. `hud.chipKind('Hard work')` → `'work'`;
  `.chip-work` is an earthy brown (`#8a6e4b`, white text). The chip is the cue: no sound and no breath effect are added
  (DESIGN-hunting §1's breath cue is left for later).
- **`SurvivalEnv.workTier`** (0..6, absent → the hand): main sets it every frame from the dig (99.6).

### 99.3 Wear (`harvest.digWear`)

- A **digging tool** (`DIG_TOOL_TYPES`: axe, shovel, pick, knife, hammer) breaking a block loses:
  - as the block's own tool (rule or `alt`): `max(1, round(WEAR_PER_WORK_S × h / TIER_SPEED[tier]))`, **`WEAR_PER_WORK_S`
    0.75**: uses in proportion to the block's hardness over its speed (0.75 a second of its own work);
  - as any other digging tool: **1** (it takes the knocks without speeding the work: §44's "a pick wears just as fast on
    dirt" is kept);
  - 0 for a hand, a tool that never digs (spear, sword, the kiln kit) or a block it cannot break.

  Blows still cost 1 (`wearsFromStriking`, unchanged); crafting wear is unchanged.
- **Uses lost per block / blocks a new tool breaks** (the last one breaks it: `ceil(durability / wear)`):

  | tool | log (axe) | stone (pick) | dirt (shovel) |
  |---|---|---|---|
  | stone: Stone Axe 40, Wooden Shovel 40 | **8 / 5** | — | 2 / 20 |
  | flint (90) | **4 / 23** | 4 / 23 | 1 / 90 |
  | copper (160) | 3 / 54 | 3 / 54 | 1 / 160 |
  | bronze (320) | 2 / 160 | 2 / 160 | 1 / 320 |
  | iron (600) | 1 / 600 | 1 / 600 | 1 / 600 |
  | steel (1200) | 1 / 1200 | 1 / 1200 | 1 / 1200 |

  Also: copper ore with a flint pick 5 (18 a pick); clay and grass with the Wooden Shovel 2 (20 a shovel); gravel and
  sand with it 1; leaves, plants, wool and every quick block 1; the §93 copper hammer dressing stone 4 (40 a hammer).

### 99.4 Feedback: the target hint

`harvest.slowHint(id, tool)` → string | null. Main shows it **only while a dig is held on that cell**
(`main.digSlowHint(digState, target, tool)`: the DigState is active on the same q, y, r and block id, else null): idle, the
crosshair resting on the ground says nothing, so walking and looking about never nag. `survivalHintText` shows it after
the tool-gate hint (`harvestHint`), the bare-hand gathering hint (`handGatherHint`: gravel still says `Gravel · hold LMB:
dig`) and the wrong-ground seed hint, and before `blockHintText` (none of whose blocks is ever slow); a brick shows it like
its hex (`brickDigTarget`); a Birch Log's `tap_hint` (R: how to tap its sap) gives way to it while the log is chopped, as an
oak says `Oak Log · slow with a stone axe`. With a spear, a dart or a bow in hand and no dig under way
(`main.throwHintFirst`), §100.2's throw words come before all four, on a hex and a brick alike: a spear is not the
block's own tool, so the gate would otherwise hide the throw on stone and every log (§100.2 amends this order). Only when
`breakSeconds(id, tool)` > **`SLOW_HINT_S` 3** and the block's rule names a tool type:

- by hand (or a non-tool in hand): `Dirt · slow by hand — a shovel digs much faster`;
- with a tool that is not the block's own: `Dirt · slow — a shovel digs much faster`;
- the verbs: shovel digs, axe chops, pick breaks, knife cuts, hammer breaks (`Ice · slow by hand — a pick breaks much
  faster`);
- with the block's own tool of tier ≤ **`SLOW_TIER_MAX` 1**: `Oak Log · slow with a stone axe`, `Clay · slow with a wooden
  shovel` (`gateToolName`). Flint and better: nothing.

Plain words only (§97.2's touch rewrite has no key names to change here). The dig ring already shows the time.

### 99.5 Making ×5 only for what stacks (`packUI.js`)

`packUI.makesMany(out)` = `stackSize(out.k) > 1`; `MAKE_MANY` 5. A recipe card draws the `×5` button (`data-times` 5) only
when it makes many: a tool, the Hammerstone, the Bellows and anything else of stack 1 has `Make` alone (the card's entry
holds `make5: null`). There is no keyboard shortcut for ×5. `CraftQueue.enqueue(id, times)` is unchanged: it still queues
what it is asked (the console, the tests).

### 99.6 main.js

- `digStep`: `digWorkTier = harvest.workTier(h.blockId, tool)` while a dig is held; `stepSurvival`: `env.workTier =
  digWorkTier` beside `env.breaking = digAdvanced` (the reused env starts with `workTier: 0`).
- `wearSelectedTool(how, n = 1)`: `pack.damage(selected, n)`, nothing for n ≤ 0. `finishDig` and `finishBrickDig` pass
  `digWear(id, tool)`; strikes pass 1 as before.
- `survivalHintText`: `digSlowHint` (exported, PURE over its arguments) as in 99.4; never `slowHint` while idle;
  `throwHintFirst(dig, heldKey)` (exported, PURE: `!dig.active && drawOf(heldKey) !== null`) puts §100.2's throw words
  before the hand's words for the block.

### 99.7 The guide (`handbook.js`)

- *Tools and the ages*: the break-time table adds Gravel and Clay (10 rows: Dirt, Gravel, Clay, Oak Log, Stone, Coal,
  Copper, Tin and Iron Ore, Obsidian). A new page, **Work, age by age** (table id `work`, source `harvest`, keys 0..6):
  Age · Food and water (`×WORK_ACTIVITY`) · Tired after (`hoursToTired(tier)` rounded: "10 h") · Axe: logs · Pick: stone ·
  Shovel: dirt (`blocksPerTool(id, type, tier)`: null → —, Infinity → ✕), with one paragraph. The Wear page becomes **Wear
  and hard work**: wear with the work (the Stone and Flint Axe's uses on a log and the Wooden Shovel's on dirt, from
  `digWear`), a wrong tool no faster and
  still worn, and the `Hard work` status.
- *Workplaces and making*: "Click *Make*, or *×5* for five of what stacks."
- New exports: `blocksPerTool(id, type, tier)`, `hoursToTired(tier)`.

### 99.8 Tests

`tests/unit/harvest.test.js` (the hardness table; the worked times; the §99 time table and the age ladder; `workTier`;
`digWear` with the logs-to-break counts; `slowHint`; the seams: §100's spear, dart and bow dig like a hand and never wear
by it, §101's Pennant is a quick pull), `drawHold.test.js` (§100.2's throw words before this section's, unless digging),
`vitals.test.js` (the activity by tool, the drains per minute, three minutes by hand, the fatigue rate and the hours to
Tired, the label), `survival.test.js` (the drain by work tier, the
tiredness per hour, the held label), `packUI.test.js` (`makesMany` over every recipe; a tool's card has no ×5),
`handbook.test.js` (the break and work tables against the data), `survivalHud.test.js` (the chip), `items.test.js`, and
`tests/integration/toolLadder.test.js` and `survival.test.js` (the first day: gravel 4 s a cell by hand, the log 10.9 s
with the stone axe and 8 uses of its wear); `survival.test.js` also: a quick pull never shows `Hard work`, a run of them
does; `tests/integration/harness.test.js` (§99 through main: the smoke's dig budget, `digSlowHint` only while digging and
the birch, the work tier and `digWear` wiring). The `?smoke=1&mode=survival` step digs its stone for
`diagnostics.SMOKE_DIG_FRAMES` (worked out from `breakSeconds(STONE, flint pick)`, + 30 frames) and checks the pick lost
`digWear(STONE, flint pick)` = 4 uses.

## 100. Hunting: fish in their water, the throw, the bows and arrows, stalking by sight and wind — `src/populations.js`, `src/animals.js`, `src/looseItems.js`, `src/avatarMotion.js`, `src/items.js`, `src/crafting.js`, `src/harvest.js`, `src/heldItem.js`, `src/storage.js`, `src/inventory.js`, `src/itemArt.js`, `src/purpose.js`, `src/pickerModel.js`, `src/handbook.js`, `src/main.js`, `src/animalRenderer.js`, `src/touchControls.js`

Amends §60 (throwing), §69 and v0.16 (stalking), §76.4 and §88 (fish), §91.3 / §91.4 / §98.4 (the draw's pose and the
item's lie), §96.2 (`POSE_DRAWING`), §97.2 (the tablet's words: no G), §98.2 (Creative's Place), §99.4 (the target hint's
order: the throw's words first), §43 / §94.1 / §98.5 (counts, TOOL_TYPES, the picker). Design: `docs/DESIGN-hunting.md`
§2; the wind is §3 (`wind.js`, `main.windNow()`). The user's words: "Fish seem to appear and disappear spontaneously in
small pond or stream." "Need a bow and arrow in the progression." "Unclear how throwing a spear is supposed to work."
"When you sneak up behind and the animal turns to face you, it should be less likely to spook if the player stays
still." "Stalking works better when there's no line of sight." "Hunting upwind should confer a sneak penalty."

### 100.1 Fish belong to their water

*Why they came and went:* a fish was woken (made live) as soon as its record was within LIVE_RADIUS 72 in a loaded chunk —
in plain sight from the bank — and slept (removed) by the LIVE_MAX swap while seen; a live mother's fry were spawned live
beside her; a wanderer was put straight into the water by the player; a fish whose column went too shallow (drunk from,
dried in the sun, §83: shallow 0.22 < FISH_MIN_WATER 0.3) or dry was removed at once; and the swim step checked only the
point a body length ahead, so on the hex grid a dart could cut the corner of a dry column (or a long frame overshoot) and
the fish was removed the next frame. All of a zone's fish were also seeded round a random one of its water spots, so a
seven-column pond could take a whole zone's school.

- **Seen** (`AnimalWorld.inView` / `FaunaWorld.inView(x, y, z)`, optional; absent: nothing is seen): main passes
  `pointInView(camera, x, y, z)` — in front of the camera, within `VIEW_SEEN_DIST` 56 m and on screen with
  `VIEW_SEEN_MARGIN` 0.25 of clip space to spare (occlusion is not tested).
- **Never made in sight**: `Fauna._fishSpot(rec, env)` is the water nearest the record's column (its own, then rings to
  3, `fishSpotAt`); a fish wakes there (placed or not) only when that point is not seen, or when its water is at least
  `FISH_DEEP` 1.5 deep below where it swims: then it wakes at the bed and rises at `FISH_RISE` 0.5 m/s. A full live list
  never puts a seen fish to sleep for a swap, and a swap is tried only when the sleeper can wake. Young born where they
  would be seen are records beside the mother (they wake unseen).
- **Never removed in sight**: `_sleepFar` keeps a seen fish in a loaded chunk live past SLEEP_RADIUS until it is not seen.
  `Animals._fishAground`: a fish whose column is too shallow swims to the nearest neighbouring column deep enough
  (`fishDepth`); with none it holds still on the bed while any water is left (`fishWater` → `{ bed, surface, swim }`); with
  no water it is `stranded` while seen: it drops at `FISH_DROP` 4 m/s to the top of the first solid cell below it (a
  block put into its cell lifts it onto that block) and lies there on its side (the fish rig's `lie`, `ANIMAL_RIGS` /
  animalRenderer's `MODELS`: rolled a quarter turn about its length; §69.1); only unseen is it gone (`events.despawned`). The swim step is
  at most radius + 0.2 m and is taken only when the point it ends in has water deep enough.
- **By the size of the water**: `zoneLand` marks the zone's fresh water columns (streams on every column; a pond found on
  the every-other-column lattice is followed column by column) and joins them side by side into bodies; each holds
  `fishCapOf(columns)` = min(FISH_K_MAX 6, round(columns / FISH_CELLS 12)): a seven-column pond one, five columns none.
  `ws` is a column of each body that holds fish (the one nearest its middle), biggest first, at most `FISH_BODIES_MAX` 6,
  and `wk` what each holds; `K.fish` = min(FISH_K_MAX, Σ wk); `c` is now exact. Seeding gives the fish two by two (a pair)
  to the body with the most room, never past its `wk`. A fish belongs to the body it is in (`Fauna._bodyAt`): `wb`, the
  land's map of its columns to their bodies (an index into `ws`, −1 none), is made with the bodies and not saved (a land
  read from a save has it worked out again from the generator when the generator's `ws` are the saved ones, else none);
  off the water (young born on the bank beside their mother) it is the body nearest within `FISH_BODY_RINGS` 3 rings,
  as far as a fish looks for water to wake in (`_fishSpot`); without the map, or farther off, the body whose `ws` column
  is nearest. Births need room in the mother's body as well as in the zone (`room = min(1 − N/K, (wk − n)/wk)`, the
  litter cut to the room left); young are born only into their mother's water. A wanderer comes in while some body with
  room lacks a male or a female (`Fauna._bodies`: `room`, `f`, `m`, `lack`), not only while the whole zone lacks one,
  so an empty pond beside a stream that breeds is stocked too, a fish at a time from a neighbour; it goes into a body
  with room that has none of its sex, the one with the most room (else the one with the most room).
- **Save**: a zone's land gains `wk` (written beside `ws`; `validateFaunaJSON` keeps it only with exactly as many entries
  as `ws`, integers 0..FISH_K_MAX). A land saved without it (`wk` null) has its waters worked out again from the generator
  the next time the zone is filled; the rest of its land is kept.
- Tests: `tests/unit/fishWater.test.js` (caps, bodies, seeding, breeding to the cap, the old land, waking unseen and from
  the deep, sleeping unseen, young in sight, the crooked stream with long frames, stranded, shallow; the column map and
  the pair at a stream's far end, the map worked out again after a load, the pond beside a breeding stream stocked by a
  wanderer, the stranded fish on the bed of a drained pond and drawn on its side); fauna's drained-fish test now swims to
  the next column.

### 100.2 The draw: hold Place to throw (`looseItems.js`, `main.js`, `avatarMotion.js`, `avatarRenderer.js`, `avatarModel.js`, `protocol.js`) — the darts and the bow's numbers as amended by 100.6

- `drawOf(key)` → `{ shoots, base, bow }` or null: a spear (ToolDef.type 'spear') or a dart (DART_KEYS) draws itself
  (`base` = throwOf); a bow (type 'bow') draws an `arrow` (`base` THROW_ARROW). `drawFraction(heldS)` = min(1, heldS /
  `DRAW_FULL_S` 1). `drawnThrow(base, f)`: speed × (DRAW_SPEED_MIN 0.4 + (DRAW_SPEED_FULL 1.15 − 0.4) f), power × (DRAW_POWER_MIN
  0.4 + (DRAW_POWER_FULL 1 − 0.4) f) (to 0.1). So a tap lobs it; a full draw is 15 % faster than G and as hard: spear 19.55
  m/s power 4, dart 24.15 / 2, fletched dart 29.9 / 3, arrow 36.8 / 3.
- **Main** (`drawStep(mouse, dt)`, both modes, before Survival's use / place and instead of Creative's `rightMouseStep`
  when what is in hand draws): a Place press starts a draw (a press on a circuit control without Shift is left to the
  control; a bow in Survival with no Arrow in the pack says "No arrows: make them by hand from a stick, flint and a
  feather" and does not draw); held, it counts up; let go, `drawRelease` throws one of the spear or dart in hand (or
  shoots an Arrow taken from the pack — Creative takes nothing and throws a ghost, §60) along the look from just before the
  eye, at `drawnThrow`'s speed plus the player's velocity, lifted +1.5 m/s (an arrow +0.5), with its power; a bow wears 1
  (Survival; `toolBroke` at 0). The machine is `DrawHold` (main.js, PURE, exported; `step(mouse, dt, DrawEnv)` →
  'start' | 'hold' | 'release' | 'cancel' | 'noArrows' | 'idle', or null when Place is not the draw's; `cancel()`). It
  counts the frames' dt and reads no clock, so a slow frame never swallows a throw. A changed hand cancels the draw, and
  so does death (`draws` false). Only frames of play draw or throw: a screen over the running world (the pack, the field
  book, Survival's device panel: the world steps under them, `state` is not PLAYING) lets it go without a throw — the
  cleared mouse there is no release; `setState` cancels it whenever play leaves STATE.PLAYING (also a menu that freezes
  the world: the pause menu or a lost pointer lock, the picker, the console, death), and `resetSurvivalInput` forgets it
  (sleep, death, a mode switch, a load). While the control latch holds a control that Place pressed (§4.9), the hold is
  the latch's: with a spear, a dart or a bow in hand a Push Button stays pressed (Creative's frame and the debug handle's
  `rightClick`; Survival's latch comes first anyway). **G** still throws at once (§60, unchanged). §98.2 is amended: in
  Creative a spear, a dart or a bow is drawn and released the same way; a rock still throws on the press.
- **Seen**: the action ring at the crosshair shows the draw (`drawRing()`: at least 0.02, both modes; Survival's
  `actionProgress` puts it first); the view closes in by `DRAW_ZOOM` 0.1 × the draw (eased like the sprint's FOV); the
  avatar takes the pose of what is drawn (`MotionInput.draw` 0..1 → `pose.draw`, §91.3; the model §91.4 "The draw", the hand
  "The draw in first person"): a spear or a dart cocked overhand by the ear, its point ahead, and thrown through with the
  swing on the release; a bow raised upright in the extended right arm, the left hand drawn back to the chin, and let down on
  the release (no swing); in first person the throw is raised and cocked, the bow brought up before the eye. The others on a
  server see it too (`POSE_DRAWING`, §96.2). The throw sound grows with the draw.
- **Hints** (RMB reads "Place" on a tablet, and the G clause is left out there: no button throws at once, §97.2): with
  nothing else to say, `Flint Spear · Hold RMB to throw · G: throw at once` (a tablet: `Flint Spear · Hold Place to
  throw`), `Bow · Hold RMB to draw, let go to shoot` (`Bow · no arrows in your pack`) — in Survival also on a block in
  reach, before §99.4's words for it (the tool gate, the bare-hand words, the wrong ground, the slow word) while no dig is
  under way (`main.throwHintFirst(digState, heldKey)`, PURE: a spear is no block's own tool, so the gate would hide the
  throw on stone and every log; holding LMB on the block brings its words back), though a burning keg, a crop, and a keg,
  a control or a rune block (`blockHintText`) still say their own; while drawing `Drawing · let go to throw` / `Full draw
  · let go to shoot`; on a wild animal or pig `click: hunt it · Hold RMB to throw` (`… to shoot`; out of reach only the
  throw words); a fish `Fish · click: spear it · Hold RMB to throw the spear`; the fish tip "thrust with it, or hold RMB
  to throw it". The guide says G is a keyboard's ("On a keyboard [G] still throws at once").
- Tests: `tests/unit/drawHold.test.js` (DrawHold: press, hold and release, a slow frame, a screen mid-draw, cancel, a
  changed hand and death, no arrows, a Push Button held in Creative; main's draw path from the source: setState and
  resetSurvivalInput cancel, no clock, every Place through drawStep; throwHintFirst and where survivalHintText asks it),
  `tests/unit/harvest.test.js` (the seams with §99: a spear, a dart or a bow digs like a hand and never wears by it),
  `tests/unit/looseItems.test.js` (drawOf, drawFraction, drawnThrow), `tests/unit/glass.test.js` (the tablet's words),
  `tests/unit/avatarModel.test.js`, `tests/unit/avatarRenderer.test.js` and `tests/unit/viewCamera.test.js` (the
  poses).

### 100.3 The bow (`items.js`, `crafting.js`, `itemArt.js`, `purpose.js`, `pickerModel.js`, `looseItems.js`) — superseded by 100.6

- **Items**: `bow` "Bow" (tool, new ToolDef type **'bow'** in TOOL_TYPES after 'spear'; tier 2, durability 100, power 1;
  after the Flint Spear in TOOL_ROWS), `bow_stave` "Bow Stave" (material, stack 4) and `arrow` "Arrow" (material, stack
  16). With §101's Pennant and §102's Compass: **272 items: 35 tools, 54 materials, 55 foods, 3 heals, 5 wear, 120
  blocks** (the tally §101.4 and §102.1 refer to).
- **Recipes**: `bow_stave` at the Work Stump, 2 stick → 1, knife 2, 4 s; `bow` at the Work Stump, bow_stave + 2 cord, knife
  2, 5 s; `arrow` at hand (so anywhere), stick + flint + feather → 4, hammer 1, 3 s. With §101's Pennant (at hand) and
  §102's Compass (at the Forge): **129 recipes: hand 45, stump 26, kiln 24, bloomery 5, forge 16, workbench 5, lab 8**
  (amends §94.1's tally).
- **Flight**: `THROW_ARROW` { speed 32, power 3 } (drawn: 36.8 m/s at full); while a projectile it falls by `ARROW_GRAVITY`
  0.55 of ITEM_GRAVITY (`launch(…, { gravity })`, `LooseItem.grav`; after its power is spent it falls as anything does);
  `ARROW_KEYS` ['arrow']; a hit breaks it with `ARROW_BREAK_P` 0.25 (`dartBreakP`); a miss lies loose and is collected
  like any item. Thrown with G an arrow is only chucked (THROW_CHUCK). Only a spear catches a fish (§76.4, unchanged).
- **Art and the hand**: three 16×16 pictures; the Bow lies on its back with the grip low in the middle (`heldGrip`:
  'tool', grip [8, 11], turn 0); the arrow is held as a lump (heldWielded is unchanged).
- **Picker** (amends §98.5): Weapons = Swords; the spear; Darts; **Bows & Arrows** (bow, arrow); the rock. The stave is in
  Wood & Fibre after the stick. `PICKER_TOOL_WORDS.bow`: archery, weapon, shoot, longbow, hunting; aliases for the arrow
  and the stave; "arrow" no longer finds the darts. The build tree shows the stave and the bow among the Work Stump's
  unlocks (buildTree.js unchanged).

### 100.4 Stalking: stillness, sight and cover, the wind (`animals.js`, `main.js`)

- **Senses** (`Animals._sense`, every frame for a wild animal that is not a fish, with a player on foot): `a.scent` =
  `scentOf(world.wind, player, a)` = `wind.scentToward(wind, player, animal) × wind.strength` (−1..1; main's animal world
  gives `wind` = `windNow()`); within `SIGHT_RANGE` 40 m, every `SIGHT_CHECK_S` 0.25 (staggered), `a.hidden` = not
  `canSee(getBlock, a, player)`: no clear line from its eye (0.85 of its height) to the player's head (1.62, crouching
  1.27) or chest (0.95 / 0.7). `lineOfSight` samples every `SIGHT_STEP` 0.3 m past the first 0.5 m: blocked by
  `blocksSight` (anything solid but glass: trunks, leaves, earth, stone) and by a `SIGHT_PLANTS` plant (bushes, thickets,
  cattails, tussock, fern, flax, prickly pear, nightshade, planted cattails) in the cell or up to `TALL_PLANT_COVER` 0.35
  above it — not the plant the animal stands in.
- **The distance**: `noticeRange(a, player, sense?)` = notice × gait (sneak 0.4, sprint 1.35) × unseen × scent, where
  unseen is BEHIND_NOTICE 0.5 for a sneaker in the blind arc and `COVER_NOTICE` 0.45 when `sense.hidden` (the smaller of
  the two), and scent is `scentFactor(s)` = 1 + `SCENT_UPWIND` 0.8 s upwind (×1.8 at full strength), 1 + `SCENT_DOWNWIND`
  0.15 s downwind (×0.85). Scent counts behind cover too. Without `sense` the old distances stand (the guide's table, the
  pigs, the fish). The bear's `bearRange` takes the same senses.
- **Stillness** (`Animals._stalked`, a wild animal that is not lured, fed or running): a walking or sprinting player inside
  the distance is run from at once, as before. A crouching one makes it suspicious (`a.suspicion` 0..1): while they move
  (horizontal speed over `STILL_SPEED` 0.25 m/s) inside it, + `SUSPECT_RISE` 0.5 × (2 − d / distance) a second; when it
  sees a still crouching shape it has not accepted, at least `SUSPECT_WATCH` 0.3. From SUSPECT_WATCH it **stares**
  (`mode` 'watch': it stands and turns to face the player). Any movement it sees while it stares and faces them (within
  `WATCH_FACING` 0.6 rad), or suspicion reaching 1, makes it bolt (`_startle`, the herd with it). Otherwise suspicion falls
  `SUSPECT_SETTLE` 0.1 a second; at `SUSPECT_CALM` 0.1 it settles (idle again) and accepts the still shape
  (`a.accepted`) until the player moves. A player it cannot see who keeps moving near is heard until suspicion reaches 1.
  So a deer that turns round on a frozen hunter stares about two seconds and goes back to grazing; creep while it looks
  away. The stare is seen as the animal standing and turning to face the player with its head UP, and in the hint
  (§69.1: `headPitch` — the head group raised by the rig's `alert` while it stares, lowered to graze while it stands
  idle). Amends v0.16's "an animal that turns its head sees you at once".
- **Cues** (main): the animal hint `Doe is watching you — keep still` while it stares (any staring animal within
  `WATCHED_HINT_RANGE` 30 m when the crosshair is elsewhere: `The Doe is watching you — keep still`); stalking
  (crouched) the wild animal's hint carries the wind's word: ` · downwind of it` (scent < −`STALK_WIND_WORD`) or ` · it
  can smell you` (> STALK_WIND_WORD), which is `wind.WIND_CALM` 0.18 (§101.1: a scent that strong needs a wind the vane
  shows with its arrow, so the hint never names the wind while the vane says "Calm").
- **Not changed**: pigs (pigs.js keeps v0.16's blind side, no cover, wind or suspicion), fish, tame animals, the bear's
  warn and charge.
- Tests: `tests/unit/stalking.test.js` (the distances, scentOf, sight blockers, canSee, the look's interval and range,
  cover, the stare and settling, movement while watched, suspicion rising and freezing, the heard creeper, the wind both
  ways); `animals.test.js` and `fauna.test.js` now expect a still sneaker in front to be stared at (and run from when they
  move).

### 100.5 The guide

The Animals chapter gains "Keep still" (the stare, about two seconds to settle, the hint), "Cover and the wind"
(COVER_NOTICE, SCENT_UPWIND, SCENT_DOWNWIND, the wind's words), "Hold [RMB] to throw", "The bow" and "Arrows and wear"
(the recipes, DRAW_FULL_S, the draw's shares, 36.8 m/s and power 3, ARROW_BREAK_P, the bow's 100 shots); the Fish page
says a pond holds one fish for about every FISH_CELLS cells of water and to hold RMB to throw the spear; the controls
table's Hold RMB row adds the draw. handbook.test.js pins each number to its constant.

### 100.6 The bows and the arrows of every age; the darts retired (amends 100.2, 100.3, 100.5, §43, §46, §60, §69, §76, §80, §94, §98.5)

The user (2026-11-16): "Crude bow (replaces darts): requires twine and sapling (new item). Recurve bow: requires treated
staves + rawhide (sinew). Better velocity, distance, and accuracy. All bows can be used with arrows with arrowheads from
all generations: stone, flint, copper, bronze, iron, and steel. Arrows have a chance of recoverability (greater chance of
recovery with metal over stone + flint)." "Twine" is the game's Cord. Where 100.2, 100.3 and 100.5 say otherwise, this
section wins; so it does over the darts as §60 (the Flint Dart), §69 (darts wound), §76 (the Fletched Dart, THROW_FLETCHED,
FLETCHED_BREAK_P, dartBreakP and its recipe), §80 (the seeds "after `fletched_dart`") and §94 (the darts at hand) describe
them: those items, recipes and constants are gone.

- **Items** (`items.js`): the Bow becomes `crude_bow` "Crude Bow" (tool, type 'bow', tier 2, durability 60, power 1; after
  the Flint Spear in TOOL_ROWS) and `recurve_bow` "Recurve Bow" (type 'bow', tier 4, durability 220, power 1; after the
  Bronze Sword). Materials: `bow_stave` (stack 4, kept), `treated_stave` "Treated Stave" (4), `sapling` "Sapling" (16),
  and six arrows of stack 16 — `stone_arrow`, `flint_arrow`, `copper_arrow`, `bronze_arrow`, `iron_arrow`, `steel_arrow`
  ("Stone Arrow" …) — then §103's `spyglass` (and §102's `compass`, the last material). The `arrow`, `flint_dart` and
  `fletched_dart` items are gone. 279 items with §102's Compass: 36 tools, 60 materials, 55 foods, 3 heals, 5 wear, 120
  blocks.
- **Old saves** (`ITEM_ALIASES`): `bow` → `crude_bow`; `arrow`, `flint_dart`, `fletched_dart` → `flint_arrow`. A stack
  read under a new key keeps its wear, at most the new item's durability (`items.carriedWear`: a Bow of 80 uses is a
  Crude Bow of 60): `storage.checkStack` (a note, not a drop), `inventory.withCurrentKey`, `LooseItems.load`; Creative
  hotbar picks read through `normalizePick`, typed names through `resolveItem`.
- **The Sapling**: untouched (`natural`) leaves — oak, spruce, birch — broken with anything but an axe (by hand, with a
  knife) give one with `harvest.SAPLING_LEAF_P` 0.12 (a third drop group after the lop and the nut: `[when('axe'),
  when(null, sapling)]`); an axe lops the shoot with the leaves. Picking a ripe Hazel Thicket with R gives one with
  `SAPLING_HAZEL_P` 0.2 (a roll after the nuts).
- **Recipes** (`crafting.js`; 135 in all with §102's Compass: 44 at hand, 28 at the stump, 27 at the kiln, 5 at the
  bloomery, 18 at the forge, 5 at the workbench, 8 at the lab):
  - hand: `stone_arrow` stick + rock + feather → 4, hammer 1, 3 s; `flint_arrow` stick + flint + feather → 4, hammer 1,
    3 s (the darts' and the Arrow's recipes are gone);
  - stump: `crude_bow` sapling + 2 cord, knife 2, 6 s (right after the flint tools); `bow_stave` #log → 2, axe 1 + knife 2,
    6 s (a stave is split from a log, no longer shaved from two sticks); `recurve_bow` treated_stave + 2 rawhide + cord,
    knife 3 (copper or better), 20 s; §103's `spyglass`. The user's "basic survival items": both are made at the stump
    as soon as their parts exist, not at the circuits' Workbench (steel bars, copper wire, a steel hammer);
  - kiln: `treated_stave` bow_stave + #fuel, 30 s; `copper_arrow` / `bronze_arrow` 4 stick + 4 feather + the ingot +
    coal → 8, crucible 0 + mold 0 (as the cast tools), 20 / 25 s;
  - forge: `iron_arrow` / `steel_arrow` 4 stick + 4 feather + wrought_iron / steel_bar + charcoal → 8, hammer 4 / 5 (as
    the forged tools), 25 / 30 s.
- **Arrows** (`looseItems.js`): `ARROW_KEYS` (stone … steel), `ARROWS[key]` = `{ head, power, hitKeep, missKeep }`:
  power 2, 3, 3, 4, 5, 6; kept after a hit 0.35, 0.5, 0.7, 0.75, 0.85, 0.9; after a miss 0.85, 0.9 and `METAL_MISS_KEEP`
  0.97 for every metal. `arrowOf`, `hitBreakP(key)` = 1 − hitKeep, `missBreakP(key)` = 1 − missKeep (0 for anything that
  is not an arrow; replaces `dartBreakP`). **The rolls are LooseItems'** (its seeded `random`, real items only — a
  Creative ghost never breaks): after `env.onHit` a real arrow breaks with hitBreakP (gone; `env.onBreak(it, 'hit')`); a
  real arrow still a projectile (power > 0) that strikes the ground or a wall breaks with missBreakP (`_missBreaks`,
  `onBreak(it, 'miss')`), once — a hit spends its power, so it never rolls again. main's onBreak puffs a few splinters.
  By hand (G) an arrow is chucked (THROW_CHUCK: no power, never rolls). `pickArrow(count)`: the first of
  `ARROW_PREFERENCE` (steel, iron, bronze, copper, flint, stone) the count has, else null.
- **Bows**: `BOWS[key]` = `{ drawS, speed, spreadDeg, gravity }`: crude_bow 1.0 s, 28 m/s, 3°, 0.6; recurve_bow 1.2 s,
  42 m/s, 0.8°, 0.5. `bowShot(bow, arrow, f)` → `{ speed, power, gravity, spread }`: `drawnThrow({ speed: bow.speed /
  DRAW_SPEED_FULL, power: arrow.power }, f)` — so a full draw flies at the bow's speed exactly and hits with the arrow's
  power, and a tap gets the same 40/115 of the speed and 40 % of the power as a throw — the bow's gravity share and its
  spread in radians. `spreadDir(dx, dy, dz, spread, random)`: a direction uniform over the cap within `spread` of the aim.
  `drawFraction(heldS, fullS = DRAW_FULL_S)`; `drawOf(key)` → `{ bow, shoots, base, fullS }`: a spear `{ false, key,
  THROW_SPEAR, DRAW_FULL_S }`, a bow `{ true, null, null, its drawS }`, anything else (an arrow in hand too) null.
  THROW_ARROW, ARROW_GRAVITY, ARROW_BREAK_P, DART_KEYS, THROW_DART, THROW_FLETCHED and their break chances are gone.
- **Main**: the draw keeps its full time: drawStep tells `DrawHold` the full draw of what is in hand (`DrawEnv.fullS` =
  `drawOf(key).fullS`), the press keeps it (`DrawHold.fullS`), the release's `f` is `drawFraction(held, fullS)` and
  `draw.share` (main's `drawShare()`) is the same while drawing — used by the ring, the zoom, the arm and the hints, so a
  Recurve Bow is fully drawn at 1.2 s. On the press `DrawEnv.noArrows` is `bow && bowArrow() === null` (no arrow of ANY
  age: Creative never). `bowArrow()` is `looseItems.bowArrowFrom({ survival, count: pack.count, hotbar })`: Survival
  `pickArrow(count)`; Creative the best arrow on the Creative hotbar, else `DEFAULT_ARROW` 'flint_arrow' (it takes none:
  a ghost). A Place press with a bow and no arrow says `NO_ARROWS_HINT` "No arrows: make them by hand from a stick, a
  rock or a flint, and a feather". The release takes that arrow from the pack (Survival), shoots it along `spreadDir` of
  the look by the bow's spread, at bowShot's speed (plus the player's velocity, lifted 0.5 m/s) with its power and
  gravity; the bow wears 1. The hint is `looseItems.bowHint(bow, arrow, survival, count)`: `Crude Bow · Flint Arrows (12)
  · Hold RMB to draw` (Creative without the count; `Crude Bow · no arrows in your pack`); on a tablet "Hold Place to
  draw" (§97.2).
- **Art** (`itemArt.js`): the Crude Bow is the old Bow's shape in olive sapling with a leaf bud on each limb, cord knots
  for nocks and a cord-wrapped grip; the Recurve Bow a dark treated stave with a pale rawhide back, tips curling away from
  the string and a leather grip — both mirror-symmetric with the grip at the bottom middle (`heldGrip` 'tool', [8, 11],
  turn 0). The Treated Stave is the stave darkened and scorched with a wisp of smoke; the Sapling a leafy shoot with a root
  ball; each arrow stands point up (`paintArrow`): its head in its age's colours (a warm chert for stone, the tier
  palette otherwise; steel's glint), cord-bound when knapped, socketed when metal; grey-brown vanes for stone, russet for
  flint, copper and bronze, white for iron and steel. Arrows are wielded (`heldWielded`: a tool or an arrow), held by
  the shaft near the nock.
- **Picker** (amends §98.5): Weapons = Swords; the spear; **Bows & Arrows** (crude_bow, recurve_bow, the six arrows); the
  rock (the Darts family is gone). Wood & Fibre = stick, sapling, bow_stave, treated_stave, plant fibre, cord, birch bark.
  Tools gains the spyglass after the handbook. Each arrow is found by "archery", "shoot", "ammunition", "fletched";
  "dart" finds the Flint Arrow (its old keys).
- **Purpose lines**: the sapling, both staves (the Treated Stave "Backed with rawhide at the Work Stump: a Recurve Bow."),
  both bows, each arrow; the Work Stump's is "Workplace: flint tools, bows, planks, leather, powder, wire."; the
  Workbench's stays "Workplace: switches, buttons, boards, batteries, and the Lab."
- **The guide**: after the hunting tables the Animals chapter has four pages — "Hold [RMB] to throw" (a spear),
  "The bows" (the Crude Bow from a sapling and where saplings come from; the Recurve Bow's stave, kiln and stump; the
  `bows` table: full draw, arrow speed, spread, shots), "Arrows" (every bow shoots every arrow, the best first; the
  recipes; the `arrows` table: power, kept after a hit, kept after a miss) and "Arrows and wear". The throws table loses
  its dart rows (stone, spear, anything else). The darts are gone from the guide (deer, birds, zombies, the controls).
  handbook.test.js pins each number to its constant.
- **Build tree**: unchanged code; the Work Stump's unlocks show the Crude Bow, the stave, the Recurve Bow and the
  Spyglass, the Kiln's the Treated Stave and the cast arrows, the Forge's the forged ones — none of them behind the
  Workbench, so none waits on the circuits.
- Tests: `tests/unit/bows.test.js` (powers and the keep chances, seeded hits and misses, ghosts and chucks never rolling,
  the bows' stats and shots, the spread cone, the recurve's reach, the arrow taken from the pack and chosen in Creative,
  the bow's hint, main's wiring of the shot read from the source, the sapling's drops, old saves' Bow, Arrow and darts,
  the grips); `tests/unit/drawHold.test.js` (the Recurve Bow's 1.2 s full draw); the pinned counts in items, crafting, homestead, plantsNotFood, itemArt,
  pickerModel, handbook and survivalData move.

## 101. The wind drawn: the indicator, the rain, the smoke and the pennant — `src/windDrawn.js` (PURE), `src/pennants.js` (PURE), `src/pennantRenderer.js` (three), `src/rainRenderer.js`, `src/campfireRenderer.js`, `src/particles.js`, `src/hud.js`, `src/blocks.js`, `src/tiles.js`, `src/items.js`, `src/crafting.js`, `src/purpose.js`, `src/pickerModel.js`, `src/handbook.js`, `src/main.js`, `src/diagnostics.js`, `index.html`, `src/styles.css`

The user (docs/DESIGN-hunting.md): "introduce wind direction and strength as a visual indicator … It should also affect
graphics (flag furling, rain direction, etc.) and can later affect sailing." The wind itself is `wind.js` (`windAt`, from
the world's seed and clock, so every player on a server feels the same wind with nothing on the wire); main works it out
once per clock tick in `windNow()` (stronger in the shower on the player's biome as it is shown — `weatherFx.shown`, the
biome's rain eased over `RAIN_SHOWN_TAU_S` 2.5 s, so walking into a biome the shower does not fall on eases the wind
down with the rain instead of dropping it at once, every flag and smoke column with it; worked out again when that
changes too, so with the clock frozen by `?time=` a shower still raises it) and everything here draws THAT wind:
nothing else calls `windAt`. Directions follow wind.js: `(x, z)` is the unit vector the wind blows TOWARD.

### 101.1 What is drawn of it (`windDrawn.js`, PURE)

- **One calm**: `wind.WIND_CALM` 0.18 (above `WIND_MIN` 0.08) — below it `windWord` says 'calm' and the vane "Calm"
  with no arrow (`VANE_LEVELS[0]`), nothing drawn moves (`DRAWN_CALM`), the pennant hangs (`PENNANT_LIFT_FROM`) and the
  stalking hint names no wind (main `STALK_WIND_WORD`, §100). All four are that one constant, so the vane never says
  "Calm" while the smoke drifts, a flag lifts or the hint says the animal can smell you.
- `drawnStrength(wind)` 0..1: 0 up to `DRAWN_CALM` (= WIND_CALM), then rising evenly to 1 at full strength. A calm is
  still: the smoke rises straight up, the rain falls straight down, the pennant hangs.
- `windAir(wind)` → `[x, z]` m/s: the drawn air smoke and light particles move in, downwind, `AIR_MS` 3.2 ×
  drawnStrength (the real 12 m/s would tear a campfire's smoke out of sight in a second).
- `smokeDrift(age, airX, airZ)` → how far a puff `age` seconds old has drifted: it starts at rest and takes the air's
  speed at `SMOKE_CATCH` 1.2/s, `air × (age − (1 − e^(−k·age))/k)`, so a column leaves the fire upright and bends over
  downwind as it rises. `smokeRise(wind)`: it rises up to `SMOKE_FLATTEN` 35 % slower in a full wind.
- `dropDrift(wind, snow, fallSpeed)` → a falling drop's sideways velocity: a raindrop leans `RAIN_LEAN_MAX` 0.55
  sideways metres per metre fallen (about 29°) × drawnStrength; a snowflake drifts at `SNOW_DRIFT_MS` 2.2 m/s ×
  drawnStrength whatever its fall speed (1.1–1.9 m/s), far more. `dropSwirl(wind, snow)`: a gust swirls a drawn drop to
  and fro by up to `RAIN_SWIRL_M` 0.14 m (a flake `SNOW_SWIRL_M` 0.5 m) × gust × drawnStrength.
- `timeInCircle(x, z, vx, vz, cx, cz, R)`: how long a drop moving at (vx, vz) has been inside the circle when at (x, z).
- The HUD's vane: `vaneAngle(wind, yaw)` radians clockwise from the top of the dial — where the wind blows as seen from
  where the player looks (they look along (−sin yaw, −cos yaw)): 0 at their back, π in their face, π/2 from their left
  to their right. It turns by −d when the player turns right by d: it stays fixed to the world. `vaneLevel` 0 calm, 1 a
  light breeze, 2 a breeze, 3 a strong breeze (`VANE_LEVELS` WIND_CALM 0.18 / 0.4 / 0.7, wind.windWord's words),
  `vaneWords` "Calm" or "A light breeze from the west" (windWord + windFromWord), `vaneView(wind, yaw)` → `{ angle
  (whole degrees 0..359), level, gust (gust ≥ VANE_GUST 0.35, never in a calm), words }`.

### 101.2 The indicator (`hud.setWind`, `#wind-indicator`)

- A small glass capsule (the §97 tokens: `--glass-control`, a soft rim, the shine, a 12 px blur written twice) at the
  top centre: at 6 px in Creative, at 28 px in Survival (under the calendar line, 6–24 px). On a tablet narrower than
  900 px it keeps clear of the top bar like the calendar line: at 88 px, 110 px in Survival. Both modes; it lies under
  the dark of sleep and every menu like the rest of the HUD.
- Inside: a 22 px dial (`svg.wind-vane`: a faint ring, a calm dot, and `g.wind-arrow` — a white shaft, a honey head
  pointing where the wind goes, two tail feathers) and `span.wind-words`. `setWind(view)` sets the arrow's
  `transform="rotate(angle) scale(VANE_SCALE[level])"` (0.6, 0.72, 0.86, 1: the stronger, the bigger), one level class
  of `VANE_CLASSES` ('wind-calm' hides the arrow and shows the dot), `wind-gust`, the words, the svg's title and the
  element's `aria-label` ("Wind: A breeze from the west"). null hides it. The DOM is touched only when the angle (whole
  degrees), the level, the gust or the words change. A page without the element gets one made in #hud.
- It sways: `.wind-sway` rocks ±5° (light, 2.6 s; breeze 1.4 s), ±9° (strong 0.8 s, a gust 0.4 s); no motion under
  `prefers-reduced-motion`; a solid tint where glass cannot be drawn or is not wanted.
- main, once a frame in `stepWeather` (after this frame's shower is known): `hud.setWind(vaneView(windNow(), viewYaw))`,
  where `viewYaw` is the yaw of the view on screen — `cam.yaw` from `viewCamera` (§91), which `renderFrame` works out
  before the weather: `controls.yaw` in first person and behind, turned by π in the Front view, which looks back at the
  avatar (§102 amends: the arrow read against the screen, not the avatar's facing).

### 101.3 The rain leans, the snow drifts, the smoke drifts

- **Rain** (`RainView.wind`, amends §84.5): a drop's sideways velocity is set at its birth (`RainField.vx`, `.vz`,
  dropDrift) and it moves with it. A slanted drop still lands where its column was looked at: it is born upwind of its
  landing, at the top of the cylinder or where its path enters the cylinder's side (`RAIN_ENTRY_RADIUS` =
  RAIN_RADIUS + 1, timeInCircle), whichever it reaches first going back. Its path is walked first (about every
  `RAIN_PATH_STEP` 0.5 m sideways, at most `RAIN_PATH_STEPS` 12 looks, from the remembered columns): a drop whose path
  would pass under any column's cover (its rain floor; leaves let it through) is not born — the lee of a wall or a hill
  is a rain shadow. In flight a slanted drop that runs into a column's cover (a roof's corner between two looks) stops
  there: the column as remembered, however old (`_known`; a stale column is never looked at again for this), or, never
  seen, looked at while the update has looks left; with none left it stops (it cannot be told clear, as an unknown
  column blocks a birth). So no drop is ever under a roof or inside a wall, in any wind, standing or walking. A streak's
  tail trails back up its path (upwind); a flake stays a square. A gust swirls the drawn drops (`RainField.swirl`,
  `RAIN_SWIRL_RATE` 2.3 rad/s). Without `wind`, or in a calm, the field does exactly what it did (the same rolls, the
  same drops). The column cache is keyed by (q, r) packed into one number. When it holds `RAIN_COLUMNS_KEPT` columns it
  forgets those whose centre is farther than `RAIN_COLUMNS_NEAR` (RAIN_RADIUS + 3 = 13 m) from the eye — the ones walked
  away from — and keeps the near ones (about 600: every column a drop in the air or a birth can be in; were they ever
  all of it, it is emptied). Emptied all at once, the drops in the air would spend every look on columns already crossed
  and none would be born for half a second, every few seconds of walking in a wind (the rain halving, and drops
  unchecked against walls). A frame of heavy rain in a full gusting wind costs about 0.2 ms (still: about 0.08 ms).
- **Campfire smoke** (`campfireRenderer.setWind(wind)`, amends §32): each puff is offset by smokeDrift(age, windAir) and
  rises at SMOKE_RISE × smokeRise; the flame tongues lean downwind about their base (a shear of 0.22 × drawnStrength
  metres per metre of height, flickering). Without setWind (or in a calm) the smoke is as before.
- **Particles** (`particles.setWind(x, z)`, amends §34.5): drag pulls a particle's sideways velocity toward the air's
  (× its kind's `wind`, `PARTICLE_WIND`: smoke and steam 1, leaves 0.6, dust 0.15, sparks and infall 0) instead of toward
  rest; in still air nothing changes. Every smoke the game makes (a fire, a kiln's job, a burning zombie, a blast) drifts
  downwind.
- main gives them the wind in `stepWeather` (the rain's view gets `wind`; `particles.setWind(...windAir(wind))`,
  `campfireRenderer.setWind(wind)`); both modes.

### 101.4 The Pennant (`pennants.js` PURE, `pennantRenderer.js`)

- **Block** `PENNANT` 178 (appended; `BLOCK_COUNT` 179) "Pennant": walk-through like the torch (not solid, not opaque,
  cutout, `cullSame` false), `meshed: false` (pennantRenderer draws it), a flat icon, sound 'cloth', placeable in both
  modes, in PICKER_ORDER after the Rain Barrel (121 placeable blocks) and in the picker's Camp & Crafts section after the
  Rain Barrel (search also by "flag", "banner", "wind", "windsock", "weather vane"). **Tile** `PENNANT` 107 `pennant`: its
  picture on clear — a two-pixel wooden pole on a small stone foot, a honey knob, a honey pennant with a teal band
  (`TILE_IDS` 198). **Item** `pennant` (a block item, stack 64; with §100's three and §102's Compass, 272 items and 120
  block items: §100.3). **Recipe** `pennant`, by hand, 3 s: `stick + cord + #cloth`, the new tag `cloth` = grave_rag,
  rawhide, leather (the cheapest first; "Rag or Hide", "a rag or a hide"); with §100's three and §102's, 129 recipes, 45
  at hand (§100.3). **Purpose**: "Shows the wind. Stalk game with the wind in your face."
- **Harvest**: `set([B.PENNANT], 0.4, null, 0, SELF_DROPS)` in harvest.js — it pulls up by hand in 0.4 s, no tool, and
  comes away whole.
- **Tracker** `Pennants`: like the campfires, main seeds it from `World.edits` on load (`loadFromEdits`) and keeps it in
  step through `onBlockChange`; and through `World.onChunkGenerated`: `onChunkLoaded(cq, cr, world.edits,
  world.getBlock)` drops the chunk's tracked pennants that are gone and adds every PENNANT in its edits. On a server a
  cell another player changes in a chunk not generated here is kept as an edit (`applyServerCell` → importEdits, no
  onBlockChange): without this, their pennant would never be drawn and one they pulled up would stay as a ghost. The
  campfires (§32, not meshed either) are kept in step the same way: main calls `campfires.onChunkLoaded` beside it, so
  a fire lit there is drawn and one put out there leaves no flame over the ash (both read the chunk's edits with
  `coords.forEachEditedCellIn`). `nearest(x, y, z, maxDist, limit)` (to the middle of the pole, nearest first, ties by
  key). Each pennant `{ key, q, y, r, x, z, seed }` (`pennantSeed`, a phase in [0, 2π)).
- **The pole**: `poleHeight(blockAbove)`: `PENNANT_POLE_TALL` 1.75 m under open air, `PENNANT_POLE_SHORT` 0.95 under
  anything else (it never pokes into a block over it); radius `PENNANT_POLE_RADIUS` 0.04, six-sided.
- **The flag** (`flagRibbon(strength, gust, t, seed, length, hoist)` → `FLAG_FLOATS` numbers: PENNANT_SEGMENTS 8 + 1
  vertical columns, each top then bottom vertex, in the pennant's frame: +x downwind, +y up, +z across): `length` =
  `PENNANT_FLAG_LENGTH` 0.4 × the pole's height, the hoist `PENNANT_FLAG_HOIST` 0.22 × it, tapering to `PENNANT_TIP`
  18 % at the tip. Column 0 is the hoist on the pole, upright, its top at the origin. `flagLift(strength)`: 0 up to
  `PENNANT_LIFT_FROM` (= WIND_CALM 0.18), rising quickly (1 − (1 − x)²) over `PENNANT_LIFT_SPAN` 0.52 to 1 at 0.7 — limp
  in a calm, lifting in a light breeze, straight out in a breeze. The root points `PENNANT_LIMP` 1.38 rad × (1 − lift)
  below the level, the fly droops `PENNANT_SAG` 0.35 × (1 − lift) more; a hanging flag's columns lean with the droop
  (`PENNANT_COLUMN_LEAN` 0.5, growing over the first third) so the cloth never folds onto itself. A wave runs from the
  pole to the tip (1.2 waves along it): `flagWave` ω = 2.5 + 9·strength + 6·gust rad/s, sideways reach at the tip
  `length × (0.06 + 0.14·lift + 0.12·gust)` (a calm still sways a little), with a small up-and-down ripple while it
  stands out. Deterministic in its arguments.
- **Drawn** (`createPennantRenderer(scene, { capacity = PENNANT_MAX_MODELS 24 })`): group 'pennants' — InstancedMeshes
  'pennant-feet' (a small stone hex foot), 'pennant-poles' (a unit hex prism scaled to the pole's height) and
  'pennant-knobs' (a honey hex knob on top), Lambert; and 'pennant-flags': ONE non-indexed geometry holding every flag
  (FLAG_TRIANGLES 16 triangles each, positions rewritten every frame, honey with a teal band over segments 3–5, a colour
  per triangle), `MeshLambertMaterial({ vertexColors, flatShading, side: DoubleSide })` — the facets catch the light as
  the wave runs along it. Four draw calls however many pennants; no light. The flag's root sits on the pole's downwind
  face, its top `PENNANT_FLAG_DROP` 0.05 under the pole's top, turned so +x runs downwind. `sync(near, wind, t,
  heightOf)`, `count()`, `prewarm` (prewarm.compileHidden of the group), `dispose`.
- main: `pennantRenderer` is created with the other renderers, before every prewarm, and pre-warmed with them; each frame
  after the campfires: `pennantRenderer.sync(pennants.nearest(eye, PENNANT_MODEL_RANGE 64, PENNANT_MAX_MODELS) in loaded
  chunks, windNow(), fxTime, (p) => poleHeight(block above p))`.
- **Handbook**: "Seasons and rain" gains a fifth page, *The wind*: how it changes, the vane (up: at your back; down: in
  your face; bigger and shaking in a gust; a dot in a calm; the words), the rain leaning and the rain shadow, the smoke,
  the Pennant and its recipe, and "Stalk them with the wind in your face."

### 101.5 The screenshot aid, and what was left

- `?scene=wind` (with `?autoplay=1`, use `?nosave=1`): `diagnostics.WIND_SCENE` — a lit campfire 4.5 cells ahead and 1.2
  to the left, a Pennant 4 ahead and 1.3 to the right, a second Pennant 9 ahead and 3 to the left, each on cleared ground
  floored with stone (`main.buildWindScene`). `?scene=wind-rain` the same, with the rain forced (`weather.force('rain')`,
  which also raises the wind; as a screenshot aid the shower is at full strength at once, the sky grey and the field
  run 150 steps, since a headless browser may draw a frame only every few seconds). `?time=` picks the moment and so
  the wind (with `?time` the clock is frozen: the wind holds still, the flags still wave). `readSceneParam` accepts
  'wind' and 'wind-rain' (§69.1: and 'animals', 'animal-variants').
- Not done: leaves and tall plants swaying with the wind. It wants a vertex displacement in the chunk shader that knows
  which vertices are leaves or plant tips, and the mesher marks nothing of the kind; left for later.
- Tests: `tests/unit/windDrawn.test.js` (the pure helpers, the one calm, the vane on the page and on the screen in every
  view, the rain in the wind and its rain shadow and cost, walking past walls through trims of the column cache, the
  smoke and the particles, the flag's pose against the strength, the tracker (and a server's cells in a chunk not
  generated here), the renderer, the block / tile / item / recipe / picker / purpose / handbook entries, main's wiring
  and its eased shower); `tests/unit/rainRenderer.test.js` (a full cache forgets only the far columns);
  `tests/unit/wind.test.js` (WIND_CALM, no dawn calm); `tests/unit/campfires.test.js` (a fire lit or put out in a chunk
  not generated here, against a real World; the Pennant among the blocks not meshed); `tests/unit/harvest.test.js` (the
  Pennant under §99: a quick pull by hand, never slow, never hard work); the pinned counts in wave0, tiles,
  items, crafting, pickerModel, pickerUI, atlasIcons, homestead, flora, plantsNotFood, farming, aquifer, waterLaws and
  handbook move by one.

## 102. The compass — `src/compass.js` (PURE), `src/hud.js`, `src/styles.css`, `src/items.js`, `src/crafting.js`, `src/itemArt.js`, `src/purpose.js`, `src/pickerModel.js`, `src/handbook.js`, `src/main.js`

The user: "Let's add basic survival items to the crafting menu: compass: require iron. When in the inventory, a N
indicator displays on the player's HUD." North is the world's −z everywhere in the game (wind.js `windFromWord`: yaw 0
faces north, east is +x); the compass shows it on §101's wind vane.

### 102.1 The item and its making

- **Item** `compass` "Compass": a material (`kind: 'material'`), stack 1, appended to the materials after the seeds
  (with §100's Bow, Bow Stave and Arrow, 272 items: 35 tools, 54 materials, 55 foods, 3 heals, 5 clothes, 120 block
  items — §100.3). It is no tool and has no durability: it never wears, and does nothing in the hand. Its name ends in
  "s" but is one thing (items.test's plural check lists it beside the Bellows; `itemName('compass', 1)` is "Compass").
- **Recipe** `compass`, at the **Forge** (the iron age): `wrought_iron + copper_ingot + glass_shards` → `compass`, tool
  `hammer 4` like the other forge work, 20 s — a magnetised iron needle in a copper case under a glass face. With §100's
  three, 129 recipes (forge 16; §100.3). Wrought iron comes only from the Bloomery's bloom, so the compass needs iron.
  Glass Shards come only from breaking a placed Glass block (harvest.js; Glass is made at the Bloomery and never
  generated), so the build tree's reachability (progression.test, §77) models it: whatever is placed can be broken
  again, its drops those of an edited cell (no `natural` ones).
- **Picture** (itemArt, a material painter after the seeds): a round copper case (the copper tier palette, lit top-left)
  with a little bow on top, a blue-grey glass face with a glint, and the needle across it on the diagonal — red to the
  north (up and right), white to the south — on a dark pivot. Held in the hand it is a lump (heldItem.js, no haft).
- **Purpose** "Carry it, and the wind vane shows north." (also its picker line, `blurbFor`).
- **Picker**: Creative's Tools section, after the Casting Mold and before the Survival Handbook
  (`PICKER_ITEM_SECTIONS`); search also by "north", "direction", "navigation", "needle" (`PICKER_ITEM_ALIASES`).
- **Build tree**: nothing to add — the Forge's column lists it among what the Forge unlocks, from the recipe.
- **Handbook**: the *Iron and steel* page: "The Forge also makes a *Compass*, an iron needle in a copper case under glass
  (Wrought Iron Bar, Copper Ingot and Glass Shards). Carry it anywhere in your pack, and an N on the wind vane at the
  top of the screen shows where north lies." (the inputs from the recipe); *The wind* page: "With a *Compass* in your
  pack, an N on the dial shows where north lies." The Forge's recipe table gains the row.
- survivalData's "good for something": a compass is carried (`uses.add(COMPASS_KEY)`).

### 102.2 Carried, and where north lies (`compass.js`, PURE, no imports)

- `COMPASS_KEY` 'compass'.
- `compassCarried(survival, packSlots, hotbar, cursor = null)`: in **Survival**, a stack of it in ANY pack slot
  (`Pack.slots`, all 27: the hotbar row is slots 0–8, so it counts too; the worn slots are not pack slots), or on the
  pack screen's cursor (`SlotSession.cursor`: a compass being moved from slot to slot never leaves the pack, and
  closing the screen puts it back — so the N does not blink out, nor the capsule shrink, under the drag); the Creative
  hotbar is not read.
  In **Creative** — and on a **server**, which is Creative (§96) — a slot of the Creative hotbar holds the compass's item
  pick (§98: a hotbar slot may hold an item key); the pack and the cursor are not read. Null inputs: false.
- `northAngle(yaw)`: where north lies on the HUD's dial, radians clockwise from the top (the way the player faces), in
  (−π, π]. The player looks along (−sin yaw, −cos yaw); north (0, −1) is cos yaw of the way ahead and sin yaw of the
  way to their right, so the bearing is yaw itself, wrapped — exactly windDrawn.vaneAngle of a wind blowing north.
  Facing north (yaw 0): the top; facing east (+x, yaw −π/2): the left; facing west: the right; facing south: the
  bottom. Turning right by d turns it by −d: it stays fixed to the world, like the wind's arrow.
- `northDeg(yaw)`: that in whole degrees 0..359 (NaN yaw: 0). `northView(carried, yaw)`: `northDeg(yaw)` while
  carried, else null — what main hands the HUD.
- "Where the player looks" is the view on screen: the yaw main hands these is the camera's (`viewCamera`, §91), as for
  the wind's arrow (§101.2) — the avatar's own in first person and behind, turned by π in the Front view, which looks
  back at the avatar. Read against the screen, the N is always where north is.

### 102.3 The N on the vane (`hud.setNorth`, `styles.css`)

- `hud.setNorth(deg|null)`: `deg` is north's bearing in degrees clockwise from the top of the dial (rounded, taken mod
  360); null is no compass. The DOM is touched only when the whole degree, or whether there is a compass, changes. A
  page without `#wind-indicator` gets one made (as `setWind` does); the N may be told before the wind (the capsule stays
  hidden until `setWind` shows it).
- With a compass the capsule gains the class `wind-compass` and the dial grows a rim: the svg's viewBox goes from
  `VANE_BOX` ('-12 -12 24 24', 22 px) to `COMPASS_BOX` ('-19 -19 38 38', 36 px), so the ring (r 10.5), the calm dot and
  the arrow keep their size on screen, and `.wind-indicator.wind-compass` is 38 px tall (the dial and the capsule's
  1 px rim; `padding-left: 0`, `gap: 8px` before the words). Its round end is concentric with the dial.
- `g.wind-north`, put in under the arrow (the arrow is never hidden by it): `path.wind-north-tick` — a red radial tick
  from r `NORTH_TICK` 6.4 to 9.4 (inside the ring), `transform="rotate(deg)"` — and `text.wind-north-letter` "N",
  `font-size` `NORTH_LETTER_SIZE` 10.5, text-anchor middle, UPRIGHT whatever the bearing: its x, y are
  `northLetterAt(deg)` — the middle and the baseline that put the capital's centre `NORTH_LETTER_R` 13.4 out at that
  bearing (baseline 0.35 em below the centre), to 0.01. The whole letter stays inside the capsule's round end at every
  bearing. Style: white, 800 weight, `var(--ui-font)`, a dark 1.6 px outline drawn under the fill (`paint-order:
  stroke`); the tick `#ff5a48`, 2.2 wide, round caps. Glass, the capsule's places (desktop, Survival under the calendar
  line, `html.touch` and the narrow tablet), the sway and the reduced-motion and no-glass fallbacks are §101's,
  unchanged.
- Without a compass (null) the group is taken out of the svg, the class removed and the viewBox and size restored: the
  vane is exactly §101's.

### 102.4 main, and the screenshot aid

- In `stepWeather(dt, live, eyeY, viewYaw)` (`renderFrame` passes `cam.yaw`, from `viewCamera` just before), right
  after `hud.setWind(vaneView(wind, viewYaw, vaneNow))`, every frame, both modes and every state with a player (the
  pack screen too):
  `hud.setNorth(northView(compassCarried(SV, pack.slots, hotbar, packSession.cursor), viewYaw));` (a scan of 27 slots
  or 9 picks; the HUD skips unchanged degrees).
- `?hold=compass` (§91 / §98.4, with `?autoplay=1&mode=creative`) puts the compass in the Creative hotbar: the N shows.
  `?yaw=` (degrees) turns the view.
- Tests: `tests/unit/compass.test.js` (the item, recipe, art, purpose, picker, handbook lines and build tree; carried or
  not in Survival and Creative, and on the pack screen's cursor; the bearing against yaw and against vaneAngle, and in
  each view mode against cameraPose; the N appearing and going on the page, its place, the DOM writes, the stylesheet;
  main's wiring, the view's yaw included); `tests/unit/windDrawn.test.js` (the vane drawn with `viewYaw`);
  `tests/integration/progression.test.js` (placed blocks break again; the Compass behind the Forge and behind Glass);
  the pinned counts in items, crafting, itemArt, pickerModel, handbook, homestead and plantsNotFood move by one.
## 103. The spyglass — `src/spyglass.js` (PURE), `src/items.js`, `src/crafting.js`, `src/itemArt.js`, `src/purpose.js`, `src/pickerModel.js`, `src/controls.js`, `src/commands.js`, `src/touchControls.js`, `src/hud.js`, `src/styles.css`, `src/diagnostics.js`, `src/main.js`, `src/handbook.js`

The user (2026-11-16): "Let's add basic survival items to the crafting menu: … spyglass: requires bronze + glass. Unlocks
spyglass zoom + zoom command when in the player's inventory". (§102 is the compass.)

### 103.1 The item

`spyglass` "Spyglass": a material of stack 1 that never wears (no durability; made one at a time, §99). Recipe at the
**Work Stump**: 2 bronze_ingot + glass (the block item) → 1, no tool, 15 s — a basic survival item, made as soon as there
are bronze and glass (not at the circuits' Workbench, which wants steel, copper wire and a steel hammer). Purpose: "Carry
it, and look through it to see far." (no key: the line shows in the pack and the picker on a tablet too). Its picture lies corner to corner: a leather eyepiece at the lower left, a narrow bronze draw tube and the
wide main tube with dark bands where they meet, the glass lens shining at the upper right; held as a lump. In the
picker's Tools after the handbook (search: telescope, zoom, lens, scope, far).

### 103.2 Carried, looked through (`spyglass.js`)

- `carriesSpyglass({ survival, count, hotbar })`: Survival — the pack holds one anywhere (`count('spyglass') > 0`);
  Creative — one of the Creative hotbar's picks is the item pick 'spyglass' (§98). Nothing else counts.
- `ZOOM_LEVELS` [2, 4, 8], `ZOOM_DEFAULT` 4. `zoomedFov(fov, z)` = 2·atan(tan(fov/2) / z) (everything z times bigger);
  `zoomLookScale(z)` = 1 / z; `wheelZoom(z, notches)` — scrolling up (negative) one level closer per notch, down farther,
  stopping at 2× and 8×; `parseZoomArg` ('2', '4x', '8×' → `{ zoom }`, 'off' → `{ off }`, none → `{ zoom: null }`, else
  null); `zoomLabel(4)` "4×"; `SPYGLASS_NEEDED` "You need a spyglass".
- `Spyglass`: `zoom`, `held`, `locked`, `shown` (the power the view shows). `step(dt, { carried, held })`: not carried,
  neither lasts (held and the lock end); then `shown` eases in log space toward `zoom` while `looking` (held or locked)
  and toward 1 after, at `ZOOM_EASE` 12/s (settled in about 0.3 s; snapped within 0.2 %). `lock(z|null)` (the power it
  has with null; a power not in ZOOM_LEVELS is ignored), `unlock()`, `toggle()`, `button()` (the tablet's Zoom button: not
  locked → locked at 2×; locked → the next power; after 8× → down; returns the power, 0 when down), `wheel(notches)` (only
  while looking: true when it used the wheel), `fov(base)`, `lookScale()`, `vignette()` = ln(shown)/ln 2 to at most 1,
  `handHidden` (looking, or shown > `ZOOM_HAND_AT` 1.05), `reset()` (not held, not locked, shown 1, the power back to
  ZOOM_DEFAULT).
- `glassPlace({ inHand, rightPressed, right, control, latched })` → `{ mine, held }`: Place is the glass's only with it in
  hand; a press on a circuit control without Shift (`control`) is the control's, and so is every frame while the control
  latch holds one (`latched`, §4.9: a Push Button stays pressed and the glass stays down); else `mine`, `held` = right.
- `glassHint({ looking, locked, zoom }, touch)`: not looking "Spyglass · Hold RMB or Z to look through it"; looking on a
  keyboard "Spyglass 4× · scroll: closer or farther"; on a tablet "Spyglass 4× · tap Zoom: closer" while kept up below 8×,
  "Spyglass 8× · tap Zoom to put it down" at 8×, and just "Spyglass 4×" while Place holds it (no wheel, no Z on a tablet).
- `serverZoomLine(line)`: the line to run on a server for a zoom command, else null — `/zoom …` always (`zoom` plus its
  words; mistakes get the usage), `zoom`, `zoom 4`, `zoom off` without the slash (a whole command: "zoom zoom!" is chat).

### 103.3 The keys, the look and the view (main, controls)

- **Z** (`ZOOM_KEY` 'KeyZ', in controls' GAME_KEYS) held while playing looks through it; so does Place held with the
  Spyglass in hand (`glassPlaceStep`, both modes, before the draw, through `glassPlace` with `latched: controlLatch.on`:
  a press on a circuit control without Shift, and the latch's hold after it, are left to the control — in Creative the
  frame then reaches `rightMouseStep` and `circuits.hold`; it lets go of any draw). Main steps it every frame (`stepSpyglass`, in renderFrame before the camera):
  `controls.setLookScale(spyglass.lookScale())`, `renderer.setFov(spyglass.fov(fov) + camFx.fov)` (after the eased
  sprint/draw FOV), `hud.setSpyglass`.
- **The wheel** while looking steps the power (`spyglass.wheel`); otherwise it picks the hotbar slot as before.
- **controls.js**: `lookScale` (1) and `setLookScale(s)` (clamped 0.01..1, non-finite 1): mouse movement and the touch
  `virtualLook` turn by it.
- **The view**: while the glass is up (`handHidden`) the camera is first person whatever `viewMode` says (`shownView()`:
  the third-person views would look at the back of the head), the first-person hand is put away (`showArm` false), and
  the crosshair, the hints and the HUD stay.
- **Hint** with the Spyglass in hand and nothing else to say: `glassHint(spyglass, touchOn)` — `Spyglass · Hold RMB or Z
  to look through it` (touch: "Hold Place, or tap Zoom, to look through it", §97.2), while looking `Spyglass 4× · scroll:
  closer or farther` (a tablet: the Zoom button's words, never the wheel).
- **Leaving a world** (`quitToTitle`, also when a server connection drops): `resetSpyglass()` — `spyglass.reset()`, the
  Place hold forgotten, `controls.setLookScale(1)`, `hud.setSpyglass(null)`: the next world opens with no eyepiece, the
  look at full speed and the power at 4×.

### 103.4 The zoom command (§26)

`zoom [2|4|8|off]` (args `choice:2|4|8|off`, min 0, **consoleOnly**; in help): through `ctx.spyglass` (`{ carried(),
lock(z), unlock() }`; absent: "there is nothing to look through here"). `off` → "zoom off" / "the zoom is already off"
(with or without a Spyglass). Otherwise without a Spyglass it fails `zoom: You need a spyglass — usage: zoom
[2|4|8|off]`; with one it keeps the glass up at that power (alone: the power it has) — "looking through the Spyglass at
4×: zoom off, Esc or a menu ends it; the wheel changes it". It lasts until `zoom off`, Esc or a menu: `setState` unlocks
it on every state but PLAYING and CONSOLE (the console is where it is typed), and losing the Spyglass ends it.
**On a server** (§96, Creative: a Spyglass on the hotbar) the console's lines are chat and commands are off, but the zoom
command changes only this player's view: main's `onLine` runs `serverZoomLine(line)` through the runner before the chat
(`zoom 4` and `/zoom 4` look; "zoom zoom!" is still said).

### 103.5 The tablet's Zoom button (§95, §97)

`TOUCH_BUTTONS.zoom` { 'Zoom', kind 'hook', hook 'onZoom' }, last in `TOP_BUTTONS`. `topButtonShown(id, view)`: every top
button, but Zoom only while `view.zoom`. `TouchView` gains `zoom` (a Spyglass is carried) and `zoomOn` (kept up: the
button is lit, `.on`). Main: `touchView.zoom = spyglassCarried()`, `touchView.zoomOn = spyglass.locked`; `onZoom` calls
`spyglass.button()` — a tap a power, 2×, 4×, 8×, then down (a tablet has no wheel) — and without a Spyglass says
SPYGLASS_NEEDED. TOUCH_WORDS rewrites "RMB or Z" as "Place, or tap Zoom,". The button stays in sight while the glass is
up: the eyepiece lies under #touch-ui (103.6).

### 103.6 The eyepiece (`hud.setSpyglass`, styles)

`#spyglass-overlay` (`aria-hidden`) is its own layer, made just before #hud in #hud's parent (first in #hud only when
the HUD has no parent): `position: fixed`, `z-index` 8 — over the canvas, under `#touch-ui` (9) and `#hud` (10), so a
tablet's top bar (Menu, Blocks, Camera, Chat, the Zoom button that puts the glass down), its stick and its buttons, and
the crosshair, the hints and the hotbar all draw over the dark ring. It holds `span.spyglass-power`. `setSpyglass({ amount, zoom }|null)`: opacity = amount in 1/32 steps, hidden at 0 or null, the
power ("4×") shown while visible; the DOM only on change. CSS: a `radial-gradient(circle closest-side …)` clear to 84 %, a
faint bronze rim at 88 %, near-black from 93 % — a round eyepiece the height of a landscape screen — `pointer-events:
none`; the power sits low inside it (36vmin under the middle, above the hotbar).

### 103.7 The screenshot aid, the guide, the tests

- `?zoom=2|4|8` (`diagnostics.readZoomParam`, `Params.zoom`): once the world has loaded, main locks the zoom at that power
  when a Spyglass is carried (Creative: `?hold=spyglass&zoom=4`).
- The guide: a page "The Spyglass" in Controls after "Dropping and throwing" (the recipe at the Work Stump, Z or RMB, four
  times nearer, the wheel's 2×, 4×, 8×, `zoom 4` / `zoom off` "on a server too", the tablet's button a tap a power); the
  keys-move table's `Hold Z` row; keys-hands' `Hold RMB` row "… draw a bow or a spear; look through a Spyglass". The
  workplaces page: the Work Stump "makes both bows and the Spyglass".
- Tests: `tests/unit/spyglass.test.js` (the gate in both modes, zoomedFov and the look's scale, the hold easing in and out,
  the wheel, the lock, the button's ladder, reset, controls' lookScale, the zoom command with and without a Spyglass and
  on a server, the touch button's visibility (lit and still shown while kept up), the hints per mode, the eyepiece's
  layer under the touch controls, Place on a latched control in Creative, the screenshot aid, main's wiring read from the
  source).

## 104. Characters, phase 2: the zombies, the Watcher and the figure, hex-faceted — `src/zombieModel.js`, `src/watcherModel.js` (PURE), `src/zombieRenderer.js`, `src/watcherRenderer.js`, `src/phantomRenderer.js` (three), `src/lightShader.js`, `src/avatarRenderer.js`, `src/pilotModels.js`, `src/gallery.js`, `src/diagnostics.js`, `src/types.js`, `src/main.js`, `README.md`

> **§107 amendment:** the figures are CHISELLED BLOCKS now: every hexagonal column, faceted head, pyramid, sweep and
> card described below has a rectangular cross-section (its rings, tapers and points kept), and the triangle counts are
> §107.4's. The painted atlases, the rigs, the poses and the renderers are unchanged. The Watcher keeps its hex bands.

Amends §39.2, §40.4, §61, §74, §86 (`SHIELD_ARM.twist`) and §87.5; follows §91 (docs/DESIGN-characters.md, phase 2). Only the look changes: the zombies'
colliders, heights, ray targets, behaviour, kinds and animation (`ARMS`, the lean, the limp, the lurch, the twitch, the shield,
dormancy, the ghosts' `renderScale` / `renderSpin`, the hurt and burn twins and their timing) are as before — only the hit
flash's colour is no longer red (§104.2); the Watcher's parts, sizes, motion and lights too.

### 104.1 The zombies' models (`zombieModel.js`, PURE)

- **Look.** Style A, hex-faceted, from the figure kit (figureKit.js), like the avatars: tapered hexagonal columns (legs,
  torso, neck, arms), a faceted head loft — gaunt: `ZOMBIE_HEAD` (a narrow jaw, hollow cheeks, a long skull; the alpha's
  `ALPHA_HEAD` a heavy square jaw) — with a heavy BROW (a wedge on the face plane, its ridge an overhang over the slits;
  the alpha's two in a V, a scowl), a nose wedge and hex ears; flattened hex hands (a palm and the fingers curled, flexed
  forward from the wrist, so a held-out arm's hand hangs limp); chamfered shoes. People, spooky not frightening: no blood,
  wounds, bones or fangs, and no red texel anywhere.
- **Hair** (`zombieHair(kind)` → `{ cap, clumps }` in the head's frame, the chin at the origin; pass 3 of the pilot): a
  scalp CAP built against the kind's OWN head loft (`figureKit.hairMass` over `ZOMBIE_HEAD` or `ALPHA_HEAD`; its points over
  the head's eight corners and straight behind and ahead, `ZOMBIE_CAP_RINGS` [0, 0.1, 0.2, 0.4, 0.55, 1] hairline to
  crown, 98 triangles), so the skull never shows through it — `zombieHairGaps(kind)` (avatarModel.hairGaps' ray test: head
  corners above the hairline outside the cap) is 0 for every kind (the alpha's square-jawed head once wore a child's
  tilted shell, and a pale strip of skull showed across its brow) — and a few CLUMPS lying on it (`figureKit.clump`):
  the walker's thin and receding (a flat cap high at the temples, two lank strands over the brow, straggles over the
  ears and at the nape); the runner's wild straw swept ONE way — a messy fringe across the brow to its left temple, the
  rest back over the crown and the sides, only the tips lifting off (never a crown of spikes); the alpha's long and dark
  (a cap down over the tops of the ears, two locks over the brow, a lock framing the face either side and two heavy ones
  hanging behind to the shoulders).
- **Kinds** (`ZOMBIE_MODEL_KINDS` walker | runner | alpha; anything else is a walker): the walker average (a faded flannel
  shirt torn at the hem, the sleeves and in two places, a sewn patch, a button gone; patched trousers frayed above a bare
  ankle; old shoes); the runner leaner (thinner limbs and torso; a thin tee with a faded band and rips, track trousers
  ripped at the knee, worn sneakers); the alpha bigger and heavier (its own rig: broad shoulders, thick limbs, a short thick
  neck; a long ragged coat open down the front, its tails below the hips, long sleeves with ragged cuffs, a turned-up
  collar, buttons; heavy boots). Faces (`paintZombieFace`): sunken hollows round narrow slits, bags, lit cheekbones over
  hollow cheeks, the nose's shadow; the walker's slits level with a dull glint (open but empty) and a slack mouth; the
  runner's uneven, a pale pinprick in each, one brow hitched, a tight grimace with a few pale teeth; the alpha's slanted
  down to the nose under a scowl, a hard mouth turned down. Earth and dust smudges on the cloth (`grime`, never red).
- **Parts and rig.** `zombieModel(kind)` (built once, shared; `buildZombieModel` builds afresh) → `{ kind, parts, rig,
  image, glow, tris, texels, atlas, dims }`. `parts` are `ZOMBIE_PARTS` — `leg` (from its hip: the shoe, the ankle, the
  trouser leg up past the joint), `upperArm` (from its shoulder: the arm and its sleeve, rounded over the shoulder),
  `foreArm` (from its elbow: the forearm, the alpha's cuff, the hand), `torso` (from the hips: the trousers' seat and belt,
  the shirt, the collar; the alpha's coat), `head` (from the head's pivot at the top of the torso: the neck, the head, its
  features and hair) — each at rest hanging straight, a closed solid wound outward, its uvs on the kind's atlas; `rects`
  (each skin's main rectangle in the atlas, for the tests). `rig` =
  `zombieRig(kind)` = `{ legX, legH, torsoH, shoulderX, shoulderY, upperL, foreL, wristL }` (metres before the kind's draw
  scale): walker 0.1, 0.84, 0.58, 0.205, 0.515, 0.3, 0.34, 0.245; the runner the same but legX 0.095 and shoulderX 0.19;
  the alpha 0.112, 0.84, 0.565, 0.245, 0.5, 0.3, 0.35, 0.25. `dims` = `{ headW, headD, headH (pivot to crown), eyeY (the
  slits over the pivot), foreW, height (feet to crown at rest) }`; the height is under ZOMBIE_HEIGHT (and over it − 0.15),
  at least 4.3 heads. `zombieRestGeometry(kind)` is the whole figure standing (the gallery, the pilot).
- **Budgets.** One zombie (the leg and the arms counted twice): walker 1,231, runner 1,289, alpha 1,298 triangles
  (tested: 900 < tris ≤ 1,320). One 256² atlas (`ZOMBIE_ATLAS`) and one 256² glow image per kind: 1.5 MB of textures for
  the three (2.1 MB with mipmaps). Built in ≈ 80 ms for the three (Node), once a page.
- **The atlas** (paintKit, sRGB bytes, row 0 at the top): bodies at `DENSITY.body` (96 px/m; the alpha's seat at half —
  under its coat, only the belt shows in the opening — but its shirt, the middle of its open front, at full density with
  a placket and small DARK buttons, a dark rim round a dull face: a pale 1.4-px button blurred by a mipmap read as a
  glowing smudge; nothing on that shirt is lighter than its lightest cloth), the head at `DENSITY.head`, shoes at 128;
  the rectangles packed tallest first, or — when that leaves no room — widest first, then largest first
  (`figureKit.Skin.pack`; a model that packed before packs exactly as before); alpha 0 where cloth is torn away (`ragged` hems, the coat's
  open front), so the renderer's alphaTest cuts them see-through. The cloth a shirt tint colours — the walker's and the
  runner's `shirt`, `sleeve` and `collar` — has alpha `TINT_ALPHA` (191) instead of 255; nothing else does, never on the
  alpha. Painted the same every time.
- **The glow image**, in step with the atlas: wherever the atlas is opaque, its own colour × `NIGHT_SELF_LIGHT` (0.22)
  cooled by `NIGHT_TINT` (0xd8ffe4) — a faint self-light that keeps a zombie's clothes readable on a moonlit night (a flat
  glow turned it into a glowing statue) — and over that the slits in `EYE_GLOW` (walker 0x4f8a58 a faint marsh green,
  runner 0xc4cb92 on its pinpricks only, alpha 0xbaa65a a pale gold; never red, never warmer than gold); black where the
  atlas is cut away. The renderer tints this light on the shirt as it tints the cloth (§104.2), so a crowd differs by
  night too.

### 104.2 The zombies drawn (`zombieRenderer.js`)

- **API unchanged**: `createZombieRenderer(scene, _atlasTexture, capacity)` → `{ sync(zombies, t = 0, dark = 1), count(),
  dispose(), group, prewarm(webgl, camera) }`; main's calls are as they were. Still exported: `ALPHA_SCALE`, `RUNNER_WIDTH`
  0.9, `SHIRT_TINTS`, `ARMS`, `WALKER_DROOP`, `RUNNER_COCK`, `TWITCH_*`, `twitchOf`, `SHIELD_*`, `shieldOf`, `GLOW_DAY`,
  `boxesGeometry` (the animals'), `zombieGeometries(kind)` (now the model's parts as BufferGeometries); the walker's joints
  as `LEG_H`, `LEG_X`, `TORSO_H`, `UPPER_L`, `FORE_L`, `ARM_L`, `SHOULDER_X`, `SHOULDER_Y`, and every kind's as `RIGS`.
  Gone: `skinBox`, `HEAD_W/H/D`, `TORSO_W/D`, `HAIR_PUFF`, `COAT_PUFF`, `MODEL_HEIGHT` (the model's `dims`).
- **Instanced per part.** Per kind and state the same five InstancedMeshes as §74 (`zombie-legs-<kind>`,
  `-upper-arms-`, `-forearms-`, `-torso-`, `-head-`, + `-hurt`, `-burn`): a crowd of one kind is 5 draw calls whatever
  its size, 15 for all three, bounded by parts, never by zombies. Each part hangs from its kind's rig (`RIGS[kind]`) with
  the matrices of §61/§74/§86, unchanged.
- **Materials.** Per kind one painted map and one glow map (DataTextures: sRGB, LinearFilter, LinearMipmapLinear, mipmaps,
  anisotropy 4) and three MeshLambertMaterials (`alphaTest` 0.5): base (`emissive` white × the glow image,
  `emissiveIntensity` GLOW_DAY + (1 − GLOW_DAY) × dark, GLOW_DAY now 0.02: by day in the open the slits are dark), hurt
  (emissive `ZOMBIE_HURT` 0xdfeee4 × `ZOMBIE_HURT_INTENSITY` 0.7: the hit flash, a pale cold grey-green — never red on a
  zombie, DESIGN-characters §2; §39's timing unchanged; the pigs and animals keep 0xff2a2a) and burn (colour 0x8a7c72,
  emissive 0xff6a1a × 0.55). All share one program key (`ZOMBIE_PROGRAM`) and `patchZombieShader(shader, glow)`: lit like
  every object (the light volume, §62) plus a fill (`lightShader.patchFillShader` with `ZOMBIE_FILL` [0.92, 1, 0.9] ×
  0.12: the facets turned from the light keep their colour and still go dark at night); the shirt tint (`TINT_FRAGMENT` in
  place of three's color_fragment: the instance colour multiplies a texel by how far its alpha is below 1 toward
  TINT_ALPHA — the shirt alone; skin, hair and trousers stay as painted — kept as `zTint`); the same tint on the glow
  image's light (`GLOW_TINT_FRAGMENT`, after three's emissivemap_fragment, only with a glow image: at night the
  self-light outshines the moonlit cloth, and untinted it turned a crowd of walkers into one grey shirt repeated; the
  eyes are not marked, the flash and the embers have no glow image); and the glow by where the zombie stands
  (`GLOW_LOCAL_FRAGMENT`, after the light: the glow image's light × max(`zombieGlow`, GLOW_DAY + (1 − GLOW_DAY) × (1 −
  caelSky)) / `zombieGlow`, where `zombieGlow` is one uniform every zombie program shares, set by `sync` to the glow by the
  hour — so out of the sky's reach, in a cave or under a roof, the slits and the self-light shine as at night whatever the
  hour, and under the open sky by day they stay dark).
- **Shirts.** `SHIRT_TINTS` [0xffffff, 0xa9bedd, 0xd9c29c, 0xbccf96, 0xe6d08e, 0xc6b4d8, 0xa2cdbf]: faded and pale, none
  red; walkers and runners by id as before, the alpha as painted.
- **The shield** (§86) keeps its rule; for the new rig `SHIELD_ARM` is `{ reach 1.75, bend 1.4, spread 0, twist 0.65 }`:
  the hand comes before the eye on its own side, a few centimetres in front of the face, and no part of the arm enters
  the head's box on the way up (tested with the parts' own vertices).
- **Cost of a crowd** (`?scene=crowd`, 24 zombies: 18 walkers, 5 runners, an alpha): 15 draw calls, 29,901 triangles
  (≈ 1,250 a zombie; the box zombies were 108 each), one `sync` of the 24 ≈ 0.1 ms of CPU (Node, a renderer of
  capacity 24 as main's, 5 × 2,000 syncs; the same as before the hair was rebuilt).

### 104.3 The Watcher (`watcherModel.js` PURE, `watcherRenderer.js`)

- The same figure, numbers and motion (§40.4: the constants live in watcherModel.js and are re-exported), built from the
  kit: each ring is `hexBand` — a hollow pointy-top hex band whose outer top and bottom edges are chamfered `RING_CHAMFER`
  (0.012), six mitred facets swept round its section (a ringLoft round the corners, so every face is flat and the band is
  one closed solid), ≤ 80 triangles; the lantern two heavier chamfered bands and six slim tapered hex posts; the core a hex
  BIPYRAMID crystal (`CORE_R` widest a little below its middle); the wisp three open tapered hex tubes with a per-vertex
  alpha (`smokeAlpha`). ≈ 830 triangles in all.
- **Paint** (`WATCHER_ATLAS` 256², `WATCHER_DENSITY` 128 px/m): weathered ash grey (`WATCHER_ASH`), mottled and pitted;
  one strip serves every ring (each starts it at its own corner, so the cracks fall differently) and one the rims; a band's
  strip is shaded across its section (`bandZones`, `BAND_SHADE`: outer wall 1, chamfers 0.94, top 0.9, underside 0.72,
  inner wall 0.5 — the hollow reads; the vertex shades are gone); thin cracks wander round the outer walls as dark teal
  grooves (`CRACK_GROOVE`). The glow image in step: the stone × `WATCHER_SELF_LIGHT` (0.4) and the cracks `CRACK_LIGHT`
  cyan. The stone material is `map` = the atlas, `emissiveMap` = the glow image (both its own DataTextures, linear with
  mipmaps), pulsing as before; the smoke shares the atlas. `dispose` frees the three textures it owns.

### 104.4 The figure at the edge of sight (`phantomRenderer.js`)

A dark person-shaped shadow from the kit (`phantomGeometry()`, 492 triangles, no uvs): two tapered hex legs, a body with
a narrower waist and shoulders that SLOPE in to the neck (never square), arms hanging from the shoulders angled out from
the body (0.12 rad), so from the front there is daylight between each arm and the body (armpits: not one slab on two
sticks), a thick neck, a faceted head with a grown-up's fuller jaw (`PHANTOM_HEAD`) under a plain mass of hair that
rounds its crown (`hairMass`), its top at FIGURE_HEIGHT — no face, no eyes, no arms out; 0.6 m across the hands. Drawn
twice from one geometry: `phantom-depth` (colour writes off, depth on) then `phantom-shape` (the unlit, transparent
`material`, depthFunc LessEqual), so it is one even shadow where its parts overlap. Both draw after EVERY other
transparent thing (`PHANTOM_ORDER` { depth 20, shape 21 }: the particles, the rain and snow and the Watcher's glow are 3,
the campfire's flames 2–4 and its smoke 10), so the depth the pre-pass writes clips nothing drawn later — at 2 and 3 a
faint or fading-in figure cut a crisp person-shaped piece out of the smoke, flames or particles behind it. Everything else
of §87.5 stands.

### 104.5 Shared light, the pilot and the gallery

- `lightShader.fillFragment(color, strength)` / `patchFillShader(shader, fill)`: the fill GLSL that avatarRenderer used
  alone (patchAvatarShader now calls it with AVATAR_FILL; its output is unchanged).
- `figureKit.Skin.pack`: tallest first as before; when that leaves no room on the atlas it tries widest first, then
  largest first, on a fresh atlas (the alpha's full-density shirt needs it); what packed before packs the same.
- `pilotModels.buildPilot('zombie')` is the game's walker (`zombieRestGeometry`); the pilot's own walker is gone. The
  gallery's `?row=zombie` shows the three kinds through the game's renderer (after someone; idle, the runner shielding its
  eyes); `?row=zhead` their heads close up; `?row=watcher` the Watcher and the figure.

### 104.6 The screenshot aid (`diagnostics.js`, main; README's URL table)

`?scene=zombies|crowd|watcher|phantom` (with `?autoplay=1`; `SCENE_NAMES`, `readSceneParam`): main's `buildFigureScene`
levels a hex patch ahead with the player's feet (cleared above, filled below with what the player stands on, like
`?scene=wind`) and stages, facing the player: `ZOMBIE_SCENE` (a walker, a runner and an alpha 3–4.5 m off, after
someone), `crowdScene()` (`CROWD_SIZE` 24 in a fixed loose crowd 6–17 m off, one alpha, a few runners), the Watcher at
`WATCHER_SCENE` (4.6 m) or the figure at `PHANTOM_SCENE` (6.5 m, at FIGURE_ALPHA). They are DRAWN ONLY — `sceneZombies`
join the zombie renderer's list each frame, `sceneWatcher` replaces `watcher.figure` for its renderer, `scenePhantom` is
synced after the tired eyes' figure — and are in no list of mobs: they never move, strike, vanish or save; quitting to the
title clears them. `?time=` picks day or night. The debug panel's first line gains `draws` and `tris` (renderer.getStats).

### 104.7 Tests

`tests/unit/zombieModel.test.js` (kinds and parts, budgets, closed outward geometry, the joints, each kind's build, the
hair hugging each kind's own skull — `zombieHairGaps` 0, a cap and a few clumps close to the head — and the runner's swept
one way, the atlas and glow image, nothing red, the ragged cut-outs, the tint mark, the alpha's full-density shirt with
no pale spot, the night self-light), `zombieRenderer.test.js` (the kit parts per kind, the materials and the shader
patch — the tint on the cloth and on its glow, the glow by where it stands, one shared `zombieGlow` set by sync — the
pale hit flash, every §61/§74/§86 pose test on the new rig, the shield against the head's own geometry, dispose freeing
its 15 geometries, 9 materials and 6 textures, the scene aid), `watcherRenderer.test.js` (the chamfered bands, the
painted stone and its glow, three owned textures), `sleep.test.js` (the figure: kit geometry, sloping shoulders and arms
clear of the body, the depth pre-pass drawn after every transparent effect), `prewarm.test.js` and `pilotModels.test.js`
unchanged and passing.

## 105. Every plant hex-faceted: kit models on a painted plant atlas, with levels of detail — `src/plantKit.js`, `src/plantAtlas.js`, `src/plantModels.js` (PURE), `src/mesher.js`, `src/world.js`, `src/chunk.js`, `src/config.js`, `src/lightShader.js`, `src/renderer.js`, `src/atlas.js`, `src/fallingRenderer.js`, `src/main.js`, `src/diagnostics.js`, `src/types.js`, `src/gallery.js`, `src/plantViewer.js`, `plants.html`

Phase 4 of docs/DESIGN-characters.md ("style A, HEX-FACETED everywhere"). Replaces §78's boxes and cards for every plant,
amends §59, §62, §75, §78, §80.4, §81.2, §85, §9 and §10. Only the drawing changes: no block, item, tile, recipe, drop,
collider, pick, harvest, growth, spreading or light rule moves. The user: foliage must read as LEAVES — branches carrying
tiers of hexagonal leaf cards with gaps, a lower skirt so a shrub is full at the bottom, berries hanging; never a leaf
ball, never a boulder; far away a cheap leafy version, never a ball.

### 105.1 The kit (`plantKit.js`, PURE)

- `Plant(lod, bare, seed)` builds one model; a recipe calls its helpers, which thin themselves out at `PLANT_LOD_FAR`:
  `stem(a, b, r0, r1, key, o)` (a faceted column: six sides when r0 ≥ 1.2 cm, four when thin, three FAR; no caps unless
  asked; optional bulging `rings`), `stemPath` (one column per segment, half of them FAR), `leaf(base, dir, len, wid, key,
  o)` (a leaf CARD: a flat hexagon pointed at both ends — `LEAF_SHAPES` hex, round, lance, heart, or a diamond — folded
  along its midrib by `fold` so its halves are two facets, 4 triangles, a diamond 2; FAR always a diamond; lifted so its
  tip never goes below 1.2 cm), `whorl(at, n, …)` (n leaves round one point; FAR keeps `keep` (default 0.34) of them),
  `spray(from, to, n, …)` (n leaves stepping along a twig a golden angle apart, splayed out and lifted to the light, the
  last carrying the twig on; FAR keeps 0.25 of them, spread along the twig and always the last — the tip's leaf gives the
  twig its reach and height). A FAR leaf standing for f near ones grows by `farLeafGrowth(f)`: its length by √f up to
  `FAR_LEAF_LONGER` 1.1, the rest of their area in its width up to `FAR_LEAF_WIDER` 1.9 — so a thinned plant keeps the near
  one's reach and height, a little less leafy (it was √f both ways, up to 1.75–1.8: the far healwort reached 65 % farther,
  the far honeyberry splayed out flat like a palm). `blade` (a tapering ribbon arching out,
  `segs` segments, ONE triangle FAR), `frond` (a cut-out picture on a bending strip; at most two segments FAR),
  `disc(at, face, r, …)` (a flat n-gon with a raised centre: a flower, a plate of florets), `gem` (a faceted spindle: a
  berry, a nut, a bud; FAR a three-sided point of four triangles), `ball` (a faceted loft: an apple, a bulb, a flower
  head), `solid(a, b, loftOptions, key, o)` (any faceted loft laid along a segment: a cap, a pad, a thick leaf).
- `frame(a, b, back, roll)` is alongSegment with a safe hint: when the segment runs along the hint, a hint across it is
  used, so a part standing straight up never collapses.
- Options of any part: `fruit` (left off a picked plant — after the recipe has run, so a picked plant is the same plant
  leaf for leaf), `lift` (the least shade its vertices get: berries and flowers bright among the leaves), `top` /
  `bottom` (a solid's cap pictures), `soft` (a solid whose normals lean 0..1 toward the plant's outside and up: a thick
  leaf, a pad).
- `compile({ open = 0.32, ground = 0.82 })` → **CompiledPlant** `{ data, index, verts, tris, block, keys, vkey, vfruit,
  height, reach }`: `PLANT_STRIDE` (9) floats a vertex — x, y, z (m, from the middle of the cell's floor, y ≥ 0), the
  unit normal, the plant-atlas u, v, a SHADE — and Uint16 indices; `keys` the pictures, `vkey` each vertex's (a solid's
  caps their own), `vfruit` 1 on a fruit vertex. The SHADE is baked light the cell's light and the sun then multiply:
  `1 − open · (1 − openness)`, openness `clamp(0.12 + 0.55·y/H + 0.55·|xz|/R)` (the inside and the foot are darker, the
  outer top fully lit); a solid × `0.82 + 0.18·(0.5 + 0.5·ny)`; × `ground` within 3 cm of the floor; at least `lift`.
  A CARD's normal is its upper side's (turned up when it faced down) leaned 45 % toward the plant's outside (from a
  point 0.4 of its height up) and a little up; the shader never turns a plant's normal round (105.4), so a leaf is lit
  alike from both sides and foliage reads as a lit mass, brighter on top and on the sunny side, not as black backs.
- A recipe draws every random number near and far alike, then skips a part far away (the cattails' blades, the tuber's
  leaves): the far plant's parts stand where the near one's do.
- `PLANT_LOD_NEAR` 0, `PLANT_LOD_FAR` 1, `PLANT_LOD_CARD` 2. **CompiledPlant** has no `block` flag any more (every model
  and card is on the plant atlas).

### 105.2 The plant atlas (`plantAtlas.js`, PURE)

- One image `PLANT_ATLAS_W` × `PLANT_ATLAS_H` (1024 × 256) holds every picture of every plant and of the ground litter
  (72 pictures, 78 208 texels in 132 rows: room to spare), each a named rectangle packed tallest first with a `PLANT_ATLAS_PAD` (4)
  gutter (paintKit Atlas), at about 160 px a metre, all above `PLANT_CARD_TOP` (144); below it the far CARDS' grid
  (105.3): `PLANT_CARD_SLOTS` (36: two rows of eighteen) squares of `PLANT_CARD_PX` (48), `PLANT_CARD_GAP` (8, two
  gutters) apart — a card's neighbours are other cards' clear margins, never a solid picture, so no frame bleeds round a
  far card at any mip level. `plantCardRect(i)` → slot i's rectangle (a RangeError past the grid). `plantAtlasLayout()` → `{ width, height, rects, cut }` is known
  without painting a pixel (the mesher and the tests need only uvs); `plantRect(key)`, `plantUV(key, fu, fv)`,
  `plantPictureKeys()`, `PLANT_PALETTE` (each plant's colours follow its 16-px tile, so a model and its Pack icon are
  plainly the same plant).
- `paintPlantAtlas()` paints it once (deterministic: each painter seeded by its picture's name; ≈ 100 ms in Node), cached.
  SOLID pictures (a leaf's face — darker at the stalk and the edges, lighter at the tip, a pale midrib, paired side veins
  sweeping to the tip, a fine mottle; bark; skins with a glint, a dusty bloom on the honeyberry, a blush on the apple;
  earth with clods and furrows; stone with lichen; glassy flint) are opaque everywhere: the geometry gives the outline.
  CUT-OUTS (`cut`: the fern's frond, the carrot's lacy leaf — the hemlock's is the same picture —, the thistle's spiny leaf,
  the daisy, the flax flower, the nightshade's star, the hemlock's plate of florets) have alpha snapped to 0 or 255 and
  their clear texels coloured from their neighbours (six texels deep, then the picture's mean), so filtering never pulls
  in black. `finishCutout(img, rect)` does the same to a picture painted elsewhere (the cards).
- `plantAtlasMips()` → `PLANT_ATLAS_MIPS` (6) levels, 1024 × 256 → 32 × 8: a texel is its 2 × 2 children, colour
  alpha-weighted, alpha halfway between their mean and the most opaque (a frond thins far away but does not vanish).
- `PLANT_UV_OFFSET` 2: a plant vertex's u is its atlas u + 2 (105.4).

### 105.3 The models (`plantModels.js`, PURE)

- `KIT_MODEL_IDS`: the 25 wild plants (§76, §78, §81, picked ones included), the 18 farm blocks (§80) and the ground
  litter (LOOSE_STONES, FALLEN_BRANCHES, GROUND_NEST, GROUND_NEST_EMPTY) — each a recipe built from the kit;
  `isKitModel(id)`, `plantVariants(id)` (1–3 seeds of the recipe, chosen per cell; LOOSE_STONES has two, plus its flint
  one `LOOSE_STONES_FLINT` 2, shown where `blocks.flintAt` says the column holds flint, §70), `buildPlantModel(id, lod, v)`
  (uncached), `plantMesh(id, lod, v)` (cached; v wraps).
- A picked plant is its ripe plant's recipe and seed built `bare` (the same vertices in the same order less the fruit's);
  the Nightshade, ripe or picked, grows from the Honeyberry's seed: its berries hang exactly where the honeyberry's do,
  and picked it IS the picked Honeyberry, float for float.
- CARD: `plantCard(id)` — two crossed quads (at 45° and 135°) of a picture of the PLANT ITSELF in its card slot of the
  plant atlas (`plantCardSlot(id)`: the card-able ids — the 25 wild plants, ripe and picked — in id order), each spanning
  the near model's width and height (a pixel more round it), its foot on the floor, the picture's plant exactly the
  model's size; normals straight up, shade 1 (the picture carries the shade), plant-atlas uvs like a model's (the mesher
  adds PLANT_UV_OFFSET: u past 1.5, so the shader never turns a card's normal round — it is lit alike from both sides).
  It was the block's 16-px TOP tile in the BLOCK atlas: past 48 m every bush became its old Pack icon (a ball, a pixel
  lollipop tree) in other colours, half of the cards were near-black from behind (three turned their up normals down),
  and coarse block-atlas mips drew a faint frame round each. The litter and the farm's mounds keep their FAR model at
  CARD (an upright picture of a stone would read wrong): `plantCardSlot` −1.
- The card's picture (`plantAtlasImage()`: a copy of paintPlantAtlas's image with every card painted into its slot,
  cached; atlas.createPlantAtlasTexture's image) is the near model (variant 0) rasterised from the side it is widest from
  (of eight ways round: a prickly pear's pads face on), at `k` pixels a metre so the wider of its width and height fills
  the slot but `CARD_MARGIN_PX` (2) of clear round it, nearest triangle first per sample, 2 × 2 samples a pixel: each
  sample the atlas texel its uv names (a cut-out's clear texel leaves it to what is behind) × the vertex's baked shade ×
  `cardLightRatio(ny)` — the light a face of that normal gets from the sky's hemisphere (ground 0.15 of the sky) and a
  sun 40° up round the plant, beside a face looking up (how the card is lit: its normal is up) — so the card is as bright
  as the leaves it stands for; then finished like any cut-out. ≈ 100 ms more at boot (Node, a loaded machine), beside the
  25 near models it needs (≈ 170 ms, most of which near chunks build anyway).

| plant | near model | near / far tris |
|---|---|---|
| Honeyberry Bush | a thick hex trunk; a SKIRT of two leaf rings drooping to the ground; eight branches and a leader, each with a low whorl, two side twigs and three sprays of leaves with gaps (no solid core); elongated blue berries hanging in threes under the six twigs that reach farthest out | 1 224 / 130 |
| Nightshade Bush | the honeyberry's bush leaf for leaf; round glossy black berries in the same places; three purple star flowers (fruit) | 1 311 / 145 |
| picked bushes | the same less the berries (and the stars) | 972 / 106 |
| Hazel Thicket | a vase of seven slender stems leaning out of one stool, rounded leaves in sprays up each, a side shoot each, a low skirt; nuts in frilly pale husks in twos and threes | 1 090 / 176 |
| Crab Apple Bush | a little tree: a flared trunk to a fork, a crown of seven branches and a leader in sprays, a ring of leaves under it; red apples hanging on stalks (far away its sprays keep a third: `keep` 0.34) | 1 146 / 222 |
| Healwort | a silver rosette of lance leaves in two tiers; three violet flower spikes on stalks (fruit) | 198 / 94 |
| Wild Onion | three squat white bulbs, three hollow leaves arching from each; a tall stalk with a lilac-white flower ball | 340 / 194 |
| Wild Carrot | an orange root crown; eight lacy fronds arching out and one upright | 80 / 62 |
| Hemlock | the carrot's fronds (fewer) round a PALE crown; a purple-blotched stalk with a domed white plate of florets on top and two more on leaning stalks | 112 / 83 |
| Wild Tuber | the knobbly tuber showing; ten broad heart leaves on short stalks in two low tiers | 144 / 30 |
| Tussock | 22 blades in a tuft, the inner ones standing, the outer ones arching over, golden at the tips | 66 / 11 |
| Cattails | three stalks with fat brown velvet heads and a spike above each; nine long arching blades (far away five, and the longest) | 219 / 108 |
| Prickly Pear | four oval pads (soft-normalled solids) growing from each other's rims, spined areoles; red fruit on the rims (fruit) over pale scars | 429 / 195 |
| Honeycap / Frecklecap | faceted caps on hex stems — a fat golden dome over a pale yellow sponge on a cream stem; a wide flat freckled cap with a low peak over white gills on a thin white stem with a ring and a bulb — two or three of them | 204 / 100, 324 / 124 |
| Fern | a fibrous crown; three young fronds; eleven cut-out fronds arching over in two tiers | 132 / 50 |
| Meadow Daisies | a tuft of lance leaves; three daisies (white disc, golden heart, domed) tipped out on thin stems, and a bud | 134 / 74 |
| Thistle | a stout stalk; jagged spiny cut-out leaves in three tiers; a scaly green bulb with a magenta brush on top (its highest part), and a smaller head on a side branch | 178 / 104 |
| Flax | six slender dark stems leaning apart, tiny leaves up them, a sky-blue five-petalled flower tipped out on each, buds | 226 / 102 |
| Aloe | a rosette of eleven thick four-sided wedges (soft-normalled), pale-flecked, pale-toothed along both edges | 240 / 180 |
| seedbed (all nine) | a low faceted hexagonal mound of dark tilled earth raked across its top; a marker twig with a pale rag | 53 / 43 |
| sprouts | the same mound with a seedling of its own crop: carrot fronds, onion's hollow leaves, a tuber leaf, a twig of the bush or tree it will be, a silver rosette, a little pad, reeds | 48–113 |
| Loose Stones | three irregular faceted lumps, the middle one dark flint where the column holds flint | 141 / 69 |
| Fallen Branches | a stick lying, one propped across it, twigs; sawn pale ends; dead leaves | 72 / 28 |
| Ground Nest (Empty) | a woven faceted ring with a rolled rim round a bed of grass; three speckled eggs (fruit) | 204 / 85 (72 / 25) |

Limits (`plantModels.test.js`): a model stands on the floor (lowest y in [0, 0.03)), is at most 0.95 m tall (× the
largest per-cell size 1.05 it stays under the cell's roof) and reaches at most 0.58 m from the middle; a plant is taller
than 0.13 m and wider than 0.18 m, litter taller than 0.08 m and wider than 0.3 m; NEAR ≤ 1 400 triangles, FAR ≤ 260 and
≤ NEAR; a bush > 800 NEAR and more than 5× its FAR; the tussock ≤ 80 / 12; the fern and the daisies ≤ 160 NEAR; far away
a bush, the hazel, the crab apple, the fern and the tussock reach at least 80 % as far and stand 80 % as tall as near, and
at least 40 % of their vertices are leaves, fronds or blades (leafy, never a ball); EVERY model's FAR reach and height
are within 10 % of its NEAR one's, every variant (no plant changes size or shape crossing PLANT_NEAR_M). A card is four
triangles in its slot, as tall as its model and no wider; its picture a cut-out with a clear margin, between 1.5 % and
75 % opaque (leaves with gaps), green for the green plants. The tells of §81 in 3D
(`plantsNotFood.test.js`) are measured in the plant atlas: the hemlock's plates (white) stand in its upper half above its
fronds and are its highest part; its crown is pale and the carrot's orange; purple is on the hemlock's stalk and on
nothing of the carrot's; the nightshade's black berries hang within 6 cm of the honeyberry's blue ones; its three stars
(45 vertices) are fruit; the thistle's highest part is its brush; the flax's flowers are in its upper half; the aloe is
solids only.

**The furniture** (§85: the well, the rain barrel, the two beds) keeps its box model: `FURNITURE_MODELS`,
`compileBoxModel(parts, bare)`, `furnitureModel(id)`, `furnitureModelTile(id)`, `BOX_QUAD_STRIDE` 24, `BOX_TEXELS` 16,
`CARD_NORMAL_LIFT` 0.5 — §78's parts, renamed (they were `PLANT_MODELS`, `compilePlantModel`, `plantModel`,
`plantModelTile`, `PLANT_QUAD_STRIDE`, `PLANT_TEXELS`).

### 105.4 The mesher and the shader (`mesher.js`, `lightShader.js`, `renderer.js`, `atlas.js`, `main.js`)

- `buildChunkMesh(cq, cr, getChunkData, { plantLod = PLANT_LOD_NEAR } = {})`. A kit-model cell (SHAPE_PLANT) emits
  `plantMesh(a, lod, plantVariantAt(a, q, r))` into the chunk's PLANT LAYER (`emitPlant`, a builder of its own): turned
  by `cellHash(q, r)·2π`, nudged ±`MODEL_JITTER`, sized `MODEL_SCALE_MIN`..`MAX` as before; normals turned;
  u + `PLANT_UV_OFFSET` (a CARD's too); colour = the baked shade (grey: no tint); light = the cell's own (§62). No AO from
  the terrain, no culling either way, as before. The cutout layer no longer holds the plants. `plantVariantAt(a, q, r)`: LOOSE_STONES' flint variant where `flintAt`, else
  `floor(cellHash(q, r, 7) · variants)`.
- `PLANT_NEAR_TRIS_MAX` 60 000: past that many NEAR plant triangles a chunk's later plants (in meshing order) are FAR (a
  Creative field planted solid stays affordable; no generated chunk comes near it).
- The result carries, when it drew any kit model, `plantLayer` (their MeshData), `plants` (kit-model cells drawn),
  `plantTris` and `plantCards` (how many of them have a card: not litter, not the farm's mounds) (`types.ChunkMeshData`).
- `buildChunkPlants(cq, cr, getChunkData, { plantLod })` → **ChunkPlantData** `{ plantsOnly: true, plantLayer, plants,
  plantTris, plantCards }`: exactly buildChunkMesh's plant layer and counts (the same cells in the same order, the same
  PLANT_NEAR_TRIS_MAX), from the chunk's OWN blocks and light only — no padded volume, no terrain: what a change of level
  re-meshes (105.5). The densest test chunk: 0.2–1 ms against 4–8 ms for its whole mesh.
- `buildCellMesh` (moving blocks) meshes a kit model at FAR and puts it in the CUTOUT layer, plant-atlas uvs:
  fallingRenderer's cutout material binds the plant atlas beside the block atlas (`applyPlantAtlas(material, texture,
  PLANT_CACHE_KEY)` after the object light; the page's one `createPlantAtlasTexture()`, fetched the first time a moving
  cell's layer `usesPlantAtlas`). It was the CARD with block-atlas uvs, so the litter's and the farm's 22 blocks (their
  CARD is their FAR model, plant-atlas uvs) moved — a Creative break's ghost, the vortex's infall — painted from the
  block atlas's last column (magenta, stripes) or cut away, and a bush's ghost flashed black from behind.
- SHAPE_MODEL is now only the furniture's box path (`emitModel`, `BOX_GROUND_SHADE` 0.78, was `LITTER_GROUND_SHADE`); the
  litter's boxes (`emitLitter`, `emitBox`, `emitNest`, `LITTER_ROCKS`, `LITTER_STICKS`, `NEST_WALL`, `NEST_EGGS`,
  `NEST_EGG`) are gone — the litter is kit models. Its skin tiles (LITTER_ROCK, _FLINT, _STICK, _NEST, _EGG) stay painted.
- `atlas.createPlantAtlasTexture()`: a DataTexture of `plantAtlasMips(plantAtlasImage())` (the cards painted in) —
  `magFilter` Linear, `minFilter` LinearMipmapLinear (painted, not pixel art), flipY false, sRGB, clamp, anisotropy 1;
  ONE a page, made on the first call and returned by every later one (never disposed). main makes it beside the block
  atlas and passes it as `createRenderer(…, { plantAtlasTexture })`; fallingRenderer takes the same one.
- `lightShader.applyPlantAtlas(material, texture)` (on the cutout material after `applyChunkLight`): a second sampler
  `caelPlantMap` (`PLANT_MAP_UNIFORM`); `map_fragment` samples both atlases and keeps the plant one where `vMapUv.x > 1.5`
  (`PLANT_MAP_FRAGMENT`); after `normal_fragment_begin` a plant's normal is never turned round for its back face
  (`PLANT_NORMAL_FRAGMENT`). Program cache key `'caelancraft-chunk-light-plants'` (a third argument names another: the
  moving cells' `'caelancraft-object-light-plants'`). `material.userData.caelPlantMap` is the uniform.
- `renderer.setChunkMesh` draws a chunk's `plantLayer` as a mesh of its own (`chunk:<key>:plants`, the cutout material,
  render order 0), stored beside the chunk under `plants:<key>`; a `plantsOnly` mesh (ChunkPlantData) replaces that one
  alone and keeps the chunk's three layers; a full mesh or null replaces or removes both, as does removeChunkMesh. One
  more draw for a chunk with plants — no draw per plant.

### 105.5 The level of detail (`world.js`, `chunk.js`, `config.js`)

- Per chunk, by `chunkNearestDistance(cq, cr, px, pz)` (exported: metres from the player to the nearest point of the
  parallelogram the chunk's hexagons fill, 0 inside): NEAR within `PLANT_NEAR_M` 16, FAR within `PLANT_FAR_M` 48, CARD
  beyond. A chunk keeps the finer level it has until it is `PLANT_LOD_SLACK_M` 4 farther (`_plantLodFor(chunk, current)`):
  no flicker for a player on a ring. NEAR before the first update().
- `_mesh` meshes a chunk at its level and records `chunk.plantLod` (−1: never) and `chunk.plants`.
- update() step 2b (after the lazy re-meshes, before the ring walk): every meshed, clean chunk with plants within the
  mesh radius whose level its distance now asks for differs has its PLANTS re-meshed (`_meshPlants`: buildChunkPlants,
  handed to onChunkMesh as a `plantsOnly` mesh; the chunk stays clean, its terrain, water and light untouched), nearest
  first, until `PLANT_LOD_BUDGET_MS` (3) has passed — always at least one per call. A chunk beyond the mesh radius (it
  only waits to unload) keeps its level; one with `plantCards` 0 (litter, the farm's mounds only) has a change between FAR
  and CARD just noted (the same geometry). A chunk without plants never re-meshes for them; level changes are not
  `pendingMesh`. `chunk.plantCards` (chunk.js) is recorded by `_mesh` and `_meshPlants`.
- It re-meshed the WHOLE chunk (terrain, water, every layer: ≈ 15 ms, always over the 3 ms budget, so one whole chunk a
  frame while walking). Walking 96 m at 4.5 m/s, 60 updates a second (Node, seed 7 generation 6): update() 1 644 →
  1 005 ms in all at render distance 4, 2 045 → 1 034 ms at 5; the 90th-percentile frame 6.3 → 0.8 ms and 6.8 → 0.9 ms
  (111 and 125 plants-only meshes instead of whole chunks; the ring walk's new chunks are the rest, unchanged).

### 105.6 Budgets (measured; Node, a loaded machine)

- Per plant: the table above. Building every model (all LODs and variants) ≈ 90 ms once, lazily per (id, lod, variant).
- Worst chunk's plant triangles (the 12 densest of 121 chunks): the lean land (seed 7, generation 6, a meadow: 48 plants)
  NEAR 5 994, FAR 2 860, CARD 1 179; generation 3's bush-rich forest edge (seed 33, honeyberry and nightshade patches)
  NEAR 15 000, FAR 3 288, CARD 1 183. A tablet draws at most a handful of NEAR chunks (16 m round the player): tens of
  thousands of plant triangles, beside the terrain's.
- Meshing a chunk: the lean meadow's densest chunks 4.2 ms before → 5.0–5.3 ms (NEAR); generation 3's 8.3–12.8 ms
  before → 9.9–13.5 ms (alternating runs under load); sparse chunks unchanged. Re-meshing for a level change is
  the plants alone (0.2–1 ms), budgeted like the lazy re-mesh. `mesher.test.js` times the densest real chunk of a test
  world against the same chunk without its plants, in turns, the best of nine of each (a lone 25 ms bound failed under
  the parallel suite at 41 and 64 ms): its plants alone (buildChunkPlants) under half its terrain's mesh (0.11–0.16
  measured), the whole NEAR chunk under three times it and under 250 ms.
- The plant atlas with its cards: painted ≈ 100 ms, the cards ≈ 100 ms more (Node).
- The plant atlas: 1024 × 256 RGBA, 1 MB (1.3 MB with mips), one texture a page.

### 105.7 The screenshot aid and the viewer

- `?scene=plants` (with `?autoplay=1`; use `?nosave=1`, `?mode=creative`): `diagnostics.PLANT_SCENE_ROWS` — eight rows,
  nearest first, six plants at most each, `PLANT_SCENE_COL_GAP` 1.6 m apart across and `PLANT_SCENE_ROW_GAP` 1.8 m
  apart: the bushes ripe and picked (each look-alike beside its twin), the hazel and the crab apple ripe and picked, the
  herbs, the greenery, the mushrooms / cattails / prickly pear, the ground litter, the seedbed and the sprouts.
  `plantSceneCells(px, pz, fx, fz, ahead)` → `[{ q, r, id, under }]` (sand under the prickly pear, grass under the rest),
  the first row `?ahead=` m ahead (`Params.ahead`, −20..60, default `PLANT_SCENE_AHEAD` 3; negative puts the player
  among the rows). `main.buildPlantScene` levels the rectangle the rows and the player stand in (three cells round) at
  the player's feet — cleared above, soil on top, dirt under — and sets each plant. `readSceneParam` accepts 'plants';
  `GameContext.urlScene` may be 'plants'. README's URL table lists it.
- `plants.html` + `src/plantViewer.js` (dev only, `npx vite`; not built): chosen plants (`?ids=` block names, default
  every kit model) on a strip of grass, meshed by `buildChunkMesh` at `?lod=` and drawn by `createRenderer` with both
  atlases — what the game draws; `?time= ?dist= ?height= ?yaw= ?pitch= ?gap=`.
- `gallery.html?row=plant`: its "Today" column now shows the game's own kit models (the pilot's bush beside them).
- Not done: plants swaying in the wind (§101.5 still stands); trees stay terrain blocks (logs and leaves).

## 106. The Fishing Rod, and the spear in shallow water only — `src/fishing.js` (PURE), `src/fishingRenderer.js` (three), `src/animals.js`, `src/looseItems.js`, `src/items.js`, `src/crafting.js`, `src/itemArt.js`, `src/purpose.js`, `src/pickerModel.js`, `src/handbook.js`, `src/diagnostics.js`, `src/main.js`

The user: "add a fishing rod to the mix as well (spear still works for shallow streams)". Amends §76.4 and §100 (only a
spear catches a fish: now a spear in shallow water, or the rod in any) and §100.2 (what Place draws).

### 106.1 The spear and deep water (`animals.js`, `fishing.js`, `main.js`)

- **Shallow** water is no deeper than `FISH_SHALLOW` 1.2 m from its surface to its bed (a stream is one cell, about 0.9;
  the edge of a pond too). `fishing.spearReaches(getBlock, fish)` is true there (and where no water is found).
- A **darting** fish (`mode` 'flee') in deep water dives to `FISH_DIVE` 1.1 below the surface (never below just above the
  bed; eased at 6/s); once calm it rises again at `FISH_RISE` (§100), as from the deep. In shallow water it stays at its
  swimming height (§76.4, unchanged).
- **Main**: a spear's thrust or a thrown spear on a fish in deep water does not wound it (it darts and dives) and says
  `FISH_DEEP_HINT` "Too deep to spear: the fish dives. A Fishing Rod reaches fish in deep water."; a rod swung at a fish
  says how to cast. The target hint on a fish (`fishHint`, both modes): with the rod `Fish · Hold RMB to cast near it, and
  wait for a bite`; in deep water `Fish · too deep to spear · a Fishing Rod reaches it`; with a spear as §100.2; else `Fish
  · it takes a spear, or a Fishing Rod, to catch one`.

### 106.2 The rod (`items.js`, `crafting.js`, `itemArt.js`, `purpose.js`, `pickerModel.js`, `looseItems.js`)

- **Item**: `fishing_rod` "Fishing Rod", a tool of the new ToolDef type **'rod'** (TOOL_TYPES after 'bow'), tier 2,
  durability 80, power 1, after the Crude Bow in TOOL_ROWS. Swung it is only a stick; it digs like a hand (not in
  `DIG_TOOL_TYPES`).
- **Recipe**: at the Work Stump, `sapling + 2 cord + #knapstone` → 1, knife 2, 6 s (after the Crude Bow). The tallies of
  §100.6 / §103 move by one: one more tool, one more stump recipe.
- **Art**: the icon is an upright sapling on a cord-wrapped grip (columns 7–8, the haft), a reel of cord by the grip, the
  line from the tip over to the right and hanging to a red-and-white float. **In hand** (heldItem.js, amends §98.4) the
  rod is its own picture, `rodHeldArt()`: a ROD_HELD_SIZE 32-px pole with no line, drawn at HELD_ROD_PIXEL (1.4 ×
  HELD_PIXEL: about 1.1 m) and held by its butt as a tool. `heldItemGeometry` gives every slab a `tip` (the middle of the
  top edge of its top-most solid row, turned with it), and `avatarRenderer.heldTip(firstPerson)` puts the tip of the item
  in hand into the world (the first-person one or the model's): the line starts there.
- **Picker**: Weapons, after the Flint Spear. `PICKER_TOOL_WORDS.rod`: fishing, angling, fish, hook, line, pole, float,
  bobber. **Purpose**: "Hold to cast. When the float goes under, click to hook the fish. Reaches deep water a spear
  cannot."
- **Draw**: `drawOf('fishing_rod')` = `{ bow: false, rod: true, shoots: null, base: null, fullS: CAST_FULL_S }` with
  `CAST_FULL_S` 0.8 (looseItems; fishing re-exports it). So Place held draws back a cast exactly as a throw (DrawHold, the
  ring, the cocked pose, the swing on the release, `POSE_DRAWING` on a server, `throwHintFirst`); the release casts
  instead of throwing (`drawRelease` → `castLine`). `throwWords` says nothing for a rod (it is not cast at beasts).

### 106.3 The line (`fishing.js`, PURE)

- `castSpeed(f)` = CAST_SPEED_MIN 4 + (CAST_SPEED_FULL 12 − 4) f; `castVelocity(dx, dy, dz, f, pvx, pvz)` adds the player's
  run and lifts by CAST_LIFT 2.5 m/s. The float falls at FLOAT_GRAVITY 14 m/s², stepped at most 0.02 s at a time: a full
  cast from the bank carries 10–14 m.
- `FishingLine` (one; main's `fishing`): `state` 'none' | 'flying' | 'float' | 'coming' | 'nibble' | 'bite' | 'ground';
  `out`, `onWater`, `x y z`, `dip` (0..1, eased back at 3/s), `quiet`, `fish`. `cast(x, y, z, vx, vy, vz)`; `step(dt, {
  getBlock, player, fish })` → 'splash' | 'land' | 'nibble' | 'bite' | 'escaped' | 'snap' | null; `reel()` → `{ result:
  'caught' | 'spooked' | 'reeled', fish }` (the line is in afterwards); `bait()` → `{ fish, x, z }` or null; `reset()`.
  - **Flight**: into water at or under its surface (`floatSurface`) it floats there ('splash', dip 0.6); into anything
    solid, below y 0 or after 5 s it lies where it is ('ground', 'land').
  - **Float**: it rides the surface; the water gone, it lies there ('ground'). Every BITE_WAIT 3–9 s it chooses the
    nearest fish within BITE_RADIUS 6 (level) and 2.5 up or down that is not darting ('coming'); with none, `quiet`
    counts up. A chosen fish within BAIT_NEAR 0.45 (level) is at it: 'nibble' for NIBBLE_S 1.2–3.2 s (a twitch, dip
    0.35, every 0.45–1.05 s: 'nibble'), then 'bite': the float under (dip 1) for HOOK_WINDOW_S 0.9 s. Not there within
    COME_GIVE_UP_S 10 s (other water), darting, or gone, and it waits again for another. The window passed: 'escaped'
    (the fish stays in `fish` that frame for main) and it waits again.
  - Past LINE_MAX 24 m from the player it comes in ('snap').
- `lineCurve(tip, end, n, slack)` (n points from the tip to the float); `lineSlack(d, tight)` =
  min(0.6, 0.03 d), 0.02 drawn tight (a bite, a cast in flight); the sag is 6.75 t² (1 − t) × slack, most two thirds
  of the way out and hardly any by the tip (in first person the tip is a span from the eye).
- **Fish** (`animals.js`): `floatAt` `{ x, z }` | null (not saved). A fish with it, not darting, swims to that point at
  FISH_BAIT_SPEED 0.7 and holds within 0.3 m, its nose to it; noticing the player (its `notice`) still makes it dart.

### 106.4 Main (`main.js`)

- `rodPlace(mouse)` first in `drawStep` (so every Place path: Survival, Creative, the debug handle): with the line out
  and the rod in hand Place is the line's — a press while playing reels (`reelIn`); held, nothing else places.
- `castLine(f)`: the float leaves `rodTip()` (the rod in hand's tip, `avatarRenderer.heldTip`; without it, first person
  1.05 m along the look, 0.32 right, 0.3 up, or third person over the avatar's right hand, 1.95 m up) at `castVelocity`; Survival wears the rod 1 a cast (`toolBroke` at 0, the line in);
  the throw sound grows with the cast; the arm swings through.
- `reelIn()`: 'caught' → the fish dies (`animals.wound` 999) with a spray of water, its drops fly to the player
  (`animalDied`: Survival only; Creative logs that it gives nothing), "You caught a fish."; 'spooked' → it darts (and
  dives) and "Too soon: wait until the float goes right under."; then every fish's `floatAt` is cleared.
- `stepFishing(dt)` every world frame, both modes, after the animals (on a server with no fish: they are the server's):
  the line comes in when the rod leaves the hand, at death or with no world; the bait's fish gets `floatAt`, the rest
  none; 'splash' and 'bite' spray and plop (the fish's `plop` voice at 0.35 / 0.6, a nibble 0.12); 'escaped' sends the
  fish off ("It got away: click the moment the float goes under."); 'snap' says "Your line came in: you walked too far
  from the float."; QUIET_HINT_S 25 s with no fish near says once a cast "No fish near the float. Try deeper water, or
  where you saw a fin."
- `resetFishing()` with the draw in `resetSurvivalInput` (sleep, death, a mode switch, a load) and on leaving a world.
- **Hint** (`rodHintText`, from `drawHintText`): `Fishing Rod · Hold RMB to cast, let go to cast it out`; drawing
  `Casting · let go to cast` / `Full cast · let go to cast`; out `Fishing Rod · the float is out`, `Fishing Rod · wait for
  a bite · RMB: reel in` (quiet: `No fish near the float · RMB: reel in`), `Something is nibbling · wait for the float to
  go under`, `Bite! · RMB now to hook it`, `The float is on dry land · RMB: reel in` (a tablet reads Place, §97.2).
- **Drawn** (`fishingRenderer.js`, `syncFishing` in renderFrame): two draw calls — the line (a LINE_POINTS 16 THREE.Line,
  dark, 0.75 opaque) and the float (a six-sided double cone, red cap over a white belly with a dark quill, flat-shaded,
  per-vertex colours; FLOAT_R 0.08 across the flats, 0.2 m tall with its quill). On the water it bobs (±0.012 m), sinks
  FLOAT_SINK 0.2 × dip and tips with a bite; on land it
  lies on its side. Prewarmed with the others.
- Not on a server's wire: the others do not see the line (§96 phase 1).

### 106.5 The guide, the scene aid, tests

- The Survival Guide's *Fish* (Animals): a spear in shallow water, the dive in deep water, the rod — how it is made, the
  cast, the nibble and the bite, its casts.
- `?scene=fishing` (diagnostics `FISHING_SCENE` { ahead 7, radius 3, deep 2 }): a pond ahead on level grass with two fish
  and, with `?hold=fishing_rod`, the float cast to its middle.
- Tests: `tests/unit/fishing.test.js` (the cast's speed and reach, the rod's item, draw and recipe, landing on water and on
  land, the bite from start to hook, the escape and the nibble pulled, a darting fish never comes, the quiet hint, the snap
  and a pond let dry, the line's sag; the spear in a stream and in a deep pond, the dive and the rise, a fish steered by
  `floatAt`; main's wiring).

## 107. Chiselled blocks: the figures' shape language — `src/modelKit.js`, `src/figureKit.js`, `src/avatarModel.js`, `src/zombieModel.js`, `src/animalModels.js`, `src/pilotModels.js`, `src/plantKit.js`, `src/watcherModel.js`, `src/gallery.js`

The user (2026-11-19): "My kids voted and they like the blocky graphics better than the tessellated polygons/hexagonal
prisms used to build the characters and mobs. Is there any way we can go back to cubism while maintaining the newly
developed textural detail." Shown three looks side by side over the same painted atlases — the hex-faceted one, CHISELLED
BLOCKS (rectangular cross-sections, the tapers kept) and plain boxes — they chose **chiselled blocks**. Amends §69.1,
§91.2, §91.4 and §104 (the shapes; their counts) and docs/DESIGN-characters.md §2. Nothing else moves: the atlases and
every painter, the rigs and bones, the poses, the renderers and their draw calls, the held items, the light.

### 107.1 The language (`modelKit.js`)

- `basePolygon` is where every `loft`, `prism`, `pyramid`, `sweep` and `wrapU` takes its cross-section. In the **'block'**
  language (the game's, the default) it is a rectangle square to the part's axes: half-sides `BLOCK_K` 0.9 × (rx, rz)
  (about the area of the hexagon it replaces), whatever `sides`, `phase` or `corners` the part asks for; five points — the
  seam's, in the middle of the back, and the four corners — so a strip still starts at the back (u 0), has the middle of the
  front at u 0.5 and the flanks' middles at 0.25 and 0.75: **every painted strip wraps a block as it wrapped a column**
  (a shirt's buttons down the front, a face on the front face). A part's rings are kept: it tapers, swells and comes to a
  point as before (chiselled, not boxed). A plain block is 16 triangles (5 side quads, two caps of 3).
- `chamferBox` has square edges in blocks (a 0.1 mm chamfer keeps its faces, groups and uvs). `wedge` is unchanged.
- **'hex'** is each part's own n-gon (the faceted look, kept for a comparison): `setShapeLanguage('block'|'hex')`
  (RangeError otherwise), `shapeLanguage()`, `withShapeLanguage(s, fn)` (builds in `s`, then back, also after a throw).
- **`keep: true`** on `loft` / `prism` / `pyramid` / `sweep` / `basePolygon` / `wrapU` is the part's own n-gon whatever the
  language: **the plants** (`plantKit.js` wraps `loft`) and **the Hollow Watcher** (`watcherModel.js`: its hex bands, its
  posts, its crystal, its smoke) keep theirs; the pilot's old plants are built in 'hex' (`pilotModels.js`). §105 is not
  amended: the user's vote was on characters and mobs.
- A loft still needs two rings and three sides or corners (RangeError), in either language.

### 107.2 Heads and hair on a block skull (`figureKit.js`)

- The head is its ring profile (`KID_HEAD`, `ROUND_HEAD`, `OVAL_HEAD`, the zombies') over a rectangle: a flat face, flat
  flanks, a jaw that narrows. `headSkin` paints the face where it did (the front, by `wrapU`); its strip is at most
  `HEAD_STRIP_MAX` 250 px round (a block is longer round than a 256² atlas is wide at DENSITY.head). The ears are rooted
  0.004 inside the head's flank at their height (the polygon's reach × the ring's width there).
- A block's skull has four sharp edges, and they do not stand at one yaw all the way up (its rings narrow and shift).
  `headCornerYaws(H)` are a head's own corners (degrees round from the back) in the kit's language; `capYaws(H)` a cap's
  points: straight behind, each corner, halfway between each two (replaces the constant `CAP_YAWS`); `massYaws(H,
  around)` as many points as asked for, the nearest to each corner moved onto it (`hairMass`'s default). In blocks
  `hairMass` moves each corner point, ring by ring, onto the skull's edge at that ring's pitch (`skullEdgeYaw`: the yaw
  within 25° at which the head reaches farthest; kept from the ring below where there is no edge — the flat top), and
  stands it `EDGE_CLEAR` 0.004 farther off. So no edge of the skull shows: `hairGaps` and `zombieHairGaps` are 0 for
  every cut and kind.
- A `clump` is a slab `CLUMP_THICK` 0.7 of its `t` thick (a block is as thick at its edges as in its middle), so the
  avatars stand as tall as before to within 5 mm (§91.1's heights are unchanged).
- The zombies' caps use `capYaws(H)` and rings [0, 0.1, 0.2, 0.3, 0.4, 0.55, 0.78, 1]; the walker's hairline arches up
  over the brow (166° → 32, 180° → 33: on a flat forehead a dip in the middle folds the rim).

### 107.3 The animals (`animalModels.js`)

- Trunks, legs, heads, horns, antlers, tails, manes and feathers are blocks and square-section sweeps; a feather or an
  ear card is a thin rectangle. `lumpy` (the fleece's lumps) does nothing in blocks: a fleece is a plain block and the
  wool is its paint. The fish's lying pose is `lie { mid 0.1, up 0.075 }` (a block is wider on its side).

### 107.4 Counts (triangles)

- Avatars: Caelan 1,136, Brayden 1,236, Annabelle 1,546 (hair 382 / 442 / 606); a bone is at least 16. The first-person
  hand 310.
- Zombies: walker 877, runner 919, alpha 926 (legs and arms drawn twice).
- Animals, a whole one: cow 576 (bull 666), sheep 422 (ram 554), horse 550 (tame 698), wolf 438, deer 464 (stag 652),
  rabbit 339, pheasant 334 (cock 356), turkey 362 (tom 524), bear 424, fish 96, pig 462.

### 107.5 Tests

`tests/unit/modelKit.test.js` (the language: rectangles of BLOCK_K, rings kept, the strip's seam and front, every
primitive closed and outward in blocks, `keep`, the faceted language asked for and given back; the primitives' own tests
run in 'hex'), `avatarModel.test.js` and `zombieModel.test.js` (budgets, no hair gap, winding), `avatarRenderer.test.js`
(the skirt as a block), `animalModels.test.js` (the fish), `fauna.test.js` (a coat's main colour is measured across its
faces, weighed by their size, not at its corners).

## 108. Better graphics: cast shadows, clouds, waves and moving water — `src/shadows.js`, `src/cloudRenderer.js`, `src/waterShader.js` (three), `src/renderer.js`, `src/lightShader.js`, `src/avatarRenderer.js`, `src/diagnostics.js`, `src/main.js`

The request (2026-11-26): "add better graphics". Nothing of the art is touched (the kids chose it: §90, §105, §107): the
blocks' and figures' textures and shapes stay. What changes is the light and the air round them. Three effects, all in the
renderer, none in a save, none on a server's wire, none re-meshing a chunk. Amends §62 (one more factor in the light
shader) and the renderer's contract (one more call, two more options).

### 108.1 Cast shadows (`shadows.js`, `lightShader.js`)

- The renderer's one DirectionalLight (the sun by day, the moon by night: §68) casts a shadow: one `PCFShadowMap` of
  `SHADOW_MAP_SIZE` 2048², an orthographic box `SHADOW_RANGE` 56 m to each side of the camera, the light
  `SHADOW_LIGHT_DISTANCE` 180 m from its centre (the box 360 m deep: the whole world height at any sun angle).
- **Who casts and who receives.** Chunk meshes are adopted as they are made (`adoptChunkMesh(mesh, layer)`, bricks too):
  the opaque and the cutout layer cast and receive, the translucent layer (water) only receives. The cutout layer casts
  through `createCutoutDepthMaterial`: the block atlas's alpha for the blocks, the plant atlas's for the plants (§105's
  rule, u past 1.5), so leaves and grass cast their outline. Everything else is found by a walk of the scene every
  `SHADOW_SCAN_EVERY` 4 frames, once per mesh (`userData.caelShadow`): a mesh with a lit material (`isLitMaterial`)
  receives, and casts unless its material is `transparent`. `userData.caelNoShadow === true` on a mesh or anything above
  it keeps it out altogether: the first-person hand (`avatarRenderer`'s `armGroup`).
- **The box does not swim.** Its centre is the camera's position moved across the light onto the map's texel grid
  (`snapShadowCentre`, PURE); the light is placed there by `beforeRender`, and the map is drawn, every `SHADOW_EVERY`
  2nd frame (`shadowMap.autoUpdate` false). With shadows on, `setSky` no longer places the light (it hands its direction to
  `setLight`); with them off the light stands 200 along its direction from the origin, as before.
- **Strength** (`shadowStrength(lightY, overcast)`, PURE → `LightShadow.intensity`): 0 while the light is below
  `SHADOW_FADE_LOW` 0.04 (unit direction y), smoothstep up to `SHADOW_MAX` 0.9 at `SHADOW_FADE_HIGH` 0.22, × (1 − 0.75 ·
  overcast) (`SHADOW_OVERCAST_KEEPS` 0.25). No map is drawn while it is 0.
- **In the light shader** (amends §62): `caelShade` is the directional light's shadow factor (1 in the open, and always 1
  without shadows); the hemisphere light is × `mix(1, caelShade, SHADOW_SKY_SHARE 0.4)`, so a shadow also takes a share of
  the sky's light and reads on dark grass as on pale sand. Block light and the floor are not shadowed. The anchor is
  optional (`required: false`): a three without that line gives shadows on the sun's light alone.
- **Off and on.** `createRenderer(..., { shadows })`: default on. Main passes `params.shadows ?? !touchOn`: off in touch
  mode (tablets), `?shadows=on|off` forces either. The tests' stub renderer has no `shadowMap`: no shadows, nothing set.

### 108.2 Clouds (`cloudRenderer.js`)

- One flat sheet at `CLOUD_HEIGHT` 196 (above WORLD_HEIGHT 128), a disc of `CLOUD_RADIUS` 940 m that follows the
  camera's (x, z); a ShaderMaterial, transparent, no depth write, no fog, `renderOrder` −1 (in the transparent pass before
  the water, the rain and the smoke; after the stars and the sun, so a cloud passes in front of the sun; terrain hides it).
- The picture: four octaves of value noise over the WORLD's (x, z) + drift, sampled at the centre of `CLOUD_CELL` 6 m
  squares (chunky, like the blocks' pixels), one period `CLOUD_SCALE` 150 m. A cloud is where the noise passes
  1 − cover: `cloudCover(overcast)` = `CLOUD_COVER_FAIR` 0.42 → `CLOUD_COVER_OVERCAST` 0.9. Brighter on the side toward the
  light (five steps), thinner and the horizon's colour into the distance, gone by the sheet's rim.
- Colours (`cloudColors(sky)`, PURE, sRGB): lit = the sun's colour toward white × (0.2 + 0.8 · daylight), greyer under an
  overcast; shade = the sky's own blue-grey; haze = the horizon. So: white at noon, amber at dusk, slate at night.
- Drift: `drift(dt, wind)` moves the lookup against the wind (§101's `Wind`: x, z, speed) at `CLOUD_WIND_FACTOR` 2.5 × its
  ground speed, never under `CLOUD_MIN_DRIFT` 1.2 m/s; dt capped at 0.25 s. The clouds are a picture only: they are not the
  weather (§84 decides the rain; the overcast only thickens them) and are not the same on two players' screens.
- Hidden while the camera is under water. `createRenderer(..., { clouds: false })` leaves them out.

### 108.3 The water's surface (`waterShader.js`)

- `applyWaterSurface(translucentMaterial)` patches the chunks' translucent material on top of `applyChunkLight` (program
  key `caelancraft-chunk-light-water`) and returns its uniforms. Only faces whose normal points up (`vCaelUp` > 0.5) change.
- **Waves** (the user, the same day: "put waves"). Three slow swells (`WAVE_SWELLS`: direction, wavelength 9 / 5.3 /
  3.1 m, 0.9 / 1.3 / 1.9 rad/s, shares 0.5 / 0.3 / 0.2 of the height) cross the WORLD's (x, z): `waveAt(x, z, t)` (PURE; the
  GLSL `caelWave` is the same sum) = [height −1..1, d/dx, d/dz]. In the VERTEX shader every vertex of the layer moves up
  and down by `caelWaterWave` × weight × height, the weight `clamp(fract(y) / WAVE_FULL_AT 0.45, 0, 1)`: a vertex at a
  whole height (a cell's floor, a full cell under a block) stays, a surface vertex moves, and two faces that share a
  point move it alike, so tops and side strips stay joined; shallow water moves less and never through its floor. The
  height `caelWaterWave` is `waveHeight(wind.strength)`, `WAVE_CALM` 0.05 → `WAVE_WINDY` 0.11 m (0.875 + 0.11 < 1: a crest
  stays in its cell), eased over `WAVE_EASE_S` 8 s in `setFx` (a gust does not pump the sea). In the fragment shader the
  waves' slope tilts the surface (× 2, for the sky's mirror and the glint), crests are up to `WAVE_SHADE` 0.2 brighter and
  troughs darker, and **foam** lies on crests above `WAVE_FOAM_FROM` 0.42 of the height, broken up by the ripples, three
  steps, up to `WAVE_FOAM` 0.6 white in a full wind and a fifth of that in a calm (`caelWaterFoam`: white in the light
  there is). The waves are drawn only: physics, swimming, the fishing float and the fluids know a flat surface.
- Ripples: two layers of value noise sliding over the WORLD's (x, z) in `WATER_PIXEL` 1/16 m squares; the colour is ×
  (1 ± `WATER_RIPPLE` 0.1). The ripples tilt the surface: seen at a low angle it takes up to `WATER_SKY_MIX` 0.55 of the
  sky's colour (the horizon's, dimmed with the sky's light) and up to `WATER_SKY_OPACITY` 0.5 more opacity.
- The glint of the active light: sparkles on the ripples (three steps of brightness) within `WATER_SPARKLE_NEAR` 14 →
  `WATER_SPARKLE_FAR` 48 m of the eye, and beyond them a soft road of light on the flat water. Its colour is the
  light's × 0.45 × its intensity × (1 − overcast).
- Everything of it is × `caelSky` (§62): under a roof there is no sky to mirror and no glint.

### 108.4 The renderer and main

- `Renderer.setFx(t, wind?)`: the effect clock in seconds and the wind. The water's clock is `t mod 3600`; the clouds
  drift by the clock's change (the first call only starts it). Main calls it every frame before `render()` with `fxTime`
  and `windNow()`. A non-finite `t` is ignored.
- `setSky` also sets the clouds' colours and cover, the shadows' light and strength, and the water's light, glint, sky
  and foam. `setFx`'s `wind.strength` (0..1) sets the waves' height.

### 108.5 Tests

`tests/unit/graphics.test.js`: the strength curve; the snap (less than a texel, only across the light, the same grid after
a whole number of texels); the shadows' set-up, the layers, the every-other-frame placing, the scan (solid, see-through,
unlit, `caelNoShadow`, chunk materials); the cutout depth material against the installed three's depth shader; the light
shader's two lines; the clouds' cover, colours, drift and place; the waves (shares, bounds, slopes against
finite differences, height by wind, the easing in `setFx`); the water patch against three's Lambert shader; the
renderer's wiring with the stub; `?shadows=`. Seen in the game (Windows Chrome headless): shadows of trees on sand, of
the animals and the avatar on grass; clouds over the sea; the sun's road on the water.

## 109. Black holes v3: one model — masses, the flow, rest, orbits, mergers, the Hawking Seed, the memory — `src/holeField.js`, `src/holeMemory.js` (PURE, new), `src/blackholes.js`, `src/vortexRenderer.js`, `src/blocks.js`, `src/tiles.js`, `src/harvest.js`, `src/pickerModel.js`, `src/commands.js`, `src/storage.js`, `src/types.js`, `src/diagnostics.js`, `src/main.js`

Supersedes §29 and §54 where they differ. The user's brief: a creation that is an explosion, then an implosion, then a
central mass with a swirling horizon; holes that suck in more, wander, pull so hard near the horizon that the pull
overpowers the turning and nothing gets away; holes that attract each other, orbit and merge into a bigger one; an end
only by a Hawking Seed; a memory of what was swallowed and when, in a tesseract; masses modelled physically — and all of
it **from one first-principles model, not wired up property by property**. After the second build (2026-11-27):
"Black holes are dying quickly on their own and it's possible to see past the event horizon. I think the physics are
wrong, unless small black holes should truly be short lived." — they were not dying, they were **drifting away**
(§109.4: the wander is gone), the shadow was not opaque (§109.8), and a hole of this mass is not short-lived (§109.6).

### 109.1 The model (`holeField.js`)

A hole is a mass M in a medium. The world has two constants: the speed of light `BLACK_HOLE_C` 24 m/s (nothing moves
faster: a sprinting flight is 21.6) and the Schwarzschild radius of a seed mass `BLACK_HOLE_RS` 0.3 m (the black core
that is drawn, `VORTEX_CORE_R`). They fix the one gravitational parameter, `HOLE_GM` Γ = r_s·c²/2 = 86.4 m³/s² per seed
mass. `size` = M / M₀ (`BLACK_HOLE_SEED_MASS_T` 100 000 t), and every radius is worked out from min(size,
`BLACK_HOLE_MAX_SIZE` 4) — a stated concession: the world holds no larger horizon.

| | law | a seed mass |
|---|---|---|
| horizon `schwarzschildRadius` | r_s = 2ΓM/c² ∝ M | 0.3 m |
| shadow `shadowRadius(size, Q/M)` | (3√3/2)·r_s, × (1 + √(1 − (Q/M)²))/2 for a charged hole (Reissner–Nordström) | 0.78 m |
| disk's inner edge `iscoRadius` | 3·r_s | 0.9 m |
| Bondi radius `bondiRadius` | 2ΓM/c_s², `BLACK_HOLE_SOUND_SPEED` c_s 4.3 | 9.35 m |
| reach `reachRadius` | r_B·√(c_s/u_min), `BLACK_HOLE_FLOW_MIN` 0.6 | 25 m |
| tidal radius `tidalRadius(size, κ)` | ∛(2ΓM/κ), κ the material's cohesion | stone 4 m |
| no return `noReturnRadius(size, v)` | 2ΓM/v² for a mover of top speed v | walk 9.3, sprint 5.5, fly 1.5, sprinting flight 0.37 m |

- **The flow.** The medium falls in at the escape speed, `inflowSpeed` u = √(2ΓM/r) (never above c) inside the Bondi
  radius and c_s·(r_B/r)² outside (continuity), and turns: `swirlSpeed` = `BLACK_HOLE_DISK_SHARE` 0.8 of the Keplerian
  speed √(ΓM/r) from the disk's inner edge (rising from 0 at r_i to its share at 2·r_i) to r_B, then ∝ 1/r; both × the
  window 1 − (r/R)² that ends them at the reach. `addFlow(out, size, centre, point)`: the inflow toward the centre, the
  swirl along +θ = (−vz, 0, vx)/ρ × ρ/r.
- **Light things are carried.** `BlackHoles.flowAt(x, y, z, out, except?)` sums the holes' flows (m/s);
  `pullAt` = `flowAt` × `GROUND_ACCEL`, which §12 adds to the velocity a body heads for — so a body moves with its own
  velocity plus the flow's. The rules are consequences: **no way back** from inside the radius where the inflow passes
  a mover's top speed; **the pull overpowers the turning** (inside r_B the swirl is 0.8/√2 of the inflow, none inside
  r_i; far out the swirl is the larger); the horizon is where the inflow is c. Loose items close on the flow at
  `LOOSE_FLOW_RATE` 4 /s where it is at least `LOOSE_FLOW_MIN` 0.5 m/s (main `stepLooseInHoles`).
- **Swallowed**: a VORTEX swallows a body whose cylinder comes within its shadow `rh` of its centre (or overlaps its
  cell), `swallowing(p)`; a point, `swallowingPoint`. `clearance(x, y, z)` = least (distance − reach): `respawnPoint`
  wants ≥ 0 (`BLACK_HOLE_RESPAWN_RINGS` 128).
- **Birth is a point blast** (`blastRadius(s)` = `BLACK_HOLE_BLAST_R` 10 · s^(2/5), Sedov–Taylor; `addBlast`: inside
  the fireball the medium flows OUT at (2/5)·r/t, never above c). Timings: ARM 0.4 s, FLASH 0.9 s (the explosion),
  IMPLODE 1.6 s (the mass assembles as s²: the flow is that of size·s²), then VORTEX; the forming flare
  `BLACK_HOLE_FORM_S` 1.2 s. Nothing is eaten in FLASH; IMPLODE eats three times as fast.
- **An evaporating hole's light drives a wind**: `windSpeed(size₀, f, r, reach)` = c·(1/f² − 1)·(r_w/r)², r_w =
  `BLACK_HOLE_WIND_R` 1.35 × size₀ (luminosity ∝ 1/M²): added outward to its (shrinking) inflow.
- **Heavy things have inertia** (§109.4): Newton's Γ·m/(d² + ε²) and `radiationReaction` (the 2.5-post-Newtonian
  term; Peters' decay on a circle).

### 109.2 Masses (`holeMemory.js`)

`massOfBlock(id)` tonnes = density (kg/m³: stone 2600, earth 1500, sand 1600, timber 650, leaves and cloth 150, glass
2500, snow 300, gold 19 300, iron 7870, the Hawking Seed 10⁶ …; a block that does not fill its cell 5 % of its
group's) × `HEX_AREA` × 1 m. `cohesionOf(id)` κ (1/s²): loose stuff 0.5, earth 1, timber and glass 1.9, stone 2.7, ore,
metal and obsidian 6.4, the Collapsar Charge and the Portal Generator 11 (`MIN_COHESION` 0.5). Beings: `BEING_KINDS`
(player, pig, zombie, then `ANIMAL_KINDS`), `whatOfBeing`, `beingOfWhat`, `massOfWhat`, `nameOfWhat`; `WHAT_ITEM` 0xEF
(a kilogram). A hole (`BlackHole`: `id, mass, charge, size, rh, re, rb, rp, eatEnd, ux, uy, uz, memory, priority, evap`)
is born with M₀; `feed(h, what, n = 1, massT?)` adds mass and remembers (update calls it for every cell, main for every
being and loose item); `holeSize`, `eatsPerRound(size)` = round(2·size) in 1…16, `massText` ('104 kt', '1.23 Mt').

### 109.3 Eating

`EAT_OFFSETS` reaches `EAT_MAX_RADIUS` (the widest tidal radius), with `EAT_DISTANCES` and `eatCount(radius)`. A due
hole takes its nearest cells that it `canSwallow` **and that lie within the tidal radius of their own material**
(d³·κ ≤ 2ΓM): sand from 7 m, stone from 4. `eatsPerRound` cells a round; a Hawking Seed within reach first, whatever
the round (`priority`). The chunk limit of §29 stands (a hole a limit held back stays due).

### 109.4 Rest and orbits (`_move`, `motion` true)

**A hole with no other hole in range stays exactly where it formed.** Vortices in loaded columns, per step (≤ 0.1 s):
gravity between every pair within twice the larger reach, lighter moves more; the pair's radiation reaction, shared by
mass; **drag** — the velocity closes on the flow of the OTHER holes where the hole sits (`flowAt(…, except)`) at
`BLACK_HOLE_DRAG` 0.3 /s (it accretes the medium), which is what sweeps a pair into orbit, and on rest when no other
hole's flow reaches it (below `HOLE_REST_SPEED` 1 mm/s it stops); speed ≤ `BLACK_HOLE_MAX_SPEED` 8. A hole whose centre
leaves its cell moves its `BLACK_HOLE` there (`_moveTo`; `_writing` keeps `onBlockChange` out): the cell in the way is
swallowed (an EatRecord), the old cell is AIR; a cell it cannot swallow, an unloaded column, y < 2 or y > WORLD_HEIGHT
− 3 turn it back (velocity × −0.5). A hole keeps its `id` (main keys its particle stream by it). Measured: two seed
masses 20 m apart fall, are captured about 4 m apart, circle ~16 times and merge after ~40 s; very close or very unequal
pairs plunge at once.

**No wander, and why.** The first builds jostled every hole with Brownian kicks (`BLACK_HOLE_WANDER_SPEED` 0.35 m/s ÷
√(M/M₀), 0.3 of it upright). That was wrong by the model's own physics — the thermal speed of a body is √(kT/M), which
for 100,000 t is about 10⁻¹⁴ m/s — and it broke the game: logged in a real world, a charge set off on the ground gave a
hole that had sunk a cell into the ground 8 s after it formed and was 20 m away under the surface after two minutes,
leaving one small pit. To the players that was a black hole "dying quickly on its own". The constant is deleted; the
`random` argument of `BlackHoles` is kept and unused. The world's gravity does not move a hole either, on purpose: a
hole that fell would be through the bedrock in seconds.

### 109.5 Mergers

Shadows touching (d < rh₁ + rh₂) → the heavier swallows the other (`_merge`): mass M₁ + M₂ less `mergerLoss` =
`BLACK_HOLE_MERGE_LOSS` 0.048 × (4η)² (gravitational waves); charges and memories add; centre of mass, momentum. Event
`merged` ({ mass, size, lost, with }); a shock ring (`Burst`, `BURST_MERGE`) for `BLACK_HOLE_BURST_S` 1.4 s. Main: the
crack, sparks, a screen flash, the chat line, and **one Hawking Seed thrown out** (`ejectSeed`: a loose item in
Survival, its ghost in Creative).

### 109.6 The Hawking Seed and the end

`HAWKING_SEED` 179 (tile 108; dense, radiant, charged matter; placeable, in the picker's Exotic section; Survival gets
it only from a merger). A Black Hole is **not breakable** (no harvest rule; `setblock … air` and `blackholes off` are the
administrator's). A seed that falls in — a placed block within the tides, or a thrown item (a Creative ghost counts) —
gives `HAWKING_SEED_CHARGE` **0.75** seed masses of charge (`feedSeed`; `charged` { ratio }): the shadow shrinks by
Reissner–Nordström. At charge ≥ mass the hole is extremal: the horizon lets go (`unbound`), phase `EVAPORATE`, and it
radiates itself away on Hawking's curve, M = M₀·(1 − u)^⅓ (`hawkingFraction`), over `evaporationTime` =
`BLACK_HOLE_EVAPORATE_S` **30 s** × (mass in seed masses, at least 1)³ — Hawking's τ ∝ M³, from the same dM/dt ∝ −1/M²
as the curve — at most `BLACK_HOLE_EVAPORATE_MAX_S` **180 s**: a new hole is gone in half a minute, one of 1.5 seed
masses in 101 s, anything from 1.82 up in three minutes; for most of that time it hardly shrinks, and it goes in a
rush at the end. (First build: 2 seed masses a seed and 6 s a seed mass, so one seed ended a new hole in six seconds;
the players found that "dying too fast", 2026-11-26.) So a new hole takes **two** seeds, a merged pair three, the
largest (4 seed masses) six, and a hole one seed short crackles with arcs until the last comes; a merger throws out
one seed, so in Survival ending a hole takes several mergers' worth. It eats and swallows nothing; its memory comes back in step with the mass shed (`radiate` { what, n },
last in first out, ≤ `HOLE_MEMORY_RETURN_MAX` 40 rows); at the end the cell is AIR, `evaporated`, a blue-white shock
ring (`BURST_HAWKING`). Main `radiateBack`: blocks as loose stacks (ghosts in Creative), animals and pigs alive beside
the hole, the player with a line. A heavier hole needs more seeds.

**Left alone, a hole does not die.** Hawking's lifetime is 8.4·10⁻¹⁷ s × (M/kg)³: for a seed mass (10⁸ kg) that is
8.4·10⁷ s, about **2.7 years** — small black holes are short-lived only when they are far smaller than these (1,000 t
lasts 84 s). So nothing here evaporates by itself: no timer, no decay of the mass. The seed is the game's short cut to
the end of that life (the charge takes the horizon away), and the 30 s … 3 min above are the pace of that end, not of a
hole's natural life.

### 109.7 The memory (`HoleMemory`)

A rank-4 tensor 16 to a side (`TESSERACT_SIDE`, 65 536 cells, stored sparsely): a thing is a byte (a block id, a
being's code from 0xF0, `WHAT_ITEM`), a moment is a byte (`memoryWhen(day, time)`: the day mod 16, the sixteenth of the
day), and the four hexadecimal digits are the cell's coordinates, T[w][x][y][z] (`tesseractIndex`, `tesseractCoords`).
`record(what, when, n)`, `at(w, x, y, z)`, `hyperplane(axis, i)` (the sum over one 3-D slice: axis 2 is a day), `count`,
`mass`, `things(now)`, `returns(now, max)`, `describe(top)`, `absorb(other)` (the tensor sum: a merger), `export()` /
`HoleMemory.from(raw)`, at most `HOLE_MEMORY_MAX` 4096 cells (the emptiest go; `total` keeps counting).
`BlackHoles.setClock(day, time)` is the present. `blackholes memory` reads the nearest hole's out
(`BlackHoleCommands.memoryOf`); `blackholes list` shows masses.

### 109.8 Effects, views, saving

`PHASE` gains `EVAPORATE` 4 and `BURST` 5 (a view of a shock ring, not a hole's phase). `VortexView` gains `size` (the
shadow against a seed mass's) and `charge`. `flash()`: FLASH 900·(1 − u)², a shock ring 700·(1 − s)², an evaporating
hole up to 420, blue-white 0xcfe4ff. `cameraFx`: the explosion's shake 0.14 m, a merger's ring-down 0.09 m at 13 Hz,
the stretch inside the Bondi radius. `renderItems`: the charge copy swells over the first 12 % of FLASH and is gone.
**`vortexRenderer`**: `aCentre` is (x, y, z, size); the billboard also has `aCharge`; FLASH draws the fireball (the
shell, Sedov radius, double-sided, opaque at first) with a glare and a shock ring on the billboard; `BURST` a shock
ring and its echo; a charged hole crackles with arcs; an evaporating one brightens, turns blue-white (hue 213°, never
violet) and loses its disk; the disk's arms turn (`DISK_SPIN_HZ` 0.18). **Nothing is seen through the shadow:** inside
the photon ring the billboard's alpha is 1 whatever the hole's strength (it was 0.92 × (0.55 + 0.45·strength), and the
land behind showed through as a ghost — "it's possible to see past the event horizon"), the disk's far half is
hidden by exactly that alpha, and the opaque black sphere (which writes depth) is the whole shadow up to just inside
the photon ring — `VORTEX_SHADOW_R` 0.68 × the hole's size, where it was the horizon alone (`VORTEX_CORE_R` 0.3) — so
sparks, water and clouds behind a hole are not drawn over it either. Saved: `holes` = `exportHoles()` rows
[q, y, r, mass, charge, memory] for holes that are no longer plain seed masses (`storage.normalizeHolesJSON`,
`importHoles` after `loadFromEdits`); positions inside a cell and velocities are not saved. `?scene=bh-explode |
bh-implode | bh-vortex | bh-big | bh-charged | bh-evaporate | bh-pair | bh-merge` stage a state for screenshots
(`?ahead=` metres). On a server (phase 1) holes do not step, as before.

### 109.9 Tests

`tests/unit/holePhysics.test.js` (the field's laws, masses and cohesion, the tesseract, a lone hole at rest for three
minutes, a pushed hole moving cell to cell and coming to rest, turning back, a pair
that orbits and merges, mass and momentum at a merger, the seed and the evaporation, saving);
`tests/unit/blackholes.test.js` rewritten where §109 changed the rules (the flow, the no-return radii on the real
`stepPlayer` at 30/60/144 Hz, tides by material, timings, strings). Not covered by a test: main's effects, `ejectSeed`,
`radiateBack` and `stepLooseInHoles` (seen in the game only).

## 110. Wormholes: the Portal Generator and the Portal Gun — `src/portals.js` (PURE, new), `src/portalRenderer.js` (three, new), `src/blocks.js`, `src/tiles.js`, `src/harvest.js`, `src/pickerModel.js`, `src/storage.js`, `src/types.js`, `src/diagnostics.js`, `src/main.js`; §110.3, §110.5: `src/world.js`, `src/renderer.js`, `src/circuitParts.js`, `src/circuits.js`, `src/config.js`; §110.2, §110.6: `src/circuitGeometry.js`, `src/items.js`, `src/itemArt.js`, `src/purpose.js`

The user's brief: paired or randomized wormholes joining far parts of the world through a tear in space-time; pairs are
deterministic, unpaired ones random; the mouth shows the destination mirrored deep inside. After the first build
(2026-11-26): "The farside should appear in the mouth or, in the case of multidirectional portals, the mouth should
switch between randomized endpoints. Also, the portals require a constant power source and will collapse if unpowered
… want to avoid indefinitely lived portals." — §110.3 (the far place itself is drawn in the mouth) and §110.5 (power).
After the second (2026-11-27): "I'd also like a portal gun. Portal last randomly a few seconds before collapsing, but
otherwise same physics as powered portals. Also, lose the hex block under the portal generator." — §110.6 (the gun)
and §110.2: the generator is no longer a hex cabinet, and the block under it no longer matters (the sentence was read
both ways, and both were done).

### 110.1 The model

A wormhole is two mouths — spheres of `PORTAL_RADIUS` 1 m — that are one and the same sphere (an Ellis throat of no
length). What crosses a mouth comes out of the other at the same bearing, with its motion along the bearing turned
about: `mirrorPoint(p, from, to)` = to + (p − from), `reflect(v, n)` = v − 2(v·n)·n. One map, its own inverse, and the
map of a mirror ball: a traveller who walks in from the east comes out on the east of the far mouth walking east, looking
the way it now moves (`lookVector`, `lookAngles`); a ray of light does the same, so the mouth looks like a mirror ball
that shows the far place — and the middle of the ball shows what the traveller will face on arrival.

### 110.2 Generators, pairs, loose ends

`PORTAL_GENERATOR` 180 (placeable, Exotic section) is a **device model**, not a hex block: like the 14 circuit devices
it is solid as a whole cell (it is stood on, targeted and load-bearing), not opaque, not meshed, `icon: 'flat'`, and
drawn by `circuitGeometry.MODELS` — a dark round base, a fat copper field coil, a dish of teal light, and three dark
pylons with glowing tips that cradle the mouth (13 parts, all inside the cell; `PAL.casing`, `casingLight`, `field`,
`fieldLight`). Tile 110 `portal_top` is its picture on a clear ground (the icon), tile 109 `portal_side` a swatch of
its casing that nothing draws. It holds a mouth centred `PORTAL_LIFT` 2.5 above the bottom of its cell: stand on it
and the middle of the body is inside.

`pairPortals`: generators are joined **two by two in the order they were placed** (`seq`) — the first with the
second, the third with the fourth — deterministic, and whether or not they have power. **Nothing under a generator
matters** (an earlier build tuned it by the block it stood on: gone, with `Generator.base` and the `getBlock`
arguments). The odd one out is unpaired: its far mouth is loose at `randomDestination(seed, cell, roll,
surfaceHeight)` — 200 … 1500 m off (`PORTAL_RANDOM_MIN/MAX`), on dry land when one of 12 tries finds some, floating
`PORTAL_LOOSE_LIFT` 1.5 over the ground — and, while the wormhole is open, snaps to another place every
`PORTAL_WANDER_S` **20 s** (`roll`++), not while a traveller is still inside one of its mouths. The loose mouth is a
real mouth: it leads back. Taking a generator away closes the order up (the second then joins the third).
`class Portals { generators, pairs, size, generatorCount, version, clear(), setWorld(seed, surfaceHeight), add(q, y,
r, seq?, roll?), remove, shoot(x, y, z, hold) (§110.6), onBlockChange(q, y, r, prev, next), load(edits, rows),
export(), stage(field), update(dt, held?, powered?) → PortalEvent[] (reused), mouths(x, y, z, range, out) → Mouth[]
(pooled: id, centre, far centre, paired, loose, version, open, fade — OPEN mouths only), transit(who, x, y, z, out,
small?) → Transit|null, describe(q, y, r) }`, at most `PORTAL_MAX` 64 generators. `Generator` carries `powered,
field, open` and, for §110.6, `shot, hold, mate`. `version` bumps for generators only (it is what the autosave
watches).

### 110.3 Going through, and what is seen

`transit`: a point inside an open mouth (radius `PORTAL_RADIUS` × the aperture) goes through unless the traveller just
came out of it — it must first leave by `PORTAL_REARM` 0.6 (`who.wormhole` holds the mouth's id meanwhile). A body
passes only a throat at least `PORTAL_PASS` 0.5 wide; `small` things (main: loose items) pass any open one. Main
`stepPortals` (on a server too): the player (the middle of the body) — `game.teleport`, the velocity and the look
reflected, a dark blink, a whoosh, sparks at both ends — and loose items. Not mobs.

**The far place itself is in the mouth.** `portalRenderer`: one sphere per mouth (the nearest `PORTAL_MAX_DRAWN` 8
within `PORTAL_DRAW_RANGE` 96), opaque, scaled by aperture × the snap's fade, each with a cube of six pictures
(`THREE.WebGLCubeRenderTarget`, `PORTAL_CUBE_SIZE` 256 px a face; half floats where the GPU can draw into them, else
bytes) and the fragment shader `textureCube( uFar, reflect( view, n ) )` — the model's map, read from pictures **taken
from the far mouth**: the world as it stands there now — the land, what was built or dug, water, animals, the weather's
sky. Darkened toward the limb with slow rings; the limb a bright ring, teal for a pair (`PORTAL_RIM_PAIRED`), amber for
a loose end.
- **Taking the pictures.** `Renderer.renderCubeFace(target, face, x, y, z, range, hide?)` draws the scene from an eye
  elsewhere into one cube face: a camera of field of view **−90°** (three's CubeCamera convention, so the cube reads
  with the world direction as it is; faces and ups `CUBE_FACE_DIRS`, `CUBE_FACE_UPS`), far plane 1.25 × `range`, the
  sky dome, sun, moon, stars and clouds moved round that eye, the fog from 0.45 × `range` to `range` in the sky's own
  fog colour (never the underwater one), the highlight, the dig trace and `hideFromFarLooks`' objects (the first-person
  hand) not drawn, `hide` (the mouth that shows the target) not drawn, the shadow map left as the last frame drew it.
  From the first such call on, every draw shows only the chunk meshes whose chunk begins within the look's fog +
  `CHUNK_HIDE_PAD` 40 m (`showChunksWithin`): a far place kept meshed is not a fog-coloured shape on the player's
  horizon. `PortalRenderer.capture(look, eye, ready)` takes ONE picture a frame, for the nearest `PORTAL_LIVE_MAX` 2
  drawn mouths whose far place is `ready`: a mouth short of its six first (the face the eye looks into first,
  `faceOrder`), else each in turn — so what moves over there moves in the ball, a few times a second. Until a mouth
  has all six it shows the throat's own dark swirl (`uSeen` 0); the far place then fades in over `PORTAL_SEEN_S` 0.5.
  A mouth whose `version` changes (its far end moved) has lost its pictures: **an unpaired mouth visibly switches
  from one endpoint to the next.** Mouths beyond the nearest two keep their last pictures.
- **The far place is kept loaded.** `World.setAnchors(places)`: `update()` also generates a disc of
  `PORTAL_VIEW_CHUNKS` 2 + 1 chunks and meshes the inner `PORTAL_VIEW_CHUNKS` round each anchor, after the player's own
  disc and under the same budget (at least one build a call), and spares them from unloading; a place dropped from the
  list unloads like any far chunk. `World.viewReadyAt(x, z, rings = 1)`: that chunk and its `rings` neighbours are
  meshed. Main anchors the far ends of the nearest `PORTAL_LIVE_MAX` drawn mouths each frame, so the place a traveller
  steps into is loaded already. The far place is drawn out to `PORTAL_VIEW_RANGE` 34 m and fades into its haze.
- Limits, stated: the player's own model is in the pictures only in the third-person views (first person draws no
  body); a mouth seen through a mouth shows its own last pictures; the plants over there are drawn at the level of
  detail of their distance from the player (cards); everything the game simulates in loaded chunks (water, circuits,
  spreading plants) also runs in an anchored far place while it is looked at.

### 110.4 Saving, hint, scene, tests

Saved: `portals` = `export()` rows [q, y, r, seq, 0, roll] (`storage.normalizePortalsJSON`; the fifth number was the
tuning of the first builds: written as 0, ignored on load, so an old save's generators are joined by their order);
`load` finds the generators in the edits and gives them their saved order. Shots are never saved. Fields are not saved: a loaded world's wormholes open again by their supply (a second or two). The hint on
a generator: the circuit's reading of its supply (`Circuits.hintFor`: volts and `powered`, or what is missing — earth,
a wire, volts), then `Portals.describe`: `joined to (q, y, r), N m away`, `unpaired: the far end moves on in N s`,
`closed: no power · …`, `no wormhole: its partner at (q, y, r) has no power`, with `opening · ` / `collapsing · `
before it while the throat is narrower than `PORTAL_PASS`. `?scene=portals`: two joined generators (one 60 m off) and an
unpaired one, each with a Copper Wire and a Voltaic Battery, their fields staged up; `?scene=portals-closing`: the same
with no batteries — collapsing; `?scene=portal-gun`: three shots, two joined and one on its own.
`tests/unit/portals.test.js` (the model, pairing by order, power, the circuit load, the renderer with a stub look, the
anchors, the shots, the generator's model). Not covered by a test: main's `stepPortals` and `Renderer.renderCubeFace` (seen in the game as
stills: the far place in both kinds of mouth, and the collapse; going through was not driven).

### 110.5 Power: a wormhole is held open, and nothing holds it for ever

One model, three constants. A throat does not stay open by itself; the generator's **field** holds it, fed by the
generator's supply and leaking away in `PORTAL_TAU_S` 1.5 s:

  d(field)/dt = (powered − field) / τ   →   up as 1 − e^(−t/τ), down as e^(−t/τ)        (`fieldAfter`, exact per step)

A wormhole's **aperture** is its field — for a pair the smaller of its two fields: one throat, held at both ends, as
wide as its weaker end — and nothing at all below `PORTAL_PINCH` 0.05 (`apertureOf`): the throat has pinched off. A
mouth's radius is `PORTAL_RADIUS` × aperture. From these: a wormhole is passable (`PORTAL_PASS` 0.5) τ·ln 2 ≈ 1 s after
power comes and for 1 s after it fails; it is gone τ·ln(1 / PINCH) ≈ 4.5 s after power fails; a flicker shorter than
a second only makes it shiver. `update` reports `opened`, `collapsed`, `snapped` (`PortalEvent`: key, both mouths,
paired); a collapsed unpaired wormhole opens **somewhere else** (`roll`++: nothing held its far end), a pair comes back
as the same pair. Main: sparks and a `sparkZap` at a collapse (red) and a snap, a `relayClick` and sparks at an opening.
Drawn (`uOpen`): a throat narrower than full is under strain — it shivers faster, its picture dims, its limb widens and
reddens — until it is a point and gone.

**Power is the game's own electricity.** The Portal Generator is a circuit part (`circuitParts` key `portal`, role
`load`, `vMin` `PORTAL_MIN_V` 4.5 V, `amps` `PORTAL_AMPS` 6 A, `earth`, a label; the 23rd entry of `PARTS`, after the
keg): it needs earth (its bottom on soil, rock, ore, metal or water down to natural ground — so a generator standing on
wood or glass needs an Earth Wire), a conductor on a live face (a battery that merely touches it feeds
nothing), and 4.5 V after the wire's drop (6 A × `WIRE_OHMS` = 0.375 V a wire cell: one battery reaches four cells,
two stacked reach farther). `Circuits.loadPowered(q, y, r)` (false with the circuits off) is what `portalPowered`
gives `Portals.update`; `_state` `powered` / `no power`; the hint as a load's. **Nothing holds a wormhole for ever:**
a Voltaic Battery (3600 A·s) holds one for **10 minutes** and then runs down (two side by side: 20); a Selenium
Panel's 3 V never reaches 4.5 V. With `circuits off`
(the command, the save flag, `?circuits=off`) there is no power and so no wormhole, and the generator leaves the
build tree with the other circuit parts (`buildTree.CIRCUIT_KEYS`).

### 110.6 The Portal Gun: a wormhole with no generator, for a few seconds

**Same physics, one difference: where the field's supply comes from.** A shot is a mouth with a full field
(`field` 1: the gun did the charging) and no generator; the shot's own charge is its supply, and it lasts `hold`
seconds — `shotHold(u)` = `PORTAL_SHOT_MIN_S` **4** … `PORTAL_SHOT_MAX_S` **10**, evenly, drawn by main with
`Math.random()` ("last randomly a few seconds"). While it lasts the field is fed (`powered`); then nothing feeds it and
it leaks away by §110.5's law, so a shot is too narrow to walk through about 1 s after its charge ends and pinched off
about 4.5 s after — 9.5 … 15.5 s from shot to nothing. A shot whose wormhole has collapsed is spent and forgotten.

- **Pairs.** `Portals.shoot(x, y, z, hold)` joins the new shot to the newest shot still held that has no partner
  (`mate`); with none it is unpaired, and its far mouth is loose like an unpaired generator's
  (`randomDestination(seed, the mouth's cell, the shot's number)`). So **one shot** is a wormhole to somewhere far
  away, and **two shots** are a wormhole between the two places (the first one's loose end lets go when the second
  lands). A pair is as wide as its narrower field, so both mouths narrow and go together, when the first charge ends;
  both are then forgotten. A shot that is already collapsing is never joined. At `PORTAL_SHOTS_MAX` 4 shots still held,
  one more makes the oldest let go. Shots and generators keep to themselves: a shot never joins a generator, never
  moves a generator pair, is not staged, saved or counted (`generatorCount`), and never bumps `version`.
- **The gun** (`items` `portal_gun` "Portal Gun", a material, stack 1, no wear; picker Tools; purpose line; icon
  `itemArt.portal_gun`; no recipe — Creative and `give`, like the generator). Main `gunPlaceStep`: with it in hand,
  Place fires once a press (a circuit control under the crosshair is still operated). `firePortalGun`: the shot goes
  straight along the look to the first solid block within `PORTAL_GUN_RANGE` 48 m and the mouth opens **touching it**
  — its centre one radius out along the face it landed on, so a shot at the ground leaves a mouth to walk into, one
  at a wall a mouth standing against it; with nothing in the way the mouth opens in the air at 48 m. A mouth whose
  centre would be nearer the eye than `PORTAL_GUN_NEAR` 2.5 m is refused ("Too close", a click). The capacitor takes
  `PORTAL_GUN_COOLDOWN_S` 0.8 s to charge again. A `sparkZap`, a line of teal sparks along the shot, and the events of
  §110.5 with `shot: true` (a zap and more sparks at the opening). The hint says what the next press does.
- Everything else is §110.1–§110.5 unchanged: the mirror ball's map, the far place drawn live in the mouth (an
  unpaired shot's far place has to load first: a second or two of swirl out of its few), the strain look while it
  collapses, loose items passing any open throat.

Not covered by a test: main's `gunPlaceStep`, `firePortalGun` and the hint (the staged scene and stills only). On a
server (phase 1) shots are the shooter's own: other players do not see them.

## 111. Vehicles: the Humvee, the Tank and the Helicopter — `src/vehicleData.js`, `src/vehicles.js`, `src/vehicleModels.js`, `src/vehicleSounds.js` (PURE, new), `src/vehicleControl.js` (new), `src/vehicleRenderer.js` (three, new), `src/vehicleHud.js` (DOM, new), `src/explosions.js`, `src/items.js`, `src/crafting.js`, `src/itemArt.js`, `src/purpose.js`, `src/pickerModel.js`, `src/buildTree.js`, `src/handbook.js`, `src/storage.js`, `src/types.js`, `src/diagnostics.js`, `src/main.js`, `src/styles.css`

The user's request: "a militaristic element. The player can craft and operate humvees, tanks, and helicopters. Tanks and helicopters
give access to crew served weapons systems." Humvees carry no gun. Everything here works in single player only (§111.7).

### 111.1 One model (`vehicleData.js`, `vehicles.js`)

- A vehicle is a mass, an engine power, a grip `mu`, a rolling coefficient and a mass factor `spin` (what it must spin up), and
  for the helicopter a rotor's radius and inertia. Nothing is tuned per behaviour:
  - drive = min(P / |v|, μ·m·g) ÷ (m·spin), weaker in reverse, fading to nothing at the governed speed `top`;
  - rolling c·m·g, drag k·v² (on the ground from the box's face; in the air such that the lean's push is used up at `top`), braking
    and sideways slip are the grip again (`BRAKE_SHARE`, `COAST_SHARE` of μ·g: the engine also holds it on a bank);
  - weight m·g along the contacts' plane: `pitch` and `roll` are the plane through six contacts (front, middle, rear, each side);
  - rotor: thrust ≤ ∛(P²·2ρA) × rotor² (and thinner air above y 108, none past 138); hands off the stick it holds itself up and
    leans against its own drift until it hovers. Hull contact when the skids touch rests on the HIGHEST ground under them.
- Power is scaled to the world's gravity (28 m/s² against 9.81): `groundPower` by g, `rotorPower` by g^1.5. Two stated
  concessions: `top` is a governor, and muzzle velocities are drawn in (a round is seen, and lands in the loaded world).
- A wall is struck (`hullCells` on the box's outline, 0.45 m apart, between `step` above the contacts' plane and the roof; past the
  outermost contact the plane runs level). `step` (1.05 m) is climbed. Only leaves (400 J) and logs (250 kJ) give way (`ramEnergy`;
  ½mv² ≥ the cost, which is taken off); every other block stops it. A crash costs hull from 14 J/kg, all of it at 160 J/kg over.
- Water deeper than `ford` stops the engine. Fuel is seconds of full power (Creative: never used).

### 111.2 Crews and weapons

- Seats: Humvee driver and three passengers; Tank driver, gunner (cannon and coaxial machine gun), commander (heavy machine gun on
  its own ring); Helicopter pilot (rockets), nose gunner, left and right door gunners. The number keys (a tablet's hotbar taps)
  take a seat. Anyone aboard drives; alone, every seat is served by the one person.
- A gun turns at its own rate, stays in its arc and follows the hull's lean (`aim`, `muzzleOf`); aboard, each is trained on the point
  70 m out along the look (`aimFrom`), and a ring shows where it really points.
- A round takes an item of its feed (Creative: free) and a `reload` first. A crew-served gun (`crew` ≥ 2) short of hands reloads
  `SHORT_CREW` (1.4) times slower for each missing one: the cannon (crew 3) alone takes 3 s × 1.96.
- Guns heat, stop at 1 and fire again below 0.4; recoil is the round's momentum. A round flies by gravity (a rocket by its motor
  first), is tested against creatures, vehicles and cells along 0.4 m steps and ends at 5 s or at the edge of the loaded world.
- The shell's and the rocket's filling make a crater by the kegs' law, R = 3.5·∛(kg / 10): `Explosions.queueBlast` → `detonate` in the
  next physics step, inside an undoable event of its own (so `undo` refills it). Creatures within 1.8 R are struck by the blast.
  `explosions off` leaves only the puff.

### 111.3 Placing, boarding, mending, packing up (`vehicleControl.js`)

Place with a vehicle in hand stands it clear of the player (the first of nine spots ahead; Survival spends it: a quarter of fuel and
no rounds; Creative: the guns come loaded). R boards (view `behind`, the camera hung `lift` above the eye; the player's own view comes back on getting
out), R gets out beside it. R with a Fuel Can: half a tank; with a Steel Plate: a fifth of the hull. A click on a
vehicle digs nothing behind it; Shift and a click packs it up (Survival: a steel hammer) with the rounds it holds. Aboard, zombies,
bears, blasts, logs and crushes cost hull instead of the player (`shield`); the hull at 0 bursts (by its fuel), drops steel plate in
Survival and puts the crew out (6 damage). A vehicle over 3 m/s knocks creatures aside, each once per 0.6 s. A teleport or a death
takes the player out of it.

### 111.4–111.6 Screen, look, sound

The panel (`#vehicle-hud`: hull, fuel, speed, seats, guns with their reload or heat, keys) and the ring are drawn only aboard and
while playing. Models are code (`vehicleModels.js`: boxes and prisms, painted camouflage × vertex colour, wheels and barrels `keep`
round); a hit flashes. Engines and guns are recipes in circuitSounds' format.

### 111.7 What is not done

On a server vehicles are refused ("Vehicles do not work on a server yet"): the server's world has no vehicles, so nobody else can take
a seat: one player serves every gun, so a crew-served gun always loads at its short-crew pace. Not driven in a browser by hand: the iPad controls aboard, the sounds, and a play in real Survival from the Work
Stump to a Tank.

### 111.8 Saves

`vehicles` (optional): rows `[kind, x, y, z, yaw, hull, fuel, [rounds…]]`, at most 12 (`normalizeVehiclesJSON`; dropped rows warn). Crews
are never saved. Autosave: the vehicles' `version`.
