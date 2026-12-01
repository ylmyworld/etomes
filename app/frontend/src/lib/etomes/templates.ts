export type TemplateCategory = '落地页' | '游戏' | '工具' | '完整网站';

export interface TemplateItem {
  id: string;
  title: string;
  emoji: string;
  category: TemplateCategory;
  summary: string;
  prompt: string;
}

export const TEMPLATE_CATEGORIES: ('全部' | TemplateCategory)[] = ['全部', '落地页', '游戏', '工具', '完整网站'];

export const TEMPLATES: TemplateItem[] = [
  {
    id: 'coffee',
    title: '咖啡店菜单页',
    emoji: '☕',
    category: '落地页',
    summary: '暖色调精品咖啡馆菜单，支持分类切换与点单小计。',
    prompt:
      '为一家名为「巷口烘焙所」的精品咖啡馆做一个移动优先的菜单落地页：顶部品牌介绍与营业时间，菜单分为意式咖啡、手冲单品、甜点三类可切换，每个饮品展示名称、风味描述和价格，可加入点单并实时显示小计，底部有门店地址与联系方式。暖棕色调。',
  },
  {
    id: 'portfolio',
    title: '个人作品集',
    emoji: '🎨',
    category: '落地页',
    summary: '设计师个人作品集，含项目筛选与详情弹窗。',
    prompt:
      '为 UI 设计师「林夏」做一个个人作品集网站：首屏自我介绍与技能标签，作品区展示 6 个项目卡片并可按「品牌 / 移动端 / 网页」筛选，点击卡片弹出详情（背景、职责、成果数据），底部有联系表单（带校验和提交成功提示）。简洁黑白配色加一个亮色强调。',
  },
  {
    id: 'pomodoro',
    title: '番茄钟计时器',
    emoji: '🍅',
    category: '工具',
    summary: '专注 / 休息循环计时，记录今日完成番茄数。',
    prompt:
      '做一个番茄钟计时器：25 分钟专注、5 分钟短休、15 分钟长休三种模式，每 4 个番茄自动进入长休；有开始、暂停、重置按钮和环形进度；可编辑当前任务名称；统计今日完成番茄数并列出完成记录。界面柔和，适合长时间开着。',
  },
  {
    id: 'mortgage',
    title: '房贷计算器',
    emoji: '🏠',
    category: '工具',
    summary: '等额本息 / 等额本金对比，生成月供明细。',
    prompt:
      '做一个房贷计算器：输入房屋总价、首付比例、贷款年限、年利率，支持等额本息与等额本金两种方式切换；实时显示首月月供、总利息、还款总额，并对比两种方式的差额；下方展示前 12 个月的还款明细表（本金、利息、剩余本金）。',
  },
  {
    id: 'snake',
    title: '贪吃蛇小游戏',
    emoji: '🐍',
    category: '游戏',
    summary: '经典贪吃蛇，键盘与触屏方向键双操作。',
    prompt:
      '做一个经典贪吃蛇小游戏：20×20 网格，方向键 / WASD 控制，手机上提供屏幕方向按钮；吃到食物得分并加速；撞墙或撞到自己游戏结束；有开始、暂停、重新开始，显示当前分数与本局最高分。复古像素风格。',
  },
  {
    id: '2048',
    title: '2048 数字拼图',
    emoji: '🔢',
    category: '游戏',
    summary: '4×4 合并方块，支持键盘与滑动手势。',
    prompt:
      '做一个 2048 数字拼图游戏：4×4 棋盘，方向键和触屏滑动操作，相同数字合并，每步随机生成 2 或 4；显示当前分数和最高分；达到 2048 提示胜利并可继续，无法移动时提示失败；支持撤销一步和新游戏。',
  },
  {
    id: 'dashboard',
    title: '数据看板',
    emoji: '📊',
    category: '完整网站',
    summary: '电商运营看板，含指标卡、趋势图与订单表。',
    prompt:
      '做一个电商运营数据看板：顶部 4 个指标卡（销售额、订单数、客单价、转化率）带环比；用纯 SVG 绘制近 14 天销售趋势折线图和品类占比环形图；下方订单表支持按状态筛选、按金额排序和关键词搜索；可切换「近 7 天 / 近 14 天」。数据在本地模拟生成。',
  },
  {
    id: 'todo',
    title: '待办清单',
    emoji: '✅',
    category: '完整网站',
    summary: '带优先级、截止日期与筛选的待办应用。',
    prompt:
      '做一个待办清单应用：可添加任务（标题、优先级高/中/低、截止日期），勾选完成、编辑、删除；支持「全部 / 进行中 / 已完成」筛选和按截止日期排序；顶部显示完成进度条；逾期任务红色标记；数据保存在本地存储。',
  },
];

export const HERO_EXAMPLES = TEMPLATES.filter((t) => ['coffee', 'pomodoro', 'portfolio', 'mortgage'].includes(t.id));
