# Etomes 项目完整设计与重建规格说明书

> 文档目的：让不了解项目历史的 Coding Agent，仅依据本文即可重建当前 Etomes 的可运行版本，并复现其架构、界面、生成流程、数据协议和部署方式。
>
> 基线：Etomes `0.1.0` 当前源码。本文描述“当前已实现行为”；最后单列当前边界与推荐实施顺序，避免把规划功能误当成已有能力。

---

## 1. 产品定义

### 1.1 一句话定义

Etomes 是一个 Atoms 风格的单机全栈 AI 应用生成器：用户输入自然语言需求，Mike 负责需求拆解，Alex 生成完整 React + TypeScript + Vite 工程，系统持久化代码与版本，并在右侧沙箱中实时预览；用户可持续追问、查看代码和逐行变更、导出 ZIP、分享公开预览。

### 1.2 核心用户闭环

1. 在首页输入想法，或从模板库选择场景。
2. Mike 流式输出结构化产品 brief。
3. Alex 流式输出完整多文件工程。
4. 服务端解析、校验并保存工程，使用 esbuild 内存构建预览。
5. 用户查看 Agent 时间线、预览、源文件、token 用量和本轮 diff。
6. 用户继续追问；系统注入近期对话、滚动摘要和向量召回记忆，生成下一个完整版本。
7. 用户可复制公开预览链接、下载单文件、导出完整 ZIP。
8. 可通过定时任务自动创建新应用，通过 Webhook 推送生成成功事件。

### 1.3 必须坚持的产品原则

- 输出的是**可维护、可独立运行的完整源工程**，不是伪代码或只有单个 HTML 的演示。
- 所有真实模型生成必须流式可见。
- 生成失败必须明确失败，不得回退 Mock 冒充成功。
- 迭代必须返回完整工程，包括未修改文件；不能只返回 diff。
- 所有版本、文件、用量、变更和记忆均需持久化。
- 默认采用本地、嵌入式、零额外服务的基础设施。
- 预览和执行生成代码时必须限制路径、依赖与 iframe 权限。

### 1.4 当前非目标

- 无注册、登录、团队权限和多租户隔离。
- 无云端应用托管；“发布”按钮只是打开公开预览页。
- 无完整版本列表、任意版本切换和回滚 UI；当前页面默认加载最新版本。
- 无真实工作流队列或分布式任务调度。
- 无生成工程的任意 npm 依赖安装、Vite 进程执行或后端代码执行能力。

---

## 2. 技术栈与设计框架

### 2.1 固定技术选型

| 层 | 选型 | 用途与原因 |
|---|---|---|
| 运行时 | Node.js 20+ | 原生 SQLite、esbuild 和 Next Node runtime 的要求 |
| Web 框架 | Next.js `16.4.6`，App Router | 页面、Route Handler、SSE、standalone 统一部署 |
| UI | React `19.3.0` + React DOM `19.3.0` | 客户端交互与流式状态更新 |
| 语言 | TypeScript 5，strict | 前后端共享类型与工程校验 |
| 样式 | Tailwind CSS `4.3.3` + `@tailwindcss/turbopack 4.3.3` | 语义化设计 token、双主题、响应式 |
| 数据库 | SQLite + `better-sqlite3 ^12.11.1` | 单文件、事务、零独立数据库服务 |
| 向量索引 | `sqlite-vec ^0.1.9` | 与业务数据同库的嵌入式 KNN，按应用分区 |
| 预览构建 | `esbuild ^0.25.12` | 从数据库文件内存打包 React，不执行生成工程脚本 |
| ZIP | `jszip ^3.10.2` | 浏览器端导出完整目录 |
| LLM | OpenAI 兼容 Chat Completions + SSE | 支持 DeepSeek、Qwen、Kimi、自定义服务 |
| Embedding | OpenAI 兼容 `/embeddings` + 本地哈希降级 | 语义向量可选，默认离线可用 |
| 实时协议 | Server-Sent Events | Agent 文本、活动、工具、文件和错误统一推送 |
| 生产运行 | Next standalone + PM2 单进程 + Nginx | 适合国内单机部署，支持 SSE 长连接 |

### 2.2 依赖边界

主应用直接依赖仅包括：

```json
{
  "better-sqlite3": "^12.11.1",
  "esbuild": "^0.25.12",
  "jszip": "^3.10.2",
  "next": "16.4.6",
  "react": "19.3.0",
  "react-dom": "19.3.0",
  "sqlite-vec": "^0.1.9"
}
```

开发依赖包括 TypeScript、Node/React/better-sqlite3 类型、ESLint 9、`eslint-config-next 16.4.6`、Tailwind 4.3.3 和 Turbopack loader。

**不要额外引入** Redux、Zustand、Prisma、Qdrant、Chroma、LangChain、Prism、Shiki、Markdown 渲染库或 UI 组件库。当前实现使用 React 状态、原生 SQL、轻量正则 Markdown 和零依赖语法着色即可。

### 2.3 TypeScript 与 Next 配置

- TypeScript：`strict: true`、`noEmit: true`、`jsx: react-jsx`、 bundler module resolution、路径别名 `@/* -> ./*`。
- 所有使用 SQLite/esbuild 的 API 必须声明 `runtime = "nodejs"`。
- 数据查询、生成和预览路由声明 `dynamic = "force-dynamic"`。
- Next 配置：
  - `output: "standalone"`。
  - `serverExternalPackages: ["esbuild", "sqlite-vec"]`。
  - `cacheComponents: false`，避免与动态路由配置冲突。
  - CSS 经 `@tailwindcss/turbopack` 处理。

---

## 3. 总体架构

```text
浏览器
 ├─ 首页 / 工作室 / 模板库 / 公开预览页
 ├─ ChatInput：文本、@引用、附件、语音、工具菜单
 ├─ usePipeline：消费 SSE，维护消息/文件/版本/用量/错误状态
 └─ iframe sandbox：加载指定版本的预览
             │
             ▼
Next.js Node.js 服务
 ├─ POST /api/generate
 │    └─ agents.ts 两阶段流水线
 │         ├─ Mike：需求 → brief
 │         ├─ Memory：近期原文 + 滚动摘要 + 向量召回（迭代时）
 │         ├─ Alex：brief/现有工程/新指令 → 完整工程
 │         ├─ html-utils：FILE 协议解析与严格校验
 │         ├─ diff：生成逐行变更
 │         ├─ db：保存应用、版本、文件、用量和记忆
 │         └─ webhooks：异步发送 app.generated
 ├─ /api/preview/:versionId/*
 │    └─ react-preview：esbuild 虚拟文件系统 + 内存 LRU
 ├─ instrumentation → scheduler：每 15 秒执行到期任务
 └─ 其他 REST API：应用、文件夹、设置、任务、连接器
             │
             ▼
data/
 ├─ etomes.db：业务数据、记忆、向量和摘要
 └─ llm-config.json：界面保存的模型配置
```

### 3.1 关键架构约束

- 新应用和迭代共用一条 `runPipeline`；以是否传 `appId` 区分。
- 版本不可变；每次迭代插入新 `app_versions` 和整套 `app_files`。
- 预览构建产物不写数据库、不写 ZIP，仅按 `versionId` 缓存。
- 定时任务直接复用无 UI 的 `runGeneration`，每次生成一个**新应用**。
- 所有主流程尽量容错记忆和 Webhook 故障，但不容错代码格式/工程校验失败。

---

## 4. 推荐目录结构

```text
etomes/
├─ app/
│  ├─ layout.tsx
│  ├─ globals.css
│  ├─ page.tsx                         # 新建态工作台
│  ├─ studio/[id]/page.tsx             # 已有应用工作台
│  ├─ preview/[id]/page.tsx            # 应用最新版本公开预览
│  ├─ templates/page.tsx               # 模板库
│  └─ api/
│     ├─ generate/route.ts
│     ├─ apps/route.ts
│     ├─ apps/[id]/route.ts
│     ├─ folders/route.ts
│     ├─ settings/route.ts
│     ├─ preview/[versionId]/[[...path]]/route.ts
│     ├─ scheduled-tasks/route.ts
│     ├─ scheduled-tasks/[id]/route.ts
│     ├─ scheduled-tasks/[id]/run/route.ts
│     ├─ connectors/route.ts
│     └─ connectors/[id]/route.ts
├─ components/
│  ├─ workspace.tsx
│  ├─ app-sidebar.tsx
│  ├─ agent-theater.tsx
│  ├─ message-bubble.tsx
│  ├─ chat-input.tsx
│  ├─ preview-frame.tsx
│  ├─ code-view.tsx
│  ├─ settings-dialog.tsx
│  ├─ scheduled-tasks-dialog.tsx
│  ├─ connectors-dialog.tsx
│  └─ theme-toggle.tsx
├─ lib/
│  ├─ types.ts
│  ├─ agents.ts
│  ├─ llm.ts
│  ├─ prompts.ts
│  ├─ html-utils.ts
│  ├─ react-preview.ts
│  ├─ db.ts
│  ├─ memory.ts
│  ├─ embeddings.ts
│  ├─ diff.ts
│  ├─ scheduler.ts
│  ├─ webhooks.ts
│  └─ use-pipeline.ts
├─ scripts/prepare-standalone.sh
├─ deploy/nginx.conf
├─ deploy.sh
├─ ecosystem.config.js
├─ instrumentation.ts
├─ next.config.ts
├─ tsconfig.json
├─ eslint.config.mjs
├─ .env.example
└─ package.json
```

---

## 5. 页面、布局与视觉设计

### 5.1 页面路由

| 路由 | 页面 | 行为 |
|---|---|---|
| `/` | 首页/新建工作台 | 空态 Hero；接受 `?prompt=` 预填但不自动发送 |
| `/studio/[id]` | 应用工作室 | 加载应用最新版本，继续迭代 |
| `/templates` | 模板库 | 分类筛选模板，点击后回首页预填需求 |
| `/preview/[id]` | 公开预览 | 参数是 appId，全屏显示该应用最新版本 |
| `/api/preview/[versionId]/...` | 预览资源 | 参数是 versionId，提供 HTML/JS/CSS 或旧静态文件 |

无效工作室 ID 显示“无效的应用 ID”；公开预览找不到应用或版本时返回 404。

### 5.2 工作台布局

- 整体为 `100vh`，主区域禁止页面级溢出，各面板内部滚动。
- 左侧应用导航固定约 `232px`。
- 顶栏高约 `48px`：应用标题、版本 badge、token badge、主题切换、设置、分享、发布。
- 空态不显示左右预览区，只显示居中 Hero：
  - 徽章：“多智能体协作 · Mike 拆解 / Alex 构建”。
  - 标题：“一个想法成就一个产品的诞生”，后半句使用弱化色。
  - 副标题说明 Mike 拆解、Alex 编码和实时预览。
  - 大输入卡片与四个示例：咖啡店菜单页、番茄钟计时器、个人作品集、房贷计算器。
- 生成后：
  - 左栏为 Agent 剧场和底部输入框，宽约 `320/340/380px`，随断点调整。
  - 右栏为“预览 / 代码”双标签。
  - 标签栏右侧显示本轮变更文件数、`+新增行 −删除行`、流式状态或公开预览路径。
- 新建成功后使用 `history.replaceState` 改成 `/studio/[id]`，避免组件重挂载导致当前 SSE 时间线丢失。

### 5.3 设计 token

默认深色主题：

| Token | 值 |
|---|---|
| `bg` | `#0d0d0d` |
| `bg-soft` | `#141414` |
| `bg-card` | `#1a1a1a` |
| `bg-elevated` | `#212121` |
| `border / border-soft / border-strong` | `#2a2a2a / #212121 / #3a3a3a` |
| `fg / fg-muted / fg-subtle` | `#f5f5f5 / #a3a3a3 / #6f6f6f` |
| `brand / brand-2` | `#7c6cff / #4f8cff` |
| `accent` | `#22d3ee` |
| `danger` | `#ef4444` |

浅色主题覆盖背景、卡片、描边和文字 token，主背景 `#f7f7f8`，卡片 `#ffffff`，主文字 `#18181b`。所有边框和文字颜色使用语义 token，不能到处硬编码白色或黑色。预览画布保留白底，模拟浏览器页面。

字体使用 Geist Sans 与 Geist Mono；代码区使用等宽字体。界面图标使用内联 SVG。提供细滚动条、流式闪烁光标、极淡 Hero 光晕、代码着色和 brief Markdown 样式。

### 5.4 双主题

- 使用 `html[data-theme="light" | "dark"]`。
- Tailwind 自定义 `dark` variant 同样跟随 `data-theme`。
- 首屏渲染前执行内联脚本：
  - 读取 `localStorage["etomes-theme"]`。
  - 值非法或不存在时跟随 `prefers-color-scheme`，默认 dark。
  - 立即写 `document.documentElement.dataset.theme`，避免闪烁。
- 切换按钮只修改 `data-theme` 并持久化；localStorage 不可用时静默忽略。

---

## 6. 前端功能清单

### 6.1 应用侧栏

必须实现：

- Logo、工作区入口、首页、模板库。
- 并行请求 `/api/apps` 和 `/api/folders`；路由变化或收到 `etomes:apps-changed` 时刷新。
- 应用项显示标题、最新迭代号、更新时间和当前选中态。
- 分区：
  - “收藏”：所有 favorite 应用。
  - “文件夹”：可创建、展开/折叠、显示应用数量和空态。
  - “最近”：当前实现显示**未归入文件夹的应用**，不是严格时间筛选。
- 每个应用“⋯”菜单：
  1. 收藏/取消收藏。
  2. 重命名，1–60 字，Enter 保存、Escape 取消。
  3. 移动到文件夹、移出文件夹、新建文件夹并移动。
  4. 转为文件夹：创建同名文件夹并移入当前应用。
  5. 删除：浏览器二次确认；删除当前应用后回首页。
- 底部显示本地用户状态行。
- 当前没有文件夹重命名/删除 UI，也没有用户切换功能。

### 6.2 模板库

内置 8 个模板，分类为“全部、落地页、游戏、工具、完整网站”：

1. 咖啡店菜单页。
2. 个人作品集。
3. 番茄钟计时器。
4. 房贷计算器。
5. 贪吃蛇小游戏。
6. 2048 数字拼图。
7. 数据看板。
8. 待办清单。

点击卡片跳转 `/?prompt=<完整模板需求>`；只预填，不自动生成。

### 6.3 输入框

- 两种形态：首页 Hero 大卡片、工作室内嵌底部卡片。
- Enter 发送，Shift+Enter 换行；空内容或运行中不能发送。
- 运行中显示停止按钮；组件卸载或停止时 AbortController 中止前端流。
- 前端请求有 150 秒超时兜底，避免一直显示“生成中”。
- 发送成功后清空文本、引用、附件和错误。
- 工作室内显示“生成内容由 AI 产生，请自行判断”。

### 6.4 @文件引用

- 当前工程文件数大于 1 时显示“@ 引用”。
- 可多选真实文件，引用以可删除标签展示。
- 仅迭代时有效；服务端最多取 8 个路径，并只保留当前最新版本中真实存在的路径。
- 引用文件内容本来就在完整工程上下文中；提示词额外列出重点路径，要求 Alex 优先围绕这些文件定位和修改，但仍输出完整工程。
- 非法或已不存在的路径直接过滤，不进入提示词。

### 6.5 附件

前端限制：

- 最多 3 个。
- 单文件最大 512KB，超出跳过并提示。
- 仅文本/代码扩展：`txt md markdown json csv tsv js jsx ts tsx css scss html yml yaml xml log py java go rs sql sh toml ini env`。
- 使用 `File.text()` 读取，每个附件正文最多保留 12,000 字符。
- 附件以标签显示，可单独删除；显示读取后的字符数。

API 再执行防御性校验：最多 3 个，文件名最多 120 字符，正文最多 12,000 字符。附件正文拼入生成上下文；版本 prompt 仅追加 `[附件] 文件名列表`，便于回溯且不重复存整段附件。

### 6.6 语音输入

- 使用浏览器 `SpeechRecognition` 或 `webkitSpeechRecognition`。
- 不支持时完全隐藏按钮。
- 中文 `zh-CN`，启用 interim results，非 continuous。
- 识别文本追加到已有输入；可停止；运行中不可启动。
- 识别错误/结束时清理状态，组件卸载时停止。

### 6.7 Agent 剧场

将扁平 SSE 消息重组为：

- 用户消息气泡。
- 系统活动文本。
- Mike/Alex 回合：头像、姓名、角色、步骤、工具卡片和最终输出。
- 步骤可折叠；流式期间显示“进行中/正在思考”和光标。
- 新消息出现时平滑滚动到底部。

角色视觉：Mike 使用 amber，Alex 使用 emerald，用户使用品牌色。

Mike brief 仅需要轻量 Markdown：标题、列表、段落、粗体；渲染前必须 HTML 转义。Alex 原始输出用可折叠代码卡片展示。历史工作室只重建最新版本的 brief 和最多 300 字入口 HTML 摘要，不恢复完整历史时间线。

### 6.8 Token 用量

- 顶栏显示当前/最近一次生成总 token，估算值加 `≈`。
- hover 显示输入、输出和是否估算。
- Agent 时间线底部显示本轮输入/输出/总用量。
- Mock 模式明确显示“Mock · 不计费”和“本次对话：Mock 模式，不消耗 token”。
- 用量随版本保存，重开应用时显示最新版本保存的用量。

### 6.9 代码面板

“文件”模式：

- 根据路径构建可折叠目录树，目录优先、名称排序。
- 支持文件切换、行号、轻量语法着色、行数和内容长度显示。
- 支持复制当前文件、下载当前文件。
- 支持导出 ZIP：全部源文件 + 自动生成的 README，不包含预览 `__assets`。
- React 工程 README 说明 Node 20+、`npm install/dev/build/preview`；旧静态工程说明直接打开或静态托管。

“变更”模式：

- 显示新增/修改/删除文件列表和每文件增删行数。
- 显示逐行 diff：绿色新增、红色删除、普通上下文。
- 无变更、无历史记录和差异截断均有明确空态。
- 小屏幕可隐藏左侧文件树，但主代码内容仍可用。

### 6.10 分享与发布

- 分享：复制 `${origin}/preview/${appId}`，成功后短暂显示“已复制”。
- 发布：新标签打开同一公开预览链接。
- 公开预览始终取应用最新版本，使用与工作区相同的 sandbox 权限。

---

## 7. 多智能体生成流水线

### 7.1 请求模型

```ts
interface GenerateRequest {
  prompt: string;
  appId?: number;             // 有则迭代，无则新建
  references?: string[];       // 仅迭代有效
  attachments?: { name: string; content: string }[];
}
```

`prompt.trim()` 为空返回 HTTP 400。生成响应为 `text/event-stream; charset=utf-8`，并设置：

```text
Cache-Control: no-cache, no-transform
Connection: keep-alive
X-Accel-Buffering: no
```

### 7.2 新建流程

1. 回显用户消息：`message_start → token → message_end`。
2. Mike 输出 activity 和 message_start。
3. 真实模式：使用 Mike system prompt + 用户需求/附件流式生成 brief。
4. Mock 模式：本地生成固定结构 brief，并分块模拟流式。
5. Mike 遇到 token 超限：提示并终止，不进入 Alex。
6. Mike 遇到其他异常：输出警告，使用简化 brief 继续。
7. 发出 brief 事件和 `delegate_to_alex` 工具事件。
8. Alex 输出 activity 和 message_start。
9. 真实模式：发送 Alex system prompt + 完整 build prompt，逐 token 转发。
10. Mock 模式：输出内置 13 文件 React 贪吃蛇工程，标题和原始需求随输入变化。
11. Alex 任何异常或 token 截断都明确报错并终止，不保存版本。
12. 从原始输出提取全部文件并严格校验；校验失败不保存版本。
13. 发出 `write_file` 与 `render_preview` 工具事件。
14. 从入口 HTML 的 `<title>` 提取应用名，最多 40 字；创建应用。
15. 以全部文件为“新增”计算 changes；事务保存版本和文件。
16. 写入初始长期记忆，失败不影响生成。
17. 发出变更摘要 activity、`files`、`html`、`app`。
18. 非阻塞触发 Webhook。
19. 发出 usage；Mock 必须标 `mock: true` 且不伪造 token。
20. 最外层始终追加 `done`。

### 7.3 迭代流程

在 Alex 之前增加：

1. 读取最新版本；不存在则报“未找到该应用，无法迭代”。
2. 读取全部当前文件、brief，下一迭代号为 `latest.iteration + 1`。
3. 过滤真实 @引用并发出活动消息。
4. 构建三层记忆；发出“整理历史记忆”和结果活动消息。
5. 记忆加载失败则跳过，不阻断本次生成。
6. Alex prompt 包含：原 brief、当前修改要求、附件、记忆、重点引用路径、当前完整工程和固定输出规则。
7. 保存新版本，更新应用标题与 updated_at；changes 相对上一版本计算。
8. 记忆写入本轮需求及变更文件，随后裁剪到上限。

### 7.4 Agent 提示词契约

Mike brief 必须包含：

- 页面定位。
- 目标用户与核心价值。
- 页面结构。
- 视觉风格。
- 交互要求。
- 约束与质量规则：移动优先、无外部图片、内容具体。

Alex 新建与迭代共用严格工程规则；迭代额外要求：

- 保留现有功能，不做无关重写。
- 输出全部文件，包括未修改文件。
- 历史记忆仅供参考，与当前代码冲突时以当前代码为准。
- 不推翻用户已确认的需求和偏好。
- 记忆内容不要写进代码注释。

### 7.5 Mock 模式

- 仅由“没有 API Key”触发。
- 不在真实请求失败、超时、token 截断或格式错误时启用。
- Mock 是真实可玩的 16×16 React 贪吃蛇：开始/暂停/重开、方向键/WASD、空格、屏幕方向键、碰撞、食物、计分。
- Mock 用作无 Key 演示，不代表需求已被真实模型理解。

---

## 8. LLM 配置、流式调用与 Token 控制

### 8.1 配置来源

配置文件为 `data/llm-config.json`。优先级：

```text
界面保存配置 > 环境变量 > 内置默认值
```

默认：

```text
LLM_BASE_URL=https://api.deepseek.com
LLM_MODEL=deepseek-chat
LLM_MAX_TOKENS=8192
LLM_EMBEDDING_MODEL=
```

没有 Key 即 Mock。`clearKey=true` 会将保存的 Key 置空，显式覆盖环境 Key 并回到 Mock；普通保存时留空 apiKey 会保留旧 Key。

### 8.2 服务商预设

| 预设 | Base URL | Chat 模型 | 默认向量模型 |
|---|---|---|---|
| DeepSeek | `https://api.deepseek.com` | `deepseek-chat` | 空 |
| Qwen 通义千问 | `https://dashscope.aliyuncs.com/compatible-mode/v1` | `qwen-plus` | `text-embedding-v3` |
| Kimi | `https://api.moonshot.cn/v1` | `moonshot-v1-8k` | 空 |
| 自定义 | 用户填写 | 用户填写 | 空，可修改 |

设置弹窗支持修改 provider、baseUrl、model、apiKey、embeddingModel、maxTokens，以及清除 Key 回 Mock。没有“连接测试”按钮，保存不代表联网验证成功。

### 8.3 Chat 请求

端点拼接规则：

- Base URL 去掉末尾 `/`。
- 已以 `/v1` 结尾：追加 `/chat/completions`。
- 否则追加 `/v1/chat/completions`。

请求体：

```json
{
  "model": "<model>",
  "messages": [],
  "stream": true,
  "max_tokens": 8192,
  "stream_options": { "include_usage": true }
}
```

使用 `Authorization: Bearer <key>`，逐行解析上游 SSE `data:`；`[DONE]` 结束，读取 `choices[0].delta.content` 和末尾 usage。

### 8.4 Token 上限与失败语义

- 默认 8192；设置 API 将其取整并限制在 256–32768。
- 同时依赖两种截断检测：
  1. 上游 `finish_reason === "length"`。
  2. 本地字符硬上限 `maxTokens × 6`，防止网关不遵守 `max_tokens`。
- 触发后取消 reader 并抛 `TokenLimitError`。
- Mike 或 Alex 截断都停止本轮，不保存不完整版本。

### 8.5 Token 统计

- 服务商返回 usage：使用真实 `prompt_tokens/completion_tokens/total_tokens`，`estimated=false`。
- 未返回：按约 2.5 字符/token 分别估算输入和输出，`estimated=true`。
- 一轮汇总所有 `streamChat` 调用：新建通常为 Mike + Alex；迭代为 Alex，若发生摘要压缩还包括压缩调用。
- Embedding 接口当前不统计 token。
- 每次 LLM HTTP 非 2xx 错误只保留响应前 200 字用于错误信息。

### 8.6 API Key 安全

- GET `/api/settings` 永不返回明文 Key，只返回 `hasKey` 和掩码。
- 长度不超过 8 的 Key 显示 `****`；否则显示前 4 + `…` + 后 4。
- POST 不传或传空 apiKey 表示保留旧 Key；`clearKey=true` 才清除。
- Key 以 JSON 保存在服务器本地；当前未加密。生产环境必须限制数据目录和设置 API 的访问权限。

---

## 9. 生成工程输出协议与校验

### 9.1 文件输出格式

代码块之外不允许解释文字，每个文件使用：

````text
FILE: src/App.tsx
```tsx
完整文件内容
```
````

解析器使用 `FILE: path + fenced code block` 提取内容；重复路径和不安全路径忽略。内容去掉首尾空白。

### 9.2 必需文件

每个新 React/Vite 工程必须有：

```text
package.json
index.html
tsconfig.json
vite.config.ts
src/vite-env.d.ts
src/main.tsx
src/App.tsx
src/index.css
```

额外文件必须真实被引用，建议放在 `src/pages`、`src/components`、`src/hooks`、`src/lib`。

### 9.3 硬性校验

| 规则 | 限制 |
|---|---|
| 文件数 | 10–16，含必需文件 |
| 路径长度 | 最大 200 |
| 路径安全 | 禁止绝对路径、反斜杠、NUL、盘符、空段、`.`、`..`、首尾空格 |
| 单文件大小 | 最大 120,000 字符 |
| 工程总大小 | 最大 500,000 字符 |
| 额外文件 | 只能在 `src/`，扩展仅 TS/TSX/CSS/JSON |
| HTML | 完整 html、存在 `id="root"`、module script 指向 `/src/main.tsx` |
| 入口 | `createRoot`，并相对导入 `./App` 或 `./App.tsx` |
| scripts | 仅允许 `dev/build/preview`，值必须为字符串 |
| runtime dependencies | 必须且只能含 `react`、`react-dom` |
| devDependencies | 必须且只能含 `vite`、`@vitejs/plugin-react`、`typescript`、`@types/react`、`@types/react-dom` |
| package.json | 必须为合法 JSON |

提示词还应要求：

- 源码仅允许 `react`、`react-dom/client`、`react/jsx-runtime` 和项目内相对导入。
- 禁止 `@/` 别名、其他 npm 包、Node 内置模块、外部 JS/CSS CDN、生命周期脚本。
- 使用真实 React 状态与交互，不允许纯静态展示。
- 移动优先、无外部图片、内容具体、中文 `<title>`。
- 导出后可执行 `npm install && npm run build`。

---

## 10. 实时预览与报错自愈

### 10.1 esbuild 虚拟构建

从当前版本 `app_files` 创建内存 Map，不写入临时工程，不执行 npm install。

构建参数：

- entry：`src/main.tsx`。
- browser、ESM、ES2020、automatic JSX、minify、inline sourcemap。
- `process.env.NODE_ENV=production`。
- 输出 `app.js` 和可选 `app.css`。
- 总构建产物最大 2MB。
- 最多缓存 4 个版本，LRU 淘汰。
- 同版本并发请求共享一个 in-flight Promise。
- 构建诊断最多 6 条，含文件、行、列和脱敏消息；隐藏宿主绝对路径。

相对导入依次尝试：原路径、`.tsx`、`.ts`、`.css`、`.json`、`/index.tsx`、`/index.ts`。禁止路径越界和不在白名单中的 bare import。

### 10.2 预览资源路由

`GET /api/preview/:versionId/[[...path]]`：

- versionId 必须是数字；路径必须通过安全校验。
- 默认路径为 `index.html`。
- React 工程仅允许返回：
  - 重写后的 `index.html`。
  - `__assets/app.js`。
  - `__assets/app.css`。
- 入口移除 `/src/main.tsx` script，注入构建后的 CSS/JS URL 和错误探针。
- 构建失败返回 HTTP 500 的可读诊断页面，并 postMessage `build-error`；不能替换成 Mock 页面。
- 响应使用 `Cache-Control: no-store`、`Access-Control-Allow-Origin: *`、`X-Content-Type-Options: nosniff`。
- 旧单 HTML/静态多文件版本按原路径直接返回，并注入错误探针。

### 10.3 沙箱与错误探针

iframe sandbox 固定为：

```text
allow-scripts allow-forms allow-popups
```

**不得添加 `allow-same-origin`**。前端通过 `event.source === 当前 iframe.contentWindow` 校验消息来源，不能只信任 `event.data`。

探针捕获：

- `window.error`。
- `unhandledrejection`。
- 可用时包装 `window.reportError`。

忽略 `Script error.`，同一消息 500ms 内去重。构建错误和运行时错误统一交给工作区。

### 10.4 自愈策略

- 每个 versionId 在当前 Workspace 生命周期最多自动修复一次。
- 错误文本最多 3,000 字。
- 如果当前仍在生成，先保存待修复错误，生成结束且版本仍匹配时再触发。
- 自动发送迭代请求，要求修复错误并重新输出完整工程。
- 不允许无限自动循环；用户之后仍可手动继续修改。

---

## 11. 三层记忆与向量数据库

### 11.1 三层结构

| 层 | 数据来源 | 注入方式 |
|---|---|---|
| 短期记忆 | 最近 3 个版本 prompt | 保留原文的清理/截断版本 |
| 压缩记忆 | 最近窗口之外的历史版本 | 合并为滚动摘要 |
| 长期记忆 | 每轮成功生成的需求与变更文件 | 当前问题向量检索 Top 4 |

只在迭代时构建记忆；新建无历史可召回。注入文本分为“历史需求摘要、最近修改记录、相关历史记忆”。

### 11.2 关键常量

| 常量 | 值 |
|---|---:|
| `RECENT_TURNS` | 3 |
| `RECALL_TOP_K` | 4 |
| `SUMMARY_MAX_CHARS` | 1200 |
| 单条近期 prompt 注入上限 | 180 字符 |
| 单条召回内容注入上限 | 240 字符 |
| 入库记忆内容上限 | 600 字符 |
| 单应用记忆上限 | 80 条 |
| 降级余弦最低分数 | 0.12 |
| 向量维度 | 512 |
| Embedding 输入上限 | 4000 字符 |
| Embedding API 超时 | 8 秒 |
| 摘要 LLM maxTokens | 400 |

### 11.3 滚动压缩

设最新迭代为 `maxIteration`：

```text
compressibleUntil = max(0, maxIteration - 3)
```

若 `compressibleUntil > stored.coveredIteration`，只压缩尚未覆盖且不超过该位置的版本，再合并旧摘要并更新覆盖进度。

真实模式调用 LLM，要求保留产品目标、已确认功能、视觉/交互约束、已放弃方案，不臆造、不写代码，目标不超过 500 字；最终存储最多 1200 字符。失败或 Mock 时使用启发式要点，不阻断生成。

### 11.4 向量生成

优先条件：同时存在 API Key 和 embeddingModel。

Embedding 端点与 chat 一样避免重复 `/v1`，请求：

```json
{
  "model": "text-embedding-v3",
  "input": "<最多4000字符>",
  "dimensions": 512,
  "encoding_format": "float"
}
```

返回向量超过 512 维则截断，不足补零，最后做 L2 归一化。接口未配置、非 2xx、超时、网络异常或格式不正确时自动降级本地向量。

本地算法：

- 小写化并压缩空白。
- 特征包括单字符、相邻双字符（`b:` 前缀）、英文/数字/下划线单词（`w:` 前缀）。
- 使用 32 位 FNV-1a 风格哈希映射到 512 个桶。
- 按哈希奇偶做 `+1/-1` 累加。
- 最终 L2 归一化。
- 模型来源记录为 `local-hash`；它是词法相似度，不应宣称是服务商语义嵌入。

### 11.5 sqlite-vec 检索

- 初始化 better-sqlite3 后调用 `sqliteVec.load(db)`。
- vec0 表使用 `app_id INTEGER PARTITION KEY` 和 `embedding float[512]`。
- `vec_memories.rowid` 与 `app_memories.id` 对齐。
- better-sqlite3 写 vec0 的 rowid/appId 时必须传 `BigInt`。
- KNN 以 L2 distance 升序，先取 `Top4 + 最近窗口3 = 7` 条，再排除已被近期窗口/摘要范围覆盖的较新记录，最终最多 4 条。
- sqlite-vec 路径当前不额外设相似度阈值。
- 扩展加载或查询失败时降级：最多读取该应用最近 200 条非空向量，在 JS 中计算余弦，过滤 `<0.12`，排序取 Top 4。
- 扩展失败打印告警，不阻断主流程。

### 11.6 记忆写入与清理

每轮成功版本写入一条记忆：

```text
[初始需求/第N轮修改] 需求：...
变更文件：path1、path2 ...
```

需求清理后最多 300 字；变更路径最多直接列 12 个；整条记忆最多 600 字。保存文本、向量、模型来源、appId、versionId、iteration、kind。

超过 80 条时删除最旧记忆及对应向量。删除应用时同步删除记忆、摘要、向量、文件、版本和应用记录。记忆写入失败静默跳过，不让成功生成变成失败。

---

## 12. 文件变更 Diff 设计

### 12.1 数据结构

```ts
type FileChangeStatus = "added" | "modified" | "removed";
type DiffLineType = "context" | "add" | "remove";

interface FileChange {
  path: string;
  status: FileChangeStatus;
  additions: number;
  deletions: number;
  lines: { type: DiffLineType; content: string }[];
  truncated?: boolean;
}

interface ChangeSummary {
  files: FileChange[];
  additions: number;
  deletions: number;
}
```

### 12.2 算法

- 新建版本：上一快照视为空，所有文件为 added。
- 迭代：按 path 比较新旧内容，识别新增、内容变化、删除。
- 行级 diff 先裁掉公共前缀和后缀。
- 中间区域若 `leftLines × rightLines <= 40000`，使用 LCS 动态规划与回溯。
- 超过 40000 单元格时退化为整块删除 + 新增，避免 CPU/内存过高。
- 变更前后各保留 2 行上下文。
- 单文件最多保存/显示 300 行 diff；增删统计在截断前计算，`truncated=true`。
- changes 以 JSON 随版本保存，SSE `files` 事件同步推送。

---

## 13. 数据模型

数据库位置：`path.join(process.cwd(), "data", "etomes.db")`。启用 WAL。所有写版本、删除应用等多步操作使用事务。

### 13.1 核心 DDL

```sql
CREATE TABLE IF NOT EXISTS apps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  prompt TEXT NOT NULL,
  favorite INTEGER NOT NULL DEFAULT 0,
  folder_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS folders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS app_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  app_id INTEGER NOT NULL,
  html TEXT NOT NULL,
  brief TEXT,
  prompt TEXT NOT NULL,
  iteration INTEGER NOT NULL DEFAULT 1,
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  tokens_estimated INTEGER NOT NULL DEFAULT 0,
  changes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (app_id) REFERENCES apps(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_versions_app ON app_versions(app_id);

CREATE TABLE IF NOT EXISTS app_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  version_id INTEGER NOT NULL,
  path TEXT NOT NULL,
  content TEXT NOT NULL,
  FOREIGN KEY (version_id) REFERENCES app_versions(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_files_version ON app_files(version_id);

CREATE TABLE IF NOT EXISTS connectors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS scheduled_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  prompt TEXT NOT NULL,
  interval_minutes INTEGER NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  next_run_at INTEGER,
  last_run_at INTEGER,
  last_app_id INTEGER,
  last_error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS app_memories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  app_id INTEGER NOT NULL,
  version_id INTEGER,
  iteration INTEGER NOT NULL DEFAULT 1,
  kind TEXT NOT NULL DEFAULT 'turn',
  content TEXT NOT NULL,
  embedding_model TEXT NOT NULL DEFAULT 'local-hash',
  embedding BLOB,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (app_id) REFERENCES apps(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_memories_app ON app_memories(app_id);

CREATE TABLE IF NOT EXISTS app_memory_summaries (
  app_id INTEGER PRIMARY KEY,
  summary TEXT NOT NULL,
  covered_iteration INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
```

sqlite-vec 可用时创建：

```sql
CREATE VIRTUAL TABLE IF NOT EXISTS vec_memories USING vec0(
  app_id INTEGER PARTITION KEY,
  embedding float[512]
);
```

### 13.2 数据行为

- `app_versions.html` 冗余保存 `index.html`，用于标题、旧版本兼容和历史摘要。
- `app_versions.changes` 为 ChangeSummary JSON。
- 版本文件按插入 id 排序读取。
- 若旧版本没有 `app_files`，自动将 `app_versions.html` 回退成单文件 `index.html`。
- 创建版本时事务插入版本、全部文件，并更新应用 `updated_at`。
- 应用列表使用子查询关联最新版本，按 `updated_at DESC`。
- 最新版本排序：`iteration DESC, id DESC`。
- 旧库启动时补 token、changes、favorite、folder_id 字段。
- 当前删除逻辑显式逐表清理，不应只依赖外键 cascade。
- 文件夹删除的数据层能力可保留：先将其中应用移出再删文件夹；但当前没有对应 API/UI 要求。

---

## 14. 共享类型与 SSE 协议

### 14.1 核心实体

```ts
interface ProjectFile { path: string; content: string }
interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimated: boolean;
}
interface AppVersion {
  id: number;
  appId: number;
  html: string;
  files?: ProjectFile[];
  brief: string | null;
  prompt: string;
  iteration: number;
  createdAt: string;
  usage?: TokenUsage;
  changes?: ChangeSummary;
}
interface AppRecord {
  id: number;
  title: string;
  prompt: string;
  createdAt: string;
  updatedAt: string;
  favorite: boolean;
  folderId: number | null;
  latestVersion?: AppVersion;
}
```

另外定义 FolderRecord、ConnectorRecord、ScheduledTaskRecord，字段与数据库 camelCase 映射一致。

### 14.2 SSE 帧格式

每帧：

```text
data: <单个 JSON SSEEvent>\n\n
```

事件类型：

| 事件 | 关键字段 | 前端行为 |
|---|---|---|
| `message_start` | role/name | 新建流式消息 |
| `token` | role/content | 追加到匹配的最后流式消息 |
| `message_end` | role | 标记完成 |
| `brief` | brief/role | 保存 brief；当前 hook 主要依靠 message 内容展示 |
| `activity` | role/name/content | 添加系统或 Agent 步骤 |
| `tool` | role/name/toolName/toolDetail | 添加工具卡片 |
| `files` | files/appId/versionId/changes | 更新完整工程、入口、版本和 diff |
| `html` | html/appId/versionId | 更新入口 HTML |
| `app` | appId/versionId | 确认应用与版本 |
| `usage` | usage/mock/appId/versionId | 更新 token 或 Mock 标记 |
| `error` | error | 显示明确错误 |
| `done` | 无 | 流结束标记 |

通用可选字段包括 role、name、content、appId、versionId、html、files、changes、brief、toolName、toolDetail、usage、mock、error。

前端按空行拆帧，忽略非 `data:` 和非 JSON 帧。React 状态更新必须使用不可变对象，不能在 updater 中原地修改消息。

---

## 15. HTTP API 完整列表

所有 API 当前均无鉴权，重建 Demo 时保持路径一致；公网部署必须另加访问控制。

### 15.1 生成与应用

| 方法/路径 | 请求 | 成功响应与校验 |
|---|---|---|
| `POST /api/generate` | GenerateRequest | SSE；prompt 必填；附件防御性截断 |
| `GET /api/apps` | 无 | AppRecord[]，含最新版本 |
| `GET /api/apps/:id` | 路径 id | 应用详情；latestVersion.files 为完整文件；不存在 404 |
| `PATCH /api/apps/:id` | `title?/favorite?/folderId?` | `{ok:true}`；至少一个字段 |
| `DELETE /api/apps/:id` | 无 | `{ok:true}`，级联清理应用数据 |

PATCH 规则：id 为正整数；title 为 1–60 字；favorite 必须 boolean；folderId 为 null 或真实存在的正整数文件夹 id。

### 15.2 文件夹

| 方法/路径 | 请求 | 响应 |
|---|---|---|
| `GET /api/folders` | 无 | FolderRecord[] |
| `POST /api/folders` | `{name}` | 新建文件夹；名称 1–40 字 |

当前没有文件夹 PATCH/DELETE API。

### 15.3 设置

| 方法/路径 | 请求/响应 |
|---|---|
| `GET /api/settings` | 返回 provider/baseUrl/model/hasKey/maskedKey/maxTokens/embeddingModel/mock，不返回明文 Key |
| `POST /api/settings` | 保存配置；baseUrl/model 必填；maxTokens 256–32768；embeddingModel 最多 80 字 |

POST 返回 `{ok:true, mock}`；异常返回 500 JSON error。

### 15.4 定时任务

| 方法/路径 | 行为 |
|---|---|
| `GET /api/scheduled-tasks` | 按 id 倒序返回任务 |
| `POST /api/scheduled-tasks` | 创建任务并设置首次执行时间 |
| `PATCH /api/scheduled-tasks/:id` | 启停或修改间隔并重新排期 |
| `DELETE /api/scheduled-tasks/:id` | 删除任务，不影响已生成应用 |
| `POST /api/scheduled-tasks/:id/run` | 立即执行一次，返回 appId/versionId/error |

创建规则：prompt 1–2000 字；intervalMinutes 为整数，API 接受 1–10080 分钟。UI 提供 30 分钟、1 小时、6 小时、1 天、1 周，默认 1 小时。

PATCH 规则：enabled 必须 boolean；停用时 nextRunAt=null；重新启用或修改间隔时从当前时间重新计算。立即执行接口 `maxDuration=300`，任务不存在返回 404；即使任务处于暂停状态，手动执行仍可运行，执行后仍保持无下次排期。

### 15.5 连接器

| 方法/路径 | 行为 |
|---|---|
| `GET /api/connectors` | 连接器列表 |
| `POST /api/connectors` | 创建，默认启用 |
| `PATCH /api/connectors/:id` | 修改 name/url/enabled，至少一个字段 |
| `DELETE /api/connectors/:id` | 删除 |

名称 1–40 字；URL 必须是有效 http/https 绝对地址且规范化后最多 500 字。当前只校验协议，没有 SSRF 地址段限制，公网版本应额外阻断内网目标。

### 15.6 预览

`GET /api/preview/:versionId/*` 的详细行为见第 10 节。非法 version/path 返回 400，不存在返回 404，React 构建失败返回 500 诊断 HTML。

---

## 16. 定时任务与 Webhook

### 16.1 调度器

- `instrumentation.ts register()` 只在 Node runtime 注册，生产 build 阶段跳过。
- globalThis 标记避免热更新重复启动。
- 每 15 秒检查 `enabled=1 AND (next_run_at IS NULL OR next_run_at<=now)`。
- `ticking` 锁避免 tick 重入；到期任务按 id 顺序串行执行。
- 每次任务创建新应用，复用完整生成 pipeline。
- 执行后记录 lastRunAt、lastAppId、lastError 和 nextRunAt。
- 下一次时间按本次开始执行时间 `ranAt + interval` 计算，不补跑停机期间遗漏的每一次任务。
- 定时器 `unref`，不阻止进程退出。
- 这是 in-process 调度，必须 PM2/服务常驻；不适合多实例同时运行。

### 16.2 Webhook 事件

仅在版本成功保存后异步并行推送所有启用连接器，不阻塞 SSE 收尾。

请求：

```text
POST <connector.url>
Content-Type: application/json
X-Etomes-Event: app.generated
Timeout: 5s
```

Payload：

```json
{
  "event": "app.generated",
  "appId": 1,
  "versionId": 1,
  "title": "应用标题",
  "prompt": "原始需求及附件名",
  "iteration": 1,
  "files": ["package.json", "index.html"],
  "createdAt": "ISO-8601"
}
```

使用 `Promise.allSettled`；网络异常只打印日志，不影响生成。当前没有重试、签名、持久化投递记录，也不根据 HTTP 非 2xx 单独记错误。

---

## 17. 错误处理与边界行为

| 场景 | 必须行为 |
|---|---|
| 无 API Key | Mock 全流程可运行，明确不计费 |
| Mike 普通异常 | 警告 + 简化 brief，继续 Alex |
| Mike token 截断 | 停止，不生成代码 |
| Alex 普通异常 | 报错，不保存版本 |
| Alex token 截断 | 报错，不保存版本，不回退 Mock |
| 文件格式/数量/依赖/路径校验失败 | 报错，不保存版本 |
| 记忆构建失败 | 跳过记忆，继续生成 |
| 记忆写入失败 | 忽略，不影响已保存版本 |
| sqlite-vec 不可用 | 告警并降级 JS 余弦 |
| Embedding API 失败 | 降级本地词法向量 |
| 预览构建失败 | 返回真实诊断，触发最多一次自愈 |
| Webhook 失败 | 记录日志，不影响生成 |
| 用户停止/150 秒超时 | 中止前端读取并解除 running；不得伪造成功 |
| Mock 迭代无实际内容变化 | changes 可为 0，不伪造文件变更 |

---

## 18. 安全与资源约束

重建时至少保留：

1. 所有生成文件路径和预览请求路径统一经过 `isSafeProjectPath`。
2. 不在宿主执行生成工程的 npm scripts、Vite config 或任意 Node 代码。
3. esbuild 仅加载白名单 React 包和虚拟项目内相对导入。
4. iframe 不授予同源权限；postMessage 校验 source。
5. 生成文件数量、单文件、总源码和构建产物均有限制。
6. 预览构建缓存有 LRU 上限，同版本构建去重。
7. 构建诊断脱敏宿主路径。
8. 设置 GET 不泄露 API Key；数据目录不应作为静态资源公开。
9. LLM 输出和预览失败不能使用 Mock 掩盖。
10. Markdown brief 渲染先转义 HTML。

当前 Demo 边界：无认证、无限流、无多用户隔离；设置/生成/删除/连接器接口若直接暴露公网会有安全风险。Webhook 也需 SSRF 防护。它们属于生产加固项，不要误写为当前已实现。

---

## 19. 配置、构建与部署

### 19.1 环境变量

```bash
LLM_API_KEY=
LLM_BASE_URL=https://api.deepseek.com
LLM_MODEL=deepseek-chat
LLM_MAX_TOKENS=8192
LLM_EMBEDDING_MODEL=
PORT=3000
HOSTNAME=0.0.0.0
```

- 不配 Key 即 Mock。
- Qwen 可配置 `LLM_EMBEDDING_MODEL=text-embedding-v3`；其他无向量接口的服务商留空。
- 本地开发可复制为 `.env.local`，服务器使用 `.env`。
- 修改向量模型不会重建旧向量；当前实现要求新旧向量都适配 512 维，语义空间切换后的召回质量不属于已解决问题。

### 19.2 常用命令

```bash
npm install
npm run dev
npm run build
npm run start:standalone
npm run lint
```

`npm run build` 后自动执行 `postbuild`。当前仓库未发现独立 `*.test.*`/`*.spec.*` 测试文件，重建时应把第 21 节验收场景自动化。

### 19.3 standalone 资源补齐

`next build` 不会自动复制所有资源，因此 postbuild 必须：

- 复制 `.next/static` 到 `.next/standalone/.next/static`。
- 存在时复制 `public`。
- 完整复制动态运行时依赖：`better-sqlite3`、`bindings`、`file-uri-to-path`、`esbuild`、`react`、`react-dom`、`scheduler`、`sqlite-vec`。
- 复制 `sqlite-vec-*` 平台原生包，如 Linux x64 的 `vec0.so`。
- 复制 `@esbuild/*` 当前平台原生二进制。
- 缺关键包时构建脚本应失败，而不是生成缺资源的包。

启动：

```bash
node .next/standalone/server.js
```

standalone 必须能在脱离原项目 `node_modules` 的情况下运行，并保留 SQLite、向量检索和 React 预览能力。

### 19.4 PM2

- 应用名 `etomes`。
- script `.next/standalone/server.js`。
- 单实例 fork 模式，避免内存调度器和预览缓存多实例问题。
- `max_memory_restart=400M`。
- 自动重启、合并日志、带时间戳。
- 日志在 `logs/pm2-error.log` 和 `logs/pm2-out.log`。
- 环境为 production、端口 3000、监听 0.0.0.0。

### 19.5 Nginx

反向代理到 `127.0.0.1:3000`，必须包含：

```nginx
proxy_http_version 1.1;
proxy_buffering off;
proxy_cache off;
chunked_transfer_encoding on;
proxy_read_timeout 300s;
proxy_send_timeout 300s;
```

同时转发 Host、X-Real-IP、X-Forwarded-For、X-Forwarded-Proto。可先用 IP/`server_name _`，无需等待域名备案。

### 19.6 更新与备份

`deploy.sh`：git fast-forward pull → npm ci/install → build → prune dev dependencies → PM2 reload/start → save。

备份至少包含：

```text
data/etomes.db（含 WAL 一致性处理）
data/llm-config.json（含敏感 Key，需加密保护）
```

---

## 20. 功能总清单（重建范围）

### A. 生成与协作

- [ ] 自然语言新建应用。
- [ ] Mike 结构化 brief 流式输出。
- [ ] Alex 完整 React/Vite 工程流式输出。
- [ ] 活动步骤和工具调用卡片。
- [ ] 真实模型与无 Key Mock 双模式。
- [ ] 严格 token 上限和明确失败。
- [ ] 同应用持续迭代，版本号递增。
- [ ] @真实文件引用。
- [ ] 文本/代码附件进入生成上下文。
- [ ] 浏览器语音输入。

### B. 预览与代码

- [ ] esbuild 内存构建与右侧 iframe 预览。
- [ ] 构建诊断和运行时错误采集。
- [ ] 每版本最多一次自动修复。
- [ ] 旧单 HTML/静态多文件兼容。
- [ ] 可折叠文件树和轻量语法高亮。
- [ ] 文件复制与下载。
- [ ] 完整源工程 ZIP + README。
- [ ] 逐行 diff、文件状态和增删统计。
- [ ] 公开最新版本预览链接。

### C. 记忆与数据

- [ ] SQLite 应用/版本/文件持久化。
- [ ] 最近 3 轮短期记忆。
- [ ] 更早历史滚动摘要。
- [ ] 512 维 Embedding，API/本地双来源。
- [ ] sqlite-vec 按应用 KNN。
- [ ] Top 4 相关历史召回。
- [ ] 余弦降级、80 条裁剪、删除级联。
- [ ] token 精确/估算统计与版本持久化。
- [ ] changes 随版本持久化。

### D. 管理与自动化

- [ ] 收藏、重命名、移动文件夹、转为文件夹、删除。
- [ ] 文件夹创建和折叠分区。
- [ ] 8 个模板与分类筛选。
- [ ] DeepSeek/Qwen/Kimi/自定义模型设置。
- [ ] API Key 掩码、保留和清除。
- [ ] 定时任务创建、暂停、启用、删除、立即执行。
- [ ] Webhook 创建、启停、删除和生成事件推送。
- [ ] 白天/黑夜主题及刷新持久化。
- [ ] standalone、PM2、Nginx、更新脚本。

---

## 21. 验收测试清单

### 21.1 构建与基础页面

1. Node 20+ 下安装、TypeScript 检查和生产构建通过。
2. `/`、`/templates` 可打开；深/浅主题无首屏闪烁，刷新保持选择。
3. 模板分类正确，点击后需求只预填不自动发送。
4. 无 Key 时设置页和生成结果都明确标 Mock。

### 21.2 新建与流式

5. 输入合法需求后，用户消息、Mike brief、Alex 代码按顺序流式出现。
6. 完成后生成 10–16 文件完整工程，版本落库，预览可运行。
7. 新地址变为 `/studio/:id`，当前时间线不丢失，侧栏自动刷新。
8. 停止按钮可解除运行状态；网络错误可见且不保存版本。
9. Mock 贪吃蛇可开始、暂停、重开、转向和计分，token 显示不计费。

### 21.3 真实模型失败语义

10. 无效 Key/上游 4xx/5xx 显示真实错误，不出现 Mock 成功版本。
11. 将 maxTokens 设为 256 并生成大需求，截断后明确提示且不保存版本。
12. 模拟缺失入口、依赖越界、路径穿越、9 个或 17 个文件，均拒绝保存。
13. 服务商无 usage 时显示 `≈`；有 usage 时显示精确输入/输出。

### 21.4 迭代与记忆

14. 第二次提问基于最新完整代码生成新版本，旧版本仍存在。
15. @引用只接受真实路径，服务端最多 8 个；提示词包含重点文件列表。
16. 附件最多 3 个、512KB、文本扩展和 12000 字符限制生效；版本记录附件名。
17. 第 4 轮及以后触发滚动摘要，coveredIteration 正确前进且不重复压缩。
18. 近期 3 轮、摘要、Top 4 召回按约定注入；无关历史不应在降级检索中低于阈值仍返回。
19. sqlite-vec 扩展可加载，512 维写入和按 appId 分区 KNN 成功。
20. 停用扩展后自动余弦降级，主流程仍成功。
21. 无 Embedding 模型时使用 local-hash；API 失败时同样降级。
22. 记忆超过 80 条自动清理；删除应用后记忆、摘要、向量、文件和版本均无残留。

### 21.5 预览、代码与 diff

23. React 预览只允许白名单导入，任意包、Node 模块和 `../` 越界失败。
24. iframe 无 allow-same-origin；非当前 iframe 的 postMessage 被忽略。
25. 构建失败显示真实文件/行/列诊断，并最多触发一次修复。
26. 运行中收到错误时延迟到本轮结束再自愈，避免重复生成。
27. 文件树展开/折叠、文件切换、复制、下载、ZIP 导出均正常。
28. ZIP 解压后 `npm install`、`npm run build` 通过，且不包含 `__assets`。
29. 新增/修改/删除文件的 diff、增删行数和上下文正确；大文件截断不卡死。
30. 重开最新版本后仍可看到其保存的 changes 和 usage。

### 21.6 管理与自动化

31. 收藏、重命名边界、移动/移出/新建文件夹、转为文件夹和删除确认正确。
32. 定时任务按间隔生成新应用；暂停不自动执行，重新启用会重排。
33. 立即执行返回新 appId/versionId；失败记录 lastError；删除任务不删应用。
34. 服务进程停止后无 in-process 调度，这是已知约束。
35. Webhook 只发启用项，payload/header 正确，5 秒超时且失败不影响 SSE。
36. 设置 GET 不泄露 Key；留空保存保留 Key，clearKey 后回 Mock。

### 21.7 独立部署

37. standalone 脱离原项目 node_modules 启动后，首页/API 200。
38. SQLite、better-sqlite3 原生绑定、sqlite-vec 原生扩展、esbuild 预览均正常。
39. Nginx 下 SSE 逐帧到达，不被缓冲到结束。
40. PM2 重启后数据仍在，定时调度恢复且不重复注册。

---

## 22. 推荐实施顺序

其他 Coding Agent 应按以下顺序实现，避免先做 UI 后返工协议：

1. **工程基座**：Next/React/TS/Tailwind、Node runtime、目录和共享类型。
2. **数据层**：SQLite DDL、迁移、应用/版本/文件事务和旧版本回退。
3. **LLM 客户端**：配置优先级、Chat SSE、token 上限、usage、Mock 开关。
4. **生成协议**：Mike/Alex prompts、FILE 提取、完整工程校验。
5. **生成流水线**：新建/迭代、SSE、持久化、错误语义。
6. **预览引擎**：虚拟 esbuild、缓存、资源路由、沙箱、自愈。
7. **前端主闭环**：Workspace、usePipeline、Agent 剧场、输入、预览。
8. **代码与版本体验**：文件树、ZIP、token 展示、diff 和历史恢复。
9. **记忆系统**：Embedding、本地降级、sqlite-vec、压缩、召回、裁剪。
10. **管理能力**：侧栏、模板、设置、主题、附件、引用和语音。
11. **自动化**：定时任务、instrumentation、Webhook。
12. **部署与验收**：standalone 原生依赖、PM2/Nginx、完整测试清单。

每一步完成后先运行对应验证，再进入下一步；不要用硬编码成功结果替代未实现能力。

---

## 23. 当前边界与后续扩展（不属于本次重建必做）

- 两智能体串行，尚无 Reviewer/Tester 并行审查。
- 无用户系统、权限、分享有效期和私有预览。
- 无完整历史消息持久化与任意版本回滚 UI。
- 无跨进程任务锁、分布式调度和 Webhook 可靠投递。
- 无生成工程任意第三方依赖、后端服务、数据库或真实云部署。
- 向量模型切换后的旧向量重建尚未实现。
- 预览缓存和调度状态均为单进程内存状态。
- 自动化测试需要补齐。
- 可扩展方向：Reviewer 智能体、预览可视化编辑、版本时间线、鉴权限流、Webhook 签名重试、任务持久队列、向量重建任务。

---

## 24. 最终 Definition of Done

只有同时满足以下条件，才可宣称 Etomes 重建完成：

- 功能总清单全部实现，不以静态截图或硬编码结果代替。
- 新建、迭代、预览、代码、diff、用量、记忆形成同一版本数据源。
- 真实模型失败绝不回退 Mock；所有不完整工程均不保存。
- 生成 ZIP 可独立安装和构建，standalone 可脱离开发目录运行。
- SQLite 与 sqlite-vec 数据经过重启、裁剪和删除测试。
- 长对话下上下文由近期窗口、摘要和 Top K 检索共同限制，不随轮次无限线性增长。
- 桌面主流浏览器完成核心交互验收，移动端布局不溢出。
- 生产环境明确处理鉴权、敏感配置、SSRF、限流和单机调度边界。
