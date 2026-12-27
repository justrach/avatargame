import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { HEARTH_Y } from '../../shared/world.ts';

/** Keep the target clear of even the widest hat, with room for the controls
 * above and below. The cast direction stays fixed along the north path. */
export function frameSchool(camera: THREE.PerspectiveCamera, pos: THREE.Vector3) {
  const width = THREE.MathUtils.clamp(camera.aspect, 0.31, 1);
  const side = width * 4.95;
  const back = 5.2;
  camera.position.set(pos.x + side, pos.y + 3.75, pos.z + back);
  camera.lookAt(pos.x, pos.y + 1.43, pos.z - 3.05);
  camera.updateMatrixWorld();
}

function gateFrame() {
  const parts: THREE.BufferGeometry[] = [];
  function add(geometry: THREE.BufferGeometry, color: number, light = 1) {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    const rgb = new THREE.Color(color).multiplyScalar(light);
    const data = new Float32Array(3 * g.attributes.position.count);
    for (let i = 0; i < data.length; i += 3) rgb.toArray(data, i);
    parts.push(g.setAttribute('color', new THREE.BufferAttribute(data, 3)));
  }
  // Bronze frame with gilded edges and a ring of small, cut-glass stars.
  for (const r of [2.12, 2.32]) add(new THREE.TorusGeometry(r, 0.034, 5, 80), 0xffba59, 1.65);
  add(new THREE.TorusGeometry(2.22, 0.11, 8, 80), 0x503052);
  for (let j = -12; j <= 12; j++) {
    const a = j * Math.PI / 16;
    const large = j % 4 === 0;
    const size = large ? 0.12 : 0.05;
    add(new THREE.OctahedronGeometry(size).scale(1, 1.65, 1).translate(0, 2.22, .12).rotateZ(a), 0xffefae, 2);
    if (large) add(new THREE.OctahedronGeometry(0.11).scale(1, 2.1, 1).translate(0, 2.43, 0).rotateZ(a), 0x72ffdc, 1.6);
  }
  for (let j = -2; j <= 2; j++) {
    const [x, y] = lantern(j);
    // Caps, cords and tassels for the five lights.
    add(new THREE.CylinderGeometry(.026, .026, .58, 4).translate(x, y + .39, 0), 0xffbe66);
    add(new THREE.ConeGeometry(.34, .17, 8).translate(x, y + .29, 0), 0x9d443c);
    for (const sign of [-1, 1]) add(new THREE.CylinderGeometry(.24, .24, .055, 8).translate(x, y + sign * .235, 0), 0xffcc76);
    add(new THREE.OctahedronGeometry(.09).scale(1, 2, 1).translate(x, y - .4, 0), 0xff763d);
  }
  return new THREE.Mesh(mergeGeometries(parts), new THREE.MeshBasicMaterial({ vertexColors: true }));
}

function lantern(i: number) {
  const a = i * Math.PI / 6;
  return [Math.sin(a) * 2.22, Math.cos(a) * 2.22 - .60];
}

/** Two draws. Only the paper shades change as a chain builds. */
export class MoonGate {
  readonly root = new THREE.Group();
  private shades = new THREE.InstancedMesh(new THREE.CylinderGeometry(.225, .225, .43, 8),
    new THREE.MeshBasicMaterial(), 5);
  private lit = -1;
  private bright = new THREE.Color(0xffae37).multiplyScalar(3.6);
  private dim = new THREE.Color(0x6363a2);

  constructor() {
    this.root.position.set(-.2, HEARTH_Y + 1.46, -26.85);
    this.root.rotation.y = .2;
    this.root.add(gateFrame(), this.shades);
    for (let i = 0; i < 5; i++) {
      const [x, y] = lantern(i - 2);
      this.shades.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x, y, 0));
    }
    this.shades.instanceMatrix.needsUpdate = true;
    this.light(0);
  }

  light(streak: number) {
    const count = Math.min(streak, 5);
    if (this.lit === count) return;
    this.lit = count;
    for (let i = 0; i < 5; i++) this.shades.setColorAt(i, i < count ? this.bright : this.dim);
    this.shades.instanceColor!.needsUpdate = true;
  }
}
