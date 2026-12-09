import * as esbuild from 'esbuild-wasm';
import reactSource from './runtime/react.production.min.js?raw';
import reactJsxSource from './runtime/react-jsx-runtime.production.min.js?raw';
import reactDomSource from './runtime/react-dom.production.min.js?raw';
import schedulerSource from './runtime/scheduler.production.min.js?raw';
import type { ProjectFile, TestResult } from './types';

export type BuildResult = { ok: true; html: string } | { ok: false; html: string; diagnostics: string[] };

const MAX_CACHE = 4;
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;
const MAX_DIAGNOSTICS = 6;
const USER_BARE_IMPORTS = new Set(['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime']);
const REACT_DOM_CLIENT_SHIM =
  "var m=require('react-dom');exports.createRoot=m.createRoot;exports.hydrateRoot=m.hydrateRoot;";
const RESOLVE_SUFFIXES = ['', '.tsx', '.ts', '.css', '.json', '/index.tsx', '/index.ts'];

export const PREVIEW_SANDBOX = 'allow-scripts allow-forms allow-popups';

const PROBE = `<script>(function(){var last={};function send(t,m){m=String(m||'');if(!m||m==='Script error.')return;var now=Date.now();if(last[m]&&now-last[m]<500)return;last[m]=now;try{parent.postMessage({__etomes:true,type:t,message:m.slice(0,3000)},'*')}catch(e){}}
window.addEventListener('error',function(e){var m=e.error&&e.error.stack?e.error.stack:e.message;send('runtime-error',m)});
window.addEventListener('unhandledrejection',function(e){var r=e.reason;send('runtime-error','Unhandled rejection: '+(r&&r.stack?r.stack:r))});
if(typeof window.reportError==='function'){var orig=window.reportError;window.reportError=function(err){send('runtime-error',err&&err.stack?err.stack:err);return orig.apply(window,arguments)}}})();</script>`;

/** In-iframe visual editor: element selection and inline text editing, driven by parent postMessage. */
const EDITOR = String.raw`<script>(function(){
var mode='off',box=null,tag=null,selBox=null,editing=null,orig='';
function mk(c){var d=document.createElement('div');d.setAttribute('data-etomes-ui','1');d.style.cssText='position:fixed;pointer-events:none;z-index:2147483646;border:2px solid '+c+';border-radius:4px;background:'+c+'1a;display:none';document.documentElement.appendChild(d);return d}
function mkLabel(){var d=document.createElement('div');d.setAttribute('data-etomes-ui','1');d.style.cssText='position:fixed;pointer-events:none;z-index:2147483647;background:#7c6cff;color:#fff;font:11px/18px ui-monospace,Menlo,monospace;padding:0 6px;border-radius:3px;display:none';document.documentElement.appendChild(d);return d}
function place(b,el){var r=el.getBoundingClientRect();b.style.display='block';b.style.left=r.left+'px';b.style.top=r.top+'px';b.style.width=r.width+'px';b.style.height=r.height+'px'}
function ok(el){return el&&el.nodeType===1&&el!==document.documentElement&&el!==document.body&&!(el.closest&&el.closest('[data-etomes-ui]'))}
function send(o){o.__etomes=true;try{parent.postMessage(o,'*')}catch(e){}}
function norm(s){return (s||'').replace(/\s+/g,' ').trim()}
function path(el){var p=[];while(el&&el.nodeType===1&&el!==document.body&&p.length<5){var s=el.tagName.toLowerCase();if(el.id){p.unshift(s+'#'+el.id);break}var i=1,x=el;while((x=x.previousElementSibling)){if(x.tagName===el.tagName)i++}p.unshift(s+':nth-of-type('+i+')');el=el.parentElement}return p.join(' > ')}
function hide(){if(box)box.style.display='none';if(tag)tag.style.display='none'}
function finish(commit){var el=editing;if(!el)return;editing=null;el.removeAttribute('contenteditable');el.style.outline='';el.style.outlineOffset='';var now=norm(el.textContent),old=norm(orig);if(!commit||!now){el.textContent=orig;return}if(now!==old)send({type:'text-edited',oldText:old,newText:now,tag:el.tagName.toLowerCase()})}
function setMode(m){if(editing)finish(false);mode=m;hide();if(selBox)selBox.style.display='none';document.documentElement.style.cursor=m==='off'?'':(m==='text'?'text':'crosshair')}
document.addEventListener('mouseover',function(e){if(mode==='off'||editing)return;var el=e.target;if(!ok(el))return;if(!box){box=mk('#7c6cff');tag=mkLabel()}place(box,el);var r=el.getBoundingClientRect();tag.textContent=el.tagName.toLowerCase();tag.style.display='block';tag.style.left=r.left+'px';tag.style.top=Math.max(0,r.top-20)+'px'},true);
document.addEventListener('mouseout',function(e){if(!e.relatedTarget)hide()},true);
document.addEventListener('click',function(e){if(mode==='off')return;var el=e.target;if(editing){if(el===editing||editing.contains(el))return;finish(true)}if(!ok(el))return;e.preventDefault();e.stopPropagation();
if(mode==='select'){if(!selBox)selBox=mk('#22d3ee');place(selBox,el);send({type:'element-selected',tag:el.tagName.toLowerCase(),text:norm(el.innerText||el.textContent).slice(0,200),html:el.outerHTML.slice(0,1500),selector:path(el)});return}
if(el.childElementCount>0||!norm(el.textContent)){send({type:'text-edit-unsupported'});return}
editing=el;orig=el.textContent||'';hide();el.setAttribute('contenteditable','true');el.style.outline='2px solid #7c6cff';el.style.outlineOffset='2px';el.focus();var rg=document.createRange();rg.selectNodeContents(el);var sel=window.getSelection();if(sel){sel.removeAllRanges();sel.addRange(rg)}},true);
document.addEventListener('keydown',function(e){if(!editing)return;if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();finish(true)}else if(e.key==='Escape'){e.preventDefault();finish(false)}},true);
document.addEventListener('focusout',function(e){if(editing&&e.target===editing)finish(true)},true);
window.addEventListener('scroll',function(){hide();if(selBox)selBox.style.display='none'},true);
window.addEventListener('message',function(e){if(e.source!==parent)return;var d=e.data;if(d&&d.__etomesEditor===true&&(d.mode==='off'||d.mode==='select'||d.mode==='text'))setMode(d.mode)});
})();</script>`;

let initPromise: Promise<void> | null = null;
let runtimePromise: Promise<Record<string, string>> | null = null;
const cache = new Map<number, Promise<BuildResult>>();

/**
 * The engine payload lives in src/lib/etomes/engine/ as small text chunks. Vite emits one tiny
 * chunk per file and loads them on demand, because deployments served dist/assets reliably while
 * dropping a 13.9MB .wasm, a 5MB JS chunk, and even public/ files (they returned index.html).
 */
const ENGINE_PARTS = import.meta.glob('./engine/part-*.txt', {
  query: '?raw',
  import: 'default',
}) as Record<string, () => Promise<string>>;

const ENGINE_KEYS = Object.keys(ENGINE_PARTS).sort();

/** Base64 payloads only contain these characters; anything else means the host returned a page. */
const BASE64_ONLY = /^[A-Za-z0-9+/=\s]*$/;

/** Decode gzip + base64 into bytes; avoids a per-byte string loop over a multi-megabyte string. */
async function inflateBase64Wasm(base64: string): Promise<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  if (typeof DecompressionStream === 'undefined') throw new Error('当前浏览器不支持解压预览引擎');
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return await new Response(stream).arrayBuffer();
}

function isWasm(buffer: ArrayBuffer): boolean {
  const head = new Uint8Array(buffer, 0, Math.min(4, buffer.byteLength));
  return head[0] === 0x00 && head[1] === 0x61 && head[2] === 0x73 && head[3] === 0x6d;
}

/** Load the engine chunks with bounded concurrency so the origin is not hit all at once. */
async function fetchParts(keys: string[], limit = 4): Promise<string[]> {
  const out = new Array<string>(keys.length);
  let next = 0;
  const worker = async () => {
    while (next < keys.length) {
      const index = next;
      next += 1;
      const key = keys[index];
      const text = (await ENGINE_PARTS[key]()).trim();
      if (!text || !BASE64_ONLY.test(text)) {
        throw new Error(`预览引擎分片无效：${key.split('/').pop()}`);
      }
      out[index] = text;
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, keys.length) }, worker));
  return out;
}

/** Rebuild the engine bytes from its chunks. */
async function loadWasmBuffer(): Promise<ArrayBuffer> {
  if (ENGINE_KEYS.length === 0) throw new Error('预览引擎分片缺失，请重新构建项目');
  const buffer = await inflateBase64Wasm((await fetchParts(ENGINE_KEYS)).join(''));
  if (!isWasm(buffer)) throw new Error('预览引擎文件无效：解压后不是 wasm');
  return buffer;
}

async function initEsbuild(): Promise<void> {
  const buffer = await loadWasmBuffer();
  const wasmModule = await WebAssembly.compile(buffer);
  await esbuild.initialize({ wasmModule, worker: true });
}

function ensureEsbuild(): Promise<void> {
  if (!initPromise) {
    initPromise = initEsbuild().catch((error) => {
      initPromise = null;
      throw error;
    });
  }
  return initPromise;
}

/** Build an unsaved draft without caching, so edits can be previewed locally with no AI calls. */
export function buildDraftPreview(files: ProjectFile[]): Promise<BuildResult> {
  return buildVersion(files).catch((error: unknown): BuildResult => {
    const diagnostics = [`预览引擎初始化失败：${error instanceof Error ? error.message : String(error)}`];
    return { ok: false, diagnostics, html: errorPage(diagnostics) };
  });
}

function loadRuntime(): Promise<Record<string, string>> {
  if (!runtimePromise) {
    // Runtime scripts ship inside the JS bundle: production deployments may not serve
    // files from public/ at all, which broke the preview before.
    runtimePromise = Promise.resolve({
      react: reactSource,
      'react/jsx-runtime': reactJsxSource,
      'react-dom': reactDomSource,
      scheduler: schedulerSource,
      'react-dom/client': REACT_DOM_CLIENT_SHIM,
    });
  }
  return runtimePromise;
}

function joinPath(fromDir: string, spec: string): string | null {
  const parts = fromDir ? fromDir.split('/') : [];
  for (const seg of spec.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(seg);
  }
  return parts.join('/');
}

function loaderFor(path: string): esbuild.Loader {
  if (path.endsWith('.tsx')) return 'tsx';
  if (path.endsWith('.ts')) return 'ts';
  if (path.endsWith('.css')) return 'css';
  if (path.endsWith('.json')) return 'json';
  return 'js';
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

function injectHead(html: string, snippet: string): string {
  return /<\/head>/i.test(html) ? html.replace(/<\/head>/i, `${snippet}</head>`) : snippet + html;
}

function injectBody(html: string, snippet: string): string {
  return /<\/body>/i.test(html) ? html.replace(/<\/body>(?![\s\S]*<\/body>)/i, `${snippet}</body>`) : html + snippet;
}

function errorPage(diagnostics: string[]): string {
  const list = diagnostics.map((d) => `<li>${escapeHtml(d)}</li>`).join('');
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>body{font:13px/1.6 ui-monospace,Menlo,monospace;background:#fff5f5;color:#7f1d1d;padding:24px;margin:0}h1{font:600 16px system-ui;margin:0 0 12px}li{margin:8px 0;white-space:pre-wrap}</style></head><body><h1>预览构建失败</h1><ol>${list}</ol></body></html>`;
}

function formatMessage(m: esbuild.Message): string {
  const loc = m.location;
  const where = loc ? `${loc.file.replace(/^vfs:/, '')}:${loc.line}:${loc.column + 1} ` : '';
  return `${where}${m.text}`.replace(/\/(?:workspace|home|tmp|usr)\/[^\s:]*/g, '<host>');
}

function vfsPlugin(files: Map<string, string>, runtime: Record<string, string>): esbuild.Plugin {
  return {
    name: 'etomes-vfs',
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        const spec = args.path;
        if (args.kind === 'entry-point') return { path: spec, namespace: 'vfs' };
        if (args.namespace === 'rt') {
          return spec in runtime ? { path: spec, namespace: 'rt' } : { errors: [{ text: `运行时模块不可用：${spec}` }] };
        }
        if ((args.kind === 'import-rule' || args.kind === 'url-token') && /^(https?:|data:|\/\/)/.test(spec)) {
          return { path: spec, external: true };
        }
        if (spec.startsWith('./') || spec.startsWith('../')) {
          const dir = args.importer.includes('/') ? args.importer.slice(0, args.importer.lastIndexOf('/')) : '';
          const joined = joinPath(dir, spec);
          if (joined === null) return { errors: [{ text: `禁止越界导入：${spec}` }] };
          const hit = RESOLVE_SUFFIXES.map((s) => joined + s).find((p) => files.has(p));
          return hit ? { path: hit, namespace: 'vfs' } : { errors: [{ text: `找不到模块：${spec}` }] };
        }
        if (USER_BARE_IMPORTS.has(spec)) return { path: spec, namespace: 'rt' };
        return {
          errors: [{ text: `不允许的导入 "${spec}"：预览仅支持 react / react-dom 与项目内相对导入` }],
        };
      });
      build.onLoad({ filter: /.*/, namespace: 'vfs' }, (args) => ({
        contents: files.get(args.path) ?? '',
        loader: loaderFor(args.path),
      }));
      build.onLoad({ filter: /.*/, namespace: 'rt' }, (args) => ({ contents: runtime[args.path], loader: 'js' }));
    },
  };
}

async function buildReact(files: Map<string, string>): Promise<BuildResult> {
  await ensureEsbuild();
  const runtime = await loadRuntime();
  const plugin = vfsPlugin(files, runtime);

  let result: esbuild.BuildResult;
  try {
    result = await esbuild.build({
      entryPoints: ['src/main.tsx'],
      bundle: true,
      write: false,
      outdir: '/out',
      format: 'iife',
      platform: 'browser',
      target: 'es2020',
      jsx: 'automatic',
      minify: true,
      logLevel: 'silent',
      define: { 'process.env.NODE_ENV': '"production"' },
      plugins: [plugin],
    });
  } catch (error) {
    const failure = error as esbuild.BuildFailure;
    const diagnostics = (failure.errors?.length ? failure.errors.map(formatMessage) : [String(error)]).slice(
      0,
      MAX_DIAGNOSTICS
    );
    return { ok: false, diagnostics, html: errorPage(diagnostics) };
  }

  const outputs = result.outputFiles ?? [];
  const js = outputs.find((f) => f.path.endsWith('.js'))?.text ?? '';
  const css = outputs.find((f) => f.path.endsWith('.css'))?.text ?? '';
  if (js.length + css.length > MAX_OUTPUT_BYTES) {
    const diagnostics = ['构建产物超过 2MB 上限'];
    return { ok: false, diagnostics, html: errorPage(diagnostics) };
  }

  let html = files.get('index.html') ?? '<!doctype html><html><head></head><body><div id="root"></div></body></html>';
  html = html.replace(/<script\b[^>]*src=["']\/src\/main\.tsx["'][^>]*>\s*<\/script>/gi, '');
  html = injectHead(html, `${PROBE}${EDITOR}<style>${css.replace(/<\/style/gi, '<\\/style')}</style>`);
  html = injectBody(html, `<script>${js.replace(/<\/script/gi, '<\\/script')}</script>`);
  return { ok: true, html };
}

async function buildVersion(files: ProjectFile[]): Promise<BuildResult> {
  const map = new Map(files.map((f) => [f.path, f.content]));
  if (map.has('src/main.tsx')) return buildReact(map);
  // Legacy single-HTML / static versions are served as-is with the error probe.
  const html = map.get('index.html') ?? '';
  return { ok: true, html: injectHead(html, PROBE + EDITOR) };
}

/** Minimal Jest-style globals (describe / it / expect) used by generated tests/*.test.ts files. */
const TEST_HARNESS = String.raw`(function(){
var cases=[],stack=[];
function fmt(v){try{var s=JSON.stringify(v);return s===undefined?String(v):s}catch(e){return String(v)}}
function fail(m){throw new Error(m)}
window.describe=function(n,f){stack.push(String(n));try{f()}finally{stack.pop()}};
window.it=window.test=function(n,f){cases.push({file:window.__etomesFile||"",name:stack.concat(String(n)).join(" › "),fn:f})};
window.__etomesLoadError=function(file,e){cases.push({file:file,name:"加载测试文件",fn:function(){throw e}})};
window.expect=function(a){var api={
toBe:function(b){if(!Object.is(a,b))fail("期望 "+fmt(b)+"，实际 "+fmt(a))},
toEqual:function(b){if(fmt(a)!==fmt(b))fail("期望 "+fmt(b)+"，实际 "+fmt(a))},
toBeTruthy:function(){if(!a)fail("期望为真值，实际 "+fmt(a))},
toBeFalsy:function(){if(a)fail("期望为假值，实际 "+fmt(a))},
toContain:function(b){if(a==null||typeof a.indexOf!=="function"||a.indexOf(b)<0)fail(fmt(a)+" 中不包含 "+fmt(b))},
toHaveLength:function(n){if(a==null||a.length!==n)fail("期望长度 "+n+"，实际 "+(a==null?a:a.length))},
toBeGreaterThan:function(b){if(!(a>b))fail("期望 "+fmt(a)+" 大于 "+fmt(b))},
toBeLessThan:function(b){if(!(a<b))fail("期望 "+fmt(a)+" 小于 "+fmt(b))},
toThrow:function(){var t=false;try{a()}catch(e){t=true}if(!t)fail("期望抛出异常，但没有抛出")}};
api.not={
toBe:function(b){if(Object.is(a,b))fail("期望不等于 "+fmt(b))},
toEqual:function(b){if(fmt(a)===fmt(b))fail("期望不等于 "+fmt(b))},
toContain:function(b){if(a!=null&&typeof a.indexOf==="function"&&a.indexOf(b)>=0)fail(fmt(a)+" 中不应包含 "+fmt(b))}};
return api};
window.__etomesRun=async function(){var out=[];for(var i=0;i<cases.length;i++){var c=cases[i];var name=(c.file?c.file.replace(/^tests\//,"")+" › ":"")+c.name;try{await c.fn();out.push({name:name,passed:true,message:""})}catch(e){out.push({name:name,passed:false,message:String(e&&e.message||e).slice(0,300)})}}return out};
})();`;

const TEST_TIMEOUT_MS = 10_000;

function runInSandbox(html: string, token: string): Promise<TestResult[]> {
  return new Promise((resolve) => {
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;border:0;visibility:hidden';
    const done = (results: TestResult[]) => {
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      frame.remove();
      resolve(results);
    };
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.contentWindow) return;
      const data = event.data as { __etomesTest?: string; results?: unknown } | null;
      if (!data || data.__etomesTest !== token || !Array.isArray(data.results)) return;
      done(
        data.results.map((r) => {
          const item = r as Partial<TestResult>;
          return {
            name: String(item.name ?? '未命名用例').slice(0, 200),
            passed: item.passed === true,
            message: String(item.message ?? '').slice(0, 300),
          };
        })
      );
    };
    const timer = setTimeout(
      () => done([{ name: '测试运行', passed: false, message: `测试运行超过 ${TEST_TIMEOUT_MS / 1000} 秒未结束` }]),
      TEST_TIMEOUT_MS
    );
    window.addEventListener('message', onMessage);
    frame.srcdoc = html;
    document.body.appendChild(frame);
  });
}

/** Bundle and run every tests/*.test.ts in an isolated sandbox; no network and no AI calls. */
export async function runTests(files: ProjectFile[]): Promise<TestResult[]> {
  const testPaths = files
    .map((f) => f.path)
    .filter((p) => /^tests\/.+\.test\.ts$/.test(p))
    .sort();
  if (!testPaths.length) return [];
  try {
    await ensureEsbuild();
  } catch (error) {
    return [{ name: '测试引擎', passed: false, message: `预览引擎初始化失败：${error instanceof Error ? error.message : String(error)}` }];
  }
  const runtime = await loadRuntime();
  const map = new Map(files.map((f) => [f.path, f.content]));
  const results: TestResult[] = [];
  const scripts: string[] = [];
  for (const path of testPaths) {
    try {
      const built = await esbuild.build({
        entryPoints: [path],
        bundle: true,
        write: false,
        outdir: '/out',
        format: 'iife',
        platform: 'browser',
        target: 'es2020',
        jsx: 'automatic',
        logLevel: 'silent',
        define: { 'process.env.NODE_ENV': '"production"' },
        plugins: [vfsPlugin(map, runtime)],
      });
      const js = built.outputFiles?.find((f) => f.path.endsWith('.js'))?.text ?? '';
      const file = JSON.stringify(path);
      scripts.push(
        `<script>window.__etomesFile=${file};try{${js.replace(/<\/script/gi, '<\\/script')}}catch(e){window.__etomesLoadError(${file},e)}</script>`
      );
    } catch (error) {
      const failure = error as esbuild.BuildFailure;
      const detail = failure.errors?.length ? failure.errors.map(formatMessage).join('；') : String(error);
      results.push({ name: `${path.replace(/^tests\//, '')} › 编译`, passed: false, message: detail.slice(0, 300) });
    }
  }
  if (scripts.length) {
    const token = Math.random().toString(36).slice(2);
    const html = `<!doctype html><html><head><meta charset="utf-8"></head><body><div id="root"></div><script>${TEST_HARNESS}</script>${scripts.join('')}<script>window.__etomesRun().then(function(r){parent.postMessage({__etomesTest:${JSON.stringify(token)},results:r},"*")})</script></body></html>`;
    const ran = await runInSandbox(html, token);
    if (!ran.length) results.push({ name: '测试用例', passed: false, message: '测试文件中没有任何 it/test 用例' });
    results.push(...ran);
  }
  return results;
}

/** Build a version once; results are cached per versionId (LRU 4) and in-flight builds are shared. */
export function getPreview(versionId: number, files: ProjectFile[]): Promise<BuildResult> {
  const cached = cache.get(versionId);
  if (cached) {
    cache.delete(versionId);
    cache.set(versionId, cached);
    return cached;
  }
  const pending = buildVersion(files).catch((error: unknown): BuildResult => {
    cache.delete(versionId);
    const diagnostics = [`预览引擎初始化失败：${error instanceof Error ? error.message : String(error)}`];
    return { ok: false, diagnostics, html: errorPage(diagnostics) };
  });
  cache.set(versionId, pending);
  while (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value as number);
  return pending;
}
