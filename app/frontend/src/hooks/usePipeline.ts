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
  type ChatMsg,
} from '@/lib/etomes/llm';
import { extractFiles, lastStep, parsePlan, parseSummary, parseThinking } from '@/lib/etomes/plan';
import { runTests } from '@/lib/etomes/preview';
import {
  REVIEW_MAX_TOKENS,
  buildAlexFixTestsMessages,
  buildAlexResumeMessages,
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
  type TestResult,
  type TimelineItem,
  type ModeConfig,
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
  report?: VersionMeta['report'];
};

interface SaveResponse {
  app: AppRecord;
  version: SavedVersion;
}

export type TextEditResult = 'saved' | 'fallback' | 'busy' | 'failed';

interface AlexJob {
  messages: ChatMsg[];
  appId: number | null;
  brief: string | null;
  promptRecord: string;
  startedAt: number;
  promptChars: number;
  completionChars: number;
  projectMode?: ModeConfig;
}

const MAX_TEST_FIXES = 3;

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
    report: version.report ?? null,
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
      if (v.report) {
        items.push({
          kind: 'agent',
          id: `r-${v.id}`,
          role: 'alex',
          content: '',
          streaming: false,
          steps: [],
          thinking: v.report.thinking,
          plan: v.report.plan.map((p, i) => ({ index: i + 1, title: p.title, done: p.done })),
          summary: v.report.summary,
          tests: v.report.tests,
        });
      }
    }
    items.push({ kind: 'version', id: `v-${v.id}`, meta: v });
  }
  return items;
}

/** Optional bridge to a real code directory (local mode): read before iterating, write after saving. */
export interface LocalBridge {
  read: () => Promise<ProjectFile[] | null>;
  write: (appId: number, files: ProjectFile[], removed: string[]) => Promise<void>;
}

export function usePipeline(onCreated?: (appId: number) => void, local?: LocalBridge) {
  const localRef = useRef(local);
  localRef.current = local;
  const [items, setItems] = useState<TimelineItem[]>([]);
  const [project, setProject] = useState<ProjectState>(EMPTY_PROJECT);
  const [running, setRunning] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const projectRef = useRef(project);
  const runningRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const confirmRef = useRef<((result: ConfirmResult) => void) | null>(null);
  const resumeRef = useRef(new Map<string, { job: AlexJob; completePrefix: string }>());
  const pausedRef = useRef(false);
  const itemsRef = useRef<TimelineItem[]>([]);
  itemsRef.current = items;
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

  /**
   * Stream Alex's output, then run the generated tests (auto-fixing up to MAX_TEST_FIXES times)
   * and save the version together with its report. On abort, keep a resumable checkpoint.
   */
  const executeAlex = useCallback(
    async (job: AlexJob, alexId: string, prefix: string, streamMessages: ChatMsg[], signal: AbortSignal) => {
      let partial = '';
      patchAgent(alexId, (a) => ({ ...a, content: prefix, streaming: true, failed: false, paused: undefined }));
      const flushTimer = { t: null as ReturnType<typeof setTimeout> | null };
      const flush = () => {
        flushTimer.t = null;
        const text = prefix + partial;
        patchAgent(alexId, (a) => ({ ...a, content: text }));
      };
      let raw: string;
      try {
        const res = await streamChat({
          model: ALEX_MODEL,
          messages: streamMessages,
          maxTokens: ALEX_MAX_TOKENS,
          agent: 'Alex',
          signal,
          onToken: (t) => {
            partial += t;
            if (!flushTimer.t) flushTimer.t = setTimeout(flush, 60);
          },
        });
        if (flushTimer.t) clearTimeout(flushTimer.t);
        raw = prefix + res.content;
        job.promptChars += res.promptChars;
        job.completionChars += res.content.length;
      } catch (error) {
        if (flushTimer.t) clearTimeout(flushTimer.t);
        const text = prefix + partial;
        if (error instanceof AbortedError || signal.aborted) {
          const { completePrefix } = extractFiles(text);
          const step = Math.max(1, lastStep(text));
          const resumeId = uid();
          resumeRef.current.set(resumeId, { job, completePrefix: completePrefix || text.slice(0, text.search(/^FILE:/m) >>> 0) });
          pausedRef.current = true;
          patchAgent(alexId, (a) => ({ ...a, content: text, streaming: false, paused: { resumeId, step } }));
        } else {
          patchAgent(alexId, (a) => ({ ...a, content: text, streaming: false, failed: true }));
        }
        throw error;
      }
      patchAgent(alexId, (a) => ({ ...a, content: raw, streaming: false }));
      addStep(alexId, { type: 'activity', text: '解析 FILE 协议并校验工程' });

      let { files } = extractFiles(raw);
      let reportRaw = raw;
      let tests: TestResult[] = [];
      for (let attempt = 0; ; attempt++) {
        patchAgent(alexId, (a) => ({ ...a, testing: true }));
        try {
          tests = await runTests(files);
        } catch (error) {
          tests = [{ name: '测试运行', passed: false, message: errorMessage(error) }];
        }
        if (!tests.length) tests = [{ name: '测试文件检查', passed: false, message: '缺少 tests/*.test.ts 测试文件' }];
        const failures = tests.filter((t) => !t.passed);
        patchAgent(alexId, (a) => ({ ...a, testing: false, tests }));
        addStep(alexId, {
          type: failures.length ? 'warning' : 'tool',
          text: failures.length ? `测试未通过：${failures.length}/${tests.length} 条失败` : 'run_tests',
          detail: failures.length ? undefined : `${tests.length} 条测试全部通过`,
        });
        if (!failures.length) break;
        if (attempt >= MAX_TEST_FIXES) {
          throw new Error(`自动修复 ${MAX_TEST_FIXES} 次后测试仍未通过，本轮未保存版本。失败用例：${failures.map((f) => f.name).join('、')}`);
        }
        if (signal.aborted) throw new AbortedError();
        addStep(alexId, { type: 'activity', text: `第 ${attempt + 1} 次自动修复测试失败` });
        const res = await streamChat({
          model: ALEX_MODEL,
          messages: buildAlexFixTestsMessages(files, failures),
          maxTokens: ALEX_MAX_TOKENS,
          agent: 'Alex',
          signal,
          onToken: () => undefined,
        });
        job.promptChars += res.promptChars;
        job.completionChars += res.content.length;
        const fixed = extractFiles(res.content).files;
        if (fixed.length) {
          const map = new Map(files.map((f) => [f.path, f]));
          fixed.forEach((f) => map.set(f.path, f));
          files = [...map.values()];
        }
        if (parseSummary(res.content)) reportRaw = res.content;
      }

      const usage: TokenUsage = {
        promptTokens: estimateTokens(job.promptChars),
        completionTokens: estimateTokens(job.completionChars),
        totalTokens: estimateTokens(job.promptChars) + estimateTokens(job.completionChars),
        estimated: true,
      };
      const report = {
        thinking: parseThinking(raw),
        plan: parsePlan(raw, true).map((p) => ({ title: p.title, done: true })),
        summary: parseSummary(reportRaw) || parseSummary(raw),
        tests,
      };
      patchAgent(alexId, (a) => ({ ...a, thinking: report.thinking, plan: parsePlan(raw, true), summary: report.summary }));
      let saved: SaveResponse;
      try {
        saved = await studioApi<SaveResponse>('/versions', 'POST', {
          appId: job.appId,
          prompt: job.promptRecord,
          files,
          brief: job.brief,
          usage,
          durationMs: Date.now() - job.startedAt,
          source: 'ai',
          report,
          mode: job.projectMode?.mode,
          workdir: job.projectMode?.workdir,
          remoteHost: job.projectMode?.remoteHost,
          permission: job.projectMode?.permission,
        });
      } catch (error) {
        patchAgent(alexId, (a) => ({ ...a, failed: true }));
        throw new Error(`工程校验未通过，本轮未保存版本：${errorMessage(error)}`);
      }
      const { app, version } = saved;
      const previousPaths = job.appId === null ? [] : projectRef.current.files.map((f) => f.path);
      addStep(alexId, { type: 'tool', text: 'write_file', detail: `${version.files.length} 个文件已写入 v${version.label}` });
      addStep(alexId, { type: 'tool', text: 'render_preview', detail: `构建预览 v${version.label}` });
      applySaved(saved, usage);
      if (job.appId === null) onCreatedRef.current?.(app.id);
      if (localRef.current) {
        const removed = previousPaths.filter((p) => !version.files.some((f) => f.path === p));
        try {
          await localRef.current.write(app.id, version.files, removed);
        } catch (error) {
          addStep(alexId, { type: 'warning', text: `写入本地目录失败：${errorMessage(error)}` });
        }
      }
    },
    [addStep, applySaved, patchAgent]
  );

  /** Continue a paused Alex run from its last checkpoint. */
  const resume = useCallback(
    async (itemId: string) => {
      const item = itemsRef.current.find((it) => it.kind === 'agent' && it.id === itemId);
      if (!item || item.kind !== 'agent' || !item.paused || runningRef.current) return;
      const checkpoint = resumeRef.current.get(item.paused.resumeId);
      if (!checkpoint) return;
      const step = item.paused.step;
      runningRef.current = true;
      setRunning(true);
      pausedRef.current = false;
      const controller = new AbortController();
      abortRef.current = controller;
      resumeRef.current.delete(item.paused.resumeId);
      activity(`从第 ${step} 步继续生成`);
      patchAgent(itemId, (a) => ({ ...a, resumed: true }));
      try {
        const prefix = checkpoint.completePrefix;
        await executeAlex(
          checkpoint.job,
          itemId,
          prefix ? `${prefix}\n` : '',
          prefix ? buildAlexResumeMessages(checkpoint.job.messages, prefix, step) : checkpoint.job.messages,
          controller.signal
        );
      } catch (error) {
        if (error instanceof AbortedError || controller.signal.aborted) {
          activity('已暂停生成，可点击“继续生成”从断点续传');
        } else {
          push({ kind: 'error', id: uid(), content: errorMessage(error) });
        }
      } finally {
        runningRef.current = false;
        abortRef.current = null;
        setRunning(false);
      }
    },
    [activity, executeAlex, patchAgent, push]
  );

  const run = useCallback(
    async (req: RunRequest) => {
      const prompt = req.prompt.trim();
      if (!prompt || runningRef.current) return;
      runningRef.current = true;
      setRunning(true);
      pausedRef.current = false;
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
        let baseFiles = current.files;
        if (isIterate && localRef.current) {
          try {
            const disk = await localRef.current.read();
            if (disk?.length) {
              baseFiles = disk;
              activity(`已从本地目录读取 ${disk.length} 个文件，Alex 将基于磁盘上的真实代码修改`);
            }
          } catch (error) {
            activity(`读取本地目录失败，改用平台保存的代码：${errorMessage(error)}`);
          }
        }
        const messages = isIterate
          ? buildAlexIterateMessages({ prompt: aiPrompt, brief, attachments, memory, references, files: baseFiles })
          : buildMode
            ? buildAlexBuildMessages(aiPrompt, attachments)
            : buildAlexNewMessages(aiPrompt, brief ?? fallbackBrief(prompt), attachments, userRevised);
        const notes = [
          contexts.length ? `[引用] ${contexts.map((c) => c.label).join('、')}` : '',
          attachments.length ? `[附件] ${attachments.map((a) => a.name).join('、')}` : '',
        ].filter(Boolean);
        const job: AlexJob = {
          messages,
          appId: current.appId,
          brief,
          promptRecord: [prompt, ...notes].join('\n'),
          startedAt,
          promptChars,
          completionChars,
          projectMode: isIterate ? undefined : req.projectMode,
        };
        await executeAlex(job, alex.id, '', messages, signal);
      } catch (error) {
        if (error instanceof AbortedError || signal.aborted) {
          activity(pausedRef.current ? '已暂停生成，可点击“继续生成”从断点续传' : '已停止生成，本轮未保存版本');
        } else {
          push({ kind: 'error', id: uid(), content: errorMessage(error) });
        }
      } finally {
        runningRef.current = false;
        abortRef.current = null;
        setRunning(false);
      }
    },
    [activity, addStep, executeAlex, patchAgent, push, startAgent, waitForConfirm]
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
    resume,
    stop,
    load,
    respond,
    restore,
    applyEdit,
    submitUserFiles,
    rate,
  };
}
