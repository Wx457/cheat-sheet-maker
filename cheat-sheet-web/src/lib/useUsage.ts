'use client'

import { useEffect, useState } from 'react'
import { useAuth } from '@clerk/nextjs'
import { getUsage } from '@/lib/api'
import type { UsageSummary } from '@/types'

/** 用量与限额；取不到（本地未接 Supabase 等）时为 null，页面不显示套餐和用量 */
export function useUsage(): UsageSummary | null {
  const { getToken, isLoaded, isSignedIn } = useAuth()
  const [usage, setUsage] = useState<UsageSummary | null>(null)

  useEffect(() => {
    if (!isLoaded || !isSignedIn) return
    const controller = new AbortController()
    getUsage(getToken, controller.signal)
      .then(setUsage)
      .catch(() => { /* 用量只是附加信息：失败时静默不显示 */ })
    return () => controller.abort()
  }, [getToken, isLoaded, isSignedIn])

  return usage
}

export function planLabel(usage: UsageSummary): string {
  if (usage.exempt) return 'No limits'
  return `${usage.plan.charAt(0).toUpperCase()}${usage.plan.slice(1)} plan`
}
