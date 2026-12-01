import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  ChevronDown,
  ChevronRight,
  Folder,
  FolderInput,
  FolderMinus,
  FolderPlus,
  Home,
  LayoutGrid,
  LayoutPanelLeft,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  Star,
  StarOff,
  Trash2,
  User,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { errorMessage, notifyAppsChanged, studioApi } from '@/lib/etomes/api';
import { formatDateTime } from '@/lib/etomes/time';
import type { AppRecord, FolderRecord } from '@/lib/etomes/types';
import { cn } from '@/lib/utils';

interface Props {
  activeAppId: number | null;
  className?: string;
}

export function Logo() {
  return (
    <Link to="/" className="flex items-center gap-2 px-1" aria-label="Etomes 首页">
      <span className="grid h-7 w-7 place-items-center rounded-lg bg-brand text-[13px] font-bold text-white">E</span>
      <span className="text-[15px] font-semibold tracking-tight text-et-fg">Etomes</span>
    </Link>
  );
}

const NAV_ITEMS = [
  { to: '/', label: '首页', icon: Home },
  { to: '/projects', label: '项目', icon: LayoutPanelLeft },
  { to: '/templates', label: '模板库', icon: LayoutGrid },
];

const RAIL_KEY = 'etomes:sidebar-rail';

export function AppSidebar({ activeAppId, className }: Props) {
  const [rail, setRail] = useState(() => localStorage.getItem(RAIL_KEY) === '1');
  const [apps, setApps] = useState<AppRecord[]>([]);
  const [folders, setFolders] = useState<FolderRecord[]>([]);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [openFolders, setOpenFolders] = useState<Record<number, boolean>>({});
  const [renamingId, setRenamingId] = useState<number | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [folderName, setFolderName] = useState('');
  const location = useLocation();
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
      toast.error('加载应用列表失败', { description: errorMessage(error) });
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh, location.pathname]);

  useEffect(() => {
    localStorage.setItem(RAIL_KEY, rail ? '1' : '0');
  }, [rail]);

  useEffect(() => {
    window.addEventListener('etomes:apps-changed', refresh);
    return () => window.removeEventListener('etomes:apps-changed', refresh);
  }, [refresh]);

  const patch = async (app: AppRecord, data: Partial<{ title: string; favorite: boolean; folderId: number | null }>) => {
    try {
      await studioApi(`/apps/${app.id}`, 'PATCH', data);
      if (data.title) {
        window.dispatchEvent(new CustomEvent('etomes:app-renamed', { detail: { id: app.id, title: data.title } }));
      }
      notifyAppsChanged();
    } catch (error) {
      toast.error('操作失败', { description: errorMessage(error) });
    }
  };

  const createFolder = async (name: string): Promise<FolderRecord | null> => {
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 40) {
      toast.error('文件夹名称需为 1–40 字');
      return null;
    }
    try {
      const folder = await studioApi<FolderRecord>('/folders', 'POST', { name: trimmed });
      setOpenFolders((prev) => ({ ...prev, [folder.id]: true }));
      return folder;
    } catch (error) {
      toast.error('创建文件夹失败', { description: errorMessage(error) });
      return null;
    }
  };

  const submitNewFolder = async () => {
    const folder = await createFolder(folderName);
    if (folder) {
      setCreatingFolder(false);
      setFolderName('');
      refresh();
    }
  };

  const moveToNewFolder = async (app: AppRecord, name: string) => {
    const folder = await createFolder(name);
    if (folder) await patch(app, { folderId: folder.id });
  };

  const removeApp = async (app: AppRecord) => {
    if (!window.confirm(`确定删除「${app.title}」吗？其所有版本与记忆将被永久删除。`)) return;
    try {
      await studioApi(`/apps/${app.id}`, 'DELETE');
      toast.success('已删除');
      if (app.id === activeAppId) navigate('/');
      notifyAppsChanged();
    } catch (error) {
      toast.error('删除失败', { description: errorMessage(error) });
    }
  };

  const submitRename = async (app: AppRecord) => {
    const title = renameValue.trim();
    if (!title || title.length > 60) {
      toast.error('标题需为 1–60 字');
      return;
    }
    setRenamingId(null);
    if (title !== app.title) await patch(app, { title });
  };

  const renderApp = (app: AppRecord) => {
    const active = app.id === activeAppId;
    if (renamingId === app.id) {
      return (
        <div key={app.id} className="px-2 py-1">
          <input
            autoFocus
            value={renameValue}
            maxLength={60}
            onChange={(e) => setRenameValue(e.target.value)}
            onBlur={() => setRenamingId(null)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submitRename(app);
              if (e.key === 'Escape') setRenamingId(null);
            }}
            aria-label="重命名应用"
            className="w-full rounded-md border border-brand bg-et-card px-2 py-1 text-[13px] text-et-fg outline-none"
          />
        </div>
      );
    }
    return (
      <div
        key={app.id}
        className={cn(
          'group relative flex items-center rounded-lg pr-1 transition-colors',
          active ? 'bg-et-elev' : 'hover:bg-et-card'
        )}
      >
        <Link to={`/studio/${app.id}`} className="min-w-0 flex-1 px-2.5 py-1.5">
          <div className={cn('truncate text-[13px]', active ? 'font-medium text-et-fg' : 'text-et-muted')}>
            {app.title}
          </div>
          <div className="truncate font-mono text-[11px] text-et-subtle">
            <span className={active ? 'text-brand' : undefined}>v{app.latestIteration}</span> · {formatDateTime(app.updatedAt)}
          </div>
        </Link>
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label={`${app.title} 更多操作`}
            className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-et-subtle opacity-0 hover:bg-et-line hover:text-et-fg focus:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100"
          >
            <MoreHorizontal className="h-4 w-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-48">
            <DropdownMenuItem onSelect={() => patch(app, { favorite: !app.favorite })}>
              {app.favorite ? <StarOff className="mr-2 h-4 w-4" /> : <Star className="mr-2 h-4 w-4" />}
              {app.favorite ? '取消收藏' : '收藏'}
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => {
                setRenameValue(app.title);
                setTimeout(() => setRenamingId(app.id), 0);
              }}
            >
              <Pencil className="mr-2 h-4 w-4" />
              重命名
            </DropdownMenuItem>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <FolderInput className="mr-2 h-4 w-4" />
                移动到文件夹
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-44">
                {folders.map((f) => (
                  <DropdownMenuItem key={f.id} disabled={app.folderId === f.id} onSelect={() => patch(app, { folderId: f.id })}>
                    <Folder className="mr-2 h-4 w-4" />
                    <span className="truncate">{f.name}</span>
                  </DropdownMenuItem>
                ))}
                {folders.length > 0 && <DropdownMenuSeparator />}
                <DropdownMenuItem
                  onSelect={() => {
                    const name = window.prompt('新文件夹名称（1–40 字）');
                    if (name !== null) moveToNewFolder(app, name);
                  }}
                >
                  <FolderPlus className="mr-2 h-4 w-4" />
                  新建文件夹并移动
                </DropdownMenuItem>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            {app.folderId !== null && (
              <DropdownMenuItem onSelect={() => patch(app, { folderId: null })}>
                <FolderMinus className="mr-2 h-4 w-4" />
                移出文件夹
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={() => moveToNewFolder(app, app.title.slice(0, 40))}>
              <FolderPlus className="mr-2 h-4 w-4" />
              转为文件夹
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => removeApp(app)} className="text-danger focus:text-danger">
              <Trash2 className="mr-2 h-4 w-4" />
              删除
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    );
  };

  const section = (key: string, label: string, body: React.ReactNode, action?: React.ReactNode) => (
    <div className="mt-4">
      <div className="flex items-center justify-between px-2.5 pb-1">
        <button
          type="button"
          onClick={() => setCollapsed((p) => ({ ...p, [key]: !p[key] }))}
          className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-wider text-et-subtle hover:text-et-muted"
        >
          {collapsed[key] ? <ChevronRight className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          {label}
        </button>
        {action}
      </div>
      {!collapsed[key] && <div className="space-y-0.5">{body}</div>}
    </div>
  );

  const loose = apps.filter((a) => a.folderId === null);
  const empty = (text: string) => <p className="px-2.5 py-1 text-[12px] text-et-subtle">{text}</p>;
  const isNavActive = (to: string) =>
    to === '/' ? location.pathname === '/' && activeAppId === null : location.pathname === to;

  if (rail) {
    return (
      <aside
        className={cn('w-14 shrink-0 flex-col items-center border-r border-et-line-soft bg-et-soft', className)}
      >
        <div className="flex h-12 items-center justify-center">
          <Link
            to="/"
            aria-label="Etomes 首页"
            className="grid h-7 w-7 place-items-center rounded-lg bg-brand text-[13px] font-bold text-white"
          >
            E
          </Link>
        </div>
        <button
          type="button"
          onClick={() => setRail(false)}
          aria-label="展开侧边栏"
          title="展开侧边栏"
          className="grid h-8 w-8 place-items-center rounded-lg text-et-subtle hover:bg-et-card hover:text-et-fg"
        >
          <PanelLeftOpen className="h-4 w-4" />
        </button>
        <nav className="mt-1 flex flex-col items-center gap-1" aria-label="主导航">
          {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
            <Link
              key={to}
              to={to}
              aria-label={label}
              title={label}
              className={cn(
                'grid h-8 w-8 place-items-center rounded-lg transition-colors',
                isNavActive(to) ? 'bg-et-elev text-et-fg' : 'text-et-muted hover:bg-et-card hover:text-et-fg'
              )}
            >
              <Icon className="h-4 w-4" />
            </Link>
          ))}
        </nav>
        <div className="min-h-0 flex-1" />
        <div className="flex w-full justify-center border-t border-et-line-soft py-2.5">
          <span
            title="本地工作区 · 单机模式"
            className="grid h-7 w-7 place-items-center rounded-full bg-et-elev text-et-muted"
          >
            <User className="h-3.5 w-3.5" />
          </span>
        </div>
      </aside>
    );
  }

  return (
    <aside className={cn('w-[232px] shrink-0 flex-col border-r border-et-line-soft bg-et-soft', className)}>
      <div className="flex h-12 items-center px-3">
        <Logo />
        <button
          type="button"
          onClick={() => setRail(true)}
          aria-label="收起侧边栏"
          title="收起侧边栏"
          className="ml-auto grid h-7 w-7 place-items-center rounded-md text-et-subtle hover:bg-et-card hover:text-et-fg"
        >
          <PanelLeftClose className="h-4 w-4" />
        </button>
      </div>
      <nav className="space-y-0.5 px-2" aria-label="主导航">
        {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
          <Link
            key={to}
            to={to}
            className={cn(
              'flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] transition-colors',
              isNavActive(to) ? 'bg-et-elev text-et-fg' : 'text-et-muted hover:bg-et-card hover:text-et-fg'
            )}
          >
            <Icon className="h-4 w-4" />
            {label}
            {to === '/projects' && apps.length > 0 && (
              <span className="ml-auto font-mono text-[11px] text-et-subtle">{apps.length}</span>
            )}
          </Link>
        ))}
      </nav>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
        {section(
          'folders',
          '文件夹',
          <>
            {creatingFolder && (
              <div className="px-2 py-1">
                <input
                  autoFocus
                  value={folderName}
                  maxLength={40}
                  placeholder="文件夹名称，回车确认"
                  onChange={(e) => setFolderName(e.target.value)}
                  onBlur={() => !folderName && setCreatingFolder(false)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') submitNewFolder();
                    if (e.key === 'Escape') {
                      setCreatingFolder(false);
                      setFolderName('');
                    }
                  }}
                  aria-label="新文件夹名称"
                  className="w-full rounded-md border border-brand bg-et-card px-2 py-1 text-[13px] text-et-fg outline-none placeholder:text-et-subtle"
                />
              </div>
            )}
            {folders.length === 0 && !creatingFolder && empty('暂无文件夹')}
            {folders.map((f) => {
              const inside = apps.filter((a) => a.folderId === f.id);
              const open = openFolders[f.id] ?? false;
              return (
                <div key={f.id}>
                  <button
                    type="button"
                    onClick={() => setOpenFolders((p) => ({ ...p, [f.id]: !open }))}
                    className="flex w-full items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-left text-[13px] text-et-muted hover:bg-et-card hover:text-et-fg"
                  >
                    {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                    <Folder className="h-3.5 w-3.5" />
                    <span className="flex-1 truncate">{f.name}</span>
                    <span className="font-mono text-[11px] text-et-subtle">{inside.length}</span>
                  </button>
                  {open && (
                    <div className="ml-3 border-l border-et-line pl-1">
                      {inside.length ? inside.map(renderApp) : empty('文件夹为空')}
                    </div>
                  )}
                </div>
              );
            })}
          </>,
          <button
            type="button"
            onClick={() => setCreatingFolder(true)}
            aria-label="新建文件夹"
            title="新建文件夹"
            className="grid h-5 w-5 place-items-center rounded text-et-subtle hover:bg-et-card hover:text-et-fg"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        )}
        {section('recent', '最近', loose.length ? loose.map(renderApp) : empty('生成的应用会出现在这里'))}
      </div>

      <div className="flex items-center gap-2 border-t border-et-line-soft px-3 py-2.5">
        <span className="grid h-7 w-7 place-items-center rounded-full bg-et-elev text-et-muted">
          <User className="h-3.5 w-3.5" />
        </span>
        <div className="min-w-0">
          <div className="truncate text-[12px] text-et-fg">本地工作区</div>
          <div className="truncate text-[11px] text-et-subtle">单机模式 · 无需登录</div>
        </div>
      </div>
    </aside>
  );
}
