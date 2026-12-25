import { defineConfig } from 'vitest/config';

export default defineConfig({
  root: 'client',
  // .env files live beside package.json, where Convex and Wrangler also look for them.
  envDir: '..',
  build: {
    outDir: '../dist', emptyOutDir: true, target: 'es2022', chunkSizeWarningLimit: 900, sourcemap: 'hidden',
    // Two pages: the 3D world, and the map game at /kindling/.
    rolldownOptions: { input: { index: 'client/index.html', kindling: 'client/kindling/index.html' } },
  },
  server: { port: 5173, fs: { allow: ['..'] } },
  test: { root: '.', include: ['tests/**/*.test.ts'], testTimeout: 20000 },
});
