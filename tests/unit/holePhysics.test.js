// Unit tests for §109: the first-principles model of a black hole (src/holeField.js), what a hole weighs and
// remembers (src/holeMemory.js), and what follows in src/blackholes.js — masses, rest, orbits, mergers, the
// Hawking Seed and the evaporation, and the save form.
import { describe, it, expect } from 'vitest';
import { BLOCK } from '../../src/blocks.js';
import {
  BLACK_HOLE_C, BLACK_HOLE_RS, BLACK_HOLE_SOUND_SPEED, BLACK_HOLE_FLOW_MIN, BLACK_HOLE_DISK_SHARE, BLACK_HOLE_BLAST_R,
  BLACK_HOLE_FLASH_S, BLACK_HOLE_SEED_MASS_T, BLACK_HOLE_MAX_SIZE, BLACK_HOLE_MERGE_LOSS, HAWKING_SEED_CHARGE,
  BLACK_HOLE_EVAPORATE_S, BLACK_HOLE_EVAPORATE_MAX_S, BLACK_HOLE_BURST_S, BLACK_HOLE_MAX_SPEED,
  FLY_SPRINT_SPEED, VORTEX_CORE_R, HOLE_MEMORY_MAX,
} from '../../src/config.js';
import {
  HOLE_GM, SHADOW_FACTOR, schwarzschildRadius, shadowRadius, iscoRadius, bondiRadius, reachRadius, noReturnRadius,
  tidalRadius, inflowSpeed, swirlSpeed, addFlow, blastRadius, addBlast, windSpeed, radiationReaction,
} from '../../src/holeField.js';
import {
  HoleMemory, TESSERACT_SIDE, TESSERACT_CELLS, BEING_KINDS, WHAT_BEING, WHAT_ITEM, massOfBlock, massOfWhat, cohesionOf,
  nameOfWhat, whatOfBeing, beingOfWhat, memoryWhen, tesseractIndex, tesseractCoords,
} from '../../src/holeMemory.js';
import {
  BlackHoles, PHASE, BURST_MERGE, BURST_HAWKING, holeKey, holeSize, eatsPerRound, mergerLoss, evaporationTime,
  hawkingFraction, massText,
} from '../../src/blackholes.js';
import { ANIMAL_KINDS } from '../../src/animals.js';
import { hexToWorld } from '../../src/hex.js';
import { serializeSave, deserializeSave, normalizeHolesJSON } from '../../src/storage.js';

const B = BLOCK;
const M0 = BLACK_HOLE_SEED_MASS_T;

/** A Map-backed world wired to `holes` like World.setBlock; stone below y = `ground`, AIR above. */
function fakeWorld(holes, ground = -1) {
  const cells = new Map();
  const world = {
    cells,
    getBlock: (q, y, r) => cells.get(holeKey(q, y, r)) ?? (y < ground ? B.STONE : B.AIR),
    setBlock(q, y, r, id) {
      const prev = world.getBlock(q, y, r);
      if (prev === id) return false;
      cells.set(holeKey(q, y, r), id);
      holes.onBlockChange(q, y, r, prev, id);
      return true;
    },
    isLoaded: () => true,
  };
  world.place = world.setBlock;
  return world;
}

/** A settled vortex at (q, y, r), written through the world. */
function vortex(holes, world, q, y, r) {
  world.setBlock(q, y, r, B.BLACK_HOLE);
  const h = holes.holes.get(holeKey(q, y, r));
  h.age = Infinity;
  h.phase = PHASE.VORTEX;
  h.s = 1;
  holes.drainEvents(); // the `flash` of its appearing
  return h;
}

describe('holeField: one model (§109.1)', () => {
  it('two constants fix the gravitational parameter: Γ = r_s·c²/2, with the horizon the black core that is drawn', () => {
    expect(BLACK_HOLE_C).toBe(24);
    expect(BLACK_HOLE_C).toBeGreaterThan(FLY_SPRINT_SPEED); // nothing in this world moves faster than light
    expect(BLACK_HOLE_RS).toBe(VORTEX_CORE_R);
    expect(HOLE_GM).toBeCloseTo(86.4, 9);
  });
  it('every radius follows from the mass: horizon, shadow and disk edge ∝ M; the Bondi radius and the reach ∝ M; the tides ∝ ∛M', () => {
    expect(schwarzschildRadius(1)).toBe(0.3);
    expect(schwarzschildRadius(3)).toBeCloseTo(0.9, 12);
    expect(SHADOW_FACTOR).toBeCloseTo(2.598, 3);
    expect(shadowRadius(1)).toBeCloseTo(0.7794, 4);
    expect(shadowRadius(2)).toBeCloseTo(2 * shadowRadius(1), 12);
    expect(iscoRadius(1)).toBeCloseTo(0.9, 12);
    expect(bondiRadius(1)).toBeCloseTo((2 * HOLE_GM) / BLACK_HOLE_SOUND_SPEED ** 2, 12);
    expect(reachRadius(1)).toBeCloseTo(bondiRadius(1) * Math.sqrt(BLACK_HOLE_SOUND_SPEED / BLACK_HOLE_FLOW_MIN), 12);
    expect(reachRadius(1)).toBeCloseTo(25.02, 1);
    expect(reachRadius(2)).toBeCloseTo(2 * reachRadius(1), 9);
    expect(tidalRadius(1, 2.7)).toBeCloseTo(4, 2);
    expect(tidalRadius(8, 2.7)).toBeCloseTo(2 * tidalRadius(1, 2.7), 9);
    expect(tidalRadius(1, 0)).toBe(0);
    expect(tidalRadius(1, Infinity)).toBe(0);
  });
  it('a charged hole’s shadow shrinks (Reissner–Nordström) to half at the extremal limit', () => {
    expect(shadowRadius(1, 0)).toBeCloseTo(SHADOW_FACTOR * 0.3, 12);
    expect(shadowRadius(1, 0.6)).toBeCloseTo(SHADOW_FACTOR * 0.3 * 0.9, 12); // (1 + √(1 − 0.36)) / 2
    expect(shadowRadius(1, 1)).toBeCloseTo(SHADOW_FACTOR * 0.15, 12);
    expect(shadowRadius(1, 7)).toBeCloseTo(SHADOW_FACTOR * 0.15, 12);
  });
  it('the inflow is the escape speed inside the Bondi radius (c at the horizon), ∝ 1/r² outside, continuous, 0 at the reach', () => {
    const R = reachRadius(1);
    const w = (r) => 1 - (r / R) ** 2; // the window that ends the flow at the reach
    expect(inflowSpeed(1, BLACK_HOLE_RS)).toBeCloseTo(BLACK_HOLE_C * w(BLACK_HOLE_RS), 9);
    expect(inflowSpeed(1, 0.01)).toBeCloseTo(BLACK_HOLE_C, 4); // never above c
    expect(inflowSpeed(1, 2)).toBeCloseTo(Math.sqrt((2 * HOLE_GM) / 2) * w(2), 12);
    const rB = bondiRadius(1);
    expect(inflowSpeed(1, rB - 1e-9)).toBeCloseTo(inflowSpeed(1, rB + 1e-9), 6);
    expect(inflowSpeed(1, 2 * rB)).toBeCloseTo((BLACK_HOLE_SOUND_SPEED / 4) * w(2 * rB), 12);
    expect(inflowSpeed(1, R)).toBe(0);
    expect(inflowSpeed(1, R + 5)).toBe(0);
    expect(inflowSpeed(0, 3)).toBe(0);
    let last = Infinity;
    for (let r = 0.3; r < R; r += 0.1) {
      const u = inflowSpeed(1, r);
      expect(u).toBeLessThanOrEqual(last + 1e-12); // it only weakens outward
      last = u;
    }
  });
  it('the swirl: none inside the disk’s edge, a share ε of the Keplerian speed out to the Bondi radius, then ∝ 1/r', () => {
    expect(swirlSpeed(1, 0.9)).toBeCloseTo(0, 12);
    expect(swirlSpeed(1, 0.5)).toBe(0);
    const R = reachRadius(1);
    const w = (r) => 1 - (r / R) ** 2;
    expect(swirlSpeed(1, 1.35)).toBeCloseTo(BLACK_HOLE_DISK_SHARE * Math.sqrt(HOLE_GM / 1.35) * 0.5 * w(1.35), 12); // rising from the edge
    expect(swirlSpeed(1, 5)).toBeCloseTo(BLACK_HOLE_DISK_SHARE * Math.sqrt(HOLE_GM / 5) * w(5), 12);
    const rB = bondiRadius(1);
    expect(swirlSpeed(1, 2 * rB)).toBeCloseTo((BLACK_HOLE_DISK_SHARE * Math.sqrt(HOLE_GM / rB) / 2) * w(2 * rB), 12);
    expect(swirlSpeed(1, R)).toBe(0);
  });
  it('no way back from inside 2ΓM/v² — which is the horizon for light', () => {
    expect(noReturnRadius(1, BLACK_HOLE_C)).toBeCloseTo(BLACK_HOLE_RS, 12);
    expect(noReturnRadius(3, 6)).toBeCloseTo((2 * HOLE_GM * 3) / 36, 12);
    expect(noReturnRadius(1, 0)).toBe(Infinity);
    // slower than the medium's sound: the radius lies on the 1/r² law, outside the Bondi radius, where the inflow equals it
    const slow = noReturnRadius(1, 2);
    expect(slow).toBeGreaterThan(bondiRadius(1));
    expect(BLACK_HOLE_SOUND_SPEED * (bondiRadius(1) / slow) ** 2).toBeCloseTo(2, 9);
  });
  it('addFlow adds the inflow toward the centre and the swirl about the vertical, dying on the axis', () => {
    const out = [1, 2, 3];
    addFlow(out, 1, 0, 0, 0, 4, 0, 0);
    expect(out[0]).toBeCloseTo(1 - inflowSpeed(1, 4), 12);
    expect(out[1]).toBe(2);
    expect(out[2]).toBeCloseTo(3 + swirlSpeed(1, 4), 12);
    const up = addFlow([0, 0, 0], 1, 0, 0, 0, 0, 4, 0);
    expect(up[0]).toBeCloseTo(0, 12);
    expect(up[2]).toBeCloseTo(0, 12);
    expect(up[1]).toBeCloseTo(-inflowSpeed(1, 4), 12);
    expect(addFlow([0, 0, 0], 1, 0, 0, 0, 0, 0, 0)).toEqual([0, 0, 0]);
    expect(addFlow([0, 0, 0], 1, 0, 0, 0, 100, 0, 0)).toEqual([0, 0, 0]);
  });
  it('the blast: Sedov–Taylor, R ∝ t^(2/5); inside it the medium flows out at (2/5)·r/t, never faster than light', () => {
    expect(blastRadius(0)).toBe(0);
    expect(blastRadius(1)).toBe(BLACK_HOLE_BLAST_R);
    expect(blastRadius(0.5)).toBeCloseTo(BLACK_HOLE_BLAST_R * 0.5 ** 0.4, 12);
    expect(blastRadius(2)).toBe(BLACK_HOLE_BLAST_R);
    const inside = addBlast([0, 0, 0], 0.5, 0, 0, 0, 3, 0, 0);
    expect(inside[0]).toBeCloseTo((0.4 * 3) / (0.5 * BLACK_HOLE_FLASH_S), 12);
    expect(addBlast([0, 0, 0], 0.5, 0, 0, 0, 9, 0, 0)).toEqual([0, 0, 0]); // ahead of the shock
    const early = addBlast([0, 0, 0], 0.02, 0, 0, 0, 2, 0, 0);
    expect(Math.hypot(...early)).toBeLessThanOrEqual(BLACK_HOLE_C + 1e-9);
    // a body carried by that flow follows the shock outward (r ∝ t^(2/5) too, but for the first instants, when the shock
    // is faster than light and nothing can keep up with it)
    let r = 1;
    let t = (1 / BLACK_HOLE_BLAST_R) ** 2.5 * BLACK_HOLE_FLASH_S; // when the fireball reaches 1 m
    const dt = 1e-4;
    for (; t < BLACK_HOLE_FLASH_S; t += dt) r += addBlast([0, 0, 0], t / BLACK_HOLE_FLASH_S, 0, 0, 0, r, 0, 0)[0] * dt;
    expect(r).toBeGreaterThan(5);
    expect(r).toBeLessThanOrEqual(BLACK_HOLE_BLAST_R + 0.05);
  });
  it('the wind of an evaporating hole: luminosity ∝ 1/M², thinning as 1/r², never faster than light', () => {
    expect(windSpeed(1, 1, 4, 25)).toBe(0); // it has lost nothing yet
    const a = windSpeed(1, 0.5, 4, 25);
    const b = windSpeed(1, 0.5, 8, 25);
    expect(a).toBeGreaterThan(0);
    expect(b / (1 - (8 / 25) ** 2)).toBeCloseTo(a / (1 - (4 / 25) ** 2) / 4, 9);
    expect(windSpeed(1, 0.01, 2, 25)).toBeLessThanOrEqual(BLACK_HOLE_C);
    expect(windSpeed(1, 0.5, 25, 25)).toBe(0);
  });
  it('the radiation reaction on a circular orbit is Peters’ decay: dE/dt = −(32/5)·η²·(ΓM)⁵/(Γ·c⁵·a⁵)', () => {
    const a = 6;
    const M = 2;
    const v = Math.sqrt((HOLE_GM * M) / a);
    const rr = radiationReaction([0, 0, 0], 1, 1, a, 0, 0, 0, 0, v);
    expect(rr[0]).toBeCloseTo(0, 12); // nothing radial on a circle
    expect(rr[1]).toBeCloseTo(0, 12);
    expect(rr[2]).toBeLessThan(0); // against the motion
    const eta = 0.25;
    // power per reduced mass: v·a = −(32/5)·η·(ΓM)³·v²/(c⁵a⁴)
    expect(rr[2] * v).toBeCloseTo((-(32 / 5) * eta * (HOLE_GM * M) ** 3 * v * v) / (BLACK_HOLE_C ** 5 * a ** 4), 12);
    // an unequal pair radiates less (η smaller); a close pass radiates far more than a wide one
    expect(Math.abs(radiationReaction([0, 0, 0], 1.9, 0.1, a, 0, 0, 0, 0, v)[2])).toBeLessThan(Math.abs(rr[2]));
    const near = radiationReaction([0, 0, 0], 1, 1, 2, 0, 0, 0, 0, Math.sqrt((HOLE_GM * M) / 2));
    expect(Math.abs(near[2])).toBeGreaterThan(40 * Math.abs(rr[2]));
    expect(radiationReaction([1, 1, 1], 1, 1, 0, 0, 0, 1, 0, 0)).toEqual([0, 0, 0]);
  });
});

describe('holeMemory: masses (§109.2)', () => {
  it('a cell weighs its density × 0.866 m³; cohesion says how far the tides reach it', () => {
    expect(massOfBlock(B.STONE)).toBeCloseTo((2600 * 0.8660254) / 1000, 3);
    expect(massOfBlock(B.GOLD_BLOCK)).toBeGreaterThan(7 * massOfBlock(B.STONE));
    expect(massOfBlock(B.OAK_LEAVES)).toBeLessThan(massOfBlock(B.OAK_LOG));
    expect(massOfBlock(B.TUSSOCK)).toBeLessThan(0.1); // a plant does not fill its cell
    expect(massOfBlock(B.HAWKING_SEED)).toBeCloseTo(866.03, 1); // extremely dense
    expect(massOfBlock(B.AIR)).toBe(0);
    expect(massOfBlock(999)).toBe(0);
    expect(cohesionOf(B.SAND)).toBe(0.5);
    expect(cohesionOf(B.DIRT)).toBe(1);
    expect(cohesionOf(B.STONE)).toBe(2.7);
    expect(cohesionOf(B.OBSIDIAN)).toBe(6.4);
    expect(cohesionOf(B.AIR)).toBe(0);
  });
  it('beings have codes from 0xF0 (every animal kind among them) and masses', () => {
    expect(BEING_KINDS.slice(0, 3)).toEqual(['player', 'pig', 'zombie']);
    expect(BEING_KINDS.slice(3)).toEqual([...ANIMAL_KINDS]);
    expect(whatOfBeing('player')).toBe(WHAT_BEING);
    expect(whatOfBeing('cow')).toBe(WHAT_BEING + 3);
    expect(whatOfBeing('dragon')).toBe(-1);
    expect(WHAT_BEING + BEING_KINDS.length).toBeLessThanOrEqual(256);
    expect(Math.max(...Object.values(BLOCK))).toBeLessThan(WHAT_ITEM);
    expect(beingOfWhat(whatOfBeing('bear'))).toBe('bear');
    expect(beingOfWhat(B.STONE)).toBeNull();
    expect(massOfWhat(whatOfBeing('cow'))).toBe(0.6);
    expect(massOfWhat(WHAT_ITEM)).toBe(0.001);
    expect(massOfWhat(B.STONE)).toBe(massOfBlock(B.STONE));
    expect(nameOfWhat(B.OAK_LOG)).toBe('oak log');
    expect(nameOfWhat(whatOfBeing('turkey'))).toBe('wild turkey');
    expect(nameOfWhat(WHAT_ITEM)).toBe('item');
  });
});

describe('holeMemory: the tesseract (§109.7)', () => {
  it('a thing and a moment are two bytes: their four hexadecimal digits are the cell’s four coordinates', () => {
    expect(TESSERACT_SIDE).toBe(16);
    expect(TESSERACT_CELLS).toBe(65536);
    expect(memoryWhen(0, 0)).toBe(0);
    expect(memoryWhen(3, 0.5)).toBe(0x38);
    expect(memoryWhen(19, 0.999)).toBe(0x3f); // the days go round after 16
    expect(memoryWhen(-1, 0)).toBe(0xf0);
    const i = tesseractIndex(0xab, 0xcd);
    expect(i).toBe(0xabcd);
    expect(tesseractCoords(i)).toEqual([0xa, 0xb, 0xc, 0xd]);
  });
  it('record, at, count, hyperplane and total', () => {
    const m = new HoleMemory();
    expect(m.describe()).toBe('remembers nothing yet');
    m.record(B.STONE, memoryWhen(2, 0.25), 5);
    m.record(B.STONE, memoryWhen(2, 0.25));
    m.record(B.STONE, memoryWhen(3, 0.25), 4);
    m.record(whatOfBeing('pig'), memoryWhen(3, 0.75), 2);
    m.record(B.AIR, 0);
    m.record(B.STONE, 0, 0);
    expect(m.total).toBe(12);
    expect(m.size).toBe(3);
    expect(m.at(B.STONE >> 4, B.STONE & 15, 2, 4)).toBe(6);
    expect(m.count(B.STONE)).toBe(10);
    expect(m.hyperplane(2, 2)).toBe(6); // everything swallowed on day 2
    expect(m.hyperplane(2, 3)).toBe(6); // … and on day 3
    expect(m.hyperplane(3, 4)).toBe(10); // everything swallowed in the fifth sixteenth of any day
    expect(m.hyperplane(0, 0xf)).toBe(2); // the beings' hyperplane
    expect(m.mass()).toBeCloseTo(10 * massOfBlock(B.STONE) + 2 * 0.07, 9);
    expect(m.describe()).toBe('remembers 12 things: 10 stone, 2 pig');
    expect(m.things(memoryWhen(3, 0.9))).toEqual([
      { what: B.STONE, n: 10, when: memoryWhen(3, 0.25) },
      { what: whatOfBeing('pig'), n: 2, when: memoryWhen(3, 0.75) },
    ]);
  });
  it('two memories add cell by cell (a merger); what comes back out is last in, first out', () => {
    const a = new HoleMemory();
    const b = new HoleMemory();
    a.record(B.DIRT, memoryWhen(1, 0.1), 3);
    a.record(B.SAND, memoryWhen(1, 0.5), 2);
    b.record(B.DIRT, memoryWhen(1, 0.1), 4);
    b.record(whatOfBeing('cow'), memoryWhen(1, 0.9), 1);
    a.absorb(b);
    a.absorb(a);
    expect(a.total).toBe(10);
    expect(a.count(B.DIRT)).toBe(7);
    expect(b.total).toBe(5); // the other is left as it was
    const now = memoryWhen(2, 0);
    expect(a.returns(now)).toEqual([
      { what: whatOfBeing('cow'), n: 1, when: memoryWhen(1, 0.9) },
      { what: B.SAND, n: 2, when: memoryWhen(1, 0.5) },
      { what: B.DIRT, n: 7, when: memoryWhen(1, 0.1) },
    ]);
    expect(a.returns(now, 1)).toHaveLength(1);
  });
  it('the save form round-trips; malformed pairs are dropped; past HOLE_MEMORY_MAX the emptiest cells go', () => {
    const m = new HoleMemory();
    m.record(B.STONE, 0x21, 7);
    m.record(B.DIRT, 0x10, 2);
    const raw = m.export();
    expect(raw).toEqual([tesseractIndex(B.STONE, 0x21), 7, tesseractIndex(B.DIRT, 0x10), 2]);
    const back = HoleMemory.from(raw);
    expect(back.export()).toEqual(raw);
    expect(back.total).toBe(9);
    expect(HoleMemory.from([5, 1, 300, -2, 300.5, 1, 70000, 1, 400, 3, 9]).export()).toEqual([400, 3]);
    expect(HoleMemory.from('nope').size).toBe(0);
    const big = new HoleMemory();
    big.record(B.STONE, 0, 1000);
    for (let i = 0; i < HOLE_MEMORY_MAX + 50; i++) big.record(1 + (i % 150), (i * 7) & 255, 1);
    expect(big.size).toBeLessThanOrEqual(HOLE_MEMORY_MAX);
    expect(big.count(B.STONE)).toBeGreaterThanOrEqual(1000);
    expect(big.total).toBe(1000 + HOLE_MEMORY_MAX + 50); // it still knows how much went in
  });
});

describe('blackholes: masses (§109.2)', () => {
  it('a hole is born with the seed mass; every cell it eats adds its mass and is remembered', () => {
    const holes = new BlackHoles();
    holes.motion = false;
    const world = fakeWorld(holes);
    const h = vortex(holes, world, 6, 10, 6);
    expect(h.mass).toBe(M0);
    expect(h.size).toBe(1);
    expect(h.rh).toBeCloseTo(shadowRadius(1), 12);
    expect(h.rb).toBeCloseTo(bondiRadius(1), 12);
    expect(h.rp).toBeCloseTo(reachRadius(1), 12);
    world.setBlock(6, 9, 6, B.STONE);
    world.setBlock(6, 11, 6, B.GOLD_BLOCK);
    holes.setClock(4, 0.5);
    holes.update(0.2, world);
    expect(h.mass).toBeCloseTo(M0 + massOfBlock(B.STONE) + massOfBlock(B.GOLD_BLOCK), 9);
    expect(h.memory.count(B.STONE)).toBe(1);
    expect(h.memory.at(B.GOLD_BLOCK >> 4, B.GOLD_BLOCK & 15, 4, 8)).toBe(1); // day 4, the ninth sixteenth
    // main feeds it the beings and the loose items
    holes.feed(h, whatOfBeing('cow'));
    holes.feed(h, WHAT_ITEM, 3, 0.5);
    expect(h.mass).toBeCloseTo(M0 + massOfBlock(B.STONE) + massOfBlock(B.GOLD_BLOCK) + 0.6 + 0.5, 9);
    expect(h.memory.describe()).toBe('remembers 6 things: 3 item, 1 stone, 1 block of gold, 1 cow');
  });
  it('holeSize, eatsPerRound, mergerLoss, evaporationTime, hawkingFraction, massText', () => {
    expect(holeSize(M0)).toBe(1);
    expect(holeSize(2.5 * M0)).toBe(2.5);
    expect(holeSize(99 * M0)).toBe(BLACK_HOLE_MAX_SIZE);
    expect([eatsPerRound(0.1), eatsPerRound(1), eatsPerRound(2.4), eatsPerRound(50)]).toEqual([1, 2, 5, 16]);
    expect(mergerLoss(1, 1)).toBeCloseTo(BLACK_HOLE_MERGE_LOSS, 12);
    expect(mergerLoss(9, 1)).toBeCloseTo(BLACK_HOLE_MERGE_LOSS * 0.36 ** 2, 12);
    expect(mergerLoss(0, 0)).toBe(0);
    // Hawking: the time goes as the cube of the mass — half a minute for a seed mass, three minutes at most
    expect([BLACK_HOLE_EVAPORATE_S, BLACK_HOLE_EVAPORATE_MAX_S]).toEqual([30, 180]);
    expect(evaporationTime(M0)).toBe(BLACK_HOLE_EVAPORATE_S);
    expect(evaporationTime(0.2 * M0)).toBe(BLACK_HOLE_EVAPORATE_S);
    expect(evaporationTime(1.5 * M0)).toBeCloseTo(3.375 * BLACK_HOLE_EVAPORATE_S, 9);
    expect(evaporationTime(3 * M0)).toBe(BLACK_HOLE_EVAPORATE_MAX_S);
    expect(evaporationTime(99 * M0)).toBe(BLACK_HOLE_EVAPORATE_MAX_S);
    expect(hawkingFraction(0)).toBe(1);
    expect(hawkingFraction(0.875)).toBeCloseTo(0.5, 12); // half the mass is still there with an eighth of the time left
    expect(hawkingFraction(1)).toBe(0);
    expect([massText(100000), massText(104321), massText(25300), massText(1234567), massText(23456789)]).toEqual(['100 kt', '104 kt', '25.3 kt', '1.23 Mt', '23.5 Mt']);
  });
});

describe('blackholes: rest, orbits and mergers (§109.4–5)', () => {
  it('a lone hole stays exactly where it formed, however long: nothing jostles 100,000 t, so it never drifts off into the ground', () => {
    const holes = new BlackHoles();
    const world = fakeWorld(holes, 20); // solid below y = 20: the hole starts inside the ground
    const h = vortex(holes, world, 0, 18, 0);
    const start = [h.cx, h.cy, h.cz];
    let eaten = 0;
    for (let i = 0; i < 180 * 30; i++) eaten += holes.update(1 / 30, world).length;
    expect([h.cx, h.cy, h.cz]).toEqual(start);
    expect([h.q, h.y, h.r]).toEqual([0, 18, 0]);
    expect([h.ux, h.uy, h.uz]).toEqual([0, 0, 0]);
    expect(world.getBlock(0, 18, 0)).toBe(B.BLACK_HOLE);
    expect(eaten).toBeGreaterThan(20); // it still tears loose what its tides reach
    expect(h.mass).toBeGreaterThan(M0);
    expect(h.phase).toBe(PHASE.VORTEX); // and it does not die of old age: only a Hawking Seed ends it
    expect(holes.drainEvents().some((e) => e.type === 'collapsed' || e.type === 'evaporated' || e.type === 'unbound')).toBe(false);
  });
  it('a hole that is moving carries its BLACK_HOLE from cell to cell, swallows what is in its way, and the drag brings it to rest', () => {
    const holes = new BlackHoles();
    const world = fakeWorld(holes, 20);
    const h = vortex(holes, world, 0, 18, 0);
    h.ux = 3; // a push (another hole's pull would give it one)
    let eaten = 0;
    let maxSpeed = 0;
    for (let i = 0; i < 60 * 60; i++) {
      eaten += holes.update(1 / 60, world).length;
      maxSpeed = Math.max(maxSpeed, Math.hypot(h.ux, h.uy, h.uz));
    }
    expect(h.cx).toBeGreaterThan(5); // 3 m/s against a drag of BLACK_HOLE_DRAG: about 3 / 0.3 = 10 m
    expect(h.cx).toBeLessThan(11);
    expect(maxSpeed).toBeLessThanOrEqual(3 + 1e-9);
    expect([h.ux, h.uy, h.uz]).toEqual([0, 0, 0]); // at rest again
    expect(eaten).toBeGreaterThan(8);
    // exactly one BLACK_HOLE cell in the world, and it is the hole's own
    const cells = [...world.cells].filter(([, id]) => id === B.BLACK_HOLE).map(([k]) => k);
    expect(cells).toEqual([h.key]);
    expect(holes.holes.get(h.key)).toBe(h);
    expect(world.getBlock(0, 18, 0)).toBe(B.AIR);
    const [x, z] = hexToWorld(h.q, h.r);
    expect(Math.hypot(h.cx - x, h.cz - z)).toBeLessThan(0.7); // its centre is inside its cell
    expect(Math.floor(h.cy)).toBe(h.y);
    expect(holes.drainEvents().some((e) => e.type === 'collapsed' || e.type === 'flash')).toBe(false); // a move is no event
  });
  it('what it cannot swallow turns it back: water, bedrock, an unloaded column', () => {
    const holes = new BlackHoles();
    const world = fakeWorld(holes);
    const h = vortex(holes, world, 0, 40, 0);
    for (const [q, r] of [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]]) for (let y = 38; y <= 42; y++) world.cells.set(holeKey(q, y, r), B.WATER);
    world.cells.set(holeKey(0, 41, 0), B.BEDROCK);
    world.cells.set(holeKey(0, 39, 0), B.BEDROCK);
    for (let i = 0; i < 60 * 60; i++) holes.update(1 / 60, world);
    expect([h.q, h.y, h.r]).toEqual([0, 40, 0]);
    expect(world.getBlock(1, 40, 0)).toBe(B.WATER);
    expect(world.getBlock(0, 41, 0)).toBe(B.BEDROCK);
  });
  it('two holes fall toward each other, are swept into orbit by each other’s swirl, circle closer and merge', () => {
    const holes = new BlackHoles(() => 0.5); // no kicks: the pair alone
    const world = fakeWorld(holes);
    const a = vortex(holes, world, 0, 40, 0);
    const b = vortex(holes, world, 20, 40, 0);
    let t = 0;
    let angle = 0;
    let last = Math.atan2(b.cz - a.cz, b.cx - a.cx);
    let nearest = Infinity;
    let momentum = 0;
    while (holes.size > 1 && t < 200) {
      holes.update(1 / 60, world);
      t += 1 / 60;
      if (holes.size < 2) break;
      const th = Math.atan2(b.cz - a.cz, b.cx - a.cx);
      let d = th - last;
      if (d > Math.PI) d -= 2 * Math.PI;
      if (d < -Math.PI) d += 2 * Math.PI;
      angle += d;
      last = th;
      nearest = Math.min(nearest, Math.hypot(b.cx - a.cx, b.cz - a.cz));
      momentum = Math.max(momentum, Math.hypot(a.ux + b.ux, a.uz + b.uz));
    }
    expect(holes.size).toBe(1);
    expect(t).toBeGreaterThan(15); // not a head-on plunge …
    expect(t).toBeLessThan(120); // … and they do combine
    expect(angle / (2 * Math.PI)).toBeGreaterThan(3); // several turns, in the swirl's +θ sense
    expect(momentum).toBeLessThan(0.25); // equal masses: the pair's momentum stays (nearly: the drag is not gravity) where it was
    const events = holes.drainEvents();
    const merged = events.find((e) => e.type === 'merged');
    const h = [...holes.holes.values()][0];
    expect(h.mass).toBeCloseTo(2 * M0 * (1 - BLACK_HOLE_MERGE_LOSS), 6); // 4.8 % went as gravitational waves
    expect(merged).toMatchObject({ mass: h.mass, lost: 2 * M0 * BLACK_HOLE_MERGE_LOSS, with: M0 });
    expect(merged.size).toBeCloseTo(1.904, 9);
    expect(h.rh).toBeCloseTo(shadowRadius(1.904), 9); // a bigger hole
    expect(events.some((e) => e.type === 'collapsed')).toBe(false);
    expect([...world.cells].filter(([, id]) => id === B.BLACK_HOLE)).toHaveLength(1);
    // the shock ring: a BURST view while it lasts, and its light and ring-down shake
    const views = holes.vortexViews(h.cx, h.cy, h.cz, 64, 4, 16);
    expect(views.some((v) => v.phase === PHASE.BURST && v.seed === BURST_MERGE)).toBe(true);
    expect(holes.flash().intensity).toBeGreaterThan(100);
    expect(Math.hypot(...Object.values(holes.cameraFx(h.cx + 4, h.cy, h.cz)).slice(1))).toBeGreaterThan(0);
    expect(holes.busy).toBe(true);
    for (let i = 0; i < BLACK_HOLE_BURST_S * 60 + 2; i++) holes.update(1 / 60, world);
    expect(holes.vortexViews(h.cx, h.cy, h.cz, 64, 4, 16).some((v) => v.phase === PHASE.BURST)).toBe(false);
  });
  it('a merger adds the masses, the charges and the memories, at the centre of mass with the pair’s momentum', () => {
    const holes = new BlackHoles(() => 0.5);
    holes.motion = false;
    const world = fakeWorld(holes);
    const a = vortex(holes, world, 0, 40, 0);
    const b = vortex(holes, world, 1, 40, 0);
    a.mass = 3 * M0;
    holes._resize(a);
    a.memory.record(B.STONE, 0x10, 5);
    b.memory.record(B.STONE, 0x10, 2);
    b.memory.record(B.SAND, 0x11, 1);
    b.ux = 4;
    const cx = (a.cx * 3 + b.cx) / 4;
    holes.motion = true;
    holes.update(1e-6, world);
    expect(holes.size).toBe(1);
    expect(holes.holes.get(a.key)).toBe(a); // the heavier survives
    expect(a.mass).toBeCloseTo(4 * M0 * (1 - mergerLoss(3, 1)), 6);
    expect(a.cx).toBeCloseTo(cx, 4);
    expect(a.ux).toBeCloseTo(1, 3); // (3·0 + 1·4) / 4
    expect(a.memory.count(B.STONE)).toBe(7);
    expect(a.memory.count(B.SAND)).toBe(1);
    expect(world.getBlock(1, 40, 0)).toBe(B.AIR);
    expect(a.ux).toBeLessThanOrEqual(BLACK_HOLE_MAX_SPEED);
  });
  it('holes in unloaded columns, forming holes and switched-off holes do not move', () => {
    const holes = new BlackHoles();
    const world = fakeWorld(holes);
    const h = vortex(holes, world, 0, 40, 0);
    world.isLoaded = () => false;
    for (let i = 0; i < 600; i++) holes.update(1 / 60, world);
    expect([h.cx, h.cy, h.cz]).toEqual([hexToWorld(0, 0)[0], 40.5, hexToWorld(0, 0)[1]]);
    world.isLoaded = () => true;
    holes.setEnabled(false);
    for (let i = 0; i < 600; i++) holes.update(1 / 60, world);
    expect(h.cy).toBe(40.5);
  });
});

describe('blackholes: the Hawking Seed and the evaporation (§109.6)', () => {
  it('a seed’s charge shrinks the shadow; at charge ≥ mass the hole is unbound and radiates itself away on Hawking’s curve', () => {
    const holes = new BlackHoles();
    holes.motion = false;
    const world = fakeWorld(holes);
    const h = vortex(holes, world, 6, 10, 6);
    h.mass = 3 * M0; // a merged hole: it takes four seeds (0.75 seed masses of charge each)
    holes._resize(h);
    h.memory.record(B.STONE, 0x10, 9);
    h.memory.record(whatOfBeing('pig'), 0x12, 1);
    expect(HAWKING_SEED_CHARGE).toBe(0.75);
    expect(holes.feedSeed(h)).toBe(false);
    expect(h.phase).toBe(PHASE.VORTEX);
    expect(h.rh).toBeCloseTo(shadowRadius(3, 0.25), 12);
    expect(h.rh).toBeLessThan(shadowRadius(3));
    expect(holes.drainEvents().map((e) => [e.type, Math.round((e.ratio ?? 0) * 100)])).toEqual([['charged', 25]]);
    expect(holes.feedSeed(h, 2)).toBe(false); // three in: one short
    expect(holes.drainEvents().map((e) => [e.type, Math.round((e.ratio ?? 0) * 100)])).toEqual([['charged', 75]]);
    expect(holes.vortexViews(0, 10, 0, 64, 4, 16)[0].charge).toBeCloseTo(0.75, 12);
    holes.setClock(0, 0.2);
    expect(holes.feedSeed(h)).toBe(true);
    expect(h.phase).toBe(PHASE.EVAPORATE);
    expect(holes.drainEvents().map((e) => e.type)).toEqual(['charged', 'unbound']);
    expect(holes.swallowing({ x: h.cx, y: h.cy - 0.9, z: h.cz })).toBeNull(); // it swallows nothing any more
    const tau = evaporationTime(3 * M0);
    expect(tau).toBe(180); // three minutes for a hole this heavy — not over in a few seconds
    const run = (seconds) => {
      for (let i = 0; i < Math.round(seconds * 20) && holes.size > 0; i++) holes.update(1 / 20, world);
    };
    const early = -holes.flowAt(h.cx + 5, h.cy, h.cz)[0];
    // half-way: Hawking's curve — four fifths of its mass is still there
    run(tau / 2);
    expect(h.s).toBeCloseTo(0.5, 2);
    expect(h.mass / (3 * M0)).toBeCloseTo(hawkingFraction(h.s), 9);
    expect(h.mass / (3 * M0)).toBeGreaterThan(0.79);
    expect(holes.vortexViews(0, 10, 0, 64, 4, 16)[0]).toMatchObject({ phase: PHASE.EVAPORATE });
    run(tau * 0.45);
    const late = -holes.flowAt(h.cx + 5, h.cy, h.cz)[0];
    expect(early).toBeGreaterThan(0); // still falling in
    expect(late).toBeLessThan(0); // its light blows outward now
    expect(holes.flash().color).toBe(0xcfe4ff);
    expect(holes.flash().intensity).toBeGreaterThan(100);
    run(tau * 0.06);
    expect(holes.size).toBe(0);
    expect(world.getBlock(6, 10, 6)).toBe(B.AIR);
    const events = holes.drainEvents();
    // its memory comes back out, the last in first, then it is gone
    expect(events.map((e) => e.type)).toEqual(['radiate', 'radiate', 'evaporated']);
    expect(events[0]).toMatchObject({ what: whatOfBeing('pig'), n: 1 });
    expect(events[1]).toMatchObject({ what: B.STONE, n: 9 });
    expect(events[2]).toMatchObject({ mass: 3 * M0, size: 3 });
    expect(holes.vortexViews(0, 10, 0, 64, 4, 16)[0]).toMatchObject({ phase: PHASE.BURST, seed: BURST_HAWKING, size: 3 });
  });
  it('a Hawking Seed placed within a vortex’s tides is swallowed before anything else; one eaten later charges it too', () => {
    const holes = new BlackHoles();
    holes.motion = false;
    const world = fakeWorld(holes);
    const h = vortex(holes, world, 6, 10, 6);
    for (let q = 4; q <= 8; q++) world.setBlock(q, 9, 6, B.STONE); // plenty of nearer food
    world.setBlock(9, 10, 6, B.HAWKING_SEED); // 3 m away
    const eaten = holes.update(1e-3, world); // no round is due yet: the seed goes at once all the same
    expect(eaten.map((e) => e.id)).toEqual([B.HAWKING_SEED]);
    expect([h.phase, h.charge]).toEqual([PHASE.VORTEX, HAWKING_SEED_CHARGE]); // one seed charges a new hole: it takes two
    expect(h.memory.count(B.HAWKING_SEED)).toBe(1);
    expect(world.getBlock(9, 10, 6)).toBe(B.AIR);
    world.setBlock(9, 10, 6, B.HAWKING_SEED);
    expect(holes.update(1e-3, world).map((e) => e.id)).toEqual([B.HAWKING_SEED]);
    expect(h.phase).toBe(PHASE.EVAPORATE);
    expect(h.memory.count(B.HAWKING_SEED)).toBe(2);
    for (let i = 0; i < 30; i++) expect(holes.update(0.2, world).length).toBe(0); // an evaporating hole eats nothing
  });
});

describe('blackholes: saving (§109.8)', () => {
  it('exportHoles / importHoles carry the mass, the charge and the memory; a plain seed-mass hole is not written', () => {
    const holes = new BlackHoles();
    holes.motion = false;
    const world = fakeWorld(holes);
    const a = vortex(holes, world, 1, 30, 2);
    vortex(holes, world, 40, 30, 2);
    a.mass = 2.5 * M0;
    a.charge = 2;
    a.memory.record(B.STONE, 0x21, 7);
    holes._resize(a);
    const rows = holes.exportHoles();
    expect(rows).toEqual([[1, 30, 2, 250000, 2, [tesseractIndex(B.STONE, 0x21), 7]]]);
    const again = new BlackHoles();
    again.add(1, 30, 2);
    again.add(40, 30, 2);
    expect(again.importHoles([...rows, [99, 1, 1, 5, 0, []], 'junk', [1, 30]])).toBe(1);
    const h = again.holes.get('1,30,2');
    expect([h.mass, h.charge, h.memory.count(B.STONE)]).toEqual([250000, 2, 7]);
    expect(h.rh).toBeCloseTo(shadowRadius(2.5, 0.8), 12);
    expect(again.importHoles(null)).toBe(0);
  });
  it('storage keeps `holes` (normalizeHolesJSON) and drops malformed rows with a warning', () => {
    const rows = [[1, 30, 2, 250000, 2, [300, 7]]];
    expect(normalizeHolesJSON(rows)).toEqual(rows);
    const warnings = [];
    expect(normalizeHolesJSON([[1, 30, 2, 5000], [1.5, 0, 0, 5], [0, 0, 0, -1], 'x', [2, 2, 2, 9, 'q', [300, 1, 5]]], warnings)).toEqual([
      [1, 30, 2, 5000, 0, []], [2, 2, 2, 9, 0, [300, 1]],
    ]);
    expect(warnings).toEqual(['holes: 3 malformed or surplus rows dropped']);
    const base = {
      seed: 7, time: 0.3, day: 2, player: { x: 0, y: 80, z: 0, yaw: 0, pitch: 0, flying: false }, hotbar: [1, 2, 3, 4, 5, 6, 7, 8, 9],
      selected: 0, edits: {},
    };
    const text = serializeSave({ ...base, blackholes: true, holes: rows });
    expect(JSON.parse(text).holes).toEqual(rows);
    const loaded = deserializeSave(text);
    expect((loaded.save ?? loaded).holes).toEqual(rows);
    expect('holes' in JSON.parse(serializeSave({ ...base, holes: [] }))).toBe(false);
  });
});
