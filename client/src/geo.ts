import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { rng } from '../../shared/noise.ts';
import { surfaced } from './detail.ts';
import { LAYER, type LayerName } from './surface/index.ts';

// Helpers for building low-poly models out of coloured primitives.

export interface Part {
  g: THREE.BufferGeometry;
  c: number;
  p?: [number, number, number];
  r?: [number, number, number];
  s?: number | [number, number, number];
  /** random vertex displacement for a hand-cut look */
  j?: number;
  /** 0..1 how much this part sways in the wind */
  sway?: number;
  /** Cover the shape in cut-paper leaves: how many, how long, and how far they hang (0 to 1). */
  leaf?: { n: number; size: number; hang?: number };
  /** which painted surface it wears; none leaves it plain */
  m?: LayerName;
  /** lay the surface at two and a half times its size, for big shapes where its pattern would repeat too often */
  wide?: boolean;
}

const col = new THREE.Color();

/**
 * Bake parts into one non-indexed geometry with vertex colours. `leafy` scales
 * how many leaves are cut: 1 for close up, a small fraction for far away.
 */
export function build(parts: Part[], seed = 1, leafy = 1): THREE.BufferGeometry {
  const rand = rng(seed);
  const out = parts.map(({ g, c, p, r, s, j, sway, leaf, m: wear, wide }) => {
    let q = g.index ? g.toNonIndexed() : g.clone();
    for (const k of Object.keys(q.attributes)) if (k !== 'position') q.deleteAttribute(k);
    const pos = q.attributes.position as THREE.BufferAttribute;
    if (j) {
      // Move coincident vertices together so faces stay joined.
      const seen = new Map<string, [number, number, number]>();
      for (let i = 0; i < pos.count; i++) {
        const key = [pos.getX(i), pos.getY(i), pos.getZ(i)].map((v) => Math.round(v * 1000) | 0).join();
        let d = seen.get(key);
        if (!d) seen.set(key, (d = [(rand() - 0.5) * j, (rand() - 0.5) * j, (rand() - 0.5) * j]));
        pos.setXYZ(i, pos.getX(i) + d[0], pos.getY(i) + d[1], pos.getZ(i) + d[2]);
      }
    }
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(...(p ?? [0, 0, 0])),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(...(r ?? [0, 0, 0]))),
      typeof s === 'number' ? new THREE.Vector3(s, s, s) : new THREE.Vector3(...(s ?? [1, 1, 1])),
    );
    q.applyMatrix4(m);
    const colors = new Float32Array(pos.count * 3);
    const sw = new Float32Array(pos.count);
    for (let f = 0; f < pos.count; f += 3) {
      col.setHex(c).offsetHSL(0, 0, (rand() - 0.5) * 0.05);
      for (let k = 0; k < 3; k++) {
        col.toArray(colors, (f + k) * 3);
        sw[f + k] = sway ?? 0;
      }
    }
    q.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    q.setAttribute('sway', new THREE.BufferAttribute(sw, 1));
    q.setAttribute('leaf', new THREE.BufferAttribute(new Float32Array(pos.count), 1));
    q.setAttribute('rib', new THREE.BufferAttribute(new Float32Array(pos.count), 1));
    q.setAttribute('mat', new THREE.BufferAttribute(new Float32Array(pos.count).fill(wear ? LAYER[wear] + (wide ? 0.25 : 0) : -1), 1));
    q.computeVertexNormals();
    return leaf ? foliage(q, c, new THREE.Vector3().setFromMatrixPosition(m), sway ?? 0, leaf, leafy, rand) : q;
  });
  return mergeGeometries(out)!;
}

/** Wrap a shape in leaves. Normals point out from its centre, so the whole clump shades as one soft volume. */
function foliage(core: THREE.BufferGeometry, tint: number, mid: THREE.Vector3, sway: number, leaf: NonNullable<Part['leaf']>, leafy: number, rand: () => number) {
  const pos = core.attributes.position as THREE.BufferAttribute;
  const nor = core.attributes.normal as THREE.BufferAttribute;
  const colr = core.attributes.color as THREE.BufferAttribute;
  const tris = pos.count / 3;
  const v = new THREE.Vector3();
  const N = new THREE.Vector3();
  const D = new THREE.Vector3();
  const S = new THREE.Vector3();
  const [A, B, C] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  // Light from above, gloom underneath.
  const shade = (ny: number) => 0.58 + 0.5 * (ny * 0.5 + 0.5) ** 1.3;
  const close = leafy > 0.5;
  const P: number[] = [];
  const NN: number[] = [];
  const CC: number[] = [];
  const RIB: number[] = [];
  // Pick faces by area, or the small ones end up overgrown.
  const areas: number[] = [];
  let area = 0;
  for (let t = 0; t < tris; t++) {
    A.fromBufferAttribute(pos, t * 3);
    B.fromBufferAttribute(pos, t * 3 + 1).sub(A);
    C.fromBufferAttribute(pos, t * 3 + 2).sub(A);
    areas.push((area += B.cross(C).length()));
  }
  const n = Math.max(6, Math.round(leaf.n * leafy));
  const size = leaf.size * (close ? 1 : 1.9);
  for (let i = 0; i < n; i++) {
    const pick = rand() * area;
    let t = areas.findIndex((a) => a >= pick);
    if (t < 0) t = tris - 1;
    let u = rand();
    let w = rand();
    if (u + w > 1) [u, w] = [1 - u, 1 - w];
    A.fromBufferAttribute(pos, t * 3);
    B.fromBufferAttribute(pos, t * 3 + 1).sub(A);
    C.fromBufferAttribute(pos, t * 3 + 2).sub(A);
    v.copy(A).addScaledVector(B, u).addScaledVector(C, w);
    N.copy(v).sub(mid);
    N.y += 0.25 * N.length();
    N.normalize();
    // Lie along the surface, lifted and turned at random.
    D.set(rand() - 0.5, rand() - 0.5, rand() - 0.5).cross(N).normalize().addScaledVector(N, 0.25 + rand() * 0.75);
    D.y -= leaf.hang ?? 0;
    D.normalize();
    S.copy(D).cross(N).normalize();
    const L = size * (0.65 + rand() * 0.7);
    const W = L * 0.36;
    v.addScaledVector(N, -L * 0.25);
    col.setHex(tint).offsetHSL((rand() - 0.5) * 0.035, (rand() - 0.5) * 0.12, (rand() - 0.5) * 0.09);
    const k = shade(N.y);
    const tip = v.clone().addScaledVector(D, L);
    const belly = v.clone().addScaledVector(D, L * 0.45).addScaledVector(N, -L * 0.1);
    const left = belly.clone().addScaledVector(S, W);
    const right = belly.addScaledVector(S, -W);
    // rib is 0 along the middle of the leaf and 1 at its two side corners, which draws the vein.
    for (const [q, b, rib] of [[v, 0.82, 0], [right, 0.98, 1], [tip, 1.12, 0], [v, 0.82, 0], [tip, 1.12, 0], [left, 0.98, 1]] as const) {
      RIB.push(rib);
      P.push(q.x, q.y, q.z);
      NN.push(N.x, N.y, N.z);
      CC.push(col.r * k * b, col.g * k * b, col.b * k * b);
    }
  }
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    N.copy(v).sub(mid);
    N.y += 0.25 * N.length();
    N.normalize();
    nor.setXYZ(i, N.x, N.y, N.z);
    // Up close the core is only seen between leaves, so sink it into shadow.
    const k = shade(N.y) * (close ? 0.62 : 1);
    colr.setXYZ(i, colr.getX(i) * k, colr.getY(i) * k, colr.getZ(i) * k);
    if (close) pos.setXYZ(i, v.x + (mid.x - v.x) * 0.1, v.y + (mid.y - v.y) * 0.1, v.z + (mid.z - v.z) * 0.1);
  }
  const cards = new THREE.BufferGeometry();
  const count = P.length / 3;
  cards.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
  cards.setAttribute('color', new THREE.BufferAttribute(new Float32Array(CC), 3));
  cards.setAttribute('sway', new THREE.BufferAttribute(new Float32Array(count).fill(sway), 1));
  cards.setAttribute('leaf', new THREE.BufferAttribute(new Float32Array(count).fill(1), 1));
  cards.setAttribute('rib', new THREE.BufferAttribute(new Float32Array(RIB), 1));
  cards.setAttribute('mat', new THREE.BufferAttribute(new Float32Array(count).fill(-1), 1));
  cards.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(NN), 3));
  return mergeGeometries([core, cards])!;
}

export const ico = (r: number, d = 0) => new THREE.IcosahedronGeometry(r, d);
export const cyl = (a: number, b: number, h: number, n = 6) => new THREE.CylinderGeometry(a, b, h, n);
export const cone = (r: number, h: number, n = 6) => new THREE.ConeGeometry(r, h, n);
export const box = (x: number, y: number, z: number) => new THREE.BoxGeometry(x, y, z);
export const dode = (r: number) => new THREE.DodecahedronGeometry(r);

export const wind = { value: 0 };

/** Two-sided foliage should shade by the plant's shape, not by which way each scrap of paper faces. */
export const SOFT_NORMAL = 'float faceDirection = 1.0; vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;';

/** Light that wraps around leaves, plus the glow when the sun is behind them. `k` names the float that says how leafy a spot is. */
export const leafLight = (k: string, glow: number) => `
  void RE_Direct_Leaf(const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in LambertMaterial material, inout ReflectedLight reflectedLight) {
    float nl = dot(geometryNormal, directLight.direction);
    float wrap = mix(saturate(nl), saturate(nl * 0.55 + 0.45), ${k});
    float through = pow(saturate(dot(geometryViewDir, -directLight.direction)), 3.0) * ${k} * ${glow.toFixed(2)};
    vec3 lit = BRDF_Lambert(material.diffuseColor);
    reflectedLight.directDiffuse += directLight.color * (wrap * lit + through * lit * vec3(1.25, 1.15, 0.55));
  }
  #undef RE_Direct
  #define RE_Direct RE_Direct_Leaf`;

/** Vertex-coloured material that sways with the shared wind clock. Normals come from the geometry. */
export function swayMaterial(amount = 0.12) {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uWind = wind;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uWind;\nattribute float sway, leaf, rib;\nvarying float vLeaf, vRib;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec3 ip = vec3(instanceMatrix[3][0], 0.0, instanceMatrix[3][2]);
        #else
          vec3 ip = vec3(0.0);
        #endif
        vLeaf = leaf;
        vRib = rib;
        float gust = sin(uWind * 1.3 + ip.x * 0.11 + ip.z * 0.07) + 0.5 * sin(uWind * 2.9 + ip.x * 0.31);
        float flutter = leaf * sin(uWind * 5.5 + position.x * 7.0 + position.y * 5.0 + ip.z) * 0.035;
        transformed.x += gust * sway * ${amount.toFixed(3)} + flutter;
        transformed.z += gust * sway * ${(amount * 0.6).toFixed(3)};
        transformed.y += flutter;`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vLeaf, vRib;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        if (vLeaf > 0.5) {
          // A dark vein down the middle and a lit edge make each scrap read as a leaf. Both fade once the leaf is only a few pixels wide.
          float px = fwidth(vRib);
          float seen = 1.0 - smoothstep(0.1, 0.3, px);
          diffuseColor.rgb *= 1.0 - (1.0 - smoothstep(0.03, 0.05 + px * 1.5, vRib)) * 0.34 * seen;
          diffuseColor.rgb *= 1.0 + (smoothstep(0.5, 0.95, vRib) * 0.2 - 0.05) * seen;
        }`,
      )
      .replace('#include <lights_lambert_pars_fragment>', '#include <lights_lambert_pars_fragment>' + leafLight('vLeaf', 1.1))
      .replace('#include <normal_fragment_begin>', SOFT_NORMAL);
  };
  m.customProgramCacheKey = () => 'sway' + amount;
  return surfaced(m);
}
