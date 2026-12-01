import { client } from '@/lib/api';

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';

export async function studioApi<T>(path: string, method: Method = 'GET', data?: unknown): Promise<T> {
  const response = await client.apiCall.invoke({
    url: `/api/v1/studio${path}`,
    method,
    data,
    options: { timeout: 120_000 },
  });
  return response.data as T;
}

export function errorMessage(error: unknown): string {
  const e = error as {
    data?: { detail?: unknown };
    response?: { data?: { detail?: unknown } };
    message?: string;
  };
  const detail = e?.data?.detail ?? e?.response?.data?.detail;
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) {
    return detail.map((d) => (d as { msg?: string })?.msg ?? String(d)).join('；');
  }
  return e?.message || '请求失败';
}

export function notifyAppsChanged(): void {
  window.dispatchEvent(new Event('etomes:apps-changed'));
}
