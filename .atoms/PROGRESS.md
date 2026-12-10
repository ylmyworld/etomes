---
last_updated: 2026-12-01T14:59:25Z
---

# Requirements & Progress

## Requirements Overview

## User Stories

## Task Breakdown
| ID | Task | Assignee | Status | Deps |
|----|------|----------|--------|------|

## Progress Log
- 远程模式：新增安全同步代理 remote-agent（令牌、目录限制、原子写入、测试 9/9），前端已接入连接测试和读写
- 生成中再次输入会进入消息队列（QueuePanel：序号、内容、立即发送、移除），当前任务结束后按序自动发送；对话/预览分隔条支持拖拽改宽并记忆；权限控制移到输入框工具栏；tsc/lint/build 通过。
- 本地/远程模式新增操作权限（手动审批/自动审批/完全访问）：apps 表加 permission 字段，创建与模式切换时随项目保存并在模式概要展示；tsc/lint/build 通过。
- 新增三种项目模式（线上/本地/远程）：apps 表加 mode/workdir/remote_host，创建时在首页选择并随首个版本落库，顶栏可切换模式（转本地/远程时导出代码包），自动生成的 apps CRUD 路由已清空；tsc/lint/build/verify 通过。
- Alex 输出协议新增 THINKING/PLAN/STEP/SUMMARY + docs/tests；自动运行测试（最多修复 3 次）后带报告保存（version_reports）；支持暂停与断点续传；lint/build/verify 通过。
- 修复「点编辑代码后搜索定位失效 / 定位丢失」：textarea 补上 ref 使其能被定位；编辑态改按行号精确滚动（LINE_HEIGHT=20）并选中匹配文本；定位 effect 依赖加入 editing，只读定位后切到编辑仍停在原位置；tsc/lint/build 通过
- 修复代码搜索定位不到具体位置：只读视图补上命中行高亮（当前命中行加粗底色、其余命中行浅底色）与滚动定位（data-line + 居中滚动），编辑态继续用 textarea 选区定位，并补 min-w-0 避免溢出；tsc/lint/build 通过
- 修复历史版本「差异」面板溢出弹框：弹框加 max-h-[88vh]/overflow-hidden/min-w-0，差异区与虚拟滚动容器补 min-w-0，滚动内层改为 w-max min-w-full，左列收窄为 240px（lg 300px），基准版本下拉限宽；tsc/lint/build 通过
- 预览自动修复加熔断：同一错误链最多自动修复 3 次，用尽后停止并显示“再试一次”手动入口；PreviewFrame 新增 onRendered，构建成功即重置额度；错误条显示当前第 N/3 次；tsc/lint/build + 引擎模拟校验通过
- 三次修复线上预览引擎（真实根因：部署不提供 public/ 下的静态文件，manifest.json 返回 index.html）：引擎分片移入 src/lib/etomes/engine/，用 import.meta.glob 动态导入，构建产出 28 个 176KB 分块；新增 scripts/verify-preview-engine.mjs（pnpm verify:preview）模拟浏览器加载并校验字节一致、无静态路径依赖；tsc/lint/build + 模拟校验通过
- 预览引擎分片加载增加内容校验（分片必须是纯 base64，否则提示部署未正确提供静态文件），避免把网页兜底当成数据拼接；tsc/lint/build 通过
- 二次修复线上预览引擎：单文件 5MB JS 分块也无法下载，改为 public/preview-engine/ 下 26 个 ≤200KB 文本分片（gzip+base64，manifest.json 清单，并发 4 拉取后拼接解压），并删除旧的单块内嵌生成文件；tsc/lint/build 通过，分片解压校验与原始 wasm 字节一致
- 修复线上预览引擎加载失败（找不到 /assets/*.wasm）：引擎改为 gzip+base64 内嵌到按需 JS 分块（scripts/embed-esbuild-wasm.mjs + embed:wasm 构建前置），React 运行时脚本改为随包 ?raw 导入，移除对 public/preview-runtime 静态资源的依赖；代码视图新增搜索与替换（当前文件/全部文件、大小写/全词/正则、逐个与全部替换仅改本地草稿）
- 用户手动编辑代码生成的版本改为小版本号（AI/回退为主版本 2、3…，编辑后依次 2.1、2.2）：后端按版本来源计算 label 并在 apps/versions 接口返回，前端顶栏、版本卡片、历史弹窗、项目列表、侧边栏、公开预览统一显示 label；tsc/lint/build 通过
- 修复预览引擎 wasm 被返回 HTML 的问题（public/preview-runtime/esbuild.wasm + 魔数校验）；代码编辑新增“临时预览”（本地打包、不落库、不调 AI）；tsc/lint/build 通过
- Mike 回答结束后在 brief 下方展示“你可能还想问”追问建议（按 brief 关键词匹配 + 通用问题，最多 4 条），点击即作为引用填入输入框；tsc/lint/build 通过
- 代码视图新增用户手动编辑：编辑代码/放弃修改/提交修改（仅当前版本可编辑），提交先走后端 validate_project 校验再落为 edit 版本，随后 Alex 以 buildReviewMessages 复核构建风险并在对话中给出结论；tsc/lint/build 通过
- 项目自评与查缺补漏：补 README（功能矩阵/架构/设计取舍/运行与校验/已知限制）、项目页搜索+4 种排序、公开预览加标题栏与返回入口、应用被删除时工作台明确提示；tsc/lint/build 通过
- 首页示例改为 4 个轻量低 token 样例（计数器/小费计算器/骰子/BMI），模板库新增“轻量样例”分类；tsc/lint/build 通过
- 修复首页选“构建”进入工作台后变回“计划”：模式/专家/技能存入 localStorage（etomes:input-prefs）在所有输入框共享；tsc/lint/build 通过
- AI 余额不足单独识别为 BalanceError：不再退化成简化 brief，直接中止本轮并在错误气泡里显示“去充值 Cloud & AI 钱包”跳转按钮；tsc/lint/build 通过
- 构建模式彻底不走 Mike：新增 buildAlexBuildMessages，需求直接交给 Alex（不生成也不使用 brief）；tsc/lint/build 通过
- 对话面板滚动到历史位置时显示“回到最新”浮动按钮，一键滚回底部并恢复自动跟随；tsc/lint/build 通过
- 历史版本：新增任意两版本行级差异对比（lib/etomes/diff.ts LCS + 折叠上下文，版本快照缓存）、搜索/来源/评价筛选；版本列表与差异行虚拟滚动（useVirtualRows），对话列表 content-visibility 优化；tsc/lint/build 通过
- 新增历史版本记录弹窗（顶部“历史版本”入口，左列版本列表 + 右侧详情/预览/回退），usePipeline 导出 versions；“搜索历史”文案改为“搜索对话历史”；tsc/lint/build 通过
- 输入框“+”菜单：添加文件/模式（计划默认、构建跳过 Mike 确认）/专家（3 个）/技能（响应式、本地持久化）/连接器（connectors 表，GitHub/Gitee 令牌校验、邮箱、飞书/钉钉 Webhook 并在新版本生成时通知）；tsc/lint/build 通过
- 点踩改为弹出原因选择气泡（多选原因 + 可选补充说明，提交写入 version_feedbacks）；tsc/lint/build 通过
- 左侧边栏新增折叠/展开（窄图标栏 + localStorage 记忆），导航项抽为 NAV_ITEMS；tsc/lint/build 与界面检查通过
- 修复复制（兼容剪贴板回退）、tokens 移到版本卡片、反馈弹窗写入 version_feedbacks 表、引用项字号缩小；tsc/lint/build 通过
- 2026-12-01 Etomes 工作台全部计划项（1–9）已实现；tsc/lint/build 通过，预览界面检查通过。
- 2026-12-01 新增：Mike 拆解后需用户确认；版本卡片（回退/复制/点赞点踩/更多-工作时长与引用此对话，version_stats 表）；对话历史模糊搜索；预览“选择元素/修改文本”。tsc/lint/build 通过。

