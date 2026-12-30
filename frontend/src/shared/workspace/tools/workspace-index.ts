import { accessiblePages, titleOf, type Asset, type Block, type Page, type Workspace } from '../../data/model'
import { blockPlainText } from '../../sheet/sheet'
import { boardText } from '../../data/board'
import { getLocale, translate } from '../../i18n'
import { pageTasks, type Task } from '../../tasks/tasks'
import { normalize } from './search-index'

type SearchField = { blockId?: string; text: string; normalized: string; score: number }
export type SearchEntry = { page: Page; task?: Task; path:string; fields: SearchField[]; files:{id:string;asset:Asset;name:string;blockId?:string}[] }

function taskEntry(task: Task, byId: Map<string, Page>): SearchEntry {
  const { page, item, data } = task
  const list = data.listId ? byId.get(data.listId) : undefined
  const folder = list?.parentId ? byId.get(list.parentId) : undefined
  const path = [
    folder?.taskRecord === 'folder' && titleOf(folder),
    list?.taskRecord === 'list' ? titleOf(list) : translate('收集箱'),
    !page.taskRecord && titleOf(page),
  ].filter(Boolean).join(' / ')
  const detail = [
    data.tags?.map(tag => '#' + tag).join(' '), data.notes,
    ...(data.steps ?? []).map(step => (step.done ? '☑ ' : '☐ ') + step.text),
  ].filter(Boolean).join('\n')
  const fields = [item.text, detail, [path, data.due, data.time].filter(Boolean).join(' ')]
    .map((text, i) => ({ text, normalized: normalize(text), score: 4 - i }))
  return { page, task, path, fields, files: [] }
}

const fieldsByBlock = new WeakMap<Block,SearchField>()
function blockField(block:Block) {
  const cached = fieldsByBlock.get(block)
  if (cached) return cached
  const text = [blockPlainText(block),block.extra,block.imageCaption,boardText(block.board)].filter(Boolean).join(' ')
  const field = { blockId:block.id,text,normalized:normalize(text),score:2 }
  fieldsByBlock.set(block,field)
  return field
}

const pagesByObject = new WeakMap<Page, { locale:string; properties:string; assets?: WeakRef<Workspace['assets']>; entry:SearchEntry }>()
const indexes = new WeakMap<Workspace, { locale:string; entries: SearchEntry[] }>()

// 页面和块沿用不可变引用。目录改名、属性变化和语言切换也会让相应条目失效。
export async function indexWorkspace(workspace: Workspace, signal?: AbortSignal): Promise<SearchEntry[]> {
  const locale = getLocale()
  const cached = indexes.get(workspace)
  if (cached?.locale === locale) return cached.entries
  let start = performance.now()
  async function yieldToInput() {
    await new Promise(resolve => setTimeout(resolve, 0))
    signal?.throwIfAborted()
    start = performance.now()
  }
  const properties = new Map<string, string>()
  const visible = accessiblePages(workspace.pages, true)
  const pages = visible.filter(page => !page.taskRecord)
  for (const page of pages) {
    if (performance.now()-start > 6) await yieldToInput()
    for (const row of page.database?.rows ?? []) {
      properties.set(row.pageId, Object.values(row.values).map(String).join(' '))
    }
  }
  const byId = new Map(visible.map(page => [page.id,page]))
  const entries: SearchEntry[] = []
  for (const page of pages) {
    if (performance.now()-start > 6) await yieldToInput()
    let parent = page.parentId
    const path:string[] = []
    const seen = new Set<string>()
    while (parent && !seen.has(parent)) {
      seen.add(parent)
      const item = byId.get(parent)
      if (!item) break
      path.unshift(titleOf(item))
      parent = item.parentId
    }
    const folder = path.join(' / ')
    const extra = properties.get(page.id) ?? ''
    const cachedPage = pagesByObject.get(page)
    if (cachedPage?.locale === locale && cachedPage.properties === extra && cachedPage.entry.path === folder &&
      (!cachedPage.assets || cachedPage.assets.deref() === workspace.assets)) {
      entries.push(cachedPage.entry)
      continue
    }
    const files = page.blocks.flatMap(block => {
      if (block.kind!=='file' || !block.asset) return []
      const asset=workspace.assets[block.asset]
      return asset?[{id:block.asset,asset,name:page.fileKind?page.title:asset.name,blockId:page.fileKind?undefined:block.id}]:[]
    })
    const fields = [
      { text: titleOf(page), score: 3 },
      ...page.blocks.map(blockField),
      { text: extra, score: 2 },
    ].filter(field => field.text).map(field => 'normalized' in field ? field as SearchField : { ...field, normalized: normalize(field.text) })
    const entry = { page, fields, path:folder, files }
    pagesByObject.set(page, { locale, properties:extra, assets:page.blocks.some(b => b.kind === 'file') ? new WeakRef(workspace.assets) : undefined, entry })
    entries.push(entry)
  }
  for (const page of visible) {
    if (performance.now()-start > 6) await yieldToInput()
    for (const task of pageTasks(page)) entries.push(taskEntry(task, byId))
  }
  indexes.set(workspace, { locale, entries })
  return entries
}
