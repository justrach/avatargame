// A local Spectrum conversation for writing challenge cards. Its only
// transport is stdin/stdout, so no player account or contact list is needed.
import { createInterface } from 'node:readline';
import { rallyDraft, readRally, rushDay, type Rally } from '../../shared/rally.ts';

const help = [
  'Wickwild · draft a challenge here, then copy the text you want to share.',
  '/challenge 12.345 [FIRE|TIDE|STAR]   Time to beat in seconds',
  '/rush 1200 [FIRE|TIDE|STAR]         Today’s Spark Rush score to beat (UTC)',
  '/banner FIRE                       Suggest a faction for solo practice',
  '/quit                              Close the desk',
].join('\n');

function card(rally: Rally) {
  const { text, url } = rallyDraft(rally);
  return text + '\n' + url;
}

function reply(line: string) {
  const [command, arg, tag, extra] = line.trim().toUpperCase().split(/\s+/);
  if (command === '/BANNER' && arg && !tag) {
    const { banner } = readRally(new URLSearchParams({ banner: arg }).toString());
    if (banner) return card({ banner });
  }
  if (command === '/RUSH' && arg && !extra) {
    const params = new URLSearchParams({ rush: rushDay(), score: arg });
    if (tag) params.set('banner', tag);
    const { rush, score, banner } = readRally(params.toString());
    if (rush && score && (!tag || banner)) return card({ rush, score, banner });
  }
  if (command === '/CHALLENGE' && arg && !extra && /^\d{1,4}(\.\d{1,3})?$/.test(arg)) {
    const params = new URLSearchParams({ challenge: String(Math.round(Number(arg) * 1000)) });
    if (tag) params.set('banner', tag);
    const { challenge, banner } = readRally(params.toString());
    if (challenge && (!tag || banner)) return card({ challenge, banner });
  }
  return help;
}

async function terminal() {
  // Spectrum otherwise auto-detects cloud credentials from the environment.
  // Clear them in this CLI process alone before importing the SDK.
  delete process.env.SPECTRUM_PROJECT_ID;
  delete process.env.SPECTRUM_PROJECT_SECRET;
  delete process.env.SPECTRUM_WEBHOOK_SECRET;
  const { definePlatform, Spectrum } = await import('@spectrum-ts/core');
  const { z } = await import('zod');
  let id = 0;
  const local = definePlatform('wickwild', {
    config: z.object({}),
    user: { resolve: async ({ input }) => ({ id: input.userID }) },
    space: { create: async () => ({ id: 'drafts' }) },
    lifecycle: {
      createClient: async () => createInterface({ input: process.stdin, output: process.stdout }),
      destroyClient: async ({ client }) => client.close(),
    },
    async *messages({ client }) {
      for await (const line of client) {
        if (line.trim().toLowerCase() === '/quit') break;
        yield {
          id: String(++id), timestamp: new Date(), sender: { id: 'host' }, space: { id: 'drafts' },
          content: { type: 'text' as const, text: line },
        };
      }
    },
    send: async ({ space, content }) => {
      if (content.type !== 'text') return;
      process.stdout.write(content.text + '\n\n');
      return { id: String(++id), space, content, timestamp: new Date() };
    },
  });
  const app = await Spectrum({ providers: [local.config({})], telemetry: false, options: { logLevel: 'error' } });
  try {
    if (process.stdin.isTTY) console.log(help);
    for await (const [space, message] of app.messages) {
      if (message.content.type === 'text') await space.send(reply(message.content.text));
    }
  } finally {
    await app.stop();
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (!args.length) console.log(card({ challenge: 12000, banner: 'TIDE' }));
  else if (args.length === 1 && args[0] === '--terminal') {
    try { await terminal(); }
    catch {
      console.error('Could not open the local desk. Install the optional tools with npm ci --prefix tools/rally.');
      process.exitCode = 1;
    }
  } else {
    console.error('Run with --terminal for a local chat, or omit it to preview a draft.');
    process.exitCode = 1;
  }
}
