import { afterEach, expect, test, vi } from 'vitest';
import type { Connect, MinimalPluginContextWithoutEnvironment, ViteDevServer } from 'vite';
import { voicePlugin } from '../scripts/voice-plugin.ts';

function configure(provider = 'assemblyai', key = 'test-only') {
  vi.stubEnv('VITE_VOICE_PROVIDER', provider);
  vi.stubEnv('ASSEMBLYAI_API_KEY', key);
  const upstream = vi.fn(async () => Response.json({ token: 'temporary', extra: 'ignored' }));
  vi.stubGlobal('fetch', upstream);
  const use = vi.fn<(handler: Connect.NextHandleFunction) => void>();
  const plugin = voicePlugin();
  expect(plugin.apply).toBe('serve');
  expect(plugin.configurePreviewServer).toBeUndefined();
  if (typeof plugin.configureServer !== 'function') throw new Error('Missing dev middleware');
  plugin.configureServer.call({} as MinimalPluginContextWithoutEnvironment, { middlewares: { use } } as unknown as ViteDevServer);
  async function send(options: { origin?: string; host?: string; method?: string; address?: string; flag?: string; url?: string } = {}) {
    const req = {
      method: options.method ?? 'POST', url: options.url ?? '/api/voice-token',
      headers: { origin: options.origin ?? 'http://localhost:5173', host: options.host ?? 'localhost:5173', 'x-wickwild-voice': options.flag ?? '1' },
      socket: { remoteAddress: options.address ?? '127.0.0.1', localPort: 5173 },
    };
    const res = { setHeader: vi.fn(), writeHead: vi.fn().mockReturnThis(), end: vi.fn() };
    const next = vi.fn();
    const handle = use.mock.calls[0][0];
    await handle(req as unknown as Connect.IncomingMessage, res as unknown as Parameters<typeof handle>[1], next);
    if (!next.mock.calls.length) expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
    return { status: res.writeHead.mock.calls[0]?.[0], body: res.end.mock.calls[0]?.[0], next };
  }
  return { upstream, send, use };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test('only a configured dev server adds the route, without capturing other paths', async () => {
  expect(configure('browser').use).not.toHaveBeenCalled();
  expect(configure('assemblyai', '').use).not.toHaveBeenCalled();
  const { send, upstream } = configure();
  expect((await send({ url: '/kindling/' })).next).toHaveBeenCalledOnce();
  expect(upstream).not.toHaveBeenCalled();
});

test('only explicit same-origin loopback posts can request a token', async () => {
  const { send, upstream } = configure();
  expect((await send({ method: 'GET' })).status).toBe(405);
  for (const args of [
    { address: '192.0.2.1' }, { origin: 'http://localhost:1234' }, { flag: '' },
    { origin: 'http://example.com:5173', host: 'example.com:5173' },
  ]) expect((await send(args)).status).toBe(403);
  expect(upstream).not.toHaveBeenCalled();
  expect(await send()).toMatchObject({ status: 200, body: '{"token":"temporary"}' });
  expect(upstream).toHaveBeenCalledWith('https://token.assemblyai.com/v1/token', expect.objectContaining({
    method: 'POST', redirect: 'error', headers: expect.objectContaining({ Authorization: 'test-only' }),
    body: JSON.stringify({ product: 'streaming', expires_in_seconds: 10, max_session_duration_seconds: 60 }),
  }));
});

test('provider failures stay private and the rate limit recovers after a minute', async () => {
  vi.useFakeTimers();
  const { send, upstream } = configure();
  upstream.mockRejectedValueOnce(new Error('diagnostics')).mockResolvedValueOnce(Response.json({ token: null }));
  expect(await send()).toMatchObject({ status: 502, body: undefined });
  expect(await send()).toMatchObject({ status: 502, body: undefined });
  for (let i = 0; i < 10; i++) expect((await send()).status).toBe(200);
  expect((await send()).status).toBe(429);
  expect(upstream).toHaveBeenCalledTimes(12);
  vi.advanceTimersByTime(60_000);
  expect((await send()).status).toBe(200);
});
