import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FileCode2,
  Folder,
  FolderOpen,
  Loader2,
  PackageOpen,
  PanelLeft,
  Pencil,
  Play,
  Replace,
  ReplaceAll,
  Save,
  Search,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { copyText } from '@/lib/etomes/clipboard';
import { downloadFile, exportZip } from '@/lib/etomes/files';
import { highlightLine } from '@/lib/etomes/highlight';
import {
  buildMatcher,
  replaceAllInContent,
  replaceHit,
  searchFiles,
  type SearchHit,
  type SearchOptions,
} from '@/lib/etomes/search';
import type { ChangeSummary, FileChange, ProjectFile } from '@/lib/etomes/types';
import { cn } from '@/lib/utils';

interface TreeNode {
  name: string;
  path: string;
  children?: TreeNode[];
}

function buildTree(files: ProjectFile[]): TreeNode[] {
  const root: TreeNode = { name: '', path: '', children: [] };
  for (const file of files) {
    const parts = file.path.split('/');
    let node = root;
    parts.forEach((part, i) => {
      const path = parts.slice(0, i + 1).join('/');
      const isFile = i === parts.length - 1;
      let child = node.children!.find((c) => c.name === part && !!c.children === !isFile);
      if (!child) {
        child = isFile ? { name: part, path } : { name: part, path, children: [] };
        node.children!.push(child);
      }
      node = child;
    });
  }
  const sort = (nodes: TreeNode[]): TreeNode[] =>
    nodes
      .map((n) => (n.children ? { ...n, children: sort(n.children) } : n))
      .sort((a, b) => (!!b.children === !!a.children ? a.name.localeCompare(b.name) : b.children ? 1 : -1));
  return sort(root.children!);
}

/** Matches the textarea line box (`text-[12.5px] leading-5`), used to scroll a match into view. */
const LINE_HEIGHT = 20;

const STATUS: Record<FileChange['status'], { label: string; cls: string }> = {
  added: { label: '新增', cls: 'text-alex' },
  modified: { label: '修改', cls: 'text-mike' },
  removed: { label: '删除', cls: 'text-danger' },
};

function SearchOption({
  label,
  active,
  onClick,
  children,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      title={label}
      aria-label={label}
      className={cn(
        'inline-flex h-7 items-center rounded-md px-1.5 font-mono text-[11px] transition-colors',
        active ? 'bg-brand/15 text-brand' : 'text-et-subtle hover:bg-et-elev hover:text-et-fg'
      )}
    >
      {children}
    </button>
  );
}

interface Props {
  title: string;
  files: ProjectFile[];
  changes: ChangeSummary | null;
  /** Absent when the shown version is a read-only historical snapshot. */
  onSubmitEdits?: (files: ProjectFile[]) => Promise<boolean>;
  /** Preview unsaved edits locally (no version, no AI); null clears the draft preview. */
  onPreviewDraft?: (files: ProjectFile[] | null) => void;
  busy?: boolean;
}

export function CodeView({ title, files, changes, onSubmitEdits, onPreviewDraft, busy = false }: Props) {
  const [mode, setMode] = useState<'files' | 'changes'>('files');
  const [selected, setSelected] = useState<string>(() =>
    files.some((f) => f.path === 'src/App.tsx') ? 'src/App.tsx' : files[0]?.path ?? ''
  );
  const [closedDirs, setClosedDirs] = useState<Set<string>>(new Set());
  const [showTree, setShowTree] = useState(true);
  const [copied, setCopied] = useState(false);
  const [selectedChange, setSelectedChange] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [replacement, setReplacement] = useState('');
  const [scopeAll, setScopeAll] = useState(false);
  const [options, setOptions] = useState<SearchOptions>({ caseSensitive: false, regex: false, wholeWord: false });
  const [hitIndex, setHitIndex] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const tree = useMemo(() => buildTree(files), [files]);
  const file = files.find((f) => f.path === selected) ?? files[0];
  const draft = file ? drafts[file.path] : undefined;
  const shownContent = draft ?? file?.content ?? '';
  const lines = useMemo(() => shownContent.split('\n'), [shownContent]);
  const dirtyPaths = useMemo(
    () => Object.keys(drafts).filter((p) => drafts[p] !== files.find((f) => f.path === p)?.content),
    [drafts, files]
  );

  const editable = Boolean(onSubmitEdits);

  const setDraft = (path: string, content: string) => setDrafts((prev) => ({ ...prev, [path]: content }));

  const mergedFiles = () => files.map((f) => (drafts[f.path] !== undefined ? { ...f, content: drafts[f.path] } : f));

  /** Search always runs against the current content, so drafts are included. */
  const current = useMemo(mergedFiles, [files, drafts]);
  const patternValid = query === '' || buildMatcher(query, options) !== null;
  const hits = useMemo(() => {
    if (!query || !patternValid) return [];
    const scope = scopeAll ? current : current.filter((f) => f.path === file?.path);
    return searchFiles(scope, query, options);
  }, [current, query, options, scopeAll, file?.path, patternValid]);
  const activeHit: SearchHit | undefined = hits[Math.min(hitIndex, hits.length - 1)];

  /** Lines of the shown file that contain a match, so the read-only view can mark them. */
  const matchedLines = useMemo(() => {
    const set = new Set<number>();
    for (const hit of hits) if (hit.path === file?.path) set.add(hit.line);
    return set;
  }, [hits, file?.path]);
  const activeLine = activeHit && activeHit.path === file?.path ? activeHit.line : -1;

  useEffect(() => setHitIndex(0), [query, scopeAll, options, file?.path]);

  /** Reveal the active match: switch file if needed, then scroll and select it in the current view. */
  useEffect(() => {
    if (!searchOpen || !activeHit) return;
    if (activeHit.path !== file?.path) {
      setSelected(activeHit.path);
      return;
    }
    if (!editing) {
      const container = scrollRef.current;
      const row = container?.querySelector<HTMLElement>(`[data-line="${activeHit.line}"]`);
      if (container && row) {
        const cRect = container.getBoundingClientRect();
        const rRect = row.getBoundingClientRect();
        container.scrollTop += rRect.top - cRect.top - container.clientHeight / 2 + rRect.height / 2;
      }
      return;
    }
    const el = textareaRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(activeHit.start, activeHit.end);
    // The textarea uses a fixed 20px line box, so scrolling by line keeps the match centred.
    const targetTop = activeHit.line * LINE_HEIGHT;
    el.scrollTop = Math.max(0, targetTop - el.clientHeight / 2 + LINE_HEIGHT / 2);
  }, [searchOpen, activeHit, file?.path, editing]);

  const moveHit = (delta: number) => {
    if (!hits.length) return;
    setHitIndex((i) => (i + delta + hits.length) % hits.length);
  };

  const replaceCurrent = () => {
    if (!activeHit) return;
    const target = current.find((f) => f.path === activeHit.path);
    if (!target) return;
    setDraft(activeHit.path, replaceHit(target.content, activeHit, replacement, options));
    setEditing(true);
    setHitIndex((i) => (hits.length > 1 ? i % (hits.length - 1) : 0));
  };

  const replaceAll = () => {
    if (!hits.length) return;
    const paths = scopeAll ? Array.from(new Set(hits.map((h) => h.path))) : file ? [file.path] : [];
    let total = 0;
    const next: Record<string, string> = {};
    for (const path of paths) {
      const target = current.find((f) => f.path === path);
      if (!target) continue;
      const result = replaceAllInContent(target.content, query, replacement, options);
      if (result.count > 0) {
        next[path] = result.content;
        total += result.count;
      }
    }
    if (!total) return;
    setDrafts((prev) => ({ ...prev, ...next }));
    setEditing(true);
    setHitIndex(0);
    toast.success(`已替换 ${total} 处`, { description: `涉及 ${Object.keys(next).length} 个文件，提交后才会保存` });
  };

  const closeSearch = () => {
    setSearchOpen(false);
    setQuery('');
  };

  const discardEdits = () => {
    setDrafts({});
    setEditing(false);
    onPreviewDraft?.(null);
  };

  const submitEdits = async () => {
    if (!onSubmitEdits || !dirtyPaths.length) return;
    setSubmitting(true);
    try {
      if (await onSubmitEdits(mergedFiles())) discardEdits();
    } finally {
      setSubmitting(false);
    }
  };

  const copy = async () => {
    if (!file) return;
    if (await copyText(shownContent)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } else {
      toast.error('复制失败，请手动选择文本复制');
    }
  };

  const renderNode = (node: TreeNode, depth: number): React.ReactNode => {
    if (node.children) {
      const open = !closedDirs.has(node.path);
      return (
        <div key={node.path}>
          <button
            type="button"
            onClick={() =>
              setClosedDirs((prev) => {
                const next = new Set(prev);
                if (open) next.add(node.path);
                else next.delete(node.path);
                return next;
              })
            }
            className="flex w-full items-center gap-1 rounded px-1.5 py-1 text-left text-[12px] text-et-muted hover:bg-et-elev"
            style={{ paddingLeft: 6 + depth * 12 }}
          >
            {open ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
            {open ? <FolderOpen className="h-3.5 w-3.5" /> : <Folder className="h-3.5 w-3.5" />}
            {node.name}
          </button>
          {open && node.children.map((c) => renderNode(c, depth + 1))}
        </div>
      );
    }
    return (
      <button
        key={node.path}
        type="button"
        onClick={() => setSelected(node.path)}
        className={cn(
          'flex w-full items-center gap-1.5 truncate rounded px-1.5 py-1 text-left font-mono text-[12px]',
          node.path === file?.path ? 'bg-brand/15 text-et-fg' : 'text-et-muted hover:bg-et-elev'
        )}
        style={{ paddingLeft: 20 + depth * 12 }}
      >
        <FileCode2 className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate">{node.name}</span>
      </button>
    );
  };

  const changeList = changes?.files ?? [];
  const activeChange = changeList[Math.min(selectedChange, changeList.length - 1)];

  return (
    <div className="flex h-full min-h-0 flex-col bg-et-bg">
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-et-line-soft px-2">
        <button type="button" onClick={() => setShowTree((v) => !v)} aria-label="切换文件树" title="切换文件树" className="et-icon-btn">
          <PanelLeft className="h-4 w-4" />
        </button>
        <div className="flex rounded-lg bg-et-soft p-0.5 text-[12px]">
          {(['files', 'changes'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={cn('rounded-md px-2.5 py-1', mode === m ? 'bg-et-elev text-et-fg' : 'text-et-muted hover:text-et-fg')}
            >
              {m === 'files' ? '文件' : `变更${changeList.length ? ` ${changeList.length}` : ''}`}
            </button>
          ))}
        </div>
        <div className="flex-1" />
        {mode === 'files' && file && (
          <>
            <span className="hidden font-mono text-[11px] text-et-subtle sm:inline">
              {lines.length} 行 · {shownContent.length.toLocaleString()} 字符
            </span>
            <button type="button" onClick={copy} aria-label="复制当前文件" title="复制当前文件" className="et-icon-btn">
              {copied ? <Check className="h-4 w-4 text-alex" /> : <Copy className="h-4 w-4" />}
            </button>
            <button type="button" onClick={() => downloadFile(file)} aria-label="下载当前文件" title="下载当前文件" className="et-icon-btn">
              <Download className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => (searchOpen ? closeSearch() : setSearchOpen(true))}
              aria-label="搜索与替换"
              aria-pressed={searchOpen}
              title="搜索与替换"
              className={cn('et-icon-btn', searchOpen && 'bg-brand/15 text-brand')}
            >
              <Search className="h-4 w-4" />
            </button>
          </>
        )}
        {mode === 'files' && editable && (
          <>
            {dirtyPaths.length > 0 && (
              <span className="hidden rounded-full bg-mike/15 px-2 text-[11px] text-mike sm:inline">
                {dirtyPaths.length} 个文件已修改
              </span>
            )}
            {editing ? (
              <>
                <button
                  type="button"
                  onClick={discardEdits}
                  disabled={submitting}
                  className="ml-1 inline-flex h-8 items-center gap-1.5 rounded-lg border border-et-line px-2.5 text-[12px] text-et-muted hover:text-et-fg disabled:opacity-50"
                >
                  <X className="h-3.5 w-3.5" />
                  放弃修改
                </button>
                {onPreviewDraft && (
                  <button
                    type="button"
                    onClick={() => onPreviewDraft(mergedFiles())}
                    disabled={submitting || dirtyPaths.length === 0}
                    title="仅在本地临时打包预览，不保存版本、不调用 AI、不消耗 token"
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-brand/50 px-2.5 text-[12px] text-brand hover:bg-brand/10 disabled:opacity-40"
                  >
                    <Play className="h-3.5 w-3.5" />
                    临时预览
                  </button>
                )}
                <button
                  type="button"
                  onClick={submitEdits}
                  disabled={submitting || busy || dirtyPaths.length === 0}
                  title="提交后由 Alex 校验构建是否有误"
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-brand px-2.5 text-[12px] font-medium text-white hover:opacity-90 disabled:opacity-40"
                >
                  {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                  提交修改
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setEditing(true)}
                className="ml-1 inline-flex h-8 items-center gap-1.5 rounded-lg border border-et-line px-2.5 text-[12px] text-et-fg hover:bg-et-elev"
              >
                <Pencil className="h-3.5 w-3.5" />
                编辑代码
              </button>
            )}
          </>
        )}
        <button
          type="button"
          onClick={() => exportZip(title, files).catch(() => toast.error('导出失败'))}
          className="ml-1 inline-flex h-8 items-center gap-1.5 rounded-lg border border-et-line px-2.5 text-[12px] text-et-fg hover:bg-et-elev"
        >
          <PackageOpen className="h-3.5 w-3.5" />
          导出 ZIP
        </button>
      </div>

      {searchOpen && mode === 'files' && (
        <div className="shrink-0 border-b border-et-line-soft bg-et-soft px-2 py-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <label className="flex h-7 min-w-[180px] flex-1 items-center gap-1.5 rounded-md border border-et-line bg-et-card px-2 focus-within:border-brand">
              <Search className="h-3.5 w-3.5 shrink-0 text-et-subtle" />
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    moveHit(e.shiftKey ? -1 : 1);
                  } else if (e.key === 'Escape') {
                    closeSearch();
                  }
                }}
                placeholder="搜索当前文件…"
                aria-label="搜索内容"
                className="min-w-0 flex-1 bg-transparent font-mono text-[12px] text-et-fg outline-none placeholder:text-et-subtle"
              />
              {query && (
                <span
                  className={cn(
                    'shrink-0 font-mono text-[11px]',
                    !patternValid ? 'text-danger' : hits.length ? 'text-et-subtle' : 'text-mike'
                  )}
                >
                  {!patternValid ? '表达式无效' : hits.length ? `${Math.min(hitIndex + 1, hits.length)}/${hits.length}` : '无匹配'}
                </span>
              )}
            </label>
            <div className="flex items-center gap-0.5">
              <SearchOption
                label="区分大小写"
                active={!!options.caseSensitive}
                onClick={() => setOptions((o) => ({ ...o, caseSensitive: !o.caseSensitive }))}
              >
                Aa
              </SearchOption>
              <SearchOption
                label="全词匹配"
                active={!!options.wholeWord}
                onClick={() => setOptions((o) => ({ ...o, wholeWord: !o.wholeWord }))}
              >
                ab
              </SearchOption>
              <SearchOption
                label="正则表达式"
                active={!!options.regex}
                onClick={() => setOptions((o) => ({ ...o, regex: !o.regex }))}
              >
                .*
              </SearchOption>
              <SearchOption label="搜索全部文件" active={scopeAll} onClick={() => setScopeAll((v) => !v)}>
                全部文件
              </SearchOption>
            </div>
            <button type="button" onClick={() => moveHit(-1)} disabled={!hits.length} aria-label="上一个匹配" title="上一个匹配" className="et-icon-btn h-7 w-7">
              <ArrowUp className="h-3.5 w-3.5" />
            </button>
            <button type="button" onClick={() => moveHit(1)} disabled={!hits.length} aria-label="下一个匹配" title="下一个匹配" className="et-icon-btn h-7 w-7">
              <ArrowDown className="h-3.5 w-3.5" />
            </button>
            <button type="button" onClick={closeSearch} aria-label="关闭搜索" title="关闭搜索" className="et-icon-btn h-7 w-7">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {editable && (
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <label className="flex h-7 min-w-[180px] flex-1 items-center gap-1.5 rounded-md border border-et-line bg-et-card px-2 focus-within:border-brand">
                <Replace className="h-3.5 w-3.5 shrink-0 text-et-subtle" />
                <input
                  value={replacement}
                  onChange={(e) => setReplacement(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      replaceCurrent();
                    } else if (e.key === 'Escape') {
                      closeSearch();
                    }
                  }}
                  placeholder={options.regex ? '替换为（支持 $1 分组）' : '替换为…'}
                  aria-label="替换内容"
                  className="min-w-0 flex-1 bg-transparent font-mono text-[12px] text-et-fg outline-none placeholder:text-et-subtle"
                />
              </label>
              <button
                type="button"
                onClick={replaceCurrent}
                disabled={!activeHit}
                title="替换当前匹配"
                className="inline-flex h-7 items-center gap-1 rounded-md border border-et-line bg-et-card px-2 text-[12px] text-et-fg hover:bg-et-elev disabled:opacity-40"
              >
                <Replace className="h-3.5 w-3.5" />
                替换
              </button>
              <button
                type="button"
                onClick={replaceAll}
                disabled={!hits.length}
                title={scopeAll ? '替换全部文件中的匹配' : '替换当前文件中的匹配'}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-brand/50 bg-et-card px-2 text-[12px] text-brand hover:bg-brand/10 disabled:opacity-40"
              >
                <ReplaceAll className="h-3.5 w-3.5" />
                全部替换{hits.length ? `（${hits.length}）` : ''}
              </button>
              <span className="text-[11px] text-et-subtle">替换只改本地草稿，提交修改后才会保存</span>
            </div>
          )}

          {scopeAll && query && patternValid && (
            <div className="mt-1.5 max-h-32 overflow-y-auto rounded-md border border-et-line bg-et-card">
              {hits.length === 0 ? (
                <p className="px-2 py-1.5 text-[11.5px] text-et-subtle">没有匹配结果</p>
              ) : (
                Array.from(new Set(hits.map((h) => h.path))).map((path) => {
                  const fileHits = hits.filter((h) => h.path === path);
                  return (
                    <div key={path} className="border-b border-et-line-soft px-2 py-1 last:border-b-0">
                      <button
                        type="button"
                        onClick={() => {
                          setSelected(path);
                          setHitIndex(hits.findIndex((h) => h.path === path));
                        }}
                        className="flex w-full items-center gap-1.5 font-mono text-[11.5px] text-et-muted hover:text-et-fg"
                      >
                        <FileCode2 className="h-3 w-3 shrink-0" />
                        <span className="min-w-0 flex-1 truncate text-left">{path}</span>
                        <span className="shrink-0 text-et-subtle">{fileHits.length}</span>
                      </button>
                      <ul className="mt-0.5 space-y-0.5">
                        {fileHits.slice(0, 3).map((h) => (
                          <li key={`${h.path}:${h.start}`}>
                            <button
                              type="button"
                              onClick={() => {
                                setSelected(path);
                                setHitIndex(hits.indexOf(h));
                              }}
                              className="flex w-full gap-2 rounded px-1 text-left font-mono text-[11px] text-et-subtle hover:bg-et-elev hover:text-et-fg"
                            >
                              <span className="w-8 shrink-0 text-right">{h.line + 1}</span>
                              <span className="min-w-0 flex-1 truncate">{h.lineText.trim()}</span>
                            </button>
                          </li>
                        ))}
                        {fileHits.length > 3 && (
                          <li className="px-1 text-[11px] text-et-subtle">还有 {fileHits.length - 3} 处…</li>
                        )}
                      </ul>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {showTree && (
          <div className="hidden w-52 shrink-0 overflow-y-auto border-r border-et-line-soft p-1.5 sm:block">
            {mode === 'files'
              ? tree.map((n) => renderNode(n, 0))
              : changeList.map((c, i) => (
                  <button
                    key={c.path}
                    type="button"
                    onClick={() => setSelectedChange(i)}
                    className={cn(
                      'flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left font-mono text-[11.5px]',
                      c === activeChange ? 'bg-brand/15 text-et-fg' : 'text-et-muted hover:bg-et-elev'
                    )}
                  >
                    <span className={cn('shrink-0 text-[10px]', STATUS[c.status].cls)}>{STATUS[c.status].label}</span>
                    <span className="min-w-0 flex-1 truncate">{c.path}</span>
                    <span className="shrink-0 text-[10px]">
                      <span className="text-alex">+{c.additions}</span> <span className="text-danger">−{c.deletions}</span>
                    </span>
                  </button>
                ))}
          </div>
        )}

        <div ref={scrollRef} className="h-full min-w-0 flex-1 overflow-auto">
          {mode === 'files' ? (
            file ? (
              editing ? (
                <div className="flex h-full min-h-0 flex-col">
                  <div className="flex items-center gap-2 border-b border-et-line-soft px-3 py-1.5 font-mono text-[11.5px] text-et-muted">
                    <span className="truncate">{file.path}</span>
                    {draft !== undefined && draft !== file.content && (
                      <span className="shrink-0 rounded bg-mike/15 px-1.5 text-[10px] text-mike">已修改</span>
                    )}
                    <span className="ml-auto shrink-0 text-et-subtle">保存后由 Alex 校验构建</span>
                  </div>
                  <textarea
                    ref={textareaRef}
                    value={shownContent}
                    onChange={(e) => setDraft(file.path, e.target.value)}
                    spellCheck={false}
                    aria-label={`编辑 ${file.path}`}
                    className="min-h-0 flex-1 resize-none bg-transparent px-3 py-2 font-mono text-[12.5px] leading-5 text-et-fg outline-none"
                  />
                </div>
              ) : (
              <table className="w-full border-collapse font-mono text-[12.5px] leading-5">
                <tbody>
                  {lines.map((line, i) => (
                    <tr
                      key={i}
                      data-line={i}
                      className={cn(
                        i === activeLine && 'bg-brand/25',
                        i !== activeLine && matchedLines.has(i) && 'bg-brand/10'
                      )}
                    >
                      <td className="w-10 select-none pr-3 text-right align-top text-et-subtle">{i + 1}</td>
                      <td className="whitespace-pre pr-6 text-et-fg">
                        {highlightLine(line).map((t, j) => (
                          <span key={j} className={t.cls}>
                            {t.text}
                          </span>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              )
            ) : (
              <p className="p-6 text-[13px] text-et-subtle">暂无文件</p>
            )
          ) : !changes ? (
            <p className="p-6 text-[13px] text-et-subtle">该版本没有变更记录</p>
          ) : changeList.length === 0 ? (
            <p className="p-6 text-[13px] text-et-subtle">本轮没有文件发生变化</p>
          ) : (
            <div>
              <div className="sticky top-0 flex items-center gap-2 border-b border-et-line-soft bg-et-bg/95 px-3 py-2 text-[12px] backdrop-blur sm:hidden">
                <select
                  value={selectedChange}
                  onChange={(e) => setSelectedChange(Number(e.target.value))}
                  aria-label="选择变更文件"
                  className="min-w-0 flex-1 rounded-md border border-et-line bg-et-card px-2 py-1 font-mono text-et-fg"
                >
                  {changeList.map((c, i) => (
                    <option key={c.path} value={i}>
                      {STATUS[c.status].label} {c.path}
                    </option>
                  ))}
                </select>
              </div>
              {activeChange && (
                <>
                  <div className="flex items-center gap-2 border-b border-et-line-soft px-3 py-2 font-mono text-[12px]">
                    <span className={STATUS[activeChange.status].cls}>{STATUS[activeChange.status].label}</span>
                    <span className="text-et-fg">{activeChange.path}</span>
                    <span className="text-alex">+{activeChange.additions}</span>
                    <span className="text-danger">−{activeChange.deletions}</span>
                  </div>
                  <div className="font-mono text-[12.5px] leading-5">
                    {activeChange.lines.map((l, i) => (
                      <div
                        key={i}
                        className={cn(
                          'whitespace-pre px-3',
                          l.type === 'add' && 'bg-alex/10 text-alex',
                          l.type === 'remove' && 'bg-danger/10 text-danger',
                          l.type === 'context' && 'text-et-muted'
                        )}
                      >
                        <span className="mr-3 inline-block w-3 select-none">{l.type === 'add' ? '+' : l.type === 'remove' ? '−' : ' '}</span>
                        {l.content}
                      </div>
                    ))}
                    {activeChange.truncated && (
                      <p className="px-3 py-2 text-[12px] text-et-subtle">差异过长，仅显示前 300 行</p>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
