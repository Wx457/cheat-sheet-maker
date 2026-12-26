/**
 * FastAPI 请求封装
 *
 * 封装 webapp 用到的非流式端点（小抄持久化、课程）。摄入 / 大纲 / 知识库管理由插件直接调用后端。
 * 流式生成端点（/api/generate/stream）由 lib/streaming.ts 单独处理。
 */

import type {
  CheatSheetCreateRequest,
  CheatSheetRecord,
  CheatSheetSaveRequest,
  Course,
  CourseDetail,
  CourseUpdateRequest,
  UsageSummary,
} from '@/types'

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:8000'

// ─────────────────────────────────────────────────────────────────────────────
// 鉴权（Phase 2）：Clerk session token → Authorization: Bearer
// 调用方传入 useAuth().getToken；后端从 token 的 sub 取用户身份，不再有 X-User-ID
// ─────────────────────────────────────────────────────────────────────────────

export type TokenGetter = () => Promise<string | null>

export async function authHeaders(getToken: TokenGetter): Promise<Record<string, string>> {
  const token = await getToken()
  return token ? { Authorization: `Bearer ${token}` } : {}
}

// ─────────────────────────────────────────────────────────────────────────────
// 内部工具
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 从错误响应体里取出给人看的说明：FastAPI 的 detail 可能是字符串，
 * 也可能是对象（如 429 限额：{code: 'quota_exceeded', message, ...}）。取不到则返回原文。
 */
export function errorDetailMessage(body: string): string {
  try {
    const parsed = JSON.parse(body) as { detail?: unknown }
    const detail = parsed?.detail
    if (typeof detail === 'string' && detail.trim()) return detail
    if (detail && typeof detail === 'object' && typeof (detail as { message?: unknown }).message === 'string') {
      return (detail as { message: string }).message
    }
  } catch {
    // 不是 JSON：原样返回
  }
  return body
}

/** 非 2xx 响应。保留 status，调用方可区分 404 / 429 等情况 */
export class ApiError extends Error {
  constructor(public readonly status: number, detail: string) {
    super(status === 429 ? errorDetailMessage(detail) : `API ${status}: ${errorDetailMessage(detail)}`)
    this.name = 'ApiError'
  }
}

async function apiFetch<T>(
  path: string,
  options: RequestInit,
  getToken: TokenGetter,
): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(await authHeaders(getToken)),
      ...(options.headers ?? {}),
    },
  })

  if (!res.ok) {
    const detail = await res.text().catch(() => res.statusText)
    throw new ApiError(res.status, detail)
  }

  return res.json() as Promise<T>
}

// ─────────────────────────────────────────────────────────────────────────────
// 小抄持久化（UPGRADE_PLAN 3-4-c；后端存 Supabase，按 Clerk 用户校验归属）
// ─────────────────────────────────────────────────────────────────────────────

/** 生成完成后首次保存（POST /api/cheat-sheets）：课程内新版本，返回含 id / version 的记录 */
export async function createCheatSheet(
  body: CheatSheetCreateRequest,
  getToken: TokenGetter,
): Promise<CheatSheetRecord> {
  return apiFetch<CheatSheetRecord>('/api/cheat-sheets', {
    method: 'POST',
    body: JSON.stringify(body),
  }, getToken)
}

/** 编辑后覆盖保存（PUT /api/cheat-sheets/{id}） */
export async function updateCheatSheet(
  id: string,
  body: CheatSheetSaveRequest,
  getToken: TokenGetter,
): Promise<CheatSheetRecord> {
  return apiFetch<CheatSheetRecord>(`/api/cheat-sheets/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(body),
  }, getToken)
}

/** 刷新页面时恢复（GET /api/cheat-sheets/{id}）。不存在或不属于该用户 → ApiError 404 */
export async function loadCheatSheet(
  id: string,
  getToken: TokenGetter,
  signal?: AbortSignal,
): Promise<CheatSheetRecord> {
  return apiFetch<CheatSheetRecord>(`/api/cheat-sheets/${encodeURIComponent(id)}`, {
    method: 'GET',
    signal,
  }, getToken)
}

// ─────────────────────────────────────────────────────────────────────────────
// 课程（第 8 点 · 8-1）：列表 / 详情（含版本）/ 改名 / 删除。新建课程在插件里完成
// ─────────────────────────────────────────────────────────────────────────────

/** 当前用户的课程，按最近使用倒序；默认课程「Uncategorized」总是存在 */
export async function listCourses(getToken: TokenGetter, signal?: AbortSignal): Promise<Course[]> {
  return apiFetch<Course[]>('/api/courses', { method: 'GET', signal }, getToken)
}

/** 课程 + 所有版本（不含 sections）。不存在或不属于该用户 → ApiError 404 */
export async function getCourse(
  id: string,
  getToken: TokenGetter,
  signal?: AbortSignal,
): Promise<CourseDetail> {
  return apiFetch<CourseDetail>(`/api/courses/${encodeURIComponent(id)}`, { method: 'GET', signal }, getToken)
}

/** 改名 / 改默认参数。重名 → ApiError 409 */
export async function updateCourse(
  id: string,
  body: CourseUpdateRequest,
  getToken: TokenGetter,
): Promise<Course> {
  return apiFetch<Course>(`/api/courses/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  }, getToken)
}

/** 删除单个版本（不可恢复）。由它重新生成的版本保留 */
export async function deleteCheatSheet(id: string, getToken: TokenGetter): Promise<{ deleted: boolean }> {
  return apiFetch(`/api/cheat-sheets/${encodeURIComponent(id)}`, { method: 'DELETE' }, getToken)
}

/** 删除课程：连同所有版本、知识库（不可恢复） */
export async function deleteCourse(
  id: string,
  getToken: TokenGetter,
): Promise<{ deleted_sheets: number; deleted_chunks: number }> {
  return apiFetch(`/api/courses/${encodeURIComponent(id)}`, { method: 'DELETE' }, getToken)
}

// ─────────────────────────────────────────────────────────────────────────────
// 用量与限额（上线准备 L-1）
// ─────────────────────────────────────────────────────────────────────────────

/** 当前用户各项限额的已用 / 上限 / 重置时间。未配置 Supabase 的本地环境 → ApiError 503 */
export async function getUsage(getToken: TokenGetter, signal?: AbortSignal): Promise<UsageSummary> {
  return apiFetch<UsageSummary>('/api/usage', { method: 'GET', signal }, getToken)
}
