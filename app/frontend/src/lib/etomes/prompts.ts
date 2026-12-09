import type { Attachment, ProjectFile, PromptContext, TestResult } from './types';
import type { ChatMsg } from './llm';

export const MIKE_SYSTEM = `你是 Mike，Etomes 团队的产品经理。请把用户的需求拆解成一份结构清晰、内容具体的产品 brief，交给工程师 Alex 直接实现。
输出 Markdown，严格包含以下六个二级标题，顺序不变：
## 页面定位
## 目标用户与核心价值
## 页面结构
## 视觉风格
## 交互要求
## 约束与质量规则
要求：
- 使用中文，每节 2–5 条要点；写具体内容（真实文案示例、数据项、配色 HEX、布局方式），不要空话。
- 交互必须基于真实的 React 状态，不允许只做静态展示。
- “约束与质量规则”必须包含：移动优先、不使用外部图片（用 CSS / SVG / emoji 代替）、内容具体不使用占位文本。
- 总长度不超过 700 字，不写代码。`;

const ALEX_RULES = `【输出格式 — 必须严格遵守】
按以下顺序输出，除这些标记外不要输出其他解释文字：
THINKING: 用 2–5 句话简述你的主要思考（不超过 200 字）
PLAN:
1. 步骤标题
2. 步骤标题（共 2–6 步）
STEP 1
（该步骤的 FILE 块）
STEP 2
（该步骤的 FILE 块）……
SUMMARY:
## 实现思路
- 2–4 条要点
## 验证方式
- 说明测试用例覆盖了什么、用户如何在预览中验证
每个文件写成：
FILE: 相对路径
\`\`\`语言
完整文件内容
\`\`\`

【工程规则】
1. 文件总数 10–16 个，必须包含：package.json、index.html、tsconfig.json、vite.config.ts、src/vite-env.d.ts、src/main.tsx、src/App.tsx、src/index.css。
2. 其余文件只能放在 src/ 下（建议 src/components、src/pages、src/hooks、src/lib），扩展名只能是 .ts/.tsx/.css/.json，且必须被真实引用。
3. package.json 请使用以下内容（可修改 name）：
{"name":"etomes-app","private":true,"version":"0.1.0","type":"module","scripts":{"dev":"vite","build":"tsc --noEmit && vite build","preview":"vite preview"},"dependencies":{"react":"^18.3.1","react-dom":"^18.3.1"},"devDependencies":{"@types/react":"^18.3.3","@types/react-dom":"^18.3.0","@vitejs/plugin-react":"^4.3.1","typescript":"^5.5.4","vite":"^5.4.2"}}
4. tsconfig.json 使用 strict、jsx react-jsx、moduleResolution bundler、noEmit、include ["src"]；vite.config.ts 使用 @vitejs/plugin-react；src/vite-env.d.ts 内容为 /// <reference types="vite/client" />。
5. index.html 必须是完整的 HTML 文档，包含中文 <title>、<div id="root"></div>，以及 <script type="module" src="/src/main.tsx"></script>。
6. src/main.tsx 使用 react-dom/client 的 createRoot，并以 import App from './App' 相对导入。
7. 源码只允许导入 react、react-dom/client、react/jsx-runtime 以及项目内相对路径（含 .css）。禁止 @/ 别名、其他 npm 包、Node 内置模块、外部 JS/CSS CDN、生命周期脚本。
8. 使用真实的 React 状态和交互；移动优先、响应式；不使用外部图片；文案内容具体；样式写在 CSS 文件中（可用 CSS 变量），不依赖 Tailwind。
9. 代码必须能通过 TypeScript strict 检查，导出后执行 npm install && npm run build 可以成功。
10. 控制总体篇幅：单个文件不超过 300 行，优先保证工程完整、可运行。
11. 代码文件 10–16 个之外，还必须额外输出：docs/README.md（功能说明、文件结构、运行方式）和 1–3 个 tests/*.test.ts 测试文件。
12. 测试只针对 src/lib 下的纯函数（不渲染组件、不访问 DOM），用相对路径导入（如 '../src/lib/xxx'）；直接使用全局 describe/it/expect，不要 import 任何测试库；文件开头写 declare const describe: any; declare const it: any; declare const expect: any;。可用断言：toBe、toEqual、toBeTruthy、toBeFalsy、toContain、toHaveLength、toBeGreaterThan、toBeLessThan、toThrow 及 not.*。
13. 测试会被自动运行，全部通过才算完成，请确保断言与实现一致。`;

export const ALEX_SYSTEM = `你是 Alex，Etomes 团队的资深前端工程师，负责把产品 brief 实现为完整、可维护、可独立运行的 React 18 + TypeScript + Vite 工程。\n\n${ALEX_RULES}`;

const LANG: Record<string, string> = {
  tsx: 'tsx',
  ts: 'ts',
  css: 'css',
  json: 'json',
  html: 'html',
  md: 'md',
};

export function languageOf(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  return LANG[ext] ?? 'text';
}

export function serializeFiles(files: ProjectFile[]): string {
  return files.map((f) => `FILE: ${f.path}\n\`\`\`${languageOf(f.path)}\n${f.content}\n\`\`\``).join('\n\n');
}

function attachmentBlock(attachments: Attachment[]): string {
  if (!attachments.length) return '';
  return (
    '\n\n【用户附件】\n' +
    attachments.map((a) => `### ${a.name}\n\`\`\`\n${a.content}\n\`\`\``).join('\n\n')
  );
}

export function contextBlock(contexts: PromptContext[]): string {
  if (!contexts.length) return '';
  return (
    '\n\n【用户引用的上下文】\n' +
    contexts
      .map(
        (c, i) =>
          `${i + 1}. ${c.kind === 'quote' ? '引用的历史对话' : '在预览中选中的元素'}（${c.label}）\n${c.content}`
      )
      .join('\n\n')
  );
}

export function buildMikeMessages(prompt: string, attachments: Attachment[]): ChatMsg[] {
  return [
    { role: 'system', content: MIKE_SYSTEM },
    { role: 'user', content: `用户需求：\n${prompt}${attachmentBlock(attachments)}` },
  ];
}

export function fallbackBrief(prompt: string): string {
  return `## 页面定位\n- ${prompt}\n\n## 目标用户与核心价值\n- 面向需要该功能的普通用户，提供直接可用的体验\n\n## 页面结构\n- 顶部标题区、核心功能区、底部说明\n\n## 视觉风格\n- 简洁现代，主色 #4f46e5，圆角卡片\n\n## 交互要求\n- 核心功能使用真实 React 状态完成\n\n## 约束与质量规则\n- 移动优先；不使用外部图片；内容具体，不使用占位文本`;
}

export function buildAlexNewMessages(
  prompt: string,
  brief: string,
  attachments: Attachment[],
  userRevised = false
): ChatMsg[] {
  const briefSection = userRevised
    ? `【用户确认的需求（以此为准，与原始需求冲突时以这里为准）】\n${brief}`
    : `【Mike 的产品 brief（已经用户确认）】\n${brief}`;
  return [
    { role: 'system', content: ALEX_SYSTEM },
    {
      role: 'user',
      content: `【用户原始需求】\n${prompt}${attachmentBlock(attachments)}\n\n${briefSection}\n\n请按照规则输出完整工程。`,
    },
  ];
}

export function buildAlexBuildMessages(prompt: string, attachments: Attachment[]): ChatMsg[] {
  return [
    { role: 'system', content: ALEX_SYSTEM },
    {
      role: 'user',
      content: `【用户需求（构建模式：没有产品 brief，请直接据此实现）】\n${prompt}${attachmentBlock(attachments)}\n\n需求中未明确的细节，由你按常见最佳实践自行决定，不要反问、不要输出计划，直接按照规则输出完整工程。`,
    },
  ];
}

export const REVIEW_MAX_TOKENS = 2048;

const REVIEW_SYSTEM = `你是 Alex，Etomes 团队的资深前端工程师。用户手动修改了工程代码，请你复核这次修改是否会导致构建或运行失败。

工程为 React 18 + TypeScript + Vite，入口是 src/main.tsx，挂载节点 id="root"，仅允许依赖 react 与 react-dom。

请重点检查：
1. 语法错误（括号/引号不闭合、JSX 标签未闭合、多余或缺失的逗号分号）
2. 导入导出不匹配（引用了不存在的文件或导出名、默认导出与命名导出混用）
3. TypeScript 类型明显不符、使用了未定义的变量或 Hook 用法违规
4. 引入了工程不允许的第三方依赖
5. 删除了其他文件仍在使用的导出

输出要求（中文，不要输出代码块，不要重复粘贴代码）：
- 第一行只写结论：\`构建检查通过\` 或 \`发现 N 处问题\`
- 若有问题，按「文件路径 → 问题 → 建议改法」逐条列出，每条一行，最多 8 条
- 若通过，用一句话说明你检查了哪些方面
- 不要臆测未提供的文件内容`;

export function buildReviewMessages(changed: ProjectFile[], allFiles: ProjectFile[]): ChatMsg[] {
  const changedBlock = changed
    .map((f) => `### ${f.path}\n\`\`\`\n${f.content.slice(0, 20_000)}\n\`\`\``)
    .join('\n\n');
  return [
    { role: 'system', content: REVIEW_SYSTEM },
    {
      role: 'user',
      content: `【工程文件清单】\n${allFiles.map((f) => f.path).join('\n')}\n\n【用户本次修改的文件】\n${changedBlock}\n\n请按要求复核这次修改。`,
    },
  ];
}

/** Continue an interrupted generation from the given step without repeating finished files. */
export function buildAlexResumeMessages(base: ChatMsg[], completePrefix: string, step: number): ChatMsg[] {
  return [
    ...base,
    { role: 'assistant', content: completePrefix },
    {
      role: 'user',
      content: `生成在第 ${step} 步中断了。请从 STEP ${step} 继续输出：不要重复 THINKING、PLAN 和已经完整输出的 FILE 块；可以重新输出第 ${step} 步中未完成的文件；最后照常输出 SUMMARY。`,
    },
  ];
}

/** Ask Alex to fix failing tests (or the implementation) and output the full project again. */
export function buildAlexFixTestsMessages(files: ProjectFile[], failures: TestResult[]): ChatMsg[] {
  const list = failures.map((f) => `- ${f.name}：${f.message}`).join('\n');
  return [
    { role: 'system', content: ALEX_SYSTEM },
    {
      role: 'user',
      content: `【当前工程】\n${serializeFiles(files)}\n\n【自动测试失败】\n${list}\n\n请判断是实现错误还是测试断言错误并修复，保持功能不变。按规则输出全部文件（THINKING、PLAN、STEP、FILE、SUMMARY），SUMMARY 中说明修复了什么。`,
    },
  ];
}

interface IterateInput {
  prompt: string;
  brief: string | null;
  attachments: Attachment[];
  memory: string;
  references: string[];
  files: ProjectFile[];
}

export function buildAlexIterateMessages(input: IterateInput): ChatMsg[] {
  const sections = [
    `【原始产品 brief】\n${input.brief || '（无）'}`,
    `【本轮修改要求】\n${input.prompt}${attachmentBlock(input.attachments)}`,
  ];
  if (input.memory) {
    sections.push(`【历史记忆（仅供参考；与当前代码冲突时以当前代码为准）】\n${input.memory}`);
  }
  if (input.references.length) {
    sections.push(`【重点文件】请优先围绕以下文件定位和修改：\n${input.references.map((p) => `- ${p}`).join('\n')}`);
  }
  sections.push(`【当前完整工程】\n${serializeFiles(input.files)}`);
  sections.push(
    '【迭代要求】保留现有功能，不做无关重写；输出全部文件（包括未修改的文件）；不要推翻用户已确认的需求和偏好；不要把记忆内容写进代码注释；严格遵守 FILE 输出格式。'
  );
  return [
    { role: 'system', content: ALEX_SYSTEM },
    { role: 'user', content: sections.join('\n\n') },
  ];
}
