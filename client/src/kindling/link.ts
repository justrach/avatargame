import { BEATS, readBeat, readFull, type BeatFrame, type KindClientMsg, type KindServerMsg } from '../../../shared/kindling.ts';
import { SERVER } from '../net.ts';

// How the map page talks to a room, whether that is a server or this very tab.

export interface MapLink {
  send(m: KindClientMsg): void;
  close(): void;
}
export interface MapEvents {
  /** False once the page has moved on to another link. From then on this one must not touch anything, the board included. */
  live(): boolean;
  open(): void;
  message(m: KindServerMsg): void;
  /** `owner` has been filled in with the whole board */
  full(): void;
  beat(f: BeatFrame): void;
  /** A message means the room declined the connection and retrying would repeat it. */
  closed(message?: string): void;
}

function frames(owner: Uint8Array, ev: MapEvents) {
  return (d: Uint8Array) => {
    if (!ev.live()) return;
    const f = readBeat(d);
    if (f) return ev.beat(f);
    if (readFull(d, owner)) ev.full();
  };
}

/** Ten frames a second arrive in good times, so this much silence means the line is dead. */
const SILENCE_MS = 5000;

export function online(room: string, owner: Uint8Array, ev: MapEvents): MapLink {
  const ws = new WebSocket(`${SERVER!.replace(/^http/, 'ws').replace(/\/$/, '')}/kindling?realm=${room}`);
  ws.binaryType = 'arraybuffer';
  const read = frames(owner, ev);
  let done = false;
  let heard = performance.now();
  const finish = (code?: number) => {
    if (done) return;
    done = true;
    clearInterval(watch);
    ws.close();
    if (!ev.live()) return;
    if (code === 4001) return ev.closed('You continued this round in another tab.');
    if (code === 4002) return ev.closed('Only one player per IP address can play at a time.');
    ev.closed();
  };
  const watch = setInterval(() => {
    if (performance.now() - heard > SILENCE_MS) finish();
    else if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ t: 'ping', n: Math.round(performance.now()) }));
  }, 2000);
  ws.onopen = () => {
    heard = performance.now();
    if (!done && ev.live()) ev.open();
  };
  ws.onmessage = (e) => {
    if (done || !ev.live()) return;
    heard = performance.now();
    if (typeof e.data === 'string') ev.message(JSON.parse(e.data));
    else read(new Uint8Array(e.data));
  };
  ws.onclose = (e) => finish(e.code);
  ws.onerror = () => finish();
  return {
    send: (m) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(m)),
    close: () => {
      done = true;
      clearInterval(watch);
      ws.close();
    },
  };
}

/** The same rules the server runs, in this tab, against bots. With `watch`, nobody plays: it is the picture behind the title. */
export async function solo(realm: string, owner: Uint8Array, ev: MapEvents, watch = false): Promise<MapLink> {
  const { Kindling } = await import('../../../server/kindling.ts');
  const room = new Kindling(realm, Math.floor(Date.now() / 1000));
  const read = frames(owner, ev);
  let open = true;
  // Dev only: the room itself, to jump to any moment of a round from the console.
  if (import.meta.env.DEV && !watch) Object.assign(window, { __room: room });
  if (watch) {
    // Skip to where it gets interesting, a little at a time so the page stays responsive.
    for (let i = 0; i < 1300 && room.phase !== 'over' && ev.live(); i++) {
      room.step();
      if (i % 40 === 39) await new Promise((r) => setTimeout(r, 0));
    }
  }
  const guest = room.connect({
    send: (d) => queueMicrotask(() => {
      if (!open || !ev.live()) return;
      if (typeof d === 'string') ev.message(JSON.parse(d));
      else read(d);
    }),
    close: () => {},
  });
  let due = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    // A hidden tab's timers are throttled. Catch up a little, but do not race through a missed minute.
    if (now - due > 1000) due = now - 1000;
    for (; due <= now; due += 1000 / BEATS) room.step();
  }, 1000 / BEATS / 2);
  if (watch) room.watch(guest);
  else setTimeout(() => open && ev.live() && ev.open(), 0);
  return {
    send: (m) => room.message(guest, JSON.stringify(m)),
    close: () => {
      open = false;
      clearInterval(timer);
      room.disconnect(guest);
    },
  };
}
