import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';
import { voicePlugin } from './scripts/voice-plugin.ts';

export default defineConfig({
  root: 'client',
  plugins: [voicePlugin()],
  // .env files live beside package.json, where Convex and Wrangler also look for them.
  envDir: '..',
  build: {
    outDir: '../dist', emptyOutDir: true, target: 'es2022', chunkSizeWarningLimit: 900, sourcemap: 'hidden',
    // Two pages: the 3D world, and the map game at /kindling/.
    rolldownOptions: {
      input: {
        index: resolve(import.meta.dirname, 'client/index.html'),
        kindling: resolve(import.meta.dirname, 'client/kindling/index.html'),
      },
      // Keep Three.js cacheable across changes to the game or its UI.
      output: { codeSplitting: { groups: [{ name: 'three', test: /node_modules[\\/]three[\\/]/ }] } },
    },
  },
  server: { port: 5173, fs: { allow: ['..'] } },
  test: { root: '.', include: ['tests/**/*.test.ts'], testTimeout: 20000 },
});
