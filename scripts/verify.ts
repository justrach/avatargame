// One Revyl web session per explicit --run. The default preview never loads the SDK.
import { parseArgs } from 'node:util';
import { PREVIEW_URL } from '../shared/rally.ts';

const trailer = 'https://wickwild-first-light.rachpradhan.workers.dev/';
type Step = ['validation' | 'instruction', string];
const film: Step[] = [
  ['validation', 'First Light shows an embedded video and the links Watch HD and Watch 4K.'],
  ['instruction', 'Play the embedded video. Once the picture moves, pause it between 1 and 3 seconds and leave the controls visible. Stay on this page and do not download a file.'],
  ['validation', 'The paused player shows a lantern character outdoors and a playback time past zero on a four-second timeline, without a playback error.'],
];
const practice: Step[] = [
  ['validation', 'The Wickwild title offers Combo School and either Practise alone or Play solo.'],
  ['instruction', 'Open Customise your Wick if the Name field is hidden. Type WickScout in Name without pressing Enter. Click only Practise alone or Play solo. Stop if neither exists. Never join a realm, open chat or sign in.'],
  ['validation', 'The 3D game is visible with the name WickScout, health bar and move icons.'],
  ['instruction', 'Press Escape to release the cursor, then click Help.'],
  ['validation', 'Settings shows Master volume, Sound effects and Graphics with an HD option.'],
  ['instruction', 'Click Close, press Escape to release the cursor, then click Factions. Leave the choices untouched.'],
  ['validation', 'Choose a faction offers Cinderwatch, Tidekeepers and Starling Court.'],
];
const rush: Step[] = [
  ['validation', 'The Wickwild title offers a Spark Rush button alongside Play solo and Combo School.'],
  ['instruction', 'Choose Spark Rush. Leave voice, share and sign-in controls untouched.'],
  ['validation', 'The 45-second timer is ready. Five element buttons fit across the screen, with the first element to cast highlighted.'],
  ['instruction', 'Read the two elements in the prompt. Tap the highlighted first element to start the timer, then immediately tap the second element when it lights up after the first hit. If the spark fades, retry the pair. Stop as soon as you score.'],
  ['validation', 'The Spark Rush score is greater than zero and Exit is visible.'],
  ['instruction', 'Tap Exit.'],
  ['validation', 'The Wickwild title offers Spark Rush again.'],
];

// Revyl retains the build URL. Accept a public host, without login or query details.
function gameUrl(value: string) {
  const url = URL.parse(value);
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash
    || !/\.[a-z]{2,}$/i.test(url.hostname) || /\.(localhost|local|internal)$/i.test(url.hostname)) {
    throw new Error('Use a public HTTPS game URL without credentials, query parameters or fragments.');
  }
  return url.href;
}

export async function verifyPlay(args: string[]) {
  const { values } = parseArgs({ args, options: { run: { type: 'boolean' }, game: { type: 'string' }, rush: { type: 'boolean' } } });
  if (values.rush && values.game !== undefined) throw new Error('Choose either --rush or --game.');
  const desktop = { width: 1440, height: 960 };
  const { url, steps, viewport } = values.rush
    ? { url: PREVIEW_URL, steps: rush, viewport: { width: 390, height: 844 } }
    : values.game === undefined
      ? { url: trailer, steps: film, viewport: desktop }
      : { url: gameUrl(values.game), steps: practice, viewport: desktop };
  if (!values.run) {
    return [
      `Offline preview for ${url} at ${viewport.width}×${viewport.height}`,
      ...steps.map(([kind, text]) => (kind === 'validation' ? 'Check · ' : 'Do · ') + text),
      'Add --run to open one potentially billable Revyl session. Choose --game HTTPS_URL for solo practice or --rush for Spark Rush.',
    ].join('\n');
  }

  const { open } = await import('@revyl/verify');
  const session = await open({ platform: 'web', app: { url }, viewport }, { profile: 'none' });
  try {
    for (const [kind, text] of steps) {
      const verdict = await session[kind](text, { timeout: 60_000 });
      if (!verdict.passed) throw new Error('Revyl failed this step · ' + text);
    }
  } finally {
    await session.close();
  }
  return 'Revyl checks passed for ' + url;
}

if (import.meta.main) {
  try { console.log(await verifyPlay(process.argv.slice(2))); }
  catch (error) {
    console.error(error instanceof Error ? error.message : 'Revyl check failed.');
    process.exitCode = 1;
  }
}
