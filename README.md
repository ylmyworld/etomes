# Etomes

Etomes 是一个「多智能体应用生成器」：你用一句话描述想法，产品经理 Mike 拆解需求，工程师 Alex 产出一个完整的 React + TypeScript + Vite 工程，浏览器内即时打包并在沙箱 iframe 中预览，每一次生成都保存为不可变版本。

## 功能概览

| 模块 | 能力 |
| --- | --- |
| 生成流程 | 计划模式（Mike 拆解 → 用户确认 → Alex 实现）/ 构建模式（跳过 Mike，直接实现） |
| 输入增强 | 文本/代码附件、@ 引用工程文件、引用历史对话、专家预设、技能预设、连接器 |
| 预览 | esbuild-wasm 浏览器内打包、沙箱 iframe、刷新、选择元素、修改文本、运行错误自动修复 |
| 代码 | 文件树浏览、语法高亮、本轮变更 diff、单文件复制/下载、整包导出 ZIP |
| 版本 | 不可变版本、回退（生成新版本）、点赞/点踩、点踩原因反馈、工作时长与 token 统计 |
| 历史版本 | 版本列表 + 搜索 / 来源 / 评价筛选、任意两版本行级差异对比、预览与回退 |
| 对话历史 | 模糊搜索并跳转高亮、回到最新 |
| 项目管理 | 应用列表、搜索与排序、收藏、重命名、文件夹分组、删除 |
| 分享发布 | 复制公开链接、独立公开预览页 |
| 连接器 | GitHub / Gitee 令牌校验，邮箱格式校验，飞书 / 钉钉群机器人（生成新版本时通知） |

## 技术结构

```
app/frontend          React 18 + TypeScript + Vite + Tailwind + shadcn/ui
  src/pages           首页 / 工作台 / 项目 / 模板库 / 公开预览
  src/components/etomes
                      Workspace（编排）、AgentTheater（对话）、ChatInput、
                      PreviewFrame、CodeView、VersionHistoryDialog、
                      ConnectorsDialog、AppSidebar
  src/hooks/usePipeline.ts
                      生成流水线：流式调用、确认等待、版本保存、回退、可视化编辑
  src/lib/etomes      llm / prompts / preview(esbuild) / diff / fuzzy / presets …
app/backend           FastAPI + SQLAlchemy（Atoms Cloud）
  routers/studio.py   /api/v1/studio：应用、文件夹、版本、评价、反馈、连接器、记忆
  services/studio_project.py
                      工程产物校验与版本间 diff 汇总
```

数据表：`apps`、`app_versions`、`version_stats`、`version_feedbacks`、`app_memory_summaries`、`folders`、`connectors`。

## 关键设计取舍

- **版本不可变**：回退不是修改历史，而是以旧版本内容创建新版本，历史永远可追溯。
- **滚动记忆**：迭代时只带近几轮原文 + 更早历史的摘要，控制上下文长度与 token 成本。
- **前端打包预览**：用 esbuild-wasm 在浏览器内打包，无需后端构建容器，预览即时且隔离。
- **产物强校验**：后端校验生成的工程结构，不合法则本轮不落库，避免产生无法预览的版本。
- **长列表性能**：版本列表与差异行虚拟滚动，对话列表用 `content-visibility` 跳过离屏渲染。

## 本地运行

```bash
cd app/frontend && pnpm install && pnpm dev     # 前端，默认 3000，代理 /api 到 8000
cd app/backend  && python main.py               # 后端 FastAPI
```

校验命令：

```bash
cd app/frontend && pnpm exec tsc -p tsconfig.app.json --noEmit && pnpm run lint && pnpm run build
```

## 已知限制

- AI 调用依赖 Atoms 的 Cloud & AI 钱包余额，余额不足时会中止本轮并给出充值入口。
- 连接器目前只做凭据校验与飞书/钉钉通知，尚不支持推送代码或发送邮件。
- token 为按字符估算值，界面以 `≈` 标注。
- 统计功能上线前创建的旧版本没有工作时长记录，显示为「—」。
