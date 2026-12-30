import type { Workspace } from '../../shared/data/model'
import { validDeletionPages } from '../../shared/sync/deletions'

// 只记录已发出的版本索引，不让旧版本的正文、图片或历史常驻内存。
export function manifest(workspace: Workspace) {
  return {
    pages: new Map(workspace.pages.map(page => [page.id, new WeakRef(page)])),
    assets: new WeakRef(workspace.assets),
  }
}

export function diff(index: ReturnType<typeof manifest>, next: Workspace) {
  const order = index.pages.keys()
  const sameOrder = index.pages.size === next.pages.length && next.pages.every(p => order.next().value === p.id)
  return {
    ids: sameOrder ? undefined : next.pages.map(page => page.id),
    pages: next.pages.filter(page => index.pages.get(page.id)?.deref() !== page),
    assets: index.assets.deref() === next.assets ? undefined : next.assets,
    purgedPages: next.purgedPages,
    homeId: next.homeId,
  }
}

export function changes(previous: Workspace, next: Workspace) {
  // 最常见的正文修改不需要构建整库索引，也无需发送完整 ID 列表。
  if (previous.pages.length !== next.pages.length || next.pages.some((p, i) => previous.pages[i].id !== p.id))
    return diff(manifest(previous), next)
  return {
    ids: undefined,
    pages: next.pages.filter((p, i) => p !== previous.pages[i]),
    assets: previous.assets === next.assets ? undefined : next.assets,
    purgedPages: next.purgedPages,
    homeId: next.homeId,
  }
}

export function patch(previous: Workspace, delta: ReturnType<typeof changes>): Workspace {
  const order = delta.ids ?? previous.pages.map(page => page.id)
  const ids = new Set(order)
  if (
    !Array.isArray(order) ||
    !Array.isArray(delta.pages) ||
    ids.size !== order.length ||
    !ids.has(delta.homeId) ||
    order.some((id) => !id || typeof id !== 'string')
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
  if (order.some((id) => !pages.has(id))) throw Error()
  return {
    ...previous,
    homeId: delta.homeId,
    pages: order.map((id) => pages.get(id)!),
    assets: delta.assets ?? previous.assets,
    purgedPages: delta.purgedPages,
  }
}
