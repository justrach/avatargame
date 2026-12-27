import { expect, test } from 'vitest';
import { AutoQuality, budget, graphicsLink, isMacSafari, preset, profile, renderRatio, traceMode, type Device } from '../client/src/graphics.ts';
import { pixelRatio } from '../client/src/resolution.ts';

const desktop: Device = { cores: 12, memory: 8, maxSize: 16384, hdr: true, samples: [4, 2], touch: false };
const phone: Device = { ...desktop, cores: 6, memory: undefined, touch: true };
const basic: Device = { ...phone, cores: 2, maxSize: 4096, hdr: false };
const mac: Device = { ...desktop, memory: undefined, macSafari: true };

test('Mac Safari is distinct from a desktop-mode iPad and other Mac browsers', () => {
  const base = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) ';
  const safari = base + 'Version/26.0 Safari/605.1.15';
  expect(isMacSafari(safari, 0)).toBe(true);
  expect(isMacSafari(safari, 5)).toBe(false);
  expect(isMacSafari(base + 'Chrome/143.0.0.0 Safari/537.36', 0)).toBe(false);
  expect(isMacSafari(base + 'Firefox/138.0', 0)).toBe(false);
  expect(isMacSafari(base, 0)).toBe(false);
});

test('Safari starts without rays and earns High on a fast Mac within a Retina budget', () => {
  const q = new AutoQuality(mac);
  expect(q.level).toBe('medium');
  expect(budget(mac)).toMatchObject({ tile: 512, shadow: 2048, samples: 0, pixels: 2560 * 1440 });
  expect(profile(q.level, 'auto', mac)).toMatchObject({ trace: false, samples: 0, rich: 1 });
  expect(play(q, 10, 60)).toBe(0);
  expect(play(q, 6, 60)).toBe(1);
  expect(q.level).toBe('high');
  expect(profile(q.level, 'auto', mac)).toMatchObject({ trace: true, samples: 0, shadow: 2048, rich: 2 });
  expect(profile('low', 'off', mac).aniso).toBe(profile('high', 'auto', mac).aniso);
  play(q, 30, 25);
  expect(q.level).toBe('low');
  expect(budget({ ...mac, cores: 2 })).toMatchObject({ start: 'low', tile: 256, samples: 0 });
});

test('Auto promotions never shrink the viewport when the display hits its pixel cap', () => {
  for (const [w, h, native] of [[1920, 990, 2], [3840, 2160, 2], [1600, 900, 1]]) {
    const ratios = (['low', 'medium', 'high'] as const).flatMap(level =>
      [.81, 1].map(scale => renderRatio(w, h, native, level, scale, mac)));
    expect(ratios).toEqual([...ratios].sort((a, b) => a - b));
    expect(w * h * ratios[5] ** 2).toBeLessThanOrEqual(budget(mac).pixels + 1);
  }
});

test('Lite preserves the selected world, sky, shared challenge, and hash', () => {
  const original = 'https://example.test/?realm=forest&sky=moon&banner=STAR&challenge=20800#camp';
  const lite = graphicsLink(original, true);
  expect(new URL(lite).searchParams.get('lite')).toBe('1');
  expect(graphicsLink(lite, true)).toBe(lite);
  expect(graphicsLink(lite, false)).toBe(original);
});

test('texture and render budgets distinguish restricted GPUs, fast phones and desktops', () => {
  expect(budget(basic)).toMatchObject({ start: 'low', tile: 256, samples: 0 });
  expect(budget(phone)).toMatchObject({ start: 'medium', tile: 512, ceiling: 'high' });
  expect(budget(desktop)).toMatchObject({ start: 'high', tile: 768 });
  expect(budget({ ...desktop, memory: 2 }).tile).toBe(256);
  expect(budget({ ...desktop, cores: 4 }).tile).toBe(256);
  expect(budget({ ...desktop, memory: undefined }).tile).toBe(768);
  expect(profile('hd', 'auto', phone)).toMatchObject({ shadow: 2048, samples: 2, trace: true });
  expect(profile('hd', 'on', basic)).toMatchObject({ shadow: 1024, samples: 0, trace: false, mirror: false, ao: false, bloom: false });
  expect(profile('medium', 'on', { ...phone, samples: [4] }).samples).toBe(0);
  expect(pixelRatio(2560, 1440, 2, 2, 8192, true, true, budget(basic).pixels)).toBe(.5);
});

test('ray settings override the preset independently from sun shafts and shadows', () => {
  expect(profile('high', 'auto', desktop)).toMatchObject({ trace: true, mirror: true, rich: 2 });
  expect(profile('high', 'off', desktop)).toMatchObject({ trace: false, mirror: false, rays: true });
  expect(profile('low', 'on', phone)).toMatchObject({ trace: true, mirror: true, ao: false });
  expect(profile('medium', 'auto', phone).trace).toBe(false);
  expect(preset('hd')).toBe('hd');
  expect(preset('toString')).toBe('auto');
  expect(traceMode('bad')).toBe('auto');
});

function play(q: AutoQuality, seconds: number, fps: number) {
  let changes = 0;
  for (let i = 0; i < seconds * fps; i++) if (q.sample(1 / fps)) changes++;
  return changes;
}

test('brief hitches and suspending a tab are ignored. Scale shrinks before terrain detail', () => {
  const q = new AutoQuality(desktop);
  expect(q.sample(300)).toBe(false);
  expect(play(q, 3, 20)).toBe(0);
  expect(play(q, 3, 60)).toBe(0);
  expect(play(q, 3, 24)).toBe(1);
  expect(q.level).toBe('high');
  expect(q.scale).toBeLessThan(1);
  play(q, 6, 20);
  expect(q.level).toBe('medium');
  play(q, 40, 20);
  expect(q.level).toBe('low');
  expect(play(q, 15, 60)).toBe(1);
  expect(q.scale).toBe(1);
  play(q, 90, 60);
  expect(q.level).toBe('high');
  expect(q.scale).toBe(1);
});

test('recovery is gradual, respects the device ceiling and avoids repeating a failed promotion', () => {
  const fast = new AutoQuality(phone);
  expect(play(fast, 10, 60)).toBe(0);
  expect(play(fast, 5, 60)).toBe(1);
  expect(fast.level).toBe('high');
  expect(play(fast, 8, 22)).toBe(1);
  expect(fast.level).toBe('medium');
  expect(play(fast, 60, 60)).toBe(0);
  const small = new AutoQuality(basic);
  play(small, 90, 60);
  expect(small.level).toBe('medium');
});
