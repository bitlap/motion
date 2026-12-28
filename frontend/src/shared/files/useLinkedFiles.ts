import { useEffect, useMemo, useState } from 'react'
import { accessiblePages, type Page, type ProjectSpace, type Workspace } from '../data/model'
import { sources } from './catalog'

export type Peer = { space: ProjectSpace; workspace: Workspace; index: ReturnType<typeof sources> }

// 只在文件页和有引用的文档中解析其他空间。索引依赖不可变快照，不改写旧文档。
const indexes = new WeakMap<Workspace, ReturnType<typeof sources>>()
export function useLinkedFiles(
  spaceId: string,
  spaces: ProjectSpace[],
  load: (id: string) => Promise<Workspace>,
  workspace: Workspace,
  visible: Page[],
  needed: boolean,
  synced?: number,
) {
  const [state, setState] = useState<{ spaces: ProjectSpace[]; peers: Peer[]; failed: boolean }>()
  useEffect(() => {
    if (!needed || spaces.length < 2) return
    let live = true
    const peers: Peer[] = []
    void (async () => {
      let failed = false
      for (const space of spaces) {
        if (space.id === spaceId) continue
        try {
          const other = await load(space.id)
          if (!live) return
          let index = indexes.get(other)
          if (!index) {
            index = sources(accessiblePages(other.pages))
            indexes.set(other, index)
          }
          peers.push({ space, workspace: other, index })
        } catch {
          failed = true
        }
      }
      if (live) setState({ spaces, peers, failed })
    })()
    return () => {
      live = false
    }
  }, [spaceId, spaces, load, needed, synced])
  const ready = needed && spaces.length > 1 && state?.spaces === spaces ? state : undefined
  const remote = useMemo(() => {
    const names = new Map<string, string>()
    const pages: Page[] = []
    const assets: Workspace['assets'] = {}
    const seen = new Set(workspace.pages.map((p) => p.id))
    for (const peer of ready?.peers ?? []) {
      for (const page of accessiblePages(peer.workspace.pages)) {
        if (!page.fileKind || seen.has(page.id)) continue
        seen.add(page.id)
        names.set(page.id, peer.space.name)
        pages.push(page)
        const id = page.blocks[0]?.asset
        if (id) assets[id] = peer.workspace.assets[id]
      }
    }
    return { pages, assets, names }
  }, [ready, workspace.pages])
  return useMemo(
    () => ({
      names: remote.names,
      peers: ready?.peers,
      incomplete: !!(needed && spaces.length > 1 && (!ready || ready.failed)),
      pages: remote.pages.length ? [...visible, ...remote.pages] : visible,
      assets: remote.pages.length ? { ...remote.assets, ...workspace.assets } : workspace.assets,
    }),
    [remote, ready, visible, workspace.assets, needed, spaces.length],
  )
}
