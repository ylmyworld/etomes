#!/usr/bin/env node
/**
 * Etomes 远程同步代理（零依赖，Node.js >= 18）。
 *
 * 在服务器或 WSL 中运行，让 Etomes 读取并修改一个指定的项目目录：
 *   node etomes-agent.mjs --root /home/me/projects/my-app --port 7788
 *
 * 安全措施：
 * - 所有请求必须携带 Bearer 令牌（启动时生成或通过 --token / ETOMES_AGENT_TOKEN 指定），恒定时间比较；
 * - 所有路径被限制在 --root 之内：拒绝绝对路径、..、空字节，并用 realpath 防止符号链接逃逸；
 * - 默认只监听 127.0.0.1，远程访问请走 SSH 隧道；
 * - 认证失败限流、请求体与单文件大小限制、原子写入、可选 --read-only / --no-delete。
 */
import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { promises as fs, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const VERSION = '1.0.0';
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', '.git', '.vite', '.next', 'coverage']);
const TEXT_EXT = /\.(tsx?|jsx?|mjs|cjs|css|scss|json|html|md|txt|ya?ml|svg)$/i;
const LOCK_FILES = new Set(['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock']);
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_BODY_BYTES = 8 * 1024 * 1024;
const MAX_FILES = 500;
const AUTH_WINDOW_MS = 60_000;
const AUTH_MAX_FAILS = 10;

export class AgentError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Resolve a client-supplied relative path inside root, rejecting traversal and symlink escapes. */
export async function resolveSafe(root, rel, { mustExist = false } = {}) {
  if (typeof rel !== 'string' || !rel.trim()) throw new AgentError(400, 'BAD_PATH', '路径不能为空');
  if (rel.includes('\0')) throw new AgentError(400, 'BAD_PATH', `非法路径：${rel}`);
  const normalized = rel.replace(/\\/g, '/');
  if (path.isAbsolute(normalized) || /^[a-zA-Z]:/.test(normalized)) {
    throw new AgentError(403, 'OUT_OF_ROOT', `只允许项目目录内的相对路径：${rel}`);
  }
  if (normalized.split('/').some((seg) => seg === '..')) {
    throw new AgentError(403, 'OUT_OF_ROOT', `路径超出项目目录：${rel}`);
  }
  const target = path.resolve(root, normalized);
  if (target !== root && !target.startsWith(root + path.sep)) {
    throw new AgentError(403, 'OUT_OF_ROOT', `路径超出项目目录：${rel}`);
  }
  // Walk up to the nearest existing ancestor and make sure its real location is still inside root.
  let probe = target;
  for (;;) {
    try {
      const real = await fs.realpath(probe);
      if (real !== root && !real.startsWith(root + path.sep)) {
        throw new AgentError(403, 'OUT_OF_ROOT', `路径经符号链接指向项目目录之外：${rel}`);
      }
      if (probe !== target && mustExist) throw new AgentError(404, 'NOT_FOUND', `文件不存在：${rel}`);
      break;
    } catch (error) {
      if (error instanceof AgentError) throw error;
      if (error.code !== 'ENOENT') throw error;
      if (mustExist) throw new AgentError(404, 'NOT_FOUND', `文件不存在：${rel}`);
      const parent = path.dirname(probe);
      if (parent === probe) break;
      probe = parent;
    }
  }
  return target;
}

async function listFiles(root) {
  const files = [];
  let truncated = false;
  const walk = async (dir, prefix) => {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (files.length >= MAX_FILES) {
        truncated = true;
        return;
      }
      if (entry.isSymbolicLink()) continue;
      const rel = `${prefix}${entry.name}`;
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name) && !entry.name.startsWith('.')) await walk(path.join(dir, entry.name), `${rel}/`);
      } else if (entry.isFile() && TEXT_EXT.test(entry.name) && !LOCK_FILES.has(entry.name)) {
        const full = path.join(dir, entry.name);
        const stat = await fs.stat(full);
        if (stat.size <= MAX_FILE_BYTES) files.push({ path: rel, content: await fs.readFile(full, 'utf8') });
      }
    }
  };
  await walk(root, '');
  return { files, truncated };
}

async function writeFiles(root, files) {
  if (!Array.isArray(files) || !files.length) throw new AgentError(400, 'BAD_REQUEST', 'files 不能为空');
  if (files.length > MAX_FILES) throw new AgentError(400, 'TOO_MANY', `一次最多写入 ${MAX_FILES} 个文件`);
  const targets = [];
  // Validate everything first so a bad path never leaves a half-written project.
  for (const f of files) {
    if (!f || typeof f.content !== 'string') throw new AgentError(400, 'BAD_REQUEST', `文件内容无效：${f?.path}`);
    if (Buffer.byteLength(f.content) > MAX_FILE_BYTES) throw new AgentError(413, 'TOO_LARGE', `文件过大：${f.path}`);
    targets.push([await resolveSafe(root, f.path), f.content]);
  }
  for (const [target, content] of targets) {
    await fs.mkdir(path.dirname(target), { recursive: true });
    const tmp = `${target}.etomes-${randomBytes(4).toString('hex')}.tmp`;
    await fs.writeFile(tmp, content, 'utf8');
    await fs.rename(tmp, target);
  }
  return targets.length;
}

async function deleteFiles(root, paths) {
  if (!Array.isArray(paths)) throw new AgentError(400, 'BAD_REQUEST', 'paths 必须是数组');
  let removed = 0;
  for (const p of paths) {
    const target = await resolveSafe(root, p);
    if (target === root) throw new AgentError(403, 'OUT_OF_ROOT', '不允许删除项目根目录');
    try {
      const stat = await fs.lstat(target);
      if (!stat.isFile()) throw new AgentError(400, 'BAD_PATH', `只能删除文件：${p}`);
      await fs.unlink(target);
      removed++;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  return removed;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) {
        reject(new AgentError(413, 'TOO_LARGE', '请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch {
        reject(new AgentError(400, 'BAD_JSON', '请求体不是合法 JSON'));
      }
    });
    req.on('error', reject);
  });
}

function tokenMatches(expected, header) {
  const given = /^Bearer (.+)$/.exec(header || '')?.[1] ?? '';
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Build the HTTP server; exported for tests. */
export function createAgent({ root, token, readOnly = false, allowDelete = true, origins = ['*'] }) {
  if (!token || token.length < 16) throw new Error('令牌至少需要 16 个字符');
  const realRoot = realpathSync(path.resolve(root));
  const fails = [];

  const server = createServer(async (req, res) => {
    const origin = req.headers.origin;
    const allowOrigin = origins.includes('*') ? '*' : origins.includes(origin) ? origin : '';
    const send = (status, body) => {
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': allowOrigin || 'null',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Private-Network': 'true',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify(body));
    };
    if (req.method === 'OPTIONS') return send(204, {});
    if (origin && !allowOrigin) return send(403, { error: 'ORIGIN', message: `来源未被允许：${origin}` });

    const now = Date.now();
    while (fails.length && now - fails[0] > AUTH_WINDOW_MS) fails.shift();
    if (fails.length >= AUTH_MAX_FAILS) return send(429, { error: 'RATE_LIMIT', message: '认证失败次数过多，请稍后再试' });
    if (!tokenMatches(token, req.headers.authorization)) {
      fails.push(now);
      return send(401, { error: 'UNAUTHORIZED', message: '令牌无效' });
    }

    const url = new URL(req.url || '/', 'http://agent');
    try {
      if (req.method === 'GET' && url.pathname === '/v1/health') {
        return send(200, { ok: true, version: VERSION, root: realRoot, readOnly, allowDelete });
      }
      if (req.method === 'GET' && url.pathname === '/v1/files') {
        return send(200, await listFiles(realRoot));
      }
      if (req.method === 'POST' && url.pathname === '/v1/write') {
        if (readOnly) throw new AgentError(403, 'READ_ONLY', '代理以只读模式运行');
        const body = await readBody(req);
        return send(200, { written: await writeFiles(realRoot, body.files) });
      }
      if (req.method === 'POST' && url.pathname === '/v1/delete') {
        if (readOnly || !allowDelete) throw new AgentError(403, 'NO_DELETE', '代理不允许删除文件');
        const body = await readBody(req);
        return send(200, { removed: await deleteFiles(realRoot, body.paths) });
      }
      return send(404, { error: 'NOT_FOUND', message: '接口不存在' });
    } catch (error) {
      if (error instanceof AgentError) return send(error.status, { error: error.code, message: error.message });
      console.error('[etomes-agent]', error);
      return send(500, { error: 'INTERNAL', message: `代理内部错误：${error.message}` });
    }
  });
  return { server, root: realRoot };
}

function parseArgs(argv) {
  const opts = { port: 7788, host: '127.0.0.1', readOnly: false, allowDelete: true, origins: ['*'] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === '--root') opts.root = next();
    else if (a === '--port') opts.port = Number(next());
    else if (a === '--host') opts.host = next();
    else if (a === '--token') opts.token = next();
    else if (a === '--origin') opts.origins = next().split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--read-only') opts.readOnly = true;
    else if (a === '--no-delete') opts.allowDelete = false;
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`未知参数：${a}`);
  }
  return opts;
}

const HELP = `用法：node etomes-agent.mjs --root <项目目录> [--port 7788] [--host 127.0.0.1]
            [--token <令牌>] [--origin https://你的应用域名] [--read-only] [--no-delete]`;

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || !opts.root) {
    console.log(HELP);
    process.exit(opts.help ? 0 : 1);
  }
  const stat = await fs.stat(opts.root).catch(() => null);
  if (!stat?.isDirectory()) throw new Error(`项目目录不存在：${opts.root}`);
  const token = opts.token || process.env.ETOMES_AGENT_TOKEN || randomBytes(24).toString('base64url');
  const { server, root } = createAgent({ ...opts, token });
  server.on('error', (e) => {
    console.error(`启动失败：${e.message}`);
    process.exit(1);
  });
  server.listen(opts.port, opts.host, () => {
    console.log(`Etomes 同步代理 v${VERSION} 已启动`);
    console.log(`  项目目录：${root}`);
    console.log(`  代理地址：http://${opts.host}:${opts.port}`);
    console.log(`  访问令牌：${token}`);
    if (opts.host !== '127.0.0.1' && opts.host !== 'localhost') {
      console.warn('  警告：代理监听在非本机地址，建议改用 SSH 隧道：ssh -L 7788:127.0.0.1:7788 user@server');
    }
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
