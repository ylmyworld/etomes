import * as esbuild from 'esbuild-wasm';
import wasmURL from 'esbuild-wasm/esbuild.wasm?url';
import type { ProjectFile } from './types';

export type BuildResult = { ok: true; html: string } | { ok: false; html: string; diagnostics: string[] };

const MAX_CACHE = 4;
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;
const MAX_DIAGNOSTICS = 6;
const USER_BARE_IMPORTS = new Set(['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime']);
const RUNTIME_FILES: Record<string, string> = {
  react: 'react.production.min.js',
  'react/jsx-runtime': 'react-jsx-runtime.production.min.js',
  'react-dom': 'react-dom.production.min.js',
  scheduler: 'scheduler.production.min.js',
};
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

/** Public copy is served verbatim; the bundled asset URL is only a fallback (some proxies rewrite it to index.html). */
const WASM_CANDIDATES = [`${import.meta.env.BASE_URL || '/'}preview-runtime/esbuild.wasm`, wasmURL];

async function initEsbuild(): Promise<void> {
  let lastError: unknown = null;
  for (const url of WASM_CANDIDATES) {
    try {
      const res = await fetch(url);
      const head = new Uint8Array(await res.clone().arrayBuffer(), 0, 4);
      // A valid wasm file starts with "\0asm"; anything else (e.g. an HTML fallback page) is skipped.
      if (!res.ok || head[0] !== 0x00 || head[1] !== 0x61 || head[2] !== 0x73 || head[3] !== 0x6d) {
        lastError = new Error(`预览引擎文件无效：${url}`);
        continue;
      }
      const wasmModule = await WebAssembly.compile(await res.arrayBuffer());
      await esbuild.initialize({ wasmModule, worker: true });
      return;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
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
    const base = import.meta.env.BASE_URL || '/';
    runtimePromise = Promise.all(
      Object.entries(RUNTIME_FILES).map(async ([name, file]) => {
        const res = await fetch(`${base}preview-runtime/${file}`);
        if (!res.ok) throw new Error(`无法加载预览运行时 ${name}`);
        return [name, await res.text()] as const;
      })
    )
      .then((entries) => ({ ...Object.fromEntries(entries), 'react-dom/client': REACT_DOM_CLIENT_SHIM }))
      .catch((error) => {
        runtimePromise = null;
        throw error;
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

async function buildReact(files: Map<string, string>): Promise<BuildResult> {
  await ensureEsbuild();
  const runtime = await loadRuntime();

  const plugin: esbuild.Plugin = {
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
