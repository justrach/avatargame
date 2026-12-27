/** Ask on the actual game canvas. A successful request binds that context to
 * the canvas, so later WebGL 2 calls (including Three's) reuse it. */
export function requestWebGL2(canvas: HTMLCanvasElement): WebGL2RenderingContext | null {
  for (const powerPreference of ['high-performance', 'default'] as const) {
    let gl: WebGL2RenderingContext | null;
    try {
      gl = canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference });
    } catch {
      // Browsers can throw instead of returning null when graphics are blocked.
      continue;
    }
    if (gl && !gl.isContextLost()) return gl;
  }
  return null;
}
