import { expect, test, vi } from 'vitest';
import type { ServerMsg } from '../shared/protocol.ts';
import { PROTOCOL } from '../shared/protocol.ts';

vi.stubGlobal('location', { hostname: 'example.com', search: '?realm=quiet' });
const { practice } = await import('../client/src/net.ts');

test('practice mode answers a hello sent as soon as it opens', async () => {
  const got: ServerMsg[] = [];
  let snaps = 0;
  let link: Awaited<ReturnType<typeof practice>> | null = null;
  // Same shape as start() in main.ts: hello goes through a link that is only
  // assigned once the await resolves.
  link = await practice({
    open: () => link?.send({ t: 'hello', v: PROTOCOL, name: 'Moth', el: 0, look: { c: 0, h: 0 } }),
    message: (m) => void got.push(m),
    snapshot: () => void snaps++,
    closed: () => {},
  });
  await vi.waitFor(() => expect(got.some((m) => m.t === 'welcome')).toBe(true));
  await vi.waitFor(() => expect(snaps).toBeGreaterThan(0));
  link.close();
  const n = got.length + snaps;
  await new Promise((r) => setTimeout(r, 150));
  expect(got.length + snaps).toBe(n);
});
