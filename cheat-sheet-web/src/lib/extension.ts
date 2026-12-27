// 通知插件侧栏：课程有变化（删除 / 改名），让它重新拉取课程列表。
// 插件 manifest 的 externally_connectable 放行本站，所以页面里有 chrome.runtime；没装插件时没有，直接跳过。
// 消息只是「该刷新了」的信号，不带数据，插件收到后自己去服务器拉取。

import { EXTENSION_ID } from './site'

type ChromeRuntime = {
  sendMessage: (extensionId: string, message: unknown, callback: () => void) => void
  lastError?: unknown
}

export function notifyExtensionCoursesChanged(): void {
  const runtime = (globalThis as { chrome?: { runtime?: ChromeRuntime } }).chrome?.runtime
  if (!runtime?.sendMessage) return
  try {
    // 插件没装 / 已停用时回调里有 lastError：读一下，避免控制台报 Unchecked runtime.lastError
    runtime.sendMessage(EXTENSION_ID, { type: 'courses:changed' }, () => { void runtime.lastError })
  } catch { /* 忽略 */ }
}
