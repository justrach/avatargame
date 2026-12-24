import * as THREE from 'three';
import { ACT_LUNGE, ACT_NOVA, ACT_SLAM, ACT_SPIT, DUMMY, GLOAMLING, HULK, NIGHTMAW, SPITTER } from '../../shared/mobs.ts';
import { F_BURN, F_SOAK, F_STUN } from '../../shared/protocol.ts';
import { rimmed } from './atmosphere.ts';
import { surfaced } from './detail.ts';
import { box, build, cone, cyl, dode, ico, type Part } from './geo.ts';

const INK = 0x241c3d;
const INK2 = 0x35295a;
const BONE = 0xd9cfe6;

const spikes = (n: number, r: number, y: number, len: number, tilt: number): Part[] =>
  Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    return { g: cone(len * 0.22, len, 4), c: INK2, p: [Math.sin(a) * r, y, Math.cos(a) * r], r: [Math.cos(a) * tilt, 0, -Math.sin(a) * tilt] };
  });

const BODY: Record<number, Part[]> = {
  [GLOAMLING]: [
    { g: ico(0.62, 1), c: INK, p: [0, 0.6, 0], s: [1, 0.9, 1.1], j: 0.14 },
    ...spikes(5, 0.3, 1.1, 0.6, 0.5),
    { g: cone(0.13, 0.4, 4), c: INK2, p: [-0.3, 0.15, 0.2], r: [Math.PI, 0, 0] },
    { g: cone(0.13, 0.4, 4), c: INK2, p: [0.3, 0.15, 0.2], r: [Math.PI, 0, 0] },
    { g: cone(0.13, 0.4, 4), c: INK2, p: [0, 0.15, -0.35], r: [Math.PI, 0, 0] },
  ],
  [SPITTER]: [
    { g: ico(0.5, 1), c: INK, p: [0, 0.45, 0], s: [1.2, 0.8, 1.2], j: 0.12 },
    { g: cyl(0.14, 0.3, 0.9, 6), c: INK2, p: [0, 1, 0.05], r: [0.15, 0, 0] },
    { g: ico(0.36, 1), c: 0x4a2c63, p: [0, 1.5, 0.2], j: 0.08 },
    { g: cone(0.26, 0.45, 6), c: 0x7a3f86, p: [0, 1.48, 0.55], r: [-Math.PI / 2, 0, 0] },
  ],
  [HULK]: [
    { g: dode(1.15), c: INK, p: [0, 1.75, 0], s: [1.15, 0.95, 0.95], j: 0.2 },
    { g: dode(0.55), c: INK2, p: [0, 2.65, 0.45], j: 0.1 },
    { g: cyl(0.3, 0.42, 1.2, 5), c: INK2, p: [-0.55, 0.55, 0] },
    { g: cyl(0.3, 0.42, 1.2, 5), c: INK2, p: [0.55, 0.55, 0] },
    ...spikes(6, 0.8, 2.7, 0.8, 0.7),
  ],
  [NIGHTMAW]: [
    { g: dode(2.5), c: INK, p: [0, 3.2, 0], s: [1.1, 0.95, 1.05], j: 0.4 },
    { g: cyl(1.7, 1.4, 1, 9), c: 0x7a2348, p: [0, 2.6, 1.55], r: [Math.PI / 2, 0, 0] },
    ...Array.from({ length: 11 }, (_, i) => {
      const a = (i / 11) * Math.PI * 2;
      return { g: cone(0.26, 0.9, 4), c: BONE, p: [Math.sin(a) * 1.45, 2.6 + Math.cos(a) * 1.45, 2.2], r: [Math.PI / 2 - Math.cos(a) * 0.9, 0, Math.sin(a) * 0.9] } as Part;
    }),
    ...spikes(9, 1.8, 5.1, 1.9, 0.6),
    ...[-1, 1].flatMap((s) => [
      { g: cyl(0.5, 0.75, 1.8, 6), c: INK2, p: [s * 1.3, 0.85, 0.5] } as Part,
      { g: cyl(0.5, 0.75, 1.8, 6), c: INK2, p: [s * 1.3, 0.85, -1.1] } as Part,
    ]),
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
  [DUMMY]: [],
};
const bodyGeo = new Map<number, THREE.BufferGeometry>();
const eyeGeo = ico(1, 1);
const armGeo = build([{ g: cyl(0.28, 0.42, 1.7, 5), c: INK2, p: [0, -0.8, 0], j: 0.08 }, { g: dode(0.55), c: INK, p: [0, -1.75, 0], j: 0.12 }], 4);
const EYE_COLOR = 0xff5fa2;

export class Creature {
  readonly root = new THREE.Group();
  private model = new THREE.Group();
  private mat = surfaced(rimmed(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }), 1.1));
  private eye = new THREE.MeshBasicMaterial({ color: EYE_COLOR });
  private arms: THREE.Mesh[] = [];
  private kind: number;
  private act = 0;
  private actT = 0;
  private flash = 0;
  private born = 0;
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
    }
    if (kind === HULK)
      for (const s of [-1, 1]) {
        const a = new THREE.Mesh(armGeo, this.mat);
        a.position.set(s * 1.35, 2.2, 0.1);
        a.castShadow = true;
        this.model.add(a);
        this.arms.push(a);
      }
    // Deeper in the wild they burn a different colour.
    if (rank > 0) this.eye.color.setHSL((0.93 - rank * 0.09 + 1) % 1, 1, 0.66);
    this.eye.color.multiplyScalar(1.6);
    this.root.add(this.model);
    this.root.scale.setScalar(kind === NIGHTMAW || kind === DUMMY ? 1 : 1 + rank * 0.05);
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
    const moving = Math.min(1, speed / 3);
    m.position.y = 0;
    m.rotation.set(0, 0, 0);
    let sx = 1;
    let sy = this.born;
    if (this.kind === GLOAMLING) {
      const h = Math.abs(s) * moving;
      m.position.y = h * 0.55;
      sy *= 0.88 + h * 0.22 + (1 - moving) * Math.sin(time * 3 + this.gait) * 0.03;
      m.rotation.x = moving * 0.15;
    } else if (this.kind === SPITTER) {
      m.rotation.z = Math.sin(time * 2 + this.gait) * 0.08;
      m.position.y = Math.abs(s) * 0.12 * moving;
    } else if (this.kind !== DUMMY) {
      m.rotation.z = s * 0.06 * moving;
      m.position.y = Math.abs(s) * 0.12 * moving;
      this.arms.forEach((a, i) => (a.rotation.x = (i ? s : -s) * 0.5 * moving));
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
        sx = 1 + Math.min(0.2, t * 0.4);
        if (t > 0.65) this.end();
      } else if (this.act === ACT_SLAM) {
        const up = Math.min(1, t / 0.7);
        const down = Math.max(0, (t - 0.78) / 0.12);
        for (const a of this.arms) a.rotation.x = -2.7 * up + Math.min(1, down) * 2.4;
        m.rotation.x = -0.25 * up + Math.min(1, down) * 0.45;
        if (this.kind === NIGHTMAW) m.position.y = down ? 0 : up * 1.6;
        if (t > 1.3) this.end();
      } else if (this.act === ACT_NOVA) {
        sx = 1 + Math.min(0.14, t * 0.18);
        sy *= 1 - Math.min(0.12, t * 0.15);
        if (t > 0.85) this.end();
      }
    }
    m.scale.set(sx, sy, sx);
    if (flags & F_STUN) m.rotation.z += Math.sin(time * 45) * 0.08;
    this.flash = Math.max(0, this.flash - dt * 7);
    this.mat.emissive.setRGB(this.flash * 0.9 + (flags & F_BURN ? 0.4 : 0), this.flash * 0.8 + (flags & F_BURN ? 0.1 : 0), this.flash * 0.9 + (flags & F_SOAK ? 0.22 : 0));
  }

  private end() {
    this.act = 0;
    this.model.position.z = 0;
  }

  dispose() {
    this.root.removeFromParent();
    this.mat.dispose();
    this.eye.dispose();
  }
}
