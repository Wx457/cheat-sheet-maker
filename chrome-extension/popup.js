/**
 * popup.js — Cheat Sheet Maker Extension (Redesigned for Webapp Flow)
 *
 * 新流程（与旧流程的区别）：
 *   旧: ingest → outline review → confirm → generate-final → PDF download link
 *   新: ingest → "Open Editor →" → chrome.tabs.create(webapp /editor?params)
 *       webapp 负责 SSE 流式渲染 + 卡片编辑 + PDF 导出
 *
 * 插件只负责：
 *   1. 选择 / 新建课程（第 8 点：知识库、小抄历史、表单默认值都按课程隔离）
 *   2. 数据采集（Scan / Paste / PDF → POST /api/rag/ingest，带 course_id）
 *   3. 参数配置（level, archetype, pageLimit, examType）
 *   4. 打开 Webapp 编辑器页面（携带 URL 参数，含 courseId）
 */

'use strict'

// ─────────────────────────────────────────────────────────────────────────────
// 常量
// ─────────────────────────────────────────────────────────────────────────────

const ESTIMATED_CHARS_PER_CHUNK = 450
const MAX_CHUNKS_PER_INGEST = 200
const MAX_CHUNKS_PER_USER = 500

// ─────────────────────────────────────────────────────────────────────────────
// 运行时状态
// ─────────────────────────────────────────────────────────────────────────────

let chunkCount = 0          // 当前课程的 chunk 数
let userChunkTotal = 0      // 该用户所有课程的 chunk 总数（配额按用户计）
let lastIngestBatchId = null
let lastIngestAt = null

// Courses（第 8 点）
let courses = []            // GET /api/courses：[{id, name, archetype, academic_level, is_default, ...}]
let selectedCourseId = null // 持久化在 chrome.storage.local.selected_course_id
const NEW_COURSE_OPTION = '__new__'

// Outline page state
let outlineTopics = []       // [{title: string, checked: boolean}]
let outlineAbort = null      // AbortController for the in-flight /api/outline request

// ─────────────────────────────────────────────────────────────────────────────
// 工具函数
// ─────────────────────────────────────────────────────────────────────────────

function estimateChunks(charCount) {
  return Math.ceil(charCount / ESTIMATED_CHARS_PER_CHUNK)
}

// ─────────────────────────────────────────────────────────────────────────────
// Auth（Clerk session 由 service worker 持有，popup 通过消息拿 token；登录只发生在 webapp）
// ─────────────────────────────────────────────────────────────────────────────

class NotSignedInError extends Error {
  constructor() {
    super('Please sign in first.')
    this.name = 'NotSignedInError'
  }
}

async function sendAuthMessage(type) {
  const res = await chrome.runtime.sendMessage({ type })
  if (!res?.ok) throw new Error(`Auth unavailable: ${res?.error || 'no response from service worker'}`)
  return res.data
}

async function getAuthToken() {
  const token = await sendAuthMessage('auth:getToken')
  if (!token) throw new NotSignedInError()
  return token
}

async function getHeaders() {
  const token = await getAuthToken()
  return { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` }
}

async function getHeadersForFile() {
  const token = await getAuthToken()
  return { 'Authorization': `Bearer ${token}` }
}

function renderAuthBar(user) {
  const status = document.getElementById('authStatus')
  const signInBtn = document.getElementById('btnSignIn')
  const signOutBtn = document.getElementById('btnSignOut')
  if (status) status.textContent = user ? (user.email || 'Signed in') : 'Not signed in'
  if (signInBtn) signInBtn.style.display = user ? 'none' : ''
  if (signOutBtn) signOutBtn.style.display = user ? '' : 'none'
}

function openSignIn() {
  const WEBAPP_URL = window.WEBAPP_URL || 'http://localhost:3000'
  chrome.tabs.create({ url: `${WEBAPP_URL}/sign-in` })
}

// 登出也在 webapp 完成（/sign-out 打开即登出）。本地立即切到未登录，并让 service worker 丢掉缓存的
// Clerk client —— 否则它手里的 session token 还能用约 60 秒，回到 panel 时会误显示仍已登录
function openSignOut() {
  const WEBAPP_URL = window.WEBAPP_URL || 'http://localhost:3000'
  chrome.tabs.create({ url: `${WEBAPP_URL}/sign-out` })
  renderAuthBar(null)
  chrome.runtime.sendMessage({ type: 'auth:reset' }).catch(() => {})
}

// 401 / NotSignedInError 的统一出口：登录引导，而不是通用错误
function handleNotSignedIn() {
  renderAuthBar(null)
  showNotice('Please sign in on the web app first (click "Sign in" at the top).', 'warning', 6000)
}

// Phase 2 之前的匿名数据：旧 user_id（插件生成的匿名 UUID）只读不再生成，登录后并入 Clerk 账号一次
async function linkAnonIfNeeded(user) {
  const { user_id: anonId, anon_linked_for: linkedFor } =
    await chrome.storage.local.get(['user_id', 'anon_linked_for'])
  if (!anonId || linkedFor === user.userId) return

  const API_BASE_URL = window.API_BASE_URL || 'http://localhost:8000'
  try {
    const res = await fetch(`${API_BASE_URL}/api/auth/link-anon`, {
      method: 'POST', headers: await getHeaders(), body: JSON.stringify({ anon_id: anonId }),
    })
    if (res.ok) {
      const data = await res.json()
      await chrome.storage.local.set({ anon_linked_for: user.userId })
      if (data.chunks_moved > 0) {
        showNotice(`Moved ${data.chunks_moved} chunks from before sign-in into your account.`, 'success', 5000)
      }
    } else if (res.status === 409) {
      await chrome.storage.local.set({ anon_linked_for: user.userId })
      showNotice('Data saved before sign-in already belongs to another account; it was not moved.', 'warning', 7000)
    }
    // 其他错误：不记录，下次打开再试
  } catch (err) {
    console.warn('[Auth] link-anon failed, will retry next time:', err)
  }
}

// 登出 / token 失效：不再显示上一个账号的课程和 chunk 计数（含本地缓存的 chunk_count）
function clearSignedOutState() {
  renderAuthBar(null)
  courses = []
  renderCourseSelect()
  chunkCount = 0
  userChunkTotal = 0
  updateChunkCounter()
  persistChunkCount()
  autoSetHeaderCollapsed(false)
  updateLaunchButton()
}

// popup 打开 / 回到可见 / service worker 推送 auth:changed 时调用。
// 并发调用合并为一次；进行中又有新请求时，结束后再查一轮（期间登录态可能已经变了）
let authRefreshPromise = null
let authRefreshAgain = false

function refreshAuthState() {
  if (authRefreshPromise) {
    authRefreshAgain = true
    return authRefreshPromise
  }
  authRefreshPromise = (async () => {
    let user = null
    try {
      user = await sendAuthMessage('auth:getUser')
    } catch (err) {
      renderAuthBar(null)
      showNotice(err.message || String(err), 'error', 7000)
      return
    }
    renderAuthBar(user)
    if (!user) {
      clearSignedOutState()
      return
    }
    await linkAnonIfNeeded(user)
    await loadCourses()
    await syncChunkCountFromServer()
  })().finally(() => {
    authRefreshPromise = null
    if (authRefreshAgain) {
      authRefreshAgain = false
      refreshAuthState()
    }
  })
  return authRefreshPromise
}

// ─────────────────────────────────────────────────────────────────────────────
// Courses（第 8 点 · 8-1）：选择已有课程 / 新建课程
// 课程决定 ingest 写入哪个知识库、大纲 / 生成检索哪个知识库、小抄保存到哪门课；
// 课程上的 archetype / academic_level 作为表单默认值，用户改表单时回写课程
// ─────────────────────────────────────────────────────────────────────────────

function selectedCourse() {
  return courses.find(c => c.id === selectedCourseId) || null
}

function renderCourseSelect() {
  const select = document.getElementById('courseSelect')
  if (!select) return
  select.innerHTML = ''
  if (courses.length === 0) {
    const opt = document.createElement('option')
    opt.value = ''
    opt.textContent = 'Sign in to load your courses'
    select.appendChild(opt)
    select.disabled = true
    buildHeaderSummary()
    return
  }
  for (const course of courses) {
    const opt = document.createElement('option')
    opt.value = course.id
    opt.textContent = course.name
    select.appendChild(opt)
  }
  const newOpt = document.createElement('option')
  newOpt.value = NEW_COURSE_OPTION
  newOpt.textContent = '＋ New course…'
  select.appendChild(newOpt)
  select.value = selectedCourseId || ''
  select.disabled = false
  buildHeaderSummary()
}

/** 课程上保存的默认值 → 表单（只填课程上有值的字段） */
function applyCourseDefaults(course) {
  if (!course) return
  const levelLabel = Object.keys(LEVEL_MAP).find(k => LEVEL_MAP[k] === course.academic_level)
  const radio = levelLabel && document.querySelector(`input[name="educationLevel"][value="${levelLabel}"]`)
  if (radio) radio.checked = true
  const archetypeSelect = document.getElementById('archetypeSelect')
  if (archetypeSelect && course.archetype &&
      [...archetypeSelect.options].some(o => o.value === course.archetype)) {
    archetypeSelect.value = course.archetype
  }
}

async function setSelectedCourse(courseId, { applyDefaults = true } = {}) {
  selectedCourseId = courseId
  chrome.storage.local.set({ selected_course_id: courseId }).catch(console.error)
  renderCourseSelect()
  if (applyDefaults) applyCourseDefaults(selectedCourse())
}

async function loadCourses() {
  const API_BASE_URL = window.API_BASE_URL || 'http://localhost:8000'
  try {
    const res = await fetch(`${API_BASE_URL}/api/courses`, { headers: await getHeaders() })
    if (res.status === 401) { renderAuthBar(null); return }
    await ensureOk(res, 'Could not load courses')
    courses = await res.json()
    const { selected_course_id: stored } = await chrome.storage.local.get('selected_course_id')
    const keep = courses.find(c => c.id === (selectedCourseId || stored))
    // 记住的课程已不存在（在 webapp 删掉了）→ 最近使用的课程（列表按最近使用排序）
    await setSelectedCourse((keep || courses[0] || {}).id || null)
  } catch (err) {
    if (err instanceof NotSignedInError) { renderAuthBar(null); return }
    courses = []
    renderCourseSelect()
    showNotice(`Could not load courses: ${err.message || err}`, 'warning', 6000)
  }
}

function showNewCourseForm(show) {
  const form = document.getElementById('newCourseForm')
  if (form) form.style.display = show ? '' : 'none'
  if (show) document.getElementById('newCourseName')?.focus()
}

async function handleCourseSelectChange(e) {
  const value = e.target.value
  if (value === NEW_COURSE_OPTION) {
    e.target.value = selectedCourseId || ''   // 创建成功前保持原选择
    showNewCourseForm(true)
    return
  }
  showNewCourseForm(false)
  headerPinnedOpen = false   // 换课程：恢复按 chunk 数自动折叠
  await setSelectedCourse(value)
  await syncChunkCountFromServer()
}

async function handleCreateCourse() {
  const input = document.getElementById('newCourseName')
  const btn = document.getElementById('btnCreateCourse')
  const name = input?.value.trim().replace(/\s+/g, ' ')
  if (!name) { showNotice('Please enter a course name.', 'warning', 3000); return }

  const API_BASE_URL = window.API_BASE_URL || 'http://localhost:8000'
  const formData = collectFormData()
  if (btn) btn.disabled = true
  try {
    const res = await fetch(`${API_BASE_URL}/api/courses`, {
      method: 'POST',
      headers: await getHeaders(),
      body: JSON.stringify({
        name,
        archetype: formData.archetype,
        academic_level: LEVEL_MAP[formData.educationLevel] || 'undergraduate',
      }),
    })
    if (res.status === 409) {
      // 同名课程已存在：直接选中它，而不是报错了事
      const existing = courses.find(c => c.name.toLowerCase() === name.toLowerCase())
      if (existing) {
        showNewCourseForm(false)
        await setSelectedCourse(existing.id)
        await syncChunkCountFromServer()
        showNotice(`"${existing.name}" already exists — selected it.`, 'info', 4000)
        return
      }
    }
    await ensureOk(res, 'Could not create course')
    const course = await res.json()
    courses = [course, ...courses]
    if (input) input.value = ''
    showNewCourseForm(false)
    await setSelectedCourse(course.id, { applyDefaults: false })
    await syncChunkCountFromServer()
    showNotice(`Course "${course.name}" created.`, 'success', 2500)
  } catch (err) {
    if (err instanceof NotSignedInError) { handleNotSignedIn(); return }
    showNotice(`Create failed: ${err.message || err}`, 'error', 6000)
  } finally {
    if (btn) btn.disabled = false
  }
}

// 用户改了学习层次 / 课程类型 → 防抖回写为当前课程的默认值
let courseDefaultsTimer = null
function saveCourseDefaultsSoon() {
  clearTimeout(courseDefaultsTimer)
  courseDefaultsTimer = setTimeout(async () => {
    const course = selectedCourse()
    if (!course) return
    const formData = collectFormData()
    const patch = {}
    const level = LEVEL_MAP[formData.educationLevel]
    if (level && level !== course.academic_level) patch.academic_level = level
    if (formData.archetype && formData.archetype !== course.archetype) patch.archetype = formData.archetype
    if (Object.keys(patch).length === 0) return

    const API_BASE_URL = window.API_BASE_URL || 'http://localhost:8000'
    try {
      const res = await fetch(`${API_BASE_URL}/api/courses/${encodeURIComponent(course.id)}`, {
        method: 'PATCH', headers: await getHeaders(), body: JSON.stringify(patch),
      })
      if (res.ok) Object.assign(course, await res.json())
    } catch (err) {
      console.warn('[Courses] could not save defaults:', err)   // 只是默认值，不打扰用户
    }
  }, 800)
}

// ─────────────────────────────────────────────────────────────────────────────
// Notification banner
// ─────────────────────────────────────────────────────────────────────────────

let noticeTimerId = null

function showNotice(message, type = 'error', autoHideMs = 6000) {
  if (!message) return
  let notice = document.getElementById('runtime-notice')
  if (!notice) {
    notice = document.createElement('div')
    notice.id = 'runtime-notice'
    document.body.appendChild(notice)
  }

  const styleMap = {
    error:   { background: '#fee2e2', border: '#fecaca', color: '#991b1b' },
    warning: { background: '#fff7ed', border: '#fed7aa', color: '#9a3412' },
    info:    { background: '#f3e8ff', border: '#d8b4fe', color: '#6b21a8' },
    success: { background: '#dcfce7', border: '#86efac', color: '#166534' },
  }
  const style = styleMap[type] || styleMap.error
  Object.assign(notice.style, {
    position: 'fixed', top: '10px', left: '10px', right: '10px',
    padding: '8px 10px', borderRadius: '8px', fontSize: '12px', lineHeight: '1.4',
    zIndex: '9999', boxShadow: '0 2px 8px rgba(0,0,0,0.15)',
    backgroundColor: style.background, border: `1px solid ${style.border}`,
    color: style.color, display: 'block',
  })
  notice.textContent = message

  if (noticeTimerId) clearTimeout(noticeTimerId)
  if (autoHideMs > 0) {
    noticeTimerId = setTimeout(() => {
      const n = document.getElementById('runtime-notice')
      if (n) n.style.display = 'none'
    }, autoHideMs)
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Confirm dialog
// ─────────────────────────────────────────────────────────────────────────────

function showConfirmDialog(title, message, confirmText = 'Confirm', cancelText = 'Cancel') {
  return new Promise((resolve) => {
    const existing = document.getElementById('runtime-confirm-overlay')
    if (existing) existing.remove()

    const overlay = document.createElement('div')
    overlay.id = 'runtime-confirm-overlay'
    Object.assign(overlay.style, {
      position: 'fixed', inset: '0', background: 'rgba(15,23,42,0.45)',
      zIndex: '10000', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '12px',
    })

    const dialog = document.createElement('div')
    Object.assign(dialog.style, {
      width: '100%', maxWidth: '360px', background: '#fff', border: '1px solid #e5e7eb',
      borderRadius: '10px', boxShadow: '0 10px 30px rgba(0,0,0,0.2)', padding: '14px',
    })

    const titleEl = document.createElement('div')
    Object.assign(titleEl.style, { fontSize: '14px', fontWeight: '700', color: '#0f172a', marginBottom: '8px' })
    titleEl.textContent = title

    const messageEl = document.createElement('div')
    Object.assign(messageEl.style, { fontSize: '12px', lineHeight: '1.5', color: '#334155', marginBottom: '12px' })
    messageEl.textContent = message

    const actions = document.createElement('div')
    Object.assign(actions.style, { display: 'flex', justifyContent: 'flex-end', gap: '8px' })

    function makeBtn(text, bg, color, border = 'none') {
      const btn = document.createElement('button')
      btn.textContent = text
      Object.assign(btn.style, {
        border, background: bg, color, borderRadius: '8px',
        padding: '6px 10px', fontSize: '12px', fontWeight: '600', cursor: 'pointer',
      })
      return btn
    }

    const cancelBtn = makeBtn(cancelText, '#fff', '#334155', '1px solid #cbd5e1')
    const confirmBtn = makeBtn(confirmText, '#ef4444', '#fff')

    let resolved = false
    const cleanup = (result) => {
      if (resolved) return
      resolved = true
      document.removeEventListener('keydown', onKeyDown)
      overlay.remove()
      resolve(result)
    }
    const onKeyDown = (e) => {
      if (e.key === 'Escape') cleanup(false)
      if (e.key === 'Enter') cleanup(true)
    }
    document.addEventListener('keydown', onKeyDown)
    cancelBtn.addEventListener('click', () => cleanup(false))
    confirmBtn.addEventListener('click', () => cleanup(true))
    overlay.addEventListener('click', (e) => { if (e.target === overlay) cleanup(false) })

    actions.append(cancelBtn, confirmBtn)
    dialog.append(titleEl, messageEl, actions)
    overlay.appendChild(dialog)
    document.body.appendChild(overlay)
    confirmBtn.focus()
  })
}

// ─────────────────────────────────────────────────────────────────────────────
// Ingest helper
// ─────────────────────────────────────────────────────────────────────────────

async function parseErrorMessage(response, fallbackMessage) {
  const fallback = `${fallbackMessage} (HTTP ${response.status})`
  const errorData = await response.json().catch(() => null)
  if (!errorData) return fallback
  const detail = errorData.detail
  if (typeof detail === 'string' && detail.trim()) return detail
  if (detail?.message) return detail.message
  if (errorData.message) return errorData.message
  return fallback
}

async function ensureOk(response, fallbackMessage) {
  if (response.ok) return
  if (response.status === 401) throw new NotSignedInError()
  throw new Error(await parseErrorMessage(response, fallbackMessage))
}

function handleIngestResponse(data, button, idleLabel) {
  const accepted = Number(data.chunks_count || 0)
  chunkCount += accepted
  userChunkTotal += accepted
  persistLastIngestInfo(data.ingest_batch_id, data.ingest_at)
  updateChunkCounter()
  persistChunkCount()
  autoCollapseHeaderIfNeeded()
  updateLaunchButton()   // 有 chunks 后才允许打开编辑器

  if (data.truncated) {
    const kept = data.chunks_count
    const orig = data.original_chunks_count
    showNotice(
      `Input was too large: ${orig} chunks estimated, only ${kept} saved. ` +
      'Consider uploading as PDF or splitting into smaller batches.',
      'warning', 8000
    )
    setIngestButtonState(button, 'success', `⚠️ ${kept}/${orig} saved`)
  } else {
    setIngestButtonState(button, 'success', '✅ Saved!')
  }
  setTimeout(() => setIngestButtonState(button, 'idle', idleLabel), 2500)
}

function setIngestButtonState(button, state, label) {
  if (!button) return
  if (label) button.textContent = label
  button.disabled = (state === 'loading' || state === 'success')
}

function updateChunkCounter() {
  const el = document.getElementById('chunkCounter')
  if (el) el.textContent = `📚 ${chunkCount} Chunks`
}

function persistChunkCount() {
  chrome.storage.local.set({ chunk_count: chunkCount }).catch(console.error)
}

function persistLastIngestInfo(ingestBatchId, ingestAt) {
  if (!ingestBatchId) return
  lastIngestBatchId = ingestBatchId
  lastIngestAt = ingestAt || null
  chrome.storage.local.set({
    last_ingest_batch_id: lastIngestBatchId,
    last_ingest_at: lastIngestAt,
  }).catch(console.error)
}

// ─────────────────────────────────────────────────────────────────────────────
// Launch button state（仅在有 chunks 时可用）
// ─────────────────────────────────────────────────────────────────────────────

function updateLaunchButton() {
  const btn = document.getElementById('btnNextToOutline')
  if (!btn) return
  btn.disabled = chunkCount === 0
}

// ─────────────────────────────────────────────────────────────────────────────
// Header accordion
// ─────────────────────────────────────────────────────────────────────────────

let headerCollapsed = false
// 用户手动展开过基本信息栏：之后的自动折叠（同步 chunk 数、ingest 后）都不再生效，
// 直到用户手动 Collapse、切换课程或清空知识库
let headerPinnedOpen = false

function collectFormData() {
  const course = selectedCourse()
  const courseId = course?.id || null
  const courseName = course?.name || ''
  const educationLevel = document.querySelector('input[name="educationLevel"]:checked')?.value || 'Undergraduate'
  const examType = document.querySelector('input[name="examType"]:checked')?.value || 'Final'
  const pageLimit = document.querySelector('input[name="pageLimit"]:checked')?.value || '1 page'
  const archetype = document.getElementById('archetypeSelect')?.value || 'general'
  return { courseId, courseName, educationLevel, examType, pageLimit, archetype }
}

/** 带上当前课程的 query string（没有课程时为空：后端按默认课程 / 全部数据处理） */
function courseQuery() {
  return selectedCourseId ? `?course_id=${encodeURIComponent(selectedCourseId)}` : ''
}

function buildHeaderSummary() {
  const el = document.getElementById('headerSummaryMain')
  if (!el) return
  const { courseName, examType, pageLimit } = collectFormData()
  const title = courseName || 'No course selected'
  el.textContent = `${title} · ${examType} · ${pageLimit}`
}

function setHeaderCollapsed(collapsed) {
  headerCollapsed = collapsed
  const accordion = document.getElementById('headerAccordion')
  const details = document.getElementById('headerDetails')
  const summary = document.getElementById('headerSummary')
  const toggleBtn = document.getElementById('toggleHeaderBtn')
  if (!accordion || !details || !summary) return

  accordion.classList.toggle('collapsed', collapsed)
  details.classList.toggle('collapsed', collapsed)
  summary.style.display = collapsed ? 'flex' : 'none'
  if (toggleBtn) toggleBtn.textContent = collapsed ? 'Expand' : 'Collapse'
  buildHeaderSummary()
}

/** 程序触发的折叠 / 展开：用户手动展开过时不自动折叠 */
function autoSetHeaderCollapsed(collapsed) {
  if (collapsed && headerPinnedOpen) return
  setHeaderCollapsed(collapsed)
}

function autoCollapseHeaderIfNeeded() {
  if (chunkCount > 0 && !headerCollapsed) autoSetHeaderCollapsed(true)
}

// ─────────────────────────────────────────────────────────────────────────────
// Enum mappers（frontend label → backend enum value）
// ─────────────────────────────────────────────────────────────────────────────

const LEVEL_MAP = {
  'Undergraduate': 'undergraduate',
  'Graduate':      'graduate',
  'High School':   'high_school',
}
const EXAM_MAP = { 'Quiz': 'quiz', 'Midterm': 'midterm', 'Final': 'final' }
const PAGE_MAP = {
  '1 side':    '1_side',
  '1 page':    '1_page',
  '2 pages':   '2_pages',
  'Unlimited': 'unlimited',
}

// ─────────────────────────────────────────────────────────────────────────────
// Chunk count sync from server
// ─────────────────────────────────────────────────────────────────────────────

async function syncChunkCountFromServer() {
  const API_BASE_URL = window.API_BASE_URL || 'http://localhost:8000'
  try {
    const headers = await getHeaders()
    const url = `${API_BASE_URL}/api/rag/chunks/count`
    // 当前课程的数量（显示 / 能否打开编辑器）+ 用户总数（配额提示）
    const [res, totalRes] = await Promise.all([
      fetch(`${url}${courseQuery()}`, { method: 'GET', headers }),
      fetch(url, { method: 'GET', headers }),
    ])
    if (totalRes.ok) {
      const total = await totalRes.json()
      if (typeof total.chunks_count === 'number') userChunkTotal = total.chunks_count
    }
    if (res.status === 401) {
      clearSignedOutState()
    } else if (res.status === 404 && selectedCourseId) {
      // 课程已在 webapp 删除 → 重新加载课程列表（会改选最近使用的课程）
      selectedCourseId = null
      await loadCourses()
      if (selectedCourseId) await syncChunkCountFromServer()
    } else if (res.ok) {
      const data = await res.json()
      if (data.status === 'success' && typeof data.chunks_count === 'number') {
        chunkCount = data.chunks_count
        updateChunkCounter()
        persistChunkCount()
        autoSetHeaderCollapsed(chunkCount > 0)
        updateLaunchButton()
      }
    } else {
      showNotice('Could not sync chunk count — showing local cache.', 'info', 4000)
    }
  } catch (err) {
    if (err instanceof NotSignedInError) { clearSignedOutState(); return }
    showNotice('Backend unreachable — showing local cache.', 'info', 4000)
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Page navigation (form ↔ outline)
// ─────────────────────────────────────────────────────────────────────────────

function showFormPage() {
  document.getElementById('view-form').style.display = ''
  document.getElementById('view-outline').style.display = 'none'
  if (outlineAbort) { outlineAbort.abort(); outlineAbort = null }
}

function showOutlinePage() {
  document.getElementById('view-form').style.display = 'none'
  document.getElementById('view-outline').style.display = 'flex'
}

// ─────────────────────────────────────────────────────────────────────────────
// Outline state helpers
// ─────────────────────────────────────────────────────────────────────────────

function showOutlineLoading() {
  document.getElementById('outlineLoading').style.display = 'flex'
  document.getElementById('outlineContent').style.display = 'none'
  document.getElementById('outlineError').style.display = 'none'
  document.getElementById('btnOpenEditorFromOutline').disabled = true
}

function showOutlineContent() {
  document.getElementById('outlineLoading').style.display = 'none'
  document.getElementById('outlineContent').style.display = 'block'
  document.getElementById('outlineError').style.display = 'none'
  renderTopicList()
  document.getElementById('btnOpenEditorFromOutline').disabled =
    outlineTopics.filter(t => t.checked).length === 0
}

function showOutlineError(msg) {
  document.getElementById('outlineLoading').style.display = 'none'
  document.getElementById('outlineContent').style.display = 'none'
  document.getElementById('outlineError').style.display = 'block'
  document.getElementById('outlineErrorMsg').textContent = msg || 'Failed to generate outline.'
}

// ─────────────────────────────────────────────────────────────────────────────
// Topic list rendering & editing
// ─────────────────────────────────────────────────────────────────────────────

function renderTopicList() {
  const list = document.getElementById('topicList')
  if (!list) return
  list.innerHTML = ''

  outlineTopics.forEach((topic, idx) => {
    const row = document.createElement('div')
    row.className = 'topic-row'

    const checkbox = document.createElement('input')
    checkbox.type = 'checkbox'
    checkbox.className = 'topic-check'
    checkbox.checked = topic.checked
    checkbox.addEventListener('change', () => {
      outlineTopics[idx].checked = checkbox.checked
      document.getElementById('btnOpenEditorFromOutline').disabled =
        outlineTopics.filter(t => t.checked).length === 0
    })

    const titleSpan = document.createElement('span')
    titleSpan.className = 'topic-title-text'
    titleSpan.textContent = topic.title
    titleSpan.title = 'Click to edit'
    titleSpan.addEventListener('click', () => startEditTopic(idx, row, titleSpan))

    const deleteBtn = document.createElement('button')
    deleteBtn.className = 'topic-action-btn'
    deleteBtn.textContent = '✕'
    deleteBtn.title = 'Remove topic'
    deleteBtn.addEventListener('click', () => {
      outlineTopics.splice(idx, 1)
      renderTopicList()
      document.getElementById('btnOpenEditorFromOutline').disabled =
        outlineTopics.filter(t => t.checked).length === 0
    })

    row.append(checkbox, titleSpan, deleteBtn)
    list.appendChild(row)
  })
}

function startEditTopic(idx, row, titleSpan) {
  row.classList.add('editing')
  const input = document.createElement('input')
  input.type = 'text'
  input.className = 'topic-edit-input'
  input.value = outlineTopics[idx].title

  const saveEdit = () => {
    const val = input.value.trim()
    if (val) outlineTopics[idx].title = val
    renderTopicList()
  }
  input.addEventListener('blur', saveEdit)
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); input.blur() }
    if (e.key === 'Escape') { renderTopicList() }
  })

  titleSpan.replaceWith(input)
  input.focus(); input.select()
}

function handleAddTopic() {
  const input = document.getElementById('addTopicInput')
  if (!input) return
  const title = input.value.trim()
  if (!title) return
  outlineTopics.push({ title, checked: true })
  input.value = ''
  renderTopicList()
  document.getElementById('btnOpenEditorFromOutline').disabled = false
}

// ─────────────────────────────────────────────────────────────────────────────
// ★ handleNextToOutline — form page "Review Topics →" button
// Shows outline page → POST /api/outline (returns topics directly) → renders list
// ─────────────────────────────────────────────────────────────────────────────

async function handleNextToOutline() {
  if (chunkCount === 0) {
    showNotice('Please add content to the knowledge base first (Scan / Paste / PDF).', 'warning', 5000)
    return
  }

  const API_BASE_URL = window.API_BASE_URL || 'http://localhost:8000'
  const formData = collectFormData()

  showOutlinePage()
  showOutlineLoading()
  outlineTopics = []

  if (outlineAbort) outlineAbort.abort()
  const controller = new AbortController()
  outlineAbort = controller

  try {
    const headers = await getHeaders()
    const body = {
      academic_level: LEVEL_MAP[formData.educationLevel] || 'undergraduate',
      page_limit:     PAGE_MAP[formData.pageLimit]       || '1_page',
      archetype:      formData.archetype,
    }
    if (formData.courseId)   body.course_id    = formData.courseId
    if (formData.courseName) body.user_context = formData.courseName
    if (formData.examType)   body.exam_type    = EXAM_MAP[formData.examType] || undefined

    const res = await fetch(`${API_BASE_URL}/api/outline`, {
      method: 'POST', headers, body: JSON.stringify(body), signal: controller.signal,
    })
    await ensureOk(res, 'Outline request failed')
    const outline = await res.json()   // OutlineResponse: { topics: [{title, relevance_score}], degraded_reason? }
    outlineTopics = (outline.topics || []).map(t => ({ title: t.title, checked: true }))
    showOutlineContent()
  } catch (err) {
    if (err.name === 'AbortError') return   // user went back to the form page
    if (err instanceof NotSignedInError) { showFormPage(); handleNotSignedIn(); return }
    showOutlineError(err.message || 'Outline generation failed.')
  } finally {
    if (outlineAbort === controller) outlineAbort = null
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// ★ handleOpenEditorFromOutline — outline page "Open Editor →" button
// Collects checked topics → builds URL → chrome.tabs.create
// ─────────────────────────────────────────────────────────────────────────────

async function handleOpenEditorFromOutline() {
  const checkedTopics = outlineTopics.filter(t => t.checked).map(t => t.title)
  if (checkedTopics.length === 0) {
    showNotice('Please select at least one topic.', 'warning', 3000)
    return
  }

  const WEBAPP_URL = window.WEBAPP_URL || 'http://localhost:3000'
  const formData = collectFormData()

  // 身份完全来自 webapp 的 Clerk session，URL 里不再带 userId
  const params = new URLSearchParams()
  params.set('level',    LEVEL_MAP[formData.educationLevel] || 'undergraduate')
  params.set('pageLimit', PAGE_MAP[formData.pageLimit]       || '1_page')
  params.set('archetype', formData.archetype)
  params.set('topics',    JSON.stringify(checkedTopics))
  if (formData.courseId)   params.set('courseId', formData.courseId)
  if (formData.courseName) params.set('context', formData.courseName)
  if (formData.examType)   params.set('examType', EXAM_MAP[formData.examType] || '')

  const editorUrl = `${WEBAPP_URL}/editor?${params.toString()}`
  console.log('[Outline → Launch] Opening webapp:', editorUrl)

  const btn = document.getElementById('btnOpenEditorFromOutline')
  if (btn) { btn.textContent = 'Opened! ✓'; btn.classList.add('launched'); btn.disabled = true }

  chrome.tabs.create({ url: editorUrl })

  setTimeout(() => {
    if (btn) {
      btn.textContent = 'Open Editor →'
      btn.classList.remove('launched')
      btn.disabled = checkedTopics.length === 0
    }
  }, 3000)
}

// ─────────────────────────────────────────────────────────────────────────────
// Knowledge base clear
// ─────────────────────────────────────────────────────────────────────────────

async function handleResetKnowledgeBase() {
  const btn = document.getElementById('btnReset')
  if (!btn) return
  const API_BASE_URL = window.API_BASE_URL || 'http://localhost:8000'

  const courseName = selectedCourse()?.name
  const confirmed = await showConfirmDialog(
    courseName ? `Clear the knowledge base of "${courseName}"?` : 'Clear knowledge base?',
    'This permanently deletes the content ingested into this course. ' +
    'Saved cheat sheets are kept. This cannot be undone.',
    'Clear', 'Cancel'
  )
  if (!confirmed) return

  btn.disabled = true
  try {
    const headers = await getHeaders()
    // DELETE /api/rag/chunks?course_id= — 只删当前用户在该课程下的向量数据
    const res = await fetch(`${API_BASE_URL}/api/rag/chunks${courseQuery()}`, { method: 'DELETE', headers })
    await ensureOk(res, 'Failed to clear')

    userChunkTotal = Math.max(0, userChunkTotal - chunkCount)
    chunkCount = 0
    lastIngestBatchId = null
    lastIngestAt = null
    updateChunkCounter()
    persistChunkCount()
    chrome.storage.local.remove(['last_ingest_batch_id', 'last_ingest_at'])
    headerPinnedOpen = false
    setHeaderCollapsed(false)
    updateLaunchButton()
    showNotice('Knowledge base cleared!', 'success', 2200)
  } catch (err) {
    if (err instanceof NotSignedInError) { handleNotSignedIn(); return }
    showNotice(`Clear failed: ${err.message || err}`, 'error', 7000)
  } finally {
    btn.disabled = false
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// getCurrentTab / scrapePageContent（content.js 通信）
// ─────────────────────────────────────────────────────────────────────────────

async function getCurrentTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  return tab
}

async function scrapePageContent() {
  const tab = await getCurrentTab()
  const url = tab?.url || ''
  if (url.startsWith('chrome://') || url.startsWith('chrome-extension://') || url.startsWith('about:')) {
    throw new Error('Cannot scan browser internal pages. Please navigate to a regular webpage.')
  }
  try {
    const response = await chrome.tabs.sendMessage(tab.id, { action: 'scrape' })
    if (response?.success && response.text && response.title) {
      return { text: response.text, title: response.title, url: tab.url, warnings: response.warnings || [] }
    }
    throw new Error(response?.error || 'Failed to get page content')
  } catch (err) {
    const msg = String(err.message || err)
    if (msg.includes('Receiving end does not exist') || msg.includes('Could not establish connection')) {
      throw new Error('Content script not loaded. Please refresh the page (F5) and try again.')
    }
    throw err
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Ingest handlers
// ─────────────────────────────────────────────────────────────────────────────

async function handleScanPage() {
  const btn = document.getElementById('btnScanPage')
  if (!btn) return
  const API_BASE_URL = window.API_BASE_URL || 'http://localhost:8000'

  setIngestButtonState(btn, 'loading', 'Scanning…')
  try {
    const { text, title, url, warnings } = await scrapePageContent()
    if (!text?.trim()) throw new Error('Page content is empty, cannot save')

    const estChunks = estimateChunks(text.length)
    if (estChunks > MAX_CHUNKS_PER_INGEST) {
      showNotice(
        `Page is very large (~${estChunks} chunks). Only the first ${MAX_CHUNKS_PER_INGEST} will be saved.`,
        'info', 8000
      )
    }
    if (userChunkTotal + estChunks > MAX_CHUNKS_PER_USER) {
      showNotice(`Knowledge base is near capacity (${userChunkTotal}/${MAX_CHUNKS_PER_USER} across all courses).`, 'info', 6000)
    }

    const headers = await getHeaders()
    const res = await fetch(`${API_BASE_URL}/api/rag/ingest`, {
      method: 'POST', headers,
      body: JSON.stringify({ text, source: title || url, course_id: selectedCourseId || undefined }),
    })
    await ensureOk(res, 'Save failed')
    const data = await res.json()
    handleIngestResponse(data, btn, 'Scan & Add to KB')
    // 抓取质量自检（content.js qualityWarnings）：内容已入库，提示用户核对；截断提示优先显示
    if (warnings.length && !data.truncated) {
      showNotice(`Saved, but please check: ${warnings.join(' ')}`, 'warning', 12000)
    }
  } catch (err) {
    setIngestButtonState(btn, 'idle', 'Scan & Add to KB')
    if (err instanceof NotSignedInError) { handleNotSignedIn(); return }
    showNotice(`Scan failed: ${err.message || err}`, 'error', 7000)
  }
}

async function handleSaveText() {
  const btn = document.getElementById('btnSaveText')
  const textInput = document.getElementById('pasteTextInput')
  if (!btn || !textInput) return
  const API_BASE_URL = window.API_BASE_URL || 'http://localhost:8000'

  const text = textInput.value.trim()
  if (!text) { showNotice('Please enter some text.', 'warning', 3000); return }

  setIngestButtonState(btn, 'loading', 'Saving…')
  try {
    const estChunks = estimateChunks(text.length)
    if (estChunks > MAX_CHUNKS_PER_INGEST) {
      showNotice(`Text is very large (~${estChunks} chunks). Only the first ${MAX_CHUNKS_PER_INGEST} will be saved.`, 'info', 8000)
    }
    if (userChunkTotal + estChunks > MAX_CHUNKS_PER_USER) {
      showNotice(`Knowledge base is near capacity (${userChunkTotal}/${MAX_CHUNKS_PER_USER} across all courses).`, 'info', 6000)
    }

    const headers = await getHeaders()
    const res = await fetch(`${API_BASE_URL}/api/rag/ingest`, {
      method: 'POST', headers,
      body: JSON.stringify({ text, source: 'User Paste', course_id: selectedCourseId || undefined }),
    })
    await ensureOk(res, 'Save failed')
    handleIngestResponse(await res.json(), btn, 'Save & Add to KB')
    textInput.value = ''
  } catch (err) {
    setIngestButtonState(btn, 'idle', 'Save & Add to KB')
    if (err instanceof NotSignedInError) { handleNotSignedIn(); return }
    showNotice(`Save failed: ${err.message || err}`, 'error', 7000)
  }
}

async function handleUploadPdf() {
  const btn = document.getElementById('btnUploadPdf')
  const fileInput = document.getElementById('pdfFileInput')
  if (!btn || !fileInput) return
  const API_BASE_URL = window.API_BASE_URL || 'http://localhost:8000'

  const file = fileInput.files[0]
  if (!file) { showNotice('Please select a PDF file.', 'warning', 3000); return }
  if (!file.name.toLowerCase().endsWith('.pdf')) { showNotice('Only PDF format is supported.', 'warning', 3000); return }

  setIngestButtonState(btn, 'loading', 'Uploading…')
  try {
    if (userChunkTotal >= MAX_CHUNKS_PER_USER) {
      showNotice(`Knowledge base is full (${userChunkTotal}/${MAX_CHUNKS_PER_USER} across all courses). Clear some data first.`, 'info', 6000)
    }
    const headers = await getHeadersForFile()
    const formData = new FormData()
    formData.append('file', file)
    if (selectedCourseId) formData.append('course_id', selectedCourseId)
    const res = await fetch(`${API_BASE_URL}/api/rag/ingest/file`, { method: 'POST', headers, body: formData })
    await ensureOk(res, 'Upload failed')
    handleIngestResponse(await res.json(), btn, 'Upload PDF & Add to KB')
    fileInput.value = ''
  } catch (err) {
    setIngestButtonState(btn, 'idle', 'Upload PDF & Add to KB')
    if (err instanceof NotSignedInError) { handleNotSignedIn(); return }
    showNotice(`Upload failed: ${err.message || err}`, 'error', 7000)
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Tab switching
// ─────────────────────────────────────────────────────────────────────────────

function initTabs() {
  const tabs = document.querySelectorAll('.tab')
  const tabContents = document.querySelectorAll('.tab-content')
  tabs.forEach(tab => {
    tab.addEventListener('click', () => {
      tabs.forEach(t => t.classList.remove('active'))
      tab.classList.add('active')
      tabContents.forEach(c => {
        c.classList.remove('active')
        if (c.id === `tab-${tab.dataset.tab}`) c.classList.add('active')
      })
    })
  })
}

// ─────────────────────────────────────────────────────────────────────────────
// Initialization
// ─────────────────────────────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', () => {
  // Tabs
  initTabs()

  // Event bindings
  document.getElementById('btnScanPage')?.addEventListener('click', handleScanPage)
  document.getElementById('btnSaveText')?.addEventListener('click', handleSaveText)
  document.getElementById('btnUploadPdf')?.addEventListener('click', handleUploadPdf)
  document.getElementById('btnReset')?.addEventListener('click', handleResetKnowledgeBase)
  document.getElementById('btnNextToOutline')?.addEventListener('click', handleNextToOutline)

  // Outline page
  document.getElementById('btnBackToForm')?.addEventListener('click', showFormPage)
  document.getElementById('btnAddTopic')?.addEventListener('click', handleAddTopic)
  document.getElementById('addTopicInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); handleAddTopic() }
  })
  document.getElementById('btnOpenEditorFromOutline')?.addEventListener('click', handleOpenEditorFromOutline)
  document.getElementById('btnOutlineRetry')?.addEventListener('click', handleNextToOutline)

  // Header accordion
  document.getElementById('headerSummary')?.addEventListener('click', () => {
    headerPinnedOpen = true
    setHeaderCollapsed(false)
    document.getElementById('courseSelect')?.focus()
  })
  document.getElementById('toggleHeaderBtn')?.addEventListener('click', () => {
    setHeaderCollapsed(!headerCollapsed)
    headerPinnedOpen = !headerCollapsed
  })

  // Courses
  document.getElementById('courseSelect')?.addEventListener('change', handleCourseSelectChange)
  document.getElementById('btnCreateCourse')?.addEventListener('click', handleCreateCourse)
  document.getElementById('btnCancelCourse')?.addEventListener('click', () => showNewCourseForm(false))
  document.getElementById('newCourseName')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); handleCreateCourse() }
    if (e.key === 'Escape') showNewCourseForm(false)
  })
  document.querySelectorAll('input[name="educationLevel"]').forEach(el => {
    el.addEventListener('change', saveCourseDefaultsSoon)
  })
  document.getElementById('archetypeSelect')?.addEventListener('change', saveCourseDefaultsSoon)

  // Live summary update
  document.querySelectorAll('input[name="examType"], input[name="pageLimit"]').forEach(el => {
    el.addEventListener('change', buildHeaderSummary)
  })

  // Auth bar：side panel 重新可见时，或 service worker 发现 webapp 登录 / 登出时（auth:changed），
  // 重新查询登录态
  document.getElementById('btnSignIn')?.addEventListener('click', openSignIn)
  document.getElementById('btnSignOut')?.addEventListener('click', openSignOut)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refreshAuthState()
  })
  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === 'auth:changed') refreshAuthState()
  })

  // Restore state from local storage, then check auth (link-anon + sync from server)
  chrome.storage.local.get(
    ['chunk_count', 'last_ingest_batch_id', 'last_ingest_at', 'selected_course_id'],
    async (result) => {
      if (typeof result?.chunk_count === 'number') {
        chunkCount = result.chunk_count
        updateChunkCounter()
      }
      selectedCourseId = result?.selected_course_id || null
      lastIngestBatchId = result?.last_ingest_batch_id || null
      lastIngestAt = result?.last_ingest_at || null

      await refreshAuthState()
    }
  )

  buildHeaderSummary()
  updateLaunchButton()

  // Form persistence (optional module)
  if (typeof formPersistence !== 'undefined' && formPersistence.init) {
    formPersistence.init().catch(err => {
      showNotice(`Form init failed: ${err.message || err}`, 'error', 7000)
    })
  }
})
