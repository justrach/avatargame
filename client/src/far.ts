import * as THREE from 'three';
import type { WorldGen } from '../../shared/world.ts';

// The land beyond the detailed chunks: one coarse sheet of the real world, so
// you can pick out a range on the horizon and walk to it.

const CELL = 32;
const HALF = 40; // cells each way
const N = HALF * 2 + 1;
const SHIFT = 4; // cells walked before the sheet moves

export class FarLand {
  private gen: WorldGen;
  private paint: (x: number, z: number, h: number, out: THREE.Color) => void;
  private seen = new Map<string, [number, number, number, number]>();
  private geo = new THREE.BufferGeometry();
  private pos = new Float32Array(N * N * 3);
  private nor = new Float32Array(N * N * 3);
  private col = new Float32Array(N * N * 3);
  private at = [NaN, NaN];
  private rows: number[] = [];
  /** the sheet stays out of sight closer than this */
  readonly inner = { value: 400 };

  constructor(scene: THREE.Scene, gen: WorldGen, paint: (x: number, z: number, h: number, out: THREE.Color) => void) {
    this.gen = gen;
    this.paint = paint;
    const idx: number[] = [];
    for (let j = 0; j < N - 1; j++)
      for (let i = 0; i < N - 1; i++) {
        const v = j * N + i;
        idx.push(v, v + N, v + 1, v + N + 1, v + 1, v + N);
      }
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute('normal', new THREE.BufferAttribute(this.nor, 3));
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    this.geo.setIndex(idx);
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uInner = this.inner;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uInner;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.y -= 1.0 + 70.0 * (1.0 - smoothstep(uInner - 90.0, uInner, distance(position.xz, cameraPosition.xz)));');
    };
    const m = new THREE.Mesh(this.geo, mat);
    m.frustumCulled = false;
    m.renderOrder = 800;
    scene.add(m);
  }

  private sample(i: number, j: number): [number, number, number, number] {
    const key = i + ',' + j;
    let s = this.seen.get(key);
    if (!s) {
      const x = i * CELL;
      const z = j * CELL;
      const h = this.gen.carve(x, z);
      this.paint(x, z, h, C);
      s = [Math.max(h, -0.1), C.r, C.g, C.b];
      this.seen.set(key, s);
    }
    return s;
  }

  /** Works through a few rows per frame, then swaps the sheet over in one go. */
  update(x: number, z: number, budget: number) {
    const ci = Math.round(x / CELL / SHIFT) * SHIFT;
    const cj = Math.round(z / CELL / SHIFT) * SHIFT;
    if (ci !== this.at[0] || cj !== this.at[1]) {
      this.at = [ci, cj];
      this.rows = Array.from({ length: N + 2 }, (_, r) => r - 1);
    }
    if (!this.rows.length) return;
    const t0 = performance.now();
    while (this.rows.length && performance.now() - t0 < budget) {
      const r = this.rows.pop()!;
      for (let i = -1; i <= N; i++) this.sample(ci - HALF + i, cj - HALF + r);
    }
    if (this.rows.length) return;
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const a = ci - HALF + i;
        const b = cj - HALF + j;
        const s = this.sample(a, b);
        const k = (j * N + i) * 3;
        const dx = (this.sample(a + 1, b)[0] - this.sample(a - 1, b)[0]) / (2 * CELL);
        const dz = (this.sample(a, b + 1)[0] - this.sample(a, b - 1)[0]) / (2 * CELL);
        const l = Math.hypot(dx, 1, dz);
        this.pos.set([a * CELL, s[0], b * CELL], k);
        this.nor.set([-dx / l, 1 / l, -dz / l], k);
        this.col.set([s[1], s[2], s[3]], k);
      }
    for (const name of ['position', 'normal', 'color']) this.geo.attributes[name].needsUpdate = true;
    if (this.seen.size > 40000) this.seen.clear();
  }
}
const C = new THREE.Color();
