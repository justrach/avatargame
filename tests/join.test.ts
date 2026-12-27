import { expect, test, vi } from 'vitest';
import { joinWorld } from '../client/src/join.ts';
import type { Pass } from '../client/src/account.ts';
import type { Link, LinkEvents } from '../client/src/net.ts';
import { PROTOCOL, SnapView } from '../shared/protocol.ts';

const hello = { t: 'hello', v: PROTOCOL, name: 'Moth', el: 0, look: { c: 0, h: 0 } } as const;
const peer = () => ({ send: vi.fn(), input: vi.fn(), busy: () => false, close: vi.fn() });
const handlers = () => ({ message: vi.fn(), snapshot: vi.fn(), closed: vi.fn() });

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

test.each(['success', 'failure'])('switching to practice isolates a late online ticket %s', async status => {
  const ticket = deferred<Pass>();
  const online = peer();
  const practice = peer();
  const events = handlers();
  let old!: LinkEvents;
  let now!: LinkEvents;
  const initial = joinWorld({ ...hello, token: 'guest' }, ticket.promise, ev => (old = ev, online), events);
  await Promise.resolve();
  const pending = old.open();
  initial.close();
  const current = joinWorld(hello, null, ev => (now = ev, practice), events);
  await Promise.resolve();
  await now.open();
  if (status === 'success') ticket.resolve({ ticket: 'late' });
  else ticket.reject(new Error('Account failed'));
  await pending;
  old.closed();
  old.message({ t: 'pong', c: 4 });
  old.snapshot(new SnapView(), 2);
  expect(events.message).not.toHaveBeenCalled();
  expect(events.snapshot).not.toHaveBeenCalled();
  expect(events.closed).not.toHaveBeenCalled();
  expect(online.send).not.toHaveBeenCalled();
  expect(online.close).toHaveBeenCalledOnce();
  expect(practice.send.mock.calls).toEqual([[hello]]);
  expect(practice.close).not.toHaveBeenCalled();
  current.close();
});

test('a cancelled practice load closes its simulation even if it resolves late', async () => {
  const pending = deferred<Link>();
  const simulation = peer();
  const events = handlers();
  const link = joinWorld(hello, null, () => pending.promise, events);
  await Promise.resolve();
  link.close();
  pending.resolve(simulation);
  await vi.waitFor(() => expect(simulation.close).toHaveBeenCalledOnce());
  expect(events.closed).not.toHaveBeenCalled();
});

test('a real practice world can open through a pending link and stop cleanly', async () => {
  vi.stubGlobal('location', { hostname: 'example.com', search: '?realm=practice-test' });
  try {
    const { practice } = await import('../client/src/net.ts');
    const events = handlers();
    const link = joinWorld(hello, null, practice, events);
    try {
      await vi.waitFor(() => expect(events.message).toHaveBeenCalledWith(expect.objectContaining({ t: 'welcome' }), null));
      await vi.waitFor(() => expect(events.snapshot).toHaveBeenCalled());
      expect(events.closed).not.toHaveBeenCalled();
    } finally {
      link.close();
    }
  } finally {
    vi.unstubAllGlobals();
  }
});

test('a socket closing before a ticket arrives suppresses its hello and late errors', async () => {
  const pending = deferred<Pass>();
  const socket = peer();
  const events = handlers();
  let remote!: LinkEvents;
  const link = joinWorld(hello, pending.promise, ev => (remote = ev, socket), events);
  await Promise.resolve();
  const opening = remote.open();
  remote.closed();
  pending.reject(new Error('Offline'));
  await opening;
  link.close();
  expect(events.closed.mock.calls).toEqual([['transport']]);
  expect(socket.send).not.toHaveBeenCalled();
  expect(socket.close).toHaveBeenCalledOnce();
});

test('only the current pass can join and a guest token is withheld without a claim', async () => {
  const pass = { ticket: 'current' };
  const socket = peer();
  const events = handlers();
  let remote!: LinkEvents;
  const link = joinWorld({ ...hello, token: 'guest' }, Promise.resolve(pass), ev => (remote = ev, socket), events);
  await Promise.resolve();
  await remote.open();
  await remote.open();
  expect(socket.send.mock.calls).toEqual([[{ ...hello, ticket: pass.ticket }]]);
  const msg = { t: 'pong', c: 4 } as const;
  remote.message(msg);
  expect(events.message).toHaveBeenCalledWith(msg, pass);
  link.close();
});

test('an active account failure never falls back to a guest', async () => {
  const socket = peer();
  const events = handlers();
  let remote!: LinkEvents;
  joinWorld({ ...hello, token: 'guest' }, Promise.reject(new Error('No ticket')), ev => (remote = ev, socket), events);
  await Promise.resolve();
  await remote.open();
  expect(socket.send).not.toHaveBeenCalled();
  expect(socket.close).toHaveBeenCalledOnce();
  expect(events.closed.mock.calls).toEqual([['account']]);
});
