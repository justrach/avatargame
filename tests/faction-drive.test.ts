import { expect, test } from 'vitest';
import { MemoryStore } from '../server/store.ts';
import { DRIVE_GLOW, DRIVE_GOAL, DRIVE_RENOWN } from '../shared/factions.ts';
import { Client, noMobs, run, world } from './helpers.ts';

async function bank(c: Client, spoils: number) {
  c.p.rec.spoils = spoils;
  await c.send({ t: 'guild', op: 'deposit' });
  expect(c.p.rec.spoils).toBe(0);
}

test('guildmates pool deposits, keep excess across restarts and get paid once per milestone', async () => {
  const store = new MemoryStore();
  const sim = world(store);
  const a = await new Client(sim).join('Aspen');
  const b = await new Client(sim).join('Birch');
  await a.send({ t: 'guild', op: 'create', name: 'Wanderers', tag: 'WAND' });
  const id = a.p.rec.gid;
  await b.send({ t: 'guild', op: 'join', id });
  expect(b.last('guild').g.drive).toBe(0);
  await bank(a, DRIVE_GOAL - 4);
  expect(b.p.glow).toBe(0);
  await bank(b, DRIVE_GOAL + 10);
  const total = 2 * DRIVE_GOAL + 6;
  const score = total / 2 + 2 * DRIVE_RENOWN;
  expect(a.last('guild').g).toMatchObject({ drive: total, vault: total, score });
  expect([a.p.glow, b.p.glow]).toEqual([2 * DRIVE_GLOW, 2 * DRIVE_GLOW]);

  const next = world(store);
  const back = await new Client(next).join('Aspen', 0, a.last('welcome').token);
  expect(next.social.view(id)).toMatchObject({ drive: total, score });
  await bank(back, DRIVE_GOAL - 6);
  await back.send({ t: 'guild', op: 'deposit' }); // empty repeat
  expect(back.p.glow).toBe(DRIVE_GLOW);
  expect(next.social.view(id)).toMatchObject({ drive: 3 * DRIVE_GOAL, score: 3 * (DRIVE_GOAL / 2 + DRIVE_RENOWN) });
});

test('drive rewards cap at full Glow and skip the dead, duelists and other guilds', async () => {
  const sim = world();
  const a = await new Client(sim).join('Aspen');
  await a.send({ t: 'guild', op: 'create', name: 'Wanderers', tag: 'WAND' });
  const dead = await new Client(sim).join('Birch');
  const fighter = await new Client(sim).join('Cedar');
  const other = await new Client(sim).join('Fir');
  const opponent = await new Client(sim).join('Elm');
  for (const c of [dead, fighter]) await c.send({ t: 'guild', op: 'join', id: a.p.rec.gid });
  await other.send({ t: 'guild', op: 'create', name: 'Visitors', tag: 'VIS' });
  await fighter.send({ t: 'duel', op: 'ask', id: opponent.p.id });
  await opponent.send({ t: 'duel', op: 'yes', id: fighter.p.id });
  expect(fighter.p.duel).toBeTruthy();
  dead.p.dead = true;
  a.p.glow = 99;
  await bank(a, DRIVE_GOAL);
  expect([a, dead, fighter, other].map((c) => c.p.glow)).toEqual([100, 0, 0, 0]);
});

test('losing and replacing stolen spoils cannot pay the same vault threshold twice', async () => {
  const sim = world();
  noMobs(sim);
  const a = await new Client(sim).join('Aspen');
  const b = await new Client(sim).join('Birch');
  await a.send({ t: 'guild', op: 'create', name: 'Keepers', tag: 'KEEP' });
  await b.send({ t: 'guild', op: 'create', name: 'Raiders', tag: 'RAID' });
  await bank(a, DRIVE_GOAL);
  const m = sim.gen.landmarksNear(0, 0, 1200).find((l) => l.kind === 'beacon')!;
  a.put(m.x + 2, m.z);
  run(sim, 13);
  a.p.rec.power = 2;
  a.put(0, 0);
  b.put(m.x + 2, m.z);
  run(sim, 7);
  const stolen = Math.floor(DRIVE_GOAL * 0.15);
  expect(b.p.rec.spoils).toBe(stolen);
  expect(sim.social.view(b.p.rec.gid)?.drive).toBe(0);
  expect(sim.social.view(a.p.rec.gid)).toMatchObject({ drive: DRIVE_GOAL, vault: DRIVE_GOAL - stolen });
  a.p.glow = 0;
  await bank(a, stolen);
  expect(a.p.glow).toBe(0);
  expect(sim.social.view(a.p.rec.gid)).toMatchObject({ drive: DRIVE_GOAL + stolen, vault: DRIVE_GOAL });
});
