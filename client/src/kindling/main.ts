import '@fontsource/londrina-solid/latin-400.css';
import '@fontsource/londrina-solid/latin-900.css';
import '@fontsource/alegreya-sans/latin-500.css';
import '@fontsource/alegreya-sans/latin-700.css';
import '../style.css';
import './kindling.css';
import { ELEMENTS, EMBER, STONE } from '../../../shared/moves.ts';
import {
  ART_FROM_S, ART_S, ARTS, at, BEATS, capOf, CELLS, cellX, cellY, floodAnchored, GOAL, GROUND, growth, KIND_PROTOCOL, LAST_S, N, SEAT_COLORS, SEATS, YOU_COLOR,
  type BeatFrame, type KindClientMsg, type KindServerMsg, type Phase, type PushView, type Ring, type SeatView, type Standing,
} from '../../../shared/kindling.ts';
import { castSound, getVolume, setNight, setVolume, sfx, unlock } from '../audio.ts';
import { css, EL_ICON, h, icon } from '../dom.ts';
import { realmName, SERVER } from '../net.ts';
import { initSentry } from '../sentry.ts';
import { Board } from './board.ts';
import { GOAL_TEXT, Hud, SPENDS, type Chip } from './hud.ts';
import { online, solo, type MapEvents, type MapLink } from './link.ts';
import { Marks, type View } from './marks.ts';

// The Kindling's page: who is playing, what the last word from the room was, and what a tap means.

initSentry('kindling', realmName());
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const boardEl = $<HTMLCanvasElement>('board');
const marksEl = $<HTMLCanvasElement>('marks');
const board = new Board(boardEl);
const marks = new Marks(marksEl);
const touch = matchMedia('(hover: none)').matches;

// ------------------------------------------------------------ what is true

const owner = new Uint8Array(CELLS);
const anchored = new Uint8Array(CELLS);
const stack = new Int32Array(CELLS);
let phase: Phase = 'pick';
let ends = 0;
let beat = 0;
/** when that beat reached us, for counting smoothly between beats */
let beatAt = 0;
let you = 0;
let seats: (SeatView | undefined)[] = [];
let land = new Array<number>(SEATS + 1).fill(0);
let bank = new Array<number>(SEATS + 1).fill(0);
let pushes: PushView[] = [];
let rings: Ring[] = [];
let truces = new Map<string, number>();
let asks = new Map<number, number>();
let artAt = 0;
let auto = true;
let standings: Standing[] | null = null;
let colors = [...SEAT_COLORS];
/** our own glow as shown: follows the room's number, and drops the moment we spend */
let glow = 0;

let link: MapLink | null = null;
let mode: 'title' | 'joining' | 'online' | 'solo' = 'title';
let me = { name: '', el: 0 };
const seatStore = `ww.kind.seat.${realmName()}`;
const ROOMS = 9;
let key: string | undefined;
let room = 0;
let fullRooms = 0;
let retries = 0;
let rtt = NaN;
let netOn = false;
try { netOn = localStorage.getItem('ww.net') === '1'; } catch { /* Storage is optional. */ }

let spend = 1;
let aiming = false;
let picked = 0;
const pointer = { x: 0, y: 0, on: false };

const pair = (a: number, b: number) => `${Math.min(a, b)},${Math.max(a, b)}`;
const truced = (a: number, b: number) => (truces.get(pair(a, b)) ?? 0) > beat;
const seatName = (id: number) => (id === you ? 'you' : seats[id]?.name ?? 'someone');
const secsLeft = () => (ends - beat) / BEATS - Math.min(0.1, (performance.now() - beatAt) / 1000);
const send = (m: KindClientMsg) => link?.send(m);
const beaconsOf = (id: number) => (board.field?.marks ?? []).filter((m) => m.kind === 'beacon' && owner[m.cell] === id).length;
const giftsOf = (id: number) => (board.field?.marks ?? []).reduce((g, m) => (m.kind === 'shrine' && owner[m.cell] === id ? g | (1 << m.el) : g), 1 << (seats[id]?.el ?? 0));

// ----------------------------------------------------------------- the view

const view: View = { x: N / 2, y: N / 2, zoom: 4, w: 1, h: 1 };
const goal = { x: N / 2, y: N / 2, zoom: 4, on: false };

function resize() {
  const dpr = Math.min(devicePixelRatio || 1, 2);
  view.w = innerWidth;
  view.h = innerHeight;
  for (const cv of [boardEl, marksEl]) {
    cv.width = Math.round(innerWidth * dpr);
    cv.height = Math.round(innerHeight * dpr);
  }
  view.zoom = Math.max(view.zoom, minZoom());
  if (phase === 'pick' && mode !== 'title') seeAll();
}
/** The whole board, just fitting between the clock and the bottom of the screen. */
const TOP = 84;
const minZoom = () => (Math.min(view.w, view.h - TOP) / N) * 0.98;
const seeAll = () => Object.assign(goal, { x: N / 2, y: N / 2 - TOP / 2 / minZoom(), zoom: minZoom(), on: true });
const homeZoom = () => Math.max(minZoom() * 1.9, Math.min(8, Math.max(view.w, view.h) / 130));
const clampView = () => {
  view.zoom = Math.min(26, Math.max(minZoom(), view.zoom));
  view.x = Math.min(N, Math.max(0, view.x));
  view.y = Math.min(N, Math.max(0, view.y));
};
const cellAt = (sx: number, sy: number) => ({ x: view.x + (sx - view.w / 2) / view.zoom, y: view.y + (sy - view.h / 2) / view.zoom });
function flyTo(c: number, zoom = view.zoom) {
  Object.assign(goal, { x: cellX(c) + 0.5, y: cellY(c) + 0.5, zoom, on: true });
}
const findMe = () => {
  const s = seats[you];
  if (s?.alive) flyTo(s.heart, Math.max(view.zoom, homeZoom()));
};
function zoomBy(f: number, sx = view.w / 2, sy = view.h / 2) {
  const p = cellAt(sx, sy);
  view.zoom *= f;
  clampView();
  view.x = p.x - (sx - view.w / 2) / view.zoom;
  view.y = p.y - (sy - view.h / 2) / view.zoom;
  clampView();
  goal.on = false;
}

// -------------------------------------------------------------- the page

const hud = new Hud({
  spend: setSpend,
  auto(on) {
    auto = on;
    hud.auto(on);
    send({ t: 'auto', on });
    sfx('click');
  },
  art: useArt,
  home: findMe,
  select(id) {
    picked = id === you ? 0 : id;
    if (id === you) findMe();
    refresh();
  },
  truce(id) {
    send({ t: 'truce', to: id });
    if (!asks.has(id)) hud.toast(`You asked ${seatName(id)} for a truce.`);
    asks.delete(id);
    sfx('click');
  },
  chip(k) {
    const id = Number(k.split(':')[1]);
    asks.delete(id);
    send({ t: 'truce', to: id });
    refresh();
  },
  leave,
  sound() {
    setVolume(getVolume() > 0 ? 0 : 0.7);
    return getVolume() > 0;
  },
});
hud.soundIs(getVolume() > 0);
hud.auto(true);

function setSpend(i: number) {
  spend = i;
  hud.spend(i);
  sfx('click');
}
hud.spend(spend);

// -------------------------------------------------------------- the room

/** Counts the links this page has opened. Only the newest one is listened to. */
let era = 0;
const events = (over: Partial<MapEvents> = {}): MapEvents => {
  const mine = ++era;
  return { ...handlers, ...over, live: () => era === mine };
};
const handlers: Omit<MapEvents, 'live'> = {
  open() {
    send({ t: 'join', v: KIND_PROTOCOL, name: me.name, el: me.el, key: playing === 'online' ? key : undefined });
  },
  message: heard,
  full() {
    land.fill(0);
    for (const o of owner) land[o]++;
    board.reset(owner);
    marks.clear();
    marks.measure(owner);
    trace();
  },
  beat: onBeat,
  closed(message) {
    link = null;
    if (message) return titleError(message);
    if (mode === 'joining') return titleError(SERVER?.includes('localhost') ? 'Could not reach the map server. Is npm run dev:server running? You can still play against bots here.' : 'Could not reach the map server. You can still play against bots here.');
    if (mode !== 'online') return;
    hud.toast('Lost the connection. Finding the way back.', 'bad');
    retries = Math.min(8, retries + 1);
    setTimeout(() => mode === 'online' && !link && (link = online(roomName(), owner, events())), 250 * (retries - 1) ** 1.7 + Math.random() * 300);
  },
};

const roomName = () => (room ? `${realmName().slice(0, 20)}-${room + 1}` : realmName());

/** A bot minds a disconnected player's seat in that exact room for 45 seconds. */
function restoreSeat() {
  key = undefined;
  room = fullRooms = 0;
  try {
    const saved = JSON.parse(sessionStorage.getItem(seatStore) ?? 'null');
    if (typeof saved?.key !== 'string' || !/^[\w-]{16,64}$/.test(saved.key)) return;
    if (!Number.isInteger(saved.room) || saved.room < 0 || saved.room >= ROOMS) return;
    key = saved.key;
    room = saved.room;
  } catch { /* A fresh seat works even without tab storage. */ }
}

function join(how: 'online' | 'solo') {
  unlock();
  setNight(1);
  try { localStorage.setItem('ww.kind', JSON.stringify(me)); } catch { /* Keep this name in memory. */ }
  link?.close();
  link = null;
  mode = 'joining';
  if (how === 'solo') {
    const ev = events();
    void solo(realmName(), owner, ev).then((l) => (ev.live() ? (link = l) : l.close()), () => {
      if (ev.live()) titleError('The map did not load. Check your connection and try again.');
    });
    playing = 'solo';
  } else {
    playing = 'online';
    restoreSeat();
    link = online(roomName(), owner, events());
  }
}
let playing: 'online' | 'solo' = 'online';

function leave() {
  link?.close();
  link = null;
  location.href = realmName() === 'main' ? '/' : `/?realm=${realmName()}`;
}

function heard(m: KindServerMsg) {
  switch (m.t) {
    case 'round': {
      const first = mode === 'joining';
      if (first) {
        mode = playing;
        $('title').hidden = true;
        hud.show(true);
      }
      retries = 0;
      phase = m.phase;
      beat = m.beat;
      beatAt = performance.now();
      ends = m.ends;
      const fresh = you !== m.you || first;
      you = m.you;
      // Bot rounds, including the spectator preview on the title, never own an online seat.
      if (mode === 'online') {
        key = m.key;
        fullRooms = 0;
        try { sessionStorage.setItem(seatStore, JSON.stringify({ room, key })); } catch { /* Reconnect in memory. */ }
      }
      seats = [];
      for (const s of m.seats) seats[s.id] = s;
      rings = m.rings;
      truces = new Map(m.truces.map(([a, b, until]) => [pair(a, b), until]));
      asks.clear();
      pushes = [];
      artAt = m.art;
      auto = m.auto;
      standings = null;
      aiming = false;
      picked = 0;
      bank.fill(0);
      glow = 0;
      colors = [...SEAT_COLORS];
      if (you) colors[you] = YOU_COLOR;
      board.you = you;
      board.palette(colors);
      board.paint(m.realm, m.round);
      hud.auto(auto);
      if (you) hud.element(seats[you]!.el);
      if (mode === 'title') Object.assign(view, { x: N * 0.36, y: N / 2, zoom: minZoom() * 1.5 });
      else if (phase === 'pick') seeAll();
      else if (fresh) {
        findMe();
        const s = seats[you];
        if (s && first) hud.toast(`You have taken over a light in the middle of a round. Make it yours.`, 'good');
      }
      refresh();
      break;
    }
    case 'phase':
      phase = m.phase;
      ends = m.ends;
      if (phase === 'play') {
        sfx('glow');
        findMe();
      }
      refresh();
      break;
    case 'seat':
      seats[m.seat.id] = m.seat;
      break;
    case 'heart': {
      const s = seats[m.id];
      if (!s) break;
      s.heart = m.cell;
      if (phase !== 'play') break;
      marks.ripple(cellX(m.cell), cellY(m.cell), css(colors[m.id]), 2);
      if (m.id === you) {
        hud.toast(m.by ? `${seatName(m.by)} took your Heart, and a third of your glow. It burns again further back.` : 'Your Heart went out. It burns again further back.', 'bad');
        sfx('die');
      } else if (m.by === you) {
        hud.toast(`You took ${s.name}’s Heart, and a third of their glow.`, 'good');
        sfx('kill');
      }
      break;
    }
    case 'out': {
      const s = seats[m.id];
      if (!s) break;
      s.alive = false;
      asks.delete(m.id);
      if (picked === m.id) picked = 0;
      if (m.id === you) {
        aiming = false;
        if (m.by) hud.toast(`${seatName(m.by)} put your light out.`, 'bad');
        sfx('die');
      } else if (m.by === you) {
        hud.toast(`${s.name} is out. Half their glow is yours.`, 'good');
        sfx('level');
      } else if (mode !== 'title') hud.toast(m.by ? `${seatName(m.by)} put ${s.name} out.` : `${s.name}’s light went out.`);
      refresh();
      break;
    }
    case 'mark': {
      const k = board.field?.marks[m.i];
      if (!k || m.by !== you || !you) break;
      hud.toast(k.kind === 'beacon' ? `${k.name} beacon is yours. It earns you glow.` : k.kind === 'shrine' ? `${ELEMENTS[k.el].name} shrine: ${ARTS[k.el].gift}` : `${k.name} den cleared. 140 glow!`, 'good');
      sfx('heal');
      break;
    }
    case 'burst': {
      const k = board.field?.marks[m.i];
      if (k) marks.ripple(cellX(k.cell), cellY(k.cell), '#c77bff', 2.4);
      break;
    }
    case 'art': {
      const a = ARTS[m.el];
      const c = css(ELEMENTS[m.el].pale);
      for (const big of [1, 2, 3]) marks.ripple(cellX(m.cell), cellY(m.cell), c, big);
      if (mode === 'title') break;
      castSound(m.el, 1, m.by === you || m.to === you ? 0 : 45);
      if (m.to === you && a.aim === 'rival') hud.toast(`${seatName(m.by)} hit you with ${a.name}.`, 'bad');
      break;
    }
    case 'ready':
      artAt = m.art;
      break;
    case 'ring':
      rings.push(m.ring);
      break;
    case 'truceask':
      asks.set(m.from, beat + 12 * BEATS);
      sfx('count');
      refresh();
      break;
    case 'truce':
      if (m.until) truces.set(pair(m.a, m.b), m.until);
      else truces.delete(pair(m.a, m.b));
      if (m.a === you || m.b === you) {
        const other = m.a === you ? m.b : m.a;
        asks.delete(other);
        hud.toast(m.until ? `Truce with ${seatName(other)} for a minute.` : `Last minute: your truce with ${seatName(other)} is over.`, m.until ? 'good' : 'bad');
      }
      refresh();
      break;
    case 'over':
      phase = 'over';
      ends = m.ends;
      standings = m.list;
      if (mode !== 'title') sfx(m.list[0].id === you ? 'level' : 'glow');
      refresh();
      break;
    case 'no':
      if (mode === 'joining') return titleError(m.m);
      hud.toast(m.m);
      sfx('nope');
      break;
    case 'full':
      // Try every room once, including earlier rooms if we started in overflow.
      link?.close();
      key = undefined;
      room = (room + 1) % ROOMS;
      if (++fullRooms < ROOMS) link = online(roomName(), owner, events());
      else titleError('Every room is full right now. Try again in a minute, or play against bots here.');
      break;
    case 'old':
      if (mode === 'joining') titleError('The game has been updated. Reload the page to join.');
      else location.reload();
      break;
    case 'pong':
      rtt = performance.now() - m.n;
      break;
  }
}

function onBeat(f: BeatFrame) {
  const now = performance.now();
  beat = f.beat;
  beatAt = now;
  for (let i = 0; i < f.cells.length; i += 2) {
    const c = f.cells[i];
    const o = f.cells[i + 1];
    if (owner[c] === o) continue;
    land[owner[c]]--;
    land[o]++;
    owner[c] = o;
    board.change(c, o, now);
  }
  if (!f.stats) return;
  bank.fill(0);
  for (const [id, , b] of f.stats) bank[id] = b;
  pushes = f.pushes;
  if (beat % BEATS === 0) trace();
  marks.measure(owner);
  refresh();
}

/** Works out what has been cut off, the same way the room does, so it can be shown guttering. */
function trace() {
  if (!board.field) return;
  const from: number[] = [];
  for (const s of seats) if (s?.alive) from.push(s.heart);
  for (const m of board.field.marks) from.push(m.cell);
  for (const r of rings) if (r.kind === 'spark' && r.until > beat && owner[r.cell] === r.by) from.push(r.cell);
  floodAnchored(owner, from, anchored, stack);
  board.gutter(owner, anchored);
}

/** The parts of the page that follow the room. Twice a second is plenty. */
function refresh() {
  if (mode === 'title' || mode === 'joining') return;
  const all = board.field?.land || 1;
  const order = seats.filter((s): s is SeatView => Boolean(s?.alive)).sort((a, b) => land[b.id] - land[a.id]);
  const rows = order.map((s, i) => ({ id: s.id, name: s.name, color: colors[s.id], share: land[s.id] / all, you: s.id === you, bot: s.bot, place: i + 1 }));
  const mine = rows.findIndex((r) => r.you);
  hud.list(phase === 'pick' ? [] : mine < 8 ? rows.slice(0, 8) : [...rows.slice(0, 8), rows[mine]]);

  const alive = seats[you]?.alive;
  const chips: Chip[] = [];
  if (alive) for (const [id, until] of asks) if (until > beat && seats[id]?.alive) chips.push({ key: `ask:${id}`, text: `${seatName(id)} asks for a truce`, color: colors[id], yes: 'Agree' });
  if (alive && phase === 'play') {
    for (const p of pushes.filter((q) => q.to === you).sort((a, b) => b.force - a.force).slice(0, 3)) chips.push({ key: `in:${p.by}`, text: `${seatName(p.by)} is pushing into you: ${p.force}`, color: colors[p.by] });
    for (const p of pushes.filter((q) => q.by === you).slice(0, 2)) chips.push({ key: `out:${p.to}`, text: `Your push into ${seatName(p.to)}: ${p.force} left`, color: YOU_COLOR });
  }
  hud.setChips(chips);

  hud.playing(phase === 'play' && Boolean(alive));
  const people = seats.filter((s) => s && !s.bot).length;
  if (phase === 'pick') hud.setBanner('Tap where to begin', `Near beacons and open ground, away from rivals. ${people > 1 ? `${people} people here.` : ''}`);
  else if (phase === 'play' && !alive) hud.setBanner('Your light is out', 'Watch the rest, or take over a bot’s light.', { text: 'Get back in', go: () => send({ t: 'back' }) });
  else hud.setBanner('');

  const s = seats[picked];
  const no = ends - beat <= LAST_S * BEATS;
  hud.setCard(s?.alive && phase === 'play' ? {
    id: s.id, name: s.name, color: colors[s.id], el: s.el, bot: s.bot, land: `${((land[s.id] / all) * 100).toFixed(1)}%`, glow: String(bank[s.id]),
    truce: truced(you, s.id) ? { text: 'Truce holds', on: false } : no ? { text: 'No truces in the last minute', on: false } : { text: asks.has(s.id) ? 'Agree to a truce' : 'Offer a truce', on: Boolean(alive) },
  } : null);
}

// ---------------------------------------------------------------- choices

/** Glow to light one cell, as the room will charge it, for the tip. */
function costNow(c: number): number {
  const g = board.field!.ground[c];
  const gifts = giftsOf(you);
  let cost = (g === 5 || g === 6) && gifts & 2 ? 1 : GROUND[g].cost;
  const o = owner[c];
  if (!o) return cost;
  cost *= 0.4 + Math.sqrt(bank[o] / Math.max(1, land[o])) * 1.05;
  if (gifts & (1 << EMBER)) cost *= 0.8;
  if (giftsOf(o) & (1 << STONE)) cost *= 1.25;
  for (const r of rings) if (r.kind === 'rampart' && r.by === o && r.until > beat && Math.hypot(cellX(r.cell) - cellX(c), cellY(r.cell) - cellY(c)) <= ARTS[STONE].r) cost *= 4;
  return cost;
}

function tip() {
  const f = board.field;
  if (!pointer.on || touch || !f || phase === 'over' || mode === 'title') return hud.setTip('');
  const p = cellAt(pointer.x, pointer.y);
  const x = Math.floor(p.x);
  const y = Math.floor(p.y);
  if (x < 0 || y < 0 || x >= N || y >= N) return hud.setTip('');
  const c = at(x, y);
  const near = f.marks.find((m) => Math.hypot(cellX(m.cell) - x, cellY(m.cell) - y) < Math.max(2, 14 / view.zoom) && !(m.kind === 'den' && owner[m.cell]));
  if (near) return hud.setTip(near.kind === 'beacon' ? `${near.name} beacon. Earns glow, and keeps cut-off light alive.` : near.kind === 'shrine' ? `${ELEMENTS[near.el].name} shrine. ${ARTS[near.el].gift}` : `${near.name} den. Costly to clear, pays 140 glow.`);
  const g = f.ground[c];
  if (!g) return hud.setTip('Out of reach');
  const o = owner[c];
  if (o === you) return hud.setTip(`Yours. ${GROUND[g].name}`);
  hud.setTip(`${GROUND[g].name}, ${o ? `${seatName(o)}’s` : 'free'}. ${costNow(c).toFixed(1)} glow a cell${o && truced(you, o) ? '. Truce' : ''}`);
}

function tap(sx: number, sy: number) {
  const p = cellAt(sx, sy);
  const x = Math.min(N - 1, Math.max(0, Math.floor(p.x)));
  const y = Math.min(N - 1, Math.max(0, Math.floor(p.y)));
  const c = at(x, y);
  if (mode === 'title' || mode === 'joining') return;
  if (aiming) {
    aiming = false;
    send({ t: 'art', c });
    return;
  }
  if (phase === 'pick') {
    marks.ripple(p.x, p.y, '#ffe3a3', 1.4);
    sfx('swap');
    return send({ t: 'place', c });
  }
  if (phase !== 'play' || !seats[you]?.alive) return;
  if (picked) (picked = 0), refresh();
  send({ t: 'push', c, pct: SPENDS[spend] });
  // Answer the finger at once. The room's word follows a moment later and settles any difference.
  if (owner[c] !== you && !truced(you, owner[c])) {
    marks.ripple(p.x, p.y, owner[c] ? '#ff9a7a' : '#ffe3a3');
    glow -= (glow * SPENDS[spend]) / 100;
    sfx('jump');
  }
}

function useArt() {
  const s = seats[you];
  if (!s?.alive || phase !== 'play') return;
  if (artAt > beat) return sfx('nope');
  if (ARTS[s.el].aim) {
    aiming = !aiming;
    if (aiming) hud.toast(`${ARTS[s.el].desc} ${touch ? 'Tap' : 'Click'} where.`);
  } else send({ t: 'art', c: s.heart });
}

/** Press and hold, or right click, asks who that is. */
function ask(sx: number, sy: number) {
  const p = cellAt(sx, sy);
  const x = Math.floor(p.x);
  const y = Math.floor(p.y);
  if (x < 0 || y < 0 || x >= N || y >= N) return;
  picked = owner[at(x, y)] === you ? 0 : owner[at(x, y)];
  if (picked) sfx('click');
  refresh();
}

// ----------------------------------------------------------------- fingers

const down = new Map<number, { x: number; y: number }>();
let press: { x: number; y: number; t: number; moved: boolean; hold: ReturnType<typeof setTimeout> } | null = null;
let pinch = 0;

marksEl.addEventListener('pointerdown', (e) => {
  if (mode === 'title') return;
  unlock();
  marksEl.setPointerCapture(e.pointerId);
  down.set(e.pointerId, { x: e.clientX, y: e.clientY });
  pointer.x = e.clientX;
  pointer.y = e.clientY;
  if (press) clearTimeout(press.hold);
  if (down.size > 1) {
    press = null;
    const [a, b] = [...down.values()];
    pinch = Math.hypot(a.x - b.x, a.y - b.y);
    return;
  }
  if (e.button === 2) return ask(e.clientX, e.clientY);
  if (e.button !== 0) return;
  const { clientX: x, clientY: y } = e;
  press = { x, y, t: performance.now(), moved: false, hold: setTimeout(() => {
    if (!press || press.moved) return;
    press = null;
    ask(x, y);
  }, 480) };
});
marksEl.addEventListener('pointermove', (e) => {
  pointer.x = e.clientX;
  pointer.y = e.clientY;
  pointer.on = true;
  const was = down.get(e.pointerId);
  if (!was) return;
  const now = { x: e.clientX, y: e.clientY };
  if (down.size === 2) {
    const other = [...down].find(([id]) => id !== e.pointerId)![1];
    const d = Math.hypot(now.x - other.x, now.y - other.y);
    zoomBy(d / (pinch || d), (now.x + other.x) / 2, (now.y + other.y) / 2);
    pinch = d;
    view.x -= (now.x - was.x) / 2 / view.zoom;
    view.y -= (now.y - was.y) / 2 / view.zoom;
  } else if (!press || press.moved || Math.hypot(now.x - press.x, now.y - press.y) > (e.pointerType === 'touch' ? 12 : 5)) {
    if (press && !press.moved) {
      press.moved = true;
      clearTimeout(press.hold);
      marksEl.classList.add('held');
    }
    view.x -= (now.x - was.x) / view.zoom;
    view.y -= (now.y - was.y) / view.zoom;
    goal.on = false;
  }
  clampView();
  down.set(e.pointerId, now);
});
const lift = (e: PointerEvent, ok: boolean) => {
  if (!down.delete(e.pointerId)) return;
  marksEl.classList.remove('held');
  const p = press;
  press = null;
  if (!p) return;
  clearTimeout(p.hold);
  if (ok && !p.moved) tap(e.clientX, e.clientY);
};
marksEl.addEventListener('pointerup', (e) => lift(e, true));
marksEl.addEventListener('pointercancel', (e) => lift(e, false));
marksEl.addEventListener('pointerleave', () => (pointer.on = false));
marksEl.addEventListener('contextmenu', (e) => e.preventDefault());
marksEl.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (mode !== 'title') zoomBy(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016)), e.clientX, e.clientY);
}, { passive: false });

const keys = new Set<string>();
addEventListener('keydown', (e) => {
  if (mode === 'title' || mode === 'joining' || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'Escape') {
    if (hud.helping) hud.help(false);
    aiming = false;
    picked = 0;
    return refresh();
  }
  const k = e.key.toLowerCase();
  // A focused button keeps its own Space and Enter.
  const onButton = document.activeElement instanceof HTMLButtonElement && document.activeElement.matches(':focus-visible');
  if (k >= '1' && k <= '5') setSpend(Number(k) - 1);
  else if (k === 'q' && !e.repeat) useArt();
  else if (k === ' ' && !onButton) e.preventDefault(), findMe();
  else if (k === '+' || k === '=') zoomBy(1.25);
  else if (k === '-') zoomBy(0.8);
  else if (k === 'p' && !e.repeat) {
    netOn = !netOn;
    try { localStorage.setItem('ww.net', netOn ? '1' : '0'); } catch { /* Session only. */ }
  } else keys.add(k);
});
addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
addEventListener('blur', () => keys.clear());

// ------------------------------------------------------------------ frames

let last = performance.now();
let lastTick = 0;
function update(now: number) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  // Asked every frame because not every change of size is announced.
  if (innerWidth !== view.w || innerHeight !== view.h) resize();
  const pan = (dt * 700) / view.zoom;
  const dx = Number(keys.has('d') || keys.has('arrowright')) - Number(keys.has('a') || keys.has('arrowleft'));
  const dy = Number(keys.has('s') || keys.has('arrowdown')) - Number(keys.has('w') || keys.has('arrowup'));
  if (dx || dy) {
    view.x += dx * pan;
    view.y += dy * pan;
    goal.on = false;
    clampView();
  }
  if (goal.on) {
    const k = 1 - Math.exp(-dt * 5.5);
    view.x += (goal.x - view.x) * k;
    view.y += (goal.y - view.y) * k;
    view.zoom *= (goal.zoom / view.zoom) ** k;
    if (Math.hypot(goal.x - view.x, goal.y - view.y) < 0.2 && Math.abs(goal.zoom / view.zoom - 1) < 0.01) goal.on = false;
  }
  board.x = view.x;
  board.y = view.y;
  board.scale = view.w / view.zoom / boardEl.width;
  board.draw(now, dt);

  const art = seats[you] ? ARTS[seats[you]!.el] : null;
  const p = cellAt(pointer.x, pointer.y);
  marks.draw(view, {
    phase, you, beat, seats, bank, owner, marks: board.field?.marks ?? [], rings, colors,
    aim: aiming && art && (pointer.on || !touch) ? { x: p.x, y: p.y, r: Math.max(2, art.r) } : null,
    hush: mode === 'title' || mode === 'joining' ? (view.w > 760 ? 520 : view.w) : -99,
  }, now, dt);

  if (mode === 'title' || mode === 'joining') return;
  const cap = capOf(land[you], beaconsOf(you));
  const rate = growth(land[you], glow, beaconsOf(you), Boolean(giftsOf(you) & 16));
  // The room's number arrives twice a second. Grow towards it in between, so the bar moves like something alive.
  glow += rate * dt + (bank[you] - glow) * (1 - Math.exp(-dt * 6));
  hud.glow(Math.max(0, glow), cap, Math.max(0, rate));
  const left = secsLeft();
  const share = land[you] / (board.field?.land || 1);
  hud.time(left, phase === 'play' ? (seats[you]?.alive ? `You hold ${(share * 100).toFixed(1)}% of ${Math.round(GOAL * 100)}%` : GOAL_TEXT) : phase === 'pick' ? 'until the round starts' : 'until the next round', phase === 'play' && left < LAST_S);
  if (Math.ceil(left) !== lastTick) {
    lastTick = Math.ceil(left);
    if (phase !== 'over' && lastTick > 0 && lastTick <= 3) sfx('count');
  }
  hud.art((artAt - beat) / BEATS, phase === 'play' && ends - beat > 390 * BEATS ? ART_FROM_S : ART_S, aiming);
  hud.results(phase === 'over' ? standings : null, you, colors, left, (title, subtitle) => board.renderCard(owner, colors, standings!, you, title, subtitle));
  hud.net(netOn ? (mode === 'solo' ? 'against bots, in this tab' : `ping ${Number.isNaN(rtt) ? '...' : Math.round(rtt)} ms`) : '');
  tip();
}
function frame(now: number) {
  requestAnimationFrame(frame);
  update(now);
}

// ------------------------------------------------------------- the title

function title(msg = '') {
  mode = 'title';
  hud.show(false);
  const root = $('title');
  root.hidden = false;
  let el = me.el;
  const name = h('input', { class: 'field', id: 'name', maxlength: 16, value: me.name, placeholder: 'What do they call you?', autocomplete: 'off', spellcheck: 'false' });
  const gift = h('p', { class: 'gift' });
  const seals = ELEMENTS.map((e, i) => h('button', { class: 'seal', type: 'button', c: css(e.color), 'aria-label': e.name, onclick: () => pick(i) }, icon(EL_ICON[i])));
  const pick = (i: number) => {
    el = i;
    seals.forEach((s, k) => s.setAttribute('aria-pressed', String(k === i)));
    gift.replaceChildren(h('b', {}, ELEMENTS[i].name + '. '), ARTS[i].gift, h('br'), h('b', {}, ARTS[i].name + '. '), ARTS[i].desc);
  };
  const go = (how: 'online' | 'solo') => {
    const n = name.value.trim() || (SERVER === null ? 'Firefly' : '');
    if (n.length < 2) {
      titleError('Pick a name first, at least two letters.');
      return name.focus();
    }
    me = { name: n, el };
    play.disabled = true;
    play.textContent = 'Striking a light';
    join(how);
  };
  const first = SERVER !== null ? 'online' : 'solo';
  const play = h('button', { class: 'btn hot', type: 'submit' }, SERVER !== null ? 'Light the map' : 'Play against bots');
  root.replaceChildren(h('div', { class: 'card' },
    h('h1', {}, 'The Kindling'),
    h('p', { class: 'lede' }, 'The same wild, seen from above. Light more of it than anyone else in seven minutes.'),
    h('form', { class: 'sheet', onsubmit: (e: Event) => { e.preventDefault(); go(first); } },
      h('div', { class: 'row' }, h('label', { for: 'name' }, 'Name'), name),
      h('div', { class: 'lab' }, 'Element'),
      h('div', { class: 'seals' }, ...seals),
      gift,
      h('div', { class: 'go' }, play, SERVER !== null && h('button', { class: 'btn quiet', type: 'button', onclick: () => go('solo') }, 'Bots only')),
      h('p', { class: 'msg', role: 'alert', hidden: !msg }, msg)),
    h('div', { class: 'foot' }, h('a', { href: realmName() === 'main' ? '/' : `/?realm=${realmName()}` }, 'Back to the 3D wild'), realmName() !== 'main' && h('span', {}, `Realm: ${realmName()}`))));
  pick(el);
  if (SERVER === null) name.placeholder = 'Firefly';
  else if (!touch && !me.name) name.focus();
  // A round played out by bots, behind the title.
  const ev = events({ open() {}, closed() {} });
  void solo(realmName(), owner, ev, true).then((l) => (ev.live() ? (link = l) : l.close()), () => {});
}

function titleError(m: string) {
  link?.close();
  link = null;
  room = 0;
  if ($('title').hidden || !document.querySelector('#title .msg')) return title(m);
  mode = 'title';
  const e = document.querySelector<HTMLElement>('#title .msg')!;
  e.hidden = false;
  e.textContent = m;
  const b = document.querySelector<HTMLButtonElement>('#title .hot')!;
  b.disabled = false;
  b.textContent = 'Try again';
}

/** Who this browser last played as here, or else in the 3D world. */
function remembered() {
  for (const k of ['ww.kind', `ww.save.${realmName()}`]) {
    try {
      const s = JSON.parse(localStorage.getItem(k) ?? 'null');
      if (typeof s?.name === 'string') return { name: s.name as string, el: ELEMENTS[s.el] ? (s.el as number) : 0 };
    } catch {
      // Not ours, or spoiled. Ask again.
    }
  }
  return { name: '', el: Math.floor(Math.random() * 5) };
}

me = remembered();
resize();
if (!board.ok || !marks.ok) {
  $('title').replaceChildren(h('div', { class: 'card' },
    h('h1', {}, 'The Kindling'),
    h('p', { class: 'lede' }, 'This browser couldn’t draw the map. Try opening this page in your main browser with canvas enabled.'),
    h('a', { class: 'btn hot', href: 'https://hackathons.rachit.ai/?t=68' }, 'Watch The Kindling'),
  ));
} else {
  title();
  requestAnimationFrame(frame);
}

if (import.meta.env.DEV)
  Object.assign(window, {
    __kd: {
      get state() {
        return { mode, phase, beat, ends, you, me: seats[you], land: land[you], bank: bank[you], glow, rtt, view: { ...view }, art: artAt, picked, rings, field: board.field && { land: board.field.land, marks: board.field.marks.length } };
      },
      owner, board, tap, view, send, flyTo, findMe,
      seats: () => seats,
      /** Drive the page from a timer, for test browsers that pause animation frames in the background. */
      pump: () => setInterval(() => update(performance.now()), 16),
      update,
    },
  });
