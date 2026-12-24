import type { ClientMsg, ServerMsg } from '../../shared/protocol.ts';
import { realmSeed, WorldGen } from '../../shared/world.ts';
import { CLEAN, conditionsFrom, delayer, isClean } from './netsim.ts';

export interface Link {
  send(m: ClientMsg): void;
  close(): void;
}

export interface LinkEvents {
  open(): void;
  message(m: ServerMsg): void;
  /** clean is true when the server told us to go away for good */
  closed(): void;
}

const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
/** Where the world server lives. Unset in production means practice mode only. */
export const SERVER: string | null = import.meta.env.VITE_SERVER_URL || (local ? 'ws://localhost:8787' : null);

export const realmName = () => {
  const r = (new URLSearchParams(location.search).get('realm') ?? 'main').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 24);
  return r || 'main';
};

/** Development only: ?lag=120&jitter=30&loss=2 makes a local connection behave like a poor one. */
export const shaping = import.meta.env.DEV ? conditionsFrom(location.search) : CLEAN;
const now = (f: () => void) => f();

export function connect(realm: string, ev: LinkEvents): Link {
  const up = isClean(shaping) ? now : delayer(shaping);
  const down = isClean(shaping) ? now : delayer(shaping);
  const ws = new WebSocket(`${SERVER!.replace(/^http/, 'ws').replace(/\/$/, '')}/ws?realm=${realm}`);
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    ev.closed();
  };
  const timer = setTimeout(() => {
    if (ws.readyState === WebSocket.CONNECTING) ws.close();
    if (ws.readyState !== WebSocket.OPEN) finish();
  }, 8000);
  ws.onopen = () => ev.open();
  ws.onmessage = (e) => down(() => ev.message(JSON.parse(e.data)));
  ws.onclose = finish;
  ws.onerror = finish;
  return {
    send: (m) => up(() => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(m))),
    close: () => {
      done = true;
      clearTimeout(timer);
      ws.close();
    },
  };
}

/** The same simulation the server runs, hosted in this tab. Nothing is saved. */
export async function practice(ev: LinkEvents): Promise<Link> {
  const [{ Sim }, { MemoryStore }] = await Promise.all([import('../../server/sim.ts'), import('../../server/store.ts')]);
  const sim = new Sim(new WorldGen(realmSeed(realmName())), new MemoryStore(), 'practice');
  const session = sim.connect({ send: (d) => queueMicrotask(() => ev.message(JSON.parse(d))), close: () => {} });
  let last = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (dt > 0) sim.tick(dt);
  }, 1000 / 30);
  // A real task, not a microtask: the caller must hold the link before it says
  // hello, and microtasks queued here run before its await resumes.
  const opening = setTimeout(() => ev.open(), 0);
  return {
    send: (m) => void sim.message(session, JSON.stringify(m)),
    close: () => {
      clearTimeout(opening);
      clearInterval(timer);
      sim.disconnect(session);
    },
  };
}
