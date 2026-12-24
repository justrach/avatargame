import { describe, expect, test } from 'vitest';
import { Ghost, Playout } from '../client/src/interp.ts';
import { Lane } from '../client/src/netsim.ts';
import { Predictor, type PredCmd } from '../client/src/predict.ts';
import { BTN_AIM, newBody, stepBody, STEP, type Body } from '../shared/physics.ts';
import { decodeInput, encodeInput, F_GLIDE, F_GROUND, F_SWIM, quantCmd, SnapView, Writer } from '../shared/protocol.ts';
import { Track } from '../shared/track.ts';
import { realmSeed, RING, WorldGen } from '../shared/world.ts';
import { Client, noMobs, run, world } from './helpers.ts';

const MS = STEP * 1000;
const FRAME = 1000 / 60;

describe('commands on the wire', () => {
  const cmd = (o: object = {}) => ({ seq: 1, mx: 0.5, mz: -0.25, yaw: 1.2345, btn: 1, cast: 0, ay: 0, ap: 0, ad: 0, ...o });

  test('the server reads exactly what the client predicts with', () => {
    const cmds = [cmd(), cmd({ seq: 2, cast: 3, ay: -2.5, ap: 0.4, ad: 17.3 }), cmd({ seq: 3, yaw: 40, cast: 8, ay: 9 })].map((c) => ({ ...c, ...quantCmd(c) }));
    const f = decodeInput(encodeInput(new Writer(8), cmds, 0, 3, 1234, 5678))!;
    expect(f.ct).toBe(1234);
    expect(f.view).toBe(5678);
    expect(f.cmds).toEqual(cmds);
  });

  test('a broken frame is refused, never half read', () => {
    const good = encodeInput(new Writer(64), [cmd({ cast: 2 })], 0, 1, 0, 0);
    for (let n = 0; n < good.length; n++) expect(decodeInput(good.slice(0, n))).toBeNull();
    expect(decodeInput(new Uint8Array([...good, 0]))).toBeNull();
    const many = good.slice();
    many[1] = 200;
    expect(decodeInput(many)).toBeNull();
    // And a live player is not disturbed by one.
    const sim = world();
    const a = new Client(sim);
    return a.join('Moth').then(() => {
      for (const junk of [[], [2], [2, 255], [9, 9, 9], [2, 1, 0]]) sim.binary(a.session, new Uint8Array(junk));
      run(sim, 0.2);
      expect(a.closed).toBe(false);
    });
  });
});

describe('snapshots', () => {
  test('what the reader holds matches the world, through movement, casts and people leaving', async () => {
    const sim = world();
    noMobs(sim);
    const [a, b, c] = [new Client(sim), new Client(sim), new Client(sim)];
    await a.join('Ann', 0);
    await b.join('Bea', 2);
    await c.join('Cid', 4);
    a.put(RING.x, RING.z);
    b.put(RING.x + 5, RING.z);
    c.put(RING.x, RING.z + 6);
    let t = 0;
    run(sim, 3, () => b.input({ mx: 1, yaw: 1.5, cast: t++ % 20 === 0 ? 1 : 0 }, t * MS));
    run(sim, 1);
    const seen = a.view.ents.get(b.p.id)!;
    expect(Math.hypot(seen.x - b.p.b.x, seen.y - b.p.b.y, seen.z - b.p.b.z)).toBeLessThan(0.02);
    expect(seen.el).toBe(2);
    expect(seen.kind).toBe(-1);
    expect(a.view.me.b.slice(0, 3)).toEqual([a.p.b.x, a.p.b.y, a.p.b.z].map((v) => expect.closeTo(v, 2)));
    // Out of sight, then gone for good.
    c.put(RING.x + 900, RING.z);
    run(sim, 0.1);
    expect(a.view.ents.has(c.p.id)).toBe(false);
    const id = b.p.id;
    sim.disconnect(b.session);
    run(sim, 0.1);
    expect(a.view.ents.has(id)).toBe(false);
  });

  test('a quiet world costs almost nothing', async () => {
    const sim = world();
    noMobs(sim);
    const crowd = Array.from({ length: 12 }, () => new Client(sim));
    for (const [i, c] of crowd.entries()) await c.join(`Still ${i}`);
    run(sim, 2);
    const quiet = crowd[0].snaps.slice(-30);
    expect(Math.max(...quiet)).toBeLessThan(24);
  });

  test('coming straight back after a dropped connection carries on where you were', async () => {
    const sim = world();
    noMobs(sim);
    const a = await new Client(sim).join('Ann');
    const token = a.last('welcome').token;
    a.put(RING.x + 3, RING.z);
    a.p.hp = 40;
    sim.disconnect(a.session);
    run(sim, 2);
    const again = await new Client(sim).join('Ann', 0, token);
    expect(Math.hypot(again.p.b.x - RING.x - 3, again.p.b.z - RING.z)).toBeLessThan(1);
    expect(again.p.hp).toBeLessThan(60);
  });
});

describe('a hit is judged by what the attacker saw', () => {
  /** Ember's second move reaches 9 m straight ahead. The target walks out of reach just before it lands. */
  async function swing(viewAge: number) {
    const sim = world();
    noMobs(sim);
    const a = await new Client(sim).join('Ann');
    const b = await new Client(sim).join('Bea', 2);
    a.put(RING.x, RING.z);
    b.put(RING.x, RING.z + 7);
    let t = 0;
    run(sim, 1, () => b.input({ mz: 0 }, t++ * MS));
    const hp = b.p.hp;
    // A quarter of a second of running takes the target past the end of the move.
    run(sim, 0.4, () => b.input({ mz: 1 }, t++ * MS));
    expect(b.p.b.z - RING.z).toBeGreaterThan(9.8);
    a.input({ cast: 2, ay: 0, ap: 0 }, 0, viewAge < 0 ? 0 : Math.round(sim.now * 1000) - viewAge);
    const at = b.p.b.z;
    sim.tick(STEP);
    return { hit: b.p.hp < hp, moved: Math.abs(b.p.b.z - at) };
  }

  test('someone who was in reach on the attacker\'s screen is hit, and is not dragged back', async () => {
    const late = await swing(240);
    expect(late.hit).toBe(true);
    expect(late.moved).toBeLessThan(1);
  });
  test('without that, the same swing misses', async () => {
    expect((await swing(-1)).hit).toBe(false);
  });
  test('claiming to have seen the distant past gains nothing beyond the cap', async () => {
    const sim = world();
    noMobs(sim);
    const a = await new Client(sim).join('Ann');
    const b = await new Client(sim).join('Bea', 2);
    a.put(RING.x, RING.z);
    b.put(RING.x, RING.z + 6);
    let t = 0;
    run(sim, 0.5, () => b.input({}, t++ * MS));
    const hp = b.p.hp;
    run(sim, 1.4, () => b.input({ mz: 1 }, t++ * MS));
    a.input({ cast: 2, ay: 0, ap: 0 }, 0, Math.round(sim.now * 1000) - 1500);
    sim.tick(STEP);
    expect(b.p.hp).toBe(hp);
  });
});

describe('your own character', () => {
  const gen = new WorldGen(realmSeed('test'));
  const mods = { speed: 1, locked: false, tide: false, gale: false };
  const step = (b: Body, c: PredCmd) => stepBody(b, c, mods, gen, [], STEP);
  const flags = (b: Body) => (b.ground ? F_GROUND : 0) | (b.glide ? F_GLIDE : 0) | (b.swim ? F_SWIM : 0);
  const start = () => newBody(RING.x, gen.groundAt(RING.x, RING.z), RING.z);
  const drive = (p: Predictor, seq: number, mx: number, mz: number) => {
    const c = p.next();
    Object.assign(c, { seq, mx, mz, yaw: 0, btn: 0, cast: 0, ay: 0, ap: 0, ad: 0, kick: false });
    p.commit(c, true);
    return { ...c };
  };
  const answer = (p: Predictor, ack: number, b: Body) =>
    p.server(ack, b.x, b.y, b.z, b.vx, b.vy, b.vz, !!(flags(b) & F_GROUND), !!(flags(b) & F_GLIDE), !!(flags(b) & F_SWIM), false);

  test('a key press moves the picture on the next frame', () => {
    const p = new Predictor(step, start());
    const want = { seq: 0, mx: 1, mz: 0, yaw: 0, btn: 0, cast: 0, ay: 0, ap: 0, ad: 0, kick: false };
    p.frame(0.1, 1 / 60, null);
    const x = p.x;
    p.frame(0.5, 1 / 60, want);
    expect(p.x).toBeGreaterThan(x + 0.01);
  });

  test('nothing moves when the server agrees', () => {
    const p = new Predictor(step, start());
    const truth = start();
    for (let i = 1; i <= 40; i++) {
      const c = drive(p, i, 1, 0.3);
      step(truth, c);
      answer(p, i, truth);
      expect(p.miss).toBe(0);
    }
    expect(p.waiting).toBe(0);
  });

  test('a disagreement is replayed and then melts, without a jump on screen', () => {
    const p = new Predictor(step, start());
    const truth = start();
    const sent: PredCmd[] = [];
    for (let i = 1; i <= 10; i++) sent.push(drive(p, i, 1, 0));
    p.frame(0, 1 / 60, null);
    const before = p.x;
    // The server knocked us sideways at command 4; six more are still on their way to it.
    for (const c of sent.slice(0, 4)) step(truth, c);
    truth.z += 1.5;
    answer(p, 4, truth);
    expect(p.waiting).toBe(6);
    for (const c of sent.slice(4)) step(truth, c);
    expect(p.body.x).toBeCloseTo(truth.x, 5);
    expect(p.body.z).toBeCloseTo(truth.z, 5);
    p.frame(0, 1 / 240, null);
    expect(Math.abs(p.x - before)).toBeLessThan(0.1);
    expect(Math.abs(p.z - truth.z)).toBeGreaterThan(1);
    for (let i = 0; i < 60; i++) p.frame(0, 1 / 60, null);
    expect(Math.abs(p.z - truth.z)).toBeLessThan(0.02);
  });

  test('a teleport is shown at once', () => {
    const p = new Predictor(step, start());
    drive(p, 1, 0, 0);
    p.frame(0, 1 / 60, null);
    const far = newBody(0, gen.groundAt(0, 14), 14);
    answer(p, 1, far);
    p.frame(0, 1 / 60, null);
    expect(Math.hypot(p.x - far.x, p.z - far.z)).toBeLessThan(0.01);
  });

  test.each([60, 120, 240])('at %i frames a second the same keys end in the same place', (fps) => {
    const p = new Predictor(step, start());
    let acc = 0;
    let seq = 0;
    for (let i = 0; i < fps; i++) {
      acc += 1 / fps;
      while (acc >= STEP - 1e-9) {
        acc -= STEP;
        drive(p, ++seq, 1, 0);
      }
      p.frame(Math.max(0, acc) / STEP, 1 / fps, null);
    }
    expect(seq).toBe(30);
    expect(p.body.x - RING.x).toBeCloseTo(8, 0);
  });
});

describe('everyone else', () => {
  /** A runner at 8 m/s, reported every tick over a link; returns what is drawn, frame by frame. */
  function watch(cond: { lag: number; jitter: number; loss: number }, secs = 12) {
    let seed = 7;
    const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
    const lane = new Lane(cond, rand);
    const mail = Array.from({ length: Math.round((secs * 1000) / MS) }, (_, i) => ({ stamp: 5000 + i * MS, at: lane.due(i * MS) }));
    const play = new Playout();
    const g = new Ghost(0, 0, 0, 0);
    const xs: number[] = [];
    let known = 0;
    for (let now = 0; now < secs * 1000 - 500; now += FRAME) {
      while (mail.length && mail[0].at <= now) {
        const m = mail.shift()!;
        const prev = known || m.stamp - MS;
        play.arrive(m.stamp, prev, m.at);
        g.push(m.stamp, ((m.stamp - 5000) / 1000) * 8, 0, 0, 0, prev);
        known = m.stamp;
      }
      if (!known) continue;
      g.draw(play.frame(now, FRAME), FRAME / 1000, known);
      if (now > 3000) xs.push(g.x);
    }
    return { play, steps: xs.slice(1).map((x, i) => x - xs[i]) };
  }
  const even = (8 * FRAME) / 1000;

  test('on a clean line they are drawn close to the present, and evenly', () => {
    const { play, steps } = watch({ lag: 0, jitter: 0, loss: 0 });
    expect(play.delay).toBeLessThan(60);
    for (const s of steps) expect(Math.abs(s - even)).toBeLessThan(even * 0.15);
  });
  test('a jittery line buys itself more room and stays even', () => {
    const { play, steps } = watch({ lag: 120, jitter: 40, loss: 0 });
    expect(play.delay).toBeGreaterThan(50);
    expect(play.delay).toBeLessThan(130);
    for (const s of steps) expect(Math.abs(s - even)).toBeLessThan(even * 0.5);
  });
  test('lost packets never send anyone backwards', () => {
    for (const s of watch({ lag: 120, jitter: 30, loss: 2 }, 30).steps) expect(s).toBeGreaterThan(-0.02);
  });

  test('standing still and then running is not read as a slow slide', () => {
    const t = new Track();
    const out = [0, 0, 0, 0];
    t.push(0, 0, 0, 0, 0);
    t.push(1000, 1, 0, 0, 0, 1000 - MS);
    t.at(900, out);
    expect(out[0]).toBe(0);
  });
  test('turning past half a circle goes the short way round', () => {
    const t = new Track();
    const out = [0, 0, 0, 0];
    t.push(0, 0, 0, 0, 3.0);
    t.push(100, 0, 0, 0, -3.0);
    t.at(50, out);
    expect(Math.abs(Math.cos(out[3]) + 1)).toBeLessThan(0.02);
  });
  test('a teleport is not smeared across the map', () => {
    const g = new Ghost(0, 0, 0, 0);
    g.push(0, 0, 0, 0, 0, -Infinity);
    g.push(MS, 200, 0, 0, 0, 0);
    g.draw(MS * 0.5, 1 / 60, MS);
    expect(g.x === 0 || g.x === 200).toBe(true);
  });
});

test('a snapshot reader refuses rubbish', () => {
  const v = new SnapView();
  for (const junk of [[], [1], [7, 1, 2], [1, 0, 5, 0, 1, 0, 3, 2]]) expect(v.read(new Uint8Array(junk))).toBe(false);
});

test('a held beam can be steered over the wire, and is only that wide', () => {
  const c = { seq: 1, mx: 0, mz: 0, yaw: 0.5, btn: BTN_AIM, cast: 0, ay: 0.5, ap: -0.3, ad: 12 };
  const steered = decodeInput(encodeInput(new Writer(64), [c], 0, 1, 0, 0))!;
  expect(steered.cmds[0]).toEqual(quantCmd(c));
  expect(steered.cmds[0].ap).toBeCloseTo(-0.3, 3);
  const walking = encodeInput(new Writer(64), [{ ...c, btn: 0 }], 0, 1, 0, 0);
  expect(walking.length).toBe(encodeInput(new Writer(64), [c], 0, 1, 0, 0).length - 6);
});
