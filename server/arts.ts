import type { Cmd } from '../shared/physics.ts';
import { moveIndex, MOVES, SLOTS, STONE, type Move } from '../shared/moves.ts';
import { addZone, area, canHurt, CHEST, clearPath, isAlly, isPlayer, pick, sees, strike, type Fighter, type Zone } from './combat.ts';
import type { Player, Sim } from './sim.ts';

// The fifth and sixth moves of each element: things that are held, planted, tied
// on or answered with, rather than thrown. combat.ts decides whether a cast is
// allowed and pays for it; this file is what each of them then does.

export interface Tether {
  id: number;
  src: Fighter;
  tgt: Fighter;
  el: number;
  move: number;
  /** damage per second while it holds */
  dps: number;
  soak: number;
  /** how far the target may stray before it is dragged back; 0 for a line that only drains */
  leash: number;
  /** past this distance the line breaks */
  snap: number;
  /** share of the damage that comes back to the source as health */
  drain: number;
  ends: number;
  next: number;
}

export interface Trap {
  id: number;
  src: Player;
  el: number;
  move: number;
  mv: Move;
  mul: number;
  x: number;
  y: number;
  z: number;
  armed: number;
  ends: number;
}

interface Channel {
  mv: Move;
  el: number;
  move: number;
  mul: number;
  next: number;
  ay: number;
  ap: number;
}

interface Anchor {
  id: number;
  key: string;
  cd: number;
  x: number;
  y: number;
  z: number;
  ends: number;
  duel: Player['duel'];
}

// Kept beside the players rather than on them: nothing outside this file needs to know.
const channels = new WeakMap<Player, Channel>();
const anchors = new WeakMap<Player, Anchor>();

const heavyOf = (u: Fighter) => (isPlayer(u) ? 1 : u.def.heavy);

/** Returns false when the move found nothing to act on, so the caster gets their focus back. */
export function castArt(sim: Sim, p: Player, el: number, mv: Move, idx: number, mul: number, c: Cmd): boolean {
  const now = sim.now;
  const b = p.b;
  switch (mv.kind) {
    case 'beam':
      channels.set(p, { mv, el, move: idx, mul, next: now, ay: c.ay, ap: c.ap });
      p.st.chan = now + mv.channel!;
      return true;

    case 'tether': {
      const t = pick(sim, p, c, mv.range!, mv.arc!);
      if (!t) return false;
      for (const old of sim.tethers.values()) if (old.src === p) endTether(sim, old);
      strike(sim, p, t, el, { soak: mv.soak }, mv.dmg * mul, 0, 0);
      if (!t.dead) addTether(sim, p, t, el, idx, { dps: mv.dps! * mul, soak: mv.soak, leash: mv.leash!, snap: mv.leash! * 2.6, ttl: mv.ttl! });
      return true;
    }

    case 'rally':
      for (const u of sim.players.values()) {
        if (u.dead || !isAlly(p, u) || Math.hypot(u.b.x - b.x, u.b.z - b.z) > mv.radius! || Math.abs(u.b.y - b.y) > 6) continue;
        const s = u.st;
        if (mv.cleanse) s.burn = s.slow = s.root = s.soak = s.mark = 0;
        if (mv.haste) s.haste = Math.max(s.haste, now + mv.haste);
        const amt = Math.min(u.maxHp - u.hp, mv.heal ?? 0);
        u.hp += amt;
        sim.emit(u.b.x, u.b.z, ['h', u.id, amt]);
      }
      return true;

    case 'trap': {
      const mine = [...sim.traps.values()].filter((t) => t.src === p);
      // Oldest first: laying one too many digs up the first.
      while (mine.length >= (mv.max ?? 1)) endTrap(sim, mine.shift()!);
      const y = Math.max(-0.4, sim.gen.groundAt(b.x, b.z));
      const t: Trap = { id: sim.id(), src: p, el, move: idx, mv, mul, x: b.x, y, z: b.z, armed: now + mv.delay!, ends: now + mv.delay! + mv.ttl! };
      sim.traps.set(t.id, t);
      sim.emit(t.x, t.z, ['z', t.id, p.id, idx, t.x, y, t.z, 0, 0, mv.radius!, mv.delay!, mv.ttl!]);
      return true;
    }

    case 'counter':
      p.st.counter = now + mv.ttl!;
      return true;

    case 'swap': {
      const t = pick(sim, p, c, mv.range!, mv.arc!, true);
      // Things too heavy to shove are too heavy to trade with.
      if (!t || heavyOf(t) < 0.3) return false;
      const [x, y, z, ground] = [b.x, b.y, b.z, b.ground];
      const o = t.b;
      Object.assign(b, { x: o.x, y: o.y, z: o.z, vx: 0, vy: 0, vz: 0, ground: o.ground });
      Object.assign(o, { x, y, z, vx: 0, vy: 0, vz: 0, ground });
      p.st.root = 0;
      sim.net.jumped(p);
      sim.net.jumped(t);
      sim.emit(x, z, ['b', p.id, x, y, z, b.x, b.y, b.z, el]);
      sim.emit(b.x, b.z, ['b', t.id, b.x, b.y, b.z, x, y, z, el]);
      if (canHurt(sim, p, t)) strike(sim, p, t, el, { slow: mv.slow }, mv.dmg * mul, 0, 0);
      return true;
    }

    case 'sentry': {
      for (const z of sim.zones.values()) if (z.src === p && z.mv.kind === 'sentry') endZone(sim, z);
      const jar = addZone(sim, p, el, idx, mv, mul, b.x + Math.sin(c.ay) * mv.range!, b.z + Math.cos(c.ay) * mv.range!, { r: mv.radius!, ttl: mv.ttl! });
      // A beat to see it land before it starts biting.
      jar.next = now + 0.5;
      return true;
    }

    case 'recall': {
      const a: Anchor = { id: sim.id(), key: el + ':' + (idx % SLOTS), cd: mv.cd, x: b.x, y: b.y, z: b.z, ends: now + mv.ttl!, duel: p.duel };
      anchors.set(p, a);
      sim.emit(a.x, a.z, ['z', a.id, p.id, idx, a.x, a.y, a.z, 0, 0, 1, 0, mv.ttl!]);
      return true;
    }
  }
  return false;
}

/** Second half of a recall. False when there is no spark to go back to. */
export function comeBack(sim: Sim, p: Player, mv: Move, idx: number, mul: number): boolean {
  const a = anchors.get(p);
  if (!a || a.ends <= sim.now) return false;
  anchors.delete(p);
  sim.emit(a.x, a.z, ['u', a.id]);
  const b = p.b;
  // A duel or a trip home in between leaves the spark behind for good.
  if (a.duel !== p.duel || Math.hypot(a.x - b.x, a.z - b.z) > 80) return false;
  interrupt(p);
  const [x, y, z] = [b.x, b.y, b.z];
  Object.assign(b, { x: a.x, y: Math.max(a.y, sim.gen.groundAt(a.x, a.z)), z: a.z, vx: 0, vy: 0, vz: 0 });
  p.st.root = 0;
  p.st.iframe = Math.min(p.st.iframe, sim.now);
  sim.net.jumped(p);
  sim.emit(x, z, ['b', p.id, x, y, z, b.x, b.y, b.z]);
  const pop = mv.pop!;
  sim.emit(x, z, ['p', idx, x, y, z, pop.radius]);
  area(sim, p, p.rec.el, pop, pop.dmg * mul, x, y, z, pop.radius);
  return true;
}

/** Let go of a held beam and drop a brace. */
export function interrupt(p: Player) {
  channels.delete(p);
  p.st.chan = 0;
  p.st.counter = 0;
}

/** Every command carries the aim, so a held beam follows it. */
export function steer(p: Player, c: Cmd) {
  const ch = channels.get(p);
  if (!ch) return;
  ch.ay = c.ay;
  ch.ap = c.ap;
}

/** What a braced player sends back at whoever hit them. */
export function riposte(sim: Sim, p: Player, at: Fighter) {
  const mv = MOVES[STONE][5];
  const pop = mv.pop!;
  if (Math.hypot(at.b.x - p.b.x, at.b.z - p.b.z) > mv.range!) return;
  sim.emit(at.b.x, at.b.z, ['p', moveIndex(STONE, 5), at.b.x, at.b.y, at.b.z, pop.radius]);
  strike(sim, p, at, STONE, pop, pop.dmg * sim.dmgMul(p), 0, 0);
}

export function addTether(sim: Sim, src: Fighter, tgt: Fighter, el: number, move: number, o: { dps: number; soak?: number; leash: number; snap: number; ttl: number; drain?: number }) {
  const t: Tether = { id: sim.id(), src, tgt, el, move, dps: o.dps, soak: o.soak ?? 0, leash: o.leash, snap: o.snap, drain: o.drain ?? 0, ends: sim.now + o.ttl, next: sim.now + 0.5 };
  sim.tethers.set(t.id, t);
  sim.emit(src.b.x, src.b.z, ['t', t.id, src.id, tgt.id, move, o.ttl]);
  return t;
}

function endTether(sim: Sim, t: Tether) {
  if (sim.tethers.delete(t.id)) sim.emit(t.src.b.x, t.src.b.z, ['u', t.id]);
}
function endTrap(sim: Sim, t: Trap) {
  if (sim.traps.delete(t.id)) sim.emit(t.x, t.z, ['u', t.id]);
}
function endZone(sim: Sim, z: Zone) {
  if (sim.zones.delete(z.id)) sim.emit(z.x, z.z, ['u', z.id]);
}

export function tickArts(sim: Sim, dt: number) {
  const now = sim.now;
  for (const p of sim.players.values()) {
    const ch = channels.get(p);
    if (ch) {
      // A fresh status (death, a duel ending) or a stun lets go of the beam.
      if (p.dead || p.st.chan <= now || p.st.stun > now) interrupt(p);
      else
        while (now >= ch.next) {
          ch.next += ch.mv.tick!;
          beam(sim, p, ch);
        }
    }
    const a = anchors.get(p);
    if (a && (p.dead || a.ends <= now)) {
      anchors.delete(p);
      sim.emit(a.x, a.z, ['u', a.id]);
      // Unused, the spark still costs its cooldown.
      p.cds.set(a.key, now + a.cd);
    }
  }
  for (const t of [...sim.tethers.values()]) tickTether(sim, t, dt);
  for (const t of [...sim.traps.values()]) tickTrap(sim, t);
}

/** One pulse of a held beam: everything on the line burns, up to the first hill, wall or tree. */
function beam(sim: Sim, p: Player, ch: Channel) {
  const { mv } = ch;
  const cp = Math.cos(ch.ap);
  const f = [Math.sin(ch.ay) * cp, Math.sin(ch.ap), Math.cos(ch.ay) * cp];
  const sx = p.b.x;
  const sy = p.b.y + CHEST;
  const sz = p.b.z;
  let reach = mv.range!;
  for (let d = 1; d <= mv.range!; d += 0.7) {
    const x = sx + f[0] * d;
    const y = sy + f[1] * d;
    const z = sz + f[2] * d;
    let blocked = y < sim.gen.groundAt(x, z) || sim.walls.some((w) => y < w.top && Math.hypot(w.x - x, w.z - z) < w.r);
    if (!blocked) sim.gen.eachSolid(x, z, 3, (q) => {
      if (y < q.top && Math.hypot(q.x - x, q.z - z) < q.r) blocked = true;
    });
    if (blocked) {
      reach = d;
      break;
    }
  }
  for (const u of [...sim.units()]) {
    if (!canHurt(sim, p, u)) continue;
    const t = Math.min(reach, Math.max(0, (u.b.x - sx) * f[0] + (u.b.y + u.height / 2 - sy) * f[1] + (u.b.z - sz) * f[2]));
    const y = sy + f[1] * t;
    if (Math.hypot(u.b.x - sx - f[0] * t, u.b.z - sz - f[2] * t) < u.radius + mv.radius! && y > u.b.y - mv.radius! && y < u.b.y + u.height + mv.radius!)
      strike(sim, p, u, ch.el, { burn: mv.burn }, mv.dmg * ch.mul, f[0], f[2]);
  }
  // Long enough that the next pulse arrives before this one fades.
  sim.emit(sx, sz, ['n', p.id, ch.move, sx + f[0] * reach, sy + f[1] * reach, sz + f[2] * reach, mv.tick! * 1.7]);
}

function tickTether(sim: Sim, t: Tether, dt: number) {
  const { src, tgt } = t;
  const now = sim.now;
  const dx = src.b.x - tgt.b.x;
  const dz = src.b.z - tgt.b.z;
  const d = Math.hypot(dx, dz) || 0.001;
  const gone = (u: Fighter) => u.dead || sim.unit(u.id) !== u;
  if (now >= t.ends || gone(src) || gone(tgt) || d > t.snap || !canHurt(sim, src, tgt)) return endTether(sim, t);
  // A draining line needs a clear view; a wall or a hill between cuts it.
  if (t.drain && (src.st.stun > now || !sees(sim, src, tgt))) return endTether(sim, t);
  if (t.leash && d > t.leash) {
    // Past the end of the line they are reeled in, harder the further out they are. Their own legs still push back.
    const k = Math.min(1, heavyOf(tgt) * 1.5);
    const ux = dx / d;
    const uz = dz / d;
    const toward = tgt.b.vx * ux + tgt.b.vz * uz;
    const want = Math.min(14, 4 + (d - t.leash) * 6);
    if (toward < want) {
      const add = (want - toward) * k * Math.min(1, dt * 30);
      tgt.b.vx += ux * add;
      tgt.b.vz += uz * add;
    }
  }
  if (now < t.next) return;
  t.next = now + 0.5;
  if (tgt.st.iframe > now) return; // Ongoing tether damage cannot earn a perfect dodge.
  const before = tgt.hp;
  strike(sim, src, tgt, t.el, { soak: t.soak || undefined }, t.dps * 0.5, 0, 0);
  if (t.drain && !src.dead && tgt.hp < before) {
    const amt = Math.min(src.maxHp - src.hp, (before - Math.max(0, tgt.hp)) * t.drain);
    src.hp += amt;
    if (amt > 0) sim.emit(src.b.x, src.b.z, ['h', src.id, amt]);
  }
}

function tickTrap(sim: Sim, t: Trap) {
  const now = sim.now;
  if (now >= t.ends || !sim.players.has(t.src.id)) return endTrap(sim, t);
  if (now < t.armed) return;
  for (const u of sim.units()) {
    if (!canHurt(sim, t.src, u) || u.st.iframe > now) continue;
    if (Math.hypot(u.b.x - t.x, u.b.z - t.z) > t.mv.radius! + u.radius || Math.abs(u.b.y - t.y) > 2.5) continue;
    const pop = t.mv.pop!;
    endTrap(sim, t);
    sim.emit(t.x, t.z, ['p', t.move, t.x, t.y, t.z, pop.radius]);
    area(sim, t.src, t.el, pop, pop.dmg * t.mul, t.x, t.y, t.z, pop.radius);
    return;
  }
}

/** A planted jar that zaps the nearest enemy it can see. It lives in sim.zones so it is announced and expires like one. */
export function tickSentry(sim: Sim, z: Zone) {
  const now = sim.now;
  if (now >= z.ends) return void sim.zones.delete(z.id);
  if (sim.unit(z.src.id) !== z.src) return endZone(sim, z);
  if (now < z.next) return;
  z.next = now + z.mv.tick!;
  const top = z.y + 1.5;
  let best: Fighter | null = null;
  let bd = z.r;
  for (const u of sim.units()) {
    const d = Math.hypot(u.b.x - z.x, u.b.z - z.z);
    if (d < bd + u.radius && Math.abs(u.b.y - z.y) < 6 && canHurt(sim, z.src, u) && clearPath(sim, z.x, top, z.z, u.b.x, u.b.y + 1.4, u.b.z)) {
      bd = d;
      best = u;
    }
  }
  if (!best) return;
  sim.emit(z.x, z.z, ['l', z.x, top, z.z, best.b.x, best.b.y + best.height * 0.55, best.b.z]);
  strike(sim, z.src, best, z.el, {}, (z.mv.dmg ?? 0) * z.mul, best.b.x - z.x, best.b.z - z.z);
}
