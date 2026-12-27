import { applyBlink, applyImpulse, type Cmd, type Mods } from '../shared/physics.ts';
import {
  DODGE, EMBER, GALE, MAX_FOCUS, MOB_LOB, MOB_NOVA, MOB_SLAM, MOB_SPIT, MOB_SWEEP, moveIndex, MOVES, OVERGLOW, RECALL_LOCK, RX_BRAND, RX_CONDUCT, RX_MIRED,
  RX_QUENCH, RX_STEAM, RX_WILDFIRE, SLOT_LEVELS, STONE, TIDE, VOLT, type Move,
} from '../shared/moves.ts';
import { LOB_DELAY, SWEEP_ARC, SWEEP_RANGE } from '../shared/mobs.ts';
import { inHearth } from '../shared/world.ts';
import { castArt, comeBack, interrupt, riposte, tickArts, tickSentry } from './arts.ts';
import { killMob, type Mob } from './gloam.ts';
import type { Player, Sim, Unit } from './sim.ts';

export type Fighter = Player | Mob;

export interface Shot {
  id: number;
  src: Fighter;
  el: number; // -1 for creatures
  move: number;
  mv: Partial<Move>;
  dmg: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  ends: number;
  hit: Set<number>;
  wave: boolean;
  /** steady acceleration, for shots that turn round and come home */
  ax: number;
  ay: number;
  az: number;
}

export interface Zone {
  id: number;
  src: Fighter;
  el: number;
  move: number;
  mv: Partial<Move>;
  mul: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  r: number;
  from: number;
  ends: number;
  next: number;
  follow: boolean;
  burst: boolean;
}

export const isPlayer = (u: Fighter): u is Player => u.kind === 'player';
export const CHEST = 1.25;
/** Casts may arrive this early because packets bunch up. The debt carries over, so the average rate still holds. */
const JITTER = 0.12;

export function canHurt(sim: Sim, src: Fighter, tgt: Fighter): boolean {
  if (tgt === src || tgt.dead) return false;
  if (!isPlayer(tgt)) return isPlayer(src) && !src.duel;
  if (!isPlayer(src)) return !tgt.duel && !inHearth(tgt.b.x, tgt.b.z);
  if (src.duel || tgt.duel) return src.duel === tgt.duel && src.duel!.phase === 'fight';
  if (inHearth(src.b.x, src.b.z) || inHearth(tgt.b.x, tgt.b.z)) return false;
  return !src.rec.gid || (src.rec.gid !== tgt.rec.gid && !sim.social.allied(src.rec.gid, tgt.rec.gid));
}

export const isAlly = (a: Fighter, b: Fighter) =>
  a === b || (isPlayer(a) && isPlayer(b) && !a.duel && !b.duel && a.rec.gid !== '' && a.rec.gid === b.rec.gid);

/** Raw damage: shields, credit, death. Callers have already checked canHurt. */
export function hurt(sim: Sim, src: Fighter, tgt: Fighter, amount: number, el: number) {
  const now = sim.now;
  let left = amount;
  if (tgt.st.shieldEnd > now && tgt.st.shield > 0) {
    const eat = Math.min(tgt.st.shield, left);
    tgt.st.shield -= eat;
    left -= eat;
  }
  tgt.hp -= left;
  tgt.hurtBy.set(src.id, now);
  sim.emit(tgt.b.x, tgt.b.z, ['d', tgt.id, Math.max(1, Math.round(amount)), src.id, el]);
  if (isPlayer(src) && (isPlayer(tgt) || tgt.maxHp > 0)) src.glow = Math.min(100, src.glow + amount * (isPlayer(tgt) ? 0.3 : 0.16));
  if (isPlayer(src) && isPlayer(tgt) && !src.duel && !tgt.duel) {
    sim.social.tagCombat(src);
    sim.social.tagCombat(tgt);
  }
  if (isPlayer(tgt)) {
    tgt.lastHurt = now;
    tgt.recallAt = 0;
    tgt.glow = Math.min(100, tgt.glow + left * 0.12);
    if (tgt.hp <= 0) {
      if (tgt.duel) sim.social.duelOver(tgt.duel, src === tgt.duel.a ? tgt.duel.a : tgt.duel.b);
      else sim.social.died(tgt, src);
    }
  } else if (tgt.hp <= 0) killMob(sim, tgt);
  else sim.gloam.provoke(tgt, src);
}

function control(sim: Sim, u: Unit, stun: number, root: number) {
  const n = sim.now;
  if (n < u.st.ccFree) return;
  if (stun) u.st.stun = n + stun;
  if (root) u.st.root = n + root;
  // Brief immunity afterwards so nobody gets chained to death.
  if (stun || root) u.st.ccFree = n + Math.max(stun, root) + 2.2;
}

/** One hit of a move: elemental reactions, damage, status effects and knockback. */
export function strike(sim: Sim, src: Fighter, tgt: Fighter, el: number, mv: Partial<Move>, dmg: number, dx: number, dz: number): boolean {
  const now = sim.now;
  if (!canHurt(sim, src, tgt)) return false;
  if (tgt.st.iframe > now) {
    if (dmg > 0 && isPlayer(tgt)) perfectDodge(sim, tgt);
    return false;
  }
  const s = tgt.st;
  if (s.counter > now && isPlayer(tgt)) {
    // Braced: the whole hit is swallowed, statuses and all, and the ground answers for it.
    s.counter = 0;
    riposte(sim, tgt, src);
    return false;
  }
  const heavy = isPlayer(tgt) ? 1 : tgt.def.heavy;
  let rx = 0;
  if (s.mark > now && s.markSrc === src.id && el === EMBER && !mv.mark && dmg > 0) {
    // A brand goes off on its caster's next Ember hit. It is not one of the five reactions, so it does not wait for them.
    const pop = MOVES[EMBER][4].pop!;
    const extra = pop.dmg * (isPlayer(src) ? sim.dmgMul(src) : 1);
    s.mark = 0;
    dmg += extra;
    for (const u of [...sim.units()])
      if (u !== tgt && Math.hypot(u.b.x - tgt.b.x, u.b.z - tgt.b.z) < pop.radius + u.radius && canHurt(sim, src, u)) hurt(sim, src, u, extra * (pop.splash ?? 0), el);
    ignite(sim, src, tgt, pop.burn ?? 0);
    sim.emit(tgt.b.x, tgt.b.z, ['r', tgt.id, RX_BRAND]);
  } else if (now > s.rx) {
    const wet = s.soak > now;
    const lit = s.burn > now;
    if (el === VOLT && wet) {
      rx = RX_CONDUCT;
      dmg *= 1.5;
      s.soak = 0;
      control(sim, tgt, 0.35 * (heavy < 0.1 ? 0 : 1), 0);
    } else if (el === EMBER && wet) {
      rx = RX_STEAM;
      dmg += 8;
      s.soak = 0;
      for (const u of [...sim.units()]) if (u !== tgt && Math.hypot(u.b.x - tgt.b.x, u.b.z - tgt.b.z) < 4.5 && canHurt(sim, src, u)) hurt(sim, src, u, 7, el);
    } else if (el === GALE && lit) {
      rx = RX_WILDFIRE;
      dmg += 7;
      for (const u of sim.units())
        if (u !== tgt && Math.hypot(u.b.x - tgt.b.x, u.b.z - tgt.b.z) < 6.5 && canHurt(sim, src, u)) ignite(sim, src, u, 3);
    } else if (el === STONE && wet) {
      rx = RX_MIRED;
      s.soak = 0;
      control(sim, tgt, 0, heavy < 0.1 ? 0 : 1.1);
    } else if (el === TIDE && lit) {
      rx = RX_QUENCH;
      dmg += 8;
      s.burn = 0;
      s.slow = now + 1.3;
    }
    if (rx) {
      s.rx = now + 1.4;
      sim.emit(tgt.b.x, tgt.b.z, ['r', tgt.id, rx]);
    }
  }
  if (mv.burn && rx !== RX_STEAM) ignite(sim, src, tgt, mv.burn);
  if (mv.soak && rx !== RX_QUENCH) s.soak = now + mv.soak;
  if (mv.slow) s.slow = now + mv.slow;
  if (mv.mark) {
    s.mark = now + mv.mark;
    s.markSrc = src.id;
  }
  if ((mv.stun || mv.root) && heavy > 0.1) control(sim, tgt, mv.stun ?? 0, mv.root ?? 0);
  const braced = isPlayer(tgt) && s.shieldEnd > now && s.shield > 0 ? 0.35 : 1;
  const k = (mv.knock ?? 0) * heavy * braced;
  if (k) {
    const d = Math.hypot(dx, dz) || 1;
    tgt.b.vx = (dx / d) * k;
    tgt.b.vz = (dz / d) * k;
    if (Math.abs(k) > 6) {
      tgt.b.vy = Math.max(tgt.b.vy, 4.5);
      tgt.b.ground = false;
    }
  }
  if (mv.launch && heavy * braced > 0.3) {
    tgt.b.vy = mv.launch * Math.min(1, heavy * braced + 0.2);
    tgt.b.ground = false;
  }
  if (dmg > 0) hurt(sim, src, tgt, dmg, el);
  return true;
}

function ignite(sim: Sim, src: Fighter, tgt: Fighter, secs: number) {
  tgt.st.burn = Math.max(tgt.st.burn, sim.now + secs);
  tgt.st.burnDps = 4;
  tgt.st.burnSrc = src.id;
  tgt.st.burnTick = Math.max(tgt.st.burnTick, sim.now + 0.5);
}

export function tickStatus(sim: Sim, u: Fighter) {
  const s = u.st;
  if (s.burn > sim.now && sim.now >= s.burnTick) {
    s.burnTick = sim.now + 0.5;
    if (u.b.swim) {
      s.burn = 0;
      return;
    }
    const src = sim.unit(s.burnSrc);
    if (src && canHurt(sim, src, u)) hurt(sim, src, u, s.burnDps * 0.5, EMBER);
  }
}

// -------------------------------------------------------------------- casting

export function area(sim: Sim, src: Fighter, el: number, mv: Partial<Move>, dmg: number, x: number, y: number, z: number, r: number) {
  for (const u of [...sim.units()]) {
    const dx = u.b.x - x;
    const dz = u.b.z - z;
    if (Math.hypot(dx, dz) < r + u.radius && u.b.y < y + r && u.b.y + u.height > y - r) strike(sim, src, u, el, mv, dmg, dx, dz);
  }
}

export function addZone(sim: Sim, src: Fighter, el: number, move: number, mv: Partial<Move>, mul: number, x: number, z: number, o: { r: number; delay?: number; ttl: number; vx?: number; vz?: number; follow?: boolean }) {
  const y = Math.max(-0.4, sim.gen.groundAt(x, z));
  const delay = o.delay ?? 0;
  const zone: Zone = {
    id: sim.id(), src, el, move, mv, mul, x, y, z, vx: o.vx ?? 0, vz: o.vz ?? 0, r: o.r,
    from: sim.now + delay, ends: sim.now + delay + o.ttl, next: sim.now + delay, follow: !!o.follow, burst: delay > 0,
  };
  sim.zones.set(zone.id, zone);
  sim.emit(x, z, ['z', zone.id, src.id, move, x, y, z, zone.vx, zone.vz, o.r, delay, o.ttl]);
  return zone;
}

export function addShot(sim: Sim, src: Fighter, el: number, move: number, mv: Partial<Move>, dmg: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, wave = false) {
  // A turning shot slows steadily, so it stops at the far end and is back where it started after twice the turn time.
  const k = mv.turn ? -1 / mv.turn : 0;
  const s: Shot = { id: sim.id(), src, el, move, mv, dmg, x, y, z, vx, vy, vz, ends: sim.now + (mv.ttl ?? 2), hit: new Set(), wave, ax: vx * k, ay: vy * k, az: vz * k };
  sim.shots.set(s.id, s);
  sim.emit(x, z, ['j', s.id, src.id, move, x, y, z, vx, vy, vz]);
}

export function castMove(sim: Sim, p: Player, slot: number, c: Cmd) {
  const el = p.rec.el;
  const mv = MOVES[el]?.[slot];
  if (!mv || p.rec.lvl < SLOT_LEVELS[slot]) return;
  const key = el + ':' + slot;
  const og = p.st.overglow > sim.now;
  const ready = p.cds.get(key) ?? 0;
  if (ready > sim.now + JITTER) return;
  const cd = mv.cd * (og ? OVERGLOW.cdMul : 1);
  const mul = sim.dmgMul(p) * (og ? OVERGLOW.dmgMul : 1);
  const idx = moveIndex(el, slot);
  const b = p.b;
  // The second press of a recall is free: it was paid for when the spark was left.
  if (mv.kind === 'recall' && comeBack(sim, p, mv, idx, mul)) {
    p.cds.set(key, sim.now + cd);
    sim.emit(b.x, b.z, ['c', p.id, idx]);
    return;
  }
  if (p.focus < mv.cost) return;
  p.cds.set(key, Math.max(sim.now, ready) + cd);
  p.focus -= mv.cost;
  p.st.iframe = Math.min(p.st.iframe, sim.now); // attacking ends spawn protection
  // Doing anything else lets go of a held beam and drops a brace.
  interrupt(p);
  const dmg = mv.dmg * mul;
  sim.emit(b.x, b.z, ['c', p.id, idx]);

  const fx = Math.sin(c.ay);
  const fz = Math.cos(c.ay);
  const cp = Math.cos(c.ap);
  const sy = b.y + CHEST;

  switch (mv.kind) {
    case 'shot':
    case 'mark':
      addShot(sim, p, el, idx, mv, dmg, b.x + fx * 0.7, sy, b.z + fz * 0.7, fx * cp * mv.speed!, Math.sin(c.ap) * mv.speed!, fz * cp * mv.speed!);
      break;
    case 'wave':
      addShot(sim, p, el, idx, mv, dmg, b.x + fx * 1.5, b.y, b.z + fz * 1.5, fx * mv.speed!, 0, fz * mv.speed!, true);
      break;
    case 'cone':
      for (const u of [...sim.units()]) {
        const dx = u.b.x - b.x;
        const dz = u.b.z - b.z;
        const d = Math.hypot(dx, dz);
        if (d > mv.range! + u.radius || Math.abs(u.b.y - b.y) > 4.5) continue;
        const cos = d < 1.2 ? 1 : (dx * fx + dz * fz) / d;
        if (cos > Math.cos(mv.arc! + u.radius / Math.max(1, d))) strike(sim, p, u, el, mv, dmg, dx, dz);
      }
      break;
    case 'chain':
      chain(sim, p, el, mv, dmg, c);
      break;
    case 'dash':
      area(sim, p, el, { ...mv, launch: mv.launch }, dmg, b.x, b.y, b.z, mv.aoe!);
      applyImpulse(b, c.ay, mv.impulse![0], mv.impulse![1]);
      if (mv.haste) p.st.haste = sim.now + mv.haste;
      break;
    case 'blink': {
      const ox = b.x;
      const oy = b.y;
      const oz = b.z;
      applyBlink(b, c.ay, mv.range!, sim.gen, sim.walls);
      p.st.root = 0;
      sim.emit(b.x, b.z, ['b', p.id, ox, oy, oz, b.x, b.y, b.z]);
      break;
    }
    case 'shield':
      p.st.shield = mv.shield!;
      p.st.shieldEnd = sim.now + mv.ttl!;
      break;
    case 'wall': {
      const id = sim.id();
      const cx = b.x + fx * mv.range!;
      const cz = b.z + fz * mv.range!;
      for (let i = -2; i <= 2; i++) {
        const x = cx + fz * i * 1.35 - fx * Math.abs(i) * 0.25;
        const z = cz - fx * i * 1.35 - fz * Math.abs(i) * 0.25;
        sim.walls.push({ id, x, z, r: 0.95, top: sim.gen.groundAt(x, z) + 3.2, ends: sim.now + mv.ttl! });
      }
      sim.emit(cx, cz, ['w', id, cx, cz, c.ay, mv.ttl!]);
      break;
    }
    case 'zone': {
      let x = b.x;
      let z = b.z;
      if (mv.at === 'aim') {
        const d = Math.min(mv.range!, c.ad * cp);
        x += fx * d;
        z += fz * d;
      } else if (mv.at === 'roll') {
        x += fx * 3;
        z += fz * 3;
      }
      const roll = mv.at === 'roll' ? mv.speed! : 0;
      addZone(sim, p, el, idx, mv, mul, x, z, { r: mv.radius!, delay: mv.delay, ttl: mv.ttl!, vx: fx * roll, vz: fz * roll, follow: mv.at === 'follow' });
      break;
    }
    default:
      if (castArt(sim, p, el, mv, idx, mul, c)) {
        // A recall is live again almost at once, for the trip back. Its real cooldown starts when the spark is spent.
        if (mv.kind === 'recall') p.cds.set(key, sim.now + RECALL_LOCK);
      } else {
        // Nothing to latch on to: hand the focus back and let them try again shortly.
        p.focus += mv.cost;
        p.cds.set(key, sim.now + 1);
      }
  }
}

export function dodge(sim: Sim, p: Player, c: Cmd, m: Mods) {
  const ready = p.cds.get('dodge') ?? 0;
  if (ready > sim.now + JITTER || p.focus < DODGE.cost || m.locked || p.b.swim) return;
  p.cds.set('dodge', Math.max(sim.now, ready) + DODGE.cd);
  p.focus -= DODGE.cost;
  interrupt(p);
  // An attack already covered by spawn protection cannot pay for a dodge.
  p.st.perfectUntil = p.st.iframe > sim.now ? 0 : sim.now + DODGE.perfectWindow;
  p.st.iframe = Math.max(p.st.iframe, sim.now + DODGE.iframes);
  const yaw = Math.hypot(c.mx, c.mz) > 0.1 ? Math.atan2(c.mx, c.mz) : c.yaw;
  applyImpulse(p.b, yaw, DODGE.impulse, 0);
  sim.emit(p.b.x, p.b.z, ['c', p.id, 99]);
}

function perfectDodge(sim: Sim, p: Player) {
  if (p.st.perfectUntil <= sim.now) return;
  p.st.perfectUntil = 0;
  p.focus = Math.min(MAX_FOCUS, p.focus + DODGE.cost);
  const oldGlow = p.glow;
  p.glow = Math.min(100, p.glow + DODGE.perfectGlow);
  sim.emit(p.b.x, p.b.z, ['perfect', p.id, Math.floor(p.glow) - Math.floor(oldGlow)]);
}

export function overglow(sim: Sim, p: Player) {
  if (p.glow < 100) return;
  p.glow = 0;
  p.st.overglow = sim.now + OVERGLOW.ttl;
  p.st.stun = p.st.root = 0;
  p.focus = 100;
  p.cds.clear();
  sim.emit(p.b.x, p.b.z, ['o', p.id]);
}

/** True when nothing solid stands between two points: no hill, no raised wall. */
export function clearPath(sim: Sim, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): boolean {
  const n = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 2);
  for (let i = 1; i < n; i++) {
    const t = i / n;
    const x = x0 + (x1 - x0) * t;
    const z = z0 + (z1 - z0) * t;
    const y = y0 + (y1 - y0) * t;
    if (sim.gen.groundAt(x, z) > y) return false;
    if (sim.walls.some((w) => y < w.top && Math.hypot(w.x - x, w.z - z) < w.r)) return false;
  }
  return true;
}

export const sees = (sim: Sim, a: Unit, b: Unit) => clearPath(sim, a.b.x, a.b.y + 1.4, a.b.z, b.b.x, b.b.y + 1.4, b.b.z);

/** The unit closest to where a player is aiming, within a cone, that they can see. Friends count only when asked for. */
export function pick(sim: Sim, p: Player, c: Cmd, range: number, arc: number, friends = false): Fighter | null {
  const cp = Math.cos(c.ap);
  const f = [Math.sin(c.ay) * cp, Math.sin(c.ap), Math.cos(c.ay) * cp];
  const sy = p.b.y + CHEST;
  let best: Fighter | null = null;
  let score = Infinity;
  for (const u of sim.units()) {
    if (!canHurt(sim, p, u) && !(friends && u !== p && !u.dead && isAlly(p, u))) continue;
    const dx = u.b.x - p.b.x;
    const dy = u.b.y + u.height * 0.55 - sy;
    const dz = u.b.z - p.b.z;
    const d = Math.hypot(dx, dy, dz);
    if (d > range + u.radius) continue;
    const ang = Math.acos(Math.min(1, (dx * f[0] + dy * f[1] + dz * f[2]) / (d || 1)));
    if (ang < arc + u.radius / Math.max(1, d) && ang + d * 0.01 < score && sees(sim, p, u)) {
      best = u;
      score = ang + d * 0.01;
    }
  }
  return best;
}

function chain(sim: Sim, p: Player, el: number, mv: Move, dmg: number, c: Cmd) {
  const cp = Math.cos(c.ap);
  const f = [Math.sin(c.ay) * cp, Math.sin(c.ap), Math.cos(c.ay) * cp];
  const sy = p.b.y + CHEST;
  const best = pick(sim, p, c, mv.range!, mv.arc!);
  const pts = [p.b.x, sy, p.b.z];
  if (!best) {
    const d = Math.min(mv.range!, Math.max(4, c.ad));
    pts.push(p.b.x + f[0] * d, sy + f[1] * d, p.b.z + f[2] * d);
  } else {
    const hit = new Set<number>();
    let from: Fighter = p;
    let cur: Fighter | null = best;
    for (let i = 0; cur && i <= mv.jumps!; i++) {
      hit.add(cur.id);
      const at: Fighter = cur;
      pts.push(at.b.x, at.b.y + at.height * 0.55, at.b.z);
      strike(sim, p, at, el, mv, dmg * (i ? 0.6 : 1), at.b.x - from.b.x, at.b.z - from.b.z);
      from = at;
      cur = null;
      let bd = 8;
      for (const u of sim.units()) {
        const d = Math.hypot(u.b.x - at.b.x, u.b.z - at.b.z);
        if (d < bd && !hit.has(u.id) && canHurt(sim, p, u)) {
          bd = d;
          cur = u;
        }
      }
    }
  }
  sim.emit(p.b.x, p.b.z, ['l', ...pts]);
}

// ----------------------------------------------------------------- simulation

export function tickCombat(sim: Sim, dt: number) {
  for (const s of [...sim.shots.values()]) (s.wave ? tickWave : s.mv.turn ? tickReturning : tickShot)(sim, s, dt);
  for (const z of [...sim.zones.values()]) tickZone(sim, z, dt);
  tickArts(sim, dt);
}

function endShot(sim: Sim, s: Shot, hit: boolean) {
  sim.shots.delete(s.id);
  sim.emit(s.x, s.z, ['x', s.id, s.x, s.y, s.z, hit ? 1 : 0]);
  if (s.mv.aoe) area(sim, s.src, s.el, s.mv, s.dmg, s.x, s.y, s.z, s.mv.aoe);
  const r = s.mv.residue;
  if (r) addZone(sim, s.src, s.el, s.move, { dps: r.dps, burn: r.burn }, 1, s.x, s.z, { r: r.radius, ttl: r.ttl });
}

function tickShot(sim: Sim, s: Shot, dt: number) {
  const g = s.mv.gravity ?? 0;
  s.vy -= g * dt;
  const dx = s.vx * dt;
  const dy = s.vy * dt;
  const dz = s.vz * dt;
  const len2 = dx * dx + dy * dy + dz * dz || 1e-6;
  const rad = s.mv.radius ?? 0.5;

  // Nearest thing along this tick's path wins, so walls really do block.
  let tHit = Infinity;
  let target: Fighter | null = null;
  let dodges: [Player, number][] | undefined;
  for (const u of sim.units()) {
    if (!canHurt(sim, s.src, u)) continue;
    const cy = u.b.y + u.height / 2;
    const t = Math.min(1, Math.max(0, ((u.b.x - s.x) * dx + (cy - s.y) * dy + (u.b.z - s.z) * dz) / len2));
    const py = s.y + dy * t;
    if (Math.hypot(u.b.x - s.x - dx * t, u.b.z - s.z - dz * t) < u.radius + rad && py > u.b.y - rad && py < u.b.y + u.height + rad && t < tHit) {
      // Pass through invulnerable bodies. Wait for the blocking test before
      // rewarding anyone, since a nearer wall or another body can stop the shot.
      if (u.st.iframe > sim.now) {
        if (s.dmg > 0 && u.st.perfectUntil > sim.now && isPlayer(u)) (dodges ??= []).push([u, t]);
        continue;
      }
      tHit = t;
      target = u;
    }
  }
  const steps = Math.max(1, Math.ceil(Math.sqrt(len2) / 0.7));
  let blocked = false;
  for (let i = 1; i <= steps && !blocked; i++) {
    const t = i / steps;
    if (t > tHit) break;
    const x = s.x + dx * t;
    const y = s.y + dy * t;
    const z = s.z + dz * t;
    if (y < sim.gen.groundAt(x, z)) blocked = true;
    for (const w of sim.walls) if (y < w.top && Math.hypot(w.x - x, w.z - z) < w.r) blocked = true;
    if (!blocked) sim.gen.eachSolid(x, z, 3, (p) => {
      if (y < p.top && Math.hypot(p.x - x, p.z - z) < p.r) blocked = true;
    });
    if (blocked) tHit = t;
  }
  if (dodges) for (const [p, at] of dodges) if (at < tHit) perfectDodge(sim, p);
  const t = Math.min(1, tHit);
  s.x += dx * t;
  s.y += dy * t;
  s.z += dz * t;
  if (blocked) return endShot(sim, s, true);
  if (target) {
    if (!s.mv.aoe) strike(sim, s.src, target, s.el, s.mv, s.dmg, s.vx, s.vz);
    return endShot(sim, s, true);
  }
  if (sim.now >= s.ends) endShot(sim, s, false);
}

/** A blade that flies out, stops, and comes back along the same line, cutting everything it passes once each way. */
function tickReturning(sim: Sim, s: Shot, dt: number) {
  const out = s.vx * s.ax + s.vy * s.ay + s.vz * s.az < 0;
  s.vx += s.ax * dt;
  s.vy += s.ay * dt;
  s.vz += s.az * dt;
  if (out && s.vx * s.ax + s.vy * s.ay + s.vz * s.az >= 0) s.hit.clear();
  const dx = s.vx * dt;
  const dy = s.vy * dt;
  const dz = s.vz * dt;
  const len2 = dx * dx + dy * dy + dz * dz || 1e-6;
  const rad = s.mv.radius ?? 0.5;
  for (const u of [...sim.units()]) {
    if (u === s.src || s.hit.has(u.id) || !canHurt(sim, s.src, u)) continue;
    const cy = u.b.y + u.height / 2;
    const t = Math.min(1, Math.max(0, ((u.b.x - s.x) * dx + (cy - s.y) * dy + (u.b.z - s.z) * dz) / len2));
    const py = s.y + dy * t;
    if (Math.hypot(u.b.x - s.x - dx * t, u.b.z - s.z - dz * t) < u.radius + rad && py > u.b.y - rad && py < u.b.y + u.height + rad)
      if (strike(sim, s.src, u, s.el, s.mv, s.dmg, s.vx, s.vz)) s.hit.add(u.id);
  }
  s.x += dx;
  s.y += dy;
  s.z += dz;
  const stopped = s.y < sim.gen.groundAt(s.x, s.z) || sim.walls.some((w) => s.y < w.top && Math.hypot(w.x - s.x, w.z - s.z) < w.r);
  if (stopped || sim.now >= s.ends) endShot(sim, s, stopped);
}

function tickWave(sim: Sim, s: Shot, dt: number) {
  s.x += s.vx * dt;
  s.z += s.vz * dt;
  const g = Math.max(-0.4, sim.gen.groundAt(s.x, s.z));
  if (g - s.y > 2.2 || sim.now >= s.ends || sim.walls.some((w) => Math.hypot(w.x - s.x, w.z - s.z) < w.r + 0.4)) return endShot(sim, s, false);
  s.y = g;
  const sp = Math.hypot(s.vx, s.vz);
  const fx = s.vx / sp;
  const fz = s.vz / sp;
  for (const u of [...sim.units()]) {
    if (u === s.src || s.hit.has(u.id)) continue;
    const dx = u.b.x - s.x;
    const dz = u.b.z - s.z;
    if (Math.abs(dx * fx + dz * fz) < 1.5 + u.radius && Math.abs(dx * fz - dz * fx) < s.mv.radius! + u.radius && u.b.y < s.y + 2.6 && u.b.y + u.height > s.y - 1)
      if (strike(sim, s.src, u, s.el, s.mv, s.dmg, fx, fz)) s.hit.add(u.id);
  }
}

function tickZone(sim: Sim, z: Zone, dt: number) {
  const now = sim.now;
  if (z.mv.kind === 'sentry') return tickSentry(sim, z);
  if (z.follow) {
    if (z.src.dead) return void sim.zones.delete(z.id);
    z.x = z.src.b.x;
    z.y = z.src.b.y;
    z.z = z.src.b.z;
  } else if (z.vx || z.vz) {
    z.x += z.vx * dt;
    z.z += z.vz * dt;
    z.y = Math.max(-0.4, sim.gen.groundAt(z.x, z.z));
  }
  if (now < z.from) return;
  if (z.burst) {
    // Delayed strikes land once.
    sim.zones.delete(z.id);
    area(sim, z.src, z.el, z.mv, (z.mv.dmg ?? 0) * z.mul, z.x, z.y, z.z, z.r);
    return;
  }
  if (now >= z.ends) return void sim.zones.delete(z.id);
  const pull = z.mv.knock ?? 0;
  const pulse = now >= z.next;
  if (pulse) z.next = now + 0.5;
  if (!pulse && !pull) return;
  for (const u of [...sim.units()]) {
    if (u.dead) continue;
    const dx = u.b.x - z.x;
    const dz = u.b.z - z.z;
    const d = Math.hypot(dx, dz);
    if (d > z.r + u.radius || Math.abs(u.b.y - z.y) > 5) continue;
    if (z.mv.heal && pulse && isPlayer(u) && isAlly(z.src, u) && u.hp < u.maxHp) {
      const amt = z.mv.heal * 0.5;
      u.hp = Math.min(u.maxHp, u.hp + amt);
      sim.emit(u.b.x, u.b.z, ['h', u.id, amt]);
    }
    if (!canHurt(sim, z.src, u)) continue;
    if (pull && d > 0.5) {
      const heavy = isPlayer(u) ? 1 : u.def.heavy;
      u.b.vx += (dx / d) * pull * 4 * dt * heavy;
      u.b.vz += (dz / d) * pull * 4 * dt * heavy;
    }
    // Lingering damage can be avoided but cannot earn a perfect dodge.
    if (pulse && z.mv.dps && u.st.iframe <= now) strike(sim, z.src, u, z.el, { burn: z.mv.burn }, z.mv.dps * 0.5 * z.mul, dx, dz);
  }
}

// Creature attacks reuse the same machinery.
export function mobSpit(sim: Sim, m: Mob, tx: number, ty: number, tz: number, dmg: number) {
  const dx = tx - m.b.x;
  const dz = tz - m.b.z;
  const d = Math.hypot(dx, dz) || 1;
  const sp = 19;
  const grav = 9;
  const t = d / sp;
  const sy = m.b.y + m.height * 0.75;
  addShot(sim, m, -1, MOB_SPIT, { gravity: grav, radius: 0.55, ttl: 3, slow: 1.2 }, dmg, m.b.x + (dx / d) * 0.9, sy, m.b.z + (dz / d) * 0.9, (dx / d) * sp, (ty + 1 - sy) / t + 0.5 * grav * t, (dz / d) * sp);
}

export function mobNova(sim: Sim, m: Mob, dmg: number) {
  const off = Math.random() * 0.4;
  for (let i = 0; i < 16; i++) {
    const a = off + (i / 16) * Math.PI * 2;
    addShot(sim, m, -1, MOB_NOVA, { radius: 0.7, ttl: 2.4, knock: 6 }, dmg, m.b.x + Math.sin(a) * 3.4, m.b.y + 1.3, m.b.z + Math.cos(a) * 3.4, Math.sin(a) * 15, 0, Math.cos(a) * 15);
  }
}

export function mobSlam(sim: Sim, m: Mob, r: number, dmg: number) {
  const fx = Math.sin(m.yaw);
  const fz = Math.cos(m.yaw);
  const x = m.b.x + fx * m.radius;
  const z = m.b.z + fz * m.radius;
  sim.emit(x, z, ['z', sim.id(), m.id, MOB_SLAM, x, m.b.y, z, 0, 0, r, 0, 0.1]);
  area(sim, m, -1, { knock: 14, launch: 7 }, dmg, x, m.b.y, z, r);
}

/** A shard thrown high. The ring on the ground shows where it will land, and when. */
export function mobLob(sim: Sim, m: Mob, x: number, z: number, dmg: number) {
  addZone(sim, m, -1, MOB_LOB, { dmg, slow: 1.5, knock: 4 }, 1, x, z, { r: 3.2, delay: LOB_DELAY, ttl: 0.05 });
}

/** A wide swing across everything in front. */
export function mobSweep(sim: Sim, m: Mob, dmg: number) {
  const fx = Math.sin(m.yaw);
  const fz = Math.cos(m.yaw);
  for (const u of [...sim.players.values()]) {
    const dx = u.b.x - m.b.x;
    const dz = u.b.z - m.b.z;
    const d = Math.hypot(dx, dz);
    if (d > SWEEP_RANGE + u.radius || Math.abs(u.b.y - m.b.y) > 4.5) continue;
    if (d < m.radius + 0.8 || (dx * fx + dz * fz) / d > Math.cos(SWEEP_ARC)) strike(sim, m, u, -1, { knock: 11, launch: 4 }, dmg, dx, dz);
  }
  sim.emit(m.b.x, m.b.z, ['p', MOB_SWEEP, m.b.x, m.b.y, m.b.z, SWEEP_RANGE]);
}
