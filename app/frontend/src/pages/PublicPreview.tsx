import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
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
    <div className="h-screen w-screen">
      <PreviewFrame versionId={app.latestVersion.id} files={app.latestVersion.files} />
    </div>
  );
}
