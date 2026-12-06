// Caelancraft — the clouds (three). See src/CONTRACTS.md §108.2.
//
// One flat sheet CLOUD_HEIGHT up, a disc that follows the camera, painted by a shader: puffy clouds from four octaves of
// value noise over the WORLD's (x, z), in chunky CLOUD_CELL-m squares like the blocks' own pixels. They drift with the
// wind (the renderer hands it over every frame), thicken with the overcast until the sky is covered, take the colour of
// the sun (white at noon, amber at dusk, slate at night), are brighter on the side toward the light, and thin out into
// the horizon. The sheet is a real thing in the world: hills hide it, and it slides overhead as the player walks.
import * as THREE from 'three';

/** The sheet's height (world y): well above WORLD_HEIGHT 128. */
export const CLOUD_HEIGHT = 196;
/** The sheet's radius (m) round the camera; the clouds have faded out before it. */
export const CLOUD_RADIUS = 940;
/** The clouds' squares (m). */
export const CLOUD_CELL = 6;
/** One noise period of the biggest puffs (m). */
export const CLOUD_SCALE = 150;
/** The share of the sky the clouds cover in fair weather and under a full overcast (the noise threshold's complement). */
export const CLOUD_COVER_FAIR = 0.42;
export const CLOUD_COVER_OVERCAST = 0.9;
/** The clouds drift at this many times the wind's speed on the ground, and never slower than CLOUD_MIN_DRIFT m/s. */
export const CLOUD_WIND_FACTOR = 2.5;
export const CLOUD_MIN_DRIFT = 1.2;
/** Drawn in the transparent pass before everything else in it (the water is 1, the rain and the smoke 0). */
export const CLOUD_RENDER_ORDER = -1;

export const CLOUD_VERTEX_SHADER = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 wp = modelMatrix * vec4( position, 1.0 );
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const CLOUD_FRAGMENT_SHADER = /* glsl */ `
uniform vec2 uDrift;
uniform float uCover;
uniform vec3 uLit;
uniform vec3 uShade;
uniform vec3 uHaze;
uniform vec2 uLightXZ;
uniform float uOpacity;
varying vec3 vWorld;
float cHash( vec2 p ) {
  p = fract( p * vec2( 0.1031, 0.1030 ) );
  p += dot( p, p.yx + 33.33 );
  return fract( ( p.x + p.y ) * p.x );
}
float cNoise( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( cHash( i ), cHash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( cHash( i + vec2( 0.0, 1.0 ) ), cHash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
}
float cFbm( vec2 p ) {
  float a = 0.5;
  float s = 0.0;
  for ( int i = 0; i < 4; i ++ ) {
    s += a * cNoise( p );
    p = p * 2.03 + vec2( 17.1, 9.7 );
    a *= 0.5;
  }
  return s / 0.9375;
}
void main() {
  vec2 cell = ( floor( ( vWorld.xz + uDrift ) / ${CLOUD_CELL.toFixed(1)} ) + 0.5 ) * ${CLOUD_CELL.toFixed(1)};
  vec2 p = cell / ${CLOUD_SCALE.toFixed(1)};
  float n = cFbm( p );
  float edge = 1.0 - uCover;
  float body = smoothstep( edge, edge + 0.07, n );
  if ( body <= 0.0 ) discard;
  // thicker toward a cloud's middle, and brighter on the side the light comes from
  float thick = smoothstep( edge, edge + 0.32, n );
  float toward = cFbm( p + uLightXZ * 0.09 );
  float lit = clamp( 0.62 + ( n - toward ) * 3.2 - thick * 0.3, 0.0, 1.0 );
  lit = floor( lit * 4.0 + 0.5 ) / 4.0;
  vec3 col = mix( uShade, uLit, lit );
  // into the distance: thinner, and the colour of the horizon
  float dist = distance( vWorld.xz, cameraPosition.xz ) / ${CLOUD_RADIUS.toFixed(1)};
  float far = smoothstep( 0.3, 0.92, dist );
  col = mix( col, uHaze, far * 0.75 );
  float alpha = body * ( 0.86 + 0.12 * thick ) * ( 1.0 - far ) * uOpacity;
  gl_FragColor = vec4( col, alpha );
  #include <colorspace_fragment>
}
`;

/**
 * How much of the sky the clouds cover under `overcast` 0..1.
 * @param {number} overcast
 * @returns {number}
 */
export function cloudCover(overcast) {
  const o = Math.min(1, Math.max(0, Number.isFinite(overcast) ? overcast : 0));
  return CLOUD_COVER_FAIR + (CLOUD_COVER_OVERCAST - CLOUD_COVER_FAIR) * o;
}

/**
 * The clouds' two colours and the haze they fade into (sRGB triples 0..1) from a sky: lit by the sun's (or the moon's)
 * colour, as bright as the day is; shaded toward the sky's own blue-grey; greyer under an overcast.
 * @param {{ sunColor: ReadonlyArray<number>, zenithColor: ReadonlyArray<number>, horizonColor: ReadonlyArray<number>, daylight?: number, overcast?: number }} sky
 * @returns {{ lit: number[], shade: number[], haze: number[] }}
 */
export function cloudColors(sky) {
  const day = Math.min(1, Math.max(0, sky.daylight ?? 1));
  const o = Math.min(1, Math.max(0, sky.overcast ?? 0));
  const bright = 0.2 + 0.8 * day;
  const lit = [0, 0, 0];
  const shade = [0, 0, 0];
  const haze = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    const sky2 = (sky.zenithColor[i] + sky.horizonColor[i]) / 2;
    const white = (0.35 + 0.65 * sky.sunColor[i]) * bright;
    lit[i] = Math.min(1, white * (1 - 0.3 * o) + sky.horizonColor[i] * 0.12);
    shade[i] = Math.min(1, (sky2 * 0.55 + white * 0.3) * (1 - 0.25 * o));
    haze[i] = sky.horizonColor[i];
  }
  return { lit, shade, haze };
}

/**
 * @typedef {Object} CloudRenderer
 * @property {THREE.Mesh} mesh
 * @property {(sky: *, lightDir: ReadonlyArray<number>) => void} setSky
 * @property {(dt: number, wind: { x: number, z: number, speed: number }|null) => void} drift
 * @property {(x: number, z: number) => void} follow
 * @property {() => void} dispose
 */

/**
 * @param {THREE.Scene} scene
 * @returns {CloudRenderer}
 */
export function createCloudRenderer(scene) {
  const geometry = new THREE.CircleGeometry(CLOUD_RADIUS, 48);
  geometry.rotateX(-Math.PI / 2);
  const uniforms = {
    uDrift: { value: new THREE.Vector2(0, 0) },
    uCover: { value: CLOUD_COVER_FAIR },
    uLit: { value: new THREE.Color(1, 1, 1) },
    uShade: { value: new THREE.Color(0.7, 0.78, 0.9) },
    uHaze: { value: new THREE.Color(0.75, 0.86, 1) },
    uLightXZ: { value: new THREE.Vector2(0, 1) },
    uOpacity: { value: 1 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: CLOUD_VERTEX_SHADER,
    fragmentShader: CLOUD_FRAGMENT_SHADER,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    fog: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(0, CLOUD_HEIGHT, 0);
  mesh.renderOrder = CLOUD_RENDER_ORDER;
  mesh.frustumCulled = false;
  mesh.name = 'clouds';
  scene.add(mesh);

  return {
    mesh,

    setSky(sky, lightDir) {
      const c = cloudColors(sky);
      uniforms.uLit.value.setRGB(c.lit[0], c.lit[1], c.lit[2], THREE.SRGBColorSpace);
      uniforms.uShade.value.setRGB(c.shade[0], c.shade[1], c.shade[2], THREE.SRGBColorSpace);
      uniforms.uHaze.value.setRGB(c.haze[0], c.haze[1], c.haze[2], THREE.SRGBColorSpace);
      uniforms.uCover.value = cloudCover(sky.overcast ?? 0);
      const l = Math.hypot(lightDir[0], lightDir[2]);
      if (l > 1e-4) uniforms.uLightXZ.value.set(lightDir[0] / l, lightDir[2] / l);
    },

    drift(dt, wind) {
      if (!(dt > 0) || !Number.isFinite(dt)) return;
      const step = Math.min(dt, 0.25);
      const speed = Math.max(CLOUD_MIN_DRIFT, wind ? wind.speed * CLOUD_WIND_FACTOR : 0);
      const wx = wind ? wind.x : 0.8;
      const wz = wind ? wind.z : 0.6;
      // the pattern is looked up at (world + drift): to move the clouds WITH the wind the lookup goes against it
      const d = uniforms.uDrift.value;
      d.x = (d.x - wx * speed * step) % 60000;
      d.y = (d.y - wz * speed * step) % 60000;
    },

    follow(x, z) {
      mesh.position.x = x;
      mesh.position.z = z;
    },

    dispose() {
      scene.remove(mesh);
      geometry.dispose();
      material.dispose();
    },
  };
}
