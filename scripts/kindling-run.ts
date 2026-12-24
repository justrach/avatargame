// Plays rounds of the Kindling with no network and no screen, as fast as it can, and says how they went.
//   node scripts/kindling-run.ts            6 rounds
//   node scripts/kindling-run.ts 20 5       20 rounds, on maps from set 5 (run several sets side by side)
// Five seats are played by scripts, to show whether thinking pays: one never touches anything,
// one spends all it has the moment it can, one holds back for half full, one does that and
// goes for whoever is weakest, and one uses everything the game offers.
import { Kindling, type Guest, type Seat } from '../server/kindling.ts';
import { BEATS, capOf, CELLS, gap, KIND_PROTOCOL, PLAY_S } from '../shared/kindling.ts';

const rounds = Number(process.argv[2] ?? 6);
const set = Number(process.argv[3] ?? 0);
type Plan = (k: Kindling, s: Seat) => void;
const edge = (k: Kindling, s: Seat, to: number) => {
  for (let i = 0, c = Math.floor(Math.random() * CELLS); i < CELLS; i++, c = (c + 7919) % CELLS)
    if (k.owner[c] === to && k.field.ground[c] && (k.owner[c - 1] === s.id || k.owner[c + 1] === s.id || k.owner[c - 256] === s.id || k.owner[c + 256] === s.id)) return c;
  return -1;
};
const next = (k: Kindling, s: Seat, soft: boolean) => {
  if (s.touch[0] > 6) return edge(k, s, 0);
  const all = k.seats.filter((o) => o?.alive && s.touch[o.id] && !k.truced(s.id, o.id));
  const o = soft ? all.sort((a, b) => a.bank / a.land - b.bank / b.land).find((q) => q.bank < s.bank * 1.1) : all[0];
  return o ? edge(k, s, o.id) : -1;
};
const PLANS: Record<string, Plan> = {
  idle: () => {},
  spender: (k, s) => {
    const c = next(k, s, false);
    if (c >= 0) k.push(s, c, 1);
  },
  patient: (k, s) => {
    if (s.bank < capOf(s.land, s.beacons) * 0.5) return;
    const c = next(k, s, false);
    if (c >= 0) k.push(s, c, 0.35);
  },
  thinker: (k, s) => {
    if (s.bank < capOf(s.land, s.beacons) * 0.5) return;
    const c = next(k, s, true);
    if (c >= 0) k.push(s, c, 0.35);
  },
  // Everything the game offers: landmarks early, arts when ready, Hearts when stronger, and pushing back.
  strategist: (k, s) => {
    const full = s.bank / capOf(s.land, s.beacons);
    if (s.art <= k.beat) {
      const foe = k.seats.filter((o) => o?.alive && o.pushes.has(s.id)).sort((a, b) => b.pushes.get(s.id)!.force - a.pushes.get(s.id)!.force)[0];
      if (s.el === 1 ? full < 0.4 : s.el === 3) {
        const m = k.field.marks.filter((m, i) => m.kind !== 'den' && k.markOwner(i) !== s.id).sort((a, b) => gap(a.cell, s.heart) - gap(b.cell, s.heart))[0];
        k.art(s, s.el === 1 || !m ? s.heart : m.cell);
      } else if (foe) k.art(s, s.el === 2 ? edge(k, foe, s.id) : edge(k, s, foe.id));
    }
    const near = k.seats.filter((o) => o?.alive && s.touch[o.id] && !k.truced(s.id, o.id));
    const foe = near.find((o) => (o.pushes.get(s.id)?.force ?? 0) > 25);
    if (foe) return void k.push(s, edge(k, s, foe.id), 0.4);
    if (full < 0.42) return;
    if (s.touch[0] > 6) {
      const m = k.field.marks.filter((m, i) => !k.markOwner(i) && !k.owner[m.cell]).sort((a, b) => gap(a.cell, s.heart) - gap(b.cell, s.heart))[0];
      return void k.push(s, m && gap(m.cell, s.heart) < 45 ? m.cell : edge(k, s, 0), 0.3);
    }
    const soft = near.sort((a, b) => a.bank / a.land - b.bank / b.land)[0];
    if (soft && soft.bank < s.bank) k.push(s, gap(soft.heart, s.heart) < 80 ? soft.heart : edge(k, s, soft.id), 0.45);
    const big = near.sort((a, b) => b.bank - a.bank)[0];
    if (big && big !== soft && big.bank > s.bank) k.offer(s, big.id);
  },
};

const tally: Record<string, number[]> = {};
let slow = 0;
let spent = 0;
let steps = 0;
for (let r = 0; r < rounds; r++) {
  const k = new Kindling('main', 1000 + set * 1000 + r * 77);
  let bytes = 0;
  let top = 0;
  const names = Object.keys(PLANS);
  const guests: Guest[] = names.map((name, i) => {
    const g = k.connect({ send: (d) => { if (i === 0 && typeof d !== 'string') (bytes += d.length), (top = Math.max(top, d.length)); }, close: () => {} });
    k.message(g, JSON.stringify({ t: 'join', v: KIND_PROTOCOL, name, el: (r + i + set) % 5 }));
    return g;
  });
  const line: string[] = [];
  let full = 0;
  let early = '';
  while (k.phase !== 'over') {
    const t0 = performance.now();
    k.step();
    const ms = performance.now() - t0;
    if (ms > slow) slow = ms;
    spent += ms;
    steps++;
    if (k.phase !== 'play') continue;
    const t = (k.beat - k.playFrom) / BEATS;
    if (t % 1.5 < 0.05) guests.forEach((g, i) => g.seat?.alive && PLANS[names[i]](k, g.seat));
    if (!full && k.seats.filter(Boolean).reduce((s, q) => s + q.land, 0) > k.field.land * 0.95) {
      full = t;
      const mean = (k.field.land * 0.95) / 24;
      early = names.map((n, i) => `${n} ${(guests[i].seat!.land / mean).toFixed(1)}`).join(', ');
    }
    if (t && t % 60 === 0) {
      const alive = k.seats.filter((s) => s?.alive).sort((a, b) => b.land - a.land);
      line.push(`${t / 60}m ${alive.length} in, ${((alive[0].land / k.field.land) * 100).toFixed(0)}%`);
    }
  }
  const secs = (k.beat - k.playFrom) / BEATS;
  const rank = k.seats.filter(Boolean).sort((a, b) => b.land - a.land || b.outAt - a.outAt);
  names.forEach((n, i) => (tally[n] ??= []).push(rank.indexOf(guests[i].seat!) + 1));
  console.log(`round ${r + 1}: ${secs.toFixed(0)}s of ${PLAY_S}, land ${k.field.land}, filled at ${full.toFixed(0)}s, ${(bytes / 1024 / secs).toFixed(2)} KB/s (largest frame ${top}) | ${line.join(' | ')} | land when full, 1 being average: ${early} | won by ${rank[0].name} ${((rank[0].land / k.field.land) * 100).toFixed(0)}%`);
}
console.log('\nplaces out of 24:');
for (const [n, p] of Object.entries(tally)) console.log(`  ${n.padEnd(8)} ${p.join(' ')}  average ${(p.reduce((a, b) => a + b) / p.length).toFixed(1)}`);
console.log(`\n${(spent / steps).toFixed(2)} ms a step on average, ${slow.toFixed(1)} ms at worst`);
