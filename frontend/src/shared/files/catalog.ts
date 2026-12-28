import { selectionRoots } from '../workspace/navigation/page-tree'
import { accessiblePages, block, blockAssetIds, newPage, revisePage, type Asset, type Page, type Workspace } from '../data/model'
import { savePageVersion } from '../data/page-versions'
import { referencedIds } from './references'
import { MAX_FILE } from './parts'

export type Entry = { path: string[]; id: string | null; size: number; parts?: string[] | null; type?: string }
const normalized = (name: string) => name.normalize('NFC').toLowerCase()
export function filename(value: string) {
  const name = value.trim()
  if (!name || name === '.' || name === '..' || /[\x00-\x1f/\\]/.test(name)) throw new Error('文件名无效')
  return name
}

function uniqueName(names: Set<string>, parentId: string | null, original: string, dir: boolean) {
  const dot = dir ? -1 : original.lastIndexOf('.')
  let name = original
  let counter = 1
  while (names.has(JSON.stringify([parentId, normalized(name)]))) {
    const suffix = ' (' + ++counter + ')'
    name = dot > 0 ? original.slice(0, dot) + suffix + original.slice(dot) : original + suffix
  }
  names.add(JSON.stringify([parentId, normalized(name)]))
  return name
}

export function insertFiles(workspace: Workspace, parent: string | null, entries: Entry[]) {
  const visible = accessiblePages(workspace.pages)
  if (parent && !visible.some(p => p.id === parent && p.fileKind === 'folder')) throw new Error('目标文件夹已变化')
  const names = new Set(visible.filter(p => p.fileKind).map(p => JSON.stringify([p.parentId, normalized(p.title)])))
  const dirs = new Map<string, string>()
  const pages = [...workspace.pages]
  const assets = { ...workspace.assets }
  for (const entry of entries) {
    if (!entry.path.length || entry.path.length > 256 || entry.size > MAX_FILE) throw new Error('文件记录无效')
    let parentId = parent
    for (const [i, part] of entry.path.entries()) {
      const dir = i < entry.path.length - 1 || !entry.id
      const path = JSON.stringify(entry.path.slice(0, i + 1))
      if (dir && dirs.has(path)) { parentId = dirs.get(path)!; continue }
      const original = filename(part)
      const name = uniqueName(names, parentId, original, dir)
      const page = newPage(parentId, name, dir ? 'folder' : 'attachment')
      page.fileKind = dir ? 'folder' : 'file'
      page.blocks = []
      if (dir) {
        dirs.set(path, page.id)
        parentId = page.id
      } else if (entry.id) {
        assets[entry.id] ??= { name, size: entry.size, type: entry.type || 'application/octet-stream', ...(entry.parts && { parts: entry.parts }) }
        page.blocks.push({ ...block('file', name), asset: entry.id })
      }
      pages.push(page)
    }
  }
  return { ...workspace, pages, assets }
}

export function changeFile(workspace: Workspace, target: Page, patch: Partial<Page>, content?: { id: string; asset: Asset }) {
  const visible = accessiblePages(workspace.pages)
  const page = visible.find(p => p.id === target.id)
  if (!page?.fileKind || (content && page.blocks[0]?.asset !== target.blocks[0]?.asset)) throw new Error('文件已变化，请重新打开')
  if (patch.title && visible.some(p => p.fileKind && p.id !== page.id && p.parentId === page.parentId &&
      normalized(p.title) === normalized(patch.title!))) throw new Error('已存在同名文件或文件夹')
  const next = { ...page, ...patch }
  if (content) {
    next.blocks = [{ ...page.blocks[0], text: next.title, asset: content.id }]
    next.versions = savePageVersion(page).versions
  }
  if (patch.title && page.fileKind === 'file') next.blocks = [{ ...next.blocks[0], text: patch.title }]
  return { ...workspace, pages: workspace.pages.map(p => p === page ? revisePage(page, next) : p),
    assets: content ? { ...workspace.assets, [content.id]: workspace.assets[content.id] ?? content.asset } : workspace.assets }
}

export function favoriteFiles(workspace: Workspace, ids: string[], favorite: boolean) {
  const selected = new Set(ids)
  const targets = accessiblePages(workspace.pages).filter(page => page.fileKind && selected.has(page.id))
  if (targets.length !== selected.size) throw new Error('资料库已变化，请重新选择')
  return { ...workspace, pages: workspace.pages.map(page => selected.has(page.id) && !!page.favorite !== favorite
    ? revisePage(page, { ...page, favorite }) : page) }
}

export function reference(page: Page, fixed: boolean) {
  return fixed && page.fileKind === 'file'
    ? { ...block('file', page.title), target: page.id, asset: page.blocks[0].asset }
    : { ...block('page', page.title), target: page.id, ...(page.fileKind === 'file' && { fileDisplay: 'card' as const }) }
}

export type Source = { page: Page; blockId?: string }
export function sources(pages: Page[]) {
  const pinned = new Map<string, Source[]>()
  const links = new Map<string, Source[]>()
  const attachments = new Map<string, Source[]>()
  function add(index: Map<string, Source[]>, id: string, source: Source) {
    const list = index.get(id) ?? []
    if (list.at(-1)?.page.id !== source.page.id) list.push(source)
    index.set(id, list)
  }
  for (const page of pages) {
    if (page.fileKind) continue
    if (page.coverAsset) add(attachments, page.coverAsset, { page })
    for (const item of page.blocks) {
      const source = { page, blockId: item.id }
      if (item.kind === 'file' && item.target) add(pinned, item.target, source)
      for (const id of referencedIds([item])) add(links,id,source)
      for (const id of blockAssetIds([item], false)) add(attachments, id, source)
    }
  }
  return { links, attachments, pinned }
}

// 只复制当前文件树与内容引用。历史、回收站、收藏和草稿仍属于原文件。
export function duplicateFiles(workspace: Workspace, ids: string[], destination?: string | null) {
  const visible = accessiblePages(workspace.pages)
  const roots = selectionRoots(visible, ids)
  if (!roots.length || roots.some(page => !page.fileKind)) throw new Error('资料库已变化，请重新选择')
  if (destination && !visible.some(p => p.id === destination && p.fileKind === 'folder')) throw new Error('目标文件夹已变化')
  const children = new Map<string, Page[]>()
  const names = new Set<string>()
  for (const p of visible) {
    if (!p.fileKind) continue
    names.add(JSON.stringify([p.parentId, normalized(p.title)]))
    if (!p.parentId) continue
    if (!children.has(p.parentId)) children.set(p.parentId, [])
    children.get(p.parentId)!.push(p)
  }
  const pages = [...workspace.pages]
  const queue = roots.map(page => ({ page, parentId: destination === undefined ? page.parentId : destination }))
  for (const { page, parentId } of queue) {
    const folder = page.fileKind === 'folder'
    const name = uniqueName(names, parentId, page.title, folder)
    const copy = newPage(parentId, name, page.icon)
    copy.fileKind = page.fileKind
    copy.blocks = folder ? [] : [{ ...block('file', name), asset: page.blocks[0].asset }]
    pages.push(copy)
    for (const child of children.get(page.id) ?? []) queue.push({ page: child, parentId: copy.id })
  }
  return { ...workspace, pages }
}
