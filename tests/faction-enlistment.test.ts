import { expect, test } from 'vitest';
import { canHurt } from '../server/combat.ts';
import { MemoryStore } from '../server/store.ts';
import { DRIVE_GOAL, DRIVE_RENOWN, FACTIONS, GUILD_CAP } from '../shared/factions.ts';
import { Client, FIELD, noMobs, run, world } from './helpers.ts';

const [ember, tide, star] = FACTIONS;
const enlist = (c: Client, id: string) => c.send({ t: 'guild', op: 'enlist', id });

test('one banner per faction, with no founder, friendly fire or privileged first recruit', async () => {
  const store = new MemoryStore();
  const sim = world(store);
  const a = await new Client(sim).join('Ash');
  const b = await new Client(sim).join('Briar');
  const c = await new Client(sim).join('Cress');
  expect(store.guilds()).toHaveLength(0);
  await enlist(a, ember.id);
  await enlist(b, ember.id);
  await enlist(c, tide.id);
  expect(store.guilds()).toHaveLength(2);
  expect(sim.social.view(ember.id)).toMatchObject({ tag: ember.tag, open: true, members: [{ leader: false }, { leader: false }] });
  a.put(FIELD.x, FIELD.z);
  b.put(FIELD.x, FIELD.z);
  c.put(FIELD.x, FIELD.z);
  expect(canHurt(sim, a.p, b.p)).toBe(false);
  expect(canHurt(sim, a.p, c.p)).toBe(true);
  for (const op of ['lead', 'kick', 'open']) await a.send({ t: 'guild', op, id: b.p.rec.pid });
  await a.send({ t: 'guild', op: 'enemy', id: tide.id });
  expect(sim.social.view(ember.id)).toMatchObject({ open: true, enemies: [], members: [{ leader: false }, { leader: false }] });
  const next = world(store);
  const back = await new Client(next).join('Briar', 0, b.last('welcome').token);
  expect(back.last('guild').g).toMatchObject({ id: ember.id, name: ember.name, col: ember.col });
});

test('invalid requests, occupied membership, combat and full factions reject enlistment', async () => {
  const store = new MemoryStore();
  const sim = world(store);
  const a = await new Client(sim).join('Ash');
  const b = await new Client(sim).join('Briar');
  await enlist(a, 'house:unlisted');
  sim.social.tagCombat(a.p);
  await enlist(a, tide.id);
  expect(store.guilds()).toHaveLength(0);
  await enlist(b, star.id);
  await enlist(b, tide.id);
  expect(b.p.rec.gid).toBe(star.id);
  await a.send({ t: 'guild', op: 'join', id: star.id });
  expect(a.p.rec.gid).toBe('');
  sim.social.clearCombat(a.p);
  for (let i = 1; i < GUILD_CAP; i++) store.save({ ...b.p.rec, pid: 'offline-' + i });
  await enlist(a, star.id);
  expect(a.p.rec.gid).toBe('');
  expect(a.last('toast').m).toMatch(/full/);
  expect(store.guilds()).toHaveLength(1);
});

test('reserved names and tags cannot impersonate houses, and legacy guilds keep their banners', async () => {
  const store = new MemoryStore();
  store.saveGuild({ id: 'legacy', name: 'Sunrisers', tag: ember.tag, col: 1, open: true, leader: 'old', score: 123 });
  const sim = world(store);
  const a = await new Client(sim).join('Ash');
  await a.send({ t: 'guild', op: 'create', name: tide.name.toUpperCase(), tag: 'AA' });
  await a.send({ t: 'guild', op: 'create', name: 'Sunsets', tag: star.tag.toLowerCase() });
  await enlist(a, ember.id);
  expect(a.p.rec.gid).toBe('');
  expect(sim.social.view('legacy')).toMatchObject({ score: 123, drive: 0 });
  await a.send({ t: 'guild', op: 'create', name: 'Sunsets', tag: 'AA' });
  expect(a.last('guild').g.name).toBe('Sunsets');
});

test('a solo recruit can finish a drive, leave and rejoin without grants or idle territory', async () => {
  const sim = world();
  noMobs(sim);
  const a = await new Client(sim).join('Ash');
  await enlist(a, ember.id);
  a.p.rec.spoils = DRIVE_GOAL;
  await a.send({ t: 'guild', op: 'deposit' });
  expect(a.last('guild').g).toMatchObject({ score: DRIVE_GOAL / 2 + DRIVE_RENOWN, drive: DRIVE_GOAL });
  const beacon = sim.gen.landmarksNear(0, 0, 1200).find(l => l.kind === 'beacon')!;
  a.put(beacon.x + 2, beacon.z);
  run(sim, 13);
  expect(sim.social.view(ember.id)?.beacons).toBe(1);
  const score = sim.social.view(ember.id)!.score;
  await a.send({ t: 'guild', op: 'leave' });
  expect(sim.social.beaconViews()).toHaveLength(0);
  a.put(0, 0);
  a.p.glow = 0;
  await enlist(a, ember.id);
  expect(a.last('guild').g).toMatchObject({ score, drive: DRIVE_GOAL, vault: DRIVE_GOAL, beacons: 0 });
  expect(a.p.glow).toBe(0);
});
