// Caelancraft — the vehicles' models in code: chunky boxes and prisms with a flat paint (PURE: no three, no DOM). See
// src/CONTRACTS.md §111.5. A model is a set of parts in vehicle space (x right, y up from the ground, nose to −z); a part
// that moves names the pivot it turns about. Colours are per vertex (sRGB); the renderer adds the painted camouflage.
import { chamferBox, prism, wedge, transform, merge, compose, rotation, translation, mul } from './modelKit.js';

/** Paint, sRGB 0xRRGGBB. */
export const PAINT = Object.freeze({
  olive: 0x6e7649, olive2: 0x59603a, sand: 0x8a8558, dark: 0x3a4032, rubber: 0x24262a, steel: 0x6d757f, steel2: 0x4a515a,
  glass: 0x8fbfcc, lamp: 0xf2e6b0, red: 0xa8382c, hub: 0x9aa0a6, brown: 0x6a5233, black: 0x1c1e21,
});

/** @typedef {{ name: string, pivot: [number, number, number], geo: import('./modelKit.js').Geo, colors: Float32Array, camo: boolean }} VehiclePart */

function lin(hex) {
  const f = (v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return [f((hex >> 16) & 255), f((hex >> 8) & 255), f(hex & 255)];
}

/** Collects coloured pieces into one part. */
class Paint {
  constructor(name, pivot = [0, 0, 0]) {
    this.name = name;
    this.pivot = pivot;
    this.geos = [];
    this.cols = [];
    this.camo = false;
  }

  add(hex, geo, t = [0, 0, 0], r = [0, 0, 0], s = 1) {
    const g = transform(geo, compose({ t, r, s }));
    const c = lin(hex);
    const n = g.positions.length / 3;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) col.set(c, i * 3);
    this.geos.push(g);
    this.cols.push(col);
    return this;
  }

  box(hex, x, y, z, w, h, d, o = {}) {
    return this.add(hex, chamferBox({ w, h, d, c: 0.05, ...o }), [x, y, z], o.r ?? [0, 0, 0]);
  }

  /** A prism lying along −z from (x, y, z), `len` long. */
  tube(hex, x, y, z, rad, len, sides = 8) {
    return this.add(hex, prism({ sides, rx: rad, rz: rad, h: len, keep: true }), [x, y, z], [-Math.PI / 2, 0, 0]);
  }

  /** A drum on the x axis, its middle at (x, y, z). */
  drum(hex, x, y, z, rad, w, sides = 10) {
    const g = transform(prism({ sides, rx: rad, rz: rad, h: w, keep: true }), mul(rotation(2, -Math.PI / 2), translation(0, -w / 2, 0)));
    return this.add(hex, g, [x, y, z]);
  }

  done() {
    const geo = merge(this.geos);
    const n = geo.positions.length / 3;
    const colors = new Float32Array(n * 3);
    let o = 0;
    for (const c of this.cols) {
      colors.set(c, o);
      o += c.length;
    }
    return { name: this.name, pivot: this.pivot, geo, colors, camo: this.camo };
  }
}

/** A wheel: rubber, hub, hub cap, turning about x. */
function wheelPart(name, x, y, z, rad, w) {
  const p = new Paint(name, [x, y, z]);
  // prism stands on y; lay it along x
  const lay = (hex, r0, ww, off, sides) => p.add(hex, transform(prism({ sides, rx: r0, rz: r0, h: ww, keep: true }), mul(rotation(2, -Math.PI / 2), translation(0, -ww / 2, 0))), [x + off, y, z]);
  lay(PAINT.rubber, rad, w, 0, 12);
  lay(PAINT.hub, rad * 0.5, w + 0.04, 0, 8);
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2;
    p.box(PAINT.black, x, y + Math.sin(a) * rad * 0.97, z + Math.cos(a) * rad * 0.97, w + 0.01, 0.1, 0.1, { r: [-a, 0, 0] });
  }
  return p.done();
}

function humvee() {
  const b = new Paint('body');
  b.camo = true;
  b.box(PAINT.olive, 0, 0.82, 0, 1.75, 0.5, 3.9);
  b.box(PAINT.olive2, 0, 0.58, 0, 1.5, 0.35, 3.6);
  b.box(PAINT.olive, 0, 1.0, -1.55, 1.6, 0.32, 0.8); // the bonnet
  b.box(PAINT.olive, 0, 1.42, 0.35, 1.5, 0.78, 1.9, { top: { sx: 0.88, sz: 0.9 } }); // the cab
  b.add(PAINT.olive2, wedge({ w: 1.5, h: 0.5, d: 0.6, ridge: 1 }), [0, 0.95, -0.95]);
  b.box(PAINT.glass, 0, 1.44, -0.65, 1.3, 0.42, 0.06, { r: [0.5, 0, 0] });
  for (const s of [-1, 1]) {
    b.box(PAINT.glass, s * 0.71, 1.5, 0.05, 0.04, 0.4, 0.6);
    b.box(PAINT.glass, s * 0.71, 1.5, 0.75, 0.04, 0.4, 0.5);
    b.box(PAINT.dark, s * 0.88, 0.85, -1.4, 0.22, 0.12, 0.9); // the wing
    b.box(PAINT.dark, s * 0.88, 0.85, 1.35, 0.22, 0.12, 0.9);
    b.box(PAINT.lamp, s * 0.55, 0.95, -1.97, 0.22, 0.2, 0.06);
    b.box(PAINT.red, s * 0.6, 0.85, 1.97, 0.18, 0.16, 0.06);
    b.box(PAINT.steel2, s * 0.55, 0.7, -1.98, 0.3, 0.14, 0.1);
  }
  for (let k = -3; k <= 3; k++) b.box(PAINT.black, k * 0.18, 0.98, -1.98, 0.06, 0.28, 0.05); // the slotted grille
  b.box(PAINT.steel2, 0, 0.55, -2.0, 1.5, 0.16, 0.12); // the bumper
  b.box(PAINT.steel2, 0, 0.55, 1.98, 1.5, 0.16, 0.12);
  b.box(PAINT.brown, 0.4, 1.95, 0.95, 0.5, 0.14, 0.5); // kit on the roof
  b.box(PAINT.sand, -0.3, 1.95, 0.35, 0.6, 0.12, 0.4);
  b.tube(PAINT.steel2, -0.7, 1.9, 0.9, 0.02, 0.001);
  const parts = [b.done()];
  for (const [n, x, z] of [['wheelFL', -0.82, -1.25], ['wheelFR', 0.82, -1.25], ['wheelRL', -0.82, 1.25], ['wheelRR', 0.82, 1.25]]) parts.push(wheelPart(n, x, 0.45, z, 0.45, 0.3));
  return parts;
}

function tank() {
  const b = new Paint('body');
  b.camo = true;
  b.box(PAINT.olive2, 0, 0.72, 0, 2.1, 0.5, 5.2); // the belly
  b.box(PAINT.olive, 0, 1.2, 0.35, 2.9, 0.5, 4.5); // the hull over the tracks
  b.add(PAINT.olive, wedge({ w: 2.9, h: 0.5, d: 1.0, ridge: 1 }), [0, 0.95, -2.4]); // the glacis
  b.box(PAINT.dark, 0, 1.5, 0, 1.7, 0.16, 1.7); // the turret ring
  for (let k = -2; k <= 2; k++) b.box(PAINT.dark, k * 0.42, 1.47, 2.05, 0.3, 0.06, 0.8); // engine grilles
  for (const s of [-1, 1]) {
    const x = s * 1.27;
    b.box(PAINT.rubber, x, 0.5, 0, 0.55, 0.84, 4.5); // the track
    b.drum(PAINT.rubber, x, 0.5, -2.25, 0.42, 0.55, 12);
    b.drum(PAINT.rubber, x, 0.5, 2.25, 0.42, 0.55, 12);
    for (let k = 0; k < 14; k++) { // its links, top and bottom
      const z = -2.3 + k * 0.354;
      b.box(PAINT.steel2, x, 0.09, z, 0.57, 0.06, 0.18);
      b.box(PAINT.steel2, x, 0.92, z, 0.57, 0.06, 0.18);
    }
    for (let k = 0; k < 6; k++) { // the road wheels
      b.drum(PAINT.olive2, s * 1.56, 0.42, -1.75 + k * 0.7, 0.3, 0.06, 12);
      b.drum(PAINT.hub, s * 1.59, 0.42, -1.75 + k * 0.7, 0.12, 0.06, 8);
    }
    for (const z of [-2.25, 2.25]) b.drum(PAINT.hub, s * 1.56, 0.5, z, 0.26, 0.06, 10);
    b.box(PAINT.olive, s * 1.52, 1.08, 0.2, 0.1, 0.3, 4.6); // the skirt
    b.box(PAINT.lamp, s * 1.1, 1.2, -2.66, 0.2, 0.16, 0.08);
    b.box(PAINT.brown, s * 1.3, 1.5, 1.2, 0.3, 0.12, 1.0); // stowage
  }
  const t = new Paint('turret', [0, 1.45, 0]);
  t.camo = true;
  t.box(PAINT.olive, 0, 1.88, 0.15, 2.1, 0.68, 2.5, { top: { sx: 0.84, sz: 0.82 } });
  t.box(PAINT.olive2, 0, 1.78, -1.0, 1.1, 0.5, 0.6); // the mantlet
  t.box(PAINT.dark, -0.45, 2.25, 0.35, 0.75, 0.12, 0.75); // the commander's hatch
  t.box(PAINT.dark, 0.5, 2.24, 0.1, 0.55, 0.08, 0.55);
  t.box(PAINT.sand, 0, 1.95, 1.5, 1.6, 0.3, 0.4); // the bustle rack
  t.box(PAINT.lamp, 0.7, 2.0, -1.15, 0.24, 0.2, 0.06);
  t.box(PAINT.glass, 0, 2.05, -1.1, 0.6, 0.12, 0.06);
  const g = new Paint('cannon', [0, 1.85, -0.5]);
  g.tube(PAINT.steel2, 0, 1.85, -0.5, 0.14, 1.4, 8);
  g.tube(PAINT.steel2, 0, 1.85, -1.8, 0.105, 2.3, 8);
  g.tube(PAINT.black, 0, 1.85, -4.0, 0.14, 0.25, 8);
  const c = new Paint('coax', [0.32, 1.85, -0.5]);
  c.tube(PAINT.black, 0.32, 1.85, -0.5, 0.04, 1.2, 6);
  const r = new Paint('roofgun', [-0.45, 2.55, 0.3]);
  r.box(PAINT.steel2, -0.45, 2.42, 0.3, 0.14, 0.25, 0.14);
  r.box(PAINT.dark, -0.45, 2.55, 0.35, 0.16, 0.18, 0.6);
  r.tube(PAINT.black, -0.45, 2.58, 0.1, 0.035, 1.35, 6);
  return [b.done(), t.done(), g.done(), c.done(), r.done()];
}

function helicopter() {
  const b = new Paint('body');
  b.camo = true;
  b.box(PAINT.olive, 0, 1.4, -0.4, 1.9, 1.5, 3.4, { top: { sx: 0.82, sz: 0.86 } });
  b.add(PAINT.olive, wedge({ w: 1.7, h: 0.9, d: 1.0, ridge: 1 }), [0, 1.0, -2.1]);
  b.box(PAINT.glass, 0, 1.75, -1.75, 1.35, 0.55, 0.6, { r: [0.35, 0, 0] });
  for (const s of [-1, 1]) b.box(PAINT.glass, s * 0.93, 1.7, -1.0, 0.05, 0.5, 0.8);
  b.box(PAINT.dark, -0.98, 1.4, 0.3, 0.05, 0.9, 1.0); // the open doors
  b.box(PAINT.dark, 0.98, 1.4, 0.3, 0.05, 0.9, 1.0);
  b.box(PAINT.olive2, 0, 2.15, 0.1, 1.2, 0.35, 2.0); // the engine housing
  b.box(PAINT.olive, 0, 1.85, 2.7, 0.45, 0.4, 3.4, { top: { sx: 0.7, sz: 1 } }); // the tail boom
  b.box(PAINT.olive, 0, 2.2, 4.2, 0.14, 0.9, 0.7); // the fin
  b.box(PAINT.olive2, 0, 1.85, 3.9, 1.5, 0.1, 0.5); // the tailplane
  b.box(PAINT.black, 0, 1.9, 3.2, 0.2, 0.1, 0.01);
  for (const s of [-1, 1]) {
    b.box(PAINT.dark, s * 0.95, 0.15, 0, 0.14, 0.14, 2.8); // the skids
    b.box(PAINT.dark, s * 0.95, 0.24, -1.45, 0.14, 0.14, 0.3, { r: [0.6, 0, 0] });
    b.box(PAINT.dark, s * 0.95, 0.5, -0.8, 0.1, 0.7, 0.1);
    b.box(PAINT.dark, s * 0.95, 0.5, 0.8, 0.1, 0.7, 0.1);
    b.box(PAINT.steel2, s * 1.35, 0.95, -0.2, 0.6, 0.6, 0.06); // the pods' plates
    for (const [px, py] of [[-0.12, 0.12], [0.12, 0.12], [-0.12, -0.12], [0.12, -0.12]]) b.tube(PAINT.black, s * 1.35 + px, 0.95 + py, 0.6, 0.1, 1.5, 8);
    b.box(PAINT.olive2, s * 1.05, 1.05, -0.2, 0.5, 0.1, 0.5);
  }
  b.box(PAINT.lamp, 0, 0.95, -2.5, 0.2, 0.16, 0.06);
  const hub = new Paint('rotorhub', [0, 2.65, 0]);
  hub.box(PAINT.steel2, 0, 2.6, 0, 0.25, 0.3, 0.25);
  hub.box(PAINT.black, 0, 2.8, 0, 0.5, 0.06, 0.5);
  const rotor = new Paint('rotor', [0, 2.75, 0]);
  rotor.box(PAINT.dark, 0, 2.75, 0, 10.4, 0.05, 0.28);
  rotor.box(PAINT.dark, 0, 2.76, 0, 0.28, 0.05, 10.4);
  const tr = new Paint('tailrotor', [0.2, 2.2, 4.4]);
  tr.box(PAINT.black, 0.2, 2.2, 4.4, 0.06, 1.5, 0.1);
  tr.box(PAINT.black, 0.2, 2.2, 4.4, 0.06, 0.1, 1.5);
  const chin = new Paint('chin', [0, 0.55, -2.35]);
  chin.box(PAINT.dark, 0, 0.6, -2.35, 0.28, 0.28, 0.3);
  chin.tube(PAINT.black, 0, 0.55, -2.4, 0.045, 1.0, 6);
  const gun = (name, s) => {
    const p = new Paint(name, [s * 1.15, 1.35, 0.35]);
    p.box(PAINT.dark, s * 1.15, 1.35, 0.35, 0.16, 0.2, 0.6);
    p.tube(PAINT.black, s * 1.15, 1.38, 0.1, 0.035, 1.0, 6);
    return p.done();
  };
  return [b.done(), hub.done(), rotor.done(), tr.done(), chin.done(), gun('doorL', -1), gun('doorR', 1)];
}

const BUILD = { humvee, tank, helicopter };
const cache = new Map();

/** @param {string} kind @returns {VehiclePart[]} */
export function vehicleParts(kind) {
  let p = cache.get(kind);
  if (!p) {
    p = BUILD[kind]();
    cache.set(kind, p);
  }
  return p;
}

/**
 * The camouflage, 64 × 64 RGBA: white with soft blotches a shade darker and lighter; the vertex paint is multiplied by it.
 * Deterministic.
 */
export function camoPixels(size = 64) {
  const out = new Uint8Array(size * size * 4);
  const h = (x, y) => {
    let n = Math.imul(x, 374761393) + Math.imul(y, 668265263);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
  const smooth = (x, y, f) => {
    const fx = x / f;
    const fy = y / f;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;
    const N = Math.round(size / f);
    const at = (a, b) => h(((a % N) + N) % N, ((b % N) + N) % N);
    const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * tx;
    const b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * tx;
    return a + (b - a) * ty;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n = 0.6 * smooth(x, y, 16) + 0.4 * smooth(x, y, 8);
      const blotch = n > 0.62 ? 0.72 : n < 0.36 ? 1.0 : n > 0.5 ? 0.88 : 0.97;
      const v = Math.round(255 * Math.min(1, blotch + (h(x + 999, y) - 0.5) * 0.05));
      out.set([v, v, Math.round(v * 0.96), 255], (y * size + x) * 4);
    }
  }
  return out;
}
