import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { HEARTH_Y, inHearth } from '../../shared/world.ts';
import { LanternEcho, readReplay, REPLAY_KEY, sample, type Replay } from './lantern-echo.ts';

// The Hearth is level and free of procedural trees inside 40 m in every realm.
// Weave between the four tents, finishing at the same arch beside the north path.
const route = [
  [-5, -18], [6, -31], [24, -28], [33, -8], [23, 4], [29, 17],
  [15, 32], [-2, 20], [-19, 30], [-33, 13], [-23, -3],
];
const gates = route.map(([x, z], i) => {
  const [px, pz] = route[(i + route.length - 1) % route.length];
  const [nx, nz] = route[(i + 1) % route.length];
  const yaw = i ? Math.atan2(nx - px, nz - pz) : Math.PI;
  return { x, z, yaw, dx: Math.sin(yaw), dz: Math.cos(yaw) };
});
const R = 2.45;
const Y = HEARTH_Y + 2.15;
const BEST = 'ww.lanternRun.v1';

// Merge the paper lamps, their dark caps, and the two hoops into one draw.
export function arch() {
  const pieces: THREE.BufferGeometry[] = [];
  function add(g: THREE.BufferGeometry, color: number, intensity = 1) {
    if (g.index) g = g.toNonIndexed();
    const rgb = new THREE.Color(color).multiplyScalar(intensity);
    const data = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < data.length; i += 3) rgb.toArray(data, i);
    pieces.push(g.setAttribute('color', new THREE.BufferAttribute(data, 3)));
  }
  add(new THREE.TorusGeometry(R, 0.09, 6, 32), 0xffcf65, 2.2);
  add(new THREE.TorusGeometry(R + 0.18, 0.045, 5, 32), 0xd86427);
  for (const side of [-1, 1]) {
    const x = side * (R + 0.18);
    add(new THREE.CylinderGeometry(0.23, 0.18, 0.53, 6).translate(x, 0, 0), 0xff9632, 2.1);
    add(new THREE.ConeGeometry(0.33, 0.24, 6).translate(x, 0.37, 0), 0x592d40);
    add(new THREE.ConeGeometry(0.13, 0.5, 5).translate(x, -0.49, 0), 0xd64a36);
  }
  for (let i = -2; i <= 2; i++) {
    const k = i ? 0.13 : 0.21;
    add(new THREE.OctahedronGeometry(k).scale(1, 1.65, 1).translate(0, R + 0.18, 0).rotateZ(i * Math.PI / 6), 0xffefac, 2);
  }
  return new THREE.Mesh(mergeGeometries(pieces), new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, depthWrite: false,
  }));
}

function chevrons() {
  const wing = new THREE.BoxGeometry(0.57, 0.055, 0.14);
  const geometry = mergeGeometries([-1, 1].map((s) => wing.clone().rotateY(s * 0.64).translate(s * 0.2, 0, 0)));
  const arrows = new THREE.InstancedMesh(geometry, new THREE.MeshBasicMaterial({ color: 0xffdf91 }), 6);
  arrows.frustumCulled = false;
  return arrows;
}

/** Intersect the path of the Wick's chest with the gate, even between render frames. */
function crossing(a: THREE.Vector3, b: THREE.Vector3, g: typeof gates[number]) {
  const from = (a.x - g.x) * g.dx + (a.z - g.z) * g.dz;
  const to = (b.x - g.x) * g.dx + (b.z - g.z) * g.dz;
  if (from === 0 || from * to > 0) return null;
  const t = from / (from - to);
  const x = a.x + (b.x - a.x) * t - g.x;
  const y = a.y + (b.y - a.y) * t + 1 - Y;
  const z = a.z + (b.z - a.z) * t - g.z;
  return x * x + y * y + z * z < R * R ? t : null;
}

/** A personal time trial. It never writes to player stats, rewards or the network. */
export class LanternRun {
  private root = new THREE.Group();
  private gold = arch();
  private preview = this.gold.clone();
  private arrows = chevrons();
  private echo = new LanternEcho();
  private lap: Replay = { path: [], splits: [] };
  private record?: Replay;
  private pace = 'Lantern Run';
  private matrix = new THREE.Matrix4();
  private prev = new THREE.Vector3();
  private last = -Infinity;
  private started: number | null = null;
  private split = 0;
  private target = 0;
  private best = Infinity;
  private result = '';
  private showUntil = 0;

  constructor(scene: THREE.Scene) {
    this.preview.material = new THREE.MeshBasicMaterial({ color: 0x8fffe2, transparent: true, depthWrite: false, opacity: 0.48 });
    this.root.add(this.gold, this.preview, this.arrows, this.echo.mesh);
    this.root.visible = false;
    scene.add(this.root);
    try {
      const best = Number(localStorage.getItem(BEST));
      if (best > 0 && best <= gates.length * 15) {
        this.best = best;
        this.record = readReplay(best, gates.length);
      }
    } catch { /* Storage is optional. */ }
  }

  private crossGate(at: number) {
    this.split = at;
    if (this.started === null) {
      this.started = at;
      this.lap = { path: [], splits: [] };
      this.pace = this.record ? 'Race your best' : 'Lantern Run';
    } else {
      const elapsed = at - this.started;
      this.lap.splits.push(elapsed);
      if (this.target === 0) return this.finish(elapsed);
      if (this.record) {
        const gap = elapsed - this.record.splits[this.target - 1];
        this.pace = Math.abs(gap) < 0.005 ? 'Neck and neck' : `${Math.abs(gap).toFixed(2)}s ${gap < 0 ? 'ahead' : 'behind'}`;
      }
    }
    this.target = (this.target + 1) % gates.length;
  }

  private finish(elapsed: number) {
    const record = elapsed < this.best;
    if (record) {
      this.best = elapsed;
      this.record = this.lap;
      try {
        localStorage.setItem(BEST, String(elapsed));
        localStorage.setItem(REPLAY_KEY, JSON.stringify(this.record));
      } catch { /* Keep the session best. */ }
    }
    this.result = record ? `New best · ${elapsed.toFixed(2)}s` : `${elapsed.toFixed(2)}s · Best ${this.best.toFixed(2)}s`;
    this.showUntil = this.split + 4;
    this.started = null;
  }

  /**
   * Call every frame with monotonic seconds. Null hides the HUD. Hit lasts one
   * frame, including the finish. Leaving the sanctuary, warping, taking over
   * 15s on one leg or going inactive resets the run, but keeps the record.
   */
  update(pos: THREE.Vector3, now: number, active: boolean) {
    this.root.visible = active && inHearth(pos.x, pos.z);
    const dt = now - this.last;
    const reset = !this.root.visible || dt < 0 || dt > 0.5 || this.prev.distanceTo(pos) > Math.min(8, 1.5 + dt * 42)
      || (this.started !== null && now - this.split > 15);
    if (reset) {
      this.target = 0;
      this.started = null;
      this.showUntil = 0;
    }
    const t = reset || now < this.showUntil ? null : crossing(this.prev, pos, gates[this.target]);
    this.last = this.root.visible ? now : -Infinity;
    this.echo.mesh.visible = false;
    if (!this.root.visible) return null;
    if (t !== null) {
      const at = now - dt * (1 - t);
      // The finish can be partway through a frame. Stop recording at the arch.
      if (this.started !== null && this.target === 0) {
        sample(this.lap.path, this.prev, pos, dt, now - this.started, at - this.started);
      }
      this.crossGate(at);
    }
    if (this.started !== null) {
      const elapsed = now - this.started;
      sample(this.lap.path, this.prev, pos, dt, elapsed);
      if (this.record && elapsed < this.best) this.echo.draw(this.record.path, elapsed);
    }
    this.prev.copy(pos);

    const gate = gates[this.target];
    const next = gates[(this.target + 1) % gates.length];
    const dx = gate.x - pos.x;
    const dz = gate.z - pos.z;
    const d = Math.hypot(dx, dz);
    const racing = this.started !== null;
    this.gold.position.set(gate.x, Y, gate.z);
    this.gold.rotation.y = gate.yaw;
    this.gold.material.opacity = (0.9 + 0.1 * Math.sin(4 * now)) * (racing ? 1 : THREE.MathUtils.smoothstep(42 - d, 0, 15));
    this.preview.visible = racing || d < 12;
    this.preview.position.set(next.x, Y, next.z);
    this.preview.rotation.y = next.yaw;
    this.arrows.visible = racing && d > 1;
    if (this.arrows.visible) {
      const arrows = this.arrows;
      arrows.count = Math.min(6, Math.floor(d / 1.75));
      this.matrix.makeRotationY(Math.atan2(dx, dz));
      for (let i = 0; i < arrows.count; i++) {
        const f = (1.2 + i * 1.75) / d;
        const h = HEARTH_Y + 0.46 + 0.08 * Math.sin(now * 5 - i);
        arrows.setMatrixAt(i, this.matrix.setPosition(pos.x + f * dx, h, pos.z + f * dz));
      }
      arrows.instanceMatrix.needsUpdate = true;
    }
    if (this.started !== null) {
      const leg = this.target || gates.length;
      return { label: `${this.pace} · ${leg}/${gates.length} · ${(now - this.started).toFixed(1)}s`, hit: t !== null, finish: false };
    }
    if (now < this.showUntil) return { label: this.result, hit: t !== null, finish: t !== null };
    if (d > 12) return null;
    const best = this.best === Infinity ? '' : ` · Best ${this.best.toFixed(2)}s`;
    return { label: `Lantern Run · Cross the gold ring${best}`, hit: false, finish: false };
  }
}
