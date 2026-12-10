import { useRef, useState } from 'react';
import { Cloud, FolderOpen, FolderSearch, Loader2, PlugZap, Server } from 'lucide-react';
import { checkAgent } from '@/lib/etomes/remoteAgent';
import { toast } from 'sonner';
import { DEFAULT_MODE, PERMISSION_LABELS, type ModeConfig, type ModePermission, type ProjectMode } from '@/lib/etomes/types';
import { cn } from '@/lib/utils';

const OPTIONS: { id: ProjectMode; name: string; desc: string; icon: typeof Cloud }[] = [
  { id: 'online', name: '线上模式', desc: '代码保存在 Etomes 云端，浏览器内直接预览（默认）', icon: Cloud },
  { id: 'local', name: '本地模式', desc: '代码写入你指定的本地目录，用自己的编辑器继续开发', icon: FolderOpen },
  { id: 'remote', name: '远程模式', desc: '代码放在远程服务器或 Windows 的 WSL 目录中', icon: Server },
];

const PLACEHOLDER: Record<ProjectMode, string> = {
  online: '',
  local: '例如 /Users/me/projects/my-app 或 D:\\code\\my-app',
  remote: '例如 /home/me/projects/my-app（WSL 或服务器上的路径）',
};

const INPUT =
  'w-full min-w-0 rounded-lg border border-et-line bg-et-card px-3 py-2 text-[12.5px] text-et-fg outline-none placeholder:text-et-subtle focus:border-brand';

const PERMISSIONS: { id: ModePermission; name: string; desc: string }[] = [
  { id: 'manual', name: '手动审批', desc: '每次读写代码目录、执行命令前都要你确认（最安全）' },
  { id: 'auto', name: '自动审批', desc: '读取文件与写入项目目录自动放行，删除和执行命令仍需确认' },
  { id: 'full', name: '完全访问', desc: '目录内的读写与命令执行全部自动放行，请仅在可信环境使用' },
];

export function modeError(config: ModeConfig): string | null {
  if (config.mode === 'online') return null;
  if (config.mode === 'remote' && !config.remoteHost.trim()) return '请填写服务器地址或 WSL 主机名';
  if (!config.workdir.trim()) return '请填写或选择代码目录';
  if (config.mode === 'remote' && (!config.agentUrl?.trim() || !config.agentToken?.trim())) {
    return '请填写同步代理地址和访问令牌';
  }
  return null;
}

interface Props {
  value: ModeConfig;
  onChange: (next: ModeConfig) => void;
  /** Hide the online option when switching an existing online project to local / remote. */
  hideOnline?: boolean;
  compact?: boolean;
}

export function ModePicker({ value, onChange, hideOnline = false, compact = false }: Props) {
  const options = hideOnline ? OPTIONS.filter((o) => o.id !== 'online') : OPTIONS;
  const fallbackRef = useRef<HTMLInputElement>(null);

  /** Open the system folder picker; browsers without the API fall back to a directory input. */
  const pickDirectory = async () => {
    const w = window as unknown as { showDirectoryPicker?: (o?: object) => Promise<FileSystemDirectoryHandle> };
    // The File System Access API is blocked in cross-origin iframes (e.g. embedded previews).
    let embedded = false;
    try {
      embedded = window.self !== window.top;
    } catch {
      embedded = true;
    }
    if (typeof w.showDirectoryPicker !== 'function' || embedded) {
      fallbackRef.current?.click();
      return;
    }
    try {
      // Call as a method so `this` stays bound to window (otherwise: Illegal invocation).
      const handle = await w.showDirectoryPicker({ mode: 'readwrite' });
      onChange({ ...value, workdir: value.workdir.trim() || handle.name, dirHandle: handle });
    } catch (error) {
      if ((error as DOMException)?.name === 'AbortError') return;
      fallbackRef.current?.click();
    }
  };

  const onFallback = (e: React.ChangeEvent<HTMLInputElement>) => {
    const first = e.target.files?.[0] as (File & { webkitRelativePath?: string }) | undefined;
    const name = first?.webkitRelativePath?.split('/')[0];
    if (name) onChange({ ...value, workdir: value.workdir.trim() || name, dirHandle: null });
    e.target.value = '';
  };
  return (
    <div className="space-y-2">
      <div className={cn('grid gap-2', compact ? 'grid-cols-1' : 'sm:grid-cols-3')}>
        {options.map((o) => {
          const active = value.mode === o.id;
          const Icon = o.icon;
          return (
            <button
              key={o.id}
              type="button"
              onClick={() => onChange({ ...value, mode: o.id })}
              className={cn(
                'rounded-xl border px-3 py-2.5 text-left transition-colors',
                active
                  ? 'border-brand bg-brand/10 text-et-fg'
                  : 'border-et-line bg-et-card text-et-muted hover:border-et-line-strong hover:text-et-fg'
              )}
            >
              <span className="flex items-center gap-1.5 text-[13px] font-medium">
                <Icon className={cn('h-3.5 w-3.5', active ? 'text-brand' : 'text-et-subtle')} />
                {o.name}
              </span>
              <span className="mt-1 block text-[11.5px] leading-4 text-et-subtle">{o.desc}</span>
            </button>
          );
        })}
      </div>
      {value.mode !== 'online' && (
        <div className="space-y-2">
          {value.mode === 'remote' && (
            <label className="block">
              <span className="mb-1 block text-[11.5px] text-et-muted">1. 远程服务器地址</span>
              <input
                value={value.remoteHost}
                onChange={(e) => onChange({ ...value, remoteHost: e.target.value })}
                placeholder="例如 user@192.168.1.10 或 wsl://Ubuntu"
                className={INPUT}
              />
            </label>
          )}
          <label className="block">
            <span className="mb-1 block text-[11.5px] text-et-muted">
              {value.mode === 'remote' ? '2. 服务器上的代码目录' : '本地代码目录'}
            </span>
            <div className="flex gap-2">
              <input
                value={value.workdir}
                onChange={(e) => onChange({ ...value, workdir: e.target.value, dirHandle: null })}
                placeholder={PLACEHOLDER[value.mode]}
                className={INPUT}
              />
              {value.mode === 'local' && (
                <button
                  type="button"
                  onClick={pickDirectory}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-et-line bg-et-card px-3 text-[12px] text-et-fg hover:border-brand"
                >
                  <FolderSearch className="h-3.5 w-3.5" />
                  选择目录
                </button>
              )}
            </div>
          </label>
          {value.mode === 'remote' && <AgentFields value={value} onChange={onChange} />}
          {value.mode === 'local' && value.dirHandle && (
            <p className="text-[11px] text-alex">已选择本地目录「{value.dirHandle.name}」，切换时会把代码直接写入该目录。</p>
          )}
          <div>
            <span className="mb-1 block text-[11.5px] text-et-muted">
              {value.mode === 'remote' ? '3. 操作权限' : '操作权限'}
            </span>
            <div className="space-y-1.5">
              {PERMISSIONS.map((p) => {
                const active = value.permission === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onChange({ ...value, permission: p.id })}
                    className={cn(
                      'flex w-full items-start gap-2 rounded-lg border px-3 py-2 text-left transition-colors',
                      active
                        ? 'border-brand bg-brand/10'
                        : 'border-et-line bg-et-card hover:border-et-line-strong'
                    )}
                  >
                    <span
                      className={cn(
                        'mt-0.5 grid h-3.5 w-3.5 shrink-0 place-items-center rounded-full border',
                        active ? 'border-brand' : 'border-et-line-strong'
                      )}
                    >
                      {active && <span className="h-1.5 w-1.5 rounded-full bg-brand" />}
                    </span>
                    <span className="min-w-0">
                      <span className={cn('block text-[12.5px] font-medium', active ? 'text-et-fg' : 'text-et-muted')}>
                        {p.name}
                      </span>
                      <span className="mt-0.5 block text-[11px] leading-4 text-et-subtle">{p.desc}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
          <input ref={fallbackRef} type="file" className="hidden" onChange={onFallback} {...{ webkitdirectory: '' }} />
        </div>
      )}
    </div>
  );
}

/** Sync-agent connection for remote mode, with a connectivity / token / directory check. */
function AgentFields({ value, onChange }: { value: ModeConfig; onChange: (next: ModeConfig) => void }) {
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [checking, setChecking] = useState(false);
  const test = async () => {
    setChecking(true);
    setStatus(null);
    try {
      const h = await checkAgent({ url: value.agentUrl ?? '', token: value.agentToken ?? '' }, value.workdir);
      setStatus({
        ok: true,
        text: `连接成功：代理 v${h.version}，目录 ${h.root}${h.readOnly ? '（只读）' : ''}${!h.allowDelete ? '（禁止删除）' : ''}`,
      });
    } catch (error) {
      setStatus({ ok: false, text: (error as Error).message });
    } finally {
      setChecking(false);
    }
  };
  return (
    <div className="space-y-2 rounded-lg border border-dashed border-et-line p-2.5">
      <p className="text-[11px] leading-4 text-et-subtle">
        在服务器或 WSL 中运行同步代理：
        <code className="mx-1 rounded bg-et-soft px-1 font-mono">node etomes-agent.mjs --root 目录</code>
        ，再用 <code className="mx-1 rounded bg-et-soft px-1 font-mono">ssh -L 7788:127.0.0.1:7788 服务器</code>
        转发端口（WSL 可直接用 localhost）。
      </p>
      <input
        value={value.agentUrl ?? ''}
        onChange={(e) => onChange({ ...value, agentUrl: e.target.value })}
        placeholder="同步代理地址，例如 http://127.0.0.1:7788"
        className={INPUT}
      />
      <div className="flex gap-2">
        <input
          type="password"
          value={value.agentToken ?? ''}
          onChange={(e) => onChange({ ...value, agentToken: e.target.value })}
          placeholder="代理启动时输出的访问令牌"
          autoComplete="off"
          className={INPUT}
        />
        <button
          type="button"
          onClick={test}
          disabled={checking}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-et-line bg-et-card px-3 text-[12px] text-et-fg hover:border-brand disabled:opacity-50"
        >
          {checking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <PlugZap className="h-3.5 w-3.5" />}
          测试连接
        </button>
      </div>
      {status && <p className={cn('text-[11px]', status.ok ? 'text-alex' : 'text-danger')}>{status.text}</p>}
    </div>
  );
}

/** Collapsible picker used above the hero input when creating a project. */
export function ModeSection({ value, onChange }: { value: ModeConfig; onChange: (next: ModeConfig) => void }) {
  const [open, setOpen] = useState(false);
  const current = OPTIONS.find((o) => o.id === value.mode) ?? OPTIONS[0];
  const Icon = current.icon;
  return (
    <div className="mb-3 rounded-xl border border-et-line bg-et-card px-3 py-2">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 text-left text-[12.5px] text-et-muted hover:text-et-fg"
      >
        <Icon className="h-3.5 w-3.5 text-brand" />
        <span className="flex-1">
          项目模式：<span className="text-et-fg">{current.name}</span>
          {value.mode !== 'online' && value.workdir && (
            <span className="ml-1.5 font-mono text-[11px] text-et-subtle">{value.workdir}</span>
          )}
          {value.mode !== 'online' && (
            <span className="ml-1.5 text-[11px] text-et-subtle">· {PERMISSION_LABELS[value.permission]}</span>
          )}
        </span>
        <span className="text-[11.5px] text-brand">{open ? '收起' : '更改'}</span>
      </button>
      {open && (
        <div className="mt-2">
          <ModePicker value={value} onChange={onChange} />
          <p className="mt-2 text-[11px] text-et-subtle">模式在创建项目时确定，创建后线上项目仍可转为本地或远程。</p>
        </div>
      )}
    </div>
  );
}

export { DEFAULT_MODE };
