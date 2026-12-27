// The asset binding may omit Content-Length. Measure the encoded files on deploy.
const { mkdirSync, statSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const sizes = {};
for (const file of ['first-light.mp4', 'first-light-4k.mp4']) {
  sizes['/' + file] = statSync(join(__dirname, 'dist', file)).size;
}
mkdirSync(join(__dirname, '.wrangler'), { recursive: true });
writeFileSync(join(__dirname, '.wrangler', 'sizes.json'), JSON.stringify(sizes));
