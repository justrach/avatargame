import { afterEach, expect, test, vi } from 'vitest';
import { SparkRush, rushBest, rushCourse } from '../client/src/rush.ts';
import { rushDay } from '../shared/rally.ts';
import { REACTIONS } from '../shared/moves.ts';

const day = '2026-12-26';
afterEach(() => vi.unstubAllGlobals());

test('two players see the same prompts across multiple shuffled decks with no adjacent repeats', () => {
  const a = new SparkRush(day);
  const b = new SparkRush(day);
  let last: number | undefined;
  for (let i = 0; i < 15; i++) {
    const deck = a.deck(last);
    expect(deck).toEqual(b.deck(last));
    expect(deck[0].rx).not.toBe(last);
    expect(deck.map(r => r.rx).sort()).toEqual([1, 2, 3, 4, 5]);
    if (i === 0) expect(deck[0].rx).toBe(a.course.bonus);
    last = deck[4].rx;
  }
  const c = new SparkRush('2026-12-27');
  expect(c.deck()).not.toEqual(new SparkRush(day).deck());
  expect(rushDay(new Date('2026-12-27T05:00:00+08:00'))).toBe(day);
  expect(a.course.label).toBe('Full moon · ' + REACTIONS[rushCourse(day).bonus] + ' ×2');
});

test('moon and chain bonuses stack, capped at 1000 per hit. Best is per course', () => {
  const store = new Map();
  vi.stubGlobal('localStorage', { getItem: store.get.bind(store), setItem: store.set.bind(store) });
  const game = new SparkRush(day);
  const [moon, normal] = game.deck();
  expect(game.hit(moon.rx)).toBe(200);
  expect(game.hit(normal.rx)).toBe(200);
  expect(game.hit(normal.rx)).toBe(300);
  expect(game.hit(normal.rx)).toBe(400);
  expect(game.hit(normal.rx)).toBe(500);
  expect(game.hit(moon.rx)).toBe(1000);
  expect(game.finish()).toEqual({ best: 2600, record: true });
  expect(new SparkRush(day).finish()).toEqual({ best: 2600, record: false });
  expect(rushBest('2026-12-27')).toBe(0);
  expect(rushBest(day)).toBe(2600);
  store.set('ww.rush.v1.' + day, 'Infinity');
  expect(rushBest(day)).toBe(0);
});
