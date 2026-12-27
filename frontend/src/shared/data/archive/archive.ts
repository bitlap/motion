import { collectFile, physicalIds, validateFiles, verifyFile } from '../../files/parts'
import { remarkMath } from '../../editor/text/remark-math'
import { codeInfo, readCodeMeta } from '../../editor/code/code-meta'
import { editableBlocks } from '../../editor/text/markdown-input'
import { imageType } from '../image-type'
import type { NotionSource } from './notion-repair'
import { listLayout, maxListDepth, sameColumn } from '../../editor/blocks/list-layout'
import { validDeletionPages } from '../../sync/deletions'
import { translate } from '../../i18n'
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import { block, blockAssetIds, codeBlockHeight, expandLegacyToggles, isImageCrop, isListKind, isTextColor, listStart, newPage, titleOf, type Asset, type Block, type Field, type Page, type Row, type Workspace } from '../model'
import { boardFence, emptyBoard, isBoard, parseBoard } from '../board'
import { blobBuffer, hashAsset, readAsset, safeAssetId } from '../storage'
import { blockMarkdownSource, createSheetBlock, maxImportedSheetCells, sheetValues } from '../../sheet/sheet'
import { isSheetData } from '../../sheet/sheet-validation'
import { parseDelimited, writeDelimited } from './delimited'
import { validDatabaseFormats } from '../cell-format'

const parser = unified().use(remarkParse).use(remarkGfm)
const formulaParser = unified().use(remarkParse).use(remarkGfm).use(remarkMath)
const limit = 256 * 1024 * 1024
const types: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  avif: 'image/avif', svg: 'image/svg+xml', bmp: 'image/bmp', ico: 'image/x-icon', pdf: 'application/pdf',
  mp4: 'video/mp4', mp3: 'audio/mpeg', csv: 'text/csv', txt: 'text/plain', zip: 'application/zip',
}

function untangleZip(bytes: Uint8Array, budget: { bytes: number }) {
  // fflate's async helpers create blob: workers, blocked by the desktop CSP.
  try {
    return unzipSync(bytes, {
      filter(file) {
        budget.bytes += file.originalSize
        return budget.bytes <= limit && !file.name.endsWith('/')
      },
    })
  } catch { throw new Error('无法打开 ZIP，请检查导出包是否完整') }
  finally { if (budget.bytes > limit) throw new Error('解压内容超过 256 MB，请分批导入') }
}

const normalized = (value: string) => value.replace(/\\/g, '/').normalize('NFC')
const basename = (path: string) => path.split('/').at(-1) ?? path
const dirname = (path: string) => path.slice(0, Math.max(path.lastIndexOf('/'), 0))
const withoutExtension = (path: string) => path.replace(/\.[^.\/]+$/, '')
const baseStem = (path: string) => withoutExtension(path).replace(/_all$/i, '')
const sourceId = (path: string) => baseStem(basename(path)).match(/ ([a-f\d]{32})$/i)?.[1]?.toLowerCase()
const titleFromPath = (path: string) => baseStem(basename(path)).replace(/ [a-f\d]{32}$/i, '') || '未命名页面'
const ignoreFile = (path: string) => path.split('/').some(part => part === '__MACOSX' || part === '.DS_Store')

function notionFolderParents(byPath: Map<string, Page>) {
  const directories = new Set(Array.from(byPath.keys(), dirname))
  const candidates = new Map<string, Set<Page>>()
  for (const [path, page] of byPath) {
    const id = sourceId(path)
    if (!id) continue
    const title = titleFromPath(path)
    // Notion 目录名可能省略完整 ID，仅用短 ID 区分重名页面。
    const titles = /\.csv$/i.test(path) && title === 'Untitled Database' ? [title, 'Untitled'] : [title]
    const plain = titles.map(name => [dirname(path), name].filter(Boolean).join('/'))
    const suffix = `${id.slice(0, 4)}-${id.slice(-4)}`
    const identified = plain.map(folder => `${folder} ${suffix}`).filter(folder => directories.has(folder))
    for (const folder of identified.length ? identified : plain.filter(folder => directories.has(folder))) {
      const pages = candidates.get(folder) ?? new Set<Page>()
      pages.add(page)
      candidates.set(folder, pages)
    }
  }
  const parents = new Map<string, Page>()
  for (const [folder, pages] of candidates) {
    if (pages.size === 1) parents.set(folder, pages.values().next().value!)
  }
  return parents
}

function safePath(path: string) {
  return path.split('/').reduce<string[]>((segments, part) => {
    if (part === '..') segments.pop()
    else if (part && part !== '.') segments.push(part)
    return segments
  }, []).join('/')
}

function decodePath(path: string) {
  try { return decodeURIComponent(path) } catch { return path }
}

export function parseCSV(text: string, maxGridCells?: number): string[][] {
  return parseDelimited(text.replace(/^\uFEFF/, ''), ',', maxGridCells)
}

function documentBlocks(source: string, page: Page) {
  const root = (page.id.startsWith('notion-') ? parser : formulaParser).parse(source)
  const blocks: Block[] = []
  for (const [index, node] of root.children.entries()) {
    const raw = source.slice(node.position?.start.offset, node.position?.end.offset)
    if (node.type === 'heading') {
      const text = raw.replace(/^#{1,6}\s+/, '').replace(/\n[=-]+$/, '')
      if (index === 0 && node.depth === 1) {
        page.title = text
      } else {
        blocks.push(block(node.depth === 1 ? 'h1' : node.depth === 2 ? 'h2' : 'h3', text))
      }
    } else if (node.type === 'paragraph' && node.children.length === 1 && node.children[0].type === 'image') {
      const image = node.children[0]
      if (image.url.startsWith('motion-asset:')) {
        blocks.push({ ...block('image', image.alt ?? ''), asset: image.url.slice(13) })
      } else {
        blocks.push(block('markdown', raw))
      }
    } else if (node.type === 'code') {
      const board = node.lang === boardFence ? parseBoard(node.value) : undefined
      blocks.push(board ? { ...block('board'), board } : { ...block('code', node.value), extra: node.lang ?? '', ...readCodeMeta(node.meta) })
    } else if (node.type === 'thematicBreak') {
      blocks.push(block('divider'))
    } else {
      blocks.push(block(node.type === 'paragraph' ? 'text' : 'markdown', raw))
    }
  }
  return blocks.length ? blocks : [block()]
}

export type ImportSource = 'standard' | 'feishu'
export type CsvTarget = 'sheet' | 'database'
type ImportedLink = { from: string; url: string; target?: string }
export type ImportResult = {
  notion?: NotionSource
  pages: Page[]; assets: Record<string, Asset>; documents: number; warnings: string[]; snapshot?: Workspace
  restoreFiles?: (save: (id: string, bytes: Uint8Array) => Promise<void>) => Promise<void>
  source: ImportSource; assetFiles: Map<string, Uint8Array>; localLinks: number; externalLinks: number; links: ImportedLink[]
}

// 原 ZIP 仍按原规则导入。大型桌面备份只预读清单，用户确认后逐片校验和恢复。
async function readLargeBackup(file: File): Promise<ImportResult> {
  const bad = () => new Error('Motion 备份内有缺失或损坏的附件')
  const header = new DataView(await file.slice(0, 12).arrayBuffer())
  if (header.byteLength !== 12 || await file.slice(0, 8).text() !== 'MOTION01') throw bad()
  const length = header.getUint32(8, true)
  if (length > limit || length + 12 > file.size) throw bad()
  const snapshot = readSnapshot(await file.slice(12, 12 + length).text())
  async function restoreFiles(save: (id: string, bytes: Uint8Array) => Promise<void>) {
    const chunks = new Map<string, Blob>()
    let offset = 12 + length
    for (const part of [...physicalIds(snapshot)].sort()) {
      if (offset + 8 > file.size) throw bad()
      const size = Number(new DataView(await file.slice(offset, offset + 8).arrayBuffer()).getBigUint64(0, true))
      offset += 8
      if (size > limit || offset + size > file.size) throw bad()
      chunks.set(part, file.slice(offset, offset + size))
      offset += size
    }
    if (offset !== file.size) throw bad()
    const saved = new Set<string>()
    for (const [id, asset] of Object.entries(snapshot.assets)) {
      await verifyFile(id, asset, async (part, size) => {
        const chunk = chunks.get(part)
        if (!chunk || chunk.size !== size) throw bad()
        const bytes = new Uint8Array(await chunk.arrayBuffer())
        if (!saved.has(part)) {
          if (await hashAsset(bytes) !== part) throw bad()
          await save(part, bytes)
          saved.add(part)
        }
        return bytes
      })
    }
  }
  return { pages: snapshot.pages, assets: snapshot.assets, documents: snapshot.pages.length, warnings: [], snapshot,
    source: 'standard', assetFiles: new Map(), restoreFiles, localLinks: 0, externalLinks: 0, links: [] }
}

export async function importArchive(file: File, source: ImportSource = 'standard', csvTarget: CsvTarget = 'sheet', notionHtml?: File): Promise<ImportResult> {
  if (/\.motion$/i.test(file.name)) return readLargeBackup(file)
  if (file.size > limit) throw new Error('文件超过 256 MB，请分批导入')
  const input = new Uint8Array(await file.arrayBuffer())
  const standaloneCsv = /\.csv$/i.test(file.name)
  const xlsx = /\.xlsx$/i.test(file.name)
  if (xlsx || (standaloneCsv && csvTarget === 'sheet')) {
    const title = withoutExtension(basename(normalized(file.name)))
    const contentHash = await hashAsset(input)
    const workbook = xlsx ? await (await import('./xlsx')).readXlsx(input) : {
      sheets: [{ name: title, rows: parseCSV(new TextDecoder('utf-8', { ignoreBOM: true }).decode(input), maxImportedSheetCells) }], warnings: [],
    }
    // 沿用 CSV 的导入 ID，以便识别已有页面。
    const prefix = xlsx ? `xlsx-${contentHash}` : `sheet-${await hashAsset(strToU8(`${title}:${contentHash}`))}`
    const pages = workbook.sheets.map(({ name, rows }, index) => ({
      ...newPage(null, name === title || !title ? name : `${title} · ${name}`, 'sheet'),
      id: xlsx ? `${prefix}-${index + 1}` : prefix, sheet: true, blocks: [createSheetBlock(rows)],
    }))
    return { pages, assets: {}, documents: pages.length, warnings: workbook.warnings, source, assetFiles: new Map(),
      localLinks: 0, externalLinks: 0, links: [] }
  }
  const files = new Map<string, Uint8Array>()
  const assetFiles = new Map<string, Uint8Array>()
  const budget = { bytes: 0 }

  async function expand(bytes: Uint8Array, depth = 0) {
    const entries = await untangleZip(bytes, budget)
    const names = Object.keys(entries).filter(path => !ignoreFile(path))
    const wrapper = names.length > 0 && names.every(name => /(?:^|\/)Export-[^/]+(?:-Part-\d+)?\.zip$/i.test(name))
    for (const name of names) {
      if (wrapper && depth < 2) await expand(entries[name], depth + 1)
      else files.set(safePath(normalized(name)), entries[name])
    }
  }

  if (/\.zip$/i.test(file.name)) await expand(input)
  else if (/\.(md|csv)$/i.test(file.name)) files.set(normalized(file.name), input)
  else throw new Error('请选择 XLSX、CSV、Markdown 或 ZIP 文件')

  const packed = files.get('motion.json')
  if (packed) {
    const snapshot = readSnapshot(strFromU8(packed))
    const attachments = await Promise.all([...physicalIds(snapshot)].map(async id => {
      const bytes = files.get(`assets/${id}`)
      if (!bytes || await hashAsset(bytes) !== id) throw new Error('Motion 备份内有缺失或损坏的附件')
      return [id, bytes] as const
    }))
    for (const [id, bytes] of attachments) assetFiles.set(id, bytes)
    for (const [id, asset] of Object.entries(snapshot.assets)) {
      if (asset.parts) await verifyFile(id, asset, async part => assetFiles.get(part)!)
    }
    return { pages: snapshot.pages, assets: snapshot.assets, documents: snapshot.pages.length, warnings: [], snapshot,
      source, assetFiles, localLinks: 0, externalLinks: 0, links: [] }
  }

  const paths = Array.from(files.keys()).filter(path => /\.(md|csv)$/i.test(path))
  if (!paths.length) throw new Error(source === 'feishu'
    ? '包内没有 Markdown，请从飞书下载 Markdown 文件'
    : '包内没有 Markdown 或 CSV，请用 Notion 的 Markdown & CSV 格式重新导出')
  const warnings = new Set<string>()
  const byPath = new Map<string, Page>()
  const byId = new Map<string, Page>()
  const byStem = new Map<string, Page>()
  const assetIds = new Map<string, string>()
  const assets: Record<string, Asset> = {}
  const links = new Map<string, ImportedLink>()
  let localLinks = 0
  let externalLinks = 0

  for (const path of paths) {
    const csv = /\.csv$/i.test(path)
    const original = source === 'standard' ? sourceId(path) : undefined
    const id = original ? `notion-${original}` : `${source === 'feishu' ? 'feishu' : 'import'}-${await hashAsset(strToU8(baseStem(path)))}`
    const existing = byId.get(id)
    const page = existing ?? { ...newPage(null, titleFromPath(path), csv ? 'database' : 'file'), id }
    if (csv) page.icon = 'database'
    byId.set(id, page)
    byPath.set(path, page)
    byStem.set(baseStem(path), page)
  }
  const byFolder = notionFolderParents(byPath)
  if (source === 'feishu') {
    const folders = new Set<string>()
    for (const path of paths) {
      for (let folder = dirname(path); folder; folder = dirname(folder)) folders.add(folder)
    }
    for (const folder of [...folders].sort((a, b) => a.length - b.length)) {
      if (byStem.has(folder)) continue
      const parent = byStem.get(dirname(folder))
      const id = `feishu-folder-${await hashAsset(strToU8(folder))}`
      const page = { ...newPage(parent?.id ?? null, basename(folder), 'folder'), id }
      byStem.set(folder, page)
      byId.set(id, page)
    }
  }

  for (const [path, bytes] of files) {
    if (byPath.has(path) || /(?:^|\/)index\.html$/i.test(path)) continue
    const id = await hashAsset(bytes)
    const name = basename(path)
    const type = types[name.split('.').at(-1)?.toLowerCase() ?? ''] ?? 'application/octet-stream'
    assetIds.set(path, id)
    if (!assets[id]) {
      assetFiles.set(id, bytes)
      assets[id] = { name, type, size: bytes.byteLength }
    }
  }

  function recordLink(path: string, url: string, target?: string) {
    if (source === 'feishu') links.set(JSON.stringify([path, url]), { from: path, url, target })
  }

  function localize(url: string, path: string, image: boolean) {
    const isRemote = /^(?:https?:)?\/\//i.test(url)
    const destination = normalized(decodePath(url.split(/[?#]/)[0]))
    const relative = safePath(`${dirname(path)}/${destination}`)
    if (!isRemote && destination) {
      const other = byPath.get(relative) ?? byPath.get(destination) ?? byStem.get(baseStem(relative))
      if (other && !image) {
        localLinks++
        recordLink(path, url, other.id)
        if (source === 'feishu' && url.includes('#')) warnings.add(translate('链接已定位到页面，请检查标题锚点 {0}（{1}）', url, basename(path)))
        return `motion-page:${other.id}`
      }
      const asset = assetIds.get(relative) ?? assetIds.get(destination)
      if (asset) return `motion-asset:${asset}`
      if (/\.(md|csv|pdf|png|jpg|jpeg|gif|webp)$/i.test(destination) || image ||
          (source === 'feishu' && !/^[a-z][a-z\d+.-]*:/i.test(destination))) {
        warnings.add(translate('找不到 {0}（{1}）', url, basename(path)))
      }
    }
    if (isRemote && /(?:^\/\/|^https?:\/\/)(?:[^/]+\.)?notion\.(?:so|site)\//i.test(url)) {
      const original = destination.match(/([a-f\d]{32})(?:\/)?$/i)?.[1]?.toLowerCase()
      if (original && byId.has(`notion-${original}`)) {
        localLinks++
        return `motion-page:notion-${original}`
      }
      warnings.add(translate('保留 Notion 链接 {0}（{1}）', url, basename(path)))
    }
    if (image && isRemote) warnings.add(translate('保留外部图片 {0}（{1}）', url, basename(path)))
    if (isRemote) {
      externalLinks++
      recordLink(path, url)
      if (!image && source === 'feishu' && /^(?:https?:)?\/\/(?:[^/]+\.)?(?:feishu\.cn|larksuite\.com)\//i.test(url)) {
        warnings.add(translate('保留飞书链接 {0}（{1}）', url, basename(path)))
      }
    }
    return url
  }

  for (const [path, page] of byPath) {
    const folder = dirname(path)
    const parent = byStem.get(folder) ?? byFolder.get(folder)
    if (parent && parent.id !== page.id) page.parentId = parent.id
    if (!/\.md$/i.test(path)) continue
    const source = strFromU8(files.get(path)!).replace(/^\uFEFF/, '')
    const root = (page.id.startsWith('notion-') ? parser : formulaParser).parse(source)
    const replacements: { start: number; end: number; text: string }[] = []
    function visit(node: typeof root | import('mdast').RootContent | import('mdast').PhrasingContent) {
      if ((node.type === 'link' || node.type === 'image' || node.type === 'definition') && node.position) {
        const url = localize(node.url, path, node.type === 'image')
        if (url !== node.url) {
          const start = node.position.start.offset!
          const end = node.position.end.offset!
          const raw = source.slice(start, end)
          let rewritten = raw
          if (node.type === 'definition') rewritten = raw.replace(/(:\s*)(?:<[^>]+>|\S+)/, `$1${url}`)
          else {
            const target = raw.lastIndexOf('](')
            if (target >= 0) rewritten = raw.slice(0, target + 2) + url + ')'
          }
          replacements.push({ start, end, text: rewritten })
          return
        }
      }
      if ('children' in node) for (const child of node.children) visit(child as import('mdast').RootContent)
    }
    visit(root)
    let rewritten = source
    for (const replacement of replacements.sort((a, b) => b.start - a.start)) {
      rewritten = rewritten.slice(0, replacement.start) + replacement.text + rewritten.slice(replacement.end)
    }
    page.blocks = documentBlocks(rewritten, page)
  }

  const databases = new Map<string, string>()
  for (const path of paths.filter(path => /\.csv$/i.test(path))) {
    const id = byPath.get(path)!.id
    const previous = databases.get(id)
    if (!previous || /_all\.csv$/i.test(path)) databases.set(id, path)
  }
  const blankRows = new Map<string, number[]>()
  for (const [id, path] of databases) {
    const page = byId.get(id)!
    let table: string[][]
    try { table = parseCSV(strFromU8(files.get(path)!)) } catch (error) {
      if (standaloneCsv) throw error
      warnings.add(`${basename(path)}：${(error as Error).message}`)
      continue
    }
    const [header = [], ...records] = table
    const fields: Field[] = header.slice(1).map((name, index) => {
      const values = records.map(row => row[index + 1]?.trim()).filter(Boolean)
      const kind = values.length && values.every(value => /^\d{4}-\d{2}-\d{2}$/.test(value))
        ? 'date'
        : /状态|status|stage/i.test(name) ? 'select' : 'text'
      return { id: `field-${index}`, name: name || `字段 ${index + 1}`, kind, ...(kind === 'select' ? { options: [...new Set(values)] } : {}) }
    })
    const children = Array.from(byId.values()).filter(child => child.parentId === page.id && child.icon !== 'database')
    const used = new Set<string>()
    const rows: Row[] = []
    for (const [index, cells] of records.entries()) {
      if (!cells.some(Boolean)) {
        if (cells.length === header.length && id.startsWith('notion-')) {
          const empty = blankRows.get(id) ?? []
          empty.push(index)
          blankRows.set(id, empty)
        }
        continue
      }
      const matched = children.find(child => child.title.trim() === cells[0]?.trim() && !used.has(child.id))
      const row = matched ?? { ...newPage(page.id, cells[0]), id: `${id}-row-${index}` }
      row.row = true
      used.add(row.id)
      byId.set(row.id, row)
      rows.push({ pageId: row.id, values: Object.fromEntries(fields.map((field, column) => [field.id, cells[column + 1] ?? ''])) })
    }
    page.database = { fields, rows, view: 'table' }
  }
  let pages = Array.from(byId.values())
  let notion: NotionSource | undefined
  if (source === 'standard' && pages.some(page => page.id.startsWith('notion-'))) {
    const { repairNotion } = await import('./notion-repair')
    for (const [id, bytes] of assetFiles) {
      const type = imageType(bytes)
      if (type && assets[id].type === 'application/octet-stream') assets[id].type = type
    }
    notion = { pages, assets, blankRows }
    if (notionHtml) {
      if (notionHtml.size > limit) throw new Error('文件超过 256 MB，请分批导入')
      const { notionLayout } = await import('./notion-html')
      const layouts = new Map()
      files.clear()
      await expand(new Uint8Array(await notionHtml.arrayBuffer()))
      for (const [path, bytes] of files) {
        if (!/\.html$/i.test(path)) continue
        const id = 'notion-' + sourceId(path)
        if (!byId.has(id)) continue
        const layout = notionLayout(strFromU8(bytes))
        if (layout.iconPath) {
          const iconPath = safePath(dirname(path) + '/' + normalized(layout.iconPath))
          const image = files.get(iconPath)
          const type = image && imageType(image)
          if (image && type) {
            const hash = await hashAsset(image)
            assets[hash] ??= { name: basename(iconPath), type, size: image.length }
            assetFiles.set(hash, image)
            layout.icon = `image:${type.slice(6)}:${hash}`
          }
        }
        for (const column of layout.columns.flat()) {
          for (const anchor of column) {
            if (!anchor.image) continue
            const image = files.get(safePath(dirname(path) + '/' + normalized(anchor.image)))
            anchor.image = image ? await hashAsset(image) : undefined
          }
        }
        layouts.set(id, layout)
      }
      if (!layouts.size) throw new Error('HTML 包中没有匹配的 Notion 页面')
      notion.layouts = layouts
    }
    pages = repairNotion({ version: 1, homeId: pages[0].id, pages, assets }, notion, true).workspace.pages
  }
  pages = pages.map(page => ({ ...page, blocks: editableBlocks(page.blocks) }))
  return { pages, notion, assets, documents: paths.length, warnings: Array.from(warnings),
    source, assetFiles, localLinks, externalLinks, links: [...links.values()].map(link => ({
      ...link, target: link.target ? titleOf(byId.get(link.target)) : undefined,
    })) }
}

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)

function validBlock(value: unknown) {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.text !== 'string') return false
  const length = value.text.length
  const { color, colors, column, board, codeHeight, codeWrap, imageWidth, imageCaption, imageAlign, imageOriginal, imageCrop, databaseView } = value
  return (color === undefined || isTextColor(color)) && (colors === undefined || Array.isArray(colors) && colors.every(range =>
    isRecord(range) && typeof range.from === 'number' && typeof range.to === 'number' && Number.isInteger(range.from) &&
    Number.isInteger(range.to) && range.from >= 0 && range.from < range.to && range.to <= length && isTextColor(range.color) &&
    (range.background === undefined || typeof range.background === 'boolean')))
    && (column === undefined || isRecord(column) && typeof column.group === 'string' && /^[\w-]+$/.test(column.group) &&
      (column.index === 0 || column.index === 1) && (column.lane === undefined || column.lane === 2 || column.lane === 3))
    && (value.fileDisplay === undefined || (value.kind === 'file' || value.kind === 'page') &&
      (value.fileDisplay === 'name' || value.fileDisplay === 'card' || value.fileDisplay === 'preview'))
    && (value.targetBlock === undefined || typeof value.targetBlock === 'string' && /^[\w-]+$/.test(value.targetBlock))
    && (value.indent === undefined || typeof value.indent === 'number' && Number.isInteger(value.indent) && value.indent >= 0 && value.indent <= maxListDepth)
    && (value.disclosure === undefined || typeof value.disclosure === 'boolean')
    && (value.bookmark === undefined || isRecord(value.bookmark) && typeof value.bookmark.description === 'string')
    && (value.background === undefined || isTextColor(value.background))
    && (board === undefined || value.kind === 'board' && isBoard(board))
    && (value.sheetData === undefined || value.kind === 'markdown' && isSheetData(value.sheetData))
    && (codeHeight === undefined || typeof codeHeight === 'number' && Number.isSafeInteger(codeHeight)
      && codeHeight >= codeBlockHeight.min && codeHeight <= codeBlockHeight.max)
    && (codeWrap === undefined || typeof codeWrap === 'boolean')
    && (value.codeTitle === undefined || typeof value.codeTitle === 'string' && !/[\r\n]/.test(value.codeTitle))
    && (value.codeCollapsed === undefined || typeof value.codeCollapsed === 'boolean')
    && (imageWidth === undefined || typeof imageWidth === 'number' && Number.isSafeInteger(imageWidth) && imageWidth > 0)
    && (imageCaption === undefined || typeof imageCaption === 'string')
    && (imageAlign === undefined || imageAlign === 'left' || imageAlign === 'center' || imageAlign === 'right')
    && (imageOriginal === undefined || typeof imageOriginal === 'string' && safeAssetId(imageOriginal))
    && (imageCrop === undefined || isImageCrop(imageCrop))
    && (databaseView === undefined || value.kind === 'database' && isRecord(databaseView) &&
      (databaseView.view === 'table' || databaseView.view === 'board' || databaseView.view === 'calendar') &&
      (databaseView.groupField === undefined || typeof databaseView.groupField === 'string') &&
      (databaseView.dateField === undefined || typeof databaseView.dateField === 'string') &&
      (databaseView.filter === undefined || isRecord(databaseView.filter) && typeof databaseView.filter.field === 'string' && typeof databaseView.filter.text === 'string') &&
      (databaseView.sort === undefined || isRecord(databaseView.sort) && typeof databaseView.sort.field === 'string' &&
        (databaseView.sort.direction === 'asc' || databaseView.sort.direction === 'desc')))
}

export function readSnapshot(contents: string): Workspace {
  const data: unknown = JSON.parse(contents)
  if (!isRecord(data) || data.version !== 1 || !Array.isArray(data.pages) || !isRecord(data.assets) || typeof data.homeId !== 'string') {
    throw new Error('Motion 备份格式无效')
  }
  if (data.purgedPages !== undefined && !validDeletionPages(data.purgedPages)) throw new Error('文档删除记录格式无效')
  const ids = new Set<string>()
  for (const page of data.pages) {
    if (!isRecord(page) || typeof page.id !== 'string' || !/^[\w-]+$/.test(page.id) || ids.has(page.id) ||
        (page.coverAsset !== undefined && (typeof page.coverAsset !== 'string' || !safeAssetId(page.coverAsset))) ||
        (page.coverUrl !== undefined && typeof page.coverUrl !== 'string') ||
        typeof page.title !== 'string' || typeof page.updatedAt !== 'string' ||
        (page.parentId !== null && typeof page.parentId !== 'string') ||
        !Array.isArray(page.blocks) || !page.blocks.every(validBlock) || (page.sheet !== undefined && typeof page.sheet !== 'boolean') ||
        (page.syncConflict !== undefined && (!isRecord(page.syncConflict) || typeof page.syncConflict.pageId !== 'string' ||
          !/^[\w-]+$/.test(page.syncConflict.pageId) || typeof page.syncConflict.version !== 'string' || !safeAssetId(page.syncConflict.version))) ||
        (page.versions !== undefined && (!Array.isArray(page.versions) || !page.versions.every(version =>
          isRecord(version) && typeof version.id === 'string' && typeof version.title === 'string' &&
          typeof version.capturedAt === 'string' && Number.isFinite(Date.parse(version.capturedAt)) &&
          Array.isArray(version.blocks) && version.blocks.every(validBlock)))) ||
        (page.database !== undefined && (!isRecord(page.database) || !Array.isArray(page.database.rows) || !Array.isArray(page.database.fields)
          || !validDatabaseFormats({ titleFormat: page.database.titleFormat, fields: page.database.fields })))) {
      throw new Error('Motion 备份中有无效页面')
    }
    ids.add(page.id)
  }
  for (const [id, asset] of Object.entries(data.assets)) {
    if (!safeAssetId(id) || !isRecord(asset) || typeof asset.name !== 'string' || typeof asset.type !== 'string' || typeof asset.size !== 'number') {
      throw new Error('Motion 备份中有无效附件')
    }
  }
  if (Object.keys(data.purgedPages ?? {}).some(id => ids.has(id))) throw new Error('已永久删除的页面不能重复出现在资料库中')
  if (!ids.has(data.homeId)) throw new Error('Motion 备份缺少首页')
  validateFiles(data as Workspace)
  return data as Workspace
}

type MarkdownLinks = { page: (id: string) => string; asset: (id: string) => string }
const archiveLinks: MarkdownLinks = { page: id => `${id}.md`, asset: id => `../assets/${id}` }
const motionLinks: MarkdownLinks = { page: id => `motion-page:${id}`, asset: id => `motion-asset:${id}` }

type MarkdownWorkspace = Pick<Workspace, 'pages' | 'assets'>

function portableBlock(item: Block, workspace: MarkdownWorkspace, links: MarkdownLinks, listNumber?: number, includeDatabase = true) {
  const rewrite = (value: string) => value.replace(/motion-page:([\w-]+)/g, (_, id: string) => links.page(id))
    .replace(/motion-asset:([\da-f]{64})/g, (_, id: string) => links.asset(id))
  const text = rewrite(blockMarkdownSource(item))
  switch (item.kind) {
    case 'h1': return `# ${text}`
    case 'h2': return `## ${text}`
    case 'h3': return `### ${text}`
    case 'bullet': return `- ${text.replaceAll('\n', '  \n  ')}`
    case 'numbered': {
      const marker = `${listNumber ?? listStart(item)}. `
      return marker + text.replaceAll('\n', `  \n${' '.repeat(marker.length)}`)
    }
    case 'todo': return `- [${item.checked ? 'x' : ' '}] ${text.replaceAll('\n', '  \n  ')}`
    case 'quote':
    case 'callout': return text.split('\n').map(line => `> ${line}`).join('\n')
    case 'formula': return '$$\n' + item.text + '\n$$'
    case 'code': {
      const fence = '`'.repeat(Math.max(3, ...(item.text.match(/`+/g) ?? []).map(ticks => ticks.length + 1)))
      return `${fence}${codeInfo(item.extra || '', item)}\n${item.text}\n${fence}`
    }
    case 'divider': return '---'
    case 'board': {
      const fence = '`'.repeat(3)
      return `${fence}${boardFence}\n${JSON.stringify(item.board ?? emptyBoard)}\n${fence}`
    }
    case 'reference': {
      const page = workspace.pages.find(page => page.id === item.target)
      const target = page?.blocks.find(entry => entry.id === item.targetBlock)
      const excerpt = target?.text.split('\n')[0].slice(0, 120) || ''
      const label = [titleOf(page), excerpt].filter(Boolean).join(' · ').replace(/[\\[\]]/g, '\\$&')
      return item.target ? '[' + label + '](' + links.page(item.target) + '#' + item.targetBlock + ')' : label
    }
    case 'page': return item.target ? `[${titleOf(workspace.pages.find(page => page.id === item.target))}](${links.page(item.target)})` : ''
    case 'database': {
      const source = workspace.pages.find(page => page.id === item.target && !page.deleted && page.database)
      if (!source) return ''
      const link = `[${titleOf(source)}](${links.page(source.id)})`
      return includeDatabase ? `${link}\n\n${databaseMarkdown(source, workspace)}` : link
    }
    case 'image': {
      if (!item.asset) return ''
      const label = text.replace(/[\\[\]]/g, '\\$&')
      const caption = item.imageCaption?.replace(/[\\\x60*_[\]()<>{}#!+|~.-]/g, '\\$&')
      return `![${label}](${links.asset(item.asset)})${caption ? '\n\n' + caption : ''}`
    }
    case 'file': return item.asset ? `[${text || workspace.assets[item.asset]?.name || '附件'}](${links.asset(item.asset)})` : ''
    default: return text
  }
}

const csvCell = (value: unknown) => `"${String(value ?? '').replaceAll('"', '""')}"`

function databaseRecords(page: Page, workspace: MarkdownWorkspace) {
  if (!page.database) return []
  const { fields, rows } = page.database
  const titles = new Map(workspace.pages.map(item => [item.id, titleOf(item)]))
  return [[translate('名称'), ...fields.map(field => field.name)],
    ...rows.map(row => [titles.get(row.pageId), ...fields.map(field => row.values[field.id])])]
}

function databaseMarkdown(page: Page, workspace: MarkdownWorkspace) {
  const [header, ...rows] = databaseRecords(page, workspace)
  if (!header) return ''
  const cell = (value: unknown) => String(value ?? '').replace(/\r?\n/g, ' ').replace(/\|/g, '\\|')
  return [header, header.map(() => '---'), ...rows].map(row => `| ${row.map(cell).join(' | ')} |`).join('\n')
}

export function exportPageCsv(page: Page, workspace: Workspace) {
  const grid = page.sheet && page.blocks[0] ? sheetValues(page.blocks[0])
    : page.database ? databaseRecords(page, workspace).map(row => row.map(value => String(value ?? ''))) : undefined
  if (!grid?.length) throw new Error('Empty table')
  const contents = writeDelimited(grid, ',')
  return { filename: `${pageExportName(page)}.csv`, blob: new Blob(['\uFEFF', contents], { type: 'text/csv;charset=utf-8' }) }
}

async function zipFiles(files: Record<string, Uint8Array>) {
  const entries: Zippable = Object.create(null)
  for (const [path, bytes] of Object.entries(files)) {
    entries[path] = /^(assets|attachments)\//.test(path) ? [bytes, { level: 0 }] : bytes
  }
  await new Promise(resolve => setTimeout(resolve, 0))
  return zipSync(entries, { level: 3 })
}

export function blocksMarkdown(blocks: Block[], workspace: MarkdownWorkspace, links: MarkdownLinks = motionLinks, includeDatabase = true) {
  const content: string[] = []
  let previous: Block | undefined
  const items = expandLegacyToggles(blocks)
  const { numbers, padding } = listLayout(items)
  for (const item of items) {
    const prefix = ' '.repeat(padding.get(item.id) ?? 0)
    const raw = portableBlock(item, workspace, links, numbers.get(item.id), includeDatabase)
    const text = prefix ? prefix + raw.replaceAll('\n', '\n' + prefix) : raw
    if (previous && sameColumn(item, previous) && isListKind(previous.kind) && isListKind(item.kind) &&
        (previous.indent || item.indent || (previous.kind === 'numbered') === (item.kind === 'numbered'))) {
      // Ordered lists starting above 1 cannot interrupt their parent's paragraph in CommonMark.
      const separate = (item.indent ?? 0) > (previous.indent ?? 0) && (numbers.get(item.id) ?? 1) !== 1
      content[content.length - 1] += (separate ? '\n\n' : '\n') + text
    }
    else content.push(text)
    previous = item
  }
  return content.join('\n\n')
}

export function pageMarkdown(page: Page, workspace: Workspace, links: MarkdownLinks = motionLinks, includeDatabase = true) {
  const body = blocksMarkdown(page.blocks, workspace, links, includeDatabase)
  const database = includeDatabase && page.database ? (page.blocks.length ? '\n\n' : '') + databaseMarkdown(page, workspace) : ''
  return `# ${titleOf(page)}\n\n${body}${database}\n`
}

export function pageExportName(page: Page) {
  const name = titleOf(page).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').trim().replace(/^[. ]+|[. ]+$/g, '').slice(0, 90)
  return /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(name) ? `_${name}` : name || 'Motion'
}

export async function exportPageMarkdown(page: Page, workspace: Workspace) {
  const files: Record<string, Uint8Array> = {}
  const paths = new Map<string, string>()
  for (const id of blockAssetIds(page.blocks, false)) {
    const asset = workspace.assets[id]
    if (!asset) continue
    const extension = asset.name.match(/\.([a-z0-9]{1,10})$/i)?.[1]
    const known = Object.keys(types).find(entry => types[entry] === asset.type)
    const portableExtension = extension && (!known || types[extension.toLowerCase()] === asset.type) ? extension : known
    const suffix = portableExtension ? `.${portableExtension}` : ''
    const path = `assets/${id}${suffix}`
    files[path] = asset.parts ? await collectFile(id, asset, limit, readAsset) : await readAsset(id)
    paths.set(id, path)
  }
  const filename = pageExportName(page)
  const markdown = pageMarkdown(page, workspace, { ...motionLinks, asset: id => paths.get(id) ?? motionLinks.asset(id) })
  if (!paths.size) return { filename: `${filename}.md`, blob: new Blob([markdown], { type: 'text/markdown;charset=utf-8' }) }
  files[`${filename}.md`] = strToU8(markdown)
  return { filename: `${filename}.zip`, blob: new Blob([blobBuffer(await zipFiles(files))], { type: 'application/zip' }) }
}

export async function exportArchive(workspace: Workspace): Promise<Blob> {
  const files: Record<string, Uint8Array> = { 'motion.json': strToU8(JSON.stringify(workspace, null, 2)) }
  const titles = new Map(workspace.pages.map(page => [page.id, titleOf(page)]))
  for (const page of workspace.pages) {
    files[`pages/${page.id}.md`] = strToU8(pageMarkdown(page, workspace, archiveLinks, false))
    if (page.database) {
      const { fields, rows } = page.database
      const records = [['名称', ...fields.map(field => field.name)], ...rows.map(row => [titles.get(row.pageId), ...fields.map(field => row.values[field.id])])]
      files[`pages/${page.id}.csv`] = strToU8(records.map(row => row.map(csvCell).join(',')).join('\r\n'))
    }
  }
  for (const id of physicalIds(workspace)) files[`assets/${id}`] = await readAsset(id)
  const buffer = await zipFiles(files)
  return new Blob([blobBuffer(buffer)], { type: 'application/zip' })
}

export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const anchor = Object.assign(document.createElement('a'), { href: url, download: name })
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
}
