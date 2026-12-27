import { moonPhase } from '../../shared/moons.ts';
import { REACTIONS } from '../../shared/moves.ts';
import { hashString, rng } from '../../shared/noise.ts';
import { readLocal, writeLocal } from './storage.ts';
import recipes from './trial-recipes.json' with { type: 'json' };

export const RUSH_SECONDS = 45;
const phases = ['New moon', 'First quarter', 'Full moon', 'Last quarter'];

export function rushCourse(day: string) {
  const phase = moonPhase(day);
  const bonus = recipes[(hashString(day) % recipes.length + phase) % recipes.length].rx;
  const label = phases[phase] + ' · ' + REACTIONS[bonus] + ' ×2';
  return { day, phase, bonus, label };
}

export function rushBest(day: string) {
  const score = Number(readLocal('ww.rush.v1.' + day));
  return score > 0 && score < 100000 && score % 100 === 0 ? score : 0;
}

/** Every five prompts include every reaction, with no repeat between decks.
 * The moon's double-score reaction always opens the first deck. */
export class SparkRush {
  course;
  score = 0;
  streak = 0;
  longest = 0;
  private random;

  constructor(day: string) {
    this.course = rushCourse(day);
    this.random = rng(hashString('rush:' + day));
  }

  deck(previous?: number) {
    const bag = [...recipes];
    for (let i = bag.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      [bag[i], bag[j]] = [bag[j], bag[i]];
    }
    const first = bag.findIndex(r => previous === undefined ? r.rx === this.course.bonus : r.rx !== previous);
    [bag[0], bag[first]] = [bag[first], bag[0]];
    return bag;
  }

  hit(rx: number) {
    this.longest = Math.max(this.longest, ++this.streak);
    const earned = 100 * Math.min(5, this.streak) * (rx === this.course.bonus ? 2 : 1);
    this.score += earned;
    return earned;
  }

  finish() {
    const best = rushBest(this.course.day);
    if (this.score > best) writeLocal('ww.rush.v1.' + this.course.day, String(this.score));
    return { best: Math.max(best, this.score), record: this.score > best };
  }
}
