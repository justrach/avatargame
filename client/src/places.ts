import * as THREE from 'three';
import { ELEMENTS } from '../../shared/moves.ts';
import { rng } from '../../shared/noise.ts';
import { HEARTH_R, HEARTH_Y, RING, type Landmark, type WorldGen } from '../../shared/world.ts';
import { surfaced } from './detail.ts';
import { box, build, cone, cyl, dode, ico, swayMaterial, type Part } from './geo.ts';
import { LAYER } from './surface/index.ts';

// Everything built by hand rather than by noise: the Hearth, the Ring, and the
// three kinds of landmark.

const WOOD = 0x7c5641;
const STONEC = 0x9a8f98;
const STONED = 0x6f6672;
const PAPER = [0xffb648, 0xff7a4a, 0xffd98a, 0xf58ab0, 0x8fe0c8];

const solid = surfaced(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
const glow = (c: number, k = 1.5) => new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(k) });

const beamGeo = new THREE.CylinderGeometry(1, 1, 1, 14, 1, true).translate(0, 0.5, 0);
function beam(color: number, r: number, h: number, alpha: number) {
  const m = new THREE.Mesh(
    beamGeo,
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: { uC: { value: new THREE.Color(color) }, uA: { value: alpha } },
      vertexShader: 'varying float vY; varying vec3 vN, vV; void main(){ vY = position.y; vec4 mv = modelViewMatrix * vec4(position,1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }',
      fragmentShader: 'varying float vY; varying vec3 vN, vV; uniform vec3 uC; uniform float uA; void main(){ float e = pow(abs(dot(normalize(vN), normalize(vV))), 1.6); gl_FragColor = vec4(uC, e * uA * pow(max(1.0 - vY, 0.0), 1.4)); }',
    }),
  );
  m.scale.set(r, h, r);
  m.renderOrder = 3;
  return m;
}

/** Floating symbol for each element, built from a few plain shapes. */
export function elementGlyph(el: number): THREE.BufferGeometry {
  const c = ELEMENTS[el].color;
  const parts: Part[][] = [
    [{ g: cone(0.5, 1.5, 5), c, p: [0, 0.35, 0] }, { g: ico(0.52), c, p: [0, -0.35, 0] }, { g: cone(0.24, 0.8, 4), c, p: [0.5, 0, 0], r: [0, 0, -0.3] }],
    [0, 1, 2].map((i) => ({ g: new THREE.TorusGeometry(0.75 - i * 0.22, 0.12, 4, 9, Math.PI * 1.25), c, p: [0, i * 0.12 - 0.1, 0], r: [0, 0, i * 0.5] }) as Part),
    [{ g: box(1.2, 0.4, 0.7), c, p: [0, -0.5, 0], j: 0.1 }, { g: box(0.9, 0.4, 0.6), c, p: [0.1, 0, 0], r: [0, 0.4, 0], j: 0.1 }, { g: box(0.55, 0.4, 0.5), c, p: [-0.05, 0.5, 0], r: [0, 0.9, 0], j: 0.1 }],
    [0, 1, 2].map((i) => ({ g: new THREE.TorusGeometry(0.85 - i * 0.25, 0.07, 4, 12, Math.PI * 1.5), c, p: [0, 0.5 - i * 0.45, 0], r: [Math.PI / 2, 0, i * 2] }) as Part),
    [{ g: box(0.28, 0.95, 0.24), c, p: [0.2, 0.5, 0], r: [0, 0, -0.5] }, { g: box(0.75, 0.24, 0.24), c, p: [0, 0.05, 0] }, { g: cone(0.2, 1, 4), c, p: [-0.2, -0.45, 0], r: [0, 0, Math.PI - 0.45] }],
  ];
  return build(parts[el], el + 90);
}

interface Placed {
  mark: Landmark;
  root: THREE.Group;
  spin: THREE.Object3D | null;
  light: THREE.Mesh | null;
  flame: THREE.MeshBasicMaterial | null;
  flag: THREE.MeshLambertMaterial | null;
}

export class Places {
  private scene: THREE.Scene;
  private gen: WorldGen;
  private placed = new Map<string, Placed>();
  private lanterns: THREE.Group;
  private owners = new Map<string, number>();
  private at = [Infinity, Infinity];

  constructor(scene: THREE.Scene, gen: WorldGen) {
    this.scene = scene;
    this.gen = gen;
    this.lanterns = new THREE.Group();
    this.hearth();
    this.ring();
    scene.add(this.lanterns);
  }

  private hearth() {
    const y = HEARTH_Y;
    const parts: Part[] = [
      { g: cyl(0.75, 1.7, 5.5, 8), c: WOOD, p: [0, 2.7, 0], j: 0.35, m: 'bark' },
      { g: cyl(0.5, 0.8, 4, 7), c: WOOD, p: [0.5, 7, 0.2], r: [0.05, 0, -0.22], j: 0.2, m: 'bark' },
    ];
    const r = rng(4);
    for (let i = 0; i < 6; i++) {
      const a = i * 1.05;
      parts.push({ g: cyl(0.12, 0.34, 4.6, 5), c: WOOD, p: [Math.sin(a) * 2, 6.6 + (i % 3) * 0.9, Math.cos(a) * 2], r: [Math.cos(a) * 1.05, 0, -Math.sin(a) * 1.05], j: 0.12, m: 'bark' });
      parts.push({ g: cone(0.45, 2.6, 5), c: WOOD, p: [Math.sin(a) * 1.6, 0.3, Math.cos(a) * 1.6], r: [Math.cos(a) * 1.2, 0, -Math.sin(a) * 1.2], m: 'bark' });
    }
    const leaves: Part[] = [];
    for (let i = 0; i < 15; i++) {
      const a = r() * 6.28;
      const d = 1 + r() * 4.2;
      leaves.push({ g: ico(1.5 + r() * 1.1, 1), c: [0xe8973f, 0xd9663a, 0xf2b952][i % 3], p: [Math.sin(a) * d, 9 + r() * 2.8, Math.cos(a) * d], s: [1.15, 0.7, 1.15], j: 0.45, sway: 0.8, leaf: { n: 260, size: 0.62 } });
    }
    const tree = new THREE.Mesh(build(parts, 1), solid);
    const crown = new THREE.Mesh(build(leaves, 2), swayMaterial());
    for (const m of [tree, crown]) {
      m.position.y = y;
      m.castShadow = m.receiveShadow = true;
      this.scene.add(m);
    }
    // Paper lanterns on long cords
    const bulb = cyl(0.26, 0.2, 0.46, 6);
    const cord = cyl(0.012, 0.012, 1, 3).translate(0, 0.5, 0);
    const cordMat = new THREE.MeshLambertMaterial({ color: 0x3a2e3c });
    const paperMats = PAPER.map((c) => surfaced(new THREE.MeshLambertMaterial({ color: c, emissive: c, emissiveIntensity: 0.9, flatShading: true }), LAYER.paper));
    for (let i = 0; i < 22; i++) {
      const a = i * 2.4;
      const d = 1.8 + (i % 5) * 0.85;
      const len = 1.4 + r() * 3;
      const g = new THREE.Group();
      g.position.set(Math.sin(a) * d, y + 8.8, Math.cos(a) * d);
      const l = new THREE.Mesh(bulb, paperMats[i % paperMats.length]);
      l.position.y = -len;
      const c = new THREE.Mesh(cord, cordMat);
      c.scale.y = len;
      c.position.y = -len;
      g.add(l, c);
      this.lanterns.add(g);
    }
    // Lamp posts mark the edge of the sanctuary.
    const post = build([
      { g: cyl(0.08, 0.13, 3, 5), c: WOOD, p: [0, 1.5, 0], m: 'planks' },
      { g: cyl(0.05, 0.05, 0.9, 4), c: WOOD, p: [0.35, 2.95, 0], r: [0, 0, Math.PI / 2], m: 'planks' },
      { g: cone(0.36, 0.2, 6), c: 0x2a2233, p: [0.72, 2.8, 0], m: 'iron' },
    ]);
    const n = 24;
    const posts = new THREE.InstancedMesh(post, solid, n);
    const lamps = new THREE.InstancedMesh(cyl(0.2, 0.16, 0.38, 6), glow(0xffc766, 1.4), n);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const one = new THREE.Vector3(1, 1, 1);
    for (let i = 0; i < n; i++) {
      const a = ((i + 0.5) / n) * Math.PI * 2;
      const x = Math.sin(a) * HEARTH_R;
      const z = Math.cos(a) * HEARTH_R;
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), a + Math.PI / 2);
      const p = new THREE.Vector3(x, this.gen.groundAt(x, z) - 0.05, z);
      posts.setMatrixAt(i, m.compose(p, q, one));
      lamps.setMatrixAt(i, m.compose(p.clone().add(new THREE.Vector3(0.72, 2.52, 0).applyQuaternion(q)), q, one));
    }
    posts.castShadow = true;
    this.scene.add(posts, lamps);
    // A few shelters and logs so it feels lived in.
    const camp: Part[] = [];
    for (const [a, d, c] of [[0.7, 24, 0xc85a3c], [2.3, 27, 0x3f7f86], [4.0, 25, 0xd99a3d], [5.4, 28, 0x7a4f8c]] as const) {
      const x = Math.sin(a) * d;
      const z = Math.cos(a) * d;
      camp.push({ g: cone(3.1, 3, 7), c, p: [x, 3.3, z], j: 0.15, m: 'cloth', wide: true }, { g: cone(3.3, 0.5, 7), c: 0xf1e2c4, p: [x, 1.95, z], m: 'cloth', wide: true });
      for (let k = 0; k < 5; k++) camp.push({ g: cyl(0.09, 0.11, 2.2, 5), c: WOOD, p: [x + Math.sin(k * 1.257) * 2.3, 1.1, z + Math.cos(k * 1.257) * 2.3], m: 'planks' });
      camp.push({ g: cyl(0.8, 0.9, 0.5, 8), c: WOOD, p: [x, 0.25, z], m: 'planks' }, { g: box(0.7, 0.6, 0.7), c: 0xb98a5a, p: [x + 1.5, 0.3, z + 0.6], r: [0, 0.5, 0], m: 'planks' });
    }
    const tents = new THREE.Mesh(build(camp, 6), solid);
    tents.position.y = y;
    tents.castShadow = tents.receiveShadow = true;
    this.scene.add(tents);
  }

  private ring() {
    const parts: Part[] = [];
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2;
      if (Math.abs(a - 0) < 0.2) continue; // gate faces the Hearth
      const h = i % 3 ? 0.8 : 3.4;
      parts.push({ g: box(1.7, h, 0.9), c: i % 2 ? STONEC : STONED, p: [Math.sin(a) * (RING.r + 0.8), h / 2 - 0.1, Math.cos(a) * (RING.r + 0.8)], r: [0, a, 0], j: 0.14, m: 'masonry' });
    }
    parts.push({ g: new THREE.TorusGeometry(RING.r - 1.2, 0.14, 4, 48).rotateX(Math.PI / 2), c: 0xf1e2c4, p: [0, 0.03, 0] });
    parts.push({ g: new THREE.TorusGeometry(4, 0.1, 4, 32).rotateX(Math.PI / 2), c: 0xf1e2c4, p: [0, 0.03, 0] });
    const m = new THREE.Mesh(build(parts, 12), solid);
    m.position.set(RING.x, RING.y, RING.z);
    m.castShadow = m.receiveShadow = true;
    this.scene.add(m);
    for (let i = 0; i < 6; i++) {
      const a = ((i * 3) / 18) * Math.PI * 2;
      if (!i) continue;
      const f = new THREE.Mesh(ico(0.34, 0), glow(PAPER[i % 5], 1.7));
      f.position.set(RING.x + Math.sin(a) * (RING.r + 0.8), RING.y + 3.75, RING.z + Math.cos(a) * (RING.r + 0.8));
      this.scene.add(f);
    }
  }

  setOwners(list: { key: string; col: number }[]) {
    this.owners = new Map(list.map((b) => [b.key, b.col]));
    for (const p of this.placed.values()) this.paint(p);
  }

  private paint(p: Placed) {
    if (p.mark.kind !== 'beacon') return;
    const col = this.owners.get(p.mark.key);
    p.flame!.color.setHex(col ?? 0x8d86a8).multiplyScalar(col === undefined ? 0.5 : 1.7);
    p.flag!.color.setHex(col ?? 0x8d86a8);
    const u = (p.light!.material as THREE.ShaderMaterial).uniforms;
    u.uC.value.setHex(col ?? 0xb9b4d0);
    u.uA.value = col === undefined ? 0.1 : 0.34;
  }

  private place(mark: Landmark): Placed {
    const root = new THREE.Group();
    root.position.set(mark.x, mark.y, mark.z);
    const out: Placed = { mark, root, spin: null, light: null, flame: null, flag: null };
    const add = (g: THREE.BufferGeometry, m: THREE.Material = solid) => {
      const mesh = new THREE.Mesh(g, m);
      mesh.castShadow = mesh.receiveShadow = true;
      root.add(mesh);
      return mesh;
    };
    if (mark.kind === 'shrine') {
      const c = ELEMENTS[mark.el];
      const parts: Part[] = [
        { g: cyl(3.6, 4, 0.5, 6), c: STONED, p: [0, 0.1, 0], m: 'masonry' },
        { g: cyl(2.6, 2.9, 0.5, 6), c: STONEC, p: [0, 0.5, 0], m: 'masonry' },
        { g: cyl(0.7, 1.1, 1.1, 6), c: STONED, p: [0, 1.2, 0], m: 'masonry' },
      ];
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        parts.push({ g: cone(0.45, 3.4, 4), c: STONEC, p: [Math.sin(a) * 4.6, 1.4, Math.cos(a) * 4.6], r: [-Math.cos(a) * 0.22, a, Math.sin(a) * 0.22], j: 0.12, m: 'rock' });
        parts.push({ g: box(0.3, 0.7, 0.3), c: c.color, p: [Math.sin(a) * 4.3, 1.3, Math.cos(a) * 4.3], r: [0, a, 0] });
      }
      add(build(parts, mark.el + 40));
      const gl = add(elementGlyph(mark.el), glow(c.color, 1.5));
      gl.position.y = 3.3;
      gl.castShadow = false;
      out.spin = gl;
      out.light = beam(c.color, 1.6, 130, 0.5);
      root.add(out.light);
    } else if (mark.kind === 'beacon') {
      add(build([
        { g: cyl(2.2, 3, 0.8, 8), c: STONED, p: [0, 0.2, 0], j: 0.12, m: 'masonry' },
        { g: cyl(0.9, 1.5, 7, 7), c: STONEC, p: [0, 3.8, 0], j: 0.16, m: 'masonry' },
        { g: cyl(1.7, 1, 0.7, 8), c: STONED, p: [0, 7.5, 0], j: 0.1, m: 'masonry' },
        ...[0, 1, 2, 3].map((i) => ({ g: cone(0.22, 1.4, 4), c: 0x3a2e3c, p: [Math.sin(i * 1.57) * 1.5, 8.3, Math.cos(i * 1.57) * 1.5], r: [Math.cos(i * 1.57) * 0.25, 0, -Math.sin(i * 1.57) * 0.25], m: 'iron' }) as Part),
      ], 50));
      out.flame = new THREE.MeshBasicMaterial();
      const f = add(build([{ g: ico(0.9, 0), c: 0xffffff, s: [0.85, 1.3, 0.85] }]), out.flame);
      f.position.y = 8.7;
      f.castShadow = false;
      out.spin = f;
      out.flag = surfaced(new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), LAYER.cloth);
      for (const s of [0, Math.PI]) {
        const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 3.4), out.flag);
        flag.position.set(Math.sin(s) * 1.45, 5, Math.cos(s) * 1.45);
        flag.rotation.y = s;
        root.add(flag);
      }
      const edge = new THREE.Mesh(new THREE.TorusGeometry(10, 0.09, 3, 40).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xf1e2c4, transparent: true, opacity: 0.45 }));
      edge.position.y = 0.12;
      root.add(edge);
      out.light = beam(0xffffff, 1.2, 90, 0.2);
      root.add(out.light);
      this.paint(out);
    } else {
      const parts: Part[] = [{ g: dode(1.8), c: 0x2f2549, p: [0, 0.2, 0], j: 0.4, m: 'rock' }];
      for (let i = 0; i < 11; i++) {
        const a = i * 0.571 * 1.9;
        const d = 2 + (i % 4) * 1.5;
        const h = 2.4 + (i % 3) * 1.7;
        parts.push({ g: cone(0.55, h, 4), c: i % 2 ? 0x3d2f60 : 0x2a2142, p: [Math.sin(a) * d, h * 0.42, Math.cos(a) * d], r: [Math.cos(a) * 0.35, a, -Math.sin(a) * 0.35], j: 0.1, m: 'rock' });
      }
      add(build(parts, 70));
      const orb = add(ico(0.7, 0), glow(0xff5fa2, 1.3));
      orb.position.y = 2.6;
      orb.castShadow = false;
      out.spin = orb;
    }
    this.scene.add(root);
    return out;
  }

  update(x: number, z: number, time: number) {
    if (Math.hypot(x - this.at[0], z - this.at[1]) > 24) {
      this.at = [x, z];
      const near = this.gen.landmarksNear(x, z, 560);
      const keys = new Set(near.map((m) => m.key));
      for (const [k, p] of this.placed)
        if (!keys.has(k)) {
          p.root.removeFromParent();
          this.placed.delete(k);
        }
      for (const m of near) if (!this.placed.has(m.key)) this.placed.set(m.key, this.place(m));
    }
    for (const p of this.placed.values()) {
      if (p.spin) {
        p.spin.rotation.y = time * 0.6;
        p.spin.position.y = (p.mark.kind === 'shrine' ? 3.3 : p.mark.kind === 'beacon' ? 8.7 : 2.6) + Math.sin(time * 1.4 + p.mark.x) * 0.14;
      }
    }
    this.lanterns.children.forEach((l, i) => {
      l.rotation.z = Math.sin(time * 0.9 + i) * 0.07;
      l.rotation.x = Math.cos(time * 0.7 + i * 2) * 0.06;
    });
  }
}
