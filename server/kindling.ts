import { EMBER, GALE, STONE, TIDE, VOLT } from '../shared/moves.ts';
import {
  ART_FROM_S, ART_REACH, ART_S, ARTS, BEATS, beside, buildField, capOf, CELLS, cellX, cellY, encodeBeat, encodeFull, floodAnchored, G_FORD, G_MIRE,
  gap, GOAL, grain, GROUND, growth, KIND_PROTOCOL, LAST_S, N, OVER_S, PICK_S, PLAY_S, RAMPART_S, roundFrom, SEATS, SPARK_S, START_GAP, START_GLOW,
  START_R, STUN_S, TRUCE_S, type Field, type KindClientMsg, type KindServerMsg, type Phase, type PushView, type Ring, type SeatView, type Standing,
} from '../shared/kindling.ts';
import { rng } from '../shared/noise.ts';
import { NAME_RE, Writer } from '../shared/protocol.ts';
import { Kindler } from './kindlers.ts';
import type { Conn } from './sim.ts';

// The Kindling's rules. One instance is one room, playing round after round for as long
// as anyone is watching. It runs in a Durable Object, and just as well inside a browser tab.

export interface Guest {
  conn: Conn;
  seat: Seat | null;
  /** has said hello, so gets told what happens */
  in: boolean;
  /** kept so they can take a seat again next round */
  name: string;
  el: number;
  key: string;
  ip: string;
}

/** Light on its way from one owner's border into another's ground. */
export interface Push {
  to: number;
  force: number;
  /** where it is headed, or -1 for every way at once */
  aim: number;
  /** cells about to be tried, by the beat they come due, in a ring */
  due: number[][];
  waiting: number;
  /** the whole of it was sent by light creeping on its own */
  idle: boolean;
}

export interface Seat extends SeatView {
  guest: Guest | null;
  /** plays this seat whenever nobody does */
  mind: Kindler;
  land: number;
  bank: number;
  best: number;
  auto: boolean;
  pushes: Map<number, Push>;
  /** beat the art is ready */
  art: number;
  stunned: number;
  /** elements whose gift they have, one bit each */
  gifts: number;
  beacons: number;
  /** how many cells of border they share with each other seat; 0 is free ground */
  touch: Uint16Array;
  asked: Set<number>;
  /** a person who dropped out may come back to this seat with this key */
  key: string;
  keyUntil: number;
  outAt: number;
}

const RING = 64;
const DEN_R = 4;
const BURST_R = 6;
const BURST_S = 28;
const DEN_BOUNTY = 140;
const NEVER = 1e9;
/** Bots gather glow this much as fast as people, so someone new can beat most of them. */
const BOT_GLOW = 0.9;
const NAME_A = ['Moss', 'Pike', 'Tansy', 'Oren', 'Sorrel', 'Quince', 'Marlow', 'Teasel', 'Burdock', 'Nettle', 'Hob', 'Linnet', 'Rook', 'Sedge', 'Tarn', 'Vetch', 'Yarrow', 'Alder', 'Clover', 'Dunnock', 'Flint', 'Gorse', 'Hazel', 'Kestrel', 'Larkin', 'Mallow', 'Newt', 'Osric', 'Plover', 'Reed', 'Stoat', 'Thrift', 'Umber', 'Wicket', 'Bramble', 'Cobb'];

export class Kindling {
  readonly realm: string;
  guests = new Set<Guest>();
  /** index is the seat's id; 0 is nobody */
  seats: Seat[] = [];
  owner = new Uint8Array(CELLS);
  field!: Field;
  round = 0;
  phase: Phase = 'pick';
  beat = 0;
  /** beat this phase ends */
  ends = 0;
  playFrom = 0;
  rings: Ring[] = [];
  truces = new Map<number, number>();
  /** seconds each cut-off cell has been going out */
  private fading = new Uint8Array(CELLS);
  /** index into field.marks plus one, or 0 */
  private markAt = new Uint8Array(CELLS);
  private markBy: number[] = [];
  private grains = new Float32Array(CELLS);
  /** how much harder ground is to light near an untaken den */
  private gloom = new Uint8Array(CELLS);
  private changed = new Set<number>();
  private seen = new Uint8Array(CELLS);
  private stack = new Int32Array(CELLS);
  private out = new Writer(4096);
  private rand: () => number;
  private count: number;

  constructor(realm: string, seed: number) {
    this.realm = realm;
    this.count = seed;
    this.rand = rng(seed);
    this.begin();
  }

  // ------------------------------------------------------------- talking

  private tell(g: Guest, m: KindServerMsg) {
    try {
      g.conn.send(JSON.stringify(m));
    } catch {
      // Already gone. Its close event tidies up.
    }
  }
  private all(m: KindServerMsg) {
    const d = JSON.stringify(m);
    for (const g of this.guests) if (g.in) this.raw(g, d);
  }
  private raw(g: Guest, d: string | Uint8Array<ArrayBuffer>) {
    try {
      g.conn.send(d);
    } catch {
      // As above.
    }
  }

  connect(conn: Conn, ip = ''): Guest {
    const g: Guest = { conn, seat: null, in: false, name: '', el: 0, key: '', ip: ip.trim().toLowerCase() };
    this.guests.add(g);
    return g;
  }

  /** Shows g everything without giving them a seat. */
  watch(g: Guest) {
    g.in = true;
    this.greet(g);
  }

  disconnect(g: Guest) {
    this.guests.delete(g);
    const s = g.seat;
    if (!s) return;
    g.seat = null;
    // A bot minds the light for them. Anyone who comes back soon gets it back.
    s.guest = null;
    s.bot = true;
    s.keyUntil = this.beat + 45 * BEATS;
    s.mind.wake(this.beat);
    this.all({ t: 'seat', seat: this.seatView(s) });
  }

  message(g: Guest, raw: string) {
    let m: KindClientMsg;
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    if (!m || typeof m !== 'object') return;
    if (m.t === 'ping') return this.tell(g, { t: 'pong', n: Number(m.n) || 0 });
    if (m.t === 'join') return this.join(g, m);
    if (!g.in) return;
    if (m.t === 'back') return this.back(g);
    const s = g.seat;
    if (!s?.alive) return;
    const cell = 'c' in m ? Number(m.c) : 0;
    if (!Number.isInteger(cell) || cell < 0 || cell >= CELLS) return;
    const why =
      m.t === 'place' ? this.place(s, cell)
      : m.t === 'push' ? this.push(s, cell, Math.min(100, Math.max(1, Number(m.pct) || 0)) / 100)
      : m.t === 'art' ? this.art(s, cell)
      : m.t === 'truce' ? this.offer(s, Number(m.to))
      : m.t === 'auto' ? ((s.auto = Boolean(m.on)), '')
      : '';
    if (why) this.tell(g, { t: 'no', m: why });
  }

  private join(g: Guest, m: Extract<KindClientMsg, { t: 'join' }>) {
    if (g.in) return;
    if (m.v !== KIND_PROTOCOL) return this.tell(g, { t: 'old' });
    const name = String(m.name ?? '').normalize('NFC').trim().replace(/\s+/g, ' ');
    if (!NAME_RE.test(name)) return this.tell(g, { t: 'no', m: 'Names are 2 to 16 letters, numbers, spaces or dashes.' });
    const key = typeof m.key === 'string' && /^[\w-]{16,64}$/.test(m.key) ? m.key : '';
    g.name = name;
    g.el = Math.min(4, Math.max(0, Number(m.el) | 0));
    g.key = key || randomKey();
    // Same key twice is the same person: a dropped connection we have not noticed yet, or a second tab.
    let seat = key ? this.seats.find((s) => s && s.key === key && (s.guest || this.beat < s.keyUntil)) : undefined;
    if (seat?.guest) {
      const old = seat.guest;
      seat.guest = null;
      old.seat = null;
      this.guests.delete(old);
      old.conn.close(4001, 'replaced');
    }
    if (g.ip && this.seats.some((s) => s?.guest && s.guest !== g && s.guest.ip === g.ip)) {
      this.tell(g, { t: 'no', m: 'Only one player per IP address can play at a time.' });
      g.conn.close(4002, 'ip-in-use');
      return;
    }
    seat ??= this.vacancy();
    if (!seat) return this.tell(g, { t: 'full' });
    this.sit(g, seat);
    this.greet(g);
  }

  /** A bot's seat for someone to take: a good one, but not one of the leaders'. */
  private vacancy(): Seat | undefined {
    const free = this.seats.filter((s) => s && !s.guest && !(s.key && this.beat < s.keyUntil));
    if (this.phase !== 'play') return free[0];
    const alive = free.filter((s) => s.alive).sort((a, b) => b.land - a.land);
    return alive[Math.min(alive.length - 1, Math.floor(alive.length * 0.2))] ?? free[0];
  }

  private sit(g: Guest, s: Seat) {
    s.guest = g;
    s.key = g.key;
    s.bot = false;
    s.name = g.name;
    if (s.el !== g.el) {
      s.el = g.el;
      this.reckon();
    }
    s.auto = true;
    g.seat = s;
    g.in = true;
    this.all({ t: 'seat', seat: this.seatView(s) });
  }

  private back(g: Guest) {
    if (this.phase !== 'play' || g.seat?.alive) return;
    const free = this.seats.filter((s) => s?.alive && !s.guest && !(s.key && this.beat < s.keyUntil)).sort((a, b) => a.land - b.land);
    const s = free[Math.floor(free.length / 3)];
    if (!s) return this.tell(g, { t: 'no', m: 'Nobody left to take over from. The next round starts soon.' });
    if (g.seat) {
      g.seat.guest = null;
      g.seat.key = '';
    }
    this.sit(g, s);
    this.greet(g);
  }

  private seatView = (s: Seat): SeatView => ({ id: s.id, name: s.name, el: s.el, bot: s.bot, heart: s.heart, alive: s.alive });

  /** Everything needed to draw the room from nothing. */
  private greet(g: Guest) {
    const s = g.seat;
    this.tell(g, {
      t: 'round', realm: this.realm, round: this.round, phase: this.phase, beat: this.beat, ends: this.ends,
      you: s?.id ?? 0, key: g.key, seats: this.seats.filter(Boolean).map(this.seatView), rings: this.rings,
      truces: [...this.truces].map(([k, until]) => [k >> 8, k & 255, until]), art: s?.art ?? NEVER, auto: s?.auto ?? true,
    });
    this.raw(g, encodeFull(this.out, this.owner));
  }

  // -------------------------------------------------------------- rounds

  private begin() {
    this.round = roundFrom(this.count++);
    this.field = buildField(this.realm, this.round);
    this.owner.fill(0);
    this.fading.fill(0);
    this.markAt.fill(0);
    this.gloom.fill(0);
    this.changed.clear();
    this.rings = [];
    this.truces.clear();
    this.markBy = this.field.marks.map(() => 0);
    this.field.marks.forEach((m, i) => {
      this.markAt[m.cell] = i + 1;
      if (m.kind === 'den') this.disc(m.cell, DEN_R, (c) => (this.gloom[c] = 1));
    });
    for (let c = 0; c < CELLS; c++) this.grains[c] = grain(this.round, c);

    const people = [...this.guests].filter((g) => g.in && g.name);
    const names = [...NAME_A].sort(() => this.rand() - 0.5);
    this.seats = [];
    const spots: number[] = [];
    for (let id = 1; id <= SEATS; id++) {
      const g = people[id - 1] ?? null;
      const heart = this.spot(spots);
      spots.push(heart);
      const s: Seat = {
        id, name: g?.name ?? names[id % names.length], el: g?.el ?? Math.floor(this.rand() * 5), bot: !g, heart, alive: true,
        guest: g, mind: new Kindler(this.rand), land: 0, bank: START_GLOW, best: 0, auto: true, pushes: new Map(), art: 0, stunned: 0,
        gifts: 0, beacons: 0, touch: new Uint16Array(SEATS + 1), asked: new Set(), key: g?.key ?? '', keyUntil: 0, outAt: 0,
      };
      if (g) g.seat = s;
      this.seats[id] = s;
    }
    this.enter('pick', PICK_S);
    for (const g of this.guests) if (g.in) this.greet(g);
  }

  /** Open ground, away from dens, and as far from everyone else as a handful of guesses can find. */
  private spot(taken: number[]): number {
    let best = -1;
    let score = -1;
    for (let k = 0; k < 90; k++) {
      const c = Math.floor(this.rand() * CELLS);
      if (!this.startable(c)) continue;
      const d = taken.reduce((m, t) => Math.min(m, gap(c, t)), 60) + this.rand() * 6;
      if (d > score) {
        score = d;
        best = c;
      }
      if (k > 24 && score > START_GAP * 1.6) break;
    }
    return best;
  }

  private startable(c: number): boolean {
    const x = cellX(c);
    const y = cellY(c);
    if (x < START_R || y < START_R || x >= N - START_R || y >= N - START_R || this.gloom[c]) return false;
    let ok = true;
    this.disc(c, START_R, (k) => {
      const g = this.field.ground[k];
      if (!g || g === G_FORD) ok = false;
    });
    return ok;
  }

  private enter(phase: Phase, secs: number) {
    this.phase = phase;
    this.ends = this.beat + secs * BEATS;
  }

  private place(s: Seat, c: number): string {
    if (this.phase !== 'pick') return '';
    // Taps land near enough to good ground more often than on it.
    let spot = -1;
    for (let r = 0; r <= 5 && spot < 0; r++) this.disc(c, r, (k) => spot < 0 && this.startable(k) && (spot = k));
    if (spot < 0) return 'Pick open ground, away from water and dens.';
    for (const o of this.seats) {
      if (!o || o === s || gap(o.heart, spot) >= START_GAP) continue;
      if (o.guest) return `Too close to ${o.name}.`;
      // Bots make way.
      o.heart = this.spot([spot, ...this.seats.filter((q) => q && q !== o).map((q) => q.heart)]);
      this.all({ t: 'heart', id: o.id, by: 0, cell: o.heart });
    }
    s.heart = spot;
    this.all({ t: 'heart', id: s.id, by: 0, cell: spot });
    return '';
  }

  private light() {
    for (const s of this.seats) {
      if (!s) continue;
      this.disc(s.heart, START_R, (c) => !this.owner[c] && this.give(c, s.id));
      s.art = this.beat + ART_FROM_S * BEATS;
      if (s.guest) this.tell(s.guest, { t: 'ready', art: s.art });
    }
    this.playFrom = this.beat;
    this.enter('play', PLAY_S);
    this.reckon();
    this.survey();
    this.all({ t: 'phase', phase: 'play', ends: this.ends });
  }

  private finish() {
    const list: Standing[] = this.seats.filter(Boolean)
      .sort((a, b) => b.land - a.land || b.outAt - a.outAt || b.best - a.best)
      .map((s) => ({ id: s.id, name: s.name, bot: s.bot, share: s.land / this.field.land, best: s.best / this.field.land }));
    this.enter('over', OVER_S);
    this.all({ t: 'over', list, ends: this.ends });
  }

  // ---------------------------------------------------------- one step

  step() {
    this.beat++;
    if (this.phase === 'play') this.play();
    // Said after the beat that caused it, so the board is right when the news arrives.
    if (this.phase === 'pick' && this.beat >= this.ends) this.light();
    else if (this.phase === 'over' && this.beat >= this.ends) return this.begin();
    const stats = this.beat % 5 === 0 && this.phase !== 'pick' ? this.seats.filter((s) => s?.alive).map((s) => [s.id, s.land, s.bank] as [number, number, number]) : null;
    const pushes: PushView[] = [];
    if (stats) for (const s of this.seats) if (s) for (const p of s.pushes.values()) if (p.to) pushes.push({ by: s.id, to: p.to, force: p.force });
    const d = encodeBeat(this.out, this.beat, this.changed, this.owner, stats, pushes);
    this.changed.clear();
    for (const g of this.guests) if (g.in) this.raw(g, d);
  }

  private play() {
    const t = this.beat - this.playFrom;
    for (const s of this.seats) if (s?.alive) s.bank = Math.max(0, s.bank + (growth(s.land, s.bank, s.beacons, this.has(s, VOLT)) * (s.bot ? BOT_GLOW : 1)) / BEATS);
    // Whoever goes first has a small edge, so take turns.
    for (let i = 0; i < SEATS; i++) {
      const s = this.seats[1 + ((i + this.beat) % SEATS)];
      for (const p of [...s.pushes.values()]) this.advance(s, p);
    }
    if (t % BEATS === 0) this.everySecond(t / BEATS);
    for (const s of this.seats) {
      if (!s?.alive) continue;
      if (!s.guest) s.mind.think(this, s);
      if (s.auto && (this.beat + s.id) % 8 === 0) this.creep(s);
    }
    const alive = this.seats.filter((s) => s?.alive);
    if (this.beat >= this.ends || alive.length < 2 || alive.some((s) => s.land >= this.field.land * GOAL)) this.finish();
  }

  private everySecond(secs: number) {
    if (this.ends - this.beat <= LAST_S * BEATS && this.truces.size) {
      for (const k of this.truces.keys()) this.all({ t: 'truce', a: k >> 8, b: k & 255, until: 0 });
      this.truces.clear();
    }
    for (const [k, until] of this.truces) if (this.beat >= until) this.truces.delete(k);
    this.rings = this.rings.filter((r) => r.until > this.beat);

    if (secs > 45 && secs % BURST_S === 0)
      this.field.marks.forEach((m, i) => {
        if (m.kind !== 'den' || this.markBy[i]) return;
        let hit = false;
        this.disc(m.cell, BURST_R, (c) => {
          if (!this.owner[c] || this.isHeart(c)) return;
          this.douse(c);
          hit = true;
        });
        if (hit) this.all({ t: 'burst', i });
      });

    // Light that can no longer be traced back to an anchor goes out, a few cells at a time.
    floodAnchored(this.owner, this.anchors(), this.seen, this.stack);
    for (let c = 0; c < CELLS; c++) {
      if (!this.owner[c] || this.seen[c]) this.fading[c] = 0;
      else if (++this.fading[c] > 3 + this.grains[c] * 4) this.douse(c);
    }
    this.survey();
  }

  *anchors(): Generator<number> {
    for (const s of this.seats) if (s?.alive) yield s.heart;
    for (const m of this.field.marks) yield m.cell;
    for (const r of this.rings) if (r.kind === 'spark' && this.owner[r.cell] === r.by) yield r.cell;
  }

  /** Who borders whom, and by how much. */
  survey() {
    for (const s of this.seats) s?.touch.fill(0);
    const { owner, seats, field: { ground } } = this;
    const meet = (a: number, b: number) => {
      const p = owner[a];
      const q = owner[b];
      if (p === q || !ground[a] || !ground[b]) return;
      if (p) seats[p].touch[q]++;
      if (q) seats[q].touch[p]++;
    };
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) {
        const c = y * N + x;
        if (x < N - 1) meet(c, c + 1);
        if (y < N - 1) meet(c, c + N);
      }
  }

  /** Works out each seat's gifts and beacons from the landmarks they hold. */
  private reckon() {
    for (const s of this.seats) if (s) (s.gifts = 1 << s.el), (s.beacons = 0);
    this.field.marks.forEach((m, i) => {
      const s = this.seats[this.markBy[i]];
      if (!s) return;
      if (m.kind === 'shrine') s.gifts |= 1 << m.el;
      else if (m.kind === 'beacon') s.beacons++;
    });
  }

  has = (s: Seat, el: number) => (s.gifts & (1 << el)) !== 0;
  markOwner = (i: number) => this.markBy[i];
  private isHeart(c: number) {
    const o = this.owner[c];
    return o !== 0 && this.seats[o].heart === c;
  }

  // ------------------------------------------------------------- pushes

  /** Glow to light cell c, for s, off whoever holds it now. */
  costOf(c: number, s: Seat, to: number): number {
    const g = this.field.ground[c];
    let cost = this.has(s, TIDE) && (g === G_FORD || g === G_MIRE) ? 1 : GROUND[g].cost;
    if (this.gloom[c]) cost *= 3;
    if (!to) return cost;
    const d = this.seats[to];
    cost *= 0.4 + Math.sqrt(d.bank / Math.max(1, d.land)) * 1.05;
    if (this.has(s, EMBER)) cost *= 0.8;
    if (this.has(d, STONE)) cost *= 1.25;
    for (const r of this.rings) if (r.kind === 'rampart' && r.by === to && gap(r.cell, c) <= ARTS[STONE].r) cost *= 4;
    return cost;
  }

  /** Puts cell c in line to be tried, sooner the more it lies the way the push is going. */
  private line(s: Seat, p: Push, c: number, from: number, far = 1) {
    const g = this.field.ground[c];
    if (!g) return;
    let pace = this.has(s, TIDE) && (g === G_FORD || g === G_MIRE) ? 1 : GROUND[g].pace;
    pace *= 2.7 * far * this.grains[c];
    if (p.to) pace *= 1.3;
    if (this.has(s, GALE)) pace *= 0.72;
    // Holes close quickly. Anything more, such as filling corners, and light spreads in squares.
    let mine = 0;
    for (let d = 0; d < 4; d++) {
      const k = beside(c, d);
      if (k >= 0 && this.owner[k] === s.id) mine++;
    }
    if (mine > 2) pace *= 0.35;
    if (p.aim >= 0) {
      const ax = cellX(p.aim) - cellX(from);
      const ay = cellY(p.aim) - cellY(from);
      const away = Math.hypot(ax, ay);
      const cos = away < 2 ? 1 : ((cellX(c) - cellX(from)) * ax + (cellY(c) - cellY(from)) * ay) / away / Math.hypot(cellX(c) - cellX(from), cellY(c) - cellY(from));
      pace *= 0.55 * 2 ** ((1 - cos) * 1.5);
    }
    p.due[(this.beat + Math.min(RING - 1, Math.max(1, Math.round(pace)))) % RING].push(c);
    p.waiting++;
  }

  /** Lines up the whole border between s and whoever the push is into. */
  private muster(s: Seat, p: Push) {
    for (const q of p.due) q.length = 0;
    p.waiting = 0;
    for (let c = 0; c < CELLS; c++) {
      if (this.owner[c] !== s.id) continue;
      for (let d = 0; d < 4; d++) {
        const k = beside(c, d);
        if (k >= 0 && this.owner[k] === p.to) this.line(s, p, k, c);
      }
    }
  }

  private send(s: Seat, to: number, force: number, aim: number, idle = false): string {
    if (force < 1) return 'Not enough glow for that yet.';
    s.bank -= force;
    // Two pushes meeting head on wear each other down first.
    const theirs = to ? this.seats[to].pushes.get(s.id) : undefined;
    if (theirs) {
      const even = Math.min(force, theirs.force);
      theirs.force -= even;
      force -= even;
      if (theirs.force < 1) this.stop(this.seats[to], theirs);
      if (force < 1) return '';
    }
    let p = s.pushes.get(to);
    if (p) {
      p.force += force;
      if (idle) return '';
      p.idle = false;
      p.aim = aim;
    } else {
      p = { to, force, aim, due: Array.from({ length: RING }, () => []), waiting: 0, idle };
      s.pushes.set(to, p);
    }
    this.muster(s, p);
    if (!p.waiting) this.stop(s, p);
    return '';
  }

  /** Ends a push. What it did not spend goes home. */
  private stop(s: Seat, p: Push) {
    s.pushes.delete(p.to);
    s.bank += p.force;
    p.force = 0;
  }

  private advance(s: Seat, p: Push) {
    const slot = p.due[this.beat % RING];
    if (slot.length) {
      p.due[this.beat % RING] = [];
      p.waiting -= slot.length;
      for (const c of slot) {
        if (this.owner[c] !== p.to) continue;
        let linked = false;
        for (let d = 0; d < 4 && !linked; d++) {
          const k = beside(c, d);
          linked = k >= 0 && this.owner[k] === s.id;
        }
        if (!linked) continue;
        const cost = this.costOf(c, s, p.to);
        if (cost > p.force) return this.stop(s, p);
        p.force -= cost;
        this.take(c, s);
        // Taking a Heart can finish someone, and that ends the push.
        if (s.pushes.get(p.to) !== p) return;
      }
    }
    if (p.waiting > 0) return;
    this.muster(s, p);
    if (!p.waiting) this.stop(s, p);
  }

  /** s lights cell c, whoever had it before. */
  private take(c: number, s: Seat) {
    const was = this.owner[c];
    const loser = this.seats[was];
    if (loser) loser.bank *= 1 - 0.85 / Math.max(1, loser.land);
    this.give(c, s.id);
    // New borders join whichever pushes are already going that way. Corners count, at their true distance, or light would spread in diamonds.
    const x = cellX(c);
    const y = cellY(c);
    for (let j = Math.max(0, y - 1); j <= Math.min(N - 1, y + 1); j++)
      for (let i = Math.max(0, x - 1); i <= Math.min(N - 1, x + 1); i++) {
        const k = j * N + i;
        if (this.owner[k] === s.id) continue;
        const p = s.pushes.get(this.owner[k]);
        if (p) this.line(s, p, k, c, i !== x && j !== y ? Math.SQRT2 : 1);
      }
    if (loser?.alive && loser.heart === c) this.heartLost(loser, s);
  }

  /** Changes who holds a cell, and everything that follows from that alone. */
  private give(c: number, to: number) {
    const was = this.owner[c];
    if (was === to) return;
    this.owner[c] = to;
    this.fading[c] = 0;
    this.changed.add(c);
    if (was) this.seats[was].land--;
    if (to) {
      const s = this.seats[to];
      s.land++;
      if (s.land > s.best) s.best = s.land;
    }
    const i = this.markAt[c] - 1;
    if (i >= 0) this.marked(i, to);
    if (was && !this.seats[was].land) this.fall(this.seats[was], to);
  }

  /** Puts a cell out, and with it the glow it was holding. */
  private douse(c: number) {
    const s = this.seats[this.owner[c]];
    if (!s) return;
    const lost = s.heart === c;
    s.bank *= 1 - 0.85 / Math.max(1, s.land);
    this.give(c, 0);
    if (lost && s.alive) this.heartLost(s, null);
  }

  private marked(i: number, to: number) {
    const m = this.field.marks[i];
    const den = m.kind === 'den';
    // A den is cleared once, for good.
    if (den && this.markBy[i]) return;
    this.markBy[i] = to;
    if (den && to) {
      this.seats[to].bank += DEN_BOUNTY;
      this.disc(m.cell, DEN_R, (c) => (this.gloom[c] = 0));
    }
    this.reckon();
    this.all({ t: 'mark', i, by: to });
  }

  /** Their Heart is taken: a third of their glow goes with it, and a new one lights in what is left. */
  private heartLost(s: Seat, by: Seat | null) {
    const prize = s.bank * 0.35;
    s.bank -= prize;
    if (by) by.bank += prize;
    s.heart = this.deepest(s.id);
    this.all({ t: 'heart', id: s.id, by: by?.id ?? 0, cell: s.heart });
  }

  /** The middle of a seat's largest piece of light, near enough. */
  private deepest(id: number): number {
    this.seen.fill(0);
    let best: number[] = [];
    for (let c = 0; c < CELLS; c++) {
      if (this.owner[c] !== id || this.seen[c]) continue;
      const piece: number[] = [c];
      this.seen[c] = 1;
      for (let i = 0; i < piece.length; i++)
        for (let d = 0; d < 4; d++) {
          const k = beside(piece[i], d);
          if (k >= 0 && this.owner[k] === id && !this.seen[k]) {
            this.seen[k] = 1;
            piece.push(k);
          }
        }
      if (piece.length > best.length) best = piece;
    }
    let mx = 0;
    let my = 0;
    for (const c of best) (mx += cellX(c)), (my += cellY(c));
    mx /= best.length;
    my /= best.length;
    let pick = best[0];
    let near = Infinity;
    for (const c of best) {
      const d = Math.hypot(cellX(c) - mx, cellY(c) - my);
      if (d < near) (near = d), (pick = c);
    }
    return pick;
  }

  private fall(s: Seat, by: number) {
    s.alive = false;
    s.outAt = this.beat;
    if (by) this.seats[by].bank += s.bank * 0.5;
    s.bank = 0;
    s.pushes.clear();
    for (const o of this.seats) {
      const p = o?.pushes.get(s.id);
      if (p) this.stop(o, p);
      o?.asked.delete(s.id);
    }
    for (const k of this.truces.keys()) if (k >> 8 === s.id || (k & 255) === s.id) this.truces.delete(k);
    this.rings = this.rings.filter((r) => r.by !== s.id);
    this.all({ t: 'out', id: s.id, by });
  }

  /** Light spreads into free ground without being told to, so standing still is never fatal. */
  private creep(s: Seat) {
    if (s.stunned > this.beat || !s.touch[0]) return;
    const full = s.bank / capOf(s.land, s.beacons);
    if (full > 0.45) this.send(s, 0, s.bank * 0.03, -1, true);
  }

  // ------------------------------------------------------------ choices

  /** Spends a share of s's glow pushing towards cell c. Returns what to tell them if it cannot. */
  push(s: Seat, c: number, share: number): string {
    if (this.phase !== 'play') return '';
    if (s.stunned > this.beat) return 'Skyfork has you reeling. Give it a moment.';
    let to = this.owner[c];
    if (to === s.id) return 'That is already yours. Tap past your edge to push that way.';
    if (to && this.truced(s.id, to)) return `You have a truce with ${this.seats[to].name}.`;
    if (to && !this.borders(s, to)) {
      // Not touching them yet, so head that way over free ground.
      if (!this.borders(s, 0)) return `Your light does not reach ${this.seats[to].name} yet.`;
      to = 0;
    } else if (!to && !this.borders(s, 0)) return 'No free ground touches your light. You will have to go through someone.';
    return this.send(s, to, s.bank * share, c);
  }

  private borders(s: Seat, to: number): boolean {
    if (s.touch[to]) return true;
    // The survey is up to a second old. Look again before saying no.
    this.survey();
    return s.touch[to] > 0;
  }

  truceKey = (a: number, b: number) => (Math.min(a, b) << 8) | Math.max(a, b);
  truced = (a: number, b: number) => (this.truces.get(this.truceKey(a, b)) ?? 0) > this.beat;

  /** Ask for a truce, or agree to one. */
  offer(s: Seat, to: number): string {
    const o = this.seats[to];
    if (this.phase !== 'play' || !o?.alive || o === s) return '';
    if (this.truced(s.id, o.id)) return `You already have a truce with ${o.name}.`;
    if (this.ends - this.beat <= LAST_S * BEATS) return 'No truces in the last minute.';
    if (s.asked.has(o.id)) {
      s.asked.delete(o.id);
      const until = this.beat + TRUCE_S * BEATS;
      this.truces.set(this.truceKey(s.id, o.id), until);
      for (const [x, y] of [[s, o], [o, s]]) {
        const p = x.pushes.get(y.id);
        if (p) this.stop(x, p);
      }
      this.all({ t: 'truce', a: s.id, b: o.id, until });
      return '';
    }
    if (o.asked.has(s.id)) return `${o.name} has not answered yet.`;
    o.asked.add(s.id);
    if (o.guest) this.tell(o.guest, { t: 'truceask', from: s.id });
    return '';
  }

  /** s uses their element's art on cell c. */
  art(s: Seat, c: number): string {
    if (this.phase !== 'play') return '';
    const a = ARTS[s.el];
    if (s.art > this.beat) return `${a.name} is not ready yet.`;
    const to = this.owner[c];
    if (a.aim && !this.within(s.id, c, ART_REACH)) return 'Too far from your light.';
    if (a.aim === 'rival' && (!to || to === s.id)) return `Aim ${a.name} at a rival’s light.`;
    if (a.aim === 'own' && to !== s.id) return `Aim ${a.name} at your own light.`;
    if (a.aim === 'rival' && this.truced(s.id, to)) return `You have a truce with ${this.seats[to].name}.`;
    const ground = this.field.ground;
    if (s.el === EMBER)
      this.disc(c, a.r, (k) => {
        const o = this.owner[k];
        if (o && o !== s.id && !this.truced(s.id, o) && !this.isHeart(k)) this.douse(k);
      });
    else if (s.el === TIDE) s.bank = Math.min(Math.max(s.bank, capOf(s.land, s.beacons)), s.bank + capOf(s.land, s.beacons) * 0.25);
    else if (s.el === STONE) this.ring({ kind: 'rampart', by: s.id, cell: c, until: this.beat + RAMPART_S * BEATS });
    else if (s.el === GALE) {
      if (!ground[c]) return 'The spark needs ground to land on.';
      if (to === s.id) return 'Aim the spark past your own light.';
      if (to && (this.truced(s.id, to) || this.isHeart(c))) return 'The spark cannot land there.';
      this.disc(c, a.r, (k) => {
        const o = this.owner[k];
        if (!ground[k] || o === s.id || (o && (this.truced(s.id, o) || this.isHeart(k)))) return;
        if (o) this.douse(k);
        this.give(k, s.id);
      });
      this.ring({ kind: 'spark', by: s.id, cell: c, until: this.beat + SPARK_S * BEATS });
      this.survey();
    } else {
      const o = this.seats[to];
      for (const p of o.pushes.values()) p.force *= 0.5;
      o.stunned = this.beat + STUN_S * BEATS;
    }
    s.art = this.beat + ART_S * BEATS;
    if (s.guest) this.tell(s.guest, { t: 'ready', art: s.art });
    this.all({ t: 'art', by: s.id, el: s.el, cell: c, to });
    return '';
  }

  private ring(r: Ring) {
    this.rings.push(r);
    this.all({ t: 'ring', ring: r });
  }

  private within(id: number, c: number, r: number): boolean {
    let hit = false;
    this.disc(c, r, (k) => (hit ||= this.owner[k] === id));
    return hit;
  }

  disc(c: number, r: number, fn: (c: number) => void) {
    const x = cellX(c);
    const y = cellY(c);
    for (let j = Math.max(0, y - r); j <= Math.min(N - 1, y + r); j++)
      for (let i = Math.max(0, x - r); i <= Math.min(N - 1, x + r); i++) if ((i - x) ** 2 + (j - y) ** 2 <= r * r + 1) fn(j * N + i);
  }
}

function randomKey() {
  const b = crypto.getRandomValues(new Uint8Array(18));
  return [...b].map((v) => v.toString(16).padStart(2, '0')).join('');
}
