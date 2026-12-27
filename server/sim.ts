import type { FactionEventKind } from '../shared/account.ts';
import { newBody, stepBody, STEP, type Body, type Cmd, type Mods, type Wall } from '../shared/physics.ts';
import {
  BRACE_SPEED, CAST_DODGE, CAST_ULT, CHANNEL_SPEED, dmgMulAt, FOCUS_REGEN, GALE, MAX_FOCUS, MAX_LEVEL, maxHpAt, MOVES, SLOT_LEVELS, slotOf, TIDE, xpToNext,
} from '../shared/moves.ts';
import {
  CLOAKS, F_BRACE, F_BURN, F_DEAD, F_GLIDE, F_GROUND, F_HIDE, F_MARK, F_OVERGLOW, F_ROOT, F_SAFE, F_SHIELD, F_SLOW, F_SOAK, F_STUN, F_SWIM,
  HATS, MAX_PLAYERS, NAME_RE, PROTOCOL, unpackCmd, VIEW_RADIUS,
  type Ev, type Look, type MeState, type RosterEntry, type ServerMsg,
} from '../shared/protocol.ts';
import { HEARTH_R, HEARTH_Y, inHearth, WorldGen } from '../shared/world.ts';
import { steer, type Tether, type Trap } from './arts.ts';
import { castMove, dodge, overglow, tickCombat, tickStatus, type Shot, type Zone } from './combat.ts';
import { Gloam, type Mob } from './gloam.ts';
import { Netcode, type StampedCmd } from './netcode.ts';
import { Social, type Duel } from './social.ts';
import type { PlayerRec, Store } from './store.ts';

export interface Conn {
  send(data: string | Uint8Array<ArrayBuffer>): void;
  close(code?: number, reason?: string): void;
}

/** All times are simulation seconds; a status is active while its time is in the future. */
export interface Status {
  burn: number;
  burnDps: number;
  burnSrc: number;
  burnTick: number;
  soak: number;
  slow: number;
  root: number;
  stun: number;
  ccFree: number;
  shield: number;
  shieldEnd: number;
  haste: number;
  iframe: number;
  /** First damaging hit avoided before this time refunds the dodge. */
  perfectUntil: number;
  overglow: number;
  rx: number;
  /** branded until this time, by this unit */
  mark: number;
  markSrc: number;
  /** a creature lying buried */
  hide: number;
  /** braced: the next hit before this time is thrown back */
  counter: number;
  /** holding a beam until this time */
  chan: number;
}

export const newStatus = (): Status => ({
  burn: 0, burnDps: 0, burnSrc: 0, burnTick: 0, soak: 0, slow: 0, root: 0, stun: 0, ccFree: 0,
  shield: 0, shieldEnd: 0, haste: 0, iframe: 0, perfectUntil: 0, overglow: 0, rx: 0, mark: 0, markSrc: 0, hide: 0, counter: 0, chan: 0,
});

export interface Unit {
  id: number;
  b: Body;
  yaw: number;
  hp: number;
  maxHp: number;
  dead: boolean;
  st: Status;
  radius: number;
  height: number;
  /** who damaged this unit recently: unit id -> time */
  hurtBy: Map<number, number>;
}

export interface Player extends Unit {
  kind: 'player';
  conn: Conn;
  rec: PlayerRec;
  dirty: boolean;
  queue: StampedCmd[];
  budget: number;
  ack: number;
  lastCmd: number;
  focus: number;
  glow: number;
  cds: Map<string, number>;
  lastHurt: number;
  respawnAt: number;
  recallAt: number;
  recallX: number;
  recallZ: number;
  recallHome: boolean;
  combatUntil: number;
  combatSent: number;
  combatWarnAt: number;
  inSafe: boolean;
  ip: string;
  streak: number;
  duel: Duel | null;
  invites: Set<string>;
  challenge: { from: number; until: number } | null;
  chatBudget: number;
  ev: string[];
}

export interface Session {
  conn: Conn;
  player: Player | null;
  joining: boolean;
  gone: boolean;
  ip: string;
}

const IDLE: Pick<Cmd, 'mx' | 'mz' | 'btn'> = { mx: 0, mz: 0, btn: 0 };
/** Commands allowed to wait for next tick's budget before the oldest is dropped. */
const BACKLOG = 2;
/** Reconnect within this long and you carry on where you were, not from the Hearth. */
const RESUME_SECS = 45;
const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

const randomId = (bytes: number) =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, '0')).join('');

async function hashToken(token: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}

export class Sim {
  readonly gen: WorldGen;
  readonly store: Store;
  readonly realm: string;
  now = 0;
  epoch = Date.now();
  players = new Map<number, Player>();
  mobs = new Map<number, Mob>();
  shots = new Map<number, Shot>();
  zones = new Map<number, Zone>();
  tethers = new Map<number, Tether>();
  traps = new Map<number, Trap>();
  walls: (Wall & { id: number; ends: number })[] = [];
  gloam: Gloam;
  social: Social;
  net: Netcode;
  /** Optional hook wired by the Worker to mirror Factions events to Convex. */
  onFactionEvent?: (kind: FactionEventKind, summary: string, guildTag?: string, amount?: number) => void;
  private nextId = 1;
  /** Where people were when their connection dropped, by player id, so coming straight back carries on. */
  private parked = new Map<string, { p: Player; at: number }>();

  constructor(gen: WorldGen, store: Store, realm: string) {
    this.gen = gen;
    this.store = store;
    this.realm = realm;
    this.gloam = new Gloam(this);
    this.social = new Social(this);
    this.net = new Netcode(this);
  }

  id() {
    return this.nextId++;
  }

  // ---------------------------------------------------------------- sessions

  connect(conn: Conn, ip = ''): Session {
    return { conn, player: null, joining: false, gone: false, ip: ip.trim().toLowerCase() };
  }

  disconnect(s: Session) {
    s.gone = true;
    const p = s.player;
    s.player = null;
    if (p) this.remove(p);
  }

  private remove(p: Player) {
    if (!this.players.has(p.id)) return;
    const combatLogged = p.combatUntil > this.now && !p.dead && !p.duel;
    this.social.left(p);
    if (combatLogged) this.social.combatLog(p);
    this.store.save(p.rec);
    this.players.delete(p.id);
    this.net.forget(p.id);
    if (!p.dead && !p.duel && !combatLogged) this.parked.set(p.rec.pid, { p, at: this.now });
    this.broadcast({ t: 'roster', del: [p.id] });
    this.social.pushGuild(p.rec.gid);
  }

  /** A binary frame: movement commands, many times a second. Everything else is JSON, below. */
  binary(s: Session, data: Uint8Array) {
    if (s.player) this.net.frame(s.player, data);
  }

  async message(s: Session, raw: string) {
    if (raw.length > 4096) return;
    let m: any;
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    if (!m || typeof m !== 'object') return;
    if (m.t === 'ping') return void s.conn.send(JSON.stringify({ t: 'pong', c: Number(m.c) || 0 }));
    if (!s.player) {
      if (m.t === 'hello' && !s.joining) await this.hello(s, m);
      return;
    }
    const p = s.player;
    switch (m.t) {
      case 'i':
        if (!Array.isArray(m.c)) return;
        for (const w of m.c.slice(0, 12)) {
          const c = unpackCmd(w);
          const last = p.queue.length ? p.queue[p.queue.length - 1].seq : p.ack;
          if (c && c.seq > last && p.queue.length < 24) p.queue.push(c);
        }
        break;
      case 'el':
        this.swapElement(p, Number(m.e));
        break;
      case 'use':
        this.social.use(p);
        break;
      case 'home':
        this.social.recall(p);
        break;
      case 'chat':
        this.social.chat(p, m.ch === 'guild' ? 'guild' : 'all', String(m.m ?? ''));
        break;
      case 'guild':
        this.social.guildOp(p, m);
        break;
      case 'duel':
        this.social.duelOp(p, String(m.op), Number(m.id));
        break;
      case 'top':
        this.social.sendTop(p);
        break;
    }
  }

  private async hello(s: Session, m: any) {
    const fail = (msg: string, fatal = false) => this.sendTo(s.conn, { t: 'err', m: msg, fatal });
    if (m.v !== PROTOCOL) return fail('This page is out of date. Refresh to update.', true);
    s.joining = true;
    try {
      let rec: PlayerRec | null = null;
      let token: string | undefined;
      const look: Look = {
        c: Math.min(CLOAKS.length - 1, Math.max(0, m.look?.c | 0)),
        h: Math.min(HATS - 1, Math.max(0, m.look?.h | 0)),
      };
      if (typeof m.token === 'string' && m.token.length === 48) rec = this.store.byToken(await hashToken(m.token));
      const returning = rec ? [...this.players.values()].find((q) => q.rec.pid === rec!.pid) : undefined;
      if (!returning && this.players.size >= MAX_PLAYERS) return fail('This realm is full. Try another realm name.');
      if (s.ip) {
        const dup = [...this.players.values()].find((q) => q.ip === s.ip && (!returning || q.rec.pid !== returning.rec.pid));
        if (dup) {
          fail('Only one player per IP address can play at a time.', true);
          s.conn.close(4002, 'ip-in-use');
          return;
        }
      }
      if (rec) {
        // Same save opened twice: the newest tab wins.
        if (returning) {
          this.remove(returning);
          this.sendTo(returning.conn, { t: 'err', m: 'You joined from another tab.', fatal: true });
          returning.conn.close(4001, 'replaced');
          rec = structuredClone(returning.rec);
        }
        rec.look = look;
      } else {
        const name = String(m.name ?? '').normalize('NFC').trim().replace(/\s+/g, ' ');
        if (!NAME_RE.test(name)) return fail('Names are 2 to 16 letters, numbers, spaces or dashes.');
        token = randomId(24);
        const hash = await hashToken(token);
        // Checked after the last await so two joins cannot both claim a name.
        if (this.store.nameTaken(name)) return fail(`Someone here is already called ${name}.`);
        const el = Math.min(4, Math.max(0, m.el | 0));
        rec = { pid: randomId(8), name, look, el, att: 1 << el, lvl: 1, xp: 0, kills: 0, deaths: 0, wins: 0, gid: '', spoils: 0, power: 10 };
        this.store.create(rec, hash);
      }
      rec.spoils ??= 0;
      rec.power ??= 10;
      if (s.gone) return;
      const a = Math.random() * Math.PI * 2;
      const x = Math.sin(a) * 9;
      const z = Math.cos(a) * 9;
      const p: Player = {
        kind: 'player', id: this.id(), conn: s.conn, rec, dirty: false,
        b: newBody(x, this.gen.groundAt(x, z), z), yaw: a, hp: maxHpAt(rec.lvl), maxHp: maxHpAt(rec.lvl), dead: false,
        st: newStatus(), radius: 0.55, height: 1.9, hurtBy: new Map(),
        queue: [], budget: 6, ack: 0, lastCmd: this.now, focus: MAX_FOCUS, glow: 0, cds: new Map(), lastHurt: -99,
        respawnAt: 0, recallAt: 0, recallX: 0, recallZ: 0, recallHome: false, combatUntil: -99, combatSent: 0, combatWarnAt: -99, inSafe: inHearth(x, z), ip: s.ip,
        streak: 0, duel: null, invites: new Set(), challenge: null, chatBudget: 5, ev: [],
      };
      // Back within a short while of dropping out: same place, same health, same cooldowns.
      const was = this.parked.get(rec.pid);
      this.parked.delete(rec.pid);
      if (was && this.now - was.at < RESUME_SECS) {
        const o = was.p;
        Object.assign(p, { b: o.b, yaw: o.yaw, hp: Math.min(p.maxHp, o.hp), st: o.st, focus: o.focus, glow: o.glow, cds: o.cds, lastHurt: o.lastHurt, hurtBy: o.hurtBy, streak: o.streak, inSafe: inHearth(o.b.x, o.b.z) });
      }
      this.social.adopt(p);
      this.players.set(p.id, p);
      s.player = p;
      this.send(p, {
        t: 'welcome', id: p.id, pid: rec.pid, token, realm: this.realm, seed: this.gen.seed, epoch: this.epoch,
        features: { factions: true, perfectDodge: true },
        roster: [...this.players.values()].map((q) => this.rosterEntry(q)), beacons: this.social.beaconViews(), drops: this.social.dropViews(),
      });
      this.pushProgress(p);
      this.broadcast({ t: 'roster', add: [this.rosterEntry(p)] });
      this.social.pushGuild(rec.gid);
      if (token) this.toast(p, 'Follow a coloured light to its shrine to learn another element.');
    } finally {
      s.joining = false;
    }
  }

  // ------------------------------------------------------------------- sends

  private sendTo(c: Conn, m: ServerMsg) {
    try {
      c.send(JSON.stringify(m));
    } catch {
      /* socket already closing; disconnect() will follow */
    }
  }
  send(p: Player, m: ServerMsg) {
    this.sendTo(p.conn, m);
  }
  broadcast(m: ServerMsg) {
    for (const p of this.players.values()) this.sendTo(p.conn, m);
  }
  toast(p: Player, m: string, k?: 'good' | 'bad' | 'big') {
    this.send(p, { t: 'toast', m, k });
  }
  /** Queue a combat event for everyone close enough to see it. */
  emit(x: number, z: number, ev: Ev) {
    const s = JSON.stringify(ev, (_k, v) => (typeof v === 'number' ? r2(v) : v));
    for (const p of this.players.values())
      if (Math.abs(p.b.x - x) < VIEW_RADIUS && Math.abs(p.b.z - z) < VIEW_RADIUS) p.ev.push(s);
  }
  rosterEntry(p: Player): RosterEntry {
    const g = this.social.guilds.get(p.rec.gid);
    return { id: p.id, name: p.rec.name, look: p.rec.look, lvl: p.rec.lvl, tag: g?.tag ?? '', col: g?.col ?? 0, kills: p.rec.kills, streak: p.streak };
  }
  pushRoster(p: Player) {
    this.broadcast({ t: 'roster', add: [this.rosterEntry(p)] });
  }
  pushProgress(p: Player) {
    const r = p.rec;
    p.dirty = true;
    this.send(p, {
      t: 'prog',
      p: {
        lvl: r.lvl, xp: r.xp, need: xpToNext(r.lvl), el: r.el, att: r.att, kills: r.kills, deaths: r.deaths, wins: r.wins, gid: r.gid,
        spoils: Math.max(0, Math.floor(r.spoils ?? 0)), power: Math.round(r.power ?? 10), maxPower: 10,
      },
    });
  }

  // ---------------------------------------------------------------- gameplay

  unit(id: number): Player | Mob | undefined {
    return this.players.get(id) ?? this.mobs.get(id);
  }
  *units(): Iterable<Player | Mob> {
    yield* this.players.values();
    yield* this.mobs.values();
  }

  giveXp(p: Player, amount: number) {
    const r = p.rec;
    if (r.lvl >= MAX_LEVEL) return;
    r.xp += Math.round(amount);
    let up = false;
    const from = r.lvl;
    while (r.lvl < MAX_LEVEL && r.xp >= xpToNext(r.lvl)) {
      r.xp -= xpToNext(r.lvl);
      r.lvl++;
      up = true;
    }
    if (up) {
      p.maxHp = maxHpAt(r.lvl);
      if (!p.dead) p.hp = p.maxHp;
      this.toast(p, `Level ${r.lvl}`, 'big');
      // Some levels open one more move in every element.
      SLOT_LEVELS.forEach((at, slot) => {
        if (at > from && at <= r.lvl) this.toast(p, `New move: ${MOVES[r.el][slot].name}. Every element has one waiting.`, 'good');
      });
      this.pushRoster(p);
    }
    this.pushProgress(p);
  }

  dmgMul(p: Player) {
    return p.duel ? 1 : dmgMulAt(p.rec.lvl);
  }

  hasElement(p: Player, el: number) {
    return (p.rec.att & (1 << el)) !== 0 || p.st.overglow > this.now;
  }

  swapElement(p: Player, el: number) {
    if (!Number.isInteger(el) || el < 0 || el > 4 || el === p.rec.el || !this.hasElement(p, el)) return;
    p.rec.el = el;
    this.pushProgress(p);
  }

  mods(p: Player): Mods {
    const n = this.now;
    const s = p.st;
    let speed = 1;
    if (s.slow > n) speed *= 0.55;
    if (s.haste > n) speed *= 1.3;
    if (s.shieldEnd > n && s.shield > 0) speed *= 0.85;
    if (s.overglow > n) speed *= 1.12;
    if (s.chan > n) speed *= CHANNEL_SPEED;
    if (s.counter > n) speed *= BRACE_SPEED;
    const locked = s.stun > n || s.root > n || p.duel?.phase === 'count';
    return { speed, locked, tide: p.rec.el === TIDE, gale: p.rec.el === GALE };
  }

  teleport(p: Player, x: number, z: number) {
    p.b = newBody(x, this.gen.groundAt(x, z), z);
    p.queue.length = 0;
    p.recallAt = 0;
    p.recallHome = false;
    p.inSafe = inHearth(x, z);
    this.net.jumped(p);
  }

  revive(p: Player, x: number, z: number) {
    p.dead = false;
    p.hp = p.maxHp;
    p.focus = MAX_FOCUS;
    p.st = newStatus();
    p.st.iframe = this.now + 2;
    p.hurtBy.clear();
    this.teleport(p, x, z);
  }

  private runCmd(p: Player, c: StampedCmd) {
    p.ack = c.seq;
    p.lastCmd = this.now;
    if (p.dead) return;
    const m = this.mods(p);
    if (c.cast && p.st.stun <= this.now && p.duel?.phase !== 'count') {
      p.recallAt = 0;
      if (c.cast === CAST_ULT) overglow(this, p);
      else if (c.cast === CAST_DODGE) dodge(this, p, c, m);
      else {
        // Judge the cast against the world as its caster saw it, then put everyone back.
        this.net.rewind(p, c);
        try {
          castMove(this, p, slotOf(c.cast), c);
        } finally {
          this.net.restore();
        }
      }
    }
    steer(p, c);
    p.yaw = c.yaw;
    stepBody(p.b, c, m, this.gen, this.walls, STEP);
    if (p.combatUntil > this.now && !p.inSafe && inHearth(p.b.x, p.b.z)) {
      const r = Math.hypot(p.b.x, p.b.z) || 1;
      const nx = p.b.x / r;
      const nz = p.b.z / r;
      const edge = HEARTH_R + 0.4;
      p.b.x = nx * edge;
      p.b.z = nz * edge;
      const inward = p.b.vx * nx + p.b.vz * nz;
      if (inward < 0) {
        p.b.vx -= inward * nx;
        p.b.vz -= inward * nz;
      }
      this.net.jumped(p);
      if (this.now - p.combatWarnAt > 2) {
        p.combatWarnAt = this.now;
        this.toast(p, 'You cannot enter the Hearth while in combat!', 'bad');
      }
    } else p.inSafe = inHearth(p.b.x, p.b.z);
    this.net.stepped(p, c);
  }

  tick(dt: number) {
    this.now += dt;
    this.epoch = Date.now();
    if (this.walls.length) this.walls = this.walls.filter((w) => w.ends > this.now);

    for (const p of this.players.values()) {
      // A client may only spend as many steps as real time has produced.
      p.budget = Math.min(10, p.budget + (dt / STEP) * 1.04);
      while (p.queue.length && p.budget >= 1) {
        p.budget--;
        this.runCmd(p, p.queue.shift()!);
      }
      // Commands still waiting once the budget is spent can never catch up, and left alone
      // they would hold back every command behind them. Let the oldest go, but not a cast it carried.
      while (p.queue.length > BACKLOG) {
        const old = p.queue.shift()!;
        const next = p.queue[0];
        p.ack = old.seq;
        if (old.cast && !next.cast) Object.assign(next, { cast: old.cast, ay: old.ay, ap: old.ap, ad: old.ad });
      }
      // Silent client (idle, or lagging): keep physics honest without its input.
      if (!p.dead && this.now - p.lastCmd > 0.25 && p.budget >= 1) {
        p.budget--;
        stepBody(p.b, IDLE, this.mods(p), this.gen, this.walls, STEP);
        this.net.stepped(p, null);
      }
      this.tickPlayer(p, dt);
    }
    this.gloam.tick(dt);
    tickCombat(this, dt);
    this.social.tick(dt);
    this.flush();
  }

  private tickPlayer(p: Player, dt: number) {
    const n = this.now;
    p.chatBudget = Math.min(5, p.chatBudget + dt * 0.7);
    if (p.dead) {
      if (n >= p.respawnAt) this.social.respawn(p);
      return;
    }
    tickStatus(this, p);
    p.focus = Math.min(MAX_FOCUS, p.focus + FOCUS_REGEN * dt * (p.st.overglow > n ? 2.2 : 1));
    const safe = inHearth(p.b.x, p.b.z);
    if (p.hp < p.maxHp) {
      if (safe) p.hp = Math.min(p.maxHp, p.hp + 24 * dt);
      else if (n - p.lastHurt > 6 && !p.duel) p.hp = Math.min(p.maxHp, p.hp + 7 * dt);
    }
    if (p.combatUntil > -99 && p.combatUntil <= n) {
      p.combatUntil = -99;
      p.combatSent = 0;
      this.send(p, { t: 'combat', secs: 0 });
    }
    const curPow = p.rec.power ?? 10;
    if (curPow < 10) {
      const before = Math.round(curPow);
      const next = Math.min(10, curPow + dt / 120);
      p.rec.power = next;
      if (Math.round(next) !== before) {
        this.pushProgress(p);
        this.social.pushGuild(p.rec.gid);
      }
    }
    if (p.st.overglow <= n && !(p.rec.att & (1 << p.rec.el))) {
      p.rec.el = 31 - Math.clz32(p.rec.att);
      this.pushProgress(p);
    }
  }

  flags(u: Unit): number {
    const n = this.now;
    const s = u.st;
    return (u.b.ground ? F_GROUND : 0) | (u.b.glide ? F_GLIDE : 0) | (u.b.swim ? F_SWIM : 0) | (u.dead ? F_DEAD : 0)
      | (s.burn > n ? F_BURN : 0) | (s.soak > n ? F_SOAK : 0) | (s.stun > n ? F_STUN : 0) | (s.root > n ? F_ROOT : 0) | (s.slow > n ? F_SLOW : 0)
      | (s.shield > 0 && s.shieldEnd > n ? F_SHIELD : 0) | (s.overglow > n ? F_OVERGLOW : 0)
      | (s.mark > n ? F_MARK : 0) | (s.hide > n ? F_HIDE : 0) | (s.counter > n ? F_BRACE : 0);
  }

  private flush() {
    for (const p of this.players.values()) {
      if (!p.ev.length) continue;
      try {
        p.conn.send(`{"t":"e","e":[${p.ev.join(',')}]}`);
      } catch {
        /* closing */
      }
      p.ev.length = 0;
    }
    this.net.flush();
    if (this.parked.size) for (const [pid, v] of this.parked) if (this.now - v.at > RESUME_SECS) this.parked.delete(pid);
  }

  me(p: Player): MeState {
    const b = p.b;
    const n = this.now;
    const m = this.mods(p);
    const cd = (k: string) => r2(Math.max(0, (p.cds.get(k) ?? 0) - n));
    const el = p.rec.el;
    return {
      a: p.ack,
      b: [r3(b.x), r3(b.y), r3(b.z), r3(b.vx), r3(b.vy), r3(b.vz), this.flags(p) | (inHearth(b.x, b.z) ? F_SAFE : 0)],
      hp: Math.ceil(p.hp), mh: p.maxHp, sh: p.st.shieldEnd > n ? Math.ceil(p.st.shield) : 0,
      fo: Math.floor(p.focus), gl: Math.floor(p.glow), sp: r3(m.speed), lk: m.locked ? 1 : 0,
      cd: [cd(el + ':0'), cd(el + ':1'), cd(el + ':2'), cd(el + ':3'), cd('dodge'), cd(el + ':4'), cd(el + ':5')],
      og: r2(Math.max(0, p.st.overglow - n)),
    };
  }

  /** Write anything that changed. Called on a timer and when the world goes to sleep. */
  saveAll() {
    for (const p of this.players.values())
      if (p.dirty) {
        p.dirty = false;
        this.store.save(p.rec);
      }
    this.social.saveScores();
  }

  /** Where someone stands when nothing better is available. */
  hearthSpot(): [number, number, number] {
    const a = Math.random() * Math.PI * 2;
    return [Math.sin(a) * 9, HEARTH_Y, Math.cos(a) * 9];
  }
}
