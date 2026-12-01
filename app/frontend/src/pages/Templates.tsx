import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AppSidebar } from '@/components/etomes/AppSidebar';
import { TopBarShell } from '@/components/etomes/Workspace';
import { TEMPLATES, TEMPLATE_CATEGORIES } from '@/lib/etomes/templates';
import { cn } from '@/lib/utils';

export default function Templates() {
  const [category, setCategory] = useState<(typeof TEMPLATE_CATEGORIES)[number]>('全部');
  const navigate = useNavigate();
  const list = category === '全部' ? TEMPLATES : TEMPLATES.filter((t) => t.category === category);

  return (
    <div className="flex h-screen overflow-hidden bg-et-bg text-et-fg">
      <AppSidebar activeAppId={null} className="hidden md:flex" />
      <main className="flex min-w-0 flex-1 flex-col">
        <TopBarShell>
          <h1 className="text-[14px] font-medium">模板库</h1>
        </TopBarShell>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-8 md:px-10">
          <div className="mx-auto max-w-5xl">
            <h2 className="text-[26px] font-semibold tracking-[-0.02em]">从一个模板开始</h2>
            <p className="mt-1.5 text-[14px] text-et-muted">点击模板会把完整需求预填到首页输入框，确认或修改后再发送。</p>
            <div className="mt-6 flex flex-wrap gap-2" role="tablist" aria-label="模板分类">
              {TEMPLATE_CATEGORIES.map((c) => (
                <button
                  key={c}
                  type="button"
                  role="tab"
                  aria-selected={category === c}
                  onClick={() => setCategory(c)}
                  className={cn(
                    'rounded-full border px-3.5 py-1.5 text-[13px] transition-colors',
                    category === c
                      ? 'border-brand bg-brand text-white'
                      : 'border-et-line bg-et-card text-et-muted hover:border-et-line-strong hover:text-et-fg'
                  )}
                >
                  {c}
                </button>
              ))}
            </div>
            <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {list.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => navigate(`/?prompt=${encodeURIComponent(t.prompt)}`)}
                  className="group flex flex-col rounded-xl border border-et-line bg-et-card p-4 text-left transition-colors hover:border-et-line-strong"
                >
                  <div className="grid h-24 place-items-center rounded-lg bg-et-soft text-[40px] transition-transform group-hover:scale-[1.02]">
                    {t.emoji}
                  </div>
                  <div className="mt-3 flex items-center justify-between">
                    <span className="text-[14px] font-medium">{t.title}</span>
                    <span className="rounded-full bg-et-elev px-2 py-0.5 text-[11px] text-et-muted">{t.category}</span>
                  </div>
                  <p className="mt-1.5 text-[12.5px] leading-5 text-et-muted">{t.summary}</p>
                </button>
              ))}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
