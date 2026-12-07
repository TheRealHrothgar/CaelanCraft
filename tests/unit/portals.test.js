// Unit tests for §110: Portal Generators and their wormholes (src/portals.js), the mouths' renderer
// (src/portalRenderer.js) and the save form (storage.normalizePortalsJSON).
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { BLOCK, isPlaceable, isSolid } from '../../src/blocks.js';
import {
  PORTAL_RADIUS, PORTAL_LIFT, PORTAL_LOOSE_LIFT, PORTAL_REARM, PORTAL_WANDER_S, PORTAL_RANDOM_MIN, PORTAL_RANDOM_MAX,
  PORTAL_MAX, PORTAL_MAX_DRAWN, PORTAL_LIVE_MAX, PORTAL_VIEW_RANGE, PORTAL_VIEW_CHUNKS, PORTAL_TAU_S, PORTAL_PINCH, PORTAL_PASS,
  PORTAL_MIN_V, PORTAL_AMPS, BATTERY_CAPACITY, CIRCUIT_TICK_S, SEA_LEVEL, CHUNK_SIZE,
  PORTAL_SHOT_MIN_S, PORTAL_SHOT_MAX_S, PORTAL_SHOTS_MAX,
} from '../../src/config.js';
import {
  Portals, portalKey, mirrorPoint, reflect, lookVector, lookAngles, randomDestination, pairPortals, fieldAfter, apertureOf,
  shotHold, PORTAL_GUN_KEY,
} from '../../src/portals.js';
import { getItem } from '../../src/items.js';
import { MODELS } from '../../src/circuitGeometry.js';
import {
  createPortalRenderer, faceOrder, PORTAL_FRAGMENT_SHADER, PORTAL_RIM_PAIRED, PORTAL_RIM_LOOSE, PORTAL_SEEN_S,
} from '../../src/portalRenderer.js';
import { CUBE_FACE_DIRS, CUBE_FACE_UPS } from '../../src/renderer.js';
import { partOf, isPart, liveFaces } from '../../src/circuitParts.js';
import { partKey } from '../../src/circuitStore.js';
import { World } from '../../src/world.js';
import { hexToWorld } from '../../src/hex.js';
import { chunkKey, localIndex } from '../../src/coords.js';
import { normalizePortalsJSON } from '../../src/storage.js';
import { makeCircuitWorld, FLOOR } from '../helpers/circuitWorld.js';

const B = BLOCK;

/**
 * Portals in a flat dry world (ground top at y = 70), with a block map (`place` also sets the block under the
 * generator, which no longer matters: §110.2). `open()` brings every field up at once (stage) and takes the smallest of
 * steps, so every wormhole that can be open is, at full width.
 */
function setup() {
  const cells = new Map();
  const getBlock = (q, y, r) => cells.get(portalKey(q, y, r)) ?? B.AIR;
  const portals = new Portals();
  portals.setWorld(1234, () => 70);
  const place = (q, y, r, base) => {
    cells.set(portalKey(q, y - 1, r), base);
    cells.set(portalKey(q, y, r), B.PORTAL_GENERATOR);
    portals.onBlockChange(q, y, r, B.AIR, B.PORTAL_GENERATOR);
  };
  const open = () => {
    portals.stage(1);
    return portals.update(1e-9);
  };
  return { portals, cells, getBlock, place, open };
}

describe('the block', () => {
  it('Portal Generator 180: a solid block that can be placed; Hawking Seed 179 before it', () => {
    expect([B.HAWKING_SEED, B.PORTAL_GENERATOR]).toEqual([179, 180]);
    expect(isPlaceable(B.PORTAL_GENERATOR) && isSolid(B.PORTAL_GENERATOR)).toBe(true);
  });
});

describe('the wormhole’s one map (§110.1)', () => {
  it('mirrorPoint: the same bearing and distance from the far mouth', () => {
    expect(mirrorPoint([1, 2, 3], [0, 2, 0], [100, 50, -7])).toEqual([101, 50, -4]);
  });
  it('reflect: the part along the bearing is turned about, the rest kept; it is its own inverse', () => {
    expect(reflect([-3, 1, 2], [1, 0, 0])).toEqual([3, 1, 2]); // in from the east, out to the east
    const n = [0.6, 0, 0.8];
    const v = [1.5, -2, 0.25];
    const back = reflect(reflect(v, n), n);
    for (let i = 0; i < 3; i++) expect(back[i]).toBeCloseTo(v[i], 12);
    expect(Math.hypot(...reflect(v, n))).toBeCloseTo(Math.hypot(...v), 12); // speed kept
  });
  it('lookVector and lookAngles are inverses; a traveller comes out looking the way it now moves', () => {
    for (const [yaw, pitch] of [[0, 0], [1.2, 0.4], [-2.5, -0.9], [Math.PI / 2, 0]]) {
      const [y2, p2] = lookAngles(lookVector(yaw, pitch));
      expect(Math.cos(y2 - yaw)).toBeCloseTo(1, 12);
      expect(p2).toBeCloseTo(pitch, 12);
    }
    expect(lookVector(0, 0)).toEqual([-0, 0, -1]); // yaw 0 looks along −Z
    // walking in along −Z through the mouth's +Z side: out looking along +Z
    const [yaw] = lookAngles(reflect(lookVector(0, 0), [0, 0, 1]));
    expect(Math.abs(yaw)).toBeCloseTo(Math.PI, 12);
  });
});

describe('pairing by the order placed (§110.2)', () => {
  it('generators are joined two by two in the order they were placed, whatever they stand on; the odd one out is unpaired', () => {
    const pairs = pairPortals([
      { key: 'c', seq: 3 }, { key: 'a', seq: 1 }, { key: 'b', seq: 2 }, { key: 'd', seq: 4 }, { key: 'e', seq: 5 },
    ]);
    expect(Object.fromEntries(pairs)).toEqual({ a: 'b', b: 'a', c: 'd', d: 'c' }); // e is unpaired
    expect(pairPortals([{ key: 'x', seq: 9 }]).size).toBe(0);
  });
  it('the tracker follows the blocks: placing joins, taking one away closes the order up; the block underneath is nothing', () => {
    const { portals, cells, place } = setup();
    place(0, 71, 0, B.GOLD_BLOCK);
    expect(portals.size).toBe(1);
    expect(portals.pairs.size).toBe(0);
    place(40, 71, 0, B.STONE); // on a different block: joined all the same
    expect(Object.fromEntries(portals.pairs)).toEqual({ '0,71,0': '40,71,0', '40,71,0': '0,71,0' });
    place(90, 71, -30, B.OAK_PLANKS);
    expect(portals.pairs.size).toBe(2); // the third waits for a fourth
    // the block under a generator changes: nothing happens (an earlier build retuned it)
    const v = portals.version;
    cells.set(portalKey(40, 70, 0), B.GOLD_BLOCK);
    portals.onBlockChange(40, 70, 0, B.STONE, B.GOLD_BLOCK);
    expect(portals.version).toBe(v);
    expect(portals.pairs.size).toBe(2);
    place(-50, 71, 9, B.SAND);
    expect(portals.pairs.get('90,71,-30')).toBe('-50,71,9');
    // take the first away: the order closes up — (40) with (90), and (−50) is unpaired
    portals.onBlockChange(0, 71, 0, B.PORTAL_GENERATOR, B.AIR);
    expect(Object.fromEntries(portals.pairs)).toEqual({ '90,71,-30': '40,71,0', '40,71,0': '90,71,-30' });
    // not powered yet: nothing is open
    expect(portals.describe(90, 71, -30)).toBe('closed: no power · its partner is at (40, 71, 0)');
    expect(portals.describe(-50, 71, 9)).toBe('closed: no power · unpaired');
    portals.stage(1);
    portals.update(1e-9);
    expect(portals.describe(90, 71, -30)).toMatch(/^joined to \(40, 71, 0\), \d+ m away$/);
    expect(portals.describe(-50, 71, 9)).toBe(`unpaired: the far end moves on in ${PORTAL_WANDER_S} s`);
    expect(portals.describe(1, 1, 1)).toBeNull();
  });
  it('at most PORTAL_MAX generators are tracked', () => {
    const { portals } = setup();
    for (let i = 0; i < PORTAL_MAX + 3; i++) portals.add(i * 3, 71, 0);
    expect(portals.size).toBe(PORTAL_MAX);
    expect(portals.add(0, 71, 0)).toBe(false);
  });
});

describe('going through (§110.1, §110.3)', () => {
  it('a mouth is a sphere PORTAL_RADIUS wide, PORTAL_LIFT above the bottom of the generator’s cell: standing on the generator is inside it', () => {
    const { portals, place, open } = setup();
    place(0, 71, 0, B.GOLD_BLOCK);
    place(100, 80, 20, B.GOLD_BLOCK);
    expect(portals.transit({}, hexToWorld(0, 0)[0], 72.9, hexToWorld(0, 0)[1])).toBeNull(); // no power, no wormhole
    open();
    const [ax, az] = hexToWorld(0, 0);
    const [bx, bz] = hexToWorld(100, 20);
    const who = {};
    // standing on the generator: feet at 72, the middle of the body at 72.9 — 0.6 under the mouth's centre
    const t = portals.transit(who, ax, 72.9, az);
    expect(t).toMatchObject({ x: bx, y: 80 + PORTAL_LIFT - 0.6, z: bz, from: '0,71,0', to: '100,80,20' });
    expect(t.y - 0.9).toBeCloseTo(81, 12); // … feet on top of the far generator
    expect(t.n).toEqual([0, -1, 0]);
    expect(who.wormhole).toBe('100,80,20');
    // it has come out and is still inside the far mouth: nothing happens until it has left by PORTAL_REARM
    expect(portals.transit(who, t.x, t.y, t.z)).toBeNull();
    expect(portals.transit(who, bx + PORTAL_RADIUS + PORTAL_REARM - 0.1, 80 + PORTAL_LIFT, bz)).toBeNull();
    expect(who.wormhole).toBe('100,80,20');
    expect(portals.transit(who, bx + PORTAL_RADIUS + PORTAL_REARM + 0.1, 80 + PORTAL_LIFT, bz)).toBeNull();
    expect(who.wormhole).toBeUndefined();
    // back in from the east side, 0.5 from the centre: out on the east side of the first mouth
    const back = portals.transit(who, bx + 0.5, 80 + PORTAL_LIFT, bz);
    expect(back).toMatchObject({ x: ax + 0.5, y: 71 + PORTAL_LIFT, z: az, from: '100,80,20', to: '0,71,0' });
    expect(back.n[0]).toBeCloseTo(1, 12);
    expect(reflect([-4, 0, 0], back.n)).toEqual([4, 0, 0]); // walking west into it: walking east out of it
    // outside every mouth: nothing
    expect(portals.transit({}, ax + PORTAL_RADIUS + 0.01, 71 + PORTAL_LIFT, az)).toBeNull();
  });
  it('an unpaired generator has a loose far mouth that can be walked into and leads back', () => {
    const { portals, place, open } = setup();
    place(0, 71, 0, B.STONE);
    expect(portals.mouths(0, 72, 0, 1e6)).toEqual([]); // closed: no mouth at all
    open();
    const mouths = portals.mouths(0, 72, 0, 1e6);
    expect(mouths.map((m) => [m.id, m.paired, m.loose])).toEqual([['0,71,0', false, false], ['0,71,0~', false, true]]);
    const far = mouths[1];
    expect(far.y).toBe(70 + 1 + PORTAL_LOOSE_LIFT); // floating over the ground there
    const d = Math.hypot(far.x - mouths[0].x, far.z - mouths[0].z);
    expect(d).toBeGreaterThanOrEqual(PORTAL_RANDOM_MIN - 1);
    expect(d).toBeLessThanOrEqual(PORTAL_RANDOM_MAX + 1);
    expect([mouths[0].tx, mouths[0].ty, mouths[0].tz]).toEqual([far.x, far.y, far.z]);
    const who = {};
    const [ax, az] = hexToWorld(0, 0);
    const out = portals.transit(who, ax, 72.9, az);
    expect(out).toMatchObject({ x: far.x, y: far.y - 0.6, z: far.z, to: '0,71,0~' });
    expect(out.y - 0.9).toBeCloseTo(71, 12); // feet on the ground under the loose mouth
    who.wormhole = undefined;
    const back = portals.transit(who, far.x + 0.3, far.y, far.z);
    expect(back).toMatchObject({ y: 71 + PORTAL_LIFT, from: '0,71,0~', to: '0,71,0' });
    expect(back.x).toBeCloseTo(ax + 0.3, 9);
  });
});

describe('the wandering far mouth (§110.2)', () => {
  it('randomDestination: drawn from the seed, the cell and the snap count; the same again for the same world; dry land when there is some', () => {
    const flat = () => 70;
    const a = randomDestination(99, 3, 71, -4, 0, flat);
    expect(randomDestination(99, 3, 71, -4, 0, flat)).toEqual(a);
    expect(randomDestination(99, 3, 71, -4, 1, flat)).not.toEqual(a);
    expect(randomDestination(100, 3, 71, -4, 0, flat)).not.toEqual(a);
    expect(randomDestination(99, 4, 71, -4, 0, flat)).not.toEqual(a);
    const [gx, gz] = hexToWorld(3, -4);
    for (let roll = 0; roll < 200; roll++) {
      const [x, y, z] = randomDestination(7, 3, 71, -4, roll, flat);
      const d = Math.hypot(x - gx, z - gz);
      expect(d).toBeGreaterThan(PORTAL_RANDOM_MIN - 1);
      expect(d).toBeLessThan(PORTAL_RANDOM_MAX + 1);
      expect(y).toBe(71 + PORTAL_LOOSE_LIFT);
    }
    // half the world is sea (east): the loose mouth comes down on land whenever one of its 12 tries finds some
    const coast = (q) => (q > 0 ? SEA_LEVEL - 9 : 70);
    let dry = 0;
    for (let roll = 0; roll < 100; roll++) if (randomDestination(7, 0, 71, 0, roll, coast)[1] === 71 + PORTAL_LOOSE_LIFT) dry++;
    expect(dry).toBeGreaterThanOrEqual(99);
    // all sea: it floats over the water
    expect(randomDestination(7, 0, 71, 0, 0, () => 20)[1]).toBe(SEA_LEVEL + 1 + PORTAL_LOOSE_LIFT);
  });
  it('snaps every PORTAL_WANDER_S — not while a traveller is still inside one of its mouths; a pair never wanders', () => {
    const { portals, place, open } = setup();
    place(0, 71, 0, B.STONE);
    expect(open().map((e) => e.type)).toEqual(['opened']);
    const first = portals.mouths(0, 0, 0, 1e9)[1];
    const before = [first.id, first.x, first.z];
    expect(portals.update(PORTAL_WANDER_S - 0.5)).toEqual([]);
    expect(portals.mouths(0, 0, 0, 1e9)[1].fade).toBeCloseTo(0.5, 6); // shrinking before the snap
    expect(portals.update(1, '0,71,0~')).toEqual([]); // held for the traveller
    const v = portals.version;
    const events = portals.update(1);
    expect(events.map((e) => [e.type, e.key, e.paired])).toEqual([['snapped', '0,71,0', false]]);
    expect([events[0].fx, events[0].fz]).toEqual([before[1], before[2]]); // where the far end was
    expect(portals.version).toBe(v + 1);
    const after = portals.mouths(0, 0, 0, 1e9)[1];
    expect([after.id, after.x, after.z]).not.toEqual(before);
    expect(after.version).toBe(1);
    place(50, 71, 0, B.STONE); // now it is one of a pair: the new end has no field yet, so the wormhole it had is gone …
    expect(portals.update(1e-9).map((e) => [e.type, e.key])).toEqual([['collapsed', '0,71,0']]);
    expect(portals.generators.get('0,71,0').roll).toBe(1); // (a pair has no loose end to move on)
    portals.stage(1);
    expect(portals.update(10 * PORTAL_WANDER_S).map((e) => e.type)).toEqual(['opened', 'opened']); // … and the pair opens; it never wanders
    const pair = portals.mouths(0, 0, 0, 1e9);
    expect(pair.map((m) => [m.paired, m.loose, m.open, m.fade])).toEqual([[true, false, 1, 1], [true, false, 1, 1]]);
    expect(portals.update(0)).toEqual([]);
  });
});

describe('saving (§110.4)', () => {
  it('export / load keep the order and the snap count, so the same pairs come back; an old row\'s tuning is ignored', () => {
    const { portals, place } = setup();
    place(5, 71, 5, B.GOLD_BLOCK);
    place(-20, 71, 3, B.STONE);
    place(30, 71, -9, B.GOLD_BLOCK);
    portals.update(PORTAL_WANDER_S); // the odd one out (the third) snaps once
    const rows = portals.export();
    expect(rows).toEqual([[5, 71, 5, 1, 0, 0], [-20, 71, 3, 2, 0, 0], [30, 71, -9, 3, 0, 1]]);
    const edits = new Map();
    for (const [q, y, r] of rows) {
      const cq = Math.floor(q / CHUNK_SIZE);
      const cr = Math.floor(r / CHUNK_SIZE);
      const k = chunkKey(cq, cr);
      if (!edits.has(k)) edits.set(k, new Map());
      edits.get(k).set(localIndex(q - cq * CHUNK_SIZE, y, r - cr * CHUNK_SIZE), B.PORTAL_GENERATOR);
    }
    const again = new Portals();
    again.setWorld(1234, () => 70);
    again.load(edits, rows);
    expect(again.export()).toEqual(rows);
    expect(Object.fromEntries(again.pairs)).toEqual(Object.fromEntries(portals.pairs));
    expect(again.mouths(0, 0, 0, 1e9)).toEqual([]); // a field is not saved: the wormholes open again by their supply
    again.stage(1);
    again.update(1e-9);
    const rowsOf = (p) => p.mouths(0, 0, 0, 1e9).map((m) => [m.id, m.x, m.y, m.z].join(' ')).sort();
    expect(rowsOf(again)).toEqual(rowsOf(portals)); // the same mouths in the same places, the loose end included
    // a save of the build that tuned by the block underneath (gold 41, stone 1, gold 41): the tunings are dropped and
    // the order alone joins them — the first with the second
    const old = new Portals();
    old.load(edits, [[5, 71, 5, 1, B.GOLD_BLOCK, 0], [-20, 71, 3, 2, B.STONE, 1], [30, 71, -9, 3, B.GOLD_BLOCK, 0]]);
    expect(old.export()).toEqual([[5, 71, 5, 1, 0, 0], [-20, 71, 3, 2, 0, 1], [30, 71, -9, 3, 0, 0]]);
    expect(old.pairs.get('5,71,5')).toBe('-20,71,3');
    // a generator the save does not know (an older save): ordered after the others
    const fresh = new Portals();
    fresh.load(edits, [rows[0]]);
    expect(fresh.export()).toEqual([[5, 71, 5, 1, 0, 0], [-20, 71, 3, 2, 0, 0], [30, 71, -9, 3, 0, 0]]);
    // a generator in the save that is no longer in the world is forgotten
    fresh.load(new Map(), rows);
    expect(fresh.size).toBe(0);
  });
  it('normalizePortalsJSON keeps well-formed rows and drops the rest with a warning', () => {
    const warnings = [];
    expect(normalizePortalsJSON([[1, 2, 3, 1, 45, 2], [1, 2, 3, 2], [4, 5, 6, 0], 'x', [7, 8, 9, 3, 999, -1], [1.5, 0, 0, 1]], warnings)).toEqual([
      [1, 2, 3, 1, 45, 2], [7, 8, 9, 3, 0, 0],
    ]);
    expect(warnings).toEqual(['portals: 4 malformed or surplus rows dropped']);
    expect(normalizePortalsJSON(null)).toEqual([]);
  });
});

describe('power holds a wormhole open (§110.5)', () => {
  it('the field follows the supply: 1 − e^(−t/τ) up, e^(−t/τ) down; the aperture is the field, or nothing below PORTAL_PINCH', () => {
    expect(fieldAfter(0, true, PORTAL_TAU_S)).toBeCloseTo(1 - 1 / Math.E, 12);
    expect(fieldAfter(1, false, PORTAL_TAU_S)).toBeCloseTo(1 / Math.E, 12);
    expect(fieldAfter(fieldAfter(0.3, true, 0.4), true, 0.7)).toBeCloseTo(fieldAfter(0.3, true, 1.1), 12); // however the time is cut up
    expect(fieldAfter(0.6, false, 0)).toBe(0.6);
    expect([apertureOf(1), apertureOf(PORTAL_PINCH), apertureOf(PORTAL_PINCH - 1e-9), apertureOf(0)]).toEqual([1, PORTAL_PINCH, 0, 0]);
    expect(PORTAL_PINCH).toBeLessThan(PORTAL_PASS);
  });
  it('an unpaired wormhole opens when its generator is powered, lets a body through once it is PORTAL_PASS wide, and pinches off without power — to open somewhere else', () => {
    const { portals, place } = setup();
    place(0, 71, 0, B.STONE);
    let on = true;
    const powered = () => on;
    const [ax, az] = hexToWorld(0, 0);
    const step = (seconds) => {
      const seen = [];
      for (let t = 0; t < seconds - 1e-9; t += 0.05) for (const e of portals.update(0.05, undefined, powered)) seen.push(e.type);
      return seen;
    };
    // up: open from PORTAL_PINCH on (a few frames), passable from PORTAL_PASS on (τ·ln 2 ≈ 1.04 s)
    expect(step(0.2)).toEqual(['opened']);
    const g = portals.generators.get('0,71,0');
    expect(g.powered).toBe(true);
    expect(g.open).toBeCloseTo(1 - Math.exp(-0.2 / PORTAL_TAU_S), 9);
    expect(portals.mouths(0, 72, 0, 1e9).map((m) => m.open)).toEqual([g.open, g.open]);
    expect(portals.describe(0, 71, 0)).toMatch(/^opening · unpaired/);
    expect(portals.transit({}, ax, 71 + PORTAL_LIFT, az)).toBeNull(); // too narrow for a body …
    expect(portals.transit({}, ax, 71 + PORTAL_LIFT, az, undefined, true)).not.toBeNull(); // … not for a thrown thing
    expect(portals.transit({}, ax + PORTAL_RADIUS * g.open + 0.01, 71 + PORTAL_LIFT, az, undefined, true)).toBeNull(); // the mouth is that small
    step(PORTAL_TAU_S * Math.log(2) - 0.2 + 0.1);
    expect(g.open).toBeGreaterThanOrEqual(PORTAL_PASS);
    expect(portals.transit({}, ax, 71 + PORTAL_LIFT, az)).not.toBeNull();
    step(8);
    expect(g.open).toBeGreaterThan(0.99);
    const far = portals.mouths(0, 72, 0, 1e9)[1];
    const farAt = [far.x, far.z];
    // down: the supply fails. Impassable after τ·ln 2, gone after τ·ln(1 / PORTAL_PINCH) ≈ 4.5 s
    on = false;
    const v = portals.version;
    expect(step(1.2)).toEqual([]);
    expect(g.open).toBeLessThan(PORTAL_PASS);
    expect(portals.describe(0, 71, 0)).toMatch(/^collapsing · unpaired/);
    expect(portals.transit({}, ax, 71 + PORTAL_LIFT, az)).toBeNull();
    const gone = PORTAL_TAU_S * Math.log(1 / PORTAL_PINCH);
    expect(gone).toBeGreaterThan(4.4);
    expect(gone).toBeLessThan(4.6);
    expect(step(gone - 1.2 - 0.1)).toEqual([]);
    expect(step(0.25)).toEqual(['collapsed']);
    expect([g.open, g.roll, portals.version]).toEqual([0, 1, v + 1]);
    expect(portals.mouths(0, 72, 0, 1e9)).toEqual([]);
    expect(portals.describe(0, 71, 0)).toBe('closed: no power · unpaired');
    expect(step(60)).toEqual([]); // and it stays shut for as long as there is no power: nothing lives on by itself
    // power again: it opens — somewhere else
    on = true;
    expect(step(1)).toEqual(['opened']);
    const again = portals.mouths(0, 72, 0, 1e9)[1];
    expect([again.x, again.z]).not.toEqual(farAt);
  });
  it('a pair is one throat held at both ends: as wide as its weaker field, and gone when either end loses its supply', () => {
    const { portals, place } = setup();
    place(0, 71, 0, B.GOLD_BLOCK);
    place(60, 71, 0, B.GOLD_BLOCK);
    const supply = { '0,71,0': true, '60,71,0': false };
    const powered = (g) => supply[g.key];
    const step = (seconds) => {
      const seen = [];
      for (let t = 0; t < seconds - 1e-9; t += 0.05) for (const e of portals.update(0.05, undefined, powered)) seen.push(`${e.type} ${e.key}`);
      return seen;
    };
    expect(step(10)).toEqual([]); // one end powered: no wormhole
    expect(portals.mouths(0, 72, 0, 1e9)).toEqual([]);
    expect(portals.generators.get('0,71,0').field).toBeGreaterThan(0.99);
    expect(portals.describe(0, 71, 0)).toBe('no wormhole: its partner at (60, 71, 0) has no power');
    expect(portals.describe(60, 71, 0)).toBe('closed: no power · its partner is at (0, 71, 0)');
    supply['60,71,0'] = true;
    expect(step(0.2)).toEqual(['opened 0,71,0', 'opened 60,71,0']);
    const a = portals.generators.get('0,71,0');
    const b = portals.generators.get('60,71,0');
    expect(a.open).toBe(b.open);
    expect(a.open).toBeCloseTo(b.field, 12); // the weaker field
    step(10);
    expect(portals.mouths(0, 72, 0, 1e9).map((m) => [m.id, m.paired, m.open > 0.99])).toEqual([['0,71,0', true, true], ['60,71,0', true, true]]);
    supply['0,71,0'] = false;
    expect(step(5)).toEqual(['collapsed 0,71,0', 'collapsed 60,71,0']);
    expect([a.roll, b.roll]).toEqual([0, 0]); // a pair comes back as the same pair
    expect(portals.mouths(0, 72, 0, 1e9)).toEqual([]);
  });
  it('the Portal Generator is a circuit load: 4.5 V and 6 A through a wire from a battery, earthed; the battery runs down in ten minutes', () => {
    const p = partOf(B.PORTAL_GENERATOR);
    expect(p).toMatchObject({ key: 'portal', role: 'load', vMin: PORTAL_MIN_V, amps: PORTAL_AMPS, earth: true, input: false, control: false, fields: ['l'] });
    expect([PORTAL_MIN_V, PORTAL_AMPS]).toEqual([4.5, 6]);
    expect(isPart(B.PORTAL_GENERATOR)).toBe(true);
    expect(liveFaces(B.PORTAL_GENERATOR).length).toBe(7); // a wire on any face but the bottom, which is its earth
    expect(BATTERY_CAPACITY / PORTAL_AMPS).toBe(600); // seconds
    const env = makeCircuitWorld();
    const c = env.circuits;
    env.put(0, 0, B.PORTAL_GENERATOR);
    env.ticks(2);
    expect(c.loadPowered(0, FLOOR, 0)).toBe(false);
    expect(c.hintFor(0, FLOOR, 0)).toBe('Portal Generator · 0 V (needs 4.5 V)');
    // a battery that merely touches it feeds nothing: a wire joins them
    env.put(1, 0, B.VOLTAIC_BATTERY);
    env.ticks(2);
    expect(c.loadPowered(0, FLOOR, 0)).toBe(false);
    env.world.setBlock(1, FLOOR, 0, B.AIR);
    env.put(1, 0, B.COPPER_WIRE);
    env.put(2, 0, B.VOLTAIC_BATTERY);
    env.ticks(2);
    expect(c.loadPowered(0, FLOOR, 0)).toBe(true);
    expect(c.hintFor(0, FLOOR, 0)).toMatch(/^Portal Generator · 5\.\d+ V · powered$/); // 6 V less the wire's drop at 6 A
    expect(c.probe(0, FLOOR, 0).state).toBe('powered');
    // it drains the battery at PORTAL_AMPS
    const charge = () => env.store.get(partKey(2, FLOOR, 0))?.c ?? BATTERY_CAPACITY;
    const before = charge();
    env.ticks(200);
    expect(before - charge()).toBeCloseTo(PORTAL_AMPS * 200 * CIRCUIT_TICK_S, 6);
    // a flat battery: no power — nothing holds the wormhole
    env.store.setCharge(2, FLOOR, 0, 0);
    env.world.setBlock(1, FLOOR, 0, B.AIR); // (re-solve: take the wire out and put it back)
    env.put(1, 0, B.COPPER_WIRE);
    env.ticks(2);
    expect(c.loadPowered(0, FLOOR, 0)).toBe(false);
    // a Selenium Panel's 3 V is not enough, in full sun
    env.world.setBlock(2, FLOOR, 0, B.AIR);
    env.put(2, 0, B.SELENIUM_PANEL);
    env.fx.daylight = 1;
    env.ticks(40);
    expect(c.loadPowered(0, FLOOR, 0)).toBe(false);
    expect(c.hintFor(0, FLOOR, 0)).toMatch(/\(needs 4\.5 V\)$/);
    // circuits off: no power anywhere; a cell that is no load: false
    env.world.setBlock(2, FLOOR, 0, B.AIR);
    env.put(2, 0, B.VOLTAIC_BATTERY);
    env.ticks(2);
    expect(c.loadPowered(0, FLOOR, 0)).toBe(true);
    expect(c.loadPowered(2, FLOOR, 0)).toBe(false);
    expect(c.loadPowered(9, FLOOR, 9)).toBe(false);
    c.setEnabled(false);
    expect(c.loadPowered(0, FLOOR, 0)).toBe(false);
  });
  it('a generator standing on wood is not earthed, and so not powered', () => {
    const env = makeCircuitWorld();
    env.put(0, 0, B.OAK_PLANKS);
    env.put(0, 0, B.PORTAL_GENERATOR, FLOOR + 1);
    env.put(1, 0, B.OAK_PLANKS);
    env.put(1, 0, B.COPPER_WIRE, FLOOR + 1);
    env.put(2, 0, B.GOLD_BLOCK);
    env.put(2, 0, B.VOLTAIC_BATTERY, FLOOR + 1);
    env.ticks(3);
    expect(env.circuits.loadPowered(0, FLOOR + 1, 0)).toBe(false);
    expect(env.circuits.hintFor(0, FLOOR + 1, 0)).toMatch(/^Portal Generator · not earthed/);
    // on gold (a metal block conducts to earth) it is
    env.world.setBlock(0, FLOOR, 0, B.GOLD_BLOCK);
    env.ticks(3);
    expect(env.circuits.loadPowered(0, FLOOR + 1, 0)).toBe(true);
  });
});

describe('what a mouth shows (§110.3)', () => {
  it('the shader is the model: reflect(view, n) into the cube of pictures taken from the far mouth', () => {
    expect(PORTAL_FRAGMENT_SHADER).toContain('vec3 r = reflect( d, n );');
    expect(PORTAL_FRAGMENT_SHADER).toContain('textureCube( uFar, r )');
    expect(PORTAL_FRAGMENT_SHADER).toContain('#include <colorspace_fragment>');
  });
  it('the cube faces are three’s (+x, −x, +y, −y, +z, −z), each up at right angles to its look; faceOrder puts first the face the eye looks into', () => {
    expect(CUBE_FACE_DIRS).toEqual([[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]);
    for (let f = 0; f < 6; f++) {
      expect(CUBE_FACE_DIRS[f][0] * CUBE_FACE_UPS[f][0] + CUBE_FACE_DIRS[f][1] * CUBE_FACE_UPS[f][1] + CUBE_FACE_DIRS[f][2] * CUBE_FACE_UPS[f][2]).toBe(0);
    }
    // looking along −z at a mouth: its middle shows the far place along +z (reflect at n = −view) — face 4 first, face 5 last
    expect(faceOrder(0, 0, -1)).toEqual([4, 0, 1, 2, 3, 5]);
    expect(faceOrder(1, 0, 0)[0]).toBe(1);
    expect(faceOrder(0.2, -0.9, 0.1)[0]).toBe(2); // looking down into it: the far sky
    const out = [];
    expect(faceOrder(0, 1, 0, out)).toBe(out);
    expect([...out].sort()).toEqual([0, 1, 2, 3, 4, 5]);
  });
  it('createPortalRenderer: a mesh per mouth, its radius by the aperture; one picture of the far place a frame, a new mouth’s six first, then each in turn', () => {
    const scene = new THREE.Scene();
    const pr = createPortalRenderer(scene, { size: 16 });
    expect(scene.getObjectByName('wormholes')).toBe(pr.group);
    const mouth = (id, x, version = 0, paired = true, open = 1, fade = 1) => (
      { id, x, y: 70, z: 0, tx: 100 + x, ty: 80, tz: 5, paired, loose: false, version, open, fade });
    /** @type {{ face: number, x: number, range: number, hide: * }[]} */
    const calls = [];
    const look = {
      renderCubeFace: (target, face, x, y, z, range, hide) => {
        calls.push({ face, x, range, hide, target });
        return true;
      },
    };
    const eye = [1, 70, 5]; // looking along −z at mouth a
    const ab = () => [mouth('a', 1), mouth('b', 2, 0, false, 0.5, 0.5)];
    pr.sync(ab(), 3, 0.1);
    const [ma, mb] = pr.group.children;
    expect([ma.visible, mb.visible]).toEqual([true, true]);
    expect([ma.position.x, mb.position.x, ma.scale.x, mb.scale.x]).toEqual([1, 2, 1, 0.25]); // radius × aperture × the snap's fade
    expect(ma.material.uniforms.uRim.value.getHex()).toBe(PORTAL_RIM_PAIRED);
    expect(mb.material.uniforms.uRim.value.getHex()).toBe(PORTAL_RIM_LOOSE);
    expect([ma.material.uniforms.uOpen.value, mb.material.uniforms.uOpen.value]).toEqual([1, 0.5]);
    expect([ma.material.uniforms.uSeen.value, mb.material.uniforms.uSeen.value]).toEqual([0, 0]); // no picture yet: the throat's swirl
    expect(ma.userData.caelNoShadow).toBe(true);
    expect(ma.material.uniforms.uFar.value.isCubeTexture).toBe(true);
    // not while the far place is not loaded
    expect(pr.capture(look, eye, () => false)).toBe(0);
    expect(calls).toHaveLength(0);
    // the nearest mouth's six pictures first, the face the eye looks into first; taken from the far mouth, out to
    // PORTAL_VIEW_RANGE, with the mesh that shows them hidden
    for (let i = 0; i < 6; i++) expect(pr.capture(look, eye, () => true)).toBe(1);
    expect(calls.map((c) => c.face)).toEqual([4, 0, 1, 2, 3, 5]);
    expect(calls.every((c) => c.x === 101 && c.range === PORTAL_VIEW_RANGE && c.hide === ma && c.target.isWebGLCubeRenderTarget)).toBe(true);
    // then the other's six
    for (let i = 0; i < 6; i++) pr.capture(look, eye, () => true);
    expect(calls.slice(6).every((c) => c.x === 102 && c.hide === mb)).toBe(true);
    expect(calls[6].target).not.toBe(calls[0].target);
    // with all six there the far place fades in over PORTAL_SEEN_S
    pr.sync(ab(), 3.1, PORTAL_SEEN_S / 2);
    expect([pr.seen(0), pr.seen(1)]).toEqual([0.5, 0.5]);
    pr.sync(ab(), 3.2, PORTAL_SEEN_S);
    expect([ma.material.uniforms.uSeen.value, mb.material.uniforms.uSeen.value]).toEqual([1, 1]);
    // then one picture a frame, each mouth in turn: what moves over there moves in the ball
    calls.length = 0;
    for (let i = 0; i < 4; i++) pr.capture(look, eye, () => true);
    expect(calls.map((c) => c.x).sort()).toEqual([101, 101, 102, 102]);
    // the loose end snaps (its version changes): its pictures are gone, the other mouth keeps its own
    const snapped = () => [mouth('a', 1), mouth('b', 2, 1, false, 1, 1)];
    pr.sync(snapped(), 3.3, 0.1);
    expect([ma.material.uniforms.uSeen.value, mb.material.uniforms.uSeen.value]).toEqual([1, 0]);
    calls.length = 0;
    pr.capture(look, eye, () => true);
    expect(calls[0].x).toBe(102);
    // a mouth keeps its mesh and its pictures when the order changes (they are matched by id)
    pr.sync([snapped()[1], snapped()[0]], 3.4, 0);
    expect([ma.position.x, ma.material.uniforms.uSeen.value]).toEqual([1, 1]);
    // only the nearest PORTAL_LIVE_MAX are looked through
    const three = [mouth('a', 1), mouth('b', 2, 1, false), mouth('c', 300)];
    pr.sync(three, 3.5, 0);
    calls.length = 0;
    for (let i = 0; i < 20; i++) pr.capture(look, eye, () => true);
    expect(PORTAL_LIVE_MAX).toBe(2);
    expect(calls.some((c) => c.x === 400)).toBe(false);
    // a renderer that cannot draw a look (a stub): nothing is counted as taken
    expect(pr.capture({ renderCubeFace: () => false }, eye, () => true)).toBe(0);
    expect(pr.capture(/** @type {*} */ ({}), eye, () => true)).toBe(0);
    const many = [];
    for (let i = 0; i < PORTAL_MAX_DRAWN + 4; i++) many.push(mouth(`m${i}`, i));
    pr.sync(many, 4, 0);
    expect(pr.count()).toBe(PORTAL_MAX_DRAWN);
    expect(pr.group.children.filter((c) => c.visible)).toHaveLength(PORTAL_MAX_DRAWN);
    pr.sync([], 5, 0);
    expect(pr.group.children.some((c) => c.visible)).toBe(false);
    pr.dispose();
    expect(scene.getObjectByName('wormholes')).toBeUndefined();
  });
  it('World.setAnchors keeps the far place loaded and meshed: a disc of PORTAL_VIEW_CHUNKS chunks, spared from unloading; viewReadyAt says when it can be looked at', () => {
    const meshes = new Set();
    const world = new World({ seed: 5, renderDistance: 2 });
    world.onChunkMesh = (key) => meshes.add(key);
    const far = hexToWorld(40 * CHUNK_SIZE + 3, 4);
    const farKey = chunkKey(40, 0);
    for (let i = 0; i < 400; i++) world.update(0, 0, 1e9);
    expect(world.viewReadyAt(0, 0, 1)).toBe(true);
    expect(world.viewReadyAt(far[0], far[1], 1)).toBe(false);
    expect(world.chunks.has(farKey)).toBe(false);
    const own = world.chunkCount;
    world.setAnchors([far, far, [NaN, 0]]); // the same chunk twice is one anchor; a place that is nowhere is none
    let calls = 0;
    while (!world.viewReadyAt(far[0], far[1], PORTAL_VIEW_CHUNKS) && calls < 400) {
      world.update(0, 0, 1e9);
      calls++;
    }
    expect(world.viewReadyAt(far[0], far[1], PORTAL_VIEW_CHUNKS)).toBe(true);
    const disc = (n) => 3 * n * (n + 1) + 1;
    expect(world.chunkCount).toBe(own + disc(PORTAL_VIEW_CHUNKS + 1)); // one more ring of data round the meshed disc
    expect(world.getChunk(40, 0).meshed).toBe(true);
    expect(world.getChunk(40 + PORTAL_VIEW_CHUNKS + 1, 0).meshed).toBe(false);
    for (let i = 0; i < 5; i++) world.update(0, 0, 1e9);
    expect(world.chunks.has(farKey)).toBe(true); // far beyond the player's unload radius, and kept
    // the player's own disc is served first: with the budget spent an anchor still gets one build a call
    world.setAnchors([]);
    world.update(0, 0, 1e9);
    expect(world.chunks.has(farKey)).toBe(false); // dropped: it unloads like any far chunk
    expect(world.chunkCount).toBe(own);
    world.dispose();
  });
});

describe('the Portal Gun and its shots (§110.6)', () => {
  const pinchS = PORTAL_TAU_S * Math.log(1 / PORTAL_PINCH); // from the charge running out to the pinch-off: about 4.5 s
  const passS = PORTAL_TAU_S * Math.log(1 / PORTAL_PASS); // … and to too narrow to walk through: about 1 s

  it('the gun is an item; a shot is held a few seconds, by chance: PORTAL_SHOT_MIN_S … PORTAL_SHOT_MAX_S', () => {
    expect(getItem(PORTAL_GUN_KEY)).toEqual({ key: 'portal_gun', name: 'Portal Gun', kind: 'material', stack: 1 });
    expect(shotHold(0)).toBe(PORTAL_SHOT_MIN_S);
    expect(shotHold(1)).toBe(PORTAL_SHOT_MAX_S);
    expect(shotHold(0.5)).toBeCloseTo((PORTAL_SHOT_MIN_S + PORTAL_SHOT_MAX_S) / 2, 12);
    expect(shotHold(-3)).toBe(PORTAL_SHOT_MIN_S);
    expect(shotHold(NaN)).toBe(PORTAL_SHOT_MIN_S);
    expect(PORTAL_SHOT_MIN_S).toBeGreaterThanOrEqual(3);
    expect(PORTAL_SHOT_MAX_S).toBeLessThanOrEqual(12); // a few seconds, never a standing wormhole
  });

  it('a lone shot opens at once at full width with a loose far end, is held for its charge, then collapses like any unpowered wormhole and is forgotten', () => {
    const { portals } = setup();
    const v = portals.version;
    const g = portals.shoot(10.5, 72, -4.25, 5);
    expect(g).toMatchObject({ shot: true, hold: 5, field: 1, mate: null, mouth: [10.5, 72, -4.25] });
    expect(portals.size).toBe(1);
    expect(portals.generatorCount).toBe(0);
    expect(portals.version).toBe(v); // never a reason to save
    expect(portals.export()).toEqual([]);
    let ev = portals.update(0.01);
    expect(ev.map((e) => [e.type, e.shot, e.paired])).toEqual([['opened', true, false]]);
    const ms = portals.mouths(0, 0, 0, 1e9);
    expect(ms.map((m) => [m.id, m.open, m.paired, m.loose])).toEqual([[g.key, 1, false, false], [`${g.key}~`, 1, false, true]]);
    const far = ms[1];
    const d = Math.hypot(far.x - 10.5, far.z + 4.25);
    expect(d).toBeGreaterThan(PORTAL_RANDOM_MIN - 2);
    expect(d).toBeLessThan(PORTAL_RANDOM_MAX + 2);
    // a body goes through it, to the loose end and back by the same map
    const who = {};
    const t = portals.transit(who, 10.5, 72.3, -4.25);
    expect(t).toMatchObject({ x: far.x, y: far.y + 0.3, z: far.z, from: g.key, to: `${g.key}~` });
    // held: after 4.9 s it is as wide as ever
    portals.update(4.89);
    expect(portals.mouths(0, 0, 0, 1e9)[0].open).toBe(1);
    // the charge runs out: the field leaks away in PORTAL_TAU_S, as a generator's does without power
    portals.update(0.1 + passS + 0.05);
    const narrow = portals.mouths(0, 0, 0, 1e9)[0].open;
    expect(narrow).toBeLessThan(PORTAL_PASS);
    expect(narrow).toBeGreaterThan(PORTAL_PINCH);
    expect(portals.transit({}, 10.5, 72, -4.25)).toBeNull(); // too narrow for a body …
    expect(portals.transit({}, 10.5, 72, -4.25, undefined, true)).not.toBeNull(); // … not for a thrown thing
    ev = portals.update(pinchS - passS);
    expect(ev.map((e) => [e.type, e.shot])).toEqual([['collapsed', true]]);
    expect(portals.size).toBe(0); // spent
    expect(portals.mouths(0, 0, 0, 1e9)).toEqual([]);
    expect(portals.version).toBe(v);
  });

  it('two shots make one wormhole between the two places; it is as wide as its narrower end, and both mouths go when the first lets go', () => {
    const { portals } = setup();
    const a = portals.shoot(0, 71, 0, 4);
    portals.update(1);
    const b = portals.shoot(30, 75, 12, 9);
    expect([a.mate, b.mate]).toEqual([b.key, a.key]);
    expect(Object.fromEntries(portals.pairs)).toEqual({ [a.key]: b.key, [b.key]: a.key });
    const ev = portals.update(0.01);
    expect(ev.map((e) => [e.type, e.key, e.paired])).toEqual([['opened', b.key, true]]); // a was open already: it only changed ends
    const ms = portals.mouths(0, 0, 0, 1e9);
    expect(ms.map((m) => [m.id, m.paired, m.tx, m.ty, m.tz])).toEqual([[a.key, true, 30, 75, 12], [b.key, true, 0, 71, 0]]);
    // in at a from the east, out at b on the east, by the mirror ball's map
    const t = portals.transit({}, 0.6, 71, 0);
    expect(t).toMatchObject({ x: 30.6, y: 75, z: 12, from: a.key, to: b.key });
    expect(t.n).toEqual([1, 0, 0]);
    // a's charge (4 s) runs out first: the pair narrows together and pinches off together, 5 s before b's own charge ends
    portals.update(2.99 + passS + 0.05);
    const open = portals.mouths(0, 0, 0, 1e9).map((m) => m.open);
    expect(open[0]).toBe(open[1]);
    expect(open[0]).toBeLessThan(PORTAL_PASS);
    const end = portals.update(pinchS - passS);
    expect(end.map((e) => e.type)).toEqual(['collapsed', 'collapsed']);
    expect(portals.size).toBe(0);
  });

  it('a third shot is on its own until a fourth; at PORTAL_SHOTS_MAX held, one more makes the oldest let go; a shot that is letting go is never joined', () => {
    const { portals } = setup();
    const s = [];
    for (let i = 0; i < 3; i++) s.push(portals.shoot(i * 10, 71, 0, 9));
    expect(s.map((g) => g.mate)).toEqual([s[1].key, s[0].key, null]);
    s.push(portals.shoot(30, 71, 0, 9));
    expect([s[2].mate, s[3].mate]).toEqual([s[3].key, s[2].key]);
    expect(PORTAL_SHOTS_MAX).toBe(4);
    portals.update(0.5);
    s.push(portals.shoot(40, 71, 0, 9)); // a fifth: the first lets go
    expect(s[0].hold).toBe(0);
    expect(s[4].mate).toBeNull(); // every other held shot has its partner
    portals.update(pinchS + 0.05);
    expect(portals.generators.has(s[0].key) || portals.generators.has(s[1].key)).toBe(false); // the pair went together
    expect(portals.size).toBe(3);
    // a shot whose charge has run out is collapsing: the next shot does not join it
    const lone = new Portals();
    lone.setWorld(7, () => 70);
    const x = lone.shoot(0, 71, 0, 1);
    lone.update(1.5);
    const y = lone.shoot(9, 71, 0, 5);
    expect([x.mate, y.mate]).toEqual([null, null]);
  });

  it('shots and generators keep to themselves: a shot never joins a generator, moves a pair or is staged, and a generator has no say in a shot', () => {
    const { portals, place, open } = setup();
    place(0, 71, 0, B.STONE);
    place(50, 71, 0, B.STONE);
    place(-70, 71, 9, B.STONE); // the odd one out
    open();
    const g = portals.shoot(20, 71, 20, 6);
    expect(g.mate).toBeNull();
    expect(portals.pairs.get('0,71,0')).toBe('50,71,0');
    expect(portals.pairs.has('-70,71,9')).toBe(false);
    expect(portals.generatorCount).toBe(3);
    expect(portals.size).toBe(4);
    portals.stage(0); // the generators' fields fall; the shot's is its own
    expect(g.field).toBe(1);
    // no supply for the generators: only the shot is powered, by its charge
    portals.update(1, undefined, () => false);
    expect(g.powered).toBe(true);
    expect(portals.mouths(0, 0, 0, 1e9).map((m) => m.id)).toEqual([g.key, `${g.key}~`]);
    expect(portals.describe(g.q, g.y, g.r)).toBeNull();
    expect(portals.export()).toHaveLength(3);
    // a new world forgets the shots with everything else
    portals.clear();
    expect(portals.size).toBe(0);
    expect(portals.shoot(0, 71, 0, 5).key).toBe('shot:1');
  });
});

describe('the Portal Generator is a model, not a hex cabinet (§110.2)', () => {
  it('a solid, unmeshed, see-through cell drawn by circuitGeometry: a base, a coil, a dish of light and three pylons, all inside the cell', () => {
    const d = B.PORTAL_GENERATOR;
    expect(isSolid(d)).toBe(true);
    const m = MODELS[d];
    expect(m.parts.length).toBeGreaterThanOrEqual(8);
    expect(m.parts.length).toBeLessThanOrEqual(16);
    for (const [, x, y, z, sx, sy, sz] of m.parts) {
      expect(Math.hypot(x, z) + Math.max(sx, sz) / 2 * 0.9).toBeLessThanOrEqual(0.5);
      expect(y - sy / 2).toBeGreaterThanOrEqual(-1e-9);
      expect(y + sy / 2).toBeLessThanOrEqual(1); // under the mouth, which floats PORTAL_LIFT − PORTAL_RADIUS above the cell's bottom
    }
    expect(PORTAL_LIFT - PORTAL_RADIUS).toBeGreaterThan(1);
  });
});
