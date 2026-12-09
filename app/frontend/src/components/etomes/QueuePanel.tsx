import { Clock, Send, X } from 'lucide-react';
import type { RunRequest } from '@/lib/etomes/types';

export interface QueuedItem {
  id: string;
  req: RunRequest;
}

interface Props {
  items: QueuedItem[];
  onSendNow: (id: string) => void;
  onRemove: (id: string) => void;
}

/** Prompts typed while a run is in flight; they are sent in order or immediately on demand. */
export function QueuePanel({ items, onSendNow, onRemove }: Props) {
  if (!items.length) return null;
  return (
    <div className="mb-2 space-y-1.5">
      <p className="flex items-center gap-1.5 px-1 text-[11px] text-et-subtle">
        <Clock className="h-3 w-3" />
        队列中 {items.length} 条，当前任务完成后依次发送
      </p>
      {items.map((item, i) => (
        <div
          key={item.id}
          className="flex items-start gap-2 rounded-xl border border-dashed border-et-line bg-et-soft px-2.5 py-2"
        >
          <span className="mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full bg-et-elev font-mono text-[10px] text-et-muted">
            {i + 1}
          </span>
          <p className="min-w-0 flex-1 whitespace-pre-wrap break-words text-[12px] leading-5 text-et-muted">
            {item.req.prompt}
          </p>
          <button
            type="button"
            onClick={() => onSendNow(item.id)}
            title="立即发送（会中断当前任务）"
            className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md bg-brand px-2 text-[11px] font-medium text-white hover:opacity-90"
          >
            <Send className="h-3 w-3" />
            立即发送
          </button>
          <button
            type="button"
            onClick={() => onRemove(item.id)}
            aria-label="移出队列"
            title="移出队列"
            className="mt-0.5 shrink-0 text-et-subtle hover:text-danger"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
