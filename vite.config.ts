import { defineConfig } from 'vitest/config';

export default defineConfig({
  root: 'client',
  build: { outDir: '../dist', emptyOutDir: true, target: 'es2022', chunkSizeWarningLimit: 900 },
  server: { port: 5173, fs: { allow: ['..'] } },
  test: { root: '.', include: ['tests/**/*.test.ts'], testTimeout: 20000 },
});
