import { useEffect, useMemo, useState } from 'react';
import { Clock, Eye, History, Loader2, Undo2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { formatDateTime } from '@/lib/etomes/time';
import type { VersionMeta } from '@/lib/etomes/types';
import { cn } from '@/lib/utils';

const SOURCE_LABEL: Record<string, string> = { ai: 'AI 生成', restore: '回退生成', edit: '直接编辑' };

function duration(ms: number | null): string {
  if (ms === null) return '—';
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}s`;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  versions: VersionMeta[];
  currentVersionId: number | null;
  viewingVersionId: number | null;
  busy: boolean;
  onPreview: (meta: VersionMeta) => void;
  onRestore: (meta: VersionMeta) => void;
}

/** Version history: every immutable build of this app, newest first. */
export function VersionHistoryDialog({
  open,
  onOpenChange,
  versions,
  currentVersionId,
  viewingVersionId,
  busy,
  onPreview,
  onRestore,
}: Props) {
  const ordered = useMemo(() => [...versions].sort((a, b) => b.iteration - a.iteration), [versions]);
  const [selected, setSelected] = useState<number | null>(null);

  useEffect(() => {
    if (open) setSelected(viewingVersionId ?? currentVersionId);
  }, [open, viewingVersionId, currentVersionId]);

  const detail = ordered.find((v) => v.id === selected) ?? ordered[0] ?? null;
  const total = ordered.reduce((sum, v) => sum + v.usage.totalTokens, 0);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <History className="h-4 w-4" />
            历史版本记录
          </DialogTitle>
          <DialogDescription>
            共 {ordered.length} 个版本，累计约 {total.toLocaleString()} tokens。可预览任意版本或回退到该版本。
          </DialogDescription>
        </DialogHeader>
        {ordered.length === 0 ? (
          <p className="py-8 text-center text-[13px] text-et-subtle">还没有生成任何版本</p>
        ) : (
          <div className="flex max-h-[60vh] gap-3">
            <div className="w-[46%] shrink-0 space-y-1 overflow-y-auto pr-1">
              {ordered.map((v) => {
                const isCurrent = v.id === currentVersionId;
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => setSelected(v.id)}
                    className={cn(
                      'w-full rounded-lg border px-2.5 py-2 text-left transition-colors',
                      v.id === detail?.id ? 'border-brand bg-brand/5' : 'border-et-line hover:bg-et-card'
                    )}
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-[12px] font-semibold text-et-fg">v{v.iteration}</span>
                      {isCurrent && <span className="rounded-full bg-alex/15 px-1.5 text-[10px] text-alex">当前</span>}
                      {v.id === viewingVersionId && !isCurrent && (
                        <span className="rounded-full bg-brand/15 px-1.5 text-[10px] text-brand">预览中</span>
                      )}
                      <span className="ml-auto font-mono text-[10.5px] text-et-subtle">
                        {formatDateTime(v.createdAt)}
                      </span>
                    </div>
                    <p className="mt-0.5 line-clamp-1 break-words text-[12px] text-et-muted">{v.prompt}</p>
                  </button>
                );
              })}
            </div>
            {detail && (
              <div className="min-w-0 flex-1 overflow-y-auto rounded-lg border border-et-line p-3">
                <div className="flex items-center gap-2">
                  <span className="text-[13px] font-semibold text-et-fg">版本 {detail.iteration}</span>
                  <span className="rounded-full bg-et-elev px-1.5 text-[10px] text-et-muted">
                    {SOURCE_LABEL[detail.source ?? 'ai'] ?? 'AI 生成'}
                  </span>
                </div>
                <p className="mt-2 whitespace-pre-wrap break-words text-[12.5px] leading-5 text-et-muted">
                  {detail.prompt}
                </p>
                <dl className="mt-3 space-y-1 text-[12px]">
                  <div className="flex justify-between">
                    <dt className="text-et-subtle">生成时间</dt>
                    <dd className="font-mono text-et-fg">{formatDateTime(detail.createdAt)}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-et-subtle">工作时长</dt>
                    <dd className="inline-flex items-center gap-1 font-mono text-et-fg">
                      <Clock className="h-3 w-3" />
                      {duration(detail.durationMs)}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-et-subtle">消耗 tokens</dt>
                    <dd className="font-mono text-et-fg">
                      {detail.usage.estimated ? '≈ ' : ''}
                      {detail.usage.totalTokens.toLocaleString()}
                    </dd>
                  </div>
                  {detail.changeStats && (
                    <div className="flex justify-between">
                      <dt className="text-et-subtle">文件变更</dt>
                      <dd className="font-mono text-et-fg">
                        {detail.changeStats.files} 文件{' '}
                        <span className="text-alex">+{detail.changeStats.additions}</span>{' '}
                        <span className="text-danger">−{detail.changeStats.deletions}</span>
                      </dd>
                    </div>
                  )}
                </dl>
                <div className="mt-3 flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onPreview(detail);
                      onOpenChange(false);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md border border-et-line px-3 py-1.5 text-[12px] text-et-muted hover:text-et-fg"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    预览此版本
                  </button>
                  <button
                    type="button"
                    disabled={busy || detail.id === currentVersionId}
                    onClick={() => {
                      onRestore(detail);
                      onOpenChange(false);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md bg-brand px-3 py-1.5 text-[12px] font-medium text-white hover:opacity-90 disabled:opacity-40"
                  >
                    {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Undo2 className="h-3.5 w-3.5" />}
                    {detail.id === currentVersionId ? '已是当前版本' : '回退到此版本'}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
