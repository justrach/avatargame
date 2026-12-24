// What the server tells each player about the world, and how it copes with
// players whose messages arrive late, early or in clumps.
//
// Three jobs:
//   1. Smooth out arrival. Commands carry the sender's clock, so each state is
//      filed under the time it was meant for. Everyone else is shown the player
//      a moment behind that, read off an even timeline.
//   2. Snapshots. Every tick, each player gets what changed near them.
//   3. Fair hits. The server remembers what it showed, so a cast can be judged
//      against the world its caster was looking at.
import { STEP, type Body, type Cmd } from '../shared/physics.ts';
import {
  B_INPUT, decodeInput, F_SAFE, newMe, qPos, qYaw, REWIND_MAX_MS, VIEW_RADIUS, writeMe, writeRow, writeSnapHead, Writer, type MeState, type Pub,
} from '../shared/protocol.ts';
import { Track } from '../shared/track.ts';
import { inHearth } from '../shared/world.ts';
import type { Mob } from './gloam.ts';
import type { Player, Sim } from './sim.ts';

const STEP_MS = STEP * 1000;
/** Creatures think on every second tick (see Gloam.tick), so they move in steps this long. */
const MOB_STEP_MS = STEP_MS * 2;
/** Nothing reaches further than this, so nothing further away needs moving back. */
const REWIND_RANGE = 80;
/** When a player's commands stall, everyone else sees them carry on this long before they stop. Most stalls are over by then. */
const COAST_MS = 60;
/** A player is never shown further behind their latest state than this. */
const LAG_MAX_MS = 150;

/** A command with the two times the client sent along with it. */
export interface StampedCmd extends Cmd {
  /** sender's clock when it was sampled, ms since their first message */
  ct?: number;
  /** server time the sender was drawing everyone else at, low 32 bits */
  view?: number;
}

const blank = (): Pub => ({ id: 0, kind: -1, rank: 0, x: 0, y: 0, z: 0, yaw: 0, hp: 0, flags: 0, el: -1 });

/** One player or creature, as the network sees it. */
class Trace {
  /** What it did, filed under when it did it. */
  raw = new Track(40);
  /** What everyone was shown, tick by tick. Hits are judged against this. */
  shown = new Track(24);
  cur = blank();
  old = blank();
  fresh = true;
  delta = new Uint8Array(28);
  deltaLen = 0;
  full = new Uint8Array(36);
  fullLen = 0;
  fullAt = -1;
  seen = 0;
  /** last raw position, to notice a creature moving */
  lx = NaN;
  ly = NaN;
  lz = NaN;
  lyaw = NaN;
  // Players only.
  /** time the body's current state belongs to */
  t = 0;
  /** point on the raw timeline everyone is being shown */
  pubT = -Infinity;
  /** how far behind `t` that point aims to stay */
  lag = 0;
  ranAt = -9;
  late = new Float32Array(32);
  lateN = 0;
  /** smallest gap seen lately between the sender's clock and ours */
  ct0 = -1;
  offCur = Infinity;
  offPrev = Infinity;
  offUntil = 0;
}

/** What one connected player has been sent so far. */
class Viewer {
  key = true;
  time = 0;
  me: MeState = newMe();
  /** id -> tick it was last described */
  known = new Map<number, number>();
}

export class Netcode {
  private sim: Sim;
  private traces = new Map<number, Trace>();
  private viewers = new Map<number, Viewer>();
  private w = new Writer(4096);
  private small = new Writer(64);
  private tick = 0;
  private last = 0;
  private out = new Float64Array(4);
  private sorted = new Float32Array(32);
  private gone: number[] = [];
  private undoBody: Body[] = [];
  private undo = new Float64Array(6 * 512);

  constructor(sim: Sim) {
    this.sim = sim;
  }

  private now() {
    return Math.round(this.sim.now * 1000);
  }
  private trace(id: number): Trace {
    let t = this.traces.get(id);
    if (!t) this.traces.set(id, (t = new Trace()));
    return t;
  }

  /** A player left: forget what they had been sent. */
  forget(id: number) {
    this.viewers.delete(id);
    this.traces.delete(id);
  }

  // ------------------------------------------------------------------ commands

  /** A binary frame from a player's socket. */
  frame(p: Player, data: Uint8Array) {
    if (data[0] !== B_INPUT) return;
    const f = decodeInput(data);
    if (!f) return;
    const tr = this.trace(p.id);
    if (tr.ct0 < 0) tr.ct0 = f.ct;
    // Their clock, counted from their first message: fits comfortably for weeks either way.
    const rel = (f.ct - tr.ct0) | 0;
    const n = f.cmds.length;
    for (let i = 0; i < n; i++) {
      const c: StampedCmd = f.cmds[i];
      const last = p.queue.length ? p.queue[p.queue.length - 1].seq : p.ack;
      if (c.seq <= last || p.queue.length >= 24) continue;
      c.ct = rel - (n - 1 - i) * STEP_MS;
      c.view = f.view;
      p.queue.push(c);
    }
  }

  /** The body just took a step for command `c` (or on its own, with no command). File the result under its proper time. */
  stepped(p: Player, c: StampedCmd | null) {
    const tr = this.trace(p.id);
    const now = this.now();
    let t = now;
    if (c && c.ct !== undefined) {
      // The quickest recent trip tells us how their clock lines up with ours. A
      // command that took longer was simply held up, and belongs earlier than now.
      const d = now - c.ct;
      if (now >= tr.offUntil) {
        tr.offPrev = tr.offCur;
        tr.offCur = d;
        tr.offUntil = now + 2000;
      } else if (d < tr.offCur) tr.offCur = d;
      t = Math.min(now, c.ct + Math.min(tr.offCur, tr.offPrev));
    }
    if (t < tr.t) t = tr.t;
    // A gap means they stood still (idle clients send nothing), so hold the old spot until one step before this.
    const rested = t - tr.t > STEP_MS * 1.5;
    // No gap, yet everyone is already being shown a time past the last state we had: the
    // commands were held up on the way. Pick the story up where it stopped, and flush() will hurry it along.
    if (!rested && tr.pubT > tr.t) tr.pubT = tr.t;
    tr.raw.push(t, p.b.x, p.b.y, p.b.z, p.yaw, rested ? t - STEP_MS : -Infinity);
    tr.t = t;
    if (c) tr.ranAt = this.tick + 1;
  }

  /** The body was put somewhere else outright: there is no path to draw between the two places. */
  jumped(p: Player | Mob) {
    const tr = this.trace(p.id);
    tr.raw.clear();
    tr.shown.clear();
    tr.pubT = -Infinity;
    tr.t = this.now();
    tr.raw.push(tr.t, p.b.x, p.b.y, p.b.z, p.yaw);
  }

  // ----------------------------------------------------------------- fair hits

  /**
   * Moves everyone near `p` back to where `p` was seeing them when command `c`
   * was sampled. Call restore() straight after the cast. Only positions move:
   * health, shields and dodges are judged as they are now, so a dodge that has
   * reached the server still protects.
   */
  rewind(p: Player, c: StampedCmd) {
    this.undoBody.length = 0;
    if (!c.view) return;
    const now = this.now();
    // Both are the low 32 bits of a time in ms, so the difference survives wrapping.
    const back = Math.min(REWIND_MAX_MS, ((now >>> 0) - c.view) | 0);
    if (back <= 0) return;
    const t = now - back;
    const out = this.out;
    const u = this.undo;
    for (const q of this.sim.units()) {
      const b = q.b;
      if (q === p || Math.abs(b.x - p.b.x) > REWIND_RANGE || Math.abs(b.z - p.b.z) > REWIND_RANGE) continue;
      const tr = this.traces.get(q.id);
      const n = this.undoBody.length;
      if (!tr || !tr.shown.size || n * 6 >= u.length) continue;
      tr.shown.at(t, out);
      u[n * 6] = b.x;
      u[n * 6 + 1] = b.y;
      u[n * 6 + 2] = b.z;
      u[n * 6 + 3] = b.x = out[0];
      u[n * 6 + 4] = b.y = out[1];
      u[n * 6 + 5] = b.z = out[2];
      this.undoBody.push(b);
    }
  }

  restore() {
    const u = this.undo;
    for (let i = 0; i < this.undoBody.length; i++) {
      const b = this.undoBody[i];
      // If the cast itself moved them (a pull that sets position, say), keep that.
      if (b.x !== u[i * 6 + 3] || b.y !== u[i * 6 + 4] || b.z !== u[i * 6 + 5]) continue;
      b.x = u[i * 6];
      b.y = u[i * 6 + 1];
      b.z = u[i * 6 + 2];
    }
    this.undoBody.length = 0;
  }

  // ----------------------------------------------------------------- snapshots

  /** Once a tick, after everything has moved. */
  flush() {
    const sim = this.sim;
    const now = this.now();
    const tick = ++this.tick;
    const dt = Math.max(1, now - this.last);
    for (const p of sim.players.values()) this.publishPlayer(p, now, dt);
    for (const m of sim.mobs.values()) this.publishMob(m, now);
    for (const p of sim.players.values()) this.send(p, now, tick);
    this.last = now;
    if (tick % 256 === 0) for (const [id, tr] of this.traces) if (tr.seen !== tick) this.traces.delete(id);
  }

  private publishPlayer(p: Player, now: number, dt: number) {
    const tr = this.trace(p.id);
    if (!tr.raw.size) this.jumped(p);
    // How stale does this player's latest state tend to be when we come to send it?
    // Show them that far behind, so a command that turns up a little late still
    // lands ahead of the point everyone is looking at.
    if (this.tick - tr.ranAt <= 1) {
      tr.late[tr.lateN++ & 31] = now - tr.t;
      if ((tr.lateN & 3) === 0) {
        const n = Math.min(tr.lateN, 32);
        const s = this.sorted.subarray(0, n);
        s.set(tr.late.subarray(0, n));
        s.sort();
        tr.lag = Math.min(LAG_MAX_MS, s[Math.floor((n - 1) * 0.9)]);
      }
    }
    const target = now - tr.lag;
    // After a stall, catch up at double speed rather than in one leap.
    if (!(target - tr.pubT < 400)) tr.pubT = target;
    else tr.pubT += Math.max(dt * 0.5, Math.min(dt * 2, target - tr.pubT));
    tr.raw.at(tr.pubT, this.out, COAST_MS);
    this.publish(tr, p.id, -1, 0, p.hp / p.maxHp, this.sim.flags(p) | (inHearth(p.b.x, p.b.z) ? F_SAFE : 0), p.rec.el, now);
  }

  private publishMob(m: Mob, now: number) {
    const tr = this.trace(m.id);
    const b = m.b;
    if (b.x !== tr.lx || b.y !== tr.ly || b.z !== tr.lz || m.yaw !== tr.lyaw) {
      tr.raw.push(now, (tr.lx = b.x), (tr.ly = b.y), (tr.lz = b.z), (tr.lyaw = m.yaw), now - tr.raw.newest() > MOB_STEP_MS * 1.5 ? now - MOB_STEP_MS : -Infinity);
    }
    // One tick behind lands halfway between two thoughts, which turns 15 moves a second into 30 even ones.
    tr.raw.at(now - STEP_MS, this.out);
    this.publish(tr, m.id, m.mob, m.rank, m.hp / m.maxHp, this.sim.flags(m), -1, now);
  }

  /** Works out this tick's row for one player or creature from the position in `out`. */
  private publish(tr: Trace, id: number, kind: number, rank: number, hp: number, flags: number, el: number, now: number) {
    const out = this.out;
    const o = tr.old;
    tr.old = tr.cur;
    tr.cur = o;
    const c = o;
    const was = tr.old;
    c.id = id;
    c.kind = kind;
    c.rank = rank;
    c.x = qPos(out[0]);
    c.y = qPos(out[1]);
    c.z = qPos(out[2]);
    c.yaw = qYaw(out[3]);
    c.hp = Math.max(0, Math.min(100, Math.ceil(hp * 100)));
    c.flags = flags;
    c.el = el;
    const w = this.small.reset();
    tr.deltaLen = writeRow(w, c, tr.fresh ? null : was) ? w.n : 0;
    if (tr.deltaLen) tr.delta.set(w.buf.subarray(0, w.n));
    if (tr.fresh || c.x !== was.x || c.y !== was.y || c.z !== was.z || c.yaw !== was.yaw) tr.shown.push(now, out[0], out[1], out[2], out[3], this.last);
    tr.fresh = false;
    tr.seen = this.tick;
  }

  private send(p: Player, now: number, tick: number) {
    let v = this.viewers.get(p.id);
    if (!v) this.viewers.set(p.id, (v = new Viewer()));
    const w = this.w;
    writeSnapHead(w, v.key, now, v.time);
    writeMe(w, this.sim.me(p), v.me);
    const at = w.n;
    w.u16(0);
    let rows = 0;
    const px = p.b.x;
    const pz = p.b.z;
    for (const q of this.sim.units()) {
      if (q === p || Math.abs(q.b.x - px) >= VIEW_RADIUS || Math.abs(q.b.z - pz) >= VIEW_RADIUS) continue;
      const tr = this.traces.get(q.id);
      if (!tr || tr.seen !== tick) continue;
      const k = v.known.get(q.id);
      v.known.set(q.id, tick);
      if (k === tick - 1) {
        // They had last tick's row, so this tick's changes are all they need.
        if (!tr.deltaLen) continue;
        w.bytes(tr.delta, tr.deltaLen);
      } else {
        if (tr.fullAt !== tick) {
          const s = this.small.reset();
          writeRow(s, tr.cur, null);
          tr.full.set(s.buf.subarray(0, s.n));
          tr.fullLen = s.n;
          tr.fullAt = tick;
        }
        w.bytes(tr.full, tr.fullLen);
      }
      rows++;
    }
    w.buf[at] = rows & 255;
    w.buf[at + 1] = rows >> 8;
    const gone = this.gone;
    gone.length = 0;
    for (const [id, k] of v.known) if (k !== tick) {
      v.known.delete(id);
      gone.push(id);
    }
    w.uv(gone.length);
    for (const id of gone) w.uv(id);
    v.key = false;
    v.time = now;
    try {
      p.conn.send(w.done());
    } catch {
      /* closing */
    }
  }
}
