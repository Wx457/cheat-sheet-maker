'use client'

/**
 * 小抄纸面上的块级组件（Phase 7-3）
 *
 * SectionTitleBlock / ItemBlock 同时用于：
 *   - 离屏测量层（interactive=false）
 *   - 纸页上的真实渲染（interactive=true）
 * 两者 DOM 结构和排版类完全一致，interactive 只增加不占布局空间的东西
 * （hover outline、绝对定位的手柄 / 删除按钮），保证测量值 = 实际高度。
 *
 * 屏幕与打印同一套样式：item 不带方框、背景和类型标签。
 */

import { createContext, memo, useContext, useEffect, useRef, useState } from 'react'
import type { HTMLAttributes } from 'react'
import katex from 'katex'
import { useCheatSheetStore } from '@/stores/cheatSheetStore'
import type { UISection, ContentItem } from '@/types'

// ─────────────────────────────────────────────────────────────────────────────
// 编辑期间冻结版面：失焦后再重排（由 SheetCanvas 提供）
// ─────────────────────────────────────────────────────────────────────────────

export interface SheetEditApi {
  beginEdit: () => void
  endEdit: () => void
}

export const SheetEditContext = createContext<SheetEditApi>({
  beginEdit: () => {},
  endEdit: () => {},
})

// ─────────────────────────────────────────────────────────────────────────────
// KaTeX math rendering
// Handles: \[...\]  $$...$$  (display)  \(...\)  $...$  (inline)
// equation items with no delimiters → entire content as display math
// ─────────────────────────────────────────────────────────────────────────────

// Pattern order matters: $$ before $ to prevent partial match
const MATH_RE = /\\\[[\s\S]*?\\\]|\$\$[\s\S]*?\$\$|\\\([\s\S]*?\\\)|\$(?!\$)[^$\n]+?\$(?!\$)/g

function hasMathDelimiters(text: string): boolean {
  return /\\\[|\$\$|\\\(|\$/.test(text)
}

// ── 兜底：模型偶尔不按约定包公式（prompt 已要求，见 templates.py「Math formatting」）──────────
// 1) 文字条目里的裸 LaTeX（如 "\alpha_i represents ..."）→ 自动补 \(...\)
// 2) 公式条目里混了说明文字（如 "Primal Soft-Margin Formulation: \min ..."）→ 标签按文字显示，
//    或整条按「文字 + 行内公式」显示，避免单词被当成变量挤成斜体、丢掉空格

/** 0 = 普通单词；1 = 可以夹在公式里的短 token（运算符、数字、单个字母、括号）；2 = 明显是 LaTeX */
function tokenKind(word: string): 0 | 1 | 2 {
  if (/[\\^_{}]/.test(word)) return 2
  if (/^(?:[=<>+\-−*/|≤≥≠≈→←↔·]+|[([]*(?:[A-Za-z]|\d+(?:\.\d+)?)?[)\],.;:]*)$/.test(word)) return 1
  if (/^[A-Za-z]\([^()\s]*\)[,.;:]?$/.test(word)) return 1   // f(x)、K(z) 这类函数记号
  return 0
}

/** 普通英文单词数（\text{...} 等命令里的字不算：那是公式里合法的文字） */
function countPlainWords(text: string): number {
  return text
    .replace(/\\(?:text|textbf|textit|mathrm|mathbf|operatorname)\{[^{}]*\}/g, ' ')
    .split(/\s+/)
    .filter((w) => tokenKind(w) === 0 && /^[A-Za-z][A-Za-z'’-]+[.,;:]?$/.test(w)).length
}

/** 花括号 / \left…\right 的未闭合层数（不计转义的 \{ \}） */
function openDepth(s: string): number {
  const braces = (s.match(/(?<!\\)\{/g) || []).length - (s.match(/(?<!\\)\}/g) || []).length
  const lr = (s.match(/\\left\b/g) || []).length - (s.match(/\\right\b/g) || []).length
  return braces + lr
}

/** 把连续的「LaTeX / 短 token」包成 \(...\)；至少含一个明显的 LaTeX token 才算公式 */
function autoDelimitBareLatex(text: string): string {
  const parts = text.split(/(\s+)/)   // 偶数下标是单词，奇数下标是空白
  let out = ''
  let i = 0
  while (i < parts.length) {
    if (i % 2 === 1 || tokenKind(parts[i]) === 0) { out += parts[i]; i++; continue }
    let j = i
    let strong = false
    let depth = 0
    // 花括号 / \left 未闭合时，中间的普通单词（如 \text{ where }）也算公式的一部分，不能切断
    while (j < parts.length && (tokenKind(parts[j]) > 0 || depth > 0)) {
      if (tokenKind(parts[j]) === 2) strong = true
      depth += openDepth(parts[j])
      j += 2
    }
    let span = parts.slice(i, j - 1).join('')   // 不含末尾空白
    if (!strong) { out += span; i = j - 1; continue }
    // 末尾的标点、多出来的右括号留在公式外面
    let tail = ''
    const m = span.match(/[.,;:]+$/)
    if (m) { tail = m[0]; span = span.slice(0, -tail.length) }
    while (span.endsWith(')') && (span.match(/\)/g) || []).length > (span.match(/\(/g) || []).length) {
      span = span.slice(0, -1); tail = ')' + tail
    }
    out += `\\(${span}\\)${tail}`
    i = j - 1
  }
  return out
}

function renderKatex(formula: string, displayMode: boolean): string {
  try {
    return katex.renderToString(formula.trim(), {
      displayMode,
      throwOnError: false,
      output: 'html',
    })
  } catch {
    return formula
  }
}

interface MathContentProps {
  content: string
  isEquation: boolean
}

// memo：测量层和纸页各渲染一份，避免每次 store 变化都重跑 KaTeX
const MathContent = memo(function MathContent({ content: rawContent, isEquation }: MathContentProps) {
  let content = rawContent
  if (!hasMathDelimiters(content)) {
    if (isEquation) {
      // 「标签: 公式」或 prompt 约定的「\text{标签: } 公式」→ 标签按文字，公式按块级
      const label =
        content.match(/^\\text\{\s*([^{}]{2,80}?):\s*\}\s*(\S[\s\S]*)$/) ??
        content.match(/^([A-Za-z][^\\$^_{}=:\n]{2,80}):\s+(\S[\s\S]*)$/)
      if (label && countPlainWords(label[2]) < 3) {
        return (
          <span>
            <span>{label[1]}: </span>
            <span className="block" dangerouslySetInnerHTML={{ __html: renderKatex(label[2], true) }} />
          </span>
        )
      }
      // 纯公式 → 整条块级公式（原行为）
      if (countPlainWords(content) < 3) {
        return <span dangerouslySetInnerHTML={{ __html: renderKatex(content, true) }} />
      }
      // 公式里混了好几句话 → 按「文字 + 行内公式」显示
      content = autoDelimitBareLatex(content)
    } else if (/\\[A-Za-z]/.test(content)) {
      content = autoDelimitBareLatex(content)
    }
  }

  // Parse content into plain-text and math segments
  const parts: React.ReactNode[] = []
  const re = new RegExp(MATH_RE.source, 'g')
  let last = 0
  let match: RegExpExecArray | null

  while ((match = re.exec(content)) !== null) {
    if (match.index > last) {
      parts.push(<span key={`t${last}`}>{content.slice(last, match.index)}</span>)
    }

    const raw = match[0]
    let formula: string
    let display: boolean

    if (raw.startsWith('\\[')) {
      formula = raw.slice(2, -2); display = true
    } else if (raw.startsWith('$$')) {
      formula = raw.slice(2, -2); display = true
    } else if (raw.startsWith('\\(')) {
      formula = raw.slice(2, -2); display = false
    } else {
      // $...$
      formula = raw.slice(1, -1); display = false
    }

    parts.push(
      <span
        key={`m${match.index}`}
        className={display ? 'block' : undefined}
        dangerouslySetInnerHTML={{ __html: renderKatex(formula, display) }}
      />
    )
    last = match.index + raw.length
  }

  if (last < content.length) {
    parts.push(<span key={`t${last}`}>{content.slice(last)}</span>)
  }

  return <>{parts}</>
})

// ─────────────────────────────────────────────────────────────────────────────
// InlineEditor — 自动增高的 textarea，字体 / 行高继承纸面
// 打开时通知 SheetCanvas 冻结版面，失焦时解冻（触发重排）
// ─────────────────────────────────────────────────────────────────────────────

interface InlineEditorProps {
  value: string
  placeholder: string
  onChange: (value: string) => void
  onDone: () => void
  /** Enter 结束编辑（不换行），用于标题 */
  singleLine?: boolean
}

function InlineEditor({ value, placeholder, onChange, onDone, singleLine = false }: InlineEditorProps) {
  const { beginEdit, endEdit } = useContext(SheetEditContext)
  const ref = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    beginEdit()
    const el = ref.current
    if (el) {
      el.style.height = 'auto'
      el.style.height = `${el.scrollHeight}px`
      el.focus()
      el.selectionStart = el.selectionEnd = el.value.length
    }
    return endEdit
  }, [beginEdit, endEdit])

  return (
    <textarea
      ref={ref}
      className="sheet-editor"
      rows={1}
      value={value}
      placeholder={placeholder}
      onChange={(e) => {
        onChange(singleLine ? e.target.value.replace(/\s*\n\s*/g, ' ') : e.target.value)
        e.target.style.height = 'auto'
        e.target.style.height = `${e.target.scrollHeight}px`
      }}
      onBlur={onDone}
      onKeyDown={(e) => {
        if (e.key === 'Escape' || (singleLine && e.key === 'Enter')) {
          e.preventDefault()
          e.currentTarget.blur()
        }
      }}
    />
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// ItemBlock — 单个 item（查看：KaTeX 渲染，点击 → 编辑原始 LaTeX）
// ─────────────────────────────────────────────────────────────────────────────

interface ItemBlockProps {
  sectionId: string
  itemIndex: number
  item: ContentItem
  interactive: boolean
  /** 测量层用于读取高度的 key */
  measureKey?: string
}

export function ItemBlock({ sectionId, itemIndex, item, interactive, measureKey }: ItemBlockProps) {
  const [isEditing, setIsEditing] = useState(false)
  const updateItem = useCheatSheetStore((s) => s.updateItem)
  const settleItem = useCheatSheetStore((s) => s.settleItem)

  return (
    <div
      data-m={measureKey}
      className={['sheet-item', interactive && !isEditing ? 'sheet-interactive' : ''].join(' ')}
      onClick={interactive && !isEditing ? () => setIsEditing(true) : undefined}
    >
      {isEditing ? (
        <InlineEditor
          value={item.content}
          placeholder="(empty)"
          onChange={(content) => updateItem(sectionId, itemIndex, { content })}
          onDone={() => {
            setIsEditing(false)
            settleItem(sectionId, itemIndex)
          }}
        />
      ) : item.content ? (
        <MathContent content={item.content} isEquation={item.type === 'equation'} />
      ) : (
        <span className="sheet-placeholder">(empty)</span>
      )}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// SheetTitleBlock — 小抄大标题（metaTitle，随版本保存）：点击编辑，Enter / 失焦结束；清空则恢复原标题
// ─────────────────────────────────────────────────────────────────────────────

export function SheetTitleBlock({ title }: { title: string }) {
  const [isEditing, setIsEditing] = useState(false)
  const setMetaTitle = useCheatSheetStore((s) => s.setMetaTitle)
  const originalRef = useRef(title)

  return (
    <div
      className={['sheet-title', !isEditing ? 'sheet-interactive' : ''].join(' ')}
      onClick={!isEditing ? () => { originalRef.current = title; setIsEditing(true) } : undefined}
    >
      {isEditing ? (
        <InlineEditor
          value={title}
          placeholder="Cheat sheet title"
          singleLine
          onChange={setMetaTitle}
          onDone={() => {
            setIsEditing(false)
            setMetaTitle(useCheatSheetStore.getState().metaTitle.trim() || originalRef.current)
          }}
        />
      ) : (
        title
      )}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// SectionTitleBlock — section 标题（点击编辑；手柄 / 删除按钮绝对定位，no-print）
// ─────────────────────────────────────────────────────────────────────────────

interface SectionTitleBlockProps {
  section: UISection
  interactive: boolean
  measureKey?: string
  /** dnd-kit 的手柄 listeners / attributes */
  dragHandleProps?: HTMLAttributes<HTMLButtonElement>
}

export function SectionTitleBlock({ section, interactive, measureKey, dragHandleProps }: SectionTitleBlockProps) {
  const [isEditing, setIsEditing] = useState(false)
  const updateSection = useCheatSheetStore((s) => s.updateSection)
  const deleteSection = useCheatSheetStore((s) => s.deleteSection)

  return (
    <div data-m={measureKey} className="sheet-section-title group">
      <div
        className={['sheet-section-title-text', interactive && !isEditing ? 'sheet-interactive' : ''].join(' ')}
        onClick={interactive && !isEditing ? () => setIsEditing(true) : undefined}
      >
        {isEditing ? (
          <InlineEditor
            value={section.title}
            placeholder="Section title"
            onChange={(title) => updateSection(section.id, { title })}
            onDone={() => setIsEditing(false)}
          />
        ) : (
          section.title || <span className="sheet-placeholder">Section title</span>
        )}
      </div>

      {interactive && (
        <>
          <button
            className="no-print sheet-drag-handle"
            aria-label="Drag to reorder"
            {...dragHandleProps}
          >
            <svg width="10" height="14" viewBox="0 0 10 16" fill="currentColor">
              <circle cx="2.5" cy="3" r="1.5" />
              <circle cx="2.5" cy="8" r="1.5" />
              <circle cx="2.5" cy="13" r="1.5" />
              <circle cx="7.5" cy="3" r="1.5" />
              <circle cx="7.5" cy="8" r="1.5" />
              <circle cx="7.5" cy="13" r="1.5" />
            </svg>
          </button>

          <button
            className="no-print sheet-delete opacity-0 group-hover:opacity-100"
            aria-label="Delete section"
            onClick={() => deleteSection(section.id)}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6" />
            </svg>
          </button>
        </>
      )}
    </div>
  )
}
