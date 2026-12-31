import { message, getLocale, translate } from '../i18n/locale'
import type { PageIcon } from '../ui/icons'
import type { CellFormat } from './cell-format'
import type { SheetStructure } from '../sheet/sheet-structure'
import { boardAssetIds, type Board } from './board'

export type { PageIcon } from '../ui/icons'
export type BlockKind = 'text' | 'h1' | 'h2' | 'h3' | 'bullet' | 'numbered' | 'todo' | 'quote' | 'callout' | 'code' | 'formula' | 'divider' | 'toggle' | 'image' | 'file' | 'page' | 'reference' | 'markdown' | 'board' | 'database'
export type FieldKind = 'text' | 'select' | 'number' | 'date' | 'multi_select' | 'person' | 'checkbox' | 'url'
export type View = 'table' | 'board' | 'calendar'
export type DatabaseViewSettings = {
  view: View; groupField?: string; dateField?: string
  filter?: { field: string; text: string }; sort?: { field: string; direction: 'asc' | 'desc' }
}
export type PageType = 'document' | 'sheet' | 'database'
export type Cell = string | number | boolean
const textColorIds = ['gray', 'red', 'orange', 'green', 'blue', 'purple'] as const
export type TextColor = typeof textColorIds[number]
export const isTextColor = (value: unknown): value is TextColor => textColorIds.some(color => color === value)
export type PageFont = 'sans' | 'serif' | 'mono'
export type PageTextSize = 'small' | 'default' | 'large'
export type OutlineSide = 'left' | 'right'
export type ColorRange = { from: number; to: number; color: TextColor; background?: boolean }
export type BlockColumn = { group: string; index: 0 | 1; lane?: 2 | 3 }
export type ImageAlignment = 'left' | 'center' | 'right'
export type ImageCrop = { left: number; top: number; right: number; bottom: number }
export function isImageCrop(value: unknown): value is ImageCrop {
  if (!value || typeof value !== 'object') return false
  const { left, top, right, bottom } = value as ImageCrop
  return [left, top, right, bottom].every(edge => typeof edge === 'number' && Number.isFinite(edge) && edge >= 0 && edge <= 1) &&
    left < right && top < bottom
}
// Unformatted strings stay compact in existing workspaces and cloud snapshots.
export type SheetCondition = { operator: 'contains' | 'equals' | 'greater' | 'less'; value: string; fill: string }
export type SheetFilters = { filters?: { column: number; query: string }[] }
export type RichSheetCell = { text: string; source: string; format?: CellFormat; condition?: SheetCondition; options?: string[] }
export type SheetCell = string | RichSheetCell
// A null entry or an omitted tail uses the grid's automatic size.
export type SheetDimensions = SheetStructure & { columnWidths?: (number | null)[]; rowHeights?: (number | null)[] }
export type SheetData = SheetFilters & SheetDimensions & { version: 1; rows: SheetCell[][]; align: ('left' | 'center' | 'right' | null)[] }
export const codeBlockHeight = { min: 72, max: 1200 } as const
export type CodeDisplay = { codeHeight?: number; codeWrap?: boolean; codeTitle?: string; codeCollapsed?: boolean }
export type FileDisplay = 'name' | 'card' | 'preview'
export type TaskRepeat = {
  unit: 'day' | 'weekday' | 'week' | 'month' | 'year'
  interval: number
  weekdays?: number[]
  anchorDay?: number
  until?: string
}
export type TaskData = {
  repeat?: TaskRepeat
  reminderMinutes?: number // 未设置时跟随设备默认值，-1 表示不提醒
  listId?: string; rank?: number; due?: string; time?: string; completedAt?: string
  priority?: 'high' | 'medium' | 'low'; notes?: string; tags?: string[]
  steps?: { id: string; text: string; done: boolean }[]
}
export type Block = {
  task?: TaskData
  fileDisplay?: FileDisplay
  id: string; kind: BlockKind; text: string; checked?: boolean; target?: string; targetBlock?: string; asset?: string; extra?: string; indent?: number; fence?: string
  disclosure?: boolean; bookmark?: { description: string }; background?: TextColor
  color?: TextColor; colors?: ColorRange[]; column?: BlockColumn; board?: Board; calloutIcon?: PageIcon
  imageWidth?: number; imageCaption?: string; imageAlign?: ImageAlignment; imageOriginal?: string; imageCrop?: ImageCrop
  databaseView?: DatabaseViewSettings; sheetData?: SheetData
} & CodeDisplay
export type Field = { id: string; name: string; kind: FieldKind; options?: string[]; format?: CellFormat }
export type Row = { pageId: string; values: Record<string, Cell> }
export type Database = DatabaseViewSettings & { fields: Field[]; rows: Row[]; titleFormat?: CellFormat }
export type PageVersion = { id: string; capturedAt: string; title: string; blocks: Block[] }
export type Page = {
  // 独立任务、清单和一级清单文件夹复用页面的版本和删除协议，不进入文档树。
  taskRecord?: 'item' | 'list' | 'folder'
  listColor?: TextColor
  listRank?: number
  fileKind?: 'file' | 'folder'
  id: string; title: string; parentId: string | null; icon: PageIcon; blocks: Block[]
  favorite: boolean; updatedAt: string; deleted?: boolean; cover?: boolean; coverUrl?: string; coverAsset?: string; fullWidth?: boolean
  font?: PageFont; textSize?: PageTextSize; showOutline?: boolean; outlineSide?: OutlineSide; revision?: number
  database?: Database; sheet?: boolean; row?: boolean; versions?: PageVersion[]
  syncConflict?: { pageId: string; version: string }
}
export type PageAppearance = Pick<Page, 'font' | 'textSize' | 'fullWidth' | 'showOutline' | 'outlineSide'>
export const pageTextSize = (page: Page): PageTextSize => page.textSize === 'small' || page.textSize === 'large' ? page.textSize : 'default'
export const pageOutlineSide = (page: Page): OutlineSide => page.outlineSide === 'right' ? 'right' : 'left'
export type Asset = { parts?: string[]; name: string; type: string; size: number }
export type Workspace = { version: 1; pages: Page[]; assets: Record<string, Asset>; homeId: string; starter?: boolean; purgedPages?: Record<string, string[]> }
export type ProjectSpace = { id: string; name: string; icon?: PageIcon; syncId?: string }
export type SpaceDetails = Pick<ProjectSpace, 'name' | 'icon'>
// 删除标记长期保存；旧 removedSpaceIds 只表示本机忽略，不能升级为全设备删除。
export type SpaceDeletion = { space: ProjectSpace; pages: Record<string, string[]> }
export type SpaceCatalog = { activeId: string; spaces: ProjectSpace[]; removedSpaceIds?: string[]; spaceDeletions?: Record<string, SpaceDeletion> }
export const defaultSpaceId = 'default'
export const defaultSpaceName = '默认空间'
// 默认名称用于识别尚未编辑的同步占位空间，不能随当前界面语言改变判断结果。
export const isDefaultSpaceName = (name: string) => name === defaultSpaceName || name === 'Default space'

export const key = () => typeof crypto.randomUUID === 'function'
  ? crypto.randomUUID()
  : Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
export const now = () => new Date().toISOString()
export const titleOf = (page?: Page) => {
  const title = page?.title.trim() || translate('未命名页面')
  return page?.syncConflict ? translate('{0}（同步冲突）', title) : title
}
export function pageRevision(page: Page) {
  const revision = page.revision ?? 1
  return Number.isSafeInteger(revision) && revision > 0 ? revision : 1
}
export const revisePage = (previous: Page, next: Page): Page => ({ ...next, revision: pageRevision(previous) + 1, updatedAt: now() })
export const block = (kind: BlockKind = 'text', text = ''): Block => ({ id: key(), kind, text })

export const headingLevel = (kind: BlockKind) => kind === 'h1' ? 1 : kind === 'h2' ? 2 : kind === 'h3' ? 3 : undefined
export const isListKind = (kind: BlockKind): kind is 'bullet' | 'numbered' | 'todo' =>
  kind === 'bullet' || kind === 'numbered' || kind === 'todo'
export const listStart = (item: Block) => item.extra && /^\d{1,9}$/.test(item.extra) ? Number(item.extra) : 1

export function expandLegacyToggles(blocks: Block[]) {
  if (!blocks.some(item => item.kind === 'toggle')) return blocks
  const ids = new Set(blocks.map(item => item.id))
  return blocks.flatMap(item => {
    if (item.kind !== 'toggle') return [item]
    const { extra, ...title } = item
    const heading: Block = { ...title, kind: 'h3' }
    if (!extra) return [heading]
    let id = `${item.id}-body`
    while (ids.has(id)) id += '-body'
    ids.add(id)
    return [heading, { id, kind: 'markdown', text: extra, column: item.column } satisfies Block]
  })
}
export const newPage = (parentId: string | null, title = '', icon: PageIcon = 'file'): Page =>
  ({ id: key(), title, parentId, icon, blocks: [block()], updatedAt: now(), favorite: false })

export function blockAssetIds(blocks: Block[], includeOriginals = true) {
  const ids = new Set<string>()
  function collect(source: string) {
    for (const match of source.matchAll(/motion-asset:([\da-f]{64})/gi)) ids.add(match[1])
  }
  for (const block of blocks) {
    if (block.asset) ids.add(block.asset)
    if (includeOriginals && block.imageOriginal) ids.add(block.imageOriginal)
    if (block.board) for (const id of boardAssetIds(block.board.shapes)) ids.add(id)
    collect(block.text)
    if (block.extra) collect(block.extra)
    if (block.sheetData) for (const row of block.sheetData.rows) {
      for (const cell of row) collect(typeof cell === 'string' ? cell : cell.source)
    }
  }
  return ids
}

export function createEmptyWorkspace(): Workspace {
  const home = newPage(null, translate('工作台'), 'home')
  return { version: 1, pages: [home], assets: {}, homeId: home.id }
}

export function isEmptyWorkspace(workspace: Workspace) {
  if (typeof workspace.assets !== 'object' || Array.isArray(workspace.assets) ||
    Object.keys(workspace.assets).length || workspace.pages.length > 1) return false
  const [home] = workspace.pages
  if (!home) return workspace.pages.length === 0
  // 用户添加文档前，新建项目也包含一个未修改的占位首页。
  const { id, title, icon, parentId, blocks, favorite, updatedAt, ...properties } = home
  if (typeof id !== 'string' || id !== workspace.homeId || !['工作台', 'Home'].includes(title) || icon !== 'home' || parentId !== null ||
    favorite !== false || typeof updatedAt !== 'string' || !Array.isArray(blocks) || blocks.length !== 1 ||
    Object.values(properties).some(value => value !== undefined)) return false
  const [placeholder] = blocks
  return !!placeholder && typeof placeholder.id === 'string' && placeholder.kind === 'text' &&
    placeholder.text === '' && Object.keys(placeholder).length === 3
}

export function accessiblePages(pages: Page[], includeTasks = false): Page[] {
  const byId = new Map(pages.map(page => [page.id, page]))
  const availability = new Map<string, boolean>()
  function available(page: Page, visiting: Set<string>): boolean {
    if (availability.has(page.id)) return availability.get(page.id)!
    if (page.deleted || visiting.has(page.id)) return false
    visiting.add(page.id)
    const parent = page.parentId ? byId.get(page.parentId) : undefined
    const result = !parent || available(parent, visiting)
    availability.set(page.id, result)
    return result
  }
  return pages.filter(page => (includeTasks || !page.taskRecord) && available(page, new Set()))
}

export function ancestry(pageId: string, pages: Page[]): Page[] {
  const chain: Page[] = []
  const seen = new Set<string>()
  const byId = new Map(pages.map(page => [page.id, page]))
  let current = byId.get(pageId)
  while (current && !seen.has(current.id)) {
    chain.unshift(current)
    seen.add(current.id)
    current = current.parentId ? byId.get(current.parentId) : undefined
  }
  return chain
}

export function defaultDatabase(): Database {
  const status: Field = { id: key(), name: translate('状态'), kind: 'select', options: [translate('待处理'), translate('进行中'), translate('已完成')] }
  const due: Field = { id: key(), name: translate('日期'), kind: 'date' }
  return { fields: [status, due], rows: [], view: 'table', groupField: status.id, dateField: due.id }
}

export function dateKey(date: Date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
}

export function createWorkspace(): Workspace {
  // 初始工作区提供可编辑示例；导入说明统一放在导入对话框中。
  const home = { ...newPage(null, translate('工作台'), 'home'), favorite: true }
  const notes = newPage(null, translate('笔记'), 'book')
  const inbox = newPage(null, translate('收件箱'), 'inbox')
  const projects = { ...newPage(null, translate('项目库'), 'database'), favorite: true, database: defaultDatabase(), blocks: [] }
  const [status, date] = projects.database.fields
  const examples = [
    { title: translate('整理 Notion 里的旧笔记'), text: translate('先导出一个包含子页面和附件的目录，检查内链和图片。'), state: translate('进行中') },
    { title: translate('建立阅读清单'), text: translate('把接下来想读的文章放进收件箱。'), state: translate('待处理') },
    { title: translate('创建个人工作台'), text: translate('把常用页面收藏，点击星标可以取消收藏。'), state: translate('已完成') },
  ]
  const records = examples.map((item, index) => {
    const page = { ...newPage(projects.id, item.title), row: true, blocks: [block('text', item.text)] }
    const day = new Date()
    day.setDate(day.getDate() + index)
    projects.database.rows.push({ pageId: page.id, values: { [status.id]: item.state, [date.id]: dateKey(day) } })
    return page
  })
  const firstNote = newPage(notes.id, translate('阅读笔记'))
  firstNote.blocks = [
    block('h2', translate('这周读什么')),
    block('todo', translate('读完《设计心理学》第二章')),
    block('todo', translate('把值得回看的段落摘录下来')),
  ]
  notes.blocks = [{ ...block('page'), target: firstNote.id }]
  home.blocks = [
    { ...block('page'), target: notes.id },
    { ...block('page'), target: projects.id },
    { ...block('page'), target: inbox.id },
  ]
  return { version: 1, pages: [home, notes, projects, inbox, firstNote, ...records], assets: {}, homeId: home.id }
}

export function localizeStarterWorkspace(workspace: Workspace): Workspace {
  // starter 在首次用户编辑时移除；只翻译尚未编辑的内置示例，绝不扫描用户文档。
  if (!workspace.starter) return workspace
  const sources = ['工作台', '笔记', '收件箱', '项目库', '状态', '日期', '待处理', '进行中', '已完成',
    '整理 Notion 里的旧笔记', '先导出一个包含子页面和附件的目录，检查内链和图片。', '建立阅读清单',
    '把接下来想读的文章放进收件箱。', '创建个人工作台', '把常用页面收藏，点击星标可以取消收藏。',
    '阅读笔记', '这周读什么', '读完《设计心理学》第二章', '把值得回看的段落摘录下来']
  const translations = new Map(sources.flatMap(source => [source, message('en', source, [])]
    .map(value => [value, message(getLocale(), source, [])] as const)))
  const text = (value: string) => translations.get(value) ?? value
  let changed = false
  const pages = workspace.pages.map(page => {
    const next: Page = { ...page, title: text(page.title), blocks: page.blocks.map(item => ({ ...item, text: text(item.text) })) }
    if (page.database) next.database = { ...page.database,
      fields: page.database.fields.map(field => ({ ...field, name: text(field.name), options: field.options?.map(text) })),
      rows: page.database.rows.map(row => ({ ...row, values: Object.fromEntries(Object.entries(row.values)
        .map(([id, value]) => [id, typeof value === 'string' ? text(value) : value])) })),
    }
    if (JSON.stringify(next) === JSON.stringify(page)) return page
    changed = true
    return revisePage(page, next)
  })
  return changed ? { ...workspace, pages } : workspace
}
