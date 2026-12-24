import * as THREE from 'three';
import { DAY_SECONDS } from '../../shared/protocol.ts';
import { clamp, smoothstep } from '../../shared/noise.ts';
import { air, airUniforms, noiseTex, SKY_GLSL } from './atmosphere.ts';

const c = (h: number) => new THREE.Color(h);
// Colour stops by sun height: night, dusk, golden, day.
const TOP = [c(0x0f1238), c(0x3b3478), c(0x5480c4), c(0x3d99dc)];
const HORIZON = [c(0x2a2a60), c(0xe8785c), c(0xffc68c), c(0xbfe3f2)];
const SUN = [c(0x9fb0ff), c(0xff7d4a), c(0xffba68), c(0xfff3df)];
const AMBIENT = [c(0x5566c4), c(0xb08cc8), c(0xd0c2dc), c(0xb8d8f4)];
const BOUNCE = [c(0x2a2654), c(0x7a5468), c(0xb58f70), c(0xa9a07c)];

function ramp(stops: THREE.Color[], e: number, out: THREE.Color) {
  const t = e < 0 ? smoothstep(-0.22, 0, e) : e < 0.22 ? 1 + smoothstep(0, 0.22, e) : 2 + smoothstep(0.22, 0.55, e);
  const i = Math.min(2, Math.floor(t));
  return out.copy(stops[i]).lerp(stops[i + 1], t - i);
}

export class Sky {
  readonly sun = new THREE.DirectionalLight(0xffffff, 3);
  readonly hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
  readonly fog = new THREE.Fog(0xffffff, 1, 1300);
  /** 0 by day, 1 deep in the night */
  night = 0;
  phase = 0.74;
  /** Towards the sun, or the moon after dark. */
  readonly dir = new THREE.Vector3();
  private dome: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  private span = 0;
  private top = new THREE.Color();
  private hor = new THREE.Color();
  private glow = new THREE.Color();

  constructor(scene: THREE.Scene) {
    scene.fog = this.fog;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.06;
    this.sun.shadow.radius = 1.6;
    scene.add(this.sun, this.sun.target, this.hemi);

    this.dome = new THREE.Mesh(
      new THREE.SphereGeometry(900, 32, 18),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: { ...airUniforms(), uNoise: noiseTex },
        // Pinned to the far plane and drawn after the land, so hidden sky costs nothing.
        vertexShader: 'varying vec3 vP; void main(){ vP = position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position = p.xyww; }',
        fragmentShader: `
          varying vec3 vP;
          ${SKY_GLSL}
          uniform sampler2D uNoise;
          float puff(vec2 p) {
            float mass = skNoise(p * 0.85 + 3.0) * 0.62 + skNoise(p * 2.0) * 0.38;
            vec2 q = p + (vec2(skNoise(p * 2.7), skNoise(p * 2.7 + 9.0)) - 0.5) * 0.3;
            float rim = (1.0 - texture2D(uNoise, q * 0.21).g) * 0.42 + (1.0 - texture2D(uNoise, q * 0.53).g) * 0.3 + texture2D(uNoise, q * 1.1).r * 0.28;
            return mass * 0.66 + rim * 0.34;
          }
          float h3(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
          void main() {
            vec3 d = normalize(vP);
            float night = skMisc.x, t = skMisc.y;
            vec3 col = skyBase(d);
            float s = max(dot(d, skDir), 0.0);

            if (night > 0.01 && d.y > 0.0) {
              // Round stars on a jittered grid, thicker along a band across the sky.
              float band = exp(-pow(dot(d, normalize(vec3(0.55, 0.35, -0.75))) * 3.2, 2.0));
              float dust = band * (0.35 + 0.65 * skNoise(d.xz * 9.0 + d.y * 5.0));
              col += night * dust * vec3(0.07, 0.065, 0.13) * smoothstep(0.0, 0.3, d.y);
              for (int k = 0; k < 2; k++) {
                float scale = k == 0 ? 95.0 : 170.0;
                vec3 q = d * scale, id = floor(q);
                float r = h3(id + float(k) * 17.0);
                vec3 o = vec3(h3(id + 1.3), h3(id + 2.7), h3(id + 4.1)) * 0.6 + 0.2;
                float on = step(0.955 - band * 0.05, r);
                float size = 0.1 + 0.16 * fract(r * 91.0);
                float tw = 0.65 + 0.35 * sin(t * (1.0 + 2.0 * fract(r * 53.0)) + r * 60.0);
                col += on * smoothstep(size, 0.0, length(fract(q) - o)) * tw * night * smoothstep(0.0, 0.2, d.y) * mix(vec3(0.75, 0.85, 1.25), vec3(1.25, 1.0, 0.8), fract(r * 37.0)) * 1.25;
              }
            }

            // Sun by day; a pocked moon by night.
            float ang = acos(clamp(dot(d, skDir), -1.0, 1.0));
            col += skSun * (1.0 - night) * (smoothstep(0.036, 0.031, ang) * 5.0 + exp(-ang * 22.0) * 0.5);
            if (night > 0.0) {
              vec3 u = normalize(cross(skDir, vec3(0.0, 1.0, 0.0))), v = cross(u, skDir);
              vec2 m = vec2(dot(d, u), dot(d, v)) / 0.05;
              float disc = smoothstep(1.0, 0.93, length(m)) * step(0.0, dot(d, skDir));
              float face = 0.72 + 0.34 * smoothstep(0.35, 0.6, skNoise(m * 1.7 + 4.0)) + 0.1 * skNoise(m * 6.0);
              col = mix(col, vec3(0.86, 0.9, 1.05) * face * 1.15, disc * night);
              col += vec3(0.42, 0.5, 0.95) * exp(-ang * 9.0) * 0.3 * night;
            }

            // Clouds on a flat ceiling: soft masses with rounded, billowing rims,
            // lit by comparing thickness here with thickness towards the sun.
            if (d.y > 0.01) {
              vec2 p = d.xz / (d.y + 0.16) + t * vec2(0.0036, 0.002);
              float n = puff(p);
              float dens = smoothstep(0.612, 0.66, n);
              float thick = smoothstep(0.62, 0.82, n);
              float lee = puff(p + normalize(skDir.xz + 0.0001) * 0.13) - n;
              float shade = clamp(thick * 0.62 + lee * 3.2, 0.0, 1.0);
              vec3 lit = mix(mix(skSun, vec3(1.0), 0.6) * 1.0, vec3(0.13, 0.15, 0.31), night);
              vec3 dark = mix(mix(skTop, skHor, 0.55) * 0.82 + 0.06, vec3(0.04, 0.045, 0.12), night);
              vec3 cc = mix(lit, dark, shade);
              cc += skSun * pow(s, 14.0) * (1.0 - thick) * 0.42 * (1.0 - night * 0.7);
              col = mix(col, cc, dens * smoothstep(0.01, 0.16, d.y) * 0.95);
            }
            gl_FragColor = vec4(col, 1.0);
          }`,
      }),
    );
    this.dome.frustumCulled = false;
    this.dome.renderOrder = 900;
    scene.add(this.dome);
  }

  /** size 0 turns shadows off; span is the width of land they cover, in metres. */
  setShadows(size: number, span: number) {
    this.sun.castShadow = size > 0;
    if (!size) return;
    this.span = span;
    const sh = this.sun.shadow;
    if (sh.mapSize.x !== size) {
      sh.mapSize.set(size, size);
      sh.map?.dispose();
      sh.map = null;
    }
    const cam = sh.camera;
    cam.left = cam.bottom = -span / 2;
    cam.right = cam.top = span / 2;
    cam.near = 1;
    cam.far = 340;
    cam.updateProjectionMatrix();
  }

  update(epochMs: number | null, camera: THREE.Vector3, focus: THREE.Vector3, look: THREE.Vector3, time: number) {
    if (epochMs !== null) this.phase = ((epochMs / 1000) % DAY_SECONDS) / DAY_SECONDS;
    const a = this.phase * Math.PI * 2;
    const e = -Math.cos(a) * 0.85 + 0.24;
    this.night = 1 - smoothstep(-0.16, 0.1, e);
    // After sunset the same light becomes the moon, from the other side.
    const lit = Math.max(0.16, Math.abs(e));
    const side = e > -0.05 ? 1 : -1;
    this.dir.set(Math.sin(a) * -0.9 * side, lit, 0.38).normalize();

    ramp(TOP, e, this.top).toArray(air.top);
    ramp(HORIZON, e, this.hor).toArray(air.hor);
    ramp(SUN, e, this.glow).toArray(air.sun);
    this.dir.toArray(air.dir);
    // Mist gathers in the valleys around dawn and dusk.
    const low = 1 - smoothstep(0.08, 0.6, Math.abs(e));
    air.misc.set([this.night, time, lerpN(760, 520, Math.max(low, this.night * 0.6)), 0.35 + low * 2.2]);
    this.dome.position.copy(camera);
    this.fog.color.copy(this.hor);

    this.sun.color.copy(this.glow);
    this.sun.intensity = lerpN(3.9, 1.05, this.night) * clamp(0.35 + Math.abs(e + 0.03) * 3, 0.35, 1);
    ramp(AMBIENT, e, this.hemi.color);
    ramp(BOUNCE, e, this.hemi.groundColor);
    this.hemi.intensity = lerpN(1.95, 1.3, this.night);

    // Cover the ground ahead rather than behind, and snap to whole shadow texels
    // as the light sees them, so edges do not shimmer while you walk.
    const ahead = Math.hypot(look.x, look.z) || 1;
    const reach = this.span * 0.28;
    const at = this.sun.target.position.set(focus.x + (look.x / ahead) * reach, focus.y, focus.z + (look.z / ahead) * reach);
    if (this.sun.castShadow) {
      const texel = this.span / this.sun.shadow.mapSize.x;
      X.set(0, 1, 0).cross(this.dir).normalize();
      Y.copy(this.dir).cross(X);
      const x = at.dot(X);
      const y = at.dot(Y);
      at.addScaledVector(X, Math.round(x / texel) * texel - x).addScaledVector(Y, Math.round(y / texel) * texel - y);
    }
    this.sun.position.copy(at).addScaledVector(this.dir, 170);
  }
}

const X = new THREE.Vector3();
const Y = new THREE.Vector3();
const lerpN = (a: number, b: number, t: number) => a + (b - a) * t;
