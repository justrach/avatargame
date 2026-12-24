// Everyone else is drawn a little in the past, between two moments the server
// has told us about. This file decides how far in the past (as little as the
// connection allows), and where each of them is at that moment.
//
// Nothing here touches the DOM or three.js, and nothing is allocated per frame.
import { Track } from '../../shared/track.ts';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Kept behind the newest snapshot on top of what the measurements ask for, ms. */
const SAFETY = 5;
/** Never hold more than this in hand. A connection worse than that gets a short guess and a smooth catch-up. */
const DELAY_MAX = 220;
const NEEDS = 96;

/**
 * The clock everyone else is drawn by.
 *
 * Snapshots are stamped with the server's time. The quickest of them tell us how
 * its clock lines up with ours; how late the others run tells us how much of the
 * past to keep in hand so that the next snapshot is nearly always here before
 * we need it.
 */
export class Playout {
  /** Server time being drawn right now, ms. NaN before the first snapshot. */
  rt = NaN;
  /** How far behind the server's present we are aiming to draw, ms. */
  delay = 60;
  /** Snapshots a second, lately. */
  rate = 0;

  // Server clock minus ours, from the quickest recent trips. Two overlapping windows, so an old best ages out.
  private offCur = -Infinity;
  private offPrev = -Infinity;
  private offUntil = 0;
  // For each recent arrival: how long we had gone without anything newer to draw.
  private needs = new Float32Array(NEEDS);
  private n = 0;
  private sorted = new Float32Array(NEEDS);
  private lastAt = -Infinity;
  private rateAt = 0;
  private rateN = 0;

  reset() {
    this.rt = NaN;
    this.delay = 60;
    this.offCur = this.offPrev = -Infinity;
    this.n = this.rate = this.rateN = 0;
    this.lastAt = -Infinity;
  }

  /** Server time now, by our best reckoning. */
  server(at: number): number {
    return at + Math.max(this.offCur, this.offPrev);
  }

  /** A snapshot stamped `stamp` reached us at `at`; the one before it was stamped `prev`. */
  arrive(stamp: number, prev: number, at: number) {
    const off = stamp - at;
    if (at >= this.offUntil) {
      this.offPrev = this.offCur;
      this.offCur = off;
      this.offUntil = at + 4000;
    } else if (off > this.offCur) this.offCur = off;

    this.rateN++;
    if (at - this.rateAt >= 1000) {
      this.rate = (this.rateN * 1000) / (at - this.rateAt);
      this.rateAt = at;
      this.rateN = 0;
    }

    // Until this arrived, the newest moment we could draw was `prev`. After a stall
    // several arrive together; only the first of them waited, so only it counts.
    if (at - this.lastAt > 2 && prev < stamp) {
      this.needs[this.n++ % NEEDS] = this.server(at) - prev;
      const n = Math.min(this.n, NEEDS);
      const s = this.sorted.subarray(0, n);
      s.set(this.needs.subarray(0, n));
      s.sort();
      // Cover all but the worst few. Those are stalls, and chasing them would keep everyone a quarter of a second late for good.
      this.delay = clamp(s[Math.floor((n - 1) * 0.95)] + SAFETY, 20, DELAY_MAX);
    }
    this.lastAt = at;
  }

  /** Call once a frame with our own clock and the frame time, both in ms. Returns the server time to draw. */
  frame(at: number, dt: number): number {
    const want = this.server(at) - this.delay;
    if (!(Math.abs(want - this.rt) < 300)) return (this.rt = want);
    // Time must never be seen to skip, so close any gap by running a little fast or slow.
    const gap = want - (this.rt + dt);
    return (this.rt += dt + clamp(gap, -dt * 0.1, dt * 0.1));
  }
}

/** When the next snapshot is late, carry on along the last heading for this long, then wait. */
const LEAD = 100;
/** How quickly the gap between a guess and the truth is closed, per second. */
const MELT = 10;
/** A move this large between two snapshots is a teleport, not a run. */
const JUMP = 9;

const out = new Float64Array(4);

/** Where one other player or creature is drawn. */
export class Ghost {
  x = 0;
  y = 0;
  z = 0;
  yaw = 0;
  private track = new Track(24);
  // The picture is the track plus this, which melts away. It soaks up any sudden change of mind.
  private ox = 0;
  private oy = 0;
  private oz = 0;
  // What the last frame drew from: the moment, the bare track position, and what was known then.
  private rt = 0;
  private rx = 0;
  private ry = 0;
  private rz = 0;
  private newest = 0;
  private known = 0;
  /** the last frame was past the end of the track: holding still, or guessing ahead */
  private loose = false;

  constructor(x: number, y: number, z: number, yaw: number) {
    this.x = x;
    this.y = y;
    this.z = z;
    this.yaw = yaw;
  }

  /**
   * It was here at server time `t`. `since` is the time of the snapshot before:
   * snapshots only mention what moved, so up to then it stood where we last heard.
   */
  push(t: number, x: number, y: number, z: number, yaw: number, since: number) {
    const tr = this.track;
    if (tr.size) {
      tr.at(tr.newest(), out);
      if (Math.hypot(x - out[0], z - out[2]) > JUMP) {
        tr.clear();
        this.ox = this.oy = this.oz = 0;
        this.loose = false;
      }
    }
    tr.push(t, x, y, z, yaw, since);
  }

  /**
   * Works out x, y, z and yaw for server time `rt`. `dt` is the frame time in
   * seconds and `known` the time of the latest snapshot: up to there, hearing
   * nothing means it has not moved; past there, it means the news is late.
   */
  draw(rt: number, dt: number, known: number) {
    const tr = this.track;
    if (!tr.size) return;
    const newest = tr.newest();
    // Only something that moved in the latest snapshot is worth guessing ahead for.
    const lead = newest >= known ? LEAD : 0;
    if (this.loose && (newest !== this.newest || known !== this.known)) {
      // Last frame was a guess and we now know better. Work out what that frame should
      // have shown, and keep the difference so that the picture does not jump.
      tr.at(this.rt, out, lead);
      this.ox += this.rx - out[0];
      this.oy += this.ry - out[1];
      this.oz += this.rz - out[2];
    }
    tr.at(rt, out, lead);
    const melt = Math.exp(-dt * MELT);
    this.ox *= melt;
    this.oy *= melt;
    this.oz *= melt;
    this.x = (this.rx = out[0]) + this.ox;
    this.y = (this.ry = out[1]) + this.oy;
    this.z = (this.rz = out[2]) + this.oz;
    this.yaw = out[3];
    this.rt = rt;
    this.newest = newest;
    this.known = known;
    this.loose = rt > newest;
  }
}
