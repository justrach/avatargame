import { beforeEach, describe, expect, test } from 'vitest';
import { BTN_JUMP, newBody, stepBody, STEP } from '../shared/physics.ts';
import { ATTUNE_LEVELS, CAST_DODGE, CAST_ULT, castOf, EMBER, GALE, moveIndex, RX_CONDUCT, RX_WILDFIRE, SLOTS, STONE, TIDE, VOLT } from '../shared/moves.ts';
import { HULK } from '../shared/mobs.ts';
import { RING } from '../shared/world.ts';
import type { Sim } from '../server/sim.ts';
import { MemoryStore } from '../server/store.ts';
import { Client, FIELD, noMobs, run, world } from './helpers.ts';

let sim: Sim;
let a: Client;
let b: Client;

beforeEach(async () => {
  sim = world();
  noMobs(sim);
  a = await new Client(sim).join('Asha', EMBER);
  b = await new Client(sim).join('Bram', TIDE);
});

const faceOff = (gap = 6) => {
  a.put(FIELD.x, FIELD.z);
  b.put(FIELD.x, FIELD.z + gap); // +z is yaw 0
};
const cast = (c: Client, slot: number, extra = {}) => c.cmd({ cast: slot, ay: 0, ap: 0, ...extra });

describe('joining', () => {
  test('a new player gets a token that restores them, and names are unique', async () => {
    const { token, id } = a.last('welcome');
    expect(token).toHaveLength(48);
    a.p.rec.lvl = 5;
    const c = await new Client(sim).join('aSHA');
    expect(c.last('err').m).toMatch(/already called/);
    sim.disconnect(a.session);
    expect(sim.players.has(id)).toBe(false);
    const back = await new Client(sim).join('ignored', 3, token);
    expect(back.p.rec).toMatchObject({ name: 'Asha', lvl: 5, el: EMBER });
    expect(back.last('welcome').token).toBeUndefined();
  });
  test('opening a second tab replaces the first', async () => {
    const two = await new Client(sim).join('x', 0, a.last('welcome').token);
    expect(a.closed).toBe(true);
    expect(two.p.rec.name).toBe('Asha');
    expect(sim.players.size).toBe(2);
    sim.disconnect(a.session); // the stale socket closing must not evict the new one
    expect(sim.players.size).toBe(2);
  });
  test.each(['', 'x', '<b>hi</b>', 'a'.repeat(30), '   '])('rejects bad name %j', async (n) => {
    const c = await new Client(sim).join(n);
    expect(c.session.player).toBeNull();
  });
});

describe('hostile clients', () => {
  test('garbage is ignored', async () => {
    const before = { ...a.p.b };
    for (const m of ['{', 'null', '[]', '{"t":"i"}', '{"t":"i","c":[[1,2]]}', '{"t":"i","c":[[1,1e9,0,0,0,0,0,0,0]]}', '{"t":"i","c":[[1,null,0,0,0,0,0,0,0]]}', '{"t":"el","e":"x"}', '{"t":"el","e":3}', '{"t":"guild"}', '{"t":"guild","op":"kick","id":{}}', '{"t":"duel","op":"yes","id":99}', '{"t":"nope"}'])
      await sim.message(a.session, m);
    run(sim, 0.5);
    expect(a.p.b.x).toBe(before.x);
    expect(a.p.rec.el).toBe(EMBER);
  });
  test('sending inputs faster than real time does not make you faster', () => {
    a.put(FIELD.x - 15, FIELD.z);
    b.put(FIELD.x - 15, FIELD.z + 8);
    run(sim, 2, () => {
      for (let i = 0; i < 5; i++) a.cmd({ mx: 1 });
      b.cmd({ mx: 1 });
    });
    expect(a.p.b.x - b.p.b.x).toBeLessThan(5);
  });
  test('hanging in the air by going silent does not work', () => {
    a.put(FIELD.x, FIELD.z);
    a.p.b.y += 20;
    a.p.b.ground = false;
    run(sim, 3);
    expect(a.p.b.ground).toBe(true);
  });
});

test('client prediction reproduces the server exactly', () => {
  a.put(-20, -60);
  const local = newBody(a.p.b.x, a.p.b.y, a.p.b.z);
  const mods = { speed: 1, locked: false, tide: false, gale: false };
  for (let i = 0; i < 240; i++) {
    const q = (n: number) => Math.round(n * 127) / 127;
    const c = a.cmd({ mx: q(Math.sin(i / 40)), mz: q(Math.cos(i / 40)), btn: i % 50 > 40 ? BTN_JUMP : 0 });
    stepBody(local, c, mods, sim.gen, [], STEP);
    sim.tick(STEP);
  }
  expect(a.p.ack).toBe(240);
  expect([local.x, local.y, local.z]).toEqual([a.p.b.x, a.p.b.y, a.p.b.z]);
});

describe('combat', () => {
  test('a projectile hits in the open but never inside the Hearth', () => {
    faceOff();
    cast(a, 1);
    run(sim, 0.6);
    expect(b.p.hp).toBeLessThan(b.p.maxHp);
    b.p.hp = b.p.maxHp;
    b.p.st.burn = 0;
    a.put(0, 0);
    b.put(0, 6);
    run(sim, 0.5);
    cast(a, 1);
    run(sim, 0.6);
    expect(b.p.hp).toBe(b.p.maxHp);
  });
  test('cooldowns and focus are enforced by the server', () => {
    faceOff();
    for (let i = 0; i < 6; i++) cast(a, 2);
    run(sim, 0.4);
    expect(a.events('c').filter((e) => e[2] === 1)).toHaveLength(1);
    a.p.cds.clear();
    a.p.focus = 5;
    cast(a, 4);
    run(sim, 0.1);
    expect(a.events('c').filter((e) => e[2] === 3)).toHaveLength(0);
  });
  test('ramparts stop projectiles', () => {
    faceOff(9);
    b.p.rec.el = STONE;
    b.cmd({ cast: 2, ay: Math.PI, yaw: Math.PI });
    run(sim, 0.2);
    cast(a, 1);
    run(sim, 0.8);
    expect(b.p.hp).toBe(b.p.maxHp);
    expect(a.events('x').at(-1)![5]).toBe(1);
  });
  test('volt on soaked conducts, gale on burning spreads fire', async () => {
    const c = await new Client(sim).join('Cyd', VOLT);
    faceOff();
    c.put(FIELD.x + 3, FIELD.z + 6);
    c.p.rec.el = VOLT;
    a.p.rec.el = VOLT;
    b.p.st.soak = sim.now + 5;
    cast(a, 1);
    run(sim, 0.2);
    expect(a.events('r')).toContainEqual(['r', b.p.id, RX_CONDUCT]);
    a.p.rec.el = GALE;
    b.p.st.rx = 0;
    b.p.st.burn = sim.now + 5;
    b.p.st.stun = 0;
    cast(a, 1);
    run(sim, 0.4);
    expect(a.events('r')).toContainEqual(['r', b.p.id, RX_WILDFIRE]);
    expect(c.p.st.burn).toBeGreaterThan(sim.now);
  });
  test('dodging grants a moment of invulnerability', () => {
    faceOff();
    b.cmd({ cast: CAST_DODGE, mx: 0, mz: 0, yaw: Math.PI });
    sim.tick(STEP);
    cast(a, 2);
    run(sim, 0.1);
    expect(b.p.hp).toBe(b.p.maxHp);
  });
  test('killing someone scores, and they come back at the Hearth', () => {
    faceOff();
    b.p.hp = 5;
    cast(a, 1);
    run(sim, 0.6);
    expect(b.p.dead).toBe(true);
    expect(a.p.rec.kills).toBe(1);
    expect(a.p.rec.xp).toBeGreaterThan(0);
    expect(b.last('died').by).toBe('Asha');
    run(sim, 5.2);
    expect(b.p.dead).toBe(false);
    expect(Math.hypot(b.p.b.x, b.p.b.z)).toBeLessThan(15);
  });
  test('Overglow opens every element, then puts you back', () => {
    a.put(FIELD.x, FIELD.z);
    void a.send({ t: 'el', e: VOLT });
    expect(a.p.rec.el).toBe(EMBER);
    a.p.glow = 100;
    a.cmd({ cast: CAST_ULT });
    sim.tick(STEP);
    void a.send({ t: 'el', e: VOLT });
    expect(a.p.rec.el).toBe(VOLT);
    run(sim, 10);
    expect(a.p.rec.el).toBe(EMBER);
  });
  test('every move can be cast without breaking the simulation', () => {
    faceOff(4);
    a.p.rec.lvl = 5;
    for (let el = 0; el < 5; el++)
      for (let slot = 0; slot < SLOTS; slot++) {
        a.put(FIELD.x, FIELD.z);
        b.put(FIELD.x, FIELD.z + 4);
        a.p.rec.att = 31;
        a.p.rec.el = el;
        a.p.focus = 100;
        a.p.cds.clear();
        a.p.st.stun = a.p.st.root = 0;
        b.p.hp = b.p.maxHp;
        const n = a.events('c').length;
        cast(a, castOf(slot), { ad: 4 });
        run(sim, 1.2);
        expect(a.events('c').length, `el ${el} slot ${slot}`).toBe(n + 1);
        expect(a.events('c').at(-1)![2]).toBe(moveIndex(el, slot));
        for (const p of [a.p, b.p]) expect(Number.isFinite(p.b.x + p.b.y + p.b.z + p.hp)).toBe(true);
      }
  });
});

describe('guilds', () => {
  const found = async (c: Client, name = 'Night Moths', tag = 'moth') => c.send({ t: 'guild', op: 'create', name, tag, col: 2 });

  test('guildmates cannot hurt each other and heal together', async () => {
    await found(a);
    await b.send({ t: 'guild', op: 'join', id: a.p.rec.gid });
    expect(b.last('guild').g).toMatchObject({ tag: 'MOTH', members: [{ name: 'Asha', leader: true }, { name: 'Bram' }] });
    faceOff();
    cast(a, 1);
    run(sim, 0.6);
    expect(b.p.hp).toBe(b.p.maxHp);
    a.p.hp = 50;
    a.p.lastHurt = sim.now;
    b.put(FIELD.x + 1, FIELD.z);
    cast(b, 3);
    run(sim, 1.2);
    expect(a.p.hp).toBeGreaterThan(55);
  });
  test('names and tags are unique, closed guilds need an invite', async () => {
    await found(a);
    await found(b, 'night moths', 'zz');
    expect(b.p.rec.gid).toBe('');
    await found(b, 'Other', 'MOTH');
    expect(b.p.rec.gid).toBe('');
    await a.send({ t: 'guild', op: 'open' });
    await b.send({ t: 'guild', op: 'join', id: a.p.rec.gid });
    expect(b.p.rec.gid).toBe('');
    await a.send({ t: 'guild', op: 'invite', id: b.p.id });
    await b.send({ t: 'guild', op: 'join', id: b.last('invite').id });
    expect(b.p.rec.gid).toBe(a.p.rec.gid);
  });
  test('only the leader can kick, leadership passes on, empty guilds dissolve', async () => {
    await found(a);
    const gid = a.p.rec.gid;
    await b.send({ t: 'guild', op: 'join', id: gid });
    await b.send({ t: 'guild', op: 'kick', id: a.p.rec.pid });
    expect(a.p.rec.gid).toBe(gid);
    await a.send({ t: 'guild', op: 'leave' });
    expect(sim.social.guilds.get(gid)!.leader).toBe(b.p.rec.pid);
    await b.send({ t: 'guild', op: 'leave' });
    expect(sim.social.guilds.size).toBe(0);
  });
  test('an offline member can be kicked and stays kicked', async () => {
    await found(a);
    await b.send({ t: 'guild', op: 'join', id: a.p.rec.gid });
    const token = b.last('welcome').token;
    const pid = b.p.rec.pid;
    sim.disconnect(b.session);
    await a.send({ t: 'guild', op: 'kick', id: pid });
    const back = await new Client(sim).join('x', 0, token);
    expect(back.p.rec.gid).toBe('');
  });
  test('beacons are captured, contested, persisted, and used for respawn', async () => {
    const store = new MemoryStore();
    sim = world(store);
    noMobs(sim);
    a = await new Client(sim).join('Asha');
    b = await new Client(sim).join('Bram');
    await found(a);
    await found(b, 'Rivals', 'RIV');
    const m = sim.gen.landmarksNear(0, 0, 700).find((l) => l.kind === 'beacon')!;
    a.put(m.x + 3, m.z);
    b.put(m.x - 3, m.z);
    run(sim, 3);
    expect(a.last('cap').state).toBe('Contested');
    expect(a.last('cap').pct).toBe(0);
    b.put(0, 0);
    run(sim, 13);
    expect(a.last('beacons').list).toMatchObject([{ key: m.key, tag: 'MOTH' }]);
    a.p.hp = 0;
    sim.social.died(a.p, b.p);
    run(sim, 5.2);
    expect(Math.hypot(a.p.b.x - m.x, a.p.b.z - m.z)).toBeLessThan(10);
    sim.disconnect(a.session);
    sim.disconnect(b.session);
    sim.saveAll();
    const next = world(store);
    expect(next.social.beaconViews()).toMatchObject([{ key: m.key, tag: 'MOTH' }]);
    expect([...next.social.guilds.values()].find((g) => g.tag === 'MOTH')!.score).toBeGreaterThan(0);
  });
});

test('duels: countdown, only the two can fight, winner recorded, both sent back', async () => {
  const c = await new Client(sim).join('Cyd', EMBER);
  a.put(60, 0);
  b.put(0, 5);
  await a.send({ t: 'duel', op: 'ask', id: b.p.id });
  await b.send({ t: 'duel', op: 'yes', id: a.p.id });
  expect(Math.hypot(a.p.b.x - RING.x, a.p.b.z - RING.z)).toBeLessThan(RING.r);
  a.cmd({ mz: 1 });
  run(sim, 1);
  expect(a.p.b.z).toBeCloseTo(RING.z, 1); // held in place during the count
  run(sim, 2.2);
  expect(b.last('duel').phase).toBe('fight');
  c.put(RING.x + 12, RING.z - 5);
  c.cmd({ cast: 2, ay: 0, ap: 0 });
  run(sim, 0.2);
  expect(b.p.hp).toBe(b.p.maxHp);
  b.p.hp = 4;
  a.cmd({ cast: 1, ay: Math.PI / 2, ap: 0 });
  run(sim, 1);
  expect(a.p.rec.wins).toBe(1);
  expect(b.p.dead).toBe(false);
  expect(a.p.b.x).toBeCloseTo(60, 0);
  expect(sim.social.duel).toBeNull();
});

test('leaving mid-duel hands the win to the other player', async () => {
  await a.send({ t: 'duel', op: 'ask', id: b.p.id });
  await b.send({ t: 'duel', op: 'yes', id: a.p.id });
  sim.disconnect(b.session);
  expect(a.p.rec.wins).toBe(1);
  expect(a.p.duel).toBeNull();
  run(sim, 1);
});

test('shrines teach new elements once your level is high enough', async () => {
  const m = sim.gen.landmarksNear(0, 0, 520).find((l) => l.kind === 'shrine' && l.el === STONE)!;
  a.put(m.x + 3, m.z);
  await a.send({ t: 'use' });
  expect(a.p.rec.att).toBe(1 << EMBER);
  a.p.rec.lvl = ATTUNE_LEVELS[1];
  await a.send({ t: 'use' });
  expect(a.p.rec.att).toBe((1 << EMBER) | (1 << STONE));
  expect(a.p.rec.el).toBe(STONE);
});

describe('creatures', () => {
  test('they spawn near players in the wild, chase, and hurt', async () => {
    sim = world();
    a = await new Client(sim).join('Asha');
    a.put(150, 40);
    run(sim, 12);
    const wild = [...sim.mobs.values()].filter((m) => m.def.dmg > 0);
    expect(wild.length).toBeGreaterThan(3);
    a.put(wild[0].b.x + 8, wild[0].b.z);
    run(sim, 8);
    expect(a.events('d').length + a.of('died').length).toBeGreaterThan(0);
  });
  test('killing one gives experience', async () => {
    a.put(FIELD.x, FIELD.z);
    const m = sim.gloam.spawn(HULK, FIELD.x, FIELD.z + 5, 0);
    m.hp = 5;
    cast(a, 1);
    run(sim, 0.5);
    expect(sim.mobs.has(m.id)).toBe(false);
    expect(a.p.rec.xp).toBe(75);
  });
  test('the Nightmaw wakes, fights, and pays everyone who helped', async () => {
    sim = world();
    a = await new Client(sim).join('Asha');
    b = await new Client(sim).join('Bram', TIDE);
    const den = sim.gen.landmarksNear(0, 0, 620).find((l) => l.kind === 'den')!;
    sim.gloam.rouse(den);
    const boss = sim.gloam.boss!;
    a.put(den.x + 7, den.z);
    b.put(den.x - 7, den.z);
    run(sim, 6);
    expect(a.last('boss').hp).toBeGreaterThan(0);
    boss.hp = 5;
    for (const c of [a, b]) boss.hurtBy.set(c.p.id, sim.now);
    a.p.dead = false;
    a.put(boss.b.x, boss.b.z - 5);
    a.p.cds.clear();
    cast(a, 1);
    run(sim, 0.5);
    expect(sim.gloam.boss).toBeNull();
    expect(b.p.rec.lvl).toBeGreaterThan(1);
  });
});
