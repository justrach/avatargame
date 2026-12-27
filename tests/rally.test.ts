import { expect, test } from 'vitest';
import { FACTIONS } from '../shared/factions.ts';
import { PREVIEW_URL, rallyDraft, rallyTime, readRally } from '../shared/rally.ts';

test('every banner links to the solo preview with exact challenge milliseconds', () => {
  for (const house of FACTIONS) {
    const rally = { banner: house.tag, challenge: 12345 };
    const { title, text, url } = rallyDraft(rally);
    expect(title).toContain(house.name);
    expect(text).toContain('solo practice');
    expect(text).toContain('12.345s');
    expect(url).toBe(PREVIEW_URL + '?challenge=12345&banner=' + house.tag);
    expect(readRally(new URL(url).search)).toEqual(rally);
  }
});

test('single-purpose cards never carry through other parameters', () => {
  const { url, text } = rallyDraft(readRally('?banner=FIRE&challenge=no&realm=friends&name=Scout'));
  expect(url).toBe(PREVIEW_URL + '?banner=FIRE');
  expect(text).not.toContain('Scout');
  expect(rallyDraft({ challenge: 1000 }).url).toBe(PREVIEW_URL + '?challenge=1000');
  expect(rallyDraft({}).url).toBe(PREVIEW_URL);
  expect(rallyTime(12340)).toBe('12.34s');
});

test('reject ambiguous or out-of-range values while preserving independent fields', () => {
  for (const ms of ['999', '3600001', '-2000', '1000.0', 'Infinity', '4e3', '1%0A', '1234&challenge=1234']) {
    expect(readRally('?banner=TIDE&challenge=' + ms)).toEqual({ banner: 'TIDE' });
  }
  for (const tag of ['STAR&banner=FIRE', 'hero', 'TIDE%20', 'STAR%0A']) {
    expect(readRally('?banner=' + tag + '&challenge=3600000')).toEqual({ challenge: 3600000 });
  }
  for (const challenge of [999, 3600001, 1001.1, NaN, Infinity])
    expect(() => rallyDraft({ challenge })).toThrow('1 and 3600');
});

test('Spark Rush pins a UTC course and score, discarding other parameters', () => {
  const rally = { rush: '2028-02-29', score: 1400, banner: 'TIDE' } as const;
  const draft = rallyDraft(rally);
  expect(draft.url).toBe(PREVIEW_URL + '?rush=2028-02-29&score=1400&banner=TIDE');
  expect(draft.text).toContain('1400 points');
  expect(readRally(new URL(draft.url).search + '&name=Scout&realm=secret')).toEqual(rally);
  expect(readRally('?rush=today&score=1400')).toEqual({ rush: new Date().toISOString().slice(0, 10) });
  expect(readRally('?rush=2026-01-03&challenge=1234&score=500')).toEqual({ challenge: 1234 });
  for (const day of ['2026-02-29', '2026-05-00', '2026-1-12', '2026-01-03&rush=today', 'today%0A']) {
    expect(readRally('?rush=' + day + '&score=500')).toEqual({});
    expect(() => rallyDraft({ rush: day })).toThrow();
  }
  for (const score of ['0', '106', '100000', '-100', '1e3', '0100', '100&score=100']) {
    expect(readRally('?rush=2026-01-03&score=' + score)).toEqual({ rush: '2026-01-03' });
  }
  expect(() => rallyDraft({ score: 1400 })).toThrow();
  expect(() => rallyDraft({ rush: '2026-01-03', score: 1410 })).toThrow();
  expect(() => rallyDraft({ rush: '2026-01-03', challenge: 1400 })).toThrow();
});
