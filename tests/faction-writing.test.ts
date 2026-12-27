import { afterEach, expect, test, vi } from 'vitest';
import { factionText, generateFactions } from '../scripts/factions.ts';
import { FACTIONS } from '../shared/factions.ts';
import { FACTION_BRIEFS, FACTION_LINES } from '../client/src/faction-lines.ts';

const parts = Object.fromEntries(FACTIONS.map(({ tag }) => [tag, { cry: FACTION_LINES[tag], order: FACTION_BRIEFS[tag] }]));
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

test('every starter faction has short plain-text copy, incomplete responses fail closed', () => {
  expect(factionText(parts)).toContain(FACTION_LINES.TIDE);
  for (const bad of [undefined, ' ', 'x'.repeat(66), '<div>']) {
    expect(() => factionText({ ...parts, FIRE: { ...parts.FIRE, cry: bad } })).toThrow();
  }
  expect(() => factionText({})).toThrow();
});

test('only the explicitly requested Gemini model is used, keeping credentials out of URLs and copy', async () => {
  const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
    candidates: [{ content: { parts: [{ text: JSON.stringify(parts) }] } }],
  }));
  vi.stubGlobal('fetch', request);
  vi.stubEnv('GEMINI_API_KEY', '');
  await expect(generateFactions()).rejects.toThrow('GEMINI_API_KEY');
  expect(request).not.toHaveBeenCalled();
  vi.stubEnv('GEMINI_API_KEY', 'fictional-test-key');
  const output = await generateFactions();
  expect(output).toContain(FACTION_LINES.STAR);
  expect(output).not.toContain('fictional-test-key');
  const [[url, opts]] = request.mock.calls;
  expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent');
  expect(opts?.body).not.toContain('fictional-test-key');
  expect(opts?.headers).toMatchObject({ 'x-goog-api-key': 'fictional-test-key' });
});
