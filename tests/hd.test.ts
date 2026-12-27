import { test, expect } from 'vitest';
import { filmSize, pixelRatio } from '../client/src/resolution.ts';

test('HD can supersample a 1080p desktop while Auto respects device pixels', () => {
  expect(pixelRatio(1920, 1080, 1, 2, 8192, true, false)).toBe(2);
  expect(pixelRatio(1920, 1080, 1, 1.75, 8192, false, false)).toBe(1);
  expect(pixelRatio(3840, 2160, 2, 2, 8192, true, false)).toBe(1);
  expect(pixelRatio(2560, 1440, 3, 2, 8192, true, true)).toBe(1);
  expect(pixelRatio(4000, 500, 2, 2, 4096, true, false)).toBe(4096 / 4000);
});

test('film is always Full HD including portrait rotation', () => {
  expect(filmSize(false)).toEqual({ width: 1920, height: 1080 });
  expect(filmSize(true)).toEqual({ width: 1080, height: 1920 });
});
