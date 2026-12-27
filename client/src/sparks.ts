// The same views feed the renderer before, during and after WASM compilation.
// Reserve page zero for the module's stack, and never grow (detach) the buffer.
const PAGE = 65536;
const FLOATS_PER_SPARK = 23;
type Load = (imports: WebAssembly.Imports) => Promise<WebAssembly.Instance>;
type Advance = (offset: number, count: number, dt: number) => void;

export class SparkPool {
  readonly n: number;
  readonly pos: Float32Array;
  readonly vel: Float32Array;
  readonly a: Float32Array; // remaining life, initial life, size, gravity
  readonly c0: Float32Array;
  readonly c1: Float32Array;
  readonly drag: Float32Array;
  readonly curl: Float32Array;
  readonly col: Float32Array;
  readonly size: Float32Array;
  readonly ready: Promise<boolean>;
  private advance?: Advance;

  constructor(n: number, load?: Load) {
    this.n = n;
    const bytes = n * FLOATS_PER_SPARK * Float32Array.BYTES_PER_ELEMENT;
    const pages = Math.ceil(bytes / PAGE) + 1;
    const memory = load && typeof WebAssembly !== 'undefined'
      ? new WebAssembly.Memory({ initial: pages, maximum: pages }) : null;
    const buffer = memory?.buffer ?? new ArrayBuffer(bytes);
    let offset = memory ? PAGE : 0;
    const take = (width: number) => {
      const view = new Float32Array(buffer, offset, n * width);
      offset += view.byteLength;
      return view;
    };
    // Keep the sequence in sync with sparks.c.
    this.pos = take(3);
    this.vel = take(3);
    this.a = take(4);
    this.c0 = take(3);
    this.c1 = take(3);
    this.drag = take(1);
    this.curl = take(1);
    this.col = take(4);
    this.size = take(1);
    this.ready = memory && load ? this.attach(load, memory) : Promise.resolve(false);
  }

  private async attach(load: Load, memory: WebAssembly.Memory) {
    try {
      const { exports } = await load({ env: { memory } });
      if (typeof exports.advance !== 'function') return false;
      this.advance = exports.advance as Advance;
      return true;
    } catch {
      // WebAssembly can be disabled by the page's content security policy.
      return false;
    }
  }

  get accelerated() {
    return !!this.advance;
  }

  step(dt: number) {
    if (this.advance) return this.advance(PAGE, this.n, dt);
    const { pos, vel, a, c0, c1, col, size, drag, curl } = this;
    for (let i = 0; i < this.n; i++) {
      const j = i * 3, p = i * 4;
      if (a[p] <= 0) continue;
      a[p] -= dt;
      const d = Math.max(0, 1 - drag[i] * dt);
      const vx = vel[j] * d, vz = vel[j + 2] * d;
      const h = curl[i] * dt * 0.5;
      const s = 2 * h / (1 + h * h), c = 1 - s * h;
      vel[j] = c * vx - s * vz;
      vel[j + 1] = vel[j + 1] * d - a[p + 3] * dt;
      vel[j + 2] = s * vx + c * vz;
      const t = 1 - Math.max(0, a[p]) / a[p + 1];
      for (let k = 0; k < 3; k++) {
        pos[j + k] += vel[j + k] * dt;
        col[p + k] = c0[j + k] + (c1[j + k] - c0[j + k]) * t;
      }
      col[p + 3] = Math.min(1, (1 - t) * 2.2);
      size[i] = a[p] <= 0 ? 0 : a[p + 2] * (1 - t * 0.6);
    }
  }
}
