// Caelancraft — the collapsar visuals (three): arming glow, implosion shell, black core, shadow with its beamed photon
// ring and the lensed far side of the disk, and the dark two-arm spiral disk whose bright dashes stream inward.
// See docs/DESIGN-circuits.md §2.4 and §6.2.6 (CONTRACTS §54 once integrated).
//
// Every element is ONE InstancedMesh for all holes, so the vortices cost 4 draw calls in all however many are visible:
//   core       a 24-segment black sphere, radius VORTEX_SHADOW_R (MeshBasicMaterial, fogged, opaque: it writes depth, so
//              nothing behind the shadow is ever drawn over it), popping in when a vortex forms
//   billboard  a camera-facing VORTEX_BILLBOARD-square quad: the shadow (2.6× the core: light bends around it), the photon
//              ring (brighter on the limb whose disk motion approaches you: relativistic beaming) and, for `full` views,
//              the lensed band (the far side of the disk bent over and under the shadow, strongest edge-on)
//   disk       RingGeometry(0.5, 3.4) laid flat: two stationary dark arms along the inflow spiral, dashes sliding inward
//              at the particles' speed, thin glowing lanes between the arms (blackbody: deep red → white-hot)
//   shell      a glowing icosphere: the white-hot arming glow, the FLASH bloom and the collapsing IMPLODE shell
// Cores and billboards are drawn for every view (up to VORTEX_MAX_CORES); disks and shells only for `full` views.
// Instances are placed by a per-instance `aCentre` attribute (the core uses its instance matrix), so every mesh has
// `frustumCulled = false`; the billboard, disk and shell use renderOrder 2 (after the translucent chunk layer).
//
// The palette is blackbody (soot, deep red, orange, white): no hue between 250° and 300° anywhere. The shaders mirror
// vortexMath.js term for term (diskArms, diskFlow, beamVector, bandSense), which is where the directions are tested.
//
// Settled here (the design leaves them open), and tuned against headless-Chrome screenshots of every phase:
// - Draw order. The billboard is drawn before the disk (both transparent, renderOrder 2, equal depth: three keeps
//   creation order), so the disk's near half crosses in front of the shadow, as in the real images. The disk's far half
//   must not: its shader finds where the ray to each fragment crosses the shadow's plane (the billboard's plane through
//   the centre) and fades a fragment behind that plane by the shadow's own alpha there, eased across the plane.
// - CONTRACT-ISSUE: §2.3 FLASH draws the charge copy "under the arming glow", while §2.4.4 draws the shell only in ARM
//   and IMPLODE. The shell also draws the FLASH bloom (a soft white ball around the swelling copy); the arming glow sits
//   on the charge's top face, where its lens holds the pinprick (centred in the cell, the opaque block hid it).
// - CONTRACT-ISSUE: the §2.4.3 disk shader is "normative in intent"; its constants are tuned so the vortex reads BLACK:
//   broader arms (smoothstep 0.12–0.8, not 0.2–0.85; vortexMath.diskArms matches), lanes pow(1 − a, 8) instead of 6 and
//   fading out before the rim, a throat darkening toward the core, and lanes opaque enough that the ground or sky never
//   tints them (semi-transparent red over sky or sand read pink). The arms, dashes, directions and speeds are unchanged.
// - CONTRACT-ISSUE: the lensed band (§2.4.2) is a thin arc (r 0.86–1.45, ru 0.9–2.4) weighted over the top of the
//   shadow (under it from below), at (1 − |v.y|)^1.5 rather than sqrt: the full-width band looked like a target's rings
//   from above.
// - Colours are written in sRGB and the shaders skip colorspace_fragment (see vec3Of).
import * as THREE from 'three';
import { VORTEX_BILLBOARD, VORTEX_SHADOW_R, VORTEX_MAX_CORES, VORTEX_SPIRAL_K, BLACK_HOLE_BLAST_R } from './config.js';
import { flowPhase, DISK_INNER_R, DISK_OUTER_R } from './vortexMath.js';

/** @typedef {import('./types.js').VortexView} VortexView */

const INITIAL_CAPACITY = 16;
const MAX_CAPACITY = VORTEX_MAX_CORES;
const TAU = Math.PI * 2;
/** prewarm's hidden instance for the core: a speck far below the world. */
const WARM_MATRIX = new THREE.Matrix4().makeTranslation(0, -1e4, 0).multiply(new THREE.Matrix4().makeScale(1e-6, 1e-6, 1e-6));

/**
 * sRGB hex → GLSL vec3 literal, IN sRGB. Unlike the project's other ShaderMaterials these shaders do not end with
 * colorspace_fragment: their light is premultiplied by its coverage, and the blend happens in the framebuffer's (sRGB)
 * space, so converting a premultiplied value would brighten every faint glow (a 30 % lane would land near 58 %).
 */
function vec3Of(hex) {
  const c = [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255].map((v) => (v / 255).toFixed(5));
  return `vec3(${c[0]}, ${c[1]}, ${c[2]})`;
}

// Palette (sRGB, §2.4): the ring #ffd9a0 → white; the disk's lanes deep red → orange → white-hot; the shell white →
// #b03a1a.
const RING_WARM = vec3Of(0xffd9a0);
const DISK_RED = vec3Of(0x8c1f0d); // (0.55, 0.12, 0.05) of §2.4.3, as sRGB
const DISK_ORANGE = vec3Of(0xff7a1e);
const DISK_HOT = vec3Of(0xffe4bc); // (1.0, 0.85, 0.65), a little whiter
const SHELL_RED = vec3Of(0xb03a1a);
const ARM_WARM = vec3Of(0xffd8a8);
// §109: a merger's shock ring, and the blue-white of Hawking radiation (hue 213°: hotter than any fire, never violet).
const BURST_WARM = vec3Of(0xffe2b8);
const HAWKING_BLUE = vec3Of(0xcfe4ff);
const FIRE_YELLOW = vec3Of(0xffe9a6);
/** §109: the fireball's radius at the end of FLASH (m); the implosion's shell falls in from there. */
const FIREBALL_R = BLACK_HOLE_BLAST_R;
/** The billboard quad's scale for the explosion (its half side then reaches 16 m) and for a shock ring (× √size). */
const EXPLODE_QUAD = 9;
const BURST_QUAD = 8;
/** The disk's arms turn this many times a second, in the swirl's sense (a tenth as fast while switched off). */
const DISK_SPIN_HZ = 0.18;

/** GLSL shared by the billboard's band and the disk: vortexMath.diskArms / diskFlow. */
const PATTERN = /* glsl */ `
#define VX_K ${VORTEX_SPIRAL_K.toFixed(4)}
float vxArms(float ru, float th, float seed) {
  return smoothstep(0.12, 0.8, 0.5 + 0.5 * sin(2.0 * (th + 6.2832 * seed) + 2.0 * VX_K * log(ru)));
}
float vxFlow(float ru, float phase) {
  return 0.5 + 0.5 * sin(5.0 * pow(ru, 1.5) + phase);
}
// Blackbody: deep red far out, orange, white-hot at the inner edge (heat 0..1).
vec3 vxGlow(float heat) {
  return heat < 0.5 ? mix(${DISK_RED}, ${DISK_ORANGE}, heat * 2.0) : mix(${DISK_ORANGE}, ${DISK_HOT}, heat * 2.0 - 1.0);
}
// The disk at radius ru, angle th: x = how dark (0..1, alpha), y = how much the fiery lanes glow.
vec2 vxDisk(float ru, float th, float seed, float phase) {
  float arms = vxArms(ru, th, seed);
  float a = arms * mix(0.45, 1.0, vxFlow(ru, phase));
  float heat = 1.0 - smoothstep(0.55, 2.4, ru);
  // A whirlpool's throat: the whole disk darkens toward the core, and the arms are near black.
  float throat = 0.32 + 0.5 * (1.0 - smoothstep(0.5, 3.0, ru));
  float dark = min(0.97, throat + 0.75 * a);
  // Thin glowing lanes between the arms (the gas between them), hotter toward the inner edge; they die out before the
  // rim, which stays dark smoke (a faint red glow over a bright sky or sand would read as pink).
  float lane = pow(1.0 - a, 8.0) * (0.2 + 0.8 * heat) * (1.0 - smoothstep(2.0, 3.0, ru));
  return vec2(dark, lane);
}
`;

/** Premultiplied output fades into the fog (both the light and the darkening): the fog chunk's factor, applied as (1 − f). */
const FOG_PREMULTIPLIED = /* glsl */ `
#ifdef USE_FOG
  #ifdef FOG_EXP2
    float vxFog = 1.0 - exp(- fogDensity * fogDensity * vFogDepth * vFogDepth);
  #else
    float vxFog = smoothstep(fogNear, fogFar, vFogDepth);
  #endif
  gl_FragColor *= 1.0 - vxFog;
#endif
`;

const BILLBOARD_VERTEX = /* glsl */ `
attribute vec4 aCentre;   // x, y, z, size (the horizon against a seed-mass hole's, §109)
attribute vec4 aParams;   // seed, s, strength, phase
attribute float aFull;
attribute float aCharge;  // charge / mass, 0..1 (§109: the arcs of a charged hole)
varying vec2 vLocal;      // hole units from the centre (1 = a seed-mass hole's world units), along the camera's right and up
varying vec2 vWorld;      // the same in world units
varying float vExtent;    // the quad's half side in world units
varying vec4 vParams;
varying float vFull;
varying float vCharge;
varying vec2 vBeam;       // vortexMath.beamVector
varying float vSense;     // vortexMath.bandSense
varying float vEdge;      // (1 − |v.y|)^1.5: the lensed band is strongest edge-on, faint from above
#include <fog_pars_vertex>
void main() {
  vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  float size = max(aCentre.w, 0.02);
  float phase = aParams.w;
  // The quad is the hole's size; the explosion's glare and shock ring, a shock ring on its own and the glow of an
  // evaporating hole need more room than the hole they belong to.
  float k = size;
  if (phase > 4.5) k = ${BURST_QUAD.toFixed(1)} * sqrt(max(size, 0.25));
  else if (phase > 3.5) k = max(size, 1.5);
  else if (phase > 0.5 && phase < 1.5) k = ${EXPLODE_QUAD.toFixed(1)};
  vWorld = position.xy * k;
  vLocal = vWorld / size;
  vExtent = ${(VORTEX_BILLBOARD / 2).toFixed(3)} * k;
  vec3 world = aCentre.xyz + camRight * vWorld.x + camUp * vWorld.y;
  vec3 v = normalize(aCentre.xyz - cameraPosition);
  vec3 bWorld = vec3(-v.z, 0.0, v.x);
  vBeam = vec2(dot(bWorld, camRight), dot(bWorld, camUp));
  vSense = cameraPosition.y >= aCentre.y ? 1.0 : -1.0;
  vEdge = pow(max(0.0, 1.0 - abs(v.y)), 1.5);
  vParams = aParams;
  vFull = aFull;
  vCharge = aCharge;
  vec4 mvPosition = viewMatrix * vec4(world, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

const BILLBOARD_FRAGMENT = /* glsl */ `
uniform float uPhase;
uniform float uTime;
varying vec2 vLocal;
varying vec2 vWorld;
varying float vExtent;
varying vec4 vParams;
varying float vFull;
varying float vCharge;
varying vec2 vBeam;
varying float vSense;
varying float vEdge;
#include <fog_pars_fragment>
${PATTERN}
float vxHash1(float n) { return fract(sin(n * 127.1) * 43758.5453); }
float vxNoise1(float x) {
  float i = floor(x);
  float f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(vxHash1(i), vxHash1(i + 1.0), f);
}
void main() {
  float seed = vParams.x;
  float s = vParams.y;
  float strength = vParams.z;
  float phase = vParams.w;
  if (phase < 0.5) discard;                        // ARM: the shell draws the arming glow
  float rn = length(vWorld) / vExtent;             // 0 at the centre, 1 at the quad's edge
  if (phase > 4.5) {
    // BURST (§109): a shock ring — a thin shell of light seen edge-on — racing outward, and a glare that dies at once.
    // seed is its kind: 0 a merger's (warm), 1 the last flash of an evaporation (blue-white).
    float R = 0.05 + 0.9 * (1.0 - pow(1.0 - s, 2.2));
    float w = 0.014 + 0.03 * s;
    float ring = exp(-pow((rn - R) / w, 2.0)) * pow(1.0 - s, 1.5);
    float echo = exp(-pow((rn - R * 0.72) / (w * 1.6), 2.0)) * pow(1.0 - s, 2.5) * 0.45;   // the ring-down: a second, fainter ring
    float glare = exp(-rn * rn * (40.0 + 500.0 * s)) * pow(1.0 - s, 3.0) * 2.4;
    vec3 col = mix(${BURST_WARM}, ${HAWKING_BLUE}, clamp(seed, 0.0, 1.0));
    vec3 rgbB = col * (ring * 1.5 + echo) + vec3(1.0) * glare;
    float aB = min(1.0, (ring + echo) * 0.3 + glare * 0.8) * smoothstep(1.0, 0.9, rn);
    if (aB < 0.004 && max(rgbB.r, max(rgbB.g, rgbB.b)) < 0.004) discard;
    gl_FragColor = vec4(rgbB * smoothstep(1.0, 0.9, rn), aB);
    ${FOG_PREMULTIPLIED}
    return;
  }
  if (phase < 1.5) {
    // FLASH (§109): the explosion's glare — a white-hot heart with six spikes — and its shock ring.
    float k = 1.0 - s;
    float R = 0.05 + 0.88 * (1.0 - k * k);
    float w = 0.01 + 0.03 * s;
    float ring = exp(-pow((rn - R) / w, 2.0)) * pow(k, 1.2);
    float glare = exp(-rn * rn * 70.0) * k * k * 3.0;
    float ang = atan(vWorld.y, vWorld.x);
    float spikes = pow(abs(cos(ang * 3.0 + seed * 6.2832)), 48.0) * exp(-rn * 6.0) * k * k * k * 1.6;
    vec3 rgbE = vec3(1.0, 0.98, 0.94) * (glare + spikes) + mix(vec3(1.0, 0.95, 0.85), ${DISK_ORANGE}, s) * ring * 1.6;
    float aE = min(1.0, glare * 0.9 + spikes * 0.5 + ring * 0.35) * smoothstep(1.0, 0.9, rn);
    if (aE < 0.004 && max(rgbE.r, max(rgbE.g, rgbE.b)) < 0.004) discard;
    gl_FragColor = vec4(rgbE * strength * smoothstep(1.0, 0.9, rn), aE * strength);
    ${FOG_PREMULTIPLIED}
    return;
  }
  // The shadow appears as the implosion ends; the photon ring flares when the core pops in (VORTEX s 0 → 1).
  float vis = phase > 2.5 ? 1.0 : smoothstep(0.72, 1.0, s);
  float hot = phase > 3.5 ? s : 0.0;               // EVAPORATE (§109): its progress
  float r = length(vLocal);
  if (vis <= 0.0 || (hot <= 0.0 && r > 1.8)) discard;
  vec2 q = r > 1e-4 ? vLocal / r : vec2(0.0, 1.0);
  float flare = phase > 2.5 && phase < 3.5 ? 1.0 - s : 0.0;
  // An evaporating hole gets hotter as it shrinks (T ∝ 1/M) and far brighter (L ∝ 1/M²).
  float lum = 1.0 + 5.0 * hot * hot + 14.0 * pow(hot, 8.0);
  float last = 1.0 - smoothstep(0.93, 1.0, hot);   // the shadow lets go at the very end
  // 1. The shadow.
  // Nothing is seen through it: full black inside the photon ring, whatever the hole's strength (it was 92 % once, and
  // the land behind showed through as a ghost).
  float a = (1.0 - smoothstep(0.7, 0.86, r)) * vis * last;
  // 2. The photon ring, beamed toward the approaching limb.
  float ring = smoothstep(0.72, 0.75, r) * (1.0 - smoothstep(0.775, 0.81, r));
  float beam = dot(q, vBeam);
  vec3 ringColor = mix(${RING_WARM}, vec3(1.0), clamp(0.5 + 0.5 * beam, 0.0, 1.0));
  ringColor = mix(ringColor, ${HAWKING_BLUE}, smoothstep(0.15, 0.85, hot));
  vec3 rgb = ringColor * ring * (1.0 + 0.6 * beam) * (0.8 + 3.0 * flare) * lum * strength * vis;
  a = max(a, ring * 0.6 * vis); // the ring is light on black, never on the world behind
  // 3. The lensed far side of the disk: the same arms and inward dashes, in screen angle, bent over the shadow — mostly
  //    over its top seen from above the disk (under it from below), and strongest edge-on.
  if (vFull > 0.5 && r <= 1.8) {
    float env = smoothstep(0.8, 0.9, r) * (1.0 - smoothstep(1.12, 1.45, r));
    float over = mix(0.35, 1.0, smoothstep(-0.3, 0.7, q.y * vSense));
    float k = 0.85 * vEdge * strength * vis * env * over * (1.0 - smoothstep(0.05, 0.6, hot));
    if (k > 0.002) {
      float phi = atan(q.y, q.x) * vSense;
      float ru = mix(0.9, 2.4, clamp((r - 0.86) / 0.5, 0.0, 1.0));
      vec2 d = vxDisk(ru, phi, seed, uPhase);
      vec3 glow = vxGlow(min(1.0, 0.25 + (1.0 - smoothstep(0.55, 2.4, ru))));
      rgb += glow * d.y * k * (1.0 + 0.4 * beam) * (1.0 - a);
      a += min(1.0, max(d.x, d.y) * 1.1) * k * (1.0 - a);
    }
  }
  // 4. §109: the charge a Hawking Seed leaves crackles round the horizon in jagged arcs, re-drawn 14 times a second;
  //    an evaporating hole is all arcs.
  float charge = max(vCharge, hot > 0.0 ? 1.0 : 0.0) * strength;
  if (charge > 0.01) {
    float phi = atan(q.y, q.x);
    float tick = floor(uTime * 14.0);
    float ra = 0.92 + 0.42 * vxNoise1(phi * 3.0 + tick * 7.3 + seed * 40.0);
    float gate = step(0.5, vxNoise1(phi * 1.3 + tick * 3.1 + seed * 11.0));
    float arc = exp(-pow((r - ra) / 0.04, 2.0)) * gate * charge;
    vec3 arcColor = mix(vec3(1.0, 0.95, 0.63), ${HAWKING_BLUE}, smoothstep(0.0, 0.5, hot));
    rgb += arcColor * arc * (1.4 + lum * 0.2);
    a += arc * 0.5 * (1.0 - a);
  }
  // 5. §109: the glow of the evaporation, in world units: it grows as the hole shrinks.
  if (hot > 0.0) {
    float rw = length(vWorld);
    float halo = exp(-rw * rw / (0.35 + 1.6 * hot)) * (0.25 * hot + 1.9 * pow(hot, 5.0));
    rgb += mix(vec3(1.0, 0.9, 0.75), ${HAWKING_BLUE}, smoothstep(0.1, 0.6, hot)) * halo * (1.0 - smoothstep(0.85, 1.0, rn));
    a += min(1.0, halo) * 0.4 * (1.0 - a);
  }
  if (a < 0.004 && max(rgb.r, max(rgb.g, rgb.b)) < 0.004) discard;
  gl_FragColor = vec4(rgb, a);
  ${FOG_PREMULTIPLIED}
}
`;

const DISK_VERTEX = /* glsl */ `
attribute vec4 aCentre;
attribute vec4 aParams;
varying vec3 vRel;        // offset from the centre in hole units (the disk is flat: y = 0)
varying vec4 vCentre;     // x, y, z, size
varying vec4 vParams;
#include <fog_pars_vertex>
void main() {
  float size = max(aCentre.w, 0.02);
  vRel = position;
  vCentre = vec4(aCentre.xyz, size);
  vParams = aParams;
  vec4 mvPosition = viewMatrix * vec4(aCentre.xyz + position * size, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

const DISK_FRAGMENT = /* glsl */ `
uniform float uPhase;
varying vec3 vRel;
varying vec4 vCentre;
varying vec4 vParams;
#include <fog_pars_fragment>
${PATTERN}
void main() {
  float seed = vParams.x;
  float s = vParams.y;
  float phase = vParams.w;
  // §109: the light of an evaporating hole blows its disk away.
  float strength = vParams.z * (phase > 3.5 ? 1.0 - smoothstep(0.05, 0.6, s) : 1.0);
  // The disk spins up out of the implosion: it grows outward from the core over its last 45 %.
  float grow = phase > 2.5 ? 1.0 : smoothstep(0.55, 1.0, s);
  float ru = length(vRel.xz);                      // θ from WORLD coordinates, exactly as pullAt measures it
  float reach = mix(0.6, 3.5, grow);
  if (grow <= 0.0 || ru > reach) discard;
  float th = atan(vRel.z, vRel.x);
  float fade = (1.0 - smoothstep(2.5, 3.4, ru)) * (1.0 - smoothstep(reach - 0.5, reach, ru)) * smoothstep(0.5, 0.56, ru);
  vec2 d = vxDisk(ru, th, seed, uPhase) * fade;    // the BLACK vortex: it darkens what is behind it …
  vec3 glow = vxGlow(1.0 - smoothstep(0.55, 2.4, ru));
  // … and only its lanes emit light, opaque enough that the world behind never tints them.
  gl_FragColor = vec4(glow * d.y * 1.35 * strength, max(d.x, d.y * 0.95) * strength);   // premultiplied (it glows)
  // The far half, behind the shadow's plane, is hidden by the shadow (drawn before, so it must be undone here).
  vec3 fwd = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
  vec3 toP = vCentre.xyz + vRel * vCentre.w - cameraPosition;
  float depthP = dot(toP, fwd);
  float depthC = dot(vCentre.xyz - cameraPosition, fwd);
  float behind = smoothstep(-0.15, 0.15, (depthP - depthC) / vCentre.w); // eased across the plane: no hard cut through the shadow
  if (behind > 0.0 && depthP > 1e-4) {
    float rb = length(cameraPosition + toP * (depthC / depthP) - vCentre.xyz) / vCentre.w;
    float vis = phase > 2.5 ? 1.0 : smoothstep(0.72, 1.0, s);
    gl_FragColor *= 1.0 - behind * (1.0 - smoothstep(0.7, 0.86, rb)) * vis;
  }
  if (gl_FragColor.a < 0.01) discard;
  ${FOG_PREMULTIPLIED}
}
`;

const SHELL_VERTEX = /* glsl */ `
attribute vec4 aCentre;
attribute vec4 aParams;
varying vec3 vNormal;
varying vec3 vView;
varying vec4 vParams;
#include <fog_pars_vertex>
float shellRadius(float phase, float s) {
  if (phase < 0.5) return 0.08 + 0.52 * s * s;          // ARM: the pinprick in the lens swells to white-hot
  // FLASH (§109): the fireball, a point blast — Sedov–Taylor, R ∝ t^(2/5) (holeField.blastRadius), never under the charge
  if (phase < 1.5) return max(0.9, ${FIREBALL_R.toFixed(1)} * pow(s, 0.4));
  return ${FIREBALL_R.toFixed(1)} + (0.3 - ${FIREBALL_R.toFixed(1)}) * s * s * s;   // IMPLODE: it falls back in, ease-in-cubic
}
void main() {
  float rad = shellRadius(aParams.w, aParams.y);
  // The arming glow sits on the charge's top face, where its lens holds the pinprick; the rest at the centre.
  vec3 world = aCentre.xyz + vec3(0.0, aParams.w < 0.5 ? 0.5 : 0.0, 0.0) + position * rad;
  vNormal = normalize(position);
  vView = cameraPosition - world;
  vParams = aParams;
  vec4 mvPosition = viewMatrix * vec4(world, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

const SHELL_FRAGMENT = /* glsl */ `
uniform float uTime;
varying vec3 vNormal;
varying vec3 vView;
varying vec4 vParams;
#include <fog_pars_fragment>
void main() {
  float seed = vParams.x;
  float s = vParams.y;
  float strength = vParams.z;
  float phase = vParams.w;
  float facing = abs(dot(normalize(vNormal), normalize(vView)));
  float fres = 1.0 - facing;
  vec3 color;
  float I;
  if (phase < 0.5) {
    float twinkle = 0.82 + 0.18 * sin(uTime * 47.0 + seed * 40.0) * sin(uTime * 13.0 + seed * 9.0);
    I = (0.6 + 1.4 * s * s) * pow(facing, 1.2) * twinkle;
    color = mix(${ARM_WARM}, vec3(1.0), s);
  } else if (phase < 1.5) {
    // §109: the fireball — white-hot at its heart, yellow, then orange at the limb as it cools, mottled like flame.
    float k = 1.0 - s;
    vec3 n = normalize(vNormal);
    float mottle = sin(n.x * 9.0 + uTime * 3.1 + seed * 20.0) * sin(n.y * 8.0 - uTime * 2.3) * sin(n.z * 10.0 + uTime * 2.7);
    I = (0.5 + 2.6 * pow(k, 1.3)) * pow(facing, 1.6) * (0.85 + 0.3 * mottle);
    color = mix(mix(${DISK_ORANGE}, ${FIRE_YELLOW}, pow(facing, 1.5)), vec3(1.0, 0.98, 0.94), clamp(pow(facing, 3.0) * (0.4 + 1.2 * k), 0.0, 1.0));
    color = mix(color, ${SHELL_RED}, smoothstep(0.55, 1.0, s) * (1.0 - facing));
  } else {
    // A rim of light just inside the limb, fading to nothing at the limb itself (no faceted outline).
    I = (0.08 + 1.5 * pow(fres, 2.5)) * smoothstep(0.0, 0.22, facing) * (0.5 + 0.5 * s);
    color = mix(vec3(1.0), ${SHELL_RED}, smoothstep(0.0, 0.8, s));
  }
  // Premultiplied: the light adds, and the deep-red shell also covers part of what is behind it (red light merely added
  // to a blue sky reads pink). The white arming glow and flash stay nearly additive.
  // The fireball is solid light at first (it hides what is behind it) and thins as it cools.
  float cover = phase > 1.5 ? 0.75 * smoothstep(0.2, 0.9, s) : (phase > 0.5 ? 0.95 - 0.5 * s : 0.1);
  gl_FragColor = vec4(color * I * strength, min(1.0, I) * cover * strength);
  ${FOG_PREMULTIPLIED}
}
`;

/**
 * @typedef {Object} VortexRenderer
 * @property {(views: VortexView[], t: number, eye?: ArrayLike<number>) => void} sync   draw these views (nearest
 *   first, blackHoles.vortexViews); t is the effect clock in seconds (uTime; uPhase advances by its change)
 * @property {(webgl: *, camera: THREE.Camera) => Promise<void>} prewarm  compile the four programs now
 * @property {() => number} count       views drawn by the last sync
 * @property {() => void} dispose
 * @property {THREE.Group} group        the four meshes (tests, diagnostics)
 */

/**
 * @typedef {Object} Layer  one InstancedMesh and its per-instance attributes, regrown by doubling
 * @property {string} name
 * @property {THREE.BufferGeometry} base   the shared shape
 * @property {THREE.Material} material
 * @property {[string, number][]} attrs     per-instance attributes: name, item size
 * @property {number} renderOrder
 * @property {number} cap
 * @property {THREE.InstancedMesh} mesh
 * @property {Record<string, THREE.InstancedBufferAttribute>} buffers
 */

/**
 * @param {THREE.Scene} scene
 * @returns {VortexRenderer}
 */
export function createVortexRenderer(scene) {
  const group = new THREE.Group();
  group.name = 'vortices';
  scene.add(group);
  const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uPhase: { value: 0 }, uTime: { value: 0 } }]);
  const premultiplied = {
    transparent: true,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    premultipliedAlpha: true,
    fog: true,
  };

  const coreGeo = new THREE.SphereGeometry(1, 24, 16);
  const billboardGeo = new THREE.PlaneGeometry(VORTEX_BILLBOARD, VORTEX_BILLBOARD);
  const diskGeo = new THREE.RingGeometry(DISK_INNER_R, DISK_OUTER_R, 96, 1);
  diskGeo.rotateX(-Math.PI / 2); // flat; θ is taken from world x, z in the shader (RingGeometry's local +y → world −z)
  // CONTRACT-ISSUE: §2.4.4 says IcosahedronGeometry(1, 2); at the shell's 3.2-unit start its silhouette shows facets up
  // close, so detail 3 (1280 triangles; at most 16 shells are drawn).
  const shellGeo = new THREE.IcosahedronGeometry(1, 3);

  const coreMat = new THREE.MeshBasicMaterial({ color: 0x000000, fog: true });
  const billboardMat = new THREE.ShaderMaterial({
    uniforms, vertexShader: BILLBOARD_VERTEX, fragmentShader: BILLBOARD_FRAGMENT, ...premultiplied, depthWrite: false,
  });
  const diskMat = new THREE.ShaderMaterial({
    uniforms, vertexShader: DISK_VERTEX, fragmentShader: DISK_FRAGMENT, ...premultiplied,
    depthWrite: false, side: THREE.DoubleSide,
  });
  diskMat.forceSinglePass = true; // one draw call (three draws a transparent DoubleSide material in two passes)
  // CONTRACT-ISSUE: §2.4.4 says additive blending; premultiplied (light added, plus a little cover as it reddens) keeps
  // the late shell deep red over a blue sky instead of pink. Early in ARM and FLASH it is nearly additive.
  const shellMat = new THREE.ShaderMaterial({
    uniforms, vertexShader: SHELL_VERTEX, fragmentShader: SHELL_FRAGMENT, ...premultiplied, depthWrite: false,
    side: THREE.DoubleSide, // §109: the fireball reaches 10 m, so the eye is often inside it
  });
  shellMat.forceSinglePass = true;

  /** Meshes that still owe their hidden warm-up draw (prewarm). */
  const warming = new Set();
  /** @type {Layer[]} in draw order: core (opaque), billboard, disk (its near half over the shadow), shell */
  const layers = [
    makeLayer('vortex-core', coreGeo, coreMat, [], 0),
    makeLayer('vortex-billboard', billboardGeo, billboardMat, [['aCentre', 4], ['aParams', 4], ['aFull', 1], ['aCharge', 1]], 2),
    makeLayer('vortex-disk', diskGeo, diskMat, [['aCentre', 4], ['aParams', 4]], 2),
    makeLayer('vortex-shell', shellGeo, shellMat, [['aCentre', 4], ['aParams', 4]], 2),
  ];
  const [core, billboard, disk, shell] = layers;

  /** @returns {Layer} */
  function makeLayer(name, base, material, attrs, renderOrder) {
    /** @type {Layer} */
    const layer = { name, base, material, attrs, renderOrder, cap: 0, mesh: /** @type {*} */ (null), buffers: {} };
    grow(layer, INITIAL_CAPACITY);
    return layer;
  }

  /**
   * Give `layer` room for `need` instances (doubling from INITIAL_CAPACITY, at most MAX_CAPACITY). The mesh itself is
   * kept and given a bigger geometry and instance matrix: three draws equal-depth transparent objects in creation (id)
   * order, so a new mesh would change the billboard → disk → shell order that the disk's far-half mask relies on.
   */
  function grow(layer, need) {
    let cap = Math.max(layer.cap, INITIAL_CAPACITY);
    while (cap < need && cap < MAX_CAPACITY) cap *= 2;
    cap = Math.min(cap, MAX_CAPACITY);
    if (cap === layer.cap) return;
    const geometry = layer.base.clone();
    layer.buffers = {};
    for (const [attr, size] of layer.attrs) {
      const buf = new THREE.InstancedBufferAttribute(new Float32Array(cap * size), size);
      buf.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute(attr, buf);
      layer.buffers[attr] = buf;
    }
    let mesh = layer.mesh;
    if (mesh) {
      const oldGeometry = mesh.geometry;
      mesh.geometry = geometry;
      oldGeometry.dispose();
      mesh.dispose(); // frees the old instance-matrix buffer; three re-attaches its listener on the next draw
      mesh.instanceMatrix = new THREE.InstancedBufferAttribute(new Float32Array(cap * 16), 16);
    } else {
      mesh = new THREE.InstancedMesh(geometry, layer.material, cap);
      mesh.name = layer.name;
      mesh.frustumCulled = false; // placed by aCentre (and moving): three's bounds would be wrong
      mesh.renderOrder = layer.renderOrder;
      mesh.count = 0;
      mesh.visible = false;
      mesh.userData.n = 0;
      const self = mesh;
      mesh.onAfterRender = () => {
        if (!warming.delete(self)) return;
        if (self.userData.n === 0) {
          self.count = 0;
          self.visible = false;
        }
      };
      group.add(mesh);
      layer.mesh = mesh;
    }
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    layer.cap = cap;
  }

  const m4 = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scl = new THREE.Vector3();
  let drawn = 0;
  let lastT = NaN;
  let phase = 0;
  let spin = 0;

  /** The core's pop-in when a vortex forms (an ease-out-back over the 0.25 s flare); 0 before VORTEX. */
  function corePop(v) {
    if (v.phase === 4) return 1; // EVAPORATE: the core is there, shrinking with the hole's size
    if (v.phase !== 3) return 0;
    const s = Math.min(1, Math.max(0, v.s));
    const c = 1.70158;
    const k = s - 1;
    return 1 + (c + 1) * k * k * k + c * k * k;
  }

  /** Write one view's centre and params into a layer's attributes at slot i. */
  function put(layer, i, v) {
    const c = layer.buffers.aCentre.array;
    c[i * 4] = v.cx;
    c[i * 4 + 1] = v.cy;
    c[i * 4 + 2] = v.cz;
    c[i * 4 + 3] = v.size > 0 ? v.size : 1;
    const p = layer.buffers.aParams.array;
    // §109: the arms turn (the seed is their angle, in turns); a shock ring's seed is its kind and stays as it is
    p[i * 4] = v.phase === 5 ? v.seed : (((v.seed - spin) % 1) + 1) % 1;
    p[i * 4 + 1] = v.s;
    p[i * 4 + 2] = v.strength;
    p[i * 4 + 3] = v.phase;
  }

  function finish(layer, n) {
    const mesh = layer.mesh;
    mesh.userData.n = n;
    if (warming.has(mesh)) {
      if (n === 0) return; // still owes its hidden warm-up draw
      warming.delete(mesh);
    }
    mesh.count = n;
    mesh.visible = n > 0;
    if (n === 0) return;
    if (layer === core) mesh.instanceMatrix.needsUpdate = true;
    for (const buf of Object.values(layer.buffers)) {
      buf.needsUpdate = true;
      buf.clearUpdateRanges();
      buf.addUpdateRange(0, n * buf.itemSize);
    }
  }

  /**
   * @param {VortexView[]} views
   * @param {number} t
   * @param {ArrayLike<number>} [_eye] unused: the shaders read the camera
   */
  function sync(views, t, _eye) {
    const list = Array.isArray(views) ? views : [];
    const n = Math.min(list.length, MAX_CAPACITY);
    let full = 0;
    let shells = 0;
    let on = n === 0;
    for (let i = 0; i < n; i++) {
      const v = list[i];
      if (v.strength > 0.5) on = true;
      if (!v.full || v.phase === 5) continue;
      if (v.phase >= 2) full++; // the disk shows from the implosion on
      if (v.phase < 3) shells++;
    }
    if (n > core.cap) grow(core, n);
    if (n > billboard.cap) grow(billboard, n);
    if (full > disk.cap) grow(disk, full);
    if (shells > shell.cap) grow(shell, shells);
    // uPhase advances by the clock's change, a tenth as fast while black holes are switched off (vortexMath.flowPhase).
    const dt = Number.isFinite(t) && Number.isFinite(lastT) ? Math.min(0.25, Math.max(0, t - lastT)) : 0;
    lastT = Number.isFinite(t) ? t : lastT;
    phase = (phase + flowPhase(dt, on)) % TAU;
    spin = (spin + dt * DISK_SPIN_HZ * (on ? 1 : 0.1)) % 1;
    uniforms.uPhase.value = phase;
    uniforms.uTime.value = Number.isFinite(t) ? t % 3600 : 0;
    let nd = 0;
    let ns = 0;
    quat.identity();
    const aFull = billboard.buffers.aFull.array;
    const aCharge = billboard.buffers.aCharge.array;
    for (let i = 0; i < n; i++) {
      const v = list[i];
      const r = VORTEX_SHADOW_R * corePop(v) * (v.size > 0 ? v.size : 1);
      pos.set(v.cx, v.cy, v.cz);
      scl.set(r, r, r);
      m4.compose(pos, quat, scl);
      core.mesh.setMatrixAt(i, m4);
      put(billboard, i, v);
      aFull[i] = v.full ? 1 : 0;
      aCharge[i] = v.charge > 0 ? Math.min(1, v.charge) : 0;
      if (v.full && v.phase >= 2 && v.phase <= 4 && nd < disk.cap) put(disk, nd++, v);
      if (v.full && v.phase < 3 && ns < shell.cap) put(shell, ns++, v);
    }
    finish(core, n);
    finish(billboard, n);
    finish(disk, nd);
    finish(shell, ns);
    drawn = n;
  }

  /**
   * Compile the four programs while the game loads (after every light exists, CONTRACTS §32.2), and draw one hidden
   * instance of each in the next rendered frame (some drivers only finish a program on its first draw): a core speck
   * far below the world and zero-strength instances the shaders discard. sync keeps them until each mesh has been
   * drawn once or has instances of its own. Never throws.
   * @param {*} webgl a THREE.WebGLRenderer (anything without compile/compileAsync only gets the warm-up draw)
   * @param {THREE.Camera} camera
   * @returns {Promise<void>}
   */
  function prewarm(webgl, camera) {
    for (const layer of layers) {
      const mesh = layer.mesh;
      if (mesh.userData.n > 0) continue;
      if (layer === core) {
        mesh.setMatrixAt(0, WARM_MATRIX);
        mesh.instanceMatrix.needsUpdate = true;
      } else {
        put(layer, 0, { cx: 0, cy: -1e4, cz: 0, seed: 0, s: 0, strength: 0, phase: 0, size: 1 });
        for (const buf of Object.values(layer.buffers)) buf.needsUpdate = true;
      }
      mesh.count = 1;
      mesh.visible = true;
      warming.add(mesh);
    }
    const meshes = layers.map((l) => l.mesh);
    try {
      if (webgl && typeof webgl.compileAsync === 'function') {
        return Promise.all(meshes.map((m) => webgl.compileAsync(m, camera, scene))).then(() => {}, () => {});
      }
      if (webgl && typeof webgl.compile === 'function') for (const m of meshes) webgl.compile(m, camera, scene);
    } catch {
      // A failed compile only brings back the one-off compile on first use.
    }
    return Promise.resolve();
  }

  function dispose() {
    warming.clear();
    scene.remove(group);
    for (const layer of layers) {
      group.remove(layer.mesh);
      layer.mesh.geometry.dispose();
      layer.mesh.dispose();
      layer.base.dispose();
      layer.material.dispose();
    }
    drawn = 0;
  }

  return { sync, prewarm, count: () => drawn, dispose, group };
}
