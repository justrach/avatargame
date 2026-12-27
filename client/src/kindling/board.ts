import { CELLS, N, SEATS, type Field, type Standing } from '../../../shared/kindling.ts';
import { requestWebGL2 } from '../webgl.ts';
import { PX, type PaintJob } from './paint.ts';

// WebGL animates the borders and glows. Canvas 2D can display the same ownership grid.

const VERT = `#version 300 es
void main() { gl_Position = vec4(vec2((gl_VertexID << 1) & 2, gl_VertexID & 2) * 2.0 - 1.0, 0.0, 1.0); }`;

const FRAG = `#version 300 es
precision highp float;
uniform sampler2D uBase, uOwn, uPal;
uniform vec2 uRes, uCam;   // screen pixels; cell under the middle of the screen
uniform float uScale;      // cells to a pixel
uniform float uNow;        // seconds, wrapping with the stamps in uOwn
uniform float uTime, uYou, uPainted;
out vec4 color;

float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.0), f.x), f.y);
}
// r: owner, g: owner before, b: when it changed, a: 255 if going out, 128 if nobody can ever hold it
vec4 cell(ivec2 p) { return floor(texelFetch(uOwn, clamp(p, ivec2(0), ivec2(${N - 1})), 0) * 255.0 + 0.5); }
float since(vec4 c) { return mod(uNow * 40.0 - c.b, 256.0) / 40.0; }

void main() {
  vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) - uRes * 0.5;
  vec2 p = uCam + px * uScale;
  vec2 q = p + (vec2(noise(p * 0.7), noise(p * 0.7 + 31.0)) - 0.5) * 1.1;

  // The four nearest cells vote by how near they are, which turns a grid of squares into a soft coast.
  vec2 g = q - 0.5;
  ivec2 at = ivec2(floor(g));
  vec2 f = fract(g);
  float grit = noise(q * 2.3);
  vec4 ids, ws;
  float fresh = 0.0, loss = 0.0, dim = 0.0, shut = 0.0;
  for (int i = 0; i < 4; i++) {
    ivec2 o = ivec2(i & 1, i >> 1);
    vec4 c = cell(at + o);
    float w = (o.x == 1 ? f.x : 1.0 - f.x) * (o.y == 1 ? f.y : 1.0 - f.y);
    bool moving = c.r != c.g;
    float t = moving ? since(c) / 0.38 : 9.0;
    ids[i] = t > grit * 0.8 + 0.1 ? c.r : c.g;
    ws[i] = w;
    if (moving && ids[i] == c.r) fresh += w * max(0.0, 1.0 - t * 0.7);
    if (moving && c.g == uYou && c.r != 0.0) loss += w * max(0.0, 1.0 - t * 0.6);
    if (c.a > 200.0) dim += w; else if (c.a > 100.0) shut += w;
  }
  float id = 0.0, best = 0.0;
  for (int i = 0; i < 4; i++) {
    float s = dot(ws, vec4(equal(ids, vec4(ids[i]))));
    if (s > best) { best = s; id = ids[i]; }
  }
  float inside = 2.0 * best - 1.0; // 0 on a border, 1 a full cell in

  // Who else is near: a soft rim just inside a border, and light spilling just outside one.
  float other = 0.0;
  vec3 spill = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.785398;
    float n = cell(ivec2(floor(q + vec2(cos(a), sin(a)) * 2.1))).r;
    if (n != id) other += 0.125;
    if (n != 0.0) spill += texelFetch(uPal, ivec2(int(n), 0), 0).rgb * 0.125;
  }

  vec2 uv = p / ${N}.0;
  vec4 base = texture(uBase, uv);
  vec3 day = mix(vec3(0.2, 0.19, 0.26), base.rgb, uPainted);
  float water = clamp((1.0 - base.a) * 1.28, 0.0, 1.0) * uPainted;
  float glint = smoothstep(0.62, 0.9, noise(p * vec2(1.1, 2.6) + vec2(uTime * 0.35, uTime * 0.12)) * noise(p * vec2(2.3, 1.7) - uTime * 0.2) * 1.9);
  day += water * glint * 0.22;

  float grey = dot(day, vec3(0.3, 0.59, 0.11));
  // Unlit: moonlight. Dark enough that a lamp means something, clear enough to plan by.
  vec3 night = mix(vec3(grey), day, 0.5) * vec3(0.44, 0.47, 0.64) * mix(1.12, 0.66, grey) + vec3(0.012, 0.01, 0.035);
  vec3 col = night;
  float far = smoothstep(0.05, 0.3, uScale);
  if (id == 0.0) {
    col += spill * 0.34 * (0.6 + 0.4 * grit) * (1.0 - shut);
    // Peaks and deep water: bare, and darker than anything that can be lit.
    col = mix(col, vec3(dot(col, vec3(0.3, 0.59, 0.11))) * vec3(0.5, 0.48, 0.66), shut * 0.9);
  } else {
    vec3 pal = texelFetch(uPal, ivec2(int(id), 0), 0).rgb;
    bool you = id == uYou;
    vec3 lamp = day * vec3(1.1, 1.03, 0.92);
    col = mix(lamp, pal * (0.42 + 0.78 * grey), (you ? 0.58 : 0.7) + 0.05 * far);
    col += pal * other * (you ? 0.5 : 0.28);
    float line = max(0.34, uScale * 3.4);
    float edge = 1.0 - smoothstep(line * 0.55, line, inside);
    vec3 rim = you ? vec3(1.0, 0.9, 0.62) * (1.0 + 0.12 * sin(uTime * 2.4 + (p.x + p.y) * 0.5)) : mix(pal, vec3(1.0), 0.16) * 1.12;
    col = mix(col, rim, edge * (you ? 0.95 : 0.8));
    // Cut off from its Heart: guttering.
    float gutter = dim * (0.45 + 0.4 * noise(vec2(uTime * 7.0, dot(floor(p), vec2(0.37, 0.71)))));
    col = mix(col, night, clamp(gutter, 0.0, 0.85));
    col += fresh * (you ? vec3(0.42, 0.34, 0.16) : pal * 0.3);
  }
  col = mix(col, vec3(0.95, 0.16, 0.1), loss * 0.75);

  // Past the picture there is only dark.
  vec2 off = max(abs(uv - 0.5) - 0.487, 0.0);
  col = mix(col, vec3(0.05, 0.042, 0.1), clamp(max(off.x, off.y) * 77.0, 0.0, 1.0));

  vec2 v = px / uRes;
  col *= 1.0 - dot(v, v) * 0.34;
  color = vec4(col, 1.0);
}`;

const FADE_MS = 1100;

// The map card and the 2D board share a one-pixel-per-cell map. Cards have a
// packed owner array. Live cells use the shader's four bytes, including the
// flag for land that has lost its connection to a Heart or landmark.
const GROUND_INK = [0x161424, 0x3b4a4c, 0x50414c, 0x584b4c, 0x50536b, 0x33424a, 0x304565, 0x49445d];
function rasterMap(image: ImageData, field: Field | null, owners: Uint8Array, stride: 1 | 4, colors: number[], you: number) {
  const { data } = image;
  for (let c = 0; c < CELLS; c++) {
    const i = c * stride;
    const id = owners[i];
    let color = GROUND_INK[field?.ground[c] ?? 1];
    let k = 1;
    if (id) {
      color = colors[id] ?? 0xffffff;
      const edge = (c % N > 0 && owners[i - stride] !== id) || (c % N < N - 1 && owners[i + stride] !== id)
        || (c >= N && owners[i - N * stride] !== id) || (c < CELLS - N && owners[i + N * stride] !== id);
      k = edge ? 1.15 : id === you ? 1 : 0.88;
      if (stride === 4 && owners[i + 3] === 255) k *= 0.45;
    }
    const p = c * 4;
    data[p] = (color >> 16) * k;
    data[p + 1] = ((color >> 8) & 255) * k;
    data[p + 2] = (color & 255) * k;
    data[p + 3] = 255;
  }
}

function flatBoard(cv: HTMLCanvasElement) {
  try {
    const screen = cv.getContext('2d', { alpha: false });
    if (!screen) return null;
    const off = document.createElement('canvas');
    off.width = off.height = N;
    const tile = off.getContext('2d');
    return tile && { screen, tile, image: tile.createImageData(N, N) };
  } catch {
    // A browser can disallow drawing altogether.
    return null;
  }
}

export class Board {
  readonly ok: boolean;
  private cv: HTMLCanvasElement;
  private gl!: WebGL2RenderingContext;
  private flat: ReturnType<typeof flatBoard>;
  private u: Record<string, WebGLUniformLocation | null> = {};
  /** what the shader reads: owner, owner before, when, going out */
  private cells = new Uint8Array(CELLS * 4);
  private dirty = true;
  /** cells still fading from one owner to the next, and when each began */
  private moving = new Map<number, number>();
  private painters: Worker[] = [];
  private round = -1;
  private bands = 0;
  private painted = 0;
  field: Field | null = null;
  /** middle of the screen in cells, and cells to one screen pixel */
  x = N / 2;
  y = N / 2;
  scale = 0.3;
  you = 0;

  constructor(cv: HTMLCanvasElement) {
    this.cv = cv;
    const gl = requestWebGL2(cv);
    this.flat = gl ? null : flatBoard(cv);
    this.ok = !!(gl || this.flat);
    if (!gl) return;
    this.gl = gl;
    this.build();
    // A phone may take the graphics card back while the page is in the background.
    cv.addEventListener('webglcontextlost', (e) => e.preventDefault());
    cv.addEventListener('webglcontextrestored', () => {
      this.build();
      const r = this.round;
      this.round = -1;
      if (this.last) this.paint(this.last.realm, r);
    });
  }

  private build() {
    const gl = this.gl;
    const prog = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s) ?? 'shader failed');
      gl.attachShader(prog, s);
    }
    gl.linkProgram(prog);
    gl.useProgram(prog);
    for (const n of ['uBase', 'uOwn', 'uPal', 'uRes', 'uCam', 'uScale', 'uNow', 'uTime', 'uYou', 'uPainted']) this.u[n] = gl.getUniformLocation(prog, n);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    const tex = (unit: number, w: number, h: number, smooth: boolean) => {
      const t = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texStorage2D(gl.TEXTURE_2D, smooth ? 4 : 1, gl.RGBA8, w, h);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, smooth ? gl.LINEAR_MIPMAP_LINEAR : gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, smooth ? gl.LINEAR : gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    };
    tex(0, N * PX, N * PX, true); // the ground
    tex(1, N, N, false); // who holds what
    tex(2, 256, 1, false); // whose colour is which
    gl.uniform1i(this.u.uBase, 0);
    gl.uniform1i(this.u.uOwn, 1);
    gl.uniform1i(this.u.uPal, 2);
    this.dirty = true;
    if (this.colors) this.palette(this.colors);
  }

  private last: { realm: string } | null = null;

  /** Starts painting a round's ground. The board shows as soon as the first band is in. */
  paint(realm: string, round: number) {
    if (round === this.round) return;
    this.last = { realm };
    this.round = round;
    this.field = null;
    this.bands = 0;
    this.painted = 0;
    // The 2D map needs the field and landmarks only, so ask one painter for zero texture rows.
    const W = this.flat ? 0 : N * PX;
    const n = this.flat ? 1 : Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 4) - 1));
    while (this.painters.length < n) {
      const w = new Worker(new URL('./paint.worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e) => this.arrived(e.data);
      this.painters.push(w);
    }
    for (let i = 0; i < n; i++)
      this.painters[i].postMessage({ realm, round, from: (W * i) / n | 0, to: (W * (i + 1)) / n | 0, field: i === 0 } satisfies PaintJob);
  }

  private arrived(d: { round: number; field?: Field; from: number; to: number; picture?: Uint8ClampedArray }) {
    if (d.round !== this.round) return;
    if (d.field) {
      this.field = d.field;
      this.close();
    }
    if (this.flat || !d.picture) return;
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, d.from, N * PX, d.to - d.from, gl.RGBA, gl.UNSIGNED_BYTE, d.picture);
    if (++this.bands < this.painters.length) return;
    gl.generateMipmap(gl.TEXTURE_2D);
    this.ready = true;
  }
  private ready = false;

  /** Marks the ground nobody can hold. */
  private close() {
    if (this.field) for (let c = 0; c < CELLS; c++) if (!this.field.ground[c]) this.cells[c * 4 + 3] = 128;
    this.dirty = true;
  }

  private colors: number[] | null = null;
  palette(colors: number[]) {
    this.colors = colors;
    this.dirty = true;
    if (!this.ok || this.flat) return;
    const d = new Uint8Array(256 * 4);
    colors.forEach((c, i) => d.set([c >> 16, (c >> 8) & 255, c & 255, 255], i * 4));
    this.gl.activeTexture(this.gl.TEXTURE2);
    this.gl.texSubImage2D(this.gl.TEXTURE_2D, 0, 0, 0, 256, 1, this.gl.RGBA, this.gl.UNSIGNED_BYTE, d);
  }

  /** The whole board at once, with nothing fading. */
  reset(owner: Uint8Array) {
    this.moving.clear();
    for (let c = 0; c < CELLS; c++) this.cells.set([owner[c], owner[c], 0, 0], c * 4);
    this.close();
  }

  change(c: number, to: number, now: number) {
    const o = c * 4;
    this.cells[o + 1] = this.cells[o];
    this.cells[o] = to;
    this.cells[o + 2] = Math.floor((now / 1000) * 40) & 255;
    this.cells[o + 3] = 0;
    if (!this.flat) this.moving.set(c, now);
    this.dirty = true;
  }

  /** Marks which lit cells are cut off and going out. */
  gutter(owner: Uint8Array, anchored: Uint8Array) {
    for (let c = 0; c < CELLS; c++) {
      if (!owner[c]) continue;
      const v = anchored[c] ? 0 : 255;
      if (this.cells[c * 4 + 3] === v) continue;
      this.cells[c * 4 + 3] = v;
      this.dirty = true;
    }
  }

  draw(now: number, dt: number) {
    if (!this.ok) return;
    const { gl, u, cv } = this;
    if (this.flat) {
      const { screen, tile, image } = this.flat;
      if (this.dirty) {
        rasterMap(image, this.field, this.cells, 4, this.colors ?? [], this.you);
        tile.putImageData(image, 0, 0);
        this.dirty = false;
      }
      screen.fillStyle = '#100d1b';
      screen.fillRect(0, 0, cv.width, cv.height);
      screen.imageSmoothingEnabled = false;
      screen.drawImage(tile.canvas, cv.width / 2 - this.x / this.scale, cv.height / 2 - this.y / this.scale,
        N / this.scale, N / this.scale);
      return;
    }
    if (gl.isContextLost()) return;
    // Stamps wrap every 6.4 seconds, so a finished fade is settled long before its stamp looks new again.
    for (const [c, t] of this.moving) {
      if (now - t < FADE_MS) break;
      this.cells[c * 4 + 1] = this.cells[c * 4];
      this.moving.delete(c);
      this.dirty = true;
    }
    if (this.dirty) {
      this.dirty = false;
      gl.activeTexture(gl.TEXTURE1);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, N, N, gl.RGBA, gl.UNSIGNED_BYTE, this.cells);
    }
    if (this.ready && this.bands >= this.painters.length) this.painted = Math.min(1, this.painted + dt * 1.8);
    gl.viewport(0, 0, cv.width, cv.height);
    gl.uniform2f(u.uRes, cv.width, cv.height);
    gl.uniform2f(u.uCam, this.x, this.y);
    gl.uniform1f(u.uScale, this.scale);
    gl.uniform1f(u.uNow, (now / 1000) % 6.4);
    gl.uniform1f(u.uTime, (now / 1000) % 1000);
    gl.uniform1f(u.uYou, this.you || 999);
    gl.uniform1f(u.uPainted, this.painted);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** Renders a shareable 960x540 PNG summary card directly from the final cell ownership. */
  renderCard(owner: Uint8Array, colors: number[], list: Standing[], you: number, title: string, subtitle: string): HTMLCanvasElement {
    const W = 960;
    const H = 540;
    const cv = document.createElement('canvas');
    cv.width = W;
    cv.height = H;
    const ctx = cv.getContext('2d')!;
    const hex = (c: number) => '#' + c.toString(16).padStart(6, '0');

    // Warm dark ink frame
    ctx.fillStyle = '#171228';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#241b3d';
    ctx.fillRect(16, 16, W - 32, H - 32);

    // Map snapshot on the left
    const mapSize = 468;
    const mx = 36;
    const my = 36;
    const off = document.createElement('canvas');
    off.width = N;
    off.height = N;
    const octx = off.getContext('2d')!;
    const img = octx.createImageData(N, N);
    rasterMap(img, this.field, owner, 1, colors, you);
    octx.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(off, mx, my, mapSize, mapSize);
    ctx.imageSmoothingEnabled = true;

    // Subtle map frame & landmark glints
    ctx.strokeStyle = '#f4e8cc55';
    ctx.lineWidth = 2;
    ctx.strokeRect(mx, my, mapSize, mapSize);
    if (this.field) {
      for (const m of this.field.marks) {
        const px = mx + ((m.cell % N) / N) * mapSize;
        const py = my + (Math.floor(m.cell / N) / N) * mapSize;
        ctx.beginPath();
        ctx.arc(px, py, m.kind === 'beacon' ? 4.5 : 3.2, 0, Math.PI * 2);
        ctx.fillStyle = m.kind === 'beacon' ? '#ffd97d' : m.kind === 'shrine' ? '#8fe8ff' : '#ff7ab8';
        ctx.fill();
        ctx.strokeStyle = '#171228cc';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }

    // Right column: title, standings bars, footer
    const rx = mx + mapSize + 34;
    const rw = W - rx - 36;
    ctx.fillStyle = '#f4e8cc';
    ctx.font = '700 18px system-ui, -apple-system, sans-serif';
    ctx.fillText('THE KINDLING', rx, 66);

    ctx.font = '900 38px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#ffd97d';
    ctx.fillText(title.length > 20 ? title.slice(0, 19) + '…' : title, rx, 114, rw);

    ctx.font = '500 18px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#e7dcc5cc';
    ctx.fillText(subtitle, rx, 146, rw);

    const mine = list.findIndex((s) => s.id === you);
    const shown = list.slice(0, 5);
    if (mine > 4) shown.push(list[mine]);
    const maxShare = Math.max(0.05, ...shown.map((s) => Math.max(s.share, s.best * 0.25)));

    let rowY = 186;
    shown.forEach((s) => {
      const rank = list.indexOf(s) + 1;
      const isYou = s.id === you;
      ctx.fillStyle = isYou ? '#ffd97d28' : '#17122888';
      ctx.fillRect(rx, rowY, rw, 44);
      ctx.fillStyle = hex(colors[s.id] ?? 0xffffff);
      ctx.fillRect(rx, rowY, 8, 44);
      const frac = Math.min(1, s.share / maxShare);
      ctx.fillStyle = hex(colors[s.id] ?? 0xffffff) + '38';
      ctx.fillRect(rx + 8, rowY, (rw - 8) * frac, 44);

      ctx.fillStyle = isYou ? '#ffd97d' : '#f4e8cc';
      ctx.font = '700 17px system-ui, -apple-system, sans-serif';
      ctx.fillText(`${rank}. ${s.name}`, rx + 20, rowY + 28, rw - 110);

      ctx.textAlign = 'right';
      ctx.font = '700 16px system-ui, -apple-system, sans-serif';
      ctx.fillText(s.share ? `${(s.share * 100).toFixed(1)}%` : `best ${(s.best * 100).toFixed(1)}%`, rx + rw - 14, rowY + 28);
      ctx.textAlign = 'left';
      rowY += 50;
    });

    ctx.fillStyle = '#e7dcc588';
    ctx.font = '600 14px system-ui, -apple-system, sans-serif';
    ctx.fillText('wickwild-six.vercel.app/kindling/', rx, H - 40);
    return cv;
  }
}

if (SEATS > 250) throw new Error('owners no longer fit in a byte');
