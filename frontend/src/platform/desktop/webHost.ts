import { invoke } from '@tauri-apps/api/core'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import { isDesktop, isMacDesktop, isMacAppStore } from '../runtime'
import { key, type Workspace } from '../../shared/data/model'
import { loadSpaces, parseWorkspace } from '../../shared/data/storage'
import type { ProjectSession } from '../../shared/workspace/spaces/spaces'
import { changes, diff, manifest, patch } from '../web/delta'

export const supportsWebHost = isDesktop && !isMacAppStore && (isMacDesktop || /win/i.test(navigator.platform))

const revisions = new WeakMap<Workspace, string>()
function versionOf(workspace: Workspace) {
  let revision = revisions.get(workspace)
  if (!revision) revisions.set(workspace, (revision = key()))
  return revision
}

export function applyDelta(previous: Workspace, delta: ReturnType<typeof changes>): Workspace {
  return parseWorkspace(patch(previous, delta))!
}

export function webVersions() {
  const recent = new Map<string, { id: string; index: ReturnType<typeof manifest> }>()
  function remember(id: string, workspace: Workspace) {
    const version = versionOf(workspace)
    if (!recent.has(version)) {
      recent.set(version, { id, index: manifest(workspace) })
      if (recent.size > 8) recent.delete(recent.keys().next().value!)
    }
    return version
  }
  function read(id: string, workspace: Workspace, previous?: string) {
    const version = remember(id, workspace)
    if (version === previous) return null
    const base = previous && recent.get(previous)
    return base && base.id === id ? { version, delta: diff(base.index, workspace) } : { version, workspace }
  }
  return { remember, read }
}

// Web 与原生窗口共用内存会话、落盘队列和云同步通知，避免两个写入者分别覆盖同一个文件。
export function connectHost(getSession: (id: string) => Promise<ProjectSession>, busy: () => boolean) {
  const versions = webVersions()
  const subscriptions = new Map<ProjectSession, () => void>()
  let disposed = false
  async function dispatch(action: string, data: string) {
    const { spaces, activeId } = await loadSpaces()
    if (action === 'catalog') return { spaces, activeId }
    const request = JSON.parse(data)
    if (busy() || !spaces.some((space) => space.id === request.id)) throw Error()
    const session = await getSession(request.id)
    if (action === 'save' && session.snapshot().saveStatus === 'error') {
      const retry = session.commit(current => current)
      await session.flush()
      await retry
    }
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
    const changed = versions.read(request.id, workspace, request.version)
    if (action === 'read' || changed) return changed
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
    return { version: versions.remember(request.id, accepted) }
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
