import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Check,
  Code2,
  ExternalLink,
  Eye,
  History,
  Loader2,
  Play,
  RotateCw,
  Share2,
  Sparkles,
  SquareDashedMousePointer,
  Type,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { usePipeline, type LocalBridge } from '@/hooks/usePipeline';
import { ensureAccess, loadDirHandle, readDirectory, saveDirHandle, syncDirectory } from '@/lib/etomes/localDir';
import {
  checkAgent,
  loadAgentConfig,
  readRemote,
  saveAgentConfig,
  writeRemote,
  type AgentConfig,
} from '@/lib/etomes/remoteAgent';
import { copyText } from '@/lib/etomes/clipboard';
import { errorMessage, studioApi } from '@/lib/etomes/api';
import { HERO_EXAMPLES } from '@/lib/etomes/templates';
import type {
  AppVersion,
  ProjectFile,
  PromptContext,
  RunRequest,
  TokenUsage,
  VersionMeta,
  VersionRating,
} from '@/lib/etomes/types';
import { cn } from '@/lib/utils';
import { AgentTheater, type VersionActions } from './AgentTheater';
import { QueuePanel } from './QueuePanel';
import { ModePicker, ModeSection, modeError } from './ModePicker';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { FolderCog } from 'lucide-react';
import { exportZip, writeToDirectory } from '@/lib/etomes/files';
import { DEFAULT_MODE, MODE_LABELS, PERMISSION_LABELS, type ModeConfig } from '@/lib/etomes/types';
import { AppSidebar, Logo } from './AppSidebar';
import { ChatInput } from './ChatInput';
import { CodeView } from './CodeView';
import { PreviewFrame, type EditorEvent, type EditorMode } from './PreviewFrame';
import { VersionHistoryDialog } from './VersionHistoryDialog';
import { ThemeToggle } from './ThemeToggle';

const MAX_HEAL_CHARS = 3000;
const MAX_CONTEXTS = 5;
/** Automatic preview healing is capped so a broken version cannot keep spending tokens. */
const MAX_HEAL_ATTEMPTS = 3;
const CHAT_WIDTH_KEY = 'etomes:chat-width';
const MIN_CHAT_WIDTH = 260;
const MIN_PREVIEW_WIDTH = 420;

const ctxId = () => Math.random().toString(36).slice(2, 10);
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

function formatTokens(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}

function TokenBadge({ usage }: { usage: TokenUsage }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="cursor-default rounded-full border border-et-line px-2 py-0.5 font-mono text-[11px] text-et-muted">
          {usage.estimated ? '≈ ' : ''}
          {formatTokens(usage.totalTokens)} tokens
        </span>
      </TooltipTrigger>
      <TooltipContent className="font-mono text-[11px]">
        输入 {usage.promptTokens.toLocaleString()} · 输出 {usage.completionTokens.toLocaleString()}
        {usage.estimated ? '（估算值）' : '（服务商统计）'}
      </TooltipContent>
    </Tooltip>
  );
}

export function TopBarShell({ children }: { children?: React.ReactNode }) {
  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b border-et-line-soft px-3">
      <div className="md:hidden">
        <Logo />
      </div>
      {children}
      <div className="ml-auto flex items-center gap-1">
        <ThemeToggle />
      </div>
    </header>
  );
}

function EditorToolButton({
  label,
  active,
  disabled,
  onClick,
  children,
}: {
  label: string;
  active: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={onClick}
          disabled={disabled}
          aria-label={label}
          aria-pressed={active}
          className={cn(
            'grid h-7 w-7 place-items-center rounded-md transition-colors disabled:pointer-events-none disabled:opacity-35',
            active ? 'bg-brand text-white' : 'text-et-muted hover:bg-et-elev hover:text-et-fg'
          )}
        >
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

interface Props {
  appId?: number;
  initialPrompt?: string;
}

function agentOf(mode: ModeConfig): AgentConfig | null {
  if (mode.mode !== 'remote' || !mode.agentUrl?.trim() || !mode.agentToken?.trim()) return null;
  return { url: mode.agentUrl, token: mode.agentToken };
}

export function Workspace({ appId, initialPrompt = '' }: Props) {
  const dirRef = useRef<FileSystemDirectoryHandle | null>(null);
  const modeRef = useRef<ModeConfig>(DEFAULT_MODE);
  const localBridge = useMemo<LocalBridge>(
    () => ({
      read: async () => {
        const cfg = agentOf(modeRef.current);
        if (cfg) {
          await checkAgent(cfg, modeRef.current.workdir);
          return readRemote(cfg);
        }
        const handle = dirRef.current;
        if (modeRef.current.mode !== 'local' || !handle) return null;
        if (!(await ensureAccess(handle))) throw new Error('未获得本地目录的读写授权');
        return readDirectory(handle);
      },
      write: async (savedAppId, files, removed) => {
        const mode = modeRef.current;
        const cfg = agentOf(mode);
        if (cfg) {
          const target = `${mode.remoteHost}:${mode.workdir}`;
          if (mode.permission === 'manual' && !window.confirm(`Alex 将把 ${files.length} 个文件写入远程目录 ${target}，是否允许？`)) {
            toast.info('已拒绝写入远程目录，本次改动只保存在平台版本中');
            return;
          }
          const allowDelete =
            !removed.length ||
            mode.permission === 'full' ||
            window.confirm(`本次改动会删除远程文件：\n${removed.join('\n')}\n是否允许删除？`);
          await checkAgent(cfg, mode.workdir);
          const res = await writeRemote(cfg, files, allowDelete ? removed : []);
          saveAgentConfig(savedAppId, cfg);
          toast.success(`已写入远程目录 ${target}：${res.written} 个文件${res.removed ? `，删除 ${res.removed} 个` : ''}`);
          return;
        }
        const handle = dirRef.current ?? mode.dirHandle ?? null;
        if (mode.mode !== 'local' || !handle) return;
        const writeOk =
          mode.permission !== 'manual' ||
          window.confirm(`Alex 将把 ${files.length} 个文件写入本地目录「${handle.name}」，是否允许？`);
        if (!writeOk) {
          toast.info('已拒绝写入本地目录，本次改动只保存在平台版本中');
          return;
        }
        const deleteOk =
          !removed.length ||
          mode.permission === 'full' ||
          window.confirm(`本次改动会删除本地文件：\n${removed.join('\n')}\n是否允许删除？`);
        if (!(await ensureAccess(handle))) throw new Error('未获得本地目录的读写授权');
        const res = await syncDirectory(handle, files, deleteOk ? removed : []);
        dirRef.current = handle;
        await saveDirHandle(savedAppId, handle);
        toast.success(
          `已写入本地目录「${handle.name}」：${res.written} 个文件${res.removed ? `，删除 ${res.removed} 个` : ''}`
        );
      },
    }),
    []
  );
  const {
    items,
    project,
    versions,
    running,
    loading,
    loadError,
    awaitingConfirm,
    run,
    resume,
    stop,
    load,
    respond,
    restore,
    applyEdit,
    submitUserFiles,
    rate,
  } = usePipeline((id) => {
    window.history.replaceState(window.history.state, '', `/studio/${id}`);
  }, localBridge);
  const [tab, setTab] = useState<'preview' | 'code'>('preview');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [titleOverride, setTitleOverride] = useState<{ id: number; title: string } | null>(null);
  const [previewError, setPreviewError] = useState<{ versionId: number; message: string; healing: boolean } | null>(null);
  const [healAttempts, setHealAttempts] = useState(0);
  const [contexts, setContexts] = useState<PromptContext[]>([]);
  const [projectMode, setProjectMode] = useState<ModeConfig>(DEFAULT_MODE);
  const [appMode, setAppMode] = useState<ModeConfig>(DEFAULT_MODE);
  const [modeDialogOpen, setModeDialogOpen] = useState(false);
  const [modeDraft, setModeDraft] = useState<ModeConfig>(DEFAULT_MODE);
  const [switching, setSwitching] = useState(false);
  const [chatWidth, setChatWidth] = useState<number | null>(() => {
    const saved = Number(localStorage.getItem(CHAT_WIDTH_KEY));
    return Number.isFinite(saved) && saved >= MIN_CHAT_WIDTH ? saved : null;
  });
  const splitRef = useRef<HTMLDivElement>(null);
  const [queue, setQueue] = useState<{ id: string; req: RunRequest }[]>([]);
  const [editorMode, setEditorMode] = useState<EditorMode>('off');
  const [viewing, setViewing] = useState<{ meta: VersionMeta; version: AppVersion } | null>(null);
  const [viewLoadingId, setViewLoadingId] = useState<number | null>(null);
  const healedRef = useRef<Set<number>>(new Set());
  const attemptsRef = useRef(0);
  const pendingHealRef = useRef<{ versionId: number; message: string } | null>(null);
  const runningRef = useRef(running);
  runningRef.current = running;
  const healExhausted = healAttempts >= MAX_HEAL_ATTEMPTS;
  modeRef.current = project.appId ? appMode : projectMode;

  useEffect(() => {
    dirRef.current = null;
    if (!project.appId) return;
    let cancelled = false;
    loadDirHandle(project.appId).then((h) => {
      if (!cancelled && h) dirRef.current = h;
    });
    return () => {
      cancelled = true;
    };
  }, [project.appId]);

  useEffect(() => {
    if (appId) load(appId);
  }, [appId, load]);

  /** Keep the top-bar mode badge in sync with the loaded / newly created app. */
  useEffect(() => {
    if (!project.appId) return;
    let cancelled = false;
    studioApi<{ mode?: ModeConfig['mode']; workdir?: string; remoteHost?: string; permission?: ModeConfig['permission'] }>(
      `/apps/${project.appId}`
    )
      .then((app) => {
        if (cancelled) return;
        const agent = loadAgentConfig(project.appId!);
        setAppMode({
          mode: app.mode ?? 'online',
          workdir: app.workdir ?? '',
          remoteHost: app.remoteHost ?? '',
          permission: app.permission ?? 'manual',
          agentUrl: agent?.url,
          agentToken: agent?.token,
        });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [project.appId, project.versionId]);

  /** Drag the divider to resize the chat column; the width is remembered across sessions. */
  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    const container = splitRef.current;
    if (!container) return;
    e.preventDefault();
    const left = container.getBoundingClientRect().left;
    const max = container.clientWidth - MIN_PREVIEW_WIDTH;
    const onMove = (ev: PointerEvent) => {
      const next = Math.round(Math.min(Math.max(ev.clientX - left, MIN_CHAT_WIDTH), Math.max(max, MIN_CHAT_WIDTH)));
      setChatWidth(next);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
    };
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'col-resize';
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  useEffect(() => {
    if (chatWidth) localStorage.setItem(CHAT_WIDTH_KEY, String(chatWidth));
  }, [chatWidth]);

  /** Queue new prompts while a run is in flight, then send them one by one. */
  const submitOrQueue = useCallback(
    (req: RunRequest) => {
      if (runningRef.current) {
        setQueue((prev) => [...prev, { id: ctxId(), req }]);
        toast.success('已加入队列，当前任务完成后自动发送');
        return;
      }
      run(req);
    },
    [run]
  );

  const sendQueued = useCallback(
    (id: string) => {
      const item = queue.find((q) => q.id === id);
      if (!item) return;
      setQueue((prev) => prev.filter((q) => q.id !== id));
      if (runningRef.current) {
        stop();
        setTimeout(() => run(item.req), 120);
      } else {
        run(item.req);
      }
    },
    [queue, run, stop]
  );

  useEffect(() => {
    if (running || !queue.length) return;
    const [next, ...rest] = queue;
    setQueue(rest);
    run(next.req);
  }, [running, queue, run]);

  /** Persist a permission change made from the chat toolbar of an existing project. */
  const updatePermission = (next: ModeConfig) => {
    if (next.permission === appMode.permission) return;
    setAppMode(next);
    studioApi(`/apps/${project.appId}`, 'PATCH', {
      mode: next.mode,
      workdir: next.workdir,
      remoteHost: next.remoteHost,
      permission: next.permission,
    })
      .then(() => toast.success(`操作权限已改为${PERMISSION_LABELS[next.permission]}`))
      .catch((error) => {
        setAppMode(appMode);
        toast.error(errorMessage(error));
      });
  };

  const openModeDialog = () => {
    setModeDraft(appMode.mode === 'online' ? { ...appMode, mode: 'local' } : appMode);
    setModeDialogOpen(true);
  };

  /** Switch the project mode; leaving online mode also exports the code for the target directory. */
  const switchMode = async () => {
    const invalid = modeError(modeDraft);
    if (invalid) {
      toast.error(invalid);
      return;
    }
    setSwitching(true);
    try {
      const res = await studioApi<{ files: ProjectFile[] }>(`/apps/${project.appId}/mode`, 'POST', {
        mode: modeDraft.mode,
        workdir: modeDraft.workdir,
        remoteHost: modeDraft.remoteHost,
        permission: modeDraft.permission,
      });
      setAppMode({ ...modeDraft, dirHandle: null });
      if (agentOf(modeDraft)) saveAgentConfig(project.appId!, agentOf(modeDraft)!);
      setModeDialogOpen(false);
      if (modeDraft.mode === 'local' && modeDraft.dirHandle && res.files.length) {
        try {
          await writeToDirectory(modeDraft.dirHandle, res.files);
          dirRef.current = modeDraft.dirHandle;
          await saveDirHandle(project.appId!, modeDraft.dirHandle);
          toast.success(`已切换为本地模式，${res.files.length} 个文件已写入「${modeDraft.dirHandle.name}」`);
          return;
        } catch (error) {
          toast.error(`写入本地目录失败，改为导出代码包：${errorMessage(error)}`);
        }
      }
      const remoteCfg = agentOf(modeDraft);
      if (remoteCfg && res.files.length) {
        try {
          await checkAgent(remoteCfg, modeDraft.workdir);
          const out = await writeRemote(remoteCfg, res.files);
          saveAgentConfig(project.appId!, remoteCfg);
          toast.success(`已切换为远程模式，${out.written} 个文件已写入 ${modeDraft.remoteHost}:${modeDraft.workdir}`);
          return;
        } catch (error) {
          toast.error(`写入远程目录失败，改为导出代码包：${errorMessage(error)}`);
        }
      }
      if (modeDraft.mode !== 'online' && res.files.length) {
        await exportZip(title || '项目代码', res.files);
        toast.success(`已切换为${MODE_LABELS[modeDraft.mode]}，代码包已导出，请解压到 ${modeDraft.workdir}`);
      } else {
        toast.success(`已切换为${MODE_LABELS[modeDraft.mode]}`);
      }
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSwitching(false);
    }
  };

  useEffect(() => {
    const onRename = (e: Event) => setTitleOverride((e as CustomEvent<{ id: number; title: string }>).detail);
    window.addEventListener('etomes:app-renamed', onRename);
    return () => window.removeEventListener('etomes:app-renamed', onRename);
  }, []);

  const [draftFiles, setDraftFiles] = useState<ProjectFile[] | null>(null);

  // A new latest version always returns the preview to the current version and drops local drafts.
  useEffect(() => {
    setViewing(null);
    setDraftFiles(null);
  }, [project.versionId]);

  const isViewingHistory = viewing !== null && viewing.meta.id !== project.versionId;
  const draftActive = draftFiles !== null && !isViewingHistory;
  const effectiveMode: EditorMode =
    tab === 'preview' && !isViewingHistory && !running && !draftActive ? editorMode : 'off';

  const triggerHeal = useCallback(
    (versionId: number, message: string, manual = false) => {
      if (!manual) {
        if (healedRef.current.has(versionId)) return;
        if (attemptsRef.current >= MAX_HEAL_ATTEMPTS) {
          setPreviewError({ versionId, message, healing: false });
          return;
        }
      }
      healedRef.current.add(versionId);
      if (manual) {
        attemptsRef.current = 0;
        setHealAttempts(0);
      } else {
        attemptsRef.current += 1;
        setHealAttempts(attemptsRef.current);
      }
      setPreviewError({ versionId, message, healing: true });
      run({
        prompt: `预览出现以下错误，请定位原因并修复，然后重新输出完整工程：\n${message.slice(0, MAX_HEAL_CHARS)}`,
      });
    },
    [run]
  );

  const handlePreviewError = useCallback(
    (versionId: number, message: string) => {
      setPreviewError((prev) => (prev?.versionId === versionId ? prev : { versionId, message, healing: false }));
      if (healedRef.current.has(versionId) || versionId !== project.versionId) return;
      if (runningRef.current) {
        pendingHealRef.current = { versionId, message };
        return;
      }
      triggerHeal(versionId, message);
    },
    [project.versionId, triggerHeal]
  );

  /** A clean build ends the healing chain, so the budget is restored for the next real problem. */
  const handlePreviewRendered = useCallback(() => {
    if (attemptsRef.current === 0) return;
    attemptsRef.current = 0;
    setHealAttempts(0);
  }, []);

  useEffect(() => {
    if (running) return;
    const pending = pendingHealRef.current;
    pendingHealRef.current = null;
    if (pending && pending.versionId === project.versionId) triggerHeal(pending.versionId, pending.message);
  }, [running, project.versionId, triggerHeal]);

  const addContext = useCallback((ctx: Omit<PromptContext, 'id'>) => {
    setContexts((prev) => {
      if (prev.some((c) => c.kind === ctx.kind && c.content === ctx.content)) return prev;
      if (prev.length >= MAX_CONTEXTS) {
        toast.warning(`最多引用 ${MAX_CONTEXTS} 条上下文`);
        return prev;
      }
      return [...prev, { ...ctx, id: ctxId() }];
    });
  }, []);

  const handleEditorEvent = useCallback(
    async (event: EditorEvent) => {
      if (event.type === 'element-selected') {
        const label = `<${event.tag}>${event.text ? ` ${clip(event.text, 18)}` : ''}`;
        addContext({
          kind: 'element',
          label,
          content: `选择器：${event.selector}\n可见文本：${event.text || '（无）'}\nHTML 片段：${event.html}`,
        });
        toast.success('已将选中元素加入输入框，描述你想如何修改它');
        return;
      }
      if (event.type === 'text-edit-unsupported') {
        toast.info('请点击只包含文字的元素进行修改；复杂元素可用“选择元素”后描述修改');
        return;
      }
      const result = await applyEdit(event.oldText, event.newText);
      if (result === 'saved') {
        toast.success('文本已修改并保存为新版本');
      } else if (result === 'busy') {
        toast.warning('正在生成中，请稍后再修改');
        setReloadKey((k) => k + 1);
      } else if (result === 'fallback') {
        toast.info('无法直接定位源码，已交给 Alex 修改');
        setEditorMode('off');
        run({ prompt: `把页面中的文本「${event.oldText}」修改为「${event.newText}」，其他内容保持不变。` });
      } else {
        setReloadKey((k) => k + 1);
      }
    },
    [addContext, applyEdit, run]
  );

  const versionActions: VersionActions = {
    latestVersionId: project.versionId,
    viewingVersionId: isViewingHistory ? viewing!.meta.id : project.versionId,
    busy: running,
    onPreview: async (meta: VersionMeta) => {
      setTab('preview');
      if (meta.id === project.versionId) {
        setViewing(null);
        return;
      }
      setViewLoadingId(meta.id);
      try {
        const version = await studioApi<AppVersion>(`/versions/${meta.id}`);
        setViewing({ meta, version });
        setEditorMode('off');
      } catch (error) {
        toast.error('加载版本失败', { description: errorMessage(error) });
      } finally {
        setViewLoadingId(null);
      }
    },
    onRestore: async (meta: VersionMeta) => {
      if (!window.confirm(`确定回退到版本 ${meta.label} 吗？将以该版本内容创建一个新版本，现有版本不会被删除。`)) return;
      const ok = await restore(meta);
      if (ok) toast.success(`已回退到版本 ${meta.label}`);
    },
    onRate: async (meta: VersionMeta, rating: VersionRating) => {
      const ok = await rate(meta, rating);
      if (!ok) toast.error('反馈保存失败');
    },
    onQuote: (meta: VersionMeta) => {
      addContext({
        kind: 'quote',
        label: `版本 ${meta.label}：${clip(meta.prompt.split('\n')[0], 16)}`,
        content: `版本 ${meta.label} 的需求：${meta.prompt}`,
      });
    },
  };

  const publicUrl = project.appId ? `${window.location.origin}/preview/${project.appId}` : '';
  const title = titleOverride && titleOverride.id === project.appId ? titleOverride.title : project.title;

  const share = async () => {
    if (await copyText(publicUrl)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } else {
      window.prompt('复制公开预览链接', publicUrl);
    }
  };

  const started = items.length > 0 || appId !== undefined;
  const shownVersionId = isViewingHistory ? viewing!.version.id : project.versionId;
  const shownFiles = isViewingHistory ? viewing!.version.files : project.files;
  const changes = isViewingHistory ? viewing!.version.changes ?? null : project.changes;
  const visibleError = previewError && previewError.versionId === shownVersionId ? previewError : null;

  return (
    <div className="flex h-screen overflow-hidden bg-et-bg text-et-fg">
      <AppSidebar activeAppId={project.appId} className="hidden md:flex" />
      <main className="flex min-w-0 flex-1 flex-col">
        <TopBarShell>
          {started && (
            <div className="flex min-w-0 items-center gap-2">
              <h1 className="truncate text-[14px] font-medium">{title || (running ? '新应用生成中…' : '新应用')}</h1>
              {project.label && (
                <span className="shrink-0 rounded-full bg-brand/15 px-2 py-0.5 font-mono text-[11px] text-brand">
                  v{project.label}
                </span>
              )}
              {project.usage && <TokenBadge usage={project.usage} />}
            </div>
          )}
          {project.appId && (
            <div className="ml-auto flex items-center gap-1 pr-1">
              <button
                type="button"
                onClick={openModeDialog}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12px] text-et-muted hover:bg-et-elev hover:text-et-fg"
              >
                <FolderCog className="h-3.5 w-3.5" />
                {MODE_LABELS[appMode.mode]}
              </button>
              <button
                type="button"
                onClick={() => setHistoryOpen(true)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12px] text-et-muted hover:bg-et-elev hover:text-et-fg"
              >
                <History className="h-3.5 w-3.5" />
                历史版本
                {versions.length > 0 && <span className="font-mono text-[11px] text-et-subtle">{versions.length}</span>}
              </button>
              <button
                type="button"
                onClick={share}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12px] text-et-muted hover:bg-et-elev hover:text-et-fg"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-alex" /> : <Share2 className="h-3.5 w-3.5" />}
                {copied ? '已复制' : '分享'}
              </button>
              <button
                type="button"
                onClick={() => window.open(publicUrl, '_blank', 'noopener')}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-brand px-3 text-[12px] font-medium text-white hover:opacity-90"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                发布
              </button>
            </div>
          )}
        </TopBarShell>

        <Dialog open={modeDialogOpen} onOpenChange={setModeDialogOpen}>
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle>切换项目模式</DialogTitle>
              <DialogDescription>
                当前为{MODE_LABELS[appMode.mode]}
                {appMode.mode !== 'online' && appMode.workdir ? `（${appMode.workdir}）` : ''}
                。切换到本地或远程模式后，会导出当前版本的完整代码包，解压到目标目录即可继续开发。
              </DialogDescription>
            </DialogHeader>
            <ModePicker value={modeDraft} onChange={setModeDraft} compact />
            <DialogFooter>
              <Button variant="outline" onClick={() => setModeDialogOpen(false)} disabled={switching}>
                取消
              </Button>
              <Button onClick={switchMode} disabled={switching}>
                {switching && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                确认切换
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <VersionHistoryDialog
          open={historyOpen}
          onOpenChange={setHistoryOpen}
          versions={versions}
          currentVersionId={project.versionId}
          viewingVersionId={isViewingHistory ? viewing!.meta.id : project.versionId}
          busy={running}
          onPreview={versionActions.onPreview}
          onRestore={versionActions.onRestore}
        />

        {!started ? (
          <div className="et-hero-glow flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-5 pb-10 pt-[12vh]">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-et-line bg-et-card px-3 py-1 text-[12px] text-et-muted">
              <Sparkles className="h-3.5 w-3.5 text-brand" />
              多智能体协作
            </span>
            <h2 className="mt-6 text-center text-[32px] font-semibold leading-[1.18] tracking-[-0.02em] sm:text-[44px]">
              一个想法<span className="text-et-subtle">成就一个产品的诞生</span>
            </h2>
            <p className="mt-4 max-w-xl text-center text-[14px] leading-6 text-et-muted">
              用一句话描述你的想法。产品经理 Mike 拆解需求，工程师 Alex 编写完整的工程，右侧实时预览，并可以继续迭代。
            </p>
            <div className="mt-8 w-full max-w-[720px]">
              <ModeSection value={projectMode} onChange={setProjectMode} />
              <ChatInput
                variant="hero"
                running={running}
                initialValue={initialPrompt}
                onSubmit={(req) => run({ ...req, projectMode })}
                onStop={stop}
                projectMode={projectMode}
                onProjectModeChange={setProjectMode}
              />
            </div>
            <div className="mt-5 flex max-w-[720px] flex-wrap justify-center gap-2">
              {HERO_EXAMPLES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  disabled={running}
                  onClick={() => run({ prompt: t.prompt, projectMode })}
                  className="inline-flex items-center gap-1.5 rounded-full border border-et-line bg-et-card px-3 py-1.5 text-[12.5px] text-et-muted transition-colors hover:border-et-line-strong hover:text-et-fg disabled:opacity-40"
                >
                  <span>{t.emoji}</span>
                  {t.title}
                </button>
              ))}
              <Link to="/templates" className="inline-flex items-center rounded-full px-3 py-1.5 text-[12.5px] text-brand hover:underline">
                浏览模板库 →
              </Link>
            </div>
          </div>
        ) : loading ? (
          <div className="grid flex-1 place-items-center text-[13px] text-et-muted">
            <span className="inline-flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin" />
              正在加载应用…
            </span>
          </div>
        ) : loadError ? (
          <div className="grid flex-1 place-items-center px-6 text-center">
            <div>
              <p className="text-[15px] font-medium">{loadError}</p>
              <Link to="/" className="mt-3 inline-block text-[13px] text-brand hover:underline">
                返回首页新建应用
              </Link>
            </div>
          </div>
        ) : (
          <div ref={splitRef} className="flex min-h-0 flex-1 flex-col md:flex-row">
            <section
              style={{ width: chatWidth ? `${chatWidth}px` : undefined }}
              className="flex h-[55%] min-h-0 flex-col border-b border-et-line-soft md:h-auto md:w-[320px] md:shrink-0 md:border-b-0 md:border-r lg:w-[340px] xl:w-[380px]"
            >
              <AgentTheater
                items={items}
                onRespond={respond}
                onResume={resume}
                versionActions={versionActions}
                onFollowup={(text) =>
                  addContext({ kind: 'quote', label: `追问：${clip(text, 14)}`, content: text })
                }
              />
              <div className="shrink-0 px-3 pb-3 pt-2">
                <QueuePanel
                  items={queue}
                  onSendNow={sendQueued}
                  onRemove={(id) => setQueue((prev) => prev.filter((q) => q.id !== id))}
                />
                <ChatInput
                  variant="dock"
                  running={running}
                  files={project.files}
                  contexts={contexts}
                  onRemoveContext={(id) => setContexts((prev) => prev.filter((c) => c.id !== id))}
                  onClearContexts={() => setContexts([])}
                  onSubmit={submitOrQueue}
                  onStop={stop}
                  projectMode={appMode}
                  onProjectModeChange={updatePermission}
                />
              </div>
            </section>

            <div
              role="separator"
              aria-orientation="vertical"
              onPointerDown={startResize}
              onDoubleClick={() => setChatWidth(null)}
              title="拖拽调整宽度，双击恢复默认"
              className="group hidden w-1.5 shrink-0 cursor-col-resize items-center justify-center transition-colors hover:bg-brand/30 md:flex"
            >
              <span className="h-10 w-[3px] rounded-full bg-et-line-strong opacity-0 transition-opacity group-hover:opacity-100" />
            </div>

            <section className="flex min-h-0 min-w-0 flex-1 flex-col">
              <div className="flex h-10 shrink-0 items-center gap-2 border-b border-et-line-soft px-3">
                <div className="flex rounded-lg bg-et-soft p-0.5 text-[12px]">
                  {(
                    [
                      ['preview', '预览', Eye],
                      ['code', '代码', Code2],
                    ] as const
                  ).map(([key, label, Icon]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setTab(key)}
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-md px-3 py-1',
                        tab === key ? 'bg-et-elev text-et-fg' : 'text-et-muted hover:text-et-fg'
                      )}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {label}
                    </button>
                  ))}
                </div>
                {tab === 'preview' && shownVersionId && (
                  <>
                    <button type="button" onClick={() => setReloadKey((k) => k + 1)} aria-label="刷新预览" title="刷新预览" className="et-icon-btn">
                      <RotateCw className="h-3.5 w-3.5" />
                    </button>
                    {!isViewingHistory && (
                      <div className="flex items-center gap-0.5 rounded-lg border border-et-line bg-et-card p-0.5">
                        <EditorToolButton
                          label="选择元素"
                          active={effectiveMode === 'select'}
                          disabled={running}
                          onClick={() => setEditorMode((m) => (m === 'select' ? 'off' : 'select'))}
                        >
                          <SquareDashedMousePointer className="h-3.5 w-3.5" />
                        </EditorToolButton>
                        <EditorToolButton
                          label="修改文本"
                          active={effectiveMode === 'text'}
                          disabled={running}
                          onClick={() => setEditorMode((m) => (m === 'text' ? 'off' : 'text'))}
                        >
                          <Type className="h-3.5 w-3.5" />
                        </EditorToolButton>
                      </div>
                    )}
                  </>
                )}
                <div className="ml-auto truncate font-mono text-[11px] text-et-subtle">
                  {awaitingConfirm ? (
                    <span className="text-mike">等待你确认需求拆解</span>
                  ) : running ? (
                    <span className="inline-flex items-center gap-1.5 text-brand">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      生成中
                    </span>
                  ) : changes && changes.files.length > 0 ? (
                    <span>
                      {changes.files.length} 个文件变更 · <span className="text-alex">+{changes.additions}</span>{' '}
                      <span className="text-danger">−{changes.deletions}</span>
                    </span>
                  ) : project.appId ? (
                    `/preview/${project.appId}`
                  ) : null}
                </div>
              </div>

              {isViewingHistory && (
                <div className="flex shrink-0 items-center gap-2 border-b border-brand/30 bg-brand/10 px-3 py-1.5 text-[12px] text-et-fg">
                  <Eye className="h-3.5 w-3.5 text-brand" />
                  正在查看历史版本 {viewing!.meta.label}（只读）
                  <button
                    type="button"
                    onClick={() => setViewing(null)}
                    className="ml-auto inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-brand hover:bg-brand/15"
                  >
                    <X className="h-3 w-3" />
                    返回当前版本
                  </button>
                </div>
              )}

              {draftActive && (
                <div className="flex shrink-0 items-center gap-2 border-b border-mike/30 bg-mike/10 px-3 py-1.5 text-[12px] text-et-fg">
                  <Play className="h-3.5 w-3.5 text-mike" />
                  正在临时预览未提交的修改（仅本地打包，不保存、不消耗 token）
                  <button
                    type="button"
                    onClick={() => setDraftFiles(null)}
                    className="ml-auto inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-mike hover:bg-mike/15"
                  >
                    <X className="h-3 w-3" />
                    退出临时预览
                  </button>
                </div>
              )}

              {effectiveMode !== 'off' && (
                <div className="shrink-0 border-b border-et-line-soft bg-et-soft px-3 py-1.5 text-[12px] text-et-muted">
                  {effectiveMode === 'select'
                    ? '点击预览中的任意元素，将其加入输入框作为修改上下文'
                    : '点击预览中的文字直接编辑，回车保存、Esc 取消；保存后生成新版本'}
                </div>
              )}

              {viewLoadingId !== null && (
                <div className="flex shrink-0 items-center gap-2 border-b border-et-line-soft px-3 py-1.5 text-[12px] text-et-muted">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  正在加载版本…
                </div>
              )}

              {visibleError && (
                <div className="flex shrink-0 items-start gap-2 border-b border-danger/30 bg-danger/10 px-3 py-2 text-[12px] text-danger">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span className="line-clamp-2 flex-1 whitespace-pre-wrap break-all">{visibleError.message}</span>
                  {!isViewingHistory && (
                    <span className="flex shrink-0 items-center gap-2 text-et-muted">
                      {healExhausted ? (
                        <>
                          已自动修复 {MAX_HEAL_ATTEMPTS} 次仍失败，已停止自动修复
                          <button
                            type="button"
                            onClick={() => triggerHeal(visibleError.versionId, visibleError.message, true)}
                            disabled={running}
                            className="inline-flex items-center gap-1 rounded-md border border-et-line px-2 py-0.5 text-[11.5px] text-et-fg hover:bg-et-elev disabled:opacity-40"
                          >
                            <RotateCw className="h-3 w-3" />
                            再试一次
                          </button>
                        </>
                      ) : visibleError.healing ? (
                        `正在自动修复（第 ${Math.max(1, healAttempts)}/${MAX_HEAL_ATTEMPTS} 次）`
                      ) : healedRef.current.has(visibleError.versionId) ? (
                        `已自动请求修复 ${Math.max(1, healAttempts)}/${MAX_HEAL_ATTEMPTS} 次`
                      ) : (
                        `生成结束后将自动修复（最多 ${MAX_HEAL_ATTEMPTS} 次）`
                      )}
                    </span>
                  )}
                </div>
              )}

              <div className="min-h-0 flex-1">
                {shownVersionId ? (
                  <>
                  <div className={cn('h-full', tab !== 'preview' && 'hidden')}>
                    <PreviewFrame
                      versionId={shownVersionId}
                      files={shownFiles}
                      reloadKey={reloadKey}
                      editorMode={effectiveMode}
                      onError={handlePreviewError}
                      onRendered={handlePreviewRendered}
                      onEditorEvent={handleEditorEvent}
                      draftFiles={draftActive ? draftFiles : null}
                    />
                  </div>
                  <div className={cn('h-full', tab !== 'code' && 'hidden')}>
                    <CodeView
                      key={shownVersionId}
                      title={title}
                      files={shownFiles}
                      changes={changes}
                      busy={running}
                      onPreviewDraft={
                        isViewingHistory
                          ? undefined
                          : (next) => {
                              setDraftFiles(next);
                              if (next) {
                                setTab('preview');
                                toast.success('已在本地临时预览你的修改');
                              }
                            }
                      }
                      onSubmitEdits={
                        isViewingHistory
                          ? undefined
                          : async (next) => {
                              if (running) {
                                toast.warning('正在生成中，请稍后再提交');
                                return false;
                              }
                              const ok = await submitUserFiles(next);
                              if (ok) toast.success('已保存为新版本，Alex 正在复核构建');
                              else toast.error('提交未通过校验，请查看对话中的提示');
                              return ok;
                            }
                      }
                    />
                  </div>
                  </>
                ) : (
                  <div className="grid h-full place-items-center px-6 text-center text-[13px] text-et-subtle">
                    {awaitingConfirm
                      ? '请在左侧确认 Mike 的需求拆解，确认后 Alex 开始编码'
                      : running
                        ? 'Agent 正在工作，工程完成后会在这里实时预览…'
                        : '还没有可预览的版本'}
                  </div>
                )}
              </div>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
