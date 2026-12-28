import { isImageIcon } from '../../ui/icons'
import { deletedWorkspacePages, mergeDeletionPages } from '../../sync/deletions'
import { accessiblePages, ancestry, blockAssetIds, revisePage, type Page, type Workspace } from '../../data/model'

export type Placement = { parentId: string | null; siblingId?: string; after?: boolean }

export function canPlace(pageId: string, placement: Placement, pages: Page[], homeId: string) {
  if (pageId === placement.siblingId || (pageId === homeId && placement.parentId !== null)) return false
  if (placement.parentId === null) return true
  const parent = pages.find(page => page.id === placement.parentId && !page.row)
  const source = pages.find(page => page.id === pageId)
  return !!parent && (source?.fileKind ? parent.fileKind === 'folder' : !parent.fileKind) && !ancestry(parent.id, pages).some(page => page.id === pageId)
}

function insertPage(pages: Page[], page: Page, placement: Placement) {
  const position = placement.siblingId === undefined ? -1
    : pages.findIndex(item => item.id === placement.siblingId && item.parentId === placement.parentId && !item.row)
  if (placement.siblingId && position === -1) throw new Error('目标位置已发生变化，请重试')
  const next = [...pages]
  next.splice(position === -1 ? next.length : position + Number(!!placement.after), 0, page)
  return next
}

export function placePage(workspace: Workspace, pageId: string, placement: Placement): Workspace {
  const usable = accessiblePages(workspace.pages)
  const page = usable.find(item => item.id === pageId && !item.row)
  if (!page || !canPlace(pageId, placement, usable, workspace.homeId)) throw new Error('无法移动到这个位置')
  const moved = page.parentId === placement.parentId ? page : revisePage(page, { ...page, parentId: placement.parentId })
  const pages = insertPage(workspace.pages.filter(item => item.id !== pageId), moved, placement)
  return { ...workspace, pages }
}

// 搜索和收藏中可能同时选到目录及其后代。移动或删除只操作最外层，保留内部层级。
export function selectionRoots(visible: Page[], ids: string[]) {
  const selected = new Set(ids)
  const byId = new Map(visible.map(page => [page.id, page]))
  const pages = visible.filter(page => selected.has(page.id))
  if (!pages.length || pages.length !== selected.size) return []
  return pages.filter(page => {
    let parent = page.parentId
    while (parent) {
      if (selected.has(parent)) return false
      parent = byId.get(parent)?.parentId ?? null
    }
    return true
  })
}

export function trashSelectedPages(workspace: Workspace, ids: string[]) {
  const roots = selectionRoots(accessiblePages(workspace.pages), ids)
  if (!roots.length || ids.includes(workspace.homeId)) throw new Error('资料库已变化，请重新选择')
  const removed = new Set(roots.map(p => p.id))
  return { ...workspace, pages: workspace.pages.map(page => removed.has(page.id)
    ? revisePage(page, { ...page, deleted: true }) : page) }
}

function checkFileDestination(visible: Page[], roots: Page[], parentId: string | null) {
  const names = new Set<string>()
  const normalized = (page: Page) => page.title.normalize('NFC').toLowerCase()
  for (const page of visible) {
    if (page.fileKind && page.parentId === parentId) names.add(normalized(page))
  }
  for (const root of roots) {
    const name = normalized(root)
    if (names.has(name)) throw new Error('已存在同名文件或文件夹')
    names.add(name)
  }
}

export function placeFiles(workspace: Workspace, ids: string[], parentId: string | null): Workspace {
  const visible = accessiblePages(workspace.pages)
  const roots = selectionRoots(visible, ids)
  const moving = new Set(roots.filter(p => p.parentId !== parentId).map(p => p.id))
  if (!roots.length || roots.some(p => !p.fileKind) || (parentId !== null && (
    !visible.some(p => p.id === parentId && p.fileKind === 'folder') ||
    ancestry(parentId, visible).some(p => moving.has(p.id))
  ))) throw new Error('无法移动到这个位置')
  if (!moving.size) return workspace
  checkFileDestination(visible, roots.filter(p => moving.has(p.id)), parentId)
  return { ...workspace, pages: workspace.pages.map(page => moving.has(page.id)
    ? revisePage(page, { ...page, parentId }) : page) }
}

function attachmentIds(pages: Page[]) {
  const ids = new Set<string>()
  for (const page of pages) {
    if (page.coverAsset) ids.add(page.coverAsset)
    if (isImageIcon(page.icon)) ids.add(page.icon.slice(-64))
    for (const blocks of [page.blocks, ...(page.versions ?? []).map(version => version.blocks)]) {
      for (const id of blockAssetIds(blocks)) ids.add(id)
    }
  }
  return ids
}

export function subtreeIds(pages: Page[], roots: string[], protectedId?: string) {
  const children = new Map<string, string[]>()
  for (const page of pages) {
    if (!page.parentId || page.id === protectedId) continue
    const siblings = children.get(page.parentId) ?? []
    siblings.push(page.id)
    children.set(page.parentId, siblings)
  }
  const included = new Set(roots)
  for (const id of included) for (const child of children.get(id) ?? []) included.add(child)
  return included
}

export function purgeTrashedPages(workspace: Workspace, ids: string[]): Workspace {
  const selected = new Set(ids)
  const roots = workspace.pages.filter(page => page.deleted && selected.has(page.id) && page.id !== workspace.homeId)
  if (!roots.length) return workspace
  const removed = subtreeIds(workspace.pages, roots.map(page => page.id), workspace.homeId)
  const pages = workspace.pages.filter(page => !removed.has(page.id)).map(page => {
    if (!page.database) return page
    const rows = page.database.rows.filter(row => !removed.has(row.pageId))
    return rows.length === page.database.rows.length ? page : revisePage(page, { ...page, database: { ...page.database, rows } })
  })
  const keptAssets = attachmentIds(pages)
  const assets = Object.fromEntries(Object.entries(workspace.assets).filter(([id]) => keptAssets.has(id)))
  // 永久删除与删除标记在同一个工作区快照提交，保存失败时两者都不生效。
  const purgedPages = mergeDeletionPages(workspace.purgedPages, deletedWorkspacePages({ ...workspace, pages: workspace.pages.filter(page => removed.has(page.id)), purgedPages: undefined }))
  return { ...workspace, pages, assets, purgedPages }
}

export function transferPages(source: Workspace, destination: Workspace, ids: string | string[], parentId: string | null) {
  const roots = selectionRoots(accessiblePages(source.pages), typeof ids === 'string' ? [ids] : ids)
  if (!roots.length || roots.some(p => p.row || p.id === source.homeId || (roots.length > 1 && !p.fileKind))) {
    throw new Error('无法移动这个页面')
  }
  const visible = accessiblePages(destination.pages)
  if (parentId !== null && !visible.some(page => page.id === parentId && !page.row && (roots[0].fileKind ? page.fileKind === 'folder' : !page.fileKind))) {
    throw new Error('目标页面已不存在')
  }
  if (roots[0].fileKind) checkFileDestination(visible, roots, parentId)
  const rootIds = new Set(roots.map(page => page.id))
  const movedIds = subtreeIds(source.pages, [...rootIds])
  if (destination.pages.some(page => movedIds.has(page.id))) throw new Error('目标空间已包含同一页面，无法合并移动')
  // 明确永久删除过的身份不能通过移动复活，也不能写出页面与删除记录重叠的快照。
  if ([...movedIds].some(id => Object.hasOwn(destination.purgedPages ?? {}, id))) {
    throw new Error('目标空间保留同一页面的永久删除记录，请先复制页面后再移动')
  }

  const subtree = source.pages.filter(page => movedIds.has(page.id))
  const remaining = source.pages.filter(page => !movedIds.has(page.id))
  const sourceAssets = { ...source.assets }
  const destinationAssets = { ...destination.assets }
  const remainingAssets = attachmentIds(remaining)
  for (const id of attachmentIds(subtree)) {
    const asset = sourceAssets[id]
    if (asset) destinationAssets[id] ??= asset
    if (!remainingAssets.has(id)) delete sourceAssets[id]
  }

  return {
    // 移动保留页面身份且允许移回，不能把可逆的位置变更记成永久删除。
    source: { ...source, starter: undefined, pages: remaining, assets: sourceAssets },
    destination: { ...destination, starter: undefined, assets: destinationAssets,
      pages: [...destination.pages, ...subtree.map(page => rootIds.has(page.id) ? revisePage(page, { ...page, parentId }) : page)] },
  }
}
