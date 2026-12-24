import { newBody, stepBody } from '../shared/physics.ts';
import {
  ACT_LUNGE, ACT_NOVA, ACT_SLAM, ACT_SPIT, DUMMY, GLOAMLING, HULK, MOBS, NIGHTMAW, rankAt, rankDmg, rankHp, SLAM_WINDUP, SPITTER, type MobDef,
} from '../shared/mobs.ts';
import { DAY_SECONDS } from '../shared/protocol.ts';
import { HEARTH_R, inHearth, RING, type Landmark } from '../shared/world.ts';
import { canHurt, mobNova, mobSlam, mobSpit, strike, tickStatus } from './combat.ts';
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
}

const RUN = 8.6;
const MAX_MOBS = 240;
const BOSS_EVERY = 540;
const BOSS_LIFE = 480;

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
    p.glow = Math.min(100, p.glow + (m.mob === HULK ? 14 : 4));
  }
  sim.emit(m.b.x, m.b.z, ['k', m.id, killer]);
  if (m.mob === NIGHTMAW) sim.gloam.bossDown(m);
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
    };
    this.sim.mobs.set(m.id, m);
    return m;
  }

  provoke(m: Mob, src: Unit) {
    if (!m.target && this.sim.players.has(src.id)) m.target = src.id;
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
      if (m.mob === NIGHTMAW) continue;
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
        const hulks = near.filter((m) => m.mob === HULK).length;
        const roll = Math.random();
        this.spawn(roll < (den ? 0.2 : 0.05) && hulks < 2 ? HULK : roll < 0.4 ? SPITTER : GLOAMLING, x, z);
        break;
      }
    }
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
    const stunned = m.st.stun > now;
    if (m.windup) {
      if (stunned) m.windup = 0;
      else if (now >= m.windup) {
        m.windup = 0;
        this.land(m, t);
      }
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
      if (m.mob === SPITTER) {
        if (d > 16) go(1);
        else if (d < 8) go(-0.8);
        else {
          mx = (dz / d) * 0.5 * (m.id % 2 ? 1 : -1);
          mz = (-dx / d) * 0.5 * (m.id % 2 ? 1 : -1);
        }
        if (d < 20 && now > m.readyAt) this.begin(m, ACT_SPIT, 0.45, 2.3);
      } else if (m.mob === GLOAMLING) {
        if (d > reach + 0.6) go(1);
        if (d < reach + 1.6 && now > m.readyAt) this.begin(m, ACT_LUNGE, 0.38, 1.5);
      } else {
        if (d > reach + 1) go(1);
        const boss = m.mob === NIGHTMAW;
        if (now > m.readyAt) {
          if (boss && (d > 11 || Math.random() < 0.3)) this.begin(m, ACT_NOVA, 0.8, 3);
          else if (d < reach + (boss ? 5 : 2.6)) this.begin(m, ACT_SLAM, SLAM_WINDUP, boss ? 2.4 : 2.8);
        }
      }
    } else if (!stunned) {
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
    // The Hearth's light keeps them out.
    if (inHearth(m.b.x + mx * 3, m.b.z + mz * 3)) {
      const d = Math.hypot(m.b.x, m.b.z) || 1;
      mx = m.b.x / d;
      mz = m.b.z / d;
    }
    const speed = (m.def.speed / RUN) * (m.st.slow > now ? 0.55 : 1);
    const blocked = !!t && Math.hypot(m.b.vx, m.b.vz) < 0.6 && Math.hypot(mx, mz) > 0.5;
    stepBody(m.b, { mx, mz, btn: blocked && Math.random() < 0.12 ? 1 : 0 }, { speed, locked: stunned || m.st.root > now || m.windup > 0, tide: false, gale: false }, sim.gen, sim.walls, dt);
  }

  private begin(m: Mob, act: number, wind: number, cd: number) {
    m.act = act;
    m.windup = this.sim.now + wind;
    m.readyAt = this.sim.now + wind + cd * (0.85 + Math.random() * 0.4);
    this.sim.emit(m.b.x, m.b.z, ['a', m.id, act]);
  }

  private land(m: Mob, t: Player | undefined) {
    const sim = this.sim;
    const dmg = m.def.dmg * rankDmg(m.rank);
    if (m.act === ACT_SLAM) return mobSlam(sim, m, m.mob === NIGHTMAW ? 8 : 4.8, dmg);
    if (m.act === ACT_NOVA) return mobNova(sim, m, dmg * 0.6);
    if (!t) return;
    if (m.act === ACT_SPIT) return mobSpit(sim, m, t.b.x + t.b.vx * 0.35, t.b.y, t.b.z + t.b.vz * 0.35, dmg);
    const dx = t.b.x - m.b.x;
    const dz = t.b.z - m.b.z;
    if (Math.hypot(dx, dz) < m.radius + t.radius + 1.5 && Math.abs(t.b.y - m.b.y) < 1.7) strike(sim, m, t, -1, { knock: 5 }, dmg, dx, dz);
  }
}
