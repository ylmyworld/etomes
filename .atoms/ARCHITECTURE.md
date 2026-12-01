---
last_updated: 2026-12-01T14:59:25Z
---

# Architecture Design

## System Overview
Etomes：Atoms 风格的多智能体应用生成器。前端负责编排流式 Mike(brief)→Alex(完整 React 工程)，后端负责校验/持久化版本，浏览器端 esbuild-wasm 在 sandbox iframe 中渲染预览。

## Tech Stack
React18 + Vite + Tailwind + shadcn（app/frontend）；FastAPI + Postgres（FuncSea，app/backend）；AI 通过 client.ai.gentxt 流式调用（Mike=deepseek-v4-flash，Alex=claude-opus-4.6）；jszip、esbuild-wasm。

## Module Design
| Module | Responsibility | Key Files |
|--------|---------------|-----------|
| 流水线 | 流式调用智能体、迭代、记忆、保存 | src/hooks/usePipeline.ts, src/lib/etomes/{llm,prompts}.ts |
| 预览 | 虚拟文件系统 esbuild、LRU 4、错误探针 | src/lib/etomes/preview.ts, public/preview-runtime/* |
| 界面 | 工作台、侧栏、剧场、输入框、代码/diff | src/components/etomes/* |
| Studio API | 应用/文件夹 CRUD、版本校验+diff、滚动摘要 | backend/routers/studio.py, backend/services/studio_project.py |

## Tech Decisions
| Decision | Choice | Rationale |
|----------|--------|-----------|
| 预览构建 | 浏览器 esbuild-wasm + 本地 React UMD/cjs 运行时 | 宿主不执行生成代码 |
| 版本文件 | 以 JSON 文本存入 app_versions.files | 版本不可变，一行即一个快照 |
| 记忆 | 近期 3 轮 + 滚动摘要（无向量） | 计划已裁剪 sqlite-vec |
| 无认证 | 单机工作区，studio API 公开 | 规格非目标 |

## File Tree Plan
app/frontend/src/{pages/{Index,Studio,Templates,PublicPreview}.tsx, components/etomes/, lib/etomes/, hooks/usePipeline.ts}; app/backend/{routers/studio.py, services/studio_project.py}

## Implementation Guide
后端 /api/v1/studio/versions 会执行严格校验（10–16 个文件、白名单依赖、安全路径），校验失败返回 422，不保存版本。AI 输出 max_tokens 默认值：claude 20000，其他模型 8192（schemas/aihub.py）。

