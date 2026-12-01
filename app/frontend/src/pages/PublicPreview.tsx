import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { ExternalLink, Loader2 } from 'lucide-react';
import { PreviewFrame } from '@/components/etomes/PreviewFrame';
import { errorMessage, studioApi } from '@/lib/etomes/api';
import type { AppRecord } from '@/lib/etomes/types';

export default function PublicPreview() {
  const { id } = useParams();
  const [app, setApp] = useState<AppRecord | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const appId = Number(id);
    if (!Number.isInteger(appId) || appId <= 0) {
      setError('404 · 应用不存在');
      return;
    }
    studioApi<AppRecord>(`/apps/${appId}`)
      .then((data) => {
        if (!data.latestVersion) setError('404 · 该应用没有可用版本');
        else {
          setApp(data);
          document.title = data.title;
        }
      })
      .catch((e) => setError(errorMessage(e).includes('不存在') ? '404 · 应用不存在' : errorMessage(e)));
  }, [id]);

  if (error) {
    return <div className="grid h-screen place-items-center bg-et-bg text-[15px] text-et-muted">{error}</div>;
  }
  if (!app?.latestVersion) {
    return (
      <div className="grid h-screen place-items-center bg-white text-[13px] text-zinc-500">
        <Loader2 className="h-5 w-5 animate-spin" />
      </div>
    );
  }
  return (
    <div className="flex h-screen w-screen flex-col bg-et-bg">
      <header className="flex h-10 shrink-0 items-center gap-2 border-b border-et-line-soft px-3">
        <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-brand text-[11px] font-bold text-white">
          E
        </span>
        <span className="truncate text-[13px] font-medium text-et-fg">{app.title}</span>
        <span className="shrink-0 rounded-full bg-brand/15 px-1.5 font-mono text-[10.5px] text-brand">
          v{app.latestIteration}
        </span>
        <a
          href="/"
          className="ml-auto inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-[12px] text-et-muted hover:bg-et-elev hover:text-et-fg"
        >
          由 Etomes 生成
          <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </header>
      <div className="min-h-0 flex-1">
        <PreviewFrame versionId={app.latestVersion.id} files={app.latestVersion.files} />
      </div>
    </div>
  );
}
