// Caelancraft — World: chunk streaming, block edits and mesh orchestration.
// See src/CONTRACTS.md §9 and §9.1. Pure except for the `performance.now` clock (Date.now fallback),
// which is only used as the default `now` option; tests inject `now: () => 0`.
//
// Cells are hexagonal prisms addressed by axial (q, r) + y; chunks are 16×16 in (q, r). Because the chunk
// lattice is itself a regular hex lattice in world space, streaming uses HEX distance in chunk coordinates:
// the loaded region is a hexagon of chunks around the player, and a chunk is meshed once its six
// hex-adjacent chunks exist (the mesher's halo only ever reads those).
//
// findSpawn is bounded to SPAWN_MAX_RINGS rings and update() keeps walking the ring in count-only
// mode after the budget trips so pendingGen/pendingMesh describe the whole ring (both accepted by §9).
//
// v0.8 (block physics, CONTRACTS §9.2): every edit remembers the cell's ORIGINAL (generated) id in `origins`, and a
// write that puts a cell back to its origin deletes the edit, so drained water and refilled holes cost nothing in the
// save; `editCount` is a running count. `setBlock(…, lazy = true)` (physics, black holes, explosions) marks chunks
// dirty *lazily*: update() re-meshes those nearest-first under LAZY_MESH_BUDGET_MS instead of all at once;
// `lazy = 'coalesce'` (a big crumble) also waits LAZY_COALESCE_UPDATES calls between two re-meshes of a chunk.
//
// v0.9 (docs/DESIGN-survival.md §8.3, §2.5, §3.1): `new World({ …, gen })` picks the generator version (`world.gen`; 2
// adds the survival resources), `columnAt(q, r)` hands the climate its column, and `findSurvivalSpawn()` is findSpawn's
// spiral restricted to green land (PLAINS / FOREST), cached per world.
//
// Light (CONTRACTS §62): `world.light` is the LightEngine (light.js). Every generated chunk is lit as it is registered
// (its own blocks plus its loaded neighbours; light reaching meshed neighbours re-meshes them lazily); every successful
// setBlock / loaded importEdits pair is noted and the whole batch is re-lit at the start of the next update(), before
// anything is meshed, so a re-mesh always sees light that matches its blocks. The chunks the edit itself dirties follow
// the write's lazy flag; chunks dirtied only by the light it moved are re-meshed lazily (nearest first).
//
// Bricks (CONTRACTS §93): `world.bricks` is the BrickGrid of every brick; setBrick stores one and re-derives the SHADOW of
// the hex cells it touches (BRICK_SHADOW / BRICK_FILL / BRICK_GAP written straight into the chunk, never recorded as edits),
// so every system that reads the hex world sees brickwork as solid. A generated chunk gets its shadows from the bricks;
// setBlock and importEdits never write over BRICK_SHADOW or BRICK_FILL. A BRICK_GAP (§93.9) is brickwork with ONE open
// space left in the cell: water may be written into it (the cell then holds the water, the bricks stay in its cover bits),
// and AIR written into such a cell stores the gap again. onCoverChange(q, y, r) says a cell's brick pieces changed (main
// wakes the water round it: a face it crosses may have opened or closed). update() meshes the brick chunks whose centre lies in a meshed hex chunk
// (onBrickMesh / onBrickUnload), and every hex re-mesh dirties the brick chunks round it so bricks follow the light.
import {
  CHUNK_SIZE, WORLD_HEIGHT, CHUNK_VOLUME, SEA_LEVEL, RENDER_DISTANCE, DATA_RADIUS_EXTRA,
  UNLOAD_RADIUS_EXTRA, BUILD_BUDGET_MS, MAX_BUILDS_PER_UPDATE, LAZY_MESH_BUDGET_MS, LAZY_COALESCE_UPDATES, GEN_LATEST,
  PLANT_NEAR_M, PLANT_FAR_M, PLANT_LOD_SLACK_M, PLANT_LOD_BUDGET_MS, PORTAL_VIEW_CHUNKS,
} from './config.js';
import { chunkKey, parseChunkKey, localIndex, indexToLocal } from './coords.js';
import { HEX_DIRS, HEX_ROW_SPACING, hexLength, hexNormSq, hexToWorld, worldToHex } from './hex.js';
import { BLOCK, BIOME, UNLOADED, isSolid, isOpaque, isBrickShadow, isWater, isLiquid as isLiquidId } from './blocks.js';
import {
  BrickGrid, BRICK_CHUNK_I, BRICK_CHUNK_N, BRICK_DEPTH, hexesOfBrick, bricksOfHex, fullPieceMask, brickChunksOfHexChunk,
  brickIndexToLocal, worldToBrick, holdsWater,
} from './bricks.js';
import { buildBrickMesh } from './brickmesher.js';
import { Chunk } from './chunk.js';
import { createWorldGen } from './worldgen.js';
import { buildChunkMesh, buildChunkPlants } from './mesher.js';
import { PLANT_LOD_NEAR, PLANT_LOD_FAR, PLANT_LOD_CARD } from './plantKit.js';
import { LightEngine } from './light.js';
import { normalizeSeed } from './noise.js';

/** @typedef {import('./types.js').BlockId} BlockId */
/** @typedef {import('./types.js').ChunkKey} ChunkKey */
/** @typedef {import('./types.js').Vec3} Vec3 */
/** @typedef {import('./types.js').WorldGen} WorldGen */
/** @typedef {import('./types.js').EditsJSON} EditsJSON */
/** @typedef {import('./types.js').ChunkMeshData} ChunkMeshData */
/** @typedef {import('./types.js').ChunkPlantData} ChunkPlantData */

/**
 * @typedef {Object} WorldOptions
 * @property {string|number} [seed]
 * @property {number} [renderDistance]   default RENDER_DISTANCE, clamped 1..16
 * @property {EditsJSON} [edits]         saved edits to merge before any chunk is generated
 * @property {WorldGen} [worldGen]       injected generator (tests); default createWorldGen(seed, { gen })
 * @property {number} [gen]              generator version (§8.3): 1 (default, today's land) .. GEN_LATEST; anything else is 1.
 *                                       With an injected worldGen it defaults to that generator's own `gen` (or 1).
 * @property {() => number} [now]        millisecond clock; default performance.now / Date.now
 * @property {Object<string, number[]>} [bricks]  saved bricks (BrickGrid.export, §93.8), loaded before any chunk is generated
 * @property {boolean} [mesh]  false: a headless world (the multiplayer server, DESIGN-multiplayer §2) that never builds a
 *   mesh; it streams with updateCentres
 */

/**
 * The column the climate samples (docs/DESIGN-survival.md §3.1).
 * @typedef {{ height: number, biome: number, temperature: number }} ColumnSample
 */

/**
 * @typedef {Object} UpdateResult
 * @property {number} generated   chunks generated this call
 * @property {number} meshed      chunk meshes built this call (including edit re-meshes)
 * @property {number} unloaded    chunks removed this call
 * @property {number} pendingGen  ring entries still without a chunk
 * @property {number} pendingMesh ring entries within renderDistance still missing or dirty
 */

const MIN_RENDER_DISTANCE = 1;
const MAX_RENDER_DISTANCE = 16;

/** findSpawn spiral: step in cells and the maximum ring searched before falling back. */
const SPAWN_STEP = 4;
const SPAWN_MAX_RINGS = 128; // 512 cells in every direction

// Numeric chunk id used for the allocation-free lookup index. cq, cr are shifted into
// [0, 2^21) and packed into one double (exact up to 2^53). Chunks beyond ±2^20 (16.7 million
// cells) are far outside float-precision playability anyway.
const ID_OFFSET = 1 << 20;
const ID_SPAN = 1 << 21;

/** @returns {number} unique numeric id for chunk (cq, cr) */
function packId(cq, cr) {
  return (cq + ID_OFFSET) * ID_SPAN + (cr + ID_OFFSET);
}

/** @returns {number} squared world distance from (px, pz) to the centre cell of `chunk` (lazy re-mesh order) */
function chunkDistSq(chunk, px, pz) {
  const [cx, cz] = hexToWorld(chunk.cq * CHUNK_SIZE + CHUNK_SIZE / 2, chunk.cr * CHUNK_SIZE + CHUNK_SIZE / 2);
  return (cx - px) * (cx - px) + (cz - pz) * (cz - pz);
}

/**
 * §105: the distance (m, in the ground plane) from (px, pz) to the nearest point of chunk (cq, cr) — the parallelogram
 * its cells' hexagons fill, 0 inside it.
 * @param {number} cq @param {number} cr @param {number} px @param {number} pz
 * @returns {number}
 */
export function chunkNearestDistance(cq, cr, px, pz) {
  // the corners of the parallelogram: the outer edges of the cells (half a cell beyond the corner cells' centres)
  const q0 = cq * CHUNK_SIZE - 0.5;
  const r0 = cr * CHUNK_SIZE - 0.5;
  const x0 = q0 + r0 * 0.5;
  const z0 = r0 * HEX_ROW_SPACING;
  const ex = CHUNK_SIZE; // along q: (16, 0)
  const rx = CHUNK_SIZE * 0.5; // along r: (8, 16·√3/2)
  const rz = CHUNK_SIZE * HEX_ROW_SPACING;
  const dx = px - x0;
  const dz = pz - z0;
  const b = dz / rz;
  const a = (dx - b * rx) / ex;
  if (a >= 0 && a <= 1 && b >= 0 && b <= 1) return 0;
  // the nearest of the four edges
  const seg = (ax, az, bx, bz) => {
    const vx = bx - ax;
    const vz = bz - az;
    const t = Math.max(0, Math.min(1, ((dx - ax) * vx + (dz - az) * vz) / (vx * vx + vz * vz)));
    return Math.hypot(dx - ax - vx * t, dz - az - vz * t);
  };
  return Math.min(seg(0, 0, ex, 0), seg(rx, rz, ex + rx, rz), seg(0, 0, rx, rz), seg(ex, 0, ex + rx, rz));
}

/** @returns {() => number} millisecond clock */
function defaultClock() {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return () => performance.now();
  }
  return () => Date.now();
}

/** @returns {number} render distance clamped to the allowed range (non-finite → default) */
function clampRenderDistance(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return RENDER_DISTANCE;
  return Math.max(MIN_RENDER_DISTANCE, Math.min(MAX_RENDER_DISTANCE, Math.floor(n)));
}

/** @returns {boolean} true iff `v` is an integer in [lo, hi] */
function isIntIn(v, lo, hi) {
  return Number.isInteger(v) && v >= lo && v <= hi;
}

/** @returns {number} a generator version: an integer 1..GEN_LATEST (anything that is not an integer ≥ 1 is 1) */
function normalizeGen(gen) {
  return Number.isInteger(gen) && gen >= 1 ? Math.min(gen, GEN_LATEST) : 1;
}

/** @returns {boolean} the column is green land a survivor can wake on (§2.5): PLAINS or FOREST, at least SEA_LEVEL + 2 */
function isSurvivalSpawnColumn(col) {
  return col.height >= SEA_LEVEL + 2 && (col.biome === BIOME.PLAINS || col.biome === BIOME.FOREST);
}

/** @returns {boolean} the column is a findSpawn column: at least SEA_LEVEL + 2 and not OCEAN / BEACH */
function isSpawnColumn(col) {
  return col.height >= SEA_LEVEL + 2 && col.biome !== BIOME.OCEAN && col.biome !== BIOME.BEACH;
}

export class World {
  /** @param {WorldOptions} [opts] */
  constructor(opts = {}) {
    /** @type {number} normalised uint32 */
    this.seed = normalizeSeed(opts.seed ?? opts.worldGen?.seed);
    /** @type {number} */
    this.renderDistance = clampRenderDistance(opts.renderDistance ?? RENDER_DISTANCE);
    /** @type {number} generator version (1 = today's land, 2 = with the survival resources); saved as `gen` when ≥ 2 */
    this.gen = normalizeGen(opts.gen ?? /** @type {{ gen?: number }} */ (opts.worldGen ?? {}).gen);
    /** @type {WorldGen} */
    this.worldGen = opts.worldGen ?? createWorldGen(this.seed, { gen: this.gen });
    /** @type {Vec3|null} findSurvivalSpawn's cached answer */
    this._survivalSpawn = null;
    /** @type {Map<ChunkKey, Chunk>} */
    this.chunks = new Map();
    /** @type {Map<ChunkKey, Map<number, BlockId>>} inner key = localIndex */
    this.edits = new Map();
    /**
     * The id each edited cell had before its first edit (worldgen's id), same keys as `edits` — absent for edits
     * imported into a chunk that has not been generated yet (filled in by _generate). A write back to the origin
     * deletes both entries.
     * @type {Map<ChunkKey, Map<number, BlockId>>}
     */
    this.origins = new Map();
    /** running number of entries across `edits` (O(1) editCount) */
    this._editCount = 0;
    /** incremented on every successful setBlock (autosave uses it) */
    this.editVersion = 0;

    /**
     * A chunk's mesh — or, after a change of its plants' level of detail (§105.5), a `plantsOnly` mesh of its kit models
     * alone, which replaces just those (renderer.setChunkMesh does both).
     * @type {(key: ChunkKey, cq: number, cr: number, meshData: ChunkMeshData|ChunkPlantData) => void}
     */
    this.onChunkMesh = (_key, _cq, _cr, _meshData) => {};
    /** @type {(key: ChunkKey) => void} */
    this.onChunkUnload = (_key) => {};
    /**
     * Assignable hook, called synchronously from setBlock (only) after a successful change, once the edit is
     * recorded and the chunks are marked dirty. Not fired by importEdits or by applying saved edits on generation.
     * @type {(q: number, y: number, r: number, prev: BlockId, next: BlockId) => void}
     */
    this.onBlockChange = (_q, _y, _r, _prev, _next) => {};
    /**
     * Assignable hook, called at the end of _generate (inside update()) once the new chunk is registered and its
     * saved edits are applied. Block physics re-queues the updates parked on this chunk and re-seeds its edited cells.
     * @type {(cq: number, cr: number) => void}
     */
    this.onChunkGenerated = (_cq, _cr) => {};

    /** @type {() => number} */
    this._now = typeof opts.now === 'function' ? opts.now : defaultClock();
    /** false: a headless world (the multiplayer server) — no meshes are ever built */
    this.meshing = opts.mesh !== false;

    /** @type {Map<number, Chunk>} packId → Chunk; mirrors `chunks` for string-free lookups */
    this._byId = new Map();
    /** getBlock single-entry cache (physics/raycast hit the same chunk repeatedly). */
    /** @type {Chunk|null} */
    this._lastChunk = null;
    this._lastCq = NaN;
    this._lastCr = NaN;

    /** @type {Chunk[]} scratch list of lazily dirty chunks for update() step 2 */
    this._lazyScratch = [];
    /** @type {Chunk[]} scratch list of chunks whose plants want another level of detail (update() step 2b, §105) */
    this._lodScratch = [];
    /** the player's position at the last update() (§105: each chunk's plants are meshed for it); NaN before the first */
    this._px = NaN;
    this._pz = NaN;
    /** update() calls so far (a 'coalesce' chunk's wait, §9.2) */
    this._updateCalls = 0;

    /** Per-cell sky and block light of every loaded chunk (§62). */
    this.light = new LightEngine(this);
    /**
     * How the chunks re-lit by the pending edits are dirtied: 'coalesce' while every pending write was a 'coalesce' one,
     * otherwise lazily (null: nothing pending).
     * @type {true|'coalesce'|null}
     */
    this._lightLazy = null;

    /** RING_OFFSETS as parallel typed arrays, sorted nearest-first (see _computeRing). */
    this._ringDq = new Int16Array(0);
    this._ringDr = new Int16Array(0);
    this._ringDist = new Uint8Array(0);
    this._computeRing();
    /**
     * §110.3: the chunks [cq, cr] the world is ALSO kept loaded and meshed round (setAnchors) — the far mouths of the
     * wormholes being looked into — and the small disc walked round each (nearest first: dq, dr, hex distance).
     * @type {number[][]}
     */
    this._anchors = [];
    /** @type {number[][]} */
    this._anchorRing = [];
    for (let r = -PORTAL_VIEW_CHUNKS - 1; r <= PORTAL_VIEW_CHUNKS + 1; r++) {
      for (let q = -PORTAL_VIEW_CHUNKS - 1; q <= PORTAL_VIEW_CHUNKS + 1; q++) {
        if (hexLength(q, r) <= PORTAL_VIEW_CHUNKS + 1) this._anchorRing.push([q, r, hexLength(q, r)]);
      }
    }
    this._anchorRing.sort((a, b) => hexNormSq(a[0], a[1]) - hexNormSq(b[0], b[1]) || a[1] - b[1] || a[0] - b[0]);

    /**
     * Block id at cell (q, y, r); AIR when y is out of range or the chunk is not loaded.
     * ARROW PROPERTY: safe to pass around detached. Never allocates.
     * @type {(q: number, y: number, r: number) => BlockId}
     */
    this.getBlock = (q, y, r) => {
      y = Math.floor(y);
      if (!(y >= 0 && y < WORLD_HEIGHT)) return BLOCK.AIR; // also rejects NaN
      q = Math.floor(q);
      r = Math.floor(r);
      const cq = Math.floor(q / CHUNK_SIZE);
      const cr = Math.floor(r / CHUNK_SIZE);
      let chunk;
      if (cq === this._lastCq && cr === this._lastCr) {
        chunk = this._lastChunk;
      } else {
        chunk = this._byId.get(packId(cq, cr));
        if (chunk === undefined) return BLOCK.AIR;
        this._lastChunk = chunk;
        this._lastCq = cq;
        this._lastCr = cr;
      }
      const lq = q - cq * CHUNK_SIZE;
      const lr = r - cr * CHUNK_SIZE;
      return chunk.blocks[(lq * CHUNK_SIZE + lr) * WORLD_HEIGHT + y];
    };

    /**
     * Loaded chunk at chunk coordinates or null. ARROW PROPERTY (handed to the mesher).
     * @type {(cq: number, cr: number) => Chunk|null}
     */
    this.getChunkData = (cq, cr) => this._byId.get(packId(cq, cr)) ?? null;

    /** §93: every brick of the world. */
    this.bricks = new BrickGrid();
    /** @type {string[]} what loading the saved bricks repaired */
    this.brickWarnings = [];
    /** @type {(key: string, ci: number, cn: number, meshData: ChunkMeshData) => void} */
    this.onBrickMesh = (_key, _ci, _cn, _meshData) => {};
    /** @type {(key: string) => void} */
    this.onBrickUnload = (_key) => {};
    /** §93.9: the brick pieces over hex cell (q, y, r) changed (fired after the cell's own onBlockChange, if any). */
    this.onCoverChange = (_q, _y, _r) => {};
    /** The brick mesher's view of the world (built once). */
    this._brickCtx = {
      getBrick: this.bricks.getBlock,
      getHex: this.getBlock,
      lightAt: (q, y, r) => this.light.get(q, y, r),
    };

    if (opts.edits) {
      this.importEdits(opts.edits);
      this.editVersion = 0; // restoring a save is not a new edit
    }
    if (opts.bricks) {
      this.brickWarnings = this.bricks.load(opts.bricks);
    }
  }

  // -------------------------------------------------------------------------------------------
  // bricks (§93)

  /** @returns {number} the brick at world position (x, y, z): its material, AIR when none */
  getBrickAt(x, y, z) {
    if (!Number.isFinite(x + y + z)) return BLOCK.AIR;
    const [i, n] = worldToBrick(x, z);
    return this.bricks.getBlock(i, Math.floor(y), n);
  }

  /**
   * Why brick (i, y, n) cannot hold a brick now, or null when it can (§93.5): 'height' out of range, 'brick' one is there,
   * 'unloaded' a hex it touches is not loaded, 'blocked' a hex it touches holds anything but AIR, a liquid or brickwork.
   * @returns {null|'height'|'brick'|'unloaded'|'blocked'}
   */
  brickBlocker(i, y, n) {
    if (!Number.isInteger(i) || !Number.isInteger(n) || !(y >= 0 && y < WORLD_HEIGHT) || !Number.isInteger(y)) return 'height';
    if (this.bricks.getBlock(i, y, n) !== BLOCK.AIR) return 'brick';
    for (const [q, r] of hexesOfBrick(i, n)) {
      const id = this.peekBlock(q, y, r);
      if (id === UNLOADED) return 'unloaded';
      if (id === BLOCK.AIR || isBrickShadow(id)) continue;
      if (this.isLiquidCell(id)) continue;
      return 'blocked';
    }
    return null;
  }

  /** @returns {boolean} a liquid hex (a brick may displace it) */
  /**
   * A cell the multiplayer server says changed: in a loaded chunk set at once (setBlock: the hook fires, the chunk
   * re-meshes); in one not generated here yet kept as an edit that chunk applies when it is (importEdits).
   * @returns {boolean} a loaded cell changed
   */
  applyServerCell(q, y, r, id) {
    if (this.setBlock(q, y, r, id)) return true;
    const cq = Math.floor(q / CHUNK_SIZE);
    const cr = Math.floor(r / CHUNK_SIZE);
    if (this._byId.has(packId(cq, cr)) || !(y >= 0 && y < WORLD_HEIGHT)) return false;
    this.importEdits({ [chunkKey(cq, cr)]: [localIndex(q - cq * CHUNK_SIZE, y, r - cr * CHUNK_SIZE), id] });
    return false;
  }

  isLiquidCell(id) {
    return id !== UNLOADED && !isSolid(id) && isLiquidId(id);
  }

  /**
   * Put material `id` at brick (i, y, n), or remove the brick with AIR. Only stores and re-derives the shadows: the
   * caller checks brickBlocker first (§93.5). Bumps editVersion. @returns {boolean} false when nothing changed
   */
  setBrick(i, y, n, id) {
    if (!this.bricks.setBlock(i, y, n, id)) return false;
    this.editVersion++;
    for (const [q, r] of hexesOfBrick(i, n)) this._refreshShadow(q, y, r);
    return true;
  }

  /**
   * §93: the brick pieces of hex (q, y, r): low 4 bits the pieces under a brick, high 4 bits those under an opaque one;
   * 0 for none (or an unloaded chunk).
   * @returns {number}
   */
  coverAt(q, y, r) {
    if (!(y >= 0 && y < WORLD_HEIGHT)) return 0;
    const cq = Math.floor(q / CHUNK_SIZE);
    const cr = Math.floor(r / CHUNK_SIZE);
    const chunk = this._byId.get(packId(cq, cr));
    if (chunk === undefined || chunk.cover === null) return 0;
    return chunk.cover[localIndex(q - cq * CHUNK_SIZE, y, r - cr * CHUNK_SIZE)];
  }

  /**
   * §93.9: what a hex cell of row `r` under bricks holds, from its pieces under a brick (`cover`) and under an opaque one
   * (`opaque`) and what it holds now (`cur`: AIR, a liquid or a shadow): BRICK_FILL when every piece is under an opaque
   * brick; where the rest of it is one open space (bricks.holdsWater) the water it holds, or else BRICK_GAP; BRICK_SHADOW
   * otherwise.
   * @returns {number}
   */
  _shadowFor(cover, opaque, r, cur) {
    if (cover === fullPieceMask(r) && opaque === cover) return BLOCK.BRICK_FILL;
    if (holdsWater(cover, r)) return isWater(cur) ? cur : BLOCK.BRICK_GAP;
    return BLOCK.BRICK_SHADOW;
  }

  /**
   * §93.9: what writing `id` stores in cell `li` of `chunk` (row `r`) that holds `prev` and lies under bricks (or holds a
   * shadow, or is written one): −1 when it may not be written. BRICK_SHADOW and BRICK_FILL take nothing. A gap, or the water
   * standing in one, takes water — and AIR (or the gap itself), which stores the gap again. A solid hex under bricks (only a
   * damaged save) may be taken away and leaves the bricks' shadow. No uncovered cell is written a shadow.
   * @returns {number}
   */
  _underBricks(chunk, li, r, prev, id) {
    const bits = chunk.cover !== null ? chunk.cover[li] : 0;
    if ((bits & 15) === 0 || prev === BLOCK.BRICK_SHADOW || prev === BLOCK.BRICK_FILL) return -1;
    const empty = id === BLOCK.AIR || id === BLOCK.BRICK_GAP;
    if (prev === BLOCK.BRICK_GAP || isWater(prev)) return empty ? BLOCK.BRICK_GAP : isWater(id) ? id : -1;
    return empty ? this._shadowFor(bits & 15, bits >> 4, r, BLOCK.AIR) : -1;
  }

  /**
   * Re-derive the shadow of hex (q, y, r) from the bricks over it (§93.3, §93.9). A cell with no brick piece left that holds
   * a shadow becomes AIR (water standing in it stays); a covered cell holds what `_shadowFor` says. A liquid a brick
   * displaces is recorded as an edit to AIR first, so a reload agrees. A solid hex is never overwritten (bricks are only
   * placed where brickBlocker allows, so that is a damaged save at worst). A change of the cell's pieces alone (the id
   * staying) re-meshes round it; any change of them fires onCoverChange.
   */
  _refreshShadow(q, y, r) {
    const cq = Math.floor(q / CHUNK_SIZE);
    const cr = Math.floor(r / CHUNK_SIZE);
    const chunk = this._byId.get(packId(cq, cr));
    if (chunk === undefined) return; // applied when the chunk is generated
    let cover = 0;
    let opaque = 0;
    for (const [i, n, bit] of bricksOfHex(q, r)) {
      const m = this.bricks.getBlock(i, y, n);
      if (m === BLOCK.AIR) continue;
      cover |= bit;
      if (isOpaque(m)) opaque |= bit;
    }
    const li = localIndex(q - cq * CHUNK_SIZE, y, r - cr * CHUNK_SIZE);
    const bits = cover | (opaque << 4);
    const was = chunk.cover !== null ? chunk.cover[li] : 0;
    if (bits !== was) {
      if (chunk.cover === null) chunk.cover = new Uint8Array(CHUNK_VOLUME);
      chunk.cover[li] = bits;
    }
    const cur = chunk.blocks[li];
    let next;
    if (cover === 0) next = isBrickShadow(cur) ? BLOCK.AIR : cur;
    else if (isSolid(cur) && !isBrickShadow(cur)) next = cur;
    else next = this._shadowFor(cover, opaque, r, cur);
    if (next !== cur) {
      if (cur !== BLOCK.AIR && !isBrickShadow(cur)) this._recordEdit(chunk.key, li, cur, BLOCK.AIR);
      chunk.blocks[li] = next;
      this._markDirtyAround(q, r, false);
      this._noteLight(chunk, li, false);
      this.onBlockChange(q, y, r, cur, next);
    } else if (bits !== was) {
      this._markDirtyAround(q, r, false); // (water standing in it is drawn round the bricks)
    }
    if ((bits & 15) !== (was & 15)) this.onCoverChange(q, y, r);
  }

  /** Write the shadows of every brick over freshly generated `chunk` (before it is lit or registered). */
  _applyBrickShadows(chunk) {
    if (this.bricks.chunks.size === 0) return;
    const q0 = chunk.cq * CHUNK_SIZE;
    const r0 = chunk.cr * CHUNK_SIZE;
    /** @type {Map<number, number>|null} hex local index → cover | opaque << 4 */
    let acc = null;
    for (const [ci, cn] of brickChunksOfHexChunk(chunk.cq, chunk.cr)) {
      const bc = this.bricks.getChunk(ci, cn);
      if (bc === undefined || bc.cells.size === 0) continue;
      for (const bli of bc.cells) {
        const [lx, y, ln] = brickIndexToLocal(bli);
        const opaque = isOpaque(bc.blocks[bli]);
        for (const [q, r, bit] of hexesOfBrick(ci * BRICK_CHUNK_I + lx, cn * BRICK_CHUNK_N + ln)) {
          const lq = q - q0;
          const lr = r - r0;
          if (lq < 0 || lq >= CHUNK_SIZE || lr < 0 || lr >= CHUNK_SIZE) continue;
          const li = localIndex(lq, y, lr);
          if (acc === null) acc = new Map();
          acc.set(li, (acc.get(li) ?? 0) | bit | (opaque ? bit << 4 : 0));
        }
      }
    }
    if (acc === null) return;
    if (chunk.cover === null) chunk.cover = new Uint8Array(CHUNK_VOLUME);
    for (const [li, v] of acc) {
      chunk.cover[li] = v;
      const cur = chunk.blocks[li];
      if (isSolid(cur) && !isBrickShadow(cur)) continue;
      const [, , lr] = indexToLocal(li);
      chunk.blocks[li] = this._shadowFor(v & 15, v >> 4, r0 + lr, cur);
    }
  }

  /** @returns {boolean} the brick chunk's centre lies in a meshed hex chunk (then its bricks are drawn) */
  _brickChunkVisible(bc) {
    const [q, r] = worldToHex(bc.ci * BRICK_CHUNK_I + BRICK_CHUNK_I / 2, (bc.cn * BRICK_CHUNK_N + BRICK_CHUNK_N / 2) * BRICK_DEPTH);
    const chunk = this._byId.get(packId(Math.floor(q / CHUNK_SIZE), Math.floor(r / CHUNK_SIZE)));
    return chunk !== undefined && chunk.meshed;
  }

  /** update()'s brick step: mesh the visible dirty brick chunks, drop the meshes of hidden or emptied ones. @returns {number} meshed */
  _updateBricks() {
    let meshed = 0;
    let emptied = false;
    for (const bc of this.bricks.chunks.values()) {
      if (bc.cells.size === 0) {
        if (bc.meshed) {
          bc.meshed = false;
          this.onBrickUnload(bc.key);
        }
        emptied = true;
        continue;
      }
      if (this._brickChunkVisible(bc)) {
        if (bc.dirty || !bc.meshed) {
          const meshData = buildBrickMesh(bc, this._brickCtx);
          bc.dirty = false;
          bc.meshed = true;
          this.onBrickMesh(bc.key, bc.ci, bc.cn, meshData);
          meshed++;
        }
      } else if (bc.meshed) {
        bc.meshed = false;
        bc.dirty = true;
        this.onBrickUnload(bc.key);
      }
    }
    if (emptied) this.bricks.pruneEmpty();
    return meshed;
  }

  // -------------------------------------------------------------------------------------------
  // queries

  /** @returns {Chunk|undefined} */
  getChunk(cq, cr) {
    return this._byId.get(packId(cq, cr));
  }

  /** @returns {BlockId} block at WORLD position (x, y, z) — convenience over getBlock(worldToHex(x, z)) */
  getBlockAt(x, y, z) {
    if (!Number.isFinite(x + y + z)) return BLOCK.AIR;
    const [q, r] = worldToHex(x, z);
    return this.getBlock(q, Math.floor(y), r);
  }

  /** @returns {boolean} a chunk is loaded under the cell containing world point (wx, wz) */
  hasChunkAt(wx, wz) {
    if (!Number.isFinite(wx + wz)) return false;
    const [q, r] = worldToHex(wx, wz);
    return this.hasChunkAtCell(q, r);
  }

  /** @returns {boolean} a chunk is loaded under cell column (q, r) */
  hasChunkAtCell(q, r) {
    return this._byId.has(packId(Math.floor(q / CHUNK_SIZE), Math.floor(r / CHUNK_SIZE)));
  }

  /** @returns {boolean} chunk under world point (wx, wz) exists, is not dirty and has been meshed */
  isReadyAt(wx, wz) {
    if (!Number.isFinite(wx + wz)) return false;
    const [q, r] = worldToHex(wx, wz);
    return this.isReadyAtCell(q, r);
  }

  /** @returns {boolean} chunk under cell column (q, r) exists, is not dirty and has been meshed */
  isReadyAtCell(q, r) {
    const chunk = this._byId.get(packId(Math.floor(q / CHUNK_SIZE), Math.floor(r / CHUNK_SIZE)));
    return chunk !== undefined && !chunk.dirty && chunk.meshed;
  }

  /**
   * §110.3: keep the world loaded and meshed round these places too (world [x, z] each; an empty list for none): a disc
   * of PORTAL_VIEW_CHUNKS chunks is meshed round each, one more ring is data only. update() builds them after the
   * player's own disc, under the same budget, and spares them from unloading; a place dropped from the list unloads
   * like any chunk far from the player.
   * @param {ReadonlyArray<ArrayLike<number>>} places
   */
  setAnchors(places) {
    const anchors = this._anchors;
    anchors.length = 0;
    for (const p of places) {
      if (!p || !Number.isFinite(p[0] + p[1])) continue;
      const [q, r] = worldToHex(p[0], p[1]);
      const cq = Math.floor(q / CHUNK_SIZE);
      const cr = Math.floor(r / CHUNK_SIZE);
      if (!anchors.some((a) => a[0] === cq && a[1] === cr)) anchors.push([cq, cr]);
    }
  }

  /** @returns {boolean} chunk (cq, cr) is within an anchor's disc (its data ring included) */
  _anchored(cq, cr) {
    const anchors = this._anchors;
    for (let i = 0; i < anchors.length; i++) {
      if (hexLength(cq - anchors[i][0], cr - anchors[i][1]) <= PORTAL_VIEW_CHUNKS + 1) return true;
    }
    return false;
  }

  /**
   * §110.3: can the place round world (wx, wz) be looked at — is its chunk, and every chunk within `rings` of it,
   * loaded and meshed (a chunk dirtied by an edit still shows its last mesh)?
   * @param {number} wx @param {number} wz @param {number} [rings]
   * @returns {boolean}
   */
  viewReadyAt(wx, wz, rings = 1) {
    if (!Number.isFinite(wx + wz)) return false;
    const [q, r] = worldToHex(wx, wz);
    const cq = Math.floor(q / CHUNK_SIZE);
    const cr = Math.floor(r / CHUNK_SIZE);
    for (let dr = -rings; dr <= rings; dr++) {
      for (let dq = -rings; dq <= rings; dq++) {
        if (hexLength(dq, dr) > rings) continue;
        const chunk = this._byId.get(packId(cq + dq, cr + dr));
        if (chunk === undefined || !chunk.meshed) return false;
      }
    }
    return true;
  }

  /** @returns {number} number of loaded chunks */
  get chunkCount() {
    return this.chunks.size;
  }

  /** @returns {number} total recorded edit entries across all chunks (O(1): a running count, CONTRACTS §9.2) */
  get editCount() {
    return this._editCount;
  }

  /**
   * Like getBlock, but a cell in an UNLOADED chunk reads as the `UNLOADED` sentinel (255) instead of AIR; AIR above
   * and below the world. Block physics reads through this so it can tell "empty" from "not there yet".
   * @returns {BlockId|255}
   */
  peekBlock(q, y, r) {
    y = Math.floor(y);
    if (!(y >= 0 && y < WORLD_HEIGHT)) return BLOCK.AIR; // also NaN, like getBlock
    q = Math.floor(q);
    r = Math.floor(r);
    const cq = Math.floor(q / CHUNK_SIZE);
    const cr = Math.floor(r / CHUNK_SIZE);
    const chunk = cq === this._lastCq && cr === this._lastCr ? this._lastChunk : this._byId.get(packId(cq, cr));
    if (chunk === undefined || chunk === null) return UNLOADED;
    return chunk.blocks[((q - cq * CHUNK_SIZE) * CHUNK_SIZE + (r - cr * CHUNK_SIZE)) * WORLD_HEIGHT + y];
  }

  /** @returns {boolean} the cell (any chunk, loaded or not) has a recorded edit */
  hasEdit(q, y, r) {
    if (!(y >= 0 && y < WORLD_HEIGHT)) return false;
    const cq = Math.floor(q / CHUNK_SIZE);
    const cr = Math.floor(r / CHUNK_SIZE);
    const chunkEdits = this.edits.get(chunkKey(cq, cr));
    return chunkEdits !== undefined && chunkEdits.has(localIndex(q - cq * CHUNK_SIZE, y, r - cr * CHUNK_SIZE));
  }

  /**
   * The cell's original (generated) id: its recorded origin when edited, otherwise its current id (UNLOADED when the
   * chunk is not loaded and nothing is recorded). An edited cell whose chunk was never generated reports its edit.
   * @returns {BlockId|255}
   */
  originAt(q, y, r) {
    if (y >= 0 && y < WORLD_HEIGHT) {
      const cq = Math.floor(q / CHUNK_SIZE);
      const cr = Math.floor(r / CHUNK_SIZE);
      const key = chunkKey(cq, cr);
      const li = localIndex(q - cq * CHUNK_SIZE, y, r - cr * CHUNK_SIZE);
      const o = this.origins.get(key)?.get(li);
      if (o !== undefined) return o;
    }
    return this.peekBlock(q, y, r);
  }

  /** @returns {number} chunk.heights of column (q, r) — the generated terrain height — or −1 when not loaded */
  terrainHeightAt(q, r) {
    const cq = Math.floor(q / CHUNK_SIZE);
    const cr = Math.floor(r / CHUNK_SIZE);
    const chunk = this._byId.get(packId(cq, cr));
    if (chunk === undefined) return -1;
    return chunk.heights[(q - cq * CHUNK_SIZE) * CHUNK_SIZE + (r - cr * CHUNK_SIZE)];
  }

  /**
   * Untouched terrain (CONTRACTS §9.2): the chunk is loaded, the cell has no edit, y ≤ the column's generated height
   * and the block is solid. Support searches stop as soon as they touch it.
   * @returns {boolean}
   */
  isNaturalGround(q, y, r) {
    if (!(y >= 0 && y < WORLD_HEIGHT)) return false;
    const cq = Math.floor(q / CHUNK_SIZE);
    const cr = Math.floor(r / CHUNK_SIZE);
    const chunk = this._byId.get(packId(cq, cr));
    if (chunk === undefined) return false;
    const lq = q - cq * CHUNK_SIZE;
    const lr = r - cr * CHUNK_SIZE;
    if (y > chunk.heights[lq * CHUNK_SIZE + lr]) return false;
    const li = (lq * CHUNK_SIZE + lr) * WORLD_HEIGHT + y;
    if (!isSolid(chunk.blocks[li]) || isBrickShadow(chunk.blocks[li])) return false;
    const chunkEdits = this.edits.get(chunk.key);
    return chunkEdits === undefined || !chunkEdits.has(li);
  }

  /** @returns {number} terrain height from worldGen.getColumn (ignores edits) */
  getSurfaceHeight(q, r) {
    return this.worldGen.getColumn(q, r).height;
  }

  /** @returns {number} biome id from worldGen.getColumn */
  getBiome(q, r) {
    return this.worldGen.getColumn(q, r).biome;
  }

  /**
   * The generated column at (q, r) for the climate (DESIGN-survival §3.1): height, biome and the raw temperature noise
   * (−1..1), straight from worldGen.getColumn (edits are ignored). A fresh object each call.
   * @param {number} q
   * @param {number} r
   * @returns {ColumnSample}
   */
  columnAt(q, r) {
    const col = this.worldGen.getColumn(q, r);
    return { height: col.height, biome: col.biome, temperature: col.temperature };
  }

  /**
   * Light at cell (q, y, r) (§62), packed `sky << 4 | block` (light.skyLevel / blockLevel unpack it): FULL_SKY (15, 0)
   * above the world and in unloaded chunks, 0 below it. Pending edits are re-lit first.
   * @returns {number}
   */
  lightAt(q, y, r) {
    this.flushLight();
    return this.light.get(q, y, r);
  }

  /**
   * Re-light every edit since the last call (update() does this first thing). Chunks whose meshes show the change are
   * dirtied: the edited cells' own chunks were already dirtied by the write; any other meshed chunk lazily ('coalesce'
   * when every write of the batch was one).
   */
  flushLight() {
    if (!this.light.hasPending) return;
    const lazy = this._lightLazy ?? true;
    this._lightLazy = null;
    for (const c of this.light.flush()) {
      if (c.meshed) this._markChunkDirty(c, lazy);
    }
  }

  // -------------------------------------------------------------------------------------------
  // edits

  /**
   * Set a block. Records the edit (or deletes it when the cell is back to its origin), bumps editVersion and dirties
   * every LOADED chunk containing the cell or one of its six side neighbours (1–4 chunks) so neighbouring meshes
   * update their culled faces / AO. A `lazy` write (block physics, black holes, explosions) marks those chunks
   * dirty lazily — re-meshed nearest-first under LAZY_MESH_BUDGET_MS by update() — unless they are already dirty
   * non-lazily; a non-lazy write always makes them non-lazy (immediate re-mesh). `lazy = 'coalesce'` is lazy too, and
   * a chunk dirtied by nothing else waits LAZY_COALESCE_UPDATES update() calls since its last mesh (§9.2).
   * @param {number} q
   * @param {number} y
   * @param {number} r
   * @param {number} id
   * @param {boolean|'coalesce'} [lazy=false]
   * @returns {boolean} false if y out of range, id invalid, chunk not loaded, or value unchanged
   */
  setBlock(q, y, r, id, lazy = false) {
    y = Math.floor(y);
    if (!(y >= 0 && y < WORLD_HEIGHT)) return false;
    if (!isIntIn(id, 0, 255)) return false;
    q = Math.floor(q);
    r = Math.floor(r);
    const cq = Math.floor(q / CHUNK_SIZE);
    const cr = Math.floor(r / CHUNK_SIZE);
    const chunk = this._byId.get(packId(cq, cr));
    if (chunk === undefined) return false;
    const lq = q - cq * CHUNK_SIZE;
    const lr = r - cr * CHUNK_SIZE;
    const li = localIndex(lq, y, lr);
    const prev = chunk.blocks[li];
    // §93: brickwork's shadow belongs to the bricks; only setBrick changes it (and no block is written as one). §93.9: a
    // gap takes water, and AIR written where water stood in one stores the gap; the edit says AIR (the gap is derived).
    if ((chunk.cover !== null && (chunk.cover[li] & 15) !== 0) || isBrickShadow(prev) || isBrickShadow(id)) {
      id = this._underBricks(chunk, li, r, prev, id);
      if (id < 0) return false;
    }
    const wasDirty = chunk.dirty;
    if (!chunk.set(lq, y, lr, id)) return false;
    chunk.dirty = wasDirty; // _markDirtyAround decides (lazy or not) for this chunk like for its neighbours

    this._recordEdit(chunk.key, li, isBrickShadow(prev) ? BLOCK.AIR : prev, isBrickShadow(id) ? BLOCK.AIR : id);
    this.editVersion++;
    this._markDirtyAround(q, r, lazy);
    this._noteLight(chunk, li, lazy);
    this.onBlockChange(q, y, r, prev, id);
    return true;
  }

  /**
   * Edit bookkeeping for one changed cell: the first edit of a cell records its origin (`prev`); an edit that returns
   * the cell to its origin is deleted. Keeps `_editCount` exact. An edit without a known origin is never pruned.
   */
  _recordEdit(key, li, prev, id) {
    let chunkEdits = this.edits.get(key);
    if (chunkEdits !== undefined && chunkEdits.has(li)) {
      const chunkOrigins = this.origins.get(key);
      if (chunkOrigins !== undefined && chunkOrigins.get(li) === id) {
        chunkEdits.delete(li);
        chunkOrigins.delete(li);
        this._editCount--;
        if (chunkEdits.size === 0) this.edits.delete(key);
        if (chunkOrigins.size === 0) this.origins.delete(key);
      } else {
        chunkEdits.set(li, id);
      }
      return;
    }
    if (chunkEdits === undefined) {
      chunkEdits = new Map();
      this.edits.set(key, chunkEdits);
    }
    chunkEdits.set(li, id);
    this._editCount++;
    let chunkOrigins = this.origins.get(key);
    if (chunkOrigins === undefined) {
      chunkOrigins = new Map();
      this.origins.set(key, chunkOrigins);
    }
    chunkOrigins.set(li, prev);
  }

  /** @returns {EditsJSON} `{ "cq,cr": [localIndex, id, localIndex, id, ...] }` (fresh arrays) */
  exportEdits() {
    /** @type {EditsJSON} */
    const out = {};
    for (const [key, chunkEdits] of this.edits) {
      if (chunkEdits.size === 0) continue;
      const arr = new Array(chunkEdits.size * 2);
      let i = 0;
      for (const [li, id] of chunkEdits) {
        arr[i++] = li;
        arr[i++] = id;
      }
      out[key] = arr;
    }
    return out;
  }

  /**
   * Merge saved edits (last write wins). Malformed keys / pairs are skipped. For loaded chunks the
   * blocks are applied immediately and the affected chunks (plus border neighbours) marked dirty.
   * @param {EditsJSON|null|undefined} editsJson
   */
  importEdits(editsJson) {
    if (!editsJson || typeof editsJson !== 'object') return;
    for (const rawKey of Object.keys(editsJson)) {
      const arr = editsJson[rawKey];
      if (!Array.isArray(arr)) continue;
      const [cq, cr] = parseChunkKey(rawKey);
      if (!Number.isInteger(cq) || !Number.isInteger(cr)) continue;
      const key = chunkKey(cq, cr);
      const chunk = this._byId.get(packId(cq, cr));
      for (let i = 0; i + 1 < arr.length; i += 2) {
        const li = arr[i];
        const id = arr[i + 1];
        if (!isIntIn(li, 0, CHUNK_VOLUME - 1) || !isIntIn(id, 0, 255)) continue;
        if (chunk !== undefined) {
          // Loaded: the same bookkeeping as setBlock (origin on first edit, pruning back to it), applied now, no hook.
          const current = chunk.blocks[li];
          const [lq, , lr] = indexToLocal(li);
          let put = id;
          if ((chunk.cover !== null && (chunk.cover[li] & 15) !== 0) || isBrickShadow(current) || isBrickShadow(id)) {
            put = this._underBricks(chunk, li, cr * CHUNK_SIZE + lr, current, id); // §93.9, as setBlock
            if (put < 0) continue;
          }
          if (current === put) continue;
          this._recordEdit(key, li, isBrickShadow(current) ? BLOCK.AIR : current, isBrickShadow(put) ? BLOCK.AIR : put);
          chunk.blocks[li] = put;
          this._markDirtyAround(cq * CHUNK_SIZE + lq, cr * CHUNK_SIZE + lr);
          this._noteLight(chunk, li, false);
        } else {
          // Not generated yet: recorded without an origin; _generate fills it in (or drops a redundant edit).
          let chunkEdits = this.edits.get(key);
          if (chunkEdits === undefined) {
            chunkEdits = new Map();
            this.edits.set(key, chunkEdits);
          }
          if (!chunkEdits.has(li)) this._editCount++;
          chunkEdits.set(li, id);
        }
      }
    }
  }

  // -------------------------------------------------------------------------------------------
  // streaming

  /**
   * One streaming step (CONTRACTS §9.1): unload far chunks, re-mesh edited chunks, then walk the
   * precomputed ring nearest-first generating missing chunks and meshing chunks whose 6 hex neighbours
   * exist, stopping after MAX_BUILDS_PER_UPDATE builds or when `budgetMs` has elapsed.
   * @param {number} px  player world x
   * @param {number} pz  player world z
   * @param {number} [budgetMs]
   * @returns {UpdateResult}
   */
  update(px, pz, budgetMs = BUILD_BUDGET_MS) {
    // A non-finite position would generate and mesh a phantom 'NaN,NaN' chunk that nothing ever unloads.
    if (!Number.isFinite(px + pz)) return { generated: 0, meshed: 0, unloaded: 0, pendingGen: 0, pendingMesh: 0 };
    // 0. Re-light this frame's edits first (§62), so every mesh built below sees light that matches its blocks.
    this.flushLight();
    const [pq, pr] = worldToHex(px, pz);
    const pcq = Math.floor(pq / CHUNK_SIZE);
    const pcr = Math.floor(pr / CHUNK_SIZE);
    const now = this._now;
    this._px = px;
    this._pz = pz;
    const start = now();
    const renderDistance = this.renderDistance;
    let builds = 0;
    let generated = 0;
    let meshed = 0;
    let unloaded = 0;
    let pendingGen = 0;
    let pendingMesh = 0;

    // 1. Unload everything beyond the unload radius (edits stay in `this.edits`).
    const unloadRadius = renderDistance + UNLOAD_RADIUS_EXTRA;
    const anchored = this._anchors.length > 0;
    for (const chunk of this.chunks.values()) {
      if (hexLength(chunk.cq - pcq, chunk.cr - pcr) > unloadRadius && !(anchored && this._anchored(chunk.cq, chunk.cr))) {
        this._removeChunk(chunk);
        unloaded++;
      }
    }

    // 2. Re-mesh edited chunks immediately (visible feedback for the player; ignores the budget). Chunks dirtied only
    //    by lazy writes (physics) are collected and re-meshed nearest-first under LAZY_MESH_BUDGET_MS — always at
    //    least one per call — so a collapse or a flood never re-meshes dozens of chunks in one frame. One dirtied
    //    only by 'coalesce' writes (a big crumble's instant part) waits until LAZY_COALESCE_UPDATES calls have passed
    //    since it was last meshed: its updates of a few frames become one re-mesh.
    const call = ++this._updateCalls;
    const lazy = this._lazyScratch;
    lazy.length = 0;
    for (const chunk of this.chunks.values()) {
      if (chunk.dirty && chunk.meshed && this._neighboursLoaded(chunk.cq, chunk.cr)) {
        if (chunk.lazy) {
          if (chunk.coalesce && call - chunk.meshedAt < LAZY_COALESCE_UPDATES) continue;
          lazy.push(chunk);
        } else {
          this._mesh(chunk);
          meshed++;
        }
      }
    }
    if (lazy.length > 0) {
      if (lazy.length > 1) lazy.sort((a, b) => chunkDistSq(a, px, pz) - chunkDistSq(b, px, pz));
      const lazyStart = now();
      for (let i = 0; i < lazy.length; i++) {
        if (i > 0 && now() - lazyStart >= LAZY_MESH_BUDGET_MS) break;
        this._mesh(lazy[i]);
        meshed++;
      }
      lazy.length = 0;
    }

    // 2b. §105.5: chunks whose plants were meshed at another level of detail than their distance now asks for (the
    //     player crossed a ring) have their PLANTS re-meshed (only them: _meshPlants), nearest first under
    //     PLANT_LOD_BUDGET_MS, at least one per call. Not a chunk beyond the mesh radius (it only waits to unload), and
    //     not between FAR and CARD for a chunk none of whose kit models has a card (litter, the farm's mounds: the same
    //     geometry) — its level is just noted.
    const relod = this._lodScratch;
    relod.length = 0;
    for (const chunk of this.chunks.values()) {
      if (!chunk.meshed || chunk.dirty || chunk.plants === 0) continue;
      const want = this._plantLodFor(chunk, chunk.plantLod);
      if (want === chunk.plantLod) continue;
      if (hexLength(chunk.cq - pcq, chunk.cr - pcr) > renderDistance) continue;
      if (chunk.plantCards === 0 && want !== PLANT_LOD_NEAR && chunk.plantLod !== PLANT_LOD_NEAR) {
        chunk.plantLod = want;
        continue;
      }
      relod.push(chunk);
    }
    if (relod.length > 0) {
      if (relod.length > 1) relod.sort((a, b) => chunkDistSq(a, px, pz) - chunkDistSq(b, px, pz));
      const lodStart = now();
      for (let i = 0; i < relod.length; i++) {
        if (i > 0 && now() - lodStart >= PLANT_LOD_BUDGET_MS) break;
        this._meshPlants(relod[i]);
        meshed++;
      }
      relod.length = 0;
    }

    // 3. Ring walk, nearest first. After the budget/cap trips we keep walking in count-only mode
    //    so pendingGen / pendingMesh describe the whole ring.
    const dqs = this._ringDq;
    const drs = this._ringDr;
    const dists = this._ringDist;
    const n = dqs.length;
    let stopped = false;
    for (let i = 0; i < n; i++) {
      const cq = pcq + dqs[i];
      const cr = pcr + drs[i];
      const inMeshRadius = dists[i] <= renderDistance;
      let chunk = this._byId.get(packId(cq, cr));

      if (stopped) {
        if (chunk === undefined) {
          pendingGen++;
          if (inMeshRadius) pendingMesh++;
        } else if (inMeshRadius && chunk.dirty) {
          pendingMesh++;
        }
        continue;
      }

      if (chunk === undefined) {
        chunk = this._generate(cq, cr);
        builds++;
        generated++;
        if (builds >= MAX_BUILDS_PER_UPDATE || now() - start >= budgetMs) stopped = true;
      }

      if (inMeshRadius && chunk.dirty) {
        // A meshed chunk with only lazy changes is the lazy pass's job (step 2); it still counts as pending.
        if (!stopped && !(chunk.meshed && chunk.lazy) && this._neighboursLoaded(cq, cr)) {
          this._mesh(chunk);
          builds++;
          meshed++;
          if (builds >= MAX_BUILDS_PER_UPDATE || now() - start >= budgetMs) stopped = true;
        } else {
          pendingMesh++;
        }
      }
    }

    // 3b. §110.3: the discs round the anchors (the far mouths being looked into), after the player's own and under what
    //     is left of the same budget — at least one build a call, so a far place fills in even while the player's disc
    //     is busy. Not counted as pending: the loading screen waits for the player's disc only.
    if (anchored) {
      const ring = this._anchorRing;
      let anchorBuilds = 0;
      const spent = () => anchorBuilds > 0 && (builds >= MAX_BUILDS_PER_UPDATE || now() - start >= budgetMs);
      outer: for (let i = 0; i < ring.length; i++) {
        for (let a = 0; a < this._anchors.length; a++) {
          const cq = this._anchors[a][0] + ring[i][0];
          const cr = this._anchors[a][1] + ring[i][1];
          let chunk = this._byId.get(packId(cq, cr));
          if (chunk === undefined) {
            chunk = this._generate(cq, cr);
            builds++;
            anchorBuilds++;
            generated++;
            if (spent()) break outer;
          }
          if (ring[i][2] <= PORTAL_VIEW_CHUNKS && chunk.dirty && !chunk.meshed && this._neighboursLoaded(cq, cr)) {
            this._mesh(chunk);
            builds++;
            anchorBuilds++;
            meshed++;
            if (spent()) break outer;
          }
        }
      }
    }

    // 4. Bricks (§93): their chunks are few; the visible dirty ones are meshed every call (after the hex chunks they sit on).
    if (this.bricks.chunks.size > 0) meshed += this._updateBricks();

    return { generated, meshed, unloaded, pendingGen, pendingMesh };
  }

  /**
   * Spiral out from cell (0,0) over hex rings in SPAWN_STEP-cell steps until a column is above sea level and
   * not OCEAN/BEACH. Falls back to the origin column (raised to sea level) if nothing is found within
   * SPAWN_MAX_RINGS rings, so an all-ocean generator cannot hang the game.
   * @returns {Vec3} world [x, height+1, z] of the cell centre
   */
  findSpawn() {
    const s = this._spiralSpawn(isSpawnColumn);
    if (s) return s;
    const col = this.worldGen.getColumn(0, 0);
    return [0, Math.max(col.height, SEA_LEVEL) + 1, 0];
  }

  /**
   * Where a survivor wakes without a Sleeping Hide (DESIGN-survival §2.5): the same SPAWN_STEP spiral as findSpawn, but
   * only PLAINS or FOREST columns at least SEA_LEVEL + 2 high are accepted, so a harsh world spawn (desert, snow,
   * mountains) is not repeated. Falls back to findSpawn() when the bounded spiral finds none. Pure (getColumn only, no
   * chunk is loaded) and cached per world; every call returns a fresh copy.
   * @returns {Vec3} world [x, height+1, z] of the cell centre
   */
  findSurvivalSpawn() {
    if (this._survivalSpawn === null) this._survivalSpawn = this._spiralSpawn(isSurvivalSpawnColumn) ?? this.findSpawn();
    const s = this._survivalSpawn;
    return [s[0], s[1], s[2]];
  }

  /** Clamp to 1..16 and rebuild the ring offsets; far chunks are dropped on the next update(). */
  setRenderDistance(n) {
    const rd = clampRenderDistance(n);
    if (rd === this.renderDistance && this._ringDq.length > 0) return;
    this.renderDistance = rd;
    this._computeRing();
  }

  /** Remove every chunk, firing onChunkUnload for the meshed ones. Edits are kept. */
  dispose() {
    for (const bc of this.bricks.chunks.values()) {
      if (bc.meshed) {
        bc.meshed = false;
        bc.dirty = true;
        this.onBrickUnload(bc.key);
      }
    }
    for (const chunk of this.chunks.values()) this._removeChunk(chunk);
    this.light.clear();
    this._lightLazy = null;
    this.chunks.clear();
    this._byId.clear();
    this._lastChunk = null;
    this._lastCq = NaN;
    this._lastCr = NaN;
  }

  // -------------------------------------------------------------------------------------------
  // internals

  /**
   * Spiral out from cell (0,0) over hex rings in SPAWN_STEP-cell steps (ring n starts at n × direction 4, then walks n
   * steps along each of the six directions in order) and return the first column `accept` takes, or null after
   * SPAWN_MAX_RINGS rings.
   * @param {(col: import('./types.js').ColumnInfo) => boolean} accept
   * @returns {Vec3|null} world [x, height+1, z] of the accepted cell centre
   */
  _spiralSpawn(accept) {
    const step = SPAWN_STEP;
    const first = this._spawnAt(0, 0, accept);
    if (first) return first;
    for (let n = 1; n <= SPAWN_MAX_RINGS; n++) {
      let dq = HEX_DIRS[4][0] * n;
      let dr = HEX_DIRS[4][1] * n;
      for (let side = 0; side < 6; side++) {
        const d = HEX_DIRS[side];
        for (let j = 0; j < n; j++) {
          const s = this._spawnAt(dq * step, dr * step, accept);
          if (s) return s;
          dq += d[0];
          dr += d[1];
        }
      }
    }
    return null;
  }

  /** @returns {Vec3|null} spawn position if cell column (q, r) passes `accept` */
  _spawnAt(q, r, accept) {
    const col = this.worldGen.getColumn(q, r);
    if (accept(col)) {
      const [x, z] = hexToWorld(q, r);
      return [x, col.height + 1, z];
    }
    return null;
  }

  /**
   * The multiplayer server's streaming step (DESIGN-multiplayer §2): keep the world loaded round SEVERAL centres — every
   * player's position, as world [x, z]. A chunk is unloaded only when it lies beyond the unload radius of every centre (its
   * edits stay); the data disc round each centre is generated nearest-first ACROSS the centres (ring step k of every
   * centre before step k + 1), so a player far from the others is served as soon as one near them, up to
   * MAX_BUILDS_PER_UPDATE generations or `budgetMs`. Light is flushed first, as in update(). Builds no mesh (a headless
   * world); with no centre it does nothing.
   * @param {ReadonlyArray<readonly [number, number]>} centres
   * @param {number} [budgetMs]
   * @returns {{ generated: number, unloaded: number, pendingGen: number }}
   */
  updateCentres(centres, budgetMs = BUILD_BUDGET_MS) {
    /** @type {Array<[number, number]>} */
    const cs = [];
    for (const c of centres) {
      if (!c || !Number.isFinite(c[0] + c[1])) continue;
      const [q, r] = worldToHex(c[0], c[1]);
      cs.push([Math.floor(q / CHUNK_SIZE), Math.floor(r / CHUNK_SIZE)]);
    }
    if (cs.length === 0) return { generated: 0, unloaded: 0, pendingGen: 0 };
    this.flushLight();
    const now = this._now;
    const start = now();
    let generated = 0;
    let unloaded = 0;
    let pendingGen = 0;
    const unloadRadius = this.renderDistance + UNLOAD_RADIUS_EXTRA;
    for (const chunk of this.chunks.values()) {
      if (cs.every(([cq, cr]) => hexLength(chunk.cq - cq, chunk.cr - cr) > unloadRadius)) {
        this._removeChunk(chunk);
        unloaded++;
      }
    }
    const dqs = this._ringDq;
    const drs = this._ringDr;
    let stopped = false;
    for (let i = 0; i < dqs.length; i++) {
      for (const [pcq, pcr] of cs) {
        const cq = pcq + dqs[i];
        const cr = pcr + drs[i];
        if (this._byId.has(packId(cq, cr))) continue;
        if (stopped) {
          pendingGen++;
          continue;
        }
        this._generate(cq, cr);
        generated++;
        if (generated >= MAX_BUILDS_PER_UPDATE || now() - start >= budgetMs) stopped = true;
      }
    }
    return { generated, unloaded, pendingGen };
  }

  /**
   * Precompute RING_OFFSETS: the hex disc of radius renderDistance + DATA_RADIUS_EXTRA in chunk coordinates,
   * sorted by world distance between chunk centres (∝ dq² + dq·dr + dr²), ties dr then dq.
   */
  _computeRing() {
    const radius = this.renderDistance + DATA_RADIUS_EXTRA;
    const dqList = [];
    const drList = [];
    for (let r = -radius; r <= radius; r++) {
      for (let q = -radius; q <= radius; q++) {
        if (hexLength(q, r) > radius) continue;
        dqList.push(q);
        drList.push(r);
      }
    }
    const count = dqList.length;
    const order = new Array(count);
    for (let i = 0; i < count; i++) order[i] = i;
    order.sort((a, b) => {
      const da = hexNormSq(dqList[a], drList[a]);
      const db = hexNormSq(dqList[b], drList[b]);
      if (da !== db) return da - db;
      if (drList[a] !== drList[b]) return drList[a] - drList[b];
      return dqList[a] - dqList[b];
    });
    const ringDq = new Int16Array(count);
    const ringDr = new Int16Array(count);
    const ringDist = new Uint8Array(count);
    for (let k = 0; k < count; k++) {
      const o = order[k];
      ringDq[k] = dqList[o];
      ringDr[k] = drList[o];
      ringDist[k] = hexLength(dqList[o], drList[o]);
    }
    this._ringDq = ringDq;
    this._ringDr = ringDr;
    this._ringDist = ringDist;
  }

  /** @returns {boolean} all 6 hex-adjacent neighbours of chunk (cq, cr) are loaded */
  _neighboursLoaded(cq, cr) {
    const byId = this._byId;
    for (let j = 0; j < 6; j++) {
      if (!byId.has(packId(cq + HEX_DIRS[j][0], cr + HEX_DIRS[j][1]))) return false;
    }
    return true;
  }

  /**
   * Note an edited cell for the next flushLight (§62) and fold the write's lazy flag into the batch's.
   * @param {Chunk} chunk
   * @param {number} li
   * @param {boolean|'coalesce'} lazy
   */
  _noteLight(chunk, li, lazy) {
    this.light.noteChange(chunk, li);
    if (lazy !== 'coalesce') this._lightLazy = true;
    else if (this._lightLazy === null) this._lightLazy = 'coalesce';
  }

  /**
   * Mark dirty every loaded chunk containing cell (q, r) or one of its six neighbours: 1 to 4 chunks (4 only for
   * the two index-space corner cells lq=15,lr=0 and lq=0,lr=15, whose neighbours span three other chunks).
   * @param {number} q
   * @param {number} r
   * @param {boolean|'coalesce'} [lazy=false]
   */
  _markDirtyAround(q, r, lazy = false) {
    this._markDirtyCell(q, r, lazy);
    for (let j = 0; j < 6; j++) this._markDirtyCell(q + HEX_DIRS[j][0], r + HEX_DIRS[j][1], lazy);
  }

  /**
   * Non-lazy always wins: a lazy mark never downgrades a chunk that is already dirty non-lazily; likewise a plain lazy
   * write ends a chunk's 'coalesce' wait (§9.2).
   * @param {number} q
   * @param {number} r
   * @param {boolean|'coalesce'} [lazy=false]
   */
  _markDirtyCell(q, r, lazy = false) {
    const chunk = this._byId.get(packId(Math.floor(q / CHUNK_SIZE), Math.floor(r / CHUNK_SIZE)));
    if (chunk === undefined) return;
    this._markChunkDirty(chunk, lazy);
  }

  /**
   * _markDirtyCell's rule for one chunk.
   * @param {Chunk} chunk
   * @param {boolean|'coalesce'} [lazy=false]
   */
  _markChunkDirty(chunk, lazy = false) {
    if (!lazy) {
      chunk.dirty = true;
      chunk.lazy = false;
      chunk.coalesce = false;
    } else if (!chunk.dirty) {
      chunk.dirty = true;
      chunk.lazy = true;
      chunk.coalesce = lazy === 'coalesce';
    } else if (lazy !== 'coalesce') {
      chunk.coalesce = false;
    }
  }

  /**
   * Generate chunk (cq, cr), apply saved edits (recording each cell's generated id as its origin; an edit equal to the
   * generated id is redundant and dropped), register it and fire onChunkGenerated. @returns {Chunk}
   */
  _generate(cq, cr) {
    const data = this.worldGen.generateChunk(cq, cr);
    const chunk = new Chunk(cq, cr, data);
    const chunkEdits = this.edits.get(chunk.key);
    if (chunkEdits !== undefined) {
      const blocks = chunk.blocks;
      let chunkOrigins = this.origins.get(chunk.key);
      if (chunkOrigins === undefined) {
        chunkOrigins = new Map();
        this.origins.set(chunk.key, chunkOrigins);
      }
      for (const [li, id] of chunkEdits) {
        const generated = blocks[li];
        if (generated === id) {
          chunkEdits.delete(li); // deleting the current entry while iterating a Map is safe
          chunkOrigins.delete(li);
          this._editCount--;
          continue;
        }
        chunkOrigins.set(li, generated);
        blocks[li] = id;
      }
      if (chunkEdits.size === 0) this.edits.delete(chunk.key);
      if (chunkOrigins.size === 0) this.origins.delete(chunk.key);
    }
    this._applyBrickShadows(chunk); // §93: the bricks over it, before it is lit
    this.chunks.set(chunk.key, chunk);
    this._byId.set(packId(cq, cr), chunk);
    // Light it (§62): light it hands its loaded neighbours re-meshes the meshed ones, lazily.
    for (const c of this.light.lightChunk(chunk)) {
      if (c !== chunk && c.meshed) this._markChunkDirty(c, true);
    }
    this.onChunkGenerated(cq, cr);
    return chunk;
  }

  /** Build and hand off the mesh of a chunk whose 6 neighbours are loaded. */
  /**
   * §105: the level of detail chunk `chunk`'s plants should be meshed at for the player at the last update(): NEAR when
   * the chunk's nearest point is within PLANT_NEAR_M, FAR within PLANT_FAR_M, else CARD — a chunk keeps the finer level
   * it has (`current`) until it is PLANT_LOD_SLACK_M farther, so a player standing on a ring never makes it flicker.
   * NEAR before the first update() (no player yet).
   * @param {Chunk} chunk @param {number} [current]  the level it has now (−1: none)
   * @returns {number}
   */
  _plantLodFor(chunk, current = -1) {
    const px = this._px;
    const pz = this._pz;
    if (!Number.isFinite(px + pz)) return PLANT_LOD_NEAR;
    const d = chunkNearestDistance(chunk.cq, chunk.cr, px, pz);
    if (d < PLANT_NEAR_M + (current === PLANT_LOD_NEAR ? PLANT_LOD_SLACK_M : 0)) return PLANT_LOD_NEAR;
    if (d < PLANT_FAR_M + (current === PLANT_LOD_NEAR || current === PLANT_LOD_FAR ? PLANT_LOD_SLACK_M : 0)) return PLANT_LOD_FAR;
    return PLANT_LOD_CARD;
  }

  _mesh(chunk) {
    const lod = this._plantLodFor(chunk, chunk.plantLod);
    const meshData = buildChunkMesh(chunk.cq, chunk.cr, this.getChunkData, { plantLod: lod });
    chunk.plantLod = lod;
    chunk.plants = meshData.plants ?? 0;
    chunk.plantCards = meshData.plantCards ?? 0;
    chunk.dirty = false;
    chunk.lazy = false;
    chunk.coalesce = false;
    chunk.meshed = true;
    chunk.meshedAt = this._updateCalls;
    this.onChunkMesh(chunk.key, chunk.cq, chunk.cr, meshData);
    // §93: the bricks round it follow its light and terrain.
    if (this.bricks.chunks.size > 0) {
      for (const [ci, cn] of brickChunksOfHexChunk(chunk.cq, chunk.cr)) {
        const bc = this.bricks.getChunk(ci, cn);
        if (bc !== undefined) bc.dirty = true;
      }
    }
  }

  /**
   * §105.5: re-mesh ONLY the kit models of a meshed chunk at the level of detail its distance now asks for
   * (mesher.buildChunkPlants: no terrain, no water, no light of the neighbours) and hand them over as a `plantsOnly` mesh:
   * the renderer swaps the chunk's plant mesh and keeps the rest. The chunk stays as meshed as it was (not dirtied).
   * @param {Chunk} chunk
   */
  _meshPlants(chunk) {
    const lod = this._plantLodFor(chunk, chunk.plantLod);
    const plantData = buildChunkPlants(chunk.cq, chunk.cr, this.getChunkData, { plantLod: lod });
    chunk.plantLod = lod;
    chunk.plants = plantData.plants;
    chunk.plantCards = plantData.plantCards;
    this.onChunkMesh(chunk.key, chunk.cq, chunk.cr, plantData);
  }

  /** Drop a chunk from both indices, firing onChunkUnload if it had been meshed. */
  _removeChunk(chunk) {
    this.light.releaseChunk(chunk);
    this.chunks.delete(chunk.key);
    this._byId.delete(packId(chunk.cq, chunk.cr));
    if (chunk === this._lastChunk) {
      this._lastChunk = null;
      this._lastCq = NaN;
      this._lastCr = NaN;
    }
    if (chunk.meshed) this.onChunkUnload(chunk.key);
  }
}
