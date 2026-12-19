'use client'

/**
 * 编辑页左下角的 "?" 帮助按钮 + 说明卡（no-print，不进 PDF）。
 * 还没看过时，一有内容可编辑就自动展开；用户第一次关闭 / 切换后 localStorage 记住，不再自动展开。
 */

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'

const SEEN_KEY = 'csm.editorHelpSeen'

const noopSubscribe = () => () => {}
function readSeen(): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) !== null
  } catch {
    return true // 隐私模式等读不了：不自动展开
  }
}

export default function EditorHelp({ autoOpen }: { autoOpen: boolean }) {
  // 服务端渲染时视为已看过，避免水合不一致
  const seen = useSyncExternalStore(noopSubscribe, readSeen, () => true)
  // null = 用户还没操作过，按 autoOpen 决定
  const [userOpen, setUserOpen] = useState<boolean | null>(null)
  const open = userOpen ?? (autoOpen && !seen)
  const rootRef = useRef<HTMLDivElement>(null)

  const setOpen = (value: boolean) => {
    setUserOpen(value)
    try { localStorage.setItem(SEEN_KEY, '1') } catch { /* 忽略 */ }
  }

  // 点卡片外面 / Esc 关闭
  useEffect(() => {
    if (!open) return
    const onPointer = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div ref={rootRef} className="no-print fixed bottom-4 left-4 z-40">
      {open && (
        <div
          role="dialog"
          aria-label="Editing help"
          className="absolute bottom-11 left-0 w-72 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 shadow-lg p-4 text-xs leading-relaxed text-zinc-600 dark:text-zinc-300"
        >
          <div className="mb-2 flex items-center justify-between">
            <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">How to edit</span>
            <button onClick={() => setOpen(false)} aria-label="Close" className="opacity-60 hover:opacity-100">✕</button>
          </div>

          <HelpSection title="Sections">
            <li>Drag <b>⋮⋮</b> to reorder · click the title to rename · trash icon to delete</li>
            <li><b>Regenerate…</b> → pick sections and add an instruction to rewrite them</li>
          </HelpSection>

          <HelpSection title="Items">
            <li>Click to edit the raw text / LaTeX · Esc or click away to finish</li>
            <li>Leave a blank line to split into two items · clear it to delete</li>
          </HelpSection>

          <HelpSection title="Layout">
            <li>Pick a preset and font size (<b>Auto</b> shrinks text to fit your page limit)</li>
            <li><b>Export PDF</b>: handles and hints are not printed</li>
          </HelpSection>
        </div>
      )}

      <button
        onClick={() => setOpen(!open)}
        aria-label="Editing help"
        aria-expanded={open}
        className="h-8 w-8 rounded-full border border-zinc-300 dark:border-zinc-600 bg-white dark:bg-zinc-800 text-sm font-semibold text-zinc-600 dark:text-zinc-300 shadow-sm hover:bg-zinc-100 dark:hover:bg-zinc-700"
      >
        ?
      </button>
    </div>
  )
}

function HelpSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mt-2 first-of-type:mt-0">
      <div className="font-semibold text-zinc-800 dark:text-zinc-200">{title}</div>
      <ul className="mt-0.5 list-disc pl-4 space-y-0.5">{children}</ul>
    </div>
  )
}
