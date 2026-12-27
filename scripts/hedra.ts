// Offline by default. Only --generate submits a billable job.
// https://www.hedra.com/docs/pages/developer/v3/generate-video
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

const api = 'https://api.hedra.com/v3';
const model = 'veo-3';
const clip = new URL('../client/src/hearth.mp4', import.meta.url);
const body = JSON.stringify({
  input: {
    prompt: [
      'A single cinematic tracking shot in a handcrafted low-poly miniature fantasy meadow at dusk.',
      'Track backwards at grass height, facing a tiny wanderer. A glowing cuboid paper lantern for a head,',
      'no human face, a wide red conical hat, a rust cloak embroidered with little golden diamonds.',
      'They run through a golden hoop trimmed with hanging lamps, scattering gold fireflies.',
      'A great tree with a golden canopy full of warm lanterns rises beyond the hoop against distant blue hills.',
      'Keep the silhouette centered and clear. No text, logos, UI or cuts.',
    ].join(' '),
    aspect_ratio: '16:9', resolution: '720p', duration_ms: 4000, quality: 'fast', generate_audio: false,
  },
});

type Result = {
  job_id?: string;
  status?: string;
  model?: string;
  cost?: number;
  currency?: string;
  outputs?: { status: string; content_type: string | null; url: string | null }[];
};

async function request(path: string, submit = false): Promise<Result> {
  const key = process.env.HEDRA_API_KEY;
  if (!key) throw new Error('Set HEDRA_API_KEY for this command.');
  const response = await fetch(api + path, {
    method: submit ? 'POST' : 'GET',
    headers: { Authorization: 'Key ' + key, 'Content-Type': 'application/json' },
    body: submit ? body : undefined,
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error('Hedra returned HTTP ' + response.status);
  return response.json();
}

async function download(id: string, target: URL) {
  const path = '/jobs/' + id;
  const deadline = Date.now() + 600_000;
  for (;;) {
    if (Date.now() >= deadline) throw new Error('Polling timed out. Resume this job with --resume ' + id);
    const { status } = await request(path + '/status');
    if (status === 'COMPLETED') break;
    if (status !== 'IN_QUEUE' && status !== 'IN_PROGRESS') throw new Error('Check the status of Hedra job ' + id);
    await sleep(5000);
  }
  const result = await request(path);
  const output = result.outputs?.[0];
  if (result.status !== 'COMPLETED' || result.model !== model || output?.status !== 'COMPLETED'
      || output.content_type !== 'video/mp4' || !output.url?.startsWith('https://')) {
    throw new Error('This job has no downloadable Veo 3 MP4.');
  }
  // Fetch the signed media URL separately so it never receives the API key.
  const response = await fetch(output.url, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error('Video download failed with HTTP ' + response.status);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.toString('ascii', 4, 8) !== 'ftyp' || !bytes.includes('moov') || !bytes.includes('mdat')) {
    throw new Error('Expected an MP4 video.');
  }
  await writeFile(target, bytes, { flag: 'wx' });
  console.log('Saved ' + target.pathname);
}

export async function hearthVideo(args: string[], target = clip) {
  const [action, resume] = args;
  if (!args.length) {
    console.log('Hedra dry run. No requests sent. Model ' + model);
    console.log(body);
    return;
  }
  if (args.length === 1 && action === '--estimate') {
    const { cost, currency } = await request('/models/' + model + '/estimate', true);
    if (typeof cost !== 'number' || !currency) throw new Error('Hedra returned no estimate.');
    console.log('Estimated cost ' + cost + ' ' + currency);
    return;
  }
  const validId = (id?: string): id is string => !!id && /^[a-zA-Z0-9_-]+$/.test(id);
  const generate = args.length === 1 && action === '--generate';
  if (!generate && !(args.length === 2 && action === '--resume' && validId(resume))) {
    throw new Error('Use no arguments, --estimate, --generate or --resume <job-id>.');
  }
  if (existsSync(target)) throw new Error('Move the existing hearth.mp4 before generating or downloading another.');
  const id = generate ? (await request('/models/' + model, true)).job_id : resume;
  if (!validId(id)) throw new Error('Missing job ID. Check the Hedra console before submitting again.');
  console.log('Hedra job ' + id + '. To resume use --resume ' + id);
  await download(id, target);
}

if (import.meta.main) {
  hearthVideo(process.argv.slice(2)).catch((error: Error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
