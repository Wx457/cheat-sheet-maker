'use client'

/**
 * Courses Page — 课程与版本历史（UPGRADE_PLAN 第 8 点 · 8-1）
 *
 *   /courses          课程列表（按最近使用倒序；默认课程「Uncategorized」总是存在）
 *   /courses?id=<id>  课程详情：所有小抄版本（按生成时间倒序），点击进入编辑器；改名 / 删除课程
 *
 * 新建课程在插件里完成（插件流程中选择已有课程或新建）。
 * 用查询参数而非动态路由 /courses/[id]：与编辑器一致，客户端组件 + useSearchParams（需 Suspense）。
 */

import { Suspense, useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { UserButton, useAuth, useUser } from '@clerk/nextjs'
import { ApiError, deleteCheatSheet, deleteCourse, getCourse, listCourses, updateCourse } from '@/lib/api'
import { notifyExtensionCoursesChanged } from '@/lib/extension'
import { useUsage } from '@/lib/useUsage'
import PlanBadge from '@/components/PlanBadge'
import { btnDanger, btnDangerQuiet, btnPrimary, btnSecondary } from '@/lib/ui'
import BrandLink from '@/components/BrandLink'
import type { AcademicLevel, Course, CourseArchetype, CourseDetail, UsageQuota, UsageSummary } from '@/types'

// ─────────────────────────────────────────────────────────────────────────────
// 展示用文案
// ─────────────────────────────────────────────────────────────────────────────

const ARCHETYPE_LABEL: Record<CourseArchetype, string> = {
  stem_computational: 'STEM · Computational',
  stem_theoretical: 'STEM · Theoretical',
  coding: 'Coding / CS',
  humanities: 'Humanities',
  general: 'General',
}

const LEVEL_LABEL: Record<AcademicLevel, string> = {
  high_school: 'High School',
  undergraduate: 'Undergraduate',
  graduate: 'Graduate',
}

const dateFormatter = new Intl.DateTimeFormat(undefined, {
  year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
})

function formatDate(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : dateFormatter.format(d)
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

// ─────────────────────────────────────────────────────────────────────────────
// 外框
// ─────────────────────────────────────────────────────────────────────────────

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-col min-h-screen bg-zinc-50 dark:bg-zinc-950">
      <header className="brand-glow sticky top-0 z-20 backdrop-blur-sm border-b border-zinc-200 dark:border-zinc-800">
        <div className="brand-sweep flex h-14 items-center gap-3 px-5">
          <BrandLink />
          <span className="flex-1" />
          <PlanBadge />
          <UserButton />
        </div>
      </header>
      <main className="flex-1 w-full max-w-3xl mx-auto px-5 py-8">{children}</main>
    </div>
  )
}

function Spinner() {
  return (
    <div className="flex justify-center py-16">
      <div className="h-5 w-5 rounded-full border-2 border-zinc-300 border-t-brand animate-spin" />
    </div>
  )
}

function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="rounded-lg border border-red-200 bg-red-50 dark:bg-red-950/30 dark:border-red-800 px-4 py-3 text-sm text-red-700 dark:text-red-400 flex items-center gap-3">
      <span className="flex-1">{message}</span>
      {onRetry && (
        <button onClick={onRetry} className="text-xs font-medium underline underline-offset-2">Retry</button>
      )}
    </div>
  )
}

function Badge({ children }: { children: React.ReactNode }) {
  return (
    <span className="rounded-full bg-zinc-100 dark:bg-zinc-800 px-2 py-0.5 text-xs text-zinc-600 dark:text-zinc-400">
      {children}
    </span>
  )
}

function CourseBadges({ course }: { course: Course }) {
  return (
    <>
      {course.archetype && <Badge>{ARCHETYPE_LABEL[course.archetype] ?? course.archetype}</Badge>}
      {course.academic_level && <Badge>{LEVEL_LABEL[course.academic_level] ?? course.academic_level}</Badge>}
    </>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// 用量（上线准备 L-1）：各项限额的已用 / 上限；取不到（本地未接 Supabase 等）就不显示
// ─────────────────────────────────────────────────────────────────────────────

const QUOTA_LABEL: Record<UsageQuota['kind'], string> = {
  generate: 'Generations',
  regenerate: 'Regenerations',
  outline: 'Outlines',
  courses: 'Courses',
  chunks: 'Knowledge base',
}

const QUOTA_SUFFIX: Record<UsageQuota['kind'], string> = {
  generate: 'this month',
  regenerate: 'today',
  outline: 'today',
  courses: '',
  chunks: 'chunks',
}

function QuotaChip({ quota }: { quota: UsageQuota }) {
  const used = quota.used ?? '–'
  const full = quota.limit !== null && quota.used !== null && quota.used >= quota.limit
  const title = quota.resets_at ? `Resets ${formatDate(quota.resets_at)}` : undefined
  return (
    <span title={title}
      className={`rounded-full px-2.5 py-1 text-xs tabular-nums ${full
        ? 'bg-accent/15 text-accent'
        : 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400'}`}>
      {QUOTA_LABEL[quota.kind]} {used}{quota.limit !== null ? ` / ${quota.limit}` : ''}
      {QUOTA_SUFFIX[quota.kind] && ` ${QUOTA_SUFFIX[quota.kind]}`}
    </span>
  )
}

/**
 * 只让最后一次发起的请求更新状态：latest() 开始一次请求并返回 isLatest()。
 * 防止较早发出的请求（例如会话刚建立、还没拿到 token 时的 401）晚到后覆盖新结果。
 */
function useLatestRequest() {
  const seq = useRef(0)
  return useCallback(() => {
    const id = ++seq.current
    return () => id === seq.current
  }, [])
}

// 请求都等 Clerk 加载完且已登录后再发：会话刚建立时 getToken() 可能还是 null，发出去就是 401

function UsageBar({ usage }: { usage: UsageSummary }) {
  return (
    <div className="mb-6 flex flex-wrap items-center gap-1.5">
      {usage.quotas.map((q) => <QuotaChip key={q.kind} quota={q} />)}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// 课程列表
// ─────────────────────────────────────────────────────────────────────────────

/** 课程页标题：「名’s courses」→ 没有名用姓 → 都没有就「You-Know-Who’s courses」；用户信息没加载完时显示 My courses */
function coursesHeading(user: ReturnType<typeof useUser>['user'], userLoaded: boolean): string {
  if (!userLoaded || !user) return 'My courses'
  const name = user.firstName?.trim() || user.lastName?.trim()
  if (!name) return 'You-Know-Who’s courses'
  return /s$/i.test(name) ? `${name}’ courses` : `${name}’s courses`
}

function CourseList() {
  const { getToken, isLoaded, isSignedIn } = useAuth()
  const { user, isLoaded: userLoaded } = useUser()
  const [courses, setCourses] = useState<Course[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const latest = useLatestRequest()
  const usage = useUsage()

  const load = useCallback((signal?: AbortSignal) => {
    const isLatest = latest()
    listCourses(getToken, signal)
      .then((rows) => { if (isLatest()) { setCourses(rows); setError(null) } })
      .catch((err) => { if (!signal?.aborted && isLatest()) setError(errorMessage(err)) })
  }, [getToken, latest])

  useEffect(() => {
    if (!isLoaded || !isSignedIn) return
    const controller = new AbortController()
    load(controller.signal)
    return () => controller.abort()
  }, [load, isLoaded, isSignedIn])

  return (
    <Shell>
      <h1 className="truncate text-xl font-semibold text-zinc-900 dark:text-zinc-50">{coursesHeading(user, userLoaded)}</h1>
      <p className="mt-1 mb-4 text-sm text-zinc-500 dark:text-zinc-400">
        Every generation is saved as a new version in its course. Create courses and generate
        cheat sheets from the Chrome extension.
      </p>
      {usage && <UsageBar usage={usage} />}

      {error && <ErrorBox message={`Could not load courses: ${error}`} onRetry={() => load()} />}
      {!error && courses === null && <Spinner />}

      {courses && (
        <ul className="grid gap-3 sm:grid-cols-2">
          {courses.map((course) => (
            /* 不透明底色放在 li 上、卡片本身透明：悬停的 10% 蓝绿叠在底色上，深色模式也看得见 */
            <li key={course.id} className="rounded-xl bg-white dark:bg-zinc-900">
              <Link href={`/courses?id=${encodeURIComponent(course.id)}`}
                className="block h-full rounded-xl border border-zinc-200 dark:border-zinc-800 px-4 py-3 transition-colors hover:border-brand/50 hover:bg-brand/10">
                <div className="flex items-baseline gap-2">
                  <span className="text-sm font-semibold text-brand truncate">{course.name}</span>
                  {course.is_default && <span className="text-xs text-zinc-400">default</span>}
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <CourseBadges course={course} />
                </div>
                <div className="mt-3 text-xs text-zinc-500 dark:text-zinc-400">
                  {course.sheet_count} {course.sheet_count === 1 ? 'version' : 'versions'}
                  {' · '}updated {formatDate(course.updated_at)}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Shell>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// 课程详情（版本历史）
// ─────────────────────────────────────────────────────────────────────────────

function CourseView({ courseId }: { courseId: string }) {
  const { getToken, isLoaded, isSignedIn } = useAuth()
  const latest = useLatestRequest()
  const router = useRouter()
  const [detail, setDetail] = useState<CourseDetail | null>(null)
  const [error, setError] = useState<{ message: string; notFound: boolean } | null>(null)

  const [renaming, setRenaming] = useState(false)
  const [nameDraft, setNameDraft] = useState('')
  const [renameError, setRenameError] = useState<string | null>(null)

  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  // 删除单个版本：行内确认（同一时间只确认一个）
  const [confirmingSheetId, setConfirmingSheetId] = useState<string | null>(null)
  const [deletingSheet, setDeletingSheet] = useState(false)
  const [sheetDeleteError, setSheetDeleteError] = useState<string | null>(null)

  const load = useCallback((signal?: AbortSignal) => {
    const isLatest = latest()
    getCourse(courseId, getToken, signal)
      .then((d) => { if (isLatest()) { setDetail(d); setError(null) } })
      .catch((err) => {
        if (signal?.aborted || !isLatest()) return
        const notFound = err instanceof ApiError && (err.status === 404 || err.status === 422)
        setError({ message: notFound ? 'This course does not exist.' : errorMessage(err), notFound })
      })
  }, [courseId, getToken, latest])

  useEffect(() => {
    if (!isLoaded || !isSignedIn) return
    const controller = new AbortController()
    load(controller.signal)
    return () => controller.abort()
  }, [load, isLoaded, isSignedIn])

  const versionById = new Map(detail?.sheets.map((s) => [s.id, s.version]) ?? [])
  // 最新版本（版本号最大）：标题用品牌蓝绿（颜色本身就表示 latest，不另加标签）
  const latestSheetId = detail?.sheets.reduce<{ id: string; version: number } | null>(
    (best, s) => (!best || s.version > best.version ? { id: s.id, version: s.version } : best), null,
  )?.id ?? null

  async function submitRename(e: React.FormEvent) {
    e.preventDefault()
    if (!detail) return
    const name = nameDraft.trim().replace(/\s+/g, ' ')
    if (!name || name === detail.course.name) { setRenaming(false); return }
    try {
      const course = await updateCourse(courseId, { name }, getToken)
      setDetail({ ...detail, course: { ...detail.course, ...course } })
      notifyExtensionCoursesChanged()   // 插件侧栏里的课程名跟着更新
      setRenaming(false)
      setRenameError(null)
    } catch (err) {
      setRenameError(err instanceof ApiError && err.status === 409
        ? `A course named "${name}" already exists.`
        : errorMessage(err))
    }
  }

  async function confirmDeleteSheet(sheetId: string) {
    if (!detail) return
    setDeletingSheet(true)
    setSheetDeleteError(null)
    try {
      await deleteCheatSheet(sheetId, getToken)
      setDetail({
        ...detail,
        sheets: detail.sheets
          .filter((s) => s.id !== sheetId)
          .map((s) => (s.parent_sheet_id === sheetId ? { ...s, parent_sheet_id: null } : s)),
      })
      setConfirmingSheetId(null)
    } catch (err) {
      setSheetDeleteError(errorMessage(err))
    } finally {
      setDeletingSheet(false)
    }
  }

  async function confirmDelete() {
    setDeleting(true)
    setDeleteError(null)
    try {
      await deleteCourse(courseId, getToken)
      notifyExtensionCoursesChanged()   // 插件侧栏若选着这门课，清空并改选其他课程
      router.push('/courses')
    } catch (err) {
      setDeleteError(errorMessage(err))
      setDeleting(false)
    }
  }

  return (
    <Shell>
      {/* 返回 My courses：圆形图标按钮（返回类导航，悬停粉字粉边，不加底色） */}
      <Link href="/courses" aria-label="Back to My courses" title="My courses"
        className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-zinc-300 bg-white text-zinc-600 transition-colors hover:border-accent hover:text-accent dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-300">
        <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M13 8H3.5M7.5 3.5 3 8l4.5 4.5" />
        </svg>
      </Link>

      {error && (
        <div className="mt-6">
          <ErrorBox message={error.message} onRetry={error.notFound ? undefined : () => load()} />
        </div>
      )}
      {!error && detail === null && <Spinner />}

      {detail && (
        <>
          {/* 课程头部：名称（可改名）、默认参数、删除 */}
          <div className="mt-4 flex items-start gap-3">
            <div className="flex-1 min-w-0">
              {renaming ? (
                <form onSubmit={submitRename} className="flex items-center gap-2">
                  <input autoFocus value={nameDraft} maxLength={100}
                    onChange={(e) => setNameDraft(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Escape') setRenaming(false) }}
                    className="flex-1 min-w-0 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 py-1 text-xl font-semibold text-zinc-900 dark:text-zinc-50 outline-none focus:border-brand" />
                  <button type="submit" className={btnPrimary}>Save</button>
                  <button type="button" onClick={() => setRenaming(false)} className={btnSecondary}>Cancel</button>
                </form>
              ) : (
                <h1 className="text-xl font-semibold text-brand truncate">{detail.course.name}</h1>
              )}
              {renameError && <p className="mt-1 text-xs text-red-600">{renameError}</p>}
              <div className="mt-2 flex flex-wrap gap-1.5">
                <CourseBadges course={detail.course} />
                {detail.course.is_default && <Badge>Default course</Badge>}
              </div>
            </div>
            {!renaming && (
              <div className="flex shrink-0 items-center gap-2">
                <button onClick={() => { setNameDraft(detail.course.name); setRenaming(true); setRenameError(null) }}
                  className={btnSecondary}>
                  Rename
                </button>
                <button onClick={() => { setConfirmingDelete(true); setDeleteError(null) }} className={btnDangerQuiet}>
                  Delete course
                </button>
              </div>
            )}
          </div>

          {confirmingDelete && (
            <div className="mt-4 rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/30 px-4 py-3 text-sm text-red-800 dark:text-red-300">
              <p>
                Delete <strong>{detail.course.name}</strong>, its {detail.sheets.length}{' '}
                {detail.sheets.length === 1 ? 'version' : 'versions'} and its knowledge base?
                This cannot be undone.
              </p>
              {deleteError && <p className="mt-2 text-xs">{deleteError}</p>}
              <div className="mt-3 flex gap-2">
                <button onClick={confirmDelete} disabled={deleting} className={btnDanger}>
                  {deleting ? 'Deleting…' : 'Delete permanently'}
                </button>
                <button onClick={() => setConfirmingDelete(false)} disabled={deleting} className={btnSecondary}>
                  Cancel
                </button>
              </div>
            </div>
          )}

          {/* 版本列表 */}
          <h2 className="mt-8 mb-3 text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
            Versions ({detail.sheets.length})
          </h2>
          {detail.sheets.length === 0 ? (
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              No cheat sheets yet. Select this course in the extension and generate one.
            </p>
          ) : (
            <ul className="divide-y divide-zinc-200 dark:divide-zinc-800 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900">
              {detail.sheets.map((sheet) => {
                const parentVersion = sheet.parent_sheet_id ? versionById.get(sheet.parent_sheet_id) : undefined
                if (confirmingSheetId === sheet.id) {
                  return (
                    <li key={sheet.id} className="flex flex-wrap items-center gap-3 bg-red-50 px-4 py-3 text-sm text-red-800 dark:bg-red-950/30 dark:text-red-300">
                      <span className="flex-1 min-w-0">
                        Delete <strong>v{sheet.version}</strong>? This cannot be undone.
                        {sheetDeleteError && <span className="block text-xs">{sheetDeleteError}</span>}
                      </span>
                      <button onClick={() => confirmDeleteSheet(sheet.id)} disabled={deletingSheet} className={btnDanger}>
                        {deletingSheet ? 'Deleting…' : 'Delete'}
                      </button>
                      <button onClick={() => setConfirmingSheetId(null)} disabled={deletingSheet} className={btnSecondary}>
                        Cancel
                      </button>
                    </li>
                  )
                }
                return (
                  <li key={sheet.id} className="group flex items-center transition-colors hover:bg-brand/10">
                    <Link href={`/editor?sheetId=${encodeURIComponent(sheet.id)}`}
                      className="flex flex-1 min-w-0 items-center gap-3 px-4 py-3">
                      <span className="w-10 shrink-0 text-sm font-mono text-zinc-500">v{sheet.version}</span>
                      <span className="flex-1 min-w-0">
                        <span className={[
                          'block truncate text-sm',
                          sheet.id === latestSheetId
                            ? 'font-semibold text-brand'
                            : 'text-zinc-900 dark:text-zinc-50',
                        ].join(' ')}>
                          {sheet.title || 'Untitled cheat sheet'}
                        </span>
                        <span className="block text-xs text-zinc-500 dark:text-zinc-400">
                          {sheet.origin === 'regenerate' ? 'Regenerated' : 'Generated'} {formatDate(sheet.created_at)}
                          {parentVersion !== undefined && ` · from v${parentVersion}`}
                          {sheet.updated_at !== sheet.created_at && ` · edited ${formatDate(sheet.updated_at)}`}
                        </span>
                      </span>
                    </Link>
                    <button
                      onClick={() => { setConfirmingSheetId(sheet.id); setSheetDeleteError(null) }}
                      aria-label={`Delete v${sheet.version}`}
                      title={`Delete v${sheet.version}`}
                      className="mr-3 shrink-0 rounded-md p-2 text-zinc-400 opacity-60 transition hover:text-red-600 group-hover:opacity-100 focus-visible:opacity-100 dark:hover:text-red-400">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none"
                        stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                        <path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6" />
                      </svg>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </>
      )}
    </Shell>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Page export — <Suspense> 包裹（useSearchParams 要求）
// ─────────────────────────────────────────────────────────────────────────────

function CoursesContent() {
  const courseId = useSearchParams().get('id')
  // key：在两门课之间跳转时重置详情页内部状态
  return courseId ? <CourseView key={courseId} courseId={courseId} /> : <CourseList />
}

export default function CoursesPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <CoursesContent />
    </Suspense>
  )
}
