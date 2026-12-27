import { beforeEach, expect, test, vi } from 'vitest';
import { verifyPlay } from '../scripts/verify.ts';
import { PREVIEW_URL } from '../shared/rally.ts';

const { open } = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock('@revyl/verify', () => ({ open }));

const game = 'https://preview.example.com/';
const step = () => vi.fn<(text: string) => Promise<{ passed: boolean }>>();
const session = { instruction: step(), validation: step(), close: vi.fn() };
beforeEach(() => {
  vi.resetAllMocks();
  open.mockResolvedValue(session);
  session.instruction.mockResolvedValue({ passed: true });
  session.validation.mockResolvedValue({ passed: true });
});

test('all targets preview offline and reject unsafe or ambiguous arguments before opening', async () => {
  expect(await verifyPlay([])).toContain('Watch 4K');
  expect(await verifyPlay(['--game', game])).toContain('Practise alone');
  const rush = await verifyPlay(['--rush']);
  expect(rush).toContain(PREVIEW_URL);
  expect(rush).toContain('390×844');
  expect(rush).toContain('Spark Rush');
  await expect(verifyPlay(['--run', '--rush', '--game', game])).rejects.toThrow('either --rush or --game');
  for (const target of ['http://example.com', 'https://localhost', 'https://127.0.0.1', 'https://name@example.com', game + '?token=test', game + '#save']) {
    await expect(verifyPlay(['--run', '--game', target])).rejects.toThrow('public HTTPS');
  }
  await expect(verifyPlay(['--run', '--game'])).rejects.toThrow();
  await expect(verifyPlay(['--run', '--unknown'])).rejects.toThrow();
  expect(open).not.toHaveBeenCalled();
});

test('Spark Rush checks a scored reaction and exit in one portrait session on the solo preview', async () => {
  await verifyPlay(['--rush', '--run']);
  expect(open).toHaveBeenCalledOnce();
  expect(open).toHaveBeenCalledWith({
    platform: 'web', app: { url: PREVIEW_URL }, viewport: { width: 390, height: 844 },
  }, { profile: 'none' });
  expect(session.instruction.mock.calls.map(([text]) => text)).toEqual([
    expect.stringContaining('Choose Spark Rush'), expect.stringContaining('second element'), expect.stringContaining('Exit'),
  ]);
  expect(session.validation.mock.calls.map(([text]) => text)).toEqual([
    expect.stringContaining('Spark Rush'), expect.stringContaining('45-second timer'),
    expect.stringContaining('greater than zero'), expect.stringContaining('title'),
  ]);
  expect(session.close).toHaveBeenCalledOnce();
});

test('the film check starts playback and checks time advancement before closing', async () => {
  await verifyPlay(['--run']);
  expect(open).toHaveBeenCalledWith(expect.objectContaining({
    platform: 'web', app: { url: 'https://wickwild-first-light.rachpradhan.workers.dev/' },
  }), { profile: 'none' });
  expect(session.instruction.mock.calls[0][0]).toContain('Play the embedded video');
  expect(session.validation.mock.calls[1][0]).toContain('past zero');
  expect(session.close).toHaveBeenCalledOnce();
});

test('the game check uses only one solo session and checks both panels', async () => {
  await verifyPlay(['--game', game, '--run']);
  expect(open).toHaveBeenCalledOnce();
  expect(open.mock.calls[0][0].app.url).toBe(game);
  expect(session.instruction.mock.calls.map(([text]) => text)).toEqual([
    expect.stringContaining('Click only Practise alone or Play solo'),
    expect.stringContaining('Help'), expect.stringContaining('Factions'),
  ]);
  expect(session.validation.mock.calls.map(([text]) => text)).toEqual([
    expect.stringContaining('Wickwild'), expect.stringContaining('WickScout'),
    expect.stringContaining('Sound effects'), expect.stringContaining('Starling Court'),
  ]);
  expect(session.close).toHaveBeenCalledOnce();
});

test('a failed verdict stops before inputs and still closes the session', async () => {
  session.validation.mockResolvedValueOnce({ passed: false });
  await expect(verifyPlay(['--game', game, '--run'])).rejects.toThrow('Wickwild');
  expect(session.instruction).not.toHaveBeenCalled();
  expect(session.close).toHaveBeenCalledOnce();
});

test('a thrown step error propagates after session cleanup', async () => {
  session.instruction.mockRejectedValueOnce(new Error('Timed out'));
  await expect(verifyPlay(['--run'])).rejects.toThrow('Timed out');
  expect(session.validation).toHaveBeenCalledOnce();
  expect(session.close).toHaveBeenCalledOnce();
});
