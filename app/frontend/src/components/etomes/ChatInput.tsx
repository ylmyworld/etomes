import { useRef, useState } from 'react';
import { ArrowUp, AtSign, FileText, MousePointerClick, Paperclip, Quote, Square, X } from 'lucide-react';
import { toast } from 'sonner';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import type { Attachment, ProjectFile, PromptContext, RunRequest } from '@/lib/etomes/types';
import { cn } from '@/lib/utils';

const ALLOWED_EXT = new Set(
  'txt md markdown json csv tsv js jsx ts tsx css scss html yml yaml xml log py java go rs sql sh toml ini env'.split(' ')
);
const MAX_ATTACHMENTS = 3;
const MAX_FILE_BYTES = 512 * 1024;
const MAX_CHARS = 12_000;

interface Props {
  variant: 'hero' | 'dock';
  running: boolean;
  files?: ProjectFile[];
  initialValue?: string;
  contexts?: PromptContext[];
  onRemoveContext?: (id: string) => void;
  onClearContexts?: () => void;
  onSubmit: (req: RunRequest) => void;
  onStop: () => void;
}

export function ChatInput({
  variant,
  running,
  files = [],
  initialValue = '',
  contexts = [],
  onRemoveContext,
  onClearContexts,
  onSubmit,
  onStop,
}: Props) {
  const [text, setText] = useState(initialValue);
  const [references, setReferences] = useState<string[]>([]);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const hero = variant === 'hero';
  const canSend = text.trim().length > 0 && !running;

  const send = () => {
    if (!canSend) return;
    onSubmit({ prompt: text.trim(), references, attachments, contexts });
    onClearContexts?.();
    setText('');
    setReferences([]);
    setAttachments([]);
    setError(null);
  };

  const addFiles = async (list: FileList | null) => {
    if (!list) return;
    const next = [...attachments];
    const skipped: string[] = [];
    for (const file of Array.from(list)) {
      const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
      if (next.length >= MAX_ATTACHMENTS) {
        skipped.push(`${file.name}（最多 ${MAX_ATTACHMENTS} 个附件）`);
        continue;
      }
      if (!ALLOWED_EXT.has(ext)) {
        skipped.push(`${file.name}（仅支持文本 / 代码文件）`);
        continue;
      }
      if (file.size > MAX_FILE_BYTES) {
        skipped.push(`${file.name}（超过 512KB）`);
        continue;
      }
      if (next.some((a) => a.name === file.name)) continue;
      const content = (await file.text()).slice(0, MAX_CHARS);
      next.push({ name: file.name.slice(0, 120), content });
    }
    setAttachments(next);
    if (skipped.length) {
      setError(`已跳过：${skipped.join('；')}`);
      toast.warning('部分附件未添加', { description: skipped.join('；') });
    } else setError(null);
    if (fileInput.current) fileInput.current.value = '';
  };

  const toggleRef = (path: string) =>
    setReferences((prev) => (prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path].slice(0, 8)));

  const chips = references.length > 0 || attachments.length > 0 || contexts.length > 0;

  return (
    <div>
      <div
        className={cn(
          'border border-et-line bg-et-card transition-colors focus-within:border-et-line-strong',
          hero ? 'rounded-[20px] p-4 shadow-[0_8px_40px_rgba(0,0,0,0.18)]' : 'rounded-2xl p-2.5'
        )}
      >
        {chips && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {contexts.map((c) => (
              <span
                key={c.id}
                title={c.content}
                className="inline-flex max-w-full items-center gap-1 rounded-full border border-cyanx/40 bg-cyanx/10 px-2 py-0.5 text-[11px] text-et-fg"
              >
                {c.kind === 'quote' ? <Quote className="h-3 w-3 shrink-0" /> : <MousePointerClick className="h-3 w-3 shrink-0" />}
                <span className="truncate">{c.label}</span>
                <button
                  type="button"
                  aria-label={`移除引用 ${c.label}`}
                  onClick={() => onRemoveContext?.(c.id)}
                  className="shrink-0 text-et-subtle hover:text-et-fg"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
            {references.map((p) => (
              <span key={p} className="inline-flex items-center gap-1 rounded-full border border-brand/40 bg-brand/10 px-2 py-0.5 font-mono text-[11px] text-et-fg">
                @{p}
                <button type="button" aria-label={`移除引用 ${p}`} onClick={() => toggleRef(p)} className="text-et-subtle hover:text-et-fg">
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
            {attachments.map((a) => (
              <span key={a.name} className="inline-flex items-center gap-1 rounded-full border border-et-line bg-et-elev px-2 py-0.5 text-[11px] text-et-fg">
                <FileText className="h-3 w-3 text-et-muted" />
                {a.name}
                <span className="font-mono text-et-subtle">{a.content.length} 字</span>
                <button
                  type="button"
                  aria-label={`移除附件 ${a.name}`}
                  onClick={() => setAttachments((prev) => prev.filter((x) => x.name !== a.name))}
                  className="text-et-subtle hover:text-et-fg"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        )}
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
          rows={hero ? 3 : 2}
          placeholder={hero ? '描述你想做的应用，例如：一个带计分的贪吃蛇小游戏…' : '继续描述你想修改的地方…'}
          aria-label="需求输入"
          className={cn(
            'w-full resize-none bg-transparent text-et-fg outline-none placeholder:text-et-subtle',
            hero ? 'min-h-[88px] text-[15px] leading-6' : 'max-h-40 min-h-[44px] px-1 text-[14px] leading-[22px]'
          )}
        />
        <div className="mt-1 flex items-center gap-1">
          <input
            ref={fileInput}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => addFiles(e.target.files)}
            accept={[...ALLOWED_EXT].map((x) => `.${x}`).join(',')}
          />
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            disabled={running || attachments.length >= MAX_ATTACHMENTS}
            aria-label="添加附件"
            title="添加文本 / 代码附件（最多 3 个，单个 ≤512KB）"
            className="et-icon-btn"
          >
            <Paperclip className="h-4 w-4" />
          </button>
          {files.length > 1 && (
            <Popover>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  disabled={running}
                  className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-[12px] text-et-muted hover:bg-et-elev hover:text-et-fg disabled:opacity-40"
                >
                  <AtSign className="h-3.5 w-3.5" />
                  引用
                </button>
              </PopoverTrigger>
              <PopoverContent align="start" className="max-h-72 w-72 overflow-y-auto p-1">
                <p className="px-2 py-1.5 text-[11px] text-et-subtle">选择要重点修改的文件（最多 8 个）</p>
                {files.map((f) => (
                  <label key={f.path} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 font-mono text-[12px] hover:bg-accent">
                    <input type="checkbox" checked={references.includes(f.path)} onChange={() => toggleRef(f.path)} className="accent-[#7c6cff]" />
                    <span className="truncate">{f.path}</span>
                  </label>
                ))}
              </PopoverContent>
            </Popover>
          )}
          <div className="flex-1" />
          {running ? (
            <button
              type="button"
              onClick={onStop}
              aria-label="停止生成"
              title="停止生成"
              className="grid h-8 w-8 place-items-center rounded-lg bg-et-fg text-et-bg hover:opacity-90"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
            </button>
          ) : (
            <button
              type="button"
              onClick={send}
              disabled={!canSend}
              aria-label="发送"
              title="发送（Enter）"
              className="grid h-8 w-8 place-items-center rounded-lg bg-brand text-white transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              <ArrowUp className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
      {error && <p className="mt-1.5 px-1 text-[12px] text-danger">{error}</p>}
      {!hero && <p className="mt-1.5 text-center text-[11px] text-et-subtle">生成内容由 AI 产生，请自行判断</p>}
    </div>
  );
}
