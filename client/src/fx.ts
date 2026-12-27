import * as THREE from 'three';
import { SWEEP_ARC } from '../../shared/mobs.ts';
import {
  EMBER, GALE, MOB_CHARGE, MOB_DRAIN, MOB_ERUPT, MOB_LOB, MOB_MEND, MOB_NOVA, MOB_SLAM, MOB_SPIT, MOB_SWEEP, moveAt, SLOTS, STONE, TIDE, VOLT, ELEMENTS,
} from '../../shared/moves.ts';
import type { DropView } from '../../shared/protocol.ts';
import type { WorldGen } from '../../shared/world.ts';
import { surfaced } from './detail.ts';
import { box, build, cone, cyl, dode, ico } from './geo.ts';
import { SparkPool } from './sparks.ts';
import initSparks from './sparks.wasm?init';
import { LAYER } from './surface/index.ts';

const V = THREE.Vector3;
const at = new V();
const UP = new V(0, 1, 0);
const rnd = (a = 1) => (Math.random() - 0.5) * 2 * a;

interface Burst {
  n: number;
  x: number;
  y: number;
  z: number;
  spread?: number; // spawn radius
  vx?: number;
  vy?: number;
  vz?: number;
  speed?: number; // random velocity
  up?: number;
  life?: number;
  size?: number;
  color: number;
  to?: number;
  gravity?: number;
  drag?: number;
  curl?: number; // horizontal turn rate, radians per second
}

/** A fixed pool of point sprites, simulated on the CPU. */
class Particles extends SparkPool {
  private i = 0;
  private geo = new THREE.BufferGeometry();
  readonly points: THREE.Points;

  constructor(n: number, additive: boolean, scale: { value: number }) {
    super(n, initSparks);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('pc', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('ps', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { uScale: scale },
      vertexShader: `attribute vec4 pc; attribute float ps; varying vec4 vC; uniform float uScale;
        void main(){ vC = pc; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = ps * uScale / max(0.1, -mv.z); gl_Position = projectionMatrix * mv; }`,
      // Faceted dabs rather than soft blobs, to match the cut-paper world.
      fragmentShader: `varying vec4 vC;
        void main(){ vec2 p = abs(gl_PointCoord - 0.5); float d = max(p.x * 0.87 + p.y * 0.5, p.y); if (d > 0.45) discard; gl_FragColor = vec4(vC.rgb * (1.25 - d * 0.9), vC.a); }`,
    });
    this.points = new THREE.Points(this.geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 4;
  }

  emit(b: Burst) {
    const c = new THREE.Color(b.color);
    const t = new THREE.Color(b.to ?? b.color);
    for (let k = 0; k < b.n; k++) {
      const i = this.i;
      this.i = (this.i + 1) % this.n;
      const sp = b.spread ?? 0;
      this.pos.set([b.x + rnd(sp), b.y + rnd(sp) * 0.6, b.z + rnd(sp)], i * 3);
      const s = b.speed ?? 0;
      const th = Math.random() * 6.283;
      const ph = Math.acos(rnd());
      const m = s * (0.35 + Math.random() * 0.65);
      this.vel.set([(b.vx ?? 0) + Math.sin(ph) * Math.cos(th) * m, (b.vy ?? 0) + Math.cos(ph) * m * 0.8 + (b.up ?? 0) * Math.random(), (b.vz ?? 0) + Math.sin(ph) * Math.sin(th) * m], i * 3);
      const life = (b.life ?? 0.6) * (0.6 + Math.random() * 0.6);
      this.a.set([life, life, (b.size ?? 0.25) * (0.6 + Math.random() * 0.8), b.gravity ?? 0], i * 4);
      this.drag[i] = b.drag ?? 1.5;
      this.curl[i] = b.curl ?? 0;
      c.toArray(this.c0, i * 3);
      t.toArray(this.c1, i * 3);
    }
  }

  update(dt: number) {
    this.step(dt);
    for (const k of ['position', 'pc', 'ps']) this.geo.attributes[k].needsUpdate = true;
  }
}

interface Timed {
  o: THREE.Object3D;
  t: number;
  life: number;
  fn: (k: number, dt: number, o: THREE.Object3D) => void;
}

interface Bullet {
  o: THREE.Object3D;
  move: number;
  el: number;
  v: THREE.Vector3;
  g: number;
  ttl: number;
  wave: boolean;
  trail: number;
  /** steady acceleration, for blades that turn and come home */
  a: THREE.Vector3 | null;
}

/** Something standing in the world for a while: a trap, a jar, a warning painted on the ground. */
interface Prop {
  o: THREE.Object3D;
  t: number;
  life: number;
  fn: (t: number, dt: number) => void;
}

interface BeamFx {
  o: THREE.Group;
  core: THREE.Mesh;
  halo: THREE.Mesh;
  end: THREE.Vector3;
  to: THREE.Vector3;
  life: number;
}

interface TetherFx {
  id: number;
  from: number;
  to: number;
  move: number;
  life: number;
  o: THREE.Mesh;
}

interface ZoneFx {
  id: number;
  move: number;
  owner: number;
  p: THREE.Vector3;
  vx: number;
  vz: number;
  r: number;
  delay: number;
  ttl: number;
  o: THREE.Group;
  acc: number;
}

const solid = surfaced(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
const bright = (c: number, k = 1.8) => new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(k) });
const ringGeo = new THREE.RingGeometry(0.88, 1, 40).rotateX(-Math.PI / 2);
const discGeo = new THREE.CircleGeometry(1, 28).rotateX(-Math.PI / 2);
const rockGeo = build([{ g: dode(0.42), c: 0xa9783f, m: 'rock', j: 0.14 }], 3);
const spikeGeo = build([{ g: cone(0.55, 2.6, 5), c: 0xa9783f, m: 'rock', p: [0, 1, 0], j: 0.2 }, { g: cone(0.35, 1.6, 4), c: 0x8a5f33, m: 'rock', p: [0.6, 0.5, 0.2], r: [0, 0, -0.4], j: 0.1 }], 5);
const slabGeo = build([{ g: box(1.7, 4.2, 1), c: 0xa9783f, m: 'rock', p: [0, 1.2, 0], j: 0.35 }, { g: box(1, 0.4, 1.2), c: 0xc79a55, m: 'rock', p: [0.1, 3.1, 0], j: 0.15 }], 7);
const bladeGeo = new THREE.TorusGeometry(0.62, 0.07, 3, 10, Math.PI).rotateX(Math.PI / 2).translate(0, 0, -0.35);
const waveGeo = (() => {
  // A curling lip of water, extruded sideways.
  const s = new THREE.Shape();
  s.moveTo(-1.6, -0.6);
  s.quadraticCurveTo(-0.6, 0.2, -0.1, 1.9);
  s.quadraticCurveTo(0.5, 2.5, 1.1, 1.75);
  s.quadraticCurveTo(0.4, 1.7, 0.5, -0.6);
  const g = new THREE.ExtrudeGeometry(s, { depth: 2, steps: 8, bevelEnabled: false, curveSegments: 5 }).translate(0, 0, -1).rotateY(-Math.PI / 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    p.setY(i, p.getY(i) * (1 - Math.abs(x) ** 2.5 * 0.6));
    p.setZ(i, p.getZ(i) - Math.abs(x) ** 2 * 0.7);
  }
  g.computeVertexNormals();
  return g;
})();
const boltGeo = cyl(1, 1, 1, 4).rotateX(Math.PI / 2);
const beamGeo = cyl(1, 1, 1, 6).rotateX(Math.PI / 2);
const brandGeo = new THREE.TorusGeometry(0.3, 0.06, 4, 8);
// What hangs over a branded head: a ring standing on edge with a coal in it, big enough to read across a fight.
const sigilGeo = build([{ g: new THREE.TorusGeometry(0.4, 0.07, 4, 6), c: 0xffffff }, { g: ico(0.14, 0), c: 0xffffff }], 3);
const sigilMat = bright(0xff8a30, 2.4);
const shardGeo = build([{ g: cone(0.5, 2.6, 5), c: 0xbfe9ff, m: 'frost', r: [Math.PI, 0, 0], j: 0.12 }], 8);
const jarGeo = build([
  { g: cyl(0.34, 0.42, 0.14, 6), c: 0x2a2233, m: 'iron', p: [0, 0.07, 0] },
  { g: cyl(0.2, 0.3, 0.16, 6), c: 0x2a2233, m: 'iron', p: [0, 1.18, 0] },
  { g: cyl(0.06, 0.06, 0.5, 4), c: 0xf2b33d, m: 'iron', p: [0, 1.5, 0] },
  ...[0, 1, 2, 3].map((i) => ({ g: cyl(0.025, 0.025, 1, 4), c: 0x2a2233, m: 'iron' as const, p: [Math.sin(i * 1.57) * 0.36, 0.62, Math.cos(i * 1.57) * 0.36] as [number, number, number] })),
], 12);
const jarGlassGeo = cyl(0.3, 0.36, 0.96, 6);
const jarGlassMat = surfaced(new THREE.MeshLambertMaterial({ color: 0x8a66ff, emissive: 0x3b2080, emissiveIntensity: 0.8, transparent: true, opacity: 0.55, depthWrite: false, flatShading: true }), LAYER.frost);
const dropPackGeo = build([
  { g: dode(0.46), c: 0xd9a13b, m: 'cloth', p: [0, 0.48, 0], j: 0.05 },
  { g: box(0.76, 0.14, 0.76), c: 0x2a2233, m: 'iron', p: [0, 0.48, 0] },
  { g: ico(0.18, 0), c: 0xfff0b0, m: 'paper', p: [0, 0.96, 0] },
], 23);
const dropBeamGeo = cyl(0.14, 0.28, 7.5, 6);
const GLOAM = 0xff5fa2;
const warn = (opacity: number, color = GLOAM) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4 });

/** Looks up where a unit is standing. Returns its height, or 0 when it is not on screen. */
export interface Anchor {
  (id: number, out: THREE.Vector3): number;
}

export class Fx {
  private scene: THREE.Scene;
  private gen: WorldGen;
  private glow: Particles;
  private dust: Particles;
  get wasm() {
    return this.glow.accelerated && this.dust.accelerated;
  }
  readonly scale = { value: 600 };
  private timed: Timed[] = [];
  private bullets = new Map<number, Bullet>();
  private zones: ZoneFx[] = [];
  private props = new Map<number, Prop>();
  private beams = new Map<number, BeamFx>();
  private tethers: TetherFx[] = [];
  private marks = new Map<number, { o: THREE.Mesh; seen: number }>();
  private drops = new Map<number, { o: THREE.Group; base: number }>();
  private lights: { l: THREE.PointLight; t: number; life: number; k: number }[] = [];
  private bolts: THREE.InstancedMesh;
  private boltLife = new Float32Array(400);
  private boltM: THREE.Matrix4[] = [];
  private boltI = 0;
  private anchor: Anchor;
  /** extra colliders the local player should feel */
  walls: { x: number; z: number; r: number; top: number; until: number }[] = [];
  shake = 0;

  constructor(scene: THREE.Scene, gen: WorldGen, anchor: Anchor) {
    this.scene = scene;
    this.gen = gen;
    this.anchor = anchor;
    this.glow = new Particles(3600, true, this.scale);
    this.dust = new Particles(1400, false, this.scale);
    scene.add(this.glow.points, this.dust.points);
    // A constant number of lights: adding one later would recompile every shader.
    for (let i = 0; i < 3; i++) {
      const l = new THREE.PointLight(0xffffff, 0, 22, 1.6);
      scene.add(l);
      this.lights.push({ l, t: 0, life: 1, k: 0 });
    }
    this.bolts = new THREE.InstancedMesh(boltGeo, bright(0xd9c4ff, 2.6), 400);
    this.bolts.frustumCulled = false;
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < 400; i++) {
      this.boltM.push(zero.clone());
      this.bolts.setMatrixAt(i, zero);
    }
    scene.add(this.bolts);
  }

  setGen(gen: WorldGen) {
    this.gen = gen;
  }

  private near(p: { x: number; z: number }, cam: THREE.Vector3) {
    return Math.hypot(p.x - cam.x, p.z - cam.z);
  }

  light(x: number, y: number, z: number, color: number, k: number, life: number) {
    const s = this.lights.reduce((a, b) => (a.t / a.life < b.t / b.life ? a : b));
    s.l.position.set(x, y, z);
    s.l.color.setHex(color);
    s.t = s.life = life;
    s.k = k;
  }

  private add(o: THREE.Object3D, life: number, fn: Timed['fn']) {
    this.scene.add(o);
    this.timed.push({ o, t: 0, life, fn });
    fn(0, 0, o);
  }

  ringBurst(x: number, y: number, z: number, r: number, color: number, life = 0.45, from = 0.1) {
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(1.6), transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const m = new THREE.Mesh(ringGeo, mat);
    m.position.set(x, y + 0.15, z);
    this.add(m, life, (k) => {
      m.scale.setScalar(Math.max(0.01, r * (from + (1 - from) * (1 - (1 - k) ** 3))));
      mat.opacity = 1 - k;
    });
  }

  /** Small splash in an element's own style. */
  burst(el: number, x: number, y: number, z: number, k = 1) {
    if (el === EMBER) {
      this.glow.emit({ n: 14 * k, x, y, z, spread: 0.2 * k, speed: 5 + 2 * k, up: 3, life: 0.5, size: 0.3 + 0.08 * k, color: 0xffc060, to: 0xc02a10, gravity: -2, drag: 3 });
      this.dust.emit({ n: 4 * k, x, y, z, spread: 0.3 * k, speed: 1.5, up: 2, life: 1, size: 0.5, color: 0x4a3b40, to: 0x1f1a24, drag: 2 });
    } else if (el === TIDE) {
      this.glow.emit({ n: 8 * k, x, y, z, spread: 0.2 * k, speed: 5, up: 3, life: 0.5, size: 0.22, color: 0x8fe6ff, to: 0x1a6fd0, gravity: 14 });
      this.dust.emit({ n: 8 * k, x, y, z, spread: 0.2 * k, speed: 4, up: 4, life: 0.6, size: 0.24, color: 0xe8fbff, to: 0x7fd0ec, gravity: 16 });
    } else if (el === STONE) {
      this.dust.emit({ n: 12 * k, x, y, z, spread: 0.3 * k, speed: 5, up: 4, life: 0.8, size: 0.32, color: 0xc79a55, to: 0x7a5530, gravity: 18, drag: 1 });
      this.dust.emit({ n: 5 * k, x, y, z, spread: 0.5 * k, speed: 1.6, life: 0.9, size: 0.7, color: 0xd9c39a, to: 0xb59f80, drag: 3 });
    } else if (el === GALE) {
      this.glow.emit({ n: 10 * k, x, y, z, spread: 0.3 * k, speed: 8, life: 0.4, size: 0.18, color: 0xbff7db, to: 0x3f9f86, drag: 4 });
      this.dust.emit({ n: 5 * k, x, y, z, spread: 0.4 * k, speed: 4, life: 0.6, size: 0.3, color: 0xf2fff8, to: 0xbfe6d6, drag: 4 });
    } else if (el === VOLT) {
      this.glow.emit({ n: 14 * k, x, y, z, spread: 0.2 * k, speed: 9, life: 0.28, size: 0.2, color: 0xf2e8ff, to: 0x6a3cff, drag: 5 });
    } else {
      this.glow.emit({ n: 8 * k, x, y, z, spread: 0.2 * k, speed: 4, life: 0.5, size: 0.26, color: 0xff7ab8, to: 0x5a1f7a, drag: 3 });
      this.dust.emit({ n: 7 * k, x, y, z, spread: 0.3 * k, speed: 3, life: 0.7, size: 0.4, color: 0x3a2a5e, to: 0x1a1430, drag: 2 });
    }
  }

  /** What everyone sees the instant a move is cast. */
  cast(move: number, x: number, y: number, z: number, yaw: number) {
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    if (move === 99) {
      this.dust.emit({ n: 10, x, y: y + 0.4, z, spread: 0.4, vx: -fx * 3, vz: -fz * 3, speed: 1.5, life: 0.5, size: 0.45, color: 0xf1e6d2, to: 0xc9b9a4, drag: 4 });
      return;
    }
    const el = Math.floor(move / SLOTS);
    const mv = moveAt(move);
    const e = ELEMENTS[el];
    if (mv.kind === 'cone') {
      const r = mv.range!;
      for (let i = 0; i < 5; i++) {
        const n = el === TIDE ? 16 : 20;
        for (let k = 0; k < n / 2; k++) {
          const a = yaw + rnd(mv.arc! * 0.95);
          const inward = el === TIDE;
          const d = inward ? r * (0.45 + Math.random() * 0.55) : 0.8;
          const sp = (inward ? -1 : 1) * r * (inward ? 1.6 : 2.4) * (0.5 + Math.random() * 0.6);
          const p = el === EMBER || el === TIDE ? this.glow : this.dust;
          p.emit({ n: 1, x: x + Math.sin(a) * d, y: y + 0.9 + rnd(0.5), z: z + Math.cos(a) * d, vx: Math.sin(a) * sp, vz: Math.cos(a) * sp, vy: inward ? 1 : 0.6, speed: 1, life: 0.5, size: 0.5, color: el === EMBER ? 0xffb347 : el === TIDE ? 0x9beaff : 0xeefff6, to: e.deep, drag: 3.2 });
        }
      }
      if (el === GALE) this.arcSweep(x, y + 1, z, yaw, r, mv.arc!, 0xd6fff0);
      if (el === EMBER) this.light(x + fx * 3, y + 1.5, z + fz * 3, e.color, 60, 0.4);
    } else if (mv.kind === 'dash') {
      this.burst(el, x, y + 0.4, z, 2.2);
      this.ringBurst(x, y, z, mv.aoe!, e.color);
      this.light(x, y + 1, z, e.color, 50, 0.35);
    } else if (mv.kind === 'shot') this.glow.emit({ n: 5, x: x + fx * 0.7, y: y + 1.25, z: z + fz * 0.7, speed: 3, life: 0.22, size: 0.25, color: e.pale, to: e.color, drag: 4 });
    else if (mv.kind === 'shield') {
      this.burst(STONE, x, y + 0.2, z, 2);
      this.ringBurst(x, y, z, 2, e.color);
    } else if (mv.kind === 'mark') {
      this.glow.emit({ n: 8, x: x + fx * 0.7, y: y + 1.25, z: z + fz * 0.7, speed: 4, life: 0.25, size: 0.28, color: e.pale, to: e.deep, drag: 4 });
    } else if (mv.kind === 'beam') this.light(x + fx * 2, y + 1.4, z + fz * 2, 0xffe2a0, 30, mv.channel!);
    else if (mv.kind === 'tether') this.burst(el, x + fx * 0.8, y + 1.2, z + fz * 0.8, 1.4);
    else if (mv.kind === 'rally') {
      // Still water spreading out from the caster, and mist lifting off everything it reaches.
      this.ringBurst(x, y, z, mv.radius!, e.pale, 0.7, 0.05);
      this.ringBurst(x, y, z, mv.radius! * 0.7, e.color, 0.9, 0.05);
      for (let i = 0; i < 26; i++) {
        const a = Math.random() * 6.28;
        const d = Math.sqrt(Math.random()) * mv.radius!;
        this.glow.emit({ n: 1, x: x + Math.sin(a) * d, y: y + 0.2, z: z + Math.cos(a) * d, up: 4, life: 1, size: 0.22, color: 0xd8fbff, to: 0x2f9fd0, gravity: -2 });
      }
      this.light(x, y + 2, z, e.color, 70, 0.6);
    } else if (mv.kind === 'trap' || mv.kind === 'sentry') this.burst(mv.kind === 'trap' ? STONE : VOLT, x + (mv.kind === 'sentry' ? fx * mv.range! : 0), y + 0.3, z + (mv.kind === 'sentry' ? fz * mv.range! : 0), 1.5);
    else if (mv.kind === 'counter') {
      this.ringBurst(x, y, z, 1.5, e.pale, 0.3, 0.7);
      this.dust.emit({ n: 8, x, y: y + 0.2, z, spread: 0.7, speed: 1.5, up: 1.5, life: 0.5, size: 0.3, color: 0xd9c39a, to: 0x9a805c, drag: 3 });
    } else if (mv.kind === 'swap') this.burst(GALE, x, y + 1, z, 2);
    else if (mv.kind === 'recall') {
      this.burst(VOLT, x, y + 0.6, z, 1.5);
      this.ringBurst(x, y, z, 1.2, e.color, 0.3);
    }
  }

  private arcSweep(x: number, y: number, z: number, yaw: number, r: number, arc: number, color: number) {
    for (let i = 0; i < 3; i++) {
      const g = new THREE.RingGeometry(0.86, 1, 18, 1, Math.PI / 2 - arc, arc * 2).rotateX(-Math.PI / 2).rotateY(Math.PI);
      const mat = new THREE.MeshBasicMaterial({ color, transparent: true, side: THREE.DoubleSide, depthWrite: false });
      const m = new THREE.Mesh(g, mat);
      m.rotation.y = yaw;
      m.position.set(x, y + (i - 1) * 0.6, z);
      this.add(m, 0.4 + i * 0.05, (k) => {
        m.scale.setScalar(r * (0.15 + 0.85 * k));
        mat.opacity = (1 - k) * 0.7;
      });
    }
  }

  shot(id: number, move: number, x: number, y: number, z: number, vx: number, vy: number, vz: number) {
    const o = new THREE.Group();
    let el = -1;
    let g = 0;
    let ttl = 3;
    let wave = false;
    let spin: THREE.Group | null = null;
    let turn: THREE.Vector3 | null = null;
    if (move === MOB_SPIT || move === MOB_NOVA) {
      g = move === MOB_SPIT ? 9 : 0;
      o.add(new THREE.Mesh(ico(move === MOB_SPIT ? 0.3 : 0.42, 0), bright(0xff5fa2, 1.6)));
    } else {
      el = Math.floor(move / SLOTS);
      const mv = moveAt(move);
      g = mv.gravity ?? 0;
      ttl = (mv.ttl ?? 2) + 0.3;
      wave = mv.kind === 'wave';
      if (wave && el === TIDE) {
        const m = new THREE.Mesh(waveGeo, new THREE.MeshLambertMaterial({ color: 0x4fc4ea, emissive: 0x0f4f7a, flatShading: true, transparent: true, opacity: 0.86, side: THREE.DoubleSide }));
        m.scale.set(mv.radius! * 1.05, 1, 1);
        o.add(m);
      } else if (mv.kind === 'mark') {
        // A ring of fire with a coal in it: the brand itself, flying face-on.
        o.add(new THREE.Mesh(brandGeo, bright(0xffa040, 2.4)), new THREE.Mesh(ico(0.12, 0), bright(0xffe2a0, 2.6)));
      } else if (mv.turn) {
        // Two wide blades back to back, spinning flat like a thrown hoop.
        spin = new THREE.Group();
        for (const r of [0, Math.PI]) {
          const m = new THREE.Mesh(bladeGeo, bright(0xc8ffe6, 1.6));
          m.rotation.y = r;
          spin.add(m);
        }
        spin.scale.setScalar(mv.radius! * 1.7);
        o.add(spin);
        turn = new V(vx, vy, vz).multiplyScalar(-1 / mv.turn);
      } else if (!wave) {
        const big = mv.aoe ? 1.9 : 1;
        if (el === EMBER) o.add(new THREE.Mesh(ico(0.24 * big, 0), bright(0xffa040, 2.2)));
        else if (el === TIDE) {
          const m = new THREE.Mesh(ico(0.22, 1), bright(0x7fdcff, 1.3));
          m.scale.z = 3;
          o.add(m);
        } else if (el === STONE) o.add(new THREE.Mesh(rockGeo, solid));
        else o.add(new THREE.Mesh(bladeGeo, bright(0xc8ffe6, 1.5)));
      }
    }
    o.position.set(x, y, z);
    this.scene.add(o);
    if (spin) o.userData.spin = spin;
    this.bullets.set(id, { o, move, el, v: new V(vx, vy, vz), g, ttl, wave, trail: 0, a: turn });
  }

  endShot(id: number, x: number, y: number, z: number, hit: boolean) {
    const b = this.bullets.get(id);
    if (!b) return;
    this.bullets.delete(id);
    b.o.removeFromParent();
    if (b.wave) return this.burst(b.el, x, y + 0.6, z, 2.5);
    const aoe = b.el >= 0 ? (moveAt(b.move).aoe ?? 0) : 0;
    if (aoe) {
      this.burst(b.el, x, y + 0.4, z, 6);
      this.ringBurst(x, this.gen.groundAt(x, z), z, aoe, ELEMENTS[b.el].color, 0.5);
      this.light(x, y + 2, z, ELEMENTS[b.el].color, 160, 0.6);
      this.shakeAt(x, z, 0.5);
    } else if (hit) this.burst(b.el, x, y, z, 1);
  }

  private focus = new V();
  shakeAt(x: number, z: number, k: number) {
    this.shake = Math.min(1, this.shake + k * Math.max(0, 1 - Math.hypot(x - this.focus.x, z - this.focus.z) / 26));
  }

  zone(id: number, owner: number, move: number, x: number, y: number, z: number, vx: number, vz: number, r: number, delay: number, ttl: number) {
    if (move === MOB_SLAM) {
      this.ringBurst(x, y, z, r, 0xff8ac0, 0.5);
      this.burst(STONE, x, y + 0.3, z, 3.5);
      this.shakeAt(x, z, 0.8);
      return;
    }
    if (move === MOB_CHARGE) return this.warnStrip(id, x, z, vx, vz, r, delay, ttl);
    if (move === MOB_SWEEP) return this.warnFan(id, x, z, Math.atan2(vx, vz), r, delay, ttl);
    if (move === MOB_LOB) return this.warnDrop(id, owner, x, y, z, r, delay);
    if (move === MOB_ERUPT) return this.warnDrop(id, 0, x, y, z, r, delay);
    if (move >= MOB_SPIT) return;
    const kind = moveAt(move).kind;
    if (kind === 'trap') return this.trap(id, x, y, z, r, delay, ttl);
    if (kind === 'sentry') return this.jar(id, x, y, z, r, ttl);
    if (kind === 'recall') return this.spark(id, x, y, z, ttl);
    const o = new THREE.Group();
    o.position.set(x, y, z);
    const el = Math.floor(move / SLOTS);
    const c = ELEMENTS[el].color;
    const disc = (color: number, op: number) => {
      const m = new THREE.Mesh(discGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: op, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }));
      m.scale.setScalar(r);
      m.position.y = 0.14;
      o.add(m);
      const e = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(1.7), transparent: true, opacity: 0.9, depthWrite: false }));
      e.scale.setScalar(r);
      e.position.y = 0.18;
      o.add(e);
    };
    if (el === GALE) {
      for (let i = 0; i < 7; i++) {
        const t = new THREE.Mesh(new THREE.TorusGeometry(0.55 + i * 0.36, 0.06 + i * 0.012, 3, 16, Math.PI * 1.55).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xd6fff0, transparent: true, opacity: 0.75 - i * 0.05 }));
        t.position.y = 0.25 + i * 0.78;
        o.add(t);
      }
    } else disc(c, el === EMBER ? 0.28 : el === TIDE ? 0.4 : 0.16);
    if (delay > 0) this.warnRing(-Math.abs(id) - 1, x, y, z, r, delay, c);
    this.scene.add(o);
    this.zones.push({ id, move, owner, p: o.position, vx, vz, r, delay, ttl, o, acc: 0 });
  }

  /** Element-colored ground telegraph that fills until a delayed strike lands. */
  private warnRing(id: number, x: number, y: number, z: number, r: number, delay: number, color: number) {
    const o = new THREE.Group();
    o.position.set(x, y, z);
    const base = new THREE.Mesh(discGeo, warn(0.18, color));
    base.scale.setScalar(r);
    base.position.y = 0.13;
    const fill = new THREE.Mesh(discGeo, warn(0.46, color));
    fill.position.y = 0.16;
    const edge = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(1.8), transparent: true, opacity: 0.95, depthWrite: false }));
    edge.scale.setScalar(r);
    edge.position.y = 0.2;
    o.add(base, fill, edge);
    this.prop(id, o, delay + 0.14, (t) => {
      const k = Math.min(1, t / delay);
      fill.scale.setScalar(Math.max(0.01, r * k));
      if (t >= delay) {
        const out = 1 - Math.min(1, (t - delay) / 0.14);
        (base.material as THREE.MeshBasicMaterial).opacity = 0.18 * out;
        (fill.material as THREE.MeshBasicMaterial).opacity = 0.46 * out;
        (edge.material as THREE.MeshBasicMaterial).opacity = 0.95 * out;
      }
    });
  }

  addDrops(list: DropView[]) {
    for (const d of list) {
      if (this.drops.has(d.id)) continue;
      const o = new THREE.Group();
      o.position.set(d.x, d.y, d.z);
      const pack = new THREE.Mesh(dropPackGeo, solid);
      pack.castShadow = true;
      const beam = new THREE.Mesh(dropBeamGeo, new THREE.MeshBasicMaterial({ color: d.col, transparent: true, opacity: 0.28, depthWrite: false, blending: THREE.AdditiveBlending }));
      beam.position.y = 3.8;
      const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: d.col, transparent: true, opacity: 0.72, depthWrite: false }));
      ring.scale.setScalar(1.3);
      ring.position.y = 0.14;
      o.add(pack, beam, ring);
      this.scene.add(o);
      this.drops.set(d.id, { o, base: d.y });
    }
  }

  delDrops(ids: number[]) {
    for (const id of ids) {
      const d = this.drops.get(id);
      if (d) {
        d.o.removeFromParent();
        this.drops.delete(id);
      }
    }
  }

  clearDrops() {
    for (const d of this.drops.values()) d.o.removeFromParent();
    this.drops.clear();
  }

  /** The server cut something short: a trap sprung, a line snapped, a jar replaced. */
  end(id: number) {
    for (const k of [id, -Math.abs(id) - 1]) {
      const p = this.props.get(k);
      if (p) {
        p.o.removeFromParent();
        this.props.delete(k);
      }
    }
    this.zones = this.zones.filter((z) => z.id !== id || (z.o.removeFromParent(), false));
    this.tethers = this.tethers.filter((t) => t.id !== id || (t.o.removeFromParent(), false));
  }

  private prop(id: number, o: THREE.Object3D, life: number, fn: Prop['fn']) {
    this.scene.add(o);
    this.props.set(id, { o, t: 0, life, fn });
    fn(0, 0);
  }

  /** A sheet lying on the ground, following its rises and dips. `at` maps (0..1, 0..1) to a spot on the map. */
  private patch(nu: number, nv: number, at: (u: number, v: number) => [number, number]) {
    const pos: number[] = [];
    const pt = (u: number, v: number) => {
      const [x, z] = at(u, v);
      pos.push(x, Math.max(-0.4, this.gen.groundAt(x, z)) + 0.16, z);
    };
    // Rows run along u, so drawing only the first part of the buffer fills the shape from its near edge outward.
    for (let i = 0; i < nu; i++)
      for (let j = 0; j < nv; j++) {
        const [u0, u1, v0, v1] = [i / nu, (i + 1) / nu, j / nv, (j + 1) / nv];
        pt(u0, v0); pt(u1, v0); pt(u1, v1);
        pt(u0, v0); pt(u1, v1); pt(u0, v1);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    return g;
  }

  /** A warning that fills up until the attack lands: faint all over, bright where it has filled. */
  private warning(id: number, g: THREE.BufferGeometry, delay: number, ttl: number, land?: () => void) {
    const o = new THREE.Group();
    const base = new THREE.Mesh(g, warn(0.2));
    const fill = new THREE.Mesh(g.clone(), warn(0.5));
    base.frustumCulled = fill.frustumCulled = false;
    o.add(base, fill);
    const n = g.attributes.position.count;
    let landed = false;
    this.prop(id, o, delay + ttl, (t) => {
      const k = Math.min(1, t / delay);
      fill.geometry.setDrawRange(0, Math.floor((n / 6) * k) * 6);
      if (t >= delay) {
        if (!landed) land?.();
        landed = true;
        const out = 1 - Math.min(1, (t - delay) / ttl);
        (base.material as THREE.MeshBasicMaterial).opacity = 0.2 * out;
        (fill.material as THREE.MeshBasicMaterial).opacity = 0.5 * out;
      }
    });
  }

  private warnStrip(id: number, x: number, z: number, dx: number, dz: number, half: number, delay: number, ttl: number) {
    const len = Math.hypot(dx, dz) || 1;
    const sx = (dz / len) * half;
    const sz = (-dx / len) * half;
    this.warning(id, this.patch(12, 1, (u, v) => [x + dx * u + sx * (v * 2 - 1), z + dz * u + sz * (v * 2 - 1)]), delay, ttl);
  }

  private warnFan(id: number, x: number, z: number, yaw: number, r: number, delay: number, ttl: number) {
    const g = this.patch(5, 8, (u, v) => {
      const a = yaw + (v * 2 - 1) * SWEEP_ARC;
      return [x + Math.sin(a) * r * u, z + Math.cos(a) * r * u];
    });
    this.warning(id, g, delay, ttl, () => {
      this.arcSweep(x, this.gen.groundAt(x, z) + 1.4, z, yaw, r, SWEEP_ARC, 0xff9ad0);
      this.shakeAt(x, z, 0.5);
    });
  }

  /** Where something is about to land or burst: a disc that fills from the middle. With a thrower, the shard is shown on its way over. */
  private warnDrop(id: number, owner: number, x: number, y: number, z: number, r: number, delay: number) {
    const o = new THREE.Group();
    o.position.set(x, y, z);
    const disc = new THREE.Mesh(discGeo, warn(0.2));
    disc.scale.setScalar(r);
    disc.position.y = 0.15;
    const fill = new THREE.Mesh(discGeo, warn(0.45));
    fill.position.y = 0.17;
    const edge = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(GLOAM).multiplyScalar(1.7), transparent: true, depthWrite: false }));
    edge.scale.setScalar(r);
    edge.position.y = 0.19;
    o.add(disc, fill, edge);
    // Thrown from the creature's back in a high arc, so you can see who sent it as well as where it is going.
    const from = new V();
    const h = owner ? this.anchor(owner, from) : 0;
    const shard = h ? new THREE.Mesh(shardGeo, solid) : null;
    if (shard) {
      from.set(from.x - x, from.y + h - y, from.z - z);
      o.add(shard);
    }
    let landed = false;
    const was = new V();
    this.prop(id, o, delay + 0.05, (t) => {
      const k = Math.min(1, t / delay);
      fill.scale.setScalar(Math.max(0.01, r * k));
      if (shard) {
        was.copy(shard.position);
        shard.position.copy(from).multiplyScalar(1 - k);
        shard.position.y += 1.3 * k + Math.sin(k * Math.PI) * 9;
        // Point first, the way it is travelling: up and over, then down.
        if (was.sub(shard.position).lengthSq() > 1e-6) shard.quaternion.setFromUnitVectors(UP, was.normalize());
        shard.visible = k < 1;
      }
      if (t >= delay && !landed) {
        landed = true;
        if (!shard) return;
        this.ringBurst(x, y, z, r, 0xd8f4ff, 0.4, 0.5);
        this.dust.emit({ n: 26, x, y: y + 0.4, z, spread: r * 0.5, speed: 7, up: 5, life: 0.7, size: 0.4, color: 0xe8f8ff, to: 0x8fb8d8, gravity: 16 });
        this.glow.emit({ n: 10, x, y: y + 0.5, z, spread: 0.6, speed: 5, life: 0.5, size: 0.3, color: 0xff9ad0, to: 0x4a1f7a, drag: 3 });
        this.shakeAt(x, z, 0.45);
      }
    });
  }

  /** A buried snare: stones gather while it arms, then sit in a ring that is easy to miss and fair to spot. */
  private trap(id: number, x: number, y: number, z: number, r: number, delay: number, ttl: number) {
    const o = new THREE.Group();
    o.position.set(x, y, z);
    const stones: THREE.Mesh[] = [];
    for (let i = 0; i < 7; i++) {
      const m = new THREE.Mesh(rockGeo, solid);
      const a = (i / 7) * Math.PI * 2;
      m.position.set(Math.sin(a) * r * 0.62, 0.1, Math.cos(a) * r * 0.62);
      m.rotation.set(i, i * 2, i * 3);
      m.scale.setScalar(0.75);
      o.add(m);
      stones.push(m);
    }
    const edge = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: ELEMENTS[STONE].color, transparent: true, opacity: 0.4, depthWrite: false }));
    edge.scale.setScalar(r * 0.62);
    edge.position.y = 0.14;
    o.add(edge);
    this.prop(id, o, delay + ttl, (t) => {
      const k = Math.min(1, t / delay);
      // Risen while arming, then settled almost flush with the ground.
      stones.forEach((m) => (m.position.y = -0.5 + 0.6 * Math.sin(k * Math.PI * 0.75) * 1.3));
      (edge.material as THREE.MeshBasicMaterial).opacity = k < 1 ? 0.75 * k : 0.28 + Math.sin(t * 3) * 0.08;
    });
  }

  /** A jar of bottled storm on the ground, with a faint ring showing how far it can reach. */
  private jar(id: number, x: number, y: number, z: number, r: number, ttl: number) {
    const o = new THREE.Group();
    o.position.set(x, y, z);
    const frame = new THREE.Mesh(jarGeo, solid);
    frame.castShadow = true;
    const glass = new THREE.Mesh(jarGlassGeo, jarGlassMat.clone());
    glass.position.y = 0.62;
    const core = new THREE.Mesh(ico(0.17, 0), bright(0xf0e4ff, 2.6));
    core.position.y = 0.62;
    const reach = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: ELEMENTS[VOLT].color, transparent: true, opacity: 0.16, depthWrite: false }));
    reach.scale.setScalar(r);
    reach.position.y = 0.15;
    o.add(frame, glass, core, reach);
    this.prop(id, o, ttl, (t) => {
      const rise = Math.min(1, t / 0.18);
      const fade = Math.min(1, (ttl - t) / 0.4);
      o.scale.set(1, Math.max(0.01, rise * fade), 1);
      core.scale.setScalar(0.8 + Math.sin(t * 17) * 0.25);
      core.rotation.set(t * 5, t * 7, 0);
      // The storm inside runs down as the jar empties.
      glass.scale.y = Math.max(0.05, 1 - t / ttl);
      glass.position.y = 0.14 + 0.48 * glass.scale.y;
      if (Math.random() < 0.25) this.bolt(new V(x, y + 0.62, z), new V(x + rnd(0.5), y + 0.3 + Math.random() * 1.2, z + rnd(0.5)), 0.02, 0.09);
    });
  }

  /** The spark a recall leaves behind. */
  private spark(id: number, x: number, y: number, z: number, ttl: number) {
    const o = new THREE.Group();
    o.position.set(x, y, z);
    const core = new THREE.Mesh(ico(0.2, 0), bright(0xf0e4ff, 2.6));
    const edge = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(ELEMENTS[VOLT].color).multiplyScalar(1.6), transparent: true, opacity: 0.8, depthWrite: false }));
    edge.position.y = 0.15;
    o.add(core, edge);
    this.prop(id, o, ttl, (t) => {
      core.position.y = 1.1 + Math.sin(t * 4) * 0.12;
      core.rotation.set(t * 4, t * 6, 0);
      // The ring tightens as the six seconds run out.
      edge.scale.setScalar(0.4 + 0.9 * Math.max(0, 1 - t / ttl));
      if (Math.random() < 0.2) this.bolt(new V(x, y + 1.1, z), new V(x + rnd(0.3), y + 0.1, z + rnd(0.3)), 0.02, 0.1);
    });
  }

  /** A move's second strike going off: a trap closing, a counter landing, something bursting out of the ground. */
  pop(move: number, x: number, y: number, z: number, r: number) {
    if (move === MOB_SWEEP) return;
    if (move === MOB_ERUPT) {
      this.ringBurst(x, y, z, r, 0xff8ac0, 0.45);
      this.dust.emit({ n: 30, x, y: y + 0.3, z, spread: 1, speed: 7, up: 7, life: 0.8, size: 0.45, color: 0xb59f80, to: 0x5e4a3a, gravity: 16 });
      this.shakeAt(x, z, 0.6);
      return;
    }
    const kind = moveAt(move).kind;
    const el = Math.floor(move / SLOTS);
    if (kind === 'trap' || kind === 'counter') {
      // Trap: jaws of stone closing from all round. Counter: one spike, straight up under the culprit.
      const n = kind === 'trap' ? 7 : 1;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const d = kind === 'trap' ? r * 0.5 : 0;
        const m = new THREE.Mesh(spikeGeo, solid);
        const big = kind === 'trap' ? 1 : 1.7;
        m.scale.setScalar(big);
        m.rotation.set(Math.cos(a) * -0.45 * (n > 1 ? 1 : 0), a, Math.sin(a) * 0.45 * (n > 1 ? 1 : 0));
        m.castShadow = true;
        const px = x + Math.sin(a) * d;
        const pz = z + Math.cos(a) * d;
        this.add(m, 0.9, (k) => m.position.set(px, y - 2.6 * big + 2.5 * big * Math.min(1, k * 8) - Math.max(0, k - 0.6) * 7, pz));
      }
      this.burst(STONE, x, y + 0.4, z, 4);
      this.ringBurst(x, y, z, r, ELEMENTS[STONE].color, 0.45);
      this.shakeAt(x, z, 0.5);
      return;
    }
    this.burst(el, x, y + 0.8, z, 4);
    this.ringBurst(x, y, z, r, ELEMENTS[el].color, 0.4);
    this.light(x, y + 1.5, z, ELEMENTS[el].color, 120, 0.3);
  }

  /** One pulse of a held beam. The first call makes it; later ones move where it ends. */
  beam(unit: number, move: number, x: number, y: number, z: number, ttl: number) {
    let b = this.beams.get(unit);
    if (!b) {
      const o = new THREE.Group();
      const core = new THREE.Mesh(beamGeo, bright(0xfff3d0, 2.4));
      const halo = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ color: ELEMENTS[Math.floor(move / SLOTS)].color, transparent: true, opacity: 0.4, depthWrite: false, blending: THREE.AdditiveBlending }));
      o.add(halo, core);
      this.scene.add(o);
      b = { o, core, halo, end: new V(x, y, z), to: new V(x, y, z), life: ttl };
      this.beams.set(unit, b);
    }
    b.to.set(x, y, z);
    b.life = ttl;
  }

  tether(id: number, from: number, to: number, move: number, ttl: number) {
    const mob = move >= MOB_SPIT;
    const color = mob ? GLOAM : ELEMENTS[Math.floor(move / SLOTS)].color;
    const o = new THREE.Mesh(boltGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(1.5), transparent: true, opacity: 0.85, depthWrite: false }));
    o.frustumCulled = false;
    this.scene.add(o);
    this.tethers.push({ id, from, to, move, life: ttl, o });
  }

  wall(x: number, z: number, yaw: number, ttl: number) {
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const until = performance.now() / 1000 + ttl;
    for (let i = -2; i <= 2; i++) {
      const wx = x + fz * i * 1.35 - fx * Math.abs(i) * 0.25;
      const wz = z - fx * i * 1.35 - fz * Math.abs(i) * 0.25;
      const g = this.gen.groundAt(wx, wz);
      this.walls.push({ x: wx, z: wz, r: 0.95, top: g + 3.2, until });
      const m = new THREE.Mesh(slabGeo, solid);
      m.castShadow = m.receiveShadow = true;
      m.rotation.set(rnd(0.06), yaw + rnd(0.15), rnd(0.07));
      m.position.set(wx, g - 4, wz);
      this.burst(STONE, wx, g + 0.3, wz, 1.2);
      this.add(m, ttl, (_k, _dt) => {
        const t = m.userData.t = (m.userData.t ?? 0) + _dt;
        const rise = 1 - Math.max(0, 1 - t / 0.22) ** 3;
        const sink = Math.max(0, (t - ttl + 0.35) / 0.35);
        m.position.y = g - 3.6 * (1 - rise) - 4 * sink;
      });
    }
    this.shakeAt(x, z, 0.35);
  }

  bolt(a: THREE.Vector3, b: THREE.Vector3, w = 0.07, life = 0.2) {
    const d = a.distanceTo(b);
    const n = Math.max(2, Math.min(16, Math.ceil(d / 1.1)));
    const p = a.clone();
    const q = new V();
    const m = new THREE.Matrix4();
    const look = new THREE.Matrix4();
    const up = new V(0, 1, 0);
    for (let i = 1; i <= n; i++) {
      q.lerpVectors(a, b, i / n);
      if (i < n) q.add(new V(rnd(), rnd(), rnd()).multiplyScalar(Math.min(0.9, d * 0.06)));
      const len = p.distanceTo(q);
      look.lookAt(q, p, up);
      m.copy(look).scale(new V(w, w, len));
      m.setPosition((p.x + q.x) / 2, (p.y + q.y) / 2, (p.z + q.z) / 2);
      this.boltM[this.boltI].copy(m);
      this.boltLife[this.boltI] = life * (0.7 + Math.random() * 0.5);
      this.bolts.setMatrixAt(this.boltI, m);
      this.boltI = (this.boltI + 1) % 400;
      p.copy(q);
    }
    this.bolts.instanceMatrix.needsUpdate = true;
  }

  lightning(pts: number[]) {
    for (let i = 0; i + 5 < pts.length; i += 3) {
      const a = new V(pts[i], pts[i + 1], pts[i + 2]);
      const b = new V(pts[i + 3], pts[i + 4], pts[i + 5]);
      this.bolt(a, b, 0.06);
      this.bolt(a, b, 0.03, 0.14);
      this.burst(VOLT, b.x, b.y, b.z, 0.7);
    }
    this.light(pts[3], pts[4], pts[5], 0xb08cff, 30, 0.18);
  }

  blink(a: number[], b: number[], el = VOLT) {
    if (el === GALE) {
      // Not a bolt but a draught: a streak of leaves and air along the way they went.
      for (let i = 0; i <= 14; i++) {
        const k = i / 14;
        this.dust.emit({ n: 2, x: a[0] + (b[0] - a[0]) * k, y: a[1] + (b[1] - a[1]) * k + 1 + Math.sin(k * Math.PI) * 1.4, z: a[2] + (b[2] - a[2]) * k, spread: 0.3, speed: 1.5, life: 0.5 + k * 0.2, size: 0.3, color: 0xf2fff8, to: 0x7fe3b4, drag: 2 });
      }
      this.ringBurst(a[0], a[1], a[2], 1.6, 0xd6fff0, 0.35);
      this.ringBurst(b[0], b[1], b[2], 1.6, 0xd6fff0, 0.35);
    } else this.bolt(new V(a[0], a[1] + 1, a[2]), new V(b[0], b[1] + 1, b[2]), 0.09, 0.28);
    this.burst(el, a[0], a[1] + 1, a[2], 2);
    this.burst(el, b[0], b[1] + 1, b[2], 2);
  }

  /** The sigil turning over a branded head. Called every frame it lasts; it goes out when the calls stop. */
  brand(id: number, x: number, y: number, z: number) {
    const now = performance.now() / 1000;
    let m = this.marks.get(id);
    if (!m) {
      m = { o: new THREE.Mesh(sigilGeo, sigilMat), seen: 0 };
      this.scene.add(m.o);
      this.marks.set(id, m);
    }
    m.seen = now;
    // Clear of the name and health bar, which sit just over the head.
    m.o.position.set(x, y + 1.35 + Math.sin(now * 4) * 0.07, z);
    m.o.rotation.y = now * 2.6;
    if (Math.random() < 0.25) this.glow.emit({ n: 1, x, y: y + 1.3, z, spread: 0.35, life: 0.5, size: 0.2, color: 0xffe2a0, to: 0xff4a10, gravity: 3 });
  }

  heal(x: number, y: number, z: number) {
    this.glow.emit({ n: 5, x, y: y + 0.6, z, spread: 0.5, up: 3, life: 0.8, size: 0.2, color: 0xa8ffe0, to: 0x2f9fd0, gravity: -2 });
  }

  /** Twin spirals unroll around the Wick on a perfect dodge or a gate crossing. */
  flourish(p: THREE.Vector3, tint: number, finish = false) {
    const { x, y, z } = p;
    const radius = finish ? 3.6 : 1.65;
    this.ringBurst(x, y, z, radius, tint, 0.32);
    this.light(x, y + 1.1, z, tint, finish ? 72 : 28, 0.36);
    for (const sign of [-1, 1]) {
      this.glow.emit({
        n: finish ? 52 : 18, x, y: y + 0.75, z, spread: 0.32,
        vx: sign * radius * 3, speed: radius * 1.4, up: finish ? 8 : 3.5, curl: sign * 6, drag: 0.8,
        life: finish ? 1.25 : 0.68, size: 0.16, color: 0xfff5c6, to: tint,
      });
    }
  }

  /** Spark trails peel away from either side of a glide. */
  slipstream(p: THREE.Vector3, yaw: number, el: number) {
    const dx = Math.cos(yaw), dz = -Math.sin(yaw);
    for (const side of [-1, 1]) {
      this.glow.emit({
        n: 1, x: p.x + side * dx * 0.68, y: p.y + 1.1, z: p.z + side * dz * 0.68,
        vx: side * dx * 2, vy: -0.8, vz: side * dz * 2, curl: -side * 5,
        life: 0.42, size: 0.14, color: ELEMENTS[el].pale, to: ELEMENTS[el].color,
      });
    }
  }

  /** A light going out: used for every death. */
  death(x: number, y: number, z: number, el: number, big = 1) {
    this.burst(el, x, y + 1, z, 3.5 * big);
    this.ringBurst(x, y, z, 2.6 * big, el >= 0 ? ELEMENTS[el].color : 0xff7ab8, 0.6);
  }

  reaction(x: number, y: number, z: number, a: number, b: number) {
    this.burst(a, x, y, z, 1.8);
    this.burst(b, x, y, z, 1.8);
    this.ringBurst(x, y - 0.8, z, 3.2, ELEMENTS[a].pale, 0.4);
  }

  overglow(x: number, y: number, z: number) {
    for (let i = 0; i < 5; i++) {
      this.ringBurst(x, y + i * 0.45, z, 3 + i, ELEMENTS[i].color, 0.6 + i * 0.08);
      this.burst(i, x, y + 1, z, 1.6);
    }
    this.light(x, y + 2, z, 0xfff0d0, 220, 0.8);
    this.shakeAt(x, z, 0.5);
  }

  aura(x: number, y: number, z: number) {
    const e = ELEMENTS[Math.floor(Math.random() * 5)];
    const a = Math.random() * 6.28;
    this.glow.emit({ n: 1, x: x + Math.sin(a) * 0.8, y: y + Math.random() * 1.8, z: z + Math.cos(a) * 0.8, up: 3, life: 0.7, size: 0.26, color: e.pale, to: e.color, gravity: -3 });
  }

  /** Grit lifting off the ground round someone braced for a hit. */
  grit(x: number, y: number, z: number) {
    const a = Math.random() * 6.28;
    this.dust.emit({ n: 1, x: x + Math.sin(a) * 0.9, y: y + 0.1, z: z + Math.cos(a) * 0.9, up: 2.6, life: 0.45, size: 0.22, color: 0xe8d2a0, to: 0x9a805c, gravity: -1 });
  }
  embers(x: number, y: number, z: number) {
    this.glow.emit({ n: 1, x, y: y + 0.9, z, spread: 0.45, up: 2, life: 0.5, size: 0.3, color: 0xffb050, to: 0xc02a10, gravity: -3 });
  }
  drips(x: number, y: number, z: number) {
    this.dust.emit({ n: 1, x, y: y + 1.2, z, spread: 0.45, life: 0.5, size: 0.13, color: 0xbfefff, to: 0x5fc0e8, gravity: 12 });
  }
  steps(x: number, y: number, z: number, wet: boolean) {
    this.dust.emit({ n: 2, x, y: y + 0.1, z, spread: 0.15, speed: 0.8, up: wet ? 2.5 : 0.7, life: 0.45, size: wet ? 0.18 : 0.28, color: wet ? 0xe6faff : 0xe0cfae, to: wet ? 0x9fdcf0 : 0xb9a88c, gravity: wet ? 8 : 0, drag: 3 });
  }
  motes(cam: THREE.Vector3, night: number) {
    // Fireflies after dark, drifting seeds by day.
    const a = Math.random() * 6.28;
    const d = 6 + Math.random() * 26;
    const x = cam.x + Math.sin(a) * d;
    const z = cam.z + Math.cos(a) * d;
    const y = Math.max(0, this.gen.groundAt(x, z)) + 0.5 + Math.random() * 3;
    if (night > 0.45) this.glow.emit({ n: 1, x, y, z, speed: 0.8, life: 3, size: 0.13, color: 0xffd873, to: 0x9fe07a, drag: 0 });
    else this.dust.emit({ n: 1, x, y, z, vx: 1.2, speed: 0.5, life: 3.5, size: 0.09, color: 0xfffbe8, to: 0xfff0c8, drag: 0 });
  }

  update(dt: number, focus: THREE.Vector3) {
    this.focus.copy(focus);
    this.shake = Math.max(0, this.shake - dt * 2.4);
    const now = performance.now() / 1000;
    if (this.walls.length) this.walls = this.walls.filter((w) => w.until > now);

    for (const [id, b] of this.bullets) {
      b.ttl -= dt;
      b.v.y -= b.g * dt;
      if (b.a) b.v.addScaledVector(b.a, dt);
      b.o.position.addScaledVector(b.v, dt);
      if (b.wave) b.o.position.y = Math.max(-0.4, this.gen.groundAt(b.o.position.x, b.o.position.z));
      const p = b.o.position;
      const spin = b.o.userData.spin as THREE.Group | undefined;
      if (spin) spin.rotation.y += dt * 26;
      else {
        b.o.rotation.y = Math.atan2(b.v.x, b.v.z);
        if (b.el === STONE || b.el === EMBER) b.o.rotation.x += dt * 9;
        if (b.el === GALE) b.o.rotation.z += dt * 14;
      }
      if (this.near(p, focus) < 90) {
        b.trail += dt;
        while (b.trail > 0.016) {
          b.trail -= 0.016;
          if (b.wave && b.el === STONE) {
            if (Math.random() < 0.5) {
              const m = new THREE.Mesh(spikeGeo, solid);
              const y = p.y;
              m.position.set(p.x + rnd(1.3), y - 2, p.z + rnd(1.3));
              m.rotation.set(rnd(0.3), Math.random() * 6, rnd(0.3));
              m.castShadow = true;
              this.add(m, 0.95, (k) => (m.position.y = y - 2.4 + 2.2 * Math.min(1, k * 7) - Math.max(0, k - 0.6) * 7));
              this.dust.emit({ n: 3, x: p.x, y: y + 0.3, z: p.z, spread: 1, speed: 3, up: 4, life: 0.6, size: 0.4, color: 0xd9c39a, to: 0x9a805c, gravity: 10 });
            }
          } else if (b.wave) this.dust.emit({ n: 3, x: p.x + rnd(3.6) * Math.cos(b.o.rotation.y), y: p.y + 1.7, z: p.z - rnd(3.6) * Math.sin(b.o.rotation.y), speed: 1.5, up: 2, life: 0.5, size: 0.35, color: 0xffffff, to: 0x9fdcf0, gravity: 9 });
          else if (b.el === EMBER) this.glow.emit({ n: moveAt(b.move).aoe ? 4 : 2, x: p.x, y: p.y, z: p.z, spread: 0.12, speed: 0.7, up: 0.8, life: 0.35, size: moveAt(b.move).aoe ? 0.55 : 0.34, color: 0xffb040, to: 0xb0200a });
          else if (b.el === TIDE) this.glow.emit({ n: 1, x: p.x, y: p.y, z: p.z, spread: 0.1, speed: 0.6, life: 0.3, size: 0.22, color: 0xa8efff, to: 0x1f7fd0, gravity: 4 });
          else if (b.el === GALE) this.glow.emit({ n: 1, x: p.x, y: p.y, z: p.z, spread: 0.3, life: 0.18, size: 0.12, color: 0xc8ffe6, to: 0x3f9f86 });
          else if (b.el === -1) this.glow.emit({ n: 1, x: p.x, y: p.y, z: p.z, spread: 0.1, life: 0.35, size: 0.3, color: 0xff7ab8, to: 0x4a1f7a });
          else if (Math.random() < 0.3) this.dust.emit({ n: 1, x: p.x, y: p.y, z: p.z, life: 0.4, size: 0.25, color: 0xd9c39a, to: 0x9a805c });
        }
      }
      if (b.ttl <= 0) {
        b.o.removeFromParent();
        this.bullets.delete(id);
      }
    }

    this.zones = this.zones.filter((z) => {
      const el = Math.floor(z.move / SLOTS);
      const mv = moveAt(z.move);
      if (mv.at === 'follow') this.anchor(z.owner, z.p);
      z.p.x += z.vx * dt;
      z.p.z += z.vz * dt;
      if (z.vx || z.vz) z.p.y = Math.max(-0.4, this.gen.groundAt(z.p.x, z.p.z));
      z.acc += dt;
      if (z.delay > 0) {
        z.delay -= dt;
        const k = 1 - Math.max(0, z.delay) / (mv.delay || 1);
        z.o.children[0].scale.setScalar(z.r * k);
        if (Math.random() < 0.6) {
          const a = Math.random() * 6.28;
          const s = new V(z.p.x + Math.sin(a) * z.r * 0.9, z.p.y + 0.2, z.p.z + Math.cos(a) * z.r * 0.9);
          this.bolt(s, s.clone().add(new V(rnd(0.8), 1 + Math.random() * 1.5, rnd(0.8))), 0.025, 0.1);
        }
        if (z.delay <= 0) {
          z.o.removeFromParent();
          if (mv.at === 'aim') {
            for (let i = 0; i < 3; i++) this.bolt(new V(z.p.x + rnd(9), z.p.y + 42, z.p.z + rnd(9)), z.p.clone(), 0.2 - i * 0.05, 0.32);
          } else for (let i = 0; i < 10; i++) this.bolt(z.p.clone().add(new V(0, 1, 0)), z.p.clone().add(new V(Math.sin(i * 0.63) * z.r, 0.3 + Math.random() * 2, Math.cos(i * 0.63) * z.r)), 0.05, 0.28);
          this.burst(VOLT, z.p.x, z.p.y + 0.5, z.p.z, 4);
          this.ringBurst(z.p.x, z.p.y, z.p.z, z.r, 0xc9b0ff, 0.4, 0.4);
          this.light(z.p.x, z.p.y + 3, z.p.z, 0xb08cff, 260, 0.35);
          this.shakeAt(z.p.x, z.p.z, 0.6);
          return false;
        }
        return true;
      }
      z.ttl -= dt;
      if (z.ttl <= 0) {
        z.o.removeFromParent();
        return false;
      }
      const a = Math.random() * 6.28;
      const d = Math.sqrt(Math.random()) * z.r;
      const x = z.p.x + Math.sin(a) * d;
      const zz = z.p.z + Math.cos(a) * d;
      if (el === EMBER) this.glow.emit({ n: 3, x, y: z.p.y + 0.2, z: zz, spread: 0.4, up: 4, life: 0.6, size: 0.55, color: 0xffa338, to: 0xb0200a, gravity: -3 });
      else if (el === TIDE) {
        if (Math.random() < 0.6) this.glow.emit({ n: 1, x, y: z.p.y + 0.2, z: zz, up: 3, life: 1, size: 0.2, color: 0xb8fff0, to: 0x2f9fd0, gravity: -1.5 });
        z.o.children[1].scale.setScalar(z.r * (0.4 + 0.6 * ((z.acc * 0.7) % 1)));
      } else if (el === GALE) {
        z.o.children.forEach((t, i) => {
          t.rotation.y -= dt * (11 - i);
          t.position.x = Math.sin(z.acc * 4 + i * 0.7) * 0.12 * i;
          t.position.z = Math.cos(z.acc * 4 + i * 0.7) * 0.12 * i;
        });
        const h = Math.random() * 5;
        const r = 0.6 + h * 0.5;
        this.dust.emit({ n: 2, x: z.p.x + Math.sin(a) * r, y: z.p.y + h, z: z.p.z + Math.cos(a) * r, vx: Math.cos(a) * 9, vz: -Math.sin(a) * 9, up: 2, life: 0.4, size: 0.3, color: 0xf2fff8, to: 0x9fd8c0 });
      }
      return true;
    });

    for (const [id, m] of this.marks)
      if (now - m.seen > 0.15) {
        m.o.removeFromParent();
        this.marks.delete(id);
      }

    for (const d of this.drops.values()) {
      d.o.children[0].rotation.y = now * 1.4;
      d.o.children[0].position.y = Math.sin(now * 3.1 + d.base) * 0.16;
      const pulse = 1 + Math.sin(now * 4.2 + d.base) * 0.12;
      d.o.children[2].scale.setScalar(1.3 * pulse);
    }

    for (const [id, p] of this.props) {
      p.t += dt;
      p.fn(p.t, dt);
      if (p.t >= p.life) {
        p.o.removeFromParent();
        this.props.delete(id);
      }
    }

    const from = new V();
    const to = new V();
    for (const [unit, b] of this.beams) {
      b.life -= dt;
      const h = this.anchor(unit, from);
      if (b.life <= 0 || !h) {
        b.o.removeFromParent();
        this.beams.delete(unit);
        continue;
      }
      // Pulses arrive five times a second; gliding between them keeps the sweep smooth.
      b.end.lerp(b.to, 1 - Math.exp(-dt * 22));
      from.y += 1.25;
      to.copy(b.end).sub(from);
      const len = to.length();
      to.normalize();
      from.addScaledVector(to, 0.9);
      b.o.position.copy(from).addScaledVector(to, (len - 0.9) / 2);
      b.o.lookAt(b.end);
      const w = 1 + Math.sin(now * 60) * 0.18;
      b.core.scale.set(0.09 * w, 0.09 * w, Math.max(0.1, len - 0.9));
      b.halo.scale.set(0.3 * w, 0.3 * w, Math.max(0.1, len - 0.9));
      for (let i = 0; i < 3; i++) {
        const k = Math.random() * (len - 0.9);
        this.glow.emit({ n: 1, x: from.x + to.x * k, y: from.y + to.y * k, z: from.z + to.z * k, spread: 0.15, speed: 1.5, up: 1.5, life: 0.35, size: 0.3, color: 0xffd98a, to: 0xc02a10, gravity: -2 });
      }
      this.glow.emit({ n: 3, x: b.end.x, y: b.end.y, z: b.end.z, spread: 0.2, speed: 5, up: 2, life: 0.3, size: 0.4, color: 0xfff3d0, to: 0xff6b2c, drag: 3 });
    }

    this.tethers = this.tethers.filter((t) => {
      t.life -= dt;
      const ha = this.anchor(t.from, from);
      const hb = this.anchor(t.to, to);
      if (t.life <= 0 || !ha || !hb) {
        t.o.removeFromParent();
        return false;
      }
      from.y += ha * 0.6;
      to.y += hb * 0.55;
      const len = from.distanceTo(to);
      t.o.position.copy(from).lerp(to, 0.5);
      t.o.lookAt(to);
      const w = (t.move === MOB_MEND ? 0.035 : 0.075) * (1 + Math.sin(now * 14) * 0.25);
      t.o.scale.set(w, w, len);
      // Beads run along the line the way the stuff is flowing: from a Mendmoth to its friend, from a victim to the Wickeater.
      const k = t.move === MOB_DRAIN ? 1 - ((now * 1.6) % 1) : (now * 1.6) % 1;
      at.copy(from).lerp(to, k);
      if (t.move === MOB_MEND) this.glow.emit({ n: 1, x: at.x, y: at.y, z: at.z, life: 0.3, size: 0.3, color: 0xffd0ea, to: GLOAM, drag: 0 });
      else if (t.move === MOB_DRAIN) this.glow.emit({ n: 2, x: at.x, y: at.y, z: at.z, spread: 0.1, life: 0.35, size: 0.34, color: 0xffe2a0, to: GLOAM, drag: 0 });
      else if (Math.random() < 0.6) this.dust.emit({ n: 1, x: at.x, y: at.y, z: at.z, spread: 0.1, life: 0.4, size: 0.16, color: 0xe8fbff, to: 0x5fc0e8, gravity: 9 });
      return true;
    });

    this.timed = this.timed.filter((t) => {
      t.t += dt;
      const k = Math.min(1, t.t / t.life);
      t.fn(k, dt, t.o);
      if (k < 1) return true;
      t.o.removeFromParent();
      return false;
    });

    for (const s of this.lights) {
      s.t = Math.max(0, s.t - dt);
      s.l.intensity = s.k * (s.t / s.life) ** 1.5;
    }
    let touched = false;
    for (let i = 0; i < 400; i++) {
      if (this.boltLife[i] <= 0) continue;
      this.boltLife[i] -= dt;
      touched = true;
      if (this.boltLife[i] <= 0) this.bolts.setMatrixAt(i, new THREE.Matrix4().makeScale(0, 0, 0));
      else if (Math.random() < 0.3) this.bolts.setMatrixAt(i, this.boltM[i].clone().scale(new V(0.4, 0.4, 1)));
      else this.bolts.setMatrixAt(i, this.boltM[i]);
    }
    if (touched) this.bolts.instanceMatrix.needsUpdate = true;
    this.glow.update(dt);
    this.dust.update(dt);
  }
}
