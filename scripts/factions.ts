// Authoring tool only. Player names, chat and live realm state never enter this request.
import { writeFile } from 'node:fs/promises';
import { FACTIONS } from '../shared/factions.ts';

const model = 'gemini-3.8-flash';
const tags = FACTIONS.map(f => f.tag);
const prompt = [
  'Write English flavour text for Wickwild, an original fantasy game. Each player is a Wick, a tiny walking paper lantern in a pointed cap, keeping a light alive in the wild.',
  'Write one punchy rallying cry in first person plural (under 60 characters) and a two-sentence field order (under 140 characters) for each faction.',
  'Field orders are voiced by a fellow Wick. Give a practical task drawn from the doctrine with a single vivid image. Give every faction its own voice. Be playful, specific and economical.',
  'Cinderwatch hunt the Gloam outside the sanctuary and bring spoils back to the Hearth. Tidekeepers hold beacons by standing near them and bank spoils there. Starling Court raid rivals when their power runs low.',
  'No new mechanics or locations. No numbers, markup, quotes, colons, semicolons or em dashes.',
  ...FACTIONS.map(f => f.tag + ' ' + f.name + ' — ' + f.doctrine),
].join('\n');

const schema = {
  type: 'object', required: tags, properties: Object.fromEntries(tags.map(tag => [tag, {
    type: 'object', required: ['cry', 'order'],
    properties: { cry: { type: 'string' }, order: { type: 'string' } },
  }])),
};

function line(value: unknown, limit: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > limit || /[<>\x00-\x1f]/.test(value))
    throw new Error('Expected short, plain-text faction copy. Existing text kept.');
  return value.trim();
}

export function factionText(payload: unknown) {
  const rows = payload as Record<string, { cry: string; order: string }>;
  const lines = Object.fromEntries(tags.map(tag => [tag, line(rows?.[tag]?.cry, 65)]));
  const briefs = Object.fromEntries(tags.map(tag => [tag, line(rows?.[tag]?.order, 150)]));
  return '// Generated with ' + model + ' by scripts/factions.ts. Review before publishing.\n'
    + 'export const FACTION_LINES: Record<string, string> = ' + JSON.stringify(lines, null, 2) + ';\n\n'
    + 'export const FACTION_BRIEFS: Record<string, string> = ' + JSON.stringify(briefs, null, 2) + ';\n';
}

export async function generateFactions() {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('Set GEMINI_API_KEY in .env.local first.');
  const result = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', responseJsonSchema: schema },
    }),
    redirect: 'error', signal: AbortSignal.timeout(45_000),
  });
  if (!result.ok) throw new Error('Gemini returned HTTP ' + result.status);
  const reply = await result.json();
  const content = reply.candidates?.[0]?.content?.parts?.find((part: {thought?: boolean; text?: string}) => !part.thought && part.text)?.text;
  if (!content) throw new Error('Gemini returned no faction copy.');
  return factionText(JSON.parse(content));
}

if (import.meta.main) {
  if (process.argv.length === 2) console.log(prompt);
  else if (process.argv.length === 3 && process.argv[2] === '--generate') {
    try {
      const copy = await generateFactions();
      await writeFile(new URL('../client/src/faction-lines.ts', import.meta.url), copy);
      console.log('Review the new faction text in client/src/faction-lines.ts');
    } catch (e) {
      console.error(e instanceof Error ? e.message : 'Generation failed.');
      process.exitCode = 1;
    }
  } else {
    console.error('Run without arguments to preview, or use --generate to request new text.');
    process.exitCode = 1;
  }
}
