import { translate } from '../i18n'
import { strFromU8, strToU8, unzip, zip } from 'fflate'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import { block, isTextColor, newPage, titleOf, type Asset, type Block, type Field, type Page, type Row, type Workspace } from './model'
import { blobBuffer, hashAsset, readAsset, safeAssetId, writeAsset } from './storage'

const parser = unified().use(remarkParse).use(remarkGfm)
const limit = 256 * 1024 * 1024
const types: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  avif: 'image/avif', svg: 'image/svg+xml', bmp: 'image/bmp', ico: 'image/x-icon', pdf: 'application/pdf',
  mp4: 'video/mp4', mp3: 'audio/mpeg', csv: 'text/csv', txt: 'text/plain', zip: 'application/zip',
}

function untangleZip(bytes: Uint8Array, budget: { bytes: number }): Promise<Record<string, Uint8Array>> {
  return new Promise((resolve, reject) => {
    let exceeded = false
    unzip(bytes, {
      filter(file) {
        budget.bytes += file.originalSize
        exceeded ||= budget.bytes > limit
        return !exceeded && !file.name.endsWith('/')
      },
    }, (error, files) => {
      if (exceeded) reject(new Error('解压内容超过 256 MB，请分批导入'))
      else if (error) reject(new Error('无法打开 ZIP，请检查导出包是否完整'))
      else resolve(files)
    })
  })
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
    // Notion may omit full IDs from folders and use a short ID to disambiguate repeated names.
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

export function parseCSV(text: string): string[][] {
  const records: string[][] = []
  let record: string[] = []
  let value = ''
  let quoted = false
  for (let offset = text.charCodeAt(0) === 0xfeff ? 1 : 0; offset < text.length; offset++) {
    const char = text[offset]
    if (char === '"' && quoted && text[offset + 1] === '"') {
      value += '"'
      offset++
    } else if (char === '"' && (quoted || value === '')) {
      quoted = !quoted
    } else if (char === ',' && !quoted) {
      record.push(value)
      value = ''
    } else if ((char === '\r' || char === '\n') && !quoted) {
      if (char === '\r' && text[offset + 1] === '\n') offset++
      records.push([...record, value])
      record = []
      value = ''
    } else {
      value += char
    }
  }
  if (quoted) throw new Error('CSV 有未闭合的引号')
  if (record.length || value) records.push([...record, value])
  return records
}

function documentBlocks(source: string, page: Page) {
  const root = parser.parse(source)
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
      blocks.push({ ...block('code', node.value), extra: node.lang ?? '' })
    } else if (node.type === 'thematicBreak') {
      blocks.push(block('divider'))
    } else {
      blocks.push(block(node.type === 'paragraph' ? 'text' : 'markdown', raw))
    }
  }
  return blocks.length ? blocks : [block()]
}

export type ImportResult = { pages: Page[]; assets: Record<string, Asset>; documents: number; warnings: string[]; snapshot?: Workspace }

export async function importArchive(file: File): Promise<ImportResult> {
  if (file.size > limit) throw new Error('文件超过 256 MB，请分批导入')
  const input = new Uint8Array(await file.arrayBuffer())
  const files = new Map<string, Uint8Array>()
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
  else throw new Error('请选择 ZIP、Markdown 或 CSV 文件')

  const packed = files.get('motion.json')
  if (packed) {
    const snapshot = readSnapshot(strFromU8(packed))
    const attachments = await Promise.all(Object.keys(snapshot.assets).map(async id => {
      const bytes = files.get(`assets/${id}`)
      if (!bytes || await hashAsset(bytes) !== id) throw new Error('Motion 备份内有缺失或损坏的附件')
      return [id, bytes] as const
    }))
    for (const [id, bytes] of attachments) await writeAsset(id, bytes)
    return { pages: snapshot.pages, assets: snapshot.assets, documents: snapshot.pages.length, warnings: [], snapshot }
  }

  const paths = Array.from(files.keys()).filter(path => /\.(md|csv)$/i.test(path))
  if (!paths.length) throw new Error('包内没有 Markdown 或 CSV，请用 Notion 的 Markdown & CSV 格式重新导出')
  const warnings = new Set<string>()
  const byPath = new Map<string, Page>()
  const byId = new Map<string, Page>()
  const byStem = new Map<string, Page>()
  const assetIds = new Map<string, string>()
  const assets: Record<string, Asset> = {}

  for (const path of paths) {
    const csv = /\.csv$/i.test(path)
    const original = sourceId(path)
    const id = original ? `notion-${original}` : `import-${await hashAsset(strToU8(baseStem(path)))}`
    const existing = byId.get(id)
    const page = existing ?? { ...newPage(null, titleFromPath(path), csv ? 'database' : 'file'), id }
    if (csv) page.icon = 'database'
    byId.set(id, page)
    byPath.set(path, page)
    byStem.set(baseStem(path), page)
  }
  const byFolder = notionFolderParents(byPath)

  for (const [path, bytes] of files) {
    if (byPath.has(path) || /(?:^|\/)index\.html$/i.test(path)) continue
    const id = await hashAsset(bytes)
    const name = basename(path)
    const type = types[name.split('.').at(-1)?.toLowerCase() ?? ''] ?? 'application/octet-stream'
    assetIds.set(path, id)
    if (!assets[id]) {
      await writeAsset(id, bytes)
      assets[id] = { name, type, size: bytes.byteLength }
    }
  }

  function localize(url: string, path: string, image: boolean) {
    const isRemote = /^(?:https?:)?\/\//i.test(url)
    const destination = normalized(decodePath(url.split(/[?#]/)[0]))
    const relative = safePath(`${dirname(path)}/${destination}`)
    if (!isRemote && destination) {
      const other = byPath.get(relative) ?? byPath.get(destination) ?? byStem.get(baseStem(relative))
      if (other && !image) return `motion-page:${other.id}`
      const asset = assetIds.get(relative) ?? assetIds.get(destination)
      if (asset) return `motion-asset:${asset}`
      if (/\.(md|csv|pdf|png|jpg|jpeg|gif|webp)$/i.test(destination) || image) warnings.add(translate('找不到 {0}（{1}）', url, basename(path)))
    }
    if (isRemote && /(?:^\/\/|^https?:\/\/)(?:[^/]+\.)?notion\.(?:so|site)\//i.test(url)) {
      const original = destination.match(/([a-f\d]{32})(?:\/)?$/i)?.[1]?.toLowerCase()
      if (original && byId.has(`notion-${original}`)) return `motion-page:notion-${original}`
      warnings.add(translate('保留 Notion 链接 {0}（{1}）', url, basename(path)))
    }
    if (image && isRemote) warnings.add(translate('保留外部图片 {0}（{1}）', url, basename(path)))
    return url
  }

  for (const [path, page] of byPath) {
    const folder = dirname(path)
    const parent = byStem.get(folder) ?? byFolder.get(folder)
    if (parent && parent.id !== page.id) page.parentId = parent.id
    if (!/\.md$/i.test(path)) continue
    const source = strFromU8(files.get(path)!).replace(/^\uFEFF/, '')
    const root = parser.parse(source)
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
  for (const [id, path] of databases) {
    const page = byId.get(id)!
    let table: string[][]
    try { table = parseCSV(strFromU8(files.get(path)!)) } catch (error) {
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
      if (!cells.some(Boolean)) continue
      const matched = children.find(child => child.title.trim() === cells[0]?.trim() && !used.has(child.id))
      const row = matched ?? { ...newPage(page.id, cells[0]), id: `${id}-row-${index}` }
      row.row = true
      used.add(row.id)
      byId.set(row.id, row)
      rows.push({ pageId: row.id, values: Object.fromEntries(fields.map((field, column) => [field.id, cells[column + 1] ?? ''])) })
    }
    page.database = { fields, rows, view: 'table' }
  }
  return { pages: Array.from(byId.values()), assets, documents: paths.length, warnings: Array.from(warnings) }
}

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)

function validBlock(value: unknown) {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.text !== 'string') return false
  const length = value.text.length
  const { color, colors, column } = value
  return (color === undefined || isTextColor(color)) && (colors === undefined || Array.isArray(colors) && colors.every(range =>
    isRecord(range) && typeof range.from === 'number' && typeof range.to === 'number' && Number.isInteger(range.from) &&
    Number.isInteger(range.to) && range.from >= 0 && range.from < range.to && range.to <= length && isTextColor(range.color)))
    && (column === undefined || isRecord(column) && typeof column.group === 'string' && /^[\w-]+$/.test(column.group) &&
      (column.index === 0 || column.index === 1))
}

export function readSnapshot(contents: string): Workspace {
  const data: unknown = JSON.parse(contents)
  if (!isRecord(data) || data.version !== 1 || !Array.isArray(data.pages) || !isRecord(data.assets) || typeof data.homeId !== 'string') {
    throw new Error('Motion 备份格式无效')
  }
  const ids = new Set<string>()
  for (const page of data.pages) {
    if (!isRecord(page) || typeof page.id !== 'string' || !/^[\w-]+$/.test(page.id) || ids.has(page.id) ||
        typeof page.title !== 'string' || typeof page.updatedAt !== 'string' ||
        (page.parentId !== null && typeof page.parentId !== 'string') ||
        !Array.isArray(page.blocks) || !page.blocks.every(validBlock) ||
        (page.database !== undefined && (!isRecord(page.database) || !Array.isArray(page.database.rows) || !Array.isArray(page.database.fields)))) {
      throw new Error('Motion 备份中有无效页面')
    }
    ids.add(page.id)
  }
  for (const [id, asset] of Object.entries(data.assets)) {
    if (!safeAssetId(id) || !isRecord(asset) || typeof asset.name !== 'string' || typeof asset.type !== 'string' || typeof asset.size !== 'number') {
      throw new Error('Motion 备份中有无效附件')
    }
  }
  if (!ids.has(data.homeId)) throw new Error('Motion 备份缺少首页')
  return data as Workspace
}

function portableBlock(item: Block, workspace: Workspace) {
  const text = item.text.replace(/motion-page:([\w-]+)/g, '$1.md').replace(/motion-asset:([\da-f]{64})/g, '../assets/$1')
  switch (item.kind) {
    case 'h1': return `# ${text}`
    case 'h2': return `## ${text}`
    case 'h3': return `### ${text}`
    case 'bullet': return `- ${text}`
    case 'numbered': return `${item.extra && /^\d{1,9}$/.test(item.extra) ? item.extra : '1'}. ${text}`
    case 'todo': return `- [${item.checked ? 'x' : ' '}] ${text}`
    case 'quote':
    case 'callout': return text.split('\n').map(line => `> ${line}`).join('\n')
    case 'code': {
      const fence = '`'.repeat(Math.max(3, ...(text.match(/`+/g) ?? []).map(ticks => ticks.length + 1)))
      return `${fence}${item.extra || ''}\n${text}\n${fence}`
    }
    case 'divider': return '---'
    case 'toggle': return `<details><summary>${text}</summary>\n\n${item.extra ?? ''}\n\n</details>`
    case 'page': return item.target ? `[${titleOf(workspace.pages.find(page => page.id === item.target))}](${item.target}.md)` : ''
    case 'image': return item.asset ? `![${text}](../assets/${item.asset})` : ''
    case 'file': return item.asset ? `[${text || workspace.assets[item.asset]?.name || '附件'}](../assets/${item.asset})` : ''
    default: return text
  }
}

const csvCell = (value: unknown) => `"${String(value ?? '').replaceAll('"', '""')}"`

export async function exportArchive(workspace: Workspace): Promise<Blob> {
  const files: Record<string, Uint8Array> = { 'motion.json': strToU8(JSON.stringify(workspace, null, 2)) }
  const titles = new Map(workspace.pages.map(page => [page.id, titleOf(page)]))
  for (const page of workspace.pages) {
    files[`pages/${page.id}.md`] = strToU8(`# ${titleOf(page)}\n\n${page.blocks.map(item => portableBlock(item, workspace)).join('\n\n')}\n`)
    if (page.database) {
      const { fields, rows } = page.database
      const records = [['名称', ...fields.map(field => field.name)], ...rows.map(row => [titles.get(row.pageId), ...fields.map(field => row.values[field.id])])]
      files[`pages/${page.id}.csv`] = strToU8(records.map(row => row.map(csvCell).join(',')).join('\r\n'))
    }
  }
  for (const id of Object.keys(workspace.assets)) files[`assets/${id}`] = await readAsset(id)
  const buffer = await new Promise<Uint8Array>((resolve, reject) => zip(files, { level: 3 }, (error, bytes) => error ? reject(error) : resolve(bytes)))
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
