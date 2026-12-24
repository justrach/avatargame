// Your own character does not wait for the server. Each command is applied
// here the moment it is sampled, and what the server later says is only used to
// check the guess. This file owns that guess, and the position that is drawn.
//
// Movement runs in fixed steps of 1/30 s, but frames come whenever the display
// wants them. Between steps we work out where the step in progress would end
// if the keys stayed as they are, and draw part of the way there. So a key
// press moves the picture on the very next frame, at any refresh rate.
//
// Nothing here touches the DOM or three.js, and nothing is allocated per frame.
import type { Body, Cmd } from '../../shared/physics.ts';

export interface PredCmd extends Cmd {
  /** this command also launches the body: a dodge, a dash or a blink */
  kick: boolean;
}

/** Corrections up to this size are blended away; anything larger is a teleport and is shown at once. */
const SNAP = 6;
/** A change of mind part-way through a step is smoothed only if it moves the picture less than this. */
const BEND = 1.5;
/** How quickly a correction melts, per second. */
const MELT = 11;
const CAP = 128;
const POS_EPS = 0.006;
const VEL_EPS = 0.02;

const copy = (to: Body, b: Body) => {
  to.x = b.x;
  to.y = b.y;
  to.z = b.z;
  to.vx = b.vx;
  to.vy = b.vy;
  to.vz = b.vz;
  to.ground = b.ground;
  to.glide = b.glide;
  to.swim = b.swim;
};
const blankCmd = (): PredCmd => ({ seq: 0, mx: 0, mz: 0, yaw: 0, btn: 0, cast: 0, ay: 0, ap: 0, ad: 0, kick: false });
const same = (a: PredCmd, b: PredCmd) =>
  a.mx === b.mx && a.mz === b.mz && a.btn === b.btn && a.kick === b.kick && (!a.kick || (a.cast === b.cast && a.ay === b.ay && a.yaw === b.yaw));

export class Predictor {
  /** The predicted body: where the server will have us once it has run every command sent so far. */
  readonly body: Body;
  /** Where to draw. Set by frame(). */
  x = 0;
  y = 0;
  z = 0;
  /** How far the last correction moved us, in metres. Zero while the server agrees. */
  miss = 0;
  /** Commands sent but not yet confirmed. */
  waiting = 0;

  private step: (b: Body, c: PredCmd) => void;
  // Commands the server has not confirmed, oldest first, and the body after each.
  private cmds: PredCmd[] = [];
  private post = new Float64Array(CAP * 6);
  private flag = new Uint8Array(CAP);
  private head = 0;
  // Where the step in progress is heading, and the command that guess assumed (none while standing still).
  private spec: Body;
  private specCmd = blankCmd();
  private specIdle = true;
  private specOk = false;
  // The last answer from the server, to tell a repeat from news.
  private last = new Float64Array(8).fill(NaN);
  // The last position drawn, before the correction offset, and how far through the step it was. -1: not drawn this step.
  private rx = 0;
  private ry = 0;
  private rz = 0;
  private k = -1;
  private ex = 0;
  private ey = 0;
  private ez = 0;

  constructor(step: (b: Body, c: PredCmd) => void, body: Body) {
    this.step = step;
    this.body = body;
    this.spec = { ...body };
    for (let i = 0; i < CAP; i++) this.cmds.push(blankCmd());
    this.reset(body.x, body.y, body.z);
  }

  /** Start again at a known place, as after joining. */
  reset(x: number, y: number, z: number) {
    const b = this.body;
    b.x = this.x = this.rx = x;
    b.y = this.y = this.ry = y;
    b.z = this.z = this.rz = z;
    b.vx = b.vy = b.vz = 0;
    b.ground = true;
    b.glide = b.swim = false;
    this.head = this.waiting = 0;
    this.ex = this.ey = this.ez = 0;
    this.specOk = false;
    this.k = -1;
    this.miss = 0;
    this.last.fill(NaN);
  }

  /** A command object to fill in and pass to commit(). Reused, so do not keep it past the next few seconds of play. */
  next(): PredCmd {
    return this.cmds[(this.head + this.waiting) % CAP];
  }

  private store(i: number) {
    const b = this.body;
    const o = (i % CAP) * 6;
    const p = this.post;
    p[o] = b.x;
    p[o + 1] = b.y;
    p[o + 2] = b.z;
    p[o + 3] = b.vx;
    p[o + 4] = b.vy;
    p[o + 5] = b.vz;
    this.flag[i % CAP] = (b.ground ? 1 : 0) | (b.glide ? 2 : 0) | (b.swim ? 4 : 0);
  }

  /** A movement step has ended. `c` came from next(); `moves` is false while dead, when the server ignores commands too. */
  commit(c: PredCmd, moves: boolean) {
    if (this.waiting === CAP) {
      this.head = (this.head + 1) % CAP;
      this.waiting--;
    }
    if (moves) this.step(this.body, c);
    this.store(this.head + this.waiting);
    this.waiting++;
    this.landed();
  }

  /** A step ended with nothing to send: standing still. */
  rest() {
    this.landed();
  }

  /** The step we were drawing towards has finished. If it ended somewhere else, keep the picture where it is and blend. */
  private landed() {
    if (this.specOk && this.k >= 0) this.nudge(this.spec.x - this.body.x, this.spec.y - this.body.y, this.spec.z - this.body.z);
    this.specOk = false;
    this.k = -1;
  }

  private nudge(dx: number, dy: number, dz: number) {
    if (Math.hypot(dx, dy, dz) > SNAP) this.ex = this.ey = this.ez = 0;
    else {
      this.ex += dx;
      this.ey += dy;
      this.ez += dz;
    }
  }

  /**
   * The server's word: after running our commands up to `ack` the body was here.
   * If that is what we predicted, nothing happens. If not, go back to its answer
   * and replay everything sent since.
   */
  server(ack: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, ground: boolean, glide: boolean, swim: boolean, dead: boolean) {
    // The same answer as last time (we sent nothing new) tells us nothing new.
    const l = this.last;
    const f = (ground ? 1 : 0) | (glide ? 2 : 0) | (swim ? 4 : 0) | (dead ? 8 : 0);
    if (l[0] === ack && l[1] === x && l[2] === y && l[3] === z && l[4] === vx && l[5] === vy && l[6] === vz && l[7] === f) return;
    l[0] = ack;
    l[1] = x;
    l[2] = y;
    l[3] = z;
    l[4] = vx;
    l[5] = vy;
    l[6] = vz;
    l[7] = f;
    let hit = -1;
    while (this.waiting && this.cmds[this.head].seq <= ack) {
      if (this.cmds[this.head].seq === ack) hit = this.head;
      this.head = (this.head + 1) % CAP;
      this.waiting--;
    }
    if (hit >= 0 && !dead) {
      const p = this.post;
      const o = hit * 6;
      if (Math.abs(p[o] - x) < POS_EPS && Math.abs(p[o + 1] - y) < POS_EPS && Math.abs(p[o + 2] - z) < POS_EPS
        && Math.abs(p[o + 3] - vx) < VEL_EPS && Math.abs(p[o + 4] - vy) < VEL_EPS && Math.abs(p[o + 5] - vz) < VEL_EPS
        && this.flag[hit] === (f & 7)) {
        this.miss = 0;
        return;
      }
    }
    const b = this.body;
    const wx = b.x;
    const wy = b.y;
    const wz = b.z;
    b.x = x;
    b.y = y;
    b.z = z;
    b.vx = vx;
    b.vy = vy;
    b.vz = vz;
    b.ground = ground;
    b.glide = glide;
    b.swim = swim;
    if (!dead) for (let i = 0; i < this.waiting; i++) {
      this.step(b, this.cmds[(this.head + i) % CAP]);
      this.store(this.head + i);
    }
    this.miss = Math.hypot(wx - b.x, wy - b.y, wz - b.z);
    if (this.miss < 1e-9) return;
    // Keep the picture where it was and let the difference melt away.
    if (this.specOk && this.k >= 0) {
      this.aim(this.specIdle ? null : this.specCmd);
      const k = this.k;
      const nx = b.x + (this.spec.x - b.x) * k;
      const ny = b.y + (this.spec.y - b.y) * k;
      const nz = b.z + (this.spec.z - b.z) * k;
      this.nudge(this.rx - nx, this.ry - ny, this.rz - nz);
      this.rx = nx;
      this.ry = ny;
      this.rz = nz;
    } else {
      this.nudge(wx - b.x, wy - b.y, wz - b.z);
      this.specOk = false;
    }
  }

  /** Work out where the step in progress ends if `c` is what gets sent, or nothing is. */
  private aim(c: PredCmd | null) {
    copy(this.spec, this.body);
    if (c) this.step(this.spec, c);
    if (c && c !== this.specCmd) Object.assign(this.specCmd, c);
    this.specIdle = !c;
    this.specOk = true;
  }

  /**
   * Call once a frame. `k` is how far through the current step we are (0 to 1),
   * `dt` the frame time in seconds, and `now` the command that would be sent if
   * the step ended this instant, or null while standing still or dead.
   */
  frame(k: number, dt: number, now: PredCmd | null) {
    const b = this.body;
    const melt = Math.exp(-dt * MELT);
    this.ex *= melt;
    this.ey *= melt;
    this.ez *= melt;
    if (!this.specOk || this.specIdle !== !now || (now && !same(now, this.specCmd))) {
      const drawn = this.specOk && this.k >= 0;
      this.aim(now);
      // The keys changed part-way through a step. Bend the path from where the picture is now, without a jump.
      // A blink is meant to be a jump, so anything that large is left alone.
      if (drawn) {
        const kk = this.k;
        const dx = this.rx - (b.x + (this.spec.x - b.x) * kk);
        const dy = this.ry - (b.y + (this.spec.y - b.y) * kk);
        const dz = this.rz - (b.z + (this.spec.z - b.z) * kk);
        if (Math.hypot(dx, dy, dz) < BEND) this.nudge(dx, dy, dz);
      }
    }
    const s = this.spec;
    this.rx = b.x + (s.x - b.x) * k;
    this.ry = b.y + (s.y - b.y) * k;
    this.rz = b.z + (s.z - b.z) * k;
    this.k = k;
    this.x = this.rx + this.ex;
    this.y = this.ry + this.ey;
    this.z = this.rz + this.ez;
  }
}
