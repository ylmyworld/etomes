import { useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  AtSign,
  Blocks,
  FileText,
  GraduationCap,
  Hammer,
  ListChecks,
  MousePointerClick,
  Paperclip,
  Plug,
  Plus,
  Quote,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { EXPERTS, MODES, SKILLS, type RunMode } from '@/lib/etomes/presets';
import { ChevronDown, ShieldCheck } from 'lucide-react';
import {
  PERMISSION_LABELS,
  type Attachment,
  type ModeConfig,
  type ModePermission,
  type ProjectFile,
  type PromptContext,
  type RunRequest,
} from '@/lib/etomes/types';

const PERMISSION_OPTIONS: { id: ModePermission; name: string; desc: string }[] = [
  { id: 'manual', name: '手动审批', desc: '每次读写代码目录、执行命令前都要你确认（最安全）' },
  { id: 'auto', name: '自动审批', desc: '读取文件与写入项目目录自动放行，删除和执行命令仍需确认' },
  { id: 'full', name: '完全访问', desc: '目录内的读写与命令执行全部自动放行，请仅在可信环境使用' },
];
import { cn } from '@/lib/utils';
import { ConnectorsDialog } from './ConnectorsDialog';

const ALLOWED_EXT = new Set(
  'txt md markdown json csv tsv js jsx ts tsx css scss html yml yaml xml log py java go rs sql sh toml ini env'.split(' ')
);
const MAX_ATTACHMENTS = 3;
const MAX_FILE_BYTES = 512 * 1024;
const MAX_CHARS = 12_000;
const PREFS_KEY = 'etomes:input-prefs';

interface InputPrefs {
  mode: RunMode;
  expert: string | null;
  skills: string[];
}

/** Mode / expert / skills are shared by every input box so the choice survives page navigation. */
function loadPrefs(): InputPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as Partial<InputPrefs>;
    return {
      mode: raw.mode === 'build' ? 'build' : 'plan',
      expert: EXPERTS.some((e) => e.id === raw.expert) ? (raw.expert as string) : null,
      skills: Array.isArray(raw.skills) ? raw.skills.filter((s) => SKILLS.some((k) => k.id === s)) : [],
    };
  } catch {
    return { mode: 'plan', expert: null, skills: [] };
  }
}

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
  /** Current project mode; when provided, the permission control is shown in the toolbar. */
  projectMode?: ModeConfig;
  onProjectModeChange?: (next: ModeConfig) => void;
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
  projectMode,
  onProjectModeChange,
}: Props) {
  const [text, setText] = useState(initialValue);
  const [references, setReferences] = useState<string[]>([]);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<RunMode>(() => loadPrefs().mode);
  const [expert, setExpert] = useState<string | null>(() => loadPrefs().expert);
  const [skills, setSkills] = useState<string[]>(() => loadPrefs().skills);

  useEffect(() => {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ mode, expert, skills }));
    } catch {
      /* storage unavailable: keep in-memory selection */
    }
  }, [mode, expert, skills]);
  const [connectorsOpen, setConnectorsOpen] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const hero = variant === 'hero';
  const canSend = text.trim().length > 0 && !running;
  const expertMeta = EXPERTS.find((e) => e.id === expert);

  const toggleSkill = (id: string) =>
    setSkills((prev) => (prev.includes(id) ? prev.filter((s) => s !== id) : [...prev, id]));

  const send = () => {
    if (!canSend) return;
    onSubmit({ prompt: text.trim(), references, attachments, contexts, mode, expert, skills });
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
          <DropdownMenu>
            <DropdownMenuTrigger
              disabled={running}
              aria-label="更多功能"
              title="添加文件、模式、专家、技能、连接器"
              className="et-icon-btn data-[state=open]:bg-et-elev"
            >
              <Plus className="h-4 w-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-52 text-[13px]">
              <DropdownMenuItem
                disabled={attachments.length >= MAX_ATTACHMENTS}
                onSelect={() => fileInput.current?.click()}
              >
                <Paperclip className="mr-2 h-4 w-4" />
                添加文件
                <span className="ml-auto text-[11px] text-muted-foreground">
                  {attachments.length}/{MAX_ATTACHMENTS}
                </span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  {mode === 'plan' ? <ListChecks className="mr-2 h-4 w-4" /> : <Hammer className="mr-2 h-4 w-4" />}
                  模式
                  <span className="ml-auto pl-2 text-[11px] text-muted-foreground">
                    {MODES.find((m) => m.id === mode)?.name}
                  </span>
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="w-64">
                  <DropdownMenuRadioGroup value={mode} onValueChange={(v) => setMode(v as RunMode)}>
                    {MODES.map((m) => (
                      <DropdownMenuRadioItem key={m.id} value={m.id} className="items-start">
                        <div>
                          <div className="text-[13px]">{m.name}</div>
                          <div className="text-[11px] text-muted-foreground">{m.desc}</div>
                        </div>
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <GraduationCap className="mr-2 h-4 w-4" />
                  专家
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="w-64">
                  <DropdownMenuRadioGroup value={expert ?? 'none'} onValueChange={(v) => setExpert(v === 'none' ? null : v)}>
                    <DropdownMenuRadioItem value="none">不使用专家</DropdownMenuRadioItem>
                    {EXPERTS.map((e) => (
                      <DropdownMenuRadioItem key={e.id} value={e.id} className="items-start">
                        <div>
                          <div className="text-[13px]">{e.name}</div>
                          <div className="text-[11px] text-muted-foreground">{e.desc}</div>
                        </div>
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <Blocks className="mr-2 h-4 w-4" />
                  技能
                  {skills.length > 0 && (
                    <span className="ml-auto pl-2 text-[11px] text-muted-foreground">{skills.length}</span>
                  )}
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="w-64">
                  {SKILLS.map((s) => (
                    <DropdownMenuCheckboxItem
                      key={s.id}
                      checked={skills.includes(s.id)}
                      onCheckedChange={() => toggleSkill(s.id)}
                      onSelect={(e) => e.preventDefault()}
                      className="items-start"
                    >
                      <div>
                        <div className="text-[13px]">{s.name}</div>
                        <div className="text-[11px] text-muted-foreground">{s.desc}</div>
                      </div>
                    </DropdownMenuCheckboxItem>
                  ))}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => setConnectorsOpen(true)}>
                <Plug className="mr-2 h-4 w-4" />
                连接器
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <button
            type="button"
            disabled={running}
            onClick={() => setMode(mode === 'plan' ? 'build' : 'plan')}
            title={MODES.find((m) => m.id === mode)?.desc}
            className={cn(
              'inline-flex h-8 items-center gap-1 rounded-lg px-2 text-[12px] transition-colors disabled:opacity-40',
              mode === 'build' ? 'bg-alex/15 text-alex' : 'text-et-muted hover:bg-et-elev hover:text-et-fg'
            )}
          >
            {mode === 'plan' ? <ListChecks className="h-3.5 w-3.5" /> : <Hammer className="h-3.5 w-3.5" />}
            {mode === 'plan' ? '计划' : '构建'}
          </button>
          {projectMode && onProjectModeChange && projectMode.mode !== 'online' && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  disabled={running}
                  title={`操作权限：${PERMISSION_LABELS[projectMode.permission]}`}
                  className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-[12px] text-et-muted transition-colors hover:bg-et-elev hover:text-et-fg disabled:opacity-40"
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  {PERMISSION_LABELS[projectMode.permission]}
                  <ChevronDown className="h-3 w-3 text-et-subtle" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-64">
                {PERMISSION_OPTIONS.map((p) => (
                  <DropdownMenuCheckboxItem
                    key={p.id}
                    checked={projectMode.permission === p.id}
                    onCheckedChange={() => onProjectModeChange({ ...projectMode, permission: p.id })}
                    className="items-start"
                  >
                    <div>
                      <div className="text-[13px]">{p.name}</div>
                      <div className="text-[11px] text-muted-foreground">{p.desc}</div>
                    </div>
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {expertMeta && (
            <span className="inline-flex h-7 items-center gap-1 rounded-full bg-brand/10 px-2 text-[11.5px] text-brand">
              <GraduationCap className="h-3 w-3" />
              {expertMeta.name}
              <button type="button" aria-label="取消专家" onClick={() => setExpert(null)} className="hover:text-et-fg">
                <X className="h-3 w-3" />
              </button>
            </span>
          )}
          {SKILLS.filter((s) => skills.includes(s.id)).map((s) => (
            <span
              key={s.id}
              className="inline-flex h-7 items-center gap-1 rounded-full bg-cyanx/10 px-2 text-[11.5px] text-et-fg"
            >
              <Sparkles className="h-3 w-3" />
              {s.name}
              <button
                type="button"
                aria-label={`取消技能 ${s.name}`}
                onClick={() => toggleSkill(s.id)}
                className="text-et-subtle hover:text-et-fg"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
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
      <ConnectorsDialog open={connectorsOpen} onOpenChange={setConnectorsOpen} />
      {!hero && <p className="mt-1.5 text-center text-[11px] text-et-subtle">生成内容由 AI 产生，请自行判断</p>}
    </div>
  );
}
