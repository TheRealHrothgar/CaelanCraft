// Caelancraft — what a black hole swallows: how much it weighs, and the memory the hole keeps of it. Pure.
// See src/CONTRACTS.md §109.2 (masses) and §109.7 (the memory).
//
// MASS. Every cell is a hex prism HEX_AREA × 1 m (0.866 m³), and every block has a density (kg/m³: granite-like stone
// 2600, earth 1500, timber 650, gold 19 300 …), so a cell weighs massOfBlock(id) tonnes; a pig weighs 70 kg, a cow 600.
// A hole's mass is the Collapsar Charge's seed mass plus everything it has swallowed since.
//
// MEMORY. Nothing a hole swallows is lost: the hole keeps the record of WHAT went in and WHEN in a tesseract, a rank-4
// tensor 16 cells to a side. A thing is a byte (a block id, or a being's code from 0xF0), a moment is a byte (the day,
// 16 of them round and round, and the sixteenth of that day), and the two bytes' four hexadecimal digits are the cell's
// four coordinates:
//   T[w][x][y][z]   w, x = the thing's high and low digit;  y = the day (mod 16);  z = the sixteenth of the day
// The cell holds how many. Fix one coordinate and what is left is a hyperplane, a cube of 4096 cells: `hyperplane(2, d)`
// is everything swallowed on day d, `hyperplane(3, 0)` everything swallowed in the first sixteenth of any day. Two
// holes that merge add their tensors, cell by cell. A hole that evaporates gives its memory back (`returns`): the last
// things in are the first out. The tensor is stored sparsely (most of its 65 536 cells are empty).
import { HOLE_MEMORY_MAX, HOLE_MEMORY_RETURN_MAX } from './config.js';
import { BLOCK, BLOCKS, getBlockDef } from './blocks.js';
import { HEX_AREA } from './hex.js';

/** The tesseract's side: 16 cells along each of its four axes. */
export const TESSERACT_SIDE = 16;
/** Its cells: 16⁴. */
export const TESSERACT_CELLS = TESSERACT_SIDE ** 4;
/** The four axes, in coordinate order. */
export const TESSERACT_AXES = Object.freeze(['thing (high digit)', 'thing (low digit)', 'day (mod 16)', 'sixteenth of the day']);

/**
 * The beings a hole can swallow, in code order from WHAT_BEING: the player, the pig, the zombie, then every animal kind
 * (animals.js ANIMAL_KINDS, in its order; a test holds the two lists together).
 */
export const BEING_KINDS = Object.freeze([
  'player', 'pig', 'zombie', 'cow', 'sheep', 'horse', 'wolf', 'deer', 'rabbit', 'pheasant', 'turkey', 'bear', 'fish',
]);
/** A being's code is WHAT_BEING + its index in BEING_KINDS; block ids stay below WHAT_ITEM. */
export const WHAT_BEING = 0xf0;
/** A loose item that is not a block (a rock, a spear, a fish fillet). */
export const WHAT_ITEM = 0xef;

/** Being masses, tonnes. */
const BEING_MASS_T = Object.freeze({
  player: 0.08, pig: 0.07, zombie: 0.07, cow: 0.6, sheep: 0.07, horse: 0.5, wolf: 0.04, deer: 0.1, rabbit: 0.002,
  pheasant: 0.0012, turkey: 0.008, bear: 0.4, fish: 0.002,
});
const BEING_NAMES = Object.freeze({
  player: 'player', pig: 'pig', zombie: 'zombie', cow: 'cow', sheep: 'sheep', horse: 'horse', wolf: 'wolf', deer: 'deer',
  rabbit: 'rabbit', pheasant: 'pheasant', turkey: 'wild turkey', bear: 'bear', fish: 'fish',
});
/** A loose item that is not a block: a kilogram. */
export const ITEM_MASS_T = 0.001;

/** Densities, kg/m³, by block name; anything else goes by its sound group (and by whether it fills its cell). */
const DENSITY = Object.freeze({
  gold_block: 19300, copper_block: 8960, iron_block: 7870, diamond_block: 3510, coal_block: 1350,
  gold_ore: 3800, iron_ore: 3600, copper_ore: 3300, tin_ore: 3300, diamond_ore: 2700, coal_ore: 2300,
  obsidian: 2400, sandstone: 2300, bricks: 1900, clay: 1800, glass: 2500, ice: 917, packed_ice: 917, glowstone: 1700,
  snowy_grass: 1300, hay_bale: 150, pumpkin: 600, honeycomb_block: 1000, bookshelf: 500, powder_keg: 900,
  collapsar_charge: 8000, hawking_seed: 1e6, portal_generator: 7000,
});
const GROUP_DENSITY = Object.freeze({
  stone: 2600, dirt: 1500, grass: 1400, sand: 1600, gravel: 1700, wood: 650, leaves: 150, glass: 2500, snow: 300,
  cloth: 150, water: 1000,
});
/** A block that does not fill its cell (a plant, a device, a decal): this share of its group's density. */
const THIN_SHARE = 0.05;

/** @type {Float64Array} tonnes per cell, by block id */
const BLOCK_MASS_T = (() => {
  const out = new Float64Array(256);
  for (const def of BLOCKS) {
    if (!def || def.id === BLOCK.AIR) continue;
    let density = DENSITY[def.name];
    if (density === undefined) {
      density = GROUP_DENSITY[def.soundGroup] ?? 1000;
      if (!def.opaque && def.soundGroup !== 'glass' && def.soundGroup !== 'leaves' && def.soundGroup !== 'water') density *= THIN_SHARE;
    }
    out[def.id] = (density * HEX_AREA) / 1000;
  }
  return out;
})();

/**
 * Cohesion κ (1/s²) by sound group: the tidal stretch 2ΓM/r³ a cell of it withstands before it is torn loose
 * (holeField.tidalRadius). For a seed mass: loose stuff (sand, gravel, snow, leaves, cloth) goes at 7 m, earth at
 * 5.6 m, timber and glass at 4.5 m, stone at 4 m, ore and metal at 3 m, the made things of the Lab at 2.5 m.
 */
const GROUP_COHESION = Object.freeze({
  sand: 0.5, gravel: 0.5, snow: 0.5, leaves: 0.5, cloth: 0.5, dirt: 1, grass: 1, wood: 1.9, glass: 1.9, stone: 2.7,
});
const HARD_COHESION = 6.4;
const MADE_COHESION = 11;
/** By block name, where the sound group does not say it. */
const COHESION = Object.freeze({
  obsidian: HARD_COHESION, coal_ore: HARD_COHESION, iron_ore: HARD_COHESION, gold_ore: HARD_COHESION,
  diamond_ore: HARD_COHESION, copper_ore: HARD_COHESION, tin_ore: HARD_COHESION, coal_block: HARD_COHESION,
  iron_block: HARD_COHESION, gold_block: HARD_COHESION, diamond_block: HARD_COHESION, copper_block: HARD_COHESION,
  collapsar_charge: MADE_COHESION, portal_generator: MADE_COHESION,
});
/** The weakest cohesion there is (the widest tidal radius: how far a hole's search for cells reaches). */
export const MIN_COHESION = 0.5;

/** @type {Float64Array} cohesion by block id (0: nothing to tear loose) */
const BLOCK_COHESION = (() => {
  const out = new Float64Array(256);
  for (const def of BLOCKS) {
    if (!def || def.id === BLOCK.AIR) continue;
    out[def.id] = COHESION[def.name] ?? GROUP_COHESION[def.soundGroup] ?? GROUP_COHESION.stone;
  }
  return out;
})();

/**
 * The cohesion κ (1/s²) of block `id` (0 for AIR and unknown ids).
 * @param {number} id
 * @returns {number}
 */
export function cohesionOf(id) {
  return id >= 0 && id < 256 && Number.isInteger(id) ? BLOCK_COHESION[id] : 0;
}

/**
 * The mass of one cell of block `id`, tonnes (0 for AIR and unknown ids).
 * @param {number} id
 * @returns {number}
 */
export function massOfBlock(id) {
  return id >= 0 && id < 256 && Number.isInteger(id) ? BLOCK_MASS_T[id] : 0;
}

/**
 * The code of a being kind ('player', 'pig', 'zombie', an animal kind), or −1.
 * @param {string} kind
 * @returns {number}
 */
export function whatOfBeing(kind) {
  const i = BEING_KINDS.indexOf(kind);
  return i < 0 ? -1 : WHAT_BEING + i;
}

/** @param {number} what @returns {string|null} the being kind of a code, or null */
export function beingOfWhat(what) {
  return what >= WHAT_BEING && what < WHAT_BEING + BEING_KINDS.length ? BEING_KINDS[what - WHAT_BEING] : null;
}

/**
 * The mass of one remembered thing, tonnes: a cell of a block, a being, or a kilogram for any other item.
 * @param {number} what
 * @returns {number}
 */
export function massOfWhat(what) {
  const being = beingOfWhat(what);
  if (being) return BEING_MASS_T[being];
  if (what === WHAT_ITEM) return ITEM_MASS_T;
  return massOfBlock(what);
}

/**
 * A remembered thing's name: a block's display name, a being's, or 'item'.
 * @param {number} what
 * @returns {string}
 */
export function nameOfWhat(what) {
  const being = beingOfWhat(what);
  if (being) return BEING_NAMES[being];
  if (what === WHAT_ITEM) return 'item';
  const def = what > 0 && what < WHAT_ITEM ? BLOCKS[what] : undefined;
  return def ? getBlockDef(what).displayName.toLowerCase() : 'something';
}

/**
 * The moment's byte: the day (mod 16) in the high digit, the sixteenth of the day in the low one.
 * @param {number} day   whole days since the world began
 * @param {number} time  the time of day, 0..1
 * @returns {number} 0..255
 */
export function memoryWhen(day, time) {
  const d = ((Math.floor(Number.isFinite(day) ? day : 0) % 16) + 16) % 16;
  const t = Number.isFinite(time) ? time - Math.floor(time) : 0;
  return (d << 4) | Math.min(15, Math.floor(t * 16));
}

/**
 * The cell of the tesseract that holds (what, when): its four coordinates as one index, ((w·16 + x)·16 + y)·16 + z.
 * @param {number} what 0..255
 * @param {number} when 0..255
 * @returns {number} 0..65535
 */
export function tesseractIndex(what, when) {
  return ((what & 255) << 8) | (when & 255);
}

/**
 * A cell index as coordinates [w, x, y, z].
 * @param {number} index
 * @param {number[]} [out]
 * @returns {number[]}
 */
export function tesseractCoords(index, out = [0, 0, 0, 0]) {
  out[0] = (index >> 12) & 15;
  out[1] = (index >> 8) & 15;
  out[2] = (index >> 4) & 15;
  out[3] = index & 15;
  return out;
}

/** How long ago `when` was, seen from `now`, in sixteenths of a day (0..255: the memory's 16 days go round). */
function ago(now, when) {
  return ((now & 255) - (when & 255) + 256) & 255;
}

/**
 * @typedef {Object} Remembered
 * @property {number} what   a block id, WHAT_ITEM, or a being's code
 * @property {number} n      how many
 * @property {number} when   the moment of the latest of them (memoryWhen)
 */

export class HoleMemory {
  constructor() {
    /** @type {Map<number, number>} the tesseract, sparse: cell index → how many */
    this.cells = new Map();
    /** everything ever recorded (it keeps counting when cells are dropped at HOLE_MEMORY_MAX) */
    this.total = 0;
  }

  /** How many cells of the tesseract hold something. */
  get size() {
    return this.cells.size;
  }

  /**
   * Remember `n` of `what`, swallowed at `when`.
   * @param {number} what 0..255
   * @param {number} when memoryWhen(day, time)
   * @param {number} [n]
   */
  record(what, when, n = 1) {
    if (!Number.isInteger(what) || what <= 0 || what > 255 || !(n > 0)) return;
    const i = tesseractIndex(what, when);
    this.cells.set(i, (this.cells.get(i) ?? 0) + n);
    this.total += n;
    if (this.cells.size > HOLE_MEMORY_MAX) this._trim();
  }

  /** Past HOLE_MEMORY_MAX the emptiest cells go (the hole forgets its crumbs first). */
  _trim() {
    const rows = Array.from(this.cells).sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    this.cells = new Map(rows.slice(0, HOLE_MEMORY_MAX));
  }

  /**
   * The tensor sum: every cell of `other` is added to this memory's (two holes merged).
   * @param {HoleMemory} other
   */
  absorb(other) {
    if (!other || other === this) return;
    for (const [i, n] of other.cells) this.cells.set(i, (this.cells.get(i) ?? 0) + n);
    this.total += other.total;
    if (this.cells.size > HOLE_MEMORY_MAX) this._trim();
  }

  /**
   * One cell of the tesseract.
   * @param {number} w @param {number} x @param {number} y @param {number} z  0..15 each
   * @returns {number}
   */
  at(w, x, y, z) {
    return this.cells.get((((w & 15) * 16 + (x & 15)) * 16 + (y & 15)) * 16 + (z & 15)) ?? 0;
  }

  /**
   * The sum over one hyperplane: every cell whose coordinate on `axis` (0..3) is `i`.
   * @param {number} axis
   * @param {number} i
   * @returns {number}
   */
  hyperplane(axis, i) {
    const shift = 12 - 4 * axis;
    let sum = 0;
    for (const [index, n] of this.cells) if (((index >> shift) & 15) === i) sum += n;
    return sum;
  }

  /**
   * How many of `what` the hole remembers, over every moment.
   * @param {number} what
   * @returns {number}
   */
  count(what) {
    let sum = 0;
    for (const [index, n] of this.cells) if (index >> 8 === what) sum += n;
    return sum;
  }

  /** The mass of everything remembered, tonnes. */
  mass() {
    let sum = 0;
    for (const [index, n] of this.cells) sum += massOfWhat(index >> 8) * n;
    return sum;
  }

  /**
   * What the hole remembers, by thing: the most numerous first (ties: the lower code), each with the moment of its
   * latest swallow as seen from `now`.
   * @param {number} [now] memoryWhen of the present (for `when`: the nearest moment before it)
   * @returns {Remembered[]}
   */
  things(now = 255) {
    /** @type {Map<number, Remembered & { ago: number }>} */
    const by = new Map();
    for (const [index, n] of this.cells) {
      const what = index >> 8;
      const when = index & 255;
      const a = ago(now, when);
      const row = by.get(what);
      if (!row) by.set(what, { what, n, when, ago: a });
      else {
        row.n += n;
        if (a < row.ago) {
          row.ago = a;
          row.when = when;
        }
      }
    }
    return Array.from(by.values()).sort((a, b) => b.n - a.n || a.what - b.what).map(({ what, n, when }) => ({ what, n, when }));
  }

  /**
   * What an evaporating hole gives back, in the order it comes out: the last in is the first out (by moment, seen from
   * `now`; ties: the lower code). Each row is one thing and how many of it went in at that moment; at most
   * HOLE_MEMORY_RETURN_MAX rows (`max`), the newest.
   * @param {number} [now]
   * @param {number} [max]
   * @returns {Remembered[]}
   */
  returns(now = 255, max = HOLE_MEMORY_RETURN_MAX) {
    const rows = [];
    for (const [index, n] of this.cells) rows.push({ what: index >> 8, n, when: index & 255, ago: ago(now, index) });
    rows.sort((a, b) => a.ago - b.ago || a.what - b.what);
    return rows.slice(0, Math.max(0, Math.floor(max))).map(({ what, n, when }) => ({ what, n, when }));
  }

  /**
   * A line for the chat: 'remembers 412 things: 300 stone, 97 dirt, 12 oak log, 2 pig, 1 player' (the `top` most
   * numerous), or 'remembers nothing yet'.
   * @param {number} [top]
   * @returns {string}
   */
  describe(top = 5) {
    if (this.cells.size === 0) return 'remembers nothing yet';
    const rows = this.things();
    const head = rows.slice(0, Math.max(1, top)).map((r) => `${r.n} ${nameOfWhat(r.what)}`).join(', ');
    const more = rows.length > top ? `, and ${rows.length - top} more kinds` : '';
    return `remembers ${this.total} thing${this.total === 1 ? '' : 's'}: ${head}${more}`;
  }

  /** The save form: [cell index, count, cell index, count, …], ascending by index. @returns {number[]} */
  export() {
    const out = [];
    for (const i of Array.from(this.cells.keys()).sort((a, b) => a - b)) out.push(i, /** @type {number} */ (this.cells.get(i)));
    return out;
  }

  /**
   * A memory from its save form; anything malformed is dropped (a bad pair, a count that is not a positive integer).
   * @param {*} raw
   * @returns {HoleMemory}
   */
  static from(raw) {
    const m = new HoleMemory();
    if (!Array.isArray(raw)) return m;
    for (let k = 0; k + 1 < raw.length && m.cells.size < HOLE_MEMORY_MAX; k += 2) {
      const i = raw[k];
      const n = raw[k + 1];
      if (!Number.isInteger(i) || i < 256 || i >= TESSERACT_CELLS || !Number.isInteger(n) || n <= 0) continue;
      m.cells.set(i, (m.cells.get(i) ?? 0) + n);
      m.total += n;
    }
    return m;
  }
}
