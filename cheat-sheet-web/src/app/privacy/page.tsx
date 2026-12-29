import type { Metadata } from 'next'
import Link from 'next/link'
import React from 'react'

// Public page (not matched in proxy.ts). Required by Google OAuth consent screen and Chrome Web Store.
// Keep in sync with what the product actually collects: backend/schema.sql, chrome-extension/content.js, third-party services.

const PRODUCT = 'Cheat Sheet Maker'
const EXTENSION = 'AI Cheat Sheet Generator'
const CONTACT = 'support@cheatsheetgen.com'
const EFFECTIVE = 'December 27, 2026'

export const metadata: Metadata = {
  title: `Privacy Policy · ${PRODUCT}`,
  description: `How ${PRODUCT} collects, uses and protects your data.`,
  alternates: { canonical: '/privacy' },
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">{title}</h2>
      <div className="mt-3 space-y-3">{children}</div>
    </section>
  )
}

function Mail() {
  return (
    <a href={`mailto:${CONTACT}`} className="underline underline-offset-2">
      {CONTACT}
    </a>
  )
}

export default function PrivacyPage() {
  return (
    <main className="flex-1 bg-zinc-50 dark:bg-zinc-950 px-4 py-12">
      <article className="mx-auto max-w-2xl text-[15px] leading-7 text-zinc-700 dark:text-zinc-300">
        <h1 className="text-3xl font-bold text-zinc-900 dark:text-zinc-100">Privacy Policy</h1>
        <p className="mt-2 text-sm text-zinc-500">Effective {EFFECTIVE}</p>

        <p className="mt-6">
          {PRODUCT} (&ldquo;we&rdquo;, &ldquo;us&rdquo;) turns your study material into exam cheat sheets. It consists
          of the web app at cheatsheetgen.com and the {EXTENSION} Chrome extension. This policy explains what data we
          collect, why, who we share it with, and the choices you have.
        </p>

        <Section title="Summary">
          <ul className="list-disc space-y-1 pl-5">
            <li>We only read a web page when you click Scan in the extension.</li>
            <li>We use your material only to generate your cheat sheets. We do not sell your data and we do not show ads.</li>
            <li>You can delete a course (and everything in it) at any time, or ask us to delete your account.</li>
          </ul>
        </Section>

        <Section title="Information we collect">
          <p>
            <strong>Account information.</strong> When you sign in (email, or Google), our authentication provider
            Clerk gives us your email address and a user ID. If you sign in with Google we receive only your basic
            profile (name, email, profile picture); we do not access your Gmail, Drive or any other Google data.
          </p>
          <p>
            <strong>Study material you provide.</strong> When you click Scan, the extension reads the text of the page
            open in your current tab (for example a ChatGPT conversation or lecture notes) and sends it to our servers,
            together with the page&rsquo;s address or the name of a file you upload. The extension does not read pages
            in the background, track your browsing, or read pages you do not scan.
          </p>
          <p>
            On ChatGPT, Scan reads the open conversation the same way the ChatGPT page itself loads it, using your
            existing ChatGPT session inside that tab. We receive only the conversation&rsquo;s text (your messages and
            ChatGPT&rsquo;s replies); your ChatGPT login and session token never leave the tab and are never sent to us.
          </p>
          <p>
            <strong>What you create.</strong> Courses, outlines, generation settings (such as topics, academic level and
            page limit), cheat sheets and their versions, layout preferences, and any instructions you type when
            regenerating sections.
          </p>
          <p>
            <strong>Usage records.</strong> For each AI request we record its type, time, the AI model used, whether it
            succeeded, and how many tokens it consumed. We use this to enforce usage limits and control costs.
          </p>
          <p>
            <strong>Technical data.</strong> Our servers keep standard logs (such as IP address, request time and error
            details) for security and debugging.
          </p>
          <p>
            <strong>Stored on your device.</strong> The extension saves your form settings and selected course in
            Chrome&rsquo;s local extension storage. The web app keeps unsaved edits in your browser&rsquo;s session
            storage so a refresh does not lose them. Clerk sets cookies needed to keep you signed in. We do not use
            advertising or analytics cookies.
          </p>
        </Section>

        <Section title="How we use your information">
          <ul className="list-disc space-y-1 pl-5">
            <li>To build a private, searchable knowledge base from your material and generate cheat sheets from it.</li>
            <li>To save your courses and cheat sheets so you can return to them.</li>
            <li>To sign you in and keep your data separate from other users&rsquo;.</li>
            <li>To enforce usage limits, prevent abuse, and fix problems.</li>
            <li>To reply when you contact us.</li>
          </ul>
          <p>
            We do not sell your personal information, share it for cross-context behavioral advertising, or use your
            material to train our own AI models.
          </p>
        </Section>

        <Section title="Service providers">
          <p>
            We rely on the following providers to run the service. They process your data on our behalf, only as
            needed to provide their service to us.
          </p>
          <ul className="list-disc space-y-1 pl-5">
            <li><strong>Clerk</strong>: sign-in and account management.</li>
            <li><strong>Google (Gemini API)</strong>: generates outlines and cheat sheets from excerpts of your material.</li>
            <li><strong>OpenAI (API)</strong>: converts your material into embeddings for search.</li>
            <li><strong>Cohere (API)</strong>: ranks which excerpts of your material are most relevant.</li>
            <li><strong>Supabase</strong>: database for your account, courses and cheat sheets.</li>
            <li><strong>Amazon Web Services</strong>: hosts our API servers and your knowledge base.</li>
            <li><strong>Vercel</strong>: hosts the web app.</li>
            <li><strong>Cloudflare</strong>: DNS and email forwarding.</li>
          </ul>
          <p>
            These providers are located in the United States. We may also disclose information if required by law, or
            to a successor if the service is transferred, in which case this policy will continue to apply.
          </p>
        </Section>

        <Section title="Retention and deletion">
          <ul className="list-disc space-y-1 pl-5">
            <li>
              Your material, courses and cheat sheets are kept until you delete them. Deleting a course in the web app
              permanently removes its cheat sheets, versions and knowledge base.
            </li>
            <li>Generated results are also cached for up to 24 hours to avoid repeating identical requests.</li>
            <li>Usage records are kept while your account exists.</li>
            <li>
              To delete your account and all associated data, email <Mail /> from the address on your account. We will
              complete the deletion within 30 days. Backups and logs may take up to an additional 30 days to expire.
            </li>
          </ul>
        </Section>

        <Section title="Your rights">
          <p>
            You can access and edit your cheat sheets in the web app at any time. You may also ask us for a copy of your
            data, to correct it, or to delete it by emailing <Mail />. Depending on where you live (for example,
            California), you may have additional rights under local law; we will honor them and will not treat you
            differently for using them.
          </p>
        </Section>

        <Section title="Security">
          <p>
            Data is encrypted in transit (HTTPS). Every request is authenticated, and your data is stored with your user
            ID so other users cannot access it. Our databases are not reachable from the public internet. No system is
            perfectly secure, but we work to protect your information and will notify you as required by law if a
            breach affects you.
          </p>
        </Section>

        <Section title="Children">
          <p>
            {PRODUCT} is intended for high school and college students and is not directed to children under 13. We do
            not knowingly collect personal information from children under 13. If you believe a child has given us
            information, contact us and we will delete it.
          </p>
        </Section>

        <Section title="Content you scan">
          <p>
            Only scan material you have the right to use. Avoid scanning pages that contain sensitive information about
            you or others (such as passwords, financial or health information), because the text will be stored in your
            knowledge base and sent to the AI providers listed above.
          </p>
        </Section>

        <Section title="Changes to this policy">
          <p>
            If we make material changes, we will update the effective date above and notify you in the app or by email
            before the changes take effect.
          </p>
        </Section>

        <Section title="Contact">
          <p>
            Questions or requests: <Mail />.
          </p>
        </Section>

        <p className="mt-12 text-sm">
          <Link href="/" className="underline underline-offset-2">
            Back to {PRODUCT}
          </Link>
        </p>
      </article>
    </main>
  )
}
