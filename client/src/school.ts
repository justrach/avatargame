import type { Player, Sim } from '../../server/sim.ts';
import { DUMMY } from '../../shared/mobs.ts';
import { ELEMENTS, MOVES, REACTIONS, TIDE } from '../../shared/moves.ts';
import { css, EL_ICON, h, icon } from './dom.ts';
import { sfx } from './audio.ts';
import { RUSH_SECONDS, SparkRush } from './rush.ts';
import { readRally, rallyTime, rushDay, type Banner } from '../../shared/rally.ts';
import { reviewRally } from './share.ts';
import { voiceControls } from './voice-controls.ts';
import recipes from './trial-recipes.json' with { type: 'json' };
import './school.css';

export interface SchoolControls { cast(): void; exit(): void; banner?: Banner; rush?: string; streak?(count: number): void }
const bestKey = 'ww.school.v1';
const effects = [
  '', 'Arc hits a soaked target 50% harder.', 'Steam splashes nearby enemies.',
  'Wind carries the fire to nearby enemies.', 'Mud pins lighter foes in place.',
  'Water puts the fire out and slows the target.',
];
const seconds = (s: number) => s.toFixed(2) + 's';

/** An isolated local practice session. The actual Straw Wick's status starts the
 * countdown. Only a reaction event from the combat simulation earns a star. */
export class ComboSchool {
  private sim: Sim;
  private player: Player;
  private target;
  private controls: SchoolControls;
  private index = 0;
  private stage: 'first' | 'flying' | 'second' | 'checking' | 'won' | 'finished' = 'first';
  private until = 0;
  private began: number | null = null;
  private order = [...recipes];
  private invite = readRally(globalThis.location?.search ?? '');
  private rush?: SparkRush;
  private lastSecond = RUSH_SECONDS;
  private heading = h('b', {}, 'Combo School');
  private note = h('small', { hidden: true });
  private meter = h('i');
  private timer = h('div', { class: 'rush-time', hidden: true }, this.meter);
  private followUp: number | undefined;
  private voice = voiceControls(([first, second]) => {
    if (this.stage === 'first' && first === this.order[this.index].first) this.followUp = second;
    this.choose(first);
  });
  private title = h('h2');
  private clue = h('div', { class: 'lesson-clue', role: 'status' });
  private clock = h('span', { class: 'lesson-clock' });
  private stars = h('div', { class: 'lesson-stars' });
  private bar = h('i');
  private buttons = ELEMENTS.map((el, i) => h('button', {
    type: 'button', c: css(el.color), 'aria-label': el.name + ' · ' + MOVES[i][0].name,
    onclick: () => this.choose(i),
  }, icon(EL_ICON[i]), el.name, h('kbd', {}, String(i + 1))));
  private keys = h('div', { class: 'lesson-keys' }, ...this.buttons);
  private again = h('button', { class: 'btn hot score-again', hidden: true, onclick: () => this.restart() }, 'Shuffle & try again');
  private share = h('button', { class: 'btn', hidden: true }, 'Challenge a friend');
  private nextGame = h('button', { class: 'btn rush-next', hidden: true,
    onclick: () => this.restart(this.invite.rush ?? rushDay()) }, 'Play Spark Rush');
  private root: HTMLElement;

  constructor(sim: Sim, player: Player, controls: SchoolControls) {
    this.sim = sim;
    this.player = player;
    this.controls = controls;
    // The north path is flat across realms. Unlocked elements exist only in this MemoryStore.
    sim.teleport(player, 0, -18);
    this.target = sim.gloam.spawn(DUMMY, 0, -26, 0);
    this.target.yaw = 0;
    player.rec.att = (1 << ELEMENTS.length) - 1;
    sim.pushProgress(player);
    this.root = h('section', { class: 'school', 'aria-label': 'Combo School' },
      h('header', {}, this.heading, this.stars, this.clock,
        h('button', { class: 'btn small', onclick: controls.exit }, 'Exit')),
      h('div', { class: 'lesson' }, this.title, this.clue, this.note, h('div', { class: 'lesson-meter' }, this.bar)), this.timer,
      this.voice?.root, this.keys, h('div', { class: 'score-actions' }, this.again, this.share, this.nextGame));
    document.body.classList.add('school-mode');
    document.body.append(this.root);
    addEventListener('keydown', this.key);
    if (controls.rush) this.restart(controls.rush);
    else {
      if (this.invite.challenge) {
        this.note.hidden = false;
        this.note.textContent = 'Time to beat · ' + rallyTime(this.invite.challenge);
      }
      this.instruct();
    }
  }

  private key = (e: KeyboardEvent) => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'Escape') this.controls.exit();
    if (/^Digit[1-5]$/.test(e.code)) this.choose(Number(e.code[5]) - 1);
  };

  private progress() {
    if (this.rush) this.controls.streak?.(this.rush.streak);
    this.stars.textContent = this.rush ? this.rush.score + ' pts'
      : '★'.repeat(this.index) + '☆'.repeat(this.order.length - this.index);
  }

  private instruct(message = '') {
    const { first, second, rx } = this.order[this.index];
    const next = this.stage === 'first' ? first : second;
    this.progress();
    this.title.textContent = REACTIONS[rx] + ' · ' + ELEMENTS[first].name + ' → ' + ELEMENTS[second].name;
    const move = ELEMENTS[next].name;
    const power = MOVES[next][0].name;
    if (this.rush) {
      this.clue.textContent = message || (this.began === null ? 'Tap ' + move + ' to start the clock.'
        : 'Cast ' + move + ' · ' + this.rush.streak + ' in a row · ×' + Math.min(5, this.rush.streak + 1));
      this.note.textContent = this.rush.course.label + (this.invite.score ? ' · Beat ' + this.invite.score : '');
      this.root.classList.toggle('moonlit', rx === this.rush.course.bonus);
    } else {
      this.clue.textContent = message || (this.stage === 'first'
        ? 'Pick ' + move + ' to cast ' + power + '.'
        : 'Quick! Cast ' + power + ' with ' + move + '.');
    }
    this.buttons.forEach((b, i) => b.classList.toggle('next', i === next));
    this.bar.style.background = css(ELEMENTS[next].color);
  }

  private choose(el: number) {
    if (this.stage === 'finished' || this.timeUp()) return;
    // A quick second tap can arrive before the first projectile lands.
    if (this.stage === 'flying' && el === this.order[this.index].second) this.followUp = el;
    if (this.stage !== 'first' && this.stage !== 'second') return;
    const goal = this.order[this.index][this.stage];
    if (goal !== el) {
      if (this.rush) {
        const lost = this.rush.streak > 0;
        this.rush.streak = 0;
        this.instruct((lost ? 'Chain broken! ' : '') + 'Tap ' + ELEMENTS[goal].name + '.');
      } else this.instruct('Try ' + ELEMENTS[goal].name + ' for ' + MOVES[goal][0].name + '.');
      sfx('nope');
      return;
    }
    this.began ??= performance.now();
    this.sim.swapElement(this.player, el);
    this.controls.cast();
    this.stage = this.stage === 'first' ? 'flying' : 'checking';
    this.buttons[goal].classList.remove('next');
    this.until = this.sim.now + 0.95;
  }

  reaction(id: number, rx: number) {
    if (id !== this.target.id || this.stage !== 'checking' || this.order[this.index].rx !== rx || this.timeUp()) return;
    this.index++;
    this.until = this.sim.now + 1.5;
    this.stage = 'won';
    this.bar.style.transform = 'scaleX(1)';
    this.buttons.forEach(b => b.classList.remove('next'));
    if (this.rush) {
      const earned = this.rush.hit(rx);
      if (this.index === this.order.length) this.order.push(...this.rush.deck(rx));
      this.progress();
      this.title.textContent = REACTIONS[rx] + '  +' + earned;
      const { first, second } = this.order[this.index];
      this.clue.textContent = 'Next · ' + ELEMENTS[first].name + ' → ' + ELEMENTS[second].name;
      this.until = this.sim.now + 0.58;
      this.root.classList.add('scored');
      sfx(rx === this.rush.course.bonus ? 'milestone' : 'gate');
      return;
    }
    this.progress();
    this.title.textContent = REACTIONS[rx] + '!';
    this.clue.textContent = effects[rx];
    if (this.index === this.order.length) {
      const elapsed = (performance.now() - this.began!) / 1000;
      let best = elapsed;
      try {
        const old = Number(localStorage.getItem(bestKey));
        if (old > 0) best = Math.min(old, elapsed);
        localStorage.setItem(bestKey, String(best));
      } catch { /* Storage is optional. */ }
      this.clock.textContent = seconds(elapsed);
      const ms = Math.round(elapsed * 1000);
      const result = this.invite.challenge ? (ms < this.invite.challenge ? 'Challenge won!' : 'Try again!') : 'Five reactions!';
      this.title.textContent = result + ' · ' + rallyTime(ms);
      this.clue.textContent = 'Best on this device · ' + seconds(best);
      this.finish(ms >= 1000 && ms <= 3600000);
      this.share.onclick = () => reviewRally({ challenge: ms, banner: this.controls.banner });
    } else sfx('gate');
  }

  private finish(share: boolean) {
    this.stage = 'finished';
    this.buttons.forEach(b => b.classList.remove('next'));
    this.keys.hidden = true;
    this.again.hidden = false;
    this.share.hidden = !share;
    this.nextGame.hidden = !!this.rush;
    this.voice?.stop();
    if (this.voice) this.voice.root.hidden = true;
    sfx('finish');
  }

  // The tab may have been sleeping. Check the wall clock on input and reaction
  // delivery too, before accepting any score, regardless of simulation ticks.
  private timeUp() {
    if (!this.rush || this.began === null) return false;
    const left = Math.max(0, RUSH_SECONDS - (performance.now() - this.began) / 1000);
    this.meter.style.transform = 'scaleX(' + left / RUSH_SECONDS + ')';
    const second = Math.ceil(left);
    if (second !== this.lastSecond) {
      this.clock.textContent = second + 's';
      if (second > 0 && second <= 5) sfx('count');
      this.lastSecond = second;
      this.root.classList.toggle('hurry', second <= 5 && second > 0);
    }
    if (left > 0) return false;
    this.finish(this.rush.score > 0);
    const { best, record } = this.rush.finish();
    const { score, course, longest } = this.rush;
    const verdict = this.invite.score ? (score > this.invite.score ? 'Challenge won!' : score === this.invite.score ? 'A tie!' : 'Target ' + this.invite.score)
      : record ? 'New best!' : 'Time’s up!';
    this.title.textContent = verdict + ' · ' + score + ' pts';
    this.clue.textContent = this.index + (this.index === 1 ? ' combo' : ' combos') + ' · Longest chain ' + longest;
    this.note.textContent = course.day + ' · Best ' + best + ' pts';
    this.bar.style.transform = 'scaleX(0)';
    this.share.onclick = () => reviewRally({ rush: course.day, score, banner: this.controls.banner });
    return true;
  }

  private reset(message = '') {
    this.root.classList.remove('scored');
    this.followUp = undefined;
    this.voice?.stop();
    // Clear both primer effects before the next independent drill.
    this.target.st.soak = this.target.st.burn = this.target.st.rx = 0;
    this.stage = 'first';
    this.bar.style.transform = 'scaleX(0)';
    this.instruct(message);
  }

  private restart(day = this.rush?.course.day) {
    this.index = 0;
    this.began = null;
    this.clock.textContent = '';
    if (day) {
      this.rush = new SparkRush(day);
      this.order = this.rush.deck();
      this.timer.hidden = this.note.hidden = false;
      this.lastSecond = RUSH_SECONDS;
      this.meter.style.transform = 'scaleX(1)';
      this.heading.textContent = 'Spark Rush';
      this.root.setAttribute('aria-label', 'Spark Rush');
      this.root.classList.add('rush');
      this.clock.textContent = RUSH_SECONDS + 's';
      this.again.textContent = 'Play again';
      this.nextGame.hidden = true;
      // A run can end mid-cast. Keep any shot or cooldown out of the replay.
      this.player.cds.clear();
      for (const [id, shot] of this.sim.shots) if (shot.src === this.player) this.sim.shots.delete(id);
    } else {
      for (let i = this.order.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [this.order[i], this.order[j]] = [this.order[j], this.order[i]];
      }
    }
    this.keys.hidden = false;
    this.again.hidden = true;
    this.share.hidden = true;
    if (this.voice) this.voice.root.hidden = false;
    this.reset();
  }

  update() {
    if (this.stage === 'finished' || this.timeUp()) return;
    if (!this.rush && this.began !== null) this.clock.textContent = seconds((performance.now() - this.began) / 1000);
    const now = this.sim.now;
    const { first, seconds: window } = this.order[this.index] ?? {};
    if (this.stage === 'flying') {
      const end = first === TIDE ? this.target.st.soak : this.target.st.burn;
      if (end > now) {
        this.until = end;
        this.stage = 'second';
        this.instruct();
        const next = this.followUp;
        this.followUp = undefined;
        if (next !== undefined) this.choose(next);
      }
    }
    if (this.stage === 'second')
      this.bar.style.transform = 'scaleX(' + Math.max(0, (this.until - now) / window) + ')';
    if (this.stage !== 'first' && now >= this.until) {
      if (this.rush && this.stage !== 'won') this.rush.streak = 0;
      this.reset(this.stage === 'won' ? '' : 'The spark faded. Start again with ' + ELEMENTS[first].name + '.');
    }
  }

  close() {
    this.voice?.stop();
    removeEventListener('keydown', this.key);
    document.body.classList.remove('school-mode');
    this.root.remove();
  }
}
