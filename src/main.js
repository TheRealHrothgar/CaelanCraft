// Caelancraft — main.js: boot, state machine and the game loop. See src/CONTRACTS.md §23.
//
// DOM glue. Nothing touches `window` / `document` at module top level: `boot()` runs only when both exist,
// so the module also imports cleanly under Node (the integration harness drives the pure modules directly).
//
// States: title → loading → clickToPlay → playing ⇄ paused, playing ⇄ picker.
// Every frame is one requestAnimationFrame callback: the simulation (input, physics, clock, streaming,
// raycast) runs only while `playing`; rendering, HUD and stats run in every state that has a player.
//
// v0.8 block physics (CONTRACTS §33–§38): one BlockPhysics per world. stepPlaying runs input & interaction → player
// → black holes → pigs → blockPhysics.step (tick, fallers, trees, lit barrels, blasts) → campfires → resolveBodies
// (player, pigs, lit barrels) → unstick player → runes → streaming; renderFrame syncs the falling-block renderer,
// the particles, the explosion light and the camera shake.
//
// v0.9 Survival (CONTRACTS §42–§49, docs/DESIGN-survival.md §9.5): one Survival, Pack, Containers, FireSlots, Regrowth,
// Tapped and CraftQueue per session, re-loaded from every save. "In Survival" (SV) is `survival.inSurvival`; "Survival
// active" (S) is `survival.active` (in Survival and alive) and gates every survival step. Three more states: PACK (the
// Pack & Making screen), BOOK (the rustic Handbook, §14) — the world keeps running under both — and DEAD (the death
// screen; nothing steps). Death is deferred: damage only sets `pendingDeath`, and `die()` runs at the frame's checkpoints
// (after black holes, after campfires, after the survival step, after the runes). A mode switch is queued
// (`pendingModeSwitch`) and applied at the top of the next frame, never inside a command, a hook or a step.
//
// v0.10 circuits, powder kegs and black holes v2 (CONTRACTS §50–§58, docs/DESIGN-circuits.md §6.6): one Circuits per world
// on the session's CircuitStore; right-click operates controls (Shift places) through the ControlLatch; the R key runs
// the part's own action, then a rune, then the pocket key, then the keg explanation (rKeyStep); a keg burns in place and a
// left-click snuffs it; a Collapsar Charge is set off by a fuse, a torch, an igniter, a campfire or a blast, and its hole
// flashes, implodes and forms a vortex that eats blocks (infall.js draws them spiralling in). One more state, DEVICE (the
// device panel): Creative freezes the world under it, Survival keeps stepping.
import {
  CHUNK_SIZE, RENDER_DISTANCE, LOADING_BUDGET_MS, REACH, BREAK_REPEAT_S, PLACE_REPEAT_S, MAX_FRAME_DT, FOV,
  SPRINT_FOV, START_TIME, AUTOSAVE_INTERVAL_S, HOTBAR_SIZE, VERSION, GAME_SECONDS_PER_DAY, PLAYER_HEIGHT,
  CAMPFIRE_MODEL_RANGE, CAMPFIRE_MAX_MODELS, CAMPFIRE_CRACKLE_RANGE, CAMPFIRE_CRACKLES_PER_S,
  BLACK_HOLE_MAX_TRACKED, BLACK_HOLE_SWALLOW_LINE_S, BLACK_HOLE_SEED_MASS_T, PORTAL_DRAW_RANGE, PORTAL_LIVE_MAX, PORTAL_RADIUS, PORTAL_GUN_RANGE,
  PORTAL_GUN_COOLDOWN_S, PORTAL_GUN_NEAR,
  PHYSICS_SOUND_RANGE, BOOM_SOUND_RANGE, SPLASH_MIN_INTERVAL_S, HISS_MIN_INTERVAL_S, FIZZLE_MIN_INTERVAL_S,
  ZOMBIE_HEIGHT, GEN_LATEST, PIG_MAX, LAMP_LIGHT_MIN, LAMP_LIGHT_MAX, CAMPFIRE_FUEL_START_S, CAMPFIRE_FUEL_MAX_S, ATTACK_REPEAT_S, GULP_GAP_S,
  ZOMBIE_DAMAGE, FIRE_BURN_DAMAGE, DAY_LENGTH_SECONDS,
  FALL_SAFE_SPEED, INTRO_LINE_MS, PACK_MESSAGE_S,
  ZOMBIE_MAX, MAX_INFALL_MOBS, VORTEX_MODEL_RANGE, VORTEX_MAX_MODELS, VORTEX_MAX_CORES, VORTEX_PARTICLES_PER_S,
  VORTEX_PARTICLE_HOLES, CIRCUIT_DRAW_RANGE, CIRCUIT_OVERLAY_RANGE, BLACK_HOLE_SCREEN_FLASH_RANGE, BLACK_HOLE_SCREEN_FLASH_MAX,
  WORLD_HEIGHT, VIEW_BOOM_HIDE, TERRAFORM_MAX_RISE,
} from './config.js';
import { inHeightRange, yawToForward } from './coords.js';
import { faceNeighbor, hexDiscCount, hexLength, hexToWorld, worldToHex, FACE_TOP } from './hex.js';
import {
  BLOCK, BIOME, DEFAULT_HOTBAR, getBlockDef, isBreakable, isPlaceable, isReplaceable, isSolid, isTargetable,
  isWaterSource, isWater, isMeshed, isLiquid, flintAt, isBrickMaterial, isRawHex, isTerraform, isBrickShadow,
} from './blocks.js';
import { raycastBricks, cylinderIntersectsBrick, worldToBrick, BRICK_FACE_DIRS } from './bricks.js';
import { normalizeSeed } from './noise.js';
import { World } from './world.js';
import { raycastHex } from './raycast.js';
import {
  createPlayer, stepPlayer, getEyeHeight, playerIntersectsBlock, isFreeAt, findFreeY, supportingCells, isUnderSurface,
  bodyRadius, bodyHeight,
} from './physics.js';
import { advanceTime, computeSky, createSkyState, isDayTime, sunDirection } from './daynight.js';
import {
  SAVE_VERSION, listSlots, loadSlot, saveSlot, deleteSlot, renameSlot, duplicateSlot, migrateLegacySave, storageUsage,
  normalizeWorldName, defaultWorldName,
} from './storage.js';
import { createAtlasCanvas, createAtlasTexture, createPlantAtlasTexture, makeSunCanvas, makeMoonCanvas } from './atlas.js';
import { createRenderer, fogRangeForRenderDistance } from './renderer.js';
import { createControls } from './controls.js';
import { createTouchUI, detectTouchMode, touchWords, touchClusterRect, TOUCH_RENDER_DISTANCE } from './touchControls.js'; // touch (§95, §97)
import { createHUD, createFlashState, flashStep } from './hud.js';
import { createMenus } from './menus.js';
import { createAudio } from './audio.js';
import {
  MoveSounds, Ambience, ANIMAL_VOICES as ANIMAL_SOUNDS, ambientCall, sampleSurroundings, loadAmbiencePref, saveAmbiencePref,
  FIRE_RANGE,
} from './worldSounds.js';
import { createSoundTest } from './soundTest.js';
import { RuneStore, RuneRunner, runeKey, SOURCE } from './runes.js';
import { BlackHoles, columnHasEdits, PHASE, massText } from './blackholes.js';
import { whatOfBeing, beingOfWhat, massOfBlock, WHAT_ITEM, ITEM_MASS_T } from './holeMemory.js';
import { Infall } from './infall.js';
import { createVortexRenderer } from './vortexRenderer.js';
import { Portals, reflect, lookVector, lookAngles, shotHold, PORTAL_GUN_KEY } from './portals.js';
import { createPortalRenderer } from './portalRenderer.js';
import { createVehicleControl } from './vehicleControl.js'; // §111
import { VEHICLE_KEYS } from './vehicleData.js';
import { createVehicleRenderer } from './vehicleRenderer.js';
import { createVehicleHud } from './vehicleHud.js';
import { CircuitStore, parsePartKey } from './circuitStore.js';
import { Circuits } from './circuits.js';
import { isControl, isIgnitable, isPart, partOf, partTip, inputFaceFromYaw, wavelengthOf } from './circuitParts.js';
import { wireSegments } from './circuitGeometry.js';
import { createCircuitRenderer } from './circuitRenderer.js';
import { createDevicePanel } from './devicePanel.js';
import { Pigs, PLANT_LURE, PIG_TAME } from './pigs.js';
import { resolveBodies, detachBody } from './bodies.js';
import { Campfires, scorchPlayer, wouldDouseCampfire, RAIN_DOUSE_HINT, RAIN_DOUSE_LINE } from './campfires.js';
import { createCampfireRenderer } from './campfireRenderer.js';
import { createPigRenderer } from './pigRenderer.js';
import { Animals, SPECIES, SADDLE_Y, WOLF_BITE, TRAP_HOLD_S, ANIMAL_MAX, BEAR_DAMAGE, FISH_UNDER, scentOf } from './animals.js';
import { createAnimalRenderer } from './animalRenderer.js';
import { Fauna, animalName, youngDrops } from './populations.js';
import { Zombies, zombieVolume as zombieVolumeFor, loudestVolume, openSky, statsOf, strikeDamage, standLight, SOUND_ROAR } from './zombies.js';
import { Survival, deathTitle, BELONGINGS_KEPT, BELONGINGS_LOST, SICK_MESSAGE, BOIL_TIP } from './survival.js';
import { Pack, slotClick, returnCursor, isKept, KEEP_REFUSED } from './inventory.js';
import { Containers } from './containers.js';
import {
  breakSeconds, rollDrops, harvestHint, handGatherHint, canHarvest, pick, Tapped, Regrowth, rollMobDrops, ripeOf, isDeep,
  workTier, digWear, slowHint,
} from './harvest.js';
import {
  DigState, UseState, interactKind, chooseBelongingsCell, buildPackView, useActionOf, placeRefusal, strikeKind, handKeyOf,
  strikeReach, outOfReachHint, STRIKE_REACH_MAX, heldKeys, nearWorkplaceKeys, placedWorkplaceKeys,
  wearsFromDigging, wearsFromStriking, HINT, KNIFE_TIER, waterHint, WATER_POTS,
} from './survivalControl.js';
import { WaterCycle, waterAt, drawWater, applyWaterWrites, aquiferInfo, POT_GULPS, WATER_STEP_MAX_S, CYCLE_RANGE, AQUIFER_NEAR_MAX } from './waterBodies.js';
import {
  Growth, cropOfBlock, cropState, farmHint, plantAt, wrongGroundHint, failLine, handWater, FAIL_NOTICE_CELLS, RAIN_WATERS_S,
} from './farming.js';
import { Refill, homesteadAction, homesteadSecondOn, deepHint, EMPTY_POT, WATERING_POTS } from './homestead.js';
import { Spread } from './spread.js';
import { CraftQueue, findStations, listRecipes, STATION_IDS } from './crafting.js';
import { FireSlots, fireHint, isSkewerFood, isCentrePot } from './cooking.js';
import { heatSource, heatAt, groundChillOf, isSaltyBiome, bodyTarget, CHEST_HEIGHT, HEAT_SOURCES } from './climate.js';
import { softLandingFactor, knockDamage, crushDamage, fatigueStage, digFactorOf, strikeFactorOf } from './vitals.js';
import { getItem, itemName, itemForBlock, maxDurability } from './items.js';
import { isItemPick, normalizePick, pickItemKey, pickName } from './creativePicks.js';
import { createPackUI, demoPackView } from './packUI.js';
import { createItemIcons, iconBlockFor } from './itemIcons.js';
import { createLooseItemRenderer } from './looseItemRenderer.js';
import {
  LooseItems, throwOf, DROP_SPEED, SOUND_THROW, SOUND_PICKUP, SOUND_THUNK, LOOSE_BLOCK_SCALE,
  blinkHidden, drawOf, drawFraction, drawnThrow, DRAW_ZOOM, DRAW_FULL_S, bowShot, spreadDir, bowArrowFrom, bowHint,
  NO_ARROWS_HINT,
} from './looseItems.js';
import {
  Spyglass, carriesSpyglass, glassPlace, glassHint, serverZoomLine, SPYGLASS_KEY, ZOOM_KEY, SPYGLASS_NEEDED,
} from './spyglass.js'; // §103
import { createZombieRenderer } from './zombieRenderer.js';
import { Watcher, WATCHER_HEIGHT } from './watcher.js';
import { createWatcherRenderer } from './watcherRenderer.js';
import { BlockPhysics } from './blockphysics.js';
import { createFallingRenderer } from './fallingRenderer.js';
import { createParticles } from './particles.js';
import {
  createWeather, seasonOf, seasonNews, hudLine, weatherWord, worldSeconds, fallsAsSnow, rainExposure, rainReaching, rainedOnCell,
  rainSky, approach, weatherEnv, OVERCAST_TAU_S,
} from './weather.js';
import { windAt, WIND_CALM } from './wind.js';
import { createRainRenderer } from './rainRenderer.js';
import { vaneView, windAir } from './windDrawn.js'; // §101: the wind drawn
import { compassCarried, northView } from './compass.js'; // §102: the compass puts north on the vane
import { Pennants, PENNANT_MAX_MODELS, PENNANT_MODEL_RANGE, poleHeight } from './pennants.js';
import { createPennantRenderer } from './pennantRenderer.js';
import { createFishingRenderer } from './fishingRenderer.js';
import { FishingLine, ROD_KEY, castVelocity, spearReaches, lineCurve, lineSlack, QUIET_HINT_S } from './fishing.js';
// CONTRACTS §87: sleep
import {
  Sleep, SecureWatch, TiredFx, spotOf, sleepRefusal, secureAt, secureWords, rollNightAttack, placeNightAttack, stageNews, wakeLine,
  sleepingLine, sleepDark, blurPx, phantomStandAt, tirednessView, SLEEP_LINES, TIRED_BAR_MARKS, FIGURE_ALPHA,
} from './sleep.js';
import { createPhantomRenderer } from './phantomRenderer.js';
// CONTRACTS §91: avatars and the third-person view
import { loadAvatarPref, saveAvatarPref, avatarById } from './avatars.js';
import { AvatarMotion } from './avatarMotion.js';
import { createAvatarRenderer, renderAvatarPortraits } from './avatarRenderer.js';
import {
  NetClient, RemotePlayers, probeServer, serverWsUrl, playerToken, shouldRejoin, REJOIN_TRIES, REJOIN_GAP_S,
} from './net.js';
import {
  POSE_HZ, POSE_FLYING, POSE_SNEAKING, POSE_ON_GROUND, POSE_SWING, POSE_SWIMMING, POSE_DRAWING, unpackPose, unflatten4, cleanName,
  cleanChat,
} from './protocol.js';
import { createRemotePlayerRenderer } from './remotePlayerRenderer.js';
import { createServerPanel } from './serverPanel.js';
import { createAvatarMenu } from './avatarMenu.js';
import {
  VIEW_LABELS, nextViewMode, isThirdPerson, loadViewPref, saveViewPref, boomLength, easeBoom, cameraPose, normalizeViewMode,
} from './viewCamera.js';
import { createConsole } from './console.js';
import { createRuneEditor } from './runeEditor.js';
import { HANDBOOK_KEY, HANDBOOK_CHAT_LINE, buildChapters, ensureHandbook } from './handbook.js';
import { createHandbookUI } from './handbookUI.js';
import {
  parseParams, installErrorCapture, installDebugHandle, updateDebugHandle, buildDebugText, runSmokeTest, circuitSceneWrites,
  CIRCUIT_SCENE_ROWS, SCENE_ROW_GAP, WIND_SCENE, ZOMBIE_SCENE, crowdScene, WATCHER_SCENE, PHANTOM_SCENE, ANIMAL_SCENES,
  plantSceneCells, PLANT_SCENE_AHEAD, FISHING_SCENE,
} from './diagnostics.js';

/** @typedef {import('./types.js').PlayerState} PlayerState */
/** @typedef {import('./types.js').RaycastHit} RaycastHit */
/** @typedef {import('./types.js').SaveData} SaveData */
/** @typedef {import('./types.js').GameContext} GameContext */
/** @typedef {import('./types.js').ItemStack} ItemStack */

/** The Survival Handbook's item key (§14.4; handbook.js owns it, re-exported for the tests and drivers). */
export { HANDBOOK_KEY };

// ---------------------------------------------------------------------------------------------
// Constants (main-only tuning; everything shared lives in config.js)
// ---------------------------------------------------------------------------------------------

export const STATE = Object.freeze({
  TITLE: 'title',
  LOADING: 'loading',
  CLICK_TO_PLAY: 'clickToPlay',
  PLAYING: 'playing',
  PAUSED: 'paused',
  PICKER: 'picker',
  CONSOLE: 'console',
  EDITOR: 'editor',
  // v0.9 Survival (§49): the Pack & Making screen and the rustic Handbook keep the world running; the death screen does not.
  PACK: 'pack',
  BOOK: 'book',
  DEAD: 'dead',
  // v0.10 circuits (§57): the device panel. Creative freezes the world under it (as the rune editor does); Survival keeps
  // it running (as PACK does), so the panel is never a pause button.
  DEVICE: 'device',
});

/** Loading progress is reported over the hex disc of chunks within distance 2 of the spawn chunk (19 chunks). */
export const LOADING_RADIUS = 2;
export const LOADING_TOTAL = hexDiscCount(LOADING_RADIUS); // 19
/** KeyboardEvent.code of the hotbar keys, index = slot (precomputed: the loop runs every frame). */
const DIGIT_CODES = Object.freeze(Array.from({ length: HOTBAR_SIZE }, (_, i) => `Digit${i + 1}`));
/** Frames after which loading proceeds even if a chunk of the loading disc could not be meshed (never expected). */
const LOADING_MAX_FRAMES = 1800;
/** Sprint FOV eases 70 → 80 over this many seconds (SPEC-gameplay §4). */
export const FOV_EASE_S = 0.15;
/** Stats / debug handle refresh period. */
const STATS_INTERVAL_S = 0.25;
/** Player movement (blocks) that counts as "moved" for the autosave rule. */
const AUTOSAVE_MOVE_EPS = 1e-3;
const CANVAS_ID = 'game-canvas';
/** After closing a modal, pointer lock must be back within this long or the click-to-play overlay is shown. */
const RELOCK_CHECK_MS = 300;
/** Physics sound names (PhysicsHooks.sound) → Audio method. Missing methods are silently skipped. */
const PHYSICS_SOUND_METHODS = Object.freeze({
  thud: 'playThud', splash: 'playSplash', boom: 'playBoom', hiss: 'playHiss', creak: 'playCreak', fizzle: 'playFizzle',
  crackle: 'playCrackle',
});
/** Minimum seconds between two physics sounds of the same name. */
const PHYSICS_SOUND_GAP_S = Object.freeze({ splash: SPLASH_MIN_INTERVAL_S, hiss: HISS_MIN_INTERVAL_S, fizzle: FIZZLE_MIN_INTERVAL_S });
/** The one-time chat line for a world saved before block physics existed (collapse starts off for it). */
export const OLD_WORLD_PHYSICS_NOTE = 'New: block physics! Collapse is off for this older world — turn it on in Esc → Physics';
/** The red screen-edge flash after a zombie's strike fades out over this long (s, §39). */
const HURT_FLASH_S = 0.45;
/** The debug handle's farmStep runs at most this many one-second steps in a call: ten game days (§80). */
export const FARM_STEP_MAX_S = 14400;
/** A crop's target hint (watered, dry, needs open sky) is worked out again this often while it stays in the crosshair. */
const FARM_HINT_S = 0.5;
/** WATER selected: the crosshair also stops on water sources (left-click removes one). */
const hitTargetOrWaterSource = (id) => isTargetable(id) || isWaterSource(id);

// ---- Survival (v0.9, CONTRACTS §49) ----
/** The survival `waterHit` ray stops at any water cell (§4.2: R drinks or fills from it). */
const hitTargetOrWater = (id) => isTargetable(id) || isWater(id);
/** The climate and the nearby workplaces are sampled this often (s, §3.1, §7.1). */
export const CLIMATE_SAMPLE_S = 0.5;
/** Feet below this height: death by `void` (§2.4); the belongings are lost. */
export const VOID_Y = -32;
/** At most one fire scorch per this many seconds (§2.4). */
export const FIRE_SCORCH_GAP_S = 0.5;
/** At most one hurt sound per this many seconds (§2.4). */
export const HURT_SOUND_GAP_S = 0.3;
/** Holding R repeats a put, a feed or a gulp this often (§4.4). */
export const R_REPEAT_S = 0.25;
/** A burning campfire within this many cells of the feet doubles regeneration while standing still (§2.3). */
export const NEAR_FIRE_CELLS = 4;
/** Biomes where a new survival state also points the way to green land (§1.2). */
export const HARSH_BIOMES = Object.freeze([BIOME.DESERT, BIOME.SNOWY, BIOME.MOUNTAINS, BIOME.SNOWY_PEAKS]);
/** The §1.2 chat line for a new survival state, and the Handbook's addition (§14.2). */
export const SURVIVAL_INTRO = 'Survival: you carry nothing. Loose stones give rock and flint, fallen branches give sticks, '
  + 'tussock gives fibre. Drink fresh water with R.';
export const HANDBOOK_INTRO = HANDBOOK_CHAT_LINE;
export const UPGRADED_NOTE = 'Survival resources have come to this world.';
export const MODE_PARAM_IGNORED = '?mode=survival ignored: this older world needs the in-game upgrade (Esc → Mode)';
export const SURVIVAL_NEEDS_GEN2 = 'mode: survival needs generation 2; loaded in Creative';
/** The pause menu's upgrade question (§1.3). */
export const UPGRADE_CONFIRM = Object.freeze({
  title: 'Bring survival resources into this world?',
  detail: 'Copper, tin, clay, wild plants, ponds and new trees will appear wherever the land is untouched — near your builds too. '
    + 'This cannot be undone.',
  yes: 'Bring them',
  no: 'Cancel',
});
/** States in which the world steps (§9.5: PLAYING, and PACK / BOOK with the controls disabled). */
const SIMULATING_STATES = new Set([STATE.PLAYING, STATE.PACK, STATE.BOOK]);
/** States in which a queued mode switch is applied (§1.1: playing or paused; an open console or editor is closed first). */
const MODE_SWITCH_STATES = new Set([STATE.PLAYING, STATE.PAUSED, STATE.CONSOLE, STATE.EDITOR]);

/**
 * @param {string} state
 * @param {boolean} [inSurvival]  the device panel (STATE.DEVICE) runs the world only in Survival (CONTRACTS §57)
 * @returns {boolean} the world steps in this state (§9.5)
 */
export function stateSimulates(state, inSurvival = false) {
  if (state === STATE.DEVICE) return Boolean(inSurvival);
  return SIMULATING_STATES.has(state);
}

/**
 * The screen die() closes first (§2.5 step 1, CONTRACTS §57): every state but PLAYING in which Survival's world keeps
 * stepping is a screen open over a world that can kill the player — the pack screen, the field book and the device panel.
 * Leaving one open over the death screen strands it: after Wake up its close paths no longer apply, and the device panel's
 * key capture swallows every key.
 * @param {string} state
 * @returns {'pack'|'book'|'device'|null}
 */
export function screenClosedOnDeath(state) {
  if (state === STATE.PACK) return 'pack';
  if (state === STATE.BOOK) return 'book';
  if (state === STATE.DEVICE) return 'device';
  return null;
}

/**
 * The generator version a loading world gets (§1.3, §9.5): a save's `gen` (absent → 1); a new world GEN_LATEST unless the
 * New World form's "Survival resources" box was cleared.
 * @param {SaveData|null} restoring
 * @param {{ survivalResources?: boolean }} [opts]
 * @returns {number}
 */
export function loadingGen(restoring, opts) {
  if (restoring) return Number.isInteger(restoring.gen) && restoring.gen >= 1 ? restoring.gen : 1;
  return opts && opts.survivalResources === false ? 1 : GEN_LATEST;
}

/**
 * The mode a loading world starts in (§1.3): the save's `mode` (absent → Creative), but Creative with a warning when it says
 * Survival on a world below generation 2 (only possible by hand-editing; the pause menu then offers the upgrade).
 * @param {SaveData|null} restoring
 * @param {number} gen
 * @returns {{ mode: 'creative'|'survival', warning: string|null }}
 */
export function loadingMode(restoring, gen) {
  const mode = restoring && restoring.mode === 'survival' ? 'survival' : 'creative';
  if (mode === 'survival' && !(gen >= 2)) return { mode: 'creative', warning: SURVIVAL_NEEDS_GEN2 };
  return { mode, warning: null };
}

/**
 * What `?mode=` does to the first world the page loads (§1.1). Creative always applies. Survival applies to a new slot (it is
 * generated with GEN_LATEST), to any world under ?nosave (its generation may be raised: nothing is saved) and to a world
 * already at generation 2; an older saved world is loaded as it is, with the MODE_PARAM_IGNORED warning.
 * @param {'creative'|'survival'|null} mode
 * @param {{ save: SaveData|null, nosave: boolean }} ctx  `save`: the slot's save being restored (null: a new world)
 * @returns {{ apply: boolean, raiseGen: boolean, warning: string|null }}
 */
export function modeParamPlan(mode, ctx) {
  if (mode !== 'creative' && mode !== 'survival') return { apply: false, raiseGen: false, warning: null };
  if (mode === 'creative' || !ctx.save) return { apply: true, raiseGen: false, warning: null };
  const gen = loadingGen(ctx.save);
  if (gen >= 2) return { apply: true, raiseGen: false, warning: null };
  if (ctx.nosave) return { apply: true, raiseGen: true, warning: null };
  return { apply: false, raiseGen: false, warning: MODE_PARAM_IGNORED };
}

/**
 * Use up `?mode=` (§1.1: the first world only): its value, and `params.mode` is null from then on.
 * @param {{ mode?: 'creative'|'survival'|null }} params
 * @returns {'creative'|'survival'|null}
 */
export function consumeModeParam(params) {
  const mode = params.mode === 'creative' || params.mode === 'survival' ? params.mode : null;
  params.mode = null;
  return mode;
}

/**
 * Where a world goes once loaded (§2.5 step 6): a save left on the death screen goes back to it — never to click-to-play
 * (z 35, above the death screen) or straight to play; else playing with ?autoplay / ?smoke, otherwise click-to-play.
 * @param {{ dead: boolean, autoplay: boolean }} s
 * @returns {string} a STATE value
 */
export function stateAfterLoading(s) {
  if (s.dead) return STATE.DEAD;
  return s.autoplay ? STATE.PLAYING : STATE.CLICK_TO_PLAY;
}

/**
 * The pause menu's Physics row and Undo button (menus.PhysicsMenuState): in Survival Undo is disabled (§1.5).
 * @param {{ exportSwitches(): any, canUndo: boolean, lastEvent: {kind: string}|null }|null} blockPhysics
 * @param {boolean} inSurvival
 */
export function physicsMenuStateFor(blockPhysics, inSurvival) {
  if (!blockPhysics) return null;
  return {
    switches: blockPhysics.exportSwitches(),
    canUndo: blockPhysics.canUndo,
    undoKind: blockPhysics.lastEvent ? blockPhysics.lastEvent.kind : undefined,
    survival: Boolean(inSurvival),
  };
}

/**
 * The four survival save fields (§1.4, §9.5 buildSaveData). A world that never entered Survival writes none of them, so its
 * save stays version 2 and byte-identical to before.
 * @param {{ gen: number, survival: Survival, pack: Pack, fireSlots: FireSlots, containers: Containers, loose?: LooseItems }} s
 * @returns {{ gen?: number, mode?: 'creative'|'survival', survival?: object, containers?: object }}
 */
export function survivalSaveFields(s) {
  /** @type {*} */
  const out = {};
  if (s.gen >= 2) out.gen = s.gen;
  if (s.survival.hasState) {
    out.mode = s.survival.mode;
    out.survival = { ...s.survival.export(), ...s.pack.export(), fires: s.fireSlots.export() };
    // v0.10 (§60): the items lying loose in the world, only when there are any
    const loose = s.loose ? s.loose.serialize() : [];
    if (loose.length > 0) out.survival.loose = loose;
  }
  if (s.containers.size > 0) out.containers = s.containers.export();
  return out;
}

/**
 * The death screen's three lines (§2.5). `cell` is where the belongings were left (null: lost); `carried` is false when there
 * was nothing to leave.
 * @param {string} cause
 * @param {[number, number, number]|null} cell
 * @param {boolean} [carried=true]
 * @returns {{ title: string, detail: string, where: string }}
 */
export function deathScreenText(cause, cell, carried = true) {
  const title = deathTitle(cause);
  if (!carried) return { title, detail: 'You carried nothing.', where: '' };
  if (!cell) return { title, detail: BELONGINGS_LOST, where: '' };
  return { title, detail: BELONGINGS_KEPT, where: `Your belongings lie at q ${cell[0]}, r ${cell[2]}, height ${cell[1]}.` };
}

/** A knock on the player is a blast when an explosion went off during the physics step, else a toppled log (§2.4). */
export function knockCause(blastsBefore, blastsAfter) {
  return blastsAfter !== blastsBefore ? 'blast' : 'log';
}

/**
 * The cold fire pit's crosshair hint (§4.4, §9.5): `pit_take` offers what is on it; `pit_relight` and `pit_hint` carry their own
 * hint from `interactKind` (`HINT.pit`, or what the relight still lacks: `Cold Fire Pit · relight needs 1 more stick`).
 * @param {import('./survivalControl.js').InteractAction} act
 * @param {string} status what the pit holds (`fireHint`), '' when nothing
 */
export function pitHintText(act, status) {
  if (act.kind === 'pit_take') return `Cold Fire Pit${status ? ` · ${status}` : ''} · R: take`;
  return act.hint || HINT.pit;
}

/** Whole cells unstickPlayer lifted the player (crush damage, §2.4): at least 1 for any lift. */
export function cellsLifted(fromY, toY) {
  return Math.max(1, Math.ceil(toY - fromY - 1e-6));
}

/** "2 Rock and 1 Flint" for stacks. @param {ReadonlyArray<{k: string, n: number}>} stacks */
export function stacksText(stacks) {
  const parts = stacks.map((s) => `${s.n} ${itemName(s.k, s.n)}`);
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/** "Pack full: 2 Rock left behind" (§5.3). */
export function leftBehindText(stacks) {
  return `Pack full: ${stacksText(stacks)} left behind`;
}

/**
 * §80, the once-a-second farm work. Growth's events are written first: a sprout, a grown plant, or AIR for a seed that
 * did not take (told through `say` when the player's column (q, r) is within FAIL_NOTICE_CELLS of it). Then at most one
 * new wild plant comes up (Spread), only ever in a cell that is AIR. Every write is a lazy `world.setBlock`, like
 * regrowth's, and comes back through World.onBlockChange (which is how a sprout is tracked again and a grown bush,
 * being picked, reaches Regrowth). §84: `rained` (rain fell on the cell within RAIN_WATERS_S) makes a cell watered.
 * @param {number} dt seconds
 * @param {() => number} random
 * @param {{ world: { getBlock: (q: number, y: number, r: number) => number, setBlock: (q: number, y: number, r: number, id: number, lazy?: boolean) => boolean },
 *   growth: Growth, spread: Spread, isLoadedCell: (q: number, r: number) => boolean,
 *   waterQuality: ((q: number, y: number, r: number) => import('./survivalControl.js').WaterQuality)|null,
 *   q: number, r: number, say?: (text: string) => void, rained?: import('./farming.js').RainedFn|null }} f
 * @returns {{ sprouted: number, grown: number, failed: number, births: number }} what was written
 */
export function farmSecondOn(dt, random, f) {
  const { world } = f;
  const done = { sprouted: 0, grown: 0, failed: 0, births: 0 };
  for (const ev of f.growth.step(dt, random, f.isLoadedCell, world.getBlock, f.waterQuality, f.rained ?? null)) {
    if (world.getBlock(ev.q, ev.y, ev.r) !== ev.from || !world.setBlock(ev.q, ev.y, ev.r, ev.to, true)) continue;
    if (!ev.took) {
      done.failed++;
      if (f.say && hexLength(ev.q - f.q, ev.r - f.r) <= FAIL_NOTICE_CELLS) f.say(failLine(ev.crop));
    } else if (ev.to === ev.crop.sprout) done.sprouted++;
    else done.grown++;
  }
  const birth = f.spread.step(dt, random, { getBlock: world.getBlock, isLoadedCell: f.isLoadedCell, q: f.q, r: f.r });
  if (birth && world.getBlock(birth.q, birth.y, birth.r) === BLOCK.AIR && world.setBlock(birth.q, birth.y, birth.r, birth.id, true)) {
    done.births++;
  }
  return done;
}

/** §84: a fire the rain put out is told in the log within this many metres of the player. */
export const RAIN_DOUSE_NOTICE_M = 24;

/**
 * §84, the rain's once-a-second work on the fires: every tracked campfire the rain puts out (Campfires.rainStep, with the
 * rain reaching it: 0 in an unloaded chunk) becomes a cold FIRE_PIT — a plain write, as a fire that burnt out, so what
 * was on its skewers stays — with the hiss and the twelve puffs of steam of a fire that water reached, and
 * RAIN_DOUSE_LINE in the log when one of them was within RAIN_DOUSE_NOTICE_M of the player.
 * @param {number} dt seconds
 * @param {() => number} random
 * @param {{ world: { getBlock: (q: number, y: number, r: number) => number, setBlock: (q: number, y: number, r: number, id: number) => boolean },
 *   campfires: Campfires, isLoadedCell: (q: number, r: number) => boolean, rainOn: (q: number, y: number, r: number) => number,
 *   sound?: (name: string, x: number, y: number, z: number, volume: number) => void,
 *   particles?: (kind: string, x: number, y: number, z: number, count: number, opts?: object) => void,
 *   say?: (text: string) => void, x: number, y: number, z: number }} f  (x, y, z): the player
 * @returns {number} fires put out
 */
export function rainSecondOn(dt, random, f) {
  const { world } = f;
  let out = 0;
  let near = false;
  const doused = f.campfires.rainStep(dt, random, (fire) => (f.isLoadedCell(fire.q, fire.r) ? f.rainOn(fire.q, fire.y, fire.r) : 0));
  for (const fire of doused) {
    if (world.getBlock(fire.q, fire.y, fire.r) !== BLOCK.CAMPFIRE || !world.setBlock(fire.q, fire.y, fire.r, BLOCK.FIRE_PIT)) continue;
    out++;
    if (f.sound) f.sound('hiss', fire.x, fire.y + 0.5, fire.z, 1);
    if (f.particles) f.particles('steam', fire.x, fire.y + 0.6, fire.z, 12, { spread: 0.3, speed: 1.2 });
    if (Math.hypot(fire.x - f.x, fire.y - f.y, fire.z - f.z) <= RAIN_DOUSE_NOTICE_M) near = true;
  }
  if (near && f.say) f.say(RAIN_DOUSE_LINE);
  return out;
}

/**
 * "1 Raw Pork went bad.", "1 Honeyberry went bad." (§4.5; items.SINGULAR_NAMES). v0.14 (§76 water): an item that spoils INTO
 * another (`food.spoilsTo`: a Pot of Water left standing) says what it became — "1 Pot of Water stood too long: now Pot of
 * Tainted Water." — after the plain line when both happened in the same second.
 */
export function spoiledText(stacks) {
  const gone = stacks.filter((s) => !getItem(s.k)?.food?.spoilsTo);
  const lines = gone.length > 0 ? [`${stacksText(gone)} went bad.`] : [];
  for (const s of stacks) {
    const to = getItem(s.k)?.food?.spoilsTo;
    if (to) lines.push(`${stacksText([s])} stood too long: now ${itemName(to, s.n)}.`);
  }
  return lines.join(' ');
}

/** The `pack list` text (§9.7): one line per non-empty slot, "3: Flint Pick (51/90)", then the worn items. */
export function packListText(pack) {
  const lines = [];
  const line = (label, s) => {
    const max = maxDurability(s.k);
    const wear = max ? ` (${s.d ?? max}/${max})` : '';
    lines.push(`${label}: ${s.n > 1 ? `${s.n} ` : ''}${itemName(s.k)}${wear}`);
  };
  pack.slots.forEach((s, i) => { if (s) line(String(i + 1), s); });
  const wearNames = ['head', 'body', 'feet'];
  pack.wear.forEach((s, i) => { if (s) line(`worn on ${wearNames[i]}`, s); });
  return lines.join('\n');
}

/**
 * The console's `pack add <item> [count]` (§9.7): stacks in one piece, tools one at a time (they never stack), and the
 * Handbook (§14.2: a second copy cannot be made) only when the pack has none — through `ensureHandbook`, so it lands in the
 * last hotbar slot. Pure: used by main's CommandContext.survival and tested directly.
 * @param {Pack} pack
 * @param {string} key  an item key (resolved by commands.js)
 * @param {number} n    1..PACK_ADD_MAX
 * @returns {ItemStack[]|{ n: number, refused: string }|null} what did not fit (null when everything fit); `refused` when nothing
 *   was added on purpose
 */
export function consolePackAdd(pack, key, n) {
  let left = Math.floor(n);
  if (key === HANDBOOK_KEY) {
    if (left > 1) return { n: left, refused: 'one handbook is enough' };
    if (ensureHandbook(pack)) return null;
    const has = (/** @type {ItemStack|null} */ s) => !!s && s.k === HANDBOOK_KEY;
    return { n: left, refused: pack.slots.some(has) || pack.wear.some(has) ? 'the pack already has a handbook' : 'the pack is full' };
  }
  /** @type {ItemStack[]} */
  const over = [];
  while (left > 0) {
    const part = getItem(key)?.tool ? 1 : left;
    const o = pack.add({ k: key, n: part });
    left -= part;
    if (o) over.push(o);
  }
  return over.length ? over : null;
}

/** The console's `pack clear` (§9.7): everything out, then the Handbook back in its slot (§14.2). @param {Pack} pack */
export function consolePackClear(pack) {
  pack.clear();
  ensureHandbook(pack);
}

/**
 * The §1.2 chat lines for a survival state that has just begun: the intro (plus the Handbook's sentence when one was given)
 * and, in a harsh biome, where green land lies.
 * @param {number} biome  the feet column's biome
 * @param {[number, number]|null} green  the [q, r] of world.findSurvivalSpawn()
 * @param {boolean} handbookGiven
 * @returns {string[]}
 */
export function survivalIntroLines(biome, green, handbookGiven) {
  const lines = [handbookGiven ? `${SURVIVAL_INTRO} ${HANDBOOK_INTRO}` : SURVIVAL_INTRO];
  if (HARSH_BIOMES.includes(biome) && green) lines.push(`This land is harsh: green land lies near q ${green[0]}, r ${green[1]}.`);
  return lines;
}

/**
 * What the climate sees where the player stands (§3.1): the feet column's biome and climate noise, open sky over the eye
 * (zombies.openSky: leaves and glass count as cover), underground (no open sky and the column's surface ≥ 4 cells above the
 * eye cell) and the ground chill of the cell under the feet. Heat and nearFire are filled in by main.
 * @param {{ columnAt(q: number, r: number): {height: number, biome: number, temperature: number}, getBlock: Function }} world
 * @param {PlayerState} player
 * @param {(getBlock: Function, q: number, y: number, r: number) => boolean} [openSkyFn]
 * @returns {{ biome: number, climateT: number, openSky: boolean, underground: boolean, groundChill: number, heat: number,
 *   nearFire: boolean }}
 */
export function sampleClimate(world, player, openSkyFn = openSky) {
  const [q, r] = worldToHex(player.x, player.z);
  const col = world.columnAt(q, r);
  const eyeY = player.y + getEyeHeight(player);
  const sky = openSkyFn(world.getBlock, q, Math.ceil(eyeY), r);
  const underground = !sky && col.height >= Math.floor(eyeY) + 4;
  const ground = world.getBlock(q, Math.floor(player.y - 1e-3), r);
  return {
    biome: col.biome,
    climateT: col.temperature,
    openSky: sky,
    underground,
    groundChill: groundChillOf(ground),
    heat: 0,
    nearFire: false,
  };
}

/**
 * Project a world point to window pixels with a three.js camera's matrices (last render), for the pickup tokens (§9.8).
 * @returns {{x: number, y: number}|null} null behind the camera or without matrices
 */
export function projectToScreen(camera, x, y, z, width, height) {
  const vi = camera && camera.matrixWorldInverse ? camera.matrixWorldInverse.elements : null;
  const p = camera && camera.projectionMatrix ? camera.projectionMatrix.elements : null;
  if (!vi || !p || !Number.isFinite(x + y + z)) return null;
  const vx = vi[0] * x + vi[4] * y + vi[8] * z + vi[12];
  const vy = vi[1] * x + vi[5] * y + vi[9] * z + vi[13];
  const vz = vi[2] * x + vi[6] * y + vi[10] * z + vi[14];
  const cx = p[0] * vx + p[4] * vy + p[8] * vz + p[12];
  const cy = p[1] * vx + p[5] * vy + p[9] * vz + p[13];
  const cw = p[3] * vx + p[7] * vy + p[11] * vz + p[15];
  if (!(cw > 1e-6)) return null;
  return { x: ((cx / cw + 1) / 2) * width, y: ((1 - cy / cw) / 2) * height };
}

/**
 * §100: the wind's word joins a stalked animal's hint from this much scent (scentOf: −1..1). wind.WIND_CALM (§101): a
 * scent that strong needs a wind the HUD's vane shows with its arrow, never in a "Calm".
 */
export const STALK_WIND_WORD = WIND_CALM;
/** §100: an animal staring at the player within this many metres says so in the hint, wherever the crosshair is. */
export const WATCHED_HINT_RANGE = 30;
/** §100: how far off the player is taken to see a fish appear or go (m; a fish is a few pixels there, under water). */
export const VIEW_SEEN_DIST = 56;
/** §100: how far past the screen's edge (in clip space) a point still counts as seen (the view turns). */
export const VIEW_SEEN_MARGIN = 0.25;

/**
 * §100: could the player see world point (x, y, z) now — in front of the camera, within `maxDist` of it and on screen
 * (VIEW_SEEN_MARGIN beyond its edges counts)? Occlusion is not tested: a point behind a hill counts as seen.
 * @returns {boolean} false without matrices
 */
export function pointInView(camera, x, y, z, maxDist = VIEW_SEEN_DIST) {
  const vi = camera && camera.matrixWorldInverse ? camera.matrixWorldInverse.elements : null;
  const p = camera && camera.projectionMatrix ? camera.projectionMatrix.elements : null;
  if (!vi || !p || !Number.isFinite(x + y + z)) return false;
  const vx = vi[0] * x + vi[4] * y + vi[8] * z + vi[12];
  const vy = vi[1] * x + vi[5] * y + vi[9] * z + vi[13];
  const vz = vi[2] * x + vi[6] * y + vi[10] * z + vi[14];
  if (vx * vx + vy * vy + vz * vz > maxDist * maxDist) return false;
  const cx = p[0] * vx + p[4] * vy + p[8] * vz + p[12];
  const cy = p[1] * vx + p[5] * vy + p[9] * vz + p[13];
  const cw = p[3] * vx + p[7] * vy + p[11] * vz + p[15];
  if (!(cw > 1e-6)) return false;
  const lim = 1 + VIEW_SEEN_MARGIN;
  return Math.abs(cx / cw) <= lim && Math.abs(cy / cw) <= lim;
}

// ---------------------------------------------------------------------------------------------
// Small pure helpers (exported for tests / reuse)
// ---------------------------------------------------------------------------------------------

/**
 * Seed for a new world: empty → random 31-bit integer, otherwise normalizeSeed(trimmed text).
 * @param {string|null|undefined} text
 * @param {() => number} [random]  [0,1) source (Math.random by default; injectable for tests)
 * @returns {number} uint32
 */
export function seedFromInput(text, random = Math.random) {
  const trimmed = typeof text === 'string' ? text.trim() : '';
  if (trimmed === '') return Math.floor(random() * 2 ** 31);
  return normalizeSeed(trimmed);
}

/**
 * The red toast for a save that failed (§41): storage.saveSlot's `reason` → text. A full storage asks for a world to be
 * deleted (all six slots share the browser's ~5 MB); the slot's previous save is untouched either way.
 * @param {string|undefined} reason
 */
/**
 * The title screen's line after quitting a world whose save failed (§41): why, and whether an older save of it is
 * still there (`hasSave`: the slot held a save before this session's failure).
 * @param {string} name @param {string|undefined} reason  storage.saveSlot's reason @param {boolean} hasSave
 */
export function quitUnsavedMessage(name, reason, hasSave) {
  const kept = hasSave ? ' Its last save is kept.' : ' It had never been saved, so it is gone.';
  if (reason === 'quota') return `“${name}” was not saved: storage is full.${kept} Delete a world to make room.`;
  if (reason === 'unavailable') return `“${name}” was not saved: this browser is not letting the game store anything.${kept}`;
  return `“${name}” was not saved.${kept}`;
}

export function saveFailMessage(reason) {
  if (reason === 'quota') return 'Save failed: storage full — delete a world on the Worlds screen to make room';
  if (reason === 'unavailable') return 'Save failed: this browser is not letting the game store anything';
  return 'Save failed';
}

/**
 * The Worlds-screen status line after a failed Rename / Duplicate (storage.SlotResult `reason`).
 * @param {'rename'|'duplicate'} action @param {string|undefined} reason
 */
export function worldsFailMessage(action, reason) {
  if (reason === 'quota') {
    return action === 'duplicate'
      ? 'Not enough storage to copy this world — delete a world first'
      : 'Not enough storage to rename this world — delete a world first';
  }
  if (reason === 'full') return 'No empty slot to copy into — delete a world first';
  if (reason === 'damaged') return 'That world is damaged and cannot be changed';
  if (reason === 'empty') return 'That slot is empty now';
  return action === 'duplicate' ? 'Could not copy the world' : 'Could not rename the world';
}

/**
 * Hotbar slot after `notches` wheel steps (+1 = scrolled down = next slot), wrapping.
 * @param {number} selected @param {number} notches
 */
export function wheelSlot(selected, notches) {
  const n = HOTBAR_SIZE;
  return ((((selected + notches) % n) + n) % n);
}

/**
 * Chunks the loading screen waits for: the hex disc of radius LOADING_RADIUS around the spawn chunk, shrunk
 * to the render ring when ?rd= is smaller (chunks outside the render distance are never meshed, so they
 * could never count as done).
 * @param {number} renderDistance
 * @returns {{ radius: number, total: number }}
 */
export function loadingRing(renderDistance) {
  const radius = Math.max(0, Math.min(LOADING_RADIUS, Math.floor(renderDistance)));
  return { radius, total: hexDiscCount(radius) };
}

/**
 * Move `fov` toward `target` at the sprint easing rate.
 * @param {number} fov @param {number} target @param {number} dt
 */
export function easeFov(fov, target, dt) {
  const rate = Math.abs(SPRINT_FOV - FOV) / FOV_EASE_S;
  const maxStep = rate * Math.max(0, dt);
  const diff = target - fov;
  if (Math.abs(diff) <= maxStep) return target;
  return fov + Math.sign(diff) * maxStep;
}

/**
 * @returns {Array<number|string>} a valid 9-slot hotbar copy (falls back to DEFAULT_HOTBAR); a slot is a block id or (§98)
 * the key of an item that is not a block. v0.10 (DESIGN-circuits §2.10): a slot holding BLACK_HOLE (66, no longer
 * placeable) holds COLLAPSAR_CHARGE.
 */
export function hotbarFrom(list) {
  // §98: a slot is a block id or the key of an item that is not a block (an old key under its new name)
  const picks = Array.isArray(list) && list.length === HOTBAR_SIZE ? list.map(normalizePick) : null;
  if (picks && picks.every((v) => v !== null)) {
    return /** @type {Array<number|string>} */ (picks).map((v) => (v === BLOCK.BLACK_HOLE ? BLOCK.COLLAPSAR_CHARGE : v));
  }
  return DEFAULT_HOTBAR.slice();
}

/** @returns {number} a valid slot index (0..8) or 0 */
function slotFrom(v) {
  return Number.isInteger(v) && v >= 0 && v < HOTBAR_SIZE ? v : 0;
}

/** Wrap a day fraction into [0,1); non-finite → START_TIME. */
function wrapTime(t) {
  if (!Number.isFinite(t)) return START_TIME;
  return t - Math.floor(t);
}

// ---------------------------------------------------------------------------------------------
// Circuits, powder kegs and black holes v2 (v0.10, CONTRACTS §55, §58, docs/DESIGN-circuits.md §4.9, §6.6): the pure parts of
// main's wiring, exported so the harness and tests/integration/circuits.test.js run main's own rules and hooks.
// ---------------------------------------------------------------------------------------------

/** The R key on a keg with no Spark Transmitter selected (§3.3): said at most once per KEG_EXPLAIN_GAP_S. */
export const KEG_EXPLAIN = 'Powder kegs need a flame: lay a Powder Fuse to it and light that with the R key, or wire an Igniter. '
  + 'Shift+R key on a part tells you more.';
/** The same for a Collapsar Charge (the design gives the keg's line for both; a charge also answers to the radio). */
export const CHARGE_EXPLAIN = 'A Collapsar Charge is set off from afar: lay a Powder Fuse to it and light that with the R key, '
  + 'wire an Igniter, or send a wave to a Coherer Receiver. Shift+R key on a part tells you more.';
export const KEG_EXPLAIN_GAP_S = 4;
/** The Creative swallow's chat line (§2.7), throttled by BLACK_HOLE_SWALLOW_LINE_S. */
export const SWALLOWED_LINE = 'You were swallowed by a black hole!';
/** §109: a merger throws out one Hawking Seed this fast (m/s, outward and up), from this far outside the new horizon. */
export const SEED_EJECT_SPEED = 13;
/** §109: what an evaporating hole gives back flies out this fast. */
export const RADIATE_SPEED = 7;
/** §109.3: a loose item takes up the flow it lies in at this rate (1/s), where the flow is at least LOOSE_FLOW_MIN (m/s). */
export const LOOSE_FLOW_RATE = 4;
export const LOOSE_FLOW_MIN = 0.5;
/** Seconds between two device-panel refreshes while the world runs under it (Survival, §4.10). */
export const DEVICE_REFRESH_S = 0.25;
/** The wiring is rebuilt when the circuits' geometryVersion changes or the eye moved this far since the last build (§6.6). */
export const CIRCUIT_REBUILD_MOVE = 16;
/** Burnt-out fuse cells alone (circuits.burnVersion) rebuild the wiring at most this often (s); their chars cover the cords. */
export const FUSE_REBUILD_S = 1;

/**
 * Is a wiring rebuild due this frame (§6.6)? A part added or removed (circuits.geometryVersion) or the eye moving
 * CIRCUIT_REBUILD_MOVE rebuilds at once; fuse cells that burnt out (circuits.burnVersion) at most every FUSE_REBUILD_S —
 * a rebuild near a big wired area costs 10–20 ms, and a fuse burns out a cell every 0.4 s (a fuse fill dozens a tick).
 * @param {{ geometry: number, burn: number, at: number }} built  the versions and the time of the last build
 * @param {number} geometryVersion @param {number} burnVersion @param {boolean} moved @param {number} t  seconds
 * @returns {boolean}
 */
export function wiringRebuildDue(built, geometryVersion, burnVersion, moved, t) {
  if (moved || geometryVersion !== built.geometry) return true;
  return burnVersion !== built.burn && !(t - built.at < FUSE_REBUILD_S);
}
/** Black-hole events of one type that get sound, flash and particles in one frame, nearest first (§6.6 step 7). */
export const BH_EVENTS_PER_TYPE = 4;
/** The drone plays for the nearest vortex within this many units (§2.11). */
export const DRONE_RANGE = 24;
/** Vortices within this many units of the eye stream particles (§2.4.5). */
export const VORTEX_PARTICLE_RANGE = 48;
/** The void flash of a Creative swallow (§2.7). */
export const VOID_FLASH_LEVEL = 0.75;

/**
 * The R key acts on this part by itself (§4.9 step 1): the controls, the Relay's armature, the Coherer's tapper and the
 * Powder Fuse. Kegs and charges have no R action (the R key explains them, or sends the pocket key).
 * @param {number} id
 */
export function hasRAction(id) {
  return isControl(id) || id === BLOCK.RELAY || id === BLOCK.COHERER_RECEIVER || id === BLOCK.POWDER_FUSE;
}

/**
 * The Powder Keg's crosshair hint (§3.3).
 * @param {boolean} explosionsOn  block physics exists and its explosions switch is on
 * @param {boolean} burning        it burns in place (explosions.isBurning)
 */
export function kegHintText(explosionsOn, burning) {
  if (!explosionsOn) return 'Powder Keg (explosions are off)';
  return burning ? 'Powder Keg · burning! left-click: pinch out the fuse' : 'Powder Keg · light it with a fuse, a torch or an igniter';
}

/**
 * The R key in Creative (§4.9), in order: (1) the targeted part's own R action (circuits.interact 'r' — it ACTS when it
 * returns a result); (2) a Rune Block; (3) the pocket key when the selected slot holds a Spark Transmitter, whatever else is
 * targeted (a keg or a charge included: sending at the keg you want to set off is the point of a remote); (4) a keg or a
 * charge: the explanation. Survival runs the same steps through survivalControl.interactKind's `circuit` and `pocket` kinds.
 * @param {RaycastHit|null} h
 * @param {{ circuits: { interact(q: number, y: number, r: number, via: 'r'|'use'): *}|null, pocketSelected: boolean }} env
 * @returns {{ kind: 'part', res: { ok: boolean, message?: string, channel?: number } }|{ kind: 'rune'|'pocket'|'explain' }|null}
 */
export function rKeyStep(h, env) {
  if (h && env.circuits) {
    const res = env.circuits.interact(h.q, h.y, h.r, 'r');
    if (res) return { kind: 'part', res };
  }
  if (h && h.blockId === BLOCK.RUNE_BLOCK) return { kind: 'rune' };
  if (env.pocketSelected) return { kind: 'pocket' };
  if (h && (h.blockId === BLOCK.POWDER_KEG || h.blockId === BLOCK.COLLAPSAR_CHARGE)) return { kind: 'explain' };
  return null;
}

/**
 * The R key's explanation on a keg or a charge (§3.3): its line, or null while the last one (at `lastAt`) is younger than
 * KEG_EXPLAIN_GAP_S. Times in seconds.
 * @param {number} id  BLOCK.POWDER_KEG or BLOCK.COLLAPSAR_CHARGE
 */
export function explainLine(id, lastAt, now) {
  if (now - lastAt < KEG_EXPLAIN_GAP_S) return null;
  return id === BLOCK.COLLAPSAR_CHARGE ? CHARGE_EXPLAIN : KEG_EXPLAIN;
}

/**
 * A left-click (or a Survival left press) on this hit pinches a keg's fuse out instead of breaking it (§3.2): a Powder Keg
 * burning in place.
 * @param {RaycastHit|null} h
 * @param {{ isBurning(q: number, y: number, r: number): boolean }|null|undefined} explosions
 */
export function snuffsKeg(h, explosions) {
  return !!h && h.blockId === BLOCK.POWDER_KEG && !!explosions && explosions.isBurning(h.q, h.y, h.r);
}

/**
 * The hint for a Powder Keg burning in place under the crosshair, or null. Survival shows it BEFORE any tool requirement:
 * a keg lit by a campfire or `ignite` must say how to put it out, not which axe would break it (the snuff needs no tool).
 * @param {RaycastHit|null} h
 * @param {{ isBurning(q: number, y: number, r: number): boolean }|null|undefined} explosions
 * @returns {string|null}
 */
export function burningKegHint(h, explosions) {
  return snuffsKeg(h, explosions) ? kegHintText(true, true) : null;
}

/**
 * §99.4: the slow-work hint (`harvest.slowHint`: `Oak Log · slow with a stone axe`) for `target` while `dig` is held on that
 * very cell, else null. Idle, the crosshair resting on the ground says nothing, so walking and looking about never nag and
 * a weapon's draw hint (§100) is not hidden by the ground under it.
 * @param {DigState} dig  main's dig (its cell, block id and `active`)
 * @param {{ q: number|string, y: number, r: number, blockId: number }|null} target  the hit, or a brick's dig target (§93)
 * @param {import('./types.js').ToolDef|null} tool  the selected tool, null for the hand
 * @returns {string|null}
 */
export function digSlowHint(dig, target, tool) {
  if (!dig.active || !target || dig.q !== target.q || dig.y !== target.y || dig.r !== target.r || dig.id !== target.blockId) return null;
  return slowHint(target.blockId, tool);
}

/**
 * §100.2 / §99.4: Survival's hint says how the thing in hand is thrown BEFORE the hand's words for the block under the
 * crosshair (the tool gate `harvestHint`, the bare-hand `handGatherHint`, the wrong-ground seed hint and digSlowHint): a
 * spear, a dart or a bow is no block's own tool, so the gate (`Stone · needs a stone pick or better`, every log) or the
 * bare-hand words would hide the throw on nearly all the ground in reach. A dig under way brings the block's words back.
 * @param {DigState} dig  main's dig
 * @param {string|null} heldKey  what is in hand (heldItemKey)
 * @returns {boolean}
 */
export function throwHintFirst(dig, heldKey) {
  return !dig.active && drawOf(heldKey) !== null;
}

/**
 * The device panel's part changed under it (a blast, a vortex, a setblock): main closes the panel (§4.10).
 * @param {string|null} deviceKey  the panel's "q,y,r"
 */
export function panelCellChanged(deviceKey, q, y, r, prev, next) {
  if (deviceKey === null || prev === next) return false;
  const c = parsePartKey(deviceKey);
  return !!c && c[0] === q && c[1] === y && c[2] === r;
}

/**
 * The control latch (§4.9): a right-click PRESS on a control (no Shift) operates it and latches; while the button stays
 * down the hold-repeat does nothing (no place, no second toggle, no survival use) except keep a Push Button pressed while
 * the crosshair stays on the cell it pressed. *Without it, holding right-click on a switch for PLACE_REPEAT_S would toggle it
 * and then start placing blocks on it: the user's complaint again.*
 */
export class ControlLatch {
  constructor() {
    /** right-click went down on a control and has not come up yet */
    this.on = false;
    this.q = 0;
    this.y = 0;
    this.r = 0;
    /** seconds toward the next hold-repeat place (Creative) */
    this.repeat = 0;
  }

  /** Forget the latch (the button came up, a modal opened, a new world). */
  release() {
    this.on = false;
    this.repeat = 0;
  }

  /**
   * The press: a control under the crosshair (no Shift) is operated and latched.
   * @param {RaycastHit|null} hit @param {boolean} shift
   * @param {{ isControl(id: number): boolean, operate(h: RaycastHit): void }} env
   * @returns {boolean} it was a control: nothing is placed or used
   */
  press(hit, shift, env) {
    if (!hit || shift || !env.isControl(hit.blockId)) return false;
    env.operate(hit);
    this.on = true;
    this.q = hit.q;
    this.y = hit.y;
    this.r = hit.r;
    return true;
  }

  /**
   * The button is still down after the press frame: while latched, keep the pressed cell held (circuits.hold) as long as
   * the crosshair stays on it.
   * @param {RaycastHit|null} hit
   * @param {{ hold(h: RaycastHit): void }} env
   * @returns {boolean} latched (the caller neither places nor uses)
   */
  holding(hit, env) {
    if (!this.on) return false;
    if (hit && hit.q === this.q && hit.y === this.y && hit.r === this.r) env.hold(hit);
    return true;
  }
}

/**
 * What one frame of the draw is told (§100; main's drawStep fills one and reuses it): `key` what is in hand; `draws` it is
 * a spear or a bow and the player is alive; `playing` no screen is up over the world (the pack, the field book and
 * Survival's device panel keep the world running under them, so the frame still comes); on a press, `control` the
 * crosshair is on a circuit control and Shift is up, `noArrows` it is a bow with no arrow of any age in the pack
 * (Survival); `latched` the control latch holds a control that Place pressed (§4.9); `fullS` the seconds to a full draw
 * of what is in hand (looseItems.drawOf: DRAW_FULL_S for a spear, the bow's own `drawS`).
 * @typedef {{ key: string|null, draws: boolean, playing: boolean, control: boolean, noArrows: boolean, latched: boolean,
 *   fullS?: number }} DrawEnv
 */

/**
 * §100 the draw (PURE): Place held with a spear or a bow counts up `held` by the frames' dt; let go, it is released (main
 * throws or shoots at drawFraction(held, fullS), kept in `f`; `fullS` is the full draw the press was told: a Recurve
 * Bow's 1.2 s). A press on a control without Shift is the control's, and so is the hold that follows while the latch
 * holds it (a Push Button stays pressed). The draw is let go WITHOUT a throw when the hand changes, or when a screen
 * comes up over the running world (the release the cleared mouse would make there is no throw); main also cancels it
 * whenever play leaves STATE.PLAYING (setState: a menu that freezes the world, a lost pointer lock) and with the rest of
 * the Survival input (resetSurvivalInput). There is no clock, so a slow frame never swallows a throw.
 */
export class DrawHold {
  constructor() {
    /** what is drawn, or null: no draw under way */
    this.key = /** @type {string|null} */ (null);
    /** seconds held */
    this.held = 0;
    /** the draw of the last release, 0..1 */
    this.f = 0;
    /** the seconds to the full draw of what is drawn (DrawEnv.fullS at the press) */
    this.fullS = DRAW_FULL_S;
  }

  /** A draw is under way. */
  get on() {
    return this.key !== null;
  }

  /** How far the draw under way is drawn, 0..1 against its own full draw (0: none). */
  get share() {
    return this.on ? drawFraction(this.held, this.fullS) : 0;
  }

  /** Let the draw go without a throw. */
  cancel() {
    this.key = null;
    this.held = 0;
  }

  /**
   * One frame of Place.
   * @param {{ rightPressed: boolean, right: boolean }} mouse
   * @param {number} dt
   * @param {DrawEnv} env
   * @returns {'start'|'hold'|'release'|'cancel'|'noArrows'|'idle'|null} what it did; null: Place is not the draw's this
   *   frame (nothing in hand draws, a press on a control, or the latch holds one), so the caller goes on
   */
  step(mouse, dt, env) {
    if (!env.draws || !env.key) {
      this.cancel();
      return null;
    }
    if (!env.playing) {
      this.cancel();
      return 'cancel';
    }
    if (mouse.rightPressed) {
      this.cancel();
      if (env.control) return null;
      if (env.noArrows) return 'noArrows';
      this.key = env.key;
      this.held = 0;
      this.fullS = env.fullS ?? DRAW_FULL_S; // drawFraction falls back to DRAW_FULL_S for a bad one
      return 'start';
    }
    if (!this.on) return env.latched ? null : 'idle';
    if (this.key !== env.key) {
      this.cancel(); // the hand changed: the draw is let go
      return 'cancel';
    }
    if (mouse.right) {
      this.held += dt;
      return 'hold';
    }
    this.f = drawFraction(this.held, this.fullS);
    this.cancel();
    return 'release';
  }
}

/** The hold-repeat never places against a control without Shift (§4.9). */
export function repeatBlocked(hit, shift, isControlFn) {
  return !!hit && !shift && isControlFn(hit.blockId);
}

/**
 * One frame of the right mouse button in Creative (§6.6 step 4): press → operate a control or place; held → the latch, or
 * the place repeat every PLACE_REPEAT_S (never against a control without Shift); up → release.
 * @param {ControlLatch} latch
 * @param {{ rightPressed: boolean, right: boolean }} mouse
 * @param {RaycastHit|null} hit
 * @param {boolean} shift
 * @param {number} dt
 * @param {{ isControl(id: number): boolean, operate(h: RaycastHit): void, hold(h: RaycastHit): void, place(): * }} env
 * @returns {'operate'|'place'|'hold'|null} what this frame did
 */
export function rightMouseStep(latch, mouse, hit, shift, dt, env) {
  if (mouse.rightPressed) {
    latch.repeat = 0;
    if (latch.press(hit, shift, env)) return 'operate';
    env.place();
    return 'place';
  }
  if (mouse.right) {
    if (latch.holding(hit, env)) return 'hold';
    if (repeatBlocked(hit, shift, env.isControl)) return null;
    latch.repeat += dt;
    if (latch.repeat < PLACE_REPEAT_S) return null;
    latch.repeat -= PLACE_REPEAT_S;
    env.place();
    return 'place';
  }
  latch.release();
  return null;
}

/**
 * One frame of the left mouse button in Creative (§23, DESIGN-circuits §3.2): a press breaks the target — or pinches out a
 * keg burning in place — and holding repeats the break every BREAK_REPEAT_S. A snuff holds the repeat off until the button
 * is released: otherwise the hold would break the keg it had just saved, 0.25 s later.
 * @param {{ held: number, snuffed: boolean }} st  main's, kept between frames
 * @param {{ leftPressed: boolean, left: boolean }} mouse
 * @param {number} dt
 * @param {{ snuffs(): boolean, act(): void }} env  snuffs: the target is a keg burning in place; act: main's breakTargeted
 * @returns {'snuff'|'break'|null} what this frame did
 */
export function leftMouseStep(st, mouse, dt, env) {
  if (mouse.leftPressed) {
    st.held = 0;
    st.snuffed = env.snuffs();
    env.act();
    return st.snuffed ? 'snuff' : 'break';
  }
  if (!mouse.left) {
    st.held = 0;
    st.snuffed = false;
    return null;
  }
  if (st.snuffed) return null;
  st.held += dt;
  if (st.held < BREAK_REPEAT_S) return null;
  st.held -= BREAK_REPEAT_S;
  st.snuffed = env.snuffs();
  env.act();
  return st.snuffed ? 'snuff' : 'break';
}

/**
 * The white screen flash of a charge going off (§2.4.6): min(MAX, 0.75·(1 − d/48)·facing·cover), facing = 0.35 + 0.65·max(0,
 * dot(view, toHole)), cover 0.35 when the line of sight is blocked. 0 beyond BLACK_HOLE_SCREEN_FLASH_RANGE.
 * @param {number} d          eye → centre distance
 * @param {number} facingDot  dot(view direction, unit eye → centre)
 * @param {boolean} covered   a block hides the centre from the eye
 */
export function screenFlashLevel(d, facingDot, covered) {
  if (!(d < BLACK_HOLE_SCREEN_FLASH_RANGE)) return 0;
  const facing = 0.35 + 0.65 * Math.max(0, Number.isFinite(facingDot) ? facingDot : 0);
  const level = 0.75 * (1 - Math.max(0, d) / BLACK_HOLE_SCREEN_FLASH_RANGE) * facing * (covered ? 0.35 : 1);
  return Math.min(BLACK_HOLE_SCREEN_FLASH_MAX, Math.max(0, level));
}

/** Selenium daylight 0..1 at a time of day (§6.6): the sun's height over 0.5, clamped. */
export function daylightAt(time, tmp = [0, 0, 0]) {
  return Math.max(0, Math.min(1, sunDirection(time, tmp)[1] / 0.5));
}

/**
 * The world view black holes act on (§6.6): eats are lazy writes; `place` writes a charge's BLACK_HOLE (lazy or not, as
 * blackholes.js asks).
 * @param {() => World} w  the live world
 */
export function makeBlackHoleWorld(w) {
  return {
    getBlock: (q, y, r) => w().getBlock(q, y, r),
    setBlock: (q, y, r, id) => w().setBlock(q, y, r, id, true),
    place: (q, y, r, id, lazy) => w().setBlock(q, y, r, id, lazy),
    isLoaded: (q, r) => w().hasChunkAtCell(q, r),
    surfaceHeight: (q, r) => w().getSurfaceHeight(q, r),
    hasEdits: (q, r) => columnHasEdits(w().edits, q, r),
  };
}

/**
 * main's CircuitHooks (§6.6; CONTRACT-ISSUE in circuits.js: igniteKeg forwards the fuse, so `ignite` keeps its 3 s keg, and
 * chargeArming drives the `collapsing!` hint).
 * @param {{ world: () => World, physics: () => (BlockPhysics|null), blackHoles: BlackHoles, blackHoleWorld: *,
 *   daylight: () => number, now: () => number, sound?: Function, particles?: Function, say?: Function }} env
 * @returns {import('./circuits.js').CircuitHooks}
 */
export function makeCircuitHooks(env) {
  const w = env.world;
  const noPhysics = { ok: false, message: 'block physics is not available' };
  return {
    peek: (q, y, r) => w().peekBlock(q, y, r),
    setBlock: (q, y, r, id) => w().setBlock(q, y, r, id, true),
    isLoaded: (q, r) => w().hasChunkAtCell(q, r),
    isEdit: (q, y, r) => w().hasEdit(q, y, r),
    now: env.now,
    igniteKeg: (q, y, r, fuse) => {
      const p = env.physics();
      return p ? p.explosions.igniteInPlace(q, y, r, fuse) : noPhysics;
    },
    activateCharge: (q, y, r) => env.blackHoles.activate(q, y, r, env.blackHoleWorld),
    kegBurning: (q, y, r) => {
      const p = env.physics();
      return !!p && p.explosions.isBurning(q, y, r);
    },
    chargeArming: (q, y, r) => env.blackHoles.isArming(q, y, r),
    daylight: env.daylight,
    sound: (name, x, y, z, v) => {
      if (env.sound) env.sound(name, x, y, z, v);
    },
    particles: (kind, x, y, z, n, o) => {
      if (env.particles) env.particles(kind, x, y, z, n, o);
    },
    say: (text) => {
      if (env.say) env.say(text);
    },
  };
}

/**
 * The PhysicsHooks of DESIGN-circuits §3.6 (undo never relights a restored scene) and of CONTRACTS §55 (undo gives a blasted
 * part back with its settings).
 * @param {() => (Circuits|null)} getCircuits
 */
export function physicsCircuitHooks(getCircuits) {
  return {
    isIgnitable: (id) => isIgnitable(id),
    ignitesAt: (q, y, r) => {
      const c = getCircuits();
      return !!c && c.wouldIgnite(q, y, r);
    },
    // Undo gives a blasted circuit part back with its settings (an NC relay stays NC, a timer keeps its delay and face).
    partState: (q, y, r) => {
      const c = getCircuits();
      return c ? c.partSnapshot(q, y, r) : null;
    },
    restorePart: (q, y, r, state) => {
      const c = getCircuits();
      if (c) c.restorePart(q, y, r, state);
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Game
// ---------------------------------------------------------------------------------------------

/**
 * Create and start the game inside `win` / `doc`. Returns a handle with the GameContext and a `dispose()`.
 * Everything that can fail before the first frame (no WebGL, missing DOM ids) is reported to the error
 * banner and re-thrown so the failure is visible in the console too.
 * @param {Window} win
 * @param {Document} doc
 */
export function boot(win, doc) {
  const params = parseParams(win.location ? win.location.search : '');
  const autoplay = params.autoplay || params.smoke;
  // touch (multiplayer §5, CONTRACTS §95): a touch-first device (or ?touch=1) plays by touch and starts with a shorter view.
  const touchOn = detectTouchMode(win);
  if (touchOn && params.rd == null) params.rd = TOUCH_RENDER_DISTANCE;

  // Errors are captured before anything else exists; the reporter falls back to the raw banner element
  // until the HUD has been created.
  /** @type {ReturnType<typeof createHUD>|null} */
  let hud = null;
  const rawBanner = doc.getElementById('error-banner');
  const reportError = (info) => {
    const message = info && typeof info === 'object' ? String(info.message) : String(info);
    if (hud) {
      hud.showError(message);
    } else if (rawBanner) {
      const line = doc.createElement('div');
      line.textContent = message;
      rawBanner.appendChild(line);
      rawBanner.classList.remove('hidden');
    }
  };
  const uninstallErrors = installErrorCapture(win, reportError);

  const canvas = /** @type {HTMLCanvasElement|null} */ (doc.getElementById(CANVAS_ID));
  if (!canvas) {
    reportError({ message: `Caelancraft: #${CANVAS_ID} not found` });
    throw new Error(`#${CANVAS_ID} not found`);
  }

  // ---- subsystems -----------------------------------------------------------------------------------
  let atlasCanvas;
  let atlasTexture;
  let renderer;
  /** @type {import('./fallingRenderer.js').FallingRenderer} */
  let fallingRenderer;
  /** @type {import('./looseItemRenderer.js').LooseItemRenderer} */
  let looseRenderer;
  /** @type {import('./particles.js').Particles} */
  let particles;
  /** @type {import('./rainRenderer.js').RainRenderer} the rain and the snow (CONTRACTS §84) */
  let rainRenderer;
  /** @type {import('./pennantRenderer.js').PennantRenderer} §101: the pennants' poles and flags */
  let pennantRenderer;
  /** @type {import('./fishingRenderer.js').FishingRenderer|null} §106: the line and the float */
  let fishingRenderer = null;
  /** @type {import('./pigRenderer.js').PigRenderer} */
  let pigRenderer;
  /** @type {import('./animalRenderer.js').AnimalRenderer} */
  let animalRenderer;
  /** @type {import('./zombieRenderer.js').ZombieRenderer} */
  let zombieRenderer;
  /** @type {import('./watcherRenderer.js').WatcherRenderer} */
  let watcherRenderer;
  /** @type {ReturnType<typeof createPhantomRenderer>} §87: the figure at the edge of sight (drawing only) */
  let phantomRenderer;
  /** @type {import('./avatarRenderer.js').AvatarRenderer} §91: the player's avatar (third person) and arm (first person) */
  let avatarRenderer;
  /** @type {ReturnType<typeof createRemotePlayerRenderer>} DESIGN-multiplayer: the other players on a server */
  let remoteRenderer;
  /** @type {import('./campfireRenderer.js').CampfireRenderer} */
  let campfireRenderer;
  /** @type {ReturnType<typeof createVortexRenderer>} the black holes' vortices (§2.4) */
  let vortexRenderer;
  /** @type {import('./portalRenderer.js').PortalRenderer} §110: the wormholes' mouths */
  let portalRenderer;
  /** @type {ReturnType<typeof createVehicleRenderer>} §111 */
  let vehicleRenderer;
  /** @type {ReturnType<typeof createVehicleHud>} */
  let vehicleHud;
  /** @type {import('./circuitRenderer.js').CircuitRenderer} the wiring and the circuit overlays (§4.11) */
  let circuitRenderer;
  /** @type {ReturnType<typeof createDevicePanel>} the device panel (§4.10) */
  let devicePanel;
  /** @type {import('./audio.js').LoopHandle} the black hole drone (one voice, §2.11) */
  let droneLoop;
  let controls;
  let menus;
  let audio;
  /** @type {ReturnType<typeof createConsole>} */
  let consoleUI;
  /** @type {ReturnType<typeof createRuneEditor>} */
  let runeEditor;
  /** @type {import('./packUI.js').PackUI} */
  let packUI;
  /** @type {import('./handbookUI.js').HandbookUI} the Handbook readers (§14.4: the Guide and the field book) */
  let handbookUI;
  try {
    atlasCanvas = createAtlasCanvas();
    atlasTexture = createAtlasTexture(atlasCanvas);
    renderer = createRenderer(canvas, atlasTexture, {
      sunCanvas: makeSunCanvas(),
      moonCanvas: makeMoonCanvas(),
      renderDistance: params.rd ?? RENDER_DISTANCE,
      plantAtlasTexture: createPlantAtlasTexture(), // §105: the plants' pictures, beside the block atlas
      shadows: params.shadows ?? !touchOn, // §108.1: cast shadows; off in touch mode (tablets) unless ?shadows=on
    });
    // Room for the swallowed mobs' ghosts on top of the live ones (DESIGN-circuits §2.7): a ghost is never dropped.
    pigRenderer = createPigRenderer(renderer.three.scene, PIG_MAX + MAX_INFALL_MOBS);
    animalRenderer = createAnimalRenderer(renderer.three.scene, ANIMAL_MAX + MAX_INFALL_MOBS); // room for the swallowed ones' ghosts
    zombieRenderer = createZombieRenderer(renderer.three.scene, atlasTexture, ZOMBIE_MAX + MAX_INFALL_MOBS);
    watcherRenderer = createWatcherRenderer(renderer.three.scene, atlasTexture);
    campfireRenderer = createCampfireRenderer(renderer.three.scene, { makeCanvas: () => doc.createElement('canvas') });
    fallingRenderer = createFallingRenderer(renderer.three.scene, atlasTexture);
    looseRenderer = createLooseItemRenderer(renderer.three.scene, createItemIcons(doc, atlasCanvas));
    particles = createParticles(renderer.three.scene);
    rainRenderer = createRainRenderer(renderer.three.scene); // §84: one mesh, no light
    pennantRenderer = createPennantRenderer(renderer.three.scene); // §101: four draw calls, no light
    fishingRenderer = createFishingRenderer(renderer.three.scene); // §106: the line and its float (two draw calls)
    phantomRenderer = createPhantomRenderer(renderer.three.scene); // §87: three boxes, no light
    avatarRenderer = createAvatarRenderer(renderer.three.scene); // §91: the player's model and first-person arm, no light
    renderer.hideFromFarLooks(avatarRenderer.armGroup); // §110.3: a far mouth does not see the hand before this eye
    remoteRenderer = createRemotePlayerRenderer(renderer.three.scene, doc); // nothing in the scene until someone joins
    // v0.10: the vortices and the circuit wiring (neither adds a light).
    vortexRenderer = createVortexRenderer(renderer.three.scene);
    {
      // §110.3: the mouths' pictures of the far place keep light in half floats where the GPU can draw into them
      const ext = /** @type {*} */ (renderer.three.renderer).extensions;
      const halfFloat = !!ext && typeof ext.has === 'function' && (ext.has('EXT_color_buffer_float') || ext.has('EXT_color_buffer_half_float'));
      portalRenderer = createPortalRenderer(renderer.three.scene, { halfFloat });
    }
    vehicleRenderer = createVehicleRenderer(renderer.three.scene); // §111
    circuitRenderer = createCircuitRenderer(renderer.three.scene);
    // Pay the shader costs while the game loads (compile now, one hidden draw in the first frame), not on the frame the
    // first fire, fall or dust appears (§32, §34) — and only once every renderer that adds a light exists: the number of
    // PointLights (the campfires' and the explosion flash) is part of every program's key.
    campfireRenderer.prewarm(renderer.three.renderer, renderer.three.camera);
    // KNOWN-ISSUES P1, P2 (CONTRACTS §72): the block highlight, the chunk materials and the mob models too — the first block
    // under the crosshair, the first trees and the first zombie of a session used to freeze the game while they compiled.
    renderer.prewarm();
    zombieRenderer.prewarm(renderer.three.renderer, renderer.three.camera);
    pigRenderer.prewarm(renderer.three.renderer, renderer.three.camera);
    animalRenderer.prewarm(renderer.three.renderer, renderer.three.camera);
    fallingRenderer.prewarm(renderer.three.renderer, renderer.three.camera);
    particles.prewarm(renderer.three.renderer, renderer.three.camera);
    rainRenderer.prewarm(renderer.three.renderer, renderer.three.camera);
    pennantRenderer.prewarm(renderer.three.renderer, renderer.three.camera);
    fishingRenderer?.prewarm(renderer.three.renderer, renderer.three.camera);
    vortexRenderer.prewarm(renderer.three.renderer, renderer.three.camera);
    vehicleRenderer.prewarm(renderer.three.renderer, renderer.three.camera);
    circuitRenderer.prewarm(renderer.three.renderer, renderer.three.camera);
    // The Watcher's figure too (§40.4) — only now: the scene's lights are part of every program's key, so compiling it
    // before the campfire and explosion PointLights existed built programs the first sighting could not use.
    watcherRenderer.prewarm(renderer.three.renderer, renderer.three.camera);
    phantomRenderer.prewarm(renderer.three.renderer, renderer.three.camera);
    avatarRenderer.prewarm(renderer.three.renderer, renderer.three.camera);
    hud = createHUD(doc, atlasCanvas);
    vehicleHud = createVehicleHud(doc); // §111
    if (touchOn) hud.setHintWords(touchWords); // §97.2: "R: open" reads "Action: open" on a tablet
    controls = createControls(canvas, doc);
    if (touchOn) controls.setTouchMode(true); // touch (multiplayer §5, §95): no pointer lock; play holds a virtual one
    audio = createAudio();
    droneLoop = audio.startLoop('bhDrone');
    consoleUI = createConsole(doc, {
      onLine: (line) => {
        if (net) { // DESIGN-multiplayer: on a server the line is said to everyone
          // §103: but `zoom` changes only this player's own view, so it runs here (a Spyglass on the hotbar unlocks it)
          const local = serverZoomLine(line);
          if (local !== null) return runner ? runner.runConsoleLine(local) : { ok: false, message: 'no world is loaded' };
          if (line.startsWith('/')) return { ok: false, message: 'Commands are off on a server' };
          net.sendChat(line);
          return null;
        }
        return runner ? runner.runConsoleLine(line) : { ok: false, message: 'no world is loaded' };
      },
      onClose: () => closeConsole(),
    });
    runeEditor = createRuneEditor(doc, {
      onChange: (key, partial) => {
        const rune = runeStore.get(key);
        if (!rune) return; // the block was removed while the editor was open
        const updated = runeStore.set(rune.q, rune.y, rune.r, partial);
        if (!updated) {
          hud.showSaveToast(`Too many rune blocks (max ${runeStore.max})`, true);
          return;
        }
        // The master switch behaves like `rune q y r off`: a running script of a disabled rune is cancelled.
        if (!updated.enabled && runner) runner.cancel(key);
      },
      onRun: (key) => {
        closeEditor();
        if (!runner) return;
        const res = runner.trigger(key, SOURCE.INTERACT);
        if (!res.ok) logLine(res.reason || 'could not run', true);
      },
      onClose: () => closeEditor(),
    });
    // The device panel (§4.10): every change goes straight to the world's Circuits, as the rune editor's does.
    devicePanel = createDevicePanel(doc, {
      onChange: (key, partial) => devicePanelChange(key, partial),
      onAction: (key, action) => devicePanelAction(key, action),
      onClose: () => closeDevicePanel(),
    }, atlasCanvas);
    // The Pack & Making screen (§5.4, §9.8): clicks are forwarded raw; all item logic is here and in inventory.js.
    packUI = createPackUI(doc, createItemIcons(doc, atlasCanvas), {
      onSlot: (area, index, button, shift) => packSlotClick(area, index, button, shift),
      onDiscard: () => packSlotClick('discard', 0, 0, false),
      onMake: (recipeId, times) => packMake(recipeId, times),
      onCancelJob: (lane, i) => packCancelJob(lane, i),
      onTab: (tab) => packSetTab(tab),
      onClose: () => closePack(),
      onRead: () => packRead(), // §14.4: read the Handbook from its slot
    });
    // The Survival Handbook's two readers (§14.4): the Guide (menus) and the field book (the item), one text.
    handbookUI = createHandbookUI(doc, { chapters: buildChapters(), onClose: () => onBookClosed() });
  } catch (err) {
    reportError({ message: `Caelancraft failed to start: ${err && err.message ? err.message : err}` });
    throw err;
  }

  // ---- v0.16 world sounds (CONTRACTS §82): footsteps and movement, the ambience, the Sound Test ---------------------
  // Everything here is this section's own; the rest of main calls stepWorldSounds (renderFrame), animalCall (stepAnimals)
  // and quietWorldSounds (leaving a world, dispose).

  const moveSounds = new MoveSounds(audio);
  const ambience = new Ambience(audio);
  /** localStorage, or null where there is none (or ?nosave: nothing is kept) */
  const soundPrefs = (() => {
    try {
      return params.nosave ? null : win.localStorage ?? null;
    } catch {
      return null;
    }
  })();
  ambience.setEnabled(loadAmbiencePref(soundPrefs));
  /** The Sound Test screen and the pause menu's Sound row (the Ambience switch, kept between visits). */
  const soundTest = createSoundTest(doc, audio, {
    win,
    ambienceOn: ambience.enabled,
    onAmbience: (on) => {
      ambience.setEnabled(on);
      saveAmbiencePref(soundPrefs, on);
      audio.playClick();
    },
  });
  // ---- Avatars and the view (CONTRACTS §91) -------------------------------------------------------------------------
  // Everything here is this section's own. The rest of main calls: cycleView (V while playing; the pause menu's View
  // button), avatarSwing (a break, a place, a strike, a dig tick, a throw), viewCamera and drawAvatar (renderFrame: where
  // the camera stands, the model or the arm), and avatarMotion.reset (a world loads). The avatar and the view mode are
  // per-player preferences kept like the Ambience switch (soundPrefs: nothing under ?nosave); ?avatar= and ?view= set them
  // for this visit only. Physics, aiming, digging, placing and striking are untouched: they all go from the eye.

  /** The chosen avatar. */
  let avatarId = params.avatar ?? loadAvatarPref(soundPrefs);
  /** @type {import('./viewCamera.js').ViewMode} V's view: first person, third person behind, or in front */
  let viewMode = params.view ?? loadViewPref(soundPrefs);
  /** The third-person boom's length now: in at once when something is in the way, eased back out (viewCamera.easeBoom). */
  let boom = 0;
  /** the crosshair is shown (only touched on a change: hidden in the front view) */
  let crosshairShown = true;
  const avatarMotion = new AvatarMotion();
  const camPose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 };
  /**
   * §100 the draw (Place held with a spear or a bow; drawStep): `on` while one is under way, `held` its seconds, `fullS`
   * the seconds to its full draw (a bow's own, from DrawEnv.fullS). Read by the avatar, the ring, the zoom and the hints;
   * cancelled whenever play leaves STATE.PLAYING (setState) and with the rest of the Survival input (resetSurvivalInput).
   */
  const draw = new DrawHold();
  /** §106 the Fishing Rod's line and float (fishing.js); out while it is cast */
  const fishing = new FishingLine();
  /** §106: the quiet hint (no fish near the float) is said once a cast */
  let fishingQuietSaid = false;
  /** @type {DrawEnv} drawStep's, reused */
  const drawEnv = { key: null, draws: false, playing: false, control: false, noArrows: false, latched: false, fullS: DRAW_FULL_S };
  /** §100: how far the draw under way is drawn, 0..1 (0: none), against its own full draw. */
  const drawShare = () => draw.share;
  /**
   * §103 the Spyglass: looked through while Z is held, while Place is held with it in hand (`glassPlaceHeld`, set by the
   * frame's Place step), or while the zoom command (or the touch Zoom button) keeps it up; stepped every frame in
   * renderFrame.
   */
  const spyglass = new Spyglass();
  let glassPlaceHeld = false;
  /** §110.6 the Portal Gun: fxTime from which its capacitor is charged again; whether its last shot joined another */
  let gunReadyAt = 0;
  let gunPairedShot = false;
  /** @type {number[]} scratch: the gun's aim */
  const gunDir = [0, 0, 0];
  /** §103: the view is first person while the glass is up (a third-person camera would look at the back of the head). */
  const shownView = () => (spyglass.handHidden ? 'first' : viewMode);
  /** @type {import('./avatarMotion.js').MotionInput} */
  const motionInput = {
    yaw: 0, pitch: 0, vx: 0, vz: 0, onGround: true, sneaking: false, swimming: false, flying: false, riding: false, sleeping: false,
  };
  /** @type {import('./avatarRenderer.js').AvatarFrame} */
  const avatarView = {
    x: 0, y: 0, z: 0, pose: avatarMotion.pose, showModel: false, showArm: false, camera: renderer.three.camera, eyeX: 0, eyeY: 0,
    eyeZ: 0, fpClear: null,
  };
  /** §95 on a tablet: the right cluster's left and top edges in NDC (the first-person hand keeps clear), and for what size */
  const fpClear = { left: 1, top: -1 };
  let fpClearFor = '';
  avatarRenderer.setAvatar(avatarId);
  /** @type {Record<string, import('./avatarRenderer.js').Picture>|null} the chooser's portraits, drawn when first asked for */
  let portraits = null;
  /** An avatar's portrait: every avatar drawn once by the game's renderer, the first time the chooser opens. @param {string} id */
  function avatarPortrait(id) {
    if (!portraits) {
      try {
        portraits = renderAvatarPortraits(renderer.three.renderer);
      } catch (err) {
        console.warn('[avatars] portraits unavailable:', err);
        portraits = {};
      }
    }
    return portraits[id] ?? null;
  }
  /** "First person", "Third person", "Front" (the pause menu's View button). @param {string} m */
  const viewWords = (m) => VIEW_LABELS[/** @type {import('./viewCamera.js').ViewMode} */ (m)].replace(/ view$/, '');
  /** The Avatar chooser (title screen and pause menu) and the pause menu's View button. */
  const avatarMenu = createAvatarMenu(doc, {
    current: avatarId,
    viewLabel: viewWords(viewMode),
    portrait: avatarPortrait,
    onChoose: (id) => {
      avatarId = avatarById(id).id;
      saveAvatarPref(soundPrefs, avatarId);
      avatarRenderer.setAvatar(avatarId); // the model swaps at once, under the pause menu too
      audio.playClick();
    },
    onView: () => {
      cycleView();
      audio.playClick();
    },
  });

  /** V: first person → behind → in front → first person; kept, and named in a toast. */
  function cycleView() {
    viewMode = nextViewMode(viewMode);
    saveViewPref(soundPrefs, viewMode);
    if (viewMode === 'behind') boom = 0; // from the eye, easing out to its length
    hud.showSaveToast(VIEW_LABELS[viewMode]);
    avatarMenu.setView(viewWords(viewMode));
  }

  /** The right arm swings: a break, a place, a strike, a dig tick, a throw. */
  function avatarSwing() {
    avatarMotion.swing();
    netSwing = true; // the others see it (DESIGN-multiplayer §3: the pose's swing flag)
  }

  /**
   * Where the camera stands this frame (renderFrame): at the eye in first person; else on the boom from the eye, as long as
   * the cells round it allow (viewCamera.boomLength), shortened at once and eased back out.
   * @param {number} dt @param {number} eyeY
   */
  function viewCamera(dt, eyeY) {
    if (!isThirdPerson(shownView()) || !world) {
      boom = 0;
      return cameraPose(player.x, eyeY, player.z, controls.yaw, controls.pitch, 'first', 0, camPose);
    }
    // §111: aboard a vehicle the camera hangs further back, to see it all
    const ey = eyeY + vehicleControl.camLift();
    const target = boomLength(world.getBlock, player.x, ey, player.z, controls.yaw, controls.pitch, viewMode,
      vehicleControl.riding() ? { length: vehicleControl.boomLength() } : undefined);
    boom = easeBoom(boom, target, dt);
    return cameraPose(player.x, ey, player.z, controls.yaw, controls.pitch, viewMode, boom, camPose);
  }

  /** @param {{ x: number, y: number, z: number }} cam @returns {boolean} the camera is under water (the fog and the tint) */
  function cameraUnderwater(cam) {
    if (!isThirdPerson(shownView()) || boom <= 0 || !world) return Boolean(player.headInWater);
    const [q, r] = worldToHex(cam.x, cam.z);
    return isUnderSurface(world.getBlock, q, cam.y, r);
  }

  /**
   * The avatar this frame (renderFrame, after the camera is placed): its motion (frozen while the world is), the model in
   * the third-person views (not while the camera is in its head), the arm in first person; the crosshair in all but the
   * front view.
   * @param {number} dt @param {boolean} live @param {number} eyeY
   */
  function drawAvatar(dt, live, eyeY) {
    const third = isThirdPerson(shownView());
    const down = /** @type {string} */ (state) === STATE.DEAD || Boolean(survival.dead);
    const mi = motionInput;
    mi.yaw = controls.yaw;
    mi.pitch = controls.pitch;
    mi.vx = player.vx;
    mi.vz = player.vz;
    mi.onGround = Boolean(player.onGround);
    mi.sneaking = Boolean(player.sneaking);
    mi.flying = Boolean(player.flying);
    mi.swimming = Boolean(player.inWater) && !player.onGround;
    mi.riding = Boolean(riding);
    mi.sleeping = sleep.active;
    mi.draw = drawShare(); // §100: the arm draws back
    avatarMotion.step(live ? dt : 0, mi);
    avatarRenderer.setHeld(down ? null : heldItemKey()); // §98: the item in hand, in first person and on the model
    const v = avatarView;
    v.x = player.x;
    v.y = player.y;
    v.z = player.z;
    const inside = vehicleControl.riding() !== null; // §111: the crew are inside
    v.showModel = third && boom >= VIEW_BOOM_HIDE && !down && !inside;
    v.showArm = !third && !down && !inside && !sleep.active && !spyglass.handHidden; // §103: the hand is away while the glass is up
    v.eyeX = player.x;
    v.eyeY = eyeY;
    v.eyeZ = player.z;
    if (touchOn) {
      // §95: the first-person hand keeps left of the buttons (avatarModel.fpClearShift)
      const w = win.innerWidth || 1;
      const h = win.innerHeight || 1;
      const size = `${w}x${h}`;
      if (size !== fpClearFor) {
        fpClearFor = size;
        const box = touchClusterRect(w, h);
        fpClear.left = (2 * box.left) / w - 1;
        fpClear.top = 1 - (2 * box.top) / h;
      }
      v.fpClear = fpClear;
    }
    avatarRenderer.sync(v);
    const cross = shownView() !== 'front';
    if (cross !== crosshairShown) {
      crosshairShown = cross;
      hud.setCrosshairVisible(cross);
    }
  }

  // ---- Multiplayer (docs/DESIGN-multiplayer.md, phase 1) -------------------------------------------------------------
  // A page served by a game server (or ?server=) offers "Play together" on the title screen. Joining loads the server's
  // world like a save (its seed, generation, edits and bricks: the terrain is generated here), in Creative, with the
  // world's own life off here: block physics, mobs, fires, circuits, black holes, runes and saving are the server's (or
  // wait for phase 2). Every cell the player changes is sent as an intent (onBlockChanged, placeBrickAt, breakBrick); the
  // server's cells and bricks are applied as they come (netStep, every frame in every state); the others are drawn as
  // their avatars (renderFrame). T opens the chat (the console's line goes to everyone; commands are off).

  /** @type {NetClient|null} the connection to a game server (null: single-player) */
  let net = null;
  /** The other players and their recent poses. */
  const remotes = new RemotePlayers();
  /** Seconds since the last pose was sent; the last pose sent (to send only changes, and once a second anyway). */
  let netPoseClock = 0;
  let netPoseIdle = 0;
  let netPoseKey = '';
  /** The arm swung since the last pose. */
  let netSwing = false;
  /** The held item the server was last told of (§98; undefined: nothing sent yet). */
  let netHeldSent = /** @type {string|null|undefined} */ (undefined);
  /** Server cells are being applied: onBlockChanged must not send them back. */
  let applyingServer = false;
  /** The name the server gave us (the welcome's `you`). */
  let netYouName = '';
  /** The name we last joined under, and the rejoins tried since the connection dropped (§97.4). */
  let netJoinName = '';
  let netRejoins = 0;
  /** The server refused us (a full server, another version): never rejoined by itself. */
  let netRefused = false;
  /** The console's own words, put back when the chat turns into the console again. */
  const consoleWords = (() => {
    const input = /** @type {HTMLInputElement|null} */ (doc.getElementById('console-input'));
    const hint = doc.querySelector('#console .console-hint');
    return { input, hint, placeholder: input ? input.placeholder : '', hintText: hint ? hint.textContent : '' };
  })();

  /** On a server or not: the pause menu's rows, the console as the chat (§96.3, §97.3). @param {boolean} on */
  function setOnServer(on) {
    doc.documentElement.classList.toggle('on-server', on);
    if (consoleWords.input) consoleWords.input.placeholder = on ? 'Say something to everyone…' : consoleWords.placeholder;
    if (consoleWords.hint) consoleWords.hint.textContent = on ? 'Enter: send · Esc: close' : consoleWords.hintText;
  }

  /** The pause menu's "Playing here" list: you first, then the others by name. */
  function refreshPausePlayers() {
    const el = doc.getElementById('pause-players');
    if (!el) return;
    el.textContent = '';
    if (!net) return;
    const head = doc.createElement('b');
    head.textContent = 'Playing here';
    const others = remotes.list().map((p) => p.name).sort((a, b) => a.localeCompare(b));
    el.append(head, doc.createTextNode([`${netYouName || 'You'} (you)`, ...others].join(' · ')));
  }
  /** The local clock for the remote poses (s). */
  const netNow = () => now() / 1000;

  /** localStorage for the player's token and name (kept even under ?nosave: they are not the world). */
  const netStorage = (() => {
    try {
      return win.localStorage ?? null;
    } catch {
      return null;
    }
  })();

  /** Join the server under `name` (the Join button, ?join=). */
  function joinServer(name) {
    if (net || state !== STATE.TITLE) return;
    const WebSocketImpl = /** @type {any} */ (win).WebSocket;
    if (typeof WebSocketImpl !== 'function') {
      serverPanel.setMessage('This browser cannot connect to a server.', true);
      return;
    }
    audio.resume();
    netJoinName = name;
    netRefused = false;
    net = new NetClient({
      url: serverWsUrl(win.location, params.server), WebSocketImpl, name: cleanName(name, ''),
      avatar: avatarId, token: playerToken(netStorage),
    });
    serverPanel.setBusy(true);
    serverPanel.setMessage('Joining…');
    net.connect();
  }

  /** The server's welcome as a save: loaded like one by startLoading (nothing of it is ever written to a slot). */
  function restoringFromWelcome(m) {
    const w = m.world && typeof m.world === 'object' ? m.world : {};
    const you = m.you && m.you.pose ? m.you.pose : null;
    const sp = Array.isArray(m.spawn) ? m.spawn : null;
    const pose = you ?? (sp ? { x: sp[0], y: sp[1], z: sp[2], yaw: Math.PI, pitch: 0 } : null);
    return /** @type {SaveData} */ (/** @type {unknown} */ ({
      seed: w.seed, gen: w.gen, mode: 'creative', time: w.time, day: w.day,
      edits: m.edits, bricks: m.bricks,
      physics: { falling: false, water: false, collapse: false, explosions: false },
      zombies: false, watcher: false, circuits: false, blackholes: false,
      player: pose ? { x: pose.x, y: pose.y, z: pose.z, yaw: pose.yaw, pitch: pose.pitch, flying: Boolean((pose.flags ?? 0) & POSE_FLYING) } : null,
      hotbar: null, selected: 0, runes: null,
    }));
  }

  /** The connection ended: back to the title (from a world) with the reason. @param {string} reason */
  function netClosed(reason) {
    net = null;
    remotes.clear();
    remoteRenderer.clear();
    serverPanel.setBusy(false);
    const inWorld = world !== null && state !== STATE.TITLE;
    // §97.4: a dropped connection (Wi-Fi, an iPad that slept) is joined again by itself, a few times; a refusal, or this
    // browser joining from another tab, never is.
    const rejoin = shouldRejoin(reason, { refused: netRefused, inWorld, tries: netRejoins });
    if (inWorld) quitToTitle(); // the reason is said in the Play together panel
    setOnServer(false);
    if (rejoin) {
      netRejoins++;
      serverPanel.setMessage(`Connection lost: joining again… (${netRejoins} of ${REJOIN_TRIES})`);
      serverPanel.setBusy(true);
      win.setTimeout(() => {
        serverPanel.setBusy(false);
        if (!disposed && !net && state === STATE.TITLE) joinServer(netJoinName);
      }, REJOIN_GAP_S * 1000);
      return;
    }
    netRejoins = 0;
    serverPanel.setMessage(`${inWorld ? 'Left the server' : 'Could not join'}: ${reason}`, true);
  }

  /** @param {any} m one message from the server @param {number} t */
  function onServerMessage(m, t) {
    switch (m.t) {
      case 'welcome': {
        if (state !== STATE.TITLE) return;
        const w = m.world && typeof m.world === 'object' ? m.world : {};
        worldName = cleanName(w.name, 'Server');
        netYouName = m.you && typeof m.you.name === 'string' ? cleanName(m.you.name) : '';
        netHeldSent = undefined; // §98: the server hears what is in the hand once we have one
        netRejoins = 0;
        setOnServer(true);
        remotes.clear();
        for (const p of Array.isArray(m.players) ? m.players : []) if (Number.isInteger(p.id)) remotes.join(p, t);
        serverPanel.setBusy(false);
        serverPanel.setMessage('');
        startLoading(w.seed, restoringFromWelcome(m));
        return;
      }
      case 'cells':
        if (!world) return;
        applyingServer = true;
        try {
          for (const [q, y, r, id] of unflatten4(m.c)) world.applyServerCell(q, y, r, id);
        } finally {
          applyingServer = false;
        }
        return;
      case 'bricks':
        if (!world) return;
        applyingServer = true;
        try {
          for (const [i, y, n, id] of unflatten4(m.b)) world.setBrick(i, y, n, id);
        } finally {
          applyingServer = false;
        }
        return;
      case 'poses':
        for (const a of Array.isArray(m.p) ? m.p : []) {
          const u = unpackPose(a);
          if (u) remotes.push(u.id, u, t);
        }
        return;
      case 'join':
        if (!Number.isInteger(m.id)) return;
        remotes.join(m, t);
        logLine(`${cleanName(m.name)} joined the game`);
        refreshPausePlayers();
        return;
      case 'leave': {
        const rp = remotes.map.get(m.id);
        remotes.leave(m.id);
        if (rp) logLine(`${rp.name} left the game`);
        refreshPausePlayers();
        return;
      }
      case 'refused':
        netRefused = true;
        return;
      case 'held':
        if (Number.isInteger(m.id)) remotes.setHeld(m.id, m.item); // §98
        return;
      case 'time':
        if (Number.isFinite(m.time) && params.time == null) time = wrapTime(m.time);
        if (Number.isFinite(m.day)) day = Math.max(1, Math.floor(m.day));
        return;
      case 'chat': {
        const text = cleanChat(m.text);
        if (text) logLine(`<${cleanName(m.from)}> ${text}`);
        return;
      }
      case 'closed':
        netClosed(typeof m.reason === 'string' && m.reason ? m.reason : 'the connection was lost');
        return;
      default:
    }
  }

  /** Every frame: the server's messages, then (joined, with a body) the pose 15 times a second while it changes. */
  function netStep(rawDt) {
    const client = net;
    if (!client) return;
    const t = netNow();
    client.drain((m) => {
      if (net === client) onServerMessage(m, t);
    });
    if (net !== client || client.state !== 'joined' || !player) return;
    const held = heldItemKey(); // §98: the others draw it in our avatar's hand
    if (held !== netHeldSent) {
      netHeldSent = held;
      client.sendHeld(held);
    }
    // under a menu the world here is frozen but the server's is not: what it sent is meshed all the same
    const st = /** @type {string} */ (state);
    if (st !== STATE.PLAYING && st !== STATE.PACK && st !== STATE.BOOK && st !== STATE.LOADING) {
      world.update(player.x, player.z);
    }
    netPoseClock += rawDt;
    netPoseIdle += rawDt;
    if (netPoseClock < 1 / POSE_HZ) return;
    netPoseClock = 0;
    let flags = 0;
    if (player.flying) flags |= POSE_FLYING;
    if (player.sneaking) flags |= POSE_SNEAKING;
    if (player.onGround) flags |= POSE_ON_GROUND;
    if (player.inWater && !player.onGround) flags |= POSE_SWIMMING;
    if (netSwing) flags |= POSE_SWING;
    if (draw.on) flags |= POSE_DRAWING; // §100: the others see the draw
    const pose = { x: player.x, y: player.y, z: player.z, yaw: controls.yaw, pitch: controls.pitch, flags, vx: player.vx, vz: player.vz };
    const key = `${pose.x.toFixed(2)},${pose.y.toFixed(2)},${pose.z.toFixed(2)},${pose.yaw.toFixed(2)},${pose.pitch.toFixed(2)},${flags}`;
    if (key === netPoseKey && netPoseIdle < 1) return;
    netPoseKey = key;
    netPoseIdle = 0;
    netSwing = false;
    client.sendPose(pose);
  }

  /**
   * On a server, a switch of the world (physics, mobs, devices, the mode) or saving is the server's: say so.
   * @returns {boolean} the action was refused
   */
  function serverDecides() {
    if (!net) return false;
    hud.showSaveToast('On a server the host’s world decides that', true);
    return true;
  }

  /** The surroundings are looked at this often (s): a few hundred getBlock calls. */
  const AMBIENCE_SAMPLE_S = 0.5;
  /** States with a world in which the ambience stays quiet: the menus between the player and the world. */
  const AMBIENCE_QUIET_STATES = new Set([STATE.PAUSED, STATE.DEAD, STATE.CLICK_TO_PLAY, STATE.LOADING, STATE.TITLE]);
  /** @type {import('./worldSounds.js').MoveSample} */
  const moveSample = {
    x: 0, y: 0, z: 0, vy: 0, onGround: false, flying: false, sneaking: false, sprinting: false, inWater: false, wading: false,
    headInWater: false, ground: null, riding: false,
  };
  /** @type {import('./worldSounds.js').AmbienceSample} */
  const ambienceSample = {
    daylight: 1, biome: BIOME.PLAINS, openSky: true, underground: false, trees: 0, grass: 0, streamDist: Infinity,
    fireDist: Infinity, y: 0, headInWater: false,
  };
  const soundWorld = {
    getBlock: (q, y, r) => world.getBlock(q, y, r),
    columnAt: (q, r) => world.columnAt(q, r),
    streamAt: (q, r) => {
      const gen = /** @type {{ streamAt?: (q: number, r: number) => boolean }} */ (world.worldGen);
      return typeof gen.streamAt === 'function' ? gen.streamAt(q, r) : false;
    },
  };
  /** @type {number[][]} */
  const soundCells = [];
  let surroundingsIn = 0;

  /**
   * Once a frame (renderFrame): the player's footsteps, jumps, landings and water sounds while the world runs (`live`),
   * and the ambience for where they stand — which fades out in the menus, on the death screen and without a world.
   * @param {number} dt @param {boolean} live  the simulation stepped this frame
   */
  function stepWorldSounds(dt, live) {
    if (!player || !world || survival.dead || AMBIENCE_QUIET_STATES.has(state)) {
      ambience.update(dt, null);
      surroundingsIn = 0;
      return;
    }
    if (live) {
      const [q, r] = worldToHex(player.x, player.z);
      let groundId = world.getBlock(q, Math.floor(player.y - 1e-3), r);
      if (!isSolid(groundId) && player.onGround) {
        const cells = supportingCells(player, world.getBlock, soundCells);
        if (cells.length > 0) groundId = world.getBlock(cells[0][0], cells[0][1], cells[0][2]);
      }
      const s = moveSample;
      s.x = player.x;
      s.y = player.y;
      s.z = player.z;
      s.vy = player.vy;
      s.onGround = player.onGround;
      s.flying = player.flying;
      s.sneaking = player.sneaking;
      s.sprinting = player.sprinting;
      s.inWater = player.inWater;
      s.wading = !player.inWater && isLiquid(world.getBlock(q, Math.floor(player.y + 0.1), r));
      s.headInWater = player.headInWater;
      s.ground = isSolid(groundId) ? getBlockDef(groundId).soundGroup : null;
      s.riding = Boolean(riding);
      moveSounds.update(dt, s);
    }
    const a = ambienceSample;
    surroundingsIn -= dt;
    if (surroundingsIn <= 0) {
      surroundingsIn = AMBIENCE_SAMPLE_S;
      const here = sampleSurroundings(soundWorld, player.x, player.y, player.z, player.y + getEyeHeight(player));
      a.biome = here.biome;
      a.openSky = here.openSky;
      a.underground = here.underground;
      a.trees = here.trees;
      a.grass = here.grass;
      a.streamDist = here.streamDist;
      const fire = campfires.size > 0 ? campfires.nearest(player.x, player.y, player.z, FIRE_RANGE, 1) : [];
      a.fireDist = fire.length > 0 ? fire[0].dist : Infinity;
    }
    a.daylight = sky.daylight;
    a.y = player.y;
    a.headInWater = player.headInWater;
    ambience.update(dt, a);
  }

  /** An animal calls with nothing to prompt it (stepAnimals): its voice by distance — a wolf by night may howl. */
  function animalCall(a) {
    const v = zombieVolume(a) * 0.7;
    if (v > 0) audio.playRecipe(ambientCall(a.kind, SPECIES[a.kind].voice, sky.daylight), v);
  }

  /** Leaving a world (or the page): the ambience stops at once and the steps forget where they were. */
  function quietWorldSounds() {
    ambience.stop();
    moveSounds.reset();
    surroundingsIn = 0;
  }

  // ---- Seasons and rain (CONTRACTS §84) -----------------------------------------------------------------------------
  // Everything here is this section's own. The rest of main calls stepWeather (renderFrame: the look, the sound, the HUD
  // line, the season's log lines), rainSecond (stepSurvival's once-a-second work: the fires), rainedOn (farming's
  // "watered by rain") and rainFireHint (a lit fire's hint), and reads weatherFx.onPlayer (the body: wet). The weather
  // itself is weather.js: a function of the world's seed and the world's clock (the saved `day` and `time`), so nothing
  // here is saved. The real weather is part of Survival (Creative keeps its clear sky, §42); weather forced through the
  // debug handle shows in either mode.

  /** The player's surroundings are looked at this often for the rain (s): the biome, and the cover overhead. */
  const WEATHER_SAMPLE_S = 0.5;
  /** The rain as it is drawn follows the weather with this time constant (s); so does the wind's shower (windNow). */
  const RAIN_SHOWN_TAU_S = 2.5;
  /** The HUD says `Rain` (or `Snow`) from this strength up. */
  const RAIN_WORD_MIN = 0.03;
  /** The calendar's log lines stay this long (ms). */
  const SEASON_LINE_MS = 12000;
  /** RAIN_DOUSE_LINE is said at most once per this many seconds. */
  const RAIN_DOUSE_LINE_GAP_S = 5;
  /** A lit fire's "the rain will put it out" is looked up this often (s). */
  const RAIN_HINT_S = 0.5;

  /** @type {import('./weather.js').Weather|null} the live world's weather (theWeather makes it) */
  let weather = null;
  /** @type {World|null} the world `weather` belongs to */
  let weatherWorld = null;
  /** The sky as it is shown under an overcast (the plain `sky` stays as computeSky made it). */
  const overcastSky = createSkyState();
  const weatherFx = {
    /** how hard it rains or snows on the player's biome now, 0..1 (0 while the weather is off) */
    falling: 0,
    /** the same, smoothed: what is drawn */
    shown: 0,
    /** the same, smoothed more slowly: how grey the sky is */
    overcast: 0,
    /** the rain reaching the player, 0..1: its strength × the cover overhead (0 where it falls as snow) */
    onPlayer: 0,
    /** the player's column: its biome, whether it falls as snow there, and how much rain gets through what is overhead */
    biome: /** @type {number} */ (BIOME.PLAINS),
    snow: false,
    cover: 1,
    sampleIn: 0,
    /** @type {number|null} the day of the last frame (the calendar's log lines are told when it moves on) */
    lastDay: null,
    /** the HUD line and what it was made from */
    line: '',
    lineDay: -1,
    lineWord: '',
    /** the fire whose rain hint was last looked up, when, and the answer */
    hintKey: '',
    hintAt: -Infinity,
    hint: false,
    douseLineAt: -Infinity,
  };

  /** The live world's weather: one per world, made from its seed the first time it is asked for. */
  function theWeather() {
    if (weather === null || weatherWorld !== world) {
      weatherWorld = world;
      weather = createWeather(world ? world.seed : 0);
      weatherFx.falling = 0;
      weatherFx.shown = 0;
      weatherFx.overcast = 0;
      weatherFx.onPlayer = 0;
      weatherFx.sampleIn = 0;
      weatherFx.lastDay = null;
      weatherFx.hintKey = '';
      rainRenderer.clear();
    }
    return weather;
  }

  /** The world's clock (weather.worldSeconds of the saved day and time). */
  const weatherNow = () => worldSeconds(day, time);

  /**
   * @type {{ at: number, seed: unknown, shower: number, wind: import('./wind.js').Wind|null }} the wind, worked out once per
   * clock tick (and again when the shower changes: with the clock frozen by ?time a shower must still raise it, §101)
   */
  const windCache = { at: NaN, seed: null, shower: NaN, wind: null };
  /**
   * The wind here and now (docs/DESIGN-hunting.md §3): from the world's seed and clock, stronger in the shower on the
   * player's biome as it is shown (weatherFx.shown, eased over RAIN_SHOWN_TAU_S: walking into a biome the shower does
   * not fall on, the wind eases down with the rain instead of dropping at once, and every flag and smoke column with
   * it); the same for every player on a server. Stalking, the rain, the smoke and the pennant read it.
   * @returns {import('./wind.js').Wind}
   */
  function windNow() {
    const t = weatherNow();
    const seed = world ? world.seed : 0;
    const shower = weatherFx.shown;
    if (windCache.wind === null || windCache.at !== t || windCache.seed !== seed || windCache.shower !== shower) {
      windCache.at = t;
      windCache.seed = seed;
      windCache.shower = shower;
      windCache.wind = windAt(seed, t, shower);
    }
    return windCache.wind;
  }
  /** The real weather is Survival's; forced weather (the debug handle) shows in either mode. */
  const weatherOn = () => survival.inSurvival || (weather !== null && weather.forced !== null);

  /**
   * The water system's env for the live world (weather.weatherEnv, §84.2): `rain(q, r)`, what falls on a column now
   * (snow too, and the forced weather), and `dryness()`, the season's. Nothing in main uses it yet: it is here, and on
   * the debug handle, for the water system to be handed. It is the plain weather, whatever the mode (see weatherOn).
   */
  function weatherEnvNow() {
    return weatherEnv(theWeather(), weatherNow, () => day + time, (q, r) => /** @type {World} */ (world).getBiome(q, r));
  }

  /** farming's `rained`: rain fell on cell (q, y, r) within RAIN_WATERS_S and nothing roofs it. */
  function rainedOn(q, y, r) {
    return weatherOn() && rainedOnCell(theWeather(), weatherNow(), /** @type {World} */ (world), q, y, r, RAIN_WATERS_S);
  }

  /** The rain reaching cell (q, y, r) now, 0..1 (a fire's cell, the player's head). */
  function rainOnCell(q, y, r) {
    return weatherOn() ? rainReaching(theWeather(), weatherNow(), /** @type {World} */ (world), q, y, r) : 0;
  }

  /**
   * Once a frame (renderFrame, after computeSky): the calendar's log lines when the day moved on, what falls on the
   * player's biome and how much of it reaches them, the drops, the rain for the ambience, the HUD's calendar line.
   * @param {number} dt @param {boolean} live  the simulation stepped this frame @param {number} eyeY
   * @param {number} viewYaw  the yaw of the view on screen (viewCamera's: controls.yaw, or turned by π in the Front view):
   *   the vane's arrow and the compass's N are drawn relative to it (§101.2, §102.4)
   * @returns {import('./types.js').SkyState} the sky to show: `sky`, greyed while it rains
   */
  function stepWeather(dt, live, eyeY, viewYaw) {
    const w = theWeather();
    const fx = weatherFx;
    const SV = survival.inSurvival;
    if (fx.lastDay !== null && day !== fx.lastDay && SV) for (const line of seasonNews(fx.lastDay, day)) logLine(line, false, SEASON_LINE_MS);
    fx.lastDay = day;
    fx.sampleIn -= dt;
    if (fx.sampleIn <= 0) {
      fx.sampleIn = WEATHER_SAMPLE_S;
      const [q, r] = worldToHex(player.x, player.z);
      fx.biome = world.getBiome(q, r);
      fx.snow = fallsAsSnow(fx.biome);
      fx.cover = rainExposure(world.getBlock, q, Math.floor(eyeY), r);
    }
    fx.falling = weatherOn() ? w.rainAt(weatherNow(), fx.biome) : 0;
    fx.onPlayer = fx.snow ? 0 : fx.falling * fx.cover;
    fx.shown = approach(fx.shown, fx.falling, dt, RAIN_SHOWN_TAU_S);
    fx.overcast = approach(fx.overcast, fx.falling, dt, OVERCAST_TAU_S);
    ambienceSample.rain = fx.snow ? 0 : fx.falling; // snow is silent; the ambience smooths the level itself
    // §101: the wind drawn — the rain leans in it, the smoke drifts in it, the HUD's vane shows it
    const wind = windNow();
    windAir(wind, windAirNow);
    particles.setWind(windAirNow[0], windAirNow[1]);
    campfireRenderer.setWind(wind);
    hud.setWind(vaneView(wind, viewYaw, vaneNow));
    // §102: a compass carried (anywhere in the pack or on the pack screen's cursor in Survival, on the hotbar in
    // Creative) puts north on the vane, in the vane's frame: the view on screen
    hud.setNorth(northView(compassCarried(SV, pack.slots, hotbar, packSession.cursor), viewYaw));
    rainRenderer.update(live ? dt : 0, {
      x: player.x, y: eyeY, z: player.z, intensity: fx.shown, snow: fx.snow, getBlock: world.getBlock, daylight: sky.daylight, wind,
    });
    if (SV) {
      const word = fx.falling >= RAIN_WORD_MIN ? weatherWord(fx.falling, fx.biome) : '';
      if (day !== fx.lineDay || word !== fx.lineWord) {
        fx.lineDay = day;
        fx.lineWord = word;
        fx.line = hudLine(day, word);
      }
      hud.setCalendar(fx.line);
    } else {
      hud.setCalendar(null);
    }
    return fx.overcast > 0 ? rainSky(sky, fx.overcast, overcastSky) : sky;
  }

  /** §84, once a second while Survival is active: the rain puts out the fires it reaches (rainSecondOn). */
  function rainSecond(dt, random) {
    if (campfires.size === 0 || !weatherOn()) return 0;
    return rainSecondOn(dt, random, {
      world: /** @type {World} */ (world),
      campfires,
      isLoadedCell: isLoadedCellFn,
      rainOn: rainOnCell,
      sound: playPhysicsSound,
      particles: (kind, x, y, z, count, opts) => particles.emit(kind, x, y, z, count, opts),
      say: (text) => {
        if (fxTime - weatherFx.douseLineAt < RAIN_DOUSE_LINE_GAP_S) return;
        weatherFx.douseLineAt = fxTime;
        logLine(text);
      },
      x: player.x,
      y: player.y,
      z: player.z,
    });
  }

  /**
   * A lit fire's hint while rain reaches it: `… · the rain will put it out` (kept RAIN_HINT_S per fire).
   * @param {string} text  the fire's hint @param {{ q?: number, y?: number, r?: number }} act
   * @returns {string}
   */
  function rainFireHint(text, act) {
    const { q, y, r } = act;
    if (!survival.active || q === undefined || y === undefined || r === undefined) return text;
    const key = `${q},${y},${r}`;
    if (key !== weatherFx.hintKey || !(fxTime - weatherFx.hintAt < RAIN_HINT_S)) {
      weatherFx.hintKey = key;
      weatherFx.hintAt = fxTime;
      weatherFx.hint = world.getBlock(q, y, r) === BLOCK.CAMPFIRE && rainOnCell(q, y, r) > 0;
    }
    return weatherFx.hint ? `${text} · ${RAIN_DOUSE_HINT}` : text;
  }

  // ---- game state -----------------------------------------------------------------------------------
  let state = STATE.TITLE;
  /** @type {World|null} */
  let world = null;
  /** @type {PlayerState|null} */
  let player = null;
  /** @type {RaycastHit|null} */
  let hit = null;
  /**
   * §93: the brick under the crosshair when it is nearer than every hex (then `hit` is null), else null.
   * @type {import('./bricks.js').BrickHit|null}
   */
  let brickHit = null;
  /** §93: the last aim ray (eye and unit direction), so a hex hit's point can be recovered for brick placement. */
  const aimRay = { x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0 };
  // Save slots (§41): the old single save moves into slot 1 first (never under ?nosave, which writes nothing).
  if (!params.nosave) {
    const moved = migrateLegacySave();
    if (moved.status !== 'none' && moved.status !== 'migrated') console.warn('Caelancraft: the old save was not moved into a slot yet:', moved);
  }
  /** the save slot (1..SAVE_SLOTS) the live world is saved to */
  let currentSlot = params.slot ?? 1;
  /** storage.saveSlot's reason for the last failed save (quitUnsavedMessage) */
  let lastSaveFailReason = /** @type {string|undefined} */ (undefined);
  /**
   * `params.nosave` was switched on by ?autoplay's own guards (a damaged slot, or a ?seed that is not the slot's), not by
   * the URL: it protects that one world, so choosing a world on the Worlds screen switches saving back on.
   */
  let autoNoSave = false;
  /** the live world's name and creation time, written into every save's `meta` */
  let worldName = defaultWorldName(currentSlot);
  let worldCreatedAt = 0;
  /** a Save & Quit whose save failed: the next one quits without saving (reset on every pause) */
  let quitUnsavedArmed = false;
  /** @type {SaveData|null} save being restored by the current loading step */
  let pendingSave = null;
  /** @type {number[]|null} [x, y, z] the loading screen streams around */
  let loadingCentre = null;
  let loadingFrames = 0;
  let loadingRadius = LOADING_RADIUS;
  let loadingTotal = LOADING_TOTAL;

  let time = START_TIME;
  let day = 1;
  /** @type {Array<number|string>} Creative's hotbar: block ids, or (§98) keys of items that are not blocks */
  let hotbar = DEFAULT_HOTBAR.slice();
  let selected = 0;

  let fov = FOV;
  /** Creative's left button between frames (leftMouseStep): the repeat clock and "this hold snuffed a keg" */
  const leftHold = { held: 0, snuffed: false };
  let placeHeld = 0;

  let lastTs = NaN;
  let fpsFrames = 0;
  let fpsAccum = 0;
  let statsAccum = 0;
  const stats = {
    fps: 0,
    frameMs: 0,
    day: 1,
    state,
    chunksLoaded: 0,
    chunksDirty: 0,
    chunkMeshes: 0,
    meshesVisible: 0,
    triangles: 0,
    drawCalls: 0,
    geometries: 0,
  };

  // Rune Blocks: the store outlives worlds (replaceAll on load), the runner and command context are per world.
  const runeStore = new RuneStore();
  // Black holes: re-seeded from the world's edits on every load (CONTRACTS §29).
  const blackHoles = new BlackHoles();
  /** @type {[number, number, number]} scratch for the pull on the player */
  const pull = [0, 0, 0];
  /** throttle for the "swallowed" chat line and sound (fxTime seconds) */
  let lastSwallowLineAt = -Infinity;
  /** the "inert black holes" chat line was shown and the inert count has not dropped to 0 since */
  let inertHolesWarned = false;
  // Campfires (CONTRACTS §32): re-seeded from the world's edits on every load, like black holes.
  const campfires = new Campfires();
  // §101: the pennants, likewise
  const pennants = new Pennants();
  /** §101: a pennant's pole is short under a block @param {import('./pennants.js').Pennant} p */
  const pennantHeight = (p) => poleHeight(/** @type {World} */ (world).getBlock(p.q, p.y + 1, p.r));
  /** §101: the drawn wind's scratch (the air the smoke drifts in, the vane) */
  const windAirNow = [0, 0];
  const vaneNow = { angle: 0, level: 0, gust: false, words: '' };
  /** seconds of animation time for flames and smoke (advances in every state that renders) */
  let fxTime = 0;
  /** throttle for the "too hot" chat line */
  let lastHotLineAt = -Infinity;
  /** throttle for the "water would put the campfire out" chat line */
  let lastDouseLineAt = -Infinity;
  // Pigs (CONTRACTS §30): the live ones; since §88 they live in the world's zones like the other animals (`fauna`).
  const pigs = new Pigs();
  /** @type {import('./types.js').PlayerState[]} scratch list for resolveBodies */
  const bodies = [];
  /** @type {{ pig: import('./pigs.js').Pig, distance: number }|null} pig under the crosshair, closer than `hit` */
  /** v0.16: how far the crosshair looks for a mob: the longest strike reach, and never less than REACH. */
  const MOB_SIGHT = Math.max(REACH, STRIKE_REACH_MAX);
  let pigTarget = null;
  /** @type {[number, number, number]} scratch for water currents (fluids.currentAt) */
  const current = [0, 0, 0];
  const pigWorld = {
    getBlock: (q, y, r) => world.getBlock(q, y, r),
    isLoaded: (x, z) => world.hasChunkAt(x, z),
    // Black-hole pull plus the water current at the pig's feet (pigs sample at feet + 0.5).
    pullAt: (x, y, z, out) => {
      blackHoles.pullAt(x, y, z, out);
      if (blockPhysics) {
        blockPhysics.fluids.currentAt(x, y - 0.4, z, current);
        out[0] += current[0];
        out[1] += current[1];
        out[2] += current[2];
      }
      return out;
    },
    // Every CAMPFIRE cell is known to `campfires` (tracked or refused): with none, pigs skip the fire look-ahead.
    hasCampfires: () => campfires.total > 0,
    /** @type {PlayerState|null} whom the pigs run from (§69; stepPigs refreshes it) */
    player: null,
  };
  // Zombies (CONTRACTS §39): night mobs, never saved; the per-world switch is (startLoading sets it from the save).
  const zombies = new Zombies();
  /** @type {{ zombie: import('./zombies.js').Zombie, distance: number }|null} zombie under the crosshair */
  let zombieTarget = null;
  /** the red screen-edge flash after a zombie's strike, 1 → 0 */
  let hurtFlash = 0;
  let savedZombieSwitch = 0;
  /** World view for zombies.update (player and isDay are refreshed every frame by stepZombies). */
  const zombieWorld = {
    getBlock: pigWorld.getBlock,
    isLoaded: pigWorld.isLoaded,
    pullAt: pigWorld.pullAt,
    hasCampfires: pigWorld.hasCampfires,
    /** @type {PlayerState|null} */
    player: null,
    isDay: false,
    nearestFire: (x, y, z, maxDist, out) => nearestCampfire(x, y, z, maxDist, out),
    isLoadedCell: (q, r) => world.hasChunkAtCell(q, r),
    groundHeight: (q, r) => world.terrainHeightAt(q, r),
    isNaturalGround: (q, y, r) => world.isNaturalGround(q, y, r),
    columnEdited: (q, r) => columnHasEdits(world.edits, q, r),
    // §86: the BLOCK light of a cell (torches, lit lamps, campfires, glowstone; not the sky), as the chunks hold it
    blockLight: (q, y, r) => world.light.blockAt(q, y, r),
  };
  // Animals (CONTRACTS §69): cattle, sheep, horses and wolves — wary, rare, hunted, snared, and (horses, wolves) tamed.
  const animals = new Animals();
  /** @type {{ animal: import('./animals.js').Animal, distance: number }|null} the animal under the crosshair */
  let animalTarget = null;
  /** @type {import('./animals.js').Animal|null} the tame horse being ridden */
  let riding = null;
  /** Shift as it was last frame while riding (its press gets off) */
  let rideShift = false;
  /** §111: the vehicles, their crews, guns and rounds */
  const vehicleControl = createVehicleControl({
    world: () => world,
    player: () => player,
    get controls() {
      return controls;
    },
    get audio() {
      return audio;
    },
    get particles() {
      return particles;
    },
    survival: () => survival.inSurvival,
    onServer: () => net !== null,
    touch: () => touchOn,
    count: (k) => pack.count(k),
    take: (k, n) => {
      pack.take(k, n);
    },
    heldKey: () => heldItemKey(),
    useHeld: () => {
      pack.consume(selected, 1);
    },
    drop: (k, n, x, y, z) => flyStacks([{ k, n }], x, y, z),
    hasTool: (type, tier) => pack.hasTool(type, tier),
    hint: (text, s) => showHint(text, s),
    log: (text) => logLine(text),
    volumeAt: (x, y, z) => (player ? Math.max(0, 1 - Math.hypot(x - player.x, y - player.y, z - player.z) / 60) : 0),
    hitMob: (x0, y0, z0, x1, y1, z1) => looseHitMob(x0, y0, z0, x1, y1, z1),
    strike: (target, power, fromX, fromZ) => strikeMob(target, power, fromX, fromZ),
    mobs: () => vehicleMobs(),
    burst: (x, y, z, radius) => !!blockPhysics && blockPhysics.explosions.queueBlast(x, y, z, radius),
    smash: (q, y, r) => {
      const id = world.getBlock(q, y, r);
      if (!world.setBlock(q, y, r, BLOCK.AIR)) return false;
      const [x, z] = hexToWorld(q, r);
      particles.emit(getBlockDef(id).soundGroup === 'leaves' ? 'leaves' : 'dust', x, y + 0.5, z, 5, { id, spread: 0.6 });
      audio.playBreak(getBlockDef(id).soundGroup, 0.5);
      return true;
    },
    solidAt: (x, y, z) => looseEnv.solid(x, y, z),
    liquidAt: (x, y, z) => looseEnv.liquid(x, y, z),
    hurtPlayer: (n, cause) => hurt(n, cause),
    getView: () => viewMode,
    setView: (m) => {
      viewMode = /** @type {*} */ (m);
    },
  });
  /** pigs held by a snare → the snare's cell (pigs.js only counts `trapped` down) */
  const snaredPigs = new Map();
  // §88: every animal lives in the world — the zones round the player are live, the rest sleep (populations.js).
  const fauna = new Fauna({ animals, pigs });
  const animalWorld = {
    getBlock: pigWorld.getBlock,
    isLoaded: pigWorld.isLoaded,
    pullAt: pigWorld.pullAt,
    hasCampfires: pigWorld.hasCampfires,
    // §88 (FaunaWorld): the world clock in game days, the generator and the seed (a zone's K and its first animals)
    now: () => weatherNow() / DAY_LENGTH_SECONDS,
    get gen() {
      return world ? world.worldGen : null;
    },
    get seed() {
      return world ? world.seed : 0;
    },
    /** @type {PlayerState|null} */
    player: null,
    /** @type {string|null} */
    heldKey: null,
    get threats() {
      return zombies.list;
    },
    getBiome: (q, r) => world.getBiome(q, r),
    isLoadedCell: (q, r) => world.hasChunkAtCell(q, r),
    groundHeight: (q, r) => world.terrainHeightAt(q, r),
    isNaturalGround: (q, y, r) => world.isNaturalGround(q, y, r),
    // v0.14 (§76 fauna): fish appear in the generated streams (false everywhere in a world without them)
    streamAt: (q, r) => {
      const gen = /** @type {{ streamAt?: (q: number, r: number) => boolean }} */ (world.worldGen);
      return typeof gen.streamAt === 'function' ? gen.streamAt(q, r) : false;
    },
    // §100: what the player could see now (the camera of the last frame): no fish is made or removed there
    inView: (x, y, z) => pointInView(renderer.three.camera, x, y, z),
    // §100: the wind here and now: an animal downwind of the player smells them from farther
    get wind() {
      return windNow();
    },
  };
  /** v0.14 (§76 fauna): a fish is in the water, not among the bodies that push, carry and are blown about. */
  const isBodyAnimal = (a) => !(/** @type {*} */ (SPECIES[a.kind]).water);
  // The Hollow Watcher (CONTRACTS §40): a rare sighting, never saved; the per-world switch and the night of its last
  // natural sighting are (startLoading restores both).
  const watcher = new Watcher();
  let savedWatcherSwitch = 0;
  /** watcher.lastNight as last saved: a new sighting autosaves, so a reload cannot bring a second one that night */
  let savedWatcherNight = /** @type {number|null} */ (null);
  /** World view for watcher.update / summon (refreshWatcherWorld fills the player, view, clock and fog every frame). */
  const watcherWorld = {
    getBlock: pigWorld.getBlock,
    isLoadedCell: (q, r) => world.hasChunkAtCell(q, r),
    groundHeight: (q, r) => world.terrainHeightAt(q, r),
    isNaturalGround: (q, y, r) => world.isNaturalGround(q, y, r),
    hasEdit: (q, y, r) => world.hasEdit(q, y, r),
    occupied: (q, y, r) => pigs.list.some((b) => playerIntersectsBlock(b, q, y, r)) || zombies.list.some((b) => playerIntersectsBlock(b, q, y, r)),
    /** @type {PlayerState|null} */
    player: null,
    /** @type {[number, number, number]} */
    eye: [0, 0, 0],
    /** @type {[number, number, number]} */
    look: [0, 0, -1],
    yaw: 0,
    time: 0,
    day: 1,
    fogFar: 0,
    /** the camera's vertical FOV (degrees) and width / height: a sighting must start on screen (§40.1.2) */
    fov: FOV,
    viewFov: FOV,
    aspect: 16 / 9,
    /** @type {[number, number]|null} */
    spawn: null,
  };
  /**
   * World view handed to blackHoles.update, activate and respawnPoint (used once a world exists). Eats are lazy writes
   * (CONTRACTS §9.2); `place` writes a charge's hole (v0.10, §54).
   */
  const blackHoleWorld = makeBlackHoleWorld(() => /** @type {World} */ (world));

  // ---- Circuits, kegs and black holes v2 (v0.10, CONTRACTS §50–§58) ------------------------------------------------
  /** The configured parts: outlives worlds (replaceAll on every load), like the rune store. */
  const circuitStore = new CircuitStore();
  /** @type {Circuits|null} the world's circuit engine, created in startLoading */
  let circuits = null;
  /** Eaten blocks and swallowed mobs spiralling into their hole (§2.6–§2.7). */
  const infall = new Infall();
  /** What the `blackholes` command reaches (commands.js BlackHoleCommands): the tracker, and §109.7's memory read-out. */
  const blackHoleCommands = {
    get enabled() {
      return blackHoles.enabled;
    },
    setEnabled: (on) => blackHoles.setEnabled(on),
    status: () => blackHoles.status(),
    list: (x, y, z) => blackHoles.list(x, y, z),
    memoryOf(x, y, z) {
      const hole = blackHoles.nearest(x, y, z);
      if (!hole) return [];
      const lines = [`(${hole.q}, ${hole.y}, ${hole.r}) · ${massText(hole.mass)} · ${hole.memory.describe(8)}`];
      // the tesseract's day hyperplanes that hold anything (axis 2: the day, mod 16)
      const days = [];
      for (let d = 0; d < 16; d++) {
        const n = hole.memory.hyperplane(2, d);
        if (n > 0) days.push(`day ${d}: ${n}`);
      }
      if (days.length > 0) lines.push(`its tesseract holds ${hole.memory.size} cells of 65536 · by day (mod 16) — ${days.join(', ')}`);
      return lines;
    },
  };
  /** @type {[number, number, number]} scratch for daylightAt */
  const sunTmp = [0, 0, 0];
  /** The CircuitHooks (§6.6): the live world, block physics and black holes through getters. */
  const circuitHooks = makeCircuitHooks({
    world: () => /** @type {World} */ (world),
    physics: () => blockPhysics,
    blackHoles,
    blackHoleWorld,
    daylight: () => daylightAt(time, sunTmp),
    now: () => now(),
    sound: (name, x, y, z, v) => playCircuitSound(name, x, y, z, v),
    particles: (kind, x, y, z, n, o) => particles.emit(kind, x, y, z, n, o),
    say: (text) => logLine(text),
  });
  /** the session's pocket wavelength (§4.6): the last transmitter configured, sent from or targeted; not saved */
  let pocketChannel = 1;
  /** part keys whose tip was said this session (§4.13: the first placement of each) */
  const tipsShown = new Set();
  /** ?scene= (§6.7): the named cells of the last scene built, and a charge waiting to be set off */
  /** @type {Record<string, [number, number, number]>|null} */
  let sceneNamed = null;
  /** @type {{ q: number, y: number, r: number, at: number }|null} */
  let sceneCharge = null;
  /**
   * §104 ?scene=zombies|crowd|watcher|phantom: figures staged ahead of the player for screenshots — drawn only (handed to
   * their renderers each frame), in no list of mobs: they never move, strike or vanish.
   * @type {Array<*>|null}
   */
  let sceneZombies = null;
  /** @type {*} */
  let sceneWatcher = null;
  /** @type {*} */
  let scenePhantom = null;
  /**
   * §69.1 ?scene=animals|animal-variants|animal-close: the creatures held where they were put, every frame (a screenshot aid)
   * @type {Array<{ body: *, x: number, y: number, z: number, yaw: number, fields: Record<string, *> }>|null}
   */
  let sceneHold = null;
  /** the screen flash (§2.4.6, hud.flashStep) and its colour */
  const flashState = createFlashState();
  /** @type {'white'|'void'} */
  let flashKind = 'white';
  /** @type {{ level: number }|null} this frame's screen-flash trigger */
  let flashTrigger = null;
  /** right-click on a control (§4.9) */
  const controlLatch = new ControlLatch();
  /** @type {[number, number, number]|null} the Push Button or Relay a held R key keeps pressed */
  let rHeldCell = null;
  /** fxTime the keg / charge explanation was last said (§3.3: at most once per KEG_EXPLAIN_GAP_S) */
  let kegExplainAt = -Infinity;
  /** @type {string|null} the part the device panel shows ("q,y,r"), null when closed */
  let deviceKey = null;
  let deviceRefreshAccum = 0;
  /** versions as last saved (autosave) */
  let savedPartsVersion = 0;
  let savedCircuitSwitch = 0;
  let savedBlackHoleSwitch = 0;
  /** blackHoles.stateVersion at the last save (§109.8: a merger, a charge, a being swallowed) */
  let savedHoleState = 0;
  /** the wiring as last built: the circuits' geometryVersion and burnVersion, when (fxTime), and the eye it was built around */
  const geoBuilt = { geometry: -1, burn: -1, at: -Infinity };
  const geoEye = [NaN, NaN, NaN];
  /** @type {import('./circuitGeometry.js').WireGeometry} reused by wireSegments */
  const geoTmp = { seg: { data: new Float32Array(0), count: 0 }, knob: { data: new Float32Array(0), count: 0 } };
  /** @type {import('./types.js').OverlayItem[]} reused by circuits.overlays */
  const overlayTmp = [];
  /** @type {import('./types.js').VortexView[]} reused by blackHoles.vortexViews */
  const vortexViewsTmp = [];
  /** §110: the Portal Generators and their wormholes */
  const portals = new Portals();
  /** @type {import('./portals.js').Mouth[]} reused by portals.mouths */
  const mouthsTmp = [];
  /** portals.version at the last save */
  let savedPortalsVersion = 0;
  let savedVehiclesVersion = 0;
  /** @type {import('./portals.js').Transit} reused by portals.transit */
  const portalTransit = { x: 0, y: 0, z: 0, n: [0, 1, 0], from: '', to: '' };
  /** A mouth's squared distance from the player (the nearest are drawn). */
  const mouthDistance2 = (m) => (m.x - player.x) ** 2 + (m.y - player.y) ** 2 + (m.z - player.z) ** 2;
  /** §110.5: a generator's supply, as the circuits last found it (no circuits, or circuits off: no power). */
  const portalPowered = (g) => !!circuits && circuits.loadPowered(g.q, g.y, g.r);
  /** §110.3: can a mouth's far place be looked at yet — is the world there loaded and meshed? */
  const farPlaceReady = (m) => !!world && world.viewReadyAt(m.tx, m.tz, 1);
  /** @type {number[][]} §110.3: the far places the world is kept loaded round (World.setAnchors), reused */
  const portalAnchors = [];
  let portalAnchorCount = 0;
  /** @type {import('./types.js').BlackHoleEvent[]} reused by blackHoles.drainEvents */
  const bhEvents = [];
  /** per vortex (hole key): fractional streaming particles owed (§2.4.5) */
  const vortexAcc = new Map();
  /** the moving blocks fallingRenderer draws: block physics' items, then the charge copies, then the infall (a pooled list) */
  /** @type {{ id: number, x: number, y: number, z: number, rx: number, ry: number, rz: number, scale: number }[]} */
  const movingItems = [];
  let movingCount = 0;
  /** blockphysics' positional push (`push(id, x, y, z, rx, ry, rz, scale)`) into movingItems */
  const pushMoving = (id, x, y, z, rx = 0, ry = 0, rz = 0, scale = 1) => {
    let it = movingItems[movingCount];
    if (!it) movingItems[movingCount] = it = { id: 0, x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0, scale: 1 };
    it.id = id;
    it.x = x;
    it.y = y;
    it.z = z;
    it.rx = rx;
    it.ry = ry;
    it.rz = rz;
    it.scale = scale;
    movingCount++;
  };
  /** @type {[number, number, number]} the eye this frame (vortexRenderer.sync) */
  const viewEye = [0, 0, 0];
  const bhFlash = { x: 0, y: 0, z: 0, intensity: 0, color: 0 };
  const camFx = { fov: 0, sx: 0, sy: 0, sz: 0 };
  /** scratch: the mobs pigRenderer / zombieRenderer draw (the live ones plus the infall ghosts) */
  const pigDraw = /** @type {*[]} */ ([]);
  const animalDraw = /** @type {*[]} */ ([]);
  const zombieDraw = /** @type {*[]} */ ([]);
  /** what the control latch (right-click on a control, §4.9) operates and holds */
  /** leftMouseStep's view of main (Creative): the target under the crosshair as the frame began */
  const leftEnv = {
    snuffs: () => isBurningKeg(hit),
    act: () => {
      avatarSwing(); // §91: every press and repeat swings the arm, as a hand does
      breakTargeted();
    },
  };
  const latchEnv = {
    isControl: (id) => !!circuits && isControl(id),
    operate: (h) => {
      avatarSwing(); // §91
      operateControl(h);
    },
    hold: (h) => {
      if (circuits) circuits.hold(h.q, h.y, h.r);
    },
    place: () => placeSelected(),
  };
  /** the rKeyStep environment (refreshed on every press) */
  const rKeyEnv = { circuits: /** @type {Circuits|null} */ (null), pocketSelected: false };

  // Block physics (CONTRACTS §33–§38): one BlockPhysics per world, created in startLoading.
  /** @type {BlockPhysics|null} */
  let blockPhysics = null;
  /** the loading world was saved before v0.8: say OLD_WORLD_PHYSICS_NOTE once it is playable */
  let physicsNotePending = false;
  let savedSwitchVersion = 0;
  /** @type {{ target: *, distance: number }|null} lit barrel under the crosshair (closer than `hit` / a pig) */
  let litTarget = null;
  /** @type {import('./types.js').PlayerState[]} scratch for PhysicsHooks.bodies */
  const physicsBodies = [];
  /** @type {Map<string, number>} physics sound name → fxTime it last played (throttle) */
  const physicsSoundAt = new Map();
  /** loudest squeal of the pigs knocked during this frame's physics step (0 = none); played once after it */
  let knockSqueal = 0;
  /** loudest physics 'break:<group>' of this frame's physics step (volume 0 = none); played once after it */
  let breakVolume = 0;
  let breakGroup = '';
  /** loudest knock-out / burn-out of the zombies gone this frame (0 = none); one playZombieDown after the physics step */
  let zombieDownVolume = 0;
  const flash = { x: 0, y: 0, z: 0, intensity: 0 };
  /** @type {[number, number, number]} camera shake offset this frame */
  const shake = [0, 0, 0];
  /** @type {import('./blockphysics.js').PhysicsHooks} */
  const physicsHooks = {
    say: (text) => logLine(text),
    areaJobsActive: () => !!runner && runner.hasActiveJobs(),
    bodies: () => {
      physicsBodies.length = 0;
      if (player) physicsBodies.push(player);
      if (world) for (const pig of pigs.list) if (world.hasChunkAt(pig.x, pig.z)) physicsBodies.push(pig);
      if (world) for (const a of animals.list) if (isBodyAnimal(a) && world.hasChunkAt(a.x, a.z)) physicsBodies.push(a);
      if (world) for (const zb of zombies.list) if (world.hasChunkAt(zb.x, zb.z)) physicsBodies.push(zb);
      return physicsBodies;
    },
    player: () => player,
    sound: (name, x, y, z, volume) => playPhysicsSound(name, x, y, z, volume),
    particles: (kind, x, y, z, count, opts) => particles.emit(kind, x, y, z, count, opts),
    knock: (body, vx, vy, vz, fromX, fromZ) => {
      // Survival (§2.4): the hook runs inside the blast, so it only records the hardest knock on the player; main turns it
      // into 'blast' or 'log' damage after blockPhysics.step (never a death from inside a hook).
      if (body === player) pendingKnock = Math.max(pendingKnock, Math.hypot(vx, vy, vz) || 0);
      // A zombie near a blast is knocked out (§39); weaker knocks fling it (zombies.knock adds the velocity itself).
      const zb = /** @type {import('./zombies.js').Zombie} */ (body);
      if (body !== player && zombies.list.includes(zb)) {
        if (zombies.knock(zb, vx, vy, vz) === 'ko') zombieGone(zb, 'ko');
        return;
      }
      // A pig flashes, flees and squeals, but gets the same push as every other body (no pigs.hit kick on top); one
      // squeal per frame, the loudest, played after the step (a blast through a herd took every voice from the boom).
      if (body !== player && pigs.list.includes(body)) {
        if (pigs.hit(body, fromX, fromZ, false)) {
          const d = Math.hypot(body.x - player.x, body.y - player.y, body.z - player.z);
          if (d < 16) knockSqueal = Math.max(knockSqueal, 1 - d / 16);
        }
      }
      body.vx += vx;
      body.vy += vy;
      body.vz += vz;
      body.onGround = false;
    },
    lifted: (body, cells) => {
      // Survival (§2.4 crush): a landing block lifted the body inside blockPhysics.step, so unstickPlayer would never
      // see it; record the player's lift and hurt after the step (never a death from inside a hook).
      if (body === player) pendingCrush += cells;
    },
    // v0.10 (DESIGN-circuits §3.6): undo restores kegs, fuses and charges last and never where they would catch at once.
    ...physicsCircuitHooks(() => circuits),
  };
  /** @type {RuneRunner|null} */
  let runner = null;
  /** @type {import('./commands.js').CommandContext|null} */
  let ctx = null;
  /** @type {string|null} rune key open in the editor */
  let editorKey = null;
  let savedRunesVersion = 0;

  let autosaveAccum = 0;
  let savedEditVersion = 0;
  let savedX = NaN;
  let savedY = NaN;
  let savedZ = NaN;

  let smokeStarted = false;
  let disposed = false;
  let rafId = 0;

  const sky = createSkyState();

  // ---- Survival state (v0.9, §9.5; one of each per session, re-loaded from every save) ------------------
  const survival = new Survival();
  const pack = new Pack();
  const containers = new Containers();
  /** v0.10 (§60): drops flying to the player, and items thrown, dropped or lying on the ground */
  const loose = new LooseItems();
  const fireSlots = new FireSlots();
  const regrowth = new Regrowth();
  /** §80: the planted seeds and sprouts, and the spreading of the wild plants (its counts are for the debug handle) */
  const growth = new Growth();
  const spread = new Spread();
  /** §83: the water cycle — pools dry in the sun and fill in the rain (its counts are for the debug handle) */
  const waterCycle = new WaterCycle();
  /** §85: the drawn springs, the wells and the rain barrels with room: what brings their water back */
  const refill = new Refill();
  /**
   * §83: the weather the water cycle reads. A STAND-IN until the weather is wired in: it never rains and the air is as
   * dry as in the dry season, so pools only dry and are used up. The real weather goes HERE: `rain(q, r)` is how hard it
   * rains over a column (0..1, 0 dry), `dryness()` a factor on drying (about 1 in the dry season, about 0.3 in the rains).
   * @type {import('./waterBodies.js').WaterEnv}
   */
  // The weather the water cycle lives in (§83 env, §84 weather): the rain on a column (0 without the real weather:
  // Creative) and how dry the season is (1 the dry season, 0.3 the rains). Looked up afresh, so a new world's weather
  // is used as soon as the world is.
  const waterEnv = {
    rain: (q, r) => (world && weatherOn() ? theWeather().rainAt(weatherNow(), /** @type {World} */ (world).getBiome(q, r)) : 0),
    dryness: () => (world && weatherOn() ? seasonOf(day + time).dryness : 1),
  };
  const tapped = new Tapped();
  const craftQueue = new CraftQueue();
  /** hold LMB to dig (§6.1) */
  const digState = new DigState();
  /** hold RMB to eat, drink, bandage or wear (§4.5) */
  const useState = new UseState();
  /** hold R to tap a birch or relight a fire pit (§4.2, §4.4) */
  const holdState = new UseState();
  /** @type {Record<string, any>} the last crafting.findStations result (refreshed every CLIMATE_SAMPLE_S) */
  let stations = { hand: true };
  let stationsVersion = 0;
  /** @type {ReturnType<typeof sampleClimate>|null} what the climate saw at the last sample */
  let climateSample = null;
  let climateAccum = 0;
  /** true around a Survival break: released container and fire-spot stacks go into the pack (§5.6) */
  let releaseToPack = false;
  /** @type {string|null} the cause of a death to run at the next checkpoint (§2.5) */
  let pendingDeath = null;
  /** the hardest knock on the player during this frame's physics step, |Δv| (§2.4) */
  let pendingKnock = 0;
  /** whole cells landing blocks lifted the player during this frame's physics step (§2.4 crush) */
  let pendingCrush = 0;
  /** @type {{ mode: 'creative'|'survival' }|null} a queued switch (§1.1) */
  let pendingModeSwitch = null;
  /** @type {RaycastHit|null} the second ray that stops at water (§4.2), Survival with a dry eye only */
  let waterHit = null;
  /** dig feedback: the cell being dug, its progress 0..1, and whether the pack was too full to take its drops */
  let digHit = /** @type {RaycastHit|null} */ (null);
  let digProgress = 0;
  let digAdvanced = false;
  /** §99: the tier of the tool doing the dig's work (harvest.workTier: 0 the hand), for the body's drain */
  let digWorkTier = 0;
  let digPackFull = false;
  /** @type {number|null} the action ring's RMB / R-hold progress */
  let useProgress = null;
  let holdProgress = null;
  let attackHeld = 0;
  let rRepeat = 0;
  /** fxTime throttles */
  let gulpAt = -Infinity;
  let scorchAt = -Infinity;
  let hurtSoundAt = -Infinity;
  let leftBehindAt = -Infinity;
  let spoilLineAt = -Infinity;
  let sizzleAt = -Infinity;
  /** seconds toward the next once-a-second survival work (regrowth, spoilage) */
  let survivalSecond = 0;
  /** §80: the crop hint last worked out (cropHintText): its cell and block, when (fxTime), and the text */
  let cropHintKey = '';
  let cropHintAt = -Infinity;
  let cropHint = /** @type {string|null} */ (null);
  /** blast or log damage was dealt this frame (no crush damage on top, §2.4) */
  let knockHurtThisFrame = false;
  /** a game.teleport happened since the last unstick check (no crush damage, §2.4) */
  let teleportFrame = false;
  /** @type {string|null} a short-lived target hint ("needs solid ground", "Pack full", …) and when it ends (fxTime) */
  let flashHint = null;
  let flashHintUntil = 0;
  /** @type {{text: string, error: boolean}|null} the pack screen's own feedback line (packSay) and when it ends (fxTime) */
  let packMessage = null;
  let packMessageUntil = 0;
  let packMessageSeq = 0;
  /** the loading world began a survival state (its intro lines are said once it is playable) */
  let survivalBegun = false;
  /** the loading world was just upgraded to generation 2 (UPGRADED_NOTE once playable) */
  let upgradeNotePending = false;
  /** versions as last saved (autosave) */
  let savedSurvivalSwitch = 0;
  let savedPackVersion = 0;
  let savedContainersVersion = 0;
  let savedFiresVersion = 0;
  /** the Pack & Making screen's session (inventory.slotClick), its open container and tab */
  /** @type {{ pack: Pack, cursor: ItemStack|null, container: (ItemStack|null)[]|null }} */
  const packSession = { pack, cursor: null, container: null };
  /** @type {{ q: number, y: number, r: number, entry: any }|null} */
  let packContainer = null;
  let packTab = 'all';
  let packViewKey = '';
  /** `?mode=` as given (the smoke test's optional survival step reads it after params.mode is used up) */
  const urlMode = params.mode ?? null;
  /** scratch */
  const supportScratch = /** @type {number[][]} */ ([]);
  const supportIds = /** @type {number[]} */ ([]);
  const feetCell = /** @type {[number, number, number]} */ ([0, 0, 0]);
  const peekBlockFn = (q, y, r) => world.peekBlock(q, y, r);
  const isLoadedCellFn = (q, r) => !!world && world.hasChunkAtCell(q, r);
  const isBurningFn = (q, y, r) => world.getBlock(q, y, r) === BLOCK.CAMPFIRE;
  const fireSpotKindFn = (key) => (isSkewerFood(key) ? 'skewer' : isCentrePot(key) ? 'centre' : null);
  const spotsViewFn = (fire) => (fireSlots.size > 0 ? fireSlots.view(fire.q, fire.y, fire.r) : null);
  /** the reused interactKind context (§9.4) */
  const interactCtx = {
    hit: /** @type {RaycastHit|null} */ (null),
    waterHit: /** @type {RaycastHit|null} */ (null),
    headInWater: false,
    selectedKey: /** @type {string|null} */ (null),
    pack,
    fireView: (q, y, r) => fireSlots.view(q, y, r),
    fireSpotKind: fireSpotKindFn,
    tappedToday: (q, y, r) => !tapped.canTap(`${q},${y},${r}`, day),
    salty: (q, r) => isSaltyBiome(world.getBiome(q, r)),
    waterQuality: (q, y, r) => waterQualityOf(q, y, r), // §76 water: fresh, salt or tainted
    waterDepth: (q, y, r) => waterDepthOf(q, y, r), // §83: full, low or shallow
    stationNear: (station) => !!stations[station], // findStations within STATION_RANGE of the feet (§7.2)
    // v0.10 (DESIGN-circuits §4.9, §8.3): parts with an R action of their own join the hit steps, the pocket key the
    // selected-item steps.
    partR: (id) => !!circuits && circuits.enabled && hasRAction(id),
    getBlock: (q, y, r) => world.getBlock(q, y, r), // §80: the planting step looks at the soil and the cell above it
  };
  /** the reused SurvivalEnv (§9.4) */
  const survivalEnv = {
    player: /** @type {PlayerState|null} */ (null),
    softFactor: 1,
    breaking: false,
    workTier: 0, // §99
    buried: false,
    climate: /** @type {*} */ (null),
    heat: 0,
    nearFire: false,
    insulation: 0,
    sunShade: 0,
    rain: 0,
    /** @type {import('./sleep.js').SleepSpot|null} §87 */
    sleep: null,
    time: 0,
    random: Math.random,
  };
  /** the reused HUD vitals view (§9.8) */
  const vitalsView = { health: 0, satiation: 0, hydration: 0, temp: 0, felt: 0, breath: 0, labels: /** @type {string[]} */ ([]), target: 37 };

  // ---- Sleep (CONTRACTS §87) ----------------------------------------------------------------------------------------
  // Everything here is this section's own. The rest of main calls: stepSleep (the top of stepPlaying: lying down or
  // asleep, the world's own step is off and game time runs in one-second ticks through stepSurvival), sleepFrame
  // (renderFrame: the stage lines, yawns, the figure, the nods, the HUD), sleepOn (R on a sleep spot), sleepSpotHint (its
  // target hint), sleepBlockChanged (onBlockChanged), sleepNote (stepSurvival: the body's events), digFactorNow and
  // strikeFactorNow (Weak), resetSleep and disposeSleep. Tiredness is the body's (`survival.vitals.fatigue`, saved with
  // the other vitals); nothing else here is saved: a sleep ends when the world is left.

  /** The debug handle's sleepHere looks this many cells round the player for a sleep spot. */
  const SLEEP_HERE_CELLS = 4;
  /** A sleep spot's `secure here` / `not secure` is worked out again this often while it stays under the crosshair (s). */
  const SECURE_HINT_S = 1;
  /** The stage lines stay this long (ms). */
  const STAGE_LINE_MS = 12000;
  /** The waking sound's volume. */
  const WAKE_VOLUME = 0.8;

  const sleep = new Sleep();
  const tiredFx = new TiredFx();
  /** The secure answer of the spot being slept on, and of the one under the crosshair. */
  const sleepWatch = new SecureWatch();
  const hintWatch = new SecureWatch();
  const sleepFx = {
    /** a key or a click asked the sleeper to wake */
    wakeAsked: false,
    /** health fell during the game second being ticked */
    hurt: false,
    /** @type {number|null} the stage of tiredness last told (null: not known: a load, Creative, dead) */
    stage: /** @type {number|null} */ (null),
    /** how dark the view is from sleep, 0..1 */
    dark: 0,
    hintAt: -Infinity,
    /** the whole hours awake the HUD shows, and the view made from them */
    hours: -1,
    view: /** @type {import('./hud.js').TirednessView|null} */ (null),
  };
  /** How sleep.js's secureAt reads this world: the blocks, and where the zombies module lets a zombie come up. */
  const secureEnv = {
    getBlock: (q, y, r) => world.getBlock(q, y, r),
    spawnY: (q, r) => zombies.spawnHeightAt(zombieWorld, q, r),
    groundHeight: (q, r) => world.terrainHeightAt(q, r),
  };
  /** @type {import('./sleep.js').TiredView} */
  const tiredView = {
    stage: 0, awake: false, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, spooky: true,
    standAt: (q, r) => phantomStandAt(world.getBlock, q, r, player.y),
  };
  /** @type {import('./sleep.js').SleepHooks} */
  const sleepHooks = { second: sleepSecond, hour: sleepHour, now };

  /** The game is being played: no menu, no screen over it (the pause menu's clicks and keys wake nobody). */
  const playingNow = () => /** @type {string} */ (state) === STATE.PLAYING;
  /** A key (not Esc, which pauses as usual; not a key held down) or a click wakes the sleeper. */
  const onSleepKey = (/** @type {KeyboardEvent} */ e) => {
    if (sleep.active && playingNow() && !e.repeat && e.code !== 'Escape') sleepFx.wakeAsked = true;
  };
  const onSleepClick = () => {
    if (sleep.active && playingNow()) sleepFx.wakeAsked = true;
  };
  doc.addEventListener('keydown', onSleepKey, true);
  doc.addEventListener('mousedown', onSleepClick, true);

  /** Weak (§87): digging at vitals.WEAK_DIG of its speed, strikes at vitals.WEAK_STRIKE of their power; 1 otherwise. */
  const digFactorNow = () => (survival.active ? digFactorOf(survival.vitals) : 1);
  const strikeFactorNow = () => (survival.active ? strikeFactorOf(survival.vitals) : 1);

  /** stepSurvival's report of the body's step: any damage wakes a sleeper. @param {{ damage: number }} ev */
  function sleepNote(ev) {
    if (ev.damage > 0) sleepFx.hurt = true;
  }

  /** onBlockChanged: a block near a watched sleep spot may have opened or closed the place. */
  function sleepBlockChanged(q, y, r) {
    sleepWatch.blockChanged(q, y, r);
    hintWatch.blockChanged(q, y, r);
  }

  /**
   * R on the sleep spot in cell (q, y, r) (and the debug handle's sleepHere). It becomes the waking place, as a Sleeping
   * Hide always did; then, unless sleep.sleepRefusal says why not, the player is put on it and lies down.
   * @returns {boolean|string} true when lying down now, else the reason (false: no sleep spot there, or not in Survival)
   */
  function sleepOn(q, y, r) {
    const spot = world && player && survival.active && !sleep.active ? spotOf(world.getBlock(q, y, r)) : null;
    if (!spot) return false;
    const sp = survival.spawn;
    if (!sp || sp[0] !== q || sp[1] !== y || sp[2] !== r) {
      survival.spawn = [q, y, r];
      logLine(`You will wake at this ${spot.name}.`);
    }
    const no = sleepRefusal({
      vitals: survival.vitals, inWater: Boolean(player.inWater), riding: Boolean(riding), x: player.x, y: player.y, z: player.z,
      zombies: zombies.list,
    });
    if (no) {
      showHint(no, 2.5);
      audio.playClick();
      return no;
    }
    // Onto the spot (on top of a solid one), when there is room for a body there.
    const [hx, hz] = hexToWorld(q, r);
    const fy = findFreeY(world.getBlock, hx, hz, isSolid(world.getBlock(q, y, r)) ? y + 1 : y, 1);
    if (fy !== null) game.teleport(hx, fy, hz);
    resetSurvivalInput();
    sleepWatch.watch(q, y, r);
    sleepWatch.touch();
    sleepWatch.get(secureEnv); // worked out once now; again when a block changes near it, and before each hour's roll
    sleep.lie(spot, [q, y, r]);
    sleepFx.wakeAsked = false;
    controls.setEnabled(false);
    return true;
  }

  /** The debug handle: lie down on the sleep spot under the crosshair, else on the nearest within SLEEP_HERE_CELLS. */
  function sleepHere() {
    if (!world || !player) return false;
    if (hit && spotOf(hit.blockId)) return sleepOn(hit.q, hit.y, hit.r);
    const [pq, pr] = worldToHex(player.x, player.z);
    const py = Math.floor(player.y + 1e-3);
    /** @type {[number, number, number]|null} */
    let best = null;
    let bestD = Infinity;
    for (let dq = -SLEEP_HERE_CELLS; dq <= SLEEP_HERE_CELLS; dq++) {
      for (let dr = -SLEEP_HERE_CELLS; dr <= SLEEP_HERE_CELLS; dr++) {
        for (let dy = -2; dy <= 2; dy++) {
          const d = hexLength(dq, dr) + Math.abs(dy);
          if (d < bestD && d <= SLEEP_HERE_CELLS && spotOf(world.getBlock(pq + dq, py + dy, pr + dr))) {
            best = [pq + dq, py + dy, pr + dr];
            bestD = d;
          }
        }
      }
    }
    return best ? sleepOn(best[0], best[1], best[2]) : 'no sleep spot within reach';
  }

  /** `Sleeping Hide · R: sleep · secure here` / `… · not secure: open to the outside` (nothing more where no zombie comes). */
  function sleepSpotHint(act) {
    const { q, y, r } = act;
    if (!survival.active || !zombies.enabled || q === undefined || y === undefined || r === undefined) return act.hint ?? null;
    hintWatch.watch(q, y, r);
    if (!(fxTime - sleepFx.hintAt < SECURE_HINT_S)) {
      sleepFx.hintAt = fxTime;
      hintWatch.touch(); // a light may have gone out with no block changing
    }
    return `${act.hint} · ${secureWords(hintWatch.get(secureEnv))}`;
  }

  /**
   * One game second of sleep (sleep.js's `second` hook): the clock and the day counter, then stepSurvival(1): the body on
   * the sleep spot's numbers (`env.sleep`) and every once-a-second system of Survival, with the fires' fuel. The player's
   * physics, the animals, the zombies, block physics and the circuits are not stepped: they stand still while you sleep.
   * @returns {import('./sleep.js').SleepSecond}
   */
  function sleepSecond() {
    if (params.time == null) {
      const nt = advanceTime(time, 1);
      if (nt < time) day++;
      time = nt;
    }
    sleepFx.hurt = false;
    stepSurvival(1, false);
    const v = survival.vitals;
    return {
      hurt: sleepFx.hurt, died: pendingDeath !== null || !survival.active, satiation: v.satiation, hydration: v.hydration,
      fatigue: v.fatigue, isDay: isDayTime(time),
    };
  }

  /**
   * A whole game hour was slept (sleep.js's `hour` hook): the night may come. Whether the place is secure is worked out
   * again first (a fire may have burnt out); the light is the block light where the sleeper lies.
   * @returns {boolean} zombies came up: the sleeper wakes
   */
  function sleepHour() {
    zombieWorld.player = player;
    zombieWorld.isDay = isDayTime(time);
    sleepWatch.touch();
    const res = sleepWatch.get(secureEnv);
    const [q, r] = worldToHex(player.x, player.z);
    const light = standLight(zombieWorld.blockLight, q, Math.floor(player.y + 0.01), r);
    if (!rollNightAttack({ isDay: zombieWorld.isDay, secure: !!res && res.secure, zombiesOn: zombies.enabled, light }, Math.random)) return false;
    return placeNightAttack(zombies, zombieWorld, player.x, player.z, Math.random).length > 0;
  }

  /** The sleep is over (sleep.js has already let go of it, or does now): the controls come back, and the waking line. */
  function endSleep(reason) {
    if (sleep.active) sleep.wake(reason);
    sleepWatch.clear();
    sleepFx.wakeAsked = false;
    if (playingNow() && !survival.dead) controls.setEnabled(true);
    if (reason === 'died' || reason === 'stopped' || !survival.active) return;
    sleepFx.stage = fatigueStage(survival.vitals); // the waking line says the state: no stage line on top of it
    if (reason === 'attack') logLine(SLEEP_LINES.attack);
    logLine(wakeLine(sleep.lastHours, survival.vitals, reason));
    audio.playRecipe('wakeSoft', WAKE_VOLUME);
  }

  /**
   * The top of stepPlaying. Lying down or asleep, nothing of the world's own step runs: sleep.step fades the view, then
   * ticks game seconds (sleepSecond) inside its frame budget; then the death checkpoint, streaming and the autosave.
   * @returns {boolean} this frame was the sleep's (stepPlaying does nothing more)
   */
  function stepSleep(dt) {
    if (!sleep.active) return false;
    if (!survival.active) {
      endSleep('stopped'); // a mode switch, a death from outside
      return false;
    }
    if (controls.enabled) controls.setEnabled(false); // (a resume from the pause menu switched them back on)
    if (sleepFx.wakeAsked) {
      endSleep('asked');
      return true;
    }
    const res = sleep.step(dt, sleepHooks);
    if (res.woke) endSleep(res.woke);
    if (checkDeath()) return true; // §2.5 checkpoint
    world.update(player.x, player.z);
    updateHit();
    autosaveTick(dt);
    return true;
  }

  /** The debug handle's sleepStep: `hours` game hours of sleep at once. */
  function sleepStepHours(hours) {
    if (!world || !player || !sleep.active || !survival.active || !Number.isFinite(hours)) return null;
    const res = sleep.advance(Math.max(0, hours) * 60, sleepHooks);
    if (res.woke) endSleep(res.woke);
    return { hours: res.ticks / 60, woke: res.woke };
  }

  /**
   * Once a frame (renderFrame): the log line of a stage of tiredness entered (or cleared) while awake; yawns, sounds
   * with nothing there, the figure and the nods (TiredFx); the HUD's tiredness reading; the dark of sleep and the
   * sleeper's lines; the blur of tired eyes.
   * @param {number} dt @param {boolean} live  the simulation stepped this frame @param {number} eyeY
   */
  function sleepFrame(dt, live, eyeY) {
    const SV = survival.inSurvival;
    const alive = survival.active;
    const v = survival.vitals;
    const stage = alive ? fatigueStage(v) : 0;
    if (!alive) {
      sleepFx.stage = null;
    } else if (!sleep.active && live) {
      const line = stageNews(sleepFx.stage, stage);
      if (line) logLine(line, false, STAGE_LINE_MS);
      sleepFx.stage = stage;
    }
    const tv = tiredView;
    tv.stage = stage;
    tv.awake = alive && !sleep.active;
    tv.x = player.x;
    tv.y = eyeY;
    tv.z = player.z;
    tv.yaw = controls.yaw;
    tv.pitch = controls.pitch;
    tv.spooky = zombies.enabled; // a world with its zombies switched off hears no groan and sees no figure
    const fx = tiredFx.step(live ? dt : 0, tv, Math.random);
    for (const [name, volume] of fx.sounds) audio.playRecipe(name, volume);
    phantomRenderer.sync(tv.awake ? tiredFx.figure : null);
    if (scenePhantom) phantomRenderer.sync(scenePhantom); // §104 ?scene=phantom
    if (SV) {
      const hours = Math.floor(v.fatigue + 1e-6);
      if (hours !== sleepFx.hours || !sleepFx.view) {
        sleepFx.hours = hours;
        sleepFx.view = { ...tirednessView(v.fatigue), marks: TIRED_BAR_MARKS };
      }
      hud.setTiredness(sleepFx.view);
    } else {
      hud.setTiredness(null);
    }
    sleepFx.dark = alive ? sleepDark(sleepFx.dark, sleep.active, dt) : 0;
    hud.setSleepView({
      dark: Math.max(sleepFx.dark, tv.awake ? tiredFx.dark : 0),
      blur: tv.awake ? blurPx(stage, fxTime) : 0,
      line: sleep.active ? sleepingLine(sleep.hours) : null,
      sub: sleep.active ? SLEEP_LINES.wakeKey : null,
    });
  }

  /** A world is left or loaded: nobody sleeps, nothing is seen, the stage is not known. */
  function resetSleep() {
    sleep.reset();
    tiredFx.reset();
    sleepWatch.clear();
    hintWatch.clear();
    sleepFx.wakeAsked = false;
    sleepFx.hurt = false;
    sleepFx.stage = null;
    sleepFx.dark = 0;
    sleepFx.hintAt = -Infinity;
    if (phantomRenderer) phantomRenderer.sync(null);
    if (hud) hud.setSleepView(null);
  }

  /** dispose(): the listeners and the figure's meshes go. */
  function disposeSleep() {
    doc.removeEventListener('keydown', onSleepKey, true);
    doc.removeEventListener('mousedown', onSleepClick, true);
    phantomRenderer.dispose();
  }

  // ---- helpers --------------------------------------------------------------------------------------

  /** Live raycast from the eye along the look direction (allocation-free apart from the hit object). */
  function updateHit() {
    if (!world || !player) {
      hit = null;
      brickHit = null;
      waterHit = null;
      pigTarget = null;
      animalTarget = null;
      zombieTarget = null;
      return;
    }
    const yaw = controls.yaw;
    const pitch = controls.pitch;
    const cp = Math.cos(pitch);
    const dx = -Math.sin(yaw) * cp;
    const dy = Math.sin(pitch);
    const dz = -Math.cos(yaw) * cp;
    const eyeY = player.y + getEyeHeight(player);
    // With WATER selected the ray also stops on water sources, so left-click can take one away (§35) — but not while
    // the eye is in water itself (the ray would stop at once and nothing in front could be reached).
    const [eq, er] = worldToHex(player.x, player.z);
    const eyeWet = isWater(world.getBlock(eq, Math.floor(eyeY), er));
    const SV = survival.inSurvival;
    // (Creative only: in Survival the hotbar holds pack stacks and water is never a block to take.)
    const isHit = !SV && hotbar[selected] === BLOCK.WATER && !eyeWet ? hitTargetOrWaterSource : undefined;
    hit = raycastHex(world.getBlock, player.x, eyeY, player.z, dx, dy, dz, REACH, isHit);
    aimRay.x = player.x;
    aimRay.y = eyeY;
    aimRay.z = player.z;
    aimRay.dx = dx;
    aimRay.dy = dy;
    aimRay.dz = dz;
    // §93: a brick nearer than the hex takes the crosshair.
    brickHit = world.bricks.chunks.size > 0 ? raycastBricks(world.bricks.getBlock, player.x, eyeY, player.z, dx, dy, dz, REACH) : null;
    if (brickHit && hit && hit.distance <= brickHit.distance) brickHit = null;
    if (brickHit) hit = null;
    // Survival (§4.2): a second ray that stops at water, for R (drink, fill) and the water hint; LMB / RMB keep using `hit`,
    // so water is never dug or placed against and the highlight never outlines it. Only a water cell is kept.
    waterHit = null;
    if (SV && !eyeWet) {
      const w = raycastHex(world.getBlock, player.x, eyeY, player.z, dx, dy, dz, REACH, hitTargetOrWater);
      if (w && isWater(w.blockId)) waterHit = w;
      if (waterHit && brickHit && brickHit.distance < waterHit.distance) waterHit = null; // §93: a brick wall hides the water
    }
    // A pig in front of the targeted block takes the crosshair (and hides the block highlight).
    // v0.16: a mob is looked for as far as the longest weapon reaches; whether THIS hand reaches it is strikeInReach's business
    const aimDist = hit ? hit.distance : brickHit ? brickHit.distance : MOB_SIGHT; // §93: a brick hides what is behind it
    pigTarget = pigs.size > 0 ? pigs.raycast(player.x, eyeY, player.z, dx, dy, dz, aimDist) : null;
    if (pigTarget) {
      hit = null;
      brickHit = null;
    }
    // §69: so does an animal (the nearer of the two wins).
    animalTarget = animals.size > 0
      ? animals.raycast(player.x, eyeY, player.z, dx, dy, dz, pigTarget ? pigTarget.distance : aimDist) : null;
    if (animalTarget) {
      hit = null;
      brickHit = null;
      pigTarget = null;
    }
    // A zombie in front of them takes the crosshair from them (§39).
    const mobReach = animalTarget ? animalTarget.distance : pigTarget ? pigTarget.distance : aimDist;
    zombieTarget = zombies.size > 0 ? zombies.raycast(player.x, eyeY, player.z, dx, dy, dz, mobReach) : null;
    if (zombieTarget) {
      hit = null;
      brickHit = null;
      pigTarget = null;
      animalTarget = null;
    }
    // §111: a vehicle in front of them, within arm's reach
    const vehicleHit = vehicleControl.riding() || vehicleControl.vehicles.list.length === 0 ? null
      : vehicleControl.vehicles.raycast(player.x, eyeY, player.z, dx, dy, dz, Math.min(REACH, zombieTarget ? zombieTarget.distance : mobReach));
    vehicleControl.setTarget(vehicleHit);
    if (vehicleHit) {
      hit = null;
      brickHit = null;
      pigTarget = null;
      animalTarget = null;
      zombieTarget = null;
      waterHit = null;
    }
    // A lit barrel in front of all of them takes it from them (left-click puts it out).
    const reach = vehicleHit ? vehicleHit.distance : zombieTarget ? zombieTarget.distance : mobReach;
    litTarget = blockPhysics ? blockPhysics.explosions.raycast(player.x, eyeY, player.z, dx, dy, dz, reach) : null;
    if (litTarget) {
      vehicleControl.setTarget(null);
      hit = null;
      brickHit = null;
      pigTarget = null;
      animalTarget = null;
      zombieTarget = null;
    }
    // A mob or a lit barrel nearer than the water takes R from it too.
    // (v0.14: not a fish — you still drink from, and fill a pot at, the water it swims in.)
    if (waterHit && (litTarget || zombieTarget || pigTarget || (animalTarget && isBodyAnimal(animalTarget.animal)))) waterHit = null;
    // §4.6: looking at a Spark Transmitter tunes the pocket key to it.
    if (hit && hit.blockId === BLOCK.SPARK_TRANSMITTER && circuits) {
      const st = circuitStore.get(`${hit.q},${hit.y},${hit.r}`);
      if (st && Number.isInteger(st.ch)) pocketChannel = /** @type {number} */ (st.ch);
    }
  }

  function selectSlot(i) {
    if (!Number.isInteger(i) || i < 0 || i >= HOTBAR_SIZE) return;
    if (vehicleControl.riding()) { // §111: aboard, the number keys (and a tablet's hotbar taps) change seats
      vehicleControl.seat(i);
      return;
    }
    selected = i;
    hud.setSelected(i);
    // §4.6: a Spark Transmitter in the hand is the pocket key.
    if (pocketSelected()) {
      hud.showBlockToast(`Pocket key · ${wavelengthOf(pocketChannel)} m · R key: send`);
      return;
    }
    if (survival.inSurvival) {
      const s = pack.slots[i];
      if (s) hud.showBlockToast(itemName(s.k));
      return;
    }
    const id = hotbar[i];
    if (id !== BLOCK.AIR) hud.showBlockToast(pickName(id));
  }

  /** @returns {boolean} the selected slot holds a Spark Transmitter (the pocket key, §4.6) */
  function pocketSelected() {
    if (survival.inSurvival) return selectedKey() === 'spark_transmitter';
    return hotbar[selected] === BLOCK.SPARK_TRANSMITTER;
  }

  /** Put `id` in `slot`, redraw the hotbar and toast the name. */
  function assignSlot(slot, id) {
    hotbar[slot] = id;
    hud.setHotbar(hotbar, selected);
    hud.showBlockToast(pickName(id));
  }

  /** Console + HUD chat log line (command results, script errors, `say`). */
  function logLine(text, isError = false, ms = undefined) {
    consoleUI.log(text, isError);
    hud.addChatLine(text, isError, ms);
  }

  /**
   * World.onBlockChange: keep the rune store, black holes, campfires, circuits, the device panel, the survival trackers and
   * block physics in step with the world, in that order (DESIGN-circuits §6.6). Bookkeeping only: nothing here writes a
   * block (CONTRACTS pitfall 34).
   */
  function onBlockChanged(q, y, r, prev, next) {
    blackHoles.onBlockChange(q, y, r, prev, next);
    portals.onBlockChange(q, y, r, prev, next); // §110: a generator placed or taken away
    campfires.onBlockChange(q, y, r, prev, next);
    pennants.onBlockChange(q, y, r, prev, next); // §101
    if (next === BLOCK.RUNE_BLOCK && prev !== BLOCK.RUNE_BLOCK) {
      runeStore.ensure(q, y, r);
    } else if (prev === BLOCK.RUNE_BLOCK && next !== BLOCK.RUNE_BLOCK) {
      const key = runeKey(q, y, r);
      if (runner) runner.cancel(key);
      runeStore.delete(key);
      if (state === STATE.EDITOR && editorKey === key) closeEditor();
    }
    if (circuits) circuits.onBlockChange(q, y, r, prev, next);
    // The panel's part is gone (a blast, a vortex, a setblock): close it (§4.10).
    if (state === STATE.DEVICE && panelCellChanged(deviceKey, q, y, r, prev, next)) closeDevicePanel();
    // Survival (§5.6, §4.4, §6.5): containers and fire spots release their stacks when their cell changes (into the pack
    // only when the player broke it in Survival, else they are lost; a burn-out or a relight keeps the spots), and picked
    // bushes are tracked for regrowth. In every mode, so a Creative edit never leaves a stale entry behind.
    const releasedItems = containers.onBlockChange(q, y, r, prev, next);
    const releasedSpots = fireSlots.onBlockChange(q, y, r, prev, next);
    regrowth.onBlockChange(q, y, r, prev, next);
    growth.onBlockChange(q, y, r, prev, next); // §80: a planted seed or a sprout is tracked, anything else forgotten
    sleepBlockChanged(q, y, r); // §87: whether a watched sleep spot is secure is worked out again
    refill.onBlockChange(q, y, r, prev, next); // §85: a drawn spring, a well, a rain barrel with room
    waterCycle.onBlockChange(q, y, r, prev, next); // §89: an aquifer set or taken away by a command
    if (releaseToPack && (releasedItems.length > 0 || releasedSpots.length > 0)) {
      flyFromCell([...releasedItems, ...releasedSpots], q, y, r);
    }
    // Last, so physics triggers see the trackers already updated.
    if (blockPhysics) blockPhysics.onBlockChange(q, y, r, prev, next);
    // On a server every change made here is the player's intent (the world's own life is off here); a brick's shadow is
    // derived from the bricks on both ends.
    if (net && !applyingServer && !isBrickShadow(next) && !isBrickShadow(prev)) net.sendSet(q, y, r, next);
  }

  /**
   * PhysicsHooks.sound: distance falloff from the player (BOOM_SOUND_RANGE for 'boom', PHYSICS_SOUND_RANGE otherwise),
   * per-name throttles, 'break:<group>' → the frame's loudest break (one playBreak after the physics step, with the falloff
   * volume — a collapsing camp or a campfire fill broke up to 256 fires in one tick, each a full-volume sound), other
   * names → audio['play' + Name] when it exists.
   */
  function playPhysicsSound(name, x, y, z, volume = 1) {
    if (!player || typeof name !== 'string' || !Number.isFinite(x + y + z)) return;
    const range = name === 'boom' ? BOOM_SOUND_RANGE : PHYSICS_SOUND_RANGE;
    const d = Math.hypot(x - player.x, y - (player.y + 1), z - player.z);
    if (!(d < range)) return;
    const gap = PHYSICS_SOUND_GAP_S[name];
    if (gap !== undefined) {
      const last = physicsSoundAt.get(name);
      if (last !== undefined && fxTime - last < gap) return;
      physicsSoundAt.set(name, fxTime);
    }
    const v = (Number.isFinite(volume) ? Math.max(0, Math.min(1, volume)) : 1) * (1 - d / range);
    if (name.startsWith('break:')) {
      if (v > breakVolume) {
        breakVolume = v;
        breakGroup = name.slice(6);
      }
      return;
    }
    const method = PHYSICS_SOUND_METHODS[name];
    const fn = method ? audio[method] : undefined;
    if (typeof fn === 'function') fn(v);
  }

  /**
   * A circuit or black-hole sound (circuitSounds recipes, §2.11, §4.12) with the physics sounds' distance falloff: 96 units
   * for the charge's crack and implosion, 24 for the rest. `fuseHiss` has no recipe: it is audio.playHiss.
   */
  function playCircuitSound(name, x, y, z, volume = 1) {
    if (!player || typeof name !== 'string' || !Number.isFinite(x + y + z)) return;
    const range = name === 'bhFlash' || name === 'bhImplode' ? BOOM_SOUND_RANGE : PHYSICS_SOUND_RANGE;
    const d = Math.hypot(x - player.x, y - (player.y + 1), z - player.z);
    if (!(d < range)) return;
    const v = (Number.isFinite(volume) ? Math.max(0, Math.min(1, volume)) : 1) * (1 - d / range);
    if (name === 'fuseHiss') audio.playHiss(v);
    else audio.playRecipe(name, v);
  }

  /** A block change made BY THE PLAYER (break / place): physics treats its removals as player-caused (priority seeds). */
  function playerSetBlock(q, y, r, id) {
    if (!blockPhysics) return world.setBlock(q, y, r, id);
    return blockPhysics.asPlayer(() => world.setBlock(q, y, r, id));
  }

  /** @returns {import('./menus.js').PhysicsMenuState|null} what the pause menu shows */
  function physicsMenuState() {
    return physicsMenuStateFor(blockPhysics, survival.inSurvival); // §1.5: Undo is off in Survival
  }

  /** The CommandContext handed to the executor (CONTRACTS §26.3); built once the player exists. */
  function buildCommandContext() {
    /** @type {import('./commands.js').CommandContext} */
    const c = {
      world,
      player,
      controls,
      getTime: () => time,
      setTime: (t) => {
        time = wrapTime(t);
      },
      addTime: (gameSeconds) => {
        const nt = time + gameSeconds / GAME_SECONDS_PER_DAY;
        if (nt >= 1) day += Math.floor(nt);
        time = wrapTime(nt);
      },
      get timeFrozen() {
        return params.time != null;
      },
      /** The wind here and now (DESIGN-hunting §3; the debug handle, the stalking and the weather's drawing). */
      get wind() {
        return windNow();
      },
      get hotbar() {
        return hotbar;
      },
      get selected() {
        return selected;
      },
      setHotbarSlot: (slot, id) => assignSlot(slot, id),
      say: (text) => logLine(text),
      teleport: (x, y, z) => game.teleport(x, y, z),
      setFlying: (on) => {
        player.flying = !!on;
        player.vy = 0;
      },
      runes: runeStore,
      pigs,
      zombies,
      watcher,
      get watcherWorld() {
        return refreshWatcherWorld();
      },
      get physics() {
        return blockPhysics ?? undefined;
      },
      runner: /** @type {*} */ (null),
      rune: null,
      running: null,
      get seed() {
        return world.seed;
      },
      survival: survivalCommands,
      // v0.10 (DESIGN-circuits §6.5): switch / timer / radio / volts / circuits / ignite, and blackholes.
      get circuits() {
        return circuits ?? undefined;
      },
      blackHoles: blackHoleCommands,
      hands: { act: (kind, n) => handAction(kind, n) }, // v0.10 (§60): drop / throw
      // §103: zoom — the glass kept up until zoom off, Esc or a menu
      spyglass: { carried: () => spyglassCarried(), lock: (z) => spyglass.lock(z), unlock: () => spyglass.unlock() },
      animals, // §69: summon cow|sheep|horse|wolf (v0.14: and deer, stag, rabbit, pheasant, turkey, bear, fish)
      loose: { despawnNear: (x, y, z, radius) => loose.despawnNear(x, y, z, radius, looseDespawned) }, // §63: despawn
    };
    return c;
  }

  /** CommandContext.survival (§9.7): the commands see the live state; a mode switch is queued, `vitals health 0` deferred. */
  /** @type {import('./commands.js').SurvivalCommands} */
  const survivalCommands = {
    get mode() {
      return survival.mode;
    },
    get hasState() {
      return survival.hasState;
    },
    setMode: (m) => commandSetMode(m),
    vitals: () => (survival.hasState ? { ...survival.vitals, labels: survival.status.labels } : null),
    setVital: (name, v) => {
      const ok = survival.setVital(name, v);
      // Health 0 never kills inside the command: the death waits for the next checkpoint (§2.5, pitfall 31).
      if (ok && name === 'health' && !(survival.vitals.health > 0) && survival.active) pendingDeath ??= 'command';
      return ok;
    },
    restoreVitals: () => {
      survival.restoreVitals();
    },
    packAdd: (key, n) => consolePackAdd(pack, key, n),
    packClear: () => consolePackClear(pack),
    packList: () => packListText(pack),
  };

  /** `mode <m>` from the console (§9.7): queued like the pause menu's switch; the console closes when it is applied. */
  function commandSetMode(m) {
    if (survival.dead) return { ok: false, message: 'not while the death screen is up' };
    if (m === survival.mode && !pendingModeSwitch) return { ok: true, message: `already ${m}` };
    requestMode(m);
    if (m === 'survival' && world && world.gen < 2) return { ok: true, message: 'adding survival resources to this world: reloading…' };
    return { ok: true, message: `${m} (saved with this world)` };
  }

  /**
   * The R key (§4.9, rKeyStep): the targeted part's own action, else a rune block runs (with the Interact trigger), else the
   * pocket key sends, else a keg or a charge explains how it is set off. Kegs never light on the R key any more (§3.1).
   */
  function interactTarget() {
    const h = hit;
    rKeyEnv.circuits = circuits;
    rKeyEnv.pocketSelected = pocketSelected();
    const step = rKeyStep(h, rKeyEnv);
    if (!step) return;
    if (step.kind === 'part') {
      const pr = /** @type {{ kind: 'part', res: { ok: boolean, message?: string, channel?: number } }} */ (step);
      afterPartAction(/** @type {RaycastHit} */ (h), pr.res);
      return;
    }
    if (step.kind === 'pocket') {
      pocketSend();
      return;
    }
    if (step.kind === 'explain') {
      explainKeg(/** @type {RaycastHit} */ (h).blockId);
      return;
    }
    runRuneAt(/** @type {RaycastHit} */ (h));
  }

  /** The R key ran a part's action: its message, the pocket wavelength of a transmitter, and the held-R cell (§4.9). */
  function afterPartAction(h, res) {
    if (res.message) logLine(res.message, !res.ok);
    if (Number.isInteger(res.channel)) pocketChannel = /** @type {number} */ (res.channel);
    // A held R key keeps a Push Button pressed (and a Relay's armature pushed) while the crosshair stays on it.
    rHeldCell = res.ok && (h.blockId === BLOCK.PUSH_BUTTON || h.blockId === BLOCK.RELAY) ? [h.q, h.y, h.r] : null;
  }

  /** Right-click on a control (the control latch, §4.9): operate it; a transmitter sets the pocket wavelength. */
  function operateControl(h) {
    if (!circuits) return;
    const res = circuits.interact(h.q, h.y, h.r, 'use');
    if (!res) return;
    if (res.message) logLine(res.message, !res.ok);
    if (Number.isInteger(res.channel)) pocketChannel = /** @type {number} */ (res.channel);
  }

  /** The pocket key (§4.6): send on the session's wavelength from the player. */
  function pocketSend() {
    if (!circuits || !player) return;
    const res = circuits.pocketSend(pocketChannel, player.x, player.y + 1, player.z);
    logLine(res.message, !res.ok);
    if (res.ok) playCircuitSound('sparkZap', player.x, player.y + 1, player.z, 0.5);
  }

  /** The R key on a keg or a charge (§3.3): how it is really set off, at most once per KEG_EXPLAIN_GAP_S. */
  function explainKeg(id) {
    const line = explainLine(id, kegExplainAt, fxTime);
    if (line === null) return;
    kegExplainAt = fxTime;
    logLine(line);
  }

  /** R on a rune block: run it when it has the Interact trigger (as before v0.10). */
  function runRuneAt(h) {
    if (!runner) return;
    if (net) {
      logLine('Rune blocks do not run on a server yet');
      return;
    }
    const rune = runeStore.ensure(h.q, h.y, h.r);
    if (rune && !rune.enabled) {
      logLine('this rune block is disabled — Shift+R to edit it');
      return;
    }
    if (rune && !rune.interact) {
      logLine('this rune block has no Interact trigger — Shift+R to edit it');
      return;
    }
    const res = runner.trigger(runeKey(h.q, h.y, h.r), SOURCE.INTERACT);
    if (!res.ok) logLine(res.reason || 'could not run', true);
  }

  /** Shift+R: the device panel of a part (§4.10), or a rune block's editor. */
  function editTarget() {
    const h = hit;
    if (!h) return;
    if (h.blockId === BLOCK.RUNE_BLOCK) {
      openEditorFor(h.q, h.y, h.r);
      return;
    }
    if (circuits && isPart(h.blockId)) openDevicePanel(h.q, h.y, h.r);
  }

  // ---- the device panel (§4.10, CONTRACTS §57) -------------------------------------------------------------------

  /**
   * Open the device panel on the part at (q, y, r). The state is set before unlock() (pitfall 24); Creative freezes the
   * world under it, Survival keeps it running with the controls disabled.
   */
  function openDevicePanel(q, y, r) {
    if (state !== STATE.PLAYING || !circuits) return;
    const view = circuits.panelView(q, y, r, !survival.inSurvival);
    if (!view) return;
    deviceKey = view.key;
    setState(STATE.DEVICE);
    controls.setEnabled(false);
    controls.unlock();
    leftHold.held = 0;
    placeHeld = 0;
    controlLatch.release();
    rHeldCell = null;
    resetSurvivalInput();
    deviceRefreshAccum = 0;
    if (view.k === 'spark_transmitter' && Number.isInteger(view.fields.ch)) pocketChannel = /** @type {number} */ (view.fields.ch);
    devicePanel.open(view);
  }

  /**
   * Close the panel (Done, Esc, Enter, the Shift+R key, or its part is gone) and go back to playing; die() passes
   * `resume` false (the death state follows). Outside STATE.DEVICE a panel still showing is only closed: it must never be
   * left up with its key capture swallowing the game's keys.
   * @param {boolean} [resume]
   */
  function closeDevicePanel(resume = true) {
    const inDevice = state === STATE.DEVICE;
    deviceKey = null;
    if (devicePanel.isOpen()) devicePanel.close();
    if (inDevice && resume) enterPlayingFromModal();
  }

  /** @returns {[number, number, number]|null} the panel's cell */
  function deviceCell(key) {
    return typeof key === 'string' ? parsePartKey(key) : null;
  }

  /** Redraw the panel from the engine. */
  function refreshDevicePanel() {
    if (state !== STATE.DEVICE || !circuits || deviceKey === null) return;
    const c = deviceCell(deviceKey);
    if (!c) return;
    const view = circuits.panelView(c[0], c[1], c[2], !survival.inSurvival);
    if (view) devicePanel.refresh(view);
    else closeDevicePanel();
  }

  /** devicePanel.onChange: a setting, through circuits.applySettings (validated), then a refresh. */
  function devicePanelChange(key, partial) {
    const c = deviceCell(key);
    if (!c || !circuits || state !== STATE.DEVICE) return;
    const st = circuits.applySettings(c[0], c[1], c[2], partial);
    // (null for a part that is gone: the panel flushes its label as it closes)
    if (!st && circuits.panelView(c[0], c[1], c[2], true)) hud.showSaveToast('too many configured devices in this world', true);
    else if (st && st.k === 'spark_transmitter' && Number.isInteger(st.ch)) pocketChannel = /** @type {number} */ (st.ch);
    refreshDevicePanel();
  }

  /** devicePanel.onAction: Start / Stop a timer, Send, Tap, Refill (Creative). */
  function devicePanelAction(key, action) {
    const c = deviceCell(key);
    if (!c || !circuits || state !== STATE.DEVICE) return;
    const [q, y, r] = c;
    /** @type {{ ok: boolean, message?: string }|null} */
    let res = null;
    if (action === 'start' || action === 'stop') res = circuits.timerAt(q, y, r, action);
    else if (action === 'send') {
      const st = circuitStore.get(key);
      const ch = st && Number.isInteger(st.ch) ? /** @type {number} */ (st.ch) : 1;
      const [x, z] = hexToWorld(q, r);
      res = circuits.radio(ch, x, y + 0.5, z);
      pocketChannel = ch;
    } else if (action === 'tap') res = circuits.interact(q, y, r, 'r');
    else if (action === 'refill' && !survival.inSurvival) res = { ok: circuits.refill(q, y, r), message: '' };
    if (res && res.message) logLine(res.message, !res.ok);
    audio.playClick();
    refreshDevicePanel();
  }

  function openEditorFor(q, y, r) {
    openEditor(runeStore.ensure(q, y, r));
  }

  /**
   * Text under the crosshair (§6.6 targetHintText, both modes): a lit keg entity, a zombie, a circuit part, a keg, a black
   * hole, a rune (Survival: §9.5's hints first).
   */
  function targetHintText() {
    if (flashHint !== null) {
      if (fxTime < flashHintUntil) return flashHint;
      flashHint = null;
    }
    if (survival.inSurvival) return survivalHintText();
    if (litTarget) return 'lit keg · left-click: put it out';
    if (zombieTarget) return strikeInReach(zombieTarget) ? 'Zombie · click: hit it' : tooFarHint('Zombie');
    // §5.5: Creative breaking is instant, so a cell holding survival items is protected (and says why).
    if (hit && isProtectedCell(hit)) return HINT.protectedCell;
    return vehicleHintText() ?? blockHintText() ?? drawHintText() ?? glassHintText() ?? gunHintText(); // §111 a vehicle; §100: thrown by holding Place; §103 the glass; §110.6 the gun
  }

  /** §111: the vehicle under the crosshair, and what the thing in hand does to it. */
  function vehicleHintText() {
    return vehicleControl.hintText();
  }

  /** The circuit part, Powder Keg, Black Hole and Rune Block hints (both modes, §4.9, §3.3). */
  function blockHintText() {
    const h = hit;
    if (h && h.blockId === BLOCK.POWDER_KEG) {
      const on = !!blockPhysics && blockPhysics.isEnabled('explosions');
      return kegHintText(on, on && blockPhysics.explosions.isBurning(h.q, h.y, h.r));
    }
    if (h && h.blockId === BLOCK.PORTAL_GENERATOR) {
      // §110: its supply as the circuits read it (§110.5), then what its wormhole is doing
      const supply = circuits ? circuits.hintFor(h.q, h.y, h.r) : null;
      const doing = portals.describe(h.q, h.y, h.r);
      if (supply || doing) return [supply || 'Portal Generator', doing].filter(Boolean).join(' · ');
    }
    if (h && circuits && isPart(h.blockId)) {
      const text = circuits.hintFor(h.q, h.y, h.r);
      if (text) return text;
    }
    if (h && h.blockId === BLOCK.BLACK_HOLE) {
      // §109: its mass, its charge once a seed has gone in, and the one thing that ends it
      const [hx, hz] = hexToWorld(h.q, h.r);
      const hole = blackHoles.nearest(hx, h.y + 0.5, hz, 2);
      if (!hole) return 'Black Hole · keep well away';
      const charged = hole.charge > 0 ? ` · charge ${Math.round(Math.min(1, (hole.charge * BLACK_HOLE_SEED_MASS_T) / hole.mass) * 100)} %` : '';
      return hole.phase === PHASE.EVAPORATE
        ? `Black Hole · ${massText(hole.mass)} · evaporating`
        : `Black Hole · ${massText(hole.mass)}${charged} · keep well away · only a Hawking Seed ends it`;
    }
    if (!h || h.blockId !== BLOCK.RUNE_BLOCK) return null;
    const rune = runeStore.get(runeKey(h.q, h.y, h.r));
    const label = rune && rune.label ? `${rune.label} · ` : '';
    if (rune && !rune.enabled) return `${label}rune block (disabled) · Shift+R edit`;
    const canRun = !rune || rune.interact;
    return `${label}${canRun ? 'R run · ' : ''}Shift+R edit${canRun ? '' : ' (no Interact trigger)'}`;
  }

  /** @returns {boolean} the hit is a Powder Keg burning in place (a left-click snuffs it, §3.2) */
  function isBurningKeg(h) {
    return snuffsKeg(h, blockPhysics ? blockPhysics.explosions : null);
  }

  /** Pinch out the fuse of the keg burning in place under the crosshair and keep the keg (§3.2). @returns {boolean} */
  function snuffTargetedKeg() {
    const h = hit;
    if (!isBurningKeg(h) || !blockPhysics) return false;
    const done = blockPhysics.explosions.snuff(h.q, h.y, h.r);
    updateHit();
    return done;
  }

  /** Break rule (§23). @returns {boolean} */
  function breakTargeted() {
    if (!world || !player) return false;
    if (isBurningKeg(hit)) return snuffTargetedKeg();
    if (litTarget) {
      const snuffed = blockPhysics ? blockPhysics.explosions.snuff(litTarget.target) : false;
      updateHit();
      return snuffed;
    }
    // v0.16: a mob farther than the hand reaches takes the crosshair but not the blow
    if ((zombieTarget && !strikeInReach(zombieTarget)) || (pigTarget && !strikeInReach(pigTarget)) || (animalTarget && !strikeInReach(animalTarget))) return false;
    if (zombieTarget) {
      hitZombie(zombieTarget.zombie, strikeKind('zombie', creativeTool()).power); // §98: by the weapon in hand
      updateHit();
      return true;
    }
    if (pigTarget) {
      if (pigs.hit(pigTarget.pig, player.x, player.z)) audio.playSqueal();
      return true;
    }
    if (animalTarget) {
      // Creative never wounds: a shove, and a wild one runs.
      if (animals.wound(animalTarget.animal, 0, player.x, player.z)) animalVoice(animalTarget.animal, 1);
      return true;
    }
    if (brickHit) return breakBrick(brickHit); // §93
    const h = hit;
    // A water source is not breakable, but with WATER selected left-click takes it away (the flow drains by itself).
    const takeWater = h && isWaterSource(h.blockId) && hotbar[selected] === BLOCK.WATER; // (a tainted source too: §76)
    if (!h || (!isBreakable(h.blockId) && !takeWater)) return false;
    // §5.5: a basket or belongings holding items, or a fire whose spots hold anything, are kept safe from Creative.
    if (isProtectedCell(h)) {
      showHint(HINT.protectedCell);
      return false;
    }
    if (!playerSetBlock(h.q, h.y, h.r, BLOCK.AIR)) return false;
    audio.playBreak(getBlockDef(h.blockId).soundGroup);
    ghostFromCell(h.blockId, h.q, h.y, h.r); // §60: Creative shows the block flying to the player, nothing more
    updateHit();
    return true;
  }

  /**
   * §98: Place with an item in Creative's hand: a rock or a spear is thrown (as G throws it; Creative never runs out);
   * anything else does nothing here (R still feeds, shears, … through heldItemKey).
   * @param {string} key @returns {boolean} something happened
   */
  function useCreativeItem(key) {
    if (throwOf(key).power <= 0) return false;
    const res = handAction('throw', 1);
    if (res.ok) avatarSwing(); // §91
    return res.ok;
  }

  /** §98: the tool in Creative's hand (a sword strikes a zombie harder than a bare hand), or null. */
  function creativeTool() {
    const key = pickItemKey(hotbar[selected]);
    const def = key ? getItem(key) : null;
    return def && def.tool ? def.tool : null;
  }

  /** §5.5: a WICKER_BASKET / REMAINS cell holding items, or a CAMPFIRE / FIRE_PIT whose spots hold anything. */
  function isProtectedCell(h) {
    const id = h.blockId;
    if (id === BLOCK.WICKER_BASKET || id === BLOCK.REMAINS) return containers.hasItems(h.q, h.y, h.r);
    if (id === BLOCK.CAMPFIRE || id === BLOCK.FIRE_PIT) return fireSlots.hasItems(h.q, h.y, h.r);
    return false;
  }

  /** Place rule (§23). @returns {boolean} */
  function placeSelected() {
    if (!world || !player) return false;
    const id = hotbar[selected];
    if (typeof id === 'string') return useCreativeItem(id); // §98: an item in hand is used, not placed
    if (!isPlaceable(id)) return false;
    // §93: a building material is only ever a brick (both modes): it goes on the brick lattice.
    if (isBrickMaterial(id)) {
      const target = brickTarget();
      return target !== null && placeBrickAt(id, target);
    }
    const cell = placeTarget();
    if (!cell || !placeBlockAt(id, cell)) return false;
    // A freshly placed rune block opens its editor right away (the onBlockChange hook created its entry).
    if (id === BLOCK.RUNE_BLOCK && state === STATE.PLAYING) openEditorFor(cell[0], cell[1], cell[2]);
    partPlaced(id, cell);
    return true;
  }

  /**
   * After a part is placed (§6.6 step 5, both modes): a part with an input face takes the face the player looks toward, and
   * the first placement this session of each part says its tip (§4.13).
   */
  function partPlaced(id, cell) {
    if (!circuits || !isPart(id)) return;
    const def = /** @type {import('./types.js').PartDef} */ (partOf(id));
    if (def.input) {
      // The face back at the player, unless a battery stands there (it would feed nothing): then a free face round from it.
      const face = circuits.placementInputFace(cell[0], cell[1], cell[2], inputFaceFromYaw(controls.yaw));
      circuits.setInputFace(cell[0], cell[1], cell[2], face);
    }
    if (tipsShown.has(def.key)) return;
    tipsShown.add(def.key);
    const tip = partTip(id);
    if (tip) logLine(`Tip — ${tip}`, false, INTRO_LINE_MS);
  }

  /** The cell a placement would fill: across the targeted face, in height range and replaceable; else null. */
  function placeTarget() {
    const h = hit;
    if (!h && brickHit && brickHit.face >= 0) {
      // §93: a hex placed against a brick face fills the hex just outside it (refused if that hex is brickwork).
      const b = brickHit;
      const [tq, tr] = worldToHex(b.px + b.nx * 0.01, b.pz + b.nz * 0.01);
      const ty = Math.floor(b.py + b.ny * 0.01);
      if (!inHeightRange(ty) || !isReplaceable(world.getBlock(tq, ty, tr))) return null;
      return [tq, ty, tr];
    }
    if (!h || h.face < 0) return null;
    const [tq, ty, tr] = faceNeighbor(h.q, h.y, h.r, h.face);
    if (!inHeightRange(ty)) return null;
    if (!isReplaceable(world.getBlock(tq, ty, tr))) return null;
    return [tq, ty, tr];
  }

  /**
   * Place block `id` at `cell` (from placeTarget) under §23's rules: never inside the player (solid, black hole, campfire),
   * never entombing a pig or a zombie, never dousing a campfire. Plays the place sound. @returns {boolean}
   */
  function placeBlockAt(id, cell) {
    const [tq, ty, tr] = cell;
    // A campfire is not solid, but placing one inside yourself would scorch you on the spot. (A black hole is no longer
    // placeable, §2.9; a Collapsar Charge is solid, so the solid rule covers it.)
    if ((isSolid(id) || id === BLOCK.CAMPFIRE) && playerIntersectsBlock(player, tq, ty, tr)) return false;
    if (isSolid(id) && pigs.list.some((pig) => playerIntersectsBlock(pig, tq, ty, tr))) return false; // no entombing pigs
    if (isSolid(id) && animals.list.some((a) => playerIntersectsBlock(a, tq, ty, tr))) return false; // … or animals
    if (isSolid(id) && zombies.list.some((zb) => playerIntersectsBlock(zb, tq, ty, tr))) return false; // … nor zombies
    // A campfire never goes into or under water, and water never goes on a campfire (§32).
    if (wouldDouseCampfire(world.getBlock, id, tq, ty, tr)) {
      if (fxTime - lastDouseLineAt > 2) {
        lastDouseLineAt = fxTime;
        logLine('Water would put the campfire out.');
      }
      return false;
    }
    if (!playerSetBlock(tq, ty, tr, id)) return false;
    audio.playPlace(getBlockDef(id).soundGroup);
    avatarSwing(); // §91
    updateHit();
    return true;
  }

  // ---- §93 bricks -------------------------------------------------------------------------------------

  /**
   * The brick a building placement would fill, or null: across the targeted brick face, or the brick just outside the
   * targeted hex face. A brick that would cut into terrain is raised one layer when the hex face was a side (a brick laid
   * against a slope sits on the higher ground), else refused (§93.5). Shows why when it refuses.
   * @returns {[number, number, number]|null}
   */
  function brickTarget() {
    let i;
    let y;
    let n;
    let side = false;
    if (brickHit) {
      if (brickHit.face < 0) return null;
      const d = BRICK_FACE_DIRS[brickHit.face];
      i = brickHit.i + d[0];
      y = brickHit.y + d[1];
      n = brickHit.n + d[2];
    } else if (hit && hit.face >= 0) {
      const t = hit.distance;
      const px = aimRay.x + aimRay.dx * t + hit.nx * 0.01;
      const py = aimRay.y + aimRay.dy * t + hit.ny * 0.01;
      const pz = aimRay.z + aimRay.dz * t + hit.nz * 0.01;
      [i, n] = worldToBrick(px, pz);
      y = Math.floor(py);
      side = hit.ny === 0;
    } else {
      return null;
    }
    let why = world.brickBlocker(i, y, n);
    if (why === 'blocked' && side && world.brickBlocker(i, y + 1, n) === null) {
      y += 1;
      why = null;
    }
    if (why !== null) {
      if (why === 'blocked') showHint('Bricks need clear ground: dig it out first');
      return null;
    }
    return [i, y, n];
  }

  /**
   * Lay brick `id` at `cell` (from brickTarget): never inside the player or a mob. Plays the place sound. @returns {boolean}
   */
  function placeBrickAt(id, cell) {
    const [i, y, n] = cell;
    const inside = (b) => cylinderIntersectsBrick(b.x, b.y, b.z, bodyRadius(b), bodyHeight(b), i, y, n);
    if (isSolid(id)) {
      if (inside(player)) return false;
      if (pigs.list.some(inside) || animals.list.some(inside) || zombies.list.some(inside)) return false;
    }
    const ok = blockPhysics ? blockPhysics.asPlayer(() => world.setBrick(i, y, n, id)) : world.setBrick(i, y, n, id);
    if (!ok) return false;
    if (net) net.sendBrick(i, y, n, id);
    audio.playPlace(getBlockDef(id).soundGroup);
    avatarSwing(); // §91
    updateHit();
    return true;
  }

  /** Creative: take a brick away at once. @returns {boolean} */
  function breakBrick(b) {
    const ok = blockPhysics ? blockPhysics.asPlayer(() => world.setBrick(b.i, b.y, b.n, BLOCK.AIR)) : world.setBrick(b.i, b.y, b.n, BLOCK.AIR);
    if (!ok) return false;
    if (net) net.sendBrick(b.i, b.y, b.n, BLOCK.AIR);
    audio.playBreak(getBlockDef(b.blockId).soundGroup);
    updateHit();
    return true;
  }

  /**
   * The dig target of a brick hit: DigState compares q, y, r and id, so the column is keyed apart from every hex. It stands
   * in for a hex hit where digging takes one (`brick` tells them apart).
   * @returns {*}
   */
  function brickDigTarget(b) {
    return { q: `brick:${b.i}`, y: b.y, r: b.n, blockId: b.blockId, brick: b };
  }

  /** Pick rule (middle mouse): select the slot holding the block, else assign it to the selected slot. */
  function pickTargeted() {
    const h = hit ?? brickHit; // §93: a brick picks its material
    if (!h || !isPlaceable(h.blockId)) return false;
    const i = hotbar.indexOf(h.blockId);
    if (i >= 0) selectSlot(i);
    else assignSlot(selected, h.blockId);
    audio.playClick();
    return true;
  }

  // ---- Survival: small helpers (§49) ----------------------------------------------------------------

  /** A short-lived target hint (refusals: "needs solid ground", "Pack full", …). */
  function showHint(text, seconds = 1.6) {
    flashHint = text;
    flashHintUntil = fxTime + seconds;
  }

  /** @returns {ItemStack|null} the selected pack stack */
  function selectedStack() {
    return pack.slots[selected] ?? null;
  }

  /** @returns {string|null} */
  function selectedKey() {
    const s = pack.slots[selected];
    return s ? s.k : null;
  }

  /** @returns {import('./types.js').ToolDef|null} the tool in hand (null: a bare hand or a non-tool item) */
  function selectedTool() {
    return pack.toolAt(selected);
  }

  /** v0.16: how far a strike reaches now (cells): by the tool in hand in Survival, REACH in Creative. */
  function reachNow() {
    return survival.inSurvival ? strikeReach(selectedTool()) : REACH;
  }

  /** Whether the mob target (a pig, animal or zombie ray hit) is near enough to strike with what is in hand. */
  function strikeInReach(target) {
    return !!target && target.distance <= reachNow() + 1e-9;
  }

  /** The hint for a mob that is under the crosshair but too far for this hand. @param {string} name */
  function tooFarHint(name) {
    const stack = pack.slots ? pack.slots[selected] : null;
    const tool = selectedTool();
    const item = tool && stack ? getItem(stack.k) : null;
    return outOfReachHint(name, item ? item.name : null, reachNow());
  }

  /** Window pixels of a cell's centre (the pickup tokens fly from there), or null. */
  function screenPointOfCell(q, y, r) {
    if (!player) return null;
    const [x, z] = hexToWorld(q, r);
    return projectToScreen(renderer.three.camera, x, y + 0.5, z, win.innerWidth, win.innerHeight);
  }

  /**
   * Give stacks to the pack (§5.3): each flies to its slot as a hex token from `from`; what does not fit is left behind with
   * one throttled chat line. @returns {ItemStack[]} what did not fit
   */
  function giveStacks(stacks, from = null) {
    /** @type {ItemStack[]} */
    const over = [];
    for (const s of stacks) {
      if (!s || !(s.n > 0)) continue;
      const left = pack.add(s);
      const got = s.n - (left ? left.n : 0);
      if (got > 0) hud.addPickup(s.k, got, from);
      if (left) over.push(left);
    }
    if (over.length > 0) leftBehind(over);
    return over;
  }

  /** "Pack full: 2 Rock left behind" (at most once per 2 s). */
  function leftBehind(stacks) {
    if (fxTime - leftBehindAt < 2) return;
    leftBehindAt = fxTime;
    logLine(leftBehindText(stacks));
  }

  // ---- v0.10 loose items (§60): drops fly to the player; throw and drop ----------------------------------------

  /** The block a loose stack is drawn as (a block item's meshed block: the ripe bush for the bush items), else −1. */
  function looseBlockOf(key) {
    const def = getItem(key);
    if (!def || def.kind !== 'block') return -1;
    const id = iconBlockFor(key);
    return id > 0 && isMeshed(id) ? id : -1;
  }

  /** What a dig, a pick or a kill gives: each stack hops out of (x, y, z) and flies to the player (it enters the pack there). */
  function flyStacks(stacks, x, y, z) {
    for (const s of stacks) if (s && s.n > 0) loose.spawnDrop(s, x, y, z, { block: looseBlockOf(s.k) });
  }

  /** flyStacks from a cell's centre. */
  function flyFromCell(stacks, q, y, r) {
    const [x, z] = hexToWorld(q, r);
    flyStacks(stacks, x, y + 0.5, z);
  }

  /** Creative: the broken block flies to the player as a ghost (nothing is given). */
  function ghostFromCell(id, q, y, r) {
    if (isLiquid(id)) return;
    const key = itemForBlock(id);
    const block = isMeshed(id) ? id : -1;
    if (!key && block < 0) return;
    const [x, z] = hexToWorld(q, r);
    loose.spawnDrop({ k: key ?? '', n: 1 }, x, y + 0.5, z, { block, ghost: true });
  }

  /** Window pixels the HUD token starts from when a loose item reaches the player (just below the crosshair). */
  function pickupFrom() {
    return { x: win.innerWidth / 2, y: win.innerHeight * 0.62 };
  }

  /** A real loose item crossed the player's threshold: into the pack. @returns {ItemStack|null} what did not fit */
  function collectLoose(it) {
    const s = it.s;
    const left = pack.add(s);
    const got = s.n - (left ? left.n : 0);
    if (got > 0) {
      hud.addPickup(s.k, got, pickupFrom());
      audio.playRecipe(SOUND_PICKUP, 0.6);
    }
    if (left) leftBehind([left]);
    return left;
  }

  /** What a knocked-out zombie gives: its drops rolled once, an alpha's three times (§61). */
  function zombieDrops(zb) {
    const out = [];
    for (let i = 0; i < statsOf(zb).drops; i++) out.push(...rollMobDrops('zombie', Math.random));
    return out;
  }

  // ---- Animals (CONTRACTS §69) -----------------------------------------------------------------------------------

  /** The item in the player's hand as a key: the selected pack stack in Survival, the hotbar block's item in Creative. */
  function heldItemKey() {
    if (survival.inSurvival) return selectedKey();
    return pickItemKey(hotbar[selected]); // §98: a block's item, or the item itself
  }

  /** An animal's call (its species' voice), by distance. */
  function animalVoice(a, scale = 1) {
    const v = zombieVolume(a) * scale;
    if (v > 0) audio.playRecipe(ANIMAL_SOUNDS[SPECIES[a.kind].voice], v);
  }

  /** It is dead: a puff, and (Survival) what it gives flies to the player. */
  function animalDied(a, real) {
    particles.emit('dust', a.x, a.y + a.height * 0.5, a.z, 24, { color: [0.72, 0.62, 0.55], spread: 0.5 });
    animalVoice(a, 1);
    // §88: a young one gives about half
    if (real && survival.inSurvival) flyStacks(youngDrops(a, rollMobDrops(a.kind, Math.random)), a.x, a.y + a.height * 0.5, a.z);
    if (riding === a) riding = null;
    if (animalTarget && animalTarget.animal === a) animalTarget = null;
  }

  /**
   * The target hint for an animal (§88: by its name as a field guide gives it — Cow, Bull, Calf; Ewe, Ram, Lamb …).
   */
  /** §88: the tame kinds a keeper may butcher with a tool (pigs too, in pigs.js); a horse and a wolf are companions. */
  const LIVESTOCK = Object.freeze(['cow', 'sheep']);

  /** §106: a spear is no use on a fish in deep water (it dives). */
  const FISH_DEEP_HINT = 'Too deep to spear: the fish dives. A Fishing Rod reaches fish in deep water.';
  /** §106: a rod is cast, not swung. */
  const FISH_ROD_HINT = 'Cast the rod: hold RMB, let go, and wait for the float to go under.';

  /** §106: the hint on a fish: what catches it here — a spear in shallow water, a rod in any. */
  function fishHint(a, name) {
    const type = getItem(heldItemKey() ?? '')?.tool?.type; // both modes (Creative's hand is the hotbar's)
    if (type === 'rod') return `${name} · Hold RMB to cast near it, and wait for a bite`;
    if (world && !spearReaches(world.getBlock, a)) return `${name} · too deep to spear · a Fishing Rod reaches it`;
    if (type === 'spear') return `${name} · click: spear it · Hold RMB to throw the spear`;
    return `${name} · it takes a spear, or a Fishing Rod, to catch one`;
  }

  function animalHint(a) {
    const sp = SPECIES[a.kind];
    const name = animalName(a);
    const young = a.size < 1;
    const snared = a.trapped > 0 ? ' (snared)' : '';
    if (a.tamed) {
      if (a.kind === 'horse') return young ? `Your ${name} · too young to ride yet` : `Your ${name} · R: ride`;
      if (a.kind === 'wolf') return `Your ${name} · R: ${a.sitting ? 'follow me' : 'sit'} · feed it meat to heal it`;
      // §88: cattle and sheep you keep
      const gives = a.kind === 'cow' && a.sex === 'f' && !young ? ' · R with a Clay Pot: milk her' : a.kind === 'sheep' && !young ? ' · R with a knife: shear' : '';
      return `Your ${name} · it follows the food in your hand${gives}${LIVESTOCK.includes(a.kind) && selectedTool() ? ' · click: butcher' : ''}`;
    }
    // v0.16: beyond the hand's reach the hint says so in place of the hunting words (R actions keep their own reach)
    const near = !animalTarget || animalTarget.animal !== a || strikeInReach(animalTarget);
    const throws = throwWords(); // §100: a spear, a dart or a bow in hand: Place held throws or shoots
    const hunt = throws ? (near ? `click: hunt it · ${throws}` : throws)
      : !near ? `out of reach: ${selectedTool() ? 'this tool reaches' : 'bare hands reach'} ${reachNow()} cells`
        : selectedTool() ? 'click: hunt it' : 'hunting needs a tool';
    // v0.14 (§76 fauna)
    if (a.kind === 'fish') return fishHint(a, name);
    // §100: it stares at a still hunter: keep still; and, stalking, which way the wind carries the scent
    if (a.mode === 'watch') return `${name} is watching you — keep still${windWords(a)}`;
    const wind = player && player.sneaking && a.mode !== 'flee' ? windWords(a) : ''; // stalking: the wind's word
    if (a.kind === 'bear') {
      if (a.mode === 'charge') return `${name} · it is charging: run, or fight`;
      if (a.mode === 'warn') return `${name} · it is warning you: back away`;
      return `${name}${wind} · keep your distance · ${hunt}`;
    }
    if (a.kind === 'horse') return `${name}${snared}${wind} · R with a Wild Tuber or Honeyberries: feed it (${a.trust}/${sp.tame} to tame)`;
    if (a.kind === 'wolf') return `${name}${snared}${wind} · R with meat: feed it (${a.trust}/${sp.tame} to tame)`;
    // §88: cattle and sheep are tamed like a horse
    const tame = sp.tame > 0 ? ` · feed it to tame (${a.trust}/${sp.tame})` : '';
    if (a.kind === 'sheep') return `${name}${snared}${wind} · ${hunt}${young ? '' : ' · R with a knife: shear'}${tame}`;
    if (a.kind === 'cow') return `${name}${snared}${wind} · ${hunt}${a.sex === 'f' && !young ? ' · R with a Clay Pot: milk her' : ''}${tame}`;
    return `${name}${snared}${wind} · ${hunt}`;
  }

  /**
   * §100: the wind's word for a stalked animal: ' · downwind of it' (the scent goes away from it), ' · it can smell you'
   * (the wind carries it to it), or '' (across the wind, or calm). @param {{ x: number, z: number }} a
   */
  function windWords(a) {
    if (!player) return '';
    const s = scentOf(windNow(), player, a);
    if (s > STALK_WIND_WORD) return ' · it can smell you';
    if (s < -STALK_WIND_WORD) return ' · downwind of it';
    return '';
  }

  /** §100: the nearest wild animal staring at the player (a suspicious one), within WATCHED_HINT_RANGE, or null. */
  function watchingAnimal() {
    if (!player) return null;
    let best = null;
    let bd = WATCHED_HINT_RANGE;
    for (const a of animals.list) {
      if (a.mode !== 'watch') continue;
      const d = Math.hypot(a.x - player.x, a.z - player.z);
      if (d < bd) {
        bd = d;
        best = a;
      }
    }
    return best;
  }

  /** §88: the target hint for a pig (Sow, Boar, Piglet). */
  function pigHint(pig) {
    const name = animalName(pig);
    if (pig.tamed) return `Your ${name} · it follows the food in your hand${selectedTool() ? ' · click: butcher' : ''}`;
    const throws = throwWords(); // §100
    const hunt = selectedTool() ? `click: hunt it${throws ? ` · ${throws}` : ''}` : 'click: shove it (hunting needs a tool)';
    return `${name} · ${hunt} · feed it to tame (${pig.trust}/${PIG_TAME})`;
  }

  /** §88: R on a pig — feed it what it likes (PIG_TAME feeds tame it; Creative tames at once). @returns {boolean} handled */
  function pigR(pig) {
    const SV = survival.inSurvival;
    const key = heldItemKey();
    if (key && PLANT_LURE.includes(key)) {
      const res = pigs.feed(pig, key);
      if (res.ok) {
        if (SV) pack.consume(selected, 1);
        audio.playEat();
        animalHearts(pig, res.tamed ? 14 : 5);
        if (res.tamed) animalTamed(pig);
        else if (!pig.tamed) showHint(`${animalName(pig)}: fed ${pig.trust} of ${PIG_TAME}`);
        return true;
      }
    }
    if (!SV && !pig.tamed) {
      /** @type {{ ok: boolean, tamed?: boolean }} */
      let res = { ok: true, tamed: false };
      for (let i = 0; i < PIG_TAME && res.ok && !res.tamed; i++) res = pigs.feed(pig, PLANT_LURE[0]);
      if (res.tamed) {
        animalHearts(pig, 14);
        animalTamed(pig);
      }
    }
    return true; // R on a pig never falls through to the block behind it
  }

  /** Little hearts over an animal. */
  function animalHearts(a, n = 6) {
    particles.emit('dust', a.x, a.y + a.height + 0.25, a.z, n, { color: [1, 0.42, 0.56], spread: 0.3 });
  }

  /**
   * R on the animal under the crosshair: feed it what it likes (cattle and sheep calm down; a horse or a wolf is tamed
   * after its species' feeds), shear a sheep with a knife, ride a tame horse, tell a tame wolf to sit or follow. In
   * Creative R tames at once. @returns {boolean} handled
   */
  function animalR() {
    if (riding) return false;
    if (!animalTarget && pigTarget) return pigR(pigTarget.pig); // §88: pigs are fed and tamed too
    if (!animalTarget) return false;
    const a = animalTarget.animal;
    if (!isBodyAnimal(a)) return false; // v0.14: R on a fish is R on the water (drink, fill a pot)
    const sp = SPECIES[a.kind];
    const SV = survival.inSurvival;
    const key = heldItemKey();
    // a tame horse or wolf takes food only when hurt (else R rides it / tells it to sit); §88: kept cattle and sheep always
    // eat (a feed by hand is food for breeding for a day)
    const keeps = a.tamed && a.health >= sp.health && (a.kind === 'horse' || a.kind === 'wolf');
    if (key && sp.lure.includes(key) && !keeps) {
      const res = animals.feed(a, key);
      if (res.ok) {
        if (SV) pack.consume(selected, 1);
        audio.playEat();
        animalHearts(a, res.tamed ? 14 : 5);
        if (res.tamed) animalTamed(a);
        else if (sp.tame > 0 && !a.tamed) showHint(`${sp.name}: fed ${a.trust} of ${sp.tame}`);
        else if (res.calmed) showHint(`The ${sp.name.toLowerCase()} calms down.`);
        return true;
      }
    }
    if (a.kind === 'cow' && key === 'clay_pot') {
      // §72: an empty clay pot under a cow fills with milk (a milked cow needs a few minutes). §88: a grown cow only.
      if (a.sex === 'm' || a.size < 1) showHint(`A ${animalName(a).toLowerCase()} gives no milk: only a grown cow does.`);
      else if (a.milked > 0) showHint('This cow has no more milk for now.');
      else if (animals.milk(a)) {
        if (SV) {
          pack.consume(selected, 1);
          giveToHand('pot_milk');
        }
        audio.playDrink();
        animalVoice(a, 0.6);
        showHint('A Pot of Milk.');
      }
      return true;
    }
    if (a.kind === 'sheep') {
      if (a.size < 1) showHint('A lamb has no fleece to shear yet.');
      else if (SV && !pack.hasTool('knife', KNIFE_TIER)) showHint('Shearing needs a knife.');
      else if (a.shorn > 0) showHint('Its fleece is growing back.');
      else {
        const n = animals.shear(a);
        if (n > 0) {
          audio.playPick();
          if (SV) {
            flyStacks([{ k: 'wool_white', n }], a.x, a.y + 0.6, a.z);
            const used = pack.useTool('knife', KNIFE_TIER);
            if (used && used.broke) toolBroke(used.key);
          }
        }
      }
      return true;
    }
    if (a.tamed && a.kind === 'horse') {
      mountHorse(a);
      return true;
    }
    if (a.tamed && a.kind === 'wolf') {
      a.sitting = !a.sitting;
      showHint(a.sitting ? 'The wolf sits and waits.' : 'The wolf follows you.');
      animalVoice(a, 0.7);
      return true;
    }
    if (!SV && sp.tame > 0) {
      let res = { ok: true, tamed: false };
      for (let i = 0; i < sp.tame && res.ok && !res.tamed; i++) res = animals.feed(a, sp.lure[0]);
      if (res.tamed) {
        animalHearts(a, 14);
        animalTamed(a);
      }
      return true;
    }
    return true; // R on an animal never falls through to the block behind it
  }

  /** A horse, a wolf or (§88) a cow, a sheep or a pig has just been tamed. */
  function animalTamed(a) {
    audio.playRecipe(ANIMAL_SOUNDS.tame, 0.8);
    const kind = a.kind ?? 'pig';
    logLine(kind === 'horse'
      ? 'The horse trusts you. Press R to ride it; Shift gets off, Space jumps. It waits where you leave it.'
      : kind === 'wolf' ? 'The wolf trusts you. It follows you and bites zombies that come near. R tells it to sit or follow.'
        : `The ${animalName(a).toLowerCase()} trusts you. It follows the food in your hand and stays where you leave it. A pair with food and water near has young.`);
  }

  /** §88: the live and the dormant animals round the player, births and wanderers (populations.js). */
  function stepFauna(dt) {
    animalWorld.player = player && !survival.dead ? player : null;
    fauna.update(dt, animalWorld);
  }

  /** §88: a world's animals from its save — the `fauna` field, or an older save's `animals` and `pigs` (into their zones). */
  function loadFauna(restoring) {
    fauna.load(restoring ? restoring.fauna : null, {
      animals: restoring ? restoring.animals : null, pigs: restoring ? restoring.pigs : null, seed: world.seed, now: animalWorld.now(),
    });
  }

  /** R on a Snare with food in hand baits it (Creative: R toggles the bait). @returns {boolean} handled */
  function snareR() {
    const h = hit;
    if (!h || (h.blockId !== BLOCK.SNARE && h.blockId !== BLOCK.SNARE_BAITED)) return false;
    const SV = survival.inSurvival;
    if (h.blockId === BLOCK.SNARE_BAITED) {
      if (SV) showHint('It is baited already.');
      else playerSetBlock(h.q, h.y, h.r, BLOCK.SNARE);
      return true;
    }
    const key = heldItemKey();
    const food = key ? getItem(key)?.food : null;
    if (SV && !food) {
      showHint('Hold some food and press R to bait the snare.');
      return true;
    }
    if (!playerSetBlock(h.q, h.y, h.r, BLOCK.SNARE_BAITED)) return true;
    if (SV) pack.consume(selected, 1);
    audio.playPick();
    showHint('Baited. Animals nearby will come to it; keep away so you do not scare them.');
    updateHit();
    return true;
  }

  /** Get on a tame horse. */
  function mountHorse(a) {
    if (!animals.mount(a)) return;
    riding = a;
    rideShift = true; // the Shift that may be held now is not a press
    player.flying = false;
    showHint('Riding · Shift: get off · Space: jump · double-tap W: gallop', 3);
    animalVoice(a, 0.8);
  }

  /** Get off: beside the horse where there is room, else on its back. */
  function dismountHorse() {
    const a = riding;
    if (!a) return;
    riding = null;
    animals.dismount(a);
    const [fx, fz] = yawToForward(a.yaw);
    let placed = false;
    for (const [ox, oz] of [[fz, -fx], [-fz, fx], [-fx, -fz]]) {
      const x = a.x + ox * 1.05;
      const z = a.z + oz * 1.05;
      if (!isFreeAt(world.getBlock, x, a.y, z)) continue;
      player.x = x;
      player.y = a.y;
      player.z = z;
      placed = true;
      break;
    }
    if (!placed) player.y = a.y + a.height;
    player.vx = 0;
    player.vy = 0;
    player.vz = 0;
    player.landSpeed = 0;
    if (survival.inSurvival) survival.fallGrace = true;
  }

  /** While riding: Shift gets off; the horse moves by the player's input and carries the player on its back. */
  function stepRide(input, dt) {
    if (!riding) return;
    if (!animals.list.includes(riding)) {
      riding = null;
      return;
    }
    const shift = controls.isDown('ShiftLeft') || controls.isDown('ShiftRight');
    if (shift && !rideShift) {
      dismountHorse();
      rideShift = shift;
      return;
    }
    rideShift = shift;
    const a = riding;
    if (world.hasChunkAt(a.x, a.z)) animals.ride(a, input, world.getBlock, dt);
    player.x = a.x;
    player.y = a.y + SADDLE_Y;
    player.z = a.z;
    player.vx = a.vx;
    player.vy = 0;
    player.vz = a.vz;
    player.onGround = true;
    player.sneaking = false;
    player.landSpeed = 0;
  }

  /** Animals: natural herds, AI and physics; then their calls, the snares and the wolves' bites. */
  function stepAnimals(dt) {
    animalWorld.player = player && !survival.dead ? player : null;
    animalWorld.heldKey = heldItemKey();
    const ev = animals.update(dt, animalWorld);
    for (const a of ev.voices) {
      if (zombieVolume(a) > 0) {
        animalCall(a); // v0.16 (§82): its voice at 0.7, or a wolf's howl by night
        break; // one call a frame at most
      }
    }
    for (const c of ev.caught) {
      world.setBlock(c.cell[0], c.cell[1], c.cell[2], BLOCK.SNARE_SPRUNG);
      snareSprung(c.animal, SPECIES[c.animal.kind].name);
    }
    applyFaunaEvents(ev);
    for (const f of ev.freed) {
      if (world.getBlock(f.cell[0], f.cell[1], f.cell[2]) === BLOCK.SNARE_SPRUNG) world.setBlock(f.cell[0], f.cell[1], f.cell[2], BLOCK.SNARE);
    }
    for (const b of ev.bites) {
      const zb = b.target;
      if (!zombies.list.includes(zb)) continue;
      audio.playRecipe(ANIMAL_SOUNDS.woof, Math.max(0.3, zombieVolume(b.wolf)));
      const res = zombies.hit(zb, b.wolf.x, b.wolf.z, WOLF_BITE);
      if (res === 'ko') {
        zombieGone(zb, 'ko');
        if (survival.inSurvival) flyStacks(zombieDrops(zb), zb.x, zb.y + ZOMBIE_HEIGHT / 2, zb.z);
      } else if (res === 'hit') {
        audio.playZombieHurt(0.6);
      }
    }
    stepSnaredPigs();
    // §72: a black hole swallows animals like pigs — a ghost spirals in, and its call comes at the end (stepInfall).
    if (blackHoles.size === 0) return;
    for (let i = animals.list.length - 1; i >= 0; i--) {
      const a = animals.list[i];
      const hole = blackHoles.swallowing(a);
      if (!hole) continue;
      if (riding === a) dismountHorse(); // the rider is the black hole's own business (stepBlackHoles)
      animals.remove(a); // frees its snare too
      if (animalTarget && animalTarget.animal === a) animalTarget = null;
      blackHoles.feed(hole, whatOfBeing(a.kind)); // §109: its mass, and the hole remembers
      if (!infall.addMob('animal', a, hole.cx, hole.cy, hole.cz)) animalVoice(a, 1);
    }
  }

  /** v0.14 (§76 fauna): the bears that have had their warning line said (one line per bear, however often it rears) */
  const bearWarned = new WeakSet();

  /**
   * v0.14 (§76 fauna): what the game animals did this frame — birds flushed (the whirr of wings, a few feathers), a bear
   * reared up (its growl, and the warning line once per bear), charged (its roar) or mauled the player (BEAR_DAMAGE each,
   * cause 'bear'; the throw is animals.js's), a hen laid a nest (the block).
   * @param {import('./animals.js').AnimalEvents} ev
   */
  function applyFaunaEvents(ev) {
    let whirr = 0;
    for (const a of ev.flushed) {
      whirr = Math.max(whirr, zombieVolume(a));
      particles.emit('dust', a.x, a.y + 0.3, a.z, 5, { color: [0.8, 0.62, 0.42], spread: 0.3 });
    }
    if (whirr > 0) audio.playRecipe(ANIMAL_SOUNDS.flush, Math.max(0.35, whirr));
    for (const a of ev.warned) {
      audio.playRecipe(ANIMAL_SOUNDS.growl, Math.max(0.5, zombieVolume(a)));
      if (!bearWarned.has(a)) {
        bearWarned.add(a);
        logLine('A bear rears up and growls at you. Back away, slowly or fast: if you stay it will charge.');
      }
    }
    for (const a of ev.charged) audio.playRecipe(ANIMAL_SOUNDS.roar, Math.max(0.5, zombieVolume(a)));
    if (ev.mauls.length > 0) {
      hurtFlash = 1;
      audio.playThud(1);
      audio.playRecipe(ANIMAL_SOUNDS.growl, 0.8);
      if (survival.active) hurt(BEAR_DAMAGE * ev.mauls.length, 'bear');
    }
    for (const n of ev.laid) {
      const [q, y, r] = n.cell;
      if (!world.hasChunkAtCell(q, r)) continue;
      if (world.getBlock(q, y, r) === (n.refill ? BLOCK.GROUND_NEST_EMPTY : BLOCK.AIR)) world.setBlock(q, y, r, BLOCK.GROUND_NEST);
    }
  }
  /** A snare went off: the snap, a puff, and a line when it is within earshot. */
  function snareSprung(body, name) {
    const v = zombieVolume(body);
    if (v > 0) audio.playRecipe(ANIMAL_SOUNDS.snare, Math.max(0.3, v));
    particles.emit('dust', body.x, body.y + 0.2, body.z, 8, { color: [0.85, 0.78, 0.6], spread: 0.3 });
    logLine(`A snare has caught a ${name.toLowerCase()}. It will hold for about ${Math.round(TRAP_HOLD_S / 60 * 2) / 2} minutes.`);
  }

  /** Pigs and snares: a pig that steps into a set snare is held (pigs.js counts `trapped` down); then the snare resets. */
  function stepSnaredPigs() {
    for (const pig of pigs.list) {
      if (pig.trapped > 0 || pig.snareImmune > fxTime || !world.hasChunkAt(pig.x, pig.z)) continue;
      const [q, r] = worldToHex(pig.x, pig.z);
      const y = Math.floor(pig.y + 0.05);
      const id = world.getBlock(q, y, r);
      if (id !== BLOCK.SNARE && id !== BLOCK.SNARE_BAITED) continue;
      pig.trapped = TRAP_HOLD_S;
      const [cx, cz] = hexToWorld(q, r);
      pig.x = cx;
      pig.z = cz;
      snaredPigs.set(pig, [q, y, r]);
      world.setBlock(q, y, r, BLOCK.SNARE_SPRUNG);
      snareSprung(pig, 'pig');
    }
    for (const [pig, cell] of snaredPigs) {
      const held = pigs.list.includes(pig) && pig.trapped > 0 && world.getBlock(cell[0], cell[1], cell[2]) === BLOCK.SNARE_SPRUNG;
      if (held) continue;
      snaredPigs.delete(pig);
      pig.trapped = 0;
      pig.snareImmune = fxTime + 20;
      if (world.getBlock(cell[0], cell[1], cell[2]) === BLOCK.SNARE_SPRUNG) world.setBlock(cell[0], cell[1], cell[2], BLOCK.SNARE);
    }
  }

  /** The first zombie or pig a thrown item's path (x0 → x1) enters. */
  function looseHitMob(x0, y0, z0, x1, y1, z1) {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dy, dz);
    if (!(len > 1e-6)) return null;
    const zh = zombies.raycast(x0, y0, z0, dx / len, dy / len, dz / len, len);
    const ph = pigs.raycast(x0, y0, z0, dx / len, dy / len, dz / len, len);
    const ah = animals.raycast(x0, y0, z0, dx / len, dy / len, dz / len, len);
    const near = Math.min(zh ? zh.distance : Infinity, ph ? ph.distance : Infinity, ah ? ah.distance : Infinity);
    if (zh && zh.distance === near) return { kind: 'zombie', mob: zh.zombie };
    if (ph && ph.distance === near) return { kind: 'pig', mob: ph.pig };
    if (ah) return { kind: 'animal', mob: ah.animal };
    return null;
  }

  /**
   * A thrown item hit a mob with its power: a zombie counts it as hits, a pig is wounded in Survival (shoved in Creative).
   * A spear takes 1 wear (an arrow may break: looseItems rolls its head's chance, §100). @returns {boolean} the item broke
   */
  function looseOnHit(it, target) {
    const fromX = it.x - it.vx;
    const fromZ = it.z - it.vz;
    const real = survival.inSurvival && !it.ghost;
    audio.playRecipe(SOUND_THUNK, 0.8);
    if (target.kind === 'zombie') {
      const zb = target.mob;
      const res = zombies.hit(zb, fromX, fromZ, it.power);
      if (res === 'ko') {
        zombieGone(zb, 'ko');
        if (real) flyStacks(zombieDrops(zb), zb.x, zb.y + ZOMBIE_HEIGHT / 2, zb.z);
      } else if (res === 'hit') {
        audio.playZombieHurt(1);
      }
    } else if (target.kind === 'animal') {
      const a = target.mob;
      // v0.14 (§76 fauna): only a spear catches a fish — a rock or an arrow just scares it off; §106: and only in
      // shallow water (in deep water it dives as the spear goes in)
      const spear = !isBodyAnimal(a) && getItem(it.s.k)?.tool?.type === 'spear';
      const deep = spear && !spearReaches(world.getBlock, a);
      if (deep && real) showHint(FISH_DEEP_HINT);
      const counts = isBodyAnimal(a) || (spear && !deep);
      const res = animals.wound(a, real && !a.tamed && counts ? it.power : 0, fromX, fromZ);
      if (res === 'dead') animalDied(a, real);
      else if (res === 'hit') animalVoice(a, 1);
    } else {
      const pig = target.mob;
      if (real && !pig.tamed) { // §88: a pig you keep is not hurt by your own throw
        const res = pigs.wound(pig, it.power, fromX, fromZ);
        if (res === 'dead') {
          particles.emit('dust', pig.x, pig.y + 0.45, pig.z, 22, { color: [0.66, 0.57, 0.57], spread: 0.45 });
          audio.playSqueal(1);
          flyStacks(youngDrops(pig, rollMobDrops('pig', Math.random)), pig.x, pig.y + 0.45, pig.z);
        } else if (res === 'hit') {
          audio.playSqueal(1);
        }
      } else if (pigs.hit(pig, fromX, fromZ)) {
        audio.playSqueal();
      }
    }
    if (!real) return false;
    const max = maxDurability(it.s.k);
    if (max > 0) {
      const d = (it.s.d ?? max) - 1;
      if (d <= 0) {
        toolBroke(it.s.k);
        return true;
      }
      it.s.d = d;
    }
    return false;
  }

  /** @type {import('./looseItems.js').LooseEnv} */
  const looseEnv = {
    solid: (x, y, z) => {
      if (!world) return false;
      const [q, r] = worldToHex(x, z);
      return isSolid(world.getBlock(q, Math.floor(y), r));
    },
    liquid: (x, y, z) => {
      if (!world) return false;
      const [q, r] = worldToHex(x, z);
      return isLiquid(world.getBlock(q, Math.floor(y), r));
    },
    loaded: (x, z) => Boolean(world && world.hasChunkAt(x, z)),
    player: null,
    collect: collectLoose,
    room: (st) => pack.canGive([...loose.inFlight(), { k: st.k, n: 1 }]),
    hitMob: looseHitMob,
    onHit: looseOnHit,
    // §100: an arrow broke on what it hit, or shattered where it landed: a few splinters
    onBreak: (it) => {
      particles.emit('dust', it.x, it.y, it.z, 5, { color: [0.78, 0.66, 0.48], spread: 0.12 });
      audio.playRecipe(SOUND_THUNK, 0.3);
    },
    onLand: (it, speed) => {
      if (speed > 5 && !it.ghost) audio.playRecipe(SOUND_THUNK, Math.min(0.6, speed / 20));
    },
    // §63: a lit campfire burns what lands in it; a despawn leaves a puff (smoke and a sizzle for the fire).
    burning: (x, y, z) => {
      if (!world) return false;
      const [q, r] = worldToHex(x, z);
      return world.getBlock(q, Math.floor(y), r) === BLOCK.CAMPFIRE;
    },
    onDespawn: looseDespawned,
  };

  /** §63: a loose item despawned: a puff where it was (smoke and a sizzle when it burned). */
  function looseDespawned(it, why) {
    if (why === 'fire') {
      particles.emit('smoke', it.x, it.y + 0.2, it.z, 6, { spread: 0.2 });
      audio.playSizzle(0.5);
    } else if (why === 'time' || why === 'clear') {
      particles.emit('dust', it.x, it.y, it.z, 4, { color: [0.85, 0.85, 0.8], spread: 0.15 });
    }
  }

  /**
   * §111: what a vehicle's round, its blast or its bumper does to a creature. A tame one and (Creative) any animal is only
   * shoved, as by a thrown stone. @param {{ kind: string, mob: * }} target
   */
  function strikeMob(target, power, fromX, fromZ) {
    const real = survival.inSurvival;
    const b = target.mob;
    if (target.kind === 'zombie') {
      if (!zombies.list.includes(b)) return;
      const res = zombies.hit(b, fromX, fromZ, Math.max(1, power));
      if (res === 'ko') {
        zombieGone(b, 'ko');
        if (real) flyStacks(zombieDrops(b), b.x, b.y + ZOMBIE_HEIGHT / 2, b.z);
      } else if (res === 'hit') audio.playZombieHurt(zombieVolume(b));
    } else if (target.kind === 'animal') {
      if (!animals.list.includes(b) || b === riding) return;
      const res = animals.wound(b, real && !b.tamed && isBodyAnimal(b) ? power : 0, fromX, fromZ);
      if (res === 'dead') animalDied(b, real);
      else if (res === 'hit') animalVoice(b, 1);
    } else {
      if (!pigs.list.includes(b)) return;
      if (real && !b.tamed) {
        const res = pigs.wound(b, power, fromX, fromZ);
        if (res === 'dead') {
          particles.emit('dust', b.x, b.y + 0.45, b.z, 22, { color: [0.66, 0.57, 0.57], spread: 0.45 });
          flyStacks(youngDrops(b, rollMobDrops('pig', Math.random)), b.x, b.y + 0.45, b.z);
        }
        audio.playSqueal(zombieVolume(b));
      } else if (pigs.hit(b, fromX, fromZ)) audio.playSqueal(zombieVolume(b));
    }
  }

  /** §111: the creatures a vehicle or a blast may reach, as strikeMob's targets. */
  function vehicleMobs() {
    const out = [];
    for (const z of zombies.list) if (world.hasChunkAt(z.x, z.z)) out.push({ kind: 'zombie', mob: z });
    for (const p of pigs.list) if (world.hasChunkAt(p.x, p.z)) out.push({ kind: 'pig', mob: p });
    for (const a of animals.list) if (isBodyAnimal(a) && a !== riding && world.hasChunkAt(a.x, a.z)) out.push({ kind: 'animal', mob: a });
    return out;
  }

  /** One step of the loose items: only Survival collects real items; ghosts fly in either mode. */
  function stepLoose(dt) {
    if (loose.count === 0) return;
    looseEnv.player = player && !survival.dead ? player : null;
    looseEnv.collect = survival.inSurvival ? collectLoose : null;
    loose.step(dt, looseEnv);
  }

  /**
   * Q / G and the drop / throw commands (§60): one item (or `n`, or 'all' for a drop) of the selected stack leaves the hand
   * — dropped in front of the feet, or thrown where the crosshair points (throwOf: rocks sting, spears hurt, anything
   * else — an arrow without its bow too — is chucked a short way). Creative throws a ghost of the hotbar block and takes
   * nothing.
   * @param {'drop'|'throw'} kind
   * @param {number|'all'} n
   * @returns {{ ok: boolean, message: string, loud?: boolean }}
   */
  function handAction(kind, n) {
    if (!world || !player || survival.dead) return { ok: false, message: 'not now' };
    const SV = survival.inSurvival;
    /** @type {ItemStack} */
    let part;
    let block;
    if (SV) {
      const s = pack.slots[selected];
      if (!s) return { ok: false, message: 'nothing in hand' };
      if (isKept(s)) return { ok: false, message: KEEP_REFUSED, loud: true };
      const want = n === 'all' ? s.n : Math.max(1, Math.min(s.n, Math.floor(n)));
      part = { k: s.k, n: want };
      if (s.d !== undefined) part.d = s.d;
      block = looseBlockOf(s.k);
    } else {
      const id = hotbar[selected];
      const key = pickItemKey(id); // §98: an item pick is thrown as itself
      if (!key) return { ok: false, message: 'nothing in hand' };
      part = { k: key, n: 1 };
      block = typeof id === 'number' && isMeshed(id) ? id : -1;
    }
    const yaw = controls.yaw;
    const pitch = controls.pitch;
    const cp = Math.cos(pitch);
    const dx = -Math.sin(yaw) * cp;
    const dy = Math.sin(pitch);
    const dz = -Math.cos(yaw) * cp;
    const eyeY = player.y + getEyeHeight(player);
    const count = kind === 'throw' ? part.n : 1; // a throw sends its items one by one, a drop lets the stack go at once
    const per = kind === 'throw' ? { ...part, n: 1 } : part;
    for (let i = 0; i < count; i++) {
      let x;
      let y;
      let z;
      let vx;
      let vy;
      let vz;
      let power = 0;
      if (kind === 'throw') {
        const t = throwOf(per.k);
        power = t.power;
        const spread = count > 1 ? 0.06 : 0;
        const ax = dx + (Math.random() - 0.5) * spread;
        const ay = dy + (Math.random() - 0.5) * spread;
        const az = dz + (Math.random() - 0.5) * spread;
        x = player.x + dx * 0.35;
        y = eyeY - 0.1 + dy * 0.35;
        z = player.z + dz * 0.35;
        vx = ax * t.speed + (player.vx || 0);
        vy = ay * t.speed + 1.5;
        vz = az * t.speed + (player.vz || 0);
      } else {
        const fl = Math.hypot(dx, dz) || 1;
        x = player.x + (dx / fl) * 0.35;
        y = player.y + 1.1;
        z = player.z + (dz / fl) * 0.35;
        vx = (dx / fl) * DROP_SPEED;
        vy = 2;
        vz = (dz / fl) * DROP_SPEED;
      }
      if (looseEnv.solid(x, y, z)) {
        x = player.x;
        y = eyeY - 0.1;
        z = player.z;
      }
      loose.launch(per, x, y, z, vx, vy, vz, { block, ghost: !SV, power });
    }
    if (SV) pack.consume(selected, part.n);
    audio.playRecipe(SOUND_THROW, kind === 'throw' ? 0.7 : 0.35);
    const what = `${part.n} ${itemName(part.k)}`;
    return { ok: true, message: kind === 'throw' ? `threw ${what}` : `dropped ${what}` };
  }

  // ---- §100 the draw: Place held with a spear or a bow, released to throw or shoot -----------------------------

  /**
   * §100: the arrow a bow in hand would shoot now. Survival: the best one in the pack (looseItems.pickArrow: steel, iron,
   * bronze, copper, flint, stone), null when there is none. Creative needs none: the best one on the hotbar, else a Flint
   * Arrow. @returns {string|null}
   */
  function bowArrow() {
    return bowArrowFrom({ survival: survival.inSurvival, count: (k) => pack.count(k), hotbar });
  }

  /**
   * One frame of Place with what is in hand (both modes; the machine is DrawHold): with a spear or a bow it draws back
   * while held and throws (or shoots an arrow) when let go, harder the longer it was held (looseItems.drawnThrow and
   * bowShot, full at the bow's own draw time, DrawEnv.fullS). A press on a circuit control without Shift, and the hold the
   * control latch keeps on it, are left to the control; under a screen (the pack, the field book, a device panel) the
   * draw is let go without a throw.
   * @returns {boolean} Place was this (nothing else uses it)
   */
  function drawStep(mouse, dt) {
    if (rodPlace(mouse)) return true; // §106: with the line out, Place reels it in (or hooks a biting fish)
    const key = heldItemKey();
    const d = drawOf(key);
    const e = drawEnv;
    e.key = key;
    e.draws = !!d && !survival.dead;
    e.playing = /** @type {string} */ (state) === STATE.PLAYING; // not under the pack, the book or a device panel
    e.control = false;
    e.noArrows = false;
    e.fullS = d ? d.fullS : DRAW_FULL_S;
    if (mouse.rightPressed && d) {
      const shift = controls.isDown('ShiftLeft') || controls.isDown('ShiftRight');
      e.control = !!hit && !shift && latchEnv.isControl(hit.blockId);
      e.noArrows = d.bow && bowArrow() === null; // Survival: none in the pack (Creative needs none)
    }
    e.latched = controlLatch.on;
    const did = draw.step(mouse, dt, e);
    if (did === null) return false;
    if (did === 'noArrows') showHint(NO_ARROWS_HINT);
    else if (did === 'release' && d && key) drawRelease(d, key, draw.f);
    return true;
  }

  /**
   * Let a draw go: the spear in hand (one of it), or off the bow the best arrow from the pack (Creative needs none: it
   * shoots a ghost of the hotbar's best arrow, else a Flint Arrow), along the look — a bow's arrow within its random cone —
   * at the draw's speed and power; a bow wears 1 a shot (Survival).
   * @param {import('./looseItems.js').DrawDef} d @param {string} key @param {number} f the draw, 0..1
   */
  function drawRelease(d, key, f) {
    if (!player || !world) return;
    const SV = survival.inSurvival;
    if (d.rod) {
      castLine(f);
      return;
    }
    /** @type {ItemStack} */
    let stack;
    let speed;
    let power;
    let gravity = 1;
    let spread = 0;
    if (d.bow) {
      const arrow = bowArrow();
      if (arrow === null || (SV && pack.take(arrow, 1) < 1)) {
        showHint('No arrows left');
        return;
      }
      stack = { k: arrow, n: 1 };
      ({ speed, power, gravity, spread } = bowShot(key, arrow, f));
    } else {
      if (SV) {
        const s = pack.slots[selected];
        if (!s || s.k !== key) return;
        stack = { k: s.k, n: 1 };
        if (s.d !== undefined) stack.d = s.d;
        pack.consume(selected, 1);
      } else {
        stack = { k: key, n: 1 };
      }
      ({ speed, power } = drawnThrow(/** @type {{ speed: number, power: number }} */ (d.base), f));
    }
    const yaw = controls.yaw;
    const pitch = controls.pitch;
    const cp = Math.cos(pitch);
    const [dx, dy, dz] = spreadDir(-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp, spread, Math.random);
    const eyeY = player.y + getEyeHeight(player);
    let x = player.x + dx * 0.35;
    let y = eyeY - 0.1 + dy * 0.35;
    let z = player.z + dz * 0.35;
    if (looseEnv.solid(x, y, z)) {
      x = player.x;
      y = eyeY - 0.1;
      z = player.z;
    }
    const lift = d.bow ? 0.5 : 1.5; // an arrow leaves the string flat; a hand throw lofts a little (as G does)
    loose.launch(stack, x, y, z, dx * speed + (player.vx || 0), dy * speed + lift, dz * speed + (player.vz || 0), {
      block: -1, ghost: !SV, power, gravity,
    });
    if (d.bow && SV) {
      const res = pack.damage(selected, 1);
      if (res && res.broke) toolBroke(res.key);
    }
    audio.playRecipe(SOUND_THROW, 0.45 + 0.4 * f);
    // §91: a throwing arm follows through from the draw; a bow is simply let down (AvatarMotion eases the draw out)
    if (!d.bow) avatarSwing();
  }

  /** §100: the draw's ring at the crosshair (0..1), or null. */
  function drawRing() {
    return draw.on ? Math.max(0.02, drawShare()) : null;
  }

  /**
   * §100: what the hand can throw, said in the hint: "Hold RMB to throw" (on a tablet "Hold Place to throw", §97.2), a bow
   * "Crude Bow · Flint Arrows (12) · Hold RMB to draw" (or that the pack holds no arrows), or null when what is in hand is
   * not drawn.
   */
  function drawHintText() {
    const key = heldItemKey();
    const d = drawOf(key);
    if (!d || !key) return null;
    if (d.rod) return rodHintText();
    const verb = d.bow ? 'shoot' : 'throw';
    if (draw.on) return drawShare() >= 1 ? `Full draw · let go to ${verb}` : `Drawing · let go to ${verb}`;
    if (d.bow) return bowHint(key, bowArrow(), survival.inSurvival, (k) => pack.count(k));
    return `${itemName(key)} · Hold RMB to throw · G: throw at once`;
  }

  /** §100: the words for a throw at a mob, by what is in hand ('Hold RMB to throw' / '… to shoot'), or null. */
  function throwWords() {
    const d = drawOf(heldItemKey());
    if (!d || d.rod) return null; // §106: a rod casts at the water, not at a beast
    if (d.bow && bowArrow() === null) return 'no arrows';
    return d.bow ? 'Hold RMB to shoot' : 'Hold RMB to throw';
  }

  // ---- §106 the Fishing Rod ------------------------------------------------------------------------------------

  /**
   * §106: Place with the line out and the rod in hand belongs to the line: a press reels it in — hooking a fish that
   * bites, pulling the float from one that only nibbles. Under a screen nothing is reeled. @returns {boolean} Place was this
   */
  function rodPlace(mouse) {
    if (!fishing.out || heldItemKey() !== ROD_KEY) return false;
    draw.cancel();
    if (mouse.rightPressed && /** @type {string} */ (state) === STATE.PLAYING) reelIn();
    return true;
  }

  /**
   * §106: the rod's tip in the world (where the line starts): the far end of the rod in hand (first person or on the
   * model; avatarRenderer.heldTip), else a point before the eye or over the avatar's hand.
   * @returns {number[]}
   */
  function rodTip() {
    const third = isThirdPerson(shownView());
    if (avatarRenderer.heldKey() === ROD_KEY) {
      const t = avatarRenderer.heldTip(!third);
      if (t) return t;
    }
    const yaw = controls.yaw;
    const pitch = controls.pitch;
    const cp = Math.cos(pitch);
    const fx = -Math.sin(yaw) * cp;
    const fy = Math.sin(pitch);
    const fz = -Math.cos(yaw) * cp;
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    if (third) {
      const fl = Math.hypot(fx, fz) || 1;
      return [player.x + rx * 0.32 + (fx / fl) * 0.9, player.y + 1.95, player.z + rz * 0.32 + (fz / fl) * 0.9];
    }
    const eyeY = player.y + getEyeHeight(player);
    return [player.x + fx * 1.05 + rx * 0.32, eyeY + fy * 1.05 + 0.3, player.z + fz * 1.05 + rz * 0.32];
  }

  /** §106: let a cast go (the draw `f`, 0..1): the float flies from the rod's tip along the look; a rod wears 1 a cast. */
  function castLine(f) {
    if (!player) return;
    const yaw = controls.yaw;
    const pitch = controls.pitch;
    const cp = Math.cos(pitch);
    let [x, y, z] = rodTip();
    if (looseEnv.solid(x, y, z)) [x, y, z] = [player.x, player.y + getEyeHeight(player), player.z];
    const [vx, vy, vz] = castVelocity(-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp, f, player.vx, player.vz);
    fishing.cast(x, y, z, vx, vy, vz);
    fishingQuietSaid = false;
    if (survival.inSurvival) {
      const res = pack.damage(selected, 1);
      if (res && res.broke) {
        toolBroke(res.key);
        fishing.reset();
      }
    }
    audio.playRecipe(SOUND_THROW, 0.3 + 0.35 * f);
    avatarSwing(); // the cast is thrown through like a throw (§91)
  }

  /** §106: Place with the line out: hook a biting fish (it is caught: its drops fly to the player), else reel in. */
  function reelIn() {
    const { result, fish } = fishing.reel();
    clearFloatAt();
    const a = /** @type {*} */ (fish);
    if (result === 'caught' && a && player) {
      const res = animals.wound(a, 999, player.x, player.z);
      if (res === 'dead') {
        particles.emit('dust', a.x, a.y + 0.2, a.z, 18, { color: WATER_SPRAY, spread: 0.35 });
        animalDied(a, true);
        logLine(survival.inSurvival ? `You caught a ${animalName(a).toLowerCase()}.` : 'You caught a fish (Creative: it gives nothing).');
      }
      return;
    }
    if (result === 'spooked' && a && player) {
      animals.wound(a, 0, player.x, player.z); // it darts off (and dives, in deep water)
      showHint('Too soon: wait until the float goes right under.');
    }
    audio.playRecipe(SOUND_THROW, 0.18);
  }

  /** §106: the colour of the spray where the float lands or a fish bites. */
  const WATER_SPRAY = [0.78, 0.86, 0.95];

  /** §106: no fish is steered to the float. */
  function clearFloatAt() {
    for (const a of animals.list) if (a.floatAt) a.floatAt = null;
  }

  /** §106: the line comes in at once (the rod left the hand, sleep, death, a mode switch, a load, leaving the world). */
  function resetFishing() {
    if (!fishing.out) return;
    fishing.reset();
    clearFloatAt();
  }

  /**
   * §106, every frame of the world (both modes): the float flies, floats and waits; a fish near it is steered to it
   * (animals.js `floatAt`), nibbles and bites; the line comes in by itself when the rod is no longer in hand.
   */
  function stepFishing(dt) {
    if (!fishing.out) return;
    if (!player || !world || survival.dead || heldItemKey() !== ROD_KEY) {
      resetFishing();
      return;
    }
    const fish = net ? [] : animals.list.filter((a) => a.kind === 'fish' && !a.stranded); // a server's fish are its own
    const ev = fishing.step(dt, { getBlock: world.getBlock, player, fish });
    const b = fishing.bait();
    for (const a of fish) {
      const want = b && b.fish === a ? { x: b.x, z: b.z } : null;
      if (want) a.floatAt = want;
      else if (a.floatAt) a.floatAt = null;
    }
    const plop = (v) => audio.playRecipe(ANIMAL_SOUNDS.plop, v);
    if (ev === 'splash') {
      particles.emit('dust', fishing.x, fishing.y, fishing.z, 8, { color: WATER_SPRAY, spread: 0.15 });
      plop(0.35);
    } else if (ev === 'nibble') {
      plop(0.12);
    } else if (ev === 'bite') {
      particles.emit('dust', fishing.x, fishing.y, fishing.z, 12, { color: WATER_SPRAY, spread: 0.2 });
      plop(0.6);
    } else if (ev === 'escaped') {
      const a = /** @type {*} */ (fishing.fish);
      if (a) animals.wound(a, 0, fishing.x, fishing.z); // it takes the bait and is gone
      showHint('It got away: click the moment the float goes under.');
    } else if (ev === 'snap') {
      clearFloatAt();
      showHint('Your line came in: you walked too far from the float.');
    }
    if (fishing.onWater && fishing.quiet >= QUIET_HINT_S && !fishingQuietSaid) {
      fishingQuietSaid = true;
      showHint('No fish near the float. Try deeper water, or where you saw a fin.');
    }
  }

  /** §106: draw the line and its float (renderFrame), or hide them. */
  function syncFishing(time) {
    if (!fishingRenderer) return;
    if (!fishing.out || !player) {
      fishingRenderer.sync(null);
      return;
    }
    const tip = rodTip();
    const end = [fishing.x, fishing.y, fishing.z];
    const d = Math.hypot(end[0] - tip[0], end[1] - tip[1], end[2] - tip[2]);
    fishingRenderer.sync({
      line: lineCurve(tip, end, 16, lineSlack(d, fishing.state === 'bite' || fishing.state === 'flying')),
      x: fishing.x, y: fishing.y, z: fishing.z, dip: fishing.dip, onWater: fishing.onWater, time,
    });
  }

  /**
   * §106: the hint with the rod in hand: how to cast, then what the float is doing (tablet: Place, §97.2).
   * @returns {string}
   */
  function rodHintText() {
    if (draw.on) return drawShare() >= 1 ? 'Full cast · let go to cast' : 'Casting · let go to cast';
    switch (fishing.state) {
      case 'flying': return 'Fishing Rod · the float is out';
      case 'float':
      case 'coming': return fishing.quiet >= QUIET_HINT_S ? 'No fish near the float · RMB: reel in' : 'Fishing Rod · wait for a bite · RMB: reel in';
      case 'nibble': return 'Something is nibbling · wait for the float to go under';
      case 'bite': return 'Bite! · RMB now to hook it';
      case 'ground': return 'The float is on dry land · RMB: reel in';
      default: return 'Fishing Rod · Hold RMB to cast, let go to cast it out';
    }
  }

  // ---- §103 the Spyglass ----------------------------------------------------------------------------------------

  /** §103: a Spyglass is carried — Survival: anywhere in the pack; Creative: on the Creative hotbar (an item pick, §98). */
  function spyglassCarried() {
    if (!player || survival.dead) return false;
    return carriesSpyglass({ survival: survival.inSurvival, count: (k) => pack.count(k), hotbar });
  }

  /**
   * §103: Place with the Spyglass in hand looks through it while held (both modes; spyglass.glassPlace). A press on a
   * circuit control without Shift, and the hold the control latch keeps on it, are left to the control (a Push Button
   * stays pressed and the glass stays down). @returns {boolean} Place was this
   */
  function glassPlaceStep(mouse) {
    const inHand = heldItemKey() === SPYGLASS_KEY;
    if (inHand) draw.cancel(); // a draw under way when the hand changed to the glass is let go
    const shift = controls.isDown('ShiftLeft') || controls.isDown('ShiftRight');
    const control = !!mouse.rightPressed && !!hit && !shift && latchEnv.isControl(hit.blockId);
    const g = glassPlace({ inHand, rightPressed: !!mouse.rightPressed, right: !!mouse.right, control, latched: controlLatch.on });
    glassPlaceHeld = g.held;
    return g.mine;
  }

  /** §103: leaving a world puts the glass down at once: the view, the look's speed and the eyepiece are back to rest. */
  function resetSpyglass() {
    spyglass.reset();
    glassPlaceHeld = false;
    controls.setLookScale(1);
    hud.setSpyglass(null);
  }

  /**
   * §103, every frame (renderFrame, before the camera): the glass is up while it is carried and Z or Place (with it in
   * hand) is held while playing, or while the zoom command keeps it up; the view eases to its power, the look slows by
   * it and the eyepiece darkens round the screen.
   */
  function stepSpyglass(dt) {
    const playing = /** @type {string} */ (state) === STATE.PLAYING;
    const held = playing && (controls.isDown(ZOOM_KEY) || (glassPlaceHeld && heldItemKey() === SPYGLASS_KEY));
    if (!playing) glassPlaceHeld = false;
    spyglass.step(dt, { carried: spyglassCarried(), held });
    controls.setLookScale(spyglass.lookScale());
    const dark = spyglass.vignette();
    hud.setSpyglass(dark > 0 ? { amount: dark, zoom: spyglass.zoom } : null);
  }

  /** §103: the hint with the Spyglass in hand, when nothing else is said (a tablet: the Zoom button, not the wheel). */
  function glassHintText() {
    if (heldItemKey() !== SPYGLASS_KEY) return null;
    return glassHint(spyglass, touchOn);
  }

  /** §111: Place with a vehicle in hand stands it on the ground. @returns {boolean} Place was this */
  function vehiclePlaceStep(mouse) {
    if (!VEHICLE_KEYS.includes(heldItemKey() ?? '')) return false;
    draw.cancel();
    const shift = controls.isDown('ShiftLeft') || controls.isDown('ShiftRight');
    if (controlLatch.on || (!!mouse.rightPressed && !!hit && !shift && latchEnv.isControl(hit.blockId))) return false;
    return vehicleControl.placeStep(mouse);
  }

  /**
   * §110.6: Place with the Portal Gun in hand fires it (both modes), once a press. A press on a circuit control without
   * Shift, and the hold the control latch keeps on it, are left to the control. @returns {boolean} Place was this
   */
  function gunPlaceStep(mouse) {
    if (heldItemKey() !== PORTAL_GUN_KEY) return false;
    draw.cancel();
    const shift = controls.isDown('ShiftLeft') || controls.isDown('ShiftRight');
    if (controlLatch.on || (!!mouse.rightPressed && !!hit && !shift && latchEnv.isControl(hit.blockId))) return false;
    if (mouse.rightPressed) firePortalGun();
    return true;
  }

  /**
   * §110.6: one shot. The shot flies straight along the look to the first solid block within PORTAL_GUN_RANGE and the
   * mouth opens touching it (its centre one radius out along the face it landed on); with nothing in the way it opens in
   * the air at that range. The capacitor then takes PORTAL_GUN_COOLDOWN_S to charge again. A mouth that would open on
   * top of the shooter (nearer than PORTAL_GUN_NEAR) is refused. @returns {boolean} a wormhole was opened
   */
  function firePortalGun() {
    if (!world || !player) return false;
    if (fxTime < gunReadyAt) return false;
    const eyeY = player.y + getEyeHeight(player);
    const d = lookVector(controls.yaw, controls.pitch, gunDir);
    const ray = raycastHex(world.getBlock, player.x, eyeY, player.z, d[0], d[1], d[2], PORTAL_GUN_RANGE, isSolid);
    const dist = ray ? ray.distance : PORTAL_GUN_RANGE;
    let x = player.x + d[0] * dist;
    let y = eyeY + d[1] * dist;
    let z = player.z + d[2] * dist;
    if (ray && ray.face >= 0) {
      x += ray.nx * PORTAL_RADIUS;
      y += ray.ny * PORTAL_RADIUS;
      z += ray.nz * PORTAL_RADIUS;
    }
    y = Math.max(PORTAL_RADIUS, Math.min(WORLD_HEIGHT - PORTAL_RADIUS, y));
    if (Math.hypot(x - player.x, y - eyeY, z - player.z) < PORTAL_GUN_NEAR) {
      showHint('Too close: aim the Portal Gun farther away');
      playCircuitSound('relayClick', player.x, eyeY, player.z, 0.5);
      return false;
    }
    gunReadyAt = fxTime + PORTAL_GUN_COOLDOWN_S;
    const shot = portals.shoot(x, y, z, shotHold(Math.random()));
    playCircuitSound('sparkZap', player.x, eyeY, player.z, 0.7);
    // the bolt: a line of teal sparks from the hand to the mouth
    const n = Math.max(3, Math.min(14, Math.round(dist / 3)));
    for (let i = 1; i <= n; i++) {
      const k = (i / (n + 1)) * dist;
      particles.emit('sparks', player.x + d[0] * k, eyeY - 0.25 + d[1] * k, player.z + d[2] * k, 2, { color: [0.45, 1, 0.94], speed: 0.6, spread: 0.15 });
    }
    gunPairedShot = shot.mate !== null;
    return true;
  }

  /** §110.6: the hint with the Portal Gun in hand, when nothing else is said. */
  function gunHintText() {
    if (heldItemKey() !== PORTAL_GUN_KEY) return null;
    const use = touchOn ? 'Place' : 'right-click';
    if (fxTime < gunReadyAt) return gunPairedShot ? 'Portal Gun · the two mouths are joined: walk in' : `Portal Gun · charging · ${use} again to join a second mouth to this one`;
    return `Portal Gun · ${use}: open a wormhole where you aim (it lasts a few seconds)`;
  }

  /** Put one `key` into the selected slot when it is empty (a drunk pot comes back into the hand), else anywhere. */
  function giveToHand(key) {
    if (!pack.slots[selected]) pack.setSlot(selected, { k: key, n: 1 });
    else giveStacks([{ k: key, n: 1 }]);
  }

  /** §66: once a session, after raw water poisoned the player: boil it. */
  let boilTipShown = false;
  function boilTip() {
    if (boilTipShown) return;
    boilTipShown = true;
    logLine(BOIL_TIP, false, INTRO_LINE_MS);
  }

  /** "Your Flint Axe broke." and the snap (§5.3). */
  function toolBroke(key) {
    logLine(`Your ${itemName(key)} broke.`);
    audio.playToolBreak();
  }

  /**
   * `n` wear on the selected tool (§6.1 step 6; §99: a dig wears by harvest.digWear): on a dig only a digging tool wears
   * (axe, shovel, pick, knife, hammer), on a blow everything but the kiln kit — a spear digs nothing and a crucible in the
   * hand must not be used up by digging clay. Nothing for a bare hand or a non-tool item.
   * @param {'dig'|'strike'} how @param {number} [n]
   */
  function wearSelectedTool(how, n = 1) {
    const s = pack.slots[selected];
    if (!s || maxDurability(s.k) === 0 || !(n > 0)) return;
    const tool = pack.toolAt(selected);
    if (how === 'dig' ? !wearsFromDigging(tool) : !wearsFromStriking(tool)) return;
    const res = pack.damage(selected, n);
    if (res && res.broke) toolBroke(res.key);
  }

  // ---- Survival: damage, death and waking (§2.4, §2.5) ----------------------------------------------

  /** Instant damage (§9.5 hurt): only while Survival is active; a lethal one only sets pendingDeath (never die() here). */
  function hurt(amount, cause) {
    if (!survival.active || !(amount > 0)) return;
    // §111: aboard, the hull takes what strikes from outside
    if ((cause === 'zombie' || cause === 'bear' || cause === 'blast' || cause === 'log' || cause === 'crush') && vehicleControl.shield(amount)) return;
    if (survival.damage(amount, cause)) {
      pendingDeath ??= cause; // die() closes the book itself without resuming play (no pointer lock under the death screen)
      return;
    }
    hurtFeedback(amount);
    closeRusticBook(); // §14.1: taking damage closes the field book
  }

  /** The hurt flash `min(1, 0.4 + dmg / 20)` and a hurt sound at most once per HURT_SOUND_GAP_S (§2.4). */
  function hurtFeedback(dmg) {
    hurtFlash = Math.max(hurtFlash, Math.min(1, 0.4 + dmg / 20));
    if (fxTime - hurtSoundAt >= HURT_SOUND_GAP_S) {
      hurtSoundAt = fxTime;
      audio.playHurt(1);
    }
  }

  /** A checkpoint (§2.5): run a pending death. @returns {boolean} the player died (the frame must end) */
  function checkDeath() {
    if (pendingDeath === null) return false;
    const cause = pendingDeath;
    pendingDeath = null;
    if (!survival.inSurvival || state === STATE.DEAD || !player) return false;
    die(cause);
    return true;
  }

  /**
   * §2.5 die(cause): close the pack screen, leave Your Belongings, then the death state, screen, sound and a save. Runs only
   * from the frame's checkpoints.
   */
  function die(cause) {
    loose.release(); // §60: what was flying to the player falls where it is
    if (riding) dismountHorse();
    if (vehicleControl.riding()) vehicleControl.leave(); // §111
    // 1. The screen open over the running world: the pack screen (its cursor stack goes back first; overflow is lost), the
    // field book, or the device panel (its label flushes as it closes; its key capture goes with it).
    const open = screenClosedOnDeath(state);
    if (open === 'pack') closePack(false);
    else if (open === 'book') {
      setState(STATE.PLAYING); // first, so the book's onClose does not try to resume play
      handbookUI.close();
    } else if (open === 'device') closeDevicePanel(false); // still DEVICE: its label flushes; the death state follows
    // 2. The belongings: every pack and worn stack (the Handbook stays, §14.2) into a REMAINS cell — beyond MAX_CONTAINERS.
    const stacks = pack.dumpAll();
    /** @type {[number, number, number]|null} */
    let cell = null;
    if (stacks.length > 0 && cause !== 'blackhole' && cause !== 'void') {
      const [fq, fr] = worldToHex(player.x, player.z);
      const c = chooseBelongingsCell(world.getBlock, fq, Math.floor(player.y + 1e-3), fr);
      if (c && world.hasChunkAtCell(c[0], c[2]) && world.setBlock(c[0], c[1], c[2], BLOCK.REMAINS)) {
        containers.addRemains(c[0], c[1], c[2], stacks);
        cell = c;
      }
    }
    // 3. The state.
    survival.dead = cause;
    if (survival.vitals.health > 0) survival.vitals.health = 0;
    survival.deaths++;
    craftQueue.clear();
    resetSurvivalInput();
    leftHold.held = 0;
    placeHeld = 0;
    setState(STATE.DEAD); // before unlock(): the lock-change handler must not read 'playing' (pitfall 24)
    controls.setEnabled(false);
    controls.unlock();
    hud.setTargetHint(null);
    hud.setActionProgress(null);
    renderer.setDigProgress(null, 0);
    const text = deathScreenText(cause, cell, stacks.length > 0);
    menus.showDeath(text.title, text.detail, text.where || undefined);
    audio.playDeath();
    doSave(false);
  }

  /** The death screen again for a save that was left dead (§2.5 step 6): the nearest belongings are named, if any. */
  function showDeathAfterLoad() {
    const cause = survival.dead ?? 'command';
    /** @type {[number, number, number]|null} */
    let cell = null;
    let best = Infinity;
    for (const e of containers.entries.values()) {
      if (e.kind !== 'remains') continue;
      const [x, z] = hexToWorld(e.q, e.r);
      const d = Math.hypot(x - player.x, e.y - player.y, z - player.z);
      if (d < best) {
        best = d;
        cell = [e.q, e.y, e.r];
      }
    }
    const text = deathScreenText(cause, cell);
    menus.showDeath(text.title, text.detail, text.where || undefined);
  }

  /**
   * "Wake up" (§2.5 step 5): the waking values, then the Sleeping Hide (its chunk loaded for up to 200 ms behind the death
   * screen) or green land near the world spawn, out of black holes' reach; fallGrace; back to playing.
   */
  function wake() {
    if (state !== STATE.DEAD || !world || !player) return;
    survival.respawn();
    ensureHandbook(pack); // §14.2: back if it went missing
    /** @type {number[]|null} */
    let pos = null;
    const sp = survival.spawn;
    if (sp) {
      const [hx, hz] = hexToWorld(sp[0], sp[2]);
      const start = now();
      while (!world.hasChunkAtCell(sp[0], sp[2]) && now() - start < 200) world.update(hx, hz);
      if (!world.hasChunkAtCell(sp[0], sp[2])) {
        pos = [hx, sp[1] + 1, hz]; // still loading: trust the hide
      } else if (spotOf(world.getBlock(sp[0], sp[1], sp[2]))) { // §87: the Sleeping Hide, or a bed
        // on top of a solid spot (the hide, a metre high); in the cell of one you walk over (a bed)
        const fy = findFreeY(world.getBlock, hx, hz, isSolid(world.getBlock(sp[0], sp[1], sp[2])) ? sp[1] + 1 : sp[1], 3);
        if (fy !== null) pos = [hx, fy, hz];
      } else {
        survival.spawn = null;
        logLine(SLEEP_LINES.gone);
      }
    }
    if (!pos) pos = blackHoles.respawnPoint(world.findSurvivalSpawn(), blackHoleWorld);
    game.teleport(pos[0], pos[1], pos[2]); // sets fallGrace and clears landSpeed
    hurtFlash = 0;
    menus.hideDeath();
    enterPlayingFromModal();
    doSave(false);
  }

  /** Forget every in-progress dig, use, hold and draw (§100: let go without a throw), and the action ring. */
  function resetSurvivalInput() {
    digState.reset();
    useState.reset();
    holdState.reset();
    draw.cancel();
    resetFishing(); // §106: the line comes in
    digHit = null;
    digProgress = 0;
    digAdvanced = false;
    digPackFull = false;
    useProgress = null;
    holdProgress = null;
    attackHeld = 0;
    rRepeat = 0;
  }

  // ---- Survival: switching modes (§1.1–§1.3) --------------------------------------------------------

  /** Queue a switch (the pause menu, the console and ?mode all come here); applied at the top of the next frame. */
  function requestMode(mode) {
    if (mode !== 'creative' && mode !== 'survival') return;
    pendingModeSwitch = { mode };
  }

  /**
   * Apply the queued switch (§9.5 top of the frame): close an open console or editor, then either switch in place or — a
   * generation-1 world going to Survival — upgrade it, which reloads the world. @returns {boolean} the world was replaced
   */
  function applyModeSwitch() {
    const { mode } = /** @type {{ mode: 'creative'|'survival' }} */ (pendingModeSwitch);
    pendingModeSwitch = null;
    if (!world || !player || survival.dead) return false;
    if (state === STATE.CONSOLE) closeConsole();
    if (state === STATE.EDITOR) closeEditor();
    if (mode === survival.mode) return false;
    if (mode === 'survival' && world.gen < 2) {
      upgradeToGen2();
      return true;
    }
    enterMode(mode);
    return false;
  }

  /** §1.3 the upgrade, exactly: gen and mode reach the store together, then the world reloads from that save. */
  function upgradeToGen2() {
    const data = /** @type {SaveData} */ (buildSaveData());
    data.gen = GEN_LATEST;
    data.mode = 'survival';
    data.player.flying = false;
    if (!params.nosave) {
      const res = saveSlot(currentSlot, data);
      if (!res.ok) hud.showSaveToast(saveFailMessage(res.reason), true);
    }
    upgradeNotePending = true;
    startLoading(world.seed, data);
  }

  /** §1.2 a switch in place: Survival begins (or comes back as it was left) or freezes; the HUD follows next frame. */
  function enterMode(mode) {
    const hadState = survival.hasState;
    if (!survival.setMode(mode)) return;
    if (mode === 'survival') {
      if (!hadState) {
        pack.clear();
        sayBeginLines(ensureHandbook(pack));
      }
      player.flying = false;
      player.landSpeed = 0;
      survival.fallGrace = true;
      climateSample = null;
    } else {
      craftQueue.clear();
      pendingDeath = null;
      if (state === STATE.PACK) closePack();
      loose.release(); // §60: Creative collects nothing; real items wait on the ground for Survival
    }
    resetSurvivalInput();
    updateHit();
    hud.showSaveToast(mode === 'survival' ? 'Survival' : 'Creative');
    if (state === STATE.PAUSED) {
      menus.setModeState(mode);
      menus.setPhysicsState(physicsMenuState());
    }
    doSave(false);
  }

  /** The §1.2 chat lines for a survival state that has just begun (§14.2's Handbook sentence when one was given). */
  function sayBeginLines(handbookGiven) {
    const [q, r] = worldToHex(player.x, player.z);
    const [gx, , gz] = world.findSurvivalSpawn();
    // The intro is the only pointer to the Handbook, so it outlives an ordinary chat line (INTRO_LINE_MS, §1.2).
    for (const line of survivalIntroLines(world.getBiome(q, r), worldToHex(gx, gz), handbookGiven)) logLine(line, false, INTRO_LINE_MS);
  }

  // ---- Survival: the target hint (§9.5 targetHintText) -----------------------------------------------

  /** @returns {import('./survivalControl.js').InteractAction|null} what R would do now (§9.4) */
  function interactAction() {
    interactCtx.hit = hit;
    interactCtx.waterHit = waterHit;
    interactCtx.headInWater = Boolean(player && player.headInWater);
    interactCtx.selectedKey = selectedKey();
    return interactKind(interactCtx); // §14.2 priority 10: with the Handbook in hand and nothing else to do → `read`
  }

  /** @returns {string|null} the Survival target hint */
  function survivalHintText() {
    if (litTarget) return 'lit keg · left-click: put it out';
    if (zombieTarget) return strikeInReach(zombieTarget) ? 'Zombie · click: hit it' : tooFarHint('Zombie');
    if (pigTarget && !strikeInReach(pigTarget)) return throwWords() ? `${animalName(pigTarget.pig)} · ${throwWords()}` : tooFarHint(animalName(pigTarget.pig));
    if (pigTarget) return pigHint(pigTarget.pig);
    if (animalTarget) return animalHint(animalTarget.animal);
    const staring = watchingAnimal(); // §100: one is staring at the hunter, though the crosshair is elsewhere
    if (staring) return `The ${animalName(staring)} is watching you — keep still`;
    if (draw.on) return drawHintText(); // §100: while drawing, how to let go
    if (hit && hit.blockId === BLOCK.SNARE) return 'Snare · R with food in hand: bait it';
    if (hit && hit.blockId === BLOCK.SNARE_BAITED) return 'Baited Snare · animals nearby will come to it';
    if (hit && hit.blockId === BLOCK.SNARE_SPRUNG) return 'Sprung Snare · it holds what it caught for a while';
    // v0.14 (§76 fauna)
    if (hit && hit.blockId === BLOCK.GROUND_NEST_EMPTY) return 'Empty Nest · a hen left in peace lays in it again';
    if (digPackFull && digState.active) return HINT.packFull;
    if (digState.active && hit && deepHint(hit.blockId)) return deepHint(hit.blockId); // §85: a spring cannot be dug out
    const act = interactAction();
    if (act) {
      switch (act.kind) {
        case 'fire_put':
        case 'fire_feed':
        case 'fire_take':
        case 'fire_hint':
          return rainFireHint(campfireHintText(act), act); // §84: `… · the rain will put it out`
        case 'pit_take':
        case 'pit_relight':
        case 'pit_hint':
          return pitHintText(act, act.kind === 'pit_take' ? pitStatus(act) : '');
        case 'pick':
          // §70: the loose stones that show a dark flint nodule hold flint, and say so.
          if (act.id === BLOCK.LOOSE_STONES) return flintAt(act.q, act.r) ? 'Loose Stones with Flint · R: pick' : 'Loose Stones · R: pick';
          if (act.id === BLOCK.GROUND_NEST) return 'Ground Nest · R: take the eggs'; // v0.14 (§76 fauna)
          return `${getBlockDef(/** @type {number} */ (act.id)).displayName} · R: pick`;
        case 'read':
          return 'Handbook · R: read';
        case 'drink_here':
          return waterHint(qualityHere(), false, depthHere());
        case 'hide':
          return sleepSpotHint(act); // §87: `Sleeping Hide · R: sleep · secure here` / `… · not secure: …`
        case 'water_crop':
          return waterCropHint(act); // §85: `… · R: water it`
        case 'tap_hint':
          // §99.4: chopping a birch with a stone axe says so, as an oak does; otherwise how to tap its sap
          return digSlowHint(digState, hit, selectedTool()) ?? /** @type {string} */ (act.hint);
        default:
          if (act.hint) return act.hint;
      }
    }
    const h = hit;
    const throwFirst = throwHintFirst(digState, heldItemKey()); // §100.2: a spear, a dart or a bow, and no dig under way
    if (h) {
      const burning = burningKegHint(h, blockPhysics ? blockPhysics.explosions : null);
      if (burning) return burning; // before the tool requirement: a left press puts it out with any tool or none
      // §80: a planted seed or a sprout says what it has: `Planted Wild Carrot · watered`, `… · needs open sky`
      const crop = cropOfBlock(h.blockId);
      if (crop) return cropHintText(h, crop);
      // §100.2: how it is thrown, before the hand's words below (a keg, a control or a rune block still says its own)
      if (throwFirst) return blockHintText() ?? drawHintText();
      const tool = selectedTool();
      if (!canHarvest(h.blockId, tool)) {
        const need = harvestHint(h.blockId);
        if (need) return need;
      }
      // §6.2: the Handbook's bare-hand targets that R does not pick say how they are taken (`Tussock Grass · hold LMB: pull`)
      const gather = handGatherHint(h.blockId);
      if (gather) return gather;
      // §80: seed in hand over ground it will not grow in (`Carrot Seeds grow in grass or dirt`)
      if (h.face === FACE_TOP) {
        const wrong = wrongGroundHint(world.getBlock, selectedKey(), h.q, h.y, h.r);
        if (wrong) return wrong;
      }
      const slow = digSlowHint(digState, h, tool); // §99.4: while digging it, `Oak Log · slow with a stone axe`
      if (slow) return slow;
    } else if (brickHit && !throwFirst) {
      // §93: a brick says what digs it, like its hex (§99.4: and, while dug, when that is slow)
      const tool = selectedTool();
      const need = canHarvest(brickHit.blockId, tool) ? digSlowHint(digState, brickDigTarget(brickHit), tool) : harvestHint(brickHit.blockId);
      if (need) return need;
    }
    return vehicleHintText() ?? blockHintText() ?? drawHintText() ?? glassHintText() ?? gunHintText(); // §111 a vehicle; §100: thrown by holding Place; §103 the glass; §110.6 the gun
  }

  /**
   * §80: the hint of the planted cell or sprout under the crosshair. Looking for water round it is a few hundred cell
   * reads, so the answer is kept for FARM_HINT_S while the crosshair stays on the same block.
   * @param {RaycastHit} h @param {import('./farming.js').CropDef} crop @returns {string|null}
   */
  function cropHintText(h, crop) {
    const key = `${h.q},${h.y},${h.r},${h.blockId}`;
    if (key !== cropHintKey || !(fxTime - cropHintAt < FARM_HINT_S)) {
      cropHintKey = key;
      cropHintAt = fxTime;
      cropHint = farmHint(h.blockId, cropState(world.getBlock, waterQualityOf, h.q, h.y, h.r, crop, rainedOn));
    }
    return cropHint;
  }

  /** What a cold pit still holds (`fireHint` of its spots), for `pitHintText`. @param {import('./survivalControl.js').InteractAction} act */
  function pitStatus(act) {
    return fireHint(fireSlots.view(/** @type {number} */ (act.q), /** @type {number} */ (act.y), /** @type {number} */ (act.r)));
  }

  /** `Campfire · 3 roasting (next 14 s) · 2 done · fuel 4:10 · R: take` (§4.4). */
  function campfireHintText(act) {
    const view = fireSlots.view(/** @type {number} */ (act.q), /** @type {number} */ (act.y), /** @type {number} */ (act.r));
    const status = fireHint(view);
    const head = status ? `Campfire · ${status}` : 'Campfire';
    switch (act.kind) {
      case 'fire_put':
        return `${head} · R: ${act.spot === 'skewer' ? 'put it on a skewer' : 'set it in the embers'}`;
      case 'fire_feed': {
        const fuel = view ? view.fuel : null;
        if (fuel === null) return `${head} · ${HINT.noFuel}`;
        if (fuel >= CAMPFIRE_FUEL_MAX_S) return `${head} · ${HINT.fullyFed}`;
        return `${head} · R: feed the fire`;
      }
      case 'fire_take':
        return `${head} · R: take`;
      default:
        return status ? `${head} · hold food or a pot and press R` : HINT.fire;
    }
  }

  // ---- §83: water that runs out (waterBodies.js reads the world through `waterWorld`; every write is a lazy setBlock) ----

  /** How waterBodies.js reads this world: the blocks, where the streams run, what a cell was generated as, the salt biomes. */
  const waterWorld = {
    peek: peekBlockFn,
    get springLevelAt() {
      return blockPhysics ? blockPhysics.fluids.springLevelAt : null;
    },
    /** §93.9: the brick pieces over a cell (water stands in gaps and crosses only the faces brickwork leaves open) */
    get cover() {
      return blockPhysics ? blockPhysics.fluids._cover() : null;
    },
    originAt: (q, y, r) => world.originAt(q, y, r),
    saltyAt: (q, r) => isSaltyBiome(world.getBiome(q, r)),
    /** The cells of a loaded column straight from its chunk (the cycle looks down 48 whole columns a second). */
    column: (q, r, out) => {
      const cq = Math.floor(q / CHUNK_SIZE);
      const cr = Math.floor(r / CHUNK_SIZE);
      const chunk = world.getChunk(cq, cr);
      if (!chunk) return false;
      out.blocks = chunk.blocks;
      out.base = ((q - cq * CHUNK_SIZE) * CHUNK_SIZE + (r - cr * CHUNK_SIZE)) * WORLD_HEIGHT;
      return true;
    },
  };
  /** @type {Map<string, import('./waterBodies.js').WaterInfo|null>} `waterAt` answers of the world as it stands (editVersion) */
  const waterInfoMemo = new Map();
  let waterInfoVersion = -1;

  /**
   * What the water in cell (q, y, r) is (waterBodies.waterAt): its quality, the depth of the pool it is taken from, whether
   * that is the sea or running water. Remembered until the world changes (the hint asks every frame).
   * @returns {import('./waterBodies.js').WaterInfo|null} null when the cell holds no water
   */
  function waterInfoAt(q, y, r) {
    if (world.editVersion !== waterInfoVersion || waterInfoMemo.size > 4096) {
      waterInfoMemo.clear();
      waterInfoVersion = world.editVersion;
    }
    const key = `${q},${y},${r}`;
    let info = waterInfoMemo.get(key);
    if (info === undefined) {
      info = waterAt(waterWorld, q, y, r);
      waterInfoMemo.set(key, info);
    }
    return info;
  }

  /**
   * §76, §83: what the water in cell (q, y, r) is to drink — 'tainted' for a tainted source and for flowing or falling
   * water traced back to one, else 'salt' for the sea (whatever the biome of the column) and for water generated in an
   * OCEAN / BEACH column — never running water, which crosses the beach fresh — else 'fresh'.
   * @returns {import('./survivalControl.js').WaterQuality}
   */
  function waterQualityOf(q, y, r) {
    const info = waterInfoAt(q, y, r);
    return info ? info.quality : 'fresh';
  }

  /** @returns {number} §83: the depth of the pool the water in cell (q, y, r) is taken from — 3 full, 2 low, 1 shallow, 0 none */
  function waterDepthOf(q, y, r) {
    const info = waterInfoAt(q, y, r);
    return info ? info.depth : 0;
  }

  /** @returns {[number, number, number]} the cell round the player's head (drinking with the head under water) */
  function headCell() {
    const [q, r] = worldToHex(player.x, player.z);
    return [q, Math.floor(player.y + getEyeHeight(player)), r];
  }

  /** @returns {import('./survivalControl.js').WaterQuality} the water round the player's head */
  function qualityHere() {
    return waterQualityOf(...headCell());
  }

  /** @returns {number} the depth of the pool the water round the player's head is taken from */
  function depthHere() {
    return waterDepthOf(...headCell());
  }

  /**
   * §83: `gulps` gulps are taken from the water in cell (q, y, r) — 1 for a drink, POT_GULPS for a pot. The pool it comes
   * from may drop a level (waterBodies.drawWater); the sea and running water never do.
   */
  function useWater(q, y, r, gulps) {
    const draw = drawWater(waterWorld, q, y, r, gulps, Math.random);
    if (draw && draw.dropped && applyWaterWrites(world, draw.writes) > 0) waterCycle.used();
  }

  /**
   * §83, once a second in Survival (and from the debug handle's waterStep): one step of the water cycle round the player,
   * with the weather of `env`. @returns {import('./waterBodies.js').CycleEvent|null} what happened, already written
   */
  function waterSecond(dt, random, env = waterEnv) {
    const [q, r] = worldToHex(player.x, player.z);
    const ev = waterCycle.step(dt, random, { ...waterWorld, isLoadedCell: isLoadedCellFn, q, r }, env);
    if (ev) applyWaterWrites(world, ev.writes);
    aquiferSecond(dt, random, q, r, env); // §89: the aquifers round the player feed the water on them
    return ev;
  }

  // ---- §89: the aquifer (waterBodies.js feedStep; the cycle finds the aquifers in the loaded chunks' blocks) ----

  /** How the aquifers' step reads this world round column (q, r): waterWorld, and the blocks of a loaded chunk. */
  function aquiferWorld(q, r) {
    return { ...waterWorld, isLoadedCell: isLoadedCellFn, q, r, chunkBlocks: (cq, cr) => world.getChunk(cq, cr)?.blocks ?? null };
  }

  /** §89, from waterSecond: one step of the aquifers within CYCLE_RANGE of column (q, r); their writes are lazy block changes. */
  function aquiferSecond(dt, random, q, r, env) {
    for (const ev of waterCycle.feed(dt, random, aquiferWorld(q, r), env)) applyWaterWrites(world, ev.writes);
  }

  /**
   * §89, the debug handle's `aquiferNear(radius)`: the aquifers within `radius` cells of the player (CYCLE_RANGE when not
   * given; at most AQUIFER_NEAR_MAX), nearest first, each with what it feeds (waterBodies.aquiferInfo, in the season now).
   * @returns {(import('./waterBodies.js').AquiferInfo & { distance: number })[]|null} null without a world
   */
  function aquiferNear(radius) {
    if (!world || !player) return null;
    const R = radius === undefined ? CYCLE_RANGE : Math.max(0, Math.min(AQUIFER_NEAR_MAX, Math.floor(Number(radius)) || 0));
    const [q, r] = worldToHex(player.x, player.z);
    const w = aquiferWorld(q, r);
    const cells = waterCycle.aquifers.near(w, q, r, R);
    const out = [];
    for (let i = 0; i < cells.length; i += 3) out.push({ ...aquiferInfo(w, cells[i], cells[i + 1], cells[i + 2], waterEnv), distance: hexLength(cells[i] - q, cells[i + 2] - r) });
    return out.sort((a, b) => a.distance - b.distance);
  }

  // ---- Survival: R (§9.4 priorities) -----------------------------------------------------------------

  /** R kinds that repeat while R is held (§4.4: put and feed every 0.25 s; gulps are throttled by GULP_GAP_S). */
  const R_REPEATS = new Set(['fire_put', 'fire_feed', 'drink', 'drink_here']);

  /**
   * R in Survival: tap and relight are held (holdState); put, feed and drinking repeat while held; anything else acts on the
   * press. With nothing to do, the rune, then the keg or charge explanation (interactTarget; the parts' own R actions and
   * the pocket key came earlier, as interactKind's `circuit` and `pocket` kinds, DESIGN-circuits §4.9).
   */
  function survivalR(pressed, dt) {
    const held = controls.isDown('KeyR');
    const act = interactAction();
    if (act && (act.kind === 'tap' || act.kind === 'pit_relight')) {
      const use = { kind: act.kind, key: selectedKey(), needS: act.needS ?? 0, target: [act.q, act.y, act.r], repeat: false };
      const res = holdState.step(dt, /** @type {*} */ (use), held || pressed);
      holdProgress = held || pressed ? res.progress : null;
      if (res.done) {
        holdProgress = null;
        doHoldAction(act);
      }
      return;
    }
    holdState.step(dt, null, false);
    holdProgress = null;
    if (pressed) {
      rRepeat = 0;
      if (act) doInteract(act);
      else interactTarget();
    } else if (held && act && R_REPEATS.has(act.kind)) {
      rRepeat += dt;
      if (rRepeat >= R_REPEAT_S) {
        rRepeat -= R_REPEAT_S;
        doInteract(act);
      }
    } else {
      rRepeat = 0;
    }
  }

  /** One R action (§4, §5.6, §6.4, §7.1). */
  function doInteract(act) {
    const { q, y, r } = /** @type {{q: number, y: number, r: number}} */ (act);
    switch (act.kind) {
      case 'fire_put': {
        const [fx, fz] = hexToWorld(q, r);
        const spot = fireSlots.put(q, y, r, act.key, Math.atan2(player.z - fz, player.x - fx));
        if (spot < 0) {
          showHint(HINT.fire);
          return;
        }
        pack.consume(selected, 1);
        audio.playClick();
        return;
      }
      case 'fire_feed': {
        const res = fireSlots.addFuel(q, y, r, act.seconds);
        if (res === 'ok') {
          pack.consume(selected, 1);
          audio.playCrackle(1);
          const [fx, fz] = hexToWorld(q, r);
          particles.emit('sparks', fx, y + 0.4, fz, 6, { speed: 0.4 });
        } else {
          showHint(res === 'full' ? HINT.fullyFed : HINT.noFuel);
        }
        return;
      }
      case 'fire_take':
      case 'pit_take': {
        const from = screenPointOfCell(q, y, r);
        const taken = fireSlots.takeReady(q, y, r, (k) => pack.add({ k, n: 1 }) === null);
        if (taken.length === 0) {
          showHint(HINT.packFull);
          return;
        }
        for (const s of taken) hud.addPickup(s.k, s.n, from);
        audio.playPick();
        return;
      }
      case 'pick':
        pickAt(q, y, r, /** @type {number} */ (act.id));
        return;
      case 'basket':
        if (!containers.ensureBasket(q, y, r)) {
          showHint(HINT.basketFull);
          return;
        }
        openPack({ container: [q, y, r] });
        return;
      case 'belongings': {
        const res = containers.takeAll(q, y, r, pack);
        const from = screenPointOfCell(q, y, r);
        for (const s of res.moved) hud.addPickup(s.k, s.n, from);
        if (res.empty) {
          playerSetBlock(q, y, r, BLOCK.AIR); // emptied: the heap is gone (§2.5)
          audio.playPick();
        } else {
          showHint(res.moved.length ? 'Your pack is full: the rest is still there' : HINT.packFull);
          if (res.moved.length) audio.playPick();
        }
        return;
      }
      case 'hide':
        sleepOn(q, y, r); // §87: the waking place as before, and now a place to sleep
        return;
      case 'station':
        openPack({ tab: act.station });
        return;
      case 'station_far':
        return; // the target hint says to step closer (§7.2): Making would only grey every card of that workplace
      case 'fill': {
        if (selectedKey() !== 'clay_pot') return;
        // §76 water: the pot holds what the water is — Pot of Water, Pot of Seawater or Pot of Tainted Water
        const quality = act.quality ?? waterQualityOf(q, y, r);
        pack.consume(selected, 1);
        giveToHand(WATER_POTS[quality]);
        useWater(q, y, r, POT_GULPS); // §83: a pot takes POT_GULPS gulps out of the pool
        audio.playPick();
        return;
      }
      case 'drink':
      case 'drink_here': {
        if (fxTime - gulpAt < GULP_GAP_S) return;
        gulpAt = fxTime;
        const quality = act.kind === 'drink' ? (act.quality ?? waterQualityOf(q, y, r)) : qualityHere();
        if (act.kind === 'drink') useWater(q, y, r, 1); // §83: a gulp is taken out of the pool
        else useWater(...headCell(), 1);
        const line = survival.drink(quality, Math.random);
        audio.playDrink();
        if (line) logLine(line);
        if (line === SICK_MESSAGE) boilTip(); // §66: the first raw-water poisoning says how to make water safe
        return;
      }
      case 'read':
        openBook();
        return;
      case 'circuit': {
        // §8.3: a fuse lit by hand wears the Fire Drill once (interactKind only offers it with one in the pack).
        if (!circuits) return;
        const isFuse = world.getBlock(q, y, r) === BLOCK.POWDER_FUSE;
        const res = circuits.interact(q, y, r, 'r');
        if (!res) return;
        afterPartAction(/** @type {RaycastHit} */ (hit ?? { q, y, r, blockId: world.getBlock(q, y, r) }), res);
        if (isFuse && res.ok) {
          const used = pack.useTool('firestarter', 0);
          if (used && used.broke) toolBroke(used.key);
        }
        return;
      }
      case 'pocket':
        pocketSend();
        return;
      case 'plant':
        plantSeed(q, y, r);
        return;
      case 'draw':
        homesteadDraw(/** @type {*} */ (act)); // §85: a spring, a well, a rain barrel
        return;
      case 'water_crop':
        waterCrop(act); // §85: a pot of water poured on a planted seed or a sprout
        return;
      default:
        if (act.hint) showHint(act.hint); // fire_hint, pit_hint, tap_hint, fuse_hint
    }
  }

  /**
   * §80 planting with R: the item in hand goes into the soil at (q, y, r). Every condition is checked again; the planted
   * block is written in the cell above the way a player's block is placed (placeBlockAt), and one item is used up.
   */
  function plantSeed(q, y, r) {
    const planting = plantAt(world.getBlock, selectedKey(), q, y, r);
    if (!planting) return;
    const refusal = placeRefusal(world.getBlock, planting.block, planting.cell[0], planting.cell[1], planting.cell[2]);
    if (refusal) {
      showHint(refusal);
      return;
    }
    if (!placeBlockAt(planting.block, planting.cell)) return;
    pack.consume(selected, 1);
  }

  // ---- §85: a place to stay — springs, wells, rain barrels, watering by hand (homestead.js, farming.handWater) ----

  /** The weather the wells and the barrels live in: the season's dryness (the water cycle's own), a column's biome, the rain reaching a cell. */
  const homesteadEnv = {
    dryness: () => waterEnv.dryness(),
    biome: (q, r) => /** @type {World} */ (world).getBiome(q, r),
    rain: (q, y, r) => rainOnCell(q, y, r),
  };

  /**
   * §85, once a second in Survival (and from the debug handle's homesteadStep): drawn springs well up, drawn wells
   * fill, barrels under the open sky catch the rain. @returns {{ springs: number, wells: number, barrels: number }}
   */
  function homesteadSecond(dt, random, env = homesteadEnv) {
    return homesteadSecondOn(dt, random, { world: /** @type {World} */ (world), refill, isLoadedCell: isLoadedCellFn, env });
  }

  /**
   * R on a spring, a well or a rain barrel (interactKind's `draw`). Every condition is checked again against the block
   * as it stands and what is in the hand. A drink is SPRING_DRAUGHT gulps at a spring (never a poisoning) or WELL_GULPS
   * at a well (fresh raw water, the usual risk a gulp); a fill or a pour changes the pot in the hand. The block is
   * written as its drawn twin, or the barrel as holding one pot fewer or more.
   * @param {import('./homestead.js').HomesteadAction} act
   */
  function homesteadDraw(act) {
    const { q, y, r } = act;
    const now = homesteadAction(world.getBlock(q, y, r), selectedKey(), q, y, r);
    if (!now || now.kind !== 'draw' || now.mode !== act.mode) return;
    const to = /** @type {number} */ (now.to);
    if (now.mode === 'drink') {
      if (fxTime - gulpAt < GULP_GAP_S || !playerSetBlock(q, y, r, to)) return;
      gulpAt = fxTime;
      let sick = false;
      for (let i = 0; i < (now.gulps ?? 0); i++) {
        if (survival.drink('fresh', now.safe ? () => 1 : Math.random) === SICK_MESSAGE) sick = true;
      }
      audio.playDrink();
      if (sick) {
        logLine(SICK_MESSAGE);
        boilTip();
      }
    } else {
      if (!playerSetBlock(q, y, r, to)) return;
      pack.consume(selected, 1);
      giveToHand(/** @type {string} */ (now.gives));
      if (now.mode === 'pour') {
        const [x, z] = hexToWorld(q, r);
        playPhysicsSound('splash', x, y + 0.8, z, 0.5);
      } else {
        audio.playPick();
      }
    }
    updateHit();
  }

  /** The planted cell's own hint, and `· R: water it` when water is what it lacks or likes (not open sky, not a pond for a reed). */
  function waterCropHint(act) {
    const crop = cropOfBlock(/** @type {number} */ (act.id));
    if (!crop) return null;
    const text = cropHintText(/** @type {RaycastHit} */ ({ q: act.q, y: act.y, r: act.r, blockId: act.id }), crop);
    return text && !/ needs /.test(text) ? `${text} · R: water it` : text;
  }

  /**
   * §85 watering by hand: the pot of water in hand is poured on the planted seed or sprout at (q, y, r)
   * (farming.handWater: half a game day of watered growth at once). The empty pot comes back. A crop without open
   * sky, or a reed without water to stand in, is not watered: the hint says what it needs and the pot stays full.
   */
  function waterCrop(act) {
    const { q, y, r } = /** @type {{q: number, y: number, r: number}} */ (act);
    const key = selectedKey();
    if (!key || !WATERING_POTS.includes(key)) return;
    const res = handWater(world.getBlock, q, y, r, Math.random);
    if (!res) return;
    if (!res.ok) {
      const text = waterCropHint(act);
      if (text) showHint(text);
      return;
    }
    pack.consume(selected, 1);
    giveToHand(EMPTY_POT);
    const [x, z] = hexToWorld(q, r);
    playPhysicsSound('splash', x, y + 0.3, z, 0.4);
    particles.emit('dust', x, y + 0.2, z, 5, { color: [0.35, 0.6, 0.9], spread: 0.25 });
    const ev = res.event;
    if (ev && world.getBlock(ev.q, ev.y, ev.r) === ev.from && world.setBlock(ev.q, ev.y, ev.r, ev.to) && !ev.took) logLine(failLine(ev.crop));
    cropHintKey = '';
    updateHit();
  }

  /** The end of a held R (§4.2 tapping birch sap, §4.4 relighting a fire pit); every condition is checked again. */
  function doHoldAction(act) {
    const { q, y, r } = act;
    if (act.kind === 'tap') {
      const key = `${q},${y},${r}`;
      if (world.getBlock(q, y, r) !== BLOCK.BIRCH_LOG || selectedKey() !== 'clay_pot' || !pack.hasTool('knife', KNIFE_TIER)) return;
      if (!tapped.canTap(key, day)) {
        showHint(HINT.tapped);
        return;
      }
      pack.consume(selected, 1);
      giveToHand('pot_sap');
      const used = pack.useTool('knife', KNIFE_TIER);
      if (used && used.broke) toolBroke(used.key);
      tapped.mark(key, day);
      audio.playDrink();
      return;
    }
    // pit_relight: the drill, 1 tinder and 3 sticks are taken only once the fire is lit.
    if (world.getBlock(q, y, r) !== BLOCK.FIRE_PIT) return;
    if (!pack.hasTool('firestarter', 0) || pack.countTag('tinder') < 1 || pack.count('stick') < 3) {
      showHint(HINT.pit);
      return;
    }
    if (wouldDouseCampfire(world.getBlock, BLOCK.CAMPFIRE, q, y, r) || !playerSetBlock(q, y, r, BLOCK.CAMPFIRE)) return;
    pack.takeTag('tinder', 1);
    pack.take('stick', 3);
    const used = pack.useTool('firestarter', 0);
    if (used && used.broke) toolBroke(used.key);
    fireSlots.light(q, y, r, CAMPFIRE_FUEL_START_S);
    audio.playCrackle(1);
  }

  /** §70: whether loose stones give flint is what the player sees there (blocks.flintAt), not a roll. */
  function flintDecided(id, q, r) {
    return id === BLOCK.LOOSE_STONES ? { flint: flintAt(q, r) } : undefined;
  }

  /** §6.4 picking with R: natural before the write, room checked, the picked block written by the player. */
  function pickAt(q, y, r, id) {
    const natural = !world.hasEdit(q, y, r);
    const res = pick(id, { natural, knifeInPack: pack.hasTool('knife', KNIFE_TIER), decided: flintDecided(id, q, r) }, Math.random);
    if (!res) return;
    if (!pack.canGive([...loose.inFlight(), ...res.drops])) {
      showHint(HINT.packFull);
      return;
    }
    if (!playerSetBlock(q, y, r, res.to)) return;
    flyFromCell(res.drops, q, y, r);
    audio.playPick();
    const [x, z] = hexToWorld(q, r);
    if (id === BLOCK.LOOSE_STONES) particles.emit('dust', x, y + 0.2, z, 4, { color: [0.55, 0.53, 0.5], spread: 0.3 });
    else particles.emit('leaves', x, y + 0.4, z, 4, { id, spread: 0.3 });
    updateHit();
  }

  // ---- Survival: left mouse — strike or hold to dig (§6.1) --------------------------------------------

  function survivalLeft(mouse, dt) {
    digAdvanced = false;
    // §3.2 / §8.3: a left press on a keg burning in place pinches its fuse out (no dig).
    if (isBurningKeg(hit)) {
      digStep(0, false);
      if (mouse.leftPressed) snuffTargetedKeg();
      return;
    }
    if (litTarget) {
      digStep(0, false);
      if (mouse.leftPressed) breakTargeted(); // a click snuffs a lit barrel, as today
      return;
    }
    if (zombieTarget || pigTarget || animalTarget) {
      digStep(0, false);
      if (mouse.leftPressed) {
        attackHeld = 0;
        strike();
      } else if (mouse.left) {
        attackHeld += dt;
        if (attackHeld >= ATTACK_REPEAT_S) {
          attackHeld -= ATTACK_REPEAT_S;
          strike();
        }
      } else {
        attackHeld = 0;
      }
      return;
    }
    attackHeld = 0;
    digStep(dt, mouse.left);
  }

  /**
   * One frame of hold-to-dig on `hit` (§6.1): the dig trace and the ring follow `t / need`; every DIG_TICK_S a dig sound
   * and 3 dust motes at the hit face (a dull sound every 0.5 s for a block the hand cannot break); done → finishDig.
   * @returns {{progress: number, done: boolean, tick: boolean}}
   */
  function digStep(dt, held) {
    const h = hit ?? (brickHit ? brickDigTarget(brickHit) : null); // §93: bricks are dug like hexes
    const stack = selectedStack();
    const tool = selectedTool();
    const need = h ? breakSeconds(h.blockId, tool, Boolean(player.headInWater)) / digFactorNow() : Infinity; // §87: Weak digs slower
    const res = digState.step(dt, h, held, need, handKeyOf(selected, stack));
    if (!digState.active) digPackFull = false;
    digHit = digState.active ? h : null;
    digProgress = digState.active ? res.progress : 0;
    if (!h || !held) return res;
    const finite = Number.isFinite(need);
    if (finite && !res.done && dt > 0) digAdvanced = true;
    digWorkTier = workTier(h.blockId, tool); // §99: the cruder the tool, the more the work costs the body
    if (res.tick) {
      avatarSwing(); // §91: the arm works at the cell with every dig tick
      audio.playDig(getBlockDef(h.blockId).soundGroup, finite ? 0.35 : 0.15);
      if (finite && h.brick) {
        const b = h.brick;
        particles.emit('dust', b.px + b.nx * 0.02, b.py + b.ny * 0.02, b.pz + b.nz * 0.02, 3, { id: h.blockId, spread: 0.2 });
      } else if (finite) {
        const [x, z] = hexToWorld(h.q, h.r);
        particles.emit('dust', x + h.nx * 0.52, h.y + 0.5 + h.ny * 0.52, z + h.nz * 0.52, 3, { id: h.blockId, spread: 0.2 });
      }
    }
    if (res.done) finishDig(h, tool);
    return res;
  }

  /** §6.1 finishing a dig, in order: natural (before the break), drops, room, the break as the player, sound, drops, wear. */
  function finishDig(h, tool) {
    if (h.brick) {
      finishBrickDig(h.brick, tool);
      return;
    }
    const id = h.blockId;
    const natural = !world.hasEdit(h.q, h.y, h.r);
    const drops = rollDrops(id, tool, { natural, knifeInPack: pack.hasTool('knife', KNIFE_TIER), deep: isDeep(h.y), decided: flintDecided(id, h.q, h.r) }, Math.random);
    // A basket, belongings or a fire also give what they hold (§5.6, §4.4): all of it must fit.
    const held = [...containers.contents(h.q, h.y, h.r)];
    const view = id === BLOCK.CAMPFIRE || id === BLOCK.FIRE_PIT ? fireSlots.view(h.q, h.y, h.r) : null;
    if (view) for (const s of view.spots) if (s) held.push({ k: s.k, n: 1 });
    if (!pack.canGive([...loose.inFlight(), ...drops, ...held])) {
      digPackFull = true; // the dig stays complete and finishes as soon as there is room (§6.1 step 3)
      return;
    }
    let ok;
    releaseToPack = true;
    try {
      ok = playerSetBlock(h.q, h.y, h.r, BLOCK.AIR);
    } finally {
      releaseToPack = false;
    }
    digState.reset();
    digHit = null;
    digProgress = 0;
    digPackFull = false;
    if (!ok) return;
    audio.playBreak(getBlockDef(id).soundGroup);
    flyFromCell(drops, h.q, h.y, h.r);
    wearSelectedTool('dig', digWear(id, tool)); // §99: the harder the block for the tool, the more it wears
    updateHit();
  }

  /** §93: finishing a brick dig — the brick's own drops (its material's rule), room for them, the break, sound, wear. */
  function finishBrickDig(b, tool) {
    const id = b.blockId;
    const drops = rollDrops(id, tool, { natural: false, knifeInPack: pack.hasTool('knife', KNIFE_TIER), deep: isDeep(b.y) }, Math.random);
    if (!pack.canGive([...loose.inFlight(), ...drops])) {
      digPackFull = true;
      return;
    }
    const ok = blockPhysics ? blockPhysics.asPlayer(() => world.setBrick(b.i, b.y, b.n, BLOCK.AIR)) : world.setBrick(b.i, b.y, b.n, BLOCK.AIR);
    digState.reset();
    digHit = null;
    digProgress = 0;
    digPackFull = false;
    if (!ok) return;
    audio.playBreak(getBlockDef(id).soundGroup);
    flyStacks(drops, b.px, b.py, b.pz);
    wearSelectedTool('dig', digWear(id, tool));
    updateHit();
  }

  /** LMB on a mob (§4.3, §6.1): zombies take the tool's power; pigs are wounded only by a tool, shoved by a hand. */
  function strike() {
    const tool = selectedTool();
    // v0.16: each tool has its own reach (survivalControl.STRIKE_REACH); a mob beyond it is not struck
    const far = zombieTarget && !strikeInReach(zombieTarget) ? 'Zombie'
      : !zombieTarget && animalTarget && !strikeInReach(animalTarget) ? SPECIES[animalTarget.animal.kind].name
        : !zombieTarget && !animalTarget && pigTarget && !strikeInReach(pigTarget) ? 'Pig' : null;
    if (far) {
      showHint(tooFarHint(far));
      return;
    }
    avatarSwing(); // §91
    if (zombieTarget) {
      const zb = zombieTarget.zombie;
      const res = zombies.hit(zb, player.x, player.z, strikeKind('zombie', tool).power * strikeFactorNow()); // §87: Weak strikes softer
      if (res === 'ko') {
        zombieGone(zb, 'ko');
        flyStacks(zombieDrops(zb), zb.x, zb.y + ZOMBIE_HEIGHT / 2, zb.z);
      } else if (res === 'hit') {
        audio.playZombieHurt(1);
      }
      if (res) wearSelectedTool('strike');
      updateHit();
      return;
    }
    if (animalTarget) {
      const a = animalTarget.animal;
      // §88 (by the lead): cattle and sheep you keep are livestock: a tool butchers one. A tame horse or wolf is never struck.
      if (a.tamed && !(LIVESTOCK.includes(a.kind) && tool)) {
        showHint(`Your ${animalName(a).toLowerCase()} trusts you.`);
        return;
      }
      const ka = strikeKind('pig', tool); // like a pig: only a tool wounds, a bare hand shoves
      // v0.14 (§76 fauna): a fish is caught with a spear's thrust and nothing else (anything else only scares it);
      // §106: and only in shallow water — in deep water it dives out of reach (a Fishing Rod reaches it)
      const spearOnly = !isBodyAnimal(a) && tool?.type !== 'spear';
      const tooDeep = !isBodyAnimal(a) && !spearOnly && !spearReaches(world.getBlock, a);
      if (spearOnly) showHint(tool?.type === 'rod' ? FISH_ROD_HINT : 'A fish is caught with a spear: thrust with it, or hold RMB to throw it.');
      else if (tooDeep) showHint(FISH_DEEP_HINT);
      const wounds = ka.call === 'wound' && !spearOnly && !tooDeep;
      const res = animals.wound(a, wounds ? ka.power * strikeFactorNow() : 0, player.x, player.z);
      if (res === 'dead') animalDied(a, true);
      else if (res === 'hit') animalVoice(a, 1);
      if (res && wounds) wearSelectedTool('strike');
      updateHit();
      return;
    }
    if (!pigTarget) return;
    const pig = pigTarget.pig;
    if (pig.tamed && !tool) {
      showHint(`Your ${animalName(pig).toLowerCase()} trusts you.`); // §88: a pig you keep: a tool butchers it, a hand does not
      return;
    }
    const k = strikeKind('pig', tool);
    if (k.call === 'wound') {
      const res = pigs.wound(pig, k.power * strikeFactorNow(), player.x, player.z);
      if (res === 'dead') {
        particles.emit('dust', pig.x, pig.y + 0.45, pig.z, 22, { color: [0.66, 0.57, 0.57], spread: 0.45 });
        audio.playSqueal(1);
        flyStacks(youngDrops(pig, rollMobDrops('pig', Math.random)), pig.x, pig.y + 0.45, pig.z);
      } else if (res === 'hit') {
        audio.playSqueal(1);
      }
      if (res) wearSelectedTool('strike');
    } else if (pigs.hit(pig, player.x, player.z)) {
      audio.playSqueal();
    }
    updateHit();
  }

  // ---- Survival: right mouse — place or use the item in hand (§5.3, §4.5) ----------------------------

  function survivalRight(mouse, dt) {
    // §4.9 / §8.3: a press on a control (no Shift) operates it before "use the item in hand" (the Handbook's read-on-RMB
    // too), and while that press is held nothing is used or placed (the control latch).
    const shift = controls.isDown('ShiftLeft') || controls.isDown('ShiftRight');
    if (mouse.rightPressed ? controlLatch.press(hit, shift, latchEnv) : mouse.right && controlLatch.holding(hit, latchEnv)) {
      useState.step(dt, null, false);
      useProgress = null;
      placeHeld = 0;
      return;
    }
    if (!mouse.right) controlLatch.release();
    const stack = selectedStack();
    if (stack && stack.k === HANDBOOK_KEY) {
      useState.step(dt, null, false);
      useProgress = null;
      if (mouse.rightPressed) openBook(); // §14.2: RMB opens it at once, no hold
      return;
    }
    if (glassPlaceStep(mouse) || vehiclePlaceStep(mouse) || gunPlaceStep(mouse) || drawStep(mouse, dt)) {
      // §103: the Spyglass in hand: Place held looks through it. §100: a spear or a bow in hand: Place draws it back, and
      // letting go throws or shoots
      useState.step(dt, null, false);
      useProgress = null;
      placeHeld = 0;
      return;
    }
    const act = useActionOf(stack);
    if (act && act.kind === 'place') {
      useState.step(dt, null, false);
      useProgress = null;
      if (mouse.rightPressed) {
        survivalPlace();
        placeHeld = 0;
      } else if (mouse.right) {
        if (repeatBlocked(hit, shift, latchEnv.isControl)) return; // never placed against a control without Shift
        placeHeld += dt;
        if (placeHeld >= PLACE_REPEAT_S) {
          placeHeld -= PLACE_REPEAT_S;
          survivalPlace();
        }
      } else {
        placeHeld = 0;
      }
      return;
    }
    placeHeld = 0;
    const use = act ? { kind: act.kind, key: act.key, needS: act.needS, repeat: act.repeat, target: String(selected) } : null;
    const res = useState.step(dt, /** @type {*} */ (use), Boolean(mouse.right));
    useProgress = use && mouse.right ? res.progress : null;
    if (res.done && act) useItem(act);
  }

  /** The end of a held RMB use: eat or drink (a pot comes back into the hand), bandage, or wear. */
  function useItem(act) {
    const s = pack.slots[selected];
    if (!s || s.k !== act.key) return;
    if (act.kind === 'eat' || act.kind === 'drink') {
      const res = survival.eat(act.key, Math.random);
      if (!res.ok) {
        if (res.message) showHint(res.message);
        return;
      }
      pack.consume(selected, 1);
      if (res.returns) giveToHand(res.returns);
      if (act.kind === 'drink') audio.playDrink();
      else audio.playEat();
      if (res.message) logLine(res.message);
      if (res.message === SICK_MESSAGE && (act.key === 'pot_water' || act.key === 'pot_tainted')) boilTip();
    } else if (act.kind === 'bandage') {
      if (!survival.bandage(act.key)) {
        showHint('No more healing can be queued yet');
        return;
      }
      pack.consume(selected, 1);
      audio.playPick();
    } else if (act.kind === 'wear') {
      if (pack.equip(selected)) audio.playClick();
    }
  }

  /** §5.3 placing in Survival: Creative's rules with the stack's block; a pop-off block needs solid ground; uses 1. */
  function survivalPlace() {
    const def = getItem(selectedKey() ?? '');
    if (!def || def.block === undefined) return false;
    const id = def.block;
    // §93: in Survival a building material always goes on the brick lattice; raw stone, logs and ores are never built with.
    if (isBrickMaterial(id)) {
      const target = brickTarget();
      if (target === null || !placeBrickAt(id, target)) return false;
      pack.consume(selected, 1);
      return true;
    }
    if (isRawHex(id)) {
      showHint(`${def.name} is raw: work it into building materials first`);
      return false;
    }
    const cell = placeTarget();
    if (!cell) return false;
    // §93.7: loose ground heaps into berms, never mountains — at most TERRAFORM_MAX_RISE layers over the land's own height.
    if (isTerraform(id) && cell[1] > world.getSurfaceHeight(cell[0], cell[2]) + TERRAFORM_MAX_RISE) {
      showHint(`Loose ${def.name.toLowerCase()} will not heap any higher here`);
      return false;
    }
    const refusal = placeRefusal(world.getBlock, id, cell[0], cell[1], cell[2]);
    if (refusal) {
      showHint(refusal);
      return false;
    }
    if (!placeBlockAt(id, cell)) return false;
    pack.consume(selected, 1);
    if (id === BLOCK.CAMPFIRE) fireSlots.light(cell[0], cell[1], cell[2], CAMPFIRE_FUEL_START_S); // §4.4: it needs fuel
    if (id === BLOCK.RUNE_BLOCK && state === STATE.PLAYING) openEditorFor(cell[0], cell[1], cell[2]);
    partPlaced(id, cell);
    return true;
  }

  /** Middle mouse in Survival (§5.3): select a hotbar slot holding the targeted block's item; never conjure one. */
  function selectSlotHolding(h) {
    if (!h) return;
    const i = pack.hotbarSlotOf(itemForBlock(h.blockId));
    if (i < 0) return;
    selectSlot(i);
    audio.playClick();
  }

  /** The action ring (§9.8): the dig, else a held use, else a held R. */
  function actionProgress() {
    if (draw.on) return drawRing(); // §100: the draw
    if (digProgress > 0) return digProgress;
    if (useProgress !== null) return useProgress;
    if (holdProgress !== null) return holdProgress;
    return null;
  }

  // ---- Survival: the step (§9.5 step 12) -------------------------------------------------------------

  /** Everything that runs only while Survival is active; `buried` comes from unstickPlayer. */
  function stepSurvival(dt, buried) {
    climateAccum += dt;
    if (climateSample === null || climateAccum >= CLIMATE_SAMPLE_S) {
      climateAccum = 0;
      refreshClimate();
    }
    const sample = /** @type {NonNullable<typeof climateSample>} */ (climateSample);
    // The body: soft landings from the cells under the feet (only worth the scan for a hard landing).
    let softFactor = 1;
    if (player.landSpeed > FALL_SAFE_SPEED) {
      supportingCells(player, world.getBlock, supportScratch);
      supportIds.length = 0;
      for (const c of supportScratch) supportIds.push(world.getBlock(c[0], c[1], c[2]));
      softFactor = softLandingFactor(supportIds);
    }
    const env = survivalEnv;
    env.player = player;
    env.softFactor = softFactor;
    env.breaking = digAdvanced;
    env.workTier = digWorkTier; // §99
    env.buried = buried;
    env.climate = sample;
    env.heat = sample.heat;
    env.nearFire = sample.nearFire;
    env.insulation = pack.insulation();
    env.sunShade = pack.sunShade();
    env.rain = weatherFx.onPlayer; // §84: the rain reaching the player wets them
    env.sleep = sleep.asleep ? sleep.spot : null; // §87: asleep, the body runs on the sleep spot's numbers
    env.time = time;
    const ev = survival.step(dt, /** @type {*} */ (env));
    sleepNote(ev); // §87: a sleeper whose health falls wakes
    if (ev.died) pendingDeath ??= ev.died;
    else if (ev.fall > 0) hurtFeedback(ev.fall);
    if (ev.pulse && !ev.died) {
      hurtFlash = Math.max(hurtFlash, 0.4);
      audio.playHurt(0.4);
    }
    if (ev.damage > 0) closeRusticBook();

    // The craft lanes (§7.2): a lane's head job runs while its station is still there within STATION_WORK_RANGE.
    const [fq, fr] = worldToHex(player.x, player.z);
    feetCell[0] = fq;
    feetCell[1] = Math.floor(player.y + 1e-3);
    feetCell[2] = fr;
    if (craftQueue.size > 0 && !sleep.asleep) { // §87: nothing is made while you sleep (the lanes wait)
      const cev = craftQueue.step(dt, pack, peekBlockFn, feetCell);
      for (const line of cev.messages) logLine(line, true);
      for (const key of cev.broke) toolBroke(key);
      if (cev.done.length > 0) audio.playCraft();
      if (cev.lost.length > 0) leftBehind(cev.lost);
    }

    // Fire spots and fuel (§4.4): a burnt-out fire becomes a cold FIRE_PIT (a plain write; the spots stay on it).
    if (fireSlots.size > 0) {
      const fev = fireSlots.step(dt, isBurningFn, isLoadedCellFn);
      for (const [q, y, r] of fev.burntOut) {
        if (world.getBlock(q, y, r) !== BLOCK.CAMPFIRE) continue;
        world.setBlock(q, y, r, BLOCK.FIRE_PIT);
        const [x, z] = hexToWorld(q, r);
        particles.emit('smoke', x, y + 0.4, z, 10, { spread: 0.3 });
      }
      if (!sleep.asleep) fireEffects(dt, fev.cooking); // §87: a sleeper sees and hears none of it
    }

    // Once a second: regrowth (lazy writes of the ripe id), spoilage in the pack and in loaded containers (§4.5, §6.5).
    survivalSecond += dt;
    if (survivalSecond >= 1) {
      survivalSecond = Math.min(survivalSecond - 1, 1);
      for (const c of regrowth.step(1, Math.random, isLoadedCellFn)) {
        if (ripeOf(world.getBlock(c.q, c.y, c.r)) === c.id) world.setBlock(c.q, c.y, c.r, c.id, true);
      }
      farmSecond(1, Math.random); // §80: seeds sprout, sprouts grow up, the wild plants spread
      rainSecond(1, Math.random); // §84: the rain puts out the fires it reaches
      waterSecond(1, Math.random); // §83: pools dry in the sun and fill in the rain
      homesteadSecond(1, Math.random); // §85: springs well up, wells fill, barrels catch the rain
      const bad = pack.spoil(1, Math.random);
      if (bad.length > 0 && fxTime - spoilLineAt >= 2) {
        spoilLineAt = fxTime;
        logLine(spoiledText(bad));
      }
      containers.spoil(1, Math.random, isLoadedCellFn);
    }

    if (player.y < VOID_Y) pendingDeath ??= 'void';
  }

  /** §80, once a second in Survival (and from the debug handle's farmStep): `farmSecondOn` with the live objects. */
  function farmSecond(dt, random) {
    const [q, r] = worldToHex(player.x, player.z);
    return farmSecondOn(dt, random, { world, growth, spread, isLoadedCell: isLoadedCellFn, waterQuality: waterQualityOf, q, r, say: logLine, rained: rainedOn });
  }

  /** Sample the climate, the heat sources and the workplaces near the player (every CLIMATE_SAMPLE_S, §3.1, §7.1). */
  function refreshClimate() {
    const s = sampleClimate(world, player);
    /** @type {{x: number, y: number, z: number, heat: number, radius: number}[]} */
    const sources = [];
    let nearFire = false;
    if (campfires.size > 0) {
      for (const n of campfires.nearest(player.x, player.y, player.z, HEAT_SOURCES.campfire.radius + 2)) {
        const src = heatSource('campfire', n.fire.q, n.fire.y, n.fire.r);
        if (src) sources.push(src);
        if (n.dist <= NEAR_FIRE_CELLS) nearFire = true;
      }
    }
    // A workplace is hot while its lane runs a job (the lane's head, not waiting).
    const seen = new Set();
    for (const job of craftQueue.jobs()) {
      if (seen.has(job.station)) continue;
      seen.add(job.station);
      if (job.at && job.reason === '' && job.station !== 'stump' && job.station !== 'hand') {
        const src = heatSource(/** @type {*} */ (job.station), job.at[0], job.at[1], job.at[2]);
        if (src) sources.push(src);
      }
    }
    s.heat = heatAt(sources, player.x, player.y + CHEST_HEIGHT, player.z);
    s.nearFire = nearFire;
    climateSample = s;
    const [q, r] = worldToHex(player.x, player.z);
    const next = findStations(world.getBlock, q, Math.floor(player.y + 1e-3), r);
    if (stationsKey(next) !== stationsKey(stations)) {
      stations = next;
      stationsVersion++;
    }
  }

  /** @returns {string} a comparable key of a findStations result (every workplace: the Workbench and the Lab too) */
  function stationsKey(st) {
    return STATION_IDS.filter((k) => k !== 'hand').map((k) => (st[k] ? st[k].join(',') : '-')).join('|');
  }


  /** Smoke over meat, steam over pots and a soft sizzle within 6 cells (§4.4), for the fires near the player. */
  function fireEffects(dt, cooking) {
    if (!(cooking > 0) || campfires.size === 0) return;
    let sizzle = 0;
    for (const n of campfires.nearest(player.x, player.y, player.z, 16, CAMPFIRE_MAX_MODELS)) {
      const view = fireSlots.view(n.fire.q, n.fire.y, n.fire.r);
      if (!view) continue;
      const [x, z] = hexToWorld(n.fire.q, n.fire.r);
      let meat = false;
      let pot = false;
      view.spots.forEach((s, i) => {
        if (!s || s.next === null) return;
        if (i === 6) pot = true;
        else meat = true;
      });
      if (meat && Math.random() < dt * 3) particles.emit('smoke', x, n.fire.y + 0.75, z, 1, { spread: 0.25, color: [0.5, 0.48, 0.46] });
      if (pot && Math.random() < dt * 4) particles.emit('steam', x, n.fire.y + 0.7, z, 1, { spread: 0.1 });
      if ((meat || pot) && n.dist < 6) sizzle = Math.max(sizzle, 1 - n.dist / 6);
    }
    if (sizzle > 0 && fxTime - sizzleAt > 1.2) {
      sizzleAt = fxTime;
      audio.playSizzle(sizzle);
    }
  }

  // ---- Survival: the Pack & Making screen (§5.4, §9.8) ------------------------------------------------

  /**
   * Open the pack screen (E, R on a basket or a workplace). The world keeps running (§9.5): stepFrame steps PACK like PLAYING
   * with the controls disabled.
   * @param {{ container?: [number, number, number], tab?: string }} [opts]
   */
  function openPack(opts = {}) {
    if (state !== STATE.PLAYING || !survival.inSurvival) return;
    setState(STATE.PACK); // before unlock(): the lock-change handler must not read 'playing'
    controls.setEnabled(false);
    controls.unlock();
    leftHold.held = 0;
    placeHeld = 0;
    resetSurvivalInput();
    packSession.cursor = null;
    packSession.container = null;
    packContainer = null;
    packMessage = null;
    if (opts.container) {
      const [q, y, r] = opts.container;
      const entry = containers.get(q, y, r);
      if (entry) {
        packSession.container = entry.slots;
        packContainer = { q, y, r, entry };
      }
    }
    if (opts.tab) packTab = opts.tab;
    refreshClimate(); // the workplaces near the player, now
    packViewKey = packKey();
    packUI.open(packScreenView());
  }

  /** Close the pack screen: the cursor stack goes back (overflow is lost with the message), then back to playing. */
  function closePack(relock = true) {
    if (state !== STATE.PACK) return;
    const left = returnCursor(packSession);
    if (left) leftBehind([left]);
    packSession.container = null;
    packContainer = null;
    packUI.close();
    if (relock) enterPlayingFromModal();
    else setState(STATE.PLAYING);
  }

  /** @returns {import('./survivalControl.js').PackView} */
  function packScreenView() {
    return buildPackView({
      pack,
      selected,
      cursor: packSession.cursor,
      hover: null,
      container: packContainer ? { kind: packContainer.entry.kind, slots: packContainer.entry.slots } : null,
      stations,
      tab: packTab,
      recipes: listRecipes(pack, stations, { queue: craftQueue }),
      lanes: craftQueue.lanes(),
      message: packMessage,
      had: noteHad(), // §94.4: the build tree reveals what has been had
      circuits: circuits ? circuits.enabled : true,
    });
  }

  /**
   * §94.4: the pack version and the stations (findStations result) whose keys survival.had last took in, and that set (a
   * fresh survival state has a new one)
   */
  let hadPackVersion = -1;
  /** @type {Record<string, any>|null} */
  let hadStations = null;
  /** @type {Set<string>|null} */
  let hadSeen = null;
  /**
   * §94.4: every item that enters the pack (or the cursor) in Survival is had for good, and so is every workplace stood
   * at (whoever built it): note the pack's keys and the near workplaces' whenever either changed.
   * @returns {Set<string>} survival.had
   */
  function noteHad() {
    if (survival.inSurvival) {
      if (pack.version !== hadPackVersion || stations !== hadStations || survival.had !== hadSeen) {
        hadPackVersion = pack.version;
        hadStations = stations;
        hadSeen = survival.had;
        survival.noteHad(heldKeys(pack));
        survival.noteHad(nearWorkplaceKeys(stations));
      }
      if (packSession.cursor) survival.noteHad([packSession.cursor.k]);
    }
    return survival.had;
  }

  function packKey() {
    return `${pack.version}|${craftQueue.version}|${containers.version}|${stationsVersion}|${packTab}|${packMessageSeq}`;
  }

  /** Redraw the pack screen when anything it shows changed (or `force`); drops a basket that is no longer there. */
  function refreshPackScreen(force = false) {
    if (state !== STATE.PACK) return;
    if (packMessage && fxTime >= packMessageUntil) {
      packMessage = null;
      packMessageSeq++;
    }
    if (packContainer && containers.get(packContainer.q, packContainer.y, packContainer.r) !== packContainer.entry) {
      packSession.container = null;
      packContainer = null;
      force = true;
    }
    const key = packKey();
    if (!force && key === packViewKey) return;
    packViewKey = key;
    packUI.refresh(packScreenView());
  }

  function packSlotClick(area, index, button, shift) {
    if (state !== STATE.PACK) return;
    const res = /** @type {*} */ (slotClick(packSession, area, index, button, shift));
    if (res.container) containers.touch();
    if (res.refused) packSay(String(res.refused), true); // §14.4: the Handbook refuses the discard hex
    if (res.changed) audio.playClick();
    refreshPackScreen(true);
  }

  /**
   * A line on the pack screen itself for PACK_MESSAGE_S (§9.8): refusals and Make results. The HUD's target hint and
   * save toast are not drawn under the pack screen, so they were never seen there (play-test).
   * @param {string} text @param {boolean} [error]
   */
  function packSay(text, error = false) {
    packMessage = { text, error };
    packMessageUntil = fxTime + PACK_MESSAGE_S;
    packMessageSeq++;
  }

  function packMake(recipeId, times) {
    if (state !== STATE.PACK) return;
    const res = craftQueue.enqueue(recipeId, times, pack, stations);
    packSay(res.message, !res.ok);
    if (res.ok) audio.playClick();
    refreshPackScreen(true);
  }

  function packCancelJob(lane, i) {
    if (state !== STATE.PACK) return;
    if (craftQueue.cancel(lane, i)) audio.playClick();
    refreshPackScreen(true);
  }

  function packSetTab(tab) {
    if (state !== STATE.PACK) return;
    packTab = typeof tab === 'string' ? tab : 'all';
    refreshPackScreen(true);
  }

  /** §14.4 packUI.onRead: close the pack, open the field book. */
  function packRead() {
    if (state !== STATE.PACK) return;
    closePack(false);
    openBook();
  }

  // ---- The Survival Handbook (§14) --------------------------------------------------------------------

  /** Read the rustic Handbook (R or RMB with it in hand, or from the pack screen). The world keeps running. */
  function openBook() {
    if (state !== STATE.PLAYING) return;
    setState(STATE.BOOK); // before unlock()
    controls.setEnabled(false);
    controls.unlock();
    leftHold.held = 0;
    placeHeld = 0;
    resetSurvivalInput();
    handbookUI.openRustic();
  }

  /** handbookUI's onClose: a rustic book read in play goes back to playing; the Guide leaves the menu underneath as it was. */
  function onBookClosed() {
    if (state === STATE.BOOK) enterPlayingFromModal();
  }

  /** Damage closes the field book (§14.1). */
  function closeRusticBook() {
    if (state !== STATE.BOOK) return;
    if (handbookUI.isOpen() === 'rustic') handbookUI.close();
    onBookClosed();
  }

  /** The Guide (menus.onGuide): from the title screen or the pause menu, in both modes; reading only. */
  function openGuide() {
    if (state !== STATE.TITLE && state !== STATE.PAUSED) return;
    handbookUI.openGuide();
  }

  // ---- saving ---------------------------------------------------------------------------------------

  /** @returns {SaveData|null} */
  function buildSaveData() {
    if (!world || !player) return null;
    return {
      version: SAVE_VERSION,
      seed: world.seed,
      time,
      day,
      player: { x: player.x, y: player.y, z: player.z, yaw: controls.yaw, pitch: controls.pitch, flying: player.flying },
      hotbar: hotbar.slice(),
      selected,
      // Never mutates the live world: in-flight fallers are settled into a COPY of the edits, flowing water is left
      // out and lit barrels are saved as barrels (BlockPhysics.exportEdits).
      edits: blockPhysics ? blockPhysics.exportEdits() : world.exportEdits(),
      bricks: world.bricks.export(), // §93: every brick (omitted by storage when there are none)
      runes: runeStore.export(),
      fauna: fauna.export(), // §88: every animal, live and asleep, by zone (no more `pigs` and `animals` fields)
      physics: blockPhysics ? blockPhysics.exportSwitches() : undefined,
      zombies: zombies.enabled, // the switch only: zombies themselves are never saved (§39)
      watcher: watcher.enabled, // the switch: the Watcher itself is a sighting, never saved (§40) …
      watcherNight: watcher.lastNight ?? undefined, // … and the night of its last natural sighting (none: not written)
      // v0.9 (§1.4): gen, mode, survival and containers, each only when there is something to say (storage orders them).
      ...survivalSaveFields({ gen: world.gen, survival, pack, fireSlots, containers, loose }),
      // v0.10 (DESIGN-circuits §6.4): the two switches and the configured parts (storage orders them after containers).
      blackholes: blackHoles.enabled,
      holes: blackHoles.exportHoles(), // §109.8: masses, charges and memories (storage omits an empty list)
      vehicles: vehicleControl.vehicles.export(), // §111 (omitted when there are none)
      portals: portals.export(), // §110.4: the generators' order and snaps (omitted when there are none; never a shot)
      circuits: circuits ? circuits.enabled : true,
      circuitParts: circuitStore.export(),
      meta: { name: worldName, createdAt: worldCreatedAt, lastPlayed: Date.now() }, // §41: the slot's name and times
    };
  }

  /**
   * Save now, to the current slot only. Skipped under ?nosave. Errors always show the red toast (saveFailMessage: a full
   * storage asks for a world to be deleted); `announce` also shows "World saved".
   * @param {boolean} announce
   * @returns {boolean}
   */
  function doSave(announce) {
    if (net) {
      if (announce) hud.showSaveToast('The server saves this world');
      return true;
    }
    if (params.nosave) {
      if (announce) hud.showSaveToast(autoNoSave ? 'Saving is off for this world (its slot is protected)' : 'Saving disabled (?nosave=1)', true);
      return false;
    }
    const data = buildSaveData();
    if (!data) return false;
    const res = saveSlot(currentSlot, data);
    const ok = res.ok;
    if (ok) {
      savedEditVersion = world.editVersion;
      savedRunesVersion = runeStore.version;
      if (blockPhysics) savedSwitchVersion = blockPhysics.switchVersion;
      savedZombieSwitch = zombies.switchVersion;
      savedWatcherSwitch = watcher.switchVersion;
      savedWatcherNight = watcher.lastNight;
      markSurvivalSaved();
      markCircuitsSaved();
      savedX = player.x;
      savedY = player.y;
      savedZ = player.z;
      autosaveAccum = 0;
      if (announce) hud.showSaveToast('World saved');
    } else {
      lastSaveFailReason = res.reason;
      hud.showSaveToast(saveFailMessage(res.reason), true);
    }
    return ok;
  }

  /** A world chosen on the Worlds screen saves normally again: ?autoplay's protection was for the world it opened. */
  function resumeSaving() {
    if (!autoNoSave) return;
    autoNoSave = false;
    params.nosave = false;
  }

  /** The current slot holds a readable save (so a failed save leaves that one in place). */
  function slotHasSave() {
    const status = listSlots()[currentSlot - 1]?.status;
    return status !== undefined && status !== 'empty' && status !== 'damaged';
  }

  function playerMovedSinceSave() {
    return (
      Math.abs(player.x - savedX) > AUTOSAVE_MOVE_EPS ||
      Math.abs(player.y - savedY) > AUTOSAVE_MOVE_EPS ||
      Math.abs(player.z - savedZ) > AUTOSAVE_MOVE_EPS
    );
  }

  function autosaveTick(dt) {
    if (params.nosave || net) return;
    autosaveAccum += dt;
    if (autosaveAccum < AUTOSAVE_INTERVAL_S) return;
    autosaveAccum = 0;
    const switchesChanged = (blockPhysics !== null && blockPhysics.switchVersion !== savedSwitchVersion)
      || zombies.switchVersion !== savedZombieSwitch || watcher.switchVersion !== savedWatcherSwitch
      || watcher.lastNight !== savedWatcherNight
      // v0.10 (§6.6 step 11): a configured part, or the circuits / black holes switch
      || circuitStore.version !== savedPartsVersion || blackHoles.switchVersion !== savedBlackHoleSwitch || blackHoles.stateVersion !== savedHoleState
      || portals.version !== savedPortalsVersion || vehicleControl.vehicles.version !== savedVehiclesVersion
      || (circuits !== null && circuits.switchVersion !== savedCircuitSwitch);
    // Survival (§9.5 step 13): an active survival saves every interval (the vitals change all the time), and any change of
    // the mode, the pack, the containers or the fire spots saves too.
    const survivalChanged = survival.active || survival.switchVersion !== savedSurvivalSwitch || pack.version !== savedPackVersion
      || containers.version !== savedContainersVersion || fireSlots.version !== savedFiresVersion;
    if (world.editVersion !== savedEditVersion || runeStore.version !== savedRunesVersion || switchesChanged || survivalChanged
      || playerMovedSinceSave()) doSave(false);
  }

  /** Remember the circuit versions a save carried. */
  function markCircuitsSaved() {
    savedPartsVersion = circuitStore.version;
    savedBlackHoleSwitch = blackHoles.switchVersion;
    savedHoleState = blackHoles.stateVersion;
    savedPortalsVersion = portals.version;
    savedVehiclesVersion = vehicleControl.vehicles.version;
    savedCircuitSwitch = circuits ? circuits.switchVersion : 0;
  }

  /** Remember the survival versions a save carried. */
  function markSurvivalSaved() {
    savedSurvivalSwitch = survival.switchVersion;
    savedPackVersion = pack.version;
    savedContainersVersion = containers.version;
    savedFiresVersion = fireSlots.version;
  }

  /** Save when the page is leaving / hidden while a world is live (any state with a player, click-to-play included). */
  function saveOnLeave() {
    if (!world || !player || state === STATE.TITLE || state === STATE.LOADING) return;
    // The editor pushes typing to the store after a debounce; flush it so the last keystrokes reach this save.
    if (runeEditor.isOpen()) {
      const key = runeEditor.getKey();
      const rune = key ? runeStore.get(key) : undefined;
      if (rune) runeStore.set(rune.q, rune.y, rune.r, runeEditor.getFields());
    }
    doSave(false);
  }

  // ---- state transitions ----------------------------------------------------------------------------

  function setState(s) {
    state = s;
    stats.state = s;
    // §103: Esc or a menu puts the glass down (the console is where `zoom` is typed: it keeps it up)
    if (s !== STATE.PLAYING && s !== STATE.CONSOLE) spyglass.unlock();
    // A modal (or the title) takes the mouse: a right-click or R key held on a control is let go (§4.9), and a draw goes
    // without a throw (§100: the release that follows is the menu's, not the hand's).
    if (s !== STATE.PLAYING) {
      controlLatch.release();
      rHeldCell = null;
      draw.cancel();
    }
  }

  /**
   * The title screen with the Worlds panel.
   * @param {number} [focusSlot]  focus this row (default: the last played world)
   * @param {string} [message]  red status line (a world that could not be saved on quit)
   */
  function showTitle(focusSlot, message = '') {
    setState(STATE.TITLE);
    controls.setEnabled(false);
    menus.hidePause();
    menus.hideLoading();
    menus.hideClickToPlay();
    menus.hidePicker();
    consoleUI.close();
    runeEditor.close();
    editorKey = null;
    if (devicePanel.isOpen()) devicePanel.close();
    deviceKey = null;
    packUI.close();
    menus.hideDeath();
    if (handbookUI.isOpen()) handbookUI.close();
    hud.setPickerOpen(false);
    hud.setUnderwater(false);
    hud.setTargetHint(null);
    hud.setSurvivalVisible(false);
    hud.setActionProgress(null);
    hud.setJobChip(null);
    menus.showTitle(...worldsView({ focusSlot, message, isError: Boolean(message) }));
  }

  /**
   * menus.showTitle / setWorlds arguments: the slots as storage lists them (under ?nosave read-only: no index repair) and
   * the panel options (usage bar, ?seed for the New World form, `extra` for message / focus).
   * @param {import('./menus.js').WorldsOptions} [extra]
   * @returns {[import('./storage.js').SlotInfo[], import('./menus.js').WorldsOptions]}
   */
  function worldsView(extra = {}) {
    const slots = listSlots(undefined, { repair: !params.nosave });
    return [slots, { now: Date.now(), usage: storageUsage(slots), readOnly: params.nosave, defaultSeed: params.seed, ...extra }];
  }

  /** Re-render the Worlds panel after an action (the title stays up). */
  function refreshWorlds(message = '', isError = false, focusSlot = undefined) {
    menus.setWorlds(...worldsView({ message, isError, focusSlot }));
  }

  /** The pause menu's world line: the name, plus a note when nothing is being saved (?nosave, or switched off by autoplay). */
  function pauseWorldLabel() {
    if (net) return `${worldName} · on a server`;
    return params.nosave ? `${worldName} · not saving` : worldName;
  }

  /**
   * Build the world and enter the loading screen.
   * @param {number} seed
   * @param {SaveData|null} restoring
   * @param {{ survivalResources?: boolean }} [opts]  a new world: the New World form's checkbox (§1.3)
   */
  function startLoading(seed, restoring, opts = {}) {
    if (world) {
      world.dispose();
      world = null;
    }
    player = null;
    hit = null;
    waterHit = null;
    renderer.setHighlight(null);
    renderer.setDigProgress(null, 0);
    pendingSave = restoring;

    // §1.3: a save keeps its generator version (absent: 1, today's land); a new world gets GEN_LATEST unless the box was
    // cleared. Only an explicit upgrade (or ?mode under §1.1's rules) ever raises it.
    const gen = loadingGen(restoring, opts);
    world = new World({
      seed, renderDistance: params.rd ?? RENDER_DISTANCE, edits: restoring ? restoring.edits : undefined, gen,
      bricks: restoring ? restoring.bricks : undefined, // §93
    });
    for (const w of world.brickWarnings) console.warn('Caelancraft bricks:', w);
    brickHit = null;
    world.onChunkMesh = (key, cq, cr, meshData) => renderer.setChunkMesh(key, cq, cr, meshData);
    world.onChunkUnload = (key) => renderer.removeChunkMesh(key);
    world.onBrickMesh = (key, ci, cn, meshData) => renderer.setBrickMesh(key, ci, cn, meshData);
    world.onBrickUnload = (key) => renderer.removeBrickMesh(key);
    renderer.setLightField(world.light); // §62: mobs, items and falling blocks are lit from the world's light
    // Block physics before the first chunk is generated: onChunkGenerated re-seeds edited cells as chunks stream in.
    blockPhysics = new BlockPhysics(world, physicsHooks);
    // A save from before v0.8 has no `physics` field: collapse starts off there (old sky bases must not fall the first
    // time they are touched), everything else on, and the player is told once.
    if (restoring && !restoring.physics) {
      blockPhysics.importSwitches({ collapse: false });
      physicsNotePending = true;
    } else {
      blockPhysics.importSwitches(restoring ? restoring.physics : null);
      physicsNotePending = false;
    }
    savedSwitchVersion = blockPhysics.switchVersion;
    // v0.10: a blast that reaches a Collapsar Charge sets it off instead of destroying it (DESIGN-circuits §3.4.6).
    blockPhysics.explosions.onCharge = (q, y, r) => {
      blackHoles.activate(q, y, r, blackHoleWorld);
    };
    // The circuits (§6.6): the save's configured parts, then the engine, its switch and the black holes' switch.
    circuitStore.replaceAll(restoring && restoring.circuitParts ? restoring.circuitParts : null);
    circuits = new Circuits(circuitStore, circuitHooks);
    circuits.setEnabled(!(restoring && restoring.circuits === false));
    if (params.circuits !== null) {
      circuits.setEnabled(params.circuits); // §94.4 screenshot aid ?circuits=off|on: this visit's first world only
      params.circuits = null;
    }
    blackHoles.setEnabled(!(restoring && restoring.blackholes === false));
    const loadedWorld = world;
    world.onChunkGenerated = (cq, cr) => {
      blockPhysics.onChunkGenerated(cq, cr);
      if (circuits) circuits.onChunkLoaded(cq, cr); // a loaded chunk's cells are solved settling: loading fires nothing
      // §101: a pennant another player placed or pulled up while this chunk was not generated here (applyServerCell), and
      // a fire lit or put out there (§32: neither is meshed, so neither would be drawn or taken away)
      pennants.onChunkLoaded(cq, cr, loadedWorld.edits, loadedWorld.getBlock);
      campfires.onChunkLoaded(cq, cr, loadedWorld.edits, loadedWorld.getBlock);
    };
    world.onBlockChange = onBlockChanged;
    world.onCoverChange = (q, y, r) => blockPhysics.onCoverChange(q, y, r); // §93.9: a face water crosses opened or closed
    litTarget = null;
    particles.clear();
    fallingRenderer.sync([], 0);
    circuitRenderer.syncMoving(null);
    fallingRenderer.setFlash(0, 0, 0, 0);
    blackHoles.loadFromEdits(world.edits);
    blackHoles.importHoles(restoring ? restoring.holes : null); // §109.8: their masses, charges and memories
    savedHoleState = blackHoles.stateVersion;
    // §110: the generators (from the edits), their order and tuning (from the save), the world's seed for the loose ends
    portals.setWorld(world.seed, (q, r) => loadedWorld.getSurfaceHeight(q, r));
    portals.load(world.edits, restoring ? restoring.portals : null);
    vehicleControl.clear(); // §111
    vehicleControl.vehicles.load(restoring ? restoring.vehicles : null);
    savedVehiclesVersion = vehicleControl.vehicles.version;
    blockPhysics.explosions.onBlast = (x, y, z, r) => vehicleControl.blast(x, y, z, r);
    savedPortalsVersion = portals.version;
    circuits.loadFromEdits(world.edits); // after the holes, settling (§4.7)
    resetCircuitSession();
    campfires.loadFromEdits(world.edits);
    pennants.loadFromEdits(world.edits); // §101
    lampLights.clear(); // §72: the new world's light engine starts without extra emitters
    riding = null;
    animalTarget = null;
    snaredPigs.clear();
    pigTarget = null;
    // Zombies are never saved; their switch is (absent — a new world or an older save — means on).
    zombies.clear();
    zombies.setEnabled(!(restoring && restoring.zombies === false));
    savedZombieSwitch = zombies.switchVersion;
    zombieTarget = null;
    hurtFlash = 0;
    // The Watcher: no figure; its switch from the save (absent means on) and the night of its last natural sighting
    // (absent: none), so reloading in the night it came does not bring it again.
    watcher.clear();
    watcher.setEnabled(!(restoring && restoring.watcher === false));
    watcher.setLastNight(restoring && restoring.watcherNight != null ? restoring.watcherNight : null);
    savedWatcherSwitch = watcher.switchVersion;
    savedWatcherNight = watcher.lastNight;
    const spawnPoint = world.findSpawn(); // its traces keep clear of the world's spawn
    watcherWorld.spawn = [spawnPoint[0], spawnPoint[2]];
    // Runes: replace the store with the save's (validated) runes; nothing runs until the player exists.
    if (runner) runner.reset();
    runner = null;
    ctx = null;
    const runeWarnings = runeStore.replaceAll(restoring ? restoring.runes : null);
    for (const w of runeWarnings) console.warn('Caelancraft runes:', w);
    loadSurvival(restoring);
    // After a WebGL context restore the renderer has dropped every chunk mesh (it keeps no CPU copy of the
    // vertex data). Flag the meshed chunks as never-meshed so the budgeted ring walk in world.update()
    // rebuilds them nearest-first over the next frames instead of all at once.
    renderer.onContextRestored = () => {
      if (!world) return;
      for (const c of world.chunks.values()) {
        if (c.meshed) {
          c.dirty = true;
          c.meshed = false;
        }
      }
      for (const bc of world.bricks.chunks.values()) { // §93: the bricks' meshes went with them
        bc.dirty = true;
        bc.meshed = false;
      }
    };
    renderer.setRenderDistance(world.renderDistance);

    time = restoring ? wrapTime(restoring.time) : START_TIME;
    if (params.time != null) time = params.time;
    day = restoring && Number.isFinite(restoring.day) ? Math.max(1, Math.floor(restoring.day)) : 1;
    loadFauna(restoring); // §88: after the clock (the zones' times are game days)
    hotbar = hotbarFrom(restoring ? restoring.hotbar : null);
    selected = slotFrom(restoring ? restoring.selected : 0);
    hud.setHotbar(hotbar, selected);

    const p = restoring ? restoring.player : null;
    loadingCentre = p ? [p.x, p.y, p.z] : world.findSpawn();
    loadingFrames = 0;
    ({ radius: loadingRadius, total: loadingTotal } = loadingRing(world.renderDistance));

    controls.setEnabled(false);
    menus.hideTitle();
    menus.hideClickToPlay();
    menus.hidePause();
    menus.showLoading(0, loadingTotal);
    setState(STATE.LOADING);
  }

  /**
   * §9.5 startLoading, the survival part: the vitals, the mode (Creative for a hand-edited Survival save below generation 2),
   * a fresh state for a Survival world without one, the pack, fire spots, containers, regrowth; nothing else carries over.
   * @param {SaveData|null} restoring
   */
  function loadSurvival(restoring) {
    survival.import(restoring && restoring.survival ? restoring.survival : null);
    const { mode, warning } = loadingMode(restoring, world.gen);
    if (warning) console.warn(`Caelancraft: ${warning}`);
    survival.mode = mode;
    survivalBegun = false;
    if (mode === 'survival' && !survival.hasState) {
      survival.begin();
      survivalBegun = true;
    }
    const packWarnings = pack.load(survival.hasState && restoring ? restoring.survival : null);
    for (const w of packWarnings) console.warn('Caelancraft pack:', w);
    const fireWarnings = fireSlots.load(restoring && restoring.survival ? restoring.survival.fires : null);
    for (const w of fireWarnings) console.warn('Caelancraft fires:', w);
    const containerWarnings = containers.load(restoring ? restoring.containers : null);
    for (const w of containerWarnings) console.warn('Caelancraft containers:', w);
    loose.load(survival.hasState && restoring && restoring.survival ? restoring.survival.loose : null, looseBlockOf);
    // §94.4: what the pack and the baskets hold, and every workplace set down in the world, has been had (an older save
    // has no `had`: this is all of it)
    if (survival.hasState) {
      survival.noteHad(heldKeys(pack, containers.entries.values()));
      survival.noteHad(placedWorkplaceKeys(world.edits));
    }
    hadPackVersion = -1;
    hadStations = null;
    regrowth.loadFromEdits(world.edits);
    growth.loadFromEdits(world.edits); // §80: the planted cells are edits, like the picked bushes
    refill.loadFromEdits(world.edits); // §85: so are a drawn spring, a well and a rain barrel
    spread.clear();
    waterCycle.clear();
    tapped.clear();
    craftQueue.clear();
    resetSurvivalInput();
    pendingDeath = null;
    pendingKnock = 0;
    pendingCrush = 0;
    pendingModeSwitch = null;
    releaseToPack = false;
    climateSample = null;
    climateAccum = 0;
    stations = { hand: true };
    stationsVersion++;
    survivalSecond = 0;
    resetSleep(); // §87
    flashHint = null;
    packTab = 'all';
    markSurvivalSaved();
  }

  /** @returns {number} meshed chunks within hex distance loadingRadius of the loading centre's chunk */
  function loadingProgress() {
    const [q, r] = worldToHex(loadingCentre[0], loadingCentre[2]);
    const cq = Math.floor(q / CHUNK_SIZE);
    const cr = Math.floor(r / CHUNK_SIZE);
    let done = 0;
    for (let dq = -loadingRadius; dq <= loadingRadius; dq++) {
      for (let dr = -loadingRadius; dr <= loadingRadius; dr++) {
        if (hexLength(dq, dr) > loadingRadius) continue;
        const c = world.getChunk(cq + dq, cr + dr);
        if (c && c.meshed && !c.dirty) done++;
      }
    }
    return done;
  }

  function stepLoading() {
    const [sx, , sz] = loadingCentre;
    // Spend up to LOADING_BUDGET_MS per frame; update() itself caps at MAX_BUILDS_PER_UPDATE per call.
    const start = now();
    let r;
    do {
      r = world.update(sx, sz, LOADING_BUDGET_MS - (now() - start));
    } while ((r.pendingGen > 0 || r.pendingMesh > 0) && now() - start < LOADING_BUDGET_MS);
    loadingFrames++;

    const done = loadingProgress();
    menus.showLoading(done, loadingTotal);
    // Contract: ready when the spawn chunk is meshed. We additionally wait for the loading disc the progress
    // bar promises (or a generous frame cap) so the player never spawns looking at holes.
    const ringDone = done >= loadingTotal || (r.pendingGen === 0 && r.pendingMesh === 0) || loadingFrames >= LOADING_MAX_FRAMES;
    if (world.isReadyAt(sx, sz) && ringDone) finishLoading();
  }

  function finishLoading() {
    const restoring = pendingSave;
    pendingSave = null;
    const [sx, sy, sz] = loadingCentre;
    player = createPlayer(sx, sy, sz);
    if (restoring && restoring.player) {
      player.flying = Boolean(restoring.player.flying);
      controls.yaw = restoring.player.yaw;
      controls.pitch = restoring.player.pitch;
    } else {
      controls.yaw = Math.PI; // face +Z
      controls.pitch = 0;
    }
    // Debug/screenshot aids: ?yaw= and ?pitch= (degrees) override the initial look direction.
    if (params.yaw != null) controls.yaw = (params.yaw * Math.PI) / 180;
    if (params.pitch != null) controls.pitch = (params.pitch * Math.PI) / 180;
    avatarMotion.reset(controls.yaw); // §91: the body faces the look
    if (params.fly) player.flying = true;
    // §1.1 ?mode: the first world only (the autoplay boot already decided whether it may apply), then it is used up.
    const urlModeNow = consumeModeParam(params);
    if (urlModeNow && urlModeNow !== survival.mode && !survival.dead && (urlModeNow === 'creative' || world.gen >= 2)) {
      const hadState = survival.hasState;
      survival.setMode(urlModeNow);
      if (urlModeNow === 'survival' && !hadState) survivalBegun = true;
    }
    // §9.5 finishLoading: no flight in Survival (whatever ?fly says), and the first landing does no damage.
    if (survival.inSurvival) {
      player.flying = false;
      player.landSpeed = 0;
      survival.fallGrace = true;
    }
    // §91 / §98.4 screenshot aid: ?hold=<item> puts that item in the selected slot (Creative; like `give`, no toast)
    if (params.hold && !survival.inSurvival) {
      hotbar[selected] = params.hold;
      hud.setHotbar(hotbar, selected);
    }
    // §103 screenshot aid: ?zoom=2|4|8 looks through a carried Spyglass at once, as the zoom command does
    if (params.zoom && spyglassCarried()) spyglass.lock(params.zoom);


    ctx = buildCommandContext();
    runner = new RuneRunner(runeStore, ctx);
    ctx.runner = runner;
    runner.onLog = (line, isError) => logLine(line, isError);
    runner.onTrigger = (_key, source) => {
      if (source === SOURCE.INTERACT || source === SOURCE.STEP) audio.playClick();
    };
    runner.seedStep();
    if (physicsNotePending) {
      physicsNotePending = false;
      logLine(OLD_WORLD_PHYSICS_NOTE);
    }
    if (upgradeNotePending) {
      upgradeNotePending = false;
      logLine(UPGRADED_NOTE);
    }
    if (survivalBegun) {
      // §1.2 / §14.2: a survival state that has just begun starts with the Handbook in the last hotbar slot.
      survivalBegun = false;
      sayBeginLines(ensureHandbook(pack));
    }

    savedEditVersion = world.editVersion;
    savedRunesVersion = runeStore.version;
    markCircuitsSaved();
    savedX = player.x;
    savedY = player.y;
    savedZ = player.z;
    autosaveAccum = 0;
    if (!restoring) doSave(false); // a new world claims its slot at once (§41); a no-op under ?nosave
    fov = FOV;
    leftHold.held = 0;
    placeHeld = 0;
    updateHit();

    menus.hideLoading();
    // §2.5 step 6: a world saved on the death screen reloads onto it — never into click-to-play (z 35, above it) or play.
    if (stateAfterLoading({ dead: Boolean(survival.dead), autoplay }) === STATE.DEAD) {
      setState(STATE.DEAD);
      controls.setEnabled(false);
      showDeathAfterLoad();
      return;
    }
    if (autoplay) {
      enterPlaying();
      showDebugUi();
      if (params.avatarMenu && !params.smoke) {
        // §91 ?ui=avatars with ?autoplay: the chooser over the pause menu (screenshots)
        pause();
        avatarMenu.open();
      }
      // §6.7: ?scene= for screenshots (the smoke test builds its scene itself, after its own steps).
      if (params.scene && !params.smoke) buildScene(params.scene, 2);
    } else {
      setState(STATE.CLICK_TO_PLAY);
      menus.showClickToPlay();
    }
  }

  /**
   * `?ui=console|editor|picker|pack|device|pause` with autoplay (pause: the pause menu): open the console, place a rune block three cells ahead and open its
   * editor, open the block picker, the pack screen (Survival) or the device panel on a demo Clockwork Timer (screenshots).
   */
  function showDebugUi() {
    if (!params.ui || !runner || !player || params.smoke) return; // a modal would stall the smoke sequence
    if (params.ui === 'picker') {
      openPicker();
      return;
    }
    if (params.ui === 'pause') {
      pause();
      return;
    }
    if (params.ui === 'device') {
      // §6.7: a Clockwork Timer three cells ahead (30 s, repeat, labelled), then its panel.
      const [fx, fz] = yawToForward(controls.yaw);
      const [q, r] = worldToHex(player.x + fx * 3, player.z + fz * 3);
      const y = Math.max(0, Math.floor(player.y) - 1);
      runner.runConsoleLine(`setblock ${q} ${y} ${r} clockwork_timer`);
      if (circuits) circuits.applySettings(q, y, r, { s: 30, m: 'repeat', l: 'Quarry clock' });
      openDevicePanel(q, y, r);
      return;
    }
    if (params.ui === 'pack' || params.ui === 'tree') {
      // The Pack & Making screen (§9.10): Survival only. Under ?nosave an empty pack is stocked with the screen's demo kit
      // (nothing is saved), so the screenshot shows a lived-in pack.
      if (!survival.inSurvival) return;
      if (params.nosave && params.kit !== null) {
        // §94.4 ?kit=none|<items>: exactly this kit (none: the start of a world, the handbook alone)
        for (const { k, n } of params.kit) pack.give(k, n);
      } else if (params.nosave && pack.slots.every((s) => s === null || s.k === HANDBOOK_KEY)) {
        const demo = demoPackView();
        demo.slots.forEach((s, i) => { if (s && !pack.slots[i]) pack.setSlot(i, s); });
        demo.wear.forEach((s, i) => { if (s) pack.setWear(i, s); });
      }
      openPack();
      if (params.ui === 'tree' && packUI) packUI.openTree(); // §94: the build tree over it
      return;
    }
    if (params.ui === 'console') {
      openConsole('');
      consoleUI.log(runner.runConsoleLine('help').message);
      return;
    }
    const [fx, fz] = yawToForward(controls.yaw);
    const [q, r] = worldToHex(player.x + fx * 3, player.z + fz * 3);
    const y = Math.max(0, Math.floor(player.y) - 1);
    runner.runConsoleLine(`setblock ${q} ${y} ${r} rune_block`);
    const rune = runeStore.set(q, y, r, { label: 'lift', script: '# runs on R\nsay Going up\nhexring @ @1 @ 2 3 sandstone\nwait 1\ntp @ @4 @', stepOn: true, chain: true });
    if (rune) openEditor(rune);
  }

  /**
   * `?scene=` (DESIGN-circuits §6.7): 'vortex' sets off a Collapsar Charge 8 cells ahead (`delay` seconds later), 'circuits'
   * flattens the ground 10 cells ahead and builds the §4.14 worked examples there (diagnostics.circuitSceneWrites); §101
   * 'wind' sets a lit campfire and two pennants ahead (diagnostics.WIND_SCENE), 'wind-rain' the same and forces the rain.
   * @param {string} name
   * @param {number} [delay]
   * @returns {{ ok: boolean, message: string, named?: Record<string, [number, number, number]> }}
   */
  function buildScene(name, delay = 0) {
    if (!world || !player || !circuits) return { ok: false, message: 'no world is loaded' };
    const [fx, fz] = yawToForward(controls.yaw);
    const feet = Math.floor(player.y + 1e-3);
    if (name === 'vortex') {
      const [q, r] = worldToHex(player.x + fx * 8, player.z + fz * 8);
      let y = Math.min(WORLD_HEIGHT - 1, feet + 8);
      while (y > 1 && !isSolid(world.getBlock(q, y - 1, r))) y--;
      if (!world.setBlock(q, y, r, BLOCK.COLLAPSAR_CHARGE)) return { ok: false, message: `could not place the charge at (${q}, ${y}, ${r})` };
      sceneNamed = { charge: [q, y, r] };
      if (delay > 0) {
        sceneCharge = { q, y, r, at: fxTime + delay };
        return { ok: true, message: `a collapsar charge at (${q}, ${y}, ${r}) goes off in ${delay} s`, named: sceneNamed };
      }
      const res = blackHoles.activate(q, y, r, blackHoleWorld);
      return { ok: res.ok, message: res.message, named: sceneNamed };
    }
    if (name.startsWith('bh-')) return buildHoleScene(name.slice(3), fx, fz, feet); // §109
    if (name === 'portals' || name === 'portals-closing' || name === 'portal-gun') return buildPortalScene(fx, fz, feet, name === 'portals', name === 'portal-gun'); // §110
    if (name === 'vehicles' || name.startsWith('vehicle-')) return buildVehicleScene(name.slice(8)); // §111
    if (name === 'wind' || name === 'wind-rain') return buildWindScene(fx, fz, feet, name === 'wind-rain');
    if (name === 'zombies' || name === 'crowd' || name === 'watcher' || name === 'phantom') return buildFigureScene(name, fx, fz);
    if (Object.hasOwn(ANIMAL_SCENES, name)) return buildAnimalScene(fx, fz, feet, /** @type {'animals'|'animal-variants'|'animal-close'} */ (name));
    if (name === 'plants') return buildPlantScene(fx, fz, feet);
    if (name === 'fishing') return buildFishingScene(fx, fz, feet);
    if (name !== 'circuits') return { ok: false, message: `unknown scene "${name}"` };
    const [qa, ra] = worldToHex(player.x + fx * 10, player.z + fz * 10);
    const q0 = qa - 5;
    const r0 = ra - Math.floor(((CIRCUIT_SCENE_ROWS.length - 1) * SCENE_ROW_GAP) / 2);
    const scene = circuitSceneWrites(q0, feet, r0);
    const box = scene.bounds;
    // Flat stone ground under the whole scene (placed stone on natural ground passes the earth walk), open air above.
    for (let q = box.q0 - 2; q <= box.q1 + 2; q++) {
      for (let r = box.r0 - 2; r <= box.r1 + 2; r++) {
        for (let y = feet; y <= feet + 6 && y < WORLD_HEIGHT; y++) if (world.getBlock(q, y, r) !== BLOCK.AIR) world.setBlock(q, y, r, BLOCK.AIR);
        for (let y = feet - 1; y >= Math.max(1, feet - 8); y--) {
          if (isSolid(world.getBlock(q, y, r))) break;
          world.setBlock(q, y, r, BLOCK.STONE);
        }
      }
    }
    for (const [q, y, r, id] of scene.blocks) world.setBlock(q, y, r, id);
    for (const [q, y, r, face] of scene.faces) circuits.setInputFace(q, y, r, face);
    for (const [q, y, r, partial] of scene.settings) circuits.applySettings(q, y, r, partial);
    sceneNamed = scene.named;
    return { ok: true, message: `built the circuit examples at (${q0}, ${feet}, ${r0})`, named: scene.named };
  }

  /**
   * §101 `?scene=wind`: each piece of WIND_SCENE on the ground ahead (the column cleared above the player's feet level
   * and filled with stone under it), and with `rain` the rain forced on, at its full strength at once, its drops already
   * falling.
   * @param {number} fx @param {number} fz  the way the player looks @param {number} feet @param {boolean} rain
   * @returns {{ ok: boolean, message: string, named: Record<string, [number, number, number]> }}
   */
  function buildWindScene(fx, fz, feet, rain) {
    const w = /** @type {World} */ (world);
    /** @type {Record<string, [number, number, number]>} */
    const named = {};
    for (const [piece, ahead, right] of WIND_SCENE) {
      // the player's right is the forward vector turned a quarter: (−fz, fx)
      const [q, r] = worldToHex(player.x + fx * ahead - fz * right, player.z + fz * ahead + fx * right);
      for (let y = feet; y <= feet + 3 && y < WORLD_HEIGHT; y++) if (w.getBlock(q, y, r) !== BLOCK.AIR) w.setBlock(q, y, r, BLOCK.AIR);
      for (let y = feet - 1; y >= Math.max(1, feet - 8); y--) {
        if (isSolid(w.getBlock(q, y, r))) break;
        w.setBlock(q, y, r, BLOCK.STONE);
      }
      w.setBlock(q, feet, r, piece === 'campfire' ? BLOCK.CAMPFIRE : BLOCK.PENNANT);
      named[piece] = [q, feet, r];
    }
    if (rain) {
      theWeather().force('rain');
      // a screenshot aid: the shower at its full strength at once, the sky grey and the drops already falling (a headless
      // browser may draw a frame only every few seconds, too few for the rain to build up by itself)
      weatherFx.falling = 1;
      weatherFx.shown = 1;
      weatherFx.overcast = 1;
      const view = {
        x: player.x, y: player.y + getEyeHeight(player), z: player.z, intensity: 1, snow: weatherFx.snow, getBlock: w.getBlock,
        daylight: sky.daylight, wind: windNow(),
      };
      for (let i = 0; i < 150; i++) rainRenderer.update(1 / 60, view);
    }
    sceneNamed = named;
    return { ok: true, message: `the wind scene: a campfire and two pennants ahead${rain ? ', in the rain' : ''}`, named };
  }

  /**
   * §104 `?scene=zombies|crowd|watcher|phantom`: stage figures ahead of the player, facing it, on a patch of ground made
   * level with the player's feet (cleared above, filled below with what the player stands on, like ?scene=wind) —
   * ZOMBIE_SCENE's walker, runner and alpha, the crowd of crowdScene(), the Watcher at WATCHER_SCENE, or the figure at the
   * edge of sight at PHANTOM_SCENE. They are drawn only (sceneZombies, sceneWatcher, scenePhantom), never added to a list
   * of mobs.
   * @param {'zombies'|'crowd'|'watcher'|'phantom'} name
   * @param {number} fx @param {number} fz  the way the player looks
   * @returns {{ ok: boolean, message: string }}
   */
  function buildFigureScene(name, fx, fz) {
    const w = /** @type {World} */ (world);
    const feet = Math.floor(player.y + 1e-3);
    const [pq, pr] = worldToHex(player.x, player.z);
    const under = w.getBlock(pq, feet - 1, pr);
    const ground = isSolid(under) ? under : BLOCK.GRASS_BLOCK;
    /** make a hex patch round (cq, cr) level with the player's feet: open air above, `ground` below */
    const level = (cq, cr, radius) => {
      for (let q = cq - radius; q <= cq + radius; q++) {
        for (let r = cr - radius; r <= cr + radius; r++) {
          if (hexLength(q - cq, r - cr) > radius || (q === pq && r === pr)) continue;
          for (let y = feet; y <= feet + 4 && y < WORLD_HEIGHT; y++) if (w.getBlock(q, y, r) !== BLOCK.AIR) w.setBlock(q, y, r, BLOCK.AIR);
          for (let y = feet - 1; y >= Math.max(1, feet - 8); y--) {
            if (isSolid(w.getBlock(q, y, r)) && y < feet - 1) break;
            if (w.getBlock(q, y, r) !== ground) w.setBlock(q, y, r, ground);
          }
        }
      }
    };
    /** where `ahead` metres forward and `right` to the right of the player stands, and the yaw that faces the player */
    const spot = (ahead, right, turn = 0) => {
      const x = player.x + fx * ahead - fz * right;
      const z = player.z + fz * ahead + fx * right;
      const [q, r] = worldToHex(x, z);
      return { x, y: feet, z, q, r, yaw: Math.atan2(x - player.x, z - player.z) + turn };
    };
    const centre = (ahead, radius) => {
      const [q, r] = worldToHex(player.x + fx * ahead, player.z + fz * ahead);
      level(q, r, radius);
    };
    if (name === 'zombies') centre(4.5, 4);
    else if (name === 'crowd') centre(11, 9);
    else if (name === 'watcher') centre(WATCHER_SCENE.ahead, 3);
    else centre(PHANTOM_SCENE.ahead, 4);
    const staged = (kind, at, mode, walkPhase, id) => ({
      id, kind, x: at.x, y: at.y, z: at.z, yaw: at.yaw, mode, walkPhase, swing: 0, hurt: 0, smoking: false,
      tilt: ((id * 0.37) % 0.4) - 0.2, side: id % 2 ? 1 : -1, shield: 0, daylit: false, provoked: 0, rallied: false,
    });
    if (name === 'zombies') {
      sceneZombies = ZOMBIE_SCENE.map(([kind, ahead, right, mode, phase, id]) => staged(kind, spot(ahead, right), mode, phase, id));
      return { ok: true, message: 'the zombies scene: a walker, a runner and an alpha ahead' };
    }
    if (name === 'crowd') {
      sceneZombies = crowdScene().map((c) => staged(c.kind, spot(c.ahead, c.right, c.turn), c.mode, c.walkPhase, c.id));
      return { ok: true, message: `the crowd scene: ${sceneZombies.length} zombies ahead` };
    }
    if (name === 'watcher') {
      const at = spot(WATCHER_SCENE.ahead, WATCHER_SCENE.right);
      sceneWatcher = { x: at.x, y: at.y, z: at.z, q: at.q, r: at.r, yaw: at.yaw, headYaw: at.yaw, headPitch: 0.08, kind: 'summon' };
      return { ok: true, message: 'the watcher scene: the Watcher ahead' };
    }
    const at = spot(PHANTOM_SCENE.ahead, PHANTOM_SCENE.right);
    scenePhantom = { x: at.x, y: at.y, z: at.z, yaw: at.yaw, age: 1, alpha: FIGURE_ALPHA, d0: PHANTOM_SCENE.ahead };
    return { ok: true, message: 'the phantom scene: the figure at the edge of sight' };
  }

  /**
   * §69.1 `?scene=animals|animal-variants|animal-close`: each creature of ANIMAL_SCENES on grass ahead (its column cleared above the
   * player's feet level and filled under it; a fish in a dug cell of water, a snared one on a sprung snare), facing the
   * player turned as given, and held there every frame (holdScene) — a screenshot aid for the models.
   * @param {number} fx @param {number} fz  the way the player looks @param {number} feet
   * @param {'animals'|'animal-variants'|'animal-close'} name
   * @returns {{ ok: boolean, message: string }}
   */
  function buildAnimalScene(fx, fz, feet, name) {
    const w = /** @type {World} */ (world);
    sceneHold = [];
    const face = controls.yaw + Math.PI; // an animal with this yaw faces the player
    // a flat meadow under the lineup and round the player: grass at the feet level, open air above it
    const meadow = new Set();
    for (let a = -2; a <= 13; a += 0.4) {
      for (let b = -10; b <= 10; b += 0.4) {
        const [q, r] = worldToHex(player.x + fx * a - fz * b, player.z + fz * a + fx * b);
        const key = `${q},${r}`;
        if (meadow.has(key)) continue;
        meadow.add(key);
        for (let y = feet; y <= feet + 8 && y < WORLD_HEIGHT; y++) if (w.getBlock(q, y, r) !== BLOCK.AIR) w.setBlock(q, y, r, BLOCK.AIR);
        for (let y = feet - 2; y >= Math.max(1, feet - 10); y--) {
          if (isSolid(w.getBlock(q, y, r))) break;
          w.setBlock(q, y, r, BLOCK.DIRT);
        }
        w.setBlock(q, feet - 1, r, BLOCK.GRASS_BLOCK);
      }
    }
    for (const [kind, ahead, right, turn, fields] of ANIMAL_SCENES[name]) {
      const x = player.x + fx * ahead - fz * right;
      const z = player.z + fz * ahead + fx * right;
      const [q, r] = worldToHex(x, z);
      if (kind === 'fish') {
        w.setBlock(q, feet - 2, r, BLOCK.DIRT);
        w.setBlock(q, feet - 1, r, BLOCK.WATER);
      }
      if (fields.trapped) w.setBlock(q, feet, r, BLOCK.SNARE_SPRUNG);
      const yaw = face + turn;
      const sex = fields.sex === 'm' ? 'm' : 'f';
      const body = kind === 'pig' ? pigs.spawn(x, feet, z, yaw, sex) : animals.spawn(kind, x, kind === 'fish' ? feet - 1 + 0.875 - FISH_UNDER : feet, z, yaw, sex);
      if (!body) continue;
      sceneHold.push({ body, x: body.x, y: body.y, z: body.z, yaw, fields: { mode: 'walk', ...fields, ...(fields.trapped ? { trapCell: [q, feet, r], trapT: 0 } : {}) } });
    }
    return { ok: true, message: `the ${name.replace('-', ' ')} scene: ${sceneHold.length} creatures ahead` };
  }

  /** §69.1: put the lineup back where it was put, turned as it was, its fields as given, its legs straight. */
  function holdScene() {
    for (const h of /** @type {NonNullable<typeof sceneHold>} */ (sceneHold)) {
      const b = h.body;
      b.x = h.x;
      b.y = h.y;
      b.z = h.z;
      b.vx = 0;
      b.vy = 0;
      b.vz = 0;
      b.yaw = h.yaw;
      b.targetYaw = h.yaw;
      b.timer = 99;
      if (!h.fields.trapped) b.walkPhase = Math.PI;
      Object.assign(b, h.fields);
    }
  }

  /**
   * §106 `?scene=fishing`: a round pond FISHING_SCENE.radius cells across its middle and FISHING_SCENE.deep deep, on
   * level grass FISHING_SCENE.ahead m ahead, two fish in it; with the Fishing Rod in hand the float is cast to its middle.
   * @param {number} fx @param {number} fz  the way the player looks @param {number} feet
   * @returns {{ ok: boolean, message: string }}
   */
  function buildFishingScene(fx, fz, feet) {
    const w = /** @type {World} */ (world);
    const S = FISHING_SCENE;
    const [cq, cr] = worldToHex(player.x + fx * S.ahead, player.z + fz * S.ahead);
    const [pq, pr] = worldToHex(player.x, player.z);
    /** level a disc of grass round (q0, r0): open air above the feet, dirt under */
    const level = (q0, r0, radius) => {
      for (let q = q0 - radius; q <= q0 + radius; q++) {
        for (let r = r0 - radius; r <= r0 + radius; r++) {
          if (hexLength(q - q0, r - r0) > radius) continue;
          for (let y = feet; y <= feet + 6 && y < WORLD_HEIGHT; y++) if (w.getBlock(q, y, r) !== BLOCK.AIR) w.setBlock(q, y, r, BLOCK.AIR);
          w.setBlock(q, feet - 1, r, BLOCK.GRASS_BLOCK);
          for (let y = feet - 2; y >= Math.max(1, feet - 8); y--) {
            if (isSolid(w.getBlock(q, y, r))) break;
            w.setBlock(q, y, r, BLOCK.DIRT);
          }
        }
      }
    };
    level(pq, pr, 2);
    level(cq, cr, S.radius + 3);
    for (let q = cq - S.radius; q <= cq + S.radius; q++) {
      for (let r = cr - S.radius; r <= cr + S.radius; r++) {
        if (hexLength(q - cq, r - cr) > S.radius) continue;
        for (let y = feet - S.deep; y <= feet - 1; y++) w.setBlock(q, y, r, BLOCK.WATER);
        w.setBlock(q, feet - S.deep - 1, r, BLOCK.SAND);
      }
    }
    const swim = feet - 1 + 0.875 - FISH_UNDER;
    for (const [dq, dr] of [[-1, 1], [1, 0]]) {
      const [x, z] = hexToWorld(cq + dq, cr + dr);
      animals.spawn('fish', x, swim, z, 0, dq < 0 ? 'f' : 'm');
    }
    if (heldItemKey() === ROD_KEY) {
      const [x, z] = hexToWorld(cq, cr);
      fishing.cast(x, feet + 1.2, z, 0, -1, 0);
    }
    return { ok: true, message: `the fishing scene: a pond ${S.deep} cells deep ahead, two fish${fishing.out ? ', the float cast' : ''}` };
  }

  /**
   * §105 `?scene=plants`: one of every plant (diagnostics.plantSceneCells) in rows ahead — the first `?ahead=` m away —
   * each on a column of level ground at the player's feet (cleared above, its own soil on top, filled under it), a
   * strip of open ground round them.
   * @param {number} fx @param {number} fz  the way the player looks @param {number} feet
   * @returns {{ ok: boolean, message: string, named: Record<string, [number, number, number]> }}
   */
  function buildPlantScene(fx, fz, feet) {
    const w = /** @type {World} */ (world);
    const cells = plantSceneCells(player.x, player.z, fx, fz, params.ahead ?? PLANT_SCENE_AHEAD);
    /** @type {Map<string, number>} every column the scene levels (the plants', the player's and all round them): its soil */
    const ground = new Map();
    const [pq, pr] = worldToHex(player.x, player.z);
    const qs = [pq, ...cells.map((c) => c.q)];
    const rs = [pr, ...cells.map((c) => c.r)];
    for (let q = Math.min(...qs) - 3; q <= Math.max(...qs) + 3; q++) {
      for (let r = Math.min(...rs) - 3; r <= Math.max(...rs) + 3; r++) ground.set(`${q},${r}`, BLOCK.GRASS_BLOCK);
    }
    for (const c of cells) ground.set(`${c.q},${c.r}`, c.under);
    for (const [key, soil] of ground) {
      const [q, r] = key.split(',').map(Number);
      for (let y = feet; y <= feet + 8 && y < WORLD_HEIGHT; y++) if (w.getBlock(q, y, r) !== BLOCK.AIR) w.setBlock(q, y, r, BLOCK.AIR);
      w.setBlock(q, feet - 1, r, soil);
      for (let y = feet - 2; y >= Math.max(1, feet - 8); y--) {
        if (isSolid(w.getBlock(q, y, r))) break;
        w.setBlock(q, y, r, BLOCK.DIRT);
      }
    }
    /** @type {Record<string, [number, number, number]>} */
    const named = {};
    for (const c of cells) {
      w.setBlock(c.q, feet, c.r, c.id);
      named[getBlockDef(c.id).name] = [c.q, feet, c.r];
    }
    sceneNamed = named;
    return { ok: true, message: `the plant scene: ${cells.length} plants in rows ahead`, named };
  }

  function enterPlaying() {
    if (survival.dead) return; // §2.5: the death screen is modal; only Wake up leaves it
    menus.hideClickToPlay();
    menus.hidePause();
    setState(STATE.PLAYING);
    controls.setEnabled(true);
    controls.lock();
    audio.resume();
    if (params.smoke && !smokeStarted) {
      smokeStarted = true;
      runSmokeTest(game, win);
    }
  }

  function pause() {
    if (state !== STATE.PLAYING) return;
    setState(STATE.PAUSED);
    controls.setEnabled(false);
    controls.unlock();
    menus.showPause(world.seed, physicsMenuState(), pauseWorldLabel()); // also resets the quit button to "Save & Quit"
    quitUnsavedArmed = false;
    menus.setZombiesState(zombies.enabled);
    menus.setModeState(survival.mode); // §1.1 the Mode switch
    menus.setDeviceSwitches(deviceSwitches()); // v0.10 the Devices row
    if (net) { // §97.3: the server keeps the world; the menu says who is here
      const quit = doc.getElementById('btn-quit');
      if (quit) quit.textContent = 'Leave Server';
      refreshPausePlayers();
    }
    doSave(false);
  }

  /** The pause menu's Devices row (§6.2.17). */
  function deviceSwitches() {
    return { circuits: circuits ? circuits.enabled : true, blackholes: blackHoles.enabled };
  }

  function resume() {
    if (state !== STATE.PAUSED) return;
    enterPlaying();
  }

  function openPicker() {
    if (state !== STATE.PLAYING) return;
    setState(STATE.PICKER); // before unlock(): the lock-change handler must not read 'playing'
    controls.setEnabled(false);
    controls.unlock();
    hud.setPickerOpen(true);
    menus.showPicker(hotbar, selected);
    leftHold.held = 0;
    placeHeld = 0;
    controlLatch.release();
  }

  function closePicker() {
    if (state !== STATE.PICKER) return;
    menus.hidePicker();
    hud.setPickerOpen(false);
    enterPlayingFromModal();
  }

  /**
   * Leave a modal (picker / console / editor). Esc is not a user-activation event, so the pointer lock request
   * can be refused; if it is not back shortly, fall into click-to-play instead of a dead "playing" state.
   */
  function enterPlayingFromModal() {
    enterPlaying();
    win.setTimeout(() => {
      if (disposed || state !== STATE.PLAYING || controls.locked) return;
      setState(STATE.CLICK_TO_PLAY);
      controls.setEnabled(false);
      doSave(false); // like pause(): the overlay may sit there for a long time
      menus.showClickToPlay();
    }, RELOCK_CHECK_MS);
  }

  function openConsole(prefill) {
    if (state !== STATE.PLAYING) return;
    setState(STATE.CONSOLE); // before unlock(): the lock-change handler must not read 'playing'
    controls.setEnabled(false);
    controls.unlock();
    consoleUI.open(prefill);
    leftHold.held = 0;
    placeHeld = 0;
  }

  function closeConsole() {
    if (state !== STATE.CONSOLE) return;
    consoleUI.close();
    enterPlayingFromModal();
  }

  /** @param {import('./types.js').Rune} rune */
  function openEditor(rune) {
    if (state !== STATE.PLAYING || !rune) return;
    if (net) {
      logLine('Rune blocks cannot be edited on a server yet');
      return;
    }
    editorKey = rune.key;
    setState(STATE.EDITOR);
    controls.setEnabled(false);
    controls.unlock();
    runeEditor.open(rune, runner ? runner.getLastRun(rune.key) : null);
    leftHold.held = 0;
    placeHeld = 0;
  }

  function closeEditor() {
    if (state !== STATE.EDITOR) return;
    runeEditor.close();
    editorKey = null;
    enterPlayingFromModal();
  }

  /**
   * Close the world and show the Worlds screen. The caller has saved (or failed to: `message` then says so on the panel).
   * @param {string} [message]  red status line on the Worlds panel
   */
  function quitToTitle(message = '') {
    if (net) {
      net.close();
      net = null;
      netRejoins = 0;
    }
    setOnServer(false);
    remotes.clear();
    remoteRenderer.clear();
    sceneZombies = null; // §104: staged figures belong to the world they were staged in
    sceneWatcher = null;
    scenePhantom = null;
    if (runner) runner.reset();
    runner = null;
    ctx = null;
    runeStore.clear();
    if (world) {
      world.dispose();
      world = null;
    }
    blockPhysics = null;
    litTarget = null;
    particles.clear();
    fallingRenderer.sync([], 0);
    circuitRenderer.syncMoving(null);
    fallingRenderer.setFlash(0, 0, 0, 0);
    zombies.clear();
    zombieTarget = null;
    hurtFlash = 0;
    hud.setHurtFlash(0);
    resetSpyglass(); // §103: no eyepiece, slowed look or last power carried into the next world
    resetFishing(); // §106
    watcher.clear();
    clearCircuits();
    clearSurvival();
    quietWorldSounds(); // v0.16 (§82)
    player = null;
    hit = null;
    waterHit = null;
    renderer.setHighlight(null);
    showTitle(currentSlot, message); // the Worlds screen, the world just left focused
  }

  /** A new world's circuit session state (startLoading): nothing carries over from the last world but the pocket wavelength. */
  function resetCircuitSession() {
    infall.clear();
    vortexAcc.clear();
    bhEvents.length = 0;
    flashState.level = 0;
    flashState.sinceStart = Infinity;
    flashKind = 'white';
    flashTrigger = null;
    hud.setFlashOverlay(0, 'white');
    controlLatch.release();
    rHeldCell = null;
    kegExplainAt = -Infinity;
    geoBuilt.geometry = -1;
    geoBuilt.at = -Infinity;
    geoEye[0] = NaN;
    if (devicePanel.isOpen()) devicePanel.close();
    deviceKey = null;
    circuitRenderer.setGeometry(null);
    circuitRenderer.syncOverlays([], fxTime, 0);
    vortexRenderer.sync([], fxTime, [0, 0, 0]);
    portalRenderer.sync([], fxTime);
    droneLoop.set(0, 1);
  }

  /** §6.6 quitToTitle / dispose: forget the world's circuits, the configured parts, the infall and every circuit drawing. */
  function clearCircuits() {
    circuits = null;
    circuitStore.clear();
    blackHoles.clear();
    portals.clear(); // §110
    vehicleControl.clear(); // §111
    vehicleHud.show(null);
    vehicleHud.ring(null);
    vehicleRenderer.sync([], [], 0);
    portalAnchorCount = 0;
    resetCircuitSession();
  }

  /** §9.5 quitToTitle / dispose: forget every survival object and hide its screens and HUD. */
  function clearSurvival() {
    survival.import(null);
    survival.mode = 'creative';
    pack.clear();
    containers.clear();
    fireSlots.clear();
    regrowth.clear();
    growth.clear();
    spread.clear();
    waterCycle.clear();
    refill.clear();
    tapped.clear();
    craftQueue.clear();
    resetSurvivalInput();
    pendingDeath = null;
    pendingKnock = 0;
    pendingCrush = 0;
    pendingModeSwitch = null;
    packSession.cursor = null;
    packSession.container = null;
    packContainer = null;
    climateSample = null;
    resetSleep(); // §87
    packUI.close();
    menus.hideDeath();
    if (handbookUI.isOpen()) handbookUI.close();
    renderer.setDigProgress(null, 0);
    hud.setSurvivalVisible(false);
    hud.setHotbarStacks(null, selected);
    hud.setActionProgress(null);
    hud.setJobChip(null);
  }

  // ---- menus / hud callbacks ------------------------------------------------------------------------

  menus = createMenus(doc, atlasCanvas, {
    // ---- the Worlds panel (§41): every action works on one slot; nothing is written under ?nosave ----
    onPlayWorld(slot) {
      if (state !== STATE.TITLE) return;
      resumeSaving();
      const data = loadSlot(slot);
      if (!data) {
        refreshWorlds(`World ${slot} could not be loaded`, true, slot); // emptied or damaged meanwhile (another tab)
        return;
      }
      currentSlot = slot;
      worldName = data.meta.name;
      worldCreatedAt = data.meta.createdAt;
      audio.resume();
      startLoading(data.seed, data);
    },
    onNewWorld(slot, name, seedText, opts) {
      if (state !== STATE.TITLE) return;
      resumeSaving();
      if (!params.nosave && listSlots()[slot - 1]?.status !== 'empty') {
        refreshWorlds(`Slot ${slot} is not empty any more`, true, slot);
        return;
      }
      currentSlot = slot;
      worldName = normalizeWorldName(name, slot);
      worldCreatedAt = Date.now();
      audio.resume();
      // §1.3: "Survival resources" checked (the default) → GEN_LATEST, cleared → today's land (generation 1).
      startLoading(seedFromInput(seedText), null, { survivalResources: !(opts && opts.survivalResources === false) });
    },
    onRenameWorld(slot, name) {
      if (state !== STATE.TITLE) return;
      if (params.nosave) {
        refreshWorlds('Saving is off (?nosave=1): worlds cannot be changed', true, slot);
        return;
      }
      const res = renameSlot(slot, name);
      refreshWorlds(res.ok ? `Renamed to “${res.name}”` : worldsFailMessage('rename', res.reason), !res.ok, slot);
    },
    onDuplicateWorld(slot) {
      if (state !== STATE.TITLE) return;
      if (params.nosave) {
        refreshWorlds('Saving is off (?nosave=1): worlds cannot be changed', true, slot);
        return;
      }
      const res = duplicateSlot(slot);
      if (res.ok) refreshWorlds(`Copied to slot ${res.slot} as “${res.name}”`, false, res.slot);
      else refreshWorlds(worldsFailMessage('duplicate', res.reason), true, slot);
    },
    onDeleteWorld(slot) {
      if (state !== STATE.TITLE) return;
      if (params.nosave) {
        refreshWorlds('Saving is off (?nosave=1): worlds cannot be changed', true, slot);
        return;
      }
      const before = listSlots()[slot - 1];
      const what = before && before.status === 'world' ? `“${before.name}”` : `the world in slot ${slot}`;
      if (deleteSlot(slot)) refreshWorlds(`Deleted ${what}`, false, slot);
      else refreshWorlds(`Could not delete ${what}`, true, slot);
    },
    onClickToPlay() {
      if (state !== STATE.CLICK_TO_PLAY) return;
      enterPlaying();
    },
    onResume() {
      resume();
    },
    onSave() {
      if (state !== STATE.PAUSED) return;
      doSave(true);
    },
    onStopRunes() {
      if (!runner) return;
      const n = runner.stopAll();
      hud.showSaveToast(`Stopped ${n} rune script${n === 1 ? '' : 's'}; triggers paused`);
      logLine(`stopall: stopped ${n} script${n === 1 ? '' : 's'}; rune triggers paused (press R on a rune or run resume)`);
    },
    onQuit() {
      if (state !== STATE.PAUSED) return;
      if (net) {
        quitToTitle(''); // the server keeps the world
        return;
      }
      const saved = params.nosave || doSave(false);
      if (!saved && !quitUnsavedArmed) {
        // The red toast says why; the world stays open and the button now reads "Quit Without Saving" (§41).
        quitUnsavedArmed = true;
        menus.setQuitUnsaved(true);
        return;
      }
      quitToTitle(saved ? '' : quitUnsavedMessage(worldName, lastSaveFailReason, slotHasSave()));
    },
    onPhysicsToggle(name) {
      if (state !== STATE.PAUSED || !blockPhysics || serverDecides()) return;
      const on = !blockPhysics.isEnabled(name);
      blockPhysics.setSwitch(name, on);
      menus.setPhysicsState(physicsMenuState());
      audio.playClick();
      hud.showSaveToast(`${name[0].toUpperCase()}${name.slice(1)} ${on ? 'on' : 'off'}`);
    },
    onZombiesToggle() {
      if (state !== STATE.PAUSED || serverDecides()) return;
      const on = !zombies.enabled;
      zombies.setEnabled(on); // off also removes every zombie
      menus.setZombiesState(on);
      audio.playClick();
      hud.showSaveToast(`Zombies ${on ? 'on' : 'off'}`);
    },
    // ---- v0.10 the pause menu's Devices row (§6.2.17): only the inactive half fires ----
    onSetCircuits(on) {
      if (state !== STATE.PAUSED || !circuits || serverDecides()) return;
      circuits.setEnabled(Boolean(on)); // on again: everything is solved settling, nothing fires (pitfall 37)
      menus.setDeviceSwitches(deviceSwitches());
      audio.playClick();
      hud.showSaveToast(`Circuits ${on ? 'on' : 'off'}`);
    },
    onSetBlackHoles(on) {
      if (state !== STATE.PAUSED || serverDecides()) return;
      blackHoles.setEnabled(Boolean(on));
      menus.setDeviceSwitches(deviceSwitches());
      audio.playClick();
      hud.showSaveToast(`Black holes ${on ? 'on' : 'off'}`);
    },
    onUndoPhysics() {
      if (state !== STATE.PAUSED || !blockPhysics || serverDecides()) return;
      // §1.5: Undo restores every cell an event wrote, which in Survival would duplicate what was mined from the debris.
      if (survival.inSurvival) {
        hud.showSaveToast('Undo is off in Survival', true);
        menus.setPhysicsState(physicsMenuState());
        return;
      }
      const res = blockPhysics.undo();
      // The game is paused (no streaming step): re-mesh the restored chunks now so the menu's backdrop shows the result.
      for (let i = 0; i < 32 && [...world.chunks.values()].some((c) => c.dirty && c.lazy && c.meshed); i++) world.update(player.x, player.z);
      logLine(res.message, !res.ok);
      hud.showSaveToast(res.ok ? `Undone: ${res.restored} block${res.restored === 1 ? '' : 's'} restored` : 'Nothing to undo', !res.ok);
      menus.setPhysicsState(physicsMenuState());
    },
    onPickBlock(blockId, slot) {
      // §98: a block, or an item that is not one (a tool, a weapon, food, …)
      if (state !== STATE.PICKER || !(isItemPick(blockId) || (typeof blockId === 'number' && isPlaceable(blockId)))) return;
      if (slot === null || slot === undefined) {
        assignSlot(selected, blockId);
        audio.playClick();
        closePicker();
      } else if (Number.isInteger(slot) && slot >= 0 && slot < HOTBAR_SIZE) {
        // Digit while hovering: assign and stay open. (Not re-calling showPicker on purpose: it would clear
        // the hover state, so a second digit press without moving the mouse would be ignored.)
        assignSlot(slot, blockId);
        audio.playClick();
      }
    },
    onPickerClose() {
      closePicker();
    },
    // ---- v0.9 Survival ----
    /** §1.1: the inactive half of the Mode switch. A generation-1 world going to Survival asks first (§1.3). */
    async onModeSelect(mode) {
      if (state !== STATE.PAUSED || !world || (mode !== 'creative' && mode !== 'survival')) return;
      if (mode === survival.mode || serverDecides()) return;
      if (mode === 'survival' && world.gen < 2) {
        const worldAtAsk = world;
        const yes = await menus.confirm({ ...UPGRADE_CONFIRM });
        // Anything may have happened while the dialog was up (Resume, Quit, another world): ask again next time.
        if (!yes || state !== STATE.PAUSED || world !== worldAtAsk) return;
      }
      requestMode(mode);
      audio.playClick();
    },
    onWake() {
      wake();
    },
    onDeathQuit() {
      if (state !== STATE.DEAD) return;
      const saved = params.nosave || doSave(false);
      quitToTitle(saved ? '' : quitUnsavedMessage(worldName, lastSaveFailReason, slotHasSave()));
    },
    /** §14.4: the Guide button on the title screen and in the pause menu. */
    onGuide() {
      openGuide();
    },
  });

  hud.onSlotClick = (slot) => {
    if (state !== STATE.PICKER) return;
    if (!Number.isInteger(slot) || slot < 0 || slot >= HOTBAR_SIZE) return;
    selected = slot;
    hud.setSelected(slot);
    menus.showPicker(hotbar, selected);
  };

  controls.onLockChange = (locked) => {
    if (!locked) {
      if (state === STATE.PLAYING) pause();
    } else if (state === STATE.PAUSED) {
      // Lock re-acquired (e.g. a click that slipped past the menu): treat as resume.
      resume();
    } else if (state === STATE.CLICK_TO_PLAY && player) {
      // A lock requested while closing a modal can arrive after the relock fallback showed the overlay.
      enterPlaying();
    }
  };

  // touch (multiplayer §5, CONTRACTS §95): the on-screen stick and buttons feed `controls`; null on a desktop. Back closes the
  // block picker or the console (no Esc on an iPad); any touch on the controls wakes a sleeper, as a click does.
  const touchUI = touchOn
    ? createTouchUI(doc, controls, {
      onPause: () => pause(),
      onBack: () => {
        closePicker();
        closeConsole();
      },
      onTouch: () => onSleepClick(),
      // §103: the Zoom button keeps the glass up, a tap a power (2×, 4×, 8×), then puts it down (a tablet has no wheel);
      // it is shown only while a Spyglass is carried
      onZoom: () => {
        if (spyglassCarried()) spyglass.button();
        else showHint(SPYGLASS_NEEDED);
      },
    })
    : null;
  /** touch: what the controls are told each frame (reused) */
  const touchView = { playing: false, back: false, survival: false, flying: false, zoom: false, zoomOn: false };

  // Clicking the canvas while playing without the lock (a failed/expired request) re-requests it.
  const onCanvasMouseDown = () => {
    if (state === STATE.PLAYING && !controls.locked) controls.lock();
  };
  canvas.addEventListener('mousedown', onCanvasMouseDown);

  // ---- game context for diagnostics -----------------------------------------------------------------

  /**
   * v0.9 adds (CONTRACTS §49; types.js's GameContext typedef is W0's and does not list them yet): survival, pack,
   * setMode(mode) (queued), getMode(), urlMode, selectSlot(i), interact(), digTargeted(dt), useSelected(dt).
   * @type {GameContext & { getDay: () => number, dispose: () => void, [key: string]: any }}
   */
  const game = {
    get world() {
      return world;
    },
    get player() {
      return player;
    },
    controls,
    renderer,
    hud,
    getTime: () => time,
    setTime(t) {
      if (Number.isFinite(t)) time = wrapTime(t);
    },
    getDay: () => day,
    getHit: () => hit,
    breakTargeted,
    placeSelected,
    teleport(x, y, z) {
      if (!player || !Number.isFinite(x + y + z)) return;
      player.x = x;
      player.y = y;
      player.z = z;
      player.vx = 0;
      player.vy = 0;
      player.vz = 0;
      player.onGround = false;
      // §2.4: every teleport (waking, a black hole's return, tp / tpw, runes) lands without fall damage, and lifting the
      // player out of the arrival cell is no crush.
      player.landSpeed = 0;
      teleportFrame = true;
      if (survival.inSurvival) survival.fallGrace = true;
      if (vehicleControl.riding()) vehicleControl.leave(true); // §111: … and the vehicle
      if (riding) {
        animals.dismount(riding); // a teleport leaves the horse behind
        riding = null;
      }
      detachBody(player, pigs.list); // a pig on the player's head (or under its feet) stays behind (§31)
      detachBody(player, zombies.list); // … and so does a zombie
      if (world) world.update(x, z);
      if (runner) runner.seedStep(); // arriving by teleport is not stepping onto a rune
      updateHit();
    },
    setLook(yaw, pitch) {
      if (Number.isFinite(yaw)) controls.yaw = yaw;
      if (Number.isFinite(pitch)) controls.pitch = pitch;
      updateHit();
    },
    getState: () => state,
    stepFrame: (dt) => stepFrame(dt),
    runCommand: (line) => (runner ? runner.runConsoleLine(line) : null),
    get runes() {
      return runeStore;
    },
    get runner() {
      return runner;
    },
    get physics() {
      return blockPhysics;
    },
    zombies,
    watcher,
    // ---- v0.10 circuits and black holes (§6.6 debug handle) ----
    get circuits() {
      return circuits;
    },
    circuitStore,
    blackHoles,
    infall,
    /** One frame of holding right-click on the current target (the real latch path; harness-like drivers). */
    rightClick: (pressed, dt = 0) => {
      if (!player || state !== STATE.PLAYING) return null;
      const mouse = { rightPressed: Boolean(pressed), right: true };
      const shift = controls.isDown('ShiftLeft') || controls.isDown('ShiftRight');
      if (survival.inSurvival) {
        survivalRight(mouse, dt);
        return null;
      }
      if (glassPlaceStep(mouse)) return 'glass'; // §103
      if (vehiclePlaceStep(mouse)) return 'vehicle'; // §111
      if (gunPlaceStep(mouse)) return 'gun'; // §110.6
      if (drawStep(mouse, dt)) return 'draw'; // §100
      return rightMouseStep(controlLatch, mouse, hit, shift, dt, latchEnv);
    },
    /** Let go of the right mouse button. */
    rightRelease: () => controlLatch.release(),
    /** Shift+R on the current target: the device panel or the rune editor. */
    editTarget: () => {
      if (player && state === STATE.PLAYING) editTarget();
    },
    openDevicePanel: (q, y, r) => openDevicePanel(q, y, r),
    closeDevicePanel: () => closeDevicePanel(),
    /** `?scene=` (§6.7) as the page was opened with, the scene builder and its named cells. */
    get urlScene() {
      return params.scene ?? null;
    },
    buildScene: (name, delay) => buildScene(name, delay),
    get sceneCells() {
      return sceneNamed;
    },
    /** Wire segments drawn (the F3 circuits line). */
    circuitSegments: () => geoTmp.seg.count,
    // ---- v0.9 Survival (§9.5 GameContext) ----
    survival,
    pack,
    // ---- v0.10 loose items (§60): the list, and Q / G ----
    animals,
    // ---- §88: the zones and their animals; what a zone holds; time for them alone ----
    fauna,
    zoneReport: (q, r) => fauna.zoneReport(q, r, animalWorld),
    /**
     * Advance every zone in memory as if `days` game days had passed (with Math.random): births, the young growing up,
     * wanderers. The clock does not move. @returns {ReturnType<Fauna['step']>|null}
     */
    faunaStep(days) {
      if (!world || !Number.isFinite(days)) return null;
      return fauna.step(Math.max(0, Math.min(365, days)), animalWorld);
    },
    /** §69: R on the animal under the crosshair (feed, shear, ride, sit), and the horse being ridden. */
    animalR: () => animalR(),
    getRiding: () => riding,
    vehicleControl, // §111
    // §91: the view and the avatar (probes and screenshots); nothing is stored
    getView: () => viewMode,
    setView(mode) {
      const m = normalizeViewMode(mode);
      if (!m) return false;
      viewMode = m;
      avatarMenu.setView(viewWords(m));
      return true;
    },
    getBoom: () => boom,
    getAvatar: () => avatarId,
    setAvatar(id) {
      avatarId = avatarById(id).id;
      avatarRenderer.setAvatar(avatarId);
      avatarMenu.setCurrent(avatarId);
      return avatarId;
    },
    avatarSwing: () => avatarSwing(),
    loose,
    handAction: (kind, n = 1) => handAction(kind, n),
    // ---- §80 farming: the two trackers, and time for them alone ----
    growth,
    spread,
    /**
     * Run the growth and spread steps as if `seconds` had passed (1 s steps, at most FARM_STEP_MAX_S of them), with
     * Math.random. Nothing else ages: not the clock, not the body, not regrowth.
     * @returns {{ seconds: number, sprouted: number, grown: number, failed: number, births: number }|null}
     */
    farmStep(seconds) {
      if (!world || !player || !Number.isFinite(seconds)) return null;
      const n = Math.max(0, Math.min(FARM_STEP_MAX_S, Math.floor(seconds)));
      const total = { seconds: n, sprouted: 0, grown: 0, failed: 0, births: 0 };
      for (let i = 0; i < n; i++) {
        const done = farmSecond(1, Math.random);
        total.sprouted += done.sprouted;
        total.grown += done.grown;
        total.failed += done.failed;
        total.births += done.births;
      }
      return total;
    },
    // ---- §84 seasons and rain: the weather, today's season, forcing the weather, setting the day ----
    get weather() {
      return world ? theWeather() : null;
    },
    /** seasonOf of this moment (the dryness moves through the day). */
    season: () => seasonOf(day + time),
    /** How hard it rains or snows on the player's biome now, 0..1 (0 while the weather is off: Creative). */
    rainNow: () => weatherFx.falling,
    /** The water system's env for the live world: `{ rain(q, r), dryness() }` (null without a world). */
    weatherEnv: () => (world ? weatherEnvNow() : null),
    /**
     * Force the weather for screenshots: 'rain' (full strength everywhere), 'dry' (none), or null for the real weather.
     * It drives the look, the sound and every effect; it is not saved.
     * @returns {'rain'|'dry'|null} what is forced now
     */
    setWeather(mode) {
      if (!world) return null;
      const w = theWeather();
      w.force(mode);
      return w.forced;
    },
    /** Set the day counter (a whole number from 1): the season follows. @returns {number} the day */
    setDay(n) {
      if (Number.isFinite(n)) day = Math.max(1, Math.floor(n));
      return day;
    },
    // ---- §83 water: the cycle's counts, a pool looked at, and time for the cycle alone ----
    waterCycle,
    /**
     * The body of water that the water in cell (q, y, r) is taken from (flowing water: the pool that feeds it).
     * @returns {{ cells: number, depth: number, quality: string, sea: boolean, stream: boolean, contained: boolean, covered: boolean, list: number[] }|null}
     *   `cells` how many cells it has (the sea: the 128 looked at), `depth` 3 full / 2 low / 1 shallow, `quality` fresh,
     *   salt or tainted, `list` its cells as (q, y, r) triples; null when the cell holds no water that a source feeds
     */
    waterBodyAt(q, y, r) {
      if (!world || !Number.isFinite(q + y + r)) return null;
      const info = waterAt(waterWorld, Math.floor(q), Math.floor(y), Math.floor(r));
      if (!info || !info.body) return null;
      const b = info.body;
      return { cells: b.count, depth: b.depth, quality: info.quality, sea: b.sea, stream: b.stream, contained: b.contained, covered: b.covered, list: b.cells.slice() };
    },
    /**
     * Run the water cycle as if `seconds` had passed (1 s steps, at most WATER_STEP_MAX_S of them), with Math.random and,
     * when given, another weather: `{ rain: 1, dryness: 1 }` (numbers, or the functions of a WaterEnv). Nothing else ages.
     * §89: the aquifers' step runs too, and `fed` / `seeped` count what it did.
     * @returns {{ seconds: number, dried: number, filled: number, beds: number, basins: number, fed: number, seeped: number }|null}
     */
    waterStep(seconds, env) {
      if (!world || !player || !Number.isFinite(seconds)) return null;
      const fn = (v, fallback) => (typeof v === 'function' ? v : Number.isFinite(v) ? () => v : fallback);
      const weather = env ? { rain: fn(env.rain, waterEnv.rain), dryness: fn(env.dryness, waterEnv.dryness) } : waterEnv;
      const n = Math.max(0, Math.min(WATER_STEP_MAX_S, Math.floor(seconds)));
      const total = { seconds: n, dried: 0, filled: 0, beds: 0, basins: 0, fed: 0, seeped: 0 };
      const [fed0, seeped0] = [waterCycle.fed, waterCycle.seeped]; // §89: the aquifers' step runs in waterSecond
      for (let i = 0; i < n; i++) {
        const ev = waterSecond(1, Math.random, weather);
        if (!ev) continue;
        if (ev.kind === 'dry') total.dried++;
        else if (ev.kind === 'fill') total.filled++;
        else if (ev.kind === 'bed') total.beds++;
        else total.basins++;
      }
      total.fed = waterCycle.fed - fed0;
      total.seeped = waterCycle.seeped - seeped0;
      return total;
    },
    /** §89: the aquifers within `radius` cells of the player, nearest first, with what each feeds. */
    aquiferNear: (radius) => aquiferNear(radius),
    // ---- §87 sleep: the sleep itself, the effects of tiredness, and ways to see every stage quickly ----
    sleep,
    tiredFx,
    /** Set the hours awake (0..72): 20 Tired, 32 Exhausted, 40 Weak, 48 Seeing things. @returns {number|null} */
    setFatigue: (hours) => (survival.setVital('fatigue', hours) ? survival.vitals.fatigue : null),
    /** Lie down on the sleep spot under the crosshair, else the nearest one within SLEEP_HERE_CELLS. @returns {boolean|string} true, or why not */
    sleepHere: () => sleepHere(),
    /** Is the place round a sleep spot in cell (q, y, r) secure? @returns {import('./sleep.js').SecureResult|null} */
    secureAt: (q, y, r) => (world && Number.isFinite(q + y + r) ? secureAt(secureEnv, Math.floor(q), Math.floor(y), Math.floor(r)) : null),
    /** Sleep `hours` game hours at once (lying down or asleep), with every reason to wake. @returns {{ hours: number, woke: string|null }|null} */
    sleepStep: (hours) => sleepStepHours(hours),
    // ---- §85 a place to stay: the tracker that brings springs, wells and barrels back, and time for it alone ----
    refill,
    /**
     * Run the refill step as if `seconds` had passed (1 s steps, at most WATER_STEP_MAX_S of them), with Math.random
     * and, when given, another weather: `{ rain: 1, dryness: 0.3 }` (numbers, or functions: `rain(q, y, r)` is the rain
     * REACHING a cell). Nothing else ages. Drawn springs and wells and barrels in unloaded chunks stay as they are.
     * @returns {{ seconds: number, springs: number, wells: number, barrels: number }|null}
     */
    homesteadStep(seconds, env) {
      if (!world || !player || !Number.isFinite(seconds)) return null;
      const fn = (v, fallback) => (typeof v === 'function' ? v : Number.isFinite(v) ? () => v : fallback);
      const weather = env ? { rain: fn(env.rain, homesteadEnv.rain), dryness: fn(env.dryness, homesteadEnv.dryness), biome: homesteadEnv.biome } : homesteadEnv;
      const n = Math.max(0, Math.min(WATER_STEP_MAX_S, Math.floor(seconds)));
      const total = { seconds: n, springs: 0, wells: 0, barrels: 0 };
      for (let i = 0; i < n; i++) {
        const done = homesteadSecond(1, Math.random, weather);
        total.springs += done.springs;
        total.wells += done.wells;
        total.barrels += done.barrels;
      }
      return total;
    },
    /** Queue a mode switch (applied at the top of the next frame). */
    setMode(mode) {
      requestMode(mode);
    },
    getMode: () => survival.mode,
    /** `?mode=` as the page was opened with (the smoke test's optional survival step). */
    get urlMode() {
      return urlMode;
    },
    selectSlot: (i) => selectSlot(i),
    /** One press of R on the current target (both modes; screenshot drivers). */
    interact: () => {
      if (!player || state !== STATE.PLAYING) return;
      if (survival.inSurvival) survivalR(true, 0);
      else interactTarget();
    },
    /** One frame of holding LMB on the target in Survival (smoke test): the real dig path. */
    digTargeted: (dt) => (survival.active && player ? digStep(dt, true) : null),
    /** One frame of holding RMB with the selected item in Survival (smoke test): the real use path. */
    useSelected: (dt) => {
      if (!survival.active || !player) return null;
      survivalRight({ right: true, rightPressed: false }, dt);
      return { progress: useProgress };
    },
    dispose,
  };

  installDebugHandle(win, game);

  // ---- per-frame work -------------------------------------------------------------------------------

  function now() {
    return typeof win.performance !== 'undefined' && typeof win.performance.now === 'function'
      ? win.performance.now()
      : Date.now();
  }

  /**
   * Black holes (§6.6 step 7): swallow the player (Creative: back to the nearest point near spawn that no hole can reach,
   * §29, with the void flash; Survival: a death), arm charges, let each vortex eat its neighbourhood (the eaten blocks start
   * their infall), then the phase events' effects and the vortices' streaming particles.
   */
  function stepBlackHoles(dt) {
    if (blackHoles.size === 0 && !blackHoles.busy) return;
    blackHoles.setClock(day, time); // §109.7: the moment the memory writes down
    if (blackHoles.size > 0) {
      const swallowed = blackHoles.swallowing(player);
      if (swallowed && !(survival.inSurvival && survival.dead)) blackHoles.feed(swallowed, whatOfBeing('player'));
      if (swallowed && survival.active) {
        // Survival (§2.4): swallowed is a death, and the belongings go with you (no teleport; the checkpoint runs die()).
        pendingDeath ??= 'blackhole';
      } else if (swallowed) {
        const [sx, sy, sz] = blackHoles.respawnPoint(world.findSpawn(), blackHoleWorld);
        game.teleport(sx, sy, sz);
        // §2.7: a near-black void flash in the same frame, a falling whoosh and the chat line (throttled as before).
        flashState.level = VOID_FLASH_LEVEL;
        flashState.sinceStart = 0;
        flashKind = 'void';
        if (fxTime - lastSwallowLineAt >= BLACK_HOLE_SWALLOW_LINE_S) {
          lastSwallowLineAt = fxTime;
          logLine(SWALLOWED_LINE);
          audio.playRecipe('bhSwallow', 1);
        }
      }
    }
    if (blackHoles.inert === 0) {
      inertHolesWarned = false;
    } else if (!inertHolesWarned) {
      inertHolesWarned = true;
      logLine(`Only ${BLACK_HOLE_MAX_TRACKED} black holes can be active at once: the rest do nothing until some are broken.`);
    }
    const eaten = blackHoles.update(dt, blackHoleWorld);
    const eyeY = player.y + getEyeHeight(player);
    // One crunch per frame at most, and only for cells the player is near enough to hear; every eaten block spirals in.
    let crunched = false;
    for (const e of eaten) {
      infall.addBlock(e, player.x, eyeY, player.z);
      if (crunched) continue;
      const [ex, ez] = hexToWorld(e.q, e.r);
      if (Math.hypot(ex - player.x, e.y - player.y, ez - player.z) < 16) {
        audio.playBreak(getBlockDef(e.id).soundGroup);
        crunched = true;
      }
    }
    if (dt > 0) stepLooseInHoles(dt);
    blackHoleEvents(eyeY);
    if (dt > 0) streamVortexParticles(dt, eyeY);
  }

  /**
   * §109.3: loose items are in the flow too. One lying or flying where the flow is at least LOOSE_FLOW_MIN is carried
   * along it (it wakes when it was at rest); one that reaches a horizon is gone — the hole gains its mass and remembers it, and a Hawking Seed charges
   * the hole (a Creative throw's ghost counts as well: that is how a seed is thrown in from a safe distance).
   */
  /** @type {[number, number, number]} scratch: the flow at a loose item */
  const looseFlow = [0, 0, 0];
  /** scratch: the loose items a hole swallowed this frame */
  const swallowedLoose = new Set();

  function stepLooseInHoles(dt) {
    if (loose.count === 0 || blackHoles.size === 0 || !blackHoles.enabled) return;
    let gone = false;
    for (const it of loose.list) {
      if (it.mode !== 'fly' && it.mode !== 'rest') continue;
      const hole = blackHoles.swallowingPoint(it.x, it.y, it.z);
      if (hole) {
        const def = getItem(it.s.k);
        const blockId = def && def.kind === 'block' ? iconBlockFor(it.s.k) : -1;
        if (blockId === BLOCK.HAWKING_SEED) blackHoles.feed(hole, BLOCK.HAWKING_SEED, it.s.n);
        else if (!it.ghost) {
          if (blockId > 0) blackHoles.feed(hole, blockId, it.s.n);
          else blackHoles.feed(hole, WHAT_ITEM, it.s.n, ITEM_MASS_T * it.s.n);
        }
        particles.emit('infall', it.x, it.y, it.z, 3, { spread: 0.1, speed: 0.4 });
        swallowedLoose.add(it);
        gone = true;
        continue;
      }
      blackHoles.flowAt(it.x, it.y, it.z, looseFlow);
      if (Math.hypot(looseFlow[0], looseFlow[1], looseFlow[2]) < LOOSE_FLOW_MIN) continue;
      // a small thing is carried by the flow: its velocity closes on the flow's at LOOSE_FLOW_RATE
      const k = 1 - Math.exp(-LOOSE_FLOW_RATE * dt);
      it.vx += (looseFlow[0] - it.vx) * k;
      it.vy += (looseFlow[1] - it.vy) * k;
      it.vz += (looseFlow[2] - it.vz) * k;
      if (it.mode === 'rest') {
        it.mode = 'fly';
        it.t = 0;
      }
    }
    if (gone) {
      loose.list = loose.list.filter((it) => !swallowedLoose.has(it));
      swallowedLoose.clear();
    }
  }

  /**
   * The phase events' effects (§6.6 step 7 table), the nearest BH_EVENTS_PER_TYPE of each type per frame: arm → bhArm;
   * flash → the screen-flash trigger (line of sight, facing, the 0.5 s gap), bhFlash and 24 white sparks; implode → bhImplode
   * and the spherical inward burst; collapsed → an outward burst and bhCollapse. `formed` and `cancelled` need nothing.
   */
  function blackHoleEvents(eyeY) {
    bhEvents.length = 0;
    blackHoles.drainEvents(bhEvents);
    if (bhEvents.length === 0) return;
    const px = player.x;
    const pz = player.z;
    const d2 = (e) => (e.cx - px) ** 2 + (e.cy - eyeY) ** 2 + (e.cz - pz) ** 2;
    if (bhEvents.length > 1) bhEvents.sort((a, b) => d2(a) - d2(b));
    /** @type {Record<string, number>} */
    const done = {};
    for (const e of bhEvents) {
      const n = done[e.type] ?? 0;
      if (n >= BH_EVENTS_PER_TYPE) continue;
      done[e.type] = n + 1;
      switch (e.type) {
        case 'arm':
          playCircuitSound('bhArm', e.cx, e.cy, e.cz, 1);
          break;
        case 'flash': {
          // §109: the explosion — a storm of white-hot sparks, then slower embers and the dust it throws up
          playCircuitSound('bhFlash', e.cx, e.cy, e.cz, 1);
          particles.emit('sparks', e.cx, e.cy, e.cz, 140, { color: [1, 1, 1], speed: 13, spread: 0.6 });
          particles.emit('sparks', e.cx, e.cy, e.cz, 90, { color: [1, 0.78, 0.4], speed: 7, spread: 1.2 });
          particles.emit('dust', e.cx, e.cy, e.cz, 60, { speed: 5, spread: 2.5 });
          const level = flashLevelFor(e, eyeY);
          if (level > 0 && (!flashTrigger || level > flashTrigger.level)) flashTrigger = { level };
          break;
        }
        case 'implode':
          playCircuitSound('bhImplode', e.cx, e.cy, e.cz, 1);
          particles.emitOrbit('infall', e.cx, e.cy, e.cz, 64, {
            rMin: 3.0, rMax: 3.6, hMax: 3.3, spherical: true, radial: true, inward: 2.8, color: [1, 1, 1], hot: [0.69, 0.227, 0.102],
          });
          break;
        case 'collapsed':
          playCircuitSound('bhCollapse', e.cx, e.cy, e.cz, 1);
          particles.emit('infall', e.cx, e.cy, e.cz, 24, { speed: 4 });
          break;
        case 'merged': {
          // §109.5: the ring-down — a flash, a crack, sparks thrown out along the orbit's plane, and one Hawking Seed
          playCircuitSound('bhFlash', e.cx, e.cy, e.cz, 1);
          playCircuitSound('bhImplode', e.cx, e.cy, e.cz, 0.8);
          particles.emit('sparks', e.cx, e.cy, e.cz, 120, { color: [1, 0.89, 0.72], speed: 11, spread: 0.8 });
          const level = flashLevelFor(e, eyeY) * 0.7;
          if (level > 0 && (!flashTrigger || level > flashTrigger.level)) flashTrigger = { level };
          ejectSeed(e);
          logLine(`Two black holes merged: ${massText(e.mass ?? 0)} now, ${massText(e.lost ?? 0)} radiated away as gravitational waves.`);
          break;
        }
        case 'charged':
          playCircuitSound('bhArm', e.cx, e.cy, e.cz, 1);
          particles.emit('sparks', e.cx, e.cy, e.cz, 40, { color: [1, 0.95, 0.63], speed: 5, spread: 0.6 });
          if ((e.ratio ?? 1) < 1) {
            logLine(`The black hole took the seed's charge: ${Math.round((e.ratio ?? 0) * 100)} % of what it takes. It needs more Hawking Seeds.`);
          }
          break;
        case 'unbound':
          playCircuitSound('bhImplode', e.cx, e.cy, e.cz, 1);
          logLine('The horizon is letting go: the black hole is evaporating. Stand back.');
          break;
        case 'radiate':
          radiateBack(e);
          break;
        case 'evaporated': {
          // §109.6: the last flash — blue-white, a crack, and the light racing out
          playCircuitSound('bhFlash', e.cx, e.cy, e.cz, 1);
          playCircuitSound('bhCollapse', e.cx, e.cy, e.cz, 1);
          particles.emit('sparks', e.cx, e.cy, e.cz, 160, { color: [0.81, 0.89, 1], speed: 14, spread: 0.5 });
          particles.emit('sparks', e.cx, e.cy, e.cz, 60, { color: [1, 1, 1], speed: 5, spread: 0.8 });
          const level = flashLevelFor(e, eyeY);
          if (level > 0 && (!flashTrigger || level > flashTrigger.level)) flashTrigger = { level };
          logLine(`The black hole is gone: ${massText(e.mass ?? 0)} given back as light.`);
          break;
        }
        default:
          break; // formed (the renderer flares from the phase), cancelled
      }
    }
    bhEvents.length = 0;
  }

  /**
   * §110: the wormholes. The loose ends wander; the player goes through a mouth when the middle of the body is inside
   * it (and it did not just come out of it), and so does a loose item — by the wormhole's one map: the same bearing from
   * the far mouth, the velocity and the look turned about that bearing (portals.reflect). Going through is a teleport
   * like any other (no fall damage, the horse stays behind); where the far place is not loaded yet the player waits
   * there until it is.
   */
  function stepPortals(dt) {
    if (portals.size === 0) return;
    // §110.5: the fields follow their supply; a wormhole opening, pinching off or snapping away is heard and seen
    for (const e of portals.update(dt, /** @type {*} */ (player).wormhole, portalPowered)) {
      const rim = e.paired ? [0.45, 1, 0.94] : [1, 0.72, 0.3];
      if (e.type === 'collapsed') {
        playCircuitSound('sparkZap', e.x, e.y, e.z, 0.9);
        particles.emit('sparks', e.x, e.y, e.z, 70, { color: [1, 0.35, 0.15], speed: 6, spread: 1 });
        particles.emit('sparks', e.x, e.y, e.z, 20, { color: [1, 1, 1], speed: 2, spread: 1 });
        if (!e.paired) particles.emit('sparks', e.fx, e.fy, e.fz, 50, { color: [1, 0.35, 0.15], speed: 6, spread: 1 });
      } else if (e.type === 'opened') {
        playCircuitSound(e.shot ? 'sparkZap' : 'relayClick', e.x, e.y, e.z, e.shot ? 0.5 : 0.8);
        particles.emit('sparks', e.x, e.y, e.z, e.shot ? 40 : 24, { color: rim, speed: e.shot ? 4 : 2.5, spread: 1 });
      } else {
        playCircuitSound('sparkZap', e.x, e.y, e.z, 0.35);
        particles.emit('sparks', e.x, e.y, e.z, 16, { color: rim, speed: 2, spread: 1 });
        particles.emit('sparks', e.fx, e.fy, e.fz, 30, { color: rim, speed: 3, spread: 1 });
      }
    }
    const half = PLAYER_HEIGHT / 2;
    const vx = player.vx;
    const vy = player.vy;
    const vz = player.vz;
    const t = portals.transit(/** @type {*} */ (player), player.x, player.y + half, player.z, portalTransit);
    if (t) {
      const fromX = player.x;
      const fromY = player.y + half;
      const fromZ = player.z;
      game.teleport(t.x, t.y - half, t.z);
      const v = reflect([vx, vy, vz], t.n);
      player.vx = v[0];
      player.vy = v[1];
      player.vz = v[2];
      const [yaw, pitch] = lookAngles(reflect(lookVector(controls.yaw, controls.pitch), t.n));
      controls.yaw = yaw;
      controls.pitch = pitch;
      // a dark blink, a whoosh, and a puff of light at both ends
      flashState.level = VOID_FLASH_LEVEL * 0.6;
      flashState.sinceStart = 0;
      flashKind = 'void';
      audio.playRecipe('bhSwallow', 0.7);
      particles.emit('sparks', fromX, fromY, fromZ, 30, { color: [0.45, 1, 0.94], speed: 3, spread: 0.6 });
      particles.emit('sparks', t.x, t.y, t.z, 30, { color: [0.45, 1, 0.94], speed: 3, spread: 0.6 });
    }
    if (loose.count === 0) return;
    for (const it of loose.list) {
      if (it.mode !== 'fly' && it.mode !== 'rest') continue;
      const li = portals.transit(/** @type {*} */ (it), it.x, it.y, it.z, portalTransit, true); // a thrown thing passes any open throat
      if (!li) continue;
      const v = reflect([it.vx, it.vy, it.vz], li.n);
      it.x = li.x;
      it.y = li.y;
      it.z = li.z;
      it.vx = v[0];
      it.vy = v[1];
      it.vz = v[2];
      it.mode = 'fly';
      it.t = 0;
    }
  }

  /**
   * §110 `?scene=portals` (screenshots; `?ahead=` metres, default 6): three Portal Generators — the first ahead to the
   * right, joined to the second 60 m off (they were placed first and second), and a third ahead to the left, the odd one
   * out: unpaired, its far end wanders. Each has a Voltaic Battery wired to it and its field up already (§110.5).
   * `?scene=portals-closing`: the same with no batteries — the wormholes are collapsing. `?scene=portal-gun` (§110.6):
   * no generator; two shots of the Portal Gun ahead, joined, and a third farther right on its own.
   */
  function buildPortalScene(fx, fz, feet, powered = true, gun = false) {
    const ahead = Number.isFinite(params.ahead) ? /** @type {number} */ (params.ahead) : 6;
    const px = player.x + fx * ahead;
    const pz = player.z + fz * ahead;
    /** @returns {number} the first clear cell over the ground at the cell nearest (x, z) */
    const groundAt = (x, z) => {
      const [q, r] = worldToHex(x, z);
      let y = Math.min(WORLD_HEIGHT - 8, feet + 8);
      while (y > 1 && !isSolid(world.getBlock(q, y - 1, r))) y--;
      return y;
    };
    if (gun) {
      // the mouths rest on the ground, as a shot at the ground leaves them
      const shot = (x, z, hold) => portals.shoot(x, groundAt(x, z) + PORTAL_RADIUS, z, hold);
      shot(px - fz * 2.6, pz + fx * 2.6, 8);
      shot(px + fx * 14 + fz * 3, pz + fz * 14 - fx * 3, 8);
      shot(px + fz * 4.5, pz - fx * 4.5, 8);
      return { ok: true, message: 'three shots of the Portal Gun ahead: two joined (right, and 14 m on), one on its own (left)' };
    }
    /** Clear the column over (q, y, r) and give it ground to stand on. */
    const level = (q, y, r) => {
      for (let k = y; k < y + 5; k++) if (world.getBlock(q, k, r) !== BLOCK.AIR) world.setBlock(q, k, r, BLOCK.AIR);
      if (!isSolid(world.getBlock(q, y - 1, r))) world.setBlock(q, y - 1, r, BLOCK.STONE);
    };
    /** @returns {boolean} a generator on the ground at the cell nearest (x, z), a battery wired to it */
    const stand = (x, z) => {
      const [q, r] = worldToHex(x, z);
      const y = groundAt(x, z);
      level(q, y, r);
      if (!world.setBlock(q, y, r, BLOCK.PORTAL_GENERATOR)) return false;
      if (!powered) return true;
      level(q + 1, y, r);
      level(q + 2, y, r);
      return world.setBlock(q + 1, y, r, BLOCK.COPPER_WIRE) && world.setBlock(q + 2, y, r, BLOCK.VOLTAIC_BATTERY);
    };
    const ok = stand(px - fz * 2.6, pz + fx * 2.6)
      && stand(player.x + fx * (ahead + 60) + fz * 25, player.z + fz * (ahead + 60) - fx * 25)
      && stand(px + fz * 2.6, pz - fx * 2.6);
    portals.stage(1); // the fields are up when the picture is taken (without power they fall from here)
    if (!ok) return { ok: false, message: 'could not stand the Portal Generators' };
    return powered
      ? { ok: true, message: 'two joined Portal Generators (the first two placed) and one unpaired ahead, each on a battery' }
      : { ok: true, message: 'three Portal Generators with no power ahead: their wormholes are collapsing' };
  }

  /**
   * §111 `?scene=vehicles` (screenshots; `?ahead=` metres, default 11): the three vehicles side by side ahead, on a levelled
   * strip. `?scene=vehicle-humvee|tank|helicopter`: aboard one — the gunner's seat where it has one, the helicopter in the air.
   * @param {string} which  '' or a kind
   */
  function buildVehicleScene(which) {
    const V = vehicleControl.vehicles;
    const [fx, fz] = yawToForward(controls.yaw);
    const feet = Math.floor(player.y + 1e-3);
    const ahead = Number.isFinite(params.ahead) ? /** @type {number} */ (params.ahead) : 11;
    /** a round of flat ground, `y` its top */
    const level = (x, z, radius, y) => {
      const [q0, r0] = worldToHex(x, z);
      const n = Math.ceil(radius) + 1;
      for (let q = q0 - n * 2; q <= q0 + n * 2; q++) {
        for (let r = r0 - n * 2; r <= r0 + n * 2; r++) {
          const [cx, cz] = hexToWorld(q, r);
          if (Math.hypot(cx - x, cz - z) > radius || !world.hasChunkAtCell(q, r)) continue;
          for (let k = y; k < Math.min(WORLD_HEIGHT, y + 12); k++) if (world.getBlock(q, k, r) !== BLOCK.AIR) world.setBlock(q, k, r, BLOCK.AIR);
          for (let k = y - 1; k > y - 4 && k > 0; k--) {
            if (!isSolid(world.getBlock(q, k, r))) world.setBlock(q, k, r, k === y - 1 ? BLOCK.GRASS_BLOCK : BLOCK.DIRT);
          }
        }
      }
    };
    if (which && !VEHICLE_KEYS.includes(which)) return { ok: false, message: 'no such vehicle' };
    if (which) {
      const x = player.x + fx * 6;
      const z = player.z + fz * 6;
      level(x, z, 16, feet);
      const res = V.place(which, x, feet, z, controls.yaw, world.getBlock);
      if (!res.ok) return { ok: false, message: res.message };
      if (which === 'helicopter') {
        res.vehicle.y += 14;
        res.vehicle.rotor = 1;
        res.vehicle.onGround = false;
      }
      vehicleControl.boardNow(res.vehicle, which === 'tank' ? 1 : 0);
      return { ok: true, message: `aboard the ${which}` };
    }
    const placed = [];
    for (const [k, side, along] of /** @type {Array<[string, number, number]>} */ ([['humvee', -6.5, 0], ['tank', 0, 1], ['helicopter', 8.5, 3]])) {
      const x = player.x + fx * (ahead + along) - fz * side;
      const z = player.z + fz * (ahead + along) + fx * side;
      level(x, z, k === 'helicopter' ? 8 : 6, feet);
      const res = V.place(k, x, feet, z, controls.yaw + 2.5, world.getBlock);
      if (!res.ok) return { ok: false, message: `${k}: ${res.message}` };
      placed.push(k);
    }
    return { ok: true, message: `${placed.join(', ')} ahead` };
  }

  /**
   * §109 `?scene=bh-…` (screenshots; `?ahead=` metres, default 9): black holes staged in a chosen state, three cells
   * above the ground ahead — `explode` (a third of the way through FLASH), `implode` (half-way), `vortex`, `big` (three
   * seed masses), `charged` (three seed masses and three of the four Hawking Seeds it takes), `evaporate` (70 % gone), `pair` (two in
   * orbit, 5 m apart) and `merge` (two touching: the shock ring).
   * @param {string} kind
   */
  function buildHoleScene(kind, fx, fz, feet) {
    const ahead = Number.isFinite(params.ahead) ? /** @type {number} */ (params.ahead) : 9;
    const px = player.x + fx * ahead;
    const pz = player.z + fz * ahead;
    const [q0, r0] = worldToHex(px, pz);
    let y = Math.min(WORLD_HEIGHT - 8, feet + 8);
    while (y > 1 && !isSolid(world.getBlock(q0, y - 1, r0))) y--;
    y += 3;
    /** @returns {*} a settled vortex at the cell nearest (x, z) */
    const settle = (x, z, mass = BLACK_HOLE_SEED_MASS_T) => {
      const [q, r] = worldToHex(x, z);
      if (!world.setBlock(q, y, r, BLOCK.BLACK_HOLE)) return null;
      const h = blackHoles.holes.get(`${q},${y},${r}`);
      if (!h) return null;
      h.age = Infinity;
      h.phase = PHASE.VORTEX;
      h.s = 1;
      h.mass = mass;
      blackHoles.feed(h, BLOCK.STONE, 1); // one cell: it works out its radii again
      return h;
    };
    const fail = { ok: false, message: `could not stage the black hole scene "${kind}" at (${q0}, ${y}, ${r0})` };
    if (kind === 'explode' || kind === 'implode') {
      if (!world.setBlock(q0, y, r0, BLOCK.BLACK_HOLE)) return fail;
      const h = blackHoles.holes.get(`${q0},${y},${r0}`);
      if (!h) return fail;
      h.age = kind === 'explode' ? 0.4 + 0.3 * 0.9 : 0.4 + 0.9 + 0.5 * 1.6;
    } else if (kind === 'pair') {
      const a = settle(px - fz * 2.5, pz + fx * 2.5);
      const b = settle(px + fz * 2.5, pz - fx * 2.5);
      if (!a || !b) return fail;
      a.ux = fx * 2.9;
      a.uz = fz * 2.9;
      b.ux = -fx * 2.9;
      b.uz = -fz * 2.9;
    } else if (kind === 'merge') {
      if (!settle(px - fz * 0.6, pz + fx * 0.6) || !settle(px + fz * 0.6, pz - fx * 0.6)) return fail;
    } else {
      const h = settle(px, pz, kind === 'vortex' ? BLACK_HOLE_SEED_MASS_T : 3 * BLACK_HOLE_SEED_MASS_T);
      if (!h) return fail;
      if (kind === 'charged') blackHoles.feedSeed(h, 3); // three of the four seeds it takes
      else if (kind === 'evaporate') {
        blackHoles.feedSeed(h, 4);
        if (h.evap) h.evap.t = 0.7 * h.evap.tau;
      } else if (kind !== 'vortex' && kind !== 'big') return { ok: false, message: `unknown scene "bh-${kind}"` };
    }
    sceneNamed = { hole: [q0, y, r0] };
    return { ok: true, message: `black hole scene "${kind}" at (${q0}, ${y}, ${r0})`, named: sceneNamed };
  }

  /**
   * §109.5: a merger throws out one Hawking Seed, outward (away from the player's side is no safer: a seeded direction
   * from the hole's cell) and up, starting outside the new hole's capture radius. Survival: a real item to pick up;
   * Creative: the block itself is in the picker, so only its ghost flies.
   */
  function ejectSeed(e) {
    const a = ((e.q * 73856093) ^ (e.r * 19349663) ^ (e.y * 83492791)) >>> 0;
    const ang = (a % 6283) / 1000;
    const out = 3.6 * Math.sqrt(Math.max(1, e.size ?? 1)) + 1.5;
    const x = e.cx + Math.cos(ang) * out;
    const z = e.cz + Math.sin(ang) * out;
    loose.launch({ k: 'hawking_seed', n: 1 }, x, e.cy + 1, z, Math.cos(ang) * SEED_EJECT_SPEED, SEED_EJECT_SPEED * 0.8, Math.sin(ang) * SEED_EJECT_SPEED,
      { block: looseBlockOf('hawking_seed'), ghost: !survival.inSurvival, hold: 0.5 });
  }

  /** How many `radiate` events have come back out (it spreads them round the hole). */
  let radiated = 0;

  /**
   * §109.7: an evaporating hole gives back what it remembers — the blocks as loose stacks (at most a stack's worth of
   * each row; Creative: their ghosts), the animals alive, and the player with a line.
   */
  function radiateBack(e) {
    const what = e.what ?? 0;
    const n = e.n ?? 1;
    const ang = (radiated++ * 2.399963) % (Math.PI * 2); // the golden angle: no two in a row the same way
    const dx = Math.cos(ang);
    const dz = Math.sin(ang);
    particles.emit('sparks', e.cx, e.cy, e.cz, 6, { color: [0.81, 0.89, 1], speed: 4, spread: 0.3 });
    const being = beingOfWhat(what);
    if (being === 'player') {
      logLine('The black hole remembers you: it has let your shadow go.');
      return;
    }
    if (being) {
      // a being comes back alive, set down outside the hole's reach (at most 4 of a row)
      const dist = 6 + (radiated % 3) * 1.5;
      const x = e.cx + dx * dist;
      const z = e.cz + dz * dist;
      if (!world.hasChunkAt(x, z)) return;
      const fy = findFreeY(world.getBlock, x, z, Math.max(1, Math.floor(e.cy) - 6), 24);
      if (fy === null) return;
      for (let i = 0; i < Math.min(n, 4); i++) {
        if (being === 'pig') pigs.spawn(x + i * 0.4, fy, z, ang);
        else if (being === 'zombie') {
          if (zombies.enabled) zombies.spawn(x + i * 0.4, fy, z, ang);
        } else if (being !== 'fish') animals.spawn(/** @type {*} */ (being), x + i * 0.4, fy, z, ang);
      }
      return;
    }
    if (what === WHAT_ITEM || what === BLOCK.HAWKING_SEED || massOfBlock(what) <= 0) return; // as light only
    const key = getBlockDef(what).name;
    const def = getItem(key);
    if (!def || def.kind !== 'block') return;
    const count = Math.min(n, def.stack > 0 ? def.stack : 64);
    loose.launch({ k: key, n: count }, e.cx + dx * 0.8, e.cy + 0.3, e.cz + dz * 0.8, dx * RADIATE_SPEED, RADIATE_SPEED * 0.7, dz * RADIATE_SPEED,
      { block: looseBlockOf(key), ghost: !survival.inSurvival, hold: 0.5 });
  }

  /** §2.4.6: how bright a charge's FLASH is on screen — distance, facing and one line-of-sight ray. */
  function flashLevelFor(e, eyeY) {
    const dx = e.cx - player.x;
    const dy = e.cy - eyeY;
    const dz = e.cz - player.z;
    const d = Math.hypot(dx, dy, dz);
    if (!(d < BLACK_HOLE_SCREEN_FLASH_RANGE)) return 0;
    const cp = Math.cos(controls.pitch);
    const vx = -Math.sin(controls.yaw) * cp;
    const vy = Math.sin(controls.pitch);
    const vz = -Math.cos(controls.yaw) * cp;
    const dot = d > 1e-6 ? (vx * dx + vy * dy + vz * dz) / d : 1;
    let covered = false;
    if (d > 1.0) {
      // The hole's own cell stops the ray too (it is targetable); only a nearer block hides it.
      const ray = raycastHex(world.getBlock, player.x, eyeY, player.z, dx / d, dy / d, dz / d, d);
      covered = !!ray && !(ray.q === e.q && ray.y === e.y && ray.r === e.r) && ray.distance < d - 0.6;
    }
    return screenFlashLevel(d, dot, covered);
  }

  /** §2.4.5: the nearest VORTEX_PARTICLE_HOLES vortices within VORTEX_PARTICLE_RANGE stream VORTEX_PARTICLES_PER_S each. */
  function streamVortexParticles(dt, eyeY) {
    if (blackHoles.size === 0) {
      if (vortexAcc.size > 0) vortexAcc.clear();
      return;
    }
    /** @type {{ h: *, d: number }[]} */
    const near = [];
    const r2 = VORTEX_PARTICLE_RANGE * VORTEX_PARTICLE_RANGE;
    for (const h of blackHoles.holes.values()) {
      if (h.phase !== PHASE.VORTEX) continue;
      const d = (h.cx - player.x) ** 2 + (h.cy - eyeY) ** 2 + (h.cz - player.z) ** 2;
      if (d > r2) continue;
      if (near.length < VORTEX_PARTICLE_HOLES) near.push({ h, d });
      else {
        let worst = 0;
        for (let i = 1; i < near.length; i++) if (near[i].d > near[worst].d) worst = i;
        if (d < near[worst].d) near[worst] = { h, d };
      }
    }
    if (vortexAcc.size > 4 * VORTEX_PARTICLE_HOLES) vortexAcc.clear();
    if (!blackHoles.enabled) return; // a switched-off vortex barely turns (§2.8): no stream
    for (const { h } of near) {
      const acc = (vortexAcc.get(h.id) ?? 0) + VORTEX_PARTICLES_PER_S * dt;
      const n = Math.floor(acc);
      vortexAcc.set(h.id, acc - n);
      const k = Math.max(1, h.size); // §109: a heavier hole's stream starts farther out
      if (n > 0) particles.emitOrbit('infall', h.cx, h.cy, h.cz, n, { rMin: 2.5 * k, rMax: 4.5 * k, hMax: 0.6 * k, color: 0x2e2620, hot: 0xffc890 });
    }
  }

  /**
   * Campfires: a player standing in one is bounced out (away from its centre, with a hop) and told it is hot; nearby
   * fires crackle at random, fading out by CAMPFIRE_CRACKLE_RANGE.
   */
  function stepCampfires(dt) {
    // The burn reads the block, so it holds for every campfire, tracked or not (past CAMPFIRE_MAX_TRACKED).
    // Dead centre: back out the way you came.
    if (scorchPlayer(player, world.getBlock, () => yawToForward(controls.yaw + Math.PI))) {
      if (fxTime - lastHotLineAt > 2) {
        lastHotLineAt = fxTime;
        logLine('Ouch! That campfire is hot.');
      }
      audio.playCrackle(1);
      // Survival (§2.4): a scorch burns, at most once per FIRE_SCORCH_GAP_S.
      if (survival.active && fxTime - scorchAt >= FIRE_SCORCH_GAP_S) {
        scorchAt = fxTime;
        hurt(FIRE_BURN_DAMAGE, 'fire');
      }
    }
    if (campfires.size === 0) return;
    const near = campfires.nearest(player.x, player.y, player.z, CAMPFIRE_CRACKLE_RANGE, 1);
    if (near.length && Math.random() < CAMPFIRE_CRACKLES_PER_S * dt) audio.playCrackle(1 - near[0].dist / CAMPFIRE_CRACKLE_RANGE);
  }

  /** Pigs wander (and feel black holes); ambient oinks fade out by 16 units; a swallowed pig is gone. */
  function stepPigs(dt) {
    if (pigs.size === 0) return;
    pigWorld.player = player && !survival.dead ? player : null;
    pigWorld.heldKey = heldItemKey(); // §88: food a pig likes draws it
    const oinks = pigs.update(dt, pigWorld);
    for (const pig of pigs.scorched) {
      const d = Math.hypot(pig.x - player.x, pig.y - player.y, pig.z - player.z);
      if (d < 16) audio.playSqueal(1 - d / 16);
    }
    for (const pig of oinks) {
      const d = Math.hypot(pig.x - player.x, pig.y - player.y, pig.z - player.z);
      if (d < 16) {
        audio.playOink(1 - d / 16);
        break;
      }
    }
    if (blackHoles.size === 0) return;
    for (let i = pigs.list.length - 1; i >= 0; i--) {
      const pig = pigs.list[i];
      const hole = blackHoles.swallowing(pig);
      if (!hole) continue;
      pigs.remove(pig);
      blackHoles.feed(hole, whatOfBeing('pig')); // §109
      // §2.7: it spirals in as a ghost; the squeal comes at the end of its flight (stepInfall). Past the ghost cap, now.
      if (!infall.addMob('pig', pig, hole.cx, hole.cy, hole.cz)) pigGoneSqueal(pig);
    }
  }

  /** A swallowed pig's squeal, fading out by 16 units. */
  function pigGoneSqueal(pig) {
    const d = Math.hypot(pig.x - player.x, pig.y - player.y, pig.z - player.z);
    if (d < 16) audio.playSqueal(1 - d / 16);
  }

  // ---- zombies (CONTRACTS §39) ----------------------------------------------------------------------

  /** Distance to the nearest tracked campfire's floor centre within maxDist (written to out), else Infinity. */
  function nearestCampfire(x, y, z, maxDist, out) {
    let best = Infinity;
    if (campfires.size === 0) return best;
    for (const fire of campfires.fires.values()) {
      const d = Math.hypot(fire.x - x, fire.y - y, fire.z - z);
      if (d <= maxDist && d < best) {
        best = d;
        out[0] = fire.x;
        out[1] = fire.y;
        out[2] = fire.z;
      }
    }
    return best;
  }

  /** @returns {number} 1 at the player fading to 0 at ZOMBIE_SOUND_RANGE (0 beyond) */
  function zombieVolume(zb) {
    return zombieVolumeFor(zb, player);
  }

  /** A zombie is gone — knocked out ('ko', a dull grey-green puff) or burned away ('burn', ash, smoke and embers). */
  function zombieGone(zb, how) {
    const cy = zb.y + ZOMBIE_HEIGHT / 2;
    if (how === 'burrow') {
      // §68: it sinks back into the ground by day — a puff of soil at its feet, no knock-out sound.
      particles.emit('dust', zb.x, zb.y + 0.3, zb.z, 22, { color: [0.42, 0.32, 0.22], spread: 0.5 });
      if (zombieTarget && zombieTarget.zombie === zb) zombieTarget = null;
      return;
    }
    if (how === 'burn') {
      particles.emit('smoke', zb.x, cy + 0.3, zb.z, 14, { spread: 0.45 });
      particles.emit('sparks', zb.x, cy, zb.z, 10, { speed: 0.35 });
      particles.emit('dust', zb.x, cy, zb.z, 18, { color: [0.24, 0.23, 0.22], spread: 0.4 });
    } else {
      particles.emit('dust', zb.x, cy, zb.z, 28, { color: [0.45, 0.55, 0.38], spread: 0.45 });
      particles.emit('smoke', zb.x, cy, zb.z, 6, { spread: 0.4, color: [0.5, 0.55, 0.47] });
    }
    // One down sound a frame, the loudest (a crowd burning out together at dawn is one voice): played after the step.
    zombieDownVolume = Math.max(zombieDownVolume, zombieVolume(zb));
    if (zombieTarget && zombieTarget.zombie === zb) zombieTarget = null;
  }

  /**
   * The player's left-click on a zombie in Creative: knockback and a red flash, or a knock-out once its hits add up;
   * `power` is the tool in hand's (§98; a bare hand: 1).
   */
  function hitZombie(zb, power = 1) {
    const res = zombies.hit(zb, player.x, player.z, power);
    if (res === 'ko') zombieGone(zb, 'ko');
    else if (res === 'hit') audio.playZombieHurt(1);
  }

  /**
   * Zombies: natural spawning at night, AI, daylight, attacks (knockback + red flash + thump), groans; smouldering
   * ones smoke; black holes swallow them.
   */
  function stepZombies(dt) {
    zombieWorld.player = player;
    zombieWorld.isDay = isDayTime(time);
    const ev = zombies.update(dt, zombieWorld);
    if (ev.attacks.length > 0) {
      hurtFlash = 1;
      audio.playThud(1);
      // Survival (§2.4): each strike deals ZOMBIE_DAMAGE, an alpha's more (§61, §65; zombies.js stays mode-agnostic).
      if (survival.active) {
        let dmg = 0;
        // an alpha hits softer by day (§65), every kind softer in block light (§86): whole HP, never below 1 a strike
        for (const zb of ev.attacks) dmg += strikeDamage(zb, ZOMBIE_DAMAGE);
        hurt(dmg, 'zombie');
      }
    }
    // §61: a horde raised an alpha.
    for (const zb of ev.alphas) {
      logLine('A runner in the horde has turned alpha: bigger, tougher, and the others follow it.');
      audio.playRecipe(SOUND_ROAR, Math.max(0.35, zombieVolume(zb)));
      particles.emit('dust', zb.x, zb.y + 1, zb.z, 24, { color: [0.4, 0.12, 0.1], spread: 0.6 });
    }
    for (const zb of ev.groans) {
      const v = zombieVolume(zb);
      if (v > 0) {
        audio.playGroan(v);
        break; // one groan a frame at most
      }
    }
    // One hiss and one scorch yelp a frame at most, the loudest (a crowd ignites together at dawn).
    const hiss = loudestVolume(ev.ignited, player);
    if (hiss > 0) audio.playHiss(hiss);
    const yelp = loudestVolume(ev.scorched, player);
    if (yelp > 0) audio.playZombieHurt(yelp);
    for (const zb of ev.burned) zombieGone(zb, 'burn');
    for (const zb of ev.knockedOut) zombieGone(zb, 'ko');
    for (const zb of ev.burrowed) zombieGone(zb, 'burrow');
    for (const zb of zombies.list) {
      if (!zb.smoking) continue;
      // Smoke thickens as it burns; now and then an ember.
      if (Math.random() < dt * (6 + 10 * (zb.burn / 4))) particles.emit('smoke', zb.x, zb.y + 1.2 + Math.random() * 0.7, zb.z, 1, { spread: 0.3 });
      if (Math.random() < dt * 3) particles.emit('sparks', zb.x, zb.y + 1.0, zb.z, 1, { speed: 0.25 });
    }
    if (blackHoles.size === 0) return;
    for (let i = zombies.list.length - 1; i >= 0; i--) {
      const zb = zombies.list[i];
      const hole = blackHoles.swallowing(zb);
      if (!hole) continue;
      zombies.remove(zb);
      blackHoles.feed(hole, whatOfBeing('zombie')); // §109
      // §2.7: a ghost spirals in; the knock-out puff comes at its end (stepInfall). Past the ghost cap, now.
      if (!infall.addMob('zombie', zb, hole.cx, hole.cy, hole.cz)) zombieGone(zb, 'ko');
    }
  }

  /**
   * §6.6 step 10: the circuit tick (≤ 2 per frame), then the infall — every block that reached the core leaves 3 `infall`
   * particles, every ghost that did squeals or puffs.
   */
  function stepCircuits(dt) {
    if (circuits) circuits.step(dt);
    syncLampLight();
    if (infall.size === 0) return;
    const st = infall.step(dt);
    for (let i = 0; i + 2 < st.gone.length; i += 3) particles.emit('infall', st.gone[i], st.gone[i + 1], st.gone[i + 2], 3, { spread: 0.1, speed: 0.4 });
    for (const m of st.mobsDone) {
      if (m.kind === 'pig') pigGoneSqueal(m.body);
      else if (m.kind === 'animal') animalVoice(m.body, 1);
      else zombieGone(m.body, 'ko');
    }
  }

  /** lit lamps as last given to the light engine: "q,y,r" → level (§72) */
  const lampLights = new Map();
  const lampScratch = /** @type {number[]} */ ([]);
  let lampFrame = 0;

  /**
   * §72: every lit Filament Lamp lights its surroundings — LAMP_LIGHT_MIN..LAMP_LIGHT_MAX by its brightness — through an
   * extra emitter on its cell (light.setEmitter); a lamp that goes out, or is gone, loses it. Checked every 6th frame.
   */
  function syncLampLight() {
    if (!world || (lampFrame++ % 6 !== 0)) return;
    const lit = circuits ? circuits.litLamps(lampScratch) : (lampScratch.length = 0, lampScratch);
    if (lit.length === 0 && lampLights.size === 0) return;
    const seen = new Set();
    for (let i = 0; i + 3 < lit.length; i += 4) {
      const key = `${lit[i]},${lit[i + 1]},${lit[i + 2]}`;
      const level = Math.round(LAMP_LIGHT_MIN + (LAMP_LIGHT_MAX - LAMP_LIGHT_MIN) * Math.min(1, lit[i + 3]));
      seen.add(key);
      if (lampLights.get(key) === level) continue;
      lampLights.set(key, level);
      world.light.setEmitter(lit[i], lit[i + 1], lit[i + 2], level);
    }
    for (const key of lampLights.keys()) {
      if (seen.has(key)) continue;
      const [q, y, r] = key.split(',').map(Number);
      world.light.setEmitter(q, y, r, 0);
      lampLights.delete(key);
    }
  }

  // ---- the Hollow Watcher (CONTRACTS §40) ------------------------------------------------------------

  /** Fill watcherWorld with this frame's player, view (camera FOV and window too), clock and fog distance. @returns {typeof watcherWorld} */
  function refreshWatcherWorld() {
    watcherWorld.player = player;
    if (player) {
      watcherWorld.eye[0] = player.x;
      watcherWorld.eye[1] = player.y + getEyeHeight(player);
      watcherWorld.eye[2] = player.z;
    }
    // coords.lookDirection, without the allocation (every frame)
    const cp = Math.cos(controls.pitch);
    watcherWorld.look[0] = -Math.sin(controls.yaw) * cp;
    watcherWorld.look[1] = Math.sin(controls.pitch);
    watcherWorld.look[2] = -Math.cos(controls.yaw) * cp;
    watcherWorld.yaw = controls.yaw;
    // The narrower of the camera's FOV and the walking one: a spot found while the sprint FOV is wider stays on screen
    // when the sprint ends.
    watcherWorld.fov = Math.min(fov, FOV);
    // … but while it is there, what is on screen is the camera's real view (wider while sprinting).
    watcherWorld.viewFov = fov;
    watcherWorld.aspect = renderer.three.camera.aspect;
    watcherWorld.time = time;
    watcherWorld.day = day;
    watcherWorld.fogFar = world ? fogRangeForRenderDistance(world.renderDistance).far : 0;
    return watcherWorld;
  }

  /**
   * The Watcher: natural sightings, its gaze / proximity / unseen vanishing, wisps; when it vanishes a puff of dark
   * smoke, a faint low sound and maybe a trace (plain world edits, applied in order).
   */
  function stepWatcher(dt) {
    const ev = watcher.update(dt, refreshWatcherWorld());
    const f = watcher.figure;
    if (ev.wisp && f) {
      // From the smoke wisp under its rings.
      const y = f.y + 0.1 + Math.random() * 0.6;
      particles.emit('smoke', f.x, y, f.z, 2, { spread: 0.15, speed: 0.4, color: [0.11, 0.11, 0.12] });
    }
    const gone = ev.vanished;
    if (!gone || gone.reason === 'unloaded') return;
    // A column of dark smoke the figure's height (it billows out and up), and a few ash-grey motes that fall.
    for (let h = 0.3; h < WATCHER_HEIGHT; h += 0.45) {
      particles.emit('smoke', gone.x, gone.y + h, gone.z, 8, { spread: 0.4, speed: 1.2, color: [0.07, 0.07, 0.08] });
    }
    particles.emit('dust', gone.x, gone.y + 1.3, gone.z, 18, { spread: 0.5, color: [0.42, 0.42, 0.41] });
    const d = Math.hypot(gone.x - player.x, gone.y - player.y, gone.z - player.z);
    audio.playWatcherVanish(Math.max(0.4, 1 - d / 100));
    if (gone.trace) for (const [q, y, r, id] of gone.trace.writes) world.setBlock(q, y, r, id);
  }

  /** Block physics: ≤ 1 tick, then fallers, toppling trees, lit barrels and blasts (CONTRACTS §33). */
  function stepBlockPhysics(dt) {
    if (blockPhysics) {
      const blasts = blockPhysics.explosions.blastCount;
      blockPhysics.step(dt); // the knock hook's player branch only records pendingKnock
      // Survival (§2.4): the hardest knock of the step hurts once — a blast if one went off, else a toppled log.
      if (pendingKnock > 0 && survival.active) {
        const dmg = knockDamage(pendingKnock);
        if (dmg > 0) {
          knockHurtThisFrame = true;
          hurt(dmg, knockCause(blasts, blockPhysics.explosions.blastCount));
        }
      }
      pendingKnock = 0;
      // §2.4 crush: falling ground (sand, gravel, a collapse) filled the player's cell and lifted them — the same guards
      // as the unstickPlayer lift (not on a teleport frame, under fall grace, or on top of a knock this frame).
      if (pendingCrush > 0 && survival.active && !survival.fallGrace && !teleportFrame && !knockHurtThisFrame) {
        hurt(crushDamage(pendingCrush), 'crush');
      }
      pendingCrush = 0;
    }
    if (breakVolume > 0) {
      audio.playBreak(breakGroup, breakVolume);
      breakVolume = 0;
    }
    if (knockSqueal > 0) {
      audio.playSqueal(knockSqueal);
      knockSqueal = 0;
    }
    if (zombieDownVolume > 0) {
      audio.playZombieDown(zombieDownVolume);
      zombieDownVolume = 0;
    }
  }

  /**
   * A block filled into the player (a command, a landing log, a rune) is never a trap: when the player overlaps a solid
   * cell after everything has moved, lift them to the first free height within three cells.
   * v0.9 (§2.4): reports how many whole cells it lifted (crush damage) and, when there is no room within three cells and
   * the eye cell is solid, `buried` (breath drains as under water).
   * @returns {{ lifted: number, buried: boolean }}
   */
  function unstickPlayer() {
    if (!world.hasChunkAt(player.x, player.z) || isFreeAt(world.getBlock, player.x, player.y, player.z)) return NOT_STUCK;
    const fy = findFreeY(world.getBlock, player.x, player.z, Math.floor(player.y) + 1, 3);
    if (fy === null) {
      const [q, r] = worldToHex(player.x, player.z);
      return { lifted: 0, buried: isSolid(world.getBlock(q, Math.floor(player.y + getEyeHeight(player)), r)) };
    }
    const lifted = cellsLifted(player.y, fy);
    player.y = fy;
    if (player.vy < 0) player.vy = 0;
    return { lifted, buried: false };
  }
  const NOT_STUCK = Object.freeze({ lifted: 0, buried: false });

  /**
   * Input, interaction, physics, clock, streaming and raycast — while playing, and (v0.9, §9.5) under the pack screen and
   * the field book too, with the controls disabled so the player stands still while the world runs.
   */
  function stepPlaying(dt) {
    if (stepSleep(dt)) return; // §87: lying down or asleep, only the sleeping world runs
    const SV = survival.inSurvival;
    const st0 = state;
    const input = controls.getInput();
    knockHurtThisFrame = false;

    // Flight is Creative's (§0): in Survival the toggle is consumed and ignored.
    if (controls.consumeFlyToggle() && !SV && !vehicleControl.riding()) {
      player.flying = !player.flying;
      player.vy = 0;
    }
    // Modal keys first, so a key that opens a modal never also acts on the hotbar in the same frame.
    if (controls.consumePressed('KeyE')) {
      if (SV) openPack();
      else openPicker();
      if (state !== st0) return; // the modal's frame still renders below
    }
    if (controls.consumePressed('KeyT')) {
      openConsole('');
      return;
    }
    if (controls.consumePressed('Slash')) {
      openConsole('/');
      return;
    }
    for (let i = 0; i < HOTBAR_SIZE; i++) {
      if (controls.consumePressed(DIGIT_CODES[i])) selectSlot(i);
    }
    if (controls.consumePressed('F3')) hud.toggleDebug();
    if (controls.consumePressed('KeyM')) hud.showSaveToast(audio.toggleMuted() ? 'Sound muted' : 'Sound on');
    if (controls.consumePressed('KeyV')) cycleView(); // §91: first person → behind → in front
    // §60: Q drops the item in hand (Shift: the whole stack), G throws one.
    const aboard = vehicleControl.riding() !== null; // §111
    if (controls.consumePressed('KeyQ') && !aboard) {
      const res = handAction('drop', controls.isDown('ShiftLeft') || controls.isDown('ShiftRight') ? 'all' : 1);
      if (!res.ok && res.loud) logLine(res.message);
    }
    if (controls.consumePressed('KeyG') && !aboard) {
      const res = handAction('throw', 1);
      if (res.ok) avatarSwing(); // §91
      else if (res.loud) logLine(res.message);
    }

    const mouse = controls.consumeMouse();
    // §103: while the Spyglass is up the wheel steps its power (2×, 4×, 8×); else it picks the hotbar slot
    if (mouse.wheel !== 0 && !spyglass.wheel(mouse.wheel) && !aboard) selectSlot(wheelSlot(selected, mouse.wheel));

    const rPressed = controls.consumePressed('KeyR');
    const shift = controls.isDown('ShiftLeft') || controls.isDown('ShiftRight');
    // §69: R on an animal or a snare comes first, sneaking or not (you sneak up to feed and to shear).
    if (rPressed && (vehicleControl.rStep() || animalR() || snareR())) { // §111: a vehicle first (aboard: get out)
      // handled
    } else if (rPressed && shift) {
      editTarget(); // a part's device panel (§4.10) or a rune's editor
      if (state !== st0) return;
    } else if (SV) {
      // §9.4 the R priorities, with the parts' own R actions and the pocket key (DESIGN-circuits §4.9).
      survivalR(rPressed, dt);
      if (state !== st0) return;
    } else if (rPressed) {
      interactTarget();
    }
    // §4.9: a held R key keeps the Push Button (or the Relay's armature) it pressed held while the crosshair stays on it.
    if (rHeldCell && !rPressed) {
      const h = hit;
      if (circuits && controls.isDown('KeyR') && h && h.q === rHeldCell[0] && h.y === rHeldCell[1] && h.r === rHeldCell[2]) {
        circuits.hold(h.q, h.y, h.r);
      } else {
        rHeldCell = null;
      }
    }

    // Interaction uses the hit computed at the end of the previous frame (what the highlight showed).
    if (vehicleControl.riding()) {
      vehicleControl.driveStep(input, mouse, dt); // §111
    } else if (vehicleControl.digStep(mouse, shift)) {
      // a click on a vehicle: nothing behind it is dug (Shift packs it up)
    } else if (SV) {
      // §6.1 strike or hold to dig; §5.3 / §4.5 place or hold to use; middle mouse only selects (never conjures).
      survivalLeft(mouse, dt);
      if (state !== st0) return;
      survivalRight(mouse, dt);
      if (state !== st0) return;
      if (mouse.middlePressed) selectSlotHolding(hit);
    } else {
      leftMouseStep(leftHold, mouse, dt, leftEnv); // a press breaks (or snuffs a burning keg); held, it repeats
      // §4.9: right-click operates a control (Shift: places against it), with the control latch; else it places.
      // §100: with a spear or a bow in hand it draws instead (and throws when let go); §103 the Spyglass looks
      if (!glassPlaceStep(mouse) && !vehiclePlaceStep(mouse) && !gunPlaceStep(mouse) && !drawStep(mouse, dt)) rightMouseStep(controlLatch, mouse, hit, shift, dt, latchEnv);
      else if (!mouse.right) controlLatch.release();
      if (mouse.middlePressed) pickTargeted();
    }

    // §2.3: the body limits sprinting and slows walking (physics §9.3 speedFactor).
    if (survival.active) {
      const status = survival.status;
      input.sprint = input.sprint && status.canSprint;
      input.speedFactor = status.moveFactor;
    } else {
      input.speedFactor = 1;
    }

    // Physics only where terrain exists (getBlock reports AIR in unloaded chunks). Black holes pull on the
    // player's middle; `input` is the controls' reused object, so the pull is written every frame.
    blackHoles.pullAt(player.x, player.y + PLAYER_HEIGHT / 2, player.z, pull);
    if (blockPhysics) blockPhysics.fluids.currentAt(player.x, player.y + 0.1, player.z, current);
    input.pullX = pull[0] + (blockPhysics ? current[0] : 0);
    input.pullY = pull[1] + (blockPhysics ? current[1] : 0);
    input.pullZ = pull[2] + (blockPhysics ? current[2] : 0);
    stepRide(input, dt);
    // §93: the player collides with the bricks exactly (and also when bodies push it: the lookup rides on the state).
    player.brickLookup = world.bricks.getBlock;
    if (!riding && !vehicleControl.riding() && world.hasChunkAt(player.x, player.z)) stepPlayer(player, input, world.getBlock, dt, world.bricks.getBlock);
    // On a server (DESIGN-multiplayer §4, phase 1) the world's own life is the server's: only the player moves here.
    if (!net) {
      stepBlackHoles(dt);
      if (checkDeath()) return; // §2.5 checkpoint
      stepFauna(dt); // §88: the live and the dormant animals, births, wanderers
      stepPigs(dt);
      stepAnimals(dt);
      if (sceneHold) holdScene(); // §69.1: the lineup stays put for its screenshot
      stepZombies(dt);
      stepWatcher(dt);
      vehicleControl.step(dt); // §111: they move, and their rounds fly, before the physics step that bursts them
      stepBlockPhysics(dt);
      stepCampfires(dt);
      stepCircuits(dt); // v0.10 (§6.6 step 10): the circuit tick and the infall
    }
    stepPortals(dt); // §110: the wormholes (on a server too: going through one is the player's own movement)
    stepFishing(dt); // §106: the line, and the fish that come to it (none on a server: its fish are the server's)
    if (sceneCharge && fxTime >= sceneCharge.at) {
      const c = sceneCharge;
      sceneCharge = null;
      const res = blackHoles.activate(c.q, c.y, c.r, blackHoleWorld);
      if (!res.ok) logLine(res.message, true);
    }
    if (checkDeath()) return; // §2.5 checkpoint
    // Bodies collide, push and stand on each other once everything has moved (CONTRACTS §31). Pigs in unloaded
    // chunks are frozen and stay out of it; lit barrels (explosions.js) take part against the player and pigs.
    bodies.length = 0;
    if (!riding && !vehicleControl.riding()) bodies.push(player); // a rider sits in the horse's own (taller) body
    for (const pig of pigs.list) if (world.hasChunkAt(pig.x, pig.z)) bodies.push(pig);
    for (const a of animals.list) if (isBodyAnimal(a) && world.hasChunkAt(a.x, a.z)) bodies.push(a);
    for (const zb of zombies.list) if (world.hasChunkAt(zb.x, zb.z)) bodies.push(zb);
    if (blockPhysics) blockPhysics.bodies(bodies);
    if (bodies.length > 1) resolveBodies(bodies, world.getBlock);
    const stuck = riding || vehicleControl.riding() ? NOT_STUCK : unstickPlayer();
    stepLoose(dt); // §60: after the bodies moved, so a drop flies at where the player now is
    // §2.4 crush: falling ground lifted the player — not on a teleport frame, under fall grace, or on top of a knock.
    if (stuck.lifted > 0 && survival.active && !survival.fallGrace && !teleportFrame && !knockHurtThisFrame) {
      hurt(crushDamage(stuck.lifted), 'crush');
    }
    teleportFrame = false;

    if (params.time == null) {
      const nt = advanceTime(time, dt);
      if (nt < time) day++;
      time = nt;
    }

    // §9.5 step 12: the body, the lanes, the fires, regrowth, spoilage, pigs — only while Survival is active.
    if (survival.active) {
      stepSurvival(dt, stuck.buried);
      if (checkDeath()) return; // §2.5 checkpoint
    }

    // Rune scripts run after physics (step-on sees where the player landed) and before world.update() so their
    // edits are re-meshed this frame. A modal opened by a script (none today) would stop the loop next frame.
    if (runner && state === STATE.PLAYING && !net) runner.update(dt);
    if (checkDeath()) return; // §2.5 checkpoint (a script's damage)

    world.update(player.x, player.z);
    updateHit();
    autosaveTick(dt);
  }

  /** §111: the vehicles, their rounds in flight, the panel aboard and the ring where the gun points. */
  function renderVehicles(dt) {
    const playing = /** @type {string} */ (state) === STATE.PLAYING;
    vehicleRenderer.sync(vehicleControl.vehicles.list, vehicleControl.vehicles.shots, playing ? dt : 0);
    vehicleHud.show(playing ? vehicleControl.hudView() : null);
    const pt = playing ? vehicleControl.gunPoint() : null;
    const s = pt ? vehicleRenderer.screenOf(pt, renderer.three.camera) : null;
    vehicleHud.ring(s ? { x: (s[0] * 0.5 + 0.5) * (win.innerWidth || 1), y: (0.5 - s[1] * 0.5) * (win.innerHeight || 1) } : null);
  }

  /** Camera, sky, highlight, HUD and the draw — every state that has a player. */
  function renderFrame(dt) {
    const eyeY = player.y + getEyeHeight(player);
    const live = stateSimulates(state, survival.inSurvival);
    // Moving cells (block physics' items, then the charge copies and the infall, §6.6), the one flash light (the brighter of
    // a blast and a charge, with its colour) and the camera shake (a blast plus the implosion), then the particles (frozen
    // unless the world runs with physics on: `physics off` freezes its effects in place too).
    movingCount = 0;
    flash.intensity = 0;
    if (blockPhysics) {
      const list = blockPhysics.renderItems();
      for (let i = 0; i < list.count; i++) {
        const it = list.items[i];
        pushMoving(it.id, it.x, it.y, it.z, it.rx, it.ry, it.rz, it.scale);
      }
      blockPhysics.explosions.flash(flash);
      blockPhysics.explosions.shakeOffset(player.x, eyeY, player.z, shake);
    } else {
      shake[0] = 0;
      shake[1] = 0;
      shake[2] = 0;
    }
    blackHoles.renderItems(pushMoving);
    infall.renderItems(pushMoving);
    // §60: loose block items as small spinning cells; every other loose item is a picture (looseRenderer)
    for (const it of loose.list) {
      if (it.block < 0 || blinkHidden(it, fxTime)) continue;
      const bob = it.mode === 'rest' ? 0.04 + 0.04 * Math.sin(fxTime * 3 + it.spin) : 0;
      pushMoving(it.block, it.x, it.y + bob, it.z, 0.3, it.spin, 0.2, LOOSE_BLOCK_SCALE);
    }
    looseRenderer.sync(loose.list, fxTime, (it) => it.block >= 0 || blinkHidden(it, fxTime));
    fallingRenderer.sync(movingItems, movingCount);
    circuitRenderer.syncMoving(movingItems, movingCount); // devices among them as models: the collapsar's copy, debris
    blackHoles.flash(bhFlash);
    if (bhFlash.intensity > flash.intensity) fallingRenderer.setFlash(bhFlash.x, bhFlash.y, bhFlash.z, bhFlash.intensity, bhFlash.color);
    else fallingRenderer.setFlash(flash.x, flash.y, flash.z, flash.intensity);
    blackHoles.cameraFx(player.x, eyeY, player.z, camFx);
    particles.update(state === STATE.PLAYING && !(blockPhysics && blockPhysics.paused) ? dt : 0);
    // §103: the Spyglass, looked through while Z (or Place with it in hand) is held or the zoom command keeps it up
    stepSpyglass(dt);
    // §91: the camera at the eye, or on the third-person boom from it; then the avatar's model or its arm
    const cam = viewCamera(dt, eyeY);
    renderer.setCamera(cam.x + shake[0] + camFx.sx, cam.y + shake[1] + camFx.sy, cam.z + shake[2] + camFx.sz, cam.yaw, cam.pitch);
    const wantFov = player.sprinting && state === STATE.PLAYING ? SPRINT_FOV : FOV;
    // §100: a draw steadies the aim: the view closes in a little, DRAW_ZOOM of it at full draw
    fov = easeFov(fov, draw.on ? wantFov * (1 - DRAW_ZOOM * drawShare()) : wantFov, dt);
    renderer.setFov(spyglass.fov(fov) + camFx.fov); // §103: narrowed by the glass's power
    drawAvatar(dt, live, eyeY);
    if (net || remoteRenderer.count() > 0) remoteRenderer.sync(remotes, netNow(), dt); // the other players, live under menus too
    renderCircuitsAndVortices(dt, eyeY, live);
    renderVehicles(dt);
    renderer.setHighlight(hit);
    renderer.setBrickHighlight(brickHit); // §93
    const SV = survival.inSurvival;
    // §9.9: the dig trace follows the cell's hex outline in honey as it is dug (hidden when not digging; a brick has none).
    renderer.setDigProgress(SV && digHit && !(/** @type {*} */ (digHit).brick) && digProgress > 0 ? digHit : null, digProgress);
    // The live mobs plus the swallowed ones still spiralling in (§2.7).
    if (infall.mobs > 0) {
      pigDraw.length = 0;
      for (const p of pigs.list) pigDraw.push(p);
      infall.ghosts('pig', pigDraw);
      zombieDraw.length = 0;
      for (const z of zombies.list) zombieDraw.push(z);
      infall.ghosts('zombie', zombieDraw);
      if (sceneZombies) for (const z of sceneZombies) zombieDraw.push(z);
      pigRenderer.sync(pigDraw);
      zombieRenderer.sync(zombieDraw, fxTime, 1 - sky.daylight);
      animalDraw.length = 0;
      for (const a of animals.list) animalDraw.push(a);
      infall.ghosts('animal', animalDraw);
      animalRenderer.sync(animalDraw);
    } else {
      animalRenderer.sync(animals.list);
      pigRenderer.sync(pigs.list);
      zombieRenderer.sync(sceneZombies ? zombies.list.concat(sceneZombies) : zombies.list, fxTime, 1 - sky.daylight);
    }
    watcherRenderer.sync(sceneWatcher ?? watcher.figure, player.x, eyeY, player.z, fxTime);
    hurtFlash = Math.max(0, hurtFlash - dt / HURT_FLASH_S);
    hud.setHurtFlash(hurtFlash);
    sleepFrame(dt, live, eyeY); // §87: the stage lines, what tired eyes see, the tiredness reading, the dark of sleep
    fxTime += dt;
    // Past CAMPFIRE_MAX_TRACKED, keep the tracked fires the ones nearest the player (a no-op otherwise).
    campfires.retrack(player.x, eyeY, player.z);
    if (campfires.size > 0 || !campfireRenderer.idle()) {
      const near = campfires.nearest(player.x, eyeY, player.z, CAMPFIRE_MODEL_RANGE)
        .filter((n) => world.hasChunkAtCell(n.fire.q, n.fire.r))
        .slice(0, CAMPFIRE_MAX_MODELS);
      // §9.9: the skewers, the food on them and the pot in the embers (fire spots, Survival only hold anything).
      campfireRenderer.sync(near, fxTime, dt, spotsViewFn);
    }
    // §101: the pennants, their flags in the wind
    if (pennants.size > 0 || pennantRenderer.count() > 0) {
      const nearP = pennants.nearest(player.x, eyeY, player.z, PENNANT_MODEL_RANGE, PENNANT_MAX_MODELS)
        .filter((n) => world.hasChunkAtCell(n.pennant.q, n.pennant.r));
      pennantRenderer.sync(nearP, windNow(), fxTime, pennantHeight);
    }
    syncFishing(fxTime); // §106
    computeSky(time, sky);
    const shownSky = stepWeather(dt, live, eyeY, cam.yaw); // §84: the rain, the calendar; the sky greyed while it rains
    stepWorldSounds(dt, live); // v0.16 (§82): footsteps, movement and the ambience
    renderer.setSky(shownSky);
    const camUnder = cameraUnderwater(cam); // §91: where the camera is (the eye in first person)
    renderer.setUnderwater(camUnder);
    hud.setUnderwater(camUnder);
    // §9.8: the survival HUD — hex hotbar from the pack (no per-frame copy), vitals bookends, the action ring, the job chip.
    hud.setSurvivalVisible(SV);
    hud.setHotbarStacks(SV ? pack.slots : null, selected, pack.version);
    noteHad(); // §94.4
    if (SV) {
      const v = survival.vitals;
      vitalsView.health = v.health;
      vitalsView.satiation = v.satiation;
      vitalsView.hydration = v.hydration;
      vitalsView.temp = v.temp;
      vitalsView.felt = survival.felt;
      vitalsView.breath = v.breath;
      vitalsView.labels = survival.status.labels;
      vitalsView.target = bodyTarget(survival.felt, Boolean(player.inWater));
      hud.setVitals(vitalsView);
      hud.setActionProgress(state === STATE.PLAYING ? actionProgress() : null);
      hud.setJobChip(craftQueue.chipText());
    } else {
      hud.setActionProgress(/** @type {string} */ (state) === STATE.PLAYING ? drawRing() : null); // §100: Creative draws too
      hud.setJobChip(null);
    }
    hud.setTargetHint(state === STATE.PLAYING ? targetHintText() : null);
    // The device panel's reading stays live while the world runs under it (Survival, §4.10).
    if (state === STATE.DEVICE && live) {
      deviceRefreshAccum += dt;
      if (deviceRefreshAccum >= DEVICE_REFRESH_S) {
        deviceRefreshAccum = 0;
        refreshDevicePanel();
      }
    }
    if (hud.isDebugVisible()) hud.setDebugText(buildDebugText(game, stats));
    renderer.setFx(fxTime, windNow()); // §108: the clouds drift with the wind, the water ripples
    // §110.3: one picture a frame of what a wormhole's far mouth sees, drawn into the mouth that shows it
    if (portalRenderer.count() > 0) {
      viewEye[0] = player.x;
      viewEye[1] = player.y + PLAYER_HEIGHT / 2;
      viewEye[2] = player.z;
      portalRenderer.capture(renderer, viewEye, farPlaceReady);
    }
    renderer.render();
  }

  /**
   * §6.6 renderFrame: the vortices, the circuit wiring (rebuilt when the circuits' geometry changes or the eye moved
   * CIRCUIT_REBUILD_MOVE units) and overlays, the screen flash and the drone.
   */
  function renderCircuitsAndVortices(dt, eyeY, live) {
    const eye = viewEye;
    eye[0] = player.x;
    eye[1] = eyeY;
    eye[2] = player.z;
    vortexRenderer.sync(blackHoles.vortexViews(player.x, eyeY, player.z, VORTEX_MODEL_RANGE, VORTEX_MAX_MODELS, VORTEX_MAX_CORES,
      vortexViewsTmp), fxTime, eye);
    // §110: the wormholes' mouths, nearest first
    if (portals.size > 0 || portalRenderer.count() > 0 || portalAnchorCount > 0) {
      portals.mouths(player.x, eyeY, player.z, PORTAL_DRAW_RANGE, mouthsTmp);
      if (mouthsTmp.length > 1) mouthsTmp.sort((a, b) => mouthDistance2(a) - mouthDistance2(b));
      portalRenderer.sync(mouthsTmp, fxTime, dt);
      // §110.3: the far places of the nearest mouths are kept loaded and meshed, so they can be looked at — and walked into
      portalAnchorCount = Math.min(mouthsTmp.length, PORTAL_LIVE_MAX);
      for (let i = 0; i < portalAnchorCount; i++) {
        const a = portalAnchors[i] || (portalAnchors[i] = [0, 0]);
        a[0] = mouthsTmp[i].tx;
        a[1] = mouthsTmp[i].tz;
      }
      portalAnchors.length = portalAnchorCount;
      world.setAnchors(portalAnchors);
    }
    if (circuits) {
      const moved = !(Math.hypot(player.x - geoEye[0], eyeY - geoEye[1], player.z - geoEye[2]) < CIRCUIT_REBUILD_MOVE);
      if (wiringRebuildDue(geoBuilt, circuits.geometryVersion, circuits.burnVersion, moved, fxTime)) {
        geoBuilt.geometry = circuits.geometryVersion;
        geoBuilt.burn = circuits.burnVersion;
        geoBuilt.at = fxTime;
        geoEye[0] = player.x;
        geoEye[1] = eyeY;
        geoEye[2] = player.z;
        circuitRenderer.setGeometry(wireSegments(circuits.geometryView(), player.x, eyeY, player.z, CIRCUIT_DRAW_RANGE, geoTmp));
        circuits.geometryBuilt(); // the burnt-out cords are gone from it: their chars go too
      }
      // Every frame: the engine also keeps this eye for its nearest-first sparks and sounds.
      circuitRenderer.syncOverlays(circuits.overlays(player.x, eyeY, player.z, CIRCUIT_OVERLAY_RANGE, overlayTmp), fxTime, live ? dt : 0);
    }
    // The screen flash (§2.4.6): this frame's trigger, if any, then the fade.
    const level = flashStep(flashState, live ? dt : 0, flashTrigger);
    if (flashTrigger && flashKind !== 'white' && flashState.sinceStart === 0) flashKind = 'white';
    flashTrigger = null;
    hud.setFlashOverlay(level, flashKind);
    if (level === 0) flashKind = 'white';
    // The drone: the nearest vortex within DRONE_RANGE, its pitch rising 10 % within 3 units (§2.11).
    let dn = Infinity;
    if (blackHoles.size > 0 && live && blackHoles.enabled) {
      for (const h of blackHoles.holes.values()) {
        if (h.phase !== PHASE.VORTEX) continue;
        const d = Math.hypot(h.cx - player.x, h.cy - eyeY, h.cz - player.z);
        if (d < dn) dn = d;
      }
    }
    if (dn < DRONE_RANGE) droneLoop.set(0.5 * (1 - dn / DRONE_RANGE), dn < 3 ? 1.1 : 1);
    else droneLoop.set(0, 1);
  }

  function refreshStats(rawDt) {
    fpsFrames++;
    fpsAccum += rawDt;
    if (fpsAccum >= 1) {
      stats.fps = fpsFrames / fpsAccum;
      stats.frameMs = (fpsAccum * 1000) / fpsFrames;
      fpsFrames = 0;
      fpsAccum = 0;
    }
    statsAccum += rawDt;
    if (statsAccum < STATS_INTERVAL_S) return;
    statsAccum = 0;
    stats.day = day;
    if (world) {
      stats.chunksLoaded = world.chunkCount;
      let dirty = 0;
      for (const c of world.chunks.values()) if (c.dirty && c.meshed) dirty++;
      stats.chunksDirty = dirty;
    } else {
      stats.chunksLoaded = 0;
      stats.chunksDirty = 0;
    }
    const rs = renderer.getStats();
    stats.chunkMeshes = rs.chunkMeshes;
    stats.meshesVisible = rs.chunkMeshes;
    stats.triangles = rs.triangles;
    stats.drawCalls = rs.drawCalls;
    stats.geometries = rs.geometries;
    if (player) updateDebugHandle(win, stats);
  }

  function frame(ts) {
    if (disposed) return;
    rafId = win.requestAnimationFrame(frame); // schedule first so an exception cannot stop the loop
    const t = Number.isFinite(ts) ? ts : now();
    const rawDt = Number.isFinite(lastTs) ? Math.max(0, (t - lastTs) / 1000) : 0;
    lastTs = t;
    stepFrame(rawDt);
  }

  /**
   * One simulation + render step of `rawDt` seconds (clamped to MAX_FRAME_DT). Called by the rAF loop
   * and, via `game.stepFrame`, by the smoke test when rAF is starved (headless Chrome under a
   * virtual-time budget only delivers a handful of animation frames while timers race ahead).
   * @param {number} rawDt
   */
  function stepFrame(rawDt) {
    if (disposed) return;
    const dt = Math.min(Math.max(0, Number.isFinite(rawDt) ? rawDt : 0), MAX_FRAME_DT);

    // §9.5 top of the frame: a queued mode switch (never applied inside a command, a hook or a step). The upgrade of a
    // generation-1 world replaces the world, so that frame ends here.
    if (pendingModeSwitch && MODE_SWITCH_STATES.has(state) && applyModeSwitch()) {
      refreshStats(rawDt);
      return;
    }

    netStep(rawDt); // DESIGN-multiplayer: the server's messages, in every state (a welcome starts the loading)

    // touch (multiplayer §5, §95): the on-screen controls show while playing and feed `controls` before the step reads them.
    if (touchUI) {
      const st = /** @type {string} */ (state);
      touchView.playing = st === STATE.PLAYING;
      touchView.back = st === STATE.PICKER || st === STATE.CONSOLE;
      touchView.survival = survival.inSurvival;
      touchView.flying = Boolean(player && player.flying);
      touchView.zoom = spyglassCarried(); // §103: the Zoom button
      touchView.zoomOn = spyglass.locked;
      touchUI.update(touchView);
    }

    switch (state) {
      case STATE.LOADING:
        stepLoading();
        break;
      case STATE.PLAYING:
      case STATE.PACK: // §9.5: the world keeps running under the pack screen …
      case STATE.BOOK: // … and the field book (§14.1)
        stepPlaying(dt);
        break;
      case STATE.DEVICE: // v0.10 (§57): the device panel runs the world in Survival only
        if (survival.inSurvival) stepPlaying(dt);
        break;
      default:
        break; // title / clickToPlay / paused / picker / console / editor / dead: frozen simulation
    }
    if (state === STATE.PACK) refreshPackScreen();
    if (player) renderFrame(dt);
    refreshStats(rawDt);
  }

  // ---- window events --------------------------------------------------------------------------------

  const onResize = () => renderer.resize(win.innerWidth, win.innerHeight);
  const onPageHide = () => saveOnLeave();
  const onVisibility = () => {
    if (doc.visibilityState === 'hidden') saveOnLeave();
  };
  // §14.4: while a Handbook reader is open, keydowns go to it first (Esc, arrows, PgUp / PgDn), before the menus and controls.
  const onBookKeyDown = (/** @type {KeyboardEvent} */ e) => {
    if (!handbookUI.isOpen()) return;
    if (handbookUI.handleKey(e)) {
      e.preventDefault();
      e.stopPropagation();
    }
  };
  win.addEventListener('resize', onResize);
  win.addEventListener('pagehide', onPageHide);
  win.addEventListener('beforeunload', onPageHide);
  doc.addEventListener('visibilitychange', onVisibility);
  doc.addEventListener('keydown', onBookKeyDown, true);

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (rafId) win.cancelAnimationFrame(rafId);
    win.removeEventListener('resize', onResize);
    win.removeEventListener('pagehide', onPageHide);
    win.removeEventListener('beforeunload', onPageHide);
    doc.removeEventListener('visibilitychange', onVisibility);
    doc.removeEventListener('keydown', onBookKeyDown, true);
    canvas.removeEventListener('mousedown', onCanvasMouseDown);
    uninstallErrors();
    if (runner) runner.reset();
    runner = null;
    runeStore.clear();
    clearCircuits();
    clearSurvival();
    packUI.dispose();
    devicePanel.dispose();
    droneLoop.stop();
    quietWorldSounds(); // v0.16 (§82)
    soundTest.dispose();
    if (world) world.dispose();
    world = null;
    blockPhysics = null;
    player = null;
    fallingRenderer.dispose();
    particles.dispose();
    rainRenderer.dispose();
    vortexRenderer.dispose();
    portalRenderer.dispose();
    vehicleRenderer.dispose();
    vehicleControl.dispose();
    vehicleHud.dispose();
    circuitRenderer.dispose();
    zombieRenderer.dispose();
    zombies.clear();
    watcherRenderer.dispose();
    watcher.clear();
    disposeSleep(); // §87
    avatarRenderer.dispose(); // §91
    avatarMenu.dispose();
    if (touchUI) touchUI.dispose(); // touch (multiplayer §5)
    controls.dispose();
    hud.dispose();
    menus.dispose();
    consoleUI.dispose();
    runeEditor.dispose();
    renderer.dispose();
  }

  // ---- go -------------------------------------------------------------------------------------------

  onResize();
  hud.setHotbar(hotbar, selected);
  if (params.debug) hud.setDebugVisible(true);

  // DESIGN-multiplayer: a page served by a game server (or ?server=) offers it on the title screen; ?join= joins at once.
  const serverPanel = createServerPanel(doc, { onJoin: (name) => joinServer(name), storage: netStorage });
  if (params.join != null || (!autoplay && typeof win.fetch === 'function')) {
    probeServer((u) => win.fetch(u, { cache: 'no-store' }), win.location, params.server).then((info) => {
      if (!info || disposed) return;
      serverPanel.show(info);
      if (params.join != null && !info.mismatch && state === STATE.TITLE) joinServer(params.join);
    });
  }

  if (params.join != null) {
    params.mode = null;
    showTitle(); // the welcome starts the loading
  } else if (autoplay) {
    // Skip the title and play slot ?slot (default 1): ?seed wins, then the slot's seed (whose edits we restore), then a
    // random seed. Under ?nosave nothing is loaded or written.
    const save = params.nosave ? null : loadSlot(currentSlot);
    if (!params.nosave && !save && listSlots()[currentSlot - 1].status === 'damaged') {
      // Never overwrite a damaged save from a URL: the player decides on the Worlds screen.
      params.nosave = true;
      autoNoSave = true;
      console.warn(`Caelancraft: ?autoplay on the damaged slot ${currentSlot} — saving disabled for this session.`);
    }
    let restoring = null;
    let seed;
    if (params.seed != null) {
      seed = normalizeSeed(params.seed);
      if (save && save.seed === seed) {
        restoring = save;
      } else if (save && !params.nosave) {
        // A debugging URL must never clobber the player's saved world: run this seed without saving.
        params.nosave = true;
        autoNoSave = true;
        console.warn('Caelancraft: ?autoplay with a different ?seed than the saved world — saving disabled for this session.');
      }
    } else if (save) {
      seed = save.seed;
      restoring = save;
    } else {
      seed = seedFromInput('');
    }
    if (restoring) {
      worldName = restoring.meta.name;
      worldCreatedAt = restoring.meta.createdAt;
    } else {
      worldCreatedAt = Date.now();
    }
    // §1.1 ?mode: applies to this first world only (finishLoading uses it up). It never raises a saved world's generation
    // unless nothing is being saved; an older saved world loads as it is.
    const plan = modeParamPlan(params.mode, { save: restoring, nosave: params.nosave });
    if (plan.warning) console.warn(`Caelancraft: ${plan.warning}`);
    if (!plan.apply) params.mode = null;
    else if (plan.raiseGen && restoring) restoring = { ...restoring, gen: GEN_LATEST };
    startLoading(seed, restoring);
  } else {
    params.mode = null; // ?mode works only with ?autoplay or ?smoke
    showTitle();
  }
  if (params.soundTest) soundTest.open(); // v0.16 (§82): ?ui=sounds
  if (params.avatarMenu && !autoplay) avatarMenu.open(); // §91: ?ui=avatars, over the title screen

  rafId = win.requestAnimationFrame(frame);
  console.log(`Caelancraft v${VERSION}`);
  return game;
}

// Browser entry point. Under Node (tests, import checks) neither global exists and nothing runs.
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  boot(window, document);
}
