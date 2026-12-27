import { readLocal, writeLocal } from './storage.ts';
import '@fontsource/londrina-solid/latin-400.css';
import '@fontsource/londrina-solid/latin-900.css';
import '@fontsource/alegreya-sans/latin-500.css';
import '@fontsource/alegreya-sans/latin-700.css';
import './style.css';
import * as THREE from 'three';
import { DRIVE_GOAL, FACTIONS } from '../../shared/factions.ts';
import { ACT_CALL, ACT_DAZE, ACT_ERUPT, ACT_NOVA, ACT_RUSH, ACT_SLAM, ACT_SWEEP, DUMMY, MOBS } from '../../shared/mobs.ts';
import {
  BRACE_SPEED, CAST_DODGE, CAST_ULT, castOf, CHANNEL_SPEED, DODGE, ELEMENTS, EMBER, flies, FOCUS_REGEN, GALE, MOB_LOB, MOB_SLAM, MOB_SPIT, moveAt, moveIndex,
  MOVES, OVERGLOW, REACTIONS, RECALL_LOCK, SLOT_LEVELS, slotOf, SLOTS, STONE, TIDE, VOLT,
} from '../../shared/moves.ts';
import { clamp, lerp } from '../../shared/noise.ts';
import { applyBlink, applyImpulse, BTN_AIM, BTN_JUMP, newBody, stepBody, STEP, type Body, type Mods } from '../../shared/physics.ts';
import {
  cdAt, F_BRACE, F_BURN, F_DEAD, F_GLIDE, F_GROUND, F_HIDE, F_MARK, F_OVERGLOW, F_SAFE, F_SOAK, F_SWIM, GUILD_COLORS, MAX_CMDS, PROTOCOL, quantCmd, REWIND_MAX_MS,
  type BeaconView, type ClientMsg, type Ev, type MeState, type RosterEntry, type ServerMsg, type SnapView,
} from '../../shared/protocol.ts';
import { turnTo } from '../../shared/track.ts';
import { BIOMES, HEARTH_Y, inHearth, inRing, realmSeed, WorldGen, type Landmark } from '../../shared/world.ts';
import { castSound, setNight, sfx, unlock } from './audio.ts';
import { Creature } from './creatures.ts';
import { restoreDetail, setDetail } from './detail.ts';
import { FarLand } from './far.ts';
import { FirstLight } from './first-light.ts';
import { Fx } from './fx.ts';
import { wind } from './geo.ts';
import * as account from './account.ts';
import { Input } from './input.ts';
import { Ghost, Playout } from './interp.ts';
import { joinWorld } from './join.ts';
import { LanternRun } from './lantern-run.ts';
import { WorldMap } from './map.ts';
import { connect, practice, realmName, SERVER, shaping, traffic, type Link } from './net.ts';
import { isClean } from './netsim.ts';
import { Places } from './places.ts';
import { Post } from './post.ts';
import { Predictor, type PredCmd } from './predict.ts';
import { filmSize } from './resolution.ts';
import { captureError, initSentry } from './sentry.ts';
import { MoonGate, frameSchool } from './school-scene.ts';
import { Sky } from './sky.ts';
import { Skywatch } from './skywatch.ts';
import { AutoQuality, budget, graphics, graphicsLink, isMacSafari, preset, profile, renderRatio, traceMode, type Device, type Level } from './graphics.ts';
import { Terrain } from './terrain.ts';
import { Ui, type Saved, type StartOptions } from './ui.ts';
import { Wick } from './wick.ts';

// ------------------------------------------------------------------ renderer

initSentry('wickwild', realmName());
const canvas = document.getElementById('view') as HTMLCanvasElement;
const lite = new URLSearchParams(location.search).get('lite') === '1';
const macSafari = isMacSafari(navigator.userAgent, navigator.maxTouchPoints || 0);
// The picture is smoothed and toned in post.ts, so the canvas itself needs neither.
function createRenderer() {
  try {
    return new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  } catch (error) {
    document.getElementById('boot-status')!.textContent =
      'The 3D world needs WebGL 2. Try opening this link in your device’s main browser or watch the film here.';
    throw error;
  }
}
const renderer = createRenderer();
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
const scene = new THREE.Scene();
const FOV = 62;
const camera = new THREE.PerspectiveCamera(FOV, 1, 0.15, 2600);
const post = new Post(renderer, scene, camera, !lite);

const gl = renderer.getContext() as WebGL2RenderingContext;
const device: Device = {
  touch: matchMedia('(pointer: coarse)').matches,
  macSafari,
  cores: navigator.hardwareConcurrency || 4,
  memory: (navigator as Navigator & { deviceMemory?: number }).deviceMemory,
  maxSize: Math.min(renderer.capabilities.maxTextureSize, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)),
  hdr: post.hdr,
  samples: post.hdr && !macSafari ? Array.from(gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES) ?? []) : [],
};
const limits = budget(device);
let auto = new AutoQuality(device);
let selection = preset(lite ? 'low' : readLocal('ww.quality'));
let trace = traceMode(lite ? 'off' : readLocal('ww.trace'));
let level: Level = selection === 'auto' ? auto.level : selection;
let settings = profile(level, trace, device);
const skywatch = new Skywatch(canvas);

const gen = new WorldGen(realmSeed(realmName()), 900);
const sky = new Sky(scene);
const terrain = new Terrain(scene, gen, settings);
const far = new FarLand(scene, gen, (x, z, h, out) => terrain.distant(x, z, h, out));
const places = new Places(scene, gen);
const lanternRun = new LanternRun(scene);
let gate: MoonGate | undefined;
function lightGate(streak: number) {
  if (!gate) {
    gate = new MoonGate();
    scene.add(gate.root);
  }
  gate.root.visible = true;
  gate.light(streak);
}
let recordingSize: ReturnType<typeof filmSize> | undefined;
const firstLight = new FirstLight(scene, (active) => {
  recordingSize = active ? filmSize(innerHeight > innerWidth) : undefined;
  canvas.style.objectFit = active ? 'contain' : '';
  resize();
});
const worldMap = new WorldMap(gen);

function resize() {
  const w = recordingSize?.width ?? Math.max(1, innerWidth);
  const h = recordingSize?.height ?? Math.max(1, innerHeight);
  const scale = selection === 'auto' ? auto.scale : 1;
  const ratio = recordingSize ? 1 : renderRatio(w, h, devicePixelRatio, level, scale, device);
  renderer.setDrawingBufferSize(w, h, ratio);
  post.setSize(Math.max(1, Math.floor(w * ratio)), Math.max(1, Math.floor(h * ratio)));
  camera.aspect = w / h;
  // Upright phones see a thin slice of the world, so give them a taller one.
  camera.fov = w < h ? 76 : FOV;
  camera.updateProjectionMatrix();
  fx.scale.value = (h * ratio) / (2 * Math.tan((camera.fov * Math.PI) / 360));
}
function setLevel(q: string) {
  selection = preset(q);
  if (selection === 'auto') auto = new AutoQuality(device);
  applyGraphics();
}

function applyGraphics() {
  const next = selection === 'auto' ? auto.level : selection;
  const q = profile(next, trace, device);
  settings = q;
  if (level !== next) terrain.setQuality(q);
  level = next;
  sky.setShadows(q.shadow, q.span);
  sky.setDetail(q.rich);
  post.setQuality(q);
  setDetail(1, Math.min(renderer.capabilities.getMaxAnisotropy() || 1, q.aniso), limits.tile, macSafari ? 2 : 4);
  far.inner.value = (q.view - .4) * 64;
  resize();
}

function graphicsStatus() {
  const mode = lite ? 'Lite · ' : selection === 'auto' ? 'Auto · ' : '';
  const rays = device.hdr ? settings.trace ? 'Rays on' : 'Rays off' : 'Rays unavailable';
  return mode + graphics[level] + ' · ' + limits.tile + 'px textures · ' + rays;
}

// --------------------------------------------------------------------- state

interface Remote {
  id: number;
  mob: number; // -1 for players
  /** where the server last said it was, and where that puts it at the moment being drawn */
  ghost: Ghost;
  /** the way it faced in the latest snapshot */
  heading: number;
  p: THREE.Vector3;
  v: THREE.Vector3;
  yaw: number;
  hp: number;
  flags: number;
  el: number;
  wick: Wick | null;
  cr: Creature | null;
  plate: Plate;
}

let link: Link | null = null;
let playing = false;
let solo = false;
let myId = 0;
let me: MeState | null = null;
// Our own character runs ahead of the server (predict.ts); everyone else is drawn from its snapshots (interp.ts).
const pred = new Predictor(advance, newBody(0, HEARTH_Y, 14));
const body = pred.body;
const playout = new Playout();
/** Server time of the latest snapshot, ms. */
let known = 0;
/** Commands sampled but not yet handed to the socket, with our clock and the moment being drawn when the last was sampled. */
const outbox: PredCmd[] = [];
let outClock = 0;
let outView = 0;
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
let epochOff = 0;
let deadUntil = 0;
let deadBy: string | null = null;
let deadDropped = 0;
let hurtK = 0;
let hitStop = 0;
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
  // What is painted now. Compared field by field: this runs for every nameplate on every frame.
  private name: string | null = null;
  private tag = '';
  private tagCol = 0;
  private hp = 0;
  private bar = '';
  private showBar = false;
  constructor() {
    this.cv.width = 320;
    this.cv.height = 84;
    this.tex = new THREE.CanvasTexture(this.cv);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tex, transparent: true, depthWrite: false, fog: false, toneMapped: false }));
    this.sprite.scale.set(2.5, 0.656, 1);
    this.sprite.renderOrder = 6;
  }
  set(name: string, tag: string, tagCol: number, hp: number, bar: string, showBar: boolean) {
    if (name === this.name && tag === this.tag && tagCol === this.tagCol && hp === this.hp && bar === this.bar && showBar === this.showBar) return;
    this.name = name;
    this.tag = tag;
    this.tagCol = tagCol;
    this.hp = hp;
    this.bar = bar;
    this.showBar = showBar;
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
    for (const [s, c] of [[full, '#' + tagCol.toString(16).padStart(6, '0')], [name, '#fffaf0']]) {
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
    watch: () => { if (!link && !playing) firstLight.open(sky); },
    skywatch: () => { if (!link && !playing) skywatch.open(); },
    graphicsStatus,
    exitLite: lite ? graphicsLink(location.href, false) : undefined,
    rays: post.hdr,
    trace: mode => {
      trace = mode;
      applyGraphics();
    },
    preview(el, look) {
      myWick.setElement(el);
      myWick.setLook(look);
      myEl = el;
    },
    resume: () => playing && !ui.panelOpen && !ui.chatOpen && input.grab(),
    quality: setLevel,
    sens: (v) => {
      input.sens = v;
      writeLocal('ww.sens', String(v));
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
    account: account.strip,
  },
  matchMedia('(pointer: coarse)').matches,
);

let camDist = 6.4;
const input: Input = new Input(canvas, {
  key(code, e) {
    if (graphicsPaused) return;
    unlock();
    if (!playing || hello?.school) return;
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
      case 'KeyP':
        showNet(!netOn);
        break;
      case 'Digit1': case 'Digit2': case 'Digit3': case 'Digit4': case 'Digit5':
        pickElement(Number(code[5]) - 1);
        break;
    }
  },
  busy: () => graphicsPaused || !playing || !!hello?.school || !!ui.panelOpen || ui.chatOpen,
  look: () => {},
  zoom: (d) => (camDist = clamp(camDist + d * 0.7, 3.5, 11)),
  lock: (on) => {
    if (!playing) return;
    ui.free(!on && !ui.panelOpen && !ui.chatOpen);
    if (on && !input.locked && !input.touch) ui.toast('Drag to aim. Click to cast.');
  },
});
addEventListener('pointerdown', unlock);
let graphicsPaused = false;
const paused = document.getElementById('graphics-paused')!;
paused.querySelector('a')!.href = graphicsLink(location.href, true);
canvas.addEventListener('webglcontextlost', e => {
  e.preventDefault();
  graphicsPaused = true;
  input.release();
  paused.hidden = false;
  captureError(new Error('WebGL context lost'), { surface: 'wickwild', realm: realmName() });
});
// Three registers its restoration handler when creating the renderer, before
// this one. Resume the same run and discard the time spent without a GPU.
canvas.addEventListener('webglcontextrestored', () => {
  restoreDetail();
  applyGraphics();
  last = performance.now();
  paused.hidden = true;
  graphicsPaused = false;
});
addEventListener('resize', resize);
addEventListener('beforeunload', (e) => {
  if (playing && !solo && ui.inCombat()) {
    e.preventDefault();
    e.returnValue = '';
  }
});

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
    return JSON.parse(readLocal(saveKey) ?? 'null');
  } catch {
    return null;
  }
};
/** What the title screen offers: the signed-in account's Wick if there is one, else this browser's guest. */
const titleSave = () => account.titleSave(loadSave());
let hello: StartOptions | null = null;
let retry = 0;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let fatal = '';

function start(o: StartOptions) {
  unlock();
  clearTimeout(retryTimer);
  fatal = '';
  hello = o;
  solo = o.practice || !!o.school;
  link?.close();
  const guest = solo ? null : loadSave();
  link = joinWorld(
    { t: 'hello', v: PROTOCOL, name: o.name, el: o.el, look: o.look, token: guest?.token },
    solo ? null : account.pass(guest),
    solo ? ev => practice(ev, o.school ? {
      banner: o.banner, rush: o.rush, streak: lightGate,
      cast: () => { input.press(0); input.unpress(0); },
      exit: () => leave(''),
    } : undefined) : ev => connect(realmName(), ev),
    {
      message: onMessage,
      snapshot: onSnapshot,
      closed(reason) {
        link = null;
        if (solo) return ui.titleError('The practice world did not load. Check your connection and try again.');
        if (!playing && reason === 'account') return ui.titleError('Your account could not be reached. Try again, or sign out to play as a guest.');
        onClosed();
      },
    },
  );
}

function onClosed() {
  if (fatal) return leave(fatal);
  if (!playing) return ui.titleError(`Could not reach the world server${SERVER?.includes('localhost') ? '. Is npm run dev:server running?' : '.'} You can still practise alone.`);
  ui.banner('Lost the connection. Finding the way back');
  // Try again at once, then less and less often. The server keeps our place for a while, so a quick return carries on.
  retry = Math.min(8, retry + 1);
  retryTimer = setTimeout(() => hello && playing && !solo && !link && start(hello), 250 * (retry - 1) ** 1.7 + Math.random() * 300);
}

function leave(msg: string) {
  clearTimeout(retryTimer);
  link?.close();
  link = null;
  playing = false;
  input.release();
  const previous = solo ? hello : null;
  if (previous?.school) {
    input.pitch = 0.16;
    if (gate) gate.root.visible = false;
    sky.phase = 0.74;
  }
  hello = null;
  ui.close();
  if (ui.chatOpen) ui.closeChat();
  ui.prog = null;
  reset();
  numbers.replaceChildren();
  floats.length = 0;
  document.getElementById('touch')!.hidden = true;
  document.getElementById('hud')!.hidden = true;
  ui.title(titleSave(), msg, previous ?? undefined);
}

function reset() {
  for (const r of remotes.values()) drop(r);
  remotes.clear();
  pred.reset(body.x, body.y, body.z);
  outbox.length = 0;
  seq = focusSeq = 0;
  playout.reset();
  known = 0;
  rtt = NaN;
  me = null;
  cds = new Map();
  chanUntil = braceUntil = sparkUntil = 0;
  drag = { until: 0, seq: 0, by: 1 };
  leash = null;
  duelling = false;
  deadBy = null;
  deadDropped = 0;
  ui.setCombat(0);
  ui.down(null);
  fx.clearDrops();
}

function onMessage(m: ServerMsg, accepted: account.Pass | null) {
  switch (m.t) {
    case 'pong': {
      // The quicker of the last few trips is the connection; the rest is this machine being busy.
      const took = performance.now() - m.c;
      rtt = took < rtt || !(pongs++ % 4) || Number.isNaN(rtt) ? took : rtt;
      return;
    }
    case 'e':
      for (const e of m.e) onEvent(e);
      return;
    case 'welcome': {
      reset();
      retry = 0;
      fatal = '';
      myId = ui.myId = m.id;
      ui.setRealmFeatures(m.features);
      epochOff = m.epoch - Date.now();
      ui.roster = new Map(m.roster.map((r) => [r.id, r]));
      setBeacons(m.beacons);
      if (m.drops?.length) fx.addDrops(m.drops);
      if (!solo && !account.joined({ name: ui.roster.get(m.id)!.name, el: hello!.el, look: hello!.look }, saveKey, accepted)) {
        const old = loadSave();
        const mine = ui.roster.get(m.id)!;
        const token = m.token ?? old?.token;
        if (token && !writeLocal(saveKey, JSON.stringify({ token, name: mine.name, el: hello!.el, look: hello!.look })))
          ui.toast('Storage unavailable. Your guest save lasts only in this tab.', 'bad');
      }
      ui.banner(null);
      if (!playing) {
        playing = true;
        input.yaw = facing = Math.PI;
        ui.enter(solo ? () => leave('') : undefined);
        if (hello?.school) {
          input.release();
          input.pitch = 0.07;
        } else {
          ui.free(!input.touch);
          input.grab();
          if (solo) {
            const house = FACTIONS.find(f => f.tag === hello?.banner);
            if (house) send({ t: 'guild', op: 'enlist', id: house.id });
            ui.toast('Run through the gold hoop to start a timed lap.');
          }
        }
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
        if (r.id === myId && r.tag && !ui.roster.get(myId)?.tag) {
          sfx('enlist');
          fx.flourish(myPos, GUILD_COLORS[r.col], true);
        }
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
      if (m.g?.drive !== undefined && ui.guild?.id === m.g.id && ui.guild.drive !== undefined
        && Math.floor(m.g.drive / DRIVE_GOAL) > Math.floor(ui.guild.drive / DRIVE_GOAL)) {
        sfx('milestone');
        fx.flourish(myPos, GUILD_COLORS[m.g.col], true);
      }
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
      deadDropped = m.dropped ?? 0;
      deadUntil = nowS() + m.wait;
      ui.setCombat(0);
      sfx('die');
      return;
    case 'combat':
      return ui.setCombat(m.secs);
    case 'drops':
      if (m.add?.length) fx.addDrops(m.add);
      if (m.del?.length) fx.delDrops(m.del);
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

const CD_KEYS = MOVES.map((set, el) => set.map((_, i) => `${el}:${i}`));

function onSnapshot(s: SnapView, at: number) {
  playout.arrive(s.time, s.prev, at);
  known = s.time;

  for (const id of s.gone) {
    const r = remotes.get(id);
    if (!r) continue;
    drop(r);
    remotes.delete(id);
  }
  // Only what changed is listed. Anyone not mentioned is exactly where they were.
  for (const e of s.changed) {
    const r = remotes.get(e.id) ?? spawn(e.id, e.kind, e.rank, e.x, e.y, e.z, e.yaw);
    if (r.wick && e.el !== r.el) {
      if (r.el >= 0) fx.burst(e.el, e.x, e.y + 1.6, e.z, 1);
      r.el = e.el;
      r.wick.setElement(e.el);
    }
    if (e.moved === s.time) r.ghost.push(s.time, e.x, e.y, e.z, e.yaw, e.fresh ? -Infinity : s.prev);
    r.heading = e.yaw;
    r.hp = e.hp;
    r.flags = e.flags;
  }

  me = s.me;
  const f = me.b[6];
  const dead = (f & F_DEAD) !== 0;
  if (!dead && deadBy !== null && nowS() > deadUntil - 0.5) {
    deadBy = null;
    ui.down(null);
  }
  const t = nowS();
  for (let i = 0; i < SLOTS; i++) syncCd(CD_KEYS[myEl][i], me.cd[cdAt(i)], t);
  syncCd('dodge', me.cd[4], t);
  if (me.a >= focusSeq) focus = me.fo;

  // Check our guess against the server's answer; if it was wrong, go back to the answer and replay what it has not seen.
  pred.server(me.a, me.b[0], me.b[1], me.b[2], me.b[3], me.b[4], me.b[5], (f & F_GROUND) !== 0, (f & F_GLIDE) !== 0, (f & F_SWIM) !== 0, dead);
}

function syncCd(key: string, left: number, t: number) {
  const c = cds.get(key);
  if (!c) {
    if (left > 0) cds.set(key, { end: t + left, seq: 0 });
  } else if (me!.a >= c.seq) c.end = t + left;
}

const modsNow: Mods = { speed: 1, locked: false, tide: false, gale: false };
function mods(): Mods {
  modsNow.speed = (me?.sp ?? 1) * (me && me.a < drag.seq && nowS() < drag.until ? drag.by : 1);
  modsNow.locked = !!me?.lk;
  modsNow.tide = myEl === TIDE;
  modsNow.gale = myEl === GALE;
  return modsNow;
}

/** One predicted step. Mirrors Sim.runCmd. */
function advance(b: Body, c: PredCmd) {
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

function spawn(id: number, mob: number, rank: number, x: number, y: number, z: number, yaw: number): Remote {
  const info = ui.roster.get(id);
  const r: Remote = {
    id, mob, ghost: new Ghost(x, y, z, yaw), heading: yaw, p: new THREE.Vector3(x, y, z), v: new THREE.Vector3(), yaw, hp: 100, flags: 0, el: -1,
    wick: mob < 0 ? new Wick(info?.look ?? { c: 0, h: 0 }) : null, cr: mob >= 0 ? new Creature(mob, rank) : null,
    plate: new Plate(),
  };
  r.wick?.setBanner(bannerOf(info));
  const root = (r.wick ?? r.cr)!.root;
  root.position.copy(r.p);
  scene.add(root, r.plate.sprite);
  remotes.set(id, r);
  return r;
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
      const yaw = r.heading;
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
          fx.shake = Math.min(1, fx.shake + Math.min(0.24, 0.08 + a[1] / 140));
          hitStop = Math.max(hitStop, 0.042);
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
    case 'perfect': {
      const p = posOf(a[0]);
      if (!p) return;
      fx.flourish(p, 0x70ffda);
      if (a[0] === myId) {
        ui.castPulse(SLOTS);
        ui.toast('Perfect dodge · Focus refunded' + (a[1] ? ' · +' + a[1] + ' Glow' : ''), 'good');
        sfx('parry');
      }
      return;
    }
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

function aimFor(speed: number, gravity: number, pulses = false): { ay: number; ap: number; ad: number } {
  const sx = body.x;
  const sy = body.y + 1.25;
  const sz = body.z;
  let tx = aimP.x;
  let ty = aimP.y;
  let tz = aimP.z;
  if (aimAt) {
    // Lead a moving target: it is drawn in the past, our command takes time to arrive, and shots take time to fly.
    // A move that lands at once needs none of that: the server judges it against what we were shown, up to a limit.
    // A beam's pulses are judged as they happen, so the aim has to make up for the delay itself.
    const d = Math.hypot(aimAt.p.x - sx, aimAt.p.z - sz);
    const old = (playout.delay + (Number.isNaN(rtt) ? 0 : rtt) + STEP * 500) / 1000;
    const lead = Math.min(0.6, speed ? d / speed + old : pulses ? old : Math.max(0, old - REWIND_MAX_MS / 1000)) * 0.85;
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

const q127 = (n: number) => Math.round(clamp(n, -1, 1) * 127) / 127;
const ready = (k: string, t: number) => (cds.get(k)?.end ?? 0) <= t;
const isDead = () => !!me && (me.b[6] & F_DEAD) !== 0;
const resting = (c: PredCmd) => !c.mx && !c.mz && !c.btn && !c.cast && (body.ground || body.swim) && Math.hypot(body.vx, body.vy, body.vz) < 0.05;

/**
 * What the keys ask for at this instant, written into `c`. It changes nothing,
 * so it runs every frame to show where the step in progress is heading, and
 * once more when the step ends to say what is actually sent.
 */
function decide(c: PredCmd, t: number) {
  const busy = !!ui.panelOpen || ui.chatOpen;
  const dead = isDead();
  let ix = 0;
  let iy = 0;
  if (!busy && !dead) [ix, iy] = input.move();
  const fx0 = Math.sin(input.yaw);
  const fz0 = Math.cos(input.yaw);
  const mx = q127(fx0 * iy - fz0 * ix);
  const mz = q127(fz0 * iy + fx0 * ix);
  const moving = Math.hypot(mx, mz) > 0.1;
  const along = moving ? Math.atan2(mx, mz) : input.yaw;

  c.cast = 0;
  c.kick = false;
  c.btn = !busy && !dead && input.jump() ? BTN_JUMP : 0;
  c.ay = input.yaw;
  c.ap = -input.pitch;
  c.ad = 20;
  c.yaw = t > aimUntil && moving ? along : facing;
  if (!dead && t < chanUntil) {
    // A held beam follows the crosshair, so every step has to carry a true aim.
    const aim = aimFor(0, 0, true);
    c.yaw = c.ay = aim.ay;
    c.ap = aim.ap;
    c.ad = aim.ad;
    c.btn |= BTN_AIM;
  }
  if (!busy && !dead && me && !(me.lk && duelling)) {
    // While holding a beam or a brace, a button that was already down must not cut it short. A fresh press still can.
    const holding = t < Math.max(chanUntil, braceUntil);
    if (input.asked(CAST_ULT) && me.gl >= 100) c.cast = CAST_ULT;
    else if (input.asked(CAST_DODGE) && ready('dodge', t) && focus >= DODGE.cost && !me.lk && !body.swim) {
      c.cast = CAST_DODGE;
      c.kick = true;
    } else
      for (let slot = SLOTS - 1; slot >= 0; slot--) {
        const mv = MOVES[myEl][slot];
        if (!(holding ? input.tapped(slot) : input.wants(slot)) || (ui.prog?.lvl ?? 1) < SLOT_LEVELS[slot] || !ready(CD_KEYS[myEl][slot], t)) continue;
        // The trip back along a recall was paid for on the way out.
        if (focus < mv.cost && !(mv.kind === 'recall' && t < sparkUntil)) continue;
        c.cast = castOf(slot);
        const aim = hello?.school ? { ay: Math.PI, ap: 0, ad: 8 }
          : aimFor(flies(mv) ? mv.speed! : 0, mv.gravity ?? 0, mv.kind === 'beam');
        c.ay = (mv.kind === 'dash' && !aimAt) || mv.kind === 'blink' ? along : aim.ay;
        c.ap = aim.ap;
        c.ad = aim.ad;
        c.kick = mv.kind === 'dash' || mv.kind === 'blink';
        c.yaw = c.ay;
        break;
      }
  }
  c.mx = mx;
  c.mz = mz;
}

/** A movement step has ended: settle what was asked for, act on it here at once, and send it. */
function sampleStep(stepAt: number) {
  const t = nowS();
  focus = Math.min(100, focus + FOCUS_REGEN * STEP * (me && me.og > 0 ? 2.2 : 1));
  const c = pred.next();
  decide(c, t);
  const moving = Math.hypot(c.mx, c.mz) > 0.1;
  if (isDead()) chanUntil = braceUntil = sparkUntil = 0;
  if (t < chanUntil) {
    aimUntil = t + 0.1;
    myWick.aim(c.ay);
  }
  if (c.cast === CAST_ULT) input.took(CAST_ULT);
  else if (c.cast === CAST_DODGE) {
    input.took(CAST_DODGE);
    cds.set('dodge', { end: t + DODGE.cd, seq: seq + 1 });
    focus -= DODGE.cost;
    focusSeq = seq + 1;
    chanUntil = braceUntil = drag.until = 0;
    fx.cast(99, body.x, body.y, body.z, moving ? Math.atan2(c.mx, c.mz) : facing);
    sfx('dodge');
    ui.castPulse(SLOTS);
  } else if (c.cast) {
    const slot = slotOf(c.cast);
    const mv = MOVES[myEl][slot];
    const back = mv.kind === 'recall' && t < sparkUntil;
    input.done(slot);
    let cd = mv.cd * (me!.og > 0 ? OVERGLOW.cdMul : 1);
    if (mv.kind === 'recall') {
      if (!back) cd = RECALL_LOCK;
      sparkUntil = back ? 0 : t + mv.ttl!;
    }
    cds.set(CD_KEYS[myEl][slot], { end: t + cd, seq: seq + 1 });
    if (!back) {
      focus -= mv.cost;
      focusSeq = seq + 1;
    }
    chanUntil = mv.kind === 'beam' ? t + mv.channel! : 0;
    braceUntil = mv.kind === 'counter' ? t + mv.ttl! : 0;
    const held = Math.max(chanUntil, braceUntil) - t;
    drag = { until: t + Math.max(0, held), seq: seq + 1, by: mv.kind === 'beam' ? CHANNEL_SPEED : BRACE_SPEED };
    aimUntil = t + 0.42;
    myWick.cast(mv.pose, c.ay, held > 0 ? held : undefined);
    fx.cast(moveIndex(myEl, slot), myPos.x, myPos.y, myPos.z, c.ay);
    // Draw our own beam at once; the server's pulses take over where it points.
    if (mv.kind === 'beam') fx.beam(myId, moveIndex(myEl, slot), body.x + Math.sin(c.ay) * Math.cos(c.ap) * mv.range!, body.y + 1.25 + Math.sin(c.ap) * mv.range!, body.z + Math.cos(c.ay) * Math.cos(c.ap) * mv.range!, 0.5);
    castSound(myEl, slot ? 1 : 0);
    ui.castPulse(slot);
  }
  facing = c.yaw;

  // Standing still costs nothing: stop sending until something changes. A held beam is aimed by every step, so it keeps them coming.
  still = resting(c) ? still + 1 : 0;
  if (still > 12) {
    pred.rest();
    return flush();
  }

  // Step from the numbers the server will read, not the ones we sampled, so both sides agree exactly.
  c.seq = ++seq;
  Object.assign(c, quantCmd(c));
  const air = !body.ground;
  const gliding = body.glide;
  const fallSpeed = -body.vy;
  pred.commit(c, !isDead());
  if (!air && !body.ground && c.btn & BTN_JUMP) sfx('jump');
  if (!gliding && body.glide) sfx('glide');
  if (air && body.ground && !body.swim && fallSpeed > 2) sfx('land');
  outbox.push(c);
  outClock = stepAt;
  outView = playout.rt;
  flush();
}

/**
 * Commands go out as soon as they are made, 30 times a second. If the socket
 * is still holding earlier ones, sending more only lengthens the queue, so they
 * wait here and leave together.
 */
function flush() {
  const n = outbox.length;
  if (!n) return;
  if (!link) {
    outbox.length = 0;
    return;
  }
  if (link.busy() && n < MAX_CMDS) return;
  const view = Number.isNaN(outView) ? 0 : Math.round(outView);
  for (let i = 0; i < n; i += MAX_CMDS) {
    const to = Math.min(n, i + MAX_CMDS);
    link.input(outbox, i, to, Math.round(outClock - (n - to) * STEP * 1000), view);
  }
  outbox.length = 0;
}

// ------------------------------------------------------------------------ loop

let last = performance.now();
let time = 0;
let mapIn = 0;
let pingIn = 0;
let fps = 60;
let stepDust = 0;

function frame(now: number) {
  requestAnimationFrame(frame);
  if (!graphicsPaused) update(now);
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
let readyShown = '';
let warmedUp = false;
function update(now: number) {
  const raw = (now - last) / 1000;
  // A timer and an animation frame can report times out of order; never step backwards.
  const dt = Math.max(0, Math.min(0.1, raw));
  last = now;
  time += dt;
  wind.value = time;
  // Averaged over about half a second whatever the refresh rate.
  if (raw > 0 && raw < 0.5) fps += (1 / Math.max(0.001, raw) - fps) * (1 - Math.exp(-raw * 2.4));
  if (selection === 'auto' && !firstLight.active && !document.hidden && warmedUp && auto.sample(raw)) {
    if (auto.level === level) resize();
    else {
      applyGraphics();
      if (ui.panelOpen === 'help') ui.refreshGraphics();
    }
  }

  if (skywatch.active) {
    myWick.root.visible = false;
    skywatch.frame(dt, camera, sky, myPos);
  } else if (firstLight.active) firstLight.frame(dt, time, myWick, myPos, camera, sky, fx);
  else if (import.meta.env.DEV && devCam) devFrame(devCam, dt);
  else if (playing) playFrame(dt, now);
  else titleFrame(dt);

  const run = lanternRun.update(myPos, now / 1000, playing && !hello?.school && !!link && !!me && !isDead() && !duelling);
  ui.lap(run?.label ?? '');
  if (run?.hit) {
    fx.flourish(myPos, 0xffbc45, run.finish);
    sfx(run.finish ? 'finish' : 'gate');
  }

  const night = sky.night;
  setNight(night);
  // Hold the sunset while the five lamps are in play.
  const rush = !!gate?.root.visible;
  if (rush) sky.phase = 0.811;
  sky.update(playing && !rush ? Date.now() + epochOff : null, camera.position, myPos, camera.getWorldDirection(gaze), time);
  const left = terrain.update(myPos, camera.position, playing ? 5 : 14);
  far.update(myPos.x, myPos.z, playing ? 1.5 : 10);
  const isReady = left ? '' : '1';
  // Once loaded, keep adapting even when the player is streaming new chunks.
  if (!left) warmedUp = true;
  if (isReady !== readyShown) document.body.dataset.ready = readyShown = isReady;
  places.update(myPos.x, myPos.z, time);
  // As many a second at 240 Hz as at 60.
  if (Math.random() < dt * 30) fx.motes(camera.position, night);
  fx.update(dt, myPos);
  if (skywatch.active) {
    // With the Wick out of frame, reuse its light under the lantern tree.
    lamp.color.setHex(0xffa040);
    lamp.position.set(1.6, HEARTH_Y + 5.6, 2.7);
    lamp.intensity = sky.night * 29;
  } else {
    lamp.color.setHex(ELEMENTS[myEl].color);
    lamp.position.set(myPos.x, myPos.y + 2.1, myPos.z);
    lamp.intensity = lerp(3, 17, night) * (me && me.og > 0 ? 2 : 1) * (deadBy ? 0 : 1);
  }
  tickFloats(dt);

  post.render(sky);
  firstLight.afterRender(canvas);
  skywatch.afterRender();
}

function titleFrame(dt: number) {
  const y = gen.groundAt(0, 14);
  myPos.set(3.4, y, 17);
  myWick.root.visible = true;
  myWick.root.position.copy(myPos);
  const wide = innerWidth > 760;
  const sway = Math.sin(time * 0.25) * 0.5;
  myWick.update(dt, { vx: 0, vy: 0, vz: 0, yaw: 0.25 + sway * 0.3, flags: F_GROUND }, time);
  if (!wide && !SERVER && innerHeight > innerWidth) {
    // Portrait has a gap between the title and the element picker for the Wick.
    camera.position.set(3.4 + sway * 0.5, y + 1.9, 26.6);
    camera.lookAt(3.4, y - 3.3, 14);
  } else {
    camera.position.set(wide ? 1.7 + sway : 3.4 + sway * 0.5, y + 1.9, wide ? 22.6 : 23.5);
    camera.lookAt(wide ? 1.4 : 3.4, y + (wide ? 2.1 : 0.4), 14);
  }
}

const tmp = new THREE.Vector3();
const want: PredCmd = { seq: 0, mx: 0, mz: 0, yaw: 0, btn: 0, cast: 0, ay: 0, ap: 0, ad: 0, kick: false };
const motion = { vx: 0, vy: 0, vz: 0, yaw: 0, flags: 0 };
function playFrame(dt: number, now: number) {
  // Movement runs in fixed steps however fast the screen refreshes. While the
  // connection is down nothing can be sent, so nothing moves.
  acc = Math.min(acc + dt, STEP * 6);
  while (acc >= STEP) {
    acc -= STEP;
    if (me && link) sampleStep(now - acc * 1000);
  }
  pingIn -= dt;
  if (pingIn < 0) {
    pingIn = 1;
    send({ t: 'ping', c: Math.round(performance.now() * 10) / 10 });
  }

  // Draw part of the way into the step in progress, towards where it will end if the keys stay as they are.
  let ahead: PredCmd | null = null;
  if (me && link && !isDead()) {
    decide(want, nowS());
    if (want.kick) Object.assign(want, quantCmd(want));
    if (!(still >= 12 && resting(want))) ahead = want;
  }
  pred.frame(acc / STEP, dt, ahead);
  myPos.set(pred.x, Math.max(pred.y, gen.groundAt(pred.x, pred.z) - 0.05), pred.z);
  const flags = me ? me.b[6] : F_GROUND;
  const live = (flags & ~(F_GROUND | F_GLIDE | F_SWIM)) | (body.ground ? F_GROUND : 0) | (body.glide ? F_GLIDE : 0) | (body.swim ? F_SWIM : 0);
  myWick.root.position.copy(myPos);
  motion.vx = body.vx;
  motion.vy = body.vy;
  motion.vz = body.vz;
  motion.yaw = facing;
  motion.flags = live;
  hitStop = Math.max(0, hitStop - dt);
  myWick.update(hitStop > 0 ? dt * 0.1 : dt, motion, time);
  statusFx(myId, live, myPos, dt, 1.9);
  if (live & F_GLIDE && !(live & F_DEAD) && Math.random() < dt * 22) fx.slipstream(myPos, facing, myEl);
  if (body.ground && Math.hypot(body.vx, body.vz) > 4) {
    stepDust += dt * Math.hypot(body.vx, body.vz);
    if (stepDust > 2.4) {
      stepDust = 0;
      if (!body.swim && !(live & F_DEAD)) sfx('step');
      fx.steps(myPos.x, myPos.y, myPos.z, myPos.y < 0.3);
    }
  }

  // Everyone else is drawn a moment in the past, between two positions the server gave us.
  const rt = playout.frame(now, dt * 1000);
  for (const r of remotes.values()) drawRemote(r, rt, dt);

  if (hello?.school) {
    frameSchool(camera, myPos);
    myWick.root.visible = true;
  } else {
    followCamera(dt);
    findAim();
  }

  hud(dt);
  netStat(dt);
}

function followCamera(dt: number) {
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
  const g = r.ghost;
  g.draw(rt, dt, known);
  if (dt > 0) r.v.lerp(at.set(g.x, g.y, g.z).sub(r.p).divideScalar(dt), 1 - Math.exp(-dt * 14));
  r.p.set(g.x, g.y, g.z);
  r.yaw += turnTo(r.yaw, g.yaw) * (1 - Math.exp(-dt * 12));
  const speed = Math.hypot(r.v.x, r.v.z);
  const dist = distTo(r.p.x, r.p.z);
  statusFx(r.id, r.flags, r.p, dt, heightOf(r.id));
  if (r.wick) {
    r.wick.root.position.copy(r.p);
    motion.vx = r.v.x;
    motion.vy = r.v.y;
    motion.vz = r.v.z;
    motion.yaw = g.yaw;
    motion.flags = r.flags;
    r.wick.update(dt, motion, time);
    const info = ui.roster.get(r.id);
    const mate = !!info?.tag && info.tag === ui.roster.get(myId)?.tag;
    r.plate.set(info?.name ?? '', info?.tag ?? '', GUILD_COLORS[info?.col ?? 0] ?? 0, r.hp, mate ? '#6fd89a' : hostile(r) ? '#e5533a' : '#ffd98a', true);
    r.plate.sprite.position.set(r.p.x, r.p.y + 2.65, r.p.z);
    r.plate.sprite.visible = dist < 70 && !(r.flags & F_DEAD);
  } else {
    const def = MOBS[r.mob];
    r.cr!.root.position.copy(r.p);
    r.cr!.root.rotation.y = r.yaw;
    r.cr!.update(dt, speed, r.flags, time);
    r.plate.set(r.mob === DUMMY ? '' : def.name, '', 0xffffff, r.hp, '#ff5fa2', r.hp < 100);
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
/** [left, full] for each move slot, then the dodge */
const cdPairs = Array.from({ length: SLOTS + 1 }, (): [number, number] => [0, 0]);
function hud(dt: number) {
  if (!me) return;
  hurtK = Math.max(0, hurtK - dt * 1.6);
  ui.hurt(Math.max(hurtK, me.hp > 0 && me.hp / me.mh < 0.3 ? 0.3 + Math.sin(time * 5) * 0.1 : 0));
  const t = nowS();
  const og = me.og > 0 ? OVERGLOW.cdMul : 1;
  for (let i = 0; i < SLOTS; i++) {
    cdPairs[i][0] = Math.max(0, (cds.get(CD_KEYS[myEl][i])?.end ?? 0) - t);
    cdPairs[i][1] = MOVES[myEl][i].cd * og;
  }
  cdPairs[SLOTS][0] = Math.max(0, (cds.get('dodge')?.end ?? 0) - t);
  cdPairs[SLOTS][1] = DODGE.cd;
  ui.vitals(me, focus, myEl, cdPairs, t < sparkUntil ? MOVES[myEl].findIndex((m) => m.kind === 'recall') : -1);
  if (deadBy !== null) ui.down(deadBy, deadUntil - t, deadDropped);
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

// ------------------------------------------------------------ connection readout

// A small line in the corner: P shows and hides it. Written twice a second, never per frame.
const netEl = document.createElement('div');
netEl.id = 'netstat';
netEl.hidden = true;
document.body.append(netEl);
let netOn = (readLocal('ww.net') ?? (new URLSearchParams(location.search).has('net') ? '1' : '0')) === '1';
let rtt = NaN;
let pongs = 0;
let statIn = 0;
let statBytes = 0;
let statAt = 0;
function showNet(on: boolean) {
  netOn = on;
  writeLocal('ww.net', on ? '1' : '0');
  statIn = 0;
}
function netStat(dt: number) {
  const show = netOn && playing;
  if (netEl.hidden === show) netEl.hidden = !show;
  statIn -= dt;
  if (!show || statIn > 0) return;
  statIn = 0.5;
  const now = performance.now();
  const total = traffic.down + traffic.up;
  const kb = statAt ? ((total - statBytes) / 1024 / (now - statAt)) * 1000 : 0;
  statBytes = total;
  statAt = now;
  const ping = solo ? 'practice' : Number.isNaN(rtt) ? 'ping ...' : `ping ${Math.round(rtt)} ms`;
  const text = `${Math.round(fps)} fps · ${graphicsStatus()} · ${ping} · others ${Math.round(playout.delay)} ms behind · ${Math.round(playout.rate)}/s · ${kb.toFixed(1)} kB/s · ${fx.wasm ? 'WASM' : 'JS'} sparks${isClean(shaping) ? '' : ` · pretending ${shaping.lag}/${shaping.jitter}/${shaping.loss}`}`;
  if (netEl.textContent !== text) netEl.textContent = text;
}

// ----------------------------------------------------------------------- start

applyGraphics();
ui.title(titleSave());
const watchSky = new URLSearchParams(location.search).get('sky');
if (watchSky && ['day', 'dusk', 'moon', 'night'].includes(watchSky)) skywatch.open(watchSky);
// Signing in or out changes what the title screen offers. Mid-join it is left alone; leaving the world redraws it anyway.
account.init(() => void (playing || link || ui.title(titleSave())));
requestAnimationFrame(frame);

if (import.meta.env.DEV)
  Object.assign(window, {
    __ww: {
      get state() {
        return { boss, playing, myId, me, body, pos: myPos.toArray(), fps, level, remotes: [...remotes.values()].map((r) => ({ id: r.id, mob: r.mob, hp: r.hp, flags: r.flags, x: r.p.x, y: r.p.y, z: r.p.z })), miss: pred.miss, pending: pred.waiting, net: { rtt, delay: playout.delay, rate: playout.rate, down: traffic.down, up: traffic.up }, calls: renderer.info.render };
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
