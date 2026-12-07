// Caelancraft — the vehicles: how they move, what they run into, their crews, guns and rounds (PURE: no three, no DOM, no
// Math.random of its own). See src/CONTRACTS.md §111; the machines themselves are vehicleData.js.
//
// A vehicle is a box on its wheels' (tracks', skids') contacts. The forces on it are a few, the same for all three:
//   drive     P / v, never more than the grip μ·m·g — so a heavy thing starts slowly and a steep bank slows it
//   rolling   c·m·g, and air drag k·v²; braking and sideways slip are the grip again, μ·g
//   weight    m·g along the slope the contacts stand on (pitch and roll are the plane through them)
//   rotor     thrust T ≤ ∛(P²·2ρA) along the rotor's axis: it carries the weight and, leaned over, pulls sideways
// What it hits costs its energy: ½m·Δv² that goes into the hull, less what the armour keeps out.
// Nothing here reads the pack, the sound or the camera: main's `env` gives the blocks, the mobs and what a round does.
import {
  G, VEHICLES, WEAPONS, SHORT_CREW, AIR_DENSITY, maxThrust, dragK, craterRadius,
} from './vehicleData.js';
import { worldToHex } from './hex.js';
import { isSolid, isLiquid, isLeaves, isLog, waterSurfaceHeight, UNLOADED } from './blocks.js';

/** @typedef {import('./vehicleData.js').VehicleDef} VehicleDef */
/** @typedef {import('./types.js').GetBlockFn} GetBlockFn */

/** Most vehicles in a world (the oldest is not evicted: placing another is refused). */
export const VEHICLE_MAX = 12;
/** Most rounds in flight. */
export const SHOT_MAX = 160;
const SUB_DT = 1 / 60;
const HULL_SAMPLE = 0.45;
/** Below this specific energy (J/kg) a knock does no harm; above it, harm is the energy over HARM_FULL (J/kg) of the hull. */
const HARM_FREE = 14;
const HARM_FULL = 160;
/** A round lives this long. */
const SHOT_LIFE_S = 5;
/** Friction on a steep bank: slopes steeper than this do not let a vehicle climb (rise over run is checked by `step`). */
const CLIMB_RATE = 7;
/** The share of its grip a driver brakes with. */
const BRAKE_SHARE = 0.55;
/** The share of it the engine holds back with when the pedal is let go (it also holds the vehicle on a bank). */
const COAST_SHARE = 0.3;
/** The share of the engine that spins the rotor up, and of its drag that slows it down. */
const SPOOL_UP = 0.018;
const SPOOL_DOWN = 0.012;
/** Thin air: lift fades from here up to the ceiling (the world is 128 high). */
const AIR_THIN_Y = 108;
const AIR_TOP_Y = 138;
/** Vertical damping of the rotor disc, 1/s. */
const DISC_DAMP = 1.9;

/** Energy (J) it takes to push through a cell of leaves, and to snap a log: only what grows gives way (a house does not). */
export const RAM_LEAVES = 400;
export const RAM_LOG = 250000;
/** @param {number} id @returns {number} Infinity: it stops every vehicle */
export function ramEnergy(id) {
  return isLeaves(id) ? RAM_LEAVES : isLog(id) ? RAM_LOG : Infinity;
}

/** @param {number} a @returns {number} wrapped to [−π, π] */
export function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const approach = (x, to, by) => (x < to ? Math.min(to, x + by) : Math.max(to, x - by));

/**
 * @typedef {Object} MountState
 * @property {number} yaw      from the nose, radians (+ left)
 * @property {number} pitch
 * @property {number} loaded   rounds ready
 * @property {number} reload   s left of the reload (0: none)
 * @property {number} cool     s to the next round
 * @property {number} heat     0..1
 * @property {boolean} hot     overheated: no fire until it has cooled
 * @property {number} [reloadS]   how long the reload under way takes in all
 * @property {number} [pendingRounds]  what the reload under way will load
 */
/**
 * @typedef {Object} Vehicle
 * @property {number} id
 * @property {string} kind
 * @property {number} x @property {number} y @property {number} z   the ground point under its middle
 * @property {number} yaw @property {number} pitch @property {number} roll
 * @property {number} vx @property {number} vy @property {number} vz
 * @property {number} hull @property {number} fuel        fuel: seconds of full power
 * @property {number} rotor     rotor speed 0..1
 * @property {boolean} onGround
 * @property {boolean} drowned
 * @property {Array<string|null>} seats   who sits in each ('player' or null)
 * @property {{ throttle: number, steer: number, lift: number, brake: boolean, strafe: number, yawTo: number|null }} in
 * @property {MountState[]} mounts
 * @property {number} steer    wheels' turn (drawn)
 * @property {number} wheel    wheels' roll, rad (drawn)
 * @property {number} turretYaw @property {number} roofYaw
 * @property {number} hurt     flash left, s
 */
/**
 * @typedef {Object} Shot
 * @property {string} weapon @property {number} x @property {number} y @property {number} z
 * @property {number} vx @property {number} vy @property {number} vz
 * @property {number} age @property {number} from   the firing vehicle's id
 */

let seq = 1;

/** @param {string} kind @param {number} x @param {number} y @param {number} z @param {number} yaw @returns {Vehicle} */
export function createVehicle(kind, x, y, z, yaw) {
  const d = VEHICLES[kind];
  return {
    id: seq++, kind, x, y, z, yaw, pitch: 0, roll: 0, vx: 0, vy: 0, vz: 0, hull: d.hull, fuel: d.tank, rotor: 0, onGround: true,
    drowned: false, seats: d.seats.map(() => null), in: { throttle: 0, steer: 0, lift: 0, brake: true, strafe: 0, yawTo: null },
    mounts: d.mounts.map((m) => ({ yaw: m.facing, pitch: 0, loaded: 0, reload: 0, cool: 0, heat: 0, hot: false })),
    steer: 0, wheel: 0, turretYaw: 0, roofYaw: 0, hurt: 0,
  };
}

/** A point of the vehicle (its space: x right, y up, z back) in the world. @param {Vehicle} v @param {ArrayLike<number>} p */
export function toWorld(v, p, out = [0, 0, 0]) {
  const cy = Math.cos(v.yaw);
  const sy = Math.sin(v.yaw);
  const cp = Math.cos(v.pitch);
  const sp = Math.sin(v.pitch);
  const cr = Math.cos(v.roll);
  const sr = Math.sin(v.roll);
  // roll about z, then pitch about x, then yaw about y
  const x1 = p[0] * cr - p[1] * sr;
  const y1 = p[0] * sr + p[1] * cr;
  const y2 = y1 * cp - p[2] * sp;
  const z2 = y1 * sp + p[2] * cp;
  out[0] = v.x + x1 * cy + z2 * sy;
  out[1] = v.y + y2;
  out[2] = v.z - x1 * sy + z2 * cy;
  return out;
}

/** Where a mount's muzzle is, and the unit way it points. @param {Vehicle} v @param {number} i */
export function muzzleOf(v, i) {
  const d = VEHICLES[v.kind].mounts[i];
  const m = v.mounts[i];
  const yaw = v.yaw + m.yaw;
  const pitch = m.pitch + v.pitch * Math.cos(m.yaw) - v.roll * Math.sin(m.yaw);
  const cp = Math.cos(pitch);
  const dir = [-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp];
  const at = [...d.at];
  if (d.turret === 'main') {
    const c = Math.cos(m.yaw);
    const s = Math.sin(m.yaw);
    // the pivot turns with the turret: rotate (x, z) about the turret's middle
    const pz = 0;
    const dx = d.at[0];
    const dz = d.at[2] - pz;
    at[0] = dx * c + dz * s;
    at[2] = pz - dx * s + dz * c;
  } else if (d.turret === 'roof') {
    const c = Math.cos(v.turretYaw);
    const s = Math.sin(v.turretYaw);
    at[0] = d.at[0] * c + d.at[2] * s;
    at[2] = -d.at[0] * s + d.at[2] * c;
  }
  const p = toWorld(v, at);
  return { x: p[0] + dir[0] * d.muzzle, y: p[1] + dir[1] * d.muzzle, z: p[2] + dir[2] * d.muzzle, dir };
}

/** The highest solid top in the column at (x, z) from `from` down to `to` (cells); null when there is none. @param {GetBlockFn} get */
export function groundAt(get, x, z, from, to) {
  const [q, r] = worldToHex(x, z);
  for (let y = Math.floor(from); y >= to; y--) {
    const id = get(q, y, r);
    if (id !== UNLOADED && isSolid(id)) return y + 1;
  }
  return null;
}

/** Water over the vehicle's floor, m. @param {GetBlockFn} get @param {Vehicle} v */
function waterDepth(get, v) {
  const [q, r] = worldToHex(v.x, v.z);
  for (let y = Math.floor(v.y + 4); y >= Math.floor(v.y); y--) {
    const id = get(q, y, r);
    if (isLiquid(id)) return y + waterSurfaceHeight(id, get(q, y + 1, r)) - v.y;
  }
  return 0;
}

const PERIM = new Map();
/** The vehicle's outline, as points round the box (vehicle space x, z), no further apart than HULL_SAMPLE. @param {VehicleDef} d */
function outline(d) {
  let pts = PERIM.get(d.key);
  if (pts) return pts;
  pts = [];
  const nz = Math.ceil((d.half * 2) / HULL_SAMPLE);
  const nx = Math.ceil((d.halfW * 2) / HULL_SAMPLE);
  for (let i = 0; i <= nz; i++) {
    const z = -d.half + (2 * d.half * i) / nz;
    pts.push([-d.halfW, z], [d.halfW, z]);
  }
  for (let i = 1; i < nx; i++) {
    const x = -d.halfW + (2 * d.halfW * i) / nx;
    pts.push([x, -d.half], [x, d.half]);
  }
  PERIM.set(d.key, pts);
  return pts;
}

/**
 * The solid cells the box touches at a pose: [q, y, r] triples. A cell no higher than the step is climbed, not struck.
 * @param {Vehicle} v @param {GetBlockFn} get @param {number[][]} out
 */
export function hullCells(v, get, x, z, yaw, out = []) {
  out.length = 0;
  const d = VEHICLES[v.kind];
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const tan = Math.tan(clamp(v.pitch, -1.2, 1.2));
  const seen = new Set();
  for (const [lx, lz] of outline(d)) {
    const wx = x + lx * c + lz * s;
    const wz = z - lx * s + lz * c;
    // the plane of its contacts at this point: past the last wheel it runs level (an overhanging nose is not the plane's)
    const hb = d.base / 2;
    const base = v.y - clamp(lz, -hb, hb) * tan + lx * Math.sin(v.roll);
    const step = d.drive === 'rotor' && !v.onGround ? 0.05 : d.step;
    const lo = Math.floor(base + step + 0.02);
    const hi = Math.ceil(base + d.height) - 1;
    const [q, r] = worldToHex(wx, wz);
    for (let y = lo; y <= hi; y++) {
      const id = get(q, y, r);
      if (id === UNLOADED || isSolid(id)) {
        const key = `${q},${y},${r}`;
        if (!seen.has(key)) {
          seen.add(key);
          out.push([q, y, r, id]);
        }
      }
    }
  }
  return out;
}

/**
 * Standing heights under the contacts: front and back of each side, and the middle. null where there is nothing within
 * 6 m. @param {Vehicle} v @param {GetBlockFn} get
 */
function contacts(v, get, out) {
  const d = VEHICLES[v.kind];
  const c = Math.cos(v.yaw);
  const s = Math.sin(v.yaw);
  const tan = Math.tan(clamp(v.pitch, -1.2, 1.2));
  for (let i = 0; i < 6; i++) {
    const lx = (i % 2 === 0 ? -0.5 : 0.5) * d.track;
    const lz = (i < 2 ? -0.5 : i < 4 ? 0 : 0.5) * d.base;
    const wx = v.x + lx * c + lz * s;
    const wz = v.z - lx * s + lz * c;
    const near = v.y - lz * tan;
    out[i] = groundAt(get, wx, wz, near + d.step, Math.floor(v.y - 6));
  }
  return out;
}

const K6 = [0, 0, 0, 0, 0, 0];

export class Vehicles {
  /** @param {() => number} [random] */
  constructor(random = Math.random) {
    this._random = random;
    /** @type {Vehicle[]} */
    this.list = [];
    /** @type {Shot[]} */
    this.shots = [];
    /** bumped by anything worth saving */
    this.version = 0;
    /** @type {number[][]} */
    this._cells = [];
  }

  clear() {
    this.list.length = 0;
    this.shots.length = 0;
  }

  /**
   * Stand a vehicle on the ground at (x, z) at or below y + 2. @returns {{ ok: boolean, vehicle?: Vehicle, message?: string }}
   * @param {string} kind @param {GetBlockFn} get
   */
  place(kind, x, y, z, yaw, get) {
    if (!VEHICLES[kind]) return { ok: false, message: 'no such vehicle' };
    if (this.list.length >= VEHICLE_MAX) return { ok: false, message: `There are ${VEHICLE_MAX} vehicles in this world already. Pack one up first.` };
    const v = createVehicle(kind, x, y, z, yaw);
    const g = groundAt(get, x, z, y + 2, Math.max(0, Math.floor(y) - 8));
    if (g === null) return { ok: false, message: 'There is no ground for it to stand on here.' };
    v.y = g;
    this._settle(v, get);
    const cells = hullCells(v, get, v.x, v.z, v.yaw, this._cells);
    if (cells.length > 0) return { ok: false, message: `There is no room for a ${VEHICLES[kind].name.toLowerCase()} here.` };
    for (const o of this.list) {
      if (Math.hypot(o.x - v.x, o.z - v.z) < VEHICLES[o.kind].half + VEHICLES[kind].half && Math.abs(o.y - v.y) < 3) {
        return { ok: false, message: 'Another vehicle is in the way.' };
      }
    }
    this.list.push(v);
    this.version++;
    return { ok: true, vehicle: v };
  }

  /** @param {Vehicle} v */
  remove(v) {
    const i = this.list.indexOf(v);
    if (i >= 0) {
      this.list.splice(i, 1);
      this.version++;
    }
  }

  /** Who sits where: puts `who` into a seat (the first free one when `i` is not given). @returns {number} the seat or −1 */
  board(v, who, i = -1) {
    const at = v.seats.indexOf(who);
    const to = i >= 0 ? i : v.seats.indexOf(null);
    if (to < 0 || to >= v.seats.length || (v.seats[to] !== null && v.seats[to] !== who)) return -1;
    if (at >= 0) v.seats[at] = null;
    v.seats[to] = who;
    return to;
  }

  leave(v, who) {
    const i = v.seats.indexOf(who);
    if (i >= 0) v.seats[i] = null;
    if (v.seats.every((s) => s === null)) this._idle(v);
  }

  _idle(v) {
    v.in.throttle = 0;
    v.in.steer = 0;
    v.in.lift = 0;
    v.in.strafe = 0;
    v.in.brake = true;
    v.in.yawTo = null;
  }

  /**
   * Train a seat's guns where the eyes look. A mount turns no faster than its own rate and stays in its arc.
   * @param {Vehicle} v @param {number} seat @param {number} yaw @param {number} pitch @param {number} dt
   */
  aim(v, seat, yaw, pitch, dt) {
    const d = VEHICLES[v.kind];
    const st = d.seats[seat];
    for (const mi of [st.primary, st.secondary]) {
      if (mi === null || mi === undefined) continue;
      const md = d.mounts[mi];
      const m = v.mounts[mi];
      let want = wrapAngle(yaw - v.yaw);
      const off = wrapAngle(want - md.facing);
      if (md.arc < Math.PI) want = md.facing + clamp(off, -md.arc, md.arc);
      // what pitch it needs against the vehicle's own lean
      const wantPitch = clamp(pitch - (v.pitch * Math.cos(want) - v.roll * Math.sin(want)), md.pitch[0], md.pitch[1]);
      m.yaw = wrapAngle(m.yaw + clamp(wrapAngle(want - m.yaw), -md.rate * dt, md.rate * dt));
      m.pitch = approach(m.pitch, wantPitch, md.rate * 0.7 * dt);
      if (md.turret === 'main') v.turretYaw = m.yaw;
    }
    if (d.mounts.length > 0) {
      const first = d.mounts.findIndex((m) => m.turret === 'roof');
      if (first >= 0) v.roofYaw = v.mounts[first].yaw;
    }
  }

  /** How many hands serve the gun: the people aboard (a gun wants `crew`). */
  hands(v) {
    return v.seats.reduce((n, s) => n + (s === null ? 0 : 1), 0);
  }

  /**
   * Pull the trigger of a mount for this moment. Rounds leave as the gun's interval allows; a round needs loading first.
   * @param {Vehicle} v @param {number} i
   * @param {{ takeAmmo: (key: string) => boolean, free: boolean }} env  `takeAmmo` takes one item of the feed, false when none
   * @returns {{ shot: boolean, empty: boolean, hot: boolean, loading: boolean }}
   */
  fire(v, i, env) {
    const res = { shot: false, empty: false, hot: false, loading: false };
    const w = WEAPONS[VEHICLES[v.kind].mounts[i].weapon];
    const m = v.mounts[i];
    if (m.reload > 0) {
      res.loading = true;
      return res;
    }
    if (m.hot) {
      res.hot = true;
      return res;
    }
    if (m.loaded <= 0) {
      this._load(v, i, env);
      res.empty = m.reload <= 0;
      res.loading = m.reload > 0;
      return res;
    }
    if (m.cool > 0) return res;
    m.loaded--;
    m.cool = w.interval;
    if (w.heat > 0) {
      m.heat = Math.min(1, m.heat + w.heat);
      if (m.heat >= 1) m.hot = true;
    }
    this._shoot(v, i, w);
    res.shot = true;
    this.version++;
    return res;
  }

  _load(v, i, env) {
    const w = WEAPONS[VEHICLES[v.kind].mounts[i].weapon];
    const m = v.mounts[i];
    if (!env.free && !env.takeAmmo(w.ammo)) return;
    const short = Math.max(0, w.crew - Math.max(1, this.hands(v)));
    m.reload = w.reload * SHORT_CREW ** short;
    m.reloadS = m.reload;
    m.pendingRounds = w.rounds;
  }

  _shoot(v, i, w) {
    const mz = muzzleOf(v, i);
    const rnd = () => (this._random() - 0.5) * 2 * w.spread;
    const a = Math.atan2(-mz.dir[0], -mz.dir[2]) + rnd();
    const p = Math.asin(clamp(mz.dir[1], -1, 1)) + rnd();
    const cp = Math.cos(p);
    const dx = -Math.sin(a) * cp;
    const dy = Math.sin(p);
    const dz = -Math.cos(a) * cp;
    if (this.shots.length < SHOT_MAX) {
      this.shots.push({
        weapon: VEHICLES[v.kind].mounts[i].weapon, x: mz.x, y: mz.y, z: mz.z,
        vx: v.vx + dx * w.speed, vy: v.vy + dy * w.speed, vz: v.vz + dz * w.speed, age: 0, from: v.id,
      });
    }
    // recoil: the round's momentum pushes the vehicle back
    const k = (w.mass * w.speed) / VEHICLES[v.kind].mass;
    v.vx -= dx * k;
    v.vz -= dz * k;
  }

  // ----- moving ---------------------------------------------------------------------------------------------------

  /**
   * @param {number} dt
   * @param {{ getBlock: GetBlockFn, loaded: (x: number, z: number) => boolean, freeFuel?: boolean,
   *   smash: (q: number, y: number, r: number) => boolean, hurtVehicle?: (v: Vehicle, n: number, why: string) => void,
   *   impact?: (v: Vehicle, speed: number, why: 'crash'|'land'|'rotor') => void, onShot?: (s: Shot, h: *) => void,
   *   hitMob?: (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => *,
   *   solidAt: (x: number, y: number, z: number) => boolean, liquidAt: (x: number, y: number, z: number) => boolean }} env
   */
  update(dt, env) {
    let left = Math.min(dt, 0.1);
    while (left > 1e-6) {
      const h = Math.min(SUB_DT, left);
      for (const v of this.list) {
        if (!env.loaded(v.x, v.z)) continue;
        this._stepVehicle(v, h, env);
      }
      this._stepShots(h, env);
      left -= h;
    }
    for (const v of this.list) {
      for (const [i, m] of v.mounts.entries()) {
        const w = WEAPONS[VEHICLES[v.kind].mounts[i].weapon];
        if (m.cool > 0) m.cool = Math.max(0, m.cool - dt);
        if (m.reload > 0) {
          m.reload -= dt;
          if (m.reload <= 0) {
            m.reload = 0;
            m.loaded = m.pendingRounds ?? w.rounds;
          }
        }
        m.heat = Math.max(0, m.heat - dt * 0.12);
        if (m.hot && m.heat < 0.4) m.hot = false;
      }
      if (v.hurt > 0) v.hurt = Math.max(0, v.hurt - dt);
    }
  }

  _stepVehicle(v, h, env) {
    const d = VEHICLES[v.kind];
    const depth = waterDepth(env.getBlock, v);
    const was = v.drowned;
    v.drowned = depth > d.ford;
    if (v.drowned !== was) this.version++;
    const engine = v.fuel > 0 || env.freeFuel ? 1 : 0;
    const running = v.drowned ? 0 : engine;
    const crewed = v.seats.some((s) => s !== null);
    const burn = crewed || Math.abs(v.in.throttle) > 0 ? (0.12 + 0.88 * Math.min(1, Math.abs(v.in.throttle) + Math.abs(v.in.lift))) : 0;
    if (!env.freeFuel && running && crewed) v.fuel = Math.max(0, v.fuel - burn * h);
    if (d.drive === 'rotor') this._stepRotor(v, h, d, env, running, crewed);
    else this._stepGround(v, h, d, env, running);
    if (depth > 0.2) {
      const k = Math.exp(-1.2 * depth * h);
      v.vx *= k;
      v.vz *= k;
    }
  }

  /** Forward speed, along the nose. */
  speedOf(v) {
    return -Math.sin(v.yaw) * v.vx - Math.cos(v.yaw) * v.vz;
  }

  _stepGround(v, h, d, env, running) {
    const fx = -Math.sin(v.yaw);
    const fz = -Math.cos(v.yaw);
    const sx = Math.cos(v.yaw);
    const sz = -Math.sin(v.yaw);
    let u = v.vx * fx + v.vz * fz; // along the nose
    let w = v.vx * sx + v.vz * sz; // sideways
    const grip = d.mu * G;
    const on = v.onGround;
    const t = clamp(v.in.throttle, -1, 1);
    if (on) {
      // drive: the power's force at this speed, never more than the tracks or wheels grip
      let a = 0;
      if (t !== 0 && running && !v.in.brake) {
        const reverse = t < 0 ? 0.4 : 1;
        const limit = d.top * reverse;
        const f = Math.min(d.power / Math.max(Math.abs(u), 1.5), grip * d.mass) * Math.abs(t);
        a = (f / (d.mass * d.spin)) * Math.sign(t);
        const taper = clamp((limit - Math.abs(u)) / (0.15 * limit), 0, 1);
        if (Math.sign(u) === Math.sign(t) || u === 0) a *= taper;
        if (u !== 0 && Math.sign(u) !== Math.sign(t)) a += Math.sign(t) * grip * BRAKE_SHARE;
      }
      const roll = d.roll * G;
      const drag = (dragK(d) * u * Math.abs(u)) / d.mass;
      const brake = v.in.brake ? grip * BRAKE_SHARE : t === 0 ? Math.max(roll, grip * COAST_SHARE) : 0;
      a -= drag;
      a -= G * Math.sin(v.pitch);
      u += a * h;
      const held = t === 0 || v.in.brake ? Math.sign(u) * Math.min(Math.abs(u), (brake + (t === 0 ? roll : 0)) * h) : 0;
      u -= held;
      if (t !== 0) u -= Math.sign(u) * Math.min(Math.abs(u), roll * h);
      // sideways the wheels and tracks grip
      w -= Math.sign(w) * Math.min(Math.abs(w), grip * h);
      // turning
      const steer = clamp(v.in.steer, -1, 1);
      if (d.drive === 'wheels') {
        v.steer = approach(v.steer, steer * 0.62, 2.8 * h);
        const R = d.base / Math.max(0.05, Math.abs(Math.tan(v.steer)));
        let rate = (u / R) * Math.sign(v.steer);
        const cap = grip / Math.max(1, Math.abs(u)); // ω·v may not pass the grip
        rate = clamp(rate, -cap, cap);
        this._turn(v, rate * h, env);
      } else {
        const live = running ? 1 : 0;
        const rate = steer * 1.2 * live * (1 - 0.4 * clamp(Math.abs(u) / d.top, 0, 1));
        this._turn(v, rate * h, env);
      }
      v.wheel += (u / 0.5) * h;
    } else {
      v.vy -= G * h;
    }
    v.vx = fx * u + sx * w;
    v.vz = fz * u + sz * w;
    this._move(v, h, d, env);
    this._stand(v, h, d, env);
  }

  _stepRotor(v, h, d, env, running, crewed) {
    const want = running && crewed ? 1 : 0;
    const E = 0.5 * (d.inertia ?? 1000) * 900; // rotor energy at full speed (30 rad/s), J
    v.rotor = approach(v.rotor, want, ((want > v.rotor ? SPOOL_UP : SPOOL_DOWN) * d.power / E) * h);
    const lift = clamp(v.in.lift, -1, 1);
    const weight = d.mass * G;
    const thin = clamp((AIR_TOP_Y - v.y) / (AIR_TOP_Y - AIR_THIN_Y), 0.35, 1);
    const Tmax = maxThrust(d) * v.rotor * v.rotor * thin;
    // the stick: neutral holds the machine up (its thrust is the weight); up and down are the pilot's
    const asked = weight * (1 + (lift > 0 ? (Tmax / weight - 1) * lift : lift * 0.35));
    const T = v.rotor > 0.6 ? Math.min(Tmax, Math.max(0, asked)) : 0;
    const flying = !v.onGround || T > weight * 0.98;
    // lean
    const fwd = clamp(v.in.throttle, -1, 1);
    const side = clamp(v.in.strafe, -1, 1);
    const tilt = d.tilt ?? 0.4;
    // hands off the stick it leans against its own drift and comes to a hover
    const u = this.speedOf(v);
    const w = Math.cos(v.yaw) * v.vx - Math.sin(v.yaw) * v.vz;
    const live_ = flying && v.rotor > 0.6;
    const wantPitch = live_ ? (fwd !== 0 ? -fwd * tilt : clamp(u * 0.035, -0.5 * tilt, 0.5 * tilt)) : 0;
    const wantRoll = live_ ? (side !== 0 ? -side * tilt * 0.8 : clamp(w * 0.035, -0.5 * tilt, 0.5 * tilt)) : 0;
    const rate = 1 - Math.exp(-2.6 * h);
    if (flying) {
      v.pitch += (wantPitch - v.pitch) * rate;
      v.roll += (wantRoll - v.roll) * rate;
      const live = v.rotor * v.rotor;
      if (v.in.yawTo !== null && live > 0.4) this._turn(v, clamp(wrapAngle(v.in.yawTo - v.yaw), -1.1 * h, 1.1 * h), env);
      const ax = -Math.sin(v.yaw) * Math.sin(-v.pitch) + Math.cos(v.yaw) * Math.sin(-v.roll);
      const az = -Math.cos(v.yaw) * Math.sin(-v.pitch) - Math.sin(v.yaw) * Math.sin(-v.roll);
      const k = dragK(d) / d.mass;
      const s = Math.hypot(v.vx, v.vz);
      v.vx += ((T / d.mass) * ax - k * s * v.vx) * h;
      v.vz += ((T / d.mass) * az - k * s * v.vz) * h;
      v.vy += ((T / d.mass) * Math.cos(v.pitch) * Math.cos(v.roll) - G) * h;
      v.vy -= DISC_DAMP * v.vy * h; // the air holds a sinking disc up (and a rising one back)
    } else {
      v.vx *= Math.exp(-6 * h);
      v.vz *= Math.exp(-6 * h);
      v.vy = Math.min(v.vy, 0);
      if (T > weight * 0.98) v.vy = 0.01;
    }
    this._move(v, h, d, env);
    this._stand(v, h, d, env);
    this._rotorStrike(v, h, d, env);
  }

  /** The disc of a turning rotor hits whatever stands in it. */
  _rotorStrike(v, h, d, env) {
    if (!d.rotorR || v.rotor < 0.45) return;
    const p = [0, d.rotorY ?? 2, 0];
    const c = toWorld(v, p);
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      const x = c[0] + Math.cos(a) * d.rotorR;
      const z = c[2] + Math.sin(a) * d.rotorR;
      const [q, r] = worldToHex(x, z);
      const id = env.getBlock(q, Math.floor(c[1]), r);
      if (id === UNLOADED || !isSolid(id)) continue;
      if (env.hurtVehicle) env.hurtVehicle(v, d.hull * 0.8 * h, 'rotor');
      const n = Math.hypot(x - c[0], z - c[2]) || 1;
      v.vx -= ((x - c[0]) / n) * 30 * h;
      v.vz -= ((z - c[2]) / n) * 30 * h;
      if (env.impact) env.impact(v, 6, 'rotor');
      break;
    }
  }

  _turn(v, by, env) {
    if (by === 0) return;
    const yaw = wrapAngle(v.yaw + by);
    if (hullCells(v, env.getBlock, v.x, v.z, yaw, this._cells).length === 0 || hullCells(v, env.getBlock, v.x, v.z, v.yaw, this._cells).length > 0) {
      v.yaw = yaw;
    }
  }

  /** Move by its velocity; what is in the way is knocked aside (when it can be), climbed, slid along, or hit. */
  _move(v, h, d, env) {
    const dx = v.vx * h;
    const dz = v.vz * h;
    const before = Math.hypot(v.vx, v.vz);
    const stuck = hullCells(v, env.getBlock, v.x, v.z, v.yaw, this._cells).length > 0;
    const tryTo = (x, z) => {
      const cells = hullCells(v, env.getBlock, x, z, v.yaw, this._cells);
      if (cells.length === 0 || (stuck && cells.length <= 4)) return true;
      // ram: the block's own energy off the vehicle's
      let E = 0.5 * d.mass * before * before;
      for (const [, , , id] of cells) {
        if (id === UNLOADED) return false;
        const cost = ramEnergy(id);
        if (E < cost) return false;
        E -= cost;
      }
      for (const [q, y, r] of cells) if (!env.smash(q, y, r)) return false;
      const keep = Math.sqrt(Math.max(0, (2 * E) / d.mass)) / Math.max(before, 1e-6);
      v.vx *= keep;
      v.vz *= keep;
      return true;
    };
    if (tryTo(v.x + dx, v.z + dz)) {
      v.x += v.vx * h;
      v.z += v.vz * h;
    } else if (Math.abs(dx) > 1e-9 && tryTo(v.x + dx, v.z)) {
      v.x += dx;
      v.vz = 0;
    } else if (Math.abs(dz) > 1e-9 && tryTo(v.x, v.z + dz)) {
      v.z += dz;
      v.vx = 0;
    } else {
      v.vx = 0;
      v.vz = 0;
    }
    const lost = before - Math.hypot(v.vx, v.vz);
    if (lost > 3) this._knock(v, lost, env);
    v.y += v.vy * h;
  }

  _knock(v, speed, env) {
    const d = VEHICLES[v.kind];
    const e = 0.5 * speed * speed; // J/kg
    const harm = (clamp(e - HARM_FREE, 0, 1e9) / HARM_FULL) * d.hull * (1 - d.armour * 0.5);
    if (env.impact) env.impact(v, speed, 'crash');
    if (harm > 0.5 && env.hurtVehicle) env.hurtVehicle(v, harm, 'crash');
  }

  /** The vehicle against the ground under its contacts: it settles, tilts, climbs or falls. */
  _stand(v, h, d, env) {
    contacts(v, env.getBlock, K6);
    const avail = K6.filter((g) => g !== null);
    if (avail.length === 0) {
      // nothing beneath within 6 m: it flies (or falls)
      v.onGround = false;
      return;
    }
    const side = (i) => (K6[i] !== null ? K6[i] : null);
    const avg = (a, b) => (a === null ? b : b === null ? a : (a + b) / 2);
    const front = avg(side(0), side(1));
    const mid = avg(side(2), side(3));
    const rear = avg(side(4), side(5));
    const left = avg(avg(side(0), side(2)), side(4));
    const right = avg(avg(side(1), side(3)), side(5));
    const f = front ?? mid ?? rear;
    const b = rear ?? mid ?? front;
    let floor = (f + b) / 2;
    if (mid !== null) floor = Math.max(floor, mid - 0.5);
    if (d.drive === 'rotor') floor = Math.max(.../** @type {number[]} */ (avail)); // stiff skids rest on the highest ground under them
    const gap = v.y - floor;
    if (d.drive === 'rotor' && v.vy > 0 && gap > 0) v.onGround = false; // the rotor carries it up off its skids
    if (d.drive === 'rotor' && !v.onGround && gap > 0.02) return; // in the air: no ground to stand on
    if (gap > 0.6) {
      v.onGround = false;
      return;
    }
    if (gap <= 0) {
      // meeting the ground
      const vy = -v.vy;
      const wasAir = !v.onGround;
      if (wasAir && vy > 7) this._knock(v, vy, env);
      if (wasAir && env.impact && vy > 3) env.impact(v, vy, 'land');
      v.vy = Math.max(0, v.vy);
      v.onGround = true;
      v.y = v.y + Math.min(floor - v.y, CLIMB_RATE * h + 0.02);
    } else if (v.onGround) {
      v.y = Math.max(floor, v.y - Math.max(0.02, gap * 14 * h));
      v.vy = 0;
    } else {
      v.onGround = v.vy <= 0 && gap < 0.05;
    }
    const wheeled = d.drive !== 'rotor';
    const wantPitch = !wheeled && v.onGround ? 0 : v.onGround ? clamp(Math.atan2((f ?? 0) - (b ?? 0), d.base), -0.6, 0.6) : v.pitch;
    const wantRoll = !wheeled && v.onGround ? 0 : v.onGround && left !== null && right !== null ? clamp(Math.atan2(left - right, d.track), -0.5, 0.5) : v.roll;
    const k = 1 - Math.exp(-9 * h);
    v.pitch += (wantPitch - v.pitch) * k;
    v.roll += (-wantRoll - v.roll) * k;
  }

  // ----- rounds ---------------------------------------------------------------------------------------------------

  _stepShots(h, env) {
    const keep = [];
    for (const s of this.shots) {
      const w = WEAPONS[s.weapon];
      s.age += h;
      if (w.thrust > 0 && s.age <= w.burn) {
        const sp = Math.hypot(s.vx, s.vy, s.vz) || 1;
        s.vx += (s.vx / sp) * w.thrust * h;
        s.vy += (s.vy / sp) * w.thrust * h;
        s.vz += (s.vz / sp) * w.thrust * h;
      }
      s.vy -= G * h * (w.thrust > 0 && s.age <= w.burn ? 0.2 : w.he > 0 ? 0.6 : 1);
      const n = Math.max(1, Math.ceil((Math.hypot(s.vx, s.vy, s.vz) * h) / 0.4));
      let alive = s.age < SHOT_LIFE_S;
      let hit = null;
      for (let k = 0; k < n && alive && !hit; k++) {
        const x1 = s.x + (s.vx * h) / n;
        const y1 = s.y + (s.vy * h) / n;
        const z1 = s.z + (s.vz * h) / n;
        const mob = env.hitMob ? env.hitMob(s.x, s.y, s.z, x1, y1, z1) : null;
        if (mob) {
          hit = { mob, x: x1, y: y1, z: z1, at: null };
          break;
        }
        const tv = this._hitVehicle(s, x1, y1, z1);
        if (tv) {
          hit = { vehicle: tv, x: x1, y: y1, z: z1, at: null };
          break;
        }
        if (!env.loaded(x1, z1)) {
          alive = false;
          break;
        }
        if (env.solidAt(x1, y1, z1)) {
          const [q, r] = worldToHex(x1, z1);
          hit = { cell: [q, Math.floor(y1), r], x: s.x, y: s.y, z: s.z, at: null };
          break;
        }
        if (env.liquidAt(x1, y1, z1)) {
          s.vx *= 0.9;
          s.vy *= 0.9;
          s.vz *= 0.9;
          if (Math.hypot(s.vx, s.vy, s.vz) < 12) alive = false;
        }
        s.x = x1;
        s.y = y1;
        s.z = z1;
        if (s.y < -16) alive = false;
      }
      if (hit) {
        if (env.onShot) env.onShot(s, hit);
        continue;
      }
      if (alive) keep.push(s);
    }
    this.shots.length = 0;
    for (const s of keep) this.shots.push(s);
  }

  _hitVehicle(s, x, y, z) {
    for (const v of this.list) {
      if (v.id === s.from && s.age < 0.35) continue;
      if (this.contains(v, x, y, z, 0.05)) return v;
    }
    return null;
  }

  /** A point (world) inside the box. @param {Vehicle} v */
  contains(v, x, y, z, grow = 0) {
    const d = VEHICLES[v.kind];
    const dx = x - v.x;
    const dz = z - v.z;
    const c = Math.cos(v.yaw);
    const s = Math.sin(v.yaw);
    const lx = dx * c - dz * s;
    const lz = dx * s + dz * c;
    return Math.abs(lx) <= d.halfW + grow && Math.abs(lz) <= d.half + grow && y >= v.y - 0.2 && y <= v.y + d.height + 0.8;
  }

  /**
   * The vehicles a person at (px, py, pz) touches, and how far each pushes them out sideways. @returns {{ v: Vehicle, dx: number,
   * dz: number, top: number, on: boolean }|null} the deepest
   */
  pushOut(px, py, pz, height, radius, except = null) {
    let best = null;
    for (const v of this.list) {
      if (v === except) continue;
      const d = VEHICLES[v.kind];
      const dx = px - v.x;
      const dz = pz - v.z;
      if (Math.abs(dx) + Math.abs(dz) > d.half * 2 + d.halfW + 2) continue;
      const c = Math.cos(v.yaw);
      const s = Math.sin(v.yaw);
      const lx = dx * c - dz * s;
      const lz = dx * s + dz * c;
      const ox = d.halfW + radius - Math.abs(lx);
      const oz = d.half + radius - Math.abs(lz);
      if (ox <= 0 || oz <= 0) continue;
      const top = v.y + d.height;
      if (py >= top - 0.02 || py + height <= v.y) continue;
      const standOn = py >= top - 0.45;
      const use = ox < oz ? 'x' : 'z';
      const push = Math.min(ox, oz);
      const sgn = use === 'x' ? Math.sign(lx) || 1 : Math.sign(lz) || 1;
      const lX = use === 'x' ? push * sgn : 0;
      const lZ = use === 'z' ? push * sgn : 0;
      // back to world
      const wx = lX * c + lZ * s;
      const wz = -lX * s + lZ * c;
      if (!best || push > best.depth) best = { v, dx: wx, dz: wz, top, on: standOn, depth: push };
    }
    return best;
  }

  /** The nearest vehicle the eye's ray meets. @returns {{ vehicle: Vehicle, distance: number }|null} */
  raycast(ox, oy, oz, dx, dy, dz, max) {
    let best = null;
    for (const v of this.list) {
      const d = VEHICLES[v.kind];
      const cy = Math.cos(v.yaw);
      const sy = Math.sin(v.yaw);
      const lx = (ox - v.x) * cy - (oz - v.z) * sy;
      const lz = (ox - v.x) * sy + (oz - v.z) * cy;
      const rx = dx * cy - dz * sy;
      const rz = dx * sy + dz * cy;
      const ly = oy - v.y;
      let t0 = 0;
      let t1 = max;
      for (const [o, dd, lo, hi] of [[lx, rx, -d.halfW, d.halfW], [ly, dy, 0, d.height + 0.7], [lz, rz, -d.half, d.half]]) {
        if (Math.abs(dd) < 1e-9) {
          if (o < lo || o > hi) {
            t0 = 1;
            t1 = 0;
          }
          continue;
        }
        let a = (lo - o) / dd;
        let b = (hi - o) / dd;
        if (a > b) [a, b] = [b, a];
        t0 = Math.max(t0, a);
        t1 = Math.min(t1, b);
      }
      if (t0 <= t1 && t1 > 0 && t0 <= max && (!best || t0 < best.distance)) best = { vehicle: v, distance: Math.max(0, t0) };
    }
    return best;
  }

  /**
   * Harm after the armour. @returns {boolean} it was destroyed
   * @param {Vehicle} v @param {number} n  raw harm @param {boolean} [bare] skip the armour (a crash carries its own)
   */
  damage(v, n, bare = false) {
    if (!(n > 0)) return false;
    const d = VEHICLES[v.kind];
    v.hull -= bare ? n : n * (1 - d.armour);
    v.hurt = 0.18;
    this.version++;
    return v.hull <= 0;
  }

  /** A blast at (x, y, z) with a crater radius: harm falls off linearly to 0 at 2.2 radii. @returns {Vehicle[]} those destroyed */
  blast(x, y, z, radius) {
    const dead = [];
    for (const v of this.list) {
      const d = VEHICLES[v.kind];
      const r = Math.hypot(v.x - x, v.y + d.height / 2 - y, v.z - z) - Math.min(d.half, d.halfW) * 0.7;
      const range = radius * 2.2;
      if (r >= range) continue;
      const harm = 130 * (radius / 2.4) * (1 - Math.max(0, r) / range);
      const push = (1 - Math.max(0, r) / range) * 6 * (5000 / d.mass);
      const ang = Math.atan2(v.x - x, v.z - z);
      v.vx += Math.sin(ang) * push;
      v.vz += Math.cos(ang) * push;
      if (this.damage(v, harm)) dead.push(v);
    }
    return dead;
  }

  /** Where a person leaves the vehicle to: beside it. @returns {number[][]} candidate [x, y, z] in order */
  exits(v) {
    const d = VEHICLES[v.kind];
    const out = [];
    for (const [lx, lz] of [[-(d.halfW + 0.7), 0], [d.halfW + 0.7, 0], [0, d.half + 0.8], [0, -(d.half + 0.8)]]) {
      out.push(toWorld(v, [lx, 0.1, lz]));
    }
    return out;
  }

  // ----- saving ---------------------------------------------------------------------------------------------------

  /** Saved rows: [kind, x, y, z, yaw, hull, fuel, loaded…]. */
  export() {
    const r = (n) => Math.round(n * 100) / 100;
    return this.list.map((v) => [
      v.kind, r(v.x), r(v.y), r(v.z), r(v.yaw), r(v.hull), r(v.fuel), v.mounts.map((m) => m.loaded + (m.reload > 0 && m.pendingRounds ? m.pendingRounds : 0)),
    ]);
  }

  /** @param {*} rows */
  load(rows) {
    this.clear();
    if (!Array.isArray(rows)) return 0;
    for (const row of rows) {
      if (!Array.isArray(row) || !VEHICLES[row[0]] || this.list.length >= VEHICLE_MAX) continue;
      const [kind, x, y, z, yaw, hull, fuel, loaded] = row;
      if (![x, y, z, yaw, hull, fuel].every(Number.isFinite)) continue;
      const v = createVehicle(kind, x, y, z, yaw);
      v.hull = clamp(hull, 1, VEHICLES[kind].hull);
      v.fuel = clamp(fuel, 0, VEHICLES[kind].tank);
      if (Array.isArray(loaded)) v.mounts.forEach((m, i) => { if (Number.isInteger(loaded[i])) m.loaded = clamp(loaded[i], 0, WEAPONS[VEHICLES[kind].mounts[i].weapon].rounds); });
      v.y = Math.max(v.y, 0);
      this.list.push(v);
    }
    this.version++;
    return this.list.length;
  }

  _settle(v, get) {
    // stand it on its contacts at once (a placed vehicle does not drop in)
    for (let i = 0; i < 40; i++) this._stand(v, 1 / 30, VEHICLES[v.kind], { getBlock: get });
  }
}

/** The reach of a blast for a weapon. @param {string} key */
export const weaponBlast = (key) => craterRadius(WEAPONS[key].he);
export { VEHICLES, WEAPONS, AIR_DENSITY };
