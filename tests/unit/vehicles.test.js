// Unit tests for src/vehicleData.js, src/vehicles.js, src/vehicleControl.js and src/vehicleModels.js (CONTRACTS §111).
import { describe, it, expect } from 'vitest';
import {
  VEHICLES, VEHICLE_KEYS, VEHICLE_ITEMS, WEAPONS, G, KEG_KG, SHORT_CREW, craterRadius, maxThrust, groundPower, rotorPower,
} from '../../src/vehicleData.js';
import { Vehicles, VEHICLE_MAX, muzzleOf, toWorld, ramEnergy, RAM_LOG, RAM_LEAVES, hullCells } from '../../src/vehicles.js';
import { createVehicleControl } from '../../src/vehicleControl.js';
import { vehicleParts, camoPixels } from '../../src/vehicleModels.js';
import { VEHICLE_LOOPS, VEHICLE_SOUNDS } from '../../src/vehicleSounds.js';
import { BLOCK } from '../../src/blocks.js';
import { BLAST_RADIUS, WORLD_HEIGHT, EYE_HEIGHT } from '../../src/config.js';
import { blastRadius } from '../../src/explosions.js';
import { ITEMS } from '../../src/items.js';
import { RECIPES } from '../../src/crafting.js';
import { normalizeVehiclesJSON, serializeSave, deserializeSave } from '../../src/storage.js';

/** Ground `h(x, z)` high (world units), the cells by axial coordinate. */
const land = (h = () => 10) => (q, y, r) => (y < h(q + r / 2, (r * Math.sqrt(3)) / 2) ? BLOCK.STONE : BLOCK.AIR);
const flat = land();
const envOf = (getBlock, o = {}) => ({
  getBlock, loaded: () => true, smash: () => true, solidAt: (x, y) => y < 10, liquidAt: () => false, ...o,
});
const run = (V, s, env, f) => {
  for (let t = 0; t < s; t += 1 / 30) {
    if (f) f(t);
    V.update(1 / 30, env);
  }
};
const put = (kind, get = flat) => {
  const V = new Vehicles(() => 0.5);
  const res = V.place(kind, 0, 10, 0, 0, get);
  expect(res.ok, res.message).toBe(true);
  const v = /** @type {*} */ (res.vehicle);
  V.board(v, 'player', 0);
  v.in.brake = false;
  return { V, v };
};

describe('the machines (vehicleData.js)', () => {
  it('three vehicles; their items, parts, ammunition and recipes are real, and everything they fire exists', () => {
    expect(VEHICLE_KEYS).toEqual(['humvee', 'tank', 'helicopter']);
    for (const k of VEHICLE_ITEMS) {
      expect(ITEMS[k], k).toBeDefined();
      expect(RECIPES.some((r) => r.outputs[0].k === k), k).toBe(true);
    }
    for (const w of Object.values(WEAPONS)) expect(VEHICLE_ITEMS).toContain(w.ammo);
  });
  it('the Humvee is unarmed; the Tank and the Helicopter give every gun to a seat', () => {
    expect(VEHICLES.humvee.mounts).toHaveLength(0);
    expect(VEHICLES.humvee.seats).toHaveLength(4);
    for (const k of ['tank', 'helicopter']) {
      const d = VEHICLES[k];
      const served = new Set(d.seats.flatMap((s) => [s.primary, s.secondary]).filter((i) => i !== null));
      expect(served.size, k).toBe(d.mounts.length);
      for (const m of d.mounts) expect(WEAPONS[m.weapon], m.weapon).toBeDefined();
    }
    expect(Object.values(WEAPONS).filter((w) => w.crew >= 2).length).toBeGreaterThanOrEqual(4); // crew-served
  });
  it('the powers are scaled by gravity as physics says: ground power as g, rotor power as g^1.5', () => {
    expect(groundPower(100)).toBeCloseTo(100 * (G / 9.81), 9);
    expect(rotorPower(100)).toBeCloseTo(100 * (G / 9.81) ** 1.5, 9);
    const h = VEHICLES.helicopter;
    const ratio = maxThrust(h) / (h.mass * G);
    expect(ratio).toBeGreaterThan(1.3); // it can climb
    expect(ratio).toBeLessThan(2.2); // …and is still a heavy machine
  });
  it('a shell bursts by the kegs\' own law: a keg\'s charge makes a keg\'s crater', () => {
    expect(craterRadius(KEG_KG)).toBeCloseTo(blastRadius(1), 9);
    expect(craterRadius(KEG_KG)).toBe(BLAST_RADIUS);
    expect(craterRadius(0)).toBe(0);
    expect(craterRadius(WEAPONS.cannon.he)).toBeLessThan(BLAST_RADIUS);
  });
});

describe('moving (vehicles.js): one model for all three', () => {
  it('wheels and tracks reach their governed speed and stop within a few seconds; the tank is the slower', () => {
    const top = {};
    for (const k of ['humvee', 'tank']) {
      const { V, v } = put(k);
      v.in.throttle = 1;
      run(V, 8, envOf(flat));
      top[k] = V.speedOf(v);
      expect(top[k]).toBeGreaterThan(VEHICLES[k].top * 0.9);
      expect(top[k]).toBeLessThan(VEHICLES[k].top + 0.5);
      v.in.throttle = 0;
      v.in.brake = true;
      run(V, 4, envOf(flat));
      expect(Math.abs(V.speedOf(v))).toBeLessThan(0.1);
    }
    expect(top.tank).toBeLessThan(top.humvee);
  });
  it('a one-cell step is climbed, a two-cell wall stops it (and costs hull at speed)', () => {
    // steps of one cell every five metres to the north (−z)
    const stairs = land((x, z) => 10 + Math.max(0, Math.floor((-z - 6) / 5)));
    const { V, v } = put('humvee', stairs);
    v.in.throttle = 1;
    run(V, 5, envOf(stairs));
    expect(v.z).toBeLessThan(-25);
    expect(v.y).toBeGreaterThan(12);
    const wall = land((x, z) => (z < -14 ? 13 : 10));
    const w = put('humvee', wall);
    w.v.in.throttle = 1;
    let hurt = 0;
    run(w.V, 5, envOf(wall, { hurtVehicle: (_v, n) => { hurt += n; } }));
    expect(w.v.z).toBeGreaterThan(-14);
    expect(w.v.y).toBeCloseTo(10, 1);
    expect(hurt).toBeGreaterThan(0);
  });
  it('a parked vehicle stands still on a bank, and a driverless one is braked', () => {
    const slope = land((x, z) => 10 + Math.max(0, Math.floor(-z / 3)));
    const V = new Vehicles(() => 0.5);
    const v = /** @type {*} */ (V.place('humvee', 0, 14, -4, 0, slope).vehicle);
    const at = [v.x, v.z];
    run(V, 6, envOf(slope));
    expect(Math.hypot(v.x - at[0], v.z - at[1])).toBeLessThan(0.3);
  });
  it('the tank turns on the spot; the Humvee only while it rolls', () => {
    const t = put('tank');
    t.v.in.steer = 1;
    run(t.V, 1, envOf(flat));
    expect(t.v.yaw).toBeGreaterThan(0.5);
    const h = put('humvee');
    h.v.in.steer = 1;
    run(h.V, 1, envOf(flat));
    expect(Math.abs(h.v.yaw)).toBeLessThan(0.02);
    h.v.in.throttle = 1;
    run(h.V, 2, envOf(flat));
    expect(Math.abs(h.v.yaw)).toBeGreaterThan(0.3);
  });
  it('leaves give way and a fast, heavy vehicle snaps a log; built blocks stop it', () => {
    expect(ramEnergy(BLOCK.OAK_LEAVES)).toBe(RAM_LEAVES);
    expect(ramEnergy(BLOCK.OAK_LOG)).toBe(RAM_LOG);
    for (const id of [BLOCK.STONE, BLOCK.OAK_PLANKS, BLOCK.BRICKS, BLOCK.GLASS, BLOCK.WICKER_BASKET]) expect(ramEnergy(id)).toBe(Infinity);
    const wallOf = (id) => {
      const cells = new Map();
      const get = (q, y, r) => {
        const z = (r * Math.sqrt(3)) / 2;
        const k = `${q},${y},${r}`;
        if (cells.has(k)) return cells.get(k);
        if (y < 10) return BLOCK.STONE;
        return y < 12 && z <= -20 && z > -21 ? id : BLOCK.AIR;
      };
      return { get, cells };
    };
    const through = (kind, id) => {
      const W = wallOf(id);
      const { V, v } = put(kind, W.get);
      let smashed = 0;
      run(V, 5, envOf(W.get, { smash: (q, y, r) => { smashed++; W.cells.set(`${q},${y},${r}`, BLOCK.AIR); return true; } }), () => { v.in.throttle = 1; });
      return { z: v.z, smashed };
    };
    expect(through('tank', BLOCK.OAK_LEAVES).z).toBeLessThan(-25);
    const stop = through('humvee', BLOCK.OAK_PLANKS);
    expect(stop.smashed).toBe(0);
    expect(stop.z).toBeGreaterThan(-21);
  });
  it('the helicopter spools up, climbs with the stick, holds itself up hands off, leans to fly, and sinks softly to land', () => {
    const { V, v } = put('helicopter');
    v.in.lift = 1;
    run(V, 8, envOf(flat));
    expect(v.rotor).toBe(1);
    expect(v.y).toBeGreaterThan(20);
    v.in.lift = 0;
    run(V, 4, envOf(flat));
    expect(Math.abs(v.vy)).toBeLessThan(1);
    const y = v.y;
    run(V, 6, envOf(flat), () => { v.in.throttle = 1; });
    expect(V.speedOf(v)).toBeGreaterThan(15);
    expect(V.speedOf(v)).toBeLessThan(VEHICLES.helicopter.top + 1);
    v.in.throttle = 0;
    run(V, 6, envOf(flat));
    expect(Math.abs(V.speedOf(v))).toBeLessThan(1); // it stops itself
    expect(Math.abs(v.y - y)).toBeLessThan(12);
    let hurt = 0;
    run(V, 40, envOf(flat, { hurtVehicle: (_v, n) => { hurt += n; } }), () => { v.in.lift = v.onGround ? 0 : -1; });
    expect(v.onGround).toBe(true);
    expect(v.y).toBeCloseTo(10, 1);
    expect(hurt).toBe(0);
    expect(v.y).toBeLessThan(WORLD_HEIGHT);
  });
  it('a rotor that meets a wall costs hull; with no fuel the engine gives nothing', () => {
    const walled = land((x) => (x > 4.2 ? 30 : 10));
    const { V, v } = put('helicopter', walled);
    let hurt = 0;
    run(V, 4, envOf(walled, { hurtVehicle: (_v, n, why) => { if (why === 'rotor') hurt += n; } }));
    expect(v.rotor).toBeGreaterThan(0.5);
    expect(hurt).toBeGreaterThan(1);
    const dry = put('humvee');
    dry.v.fuel = 0;
    dry.v.in.throttle = 1;
    run(dry.V, 3, envOf(flat));
    expect(Math.abs(dry.V.speedOf(dry.v))).toBeLessThan(0.1);
    dry.v.fuel = 5;
    run(dry.V, 3, envOf(flat));
    expect(dry.v.fuel).toBeLessThan(5);
    const creative = put('humvee');
    run(creative.V, 3, envOf(flat, { freeFuel: true }), () => { creative.v.in.throttle = 1; });
    expect(creative.v.fuel).toBe(VEHICLES.humvee.tank);
  });
});

describe('seats, guns and rounds', () => {
  it('seats are taken and changed; the last one out leaves it braked', () => {
    const { V, v } = put('tank');
    expect(V.board(v, 'player', 2)).toBe(2);
    expect(v.seats).toEqual([null, null, 'player']);
    expect(V.board(v, 'other', 2)).toBe(-1);
    expect(V.board(v, 'other')).toBe(0);
    V.leave(v, 'other');
    V.leave(v, 'player');
    expect(v.in.brake).toBe(true);
    expect(v.in.throttle).toBe(0);
  });
  it('the turret slews at its own rate; the gun follows the hull\'s lean; a door gun stays in its arc', () => {
    const { V, v } = put('tank');
    V.aim(v, 1, Math.PI / 2, 0, 0.1);
    expect(v.mounts[0].yaw).toBeCloseTo(0.09, 2); // 0.9 rad/s
    for (let i = 0; i < 100; i++) V.aim(v, 1, Math.PI / 2, 0, 0.1);
    expect(v.mounts[0].yaw).toBeCloseTo(Math.PI / 2, 2);
    const mz = muzzleOf(v, 0);
    expect(mz.dir[0]).toBeCloseTo(-1, 2); // +90° is to the left
    v.pitch = 0.2;
    for (let i = 0; i < 100; i++) V.aim(v, 1, 0, 0.1, 0.1);
    expect(v.mounts[0].pitch).toBeCloseTo(-0.1, 2); // nose up 0.2: the gun looks down to stay at 0.1
    const heli = put('helicopter');
    for (let i = 0; i < 200; i++) heli.V.aim(heli.v, 2, -Math.PI / 2, 0, 0.1); // the left door, asked to look right
    const m = VEHICLES.helicopter.mounts[2];
    expect(Math.abs(heli.v.mounts[2].yaw - m.facing)).toBeLessThanOrEqual(m.arc + 1e-9);
  });
  it('a round needs loading; a short crew loads slower; no ammunition means no round', () => {
    const { V, v } = put('tank');
    V.board(v, 'player', 1);
    let shells = 1;
    const env = { free: false, takeAmmo: (k) => (k === 'tank_shell' && shells > 0 ? (shells--, true) : false) };
    expect(V.fire(v, 0, env)).toMatchObject({ shot: false, loading: true, empty: false });
    const w = WEAPONS.cannon;
    expect(v.mounts[0].reload).toBeCloseTo(w.reload * SHORT_CREW ** (w.crew - 1), 6);
    run(V, w.reload * SHORT_CREW ** (w.crew - 1) + 0.1, envOf(flat));
    expect(V.fire(v, 0, env).shot).toBe(true);
    expect(V.shots).toHaveLength(1);
    expect(V.fire(v, 0, env)).toMatchObject({ shot: false, empty: true });
    // more hands, less time
    V.board(v, 'other', 0);
    V.board(v, 'third', 2);
    expect(V.hands(v)).toBe(3);
    shells = 1;
    V.fire(v, 0, env);
    expect(v.mounts[0].reload).toBeCloseTo(w.reload, 6);
  });
  it('a machine gun overheats, then cools; recoil pushes the tank back', () => {
    const { V, v } = put('tank');
    V.board(v, 'player', 2);
    const m = v.mounts[2];
    m.loaded = 200;
    let shots = 0;
    for (let i = 0; i < 400 && !m.hot; i++) {
      m.cool = 0;
      if (V.fire(v, 2, { free: true, takeAmmo: () => true }).shot) shots++;
      m.loaded = 200;
      V.shots.length = 0;
    }
    expect(m.hot).toBe(true);
    expect(shots).toBeGreaterThan(20);
    expect(V.fire(v, 2, { free: true, takeAmmo: () => true }).hot).toBe(true);
    run(V, 10, envOf(flat));
    expect(m.hot).toBe(false);
    const c = put('tank');
    c.V.board(c.v, 'player', 1);
    c.v.mounts[0].loaded = 1;
    c.v.vx = c.v.vz = 0;
    c.V.fire(c.v, 0, { free: true, takeAmmo: () => true });
    expect(c.V.speedOf(c.v)).toBeLessThan(0);
  });
  it('a shell flies, falls by gravity and reports where it hit, the mob first', () => {
    const { V, v } = put('tank');
    V.board(v, 'player', 1);
    v.mounts[0].loaded = 1;
    v.mounts[0].pitch = 0.05;
    V.fire(v, 0, { free: true, takeAmmo: () => true });
    const hits = [];
    run(V, 6, envOf(flat, { onShot: (s, h) => hits.push([s.weapon, h.cell ? 'cell' : h.mob ? 'mob' : 'vehicle']) }));
    expect(hits).toEqual([['cannon', 'cell']]);
    expect(V.shots).toHaveLength(0);
    v.mounts[0].loaded = 1;
    V.fire(v, 0, { free: true, takeAmmo: () => true });
    const mob = {};
    const seen = [];
    run(V, 1, envOf(flat, { onShot: (s, h) => seen.push(h.mob === mob), hitMob: () => mob }));
    expect(seen).toEqual([true]);
  });
  it('armour keeps out its share of a blow; a crash and a blast are hull; nothing more than a vehicle is destroyed twice', () => {
    const { V, v } = put('tank');
    V.damage(v, 100);
    expect(v.hull).toBeCloseTo(400 - 100 * 0.15, 5);
    expect(V.damage(v, 1000, true)).toBe(true);
    const h = put('humvee');
    const before = h.v.hull;
    const dead = h.V.blast(h.v.x + 1, h.v.y, h.v.z, 3.5);
    expect(h.v.hull).toBeLessThan(before);
    expect(dead.length === 0 || dead[0] === h.v).toBe(true);
    expect(h.V.blast(1e4, 10, 0, 3.5)).toHaveLength(0);
  });
});

describe('placing, pushing out, saving', () => {
  it('refuses a wall, another vehicle and the thirteenth; stands on the ground', () => {
    const V = new Vehicles(() => 0.5);
    expect(V.place('humvee', 0, 10, 0, 0, land(() => 0)).ok).toBe(false); // no ground in reach
    const wall = land((x, z) => (z < -0.5 ? 14 : 10));
    expect(V.place('tank', 0, 10, 0, 0, wall).ok).toBe(false);
    expect(V.place('humvee', 0, 10, 0, 0, flat).ok).toBe(true);
    expect(V.place('humvee', 1, 10, 0, 0, flat).ok).toBe(false);
    expect(V.list[0].y).toBe(10);
    for (let i = 1; i < VEHICLE_MAX; i++) expect(V.place('humvee', i * 8, 10, 0, 0, flat).ok).toBe(true);
    expect(V.place('humvee', 200, 10, 0, 0, flat)).toMatchObject({ ok: false });
  });
  it('an outline pose reads the same cells however it is turned by whole cells (hullCells is empty on open ground)', () => {
    const { v } = put('tank');
    for (let yaw = 0; yaw < 6.3; yaw += 0.7) expect(hullCells(v, flat, 0, 0, yaw)).toHaveLength(0);
  });
  it('a person inside its box is pushed out to the side, one on top stands on it', () => {
    const { V, v } = put('humvee');
    const side = V.pushOut(0.5, 10, 0, 1.8, 0.28);
    expect(side).not.toBeNull();
    expect(Math.abs(side.dx) + Math.abs(side.dz)).toBeGreaterThan(0);
    expect(side.on).toBe(false);
    const top = V.pushOut(0.5, v.y + VEHICLES.humvee.height - 0.2, 0, 1.8, 0.28);
    expect(top.on).toBe(true);
    expect(V.pushOut(6, 10, 0, 1.8, 0.28)).toBeNull();
  });
  it('saves and loads its place, hull, fuel and the rounds in each gun; bad rows are dropped', () => {
    const { V, v } = put('tank');
    v.hull = 222;
    v.fuel = 100;
    v.mounts[1].loaded = 7;
    const rows = V.export();
    const W = new Vehicles();
    expect(W.load(JSON.parse(JSON.stringify(rows)))).toBe(1);
    expect(W.list[0]).toMatchObject({ kind: 'tank', hull: 222, fuel: 100, rotor: 0 });
    expect(W.list[0].mounts[1].loaded).toBe(7);
    expect(W.list[0].in.brake).toBe(true);
    const warnings = [];
    expect(normalizeVehiclesJSON([['tank', 1, 2, 3, 0, 100, 10, [5, -2, 'x']], ['bomber', 1, 2, 3, 0, 1, 1, []], null, ['humvee', 1, NaN, 3, 0, 1, 1]], warnings))
      .toEqual([['tank', 1, 2, 3, 0, 100, 10, [5, 0, 0]]]);
    expect(warnings).toHaveLength(1);
    expect(normalizeVehiclesJSON(Array.from({ length: 40 }, () => ['tank', 0, 0, 0, 0, 1, 1, []]))).toHaveLength(12);
  });
  it('the save round-trips through storage, and an old save has none', () => {
    const base = { version: 2, seed: 1, time: 0.5, day: 0, player: { x: 0, y: 70, z: 0, yaw: 0, pitch: 0, flying: false }, hotbar: [], selected: 0, edits: {} };
    const text = serializeSave(/** @type {*} */ ({ ...base, vehicles: [['humvee', 1, 70, 2, 0.5, 90, 120, []]] }));
    const save = /** @type {*} */ (deserializeSave(text));
    expect(save.vehicles).toEqual([['humvee', 1, 70, 2, 0.5, 90, 120, []]]);
    expect(/** @type {*} */ (deserializeSave(serializeSave(/** @type {*} */ (base)))).vehicles).toBeUndefined();
  });
});

describe('the player and the vehicles (vehicleControl.js)', () => {
  const make = (over = {}) => {
    const pack = new Map(Object.entries(over.pack ?? {}));
    const player = { x: 0, y: 10, z: 6, vx: 0, vy: 0, vz: 0, onGround: true, flying: false };
    const says = [];
    const bursts = [];
    const struck = [];
    let view = 'first';
    const ctx = {
      world: () => ({ getBlock: flat, hasChunkAt: () => true }), player: () => player, controls: { yaw: 0, pitch: 0 },
      survival: () => over.survival ?? false, onServer: () => over.net ?? false, touch: () => false,
      count: (k) => pack.get(k) ?? 0, take: (k, n) => pack.set(k, (pack.get(k) ?? 0) - n), heldKey: () => over.held ?? null,
      useHeld: () => pack.set(over.held, (pack.get(over.held) ?? 0) - 1), drop: (k, n) => pack.set(k, (pack.get(k) ?? 0) + n),
      hasTool: () => over.hammer ?? false, hint: (t) => says.push(t), log: (t) => says.push(t),
      audio: { playRecipe: () => {}, startLoop: () => ({ set: () => {}, stop: () => {} }) }, particles: { emit: () => {} },
      volumeAt: () => 1, hitMob: () => null, strike: (t, p) => struck.push([t, p]), mobs: () => over.mobs ?? [],
      burst: (x, y, z, r) => { bursts.push([x, y, z, r]); return true; }, smash: () => true, solidAt: (x, y) => y < 10, liquidAt: () => false,
      hurtPlayer: () => {}, getView: () => view, setView: (m) => { view = m; },
    };
    const VC = createVehicleControl(/** @type {*} */ (ctx));
    return { VC, ctx, pack, player, says, bursts, struck, view: () => view };
  };
  const mouse = (o = {}) => ({ left: false, right: false, leftPressed: false, rightPressed: false, ...o });
  const input = (o = {}) => ({ forward: 0, strafe: 0, jump: false, sneak: false, ...o });

  it('Place stands the vehicle in hand clear of the player, in Survival spends it and leaves a quarter of fuel and no rounds', () => {
    const { VC, pack } = make({ survival: true, held: 'tank', pack: { tank: 1 } });
    expect(VC.placeStep(mouse({ rightPressed: true }))).toBe(true);
    expect(VC.vehicles.list).toHaveLength(1);
    expect(pack.get('tank')).toBe(0);
    const v = VC.vehicles.list[0];
    expect(Math.hypot(v.x, v.z - 6)).toBeGreaterThan(VEHICLES.tank.half);
    expect(v.fuel).toBe(VEHICLES.tank.tank * 0.25);
    expect(v.mounts.every((m) => m.loaded === 0)).toBe(true);
    const c = make({ held: 'tank' });
    c.VC.placeStep(mouse({ rightPressed: true }));
    expect(c.VC.vehicles.list[0].mounts.every((m) => m.loaded > 0)).toBe(true); // Creative: loaded
    expect(make({ held: 'rock' }).VC.placeStep(mouse({ rightPressed: true }))).toBe(false);
    const net = make({ held: 'tank', net: true });
    expect(net.VC.placeStep(mouse({ rightPressed: true }))).toBe(true);
    expect(net.VC.vehicles.list).toHaveLength(0);
  });
  it('R gets in (the outside view), changes seats, and gets out beside it with the view put back', () => {
    const T = make({ held: 'tank' });
    T.VC.placeStep(mouse({ rightPressed: true }));
    const v = T.VC.vehicles.list[0];
    T.VC.setTarget({ vehicle: v, distance: 2 });
    expect(T.VC.rStep()).toBe(true);
    expect(T.VC.riding()).toMatchObject({ seat: 0 });
    expect(T.view()).toBe('behind');
    T.VC.seat(1);
    expect(v.seats).toEqual([null, 'player', null]);
    T.VC.step(0.05);
    const e = toWorld(v, VEHICLES.tank.seats[1].eye);
    expect(T.player.y).toBeCloseTo(e[1] - EYE_HEIGHT, 3);
    expect(T.VC.rStep()).toBe(true);
    expect(T.VC.riding()).toBeNull();
    expect(T.view()).toBe('first');
    expect(T.VC.vehicles.contains(v, T.player.x, T.player.y + 0.5, T.player.z)).toBe(false);
  });
  it('W drives from any seat; a trigger loads, fires and a shell bursts by its filling', () => {
    const T = make({ held: 'tank' });
    T.VC.placeStep(mouse({ rightPressed: true }));
    const v = T.VC.vehicles.list[0];
    T.VC.boardNow(v, 1);
    for (let i = 0; i < 30; i++) {
      T.VC.driveStep(input({ forward: 1 }), mouse(), 1 / 30);
      T.VC.step(1 / 30);
    }
    expect(T.VC.vehicles.speedOf(v)).toBeGreaterThan(1);
    for (let i = 0; i < 150 && T.bursts.length === 0; i++) {
      T.VC.driveStep(input(), mouse({ left: true }), 1 / 30);
      T.VC.step(1 / 30);
    }
    expect(T.bursts.length).toBeGreaterThan(0);
    expect(T.bursts[0][3]).toBeCloseTo(craterRadius(WEAPONS.cannon.he), 6);
    expect(T.VC.hudView()).toMatchObject({ name: 'Tank', seats: [{ here: false }, { here: true }, { here: false }] });
    expect(T.VC.gunPoint()).toHaveLength(3);
  });
  it('R with a Fuel Can fills half the tank, with a Steel Plate mends a fifth; a full one takes neither', () => {
    const T = make({ survival: true, held: 'fuel_can', pack: { fuel_can: 2 } });
    T.VC.vehicles.place('tank', 0, 10, 0, 0, flat);
    const v = T.VC.vehicles.list[0];
    v.fuel = 0;
    T.VC.setTarget({ vehicle: v, distance: 2 });
    T.VC.rStep();
    expect(v.fuel).toBe(VEHICLES.tank.tank * 0.5);
    expect(T.pack.get('fuel_can')).toBe(1);
    v.fuel = VEHICLES.tank.tank;
    T.VC.rStep();
    expect(T.pack.get('fuel_can')).toBe(1);
    const P = make({ survival: true, held: 'steel_plate', pack: { steel_plate: 1 } });
    P.VC.vehicles.place('humvee', 0, 10, 0, 0, flat);
    const h = P.VC.vehicles.list[0];
    h.hull = 50;
    P.VC.setTarget({ vehicle: h, distance: 2 });
    expect(P.VC.hintText()).toContain('mend');
    P.VC.rStep();
    expect(h.hull).toBe(70);
    expect(P.pack.get('steel_plate')).toBe(0);
  });
  it('Shift and a click packs it up (Survival: with a steel hammer), giving back what it holds', () => {
    const T = make({ survival: true, hammer: false });
    T.VC.vehicles.place('tank', 0, 10, 0, 0, flat);
    const v = T.VC.vehicles.list[0];
    v.mounts[0].loaded = 1;
    T.VC.setTarget({ vehicle: v, distance: 2 });
    T.VC.digStep(mouse({ leftPressed: true }), true);
    expect(T.VC.vehicles.list).toHaveLength(1);
    const U = make({ survival: true, hammer: true });
    U.VC.vehicles.place('tank', 0, 10, 0, 0, flat);
    const u = U.VC.vehicles.list[0];
    u.mounts[0].loaded = 1;
    U.VC.setTarget({ vehicle: u, distance: 2 });
    U.VC.digStep(mouse({ leftPressed: true }), true);
    expect(U.VC.vehicles.list).toHaveLength(0);
    expect(U.pack.get('tank')).toBe(1);
    expect(U.pack.get('tank_shell')).toBe(1);
    expect(U.VC.digStep(mouse(), false)).toBe(false);
  });
  it('aboard, the hull takes what strikes from outside; at nothing it bursts, gives scrap and puts the crew out', () => {
    const T = make({ survival: true, pack: {} });
    T.VC.vehicles.place('humvee', 0, 10, 0, 0, flat);
    const v = T.VC.vehicles.list[0];
    T.VC.boardNow(v, 0);
    const hull = v.hull;
    expect(T.VC.shield(10)).toBe(true);
    expect(v.hull).toBeLessThan(hull);
    v.hull = 0.5;
    T.VC.shield(20);
    T.VC.step(0.01);
    expect(T.VC.vehicles.list).toHaveLength(0);
    expect(T.VC.riding()).toBeNull();
    expect(T.bursts).toHaveLength(1);
    expect(T.pack.get('steel_plate')).toBe(3);
    expect(T.VC.shield(1)).toBe(false);
  });
  it('a vehicle at speed knocks a creature aside once in a while', () => {
    const mob = { x: 0, y: 10, z: 0 };
    const T = make({ mobs: [{ kind: 'zombie', mob }] });
    T.VC.vehicles.place('humvee', 0, 10, 0, 0, flat);
    const v = T.VC.vehicles.list[0];
    v.vz = -12;
    T.VC.step(0.01);
    expect(T.struck).toHaveLength(1);
    v.vz = -12;
    T.VC.step(0.01);
    expect(T.struck).toHaveLength(1); // not again at once
  });
});

describe('the look and the sounds', () => {
  it('each kind has its parts, with finite geometry and a colour for every vertex; the parts that move are there', () => {
    const need = { humvee: ['body', 'wheelFL', 'wheelRR'], tank: ['body', 'turret', 'cannon', 'coax', 'roofgun'], helicopter: ['body', 'rotor', 'tailrotor', 'chin', 'doorL', 'doorR'] };
    for (const k of VEHICLE_KEYS) {
      const parts = vehicleParts(k);
      for (const n of need[k]) expect(parts.some((p) => p.name === n), `${k} ${n}`).toBe(true);
      for (const p of parts) {
        expect([...p.geo.positions].every(Number.isFinite)).toBe(true);
        expect(p.colors.length).toBe(p.geo.positions.length);
      }
    }
    expect(camoPixels().length).toBe(64 * 64 * 4);
    expect(camoPixels()).toEqual(camoPixels()); // the same every time
  });
  it('a sound for every gun and an engine for every kind; none lasts longer than it says', () => {
    for (const w of Object.values(WEAPONS)) expect(VEHICLE_SOUNDS[w.sound], w.sound).toBeDefined();
    for (const k of VEHICLE_KEYS) expect(VEHICLE_LOOPS[k]).toBeDefined();
    for (const r of Object.values(VEHICLE_SOUNDS)) for (const l of r.layers) expect((l.delay ?? 0) + (l.attack ?? 0) + l.decay).toBeLessThanOrEqual(r.dur + 1e-9);
  });
});
