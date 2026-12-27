import * as THREE from 'three';

// One lap, in centimetres at 10 Hz. No frame timestamps, identities or realm data.
export interface Replay {
  path: number[];
  splits: number[];
}
const HZ = 10;
export const REPLAY_KEY = 'ww.lanternRun.echo.v1';

/** Only play a saved trail if it still matches the record and the course. */
export function readReplay(best: number, legs: number): Replay | undefined {
  const raw = localStorage.getItem(REPLAY_KEY);
  if (!raw || raw.length > 32_000) return;
  const data = JSON.parse(raw);
  const splits = data?.splits;
  const path = data?.path;
  if (!Array.isArray(splits) || splits.length !== legs || splits[legs - 1] !== best) return;
  if (!splits.every((s, i) => Number.isFinite(s) && s > (splits[i - 1] ?? 0) && s - (splits[i - 1] ?? 0) <= 15.001)) return;
  if (!Array.isArray(path) || path.length !== 3 * (Math.floor(best * HZ) + 1)) return;
  if (!path.every(n => Number.isInteger(n) && Math.abs(n) <= 5000)) return;
  return { path, splits };
}

/** Resample between frames so a 30 Hz run is equally smooth on a 120 Hz phone. */
export function sample(path: number[], a: THREE.Vector3, b: THREE.Vector3, dt: number, elapsed: number, until = elapsed) {
  const last = Math.floor(until * HZ);
  for (let i = path.length / 3; i <= last; i++) {
    const t = dt > 0 ? THREE.MathUtils.clamp(1 - (elapsed - i / HZ) / dt, 0, 1) : 1;
    path.push(Math.round((a.x + (b.x - a.x) * t) * 100),
      Math.round((a.y + (b.y - a.y) * t) * 100),
      Math.round((a.z + (b.z - a.z) * t) * 100));
  }
}

// One instanced draw for a white-hot core, two fluttering wings and a tapering
// trail. Sample the recording directly so speed and direction follow the Wick.
const TAIL = 8;
export class LanternEcho {
  readonly mesh = new THREE.InstancedMesh(new THREE.OctahedronGeometry(1),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.83, depthWrite: false }), TAIL + 3);
  private matrix = new THREE.Matrix4();
  private tilt = new THREE.Matrix4();
  private scale = new THREE.Vector3();

  constructor() {
    const m = this.mesh;
    m.name = 'Lantern Echo';
    m.visible = m.frustumCulled = false;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.setColorAt(0, new THREE.Color(0xbcffff).multiplyScalar(2.4));
    for (let i = 1; i <= 2; i++) m.setColorAt(i, new THREE.Color(0x45eaff).multiplyScalar(1.65));
    for (let i = 0; i < TAIL; i++) m.setColorAt(3 + i, new THREE.Color(0x29dfff).multiplyScalar(1.7 - i * 0.17));
  }

  draw(path: number[], elapsed: number) {
    const m = this.mesh;
    m.visible = true;
    m.count = 3;
    for (let i = 0; i <= TAIL; i++) {
      const at = elapsed - i * 0.055;
      if (at < 0) break;
      const j = Math.floor(at * HZ) * 3;
      const k = Math.min(j + 3, path.length - 3);
      const t = at * HZ - j / 3;
      const x = THREE.MathUtils.lerp(path[j], path[k], t) / 100;
      const y = THREE.MathUtils.lerp(path[j + 1], path[k + 1], t) / 100 + 2.08 + 0.11 * Math.sin(at * 6);
      const z = THREE.MathUtils.lerp(path[j + 2], path[k + 2], t) / 100;
      if (i) {
        const s = 0.13 * (1 - i / (TAIL + 1));
        m.setMatrixAt(m.count++, this.matrix.makeScale(s, s, s).setPosition(x, y, z));
        continue;
      }
      m.setMatrixAt(0, this.matrix.makeScale(0.21, 0.3, 0.21).setPosition(x, y, z));
      const yaw = Math.atan2(path[k] - path[j], path[k + 2] - path[j + 2]);
      const flap = 0.45 + 0.52 * Math.sin(at * 24);
      for (let side = -1; side <= 1; side += 2) {
        const reach = side * 0.35 * Math.cos(flap);
        this.matrix.makeRotationY(yaw).multiply(this.tilt.makeRotationZ(side * flap)).scale(this.scale.set(0.31, 0.09, 0.12));
        this.matrix.setPosition(x + Math.cos(yaw) * reach, y + 0.1 + 0.35 * Math.sin(flap), z - Math.sin(yaw) * reach);
        m.setMatrixAt(side < 0 ? 1 : 2, this.matrix);
      }
    }
    m.instanceMatrix.needsUpdate = true;
  }
}
