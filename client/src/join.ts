import type { ClientMsg, ServerMsg } from '../../shared/protocol.ts';
import type { Pass } from './account.ts';
import type { Link, LinkEvents } from './net.ts';

interface JoinEvents {
  message(message: ServerMsg, pass: Pass | null): void;
  snapshot: LinkEvents['snapshot'];
  closed(reason: 'account' | 'transport'): void;
}

/** Return a closable link immediately, even while practice is still loading.
 * A late ticket, download or socket event belongs only to its own attempt. */
export function joinWorld(
  hello: Extract<ClientMsg, { t: 'hello' }>,
  ticket: Promise<Pass | null> | null,
  dial: (events: LinkEvents) => Link | Promise<Link>,
  events: JoinEvents,
): Link {
  let peer: Link | null = null;
  let closed = false;
  let started = false;
  let pass: Pass | null = null;
  const close = () => {
    if (closed) return;
    closed = true;
    peer?.close();
    peer = null;
  };
  const end = (reason: 'account' | 'transport') => {
    if (closed) return;
    close();
    events.closed(reason);
  };

  // The ticket may fail before the socket opens. Failure must never log in as a guest.
  const result = ticket?.catch(() => false as const) ?? null;
  const ev: LinkEvents = {
    async open() {
      if (started || closed) return;
      started = true;
      await ready;
      const auth = await result;
      if (closed || !peer) return;
      if (auth === false) return end('account');
      pass = auth;
      peer.send(auth ? { ...hello, token: auth.token, ticket: auth.ticket, claim: auth.claim } : hello);
    },
    message: m => { if (!closed) events.message(m, pass); },
    snapshot: (s, at) => { if (!closed) events.snapshot(s, at); },
    closed: () => end('transport'),
  };
  // Install the pending link before dialing, even if the transport fails immediately.
  const ready = Promise.resolve().then(() => closed ? null : dial(ev)).then(next => {
    if (closed) next?.close();
    else peer = next;
  }, () => end('transport'));
  return {
    send: m => peer?.send(m),
    input: (cmds, from, to, clock, view) => peer?.input(cmds, from, to, clock, view),
    busy: () => peer?.busy() ?? true,
    close,
  };
}
