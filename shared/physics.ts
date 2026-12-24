import { clamp } from './noise.ts';
import { WORLD_LIMIT, type WorldGen } from './world.ts';

// One movement step, shared by the server (truth) and the client (prediction).
// Anything that changes how a Wick moves belongs in here, or the two will drift.

export const STEP = 1 / 30;
export const BODY_R = 0.45;
export const BODY_H = 1.8;

const RUN = 8.6;
const GLIDE = 12;
const SWIM = 4.6;
const GRAVITY = 25;
const JUMP = 10.4;

export interface Body {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  ground: boolean;
  glide: boolean;
  swim: boolean;
}

export interface Mods {
  speed: number;
  locked: boolean; // stunned or rooted
  tide: boolean;
  gale: boolean;
}

export interface Wall {
  x: number;
  z: number;
  r: number;
  top: number;
}

export const BTN_JUMP = 1;
/** This command carries an aim although it casts nothing: a held beam being steered. */
export const BTN_AIM = 2;

export interface Cmd {
  seq: number;
  mx: number; // world-space move direction, length <= 1
  mz: number;
  yaw: number; // facing
  btn: number;
  cast: number;
  ay: number; // aim yaw, pitch and distance
  ap: number;
  ad: number;
}

export const newBody = (x: number, y: number, z: number): Body => ({
  x, y, z, vx: 0, vy: 0, vz: 0, ground: true, glide: false, swim: false,
});

const approach = (v: number, target: number, d: number) => (v < target ? Math.min(target, v + d) : Math.max(target, v - d));

export function stepBody(b: Body, c: Pick<Cmd, 'mx' | 'mz' | 'btn'>, m: Mods, gen: WorldGen, walls: Iterable<Wall>, dt: number) {
  let mx = m.locked ? 0 : c.mx;
  let mz = m.locked ? 0 : c.mz;
  const len = Math.hypot(mx, mz);
  if (len > 1) {
    mx /= len;
    mz /= len;
  }
  const jump = !m.locked && (c.btn & BTN_JUMP) !== 0;

  const floor = gen.groundAt(b.x, b.z);
  b.swim = floor < -0.8 && b.y <= -0.75;
  b.glide = jump && !b.ground && !b.swim && b.vy < 1;

  const top = (b.swim ? (m.tide ? SWIM * 2.1 : SWIM) : b.glide ? (m.gale ? GLIDE * 1.25 : GLIDE) : RUN) * m.speed;
  const over = Math.hypot(b.vx, b.vz) > top + 0.5;
  // Knockback and dashes bleed off slowly; normal running responds at once.
  const accel = (b.ground ? (over ? 46 : 95) : b.swim ? 24 : over ? 13 : 34) * dt;
  b.vx = approach(b.vx, mx * top, accel * (Math.abs(b.vx) > top ? 1 : 0.6 + 0.4 * Math.abs(mx)));
  b.vz = approach(b.vz, mz * top, accel * (Math.abs(b.vz) > top ? 1 : 0.6 + 0.4 * Math.abs(mz)));

  if (jump && (b.ground || b.swim)) {
    b.vy = b.swim ? JUMP * 0.75 : JUMP;
    b.ground = false;
    b.swim = false;
  }

  // Horizontal move, one axis at a time so you slide along steep faces.
  const nx = clamp(b.x + b.vx * dt, -WORLD_LIMIT, WORLD_LIMIT);
  const nz = clamp(b.z + b.vz * dt, -WORLD_LIMIT, WORLD_LIMIT);
  if (climbable(gen, b, nx, b.z)) b.x = nx;
  else b.vx *= 0.2;
  if (climbable(gen, b, b.x, nz)) b.z = nz;
  else b.vz *= 0.2;

  const push = (x: number, z: number, r: number, ptop: number) => {
    if (b.y >= ptop) return;
    const dx = b.x - x;
    const dz = b.z - z;
    const min = r + BODY_R;
    const d2 = dx * dx + dz * dz;
    if (d2 >= min * min) return;
    const d = Math.sqrt(d2) || 0.001;
    b.x = x + (dx / d) * min;
    b.z = z + (dz / d) * min;
  };
  gen.eachSolid(b.x, b.z, 4, (p) => push(p.x, p.z, p.r, p.top));
  for (const w of walls) push(w.x, w.z, w.r, w.top);

  const g = gen.groundAt(b.x, b.z);
  if (g < -0.8 && b.y <= -0.7 && b.vy <= 0) {
    // Bob at the surface.
    b.swim = true;
    b.ground = false;
    b.vy = 0;
    b.y = Math.max(g, b.y + (-0.8 - b.y) * Math.min(1, dt * 8));
    return;
  }
  b.vy -= GRAVITY * dt;
  if (b.glide) b.vy = Math.max(b.vy, -2.4);
  b.vy = Math.max(b.vy, -45);
  const wasGround = b.ground;
  b.y += b.vy * dt;
  // Stick to the ground when running downhill instead of hopping.
  if (b.y <= g || (wasGround && b.vy <= 0 && b.y - g < 0.45)) {
    b.y = g;
    b.vy = 0;
    b.ground = true;
    b.glide = false;
  } else b.ground = false;
}

function climbable(gen: WorldGen, b: Body, x: number, z: number): boolean {
  const d = Math.hypot(x - b.x, z - b.z);
  if (d < 1e-6) return true;
  const rise = gen.groundAt(x, z) - b.y;
  return rise <= 0.02 || rise / d < 1.65;
}

/** Self-propelling part of a move, applied identically on both sides. */
export function applyImpulse(b: Body, yaw: number, fwd: number, up: number) {
  b.vx = Math.sin(yaw) * fwd;
  b.vz = Math.cos(yaw) * fwd;
  if (up > 0) {
    b.vy = up;
    b.ground = false;
    b.swim = false;
  }
}

/** Blink forward, stopping short of walls and cliffs. */
export function applyBlink(b: Body, yaw: number, dist: number, gen: WorldGen, walls: Iterable<Wall>) {
  const sx = Math.sin(yaw);
  const sz = Math.cos(yaw);
  const ws = [...walls];
  for (let i = 0; i < dist * 2; i++) {
    const x = b.x + sx * 0.5;
    const z = b.z + sz * 0.5;
    const g = gen.groundAt(x, z);
    if (g - b.y > 1.6) break;
    if (ws.some((w) => b.y < w.top && Math.hypot(w.x - x, w.z - z) < w.r + BODY_R)) break;
    b.x = x;
    b.z = z;
    if (b.y < g) b.y = g;
  }
  b.vx = sx * 6;
  b.vz = sz * 6;
}
