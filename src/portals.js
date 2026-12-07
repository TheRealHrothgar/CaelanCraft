// Caelancraft — Portal Generators and the wormholes they hold open. Pure. See src/CONTRACTS.md §110.
//
// ONE MODEL. A wormhole is two MOUTHS — spheres of radius PORTAL_RADIUS — that are one and the same sphere: the throat
// (an Ellis wormhole with no length to it). A point on one mouth IS the point at the same bearing on the other, and what
// crosses it keeps its sideways motion and has its motion along the bearing turned about: it goes IN through one mouth
// and comes OUT of the other at the same bearing, moving away. Everything a wormhole does is that one map,
//   out = centre₂ + n·ρ,   v' = v − 2(v·n)·n      (n the unit bearing from centre₁, ρ the distance from it)
// which is the map of a mirror ball:
// - a traveller who walks in from the east comes out on the east of the far mouth, walking east — away from it, the way
//   it came, looking the way it now moves (mirrorPoint, reflect);
// - a ray of light does the same, so the mouth LOOKS like a mirror ball that shows the far place instead of this one:
//   the destination, mirrored, deep inside (portalRenderer.js draws exactly reflect(view, n) into six pictures of the far
//   place taken from the far mouth) — and what is in the middle of the ball is what the traveller will face on arrival;
// - the map is its own inverse: back in through the far mouth at the same bearing is back out here.
//
// POWER (§110.5). A throat does not stay open by itself: the generator's FIELD holds it, and the field is fed by the
// generator's supply (it is a circuit load) and leaks away in PORTAL_TAU_S:
//   d(field)/dt = (powered − field) / PORTAL_TAU_S          (powered 1 or 0; field 0 … 1)
// so a field comes up as 1 − e^(−t/τ) and falls as e^(−t/τ). A mouth's radius is PORTAL_RADIUS × the wormhole's
// APERTURE, and a wormhole is only as wide as its narrower end: a pair's aperture is the smaller of its two fields (it
// must be held at both ends), an unpaired wormhole's is its one field (nothing holds its far end, which is why that end
// wanders). Below PORTAL_PINCH the throat PINCHES OFF: the wormhole is gone until its fields come up again, and an
// unpaired one then opens somewhere else. A body passes only a throat at least PORTAL_PASS wide.
//
// A Portal Generator holds one mouth open above itself. Generators are joined two by two in the order they were
// placed (pairPortals): the first with the second, the third with the fourth. So a PAIR is deterministic: the same two
// generators, the same two places, every time. (An earlier build tuned a generator by the block it stood on; that is
// gone — nothing under a generator matters.) The odd one out is UNPAIRED: its far mouth is loose, and a loose mouth
// wanders — every PORTAL_WANDER_S it snaps to another place of the world, drawn from the world's seed, the generator's
// cell and the count of its snaps (randomDestination): random to the traveller, the same again for the same world.
//
// SHOTS (§110.6). The Portal Gun opens a mouth with no generator: the shot carries a full field and a charge that
// holds it for a few seconds (shotHold: PORTAL_SHOT_MIN_S … PORTAL_SHOT_MAX_S, by chance); then nothing feeds the
// field and it leaks away by the same law, so the wormhole collapses like any unpowered one. Everything else is the
// same physics: a shot is joined to the newest shot still held that has no partner (two shots make a wormhole between
// the two places), a lone shot's far end is loose and lands somewhere far away, and a pair is only as wide as its
// narrower end — so both mouths go together, when the first of the two lets go.
import {
  PORTAL_RADIUS, PORTAL_LIFT, PORTAL_REARM, PORTAL_WANDER_S, PORTAL_RANDOM_MIN, PORTAL_RANDOM_MAX, PORTAL_LOOSE_LIFT,
  PORTAL_MAX, PORTAL_TAU_S, PORTAL_PINCH, PORTAL_PASS, PORTAL_SHOT_MIN_S, PORTAL_SHOT_MAX_S, PORTAL_SHOTS_MAX, SEA_LEVEL,
  WORLD_HEIGHT,
} from './config.js';
import { BLOCK } from './blocks.js';
import { forEachEditedCell } from './coords.js';
import { hexToWorld, worldToHex } from './hex.js';

/** §110.6: the Portal Gun's item key. */
export const PORTAL_GUN_KEY = 'portal_gun';

/** "q,y,r" — the generator's cell. */
export function portalKey(q, y, r) {
  return `${q},${y},${r}`;
}

/**
 * The wormhole's one map for a point: `p` seen from the mouth centred at `from` is the point at the same bearing and
 * the same distance from the mouth centred at `to`. Writes `out` [x, y, z].
 * @param {ArrayLike<number>} p @param {ArrayLike<number>} from @param {ArrayLike<number>} to
 * @param {number[]} [out]
 * @returns {number[]}
 */
export function mirrorPoint(p, from, to, out = [0, 0, 0]) {
  out[0] = to[0] + (p[0] - from[0]);
  out[1] = to[1] + (p[1] - from[1]);
  out[2] = to[2] + (p[2] - from[2]);
  return out;
}

/**
 * The wormhole's one map for a direction or a velocity: `v` with its part along the unit bearing `n` turned about,
 * v − 2(v·n)·n — what goes in comes out, sideways motion kept. A mirror's law; its own inverse.
 * @param {ArrayLike<number>} v @param {ArrayLike<number>} n
 * @param {number[]} [out]
 * @returns {number[]}
 */
export function reflect(v, n, out = [0, 0, 0]) {
  const d = 2 * (v[0] * n[0] + v[1] * n[1] + v[2] * n[2]);
  out[0] = v[0] - d * n[0];
  out[1] = v[1] - d * n[1];
  out[2] = v[2] - d * n[2];
  return out;
}

/**
 * The look direction of a yaw and a pitch (main's convention: yaw 0 looks along −Z, positive pitch up).
 * @param {number} yaw @param {number} pitch
 * @param {number[]} [out]
 */
export function lookVector(yaw, pitch, out = [0, 0, 0]) {
  const cp = Math.cos(pitch);
  out[0] = -Math.sin(yaw) * cp;
  out[1] = Math.sin(pitch);
  out[2] = -Math.cos(yaw) * cp;
  return out;
}

/** The yaw and pitch of a look direction (lookVector's inverse). @returns {[number, number]} */
export function lookAngles(v) {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [Math.atan2(-v[0], -v[2]), Math.asin(Math.max(-1, Math.min(1, v[1] / len)))];
}

/** A 32-bit mix of four integers (the wandering mouth's dice). */
function hash4(a, b, c, d) {
  let h = Math.imul(a | 0, 0x9e3779b1) ^ Math.imul(b | 0, 0x85ebca77) ^ Math.imul(c | 0, 0xc2b2ae3d) ^ Math.imul(d | 0, 0x27d4eb2f);
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * Where an unpaired generator's loose mouth is after `roll` snaps: a place PORTAL_RANDOM_MIN … PORTAL_RANDOM_MAX metres
 * from the generator in a direction, both drawn from (seed, the generator's cell, roll, try) — the first of 12 tries on
 * dry land (surface ≥ SEA_LEVEL) with room for the mouth under the world's ceiling, else the last try (over the sea).
 * The mouth floats PORTAL_LOOSE_LIFT above the ground there, so it can be walked into.
 * @param {number} seed  the world's seed (any integer)
 * @param {number} q @param {number} y @param {number} r  the generator's cell
 * @param {number} roll
 * @param {(q: number, r: number) => number} surfaceHeight  worldgen terrain height (World.getSurfaceHeight)
 * @returns {[number, number, number]} the loose mouth's centre
 */
export function randomDestination(seed, q, y, r, roll, surfaceHeight) {
  const [gx, gz] = hexToWorld(q, r);
  const base = hash4(seed, q * 31 + y, r, roll);
  /** @type {[number, number, number]} */
  let out = [gx, y + PORTAL_LIFT, gz];
  for (let attempt = 0; attempt < 12; attempt++) {
    const h = hash4(base, attempt, 0x51ed, roll);
    const angle = ((h & 0xffff) / 0x10000) * Math.PI * 2;
    const dist = PORTAL_RANDOM_MIN + ((h >>> 16) / 0x10000) * (PORTAL_RANDOM_MAX - PORTAL_RANDOM_MIN);
    const x = gx + Math.cos(angle) * dist;
    const z = gz + Math.sin(angle) * dist;
    const [cq, cr] = worldToHex(x, z);
    const [cx, cz] = hexToWorld(cq, cr);
    const ground = Math.max(surfaceHeight(cq, cr), SEA_LEVEL);
    out = [cx, Math.min(WORLD_HEIGHT - 2, ground + 1 + PORTAL_LOOSE_LIFT), cz];
    if (surfaceHeight(cq, cr) >= SEA_LEVEL && ground + 1 + PORTAL_LOOSE_LIFT + PORTAL_RADIUS < WORLD_HEIGHT) return out;
  }
  return out;
}

/**
 * Join generators two by two in the order they were placed (`seq`): the first with the second, the third with the
 * fourth; an odd one out has no partner. Returns the partner's key for every paired generator's key.
 * @param {Iterable<{ key: string, seq: number }>} generators
 * @returns {Map<string, string>}
 */
export function pairPortals(generators) {
  const list = Array.from(generators);
  list.sort((a, b) => a.seq - b.seq || (a.key < b.key ? -1 : 1));
  /** @type {Map<string, string>} */
  const pairs = new Map();
  for (let i = 0; i + 1 < list.length; i += 2) {
    pairs.set(list[i].key, list[i + 1].key);
    pairs.set(list[i + 1].key, list[i].key);
  }
  return pairs;
}

/**
 * How long a shot's charge holds its field (§110.6): PORTAL_SHOT_MIN_S … PORTAL_SHOT_MAX_S, evenly, for `u` in [0, 1).
 * @param {number} u
 * @returns {number} seconds
 */
export function shotHold(u) {
  const k = Math.max(0, Math.min(1, Number(u) || 0));
  return PORTAL_SHOT_MIN_S + k * (PORTAL_SHOT_MAX_S - PORTAL_SHOT_MIN_S);
}

/**
 * One step of a generator's field: d(field)/dt = (powered − field) / PORTAL_TAU_S, integrated exactly over `dt`.
 * @param {number} field 0..1 @param {boolean} powered @param {number} dt seconds
 * @returns {number}
 */
export function fieldAfter(field, powered, dt) {
  const target = powered ? 1 : 0;
  return target + (field - target) * Math.exp(-Math.max(0, dt) / PORTAL_TAU_S);
}

/** The aperture a field (or the narrower of two) gives: itself, or 0 once the throat has pinched off. */
export function apertureOf(field) {
  return field >= PORTAL_PINCH ? Math.min(1, field) : 0;
}

/**
 * @typedef {Object} Generator
 * @property {string} key
 * @property {number} q
 * @property {number} y
 * @property {number} r
 * @property {number} seq   the order it was placed in (pairing); a shot's number
 * @property {number} roll  how often its loose mouth has snapped or its wormhole has pinched off (unpaired)
 * @property {number} timer seconds until the next snap
 * @property {boolean} powered  its supply at the last update (§110.5)
 * @property {number} field  0..1: its own field, which follows its supply
 * @property {number} open   0..1: its wormhole's aperture (0: no wormhole) — its field, or the narrower of the pair's
 * @property {[number, number, number]} mouth  its mouth's centre
 * @property {[number, number, number]|null} loose  its loose far mouth's centre (unpaired; null until asked for)
 * @property {boolean} shot  §110.6: a shot from the Portal Gun — no generator; `q, y, r` is the cell its mouth is in
 * @property {number} hold   a shot's charge: the seconds it still holds its field (0 for a generator)
 * @property {string|null} mate  the shot a shot is joined to (generators are joined by pairPortals)
 */

/**
 * @typedef {Object} Mouth  one mouth of a wormhole, as it is drawn and walked into
 * @property {string} id       the generator's key, or that key + '~' for its loose far mouth
 * @property {number} x
 * @property {number} y
 * @property {number} z
 * @property {number} tx       the centre of the mouth it is one with
 * @property {number} ty
 * @property {number} tz
 * @property {boolean} paired  joined to another generator (false: one end is loose and wanders)
 * @property {boolean} loose   this is the loose end itself
 * @property {number} version  changes whenever (tx, ty, tz) does (the pictures of the far place must be taken again)
 * @property {number} open     the wormhole's aperture, PORTAL_PINCH..1: the mouth's radius is PORTAL_RADIUS × open
 * @property {number} fade     0..1: a loose wormhole shrinks just before it snaps and grows back after
 */

/**
 * @typedef {Object} PortalEvent  what update() reports
 * @property {'opened'|'collapsed'|'snapped'} type
 * @property {string} key  the generator
 * @property {number} x  the generator's own mouth
 * @property {number} y
 * @property {number} z
 * @property {number} fx  where its far mouth is (was, for 'collapsed' and 'snapped')
 * @property {number} fy
 * @property {number} fz
 * @property {boolean} paired
 * @property {boolean} shot  the mouth is a Portal Gun's shot (§110.6)
 */

/**
 * @typedef {Object} Transit  what going through a mouth does to a traveller
 * @property {number} x  the new position (of the point that was tested)
 * @property {number} y
 * @property {number} z
 * @property {number[]} n   the unit bearing: reflect(v, n) is the traveller's new velocity and look
 * @property {string} from  the mouth's id
 * @property {string} to    the far mouth's id
 */

export class Portals {
  constructor() {
    /** @type {Map<string, Generator>} */
    this.generators = new Map();
    /** @type {Map<string, string>} partner key by key (pairPortals) */
    this.pairs = new Map();
    this._nextSeq = 1;
    /** the next shot's number (§110.6) */
    this._nextShot = 1;
    /** bumps whenever a generator is added or removed, or a wormhole snaps (main's autosave); never for a shot */
    this.version = 0;
    /** the world's seed, as an integer (setSeed) */
    this._seed = 0;
    /** @type {((q: number, r: number) => number)|null} worldgen's terrain height (setWorld) */
    this._surface = null;
    /** @type {Mouth[]} pooled */
    this._mouths = [];
    /** @type {PortalEvent[]} reused by update() */
    this._events = [];
  }

  get size() {
    return this.generators.size;
  }

  /** Forget everything (a new world). */
  clear() {
    this.generators.clear();
    this.pairs.clear();
    this._nextSeq = 1;
    this._nextShot = 1;
    this.version++;
  }

  /**
   * The world this is in: its seed (the wandering mouths' dice) and its generator's terrain height.
   * @param {number|string} seed
   * @param {(q: number, r: number) => number} surfaceHeight
   */
  setWorld(seed, surfaceHeight) {
    let s = 0;
    for (const ch of String(seed)) s = (Math.imul(s, 31) + ch.charCodeAt(0)) | 0;
    this._seed = Number.isInteger(seed) ? /** @type {number} */ (seed) | 0 : s;
    this._surface = surfaceHeight;
    for (const g of this.generators.values()) g.loose = null;
  }

  /** How many Portal Generators are tracked (the shots are not counted). */
  get generatorCount() {
    let n = 0;
    for (const g of this.generators.values()) if (!g.shot) n++;
    return n;
  }

  /**
   * Track the generator at (q, y, r).
   * @param {number} q @param {number} y @param {number} r
   * @param {number} [seq] @param {number} [roll]
   * @returns {boolean} false when tracked already or at PORTAL_MAX
   */
  add(q, y, r, seq = 0, roll = 0) {
    const key = portalKey(q, y, r);
    if (this.generators.has(key) || this.generatorCount >= PORTAL_MAX) return false;
    const [cx, cz] = hexToWorld(q, r);
    const s = seq > 0 ? seq : this._nextSeq;
    this._nextSeq = Math.max(this._nextSeq, s + 1);
    this.generators.set(key, {
      key, q, y, r, seq: s, roll: Math.max(0, roll | 0), timer: PORTAL_WANDER_S, mouth: [cx, y + PORTAL_LIFT, cz], loose: null,
      powered: false, field: 0, open: 0, shot: false, hold: 0, mate: null,
    });
    this._repair();
    return true;
  }

  /**
   * §110.6 — a shot from the Portal Gun: a mouth opens at (x, y, z) with a full field and no generator. The shot's own
   * charge holds the field for `hold` seconds (shotHold); after that nothing feeds it and it leaks away like any field.
   * It is joined to the newest shot still held that has no partner; with none it is unpaired, and its far end is loose
   * (a place drawn from the world's seed, the mouth's cell and the shot's number). At PORTAL_SHOTS_MAX shots still
   * held, the oldest lets go. Shots are never saved.
   * @param {number} x @param {number} y @param {number} z  the mouth's centre
   * @param {number} hold  seconds
   * @returns {Generator} the shot
   */
  shoot(x, y, z, hold) {
    /** @type {Generator[]} */
    const held = [];
    for (const g of this.generators.values()) if (g.shot && g.hold > 0) held.push(g);
    held.sort((a, b) => a.seq - b.seq);
    while (held.length >= PORTAL_SHOTS_MAX) /** @type {Generator} */ (held.shift()).hold = 0;
    let mate = null;
    for (let i = held.length - 1; i >= 0 && !mate; i--) if (!held[i].mate) mate = held[i];
    const seq = this._nextShot++;
    const [q, r] = worldToHex(x, z);
    /** @type {Generator} */
    const g = {
      key: `shot:${seq}`, q, y: Math.floor(y), r, seq, roll: seq, timer: PORTAL_WANDER_S, mouth: [x, y, z], loose: null,
      powered: true, field: 1, open: 0, shot: true, hold: Math.max(0, Number(hold) || 0), mate: mate ? mate.key : null,
    };
    if (mate) {
      mate.mate = g.key;
      mate.loose = null;
    }
    this.generators.set(g.key, g);
    this._pair();
    return g;
  }

  /** Forget the generator at (q, y, r). @returns {boolean} */
  remove(q, y, r) {
    const key = portalKey(q, y, r);
    if (!this.generators.delete(key)) return false;
    this._repair();
    return true;
  }

  /** Work the pairs out again: the generators by their order, the shots by their mates. */
  _pair() {
    /** @type {Generator[]} */
    const placed = [];
    for (const g of this.generators.values()) if (!g.shot) placed.push(g);
    const pairs = pairPortals(placed);
    for (const g of this.generators.values()) {
      if (!g.shot || !g.mate) continue;
      if (this.generators.has(g.mate)) pairs.set(g.key, g.mate);
      else g.mate = null;
    }
    this.pairs = pairs;
  }

  /** A generator was added or taken away: the pairs again, and the save is out of date. */
  _repair() {
    this._pair();
    this.version++;
  }

  /**
   * World.onBlockChange hook — bookkeeping only. A PORTAL_GENERATOR appears: tracked. It disappears: forgotten (the
   * pairs are worked out again from the order of those left). Nothing else matters: not the block under it.
   * @param {number} q @param {number} y @param {number} r
   * @param {number} prev @param {number} next
   */
  onBlockChange(q, y, r, prev, next) {
    if (next === BLOCK.PORTAL_GENERATOR && prev !== BLOCK.PORTAL_GENERATOR) this.add(q, y, r);
    else if (prev === BLOCK.PORTAL_GENERATOR && next !== BLOCK.PORTAL_GENERATOR) this.remove(q, y, r);
  }

  /**
   * Replace the tracked set with every PORTAL_GENERATOR recorded in `edits`, then give them their saved order and
   * snap count (`rows`, export(); a row's fifth number was the tuning of an earlier build and is ignored). A generator
   * the save does not know is ordered after the others, by its cell.
   * @param {Map<string, Map<number, number>>} edits
   * @param {*} rows
   */
  load(edits, rows) {
    this.clear();
    /** @type {Map<string, number[]>} */
    const saved = new Map();
    if (Array.isArray(rows)) {
      for (const row of rows) {
        if (!Array.isArray(row) || row.length < 4 || !row.slice(0, 4).every(Number.isInteger)) continue;
        saved.set(portalKey(row[0], row[1], row[2]), row);
      }
    }
    /** @type {number[][]} */
    const found = [];
    forEachEditedCell(edits, BLOCK.PORTAL_GENERATOR, (q, y, r) => found.push([q, y, r]));
    found.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
    const fresh = [];
    for (const [q, y, r] of found) {
      const row = saved.get(portalKey(q, y, r));
      if (row && row[3] > 0) this.add(q, y, r, row[3], Number.isInteger(row[5]) ? row[5] : 0);
      else fresh.push([q, y, r]);
    }
    for (const [q, y, r] of fresh) this.add(q, y, r);
  }

  /**
   * The save form: [q, y, r, seq, 0, roll] for every generator, in placement order (the 0 is where an earlier build
   * kept the tuning: the row keeps its shape). Shots are not saved. @returns {number[][]}
   */
  export() {
    return Array.from(this.generators.values()).filter((g) => !g.shot).sort((a, b) => a.seq - b.seq)
      .map((g) => [g.q, g.y, g.r, g.seq, 0, g.roll]);
  }

  /** The loose far mouth of an unpaired generator (worked out once per snap). */
  _looseOf(g) {
    if (!g.loose) {
      g.loose = this._surface
        ? randomDestination(this._seed, g.q, g.y, g.r, g.roll, this._surface)
        : [g.mouth[0], g.mouth[1], g.mouth[2]];
    }
    return g.loose;
  }

  /**
   * Set every generator's field (a staged scene, a test): the wormholes are as wide as that at the next update, and go
   * on from there by their supply.
   * @param {number} field 0..1
   */
  stage(field) {
    const f = Math.max(0, Math.min(1, Number(field) || 0));
    for (const g of this.generators.values()) if (!g.shot) g.field = f;
  }

  /** The generator a generator is joined to, or undefined. @returns {Generator|undefined} */
  _partnerOf(g) {
    const partner = this.pairs.get(g.key);
    return partner ? this.generators.get(partner) : undefined;
  }

  /**
   * One frame (§110.5). Every generator's field follows its supply (`powered(g)`: main asks the circuits; with no
   * function every generator is powered); every wormhole's aperture is its field, or the narrower of its pair's. A
   * wormhole whose aperture comes up from nothing has OPENED; one whose aperture falls below PORTAL_PINCH has
   * COLLAPSED (an unpaired one will open somewhere else: its roll moves on). An open unpaired wormhole's loose mouth
   * SNAPS to another place every PORTAL_WANDER_S — not while the mouth `held` (the id of the mouth a traveller is still
   * inside of: the player's `wormhole`) is one of its own: it holds for them.
   * §110.6: a shot's supply is its own charge (`hold` seconds of it, running down); a shot whose wormhole has collapsed
   * is spent and forgotten — and its partner with it, since the pair's aperture was the narrower field.
   * @param {number} dt
   * @param {string} [held]
   * @param {(g: Generator) => boolean} [powered]
   * @returns {PortalEvent[]} what happened (reused: valid until the next call)
   */
  update(dt, held, powered) {
    const events = this._events;
    events.length = 0;
    if (!(dt > 0)) return events;
    for (const g of this.generators.values()) {
      if (g.shot) {
        g.hold = Math.max(0, g.hold - dt);
        g.powered = g.hold > 0;
      } else {
        g.powered = powered ? powered(g) === true : true;
      }
      g.field = fieldAfter(g.field, g.powered, dt);
      if (!g.powered && g.field < PORTAL_PINCH / 4) g.field = 0;
    }
    const report = (type, g, other, far) => {
      events.push({
        type, key: g.key, x: g.mouth[0], y: g.mouth[1], z: g.mouth[2], fx: far[0], fy: far[1], fz: far[2], paired: !!other,
        shot: g.shot,
      });
    };
    /** @type {Generator[]|null} shots whose wormhole collapsed in this call */
    let spent = null;
    for (const g of this.generators.values()) {
      const other = this._partnerOf(g);
      const was = g.open;
      g.open = apertureOf(other ? Math.min(g.field, other.field) : g.field);
      if (was === 0 && g.open === 0) continue;
      if (was === 0) {
        g.timer = PORTAL_WANDER_S;
        report('opened', g, other, other ? other.mouth : this._looseOf(g));
      } else if (g.open === 0) {
        report('collapsed', g, other, other ? other.mouth : this._looseOf(g));
        if (g.shot) {
          (spent ??= []).push(g);
          continue;
        }
        if (!other) {
          // nothing remembers where an unheld far end was: it opens somewhere else
          g.roll++;
          g.loose = null;
        }
        this.version++;
        continue;
      }
      if (other) {
        g.timer = PORTAL_WANDER_S;
        continue;
      }
      if (held === g.key || held === `${g.key}~`) continue;
      g.timer -= dt;
      if (g.timer > 0) continue;
      report('snapped', g, undefined, this._looseOf(g));
      g.timer = PORTAL_WANDER_S;
      g.roll++;
      g.loose = null;
      if (!g.shot) this.version++;
    }
    if (spent) {
      for (const g of spent) this.generators.delete(g.key);
      this._pair();
    }
    return events;
  }

  /**
   * Every OPEN mouth whose centre is within `range` of (x, y, z): each generator's own, and an unpaired generator's
   * loose far end. A generator with no wormhole (no power, or none at its partner) has no mouth. The objects are
   * pooled: they stay valid until the next call.
   * @param {number} x @param {number} y @param {number} z
   * @param {number} range
   * @param {Mouth[]} [out]
   * @returns {Mouth[]}
   */
  mouths(x, y, z, range, out = []) {
    out.length = 0;
    const r2 = range * range;
    let n = 0;
    const put = (id, c, t, paired, loose, version, open, fade) => {
      if ((c[0] - x) ** 2 + (c[1] - y) ** 2 + (c[2] - z) ** 2 > r2) return;
      let m = this._mouths[n];
      if (!m) this._mouths[n] = m = /** @type {Mouth} */ ({});
      n++;
      m.id = id;
      m.x = c[0];
      m.y = c[1];
      m.z = c[2];
      m.tx = t[0];
      m.ty = t[1];
      m.tz = t[2];
      m.paired = paired;
      m.loose = loose;
      m.version = version;
      m.open = open;
      m.fade = fade;
      out.push(m);
    };
    for (const g of this.generators.values()) {
      if (!(g.open > 0)) continue;
      const other = this._partnerOf(g);
      if (other) {
        put(g.key, g.mouth, other.mouth, true, false, other.seq * 4096 + g.seq, g.open, 1);
        continue;
      }
      const far = this._looseOf(g);
      // it shrinks over the last second before a snap and grows back over the first after it
      const fade = Math.max(0, Math.min(1, g.timer, PORTAL_WANDER_S - g.timer + 0.15));
      put(g.key, g.mouth, far, false, false, g.roll, g.open, fade);
      put(`${g.key}~`, far, g.mouth, false, true, g.roll, g.open, fade);
    }
    return out;
  }

  /**
   * Does the point (x, y, z) of traveller `who` go through a mouth this frame? It does when it is inside an open
   * mouth's sphere (radius PORTAL_RADIUS × the aperture) and did not just come out of it: a traveller that has come
   * out of a mouth must first leave it by PORTAL_REARM before it can go in again (`who.wormhole` holds that mouth's id
   * meanwhile). A body passes only a throat at least PORTAL_PASS wide; `small` things (a thrown item) pass any. The
   * result is the wormhole's map applied to the point; the caller applies `reflect(·, n)` to the traveller's velocity
   * and look.
   * @param {{ wormhole?: string }} who  the traveller (the player, a loose item)
   * @param {number} x @param {number} y @param {number} z
   * @param {Transit} [out]
   * @param {boolean} [small]
   * @returns {Transit|null}
   */
  transit(who, x, y, z, out = /** @type {Transit} */ ({ x: 0, y: 0, z: 0, n: [0, 1, 0], from: '', to: '' }), small = false) {
    if (this.generators.size === 0) {
      who.wormhole = undefined;
      return null;
    }
    const was = who.wormhole;
    const out2 = (PORTAL_RADIUS + PORTAL_REARM) ** 2;
    let still = false;
    for (const g of this.generators.values()) {
      if (!(g.open > 0)) continue;
      const passable = small || g.open >= PORTAL_PASS;
      const R2 = (PORTAL_RADIUS * g.open) ** 2;
      const other = this._partnerOf(g);
      const far = other ? other.mouth : this._looseOf(g);
      const farId = other ? other.key : `${g.key}~`;
      for (let end = 0; end < (other ? 1 : 2); end++) {
        const c = end === 0 ? g.mouth : far;
        const t = end === 0 ? far : g.mouth;
        const id = end === 0 ? g.key : farId;
        const toId = end === 0 ? farId : g.key;
        const dx = x - c[0];
        const dy = y - c[1];
        const dz = z - c[2];
        const d2 = dx * dx + dy * dy + dz * dz;
        if (was === id) {
          if (d2 < out2) still = true;
          continue;
        }
        if (d2 >= R2 || was !== undefined || !passable) continue;
        const d = Math.sqrt(d2);
        if (d > 1e-6) {
          out.n[0] = dx / d;
          out.n[1] = dy / d;
          out.n[2] = dz / d;
        } else {
          out.n[0] = 0;
          out.n[1] = 1;
          out.n[2] = 0;
        }
        out.x = t[0] + dx;
        out.y = t[1] + dy;
        out.z = t[2] + dz;
        out.from = id;
        out.to = toId;
        who.wormhole = toId;
        return out;
      }
    }
    if (was !== undefined && !still) who.wormhole = undefined;
    return null;
  }

  /**
   * What the generator at (q, y, r) is doing, for the hint (main puts the circuit's reading of its supply before it):
   * 'joined to (12, 70, -3), 240 m away', 'unpaired: the far end moves on in 12 s', 'closed: no power',
   * 'no wormhole: its partner at (12, 70, -3) has no power'.
   * @returns {string|null}
   */
  describe(q, y, r) {
    const g = this.generators.get(portalKey(q, y, r));
    if (!g || g.shot) return null;
    const other = this._partnerOf(g);
    const where = other ? `(${other.q}, ${other.y}, ${other.r})` : '';
    if (g.open === 0) {
      if (!g.powered) return other ? `closed: no power · its partner is at ${where}` : 'closed: no power · unpaired';
      if (other && !other.powered) return `no wormhole: its partner at ${where} has no power`;
      return 'opening';
    }
    const state = g.open < PORTAL_PASS ? (g.powered && (!other || other.powered) ? 'opening · ' : 'collapsing · ') : '';
    if (other) {
      const d = Math.round(Math.hypot(other.mouth[0] - g.mouth[0], other.mouth[1] - g.mouth[1], other.mouth[2] - g.mouth[2]));
      return `${state}joined to ${where}, ${d} m away`;
    }
    return `${state}unpaired: the far end moves on in ${Math.max(1, Math.ceil(g.timer))} s`;
  }
}
