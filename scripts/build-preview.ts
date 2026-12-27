// Build a self-contained playground. Never inherit production services, even
// if the current shell normally targets a live realm or account deployment.
import { copyFile, readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'vite';

const root = resolve(import.meta.dirname, '..');
const target = resolve(root, 'preview/dist');
const off = ['SERVER_URL', 'CONVEX_URL', 'CONVEX_SITE_URL', 'SENTRY_DSN', 'SENTRY_RELEASE', 'VOICE_PROVIDER'];
await build({
  configFile: resolve(root, 'vite.config.ts'), mode: 'solo', envDir: false,
  define: Object.fromEntries(off.map(key => ['import.meta.env.VITE_' + key, '""'])),
  build: { outDir: target, emptyOutDir: true, sourcemap: false },
});
await copyFile(resolve(root, 'preview/_headers'), resolve(target, '_headers'));
const files = await readdir(target, { withFileTypes: true, recursive: true });
for (const file of files) {
  if (file.isDirectory()) continue;
  if (!file.isFile() || !/^(?:_headers|[\w.-]+\.(?:html|js|css|woff2?|svg|jpg|wasm|mp4))$/.test(file.name))
    throw new Error('Unexpected file in solo build: ' + file.name);
  if (file.name.endsWith('.js')) {
    const code = await readFile(resolve(file.parentPath, file.name), 'utf8');
    if (/wickwild-server\.|flexible-kiwi-283|\.ingest\..*?sentry\.io\/\d|(?:ASSEMBLYAI|HEDRA|REVYL|GEMINI)_API_KEY/.test(code))
      throw new Error('Solo build unexpectedly contains a production reference');
  }
}
