import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Folder, Loader2, MoreHorizontal, Plus, Star, StarOff, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { AppSidebar } from '@/components/etomes/AppSidebar';
import { TopBarShell } from '@/components/etomes/Workspace';
import { errorMessage, notifyAppsChanged, studioApi } from '@/lib/etomes/api';
import { formatDateTime } from '@/lib/etomes/time';
import type { AppRecord, FolderRecord } from '@/lib/etomes/types';
import { cn } from '@/lib/utils';

type Tab = 'all' | 'favorite';

export default function Projects() {
  const [apps, setApps] = useState<AppRecord[]>([]);
  const [folders, setFolders] = useState<FolderRecord[]>([]);
  const [tab, setTab] = useState<Tab>('all');
  const [loading, setLoading] = useState(true);
  const navigate = useNavigate();

  const refresh = useCallback(async () => {
    try {
      const [a, f] = await Promise.all([
        studioApi<AppRecord[]>('/apps'),
        studioApi<FolderRecord[]>('/folders'),
      ]);
      setApps(a);
      setFolders(f);
    } catch (error) {
      toast.error('加载项目失败', { description: errorMessage(error) });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
    window.addEventListener('etomes:apps-changed', refresh);
    return () => window.removeEventListener('etomes:apps-changed', refresh);
  }, [refresh]);

  const list = useMemo(() => (tab === 'favorite' ? apps.filter((a) => a.favorite) : apps), [apps, tab]);
  const folderName = (id: number | null) => folders.find((f) => f.id === id)?.name;

  const toggleFavorite = async (app: AppRecord) => {
    try {
      await studioApi(`/apps/${app.id}`, 'PATCH', { favorite: !app.favorite });
      notifyAppsChanged();
    } catch (error) {
      toast.error('操作失败', { description: errorMessage(error) });
    }
  };

  const removeApp = async (app: AppRecord) => {
    if (!window.confirm(`确定删除「${app.title}」吗？其所有版本与记忆将被永久删除。`)) return;
    try {
      await studioApi(`/apps/${app.id}`, 'DELETE');
      toast.success('已删除');
      notifyAppsChanged();
    } catch (error) {
      toast.error('删除失败', { description: errorMessage(error) });
    }
  };

  return (
    <div className="flex h-screen overflow-hidden bg-et-bg text-et-fg">
      <AppSidebar activeAppId={null} className="hidden md:flex" />
      <main className="flex min-w-0 flex-1 flex-col">
        <TopBarShell>
          <h1 className="text-[14px] font-medium">项目</h1>
        </TopBarShell>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-8 md:px-10">
          <div className="mx-auto max-w-6xl">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-[26px] font-semibold tracking-[-0.02em]">项目</h2>
              <Link
                to="/"
                className="ml-auto inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand px-3.5 text-[13px] font-medium text-white hover:opacity-90"
              >
                <Plus className="h-4 w-4" />
                新建应用
              </Link>
            </div>

            <div className="mt-5 inline-flex rounded-full bg-et-soft p-1 text-[13px]" role="tablist" aria-label="项目筛选">
              {(
                [
                  ['all', `全部${apps.length ? ` ${apps.length}` : ''}`],
                  ['favorite', `已收藏${apps.filter((a) => a.favorite).length ? ` ${apps.filter((a) => a.favorite).length}` : ''}`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={tab === key}
                  onClick={() => setTab(key)}
                  className={cn(
                    'rounded-full px-4 py-1.5 transition-colors',
                    tab === key ? 'bg-et-elev text-et-fg' : 'text-et-muted hover:text-et-fg'
                  )}
                >
                  {label}
                </button>
              ))}
            </div>

            {loading ? (
              <div className="mt-16 grid place-items-center text-[13px] text-et-muted">
                <span className="inline-flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  正在加载项目…
                </span>
              </div>
            ) : list.length === 0 ? (
              <div className="mt-16 text-center">
                <p className="text-[14px] text-et-muted">
                  {tab === 'favorite' ? '还没有收藏的项目' : '还没有项目，先描述一个想法试试'}
                </p>
                <Link to="/" className="mt-3 inline-block text-[13px] text-brand hover:underline">
                  去新建应用 →
                </Link>
              </div>
            ) : (
              <div className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                {list.map((app) => (
                  <div
                    key={app.id}
                    className="group overflow-hidden rounded-xl border border-et-line bg-et-card transition-colors hover:border-et-line-strong"
                  >
                    <button
                      type="button"
                      onClick={() => navigate(`/studio/${app.id}`)}
                      className="block w-full px-4 pt-4 text-left"
                    >
                      <div className="grid h-36 place-items-center rounded-lg border border-et-line-soft bg-et-soft px-5 text-center">
                        <span className="line-clamp-3 text-[13px] leading-5 text-et-muted">{app.prompt.split('\n')[0]}</span>
                      </div>
                    </button>
                    <div className="flex items-start gap-2 px-4 py-3">
                      <button
                        type="button"
                        onClick={() => navigate(`/studio/${app.id}`)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[14px] font-medium">{app.title}</span>
                          {app.favorite && <Star className="h-3.5 w-3.5 shrink-0 fill-mike text-mike" />}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 font-mono text-[11.5px] text-et-subtle">
                          <span className="text-brand">v{app.latestIteration}</span>
                          <span>{formatDateTime(app.updatedAt)}</span>
                          {folderName(app.folderId) && (
                            <span className="inline-flex items-center gap-1">
                              <Folder className="h-3 w-3" />
                              {folderName(app.folderId)}
                            </span>
                          )}
                        </div>
                      </button>
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          aria-label={`${app.title} 更多操作`}
                          className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-et-subtle hover:bg-et-elev hover:text-et-fg"
                        >
                          <MoreHorizontal className="h-4 w-4" />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-44">
                          <DropdownMenuItem onSelect={() => toggleFavorite(app)}>
                            {app.favorite ? <StarOff className="mr-2 h-4 w-4" /> : <Star className="mr-2 h-4 w-4" />}
                            {app.favorite ? '取消收藏' : '收藏'}
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => window.open(`/preview/${app.id}`, '_blank', 'noopener')}>
                            打开公开预览
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem onSelect={() => removeApp(app)} className="text-danger focus:text-danger">
                            <Trash2 className="mr-2 h-4 w-4" />
                            删除
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
