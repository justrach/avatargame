import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { KindServerMsg } from '../shared/kindling.ts';
import type { MapEvents } from '../client/src/kindling/link.ts';

// Run the page's real join and WebSocket handlers with a small stand-in for the canvas UI.
const page = vi.hoisted(() => ({ realm: 'east', submit: (_e: unknown) => {}, message: '' }));
vi.mock('../client/src/net.ts', () => ({ SERVER: 'ws://localhost', realmName: () => page.realm }));
vi.mock('../client/src/sentry.ts', () => ({ initSentry() {} }));
vi.mock('../client/src/audio.ts', () => ({ getVolume: () => 1, setNight() {}, unlock() {} }));
vi.mock('../client/src/kindling/board.ts', () => ({ Board: class { ok = true; palette() {} paint() {} } }));
vi.mock('../client/src/kindling/marks.ts', () => ({ Marks: class { ok = true; } }));
vi.mock('../client/src/kindling/hud.ts', () => ({
  Hud: class {
    show() {} soundIs() {} auto() {} spend() {} element() {} toast() {}
    list() {} setChips() {} playing() {} setBanner() {} setCard() {}
  },
}));
vi.mock('../client/src/dom.ts', () => ({
  css() {}, icon() {}, EL_ICON: [],
  h(tag: string, props: { onsubmit: typeof page.submit; role: string }, text: string) {
    if (tag === 'form') page.submit = props.onsubmit;
    if (props?.role === 'alert') page.message = text;
    return { value: 'Wick', replaceChildren() {}, setAttribute() {}, focus() {} };
  },
}));
vi.mock('../client/src/kindling/link.ts', async importOriginal => ({
  ...await importOriginal<typeof import('../client/src/kindling/link.ts')>(),
  async solo(realm: string, _owner: unknown, ev: MapEvents, watch: boolean) {
    if (watch) ev.message({ ...round(''), realm, you: 0, seats: [] });
    return { close() {} };
  },
}));

const round = (key: string): Extract<KindServerMsg, { t: 'round' }> => ({
  t: 'round', realm: page.realm, round: 1, phase: 'pick', beat: 0, ends: 10, you: 1, key,
  seats: [{ id: 1, name: 'Wick', el: 0, alive: true, bot: false, heart: 10 }],
  rings: [], truces: [], art: 0, auto: true,
});

const sockets: Socket[] = [];
class Socket {
  static OPEN = 1;
  readyState = 1;
  url: string;
  constructor(url: string) { this.url = url; sockets.push(this); }
  send = vi.fn();
  close() { this.readyState = 3; }
  onopen() {}
  onclose(_e: { code: number }) {}
  onmessage(_e: { data: string }) {}
  hear(m: KindServerMsg) { this.onmessage({ data: JSON.stringify(m) }); }
}
const open = () => {
  const ws = sockets.at(-1)!;
  ws.onopen();
  return { ws, room: new URL(ws.url).searchParams.get('realm'), key: JSON.parse(ws.send.mock.calls[0][0]).key };
};
async function join(realm = 'east') {
  vi.resetModules();
  vi.clearAllTimers();
  page.realm = realm;
  await import('../client/src/kindling/main.ts');
  page.submit({ preventDefault() {} });
  return open();
}
const token = 'east_room_example_12345';
beforeEach(() => {
  vi.useFakeTimers();
  sockets.length = 0;
  const session = new Map<string, string>();
  const title = { hidden: false, replaceChildren() {} };
  const globals = {
    window: {}, matchMedia: () => ({ matches: true }), addEventListener() {}, requestAnimationFrame() {},
    document: { getElementById: (id: string) => id === 'title' ? title : { addEventListener() {} } },
    innerWidth: 800, innerHeight: 600, devicePixelRatio: 1, WebSocket: Socket,
    localStorage: { getItem: () => null, setItem() {} },
    sessionStorage: { getItem: (k: string) => session.get(k), setItem: (k: string, v: string) => session.set(k, v) },
  };
  for (const [k, v] of Object.entries(globals)) vi.stubGlobal(k, v);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

test('a reload restores the online room through the title preview and keeps realms separate', async () => {
  const first = await join();
  first.ws.hear({ t: 'full' });
  const overflow = open();
  expect(overflow.room).toBe('east-2');
  overflow.ws.hear(round(token));
  expect((await join('west')).key).toBeUndefined();
  const back = await join();
  expect(back).toMatchObject({ key: token, room: 'east-2' });
  back.ws.hear({ t: 'full' });
  for (let i = 3; i <= 9; i++) {
    const next = open();
    expect(next).toMatchObject({ room: 'east-' + i, key: undefined });
    next.ws.hear({ t: 'full' });
  }
  expect(open()).toMatchObject({ room: 'east', key: undefined });
});

test.each([4001, 4002])('terminal close %i goes back to the title without fighting the other tab', async code => {
  const { ws } = await join();
  ws.hear(round(token));
  ws.onclose({ code });
  vi.advanceTimersByTime(15_000);
  expect(sockets).toHaveLength(1);
  expect(page.message).toMatch(code === 4001 ? /another tab/ : /IP address/);
});

test('a dropped connection still recovers the same seat with storage disabled', async () => {
  const blocked = () => { throw Error('storage unavailable'); };
  vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked });
  vi.stubGlobal('sessionStorage', { getItem: blocked, setItem: blocked });
  const { ws } = await join();
  ws.hear(round(token));
  ws.onclose({ code: 1006 });
  vi.advanceTimersByTime(500);
  expect(sockets).toHaveLength(2);
  expect(open()).toMatchObject({ room: 'east', key: token });
});
