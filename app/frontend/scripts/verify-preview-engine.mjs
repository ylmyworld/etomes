// Simulates what the browser does at preview time:
// 1. dynamically load every engine part chunk from dist/assets
// 2. concatenate the base64 payloads in order
// 3. gunzip + check the wasm magic word and total byte size
// Run after `pnpm run build`: node scripts/verify-preview-engine.mjs
import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const assets = path.join(root, 'dist/assets');

const parts = readdirSync(assets)
  .filter((f) => /^part-\d+-.*\.js$/.test(f))
  .sort();

if (parts.length === 0) {
  console.error('FAIL: no engine part chunks found in dist/assets');
  process.exit(1);
}

const sizes = parts.map((f) => readFileSync(path.join(assets, f)).length);
const biggest = Math.max(...sizes);

let joined = '';
for (const file of parts) {
  const mod = await import(pathToFileURL(path.join(assets, file)).href);
  const text = String(mod.default ?? '').trim();
  if (!text || !/^[A-Za-z0-9+/=]+$/.test(text)) {
    console.error(`FAIL: ${file} is not a base64 payload`);
    process.exit(1);
  }
  joined += text;
}

const bytes = gunzipSync(Buffer.from(joined, 'base64'));
const magic = bytes.subarray(0, 4).toString('hex');

const original = readFileSync(path.join(root, 'node_modules/esbuild-wasm/esbuild.wasm'));
const identical = bytes.length === original.length && bytes.equals(original);

console.log(`parts            : ${parts.length}`);
console.log(`largest chunk    : ${(biggest / 1024).toFixed(0)} KB`);
console.log(`payload (base64) : ${(joined.length / 1048576).toFixed(2)} MB`);
console.log(`wasm size        : ${bytes.length} bytes (magic ${magic})`);
console.log(`identical to src : ${identical}`);
console.log(identical ? 'PASS: preview engine restores correctly' : 'FAIL: restored engine differs');

// The preview must never depend on a static public/ path again. `.wasm` alone is not a signal:
// the esbuild-wasm library itself contains that word, so only real URL shapes are checked.
const mainChunk = readdirSync(assets).find((f) => /^index-.*\.js$/.test(f));
const mainSource = readFileSync(path.join(assets, mainChunk), 'utf8');
const staticRefs = [
  'preview-engine/',
  'preview-runtime/',
  /assets\/[\w-]+\.wasm/,
  /esbuild-wasm\.generated/,
].filter((needle) =>
  typeof needle === 'string' ? mainSource.includes(needle) : needle.test(mainSource)
);
console.log(`static refs      : ${staticRefs.length ? staticRefs.join(', ') : 'none'}`);

process.exit(identical && staticRefs.length === 0 ? 0 : 1);