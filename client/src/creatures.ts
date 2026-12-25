import * as THREE from 'three';
import {
  ACT_BURY, ACT_CALL, ACT_CHARGE, ACT_DAZE, ACT_DRAIN, ACT_ERUPT, ACT_LOB, ACT_LUNGE, ACT_MEND, ACT_NOVA, ACT_RUSH, ACT_SLAM, ACT_SPIT, ACT_SWEEP,
  CHARGE_WINDUP, DUMMY, ERUPT_WINDUP, GLASSHORN, GLOAMLING, HULK, KNOT, KNOTLING, MEND_WINDUP, MENDMOTH, MOBS, NIGHTMAW, RIMEBACK, SPITTER,
  SWEEP_WINDUP, UNDERLURK, WICKEATER,
} from '../../shared/mobs.ts';
import { F_BURN, F_HIDE, F_SHIELD, F_SOAK, F_STUN } from '../../shared/protocol.ts';
import { rimmed } from './atmosphere.ts';
import { surfaced } from './detail.ts';
import { box, build, cone, cyl, dode, ico, type Part } from './geo.ts';

const INK = 0x241c3d;
const INK2 = 0x35295a;
const BONE = 0xd9cfe6;
const SEAM = 0x7a3f86;
const GLASS = 0x9fe6e0;
const RIME = 0xbfe9ff;
const DUSK = 0x4a2c63;
// How far an Underlurk sits below the ground while it waits: only its spines and eye stalks show.
const BURIED = 0.78;
// How high a Mendmoth hangs in the air.
const HOVER = 0.6;

const ring = (n: number, r: number, y: number, make: (a: number, x: number, z: number) => Part): Part[] =>
  Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    return make(a, Math.sin(a) * r, Math.cos(a) * r);
  });
const legs = (x: number, front: number, back: number, r: number, h: number): Part[] =>
  [-1, 1].flatMap((s) => [front, back].map((z) => ({ g: cyl(r, r * 1.25, h, 5), c: INK2, m: 'hide', p: [s * x, h / 2, z] }) as Part));

const spikes = (n: number, r: number, y: number, len: number, tilt: number): Part[] =>
  Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    return { g: cone(len * 0.22, len, 4), c: INK2, m: 'hide', p: [Math.sin(a) * r, y, Math.cos(a) * r], r: [Math.cos(a) * tilt, 0, -Math.sin(a) * tilt] };
  });

const BODY: Record<number, Part[]> = {
  [GLOAMLING]: [
    { g: ico(0.62, 1), c: INK, m: 'hide', p: [0, 0.6, 0], s: [1, 0.9, 1.1], j: 0.14 },
    ...spikes(5, 0.3, 1.1, 0.6, 0.5),
    { g: cone(0.13, 0.4, 4), c: INK2, m: 'hide', p: [-0.3, 0.15, 0.2], r: [Math.PI, 0, 0] },
    { g: cone(0.13, 0.4, 4), c: INK2, m: 'hide', p: [0.3, 0.15, 0.2], r: [Math.PI, 0, 0] },
    { g: cone(0.13, 0.4, 4), c: INK2, m: 'hide', p: [0, 0.15, -0.35], r: [Math.PI, 0, 0] },
  ],
  [SPITTER]: [
    { g: ico(0.5, 1), c: INK, m: 'hide', p: [0, 0.45, 0], s: [1.2, 0.8, 1.2], j: 0.12 },
    { g: cyl(0.14, 0.3, 0.9, 6), c: INK2, m: 'hide', p: [0, 1, 0.05], r: [0.15, 0, 0] },
    { g: ico(0.36, 1), c: 0x4a2c63, p: [0, 1.5, 0.2], j: 0.08 },
    { g: cone(0.26, 0.45, 6), c: 0x7a3f86, p: [0, 1.48, 0.55], r: [-Math.PI / 2, 0, 0] },
  ],
  [HULK]: [
    { g: dode(1.15), c: INK, m: 'hide', p: [0, 1.75, 0], s: [1.15, 0.95, 0.95], j: 0.2 },
    { g: dode(0.55), c: INK2, m: 'hide', p: [0, 2.65, 0.45], j: 0.1 },
    { g: cyl(0.3, 0.42, 1.2, 5), c: INK2, m: 'hide', p: [-0.55, 0.55, 0] },
    { g: cyl(0.3, 0.42, 1.2, 5), c: INK2, m: 'hide', p: [0.55, 0.55, 0] },
    ...spikes(6, 0.8, 2.7, 0.8, 0.7),
  ],
  [NIGHTMAW]: [
    { g: dode(2.5), c: INK, m: 'hide', p: [0, 3.2, 0], s: [1.1, 0.95, 1.05], j: 0.4 },
    { g: cyl(1.7, 1.4, 1, 9), c: 0x7a2348, p: [0, 2.6, 1.55], r: [Math.PI / 2, 0, 0] },
    ...Array.from({ length: 11 }, (_, i) => {
      const a = (i / 11) * Math.PI * 2;
      return { g: cone(0.26, 0.9, 4), c: BONE, m: 'bone', p: [Math.sin(a) * 1.45, 2.6 + Math.cos(a) * 1.45, 2.2], r: [Math.PI / 2 - Math.cos(a) * 0.9, 0, Math.sin(a) * 0.9] } as Part;
    }),
    ...spikes(9, 1.8, 5.1, 1.9, 0.6),
    ...[-1, 1].flatMap((s) => [
      { g: cyl(0.5, 0.75, 1.8, 6), c: INK2, m: 'hide', p: [s * 1.3, 0.85, 0.5] } as Part,
      { g: cyl(0.5, 0.75, 1.8, 6), c: INK2, m: 'hide', p: [s * 1.3, 0.85, -1.1] } as Part,
    ]),
  ],
  // Three lumps with seams between them: it is plainly going to come apart.
  [KNOT]: [
    { g: ico(0.62, 1), c: INK, m: 'hide', p: [-0.42, 0.55, 0.05], j: 0.14 },
    { g: ico(0.58, 1), c: INK2, m: 'hide', p: [0.45, 0.5, -0.1], j: 0.14 },
    { g: ico(0.52, 1), c: INK, m: 'hide', p: [0.02, 1.2, 0.02], j: 0.12 },
    { g: new THREE.TorusGeometry(0.34, 0.05, 4, 8), c: SEAM, p: [0.02, 0.56, 0], r: [0, Math.PI / 2, 0] },
    { g: new THREE.TorusGeometry(0.36, 0.05, 4, 8), c: SEAM, p: [0.02, 0.88, 0], r: [Math.PI / 2, 0, 0] },
  ],
  [KNOTLING]: [
    { g: ico(0.36, 1), c: INK, m: 'hide', p: [0, 0.38, 0], j: 0.1 },
    { g: cone(0.1, 0.36, 4), c: INK2, m: 'hide', p: [0, 0.74, -0.14], r: [-0.5, 0, 0] },
  ],
  // Long, low and all pointing one way.
  [GLASSHORN]: [
    { g: dode(0.8), c: INK, m: 'hide', p: [0, 0.95, -0.15], s: [0.95, 0.85, 1.45], j: 0.16 },
    { g: dode(0.5), c: INK2, m: 'hide', p: [0, 1.3, -0.8], s: [1.15, 1, 1], j: 0.1 },
    { g: box(0.95, 0.5, 0.75), c: INK2, m: 'hide', p: [0, 0.85, 0.98], r: [0.25, 0, 0], j: 0.08 },
    { g: cone(0.24, 1.6, 5), c: GLASS, m: 'crystal', p: [0, 1.02, 1.85], r: [Math.PI / 2 - 0.25, 0, 0] },
    { g: cone(0.13, 0.62, 4), c: GLASS, m: 'crystal', p: [-0.44, 1.22, 1.12], r: [Math.PI / 2 - 0.7, 0, 0.5] },
    { g: cone(0.13, 0.62, 4), c: GLASS, m: 'crystal', p: [0.44, 1.22, 1.12], r: [Math.PI / 2 - 0.7, 0, -0.5] },
    ...legs(0.5, 0.55, -0.75, 0.16, 0.6),
  ],
  // A flat lid ringed with spines. Buried, the spines are all you see.
  [UNDERLURK]: [
    { g: cyl(0.8, 0.95, 0.4, 9), c: INK, m: 'hide', p: [0, 0.38, 0], j: 0.1 },
    { g: cyl(0.5, 0.78, 0.22, 9), c: INK2, m: 'hide', p: [0, 0.68, 0], j: 0.06 },
    ...spikes(8, 0.76, 0.88, 0.8, 0.6),
    ...ring(6, 0.92, 0.2, (a, x, z) => ({ g: cone(0.09, 0.5, 4), c: INK2, m: 'hide', p: [x, 0.2, z], r: [Math.PI + Math.cos(a) * 0.5, 0, -Math.sin(a) * 0.5] })),
    { g: cyl(0.05, 0.07, 0.5, 4), c: INK2, m: 'hide', p: [-0.22, 1, 0.45], r: [0.3, 0, 0.15] },
    { g: cyl(0.05, 0.07, 0.5, 4), c: INK2, m: 'hide', p: [0.22, 1, 0.45], r: [0.3, 0, -0.15] },
  ],
  // A hanging chrysalis. The wings and the halo are separate so they can move.
  [MENDMOTH]: [
    { g: cone(0.3, 1.1, 6), c: INK, m: 'hide', p: [0, 0.75, 0], r: [Math.PI, 0, 0], j: 0.06 },
    { g: ico(0.3, 1), c: INK2, m: 'hide', p: [0, 1.42, 0.02], j: 0.06 },
    { g: cyl(0.02, 0.02, 0.5, 3), c: INK2, m: 'hide', p: [-0.14, 1.85, 0.1], r: [0.3, 0, 0.3] },
    { g: cyl(0.02, 0.02, 0.5, 3), c: INK2, m: 'hide', p: [0.14, 1.85, 0.1], r: [0.3, 0, -0.3] },
  ],
  // Squat, with a crown of ice it throws from.
  [RIMEBACK]: [
    { g: ico(0.95, 1), c: INK, m: 'hide', p: [0, 0.55, -0.1], s: [1.05, 0.62, 1.2], j: 0.14 },
    { g: dode(0.38), c: INK2, m: 'hide', p: [0, 0.5, 1], j: 0.08 },
    { g: cone(0.22, 1.25, 5), c: RIME, m: 'frost', p: [0, 1.45, -0.2], r: [-0.15, 0, 0] },
    { g: cone(0.17, 0.95, 5), c: RIME, m: 'frost', p: [-0.42, 1.2, -0.05], r: [-0.1, 0, 0.4] },
    { g: cone(0.17, 0.95, 5), c: RIME, m: 'frost', p: [0.42, 1.2, -0.05], r: [-0.1, 0, -0.4] },
    { g: cone(0.15, 0.8, 5), c: RIME, m: 'frost', p: [-0.22, 1.1, -0.65], r: [-0.55, 0, 0.2] },
    { g: cone(0.15, 0.8, 5), c: RIME, m: 'frost', p: [0.22, 1.1, -0.65], r: [-0.55, 0, -0.2] },
    ...legs(0.6, 0.5, -0.6, 0.14, 0.4),
  ],
  // Tall, robed, and wearing an empty lantern cage for a head. The lights inside are not its own.
  [WICKEATER]: [
    { g: cyl(0.35, 1.15, 2.6, 8), c: INK, m: 'hide', p: [0, 1.3, 0], j: 0.18 },
    { g: dode(0.62), c: INK2, m: 'hide', p: [0, 2.7, 0.1], s: [1.5, 0.7, 1], j: 0.12 },
    ...spikes(7, 0.6, 2.95, 0.7, 0.9),
    { g: cyl(0.5, 0.42, 0.1, 6), c: BONE, m: 'bone', p: [0, 3.1, 0.25] },
    { g: cyl(0.3, 0.5, 0.12, 6), c: BONE, m: 'bone', p: [0, 3.95, 0.25] },
    ...ring(6, 0.44, 3.52, (_a, x, z) => ({ g: cyl(0.03, 0.03, 0.8, 4), c: BONE, m: 'bone', p: [x, 3.52, z + 0.25] })),
    { g: cone(0.2, 0.5, 5), c: BONE, m: 'bone', p: [0, 4.25, 0.25] },
  ],
  [DUMMY]: [
    { g: cyl(0.07, 0.09, 1.9, 5), c: 0x6b4a36, p: [0, 0.95, 0], m: 'planks' },
    { g: cyl(0.24, 0.42, 0.85, 7), c: 0xd9b45f, p: [0, 0.95, 0], j: 0.06, m: 'cloth' },
    { g: cyl(0.06, 0.06, 1.3, 5), c: 0x6b4a36, p: [0, 1.2, 0], r: [0, 0, Math.PI / 2], m: 'planks' },
    { g: cyl(0.27, 0.25, 0.38, 6), c: 0xf1e2c4, p: [0, 1.62, 0], m: 'cloth' },
    { g: cone(0.5, 0.26, 8), c: 0xc79a45, p: [0, 1.93, 0], m: 'cloth' },
    { g: box(0.05, 0.12, 0.02), c: 0x2a2233, p: [-0.08, 1.64, 0.25] },
    { g: box(0.05, 0.12, 0.02), c: 0x2a2233, p: [0.08, 1.64, 0.25] },
  ],
};
const EYES: Record<number, [number, number, number, number][]> = {
  [GLOAMLING]: [[-0.2, 0.72, 0.6, 0.1], [0.2, 0.72, 0.6, 0.1]],
  [SPITTER]: [[-0.17, 1.66, 0.46, 0.07], [0.17, 1.66, 0.46, 0.07], [0, 1.78, 0.42, 0.06]],
  [HULK]: [[-0.2, 2.72, 0.95, 0.1], [0.2, 2.72, 0.95, 0.1]],
  [NIGHTMAW]: [[-1.3, 4.5, 1.7, 0.3], [1.3, 4.5, 1.7, 0.3], [-0.55, 5, 1.8, 0.2], [0.55, 5, 1.8, 0.2]],
  [KNOT]: [[-0.42, 0.62, 0.62, 0.1], [0.45, 0.56, 0.44, 0.1], [0.02, 1.28, 0.5, 0.11]],
  [KNOTLING]: [[0, 0.44, 0.34, 0.11]],
  [GLASSHORN]: [[-0.32, 1.02, 1.3, 0.08], [0.32, 1.02, 1.3, 0.08]],
  [UNDERLURK]: [[-0.25, 1.28, 0.53, 0.09], [0.25, 1.28, 0.53, 0.09]],
  [MENDMOTH]: [[-0.12, 1.46, 0.27, 0.07], [0.12, 1.46, 0.27, 0.07]],
  [RIMEBACK]: [[-0.15, 0.6, 1.33, 0.07], [0.15, 0.6, 1.33, 0.07]],
  // The lights it has eaten, drifting about inside the cage.
  [WICKEATER]: [[-0.14, 3.42, 0.3, 0.13], [0.16, 3.6, 0.18, 0.11], [0, 3.72, 0.36, 0.09]],
  [DUMMY]: [],
};
const bodyGeo = new Map<number, THREE.BufferGeometry>();
const eyeGeo = ico(1, 1);
const armGeo = build([{ g: cyl(0.28, 0.42, 1.7, 5), c: INK2, m: 'hide', p: [0, -0.8, 0], j: 0.08 }, { g: dode(0.55), c: INK, m: 'hide', p: [0, -1.75, 0], j: 0.12 }], 4);
const clawGeo = build([{ g: cyl(0.12, 0.16, 1.9, 5), c: INK2, m: 'hide', p: [0, -0.9, 0], j: 0.06 }, { g: cone(0.2, 0.65, 4), c: BONE, m: 'bone', p: [0, -2.1, 0], r: [Math.PI, 0, 0] }], 5);
// A flat triangle of wing, hinged at its root and reaching out along +x.
const wingGeo = build([
  { g: cone(0.5, 1.35, 3), c: DUSK, p: [0.72, 0.22, 0], r: [0, 0, -Math.PI / 2 + 0.3], s: [1, 1, 0.1] },
  { g: cone(0.36, 0.9, 3), c: SEAM, p: [0.5, -0.32, 0], r: [0, 0, -Math.PI / 2 - 0.5], s: [1, 1, 0.1] },
], 6);
const haloGeo = new THREE.TorusGeometry(0.42, 0.05, 4, 14).rotateX(Math.PI / 2);
const shellGeo = ico(1, 1);
const EYE_COLOR = 0xff5fa2;

export class Creature {
  readonly root = new THREE.Group();
  private model = new THREE.Group();
  private mat = surfaced(rimmed(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }), 1.1));
  private eye = new THREE.MeshBasicMaterial({ color: EYE_COLOR });
  private arms: THREE.Mesh[] = [];
  private wings: THREE.Mesh[] = [];
  private eyes: THREE.Mesh[] = [];
  private halo: THREE.Mesh | null = null;
  private shell: THREE.Mesh | null = null;
  private kind: number;
  private act = 0;
  private actT = 0;
  private flash = 0;
  private born = 0;
  private sink = 0;
  private gait = Math.random() * 6;

  constructor(kind: number, rank: number) {
    this.kind = kind;
    let g = bodyGeo.get(kind);
    if (!g) bodyGeo.set(kind, (g = build(BODY[kind], kind + 11)));
    const body = new THREE.Mesh(g, this.mat);
    body.castShadow = true;
    this.model.add(body);
    for (const [x, y, z, r] of EYES[kind]) {
      const e = new THREE.Mesh(eyeGeo, this.eye);
      e.position.set(x, y, z);
      e.scale.set(r, r * 1.25, r * 0.6);
      this.model.add(e);
      this.eyes.push(e);
    }
    const limbs = (geo: THREE.BufferGeometry, x: number, y: number, z: number, into: THREE.Mesh[]) => {
      for (const s of [-1, 1]) {
        const a = new THREE.Mesh(geo, this.mat);
        a.position.set(s * x, y, z);
        a.castShadow = true;
        this.model.add(a);
        into.push(a);
      }
    };
    if (kind === HULK) limbs(armGeo, 1.35, 2.2, 0.1, this.arms);
    if (kind === WICKEATER) limbs(clawGeo, 0.98, 2.78, 0.12, this.arms);
    if (kind === MENDMOTH) {
      limbs(wingGeo, 0.16, 1.12, -0.05, this.wings);
      // The halo is the one bright thing on it, so you can pick the healer out of a pack.
      this.halo = new THREE.Mesh(haloGeo, this.eye);
      this.halo.position.set(0, 2.08, 0.02);
      this.model.add(this.halo);
    }
    // Deeper in the wild they burn a different colour.
    if (rank > 0) this.eye.color.setHSL((0.93 - rank * 0.09 + 1) % 1, 1, 0.66);
    // Except these: lantern light, whatever the rank.
    if (kind === WICKEATER) this.eye.color.setHex(0xffc46b);
    this.eye.color.multiplyScalar(1.6);
    this.root.add(this.model);
    this.root.scale.setScalar(MOBS[kind].boss || kind === DUMMY ? 1 : 1 + rank * 0.05);
  }

  begin(act: number) {
    this.act = act;
    this.actT = 0;
  }

  hit() {
    this.flash = 1;
  }

  update(dt: number, speed: number, flags: number, time: number) {
    this.born = Math.min(1, this.born + dt * 2.5);
    this.gait += dt * (2 + speed * 1.6);
    const s = Math.sin(this.gait);
    const m = this.model;
    const k = this.kind;
    const moving = Math.min(1, speed / 3);
    const hidden = (flags & F_HIDE) !== 0;
    this.sink += ((hidden ? 1 : 0) - this.sink) * (1 - Math.exp(-dt * (hidden ? 5 : 16)));
    m.position.set(0, 0, 0);
    m.rotation.set(0, 0, 0);
    let sx = 1;
    let sy = this.born;
    let sz = 1;
    if (k === GLOAMLING || k === KNOTLING) {
      const h = Math.abs(s) * moving;
      m.position.y = h * (k === KNOTLING ? 0.35 : 0.55);
      sy *= 0.88 + h * 0.22 + (1 - moving) * Math.sin(time * 3 + this.gait) * 0.03;
      m.rotation.x = moving * 0.15;
    } else if (k === SPITTER) {
      m.rotation.z = Math.sin(time * 2 + this.gait) * 0.08;
      m.position.y = Math.abs(s) * 0.12 * moving;
    } else if (k === KNOT) {
      // It never quite holds its shape.
      const w = Math.sin(time * 4.2 + this.gait) * 0.05;
      sy *= 1 + w;
      sx = 1 - w * 0.7;
      m.rotation.z = s * 0.1 * moving;
      m.position.y = Math.abs(s) * 0.1 * moving;
    } else if (k === GLASSHORN) {
      m.rotation.x = s * 0.05 * moving;
      m.position.y = Math.abs(s) * 0.1 * moving;
    } else if (k === UNDERLURK) {
      m.rotation.y = s * 0.16 * moving;
      m.position.y = Math.abs(s) * 0.05 * moving - this.sink * BURIED;
      // Its eyes narrow to slits while it waits.
      for (const e of this.eyes) e.scale.y = e.scale.x * (1.25 - this.sink);
    } else if (k === MENDMOTH) {
      m.position.y = HOVER + Math.sin(time * 2.4 + this.gait) * 0.14;
      m.rotation.x = moving * 0.2;
      const flap = Math.sin(time * 11 + this.gait) * 0.55;
      this.wings[0].rotation.y = Math.PI - 0.25 - flap;
      this.wings[1].rotation.y = 0.25 + flap;
      this.halo!.rotation.y = time * 1.5;
      this.halo!.scale.setScalar(1);
    } else if (k === RIMEBACK) {
      m.rotation.z = s * 0.05 * moving;
      m.position.y = Math.abs(s) * 0.05 * moving;
    } else if (k !== DUMMY) {
      m.rotation.z = s * 0.06 * moving;
      m.position.y = Math.abs(s) * 0.12 * moving;
      const swing = k === WICKEATER ? 0.3 : 0.5;
      this.arms.forEach((a, i) => a.rotation.set((i ? s : -s) * swing * moving, 0, 0));
      if (k === WICKEATER) {
        m.rotation.x = 0.1 + Math.sin(time * 1.3) * 0.03;
        // The stolen lights mill about in the cage.
        this.eyes.forEach((e, i) => (e.position.y = EYES[k][i][1] + Math.sin(time * (2 + i * 0.7) + i * 2) * 0.09));
      }
    }
    if (this.act) {
      this.actT += dt;
      const t = this.actT;
      if (this.act === ACT_LUNGE) {
        m.rotation.x = t < 0.34 ? -0.5 * (t / 0.34) : 0.6 * Math.max(0, 1 - (t - 0.34) / 0.25);
        m.position.z = t < 0.34 ? -0.3 * (t / 0.34) : 0.9 * Math.max(0, 1 - (t - 0.34) / 0.25);
        if (t > 0.6) this.end();
      } else if (this.act === ACT_SPIT) {
        m.rotation.x = t < 0.42 ? -0.45 * (t / 0.42) : 0.4 * Math.max(0, 1 - (t - 0.42) / 0.2);
        sx = sz = 1 + Math.min(0.2, t * 0.4);
        if (t > 0.65) this.end();
      } else if (this.act === ACT_SLAM) {
        const up = Math.min(1, t / 0.7);
        const down = Math.max(0, (t - 0.78) / 0.12);
        for (const a of this.arms) a.rotation.x = -2.7 * up + Math.min(1, down) * 2.4;
        m.rotation.x = -0.25 * up + Math.min(1, down) * 0.45;
        if (this.kind === NIGHTMAW) m.position.y = down ? 0 : up * 1.6;
        if (t > 1.3) this.end();
      } else if (this.act === ACT_NOVA) {
        sx = sz = 1 + Math.min(0.14, t * 0.18);
        sy *= 1 - Math.min(0.12, t * 0.15);
        if (t > 0.85) this.end();
      } else if (this.act === ACT_CHARGE) {
        // Drops its head, drags back and shudders: the whole body says which way it is about to go.
        const w = Math.min(1, t / (CHARGE_WINDUP * 0.6));
        m.rotation.x = 0.24 * w;
        m.position.z = -0.5 * w;
        m.position.x = Math.sin(t * 60) * 0.035 * w;
        sz = 1 - 0.1 * w;
        if (t > CHARGE_WINDUP + 0.1) this.end();
      } else if (this.act === ACT_RUSH) {
        m.rotation.x = 0.2;
        sz = 1.14;
        sy *= 0.94;
        if (t > 0.85) this.end();
      } else if (this.act === ACT_DAZE) {
        m.rotation.z = Math.sin(t * 9) * 0.22 * Math.max(0, 1 - t / 1.8);
        m.rotation.x = -0.15;
        if (t > 1.8) this.end();
      } else if (this.act === ACT_ERUPT) {
        // The ground shivers for half a second, then it is out.
        if (t < ERUPT_WINDUP) {
          m.position.x = Math.sin(t * 70) * 0.06;
          m.position.y = -this.sink * BURIED + (t / ERUPT_WINDUP) * 0.2;
        } else {
          const u = Math.min(1, (t - ERUPT_WINDUP) / 0.3);
          m.position.y += Math.sin(u * Math.PI) * 1.1;
          m.rotation.y = u * Math.PI * 2;
          if (u >= 1) this.end();
        }
      } else if (this.act === ACT_BURY) {
        m.rotation.y = t * 7;
        m.position.y = -Math.min(1, t / 0.7) * BURIED * (1 - this.sink);
        if (t > 0.75) this.end();
      } else if (this.act === ACT_MEND) {
        // Wings thrown wide and the halo swelling: the cast is coming.
        const w = Math.min(1, t / MEND_WINDUP);
        this.wings[0].rotation.y = Math.PI + 0.5 * w;
        this.wings[1].rotation.y = -0.5 * w;
        this.halo!.scale.setScalar(1 + w * 0.9);
        m.rotation.x = -0.25 * w;
        if (t > MEND_WINDUP + 0.25) this.end();
      } else if (this.act === ACT_LOB) {
        const wind = k === WICKEATER ? 0.7 : 0.6;
        const up = Math.min(1, t / wind);
        const down = Math.min(1, Math.max(0, (t - wind) / 0.12));
        m.rotation.x = -0.38 * up + down * 0.6;
        for (const a of this.arms) a.rotation.x = -2.9 * up + down * 2.6;
        if (t > wind + 0.4) this.end();
      } else if (this.act === ACT_SWEEP) {
        // Both arms drawn far back to one side, then whipped across.
        const up = Math.min(1, t / (SWEEP_WINDUP * 0.8));
        const cut = Math.min(1, Math.max(0, (t - SWEEP_WINDUP) / 0.14));
        m.rotation.y = -1.1 * up + cut * 2.1;
        this.arms.forEach((a) => a.rotation.set(-1.5 * up, 0, 0.5 * up));
        if (t > SWEEP_WINDUP + 0.45) this.end();
      } else if (this.act === ACT_DRAIN) {
        const w = Math.min(1, t / 0.5);
        this.arms[0]?.rotation.set(-1.55 * w, 0, 0);
        m.rotation.x = 0.1 + 0.12 * w;
        if (t > 3.2) this.end();
      } else if (this.act === ACT_CALL) {
        const w = Math.min(1, t / 0.8);
        m.rotation.x = -0.3 * w;
        this.arms.forEach((a, i) => a.rotation.set(0, 0, (i ? 1 : -1) * 1.3 * w));
        sy *= 1 + 0.08 * w;
        if (t > 1.1) this.end();
      }
    }
    m.scale.set(sx, sy, sz);
    if (flags & F_STUN) m.rotation.z += Math.sin(time * 45) * 0.08;
    this.flash = Math.max(0, this.flash - dt * 7);
    this.mat.emissive.setRGB(this.flash * 0.9 + (flags & F_BURN ? 0.4 : 0), this.flash * 0.8 + (flags & F_BURN ? 0.1 : 0), this.flash * 0.9 + (flags & F_SOAK ? 0.22 : 0));
    this.ward((flags & F_SHIELD) !== 0, time);
  }

  /** A mended creature wears a thin pink shell until it wears off or is beaten through. */
  private ward(on: boolean, time: number) {
    if (!on && !this.shell) return;
    if (!this.shell) {
      const def = MOBS[this.kind];
      this.shell = new THREE.Mesh(shellGeo, new THREE.MeshBasicMaterial({ color: 0xff9ad0, transparent: true, opacity: 0.26, depthWrite: false }));
      this.shell.scale.set(def.radius * 1.5, def.height * 0.62, def.radius * 1.5);
      this.shell.position.y = def.height * 0.5;
      this.root.add(this.shell);
    }
    this.shell.visible = on;
    this.shell.rotation.y = time * 0.9;
  }

  private end() {
    this.act = 0;
    this.model.position.z = 0;
  }

  dispose() {
    this.root.removeFromParent();
    this.mat.dispose();
    this.eye.dispose();
    (this.shell?.material as THREE.Material | undefined)?.dispose();
  }
}
