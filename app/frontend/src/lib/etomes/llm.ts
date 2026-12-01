import { client } from '@/lib/api';

export const MIKE_MODEL = 'deepseek-v4-flash';
export const ALEX_MODEL = 'claude-opus-4.6';
export const MIKE_MAX_TOKENS = 8192;
export const ALEX_MAX_TOKENS = 20000;
/** Idle timeout: abort when the stream produces nothing for this long. */
export const STREAM_IDLE_MS = 150_000;

export class TokenLimitError extends Error {
  constructor(agent: string) {
    super(`${agent} 输出超出 token 上限，已停止本轮生成且未保存版本。请拆分或简化需求后重试。`);
    this.name = 'TokenLimitError';
  }
}

export class AbortedError extends Error {
  constructor() {
    super('已停止生成');
    this.name = 'AbortedError';
  }
}

export const TOPUP_URL = 'https://atoms.dev/dashboard?settings=cloudAiBalance';

/** AI wallet ran out of balance: the user must top up before AI calls can continue. */
export class BalanceError extends Error {
  constructor(agent: string) {
    super(`${agent} 调用失败：AI 余额不足，请先充值 Cloud & AI 钱包后重试。`);
    this.name = 'BalanceError';
  }
}

export function isBalanceMessage(text: string): boolean {
  const t = text.toLowerCase();
  return t.includes('balance is insufficient') || t.includes('insufficient balance') || t.includes('余额不足');
}

export interface ChatMsg {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface StreamResult {
  content: string;
  promptChars: number;
}

interface StreamOptions {
  model: string;
  messages: ChatMsg[];
  maxTokens: number;
  agent: string;
  signal: AbortSignal;
  onToken: (text: string) => void;
}

/** Approximate token count (≈2.5 chars/token) used when the provider omits usage. */
export function estimateTokens(chars: number): number {
  return Math.ceil(chars / 2.5);
}

export function streamChat({ model, messages, maxTokens, agent, signal, onToken }: StreamOptions): Promise<StreamResult> {
  const promptChars = messages.reduce((sum, m) => sum + m.content.length, 0);
  const charLimit = maxTokens * 6;

  return new Promise<StreamResult>((resolve, reject) => {
    let content = '';
    let settled = false;
    let idleTimer: ReturnType<typeof setTimeout> | undefined;

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      if (idleTimer) clearTimeout(idleTimer);
      signal.removeEventListener('abort', onAbort);
      fn();
    };
    const resetIdle = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(
        () => finish(() => reject(new Error(`${agent} 超过 150 秒没有响应，已中止本轮生成。`))),
        STREAM_IDLE_MS
      );
    };
    const onAbort = () => finish(() => reject(new AbortedError()));

    if (signal.aborted) {
      reject(new AbortedError());
      return;
    }
    signal.addEventListener('abort', onAbort);
    resetIdle();

    client.ai
      .gentxt({
        model,
        messages,
        stream: true,
        timeout: STREAM_IDLE_MS,
        onChunk: (chunk) => {
          if (settled) return;
          const text = chunk?.content ?? '';
          if (text.startsWith('[ERROR]')) {
            const detail = text.replace('[ERROR]', '').trim();
            finish(() =>
              reject(isBalanceMessage(detail) ? new BalanceError(agent) : new Error(`${agent} 调用失败：${detail}`))
            );
            return;
          }
          resetIdle();
          content += text;
          if (content.length > charLimit) {
            finish(() => reject(new TokenLimitError(agent)));
            return;
          }
          onToken(text);
        },
        onComplete: () => {
          finish(() => {
            if (!content.trim()) reject(new Error(`${agent} 返回了空内容`));
            else resolve({ content, promptChars });
          });
        },
        onError: (error) =>
          finish(() =>
            reject(isBalanceMessage(error.message) ? new BalanceError(agent) : new Error(`${agent} 调用失败：${error.message}`))
          ),
      })
      .catch((error: Error) =>
        finish(() =>
          reject(isBalanceMessage(error.message) ? new BalanceError(agent) : new Error(`${agent} 调用失败：${error.message}`))
        )
      );
  });
}
