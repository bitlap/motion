import { strToU8 } from 'fflate'
import { accessiblePages, type Page, type Workspace } from '../model'
import { blobBuffer, readAsset } from '../storage'
import { collectFile, physicalIds, verifyFile } from '../../files/parts'
import { referencedIds, rewriteMentions, subset, usedAssets } from '../../files/references'
import { pageExportName, pageMarkdown, zipFiles } from './archive'

export type Format = 'md' | 'html' | 'package'
export type ExportOptions = { format: Format; children: boolean; attachments: boolean; files: boolean; hierarchy: boolean }
export const defaults: ExportOptions = { format: 'md', children: false, attachments: true, files: true, hierarchy: true }

export function exportPlan(page: Page, workspace: Workspace, options: ExportOptions) {
  const docs = subset(workspace, page.id, options.children)
  const visible = new Map(accessiblePages(workspace.pages).map((p) => [p.id, p]))
  const targets = new Map<string, Page>()
  const missing = new Set<string>()
  const assets = new Set<string>()
  const packed = options.format === 'package'
  const names = new Map<string, string>()
  for (const doc of docs) {
    for (const id of referencedIds(doc.blocks)) {
      const target = visible.get(id)
      if (!target)
        missing.add(doc.blocks.find((b) => b.target === id || b.text.includes('motion-page:' + id))?.text.slice(0, 80) || id)
      if (target?.fileKind === 'file') targets.set(id, target)
    }
    for (const b of doc.blocks) if (b.kind === 'file' && b.asset && b.text) names.set(b.asset, b.text)
  }
  if (options.files || packed)
    for (const f of targets.values()) {
      const id = f.blocks[0].asset!
      assets.add(id)
      names.set(id, f.title)
    }
  if (options.attachments || packed)
    for (const id of usedAssets(
      docs.map((p) => ({ ...p, versions: undefined })),
      packed,
    ))
      assets.add(id)
  let size = 0
  for (const id of assets) {
    if (!workspace.assets[id]) missing.add(names.get(id) ?? id)
    else size += workspace.assets[id].size
  }
  return { docs, targets, assets, size, missing: [...missing], names }
}

function safeName(value: string) {
  const name = value
    .normalize('NFC')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
    .replace(/^[. ]+|[. ]+$/g, '')
  return /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(name) ? '_' + name : name || 'Motion'
}
function relative(from: string, to: string) {
  const dirs = from.split('/').slice(0, -1)
  const target = to.split('/')
  while (dirs.length && dirs[0] === target[0]) {
    dirs.shift()
    target.shift()
  }
  return (
    '../'.repeat(dirs.length) +
    target.map((s) => encodeURIComponent(s).replaceAll('(', '%28').replaceAll(')', '%29')).join('/')
  )
}

export async function portableExport(page: Page, workspace: Workspace, options: ExportOptions = defaults) {
  const { docs, targets, assets, names, size } = exportPlan(page, workspace, options)
  const packed = options.format === 'package'
  const out: Record<string, Uint8Array> = Object.create(null)
  const used = new Set<string>()
  const reserve = (dir: string, name: string) => {
    const base = safeName(name)
    let path = dir + base
    let n = 1
    while (used.has(path.toLowerCase())) path = dir + base.replace(/(\.[^.]*)?$/, ' (' + ++n + ')$1')
    used.add(path.toLowerCase())
    return path
  }
  const paths = new Map<string, string>()
  const pages = new Map<string, string>()
  const filename = pageExportName(page)
  if (size > 240 * 1024 ** 2) throw new Error('导出内容过大，请使用空间备份或减少附件')
  if (packed) {
    // 文档包仅携带选中的内容和引用文件，不打包其他笔记、修订记录或删除标记。
    const snapshot: Workspace = {
      version: 1,
      homeId: page.id,
      pages: [...docs, ...targets.values()].map((p) => ({
        ...p,
        versions: undefined,
        parentId: p.id === page.id || p.fileKind ? null : p.parentId,
      })),
      assets: Object.fromEntries([...assets].map((id) => [id, workspace.assets[id]])),
    }
    if (Object.values(snapshot.assets).some((a) => !a)) throw new Error('附件不可用')
    out['motion-document.json'] = strToU8(JSON.stringify(snapshot))
    if (out['motion-document.json'].length + size > 250 * 1024 ** 2)
      throw new Error('导出内容过大，请使用空间备份或减少附件')
    for (const id of physicalIds(snapshot)) out['assets/' + id] = await readAsset(id)
    for (const [id, asset] of Object.entries(snapshot.assets))
      await verifyFile(id, asset, async (part) => out['assets/' + part])
  } else {
    for (const id of assets) {
      const asset = workspace.assets[id]
      if (!asset) throw new Error('附件不可用')
      const path = reserve(asset.type.startsWith('image/') ? 'images/' : 'attachments/', names.get(id) || asset.name)
      out[path] = await collectFile(id, asset, 256 * 1024 ** 2, readAsset)
      paths.set(id, path)
    }
    for (const doc of docs) {
      const parent = doc.parentId && pages.get(doc.parentId)
      const dir = options.hierarchy && parent ? parent.slice(0, parent.lastIndexOf('.')) + '/' : ''
      pages.set(doc.id, reserve(dir, pageExportName(doc) + '.' + options.format))
    }
    for (const doc of docs) {
      const from = pages.get(doc.id)!
      const link = (id: string, path?: string) => (path ? relative(from, path) : 'motion-page:' + id)
      const data = {
        ...doc,
        blocks: doc.blocks.map((b) =>
          b.kind === 'code' || b.kind === 'formula' ? b : { ...b, text: rewriteMentions(b.text, targets) },
        ),
      }
      let source = pageMarkdown(data, workspace, {
        page: (id) =>
          link(id, pages.get(id) ?? (options.files ? paths.get(targets.get(id)?.blocks[0].asset ?? '') : undefined)),
        asset: (id) => (paths.has(id) ? relative(from, paths.get(id)!) : 'motion-asset:' + id),
      })
      for (const child of docs)
        if (child.parentId === doc.id && !child.row) {
          source += '\n[' + child.title.replace(/[\\[\]]/g, '\\$&') + '](' + relative(from, pages.get(child.id)!) + ')\n'
        }
      out[from] = strToU8(options.format === 'html' ? (await import('./html')).renderHtml(source, doc.title) : source)
    }
    if (Object.keys(out).length === 1)
      return {
        filename: pages.get(page.id)!,
        blob: new Blob([blobBuffer(out[pages.get(page.id)!])], {
          type: options.format === 'html' ? 'text/html;charset=utf-8' : 'text/markdown;charset=utf-8',
        }),
      }
  }
  return {
    filename: filename + (packed ? '.motion.zip' : '.zip'),
    blob: new Blob([blobBuffer(await zipFiles(out))], { type: 'application/zip' }),
  }
}
