import * as THREE from 'three';
import { rng } from '../../shared/noise.ts';

// One description of the air, shared by everything that is drawn. The sky dome,
// the haze on far hills and the reflections in water all call skyBase(), so they
// agree with each other at every hour.
//
// The values are typed arrays on purpose: three.js copies a material's uniforms
// when it compiles, but passes typed arrays by reference, so writing to these
// once a frame reaches every material in the scene.

export const air = {
  top: new Float32Array(3),
  hor: new Float32Array(3),
  sun: new Float32Array(3),
  dir: new Float32Array([0, 1, 0]),
  /** night 0..1, time in seconds, haze length in metres, extra mist in low ground */
  misc: new Float32Array([0, 0, 700, 0.5]),
};

export const airUniforms = () => ({
  skTop: { value: air.top },
  skHor: { value: air.hor },
  skSun: { value: air.sun },
  skDir: { value: air.dir },
  skMisc: { value: air.misc },
});

export const SKY_GLSL = /* glsl */ `
  uniform vec3 skTop, skHor, skSun, skDir;
  uniform vec4 skMisc;
  vec3 skyBase(vec3 d) {
    float y = max(d.y, 0.0);
    vec3 col = mix(skHor, skTop, pow(smoothstep(0.0, 0.62, y), 0.62));
    float s = max(dot(d, skDir), 0.0);
    float k = 1.0 - skMisc.x * 0.72;
    col += skSun * k * (pow(s, 5.0) * 0.13 + pow(s, 26.0) * 0.2) * (1.0 - y * 0.45);
    return col;
  }
  float skHash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }
  float skNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(skHash(i), skHash(i + vec2(1, 0)), f.x), mix(skHash(i + vec2(0, 1)), skHash(i + vec2(1, 1)), f.x), f.y);
  }
  // Patches of cloud shadow drifting over the land.
  float cloudShade(vec3 w) {
    vec2 p = w.xz / 130.0 + skMisc.y * vec2(0.016, 0.009);
    float n = skNoise(p) * 0.64 + skNoise(p * 2.3 + 7.0) * 0.36;
    return 1.0 - smoothstep(0.5, 0.66, n) * 0.46 * (1.0 - skMisc.x);
  }`;

const chunk = THREE.ShaderChunk as unknown as Record<string, string>;

chunk.fog_pars_vertex = `
#ifdef USE_FOG
  varying vec3 vFogDir;
#endif`;
// mvPosition times the view matrix undoes the camera's rotation, which leaves
// the vector from the camera to this point in world axes.
chunk.fog_vertex = `
#ifdef USE_FOG
  vFogDir = (vec4(mvPosition.xyz, 0.0) * viewMatrix).xyz;
#endif`;
chunk.fog_pars_fragment = `
#ifdef USE_FOG
  uniform vec3 fogColor;
  uniform float fogNear, fogFar;
  varying vec3 vFogDir;
  ${SKY_GLSL}
#endif`;
chunk.fog_fragment = `
#ifdef USE_FOG
  float fogLen = length(vFogDir);
  vec3 fogRay = vFogDir / max(fogLen, 0.001);
  float fogK = pow(fogLen / skMisc.z, 1.5);
  fogK *= 1.0 + skMisc.w * exp(-max(cameraPosition.y + vFogDir.y - 1.0, 0.0) / 11.0);
  float fogFactor = max(1.0 - exp(-fogK), smoothstep(fogFar * 0.78, fogFar, fogLen));
  gl_FragColor.rgb = mix(gl_FragColor.rgb, skyBase(normalize(vec3(fogRay.x, max(fogRay.y, 0.0) * 0.5 + 0.012, fogRay.z))), fogFactor);
#endif`;
chunk.lights_fragment_end += `
#ifdef USE_FOG
  reflectedLight.directDiffuse *= cloudShade(cameraPosition + vFogDir);
#endif`;
// Fade the shadow map out at its border instead of ending in a hard line.
const hard = 'return mix( 1.0, shadow, shadowIntensity );';
if (!chunk.shadowmap_pars_fragment.includes(hard)) console.warn('Shadow edge fade not applied: the engine shader changed.');
chunk.shadowmap_pars_fragment = chunk.shadowmap_pars_fragment.split(hard).join(`
  vec2 shEdge = abs(shadowCoord.xy - 0.5);
  return mix(1.0, shadow, shadowIntensity * (1.0 - smoothstep(0.4, 0.495, max(shEdge.x, shEdge.y))));`);

for (const lib of Object.values(THREE.ShaderLib)) {
  const u = lib.uniforms as Record<string, THREE.IUniform>;
  if (u && 'fogColor' in u) Object.assign(u, airUniforms());
}

/**
 * A tiling texture of hand-mixed noise. Red: soft clouds. Green: distance to
 * scattered points (pebbles, foam, caustics). Blue: long streaks. Alpha: grain.
 */
function makeNoise(size = 256): THREE.DataTexture {
  const grid = (n: number, seed: number) => {
    const r = rng(seed);
    const g = Float32Array.from({ length: n * n }, () => r());
    return (x: number, y: number) => {
      const i = Math.floor(x);
      const j = Math.floor(y);
      const fx = x - i;
      const fy = y - j;
      const u = fx * fx * (3 - 2 * fx);
      const v = fy * fy * (3 - 2 * fy);
      const at = (a: number, b: number) => g[(((b % n) + n) % n) * n + (((a % n) + n) % n)];
      const p = at(i, j) + (at(i + 1, j) - at(i, j)) * u;
      const q = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * u;
      return p + (q - p) * v;
    };
  };
  const soft = [4, 8, 16, 32].map((n, i) => [n, grid(n, 11 + i)] as const);
  const grain = [32, 64, 128].map((n, i) => [n, grid(n, 21 + i)] as const);
  const streak = grid(64, 31);
  const cells = 16;
  const r = rng(41);
  const pts = Array.from({ length: cells * cells }, () => [r(), r()]);
  const out = new Uint8Array(size * size * 4);
  const sat = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      let a = 0;
      let w = 0;
      soft.forEach(([n, f], i) => {
        const k = 0.5 ** i;
        a += f(u * n, v * n) * k;
        w += k;
      });
      let g = 0;
      let gw = 0;
      grain.forEach(([n, f], i) => {
        const k = 0.65 ** i;
        g += f(u * n, v * n) * k;
        gw += k;
      });
      const cx = Math.floor(u * cells);
      const cy = Math.floor(v * cells);
      let d = 9;
      for (let j = -1; j <= 1; j++)
        for (let i = -1; i <= 1; i++) {
          const p = pts[((cy + j + cells) % cells) * cells + ((cx + i + cells) % cells)];
          d = Math.min(d, Math.hypot(cx + i + p[0] - u * cells, cy + j + p[1] - v * cells));
        }
      out.set([sat((a / w - 0.5) * 1.9 + 0.5), sat(d), sat((streak(u * 64, v * 8) - 0.5) * 1.1 + 0.5), sat((g / gw - 0.5) * 1.8 + 0.5)], (y * size + x) * 4);
    }
  const t = new THREE.DataTexture(out, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}
export const noiseTex = { value: makeNoise() };

/** Colour drift shared by the ground and the grass on it, so blades melt into the soil. */
export const TINT_GLSL = /* glsl */ `
  vec3 groundTint(vec3 c, float broad, float patchy) {
    c *= 0.8 + 0.4 * patchy;
    c = mix(c, c * vec3(1.15, 1.03, 0.74), smoothstep(0.46, 0.78, broad) * 0.75);
    return mix(c, c * vec3(0.72, 0.95, 0.9), smoothstep(0.46, 0.2, broad) * 0.6);
  }`;

/** A soft edge light from the sky, so characters stand clear of what is behind them. */
export function rimmed<T extends THREE.Material>(m: T, amount = 0.55): T {
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <opaque_fragment>',
      `#ifdef USE_FOG
        float rim = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 2.6) * smoothstep(-0.5, 0.6, (vec4(normal, 0.0) * viewMatrix).y);
        outgoingLight += (diffuseColor.rgb * 0.7 + 0.12) * mix(skTop, skSun, 0.45) * rim * ${amount.toFixed(2)};
      #endif
      #include <opaque_fragment>`,
    );
  };
  m.customProgramCacheKey = () => 'rim' + amount;
  return m;
}
