// Fills a map room with players over real sockets and measures how it holds up.
//   node scripts/kindling-load.ts             24 players in a fresh room for 45 seconds
//   node scripts/kindling-load.ts 6 30        6 players, 30 seconds
//   SERVER=wss://... ORIGIN=https://your-site node scripts/kindling-load.ts
import { CELLS, KIND_PROTOCOL, readBeat, readFull, type KindServerMsg } from '../shared/kindling.ts';

const count = Number(process.argv[2] ?? 24);
const secs = Number(process.argv[3] ?? 45);
const server = process.env.SERVER ?? 'ws://localhost:8787';
const origin = process.env.ORIGIN;
const room = process.env.ROOM ?? `load-${Date.now().toString(36)}`;
const gaps: number[] = [];
const waits: number[] = [];
const pings: number[] = [];
let bytes = 0;
let errors = 0;
// Connections that ended without a proper goodbye after we hung up ourselves. The room still sees the player go.
let abrupt = 0;
const began = performance.now();
const wrong = (what: string) => {
  errors++;
  console.log(`  ${((performance.now() - began) / 1000).toFixed(1)}s ${what}`);
};
let seated = 0;
let turned = 0;
let taps = 0;

function player(i: number) {
  const ws: WebSocket = new (WebSocket as any)(`${server}/kindling?realm=${room}`, origin ? { headers: { Origin: origin } } : undefined);
  ws.binaryType = 'arraybuffer';
  const owner = new Uint8Array(CELLS);
  let you = 0;
  let last = 0;
  let playing = false;
  let tapped = 0;
  let left = false;
  const send = (m: object) => ws.readyState === 1 && ws.send(JSON.stringify(m));
  ws.onopen = () => send({ t: 'join', v: KIND_PROTOCOL, name: `Load ${i}`, el: i % 5 });
  ws.onerror = (e) => left ? void abrupt++ : wrong(`player ${i} socket error, state ${ws.readyState}: ${(e as ErrorEvent).message || (e as ErrorEvent).error || 'no reason given'}`);
  ws.onclose = (e) => !left && e.code > 1001 && e.code !== 1005 && console.log(`  player ${i} closed with ${e.code} ${e.reason}`);
  ws.onmessage = (e) => {
    if (typeof e.data === 'string') {
      const m = JSON.parse(e.data) as KindServerMsg;
      bytes += e.data.length;
      if (m.t === 'round') {
        if (!you) seated++;
        you = m.you;
        playing = m.phase === 'play';
      } else if (m.t === 'phase') playing = m.phase === 'play';
      else if (m.t === 'full') turned++;
      else if (m.t === 'pong') pings.push(performance.now() - m.n);
      return;
    }
    const d = new Uint8Array(e.data as ArrayBuffer);
    bytes += d.length;
    const now = performance.now();
    if (readFull(d, owner)) return;
    const f = readBeat(d);
    if (!f) return wrong(`player ${i} got an unreadable frame, kind ${d[0]}, ${d.length} bytes`);
    if (last) gaps.push(now - last);
    last = now;
    for (let k = 0; k < f.cells.length; k += 2) {
      owner[f.cells[k]] = f.cells[k + 1];
      if (tapped && f.cells[k + 1] === you) {
        waits.push(now - tapped);
        tapped = 0;
      }
    }
  };
  const t = setInterval(() => {
    send({ t: 'ping', n: performance.now() });
    if (!playing || !you) return;
    for (let k = 0, c = Math.floor(Math.random() * CELLS); k < CELLS; k++, c = (c + 7919) % CELLS)
      if (owner[c] !== you && (owner[c - 1] === you || owner[c + 1] === you || owner[c - 256] === you || owner[c + 256] === you)) {
        send({ t: 'push', c, pct: 25 });
        taps++;
        tapped = performance.now();
        break;
      }
  }, 1500 + Math.random() * 500);
  setTimeout(() => {
    clearInterval(t);
    left = true;
    ws.close();
  }, secs * 1000);
}

for (let i = 0; i < count; i++) setTimeout(() => player(i), i * 25);
setTimeout(() => {
  const q = (a: number[], p: number) => (a.length ? [...a].sort((x, y) => x - y)[Math.floor(a.length * p)].toFixed(0) : '-');
  console.log(`${seated} seated, ${turned} turned away, ${errors} errors, ${taps} taps in ${secs}s, ${abrupt} abrupt goodbyes, room ${room}`);
  console.log(`beats ${(1000 / (gaps.reduce((a, b) => a + b, 0) / gaps.length)).toFixed(2)}/s, gap p50 ${q(gaps, 0.5)} p99 ${q(gaps, 0.99)} ms`);
  console.log(`ping p50 ${q(pings, 0.5)} p99 ${q(pings, 0.99)} ms`);
  console.log(`tap to the first new cell p50 ${q(waits, 0.5)} p90 ${q(waits, 0.9)} ms`);
  console.log(`${(bytes / 1024 / secs / Math.max(1, seated)).toFixed(2)} KB/s down for each player`);
  if (errors || !seated || gaps.length < secs * 8 * seated * 0.8 || (taps > 10 && !waits.length)) {
    console.log('FAILED');
    process.exit(1);
  }
  process.exit(0);
}, secs * 1000 + 1500);
