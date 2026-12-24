import { ELEMENTS } from '../../shared/moves.ts';
import { HEARTH_R, RING, type WorldGen } from '../../shared/world.ts';

const TILE = 256; // metres
const PX = 64;
const GROUND = [[134, 176, 76], [192, 138, 69], [231, 197, 135], [221, 232, 243], [90, 138, 114]];
const hex = (c: number) => '#' + c.toString(16).padStart(6, '0');

export interface MapState {
  x: number;
  z: number;
  yaw: number;
  owners: Map<string, { col: number; tag: string }>;
  people: { x: number; z: number; color: string }[];
  boss: { x: number; z: number } | null;
}

/** Paints the same generated world as a paper map, one tile at a time. */
export class WorldMap {
  private gen: WorldGen;
  private tiles = new Map<string, HTMLCanvasElement>();
  private budget = 0;

  constructor(gen: WorldGen) {
    this.gen = gen;
  }

  private tile(i: number, j: number): HTMLCanvasElement | null {
    const k = i + ',' + j;
    const hit = this.tiles.get(k);
    if (hit) return hit;
    if (this.budget-- <= 0) return null;
    const c = document.createElement('canvas');
    c.width = c.height = PX;
    const g = c.getContext('2d')!;
    const img = g.createImageData(PX, PX);
    const step = TILE / PX;
    let row: number[] = [];
    for (let b = 0; b < PX; b++) {
      const prev = row;
      row = [];
      for (let a = 0; a < PX; a++) {
        const x = i * TILE + a * step;
        const z = j * TILE + b * step;
        const h = this.gen.carve(x, z);
        row.push(h);
        let col: number[];
        if (h < 0) {
          const d = Math.min(1, -h / 7);
          col = [96 - d * 45, 178 - d * 62, 190 - d * 45];
        } else if (h < 1.4) col = [232, 214, 166];
        else {
          const { w } = this.gen.climate(x, z);
          col = [0, 1, 2].map((q) => w.reduce((s, v, n) => s + v * GROUND[n][q], 0));
          if (h > 46) col = [240, 244, 250];
          // Light from the north-west, plus a contour every 8 m.
          const up = prev[a] ?? h;
          const left = row[a - 1] ?? h;
          const shade = Math.max(-34, Math.min(34, (h - up + h - left) * 9));
          const line = Math.floor(h / 8) !== Math.floor(up / 8) || Math.floor(h / 8) !== Math.floor(left / 8) ? -16 : 0;
          col = col.map((v) => v + shade + line);
        }
        const p = (b * PX + a) * 4;
        img.data[p] = col[0];
        img.data[p + 1] = col[1];
        img.data[p + 2] = col[2];
        img.data[p + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    this.tiles.set(k, c);
    if (this.tiles.size > 220) this.tiles.delete(this.tiles.keys().next().value!);
    return c;
  }

  /** span: metres from the centre to the edge */
  draw(cv: HTMLCanvasElement, s: MapState, span: number, names: boolean, tilesPerFrame: number) {
    this.budget = tilesPerFrame;
    const g = cv.getContext('2d')!;
    const W = cv.width;
    const k = W / 2 / span;
    g.fillStyle = '#d9c79c';
    g.fillRect(0, 0, W, W);
    const sx = (x: number) => W / 2 + (x - s.x) * k;
    const sz = (z: number) => W / 2 + (z - s.z) * k;
    const near = (a: number) => Math.floor(a / TILE);
    const order: [number, number][] = [];
    for (let i = near(s.x - span); i <= near(s.x + span); i++) for (let j = near(s.z - span); j <= near(s.z + span); j++) order.push([i, j]);
    const ci = s.x / TILE - 0.5;
    const cj = s.z / TILE - 0.5;
    order.sort((a, b) => Math.hypot(a[0] - ci, a[1] - cj) - Math.hypot(b[0] - ci, b[1] - cj));
    g.imageSmoothingEnabled = true;
    for (const [i, j] of order) {
      const t = this.tile(i, j);
      if (t) g.drawImage(t, sx(i * TILE), sz(j * TILE), TILE * k + 1, TILE * k + 1);
    }
    const u = W / 190; // unit so marks read the same at any size
    const f = names ? 0.42 : 1;
    const dot = (x: number, z: number, r: number, fill: string, edge = '#2a2233') => {
      g.beginPath();
      g.arc(sx(x), sz(z), r * u * f, 0, 7);
      g.fillStyle = fill;
      g.fill();
      g.lineWidth = 1.6 * u * f;
      g.strokeStyle = edge;
      g.stroke();
    };
    const label = (x: number, z: number, m: string) => {
      if (!names) return;
      g.font = `${W / 52}px "Londrina Solid"`;
      g.textAlign = 'center';
      g.lineWidth = W / 220;
      g.strokeStyle = 'rgba(244,232,204,.85)';
      g.fillStyle = '#2a2233';
      g.strokeText(m, sx(x), sz(z) + W / 34);
      g.fillText(m, sx(x), sz(z) + W / 34);
    };
    g.beginPath();
    g.arc(sx(0), sz(0), HEARTH_R * k, 0, 7);
    g.fillStyle = 'rgba(255,190,80,.35)';
    g.fill();
    dot(0, 0, 5, '#ffb648');
    label(0, 0, 'The Hearth');
    dot(RING.x, RING.z, 3, '#f4e8cc');
    label(RING.x, RING.z, 'The Ring');
    for (const m of this.gen.landmarksNear(s.x, s.z, span * 1.45)) {
      const x = sx(m.x);
      const y = sz(m.z);
      const r = 4.6 * u * f;
      g.lineWidth = 1.6 * u * f;
      g.strokeStyle = '#2a2233';
      if (m.kind === 'shrine') {
        g.save();
        g.translate(x, y);
        g.rotate(Math.PI / 4);
        g.fillStyle = hex(ELEMENTS[m.el].color);
        g.fillRect(-r, -r, r * 2, r * 2);
        g.strokeRect(-r, -r, r * 2, r * 2);
        g.restore();
        label(m.x, m.z, ELEMENTS[m.el].name + ' shrine');
      } else if (m.kind === 'beacon') {
        const o = s.owners.get(m.key);
        g.beginPath();
        g.moveTo(x, y - r * 1.5);
        g.lineTo(x + r * 1.1, y + r);
        g.lineTo(x - r * 1.1, y + r);
        g.closePath();
        g.fillStyle = o ? hex(o.col) : '#cfc8dc';
        g.fill();
        g.stroke();
        label(m.x, m.z, m.name + (o ? ` [${o.tag}]` : ''));
      } else {
        g.beginPath();
        for (let i = 0; i < 10; i++) {
          const a = (i / 10) * Math.PI * 2;
          const q = r * (i % 2 ? 0.55 : 1.25);
          g.lineTo(x + Math.sin(a) * q, y + Math.cos(a) * q);
        }
        g.closePath();
        g.fillStyle = '#4a2c63';
        g.fill();
        label(m.x, m.z, m.name + ' den');
      }
    }
    for (const p of s.people) dot(p.x, p.z, 3, p.color);
    if (s.boss) {
      // Clamp to the edge so it always points the way.
      const d = Math.hypot(s.boss.x - s.x, s.boss.z - s.z);
      const q = Math.min(1, (span * 0.88) / (d || 1));
      dot(s.x + (s.boss.x - s.x) * q, s.z + (s.boss.z - s.z) * q, 5.5, '#ff4f96', '#fff');
    }
    g.save();
    g.translate(W / 2, W / 2);
    g.rotate(Math.PI - s.yaw);
    g.beginPath();
    const r = 7 * u * f;
    g.moveTo(0, -r * 1.2);
    g.lineTo(r * 0.8, r * 0.8);
    g.lineTo(0, r * 0.35);
    g.lineTo(-r * 0.8, r * 0.8);
    g.closePath();
    g.fillStyle = '#fffaf0';
    g.fill();
    g.lineWidth = 2 * u * f;
    g.strokeStyle = '#2a2233';
    g.stroke();
    g.restore();
  }
}
