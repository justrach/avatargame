// How the game feels over a network, measured without a network or a screen.
// A real world simulation and two clients run on a made-up clock; the links
// between them add delay, jitter and loss. One client runs about, the other
// watches, and we compare what each would draw with what really happened.
//   node scripts/netbench.ts              the standard set of connections
//   node scripts/netbench.ts 120 30 2     one connection: lag, jitter, loss
//   FPS=144 SECS=120 node scripts/netbench.ts
import { Lane, type NetConditions } from '../client/src/netsim.ts';
import { Sim } from '../server/sim.ts';
import { MemoryStore } from '../server/store.ts';
import { CAST_DODGE, DODGE } from '../shared/moves.ts';
import { applyImpulse, BTN_JUMP, newBody, stepBody, STEP, type Body, type Cmd, type Mods } from '../shared/physics.ts';
import { F_DEAD, F_GLIDE, F_GROUND, F_SWIM, packCmd, PROTOCOL, type MeState, type Snapshot, type WireCmd } from '../shared/protocol.ts';
import { realmSeed, RING, WorldGen } from '../shared/world.ts';

const FPS = Number(process.env.FPS ?? 60);
const SECS = Number(process.env.SECS ?? 90);
const WARMUP = 4000;
const STEP_MS = STEP * 1000;

// ------------------------------------------------------------------ made-up time

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class Timeline {
  now = 0;
  private q: { t: number; n: number; f: () => void }[] = [];
  private n = 0;
  at(t: number, f: () => void) {
    const e = { t: Math.max(t, this.now), n: this.n++, f };
    let i = this.q.length;
    this.q.push(e);
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (this.before(this.q[up], e)) break;
      this.q[i] = this.q[up];
      i = up;
    }
    this.q[i] = e;
  }
  private before = (a: { t: number; n: number }, b: { t: number; n: number }) => a.t < b.t || (a.t === b.t && a.n < b.n);
  run(until: number) {
    while (this.q.length && this.q[0].t <= until) {
      const top = this.q[0];
      const end = this.q.pop()!;
      if (this.q.length) {
        let i = 0;
        for (;;) {
          let c = i * 2 + 1;
          if (c >= this.q.length) break;
          if (c + 1 < this.q.length && this.before(this.q[c + 1], this.q[c])) c++;
          if (this.before(end, this.q[c])) break;
          this.q[i] = this.q[c];
          i = c;
        }
        this.q[i] = end;
      }
      this.now = top.t;
      top.f();
    }
    this.now = until;
  }
}

// ------------------------------------------------------------------- the players

type V3 = [number, number, number];
interface Pad { mx: number; mz: number; jump: boolean; dodge: boolean }
interface Drawn { self: V3; others: Map<number, V3> }

/** Everything a client does between the socket and the picture. */
interface Model {
  recv(data: string, now: number): void;
  frame(now: number, dt: number, pad: Pad): Drawn;
  /** where the body really is after each movement step, for scoring */
  onStep: ((t: number, b: Body) => void) | null;
  id: number;
}

const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The client as it was before this work: main.ts with the drawing taken out. */
class Before implements Model {
  id = 0;
  onStep: Model['onStep'] = null;
  private gen: WorldGen;
  private send: (d: string) => void;
  private me: MeState | null = null;
  private body: Body = newBody(0, 0, 0);
  private prev = { x: 0, y: 0, z: 0 };
  private err: V3 = [0, 0, 0];
  private pending: (Cmd & { kick: boolean })[] = [];
  private outbox: WireCmd[] = [];
  private seq = 0;
  private acc = 0;
  private still = 0;
  private clock: number | null = null;
  private focus = 100;
  private dodgeAt = 0;
  private wantDodge = -1e9;
  private remotes = new Map<number, { buf: { t: number; x: number; y: number; z: number }[]; seen: number }>();

  constructor(gen: WorldGen, send: (d: string) => void) {
    this.gen = gen;
    this.send = send;
  }

  recv(data: string, now: number) {
    const m = JSON.parse(data);
    if (m.t === 'welcome') this.id = m.id;
    if (m.t !== 's') return;
    const s = m as Snapshot;
    const sample = s.n - now;
    this.clock = this.clock === null ? sample : this.clock + (sample - this.clock) * (sample > this.clock ? 0.25 : 0.03);
    for (const [id, x, y, z] of s.p) {
      let r = this.remotes.get(id);
      if (!r) this.remotes.set(id, (r = { buf: [], seen: 0 }));
      const last = r.buf[r.buf.length - 1];
      if (last && Math.hypot(last.x - x, last.z - z) > 9) r.buf.length = 0;
      r.buf.push({ t: s.n, x, y, z });
      if (r.buf.length > 14) r.buf.shift();
      r.seen = s.n;
    }
    for (const [id, r] of this.remotes) if (r.seen !== s.n) this.remotes.delete(id);

    const me = (this.me = s.me);
    const was = { x: this.body.x, y: this.body.y, z: this.body.z };
    const [x, y, z, vx, vy, vz, f] = me.b;
    this.body = { x, y, z, vx, vy, vz, ground: !!(f & F_GROUND), glide: !!(f & F_GLIDE), swim: !!(f & F_SWIM) };
    this.pending = this.pending.filter((c) => c.seq > me.a);
    if (!(f & F_DEAD)) for (const c of this.pending) this.advance(this.body, c);
    const dx = was.x - this.body.x;
    const dy = was.y - this.body.y;
    const dz = was.z - this.body.z;
    this.prev.x -= dx;
    this.prev.y -= dy;
    this.prev.z -= dz;
    if (Math.hypot(dx, dy, dz) > 6) this.err = [0, 0, 0];
    else this.err = [this.err[0] + dx, this.err[1] + dy, this.err[2] + dz];
  }

  private mods = (): Mods => ({ speed: this.me?.sp ?? 1, locked: !!this.me?.lk, tide: false, gale: false });

  private advance(b: Body, c: Cmd & { kick: boolean }) {
    if (c.kick) applyImpulse(b, Math.hypot(c.mx, c.mz) > 0.1 ? Math.atan2(c.mx, c.mz) : c.yaw, DODGE.impulse, 0);
    stepBody(b, c, this.mods(), this.gen, [], STEP);
  }

  private sampleStep(now: number, pad: Pad) {
    const q = (n: number) => Math.round(clamp(n, -1, 1) * 127) / 127;
    const mx = q(pad.mx);
    const mz = q(pad.mz);
    const t = now / 1000;
    this.focus = Math.min(100, this.focus + 15 * STEP);
    let cast = 0;
    let kick = false;
    if (now - this.wantDodge < 260 && this.dodgeAt <= t && this.focus >= DODGE.cost && !this.me!.lk && !this.body.swim) {
      cast = CAST_DODGE;
      kick = true;
      this.wantDodge = -1e9;
      this.dodgeAt = t + DODGE.cd;
      this.focus -= DODGE.cost;
    }
    const btn = pad.jump ? BTN_JUMP : 0;
    const body = this.body;
    const idle = !mx && !mz && !btn && !cast && (body.ground || body.swim) && Math.hypot(body.vx, body.vy, body.vz) < 0.05;
    this.still = idle ? this.still + 1 : 0;
    this.prev = { x: body.x, y: body.y, z: body.z };
    if (this.still > 12) return;
    const yaw = Math.hypot(mx, mz) > 0.1 ? Math.atan2(mx, mz) : 0;
    const wire = packCmd({ seq: ++this.seq, mx, mz, yaw, btn, cast, ay: yaw, ap: 0, ad: 20 });
    const c = { seq: this.seq, mx, mz, yaw: wire[3] / 1000, btn, cast, ay: wire[6] / 1000, ap: wire[7] / 1000, ad: wire[8] / 10, kick };
    this.advance(body, c);
    this.pending.push(c);
    if (this.pending.length > 90) this.pending.shift();
    this.outbox.push(wire);
    if (this.outbox.length >= 2 || cast) {
      this.send(JSON.stringify({ t: 'i', c: this.outbox }));
      this.outbox = [];
    }
  }

  frame(now: number, dt: number, pad: Pad): Drawn {
    if (pad.dodge) this.wantDodge = now;
    this.acc = Math.min(this.acc + dt, STEP * 6);
    while (this.acc >= STEP) {
      this.acc -= STEP;
      if (this.me) this.sampleStep(now, pad);
      this.onStep?.(now - this.acc * 1000, this.body);
    }
    const k = this.acc / STEP;
    const decay = Math.exp(-dt * 11);
    this.err = [this.err[0] * decay, this.err[1] * decay, this.err[2] * decay];
    const px = lerp(this.prev.x, this.body.x, k) + this.err[0];
    const py = lerp(this.prev.y, this.body.y, k) + this.err[1];
    const pz = lerp(this.prev.z, this.body.z, k) + this.err[2];
    const self: V3 = [px, Math.max(py, this.gen.groundAt(px, pz) - 0.05), pz];

    const others = new Map<number, V3>();
    const rt = now + (this.clock ?? 0) - 105;
    for (const [id, r] of this.remotes) {
      const b = r.buf;
      while (b.length > 2 && b[1].t <= rt) b.shift();
      const a = b[0];
      const c = b[1] ?? a;
      const span = c.t - a.t;
      const kk = span > 0 ? clamp((rt - a.t) / span, 0, 1.6) : 1;
      others.set(id, [lerp(a.x, c.x, kk), lerp(a.y, c.y, kk), lerp(a.z, c.z, kk)]);
    }
    return { self, others };
  }
}

// --------------------------------------------------------------------- the script

/** Someone fighting in the Ring: strafing, reversing, stopping, hopping and dodging. */
function mover(rand: () => number) {
  let until = 0;
  let pad: Pad = { mx: 0, mz: 0, jump: false, dodge: false };
  let jumpUntil = 0;
  let heading = rand() * Math.PI * 2;
  let nextDodge = 3000;
  /** times at which the player went from standing to moving, and at which they dodged */
  const starts: number[] = [];
  const dodges: number[] = [];
  return {
    starts,
    dodges,
    read(now: number, at: V3): Pad {
      let dodge = false;
      if (now >= until) {
        // The change happened at `until`, somewhere between two frames, not at the frame that noticed it.
        const t0 = Math.max(until, now - 1000 / FPS);
        const moving = pad.mx !== 0 || pad.mz !== 0;
        const r = rand();
        const dx = RING.x - at[0];
        const dz = RING.z - at[2];
        if (moving && r < 0.22) {
          pad = { mx: 0, mz: 0, jump: false, dodge: false };
          until = t0 + 450 + rand() * 500;
        } else {
          // Mostly reverse or turn hard, as people do when they strafe. Head home when far out.
          if (Math.hypot(dx, dz) > 11) heading = Math.atan2(dx, dz) + (rand() - 0.5) * 1.2;
          else heading += r < 0.6 ? Math.PI + (rand() - 0.5) * 0.5 : (rand() - 0.5) * 3;
          pad = { mx: Math.sin(heading), mz: Math.cos(heading), jump: false, dodge: false };
          until = t0 + 350 + rand() * 900;
          if (rand() < 0.12) jumpUntil = now + 120;
          if (now > nextDodge) {
            dodge = true;
            dodges.push(t0);
            nextDodge = now + 3000 + rand() * 3000;
          } else if (!moving) starts.push(t0);
        }
      }
      return { ...pad, jump: now < jumpUntil, dodge };
    },
  };
}

// --------------------------------------------------------------------- measuring

interface Track { t: number[]; p: V3[] }
const track = (): Track => ({ t: [], p: [] });

/** Position on a recorded path at time t, between the two nearest points. */
function along(tr: Track, t: number, hint: { i: number }): V3 {
  let i = hint.i;
  if (i >= tr.t.length - 1 || tr.t[i] > t) i = 0;
  while (i < tr.t.length - 2 && tr.t[i + 1] <= t) i++;
  hint.i = i;
  const a = tr.p[i];
  const b = tr.p[i + 1] ?? a;
  const span = (tr.t[i + 1] ?? tr.t[i]) - tr.t[i];
  const k = span > 0 ? clamp((t - tr.t[i]) / span, 0, 1) : 0;
  return [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
}

const pct = (a: number[], p: number) => (a.length ? a[Math.min(a.length - 1, Math.floor(a.length * p))] : NaN);

/**
 * Scores a drawn path against the true one. The picture is always a little behind;
 * find the delay that fits best, then see how far it strays and how much it stutters.
 */
function score(truth: Track, shown: Track) {
  const dist = (d: number, out?: number[]) => {
    const hint = { i: 0 };
    let sum = 0;
    for (let i = 0; i < shown.t.length; i++) {
      const q = along(truth, shown.t[i] - d, hint);
      const e = Math.hypot(q[0] - shown.p[i][0], q[1] - shown.p[i][1], q[2] - shown.p[i][2]);
      sum += e * e;
      out?.push(e * 100);
    }
    return sum / shown.t.length;
  };
  let delay = 0;
  let best = Infinity;
  for (let d = -20; d <= 600; d += 1) {
    const e = dist(d);
    if (e < best) {
      best = e;
      delay = d;
    }
  }
  const errs: number[] = [];
  dist(delay, errs);
  // Stutter: the drawn step from one frame to the next, against the true step.
  const jumps: number[] = [];
  const hint = { i: 0 };
  let was = along(truth, shown.t[0] - delay, hint);
  for (let i = 1; i < shown.t.length; i++) {
    const q = along(truth, shown.t[i] - delay, hint);
    const a = shown.p[i];
    const b = shown.p[i - 1];
    jumps.push(Math.hypot(a[0] - b[0] - (q[0] - was[0]), a[1] - b[1] - (q[1] - was[1]), a[2] - b[2] - (q[2] - was[2])) * 100);
    was = q;
  }
  const mins = (shown.t.at(-1)! - shown.t[0]) / 60000;
  const hitches = jumps.filter((j) => j > 4).length / mins;
  const snaps = jumps.filter((j) => j > 25).length / mins;
  errs.sort((a, b) => a - b);
  jumps.sort((a, b) => a - b);
  return { delay, rms: Math.sqrt(best) * 100, p99: pct(errs, 0.99), max: errs.at(-1)!, jump99: pct(jumps, 0.99), jumpMax: jumps.at(-1)!, hitches, snaps };
}

// ------------------------------------------------------------------------ one run

async function run(c: NetConditions, seed: number) {
  const rand = rng(seed);
  const time = new Timeline();
  const gen = new WorldGen(realmSeed('bench'));
  const sim = new Sim(gen, new MemoryStore(), 'bench');
  sim.gloam.tick = () => {};
  const bytes = { down: 0, up: 0, downMsgs: 0, upMsgs: 0 };

  const join = async (name: string, count: boolean) => {
    const up = new Lane(c, rand);
    const down = new Lane(c, rand);
    let model: Model;
    const session = sim.connect({
      send: (d) => {
        if (count && time.now > WARMUP) {
          bytes.down += d.length;
          bytes.downMsgs++;
        }
        time.at(down.due(time.now), () => model.recv(d, time.now));
      },
      close: () => {},
    });
    model = new Before(gen, (d) => {
      if (count && time.now > WARMUP) {
        bytes.up += d.length;
        bytes.upMsgs++;
      }
      time.at(up.due(time.now), () => void sim.message(session, d));
    });
    await sim.message(session, JSON.stringify({ t: 'hello', v: PROTOCOL, name, el: 0, look: { c: 0, h: 0 } }));
    return { model, player: session.player! };
  };
  const a = await join('Runner', true);
  const b = await join('Watcher', false);
  sim.teleport(a.player, RING.x, RING.z);
  sim.teleport(b.player, RING.x + 6, RING.z + 6);

  const end = SECS * 1000;
  const tickPhase = rand() * STEP_MS;
  const tick = (k: number) => {
    sim.tick(STEP);
    if (k * STEP_MS < end) time.at(tickPhase + (k + 1) * STEP_MS, () => tick(k + 1));
  };
  time.at(tickPhase + STEP_MS, () => tick(1));

  const script = mover(rand);
  const truth = track();
  const selfShown = track();
  const seen = track();
  a.model.onStep = (t, body) => {
    truth.t.push(t);
    truth.p.push([body.x, body.y, body.z]);
  };
  const frameMs = 1000 / FPS;
  const still: Pad = { mx: 0, mz: 0, jump: false, dodge: false };
  let aAt: V3 = [RING.x, 0, RING.z];
  const loop = (m: Model, phase: number, each: (now: number, d: Drawn) => void, pad: (now: number) => Pad) => {
    let last = phase;
    const f = () => {
      const now = time.now;
      each(now, m.frame(now, Math.min(0.1, (now - last) / 1000), pad(now)));
      last = now;
      if (now < end) time.at(now + frameMs, f);
    };
    time.at(phase, f);
  };
  loop(a.model, rand() * frameMs, (now, d) => {
    aAt = d.self;
    if (now > WARMUP) {
      selfShown.t.push(now);
      selfShown.p.push(d.self);
    }
  }, (now) => (now > 1500 ? script.read(now, aAt) : still));
  loop(b.model, rand() * frameMs, (now, d) => {
    const p = d.others.get(a.model.id);
    if (p && now > WARMUP) {
      seen.t.push(now);
      seen.p.push(p);
    }
  }, () => still);

  time.run(end);

  // From the moment a key goes down: the first frame that shows any movement, and the first that shows 10 cm of it.
  const first: number[] = [];
  const ten: number[] = [];
  for (const t0 of script.starts) {
    if (t0 < WARMUP) continue;
    let i = selfShown.t.findIndex((t) => t >= t0);
    if (i < 1) continue;
    const from = selfShown.p[i - 1];
    let f = NaN;
    for (; i < selfShown.t.length && selfShown.t[i] < t0 + 400; i++) {
      const d = Math.hypot(selfShown.p[i][0] - from[0], selfShown.p[i][2] - from[2]);
      if (Number.isNaN(f) && d > 0.001) f = selfShown.t[i] - t0;
      if (d > 0.1) {
        ten.push(selfShown.t[i] - t0);
        break;
      }
    }
    if (!Number.isNaN(f)) first.push(f);
  }
  // A dodge is a shove of 21 m/s: the first frame drawn at well over running speed.
  const dodge: number[] = [];
  for (const t0 of script.dodges) {
    if (t0 < WARMUP) continue;
    for (let i = Math.max(1, selfShown.t.findIndex((t) => t >= t0)); i < selfShown.t.length && selfShown.t[i] < t0 + 400; i++) {
      const v = Math.hypot(selfShown.p[i][0] - selfShown.p[i - 1][0], selfShown.p[i][2] - selfShown.p[i - 1][2]) / ((selfShown.t[i] - selfShown.t[i - 1]) / 1000);
      if (v > 13) {
        dodge.push(selfShown.t[i] - t0);
        break;
      }
    }
  }
  const mean = (x: number[]) => x.reduce((s, v) => s + v, 0) / x.length;
  first.sort((x, y) => x - y);
  const secs = (end - WARMUP) / 1000;
  return {
    remote: score(truth, seen),
    self: score(truth, selfShown),
    first: { mean: mean(first), p95: pct(first, 0.95), n: first.length },
    ten: mean(ten),
    dodge: mean(dodge),
    down: bytes.down / secs,
    up: bytes.up / secs,
    downMsgs: bytes.downMsgs / secs,
    upMsgs: bytes.upMsgs / secs,
  };
}

const PROFILES: NetConditions[] = process.argv.length > 2
  ? [{ lag: Number(process.argv[2]), jitter: Number(process.argv[3] ?? 0), loss: Number(process.argv[4] ?? 0) }]
  : [{ lag: 0, jitter: 0, loss: 0 }, { lag: 60, jitter: 10, loss: 0 }, { lag: 120, jitter: 30, loss: 2 }, { lag: 200, jitter: 50, loss: 2 }];

const f = (n: number, d = 0) => n.toFixed(d).padStart(6);
console.log(`${FPS} frames a second, ${SECS} s a run, ${4} runs averaged. Distances in cm, times in ms.`);
console.log('lag/jit/loss | others: behind  rms   p99   max  hitch/min snap/min | self: behind  rms   max | key to motion: first  p95  10cm dodge | down B/s  up B/s  msgs/s');
const SEEDS = [7, 21, 303, 4004];
type Result = Awaited<ReturnType<typeof run>>;
/** Mean of every number in a set of results, so one lucky phase does not decide the answer. */
function average(rs: any[]): any {
  if (typeof rs[0] === 'number') return rs.reduce((s, v) => s + v, 0) / rs.length;
  return Object.fromEntries(Object.keys(rs[0]).map((k) => [k, average(rs.map((r) => r[k]))]));
}
for (const c of PROFILES) {
  const all: Result[] = [];
  for (const seed of SEEDS) all.push(await run(c, seed));
  const r: Result = average(all);
  console.log(
    `${String(c.lag).padStart(3)}/${String(c.jitter).padStart(3)}/${String(c.loss).padStart(2)}   |        ${f(r.remote.delay)}${f(r.remote.rms, 1)}${f(r.remote.p99, 1)}${f(r.remote.max, 1)}${f(r.remote.hitches, 0)}   ${f(r.remote.snaps, 1)}    |      ${f(r.self.delay)}${f(r.self.rms, 1)}${f(r.self.max, 1)} |              ${f(r.first.mean, 1)}${f(r.first.p95, 1)}${f(r.ten, 1)}${f(r.dodge, 1)} | ${f(r.down)}  ${f(r.up)}  ${f(r.downMsgs)}/${r.upMsgs.toFixed(0)}`,
  );
}
