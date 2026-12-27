import * as THREE from 'three';
import { rand2, rng, smoothstep } from '../../shared/noise.ts';
import { RING, type WorldGen } from '../../shared/world.ts';
import { noiseTex, TINT_GLSL } from './atmosphere.ts';
import { leafLight, SOFT_NORMAL, wind } from './geo.ts';

// Grass grows in 16 m squares around the player. Every tuft in a square has a
// random rank, and only the first few ranks are drawn far away, so the field
// thins out smoothly instead of ending in a line.

const CELL = 16;
const STEP = 2;
const N = CELL / STEP + 1;
const SHARED = ['position', 'normal', 'along'];

export interface GrassQuality {
  /** tufts in a square right beside you */
  dense: number;
  /** metres */
  reach: number;
}

// Match the shader's thinning curve even on the first frame of a new cell.
function visibleTufts(count: number, f: number) {
  const want = (1 - 0.9 * smoothstep(0.06, 0.8, f)) * (1 - smoothstep(0.8, 1, f));
  return Math.ceil(count * Math.min(1, want + 0.01));
}

function tuft(): THREE.BufferGeometry {
  const r = rng(77);
  const pos: number[] = [];
  const along: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < 5; i++) {
    const a = i * 1.257 + r() * 0.7;
    const d = 0.05 + r() * 0.2;
    const h = 0.34 + r() * 0.3;
    const w = 0.026 + r() * 0.014;
    const lean = 0.1 + r() * 0.2;
    const [x, z] = [Math.sin(a) * d, Math.cos(a) * d];
    const [lx, lz] = [Math.sin(a) * lean, Math.cos(a) * lean];
    const f = a + 1.2 + r();
    const [sx, sz] = [Math.cos(f) * w, -Math.sin(f) * w];
    const b = pos.length / 3;
    pos.push(x - sx, 0, z - sz, x + sx, 0, z + sz);
    pos.push(x + lx * 0.3 - sx * 0.8, h * 0.55, z + lz * 0.3 - sz * 0.8, x + lx * 0.3 + sx * 0.8, h * 0.55, z + lz * 0.3 + sz * 0.8);
    pos.push(x + lx, h, z + lz);
    along.push(0, 0, 0.55, 0.55, 1);
    idx.push(b, b + 1, b + 2, b + 2, b + 1, b + 3, b + 2, b + 3, b + 4);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(pos.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setAttribute('along', new THREE.BufferAttribute(new Float32Array(along), 1));
  g.setIndex(idx);
  return g;
}

export class Grass {
  private gen: WorldGen;
  private root = new THREE.Group();
  private cells = new Map<string, { i: number; j: number; mesh: THREE.Mesh | null; count: number }>();
  private q: GrassQuality;
  private base = tuft();
  private uReach = { value: 60 };
  private uFeet = { value: new THREE.Vector3() };
  private ground: (x: number, z: number, out: THREE.Color) => number;
  private mat: THREE.MeshLambertMaterial;

  /** `ground` writes the soil colour at a point and returns how well grass grows there, 0 to 1. */
  constructor(scene: THREE.Scene, gen: WorldGen, q: GrassQuality, ground: (x: number, z: number, out: THREE.Color) => number) {
    this.gen = gen;
    this.q = q;
    this.ground = ground;
    scene.add(this.root);
    this.mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
    this.mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, { uWind: wind, uNoise: noiseTex, uReach: this.uReach, uFeet: this.uFeet });
      sh.vertexShader = sh.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          attribute float along; attribute vec4 spot; attribute vec3 soil;
          uniform float uWind, uReach; uniform vec3 uFeet; uniform sampler2D uNoise;
          varying vec3 vBlade; varying float vAlong;
          ${TINT_GLSL}`,
        )
        .replace(
          '#include <begin_vertex>',
          `vec3 at = spot.xyz + modelMatrix[3].xyz;
          float far = distance(at, cameraPosition) / uReach;
          float want = mix(1.0, 0.1, smoothstep(0.06, 0.8, far)) * (1.0 - smoothstep(0.8, 1.0, far));
          float grow = smoothstep(0.0, 0.07, want - spot.w);
          float r1 = fract(spot.w * 917.3 + 0.13), r2 = fract(spot.w * 341.7 + 0.71);
          float tall = (0.62 + r1 * 0.75) * grow;
          float spin = r2 * 6.283;
          mat2 turn = mat2(cos(spin), sin(spin), -sin(spin), cos(spin));
          vec3 transformed = position;
          transformed.xz = turn * transformed.xz * (1.0 + far * 1.6);
          transformed.y *= tall;
          // Gusts travel across the field as broad waves.
          float bend = along * along * tall;
          float wave = textureLod(uNoise, at.xz / 70.0 - uWind * vec2(0.045, 0.02), 0.0).r;
          float lean = (wave - 0.35) * 0.62 + sin(uWind * 3.4 + at.x * 1.7 + r1 * 9.0) * 0.05;
          transformed.xz += vec2(0.92, 0.4) * lean * bend;
          transformed.y -= abs(lean) * bend * 0.32;
          // Part around whoever is walking through.
          vec2 away = at.xz - uFeet.xz;
          float push = (1.0 - smoothstep(0.25, 1.25, length(away))) * (1.0 - smoothstep(0.6, 1.4, abs(at.y - uFeet.y)));
          transformed.xz += normalize(away + 0.001) * push * along * 0.42;
          transformed.y *= 1.0 - push * 0.5 * along;
          transformed += spot.xyz;
          vAlong = along;
          vec3 c = mix(groundTint(soil, textureLod(uNoise, at.xz / 97.0, 1.0).r, textureLod(uNoise, at.xz / 17.0 + 0.37, 1.0).r), soil, smoothstep(0.35, 0.6, soil.b));
          vBlade = c * mix(0.62, 1.0, smoothstep(0.0, 0.5, along)) * mix(vec3(1.0), mix(vec3(1.34, 1.28, 0.96), vec3(0.98, 1.06, 1.16), smoothstep(0.35, 0.6, soil.b)), along * along * (0.55 + 0.45 * r2)) * (1.0 + (wave - 0.5) * 0.35 * along);
          vBlade = mix(c, vBlade, 1.0 - 0.45 * smoothstep(0.35, 0.95, far));`,
        );
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vBlade; varying float vAlong;')
        .replace('#include <color_fragment>', 'diffuseColor.rgb = vBlade;')
        .replace('#include <lights_lambert_pars_fragment>', '#include <lights_lambert_pars_fragment>' + leafLight('(0.45 + 0.55 * vAlong)', 0.95))
        .replace('#include <normal_fragment_begin>', SOFT_NORMAL);
    };
  }

  setQuality(q: GrassQuality) {
    if (q.dense !== this.q.dense) this.clear();
    this.q = q;
  }

  dispose() {
    this.clear();
    this.root.removeFromParent();
    this.base.dispose();
    this.mat.dispose();
  }

  private clear() {
    for (const c of this.cells.values()) this.drop(c.mesh);
    this.cells.clear();
  }

  private drop(m: THREE.Mesh | null) {
    if (!m) return;
    this.root.remove(m);
    // The blade shape is shared by every square, so let go of it before freeing the rest.
    for (const name of SHARED) m.geometry.deleteAttribute(name);
    m.geometry.setIndex(null);
    m.geometry.dispose();
  }

  /** Returns true once everything in reach has been planted. */
  update(feet: THREE.Vector3, camera: THREE.Vector3, budget: number): boolean {
    const deadline = performance.now() + budget;
    this.uFeet.value.copy(feet);
    this.uReach.value = this.q.reach;
    if (!this.q.dense) return true;
    const R = this.q.reach;
    const n = Math.ceil(R / CELL);
    const pi = Math.floor(camera.x / CELL);
    const pj = Math.floor(camera.z / CELL);
    const gap = (i: number, j: number) => {
      const dx = Math.max(i * CELL - camera.x, 0, camera.x - (i + 1) * CELL);
      const dz = Math.max(j * CELL - camera.z, 0, camera.z - (j + 1) * CELL);
      return Math.hypot(dx, dz);
    };
    for (const [k, c] of this.cells) {
      const d = gap(c.i, c.j);
      if (d > R + CELL) {
        this.drop(c.mesh);
        this.cells.delete(k);
      } else if (c.mesh) {
        // The shader shrinks the unwanted tufts to nothing; skip drawing them at all.
        c.mesh.visible = d < R;
        (c.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount = visibleTufts(c.count, d / R);
      }
    }
    const todo: { i: number; j: number; d: number }[] = [];
    for (let i = -n; i <= n; i++)
      for (let j = -n; j <= n; j++) {
        const d = gap(pi + i, pj + j);
        if (d < R && !this.cells.has(pi + i + ',' + (pj + j))) todo.push({ i: pi + i, j: pj + j, d });
      }
    todo.sort((a, b) => a.d - b.d);
    let left = todo.length;
    for (const t of todo) {
      if (performance.now() >= deadline) break;
      this.plant(t.i, t.j, t.d / R);
      left--;
    }
    return left === 0;
  }

  private plant(ci: number, cj: number, distanceFraction: number) {
    const ox = ci * CELL;
    const oz = cj * CELL;
    // Soil and growth on a coarse grid, blended per tuft: far cheaper than asking the world each time.
    const soil = new Float32Array(N * N * 4);
    const c = new THREE.Color();
    let any = 0;
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const k = (j * N + i) * 4;
        const g = this.ground(ox + i * STEP, oz + j * STEP, c);
        any = Math.max(any, g);
        soil[k] = c.r;
        soil[k + 1] = c.g;
        soil[k + 2] = c.b;
        soil[k + 3] = g;
      }
    const cell = { i: ci, j: cj, mesh: null as THREE.Mesh | null, count: 0 };
    this.cells.set(ci + ',' + cj, cell);
    if (any < 0.02) return;
    const max = this.q.dense;
    const spot = new Float32Array(max * 4);
    const cols = new Float32Array(max * 3);
    const mid = this.gen.groundAt(ox + CELL / 2, oz + CELL / 2);
    let k = 0;
    let top = 0;
    for (let i = 0; i < max; i++) {
      const u = rand2(71, i + ci * 4099, cj);
      const v = rand2(72, i + ci * 4099, cj);
      const x = ox + u * CELL;
      const z = oz + v * CELL;
      if (Math.hypot(x, z) < 15 || Math.hypot(x - RING.x, z - RING.z) < RING.r + 1 || (Math.abs(x) < 3 && z < 0 && z > RING.z)) continue;
      const fu = (u * CELL) / STEP;
      const fv = (v * CELL) / STEP;
      const a = (Math.floor(fv) * N + Math.floor(fu)) * 4;
      const [s, t] = [fu % 1, fv % 1];
      const mix = (o: number) => (soil[a + o] * (1 - s) + soil[a + 4 + o] * s) * (1 - t) + (soil[a + N * 4 + o] * (1 - s) + soil[a + N * 4 + 4 + o] * s) * t;
      if (rand2(73, i, ci * 31 + cj) > mix(3)) continue;
      const y = this.gen.groundAt(x, z) - mid;
      top = Math.max(top, Math.abs(y));
      spot.set([x - ox, y - 0.03, z - oz, i / max], k * 4);
      cols.set([mix(0), mix(1), mix(2)], k * 3);
      k++;
    }
    if (!k) return;
    const g = new THREE.InstancedBufferGeometry();
    g.index = this.base.index;
    for (const name of SHARED) g.setAttribute(name, this.base.attributes[name]);
    g.setAttribute('spot', new THREE.InstancedBufferAttribute(spot.slice(0, k * 4), 4));
    g.setAttribute('soil', new THREE.InstancedBufferAttribute(cols.slice(0, k * 3), 3));
    g.instanceCount = visibleTufts(k, distanceFraction);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(CELL / 2, 0, CELL / 2), Math.hypot(CELL * 0.71, top + 1));
    const m = new THREE.Mesh(g, this.mat);
    m.position.set(ox, mid, oz);
    m.receiveShadow = true;
    this.root.add(m);
    cell.mesh = m;
    cell.count = k;
  }
}
