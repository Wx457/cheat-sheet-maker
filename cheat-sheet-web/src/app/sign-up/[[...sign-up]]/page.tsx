import type { Metadata } from 'next'
import { Suspense } from 'react'
import { SignUp } from '@clerk/nextjs'

// 不进搜索结果：允许抓取（robots.ts 不屏蔽），靠 noindex 让 Google 主动不收录
export const metadata: Metadata = { robots: { index: false, follow: true } }

// 同 sign-in：<SignUp /> 内部调用 usePathname()，cacheComponents 下需要 Suspense 边界
export default function SignUpPage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-zinc-50 dark:bg-zinc-950 px-4">
      <Suspense fallback={null}>
        <SignUp fallbackRedirectUrl="/courses" />
      </Suspense>
    </main>
  )
}
