import type { Metadata } from 'next'
import Link from 'next/link'
import katex from 'katex'
import React from 'react'

import LandingAuthLink from '@/components/LandingAuthLink'
import SiteFooter from '@/components/SiteFooter'
import { CHROME_STORE_URL, EXTENSION, PRODUCT } from '@/lib/site'

// 公开落地页（proxy.ts 不保护 "/"）：Chrome 商店的首页网址。静态渲染，KaTeX 在构建时渲染。

export const metadata: Metadata = {
  title: `${PRODUCT} · Exam-ready cheat sheets from your ChatGPT chats, notes and PDFs`,
  description:
    'A Chrome extension and web editor that turns ChatGPT conversations, web pages and PDFs into formatted, ' +
    'print-ready cheat sheets with properly rendered formulas.',
  alternates: { canonical: '/' },
}

const tex = (formula: string) => ({
  __html: katex.renderToString(formula, { displayMode: true, throwOnError: false, output: 'html' }),
})

const PREVIEW: { title: string; items: { label?: string; formula?: string; text?: string }[] }[] = [
  {
    title: 'Integration techniques',
    items: [
      { label: 'By parts', formula: String.raw`\int u\,dv = uv - \int v\,du` },
      { text: 'LIATE: pick u as Log, Inverse trig, Algebraic, Trig, Exp.' },
      { label: 'Trig sub', formula: String.raw`\sqrt{a^2 - x^2} \Rightarrow x = a\sin\theta` },
    ],
  },
  {
    title: 'Series',
    items: [
      { label: 'Taylor', formula: String.raw`f(x) = \sum_{n=0}^{\infty} \frac{f^{(n)}(a)}{n!}(x-a)^n` },
      { label: 'Ratio test', formula: String.raw`L = \lim_{n\to\infty}\left|\frac{a_{n+1}}{a_n}\right|` },
      { text: 'L < 1 converges · L > 1 diverges · L = 1 inconclusive.' },
    ],
  },
]

const STEPS = [
  { title: 'Collect', body: 'Open a ChatGPT conversation or any text page and click Scan. Or paste text, or upload a PDF.' },
  { title: 'Outline', body: 'Pick the topics you need and set your level, exam type and page limit.' },
  { title: 'Generate', body: 'Your cheat sheet streams into the web editor section by section.' },
  { title: 'Print', body: 'Reorder, edit and fine-tune the layout, then export a print-ready PDF.' },
]

const FEATURES = [
  { title: 'One-click capture', body: 'Auto-scrolls long ChatGPT chats and web pages so nothing gets cut off.' },
  { title: 'Formulas done right', body: 'Math is rendered with LaTeX, not pasted as plain text.' },
  { title: 'Fits your page limit', body: 'Two-column, dense and notes layouts. Font size shrinks to fit 1 side, 1 page or 2 pages.' },
  { title: 'Organized by course', body: 'Each course keeps its own knowledge base and version history.' },
  { title: 'Edit everything', body: 'Drag sections, click any line to edit, or regenerate sections with your own instructions.' },
  { title: 'What you see is what you print', body: 'The editor shows real pages, so the PDF matches exactly.' },
]

// 品牌色：brand = 插件蓝绿 #0ABAB5（主），accent = 粉 #EA69C1（副），见 globals.css @theme
// 蓝绿底上用深色字（白字对比度不够）
const primaryBtn =
  'rounded-lg bg-brand px-5 py-2.5 text-sm font-semibold text-zinc-950 shadow-sm shadow-brand/30 hover:bg-brand-dark transition-colors'
const secondaryBtn =
  'rounded-lg border border-zinc-300 dark:border-zinc-700 px-5 py-2.5 text-sm font-medium text-zinc-700 dark:text-zinc-200 hover:border-brand hover:text-brand-dark dark:hover:text-brand transition-colors'

function Eyebrow({ children }: { children: React.ReactNode }) {
  return <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand-dark dark:text-brand">{children}</p>
}

function SheetPreview() {
  return (
    <div className="relative">
      {/* 装饰光晕：纸页背后一蓝绿一粉 */}
      <div aria-hidden className="absolute -left-6 -top-6 h-40 w-40 rounded-full bg-brand/25 blur-3xl" />
      <div aria-hidden className="absolute -bottom-8 -right-4 h-40 w-40 rounded-full bg-accent/25 blur-3xl" />
      <div
        aria-label="Example cheat sheet"
        className="relative rounded-md bg-white p-5 text-[12px] leading-snug text-zinc-900 shadow-2xl ring-1 ring-zinc-200 dark:ring-zinc-700"
      >
        <div className="mb-3 flex items-baseline justify-between">
          <span className="text-base font-bold">Calculus II · Midterm</span>
          <span className="rounded-full bg-accent/15 px-2 py-0.5 text-[10px] font-semibold text-[#B8348F]">1 page</span>
        </div>
        <div className="grid gap-x-5 gap-y-3 sm:grid-cols-2">
          {PREVIEW.map((section) => (
            <div key={section.title}>
              <div className="mb-1.5 border-b-2 border-brand pb-0.5 font-bold">{section.title}</div>
              {section.items.map((item, i) => (
                <div key={i} className="mb-1.5">
                  {item.label && <span className="font-semibold">{item.label}</span>}
                  {item.formula && <div className="[&_.katex-display]:my-0.5" dangerouslySetInnerHTML={tex(item.formula)} />}
                  {item.text && <span className="text-zinc-700">{item.text}</span>}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

export default function LandingPage() {
  return (
    <div className="flex flex-1 flex-col bg-zinc-50 dark:bg-zinc-950">
      {/* 顶部一条主色 → 副色的细线 */}
      <div aria-hidden className="h-1 bg-gradient-to-r from-brand to-accent" />
      <header className="px-4 py-4">
        <div className="mx-auto flex max-w-5xl items-center justify-between">
          <Link href="/" className="flex items-center gap-2 font-semibold text-zinc-900 dark:text-zinc-100">
            <span aria-hidden className="flex h-6 w-6 items-center justify-center rounded-md bg-brand text-xs font-bold text-zinc-950">
              Σ
            </span>
            {PRODUCT}
          </Link>
          <nav className="flex items-center gap-5 text-sm text-zinc-600 dark:text-zinc-300">
            <Link href="/support" className="hover:text-brand-dark dark:hover:text-brand">Support</Link>
            <LandingAuthLink className="hover:text-brand-dark dark:hover:text-brand" />
          </nav>
        </div>
      </header>

      <main className="flex-1">
        {/* Hero */}
        <section className="px-4 pb-20 pt-10 sm:pt-16">
          <div className="mx-auto grid max-w-5xl items-center gap-14 lg:grid-cols-2">
            <div>
              <span className="inline-flex items-center gap-2 rounded-full border border-brand/40 bg-brand/10 px-3 py-1 text-xs font-medium text-brand-dark dark:text-brand">
                <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-brand" />
                Built for math, science &amp; engineering
              </span>
              <h1 className="mt-5 text-4xl font-bold tracking-tight text-zinc-900 dark:text-zinc-50 sm:text-5xl">
                Your study material, on one{' '}
                <span className="text-brand-gradient">exam-ready page.</span>
              </h1>
              <p className="mt-5 text-lg leading-8 text-zinc-600 dark:text-zinc-300">
                Turn ChatGPT conversations, web pages and PDFs into clean cheat sheets with properly rendered formulas.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <a href={CHROME_STORE_URL} className={primaryBtn}>Add to Chrome — it&rsquo;s free</a>
                <LandingAuthLink className={secondaryBtn} />
              </div>
              <p className="mt-4 text-sm text-zinc-500 dark:text-zinc-400">
                Works with the {EXTENSION} extension. Free plan includes a monthly generation allowance.
              </p>
            </div>
            <SheetPreview />
          </div>
        </section>

        {/* How it works */}
        <section className="border-t border-zinc-200 dark:border-zinc-800 px-4 py-16">
          <div className="mx-auto max-w-5xl">
            <Eyebrow>How it works</Eyebrow>
            <h2 className="mt-2 text-2xl font-bold text-zinc-900 dark:text-zinc-50 sm:text-3xl">
              From scattered notes to one page, in four steps
            </h2>
            <ol className="mt-10 grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
              {STEPS.map((step, i) => (
                <li key={step.title} className="relative">
                  {/* 步骤之间的连接线（大屏一行四列时） */}
                  {i < STEPS.length - 1 && (
                    <div aria-hidden className="absolute left-11 right-0 top-4 hidden h-px bg-gradient-to-r from-brand/60 to-accent/40 lg:block" />
                  )}
                  <div className="relative flex h-8 w-8 items-center justify-center rounded-full bg-brand text-sm font-bold text-zinc-950 ring-4 ring-brand/20">
                    {i + 1}
                  </div>
                  <h3 className="mt-4 font-semibold text-zinc-900 dark:text-zinc-100">{step.title}</h3>
                  <p className="mt-1 text-sm leading-6 text-zinc-600 dark:text-zinc-400">{step.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Features */}
        <section className="border-t border-zinc-200 dark:border-zinc-800 px-4 py-16">
          <div className="mx-auto max-w-5xl">
            <Eyebrow>Features</Eyebrow>
            <h2 className="mt-2 text-2xl font-bold text-zinc-900 dark:text-zinc-50 sm:text-3xl">Why it beats copy-paste</h2>
            <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {FEATURES.map((f, i) => (
                <div
                  key={f.title}
                  className="group rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 transition-colors hover:border-brand/60"
                >
                  {/* 主色 / 副色交替的小色条 */}
                  <div aria-hidden className={`h-1 w-8 rounded-full ${i % 2 === 0 ? 'bg-brand' : 'bg-accent'}`} />
                  <h3 className="mt-4 font-semibold text-zinc-900 dark:text-zinc-100">{f.title}</h3>
                  <p className="mt-1.5 text-sm leading-6 text-zinc-600 dark:text-zinc-400">{f.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Privacy note + final CTA */}
        <section className="border-t border-zinc-200 dark:border-zinc-800 px-4 py-16">
          <div className="mx-auto max-w-3xl rounded-2xl bg-gradient-to-r from-brand to-accent p-px">
            <div className="rounded-2xl bg-white dark:bg-zinc-950 px-6 py-12 text-center">
              <Eyebrow>Privacy</Eyebrow>
              <h2 className="mt-2 text-2xl font-bold text-zinc-900 dark:text-zinc-50 sm:text-3xl">Your material stays yours</h2>
              <p className="mx-auto mt-3 max-w-xl text-zinc-600 dark:text-zinc-400">
                The extension only reads a page when you click Scan. Your material is used only to make your cheat
                sheets and is never sold.{' '}
                <Link href="/privacy" className="font-medium text-brand-dark underline underline-offset-2 dark:text-brand">
                  Privacy policy
                </Link>
              </p>
              <a href={CHROME_STORE_URL} className={`${primaryBtn} mt-8 inline-block`}>Add to Chrome</a>
            </div>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  )
}
