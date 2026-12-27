import type { Quality } from './terrain.ts';
import type { PostQuality } from './post.ts';
import { pixelRatio } from './resolution.ts';

export const graphics = { auto: 'Auto', hd: 'HD', high: 'High', medium: 'Medium', low: 'Low' };
export const tracing = { auto: 'Auto', on: 'On', off: 'Off' };
export type Preset = keyof typeof graphics;
export type Trace = keyof typeof tracing;
export type Level = Exclude<Preset, 'auto'>;
export const preset = (q: string | null): Preset => q && Object.hasOwn(graphics, q) ? q as Preset : 'auto';
export const traceMode = (q: string | null): Trace => q === 'on' || q === 'off' ? q : 'auto';

interface Profile extends Quality, PostQuality {
  ratio: number;
  shadow: number;
  span: number;
  aniso: number;
}
const levels: Record<Level, Profile> = {
  hd: { view: 7, grass: { dense: 2250, reach: 96 }, leafy: 2.1, ratio: 2, shadow: 4096, span: 130, aniso: 16, samples: 4, ao: true, rays: true, bloom: true, mirror: true },
  high: { view: 7, grass: { dense: 1900, reach: 88 }, leafy: 1.9, ratio: 1.75, shadow: 4096, span: 150, aniso: 12, samples: 4, ao: true, rays: true, bloom: true, mirror: true },
  medium: { view: 6, grass: { dense: 800, reach: 60 }, leafy: 1.1, ratio: 1.15, shadow: 2048, span: 110, aniso: 4, samples: 2, ao: true, rays: false, bloom: true, mirror: false },
  low: { view: 4, grass: { dense: 0, reach: 0 }, leafy: 0, ratio: .9, shadow: 0, span: 0, aniso: 1, samples: 0, ao: false, rays: false, bloom: false, mirror: false },
};

export interface Device {
  touch: boolean;
  macSafari?: boolean;
  cores: number;
  memory?: number;
  maxSize: number;
  hdr: boolean;
  samples: number[];
}

// iPad can advertise a Macintosh UA in desktop mode. Keep its touch budget.
export function isMacSafari(ua: string, touchPoints: number) {
  return touchPoints <= 1 && /Macintosh/.test(ua) && /AppleWebKit\//.test(ua)
    && /Version\/\S+.*Safari\//.test(ua) && !/Chrome|Chromium|Firefox|Edg\/|OPR\//.test(ua);
}

// Lite is a per-link escape hatch, including when HD was saved on another display.
export function graphicsLink(href: string, lite: boolean) {
  const url = new URL(href);
  if (lite) url.searchParams.set('lite', '1');
  else url.searchParams.delete('lite');
  return url.href;
}

// GPU limits and coarse browser hints only. No renderer fingerprint or network probe.
export function budget(d: Device) {
  const limited = !d.hdr || d.maxSize < 4096 || d.cores <= 2 || (d.memory ?? Infinity) <= 2;
  const modest = d.maxSize < 8192 || d.cores <= 4 || (d.memory ?? Infinity) <= 4;
  // On Retina the old starting frame could require over 5M pixels of
  // multisampled HDR and depth, before we had even timed a frame.
  const compact = d.touch || d.macSafari;
  const large = !compact && d.maxSize >= 16384 && d.cores >= 8 && !limited && !modest;
  const start = limited ? 'low' : modest || compact ? 'medium' : 'high';
  const ceiling = limited || modest ? 'medium' : 'high';
  return {
    start, ceiling,
    tile: limited || modest || (d.touch && d.cores < 6) ? 256 : large ? 768 : 512,
    shadow: limited ? 1024 : compact || modest ? 2048 : 4096,
    // Bound the number of multisampled color and depth pixels as well as
    // each texture dimension. HD is still user-selectable on a phone.
    pixels: limited ? 1280 * 720 : modest ? 1920 * 1080 : compact ? 2560 * 1440 : 3840 * 2160,
    samples: limited || d.macSafari ? 0 : d.touch || modest ? 2 : 4,
  } as const;
}

export function profile(level: Level, mode: Trace, d: Device) {
  const limits = budget(d);
  const base = levels[level];
  const trace = d.hdr && (mode === 'on' || (mode === 'auto' && base.mirror));
  const samples = Math.max(0, ...d.samples.filter(n => n <= Math.min(base.samples, limits.samples)));
  const rich: 0 | 1 | 2 = level === 'low' ? 0 : level === 'medium' || !d.hdr ? 1 : 2;
  return {
    ...base, samples, trace, mirror: trace, rich,
    // Changing this filter reallocates both texture arrays. Keep it stable
    // as Safari moves between Auto levels.
    aniso: d.macSafari ? (limits.tile === 256 ? 2 : 4) : base.aniso,
    shadow: Math.min(limits.shadow, base.shadow),
    ao: d.hdr && base.ao, rays: d.hdr && base.rays, bloom: d.hdr && base.bloom,
  };
}

// Move one rung at a time. First reduce the drawing buffer, keeping the
// terrain, materials and shaders intact. Rebuild less often than we resize.
const ladder = ['low', 'medium', 'high'] as const;

/** A capped Retina buffer can be smaller than the next preset times .81.
 * Never reduce resolution on promotion, or raise it during a slowdown. */
export function renderRatio(w: number, h: number, native: number, level: Level, scale: number, device: Device) {
  const pixels = budget(device).pixels;
  const ratio = (q: Level) => pixelRatio(w, h, native, levels[q].ratio, device.maxSize, q === 'hd', device.touch, pixels);
  const target = ratio(level) * scale;
  if (scale === 1 || level === 'hd' || level === 'low') return target;
  return Math.max(target, ratio(level === 'high' ? 'medium' : 'low'));
}

export class AutoQuality {
  private index: number;
  private ceiling: number;
  private down = 0;
  private up = 0;
  private pause = 2;
  private promotion = 0;
  private elapsed = 0;
  private frames = 0;

  constructor(device: Device) {
    const b = budget(device);
    this.index = ladder.indexOf(b.start) * 2 + 1;
    this.ceiling = ladder.indexOf(b.ceiling) * 2 + 1;
  }
  get level() { return ladder[Math.floor(this.index / 2)]; }
  get scale() { return this.index % 2 ? 1 : .81; }

  /** Returns true only when the caller needs to apply a change. */
  sample(dt: number) {
    if (!(dt > 0 && dt < .5)) return false;
    if (this.pause > 0) { this.pause -= dt; return false; }
    this.elapsed += dt;
    this.frames++;
    if (this.elapsed < .5) return false;
    const fps = this.frames / this.elapsed;
    this.down = fps < 39 ? this.down + this.elapsed : Math.max(0, this.down - this.elapsed);
    this.up = fps >= 55 ? this.up + this.elapsed : Math.max(0, this.up - this.elapsed * 2);
    this.promotion = Math.max(0, this.promotion - this.elapsed);
    this.frames = this.elapsed = 0;
    const drop = this.down >= 2.5 && this.index > 0;
    const raise = this.up >= 12 && this.index < this.ceiling;
    if (!drop && !raise) return false;
    // Don't endlessly bounce back to an expensive setting that just failed.
    if (drop && this.promotion > 0) this.ceiling = this.index - 1;
    this.index += drop ? -1 : 1;
    this.promotion = raise ? 10 : 0;
    this.pause = drop ? 1.5 : 3;
    this.down = this.up = 0;
    return true;
  }
}
