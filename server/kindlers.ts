import { EMBER, GALE, STONE, TIDE } from '../shared/moves.ts';
import { ART_REACH, ARTS, BEATS, capOf, CELLS, gap, SEATS } from '../shared/kindling.ts';
import type { Kindling, Seat } from './kindling.ts';

// The minds that fill empty seats. They play by the same rules and see the same board as
// people do. Each one is a little different: some are patient, some are bullies.

export class Kindler {
  private rand: () => number;
  /** how full a lantern they like before spending, 0 to 1 */
  private patience: number;
  /** how much stronger than a neighbour they want to be before picking a fight */
  private nerve: number;
  /** seconds between decisions */
  private pace: number;
  private next = 0;
  private asked = 0;

  constructor(rand: () => number) {
    this.rand = rand;
    this.patience = 0.26 + rand() * 0.4;
    this.nerve = 0.8 + rand() * 0.9;
    this.pace = 2.4 + rand() * 3.4;
  }

  /** Someone has just stepped away from this seat: look around before doing anything rash. */
  wake(beat: number) {
    this.next = beat + 3 * BEATS;
  }

  think(k: Kindling, s: Seat) {
    if (k.beat < this.next) return;
    this.next = k.beat + Math.round((0.6 + this.rand() * 0.8) * this.pace * BEATS);
    this.answer(k, s);
    if (s.stunned > k.beat) return;
    const full = s.bank / capOf(s.land, s.beacons);
    if (this.art(k, s, full)) return;

    // Being pushed into comes first, if there is anything to push back with.
    const foe = k.seats.find((o) => o?.alive && (o.pushes.get(s.id)?.force ?? 0) > s.bank * 0.12);
    if (foe && full > 0.12 && !k.truced(s.id, foe.id)) {
      const c = this.edge(k, s, foe.id);
      if (c >= 0) return void k.push(s, c, 0.3 + this.rand() * 0.2);
    }
    if (full < this.patience) return;

    if (s.touch[0] > 6) {
      const goal = this.landmark(k, s);
      const c = goal >= 0 ? goal : this.edge(k, s, 0);
      if (c >= 0) k.push(s, c, 0.22 + this.rand() * 0.2);
      return;
    }
    const prey = this.weakest(k, s);
    if (prey) {
      const heart = gap(prey.heart, s.heart) < 70 && this.rand() < 0.6;
      const c = heart ? prey.heart : this.edge(k, s, prey.id);
      if (c >= 0) k.push(s, c, 0.35 + this.rand() * 0.3);
    } else if (full > 0.9) {
      // Full and hemmed in by stronger neighbours: better to lean on one than to waste it.
      const o = this.neighbours(k, s).sort((a, b) => b.touch[s.id] - a.touch[s.id])[0];
      const c = o ? this.edge(k, s, o.id) : -1;
      if (c >= 0) k.push(s, c, 0.25);
    }
    if (this.rand() < 0.08) this.ask(k, s);
  }

  private neighbours = (k: Kindling, s: Seat) => k.seats.filter((o) => o?.alive && s.touch[o.id] > 0 && !k.truced(s.id, o.id));

  /** The neighbour most worth pushing into, if any is soft enough. */
  private weakest(k: Kindling, s: Seat): Seat | null {
    let best: Seat | null = null;
    let score = 0;
    for (const o of this.neighbours(k, s)) {
      const odds = s.bank / (o.bank + 20);
      if (odds < this.nerve) continue;
      const v = odds * Math.sqrt(s.touch[o.id]) * (0.7 + this.rand() * 0.6);
      if (v > score) (score = v), (best = o);
    }
    return best;
  }

  /** A cell of `to`'s that touches s, chosen evenly from all of them. */
  private edge(k: Kindling, s: Seat, to: number): number {
    let n = 0;
    let pick = -1;
    const from = Math.floor(this.rand() * CELLS);
    for (let i = 0; i < CELLS && n < 40; i++) {
      const c = (from + i * 7919) % CELLS;
      if (k.owner[c] !== to || !k.field.ground[c]) continue;
      if (k.owner[c - 1] !== s.id && k.owner[c + 1] !== s.id && k.owner[c - 256] !== s.id && k.owner[c + 256] !== s.id) continue;
      if (this.rand() * ++n < 1) pick = c;
    }
    return pick;
  }

  /** The nearest landmark nobody holds. */
  private landmark(k: Kindling, s: Seat): number {
    let best = -1;
    let near = 55;
    k.field.marks.forEach((m, i) => {
      if (k.markOwner(i) || k.owner[m.cell]) return;
      const d = gap(m.cell, s.heart) * (m.kind === 'den' ? 1.7 : 1) * (0.8 + this.rand() * 0.4);
      if (d < near) (near = d), (best = m.cell);
    });
    return best;
  }

  private art(k: Kindling, s: Seat, full: number): boolean {
    if (s.art > k.beat || this.rand() > 0.4) return false;
    if (s.el === TIDE) return full < 0.5 && !k.art(s, s.heart);
    if (s.el === STONE) {
      const foe = k.seats.find((o) => (o?.pushes.get(s.id)?.force ?? 0) > 30);
      const c = foe ? this.edge(k, foe, s.id) : -1;
      return c >= 0 && !k.art(s, c);
    }
    if (s.el === GALE) {
      for (const [i, m] of k.field.marks.entries())
        if (m.kind !== 'den' && k.markOwner(i) !== s.id && gap(m.cell, s.heart) < ART_REACH + 10 && !k.art(s, m.cell)) return true;
      return false;
    }
    const foe = k.seats.filter((o) => o?.alive && o !== s && o.pushes.has(s.id))[0] ?? this.weakest(k, s);
    if (!foe) return false;
    const c = s.el === EMBER && gap(foe.heart, s.heart) < ART_REACH ? foe.heart : this.edge(k, s, foe.id);
    return c >= 0 && ARTS[s.el].aim === 'rival' && !k.art(s, c);
  }

  /** Say yes to a truce when it suits: not while winning against them, and not every time. */
  private answer(k: Kindling, s: Seat) {
    for (const id of [...s.asked]) {
      const o = k.seats[id];
      const winning = (s.pushes.get(id)?.force ?? 0) > o.bank * 0.4;
      if (!winning && this.rand() < 0.65) k.offer(s, id);
      s.asked.delete(id);
    }
  }

  /** Now and then, ask the biggest neighbour to leave them be. */
  private ask(k: Kindling, s: Seat) {
    if (k.beat < this.asked) return;
    this.asked = k.beat + 40 * BEATS;
    const o = this.neighbours(k, s).sort((a, b) => b.land - a.land)[0];
    if (o && o.land > s.land && o.id <= SEATS) k.offer(s, o.id);
  }
}
