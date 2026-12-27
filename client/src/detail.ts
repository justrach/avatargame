import * as THREE from 'three';
import { LAYER, SURFACES } from './surface/index.ts';

// The painted surfaces, held on the graphics card as two stacks of tiling
// textures with one layer per surface:
//   A  normal x, normal y, height, tone
//   B  tint
// They are painted in a worker after the page opens. Until a layer arrives it is
// flat and neutral, which draws exactly as the game did before it had textures.

const N = SURFACES.length;
// The renderer chooses the atlas size after it can query WebGL limits.
function stack(channels: 1 | 4, fill: number, size = 1) {
  const t = new THREE.DataArrayTexture(new Uint8Array(size * size * N * channels).fill(fill), size, size, N);
  t.format = channels === 4 ? THREE.RGBAFormat : THREE.RedFormat;
  t.type = THREE.UnsignedByteType;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

const span = new Float32Array(N);
const accent = new Float32Array(N * 4);
SURFACES.forEach((s, i) => {
  span[i] = 1 / s.span;
  const c = new THREE.Color(s.accent);
  accent.set([c.r, c.g, c.b, s.blend === 'mix' ? 1 : 0], i * 4);
});

/** Shared by every material that shows a painted surface. uDetail runs from 0 (off) to 1. */
export const surfaceUniforms = {
  uSurfA: { value: stack(4, 128) },
  uSurfB: { value: stack(1, 0) },
  uSurfSpan: { value: span },
  uSurfAccent: { value: accent },
  uDetail: { value: 1 },
};

// A new WebGL texture must receive every layer before partial uploads are safe.
const sent = new WeakSet<THREE.Texture>();
function resend(t: THREE.DataArrayTexture) {
  sent.delete(t);
  t.clearLayerUpdates();
  t.needsUpdate = true;
}

export function restoreDetail() {
  resend(surfaceUniforms.uSurfA.value);
  resend(surfaceUniforms.uSurfB.value);
}

export function setDetail(amount: number, anisotropy: number, size = 512, maxWorkers = 4) {
  // Paint once per device. Resizing or auto-tuning never restarts the workers.
  if (surfaceUniforms.uSurfA.value.image.width === 1) paint(size, maxWorkers);
  surfaceUniforms.uDetail.value = amount;
  for (const t of [surfaceUniforms.uSurfA.value, surfaceUniforms.uSurfB.value])
    if (t.anisotropy !== anisotropy) {
      t.anisotropy = anisotropy;
      resend(t);
    }
}

function paint(size: number, maxWorkers: number) {
  const texA = surfaceUniforms.uSurfA.value = stack(4, 128, size);
  const texB = surfaceUniforms.uSurfB.value = stack(1, 0, size);
  for (const t of [texA, texB]) t.onUpdate = () => void sent.add(t);

  // Each GPU upload regenerates the mip chain for the entire array. Combine
  // completed layers, then flush the final short batch when all hands finish.
  const pending: number[] = [];
  function flush() {
    if (!pending.length) return;
    for (const t of [texA, texB]) {
      if (sent.has(t)) for (const layer of pending) t.addLayerUpdate(layer);
      t.needsUpdate = true;
    }
    pending.length = 0;
  }
  // A few workers share the painting: enough to finish soon, few enough to leave the game its own core.
  const HANDS = Math.max(1, Math.min(maxWorkers, size === 256 ? 2 : 4, (navigator.hardwareConcurrency || 4) >> 1));
  let remaining = HANDS;
  for (let first = 0; first < HANDS; first++) {
    const worker = new Worker(new URL('./surface/paint.worker.ts', import.meta.url), { type: 'module' });
    const finish = () => {
      worker.terminate();
      if (--remaining === 0) flush();
    };
    worker.onerror = finish;
    worker.onmessage = (e: MessageEvent<{ done?: boolean; layer: number; a: Uint8Array; b: Uint8Array }>) => {
      if (e.data.done) return finish();
      const { layer, a, b } = e.data;
      (texA.image.data as Uint8Array).set(a, layer * size * size * 4);
      (texB.image.data as Uint8Array).set(b, layer * size * size);
      pending.push(layer);
      if (pending.length === 4) flush();
    };
    worker.postMessage({ size, first, step: HANDS });
  }
}

export const SURF_GLSL = /* glsl */ `
  uniform highp sampler2DArray uSurfA;
  uniform highp sampler2DArray uSurfB;
  uniform float uSurfSpan[${N}];
  uniform vec4 uSurfAccent[${N}];
  uniform float uDetail;
  // Tint chooses between the colour underneath and the surface's second colour; tone scales the result.
  vec3 surfColor(vec3 base, float layer, float tone, float tint) {
    vec4 ac = uSurfAccent[int(layer)];
    return mix(base, ac.a > 0.5 ? ac.rgb : base * ac.rgb, tint * uDetail) * (1.0 + (tone * 2.0 - 1.0) * uDetail);
  }`;

/**
 * Show painted surfaces on a model built from flat faces. Each face lays the
 * texture in its own plane with "up" kept up, so boards stand, courses of stone
 * run level and nothing is stretched or smeared across a corner. Which surface
 * a face shows comes from the geometry's `mat` attribute, or from `fixed` for a
 * material that only ever wears one.
 */
export function surfaced<T extends THREE.Material>(m: T, fixed = -1): T {
  const before = m.onBeforeCompile;
  const key = m.customProgramCacheKey;
  m.onBeforeCompile = (sh, renderer) => {
    before.call(m, sh, renderer);
    Object.assign(sh.uniforms, surfaceUniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${fixed < 0 ? 'attribute float mat;' : ''}\nvarying float vSurfM; varying vec3 vSurfP, vSurfX, vSurfY, vSurfZ;`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        {
          mat3 o2v = mat3(modelViewMatrix);
          #ifdef USE_INSTANCING
            o2v = o2v * mat3(instanceMatrix);
          #endif
          vec3 sc = vec3(length(o2v[0]), length(o2v[1]), length(o2v[2]));
          // Scaled so a big tree and a small one wear bark of the same grain.
          vSurfP = position * sc;
          vSurfX = o2v[0] / sc.x; vSurfY = o2v[1] / sc.y; vSurfZ = o2v[2] / sc.z;
          vSurfM = ${fixed < 0 ? 'mat' : fixed.toFixed(1)};
        }`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying float vSurfM; varying vec3 vSurfP, vSurfX, vSurfY, vSurfZ;\n${SURF_GLSL}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec3 surfBump = vec3(0.0);
        {
          vec3 sdx = dFdx(vSurfP), sdy = dFdy(vSurfP);
          if (vSurfM > -0.5 && uDetail > 0.0) {
            float L = floor(vSurfM + 0.5);
            // A quarter added to the layer number asks for the surface laid large.
            float s = uSurfSpan[int(L)] * (vSurfM - L > 0.12 ? 0.4 : 1.0);
            vec3 fn = normalize(cross(sdx, sdy));
            vec3 t = abs(fn.y) > 0.92 ? vec3(1.0, 0.0, 0.0) : normalize(vec3(fn.z, 0.0, -fn.x));
            vec3 b = cross(fn, t);
            vec2 uv = vec2(dot(vSurfP, t), dot(vSurfP, b)) * s;
            vec2 gx = vec2(dot(sdx, t), dot(sdx, b)) * s, gy = vec2(dot(sdy, t), dot(sdy, b)) * s;
            vec4 a = textureGrad(uSurfA, vec3(uv, L), gx, gy);
            diffuseColor.rgb = surfColor(diffuseColor.rgb, L, a.a, textureGrad(uSurfB, vec3(uv, L), gx, gy).r);
            ${fixed === LAYER.paper && 'emissive' in m ? 'totalEmissiveRadiance *= 1.0 + (a.a - 0.5) * 0.72 * uDetail;' : ''}
            vec2 n = a.rg * 2.0 - 1.0;
            surfBump = (t * n.x + b * n.y) * uDetail;
          }
        }`,
      )
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize(normal + vSurfX * surfBump.x + vSurfY * surfBump.y + vSurfZ * surfBump.z);');
  };
  m.customProgramCacheKey = () => key.call(m) + 'surf' + fixed;
  return m;
}
