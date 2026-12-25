import { ELEMENTS } from '../../../shared/moves.ts';
import { ARTS, GOAL, type Standing } from '../../../shared/kindling.ts';
import { css, EL_ICON, h, icon } from '../dom.ts';

// The page around the map. It is told what is true and shows it; every choice goes back through the hooks.

export const SPENDS = [10, 20, 35, 60, 100];

export interface Row {
  id: number;
  name: string;
  color: number;
  share: number;
  you: boolean;
  bot: boolean;
  place: number;
}
export interface Chip {
  key: string;
  text: string;
  color: number;
  /** a button on the chip, if it asks for something */
  yes?: string;
}
export interface Card {
  id: number;
  name: string;
  color: number;
  el: number;
  bot: boolean;
  land: string;
  glow: string;
  truce: { text: string; on: boolean };
}
export interface HudHooks {
  spend(i: number): void;
  auto(on: boolean): void;
  art(): void;
  home(): void;
  select(id: number): void;
  truce(id: number): void;
  chip(key: string): void;
  leave(): void;
  sound(): boolean;
}

const seen = (e: HTMLElement, on: boolean) => e.hidden === on && (e.hidden = !on);
const say = (e: HTMLElement, t: string) => e.textContent !== t && (e.textContent = t);

export class Hud {
  private hooks: HudHooks;
  private root = document.getElementById('kd')!;
  private clock = h('b');
  private under = h('span');
  private rows = Array.from({ length: 9 }, () => {
    const name = h('span');
    const place = h('i');
    const share = h('em');
    const el = h('button', { class: 'row', type: 'button', hidden: true, onclick: () => this.hooks.select(Number(el.dataset.id)) }, place, name, share);
    return { el, name, place, share };
  });
  private chips = h('div', { class: 'chips' });
  private chipKey = '';
  private toasts = h('div', { class: 'toasts', role: 'status' });
  private fill = h('i');
  private count = h('b');
  private rate = h('span');
  private bar = h('div', { class: 'lamp' }, this.fill, h('u'), this.count, this.rate);
  private spends = SPENDS.map((p, i) => h('button', { type: 'button', 'aria-label': `Spend ${p === 100 ? 'all' : p + '%'} of your glow with each push`, onclick: () => this.hooks.spend(i) }, p === 100 ? 'All' : `${p}%`));
  private autoBtn = h('button', { class: 'btn small auto', type: 'button', onclick: () => this.hooks.auto(this.autoBtn.getAttribute('aria-pressed') !== 'true') }, 'Creep');
  private artIcon = h('span', { class: 'aic' });
  private artName = h('b');
  private artNum = h('em');
  private artCover = h('i');
  private artBtn = h('button', { class: 'art', type: 'button', onclick: () => this.hooks.art() }, this.artCover, this.artIcon, h('span', {}, this.artName, h('kbd', {}, 'Q')), this.artNum);
  private dock = h('div', { class: 'dockk' },
    h('div', { class: 'spend', role: 'group', 'aria-label': 'Glow to spend with each push' }, h('span', {}, 'Each tap spends'), ...this.spends),
    this.bar,
    h('div', { class: 'acts' }, this.artBtn, this.autoBtn, h('button', { class: 'btn small', type: 'button', onclick: () => this.hooks.home() }, 'Find me')));
  private card = h('div', { class: 'card', hidden: true });
  private cardKey = '';
  private tip = h('div', { class: 'tip', hidden: true });
  private banner = h('div', { class: 'banner', hidden: true });
  private bannerKey = '';
  private over = h('div', { class: 'over', hidden: true });
  private count2 = h('span');
  private helpEl = h('div', { class: 'help', hidden: true });
  private netEl = h('div', { class: 'ping', hidden: true });

  constructor(hooks: HudHooks) {
    this.hooks = hooks;
    const sound = h('button', { class: 'btn small', type: 'button', onclick: () => say(sound, this.hooks.sound() ? 'Sound on' : 'Sound off') }, 'Sound');
    this.sound = sound;
    this.root.append(
      h('div', { class: 'list' }, ...this.rows.map((r) => r.el)),
      h('div', { class: 'clock' }, this.clock, this.under),
      h('div', { class: 'mid' }, this.banner, this.chips, this.toasts),
      h('div', { class: 'corner' },
        h('button', { class: 'btn small', type: 'button', onclick: () => this.help(true) }, 'How to play'),
        sound,
        h('button', { class: 'btn small', type: 'button', onclick: () => this.hooks.leave() }, 'Leave')),
      this.tip, this.card, this.dock, this.over, this.helpEl, this.netEl,
    );
    this.root.hidden = true;
    this.buildHelp();
  }
  private sound: HTMLElement;
  soundIs(on: boolean) {
    say(this.sound, on ? 'Sound on' : 'Sound off');
  }

  show(on: boolean) {
    this.root.hidden = !on;
  }

  private buildHelp() {
    const li = (b: string, t: string) => h('li', {}, h('b', {}, b), ' ', t);
    this.helpEl.append(h('div', { class: 'sheet' },
      h('h2', {}, 'How to play'),
      h('ul', {},
        li('Tap the map', 'to push your light that way. The whole border moves; the side facing your tap moves fastest.'),
        li('Light creeps by itself', 'into free ground, slowly. A push is much faster.'),
        li('Glow grows fastest at half full.', 'An empty lantern earns little, a full one nothing at all.'),
        li('Your Heart', 'keeps your light alive. Light cut off from it goes out, unless it holds a beacon or a shrine. Lose the Heart and a third of your glow goes too.'),
        li('Beacons', 'earn glow. Shrines lend you their element’s gift. Dens are hard to clear, pay well, and until then put out the light around them.'),
        li('Terrain matters.', 'Dunes are quick, high ground and fords are slow and dear. Good borders follow them.'),
        li('Select a rival', 'in the list, or press and hold on their light, to offer a truce. Truces last a minute, and none hold in the last one.')),
      h('p', { class: 'keys' }, 'Keys: 1 to 5 choose what each tap spends, Q uses your art, Space finds you, arrows or WASD move the map, + and − zoom.'),
      h('button', { class: 'btn', type: 'button', onclick: () => this.help(false) }, 'Got it')));
    this.helpEl.addEventListener('click', (e) => e.target === this.helpEl && this.help(false));
  }
  help(on: boolean) {
    seen(this.helpEl, on);
  }
  get helping() {
    return !this.helpEl.hidden;
  }

  time(secs: number, under: string, late: boolean) {
    const s = Math.max(0, Math.ceil(secs));
    say(this.clock, `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);
    this.clock.classList.toggle('late', late);
    say(this.under, under);
  }

  list(rows: Row[]) {
    this.rows.forEach((r, i) => {
      const d = rows[i];
      seen(r.el, Boolean(d));
      if (!d) return;
      r.el.dataset.id = String(d.id);
      r.el.style.setProperty('--c', css(d.color));
      r.el.classList.toggle('you', d.you);
      r.el.classList.toggle('bot', d.bot);
      say(r.place, String(d.place));
      say(r.name, d.name);
      say(r.share, `${(d.share * 100).toFixed(1)}%`);
    });
  }

  glow(bank: number, cap: number, rate: number) {
    const f = Math.min(1, bank / cap);
    this.fill.style.transform = `scaleX(${f.toFixed(4)})`;
    say(this.count, `${Math.round(bank)} glow`);
    say(this.rate, f > 0.93 ? 'Full. Spend some!' : `+${rate.toFixed(1)} a second`);
    this.bar.classList.toggle('full', f > 0.93);
    this.bar.classList.toggle('sweet', f > 0.3 && f < 0.7);
  }

  spend(i: number) {
    this.spends.forEach((b, k) => b.setAttribute('aria-pressed', String(k === i)));
  }
  auto(on: boolean) {
    this.autoBtn.setAttribute('aria-pressed', String(on));
    say(this.autoBtn, on ? 'Creep on' : 'Creep off');
    this.autoBtn.title = on ? 'Your light spreads into free ground by itself' : 'Your light only moves when you push it';
  }

  element(el: number) {
    this.root.style.setProperty('--el', css(ELEMENTS[el].color));
    this.artIcon.replaceChildren(icon(EL_ICON[el]));
    say(this.artName, ARTS[el].name);
    this.artBtn.title = ARTS[el].desc;
  }
  /** wait: seconds until it is ready. whole: how long a full wait is. */
  art(wait: number, whole: number, aiming: boolean) {
    this.artCover.style.transform = `scaleX(${wait > 0 ? Math.min(1, wait / whole).toFixed(3) : 0})`;
    say(this.artNum, wait > 0 ? String(Math.ceil(wait)) : '');
    this.artBtn.classList.toggle('ready', wait <= 0);
    this.artBtn.classList.toggle('aiming', aiming);
  }

  setChips(list: Chip[]) {
    const key = JSON.stringify(list);
    if (key === this.chipKey) return;
    this.chipKey = key;
    this.chips.replaceChildren(...list.map((c) =>
      h('div', { class: c.yes ? 'chip ask' : 'chip', c: css(c.color) }, h('span', {}, c.text), c.yes && h('button', { class: 'btn small', type: 'button', onclick: () => this.hooks.chip(c.key) }, c.yes))));
  }

  toast(text: string, kind: '' | 'good' | 'bad' = '') {
    // The same news twice in a row says it once, for longer.
    const last = this.toasts.lastElementChild;
    if (last?.textContent === text) last.remove();
    const t = h('div', { class: 'toast ' + kind }, text);
    this.toasts.append(t);
    while (this.toasts.children.length > 3) this.toasts.firstElementChild!.remove();
    setTimeout(() => t.remove(), 3600);
  }

  setBanner(title: string, text = '', button?: { text: string; go(): void }) {
    const key = title + '|' + text + '|' + (button?.text ?? '');
    if (key === this.bannerKey) return;
    this.bannerKey = key;
    seen(this.banner, title !== '');
    this.banner.replaceChildren(h('b', {}, title), text && h('span', {}, text), button ? h('button', { class: 'btn hot', type: 'button', onclick: button.go }, button.text) : '');
  }

  setCard(c: Card | null) {
    const key = JSON.stringify(c);
    if (key === this.cardKey) return;
    this.cardKey = key;
    seen(this.card, c !== null);
    if (!c) return;
    // Rebuilt often while open, so a click must not depend on one element surviving between press and release.
    this.card.replaceChildren(
      h('button', { class: 'x', type: 'button', 'aria-label': 'Close', onpointerdown: () => this.hooks.select(0) }, '×'),
      h('b', { c: css(c.color) }, c.name),
      h('p', {}, c.bot ? 'Bot. ' : '', `${ELEMENTS[c.el].name}. ${ARTS[c.el].gift.replace('you ', 'them ').replace('Your', 'Their')}`),
      h('p', {}, `${c.land} of the ground, ${c.glow} glow`),
      h('button', { class: 'btn small', type: 'button', disabled: !c.truce.on, onpointerdown: () => this.hooks.truce(c.id) }, c.truce.text));
  }

  /** The controls wait until there is something to spend. */
  playing(on: boolean) {
    seen(this.dock, on);
  }

  setTip(t: string) {
    seen(this.tip, t !== '');
    say(this.tip, t);
  }

  net(t: string) {
    seen(this.netEl, t !== '');
    say(this.netEl, t);
  }

  results(list: Standing[] | null, you: number, colors: number[], left = 0, card?: (title: string, subtitle: string) => HTMLCanvasElement | null) {
    if (!list) return seen(this.over, false);
    if (this.over.hidden) {
      const mine = list.findIndex((s) => s.id === you);
      const won = list[0].id === you;
      const title = won ? 'The wild is yours' : `${list[0].name} lit the most`;
      const subtitle = won ? `You held ${(list[0].share * 100).toFixed(0)}% of the ground.` : mine < 0 ? '' : `You came ${nth(mine + 1)} of ${list.length}.`;
      const line = (s: Standing, i: number) => h('li', { c: css(colors[s.id]), class: s.id === you ? 'you' : '' }, h('i', {}, String(i + 1)), h('span', {}, s.name), h('em', {}, s.share ? `${(s.share * 100).toFixed(1)}%` : `out, held ${(s.best * 100).toFixed(1)}%`));
      const snap = card?.(title, subtitle) ?? null;
      const saveBtn = snap
        ? h('button', {
            class: 'btn small hot',
            type: 'button',
            onclick: () => {
              const a = document.createElement('a');
              a.download = 'kindling-round.png';
              a.href = snap.toDataURL('image/png');
              a.click();
            },
          }, 'Save card')
        : null;
      if (snap) snap.className = 'end-card';
      this.over.replaceChildren(h('div', { class: 'sheet' },
        h('h2', {}, title),
        h('p', {}, subtitle),
        snap ?? '',
        h('ol', {}, ...list.slice(0, 5).map(line), ...(mine > 4 ? [line(list[mine], mine)] : [])),
        h('div', { class: 'over-acts' }, saveBtn ?? '', h('p', { class: 'next' }, this.count2))));
    }
    seen(this.over, true);
    say(this.count2, `A new stretch of the wild in ${Math.max(0, Math.ceil(left))}`);
  }
}

const nth = (n: number) => n + (n % 100 > 10 && n % 100 < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'));
export const GOAL_TEXT = `First to ${Math.round(GOAL * 100)}%, or the most when time runs out`;
