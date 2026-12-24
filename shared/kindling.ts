import { EMBER, GALE, STONE, TIDE, VOLT } from './moves.ts';
import { fbm, hash2, noise2, rand2, rng } from './noise.ts';
import { Reader, Writer } from './protocol.ts';
import { realmSeed, REGION, WorldGen, type LandmarkKind } from './world.ts';

// The Kindling: the wild seen from above, and everyone trying to light all of it.
// This file holds what the server and the map screen must agree on: the ground, what
// it costs to take, how glow grows, and the wire format. The rules that change the
// board live in server/kindling.ts.

export const KIND_PROTOCOL = 1;

/** The board is N by N cells, each METRES across, cut from the realm's own terrain. */
export const N = 256;
export const CELLS = N * N;
export const METRES = 8;

export const BEATS = 10; // steps a second
export const SEATS = 24; // people and bots together
export const PICK_S = 14;
export const PLAY_S = 7 * 60;
/** The last stretch of a round: no truces, so nobody can share a win. */
export const LAST_S = 60;
export const OVER_S = 14;
/** Hold this much of the ground and the round is yours on the spot. */
export const GOAL = 0.55;
export const TRUCE_S = 60;
export const ART_S = 32;
/** Nobody may use an art this early in a round. */
export const ART_FROM_S = 25;
/** How far from your own light an art can land, in cells. */
export const ART_REACH = 46;
export const START_R = 4;
export const START_GLOW = 150;
/** Starting spots keep at least this far apart. */
export const START_GAP = 16;

// ------------------------------------------------------------------ ground

export const G_VOID = 0; // deep water, peaks, and past the edge: nobody can hold it
export const G_MEADOW = 1;
export const G_WOOD = 2;
export const G_DUNES = 3;
export const G_FROST = 4;
export const G_MIRE = 5;
export const G_FORD = 6;
export const G_HIGH = 7;

/** cost: glow to light one cell. pace: how slowly light crosses it, 1 being open meadow. */
export const GROUND: { name: string; cost: number; pace: number }[] = [
  { name: 'Out of reach', cost: 0, pace: 0 },
  { name: 'Lowmeadow', cost: 1, pace: 1 },
  { name: 'Copperwood', cost: 1.35, pace: 1.2 },
  { name: 'Glass Dunes', cost: 0.85, pace: 0.8 },
  { name: 'Pale Reach', cost: 1.35, pace: 1.35 },
  { name: 'Mirefen', cost: 1.2, pace: 1.8 },
  { name: 'Ford', cost: 1.7, pace: 2.1 },
  { name: 'High ground', cost: 2.3, pace: 2 },
];

export interface Mark {
  /** the landmark's key in the 3D world */
  key: string;
  kind: LandmarkKind;
  el: number;
  name: string;
  cell: number;
}

export interface Field {
  /** world position of the board's middle, metres */
  cx: number;
  cz: number;
  ground: Uint8Array;
  marks: Mark[];
  /** cells somebody could hold */
  land: number;
}

export const at = (x: number, y: number) => y * N + x;
export const cellX = (c: number) => c & (N - 1);
export const cellY = (c: number) => c >> 8;
export const gap = (a: number, b: number) => Math.hypot(cellX(a) - cellX(b), cellY(a) - cellY(b));

const DEEP = -1.8;
const SHORE = 0.6;
const HIGH = 42;
const PEAK = 54;

/** 0 in the middle of the board, 1 at its ragged edge. */
export function rim(seed: number, x: number, y: number): number {
  const u = Math.abs((x + 0.5) / N - 0.5) * 2;
  const v = Math.abs((y + 0.5) / N - 0.5) * 2;
  return (u ** 4 + v ** 4) ** 0.25 + fbm(seed + 9, x / 34, y / 34, 3) * 0.09 + 0.055;
}

/** A new stretch of the same endless world each round, so no two rounds share a map. */
export function buildField(realm: string, round: number): Field {
  const gen = new WorldGen(realmSeed(realm), 4);
  const pick = rng(round);
  let cx = 0;
  let cz = 0;
  for (let tries = 0; tries < 12; tries++) {
    cx = Math.floor((pick() - 0.5) * 60) * REGION;
    cz = Math.floor((pick() - 0.5) * 60) * REGION;
    let dry = 0;
    for (let j = 8; j < N; j += 16)
      for (let i = 8; i < N; i += 16) {
        const h = gen.carve(cx + (i - N / 2) * METRES, cz + (j - N / 2) * METRES);
        if (h > SHORE && h < HIGH) dry++;
      }
    // Some water and some peaks make better borders than a bare plain, but not too much.
    if (dry > 256 * 0.72 && dry < 256 * 0.93) break;
  }

  const ground = new Uint8Array(CELLS);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      if (rim(round, x, y) > 1) continue;
      const wx = cx + (x + 0.5 - N / 2) * METRES;
      const wz = cz + (y + 0.5 - N / 2) * METRES;
      const h = gen.carve(wx, wz);
      if (h < DEEP || h > PEAK) continue;
      ground[at(x, y)] = h < SHORE ? G_FORD : h > HIGH ? G_HIGH : gen.climate(wx, wz).biome + 1;
    }
  join(ground);

  const half = (N / 2) * METRES;
  const marks: Mark[] = [];
  for (const m of gen.landmarksNear(cx, cz, half * 1.4)) {
    const x = Math.floor((m.x - cx) / METRES + N / 2);
    const y = Math.floor((m.z - cz) / METRES + N / 2);
    if (x < 2 || y < 2 || x > N - 3 || y > N - 3 || !ground[at(x, y)]) continue;
    marks.push({ key: m.key, kind: m.kind, el: m.el, name: m.name, cell: at(x, y) });
  }
  let land = 0;
  for (const g of ground) if (g) land++;
  return { cx, cz, ground, marks, land };
}

export const STEP4 = [1, -1, N, -N];
/** Cell next to c, or -1 off the edge of the board. */
export function beside(c: number, d: number): number {
  const x = cellX(c);
  if (d === 0) return x < N - 1 ? c + 1 : -1;
  if (d === 1) return x > 0 ? c - 1 : -1;
  if (d === 2) return c < CELLS - N ? c + N : -1;
  return c >= N ? c - N : -1;
}

/** Every cell anyone can hold must be reachable from every other. Large islands get a ford, small ones are left dark. */
function join(ground: Uint8Array) {
  const piece = new Int32Array(CELLS).fill(-1);
  const stack = new Int32Array(CELLS);
  const sizes: number[] = [];
  const flood = (from: number, id: number) => {
    let n = 0;
    let size = 0;
    stack[n++] = from;
    piece[from] = id;
    while (n) {
      const c = stack[--n];
      size++;
      for (let d = 0; d < 4; d++) {
        const k = beside(c, d);
        if (k >= 0 && ground[k] && piece[k] < 0) {
          piece[k] = id;
          stack[n++] = k;
        }
      }
    }
    return size;
  };
  for (let c = 0; c < CELLS; c++) if (ground[c] && piece[c] < 0) sizes.push(flood(c, sizes.length));
  if (!sizes.length) return;
  const main = sizes.indexOf(Math.max(...sizes));
  // Walk outward from the main land over blocked cells. The first cell of each island reached is its nearest shore.
  const from = new Int32Array(CELLS).fill(-2);
  let n = 0;
  for (let c = 0; c < CELLS; c++)
    if (piece[c] === main) {
      from[c] = -1;
      stack[n++] = c;
    }
  const joined = new Set([main]);
  for (let i = 0; i < n; i++) {
    const c = stack[i];
    for (let d = 0; d < 4; d++) {
      const k = beside(c, d);
      if (k < 0 || from[k] !== -2) continue;
      from[k] = c;
      stack[n++] = k;
      const p = piece[k];
      if (p < 0 || joined.has(p) || sizes[p] < 90) continue;
      joined.add(p);
      for (let q = c; q >= 0 && !ground[q]; q = from[q]) ground[q] = G_FORD;
    }
  }
  for (let c = 0; c < CELLS; c++) if (piece[c] >= 0 && !joined.has(piece[c])) ground[c] = G_VOID;
}

/**
 * Marks every lit cell that can still be reached from an anchor of its owner: their Heart, a
 * landmark they hold, or a spark. Whatever is lit and left unmarked has been cut off and is going out.
 */
export function floodAnchored(owner: Uint8Array, anchors: Iterable<number>, seen: Uint8Array, stack: Int32Array) {
  seen.fill(0);
  let n = 0;
  for (const c of anchors)
    if (owner[c] && !seen[c]) {
      seen[c] = 1;
      stack[n++] = c;
    }
  while (n) {
    const c = stack[--n];
    const o = owner[c];
    const x = c & (N - 1);
    if (x < N - 1 && owner[c + 1] === o && !seen[c + 1]) (seen[c + 1] = 1), (stack[n++] = c + 1);
    if (x > 0 && owner[c - 1] === o && !seen[c - 1]) (seen[c - 1] = 1), (stack[n++] = c - 1);
    if (c < CELLS - N && owner[c + N] === o && !seen[c + N]) (seen[c + N] = 1), (stack[n++] = c + N);
    if (c >= N && owner[c - N] === o && !seen[c - N]) (seen[c - N] = 1), (stack[n++] = c - N);
  }
}

// -------------------------------------------------------------------- glow

/** The most glow this much light can hold. */
export const capOf = (land: number, beacons: number) => 130 + land * 2.2 + beacons * 90;

/**
 * Glow gained each second. The part that comes from what you have banked peaks at half
 * full, which is the heart of the game: spend everything and you grow slowly, sit on a
 * full lantern and you do not grow at all.
 */
export function growth(land: number, bank: number, beacons: number, volt: boolean): number {
  const cap = capOf(land, beacons);
  if (bank > cap) return (cap - bank) * 0.25;
  return (2.4 + land * 0.011 + beacons * 2 + bank * 0.066 * (1 - bank / cap)) * (volt ? 1.18 : 1);
}

export interface Art {
  name: string;
  /** what holding this element does all the time */
  gift: string;
  desc: string;
  /** null: goes off at once. Otherwise the player picks a spot. */
  aim: null | 'rival' | 'any' | 'own';
  r: number;
}

/** One gift and one art for each element, in the order of ELEMENTS. */
export const ARTS: Art[] = [];
ARTS[EMBER] = { name: 'Kilnfall', gift: 'Taking a rival’s light costs you a fifth less.', desc: 'Drop a coal on a rival. Their light goes out where it lands.', aim: 'rival', r: 7 };
ARTS[TIDE] = { name: 'Stillpool', gift: 'Fords and mire are as easy as meadow.', desc: 'Refill a quarter of your lantern at once.', aim: null, r: 0 };
ARTS[STONE] = { name: 'Rampart', gift: 'Your light costs a quarter more to take.', desc: 'For 14 seconds, light inside the ring costs four times as much to take from you.', aim: 'own', r: 15 };
ARTS[GALE] = { name: 'Updraft', gift: 'Your light spreads a third faster.', desc: 'Throw a spark over anything in the way. Where it lands is yours, and it stays lit on its own for 30 seconds.', aim: 'any', r: 4 };
ARTS[VOLT] = { name: 'Skyfork', gift: 'Your glow grows faster.', desc: 'Strike a rival. Half of every push they have under way is lost, and they cannot start another for 6 seconds.', aim: 'rival', r: 0 };

export const RAMPART_S = 14;
export const SPARK_S = 30;
export const STUN_S = 6;

// -------------------------------------------------------------------- wire

export type Phase = 'pick' | 'play' | 'over';

export interface SeatView {
  id: number;
  name: string;
  el: number;
  bot: boolean;
  /** cell of their Heart */
  heart: number;
  /** false once they have no light left this round */
  alive: boolean;
}

export interface Standing {
  id: number;
  name: string;
  bot: boolean;
  /** share of the ground, 0 to 1 */
  share: number;
  /** most they held at any moment */
  best: number;
}

/** A ring on the ground that lasts a while: a rampart, or the anchor of a spark. */
export interface Ring {
  kind: 'rampart' | 'spark';
  by: number;
  cell: number;
  until: number; // beat
}

export type KindServerMsg =
  | {
      t: 'round'; realm: string; round: number; phase: Phase; beat: number; ends: number;
      you: number; key: string; seats: SeatView[]; rings: Ring[]; truces: [number, number, number][];
      /** beat your art is ready, and whether light creeps outward by itself */
      art: number; auto: boolean;
    }
  | { t: 'phase'; phase: Phase; ends: number }
  | { t: 'seat'; seat: SeatView }
  | { t: 'heart'; id: number; by: number; cell: number }
  | { t: 'out'; id: number; by: number }
  | { t: 'mark'; i: number; by: number }
  | { t: 'burst'; i: number }
  | { t: 'art'; by: number; el: number; cell: number; to: number }
  | { t: 'ready'; art: number }
  | { t: 'ring'; ring: Ring }
  | { t: 'truceask'; from: number }
  | { t: 'truce'; a: number; b: number; until: number }
  | { t: 'over'; list: Standing[]; ends: number }
  | { t: 'no'; m: string }
  | { t: 'full' }
  | { t: 'old' }
  | { t: 'pong'; n: number };

export type KindClientMsg =
  | { t: 'join'; v: number; name: string; el: number; key?: string }
  /** During the pick: start here. */
  | { t: 'place'; c: number }
  /** Spend this many percent of your glow pushing towards a cell. */
  | { t: 'push'; c: number; pct: number }
  | { t: 'art'; c: number }
  | { t: 'auto'; on: boolean }
  /** Ask for a truce, or agree to one they asked for. */
  | { t: 'truce'; to: number }
  /** Come back in, taking over a bot's light. */
  | { t: 'back' }
  | { t: 'ping'; n: number };

/** Server to client: every cell's owner, on joining and at the start of a round. */
export const K_FULL = 11;
/** Server to client, ten times a second: the cells that changed hands. */
export const K_BEAT = 12;

/** Runs of the same owner, which is most of the board. */
export function encodeFull(w: Writer, owner: Uint8Array): Uint8Array<ArrayBuffer> {
  w.reset();
  w.u8(K_FULL);
  for (let c = 0; c < CELLS; ) {
    let e = c + 1;
    while (e < CELLS && owner[e] === owner[c]) e++;
    w.u8(owner[c]);
    w.uv(e - c);
    c = e;
  }
  return w.done();
}

export interface PushView {
  by: number;
  to: number;
  force: number;
}
export interface BeatFrame {
  beat: number;
  /** cell, new owner, cell, new owner... */
  cells: number[];
  /** Twice a second: [seat, land, glow] for everyone still in, and the pushes aimed at someone. */
  stats: [number, number, number][] | null;
  pushes: PushView[];
}

/**
 * u8 K_BEAT, uv beat, u8 has stats, then the changed cells grouped by new owner: u8 owner,
 * uv count, and the gaps between their sorted numbers. Neighbouring cells tend to change
 * together, so most take a byte. A group of 0 cells ends the list.
 */
export function encodeBeat(w: Writer, beat: number, changed: Iterable<number>, owner: Uint8Array, stats: [number, number, number][] | null, pushes: PushView[]): Uint8Array<ArrayBuffer> {
  w.reset();
  w.u8(K_BEAT);
  w.uv(beat);
  w.u8(stats ? 1 : 0);
  const groups = new Map<number, number[]>();
  for (const c of changed) {
    const g = groups.get(owner[c]);
    if (g) g.push(c);
    else groups.set(owner[c], [c]);
  }
  for (const [o, list] of groups) {
    list.sort((a, b) => a - b);
    w.u8(o);
    w.uv(list.length);
    let last = 0;
    for (const c of list) {
      w.uv(c - last);
      last = c;
    }
  }
  w.u8(0);
  w.uv(0);
  if (stats) {
    w.u8(stats.length);
    for (const [id, land, bank] of stats) {
      w.u8(id);
      w.uv(land);
      w.uv(Math.max(0, Math.round(bank)));
    }
    w.uv(pushes.length);
    for (const p of pushes) {
      w.u8(p.by);
      w.u8(p.to);
      w.uv(Math.max(0, Math.round(p.force)));
    }
  }
  return w.done();
}

/** Fills `owner` from a K_FULL frame. False if it is not one, or does not cover the board exactly. */
export function readFull(d: Uint8Array, owner: Uint8Array): boolean {
  try {
    const r = new Reader(d);
    if (r.u8() !== K_FULL) return false;
    let c = 0;
    while (r.left) {
      const o = r.u8();
      const n = r.uv();
      if (c + n > CELLS) return false;
      owner.fill(o, c, c + n);
      c += n;
    }
    return c === CELLS;
  } catch {
    return false;
  }
}

export function readBeat(d: Uint8Array): BeatFrame | null {
  try {
    const r = new Reader(d);
    if (r.u8() !== K_BEAT) return null;
    const beat = r.uv();
    const has = r.u8();
    const cells: number[] = [];
    for (;;) {
      const o = r.u8();
      const n = r.uv();
      if (!n) break;
      let c = 0;
      for (let i = 0; i < n; i++) {
        c += r.uv();
        if (c >= CELLS) return null;
        cells.push(c, o);
      }
    }
    if (!has) return { beat, cells, stats: null, pushes: [] };
    const stats: [number, number, number][] = [];
    for (let i = r.u8(); i > 0; i--) stats.push([r.u8(), r.uv(), r.uv()]);
    const pushes: PushView[] = [];
    for (let i = r.uv(); i > 0; i--) pushes.push({ by: r.u8(), to: r.u8(), force: r.uv() });
    return { beat, cells, stats, pushes };
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------- looks

/** One colour per seat. Lamp gold is missing on purpose: on your own screen you are always gold. */
export const SEAT_COLORS = [
  0x000000,
  0xe8504a, 0x4d8df0, 0x55b35a, 0xb566e8, 0x24b3a6, 0xf07fb4, 0x8a9a2c, 0x7a6cf0,
  0xc26a3a, 0x3fc7ee, 0xa83a5e, 0x8fd46a, 0xd98be0, 0x3e7f9e, 0xf29a86, 0x5f9c86,
  0x9c4fb0, 0xbcc6e6, 0x9a6b52, 0x6fe0c0, 0xd6477f, 0x5a68b8, 0xb9ce8a, 0x8c86a8,
];
export const YOU_COLOR = 0xffb648;

/** How readily each cell takes light, about 1 on average. Uneven in patches, so a front runs in tongues and bays instead of squares. */
export const grain = (round: number, c: number) =>
  0.62 + rand2(round + 31, cellX(c), cellY(c)) * 0.3 + Math.max(0, noise2(round + 32, cellX(c) / 5.5, cellY(c) / 5.5) + 0.35) * 0.75;
export const roundFrom = (n: number) => hash2(0x4b1d, n | 0, 7) & 0x7fffffff;
