import { clamp, fbm, hash2, hashString, lerp, noise2, rand2, smoothstep } from './noise.ts';

// The whole world is a pure function of its seed. The server and every client run
// this same file, so terrain never has to be sent over the network.

export const CHUNK = 64;
export const CELL = 2; // metres between height samples
export const GRID = CHUNK / CELL + 1; // 33
export const REGION = 256; // one landmark per region cell
export const HEARTH_R = 46; // sanctuary radius around the origin
export const HEARTH_Y = 7;
export const RING = { x: 0, z: -94, r: 19, y: 7 }; // the duelling ring
export const WORLD_LIMIT = 24000;

export type Biome = 0 | 1 | 2 | 3 | 4;
export const BIOMES = ['Lowmeadow', 'Copperwood', 'Glass Dunes', 'Pale Reach', 'Mirefen'] as const;
export const MEADOW = 0;
export const COPPER = 1;
export const DUNES = 2;
export const FROST = 3;
export const MIRE = 4;

export type PropType = 'tree' | 'rock' | 'small';
export interface Prop {
  type: PropType;
  biome: Biome;
  x: number;
  y: number;
  z: number;
  s: number;
  rot: number;
  r: number; // collision radius, 0 = walk through
  top: number; // world height at which the collider ends
}

export type LandmarkKind = 'shrine' | 'beacon' | 'den';
export interface Landmark {
  key: string;
  kind: LandmarkKind;
  el: number; // element for shrines, -1 otherwise
  x: number;
  y: number;
  z: number;
  name: string;
}

export interface Climate {
  w: [number, number, number, number, number];
  biome: Biome;
}

const NAME_A = ['Hollow', 'Thistle', 'Amber', 'Sable', 'Marrow', 'Cinder', 'Quill', 'Fennel', 'Drift', 'Juniper', 'Lark', 'Tallow', 'Bracken', 'Osier', 'Wren', 'Copper'];
const NAME_B = ['reach', 'moor', 'fold', 'step', 'watch', 'barrow', 'mere', 'rise', 'crook', 'haven', 'spur', 'gate', 'lea', 'tor', 'wick', 'fell'];

// The eight regions touching the Hearth are fixed so every newcomer has all five
// shrines and a few beacons within walking distance.
const NEAR: Record<string, { kind: LandmarkKind; el: number }> = {
  '1,0': { kind: 'shrine', el: 0 },
  '-1,0': { kind: 'shrine', el: 1 },
  '0,1': { kind: 'shrine', el: 2 },
  '1,1': { kind: 'shrine', el: 3 },
  '-1,1': { kind: 'shrine', el: 4 },
  '1,-1': { kind: 'beacon', el: -1 },
  '-1,-1': { kind: 'beacon', el: -1 },
  '0,-1': { kind: 'den', el: -1 },
};

class Lru<V> {
  private map = new Map<string, V>();
  private max: number;
  constructor(max: number) {
    this.max = max;
  }
  get(k: string): V | undefined {
    const v = this.map.get(k);
    if (v !== undefined) {
      this.map.delete(k);
      this.map.set(k, v);
    }
    return v;
  }
  set(k: string, v: V) {
    this.map.set(k, v);
    if (this.map.size > this.max) this.map.delete(this.map.keys().next().value!);
  }
}

export const realmSeed = (realm: string) => hashString('wickwild:' + realm);

export class WorldGen {
  readonly seed: number;
  private heights: Lru<Float32Array>;
  private props: Lru<Prop[]>;
  private marks = new Map<string, Landmark | null>();
  private lastKey = '';
  private lastGrid: Float32Array | null = null;

  constructor(seed: number, cacheChunks = 700) {
    this.seed = seed | 0;
    this.heights = new Lru(cacheChunks);
    this.props = new Lru(cacheChunks);
  }

  /** Terrain before landmarks are carved in. */
  private raw(x: number, z: number): number {
    const s = this.seed;
    let h = 10 + fbm(s + 1, x / 560, z / 560, 3) * 34;
    const mask = smoothstep(0.05, 0.5, noise2(s + 2, x / 780, z / 780));
    if (mask > 0) {
      const r = 1 - Math.abs(noise2(s + 3, x / 230, z / 230));
      h += mask * r * r * r * 66;
    }
    h += noise2(s + 4, x / 74, z / 74) * 4 + noise2(s + 5, x / 24, z / 24) * 0.9;
    const terr = smoothstep(0, 0.35, noise2(s + 6, x / 460, z / 460)) * 0.75;
    if (terr > 0 && h > 2) {
      const step = 6;
      const t = h / step;
      const f = Math.floor(t);
      h = lerp(h, (f + smoothstep(0.35, 0.95, t - f)) * step, terr);
    }
    if (h < 0) h = Math.max(h * 0.6, -9);
    return h;
  }

  /** Exact height function. Gameplay uses groundAt, which matches the mesh. */
  carve(x: number, z: number): number {
    let h = this.raw(x, z);
    const d = Math.hypot(x, z);
    if (d < 130) h = lerp(HEARTH_Y, h, smoothstep(HEARTH_R + 4, 130, d));
    const dr = Math.hypot(x - RING.x, z - RING.z);
    if (dr < 48) h = lerp(RING.y, h, smoothstep(RING.r + 3, 48, dr));
    const m = this.landmarkIn(Math.floor((x + REGION / 2) / REGION), Math.floor((z + REGION / 2) / REGION));
    if (m) {
      const dm = Math.hypot(x - m.x, z - m.z);
      if (dm < 32) h = lerp(m.y, h, smoothstep(12, 32, dm));
    }
    return h;
  }

  landmarkIn(i: number, j: number): Landmark | null {
    if (i === 0 && j === 0) return null;
    const key = i + ',' + j;
    const hit = this.marks.get(key);
    if (hit !== undefined) return hit;
    const s = this.seed + 77;
    const fixed = NEAR[key];
    let kind: LandmarkKind;
    let el = -1;
    if (fixed) {
      kind = fixed.kind;
      el = fixed.el;
    } else {
      const roll = rand2(s, i, j);
      if (roll < 0.38) kind = 'beacon';
      else if (roll < 0.56) {
        kind = 'shrine';
        el = hash2(s + 1, i, j) % 5;
      } else if (roll < 0.8) kind = 'den';
      else {
        this.marks.set(key, null);
        return null;
      }
    }
    // Prefer dry, walkable ground; a fixed landmark is raised out of water if needed.
    let best: { x: number; z: number; h: number } | null = null;
    for (let k = 0; k < 10; k++) {
      const x = i * REGION + (rand2(s + 10 + k, i, j) - 0.5) * (REGION - 90);
      const z = j * REGION + (rand2(s + 40 + k, i, j) - 0.5) * (REGION - 90);
      const h = this.raw(x, z);
      if (h > 2.5 && h < 42) {
        best = { x, z, h };
        break;
      }
      if (!best || Math.abs(h - 10) < Math.abs(best.h - 10)) best = { x, z, h };
    }
    let out: Landmark | null = null;
    if (best && (fixed || (best.h > 2.5 && best.h < 42))) {
      const n = hash2(s + 3, i, j);
      out = {
        key,
        kind,
        el,
        x: Math.round(best.x),
        y: clamp(Math.round(best.h), 3, 42),
        z: Math.round(best.z),
        name: NAME_A[n % 16] + NAME_B[(n >>> 8) % 16],
      };
    }
    this.marks.set(key, out);
    return out;
  }

  landmarksNear(x: number, z: number, radius: number): Landmark[] {
    const out: Landmark[] = [];
    const a = Math.floor((x - radius + REGION / 2) / REGION);
    const b = Math.floor((x + radius + REGION / 2) / REGION);
    const c = Math.floor((z - radius + REGION / 2) / REGION);
    const d = Math.floor((z + radius + REGION / 2) / REGION);
    for (let i = a; i <= b; i++)
      for (let j = c; j <= d; j++) {
        const m = this.landmarkIn(i, j);
        if (m && Math.hypot(m.x - x, m.z - z) <= radius) out.push(m);
      }
    return out;
  }

  climate(x: number, z: number): Climate {
    const s = this.seed;
    const near = smoothstep(90, 330, Math.hypot(x, z));
    const t = (noise2(s + 20, x / 760, z / 760) + noise2(s + 21, x / 190, z / 190) * 0.12) * near;
    const m = (noise2(s + 22, x / 640, z / 640) + noise2(s + 23, x / 170, z / 170) * 0.12) * near;
    const cold = 1 - smoothstep(-0.24, -0.15, t);
    const hot = smoothstep(0.12, 0.2, t);
    const dry = 1 - smoothstep(-0.05, 0.03, m);
    const wet = smoothstep(0.13, 0.22, m);
    const rest = Math.max(0, 1 - cold - hot);
    const w: Climate['w'] = [rest * (1 - wet), hot * (1 - dry), hot * dry, cold, rest * wet];
    let biome = 0;
    for (let i = 1; i < 5; i++) if (w[i] > w[biome]) biome = i;
    return { w, biome: biome as Biome };
  }

  /** 33x33 heights for a chunk, row-major by z. */
  chunkHeights(cx: number, cz: number): Float32Array {
    const key = cx + ',' + cz;
    if (key === this.lastKey) return this.lastGrid!;
    let g = this.heights.get(key);
    if (!g) {
      g = new Float32Array(GRID * GRID);
      for (let j = 0; j < GRID; j++)
        for (let i = 0; i < GRID; i++) g[j * GRID + i] = this.carve(cx * CHUNK + i * CELL, cz * CHUNK + j * CELL);
      this.heights.set(key, g);
    }
    this.lastKey = key;
    this.lastGrid = g;
    return g;
  }

  /** Height of the rendered triangle under (x, z). */
  groundAt(x: number, z: number): number {
    const cx = Math.floor(x / CHUNK);
    const cz = Math.floor(z / CHUNK);
    const g = this.chunkHeights(cx, cz);
    const u = (x - cx * CHUNK) / CELL;
    const v = (z - cz * CHUNK) / CELL;
    const i = Math.min(GRID - 2, Math.floor(u));
    const j = Math.min(GRID - 2, Math.floor(v));
    const fu = u - i;
    const fv = v - j;
    const k = j * GRID + i;
    const h10 = g[k + 1];
    const h01 = g[k + GRID];
    if (fu + fv < 1) {
      const h00 = g[k];
      return h00 + (h10 - h00) * fu + (h01 - h00) * fv;
    }
    const h11 = g[k + GRID + 1];
    return h11 + (h01 - h11) * (1 - fu) + (h10 - h11) * (1 - fv);
  }

  slopeAt(x: number, z: number): number {
    const a = this.groundAt(x + 1, z) - this.groundAt(x - 1, z);
    const b = this.groundAt(x, z + 1) - this.groundAt(x, z - 1);
    return Math.hypot(a, b) / 2;
  }

  propsIn(cx: number, cz: number): Prop[] {
    const key = cx + ',' + cz;
    const hit = this.props.get(key);
    if (hit) return hit;
    const out: Prop[] = [];
    const s = this.seed + 500;
    const n = CHUNK / 8;
    const marks = this.landmarksNear(cx * CHUNK + 32, cz * CHUNK + 32, 70);
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const gi = cx * n + i;
        const gj = cz * n + j;
        const x = gi * 8 + 1 + rand2(s, gi, gj) * 6;
        const z = gj * 8 + 1 + rand2(s + 1, gi, gj) * 6;
        const d = Math.hypot(x, z);
        if (d < HEARTH_R - 6 || Math.hypot(x - RING.x, z - RING.z) < RING.r + 7) continue;
        if (Math.abs(x) < 7 && z < -30 && z > -80) continue; // path to the ring
        if (marks.some((m) => Math.hypot(m.x - x, m.z - z) < 14)) continue;
        const y = this.groundAt(x, z);
        if (y < 0.9 || this.slopeAt(x, z) > 0.95) continue;
        const { biome } = this.climate(x, z);
        const clump = noise2(s + 2, x / 62, z / 62);
        const roll = rand2(s + 3, gi, gj);
        const sz = rand2(s + 4, gi, gj);
        const rot = rand2(s + 5, gi, gj) * Math.PI * 2;
        const treeP = [0.16, 0.34, 0.06, 0.2, 0.2][biome] * smoothstep(-0.35, 0.3, clump) * (y > 48 ? 0.2 : 1);
        if (roll < treeP) {
          const sc = 0.8 + sz * 0.75;
          out.push({ type: 'tree', biome, x, y, z, s: sc, rot, r: 0.55 * sc, top: y + 6.5 * sc });
        } else if (roll < treeP + 0.055) {
          const sc = 0.6 + sz * sz * 2.1;
          out.push({ type: 'rock', biome, x, y, z, s: sc, rot, r: 1.05 * sc, top: y + 1.25 * sc });
        } else if (roll < treeP + 0.2) {
          out.push({ type: 'small', biome, x, y, z, s: 0.7 + sz * 0.7, rot, r: 0, top: y });
        }
      }
    this.props.set(key, out);
    return out;
  }

  /** Calls fn for every solid prop whose chunk touches the given circle. */
  eachSolid(x: number, z: number, radius: number, fn: (p: Prop) => void) {
    const a = Math.floor((x - radius) / CHUNK);
    const b = Math.floor((x + radius) / CHUNK);
    const c = Math.floor((z - radius) / CHUNK);
    const d = Math.floor((z + radius) / CHUNK);
    for (let i = a; i <= b; i++)
      for (let j = c; j <= d; j++) for (const p of this.propsIn(i, j)) if (p.r > 0) fn(p);
  }
}

export const inHearth = (x: number, z: number) => x * x + z * z < HEARTH_R * HEARTH_R;
export const inRing = (x: number, z: number) => Math.hypot(x - RING.x, z - RING.z) < RING.r;
