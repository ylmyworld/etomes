import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { PREVIEW_SANDBOX, buildDraftPreview, getPreview } from '@/lib/etomes/preview';
import type { ProjectFile } from '@/lib/etomes/types';
import { cn } from '@/lib/utils';

export type EditorMode = 'off' | 'select' | 'text';

export type EditorEvent =
  | { type: 'element-selected'; tag: string; text: string; html: string; selector: string }
  | { type: 'text-edited'; oldText: string; newText: string }
  | { type: 'text-edit-unsupported' };

interface Props {
  versionId: number;
  files: ProjectFile[];
  reloadKey?: number;
  className?: string;
  editorMode?: EditorMode;
  onError?: (versionId: number, message: string) => void;
  /** Fired when a saved version builds cleanly, so automatic healing can reset its budget. */
  onRendered?: (versionId: number) => void;
  onEditorEvent?: (event: EditorEvent) => void;
  /** Unsaved local edits: rebuilt in the browser without caching, and errors never trigger AI auto-fix. */
  draftFiles?: ProjectFile[] | null;
}

export function PreviewFrame({
  versionId,
  files,
  reloadKey = 0,
  className,
  editorMode = 'off',
  onError,
  onRendered,
  onEditorEvent,
  draftFiles = null,
}: Props) {
  const draftRef = useRef(draftFiles);
  draftRef.current = draftFiles;
  const [html, setHtml] = useState<string | null>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const onErrorRef = useRef(onError);
  const onRenderedRef = useRef(onRendered);
  const onEditorRef = useRef(onEditorEvent);
  const filesRef = useRef(files);
  const modeRef = useRef(editorMode);
  onErrorRef.current = onError;
  onRenderedRef.current = onRendered;
  onEditorRef.current = onEditorEvent;
  filesRef.current = files;
  modeRef.current = editorMode;

  const postMode = useCallback(() => {
    iframeRef.current?.contentWindow?.postMessage({ __etomesEditor: true, mode: modeRef.current }, '*');
  }, []);

  useEffect(() => {
    let alive = true;
    setHtml(null);
    const job = draftFiles ? buildDraftPreview(draftFiles) : getPreview(versionId, filesRef.current);
    job.then((result) => {
      if (!alive) return;
      setHtml(result.html);
      if ('diagnostics' in result) {
        if (!draftFiles) onErrorRef.current?.(versionId, `预览构建失败：\n${result.diagnostics.join('\n')}`);
      } else if (!draftFiles) {
        onRenderedRef.current?.(versionId);
      }
    });
    return () => {
      alive = false;
    };
  }, [versionId, draftFiles]);

  useEffect(() => {
    postMode();
  }, [editorMode, postMode]);

  useEffect(() => {
    const handler = (event: MessageEvent) => {
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) return;
      const data = event.data as Record<string, unknown> | null;
      if (!data || data.__etomes !== true) return;
      const str = (key: string) => (typeof data[key] === 'string' ? (data[key] as string) : '');
      switch (data.type) {
        case 'runtime-error':
          if (str('message') && !draftRef.current) onErrorRef.current?.(versionId, `运行时错误：\n${str('message')}`);
          break;
        case 'element-selected':
          onEditorRef.current?.({
            type: 'element-selected',
            tag: str('tag'),
            text: str('text'),
            html: str('html'),
            selector: str('selector'),
          });
          break;
        case 'text-edited':
          if (str('oldText') && str('newText')) {
            onEditorRef.current?.({ type: 'text-edited', oldText: str('oldText'), newText: str('newText') });
          }
          break;
        case 'text-edit-unsupported':
          onEditorRef.current?.({ type: 'text-edit-unsupported' });
          break;
      }
    };
    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, [versionId]);

  return (
    <div className={cn('relative h-full w-full bg-white', className)}>
      {html === null ? (
        <div className="absolute inset-0 grid place-items-center text-[13px] text-zinc-500">
          <span className="inline-flex items-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在构建预览…
          </span>
        </div>
      ) : (
        <iframe
          key={`${versionId}-${reloadKey}-${draftFiles ? 'draft' : 'saved'}`}
          ref={iframeRef}
          title="应用预览"
          sandbox={PREVIEW_SANDBOX}
          srcDoc={html}
          onLoad={postMode}
          className="h-full w-full border-0 bg-white"
        />
      )}
    </div>
  );
}
