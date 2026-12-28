import type { Metadata } from 'next'

// page.tsx 是客户端组件，不能导出 metadata，放在 layout 里。
// 不进搜索结果：允许抓取（robots.ts 不屏蔽），靠 noindex 让 Google 主动不收录
export const metadata: Metadata = { robots: { index: false, follow: true } }

export default function SignOutLayout({ children }: { children: React.ReactNode }) {
  return children
}
