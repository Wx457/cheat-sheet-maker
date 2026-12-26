// 共用控件样式（编辑器顶栏 / 排版工具栏 / 重新生成面板 / 课程页）。
// 规则：可点的控件一律 h-8 + text-xs + 圆角 lg；实心底按钮一律白字；品牌色不分浅色 / 深色模式两套；
// 次要操作白底描边，悬停变品牌色；纯状态文字（Saved / Generating…）不做成按钮样式。

const base =
  'inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-medium ' +
  'transition-colors disabled:cursor-not-allowed disabled:opacity-40'

/** 主操作（Export PDF、提交重新生成） */
export const btnPrimary = `${base} bg-brand text-white enabled:hover:bg-brand-dark`

/** 次要操作（课程、Regenerate…、Cancel） */
export const btnSecondary =
  `${base} border border-zinc-300 bg-white text-zinc-700 enabled:hover:border-brand enabled:hover:text-brand ` +
  'dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-200'

/** 返回类导航（编辑器顶栏的课程按钮 → 版本列表）：悬停粉字粉边，不加底色 */
export const btnBack =
  `${base} border border-zinc-300 bg-white text-zinc-700 hover:border-accent hover:text-accent ` +
  'dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-200'

/** 处于开启状态的次要操作（如选择模式中的 Regenerate…） */
export const btnActive = `${base} border border-brand bg-brand/10 text-brand`

/** 重新生成（Regenerate…）：品牌粉。平时白底描边、悬停实心粉 + 白字；开启选择模式时粉描边 + 浅粉底；提交键实心粉 + 白字 */
export const btnAccent =
  `${base} border border-zinc-300 bg-white text-zinc-700 enabled:hover:border-accent enabled:hover:bg-accent enabled:hover:text-white ` +
  'dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-200'
export const btnAccentActive = `${base} border border-accent bg-accent/10 text-accent`
export const btnAccentSolid = `${base} bg-accent text-white enabled:hover:brightness-95`

/** 出错时的操作（Retry）和删除的最后确认键（红色）：平时红字红边，悬停实心红 + 白字 */
export const btnDanger =
  `${base} border border-red-300 bg-white text-red-600 enabled:hover:border-red-600 enabled:hover:bg-red-600 enabled:hover:text-white ` +
  'dark:border-red-800 dark:bg-zinc-900 dark:text-red-400'

/** 删除入口（Delete course 等）：平时与次要按钮一样是灰色，悬停才变红；真正执行删除的确认键用 btnDanger */
export const btnDangerQuiet =
  `${base} border border-zinc-300 bg-white text-zinc-700 enabled:hover:border-red-300 enabled:hover:bg-red-50 enabled:hover:text-red-600 ` +
  'dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-200 dark:enabled:hover:border-red-800 dark:enabled:hover:bg-red-950/30 dark:enabled:hover:text-red-400'

/** 下拉框：与按钮同高、同描边 */
export const selectBox =
  'h-8 shrink-0 rounded-lg border border-zinc-300 bg-white px-2 text-xs font-medium text-zinc-700 outline-none ' +
  'hover:border-brand focus:border-brand dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-200'

/** 文字链接样式的小按钮（Select all / Clear） */
export const linkBtn =
  'font-medium text-brand hover:underline disabled:cursor-not-allowed disabled:opacity-40 disabled:no-underline'
