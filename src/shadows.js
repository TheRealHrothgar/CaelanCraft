// Caelancraft — the sun's and the moon's cast shadows (three). See src/CONTRACTS.md §108.1.
//
// One shadow map for the renderer's DirectionalLight (the sun by day, the moon by night), an orthographic box
// SHADOW_RANGE m to each side of the camera. The chunks' opaque and cutout layers and every lit, solid figure cast into
// it; everything lit receives. The box moves with the camera in whole texels (snapShadowCentre), so a shadow's edge does
// not crawl as the player walks, and the map is drawn every SHADOW_EVERY-th frame. The shadows fade out as the light
// nears the horizon and under an overcast (shadowStrength): never a hard black bar across the land at dusk.
import * as THREE from 'three';
import { isLitMaterial, PLANT_MAP_UNIFORM } from './lightShader.js';

/** The shadow map's side (texels). */
export const SHADOW_MAP_SIZE = 2048;
/** The box reaches this far (m) to each side of the camera. */
export const SHADOW_RANGE = 56;
/** The light stands this far (m) from the box's centre; the box is twice as deep. */
export const SHADOW_LIGHT_DISTANCE = 180;
/** The map is drawn again every this many frames. */
export const SHADOW_EVERY = 2;
/** Figures new to the scene are found (and made to cast) every this many frames. */
export const SHADOW_SCAN_EVERY = 4;
/** The light's height (unit direction y) where its shadows begin and where they are at full strength. */
export const SHADOW_FADE_LOW = 0.04;
export const SHADOW_FADE_HIGH = 0.22;
/** A full overcast leaves this share of a shadow. */
export const SHADOW_OVERCAST_KEEPS = 0.25;
/** The darkest a shadow is (LightShadow.intensity at full strength): a little of the sun still reaches the ground. */
export const SHADOW_MAX = 0.9;

/**
 * How strong the shadows are, 0..SHADOW_MAX, for a light at height `lightY` (its unit direction's y) under `overcast`.
 * @param {number} lightY
 * @param {number} [overcast] 0..1
 * @returns {number}
 */
export function shadowStrength(lightY, overcast = 0) {
  if (!Number.isFinite(lightY)) return 0;
  const t = Math.min(1, Math.max(0, (lightY - SHADOW_FADE_LOW) / (SHADOW_FADE_HIGH - SHADOW_FADE_LOW)));
  const rise = t * t * (3 - 2 * t);
  const o = Math.min(1, Math.max(0, Number.isFinite(overcast) ? overcast : 0));
  return SHADOW_MAX * rise * (1 - (1 - SHADOW_OVERCAST_KEEPS) * o);
}

/**
 * The centre of the shadow box for a camera at (x, y, z): that point moved, across the light's direction `dir` (unit,
 * toward the light), onto the grid of the map's texels — `texel` m apart — so the map samples the same world points
 * frame after frame. Writes `out` [x, y, z] and returns it.
 * @param {number} x @param {number} y @param {number} z
 * @param {ReadonlyArray<number>} dir
 * @param {number} texel
 * @param {number[]} [out]
 * @returns {number[]}
 */
export function snapShadowCentre(x, y, z, dir, texel, out = [0, 0, 0]) {
  // the light's right and up (three's lookAt with up = +Y; +Z when the light is overhead)
  let ux = 0, uy = 1, uz = 0;
  if (Math.abs(dir[1]) > 0.999) { uy = 0; uz = 1; }
  // right = up × dir
  let rx = uy * dir[2] - uz * dir[1];
  let ry = uz * dir[0] - ux * dir[2];
  let rz = ux * dir[1] - uy * dir[0];
  const rl = Math.hypot(rx, ry, rz) || 1;
  rx /= rl; ry /= rl; rz /= rl;
  // up = dir × right
  const vx = dir[1] * rz - dir[2] * ry;
  const vy = dir[2] * rx - dir[0] * rz;
  const vz = dir[0] * ry - dir[1] * rx;
  const u = x * rx + y * ry + z * rz;
  const v = x * vx + y * vy + z * vz;
  const du = Math.round(u / texel) * texel - u;
  const dv = Math.round(v / texel) * texel - v;
  out[0] = x + rx * du + vx * dv;
  out[1] = y + ry * du + vy * dv;
  out[2] = z + rz * du + vz * dv;
  return out;
}

/**
 * The depth material of the chunks' cutout layer: the block atlas's alpha for the blocks, the plant atlas's for the
 * plants (lightShader.applyPlantAtlas's rule: a vertex whose u is past 1.5 is a plant's), so leaves and grass cast
 * their own outline and not their cards'.
 * @param {THREE.Texture} atlasTexture
 * @param {{ value: THREE.Texture|null }|null} plantUniform  `material.userData.caelPlantMap` of the cutout material
 * @returns {THREE.MeshDepthMaterial}
 */
export function createCutoutDepthMaterial(atlasTexture, plantUniform) {
  const m = new THREE.MeshDepthMaterial({ map: atlasTexture, alphaTest: 0.5, side: THREE.DoubleSide });
  const plants = plantUniform && plantUniform.value ? plantUniform : null;
  if (plants) {
    m.onBeforeCompile = (shader) => {
      shader.uniforms[PLANT_MAP_UNIFORM] = plants;
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\nuniform sampler2D ${PLANT_MAP_UNIFORM};`)
        .replace('#include <map_fragment>', /* glsl */ `
#ifdef USE_MAP
	vec4 caelBlockTexel = texture2D( map, vMapUv );
	vec4 caelPlantTexel = texture2D( ${PLANT_MAP_UNIFORM}, vMapUv - vec2( 2.0, 0.0 ) );
	diffuseColor *= vMapUv.x > 1.5 ? caelPlantTexel : caelBlockTexel;
#endif
`);
    };
    m.customProgramCacheKey = () => 'caelancraft-cutout-depth-plants';
  }
  return m;
}

/**
 * @typedef {Object} SunShadows
 * @property {boolean} enabled
 * @property {(mesh: THREE.Mesh, layer: number) => void} adoptChunkMesh  layer 0 opaque, 1 cutout, 2 translucent
 * @property {(lightDir: ReadonlyArray<number>, overcast: number) => void} setLight  the active light's unit direction
 * @property {(camera: THREE.Camera, scene: THREE.Scene) => void} beforeRender
 * @property {() => void} dispose
 */

/**
 * Give the renderer's directional light a shadow. With `enabled` false (or a renderer without a shadow map: the tests'
 * stub) it does nothing at all and the light is left as it was.
 * @param {*} renderer  THREE.WebGLRenderer
 * @param {THREE.DirectionalLight} light
 * @param {{ enabled?: boolean, atlasTexture: THREE.Texture, plantUniform?: { value: THREE.Texture|null }|null }} opts
 * @returns {SunShadows}
 */
export function createSunShadows(renderer, light, opts) {
  const enabled = opts.enabled !== false && !!renderer && !!renderer.shadowMap;
  if (!enabled) {
    return { enabled: false, adoptChunkMesh() {}, setLight() {}, beforeRender() {}, dispose() {} };
  }
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  light.castShadow = true;
  const shadow = light.shadow;
  shadow.mapSize.set(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
  const cam = shadow.camera;
  cam.left = -SHADOW_RANGE;
  cam.right = SHADOW_RANGE;
  cam.top = SHADOW_RANGE;
  cam.bottom = -SHADOW_RANGE;
  cam.near = 1;
  cam.far = SHADOW_LIGHT_DISTANCE * 2;
  cam.updateProjectionMatrix();
  shadow.bias = -0.0004;
  shadow.normalBias = 0.05;
  const texel = (2 * SHADOW_RANGE) / SHADOW_MAP_SIZE;
  const cutoutDepth = createCutoutDepthMaterial(opts.atlasTexture, opts.plantUniform ?? null);
  const dir = [0, 1, 0];
  const centre = [0, 0, 0];
  let frame = 0;

  return {
    enabled: true,

    adoptChunkMesh(mesh, layer) {
      mesh.receiveShadow = true;
      mesh.castShadow = layer !== 2; // water takes a shadow and casts none
      if (layer === 1) mesh.customDepthMaterial = cutoutDepth;
    },

    setLight(lightDir, overcast) {
      dir[0] = lightDir[0];
      dir[1] = lightDir[1];
      dir[2] = lightDir[2];
      shadow.intensity = shadowStrength(dir[1], overcast);
    },

    beforeRender(camera, scene) {
      // the figures (mobs, avatars, falling blocks, models): whatever is lit receives, whatever is also solid casts
      if (frame % SHADOW_SCAN_EVERY === 0) {
        scene.traverse((o) => {
          const mesh = /** @type {*} */ (o);
          if (!mesh.isMesh || mesh.userData.caelShadow) return;
          mesh.userData.caelShadow = true;
          const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
          if (!isLitMaterial(mat) || (mat.userData && mat.userData.caelLight === 'chunk')) return;
          // `userData.caelNoShadow` on it or on anything above it: out of the shadows altogether (the first-person hand)
          for (let a = mesh; a; a = a.parent) if (a.userData && a.userData.caelNoShadow === true) return;
          mesh.receiveShadow = true;
          if (!mat.transparent) mesh.castShadow = true;
        });
      }
      if (frame % SHADOW_EVERY === 0) {
        const p = camera.position;
        snapShadowCentre(p.x, p.y, p.z, dir, texel, centre);
        light.target.position.set(centre[0], centre[1], centre[2]);
        light.position.set(
          centre[0] + dir[0] * SHADOW_LIGHT_DISTANCE,
          centre[1] + dir[1] * SHADOW_LIGHT_DISTANCE,
          centre[2] + dir[2] * SHADOW_LIGHT_DISTANCE,
        );
        light.target.updateMatrixWorld();
        light.updateMatrixWorld();
        renderer.shadowMap.needsUpdate = shadow.intensity > 0.001;
      }
      frame++;
    },

    dispose() {
      cutoutDepth.dispose();
      if (shadow.map) shadow.map.dispose();
    },
  };
}
