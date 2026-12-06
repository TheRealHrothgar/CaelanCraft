// Tests for CONTRACTS §108: the cast shadows (shadows.js), the clouds (cloudRenderer.js) and the water's surface
// (waterShader.js), and their wiring in the renderer (with the stub WebGL renderer: no GPU).
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
  SHADOW_MAX, SHADOW_FADE_LOW, SHADOW_FADE_HIGH, SHADOW_OVERCAST_KEEPS, SHADOW_RANGE, SHADOW_MAP_SIZE, SHADOW_LIGHT_DISTANCE,
  SHADOW_EVERY, shadowStrength, snapShadowCentre, createSunShadows, createCutoutDepthMaterial,
} from '../../src/shadows.js';
import {
  CLOUD_HEIGHT, CLOUD_COVER_FAIR, CLOUD_COVER_OVERCAST, CLOUD_MIN_DRIFT, CLOUD_WIND_FACTOR, CLOUD_RENDER_ORDER,
  cloudCover, cloudColors, createCloudRenderer,
} from '../../src/cloudRenderer.js';
import {
  applyWaterSurface, WATER_FRAGMENT_MAIN, WATER_VERTEX_MAIN, WAVE_GLSL, WAVE_SWELLS, WAVE_CALM, WAVE_WINDY, WAVE_EASE_S, waveAt, waveHeight,
} from '../../src/waterShader.js';
import { WATER_SURFACE_HEIGHT } from '../../src/config.js';
import { applyChunkLight, patchLightsFragmentBegin, SHADOW_SKY_SHARE } from '../../src/lightShader.js';
import { createRenderer, DEFAULT_SKY } from '../../src/renderer.js';
import { WORLD_HEIGHT } from '../../src/config.js';
import { parseParams } from '../../src/diagnostics.js';

/** A renderer-like object with a shadow map, as much of THREE.WebGLRenderer as shadows.js touches. */
function fakeGl() {
  return { shadowMap: { enabled: false, type: 0, autoUpdate: true, needsUpdate: false } };
}

function stubWebGLRenderer() {
  return {
    setPixelRatio() {},
    setSize() {},
    render() {},
    dispose() {},
    info: { render: { triangles: 0, calls: 0 }, memory: { geometries: 0 } },
  };
}

const fakeCanvas = () => ({ width: 640, height: 360, addEventListener() {}, removeEventListener() {} });

describe('shadowStrength (§108.1)', () => {
  it('is nothing at the horizon, full once the light is up, and smooth between', () => {
    expect(shadowStrength(-0.2)).toBe(0);
    expect(shadowStrength(SHADOW_FADE_LOW)).toBe(0);
    expect(shadowStrength(SHADOW_FADE_HIGH)).toBeCloseTo(SHADOW_MAX, 10);
    expect(shadowStrength(1)).toBeCloseTo(SHADOW_MAX, 10);
    const mid = shadowStrength((SHADOW_FADE_LOW + SHADOW_FADE_HIGH) / 2);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(SHADOW_MAX);
    let last = 0;
    for (let y = 0; y <= 0.3; y += 0.01) {
      const s = shadowStrength(y);
      expect(s).toBeGreaterThanOrEqual(last);
      last = s;
    }
  });

  it('pales under an overcast and never goes below zero or above SHADOW_MAX', () => {
    expect(shadowStrength(1, 1)).toBeCloseTo(SHADOW_MAX * SHADOW_OVERCAST_KEEPS, 10);
    expect(shadowStrength(1, 0.5)).toBeLessThan(shadowStrength(1, 0));
    expect(shadowStrength(1, 7)).toBeCloseTo(SHADOW_MAX * SHADOW_OVERCAST_KEEPS, 10);
    expect(shadowStrength(1, -3)).toBeCloseTo(SHADOW_MAX, 10);
    expect(shadowStrength(NaN)).toBe(0);
    expect(shadowStrength(1, NaN)).toBeCloseTo(SHADOW_MAX, 10);
  });
});

describe('snapShadowCentre (§108.1)', () => {
  const texel = (2 * SHADOW_RANGE) / SHADOW_MAP_SIZE;
  const dirs = [[0, 1, 0], [0.6, 0.8, 0], [0.7, 0.67, 0.2425], [-0.3, 0.2, 0.93]].map((d) => {
    const l = Math.hypot(d[0], d[1], d[2]);
    return d.map((c) => c / l);
  });

  it('moves the centre by less than a texel, and only across the light', () => {
    for (const dir of dirs) {
      const c = snapShadowCentre(12.345, 70.1, -803.77, dir, texel);
      const dx = c[0] - 12.345, dy = c[1] - 70.1, dz = c[2] + 803.77;
      expect(Math.hypot(dx, dy, dz)).toBeLessThanOrEqual(texel * Math.SQRT1_2 + 1e-9);
      expect(Math.abs(dx * dir[0] + dy * dir[1] + dz * dir[2])).toBeLessThan(1e-9);
    }
  });

  it('gives the same grid for a camera that has moved a whole number of texels across the light', () => {
    const dir = dirs[2];
    // the light's right: up × dir
    const r = [dir[2], 0, -dir[0]];
    const rl = Math.hypot(r[0], r[1], r[2]);
    const a = snapShadowCentre(3.21, 64, 9.87, dir, texel);
    const k = 17 * texel / rl;
    const b = snapShadowCentre(3.21 + r[0] * k, 64, 9.87 + r[2] * k, dir, texel);
    const along = ((b[0] - a[0]) * r[0] + (b[2] - a[2]) * r[2]) / rl;
    expect(along / texel).toBeCloseTo(17, 6);
  });

  it('is idempotent and writes the array it is given', () => {
    const out = [0, 0, 0];
    const a = snapShadowCentre(1.01, 2.02, 3.03, dirs[1], texel, out);
    expect(a).toBe(out);
    const b = snapShadowCentre(a[0], a[1], a[2], dirs[1], texel);
    for (let i = 0; i < 3; i++) expect(b[i]).toBeCloseTo(a[i], 9);
  });
});

describe('createSunShadows (§108.1)', () => {
  const setup = (opts = {}) => {
    const gl = fakeGl();
    const light = new THREE.DirectionalLight(0xffffff, 1);
    const shadows = createSunShadows(gl, light, { atlasTexture: new THREE.Texture(), ...opts });
    return { gl, light, shadows };
  };

  it('does nothing when switched off or on a renderer without a shadow map', () => {
    const off = setup({ enabled: false });
    expect(off.shadows.enabled).toBe(false);
    expect(off.gl.shadowMap.enabled).toBe(false);
    expect(off.light.castShadow).toBe(false);
    const mesh = new THREE.Mesh();
    off.shadows.adoptChunkMesh(mesh, 0);
    expect(mesh.castShadow).toBe(false);
    expect(mesh.receiveShadow).toBe(false);
    const light = new THREE.DirectionalLight();
    expect(createSunShadows(stubWebGLRenderer(), light, { atlasTexture: new THREE.Texture() }).enabled).toBe(false);
    expect(light.castShadow).toBe(false);
  });

  it('sets the map, the box and the light up', () => {
    const { gl, light, shadows } = setup();
    expect(shadows.enabled).toBe(true);
    expect(gl.shadowMap.enabled).toBe(true);
    expect(gl.shadowMap.type).toBe(THREE.PCFShadowMap);
    expect(gl.shadowMap.autoUpdate).toBe(false);
    expect(light.castShadow).toBe(true);
    expect(light.shadow.mapSize.x).toBe(SHADOW_MAP_SIZE);
    const cam = light.shadow.camera;
    expect([cam.left, cam.right, cam.top, cam.bottom]).toEqual([-SHADOW_RANGE, SHADOW_RANGE, SHADOW_RANGE, -SHADOW_RANGE]);
    expect(cam.far).toBeGreaterThanOrEqual(SHADOW_LIGHT_DISTANCE + WORLD_HEIGHT);
  });

  it('chunk layers: opaque and cutout cast, water only receives, the cutout layer has its own depth material', () => {
    const { shadows } = setup();
    const meshes = [0, 1, 2].map((layer) => {
      const m = new THREE.Mesh();
      shadows.adoptChunkMesh(m, layer);
      return m;
    });
    expect(meshes.map((m) => m.castShadow)).toEqual([true, true, false]);
    expect(meshes.map((m) => m.receiveShadow)).toEqual([true, true, true]);
    expect(meshes[0].customDepthMaterial).toBeUndefined();
    expect(meshes[1].customDepthMaterial.isMeshDepthMaterial).toBe(true);
    expect(meshes[1].customDepthMaterial.alphaTest).toBe(0.5);
  });

  it('places the light round the camera every SHADOW_EVERY-th frame and asks for the map only then', () => {
    const { gl, light, shadows } = setup();
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(100.3, 70.2, -40.9);
    const dir = [0.6, 0.8, 0];
    shadows.setLight(dir, 0);
    expect(light.shadow.intensity).toBeCloseTo(SHADOW_MAX, 10);
    shadows.beforeRender(camera, scene);
    expect(gl.shadowMap.needsUpdate).toBe(true);
    const t = light.target.position;
    expect(t.distanceTo(camera.position)).toBeLessThan(0.1);
    expect(light.position.x - t.x).toBeCloseTo(dir[0] * SHADOW_LIGHT_DISTANCE, 6);
    expect(light.position.y - t.y).toBeCloseTo(dir[1] * SHADOW_LIGHT_DISTANCE, 6);
    // the frames between: the light stays where the map was drawn
    gl.shadowMap.needsUpdate = false;
    const before = light.position.clone();
    camera.position.x += 5;
    for (let i = 1; i < SHADOW_EVERY; i++) {
      shadows.beforeRender(camera, scene);
      expect(gl.shadowMap.needsUpdate).toBe(false);
      expect(light.position.equals(before)).toBe(true);
    }
    shadows.beforeRender(camera, scene);
    expect(gl.shadowMap.needsUpdate).toBe(true);
    expect(light.position.equals(before)).toBe(false);
  });

  it('draws no map while the shadows are faded out', () => {
    const { gl, shadows } = setup();
    shadows.setLight([1, 0, 0], 0);
    shadows.beforeRender(new THREE.PerspectiveCamera(), new THREE.Scene());
    expect(gl.shadowMap.needsUpdate).toBe(false);
  });

  it('finds the figures: lit and solid cast, see-through only receive, unlit and caelNoShadow are left alone', () => {
    const { shadows } = setup();
    const scene = new THREE.Scene();
    const solid = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshLambertMaterial());
    const ghost = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshLambertMaterial({ transparent: true }));
    const unlit = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
    const arm = new THREE.Group();
    arm.userData.caelNoShadow = true;
    const hand = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshLambertMaterial());
    arm.add(hand);
    const chunk = new THREE.Mesh(new THREE.BoxGeometry(), applyChunkLight(new THREE.MeshLambertMaterial()));
    scene.add(solid, ghost, unlit, arm, chunk);
    shadows.beforeRender(new THREE.PerspectiveCamera(), scene);
    expect([solid.castShadow, solid.receiveShadow]).toEqual([true, true]);
    expect([ghost.castShadow, ghost.receiveShadow]).toEqual([false, true]);
    expect([unlit.castShadow, unlit.receiveShadow]).toEqual([false, false]);
    expect([hand.castShadow, hand.receiveShadow]).toEqual([false, false]);
    expect([chunk.castShadow, chunk.receiveShadow]).toEqual([false, false]); // chunk meshes are adopted, not found
  });
});

describe('createCutoutDepthMaterial (§108.1)', () => {
  it('picks the plant atlas for the plants\' vertices', () => {
    const plant = { value: new THREE.Texture() };
    const m = createCutoutDepthMaterial(new THREE.Texture(), plant);
    const shader = { uniforms: {}, fragmentShader: '#include <common>\nvoid main() {\n#include <map_fragment>\n}', vertexShader: '' };
    m.onBeforeCompile(/** @type {*} */ (shader), /** @type {*} */ (null));
    expect(shader.uniforms.caelPlantMap).toBe(plant);
    expect(shader.fragmentShader).toContain('uniform sampler2D caelPlantMap;');
    expect(shader.fragmentShader).toContain('vMapUv.x > 1.5 ? caelPlantTexel : caelBlockTexel');
    expect(shader.fragmentShader).not.toContain('#include <map_fragment>');
    // the installed three's depth shader has both anchors
    expect(THREE.ShaderLib.depth.fragmentShader).toContain('#include <common>');
    expect(THREE.ShaderLib.depth.fragmentShader).toContain('#include <map_fragment>');
  });

  it('is three\'s own depth material without a plant atlas', () => {
    const m = createCutoutDepthMaterial(new THREE.Texture(), null);
    expect(Object.prototype.hasOwnProperty.call(m, 'onBeforeCompile')).toBe(false);
    expect(m.side).toBe(THREE.DoubleSide);
  });
});

describe('the shadow in the light shader (§108.1)', () => {
  it('keeps the shadow factor and takes a share of the sky\'s light with it', () => {
    const out = patchLightsFragmentBegin();
    expect(out).toContain('directLight.color *= caelShade = ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ],');
    expect(out).toContain(`mix( 1.0, caelShade, ${SHADOW_SKY_SHARE.toFixed(2)} ) * getHemisphereLightIrradiance`);
    expect(SHADOW_SKY_SHARE).toBeGreaterThan(0);
    expect(SHADOW_SKY_SHARE).toBeLessThan(1);
  });
});

describe('the clouds (§108.2)', () => {
  it('cover more of the sky under an overcast', () => {
    expect(cloudCover(0)).toBe(CLOUD_COVER_FAIR);
    expect(cloudCover(1)).toBeCloseTo(CLOUD_COVER_OVERCAST, 10);
    expect(cloudCover(0.5)).toBeGreaterThan(cloudCover(0.2));
    expect(cloudCover(-1)).toBe(CLOUD_COVER_FAIR);
    expect(cloudCover(9)).toBeCloseTo(CLOUD_COVER_OVERCAST, 10);
    expect(cloudCover(NaN)).toBe(CLOUD_COVER_FAIR);
  });

  it('are white by day, dim at night, greyer under an overcast, and fade into the horizon', () => {
    const day = cloudColors(DEFAULT_SKY);
    for (let i = 0; i < 3; i++) {
      expect(day.lit[i]).toBeGreaterThan(0.85);
      expect(day.lit[i]).toBeLessThanOrEqual(1);
      expect(day.shade[i]).toBeLessThan(day.lit[i]);
      expect(day.haze[i]).toBe(DEFAULT_SKY.horizonColor[i]);
    }
    const night = cloudColors({ sunColor: [0.6, 0.7, 1], zenithColor: [0.01, 0.02, 0.06], horizonColor: [0.04, 0.06, 0.12], daylight: 0 });
    for (let i = 0; i < 3; i++) expect(night.lit[i]).toBeLessThan(0.3);
    const grey = cloudColors({ ...DEFAULT_SKY, overcast: 1 });
    for (let i = 0; i < 3; i++) expect(grey.lit[i]).toBeLessThan(day.lit[i]);
  });

  it('are one sheet above the world that follows the camera and drifts with the wind', () => {
    const scene = new THREE.Scene();
    const clouds = createCloudRenderer(scene);
    expect(scene.children).toContain(clouds.mesh);
    expect(clouds.mesh.position.y).toBe(CLOUD_HEIGHT);
    expect(CLOUD_HEIGHT).toBeGreaterThan(WORLD_HEIGHT);
    expect(clouds.mesh.renderOrder).toBe(CLOUD_RENDER_ORDER);
    const mat = /** @type {THREE.ShaderMaterial} */ (clouds.mesh.material);
    expect(mat.transparent).toBe(true);
    expect(mat.depthWrite).toBe(false);
    clouds.follow(12, -34);
    expect([clouds.mesh.position.x, clouds.mesh.position.y, clouds.mesh.position.z]).toEqual([12, CLOUD_HEIGHT, -34]);
    // a wind toward +x at 4 m/s: the pattern is looked up further toward −x, so the clouds move toward +x
    const d = mat.uniforms.uDrift.value;
    clouds.drift(0.1, { x: 1, z: 0, speed: 4 });
    expect(d.x).toBeCloseTo(-4 * CLOUD_WIND_FACTOR * 0.1, 10);
    expect(d.y).toBeCloseTo(0, 10);
    // no wind at all: still a slow drift; a long frame is capped; bad steps are ignored
    const x0 = d.x;
    clouds.drift(0.1, { x: 1, z: 0, speed: 0 });
    expect(d.x).toBeCloseTo(x0 - CLOUD_MIN_DRIFT * 0.1, 10);
    const x1 = d.x;
    clouds.drift(60, { x: 1, z: 0, speed: 0 });
    expect(d.x).toBeCloseTo(x1 - CLOUD_MIN_DRIFT * 0.25, 10);
    const x2 = d.x;
    clouds.drift(NaN, null);
    clouds.drift(-1, null);
    clouds.drift(0, null);
    expect(d.x).toBe(x2);
    clouds.setSky({ ...DEFAULT_SKY, overcast: 1 }, [0, 0.5, -0.866]);
    expect(mat.uniforms.uCover.value).toBeCloseTo(CLOUD_COVER_OVERCAST, 10);
    expect(mat.uniforms.uLightXZ.value.y).toBeCloseTo(-1, 6);
    clouds.dispose();
    expect(scene.children).not.toContain(clouds.mesh);
  });
});

describe('the water\'s surface (§108.3)', () => {
  it('patches the translucent material on top of the chunk light', () => {
    const m = applyChunkLight(new THREE.MeshLambertMaterial({ transparent: true }));
    const u = applyWaterSurface(m);
    expect(m.userData.caelWater).toBe(u);
    expect(m.userData.caelLight).toBe('chunk');
    expect(m.customProgramCacheKey()).toBe('caelancraft-chunk-light-water');
    const lib = THREE.ShaderLib.lambert;
    const shader = { uniforms: {}, vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader };
    m.onBeforeCompile(/** @type {*} */ (shader), /** @type {*} */ (null));
    expect(shader.uniforms.caelWaterTime).toBe(u.caelWaterTime);
    expect(shader.uniforms.caelDaylight).toBeDefined(); // the chunk light's patch ran first
    expect(shader.vertexShader).toContain('vCaelWorld = ( modelMatrix * vec4( position, 1.0 ) ).xyz;');
    expect(shader.vertexShader).toContain('vCaelLight = caelLight;');
    expect(shader.fragmentShader).toContain(WATER_FRAGMENT_MAIN);
    expect(shader.fragmentShader.indexOf(WATER_FRAGMENT_MAIN)).toBeLessThan(shader.fragmentShader.indexOf('#include <opaque_fragment>'));
    expect(shader.fragmentShader).toContain('float caelSky = caelCurve( vCaelLight.x );');
  });
});

describe('the waves (§108.3)', () => {
  it('are three swells whose shares add up to the whole height, and never lift the sea out of its cell', () => {
    expect(WAVE_SWELLS).toHaveLength(3);
    expect(WAVE_SWELLS.reduce((a, w) => a + w[4], 0)).toBeCloseTo(1, 10);
    for (const [ax, az] of WAVE_SWELLS) expect(Math.hypot(ax, az)).toBeCloseTo(1, 2);
    expect(WATER_SURFACE_HEIGHT + WAVE_WINDY).toBeLessThan(1);
    expect(WAVE_CALM).toBeGreaterThan(0);
    expect(WAVE_WINDY).toBeGreaterThan(WAVE_CALM);
  });

  it('waveAt stays within ±1, moves in time, and its slopes are its own derivatives', () => {
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < 400; i++) {
      const x = i * 0.37 - 60, z = i * 0.91 + 12, t = i * 0.13;
      const [h, dx, dz] = waveAt(x, z, t);
      lo = Math.min(lo, h);
      hi = Math.max(hi, h);
      const e = 1e-4;
      expect(dx).toBeCloseTo((waveAt(x + e, z, t)[0] - waveAt(x - e, z, t)[0]) / (2 * e), 5);
      expect(dz).toBeCloseTo((waveAt(x, z + e, t)[0] - waveAt(x, z - e, t)[0]) / (2 * e), 5);
    }
    expect(lo).toBeGreaterThanOrEqual(-1);
    expect(hi).toBeLessThanOrEqual(1);
    expect(hi - lo).toBeGreaterThan(1);
    expect(waveAt(3, 4, 0)[0]).not.toBeCloseTo(waveAt(3, 4, 1)[0], 3);
  });

  it('are higher in a wind', () => {
    expect(waveHeight(0)).toBe(WAVE_CALM);
    expect(waveHeight(1)).toBeCloseTo(WAVE_WINDY, 10);
    expect(waveHeight(0.5)).toBeCloseTo((WAVE_CALM + WAVE_WINDY) / 2, 10);
    expect(waveHeight(-2)).toBe(WAVE_CALM);
    expect(waveHeight(5)).toBeCloseTo(WAVE_WINDY, 10);
    expect(waveHeight(NaN)).toBe(WAVE_CALM);
  });

  it('move the surface in the vertex shader: every vertex not at a whole height, by the wave at its place', () => {
    const m = applyChunkLight(new THREE.MeshLambertMaterial({ transparent: true }));
    const u = applyWaterSurface(m);
    expect(u.caelWaterWave.value).toBe(WAVE_CALM);
    const lib = THREE.ShaderLib.lambert;
    const shader = { uniforms: {}, vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader };
    m.onBeforeCompile(/** @type {*} */ (shader), /** @type {*} */ (null));
    expect(shader.vertexShader).toContain(WATER_VERTEX_MAIN);
    expect(shader.vertexShader.indexOf(WATER_VERTEX_MAIN)).toBeGreaterThan(shader.vertexShader.indexOf('#include <begin_vertex>'));
    expect(WATER_VERTEX_MAIN).toContain('fract( position.y )');
    expect(WATER_VERTEX_MAIN).toContain('transformed.y += caelLift;');
    expect(shader.vertexShader).toContain(WAVE_GLSL);
    expect(shader.fragmentShader).toContain(WAVE_GLSL);
    expect(shader.fragmentShader).toContain('caelWaterFoam');
  });

  it('follow the wind slowly in the renderer', () => {
    const r = createRenderer(fakeCanvas(), new THREE.Texture(), { webglRenderer: stubWebGLRenderer() });
    // the translucent material's uniforms: reach them through a water mesh
    r.setChunkMesh('0,0', 0, 0, { opaque: null, cutout: null, translucent: {
      positions: new Float32Array(9), normals: new Float32Array(9), uvs: new Float32Array(6), colors: new Float32Array(9),
      indices: new Uint32Array([0, 1, 2]), vertexCount: 3, indexCount: 3, faceCount: 1,
    } });
    const mesh = /** @type {THREE.Mesh} */ (r.three.scene.children.find((o) => o.name === 'chunk:0,0:translucent'));
    const wave = /** @type {THREE.Material} */ (mesh.material).userData.caelWater.caelWaterWave;
    r.setFx(0, { x: 1, z: 0, speed: 8, strength: 1 });
    expect(wave.value).toBe(WAVE_CALM);
    r.setFx(1, { x: 1, z: 0, speed: 8, strength: 1 });
    expect(wave.value).toBeCloseTo(WAVE_CALM + (WAVE_WINDY - WAVE_CALM) / WAVE_EASE_S, 10);
    for (let t = 2; t < 200; t++) r.setFx(t, { x: 1, z: 0, speed: 8, strength: 1 });
    expect(wave.value).toBeCloseTo(WAVE_WINDY, 4);
    r.setFx(1000, { x: 1, z: 0, speed: 0, strength: 0 }); // a long gap: straight to the calm, never past it
    expect(wave.value).toBeCloseTo(WAVE_CALM, 10);
    r.dispose();
  });
});

describe('the renderer (§108)', () => {
  it('has the clouds in its scene, drives them and the water from setFx / setSky, and hides them under water', () => {
    const r = createRenderer(fakeCanvas(), new THREE.Texture(), { webglRenderer: stubWebGLRenderer() });
    const scene = r.three.scene;
    const clouds = /** @type {THREE.Mesh} */ (scene.children.find((o) => o.name === 'clouds'));
    expect(clouds).toBeDefined();
    const drift = /** @type {THREE.ShaderMaterial} */ (clouds.material).uniforms.uDrift.value;
    r.setCamera(40, 70, -20, 0, 0);
    expect([clouds.position.x, clouds.position.z]).toEqual([40, -20]);
    r.setFx(10, { x: 0, z: 1, speed: 2 }); // the first call only starts the clock
    expect(drift.y).toBe(0);
    r.setFx(10.1, { x: 0, z: 1, speed: 2 });
    expect(drift.y).toBeCloseTo(-2 * CLOUD_WIND_FACTOR * 0.1, 6);
    r.setFx(NaN);
    r.setUnderwater(true);
    expect(clouds.visible).toBe(false);
    r.setUnderwater(false);
    expect(clouds.visible).toBe(true);
    r.setSky({ ...DEFAULT_SKY, overcast: 1 });
    r.render();
    r.dispose();
    expect(scene.children.find((o) => o.name === 'clouds')).toBeUndefined();
  });

  it('has no clouds with opts.clouds false, and no shadows on the stub renderer', () => {
    const r = createRenderer(fakeCanvas(), new THREE.Texture(), { webglRenderer: stubWebGLRenderer(), clouds: false });
    expect(r.three.scene.children.find((o) => o.name === 'clouds')).toBeUndefined();
    r.setFx(1, null);
    r.setFx(2, null);
    const light = /** @type {THREE.DirectionalLight} */ (r.three.scene.children.find((o) => /** @type {*} */ (o).isDirectionalLight));
    expect(light.castShadow).toBe(false);
    // without shadows the light stands where it always did: 200 along its direction
    r.setSky(DEFAULT_SKY);
    expect(light.position.y).toBeCloseTo(DEFAULT_SKY.sunDir[1] * 200, 6);
    r.dispose();
  });
});

describe('?shadows= (§108.1)', () => {
  it('reads on / off, else null', () => {
    expect(parseParams('?shadows=off').shadows).toBe(false);
    expect(parseParams('?shadows=0').shadows).toBe(false);
    expect(parseParams('?shadows=on').shadows).toBe(true);
    expect(parseParams('?shadows=maybe').shadows).toBe(null);
    expect(parseParams('').shadows).toBe(null);
  });
});
