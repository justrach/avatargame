import { afterEach, expect, test, vi } from 'vitest';
import { PROTOCOL } from '../shared/protocol.ts';
import { joinWorld } from '../client/src/join.ts';
import { SparkRush } from '../client/src/rush.ts';
import { ComboSchool } from '../client/src/school.ts';
import recipes from '../client/src/trial-recipes.json' with { type: 'json' };
import { ELEMENTS, EMBER, TIDE, VOLT } from '../shared/moves.ts';
import { Client, run, world } from './helpers.ts';
import { Element } from './ui-element.ts';

function screen() {
  const body = new Element();
  const storage = { getItem: () => null, setItem: vi.fn() };
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('document', { body, createElement: () => new Element(), createElementNS: () => new Element() });
  const window = new EventTarget();
  vi.stubGlobal('addEventListener', window.addEventListener.bind(window));
  vi.stubGlobal('removeEventListener', window.removeEventListener.bind(window));
  return { body, storage, window };
}

async function setup(rush?: string) {
  const { body, storage, window } = screen();
  const sim = world();
  const user = await new Client(sim).join('Apprentice', EMBER);
  const cast = vi.fn(() => user.input({ cast: 1, yaw: Math.PI, ay: Math.PI, ap: 0, ad: 8 }, sim.now));
  const exit = vi.fn();
  const school = new ComboSchool(sim, user.p, { cast, exit, rush });
  let cursor = 0;
  function advance(time: number) {
    run(sim, time, () => {
      const events = user.events('r');
      for (const [, id, rx] of events.slice(cursor)) school.reaction(id, rx);
      cursor = events.length;
      school.update();
    });
  }
  const tap = (i: number) => body.find(ELEMENTS[i].name)!.click();
  const key = (code: string) => window.dispatchEvent(Object.assign(new Event('keydown'), { code }));
  return { school, cast, tap, key, exit, storage, advance, user, body };
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

test('five real combos complete the course and a replay resets the lesson', async () => {
  const { school, storage, tap, key, exit, user, advance, body } = await setup();
  advance(0.3);
  for (const [i, { first, second, rx }] of recipes.entries()) {
    tap(first);
    advance(0.55);
    key('Digit' + (second + 1));
    advance(0.55);
    expect(user.events('r').at(-1)?.[2]).toBe(rx);
    expect(storage.setItem).toHaveBeenCalledTimes(i === recipes.length - 1 ? 1 : 0);
    advance(1.65);
  }
  expect(user.events('r')).toHaveLength(5);
  const play = body.find('Shuffle & try again')!;
  expect(play.hidden).toBe(false);
  play.click();
  expect(play.hidden).toBe(true);
  key('Escape');
  expect(exit).toHaveBeenCalledOnce();
  school.close();
  key('Escape');
  expect(exit).toHaveBeenCalledOnce();
});

test('a wrong element or expired primer never advances a lesson', async () => {
  const { school, storage, tap, user, cast, advance } = await setup();
  tap(EMBER);
  expect(cast).not.toHaveBeenCalled();
  tap(TIDE);
  advance(4.6);
  tap(VOLT);
  expect(cast).toHaveBeenCalledOnce();
  tap(TIDE);
  advance(0.7);
  tap(VOLT);
  advance(0.6);
  expect(user.events('r').map(e => e[2])).toEqual([recipes[0].rx]);
  expect(storage.setItem).not.toHaveBeenCalled();
  school.close();
});

test('the practice transport starts a local lesson and relays a real reaction into the HUD', async () => {
  const { body } = screen();
  vi.stubGlobal('location', { hostname: 'example.com', search: '' });
  const { practice } = await import('../client/src/net.ts');
  const hello = { t: 'hello', v: PROTOCOL, name: 'Apprentice', el: EMBER, look: { c: 0, h: 0 } } as const;
  let seq = 0;
  const snapshot = vi.fn();
  const lesson = joinWorld(hello, null, ev => practice(ev, {
    cast() {
      lesson.input([{ seq: ++seq, mx: 0, mz: 0, yaw: Math.PI, btn: 0, cast: 1, ay: Math.PI, ap: 0, ad: 8 }], 0, 1, performance.now(), 0);
    },
    exit: () => lesson.close(),
  }), { message: vi.fn(), snapshot, closed: vi.fn() });
  try {
    await vi.waitFor(() => expect(snapshot).toHaveBeenCalled());
    const headline = (body.children[0] as Element).children[1] as Element;
    const clue = headline.children[1] as Element & { textContent: string };
    body.find('Tide')!.click();
    await vi.waitFor(() => expect(clue.textContent).toContain('Arc'));
    body.find('Volt')!.click();
    await vi.waitFor(() => expect(clue.textContent).toContain('50%'));
    body.find('Exit')!.click();
  } finally {
    lesson.close();
  }
});

const day = '2026-12-26';

test('a fast two-tap combo queues the follow-up. Real reactions score through two full decks, then replay', async () => {
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal('location', { search: '?rush=' + day + '&score=300' });
  const { school, body, tap, user, storage, advance } = await setup(day);
  const clock = body.findClass('lesson-clock')!;
  const score = body.findClass('lesson-stars')!;
  const clue = body.findClass('lesson-clue')!;
  const model = new SparkRush(day);
  const one = model.deck();
  const two = model.deck(one.at(-1)!.rx);
  now = 60_000;
  advance(.5);
  expect(clock).toHaveProperty('textContent', '45s');
  for (const [i, { first, second, rx }] of [...one, ...two].entries()) {
    tap(first);
    tap(second);
    expect(score).toHaveProperty('textContent', model.score + ' pts');
    now += 1500;
    advance(1.5);
    expect(user.events('r')).toHaveLength(i + 1);
    expect(user.events('r').at(-1)?.[2]).toBe(rx);
    model.hit(rx);
    expect(score).toHaveProperty('textContent', model.score + ' pts');
  }
  expect(storage.setItem).not.toHaveBeenCalled();
  expect(clock).toHaveProperty('textContent', '30s');
  now = 105_000;
  school.update();
  expect(storage.setItem).toHaveBeenCalledWith('ww.rush.v1.' + day, String(model.score));
  expect(clue).toHaveProperty('textContent', '10 combos · Longest chain 10');
  expect(body.find('Challenge a friend')).toHaveProperty('hidden', false);
  expect(body.find('Play Spark Rush')).toHaveProperty('hidden', true);
  expect(clock).toHaveProperty('textContent', '0s');
  body.findClass('score-again')!.click();
  expect(score).toHaveProperty('textContent', '0 pts');
  expect(clock).toHaveProperty('textContent', '45s');
  tap(one[0].first);
  tap(one[0].second);
  advance(1.45);
  expect(score).toHaveProperty('textContent', '200 pts');
  school.close();
});

test('bad picks and expired primers break a chain without erasing points', async () => {
  const { school, body, tap, advance } = await setup(day);
  const score = body.findClass('lesson-stars')!;
  const [a, b, c] = new SparkRush(day).deck();
  advance(.5);
  tap(a.first);
  tap(a.second);
  advance(1.45);
  tap((b.first + 1) % 5);
  tap(b.first);
  tap(b.second);
  advance(1.45);
  expect(score).toHaveProperty('textContent', '300 pts');
  tap(c.first);
  advance(4.6);
  tap(c.first);
  tap(c.second);
  advance(1.45);
  expect(score).toHaveProperty('textContent', '400 pts');
  school.close();
});

test('a late reaction cannot score after the deadline, even when updates were suspended', async () => {
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const { school, body, tap, advance, storage, user, cast } = await setup(day);
  const [a] = new SparkRush(day).deck();
  advance(.3);
  tap(a.first);
  advance(.5);
  tap(a.second);
  now = 45_001;
  advance(.6);
  expect(user.events('r')).toHaveLength(1);
  tap(a.first);
  expect(cast).toHaveBeenCalledTimes(2);
  expect(body.findClass('lesson-stars')).toHaveProperty('textContent', '0 pts');
  expect(body.find('Challenge a friend')).toHaveProperty('hidden', true);
  expect(storage.setItem).not.toHaveBeenCalled();
  school.close();
});

test('Combo School graduates can launch Spark Rush in place and keep their school record', async () => {
  const { school, tap, advance, body, storage } = await setup();
  advance(.3);
  for (const { first, second } of recipes) {
    tap(first);
    tap(second);
    advance(2.3);
  }
  const play = body.find('Play Spark Rush')!;
  expect(play.hidden).toBe(false);
  play.click();
  expect(play.hidden).toBe(true);
  expect(body.findClass('lesson-clock')).toHaveProperty('textContent', '45s');
  expect(storage.setItem).toHaveBeenCalledExactlyOnceWith('ww.school.v1', expect.any(String));
  school.close();
});
