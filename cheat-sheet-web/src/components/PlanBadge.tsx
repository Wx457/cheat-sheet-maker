'use client'

import { planLabel, useUsage } from '@/lib/useUsage'

/**
 * 顶栏常驻的套餐标签（头像左边），如「Free plan」。取不到用量时不显示。
 *
 * TODO(Phase 4 Stripe)：做成按钮，点击进入升级 / 账单页；付费套餐用品牌色，Free 保持灰色。
 * 插件侧栏的同款标签在 chrome-extension/popup.js renderPlanChip，一起改。
 */
export default function PlanBadge() {
  const usage = useUsage()
  if (!usage) return null
  return (
    <span className="inline-flex h-6 shrink-0 items-center rounded-full border border-zinc-300 bg-white/70 px-2.5 text-xs font-medium text-zinc-500 select-none dark:border-zinc-600 dark:bg-zinc-900/70 dark:text-zinc-400">
      {planLabel(usage)}
    </span>
  )
}
