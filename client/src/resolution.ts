/** Limit render target allocations on ultra-wide and high-DPI displays.
 * HD can supersample a 1x panel. Automatic quality stays at or below native. */
export function pixelRatio(width: number, height: number, native: number, cap: number, maxTexture: number, hd: boolean, touch: boolean, maxPixels = Infinity) {
  const budget = hd ? touch ? 2560 * 1440 : 3840 * 2160 : 2880 * 1800;
  return Math.min(
    hd ? cap : Math.min(native, cap),
    Math.sqrt(Math.min(budget, maxPixels) / (width * height)),
    maxTexture / Math.max(width, height),
  );
}

// Lock framing from the first recorded frame to the last, even across rotation.
export function filmSize(portrait: boolean) {
  return portrait ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 };
}
