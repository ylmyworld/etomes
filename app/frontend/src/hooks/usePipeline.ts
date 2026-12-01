import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage, notifyAppsChanged, studioApi } from '@/lib/etomes/api';
import {
  ALEX_MAX_TOKENS,
  ALEX_MODEL,
  AbortedError,
  MIKE_MAX_TOKENS,
  MIKE_MODEL,
  TokenLimitError,
  estimateTokens,
  streamChat,
} from '@/lib/etomes/llm';
import {
  buildAlexIterateMessages,
  buildAlexNewMessages,
  buildMikeMessages,
  fallbackBrief,
} from '@/lib/etomes/prompts';
import {
  EMPTY_PROJECT,
  type AgentRole,
  type AgentStep,
  type AppRecord,
  type AppVersion,
  type ConfirmResult,
  type ProjectState,
  type RunRequest,
  type TimelineItem,
  type TokenUsage,
} from '@/lib/etomes/types';

interface MemoryResponse {
  memory: string;
  recentTurns: number;
  hasSummary: boolean;
  compressed: boolean;
}

interface SaveResponse {
  app: AppRecord;
  version: AppVersion;
}

const uid = () => Math.random().toString(36).slice(2, 10);

function projectFromVersion(app: AppRecord, version: AppVersion): ProjectState {
  return {
    appId: app.id,
    versionId: version.id,
    iteration: version.iteration,
    title: app.title,
    brief: version.brief,
    files: version.files,
    changes: version.changes ?? null,
    usage: version.usage && version.usage.totalTokens > 0 ? version.usage : null,
  };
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

  const load = useCallback(async (appId: number) => {
    setLoading(true);
    setLoadError(null);
    try {
      const app = await studioApi<AppRecord>(`/apps/${appId}`);
      const version = app.latestVersion;
      if (!version) {
        setLoadError('该应用还没有可用版本');
        return;
      }
      setProject(projectFromVersion(app, version));
      const restored: TimelineItem[] = [
        { kind: 'user', id: uid(), content: version.prompt, references: [], attachments: [] },
        { kind: 'activity', id: uid(), content: `已加载最新版本 v${version.iteration}（历史时间线不恢复）` },
      ];
      if (version.brief) {
        restored.push({ kind: 'agent', id: uid(), role: 'mike', content: version.brief, streaming: false, steps: [] });
      }
      restored.push({
        kind: 'agent',
        id: uid(),
        role: 'alex',
        content: `FILE: index.html\n\`\`\`html\n${version.html.slice(0, 300)}\n\`\`\``,
        streaming: false,
        steps: [{ id: uid(), type: 'tool', text: 'render_preview', detail: `v${version.iteration}` }],
      });
      if (version.usage && version.usage.totalTokens > 0) {
        restored.push({ kind: 'usage', id: uid(), usage: version.usage });
      }
      setItems(restored);
    } catch (error) {
      setLoadError(errorMessage(error));
    } finally {
      setLoading(false);
    }
  }, []);

  const run = useCallback(
    async (req: RunRequest) => {
      const prompt = req.prompt.trim();
      if (!prompt || runningRef.current) return;
      runningRef.current = true;
      setRunning(true);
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

      push({
        kind: 'user',
        id: uid(),
        content: prompt,
        references,
        attachments: attachments.map((a) => a.name),
      });

      let promptChars = 0;
      let completionChars = 0;
      try {
        let brief = current.brief;
        let memory = '';
        let userRevised = false;

        if (!isIterate) {
          activity('Mike 接手需求，开始拆解产品 brief');
          const mike = startAgent('mike', attachments.length ? `阅读需求与 ${attachments.length} 个附件` : '分析用户需求');
          try {
            const res = await streamChat({
              model: MIKE_MODEL,
              messages: buildMikeMessages(prompt, attachments),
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
            if (error instanceof AbortedError || error instanceof TokenLimitError) {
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
        const alex = startAgent('alex', isIterate ? '读取当前完整工程与修改要求' : '阅读 Mike 的产品 brief');
        const messages = isIterate
          ? buildAlexIterateMessages({ prompt, brief, attachments, memory, references, files: current.files })
          : buildAlexNewMessages(prompt, brief ?? fallbackBrief(prompt), attachments, userRevised);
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
        const promptRecord = attachments.length
          ? `${prompt}\n[附件] ${attachments.map((a) => a.name).join('、')}`
          : prompt;

        let saved: SaveResponse;
        try {
          saved = await studioApi<SaveResponse>('/versions', 'POST', {
            appId: current.appId,
            prompt: promptRecord,
            rawOutput: raw,
            brief,
            usage,
          });
        } catch (error) {
          patchAgent(alex.id, (a) => ({ ...a, failed: true }));
          throw new Error(`工程校验未通过，本轮未保存版本：${errorMessage(error)}`);
        }

        const { app, version } = saved;
        addStep(alex.id, { type: 'tool', text: 'write_file', detail: `${version.files.length} 个文件已写入 v${version.iteration}` });
        addStep(alex.id, { type: 'tool', text: 'render_preview', detail: `构建预览 v${version.iteration}` });
        setProject({ ...projectFromVersion(app, version), usage });
        const changes = version.changes;
        if (changes) {
          activity(`本轮变更 ${changes.files.length} 个文件 · +${changes.additions} −${changes.deletions}`);
        }
        push({ kind: 'usage', id: uid(), usage });
        notifyAppsChanged();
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
    [activity, addStep, patchAgent, push, startAgent, waitForConfirm]
  );

  const stop = useCallback(() => abortRef.current?.abort(), []);

  const awaitingConfirm = items.some((it) => it.kind === 'confirm' && it.status === 'pending');

  return { items, project, running, loading, loadError, awaitingConfirm, run, stop, load, respond };
}
