import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage, notifyAppsChanged, studioApi } from '@/lib/etomes/api';
import {
  ALEX_MAX_TOKENS,
  ALEX_MODEL,
  AbortedError,
  BalanceError,
  MIKE_MAX_TOKENS,
  MIKE_MODEL,
  TokenLimitError,
  estimateTokens,
  streamChat,
} from '@/lib/etomes/llm';
import {
  REVIEW_MAX_TOKENS,
  buildAlexBuildMessages,
  buildAlexIterateMessages,
  buildAlexNewMessages,
  buildMikeMessages,
  buildReviewMessages,
  contextBlock,
  fallbackBrief,
} from '@/lib/etomes/prompts';
import { applyTextEdit } from '@/lib/etomes/visualEdit';
import { EXPERTS, SKILLS, presetBlock } from '@/lib/etomes/presets';
import {
  EMPTY_PROJECT,
  type AgentRole,
  type AgentStep,
  type AppRecord,
  type AppVersion,
  type ConfirmResult,
  type ProjectFile,
  type ProjectState,
  type RunRequest,
  type TimelineItem,
  type TokenUsage,
  type VersionMeta,
  type VersionRating,
  type VersionSource,
} from '@/lib/etomes/types';

interface MemoryResponse {
  memory: string;
  recentTurns: number;
  hasSummary: boolean;
  compressed: boolean;
}

type SavedVersion = AppVersion & {
  durationMs: number | null;
  rating: VersionRating;
  source: VersionSource | null;
};

interface SaveResponse {
  app: AppRecord;
  version: SavedVersion;
}

export type TextEditResult = 'saved' | 'fallback' | 'busy' | 'failed';

const uid = () => Math.random().toString(36).slice(2, 10);
const ZERO_USAGE: TokenUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0, estimated: false };

function projectFromVersion(app: AppRecord, version: AppVersion): ProjectState {
  return {
    appId: app.id,
    versionId: version.id,
    iteration: version.iteration,
    label: version.label || String(version.iteration),
    title: app.title,
    brief: version.brief,
    files: version.files,
    changes: version.changes ?? null,
    usage: version.usage && version.usage.totalTokens > 0 ? version.usage : null,
  };
}

function metaFromSaved(version: SavedVersion, usage: TokenUsage): VersionMeta {
  const changes = version.changes;
  return {
    id: version.id,
    iteration: version.iteration,
    label: version.label || String(version.iteration),
    prompt: version.prompt,
    brief: version.brief,
    createdAt: version.createdAt,
    usage,
    changeStats: changes
      ? { files: changes.files.length, additions: changes.additions, deletions: changes.deletions }
      : null,
    durationMs: version.durationMs,
    rating: version.rating,
    source: version.source,
  };
}

/** Rebuild the full conversation from persisted versions so it stays searchable after reload. */
function timelineFromVersions(versions: VersionMeta[]): TimelineItem[] {
  const items: TimelineItem[] = [];
  for (const v of versions) {
    if (v.source === 'restore' || v.source === 'edit') {
      items.push({ kind: 'activity', id: `a-${v.id}`, content: v.prompt });
    } else {
      items.push({ kind: 'user', id: `u-${v.id}`, content: v.prompt, references: [], attachments: [] });
      if (v.iteration === 1 && v.brief) {
        items.push({ kind: 'agent', id: `m-${v.id}`, role: 'mike', content: v.brief, streaming: false, steps: [] });
      }
    }
    items.push({ kind: 'version', id: `v-${v.id}`, meta: v });
  }
  return items;
}

export function usePipeline(onCreated?: (appId: number) => void) {
  const [items, setItems] = useState<TimelineItem[]>([]);
  const [project, setProject] = useState<ProjectState>(EMPTY_PROJECT);
  const [running, setRunning] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const projectRef = useRef(project);
  const runningRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const confirmRef = useRef<((result: ConfirmResult) => void) | null>(null);
  const onCreatedRef = useRef(onCreated);
  onCreatedRef.current = onCreated;
  projectRef.current = project;

  useEffect(() => () => abortRef.current?.abort(), []);

  const push = useCallback((item: TimelineItem) => setItems((prev) => [...prev, item]), []);
  const activity = useCallback((content: string) => push({ kind: 'activity', id: uid(), content }), [push]);

  const patchAgent = useCallback(
    (id: string, fn: (a: Extract<TimelineItem, { kind: 'agent' }>) => Extract<TimelineItem, { kind: 'agent' }>) =>
      setItems((prev) => prev.map((it) => (it.kind === 'agent' && it.id === id ? fn(it) : it))),
    []
  );

  const patchConfirm = useCallback(
    (id: string, data: Partial<Extract<TimelineItem, { kind: 'confirm' }>>) =>
      setItems((prev) => prev.map((it) => (it.kind === 'confirm' && it.id === id ? { ...it, ...data } : it))),
    []
  );

  const patchVersion = useCallback(
    (versionId: number, data: Partial<VersionMeta>) =>
      setItems((prev) =>
        prev.map((it) => (it.kind === 'version' && it.meta.id === versionId ? { ...it, meta: { ...it.meta, ...data } } : it))
      ),
    []
  );

  /** Pause the pipeline until the user confirms or replaces Mike's brief. */
  const waitForConfirm = useCallback(
    (signal: AbortSignal) =>
      new Promise<ConfirmResult>((resolve, reject) => {
        const id = uid();
        push({ kind: 'confirm', id, status: 'pending' });
        const onAbort = () => {
          confirmRef.current = null;
          patchConfirm(id, { status: 'cancelled' });
          reject(new AbortedError());
        };
        signal.addEventListener('abort', onAbort, { once: true });
        confirmRef.current = (result) => {
          signal.removeEventListener('abort', onAbort);
          confirmRef.current = null;
          patchConfirm(id, result.accepted ? { status: 'accepted' } : { status: 'revised', revision: result.revision });
          resolve(result);
        };
      }),
    [patchConfirm, push]
  );

  const respond = useCallback((result: ConfirmResult) => confirmRef.current?.(result), []);

  const addStep = useCallback(
    (id: string, step: Omit<AgentStep, 'id'>) =>
      patchAgent(id, (a) => ({ ...a, steps: [...a.steps, { ...step, id: uid() }] })),
    [patchAgent]
  );

  const startAgent = useCallback(
    (role: AgentRole, firstStep: string) => {
      const id = uid();
      push({
        kind: 'agent',
        id,
        role,
        content: '',
        streaming: true,
        steps: [{ id: uid(), type: 'activity', text: firstStep }],
      });
      let buffer = '';
      let timer: ReturnType<typeof setTimeout> | null = null;
      const flush = () => {
        if (timer) clearTimeout(timer);
        timer = null;
        if (!buffer) return;
        const chunk = buffer;
        buffer = '';
        patchAgent(id, (a) => ({ ...a, content: a.content + chunk }));
      };
      const add = (text: string) => {
        buffer += text;
        if (!timer) timer = setTimeout(flush, 60);
      };
      return { id, add, flush };
    },
    [patchAgent, push]
  );

  const applySaved = useCallback(
    (saved: SaveResponse, usage: TokenUsage) => {
      const { app, version } = saved;
      setProject({ ...projectFromVersion(app, version), usage: usage.totalTokens > 0 ? usage : null });
      push({ kind: 'version', id: `v-${version.id}`, meta: metaFromSaved(version, usage) });
      notifyAppsChanged();
    },
    [push]
  );

  const load = useCallback(async (appId: number) => {
    setLoading(true);
    setLoadError(null);
    try {
      const [app, versions] = await Promise.all([
        studioApi<AppRecord>(`/apps/${appId}`),
        studioApi<VersionMeta[]>(`/apps/${appId}/versions`),
      ]);
      const version = app.latestVersion;
      if (!version) {
        setLoadError('该应用还没有可用版本');
        return;
      }
      setProject(projectFromVersion(app, version));
      setItems(timelineFromVersions(versions));
    } catch (error) {
      const msg = errorMessage(error);
      setLoadError(msg.includes('不存在') ? '该应用不存在或已被删除' : msg);
    } finally {
      setLoading(false);
    }
  }, []);

  /** Persist a full file set directly (restore / visual edit) as a new immutable version. */
  const commitFiles = useCallback(
    async (files: ProjectFile[], prompt: string, source: VersionSource, startedAt: number): Promise<boolean> => {
      const current = projectRef.current;
      if (!current.appId) return false;
      try {
        const saved = await studioApi<SaveResponse>('/versions', 'POST', {
          appId: current.appId,
          prompt,
          files,
          brief: current.brief,
          usage: ZERO_USAGE,
          durationMs: Date.now() - startedAt,
          source,
        });
        activity(prompt);
        applySaved(saved, ZERO_USAGE);
        return true;
      } catch (error) {
        push({ kind: 'error', id: uid(), content: `保存失败：${errorMessage(error)}` });
        return false;
      }
    },
    [activity, applySaved, push]
  );

  const withBusy = useCallback(async <T,>(fn: () => Promise<T>, busy: T): Promise<T> => {
    if (runningRef.current) return busy;
    runningRef.current = true;
    setRunning(true);
    try {
      return await fn();
    } finally {
      runningRef.current = false;
      setRunning(false);
    }
  }, []);

  const restore = useCallback(
    (meta: VersionMeta) =>
      withBusy(async () => {
        const startedAt = Date.now();
        try {
          const version = await studioApi<AppVersion>(`/versions/${meta.id}`);
          return await commitFiles(version.files, `回退到版本 ${meta.label}`, 'restore', startedAt);
        } catch (error) {
          push({ kind: 'error', id: uid(), content: `回退失败：${errorMessage(error)}` });
          return false;
        }
      }, false),
    [commitFiles, push, withBusy]
  );

  const applyEdit = useCallback(
    (oldText: string, newText: string) =>
      withBusy<TextEditResult>(async () => {
        const startedAt = Date.now();
        const files = applyTextEdit(projectRef.current.files, oldText, newText);
        if (!files) return 'fallback';
        const label = (s: string) => (s.length > 24 ? `${s.slice(0, 24)}…` : s);
        const ok = await commitFiles(files, `直接修改文本：「${label(oldText)}」→「${label(newText)}」`, 'edit', startedAt);
        return ok ? 'saved' : 'failed';
      }, 'busy'),
    [commitFiles, withBusy]
  );

  /** Save user-edited files, then let Alex review whether the build is broken. */
  const submitUserFiles = useCallback(
    (files: ProjectFile[]) =>
      withBusy(async () => {
        const startedAt = Date.now();
        const current = projectRef.current;
        const changed = files.filter((f) => current.files.find((o) => o.path === f.path)?.content !== f.content);
        if (!changed.length) return false;
        const label = changed.map((f) => f.path).join('、');

        push({ kind: 'user', id: uid(), content: `我手动修改了代码：${label}`, references: [], attachments: [] });
        activity('正在校验你修改的工程…');
        const ok = await commitFiles(files, `手动修改代码：${label}`, 'edit', startedAt);
        if (!ok) {
          activity('校验未通过，本次修改未保存');
          return false;
        }

        const reviewer = startAgent('alex', `复核 ${changed.length} 个手动修改的文件`);
        try {
          const res = await streamChat({
            model: ALEX_MODEL,
            messages: buildReviewMessages(changed, files),
            maxTokens: REVIEW_MAX_TOKENS,
            agent: 'Alex',
            signal: new AbortController().signal,
            onToken: reviewer.add,
          });
          reviewer.flush();
          patchAgent(reviewer.id, (a) => ({ ...a, content: res.content.trim(), streaming: false }));
          addStep(reviewer.id, {
            type: 'tool',
            text: 'review_user_edit',
            detail: `已复核 ${changed.length} 个文件的构建风险`,
          });
        } catch (error) {
          reviewer.flush();
          patchAgent(reviewer.id, (a) => ({
            ...a,
            streaming: false,
            content: a.content || '复核未完成，请自行确认预览是否正常。',
            steps: [...a.steps, { id: uid(), type: 'warning', text: `复核失败：${errorMessage(error)}` }],
          }));
        }
        return true;
      }, false),
    [activity, addStep, commitFiles, patchAgent, push, startAgent, withBusy]
  );

  const rate = useCallback(
    async (meta: VersionMeta, rating: VersionRating) => {
      const next = meta.rating === rating ? null : rating;
      patchVersion(meta.id, { rating: next });
      try {
        await studioApi(`/versions/${meta.id}/rating`, 'PATCH', { rating: next });
        return true;
      } catch {
        patchVersion(meta.id, { rating: meta.rating });
        return false;
      }
    },
    [patchVersion]
  );

  const run = useCallback(
    async (req: RunRequest) => {
      const prompt = req.prompt.trim();
      if (!prompt || runningRef.current) return;
      runningRef.current = true;
      setRunning(true);
      const startedAt = Date.now();
      const controller = new AbortController();
      abortRef.current = controller;
      const { signal } = controller;

      const current = projectRef.current;
      const isIterate = current.appId !== null;
      const attachments = (req.attachments ?? [])
        .slice(0, 3)
        .map((a) => ({ name: a.name.slice(0, 120), content: a.content.slice(0, 12_000) }));
      const references = isIterate
        ? [...new Set(req.references ?? [])].filter((p) => current.files.some((f) => f.path === p)).slice(0, 8)
        : [];
      const contexts = (req.contexts ?? []).slice(0, 5);
      const aiPrompt = prompt + contextBlock(contexts) + presetBlock(req.expert, req.skills ?? []);
      const buildMode = req.mode === 'build';

      push({
        kind: 'user',
        id: uid(),
        content: prompt,
        references,
        attachments: attachments.map((a) => a.name),
        contexts: contexts.map((c) => c.label),
      });

      let promptChars = 0;
      let completionChars = 0;
      try {
        let brief = current.brief;
        let memory = '';
        let userRevised = false;

        const expertName = EXPERTS.find((e) => e.id === req.expert)?.name;
        const skillNames = SKILLS.filter((s) => (req.skills ?? []).includes(s.id)).map((s) => s.name);
        if (expertName) activity(`已启用专家：${expertName}`);
        if (skillNames.length) activity(`已启用技能：${skillNames.join('、')}`);

        if (!isIterate && buildMode) {
          activity('构建模式：不经过 Mike 拆解，Alex 直接实现需求');
        } else if (!isIterate) {
          activity('Mike 接手需求，开始拆解产品 brief');
          const mike = startAgent('mike', attachments.length ? `阅读需求与 ${attachments.length} 个附件` : '分析用户需求');
          try {
            const res = await streamChat({
              model: MIKE_MODEL,
              messages: buildMikeMessages(aiPrompt, attachments),
              maxTokens: MIKE_MAX_TOKENS,
              agent: 'Mike',
              signal,
              onToken: mike.add,
            });
            mike.flush();
            brief = res.content.trim();
            promptChars += res.promptChars;
            completionChars += res.content.length;
            patchAgent(mike.id, (a) => ({ ...a, content: brief ?? '', streaming: false }));
          } catch (error) {
            mike.flush();
            if (error instanceof AbortedError || error instanceof TokenLimitError || error instanceof BalanceError) {
              patchAgent(mike.id, (a) => ({ ...a, streaming: false, failed: true }));
              throw error;
            }
            brief = fallbackBrief(prompt);
            const fallback = brief;
            patchAgent(mike.id, (a) => ({
              ...a,
              streaming: false,
              content: fallback,
              steps: [...a.steps, { id: uid(), type: 'warning', text: `${errorMessage(error)}，改用简化 brief 继续` }],
            }));
          }
          activity('Mike 已完成需求拆解，等待你确认');
          const decision = await waitForConfirm(signal);
          if (decision.accepted) {
            activity('你已确认拆解结果，交给 Alex 实现');
          } else {
            brief = decision.revision ?? brief;
            userRevised = true;
            activity('已采用你的输入，Alex 将以此为准');
          }
          addStep(mike.id, {
            type: 'tool',
            text: 'delegate_to_alex',
            detail: userRevised ? '将用户确认的需求交给 Alex 实现' : '将产品 brief 交给 Alex 实现',
          });
        } else {
          activity(`开始第 ${current.iteration + 1} 轮迭代`);
          if (references.length) activity(`重点引用文件：${references.join('、')}`);
          if (contexts.length) activity(`附带 ${contexts.length} 条引用上下文`);
          activity('正在整理历史记忆…');
          try {
            const mem = await studioApi<MemoryResponse>('/memory', 'POST', { appId: current.appId });
            memory = mem.memory;
            activity(
              `记忆就绪：近期 ${mem.recentTurns} 轮原文${mem.hasSummary ? ' + 滚动摘要' : ''}${mem.compressed ? '（已压缩更早历史）' : ''}`
            );
          } catch {
            activity('历史记忆加载失败，本轮跳过记忆');
          }
        }
        if (signal.aborted) throw new AbortedError();

        activity(isIterate ? 'Alex 基于最新完整代码修改工程' : 'Alex 开始编写完整工程');
        const alex = startAgent(
          'alex',
          isIterate ? '读取当前完整工程与修改要求' : buildMode ? '直接阅读用户需求' : '阅读 Mike 的产品 brief'
        );
        const messages = isIterate
          ? buildAlexIterateMessages({ prompt: aiPrompt, brief, attachments, memory, references, files: current.files })
          : buildMode
            ? buildAlexBuildMessages(aiPrompt, attachments)
            : buildAlexNewMessages(aiPrompt, brief ?? fallbackBrief(prompt), attachments, userRevised);
        let raw: string;
        try {
          const res = await streamChat({
            model: ALEX_MODEL,
            messages,
            maxTokens: ALEX_MAX_TOKENS,
            agent: 'Alex',
            signal,
            onToken: alex.add,
          });
          alex.flush();
          raw = res.content;
          promptChars += res.promptChars;
          completionChars += res.content.length;
        } catch (error) {
          alex.flush();
          patchAgent(alex.id, (a) => ({ ...a, streaming: false, failed: true }));
          throw error;
        }
        patchAgent(alex.id, (a) => ({ ...a, streaming: false }));
        addStep(alex.id, { type: 'activity', text: '解析 FILE 协议并校验工程' });

        const usage: TokenUsage = {
          promptTokens: estimateTokens(promptChars),
          completionTokens: estimateTokens(completionChars),
          totalTokens: estimateTokens(promptChars) + estimateTokens(completionChars),
          estimated: true,
        };
        const notes = [
          contexts.length ? `[引用] ${contexts.map((c) => c.label).join('、')}` : '',
          attachments.length ? `[附件] ${attachments.map((a) => a.name).join('、')}` : '',
        ].filter(Boolean);
        const promptRecord = [prompt, ...notes].join('\n');

        let saved: SaveResponse;
        try {
          saved = await studioApi<SaveResponse>('/versions', 'POST', {
            appId: current.appId,
            prompt: promptRecord,
            rawOutput: raw,
            brief,
            usage,
            durationMs: Date.now() - startedAt,
            source: 'ai',
          });
        } catch (error) {
          patchAgent(alex.id, (a) => ({ ...a, failed: true }));
          throw new Error(`工程校验未通过，本轮未保存版本：${errorMessage(error)}`);
        }

        const { app, version } = saved;
        addStep(alex.id, { type: 'tool', text: 'write_file', detail: `${version.files.length} 个文件已写入 v${version.label}` });
        addStep(alex.id, { type: 'tool', text: 'render_preview', detail: `构建预览 v${version.label}` });
        applySaved(saved, usage);
        if (!isIterate) onCreatedRef.current?.(app.id);
      } catch (error) {
        if (error instanceof AbortedError || signal.aborted) {
          activity('已停止生成，本轮未保存版本');
        } else {
          push({ kind: 'error', id: uid(), content: errorMessage(error) });
        }
      } finally {
        runningRef.current = false;
        abortRef.current = null;
        setRunning(false);
      }
    },
    [activity, addStep, applySaved, patchAgent, push, startAgent, waitForConfirm]
  );

  const stop = useCallback(() => abortRef.current?.abort(), []);

  const awaitingConfirm = items.some((it) => it.kind === 'confirm' && it.status === 'pending');
  const versions = items.filter((it): it is Extract<TimelineItem, { kind: 'version' }> => it.kind === 'version').map((it) => it.meta);

  return {
    items,
    project,
    versions,
    running,
    loading,
    loadError,
    awaitingConfirm,
    run,
    stop,
    load,
    respond,
    restore,
    applyEdit,
    submitUserFiles,
    rate,
  };
}
