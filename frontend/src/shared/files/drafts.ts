import { openDB } from 'idb'
import { readDraft as webDraft, storeDraft } from '../../platform/web/drafts'
import { hosted } from '../../platform/web/client'

// 文件 ID 在移动、改名后保持不变。草稿仅留在本机，不能按文件名或内容哈希共享。
export type Draft = { base: string; text: string; bom?: boolean; crlf?: boolean }
let database: ReturnType<typeof openDB> | undefined
function db() {
  return database ??= openDB('motion-file-drafts', 1, {
    upgrade(db) { db.createObjectStore('drafts') },
  }).catch(error => { database = undefined; throw error })
}
const pending = new Map<string, Draft | null>()
if (hosted) window.addEventListener('motion-signout', () => pending.clear())
let writing: Promise<void> | undefined
let timer: ReturnType<typeof setTimeout> | undefined

export async function readDraft(id: string): Promise<Draft | undefined> {
  if (hosted) return pending.get(id) ?? webDraft<Draft>('file:' + id)
  if (pending.has(id)) return pending.get(id) ?? undefined
  return (await db()).get('drafts', id)
}

export function queueDraft(id: string, draft: Draft | null) {
  // 网页连接结束后不在浏览器里留存主机的文件正文。
  if (hosted) {
    storeDraft('file:' + id, draft)
    if (draft) pending.set(id, draft)
    else pending.delete(id)
    return
  }
  pending.set(id, draft)
  if (!timer) timer = setTimeout(() => { void flushDrafts().catch(() => {}) }, 300)
}

// 写入期间的新输入不能被上一次写入的完成回调清除。退出时等最后一批落盘。
export async function flushDrafts(): Promise<void> {
  if (hosted) return
  clearTimeout(timer)
  timer = undefined
  while (pending.size) {
    writing ??= (async () => {
      const tx = (await db()).transaction('drafts', 'readwrite')
      const batch = [...pending]
      await Promise.all([tx.done, ...batch.map(([id, draft]) =>
        draft ? tx.store.put(draft, id) : tx.store.delete(id))])
      for (const [id, draft] of batch) if (pending.get(id) === draft) pending.delete(id)
    })().finally(() => { writing = undefined })
    await writing
  }
}
