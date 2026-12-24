import { ATTUNE_LEVELS, ELEMENTS } from '../shared/moves.ts';
import { GUILD_COLORS, type BeaconView, type GuildSummary, type GuildView } from '../shared/protocol.ts';
import { inHearth, RING, type Landmark } from '../shared/world.ts';
import type { Mob } from './gloam.ts';
import { newStatus, type Player, type Sim } from './sim.ts';
import type { GuildRec } from './store.ts';

export interface Duel {
  a: Player;
  b: Player;
  phase: 'count' | 'fight' | 'over';
  at: number;
  back: [number, number, number, number];
}

const BEACON_R = 10;
const CAPTURE_SECS = 12;
const GUILD_CAP = 40;
const RESPAWN = 5;
const RECALL = 4;

const clean = (s: unknown, max: number) =>
  String(s ?? '').normalize('NFC').replace(/[\p{C}]/gu, '').replace(/\s+/g, ' ').trim().slice(0, max);

export class Social {
  private sim: Sim;
  guilds = new Map<string, GuildRec>();
  private owners = new Map<string, string>(); // beacon key -> guild id
  private capture = new Map<string, { gid: string; pct: number }>();
  private dirtyScores = new Set<string>();
  duel: Duel | null = null;
  private beaconIn = 0;
  private payIn = 60;

  constructor(sim: Sim) {
    this.sim = sim;
    for (const g of sim.store.guilds()) this.guilds.set(g.id, g);
    for (const b of sim.store.beacons()) if (this.guilds.has(b.gid)) this.owners.set(b.key, b.gid);
  }

  /** Drop references to guilds that vanished while the player was away. */
  adopt(p: Player) {
    if (p.rec.gid && !this.guilds.has(p.rec.gid)) p.rec.gid = '';
  }

  left(p: Player) {
    if (p.duel) this.duelOver(p.duel, p.duel.a === p ? p.duel.b : p.duel.a);
  }

  tick(dt: number) {
    const sim = this.sim;
    this.tickDuel();
    for (const p of sim.players.values()) {
      if (!p.recallAt) continue;
      if (Math.hypot(p.b.x - p.recallX, p.b.z - p.recallZ) > 1.5) {
        p.recallAt = 0;
        sim.toast(p, 'You moved. The way home closes.');
      } else if (sim.now >= p.recallAt) {
        const [x, , z] = sim.hearthSpot();
        sim.teleport(p, x, z);
      }
    }
    this.beaconIn -= dt;
    if (this.beaconIn <= 0) {
      this.beaconIn = 0.25;
      this.tickBeacons(0.25);
    }
    this.payIn -= dt;
    if (this.payIn <= 0) {
      this.payIn = 60;
      const held = new Map<string, number>();
      for (const g of this.owners.values()) held.set(g, (held.get(g) ?? 0) + 1);
      for (const [gid, n] of held) this.score(gid, n * 5);
      for (const p of sim.players.values()) {
        const n = held.get(p.rec.gid);
        if (n) sim.giveXp(p, Math.min(24, n * 6));
      }
    }
  }

  // --------------------------------------------------------- shrines, recall

  private nearest(p: Player, r: number): Landmark | undefined {
    return this.sim.gen.landmarksNear(p.b.x, p.b.z, r)[0];
  }

  use(p: Player) {
    const sim = this.sim;
    if (p.dead || p.duel) return;
    const m = this.nearest(p, 8);
    if (m?.kind !== 'shrine') return;
    const el = ELEMENTS[m.el];
    if (p.rec.att & (1 << m.el)) {
      if (sim.now - p.lastHurt < 6) return sim.toast(p, 'The shrine will not warm you mid-fight.');
      p.hp = p.maxHp;
      p.focus = 100;
      return sim.toast(p, `The ${el.name} shrine warms you.`);
    }
    let have = 0;
    for (let i = 0; i < 5; i++) if (p.rec.att & (1 << i)) have++;
    const need = ATTUNE_LEVELS[have];
    if (p.rec.lvl < need) return sim.toast(p, `Reach level ${need} to take on ${el.name}.`, 'bad');
    p.rec.att |= 1 << m.el;
    p.rec.el = m.el;
    sim.toast(p, `${el.name} attuned`, 'big');
    if (p.rec.att === 31) sim.broadcast({ t: 'toast', m: `${p.rec.name} has mastered all five elements`, k: 'good' });
    sim.giveXp(p, 40);
    sim.pushProgress(p);
  }

  recall(p: Player) {
    const sim = this.sim;
    if (p.dead || p.duel || p.recallAt || inHearth(p.b.x, p.b.z)) return;
    if (sim.now - p.lastHurt < 5) return sim.toast(p, 'You cannot go home mid-fight.', 'bad');
    p.recallAt = sim.now + RECALL;
    p.recallX = p.b.x;
    p.recallZ = p.b.z;
    sim.toast(p, 'Stand still. Going home.');
  }

  // ------------------------------------------------------------------ deaths

  died(p: Player, by: Player | Mob) {
    const sim = this.sim;
    p.dead = true;
    p.hp = 0;
    p.recallAt = 0;
    p.respawnAt = sim.now + RESPAWN;
    p.rec.deaths++;
    const lost = p.streak;
    p.streak = 0;
    sim.emit(p.b.x, p.b.z, ['k', p.id, by.id]);
    const killer = by.kind === 'player' ? by : this.assist(p);
    if (killer && killer !== p) {
      killer.rec.kills++;
      killer.streak++;
      killer.glow = Math.min(100, killer.glow + 18);
      // Farming the same newcomer is worth little; ending a streak is worth a lot.
      const gap = Math.min(1.5, Math.max(0.25, 1 + (p.rec.lvl - killer.rec.lvl) * 0.12));
      sim.giveXp(killer, (45 + Math.min(10, lost) * 12) * gap);
      if (killer.rec.gid) this.score(killer.rec.gid, 3);
      sim.broadcast({ t: 'kill', a: killer.rec.name, b: p.rec.name, id: killer.id, vid: p.id, streak: killer.streak });
      sim.pushRoster(killer);
    }
    sim.send(p, { t: 'died', by: killer ? killer.rec.name : by.kind === 'mob' ? `${by.def.boss ? 'the' : /^[AEIOU]/.test(by.def.name) ? 'an' : 'a'} ${by.def.name}` : 'the wild', wait: RESPAWN });
    sim.pushProgress(p);
    sim.pushRoster(p);
  }

  /** Someone who hurt them in the last ten seconds gets the credit. */
  private assist(p: Player): Player | null {
    let best: Player | null = null;
    let at = this.sim.now - 10;
    for (const [id, t] of p.hurtBy) {
      const q = this.sim.players.get(id);
      if (q && t > at) {
        best = q;
        at = t;
      }
    }
    return best;
  }

  respawn(p: Player) {
    const sim = this.sim;
    let [x, , z] = sim.hearthSpot();
    let bd = Math.hypot(p.b.x, p.b.z);
    if (p.rec.gid)
      for (const m of sim.gen.landmarksNear(p.b.x, p.b.z, Math.min(bd, 900))) {
        const d = Math.hypot(m.x - p.b.x, m.z - p.b.z);
        if (m.kind === 'beacon' && this.owners.get(m.key) === p.rec.gid && d < bd) {
          bd = d;
          x = m.x + 4;
          z = m.z + 4;
        }
      }
    sim.revive(p, x, z);
  }

  // ----------------------------------------------------------------- beacons

  beaconViews(): BeaconView[] {
    return [...this.owners].map(([key, gid]) => {
      const g = this.guilds.get(gid)!;
      return { key, gid, tag: g.tag, col: g.col };
    });
  }

  private tickBeacons(dt: number) {
    const sim = this.sim;
    const seen = new Map<string, { m: Landmark; ps: Player[] }>();
    for (const p of sim.players.values()) {
      if (p.dead || p.duel) continue;
      const m = sim.gen.landmarksNear(p.b.x, p.b.z, BEACON_R).find((l) => l.kind === 'beacon');
      if (!m) continue;
      const e = seen.get(m.key) ?? { m, ps: [] };
      e.ps.push(p);
      seen.set(m.key, e);
    }
    for (const [key, c] of this.capture)
      if (!seen.has(key)) {
        c.pct -= dt / CAPTURE_SECS;
        if (c.pct <= 0) this.capture.delete(key);
      }
    for (const [key, { m, ps }] of seen) {
      const owner = this.owners.get(key) ?? '';
      const gids = new Set(ps.map((p) => p.rec.gid).filter(Boolean));
      let c = this.capture.get(key);
      let state = '';
      if (!gids.size) state = 'Join or found a guild to claim this beacon';
      else if (gids.size > 1) state = 'Contested';
      else {
        const gid = [...gids][0];
        if (gid === owner) {
          state = 'Held by your guild';
          this.capture.delete(key);
          c = undefined;
        } else {
          c ??= { gid, pct: 0 };
          if (c.gid === gid) c.pct += (Math.min(3, ps.filter((p) => p.rec.gid === gid).length) * dt) / CAPTURE_SECS;
          else {
            // Burn down a rival's progress before starting our own.
            c.pct -= dt / 4;
            if (c.pct <= 0) c = { gid, pct: 0 };
          }
          this.capture.set(key, c);
          state = owner ? 'Taking the beacon' : 'Lighting the beacon';
          if (c.pct >= 1) {
            this.capture.delete(key);
            c = undefined;
            this.claim(m, gid, ps, owner);
            state = 'Held by your guild';
          }
        }
      }
      for (const p of ps) sim.send(p, { t: 'cap', key, pct: c ? Math.min(1, c.pct) : 0, state });
    }
  }

  private claim(m: Landmark, gid: string, ps: Player[], owner: string) {
    const sim = this.sim;
    const g = this.guilds.get(gid)!;
    this.owners.set(m.key, gid);
    sim.store.saveBeacon(m.key, gid);
    this.score(gid, owner ? 35 : 20);
    for (const p of ps) if (p.rec.gid === gid) sim.giveXp(p, 50);
    sim.broadcast({ t: 'beacons', list: this.beaconViews() });
    const from = this.guilds.get(owner);
    sim.broadcast({ t: 'toast', m: from ? `${g.name} took ${m.name} from ${from.name}` : `${g.name} lit the beacon at ${m.name}`, k: 'good' });
    this.pushGuild(gid);
    this.pushGuild(owner);
  }

  // ------------------------------------------------------------------ guilds

  score(gid: string, n: number) {
    const g = this.guilds.get(gid);
    if (!g) return;
    g.score += n;
    this.dirtyScores.add(gid);
  }

  saveScores() {
    for (const id of this.dirtyScores) {
      const g = this.guilds.get(id);
      if (g) this.sim.store.saveGuild(g);
    }
    this.dirtyScores.clear();
  }

  private held(gid: string) {
    let n = 0;
    for (const g of this.owners.values()) if (g === gid) n++;
    return n;
  }

  private online(gid: string) {
    return [...this.sim.players.values()].filter((p) => p.rec.gid === gid);
  }

  private members(gid: string) {
    // Live records are fresher than the store.
    const live = new Map(this.online(gid).map((p) => [p.rec.pid, p]));
    const rows = this.sim.store.members(gid).filter((r) => !live.has(r.pid));
    return [...[...live.values()].map((p) => ({ rec: p.rec, online: true })), ...rows.map((rec) => ({ rec, online: false }))]
      .filter((r) => r.rec.gid === gid);
  }

  view(gid: string): GuildView | null {
    const g = this.guilds.get(gid);
    if (!g) return null;
    return {
      id: g.id, name: g.name, tag: g.tag, col: g.col, open: g.open, score: g.score, beacons: this.held(gid),
      members: this.members(gid)
        .map(({ rec, online }) => ({ pid: rec.pid, name: rec.name, lvl: rec.lvl, online, leader: rec.pid === g.leader }))
        .sort((a, b) => Number(b.leader) - Number(a.leader) || Number(b.online) - Number(a.online) || b.lvl - a.lvl),
    };
  }

  pushGuild(gid: string) {
    if (!gid) return;
    const g = this.view(gid);
    for (const p of this.online(gid)) this.sim.send(p, { t: 'guild', g });
  }

  private setGuild(p: Player, gid: string) {
    p.rec.gid = gid;
    p.invites.clear();
    this.sim.store.save(p.rec);
    this.sim.pushProgress(p);
    this.sim.pushRoster(p);
    if (!gid) this.sim.send(p, { t: 'guild', g: null });
  }

  private enter(p: Player, g: GuildRec) {
    if (this.members(g.id).length >= GUILD_CAP) return this.sim.toast(p, `${g.name} is full.`, 'bad');
    this.setGuild(p, g.id);
    this.pushGuild(g.id);
    this.say(g.id, `${p.rec.name} joined the guild`);
  }

  private say(gid: string, m: string) {
    for (const p of this.online(gid)) this.sim.send(p, { t: 'chat', ch: 'sys', m });
  }

  guildOp(p: Player, m: any) {
    const sim = this.sim;
    const mine = this.guilds.get(p.rec.gid);
    const lead = mine?.leader === p.rec.pid;
    switch (m.op) {
      case 'list': {
        const list: GuildSummary[] = [...this.guilds.values()]
          .sort((a, b) => b.score - a.score)
          .slice(0, 40)
          .map((g) => ({ id: g.id, name: g.name, tag: g.tag, col: g.col, open: g.open, score: g.score, beacons: this.held(g.id), size: this.members(g.id).length }));
        return sim.send(p, { t: 'guilds', list });
      }
      case 'create': {
        if (mine) return sim.toast(p, 'Leave your guild first.', 'bad');
        const name = clean(m.name, 22);
        const tag = clean(m.tag, 4).toUpperCase();
        if (name.length < 3) return sim.toast(p, 'Guild names need at least 3 letters.', 'bad');
        if (!/^[\p{L}\p{N}]{2,4}$/u.test(tag)) return sim.toast(p, 'Tags are 2 to 4 letters or numbers.', 'bad');
        for (const g of this.guilds.values()) {
          if (g.name.toLowerCase() === name.toLowerCase()) return sim.toast(p, 'That guild name is taken.', 'bad');
          if (g.tag === tag) return sim.toast(p, 'That tag is taken.', 'bad');
        }
        const g: GuildRec = {
          id: crypto.randomUUID().slice(0, 8), name, tag, open: true, leader: p.rec.pid, score: 0,
          col: Math.min(GUILD_COLORS.length - 1, Math.max(0, m.col | 0)),
        };
        this.guilds.set(g.id, g);
        sim.store.saveGuild(g);
        this.setGuild(p, g.id);
        this.pushGuild(g.id);
        sim.broadcast({ t: 'toast', m: `${p.rec.name} founded ${g.name}`, k: 'good' });
        return;
      }
      case 'join': {
        const g = this.guilds.get(String(m.id));
        if (!g) return sim.toast(p, 'That guild is gone.', 'bad');
        if (mine) return sim.toast(p, 'Leave your guild first.', 'bad');
        if (!g.open && !p.invites.has(g.id)) return sim.toast(p, `${g.name} is invite only.`, 'bad');
        return this.enter(p, g);
      }
      case 'invite': {
        if (!mine) return;
        const q = sim.players.get(Number(m.id));
        if (!q || q === p) return;
        if (q.rec.gid) return sim.toast(p, `${q.rec.name} already has a guild.`, 'bad');
        q.invites.add(mine.id);
        sim.send(q, { t: 'invite', id: mine.id, name: mine.name, tag: mine.tag, from: p.rec.name });
        return sim.toast(p, `Invited ${q.rec.name}.`);
      }
      case 'leave':
        if (!mine) return;
        this.setGuild(p, '');
        return this.afterLeave(mine, p.rec.pid, p.rec.name);
      case 'kick': {
        const pid = String(m.id);
        if (!mine || !lead || pid === p.rec.pid) return;
        const target = this.members(mine.id).find((r) => r.rec.pid === pid);
        if (!target) return;
        const live = [...sim.players.values()].find((q) => q.rec.pid === pid);
        if (live) {
          this.setGuild(live, '');
          sim.toast(live, `You were removed from ${mine.name}.`, 'bad');
        } else sim.store.setGuild(pid, '');
        return this.afterLeave(mine, pid, target.rec.name);
      }
      case 'lead': {
        const pid = String(m.id);
        if (!mine || !lead || !this.members(mine.id).some((r) => r.rec.pid === pid)) return;
        mine.leader = pid;
        sim.store.saveGuild(mine);
        return this.pushGuild(mine.id);
      }
      case 'open':
        if (!mine || !lead) return;
        mine.open = !mine.open;
        sim.store.saveGuild(mine);
        return this.pushGuild(mine.id);
    }
  }

  private afterLeave(g: GuildRec, pid: string, name: string) {
    const sim = this.sim;
    const rest = this.members(g.id);
    if (!rest.length) {
      this.guilds.delete(g.id);
      this.dirtyScores.delete(g.id);
      sim.store.dropGuild(g.id);
      for (const [key, gid] of [...this.owners])
        if (gid === g.id) {
          this.owners.delete(key);
          sim.store.saveBeacon(key, '');
        }
      sim.broadcast({ t: 'beacons', list: this.beaconViews() });
      return;
    }
    if (g.leader === pid) {
      g.leader = (rest.find((r) => r.online) ?? rest[0]).rec.pid;
      sim.store.saveGuild(g);
    }
    this.say(g.id, `${name} left the guild`);
    this.pushGuild(g.id);
  }

  // -------------------------------------------------------------------- chat

  chat(p: Player, ch: 'all' | 'guild', raw: string) {
    const m = clean(raw, 160);
    if (!m) return;
    if (p.chatBudget < 1) return this.sim.toast(p, 'Slow down a little.');
    p.chatBudget--;
    const g = this.guilds.get(p.rec.gid);
    const to = ch === 'guild' && g ? this.online(g.id) : [...this.sim.players.values()];
    const msg = { t: 'chat', ch: ch === 'guild' && g ? 'guild' : 'all', from: p.rec.name, id: p.id, tag: g?.tag, col: g?.col, m } as const;
    for (const q of to) this.sim.send(q, msg);
  }

  sendTop(p: Player) {
    this.sim.saveAll();
    const players = this.sim.store.top(12).map((r) => ({ name: r.name, lvl: r.lvl, kills: r.kills, wins: r.wins, tag: this.guilds.get(r.gid)?.tag ?? '' }));
    this.sim.send(p, { t: 'top', players });
  }

  // ------------------------------------------------------------------- duels

  duelOp(p: Player, op: string, id: number) {
    const sim = this.sim;
    const q = sim.players.get(id);
    if (!q || q === p) return;
    if (op === 'ask') {
      if (p.duel || p.dead || q.duel) return sim.toast(p, 'Not right now.', 'bad');
      if (q.challenge && q.challenge.until > sim.now) return sim.toast(p, `${q.rec.name} is already being challenged.`);
      q.challenge = { from: p.id, until: sim.now + 25 };
      sim.send(q, { t: 'duelask', id: p.id, name: p.rec.name });
      return sim.toast(p, `Challenged ${q.rec.name}.`);
    }
    if (p.challenge?.from !== id || p.challenge.until < sim.now) return;
    p.challenge = null;
    if (op !== 'yes') return sim.toast(q, `${p.rec.name} declined.`);
    if (this.duel) {
      for (const u of [p, q]) sim.toast(u, 'The Ring is busy. Try again in a minute.');
      return;
    }
    if (p.dead || q.dead) return;
    const d: Duel = { a: q, b: p, phase: 'count', at: sim.now + 3, back: [q.b.x, q.b.z, p.b.x, p.b.z] };
    this.duel = d;
    [q, p].forEach((u, i) => {
      u.duel = d;
      u.cds.clear();
      sim.revive(u, RING.x + (i ? 12 : -12), RING.z);
      u.st = newStatus();
      u.yaw = i ? -Math.PI / 2 : Math.PI / 2;
      u.glow = 0;
      sim.send(u, { t: 'duel', phase: 'count', vs: (i ? q : p).rec.name, secs: 3 });
    });
    sim.broadcast({ t: 'toast', m: `${q.rec.name} and ${p.rec.name} are duelling in the Ring` });
  }

  private tickDuel() {
    const d = this.duel;
    if (!d) return;
    const sim = this.sim;
    if (d.phase === 'count' && sim.now >= d.at) {
      d.phase = 'fight';
      d.at = sim.now + 120;
      sim.send(d.a, { t: 'duel', phase: 'fight', vs: d.b.rec.name });
      sim.send(d.b, { t: 'duel', phase: 'fight', vs: d.a.rec.name });
    } else if (d.phase === 'fight' && sim.now >= d.at) this.duelOver(d, d.a.hp / d.a.maxHp >= d.b.hp / d.b.maxHp ? d.a : d.b);
    for (const p of [d.a, d.b]) {
      const dx = p.b.x - RING.x;
      const dz = p.b.z - RING.z;
      const r = Math.hypot(dx, dz);
      if (d.phase !== 'over' && r > RING.r) {
        p.b.x = RING.x + (dx / r) * (RING.r - 0.2);
        p.b.z = RING.z + (dz / r) * (RING.r - 0.2);
        p.b.vx = -dx * 0.3;
        p.b.vz = -dz * 0.3;
      }
    }
  }

  duelOver(d: Duel, winner: Player) {
    if (d.phase === 'over') return;
    d.phase = 'over';
    this.duel = null;
    const sim = this.sim;
    const loser = winner === d.a ? d.b : d.a;
    winner.rec.wins++;
    for (const p of [d.a, d.b]) {
      const i = p === d.a ? 0 : 2;
      p.duel = null;
      sim.revive(p, d.back[i], d.back[i + 1]);
      sim.send(p, { t: 'duel', phase: 'end', vs: (p === d.a ? d.b : d.a).rec.name, won: p === winner });
    }
    sim.giveXp(winner, 45);
    sim.giveXp(loser, 15);
    sim.broadcast({ t: 'toast', m: `${winner.rec.name} beat ${loser.rec.name} in the Ring`, k: 'good' });
  }
}
