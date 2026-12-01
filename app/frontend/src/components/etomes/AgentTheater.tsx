import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, Code2, Loader2, Wrench } from 'lucide-react';
import type { AgentRole, TimelineItem } from '@/lib/etomes/types';
import { cn } from '@/lib/utils';

const ROLES: Record<AgentRole, { name: string; title: string; color: string; bg: string }> = {
  mike: { name: 'Mike', title: '产品经理', color: 'text-mike', bg: 'bg-mike' },
  alex: { name: 'Alex', title: '工程师', color: 'text-alex', bg: 'bg-alex' },
};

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

function AgentTurn({ item }: { item: Extract<TimelineItem, { kind: 'agent' }> }) {
  const role = ROLES[item.role];
  const [stepsOpen, setStepsOpen] = useState(true);
  const [codeOpen, setCodeOpen] = useState(false);
  const fileCount = item.role === 'alex' ? (item.content.match(/^FILE:/gm) ?? []).length : 0;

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
            </div>
          ) : null
        ) : (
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
      </div>
    </div>
  );
}

export function AgentTheater({ items }: { items: TimelineItem[] }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [items]);

  return (
    <div ref={ref} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
      {items.map((item) => {
        switch (item.kind) {
          case 'user':
            return (
              <div key={item.id} className="flex justify-end">
                <div className="max-w-[88%] rounded-2xl rounded-br-md bg-brand px-3.5 py-2 text-[13.5px] leading-[21px] text-white">
                  <p className="whitespace-pre-wrap break-words">{item.content}</p>
                  {(item.references.length > 0 || item.attachments.length > 0) && (
                    <p className="mt-1 font-mono text-[11px] text-white/75">
                      {item.references.map((r) => `@${r}`).join(' ')}
                      {item.attachments.length > 0 && ` 📎 ${item.attachments.join('、')}`}
                    </p>
                  )}
                </div>
              </div>
            );
          case 'activity':
            return (
              <div key={item.id} className="flex items-center gap-2 text-[12px] text-et-subtle">
                <span className="h-px w-3 bg-et-line-strong" />
                {item.content}
              </div>
            );
          case 'error':
            return (
              <div key={item.id} className="flex gap-2 rounded-xl border border-danger/40 bg-danger/10 px-3 py-2 text-[12.5px] text-danger">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span className="whitespace-pre-wrap break-words">{item.content}</span>
              </div>
            );
          case 'usage':
            return (
              <div key={item.id} className="rounded-lg border border-et-line-soft bg-et-soft px-3 py-2 font-mono text-[11px] text-et-muted">
                本轮用量 {item.usage.estimated ? '≈ ' : ''}输入 {item.usage.promptTokens.toLocaleString()} · 输出{' '}
                {item.usage.completionTokens.toLocaleString()} · 合计 {item.usage.totalTokens.toLocaleString()} tokens
                {item.usage.estimated && <span className="text-et-subtle">（估算）</span>}
              </div>
            );
          default:
            return <AgentTurn key={item.id} item={item} />;
        }
      })}
    </div>
  );
}
