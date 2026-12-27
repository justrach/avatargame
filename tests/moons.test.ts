import { afterEach, expect, test, vi } from 'vitest';
import { fetchMoons, parseMoons } from '../scripts/moons.ts';
import calendar from '../shared/moons.json' with { type: 'json' };
import { moonPhase } from '../shared/moons.ts';

afterEach(() => { vi.unstubAllGlobals(); });

test('USNO phase changes apply to the entire UTC calendar day', () => {
  expect(moonPhase('2026-12-09')).toBe(0);
  expect(moonPhase('2026-12-23')).toBe(1);
  expect(moonPhase('2026-12-24')).toBe(2);
  expect(moonPhase('2026-12-29')).toBe(2);
  expect(moonPhase('2026-12-30')).toBe(3);
  expect(moonPhase('2027-01-01')).toBe(3);
  expect(moonPhase('2027-01-07')).toBe(0);
});

test('the offline approximation continues from both ends of the almanac', () => {
  expect(moonPhase('2026-01-02')).toBe(1);
  expect(moonPhase('2026-01-03')).toBe(2);
  expect(moonPhase('2027-12-27')).toBe(0);
  expect(moonPhase('2028-01-03')).toBe(0);
  expect(moonPhase('2028-01-04')).toBe(1);
  expect(moonPhase('2028-01-26')).toBe(0);
});

const rows = Object.entries(calendar).map(([day, phase]) => {
  const date = new Date(day);
  const month = date.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
  const name = ['New Moon', 'First Quarter', 'Full Moon', 'Last Quarter'][phase];
  return `| ${name} | ${date.getUTCFullYear()} ${month} ${date.getUTCDate()} | 12:00 |`;
});
const markdown = '# Dates of Primary Phases of the Moon\n' + rows.join('\n');

test('Firecrawl receives only the public USNO URL and output format', async () => {
  const request = vi.fn().mockResolvedValue(Response.json({ success: true, data: { markdown } }));
  vi.stubGlobal('fetch', request);
  expect(await fetchMoons()).toEqual(calendar);
  const [endpoint, options] = request.mock.calls[0];
  expect(endpoint).toBe('https://api.firecrawl.dev/v2/scrape');
  expect(options.headers).toEqual({ 'Content-Type': 'application/json' });
  expect(JSON.parse(options.body)).toEqual({
    url: 'https://aa.usno.navy.mil/calculated/moon/phases?date=2026-01-01&format=t&nump=99',
    formats: ['markdown'],
  });
});

test('partial, reordered, and invalid data cannot overwrite the bundled calendar', async () => {
  expect(() => parseMoons(rows.slice(0, -1).join('\n'))).toThrow(/complete/);
  expect(() => parseMoons(markdown.replace('Last Quarter', 'First Quarter'))).toThrow(/Unexpected/);
  expect(() => parseMoons(markdown.replace('Feb 24', 'Feb 31'))).toThrow(/Unexpected/);
  vi.stubGlobal('fetch', async () => new Response('', { status: 429 }));
  await expect(fetchMoons()).rejects.toThrow(/HTTP 429/);
});
