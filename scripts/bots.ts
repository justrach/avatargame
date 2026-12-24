// Sparring partners and a load test in one.
//   npm run bots -- 8                 eight wanderers in the main realm
//   npm run bots -- 8 friends 60      realm "friends", stop after 60 seconds
//   SERVER=wss://... npm run bots     against a deployed server
//   ORIGIN=https://your-site ...      when that server only admits its own site (ALLOWED_ORIGINS)
import net from 'node:net';
import { cdAt, encodeInput, F_DEAD, F_SAFE, PROTOCOL, SnapView, Writer } from '../shared/protocol.ts';
import type { Cmd } from '../shared/physics.ts';
import { CAST_DODGE, CAST_ULT, castOf, MOVES, SLOT_LEVELS } from '../shared/moves.ts';
import { RING } from '../shared/world.ts';

const count = Number(process.argv[2] ?? 4);
const realm = process.argv[3] ?? 'main';
const secs = Number(process.argv[4] ?? 0);
//   WIRE=1 ...                        also count real bytes on the wire (after compression); ws:// only
let server = process.env.SERVER ?? 'ws://localhost:8787';
const origin = process.env.ORIGIN;
const wire = { up: 0, down: 0 };
if (process.env.WIRE) {
  // A plain TCP relay in front of the server, so what we count is what the network carries.
  const to = new URL(server.replace(/^ws/, 'http'));
  const relay = net.createServer((c) => {
    const s = net.connect(Number(to.port || 80), to.hostname);
    c.on('data', (d) => (wire.up += d.length)).pipe(s);
    s.on('data', (d) => (wire.down += d.length)).pipe(c);
    for (const x of [c, s]) x.on('error', () => (c.destroy(), s.destroy()));
  });
  await new Promise<void>((r) => relay.listen(0, '127.0.0.1', r));
  relay.unref();
  server = `ws://127.0.0.1:${(relay.address() as net.AddressInfo).port}`;
}
const NAMES = ['Moss', 'Pike', 'Juno', 'Tansy', 'Oren', 'Fable', 'Wisp', 'Bellamy', 'Sorrel', 'Quince', 'Marlow', 'Teasel'];
const stats = { snaps: 0, bytes: 0, sent: 0, gapMax: 0, gaps: [] as number[], steps: [] as number[], errors: 0, kills: 0 };

function bot(i: number) {
  // Node's WebSocket takes request headers as a second argument; browsers set Origin themselves.
  const ws: WebSocket = new (WebSocket as any)(`${server}/ws?realm=${realm}`, origin ? { headers: { Origin: origin } } : undefined);
  const name = `${NAMES[i % NAMES.length]} ${Math.floor(Math.random() * 900 + 100)}`;
  ws.binaryType = 'arraybuffer';
  let seq = 0;
  let el = i % 5;
  let lvl = 1;
  // Bots speak the same binary protocol as the game: one command a step up, one snapshot a tick down.
  const view = new SnapView();
  const out = new Writer(64);
  const cmds: Cmd[] = [];
  let last = 0;
  let goal = { x: RING.x + (Math.random() - 0.5) * 24, z: RING.z + (Math.random() - 0.5) * 24 };
  let strafe = 1;
  ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL, name, el, look: { c: i % 8, h: i % 4 } }));
  ws.onerror = () => stats.errors++;
  ws.onmessage = (e) => {
    if (typeof e.data !== 'string') {
      const d = new Uint8Array(e.data as ArrayBuffer);
      stats.bytes += d.length;
      if (!view.read(d)) return void stats.errors++;
      const now = performance.now();
      if (last) {
        stats.gaps.push(now - last);
        stats.gapMax = Math.max(stats.gapMax, now - last);
      }
      last = now;
      stats.snaps++;
      // Server clock between snapshots: how evenly the world itself is ticking.
      if (!view.key) stats.steps.push(view.time - view.prev);
      return;
    }
    const m = JSON.parse(e.data);
    stats.bytes += e.data.length;
    if (m.t === 'err') console.log(name, m.m);
    else if (m.t === 'kill' && m.a === name) stats.kills++;
    else if (m.t === 'prog') {
      el = m.p.el;
      lvl = m.p.lvl;
    }
    else if (m.t === 'duelask') setTimeout(() => ws.send(JSON.stringify({ t: 'duel', op: 'yes', id: m.id })), 800);
    else if (m.t === 'invite') setTimeout(() => ws.send(JSON.stringify({ t: 'guild', op: 'join', id: m.id })), 800);
  };
  const t = setInterval(() => {
    if (!view.count || ws.readyState !== 1) return;
    const me = view.me;
    const [x, y, z] = me.b;
    let f = null;
    let near = 34;
    for (const e of view.ents.values()) {
      const d = Math.hypot(e.x - x, e.z - z);
      if (e.kind >= 0 || e.flags & (F_DEAD | F_SAFE) || d >= near) continue;
      near = d;
      f = e;
    }
    let mx = goal.x - x;
    let mz = goal.z - z;
    let cast = 0;
    let ay = Math.atan2(mx, mz);
    let ap = 0;
    let ad = 10;
    if (Math.random() < 0.01) strafe = -strafe;
    if (f) {
      const dx = f.x - x;
      const dz = f.z - z;
      const d = Math.hypot(dx, dz);
      ay = Math.atan2(dx, dz) + (Math.random() - 0.5) * 0.14;
      ap = Math.atan2(f.y - y, d);
      ad = d;
      const close = d > 11 ? 1 : d < 5 ? -0.8 : 0;
      mx = (dx / d) * close + (dz / d) * strafe * 0.8;
      mz = (dz / d) * close - (dx / d) * strafe * 0.8;
      if (d < 22 && Math.random() < 0.1) {
        // The fifth and sixth moves open as a bot levels up from its wins, the same as for anyone else.
        const ready = MOVES[el].map((_, s) => s).filter((s) => lvl >= SLOT_LEVELS[s] && me.cd[cdAt(s)] <= 0 && me.fo >= MOVES[el][s].cost);
        if (ready.length) cast = castOf(ready[Math.floor(Math.random() * ready.length)]);
      }
      if (me.gl >= 100) cast = CAST_ULT;
      else if (Math.random() < 0.005) cast = CAST_DODGE;
    } else if (Math.hypot(mx, mz) < 3) goal = { x: RING.x + (Math.random() - 0.5) * 26, z: RING.z + (Math.random() - 0.5) * 26 };
    const l = Math.max(1, Math.hypot(mx, mz));
    cmds[0] = { seq: ++seq, mx: mx / l, mz: mz / l, yaw: f ? ay : Math.atan2(mx, mz), btn: Math.random() < 0.01 ? 1 : 0, cast, ay, ap, ad };
    // They aim at the newest position they have, so that is the moment the server should judge the cast against.
    const frame = encodeInput(out, cmds, 0, 1, Math.round(performance.now()), view.time);
    stats.sent += frame.length;
    ws.send(frame);
  }, 1000 / 30);
  return {
    /** Whether the server has ever acted on a command from this bot. */
    heard: () => view.me.a > 0,
    stop() {
      clearInterval(t);
      ws.close();
    },
  };
}

const bots = Array.from({ length: count }, (_, i) => bot(i));
const report = () => {
  const g = stats.gaps.sort((a, b) => a - b);
  const per = (n: number) => (n / 1024 / count / (secs || 1)).toFixed(2);
  const st = stats.steps.sort((a, b) => a - b);
  console.log(`server time between snapshots: median ${st[st.length >> 1]} ms, p99 ${st[Math.floor(st.length * 0.99)]} ms, max ${st.at(-1)} ms`);
  console.log(`${count} bots: ${stats.snaps} snapshots (${(stats.snaps / count / (secs || 1)).toFixed(1)}/s each), gap median ${g[g.length >> 1]?.toFixed(0)} ms, p99 ${g[Math.floor(g.length * 0.99)]?.toFixed(0)} ms, max ${stats.gapMax.toFixed(0)} ms, ${stats.kills} KOs, ${stats.errors} errors`);
  console.log(`payload per bot: ${per(stats.bytes)} KB/s down, ${per(stats.sent)} KB/s up${process.env.WIRE ? `; on the wire: ${per(wire.down)} KB/s down, ${per(wire.up)} KB/s up` : ''}`);
};
if (secs)
  setTimeout(() => {
    report();
    const deaf = bots.filter((b) => !b.heard()).length;
    if (deaf) console.log(`FAILED: the server never acted on input from ${deaf} of ${count} bots`);
    bots.forEach((b) => b.stop());
    setTimeout(() => process.exit(deaf ? 1 : 0), 300);
  }, secs * 1000);
else console.log(`${count} bots in "${realm}" on ${server}. Ctrl+C to stop.`);
