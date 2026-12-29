import { createWorkspace, defaultSpaceId, localizeStarterWorkspace, type Workspace } from '../../data/model'
import { transferPages } from '../navigation/page-tree'
import { loadWorkspace, saveWorkspace, saveWorkspacePair } from '../../data/storage'
import type { TabsState } from '../navigation/tabs'
import type { SearchJump } from '../tools/WorkspaceSearch'
import type { BlockHistory } from '../../editor/blocks/block-history'

type WorkspaceState = { workspace: Workspace; saveStatus: 'saved' | 'pending' | 'error' }
type SaveBatch = {
  since: number
  workspace: Workspace
  waiters: { resolve: () => void; reject: (error: unknown) => void }[]
}

export function projectSession(spaceId: string, workspace: Workspace, onLocalChange?: () => void) {
  let state: WorkspaceState = { workspace, saveStatus: 'saved' }
  let reserved: Promise<void> | undefined
  let queued: SaveBatch | undefined
  let writing: Promise<void> | undefined
  let lastWrite = Promise.resolve()
  let timer: ReturnType<typeof setTimeout> | undefined
  let removed = false
  const listeners = new Set<() => void>()
  const editHistory = new Map<string, BlockHistory>()

  function publish(next: WorkspaceState) {
    state = next
    listeners.forEach(listener => listener())
  }

  function schedule() {
    clearTimeout(timer)
    if (queued && !writing) timer = setTimeout(startWrite, Math.max(0, Math.min(160, queued.since + 650 - performance.now())))
  }

  function startWrite() {
    clearTimeout(timer)
    if (!queued || writing) return
    const batch = queued
    queued = undefined
    const write = saveWorkspace(spaceId, batch.workspace)
    writing = lastWrite = write
    function finish(error?: { cause: unknown }) {
      writing = undefined
      if (!queued) publish({ workspace: batch.workspace, saveStatus: error ? 'error' : 'saved' })
      for (const waiter of batch.waiters) {
        if (error) waiter.reject(error.cause)
        else waiter.resolve()
      }
      schedule()
    }
    void write.then(() => finish(), cause => finish({ cause }))
  }

  function commit(change: (latest: Workspace) => Workspace, remote = false, keepStarter = false): Promise<void> {
    if (removed) return Promise.reject(new Error('项目空间已删除'))
    if (reserved) return reserved.then(() => commit(change, remote, keepStarter))
    const previous = state.workspace
    const next = change(previous)
    if (next === previous && state.saveStatus !== 'error') return queued || writing ? flush() : lastWrite
    const { starter: _, ...edited } = next
    const updated = keepStarter ? next : edited
    const batch: SaveBatch = queued ??= { since: performance.now(), workspace: updated, waiters: [] }
    batch.workspace = updated
    const complete = new Promise<void>((resolve, reject) => batch.waiters.push({ resolve, reject }))
    void complete.catch(() => undefined)
    publish({ workspace: updated, saveStatus: 'pending' })
    if (!remote && next !== previous) onLocalChange?.()
    schedule()
    return complete
  }

  async function flush() {
    while (writing || queued) {
      startWrite()
      await writing?.catch(() => undefined)
    }
    await lastWrite
  }

  return {
    spaceId,
    tabs: undefined as TabsState | undefined,
    searchJumps: new Map<string, SearchJump>(),
    editHistory,
    snapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    commit,
    localizeStarter: () => commit(localizeStarterWorkspace, false, true),
    flush,
    async settle() {
      while (reserved) await reserved
      await flush()
    },
    reserve() {
      if (reserved) throw new Error('项目空间正在移动页面，请稍后重试')
      let unlock!: () => void
      reserved = new Promise<void>(resolve => { unlock = resolve })
      return {
        install: (workspace: Workspace, remote = false) => {
          publish({ workspace, saveStatus: 'saved' })
          if (!remote) onLocalChange?.()
        },
        remove: () => { removed = true },
        release: () => { reserved = undefined; unlock() },
      }
    },
  }
}

export type ProjectSession = ReturnType<typeof projectSession>

/** 同步安装在保留会话期间比较内存和磁盘基线，避免恢复文档覆盖其他窗口的新编辑。 */
export async function installSyncedWorkspace(session: ProjectSession, workspace: Workspace, expected: Workspace) {
  const reservation = session.reserve()
  try {
    await session.flush()
    if (session.snapshot().workspace !== expected) throw new Error('本机页面在同步期间发生了变化，请重试')
    await saveWorkspace(session.spaceId, workspace, expected)
    reservation.install(workspace, true)
  } finally { reservation.release() }
}

export async function moveBetweenProjects(source: ProjectSession, destination: ProjectSession, pageIds: string[], parentId: string | null) {
  const from = source.reserve()
  try {
    const to = destination.reserve()
    try {
      await Promise.all([source.flush(), destination.flush()])
      const previousSource = source.snapshot().workspace
      const previousDestination = destination.snapshot().workspace
      const moved = transferPages(previousSource, previousDestination, pageIds, parentId)
      await saveWorkspacePair([
        { spaceId: destination.spaceId, previous: previousDestination, workspace: moved.destination },
        { spaceId: source.spaceId, previous: previousSource, workspace: moved.source },
      ])
      to.install(moved.destination)
      from.install(moved.source)
    } finally { to.release() }
  } finally { from.release() }
}

export async function openProject(spaceId: string, onLocalChange?: () => void) {
  const saved = await loadWorkspace(spaceId)
  if (saved) return projectSession(spaceId, saved, onLocalChange)
  if (spaceId !== defaultSpaceId) throw new Error('找不到这个项目空间的资料库')
  const workspace = { ...createWorkspace(), starter: true }
  await saveWorkspace(spaceId, workspace)
  return projectSession(spaceId, workspace, onLocalChange)
}
