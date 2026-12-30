import { translate } from '../../shared/i18n/locale'
import { clearDrafts, hasDrafts, pendingEdit, readDraft, recoverEdit, storeDraft } from './drafts'
import { changes, patch } from './delta'
export { changes } from './delta'
import type { SpaceCatalog, Workspace } from '../../shared/data/model'
import type { ProjectSession } from '../../shared/workspace/spaces/spaces'
import { mergeDocuments } from '../../shared/sync/merge-documents'

// 静态网站和 Vite 预览仍使用原有 IndexedDB。只有桌面服务返回的入口才会带此标记。
export const hosted = typeof document !== 'undefined' && !!document.querySelector?.('meta[name="motion-hosted"]')
const sessionKey = 'motion-web-session'
type Snapshot = { version: string; workspace: Workspace }
const snapshots = new Map<string, Snapshot>()
let watched: Map<string, ProjectSession> | undefined

export function disconnect() {
  const unsaved = watched && Array.from(watched.values()).some(s => s.snapshot().saveStatus !== 'saved')
  if ((unsaved || hasDrafts()) && !window.confirm(translate('断开连接会清除当前标签页的未保存草稿，仍要断开吗？'))) return
  signOut()
}

export function signOut() {
  if (authorized()) void request('logout').catch(() => {})
  clearSession()
}
function clearSession() {
  sessionStorage.removeItem(sessionKey)
  snapshots.clear()
  if (hosted) clearDrafts()
  window.dispatchEvent(new Event('motion-signout'))
}
export async function request(action: string, body: BodyInit = '', signal?: AbortSignal) {
  const headers: Record<string, string> = { 'X-Motion-Web': '1' }
  const token = sessionStorage.getItem(sessionKey)
  if (action !== 'login') headers.Authorization = 'Bearer ' + (token ?? '')
  const response = await fetch('/api/' + action, {
    method: 'POST',
    headers,
    body,
    signal,
    cache: 'no-store',
    redirect: 'error',
  })
  if (!response.ok) {
    if (response.status === 401 && token && sessionStorage.getItem(sessionKey) === token) clearSession()
    throw new Error(String(response.status))
  }
  return response
}
export async function login(password: string) {
  const token = await (await request('login', password.trim())).json()
  sessionStorage.setItem(sessionKey, token)
}
export const authorized = () => !!sessionStorage.getItem(sessionKey)
export async function catalog(): Promise<SpaceCatalog> {
  const data: SpaceCatalog = await (await request('catalog')).json()
  const id = sessionStorage.getItem('motion-web-space')
  if (id && data.spaces.some((space) => space.id === id)) data.activeId = id
  return data
}
type Reply = { version: string; workspace?: Workspace; delta?: ReturnType<typeof changes> }
function unpack(reply: Reply, base?: Snapshot): Snapshot {
  if (reply.workspace) return { version: reply.version, workspace: reply.workspace }
  if (!base || !reply.delta) throw Error('无法打开当前版本的资料库')
  return { version: reply.version, workspace: patch(base.workspace, reply.delta) }
}
async function read(id: string, base?: Snapshot): Promise<Snapshot | null> {
  const reply = await (await request('read', JSON.stringify({ id, version: base?.version }))).json()
  return reply && unpack(reply, base)
}
export async function load(id: string) {
  const snapshot = await read(id)
  if (!snapshot || !authorized()) throw new Error('找不到这个项目空间的资料库')
  snapshots.set(id, snapshot)
  const edit = hosted && readDraft<ReturnType<typeof pendingEdit>>('space:' + id)
  if (!edit) return snapshot.workspace
  const restored = recoverEdit(snapshot.workspace, snapshot.version, edit)
  await save(id, restored.workspace)
  window.dispatchEvent(new Event(restored.conflicts ? 'motion-web-conflict' : 'motion-draft-restored'))
  return restored.workspace
}

export async function save(id: string, workspace: Workspace) {
  const base = snapshots.get(id)
  if (!base) throw new Error('请在桌面端管理项目空间')
  const delta = changes(base.workspace, workspace)
  if (hosted) storeDraft('space:' + id, pendingEdit(base.version, base.workspace, delta))
  let latest = base
  let conflicts = 0
  for (let attempt = 0; attempt < 4; attempt++) {
    let next = workspace
    if (!latest.version || latest !== base) {
      if (!latest.version) latest = (await read(id))!
      const result = mergeDocuments([latest.workspace, workspace], base.workspace)
      next = result.workspace
      conflicts = result.conflicts
    }
    const result: Reply = await (
      await request(
        'save',
        JSON.stringify({
          id,
          version: latest.version,
          delta: latest === base ? delta : changes(latest.workspace, next),
        }),
      )
    ).json()
    if (result.workspace || result.delta) {
      latest = unpack(result, latest)
      continue
    }
    // 写入期间仍可能继续键入。合并后要等本地队列清空才能替换页面。
    if (snapshots.get(id) !== base) throw new Error('项目空间列表正在更新，请重试')
    const version = next === workspace ? result.version : ''
    snapshots.set(id, { version, workspace })
    if (hosted) {
      // 旧请求返回时，下一批输入可能仍在防抖队列里。
      const current = watched?.get(id)?.snapshot().workspace
      const pending = current && current !== workspace ? pendingEdit(version, workspace, changes(workspace, current)) : null
      storeDraft('space:' + id, pending)
    }
    if (conflicts) window.dispatchEvent(new Event('motion-web-conflict'))
    return
  }
  throw new Error('项目空间列表正在更新，请重试')
}
export function watch(sessions: Map<string, ProjectSession>, onCatalog: (value: SpaceCatalog) => void) {
  const controller = new AbortController()
  const { signal } = controller
  watched = sessions
  // 页面卸载时无法等待正在发送的请求，先同步留下最新一批输入。
  window.addEventListener('pagehide', () => {
    for (const [id, session] of sessions) {
      const base = snapshots.get(id)
      const { workspace, saveStatus } = session.snapshot()
      if (base && saveStatus !== 'saved')
        storeDraft('space:' + id, pendingEdit(base.version, base.workspace, changes(base.workspace, workspace)))
    }
  }, { signal })
  async function run() {
    let version = ''
    let failures = 0
    while (!signal.aborted && authorized()) {
      try {
        const changed = await (await request('watch', version, signal)).text()
        window.dispatchEvent(new Event('motion-web-connected'))
        const retry = Array.from(sessions.values()).some(s => s.snapshot().saveStatus === 'error')
        if (!retry && changed === version && !Array.from(snapshots.values()).some(item => !item.version)) continue
        const spaces = await catalog()
        if (signal.aborted) return
        onCatalog(spaces)
        let failed = false
        for (const [id, session] of sessions) {
          if (!spaces.spaces.some((space) => space.id === id)) {
            sessions.delete(id)
            snapshots.delete(id)
            continue
          }
          // settle 会重抛最后一次写入错误。重排最新内容，单个空间失败不能阻塞其他空间。
          try {
            if (session.snapshot().saveStatus === 'error') {
              const retry = session.commit(current => current)
              await session.flush()
              await retry
            }
            await session.settle()
          } catch {
            failed = true
            continue
          }
          if (signal.aborted) return
          const start = session.snapshot()
          const base = snapshots.get(id)
          const fresh = await read(id, base)
          if (signal.aborted) return
          if (!fresh) continue
          if (start !== session.snapshot() || base !== snapshots.get(id)) throw new Error('pending')
          const lock = session.reserve()
          try {
            const old = new Map(start.workspace.pages.map((p) => [p.id, p]))
            fresh.workspace.pages = fresh.workspace.pages.map((p) => {
              const before = old.get(p.id)
              if (before && (before === p || JSON.stringify(before) === JSON.stringify(p))) return before
              session.editHistory.delete(p.id)
              return p
            })
            snapshots.set(id, fresh)
            lock.install(fresh.workspace, true)
          } finally {
            lock.release()
          }
        }
        if (failed) {
          version = ''
          throw Error('pending')
        }
        failures = 0
        version = changed
      } catch (error) {
        if (signal.aborted) return
        if (error instanceof TypeError) window.dispatchEvent(new Event('motion-web-disconnected'))
        await new Promise((resolve) => setTimeout(resolve, Math.min(12000, 800 * 2 ** failures++)))
      }
    }
  }
  void run()
  return () => {
    controller.abort()
    if (watched === sessions) watched = undefined
  }
}
