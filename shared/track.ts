// A short memory of where something has been. The client keeps one for every
// other player and creature so it can draw them between two known moments; the
// server keeps the same thing so it can check a hit against what the attacker
// was looking at. Both read it with the same code, so they agree.
//
// Fixed size, and nothing is allocated after it is built.

const W = 5; // t, x, y, z, yaw
const TURN = Math.PI * 2;

export class Track {
  readonly cap: number;
  private d: Float64Array;
  private head = 0;
  size = 0;

  constructor(cap = 32) {
    this.cap = cap;
    this.d = new Float64Array(cap * W);
  }

  clear() {
    this.head = this.size = 0;
  }
  private at0(i: number) {
    return ((this.head + i) % this.cap) * W;
  }
  /** Time of the latest sample, or -Infinity when empty. */
  newest(): number {
    return this.size ? this.d[this.at0(this.size - 1)] : -Infinity;
  }
  oldest(): number {
    return this.size ? this.d[this.at0(0)] : Infinity;
  }

  private add(t: number, x: number, y: number, z: number, yaw: number) {
    if (this.size === this.cap) {
      this.head = (this.head + 1) % this.cap;
      this.size--;
    }
    const o = this.at0(this.size++);
    const d = this.d;
    d[o] = t;
    d[o + 1] = x;
    d[o + 2] = y;
    d[o + 3] = z;
    d[o + 4] = yaw;
  }

  /**
   * Adds a sample. Samples are only recorded when something changed, so `since`
   * says how long the previous one stayed true: without it a rest followed by a
   * step would be read as one long, slow slide.
   */
  push(t: number, x: number, y: number, z: number, yaw: number, since = -Infinity) {
    if (this.size) {
      const o = this.at0(this.size - 1);
      const d = this.d;
      if (t < d[o]) return;
      if (t === d[o]) {
        d[o + 1] = x;
        d[o + 2] = y;
        d[o + 3] = z;
        d[o + 4] = yaw;
        return;
      }
      if (since > d[o] && since < t) this.add(since, d[o + 1], d[o + 2], d[o + 3], d[o + 4]);
    }
    this.add(t, x, y, z, yaw);
  }

  /**
   * Writes x, y, z, yaw at time t into `out` and returns how many ms t lies past
   * the latest sample (0 when it is covered). Past the end it keeps going on the
   * last heading for at most `lead` ms, then stops; before the start it holds
   * the first sample. Returns NaN when the track is empty.
   */
  at(t: number, out: Float64Array | number[], lead = 0): number {
    const n = this.size;
    if (!n) return NaN;
    const d = this.d;
    // Almost always the answer is near the end, so look from there.
    let i = n - 1;
    while (i > 0 && d[this.at0(i)] > t) i--;
    const a = this.at0(i);
    if (i === n - 1) {
      const past = t - d[a];
      out[0] = d[a + 1];
      out[1] = d[a + 2];
      out[2] = d[a + 3];
      out[3] = d[a + 4];
      if (past <= 0) return 0;
      if (lead > 0 && n > 1) {
        const p = this.at0(i - 1);
        const span = d[a] - d[p];
        // Only trust the heading if the last two samples were close together in time.
        if (span > 0 && span < 120) {
          const k = Math.min(past, lead) / span;
          out[0] += (d[a + 1] - d[p + 1]) * k;
          out[1] += (d[a + 2] - d[p + 2]) * k;
          out[2] += (d[a + 3] - d[p + 3]) * k;
        }
      }
      return past;
    }
    const b = this.at0(i + 1);
    const span = d[b] - d[a];
    const k = t <= d[a] || span <= 0 ? 0 : (t - d[a]) / span;
    out[0] = d[a + 1] + (d[b + 1] - d[a + 1]) * k;
    out[1] = d[a + 2] + (d[b + 2] - d[a + 2]) * k;
    out[2] = d[a + 3] + (d[b + 3] - d[a + 3]) * k;
    out[3] = d[a + 4] + turnTo(d[a + 4], d[b + 4]) * k;
    return 0;
  }
}

/** The short way round from one angle to another, in -PI..PI. */
export function turnTo(from: number, to: number): number {
  let d = (to - from) % TURN;
  if (d > Math.PI) d -= TURN;
  else if (d < -Math.PI) d += TURN;
  return d;
}
