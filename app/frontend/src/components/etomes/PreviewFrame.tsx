import { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { PREVIEW_SANDBOX, getPreview } from '@/lib/etomes/preview';
import type { ProjectFile } from '@/lib/etomes/types';
import { cn } from '@/lib/utils';

interface Props {
  versionId: number;
  files: ProjectFile[];
  reloadKey?: number;
  className?: string;
  onError?: (versionId: number, message: string) => void;
}

export function PreviewFrame({ versionId, files, reloadKey = 0, className, onError }: Props) {
  const [html, setHtml] = useState<string | null>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const onErrorRef = useRef(onError);
  const filesRef = useRef(files);
  onErrorRef.current = onError;
  filesRef.current = files;

  useEffect(() => {
    let alive = true;
    setHtml(null);
    getPreview(versionId, filesRef.current).then((result) => {
      if (!alive) return;
      setHtml(result.html);
      if ('diagnostics' in result) {
        onErrorRef.current?.(versionId, `预览构建失败：\n${result.diagnostics.join('\n')}`);
      }
    });
    return () => {
      alive = false;
    };
  }, [versionId]);

  useEffect(() => {
    const handler = (event: MessageEvent) => {
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) return;
      const data = event.data as { __etomes?: boolean; type?: string; message?: string } | null;
      if (!data || data.__etomes !== true || typeof data.message !== 'string') return;
      onErrorRef.current?.(versionId, `运行时错误：\n${data.message}`);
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
          key={`${versionId}-${reloadKey}`}
          ref={iframeRef}
          title="应用预览"
          sandbox={PREVIEW_SANDBOX}
          srcDoc={html}
          className="h-full w-full border-0 bg-white"
        />
      )}
    </div>
  );
}
