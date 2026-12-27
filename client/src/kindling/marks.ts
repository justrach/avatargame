import { ELEMENTS } from '../../../shared/moves.ts';
import { ARTS, CELLS, cellX, cellY, N, SEATS, type Mark, type Phase, type Ring, type SeatView } from '../../../shared/kindling.ts';
import { css, EL_ICON } from '../dom.ts';

// Everything written over the board: names, Hearts, landmarks, rings and taps.

export interface View {
  /** cell under the middle of the screen, and screen pixels to a cell */
  x: number;
  y: number;
  zoom: number;
  w: number;
  h: number;
}
export interface Scene {
  phase: Phase;
  you: number;
  beat: number;
  seats: (SeatView | undefined)[];
  bank: number[];
  owner: Uint8Array;
  marks: Mark[];
  rings: Ring[];
  colors: number[];
  /** the art being aimed: where the pointer is, and how wide it lands */
  aim: { x: number; y: number; r: number } | null;
  /** no names left of this many pixels, where the title is written */
  hush: number;
}
interface Ripple {
  x: number;
  y: number;
  t: number;
  color: string;
  big: number;
}

const INK = '#1b1529';
const PAPER = '#f7edd4';
const FLAMES = EL_ICON.map((d) => new Path2D(d));

export class Marks {
  private g: CanvasRenderingContext2D | null;

  get ok() { return this.g !== null; }
  private depth = new Uint8Array(CELLS);
  /** where each owner's name sits, easing towards where it should, and how much room there is */
  private spots: ({ x: number; y: number; r: number; tx: number; ty: number; tr: number; c: number } | null)[] = new Array(SEATS + 1).fill(null);
  private ripples: Ripple[] = [];

  constructor(cv: HTMLCanvasElement) {
    try { this.g = cv.getContext('2d'); }
    catch { this.g = null; }
  }

  ripple(x: number, y: number, color: string, big = 1) {
    this.ripples.push({ x, y, t: performance.now(), color, big });
    if (this.ripples.length > 40) this.ripples.shift();
  }

  clear() {
    this.spots.fill(null);
    this.ripples.length = 0;
  }

  /** Finds the roomiest spot inside each owner's light. */
  measure(owner: Uint8Array) {
    const d = this.depth;
    for (let c = 0; c < CELLS; c++) {
      const o = owner[c];
      const x = c & (N - 1);
      if (!o) d[c] = 0;
      else {
        const a = x && owner[c - 1] === o ? d[c - 1] : 0;
        const b = c >= N && owner[c - N] === o ? d[c - N] : 0;
        d[c] = Math.min(a, b, 250) + 1;
      }
    }
    const best = new Int32Array(SEATS + 1).fill(-1);
    for (let c = CELLS - 1; c >= 0; c--) {
      const o = owner[c];
      if (!o) continue;
      const x = c & (N - 1);
      const a = x < N - 1 && owner[c + 1] === o ? d[c + 1] : 0;
      const b = c < CELLS - N && owner[c + N] === o ? d[c + N] : 0;
      const v = Math.min(d[c], a + 1, b + 1);
      d[c] = v;
      if (best[o] < 0 || v > d[best[o]]) best[o] = c;
    }
    for (let o = 1; o <= SEATS; o++) {
      if (best[o] < 0) {
        this.spots[o] = null;
        continue;
      }
      const s = this.spots[o];
      // Stay put unless somewhere else is clearly roomier, or names would skip about.
      const c = s && owner[s.c] === o && d[s.c] > d[best[o]] * 0.8 ? s.c : best[o];
      const t = { tx: cellX(c) + 0.5, ty: cellY(c) + 0.5, tr: d[c], c };
      this.spots[o] = s ? Object.assign(s, t) : { ...t, x: t.tx, y: t.ty, r: t.tr };
    }
  }

  draw(v: View, s: Scene, now: number, dt: number) {
    const g = this.g;
    if (!g) return;
    const cv = g.canvas;
    const k = cv.width / v.w;
    g.setTransform(k, 0, 0, k, 0, 0);
    g.clearRect(0, 0, v.w, v.h);
    const X = (x: number) => v.w / 2 + (x - v.x) * v.zoom;
    const Y = (y: number) => v.h / 2 + (y - v.y) * v.zoom;
    const seen = (x: number, y: number, m = 40) => x > -m && y > -m && x < v.w + m && y < v.h + m;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    const words = (t: string, x: number, y: number, size: number, fill = PAPER, weight = 400) => {
      g.font = `${weight} ${size}px "Londrina Solid", "Arial Narrow", sans-serif`;
      g.lineWidth = Math.max(2.5, size / 5.5);
      g.strokeStyle = 'rgba(23,18,40,.82)';
      g.strokeText(t, x, y);
      g.fillStyle = fill;
      g.fillText(t, x, y);
    };

    for (const r of s.rings) {
      const x = X(cellX(r.cell) + 0.5);
      const y = Y(cellY(r.cell) + 0.5);
      const R = (r.kind === 'rampart' ? ARTS[2].r : 4) * v.zoom;
      const left = r.until - s.beat;
      if (left <= 0 || !seen(x, y, R)) continue;
      g.globalAlpha = Math.min(1, left / 15);
      g.strokeStyle = css(ELEMENTS[r.kind === 'rampart' ? 2 : 3].pale);
      g.lineWidth = r.kind === 'rampart' ? 4 : 2;
      g.setLineDash(r.kind === 'rampart' ? [14, 5] : [3, 6]);
      g.lineDashOffset = now / 60;
      g.beginPath();
      g.arc(x, y, R, 0, 7);
      g.stroke();
      g.setLineDash([]);
      g.globalAlpha = 1;
    }

    const u = Math.min(11, Math.max(5.5, 4 + v.zoom * 0.85));
    for (const m of s.marks) {
      const x = X(cellX(m.cell) + 0.5);
      const y = Y(cellY(m.cell) + 0.5);
      if (!seen(x, y)) continue;
      const o = s.owner[m.cell];
      if (m.kind === 'den' && o) continue; // cleared
      g.lineWidth = 2;
      g.strokeStyle = INK;
      g.beginPath();
      if (m.kind === 'shrine') {
        g.moveTo(x, y - u * 1.25);
        g.lineTo(x + u * 1.25, y);
        g.lineTo(x, y + u * 1.25);
        g.lineTo(x - u * 1.25, y);
        g.closePath();
        g.fillStyle = css(ELEMENTS[m.el].color);
      } else if (m.kind === 'beacon') {
        g.moveTo(x, y - u * 1.5);
        g.lineTo(x + u * 0.55, y - u * 0.5);
        g.lineTo(x + u, y + u);
        g.lineTo(x - u, y + u);
        g.lineTo(x - u * 0.55, y - u * 0.5);
        g.closePath();
        g.fillStyle = o ? css(s.colors[o]) : '#d8d0e4';
      } else {
        const beat = 1 + Math.sin(now / 300 + m.cell) * 0.08;
        for (let i = 0; i < 14; i++) {
          const a = (i / 14) * Math.PI * 2 + now / 9000;
          const q = u * (i % 2 ? 0.62 : 1.35) * beat;
          g.lineTo(x + Math.sin(a) * q, y + Math.cos(a) * q);
        }
        g.closePath();
        g.fillStyle = '#6b2f8a';
      }
      g.fill();
      g.stroke();
      if (o && m.kind !== 'den') {
        g.strokeStyle = css(s.colors[o]);
        g.lineWidth = 2;
        g.beginPath();
        g.arc(x, y, u * 1.75, 0, 7);
        g.stroke();
      }
      if (v.zoom > 6.5) words(m.kind === 'shrine' ? `${ELEMENTS[m.el].name} shrine` : m.kind === 'den' ? `${m.name} den` : m.name, x, y + u * 2 + 7, 14);
    }

    // Names, smallest first so the leaders end up on top.
    const ease = 1 - Math.exp(-dt * 5);
    const order = this.spots.map((p, i) => [p, i] as const).filter(([p]) => p).sort((a, b) => a[0]!.tr - b[0]!.tr);
    for (const [p, id] of order) {
      const q = p!;
      q.x += (q.tx - q.x) * ease;
      q.y += (q.ty - q.y) * ease;
      q.r += (q.tr - q.r) * ease;
      const seat = s.seats[id];
      const x = X(q.x);
      let y = Y(q.y);
      const size = Math.min(34, q.r * v.zoom * 0.46);
      if (!seat || size < 9 || x < s.hush || !seen(x, y, 80)) continue;
      // Step down out of the Heart's way.
      const hx = X(cellX(seat.heart) + 0.5);
      const hy = Y(cellY(seat.heart) + 0.5);
      if (Math.abs(hx - x) < size * 2.2 && Math.abs(hy - y) < size + 14) y = hy + size * 0.85 + 13;
      const long = Math.max(0.55, Math.min(1, 9 / Math.max(6, seat.name.length)));
      words(seat.name, x, y - size * 0.32, size * long, id === s.you ? '#ffe3a3' : PAPER, 900);
      if (size > 11) words(String(Math.round(s.bank[id] ?? 0)), x, y + size * 0.56, size * 0.62);
    }

    for (const seat of s.seats) {
      if (!seat?.alive) continue;
      const me = seat.id === s.you;
      const x = X(cellX(seat.heart) + 0.5);
      const y = Y(cellY(seat.heart) + 0.5);
      if (!seen(x, y)) continue;
      const r = (me ? 10 : 7) + Math.min(4, v.zoom * 0.35);
      if (me || s.phase === 'pick') {
        const halo = g.createRadialGradient(x, y, 0, x, y, r * 3.4);
        halo.addColorStop(0, me ? 'rgba(255,200,110,.75)' : 'rgba(255,240,210,.28)');
        halo.addColorStop(1, 'rgba(255,180,80,0)');
        g.fillStyle = halo;
        g.fillRect(x - r * 4, y - r * 4, r * 8, r * 8);
      }
      g.beginPath();
      g.arc(x, y, r, 0, 7);
      g.fillStyle = me ? '#fff3d0' : INK;
      g.fill();
      g.lineWidth = me ? 3 : 2;
      g.strokeStyle = css(s.colors[seat.id]);
      g.stroke();
      g.save();
      g.translate(x, y);
      g.scale(r / 16, r / 16);
      g.translate(-12, -12);
      g.fillStyle = me ? css(ELEMENTS[seat.el].deep) : css(ELEMENTS[seat.el].color);
      g.fill(FLAMES[seat.el], 'evenodd');
      g.restore();
      if (s.phase === 'pick') words(seat.name, x, y + r + 11, me ? 19 : 14, me ? '#ffe3a3' : PAPER);
    }

    this.ripples = this.ripples.filter((r) => now - r.t < 750);
    for (const r of this.ripples) {
      const t = (now - r.t) / 750;
      for (const lag of [0, 0.22]) {
        const q = Math.max(0, t - lag) / (1 - lag);
        if (q <= 0) continue;
        g.globalAlpha = (1 - q) ** 1.5;
        g.strokeStyle = r.color;
        g.lineWidth = 3.5 * (1 - q) + 1;
        g.beginPath();
        g.arc(X(r.x), Y(r.y), (6 + 30 * Math.sqrt(q)) * r.big, 0, 7);
        g.stroke();
      }
      g.globalAlpha = 1;
    }

    if (s.aim) {
      const { x, y, r } = s.aim;
      g.beginPath();
      g.arc(X(x), Y(y), Math.max(12, r * v.zoom), 0, 7);
      g.fillStyle = 'rgba(255,240,200,.16)';
      g.fill();
      g.lineWidth = 2.5;
      g.strokeStyle = '#fff3d0';
      g.setLineDash([7, 5]);
      g.stroke();
      g.setLineDash([]);
    }
  }
}
