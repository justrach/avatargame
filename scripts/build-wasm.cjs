// Optional asset build. Run at the repository root with FireJS or Node.
// No part of the runtime or compiler is shipped to players.
const { execFileSync } = require('node:child_process');
const { writeFileSync } = require('node:fs');

const cc = process.env.WASM_CC || 'clang-22';
const bytes = execFileSync(cc, [
  '--target=wasm32', '-O3', '-nostdlib', '-ffp-contract=off',
  '-Wl,--no-entry', '-Wl,--strip-all', '-Wl,--import-memory', '-Wl,--export=advance',
  '-Wl,-z,stack-size=16384', 'client/src/sparks.c', '-o', '-',
]);
if (bytes.length < 8 || bytes[0] !== 0 || bytes[1] !== 97 || bytes[2] !== 115 || bytes[3] !== 109)
  throw new Error('Compiler did not return a WebAssembly module');
writeFileSync('client/src/sparks.wasm', bytes);
console.log('Built sparks.wasm (' + bytes.length + ' bytes)');
