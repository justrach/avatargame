import * as THREE from 'three';
import { ELEMENTS, type Pose } from '../../shared/moves.ts';
import { CLOAKS, F_BURN, F_DEAD, F_GLIDE, F_GROUND, F_OVERGLOW, F_SHIELD, F_SOAK, F_STUN, F_SWIM, type Look } from '../../shared/protocol.ts';
import { rimmed } from './atmosphere.ts';
import { surfaced } from './detail.ts';
import { box, build, cone, cyl, ico, type Part } from './geo.ts';
import { LAYER } from './surface/index.ts';

// A Wick: a small cloaked traveller with a paper lantern for a head. The lantern
// burns the colour of whichever element they are holding, so you can read a
// fight from across a valley.

const FRAME = 0x2a2233;
const HAT_PARTS: Part[][] = [
  // tall folded cap
  [
    { g: cyl(0.4, 0.46, 0.08, 6), c: FRAME, p: [0, 0.03, 0], m: 'iron' },
    { g: cone(0.36, 0.5, 6), c: 0xffffff, p: [0, 0.28, 0], j: 0.03, m: 'cloth' },
    { g: ico(0.07), c: 0xf2b33d, p: [0, 0.56, 0] },
  ],
  // broad disc
  [
    { g: cone(0.82, 0.3, 9), c: 0xffffff, p: [0, 0.13, 0], j: 0.03, m: 'cloth' },
    { g: ico(0.08), c: FRAME, p: [0, 0.3, 0], m: 'iron' },
  ],
  // two-tier roof
  [
    { g: cyl(0.2, 0.56, 0.2, 6), c: 0xffffff, p: [0, 0.08, 0], m: 'cloth' },
    { g: cyl(0.06, 0.36, 0.18, 6), c: 0xffffff, p: [0, 0.27, 0], m: 'cloth' },
    { g: cyl(0.02, 0.05, 0.24, 5), c: 0xf2b33d, p: [0, 0.44, 0] },
  ],
  // carrying ring
  [
    { g: cyl(0.32, 0.44, 0.14, 6), c: 0xffffff, p: [0, 0.05, 0], m: 'cloth' },
    { g: new THREE.TorusGeometry(0.17, 0.035, 5, 10), c: 0xf2b33d, p: [0, 0.27, 0] },
  ],
];

const cloakGeo = build([
  { g: cyl(0.2, 0.52, 0.95, 8), c: 0xffffff, p: [0, 0.72, 0], j: 0.04, m: 'cloth' },
  { g: cyl(0.3, 0.24, 0.16, 8), c: 0xd8cfc0, p: [0, 1.2, 0], m: 'cloth' },
], 2);
const cageGeo = build([
  { g: cyl(0.42, 0.36, 0.07, 6), c: FRAME, p: [0, -0.27, 0], m: 'iron' },
  ...[0, 1, 2, 3, 4, 5].map((i) => ({ g: cyl(0.022, 0.022, 0.52, 4), c: FRAME, p: [Math.sin((i / 6) * 6.283 + 0.0) * 0.375, 0, Math.cos((i / 6) * 6.283) * 0.375], m: 'iron' }) as Part),
], 3);
const glassGeo = cyl(0.38, 0.34, 0.5, 6).toNonIndexed();
glassGeo.computeVertexNormals();
const eyeGeo = new THREE.CapsuleGeometry(0.042, 0.1, 2, 6);
const handGeo = ico(0.13, 1);
const footGeo = box(0.2, 0.16, 0.32);
const scarfGeo = box(0.26, 0.05, 0.34).translate(0, 0, -0.17);
const slateGeo = build([{ g: box(0.62, 0.78, 0.12), c: 0xb98d56, j: 0.1, m: 'rock' }], 9);
const slateMat = surfaced(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
// One shared material: every lantern frame is the same hammered iron.
const cageMat = surfaced(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
const balloonGeo = new THREE.SphereGeometry(0.95, 10, 7).scale(1, 0.92, 1).toNonIndexed();
balloonGeo.computeVertexNormals();
const hatGeos = HAT_PARTS.map((p, i) => build(p, i + 20));
const shadowOn = (o: THREE.Object3D) => o.traverse((m) => ((m as THREE.Mesh).castShadow = true));

export interface Motion {
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  flags: number;
}

const POSES: Record<Pose, (t: number) => [number, number, number, number, number, number]> = {
  // left hand xyz, right hand xyz, as t runs 0..1
  jab: (t) => [-0.5, 0.95, 0.1, 0.22, 1.15, 0.45 + Math.sin(Math.min(1, t * 2.2) * Math.PI) * 0.75],
  push: (t) => [-0.26, 1.1, 0.35 + Math.sin(Math.min(1, t * 1.5) * Math.PI * 0.6) * 0.6, 0.26, 1.1, 0.35 + Math.sin(Math.min(1, t * 1.5) * Math.PI * 0.6) * 0.6],
  raise: (t) => [-0.42, 0.7 + Math.min(1, t * 2.5) * 1.35, 0.35, 0.42, 0.7 + Math.min(1, t * 2.5) * 1.35, 0.35],
  slam: (t) => [-0.4, 1.9 - Math.min(1, t * 2.4) * 1.55, 0.45, 0.4, 1.9 - Math.min(1, t * 2.4) * 1.55, 0.45],
  guard: (t) => [-0.2 - t * 0.3, 1.15, 0.5, 0.2 + t * 0.3, 1.05, 0.5],
  // both palms out and held there, trembling, for as long as the beam lasts
  hold: (t) => [-0.14, 1.2 + Math.sin(t * 90) * 0.012, 0.95, 0.14, 1.2 - Math.sin(t * 90) * 0.012, 0.95],
  // one arm swept wide across the body, like skimming a stone
  fling: (t) => {
    const k = Math.min(1, t * 2.2);
    return [-0.5, 0.9, 0.05, 0.75 - k * 1.1, 1.1 + Math.sin(k * Math.PI) * 0.15, 0.2 + Math.sin(k * Math.PI) * 0.75];
  },
  // forearms crossed in front of the lantern
  brace: () => [0.12, 1.42, 0.42, -0.12, 1.3, 0.46],
};

export class Wick {
  readonly root = new THREE.Group();
  readonly glass: THREE.MeshStandardMaterial;
  private body = new THREE.Group();
  private head = new THREE.Group();
  private hat: THREE.Mesh;
  private cloakMat = surfaced(rimmed(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true })));
  private handMat = new THREE.MeshStandardMaterial({ color: 0xf1e2c4, emissive: 0x000000, flatShading: true });
  private footMat = new THREE.MeshLambertMaterial({ color: 0x3a2e3c });
  private scarfMat = surfaced(new THREE.MeshLambertMaterial({ color: 0xe9dcc0 }), LAYER.cloth);
  private lh: THREE.Mesh;
  private rh: THREE.Mesh;
  private lf: THREE.Mesh;
  private rf: THREE.Mesh;
  private scarf: THREE.Group[] = [];
  private balloon = new THREE.Group();
  private balloonMat = new THREE.MeshStandardMaterial({ color: 0xf6e3b8, emissive: 0xffb04a, emissiveIntensity: 0.6, flatShading: true });
  private slates: THREE.Mesh[] = [];
  private gait = Math.random() * 6;
  private lean = 0;
  private pose: Pose | null = null;
  private poseT = 0;
  private poseLen = 0.42;
  private fall = 0;
  private el = -1;
  private puff = 0;
  private hop = 0;
  private aimYaw: number | null = null;

  constructor(look: Look) {
    this.glass = surfaced(new THREE.MeshStandardMaterial({ color: 0xfff2d8, emissive: 0xffffff, emissiveIntensity: 1.3, flatShading: true, roughness: 0.6 }), LAYER.paper);
    this.root.add(this.body);
    const cloak = new THREE.Mesh(cloakGeo, this.cloakMat);
    this.body.add(cloak, this.head);
    this.head.position.y = 1.62;
    this.head.scale.setScalar(1.18);
    this.hat = new THREE.Mesh(hatGeos[0], this.cloakMat);
    this.hat.position.y = 0.27;
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0x1d1426 });
    for (const x of [-0.085, 0.085]) {
      const e = new THREE.Mesh(eyeGeo, eyeMat);
      e.position.set(x, 0.0, 0.318);
      this.head.add(e);
    }
    this.head.add(new THREE.Mesh(cageGeo, cageMat), new THREE.Mesh(glassGeo, this.glass), this.hat);
    // Turn a flat pane, not a post, towards the front.
    this.head.children.slice(2, 4).forEach((m) => (m.rotation.y = Math.PI / 6));

    this.lh = new THREE.Mesh(handGeo, this.handMat);
    this.rh = new THREE.Mesh(handGeo, this.handMat);
    this.lf = new THREE.Mesh(footGeo, this.footMat);
    this.rf = new THREE.Mesh(footGeo, this.footMat);
    this.body.add(this.lh, this.rh);
    this.root.add(this.lf, this.rf);

    let parent: THREE.Object3D = this.body;
    for (let i = 0; i < 4; i++) {
      const g = new THREE.Group();
      g.position.set(i ? 0 : 0.12, i ? 0 : 1.24, i ? -0.31 : -0.18);
      const m = new THREE.Mesh(scarfGeo, this.scarfMat);
      m.scale.set(1 - i * 0.12, 1, 1);
      g.add(m);
      parent.add(g);
      this.scarf.push(g);
      parent = g;
    }

    const bag = new THREE.Mesh(balloonGeo, this.balloonMat);
    bag.position.y = 1.35;
    this.balloon.add(bag);
    const cord = new THREE.MeshLambertMaterial({ color: FRAME });
    for (const x of [-0.32, 0.32]) {
      const l = new THREE.Mesh(cyl(0.015, 0.015, 0.75, 3), cord);
      l.position.set(x, 0.3, 0);
      l.rotation.z = x * 0.5;
      this.balloon.add(l);
    }
    this.balloon.position.y = 1.95;
    this.balloon.scale.setScalar(0.001);
    this.root.add(this.balloon);

    for (let i = 0; i < 4; i++) {
      const s = new THREE.Mesh(slateGeo, slateMat);
      s.visible = false;
      this.root.add(s);
      this.slates.push(s);
    }
    shadowOn(this.root);
    this.setLook(look);
    this.setElement(0);
  }

  setLook(l: Look) {
    this.cloakMat.color.setHex(CLOAKS[l.c] ?? CLOAKS[0]).multiplyScalar(1.25);
    this.hat.geometry = hatGeos[l.h] ?? hatGeos[0];
  }

  setBanner(color: number | null) {
    this.scarfMat.color.setHex(color ?? 0xe9dcc0);
  }

  setElement(el: number) {
    if (el === this.el) return;
    this.el = el;
    const e = ELEMENTS[el];
    this.glass.emissive.setHex(e.color);
    this.glass.color.setHex(e.pale);
    this.handMat.emissive.setHex(e.color);
    this.hop = 1;
  }

  /** `secs` is how long the pose is held; beams and braces last longer than a throw. */
  cast(pose: Pose, yaw?: number, secs = 0.42) {
    this.pose = pose;
    this.poseT = 0;
    this.poseLen = secs;
    this.aimYaw = yaw ?? null;
  }
  /** Keep turning with the aim while a pose is held. */
  aim(yaw: number) {
    if (this.pose) this.aimYaw = yaw;
  }

  handWorld(out: THREE.Vector3) {
    return this.rh.getWorldPosition(out);
  }

  update(dt: number, m: Motion, time: number) {
    const f = m.flags;
    const dead = (f & F_DEAD) !== 0;
    const ground = (f & F_GROUND) !== 0;
    const glide = (f & F_GLIDE) !== 0;
    const swim = (f & F_SWIM) !== 0;
    const stun = (f & F_STUN) !== 0;
    const speed = Math.hypot(m.vx, m.vz);
    const k = 1 - Math.exp(-dt * 14);

    if (this.pose) {
      this.poseT += dt / this.poseLen;
      if (this.poseT >= 1) {
        this.pose = null;
        this.aimYaw = null;
      }
    }
    const want = this.aimYaw ?? m.yaw;
    let dy = (want - this.root.rotation.y) % (Math.PI * 2);
    if (dy > Math.PI) dy -= Math.PI * 2;
    if (dy < -Math.PI) dy += Math.PI * 2;
    this.root.rotation.y += dy * (1 - Math.exp(-dt * 18));

    // Topple over when the light goes out.
    this.fall += ((dead ? 1 : 0) - this.fall) * (1 - Math.exp(-dt * 7));
    this.root.rotation.x = -this.fall * 1.45;
    this.glass.emissiveIntensity += ((dead ? 0.02 : (f & F_OVERGLOW ? 3.4 : 1.35) + Math.sin(time * 9 + this.gait) * 0.08) - this.glass.emissiveIntensity) * k;

    this.gait += dt * (ground ? speed * 1.35 : swim ? 5 : 2);
    const stride = ground ? Math.min(1, speed / 7) : 0;
    const s = Math.sin(this.gait);
    const cs = Math.cos(this.gait);
    this.lf.position.set(-0.17, 0.1 + Math.max(0, cs) * 0.26 * stride, s * 0.42 * stride);
    this.rf.position.set(0.17, 0.1 + Math.max(0, -cs) * 0.26 * stride, -s * 0.42 * stride);
    if (!ground) {
      this.lf.position.set(-0.17, 0.16, swim ? s * 0.3 : -0.12);
      this.rf.position.set(0.17, 0.22, swim ? -s * 0.3 : 0.06);
    }
    const leanTo = ground ? Math.min(0.3, speed * 0.03) : glide ? 0.32 : swim ? 0.8 : Math.max(-0.2, Math.min(0.3, -m.vy * 0.02));
    this.lean += (leanTo - this.lean) * k;
    this.hop = Math.max(0, this.hop - dt * 5);
    this.body.rotation.set(this.lean, s * 0.07 * stride, (stun ? Math.sin(time * 40) * 0.08 : 0) + cs * 0.03 * stride);
    this.body.position.y = Math.abs(cs) * 0.09 * stride + (ground && !stride ? Math.sin(time * 2.2 + this.gait) * 0.015 : 0) + Math.sin(this.hop * Math.PI) * 0.12;
    this.head.rotation.set(-this.lean * 0.7, 0, Math.sin(this.gait * 0.5) * 0.06 + (stun ? Math.sin(time * 13) * 0.3 : 0));

    let hands: [number, number, number, number, number, number];
    if (this.pose) hands = POSES[this.pose](this.poseT);
    else if (glide) hands = [-0.36, 1.95, 0.05, 0.36, 1.95, 0.05];
    else if (swim) hands = [-0.6, 1.0, 0.4 + s * 0.3, 0.6, 1.0, 0.4 - s * 0.3];
    else if (!ground) hands = [-0.72, 1.35, 0, 0.72, 1.35, 0];
    else hands = [-0.52, 0.78 + Math.abs(s) * 0.08 * stride, -s * 0.42 * stride, 0.52, 0.78 + Math.abs(s) * 0.08 * stride, s * 0.42 * stride];
    const hk = 1 - Math.exp(-dt * 26);
    this.lh.position.lerp(new THREE.Vector3(hands[0], hands[1], hands[2]), hk);
    this.rh.position.lerp(new THREE.Vector3(hands[3], hands[4], hands[5]), hk);
    this.handMat.emissiveIntensity += ((this.pose ? 1.8 : f & F_OVERGLOW ? 1.4 : 0.06) - this.handMat.emissiveIntensity) * k;

    const flow = Math.min(1, speed / 9 + Math.abs(m.vy) / 14);
    this.scarf.forEach((g, i) => {
      g.rotation.x = (i ? 0 : -1.25 + flow * 1.35) + Math.sin(time * (4 + flow * 7) - i * 1.1) * (0.08 + flow * 0.16) - (glide && !i ? 0.3 : 0);
      g.rotation.y = Math.sin(time * 3 - i) * 0.1;
    });

    this.puff += ((glide ? 1 : 0) - this.puff) * (1 - Math.exp(-dt * 11));
    this.balloon.visible = this.puff > 0.03;
    this.balloon.scale.set(this.puff, this.puff, this.puff);
    this.balloon.rotation.set(-0.12, 0, Math.sin(time * 2) * 0.08);

    const armored = (f & F_SHIELD) !== 0;
    this.slates.forEach((p, i) => {
      p.visible = armored;
      const a = time * 2.4 + (i / 4) * Math.PI * 2 - this.root.rotation.y;
      p.position.set(Math.sin(a) * 0.95, 1.05 + Math.sin(time * 3 + i) * 0.08, Math.cos(a) * 0.95);
      p.rotation.y = a;
    });
    this.cloakMat.emissive.setHex(f & F_BURN ? 0x6b1e00 : f & F_SOAK ? 0x06304a : 0);
  }

  dispose() {
    this.root.removeFromParent();
    for (const m of [this.glass, this.cloakMat, this.handMat, this.footMat, this.scarfMat, this.balloonMat]) m.dispose();
  }
}
