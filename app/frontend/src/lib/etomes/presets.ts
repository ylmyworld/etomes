export type RunMode = 'plan' | 'build';

export interface Preset {
  id: string;
  name: string;
  desc: string;
  prompt: string;
}

export const MODES: { id: RunMode; name: string; desc: string }[] = [
  { id: 'plan', name: '计划模式', desc: '先由 Mike 拆解需求，确认后再生成' },
  { id: 'build', name: '构建模式', desc: '跳过拆解与确认，Alex 直接生成代码' },
];

export const EXPERTS: Preset[] = [
  {
    id: 'code',
    name: '代码开发专家',
    desc: '注重工程结构、类型安全与健壮性',
    prompt:
      '你是资深前端代码开发专家：组件拆分清晰、TypeScript 类型严谨、处理好边界与错误状态，避免冗余代码。',
  },
  {
    id: 'novel',
    name: '短篇小说写作专家',
    desc: '擅长叙事结构、人物与氛围文案',
    prompt:
      '你同时是短篇小说写作专家：应用中的所有文案、故事内容要有完整的叙事结构、鲜明人物与氛围感，语言凝练有画面感。',
  },
  {
    id: 'design',
    name: 'UI 设计专家',
    desc: '重视视觉层级、留白与配色一致性',
    prompt: '你是资深 UI 设计专家：注重视觉层级、留白、配色与字号体系的一致性，交互状态（悬停/聚焦/禁用）完整。',
  },
];

export const SKILLS: Preset[] = [
  {
    id: 'responsive',
    name: '响应式适配',
    desc: '手机、平板、桌面多端布局',
    prompt: '技能·响应式适配：界面需在 375px 手机、768px 平板与桌面宽度下都布局合理、无横向滚动。',
  },
  {
    id: 'persist',
    name: '本地数据持久化',
    desc: '用 localStorage 保存用户数据',
    prompt: '技能·本地数据持久化：用户产生的数据使用 localStorage 保存，刷新页面后数据不丢失，并处理读取失败的情况。',
  },
];

export function presetBlock(expertId?: string | null, skillIds: string[] = []): string {
  const expert = EXPERTS.find((e) => e.id === expertId);
  const skills = SKILLS.filter((s) => skillIds.includes(s.id));
  if (!expert && !skills.length) return '';
  const lines = ['\n\n【附加要求】'];
  if (expert) lines.push(expert.prompt);
  skills.forEach((s) => lines.push(s.prompt));
  return lines.join('\n');
}
