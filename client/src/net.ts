import type { Cmd } from '../../shared/physics.ts';
import type { ComboSchool, SchoolControls } from './school.ts';
import { encodeInput, SnapView, Writer, type ClientMsg, type ServerMsg } from '../../shared/protocol.ts';
import { realmSeed, WorldGen } from '../../shared/world.ts';
import { CLEAN, conditionsFrom, delayer, isClean } from './netsim.ts';

// Everything that knows it is talking over a WebSocket lives in this file. The
// game sees a Link and LinkEvents, so the server can move, or the transport can
// change, without the rest of the client noticing.

export interface Link {
  send(m: ClientMsg): void;
  /**
   * Movement commands cmds[from..to), numbered in a row. `clock` is our own clock
   * when the last was sampled, `view` the server time we were drawing others at.
   */
  input(cmds: readonly Cmd[], from: number, to: number, clock: number, view: number): void;
  /** True while earlier messages have still not left this machine: hold new commands and send them together. */
  busy(): boolean;
  close(): void;
}

export interface LinkEvents {
  open(): void;
  message(m: ServerMsg): void;
  /** The world as of the latest snapshot. `at` is when it reached us, on performance.now(). */
  snapshot(s: SnapView, at: number): void;
  closed(): void;
}

const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
/** Where the world server lives. Unset in production means practice mode only. */
export const SERVER: string | null = import.meta.env.MODE === 'solo' ? null : import.meta.env.VITE_SERVER_URL || (local ? 'ws://localhost:8787' : null);

export const realmName = () => {
  const r = (new URLSearchParams(location.search).get('realm') ?? 'main').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 24);
  return r || 'main';
};

/** Development only: ?lag=120&jitter=30&loss=2 makes a local connection behave like a poor one. */
export const shaping = import.meta.env.DEV ? conditionsFrom(location.search) : CLEAN;
const now = (f: () => void) => f();

/** Bytes of game traffic since the page loaded, for the connection readout. */
export const traffic = { down: 0, up: 0 };

/** No word from the server for this long means the connection is dead, whatever the socket says. */
const SILENCE_MS = 6000;
const out = new Writer(256);

export function connect(realm: string, ev: LinkEvents): Link {
  const up = isClean(shaping) ? now : delayer(shaping);
  const down = isClean(shaping) ? now : delayer(shaping);
  const ws = new WebSocket(`${SERVER!.replace(/^http/, 'ws').replace(/\/$/, '')}/ws?realm=${realm}`);
  ws.binaryType = 'arraybuffer';
  const view = new SnapView();
  let done = false;
  let heard = performance.now();
  const finish = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    clearInterval(watch);
    ev.closed();
  };
  const timer = setTimeout(() => {
    if (ws.readyState === WebSocket.CONNECTING) ws.close();
    if (ws.readyState !== WebSocket.OPEN) finish();
  }, 8000);
  // A dropped Wi-Fi link can leave a socket "open" for minutes. Snapshots come 30 times
  // a second, so silence is the quicker sign.
  const watch = setInterval(() => {
    if (ws.readyState !== WebSocket.OPEN || performance.now() - heard < SILENCE_MS) return;
    ws.close();
    finish();
  }, 1000);
  ws.onopen = () => {
    heard = performance.now();
    ev.open();
  };
  ws.onmessage = (e) => {
    heard = performance.now();
    const d = e.data;
    if (typeof d === 'string') {
      traffic.down += d.length;
      down(() => done || ev.message(JSON.parse(d)));
    } else {
      traffic.down += d.byteLength;
      // Snapshots build on one another, so they must be read in the order they were sent.
      down(() => done || (view.read(new Uint8Array(d)) && ev.snapshot(view, performance.now())));
    }
  };
  ws.onclose = finish;
  ws.onerror = finish;
  const post = (d: string | Uint8Array<ArrayBuffer>) => {
    traffic.up += d.length;
    up(() => ws.readyState === WebSocket.OPEN && ws.send(d));
  };
  return {
    send: (m) => post(JSON.stringify(m)),
    input: (cmds, from, to, clock, at) => post(encodeInput(out, cmds, from, to, clock, at)),
    busy: () => ws.bufferedAmount > 1024,
    close: () => {
      done = true;
      clearTimeout(timer);
      clearInterval(watch);
      ws.close();
    },
  };
}

/** The same simulation the server runs, hosted in this tab. Nothing is saved. */
export async function practice(ev: LinkEvents, controls?: SchoolControls): Promise<Link> {
  const course = controls ? await import('./school.ts') : null;
  let lesson: ComboSchool | undefined;
  const [{ Sim }, { MemoryStore }] = await Promise.all([import('../../server/sim.ts'), import('../../server/store.ts')]);
  const sim = new Sim(new WorldGen(realmSeed(realmName())), new MemoryStore(), 'practice');
  const view = new SnapView();
  let open = true;
  const session = sim.connect({
    // Same bytes and same reader as the real thing, so practice exercises the wire format too.
    send: (d) => queueMicrotask(() => {
      if (!open) return;
      if (typeof d === 'string') {
        const message: ServerMsg = JSON.parse(d);
        if (message.t === 'welcome' && course && controls && session.player)
          lesson = new course.ComboSchool(sim, session.player, controls);
        if (message.t === 'e' && lesson)
          for (const event of message.e) if (event[0] === 'r') lesson.reaction(event[1], event[2]);
        ev.message(message);
      }
      else if (view.read(d)) ev.snapshot(view, performance.now());
    }),
    close: () => {},
  });
  let last = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (dt > 0) sim.tick(dt);
    lesson?.update();
  }, 1000 / 30);
  // A real task, not a microtask: the caller must hold the link before it says
  // hello, and microtasks queued here run before its await resumes.
  const opening = setTimeout(() => ev.open(), 0);
  return {
    send: (m) => void sim.message(session, JSON.stringify(m)),
    input: (cmds, from, to, clock, at) => sim.binary(session, encodeInput(out, cmds, from, to, clock, at)),
    busy: () => false,
    close: () => {
      open = false;
      lesson?.close();
      clearTimeout(opening);
      clearInterval(timer);
      sim.disconnect(session);
    },
  };
}
