import { ReplacePanel } from './ReplacePanel'
import { accepts, parseSearch, normalize, indexFile, kinds } from './search-index'
import type { Asset, Block } from '../../data/model'
import { ArrowUpRight, Circle, CircleCheck, Search } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { accessiblePages, titleOf, type Page, type ProjectSpace, type Workspace } from '../../data/model'
import { blockPlainText } from '../../sheet/sheet'
import { boardText } from '../../data/board'
import { translate, useTranslation } from '../../i18n'
import { pageTasks, taskId, TASKS_ID, type Task } from '../../tasks/tasks'
import { Modal, PageGlyph } from '../../ui/primitives'
import type { OpenPage } from '../navigation/tabs'

export type SearchScope = 'all' | 'space' | 'page'
export type SearchJump = { pageId: string; blockId?: string; taskId?: string }
type SearchResult = SearchJump & { space: ProjectSpace; page: Page; task?: Task; path:string; text: string; score: number }
type SearchField = { blockId?: string; text: string; normalized: string; score: number }
type SearchEntry = { page: Page; task?: Task; path:string; fields: SearchField[]; files:{id:string;asset:Asset;name:string;blockId?:string}[] }

function resultTitle(result: SearchResult) {
  return result.task ? result.task.item.text || translate('未命名待办') : titleOf(result.page)
}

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

function indexWorkspace(workspace: Workspace): SearchEntry[] {
  const properties = new Map<string, string>()
  const visible = accessiblePages(workspace.pages, true)
  const pages = visible.filter(page => !page.taskRecord)
  for (const page of pages) {
    for (const row of page.database?.rows ?? []) {
      properties.set(row.pageId, Object.values(row.values).map(String).join(' '))
    }
  }
  const byId = new Map(visible.map(page => [page.id,page]))
  const entries: SearchEntry[] = pages.map(page => {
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
    const files = page.blocks.flatMap(block => {
      if (block.kind!=='file' || !block.asset) return []
      const asset=workspace.assets[block.asset]
      return asset?[{id:block.asset,asset,name:page.fileKind?page.title:asset.name,blockId:page.fileKind?undefined:block.id}]:[]
    })
    const fields = [
      { text: titleOf(page), score: 3 },
      ...page.blocks.map(blockField),
      { text: properties.get(page.id) ?? '', score: 2 },
    ].filter(field => field.text).map(field => 'normalized' in field ? field as SearchField : { ...field, normalized: normalize(field.text) })
    return { page, fields, path:path.join(' / '), files }
  })
  for (const page of visible) {
    for (const task of pageTasks(page)) entries.push(taskEntry(task, byId))
  }
  return entries
}

function search(entries: SearchEntry[], space: ProjectSpace, terms: string[], filters:Map<string,string>, pageId?: string): SearchResult[] {
  const hits: SearchResult[] = entries.flatMap(({ page, fields, path, task }): SearchResult[] => {
    if (task && (pageId || (!terms.length && !filters.size))) return []
    if (!accepts(page,space,filters,path,task)) return []
    if (pageId && page.id !== pageId) return []
    if (task) {
      let score = 0
      for (const term of terms) {
        const field = fields.find(field => field.normalized.includes(term))
        if (!field) return []
        score += field.score
      }
      return [{ page, space, task, path, pageId: TASKS_ID, taskId: task.id, text: fields[1].text, score: terms.length ? score + 4 : 0 }]
    }
    const base = { page, pageId: page.id, space, path }
    if (!terms.length) return [{ ...base, text: fields.find(field => field.blockId)?.text ?? '', score: 0 }]
    const covered = new Set<string>()
    const matches = fields.flatMap(({ normalized, blockId, text, score }) => {
      const hits = terms.filter(term => normalized.includes(term))
      if (!hits.length || (pageId && hits.length !== terms.length)) return []
      for (const term of hits) covered.add(term)
      return [{ ...base, blockId, text, score: hits.length * 4 + score }]
    })
    if (pageId) return matches
    if (covered.size !== terms.length) return []
    return matches.sort((a, b) => b.score - a.score).slice(0, 1)
  })
  // 同一个待办块命中正文和待办时只展示待办。限定文档或页内查找时仍跳到原块。
  const taskHits = new Set(hits.flatMap(hit => hit.task && !hit.page.taskRecord ? [hit.task.id] : []))
  return taskHits.size ? hits.filter(hit => !hit.blockId || !taskHits.has(taskId(hit.pageId, hit.blockId))) : hits
}

function excerpt(text: string, terms: string[]) {
  const line = text.replace(/\s+/g, ' ').trim()
  const normalized = normalize(line)
  const positions = terms.map(term => normalized.indexOf(term)).filter(offset => offset >= 0)
  const hit = positions.length ? Math.min(...positions) : 0
  const start = Math.max(0, hit - 24)
  const end = Math.min(line.length, hit + 86)
  return `${start ? '…' : ''}${line.slice(start, end)}${end < line.length ? '…' : ''}`
}

function SearchText({ text, terms }: { text: string; terms: string[] }) {
  if (!terms.length) return text
  const normalized = normalize(text)
  // 规范化可能改变字符数量，因此只使用能映射回原文的位置偏移。
  const haystack = normalized.length === text.length ? normalized : text.toLocaleLowerCase()
  if (haystack.length !== text.length) return text
  const parts = []
  let offset = 0
  while (offset < text.length) {
    const hits = terms.map(term => ({ term, start: haystack.indexOf(term, offset) })).filter(hit => hit.start >= 0)
    const hit = hits.sort((a, b) => a.start - b.start || b.term.length - a.term.length)[0]
    if (!hit) { parts.push(text.slice(offset)); break }
    const end = hit.start + hit.term.length
    parts.push(text.slice(offset, hit.start), <mark key={hit.start}>{text.slice(hit.start, end)}</mark>)
    offset = end
  }
  return parts
}

export function WorkspaceSearch({ replace, initialScope, page, workspace, space, spaces, loadSpace, close, open }: {
  replace?: { blocks: Block[]; commit: (next: Block[]) => void }
  initialScope: SearchScope; page?: Page; workspace: Workspace; space: ProjectSpace; spaces: ProjectSpace[]
  loadSpace: (id: string) => Promise<Workspace>; close: () => void
  open: (spaceId: string, jump: SearchJump, gesture: Parameters<OpenPage>[1]) => Promise<void>
}) {
  const t = useTranslation()
  const [scope, setScope] = useState(initialScope)
  const [replacing, setReplacing] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [other, setOther] = useState<{ space: ProjectSpace; entries: SearchEntry[] }[]>()
  const [unavailable, setUnavailable] = useState(0)
  const [opening, setOpening] = useState(false)
  const [error, setError] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const selected = useRef<HTMLButtonElement>(null)
  const keyboard = useRef(false)
  const [kind,setKind] = useState('all')
  const parsed = useMemo(()=>parseSearch(query,kind,scope==='page'),[query,kind,scope])
  const {terms,filters} = parsed
  const filtered = terms.length>0 || filters.size>0
  const searchFiles = scope !== 'page' && terms.length > 0 &&
    !['task', 'todo', kinds.task].includes(filters.get('type') ?? '') && !['done', 'open'].includes(filters.get('is') ?? '')
  const searchingAll = scope === 'all' && filtered
  const current = useMemo(() => indexWorkspace(workspace), [workspace])

  useEffect(() => {
    if (!searchingAll || other) return
    let live = true
    const targets = spaces.filter(candidate => candidate.id !== space.id)
    void Promise.allSettled(targets.map(async target => ({ space: target, entries: indexWorkspace(await loadSpace(target.id)) })))
      .then(results => {
        if (!live) return
        setOther(results.flatMap(result => result.status === 'fulfilled' ? [result.value] : []))
        setUnavailable(results.filter(result => result.status === 'rejected').length)
      })
    return () => { live = false }
  }, [searchingAll, other, spaces, space.id, loadSpace])

  const groups = useMemo(()=>[{space,entries:current},...(searchingAll?other??[]:[])],[space,current,searchingAll,other])
  const immediate = useMemo(()=>scope==='page' && (!page || !terms.length) ? [] :
    groups.flatMap(g=>search(g.entries,g.space,terms,filters,scope==='page'?page?.id:undefined)),[groups,scope,page,parsed])
  const [body,setBody] = useState<{base:SearchResult[]; hits:SearchResult[]; done:boolean}>()
  useEffect(()=>{
    if (!searchFiles) return
    let live = true
    const hits:SearchResult[] = []
    const timer = window.setTimeout(async()=>{
      const found = new Set(immediate.filter(r => {
        if (!r.task) return true
        const title = normalize(r.task.item.text)
        return terms.every(term => title.includes(term))
      }).map(r => r.page))
      let last = performance.now()
      for (const group of groups) for (const entry of group.entries) {
        if (!live) return
        if (!entry.files.length || found.has(entry.page) || !accepts(entry.page,group.space,filters,entry.path)) continue
        for (const file of entry.files) {
          if (!live) return
          const data = await indexFile(file.id,file.asset,file.name).catch(()=>undefined)
          if (data) {
          const results = search([{ ...entry,fields:[...entry.fields,{ ...data,blockId:file.blockId,score:1 }] }],group.space,terms,filters)
          for (const hit of results) hits.push({...hit,blockId:file.blockId,text:excerpt(data.text,terms)})
          if (results.length) break
          }
        }
        if (live && performance.now()-last>40) {
          setBody({base:immediate,hits:[...hits],done:false})
          await new Promise(resolve=>window.setTimeout(resolve,0))
          last = performance.now()
        }
      }
      if (live) setBody({base:immediate,hits,done:true})
    },180)
    return ()=>{live=false;window.clearTimeout(timer)}
  },[immediate,groups,parsed,scope])
  const matches = useMemo(()=>[...immediate,...(body?.base===immediate?body.hits:[])]
    .sort((a,b)=>b.score-a.score || b.page.updatedAt.localeCompare(a.page.updatedAt)),[immediate,body])
  const indexing = searchFiles && (body?.base!==immediate || !body.done)
  const results = matches.slice(0, filtered ? 100 : 18)
  const index = Math.min(active, results.length - 1)

  useLayoutEffect(() => {
    if (keyboard.current) selected.current?.scrollIntoView({ block: 'nearest' })
    keyboard.current = false
  }, [index, query])

  async function choose(result: SearchResult, gesture: Parameters<OpenPage>[1]) {
    if (opening) return
    setOpening(true)
    setError(false)
    try {
      const jump = result.task ? { pageId: TASKS_ID, taskId: result.task.id } : { pageId: result.pageId, blockId: result.blockId }
      await open(result.space.id, jump, gesture)
      close()
    } catch { setError(true); setOpening(false) }
  }

  const preview = results[index]
  return <Modal className={scope==='page'?'':'library-search'} title={t(scope === 'page' ? '页内查找' : '搜索资料库')} wide initialFocus={input} close={close}>
    <div className="search-field">
      <Search size={19} aria-hidden="true" />
      <input ref={input} type="search" value={query} aria-label={t(scope === 'page' ? '页内查找' : '搜索资料库')}
        placeholder={scope === 'page' ? t('页内查找') : t('搜文档、待办、文件或表格')}
        onChange={event => { keyboard.current = true; setQuery(event.target.value); setActive(0); setError(false) }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.keyCode === 229 || !results.length || scope === 'page' && replacing) return
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            keyboard.current = true
            setActive((index + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length)
          } else if (event.key === 'Enter') {
            event.preventDefault()
            void choose(results[index], event)
          }
        }} />
      {scope === 'page' && replace && <button className="soft-button" aria-expanded={replacing}
        onClick={() => setReplacing(value => !value)}>{replacing ? t('收起替换') : t('替换')}</button>}
      <select className="search-scope" aria-label={t('搜索范围')} value={scope} onChange={event => {
        setScope(event.target.value as SearchScope)
        setActive(0)
        input.current?.focus()
      }}>
        <option value="all">{t('所有空间')}</option>
        <option value="space">{t('当前空间')}</option>
        {page && <option value="page">{t('当前页面')}</option>}
      </select>
    </div>
    {scope === 'page' && replacing && replace && page && <ReplacePanel key={query} {...replace} query={query}
      jump={blockId => { void open(space.id, { pageId: page.id, blockId }, undefined).then(close, () => setError(true)) }} />}
    {scope!=='page' && <div className="manage-tabs">
      {Object.entries(kinds).map(([id,label])=><button key={id} aria-pressed={kind===id} onClick={()=>{
        setKind(id); setActive(0); input.current?.focus()
      }}>{t(label)}</button>)}
    </div>}
    <div className={scope==='page'?'':'search-columns'}>
    <div className="search-results" hidden={scope === 'page' && replacing && !!replace} aria-busy={searchingAll && !other}>
      <div className="search-label" role="status">{searchingAll && !other ? t('正在搜索其他空间…') : indexing ? t('正在检索本机文件…') : filtered
        ? t('{0} 条结果', matches.length) : scope !== 'page' ? t('近期修改') : ''}</div>
      {searchingAll && unavailable > 0 && <p className="quiet-empty">{t('{0} 个空间暂时无法搜索', unavailable)}</p>}
      {results.map((item, position) => <button key={`${item.space.id}:${item.pageId}:${item.taskId ?? item.blockId ?? position}`}
        ref={position === index ? selected : undefined} className={position === index ? 'highlight' : ''}
        disabled={opening} onPointerMove={() => setActive(position)} onClick={event => void choose(item, event)}>
        {item.task ? (item.task.item.checked ? <CircleCheck size={16} /> : <Circle size={16} />) : <PageGlyph icon={item.page.icon} />}
        <span><strong><SearchText text={resultTitle(item)} terms={terms} /></strong>
          {item.task ? <small><SearchText terms={terms} text={[item.task.item.checked ? t('已完成') : t('待办'), item.task.data.due, item.path].filter(Boolean).join(' · ')} /></small>
            : item.text && <small><SearchText text={excerpt(item.text, terms)} terms={terms} /></small>}</span>
        {searchingAll && <small className="search-space-name">{item.space.name}</small>}
        <ArrowUpRight size={15} aria-hidden="true" />
      </button>)}
      {!results.length && filtered && !indexing && !(searchingAll && !other) && <div className="quiet-empty">{t('没找到匹配的内容')}</div>}
      {error && <p className="form-error" role="alert">{t('无法打开页面')}</p>}
    </div>
    {scope!=='page' && <aside className="search-preview">{preview && <>
      <small>{[preview.space.name,preview.path].filter(Boolean).join(' / ')}</small>
      <h3><SearchText text={resultTitle(preview)} terms={terms} /></h3>
      <small>{preview.task ? [preview.task.item.checked ? t('已完成') : t('待办'), preview.task.data.due, preview.task.data.time].filter(Boolean).join(' ')
        : new Date(preview.page.updatedAt).toLocaleString()}</small>
      <p><SearchText text={preview.text.length>700 && terms.length ? excerpt(preview.text,terms) : preview.text.slice(0,700)} terms={terms}/></p>
      <button className="soft-button" onClick={event=>void choose(preview,event)}>{t('打开')}</button>
    </>}</aside>}
    </div>
  </Modal>
}
