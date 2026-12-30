import type { SpaceCatalog, Workspace } from '../../shared/data/model'
import type { ProjectSession } from '../../shared/workspace/spaces/spaces'
import { mergeDocuments } from '../../shared/sync/merge-documents'

// 静态网站和 Vite 预览仍使用原有 IndexedDB。只有桌面服务返回的入口才会带此标记。
export const hosted = typeof document !== 'undefined' && !!document.querySelector?.('meta[name="motion-hosted"]')
const sessionKey = 'motion-web-session'
type Snapshot = { version: string; workspace: Workspace }
const snapshots = new Map<string, Snapshot>()
export function signOut() {
  if (authorized()) void request('logout').catch(() => {})
  clearSession()
}
function clearSession() {
  sessionStorage.removeItem(sessionKey)
  snapshots.clear()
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
async function read(id: string, version?: string): Promise<Snapshot | null> {
  return (await request('read', JSON.stringify({ id, version }))).json()
}
export async function load(id: string) {
  const snapshot = await read(id)
  if (!snapshot || !authorized()) throw new Error('找不到这个项目空间的资料库')
  snapshots.set(id, snapshot)
  return snapshot.workspace
}

// 传输变化的页面，保留页面顺序。版本过期则用浏览器上次确认的基线合并，再次比较后提交。
export function changes(previous: Workspace, next: Workspace) {
  const pages = new Map(previous.pages.map((page) => [page.id, page]))
  return {
    ids: next.pages.map((page) => page.id),
    pages: next.pages.filter((page) => page !== pages.get(page.id)),
    assets: previous.assets === next.assets ? undefined : next.assets,
    purgedPages: next.purgedPages,
    homeId: next.homeId,
  }
}
export async function save(id: string, workspace: Workspace) {
  const base = snapshots.get(id)
  if (!base) throw new Error('请在桌面端管理项目空间')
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
    const result: { version: string; workspace?: Workspace } = await (
      await request(
        'save',
        JSON.stringify({
          id,
          version: latest.version,
          delta: changes(latest.workspace, next),
        }),
      )
    ).json()
    if (result.workspace) {
      latest = result as Snapshot
      continue
    }
    // 写入期间仍可能继续键入。合并后要等本地队列清空才能替换页面。
    if (snapshots.get(id) !== base) throw new Error('项目空间列表正在更新，请重试')
    snapshots.set(id, { version: next === workspace ? result.version : '', workspace })
    if (conflicts) window.dispatchEvent(new Event('motion-web-conflict'))
    return
  }
  throw new Error('项目空间列表正在更新，请重试')
}
export function watch(sessions: Map<string, ProjectSession>, onCatalog: (value: SpaceCatalog) => void) {
  const controller = new AbortController()
  const { signal } = controller
  async function run() {
    let version = ''
    while (!signal.aborted && authorized()) {
      try {
        const changed = await (await request('watch', version, signal)).text()
        window.dispatchEvent(new Event('motion-web-connected'))
        if (changed === version && !Array.from(snapshots.values()).some((item) => !item.version)) continue
        const spaces = await catalog()
        if (signal.aborted) return
        onCatalog(spaces)
        for (const [id, session] of sessions) {
          if (!spaces.spaces.some((space) => space.id === id)) {
            sessions.delete(id)
            snapshots.delete(id)
            continue
          }
          await session.settle()
          const start = session.snapshot()
          const base = snapshots.get(id)
          const fresh = await read(id, base?.version)
          if (signal.aborted) return
          if (!fresh) continue
          if (start !== session.snapshot() || base !== snapshots.get(id)) throw new Error('pending')
          const lock = session.reserve()
          try {
            const old = new Map(start.workspace.pages.map((p) => [p.id, p]))
            fresh.workspace.pages = fresh.workspace.pages.map((p) => {
              const before = old.get(p.id)
              if (before && JSON.stringify(before) === JSON.stringify(p)) return before
              session.editHistory.delete(p.id)
              return p
            })
            snapshots.set(id, fresh)
            lock.install(fresh.workspace, true)
          } finally {
            lock.release()
          }
        }
        version = changed
      } catch (error) {
        if (signal.aborted) return
        if (error instanceof TypeError) window.dispatchEvent(new Event('motion-web-disconnected'))
        await new Promise((resolve) => setTimeout(resolve, 1200))
      }
    }
  }
  void run()
  return () => controller.abort()
}
