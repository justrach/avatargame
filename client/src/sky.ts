import * as THREE from 'three';
import { DAY_SECONDS } from '../../shared/protocol.ts';
import { clamp, smoothstep } from '../../shared/noise.ts';
import { moonPhase } from '../../shared/moons.ts';
import { firmament } from './firmament.ts';
import { air, airUniforms, noiseTex } from './atmosphere.ts';

const c = (h: number) => new THREE.Color(h);
// Colour stops by sun height: night, dusk, golden, day.
const TOP = [c(0x0c1032), c(0x452678), c(0x526abe), c(0x1f79ce)];
const HORIZON = [c(0x353479), c(0xff8160), c(0xffcc8c), c(0xc2eafb)];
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
        uniforms: { ...airUniforms(), uNoise: noiseTex, uRich: { value: 1 },
          uPhase: { value: this.moonAngle(Date.now()) } },
        // Pinned to the far plane and drawn after the land, so hidden sky costs nothing.
        vertexShader: 'varying vec3 vP; void main(){ vP = position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position = p.xyww; }',
        fragmentShader: firmament,
      }),
    );
    this.dome.frustumCulled = false;
    this.dome.renderOrder = 900;
    scene.add(this.dome);
  }

  private moonDay = -1;

  private moonAngle(ms: number) {
    this.moonDay = Math.floor(ms / 86400000);
    const phase = moonPhase(new Date(ms).toISOString().slice(0, 10));
    return [2.51, 1.49, .24, -1.49][phase];
  }

  setDetail(level: 0 | 1 | 2) {
    this.dome.material.uniforms.uRich.value = level;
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
    const ms = epochMs ?? Date.now();
    if (this.moonDay !== Math.floor(ms / 86400000)) this.dome.material.uniforms.uPhase.value = this.moonAngle(ms);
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
