import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAgent, resolveSafe } from './etomes-agent.mjs';

const TOKEN = 'test-token-0123456789abcdef';
let tmp;
let root;
let outside;
let base;
let server;

const call = (pathname, { method = 'GET', body, token = TOKEN, origin } = {}) =>
  fetch(`${base}${pathname}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(origin ? { Origin: origin } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });

before(async () => {
  tmp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'etomes-agent-')));
  root = path.join(tmp, 'project');
  outside = path.join(tmp, 'secret');
  await fs.mkdir(path.join(root, 'src'), { recursive: true });
  await fs.mkdir(path.join(root, 'node_modules/x'), { recursive: true });
  await fs.mkdir(outside);
  await fs.writeFile(path.join(root, 'src/App.tsx'), 'export default 1;');
  await fs.writeFile(path.join(root, 'node_modules/x/index.js'), 'skip');
  await fs.writeFile(path.join(outside, 'passwd'), 'top secret');
  await fs.symlink(outside, path.join(root, 'link-out'));
  ({ server } = createAgent({ root, token: TOKEN, origins: ['https://app.example.com'] }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server.close();
  await fs.rm(tmp, { recursive: true, force: true });
});

test('resolveSafe 拒绝越界路径', async () => {
  for (const bad of ['../secret/passwd', '/etc/passwd', 'src/../../secret', 'C:/Windows', 'a\0b', '']) {
    await assert.rejects(resolveSafe(root, bad), (e) => e.status === 400 || e.status === 403, bad);
  }
  await assert.rejects(resolveSafe(root, 'link-out/passwd'), (e) => e.code === 'OUT_OF_ROOT');
  await assert.rejects(resolveSafe(root, 'link-out/new.txt'), (e) => e.code === 'OUT_OF_ROOT');
  assert.equal(await resolveSafe(root, 'src/new/File.ts'), path.join(root, 'src/new/File.ts'));
});

test('缺少或错误令牌返回 401', async () => {
  assert.equal((await call('/v1/health', { token: null })).status, 401);
  assert.equal((await call('/v1/health', { token: 'wrong-token-0123456789ab' })).status, 401);
});

test('未允许的来源被拒绝', async () => {
  assert.equal((await call('/v1/health', { origin: 'https://evil.example.com' })).status, 403);
  assert.equal((await call('/v1/health', { origin: 'https://app.example.com' })).status, 200);
});

test('健康检查返回项目根目录', async () => {
  const res = await call('/v1/health');
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.root, root);
  assert.equal(data.ok, true);
});

test('读取文件时跳过依赖目录与符号链接', async () => {
  const data = await (await call('/v1/files')).json();
  const paths = data.files.map((f) => f.path);
  assert.deepEqual(paths, ['src/App.tsx']);
});

test('写入、读取、删除完整往返', async () => {
  const write = await call('/v1/write', {
    method: 'POST',
    body: { files: [{ path: 'src/lib/util.ts', content: 'export const a = 1;' }] },
  });
  assert.equal(write.status, 200);
  assert.equal(await fs.readFile(path.join(root, 'src/lib/util.ts'), 'utf8'), 'export const a = 1;');
  const del = await call('/v1/delete', { method: 'POST', body: { paths: ['src/lib/util.ts'] } });
  assert.deepEqual(await del.json(), { removed: 1 });
});

test('批量写入中只要有一个越界路径就整体拒绝', async () => {
  const res = await call('/v1/write', {
    method: 'POST',
    body: {
      files: [
        { path: 'src/ok.ts', content: 'x' },
        { path: '../secret/pwned', content: 'x' },
      ],
    },
  });
  assert.equal(res.status, 403);
  await assert.rejects(fs.access(path.join(root, 'src/ok.ts')));
  await assert.rejects(fs.access(path.join(outside, 'pwned')));
});

test('不能通过删除接口删除目录外文件或根目录', async () => {
  assert.equal((await call('/v1/delete', { method: 'POST', body: { paths: ['link-out/passwd'] } })).status, 403);
  assert.equal(await fs.readFile(path.join(outside, 'passwd'), 'utf8'), 'top secret');
});

test('非法 JSON 返回 400', async () => {
  const res = await fetch(`${base}/v1/write`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: '{bad',
  });
  assert.equal(res.status, 400);
});
