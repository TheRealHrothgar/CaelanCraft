// Caelancraft — the water's surface (three). See src/CONTRACTS.md §108.3.
//
// A patch of the chunks' translucent material (the water layer), on top of lightShader.applyChunkLight: the top of the
// water moves. WAVES: three slow swells cross the WORLD's (x, z) and lift and drop the surface itself (every water vertex
// that is not at a whole height moves by the swell at its place, so tops and sides stay joined), higher in a wind;
// their crests are a little brighter, their troughs darker, and they tilt the surface for the light. RIPPLES: Two layers of value noise slide across the WORLD's (x, z) in WATER_PIXEL-m squares (the texture's own
// pixels), brightening and darkening the surface a little; the same ripples tilt the surface, so the sun (or the moon)
// glints off it toward the eye, and seen at a low angle the water takes the colour of the sky and hides what is under
// it. Under a roof (no sky light) there is no glint and no sky to mirror; the sides of water are left as they were.
import * as THREE from 'three';

/** The waves' height (m, crest above the still surface) in a calm and in a full wind; it follows the wind over WAVE_EASE_S. */
export const WAVE_CALM = 0.05;
export const WAVE_WINDY = 0.11;
export const WAVE_EASE_S = 8;
/** The three swells: [direction x, direction z, wavelength m, radians a second, share of the height]. */
export const WAVE_SWELLS = Object.freeze([
  Object.freeze([0.8, 0.6, 9.0, 0.9, 0.5]),
  Object.freeze([-0.39, 0.92, 5.3, 1.3, 0.3]),
  Object.freeze([0.95, -0.31, 3.1, 1.9, 0.2]),
]);
/** A water vertex this far (m) above a whole height moves with the whole wave; lower ones in proportion, none at 0. */
export const WAVE_FULL_AT = 0.45;
/** Crests are this much brighter and troughs this much darker. */
export const WAVE_SHADE = 0.2;
/** Foam: on crests above this share of the waves' height, up to this much white (in a full wind; a fifth of it in a calm). */
export const WAVE_FOAM_FROM = 0.42;
export const WAVE_FOAM = 0.6;

/**
 * The waves at world (x, z) and time t, for a height of 1: [height −1..1, d/dx, d/dz] (the GLSL below, in JS: tests,
 * and anything that wants to float on them).
 * @param {number} x @param {number} z @param {number} t
 * @returns {[number, number, number]}
 */
export function waveAt(x, z, t) {
  let h = 0, dx = 0, dz = 0;
  for (const [ax, az, len, speed, share] of WAVE_SWELLS) {
    const k = (2 * Math.PI) / len;
    const ph = (x * ax + z * az) * k + t * speed;
    h += share * Math.sin(ph);
    const c = share * k * Math.cos(ph);
    dx += c * ax;
    dz += c * az;
  }
  return [h, dx, dz];
}

/**
 * The waves' height (m) for a wind of `strength` 0..1.
 * @param {number} strength
 * @returns {number}
 */
export function waveHeight(strength) {
  const s = Math.min(1, Math.max(0, Number.isFinite(strength) ? strength : 0));
  return WAVE_CALM + (WAVE_WINDY - WAVE_CALM) * s;
}

/** GLSL of waveAt: `vec3 caelWave( vec2 p )` = (height, d/dx, d/dz) for a height of 1; needs `caelWaterTime`. */
export const WAVE_GLSL = /* glsl */ `
vec3 caelWave( vec2 p ) {
	vec3 w = vec3( 0.0 );
${WAVE_SWELLS.map(([ax, az, len, speed, share]) => {
    const k = (2 * Math.PI) / len;
    return `	{ float ph = dot( p, vec2( ${ax.toFixed(4)}, ${az.toFixed(4)} ) ) * ${k.toFixed(5)} + caelWaterTime * ${speed.toFixed(3)}; w += vec3( ${share.toFixed(3)} * sin( ph ), ${(share * k).toFixed(5)} * cos( ph ) * vec2( ${ax.toFixed(4)}, ${az.toFixed(4)} ) ); }`;
  }).join('\n')}
	return w;
}
`;

/** Vertex declarations, and the move itself (after begin_vertex). */
export const WATER_VERTEX_PARS = /* glsl */ `
uniform float caelWaterTime;
uniform float caelWaterWave;
varying vec3 vCaelWorld;
varying float vCaelUp;
varying float vCaelWave;
${WAVE_GLSL}
`;
export const WATER_VERTEX_MAIN = /* glsl */ `
vCaelWorld = ( modelMatrix * vec4( position, 1.0 ) ).xyz;
vCaelUp = normal.y;
vCaelWave = clamp( fract( position.y ) / ${WAVE_FULL_AT.toFixed(2)}, 0.0, 1.0 );
{
	float caelLift = caelWaterWave * vCaelWave * caelWave( vCaelWorld.xz ).x;
	transformed.y += caelLift;
	vCaelWorld.y += caelLift;
}
`;

/** The ripples' squares (m): a texture pixel of a 32-px tile. */
export const WATER_PIXEL = 1 / 16;
/** How far the ripples brighten / darken the surface (± this share). */
export const WATER_RIPPLE = 0.1;
/** The most of the sky's colour the surface takes at a grazing angle, and the opacity it gains there. */
export const WATER_SKY_MIX = 0.55;
export const WATER_SKY_OPACITY = 0.5;
/** The sparkles on the ripples fade out between these distances from the eye (m). */
export const WATER_SPARKLE_NEAR = 14;
export const WATER_SPARKLE_FAR = 48;

/** @typedef {{ caelWaterTime: { value: number }, caelWaterWave: { value: number }, caelWaterLight: { value: THREE.Vector3 }, caelWaterGlint: { value: THREE.Color }, caelWaterSky: { value: THREE.Color }, caelWaterFoam: { value: THREE.Color } }} WaterUniforms */

export const WATER_FRAGMENT_PARS = /* glsl */ `
uniform float caelWaterTime;
uniform float caelWaterWave;
uniform vec3 caelWaterLight;
uniform vec3 caelWaterGlint;
uniform vec3 caelWaterSky;
uniform vec3 caelWaterFoam;
varying vec3 vCaelWorld;
varying float vCaelUp;
varying float vCaelWave;
${WAVE_GLSL}
float caelWHash( vec2 p ) {
	p = fract( p * vec2( 0.1031, 0.1030 ) );
	p += dot( p, p.yx + 33.33 );
	return fract( ( p.x + p.y ) * p.x );
}
float caelWNoise( vec2 p ) {
	vec2 i = floor( p );
	vec2 f = fract( p );
	f = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( caelWHash( i ), caelWHash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( caelWHash( i + vec2( 0.0, 1.0 ) ), caelWHash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
}
float caelRipple( vec2 p ) {
	float t = caelWaterTime;
	return 0.6 * caelWNoise( p * 0.85 + vec2( t * 0.32, t * 0.21 ) ) + 0.4 * caelWNoise( p * 2.1 + vec2( - t * 0.27, t * 0.38 ) );
}
`;

/** Just before three writes the colour out (opaque_fragment): `outgoingLight`, `diffuseColor.a` and `caelSky` are in scope. */
export const WATER_FRAGMENT_MAIN = /* glsl */ `
if ( vCaelUp > 0.5 ) {
	vec2 caelWp = floor( vCaelWorld.xz * ${(1 / WATER_PIXEL).toFixed(1)} ) * ${WATER_PIXEL.toFixed(4)};
	float caelR = caelRipple( caelWp );
	float caelRx = caelRipple( caelWp + vec2( 0.25, 0.0 ) );
	float caelRz = caelRipple( caelWp + vec2( 0.0, 0.25 ) );
	// the waves under the ripples: their slope tilts the surface, their crests are brighter, their troughs darker
	vec3 caelWw = caelWave( vCaelWorld.xz ) * vCaelWave;
	vec2 caelSlope = caelWw.yz * caelWaterWave * 2.0;
	vec3 caelWn = normalize( vec3( ( caelR - caelRx ) * 1.6 - caelSlope.x, 1.0, ( caelR - caelRz ) * 1.6 - caelSlope.y ) );
	vec3 caelWv = normalize( cameraPosition - vCaelWorld );
	outgoingLight *= 1.0 + ${WATER_RIPPLE.toFixed(3)} * ( caelR * 2.0 - 1.0 ) + ${WAVE_SHADE.toFixed(3)} * caelWw.x * caelWaterWave / ${WAVE_WINDY.toFixed(3)};
	// foam on the crests, broken up by the ripples, in the texture's own pixels
	float caelWind = clamp( ( caelWaterWave - ${WAVE_CALM.toFixed(3)} ) / ${(WAVE_WINDY - WAVE_CALM).toFixed(3)}, 0.0, 1.0 );
	float caelFoam = smoothstep( ${WAVE_FOAM_FROM.toFixed(2)}, ${(WAVE_FOAM_FROM + 0.3).toFixed(2)}, caelWw.x + ( caelR - 0.5 ) * 0.7 );
	caelFoam = floor( caelFoam * 3.0 + 0.5 ) / 3.0 * ${WAVE_FOAM.toFixed(2)} * ( 0.2 + 0.8 * caelWind );
	float caelFres = pow( 1.0 - clamp( dot( caelWv, caelWn ), 0.0, 1.0 ), 3.0 ) * caelSky;
	outgoingLight = mix( outgoingLight, caelWaterSky, caelFres * ${WATER_SKY_MIX.toFixed(3)} );
	diffuseColor.a = mix( diffuseColor.a, 1.0, caelFres * ${WATER_SKY_OPACITY.toFixed(3)} );
	outgoingLight = mix( outgoingLight, caelWaterFoam, caelFoam );
	diffuseColor.a = mix( diffuseColor.a, 1.0, caelFoam );
	// near the eye: sparkles on the ripples, a few steps of brightness; far off (where they would only be noise): the
	// light's long soft road across the flat water
	float caelNear = 1.0 - smoothstep( ${WATER_SPARKLE_NEAR.toFixed(1)}, ${WATER_SPARKLE_FAR.toFixed(1)}, distance( cameraPosition, vCaelWorld ) );
	float caelSpec = pow( max( dot( reflect( - caelWv, caelWn ), caelWaterLight ), 0.0 ), 90.0 );
	caelSpec = floor( caelSpec * 3.0 + 0.5 ) / 3.0 * caelNear * 0.8;
	caelSpec += 0.4 * pow( max( dot( reflect( - caelWv, vec3( 0.0, 1.0, 0.0 ) ), caelWaterLight ), 0.0 ), 28.0 ) * ( 0.75 + 0.5 * caelR );
	outgoingLight += caelWaterGlint * caelSpec * caelSky;
	diffuseColor.a = min( 1.0, diffuseColor.a + caelSpec * caelSky );
}
`;

/**
 * Patch the translucent chunk material (already patched by applyChunkLight; whatever onBeforeCompile it has runs first).
 * Returns the uniforms the renderer drives: the clock, the waves' height, the light's direction, the glint's colour, the
 * sky's colour.
 * @param {THREE.Material} material
 * @returns {WaterUniforms}
 */
export function applyWaterSurface(material) {
  /** @type {WaterUniforms} */
  const uniforms = {
    caelWaterTime: { value: 0 },
    caelWaterWave: { value: WAVE_CALM },
    caelWaterLight: { value: new THREE.Vector3(0, 1, 0) },
    caelWaterGlint: { value: new THREE.Color(0, 0, 0) },
    caelWaterSky: { value: new THREE.Color(0.75, 0.86, 1) },
    caelWaterFoam: { value: new THREE.Color(1, 1, 1) },
  };
  const before = material.onBeforeCompile;
  material.onBeforeCompile = (shader, webgl) => {
    before.call(material, shader, webgl);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${WATER_VERTEX_PARS}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${WATER_VERTEX_MAIN}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${WATER_FRAGMENT_PARS}`)
      .replace('#include <opaque_fragment>', `${WATER_FRAGMENT_MAIN}\n#include <opaque_fragment>`);
  };
  material.customProgramCacheKey = () => 'caelancraft-chunk-light-water';
  material.userData.caelWater = uniforms;
  return uniforms;
}
