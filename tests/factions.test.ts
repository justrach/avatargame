import { beforeEach, describe, expect, test } from 'vitest';
import { EMBER, TIDE } from '../shared/moves.ts';
import { KIND_PROTOCOL } from '../shared/kindling.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import { HEARTH_R } from '../shared/world.ts';
import { Cloud, MemoryLedger } from '../server/cloud.ts';
import { hurt } from '../server/combat.ts';
import { Kindling } from '../server/kindling.ts';
import type { Sim } from '../server/sim.ts';
import { MemoryStore } from '../server/store.ts';
import { COMBAT_TAG_SECS, MIN_POWER, POWER_DEATH_LOSS, POWER_ENEMY_LOSS, POWER_PER_BEACON } from '../server/social.ts';
import { Client, FIELD, noMobs, run, world } from './helpers.ts';

let sim: Sim;
let a: Client;
let b: Client;

beforeEach(async () => {
  sim = world();
  noMobs(sim);
  a = await new Client(sim).join('Asha', EMBER);
  b = await new Client(sim).join('Bram', TIDE);
  a.put(FIELD.x, FIELD.z);
  b.put(FIELD.x, FIELD.z + 6);
});

const found = (c: Client, name = 'Mothfolk', tag = 'MOTH') => c.send({ t: 'guild', op: 'create', name, tag, col: 2 });

describe('factions combat tag & anti-combat-log', () => {
  test('PvP damage tags both players and blocks recall, leaving guild, banking spoils, and running into the Hearth', async () => {
    await found(a, 'Red', 'RED');
    await found(b, 'Blue', 'BLU');
    a.p.rec.spoils = 40;
    hurt(sim, b.p, a.p, 10, TIDE);
    expect(sim.social.inCombat(a.p)).toBe(true);
    expect(sim.social.inCombat(b.p)).toBe(true);
    expect(a.last('combat').secs).toBe(COMBAT_TAG_SECS);

    await a.send({ t: 'home' });
    expect(a.p.recallAt).toBe(0);
    await a.send({ t: 'guild', op: 'leave' });
    expect(a.p.rec.gid).not.toBe('');
    await a.send({ t: 'guild', op: 'deposit' });
    expect(a.p.rec.spoils).toBe(40);

    // Pushing across the Hearth boundary while tagged bounces the player back outside.
    a.put(HEARTH_R + 0.3, 0);
    a.p.inSafe = false;
    a.cmd({ mx: -1, mz: 0, yaw: -Math.PI / 2 });
    run(sim, 0.4);
    expect(Math.hypot(a.p.b.x, a.p.b.z)).toBeGreaterThanOrEqual(HEARTH_R);

    // Tag expires cleanly after 15 seconds.
    run(sim, COMBAT_TAG_SECS + 0.2);
    expect(sim.social.inCombat(a.p)).toBe(false);
    expect(a.last('combat').secs).toBe(0);
  });

  test('disconnecting mid-battle kills the logger, drops all spoils, credits the attacker, and skips parking', async () => {
    const token = a.last('welcome').token;
    const ap = a.p;
    ap.rec.spoils = 55;
    ap.rec.xp = 40;
    hurt(sim, b.p, ap, 10, TIDE);
    sim.disconnect(a.session);

    expect(ap.dead).toBe(true);
    expect(ap.rec.deaths).toBe(1);
    expect(ap.rec.spoils).toBe(0);
    expect(ap.rec.xp).toBe(30);
    expect(ap.rec.power).toBe(10 - POWER_ENEMY_LOSS);
    expect(b.p.rec.kills).toBe(1);
    expect(sim.social.drops.size).toBe(1);
    const drop = [...sim.social.drops.values()][0];
    expect(drop.spoils).toBe(55);
    expect(drop.xp).toBe(10);

    // Rejoining does NOT resume them alive in combat.
    const back = await new Client(sim).join('Asha', EMBER, token);
    expect(back.p.rec.spoils).toBe(0);
    expect(back.p.rec.deaths).toBe(1);
    expect(back.p.rec.power).toBe(10 - POWER_ENEMY_LOSS);
  });
});

describe('loot drops, vault & pickup', () => {
  test('dying drops 100% of carried spoils and 25% of current XP without de-leveling, and anyone can loot it', () => {
    a.p.rec.lvl = 3;
    a.p.rec.xp = 60;
    a.p.rec.spoils = 36;
    sim.social.died(a.p, b.p);

    expect(a.p.rec.lvl).toBe(3);
    expect(a.p.rec.xp).toBe(45);
    expect(a.p.rec.spoils).toBe(0);
    expect(a.p.rec.power).toBe(10 - POWER_DEATH_LOSS);
    expect(a.last('died').dropped).toBe(36);
    expect(sim.social.drops.size).toBe(1);

    const drop = [...sim.social.drops.values()][0];
    b.put(drop.x + 1, drop.z);
    run(sim, 0.2);
    expect(sim.social.drops.size).toBe(0);
    expect(b.p.rec.spoils).toBe(36);
    expect(b.p.rec.xp).toBeGreaterThanOrEqual(15);
  });

  test('guild members can deposit spoils safely at Hearth for vault balance and renown', async () => {
    await found(a, 'Bankers', 'BANK');
    a.p.rec.spoils = 50;
    a.put(0, 0);
    await a.send({ t: 'guild', op: 'deposit' });
    expect(a.p.rec.spoils).toBe(0);
    const g = sim.social.view(a.p.rec.gid)!;
    expect(g.vault).toBe(50);
    expect(g.score).toBe(25);
  });
});

describe('faction power, raiding & diplomacy', () => {
  test('beacons obey power cap, under-powered guilds are raidable at 2x speed and lose 15% of vault', async () => {
    await found(a, 'Holders', 'HLD');
    await found(b, 'Raiders', 'RAID');
    const gA = sim.social.guilds.get(a.p.rec.gid)!;
    gA.vault = 100;
    const beacons = sim.gen.landmarksNear(0, 0, 1200).filter((l) => l.kind === 'beacon');
    expect(beacons.length).toBeGreaterThanOrEqual(3);

    // One member starts at 10 power -> maxBeacons = 2.
    expect(sim.social.maxBeacons(gA.id)).toBe(10 / POWER_PER_BEACON);
    a.put(beacons[0].x + 2, beacons[0].z);
    run(sim, 13);
    a.put(beacons[1].x + 2, beacons[1].z);
    run(sim, 13);
    expect(sim.social.view(gA.id)!.beacons).toBe(2);

    // Third beacon blocked by power cap.
    a.put(beacons[2].x + 2, beacons[2].z);
    run(sim, 1);
    expect(a.last('cap').state).toMatch(/Need more guild power/);
    run(sim, 13);
    expect(sim.social.view(gA.id)!.beacons).toBe(2);

    // Drop Holders' power -> becomes raidable.
    a.p.rec.power = Math.max(MIN_POWER, 2);
    expect(sim.social.isRaidable(gA.id)).toBe(true);

    // Raiders capture in ~6s (2x rate) and plunder 15% of vault (15 spoils).
    a.put(FIELD.x, FIELD.z);
    b.put(beacons[0].x + 2, beacons[0].z);
    run(sim, 7);
    expect(sim.social.beaconViews().find((v) => v.key === beacons[0].key)?.tag).toBe('RAID');
    expect(gA.vault).toBe(85);
    expect(b.p.rec.spoils).toBe(15);
  });

  test('mutual allies share no friendly fire; enemy kills pay bonus renown/spoils and drain extra power; guild home warps members', async () => {
    await found(a, 'Sun', 'SUN');
    await found(b, 'Moon', 'MOON');
    const gA = a.p.rec.gid;
    const gB = b.p.rec.gid;

    // One-sided ally offer does not prevent damage yet.
    await a.send({ t: 'guild', op: 'ally', id: gB });
    expect(sim.social.allied(gA, gB)).toBe(false);

    // Mutual accept stops friendly fire.
    await b.send({ t: 'guild', op: 'ally', id: gA });
    expect(sim.social.allied(gA, gB)).toBe(true);
    a.put(FIELD.x, FIELD.z);
    b.put(FIELD.x, FIELD.z + 6);
    a.cmd({ cast: 1, ay: 0, ap: 0 });
    run(sim, 0.6);
    expect(b.p.hp).toBe(b.p.maxHp);

    // Declaring enemy breaks alliance and adds bonus renown/spoils + extra power loss on kill.
    await a.send({ t: 'guild', op: 'enemy', id: gB });
    expect(sim.social.allied(gA, gB)).toBe(false);
    expect(sim.social.enemies(gA, gB)).toBe(true);
    sim.social.died(b.p, a.p);
    expect(b.p.rec.power).toBe(10 - POWER_ENEMY_LOSS);
    expect(a.p.rec.spoils).toBe(10);
    expect(sim.social.view(gA)!.score).toBe(5);

    // Leader sets guild home at a held beacon and warps back when out of combat.
    const m = sim.gen.landmarksNear(0, 0, 1200).find((l) => l.kind === 'beacon')!;
    a.put(m.x + 2, m.z);
    run(sim, 13);
    await a.send({ t: 'guild', op: 'sethome' });
    expect(sim.social.view(gA)!.home).toBe(m.key);
    a.put(FIELD.x, FIELD.z);
    sim.social.clearCombat(a.p);
    a.p.lastHurt = -99;
    await a.send({ t: 'guild', op: 'home' });
    run(sim, 4.5);
    expect(Math.hypot(a.p.b.x - m.x, a.p.b.z - m.z)).toBeLessThan(10);
  });
});

describe('one active player per IP & Convex Factions sync', () => {
  test('Sim rejects a second distinct player on the same IP, allows same-token tab replace, and frees IP on disconnect', async () => {
    const makeConn = () => {
      const msgs: any[] = [];
      let closedCode = 0;
      const conn = {
        send: (d: string | Uint8Array) => { if (typeof d === 'string') msgs.push(JSON.parse(d)); },
        close: (code?: number) => { closedCode = code ?? 1000; },
      };
      return { conn, msgs, get closedCode() { return closedCode; } };
    };

    const c1 = makeConn();
    const s1 = sim.connect(c1.conn, '203.0.113.10');
    await sim.message(s1, JSON.stringify({ t: 'hello', v: PROTOCOL, name: 'SoloOne', el: EMBER, look: { c: 0, h: 0 } }));
    expect(s1.player).not.toBeNull();
    const token1 = c1.msgs.find((m) => m.t === 'welcome')!.token;

    // Second different player on the same IP is rejected and closed with 4002.
    const c2 = makeConn();
    const s2 = sim.connect(c2.conn, '203.0.113.10');
    await sim.message(s2, JSON.stringify({ t: 'hello', v: PROTOCOL, name: 'AltTwo', el: TIDE, look: { c: 0, h: 0 } }));
    expect(s2.player).toBeNull();
    expect(c2.closedCode).toBe(4002);
    expect(c2.msgs.find((m) => m.t === 'err')?.m).toMatch(/one player per IP/i);

    // Same character reconnecting from the same IP replaces its own tab cleanly.
    const c1b = makeConn();
    const s1b = sim.connect(c1b.conn, '203.0.113.10');
    await sim.message(s1b, JSON.stringify({ t: 'hello', v: PROTOCOL, name: 'ignored', el: EMBER, look: { c: 0, h: 0 }, token: token1 }));
    expect(s1b.player).not.toBeNull();
    expect(c1.closedCode).toBe(4001);

    // After disconnect, the IP is free for another player.
    sim.disconnect(s1b);
    const c3 = makeConn();
    const s3 = sim.connect(c3.conn, '203.0.113.10');
    await sim.message(s3, JSON.stringify({ t: 'hello', v: PROTOCOL, name: 'AltTwo', el: TIDE, look: { c: 0, h: 0 } }));
    expect(s3.player).not.toBeNull();
  });

  test('Kindling rejects a second distinct guest on the same IP and allows same-key tab replace', () => {
    const room = new Kindling('test', 42);
    const makeConn = () => {
      const msgs: any[] = [];
      let closedCode = 0;
      return {
        conn: {
          send: (d: string | Uint8Array) => { if (typeof d === 'string') msgs.push(JSON.parse(d)); },
          close: (code?: number) => { closedCode = code ?? 1000; },
        },
        msgs,
        get closedCode() { return closedCode; },
      };
    };

    const g1 = makeConn();
    const s1 = room.connect(g1.conn, '198.51.100.5');
    room.message(s1, JSON.stringify({ t: 'join', v: KIND_PROTOCOL, name: 'First', el: 0, key: 'key_first_1234567890' }));
    expect(s1.seat).not.toBeNull();

    const g2 = makeConn();
    const s2 = room.connect(g2.conn, '198.51.100.5');
    room.message(s2, JSON.stringify({ t: 'join', v: KIND_PROTOCOL, name: 'Second', el: 1, key: 'key_second_123456789' }));
    expect(s2.seat).toBeNull();
    expect(g2.closedCode).toBe(4002);
    expect(g2.msgs.find((m) => m.t === 'no')?.m).toMatch(/one player per IP/i);

    const g1b = makeConn();
    const s1b = room.connect(g1b.conn, '198.51.100.5');
    room.message(s1b, JSON.stringify({ t: 'join', v: KIND_PROTOCOL, name: 'First', el: 0, key: 'key_first_1234567890' }));
    expect(s1b.seat).not.toBeNull();
    expect(g1.closedCode).toBe(4001);

    room.disconnect(s1b);
    const g3 = makeConn();
    const s3 = room.connect(g3.conn, '198.51.100.5');
    room.message(s3, JSON.stringify({ t: 'join', v: KIND_PROTOCOL, name: 'Second', el: 1, key: 'key_second_123456789' }));
    expect(s3.seat).not.toBeNull();
  });

  test('Cloud syncs enriched Factions guild fields on save and posts chronicle events to /world/event', async () => {
    const calls: { url: string; auth: string; body: any }[] = [];
    const store = new MemoryStore();
    const ledger = new MemoryLedger();
    const secret = 's'.repeat(40);
    const fakeFetch: typeof fetch = async (input, init) => {
      calls.push({
        url: String(input),
        auth: new Headers(init?.headers).get('authorization') ?? '',
        body: JSON.parse(String(init?.body ?? '{}')),
      });
      return Response.json({ written: 1, ok: true });
    };
    const cloud = new Cloud({ CONVEX_SITE_URL: 'https://db.test', WORLD_SECRET: secret }, store, ledger, () => {}, fakeFetch);
    cloud.guildStats = () => ({ power: 10, beacons: 2, raidable: false });

    store.saveGuild({ id: 'g1', name: 'Ironward', tag: 'IRON', col: 1, open: true, leader: 'p1', score: 25, vault: 50, home: 'b1', allies: ['g2'], enemies: ['g3'] });
    store.create({ pid: 'p1', name: 'Asha', look: { c: 0, h: 0 }, el: 0, att: 1, lvl: 2, xp: 10, kills: 1, deaths: 0, wins: 0, gid: 'g1', spoils: 0, power: 10 }, 'acct:u1');
    ledger.set('p1', 'u1', 'main', 1, true);

    await cloud.flush();
    expect(calls[0].url).toBe('https://db.test/world/save');
    expect(calls[0].body.saves[0].guild).toMatchObject({
      gid: 'g1', vault: 50, power: 10, beacons: 2, raidable: false, home: 'b1', allies: ['g2'], enemies: ['g3'],
    });

    await cloud.recordEvent({ realm: 'main', kind: 'raid', summary: 'IRON raided beacon', guildTag: 'IRON', amount: 15 });
    expect(calls[1].url).toBe('https://db.test/world/event');
    expect(calls[1].auth).toBe(`Bearer ${secret}`);
    expect(calls[1].body).toEqual({ realm: 'main', kind: 'raid', summary: 'IRON raided beacon', guildTag: 'IRON', amount: 15 });
  });
});
