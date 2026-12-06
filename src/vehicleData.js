// Caelancraft — the vehicles and their weapons as data (PURE: no three, no DOM). See src/CONTRACTS.md §111.
//
// ONE model moves all three (vehicles.js): a mass, an engine's power, a grip on the ground and, for the helicopter, a
// rotor's disc. What a vehicle can do — its pull, its climb, its braking, its hover — follows from those; nothing is tuned
// per behaviour. The masses, powers and sizes are the real machines' (the sizes drawn in a little, so that they fit a
// world of 1 m cells); the world's gravity is 28 m/s² (config.GRAVITY), not 9.81, so a real engine would barely move its
// own weight here. Engines are therefore scaled to the world they work in, by how power goes with weight:
//   - on the ground F·v: power ∝ g                                  (groundPower)
//   - in the air, momentum theory P = T^1.5 / √(2ρA): power ∝ g^1.5 (rotorPower)
// Two concessions, both stated: a top speed is a GOVERNOR's (the loaded world is small), and muzzle velocities are drawn in
// for the same reason (a round is seen to fly, and lands in the loaded world).
import { GRAVITY, BLAST_RADIUS } from './config.js';

/** The world's gravity, m/s² (positive). */
export const G = -GRAVITY;
const EARTH_G = 9.81;
/** Air, kg/m³. */
export const AIR_DENSITY = 1.2;
/** @param {number} watts a real engine's @returns {number} what it gives in this world's gravity (F·v ∝ g) */
export const groundPower = (watts) => watts * (G / EARTH_G);
/** @param {number} watts a real engine's @returns {number} what it gives at the rotor here (P ∝ T^1.5 ∝ g^1.5) */
export const rotorPower = (watts) => watts * (G / EARTH_G) ** 1.5;

/** A Powder Keg's charge, kg: a shell's crater follows from its filling by the kegs' own law, R ∝ ∛kg (explosions.blastRadius). */
export const KEG_KG = 10;
/** @param {number} kg of explosive @returns {number} crater radius, m */
export const craterRadius = (kg) => (kg > 0 ? BLAST_RADIUS * Math.cbrt(kg / KEG_KG) : 0);

/**
 * @typedef {Object} WeaponDef
 * @property {string} name
 * @property {string} ammo          the item that feeds it
 * @property {number} rounds        rounds one item gives
 * @property {number} speed         muzzle velocity, m/s
 * @property {number} mass          projectile, kg (recoil is momentum: mass × speed)
 * @property {number} he            explosive filling, kg (0: a solid shot)
 * @property {number} interval      s between rounds
 * @property {number} reload        s to load the next item with the weapon's whole crew (each hand short: × SHORT_CREW)
 * @property {number} crew          hands it is meant to be served by
 * @property {number} power         what a hit deals a mob (looseItems' scale: a rock 1, a spear 4)
 * @property {number} heat          share of its heat limit each round adds (0: never overheats)
 * @property {number} spread        radians
 * @property {number} thrust        m/s² a rocket's motor adds along its way …
 * @property {number} burn          … for this many seconds (0: none)
 * @property {'mg'|'hmg'|'cannon'|'rocket'} sound
 */

/** Each hand a crew-served weapon is short of makes loading this many times slower. */
export const SHORT_CREW = 1.4;

/** @type {Readonly<Record<string, Readonly<WeaponDef>>>} */
export const WEAPONS = Object.freeze({
  coax: Object.freeze({
    name: 'Coaxial machine gun', ammo: 'mg_belt', rounds: 50, speed: 120, mass: 0.01, he: 0, interval: 0.1, reload: 2.5,
    crew: 2, power: 2, heat: 0.022, spread: 0.012, thrust: 0, burn: 0, sound: 'mg',
  }),
  cannon: Object.freeze({
    name: 'Tank gun', ammo: 'tank_shell', rounds: 1, speed: 95, mass: 18, he: 3, interval: 0, reload: 3,
    crew: 3, power: 12, heat: 0, spread: 0.002, thrust: 0, burn: 0, sound: 'cannon',
  }),
  hmg: Object.freeze({
    name: 'Heavy machine gun', ammo: 'mg_belt', rounds: 25, speed: 130, mass: 0.045, he: 0, interval: 0.16, reload: 3,
    crew: 2, power: 4, heat: 0.03, spread: 0.01, thrust: 0, burn: 0, sound: 'hmg',
  }),
  chin: Object.freeze({
    name: 'Nose gun', ammo: 'mg_belt', rounds: 25, speed: 130, mass: 0.045, he: 0, interval: 0.12, reload: 2.5,
    crew: 2, power: 4, heat: 0.03, spread: 0.014, thrust: 0, burn: 0, sound: 'hmg',
  }),
  door: Object.freeze({
    name: 'Door gun', ammo: 'mg_belt', rounds: 50, speed: 120, mass: 0.01, he: 0, interval: 0.09, reload: 2.5,
    crew: 2, power: 2, heat: 0.02, spread: 0.016, thrust: 0, burn: 0, sound: 'mg',
  }),
  rockets: Object.freeze({
    name: 'Rockets', ammo: 'rocket', rounds: 1, speed: 25, mass: 6, he: 1.2, interval: 0.35, reload: 1.2,
    crew: 1, power: 8, heat: 0, spread: 0.02, thrust: 60, burn: 0.9, sound: 'rocket',
  }),
});

/**
 * A gun on the vehicle. `at` is its pivot and `muzzle` how far its muzzle is from it along the barrel; `turret` says what
 * carries it: 'main' (turns with the turret), 'roof' (its own ring on the turret), 'hull' (fixed to the body).
 * @typedef {Object} MountDef
 * @property {string} weapon
 * @property {'main'|'roof'|'hull'} turret
 * @property {[number, number, number]} at       pivot, vehicle space (x right, y up from the ground, z back)
 * @property {number} muzzle
 * @property {number} facing     middle of its arc, radians from the nose (+ left)
 * @property {number} arc        half its arc of yaw, radians (π: all round; 0: fixed)
 * @property {[number, number]} pitch   lowest and highest elevation
 * @property {number} rate       rad/s it trains at
 */

/**
 * @typedef {Object} SeatDef
 * @property {string} name
 * @property {[number, number, number]} eye       where the eyes are (vehicle space)
 * @property {number|null} primary               index into mounts, or null
 * @property {number|null} secondary
 */

/**
 * @typedef {Object} VehicleDef
 * @property {string} key
 * @property {string} name
 * @property {'wheels'|'tracks'|'rotor'} drive
 * @property {number} mass      kg
 * @property {number} power     W in this world's gravity (groundPower / rotorPower)
 * @property {number} mu        grip of wheels or tracks (skids) on the ground
 * @property {number} roll      rolling resistance coefficient
 * @property {number} spin      the mass factor: how much the engine, shafts and wheels it must spin up add to its inertia
 * @property {number} top       governed speed, m/s
 * @property {number} half      half length (z)
 * @property {number} halfW     half width (x)
 * @property {number} height    body height, m (what a wall must clear)
 * @property {number} base      wheelbase (or length of track on the ground, or skid), m
 * @property {number} track     distance between the sides' contacts, m
 * @property {number} step      highest rise its wheels or tracks climb, m
 * @property {number} ford      deepest water its engine runs in, m
 * @property {number} hull      hull points
 * @property {number} armour    share of every blow the armour keeps out (0..1)
 * @property {number} tank      fuel, seconds of full power
 * @property {number} [rotorR]  rotor radius, m
 * @property {number} [rotorY]  rotor height, m
 * @property {number} [inertia] rotor's moment of inertia, kg·m²
 * @property {number} [tilt]    steepest lean, radians
 * @property {number} boom      how far back the outside view hangs, m
 * @property {number} lift      how far above the eye it hangs, m
 * @property {SeatDef[]} seats
 * @property {MountDef[]} mounts
 */

/** @type {Readonly<Record<string, VehicleDef>>} */
export const VEHICLES = Object.freeze({
  humvee: {
    key: 'humvee', name: 'Humvee', drive: 'wheels', mass: 2700, power: groundPower(140e3), mu: 0.85, roll: 0.02, spin: 2, top: 17,
    half: 2.0, halfW: 0.95, height: 1.75, base: 2.5, track: 1.5, step: 1.05, ford: 0.8, hull: 100, armour: 0.4, tank: 420,
    boom: 7, lift: 1.1,
    seats: [
      { name: 'Driver', eye: [-0.42, 1.62, -0.15], primary: null, secondary: null },
      { name: 'Front passenger', eye: [0.42, 1.62, -0.15], primary: null, secondary: null },
      { name: 'Rear left', eye: [-0.42, 1.62, 0.75], primary: null, secondary: null },
      { name: 'Rear right', eye: [0.42, 1.62, 0.75], primary: null, secondary: null },
    ],
    mounts: [],
  },
  tank: {
    key: 'tank', name: 'Tank', drive: 'tracks', mass: 42000, power: groundPower(1100e3), mu: 0.8, roll: 0.04, spin: 2.6, top: 11,
    half: 2.9, halfW: 1.55, height: 1.5, base: 4.2, track: 2.4, step: 1.05, ford: 1.2, hull: 400, armour: 0.85, tank: 360,
    boom: 10, lift: 1.9,
    seats: [
      { name: 'Driver', eye: [0, 1.75, -1.7], primary: null, secondary: null },
      { name: 'Gunner', eye: [0.5, 2.25, 0.1], primary: 0, secondary: 1 },
      { name: 'Commander', eye: [-0.45, 2.75, 0.35], primary: 2, secondary: null },
    ],
    mounts: [
      { weapon: 'cannon', turret: 'main', at: [0, 1.85, -0.5], muzzle: 3.6, facing: 0, arc: Math.PI, pitch: [-0.16, 0.45], rate: 0.9 },
      { weapon: 'coax', turret: 'main', at: [0.32, 1.85, -0.5], muzzle: 1.2, facing: 0, arc: Math.PI, pitch: [-0.16, 0.45], rate: 0.9 },
      { weapon: 'hmg', turret: 'roof', at: [-0.45, 2.55, 0.3], muzzle: 1.3, facing: 0, arc: Math.PI, pitch: [-0.25, 1.0], rate: 2.6 },
    ],
  },
  helicopter: {
    key: 'helicopter', name: 'Helicopter', drive: 'rotor', mass: 4800, power: rotorPower(1500e3), mu: 0.5, roll: 0.5, spin: 1, top: 24,
    half: 2.6, halfW: 1.05, height: 2.1, base: 2.6, track: 1.8, step: 1.05, ford: 0.4, hull: 140, armour: 0.25, tank: 300,
    rotorR: 5.2, rotorY: 2.75, inertia: 1400, tilt: 0.42, boom: 11, lift: 2.4,
    seats: [
      { name: 'Pilot', eye: [0, 1.85, -1.1], primary: 0, secondary: null },
      { name: 'Nose gunner', eye: [0, 1.45, -1.85], primary: 1, secondary: null },
      { name: 'Left door gunner', eye: [-0.95, 1.75, 0.35], primary: 2, secondary: null },
      { name: 'Right door gunner', eye: [0.95, 1.75, 0.35], primary: 3, secondary: null },
    ],
    mounts: [
      { weapon: 'rockets', turret: 'hull', at: [1.35, 0.95, -0.2], muzzle: 1.0, facing: 0, arc: 0.12, pitch: [-0.35, 0.2], rate: 3 },
      { weapon: 'chin', turret: 'hull', at: [0, 0.55, -2.35], muzzle: 0.9, facing: 0, arc: 1.5, pitch: [-1.0, 0.2], rate: 2.4 },
      { weapon: 'door', turret: 'hull', at: [-1.15, 1.35, 0.35], muzzle: 0.9, facing: Math.PI / 2, arc: 1.15, pitch: [-1.0, 0.45], rate: 3 },
      { weapon: 'door', turret: 'hull', at: [1.15, 1.35, 0.35], muzzle: 0.9, facing: -Math.PI / 2, arc: 1.15, pitch: [-1.0, 0.45], rate: 3 },
    ],
  },
});

export const VEHICLE_KEYS = Object.freeze(Object.keys(VEHICLES));
/** Every item of the vehicles: their parts, what they burn and fire, and themselves (items.js). */
export const VEHICLE_ITEMS = Object.freeze(['steel_plate', 'engine', 'wheel', 'track', 'rotor', 'machine_gun', 'cannon', 'fuel_can',
  'mg_belt', 'tank_shell', 'rocket', 'humvee', 'tank', 'helicopter']);
/** The fuel item: one can fills this share of a tank. */
export const FUEL_KEY = 'fuel_can';
export const FUEL_PER_CAN = 0.5;
/** A Steel Plate in hand mends this share of the hull. */
export const PLATE_KEY = 'steel_plate';
export const HULL_PER_PLATE = 0.2;

/** The rotor's disc, m². @param {VehicleDef} d */
export const discArea = (d) => Math.PI * (d.rotorR ?? 0) ** 2;
/** Momentum theory: the most a rotor of this disc lifts with this power, N. @param {VehicleDef} d */
export const maxThrust = (d) => Math.cbrt(d.power * d.power * 2 * AIR_DENSITY * discArea(d));
/**
 * Drag per (m/s)²: the governed top speed is where the drive is used up — on the ground what power is left over the rolling
 * resistance; in the air the lean's push, T·sin(tilt) at hover thrust.
 * @param {VehicleDef} d
 */
export function dragK(d) {
  if (d.drive === 'rotor') return (d.mass * G * Math.tan(d.tilt ?? 0.4)) / (d.top * d.top);
  return 0.6 * AIR_DENSITY * d.halfW * 2 * d.height;
}
