// Caelancraft — the physics of a black hole, from first principles. Pure. See src/CONTRACTS.md §109.1.
//
// ONE MODEL. A hole is a mass M (in seed masses: `size`) in a medium, and the world has two constants: the speed of
// light c (BLACK_HOLE_C: nothing in this world moves faster — a sprinting flight is 21.6 m/s) and the Schwarzschild
// radius of a seed mass (BLACK_HOLE_RS, the black core that is drawn). Together they fix the one gravitational
// constant: Γ = G·M₀ = r_s·c²/2 (HOLE_GM, m³/s²). Everything a hole does follows from M, Γ and c:
//
//   horizon      r_s = 2ΓM/c²            Schwarzschild: proportional to the mass
//   shadow       b = (3√3/2)·r_s         what crosses it is gone (the capture radius of light: the shadow that is drawn)
//   disk's edge  r_i = 3·r_s             the innermost stable orbit: inside it nothing circles, everything plunges
//   inflow       u(r) = √(2ΓM/r)         the medium falls in at the escape speed (the river model of a black hole) …
//   Bondi radius r_B = 2ΓM/c_s²          … from where that speed passes the medium's speed of sound c_s; farther out
//                u(r) = c_s·(r_B/r)²     the same mass flows through a wider sphere (continuity)
//   swirl        v(r) = ε·√(ΓM/r)        the disk turns at a share ε of the Keplerian speed between r_i and r_B, and
//                v(r) = v(r_B)·r_B/r     beyond r_B the inflowing medium keeps its angular momentum (a free vortex)
//   tides        r_t = ∛(2ΓM/κ)          a cell is torn loose where the tidal stretch 2ΓM/r³ passes its cohesion κ
//
// What is light is CARRIED by that flow: a body's velocity is its own (walking, flying) plus the flow's where it stands
// (flowAt; physics.js adds a pull / GROUND_ACCEL to the velocity it heads for, so the pull is flow × GROUND_ACCEL).
// The game's rules are then consequences, not settings:
// - No way back: a mover whose top speed is v cannot leave from inside r = 2ΓM/v² (noReturnRadius) — for a seed mass
//   9.3 m on foot, 5.5 m sprinting, 1.5 m flying, 0.37 m in a sprinting flight, and 0.3 m (the horizon) for light.
// - The pull overpowers the turning: inside r_B the swirl is ε/√2 of the inflow; far out the inflow dies as 1/r² and the
//   swirl only as 1/r, so there a body circles more than it falls; inside r_i there is no swirl at all.
// - Sand goes before stone: every material has its own tidal radius.
// What is heavy (another hole) has inertia: it falls by Newton's law, Γ·m/d², is dragged toward the flow it sits in
// at the rate BLACK_HOLE_DRAG (it accretes the medium, and the medium's momentum with it), and loses orbital energy to
// gravitational waves (the 2.5-post-Newtonian radiation reaction, with this world's c). So two holes fall toward each
// other, are swept into orbit by each other's swirl, circle closer, and merge. NOTHING ELSE MOVES A HOLE: the medium's
// jostling (Brownian motion, thermal speed √(kT/M)) is nothing for a hole of 100,000 t — an earlier build gave it
// 0.35 m/s, and every new hole drifted down into the ground and off under it within seconds, which looked like dying —
// and the world's own gravity is left out on purpose (a hole that fell would be gone through the bedrock at once).
// HOW LONG A HOLE LIVES: Hawking's lifetime is 8.4·10⁻¹⁷ s·(M/kg)³, which for a seed mass (10⁸ kg) is 2.7 YEARS. A
// hole of this size is not short-lived: left alone it is there for good (only a 1,000 t hole would last a minute).
// A hole being born is a point explosion: its fireball follows the Sedov–Taylor law R ∝ t^(2/5), and the medium inside
// it flows outward at (2/5)·r/t; then the mass assembles and the inflow sets in.
// A hole unbound by its charge (§109.6) radiates: luminosity ∝ 1/M² (Hawking), and its light drives a wind outward.
import {
  BLACK_HOLE_C, BLACK_HOLE_RS, BLACK_HOLE_SOUND_SPEED, BLACK_HOLE_FLOW_MIN, BLACK_HOLE_DISK_SHARE, BLACK_HOLE_BLAST_R,
  BLACK_HOLE_FLASH_S, BLACK_HOLE_WIND_R,
} from './config.js';

/** Γ = G·M₀ (m³/s²): the gravitational parameter of a seed mass, fixed by the horizon and the speed of light. */
export const HOLE_GM = (BLACK_HOLE_RS * BLACK_HOLE_C * BLACK_HOLE_C) / 2;
/** The shadow over the horizon: (3√3)/2. */
export const SHADOW_FACTOR = (3 * Math.sqrt(3)) / 2;
/** The innermost stable orbit over the horizon. */
export const ISCO_FACTOR = 3;
/** The Sedov–Taylor exponent: a point blast's radius grows as t^(2/5). */
export const SEDOV = 2 / 5;

/** The horizon (m): r_s = 2ΓM/c². */
export function schwarzschildRadius(size) {
  return BLACK_HOLE_RS * size;
}

/**
 * The shadow (m): what crosses it is swallowed. A charged hole's is smaller (Reissner–Nordström: r₊ = M + √(M² − Q²)
 * against 2M uncharged), down to half at the extremal limit Q = M, where the horizon lets go.
 * @param {number} size
 * @param {number} [chargeRatio] Q / M, 0..1
 */
export function shadowRadius(size, chargeRatio = 0) {
  const q = Math.min(1, Math.max(0, chargeRatio));
  return SHADOW_FACTOR * BLACK_HOLE_RS * size * (1 + Math.sqrt(1 - q * q)) / 2;
}

/** The disk's inner edge (m): 3·r_s. */
export function iscoRadius(size) {
  return ISCO_FACTOR * BLACK_HOLE_RS * size;
}

/** The Bondi radius (m): 2ΓM/c_s², where the inflow passes the medium's speed of sound. */
export function bondiRadius(size) {
  return (2 * HOLE_GM * size) / (BLACK_HOLE_SOUND_SPEED * BLACK_HOLE_SOUND_SPEED);
}

/** How far the flow is felt (m): where the inflow has fallen to BLACK_HOLE_FLOW_MIN, r_B·√(c_s/u_min). */
export function reachRadius(size) {
  return bondiRadius(size) * Math.sqrt(BLACK_HOLE_SOUND_SPEED / BLACK_HOLE_FLOW_MIN);
}

/**
 * From inside this radius (m) a mover whose top speed is `speed` (m/s) is carried in whatever it does: 2ΓM/v²
 * (the inflow's free-fall law; for a speed below c_s it lies outside the Bondi radius, on the 1/r² law).
 * @param {number} size
 * @param {number} speed
 */
export function noReturnRadius(size, speed) {
  if (!(speed > 0)) return Infinity;
  if (speed >= BLACK_HOLE_SOUND_SPEED) return (2 * HOLE_GM * size) / (speed * speed);
  return bondiRadius(size) * Math.sqrt(BLACK_HOLE_SOUND_SPEED / speed);
}

/**
 * The tidal radius (m) of a material of cohesion κ (1/s²): ∛(2ΓM/κ). Infinity-cohesion things are never torn loose.
 * @param {number} size
 * @param {number} cohesion
 */
export function tidalRadius(size, cohesion) {
  return cohesion > 0 && Number.isFinite(cohesion) ? Math.cbrt((2 * HOLE_GM * size) / cohesion) : 0;
}

/** The window that ends the flow at the reach R: 1 − (r/R)² (0 beyond). */
function window(r, R) {
  const k = r / R;
  return k < 1 ? 1 - k * k : 0;
}

/**
 * The inflow speed (m/s, toward the hole) at distance r of a hole of `size`: √(2ΓM/r) inside the Bondi radius (never
 * above c), c_s·(r_B/r)² outside, ending at the reach.
 * @param {number} size
 * @param {number} r
 */
export function inflowSpeed(size, r) {
  if (!(size > 0) || !(r > 0)) return 0;
  const rB = bondiRadius(size);
  const R = rB * Math.sqrt(BLACK_HOLE_SOUND_SPEED / BLACK_HOLE_FLOW_MIN);
  if (r >= R) return 0;
  const u = r <= rB ? Math.min(BLACK_HOLE_C, Math.sqrt((2 * HOLE_GM * size) / r)) : BLACK_HOLE_SOUND_SPEED * (rB / r) * (rB / r);
  return u * window(r, R);
}

/**
 * The swirl speed (m/s, along +θ in the disk's plane) at distance r: ε·√(ΓM/r) from the disk's inner edge (rising
 * from 0 at r_i to its full share at 2·r_i) to the Bondi radius, then ∝ 1/r, ending at the reach.
 * @param {number} size
 * @param {number} r
 */
export function swirlSpeed(size, r) {
  if (!(size > 0) || !(r > 0)) return 0;
  const rI = iscoRadius(size);
  if (r <= rI) return 0;
  const rB = bondiRadius(size);
  const R = rB * Math.sqrt(BLACK_HOLE_SOUND_SPEED / BLACK_HOLE_FLOW_MIN);
  if (r >= R) return 0;
  const v = r <= rB ? Math.sqrt((HOLE_GM * size) / r) : Math.sqrt((HOLE_GM * size) / rB) * (rB / r);
  return BLACK_HOLE_DISK_SHARE * v * Math.min(1, (r - rI) / rI) * window(r, R);
}

/**
 * Add to `out` the flow (m/s) of a hole of `size` centred at (cx, cy, cz), at the point (x, y, z): the inflow toward
 * the centre and the swirl about the vertical through it, along +θ = (−vz, 0, vx)/ρ for the offset v = point − centre
 * (θ = atan2(vz, vx)), scaled by ρ/r so that it dies on the axis.
 * @param {number[]} out
 * @param {number} size
 * @param {number} cx @param {number} cy @param {number} cz
 * @param {number} x @param {number} y @param {number} z
 * @returns {number[]} out
 */
export function addFlow(out, size, cx, cy, cz, x, y, z) {
  const vx = x - cx;
  const vy = y - cy;
  const vz = z - cz;
  const r = Math.hypot(vx, vy, vz);
  if (r < 1e-6) return out;
  const u = inflowSpeed(size, r) / r;
  if (u === 0 && r >= reachRadius(size)) return out;
  out[0] -= vx * u;
  out[1] -= vy * u;
  out[2] -= vz * u;
  const s = swirlSpeed(size, r) / r; // × ρ/r, ÷ ρ for the unit tangent
  out[0] -= vz * s;
  out[2] += vx * s;
  return out;
}

/**
 * The fireball's radius (m) at progress s (0..1) of FLASH: Sedov–Taylor, BLACK_HOLE_BLAST_R · s^(2/5).
 * @param {number} s
 */
export function blastRadius(s) {
  return BLACK_HOLE_BLAST_R * Math.pow(Math.min(1, Math.max(0, s)), SEDOV);
}

/**
 * Add to `out` the outward flow of a blast at progress s: (2/5)·r/t inside the fireball (t = s·BLACK_HOLE_FLASH_S, at
 * least a frame; never above c), nothing outside it.
 * @param {number[]} out
 * @param {number} s
 * @param {number} cx @param {number} cy @param {number} cz
 * @param {number} x @param {number} y @param {number} z
 * @returns {number[]} out
 */
export function addBlast(out, s, cx, cy, cz, x, y, z) {
  const vx = x - cx;
  const vy = y - cy;
  const vz = z - cz;
  const r = Math.hypot(vx, vy, vz);
  if (r < 1e-6 || r > blastRadius(s)) return out;
  const t = Math.max(1 / 60, s * BLACK_HOLE_FLASH_S);
  const k = Math.min(BLACK_HOLE_C, (SEDOV * r) / t) / r;
  out[0] += vx * k;
  out[1] += vy * k;
  out[2] += vz * k;
  return out;
}

/**
 * The wind (m/s, outward) an evaporating hole's light drives at distance r, for the share f of its mass it still has:
 * c·(1/f² − 1)·(r_w/r)², never above c, ending at `reach` — the luminosity goes as 1/M² and thins as 1/r².
 * r_w is BLACK_HOLE_WIND_R × the size it had when it was unbound.
 * @param {number} size0
 * @param {number} f
 * @param {number} r
 * @param {number} reach
 */
export function windSpeed(size0, f, r, reach) {
  if (!(r > 0) || r >= reach) return 0;
  const rw = BLACK_HOLE_WIND_R * size0;
  const lum = 1 / Math.max(1e-4, f * f) - 1;
  const k = rw / Math.max(r, rw * 0.25);
  return Math.min(BLACK_HOLE_C, BLACK_HOLE_C * lum * k * k) * window(r, reach);
}

/**
 * The 2.5-post-Newtonian radiation reaction on a pair's relative motion (Damour–Deruelle): the acceleration of body 2
 * relative to body 1 that carries away the energy and angular momentum of the gravitational waves. With x = x₂ − x₁,
 * v = v₂ − v₁, r = |x|, n = x/r, ṙ = n·v, M the total size and η = m₁m₂/M²:
 *   a = (8/5)·η·(ΓM)²/(c⁵r³) · { ṙ·n·[18v² + (2/3)·ΓM/r − 25ṙ²] − v·[6v² − 2·ΓM/r − 15ṙ²] }
 * On a circular orbit it is Peters' decay, da/dt = −(64/5)·Γ³m₁m₂M/(c⁵a³); it is far stronger at the close passes of
 * an eccentric one. Body 2 takes the share m₁/M of it and body 1 the share −m₂/M.
 * @param {number[]} out  [ax, ay, az] of the relative coordinate
 * @param {number} m1 @param {number} m2  sizes
 * @param {number} x @param {number} y @param {number} z
 * @param {number} vx @param {number} vy @param {number} vz
 * @returns {number[]} out
 */
export function radiationReaction(out, m1, m2, x, y, z, vx, vy, vz) {
  const r = Math.hypot(x, y, z);
  const M = m1 + m2;
  if (!(r > 1e-6) || !(M > 0)) {
    out[0] = out[1] = out[2] = 0;
    return out;
  }
  const gm = HOLE_GM * M;
  const eta = (m1 * m2) / (M * M);
  const nx = x / r;
  const ny = y / r;
  const nz = z / r;
  const v2 = vx * vx + vy * vy + vz * vz;
  const rd = vx * nx + vy * ny + vz * nz;
  const k = ((8 / 5) * eta * gm * gm) / (BLACK_HOLE_C ** 5 * r * r * r);
  const A = rd * (18 * v2 + ((2 / 3) * gm) / r - 25 * rd * rd);
  const B = 6 * v2 - (2 * gm) / r - 15 * rd * rd;
  out[0] = k * (A * nx - B * vx);
  out[1] = k * (A * ny - B * vy);
  out[2] = k * (A * nz - B * vz);
  return out;
}
