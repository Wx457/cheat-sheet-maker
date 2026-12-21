import Link from 'next/link'

import { CHROME_STORE_URL, CONTACT, PRODUCT } from '@/lib/site'

export default function SiteFooter() {
  return (
    <footer className="border-t border-zinc-200 dark:border-zinc-800 px-4 py-8 text-sm text-zinc-500 dark:text-zinc-400">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4">
        {/* 不用 new Date()：cacheComponents 预渲染时读当前时间会报错 */}
        <span>© 2026 {PRODUCT}</span>
        <nav className="flex flex-wrap gap-5">
          <Link href="/support" className="hover:text-brand-dark dark:hover:text-brand">Support</Link>
          <Link href="/privacy" className="hover:text-brand-dark dark:hover:text-brand">Privacy</Link>
          <a href={CHROME_STORE_URL} className="hover:text-brand-dark dark:hover:text-brand">Chrome Web Store</a>
          <a href={`mailto:${CONTACT}`} className="hover:text-brand-dark dark:hover:text-brand">{CONTACT}</a>
        </nav>
      </div>
    </footer>
  )
}
