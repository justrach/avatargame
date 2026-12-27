import * as THREE from 'three';
import { lerp, noise2, smoothstep } from '../../shared/noise.ts';
import { CELL, CHUNK, GRID, HEARTH_R, RING, type Biome, type Prop, type WorldGen } from '../../shared/world.ts';
import { noiseTex, TINT_GLSL } from './atmosphere.ts';
import { SURF_GLSL, surfaceUniforms } from './detail.ts';
import { build, cone, cyl, dode, ico, swayMaterial, type Part } from './geo.ts';
import { Grass, type GrassQuality } from './grass.ts';
import { waterMesh } from './water.ts';

const GROUND = [0x6b9343, 0xb0803c, 0xe3b877, 0xdce8f5, 0x4c7d63].map((c) => new THREE.Color(c));
const GROUND_ALT = [0x8ba950, 0x9a5c30, 0xd49a5e, 0xbccfe8, 0x3b6654].map((c) => new THREE.Color(c));
const ROCK = [0x837b84, 0x86695d, 0xb87f5e, 0x8794ad, 0x56666a].map((c) => new THREE.Color(c));
const SAND = new THREE.Color(0xe2cd98);
const SNOW = new THREE.Color(0xf1f6fd);
const PATH = new THREE.Color(0xbf9f6b);
const PAVE = new THREE.Color(0xa89c8c);
const BED = new THREE.Color(0x55745f);

const TREES: Part[][] = [
  [
    { g: cyl(0.16, 0.3, 2.6, 5), c: 0x6b4a36, p: [0, 1.3, 0], j: 0.08, m: 'bark' },
    { g: ico(1.55, 1), c: 0x5c9a3a, p: [0, 3.5, 0], j: 0.35, sway: 0.6, leaf: { n: 210, size: 0.5 } },
    { g: ico(1.1, 1), c: 0x84ba48, p: [0.8, 4.4, 0.3], j: 0.3, sway: 0.9, leaf: { n: 110, size: 0.46 } },
    { g: ico(0.95, 1), c: 0x72ab41, p: [-0.8, 4.2, -0.4], j: 0.3, sway: 0.9, leaf: { n: 90, size: 0.46 } },
  ],
  [
    { g: cyl(0.12, 0.26, 3.6, 5), c: 0xd9cdb8, p: [0, 1.8, 0], j: 0.08, m: 'bark' },
    { g: ico(1.35, 1), c: 0xd2602a, p: [0, 4, 0], s: [1, 0.75, 1], j: 0.35, sway: 0.7, leaf: { n: 170, size: 0.46 } },
    { g: ico(1.05, 1), c: 0xe88a32, p: [0.4, 5, 0.2], s: [1, 0.8, 1], j: 0.3, sway: 1, leaf: { n: 110, size: 0.42 } },
    { g: ico(0.8, 1), c: 0xf0ae44, p: [-0.3, 5.8, 0], j: 0.25, sway: 1.2, leaf: { n: 70, size: 0.4 } },
  ],
  [
    { g: cyl(0.1, 0.5, 5, 5), c: 0x6fc7bd, p: [0, 2.5, 0], r: [0.1, 0, 0.06], m: 'crystal' },
    { g: cyl(0.05, 0.34, 3.2, 5), c: 0x93ded0, p: [0.6, 1.5, 0.2], r: [0, 0, -0.42], m: 'crystal' },
    { g: cyl(0.05, 0.3, 2.4, 5), c: 0x57aeb0, p: [-0.5, 1.1, -0.2], r: [0.2, 0, 0.5], m: 'crystal' },
  ],
  [
    { g: cyl(0.15, 0.26, 1.6, 5), c: 0x59485a, p: [0, 0.8, 0], m: 'bark' },
    { g: cone(1.6, 2.4, 9), c: 0x4d7f8c, p: [0, 2.3, 0], j: 0.18, sway: 0.3, leaf: { n: 200, size: 0.46, hang: 0.9 } },
    { g: cone(1.25, 2.1, 9), c: 0x7fb0bd, p: [0, 3.7, 0], j: 0.15, sway: 0.5, leaf: { n: 140, size: 0.42, hang: 0.9 } },
    { g: cone(0.8, 1.8, 8), c: 0xe6f1f7, p: [0, 5.1, 0], j: 0.1, sway: 0.8, leaf: { n: 80, size: 0.36, hang: 0.9 } },
  ],
  [
    { g: cyl(0.22, 0.42, 4, 6), c: 0xcbbfae, p: [0, 2, 0], r: [0.05, 0, 0.05], j: 0.1, m: 'bark' },
    { g: new THREE.SphereGeometry(1.9, 9, 5, 0, Math.PI * 2, 0, Math.PI / 2), c: 0x7d3f73, p: [0.15, 3.9, 0.1], s: [1, 0.75, 1], j: 0.12, sway: 0.25, m: 'cap' },
    { g: cyl(1.85, 0.5, 0.4, 9), c: 0xe9a9c4, p: [0.15, 3.75, 0.1], sway: 0.25, m: 'thatch' },
  ],
];

const SMALL: Part[][] = [
  [
    { g: cyl(0.02, 0.03, 0.5, 3), c: 0x5b8a3b, p: [0, 0.25, 0], sway: 0.4 },
    { g: ico(0.13), c: 0xf6f0dc, p: [0, 0.55, 0], sway: 1 },
    { g: cyl(0.02, 0.03, 0.36, 3), c: 0x5b8a3b, p: [0.28, 0.18, 0.1], sway: 0.4 },
    { g: ico(0.11), c: 0xf2b33d, p: [0.28, 0.4, 0.1], sway: 1 },
  ],
  [0, 1, 2, 3, 4].map((i) => ({ g: cone(0.12, 0.9, 3), c: i % 2 ? 0xb5532c : 0xd98a3b, p: [Math.sin(i * 1.26) * 0.2, 0.36, Math.cos(i * 1.26) * 0.2], r: [Math.cos(i * 1.26) * 0.6, 0, -Math.sin(i * 1.26) * 0.6], sway: 0.6, m: 'thatch' }) as Part),
  [
    { g: cone(0.16, 0.9, 4), c: 0x8fe0d6, p: [0, 0.4, 0], r: [0, 0, 0.2], m: 'crystal' },
    { g: cone(0.12, 0.6, 4), c: 0x6cc3c4, p: [0.22, 0.25, 0.1], r: [0, 0, -0.4], m: 'crystal' },
  ],
  [
    { g: dode(0.3), c: 0xcfe2f2, p: [0, 0.15, 0] },
    { g: cone(0.12, 0.6, 4), c: 0xf2f8ff, p: [0.25, 0.25, 0], r: [0, 0, -0.3] },
  ],
  [
    { g: cyl(0.04, 0.06, 0.4, 4), c: 0xd8cdb8, p: [0, 0.2, 0], m: 'thatch' },
    { g: cone(0.2, 0.2, 6), c: 0x54e0c8, p: [0, 0.46, 0], m: 'cap' },
    { g: cyl(0.03, 0.05, 0.25, 4), c: 0xd8cdb8, p: [0.24, 0.12, 0.12], m: 'thatch' },
    { g: cone(0.14, 0.15, 6), c: 0x54e0c8, p: [0.24, 0.3, 0.12], m: 'cap' },
  ],
];

export interface Quality {
  view: number; // chunks
  grass: GrassQuality;
  /** how many chunks away trees keep all their leaves */
  leafy: number;
}

interface Chunk {
  cx: number;
  cz: number;
  lod: number;
  mesh: THREE.Mesh | null;
  water: THREE.Mesh | null;
  props: THREE.InstancedMesh[] | null;
}

/**
 * The ground. Broad colour comes from the vertices. Painted surfaces give it
 * its texture: each kind of ground is its own layer, and where two meet the
 * taller one shows, so tufts break up the edge of a path and paving ends stone
 * by stone. Slopes turn to rock, laid on from the side so its beds run level.
 */
function groundMaterial(): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, surfaceUniforms, { uNoise: noiseTex, uPath: { value: PATH }, uPave: { value: PAVE } });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 stone, kind; attribute vec4 land; varying vec3 vStone, vKind, vAt, vUp; varying vec4 vLand;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvStone = stone; vKind = kind; vLand = land; vAt = (modelMatrix * vec4(position, 1.0)).xyz; vUp = normal;');
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uNoise;
        uniform vec3 uPath, uPave;
        varying vec3 vStone, vKind, vAt, vUp; // kind: bare, snow, dune
        varying vec4 vLand; // paved, trodden, share of copperwood, share of mire
        ${TINT_GLSL}
        ${SURF_GLSL}
        const mat2 FAR_TURN = mat2(0.8, 0.6, -0.6, 0.8);
        // One kind of ground at two sizes: its own, and five times larger and turned, so far hills keep a pattern and nothing repeats in step.
        void lay(float L, float w, vec3 base, vec2 p, vec2 dx, vec2 dy, float farK, inout vec4 col, inout vec3 nh) {
          if (w < 0.004) return;
          float s = uSurfSpan[int(L)], f = s * 0.21;
          vec4 a = textureGrad(uSurfA, vec3(p * s, L), dx * s, dy * s);
          vec4 b = textureGrad(uSurfA, vec3(FAR_TURN * p * f, L), FAR_TURN * dx * f, FAR_TURN * dy * f);
          float tint = textureGrad(uSurfB, vec3(p * s, L), dx * s, dy * s).r;
          float h = a.b + (b.b - 0.5) * farK;
          // Height decides who wins where two kinds meet.
          float k = w * w * exp((h - 0.5) * 9.0);
          col += vec4(surfColor(base, L, a.a + (b.a - 0.5) * mix(0.35, 1.0, farK), tint), 1.0) * k;
          nh += vec3(a.rg * 2.0 - 1.0 + ((b.rg * 2.0 - 1.0) * FAR_TURN) * mix(0.3, 1.0, farK), h) * k;
        }
        float relief(vec2 p, float rock, vec2 wall) {
          float dune = vKind.z < 0.01 ? 0.0 : (sin(dot(p, vec2(1.9, 0.8)) + texture2D(uNoise, p / 31.0).r * 11.0) * 0.5 + 0.5) * 0.11 * vKind.z;
          if (uDetail > 0.5) return dune * (1.0 - rock);
          float grain = texture2D(uNoise, p / 5.3).a;
          float pebble = 1.0 - smoothstep(0.12, 0.42, texture2D(uNoise, p / 7.0).g);
          float soft = grain * 0.05 + pebble * 0.05 * vKind.x * (1.0 - vKind.z) + dune;
          float crag = texture2D(uNoise, wall * vec2(0.05, 0.16)).r * 0.55 + texture2D(uNoise, wall / 4.0).a * 0.12;
          return mix(soft * (1.0 - vKind.y * 0.6), crag, rock);
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec2 gp = vAt.xz;
        vec3 up = normalize(vUp);
        float dist = length(vFogDir);
        float near = 1.0 - smoothstep(25.0, 110.0, dist);
        float old = 1.0 - uDetail;
        vec3 dAx = dFdx(vAt), dAy = dFdy(vAt);
        vec4 n1 = texture2D(uNoise, gp / 97.0), n2 = texture2D(uNoise, gp / 17.0 + 0.37), n3 = texture2D(uNoise, gp / 3.7);
        vec2 wall = vec2(abs(up.x) > abs(up.z) ? gp.y : gp.x, vAt.y);
        float lush = clamp(1.0 - vKind.x - vKind.y - vKind.z, 0.0, 1.0);
        vec3 soil = diffuseColor.rgb;
        soil = mix(soil * (0.9 + 0.2 * n2.r), groundTint(soil, n1.r, n2.r), lush);
        if (old > 0.0) {
          soil *= 1.0 + (n3.a - 0.5) * 0.34 * near * (1.0 - vKind.y * 0.75) * old;
          soil *= 1.0 - 0.22 * near * vKind.x * (1.0 - vKind.z) * smoothstep(0.35, 0.6, texture2D(uNoise, gp / 7.0).g) * n2.r * old;
        }
        vec3 pathC = mix(soil, uPath * (0.9 + 0.2 * n2.r), 0.9), paveC = uPave * (0.9 + 0.2 * n2.r);
        float paved = vLand.x, path = max(vLand.y - vLand.x, 0.0);
        float farK = smoothstep(14.0, 70.0, dist);
        vec3 bumpSoft = vec3(0.0), bumpRock = vec3(0.0);
        float slope = 1.0 - up.y, rockH = 0.5, rockTone = 0.5, rockTint = 0.0;
        if (uDetail > 0.0) {
          float left = max(1.0 - paved - path, 0.0);
          float sand = left * clamp(max(vKind.x - vLand.y, 0.0) + vKind.z, 0.0, 1.0);
          left -= sand;
          float snow = left * vKind.y;
          left -= snow;
          float litter = left * vLand.z, mire = left * vLand.w;
          left = max(left - litter - mire, 0.0);
          vec4 col = vec4(0.0);
          vec3 nh = vec3(0.0);
          lay(0.0, left, soil, gp, dAx.xz, dAy.xz, farK, col, nh);
          lay(1.0, litter, soil, gp, dAx.xz, dAy.xz, farK, col, nh);
          lay(2.0, sand, soil, gp, dAx.xz, dAy.xz, farK, col, nh);
          lay(3.0, snow, soil, gp, dAx.xz, dAy.xz, farK, col, nh);
          lay(4.0, mire, soil, gp, dAx.xz, dAy.xz, farK, col, nh);
          lay(5.0, path, pathC, gp, dAx.xz, dAy.xz, farK, col, nh);
          lay(10.0, paved, paveC, gp, dAx.xz, dAy.xz, farK, col, nh);
          soil = col.rgb / max(col.a, 1e-5);
          nh /= max(col.a, 1e-5);
          bumpSoft = vec3(nh.x, 0.0, nh.y) * uDetail;
          if (slope > 0.09) {
            // Rock goes on from the two sides and never from above, so its beds stay level.
            float s = uSurfSpan[6], f = s * 0.19;
            vec2 aw = pow(abs(up.xz) + 1e-4, vec2(6.0));
            aw /= aw.x + aw.y;
            vec4 q = vec4(0.0);
            float got = 0.0;
            if (aw.x > 0.04) {
              vec4 t = textureGrad(uSurfA, vec3(vAt.zy * s, 6.0), dAx.zy * s, dAy.zy * s);
              // Where the two sides meet, the prouder stone wins outright rather than both showing through each other.
              float k = aw.x * exp((t.b - 0.5) * 7.0);
              q += t * k;
              rockTint += textureGrad(uSurfB, vec3(vAt.zy * s, 6.0), dAx.zy * s, dAy.zy * s).r * k;
              bumpRock += vec3(0.0, t.g * 2.0 - 1.0, t.r * 2.0 - 1.0) * k;
              got += k;
            }
            if (aw.y > 0.04) {
              vec4 t = textureGrad(uSurfA, vec3(vAt.xy * s, 6.0), dAx.xy * s, dAy.xy * s);
              float k = aw.y * exp((t.b - 0.5) * 7.0);
              q += t * k;
              rockTint += textureGrad(uSurfB, vec3(vAt.xy * s, 6.0), dAx.xy * s, dAy.xy * s).r * k;
              bumpRock += vec3(t.r * 2.0 - 1.0, t.g * 2.0 - 1.0, 0.0) * k;
              got += k;
            }
            bool side = aw.x > aw.y;
            vec4 t = side ? textureGrad(uSurfA, vec3(vAt.zy * f, 6.0), dAx.zy * f, dAy.zy * f) : textureGrad(uSurfA, vec3(vAt.xy * f, 6.0), dAx.xy * f, dAy.xy * f);
            vec2 tn = (t.rg * 2.0 - 1.0) * mix(0.35, 1.0, farK);
            rockH = q.b / got + (t.b - 0.5) * farK;
            rockTone = q.a / got + (t.a - 0.5) * mix(0.4, 1.0, farK);
            rockTint /= got;
            bumpRock = (bumpRock / got + (side ? vec3(0.0, tn.y, tn.x) : vec3(tn.x, tn.y, 0.0))) * uDetail;
          }
        } else {
          soil = mix(mix(soil, pathC, path), paveC, paved);
        }
        float rock = smoothstep(0.2, 0.27, slope + (n2.r - 0.5) * 0.16 + (n3.a - 0.5) * 0.07 * old + (rockH - 0.5) * 0.09);
        float strata = texture2D(uNoise, wall * vec2(0.012, 0.21)).r;
        vec3 stone = vStone * mix(0.6 + 0.62 * strata, 0.8 + 0.4 * strata, uDetail) * (0.88 + 0.24 * mix(n3.a, 0.5, uDetail));
        stone = surfColor(stone, 6.0, rockTone, rockTint);
        // Moss and snow settle on ledges.
        stone = mix(stone, soil, smoothstep(0.55, 0.8, n2.r) * smoothstep(0.42, 0.3, slope) * 0.7);
        diffuseColor.rgb = mix(soil, stone, rock);
        float wet = 1.0 - smoothstep(-0.05, 0.75, vAt.y + (n2.r - 0.5) * 0.5);
        diffuseColor.rgb *= mix(vec3(1.0), vec3(0.6, 0.63, 0.66), wet);`,
      )
      .replace(
        '#include <normal_fragment_begin>',
        `float faceDirection = 1.0;
        const float RE = 0.09;
        float r0 = relief(gp, rock, wall);
        vec2 grad = vec2(relief(gp + vec2(RE, 0.0), rock, wall + vec2(0.0, 0.0)), relief(gp + vec2(0.0, RE), rock, wall + vec2(RE, 0.0))) - r0;
        vec3 soft = normalize((viewMatrix * vec4(normalize(up - vec3(grad.x, 0.0, grad.y) / RE * 0.62 * near) + bumpSoft, 0.0)).xyz);
        // Rock keeps the sharp facets of the mesh.
        vec3 facet = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
        vec3 hard = normalize(mix((viewMatrix * vec4(normalize(up - vec3(grad.x, 0.0, grad.y) / RE * 0.62 * near), 0.0)).xyz, facet, 0.72) + (viewMatrix * vec4(bumpRock, 0.0)).xyz);
        vec3 normal = normalize(mix(soft, hard, rock));
        vec3 nonPerturbedNormal = normal;`,
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        float sunny = max(max(reflectedLight.directDiffuse.r, reflectedLight.directDiffuse.g), reflectedLight.directDiffuse.b);
        float glitter = pow(texture2D(uNoise, gp * 1.3 + vFogDir.xz * 0.02).a, 9.0) * 5.0 * vKind.y * near * (1.0 - rock);
        reflectedLight.directDiffuse += vec3(0.9, 0.95, 1.0) * glitter * sunny;
        if (vAt.y < 0.0) {
          vec2 cp = gp / 6.0;
          float web = min(texture2D(uNoise, cp + skMisc.y * vec2(0.013, 0.008)).g, texture2D(uNoise, cp * 1.17 - skMisc.y * vec2(0.01, 0.014)).g + 0.08);
          reflectedLight.directDiffuse *= 1.0 + smoothstep(0.42, 0.85, web) * 1.6 * smoothstep(0.0, -0.6, vAt.y) * near;
        }`,
      );
  };
  return m;
}

export class Terrain {
  private gen: WorldGen;
  private root = new THREE.Group();
  private chunks = new Map<string, Chunk>();
  private q: Quality;
  private groundMat = groundMaterial();
  private propMat = swayMaterial();
  private treeGeo = TREES.map((p, i) => build(p, i + 3));
  private treeFar = TREES.map((p, i) => build(p, i + 3, 0.12));
  private grass: Grass;
  private centre = [Infinity, Infinity];
  private trim = false;
  private smallGeo = SMALL.map((p, i) => build(p, i + 30));
  private rockGeo = ROCK.map((c, i) => build([{ g: ico(1, 1), c: c.getHex(), s: [1.15, 0.95, 1], j: 0.45, p: [0, 0.3, 0], m: 'rock' }], i + 60));

  constructor(scene: THREE.Scene, gen: WorldGen, q: Quality) {
    this.gen = gen;
    this.q = q;
    scene.add(this.root);
    this.grass = new Grass(scene, gen, q.grass, (x, z, out) => this.meadow(x, z, out));
  }

  setQuality(q: Quality) {
    // Ground LOD depends only on distance. Keep the overlapping chunks and
    // let the next update trim the outer ring around the current player.
    this.trim ||= q.view < this.q.view;
    this.q = q;
    this.centre = [Infinity, Infinity];
    this.grass.setQuality(q.grass);
  }

  dispose() {
    for (const c of this.chunks.values()) this.drop(c);
    this.chunks.clear();
    for (const geo of [...this.treeGeo, ...this.treeFar, ...this.smallGeo, ...this.rockGeo]) geo.dispose();
    this.groundMat.dispose();
    this.propMat.dispose();
    this.grass.dispose();
    this.root.removeFromParent();
  }

  /** Grass and ground share a deadline. Finish each piece we start, then return how much is left. */
  update(feet: THREE.Vector3, camera: THREE.Vector3, budget: number): number {
    const deadline = performance.now() + budget;
    const { x, z } = feet;
    const planted = this.grass.update(feet, camera, budget * 0.5);
    const pcx = Math.floor(x / CHUNK);
    const pcz = Math.floor(z / CHUNK);
    const R = this.q.view;
    const propRange = Math.min(R, 6);
    for (const [k, c] of this.chunks) {
      const dx = c.cx - pcx, dz = c.cz - pcz;
      // Keep a margin while walking, but shed excess geometry on a downgrade.
      const d = this.trim ? Math.hypot(dx, dz) : Math.max(Math.abs(dx), Math.abs(dz));
      if (d > R + (this.trim ? 0.5 : 1)) {
        this.drop(c);
        this.chunks.delete(k);
      } else if (this.trim && d >= propRange) {
        this.dropProps(c);
      }
    }
    this.trim = false;
    const todo: { c: Chunk; d: number; what: number }[] = [];
    for (let i = -R; i <= R; i++)
      for (let j = -R; j <= R; j++) {
        const d = Math.hypot(i, j);
        if (d > R + 0.5) continue;
        const cx = pcx + i;
        const cz = pcz + j;
        const key = cx + ',' + cz;
        let c = this.chunks.get(key);
        if (!c) this.chunks.set(key, (c = { cx, cz, lod: 0, mesh: null, water: null, props: null }));
        const lod = d < 3.6 ? 1 : 2;
        if (!c.mesh || (c.lod > lod)) todo.push({ c, d, what: lod });
        if (!c.props && d < propRange) todo.push({ c, d: d + 1.5, what: 10 });
      }
    todo.sort((a, b) => a.d - b.d);
    let done = 0;
    for (const t of todo) {
      if (performance.now() >= deadline) break;
      if (t.what === 10) this.addProps(t.c);
      else this.addGround(t.c, t.what);
      done++;
    }
    if (Math.hypot(x - this.centre[0], z - this.centre[1]) > 8) {
      this.centre = [x, z];
      for (const c of this.chunks.values()) this.dress(c);
    }
    return todo.length - done + (planted ? 0 : 1);
  }

  private drop(c: Chunk) {
    for (const m of [c.mesh, c.water]) {
      if (!m) continue;
      this.root.remove(m);
      m.geometry.dispose();
    }
    this.dropProps(c);
  }

  private dropProps(c: Chunk) {
    for (const p of c.props ?? []) {
      this.root.remove(p);
      p.dispose();
    }
    c.props = null;
  }

  /** Swap trees between full foliage and the light version by distance. */
  private dress(c: Chunk) {
    if (!c.props) return;
    const near = Math.hypot((c.cx + 0.5) * CHUNK - this.centre[0], (c.cz + 0.5) * CHUNK - this.centre[1]) < this.q.leafy * CHUNK;
    for (const p of c.props) if (p.userData.tree !== undefined) p.geometry = (near ? this.treeGeo : this.treeFar)[p.userData.tree];
  }

  /** Soil colour, and how well grass takes there. */
  private meadow(x: number, z: number, out: THREE.Color): number {
    const y = this.gen.groundAt(x, z);
    const slope = this.gen.slopeAt(x, z);
    const { w } = this.gen.climate(x, z);
    this.color(x, z, y, w, out);
    if (y < 0.9 || y > 48) return 0;
    const grow = w[0] + w[1] * 0.85 + w[2] * 0.03 + w[3] * 0.12 + w[4];
    return grow * smoothstep(0.9, 2, y) * (1 - smoothstep(0.5, 0.75, slope)) * (1 - smoothstep(42, 48, y)) * (1 - this.trodden(x, z) * 0.9);
  }

  /** The flagstones under the great tree, 0 to 1. */
  private paved(x: number, z: number): number {
    const d = Math.hypot(x, z);
    return d > 24 ? 0 : 1 - smoothstep(11, 17, d + (noise2(9, x / 3.1, z / 3.1) * 0.5 + 0.5) * 3);
  }

  /** Bare earth around the Hearth, the Ring, and between them, 0 to 1. */
  private trodden(x: number, z: number): number {
    const d = Math.hypot(x, z);
    if (d > 130) return 0;
    const n = noise2(9, x / 3.1, z / 3.1) * 0.5 + 0.5;
    const ring = Math.hypot(x - RING.x, z - RING.z);
    let path = 1 - smoothstep(11, 17, d + n * 3);
    path = Math.max(path, 1 - smoothstep(RING.r - 2, RING.r + 2, ring + n * 2));
    if (z < -8 && z > RING.z) path = Math.max(path, 1 - smoothstep(1.8, 4, Math.abs(x + Math.sin(z * 0.08) * 1.6) + n));
    return Math.max(path, (1 - smoothstep(0.6, 2, Math.abs(d - HEARTH_R + 2))) * 0.5);
  }

  /** Colour of far land, where cliffs and woods blur into the soil. */
  distant(x: number, z: number, h: number, out: THREE.Color) {
    if (h < 0) return void out.setHex(0x3f7f96);
    const { w } = this.gen.climate(x, z);
    this.color(x, z, h, w, out);
    const s = Math.hypot(this.gen.carve(x + 12, z) - h, this.gen.carve(x, z + 12) - h) / 12;
    const rock = smoothstep(0.45, 1, s) * 0.8;
    let [r, g, b] = [0, 0, 0];
    ROCK.forEach((c, i) => ((r += w[i] * c.r), (g += w[i] * c.g), (b += w[i] * c.b)));
    out.lerp(C.setRGB(r, g, b), rock);
    out.multiplyScalar(1 - (w[0] + w[1] + w[4]) * 0.24 * (1 - rock));
  }

  private color(x: number, z: number, h: number, w: readonly number[], out: THREE.Color, worn = true) {
    const patch = smoothstep(-0.3, 0.35, noise2(4, x / 21, z / 21) + noise2(5, x / 6, z / 6) * 0.35);
    let r = 0;
    let g = 0;
    let b = 0;
    for (let i = 0; i < 5; i++) {
      const k = w[i];
      if (k <= 0) continue;
      r += k * lerp(GROUND[i].r, GROUND_ALT[i].r, patch);
      g += k * lerp(GROUND[i].g, GROUND_ALT[i].g, patch);
      b += k * lerp(GROUND[i].b, GROUND_ALT[i].b, patch);
    }
    out.setRGB(r, g, b);
    out.lerp(SAND, 1 - smoothstep(0.7, 2, h + patch * 0.4));
    if (h < 0) out.lerp(BED, smoothstep(0, 5, -h));
    out.lerp(SNOW, smoothstep(44, 56, h + patch * 6));
    if (!worn) return;
    const path = this.trodden(x, z);
    if (path > 0) out.lerp(PATH, path * 0.9);
    const paved = this.paved(x, z);
    if (paved > 0) out.lerp(PAVE, paved);
  }

  private addGround(c: Chunk, lod: number) {
    const g = this.gen.chunkHeights(c.cx, c.cz);
    const n = (GRID - 1) / lod + 1;
    const ox = c.cx * CHUNK;
    const oz = c.cz * CHUNK;
    const total = n * n + n * 4;
    const pos = new Float32Array(total * 3);
    const col = new Float32Array(total * 3);
    const nor = new Float32Array(total * 3);
    const stone = new Float32Array(total * 3);
    const kind = new Float32Array(total * 3);
    const land = new Float32Array(total * 4);
    const all: [Float32Array, number][] = [[pos, 3], [col, 3], [nor, 3], [stone, 3], [kind, 3], [land, 4]];
    // Past the edge of this chunk, ask the world, so neighbours agree on their shared normals.
    const at = (i: number, j: number) => (i >= 0 && j >= 0 && i < GRID && j < GRID ? g[j * GRID + i] : this.gen.carve(ox + i * CELL, oz + j * CELL));
    const idx: number[] = [];
    const color = new THREE.Color();
    let minH = Infinity;
    let maxH = -Infinity;
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const gi = i * lod;
        const gj = j * lod;
        const h = g[gj * GRID + gi];
        minH = Math.min(minH, h);
        maxH = Math.max(maxH, h);
        const dx = (at(gi + 1, gj) - at(gi - 1, gj)) / (2 * CELL);
        const dz = (at(gi, gj + 1) - at(gi, gj - 1)) / (2 * CELL);
        const len = Math.hypot(dx, 1, dz);
        const k = (j * n + i) * 3;
        const x = ox + gi * CELL;
        const z = oz + gj * CELL;
        pos.set([gi * CELL, h, gj * CELL], k);
        nor.set([-dx / len, 1 / len, -dz / len], k);
        const { w } = this.gen.climate(x, z);
        // The shader lays paths and paving itself, so their edges can follow the texture.
        this.color(x, z, h, w, color, false);
        color.toArray(col, k);
        for (let e = 0; e < 3; e++) stone[k + e] = ROCK.reduce((sum, c, b) => sum + w[b] * [c.r, c.g, c.b][e], 0);
        const beach = 1 - smoothstep(0.7, 2, h);
        const snow = Math.min(1, w[3] + smoothstep(46, 54, h));
        const worn = this.trodden(x, z);
        kind.set([Math.max(beach, worn), snow * (1 - beach), w[2] * (1 - beach)], k);
        const green = w[0] + w[1] + w[4] + 1e-4;
        land.set([this.paved(x, z), worn, w[1] / green, w[4] / green], (j * n + i) * 4);
        if (i < n - 1 && j < n - 1) {
          // Same diagonal as WorldGen.groundAt, so feet meet the mesh.
          const v = j * n + i;
          idx.push(v, v + n, v + 1, v + n + 1, v + 1, v + n);
        }
      }
    // Skirts hide the seams between detail levels.
    let s = n * n;
    const edge = (along: (i: number) => number, flip: boolean) => {
      for (let i = 0; i < n; i++) {
        const v = along(i);
        for (const [a, size] of all) a.copyWithin(s * size, v * size, v * size + size);
        pos[s * 3 + 1] -= 5;
        if (i < n - 1) {
          const w = along(i + 1);
          if (flip) idx.push(v, w, s, w, s + 1, s);
          else idx.push(v, s, w, w, s, s + 1);
        }
        s++;
      }
    };
    edge((i) => i, true);
    edge((i) => (n - 1) * n + i, false);
    edge((i) => i * n, false);
    edge((i) => i * n + n - 1, true);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('stone', new THREE.BufferAttribute(stone, 3));
    geo.setAttribute('kind', new THREE.BufferAttribute(kind, 3));
    geo.setAttribute('land', new THREE.BufferAttribute(land, 4));
    geo.setIndex(idx);
    geo.computeBoundingSphere();
    if (c.mesh) {
      this.root.remove(c.mesh);
      c.mesh.geometry.dispose();
    }
    c.mesh = new THREE.Mesh(geo, this.groundMat);
    c.mesh.position.set(ox, 0, oz);
    c.mesh.receiveShadow = true;
    c.mesh.castShadow = lod === 1 && maxH - minH > 6;
    c.mesh.matrixAutoUpdate = false;
    c.mesh.updateMatrix();
    c.lod = lod;
    this.root.add(c.mesh);
    if (minH < 0.2 && !c.water) this.root.add((c.water = waterMesh(c.cx, c.cz, g)));
  }

  private addProps(c: Chunk) {
    c.props = [];
    const groups = new Map<string, Prop[]>();
    for (const p of this.gen.propsIn(c.cx, c.cz)) {
      const k = p.type + p.biome;
      groups.set(k, [...(groups.get(k) ?? []), p]);
    }
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    for (const list of groups.values()) {
      const { type, biome } = list[0] as { type: string; biome: Biome };
      const geo = (type === 'tree' ? this.treeGeo : type === 'rock' ? this.rockGeo : this.smallGeo)[biome];
      const mesh = new THREE.InstancedMesh(geo, this.propMat, list.length);
      list.forEach((p, i) => {
        q.setFromAxisAngle(up, p.rot);
        m.compose(new THREE.Vector3(p.x, p.y - 0.15, p.z), q, new THREE.Vector3(p.s, p.s * (0.9 + (p.rot % 0.3)), p.s));
        mesh.setMatrixAt(i, m);
      });
      if (type === 'tree') mesh.userData.tree = biome;
      mesh.castShadow = type !== 'small';
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      this.root.add(mesh);
      c.props.push(mesh);
    }
    this.dress(c);
  }
}
const C = new THREE.Color();
