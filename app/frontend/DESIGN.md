# Etomes 设计规范

## Direction & Layout
- 产品：Atoms 风格的多智能体应用生成工作台。氛围是专注、安静的开发者工作室，第一眼应看到大标题与输入卡片，标题下方极淡的品牌光晕。
- 定义性视觉：中央 Hero「一个想法成就一个产品的诞生」，后半句弱化色，下方是圆角 20px 的大输入卡片。参考：atoms.dev 工作台、规格书第 5 节。
- 布局：100vh，页面本身不滚动，各面板内部滚动。左侧导航 232px；顶栏 48px；生成后左栏 Agent 剧场宽 320/340/380px（md/lg/xl），右栏为「预览 / 代码」。
- 断点：<768px 隐藏侧栏，剧场和预览改为上下堆叠（剧场占 55%）；≥768px 左右分栏。
- 选择深色主题的原因：开发者工具、需要长时间阅读代码。同时提供浅色主题。
- 要做：语义 token、细描边层级、Mike amber / Alex emerald / 用户品牌紫。
- 不要：大面积渐变、发光卡片、玻璃拟态、彩色左边框卡片、硬编码白/黑文字。预览画布保持白底。

## Tokens
- 深色：bg #0d0d0d、bg-soft #141414、bg-card #1a1a1a、bg-elevated #212121；border #2a2a2a、border-soft #212121、border-strong #3a3a3a；fg #f5f5f5、fg-muted #a3a3a3、fg-subtle #6f6f6f。
- 浅色：bg #f7f7f8、bg-soft #f0f0f2、bg-card #ffffff、bg-elevated #f4f4f5；border #e4e4e7、border-soft #ececee、border-strong #d4d4d8；fg #18181b、fg-muted #52525b、fg-subtle #a1a1aa。
- 品牌色：brand #7c6cff、brand-2 #4f8cff、accent #22d3ee、danger #ef4444；角色色：Mike #f59e0b、Alex #10b981。品牌色只用于主按钮、选中态和徽章。
- 字体：Geist（无衬线，回退 system-ui），Geist Mono 用于代码与数字。Hero 标题 44/52px、weight 600、字距 -0.02em；正文 14/22px；小字 12/16px；代码 12.5/20px。
- 间距采用 4px 栅格；圆角：输入卡片 20px，普通卡片 12px，按钮 8px，徽章 999px，图标按钮 8px 方形。
- 层级：主要靠 1px 描边和表面色区分；浮层使用 bg-elevated + border-strong + shadow 0 8px 24px rgba(0,0,0,.35)。

## Shared Patterns & States
- 输入卡片：hero（大，min-h 120px）与 dock（紧凑）两种形态；底部工具行包括附件、@引用、发送/停止按钮；禁用态透明度 40%。
- Agent 回合：头像圆形 28px + 姓名 + 角色标签，步骤可折叠，工具卡片使用 mono 字体；流式时显示闪烁光标。
- 徽章：版本、token、变更统计，使用 mono 字体，圆角 999px。
- 状态：加载用 Loader2 旋转；错误用 danger 色描边卡片配文字；空态使用说明文字。
- 动效：150–200ms ease-out，仅用于 hover、折叠和光标；不对主要内容做入场隐藏。
- 无障碍：图标按钮带 aria-label 和 title，点击区域 ≥32px，焦点环 2px brand。

## Media
- 这是操作型工具界面，不需要摄影图片。仅使用 lucide 线性图标、极淡径向光晕和模板卡片的 emoji 图形。生成的应用在 iframe 中按其自身设计渲染。
