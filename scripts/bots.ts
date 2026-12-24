// Sparring partners and a load test in one.
//   npm run bots -- 8                 eight wanderers in the main realm
//   npm run bots -- 8 friends 60      realm "friends", stop after 60 seconds
//   SERVER=wss://... npm run bots     against a deployed server
//   ORIGIN=https://your-site ...      when that server only admits its own site (ALLOWED_ORIGINS)
import { cdAt, packCmd, PROTOCOL, type Snapshot } from '../shared/protocol.ts';
import { CAST_DODGE, CAST_ULT, castOf, MOVES, SLOT_LEVELS } from '../shared/moves.ts';
import { RING } from '../shared/world.ts';

const count = Number(process.argv[2] ?? 4);
const realm = process.argv[3] ?? 'main';
const secs = Number(process.argv[4] ?? 0);
const server = process.env.SERVER ?? 'ws://localhost:8787';
const origin = process.env.ORIGIN;
const NAMES = ['Moss', 'Pike', 'Juno', 'Tansy', 'Oren', 'Fable', 'Wisp', 'Bellamy', 'Sorrel', 'Quince', 'Marlow', 'Teasel'];
const stats = { snaps: 0, bytes: 0, gapMax: 0, gaps: [] as number[], errors: 0, kills: 0 };

function bot(i: number) {
  // Node's WebSocket takes request headers as a second argument; browsers set Origin themselves.
  const ws: WebSocket = new (WebSocket as any)(`${server}/ws?realm=${realm}`, origin ? { headers: { Origin: origin } } : undefined);
  const name = `${NAMES[i % NAMES.length]} ${Math.floor(Math.random() * 900 + 100)}`;
  let seq = 0;
  let el = i % 5;
  let lvl = 1;
  let me: Snapshot | null = null;
  let last = 0;
  let goal = { x: RING.x + (Math.random() - 0.5) * 24, z: RING.z + (Math.random() - 0.5) * 24 };
  let strafe = 1;
  ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL, name, el, look: { c: i % 8, h: i % 4 } }));
  ws.onerror = () => stats.errors++;
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data as string);
    stats.bytes += (e.data as string).length;
    if (m.t === 's') {
      const now = performance.now();
      if (last) {
        stats.gaps.push(now - last);
        stats.gapMax = Math.max(stats.gapMax, now - last);
      }
      last = now;
      stats.snaps++;
      me = m;
    } else if (m.t === 'err') console.log(name, m.m);
    else if (m.t === 'kill' && m.a === name) stats.kills++;
    else if (m.t === 'prog') {
      el = m.p.el;
      lvl = m.p.lvl;
    }
    else if (m.t === 'duelask') setTimeout(() => ws.send(JSON.stringify({ t: 'duel', op: 'yes', id: m.id })), 800);
    else if (m.t === 'invite') setTimeout(() => ws.send(JSON.stringify({ t: 'guild', op: 'join', id: m.id })), 800);
  };
  const t = setInterval(() => {
    if (!me || ws.readyState !== 1) return;
    const [x, y, z] = me.me.b;
    const foes = me.p.filter((p) => !(p[7] & (8 | 512)) && Math.hypot(p[1] - x, p[3] - z) < 34).sort((a, b) => Math.hypot(a[1] - x, a[3] - z) - Math.hypot(b[1] - x, b[3] - z));
    const f = foes[0];
    let mx = goal.x - x;
    let mz = goal.z - z;
    let cast = 0;
    let ay = Math.atan2(mx, mz);
    let ap = 0;
    let ad = 10;
    if (Math.random() < 0.01) strafe = -strafe;
    if (f) {
      const dx = f[1] - x;
      const dz = f[3] - z;
      const d = Math.hypot(dx, dz);
      ay = Math.atan2(dx, dz) + (Math.random() - 0.5) * 0.14;
      ap = Math.atan2(f[2] - y, d);
      ad = d;
      const close = d > 11 ? 1 : d < 5 ? -0.8 : 0;
      mx = (dx / d) * close + (dz / d) * strafe * 0.8;
      mz = (dz / d) * close - (dx / d) * strafe * 0.8;
      if (d < 22 && Math.random() < 0.2) {
        // The fifth and sixth moves open as a bot levels up from its wins, the same as for anyone else.
        const ready = MOVES[el].map((_, s) => s).filter((s) => lvl >= SLOT_LEVELS[s] && me!.me.cd[cdAt(s)] <= 0 && me!.me.fo >= MOVES[el][s].cost);
        if (ready.length) cast = castOf(ready[Math.floor(Math.random() * ready.length)]);
      }
      if (me.me.gl >= 100) cast = CAST_ULT;
      else if (Math.random() < 0.01) cast = CAST_DODGE;
    } else if (Math.hypot(mx, mz) < 3) goal = { x: RING.x + (Math.random() - 0.5) * 26, z: RING.z + (Math.random() - 0.5) * 26 };
    const l = Math.max(1, Math.hypot(mx, mz));
    const c = [0, 1].map((k) => packCmd({ seq: ++seq, mx: mx / l, mz: mz / l, yaw: f ? ay : Math.atan2(mx, mz), btn: Math.random() < 0.02 ? 1 : 0, cast: k ? 0 : cast, ay, ap, ad }));
    ws.send(JSON.stringify({ t: 'i', c }));
  }, 1000 / 15);
  return () => {
    clearInterval(t);
    ws.close();
  };
}

const stops = Array.from({ length: count }, (_, i) => bot(i));
const report = () => {
  const g = stats.gaps.sort((a, b) => a - b);
  console.log(`${count} bots: ${stats.snaps} snapshots, gap median ${g[g.length >> 1]?.toFixed(0)} ms, p99 ${g[Math.floor(g.length * 0.99)]?.toFixed(0)} ms, max ${stats.gapMax.toFixed(0)} ms, ${(stats.bytes / 1024 / count / (secs || 1)).toFixed(1)} KB/s each, ${stats.kills} KOs, ${stats.errors} errors`);
};
if (secs)
  setTimeout(() => {
    report();
    stops.forEach((s) => s());
    setTimeout(() => process.exit(0), 300);
  }, secs * 1000);
else console.log(`${count} bots in "${realm}" on ${server}. Ctrl+C to stop.`);
