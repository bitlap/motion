import { accessiblePages, blockAssetIds, key, revisePage, type Block, type Page, type Workspace } from '../data/model'
import { remapBlockPageLinks } from '../data/page-links'
import { savePageVersion } from '../data/page-versions'

// 只重写真实的提及，不改代码块、公式、普通自定义链接的显示文本。
export function rewriteMentions(text: string, files: Map<string, Page>, freeze = false) {
  return text.replace(/(\x60+)[\s\S]*?\1|\[@(?:\\.|[^\]\\\n])*\]\(motion-page:([\w-]+)\)/g, (raw, _, id?: string) => {
    const page = id && files.get(id)
    if (!page || page.fileKind !== 'file') return raw
    const label = page.title.replace(/[\\\x60*_~\[\]<>]/g, '\\$&').replaceAll('&', '&amp;')
    return '[@' + label + '](' + (freeze ? 'motion-asset:' + page.blocks[0].asset : 'motion-page:' + id) + ')'
  })
}

export function referencedIds(blocks: Block[]) {
  const ids = new Set<string>()
  for (const b of blocks) {
    if (b.target && b.kind !== 'file') ids.add(b.target)
    if (b.kind !== 'code' && b.kind !== 'formula')
      for (const m of b.text.matchAll(/(\x60+)[\s\S]*?\1|\]\(motion-page:([\w-]+)/g)) if (m[2]) ids.add(m[2])
  }
  return ids
}

export function pinBlock(b: Block, file: Page): Block {
  return { ...b, kind: 'file', text: file.title, asset: file.blocks[0].asset, target: file.id }
}

export function freezeReferences(workspace: Workspace, files: Map<string, Page>) {
  const pages = workspace.pages.map((p) => {
    if (p.fileKind || p.deleted) return p
    const blocks = p.blocks.map((b) => {
      const file = b.kind === 'page' && b.target && files.get(b.target)
      if (file) return pinBlock(b, file)
      if (!b.text.includes('motion-page:') || b.kind === 'code' || b.kind === 'formula') return b
      const text = rewriteMentions(b.text, files, true).replace(
        /(\x60+)[\s\S]*?\1|\]\(motion-page:([\w-]+)\)/g,
        (raw, _, id) => {
          const asset = files.get(id)?.blocks[0]?.asset
          return asset ? '](motion-asset:' + asset + ')' : raw
        },
      )
      return text === b.text ? b : { ...b, text }
    })
    return blocks.every((b, i) => b === p.blocks[i]) ? p : revisePage(p, { ...savePageVersion(p), blocks })
  })
  return { ...workspace, pages }
}

// 新空间、单篇恢复和文档包导入需要独立页面身份，保留块锚点和原有内部关联。
export function copyPages(pages: Page[], ids = new Map(pages.map((p) => [p.id, key()]))) {
  const remap = (b: Block) => (b.kind === 'code' ? b : remapBlockPageLinks(b, ids))
  return pages.map((p) => ({
    ...p,
    id: ids.get(p.id)!,
    parentId: (p.parentId && ids.get(p.parentId)) || null,
    row: p.parentId && ids.has(p.parentId) ? p.row : undefined,
    blocks: p.blocks.map(remap),
    syncConflict: undefined,
    versions: p.versions?.map((v) => ({ ...v, blocks: v.blocks.map(remap) })),
    database: p.database && {
      ...p.database,
      rows: p.database.rows.flatMap((row) => (ids.has(row.pageId) ? [{ ...row, pageId: ids.get(row.pageId)! }] : [])),
    },
  }))
}

export function subset(workspace: Workspace, root: string, children = true) {
  const visible = accessiblePages(workspace.pages)
  const first = visible.find((p) => p.id === root)
  if (!first) throw new Error('无法打开页面')
  const byParent = new Map<string, Page[]>()
  for (const page of visible)
    if (page.parentId) {
      if (!byParent.has(page.parentId)) byParent.set(page.parentId, [])
      byParent.get(page.parentId)!.push(page)
    }
  const pages = [first],
    seen = new Set([root])
  for (const parent of pages)
    for (const page of byParent.get(parent.id) ?? []) {
      if (!seen.has(page.id) && (children || page.row)) {
        seen.add(page.id)
        pages.push(page)
      }
    }
  return pages
}

export function usedAssets(pages: Page[], includeHistory: boolean) {
  const ids = new Set<string>()
  for (const p of pages) {
    if (p.coverAsset) ids.add(p.coverAsset)
    for (const blocks of [p.blocks, ...(includeHistory ? (p.versions?.map((v) => v.blocks) ?? []) : [])]) {
      for (const id of blockAssetIds(blocks, includeHistory)) ids.add(id)
    }
  }
  return ids
}
