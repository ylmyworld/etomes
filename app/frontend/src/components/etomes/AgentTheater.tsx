import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Eye,
  ExternalLink,
  Loader2,
  MessageSquareWarning,
  MoreHorizontal,
  PenLine,
  Quote,
  Search,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Undo2,
  Wallet,
  Wrench,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { studioApi } from '@/lib/etomes/api';
import { copyText } from '@/lib/etomes/clipboard';
import { TOPUP_URL, isBalanceMessage } from '@/lib/etomes/llm';
import { fuzzyMatch, type MatchRange } from '@/lib/etomes/fuzzy';
import type { AgentRole, ConfirmResult, TimelineItem, VersionMeta, VersionRating } from '@/lib/etomes/types';
import { cn } from '@/lib/utils';
import { lastStep, parsePlan, parseSummary, parseThinking } from '@/lib/etomes/plan';
import {
  CircleCheck as PlanDoneIcon,
  Circle as PlanTodoIcon,
  Lightbulb as ThinkIcon,
  FlaskConical as TestIcon,
  PlayCircle as ResumeIcon,
  XCircle as TestFailIcon,
} from 'lucide-react';

const ROLES: Record<AgentRole, { name: string; title: string; color: string; bg: string }> = {
  mike: { name: 'Mike', title: '产品经理', color: 'text-mike', bg: 'bg-mike' },
  alex: { name: 'Alex', title: '工程师', color: 'text-alex', bg: 'bg-alex' },
};

export interface VersionActions {
  latestVersionId: number | null;
  viewingVersionId: number | null;
  busy: boolean;
  onPreview: (meta: VersionMeta) => void;
  onRestore: (meta: VersionMeta) => void;
  onRate: (meta: VersionMeta, rating: VersionRating) => void;
  onQuote: (meta: VersionMeta) => void;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** Minimal Markdown (headings, lists, bold, paragraphs); input is HTML-escaped first. */
function renderMarkdown(md: string): string {
  const inline = (s: string) => s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/`([^`]+)`/g, '<code>$1</code>');
  const out: string[] = [];
  let list: string | null = null;
  const closeList = () => {
    if (list) out.push(`</${list}>`);
    list = null;
  };
  for (const raw of escapeHtml(md).split('\n')) {
    const line = raw.trim();
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    const bullet = /^[-*•]\s+(.*)$/.exec(line);
    const ordered = /^\d+[.)]\s+(.*)$/.exec(line);
    if (heading) {
      closeList();
      out.push(`<h4>${inline(heading[2])}</h4>`);
    } else if (bullet || ordered) {
      const tag = bullet ? 'ul' : 'ol';
      if (list !== tag) {
        closeList();
        out.push(`<${tag}>`);
        list = tag;
      }
      out.push(`<li>${inline((bullet ?? ordered)![1])}</li>`);
    } else if (line) {
      closeList();
      out.push(`<p>${inline(line)}</p>`);
    } else closeList();
  }
  closeList();
  return out.join('');
}

function Highlight({ text, query }: { text: string; query: string }) {
  const ranges = query ? fuzzyMatch(text, query)?.ranges : undefined;
  if (!ranges?.length) return <>{text}</>;
  const parts: React.ReactNode[] = [];
  let last = 0;
  ranges.forEach(([s, e], i) => {
    if (s > last) parts.push(<Fragment key={`t${i}`}>{text.slice(last, s)}</Fragment>);
    parts.push(
      <mark key={`m${i}`} className="rounded-sm bg-yellow-300/80 px-0.5 text-zinc-900">
        {text.slice(s, e)}
      </mark>
    );
    last = e;
  });
  if (last < text.length) parts.push(<Fragment key="end">{text.slice(last)}</Fragment>);
  return <>{parts}</>;
}

export function formatDuration(ms: number | null): string {
  if (ms === null || ms === undefined) return '—';
  const total = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('zh-CN', { hour12: false, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function IconAction({
  label,
  onClick,
  disabled,
  active,
  children,
}: {
  label: string;
  onClick?: () => void;
  disabled?: boolean;
  active?: boolean;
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
          className={cn(
            'grid h-7 w-7 place-items-center rounded-md transition-colors disabled:pointer-events-none disabled:opacity-35',
            active ? 'bg-brand/15 text-brand' : 'text-et-subtle hover:bg-et-elev hover:text-et-fg'
          )}
        >
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

const SOURCE_LABEL: Record<string, string> = { restore: '回退', edit: '直接编辑' };

const FEEDBACK_CATEGORIES = ['结果不符合需求', '代码有错误', '界面问题', '其他'];

const DOWN_REASONS = ['没有按要求实现', '代码报错或白屏', '界面不好看', '响应太慢', '理解错了需求', '其他问题'];

function VersionCard({ meta, actions, query }: { meta: VersionMeta; actions: VersionActions; query: string }) {
  const isLatest = meta.id === actions.latestVersionId;
  const viewing = meta.id === actions.viewingVersionId;
  const summary = meta.prompt.split('\n')[0];

  const copy = async () => {
    const lines = [`版本 ${meta.label}`, `需求：${meta.prompt}`];
    if (meta.changeStats) {
      lines.push(`变更：${meta.changeStats.files} 个文件 +${meta.changeStats.additions} −${meta.changeStats.deletions}`);
    }
    if (await copyText(lines.join('\n'))) toast.success('已复制此对话');
    else toast.error('复制失败，请手动选择文本复制');
  };

  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [category, setCategory] = useState(FEEDBACK_CATEGORIES[0]);
  const [content, setContent] = useState('');
  const [sending, setSending] = useState(false);

  const submitFeedback = async () => {
    const text = content.trim();
    if (!text) {
      toast.error('请填写反馈内容');
      return;
    }
    setSending(true);
    try {
      await studioApi(`/versions/${meta.id}/feedback`, 'POST', { category, content: text });
      toast.success('感谢反馈', { description: '我们已收到你对此版本的意见' });
      setFeedbackOpen(false);
      setContent('');
      setCategory(FEEDBACK_CATEGORIES[0]);
    } catch {
      toast.error('提交失败，请稍后重试');
    } finally {
      setSending(false);
    }
  };

  const tokenText =
    meta.usage.totalTokens > 0
      ? `${meta.usage.estimated ? '≈ ' : ''}${meta.usage.totalTokens.toLocaleString()} tokens`
      : null;

  const [downOpen, setDownOpen] = useState(false);
  const [reasons, setReasons] = useState<string[]>([]);
  const [downNote, setDownNote] = useState('');
  const [downSending, setDownSending] = useState(false);

  const toggleReason = (reason: string) =>
    setReasons((prev) => (prev.includes(reason) ? prev.filter((r) => r !== reason) : [...prev, reason]));

  const openDown = () => {
    setReasons([]);
    setDownNote('');
    setDownOpen(true);
    if (meta.rating !== 'down') actions.onRate(meta, 'down');
  };

  const submitDown = async () => {
    const note = downNote.trim();
    if (!reasons.length && !note) {
      toast.error('请选择原因或填写说明');
      return;
    }
    setDownSending(true);
    try {
      await studioApi(`/versions/${meta.id}/feedback`, 'POST', {
        category: reasons.length ? reasons.join('、') : '点踩',
        content: note || reasons.join('、'),
      });
      toast.success('感谢反馈', { description: '我们会参考你的意见改进生成结果' });
      setDownOpen(false);
    } catch {
      toast.error('提交失败，请稍后重试');
    } finally {
      setDownSending(false);
    }
  };

  return (
    <div>
      <div
        className={cn(
          'rounded-xl border bg-et-card px-3 py-2.5 transition-colors',
          viewing ? 'border-brand' : 'border-et-line'
        )}
      >
        <div className="flex items-center gap-2">
          <span className="text-[13px] font-semibold text-et-fg">版本 {meta.label}</span>
          {isLatest && <span className="rounded-full bg-alex/15 px-1.5 text-[10px] text-alex">当前</span>}
          {meta.source && SOURCE_LABEL[meta.source] && (
            <span className="rounded-full bg-et-elev px-1.5 text-[10px] text-et-muted">{SOURCE_LABEL[meta.source]}</span>
          )}
          <span className="ml-auto font-mono text-[10.5px] text-et-subtle">{formatTime(meta.createdAt)}</span>
        </div>
        <p className="mt-1 line-clamp-2 break-words text-[12.5px] leading-5 text-et-muted">
          <Highlight text={summary} query={query} />
        </p>
        <div className="mt-1.5 flex items-center gap-3 text-[11px]">
          <button
            type="button"
            onClick={() => actions.onPreview(meta)}
            className={cn('inline-flex items-center gap-1', viewing ? 'text-brand' : 'text-et-subtle hover:text-et-fg')}
          >
            <Eye className="h-3 w-3" />
            {viewing ? '正在预览此版本' : isLatest ? '预览' : '加载预览'}
          </button>
          {meta.changeStats && meta.changeStats.files > 0 && (
            <span className="font-mono text-et-subtle">
              {meta.changeStats.files} 文件 <span className="text-alex">+{meta.changeStats.additions}</span>{' '}
              <span className="text-danger">−{meta.changeStats.deletions}</span>
            </span>
          )}
          {tokenText && <span className="ml-auto font-mono text-et-subtle">{tokenText}</span>}
        </div>
      </div>
      <div className="mt-1 flex items-center gap-0.5">
        <IconAction
          label={isLatest ? '已是当前版本' : '回退到此版本'}
          disabled={isLatest || actions.busy}
          onClick={() => actions.onRestore(meta)}
        >
          <Undo2 className="h-3.5 w-3.5" />
        </IconAction>
        <IconAction label="复制" onClick={copy}>
          <Copy className="h-3.5 w-3.5" />
        </IconAction>
        <IconAction label="有帮助" active={meta.rating === 'up'} onClick={() => actions.onRate(meta, 'up')}>
          <ThumbsUp className="h-3.5 w-3.5" />
        </IconAction>
        <Popover open={downOpen} onOpenChange={(open) => !downSending && setDownOpen(open)}>
          <Tooltip>
            <TooltipTrigger asChild>
              <PopoverTrigger
                aria-label="没帮助"
                onClick={(e) => {
                  if (!downOpen) {
                    e.preventDefault();
                    openDown();
                  }
                }}
                className={cn(
                  'grid h-7 w-7 place-items-center rounded-md transition-colors',
                  meta.rating === 'down'
                    ? 'bg-brand/15 text-brand'
                    : 'text-et-subtle hover:bg-et-elev hover:text-et-fg'
                )}
              >
                <ThumbsDown className="h-3.5 w-3.5" />
              </PopoverTrigger>
            </TooltipTrigger>
            <TooltipContent>没帮助</TooltipContent>
          </Tooltip>
          <PopoverContent align="start" className="w-[300px] p-3">
            <p className="text-[13px] font-medium text-et-fg">哪里做得不好？</p>
            <p className="mt-0.5 text-[11.5px] text-et-subtle">可多选，帮助我们改进生成效果</p>
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {DOWN_REASONS.map((reason) => (
                <button
                  key={reason}
                  type="button"
                  onClick={() => toggleReason(reason)}
                  className={cn(
                    'rounded-full border px-2.5 py-1 text-[11.5px] transition-colors',
                    reasons.includes(reason)
                      ? 'border-brand bg-brand/15 text-brand'
                      : 'border-et-line text-et-muted hover:text-et-fg'
                  )}
                >
                  {reason}
                </button>
              ))}
            </div>
            <textarea
              value={downNote}
              onChange={(e) => setDownNote(e.target.value.slice(0, 2000))}
              rows={3}
              placeholder="补充说明（可选）"
              className="mt-2.5 w-full resize-none rounded-md border border-et-line bg-transparent px-2.5 py-1.5 text-[12.5px] text-et-fg outline-none placeholder:text-et-subtle focus:border-brand"
            />
            <div className="mt-2 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDownOpen(false)}
                disabled={downSending}
                className="rounded-md px-2.5 py-1 text-[12px] text-et-muted hover:text-et-fg disabled:opacity-50"
              >
                跳过
              </button>
              <button
                type="button"
                onClick={submitDown}
                disabled={downSending}
                className="inline-flex items-center rounded-md bg-brand px-3 py-1 text-[12px] font-medium text-white hover:bg-brand/90 disabled:opacity-50"
              >
                {downSending && <Loader2 className="mr-1.5 h-3 w-3 animate-spin" />}
                提交
              </button>
            </div>
          </PopoverContent>
        </Popover>
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger
                aria-label="更多"
                className="grid h-7 w-7 place-items-center rounded-md text-et-subtle hover:bg-et-elev hover:text-et-fg data-[state=open]:bg-et-elev"
              >
                <MoreHorizontal className="h-3.5 w-3.5" />
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent>更多</TooltipContent>
          </Tooltip>
          <DropdownMenuContent align="start" className="w-48">
            <div className="flex justify-between px-2 py-1.5 text-[12px]">
              <span className="text-muted-foreground">工作时长</span>
              <span className="font-mono">{formatDuration(meta.durationMs)}</span>
            </div>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-[12px]" onSelect={() => setFeedbackOpen(true)}>
              <MessageSquareWarning className="mr-1.5 h-3 w-3" />
              反馈
            </DropdownMenuItem>
            <DropdownMenuItem className="text-[12px]" onSelect={() => actions.onQuote(meta)}>
              <Quote className="mr-1.5 h-3 w-3" />
              引用此对话
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <Dialog open={feedbackOpen} onOpenChange={(open) => !sending && setFeedbackOpen(open)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>反馈版本 {meta.label}</DialogTitle>
            <DialogDescription>告诉我们这个版本哪里不满意，帮助改进生成效果。</DialogDescription>
          </DialogHeader>
          <div className="flex flex-wrap gap-2">
            {FEEDBACK_CATEGORIES.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setCategory(c)}
                className={cn(
                  'rounded-full border px-3 py-1 text-[12px] transition-colors',
                  category === c
                    ? 'border-brand bg-brand/15 text-brand'
                    : 'border-et-line text-et-muted hover:text-et-fg'
                )}
              >
                {c}
              </button>
            ))}
          </div>
          <textarea
            value={content}
            onChange={(e) => setContent(e.target.value.slice(0, 2000))}
            rows={5}
            placeholder="请描述具体问题或建议…"
            className="w-full resize-none rounded-md border border-et-line bg-transparent px-3 py-2 text-[13px] outline-none focus:border-brand"
          />
          <div className="text-right font-mono text-[11px] text-et-subtle">{content.length}/2000</div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setFeedbackOpen(false)} disabled={sending}>
              取消
            </Button>
            <Button onClick={submitFeedback} disabled={sending || !content.trim()}>
              {sending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              提交反馈
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function AgentTurn({
  item,
  query,
  onFollowup,
  onResume,
}: {
  item: Extract<TimelineItem, { kind: 'agent' }>;
  query: string;
  onFollowup?: (text: string) => void;
  onResume?: (id: string) => void;
}) {
  const role = ROLES[item.role];
  const [stepsOpen, setStepsOpen] = useState(true);
  const [codeOpen, setCodeOpen] = useState(false);
  const fileCount = item.role === 'alex' ? (item.content.match(/^FILE:/gm) ?? []).length : 0;
  const briefMatches = item.role === 'mike' && query ? fuzzyMatch(item.content, query) : null;

  return (
    <div className="flex gap-2.5">
      <span className={cn('grid h-7 w-7 shrink-0 place-items-center rounded-full text-[12px] font-semibold text-white', role.bg)}>
        {role.name[0]}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="text-[13px] font-semibold text-et-fg">{role.name}</span>
          <span className={cn('rounded-full border border-current/30 px-1.5 text-[10px]', role.color)}>{role.title}</span>
          {item.streaming && (
            <span className="inline-flex items-center gap-1 text-[11px] text-et-subtle">
              <Loader2 className="h-3 w-3 animate-spin" />
              进行中
            </span>
          )}
          {item.failed && <span className="text-[11px] text-danger">已中止</span>}
          {briefMatches && <span className="rounded bg-yellow-300/80 px-1 text-[10px] text-zinc-900">匹配</span>}
        </div>

        {item.steps.length > 0 && (
          <div className="mt-1.5">
            <button
              type="button"
              onClick={() => setStepsOpen((v) => !v)}
              className="flex items-center gap-1 text-[11px] text-et-subtle hover:text-et-muted"
            >
              {stepsOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
              {item.steps.length} 个步骤
            </button>
            {stepsOpen && (
              <ul className="mt-1 space-y-1">
                {item.steps.map((s) =>
                  s.type === 'tool' ? (
                    <li key={s.id} className="flex items-center gap-2 rounded-md border border-et-line bg-et-soft px-2 py-1 font-mono text-[11px]">
                      <Wrench className="h-3 w-3 shrink-0 text-et-subtle" />
                      <span className="text-et-fg">{s.text}</span>
                      {s.detail && <span className="truncate text-et-subtle">{s.detail}</span>}
                    </li>
                  ) : (
                    <li
                      key={s.id}
                      className={cn('flex items-start gap-1.5 text-[12px]', s.type === 'warning' ? 'text-mike' : 'text-et-muted')}
                    >
                      {s.type === 'warning' ? (
                        <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                      ) : (
                        <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-et-subtle" />
                      )}
                      {s.text}
                    </li>
                  )
                )}
              </ul>
            )}
          </div>
        )}

        {item.role === 'mike' ? (
          item.content || item.streaming ? (
            <div
              className={cn(
                'et-brief mt-2 rounded-xl border border-et-line bg-et-card px-3 py-2.5',
                item.streaming && 'et-stream'
              )}
            >
              {item.content ? (
                <div dangerouslySetInnerHTML={{ __html: renderMarkdown(item.content) }} />
              ) : (
                <p className="et-cursor text-et-subtle">正在思考</p>
              )}
              {!item.streaming && item.content && onFollowup && (
                <FollowupSuggestions brief={item.content} onPick={onFollowup} />
              )}
            </div>
          ) : null
        ) : (
          <>
          <AlexReport item={item} onResume={onResume} />
          {item.content && (
          <div className="mt-2 overflow-hidden rounded-xl border border-et-line bg-et-card">
            <button
              type="button"
              onClick={() => setCodeOpen((v) => !v)}
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-[12px] text-et-muted hover:text-et-fg"
            >
              <Code2 className="h-3.5 w-3.5" />
              <span className="flex-1">
                {item.streaming ? '正在编写工程' : '工程源码输出'}
                <span className="ml-1.5 font-mono text-et-subtle">
                  {fileCount} 个文件 · {item.content.length.toLocaleString()} 字符
                </span>
              </span>
              {codeOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            </button>
            {(codeOpen || item.streaming) && (
              <pre
                className={cn(
                  'max-h-64 overflow-auto border-t border-et-line bg-et-soft px-3 py-2 font-mono text-[11px] leading-[18px] text-et-muted',
                  item.streaming && 'et-cursor'
                )}
              >
                {codeOpen ? item.content : item.content.slice(-1800) || '正在思考'}
              </pre>
            )}
          </div>
          )}
          </>
        )}
      </div>
    </div>
  );
}

/** Alex's thinking, step checklist, implementation summary, test results and resume control. */
function AlexReport({
  item,
  onResume,
}: {
  item: Extract<TimelineItem, { kind: 'agent' }>;
  onResume?: (id: string) => void;
}) {
  const [thinkOpen, setThinkOpen] = useState(false);
  const thinking = item.thinking ?? parseThinking(item.content);
  const plan = item.plan ?? parsePlan(item.content, false);
  const summary = item.summary ?? parseSummary(item.content);
  const tests = item.tests ?? [];
  const current = item.streaming ? lastStep(item.content) : 0;
  const passed = tests.filter((t) => t.passed).length;

  return (
    <div className="mt-2 space-y-2">
      {thinking && (
        <div className="rounded-xl border border-et-line bg-et-card px-3 py-2">
          <button
            type="button"
            onClick={() => setThinkOpen((v) => !v)}
            className="flex w-full items-center gap-1.5 text-left text-[12px] text-et-muted hover:text-et-fg"
          >
            <ThinkIcon className="h-3.5 w-3.5" />
            <span className="flex-1">思考过程</span>
            {thinkOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          </button>
          {(thinkOpen || (item.streaming && !plan.length)) && (
            <p className="mt-1.5 whitespace-pre-wrap text-[12px] leading-5 text-et-muted">{thinking}</p>
          )}
        </div>
      )}
      {plan.length > 0 && (
        <div className="rounded-xl border border-et-line bg-et-card px-3 py-2">
          <p className="mb-1 text-[12px] font-medium text-et-fg">
            执行步骤 · {plan.filter((p) => p.done).length}/{plan.length} 已完成
          </p>
          <ul className="space-y-1">
            {plan.map((p) => {
              const active = item.streaming && p.index === current;
              return (
                <li key={p.index} className="flex items-center gap-2 text-[12px]">
                  {p.done ? (
                    <PlanDoneIcon className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                  ) : active ? (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-et-subtle" />
                  ) : (
                    <PlanTodoIcon className="h-3.5 w-3.5 shrink-0 text-et-subtle" />
                  )}
                  <span className={cn(p.done ? 'text-et-muted line-through' : 'text-et-fg')}>
                    {p.index}. {p.title}
                  </span>
                  {item.paused && p.index === item.paused.step && (
                    <span className="text-[10px] text-mike">已暂停</span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {item.paused && !item.streaming && onResume && (
        <Button size="sm" variant="secondary" onClick={() => onResume(item.id)} className="h-7 text-[12px]">
          <ResumeIcon className="mr-1 h-3.5 w-3.5" />
          从第 {item.paused.step} 步继续生成
        </Button>
      )}
      {(item.testing || tests.length > 0) && (
        <div className="rounded-xl border border-et-line bg-et-card px-3 py-2">
          <p className="flex items-center gap-1.5 text-[12px] font-medium text-et-fg">
            <TestIcon className="h-3.5 w-3.5" />
            {item.testing ? '正在自动运行测试…' : `测试结果：${passed}/${tests.length} 通过`}
          </p>
          {!item.testing && (
            <ul className="mt-1 space-y-0.5">
              {tests.map((t, i) => (
                <li key={i} className="flex items-start gap-1.5 text-[11px]">
                  {t.passed ? (
                    <PlanDoneIcon className="mt-0.5 h-3 w-3 shrink-0 text-emerald-500" />
                  ) : (
                    <TestFailIcon className="mt-0.5 h-3 w-3 shrink-0 text-danger" />
                  )}
                  <span className="text-et-muted">
                    {t.name}
                    {!t.passed && t.message && <span className="text-danger">：{t.message}</span>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {summary && !item.streaming && (
        <div className="et-brief rounded-xl border border-et-line bg-et-card px-3 py-2.5">
          <div dangerouslySetInnerHTML={{ __html: renderMarkdown(summary) }} />
        </div>
      )}
    </div>
  );
}

/** Follow-up prompts derived from the brief so users can drill down with one click. */
const FOLLOWUP_RULES: { test: RegExp; question: string }[] = [
  { test: /移动|响应式|手机/, question: '在手机上的布局和操作要怎么适配？' },
  { test: /数据|列表|表格|统计/, question: '数据从哪里来、刷新页面后会保留吗？' },
  { test: /登录|账号|用户/, question: '没有后端的情况下，用户数据怎么处理？' },
  { test: /动画|过渡|交互/, question: '有哪些动效，会不会影响性能？' },
  { test: /配色|主题|风格|视觉/, question: '配色和字号体系具体是怎么定的？' },
  { test: /游戏|得分|关卡/, question: '失败和重新开始的规则是怎样的？' },
];

const BASE_FOLLOWUPS = [
  '这个拆解里哪些是必须的、哪些可以先不做？',
  '帮我把功能范围再缩小一些，先做最小可用版本',
  '页面结构能再具体一点吗？',
];

function followupQuestions(brief: string): string[] {
  const matched = FOLLOWUP_RULES.filter((r) => r.test.test(brief)).map((r) => r.question);
  return [...new Set([...matched, ...BASE_FOLLOWUPS])].slice(0, 4);
}

function FollowupSuggestions({ brief, onPick }: { brief: string; onPick: (text: string) => void }) {
  const questions = useMemo(() => followupQuestions(brief), [brief]);
  return (
    <div className="mt-2">
      <p className="flex items-center gap-1 text-[11px] text-et-subtle">
        <Sparkles className="h-3 w-3" />
        你可能还想问
      </p>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {questions.map((q) => (
          <button
            key={q}
            type="button"
            onClick={() => onPick(q)}
            className="inline-flex items-center gap-1 rounded-full border border-et-line bg-et-card px-2.5 py-1 text-left text-[11.5px] text-et-muted transition-colors hover:border-brand hover:text-et-fg"
          >
            {q}
            <ArrowUpRight className="h-3 w-3 shrink-0 text-et-subtle" />
          </button>
        ))}
      </div>
    </div>
  );
}

function ConfirmCard({
  item,
  onRespond,
}: {
  item: Extract<TimelineItem, { kind: 'confirm' }>;
  onRespond: (result: ConfirmResult) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const submitRevision = () => {
    const revision = text.trim();
    if (revision) onRespond({ accepted: false, revision });
  };

  if (item.status !== 'pending') {
    const label =
      item.status === 'accepted'
        ? '已确认：符合需求'
        : item.status === 'revised'
          ? '不符合，已以你的输入为准'
          : '已取消确认';
    return (
      <div className="rounded-xl border border-et-line bg-et-soft px-3 py-2 text-[12px] text-et-muted">
        <div className="flex items-center gap-1.5">
          {item.status === 'accepted' ? <Check className="h-3.5 w-3.5 text-alex" /> : <PenLine className="h-3.5 w-3.5 text-mike" />}
          {label}
        </div>
        {item.revision && <p className="mt-1.5 whitespace-pre-wrap break-words text-et-fg">{item.revision}</p>}
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-mike/50 bg-mike/10 p-3">
      <p className="text-[13px] font-medium text-et-fg">Mike 的拆解符合你的需求吗？</p>
      <p className="mt-0.5 text-[12px] text-et-muted">符合则交给 Alex 开始编码；不符合请输入你的需求，将以你的输入为准。</p>
      {!editing ? (
        <div className="mt-2.5 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onRespond({ accepted: true })}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-brand px-3 text-[12.5px] font-medium text-white hover:opacity-90"
          >
            <Check className="h-3.5 w-3.5" />
            符合，继续
          </button>
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-et-line-strong bg-et-card px-3 text-[12.5px] text-et-fg hover:bg-et-elev"
          >
            <PenLine className="h-3.5 w-3.5" />
            不符合，我来输入
          </button>
        </div>
      ) : (
        <div className="mt-2.5">
          <textarea
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submitRevision();
              }
            }}
            rows={4}
            placeholder="请描述你真正想要的需求，Alex 将以此为准…"
            aria-label="输入修正后的需求"
            className="w-full resize-none rounded-lg border border-et-line bg-et-card px-2.5 py-2 text-[13px] leading-5 text-et-fg outline-none placeholder:text-et-subtle focus:border-et-line-strong"
          />
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              onClick={submitRevision}
              disabled={!text.trim()}
              className="inline-flex h-8 items-center rounded-lg bg-brand px-3 text-[12.5px] font-medium text-white hover:opacity-90 disabled:opacity-40"
            >
              以我的输入为准，继续
            </button>
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="inline-flex h-8 items-center rounded-lg px-3 text-[12.5px] text-et-muted hover:bg-et-elev hover:text-et-fg"
            >
              返回
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function searchableText(item: TimelineItem): string {
  switch (item.kind) {
    case 'user':
    case 'activity':
    case 'error':
      return item.content;
    case 'agent':
      return item.role === 'mike' ? item.content : '';
    case 'confirm':
      return item.revision ?? '';
    case 'version':
      return `版本 ${item.meta.label} ${item.meta.prompt}`;
    default:
      return '';
  }
}

const KIND_LABEL: Record<TimelineItem['kind'], string> = {
  user: '你',
  activity: '系统',
  agent: 'Mike',
  confirm: '确认',
  error: '错误',
  version: '版本',
};

function snippet(text: string, ranges: MatchRange[]): { text: string; offset: number } {
  const flat = text.replace(/\s+/g, ' ');
  const start = Math.max(0, (ranges[0]?.[0] ?? 0) - 16);
  return { text: (start > 0 ? '…' : '') + flat.slice(start, start + 80), offset: start };
}

interface Props {
  items: TimelineItem[];
  onRespond: (result: ConfirmResult) => void;
  versionActions: VersionActions;
  onFollowup?: (text: string) => void;
  onResume?: (id: string) => void;
}

export function AgentTheater({ items, onRespond, versionActions, onFollowup, onResume }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [flashId, setFlashId] = useState<string | null>(null);
  const [atBottom, setAtBottom] = useState(true);
  const trimmed = query.trim();

  const results = useMemo(() => {
    if (!trimmed) return [];
    return items
      .map((item, order) => {
        const text = searchableText(item);
        const match = text ? fuzzyMatch(text, trimmed) : null;
        return match ? { item, order, text, match } : null;
      })
      .filter((r): r is NonNullable<typeof r> => r !== null)
      .sort((a, b) => b.match.score - a.match.score || b.order - a.order)
      .slice(0, 40);
  }, [items, trimmed]);

  useEffect(() => {
    const el = ref.current;
    if (el && stickRef.current) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [items]);

  useEffect(() => setActive(0), [trimmed]);

  const scrollToLatest = () => {
    const el = ref.current;
    if (!el) return;
    stickRef.current = true;
    setAtBottom(true);
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  };

  const jumpTo = (id: string) => {
    const container = ref.current;
    const target = container?.querySelector<HTMLElement>(`[data-item-id="${CSS.escape(id)}"]`);
    if (!container || !target) return;
    stickRef.current = false;
    setAtBottom(false);
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setFlashId(id);
    window.setTimeout(() => setFlashId((cur) => (cur === id ? null : cur)), 1800);
  };

  const move = (delta: number) => {
    if (!results.length) return;
    const next = (active + delta + results.length) % results.length;
    setActive(next);
    jumpTo(results[next].item.id);
  };

  const closeSearch = () => {
    setSearchOpen(false);
    setQuery('');
  };

  const hq = searchOpen ? trimmed : '';

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-1.5 border-b border-et-line-soft px-3">
        {searchOpen ? (
          <>
            <Search className="h-3.5 w-3.5 shrink-0 text-et-subtle" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  if (results.length) jumpTo(results[active].item.id);
                } else if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  move(1);
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  move(-1);
                } else if (e.key === 'Escape') closeSearch();
              }}
              placeholder="模糊搜索对话历史…"
              aria-label="搜索对话历史"
              className="min-w-0 flex-1 bg-transparent text-[12.5px] text-et-fg outline-none placeholder:text-et-subtle"
            />
            {trimmed && (
              <span className="shrink-0 font-mono text-[11px] text-et-subtle">
                {results.length ? `${active + 1}/${results.length}` : '0 条'}
              </span>
            )}
            <button type="button" onClick={() => move(-1)} disabled={!results.length} aria-label="上一个结果" className="et-icon-btn h-6 w-6">
              <ArrowUp className="h-3.5 w-3.5" />
            </button>
            <button type="button" onClick={() => move(1)} disabled={!results.length} aria-label="下一个结果" className="et-icon-btn h-6 w-6">
              <ArrowDown className="h-3.5 w-3.5" />
            </button>
            <button type="button" onClick={closeSearch} aria-label="关闭搜索" className="et-icon-btn h-6 w-6">
              <X className="h-3.5 w-3.5" />
            </button>
          </>
        ) : (
          <>
            <span className="text-[12px] font-medium text-et-muted">对话</span>
            <span className="font-mono text-[11px] text-et-subtle">
              {items.filter((i) => i.kind === 'version').length} 个版本
            </span>
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="ml-auto inline-flex h-7 items-center gap-1.5 rounded-md border border-et-line px-2 text-[12px] text-et-muted hover:bg-et-elev hover:text-et-fg"
            >
              <Search className="h-3.5 w-3.5" />
              搜索对话历史
            </button>
          </>
        )}
      </div>

      {searchOpen && trimmed && (
        <div className="absolute inset-x-3 top-11 z-20 max-h-72 overflow-y-auto rounded-xl border border-et-line-strong bg-et-elev p-1 shadow-[0_8px_24px_rgba(0,0,0,0.35)]">
          {results.length === 0 ? (
            <p className="px-3 py-3 text-[12px] text-et-subtle">没有找到匹配的对话</p>
          ) : (
            results.map((r, i) => {
              const snip = snippet(r.text, r.match.ranges);
              return (
                <button
                  key={r.item.id}
                  type="button"
                  onMouseEnter={() => setActive(i)}
                  onClick={() => {
                    setActive(i);
                    jumpTo(r.item.id);
                  }}
                  className={cn(
                    'flex w-full items-start gap-2 rounded-lg px-2.5 py-1.5 text-left',
                    i === active ? 'bg-et-card' : 'hover:bg-et-card'
                  )}
                >
                  <span className="mt-0.5 shrink-0 rounded bg-et-line px-1.5 text-[10px] text-et-muted">{KIND_LABEL[r.item.kind]}</span>
                  <span className="line-clamp-2 min-w-0 flex-1 break-words text-[12px] leading-[18px] text-et-fg">
                    <Highlight text={snip.text} query={trimmed} />
                  </span>
                </button>
              );
            })
          )}
        </div>
      )}

      <div
        ref={ref}
        onScroll={(e) => {
          const el = e.currentTarget;
          const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          stickRef.current = bottom;
          setAtBottom(bottom);
        }}
        className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4"
      >
        {items.map((item) => {
          let node: React.ReactNode;
          switch (item.kind) {
            case 'user':
              node = (
                <div className="flex justify-end">
                  <div className="max-w-[88%] rounded-2xl rounded-br-md bg-brand px-3.5 py-2 text-[13.5px] leading-[21px] text-white">
                    <p className="whitespace-pre-wrap break-words">
                      <Highlight text={item.content} query={hq} />
                    </p>
                    {(item.references.length > 0 || item.attachments.length > 0 || (item.contexts?.length ?? 0) > 0) && (
                      <p className="mt-1 font-mono text-[11px] text-white/75">
                        {item.contexts?.map((c) => `❝${c}`).join(' ')} {item.references.map((r) => `@${r}`).join(' ')}
                        {item.attachments.length > 0 && ` 📎 ${item.attachments.join('、')}`}
                      </p>
                    )}
                  </div>
                </div>
              );
              break;
            case 'activity':
              node = (
                <div className="flex items-center gap-2 text-[12px] text-et-subtle">
                  <span className="h-px w-3 shrink-0 bg-et-line-strong" />
                  <span className="break-words">
                    <Highlight text={item.content} query={hq} />
                  </span>
                </div>
              );
              break;
            case 'confirm':
              node = <ConfirmCard item={item} onRespond={onRespond} />;
              break;
            case 'error':
              node = (
                <div className="flex flex-col gap-2 rounded-xl border border-danger/40 bg-danger/10 px-3 py-2 text-[12.5px] text-danger">
                  <div className="flex gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span className="whitespace-pre-wrap break-words">{item.content}</span>
                  </div>
                  {isBalanceMessage(item.content) && (
                    <a
                      href={TOPUP_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex w-fit items-center gap-1.5 rounded-md bg-danger px-2.5 py-1 text-[12px] font-medium text-white hover:opacity-90"
                    >
                      <Wallet className="h-3.5 w-3.5" />
                      去充值 Cloud &amp; AI 钱包
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
              );
              break;
            case 'version':
              node = <VersionCard meta={item.meta} actions={versionActions} query={hq} />;
              break;
            default:
              node = <AgentTurn item={item} query={hq} onFollowup={onFollowup} onResume={onResume} />;
          }
          return (
            <div
              key={item.id}
              data-item-id={item.id}
              className={cn(
                'rounded-xl transition-shadow duration-300 [contain-intrinsic-size:auto_160px] [content-visibility:auto]',
                flashId === item.id && 'ring-2 ring-yellow-400 ring-offset-2 ring-offset-et-bg'
              )}
            >
              {node}
            </div>
          );
        })}
      </div>

      {!atBottom && items.length > 0 && (
        <button
          type="button"
          onClick={scrollToLatest}
          aria-label="回到最新"
          className="absolute bottom-4 left-1/2 z-20 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-et-line-strong bg-et-elev px-3 py-1.5 text-[12px] text-et-fg shadow-[0_4px_16px_rgba(0,0,0,0.3)] hover:bg-et-card"
        >
          <ArrowDown className="h-3.5 w-3.5" />
          回到最新
        </button>
      )}
    </div>
  );
}
