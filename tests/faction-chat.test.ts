import { afterEach, expect, test, vi } from 'vitest';
import { FACTIONS } from '../shared/factions.ts';
import type { Progress } from '../shared/protocol.ts';
import { Client, world } from './helpers.ts';

afterEach(() => vi.unstubAllGlobals());

test('an in-flight guild message stays private after the sender leaves', async () => {
  const sim = world();
  const a = await new Client(sim).join('Aspen');
  const b = await new Client(sim).join('Birch');
  const other = await new Client(sim).join('Clover');
  for (const c of [a, b]) await c.send({ t: 'guild', op: 'enlist', id: FACTIONS[0].id });
  await a.send({ t: 'chat', ch: 'guild', m: 'Rally at camp' });
  expect(b.last('chat')).toMatchObject({ ch: 'guild', m: 'Rally at camp' });
  expect(other.of('chat')).toHaveLength(0);
  await a.send({ t: 'guild', op: 'leave' });
  await a.send({ t: 'chat', ch: 'guild', m: 'Secret plan' });
  expect(a.last('toast').m).toMatch(/not sent/);
  for (const c of [a, b, other]) expect(c.of('chat').some(m => m.m === 'Secret plan')).toBe(false);
  await a.send({ t: 'chat', ch: 'all', m: 'Hello' });
  expect(other.last('chat')).toMatchObject({ ch: 'all', m: 'Hello' });
});

test('a beacon payout refreshes an open deposit action and losing membership resets guild chat', async () => {
  vi.stubGlobal('location', { hostname: 'example.com', search: '' });
  vi.stubGlobal('document', { documentElement: { style: { setProperty() {} } } });
  const { Ui } = await import('../client/src/ui.ts');
  const p: Progress = { gid: FACTIONS[0].id, spoils: 0, power: 10, maxPower: 10, att: 1, el: 0, lvl: 1, xp: 0, need: 100, kills: 0, wins: 0, deaths: 0 };
  const ui = Object.assign(Object.create(Ui.prototype), {
    prog: p, guild: { id: p.gid }, panelOpen: 'guild', render: vi.fn(), setGuild: vi.fn(),
    lvl: {}, xp: { style: {} }, nm: {}, roster: new Map(), statsEl: {},
    ch: 'guild', chatCh: {}, chatOpen: true, closeChat: vi.fn(),
  });
  ui.progress({ ...p, spoils: 10 });
  ui.progress({ ...p, spoils: 10, xp: 5 });
  expect(ui.render).toHaveBeenCalledTimes(1);
  expect(ui.ch).toBe('guild');
  ui.progress({ ...p, gid: '' });
  expect(ui.setGuild).toHaveBeenCalledWith(null);
  expect(ui.closeChat).toHaveBeenCalledOnce();
  expect(ui.ch).toBe('all');
  expect(ui.chatCh.textContent).toBe('All');
});
