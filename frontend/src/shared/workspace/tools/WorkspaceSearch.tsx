import { ReplacePanel } from './ReplacePanel'
import type { Block } from '../../data/model'
import { ArrowUpRight, Search } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { accessiblePages, titleOf, type Page, type ProjectSpace, type Workspace } from '../../data/model'
import { blockPlainText } from '../../sheet/sheet'
import { boardText } from '../../data/board'
import { useTranslation } from '../../i18n'
import { Modal, PageGlyph } from '../../ui/primitives'
import type { OpenPage } from '../navigation/tabs'

export type SearchScope = 'all' | 'space' | 'page'
export type SearchJump = { pageId: string; blockId?: string }
type SearchResult = SearchJump & { space: ProjectSpace; page: Page; text: string; score: number }
type SearchField = { blockId?: string; text: string; normalized: string; score: number }
type SearchEntry = { page: Page; fields: SearchField[] }

const normalize = (text: string) => text.normalize('NFKC').toLocaleLowerCase()

function indexWorkspace(workspace: Workspace): SearchEntry[] {
  const properties = new Map<string, string>()
  const pages = accessiblePages(workspace.pages)
  for (const page of pages) {
    for (const row of page.database?.rows ?? []) {
      properties.set(row.pageId, Object.values(row.values).map(String).join(' '))
    }
  }
  return pages.map(page => {
    const fields = [
      { text: titleOf(page), score: 3 },
      ...page.blocks.map(block => ({ blockId: block.id, text: [blockPlainText(block), block.extra, boardText(block.board)].filter(Boolean).join(' '), score: 2 })),
      { text: properties.get(page.id) ?? '', score: 2 },
    ].filter(field => field.text).map(field => ({ ...field, normalized: normalize(field.text) }))
    return { page, fields }
  })
}

function search(entries: SearchEntry[], space: ProjectSpace, terms: string[], pageId?: string): SearchResult[] {
  return entries.flatMap(({ page, fields }) => {
    if (pageId && page.id !== pageId) return []
    const base = { page, pageId: page.id, space }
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
  const terms = [...new Set(normalize(query).trim().split(/\s+/).filter(Boolean))]
  const searchingAll = scope === 'all' && terms.length > 0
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

  const matches = scope === 'page' && (!page || !terms.length) ? [] : [
    ...search(current, space, terms, scope === 'page' ? page?.id : undefined),
    ...(searchingAll ? other ?? [] : []).flatMap(item => search(item.entries, item.space, terms)),
  ].sort((a, b) => b.score - a.score || b.page.updatedAt.localeCompare(a.page.updatedAt))
  const results = matches.slice(0, terms.length ? 100 : 18)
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
      await open(result.space.id, { pageId: result.pageId, blockId: result.blockId }, gesture)
      close()
    } catch { setError(true); setOpening(false) }
  }

  return <Modal title={t(scope === 'page' ? '页内查找' : '搜索资料库')} wide initialFocus={input} close={close}>
    <div className="search-field">
      <Search size={19} aria-hidden="true" />
      <input ref={input} type="search" value={query} aria-label={t(scope === 'page' ? '页内查找' : '搜索资料库')}
        placeholder={t('搜标题、正文或多维表格内容')}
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
    <div className="search-results" hidden={scope === 'page' && replacing && !!replace} aria-busy={searchingAll && !other}>
      <div className="search-label" role="status">{searchingAll && !other ? t('正在搜索其他空间…') : terms.length
        ? t('{0} 条结果', matches.length) : scope !== 'page' ? t('近期修改') : ''}</div>
      {searchingAll && unavailable > 0 && <p className="quiet-empty">{t('{0} 个空间暂时无法搜索', unavailable)}</p>}
      {results.map((item, position) => <button key={`${item.space.id}:${item.pageId}:${item.blockId ?? position}`}
        ref={position === index ? selected : undefined} className={position === index ? 'highlight' : ''}
        disabled={opening} onPointerMove={() => setActive(position)} onClick={event => void choose(item, event)}>
        <PageGlyph icon={item.page.icon} />
        <span><strong><SearchText text={titleOf(item.page)} terms={terms} /></strong>
          {item.text && <small><SearchText text={excerpt(item.text, terms)} terms={terms} /></small>}</span>
        {searchingAll && <small className="search-space-name">{item.space.name}</small>}
        <ArrowUpRight size={15} aria-hidden="true" />
      </button>)}
      {!results.length && terms.length > 0 && !(searchingAll && !other) && <div className="quiet-empty">{t('没找到匹配的页面')}</div>}
      {error && <p className="form-error" role="alert">{t('无法打开页面')}</p>}
    </div>
  </Modal>
}
