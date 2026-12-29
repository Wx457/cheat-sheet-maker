/**
 * content.js — 页面内容抓取（双保险策略）
 *
 * 策略 A：平台感知选择器配置表
 *   - 为已知 AI 聊天平台维护语义优先的选择器（data 属性 > ARIA > class）
 *   - 新平台只需在 PLATFORM_CONFIGS 中加一行
 *
 * 策略 B：TreeWalker API — 完全选择器无关的通用 fallback
 *   - 遍历所有可见文本节点，跳过 nav/header/footer/script 等噪音区域
 *   - 任何网页都能工作，零维护成本
 *
 * 执行流程：
 *   0. 平台有对话接口（目前只有 ChatGPT，fetchConversation）时先用接口一次读完整段，失败再往下走
 *   1. 匹配当前 hostname → 取 scrollSelector 和 contentSelectors
 *   1b. 反复滚到顶，直到不再加载更早的消息（loadEarlierHistory；长对话的早期消息滚到顶才加载）
 *   2. 从顶部逐步滚到底，每一步都按 contentSelectors 收集并去重累积（策略 A；
 *      虚拟列表会卸载视口外的消息，只在滚到底后收集会丢掉前面的内容）
 *   3. 若策略 A 无结果 → TreeWalker 全文提取（策略 B）
 *   4. 若 B 也无结果 → document.body.innerText 兜底
 *
 * 注入方式：manifest 的 content_scripts 在页面加载时注入；插件安装 / 更新前就打开的标签页没有它，
 * 侧栏扫描时用 chrome.scripting 当场注入（popup.js scrapePageContent）。整个文件包在一个函数里，
 * 同一页面再次注入时不会因顶层 const 重复声明而报错。
 */

;(() => {
'use strict'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// ─────────────────────────────────────────────────────────────────────────────
// 策略 A：平台配置表
// contentSelectors 按优先级降序排列：语义属性 > 测试属性 > CSS class
// ─────────────────────────────────────────────────────────────────────────────

const PLATFORM_CONFIGS = [
  {
    // ChatGPT（现域名 chatgpt.com，旧域名 chat.openai.com 会跳转过去）
    // scrollSelectors: 有序数组，逐一尝试直到找到可滚动元素
    // 新 UI(2025): data-app-shell-* 属性替代了旧的 [data-scroll-root]
    hostMatch: ['chatgpt.com', 'chat.openai.com'],
    // 先用网页自己的对话接口一次读完整段（fetchChatGPTConversation，REPO.md §21）；失败才滚动扫描
    fetchConversation: () => fetchChatGPTConversation(),
    scrollSelectors: [
      '[data-app-shell-focus-area="main"]',          // 新 UI 焦点区（最内、最可能滚动）
      '[data-app-shell-main-content-layout]',        // 新 UI 内容视口
      '[data-app-shell-thread-edge-divider]',        // 新 UI 会话帧
      '[data-app-shell-main-surface="browser"]',     // 新 UI 主体
      '[data-scroll-root]',                          // 旧 UI 兜底（保留兼容）
    ],
    contentSelectors: [
      // ── 最稳定：语义数据属性 ──────────────────────────────
      '[data-message-author-role="assistant"]',      // 消息角色属性（新旧 UI 均有）
      'article[data-testid]',                        // 对话 turn（article 语义元素）
      '[data-testid*="conversation-turn"]',          // 测试属性（次稳定）
      // ── 次稳定：class 包含语义词（class 名哈希变但词根不变）
      '[class*="markdown"]',
      '[class*="Markdown"]',
      '[class*="prose"]',
      // ── 兜底 ─────────────────────────────────────────────
      '.markdown', '.prose',
    ],
    wrapLabel: 'ChatGPT Message',
  },
  {
    // Claude (claude.ai)
    hostMatch: 'claude.ai',
    scrollSelectors: ['[data-is-streaming]', 'main', '[role="main"]'],
    contentSelectors: [
      '.prose',
      '[class*="prose"]',
      '[class*="message-content"]',
      '[class*="markdown"]',
    ],
    wrapLabel: 'Claude Message',
  },
  {
    // Gemini (gemini.google.com)
    hostMatch: 'gemini.google.com',
    scrollSelectors: ['[role="main"]', 'main'],
    contentSelectors: [
      'message-content',      // Web Component 元素名
      'model-response',
      '[class*="response"]',
      '[class*="markdown"]',
      '.markdown',
    ],
    wrapLabel: 'Gemini Response',
  },
  {
    // Perplexity
    hostMatch: 'perplexity.ai',
    scrollSelectors: ['[role="main"]', 'main'],
    contentSelectors: [
      '[class*="prose"]',
      '[class*="answer"]',
      '[class*="markdown"]',
    ],
    wrapLabel: 'Perplexity Answer',
  },
  {
    // 通用 fallback（匹配任意 hostname）
    hostMatch: null,
    scrollSelectors: ['[role="main"]', 'main', 'article'],
    contentSelectors: [
      'article',
      'main',
      '[role="main"]',
      '[role="log"]',         // chat log ARIA role
      '[role="article"]',
      '#main-content', '#content', '.content',
      '.post-body', '.post-content', '.entry-content',
    ],
    wrapLabel: 'Content Block',
  },
]

// ─────────────────────────────────────────────────────────────────────────────
// 获取当前 hostname 对应的平台配置
// ─────────────────────────────────────────────────────────────────────────────

function getPlatformConfig() {
  const hostname = window.location.hostname
  for (const cfg of PLATFORM_CONFIGS) {
    if (!cfg.hostMatch) continue
    const hosts = Array.isArray(cfg.hostMatch) ? cfg.hostMatch : [cfg.hostMatch]
    if (hosts.some((h) => hostname.includes(h))) return cfg
  }
  // 通用 fallback（hostMatch === null）
  return PLATFORM_CONFIGS[PLATFORM_CONFIGS.length - 1]
}

// ─────────────────────────────────────────────────────────────────────────────
// 策略 A：按配置表的 contentSelectors 收集元素文本
// 按 selectors 优先级尝试，第一个有结果的胜出，之后锁定该 selector。
//
// 边滚边收：ChatGPT 等页面把视口外的消息从 DOM 卸载（虚拟列表），滚到底再收集
// 只能拿到最后几屏。所以每滚一步收一次，按首次出现的顺序去重累积。
// ─────────────────────────────────────────────────────────────────────────────

function createCollector(selectors, wrapLabel) {
  const seen = new Set()
  const texts = []
  let lockedSelector = null

  function collectOnce() {
    const candidates = lockedSelector ? [lockedSelector] : selectors
    for (const selector of candidates) {
      let elements
      try {
        elements = document.querySelectorAll(selector)
      } catch {
        // 无效选择器（如 Web Component 名），跳过
        continue
      }
      let matched = false
      elements.forEach((el) => {
        const text = el.innerText?.trim() ?? ''
        if (text.length <= 20) return
        matched = true
        if (!seen.has(text)) {
          seen.add(text)
          texts.push(text)
        }
      })
      if (matched) {
        if (!lockedSelector) {
          lockedSelector = selector
          console.log(`[content.js] Strategy A matched: "${selector}"`)
        }
        return
      }
    }
  }

  function result() {
    if (texts.length === 0) return null  // 所有 selector 均无结果
    console.log(`[content.js] Strategy A collected ${texts.length} blocks`)
    return texts.map((t, i) => `=== ${wrapLabel} ${i + 1} ===\n\n${t}`).join('\n\n')
  }

  return { collectOnce, result, blockCount: () => texts.length }
}

// ─────────────────────────────────────────────────────────────────────────────
// 抓取质量自检：站点改版时选择器不会报错，只会悄悄抓少（REPO.md §10），
// 所以用与平台无关的信号判断「可能没抓全」，交给插件提示用户
// ─────────────────────────────────────────────────────────────────────────────

const MIN_CHARS_PER_SCREEN = 300   // 长对话每屏正文远多于此；明显偏少说明没抓全

function qualityWarnings({ config, strategy, chars, screens, historyCapped }) {
  const warnings = []
  if (historyCapped) {
    warnings.push(
      'This conversation is very long and was still loading earlier messages when the scan time limit was ' +
      'reached, so the earliest part may be missing.'
    )
  }
  const knownPlatform = Boolean(config.hostMatch)
  if (knownPlatform && strategy !== 'A') {
    warnings.push(
      'This site\'s page structure was not recognized (it may have been redesigned), so generic text ' +
      'extraction was used. The captured content may be incomplete or include page noise.'
    )
  }
  if (screens >= 4 && chars < screens * MIN_CHARS_PER_SCREEN) {
    warnings.push(
      `Captured only ${chars.toLocaleString()} characters from a page about ${Math.round(screens)} screens long. ` +
      'Part of the page may have been missed.'
    )
  }
  return warnings
}

/** 滚动区域约有几屏高（虚拟列表的 scrollHeight 仍是整段对话的高度） */
function countScreens(scrollEl) {
  if (scrollEl) return scrollEl.scrollHeight / Math.max(scrollEl.clientHeight, 1)
  return document.body.scrollHeight / Math.max(window.innerHeight, 1)
}

// ─────────────────────────────────────────────────────────────────────────────
// 策略 B：TreeWalker — 选择器无关的全文提取
// 遍历所有可见文本节点，跳过导航/页脚/脚本等噪音区域
// ─────────────────────────────────────────────────────────────────────────────

const SKIP_TAGS = new Set([
  'NAV', 'HEADER', 'FOOTER', 'ASIDE',
  'SCRIPT', 'STYLE', 'NOSCRIPT',
  'SVG', 'CANVAS', 'IFRAME',
  'BUTTON', 'SELECT', 'OPTION',
])

const SKIP_ROLES = new Set(['navigation', 'banner', 'contentinfo', 'toolbar', 'search'])

function isElementVisible(el) {
  if (!el || !el.isConnected) return false
  const style = window.getComputedStyle(el)
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false
  return true
}

function hasSkippedAncestor(el) {
  let node = el
  while (node && node !== document.body) {
    if (SKIP_TAGS.has(node.tagName)) return true
    const role = node.getAttribute?.('role')
    if (role && SKIP_ROLES.has(role)) return true
    node = node.parentElement
  }
  return false
}

function extractWithTreeWalker() {
  console.log('[content.js] Strategy B: TreeWalker extraction')

  const walker = document.createTreeWalker(
    document.body,
    NodeFilter.SHOW_TEXT,
    {
      acceptNode(textNode) {
        const text = textNode.textContent?.trim() ?? ''
        if (text.length < 15) return NodeFilter.FILTER_REJECT  // 过短，跳过

        const parent = textNode.parentElement
        if (!parent) return NodeFilter.FILTER_REJECT
        if (!isElementVisible(parent)) return NodeFilter.FILTER_REJECT
        if (hasSkippedAncestor(parent)) return NodeFilter.FILTER_REJECT

        return NodeFilter.FILTER_ACCEPT
      },
    }
  )

  // 按段落聚合（相邻节点合并）
  const paragraphs = []
  let currentParagraph = []
  let lastParent = null

  while (walker.nextNode()) {
    const node = walker.currentNode
    const text = node.textContent.trim()
    const parent = node.parentElement

    // 判断是否换新段落：父元素发生变化且不是内联元素
    const isBlock = parent !== lastParent &&
      !['SPAN', 'A', 'STRONG', 'EM', 'B', 'I', 'CODE', 'MARK'].includes(parent.tagName)

    if (isBlock && currentParagraph.length > 0) {
      const joined = currentParagraph.join(' ').trim()
      if (joined.length > 20) paragraphs.push(joined)
      currentParagraph = []
    }

    currentParagraph.push(text)
    lastParent = parent
  }

  if (currentParagraph.length > 0) {
    const joined = currentParagraph.join(' ').trim()
    if (joined.length > 20) paragraphs.push(joined)
  }

  // 去重（完全相同的段落只保留一次）
  const seen = new Set()
  const unique = paragraphs.filter((p) => {
    if (seen.has(p)) return false
    seen.add(p)
    return true
  })

  console.log(`[content.js] Strategy B extracted ${unique.length} paragraphs`)
  return unique.join('\n\n')
}

// ─────────────────────────────────────────────────────────────────────────────
// ChatGPT 对话接口（非公开，REPO.md §21）：在用户已登录的页面里同源调用网页自己用的接口，
// 一次拿到整段对话的原始 Markdown + LaTeX，不用滚动。token 只在页面内使用，不发给我们的后端。
// 只取当前分支里 user / assistant 的正文：跳过推理过程、代码解释器、联网搜索、工具消息和隐藏消息。
// ─────────────────────────────────────────────────────────────────────────────

// 联网回答里的引用标记（私用区字符包裹，如 \uE200cite\uE202turn0search1\uE201）
const CHATGPT_CITATION_RE = /\uE200[^\uE201]*\uE201/g

async function fetchChatGPTConversation() {
  const id = window.location.pathname.match(/\/c\/([0-9a-zA-Z-]{8,})/)?.[1]
  if (!id) return null   // 不在某个对话页（首页 / 设置等）→ 走滚动扫描
  reportProgress({ phase: 'api' })

  const session = await fetch('/api/auth/session', { credentials: 'include' })
    .then((r) => (r.ok ? r.json() : null))
  const token = session?.accessToken
  if (!token) throw new Error('no ChatGPT session token')

  const res = await fetch(`/backend-api/conversation/${id}`, {
    credentials: 'include',
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!res.ok) throw new Error(`conversation API HTTP ${res.status}`)
  const data = await res.json()

  // 当前分支：从 current_node 沿 parent 往回走再反转（编辑过的提问会留下分支外节点）
  const map = data.mapping || {}
  const branch = []
  for (let n = data.current_node; n && map[n]; n = map[n].parent) branch.push(map[n].message)
  branch.reverse()

  const blocks = []
  let users = 0
  let answers = 0
  for (const m of branch) {
    const role = m?.author?.role
    if (role !== 'user' && role !== 'assistant') continue
    if (m.metadata?.is_visually_hidden_from_conversation) continue
    const type = m.content?.content_type
    if (type !== 'text' && type !== 'multimodal_text') continue   // 图片只有指针，没有文字
    const text = (m.content.parts || [])
      .filter((p) => typeof p === 'string')
      .join('\n')
      .replace(CHATGPT_CITATION_RE, '')
      .trim()
    if (!text) continue
    const label = role === 'user' ? `User ${++users}` : `ChatGPT ${++answers}`
    blocks.push(`=== ${label} ===\n\n${text}`)
  }
  if (!blocks.length) throw new Error('conversation API returned no messages')

  const text = blocks.join('\n\n')
  console.log(`[content.js] Conversation API: ${blocks.length} messages, ${text.length} chars`)
  return {
    title: data.title || document.title || window.location.href,
    text,
    strategy: 'api',
    stats: { blocks: blocks.length, chars: text.length },
    warnings: [],
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 核心入口：对话接口（有的平台）→ 滚动 + 策略 A + 策略 B fallback
// ─────────────────────────────────────────────────────────────────────────────

async function scrollAndCollect() {
  const config = getPlatformConfig()
  console.log(`[content.js] Platform config:`, config.hostMatch || 'generic fallback')

  // ── 0. 平台有对话接口时先试接口，失败（未登录、接口改版等）再滚动扫描 ─────────────
  if (config.fetchConversation) {
    try {
      const viaApi = await config.fetchConversation()
      if (viaApi) return viaApi
    } catch (err) {
      console.warn('[content.js] Conversation API failed, falling back to scrolling:', err?.message || err)
    }
  }

  // ── 1. 定位滚动容器 ────────────────────────────────────────────────────────
  // 兼容旧的 scrollSelector（string）和新的 scrollSelectors（array）
  let scrollEl = null
  const scrollCandidates = config.scrollSelectors
    ?? (config.scrollSelector ? [config.scrollSelector] : [])

  for (const sel of scrollCandidates) {
    const el = document.querySelector(sel)
    if (el) {
      // 验证该元素确实可以滚动（scrollHeight > clientHeight）
      if (el.scrollHeight > el.clientHeight + 50) {
        scrollEl = el
        console.log(`[content.js] Scroll container found: "${sel}"`)
        break
      }
      // 元素存在但不可滚动，继续尝试下一个
      console.log(`[content.js] Selector "${sel}" found but not scrollable, trying next…`)
    }
  }

  // 仍未找到：自动检测最大可滚动 div
  if (!scrollEl) {
    scrollEl = findLargestScrollable()
    if (scrollEl) console.log('[content.js] Scroll container found via findLargestScrollable()')
  }

  // ── 1b. 先把更早的消息加载出来（不用用户手动拖到顶） ─────────────────────────
  const history = await loadEarlierHistory(scrollTarget(scrollEl))

  // ── 2. 从顶部逐步滚到底，每一步都按策略 A 收集一次（见 createCollector） ────────
  reportProgress({ phase: 'collect' })
  const collector = createCollector(config.contentSelectors, config.wrapLabel)
  if (scrollEl) {
    await doScroll(scrollEl, collector.collectOnce)
  } else {
    // 没有滚动容器：滚动整个页面
    await scrollPage(collector.collectOnce)
  }
  collector.collectOnce()

  const { text, strategy } = pickExtraction(collector)
  const screens = countScreens(scrollEl)
  const warnings = qualityWarnings({ config, strategy, chars: text.length, screens, historyCapped: history.capped })
  if (warnings.length) console.warn('[content.js] Capture quality warnings:', warnings)
  return {
    title: document.title || window.location.href,
    text,
    strategy,
    stats: {
      blocks: collector.blockCount(), chars: text.length, screens: Math.round(screens * 10) / 10,
      historyRounds: history.rounds,
    },
    warnings,
  }
}

function pickExtraction(collector) {
  // ── 3. 策略 A：按配置表选择器收集的结果 ──────────────────────────────────────
  const strategyAResult = collector.result()
  if (strategyAResult && strategyAResult.length > 100) {
    return { text: strategyAResult, strategy: 'A' }
  }

  // ── 4. 策略 B：TreeWalker fallback ───────────────────────────────────────────
  console.log('[content.js] Strategy A insufficient, falling back to TreeWalker')
  const strategyBResult = extractWithTreeWalker()
  if (strategyBResult && strategyBResult.length > 50) {
    return { text: strategyBResult, strategy: 'B' }
  }

  // ── 5. 终极兜底：document.body.innerText ─────────────────────────────────────
  console.warn('[content.js] Both strategies insufficient, using body.innerText')
  return { text: document.body.innerText || '', strategy: 'fallback' }
}

// ─────────────────────────────────────────────────────────────────────────────
// 加载更早的消息：ChatGPT / Gemini / Claude 的长对话只先渲染最近一段，滚到顶才再加载一批。
// 反复滚到顶，每次等一会看有没有变高（或被滚动锚定推离顶部）；一段时间没变化就认为到头了。
// 不懒加载的页面只多等 HISTORY_SETTLE_MS 一次。有轮数 / 时间上限，防止无限加载的页面卡住。
// ─────────────────────────────────────────────────────────────────────────────

const HISTORY_SETTLE_MS = 2000
const HISTORY_MAX_ROUNDS = 100
const HISTORY_MAX_MS = 120_000

/** 统一元素滚动和整页滚动的读写 */
function scrollTarget(el) {
  const root = el || document.scrollingElement || document.documentElement
  return {
    height: () => root.scrollHeight,
    top: () => root.scrollTop,
    // 已经在顶部时先往下挪一点再回顶，让页面再收到一次滚动事件 / 顶部哨兵重新进入视口，触发下一批加载
    toTop: async () => {
      if (root.scrollTop < 5) {
        root.scrollTo({ top: Math.min(400, root.scrollHeight), behavior: 'instant' })
        await sleep(80)
      }
      root.scrollTo({ top: 0, behavior: 'instant' })
    },
  }
}

async function waitFor(check, timeoutMs, intervalMs = 100) {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    await sleep(intervalMs)
    if (check()) return true
  }
  return false
}

async function loadEarlierHistory(target) {
  const start = Date.now()
  let rounds = 0
  reportProgress({ phase: 'history', rounds })
  while (true) {
    if (rounds >= HISTORY_MAX_ROUNDS || Date.now() - start >= HISTORY_MAX_MS) {
      console.warn(`[content.js] Stopped loading earlier messages after ${rounds} rounds`)
      return { rounds, capped: true }
    }
    const before = target.height()
    await target.toTop()
    const grew = await waitFor(() => target.height() > before + 20 || target.top() > 20, HISTORY_SETTLE_MS)
    if (!grew) return { rounds, capped: false }
    rounds++
    reportProgress({ phase: 'history', rounds })
    await sleep(200)   // 让新加载的一批渲染完再继续往上
  }
}

/** 扫描进度发给侧栏（侧栏没开时 sendMessage 会 reject，忽略） */
function reportProgress(progress) {
  try {
    chrome.runtime.sendMessage({ type: 'scan:progress', ...progress }).catch(() => {})
  } catch { /* 插件已重载、本脚本已失效 */ }
}

// ─────────────────────────────────────────────────────────────────────────────
// 辅助：找页面上最大的可滚动 div（当没有显式 scrollSelector 时）
// ─────────────────────────────────────────────────────────────────────────────

function findLargestScrollable() {
  let best = null
  let bestSize = 0

  document.querySelectorAll('div, main, section, article').forEach((el) => {
    if (el.scrollHeight > el.clientHeight + 100) {
      const size = el.scrollHeight * el.clientWidth
      if (size > bestSize) {
        bestSize = size
        best = el
      }
    }
  })

  return best
}

// ─────────────────────────────────────────────────────────────────────────────
// 辅助：在指定元素内滚动（逐步，触发懒加载）
// ─────────────────────────────────────────────────────────────────────────────

async function doScroll(el, onStep) {
  el.scrollTo({ top: 0, behavior: 'instant' })   // loadEarlierHistory 之后已在顶部，这里只是保险
  await sleep(300)

  let lastTop = -1
  const step = 600
  let stuckCount = 0

  while (true) {
    onStep()

    const isAtBottom =
      Math.ceil(el.scrollTop + el.clientHeight) >= el.scrollHeight - 50

    if (isAtBottom) break

    if (Math.abs(el.scrollTop - lastTop) < 5 && lastTop !== -1) {
      stuckCount++
      if (stuckCount >= 3) { console.warn('[content.js] Scroll stuck, stopping'); break }
      el.scrollBy({ top: step * 2, behavior: 'instant' })
    } else {
      stuckCount = 0
    }

    lastTop = el.scrollTop
    el.scrollBy({ top: step, behavior: 'instant' })
    await sleep(600)
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 辅助：滚动整个页面（无独立滚动容器时）
// ─────────────────────────────────────────────────────────────────────────────

async function scrollPage(onStep) {
  window.scrollTo({ top: 0, behavior: 'instant' })
  await sleep(500)

  let lastY = -1
  while (true) {
    onStep()

    const isAtBottom =
      Math.ceil(window.scrollY + window.innerHeight) >= document.body.scrollHeight - 50
    if (isAtBottom || window.scrollY === lastY) break

    lastY = window.scrollY
    window.scrollBy({ top: 600, behavior: 'instant' })
    await sleep(500)
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Message listener
// ─────────────────────────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'scrape') {
    ;(async () => {
      try {
        const data = await scrollAndCollect()
        if (!data.text || data.text.trim().length < 5) {
          throw new Error('Captured content is empty')
        }
        console.log(`[content.js] Scrape complete via strategy "${data.strategy}", ${data.text.length} chars`)
        sendResponse({
          success: true,
          text: data.text,
          title: data.title,
          strategy: data.strategy,
          stats: data.stats,
          warnings: data.warnings,
        })
      } catch (error) {
        console.error('[content.js] Scrape failed:', error)
        sendResponse({ success: false, error: error.message })
      }
    })()
    return true   // 保持 sendResponse 通道异步打开
  }
})
})()
