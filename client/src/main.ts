import '@fontsource/londrina-solid/latin-400.css';
import '@fontsource/londrina-solid/latin-900.css';
import '@fontsource/alegreya-sans/latin-500.css';
import '@fontsource/alegreya-sans/latin-700.css';
import './style.css';
import * as THREE from 'three';
import { ACT_CALL, ACT_DAZE, ACT_ERUPT, ACT_NOVA, ACT_RUSH, ACT_SLAM, ACT_SWEEP, DUMMY, MOBS } from '../../shared/mobs.ts';
import {
  BRACE_SPEED, CAST_DODGE, CAST_ULT, castOf, CHANNEL_SPEED, DODGE, ELEMENTS, EMBER, flies, FOCUS_REGEN, GALE, MOB_LOB, MOB_SLAM, MOB_SPIT, moveAt, moveIndex,
  MOVES, OVERGLOW, REACTIONS, RECALL_LOCK, SLOT_LEVELS, slotOf, SLOTS, STONE, TIDE, VOLT,
} from '../../shared/moves.ts';
import { clamp, lerp } from '../../shared/noise.ts';
import { applyBlink, applyImpulse, BTN_JUMP, newBody, stepBody, STEP, type Body, type Cmd, type Mods } from '../../shared/physics.ts';
import {
  cdAt, F_BRACE, F_BURN, F_DEAD, F_GLIDE, F_GROUND, F_HIDE, F_MARK, F_OVERGLOW, F_SAFE, F_SOAK, F_SWIM, GUILD_COLORS, packCmd, PROTOCOL,
  type BeaconView, type ClientMsg, type Ev, type Look, type MeState, type RosterEntry, type ServerMsg, type Snapshot, type WireCmd,
} from '../../shared/protocol.ts';
import { BIOMES, HEARTH_Y, inHearth, inRing, realmSeed, WorldGen, type Landmark } from '../../shared/world.ts';
import { castSound, setNight, sfx, unlock } from './audio.ts';
import { Creature } from './creatures.ts';
import { setDetail } from './detail.ts';
import { FarLand } from './far.ts';
import { Fx } from './fx.ts';
import { wind } from './geo.ts';
import { Input } from './input.ts';
import { WorldMap } from './map.ts';
import { connect, practice, realmName, SERVER, type Link } from './net.ts';
import { Places } from './places.ts';
import { Post, type PostQuality } from './post.ts';
import { Sky } from './sky.ts';
import { Terrain, type Quality } from './terrain.ts';
import { Ui, type Saved } from './ui.ts';
import { Wick } from './wick.ts';

// ------------------------------------------------------------------ renderer

const canvas = document.getElementById('view') as HTMLCanvasElement;
// The picture is smoothed and toned in post.ts, so the canvas itself needs neither.
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
const scene = new THREE.Scene();
const FOV = 62;
const camera = new THREE.PerspectiveCamera(FOV, 1, 0.15, 2600);
const post = new Post(renderer, scene, camera);

interface Level extends Quality, PostQuality {
  ratio: number;
  shadow: number;
  span: number;
  /** how sharp painted surfaces stay when seen at a slant */
  aniso: number;
}
const LEVELS: Record<string, Level> = {
  high: { view: 7, grass: { dense: 1900, reach: 88 }, leafy: 1.9, ratio: 1.6, shadow: 4096, span: 150, aniso: 8, samples: 4, ao: true, rays: true, bloom: true, mirror: true },
  medium: { view: 6, grass: { dense: 800, reach: 60 }, leafy: 1.1, ratio: 1.15, shadow: 2048, span: 110, aniso: 4, samples: 2, ao: true, rays: false, bloom: true, mirror: false },
  low: { view: 4, grass: { dense: 0, reach: 0 }, leafy: 0, ratio: 0.9, shadow: 0, span: 0, aniso: 1, samples: 0, ao: false, rays: false, bloom: false, mirror: false },
};
let level = 'high';
const quality = () => LEVELS[level];

const gen = new WorldGen(realmSeed(realmName()), 900);
const sky = new Sky(scene);
const terrain = new Terrain(scene, gen, quality());
const far = new FarLand(scene, gen, (x, z, h, out) => terrain.distant(x, z, h, out));
const places = new Places(scene, gen);
const worldMap = new WorldMap(gen);

function resize() {
  const q = quality();
  const w = innerWidth;
  const h = innerHeight;
  const ratio = Math.min(devicePixelRatio, q.ratio);
  renderer.setPixelRatio(ratio);
  renderer.setSize(w, h, false);
  post.setSize(Math.floor(w * ratio), Math.floor(h * ratio));
  camera.aspect = w / h;
  // Upright phones see a thin slice of the world, so give them a taller one.
  camera.fov = w < h ? 76 : FOV;
  camera.updateProjectionMatrix();
  fx.scale.value = (h * ratio) / (2 * Math.tan((camera.fov * Math.PI) / 360));
}
function setLevel(l: string) {
  level = l;
  const q = quality();
  sky.setShadows(q.shadow, q.span);
  post.setQuality(q);
  setDetail(1, q.aniso);
  terrain.setQuality(q);
  far.inner.value = (q.view - 0.4) * 64;
  resize();
}

// --------------------------------------------------------------------- state

interface Sample { t: number; x: number; y: number; z: number; yaw: number }
interface Remote {
  id: number;
  mob: number; // -1 for players
  buf: Sample[];
  p: THREE.Vector3;
  v: THREE.Vector3;
  yaw: number;
  hp: number;
  flags: number;
  el: number;
  wick: Wick | null;
  cr: Creature | null;
  plate: Plate;
  seen: number;
  step: number;
}
interface LocalCmd extends Cmd { kick: boolean }

let link: Link | null = null;
let playing = false;
let solo = false;
let myId = 0;
let me: MeState | null = null;
let body: Body = newBody(0, HEARTH_Y, 14);
let prev = { x: 0, y: 0, z: 0 };
const err = new THREE.Vector3();
let pending: LocalCmd[] = [];
let outbox: WireCmd[] = [];
let seq = 0;
let acc = 0;
let still = 0;
let facing = Math.PI;
let aimUntil = 0;
let focus = 100;
let myEl = 0;
let cds = new Map<string, { end: number; seq: number }>();
let focusSeq = 0;
let chanUntil = 0; // holding a beam until then
let braceUntil = 0; // braced for a counter until then
let sparkUntil = 0; // a recall spark is out until then, so the next press is the trip back
// Beams and braces slow the walk. The server's speed includes that once it has seen the cast; until then, guess.
let drag = { until: 0, seq: 0, by: 1 };
// A line someone has tied to us: who holds it, how long it is, and when it lets go.
let leash: { id: number; from: number; r: number; until: number } | null = null;
let clock: number | null = null; // server time minus ours, ms
let epochOff = 0;
let deadUntil = 0;
let deadBy: string | null = null;
let hurtK = 0;
let boss: { x: number; z: number; hp: number; name: string; place: string } | null = null;
let beacons = new Map<string, BeaconView>();
let duelling = false;
const remotes = new Map<number, Remote>();
const myPos = new THREE.Vector3(0, HEARTH_Y, 14);
const nowS = () => performance.now() / 1000;

let myWick = new Wick({ c: 0, h: 0 });
scene.add(myWick.root);
const lamp = new THREE.PointLight(0xffa040, 0, 16, 1.5);
scene.add(lamp);

const fx = new Fx(scene, gen, (id, out) => {
  if (id === myId) {
    out.copy(myPos);
    return 1.9;
  }
  const r = remotes.get(id);
  if (!r) return 0;
  out.copy(r.p);
  return r.mob >= 0 ? MOBS[r.mob].height : 1.9;
});

// ----------------------------------------------------------------- nameplates

class Plate {
  readonly sprite: THREE.Sprite;
  private cv = document.createElement('canvas');
  private tex: THREE.CanvasTexture;
  private key = '';
  constructor() {
    this.cv.width = 320;
    this.cv.height = 84;
    this.tex = new THREE.CanvasTexture(this.cv);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tex, transparent: true, depthWrite: false, fog: false, toneMapped: false }));
    this.sprite.scale.set(2.5, 0.656, 1);
    this.sprite.renderOrder = 6;
  }
  set(name: string, tag: string, tagCol: string, hp: number, bar: string, showBar: boolean) {
    const key = [name, tag, tagCol, hp, bar, showBar].join('|');
    if (key === this.key) return;
    this.key = key;
    const g = this.cv.getContext('2d')!;
    g.clearRect(0, 0, 320, 84);
    g.font = '400 34px "Londrina Solid"';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    const full = tag ? `[${tag}] ` : '';
    const wa = g.measureText(full).width;
    const w = wa + g.measureText(name).width;
    let x = 160 - w / 2;
    g.lineWidth = 7;
    g.strokeStyle = '#171228';
    for (const [s, c] of [[full, tagCol], [name, '#fffaf0']]) {
      g.strokeText(s, x, 26);
      g.fillStyle = c;
      g.fillText(s, x, 26);
      x += wa;
    }
    if (showBar) {
      g.fillStyle = '#171228';
      g.fillRect(70, 52, 180, 16);
      g.fillStyle = bar;
      g.fillRect(73, 55, 174 * clamp(hp / 100, 0, 1), 10);
    }
    this.tex.needsUpdate = true;
  }
  dispose() {
    this.sprite.removeFromParent();
    this.tex.dispose();
    this.sprite.material.dispose();
  }
}
void document.fonts.load('400 34px "Londrina Solid"');

// ------------------------------------------------------------ floating numbers

const numbers = document.getElementById('numbers')!;
const floats: { e: HTMLSpanElement; p: THREE.Vector3; t: number; dx: number }[] = [];
function float(text: string, at: THREE.Vector3, cls = '', color = '') {
  if (floats.length > 40) floats.shift()!.e.remove();
  const e = document.createElement('span');
  e.className = cls;
  e.textContent = text;
  if (color) e.style.color = color;
  numbers.append(e);
  floats.push({ e, p: at.clone(), t: 0, dx: (Math.random() - 0.5) * 50 });
}
const proj = new THREE.Vector3();
function tickFloats(dt: number) {
  for (let i = floats.length - 1; i >= 0; i--) {
    const f = floats[i];
    f.t += dt / 0.95;
    if (f.t >= 1) {
      f.e.remove();
      floats.splice(i, 1);
      continue;
    }
    proj.copy(f.p).project(camera);
    const vis = proj.z < 1;
    f.e.style.opacity = vis ? String(Math.min(1, (1 - f.t) * 2.4)) : '0';
    const pop = 1 + Math.max(0, 0.18 - f.t) * 3;
    f.e.style.transform = `translate(${(proj.x * 0.5 + 0.5) * innerWidth + f.dx * f.t}px, ${(-proj.y * 0.5 + 0.5) * innerHeight - 60 * f.t ** 0.6}px) translate(-50%, -50%) scale(${pop})`;
  }
}

// ------------------------------------------------------------------ interface

const send = (m: ClientMsg) => link?.send(m);
const ui: Ui = new Ui(
  {
    send,
    start,
    preview(el, look) {
      myWick.setElement(el);
      myWick.setLook(look);
      myEl = el;
    },
    resume: () => playing && !ui.panelOpen && !ui.chatOpen && input.grab(),
    quality: (q) => {
      autoQ = q === 'auto';
      setLevel(autoQ ? 'high' : q);
    },
    sens: (v) => {
      input.sens = v;
      localStorage.setItem('ww.sens', String(v));
    },
    press: (s, d) => {
      if (!d) return input.unpress(s);
      input.press(s);
      // On a phone there is no hint under the button, so say why nothing happened.
      const need = SLOT_LEVELS[s];
      if ((ui.prog?.lvl ?? 1) < need) ui.toast(`${MOVES[myEl][s].name} opens at level ${need}.`);
    },
    special: (c) => input.queue(c),
    element: pickElement,
    use: () => send({ t: 'use' }),
  },
  matchMedia('(pointer: coarse)').matches,
);

let camDist = 6.4;
const input: Input = new Input(canvas, {
  key(code, e) {
    unlock();
    if (!playing) return;
    if (code === 'Escape') return ui.close();
    if (ui.panelOpen) {
      const same = { KeyG: 'guild', Tab: 'people', KeyM: 'map', KeyH: 'help' }[code];
      if (same === ui.panelOpen) ui.close();
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    switch (code) {
      case 'KeyG': case 'Tab': case 'KeyM': case 'KeyH':
        input.release();
        ui.open(({ KeyG: 'guild', Tab: 'people', KeyM: 'map', KeyH: 'help' } as const)[code]);
        break;
      case 'Enter': case 'KeyT':
        e.preventDefault();
        input.clear();
        ui.openChat();
        break;
      case 'ShiftLeft': case 'ShiftRight':
        input.queue(CAST_DODGE);
        break;
      case 'KeyR':
        input.queue(CAST_ULT);
        break;
      case 'KeyF':
        send({ t: 'use' });
        break;
      case 'KeyB':
        send({ t: 'home' });
        break;
      case 'KeyY': case 'KeyN':
        ui.answer(code === 'KeyY');
        break;
      case 'Digit1': case 'Digit2': case 'Digit3': case 'Digit4': case 'Digit5':
        pickElement(Number(code[5]) - 1);
        break;
    }
  },
  busy: () => !playing || !!ui.panelOpen || ui.chatOpen,
  look: () => {},
  zoom: (d) => (camDist = clamp(camDist + d * 0.7, 3.5, 11)),
  lock: (on) => {
    if (playing) ui.free(!on && !ui.panelOpen && !ui.chatOpen);
  },
});
addEventListener('pointerdown', unlock);
addEventListener('resize', resize);

function pickElement(el: number) {
  if (el === myEl || !playing) return;
  if (!((ui.prog?.att ?? 0) & (1 << el)) && !(me && me.og > 0)) {
    sfx('nope');
    ui.toast(`Find the ${ELEMENTS[el].name} shrine to learn this. It is on your map.`);
    return;
  }
  send({ t: 'el', e: el });
  sfx('swap');
}

// -------------------------------------------------------------------- session

const saveKey = `ww.save.${realmName()}`;
interface Save extends Saved { token: string }
const loadSave = (): Save | null => {
  try {
    return JSON.parse(localStorage.getItem(saveKey) ?? 'null');
  } catch {
    return null;
  }
};
let hello: { name: string; el: number; look: Look } | null = null;
let retry = 0;
let fatal = '';

async function start(o: { name: string; el: number; look: Look; practice: boolean }) {
  unlock();
  hello = o;
  solo = o.practice;
  link?.close();
  link = null;
  const ev = {
    open: () => send({ t: 'hello', v: PROTOCOL, name: o.name, el: o.el, look: o.look, token: solo ? undefined : loadSave()?.token }),
    message: onMessage,
    closed: onClosed,
  };
  if (solo) {
    try {
      link = await practice(ev);
    } catch {
      // The simulation is a separate download, so it can fail on a bad network.
      ui.titleError('The practice world did not load. Check your connection and try again.');
    }
  } else link = connect(realmName(), ev);
}

function onClosed() {
  link = null;
  if (fatal) return leave(fatal);
  if (!playing) return ui.titleError(`Could not reach the world server${SERVER?.includes('localhost') ? '. Is npm run dev:server running?' : '.'} You can still practise alone.`);
  ui.banner('Lost the connection. Finding the way back');
  retry = Math.min(8, retry + 1);
  setTimeout(() => hello && playing && !link && void start({ ...hello, practice: false }), 400 * retry ** 1.5 + Math.random() * 400);
}

function leave(msg: string) {
  playing = false;
  input.release();
  document.getElementById('hud')!.hidden = true;
  ui.title(loadSave(), msg);
}

function reset() {
  for (const r of remotes.values()) drop(r);
  remotes.clear();
  pending = [];
  outbox = [];
  seq = 0;
  clock = null;
  me = null;
  cds = new Map();
  chanUntil = braceUntil = sparkUntil = 0;
  drag = { until: 0, seq: 0, by: 1 };
  leash = null;
  deadBy = null;
  ui.down(null);
  err.set(0, 0, 0);
}

function onMessage(m: ServerMsg) {
  switch (m.t) {
    case 's':
      return onSnapshot(m);
    case 'e':
      for (const e of m.e) onEvent(e);
      return;
    case 'welcome': {
      reset();
      retry = 0;
      fatal = '';
      myId = ui.myId = m.id;
      epochOff = m.epoch - Date.now();
      ui.roster = new Map(m.roster.map((r) => [r.id, r]));
      setBeacons(m.beacons);
      if (!solo) {
        const old = loadSave();
        const mine = ui.roster.get(m.id)!;
        const token = m.token ?? old?.token;
        if (token) localStorage.setItem(saveKey, JSON.stringify({ token, name: mine.name, el: hello!.el, look: hello!.look }));
      }
      ui.banner(null);
      if (!playing) {
        playing = true;
        input.yaw = facing = Math.PI;
        ui.enter();
        ui.free(!input.touch);
        input.grab();
        if (solo) ui.toast('Practice world. Nothing here is saved.');
      }
      myWick.setLook(hello!.look);
      refreshBanner();
      return;
    }
    case 'err':
      if (m.fatal) fatal = m.m;
      if (!playing) {
        link?.close();
        link = null;
        ui.titleError(m.m);
      } else if (m.fatal) {
        link?.close();
        link = null;
        leave(m.m);
      }
      return;
    case 'roster':
      for (const r of m.add ?? []) {
        ui.roster.set(r.id, r);
        remotes.get(r.id)?.wick?.setLook(r.look);
      }
      for (const id of m.del ?? []) ui.roster.delete(id);
      refreshBanner();
      ui.rosterChanged();
      return;
    case 'prog':
      if (ui.prog && m.p.lvl > ui.prog.lvl) {
        sfx('level');
        fx.overglow(myPos.x, myPos.y, myPos.z);
      }
      if (m.p.el !== myEl) {
        myEl = m.p.el;
        myWick.setElement(myEl);
        fx.burst(myEl, myPos.x, myPos.y + 1.6, myPos.z, 1.5);
      }
      myWick.setElement(myEl);
      return ui.progress(m.p);
    case 'guild':
      return ui.setGuild(m.g);
    case 'guilds':
      return ui.setGuilds(m.list);
    case 'invite':
      return ui.askGuild(m.id, m.name, m.from);
    case 'beacons':
      return setBeacons(m.list);
    case 'cap':
      return ui.capture(m.pct, m.state);
    case 'chat':
      return ui.chat(m.ch, m.m, m.from, m.tag);
    case 'toast':
      return ui.toast(m.m, m.k);
    case 'kill':
      ui.kill(m.a, m.b, m.streak);
      if (m.id === myId) sfx('kill');
      return;
    case 'died':
      deadBy = m.by;
      deadUntil = nowS() + m.wait;
      sfx('die');
      return;
    case 'duelask':
      return ui.askDuel(m.id, m.name);
    case 'duel':
      duelling = m.phase !== 'end';
      if (m.phase === 'count') {
        input.yaw = myPosFacingRing();
        ui.toast(`You and ${m.vs}`, 'big');
        for (let i = 0; i < 3; i++) setTimeout(() => sfx('count'), i * 1000);
      } else if (m.phase === 'fight') {
        ui.toast('Fight', 'big');
        sfx('kill');
      } else ui.toast(m.won ? 'You win' : `${m.vs} wins`, 'big');
      return;
    case 'boss':
      if (m.hp > 0 && !boss) sfx('growl');
      boss = m.hp > 0 ? m : null;
      if (!boss) ui.setBoss('', 0, '');
      return;
    case 'top':
      return ui.setTop(m.players);
  }
}

const myPosFacingRing = () => {
  // Whichever side you land on, look at your opponent once the first snapshot arrives.
  setTimeout(() => (input.yaw = Math.atan2(-myPos.x, 0.0001)), 150);
  return input.yaw;
};

function setBeacons(l: BeaconView[]) {
  beacons = new Map(l.map((b) => [b.key, b]));
  places.setOwners(l.map((b) => ({ key: b.key, col: GUILD_COLORS[b.col] })));
}
const bannerOf = (r?: RosterEntry) => (r?.tag ? GUILD_COLORS[r.col] : null);
function refreshBanner() {
  myWick.setBanner(bannerOf(ui.roster.get(myId)));
  for (const r of remotes.values()) r.wick?.setBanner(bannerOf(ui.roster.get(r.id)));
}

// ------------------------------------------------------------------ snapshots

function onSnapshot(s: Snapshot) {
  // Track the freshest packets; late ones only nudge the clock.
  const sample = s.n - performance.now();
  clock = clock === null ? sample : clock + (sample - clock) * (sample > clock ? 0.25 : 0.03);

  for (const [id, x, y, z, yaw, hp, el, flags] of s.p) {
    const r = remotes.get(id) ?? spawn(id, -1, 0, x, y, z);
    if (el !== r.el) {
      if (r.el >= 0) fx.burst(el, x, y + 1.6, z, 1);
      r.el = el;
      r.wick!.setElement(el);
    }
    push(r, s.n, x, y, z, yaw, hp, flags);
  }
  for (const [id, kind, x, y, z, yaw, hp, flags, rank] of s.m) push(remotes.get(id) ?? spawn(id, kind, rank, x, y, z), s.n, x, y, z, yaw, hp, flags);
  for (const r of remotes.values()) if (r.seen !== s.n) {
    drop(r);
    remotes.delete(r.id);
  }

  me = s.me;
  if (me.b[6] & F_DEAD ? false : deadBy !== null && nowS() > deadUntil - 0.5) {
    deadBy = null;
    ui.down(null);
  }
  const t = nowS();
  for (let i = 0; i < SLOTS; i++) syncCd(`${myEl}:${i}`, me.cd[cdAt(i)], t);
  syncCd('dodge', me.cd[4], t);
  if (me.a >= focusSeq) focus = me.fo;

  // Rewind to the server's truth, then replay what it has not seen yet.
  const was = { x: body.x, y: body.y, z: body.z };
  const [x, y, z, vx, vy, vz, f] = me.b;
  body = { x, y, z, vx, vy, vz, ground: !!(f & F_GROUND), glide: !!(f & F_GLIDE), swim: !!(f & F_SWIM) };
  pending = pending.filter((c) => c.seq > me!.a);
  if (!(f & F_DEAD)) for (const c of pending) advance(body, c);
  const dx = was.x - body.x;
  const dy = was.y - body.y;
  const dz = was.z - body.z;
  prev.x -= dx;
  prev.y -= dy;
  prev.z -= dz;
  if (Math.hypot(dx, dy, dz) > 6) err.set(0, 0, 0);
  else err.add(new THREE.Vector3(dx, dy, dz));
}

function syncCd(key: string, left: number, t: number) {
  const c = cds.get(key);
  if (!c) {
    if (left > 0) cds.set(key, { end: t + left, seq: 0 });
  } else if (me!.a >= c.seq) c.end = t + left;
}

const mods = (): Mods => ({
  speed: (me?.sp ?? 1) * (me && me.a < drag.seq && nowS() < drag.until ? drag.by : 1),
  locked: !!me?.lk, tide: myEl === TIDE, gale: myEl === GALE,
});

/** One predicted step. Mirrors Sim.runCmd. */
function advance(b: Body, c: LocalCmd) {
  const m = mods();
  if (c.kick) {
    if (c.cast === CAST_DODGE) applyImpulse(b, Math.hypot(c.mx, c.mz) > 0.1 ? Math.atan2(c.mx, c.mz) : c.yaw, DODGE.impulse, 0);
    else {
      const mv = MOVES[myEl][slotOf(c.cast)];
      if (mv.kind === 'dash') applyImpulse(b, c.ay, mv.impulse![0], mv.impulse![1]);
      else if (mv.kind === 'blink') applyBlink(b, c.ay, mv.range!, gen, fx.walls);
    }
  }
  stepBody(b, c, m, gen, fx.walls, STEP);
  if (leash) reel(b, leash);
}

/** Mirrors the server's tether, so being hauled back does not look like lag: past the end of the line, you are reeled in. */
function reel(b: Body, l: NonNullable<typeof leash>) {
  const holder = remotes.get(l.from);
  if (!holder || nowS() > l.until) return void (leash = null);
  const dx = holder.p.x - b.x;
  const dz = holder.p.z - b.z;
  const d = Math.hypot(dx, dz) || 0.001;
  if (d <= l.r) return;
  const toward = (b.vx * dx + b.vz * dz) / d;
  const want = Math.min(14, 4 + (d - l.r) * 6);
  if (toward >= want) return;
  b.vx += (dx / d) * (want - toward);
  b.vz += (dz / d) * (want - toward);
}

function spawn(id: number, mob: number, rank: number, x: number, y: number, z: number): Remote {
  const info = ui.roster.get(id);
  const r: Remote = {
    id, mob, buf: [], p: new THREE.Vector3(x, y, z), v: new THREE.Vector3(), yaw: 0, hp: 100, flags: 0, el: -1,
    wick: mob < 0 ? new Wick(info?.look ?? { c: 0, h: 0 }) : null, cr: mob >= 0 ? new Creature(mob, rank) : null,
    plate: new Plate(), seen: 0, step: 0,
  };
  r.wick?.setBanner(bannerOf(info));
  const root = (r.wick ?? r.cr)!.root;
  root.position.copy(r.p);
  scene.add(root, r.plate.sprite);
  remotes.set(id, r);
  return r;
}
function push(r: Remote, t: number, x: number, y: number, z: number, yaw: number, hp: number, flags: number) {
  const last = r.buf[r.buf.length - 1];
  // A teleport should not smear across the map.
  if (last && Math.hypot(last.x - x, last.z - z) > 9) r.buf.length = 0;
  r.buf.push({ t, x, y, z, yaw });
  if (r.buf.length > 14) r.buf.shift();
  r.hp = hp;
  r.flags = flags;
  r.seen = t;
}
function drop(r: Remote) {
  r.wick?.dispose();
  r.cr?.dispose();
  r.plate.dispose();
}

// --------------------------------------------------------------------- events

const at = new THREE.Vector3();
const posOf = (id: number): THREE.Vector3 | null => (id === myId ? at.copy(myPos) : remotes.has(id) ? at.copy(remotes.get(id)!.p) : null);
const distTo = (x: number, z: number) => Math.hypot(x - myPos.x, z - myPos.z);
const heightOf = (id: number) => {
  const r = remotes.get(id);
  return r && r.mob >= 0 ? MOBS[r.mob].height : 1.9;
};

function onEvent(e: Ev) {
  const [k, ...a] = e as [string, ...number[]];
  switch (k) {
    case 'c': {
      if (a[0] === myId) return; // already shown when we pressed the key
      const r = remotes.get(a[0]);
      if (!r) return;
      const el = Math.floor(a[1] / SLOTS);
      const yaw = r.buf.at(-1)?.yaw ?? r.yaw;
      if (a[1] !== 99) {
        const mv = moveAt(a[1]);
        r.wick?.cast(mv.pose, yaw, mv.channel ?? (mv.kind === 'counter' ? mv.ttl : undefined));
        castSound(el, a[1] % SLOTS ? 1 : 0, distTo(r.p.x, r.p.z));
      }
      fx.cast(a[1], r.p.x, r.p.y, r.p.z, yaw);
      return;
    }
    case 'j':
      return fx.shot(a[0], a[2], a[3], a[4], a[5], a[6], a[7], a[8]);
    case 'x':
      return fx.endShot(a[0], a[1], a[2], a[3], a[4] === 1);
    case 'z':
      if (a[2] === MOB_SLAM) sfx('slam', distTo(a[3], a[5]));
      else if (a[2] === MOB_LOB) setTimeout(() => sfx('slam', distTo(a[3], a[5]) + 10), a[9] * 1000);
      else if (a[2] < MOB_SPIT && moveAt(a[2]).kind === 'zone' && moveAt(a[2]).delay) setTimeout(() => sfx('thunder', distTo(a[3], a[5])), a[9] * 1000);
      return fx.zone(a[0], a[1], a[2], a[3], a[4], a[5], a[6], a[7], a[8], a[9], a[10]);
    case 'n':
      return fx.beam(a[0], a[1], a[2], a[3], a[4], a[5]);
    case 't':
      if (a[2] === myId && a[3] < MOB_SPIT && moveAt(a[3]).leash) leash = { id: a[0], from: a[1], r: moveAt(a[3]).leash!, until: nowS() + a[4] };
      return fx.tether(a[0], a[1], a[2], a[3], a[4]);
    case 'u':
      if (leash?.id === a[0]) leash = null;
      return fx.end(a[0]);
    case 'p':
      sfx(a[0] >= MOB_SPIT || moveAt(a[0]).kind !== 'recall' ? 'slam' : 'thunder', distTo(a[1], a[3]) + 8);
      return fx.pop(a[0], a[1], a[2], a[3], a[4]);
    case 'w':
      sfx('slam', distTo(a[1], a[2]) + 12);
      return fx.wall(a[1], a[2], a[3], a[4]);
    case 'd': {
      const p = posOf(a[0]);
      if (!p) return;
      p.y += heightOf(a[0]) + 0.2;
      if (a[0] === myId) {
        hurtK = Math.min(0.75, hurtK + 0.18 + a[1] / 90);
        fx.shake = Math.min(1, fx.shake + a[1] / 60);
        sfx('hurt');
        float(String(a[1]), p, 'me');
      } else {
        remotes.get(a[0])?.cr?.hit();
        if (a[2] === myId) {
          float(String(a[1]), p, '', a[3] >= 0 ? new THREE.Color(ELEMENTS[a[3]].pale).getStyle() : '');
          ui.hitMark();
          sfx('hit');
        }
      }
      return;
    }
    case 'h': {
      const p = posOf(a[0]);
      if (!p) return;
      fx.heal(p.x, p.y, p.z);
      if (a[0] === myId && a[1] > 0) {
        p.y += 2.1;
        float(`+${Math.round(a[1])}`, p, 'heal');
        sfx('heal');
      }
      return;
    }
    case 'l':
      return fx.lightning(a);
    case 'k': {
      const p = posOf(a[0]);
      const r = remotes.get(a[0]);
      if (!p) return;
      fx.death(p.x, p.y, p.z, r ? r.el : myEl, r && r.mob >= 0 && MOBS[r.mob].boss ? 3 : 1);
      if (a[1] === myId && r && r.mob >= 0) sfx('hit');
      return;
    }
    case 'r': {
      const p = posOf(a[0]);
      if (!p) return;
      const pair = [[0, 0], [VOLT, TIDE], [EMBER, TIDE], [GALE, EMBER], [STONE, TIDE], [TIDE, EMBER], [EMBER, EMBER]][a[1]];
      fx.reaction(p.x, p.y + 1, p.z, pair[0], pair[1]);
      p.y += heightOf(a[0]) + 0.7;
      float(REACTIONS[a[1]], p, 'rx', new THREE.Color(ELEMENTS[pair[0]].color).getStyle());
      return;
    }
    case 'a': {
      const r = remotes.get(a[0]);
      r?.cr?.begin(a[1]);
      if (r && [ACT_SLAM, ACT_NOVA, ACT_SWEEP, ACT_CALL, ACT_ERUPT].includes(a[1])) sfx('growl', distTo(r.p.x, r.p.z));
      if (r && (a[1] === ACT_RUSH || a[1] === ACT_DAZE)) sfx('slam', distTo(r.p.x, r.p.z) + 6);
      return;
    }
    case 'b':
      return fx.blink(a.slice(1, 4), a.slice(4, 7), a[7]);
    case 'o': {
      const p = posOf(a[0]);
      if (p) {
        fx.overglow(p.x, p.y, p.z);
        sfx('glow', distTo(p.x, p.z));
      }
    }
  }
}

// ---------------------------------------------------------------------- aiming

const fwd = new THREE.Vector3();
const right = new THREE.Vector3();
const aimP = new THREE.Vector3();
let aimAt: Remote | null = null;

function hostile(r: Remote): boolean {
  // The crosshair must not give away something lying buried.
  if (r.flags & (F_DEAD | F_HIDE)) return false;
  if (r.mob >= 0) return !duelling;
  if (duelling) return true;
  if (r.flags & F_SAFE || (me && me.b[6] & F_SAFE)) return false;
  const a = ui.roster.get(r.id)?.tag;
  return !a || a !== ui.roster.get(myId)?.tag;
}

/** Where the crosshair is pointing, nudged toward a target close to it. */
function findAim() {
  aimAt = null;
  let best = input.touch ? 0.16 : 0.055;
  const o = camera.position;
  for (const r of remotes.values()) {
    if (!hostile(r)) continue;
    const h = heightOf(r.id);
    const to = aimP.copy(r.p).setY(r.p.y + h * 0.55).sub(o);
    const d = to.length();
    if (d > 60 || d < camDist * 0.8) continue;
    const ang = Math.acos(clamp(to.dot(fwd) / d, -1, 1)) - (h * 0.32) / d;
    if (ang < best) {
      best = ang;
      aimAt = r;
    }
  }
  ui.lockOn(!!aimAt);
  if (aimAt) return;
  for (let t = camDist; t < 95; t += t < 30 ? 0.6 : 1.5) {
    aimP.copy(o).addScaledVector(fwd, t);
    if (aimP.y < gen.groundAt(aimP.x, aimP.z)) return;
  }
}

function aimFor(speed: number, gravity: number): { ay: number; ap: number; ad: number } {
  const sx = body.x;
  const sy = body.y + 1.25;
  const sz = body.z;
  let tx = aimP.x;
  let ty = aimP.y;
  let tz = aimP.z;
  if (aimAt) {
    // Lead a moving target: it is drawn slightly in the past, and shots take time.
    const d = Math.hypot(aimAt.p.x - sx, aimAt.p.z - sz);
    const lead = Math.min(0.6, (speed ? d / speed : 0) + 0.1) * 0.85;
    tx = aimAt.p.x + aimAt.v.x * lead;
    tz = aimAt.p.z + aimAt.v.z * lead;
    ty = aimAt.p.y + heightOf(aimAt.id) * 0.55;
  }
  const dx = tx - sx;
  const dy = ty - sy;
  const dz = tz - sz;
  const flat = Math.hypot(dx, dz) || 0.01;
  let ap = Math.atan2(dy, flat);
  if (gravity && speed) {
    // Lower of the two ballistic arcs; past maximum range, throw at 45 degrees.
    const v2 = speed * speed;
    const disc = v2 * v2 - gravity * (gravity * flat * flat + 2 * dy * v2);
    ap = disc > 0 ? Math.atan((v2 - Math.sqrt(disc)) / (gravity * flat)) : Math.PI / 4;
  }
  return { ay: Math.atan2(dx, dz), ap, ad: Math.hypot(dx, dy, dz) };
}

// ----------------------------------------------------------------- local player

function sampleStep() {
  const busy = !!ui.panelOpen || ui.chatOpen;
  const dead = !!me && (me.b[6] & F_DEAD) !== 0;
  const [ix, iy] = busy || dead ? [0, 0] : input.move();
  const fx0 = Math.sin(input.yaw);
  const fz0 = Math.cos(input.yaw);
  const q = (n: number) => Math.round(clamp(n, -1, 1) * 127) / 127;
  const mx = q(fx0 * iy - fz0 * ix);
  const mz = q(fz0 * iy + fx0 * ix);
  const t = nowS();
  focus = Math.min(100, focus + FOCUS_REGEN * STEP * (me && me.og > 0 ? 2.2 : 1));

  let cast = 0;
  let kick = false;
  let aim = { ay: input.yaw, ap: -input.pitch, ad: 20 };
  const ready = (k: string) => (cds.get(k)?.end ?? 0) <= t;
  if (dead) chanUntil = braceUntil = sparkUntil = 0;
  const holding = t < chanUntil;
  if (holding) {
    // A held beam follows the crosshair, so every step has to carry a true aim.
    aim = aimFor(0, 0);
    facing = aim.ay;
    aimUntil = t + 0.1;
    myWick.aim(aim.ay);
  }
  // While holding a beam or a brace, a button that was already down must not cut it short. A fresh press still can.
  const want = (slot: number) => (t < Math.max(chanUntil, braceUntil) ? input.tapped(slot) : input.wants(slot));
  if (!busy && !dead && me && !(me.lk && duelling)) {
    if (input.asked(CAST_ULT) && me.gl >= 100) {
      cast = CAST_ULT;
      input.took(CAST_ULT);
    } else if (input.asked(CAST_DODGE) && ready('dodge') && focus >= DODGE.cost && !me.lk && !body.swim) {
      cast = CAST_DODGE;
      kick = true;
      input.took(CAST_DODGE);
      cds.set('dodge', { end: t + DODGE.cd, seq: seq + 1 });
      focus -= DODGE.cost;
      chanUntil = braceUntil = drag.until = 0;
      fx.cast(99, body.x, body.y, body.z, Math.hypot(mx, mz) > 0.1 ? Math.atan2(mx, mz) : facing);
      sfx('jump');
      ui.castPulse(SLOTS);
    } else
      for (let slot = SLOTS - 1; slot >= 0; slot--) {
        const key = `${myEl}:${slot}`;
        const mv = MOVES[myEl][slot];
        if (!want(slot) || (ui.prog?.lvl ?? 1) < SLOT_LEVELS[slot] || !ready(key)) continue;
        // The trip back along a recall was paid for on the way out.
        const back = mv.kind === 'recall' && t < sparkUntil;
        if (!back && focus < mv.cost) continue;
        cast = castOf(slot);
        input.done(slot);
        aim = aimFor(flies(mv) ? mv.speed! : 0, mv.gravity ?? 0);
        if (mv.kind === 'dash' && !aimAt) aim.ay = Math.hypot(mx, mz) > 0.1 ? Math.atan2(mx, mz) : input.yaw;
        if (mv.kind === 'blink') aim.ay = Math.hypot(mx, mz) > 0.1 ? Math.atan2(mx, mz) : input.yaw;
        kick = mv.kind === 'dash' || mv.kind === 'blink';
        let cd = mv.cd * (me.og > 0 ? OVERGLOW.cdMul : 1);
        if (mv.kind === 'recall') {
          if (!back) cd = RECALL_LOCK;
          sparkUntil = back ? 0 : t + mv.ttl!;
        }
        cds.set(key, { end: t + cd, seq: seq + 1 });
        if (!back) {
          focus -= mv.cost;
          focusSeq = seq + 1;
        }
        chanUntil = mv.kind === 'beam' ? t + mv.channel! : 0;
        braceUntil = mv.kind === 'counter' ? t + mv.ttl! : 0;
        const held = Math.max(chanUntil, braceUntil) - t;
        drag = { until: t + Math.max(0, held), seq: seq + 1, by: mv.kind === 'beam' ? CHANNEL_SPEED : BRACE_SPEED };
        facing = aim.ay;
        aimUntil = t + 0.42;
        myWick.cast(mv.pose, aim.ay, held > 0 ? held : undefined);
        fx.cast(moveIndex(myEl, slot), myPos.x, myPos.y, myPos.z, aim.ay);
        // Draw our own beam at once; the server's pulses take over where it points.
        if (mv.kind === 'beam') fx.beam(myId, moveIndex(myEl, slot), body.x + Math.sin(aim.ay) * Math.cos(aim.ap) * mv.range!, body.y + 1.25 + Math.sin(aim.ap) * mv.range!, body.z + Math.cos(aim.ay) * Math.cos(aim.ap) * mv.range!, 0.5);
        castSound(myEl, slot ? 1 : 0);
        ui.castPulse(slot);
        break;
      }
  }
  if (t > aimUntil && Math.hypot(mx, mz) > 0.1) facing = Math.atan2(mx, mz);
  const btn = !busy && !dead && input.jump() ? BTN_JUMP : 0;

  // Standing still costs nothing: stop sending until something changes. A held beam is aimed by every step, so it keeps them coming.
  const idle = !mx && !mz && !btn && !cast && !holding && (body.ground || body.swim) && Math.hypot(body.vx, body.vy, body.vz) < 0.05;
  still = idle ? still + 1 : 0;
  prev = { x: body.x, y: body.y, z: body.z };
  if (still > 12) return;

  // Pass the aim through the wire format first so both sides step from identical numbers.
  const wire = packCmd({ seq: ++seq, mx, mz, yaw: facing, btn, cast, ...aim });
  const c: LocalCmd = { seq, mx, mz, yaw: wire[3] / 1000, btn, cast, ay: wire[6] / 1000, ap: wire[7] / 1000, ad: wire[8] / 10, kick };
  const air = !body.ground;
  if (!dead) advance(body, c);
  if (!air && !body.ground && btn) sfx('jump');
  pending.push(c);
  if (pending.length > 90) pending.shift();
  outbox.push(wire);
  if (outbox.length >= 2 || cast) flush();
}
function flush() {
  if (!outbox.length) return;
  send({ t: 'i', c: outbox });
  outbox = [];
}

// ------------------------------------------------------------------------ loop

let last = performance.now();
let time = 0;
let mapIn = 0;
let pingIn = 5;
let fps = 60;
let autoQ = (localStorage.getItem('ww.quality') ?? 'auto') === 'auto';
let slow = 0;
let stepDust = 0;

function frame(now: number) {
  requestAnimationFrame(frame);
  update(now);
}
/** Dev only: x, z, height above ground, yaw, pitch, and the character's distance ahead (0 hides it). */
let devCam: [number, number, number, number, number, number] | null = null;
function devFrame([x, z, up, yaw, pitch, ahead]: NonNullable<typeof devCam>, dt: number) {
  const y = Math.max(gen.groundAt(x, z), 0) + up;
  camera.position.set(x, y, z);
  camera.lookAt(x + Math.sin(yaw) * Math.cos(pitch), y + Math.sin(pitch), z + Math.cos(yaw) * Math.cos(pitch));
  const mx = x + Math.sin(yaw) * ahead;
  const mz = z + Math.cos(yaw) * ahead;
  myPos.set(mx, gen.groundAt(mx, mz), mz);
  myWick.root.visible = ahead > 0;
  myWick.root.position.copy(myPos);
  myWick.update(dt, { vx: 0, vy: 0, vz: 0, yaw: yaw + 0.4, flags: F_GROUND }, time);
}

const gaze = new THREE.Vector3();
function update(now: number) {
  const raw = (now - last) / 1000;
  // A timer and an animation frame can report times out of order; never step backwards.
  const dt = Math.max(0, Math.min(0.1, raw));
  last = now;
  time += dt;
  wind.value = time;
  if (raw > 0 && raw < 0.5) fps += (1 / Math.max(0.001, raw) - fps) * 0.04;
  tuneQuality(dt);

  if (import.meta.env.DEV && devCam) devFrame(devCam, dt);
  else if (playing) playFrame(dt);
  else titleFrame(dt);

  const night = sky.night;
  setNight(night);
  sky.update(playing ? Date.now() + epochOff : null, camera.position, myPos, camera.getWorldDirection(gaze), time);
  const left = terrain.update(myPos, camera.position, playing ? 5 : 14);
  far.update(myPos.x, myPos.z, playing ? 1.5 : 10);
  document.body.dataset.ready = left ? '' : '1';
  places.update(myPos.x, myPos.z, time);
  if (Math.random() < 0.5) fx.motes(camera.position, night);
  fx.update(dt, myPos);
  const el = ELEMENTS[myEl];
  lamp.color.setHex(el.color);
  lamp.position.set(myPos.x, myPos.y + 2.1, myPos.z);
  lamp.intensity = lerp(3, 17, night) * (me && me.og > 0 ? 2 : 1) * (deadBy ? 0 : 1);
  tickFloats(dt);

  post.render(sky);
}

function tuneQuality(dt: number) {
  if (!autoQ || document.hidden || !document.body.dataset.ready) return;
  slow = fps < 38 ? slow + dt : Math.max(0, slow - dt);
  if (slow > 4 && level !== 'low') {
    setLevel(level === 'high' ? 'medium' : 'low');
    slow = -4;
    fps = 60;
  }
}

function titleFrame(dt: number) {
  const y = gen.groundAt(0, 14);
  myPos.set(3.4, y, 17);
  myWick.root.visible = true;
  myWick.root.position.copy(myPos);
  const wide = innerWidth > 760;
  const sway = Math.sin(time * 0.25) * 0.5;
  myWick.update(dt, { vx: 0, vy: 0, vz: 0, yaw: 0.25 + sway * 0.3, flags: F_GROUND }, time);
  camera.position.set(wide ? 1.7 + sway : 3.4 + sway * 0.5, y + 1.9, wide ? 22.6 : 23.5);
  camera.lookAt(wide ? 1.4 : 3.4, y + (wide ? 2.1 : 0.4), 14);
}

const tmp = new THREE.Vector3();
function playFrame(dt: number) {
  acc = Math.min(acc + dt, STEP * 6);
  while (acc >= STEP) {
    acc -= STEP;
    if (me) sampleStep();
  }
  pingIn -= dt;
  if (pingIn < 0) {
    pingIn = 5;
    flush();
    send({ t: 'ping', c: Math.round(performance.now()) });
  }

  const k = acc / STEP;
  err.multiplyScalar(Math.exp(-dt * 11));
  const px = lerp(prev.x, body.x, k) + err.x;
  const py = lerp(prev.y, body.y, k) + err.y;
  const pz = lerp(prev.z, body.z, k) + err.z;
  myPos.set(px, Math.max(py, gen.groundAt(px, pz) - 0.05), pz);
  const flags = me ? me.b[6] : F_GROUND;
  const live = (flags & ~(F_GROUND | F_GLIDE | F_SWIM)) | (body.ground ? F_GROUND : 0) | (body.glide ? F_GLIDE : 0) | (body.swim ? F_SWIM : 0);
  myWick.root.position.copy(myPos);
  myWick.update(dt, { vx: body.vx, vy: body.vy, vz: body.vz, yaw: facing, flags: live }, time);
  statusFx(myId, live, myPos, dt, 1.9);
  if (body.ground && Math.hypot(body.vx, body.vz) > 4) {
    stepDust += dt * Math.hypot(body.vx, body.vz);
    if (stepDust > 2.4) {
      stepDust = 0;
      fx.steps(myPos.x, myPos.y, myPos.z, myPos.y < 0.3);
    }
  }

  // Everyone else is drawn a tenth of a second in the past, between two known positions.
  const rt = performance.now() + (clock ?? 0) - 105;
  for (const r of remotes.values()) drawRemote(r, rt, dt);

  // Camera
  const cp = Math.cos(input.pitch);
  fwd.set(Math.sin(input.yaw) * cp, -Math.sin(input.pitch), Math.cos(input.yaw) * cp);
  right.set(-Math.cos(input.yaw), 0, Math.sin(input.yaw));
  tmp.copy(myPos).addScaledVector(right, 0.95 * Math.min(1, camera.aspect / 1.2));
  tmp.y += 1.85;
  let d = camDist;
  for (let t = 0.8; t <= camDist; t += 0.4) {
    const x = tmp.x - fwd.x * t;
    const y = tmp.y - fwd.y * t;
    const z = tmp.z - fwd.z * t;
    if (y < Math.max(gen.groundAt(x, z), -0.1) + 0.35) {
      d = Math.max(1, t - 0.4);
      break;
    }
  }
  curDist += (d - curDist) * (d < curDist ? 1 : 1 - Math.exp(-dt * 6));
  camera.position.copy(tmp).addScaledVector(fwd, -curDist);
  const s = fx.shake * fx.shake * 0.35;
  camera.position.x += (Math.random() - 0.5) * s;
  camera.position.y += (Math.random() - 0.5) * s;
  camera.lookAt(camera.position.x + fwd.x, camera.position.y + fwd.y, camera.position.z + fwd.z);
  camera.updateMatrixWorld();
  myWick.root.visible = curDist > 1.6;
  findAim();

  hud(dt);
}
let curDist = 6.4;

function statusFx(id: number, flags: number, p: THREE.Vector3, dt: number, height: number) {
  if (flags & F_DEAD) return;
  const often = Math.random() < dt * 30;
  if (flags & F_MARK) fx.brand(id, p.x, p.y + height, p.z);
  if (flags & F_BRACE) fx.grit(p.x, p.y, p.z);
  if (flags & F_BURN && often) fx.embers(p.x, p.y, p.z);
  if (flags & F_SOAK && often) fx.drips(p.x, p.y, p.z);
  if (flags & F_OVERGLOW) fx.aura(p.x, p.y, p.z);
}

function drawRemote(r: Remote, rt: number, dt: number) {
  const b = r.buf;
  while (b.length > 2 && b[1].t <= rt) b.shift();
  const a = b[0];
  const c = b[1] ?? a;
  const span = c.t - a.t;
  const k = span > 0 ? clamp((rt - a.t) / span, 0, 1.6) : 1;
  tmp.set(lerp(a.x, c.x, k), lerp(a.y, c.y, k), lerp(a.z, c.z, k));
  if (dt > 0) r.v.lerp(at.copy(tmp).sub(r.p).divideScalar(dt), Math.min(1, dt * 14));
  r.p.copy(tmp);
  let dy = (c.yaw - r.yaw) % (Math.PI * 2);
  if (dy > Math.PI) dy -= Math.PI * 2;
  if (dy < -Math.PI) dy += Math.PI * 2;
  r.yaw += dy * Math.min(1, dt * 12);
  const speed = Math.hypot(r.v.x, r.v.z);
  const dist = distTo(r.p.x, r.p.z);
  statusFx(r.id, r.flags, r.p, dt, heightOf(r.id));
  if (r.wick) {
    r.wick.root.position.copy(r.p);
    r.wick.update(dt, { vx: r.v.x, vy: r.v.y, vz: r.v.z, yaw: c.yaw, flags: r.flags }, time);
    const info = ui.roster.get(r.id);
    const mate = !!info?.tag && info.tag === ui.roster.get(myId)?.tag;
    r.plate.set(info?.name ?? '', info?.tag ?? '', '#' + (GUILD_COLORS[info?.col ?? 0] ?? 0).toString(16).padStart(6, '0'), r.hp, mate ? '#6fd89a' : hostile(r) ? '#e5533a' : '#ffd98a', true);
    r.plate.sprite.position.set(r.p.x, r.p.y + 2.65, r.p.z);
    r.plate.sprite.visible = dist < 70 && !(r.flags & F_DEAD);
  } else {
    const def = MOBS[r.mob];
    r.cr!.root.position.copy(r.p);
    r.cr!.root.rotation.y = r.yaw;
    r.cr!.update(dt, speed, r.flags, time);
    r.plate.set(r.mob === DUMMY ? '' : def.name, '', '#fff', r.hp, '#ff5fa2', r.hp < 100);
    r.plate.sprite.position.set(r.p.x, r.p.y + def.height + 0.7, r.p.z);
    // Bosses have the bar at the top of the screen, and a name over something buried would give it away.
    r.plate.sprite.visible = dist < 40 && r.hp < 100 && !def.boss && !(r.flags & F_HIDE);
  }
  // Keep names readable at range.
  const s = clamp(dist / 14, 0.85, 2.6);
  r.plate.sprite.scale.set(2.5 * s, 0.656 * s, 1);
}

let promptIn = 0;
let promptText: string | null = null;
function hud(dt: number) {
  if (!me) return;
  hurtK = Math.max(0, hurtK - dt * 1.6);
  ui.hurt(Math.max(hurtK, me.hp > 0 && me.hp / me.mh < 0.3 ? 0.3 + Math.sin(time * 5) * 0.1 : 0));
  const t = nowS();
  const og = me.og > 0 ? OVERGLOW.cdMul : 1;
  const pairs = MOVES[myEl].map((m, i) => [Math.max(0, (cds.get(`${myEl}:${i}`)?.end ?? 0) - t), m.cd * og] as [number, number]);
  pairs.push([Math.max(0, (cds.get('dodge')?.end ?? 0) - t), DODGE.cd]);
  ui.vitals(me, focus, myEl, pairs, t < sparkUntil ? MOVES[myEl].findIndex((m) => m.kind === 'recall') : -1);
  if (deadBy !== null) ui.down(deadBy, deadUntil - t);
  if (boss) {
    const d = distTo(boss.x, boss.z);
    ui.setBoss(boss.name, boss.hp, d > 60 ? `${Math.round(d)} m away at ${boss.place}` : '');
  }

  promptIn -= dt;
  if (promptIn <= 0) {
    promptIn = 0.2;
    const m: Landmark | undefined = gen.landmarksNear(myPos.x, myPos.z, 8)[0];
    promptText = null;
    if (m?.kind === 'shrine') promptText = (ui.prog?.att ?? 0) & (1 << m.el) ? `Rest at the ${ELEMENTS[m.el].name} shrine` : `Learn ${ELEMENTS[m.el].name}`;
    const near = gen.landmarksNear(myPos.x, myPos.z, 30)[0];
    ui.setPlace(inHearth(myPos.x, myPos.z) ? 'The Hearth' : inRing(myPos.x, myPos.z) ? 'The Ring' : near ? near.name : BIOMES[gen.climate(myPos.x, myPos.z).biome]);
  }
  ui.tick(promptText);

  mapIn -= dt;
  if (mapIn <= 0) {
    mapIn = 0.09;
    const people = [...remotes.values()].filter((r) => r.mob < 0).map((r) => ({ x: r.p.x, z: r.p.z, color: hostile(r) ? '#e5533a' : '#6fd89a' }));
    const s = { x: myPos.x, z: myPos.z, yaw: input.yaw, owners: new Map([...beacons].map(([key, b]) => [key, { col: GUILD_COLORS[b.col], tag: b.tag }])), people, boss };
    worldMap.draw(ui.mini, s, 210, false, 1);
    if (ui.mapCanvas) worldMap.draw(ui.mapCanvas, s, 720, true, 3);
  }
}

// ----------------------------------------------------------------------- start

const savedQ = localStorage.getItem('ww.quality');
setLevel(savedQ && savedQ in LEVELS ? savedQ : input.touch ? 'medium' : 'high');
ui.title(loadSave());
requestAnimationFrame(frame);

if (import.meta.env.DEV)
  Object.assign(window, {
    __ww: {
      get state() {
        return { boss, playing, myId, me, body, pos: myPos.toArray(), fps, level, remotes: [...remotes.values()].map((r) => ({ id: r.id, mob: r.mob, hp: r.hp, flags: r.flags, x: r.p.x, z: r.p.z })), err: err.length(), pending: pending.length, calls: renderer.info.render };
      },
      input,
      ui,
      sky,
      post,
      gen,
      send,
      /** Drive the game from a timer, for test browsers that pause animation frames in the background. */
      pump: () => setInterval(() => update(performance.now()), 16),
      cam(...a: number[]) {
        devCam = a.length ? (a as NonNullable<typeof devCam>) : null;
      },
      /** Average milliseconds per frame, waiting for the GPU to finish each one. */
      bench(n = 60) {
        const gl = renderer.getContext();
        const px = new Uint8Array(4);
        const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        sync();
        const t0 = performance.now();
        for (let i = 0; i < n; i++) {
          update(performance.now());
          sync();
        }
        return +((performance.now() - t0) / n).toFixed(2);
      },
      setLevel,
      setDetail,
      look(yaw: number, pitch = 0.16) {
        input.yaw = yaw;
        input.pitch = pitch;
      },
      /** Tap a move slot (0 to 5), as a key press would. */
      tap(slot: number) {
        input.press(slot);
        setTimeout(() => input.unpress(slot), 60);
      },
      fx,
      /** The practice world's own simulation, once one has started: spawn creatures, set levels, poke at state. */
      sim: null as unknown,
    },
  });
// Dev only: catch the practice simulation as it first ticks, so it can be driven from the console.
if (import.meta.env.DEV)
  void import('../../server/sim.ts').then(({ Sim }) => {
    const tick = Sim.prototype.tick;
    Sim.prototype.tick = function (dt: number) {
      (window as unknown as { __ww: { sim: unknown } }).__ww.sim = this;
      return tick.call(this, dt);
    };
  });
