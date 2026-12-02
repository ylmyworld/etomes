// Generates the preview engine parts that ship inside the JS bundle.
//
// The engine (esbuild.wasm, ~13MB) is gzip-compressed and split into many small text parts under
// src/lib/etomes/engine/. Vite emits one small chunk per part, so the browser fetches them one by
// one on demand.
//
// Why not a static file (public/)? Production deployments did not serve the 13.9MB .wasm, the 5MB
// JS chunk, or even public/preview-engine/manifest.json (the request returned index.html). Files
// under dist/assets are served reliably, so the payload lives in source and is code-split.
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const require = createRequire(path.join(root, 'package.json'));

/** Each part becomes its own chunk; keep it far below per-file limits that hosts silently drop. */
const PART_CHARS = 180_000;

const wasmPath = require.resolve('esbuild-wasm/esbuild.wasm');
const wasm = readFileSync(wasmPath);
if (wasm.subarray(0, 4).toString('hex') !== '0061736d') {
  throw new Error(`Not a wasm binary: ${wasmPath}`);
}

const gzip = gzipSync(wasm, { level: 9 });
const base64 = gzip.toString('base64');

const outDir = path.join(root, 'src/lib/etomes/engine');
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

const parts = [];
for (let i = 0, index = 0; i < base64.length; i += PART_CHARS, index += 1) {
  const name = `part-${String(index).padStart(3, '0')}.txt`;
  writeFileSync(path.join(outDir, name), base64.slice(i, i + PART_CHARS), 'utf8');
  parts.push(name);
}

// Older approach kept the payload as a public/ static file; that directory is not deployed.
rmSync(path.join(root, 'public/preview-engine'), { recursive: true, force: true });

console.log(
  `[embed-esbuild-wasm] wasm ${(wasm.length / 1048576).toFixed(1)}MB -> gzip ${(gzip.length / 1048576).toFixed(
    2
  )}MB -> ${parts.length} chunks in src/lib/etomes/engine/`
);