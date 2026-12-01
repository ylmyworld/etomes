import { Link, useParams } from 'react-router-dom';
import { AppSidebar } from '@/components/etomes/AppSidebar';
import { TopBarShell, Workspace } from '@/components/etomes/Workspace';

export default function Studio() {
  const { id } = useParams();
  const appId = Number(id);

  if (!Number.isInteger(appId) || appId <= 0) {
    return (
      <div className="flex h-screen bg-et-bg text-et-fg">
        <AppSidebar activeAppId={null} className="hidden md:flex" />
        <main className="flex flex-1 flex-col">
          <TopBarShell />
          <div className="grid flex-1 place-items-center text-center">
            <div>
              <p className="text-[15px] font-medium">无效的应用 ID</p>
              <Link to="/" className="mt-3 inline-block text-[13px] text-brand hover:underline">
                返回首页
              </Link>
            </div>
          </div>
        </main>
      </div>
    );
  }

  return <Workspace key={appId} appId={appId} />;
}
