import { BTN_AIM, type Cmd } from './physics.ts';

export const PROTOCOL = 3;
export const VIEW_RADIUS = 150;
export const DAY_SECONDS = 720;
export const MAX_PLAYERS = 60;

export const CLOAKS = [0x35406b, 0x7a2f45, 0x2f6b5a, 0x8a5a2b, 0x5b3a78, 0xc9b48a, 0x2b2b38, 0xb5533c];
export const HATS = 4;
export const GUILD_COLORS = [0xe8504a, 0xf2a33a, 0xf4dc5c, 0x6cc26a, 0x3fb7a9, 0x4d8df0, 0x9a6bea, 0xe86fb0];

/** 2 to 16 letters, numbers, spaces or dashes, starting with a letter or number. */
export const NAME_RE = /^[\p{L}\p{N}][\p{L}\p{N} _-]{1,15}$/u;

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

/** Where a slot's cooldown sits in MeState.cd. */
export const cdAt = (slot: number) => (slot < 4 ? slot : slot + 1);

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
  spoils: number;
  power: number;
  maxPower: number;
}

export interface GuildMember {
  pid: string;
  name: string;
  lvl: number;
  online: boolean;
  leader: boolean;
  power: number;
}
export interface GuildView {
  id: string;
  name: string;
  tag: string;
  col: number;
  open: boolean;
  score: number;
  beacons: number;
  power: number;
  maxPower: number;
  maxBeacons: number;
  raidable: boolean;
  vault: number;
  /** Lifetime banked spoils. Plunder never subtracts Lantern Drive progress. */
  drive?: number;
  home: string;
  allies: string[];
  enemies: string[];
  allyAsks: string[];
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
  power: number;
  maxBeacons: number;
  raidable: boolean;
  vault: number;
}
export interface BeaconView {
  key: string;
  gid: string;
  tag: string;
  col: number;
}
export interface DropView {
  id: number;
  x: number;
  y: number;
  z: number;
  spoils: number;
  xp: number;
  from: string;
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

// Older Workers omit these flags. An empty realm can still offer starter factions.
export interface RealmFeatures {
  factions: boolean;
  perfectDodge: boolean;
}

// Everything below travels as JSON text. Snapshots and movement commands are
// sent many times a second, so they have a compact binary form instead: see
// the end of this file.
export type ServerMsg =
  | { t: 'e'; e: Ev[] }
  | { t: 'welcome'; id: number; pid: string; token?: string; realm: string; seed: number; epoch: number; roster: RosterEntry[]; beacons: BeaconView[]; drops?: DropView[]; features?: RealmFeatures }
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
  | { t: 'died'; by: string; wait: number; dropped?: number }
  | { t: 'combat'; secs: number }
  | { t: 'drops'; add?: DropView[]; del?: number[] }
  | { t: 'duelask'; id: number; name: string }
  | { t: 'duel'; phase: 'count' | 'fight' | 'end'; vs: string; secs?: number; won?: boolean }
  | { t: 'boss'; x: number; z: number; hp: number; name: string; place: string }
  | { t: 'top'; players: { name: string; lvl: number; kills: number; wins: number; tag: string }[] }
  | { t: 'pong'; c: number };

export type ClientMsg =
  // `ticket` joins as a signed-in account (see shared/account.ts). With `claim`, `token` names a guest to move into it.
  | { t: 'hello'; v: number; token?: string; name: string; el: number; look: Look; ticket?: string; claim?: boolean }
  | { t: 'i'; c: WireCmd[] }
  | { t: 'el'; e: number }
  | { t: 'use' }
  | { t: 'home' }
  | { t: 'chat'; ch: 'all' | 'guild'; m: string }
  | { t: 'guild'; op: string; name?: string; tag?: string; col?: number; id?: string | number }
  | { t: 'duel'; op: 'ask' | 'yes' | 'no'; id: number }
  | { t: 'top' }
  | { t: 'ping'; c: number };

// ================================================================ binary frames
//
// A binary WebSocket frame starts with one byte saying what it is. Numbers are
// little-endian. "uv" is a whole number >= 0 written 7 bits to a byte, low bits
// first, with the top bit set on every byte but the last; "sv" is a signed whole
// number folded onto that (0, -1, 1, -2, ... become 0, 1, 2, 3, ...).
//
// Each encoder sits next to its decoder. Change one and the other with it, bump
// PROTOCOL, and both ends refuse to talk to an old build instead of misreading it.

/** Server to client: where everything is. */
export const B_SNAP = 1;
/** Client to server: movement commands. */
export const B_INPUT = 2;

export class Writer {
  buf: Uint8Array;
  private dv: DataView;
  n = 0;
  constructor(size = 1024) {
    this.buf = new Uint8Array(size);
    this.dv = new DataView(this.buf.buffer);
  }
  private room(k: number) {
    if (this.n + k <= this.buf.length) return;
    const big = new Uint8Array(Math.max(this.buf.length * 2, this.n + k));
    big.set(this.buf);
    this.buf = big;
    this.dv = new DataView(big.buffer);
  }
  reset() {
    this.n = 0;
    return this;
  }
  u8(v: number) {
    this.room(1);
    this.buf[this.n++] = v;
  }
  i8(v: number) {
    this.room(1);
    this.dv.setInt8(this.n++, v);
  }
  u16(v: number) {
    this.room(2);
    this.dv.setUint16(this.n, v, true);
    this.n += 2;
  }
  i16(v: number) {
    this.room(2);
    this.dv.setInt16(this.n, v, true);
    this.n += 2;
  }
  u32(v: number) {
    this.room(4);
    this.dv.setUint32(this.n, v, true);
    this.n += 4;
  }
  f32(v: number) {
    this.room(4);
    this.dv.setFloat32(this.n, v, true);
    this.n += 4;
  }
  uv(v: number) {
    this.room(8);
    while (v >= 128) {
      this.buf[this.n++] = (v % 128) | 128;
      v = Math.floor(v / 128);
    }
    this.buf[this.n++] = v;
  }
  sv(v: number) {
    this.uv(v < 0 ? -2 * v - 1 : 2 * v);
  }
  bytes(src: Uint8Array, len = src.length) {
    this.room(len);
    this.buf.set(len === src.length ? src : src.subarray(0, len), this.n);
    this.n += len;
  }
  /** A copy of what has been written, safe to hand to a socket. */
  done(): Uint8Array<ArrayBuffer> {
    return this.buf.slice(0, this.n) as Uint8Array<ArrayBuffer>;
  }
}

/** Throws a RangeError on running off the end, so callers can treat a short frame as garbage. */
export class Reader {
  private buf: Uint8Array;
  private dv: DataView;
  n = 0;
  constructor(buf: Uint8Array) {
    this.buf = buf;
    this.dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  get left() {
    return this.buf.length - this.n;
  }
  u8() {
    if (this.n >= this.buf.length) throw new RangeError('short frame');
    return this.buf[this.n++];
  }
  i8() {
    return this.dv.getInt8(this.n++);
  }
  u16() {
    const v = this.dv.getUint16(this.n, true);
    this.n += 2;
    return v;
  }
  i16() {
    const v = this.dv.getInt16(this.n, true);
    this.n += 2;
    return v;
  }
  u32() {
    const v = this.dv.getUint32(this.n, true);
    this.n += 4;
    return v;
  }
  f32() {
    const v = this.dv.getFloat32(this.n, true);
    this.n += 4;
    return v;
  }
  uv() {
    let v = 0;
    for (let m = 1; ; m *= 128) {
      const b = this.u8();
      v += (b & 127) * m;
      if (b < 128) return v;
      if (m > 2 ** 42) throw new RangeError('bad number');
    }
  }
  sv() {
    const v = this.uv();
    return v % 2 ? -(v + 1) / 2 : v / 2;
  }
}

// ----------------------------------------------------------------- commands
//
// B_INPUT
//   u8   B_INPUT
//   u8   how many commands follow, 1 to 12, oldest first, numbered in a row
//   u32  number (seq) of the first one
//   u32  the sender's own clock, ms, when it sampled the last one. Any starting
//        point will do: the server only looks at how it moves.
//   u32  the server time the sender was drawing other players at when it sampled
//        the last one (0 if it does not know yet). Used to judge hits fairly.
//   then for each command
//   u8   buttons in bits 0-6; bit 7 set if an aim follows
//   u8   cast
//   i8   mx * 127
//   i8   mz * 127
//   i16  yaw, in units of 0.0001 rad, wrapped into -PI..PI
//   and if bit 7 was set
//   i16  aim yaw, same units
//   i16  aim pitch, same units
//   u16  aim distance * 10

export const MAX_CMDS = 12;
const TURN = Math.PI * 2;
const qAngle = (r: number) => Math.round((r - TURN * Math.round(r / TURN)) * 1e4);
const qUnit = (v: number) => Math.round(Math.max(-1, Math.min(1, v)) * 127);
const qPitch = (r: number) => Math.round(Math.max(-1.5, Math.min(1.5, r)) * 1e4);
const qDist = (m: number) => Math.round(Math.max(0, Math.min(200, m)) * 10);

/** The command exactly as the server will read it. Predict with this, not with what you sampled. */
export function quantCmd(c: Cmd): Cmd {
  const yaw = qAngle(c.yaw) / 1e4;
  const cast = c.cast & 255;
  const aims = cast || c.btn & BTN_AIM;
  return {
    seq: c.seq, mx: qUnit(c.mx) / 127, mz: qUnit(c.mz) / 127, yaw, btn: c.btn & 127, cast,
    ay: aims ? qAngle(c.ay) / 1e4 : yaw, ap: aims ? qPitch(c.ap) / 1e4 : 0, ad: aims ? qDist(c.ad) / 10 : 0,
  };
}

/** Writes commands `from` up to but not including `to`. They must be numbered in a row. */
export function encodeInput(w: Writer, cmds: readonly Cmd[], from: number, to: number, ct: number, view: number): Uint8Array<ArrayBuffer> {
  w.reset();
  w.u8(B_INPUT);
  w.u8(to - from);
  w.u32(cmds[from].seq >>> 0);
  w.u32(ct >>> 0);
  w.u32(view >>> 0);
  for (let i = from; i < to; i++) {
    const c = cmds[i];
    const aims = c.cast || c.btn & BTN_AIM;
    w.u8((c.btn & 127) | (aims ? 128 : 0));
    w.u8(c.cast & 255);
    w.i8(qUnit(c.mx));
    w.i8(qUnit(c.mz));
    w.i16(qAngle(c.yaw));
    if (aims) {
      w.i16(qAngle(c.ay));
      w.i16(qPitch(c.ap));
      w.u16(qDist(c.ad));
    }
  }
  return w.done();
}

/** A hit is judged no further back than this. Past it, a slow connection is the attacker's cost, not the target's. */
export const REWIND_MAX_MS = 250;

export interface InputFrame {
  cmds: Cmd[];
  ct: number;
  view: number;
}

/** Null unless the frame is well formed from first byte to last. Never trust a client. */
export function decodeInput(data: Uint8Array): InputFrame | null {
  try {
    const r = new Reader(data);
    if (r.u8() !== B_INPUT) return null;
    const count = r.u8();
    if (count < 1 || count > MAX_CMDS) return null;
    const seq = r.u32();
    const ct = r.u32();
    const view = r.u32();
    const cmds: Cmd[] = [];
    for (let i = 0; i < count; i++) {
      const bits = r.u8();
      const cast = r.u8();
      const mx = r.i8();
      const mz = r.i8();
      const yaw = r.i16() / 1e4;
      const c: Cmd = { seq: (seq + i) | 0, mx: Math.max(-127, mx) / 127, mz: Math.max(-127, mz) / 127, yaw, btn: bits & 127, cast, ay: yaw, ap: 0, ad: 0 };
      if (bits & 128) {
        c.ay = r.i16() / 1e4;
        c.ap = Math.max(-1.5, Math.min(1.5, r.i16() / 1e4));
        c.ad = Math.min(200, r.u16() / 10);
      }
      cmds.push(c);
    }
    return r.left ? null : { cmds, ct, view };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- snapshots
//
// B_SNAP, sent to each player every server tick. Only what changed since the
// snapshot before is sent, which is safe because a WebSocket never drops or
// reorders: the reader always holds exactly what the writer last described.
//
//   u8   B_SNAP
//   u8   bit 0: keyframe. The reader forgets everything first. Always the first
//        snapshot on a connection.
//   uv   server time in ms, as an advance on the previous snapshot (from 0 on a keyframe)
//
//   You (MeState). uv mask, then the fields whose bit is set, in this order:
//     1     sv   a      advance on the previous value
//     2     3 f32  b[0..2]  position
//     4     3 f32  b[3..5]  velocity
//     8     u16  b[6]   flags
//     16    u16  hp
//     32    u8   fo
//     64    u8 mask of cooldowns, then u16 seconds*100 for each bit set (cd[0..6])
//     128   u16  mh, u16 sh
//     256   u8   gl
//     512   u16  sp*1000, u8 lk
//     1024  u16  og*100
//   Bits from 2048 up are free for new fields: add them to writeMe and readMe together.
//
//   Everyone else in view.
//   u16  number of rows. A row is sent only for something new or changed. No row
//        means "exactly as it was"; that is what lets the reader tell standing still
//        from a late packet.
//   each row:
//     uv   id
//     u8   mask
//       1   new to you: u8 kind + 1 (0 is a player, otherwise a creature kind), u8 rank.
//           All the other fields follow, and positions count from 0.
//       2   sv sv sv   x, y, z as an advance on the last value, in 1/128 m
//       4   u8   yaw, 256 steps to a turn
//       8   u8   health, percent
//       16  uv   flags
//       32  u8   element, 255 for none
//     Bits 64 and 128 are free: add them to writeRow and SnapView.read together.
//   uv   number of ids that left view or died, then that many uv ids
//
// A new kind of creature needs no change here: it is just a new `kind` number.

export const POS_Q = 128;
const YAW_Q = 256 / TURN;
export const qPos = (m: number) => Math.round(m * POS_Q);
export const qYaw = (r: number) => Math.round(r * YAW_Q) & 255;

/** What everyone nearby is told about one player or creature, already in wire units. */
export interface Pub {
  id: number;
  kind: number; // -1 for a player
  rank: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  hp: number;
  flags: number;
  el: number; // -1 for none
}

const R_NEW = 1;
const R_POS = 2;
const R_YAW = 4;
const R_HP = 8;
const R_FLAGS = 16;
const R_EL = 32;

/** One row: all of it when `old` is null, otherwise what changed. Returns false, having written nothing, if nothing did. */
export function writeRow(w: Writer, c: Pub, old: Pub | null): boolean {
  let mask = R_NEW | R_POS | R_YAW | R_HP | R_FLAGS | R_EL;
  if (old) {
    mask = (c.x !== old.x || c.y !== old.y || c.z !== old.z ? R_POS : 0) | (c.yaw !== old.yaw ? R_YAW : 0)
      | (c.hp !== old.hp ? R_HP : 0) | (c.flags !== old.flags ? R_FLAGS : 0) | (c.el !== old.el ? R_EL : 0);
    if (!mask) return false;
  }
  w.uv(c.id);
  w.u8(mask);
  if (mask & R_NEW) {
    w.u8(c.kind + 1);
    w.u8(c.rank);
  }
  if (mask & R_POS) {
    w.sv(c.x - (old ? old.x : 0));
    w.sv(c.y - (old ? old.y : 0));
    w.sv(c.z - (old ? old.z : 0));
  }
  if (mask & R_YAW) w.u8(c.yaw);
  if (mask & R_HP) w.u8(c.hp);
  if (mask & R_FLAGS) w.uv(c.flags);
  if (mask & R_EL) w.u8(c.el & 255);
  return true;
}

export const newMe = (): MeState => ({ a: 0, b: [0, 0, 0, 0, 0, 0, 0], hp: 0, mh: 0, sh: 0, fo: 0, gl: 0, sp: 0, lk: 0, cd: [0, 0, 0, 0, 0, 0, 0], og: 0 });

/** How many cooldowns MeState.cd holds. The mask is one byte, so there is room for one more. */
const CDS = 7;
const M_ACK = 1;
const M_POS = 2;
const M_VEL = 4;
const M_FLAGS = 8;
const M_HP = 16;
const M_FOCUS = 32;
const M_CDS = 64;
const M_MAX = 128;
const M_GLOW = 256;
const M_SPEED = 512;
const M_OVER = 1024;
const u16 = (v: number) => Math.max(0, Math.min(65535, Math.round(v)));
const u8 = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

/** Writes what changed in `me` since `base`, and leaves `base` holding what the reader now holds. */
export function writeMe(w: Writer, me: MeState, base: MeState) {
  const b = me.b;
  const o = base.b;
  const f = Math.fround;
  let cds = 0;
  for (let i = 0; i < CDS; i++) if (u16(me.cd[i] * 100) !== u16(base.cd[i] * 100)) cds |= 1 << i;
  const mask = (me.a !== base.a ? M_ACK : 0)
    | (f(b[0]) !== o[0] || f(b[1]) !== o[1] || f(b[2]) !== o[2] ? M_POS : 0)
    | (f(b[3]) !== o[3] || f(b[4]) !== o[4] || f(b[5]) !== o[5] ? M_VEL : 0)
    | (b[6] !== o[6] ? M_FLAGS : 0) | (u16(me.hp) !== base.hp ? M_HP : 0) | (u8(me.fo) !== base.fo ? M_FOCUS : 0) | (cds ? M_CDS : 0)
    | (u16(me.mh) !== base.mh || u16(me.sh) !== base.sh ? M_MAX : 0) | (u8(me.gl) !== base.gl ? M_GLOW : 0)
    | (u16(me.sp * 1000) !== u16(base.sp * 1000) || (me.lk ? 1 : 0) !== base.lk ? M_SPEED : 0) | (u16(me.og * 100) !== u16(base.og * 100) ? M_OVER : 0);
  w.uv(mask);
  if (mask & M_ACK) {
    w.sv(me.a - base.a);
    base.a = me.a;
  }
  if (mask & M_POS) for (let i = 0; i < 3; i++) w.f32((o[i] = f(b[i])));
  if (mask & M_VEL) for (let i = 3; i < 6; i++) w.f32((o[i] = f(b[i])));
  if (mask & M_FLAGS) w.u16((o[6] = b[6] & 65535));
  if (mask & M_HP) w.u16((base.hp = u16(me.hp)));
  if (mask & M_FOCUS) w.u8((base.fo = u8(me.fo)));
  if (mask & M_CDS) {
    w.u8(cds);
    for (let i = 0; i < CDS; i++) if (cds & (1 << i)) {
      const v = u16(me.cd[i] * 100);
      w.u16(v);
      base.cd[i] = v / 100;
    }
  }
  if (mask & M_MAX) {
    w.u16((base.mh = u16(me.mh)));
    w.u16((base.sh = u16(me.sh)));
  }
  if (mask & M_GLOW) w.u8((base.gl = u8(me.gl)));
  if (mask & M_SPEED) {
    const v = u16(me.sp * 1000);
    w.u16(v);
    base.sp = v / 1000;
    w.u8((base.lk = me.lk ? 1 : 0));
  }
  if (mask & M_OVER) {
    const v = u16(me.og * 100);
    w.u16(v);
    base.og = v / 100;
  }
}

export function readMe(r: Reader, me: MeState) {
  const mask = r.uv();
  const b = me.b;
  if (mask & M_ACK) me.a += r.sv();
  if (mask & M_POS) for (let i = 0; i < 3; i++) b[i] = r.f32();
  if (mask & M_VEL) for (let i = 3; i < 6; i++) b[i] = r.f32();
  if (mask & M_FLAGS) b[6] = r.u16();
  if (mask & M_HP) me.hp = r.u16();
  if (mask & M_FOCUS) me.fo = r.u8();
  if (mask & M_CDS) {
    const cds = r.u8();
    for (let i = 0; i < CDS; i++) if (cds & (1 << i)) me.cd[i] = r.u16() / 100;
  }
  if (mask & M_MAX) {
    me.mh = r.u16();
    me.sh = r.u16();
  }
  if (mask & M_GLOW) me.gl = r.u8();
  if (mask & M_SPEED) {
    me.sp = r.u16() / 1000;
    me.lk = r.u8();
  }
  if (mask & M_OVER) me.og = r.u16() / 100;
}

/** Starts a snapshot. Follow with writeMe, a u16 row count, the rows, and the ids that left. */
export function writeSnapHead(w: Writer, key: boolean, time: number, prev: number) {
  w.reset();
  w.u8(B_SNAP);
  w.u8(key ? 1 : 0);
  w.uv(key ? time : time - prev);
}

/** Another player or creature as the reader knows it. */
export interface Ent {
  id: number;
  kind: number; // -1 for a player
  rank: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  hp: number;
  flags: number;
  el: number;
  /** Server time of the snapshot that last changed its position or facing. */
  moved: number;
  /** True while this is the first row we have had for it. */
  fresh: boolean;
  qx: number;
  qy: number;
  qz: number;
}

/** The reading end of the snapshot stream: feed it every B_SNAP frame, in order. */
export class SnapView {
  /** Server time of the latest snapshot and of the one before it, ms. */
  time = 0;
  prev = 0;
  key = false;
  me: MeState = newMe();
  readonly ents = new Map<number, Ent>();
  /** Rows that arrived in the latest snapshot, and ids it said have left. Reused: read them before the next one. */
  readonly changed: Ent[] = [];
  readonly gone: number[] = [];
  /** How many snapshots have been read. */
  count = 0;

  /** False, with nothing changed that matters, if the frame is not a readable snapshot. */
  read(data: Uint8Array): boolean {
    try {
      const r = new Reader(data);
      if (r.u8() !== B_SNAP) return false;
      this.key = (r.u8() & 1) !== 0;
      this.changed.length = this.gone.length = 0;
      if (this.key) {
        for (const id of this.ents.keys()) this.gone.push(id);
        this.ents.clear();
        this.me = newMe();
        this.time = 0;
      }
      this.prev = this.time;
      const now = (this.time += r.uv());
      if (this.key) this.prev = now;
      readMe(r, this.me);
      for (let rows = r.u16(); rows > 0; rows--) {
        const id = r.uv();
        const mask = r.u8();
        let e = this.ents.get(id);
        if (mask & R_NEW) {
          if (e) this.gone.push(id);
          e = { id, kind: r.u8() - 1, rank: r.u8(), x: 0, y: 0, z: 0, yaw: 0, hp: 0, flags: 0, el: -1, moved: now, fresh: true, qx: 0, qy: 0, qz: 0 };
          this.ents.set(id, e);
        } else if (!e) throw new RangeError('row for something unknown');
        else e.fresh = false;
        if (mask & R_POS) {
          e.x = (e.qx += r.sv()) / POS_Q;
          e.y = (e.qy += r.sv()) / POS_Q;
          e.z = (e.qz += r.sv()) / POS_Q;
        }
        if (mask & R_YAW) e.yaw = r.u8() / YAW_Q;
        if (mask & R_HP) e.hp = r.u8();
        if (mask & R_FLAGS) e.flags = r.uv();
        if (mask & R_EL) {
          const el = r.u8();
          e.el = el === 255 ? -1 : el;
        }
        if (mask & (R_POS | R_YAW)) e.moved = now;
        this.changed.push(e);
      }
      for (let n = r.uv(); n > 0; n--) {
        const id = r.uv();
        if (this.ents.delete(id)) this.gone.push(id);
      }
      this.count++;
      return true;
    } catch {
      return false;
    }
  }
}
