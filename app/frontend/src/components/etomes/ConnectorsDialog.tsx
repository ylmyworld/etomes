import { useCallback, useEffect, useState } from 'react';
import { Github, Loader2, Mail, MessageCircle, Send, Unplug } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { errorMessage, studioApi } from '@/lib/etomes/api';
import type { ConnectorRecord } from '@/lib/etomes/types';
import { cn } from '@/lib/utils';

const PROVIDERS = [
  { id: 'github', name: 'GitHub', icon: Github, field: 'Personal Access Token', placeholder: 'ghp_…', secret: true },
  { id: 'gitee', name: 'Gitee', icon: Github, field: '私人令牌', placeholder: 'Gitee 私人令牌', secret: true },
  { id: 'email', name: '邮箱', icon: Mail, field: '邮箱地址', placeholder: 'name@example.com', secret: false },
  {
    id: 'feishu',
    name: '飞书',
    icon: Send,
    field: '群机器人 Webhook（生成新版本时通知）',
    placeholder: 'https://open.feishu.cn/open-apis/bot/v2/hook/…',
    secret: false,
  },
  {
    id: 'dingtalk',
    name: '钉钉',
    icon: MessageCircle,
    field: '群机器人 Webhook（生成新版本时通知）',
    placeholder: 'https://oapi.dingtalk.com/robot/send?access_token=…',
    secret: false,
  },
];

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function ConnectorsDialog({ open, onOpenChange }: Props) {
  const [items, setItems] = useState<ConnectorRecord[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setItems(await studioApi<ConnectorRecord[]>('/connectors'));
    } catch (error) {
      toast.error('加载连接器失败', { description: errorMessage(error) });
    }
  }, []);

  useEffect(() => {
    if (open) {
      load();
      setEditing(null);
      setValue('');
    }
  }, [open, load]);

  const connect = async (provider: string) => {
    if (!value.trim()) return;
    setBusy(provider);
    try {
      await studioApi('/connectors', 'POST', { provider, credential: value.trim() });
      toast.success('连接成功');
      setEditing(null);
      setValue('');
      load();
    } catch (error) {
      toast.error('连接失败', { description: errorMessage(error) });
    } finally {
      setBusy(null);
    }
  };

  const disconnect = async (record: ConnectorRecord) => {
    setBusy(record.provider);
    try {
      await studioApi(`/connectors/${record.id}`, 'DELETE');
      toast.success('已断开连接');
      load();
    } catch (error) {
      toast.error('断开失败', { description: errorMessage(error) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>连接器</DialogTitle>
          <DialogDescription>连接外部服务。凭据会先校验再保存，且不会回显到页面。</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          {PROVIDERS.map((p) => {
            const record = items.find((i) => i.provider === p.id);
            const Icon = p.icon;
            const isEditing = editing === p.id;
            return (
              <div key={p.id} className="rounded-lg border border-et-line px-3 py-2.5">
                <div className="flex items-center gap-2.5">
                  <span className="grid h-8 w-8 place-items-center rounded-lg bg-et-elev text-et-muted">
                    <Icon className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-medium text-et-fg">{p.name}</div>
                    <div className={cn('truncate text-[11.5px]', record ? 'text-alex' : 'text-et-subtle')}>
                      {record ? `已连接 · ${record.account ?? ''}` : '未连接'}
                    </div>
                  </div>
                  {record ? (
                    <button
                      type="button"
                      disabled={busy === p.id}
                      onClick={() => disconnect(record)}
                      className="inline-flex items-center gap-1 rounded-md border border-et-line px-2.5 py-1 text-[12px] text-et-muted hover:text-danger disabled:opacity-50"
                    >
                      <Unplug className="h-3 w-3" />
                      断开
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setEditing(isEditing ? null : p.id);
                        setValue('');
                      }}
                      className="rounded-md bg-brand px-3 py-1 text-[12px] font-medium text-white hover:bg-brand/90"
                    >
                      {isEditing ? '取消' : '连接'}
                    </button>
                  )}
                </div>
                {isEditing && !record && (
                  <div className="mt-2.5 space-y-1.5">
                    <label className="text-[11.5px] text-et-subtle" htmlFor={`conn-${p.id}`}>
                      {p.field}
                    </label>
                    <div className="flex gap-2">
                      <input
                        id={`conn-${p.id}`}
                        autoFocus
                        type={p.secret ? 'password' : 'text'}
                        value={value}
                        maxLength={500}
                        placeholder={p.placeholder}
                        onChange={(e) => setValue(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && connect(p.id)}
                        className="min-w-0 flex-1 rounded-md border border-et-line bg-transparent px-2.5 py-1.5 text-[12.5px] text-et-fg outline-none placeholder:text-et-subtle focus:border-brand"
                      />
                      <button
                        type="button"
                        disabled={busy === p.id || !value.trim()}
                        onClick={() => connect(p.id)}
                        className="inline-flex items-center rounded-md bg-brand px-3 text-[12px] font-medium text-white hover:bg-brand/90 disabled:opacity-50"
                      >
                        {busy === p.id && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
                        保存
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
