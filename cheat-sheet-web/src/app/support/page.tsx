import type { Metadata } from 'next'
import Link from 'next/link'
import React from 'react'

import SiteFooter from '@/components/SiteFooter'
import { CHROME_STORE_URL, CONTACT, EXTENSION, PRODUCT } from '@/lib/site'

// 公开支持页（Chrome 商店的支持信息页面网址）。FAQ 要和产品实际行为一致：改了限额 / 流程时同步更新。

export const metadata: Metadata = {
  title: `Support · ${PRODUCT}`,
  description: `Help and answers to common questions about ${PRODUCT} and the ${EXTENSION} extension.`,
  alternates: { canonical: '/support' },
}

function Mail() {
  return <a href={`mailto:${CONTACT}`} className="font-medium text-brand-dark underline underline-offset-2 dark:text-brand">{CONTACT}</a>
}

function Faq({ q, children }: { q: string; children: React.ReactNode }) {
  return (
    <details className="group rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-5 py-4 transition-colors open:border-brand/60">
      <summary className="cursor-pointer list-none font-medium text-zinc-900 dark:text-zinc-100 marker:hidden">
        <span className="mr-2 inline-block font-bold text-brand transition-transform group-open:rotate-90">›</span>
        {q}
      </summary>
      <div className="mt-3 space-y-2 pl-5 text-[15px] leading-7 text-zinc-600 dark:text-zinc-400">{children}</div>
    </details>
  )
}

export default function SupportPage() {
  return (
    <div className="flex flex-1 flex-col bg-zinc-50 dark:bg-zinc-950">
      <div aria-hidden className="h-1 bg-gradient-to-r from-brand to-accent" />
      <main className="flex-1 px-4 py-12">
        <div className="mx-auto max-w-2xl">
          <Link href="/" className="text-sm text-zinc-500 hover:text-brand-dark dark:hover:text-brand">← {PRODUCT}</Link>
          <p className="mt-6 text-xs font-semibold uppercase tracking-[0.18em] text-brand-dark dark:text-brand">Help center</p>
          <h1 className="mt-2 text-3xl font-bold text-zinc-900 dark:text-zinc-100">
            How can we <span className="text-brand-gradient">help?</span>
          </h1>
          <p className="mt-3 text-[15px] leading-7 text-zinc-600 dark:text-zinc-400">
            Can&rsquo;t find your answer below? Email <Mail /> and we&rsquo;ll get back to you, usually within two
            business days. Including the page you were on and what you expected to happen helps a lot.
          </p>

          <h2 className="mt-10 text-lg font-semibold text-zinc-900 dark:text-zinc-100">Getting started</h2>
          <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-[15px] leading-7 text-zinc-600 dark:text-zinc-400 marker:font-bold marker:text-brand">
            <li>Install the <a href={CHROME_STORE_URL} className="font-medium text-brand-dark underline underline-offset-2 dark:text-brand">{EXTENSION}</a> extension and pin it to your toolbar.</li>
            <li>Click the icon to open the side panel and sign in with Google or email.</li>
            <li>Create a course, then add material: click Scan on a ChatGPT conversation or any text page, paste text, or upload a PDF.</li>
            <li>Generate an outline, pick your topics and page limit, and generate.</li>
            <li>Edit the result in the web editor (click the <strong>?</strong> in the bottom-left corner for tips) and click Export PDF.</li>
          </ol>

          <h2 className="mt-10 text-lg font-semibold text-zinc-900 dark:text-zinc-100">Common questions</h2>
          <div className="mt-3 space-y-3">
            <Faq q="I signed in on the website, but the extension still says I'm signed out">
              <p>
                The extension uses the same session as cheatsheetgen.com. Close and reopen the side panel. If it still
                shows signed out, sign out and sign in again on the website, then reopen the side panel.
              </p>
            </Faq>

            <Faq q="The extension was disabled after an update">
              <p>
                Chrome disables an extension when a new version asks for additional permissions. Open
                chrome://extensions, find {EXTENSION} and accept the new permissions to turn it back on.
              </p>
            </Faq>

            <Faq q="Scan didn't capture the whole conversation">
              <p>
                Scan scrolls through the page to collect everything, so keep the tab open and in front until it
                finishes. If the extension warns that the capture may be incomplete, scroll to the top of the
                conversation and scan again, or paste the text instead.
              </p>
              <p>For PDFs, use files with selectable text. Scanned images of pages can&rsquo;t be read.</p>
            </Faq>

            <Faq q="What are the usage limits?">
              <p>
                The free plan has a monthly limit on full cheat sheet generations, daily limits on outlines and
                section regenerations, and a cap on courses and knowledge base size. Your current usage is shown at
                the top of <Link href="/courses" className="font-medium text-brand-dark underline underline-offset-2 dark:text-brand">My courses</Link>.
                Monthly limits reset on the 1st and daily limits at midnight, both in UTC.
              </p>
            </Faq>

            <Faq q="My PDF doesn't look like the editor">
              <p>
                In the print dialog, keep Scale at Default (100%) and margins at Default. The editor already lays the
                sheet out on real pages, so scaling it changes the result.
              </p>
            </Faq>

            <Faq q="A formula shows up as raw text or is cut off">
              <p>
                Click the line to edit its LaTeX directly. Long formulas wrap at = and + signs. If one is still too
                wide, leave a blank line in it to split it into two items.
              </p>
            </Faq>

            <Faq q="How do I delete my data?">
              <p>
                Deleting a course on My courses removes its cheat sheets, versions and knowledge base. To delete your
                whole account, email <Mail /> from the address you signed in with and we&rsquo;ll delete it within 30
                days. See the <Link href="/privacy" className="font-medium text-brand-dark underline underline-offset-2 dark:text-brand">privacy policy</Link> for details.
              </p>
            </Faq>
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  )
}
