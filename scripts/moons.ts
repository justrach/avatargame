// Authoring only. Firecrawl receives a public almanac URL and no player input.
import { readFile, writeFile } from 'node:fs/promises';

const url = 'https://aa.usno.navy.mil/calculated/moon/phases?date=2026-01-01&format=t&nump=99';
const months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
const phases = ['New Moon', 'First Quarter', 'Full Moon', 'Last Quarter'];

export function parseMoons(markdown: string) {
  const calendar: Record<string, number> = {};
  let previous = -1;
  let last = 0;
  const row = /^\| *([^|\n]+?) *\| *(\d{4}) ([A-Z][a-z]{2}) (\d{1,2}) *\| *\d\d:\d\d *\| *$/gm;
  for (const [, name, year, month, day] of markdown.matchAll(row)) {
    const phase = phases.indexOf(name);
    const m = months.indexOf(month);
    const stamp = Date.UTC(+year, m, +day);
    const date = new Date(stamp);
    const gap = (stamp - last) / 86_400_000;
    if (phase < 0 || date.getUTCMonth() !== m || date.getUTCFullYear() !== +year ||
        (last && (gap < 6 || gap > 9 || phase !== (previous + 1) % 4)))
      throw new Error('Unexpected lunar phase or date in USNO table.');
    calendar[date.toISOString().slice(0, 10)] = phase;
    last = stamp;
    previous = phase;
  }
  if (Object.keys(calendar).length !== 99 || calendar['2026-01-03'] !== 2)
    throw new Error('Expected the complete 99-phase USNO calendar starting on 2026-01-03.');
  return calendar;
}

export async function fetchMoons() {
  const response = await fetch('https://api.firecrawl.dev/v2/scrape', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, formats: ['markdown'] }), signal: AbortSignal.timeout(40_000),
  });
  if (!response.ok) throw new Error(`Firecrawl returned HTTP ${response.status}. Keep the bundled calendar and retry later.`);
  const result = await response.json();
  if (!result.success || typeof result.data?.markdown !== 'string')
    throw new Error('Firecrawl returned no almanac.');
  return parseMoons(result.data.markdown);
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args.length > 1 || args.length && args[0] !== '--write')
    throw new Error('Use no arguments to verify or --write to refresh the lunar calendar.');
  const file = new URL('../shared/moons.json', import.meta.url);
  const calendar = await fetchMoons();
  const json = JSON.stringify(calendar, null, 2) + '\n';
  if (args.length) await writeFile(file, json);
  else if (await readFile(file, 'utf8') !== json) throw new Error('Calendar changed. Run node scripts/moons.ts --write.');
  const dates = Object.keys(calendar);
  console.log(`USNO via Firecrawl · ${dates.length} lunar phases · ${dates[0]} through ${dates.at(-1)} UTC`);
}
