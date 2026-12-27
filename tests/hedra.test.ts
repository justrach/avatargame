import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { hearthVideo } from '../scripts/hedra.ts';

const api = 'https://api.hedra.com/v3';
const url = 'https://media.example.com/wick.mp4?signature=test';
const output = { status: 'COMPLETED', url, content_type: 'video/mp4' };
const result = { status: 'COMPLETED', model: 'veo-3', outputs: [output] };
const video = '0000ftypisom0000moov0000mdat';
const request = vi.fn<typeof fetch>();
let directory: string;
let target: URL;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'hearth-'));
  target = pathToFileURL(join(directory, 'hearth.mp4'));
  vi.stubEnv('HEDRA_API_KEY', 'fake-key');
  vi.stubGlobal('fetch', request.mockReset());
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(directory, { recursive: true });
});

test('dry run, invalid arguments and missing credentials never contact Hedra', async () => {
  await hearthVideo([], target);
  expect(console.log).toHaveBeenCalledWith(expect.stringContaining('"generate_audio":false'));
  await expect(hearthVideo(['--generate', '--estimate'], target)).rejects.toThrow('Use no arguments');
  await expect(hearthVideo(['--resume', '../models'], target)).rejects.toThrow('Use no arguments');
  vi.stubEnv('HEDRA_API_KEY', '');
  await expect(hearthVideo(['--generate'], target)).rejects.toThrow('HEDRA_API_KEY');
  expect(request).not.toHaveBeenCalled();
});

test('estimate quotes the same silent clip as generation, and only the API gets credentials', async () => {
  request.mockResolvedValueOnce(Response.json({ cost: 1, currency: 'USD' }))
    .mockResolvedValueOnce(Response.json({ job_id: 'job_001' }, { status: 202 }))
    .mockResolvedValueOnce(Response.json({ status: 'COMPLETED' }))
    .mockResolvedValueOnce(Response.json(result))
    .mockResolvedValueOnce(new Response(video));
  await hearthVideo(['--estimate'], target);
  expect(request).toHaveBeenCalledTimes(1);
  expect(console.log).toHaveBeenCalledWith('Estimated cost 1 USD');
  await hearthVideo(['--generate'], target);
  const calls = request.mock.calls;
  expect(calls.map(([path]) => path)).toEqual([
    api + '/models/veo-3/estimate', api + '/models/veo-3', api + '/jobs/job_001/status', api + '/jobs/job_001', url,
  ]);
  expect(calls[0][1]?.body).toEqual(calls[1][1]?.body);
  expect(JSON.parse(String(calls[1][1]?.body)).input).toEqual({
    prompt: expect.any(String), aspect_ratio: '16:9', duration_ms: 4000, resolution: '720p', quality: 'fast', generate_audio: false,
  });
  expect(calls[1][1]?.headers).toMatchObject({ Authorization: 'Key fake-key' });
  expect(calls[4][1]?.headers).toBeUndefined();
  expect(readFileSync(target, 'utf8')).toBe(video);
});

test('an existing clip prevents spending or replacement, and submission errors are never retried', async () => {
  request.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await expect(hearthVideo(['--generate'], target)).rejects.toThrow('503');
  writeFileSync(target, 'keep');
  await expect(hearthVideo(['--generate'], target)).rejects.toThrow('existing');
  await expect(hearthVideo(['--resume', 'job_001'], target)).rejects.toThrow('existing');
  expect(readFileSync(target, 'utf8')).toBe('keep');
  expect(request).toHaveBeenCalledTimes(1);
});

test('resume rejects expired assets and invalid video bytes without submitting a new job', async () => {
  request.mockResolvedValueOnce(Response.json({ status: 'COMPLETED' }))
    .mockResolvedValueOnce(Response.json({ ...result, outputs: [{ ...output, status: 'EXPIRED' }] }))
    .mockResolvedValueOnce(Response.json({ status: 'COMPLETED' }))
    .mockResolvedValueOnce(Response.json(result))
    .mockResolvedValueOnce(new Response('Oops'));
  await expect(hearthVideo(['--resume', 'job_001'], target)).rejects.toThrow('no downloadable');
  await expect(hearthVideo(['--resume', 'job_001'], target)).rejects.toThrow('Expected an MP4');
  expect(request.mock.calls.every(([, options]) => options?.method !== 'POST')).toBe(true);
});
