// Caelancraft — Black Holes: dormant Collapsar Charges that collapse, when set off, into permanent spiralling vortices
// that pull bodies in and swallow the cells around them. See src/CONTRACTS.md §29 and docs/DESIGN-circuits.md §2
// (black holes v2, CONTRACTS §54 once integrated). Pure: the world is reached only through the callbacks passed in.
//
// Holes are tracked by cell key. Worldgen never emits BLACK_HOLE, so every hole in a world is a recorded edit:
// main seeds the tracker from World.edits on load (loadFromEdits) and keeps it in step through World.onBlockChange.
// Holes past BLACK_HOLE_MAX_TRACKED are remembered as inert and woken, oldest first, when tracked ones go.
//
// v2 (DESIGN-circuits §2.3): a hole has a phase derived from its `age`, the seconds since its charge began arming.
//   ARM (0 – 0.4 s)      the charge is still a block (an `arming` entry, not a hole yet); breaking it cancels
//   FLASH (0.4 – 0.7)    update has written BLACK_HOLE into the cell; the scene light and the screen flash
//   IMPLODE (0.7 – 1.9)  the charge copy crumples, a shell of light collapses; the pull ramps as s²
//   VORTEX (1.9 – ∞)     pull with swirl, eating and swallowing
// Ages advance only in update(dt), so pausing freezes them. Phases are never saved: a hole loaded from edits, or added
// with no phase, is a VORTEX at once (age Infinity). Every phase change is queued as a BlackHoleEvent for main's sounds,
// flashes and particles (drainEvents), so this module itself never plays or draws anything.
//
// v3 (CONTRACTS §109): a hole has a MASS (tonnes: the charge's seed mass plus all it has swallowed) and everything
// about it follows from that mass by the real laws — the horizon grows with M (Schwarzschild), the pull is an
// inverse-square law, the reach of its tides goes as ∛M. FLASH is an explosion that throws bodies outward before the
// implosion drags them back. A vortex stays where it formed unless another hole moves it: it pulls on other holes,
// orbits them and merges with them (mass and
// momentum conserved, less the share radiated as gravitational waves). It remembers what it swallowed and when
// (holeMemory.js: a tesseract). Only a Hawking Seed ends it: the seed's charge takes the hole to the extremal limit
// (charge ≥ mass), the horizon lets go, and the hole radiates itself away along Hawking's curve (EVAPORATE), giving
// its memory back.
import {
  BLACK_HOLE_EAT_INTERVAL_S, BLACK_HOLE_MAX_EATS_PER_FRAME, BLACK_HOLE_MAX_EAT_CHUNKS_PER_FRAME, BLACK_HOLE_MAX_TRACKED,
  BLACK_HOLE_RESPAWN_RINGS, CHUNK_SIZE, WORLD_HEIGHT, SEA_LEVEL, PLAYER_HEIGHT, PLAYER_WIDTH, GROUND_ACCEL,
  BLACK_HOLE_ARM_S, BLACK_HOLE_FLASH_S, BLACK_HOLE_IMPLODE_S, BLACK_HOLE_FLASH_INTENSITY, BLACK_HOLE_FLASH_COLOR,
  BLACK_HOLE_PINCH_DEG, BLACK_HOLE_PINCH_RANGE, BLACK_HOLE_STRETCH_DEG,
  BLACK_HOLE_SEED_MASS_T, BLACK_HOLE_MAX_SIZE, BLACK_HOLE_EATS_PER_ROUND, BLACK_HOLE_FORM_S,
  BLACK_HOLE_DRAG, BLACK_HOLE_SOFT, BLACK_HOLE_MAX_SPEED, BLACK_HOLE_MERGE_LOSS, HAWKING_SEED_CHARGE,
  BLACK_HOLE_EVAPORATE_S, BLACK_HOLE_EVAPORATE_MAX_S, BLACK_HOLE_BURST_S,
} from './config.js';
import { BLOCK, isDeepRock, isLiquid, isSolid } from './blocks.js';
import { chunkKey, forEachEditedCell, localIndex } from './coords.js';
import { HEX_DIRS, hexToWorld, hexDistance, worldToHex } from './hex.js';
import { HoleMemory, massOfWhat, cohesionOf, MIN_COHESION } from './holeMemory.js';
import {
  HOLE_GM, shadowRadius, bondiRadius, reachRadius, tidalRadius, addFlow, addBlast, windSpeed, radiationReaction,
} from './holeField.js';
import { playerIntersectsBlock } from './physics.js';

/** @typedef {import('./types.js').GetBlockFn} GetBlockFn */
/** @typedef {import('./types.js').PlayerState} PlayerState */

/** @typedef {import('./types.js').BlackHoleEvent} BlackHoleEvent */
/** @typedef {import('./types.js').VortexView} VortexView */

/**
 * A hole's phase (DESIGN-circuits §2.3). ARM belongs to an arming charge; a tracked hole is FLASH (§109: the explosion),
 * IMPLODE, VORTEX or (§109: unbound by a Hawking Seed) EVAPORATE. BURST is not a hole's phase: a VortexView of a shock
 * ring (a merger's, an evaporation's last flash).
 */
export const PHASE = Object.freeze({ ARM: 0, FLASH: 1, IMPLODE: 2, VORTEX: 3, EVAPORATE: 4, BURST: 5 });
/** Ages at which FLASH, IMPLODE and VORTEX begin. */
const T_FLASH = BLACK_HOLE_ARM_S;
const T_IMPLODE = T_FLASH + BLACK_HOLE_FLASH_S;
const T_VORTEX = T_IMPLODE + BLACK_HOLE_IMPLODE_S;
/** The forming flare (§2.3, §109: the central mass pops in): a VortexView's `s` runs 0 → 1 over it, then stays 1. */
const FORM_FLARE_S = BLACK_HOLE_FORM_S;
/** Ages are summed from dt, so a boundary counts as reached within this (0.1 + 0.1 + 0.1 + 0.1 is 0.4 ± 1 ulp). */
const AGE_EPS = 1e-9;
/** Pending events kept for main (drainEvents); past this the oldest are dropped. */
const MAX_PENDING_EVENTS = 1024;
/** A hole slower than this (m/s) with no flow to carry it is at rest: it stops (the drag never quite gets it to 0). */
const HOLE_REST_SPEED = 1e-3;
/** The charge copy is pushed while its implosion scale is above this (fallingRenderer treats a scale ≤ 0 as 1). */
const MIN_COPY_SCALE = 0.01;
/** Camera shake during IMPLODE: amplitude (m) and rate (Hz), falling off over BLACK_HOLE_PINCH_RANGE (§2.4.6). */
const SHAKE_M = 0.05;
const SHAKE_HZ = 9;
/** §109: the explosion shakes harder (fading over FLASH), and a merger's ring-down rings at RING_HZ as it dies away. */
const EXPLODE_SHAKE_M = 0.14;
const RING_SHAKE_M = 0.09;
const RING_HZ = 13;
/** The seed mass, M0. */
const M0 = BLACK_HOLE_SEED_MASS_T;
/** The light of a shock ring and of an evaporating hole (blue-white: hotter than any fire), and their peaks. */
const BURST_COLOR_MERGE = 0xffe2b8;
const BURST_COLOR_HAWKING = 0xcfe4ff;
const BURST_INTENSITY = 700;
const EVAPORATE_GLOW = 45;
const EVAPORATE_GLOW_MAX = 420;
/** Kinds of shock ring. */
export const BURST_MERGE = 0;
export const BURST_HAWKING = 1;
/** An inert hole's (and a switched-off hole's) draw strength. */
const WEAK = 0.2;
/** vortexViews rescans the inert set when the eye has moved this far (or the set changed). */
const INERT_RESCAN_MOVE = 8;
const PHASE_NAMES = Object.freeze(['arming', 'exploding', 'imploding', 'vortex', 'evaporating']);

/**
 * A hole's size: its mass in seed masses, at most BLACK_HOLE_MAX_SIZE. Every radius is worked out from it.
 * @param {number} massT tonnes
 */
export function holeSize(massT) {
  return Math.min(BLACK_HOLE_MAX_SIZE, Math.max(0, massT) / M0);
}

/** Cells a hole of this size swallows a round: BLACK_HOLE_EATS_PER_ROUND × size, 1 … 16. */
export function eatsPerRound(size) {
  return Math.min(16, Math.max(1, Math.round(BLACK_HOLE_EATS_PER_ROUND * size)));
}

/**
 * The share of a pair's mass a merger radiates away as gravitational waves: BLACK_HOLE_MERGE_LOSS × (4η)², η = m₁m₂/M²
 * (4.8 % for equal masses, next to nothing when one is far heavier).
 * @param {number} m1 @param {number} m2
 */
export function mergerLoss(m1, m2) {
  const M = m1 + m2;
  if (!(M > 0)) return 0;
  const eta4 = (4 * m1 * m2) / (M * M);
  return BLACK_HOLE_MERGE_LOSS * eta4 * eta4;
}

/**
 * How long an unbound hole takes to radiate itself away (s). Hawking: dM/dt ∝ −1/M², so the time goes as the CUBE of
 * the mass — BLACK_HOLE_EVAPORATE_S for a seed mass (and for less), (mass in seed masses)³ times that for a heavier
 * hole, at most BLACK_HOLE_EVAPORATE_MAX_S.
 * @param {number} massT
 */
export function evaporationTime(massT) {
  const m = Math.max(1, massT / M0);
  return Math.min(BLACK_HOLE_EVAPORATE_MAX_S, BLACK_HOLE_EVAPORATE_S * m * m * m);
}

/**
 * Hawking's curve: the share of its mass an evaporating hole still has at progress u (0..1) — dM/dt ∝ −1/M², so
 * M = M₀·(1 − u)^⅓. It hardly shrinks for most of the time and is gone in a rush: as it shrinks it gets hotter
 * (T ∝ 1/M) and brighter (L ∝ 1/M²).
 * @param {number} u
 */
export function hawkingFraction(u) {
  return Math.cbrt(Math.max(0, 1 - Math.min(1, Math.max(0, u))));
}

/**
 * @typedef {Object} BlackHole
 * @property {string} key  "q,y,r"
 * @property {number} q
 * @property {number} y
 * @property {number} r
 * @property {number} cx   world centre x
 * @property {number} cy   world centre y (y + 0.5)
 * @property {number} cz   world centre z
 * @property {boolean} due  owes one eat in the current round (every VORTEX hole gets one per BLACK_HOLE_EAT_INTERVAL_S)
 * @property {number} offset index into EAT_OFFSETS where the nearest-first search resumes
 * @property {number} age   seconds since its charge began arming (BLACK_HOLE_ARM_S at FLASH; Infinity when it was loaded
 *                          or added as a VORTEX)
 * @property {number} phase PHASE.FLASH, IMPLODE or VORTEX (derived from age)
 * @property {number} s     progress through the phase, 0..1 (VORTEX: through the 0.25 s forming flare; 1 when loaded)
 * @property {number} seed  0..1, a hash of the cell (the disk's arm angle)
 * @property {boolean} fromCharge  the cell was a COLLAPSAR_CHARGE before (the charge copy is drawn)
 * @property {number} id    a number that stays the hole's own while it moves from cell to cell (§109)
 * @property {number} mass  tonnes (§109.2)
 * @property {number} charge  in seed masses: HAWKING_SEED_CHARGE a seed; at charge ≥ mass / M0 the hole unbinds
 * @property {number} size  holeSize(mass)
 * @property {number} rh    the shadow (m): what crosses it is swallowed (holeField.shadowRadius, less what the charge takes off)
 * @property {number} re    the widest tidal radius (the loosest material's): how far its search for cells goes
 * @property {number} rb    the Bondi radius, and rp the reach of its flow
 * @property {number} rp
 * @property {number} eatEnd  EAT_OFFSETS up to here are within `re`
 * @property {number} ux    its velocity (m/s): a hole has inertia
 * @property {number} uy
 * @property {number} uz
 * @property {HoleMemory} memory  what it swallowed and when (§109.7)
 * @property {number[][]} priority  Hawking Seed cells inside its reach, swallowed before anything else
 * @property {{ t: number, tau: number, mass0: number, size0: number, rp0: number, out: import('./holeMemory.js').Remembered[], given: number }|null} evap
 *   the evaporation under way (phase EVAPORATE)
 */

/**
 * A shock ring (§109): a merger's, or the last flash of an evaporation.
 * @typedef {Object} Burst
 * @property {number} cx
 * @property {number} cy
 * @property {number} cz
 * @property {number} age
 * @property {number} size
 * @property {number} kind  BURST_MERGE or BURST_HAWKING
 */

/**
 * A charge that is arming (phase ARM): the cell still holds the COLLAPSAR_CHARGE.
 * @typedef {Object} ArmingCharge
 * @property {string} key
 * @property {number} q
 * @property {number} y
 * @property {number} r
 * @property {number} cx
 * @property {number} cy
 * @property {number} cz
 * @property {number} age   seconds since activate
 * @property {number} seed
 */

/**
 * @typedef {Object} EatRecord  one swallowed cell (update's result), with the centre of the hole that ate it
 * @property {number} q
 * @property {number} y
 * @property {number} r
 * @property {number} id   the cell's old block id
 * @property {number} cx
 * @property {number} cy
 * @property {number} cz
 */


/**
 * @typedef {Object} BlackHoleWorld
 * @property {GetBlockFn} getBlock
 * @property {(q: number, y: number, r: number, id: number) => boolean} setBlock   eats (main: lazy)
 * @property {(q: number, r: number) => boolean} isLoaded   true when the column's chunk is loaded
 * @property {(q: number, y: number, r: number, id: number, lazy: boolean) => boolean} [place]  the ARM → FLASH write of
 *   BLACK_HOLE (main: world.setBlock(q, y, r, id, lazy)); without it update falls back to setBlock
 */

/**
 * @typedef {Object} ActivateWorld  what activate reads
 * @property {GetBlockFn} getBlock
 * @property {(q: number, r: number) => boolean} isLoaded
 */

/**
 * @typedef {Object} ActivateResult
 * @property {boolean} ok
 * @property {string} message
 * @property {boolean} [quiet]  a refusal that should say nothing (the charge is already collapsing)
 */

/**
 * @typedef {(id: number, x: number, y: number, z: number, rx?: number, ry?: number, rz?: number, scale?: number) => void} RenderPush
 *   one moving block for fallingRenderer (blockphysics' RenderItem fields, positional: no allocation)
 */

/**
 * Phase and progress of an age (DESIGN-circuits §2.3). VORTEX progress runs through the forming flare (0.25 s) and
 * is 1 for an infinite age (a hole loaded as a vortex).
 * @param {number} age
 * @param {number[]} [out]
 * @returns {number[]} out = [phase, s]
 */
export function phaseAt(age, out = [0, 0]) {
  const a = age + AGE_EPS;
  if (a < T_FLASH) {
    out[0] = PHASE.ARM;
    out[1] = Math.max(0, age) / BLACK_HOLE_ARM_S;
  } else if (a < T_IMPLODE) {
    out[0] = PHASE.FLASH;
    out[1] = Math.max(0, Math.min(1, (age - T_FLASH) / BLACK_HOLE_FLASH_S));
  } else if (a < T_VORTEX) {
    out[0] = PHASE.IMPLODE;
    out[1] = Math.max(0, Math.min(1, (age - T_IMPLODE) / BLACK_HOLE_IMPLODE_S));
  } else {
    out[0] = PHASE.VORTEX;
    out[1] = age === Infinity ? 1 : Math.max(0, Math.min(1, (age - T_VORTEX) / FORM_FLARE_S));
  }
  return out;
}

/**
 * The pull's strength factor for a phase (§2.3): 0 in ARM and FLASH, s² in IMPLODE, 1 in VORTEX.
 * @param {number} phase
 * @param {number} s
 */
export function pullFactor(phase, s) {
  if (phase === PHASE.VORTEX || phase === PHASE.EVAPORATE) return 1;
  if (phase === PHASE.IMPLODE) return s * s;
  return 0;
}

/** A cell's seed for the disk's arm angle: a 32-bit integer hash of (q, y, r) mapped to [0, 1). */
export function holeSeed(q, y, r) {
  let h = Math.imul(q | 0, 0x9e3779b1) ^ Math.imul(y | 0, 0x85ebca77) ^ Math.imul(r | 0, 0xc2b2ae3d);
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/**
 * @typedef {Object} RespawnWorld  what respawnPoint reads
 * @property {GetBlockFn} getBlock                               live blocks (edits included) of loaded chunks
 * @property {(q: number, r: number) => boolean} isLoaded       true when the column's chunk is loaded
 * @property {(q: number, r: number) => number} surfaceHeight   worldgen terrain height (World.getSurfaceHeight)
 * @property {(q: number, r: number) => boolean} hasEdits       true when World.edits records a cell of the column (columnHasEdits)
 */

/** "q,y,r" — same shape as rune keys. */
export function holeKey(q, y, r) {
  return `${q},${y},${r}`;
}

/**
 * Cells a black hole may swallow: anything except air, liquids (no draining oceans), bedrock (the world floor) and
 * the aquifer (§89: isDeepRock), Rune Blocks (they carry scripts) and other black holes.
 * @param {number} id
 */
export function canSwallow(id) {
  return id !== BLOCK.AIR && !isDeepRock(id) && id !== BLOCK.RUNE_BLOCK && id !== BLOCK.BLACK_HOLE && !isLiquid(id);
}

/** The widest tidal radius there is: the largest hole's, for the loosest material. */
export const EAT_MAX_RADIUS = tidalRadius(BLACK_HOLE_MAX_SIZE, MIN_COHESION);
/** @type {number[]} filled with EAT_OFFSETS: each offset's distance from the centre */
const eatDistances = [];

/**
 * Relative cells (dq, dy, dr) whose centre lies within EAT_MAX_RADIUS (the tidal radius of the largest hole for the
 * loosest material) of the hole's cell, excluding the hole itself, sorted nearest-first (ties: dy, then dq, then dr)
 * so each hole carves a growing ball. A hole searches the first `eatEnd` of them: those within its own widest tidal
 * radius; a cell is swallowed only inside the tidal radius of its own material (§109.3).
 * @type {ReadonlyArray<readonly [number, number, number]>}
 */
export const EAT_OFFSETS = (() => {
  const R = Math.ceil(EAT_MAX_RADIUS);
  const [ox, oz] = hexToWorld(0, 0);
  /** @type {[number, number, number, number][]} */
  const list = [];
  for (let dq = -R; dq <= R; dq++) {
    for (let dr = -R; dr <= R; dr++) {
      if (hexDistance(0, 0, dq, dr) > R) continue;
      const [x, z] = hexToWorld(dq, dr);
      for (let dy = -R; dy <= R; dy++) {
        if (dq === 0 && dr === 0 && dy === 0) continue;
        const d = Math.hypot(x - ox, dy, z - oz);
        if (d <= EAT_MAX_RADIUS) list.push([d, dq, dy, dr]);
      }
    }
  }
  list.sort((a, b) => a[0] - b[0] || a[2] - b[2] || a[1] - b[1] || a[3] - b[3]);
  for (const row of list) eatDistances.push(row[0]);
  return Object.freeze(list.map(([, dq, dy, dr]) => Object.freeze([dq, dy, dr])));
})();
/** The distance of each of EAT_OFFSETS from the centre (ascending). */
export const EAT_DISTANCES = Float32Array.from(eatDistances);
/** Their cubes (the tidal test, d³·κ ≤ 2ΓM, needs no root). */
const EAT_D3 = Float64Array.from(eatDistances, (d) => d * d * d);
/** The shadow of a seed-mass hole: a VortexView's `size` is the hole's shadow against it. */
const SHADOW_1 = shadowRadius(1);

/**
 * How many of EAT_OFFSETS lie within `radius` (they are sorted by distance).
 * @param {number} radius
 * @returns {number}
 */
export function eatCount(radius) {
  let lo = 0;
  let hi = EAT_DISTANCES.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (EAT_DISTANCES[mid] <= radius + 1e-6) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** mulberry32: the default generator when no `random` is injected (a pure module never calls Math.random). */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Column offsets of the hex rings 0..BLACK_HOLE_RESPAWN_RINGS, ring by ring (ring n starts at n × HEX_DIRS[4] and
 * walks n steps along each of the six directions, like World.findSpawn's spiral), flattened as dq, dr pairs.
 */
const RESPAWN_OFFSETS = (() => {
  const out = [0, 0];
  for (let n = 1; n <= BLACK_HOLE_RESPAWN_RINGS; n++) {
    let dq = HEX_DIRS[4][0] * n;
    let dr = HEX_DIRS[4][1] * n;
    for (let side = 0; side < 6; side++) {
      for (let j = 0; j < n; j++) {
        out.push(dq, dr);
        dq += HEX_DIRS[side][0];
        dr += HEX_DIRS[side][1];
      }
    }
  }
  return Int16Array.from(out);
})();

/**
 * @param {Map<string, Map<number, number>>} edits World.edits (chunk key → Map(localIndex → id))
 * @returns {boolean} true when any cell of column (q, r) is a recorded edit
 */
export function columnHasEdits(edits, q, r) {
  const cq = Math.floor(q / CHUNK_SIZE);
  const cr = Math.floor(r / CHUNK_SIZE);
  const m = edits.get(chunkKey(cq, cr));
  if (m === undefined || m.size === 0) return false;
  const base = localIndex(q - cq * CHUNK_SIZE, 0, r - cr * CHUNK_SIZE); // a column's cells are contiguous, y innermost
  for (let y = 0; y < WORLD_HEIGHT; y++) if (m.has(base + y)) return true;
  return false;
}

/**
 * Feet height of the lowest place to stand in loaded column (q, r) at or above `fromFeet` (the column's natural ground,
 * worldgen surface + 1): a solid floor cell with AIR in the two cells the body takes (water, a campfire or a black hole
 * there do not count), under the world's ceiling. The search climbs through solid cells (blocks stacked on the ground
 * lift you onto them) and one-cell gaps, but two non-solid cells in a row that are no place to stand end it (null): the
 * ground spot is taken by water, a hole or a fire, or was dug away, and anything higher would be a roof, a sky platform
 * or a canopy over that gap. So a house built over the ground keeps you inside it.
 * @param {GetBlockFn} getBlock
 * @param {number} fromFeet
 * @returns {number|null}
 */
function standingFrom(getBlock, q, r, fromFeet) {
  let feet = Math.max(1, fromFeet);
  let below = getBlock(q, feet - 1, r);
  let at = getBlock(q, feet, r);
  let run = isSolid(below) ? 0 : 1; // non-solid cells in a row, up to and including `at` once updated
  for (; feet + PLAYER_HEIGHT <= WORLD_HEIGHT; feet++) {
    const head = getBlock(q, feet + 1, r);
    if (at === BLOCK.AIR && head === BLOCK.AIR && isSolid(below)) return feet;
    run = isSolid(at) ? 0 : run + 1;
    if (run >= 2) return null;
    below = at;
    at = head;
  }
  return null;
}

/** Packed id of chunk (cq, cr), the same scheme as World's lookup index. */
function chunkId(cq, cr) {
  return (cq + (1 << 20)) * (1 << 21) + (cr + (1 << 20));
}

/**
 * Add to `set` the chunks an eat at column (q, r) dirties: World.setBlock marks the cell's chunk and the chunks of its
 * six side neighbours (they differ only at a chunk border).
 * @param {number[]} set distinct chunk ids (a few entries)
 * @returns {number[]} set
 */
function addEatChunks(set, q, r) {
  for (let i = -1; i < 6; i++) {
    const nq = i < 0 ? q : q + HEX_DIRS[i][0];
    const nr = i < 0 ? r : r + HEX_DIRS[i][1];
    const id = chunkId(Math.floor(nq / CHUNK_SIZE), Math.floor(nr / CHUNK_SIZE));
    if (!set.includes(id)) set.push(id);
  }
  return set;
}

/**
 * A mass for people: '104 kt' (kilotonnes, three significant figures at most), '2.31 Mt' from a million tonnes.
 * @param {number} massT
 * @returns {string}
 */
export function massText(massT) {
  const kt = Math.max(0, massT) / 1000;
  if (kt >= 1000) return `${(kt / 1000).toFixed(kt >= 10000 ? 1 : 2)} Mt`;
  return `${kt >= 100 ? Math.round(kt) : kt.toFixed(1)} kt`;
}

export class BlackHoles {
  /** @param {() => number} [random] a [0, 1) generator (kept for callers; nothing here is random since §109.4 lost the wander) */
  constructor(random) {
    this._random = typeof random === 'function' ? random : mulberry32(0xb1ac401e);
    /** the next hole's `id` */
    this._nextId = 1;
    /** @type {Burst[]} shock rings still drawn (§109) */
    this._bursts = [];
    /** @type {number[]} scratch: a pair's radiation reaction, and the flow a hole sits in */
    this._rr = [0, 0, 0];
    /** @type {[number, number, number]} */
    this._fl = [0, 0, 0];
    /** the present, as the memory writes it (holeMemory.memoryWhen; main sets it every frame with setClock) */
    this._when = 0;
    /** true while update moves a hole's cell or removes a merged / evaporated one: onBlockChange keeps out */
    this._writing = false;
    /** bumps when a mass, a charge or a memory changes other than by eating a cell (main's autosave watches it) */
    this.stateVersion = 0;
    /** holes pull on each other, move and merge (§109); tests of the eating alone switch it off */
    this.motion = true;
    /** @type {Map<string, BlackHole>} */
    this.holes = new Map();
    /** @type {Map<string, [number, number, number]>} BLACK_HOLE cells refused at the cap (inert), oldest first */
    this._inert = new Map();
    /** @type {Map<string, ArmingCharge>} charges set off and still arming (the cell holds the charge) */
    this._arming = new Map();
    /** @type {BlackHoleEvent[]} phase changes not yet drained by main */
    this._events = [];
    /** round-robin start so a crowd of holes shares the per-frame limits fairly */
    this._cursor = 0;
    /** seconds until the next eating round (one shared clock keeps holes in step, so a chunk is re-meshed once a round) */
    this._clock = BLACK_HOLE_EAT_INTERVAL_S;
    /** @type {number[]} scratch: chunk ids dirtied by the current update's eats */
    this._eatChunks = [];
    /** @type {number[]} scratch: the same plus one candidate eat's chunks */
    this._tryChunks = [];
    /** @type {number[]} scratch for phaseAt */
    this._ps = [0, 0];
    /** the per-world `blackholes` switch (saved by main; §2.8) */
    this.enabled = true;
    /** bumps whenever `enabled` changes (main's autosave watches it) */
    this.switchVersion = 0;
    /** bumps whenever the inert set changes (vortexViews' cached inert list) */
    this._inertVersion = 0;
    /** vortexViews' cache of inert holes near the eye: [cx, cy, cz, seed] rows, nearest first (_inertNear) */
    this._inertCache = { version: -1, x: 0, y: 0, z: 0, range: -1, rows: /** @type {number[][]} */ ([]) };
    /** @type {{ d2: number, kind: number, src: * }[]} vortexViews' pooled candidates */
    this._cands = [];
    /** @type {VortexView[]} vortexViews' pooled views */
    this._viewPool = [];
    /** @type {{ d2: number, kind: number, src: * }[]} vortexViews' scratch: candidates sorted by distance */
    this._order = [];
  }

  get size() {
    return this.holes.size;
  }

  /** BLACK_HOLE cells left untracked because the cap was full: they do nothing until remove() wakes them. */
  get inert() {
    return this._inert.size;
  }

  /** Charges currently arming (set off, still a block). */
  get arming() {
    return this._arming.size;
  }

  /**
   * The Collapsar Charge at (q, y, r) has been set off and is still arming (main's circuits hook `chargeArming`: the hint
   * reads `Collapsar Charge · collapsing!`).
   * @returns {boolean}
   */
  isArming(q, y, r) {
    return this._arming.size > 0 && this._arming.has(holeKey(q, y, r));
  }

  /**
   * Something needs update() even with no tracked hole: a charge is arming, a hole is still forming, or events wait
   * to be drained. Main steps black holes while `size > 0 || busy`.
   */
  get busy() {
    if (this._arming.size > 0 || this._events.length > 0 || this._bursts.length > 0) return true;
    for (const h of this.holes.values()) if (h.phase !== PHASE.VORTEX) return true;
    return false;
  }

  /**
   * The present, for the memory (holeMemory.memoryWhen): main calls it every frame.
   * @param {number} day @param {number} time 0..1
   */
  setClock(day, time) {
    const d = ((Math.floor(Number.isFinite(day) ? day : 0) % 16) + 16) % 16;
    const t = Number.isFinite(time) ? time - Math.floor(time) : 0;
    this._when = (d << 4) | Math.min(15, Math.floor(t * 16));
  }

  /** Forget every hole, arming charge and pending event (a new world). The `enabled` switch is kept. */
  clear() {
    this.holes.clear();
    this._inert.clear();
    this._arming.clear();
    this._events.length = 0;
    this._bursts.length = 0;
    this._inertVersion++;
    this._cursor = 0;
    this._clock = BLACK_HOLE_EAT_INTERVAL_S;
  }

  /**
   * The per-world switch (§2.8). Off: pullAt is 0, update eats nothing, swallowing is null, activate refuses, arming
   * charges are cancelled (they stay dormant charges) and holes still forming jump straight to VORTEX; the renderer
   * draws vortices at strength 0.2. On again: nothing that happened meanwhile is acted on (CONTRACTS pitfall 28).
   * @param {boolean} on
   */
  setEnabled(on) {
    const v = !!on;
    if (v === this.enabled) return;
    this.enabled = v;
    this.switchVersion++;
    if (v) {
      this._clock = BLACK_HOLE_EAT_INTERVAL_S;
      return;
    }
    for (const a of this._arming.values()) this._event('cancelled', a);
    this._arming.clear();
    for (const h of this.holes.values()) {
      if (h.phase === PHASE.VORTEX || h.phase === PHASE.EVAPORATE) continue;
      h.age = Infinity;
      h.phase = PHASE.VORTEX;
      h.s = 1;
    }
  }

  /**
   * Track a hole at (q, y, r). Past BLACK_HOLE_MAX_TRACKED the cell is remembered as inert instead, and remove()
   * wakes it once a tracked hole goes. With no phase (or VORTEX) the hole is a full vortex at once (loading, survival's
   * tests); with PHASE.FLASH it starts its flash with age = BLACK_HOLE_ARM_S and queues the `flash` event (IMPLODE
   * likewise from the implosion). While black holes are switched off every hole is added as a VORTEX.
   * @param {number} q
   * @param {number} y
   * @param {number} r
   * @param {number} [phase]
   * @returns {boolean} false when already tracked or at BLACK_HOLE_MAX_TRACKED
   */
  add(q, y, r, phase = PHASE.VORTEX) {
    return this._add(q, y, r, phase, false);
  }

  /** add() plus the charge flag (onBlockChange). */
  _add(q, y, r, phase, fromCharge) {
    const key = holeKey(q, y, r);
    if (this.holes.has(key)) return false;
    if (this.holes.size >= BLACK_HOLE_MAX_TRACKED) {
      if (!this._inert.has(key)) {
        this._inert.set(key, [q, y, r]);
        this._inertVersion++;
      }
      return false;
    }
    if (this._inert.delete(key)) this._inertVersion++;
    if (this.holes.size === 0) this._clock = BLACK_HOLE_EAT_INTERVAL_S; // a lone new hole first eats one interval after it appears
    const [cx, cz] = hexToWorld(q, r);
    let age = Infinity;
    if (this.enabled && phase !== PHASE.VORTEX) age = phase === PHASE.IMPLODE ? T_IMPLODE : T_FLASH;
    const [ph, s] = phaseAt(age, this._ps);
    /** @type {BlackHole} */
    const h = {
      key, q, y, r, cx, cy: y + 0.5, cz, due: false, offset: 0,
      age, phase: ph, s, seed: holeSeed(q, y, r), fromCharge: !!fromCharge && ph !== PHASE.VORTEX,
      id: this._nextId++, mass: M0, charge: 0, size: 1, rh: 0, re: 0, rb: 0, rp: 0, eatEnd: 0,
      ux: 0, uy: 0, uz: 0, memory: new HoleMemory(), priority: [], evap: null,
    };
    this._resize(h);
    this.holes.set(key, h);
    if (ph === PHASE.FLASH) this._event('flash', h);
    else if (ph === PHASE.IMPLODE) this._event('implode', h);
    return true;
  }

  /**
   * Forget the hole at (q, y, r), tracked or inert. A freed tracked slot goes to the oldest inert hole (as a VORTEX).
   * @returns {boolean} true when a tracked hole was removed
   */
  remove(q, y, r) {
    const key = holeKey(q, y, r);
    if (this._inert.delete(key)) this._inertVersion++;
    if (!this.holes.delete(key)) return false;
    for (const [k, [iq, iy, ir]] of this._inert) {
      if (this.holes.size >= BLACK_HOLE_MAX_TRACKED) break;
      this._inert.delete(k); // deleting the entry being visited is safe during Map iteration
      this._inertVersion++;
      this.add(iq, iy, ir);
    }
    return true;
  }

  /**
   * World.onBlockChange hook — bookkeeping only (CONTRACTS pitfall 34: never a world write from here).
   * - BLACK_HOLE appears: a hole at FLASH (`fromCharge` when the cell held a COLLAPSAR_CHARGE); an arming entry there
   *   is consumed.
   * - BLACK_HOLE disappears (broken, replaced): the hole goes, with a `collapsed` event.
   * - An arming charge disappears any other way (broken, blasted, swallowed, crumbled): `cancelled`.
   * - A swallowable cell appears: holes nearby look again.
   */
  onBlockChange(q, y, r, prev, next) {
    if (this._writing) return; // a hole's own move, merger or last flash: update keeps the books itself
    if (next === BLOCK.HAWKING_SEED && this.holes.size > 0) this._seedNear(q, y, r);
    if (next === BLOCK.BLACK_HOLE && prev !== BLOCK.BLACK_HOLE) {
      this._arming.delete(holeKey(q, y, r));
      this._add(q, y, r, PHASE.FLASH, prev === BLOCK.COLLAPSAR_CHARGE);
    } else if (prev === BLOCK.BLACK_HOLE && next !== BLOCK.BLACK_HOLE) {
      const key = holeKey(q, y, r);
      const h = this.holes.get(key);
      const wasInert = this._inert.has(key);
      if (this.remove(q, y, r) && h) this._event('collapsed', h);
      else if (wasInert) this._event('collapsed', this._centreOf(q, y, r));
    } else {
      if (prev === BLOCK.COLLAPSAR_CHARGE && next !== BLOCK.COLLAPSAR_CHARGE) {
        const key = holeKey(q, y, r);
        const a = this._arming.get(key);
        if (a) {
          this._arming.delete(key);
          this._event('cancelled', a);
        }
      }
      if (canSwallow(next) && this.holes.size > 0) this._reopen(q, y, r); // new food: holes nearby look again
    }
  }

  /**
   * Replace the tracked set with every BLACK_HOLE cell recorded in `edits` (World.edits: chunk key → Map(localIndex → id)),
   * all as full vortices (no flash: an old save's holes, or a reload during FLASH or IMPLODE, §2.3). Arming charges and
   * pending events are forgotten: a reload during ARM leaves a dormant charge.
   * @param {Map<string, Map<number, number>>} edits
   */
  loadFromEdits(edits) {
    this.clear();
    forEachEditedCell(edits, BLOCK.BLACK_HOLE, (q, y, r) => this.add(q, y, r));
  }

  /**
   * Set off the Collapsar Charge at (q, y, r) (§2.2): it starts arming, and update() turns the cell into a BLACK_HOLE
   * BLACK_HOLE_ARM_S later. Refused while black holes are off, when the cell is unloaded or holds no charge, and (quietly:
   * an igniter refires every 0.5 s) when it is already arming.
   * @param {number} q
   * @param {number} y
   * @param {number} r
   * @param {ActivateWorld} world
   * @returns {ActivateResult}
   */
  activate(q, y, r, world) {
    const at = `(${q}, ${y}, ${r})`;
    if (!this.enabled) return { ok: false, message: 'black holes are off — turn them on with `blackholes on`' };
    if (!world.isLoaded(q, r)) return { ok: false, message: `cell ${at} is not loaded` };
    if (world.getBlock(q, y, r) !== BLOCK.COLLAPSAR_CHARGE) return { ok: false, message: `there is no collapsar charge at ${at}` };
    const key = holeKey(q, y, r);
    if (this._arming.has(key)) return { ok: false, quiet: true, message: `the charge at ${at} is already collapsing` };
    const [cx, cz] = hexToWorld(q, r);
    /** @type {ArmingCharge} */
    const a = { key, q, y, r, cx, cy: y + 0.5, cz, age: 0, seed: holeSeed(q, y, r) };
    this._arming.set(key, a);
    this._event('arm', a);
    return { ok: true, message: `the collapsar charge at ${at} is collapsing` };
  }

  /**
   * Hand main every pending event, oldest first, and forget them.
   * @param {BlackHoleEvent[]} [out]
   * @returns {BlackHoleEvent[]} out
   */
  drainEvents(out = []) {
    for (const e of this._events) out.push(e);
    this._events.length = 0;
    return out;
  }

  /**
   * Queue an event for main: the cell and centre, the hole's mass and size when it has them, and `extra` (a merger's
   * `lost` tonnes, a `radiate`'s `what` and `n`, a `charged`'s `ratio`).
   * @param {BlackHoleEvent['type']} type
   * @param {*} h
   * @param {Object} [extra]
   */
  _event(type, h, extra) {
    if (this._events.length >= MAX_PENDING_EVENTS) this._events.shift();
    /** @type {*} */
    const e = { type, q: h.q, y: h.y, r: h.r, cx: h.cx, cy: h.cy, cz: h.cz };
    if (h.mass !== undefined) {
      e.mass = h.mass;
      e.size = h.size;
    }
    if (extra) Object.assign(e, extra);
    this._events.push(e);
  }

  /**
   * Work out a hole's size and radii from its mass and charge (§109.2).
   * @param {BlackHole} h
   */
  _resize(h) {
    h.size = holeSize(h.mass);
    const m = h.mass / M0;
    h.rh = shadowRadius(h.size, m > 0 ? h.charge / m : 0);
    h.rb = bondiRadius(h.size);
    h.rp = reachRadius(h.size);
    const re = tidalRadius(h.size, MIN_COHESION);
    if (re !== h.re) {
      const end = eatCount(re);
      if (end > h.eatEnd) h.offset = 0; // it reaches farther: cells it passed over may now be within their tidal radius
      h.re = re;
      h.eatEnd = end;
    }
  }

  /**
   * The hole swallowed `n` of `what` (a block id, or a holeMemory code: a being, an item): it gains their mass and
   * remembers them. A Hawking Seed charges it instead (feedSeed). Update calls this for every cell eaten; main for
   * every being and loose item (§109.7).
   * @param {BlackHole} h
   * @param {number} what
   * @param {number} [n]
   * @param {number} [massT] the mass of all of them, when it is not massOfWhat(what) · n
   */
  feed(h, what, n = 1, massT) {
    if (!h || !(n > 0) || h.phase === PHASE.EVAPORATE) return;
    h.memory.record(what, this._when, n);
    if (what === BLOCK.HAWKING_SEED) {
      this.feedSeed(h, n);
      return;
    }
    const m = Number.isFinite(massT) ? /** @type {number} */ (massT) : massOfWhat(what) * n;
    if (m > 0) {
      h.mass += m;
      this._resize(h);
    }
  }

  /**
   * `n` Hawking Seeds fell in: the hole takes their charge (HAWKING_SEED_CHARGE each) and its horizon shrinks
   * (`charged`). At charge ≥ mass (in seed masses) it is extremal: the horizon lets go and the hole starts to radiate
   * itself away (`unbound`; phase EVAPORATE).
   * @param {BlackHole} h
   * @param {number} [n]
   * @returns {boolean} true when the hole is now evaporating
   */
  feedSeed(h, n = 1) {
    if (!h || h.phase === PHASE.EVAPORATE) return false;
    h.charge += HAWKING_SEED_CHARGE * n;
    this.stateVersion++;
    const m = h.mass / M0;
    const ratio = m > 0 ? Math.min(1, h.charge / m) : 1;
    this._resize(h);
    this._event('charged', h, { ratio });
    if (ratio < 1) return false;
    h.phase = PHASE.EVAPORATE;
    h.s = 0;
    h.due = false;
    h.priority.length = 0;
    h.evap = {
      t: 0, tau: evaporationTime(h.mass), mass0: h.mass, size0: h.size, rp0: h.rp,
      out: h.memory.returns(this._when), given: 0,
    };
    this._event('unbound', h);
    return true;
  }

  /** A Hawking Seed appeared at (q, y, r): every vortex whose tides reach it swallows it before anything else. */
  _seedNear(q, y, r) {
    const [x, z] = hexToWorld(q, r);
    for (const h of this.holes.values()) {
      if (h.phase !== PHASE.VORTEX) continue;
      if (Math.hypot(x - h.cx, y + 0.5 - h.cy, z - h.cz) <= tidalRadius(h.size, cohesionOf(BLOCK.HAWKING_SEED)) + 0.75) h.priority.push([q, y, r]);
    }
  }

  /**
   * What main saves of the holes (§109.8): [q, y, r, mass (tonnes, to 0.1), charge, memory…] for every hole that is
   * no longer a plain seed-mass hole. An evaporating hole is saved as it was when it was unbound.
   * @returns {Array<Array<number|number[]>>}
   */
  exportHoles() {
    const out = [];
    for (const h of this.holes.values()) {
      const mass = h.evap ? h.evap.mass0 : h.mass;
      if (mass === M0 && h.charge === 0 && h.memory.size === 0) continue;
      out.push([h.q, h.y, h.r, Math.round(mass * 10) / 10, h.charge, h.memory.export()]);
    }
    return out;
  }

  /**
   * Give the tracked holes their saved masses, charges and memories (after loadFromEdits). Rows without a tracked hole
   * in that cell, or malformed, are skipped. A hole saved past its extremal limit unbinds again at once.
   * @param {*} rows exportHoles()
   * @returns {number} how many rows were applied
   */
  importHoles(rows) {
    if (!Array.isArray(rows)) return 0;
    let n = 0;
    for (const row of rows) {
      if (!Array.isArray(row) || row.length < 4) continue;
      const [q, y, r, mass, charge, memory] = row;
      if (!Number.isInteger(q) || !Number.isInteger(y) || !Number.isInteger(r)) continue;
      const h = this.holes.get(holeKey(q, y, r));
      if (!h || !(mass > 0) || !Number.isFinite(mass)) continue;
      h.mass = mass;
      h.charge = Number.isFinite(charge) && charge > 0 ? charge : 0;
      h.memory = HoleMemory.from(memory);
      this._resize(h);
      if (h.charge >= h.mass / M0) {
        h.charge = Math.max(0, h.mass / M0 - HAWKING_SEED_CHARGE);
        this.feedSeed(h, 1);
      }
      n++;
    }
    return n;
  }

  /**
   * The tracked hole whose centre is nearest (x, y, z), within `range` (m), or null.
   * @param {number} x @param {number} y @param {number} z
   * @param {number} [range]
   * @returns {BlackHole|null}
   */
  nearest(x, y, z, range = Infinity) {
    let best = null;
    let bestD = range * range;
    for (const h of this.holes.values()) {
      const d2 = (h.cx - x) ** 2 + (h.cy - y) ** 2 + (h.cz - z) ** 2;
      if (d2 <= bestD) {
        bestD = d2;
        best = h;
      }
    }
    return best;
  }

  /** The centre of cell (q, y, r) as an event source. */
  _centreOf(q, y, r) {
    const [cx, cz] = hexToWorld(q, r);
    return { q, y, r, cx, cy: y + 0.5, cz };
  }

  /**
   * The flow of the medium at a point, in m/s (§109.1, holeField.js): the sum over the holes, each within its reach, of
   * - FLASH: the blast's outflow inside the fireball (addBlast);
   * - IMPLODE: the inflow and swirl of the mass assembled so far (size × s²: the flow rises with s);
   * - VORTEX: the inflow and swirl of its size (addFlow);
   * - EVAPORATE: the inflow and swirl of the mass it still has, and the wind its light drives outward (windSpeed).
   * Nothing while black holes are switched off. A body in the flow is carried by it: main adds it to the velocity the
   * body heads for (pullAt), a loose item and another hole are dragged toward it.
   * @param {number} x
   * @param {number} y
   * @param {number} z
   * @param {[number, number, number]} [out]
   * @param {BlackHole|null} [except] a hole whose own flow is left out (the flow another hole sits in)
   * @returns {[number, number, number]}
   */
  flowAt(x, y, z, out = [0, 0, 0], except = null) {
    out[0] = 0;
    out[1] = 0;
    out[2] = 0;
    if (!this.enabled) return out;
    for (const h of this.holes.values()) {
      if (h === except) continue;
      if (h.phase === PHASE.FLASH) {
        addBlast(out, h.s, h.cx, h.cy, h.cz, x, y, z);
        continue;
      }
      const R = h.evap ? h.evap.rp0 : h.rp;
      const dx = x - h.cx;
      const dz = z - h.cz;
      if (dx > R || dx < -R || dz > R || dz < -R) continue;
      const size = h.phase === PHASE.IMPLODE ? h.size * h.s * h.s : h.size;
      if (size > 0) addFlow(out, size, h.cx, h.cy, h.cz, x, y, z);
      if (h.evap) {
        const dy = y - h.cy;
        const r = Math.hypot(dx, dy, dz);
        const w = r > 1e-6 ? windSpeed(h.evap.size0, hawkingFraction(h.evap.t / h.evap.tau), r, R) / r : 0;
        out[0] += dx * w;
        out[1] += dy * w;
        out[2] += dz * w;
      }
    }
    return out;
  }

  /**
   * The flow as physics.js takes it: a pull in m/s², flowAt × GROUND_ACCEL. stepPlayer moves the velocity a body heads
   * for by pull / GROUND_ACCEL (§12), so a body in the flow is carried at exactly the flow's speed, on top of its own.
   * @param {number} x
   * @param {number} y
   * @param {number} z
   * @param {[number, number, number]} [out]
   * @returns {[number, number, number]}
   */
  pullAt(x, y, z, out = [0, 0, 0]) {
    this.flowAt(x, y, z, out);
    out[0] *= GROUND_ACCEL;
    out[1] *= GROUND_ACCEL;
    out[2] *= GROUND_ACCEL;
    return out;
  }

  /**
   * The vortex whose shadow the body has reached (it has been swallowed): the nearest point of the body's cylinder is
   * within the hole's `rh` of its centre (or the body overlaps the hole's cell). Null while switched off; a forming or an evaporating hole
   * swallows nothing.
   * @param {PlayerState & { radius?: number, height?: number }} p
   * @returns {BlackHole|null}
   */
  swallowing(p) {
    if (!this.enabled) return null;
    const radius = p.radius > 0 ? p.radius : PLAYER_WIDTH / 2;
    const height = p.height > 0 ? p.height : PLAYER_HEIGHT;
    for (const h of this.holes.values()) {
      if (h.phase !== PHASE.VORTEX) continue;
      const dy = h.cy < p.y ? p.y - h.cy : h.cy > p.y + height ? h.cy - (p.y + height) : 0;
      if (dy >= h.rh) continue;
      const dh = Math.max(0, Math.hypot(p.x - h.cx, p.z - h.cz) - radius);
      if (dh * dh + dy * dy < h.rh * h.rh || playerIntersectsBlock(p, h.q, h.y, h.r)) return h;
    }
    return null;
  }

  /**
   * swallowing() for a point (a loose item): the vortex whose horizon holds (x, y, z), or null.
   * @param {number} x @param {number} y @param {number} z
   * @returns {BlackHole|null}
   */
  swallowingPoint(x, y, z) {
    if (!this.enabled) return null;
    for (const h of this.holes.values()) {
      if (h.phase !== PHASE.VORTEX) continue;
      const r = Math.max(h.rh, 0.5);
      if ((h.cx - x) ** 2 + (h.cy - y) ** 2 + (h.cz - z) ** 2 < r * r) return h;
    }
    return null;
  }

  /**
   * How far (x, y, z) is outside every hole's flow: the least of (distance − reach) over the tracked holes
   * (Infinity without holes; negative inside a reach). Returns early once below `stopBelow`.
   */
  clearance(x, y, z, stopBelow = -Infinity) {
    let best = Infinity;
    for (const h of this.holes.values()) {
      const c = Math.hypot(h.cx - x, h.cy - y, h.cz - z) - h.rp;
      if (c < best) {
        best = c;
        if (c < stopBelow) break;
      }
    }
    return best;
  }

  /**
   * Distance from (x, y, z) to the nearest tracked hole centre (Infinity without holes). Returns early, with that
   * smaller distance, as soon as a hole closer than `stopBelow` turns up.
   */
  nearestDistance(x, y, z, stopBelow = 0) {
    const stopSq = stopBelow > 0 ? stopBelow * stopBelow : 0;
    let best = Infinity;
    for (const h of this.holes.values()) {
      const dx = h.cx - x;
      const dy = h.cy - y;
      const dz = h.cz - z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < best) {
        best = d2;
        if (d2 < stopSq) break;
      }
    }
    return Math.sqrt(best);
  }

  /**
   * Where a swallowed player comes back. Columns are tried over the hex rings 0..BLACK_HOLE_RESPAWN_RINGS around the
   * world spawn's column, nearest ring first, and the first place to stand whose body middle (feet + PLAYER_HEIGHT / 2)
   * is outside the reach of every tracked hole's flow wins (clearance ≥ 0). There the pull is zero and no eat ball reaches the
   * floor, so no hole can reach a player standing there. A loaded column is read live, so edits count (ground a hole
   * ate, a house built over spawn): searching upward from its natural ground (worldgen surface + 1, which for spawn's own
   * column is findSpawn's height), the feet go on the first solid cell with AIR for the body — inside a house over spawn,
   * never on its roof or on a platform or canopy high above. An unloaded column is judged from worldgen (dry land:
   * surface height ≥ SEA_LEVEL, feet at height + 1) and skipped when it has recorded edits.
   * If nothing is out of reach, the candidate farthest from every hole wins; with no candidate at all, `spawn`.
   * @param {[number, number, number]} spawn World.findSpawn() (world feet position)
   * @param {RespawnWorld} world
   * @returns {[number, number, number]} world feet position
   */
  respawnPoint(spawn, world) {
    const [q0, r0] = worldToHex(spawn[0], spawn[2]);
    /** @type {[number, number, number]|null} */
    let best = null;
    let bestD = -Infinity;
    for (let i = 0; i < RESPAWN_OFFSETS.length; i += 2) {
      const q = q0 + RESPAWN_OFFSETS[i];
      const r = r0 + RESPAWN_OFFSETS[i + 1];
      let y = null;
      const h = world.surfaceHeight(q, r);
      if (world.isLoaded(q, r)) {
        y = standingFrom(world.getBlock, q, r, h + 1);
      } else if (!world.hasEdits(q, r)) {
        if (h >= SEA_LEVEL && h + 1 + PLAYER_HEIGHT <= WORLD_HEIGHT) y = h + 1;
      }
      if (y === null) continue;
      const [x, z] = hexToWorld(q, r);
      const d = this.clearance(x, y + PLAYER_HEIGHT / 2, z, bestD);
      if (d >= 0) return [x, y, z];
      if (d > bestD) {
        bestD = d;
        best = [x, y, z];
      }
    }
    return best ?? spawn;
  }


  /**
   * One frame of black holes (does nothing while switched off or for dt ≤ 0):
   * 1. Forming holes age by dt; each phase boundary crossed queues its event (`implode`, `formed`). Shock rings age.
   * 2. Arming charges age; one that reaches BLACK_HOLE_ARM_S becomes a hole: `world.place(q, y, r, BLACK_HOLE, lazy)`,
   *    only if the cell still holds the charge (else `cancelled`) — non-lazily for the first 2 such writes of this call,
   *    lazily for the rest (a fuse setting off 20 charges in one tick must not re-mesh 80 chunks in one frame; the
   *    charge copy hides the delay). The write's onBlockChange adds the hole at FLASH (`flash`) with the arming's age.
   *    An arming charge in an unloaded column waits at the end of ARM until its chunk loads.
   * 3. §109.6: evaporating holes radiate (`radiate` events give the memory back; `evaporated` at the end, the cell AIR).
   * 4. §109.4–5: the vortices in loaded columns pull on each other, move from cell to cell (a cell in the way
   *    is swallowed) and merge when their horizons touch (`merged`).
   * 5. Eating, IMPLODE and VORTEX holes, in rounds (CONTRACTS §29): a shared clock starts a round every
   *    BLACK_HOLE_EAT_INTERVAL_S (one per call at most, however long the frame), and each hole then owes one visit
   *    (`due`; owed visits never pile up). A due hole swallows its nearest swallowable cells — eatsPerRound(size) of
   *    them, three times as many while it implodes — at most BLACK_HOLE_MAX_EATS_PER_FRAME across all holes, and only
   *    while this call's eats dirty no more than max(BLACK_HOLE_MAX_EAT_CHUNKS_PER_FRAME, chunks already dirtied by
   *    this call) distinct chunks: World.update re-meshes each of them at once, and the first eat always goes. A hole
   *    held back by a limit stays due, and the first one held back starts the next call, so crowds in different chunks
   *    take turns. A due hole in an unloaded column, or whose search is exhausted, is skipped and stays due: frozen
   *    until its chunk loads, it moves, or a cell inside its ball changes (onBlockChange reopens the search). A search
   *    that finds nothing spends the hole's visit for the round. A Hawking Seed inside a vortex's reach is swallowed
   *    first, whatever the round. Every cell eaten adds its mass and is remembered (feed).
   * @param {number} dt
   * @param {BlackHoleWorld} world
   * @returns {EatRecord[]} the cells swallowed this call (old ids, with the eating hole's centre)
   */
  update(dt, world) {
    /** @type {EatRecord[]} */
    const eaten = [];
    if (!(dt > 0) || !this.enabled) return eaten;
    const ps = this._ps;
    for (const h of this.holes.values()) {
      if (h.age === Infinity || h.phase === PHASE.EVAPORATE) continue;
      const before = h.phase;
      h.age += dt;
      phaseAt(h.age, ps);
      h.phase = ps[0];
      h.s = ps[1];
      for (let p = before + 1; p <= h.phase; p++) this._event(p === PHASE.IMPLODE ? 'implode' : p === PHASE.VORTEX ? 'formed' : 'flash', h);
    }
    if (this._bursts.length > 0) {
      let w = 0;
      for (const b of this._bursts) {
        b.age += dt;
        if (b.age < BLACK_HOLE_BURST_S) this._bursts[w++] = b;
      }
      this._bursts.length = w;
    }
    if (this._arming.size > 0) this._arm(dt, world);
    if (this.holes.size === 0) return eaten;
    this._evaporate(dt, world);
    if (this.motion) this._move(dt, world, eaten);
    const n = this.holes.size;
    if (n === 0) return eaten;
    this._clock -= dt;
    if (this._clock <= 0) {
      this._clock += BLACK_HOLE_EAT_INTERVAL_S;
      if (this._clock <= 0) this._clock = BLACK_HOLE_EAT_INTERVAL_S;
      for (const h of this.holes.values()) h.due = h.phase === PHASE.VORTEX || h.phase === PHASE.IMPLODE;
    }
    const list = Array.from(this.holes.values());
    const start = this._cursor % n;
    const dirtied = this._eatChunks;
    dirtied.length = 0;
    for (const e of eaten) addEatChunks(dirtied, e.q, e.r); // cells a moving hole swallowed in step 4
    // Hawking Seeds first (a seed placed within a vortex's reach): whatever the round, never held back.
    for (const h of list) {
      if (h.priority.length === 0) continue;
      const cells = h.priority.splice(0);
      if (h.phase !== PHASE.VORTEX) continue;
      for (const [q, y, r] of cells) {
        if (h.phase !== PHASE.VORTEX) break;
        if (!world.isLoaded(q, r) || world.getBlock(q, y, r) !== BLOCK.HAWKING_SEED) continue;
        if (!world.setBlock(q, y, r, BLOCK.AIR)) continue;
        eaten.push({ q, y, r, id: BLOCK.HAWKING_SEED, cx: h.cx, cy: h.cy, cz: h.cz });
        addEatChunks(dirtied, q, r);
        this.feed(h, BLOCK.HAWKING_SEED, 1);
      }
    }
    let nextStart = -1; // the first due hole a limit held back
    for (let i = 0; i < n; i++) {
      const h = list[(start + i) % n];
      if (!h.due || h.offset >= h.eatEnd || !world.isLoaded(h.q, h.r)) continue;
      let want = eatsPerRound(h.size) * (h.phase === PHASE.IMPLODE ? 3 : 1);
      let held = false;
      while (want > 0 && h.phase !== PHASE.EVAPORATE) {
        if (eaten.length >= BLACK_HOLE_MAX_EATS_PER_FRAME) {
          held = true;
          break;
        }
        const cell = this._nextCell(h, world);
        if (cell === null) break;
        if (eaten.length > 0) {
          const tried = this._tryChunks;
          tried.length = 0;
          for (const c of dirtied) tried.push(c);
          // Chunks this call already dirtied are re-meshed anyway, so more eats inside them cost no extra mesh.
          if (addEatChunks(tried, cell[0], cell[2]).length > Math.max(BLACK_HOLE_MAX_EAT_CHUNKS_PER_FRAME, dirtied.length)) {
            held = true;
            break;
          }
        }
        const [q, y, r, id] = cell;
        // setBlock fires onBlockChange with next = AIR, which reopens nothing: h.offset stays on this (now empty) cell.
        if (world.setBlock(q, y, r, BLOCK.AIR)) {
          eaten.push({ q, y, r, id, cx: h.cx, cy: h.cy, cz: h.cz });
          addEatChunks(dirtied, q, r);
          this.feed(h, id, 1);
        } else {
          h.offset++; // a cell the world will not give up: look past it
        }
        want--;
      }
      if (held) {
        if (nextStart < 0) nextStart = (start + i) % n;
        continue;
      }
      h.due = false;
    }
    this._cursor = nextStart >= 0 ? nextStart : (start + 1) % n;
    return eaten;
  }

  /**
   * update step 3 (§109.6): an unbound hole radiates itself away along Hawking's curve. Its mass is mass0 ·
   * hawkingFraction(t / tau); what it remembers comes back out in step with the mass it has shed (`radiate`: the last
   * in is the first out); at the end the cell is AIR again and a blue-white shock ring is left (`evaporated`).
   */
  _evaporate(dt, world) {
    for (const h of Array.from(this.holes.values())) {
      const ev = h.evap;
      if (!ev) continue;
      ev.t += dt;
      const u = Math.min(1, ev.t / ev.tau);
      const f = hawkingFraction(u);
      h.s = u;
      h.mass = ev.mass0 * f;
      this._resize(h);
      const shed = u >= 1 ? ev.out.length : Math.floor((1 - f) * (ev.out.length + 1));
      while (ev.given < Math.min(shed, ev.out.length)) {
        const row = ev.out[ev.given++];
        this._event('radiate', h, { what: row.what, n: row.n });
      }
      if (u < 1) continue;
      this._bursts.push({ cx: h.cx, cy: h.cy, cz: h.cz, age: 0, size: holeSize(ev.mass0), kind: BURST_HAWKING });
      this._event('evaporated', h, { mass: ev.mass0, size: holeSize(ev.mass0) });
      this._take(h, world);
    }
  }

  /** Remove hole `h` and its cell from the world without the `collapsed` event (a merger, the end of an evaporation). */
  _take(h, world) {
    this._writing = true;
    try {
      if (world.isLoaded(h.q, h.r) && world.getBlock(h.q, h.y, h.r) === BLOCK.BLACK_HOLE) world.setBlock(h.q, h.y, h.r, BLOCK.AIR);
    } finally {
      this._writing = false;
    }
    this.remove(h.q, h.y, h.r);
    this.stateVersion++;
  }

  /**
   * update step 4 (§109.4–5): the vortices in loaded columns move. A hole has inertia (a velocity `u`), and in one step:
   * - gravity: each of a pair within twice the larger reach accelerates toward the other at Γ·m/(d² + ε²) (m the other's mass
   *   in seed masses: the lighter one moves more), and the pair's relative motion takes the gravitational-wave reaction
   *   (holeField.radiationReaction), shared out by mass;
   * - drag: its velocity closes on the flow of the OTHER holes where it sits (flowAt) at the rate BLACK_HOLE_DRAG — it
   *   accretes the medium and the medium's momentum, so another hole's swirl sweeps it into orbit — and, with nothing
   *   near, on rest;
   * - no wander: a hole of 100,000 t is not jostled by the medium (its thermal speed is nothing), and the world's
   *   gravity does not move it either, so a hole with no other hole in range stays exactly where it formed;
   * - a hole whose centre has left its cell moves its BLACK_HOLE there: the cell in the way is swallowed (an EatRecord,
   *   mass and memory), the old cell is AIR. A cell it cannot swallow (water, bedrock, the aquifer, a Rune Block), an
   *   unloaded column, the world's floor or ceiling turn it back (its velocity reversed and halved);
   * - two vortices whose shadows touch merge into the heavier (ties: the older): the masses add, less mergerLoss; the
   *   charges and the memories add; the centre and the velocity are the pair's centre of mass and its momentum.
   */
  _move(dt, world, eaten) {
    /** @type {BlackHole[]} */
    const live = [];
    for (const h of this.holes.values()) {
      if (h.phase === PHASE.VORTEX && world.isLoaded(h.q, h.r)) live.push(h);
    }
    if (live.length === 0) return;
    const step = Math.min(dt, 0.1);
    const soft2 = BLACK_HOLE_SOFT * BLACK_HOLE_SOFT;
    const rr = this._rr;
    for (let i = 0; i < live.length; i++) {
      const a = live[i];
      for (let j = i + 1; j < live.length; j++) {
        const b = live[j];
        const dx = b.cx - a.cx;
        const dy = b.cy - a.cy;
        const dz = b.cz - a.cz;
        const range = 2 * Math.max(a.rp, b.rp);
        if (Math.abs(dx) > range || Math.abs(dz) > range) continue;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (!(d2 < range * range) || d2 < 1e-12) continue;
        const ma = a.mass / M0;
        const mb = b.mass / M0;
        const M = ma + mb;
        const inv = (HOLE_GM / Math.pow(d2 + soft2, 1.5)) * step;
        a.ux += dx * inv * mb;
        a.uy += dy * inv * mb;
        a.uz += dz * inv * mb;
        b.ux -= dx * inv * ma;
        b.uy -= dy * inv * ma;
        b.uz -= dz * inv * ma;
        radiationReaction(rr, ma, mb, dx, dy, dz, b.ux - a.ux, b.uy - a.uy, b.uz - a.uz);
        const sb = (ma / M) * step;
        const sa = (mb / M) * step;
        b.ux += rr[0] * sb;
        b.uy += rr[1] * sb;
        b.uz += rr[2] * sb;
        a.ux -= rr[0] * sa;
        a.uy -= rr[1] * sa;
        a.uz -= rr[2] * sa;
      }
    }
    const kd = 1 - Math.exp(-BLACK_HOLE_DRAG * step);
    const fl = this._fl;
    for (const h of live) {
      if (live.length > 1 || this.holes.size > 1) this.flowAt(h.cx, h.cy, h.cz, fl, h);
      else fl[0] = fl[1] = fl[2] = 0;
      h.ux += (fl[0] - h.ux) * kd;
      h.uy += (fl[1] - h.uy) * kd;
      h.uz += (fl[2] - h.uz) * kd;
      const u = Math.hypot(h.ux, h.uy, h.uz);
      if (u < HOLE_REST_SPEED && fl[0] === 0 && fl[1] === 0 && fl[2] === 0) {
        h.ux = h.uy = h.uz = 0; // at rest: it stays in its cell
        continue;
      }
      if (u > BLACK_HOLE_MAX_SPEED) {
        const k = BLACK_HOLE_MAX_SPEED / u;
        h.ux *= k;
        h.uy *= k;
        h.uz *= k;
      }
      this._moveTo(h, h.cx + h.ux * step, h.cy + h.uy * step, h.cz + h.uz * step, world, eaten);
    }
    // mergers: shadows touching
    for (let i = 0; i < live.length; i++) {
      const a = live[i];
      if (!this.holes.has(a.key)) continue;
      for (let j = i + 1; j < live.length; j++) {
        const b = live[j];
        if (!this.holes.has(b.key) || !this.holes.has(a.key)) continue;
        const d = Math.hypot(b.cx - a.cx, b.cy - a.cy, b.cz - a.cz);
        if (d < Math.max(a.rh + b.rh, 0.5)) this._merge(a.mass >= b.mass ? a : b, a.mass >= b.mass ? b : a, world);
      }
    }
  }

  /** Move hole `h`'s centre to (x, y, z), taking its BLACK_HOLE into the new cell when it leaves the old one. */
  _moveTo(h, x, y, z, world, eaten) {
    const [q, r] = worldToHex(x, z);
    const cy = Math.floor(y);
    if (q === h.q && r === h.r && cy === h.y) {
      h.cx = x;
      h.cy = y;
      h.cz = z;
      return true;
    }
    /** @type {number} */
    let id = BLOCK.BEDROCK;
    const ok = cy >= 2 && cy <= WORLD_HEIGHT - 3 && world.isLoaded(q, r)
      && ((id = world.getBlock(q, cy, r)) === BLOCK.AIR || canSwallow(id));
    if (!ok) {
      // turned back: it bounces off what it cannot swallow, losing half its speed
      h.ux *= -0.5;
      h.uy *= -0.5;
      h.uz *= -0.5;
      return false;
    }
    this._writing = true;
    let placed;
    try {
      placed = world.place ? world.place(q, cy, r, BLOCK.BLACK_HOLE, true) : world.setBlock(q, cy, r, BLOCK.BLACK_HOLE);
      if (placed) world.setBlock(h.q, h.y, h.r, BLOCK.AIR);
    } finally {
      this._writing = false;
    }
    if (!placed) return false;
    this.holes.delete(h.key);
    h.q = q;
    h.y = cy;
    h.r = r;
    h.key = holeKey(q, cy, r);
    h.cx = x;
    h.cy = y;
    h.cz = z;
    h.offset = 0;
    this._inert.delete(h.key);
    this.holes.set(h.key, h);
    if (id !== BLOCK.AIR) {
      eaten.push({ q, y: cy, r, id, cx: x, cy: y, cz: z });
      this.feed(h, id, 1);
    }
    return true;
  }

  /** The heavier hole `a` swallows `b` (§109.5). */
  _merge(a, b, world) {
    const m1 = a.mass;
    const m2 = b.mass;
    const M = m1 + m2;
    const lost = M * mergerLoss(m1, m2);
    a.cx = (a.cx * m1 + b.cx * m2) / M;
    a.cy = (a.cy * m1 + b.cy * m2) / M;
    a.cz = (a.cz * m1 + b.cz * m2) / M;
    a.ux = (a.ux * m1 + b.ux * m2) / M;
    a.uy = (a.uy * m1 + b.uy * m2) / M;
    a.uz = (a.uz * m1 + b.uz * m2) / M;
    a.mass = M - lost;
    a.charge += b.charge;
    a.memory.absorb(b.memory);
    a.offset = 0;
    this._take(b, world);
    this._resize(a);
    this._bursts.push({ cx: a.cx, cy: a.cy, cz: a.cz, age: 0, size: a.size, kind: BURST_MERGE });
    this._event('merged', a, { lost, with: m2 });
    // the merged hole may already be extremal (two charged holes)
    if (a.charge >= a.mass / M0 && a.charge > 0) {
      a.charge -= HAWKING_SEED_CHARGE;
      this.feedSeed(a, 1);
    }
  }

  /** update step 2: age the arming charges and turn those whose ARM is over into holes. */
  _arm(dt, world) {
    let eager = 0;
    for (const a of Array.from(this._arming.values())) { // a copy: the writes below change the map
      a.age += dt;
      if (a.age + AGE_EPS < T_FLASH) continue;
      if (!world.isLoaded(a.q, a.r)) {
        a.age = T_FLASH; // frozen at the end of ARM until the chunk loads
        continue;
      }
      this._arming.delete(a.key);
      if (world.getBlock(a.q, a.y, a.r) !== BLOCK.COLLAPSAR_CHARGE) {
        this._event('cancelled', a);
        continue;
      }
      const lazy = eager >= 2;
      const ok = world.place ? world.place(a.q, a.y, a.r, BLOCK.BLACK_HOLE, lazy) : world.setBlock(a.q, a.y, a.r, BLOCK.BLACK_HOLE);
      if (!ok) {
        this._event('cancelled', a);
        continue;
      }
      if (!lazy) eager++;
      // The write's onBlockChange added the hole at FLASH; a world not wired to onBlockChange gets it here.
      if (!this.holes.has(a.key) && !this._inert.has(a.key)) this._add(a.q, a.y, a.r, PHASE.FLASH, true);
      const h = this.holes.get(a.key);
      if (h && h.phase === PHASE.FLASH) {
        h.age = Math.max(T_FLASH, Math.min(a.age, T_IMPLODE - AGE_EPS * 2)); // its overshoot of ARM counts toward FLASH
        h.s = phaseAt(h.age, this._ps)[1];
      }
    }
  }

  /**
   * The scene light (§2.3, §109): the brightest of — a hole in FLASH, warm white BLACK_HOLE_FLASH_COLOR, intensity
   * BLACK_HOLE_FLASH_INTENSITY · (1 − u)²; a shock ring, 700 · (1 − s)² (a merger's warm, an evaporation's blue-white);
   * an evaporating hole, blue-white, 45 · (1/f² − 1) up to 420 (it brightens as it shrinks). Intensity 0 when nothing
   * shines. Main passes the brighter of this and explosions.flash to fallingRenderer.setFlash (one shared light).
   * @param {{ x: number, y: number, z: number, intensity: number, color?: number }} [out]
   */
  flash(out = { x: 0, y: 0, z: 0, intensity: 0, color: BLACK_HOLE_FLASH_COLOR }) {
    out.intensity = 0;
    out.color = BLACK_HOLE_FLASH_COLOR;
    for (const h of this.holes.values()) {
      let v = 0;
      let color = BLACK_HOLE_FLASH_COLOR;
      if (h.phase === PHASE.FLASH) {
        const k = 1 - h.s;
        v = BLACK_HOLE_FLASH_INTENSITY * k * k;
      } else if (h.evap) {
        const f = hawkingFraction(h.s);
        v = Math.min(EVAPORATE_GLOW_MAX, EVAPORATE_GLOW * (1 / Math.max(1e-3, f * f) - 1));
        color = BURST_COLOR_HAWKING;
      }
      if (v <= out.intensity) continue;
      out.intensity = v;
      out.color = color;
      out.x = h.cx;
      out.y = h.cy;
      out.z = h.cz;
    }
    for (const b of this._bursts) {
      const k = 1 - b.age / BLACK_HOLE_BURST_S;
      const v = BURST_INTENSITY * k * k;
      if (v <= out.intensity) continue;
      out.intensity = v;
      out.color = b.kind === BURST_HAWKING ? BURST_COLOR_HAWKING : BURST_COLOR_MERGE;
      out.x = b.cx;
      out.y = b.cy;
      out.z = b.cz;
    }
    return out;
  }

  /**
   * Camera effects at the eye (§2.4.6, §109), summed by main with its own:
   * - fov: the IMPLODE pinch −BLACK_HOLE_PINCH_DEG·(1 − d/24)·sin(π·s) (the strongest one), plus the stretch
   *   +BLACK_HOLE_STRETCH_DEG·(1 − d/r_B)² inside the Bondi radius r_B of a VORTEX (the strongest; not while off);
   * - sx, sy, sz: a shake, the strongest of — the explosion's (0.14 m, fading over FLASH), the implosion's (0.05 m), a
   *   merger's ring-down (0.09 m at 13 Hz, dying away over the shock ring) — at 9 Hz, falling off over 24 units.
   * @param {number} x
   * @param {number} y
   * @param {number} z
   * @param {{ fov: number, sx: number, sy: number, sz: number }} [out]
   */
  cameraFx(x, y, z, out = { fov: 0, sx: 0, sy: 0, sz: 0 }) {
    let pinch = 0;
    let amp = 0;
    let shakeAge = 0;
    let hz = SHAKE_HZ;
    let stretch = 0;
    for (const h of this.holes.values()) {
      const d = Math.hypot(h.cx - x, h.cy - y, h.cz - z);
      if (h.phase === PHASE.IMPLODE || h.phase === PHASE.FLASH) {
        if (!(d < BLACK_HOLE_PINCH_RANGE)) continue;
        const k = 1 - d / BLACK_HOLE_PINCH_RANGE;
        let a = SHAKE_M * k;
        if (h.phase === PHASE.IMPLODE) {
          const p = -BLACK_HOLE_PINCH_DEG * k * Math.sin(Math.PI * h.s);
          if (p < pinch) pinch = p;
        } else {
          a = EXPLODE_SHAKE_M * k * (1 - h.s);
        }
        if (a > amp) {
          amp = a;
          shakeAge = h.age;
          hz = SHAKE_HZ;
        }
      } else if (h.phase === PHASE.VORTEX && this.enabled && d < h.rb) {
        const k = 1 - d / h.rb;
        stretch = Math.max(stretch, BLACK_HOLE_STRETCH_DEG * k * k);
      }
    }
    for (const b of this._bursts) {
      const d = Math.hypot(b.cx - x, b.cy - y, b.cz - z);
      if (!(d < BLACK_HOLE_PINCH_RANGE)) continue;
      const k = 1 - b.age / BLACK_HOLE_BURST_S;
      const a = RING_SHAKE_M * (1 - d / BLACK_HOLE_PINCH_RANGE) * k * k;
      if (a > amp) {
        amp = a;
        shakeAge = b.age;
        hz = RING_HZ;
      }
    }
    out.fov = pinch + stretch;
    const w = 2 * Math.PI * hz * shakeAge;
    out.sx = amp * Math.sin(w);
    out.sy = amp * 0.6 * Math.sin(w * 1.37 + 1.1);
    out.sz = amp * Math.cos(w * 0.83 + 0.4);
    return out;
  }

  /**
   * What vortexRenderer draws (§2.4 budget), nearest first: every tracked hole, every arming charge (phase ARM), every
   * shock ring (§109: phase BURST, `s` its progress, `seed` its kind) and
   * every inert hole (strength 0.2, a VORTEX) whose centre is within `range` of the eye, at most `maxCores`; the
   * nearest `maxFull` get `full = true` (disk, shell and lensed band). Tracked holes have strength 1, or 0.2 while
   * switched off. Inert holes are rescanned only when the inert set changes or the eye moves 8 units (a cached list).
   * §109: every view has a `size` (the horizon against a seed-mass hole's: the hole's size, less what its charge takes
   * off) and a `charge` (charge / mass, 0..1); an evaporating hole is phase EVAPORATE with `s` its progress.
   * The view objects are pooled: they stay valid until the next call.
   * @param {number} x
   * @param {number} y
   * @param {number} z
   * @param {number} range
   * @param {number} maxFull
   * @param {number} maxCores
   * @param {VortexView[]} [out]
   * @returns {VortexView[]} out
   */
  vortexViews(x, y, z, range, maxFull, maxCores, out = []) {
    const r2 = range * range;
    const cands = this._cands;
    let n = 0;
    const take = (d2, kind, src) => {
      let c = cands[n];
      if (c === undefined) cands[n] = c = { d2: 0, kind: 0, src: null };
      c.d2 = d2;
      c.kind = kind;
      c.src = src;
      n++;
    };
    for (const h of this.holes.values()) {
      const d2 = (h.cx - x) ** 2 + (h.cy - y) ** 2 + (h.cz - z) ** 2;
      if (d2 <= r2) take(d2, 0, h);
    }
    for (const a of this._arming.values()) {
      const d2 = (a.cx - x) ** 2 + (a.cy - y) ** 2 + (a.cz - z) ** 2;
      if (d2 <= r2) take(d2, 1, a);
    }
    for (const b of this._bursts) {
      const d2 = (b.cx - x) ** 2 + (b.cy - y) ** 2 + (b.cz - z) ** 2;
      if (d2 <= r2) take(d2, 3, b);
    }
    if (this._inert.size > 0) {
      for (const row of this._inertNear(x, y, z, range, maxCores)) {
        const d2 = (row[0] - x) ** 2 + (row[1] - y) ** 2 + (row[2] - z) ** 2;
        if (d2 <= r2) take(d2, 2, row);
      }
    }
    const order = this._order;
    order.length = n;
    for (let i = 0; i < n; i++) order[i] = cands[i];
    order.sort((a, b) => a.d2 - b.d2);
    const m = Math.max(0, Math.min(n, Math.floor(maxCores)));
    out.length = m;
    const weak = this.enabled ? 1 : WEAK;
    for (let i = 0; i < m; i++) {
      const c = order[i];
      let v = this._viewPool[i];
      if (v === undefined) {
        v = { cx: 0, cy: 0, cz: 0, phase: 0, s: 0, strength: 0, seed: 0, age: 0, full: false, size: 1, charge: 0 };
        this._viewPool[i] = v;
      }
      v.size = 1;
      v.charge = 0;
      if (c.kind === 3) {
        const b = c.src;
        v.cx = b.cx;
        v.cy = b.cy;
        v.cz = b.cz;
        v.phase = PHASE.BURST;
        v.s = Math.min(1, b.age / BLACK_HOLE_BURST_S);
        v.strength = 1;
        v.seed = b.kind;
        v.age = b.age;
        v.size = b.size;
      } else if (c.kind === 2) {
        const row = c.src;
        v.cx = row[0];
        v.cy = row[1];
        v.cz = row[2];
        v.phase = PHASE.VORTEX;
        v.s = 1;
        v.strength = WEAK;
        v.seed = row[3];
        v.age = Infinity;
      } else {
        const h = c.src;
        v.cx = h.cx;
        v.cy = h.cy;
        v.cz = h.cz;
        v.seed = h.seed;
        v.age = h.age;
        if (c.kind === 1) {
          v.phase = PHASE.ARM;
          v.s = Math.min(1, h.age / BLACK_HOLE_ARM_S);
          v.strength = 1;
        } else {
          v.phase = h.phase;
          v.s = h.s;
          v.strength = weak;
          v.size = h.rh / SHADOW_1;
          v.charge = h.mass > 0 ? Math.min(1, (h.charge * M0) / h.mass) : 0;
          if (h.evap) v.size = Math.max(v.size, 0.02);
        }
      }
      v.full = i < maxFull;
      out[i] = v;
    }
    for (let i = 0; i < n; i++) cands[i].src = null;
    order.length = 0;
    return out;
  }

  /**
   * Inert holes near the eye, nearest first (at most `max`), as [cx, cy, cz, seed] rows: the cached list, rebuilt when
   * the inert set changed, the range changed or the eye moved INERT_RESCAN_MOVE units since it was built. The list
   * covers range + INERT_RESCAN_MOVE, so nothing within range is missed between rescans.
   */
  _inertNear(x, y, z, range, max) {
    const c = this._inertCache;
    const moved = Math.hypot(x - c.x, y - c.y, z - c.z);
    if (c.version === this._inertVersion && c.range === range && moved < INERT_RESCAN_MOVE) return c.rows;
    const reach = range + INERT_RESCAN_MOVE;
    /** @type {[number, number[]][]} */
    const found = [];
    for (const [q, iy, r] of this._inert.values()) {
      const [cx, cz] = hexToWorld(q, r);
      const cy = iy + 0.5;
      const d2 = (cx - x) ** 2 + (cy - y) ** 2 + (cz - z) ** 2;
      if (d2 <= reach * reach) found.push([d2, [cx, cy, cz, holeSeed(q, iy, r)]]);
    }
    found.sort((a, b) => a[0] - b[0]);
    if (found.length > max) found.length = Math.max(0, Math.floor(max));
    c.rows = found.map((f) => f[1]);
    c.version = this._inertVersion;
    c.range = range;
    c.x = x;
    c.y = y;
    c.z = z;
    return c.rows;
  }

  /**
   * The charge copy (§2.3, §109), for holes made from a charge (`fromCharge`): a COLLAPSAR_CHARGE block at the cell
   * centre that swells as the explosion starts (scale 1 + 0.8·u over the first 12 % of FLASH, u its progress through
   * them) and is then gone inside the fireball. A setblock hole has none.
   * @param {RenderPush} push
   */
  renderItems(push) {
    for (const h of this.holes.values()) {
      if (!h.fromCharge || h.phase !== PHASE.FLASH || h.s >= 0.12) continue;
      const scale = Math.max(MIN_COPY_SCALE, 1 + 0.8 * (h.s / 0.12));
      push(BLOCK.COLLAPSAR_CHARGE, h.cx, h.cy, h.cz, 0, 0, 0, scale);
    }
  }

  /** `blackholes status`: 'black holes on · 3 active (1 forming), 0 inert'. Arming charges count as active and forming. */
  status() {
    let forming = this._arming.size;
    for (const h of this.holes.values()) if (h.phase !== PHASE.VORTEX) forming++;
    const active = this.holes.size + this._arming.size;
    return `black holes ${this.enabled ? 'on' : 'off'} · ${active} active${forming > 0 ? ` (${forming} forming)` : ''}, ${this._inert.size} inert`;
  }

  /**
   * `blackholes list`: the `n` nearest holes, arming charges and inert holes to (x, y, z), nearest first, as
   * '(3, 20, -4) · vortex · 104 kt · 12 m' (phases: arming, exploding, imploding, vortex, evaporating, inert; a
   * tracked hole also shows its mass).
   * @param {number} x
   * @param {number} y
   * @param {number} z
   * @param {number} [n]
   * @returns {string[]}
   */
  list(x, y, z, n = 8) {
    /** @type {[number, string][]} */
    const rows = [];
    const row = (q, iy, r, cx, cy, cz, what) => {
      const d = Math.hypot(cx - x, cy - y, cz - z);
      rows.push([d, `(${q}, ${iy}, ${r}) · ${what} · ${Math.round(d)} m`]);
    };
    for (const h of this.holes.values()) row(h.q, h.y, h.r, h.cx, h.cy, h.cz, `${PHASE_NAMES[h.phase]} · ${massText(h.mass)}`);
    for (const a of this._arming.values()) row(a.q, a.y, a.r, a.cx, a.cy, a.cz, PHASE_NAMES[PHASE.ARM]);
    for (const [q, iy, r] of this._inert.values()) {
      const [cx, cz] = hexToWorld(q, r);
      row(q, iy, r, cx, iy + 0.5, cz, 'inert');
    }
    rows.sort((a, b) => a[0] - b[0]);
    return rows.slice(0, Math.max(0, Math.floor(n))).map((r) => r[1]);
  }

  /**
   * Nearest loaded cell of `h` that it can swallow and that is inside the tidal radius of its own material (§109.3:
   * sand is torn loose from farther than stone), resuming from h.offset (cells before it were empty, protected or
   * still holding).
   * @returns {[number, number, number, number]|null} [q, y, r, id]
   */
  _nextCell(h, world) {
    const tide = 2 * HOLE_GM * h.size;
    for (; h.offset < h.eatEnd; h.offset++) {
      const [dq, dy, dr] = EAT_OFFSETS[h.offset];
      const q = h.q + dq;
      const y = h.y + dy;
      const r = h.r + dr;
      if (!world.isLoaded(q, r)) return null; // wait for the chunk rather than skipping past it
      const id = world.getBlock(q, y, r);
      // within the tidal radius of its own material: d³·κ ≤ 2ΓM (holeField.tidalRadius, without the cube root)
      if (canSwallow(id) && EAT_D3[h.offset] * cohesionOf(id) <= tide) return [q, y, r, id];
    }
    return null;
  }

  /** A cell changed: every hole whose ball contains it restarts its nearest-first search. */
  _reopen(q, y, r) {
    for (const h of this.holes.values()) {
      const R = Math.ceil(h.re);
      if (Math.abs(y - h.y) > R) continue;
      if (hexDistance(h.q, h.r, q, r) > R) continue;
      h.offset = 0;
    }
  }
}
