'use client'

/**
 * 编辑页浮空的 "?" 帮助按钮 + 说明卡（no-print，不进 PDF）。平时是灰色小圆；悬停 / 说明卡打开时
 * 亮起（实心粉 + 白字）并展开成「How2Edit?」长圆，卡片关掉后缩回。
 * 还没看过时，一有内容可编辑就自动展开；用户第一次关闭 / 切换后 localStorage 记住，不再自动展开。
 *
 * 按钮可以拖动，松手吸附到最近的 8 个点之一：窗口四角 + 纸页两侧外沿的上下各一（纸页左 / 右外侧 × 上 / 下）。
 * 默认在纸页左上角外侧。位置全部按 getBoundingClientRect 实时计算，浏览器缩放会触发 resize，自动重算。
 * 吸附点记在 localStorage（csm.editorHelpAnchor）。
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'

const SEEN_KEY = 'csm.editorHelpSeen'
const ANCHOR_KEY = 'csm.editorHelpAnchor'
const BALL = 32        // 按钮直径（h-8）
const GAP = 16         // 与窗口边 / 纸页边的距离
const DRAG_THRESHOLD = 4
const CARD_W = 288    // 说明卡宽度（w-72）

type Anchor =
  | 'view-tl' | 'view-tr' | 'view-bl' | 'view-br'
  | 'paper-tl' | 'paper-tr' | 'paper-bl' | 'paper-br'
const ANCHORS: Anchor[] = ['view-tl', 'view-tr', 'view-bl', 'view-br', 'paper-tl', 'paper-tr', 'paper-bl', 'paper-br']
const DEFAULT_ANCHOR: Anchor = 'paper-tl'

type Point = { x: number; y: number }

function readAnchor(): Anchor {
  try {
    const v = localStorage.getItem(ANCHOR_KEY) as Anchor | null
    return v && ANCHORS.includes(v) ? v : DEFAULT_ANCHOR
  } catch {
    return DEFAULT_ANCHOR
  }
}

/** 每个吸附点此刻的左上角坐标（视口 px） */
function anchorPoints(): Record<Anchor, Point> {
  const vw = document.documentElement.clientWidth
  const vh = document.documentElement.clientHeight
  const header = document.querySelector('header')
  const top = Math.max(GAP, (header?.getBoundingClientRect().bottom ?? 0) + GAP)
  const bottom = vh - GAP - BALL
  const left = GAP
  const right = vw - GAP - BALL

  // 纸页：取第一张纸的左右边；上沿跟着第一张纸走（滚走后停在顶栏下面），下沿贴窗口底
  const page = document.querySelector('.sheet-page')
  let paperLeft = left, paperRight = right, paperTop = top
  if (page) {
    const r = page.getBoundingClientRect()
    paperLeft = Math.max(left, r.left - GAP - BALL)
    paperRight = Math.min(right, r.right + GAP)
    paperTop = Math.min(bottom, Math.max(top, r.top))
  }
  return {
    'view-tl': { x: left, y: top },
    'view-tr': { x: right, y: top },
    'view-bl': { x: left, y: bottom },
    'view-br': { x: right, y: bottom },
    'paper-tl': { x: paperLeft, y: paperTop },
    'paper-tr': { x: paperRight, y: paperTop },
    'paper-bl': { x: paperLeft, y: bottom },
    'paper-br': { x: paperRight, y: bottom },
  }
}

function nearestAnchor(p: Point): Anchor {
  const pts = anchorPoints()
  let best: Anchor = DEFAULT_ANCHOR
  let bestD = Infinity
  for (const a of ANCHORS) {
    const d = (pts[a].x - p.x) ** 2 + (pts[a].y - p.y) ** 2
    if (d < bestD) { bestD = d; best = a }
  }
  return best
}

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

  // ── 位置：吸附点 / 拖动中的自由坐标 ──
  const [anchor, setAnchor] = useState<Anchor>(DEFAULT_ANCHOR)
  const [pos, setPos] = useState<Point | null>(null)
  const [dragging, setDragging] = useState(false)
  const drag = useRef<{ startX: number; startY: number; dx: number; dy: number; moved: boolean } | null>(null)

  const place = useCallback((a: Anchor) => setPos(anchorPoints()[a]), [])

  // 首次挂载：读保存的吸附点（放在 layout effect 里，避免先画在默认点再跳）
  useLayoutEffect(() => {
    const saved = readAnchor()
    setAnchor(saved) // eslint-disable-line react-hooks/set-state-in-effect -- 只在挂载时读一次 localStorage
    place(saved)
  }, [place])

  // 窗口变化（含浏览器缩放）、滚动、纸页重排 → 按当前吸附点重算
  useEffect(() => {
    if (dragging) return
    let frame = 0
    const update = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => place(anchor))
    }
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    const ro = new ResizeObserver(update)
    ro.observe(document.body)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
      ro.disconnect()
    }
  }, [anchor, dragging, place])

  const onPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || !pos) return
    drag.current = { startX: e.clientX, startY: e.clientY, dx: e.clientX - pos.x, dy: e.clientY - pos.y, moved: false }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const onPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = drag.current
    if (!d) return
    if (!d.moved) {
      if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < DRAG_THRESHOLD) return
      d.moved = true
      setDragging(true)
    }
    const vw = document.documentElement.clientWidth
    const vh = document.documentElement.clientHeight
    setPos({
      x: Math.min(vw - BALL, Math.max(0, e.clientX - d.dx)),
      y: Math.min(vh - BALL, Math.max(0, e.clientY - d.dy)),
    })
  }
  const onPointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = drag.current
    drag.current = null
    if (!d) return
    if (!d.moved) { setOpen(!open); return }   // 没拖动 = 点击
    const next = nearestAnchor({ x: e.clientX - d.dx, y: e.clientY - d.dy })
    setDragging(false)
    setAnchor(next)
    place(next)
    try { localStorage.setItem(ANCHOR_KEY, next) } catch { /* 忽略 */ }
  }

  // 说明卡（和按钮展开的长圆）往哪边开，原则是尽量不挡纸：
  //   窗口四角 → 往屏幕里面开；纸页四角 → 往屏幕边缘开（远离纸）；那一边放不下就反过来。
  //   上方的吸附点往下开，下方的往上开。拖动中按当前位置在哪半屏临时判断
  const vw = typeof window === 'undefined' ? 0 : document.documentElement.clientWidth
  const vh = typeof window === 'undefined' ? 0 : document.documentElement.clientHeight
  const onRightHalf = pos ? pos.x + BALL / 2 > vw / 2 : false
  const anchorRight = anchor.endsWith('r')
  // true = 卡片 / 长圆向左展开（右边缘对齐按钮右边缘）
  let growLeft = anchor.startsWith('view')
    ? anchorRight                      // 窗口右侧的角 → 往左（屏幕里面）
    : !anchorRight                     // 纸页左外侧 → 往左（屏幕边缘），纸页右外侧 → 往右
  if (dragging) growLeft = onRightHalf
  if (pos) {
    const fitsLeft = pos.x + BALL - CARD_W >= GAP / 2
    const fitsRight = pos.x + CARD_W <= vw - GAP / 2
    if (growLeft && !fitsLeft && fitsRight) growLeft = false
    else if (!growLeft && !fitsRight && fitsLeft) growLeft = true
  }
  const openDown = dragging ? (pos ? pos.y < vh / 2 : true) : anchor.endsWith('tl') || anchor.endsWith('tr')

  // 平时灰色小圆；悬停或说明卡打开时亮起（实心粉 + 白字）并展开成「How2Edit?」长圆
  const [hovered, setHovered] = useState(false)
  const lit = hovered || open || dragging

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
    <div
      ref={rootRef}
      className={['no-print fixed z-40 h-8 w-8', dragging ? '' : 'transition-[left,top] duration-200 ease-out'].join(' ')}
      style={pos ? { left: pos.x, top: pos.y } : { visibility: 'hidden' }}
    >
      {open && !dragging && (
        <div
          role="dialog"
          aria-label="Editing help"
          className={[
            'absolute w-72',
            openDown ? 'top-11' : 'bottom-11',
            growLeft ? 'right-0' : 'left-0',
          ].join(' ')
          + ' rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 shadow-lg p-4 pr-8 text-xs leading-relaxed text-zinc-600 dark:text-zinc-300'}
        >
          {/* 标题由按钮上的「How2Edit?」承担，卡片里只留关闭键 */}
          <button onClick={() => setOpen(false)} aria-label="Close" className="absolute right-3 top-3 opacity-60 hover:opacity-100">✕</button>

          <HelpSection title="Sections">
            <li>Drag <b className="text-brand">⋮⋮</b> to reorder · click the title to rename · trash icon to <b className="text-red-600 dark:text-red-400">delete</b></li>
            <li><b className="text-accent">Regenerate…</b> → pick sections and add an instruction to rewrite them</li>
          </HelpSection>

          <HelpSection title="Items">
            <li>Click to edit the raw text / LaTeX · Esc or click away to finish</li>
            <li>Press <b className="text-brand">Enter twice</b> (a blank line) to start a new item</li>
            <li>Clear an item&rsquo;s text to <b className="text-red-600 dark:text-red-400">delete</b> it</li>
          </HelpSection>

          <HelpSection title="Layout">
            <li>Click the sheet&rsquo;s main title to rename it</li>
            <li>Pick a preset and font size (<b>Auto</b> shrinks text to fit your page limit)</li>
            <li><b className="text-brand">Export PDF</b>: handles and hints are not printed</li>
          </HelpSection>
        </div>
      )}

      <button
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => { drag.current = null; setDragging(false); place(anchor) }}
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={() => setHovered(false)}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(!open) } }}
        aria-label="How to edit (drag to move)"
        title="Drag to move"
        aria-expanded={open}
        className={[
          'absolute top-0 inline-flex h-8 min-w-8 items-center justify-center rounded-full border px-2.5',
          'text-sm font-semibold whitespace-nowrap shadow-sm touch-none select-none transition-colors duration-200',
          growLeft ? 'right-0' : 'left-0',
          dragging ? 'cursor-grabbing' : 'cursor-pointer',
          lit
            ? 'border-accent bg-accent text-white'
            : 'border-zinc-300 bg-white text-zinc-500 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-400',
        ].join(' ')}
      >
        {/* 亮起时展开文字（max-width 过渡出长圆）；不亮时只有问号 */}
        <span aria-hidden className={[
          'overflow-hidden transition-[max-width] duration-200 ease-out',
          lit ? 'max-w-24' : 'max-w-0',
        ].join(' ')}>
          {lit ? 'How2Edit' : ''}
        </span>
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
