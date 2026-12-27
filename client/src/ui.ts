import { graphics, preset as loadPreset, tracing, traceMode, type Trace } from './graphics.ts';
import { readLocal, writeLocal } from './storage.ts';
import { CAST_DODGE, CAST_ULT, DODGE, ELEMENTS, MOVES, SLOT_LEVELS, SLOTS, type MoveKind } from '../../shared/moves.ts';
import {
  CLOAKS, GUILD_COLORS, HATS, type ClientMsg, type GuildSummary, type GuildView, type Look, type MeState, type Progress, type RealmFeatures, type RosterEntry,
} from '../../shared/protocol.ts';
import { getVolume, setVolume, getSfxVolume, setSfxVolume, sfx } from './audio.ts';
import { css, EL_ICON, h, icon, type Child } from './dom.ts';
import { FACTIONS, factionFor } from '../../shared/factions.ts';
import { RUSH_SECONDS, rushBest, rushCourse } from './rush.ts';
import { readRally, rallyTime, rushDay, type Banner } from '../../shared/rally.ts';
import { banner, crest, factionBadge, factionHeader, lanternDrive, recruitment } from './factions.ts';
import { reviewRally } from './share.ts';
import './welcome.css';
import { realmName, SERVER } from './net.ts';

// All DOM lives here. Anything typed by a player goes through textContent.

const KIND_ICON: Record<MoveKind, string> = {
  shot: 'M23 12 13 5v4H1v6h12v4z',
  cone: 'M2 12 20 2c3 6 3 14 0 20z',
  zone: 'M12 5c6 0 11 3 11 7s-5 7-11 7S1 16 1 12s5-7 11-7zm0 4c-4 0-7 1.300-7 3s3 3 7 3 7-1.300 7-3-3-3-7-3z',
  wave: 'M1 19c3-9 9-15 17-15-2 2-3 4-2 7 2-2 4-2 7-1-3 5-3 7 0 9z',
  wall: 'M2 5h5v15H2zm7-3h6v18H9zm8 3h5v15h-5z',
  shield: 'M12 1 21 4v8c0 6-4 9-9 11-5-2-9-5-9-11V4z',
  dash: 'M10 3 21 12 10 21v-5H7v-8h3zM1 7h4v2.500H1zm0 4h3v2.500H1zm0 4h4v2.500H1z',
  chain: 'M13 1 3 13h6l-3 10 6-8 3 3 6-9h-4l-3 3-2-1h4z',
  blink: 'M2 6h5v12H2zm8 2h3v8h-3zm5-6h7v20h-7z',
  mark: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 4a6 6 0 1 1 0 12 6 6 0 0 1 0-12zm0 3.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5z',
  beam: 'M1 10h5V7l4 2h13v6H10l-4 2v-3H1z',
  tether: 'M5 2a4 4 0 1 1 0 8 4 4 0 0 1 0-8zm14 12a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM8 9l2-1.500c2 3.500 4 2.500 6.500 5l2 2-2 1.500c-2-3-5-2-7-5z',
  rally: 'M12 1l7 7h-4v6H9V8H5zM3 17h18v2.500H3zm3 4h12v2H6z',
  trap: 'M1 14l3-7 3 5 3-6 2 5 2-5 3 6 3-5 3 7v7H1z',
  counter: 'M4 2h9c5 0 8 3 8 7v6h-4V9c0-2-1-3-4-3H4zM7 12v3.500h7v4H7V23l-6-5.500z',
  swap: 'M7 2 1 8l6 6v-4h9V6H7zm10 8 6 6-6 6v-4H8v-4h9z',
  sentry: 'M9 1h6v3h-1.500v2c3 1 4.500 3.500 4.500 7v8a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2v-8c0-3.500 1.500-6 4.500-7V4H9zm4 9-4 5h2.500l-1 4 4-5.500H12z',
  recall: 'M9 3 2 9l7 6v-4h6a3 3 0 0 1 0 6H5v4h10a7 7 0 0 0 0-14H9z',
};
const DODGE_ICON = 'M4 4c8 0 12 4 13 9h5l-7 8-7-8h5c-1-3-4-5-9-5z';
const GLOW_ICON = 'M12 1l2.500 7H22l-6 4.500L18.500 20 12 15.500 5.500 20 8 12.500 2 8h7.500z';

const $ = (id: string) => document.getElementById(id)!;

export interface StartOptions { name: string; el: number; look: Look; practice: boolean; school?: boolean; rush?: string; banner?: Banner }

export interface UiHooks {
  send(m: ClientMsg): void;
  start(o: StartOptions): void;
  preview(el: number, look: Look): void;
  watch(): void;
  skywatch(): void;
  graphicsStatus(): string;
  exitLite?: string;
  rays: boolean;
  trace(mode: Trace): void;
  resume(): void;
  quality(q: string): void;
  sens(v: number): void;
  press(slot: number, down: boolean): void;
  special(code: number): void;
  element(el: number): void;
  use(): void;
  /** The sign-in strip from account.ts, shown under the title form. Null where there are no accounts. */
  account: HTMLElement | null;
}

export interface Saved {
  name: string;
  el: number;
  look: Look;
  /** Kept on a signed-in account rather than behind a key in this browser. */
  cloud?: boolean;
}

const KEYS = ['Left', 'Right', 'Q', 'E', 'C', 'V'];

export class Ui {
  private hooks: UiHooks;
  panelOpen: 'guild' | 'people' | 'map' | 'help' | null = null;
  chatOpen = false;
  touch: boolean;
  // state mirrored from the server
  roster = new Map<number, RosterEntry>();
  myId = 0;
  prog: Progress | null = null;
  guild: GuildView | null = null;
  private guilds: GuildSummary[] = [];
  private features?: RealmFeatures;
  private guildMark = h('div', { hidden: true });
  private top: { name: string; lvl: number; kills: number; wins: number; tag: string }[] = [];
  muted = new Set<string>();
  mapCanvas: HTMLCanvasElement | null = null;

  // hud nodes
  readonly mini = h('canvas', { width: 356, height: 356 });
  private place = h('p');
  private lvl = h('div', { class: 'lvl' });
  private nm = h('b');
  private xp = h('i');
  private statsEl = h('div', { class: 'spoils' });
  private combatEl = h('div', { class: 'combat-tag', hidden: true });
  private combatUntil = 0;
  private hp = h('i');
  private hpLag = h('i', { class: 'lag' });
  private sh = h('i', { class: 'sh' });
  private hpText = h('span');
  private fo = h('i');
  private els: HTMLButtonElement[] = [];
  private mvs: { root: HTMLButtonElement; cover: HTMLElement; num: HTMLElement; icon: SVGSVGElement; name: HTMLElement; shown: string }[] = [];
  private glowBtn!: HTMLButtonElement;
  private glowCover = h('i');
  private feed = h('div', { class: 'feed' });
  private toasts = h('div', { class: 'top' });
  private lapEl = h('div', { class: 'lap', hidden: true });
  private boss = h('div', { class: 'boss', hidden: true });
  private bossName = h('b');
  private bossBar = h('i');
  private promptEl = h('div', { class: 'prompt', hidden: true });
  private cap = h('div', { class: 'cap', hidden: true });
  private capText = h('div');
  private capBar = h('i');
  private capAt = 0;
  private downEl = h('div', { class: 'down', hidden: true });
  private netEl = h('div', { class: 'net', hidden: true });
  private freeEl = h('div', { class: 'free', hidden: true }, 'Click to take control');
  private menu = h('nav', { class: 'tmenu', 'aria-label': 'Game menu' });
  private hurtEl = h('div', { class: 'hurt' });
  private cross = h('div', { class: 'cross' }, h('i'));
  private chatBox!: HTMLElement;
  private log = h('div', { class: 'log' });
  private chatForm!: HTMLFormElement;
  private chatInput = h('input', { class: 'field', maxlength: 160, 'aria-label': 'Message', autocomplete: 'off' });
  private chatCh = h('button', { class: 'ch', type: 'button' }, 'All');
  private ch: 'all' | 'guild' = 'all';
  private promptKey: string | Ui['ask'] = '';
  private ask: { kind: 'duel' | 'guild'; id: number | string; until: number; text: string } | null = null;
  private quality = loadPreset(readLocal('ww.quality'));
  private trace = traceMode(readLocal('ww.trace'));
  private renderMode = h('p', { class: 'render-mode' });

  constructor(hooks: UiHooks, touch: boolean) {
    this.hooks = hooks;
    this.touch = touch;
    document.body.classList.toggle('touch', touch);
    this.buildHud();
    $('panel').addEventListener('mousedown', (e) => {
      if (e.target === $('panel')) this.close();
    });
  }

  // ------------------------------------------------------------------ title

  private changeQuality(q: string) {
    this.quality = loadPreset(q);
    writeLocal('ww.quality', q);
    this.hooks.quality(q);
  }

  title(saved: Saved | null, msg = '', previous?: { el: number; look: Look; banner?: Banner }) {
    const root = $('title');
    const online = SERVER !== null;
    const quick = !online && !saved;
    const invite = readRally(location.search);
    let flag = quick ? (previous ? previous.banner : invite.banner) : undefined;
    const draft = previous ? document.querySelector<HTMLInputElement>('#title #name')?.value : '';
    root.hidden = false;
    let el = saved?.el ?? previous?.el ?? (quick ? 1 : Math.floor(Math.random() * 5));
    const outfit = previous?.look ?? saved?.look;
    const look: Look = outfit ? { ...outfit } : quick ? { c: 7, h: 1 }
      : { c: Math.floor(Math.random() * CLOAKS.length), h: Math.floor(Math.random() * HATS) };
    const err = h('p', { class: 'msg', role: 'alert', hidden: !msg }, msg);
    const name = h('input', { class: 'field', id: 'name', maxlength: 16, placeholder: 'What do they call you?', autocomplete: 'off', spellcheck: 'false' });
    name.value = draft ?? '';
    const blurb = h('p', { class: 'blurb' });
    const seals = ELEMENTS.map((e, i) => {
      const b = h('button', { class: 'seal', type: 'button', c: css(e.color), 'aria-label': e.name, onclick: () => pick(i) }, icon(EL_ICON[i]));
      return b;
    });
    const pick = (i: number) => {
      el = i;
      seals.forEach((s, k) => s.setAttribute('aria-pressed', String(k === i)));
      blurb.replaceChildren(h('b', {}, ELEMENTS[i].name + '. '), ELEMENTS[i].blurb);
      this.hooks.preview(el, look);
      sfx('click');
    };
    const sws = CLOAKS.map((c, i) => h('button', { class: 'sw', type: 'button', c: css(c), 'aria-label': `Cloak ${i + 1}`, onclick: () => dress({ c: i }) }));
    const dress = (l: Partial<Look>) => {
      Object.assign(look, l);
      sws.forEach((s, k) => s.setAttribute('aria-pressed', String(k === look.c)));
      this.hooks.preview(el, look);
    };
    const go = (practice: boolean, school = false, rush?: string) => {
      if (play.disabled) return;
      const n = school ? 'Apprentice' : saved?.name ?? (name.value.trim() || (quick ? 'Firefly' : ''));
      if (n.length < 2) {
        this.titleError('Pick a name first, at least two letters.');
        name.focus();
        return;
      }
      play.disabled = true;
      play.textContent = 'Lighting the lamp';
      this.hooks.start({ name: n, el, look, practice, school, rush, banner: flag });
    };
    const play = h('button', { class: 'btn hot', type: 'submit' }, online ? (saved ? 'Continue' : 'Enter the wild') : 'Play solo');
    const today = rushDay();
    const course = rushCourse(invite.rush ?? today);
    const best = rushBest(course.day);
    const target = invite.score ? 'Beat ' + invite.score : best ? 'Best ' + best : RUSH_SECONDS + ' sec';
    const rush = h('button', { class: 'btn rush-btn', type: 'button', onclick: () => go(true, true, course.day) },
      h('i', { class: 'moon phase-' + course.phase, 'aria-hidden': true }),
      h('span', {}, h('b', {}, 'Spark Rush'), h('small', {}, course.label)),
      h('span', {}, target, h('small', {}, course.day === today ? 'Daily challenge' : course.day)));
    const realm = h('input', { value: realmName(), maxlength: 24, 'aria-label': 'Realm name', spellcheck: 'false' });
    realm.addEventListener('change', () => {
      const r = realm.value.toLowerCase().replace(/[^a-z0-9-]/g, '');
      location.search = r && r !== 'main' ? `?realm=${r}` : '';
    });
    // A guest's key lives only in this browser, so dropping it takes two clicks.
    let sure = false;
    const fresh = h('button', { class: 'btn quiet', type: 'button', onclick: () => {
      if (sure) {
        writeLocal(`ww.save.${realmName()}`, null);
        return this.title(null);
      }
      sure = true;
      fresh.textContent = `Lose ${saved!.name} for good?`;
    } }, 'Start as someone new');
    const form = h('form', { class: saved ? 'sheet' : 'sheet new', onsubmit: (e: Event) => { e.preventDefault(); go(!online); } },
      !quick && rush,
      h('div', {},
        saved
          ? h('div', { class: 'row' }, h('div', { class: 'lab' }, `Welcome back, ${saved.name}`))
          : h('div', { class: 'row' }, h('label', { for: 'name' }, 'Name'), name),
        !saved && h('div', { class: 'row' }, h('div', { class: 'lab' }, 'First element'), h('div', { class: 'seals' }, ...seals), blurb)),
      h('div', {},
        h('div', { class: 'lab' }, 'Cloak and cap'),
        h('div', { class: 'looks' }, ...sws, h('button', { class: 'btn small', type: 'button', onclick: () => dress({ h: (look.h + 1) % HATS }) }, 'Next cap')),
        h('div', { class: 'go' }, play),
        err,
        h('div', { class: 'go', style: 'margin-top:8px;flex-wrap:wrap;row-gap:0' },
          h('button', { class: 'btn quiet', type: 'button', onclick: () => go(true, true) }, 'Combo School'),
          online && h('button', { class: 'btn quiet', type: 'button', onclick: () => go(true) }, 'Practise alone'),
          saved && !saved.cloud && fresh)),
    );
    const preset = h('select', { 'aria-label': 'Graphics quality' },
      ...Object.entries(graphics).map(([value, label]) => h('option', { value, selected: value === this.quality }, label)));
    preset.onchange = () => this.changeQuality(preset.value);
    if (quick) {
      name.placeholder = 'Firefly';
      const headline = h('span');
      const hint = h('span');
      const choices: HTMLButtonElement[] = FACTIONS.map(f => h('button', {
        ...banner(f.col, f), type: 'button', 'aria-label': f.name, title: f.doctrine,
        onclick: () => { flag = flag === f.tag ? undefined : f.tag; showFlag(); sfx('click'); },
      }, crest(f), f.name));
      function showFlag() {
        const house = FACTIONS.find(f => f.tag === flag);
        choices.forEach((button, i) => button.setAttribute('aria-pressed', String(FACTIONS[i].tag === flag)));
        headline.textContent = house?.name ?? 'Choose a banner';
        hint.textContent = house?.doctrine ?? 'Optional · Tap a crest to join for this run.';
      }
      showFlag();
      const customize = h('details', { class: 'customize' },
        h('summary', {}, 'Customise your Wick'),
        h('div', { class: 'row' }, h('label', { for: 'name' }, 'Name'), name),
        h('div', { class: 'lab' }, 'Cloak and cap'), h('div', { class: 'looks' }, ...sws,
          h('button', { class: 'btn small', type: 'button', onclick: () => dress({ h: (look.h + 1) % HATS }) }, 'Next cap')));
      const school = h('button', { class: 'btn class-btn', type: 'button', onclick: () => go(true, true) },
        h('b', {}, 'Combo School'), h('small', {}, invite.challenge ? 'Beat ' + rallyTime(invite.challenge) : 'Learn 5 combos'));
      form.className = 'sheet quick';
      form.replaceChildren(rush, h('div', { class: 'pick-start' },
        h('div', { class: 'lab' }, 'First element'), h('div', { class: 'seals' }, ...seals), blurb, customize),
        h('div', { class: 'pick-team' }, h('div', { class: 'lab' }, headline),
          h('div', { class: 'flags' }, ...choices), h('div', { class: 'goal' }, hint),
          h('div', { class: 'start-actions' }, play, school), err));
    }
    root.replaceChildren(h('div', { class: 'card' },
      h('h1', {}, 'Wickwild'),
      h('p', { class: 'lede' }, quick
        ? (invite.rush ? 'Chain the glowing elements. You have 45 seconds.'
          : invite.challenge ? 'Five stars in under ' + rallyTime(invite.challenge) + '. Ready for Combo School?' : 'Pick a power. Chase the gold rings. Bring the light home.')
        : 'Carry a light into an endless wild. Master five elements, found a guild, and settle it in the Ring.'),
      form,
      this.mapDoor(() => name.value.trim() || saved?.name || '', () => el),
      this.hooks.account,
      h('div', { class: 'foot' }, online ? 'Realm' : 'Solo preview · Each adventure starts fresh.', online && realm, online && h('span', {}, 'Use the same name to play together.')),
      h('div', { class: 'view-tools' },
        this.hooks.exitLite
          ? h('a', { class: 'graphics', href: this.hooks.exitLite }, 'Exit Lite mode')
          : h('label', { class: 'graphics' }, 'Graphics', preset),
        h('button', { class: 'btn sky-open', type: 'button', onclick: this.hooks.skywatch },
          icon('M11 2a10 10 0 1 0 11 11 8 8 0 0 1-11-11ZM18 1l1.4 4L23 6.5 19.4 8 18 12l-1.5-4-4-1.5 4-1.5Z'), 'Skywatch')),
      h('button', { class: 'watch', type: 'button', onclick: this.hooks.watch },
        icon('M7 3v18l14-9z'), 'Watch First Light', h('small', {}, '0:04')),
    ));
    pick(el);
    dress({});
    if (!quick && !touchy() && !saved) name.focus();
  }

  /** The way to the Kindling, the map game, which is a page of its own. It takes the name and element along. */
  private mapDoor(name: () => string, el: () => number): HTMLElement {
    const realm = realmName();
    return h('a', {
      class: 'door', href: '/kindling/' + (realm === 'main' ? '' : `?realm=${realm}`),
      onclick: () => name() && writeLocal('ww.kind', JSON.stringify({ name: name(), el: el() })),
    }, h('b', {}, 'Play the Kindling'), h('span', {}, 'The wild as a map. Tap to spread your light, and hold more of it than anyone else.'));
  }

  titleError(m: string) {
    const e = document.querySelector<HTMLElement>('#title .msg');
    if (!e) return;
    e.hidden = false;
    e.textContent = m;
    const b = document.querySelector<HTMLButtonElement>('#title .hot')!;
    b.disabled = false;
    b.textContent = 'Try again';
  }

  private exitPractice?: () => void;
  enter(exitPractice?: () => void) {
    this.exitPractice = exitPractice;
    $('title').hidden = true;
    $('hud').hidden = false;
    $('touch').hidden = !this.touch;
  }

  // -------------------------------------------------------------------- hud

  private buildHud() {
    const hold = (slot: number) => ({
      ontouchstart: (e: Event) => { e.preventDefault(); this.hooks.press(slot, true); },
      ontouchend: () => this.hooks.press(slot, false),
      ontouchcancel: () => this.hooks.press(slot, false),
    });
    for (let i = 0; i < SLOTS; i++) {
      const cover = h('i');
      const num = h('em');
      const name = h('b');
      const ic = icon('');
      const root = h('button', { class: 'mv', tabindex: -1, ...hold(i) }, ic as unknown as Node, h('span', {}, name, h('kbd', {}, KEYS[i])), cover, num);
      this.mvs.push({ root, cover, num, icon: ic, name, shown: '' });
    }
    const dc = h('i');
    const dn = h('em');
    const dic = icon(DODGE_ICON);
    const dodge = h('button', { class: 'mv sq', tabindex: -1, 'aria-label': 'Dodge', ontouchstart: (e: Event) => { e.preventDefault(); this.hooks.special(CAST_DODGE); } }, dic as unknown as Node, h('kbd', {}, 'Shift'), dc, dn);
    this.mvs.push({ root: dodge, cover: dc, num: dn, icon: dic, name: h('b'), shown: 'x' });
    this.glowBtn = h('button', { class: 'mv sq glow', tabindex: -1, 'aria-label': 'Overglow', ontouchstart: (e: Event) => { e.preventDefault(); this.hooks.special(CAST_ULT); } }, this.glowCover, icon(GLOW_ICON) as unknown as Node, h('kbd', {}, 'R'));
    this.els = ELEMENTS.map((e, i) => h('button', { class: 'e', tabindex: -1, c: css(e.color), 'aria-label': e.name, onclick: () => this.hooks.element(i) }, icon(EL_ICON[i]) as unknown as Node));

    this.chatForm = h('form', { hidden: true, onsubmit: (e: Event) => { e.preventDefault(); this.sendChat(); } },
      this.chatCh, this.chatInput,
      this.touch && h('button', { class: 'btn small hot', type: 'submit' }, 'Send'),
      this.touch && h('button', { class: 'btn small', type: 'button', onclick: () => this.closeChat() }, 'Cancel'));
    this.chatCh.addEventListener('click', () => this.channel(this.ch === 'all' ? 'guild' : 'all'));
    this.chatInput.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.closeChat();
      if (e.key === 'Tab') {
        e.preventDefault();
        this.channel(this.ch === 'all' ? 'guild' : 'all');
      }
      e.stopPropagation();
    });
    this.chatBox = h('div', { class: 'chat' }, this.log, this.chatForm);
    this.boss.append(this.bossName, h('div', { class: 'bar' }, this.bossBar));
    this.toasts.append(this.boss, this.lapEl);
    this.cap.append(this.capText, h('div', { class: 'bar' }, this.capBar));
    this.menu.append(
      ...(['map', 'guild', 'people', 'help'] as const).map((p) => h('button', { class: 'btn small', onclick: () => this.open(p) }, { map: 'Map', guild: 'Factions', people: 'Players', help: 'Help' }[p])),
      h('button', { class: 'btn small', onclick: () => this.openChat() }, 'Chat'));
    this.syncMenu();

    $('hud').append(
      this.hurtEl,
      this.cross,
      h('div', { class: 'who' }, this.lvl, h('div', {}, this.nm, h('div', { class: 'bar' }, this.xp), this.statsEl), this.guildMark),
      this.combatEl,
      this.menu,
      h('div', { class: 'mini', onclick: () => this.open('map') }, this.mini, this.place),
      this.feed,
      this.toasts,
      this.chatBox,
      h('div', { class: 'hints keys' }, ...[['G', 'Factions'], ['Tab', 'Players'], ['M', 'Map'], ['Enter', 'Chat'], ['B', 'Go home'], ['H', 'Help']].map(([k, t]) => h('div', {}, h('kbd', {}, k), t))),
      this.cap,
      this.promptEl,
      h('div', { class: 'dock' },
        h('div', { class: 'els' }, ...this.els),
        h('div', { class: 'vit' }, h('div', { class: 'hp' }, this.hpLag, this.hp, this.sh, this.hpText), h('div', { class: 'fo' }, this.fo)),
        h('div', { class: 'moves' }, ...this.mvs.map((m) => m.root), this.glowBtn)),
      this.freeEl,
      this.downEl,
      this.netEl,
    );
  }

  progress(p: Progress) {
    const previous = this.prog;
    this.prog = p;
    if (this.ch === 'guild' && previous?.gid !== p.gid) {
      // Never carry a private draft into another channel after a kick or leave.
      if (this.chatOpen) this.closeChat();
      this.channel('all');
    }
    if (this.guild && this.guild.id !== p.gid) this.setGuild(null);
    else if (this.guild && this.panelOpen === 'guild' && previous?.spoils !== p.spoils) this.render();
    this.lvl.textContent = String(p.lvl);
    this.xp.style.transform = `scaleX(${p.xp / p.need})`;
    this.nm.textContent = this.roster.get(this.myId)?.name ?? '';
    this.statsEl.textContent = `Spoils ${p.spoils} · Power ${p.power}/${p.maxPower}`;
    document.documentElement.style.setProperty('--el', css(ELEMENTS[p.el].color));
  }

  setCombat(secs: number) {
    this.combatUntil = secs > 0 ? performance.now() + secs * 1000 : 0;
    if (secs <= 0) this.combatEl.hidden = true;
  }

  inCombat() {
    return this.combatUntil > performance.now();
  }

  /** cds: remaining and total seconds for each move slot, then the dodge. */
  vitals(me: MeState, focus: number, el: number, cds: [number, number][], live = -1) {
    this.hp.style.transform = this.hpLag.style.transform = `scaleX(${me.hp / me.mh})`;
    this.sh.style.transform = `scaleX(${Math.min(1, me.sh / me.mh)})`;
    this.hpText.textContent = me.sh ? `${me.hp} + ${me.sh}` : String(me.hp);
    this.fo.style.transform = `scaleX(${focus / 100})`;
    const og = me.og > 0;
    this.els.forEach((e, i) => {
      e.classList.toggle('on', i === el);
      e.classList.toggle('off', !og && !((this.prog?.att ?? 0) & (1 << i)));
    });
    this.mvs.forEach((m, i) => {
      let locked = false;
      if (i < SLOTS) {
        const mv = MOVES[el][i];
        if (m.shown !== mv.name) {
          m.shown = m.name.textContent = mv.name;
          m.root.setAttribute('aria-label', mv.name);
          m.icon.firstElementChild!.setAttribute('d', KIND_ICON[mv.kind]);
          m.root.style.setProperty('--el', css(ELEMENTS[el].color));
        }
        locked = (this.prog?.lvl ?? 1) < SLOT_LEVELS[i];
        m.root.classList.toggle('locked', locked);
        m.root.classList.toggle('poor', !locked && focus < mv.cost && i !== live);
        // A recall with its spark still out: pressing again brings you back.
        m.root.classList.toggle('live', i === live);
      }
      const [left, all] = cds[i];
      m.cover.style.transform = `scaleY(${left > 0 ? Math.min(1, left / all) : 0})`;
      // A slot that has not opened yet shows the level that opens it where the countdown goes.
      const t = locked ? `Lv ${SLOT_LEVELS[i]}` : left > 0.95 ? String(Math.ceil(left)) : '';
      if (m.num.textContent !== t) m.num.textContent = t;
    });
    this.glowCover.style.transform = `scaleY(${og ? 1 - Math.min(1, me.og / 9) : 1 - me.gl / 100})`;
    this.glowBtn.classList.toggle('full', me.gl >= 100);
  }

  castPulse(slot: number) {
    const r = this.mvs[slot]?.root;
    if (!r) return;
    r.classList.remove('go');
    void r.offsetWidth;
    r.classList.add('go');
  }

  setPlace(t: string) {
    if (this.place.textContent !== t) this.place.textContent = t;
  }
  lockOn(on: boolean) {
    this.cross.classList.toggle('lockon', on);
  }
  hitMark() {
    const i = this.cross.firstElementChild as HTMLElement;
    i.classList.remove('on');
    void i.offsetWidth;
    i.classList.add('on');
  }
  hurt(k: number) {
    this.hurtEl.style.opacity = String(k);
  }

  lap(label: string) {
    if (this.lapEl.textContent === label) return;
    this.lapEl.hidden = !label;
    this.lapEl.textContent = label;
  }

  toast(m: string, k = '') {
    const t = h('div', { class: `toast ${k}`, role: 'status' }, m);
    // A full banner, reserved tag or deposit result would otherwise be hidden by the sheet.
    if (this.panelOpen === 'guild' && (k === 'bad' || k === 'good')) {
      t.classList.add('faction-feedback');
      document.querySelector('.faction-feedback')?.remove();
      document.body.append(t);
      setTimeout(() => t.remove(), 3600);
      return;
    }
    this.toasts.append(t);
    setTimeout(() => t.remove(), 3600);
    // Keep the persistent boss and lap displays above the last four notices.
    while (this.toasts.children.length > 6) this.toasts.children[2].remove();
  }

  kill(a: string, b: string, streak: number) {
    const d = h('div', {}, h('b', {}, a), ' snuffed ', h('b', {}, b), streak > 2 ? ` (${streak} in a row)` : '');
    this.feed.append(d);
    setTimeout(() => d.remove(), 7000);
    while (this.feed.children.length > 5) this.feed.firstChild!.remove();
  }

  setBoss(name: string, hp: number, far: string) {
    this.boss.hidden = hp <= 0;
    this.bossName.textContent = far ? `${name}, ${far}` : name;
    this.bossBar.style.transform = `scaleX(${hp})`;
  }

  capture(pct: number, state: string) {
    this.cap.hidden = false;
    this.capAt = performance.now();
    this.capText.textContent = state;
    (this.capBar.parentElement as HTMLElement).hidden = pct <= 0;
    this.capBar.style.transform = `scaleX(${pct})`;
  }

  down(by: string | null, secs = 0, dropped = 0) {
    this.downEl.hidden = by === null;
    if (by !== null)
      this.downEl.replaceChildren(
        h('h2', {}, 'Snuffed out'),
        h('p', {}, `By ${by}. Relighting in ${Math.max(1, Math.ceil(secs))}.`),
        dropped > 0 ? h('p', {}, `Dropped ${dropped} spoils where you fell.`) : '',
      );
  }
  banner(m: string | null) {
    this.netEl.hidden = m === null;
    if (m) this.netEl.textContent = m;
  }
  free(on: boolean) {
    this.freeEl.hidden = !on || this.touch;
    this.syncMenu();
  }

  private syncMenu() {
    // Drag-to-look browsers have no pointer lock and suppress the capture hint.
    // Their pointer can still use the menu, just like a mouse released with Esc.
    this.menu.hidden = !!document.pointerLockElement || this.chatOpen || !!this.panelOpen;
  }

  // ---------------------------------------------------------------- prompts

  askDuel(id: number, name: string) {
    this.ask = { kind: 'duel', id, until: performance.now() + 24000, text: `${name} challenges you to a duel` };
    sfx('count');
  }
  askGuild(id: string, name: string, from: string) {
    this.ask = { kind: 'guild', id, until: performance.now() + 40000, text: `${from} invites you to ${name}` };
    sfx('count');
  }
  /** Y or N. Returns true when there was something to answer. */
  answer(yes: boolean): boolean {
    const a = this.ask;
    if (!a) return false;
    this.ask = null;
    if (performance.now() > a.until) return false;
    if (a.kind === 'duel') this.hooks.send({ t: 'duel', op: yes ? 'yes' : 'no', id: a.id as number });
    else if (yes) this.hooks.send({ t: 'guild', op: 'join', id: a.id });
    return true;
  }

  /** Called every frame with whatever the world has to say. */
  tick(prompt: string | null) {
    const now = performance.now();
    if (this.ask && now > this.ask.until) this.ask = null;
    if (!this.cap.hidden && now - this.capAt > 700) this.cap.hidden = true;
    const combatLeft = this.combatUntil - now;
    if (combatLeft > 0) {
      this.combatEl.hidden = false;
      const t = `IN COMBAT · ${Math.ceil(combatLeft / 1000)}s — quitting drops all spoils`;
      if (this.combatEl.textContent !== t) this.combatEl.textContent = t;
    } else if (!this.combatEl.hidden) this.combatEl.hidden = true;
    const invite = this.ask;
    const key = invite ?? prompt ?? '';
    if (key === this.promptKey) return;
    this.promptKey = key;
    this.promptEl.hidden = !key;
    if (invite) {
      // A second invite can replace this one between touchstart and click.
      const answer = (yes: boolean) => {
        if (this.ask === invite) this.answer(yes);
      };
      if (this.touch) this.promptEl.replaceChildren(
        h('span', {}, invite.text),
        h('button', { class: 'btn small hot', onclick: () => answer(true) }, 'Accept'),
        h('button', { class: 'btn small', onclick: () => answer(false) }, 'Decline'));
      else this.promptEl.replaceChildren(invite.text + '  ', h('kbd', {}, 'Y'), 'Accept  ', h('kbd', {}, 'N'), 'Decline');
    } else if (prompt) {
      if (this.touch) this.promptEl.replaceChildren(h('button', { class: 'btn small', onclick: () => {
        if (!this.ask && this.promptKey === prompt) this.hooks.use();
      } }, prompt));
      else this.promptEl.replaceChildren(h('kbd', {}, 'F'), prompt);
    }
  }

  // ------------------------------------------------------------------- chat

  openChat() {
    this.chatOpen = true;
    this.syncMenu();
    this.chatBox.classList.add('open');
    this.chatForm.hidden = false;
    this.chatInput.focus();
  }
  closeChat() {
    this.chatOpen = false;
    this.syncMenu();
    this.chatBox.classList.remove('open');
    this.chatForm.hidden = true;
    this.chatInput.value = '';
    this.chatInput.blur();
    this.hooks.resume();
  }
  private channel(c: 'all' | 'guild') {
    this.ch = c === 'guild' && this.prog?.gid ? 'guild' : 'all';
    this.chatCh.textContent = this.ch === 'all' ? 'All' : 'Guild';
  }
  private sendChat() {
    const m = this.chatInput.value.trim();
    if (m) this.hooks.send({ t: 'chat', ch: this.ch, m });
    this.closeChat();
  }
  chat(ch: string, m: string, from?: string, tag?: string) {
    if (from && this.muted.has(from)) return;
    const p = h('p', { class: ch === 'guild' ? 'g' : ch === 'sys' ? 'sys' : '' }, from ? h('b', {}, `${tag ? `[${tag}] ` : ''}${from}: `) : null, m);
    this.log.append(p);
    setTimeout(() => p.classList.add('old'), 14000);
    while (this.log.children.length > 40) this.log.firstChild!.remove();
  }

  // ----------------------------------------------------------------- panels

  toggle(p: NonNullable<Ui['panelOpen']>) {
    if (this.panelOpen === p) this.close();
    else this.open(p);
  }
  open(p: NonNullable<Ui['panelOpen']>) {
    this.panelOpen = p;
    this.syncMenu();
    $('panel').hidden = false;
    if (p === 'guild') this.hooks.send({ t: 'guild', op: 'list' });
    if (p === 'people') this.hooks.send({ t: 'top' });
    this.render();
    sfx('click');
  }
  close() {
    if (!this.panelOpen) return;
    this.panelOpen = null;
    this.syncMenu();
    this.mapCanvas = null;
    $('panel').hidden = true;
    this.hooks.resume();
  }

  setRealmFeatures(features?: RealmFeatures) {
    this.features = features;
    if (this.panelOpen === 'guild' || this.panelOpen === 'help') this.render();
  }
  setGuild(g: GuildView | null) {
    const changed = this.guild?.id !== g?.id;
    this.guild = g;
    this.guildMark.hidden = !g;
    if (g) this.guildMark.replaceChildren(factionBadge(g));
    if (changed && this.panelOpen === 'guild') {
      $('panel').firstElementChild?.scrollTo(0, 0);
      if (!g) this.hooks.send({ t: 'guild', op: 'list' });
    }
    if (this.panelOpen === 'guild') this.render();
  }
  setGuilds(l: GuildSummary[]) {
    this.guilds = l;
    if (this.panelOpen === 'guild') this.render();
  }
  setTop(l: Ui['top']) {
    this.top = l;
    if (this.panelOpen === 'people') this.render();
  }
  rosterChanged() {
    if (this.panelOpen === 'people') this.render();
    const me = this.roster.get(this.myId);
    if (me) this.nm.textContent = me.name;
  }

  private render() {
    const x = h('button', { class: 'btn small x', onclick: () => this.close() }, 'Close');
    const root = $('panel');
    // Do not wipe a half-typed guild name when fresh data arrives.
    if (root.contains(document.activeElement) && document.activeElement instanceof HTMLInputElement && document.activeElement.type !== 'range') return;
    const scroll = root.firstElementChild?.scrollTop ?? 0;
    const body = { guild: () => this.guildPanel(), people: () => this.peoplePanel(), help: () => this.helpPanel(), map: () => this.mapPanel() }[this.panelOpen!]();
    const kind = this.panelOpen === 'map' ? ' map' : this.panelOpen === 'guild' ? ' factions' : '';
    root.replaceChildren(h('div', { class: 'sheet' + kind, role: 'dialog' }, x, ...body));
    root.firstElementChild!.scrollTop = scroll;
  }

  private tag(tag: string, col: number) {
    return tag ? h('span', { class: 'tag', c: css(GUILD_COLORS[col] ?? 0x555555) }, tag) : null;
  }

  private guildPanel(): Child[] {
    const g = this.guild;
    const send = this.hooks.send;
    const carried = this.prog?.spoils ?? 0;
    if (g) {
      const house = factionFor(g.id);
      const mine = !house && g.members.some((m) => m.leader && m.name === this.roster.get(this.myId)?.name);
      const others = this.guilds.filter((o) => o.id !== g.id);
      return [
        factionHeader(g),
        house && this.exitPractice && h('button', { class: 'btn small', onclick: () => reviewRally({ banner: house.tag }) }, 'Share this banner'),
        h('div', { class: 'faction-stats' },
          h('span', {}, h('b', {}, String(g.score)), ' renown'),
          h('span', {}, h('b', {}, String(g.vault)), ' in vault'),
          h('span', {}, h('b', {}, `${g.power}/${g.maxPower}`), ' power', g.raidable && h('span', { class: 'badge raid' }, 'RAIDABLE')),
          h('span', {}, h('b', {}, `${g.beacons}/${g.maxBeacons}`), ' beacons')),
        lanternDrive(g, carried, () => send({ t: 'guild', op: 'deposit' })),
        h('div', { class: 'foot2' },
          h('button', { class: 'btn small', disabled: g.beacons <= 0, onclick: () => { send({ t: 'guild', op: 'home' }); this.close(); } }, house ? 'Faction home' : 'Guild home'),
          mine && h('button', { class: 'btn small', onclick: () => send({ t: 'guild', op: 'sethome' }) }, 'Set home here'),
          mine && h('button', { class: 'btn small', onclick: () => send({ t: 'guild', op: 'open' }) }, g.open ? 'Make invite only' : 'Open guild'),
          h('button', { class: 'btn small', onclick: () => this.open('people') }, 'Invite players'),
          h('button', { class: 'btn small', onclick: () => send({ t: 'guild', op: 'leave' }) }, house ? 'Leave faction' : 'Leave guild')),
        h('h3', {}, 'Members · ' + g.members.filter(m => m.online).length + ' online'),
        h('table', {}, h('tbody', {}, ...g.members.map((m) => h('tr', { class: m.online ? '' : 'off' },
          h('td', {}, m.name + (m.leader ? ' (leader)' : '')),
          h('td', {}, `Lv ${m.lvl}`),
          h('td', {}, `Pwr ${m.power}/10`),
          h('td', {}, m.online ? 'Online' : 'Away'),
          h('td', { class: 'act' }, mine && !m.leader && h('span', {},
            h('button', { class: 'btn small', onclick: () => send({ t: 'guild', op: 'lead', id: m.pid }) }, 'Lead'), ' ',
            h('button', { class: 'btn small', onclick: () => send({ t: 'guild', op: 'kick', id: m.pid }) }, 'Kick'))))))),
        h('p', {}, 'If power drops below 5 per beacon, rivals can raid beacons twice as fast and plunder 15% of your vault.'),
        others.length > 0 && h('h3', {}, house ? 'Other banners' : 'Diplomacy & other guilds'),
        others.length > 0 && h('table', {}, h('tbody', {}, ...others.map((o) => {
          const isAlly = g.allies.includes(o.id);
          const isEnemy = g.enemies.includes(o.id);
          const asked = g.allyAsks.includes(o.id);
          return h('tr', {},
            h('td', {},
              this.tag(o.tag, o.col),
              o.name,
              isAlly ? h('span', { class: 'badge ally' }, 'ALLY') : null,
              isEnemy ? h('span', { class: 'badge enemy' }, 'ENEMY') : null,
              o.raidable ? h('span', { class: 'badge raid' }, 'RAIDABLE') : null),
            h('td', { class: 'n' }, `Pwr ${o.power}`),
            h('td', { class: 'n' }, `${o.beacons}/${o.maxBeacons} lit`),
            h('td', { class: 'n' }, `Vault ${o.vault}`),
            h('td', { class: 'act' }, mine && h('span', {},
              !isAlly && !factionFor(o.id) && h('button', { class: 'btn small', onclick: () => send({ t: 'guild', op: 'ally', id: o.id }) }, asked ? 'Accept ally' : 'Ally'), ' ',
              !isEnemy && h('button', { class: 'btn small', onclick: () => send({ t: 'guild', op: 'enemy', id: o.id }) }, 'Enemy'), ' ',
              (isAlly || isEnemy) && h('button', { class: 'btn small', onclick: () => send({ t: 'guild', op: 'neutral', id: o.id }) }, 'Neutral'))));
        }))),
      ];
    }
    const guilds = this.guilds.filter((o) => !factionFor(o.id));
    const name = h('input', { class: 'field', maxlength: 22, placeholder: 'Guild name', 'aria-label': 'Guild name' });
    const tag = h('input', { class: 'field', maxlength: 4, placeholder: 'TAG', 'aria-label': 'Tag, 2 to 4 letters' });
    let col = 0;
    const sws = GUILD_COLORS.map((c, i) => h('button', { class: 'sw', type: 'button', c: css(c), 'aria-label': `Colour ${i + 1}`, 'aria-pressed': String(i === 0), onclick: () => {
      col = i;
      sws.forEach((s, k) => s.setAttribute('aria-pressed', String(k === i)));
    } }));
    return [
      h('h2', {}, this.features?.factions ? 'Choose a faction' : 'Guilds'),
      this.features?.factions && h('p', {}, 'Fly a banner, hold beacons and pool spoils in the Lantern Drive. Any element can join.'),
      this.features?.factions && recruitment(this.guilds, (id) => send({ t: 'guild', op: 'enlist', id })),
      h('h3', {}, 'Found your own guild'),
      h('p', {}, 'Lead a crew, choose allies and set a home beacon. Guildmates cannot hurt each other.'),
      h('form', { class: 'form', onsubmit: (e: Event) => {
        e.preventDefault();
        send({ t: 'guild', op: 'create', name: name.value, tag: tag.value, col });
        (document.activeElement as HTMLElement)?.blur();
      } }, name, tag, h('div', { class: 'looks' }, ...sws), h('button', { class: 'btn hot', type: 'submit' }, 'Found guild')),
      guilds.length > 0 && h('h3', {}, 'Player guilds'),
      guilds.length > 0 && h('table', {}, h('tbody', {}, ...guilds.map((o) => h('tr', {},
        h('td', {}, this.tag(o.tag, o.col), o.name),
        h('td', { class: 'n' }, `${o.size} in`),
        h('td', { class: 'n' }, `${o.beacons} lit`),
        h('td', { class: 'n' }, `${o.score} renown`),
        h('td', { class: 'act' }, h('button', { class: 'btn small', disabled: !o.open, onclick: () => send({ t: 'guild', op: 'join', id: o.id }) }, o.open ? 'Join' : 'Invite only')))))),
    ];
  }

  private peoplePanel(): Child[] {
    const send = this.hooks.send;
    const rows = [...this.roster.values()].sort((a, b) => b.lvl - a.lvl);
    return [
      h('h2', {}, `${rows.length} in this realm`),
      h('table', {}, h('tbody', {}, ...rows.map((r) => h('tr', {},
        h('td', {}, this.tag(r.tag, r.col), r.name + (r.id === this.myId ? ' (you)' : '')),
        h('td', {}, `Level ${r.lvl}`),
        h('td', { class: 'n' }, `${r.kills} KOs`),
        h('td', { class: 'act' }, r.id !== this.myId && h('span', {},
          h('button', { class: 'btn small hot', onclick: () => { send({ t: 'duel', op: 'ask', id: r.id }); this.close(); } }, 'Duel'), ' ',
          this.guild && !r.tag && h('button', { class: 'btn small', onclick: () => send({ t: 'guild', op: 'invite', id: r.id }) }, 'Invite'), ' ',
          h('button', { class: 'btn small', onclick: () => {
            if (!this.muted.delete(r.name)) this.muted.add(r.name);
            this.render();
          } }, this.muted.has(r.name) ? 'Unmute' : 'Mute'))))))),
      h('h3', {}, 'Best of all time'),
      h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Name'), h('th', { class: 'n' }, 'Level'), h('th', { class: 'n' }, 'KOs'), h('th', { class: 'n' }, 'Duels won'))),
        h('tbody', {}, ...this.top.map((r) => h('tr', {}, h('td', {}, (r.tag ? `[${r.tag}] ` : '') + r.name), h('td', { class: 'n' }, String(r.lvl)), h('td', { class: 'n' }, String(r.kills)), h('td', { class: 'n' }, String(r.wins)))))),
    ];
  }

  private mapPanel(): Child[] {
    this.mapCanvas = h('canvas', { width: 1100, height: 1100 });
    return [this.mapCanvas, this.touch && h('button', { class: 'btn small map-home', onclick: () => {
      this.close();
      this.hooks.send({ t: 'home' });
    } }, 'Go home')];
  }

  // An Auto transition must not replace a slider while the player drags it.
  refreshGraphics() {
    this.renderMode.replaceChildren(this.hooks.graphicsStatus());
  }

  private helpPanel(): Child[] {
    this.refreshGraphics();
    const el = this.prog?.el ?? 0;
    const end = h('button', { class: 'btn small', type: 'button' }, 'End practice');
    let confirmExit = false;
    end.addEventListener('click', () => {
      if (confirmExit) return this.exitPractice?.();
      confirmExit = true;
      end.textContent = 'Discard practice and return to title';
    });
    const vol = h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: getVolume(), id: 'vol' });
    vol.addEventListener('input', () => setVolume(Number(vol.value)));
    const effects = h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: getSfxVolume(), id: 'effects' });
    effects.addEventListener('input', () => setSfxVolume(Number(effects.value)));
    effects.addEventListener('change', () => sfx('gate'));
    const sens = h('input', { type: 'range', min: 0.3, max: 2.5, step: 0.1, value: readLocal('ww.sens') ?? 1, id: 'sens' });
    sens.addEventListener('input', () => this.hooks.sens(Number(sens.value)));
    const opts = Object.entries(graphics).map(([q, label]) => h('button', { class: 'btn small', 'aria-pressed': String(q === this.quality), onclick: () => {
      this.changeQuality(q);
      this.render();
    } }, label));
    const rayOpts = Object.entries(tracing).map(([mode, label]) => h('button', {
      class: 'btn small', 'aria-pressed': String(mode === this.trace), onclick: () => {
        this.trace = traceMode(mode);
        writeLocal('ww.trace', this.trace);
        this.hooks.trace(this.trace);
        this.render();
      },
    }, label));
    const keys: [string, string][] = [['WASD', 'Move'], ['Space', 'Jump, hold to float'], ['Shift', 'Dodge'], ['Left click', 'Basic attack'], ['Right click', 'Second move'], ['Q', 'Third move'], ['E', 'Fourth move'], ['C', `Fifth move, from level ${SLOT_LEVELS[4]}`], ['V', `Sixth move, from level ${SLOT_LEVELS[5]}`], ['R', 'Overglow, when full'], ['1-5', 'Switch element'], ['F', 'Use a shrine'], ['B', 'Go home'], ['Enter', 'Chat'], ['P', 'Show ping']];
    return [
      h('h2', {}, 'Settings'),
      this.exitPractice && end,
      h('div', { class: 'set' },
        h('label', { for: 'vol' }, 'Master volume'), vol,
        h('label', { for: 'effects' }, 'Sound effects'), effects,
        h('label', { for: 'sens' }, 'Look speed'), sens,
        h('span', {}, 'Graphics'), this.hooks.exitLite ? h('span', {}, 'Lite mode') : h('div', { class: 'opts' }, ...opts),
        this.hooks.rays && h('span', {}, 'Ray tracing'),
        this.hooks.rays && h('div', { class: 'opts', role: 'group', 'aria-label': 'Ray tracing' }, ...rayOpts)),
      this.renderMode,
      h('p', {}, this.hooks.exitLite
        ? 'Lite uses smaller textures and turns off shadows and rays. Exit Lite mode on the title screen to use your saved settings.'
        : 'Auto trades resolution and detail for smoother play, then restores them when it can. HD favours sharpness.'),
      this.hooks.rays && h('p', {}, 'Screen-space rays add close shadows and water reflections. Auto enables them on High and HD. Only objects in view can appear in reflections.'),
      h('h3', {}, 'How it works'),
      h('p', {}, `You start with one element. Shrines teach the rest, at levels 2, 4, 6 and 8. Every element opens a fifth move at level ${SLOT_LEVELS[4]} and a sixth at level ${SLOT_LEVELS[5]}. Creatures, duels and beacons all give experience. Nobody can hurt you inside the Hearth’s lamp posts; past them, anyone can.`),
      this.touch
        ? h('p', {}, 'Move with the stick and drag the view to aim. Hold Jump to float. Tap an element to switch and a move to cast. The curved arrow dodges and the rainbow star triggers Overglow. To return to the Hearth, open Map, tap Go home and stand still out of combat.')
        : h('div', { class: 'keys' }, ...keys.map(([k, t]) => h('div', {}, h('kbd', {}, k), ' ' + t))),
      h('h3', {}, 'Lantern Run'),
      h('p', {}, 'Cross the gold ring beside the north path in the Hearth. Chase gold, use the mint ring to plan your turn, then race back through the first ring. Blinking resets the lap. A firefly replays your best lap. Each ring shows how far ahead or behind you are. Replays stay on this device.'),
      this.features?.perfectDodge && h('h3', {}, 'Perfect dodge'),
      this.features?.perfectDodge && h('p', {}, 'Dodge just as a hit lands to recover the ' + DODGE.cost + ' Focus you spent and gain up to ' + DODGE.perfectGlow + ' Glow. Watch for a mint flash.'),
      h('h3', {}, 'Factions'),
      h('p', {}, (this.touch ? 'Tap Factions' : 'Open Factions with G') + (this.features?.factions
        ? ' to join a banner or found a guild. Bring spoils back to the Hearth and deposit them to fill the Lantern Drive. Every full bar earns renown and a burst of Glow.'
        : ' to join or found a guild. Deposit spoils at the Hearth or a beacon you hold to earn renown.')),
      h('h3', {}, `${ELEMENTS[el].name} moves`),
      h('div', { class: 'book' }, ...MOVES[el].map((m, i) => {
        const shut = (this.prog?.lvl ?? 1) < SLOT_LEVELS[i];
        return h('div', { c: css(ELEMENTS[el].color), class: shut ? 'shut' : '' }, icon(KIND_ICON[m.kind]) as unknown as Node, h('span', {}, h('b', {}, m.name, !this.touch && h('kbd', {}, KEYS[i])), m.desc, shut && h('em', {}, ` Opens at level ${SLOT_LEVELS[i]}.`)));
      })),
      h('h3', {}, 'Reactions'),
      h('p', {}, 'Volt on a soaked target conducts. Ember on soaked bursts into steam. Stone on soaked mires them in place. Gale on a burning target spreads the fire. Tide on burning quenches for extra damage.'),
    ];
  }
}

const touchy = () => matchMedia('(pointer: coarse)').matches;
