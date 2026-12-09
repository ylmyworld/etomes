import { useState } from 'react';
import { Cloud, FolderOpen, Server } from 'lucide-react';
import { DEFAULT_MODE, type ModeConfig, type ProjectMode } from '@/lib/etomes/types';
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

export function modeError(config: ModeConfig): string | null {
  if (config.mode === 'online') return null;
  if (!config.workdir.trim()) return '请填写代码目录';
  if (config.mode === 'remote' && !config.remoteHost.trim()) return '请填写服务器地址或 WSL 主机名';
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
          <input
            value={value.workdir}
            onChange={(e) => onChange({ ...value, workdir: e.target.value })}
            placeholder={PLACEHOLDER[value.mode]}
            className="w-full rounded-lg border border-et-line bg-et-card px-3 py-2 text-[12.5px] text-et-fg outline-none placeholder:text-et-subtle focus:border-brand"
          />
          {value.mode === 'remote' && (
            <input
              value={value.remoteHost}
              onChange={(e) => onChange({ ...value, remoteHost: e.target.value })}
              placeholder="服务器地址或 WSL 主机名，例如 user@192.168.1.10 或 wsl://Ubuntu"
              className="w-full rounded-lg border border-et-line bg-et-card px-3 py-2 text-[12.5px] text-et-fg outline-none placeholder:text-et-subtle focus:border-brand"
            />
          )}
        </div>
      )}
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
