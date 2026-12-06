// Caelancraft — the player and the vehicles: placing, boarding, seats, driving, firing, mending, what a round does when it
// lands, and the wreck. See src/CONTRACTS.md §111.3–§111.6. It owns the Vehicles and talks to the game through `ctx`
// (main.js), so it has no DOM and no three of its own.
import { Vehicles, muzzleOf, toWorld } from './vehicles.js';
import { VEHICLES, WEAPONS, VEHICLE_KEYS, FUEL_KEY, FUEL_PER_CAN, PLATE_KEY, HULL_PER_PLATE, craterRadius } from './vehicleData.js';
import { VEHICLE_LOOPS, VEHICLE_SOUNDS } from './vehicleSounds.js';
import { EYE_HEIGHT } from './config.js';
import { isFreeAt } from './physics.js';

/** A bullet's reach of sight from the eye (m): where the guns converge. */
const AIM_RANGE = 70;
/** Where else Place looks for room, [along, to the side] in metres from straight ahead. */
const SPOTS = Object.freeze([[1.5, 0], [3, 0], [0, 2.5], [0, -2.5], [2, 2.5], [2, -2.5], [4, 2], [4, -2]].map((a) => Object.freeze(a)));
/** Below this speed (m/s) a vehicle nudges a creature aside without harm. */
const RAM_SAFE = 3;
const RAM_AGAIN_S = 0.6;
const WHO = 'player';

/**
 * What main lends it. @typedef {Object} VehicleContext
 * @property {() => *} world @property {() => *} player @property {*} controls
 * @property {() => boolean} survival   Survival's rules apply (the pack, fuel, ammunition)
 * @property {() => boolean} onServer
 * @property {() => boolean} touch
 * @property {(key: string) => number} count   @property {(key: string, n: number) => void} take
 * @property {() => string|null} heldKey        @property {() => void} useHeld    one of the item in hand (Survival)
 * @property {(key: string, n: number, x: number, y: number, z: number) => void} drop
 * @property {(type: string, tier: number) => boolean} hasTool
 * @property {(text: string, s?: number) => void} hint   @property {(text: string) => void} log
 * @property {*} audio @property {*} particles
 * @property {(x: number, y: number, z: number) => number} volumeAt
 * @property {(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => *} hitMob
 * @property {(target: *, power: number, fromX: number, fromZ: number) => void} strike
 * @property {() => Array<{ kind: string, mob: * }>} mobs
 * @property {(x: number, y: number, z: number, radius: number) => boolean} burst
 * @property {(q: number, y: number, r: number) => boolean} smash
 * @property {(x: number, y: number, z: number) => boolean} solidAt
 * @property {(x: number, y: number, z: number) => boolean} liquidAt
 * @property {(amount: number, cause: string) => void} hurtPlayer
 * @property {() => string} getView @property {(m: string) => void} setView
 */

/** @param {VehicleContext} ctx */
export function createVehicleControl(ctx) {
  const vehicles = new Vehicles();
  /** @type {{ v: import('./vehicles.js').Vehicle, seat: number, view: string }|null} */
  let aboard = null;
  /** @type {{ vehicle: import('./vehicles.js').Vehicle, distance: number }|null} */
  let target = null;
  /** @type {import('./vehicles.js').Vehicle[]} those destroyed, dealt with at the end of the step */
  const dying = [];
  /** @type {WeakMap<object, number>} when each creature was last run into */
  const rammed = new WeakMap();
  /** @type {Record<string, *>} running engine loops */
  const loops = {};
  let clock = 0;
  let emptyAt = 0;
  let quietAt = 0;

  const sound = (name, x, y, z, scale = 1) => {
    const vol = ctx.volumeAt(x, y, z) * scale;
    if (vol > 0.02) ctx.audio.playRecipe(VEHICLE_SOUNDS[name], vol);
  };

  function kill(v) {
    if (!dying.includes(v)) dying.push(v);
  }

  function harm(v, n, why) {
    if (vehicles.damage(v, n, why === 'crash' || why === 'rotor')) kill(v);
  }

  function aim() {
    return { yaw: ctx.controls.yaw, pitch: ctx.controls.pitch };
  }

  /** Where the eye looks, AIM_RANGE out: the guns, which sit beside the eye, train on that point. */
  function aimFrom(v, mi) {
    const p = ctx.player();
    const { yaw, pitch } = aim();
    const cp = Math.cos(pitch);
    const tx = p.x - Math.sin(yaw) * cp * AIM_RANGE;
    const ty = p.y + EYE_HEIGHT + camLift() + Math.sin(pitch) * AIM_RANGE;
    const tz = p.z - Math.cos(yaw) * cp * AIM_RANGE;
    const m = muzzleOf(v, mi);
    const dx = tx - m.x;
    const dy = ty - m.y;
    const dz = tz - m.z;
    return { yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)) };
  }

  /** How far over the eye the outside view is hung, so that the machine does not hide what is aimed at. */
  function camLift() {
    return aboard && ctx.getView() !== 'first' ? VEHICLES[aboard.v.kind].lift : 0;
  }

  function board(v, seat = -1) {
    const p = ctx.player();
    const i = vehicles.board(v, WHO, seat);
    if (i < 0) {
      ctx.hint('Every seat is taken.');
      return false;
    }
    if (!aboard) {
      aboard = { v, seat: i, view: ctx.getView() };
      ctx.setView('behind');
      ctx.controls.yaw = v.yaw;
      ctx.controls.pitch = -0.12;
      sound('clunk', v.x, v.y, v.z, 0.6);
    }
    aboard.seat = i;
    p.flying = false;
    seatHint();
    return true;
  }

  function seatHint() {
    if (!aboard) return;
    const st = VEHICLES[aboard.v.kind].seats[aboard.seat];
    ctx.hint(`${st.name}${st.primary !== null ? ` · ${WEAPONS[VEHICLES[aboard.v.kind].mounts[st.primary].weapon].name}` : ''}`, 2);
  }

  function leave(silent = false) {
    if (!aboard) return;
    const { v, view } = aboard;
    const p = ctx.player();
    aboard = null;
    vehicles.leave(v, WHO);
    ctx.setView(view);
    if (!p || silent) return;
    const get = ctx.world().getBlock;
    let put = null;
    for (const [x, y, z] of vehicles.exits(v)) {
      for (const up of [0, 1, 2]) {
        if (isFreeAt(get, x, y + up, z)) {
          put = [x, y + up, z];
          break;
        }
      }
      if (put) break;
    }
    if (!put) put = [v.x, v.y + VEHICLES[v.kind].height + 0.1, v.z];
    p.x = put[0];
    p.y = put[1];
    p.z = put[2];
    p.vx = 0;
    p.vy = 0;
    p.vz = 0;
    p.landSpeed = 0;
    sound('clunk', v.x, v.y, v.z, 0.5);
  }

  /** The item in hand is a vehicle: Place stands it on the ground ahead. @returns {boolean} Place was this */
  function placeStep(mouse) {
    const key = ctx.heldKey();
    if (!key || !VEHICLE_KEYS.includes(key) || aboard) return false;
    if (!mouse.rightPressed) return true;
    if (ctx.onServer()) {
      ctx.hint('Vehicles do not work on a server yet.');
      return true;
    }
    const p = ctx.player();
    const d = VEHICLES[key];
    const yaw = ctx.controls.yaw;
    // clear of the player, straight ahead
    const ahead = d.half + 1.6;
    const px = p.x - Math.sin(yaw) * ahead;
    const pz = p.z - Math.cos(yaw) * ahead;
    // the first spot ahead it has room on: straight on, then a little farther or to a side
    let res = vehicles.place(key, px, p.y, pz, yaw, ctx.world().getBlock);
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    for (const [along, side] of SPOTS) {
      if (res.ok) break;
      const again = vehicles.place(key, px + fx * along - fz * side, p.y, pz + fz * along + fx * side, yaw, ctx.world().getBlock);
      if (again.ok) res = again;
    }
    if (!res.ok) {
      ctx.hint(res.message);
      return true;
    }
    if (ctx.survival()) {
      ctx.useHeld();
      res.vehicle.fuel = VEHICLES[key].tank * 0.25;
    } else {
      // Creative: the guns come loaded
      res.vehicle.mounts.forEach((m, i) => {
        m.loaded = WEAPONS[VEHICLES[key].mounts[i].weapon].rounds;
      });
    }
    sound('clunk', px, p.y, pz, 1);
    ctx.hint(`${d.name} · R: get in`, 3);
    return true;
  }

  /** R: get out, fuel or mend, or get in. @returns {boolean} handled */
  function rStep() {
    if (aboard) {
      leave();
      return true;
    }
    if (!target) return false;
    const v = target.vehicle;
    const d = VEHICLES[v.kind];
    const key = ctx.heldKey();
    if (key === FUEL_KEY) {
      if (v.fuel >= d.tank - 1) ctx.hint('The tank is full.');
      else {
        v.fuel = Math.min(d.tank, v.fuel + d.tank * FUEL_PER_CAN);
        if (ctx.survival()) ctx.useHeld();
        sound('clunk', v.x, v.y, v.z, 0.7);
        ctx.hint(`Fuel ${Math.round((v.fuel / d.tank) * 100)} %`);
        vehicles.version++;
      }
      return true;
    }
    if (key === PLATE_KEY) {
      if (v.hull >= d.hull - 0.5) ctx.hint('It is whole.');
      else {
        v.hull = Math.min(d.hull, v.hull + d.hull * HULL_PER_PLATE);
        if (ctx.survival()) ctx.useHeld();
        sound('clunk', v.x, v.y, v.z, 1);
        ctx.hint(`Hull ${Math.round((v.hull / d.hull) * 100)} %`);
        vehicles.version++;
      }
      return true;
    }
    if (ctx.onServer()) {
      ctx.hint('Vehicles do not work on a server yet.');
      return true;
    }
    board(v);
    return true;
  }

  /** The left click on a vehicle: Shift packs it up again (Survival: with a steel hammer). @returns {boolean} handled */
  function digStep(mouse, shift) {
    if (aboard || !target) return false;
    if (!mouse.leftPressed) return true; // never digs through a vehicle
    const v = target.vehicle;
    if (!shift) {
      ctx.hint(ctx.survival() ? 'Shift + click with a steel hammer: pack it up' : 'Shift + click: pack it up');
      return true;
    }
    const real = ctx.survival();
    if (real && !ctx.hasTool('hammer', 6)) {
      ctx.hint('Packing it up needs a steel hammer.');
      return true;
    }
    if (real) {
      ctx.drop(v.kind, 1, v.x, v.y + 1, v.z);
      for (const [i, m] of v.mounts.entries()) {
        const w = WEAPONS[VEHICLES[v.kind].mounts[i].weapon];
        const n = Math.floor(m.loaded / w.rounds);
        if (n > 0) ctx.drop(w.ammo, n, v.x, v.y + 1, v.z);
      }
    }
    ctx.particles.emit('dust', v.x, v.y + 1, v.z, 16, { color: [0.5, 0.5, 0.42], spread: 1 });
    sound('clunk', v.x, v.y, v.z, 1);
    vehicles.remove(v);
    target = null;
    return true;
  }

  /** The number keys (and a tablet's hotbar taps): take that seat. */
  function seat(i) {
    if (!aboard) return false;
    const d = VEHICLES[aboard.v.kind];
    if (i < 0 || i >= d.seats.length) return true;
    if (aboard.v.seats[i] !== null && aboard.v.seats[i] !== WHO) {
      ctx.hint('That seat is taken.');
      return true;
    }
    board(aboard.v, i);
    return true;
  }

  /** A frame aboard: the stick, the triggers. The player sits at the seat. */
  function driveStep(input, mouse, dt) {
    if (!aboard) return;
    const { v } = aboard;
    if (!vehicles.list.includes(v)) {
      leave(true);
      return;
    }
    const d = VEHICLES[v.kind];
    const i = v.in;
    i.brake = input.jump && d.drive !== 'rotor';
    i.throttle = input.forward;
    i.steer = -input.strafe;
    i.strafe = input.strafe;
    i.lift = d.drive === 'rotor' ? (input.jump ? 1 : 0) - (input.sneak ? 1 : 0) : 0;
    i.yawTo = d.drive === 'rotor' && aboard.seat === 0 ? ctx.controls.yaw : null;
    const st = d.seats[aboard.seat];
    if (st.primary !== null) {
      const a = aimFrom(v, st.primary);
      vehicles.aim(v, aboard.seat, a.yaw, a.pitch, dt);
    }
    trigger(st.primary, mouse.left);
    trigger(st.secondary, mouse.right);
  }

  function trigger(mi, held) {
    if (mi === null || mi === undefined || !held || !aboard) return;
    const { v } = aboard;
    const w = WEAPONS[VEHICLES[v.kind].mounts[mi].weapon];
    const res = vehicles.fire(v, mi, {
      free: !ctx.survival(),
      takeAmmo: (key) => {
        if (ctx.count(key) < 1) return false;
        ctx.take(key, 1);
        return true;
      },
    });
    const mz = muzzleOf(v, mi);
    if (res.shot) {
      sound(w.sound, mz.x, mz.y, mz.z, 1);
      ctx.particles.emit('sparks', mz.x, mz.y, mz.z, w.sound === 'cannon' ? 14 : 2, { spread: 0.1, speed: w.sound === 'cannon' ? 1 : 0.5 });
      if (w.sound === 'cannon') ctx.particles.emit('smoke', mz.x, mz.y, mz.z, 10, { spread: 0.4, speed: 1 });
    } else if (res.empty && clock - emptyAt > 0.5) {
      emptyAt = clock;
      sound('empty', mz.x, mz.y, mz.z, 0.6);
      ctx.hint(`No ${ammoName(w.ammo)} in the pack.`);
    } else if (res.hot && clock - quietAt > 1) {
      quietAt = clock;
      ctx.hint('It has overheated: let it cool.');
    }
  }

  const ammoName = (key) => (key === 'mg_belt' ? 'machine gun belt' : key === 'tank_shell' ? 'tank shell' : 'rocket');

  /** What a round does where it lands. */
  function onShot(s, h) {
    const w = WEAPONS[s.weapon];
    if (h.mob) ctx.strike(h.mob, w.power, h.x - s.vx, h.z - s.vz);
    if (h.vehicle) harm(h.vehicle, w.power * 3, 'shot');
    if (w.he > 0) {
      const R = craterRadius(w.he);
      const ok = ctx.burst(h.x, h.y, h.z, R);
      if (!ok) sound('crash', h.x, h.y, h.z, 1);
      ctx.particles.emit('smoke', h.x, h.y, h.z, 14, { spread: 0.6, speed: 1.5 });
      for (const m of ctx.mobs()) {
        const d = Math.hypot(m.mob.x - h.x, m.mob.y + 0.6 - h.y, m.mob.z - h.z);
        if (d < R * 1.8) ctx.strike(m, w.power * (1 - d / (R * 1.8)), h.x, h.z);
      }
    } else {
      ctx.particles.emit('dust', h.x, h.y, h.z, 4, { spread: 0.1, color: h.mob || h.vehicle ? [0.8, 0.7, 0.5] : [0.6, 0.55, 0.5] });
    }
  }

  const env = {
    getBlock: (q, y, r) => ctx.world().getBlock(q, y, r),
    loaded: (x, z) => ctx.world().hasChunkAt(x, z),
    freeFuel: false,
    smash: (q, y, r) => ctx.smash(q, y, r),
    solidAt: (x, y, z) => ctx.solidAt(x, y, z),
    liquidAt: (x, y, z) => ctx.liquidAt(x, y, z),
    hitMob: (x0, y0, z0, x1, y1, z1) => ctx.hitMob(x0, y0, z0, x1, y1, z1),
    hurtVehicle: (v, n, why) => harm(v, n, why),
    impact: (v, speed) => {
      if (clock - quietAt > 0.25 && speed > 3) {
        quietAt = clock;
        sound('crash', v.x, v.y, v.z, Math.min(1, speed / 10));
      }
    },
    onShot,
  };

  function wreck(v) {
    const p = ctx.player();
    const inIt = aboard && aboard.v === v;
    if (inIt) leave();
    vehicles.remove(v);
    const d = VEHICLES[v.kind];
    ctx.log(`${d.name} destroyed.`);
    ctx.burst(v.x, v.y + 1, v.z, craterRadius(2 + 3 * (v.fuel / d.tank)));
    ctx.particles.emit('smoke', v.x, v.y + 1, v.z, 30, { spread: 1.2, speed: 2 });
    if (ctx.survival()) ctx.drop('steel_plate', v.kind === 'tank' ? 6 : 3, v.x, v.y + 1, v.z);
    if (inIt && p) ctx.hurtPlayer(6, 'blast');
  }

  /** Vehicles run into creatures, and push the player about. */
  function contactsStep() {
    const p = ctx.player();
    for (const v of vehicles.list) {
      const sp = Math.hypot(v.vx, v.vy, v.vz);
      if (sp < RAM_SAFE) continue;
      for (const m of ctx.mobs()) {
        const b = m.mob;
        if (!vehicles.contains(v, b.x, b.y + 0.5, b.z, 0.35)) continue;
        if (clock - (rammed.get(b) ?? -9) < RAM_AGAIN_S) continue;
        rammed.set(b, clock);
        ctx.strike(m, Math.min(8, sp / 2), v.x - v.vx, v.z - v.vz);
        v.vx *= 0.96;
        v.vz *= 0.96;
      }
    }
    if (!p) return;
    const r = vehicles.pushOut(p.x, p.y, p.z, 1.8, 0.28, aboard ? aboard.v : null);
    if (r && !aboard) {
      if (r.on) {
        if (p.vy <= 0) {
          p.y = r.top;
          p.vy = 0;
          p.onGround = true;
          p.landSpeed = 0;
        }
      } else {
        p.x += r.dx;
        p.z += r.dz;
      }
    }
  }

  /** The world's share of a frame (never on a server). */
  function step(dt) {
    clock += dt;
    env.freeFuel = !ctx.survival();
    vehicles.update(dt, env);
    contactsStep();
    while (dying.length > 0) wreck(/** @type {*} */ (dying.pop()));
    if (!aboard || !ctx.player()) {
      hushLoops();
      return;
    }
    const { v, seat: s } = aboard;
    const st = VEHICLES[v.kind].seats[s];
    const e = toWorld(v, st.eye);
    const p = ctx.player();
    p.x = e[0];
    p.y = e[1] - EYE_HEIGHT;
    p.z = e[2];
    p.vx = v.vx;
    p.vz = v.vz;
    p.vy = 0;
    p.onGround = true;
    p.sneaking = false;
    p.landSpeed = 0;
    engineSounds();
  }

  function hushLoops() {
    for (const k of Object.keys(loops)) loops[k].set(0, 1);
  }

  function engineSounds() {
    if (!aboard) return;
    const { v } = aboard;
    if (!loops[v.kind]) loops[v.kind] = ctx.audio.startLoop(VEHICLE_LOOPS[v.kind]);
    for (const k of Object.keys(loops)) {
      if (k !== v.kind) {
        loops[k].set(0, 1);
        continue;
      }
      const sp = Math.hypot(v.vx, v.vz);
      const d = VEHICLES[k];
      const live = v.fuel > 0 || !ctx.survival() ? 1 : 0;
      const busy = d.drive === 'rotor' ? v.rotor : 0.35 + 0.65 * Math.min(1, Math.abs(v.in.throttle) + sp / d.top * 0.6);
      loops[k].set(0.5 * busy * live, d.drive === 'rotor' ? 0.8 + 0.4 * v.rotor : 0.8 + 0.8 * (sp / d.top));
    }
  }

  /** What the panel shows, or null when not aboard. */
  function hudView() {
    if (!aboard) return null;
    const { v, seat: s } = aboard;
    const d = VEHICLES[v.kind];
    const st = d.seats[s];
    const speed = Math.round(Math.abs(vehicles.speedOf(v)) * 3.6);
    const ammoOf = (w) => (ctx.survival() ? ctx.count(w.ammo) : -1);
    const guns = [];
    for (const [mi, key] of [[st.primary, 'L'], [st.secondary, 'R']]) {
      if (mi === null || mi === undefined) continue;
      const m = v.mounts[mi];
      const w = WEAPONS[d.mounts[mi].weapon];
      const have = ammoOf(w);
      const loading = m.reload > 0;
      const left = have < 0 ? '' : ` · ${have} spare`;
      const name = w.name;
      guns.push({
        key, name, hot: m.hot, loading,
        state: loading ? 'loading' : m.hot ? 'overheated' : `${m.loaded}${left}`,
        bar: loading ? 1 - m.reload / Math.max(0.01, m.reloadS ?? w.reload) : m.heat,
      });
    }
    const keys = d.drive === 'rotor' ? 'W S A D fly · Space up · Shift down · 1-4 seats · R out' : 'W S A D drive · Space brake · 1-4 seats · R out';
    return {
      name: d.name,
      numbers: d.drive === 'rotor' ? `${speed} km/h · ${Math.max(0, Math.round(v.y))} m up` : `${speed} km/h${v.drowned ? ' · under water' : ''}`,
      hull: v.hull / d.hull, fuel: ctx.survival() ? v.fuel / d.tank : 1, fuelShown: ctx.survival(),
      seats: d.seats.map((x, i) => ({ name: x.name, here: i === s })),
      guns, keys: ctx.touch() ? keys.replace('1-4 seats', 'tap hotbar for seats') : keys,
    };
  }

  /** What the crosshair's vehicle says: get in, or what the thing in hand does to it. @returns {string|null} */
  function hintText() {
    if (aboard || !target) return null;
    const v = target.vehicle;
    const d = VEHICLES[v.kind];
    const r = ctx.touch() ? 'Action' : 'R';
    const key = ctx.heldKey();
    const hull = `hull ${Math.round((v.hull / d.hull) * 100)} %`;
    if (key === FUEL_KEY) return `${d.name} · ${r}: fuel it (${Math.round((v.fuel / d.tank) * 100)} %)`;
    if (key === PLATE_KEY) return `${d.name} · ${r}: mend it (${hull})`;
    return `${d.name} · ${r}: get in · ${hull}`;
  }

  /** The gun's real aim, AIM_RANGE out (world), for the ring; null when the seat has no gun. */
  function gunPoint() {
    if (!aboard) return null;
    const { v, seat: s } = aboard;
    const mi = VEHICLES[v.kind].seats[s].primary;
    if (mi === null || mi === undefined) return null;
    const m = muzzleOf(v, mi);
    return [m.x + m.dir[0] * AIM_RANGE, m.y + m.dir[1] * AIM_RANGE, m.z + m.dir[2] * AIM_RANGE];
  }

  return {
    vehicles,
    get target() {
      return target;
    },
    setTarget(t) {
      target = t;
    },
    riding: () => aboard,
    placeStep, rStep, digStep, seat, driveStep, step, hudView, hintText, gunPoint, leave,
    /** Aboard at once (scenes). */
    boardNow: (v, i) => board(v, i),
    camLift,
    boomLength: () => (aboard ? VEHICLES[aboard.v.kind].boom : 0),
    blast(x, y, z, r) {
      for (const v of vehicles.blast(x, y, z, r)) kill(v);
    },
    /** A hit that reached the player while aboard: the hull takes it. @returns {boolean} handled */
    shield(amount) {
      if (!aboard) return false;
      harm(aboard.v, amount, 'shot');
      return true;
    },
    clear() {
      if (aboard) leave(true);
      vehicles.clear();
      target = null;
      dying.length = 0;
      hushLoops();
    },
    dispose() {
      for (const k of Object.keys(loops)) loops[k].stop();
    },
  };
}
