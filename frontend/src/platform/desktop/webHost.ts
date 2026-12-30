import { invoke } from '@tauri-apps/api/core'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import { isDesktop, isMacDesktop, isMacAppStore } from '../runtime'
import { key, type Workspace } from '../../shared/data/model'
import { loadSpaces, parseWorkspace } from '../../shared/data/storage'
import type { ProjectSession } from '../../shared/workspace/spaces/spaces'
import { validDeletionPages } from '../../shared/sync/deletions'
import type { changes } from '../web/client'

export const supportsWebHost = isDesktop && !isMacAppStore && (isMacDesktop || /win/i.test(navigator.platform))

const revisions = new WeakMap<Workspace, string>()
function versionOf(workspace: Workspace) {
  let revision = revisions.get(workspace)
  if (!revision) revisions.set(workspace, (revision = key()))
  return revision
}

export function applyDelta(previous: Workspace, delta: ReturnType<typeof changes>): Workspace {
  const ids = new Set(delta.ids)
  if (
    !Array.isArray(delta.ids) ||
    !Array.isArray(delta.pages) ||
    ids.size !== delta.ids.length ||
    !ids.has(delta.homeId) ||
    delta.ids.some((id) => !id || typeof id !== 'string')
  )
    throw Error()
  if (delta.purgedPages !== undefined && !validDeletionPages(delta.purgedPages)) throw Error()
  if (delta.assets !== undefined && (!delta.assets || typeof delta.assets !== 'object' || Array.isArray(delta.assets)))
    throw Error()
  const pages = new Map(previous.pages.map((page) => [page.id, page]))
  const changed = new Set<string>()
  for (const page of delta.pages) {
    if (
      !ids.has(page.id) ||
      changed.has(page.id) ||
      typeof page.title !== 'string' ||
      !Array.isArray(page.blocks) ||
      page.blocks.some(
        (b) => !b || typeof b.id !== 'string' || typeof b.kind !== 'string' || typeof b.text !== 'string',
      )
    )
      throw Error()
    changed.add(page.id)
    pages.set(page.id, page)
  }
  if (delta.ids.some((id) => !pages.has(id))) throw Error()
  return parseWorkspace({
    ...previous,
    homeId: delta.homeId,
    pages: delta.ids.map((id) => pages.get(id)),
    assets: delta.assets ?? previous.assets,
    purgedPages: delta.purgedPages,
  })!
}

// Web 与原生窗口共用内存会话、落盘队列和云同步通知，避免两个写入者分别覆盖同一个文件。
export function connectHost(getSession: (id: string) => Promise<ProjectSession>, busy: () => boolean) {
  const subscriptions = new Map<ProjectSession, () => void>()
  let disposed = false
  async function dispatch(action: string, data: string) {
    const { spaces, activeId } = await loadSpaces()
    if (action === 'catalog') return { spaces, activeId }
    const request = JSON.parse(data)
    if (busy() || !spaces.some((space) => space.id === request.id)) throw Error()
    const session = await getSession(request.id)
    await session.settle()
    if (disposed || busy()) throw Error()
    if (!subscriptions.has(session))
      subscriptions.set(
        session,
        session.subscribe(() => {
          if (session.snapshot().saveStatus === 'saved') void invoke('web_reply')
        }),
      )
    const { workspace } = session.snapshot()
    const version = versionOf(workspace)
    if (version !== request.version) return { version, workspace }
    if (action === 'read') return null
    if (action !== 'save') throw Error()
    const next = applyDelta(workspace, request.delta)
    const saving = session.commit((latest) => {
      if (latest !== workspace) throw Error()
      for (const page of request.delta.pages) session.editHistory.delete(page.id)
      return next
    })
    const accepted = session.snapshot().workspace
    // 不依赖隐藏窗口的定时器。浏览器只有在桌面写入完成后才收到确认。
    await session.flush()
    await saving
    return { version: versionOf(accepted) }
  }
  const ready = getCurrentWebviewWindow().listen<[string, string, string]>(
    'web-request',
    async ({ payload: [id, action, data] }) => {
      try {
        const result = await dispatch(action, data)
        await invoke('web_reply', { id, data: JSON.stringify(result) })
      } catch {
        await invoke('web_reply', { id, data: null })
      }
    },
  )
  void ready
    .then(() => {
      if (!disposed) return invoke('web_service', { action: 'restore' })
    })
    .catch((error) => {
      if (!disposed) window.dispatchEvent(new CustomEvent('motion-host-error', { detail: String(error) }))
    })
  return () => {
    disposed = true
    void ready.then((unlisten) => unlisten())
    for (const unsubscribe of subscriptions.values()) unsubscribe()
  }
}
