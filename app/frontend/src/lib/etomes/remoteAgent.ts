import type { ProjectFile } from './types';

/** Client for the Etomes sync agent running on a server or inside WSL. */

export interface AgentConfig {
  url: string;
  token: string;
}

export interface AgentHealth {
  ok: boolean;
  version: string;
  root: string;
  readOnly: boolean;
  allowDelete: boolean;
}

const KEY_PREFIX = 'etomes:agent:';
const TIMEOUT_MS = 15_000;

export class AgentRequestError extends Error {
  constructor(
    message: string,
    readonly code: string
  ) {
    super(message);
  }
}

export function normalizeAgentUrl(raw: string): string {
  const value = raw.trim().replace(/\/+$/, '');
  if (!value) throw new AgentRequestError('请填写同步代理地址', 'BAD_URL');
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(value) ? value : `http://${value}`);
  } catch {
    throw new AgentRequestError(`代理地址格式不正确：${raw}`, 'BAD_URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new AgentRequestError('代理地址只支持 http 或 https', 'BAD_URL');
  }
  return url.origin;
}

/** Credentials stay in this browser only; they are never sent to the Etomes backend. */
export function saveAgentConfig(appId: number | 'draft', cfg: AgentConfig): void {
  try {
    localStorage.setItem(`${KEY_PREFIX}${appId}`, JSON.stringify(cfg));
  } catch {
    /* storage unavailable */
  }
}

export function loadAgentConfig(appId: number | 'draft'): AgentConfig | null {
  try {
    const raw = JSON.parse(localStorage.getItem(`${KEY_PREFIX}${appId}`) ?? 'null') as AgentConfig | null;
    return raw?.url && raw?.token ? raw : null;
  } catch {
    return null;
  }
}

async function request<T>(cfg: AgentConfig, path: string, body?: unknown): Promise<T> {
  const base = normalizeAgentUrl(cfg.url);
  if (!cfg.token.trim()) throw new AgentRequestError('请填写访问令牌', 'NO_TOKEN');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        Authorization: `Bearer ${cfg.token.trim()}`,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (error) {
    const timeout = (error as DOMException)?.name === 'AbortError';
    throw new AgentRequestError(
      timeout
        ? '连接同步代理超时，请确认代理已启动、端口或 SSH 隧道可达'
        : '无法连接同步代理：请确认代理已启动，并通过 SSH 隧道把端口转发到本机（https 页面需使用 localhost 地址）',
      timeout ? 'TIMEOUT' : 'NETWORK'
    );
  } finally {
    clearTimeout(timer);
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
  if (!res.ok) {
    const hint: Record<number, string> = {
      401: '访问令牌无效',
      403: '操作被代理拒绝',
      413: '内容超出代理限制',
      429: '认证失败次数过多，请稍后再试',
    };
    throw new AgentRequestError(data.message || hint[res.status] || `代理返回错误 ${res.status}`, data.error || String(res.status));
  }
  return data as T;
}

/** Verify connectivity, token and that the agent serves exactly the configured directory. */
export async function checkAgent(cfg: AgentConfig, expectedRoot?: string): Promise<AgentHealth> {
  const health = await request<AgentHealth>(cfg, '/v1/health');
  const want = expectedRoot?.trim().replace(/\/+$/, '');
  if (want && health.root.replace(/\/+$/, '') !== want) {
    throw new AgentRequestError(`代理服务的目录是 ${health.root}，与配置的目录 ${want} 不一致`, 'ROOT_MISMATCH');
  }
  return health;
}

export async function readRemote(cfg: AgentConfig): Promise<ProjectFile[]> {
  const data = await request<{ files: ProjectFile[] }>(cfg, '/v1/files');
  return data.files;
}

export async function writeRemote(
  cfg: AgentConfig,
  files: ProjectFile[],
  removed: string[] = []
): Promise<{ written: number; removed: number }> {
  const { written } = await request<{ written: number }>(cfg, '/v1/write', { files });
  let count = 0;
  if (removed.length) count = (await request<{ removed: number }>(cfg, '/v1/delete', { paths: removed })).removed;
  return { written, removed: count };
}
