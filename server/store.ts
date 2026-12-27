import type { Look } from '../shared/protocol.ts';

export interface PlayerRec {
  pid: string;
  name: string;
  look: Look;
  el: number;
  att: number;
  lvl: number;
  xp: number;
  kills: number;
  deaths: number;
  wins: number;
  gid: string;
  spoils?: number;
  power?: number;
}

export interface GuildRec {
  id: string;
  name: string;
  tag: string;
  col: number;
  open: boolean;
  leader: string;
  score: number;
  vault?: number;
  drive?: number;
  home?: string;
  allies?: string[];
  enemies?: string[];
  allyAsks?: string[];
}

/** Everything that outlives a server restart. */
export interface Store {
  byToken(hash: string): PlayerRec | null;
  create(rec: PlayerRec, hash: string): void;
  save(rec: PlayerRec): void;
  nameTaken(name: string): boolean;
  members(gid: string): PlayerRec[];
  setGuild(pid: string, gid: string): void;
  top(n: number): PlayerRec[];
  guilds(): GuildRec[];
  saveGuild(g: GuildRec): void;
  dropGuild(id: string): void;
  beacons(): { key: string; gid: string }[];
  saveBeacon(key: string, gid: string): void;
  /** File a saved player under a different key. The old key stops working. */
  rekey(pid: string, hash: string): void;
}

/** Used by tests and by the in-browser practice world. */
export class MemoryStore implements Store {
  private players = new Map<string, PlayerRec>();
  private tokens = new Map<string, string>();
  private guildMap = new Map<string, GuildRec>();
  private beaconMap = new Map<string, string>();

  byToken(hash: string) {
    const r = this.players.get(this.tokens.get(hash) ?? '');
    return r ? structuredClone(r) : null;
  }
  create(rec: PlayerRec, hash: string) {
    this.tokens.set(hash, rec.pid);
    this.save(rec);
  }
  save(rec: PlayerRec) {
    this.players.set(rec.pid, structuredClone(rec));
  }
  nameTaken(name: string) {
    const n = name.toLowerCase();
    return [...this.players.values()].some((p) => p.name.toLowerCase() === n);
  }
  members(gid: string) {
    return [...this.players.values()].filter((p) => p.gid === gid).map((p) => structuredClone(p));
  }
  setGuild(pid: string, gid: string) {
    const p = this.players.get(pid);
    if (p) p.gid = gid;
  }
  top(n: number) {
    return [...this.players.values()].sort((a, b) => b.kills - a.kills || b.lvl - a.lvl || b.xp - a.xp).slice(0, n);
  }
  guilds() {
    return [...this.guildMap.values()].map((g) => ({ ...g }));
  }
  saveGuild(g: GuildRec) {
    this.guildMap.set(g.id, { ...g });
  }
  dropGuild(id: string) {
    this.guildMap.delete(id);
  }
  beacons() {
    return [...this.beaconMap].map(([key, gid]) => ({ key, gid }));
  }
  saveBeacon(key: string, gid: string) {
    if (gid) this.beaconMap.set(key, gid);
    else this.beaconMap.delete(key);
  }
  rekey(pid: string, hash: string) {
    for (const [k, v] of this.tokens) if (v === pid) this.tokens.delete(k);
    this.tokens.set(hash, pid);
  }
}
