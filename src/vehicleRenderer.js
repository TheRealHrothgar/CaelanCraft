// Caelancraft — the vehicles drawn (three). See src/CONTRACTS.md §111.5. Each vehicle is a THREE.Group of a few meshes
// (the body, turret, guns, rotors, wheels), all over ONE material: a painted camouflage texture times the parts' own
// colours, lit like the other figures (the light volume). The parts that move turn about their pivots.
import * as THREE from 'three';
import { vehicleParts, camoPixels } from './vehicleModels.js';
import { VEHICLES, WEAPONS } from './vehicleData.js';
import { SHOT_MAX } from './vehicles.js';
import { patchAvatarShader } from './avatarRenderer.js';
import { compileHidden } from './prewarm.js';

/** @typedef {import('./vehicles.js').Vehicle} Vehicle */

const TEX_SCALE = 0.35;

function geometryOf(part) {
  const g = new THREE.BufferGeometry();
  const pos = part.geo.positions;
  const n = pos.length / 3;
  const uv = new Float32Array(n * 2);
  const nor = part.geo.normals;
  for (let i = 0; i < n; i++) {
    const ax = Math.abs(nor[i * 3]);
    const ay = Math.abs(nor[i * 3 + 1]);
    const az = Math.abs(nor[i * 3 + 2]);
    const [a, b] = ay >= ax && ay >= az ? [pos[i * 3], pos[i * 3 + 2]] : ax >= az ? [pos[i * 3 + 2], pos[i * 3 + 1]] : [pos[i * 3], pos[i * 3 + 1]];
    uv[i * 2] = a * TEX_SCALE;
    uv[i * 2 + 1] = b * TEX_SCALE;
  }
  const local = new Float32Array(pos.length);
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) local[i * 3 + k] = pos[i * 3 + k] - part.pivot[k];
  g.setAttribute('position', new THREE.BufferAttribute(local, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nor), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.BufferAttribute(part.colors, 3));
  g.setIndex(new THREE.BufferAttribute(part.geo.index, 1));
  return g;
}

/** @param {THREE.Scene} scene */
export function createVehicleRenderer(scene) {
  const group = new THREE.Group();
  group.name = 'vehicles';
  scene.add(group);
  const tex = new THREE.DataTexture(camoPixels(), 64, 64, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  const makeMaterial = (emissive) => {
    const m = new THREE.MeshLambertMaterial({ map: tex, vertexColors: true, emissive, emissiveIntensity: emissive ? 0.5 : 1 });
    m.onBeforeCompile = (shader) => patchAvatarShader(/** @type {*} */ (shader));
    m.customProgramCacheKey = () => 'caelancraft-vehicle';
    return m;
  };
  const base = makeMaterial(0x000000);
  const hurt = makeMaterial(0xff2a2a);
  const geos = new Map();
  const geoFor = (kind, part) => {
    const key = `${kind}:${part.name}`;
    let g = geos.get(key);
    if (!g) {
      g = geometryOf(part);
      geos.set(key, g);
    }
    return g;
  };
  /** @type {Map<number, { kind: string, root: THREE.Group, parts: Record<string, THREE.Mesh>, spin: number }>} */
  const shown = new Map();

  // the rounds in flight: one instanced streak
  const shotGeo = new THREE.BoxGeometry(1, 1, 1);
  const shotMat = new THREE.MeshBasicMaterial({ color: 0xffd27a });
  const shotMesh = new THREE.InstancedMesh(shotGeo, shotMat, SHOT_MAX);
  shotMesh.frustumCulled = false;
  shotMesh.count = 0;
  group.add(shotMesh);
  const sm = new THREE.Matrix4();
  const sp = new THREE.Vector3();
  const sq = new THREE.Quaternion();
  const ss = new THREE.Vector3();
  const sd = new THREE.Vector3();
  const FWD = new THREE.Vector3(0, 0, 1);
  function syncShots(shots) {
    const n = Math.min(shots.length, SHOT_MAX);
    for (let i = 0; i < n; i++) {
      const s = shots[i];
      const w = WEAPONS[s.weapon];
      const big = w.he > 0 ? 0.16 : 0.05;
      sd.set(s.vx, s.vy, s.vz).normalize();
      sq.setFromUnitVectors(FWD, sd);
      ss.set(big, big, w.he > 0 ? 0.6 : 1.1);
      sp.set(s.x, s.y, s.z);
      shotMesh.setMatrixAt(i, sm.compose(sp, sq, ss));
    }
    shotMesh.count = n;
    shotMesh.visible = n > 0;
    shotMesh.instanceMatrix.needsUpdate = n > 0;
  }
  const sv = new THREE.Vector3();
  /** Where a world point is on the screen, −1..1 each way; null behind the camera. @param {number[]} p @param {THREE.Camera} camera */
  function screenOf(p, camera) {
    sv.set(p[0], p[1], p[2]).project(camera);
    return sv.z < 1 && Math.abs(sv.x) <= 1 && Math.abs(sv.y) <= 1 ? [sv.x, sv.y] : null;
  }

  function build(v) {
    const root = new THREE.Group();
    const parts = {};
    for (const p of vehicleParts(v.kind)) {
      const m = new THREE.Mesh(geoFor(v.kind, p), base);
      m.position.set(p.pivot[0], p.pivot[1], p.pivot[2]);
      m.frustumCulled = true;
      m.name = p.name;
      parts[p.name] = m;
      root.add(m);
    }
    // the turret carries what is on it
    if (parts.turret) {
      for (const n of ['cannon', 'coax', 'roofgun']) {
        if (!parts[n]) continue;
        root.remove(parts[n]);
        parts.turret.add(parts[n]);
        const p = vehicleParts(v.kind).find((q) => q.name === n);
        const t = vehicleParts(v.kind).find((q) => q.name === 'turret');
        parts[n].position.set(p.pivot[0] - t.pivot[0], p.pivot[1] - t.pivot[1], p.pivot[2] - t.pivot[2]);
      }
    }
    root.rotation.order = 'YXZ';
    group.add(root);
    const rec = { kind: v.kind, root, parts, spin: 0 };
    shown.set(v.id, rec);
    return rec;
  }

  /**
   * @param {Vehicle[]} list
   * @param {import('./vehicles.js').Shot[]} shots
   * @param {number} dt
   */
  function sync(list, shots, dt) {
    syncShots(shots);
    const live = new Set();
    for (const v of list) {
      live.add(v.id);
      let rec = shown.get(v.id);
      if (!rec) rec = build(v);
      const d = VEHICLES[v.kind];
      const root = rec.root;
      root.position.set(v.x, v.y, v.z);
      root.rotation.set(v.pitch, v.yaw, v.roll);
      const mat = v.hurt > 0 ? hurt : base;
      const P = rec.parts;
      for (const m of Object.values(P)) m.material = mat;
      if (d.drive === 'rotor') {
        rec.spin += dt * 26 * v.rotor;
        if (P.rotor) {
          P.rotor.rotation.y = rec.spin;
          P.rotorhub.rotation.y = rec.spin;
        }
        if (P.tailrotor) P.tailrotor.rotation.x = rec.spin * 2.2;
      }
      for (const n of ['wheelFL', 'wheelFR', 'wheelRL', 'wheelRR']) {
        if (!P[n]) continue;
        P[n].rotation.order = 'YXZ';
        P[n].rotation.x = -v.wheel;
        P[n].rotation.y = n === 'wheelFL' || n === 'wheelFR' ? v.steer : 0;
      }
      d.mounts.forEach((md, i) => {
        const m = v.mounts[i];
        if (md.turret === 'main') {
          if (P.turret) P.turret.rotation.y = m.yaw;
          const g = i === 0 ? P.cannon : P.coax;
          if (g) g.rotation.x = m.pitch;
        } else if (md.turret === 'roof') {
          if (P.roofgun) {
            // the roof ring stands on the turret: its own yaw is measured from the hull
            P.roofgun.rotation.order = 'YXZ';
            P.roofgun.rotation.y = m.yaw - v.turretYaw;
            P.roofgun.rotation.x = m.pitch;
          }
        } else if (md.weapon === 'chin' && P.chin) {
          P.chin.rotation.order = 'YXZ';
          P.chin.rotation.y = m.yaw;
          P.chin.rotation.x = m.pitch;
        } else if (md.weapon === 'door') {
          const g = md.at[0] < 0 ? P.doorL : P.doorR;
          if (g) {
            g.rotation.order = 'YXZ';
            g.rotation.y = m.yaw;
            g.rotation.x = m.pitch;
          }
        }
      });
    }
    for (const [id, rec] of shown) {
      if (live.has(id)) continue;
      group.remove(rec.root);
      shown.delete(id);
    }
  }

  return {
    group,
    sync,
    screenOf,
    count: () => shown.size,
    /** Compile its program while the game loads. @param {*} webgl @param {THREE.Camera} camera */
    prewarm(webgl, camera) {
      const mesh = new THREE.Mesh(geoFor('humvee', vehicleParts('humvee')[0]), base);
      mesh.visible = false;
      group.add(mesh);
      return compileHidden([mesh, shotMesh], webgl, camera, scene).then(() => {
        group.remove(mesh);
      });
    },
    dispose() {
      for (const g of geos.values()) g.dispose();
      shotGeo.dispose();
      shotMat.dispose();
      shotMesh.dispose();
      base.dispose();
      hurt.dispose();
      tex.dispose();
      scene.remove(group);
    },
  };
}
