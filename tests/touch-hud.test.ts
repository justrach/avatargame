import { afterEach, expect, test, vi } from 'vitest';
import type { UiHooks } from '../client/src/ui.ts';
import { Element } from './ui-element.ts';
import { Client, world } from './helpers.ts';

async function setup(touch = true) {
  const hud = new Element();
  const panel = new Element();
  vi.stubGlobal('location', { hostname: 'example.com', search: '' });
  vi.stubGlobal('localStorage', { getItem: () => null });
  const doc = {
    pointerLockElement: null as Element | null,
    body: new Element(),
    getElementById: (id: string) => id === 'hud' ? hud : panel,
    createElement: () => new Element(), createElementNS: () => new Element(),
  };
  vi.stubGlobal('document', doc);
  const { Ui } = await import('../client/src/ui.ts');
  const send = vi.fn();
  const use = vi.fn();
  const hooks: UiHooks = {
    send, use, resume: vi.fn(), start: vi.fn(), preview: vi.fn(), watch: vi.fn(), quality: vi.fn(),
    skywatch: vi.fn(), graphicsStatus: () => 'Auto · High', rays: true, trace: vi.fn(),
    press: vi.fn(), special: vi.fn(), sens: vi.fn(), element: vi.fn(), account: null,
  };
  return { hooks, ui: new Ui(hooks, touch), hud, panel, send, use, doc, start: hooks.start };
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

test('a legacy realm keeps guild controls and deposits without showing unsupported rewards', async () => {
  const { ui, panel, send, hud } = await setup();
  const player = await new Client(world()).join('Ash');
  await player.send({ t: 'guild', op: 'create', name: 'Wild Oak', tag: 'OAK' });
  await player.send({ t: 'guild', op: 'list' });
  ui.setRealmFeatures(undefined);
  ui.setGuilds(player.last('guilds').list);
  ui.open('guild');
  expect(panel.find('Found guild')).toBeDefined();
  expect(panel.find('Cinderwatch')).toBeUndefined();
  panel.find('Join')!.click();
  expect(send).toHaveBeenLastCalledWith({ t: 'guild', op: 'join', id: player.p.rec.gid });
  ui.close();
  const guild = player.last('guild').g;
  delete guild.drive;
  ui.prog = { ...player.last('prog').p, spoils: 7 };
  ui.setGuild(guild);
  ui.open('guild');
  expect(hud.findClass('drive-meter')).toBeUndefined();
  expect(panel.findClass('faction-drive')).toBeUndefined();
  panel.find('Deposit spoils (7)')!.click();
  expect(send).toHaveBeenLastCalledWith({ t: 'guild', op: 'deposit' });
  ui.open('help');
  expect(panel.find('Perfect dodge')).toBeUndefined();
});

test('new realms and practice advertise rewards and starter factions even before the first recruit', async () => {
  const { ui, panel, send, hud } = await setup();
  const player = await new Client(world()).join('Ash');
  ui.setRealmFeatures(player.last('welcome').features);
  ui.open('guild');
  expect(panel.find('Cinderwatch')).toBeDefined();
  const deck = panel.findClass('faction-deck')!;
  (deck.firstElementChild as Element).click();
  expect(send).toHaveBeenLastCalledWith({ t: 'guild', op: 'enlist', id: 'house:ember' });
  await player.send(send.mock.lastCall![0]);
  ui.close();
  ui.setGuild(player.last('guild').g);
  ui.open('guild');
  expect(hud.findClass('drive-meter')).toBeDefined();
  expect(panel.find('Lantern Drive · 1')).toBeDefined();
  ui.open('help');
  expect(panel.find('Perfect dodge')).toBeDefined();
  ui.setRealmFeatures(undefined); // reconnected to a legacy realm
  expect(panel.find('Perfect dodge')).toBeUndefined();
});

test('a solo banner link offers a local run and lets the player change or remove the suggestion', async () => {
  const { ui, panel: title, start } = await setup();
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  location.search = '?challenge=20500&banner=STAR';
  ui.title(null);
  expect(start).not.toHaveBeenCalled();
  expect(title.find('Beat 20.50s')).toBeDefined();
  expect(title.find('Combo School')).toBeDefined();
  const fire = title.find('Cinderwatch')!;
  expect(title.find('Starling Court')).toHaveProperty('aria-pressed', 'true');
  fire.click();
  expect(fire).toHaveProperty('aria-pressed', 'true');
  fire.click();
  expect(fire).toHaveProperty('aria-pressed', 'false');
  title.find('Tidekeepers')!.click();
  title.findClass('quick')!.dispatchEvent(new Event('submit', { cancelable: true }));
  expect(start).toHaveBeenCalledWith(expect.objectContaining({ name: 'Firefly', banner: 'TIDE', school: false, practice: true }));
});

test('the title starts Combo School directly without collecting a name', async () => {
  const { ui, panel: title, start } = await setup();
  ui.title(null);
  title.findClass('class-btn')!.click();
  expect(start).toHaveBeenCalledWith(expect.objectContaining({ name: 'Apprentice', practice: true, school: true }));
});

test('tapping Decline refuses a challenge and never joins a guild', async () => {
  const { ui, hud, send, use } = await setup();
  ui.askDuel(3, 'Ivy');
  ui.tick('Learn Gale');
  hud.find('Decline')!.click();
  expect(send.mock.calls).toEqual([[{ t: 'duel', op: 'no', id: 3 }]]);
  ui.askGuild('h', 'Home', 'Ivy');
  ui.tick('Learn Gale');
  hud.find('Decline')!.click();
  expect(send).toHaveBeenCalledTimes(1);
  expect(use).not.toHaveBeenCalled();
  ui.tick('Learn Gale');
  hud.find('Learn Gale')!.click();
  expect(use).toHaveBeenCalledOnce();
});

test('a tap on an old invite cannot accept a new one, even with identical display names', async () => {
  const { ui, hud, send } = await setup();
  ui.askDuel(3, 'Ivy');
  ui.tick(null);
  const old = hud.find('Accept')!;
  ui.askDuel(42, 'Ivy');
  ui.tick(null);
  old.click();
  expect(send).not.toHaveBeenCalled();
  const current = hud.find('Accept')!;
  current.click();
  current.click();
  expect(send.mock.calls).toEqual([[{ t: 'duel', op: 'yes', id: 42 }]]);
});

test('an expired invitation cannot be accepted before the next frame', async () => {
  const { ui, hud, send } = await setup();
  ui.askGuild('h', 'Home', 'Ivy');
  ui.tick(null);
  vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 41000);
  hud.find('Accept')!.click();
  expect(send).not.toHaveBeenCalled();
});

test('Cancel returns to play without posting and Go home closes the map and requests recall', async () => {
  const { ui, hud, panel, send } = await setup();
  hud.find('Chat')!.click();
  expect(ui.chatOpen).toBe(true);
  hud.find('Cancel')!.click();
  expect(ui.chatOpen).toBe(false);
  expect(send).not.toHaveBeenCalled();
  hud.find('Map')!.click();
  panel.find('Go home')!.click();
  expect(ui.panelOpen).toBeNull();
  expect(send.mock.calls).toEqual([[{ t: 'home' }]]);
});

test('desktop keeps keyboard shortcuts for responses and shrine use', async () => {
  const { ui, hud, send } = await setup(false);
  ui.askGuild('h', 'Home', 'Ivy');
  ui.tick('Learn Gale');
  expect(hud.find('Y')).toBeDefined();
  expect(hud.find('N')).toBeDefined();
  ui.answer(true);
  expect(send.mock.calls).toEqual([[{ t: 'guild', op: 'join', id: 'h' }]]);
  ui.tick('Learn Gale');
  expect(hud.find('F')).toBeDefined();
});

test('desktop menu follows capture, panels, chat and drag-to-look fallback', async () => {
  const { ui, hud, doc, send } = await setup(false);
  const menu = hud.children.find(c => c instanceof Element && c.className === 'tmenu') as Element;
  doc.pointerLockElement = new Element();
  ui.free(false);
  expect(menu.hidden).toBe(true);
  doc.pointerLockElement = null;
  ui.free(true);
  expect(menu.hidden).toBe(false);
  menu.find('Factions')!.click();
  expect(ui.panelOpen).toBe('guild');
  expect(send).toHaveBeenCalledWith({ t: 'guild', op: 'list' });
  expect(menu.hidden).toBe(true);
  ui.close();
  expect(menu.hidden).toBe(false);
  menu.find('Chat')!.click();
  expect(menu.hidden).toBe(true);
  ui.closeChat();
  ui.free(false); // Pointer lock denied. The pointer can still click the menu.
  expect(menu.hidden).toBe(false);
  menu.find('Help')!.click();
  expect(ui.panelOpen).toBe('help');
});

test('Auto can change detail while Help stays open without rebuilding the controls', async () => {
  const { ui, panel, hooks } = await setup(false);
  ui.open('help');
  const status = panel.find('Auto · High');
  const speed = panel.find('Look speed');
  expect(status).toBeDefined();
  expect(speed).toBeDefined();
  hooks.graphicsStatus = () => 'Auto · Medium';
  ui.refreshGraphics();
  expect(panel.find('Auto · Medium')).toBe(status);
  expect(panel.find('Look speed')).toBe(speed);
});

test('leaving a practice game takes two taps and stays unavailable online', async () => {
  const { ui, hud, panel } = await setup();
  const exit = vi.fn();
  ui.enter(exit);
  hud.find('Help')!.click();
  const end = panel.find('End practice')!;
  end.click();
  expect(exit).not.toHaveBeenCalled();
  end.click();
  expect(exit).toHaveBeenCalledOnce();
  ui.close();
  ui.enter();
  hud.find('Help')!.click();
  expect(panel.find('End practice')).toBeUndefined();
});

test('a dated Spark Rush starts only on a tap, preserving the friend’s course and banner', async () => {
  const { ui, panel: title, start } = await setup();
  location.search = '?rush=2026-12-26&score=2400&banner=FIRE';
  ui.title(null);
  expect(start).not.toHaveBeenCalled();
  expect(title.find('Beat 2400')).toBeDefined();
  const button = title.findClass('rush-btn')!;
  button.click();
  button.click();
  expect(start).toHaveBeenCalledOnce();
  expect(start).toHaveBeenCalledWith(expect.objectContaining({
    name: 'Apprentice', practice: true, school: true, rush: '2026-12-26', banner: 'FIRE',
  }));
});

test('Skywatch is available without starting a game, and Help has a separate ray control', async () => {
  const { ui, hooks, panel, start } = await setup();
  ui.title(null);
  panel.find('Skywatch')!.click();
  expect(hooks.skywatch).toHaveBeenCalledOnce();
  expect(start).not.toHaveBeenCalled();
  ui.open('help');
  panel.find('On')!.click();
  expect(hooks.trace).toHaveBeenCalledWith('on');
  expect(hooks.quality).not.toHaveBeenCalled();
  panel.find('Off')!.click();
  expect(hooks.trace).toHaveBeenLastCalledWith('off');
});
