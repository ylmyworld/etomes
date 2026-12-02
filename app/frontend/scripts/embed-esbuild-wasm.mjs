// Generates the preview engine payload served from public/preview-engine/.
//
// The engine (esbuild.wasm, ~13MB) is gzip-compressed and split into many small text parts.
// Why: production deployments failed to serve a single large asset (13.9MB .wasm, then a 5MB JS
// chunk), while small files load fine. Small parts are therefore the reliable transport.
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const require = createRequire(path.join(root, 'package.json'));

/** Keep each part well under typical CDN per-file limits. */
const PART_CHARS = 200_000;

const wasmPath = require.resolve('esbuild-wasm/esbuild.wasm');
const wasm = readFileSync(wasmPath);
if (wasm.subarray(0, 4).toString('hex') !== '0061736d') {
  throw new Error(`Not a wasm binary: ${wasmPath}`);
}

const gzip = gzipSync(wasm, { level: 9 });
const base64 = gzip.toString('base64');

const outDir = path.join(root, 'public/preview-engine');
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

const parts = [];
for (let i = 0, index = 0; i < base64.length; i += PART_CHARS, index += 1) {
  const name = `part-${String(index).padStart(3, '0')}.txt`;
  writeFileSync(path.join(outDir, name), base64.slice(i, i + PART_CHARS), 'utf8');
  parts.push(name);
}

writeFileSync(
  path.join(outDir, 'manifest.json'),
  `${JSON.stringify({ parts, partChars: PART_CHARS, gzipBytes: gzip.length, wasmBytes: wasm.length }, null, 2)}\n`,
  'utf8'
);

// The previous single-chunk payload is gone; never leave it behind in the source tree.
rmSync(path.join(root, 'src/lib/etomes/esbuild-wasm.generated.ts'), { force: true });

console.log(
  `[embed-esbuild-wasm] wasm ${(wasm.length / 1048576).toFixed(1)}MB -> gzip ${(gzip.length / 1048576).toFixed(
    2
  )}MB -> ${parts.length} parts of <=${PART_CHARS} chars in public/preview-engine/`
);