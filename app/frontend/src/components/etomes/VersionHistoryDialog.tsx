import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { Clock, Eye, GitCompare, History, Info, Loader2, Search, ThumbsDown, ThumbsUp, Undo2, X } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useVirtualRows } from '@/hooks/useVirtualRows';
import { errorMessage, studioApi } from '@/lib/etomes/api';
import { diffFiles, type FileDiff } from '@/lib/etomes/diff';
import { fuzzyMatch } from '@/lib/etomes/fuzzy';
import { formatDateTime } from '@/lib/etomes/time';
import type { AppVersion, VersionMeta } from '@/lib/etomes/types';
import { cn } from '@/lib/utils';

const ROW_H = 60;
const LINE_H = 20;
const SOURCE_LABEL: Record<string, string> = { ai: 'AI 生成', restore: '回退生成', edit: '直接编辑' };
const STATUS = {
  added: { label: '新增', cls: 'text-alex' },
  modified: { label: '修改', cls: 'text-brand' },
  removed: { label: '删除', cls: 'text-danger' },
} as const;

type SourceFilter = 'all' | 'ai' | 'restore' | 'edit';
type RatingFilter = 'all' | 'up' | 'down' | 'none';

// Versions are immutable, so full snapshots can be cached for the whole session.
const versionCache = new Map<number, Promise<AppVersion>>();
function loadVersion(id: number): Promise<AppVersion> {
  let pending = versionCache.get(id);
  if (!pending) {
    pending = studioApi<AppVersion>(`/versions/${id}`).catch((error) => {
      versionCache.delete(id);
      throw error;
    });
    versionCache.set(id, pending);
  }
  return pending;
}

function duration(ms: number | null): string {
  if (ms === null) return '—';
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}s`;
}

const selectCls =
  'h-7 rounded-md border border-et-line bg-et-card px-1.5 text-[12px] text-et-fg outline-none focus:border-brand';

function DiffPanel({ target, ordered }: { target: VersionMeta; ordered: VersionMeta[] }) {
  const previous = ordered.find((v) => v.iteration < target.iteration || (v.iteration === target.iteration && v.id < target.id));
  const [baseId, setBaseId] = useState<number>(previous?.id ?? 0);
  const [result, setResult] = useState<{ key: string; diffs?: FileDiff[]; error?: string } | null>(null);
  const [fileIdx, setFileIdx] = useState(0);
  const key = `${baseId}:${target.id}`;

  useEffect(() => {
    let alive = true;
    Promise.all([baseId ? loadVersion(baseId) : Promise.resolve(null), loadVersion(target.id)])
      .then(([base, next]) => {
        if (!alive) return;
        setFileIdx(0);
        setResult({ key, diffs: diffFiles(base?.files ?? [], next.files) });
      })
      .catch((error) => alive && setResult({ key, error: errorMessage(error) }));
    return () => {
      alive = false;
    };
  }, [baseId, target.id, key]);

  const loading = !result || result.key !== key;
  const diffs = !loading ? result.diffs ?? [] : [];
  const active = diffs[Math.min(fileIdx, diffs.length - 1)];
  const rows = useVirtualRows(active?.rows.length ?? 0, LINE_H, 20);
  const additions = diffs.reduce((s, d) => s + d.additions, 0);
  const deletions = diffs.reduce((s, d) => s + d.deletions, 0);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 text-[12px]">
        <span className="text-et-subtle">对比基准</span>
        <select value={baseId} onChange={(e) => setBaseId(Number(e.target.value))} aria-label="对比基准版本" className={cn(selectCls, 'max-w-[220px]')}>
          <option value={0}>空项目</option>
          {ordered
            .filter((v) => v.id !== target.id)
            .map((v) => (
              <option key={v.id} value={v.id}>
                v{v.label} · {v.prompt.slice(0, 16)}
              </option>
            ))}
        </select>
        <span className="text-et-subtle">→ v{target.label}</span>
        {!loading && !result.error && (
          <span className="ml-auto font-mono text-et-subtle">
            {diffs.length} 文件 <span className="text-alex">+{additions}</span> <span className="text-danger">−{deletions}</span>
          </span>
        )}
      </div>

      {loading ? (
        <div className="grid flex-1 place-items-center text-[12.5px] text-et-muted">
          <span className="inline-flex items-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在计算差异…
          </span>
        </div>
      ) : result.error ? (
        <p className="py-8 text-center text-[12.5px] text-danger">加载失败：{result.error}</p>
      ) : diffs.length === 0 ? (
        <p className="py-8 text-center text-[12.5px] text-et-subtle">两个版本的代码完全相同</p>
      ) : (
        <div className="mt-2 flex min-h-0 min-w-0 flex-1 overflow-hidden rounded-md border border-et-line">
          <div className="w-36 shrink-0 overflow-y-auto border-r border-et-line p-1 sm:w-44">
            {diffs.map((d, i) => (
              <button
                key={d.path}
                type="button"
                onClick={() => setFileIdx(i)}
                title={d.path}
                className={cn(
                  'flex w-full items-center gap-1 rounded px-1.5 py-1 text-left font-mono text-[11px]',
                  d === active ? 'bg-brand/15 text-et-fg' : 'text-et-muted hover:bg-et-elev'
                )}
              >
                <span className={cn('shrink-0 text-[10px]', STATUS[d.status].cls)}>{STATUS[d.status].label}</span>
                <span className="min-w-0 flex-1 truncate">{d.path.split('/').pop()}</span>
                <span className="shrink-0 text-[10px]">
                  <span className="text-alex">+{d.additions}</span> <span className="text-danger">−{d.deletions}</span>
                </span>
              </button>
            ))}
          </div>
          {active && (
            <div className="flex min-w-0 flex-1 flex-col">
              <div className="truncate border-b border-et-line px-2 py-1 font-mono text-[11px] text-et-muted">
                {active.path}
                {active.approximate && <span className="ml-2 text-et-subtle">（文件过大，按整体替换展示）</span>}
              </div>
              <div key={`${key}:${active.path}`} ref={rows.ref} onScroll={rows.onScroll} className="min-h-0 min-w-0 flex-1 overflow-auto">
                <div style={{ height: rows.total }} className="relative w-max min-w-full">
                  <div style={{ transform: `translateY(${rows.offset}px)` }}>
                    {active.rows.slice(rows.start, rows.end).map((r, i) => (
                      <div
                        key={rows.start + i}
                        style={{ height: LINE_H }}
                        className={cn(
                          'flex whitespace-pre font-mono text-[11.5px] leading-5',
                          r.type === 'add' && 'bg-alex/10 text-alex',
                          r.type === 'remove' && 'bg-danger/10 text-danger',
                          r.type === 'context' && 'text-et-muted',
                          r.type === 'gap' && 'bg-et-soft text-et-subtle'
                        )}
                      >
                        <span className="w-9 shrink-0 select-none pr-1 text-right text-et-subtle">{r.oldNo ?? ''}</span>
                        <span className="w-9 shrink-0 select-none pr-1 text-right text-et-subtle">{r.newNo ?? ''}</span>
                        <span className="w-4 shrink-0 select-none text-center">
                          {r.type === 'add' ? '+' : r.type === 'remove' ? '−' : ''}
                        </span>
                        <span className="pr-4">{r.text}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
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

/** Version history: every immutable build of this app with filters and version-to-version diffs. */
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
  const ordered = useMemo(() => [...versions].sort((a, b) => b.iteration - a.iteration || b.id - a.id), [versions]);
  const [selected, setSelected] = useState<number | null>(null);
  const [tab, setTab] = useState<'detail' | 'diff'>('detail');
  const [query, setQuery] = useState('');
  const [source, setSource] = useState<SourceFilter>('all');
  const [rating, setRating] = useState<RatingFilter>('all');
  const deferredQuery = useDeferredValue(query.trim());

  useEffect(() => {
    if (open) setSelected(viewingVersionId ?? currentVersionId);
  }, [open, viewingVersionId, currentVersionId]);

  const filtered = useMemo(
    () =>
      ordered.filter(
        (v) =>
          (source === 'all' || (v.source ?? 'ai') === source) &&
          (rating === 'all' || (rating === 'none' ? !v.rating : v.rating === rating)) &&
          (!deferredQuery || fuzzyMatch(`v${v.label} ${v.prompt}`, deferredQuery) !== null)
      ),
    [ordered, source, rating, deferredQuery]
  );
  const filtering = source !== 'all' || rating !== 'all' || query.trim() !== '';
  const list = useVirtualRows(filtered.length, ROW_H);

  const detail = ordered.find((v) => v.id === selected) ?? filtered[0] ?? null;
  const total = ordered.reduce((sum, v) => sum + v.usage.totalTokens, 0);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[88vh] max-w-5xl min-w-0 overflow-hidden">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <History className="h-4 w-4" />
            历史版本记录
          </DialogTitle>
          <DialogDescription>
            共 {ordered.length} 个版本，累计约 {total.toLocaleString()} tokens。可筛选、对比差异、预览或回退任意版本。
          </DialogDescription>
        </DialogHeader>
        {ordered.length === 0 ? (
          <p className="py-8 text-center text-[13px] text-et-subtle">还没有生成任何版本</p>
        ) : (
          <div className="flex h-[66vh] min-h-0 min-w-0 gap-3">
            <div className="flex w-[240px] shrink-0 flex-col lg:w-[300px]">
              <div className="space-y-1.5">
                <label className="flex h-8 items-center gap-1.5 rounded-md border border-et-line px-2 focus-within:border-brand">
                  <Search className="h-3.5 w-3.5 shrink-0 text-et-subtle" />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="搜索版本号或需求…"
                    aria-label="搜索版本"
                    className="min-w-0 flex-1 bg-transparent text-[12.5px] text-et-fg outline-none placeholder:text-et-subtle"
                  />
                </label>
                <div className="flex items-center gap-1.5">
                  <select value={source} onChange={(e) => setSource(e.target.value as SourceFilter)} aria-label="按来源筛选" className={cn(selectCls, 'flex-1')}>
                    <option value="all">全部来源</option>
                    <option value="ai">AI 生成</option>
                    <option value="restore">回退生成</option>
                    <option value="edit">直接编辑</option>
                  </select>
                  <select value={rating} onChange={(e) => setRating(e.target.value as RatingFilter)} aria-label="按评价筛选" className={cn(selectCls, 'flex-1')}>
                    <option value="all">全部评价</option>
                    <option value="up">有帮助</option>
                    <option value="down">没帮助</option>
                    <option value="none">未评价</option>
                  </select>
                </div>
                <div className="flex items-center justify-between px-0.5 text-[11px] text-et-subtle">
                  <span>
                    显示 {filtered.length} / {ordered.length}
                  </span>
                  {filtering && (
                    <button
                      type="button"
                      onClick={() => {
                        setQuery('');
                        setSource('all');
                        setRating('all');
                      }}
                      className="inline-flex items-center gap-0.5 hover:text-et-fg"
                    >
                      <X className="h-3 w-3" />
                      清除筛选
                    </button>
                  )}
                </div>
              </div>
              {filtered.length === 0 ? (
                <p className="py-8 text-center text-[12px] text-et-subtle">没有符合条件的版本</p>
              ) : (
                <div ref={list.ref} onScroll={list.onScroll} className="mt-1 min-h-0 flex-1 overflow-y-auto pr-1">
                  <div style={{ height: list.total }} className="relative">
                    <div style={{ transform: `translateY(${list.offset}px)` }}>
                      {filtered.slice(list.start, list.end).map((v) => {
                        const isCurrent = v.id === currentVersionId;
                        return (
                          <div key={v.id} style={{ height: ROW_H }} className="pb-1">
                            <button
                              type="button"
                              onClick={() => setSelected(v.id)}
                              className={cn(
                                'h-full w-full rounded-lg border px-2.5 py-1.5 text-left transition-colors',
                                v.id === detail?.id ? 'border-brand bg-brand/5' : 'border-et-line hover:bg-et-card'
                              )}
                            >
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono text-[12px] font-semibold text-et-fg">v{v.label}</span>
                                {isCurrent && <span className="rounded-full bg-alex/15 px-1.5 text-[10px] text-alex">当前</span>}
                                {v.id === viewingVersionId && !isCurrent && (
                                  <span className="rounded-full bg-brand/15 px-1.5 text-[10px] text-brand">预览中</span>
                                )}
                                {v.rating === 'up' && <ThumbsUp className="h-3 w-3 text-alex" />}
                                {v.rating === 'down' && <ThumbsDown className="h-3 w-3 text-danger" />}
                                <span className="ml-auto font-mono text-[10.5px] text-et-subtle">{formatDateTime(v.createdAt)}</span>
                              </div>
                              <p className="mt-0.5 truncate text-[12px] text-et-muted">{v.prompt}</p>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {detail && (
              <div className="flex min-w-0 flex-1 flex-col rounded-lg border border-et-line p-3">
                <div className="flex items-center gap-2">
                  <span className="text-[13px] font-semibold text-et-fg">版本 {detail.label}</span>
                  <span className="rounded-full bg-et-elev px-1.5 text-[10px] text-et-muted">
                    {SOURCE_LABEL[detail.source ?? 'ai'] ?? 'AI 生成'}
                  </span>
                  <div className="ml-auto flex rounded-lg bg-et-soft p-0.5 text-[12px]">
                    {(
                      [
                        ['detail', '详情', Info],
                        ['diff', '差异', GitCompare],
                      ] as const
                    ).map(([k, label, Icon]) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setTab(k)}
                        className={cn(
                          'inline-flex items-center gap-1 rounded-md px-2.5 py-1',
                          tab === k ? 'bg-et-elev text-et-fg' : 'text-et-muted hover:text-et-fg'
                        )}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {tab === 'diff' ? (
                  <div className="mt-3 flex min-h-0 flex-1 flex-col">
                    <DiffPanel key={detail.id} target={detail} ordered={ordered} />
                  </div>
                ) : (
                  <div className="min-h-0 flex-1 overflow-y-auto">
                    <p className="mt-2 whitespace-pre-wrap break-words text-[12.5px] leading-5 text-et-muted">{detail.prompt}</p>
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
                          <dt className="text-et-subtle">相对上一版变更</dt>
                          <dd className="font-mono text-et-fg">
                            {detail.changeStats.files} 文件 <span className="text-alex">+{detail.changeStats.additions}</span>{' '}
                            <span className="text-danger">−{detail.changeStats.deletions}</span>
                          </dd>
                        </div>
                      )}
                    </dl>
                  </div>
                )}

                <div className="mt-3 flex gap-2 border-t border-et-line pt-3">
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
