import { newBody, stepBody } from '../shared/physics.ts';
import {
  ACT_BURY, ACT_CALL, ACT_CHARGE, ACT_DAZE, ACT_DRAIN, ACT_ERUPT, ACT_LOB, ACT_LUNGE, ACT_MEND, ACT_NOVA, ACT_RUSH, ACT_SLAM, ACT_SPIT, ACT_SWEEP,
  CHARGE_LENGTH, CHARGE_SPEED, CHARGE_WINDUP, DUMMY, ERUPT_RADIUS, ERUPT_WINDUP, GLASSHORN, GLOAMLING, HULK, KNOT, KNOTLING, MEND_WINDUP, MENDMOTH, MOBS, NIGHTMAW,
  rankAt, rankDmg, rankHp, RIMEBACK, SLAM_WINDUP, SPITTER, SWEEP_RANGE, SWEEP_WINDUP, UNDERLURK, WICKEATER, type MobDef,
} from '../shared/mobs.ts';
import { MOB_CHARGE, MOB_DRAIN, MOB_ERUPT, MOB_MEND, MOB_SWEEP } from '../shared/moves.ts';
import { DAY_SECONDS } from '../shared/protocol.ts';
import { COPPER, DUNES, FROST, HEARTH_R, inHearth, MEADOW, MIRE, RING, type Landmark } from '../shared/world.ts';
import { addTether } from './arts.ts';
import { area, canHurt, mobLob, mobNova, mobSlam, mobSpit, mobSweep, sees, strike, tickStatus } from './combat.ts';
import { newStatus, type Player, type Sim, type Unit } from './sim.ts';

export interface Mob extends Unit {
  kind: 'mob';
  mob: number;
  def: MobDef;
  rank: number;
  target: number;
  homeX: number;
  homeZ: number;
  wx: number;
  wz: number;
  wanderAt: number;
  readyAt: number;
  windup: number; // act lands at this time, 0 when idle
  act: number;
  lonely: number;
  /** charging until this time, 0 otherwise */
  rush: number;
  rushX: number;
  rushZ: number;
  rushHit: Set<number>;
  /** who a Mendmoth has chosen to mend */
  friend: number;
  /** when it last had someone to fight */
  calm: number;
  /** a buried creature that has been hit */
  stirred: boolean;
  /** one-off tricks, already used */
  spent: boolean;
  drainAt: number;
}

const RUN = 8.6;
const MAX_MOBS = 240;
const BOSS_EVERY = 540;
const BOSS_LIFE = 480;
const ELITE_EVERY = 420;
const ELITE_LIFE = 300;
/** Players this close to a Wickeater see it on their boss bar. */
const ELITE_SIGHT = 260;

// What grows where: [kind, weight, lowest rank]. Rank rises with distance from the
// Hearth, so each land starts with its own creature and picks up more further out.
const SPAWNS: Record<number, [number, number, number][]> = {
  [MEADOW]: [[GLOAMLING, 44, 0], [SPITTER, 24, 0], [KNOT, 14, 0], [GLASSHORN, 10, 1], [MENDMOTH, 8, 1]],
  [COPPER]: [[GLOAMLING, 32, 0], [UNDERLURK, 26, 0], [SPITTER, 16, 0], [MENDMOTH, 14, 0], [KNOT, 12, 1]],
  [DUNES]: [[GLASSHORN, 34, 0], [GLOAMLING, 24, 0], [UNDERLURK, 18, 0], [SPITTER, 12, 0], [RIMEBACK, 12, 1]],
  [FROST]: [[RIMEBACK, 30, 0], [GLOAMLING, 26, 0], [MENDMOTH, 18, 0], [SPITTER, 12, 0], [GLASSHORN, 14, 1]],
  [MIRE]: [[KNOT, 30, 0], [SPITTER, 26, 0], [UNDERLURK, 22, 0], [GLOAMLING, 16, 0], [MENDMOTH, 6, 1]],
};

/** 0 at noon, 1 at midnight. The client computes the same thing for the sky. */
export function darkness(epochMs: number) {
  const phase = ((epochMs / 1000) % DAY_SECONDS) / DAY_SECONDS;
  return 0.5 - 0.5 * Math.cos((phase - 0.5) * Math.PI * 2);
}

export function killMob(sim: Sim, m: Mob) {
  if (m.mob === DUMMY) {
    m.hp = m.maxHp;
    return;
  }
  m.dead = true;
  sim.mobs.delete(m.id);
  let last = 0;
  let killer = 0;
  for (const [id, t] of m.hurtBy) {
    const p = sim.players.get(id);
    if (!p || sim.now - t > 20) continue;
    if (t >= last) {
      last = t;
      killer = id;
    }
    sim.giveXp(p, m.def.xp * (1 + m.rank * 0.25));
    const spoils = m.mob === NIGHTMAW ? 80 : Math.max(4, Math.round(m.def.xp / 3));
    sim.social.addSpoils(p, spoils);
    p.glow = Math.min(100, p.glow + (m.mob === HULK ? 14 : m.mob === WICKEATER ? 20 : 4));
  }
  sim.emit(m.b.x, m.b.z, ['k', m.id, killer]);
  if (m.mob === KNOT) sim.gloam.brood(m, 3, killer, 0.9);
  if (m.mob === NIGHTMAW) sim.gloam.bossDown(m);
  if (m.mob === WICKEATER) sim.gloam.eliteDown(m);
}

export class Gloam {
  private sim: Sim;
  private spawnIn = 1;
  private half = false;
  private carry = 0;
  boss: Mob | null = null;
  private bossPlace = '';
  private bossAt = 150;
  private bossEnds = 0;
  private bossPing = 0;
  elite: Mob | null = null;
  private elitePlace = '';
  private eliteAt = 100;
  private eliteEnds = 0;
  private elitePing = 0;
  private eliteSeen = new Set<number>();

  constructor(sim: Sim) {
    this.sim = sim;
  }

  spawn(kind: number, x: number, z: number, rank = rankAt(x, z)): Mob {
    const def = MOBS[kind];
    const hp = def.hp * (kind === DUMMY ? 1 : rankHp(rank));
    const m: Mob = {
      kind: 'mob', mob: kind, def, rank, id: this.sim.id(), b: newBody(x, this.sim.gen.groundAt(x, z), z), yaw: Math.random() * 6.28,
      hp, maxHp: hp, dead: false, st: newStatus(), radius: def.radius, height: def.height, hurtBy: new Map(),
      target: 0, homeX: x, homeZ: z, wx: x, wz: z, wanderAt: 0, readyAt: this.sim.now + 0.8, windup: 0, act: 0, lonely: 0,
      rush: 0, rushX: 0, rushZ: 0, rushHit: new Set(), friend: 0, calm: this.sim.now, stirred: false, spent: false, drainAt: 0,
    };
    // Underlurks start out buried.
    if (kind === UNDERLURK) m.st.hide = Infinity;
    this.sim.mobs.set(m.id, m);
    return m;
  }

  provoke(m: Mob, src: Unit) {
    if (!m.target && this.sim.players.has(src.id)) m.target = src.id;
    if (m.st.hide > this.sim.now) m.stirred = true;
  }

  /** Small ones thrown out of a bigger one. */
  brood(m: Mob, n: number, target: number, wait: number) {
    const off = Math.random() * 6.28;
    for (let i = 0; i < n; i++) {
      const a = off + (i / n) * Math.PI * 2;
      const k = this.spawn(KNOTLING, m.b.x + Math.sin(a) * (m.radius + 0.3), m.b.z + Math.cos(a) * (m.radius + 0.3), m.rank);
      k.b.y = Math.max(k.b.y, m.b.y);
      k.b.vx = Math.sin(a) * 7;
      k.b.vz = Math.cos(a) * 7;
      k.b.vy = 6;
      k.b.ground = false;
      k.yaw = a;
      k.target = target;
      k.readyAt = this.sim.now + wait;
    }
  }

  tick(dt: number) {
    const sim = this.sim;
    if (!sim.players.size) return;
    this.spawnIn -= dt;
    if (this.spawnIn <= 0) {
      this.spawnIn = 1;
      this.populate();
    }
    this.tickBoss();
    this.tickElite();
    // Creatures think and move at half rate. Nobody can tell.
    this.carry += dt;
    this.half = !this.half;
    if (this.half) return;
    const step = Math.min(0.1, this.carry);
    this.carry = 0;
    for (const m of [...sim.mobs.values()]) {
      if (m.dead) continue;
      tickStatus(sim, m);
      if (!m.dead) this.think(m, step);
    }
  }

  private populate() {
    const sim = this.sim;
    const night = darkness(sim.epoch);
    const ps = [...sim.players.values()];
    let dummies = 0;
    for (const m of [...sim.mobs.values()]) {
      if (m.mob === DUMMY) {
        dummies++;
        continue;
      }
      if (m.def.boss) continue;
      const close = ps.some((p) => Math.hypot(p.b.x - m.b.x, p.b.z - m.b.z) < 115);
      m.lonely = close ? 0 : m.lonely + 1;
      if (m.lonely > 6) sim.mobs.delete(m.id);
    }
    if (!dummies) for (const x of [-9, 0, 9]) this.spawn(DUMMY, x, 54, 0);

    for (const p of ps) {
      if (p.dead || p.duel || sim.mobs.size >= MAX_MOBS || Math.hypot(p.b.x, p.b.z) < HEARTH_R - 12) continue;
      const den = sim.gen.landmarksNear(p.b.x, p.b.z, 75).find((m) => m.kind === 'den');
      const want = Math.round(4 + night * 4 + (den ? 3 : 0));
      const near = [...sim.mobs.values()].filter((m) => Math.hypot(p.b.x - m.b.x, p.b.z - m.b.z) < 78);
      if (near.length >= want) continue;
      for (let i = 0; i < 6; i++) {
        const a = Math.random() * Math.PI * 2;
        const d = 28 + Math.random() * 34;
        const cx = den && Math.random() < 0.6 ? den.x : p.b.x;
        const cz = cx === p.b.x ? p.b.z : den!.z;
        const x = cx + Math.sin(a) * d * (cx === p.b.x ? 1 : 0.4);
        const z = cz + Math.cos(a) * d * (cx === p.b.x ? 1 : 0.4);
        if (Math.hypot(x, z) < HEARTH_R + 18 || Math.hypot(x - RING.x, z - RING.z) < RING.r + 10) continue;
        if (ps.some((q) => Math.hypot(q.b.x - x, q.b.z - z) < 20)) continue;
        if (sim.gen.groundAt(x, z) < 0.5 || sim.gen.slopeAt(x, z) > 1) continue;
        this.spawn(this.choose(x, z, near, !!den), x, z);
        break;
      }
    }
  }

  /** Which creature grows at this spot. */
  private choose(x: number, z: number, near: Mob[], den: boolean): number {
    const count = (k: number) => near.filter((m) => m.mob === k).length;
    if (Math.random() < (den ? 0.2 : 0.05) && count(HULK) < 2) return HULK;
    const rank = rankAt(x, z);
    // A Mendmoth needs someone to mend, and two is plenty.
    const moth = count(MENDMOTH) < 2 && near.some((m) => m.mob !== MENDMOTH && m.mob !== DUMMY);
    const table = SPAWNS[this.sim.gen.climate(x, z).biome].filter(([k, , min]) => rank >= min && (k !== MENDMOTH || moth));
    let roll = Math.random() * table.reduce((a, r) => a + r[1], 0);
    for (const [k, w] of table) if ((roll -= w) < 0) return k;
    return GLOAMLING;
  }

  // ------------------------------------------------------------------- boss

  private tickBoss() {
    const sim = this.sim;
    if (this.boss) {
      if (sim.now > this.bossEnds) {
        sim.mobs.delete(this.boss.id);
        this.boss = null;
        this.bossAt = sim.now + BOSS_EVERY / 2;
        sim.broadcast({ t: 'boss', x: 0, z: 0, hp: 0, name: 'Nightmaw', place: '' });
        sim.broadcast({ t: 'toast', m: 'The Nightmaw sinks back into the dark.' });
      } else if (sim.now > this.bossPing) this.announce(this.boss);
      return;
    }
    if (sim.now < this.bossAt) return;
    const ps = [...sim.players.values()];
    const p = ps[Math.floor(Math.random() * ps.length)];
    const dens = sim.gen.landmarksNear(p.b.x, p.b.z, 620).filter((m) => m.kind === 'den');
    if (!dens.length) {
      this.bossAt = sim.now + 30;
      return;
    }
    this.rouse(dens[Math.floor(Math.random() * dens.length)]);
  }

  rouse(den: Landmark) {
    const sim = this.sim;
    const m = this.spawn(NIGHTMAW, den.x, den.z, Math.min(3, rankAt(den.x, den.z)));
    m.maxHp = m.hp = m.maxHp * (0.55 + 0.45 * sim.players.size);
    this.boss = m;
    this.bossPlace = den.name;
    this.bossEnds = sim.now + BOSS_LIFE;
    sim.broadcast({ t: 'toast', m: `A Nightmaw is waking at ${den.name}`, k: 'big' });
    this.announce(m);
  }

  private announce(m: Mob) {
    this.bossPing = this.sim.now + 1;
    this.sim.broadcast({ t: 'boss', x: Math.round(m.b.x), z: Math.round(m.b.z), hp: Math.max(0.01, m.hp / m.maxHp), name: m.def.name, place: this.bossPlace });
  }

  bossDown(m: Mob) {
    const sim = this.sim;
    this.boss = null;
    this.bossAt = sim.now + BOSS_EVERY;
    const names = [...m.hurtBy.keys()].map((id) => sim.players.get(id)?.rec.name).filter(Boolean);
    sim.broadcast({ t: 'boss', x: 0, z: 0, hp: 0, name: '', place: '' });
    sim.broadcast({ t: 'toast', m: `${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''} put the Nightmaw down`, k: 'good' });
    const gids = new Set([...m.hurtBy.keys()].map((id) => sim.players.get(id)?.rec.gid).filter(Boolean) as string[]);
    for (const g of gids) sim.social.score(g, 40);
  }

  // ------------------------------------------------------------------ elite

  /** Now and then a Wickeater settles on a beacon near someone and has to be driven off. */
  private tickElite() {
    const sim = this.sim;
    const m = this.elite;
    if (m) {
      if (sim.now > this.eliteEnds) {
        sim.mobs.delete(m.id);
        this.eliteGone('The Wickeater slinks off, still hungry.');
        this.eliteAt = sim.now + ELITE_EVERY / 2;
      } else if (sim.now > this.elitePing) this.eliteNews(m);
      return;
    }
    if (sim.now < this.eliteAt) return;
    const ps = [...sim.players.values()];
    const p = ps[Math.floor(Math.random() * ps.length)];
    const beacons = sim.gen.landmarksNear(p.b.x, p.b.z, 520).filter((l) => l.kind === 'beacon');
    if (!beacons.length) {
      this.eliteAt = sim.now + 30;
      return;
    }
    this.rouseElite(beacons[Math.floor(Math.random() * beacons.length)]);
  }

  rouseElite(at: Landmark) {
    const sim = this.sim;
    const m = this.spawn(WICKEATER, at.x + 5, at.z + 5, Math.min(3, rankAt(at.x, at.z)));
    const near = [...sim.players.values()].filter((p) => Math.hypot(p.b.x - at.x, p.b.z - at.z) < ELITE_SIGHT).length;
    m.maxHp = m.hp = m.maxHp * (0.6 + 0.4 * Math.max(1, near));
    this.elite = m;
    this.elitePlace = at.name;
    this.eliteEnds = sim.now + ELITE_LIFE;
    for (const p of sim.players.values())
      if (Math.hypot(p.b.x - at.x, p.b.z - at.z) < 700) sim.toast(p, `A Wickeater is gnawing at the ${at.name} beacon`, 'bad');
    this.eliteNews(m);
    return m;
  }

  /** The boss bar has room for one name, so the Nightmaw keeps it while both are about. */
  private eliteNews(m: Mob) {
    const sim = this.sim;
    this.elitePing = sim.now + 1;
    if (this.boss) return;
    for (const p of sim.players.values()) {
      const close = Math.hypot(p.b.x - m.b.x, p.b.z - m.b.z) < ELITE_SIGHT;
      if (close) {
        this.eliteSeen.add(p.id);
        sim.send(p, { t: 'boss', x: Math.round(m.b.x), z: Math.round(m.b.z), hp: Math.max(0.01, m.hp / m.maxHp), name: m.def.name, place: this.elitePlace });
      } else if (this.eliteSeen.delete(p.id)) sim.send(p, { t: 'boss', x: 0, z: 0, hp: 0, name: '', place: '' });
    }
  }

  private eliteGone(say: string, k?: 'good') {
    const sim = this.sim;
    this.elite = null;
    for (const id of this.eliteSeen) {
      const p = sim.players.get(id);
      if (!p) continue;
      if (!this.boss) sim.send(p, { t: 'boss', x: 0, z: 0, hp: 0, name: '', place: '' });
      sim.toast(p, say, k);
    }
    this.eliteSeen.clear();
  }

  eliteDown(m: Mob) {
    const sim = this.sim;
    if (this.elite !== m) return;
    this.eliteAt = sim.now + ELITE_EVERY;
    const names = [...m.hurtBy.keys()].map((id) => sim.players.get(id)?.rec.name).filter(Boolean);
    this.eliteGone(`${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''} drove the Wickeater off ${this.elitePlace}`, 'good');
    const gids = new Set([...m.hurtBy.keys()].map((id) => sim.players.get(id)?.rec.gid).filter(Boolean) as string[]);
    for (const g of gids) sim.social.score(g, 15);
  }

  // --------------------------------------------------------------------- ai

  private think(m: Mob, dt: number) {
    const sim = this.sim;
    const now = sim.now;
    if (m.mob === DUMMY) {
      if (m.hp < m.maxHp) m.hp = Math.min(m.maxHp, m.hp + 20 * dt);
      return;
    }
    let mx = 0;
    let mz = 0;
    let t = sim.players.get(m.target);
    if (t && (!canHurt(sim, m, t) || Math.hypot(t.b.x - m.b.x, t.b.z - m.b.z) > m.def.aggro * 2.2 || Math.hypot(m.b.x - m.homeX, m.b.z - m.homeZ) > 90)) t = undefined;
    if (!t) {
      m.target = 0;
      let bd = m.def.aggro;
      for (const p of sim.players.values()) {
        const d = Math.hypot(p.b.x - m.b.x, p.b.z - m.b.z);
        if (d < bd && canHurt(sim, m, p)) {
          bd = d;
          t = p;
        }
      }
      if (t) m.target = t.id;
    }
    if (t) m.calm = now;
    const stunned = m.st.stun > now;
    let ran = false;
    if (m.rush) {
      if (stunned || now >= m.rush || inHearth(m.b.x + m.rushX * 3, m.b.z + m.rushZ * 3)) m.rush = 0;
      else {
        // Committed: no steering until it ends or something solid ends it.
        ran = true;
        mx = m.rushX;
        mz = m.rushZ;
        m.b.vx = mx * CHARGE_SPEED;
        m.b.vz = mz * CHARGE_SPEED;
      }
    } else if (m.windup) {
      if (stunned) m.windup = 0;
      else if (now >= m.windup) {
        m.windup = 0;
        this.land(m, t);
      }
    } else if (m.st.hide > now) {
      // Buried. It springs when someone steps close, or when it is dug at.
      if (!stunned && (m.stirred || (t && Math.hypot(t.b.x - m.b.x, t.b.z - m.b.z) < 5.5))) {
        this.begin(m, ACT_ERUPT, ERUPT_WINDUP, 0.5);
        sim.emit(m.b.x, m.b.z, ['z', sim.id(), m.id, MOB_ERUPT, m.b.x, m.b.y, m.b.z, 0, 0, ERUPT_RADIUS, ERUPT_WINDUP, 0.1]);
      }
    } else if (m.mob === MENDMOTH) {
      if (!stunned) [mx, mz] = this.flutter(m);
    } else if (t && !stunned) {
      const dx = t.b.x - m.b.x;
      const dz = t.b.z - m.b.z;
      const d = Math.hypot(dx, dz) || 1;
      m.yaw = Math.atan2(dx, dz);
      const reach = m.radius + t.radius;
      const go = (s: number) => {
        mx = (dx / d) * s;
        mz = (dz / d) * s;
      };
      const circle = (s: number) => {
        mx = (dz / d) * s * (m.id % 2 ? 1 : -1);
        mz = (-dx / d) * s * (m.id % 2 ? 1 : -1);
      };
      if (m.mob === SPITTER) {
        if (d > 16) go(1);
        else if (d < 8) go(-0.8);
        else circle(0.5);
        if (d < 20 && now > m.readyAt) this.begin(m, ACT_SPIT, 0.45, 2.3);
      } else if (m.mob === GLOAMLING || m.mob === UNDERLURK) {
        if (d > reach + 0.6) go(1);
        if (d < reach + 1.6 && now > m.readyAt) this.begin(m, ACT_LUNGE, 0.38, 1.5);
      } else if (m.mob === KNOT || m.mob === KNOTLING) {
        const small = m.mob === KNOTLING;
        if (d > reach + 0.6) go(1);
        if (d < reach + 1.6 && now > m.readyAt) this.begin(m, ACT_LUNGE, small ? 0.3 : 0.5, small ? 1.2 : 1.9);
      } else if (m.mob === GLASSHORN) {
        const lined = d > 5 && d < CHARGE_LENGTH - 1 && Math.abs(t.b.y - m.b.y) < 3;
        if (now > m.readyAt && lined && sees(sim, m, t)) {
          this.begin(m, ACT_CHARGE, CHARGE_WINDUP, 3.4);
          // A strip on the ground shows exactly where it will run.
          sim.emit(m.b.x, m.b.z, ['z', sim.id(), m.id, MOB_CHARGE, m.b.x, m.b.y, m.b.z, (dx / d) * CHARGE_LENGTH, (dz / d) * CHARGE_LENGTH, m.radius + 0.7, CHARGE_WINDUP, 0.7]);
        } else if (d < reach + 1.5 && now > m.readyAt) this.begin(m, ACT_LUNGE, 0.45, 1.6);
        else if (d > 12) go(1);
        else if (now > m.readyAt) go(0.7);
        else circle(0.55);
      } else if (m.mob === RIMEBACK) {
        if (d > 22) go(1);
        else if (d < 9) go(-0.8);
        else circle(0.35);
        if (d < 27 && now > m.readyAt) this.begin(m, ACT_LOB, 0.6, 3.2);
      } else if (m.mob === WICKEATER) {
        if (d > reach + 2.5) go(1);
        if (now > m.readyAt) {
          if (!m.spent && m.hp < m.maxHp * 0.5) {
            m.spent = true;
            this.begin(m, ACT_CALL, 0.8, 1.4);
          } else if (d < reach + 5.5) {
            this.begin(m, ACT_SWEEP, SWEEP_WINDUP, 2.2);
            sim.emit(m.b.x, m.b.z, ['z', sim.id(), m.id, MOB_SWEEP, m.b.x, m.b.y, m.b.z, dx / d, dz / d, SWEEP_RANGE, SWEEP_WINDUP, 0.3]);
          } else if (d < 17 && now > m.drainAt && Math.random() < 0.5) {
            m.drainAt = now + 11;
            this.begin(m, ACT_DRAIN, 0.6, 2.4);
          } else if (d < 30) this.begin(m, ACT_LOB, 0.7, 2.6);
        }
      } else {
        if (d > reach + 1) go(1);
        const boss = m.mob === NIGHTMAW;
        if (now > m.readyAt) {
          if (boss && (d > 11 || Math.random() < 0.3)) this.begin(m, ACT_NOVA, 0.8, 3);
          else if (d < reach + (boss ? 5 : 2.6)) this.begin(m, ACT_SLAM, SLAM_WINDUP, boss ? 2.4 : 2.8);
        }
      }
    } else if (!stunned) {
      // With nobody about for a while, an Underlurk digs back in where it stands.
      if (m.mob === UNDERLURK && now - m.calm > 5) this.begin(m, ACT_BURY, 0.7, 1);
      else {
        if (now > m.wanderAt) {
          m.wanderAt = now + 3 + Math.random() * 5;
          const a = Math.random() * 6.28;
          m.wx = m.homeX + Math.sin(a) * 9;
          m.wz = m.homeZ + Math.cos(a) * 9;
        }
        const dx = m.wx - m.b.x;
        const dz = m.wz - m.b.z;
        const d = Math.hypot(dx, dz);
        if (d > 1.2) {
          mx = (dx / d) * 0.4;
          mz = (dz / d) * 0.4;
          m.yaw = Math.atan2(dx, dz);
        }
      }
    }
    // The Hearth's light keeps them out.
    if (inHearth(m.b.x + mx * 3, m.b.z + mz * 3)) {
      const d = Math.hypot(m.b.x, m.b.z) || 1;
      mx = m.b.x / d;
      mz = m.b.z / d;
    }
    const pace = m.rush ? CHARGE_SPEED : m.def.speed;
    const speed = (pace / RUN) * (m.st.slow > now ? 0.55 : 1);
    const blocked = !!t && !m.rush && Math.hypot(m.b.vx, m.b.vz) < 0.6 && Math.hypot(mx, mz) > 0.5;
    const fromX = m.b.x;
    const fromZ = m.b.z;
    const locked = stunned || m.st.root > now || m.windup > 0 || m.st.hide > now;
    // A charge covers more than a wall's thickness in one step, so it is taken in pieces or it would pass clean through.
    const parts = ran ? 4 : 1;
    for (let i = 0; i < parts; i++)
      stepBody(m.b, { mx, mz, btn: blocked && Math.random() < 0.12 ? 1 : 0 }, { speed, locked, tide: false, gale: false }, sim.gen, sim.walls, dt / parts);
    if (ran) this.trample(m, Math.hypot(m.b.x - fromX, m.b.z - fromZ), dt);
  }

  /** The middle of a Glasshorn's charge: run people down, and reel if the run is stopped dead. */
  private trample(m: Mob, moved: number, dt: number) {
    const sim = this.sim;
    if (moved < CHARGE_SPEED * dt * 0.35 || m.st.root > sim.now) {
      // A wall, a rock or a cliff. This is the opening a raised wall buys you.
      m.rush = 0;
      m.b.vx = m.b.vz = 0;
      m.st.stun = sim.now + 1.8;
      m.readyAt = sim.now + 2.6;
      sim.emit(m.b.x, m.b.z, ['a', m.id, ACT_DAZE]);
      return;
    }
    const dmg = m.def.dmg * rankDmg(m.rank);
    for (const p of sim.players.values()) {
      if (m.rushHit.has(p.id) || Math.hypot(p.b.x - m.b.x, p.b.z - m.b.z) > m.radius + p.radius + 0.6 || Math.abs(p.b.y - m.b.y) > 2.2) continue;
      if (strike(sim, m, p, -1, { knock: 13, launch: 5 }, dmg, m.rushX, m.rushZ)) m.rushHit.add(p.id);
    }
  }

  /** A Mendmoth never fights. It hangs back behind the others and keeps them standing. */
  private flutter(m: Mob): [number, number] {
    const sim = this.sim;
    const now = sim.now;
    const far = (u: Unit) => Math.hypot(u.b.x - m.b.x, u.b.z - m.b.z);
    let foe: Player | undefined;
    let fd = 22;
    for (const p of sim.players.values()) {
      const d = far(p);
      if (d < fd && canHurt(sim, m, p)) {
        fd = d;
        foe = p;
      }
    }
    // Whoever is closest, with a strong pull toward the hurt and the fighting.
    let friend: Mob | undefined;
    let best = Infinity;
    for (const o of sim.mobs.values()) {
      if (o === m || o.dead || o.mob === MENDMOTH || o.mob === DUMMY || o.st.hide > now) continue;
      const d = far(o);
      if (d > 20) continue;
      const score = d - (o.hp < o.maxHp ? 10 + 30 * (1 - o.hp / o.maxHp) : 0) - (o.target ? 6 : 0);
      if (score < best) {
        best = score;
        friend = o;
      }
    }
    if (friend && now > m.readyAt && far(friend) < 14 && (friend.hp < friend.maxHp || friend.target) && friend.st.shieldEnd <= now) {
      m.friend = friend.id;
      m.yaw = Math.atan2(friend.b.x - m.b.x, friend.b.z - m.b.z);
      this.begin(m, ACT_MEND, MEND_WINDUP, 4.2);
      // The thread between them is the warning: stun the moth or kill it before it finishes.
      sim.emit(m.b.x, m.b.z, ['t', sim.id(), m.id, friend.id, MOB_MEND, MEND_WINDUP]);
      return [0, 0];
    }
    let mx = 0;
    let mz = 0;
    if (foe && fd < 10) {
      mx = (m.b.x - foe.b.x) / fd;
      mz = (m.b.z - foe.b.z) / fd;
    } else if (friend && far(friend) > 7) {
      const d = far(friend);
      mx = ((friend.b.x - m.b.x) / d) * 0.8;
      mz = ((friend.b.z - m.b.z) / d) * 0.8;
    }
    if (mx || mz) m.yaw = Math.atan2(mx, mz);
    else if (foe) m.yaw = Math.atan2(foe.b.x - m.b.x, foe.b.z - m.b.z);
    return [mx, mz];
  }

  private begin(m: Mob, act: number, wind: number, cd: number) {
    m.act = act;
    m.windup = this.sim.now + wind;
    m.readyAt = this.sim.now + wind + cd * (0.85 + Math.random() * 0.4);
    this.sim.emit(m.b.x, m.b.z, ['a', m.id, act]);
  }

  private land(m: Mob, t: Player | undefined) {
    const sim = this.sim;
    const now = sim.now;
    const dmg = m.def.dmg * rankDmg(m.rank);
    switch (m.act) {
      case ACT_SLAM:
        return mobSlam(sim, m, m.mob === NIGHTMAW ? 8 : 4.8, dmg);
      case ACT_NOVA:
        return mobNova(sim, m, dmg * 0.6);
      case ACT_SWEEP:
        return mobSweep(sim, m, dmg);
      case ACT_CHARGE:
        m.rush = now + (CHARGE_LENGTH - 1) / CHARGE_SPEED;
        m.rushX = Math.sin(m.yaw);
        m.rushZ = Math.cos(m.yaw);
        m.rushHit.clear();
        return sim.emit(m.b.x, m.b.z, ['a', m.id, ACT_RUSH]);
      case ACT_ERUPT:
        m.st.hide = 0;
        m.stirred = false;
        m.calm = now;
        sim.emit(m.b.x, m.b.z, ['p', MOB_ERUPT, m.b.x, m.b.y, m.b.z, ERUPT_RADIUS]);
        return area(sim, m, -1, { knock: 7, launch: 7 }, dmg, m.b.x, m.b.y, m.b.z, ERUPT_RADIUS);
      case ACT_BURY:
        m.st.hide = Infinity;
        m.homeX = m.b.x;
        m.homeZ = m.b.z;
        return;
      case ACT_CALL:
        return this.brood(m, 3, m.target, 0.8);
      case ACT_MEND: {
        const f = sim.mobs.get(m.friend);
        if (!f || f.dead || Math.hypot(f.b.x - m.b.x, f.b.z - m.b.z) > 18) return;
        const amt = Math.min(f.maxHp - f.hp, f.maxHp * 0.25);
        f.hp += amt;
        f.st.shield = Math.min(60, f.maxHp * 0.2);
        f.st.shieldEnd = now + 4;
        return sim.emit(f.b.x, f.b.z, ['h', f.id, amt]);
      }
    }
    if (!t) return;
    const dx = t.b.x - m.b.x;
    const dz = t.b.z - m.b.z;
    if (m.act === ACT_SPIT) return mobSpit(sim, m, t.b.x + t.b.vx * 0.35, t.b.y, t.b.z + t.b.vz * 0.35, dmg);
    if (m.act === ACT_LOB) {
      // Thrown at where they are heading, so standing still or doubling back both work.
      mobLob(sim, m, t.b.x + t.b.vx * 0.5, t.b.z + t.b.vz * 0.5, dmg);
      if (m.mob !== WICKEATER) return;
      // The Wickeater throws three: one each at two more people if they are close, otherwise either side of its target.
      const others = [...sim.players.values()].filter((p) => p !== t && canHurt(sim, m, p) && Math.hypot(p.b.x - m.b.x, p.b.z - m.b.z) < 30).slice(0, 2);
      const a = Math.random() * 6.28;
      for (let i = 0; i < 2; i++) {
        const o = others[i];
        if (o) mobLob(sim, m, o.b.x + o.b.vx * 0.5, o.b.z + o.b.vz * 0.5, dmg);
        else mobLob(sim, m, t.b.x + Math.sin(a + i * Math.PI) * 5, t.b.z + Math.cos(a + i * Math.PI) * 5, dmg);
      }
      return;
    }
    if (m.act === ACT_DRAIN) {
      // It feeds on the light it is tied to. Break the line with distance, a wall or a stun.
      if (Math.hypot(dx, dz) < 19 && sees(sim, m, t)) addTether(sim, m, t, -1, MOB_DRAIN, { dps: dmg * 0.5, leash: 0, snap: 19, ttl: 3.5, drain: 2.5 });
      return;
    }
    if (Math.hypot(dx, dz) < m.radius + t.radius + 1.5 && Math.abs(t.b.y - m.b.y) < 1.7) strike(sim, m, t, -1, { knock: 5 }, dmg, dx, dz);
  }
}
