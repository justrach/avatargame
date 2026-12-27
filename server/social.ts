import { DRIVE_GLOW, DRIVE_GOAL, DRIVE_RENOWN, FACTIONS, factionFor, GUILD_CAP } from '../shared/factions.ts';
import { ATTUNE_LEVELS, ELEMENTS } from '../shared/moves.ts';
import { GUILD_COLORS, type BeaconView, type DropView, type GuildSummary, type GuildView } from '../shared/protocol.ts';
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

export interface LootDrop extends DropView {
  expiresAt: number;
}

const BEACON_R = 10;
const CAPTURE_SECS = 12;
const RESPAWN = 5;
const RECALL = 4;

export const MAX_POWER = 10;
export const MIN_POWER = -10;
export const POWER_PER_BEACON = 5;
export const POWER_DEATH_LOSS = 4;
export const POWER_ENEMY_LOSS = 5;
export const COMBAT_TAG_SECS = 15;
export const DROP_TTL = 60;
export const DROP_PICKUP_R = 2.6;

const clean = (s: unknown, max: number) =>
  String(s ?? '').normalize('NFC').replace(/[\p{C}]/gu, '').replace(/\s+/g, ' ').trim().slice(0, max);

const ensureGuild = (g: GuildRec) => {
  g.vault ??= 0;
  g.home ??= '';
  g.allies ??= [];
  g.enemies ??= [];
  g.allyAsks ??= [];
  return g;
};

export class Social {
  private sim: Sim;
  guilds = new Map<string, GuildRec>();
  private owners = new Map<string, string>(); // beacon key -> guild id
  private capture = new Map<string, { gid: string; pct: number }>();
  private dirtyScores = new Set<string>();
  drops = new Map<number, LootDrop>();
  duel: Duel | null = null;
  private beaconIn = 0;
  private payIn = 60;

  constructor(sim: Sim) {
    this.sim = sim;
    for (const g of sim.store.guilds()) this.guilds.set(g.id, ensureGuild(g));
    for (const b of sim.store.beacons()) if (this.guilds.has(b.gid)) this.owners.set(b.key, b.gid);
  }

  /** Drop references to guilds that vanished while the player was away. */
  adopt(p: Player) {
    if (p.rec.gid && !this.guilds.has(p.rec.gid)) p.rec.gid = '';
    p.rec.spoils ??= 0;
    p.rec.power ??= MAX_POWER;
  }

  left(p: Player) {
    if (p.duel) this.duelOver(p.duel, p.duel.a === p ? p.duel.b : p.duel.a);
  }

  // ------------------------------------------------ combat tag, loot & power

  inCombat(p: Player) {
    return p.combatUntil > this.sim.now && !p.dead && !p.duel;
  }

  tagCombat(p: Player) {
    if (p.dead || p.duel) return;
    const sim = this.sim;
    const was = p.combatUntil > sim.now;
    p.combatUntil = sim.now + COMBAT_TAG_SECS;
    if (!was || sim.now - p.combatSent >= 2) {
      p.combatSent = sim.now;
      sim.send(p, { t: 'combat', secs: COMBAT_TAG_SECS });
    }
  }

  clearCombat(p: Player) {
    const was = p.combatUntil > -99;
    p.combatUntil = -99;
    p.combatSent = 0;
    if (was) this.sim.send(p, { t: 'combat', secs: 0 });
  }

  addSpoils(p: Player, amount: number) {
    if (amount <= 0) return;
    p.rec.spoils = Math.max(0, Math.floor((p.rec.spoils ?? 0) + amount));
    this.sim.pushProgress(p);
  }

  allied(gidA: string, gidB: string): boolean {
    if (!gidA || !gidB || gidA === gidB) return false;
    const a = this.guilds.get(gidA);
    const b = this.guilds.get(gidB);
    return Boolean(a && b && a.allies?.includes(gidB) && b.allies?.includes(gidA));
  }

  enemies(gidA: string, gidB: string): boolean {
    if (!gidA || !gidB || gidA === gidB) return false;
    return Boolean(this.guilds.get(gidA)?.enemies?.includes(gidB));
  }

  guildPower(gid: string): number {
    return this.members(gid).reduce((sum, m) => sum + Math.round(m.rec.power ?? MAX_POWER), 0);
  }

  guildMaxPower(gid: string): number {
    return this.members(gid).length * MAX_POWER;
  }

  maxBeacons(gid: string): number {
    return Math.max(0, Math.floor(this.guildPower(gid) / POWER_PER_BEACON));
  }

  isRaidable(gid: string): boolean {
    const h = this.held(gid);
    return h > 0 && this.guildPower(gid) < h * POWER_PER_BEACON;
  }

  dropViews(): DropView[] {
    return [...this.drops.values()].map(({ id, x, y, z, spoils, xp, from, col }) => ({ id, x, y, z, spoils, xp, from, col }));
  }

  private spawnDrop(p: Player, spoils: number, xp: number): LootDrop | null {
    if (spoils <= 0 && xp <= 0) return null;
    const sim = this.sim;
    const id = sim.id();
    const g = this.guilds.get(p.rec.gid);
    const drop: LootDrop = {
      id,
      x: Math.round(p.b.x * 100) / 100,
      y: Math.round(sim.gen.groundAt(p.b.x, p.b.z) * 100) / 100,
      z: Math.round(p.b.z * 100) / 100,
      spoils,
      xp,
      from: p.rec.name,
      col: g ? GUILD_COLORS[g.col] : 0xf2b33d,
      expiresAt: sim.now + DROP_TTL,
    };
    this.drops.set(id, drop);
    sim.broadcast({ t: 'drops', add: [{ id: drop.id, x: drop.x, y: drop.y, z: drop.z, spoils, xp, from: drop.from, col: drop.col }] });
    return drop;
  }

  private tickDrops() {
    if (!this.drops.size) return;
    const sim = this.sim;
    const gone: number[] = [];
    for (const [id, d] of this.drops) {
      if (sim.now >= d.expiresAt) {
        gone.push(id);
        continue;
      }
      for (const p of sim.players.values()) {
        if (p.dead || p.duel) continue;
        if (Math.hypot(p.b.x - d.x, p.b.z - d.z) <= DROP_PICKUP_R) {
          if (d.spoils > 0) this.addSpoils(p, d.spoils);
          if (d.xp > 0) sim.giveXp(p, d.xp);
          sim.toast(p, `Looted ${d.spoils} spoils${d.xp > 0 ? ` and ${d.xp} XP` : ''} from ${d.from}`, 'good');
          gone.push(id);
          break;
        }
      }
    }
    if (gone.length) {
      for (const id of gone) this.drops.delete(id);
      sim.broadcast({ t: 'drops', del: gone });
    }
  }

  tick(dt: number) {
    const sim = this.sim;
    this.tickDuel();
    this.tickDrops();
    for (const p of sim.players.values()) {
      if (!p.recallAt) continue;
      if (Math.hypot(p.b.x - p.recallX, p.b.z - p.recallZ) > 1.5) {
        p.recallAt = 0;
        p.recallHome = false;
        sim.toast(p, 'You moved. The way home closes.');
      } else if (sim.now >= p.recallAt) {
        const dest = p.recallHome ? this.guildHomeSpot(p.rec.gid) : null;
        if (dest) {
          sim.teleport(p, dest[0], dest[1]);
          sim.toast(p, 'Arrived at guild home.', 'good');
        } else {
          const [x, , z] = sim.hearthSpot();
          sim.teleport(p, x, z);
        }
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
        if (n) {
          sim.giveXp(p, Math.min(24, n * 6));
          this.addSpoils(p, Math.min(40, n * 10));
        }
      }
    }
  }

  private guildHomeSpot(gid: string): [number, number] | null {
    const g = this.guilds.get(gid);
    if (!g) return null;
    const key = g.home && this.owners.get(g.home) === gid ? g.home : [...this.owners].find(([, owner]) => owner === gid)?.[0];
    if (!key) return null;
    const m = this.sim.gen.landmarksNear(0, 0, 1400).find((l) => l.key === key);
    return m ? [m.x + 4, m.z + 4] : null;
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
      if (this.inCombat(p) || sim.now - p.lastHurt < 6) return sim.toast(p, 'The shrine will not warm you mid-fight.');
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
    if (this.inCombat(p)) {
      const secs = Math.max(1, Math.ceil(p.combatUntil - sim.now));
      return sim.toast(p, `You cannot go home mid-battle (${secs}s left).`, 'bad');
    }
    if (sim.now - p.lastHurt < 5) return sim.toast(p, 'You cannot go home mid-fight.', 'bad');
    p.recallHome = false;
    p.recallAt = sim.now + RECALL;
    p.recallX = p.b.x;
    p.recallZ = p.b.z;
    sim.toast(p, 'Stand still. Going home.');
  }

  // ------------------------------------------------------- deaths & combat-log

  private dropAndDrain(p: Player, killer: Player | null, isCombatLog: boolean) {
    const isEnemy = Boolean(killer && this.enemies(killer.rec.gid, p.rec.gid));
    const powerLoss = isCombatLog || isEnemy ? POWER_ENEMY_LOSS : POWER_DEATH_LOSS;
    p.rec.power = Math.max(MIN_POWER, Math.min(MAX_POWER, (p.rec.power ?? MAX_POWER) - powerLoss));
    const carried = Math.max(0, Math.floor(p.rec.spoils ?? 0));
    const droppedXp = Math.floor(p.rec.xp * 0.25);
    p.rec.spoils = 0;
    p.rec.xp = Math.max(0, p.rec.xp - droppedXp);
    const trophy = killer || isCombatLog ? Math.max(5, carried) : carried;
    this.spawnDrop(p, trophy, droppedXp);
    return { dropped: trophy, isEnemy };
  }

  combatLog(p: Player) {
    const sim = this.sim;
    if (p.dead || p.duel) return;
    this.clearCombat(p);
    p.dead = true;
    p.hp = 0;
    p.recallAt = 0;
    p.recallHome = false;
    p.respawnAt = sim.now + RESPAWN;
    p.rec.deaths++;
    const lost = p.streak;
    p.streak = 0;
    const killer = this.assist(p);
    const { dropped, isEnemy } = this.dropAndDrain(p, killer, true);
    sim.emit(p.b.x, p.b.z, ['k', p.id, killer?.id ?? p.id]);
    if (killer && killer !== p) {
      killer.rec.kills++;
      killer.streak++;
      killer.glow = Math.min(100, killer.glow + 18);
      const gap = Math.min(1.5, Math.max(0.25, 1 + (p.rec.lvl - killer.rec.lvl) * 0.12));
      sim.giveXp(killer, (45 + Math.min(10, lost) * 12) * gap);
      if (isEnemy) {
        this.addSpoils(killer, 10);
        if (killer.rec.gid) this.score(killer.rec.gid, 5);
      } else if (killer.rec.gid) this.score(killer.rec.gid, 3);
      sim.broadcast({ t: 'kill', a: killer.rec.name, b: p.rec.name, id: killer.id, vid: p.id, streak: killer.streak });
      sim.pushRoster(killer);
    }
    sim.broadcast({ t: 'toast', m: `${p.rec.name} quit mid-battle and dropped ${dropped} spoils!`, k: 'bad' });
    sim.onFactionEvent?.('combat_log', `${p.rec.name} quit mid-battle and dropped ${dropped} spoils`, this.guilds.get(p.rec.gid)?.tag, dropped);
    this.pushGuild(p.rec.gid);
    if (killer?.rec.gid && killer.rec.gid !== p.rec.gid) this.pushGuild(killer.rec.gid);
  }

  died(p: Player, by: Player | Mob) {
    const sim = this.sim;
    this.clearCombat(p);
    p.dead = true;
    p.hp = 0;
    p.recallAt = 0;
    p.recallHome = false;
    p.respawnAt = sim.now + RESPAWN;
    p.rec.deaths++;
    const lost = p.streak;
    p.streak = 0;
    sim.emit(p.b.x, p.b.z, ['k', p.id, by.id]);
    const killer = by.kind === 'player' ? by : this.assist(p);
    const { dropped, isEnemy } = this.dropAndDrain(p, killer, false);
    if (killer && killer !== p) {
      killer.rec.kills++;
      killer.streak++;
      killer.glow = Math.min(100, killer.glow + 18);
      // Farming the same newcomer is worth little; ending a streak is worth a lot.
      const gap = Math.min(1.5, Math.max(0.25, 1 + (p.rec.lvl - killer.rec.lvl) * 0.12));
      sim.giveXp(killer, (45 + Math.min(10, lost) * 12) * gap);
      if (isEnemy) {
        this.addSpoils(killer, 10);
        if (killer.rec.gid) this.score(killer.rec.gid, 5);
      } else if (killer.rec.gid) this.score(killer.rec.gid, 3);
      sim.broadcast({ t: 'kill', a: killer.rec.name, b: p.rec.name, id: killer.id, vid: p.id, streak: killer.streak });
      sim.pushRoster(killer);
    }
    sim.send(p, { t: 'died', by: killer ? killer.rec.name : by.kind === 'mob' ? `${by.def.boss ? 'the' : /^[AEIOU]/.test(by.def.name) ? 'an' : 'a'} ${by.def.name}` : 'the wild', wait: RESPAWN, dropped });
    sim.pushProgress(p);
    sim.pushRoster(p);
    this.pushGuild(p.rec.gid);
    if (killer?.rec.gid && killer.rec.gid !== p.rec.gid) this.pushGuild(killer.rec.gid);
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
          const raid = Boolean(owner && this.isRaidable(owner));
          const heldCount = this.held(gid);
          const maxB = this.maxBeacons(gid);
          if (heldCount >= maxB && !raid) {
            const pwr = this.guildPower(gid);
            state = `Need more guild power (${pwr}/${(heldCount + 1) * POWER_PER_BEACON}) to claim`;
            this.capture.delete(key);
            c = undefined;
          } else {
            const rate = raid ? 2 : 1;
            c ??= { gid, pct: 0 };
            if (c.gid === gid) c.pct += (Math.min(3, ps.filter((p) => p.rec.gid === gid).length) * rate * dt) / CAPTURE_SECS;
            else {
              // Burn down a rival's progress before starting our own.
              c.pct -= dt / 4;
              if (c.pct <= 0) c = { gid, pct: 0 };
            }
            this.capture.set(key, c);
            state = raid ? 'Raiding under-powered beacon (2x)' : owner ? 'Taking the beacon' : 'Lighting the beacon';
            if (c.pct >= 1) {
              this.capture.delete(key);
              c = undefined;
              this.claim(m, gid, ps, owner, raid);
              state = 'Held by your guild';
            }
          }
        }
      }
      for (const p of ps) sim.send(p, { t: 'cap', key, pct: c ? Math.min(1, c.pct) : 0, state });
    }
  }

  private claim(m: Landmark, gid: string, ps: Player[], owner: string, raid: boolean) {
    const sim = this.sim;
    const g = this.guilds.get(gid)!;
    this.owners.set(m.key, gid);
    sim.store.saveBeacon(m.key, gid);
    this.score(gid, owner ? 35 : 20);
    const capturers = ps.filter((p) => p.rec.gid === gid);
    for (const p of capturers) sim.giveXp(p, 50);

    const from = this.guilds.get(owner);
    if (from && from.home === m.key) {
      from.home = '';
      sim.store.saveGuild(from);
    }
    let plunder = 0;
    if (from && raid && (from.vault ?? 0) > 0 && capturers.length) {
      plunder = Math.floor((from.vault ?? 0) * 0.15);
      if (plunder > 0) {
        from.vault = (from.vault ?? 0) - plunder;
        sim.store.saveGuild(from);
        const share = Math.max(1, Math.floor(plunder / capturers.length));
        for (const p of capturers) this.addSpoils(p, share);
      }
    }

    sim.broadcast({ t: 'beacons', list: this.beaconViews() });
    if (from && plunder > 0) {
      sim.broadcast({ t: 'toast', m: `${g.name} raided ${m.name} from ${from.name} and plundered ${plunder} spoils!`, k: 'good' });
      sim.onFactionEvent?.('raid', `${g.name} raided ${m.name} from ${from.name} (+${plunder} spoils)`, g.tag, plunder);
    } else if (from) {
      sim.broadcast({ t: 'toast', m: `${g.name} took ${m.name} from ${from.name}`, k: 'good' });
      sim.onFactionEvent?.('raid', `${g.name} took ${m.name} from ${from.name}`, g.tag);
    } else
      sim.broadcast({ t: 'toast', m: `${g.name} lit the beacon at ${m.name}`, k: 'good' });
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
    ensureGuild(g);
    return {
      id: g.id, name: g.name, tag: g.tag, col: g.col, open: g.open, score: g.score, beacons: this.held(gid),
      power: this.guildPower(gid), maxPower: this.guildMaxPower(gid), maxBeacons: this.maxBeacons(gid),
      raidable: this.isRaidable(gid), vault: Math.floor(g.vault ?? 0), drive: g.drive ?? 0, home: g.home ?? '',
      allies: [...(g.allies ?? [])], enemies: [...(g.enemies ?? [])], allyAsks: [...(g.allyAsks ?? [])],
      members: this.members(gid)
        .map(({ rec, online }) => ({ pid: rec.pid, name: rec.name, lvl: rec.lvl, online, leader: rec.pid === g.leader, power: Math.round(rec.power ?? MAX_POWER) }))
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

  /** Starter factions have no founder privileges. The first volunteer joins like anyone else. */
  private enlist(p: Player, id: string) {
    const f = factionFor(id);
    if (!f) return this.sim.toast(p, 'Unknown faction.', 'bad');
    let g = this.guilds.get(f.id);
    if (!g) {
      // A guild from before factions launched keeps its name, tag and membership.
      for (const other of this.guilds.values()) {
        if (other.tag === f.tag || other.name.toLowerCase() === f.name.toLowerCase())
          return this.sim.toast(p, 'An older guild already uses this banner. Choose another faction.', 'bad');
      }
      g = ensureGuild({ id: f.id, name: f.name, tag: f.tag, col: f.col, leader: '', open: true, score: 0 });
      this.guilds.set(g.id, g);
      this.sim.store.saveGuild(g);
    }
    this.enter(p, g);
  }

  private rewardDrive(gid: string, rounds: number) {
    for (const q of this.online(gid)) {
      const before = Math.floor(q.glow);
      if (!q.dead && !q.duel) q.glow = Math.min(100, q.glow + rounds * DRIVE_GLOW);
      const gain = Math.floor(q.glow) - before;
      const message = `Lantern Drive · +${rounds * DRIVE_RENOWN} renown` + (gain ? ` · +${gain} Glow` : '');
      this.sim.toast(q, message, 'good');
    }
  }

  guildOp(p: Player, m: any) {
    const sim = this.sim;
    const mine = this.guilds.get(p.rec.gid);
    const lead = !!mine?.leader && mine.leader === p.rec.pid;
    if (m.op === 'enlist' || m.op === 'join' || m.op === 'create') {
      if (mine) return sim.toast(p, 'Leave your guild first.', 'bad');
      if (p.dead || p.duel || this.inCombat(p)) return sim.toast(p, 'Wait until you are alive and out of battle.', 'bad');
    }
    switch (m.op) {
      case 'list': {
        const list: GuildSummary[] = [...this.guilds.values()]
          .sort((a, b) => b.score - a.score)
          .filter((g, i) => i < 40 || factionFor(g.id))
          .map((g) => ({
            id: g.id, name: g.name, tag: g.tag, col: g.col, open: g.open, score: g.score,
            beacons: this.held(g.id), size: this.members(g.id).length,
            power: this.guildPower(g.id), maxBeacons: this.maxBeacons(g.id),
            raidable: this.isRaidable(g.id), vault: Math.floor(g.vault ?? 0),
          }));
        return sim.send(p, { t: 'guilds', list });
      }
      case 'enlist':
        return this.enlist(p, m.id);
      case 'create': {
        const name = clean(m.name, 22);
        const tag = clean(m.tag, 4).toUpperCase();
        if (name.length < 3) return sim.toast(p, 'Guild names need at least 3 letters.', 'bad');
        if (!/^[\p{L}\p{N}]{2,4}$/u.test(tag)) return sim.toast(p, 'Tags are 2 to 4 letters or numbers.', 'bad');
        if (FACTIONS.some((f) => f.name.toLowerCase() === name.toLowerCase() || f.tag === tag))
          return sim.toast(p, 'That name or tag belongs to a faction.', 'bad');
        for (const g of this.guilds.values()) {
          if (g.name.toLowerCase() === name.toLowerCase()) return sim.toast(p, 'That guild name is taken.', 'bad');
          if (g.tag === tag) return sim.toast(p, 'That tag is taken.', 'bad');
        }
        const g: GuildRec = ensureGuild({
          id: crypto.randomUUID().slice(0, 8), name, tag, open: true, leader: p.rec.pid, score: 0,
          col: Math.min(GUILD_COLORS.length - 1, Math.max(0, m.col | 0)),
        });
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
        if (this.inCombat(p)) return sim.toast(p, 'You cannot leave your guild mid-battle.', 'bad');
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
      case 'deposit': {
        if (!mine) return sim.toast(p, 'Join a guild to bank spoils.', 'bad');
        if (p.dead || p.duel) return;
        if (this.inCombat(p)) return sim.toast(p, 'You cannot bank spoils mid-battle.', 'bad');
        const nearFriendly = sim.gen.landmarksNear(p.b.x, p.b.z, 16).some((l) => l.kind === 'beacon' && this.owners.get(l.key) === mine.id);
        if (!inHearth(p.b.x, p.b.z) && !nearFriendly) return sim.toast(p, 'Go to the Hearth or a guild beacon to deposit spoils.', 'bad');
        const amount = Math.max(0, Math.floor(p.rec.spoils ?? 0));
        if (amount <= 0) return sim.toast(p, 'You have no spoils to deposit.');
        ensureGuild(mine);
        p.rec.spoils = 0;
        mine.vault = (mine.vault ?? 0) + amount;
        // Count only new deposits. Raids change the balance, never past milestones.
        const before = mine.drive ?? 0;
        mine.drive = before + amount;
        const rounds = Math.floor(mine.drive / DRIVE_GOAL) - Math.floor(before / DRIVE_GOAL);
        const renown = Math.floor(amount / 2);
        mine.score += renown + rounds * DRIVE_RENOWN;
        sim.store.save(p.rec);
        sim.store.saveGuild(mine);
        sim.pushProgress(p);
        this.pushGuild(mine.id);
        sim.onFactionEvent?.('deposit', `${p.rec.name} banked ${amount} spoils in ${mine.name}`, mine.tag, amount);
        sim.toast(p, `Deposited ${amount} spoils (+${renown} renown).`, 'good');
        if (rounds) this.rewardDrive(mine.id, rounds);
        return;
      }
      case 'sethome': {
        if (!mine || !lead) return;
        const beacon = sim.gen.landmarksNear(p.b.x, p.b.z, 12).find((l) => l.kind === 'beacon' && this.owners.get(l.key) === mine.id);
        if (!beacon) return sim.toast(p, 'Stand at a beacon held by your guild to set guild home.', 'bad');
        mine.home = beacon.key;
        sim.store.saveGuild(mine);
        this.pushGuild(mine.id);
        return sim.toast(p, `Guild home set at ${beacon.name}.`, 'good');
      }
      case 'home': {
        if (!mine) return;
        if (p.dead || p.duel || p.recallAt) return;
        if (this.inCombat(p)) return sim.toast(p, 'You cannot warp to guild home mid-battle.', 'bad');
        if (!this.guildHomeSpot(mine.id)) return sim.toast(p, 'Your guild does not hold a beacon yet.', 'bad');
        p.recallHome = true;
        p.recallAt = sim.now + RECALL;
        p.recallX = p.b.x;
        p.recallZ = p.b.z;
        return sim.toast(p, 'Stand still. Warping to guild home.');
      }
      case 'ally': {
        if (!mine || !lead) return;
        const other = this.guilds.get(String(m.id));
        if (!other || other === mine) return;
        if (factionFor(other.id)) return sim.toast(p, 'Starter factions have no leader to accept an alliance.', 'bad');
        ensureGuild(mine);
        ensureGuild(other);
        mine.enemies = mine.enemies!.filter((id) => id !== other.id);
        if (mine.allyAsks!.includes(other.id)) {
          mine.allyAsks = mine.allyAsks!.filter((id) => id !== other.id);
          other.allyAsks = other.allyAsks!.filter((id) => id !== mine.id);
          other.enemies = other.enemies!.filter((id) => id !== mine.id);
          if (!mine.allies!.includes(other.id)) mine.allies!.push(other.id);
          if (!other.allies!.includes(mine.id)) other.allies!.push(mine.id);
          sim.store.saveGuild(mine);
          sim.store.saveGuild(other);
          sim.broadcast({ t: 'toast', m: `${mine.name} and ${other.name} formed an alliance`, k: 'good' });
          sim.onFactionEvent?.('ally', `${mine.name} and ${other.name} formed an alliance`, mine.tag);
        } else if (!mine.allies!.includes(other.id)) {
          if (!other.allyAsks!.includes(mine.id)) other.allyAsks!.push(mine.id);
          sim.store.saveGuild(mine);
          sim.store.saveGuild(other);
          sim.toast(p, `Sent alliance offer to ${other.name}.`);
          this.say(other.id, `${mine.name} wants to ally with you`);
        }
        this.pushGuild(mine.id);
        this.pushGuild(other.id);
        return;
      }
      case 'enemy': {
        if (!mine || !lead) return;
        const other = this.guilds.get(String(m.id));
        if (!other || other === mine) return;
        ensureGuild(mine);
        ensureGuild(other);
        mine.allies = mine.allies!.filter((id) => id !== other.id);
        other.allies = other.allies!.filter((id) => id !== mine.id);
        mine.allyAsks = mine.allyAsks!.filter((id) => id !== other.id);
        other.allyAsks = other.allyAsks!.filter((id) => id !== mine.id);
        if (!mine.enemies!.includes(other.id)) mine.enemies!.push(other.id);
        sim.store.saveGuild(mine);
        sim.store.saveGuild(other);
        sim.broadcast({ t: 'toast', m: `${mine.name} declared ${other.name} an enemy!`, k: 'bad' });
        sim.onFactionEvent?.('enemy', `${mine.name} declared ${other.name} an enemy`, mine.tag);
        this.pushGuild(mine.id);
        this.pushGuild(other.id);
        return;
      }
      case 'neutral': {
        if (!mine || !lead) return;
        const other = this.guilds.get(String(m.id));
        if (!other || other === mine) return;
        ensureGuild(mine);
        ensureGuild(other);
        mine.allies = mine.allies!.filter((id) => id !== other.id);
        other.allies = other.allies!.filter((id) => id !== mine.id);
        mine.enemies = mine.enemies!.filter((id) => id !== other.id);
        mine.allyAsks = mine.allyAsks!.filter((id) => id !== other.id);
        other.allyAsks = other.allyAsks!.filter((id) => id !== mine.id);
        sim.store.saveGuild(mine);
        sim.store.saveGuild(other);
        this.pushGuild(mine.id);
        this.pushGuild(other.id);
        return sim.toast(p, `Relation with ${other.name} set to neutral.`);
      }
    }
  }

  private afterLeave(g: GuildRec, pid: string, name: string) {
    const sim = this.sim;
    const rest = this.members(g.id);
    if (!rest.length) {
      for (const [key, gid] of this.owners)
        if (gid === g.id) {
          this.owners.delete(key);
          sim.store.saveBeacon(key, '');
        }
      for (const [key, claim] of this.capture) if (claim.gid === g.id) this.capture.delete(key);
      sim.broadcast({ t: 'beacons', list: this.beaconViews() });
      // Keep the banner and vault for future recruits but award no passive income.
      if (factionFor(g.id)) return;
      this.guilds.delete(g.id);
      this.dirtyScores.delete(g.id);
      sim.store.dropGuild(g.id);
      for (const other of this.guilds.values()) {
        ensureGuild(other);
        const before = other.allies!.length + other.enemies!.length + other.allyAsks!.length;
        other.allies = other.allies!.filter((id) => id !== g.id);
        other.enemies = other.enemies!.filter((id) => id !== g.id);
        other.allyAsks = other.allyAsks!.filter((id) => id !== g.id);
        if (other.allies.length + other.enemies.length + other.allyAsks.length !== before) {
          sim.store.saveGuild(other);
          this.pushGuild(other.id);
        }
      }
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
    // A guild message can arrive just after the sender was removed. Never make it public.
    if (ch === 'guild' && !g) return this.sim.toast(p, 'Guild message not sent. You are no longer in a guild.', 'bad');
    const to = ch === 'guild' ? this.online(p.rec.gid) : [...this.sim.players.values()];
    const msg = { t: 'chat', ch, from: p.rec.name, id: p.id, tag: g?.tag, col: g?.col, m } as const;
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
