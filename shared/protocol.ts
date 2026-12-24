import type { Cmd } from './physics.ts';

export const PROTOCOL = 2;
export const VIEW_RADIUS = 150;
export const DAY_SECONDS = 720;
export const MAX_PLAYERS = 60;

export const CLOAKS = [0x35406b, 0x7a2f45, 0x2f6b5a, 0x8a5a2b, 0x5b3a78, 0xc9b48a, 0x2b2b38, 0xb5533c];
export const HATS = 4;
export const GUILD_COLORS = [0xe8504a, 0xf2a33a, 0xf4dc5c, 0x6cc26a, 0x3fb7a9, 0x4d8df0, 0x9a6bea, 0xe86fb0];

export interface Look {
  c: number; // cloak colour index
  h: number; // cap shape index
}

/** [seq, mx*127, mz*127, yaw*1000, btn, cast, aimYaw*1000, aimPitch*1000, aimDist*10] */
export type WireCmd = [number, number, number, number, number, number, number, number, number];

export const packCmd = (c: Cmd): WireCmd => [
  c.seq, Math.round(c.mx * 127), Math.round(c.mz * 127), Math.round(c.yaw * 1000), c.btn, c.cast,
  Math.round(c.ay * 1000), Math.round(c.ap * 1000), Math.round(c.ad * 10),
];

/** Returns null unless every field is a finite number in range. Never trust a client. */
export function unpackCmd(w: unknown): Cmd | null {
  if (!Array.isArray(w) || w.length !== 9) return null;
  for (const n of w) if (typeof n !== 'number' || !Number.isFinite(n)) return null;
  const [seq, mx, mz, yaw, btn, cast, ay, ap, ad] = w as WireCmd;
  if (Math.abs(mx) > 127 || Math.abs(mz) > 127 || Math.abs(yaw) > 1e5 || Math.abs(ay) > 1e5) return null;
  return {
    seq: seq | 0, mx: mx / 127, mz: mz / 127, yaw: yaw / 1000, btn: btn & 255, cast: cast & 15,
    ay: ay / 1000, ap: Math.max(-1.5, Math.min(1.5, ap / 1000)), ad: Math.max(0, Math.min(200, ad / 10)),
  };
}

// Player flags in snapshots
export const F_GROUND = 1;
export const F_GLIDE = 2;
export const F_SWIM = 4;
export const F_DEAD = 8;
export const F_BURN = 16;
export const F_SOAK = 32;
export const F_STUN = 64;
export const F_SHIELD = 128;
export const F_OVERGLOW = 256;
export const F_SAFE = 512;
export const F_ROOT = 1024;
export const F_SLOW = 2048;
export const F_MARK = 4096; // branded
export const F_HIDE = 8192; // a creature lying buried
export const F_BRACE = 16384; // braced for a counter

/** [id, x, y, z, yaw, hp%, element, flags] */
export type PlayerRow = [number, number, number, number, number, number, number, number];
/** Where a slot's cooldown sits in MeState.cd. */
export const cdAt = (slot: number) => (slot < 4 ? slot : slot + 1);

/** [id, kind, x, y, z, yaw, hp%, flags, rank] */
export type MobRow = [number, number, number, number, number, number, number, number, number];

export interface MeState {
  /** last processed command */
  a: number;
  /** body: x y z vx vy vz flags */
  b: [number, number, number, number, number, number, number];
  hp: number;
  mh: number;
  sh: number;
  fo: number;
  gl: number;
  sp: number;
  lk: number;
  /** remaining cooldowns: the first four slots of the current element, the dodge, then the fifth and sixth slots */
  cd: [number, number, number, number, number, number, number];
  /** seconds of Overglow left */
  og: number;
}

export interface Snapshot {
  t: 's';
  n: number; // server time, ms
  me: MeState;
  p: PlayerRow[];
  m: MobRow[];
}

export interface RosterEntry {
  id: number;
  name: string;
  look: Look;
  lvl: number;
  tag: string;
  col: number;
  kills: number;
  streak: number;
}

export interface Progress {
  lvl: number;
  xp: number;
  need: number;
  el: number;
  att: number; // bitmask of attuned elements
  kills: number;
  deaths: number;
  wins: number;
  gid: string;
}

export interface GuildMember {
  pid: string;
  name: string;
  lvl: number;
  online: boolean;
  leader: boolean;
}
export interface GuildView {
  id: string;
  name: string;
  tag: string;
  col: number;
  open: boolean;
  score: number;
  beacons: number;
  members: GuildMember[];
}
export interface GuildSummary {
  id: string;
  name: string;
  tag: string;
  col: number;
  open: boolean;
  score: number;
  beacons: number;
  size: number;
}
export interface BeaconView {
  key: string;
  gid: string;
  tag: string;
  col: number;
}

// Combat events are compact arrays, batched per tick. First entry names the event:
// c  cast          [c, unit, move]
// j  projectile    [j, id, owner, move, x, y, z, vx, vy, vz, rank]
// x  projectile end[x, id, x, y, z, hit]
// z  zone          [z, id, owner, move, x, y, z, vx, vz, radius, delay, ttl]
// w  wall          [w, id, x, z, yaw, ttl]
// d  damage        [d, target, amount, source, element]
// h  heal          [h, target, amount]
// l  lightning     [l, x, y, z, x, y, z, ...]
// k  death         [k, victim, killer]
// r  reaction      [r, target, reaction]
// a  creature act  [a, mob, code]
// b  blink         [b, unit, x, y, z, x, y, z, element?]
// o  overglow      [o, player]
// n  beam          [n, unit, move, x, y, z, ttl]        where it ends this pulse
// t  tether        [t, id, from, to, move, ttl]
// p  pop           [p, move, x, y, z, radius]           a move's second strike going off
// u  ended early   [u, id]                              a zone, trap or tether
export type Ev = [string, ...number[]];

export type ServerMsg =
  | Snapshot
  | { t: 'e'; e: Ev[] }
  | { t: 'welcome'; id: number; pid: string; token?: string; realm: string; seed: number; epoch: number; roster: RosterEntry[]; beacons: BeaconView[] }
  | { t: 'err'; m: string; fatal?: boolean }
  | { t: 'roster'; add?: RosterEntry[]; del?: number[] }
  | { t: 'prog'; p: Progress }
  | { t: 'guild'; g: GuildView | null }
  | { t: 'guilds'; list: GuildSummary[] }
  | { t: 'invite'; id: string; name: string; tag: string; from: string }
  | { t: 'beacons'; list: BeaconView[] }
  | { t: 'cap'; key: string; pct: number; state: string }
  | { t: 'chat'; ch: 'all' | 'guild' | 'sys'; from?: string; id?: number; tag?: string; col?: number; m: string }
  | { t: 'toast'; m: string; k?: 'good' | 'bad' | 'big' }
  | { t: 'kill'; a: string; b: string; id: number; vid: number; streak: number }
  | { t: 'died'; by: string; wait: number }
  | { t: 'duelask'; id: number; name: string }
  | { t: 'duel'; phase: 'count' | 'fight' | 'end'; vs: string; secs?: number; won?: boolean }
  | { t: 'boss'; x: number; z: number; hp: number; name: string; place: string }
  | { t: 'top'; players: { name: string; lvl: number; kills: number; wins: number; tag: string }[] }
  | { t: 'pong'; c: number };

export type ClientMsg =
  | { t: 'hello'; v: number; token?: string; name: string; el: number; look: Look }
  | { t: 'i'; c: WireCmd[] }
  | { t: 'el'; e: number }
  | { t: 'use' }
  | { t: 'home' }
  | { t: 'chat'; ch: 'all' | 'guild'; m: string }
  | { t: 'guild'; op: string; name?: string; tag?: string; col?: number; id?: string | number }
  | { t: 'duel'; op: 'ask' | 'yes' | 'no'; id: number }
  | { t: 'top' }
  | { t: 'ping'; c: number };
