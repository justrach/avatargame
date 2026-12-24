import * as THREE from 'three';
import { EMBER, GALE, MOB_NOVA, MOB_SLAM, MOB_SPIT, moveAt, SLOTS, STONE, TIDE, VOLT, ELEMENTS } from '../../shared/moves.ts';
import type { WorldGen } from '../../shared/world.ts';
import { box, build, cone, cyl, dode, ico } from './geo.ts';

const V = THREE.Vector3;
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
}

/** A fixed pool of point sprites, simulated on the CPU. */
class Particles {
  private n: number;
  private i = 0;
  private pos: Float32Array;
  private vel: Float32Array;
  private a: Float32Array; // life left, life total, size, gravity
  private c0: Float32Array;
  private c1: Float32Array;
  private drag: Float32Array;
  private col: Float32Array;
  private size: Float32Array;
  private geo = new THREE.BufferGeometry();
  readonly points: THREE.Points;

  constructor(n: number, additive: boolean, scale: { value: number }) {
    this.n = n;
    this.pos = new Float32Array(n * 3);
    this.vel = new Float32Array(n * 3);
    this.a = new Float32Array(n * 4);
    this.c0 = new Float32Array(n * 3);
    this.c1 = new Float32Array(n * 3);
    this.drag = new Float32Array(n);
    this.col = new Float32Array(n * 4);
    this.size = new Float32Array(n);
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
      c.toArray(this.c0, i * 3);
      t.toArray(this.c1, i * 3);
    }
  }

  update(dt: number) {
    const { pos, vel, a, c0, c1, col, size } = this;
    for (let i = 0; i < this.n; i++) {
      const l = a[i * 4];
      if (l <= 0) {
        if (size[i]) size[i] = 0;
        continue;
      }
      a[i * 4] = l - dt;
      const d = Math.max(0, 1 - this.drag[i] * dt);
      vel[i * 3] *= d;
      vel[i * 3 + 1] = vel[i * 3 + 1] * d - a[i * 4 + 3] * dt;
      vel[i * 3 + 2] *= d;
      pos[i * 3] += vel[i * 3] * dt;
      pos[i * 3 + 1] += vel[i * 3 + 1] * dt;
      pos[i * 3 + 2] += vel[i * 3 + 2] * dt;
      const t = 1 - Math.max(0, l - dt) / a[i * 4 + 1];
      for (let k = 0; k < 3; k++) col[i * 4 + k] = c0[i * 3 + k] + (c1[i * 3 + k] - c0[i * 3 + k]) * t;
      col[i * 4 + 3] = Math.min(1, (1 - t) * 2.2);
      size[i] = l - dt <= 0 ? 0 : a[i * 4 + 2] * (1 - t * 0.6);
    }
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
}

interface ZoneFx {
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

const solid = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
const bright = (c: number, k = 1.8) => new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(k) });
const ringGeo = new THREE.RingGeometry(0.88, 1, 40).rotateX(-Math.PI / 2);
const discGeo = new THREE.CircleGeometry(1, 28).rotateX(-Math.PI / 2);
const rockGeo = build([{ g: dode(0.42), c: 0xa9783f, j: 0.14 }], 3);
const spikeGeo = build([{ g: cone(0.55, 2.6, 5), c: 0xa9783f, p: [0, 1, 0], j: 0.2 }, { g: cone(0.35, 1.6, 4), c: 0x8a5f33, p: [0.6, 0.5, 0.2], r: [0, 0, -0.4], j: 0.1 }], 5);
const slabGeo = build([{ g: box(1.7, 4.2, 1), c: 0xa9783f, p: [0, 1.2, 0], j: 0.35 }, { g: box(1, 0.4, 1.2), c: 0xc79a55, p: [0.1, 3.1, 0], j: 0.15 }], 7);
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

export interface Anchor {
  (id: number, out: THREE.Vector3): boolean;
}

export class Fx {
  private scene: THREE.Scene;
  private gen: WorldGen;
  private glow: Particles;
  private dust: Particles;
  readonly scale = { value: 600 };
  private timed: Timed[] = [];
  private bullets = new Map<number, Bullet>();
  private zones: ZoneFx[] = [];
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
    this.bullets.set(id, { o, move, el, v: new V(vx, vy, vz), g, ttl, wave, trail: 0 });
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

  zone(owner: number, move: number, x: number, y: number, z: number, vx: number, vz: number, r: number, delay: number, ttl: number) {
    if (move === MOB_SLAM) {
      this.ringBurst(x, y, z, r, 0xff8ac0, 0.5);
      this.burst(STONE, x, y + 0.3, z, 3.5);
      this.shakeAt(x, z, 0.8);
      return;
    }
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
    this.scene.add(o);
    this.zones.push({ move, owner, p: o.position, vx, vz, r, delay, ttl, o, acc: 0 });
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

  blink(a: number[], b: number[]) {
    this.bolt(new V(a[0], a[1] + 1, a[2]), new V(b[0], b[1] + 1, b[2]), 0.09, 0.28);
    this.burst(VOLT, a[0], a[1] + 1, a[2], 2);
    this.burst(VOLT, b[0], b[1] + 1, b[2], 2);
  }

  heal(x: number, y: number, z: number) {
    this.glow.emit({ n: 5, x, y: y + 0.6, z, spread: 0.5, up: 3, life: 0.8, size: 0.2, color: 0xa8ffe0, to: 0x2f9fd0, gravity: -2 });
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
      b.o.position.addScaledVector(b.v, dt);
      if (b.wave) b.o.position.y = Math.max(-0.4, this.gen.groundAt(b.o.position.x, b.o.position.z));
      const p = b.o.position;
      b.o.rotation.y = Math.atan2(b.v.x, b.v.z);
      if (b.el === STONE || b.el === EMBER) b.o.rotation.x += dt * 9;
      if (b.el === GALE) b.o.rotation.z += dt * 14;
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
