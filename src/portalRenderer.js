// Caelancraft — the mouths of the wormholes (three). See src/CONTRACTS.md §110.3.
//
// A mouth is drawn as what the model says it is (portals.js): a sphere on which every ray of light is turned about its
// bearing and comes out of the far mouth — a mirror ball that shows the FAR place instead of this one. The fragment
// shader does exactly that: r = reflect(view, n), looked up in a CUBE of six pictures of the far place, taken from the
// far mouth itself (Renderer.renderCubeFace: the world as it stands there now — the land, what was built, the water,
// the animals, the sky). So the middle of the ball shows what a traveller will face on arrival, and the rest of the
// far place wraps round it to the limb. Three things make it read as deep rather than as a ball: the picture darkens
// toward the limb like the wall of a well, slow rings run down it, and the limb itself is a bright ring (the light
// bent all the way round piles up there) — teal for a joined pair, amber for a loose end that wanders.
//
// The pictures are taken one face a frame (capture), for the nearest PORTAL_LIVE_MAX mouths whose far place is loaded
// (World.setAnchors keeps it so): first the six faces of a mouth that has none yet, the face the eye looks into first,
// then round and round, so what moves over there moves in the ball. Until a mouth has all six it shows the throat's own
// dark swirl, and the far place fades in over it. A mouth's radius is PORTAL_RADIUS × its aperture (§110.5): a
// wormhole losing its power shrinks, shivers and reddens before it pinches off.
//
// One Mesh per mouth drawn (at most PORTAL_MAX_DRAWN, the nearest), each with its own cube; the programs are one.
// Opaque: no sorting against the water or the vortices.
import * as THREE from 'three';
import { PORTAL_RADIUS, PORTAL_MAX_DRAWN, PORTAL_LIVE_MAX, PORTAL_CUBE_SIZE, PORTAL_VIEW_RANGE } from './config.js';
import { CUBE_FACE_DIRS } from './renderer.js';

/** @typedef {import('./portals.js').Mouth} Mouth */

export const PORTAL_VERTEX_SHADER = /* glsl */ `
varying vec3 vWorld;
varying vec3 vNormal;
void main() {
  vec4 wp = modelMatrix * vec4( position, 1.0 );
  vWorld = wp.xyz;
  vNormal = normalize( mat3( modelMatrix ) * normal );
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const PORTAL_FRAGMENT_SHADER = /* glsl */ `
uniform samplerCube uFar;
uniform float uSeen;     // 0: no picture of the far place yet (the throat's own swirl) … 1: the far place
uniform float uOpen;     // the aperture, 0 … 1: below 1 the throat is closing (or opening)
uniform vec3 uRim;
uniform float uTime;
varying vec3 vWorld;
varying vec3 vNormal;
void main() {
  vec3 n = normalize( vNormal );
  vec3 d = normalize( vWorld - cameraPosition );
  float facing = clamp( - dot( d, n ), 0.0, 1.0 );   // 1 at the middle of the disc, 0 at its limb
  float rho = sqrt( 1.0 - facing * facing );         // how far from the middle, over the mouth's radius
  float strain = 1.0 - smoothstep( 0.35, 1.0, uOpen ); // a throat that is not held wide open is under strain
  // the wormhole's one map, for light: in at this bearing, out of the far mouth at the same bearing (portals.reflect)
  vec3 r = reflect( d, n );
  // a tear in space-time is not still: the far side shivers, more toward the limb and much more under strain
  float tw = ( 0.06 + 0.5 * strain ) * sin( uTime * ( 1.7 + 9.0 * strain ) + rho * 9.0 ) * rho * rho;
  float cs = cos( tw );
  float sn = sin( tw );
  r.xz = vec2( cs * r.x - sn * r.z, sn * r.x + cs * r.z );
  vec3 far = textureCube( uFar, r ).rgb;
  // the throat itself, where no picture has come through yet: dark, with the rim's light wound into it
  float swirl = 0.5 + 0.5 * sin( atan( n.z, n.x ) * 3.0 + rho * 14.0 - uTime * 2.4 );
  vec3 throat = uRim * ( 0.05 + 0.22 * swirl * rho * rho );
  far = mix( throat, far, uSeen );
  // deep inside: the wall of a well, with slow rings running down it
  float well = 0.22 + 0.78 * pow( facing, 0.8 );
  float rings = mix( 1.0, 0.72 + 0.28 * cos( rho * 26.0 + uTime * 1.6 ), smoothstep( 0.3, 1.0, rho ) );
  vec3 col = far * well * rings * ( 1.0 - 0.6 * strain );
  // the limb: light bent all the way round piles up there — redder and wider as the throat closes
  vec3 rim = mix( uRim, vec3( 1.0, 0.25, 0.1 ), 0.7 * strain );
  col = mix( col, rim, clamp( pow( 1.0 - facing, 3.0 - 1.8 * strain ) * 1.5, 0.0, 1.0 ) );
  col += rim * pow( 1.0 - facing, 8.0 ) * 0.8;
  gl_FragColor = vec4( col, 1.0 );
  #include <colorspace_fragment>
}
`;

/** The limb's colour: a joined pair, and a loose end that wanders (sRGB). */
export const PORTAL_RIM_PAIRED = 0x73fff0;
export const PORTAL_RIM_LOOSE = 0xffb84d;
/** Seconds over which the far place fades in over the throat's swirl once all six pictures are there. */
export const PORTAL_SEEN_S = 0.5;

/**
 * The order in which a mouth's six pictures are first taken: the face the eye looks into first. The middle of the ball
 * shows the far place along −view (portals.reflect at n = −view), so the faces are sorted by how nearly they look that
 * way. Pure.
 * @param {number} vx @param {number} vy @param {number} vz  the direction from the eye to the mouth
 * @param {number[]} [out]
 * @returns {number[]} the six cube faces (CUBE_FACE_DIRS), most wanted first
 */
export function faceOrder(vx, vy, vz, out = []) {
  out.length = 0;
  for (let f = 0; f < 6; f++) out.push(f);
  const want = (f) => -(CUBE_FACE_DIRS[f][0] * vx + CUBE_FACE_DIRS[f][1] * vy + CUBE_FACE_DIRS[f][2] * vz);
  return out.sort((a, b) => want(b) - want(a) || a - b);
}

/**
 * @typedef {Object} PortalRenderer
 * @property {(mouths: Mouth[], t: number, dt?: number) => void} sync  draw these mouths (the nearest PORTAL_MAX_DRAWN of
 *   them, nearest first); a mouth that is new to its slot, or whose `version` changed, has lost its pictures
 * @property {(look: { renderCubeFace: Function }, eye: ArrayLike<number>, ready: (m: Mouth) => boolean) => number} capture
 *   take ONE picture (a cube face) of the far place of one of the nearest PORTAL_LIVE_MAX mouths that are `ready` (their
 *   far place is loaded): a mouth still short of pictures first, else each in turn. Returns the pictures taken (0 or 1)
 * @property {() => number} count  mouths drawn by the last sync
 * @property {(i: number) => number} seen  how much of slot i's far place shows, 0..1 (tests, diagnostics)
 * @property {() => void} dispose
 * @property {THREE.Group} group
 */

/**
 * @param {THREE.Scene} scene
 * @param {{ halfFloat?: boolean, size?: number }} [opts]  halfFloat: the pictures keep light linearly in 16-bit floats
 *   (no banding in the dark; needs a float colour buffer), else in bytes
 * @returns {PortalRenderer}
 */
export function createPortalRenderer(scene, opts = {}) {
  const group = new THREE.Group();
  group.name = 'wormholes';
  scene.add(group);
  const geometry = new THREE.IcosahedronGeometry(PORTAL_RADIUS, 5);
  const size = opts.size ?? PORTAL_CUBE_SIZE;
  const time = { value: 0 };
  /**
   * @type {{ mesh: THREE.Mesh, target: THREE.WebGLCubeRenderTarget, id: string, version: number, mouth: Mouth|null,
   *   taken: number, order: number[], next: number, seen: number }[]}
   */
  const slots = [];
  let drawn = 0;
  /** whose turn it is once every live mouth has its pictures */
  let turn = 0;

  function slot(i) {
    let s = slots[i];
    if (s) return s;
    const target = new THREE.WebGLCubeRenderTarget(size, {
      type: opts.halfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
      generateMipmaps: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    const material = new THREE.ShaderMaterial({
      uniforms: {
        uFar: { value: target.texture },
        uSeen: { value: 0 },
        uOpen: { value: 1 },
        uRim: { value: new THREE.Color(PORTAL_RIM_PAIRED) },
        uTime: time,
      },
      vertexShader: PORTAL_VERTEX_SHADER,
      fragmentShader: PORTAL_FRAGMENT_SHADER,
      fog: false,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = 'wormhole-mouth';
    mesh.visible = false;
    mesh.userData.caelNoShadow = true; // light, not a thing: it neither casts nor takes a shadow (§108.1)
    group.add(mesh);
    s = { mesh, target, id: '', version: NaN, mouth: null, taken: 0, order: [0, 1, 2, 3, 4, 5], next: 0, seen: 0 };
    slots[i] = s;
    return s;
  }

  return {
    group,

    sync(mouths, t, dt = 0) {
      const list = Array.isArray(mouths) ? mouths : [];
      const n = Math.min(list.length, PORTAL_MAX_DRAWN);
      time.value = Number.isFinite(t) ? t % 3600 : 0;
      // a mouth keeps its slot (and its pictures) while it stays among the drawn: slots are matched by id, not by rank
      /** @type {(typeof slots[number]|undefined)[]} */
      const taken = [];
      for (let i = 0; i < n; i++) {
        const at = slots.findIndex((s) => s && s.id === list[i].id && !taken.includes(s));
        taken[i] = at >= 0 ? slots[at] : undefined;
      }
      let free = 0;
      for (let i = 0; i < n; i++) {
        const m = list[i];
        let s = taken[i];
        if (!s) {
          while (slots[free] && taken.includes(slots[free])) free++;
          s = slot(free);
          taken[i] = s;
        }
        if (s.id !== m.id || s.version !== m.version) {
          // another far place: its pictures are to be taken again
          s.id = m.id;
          s.version = m.version;
          s.taken = 0;
          s.next = 0;
          s.seen = 0;
        }
        s.mouth = m;
        if (s.taken >= 6 && dt > 0) s.seen = Math.min(1, s.seen + dt / PORTAL_SEEN_S);
        const k = Math.max(0.02, Math.min(1, m.open * m.fade));
        s.mesh.position.set(m.x, m.y, m.z);
        s.mesh.scale.setScalar(k);
        const u = /** @type {THREE.ShaderMaterial} */ (s.mesh.material).uniforms;
        u.uRim.value.set(m.paired ? PORTAL_RIM_PAIRED : PORTAL_RIM_LOOSE);
        u.uSeen.value = s.seen;
        u.uOpen.value = Math.max(0, Math.min(1, m.open));
        s.mesh.visible = true;
      }
      for (const s of slots) {
        if (!s || taken.includes(s)) continue;
        s.mesh.visible = false;
        s.id = '';
        s.mouth = null;
        s.taken = 0;
        s.seen = 0;
      }
      drawn = n;
    },

    capture(look, eye, ready) {
      if (!look || typeof look.renderCubeFace !== 'function') return 0;
      // the nearest PORTAL_LIVE_MAX drawn mouths (sync was given them nearest first; a slot keeps its mouth's rank in `mouth`)
      /** @type {typeof slots} */
      const live = [];
      for (const s of slots) if (s && s.mouth && s.mesh.visible) live.push(s);
      if (live.length === 0) return 0;
      const d2 = (s) => (s.mouth.x - eye[0]) ** 2 + (s.mouth.y - eye[1]) ** 2 + (s.mouth.z - eye[2]) ** 2;
      live.sort((a, b) => d2(a) - d2(b));
      live.length = Math.min(live.length, PORTAL_LIVE_MAX);
      const able = live.filter((s) => ready(/** @type {Mouth} */ (s.mouth)));
      if (able.length === 0) return 0;
      let s = able.find((c) => c.taken < 6);
      if (s) {
        if (s.taken === 0) faceOrder(s.mouth.x - eye[0], s.mouth.y - eye[1], s.mouth.z - eye[2], s.order);
      } else {
        turn = (turn + 1) % able.length;
        s = able[turn];
      }
      const m = /** @type {Mouth} */ (s.mouth);
      const face = s.order[s.next % 6];
      if (!look.renderCubeFace(s.target, face, m.tx, m.ty, m.tz, PORTAL_VIEW_RANGE, s.mesh)) return 0;
      s.next = (s.next + 1) % 6;
      if (s.taken < 6) s.taken++;
      return 1;
    },

    count: () => drawn,

    seen: (i) => (slots[i] ? slots[i].seen : 0),

    dispose() {
      scene.remove(group);
      for (const s of slots) {
        if (!s) continue;
        group.remove(s.mesh);
        /** @type {THREE.Material} */ (s.mesh.material).dispose();
        s.target.dispose();
      }
      slots.length = 0;
      geometry.dispose();
      drawn = 0;
    },
  };
}
