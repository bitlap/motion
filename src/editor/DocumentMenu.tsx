import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowRightToLine, ChevronRight, Copy, Ellipsis, FilePlus2, Image, ListTree, Maximize2, Search, Trash2, Type } from 'lucide-react'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import { pageRevision, type Block, type Page, type PageFont } from '../data/model'

const fonts: { id: PageFont; label: string }[] = [
  { id: 'sans', label: '默认' },
  { id: 'serif', label: '衬线' },
  { id: 'mono', label: '等宽' },
]
export const documentFont = (font?: PageFont) => font === 'serif' || font === 'mono' ? font : 'sans'

type DocumentActions = {
  page: Page; outline: boolean
  setAppearance: (value: Pick<Page, 'font' | 'fullWidth' | 'showOutline'>) => void
  toggleCover: () => void; addChild: () => void; duplicate: () => void; move?: () => void; trash?: () => void
}

export function DocumentMenu({ open, setOpen, ...actions }: DocumentActions & { open: boolean; setOpen: (value: boolean) => void }) {
  const anchor = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const id = useId()

  useEffect(() => {
    if (!open) return
    function dismiss(event: PointerEvent) {
      if (!anchor.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [open, setOpen])

  function run(action: () => void) {
    trigger.current?.focus()
    setOpen(false)
    action()
  }

  return <div ref={anchor} className="page-menu-anchor" onBlur={event => {
    if (open && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false)
  }} onKeyDown={event => {
    if (open && event.key === 'Escape' && !event.nativeEvent.isComposing) {
      event.stopPropagation()
      trigger.current?.focus()
      setOpen(false)
    }
  }}>
    <button ref={trigger} type="button" className="icon-button" title="页面操作" aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={() => setOpen(!open)}><Ellipsis size={20} /></button>
    {open && <DocumentActionsPanel id={id} run={run} {...actions} />}
  </div>
}

function DocumentActionsPanel({ id, run, page, outline, setAppearance, toggleCover, addChild, duplicate, move, trash }: DocumentActions & {
  id: string; run: (action: () => void) => void
}) {
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState(false)
  const search = useRef<HTMLInputElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const filter = query.trim().toLocaleLowerCase()
  const matches = (label: string) => label.toLocaleLowerCase().includes(filter)
  const fontMatch = matches('外观与布局 字体 默认 无衬线 衬线 等宽')
  const widthMatch = !page.database && matches('外观与布局 全宽 宽度')
  const outlineMatch = !page.database && matches('外观与布局 显示目录 大纲')
  const coverMatch = matches('外观与布局 添加封面 移除封面')
  const appearanceMatch = fontMatch || widthMatch || outlineMatch || coverMatch
  const appearanceOpen = expanded || !!filter
  const actions = [
    { label: '创建副本', keywords: '复制', icon: Copy, action: duplicate },
    { label: '移动页面', keywords: '目录 空间', icon: ArrowRightToLine, action: move },
    { label: '添加子页面', keywords: '新建', icon: FilePlus2, action: addChild },
  ].filter(item => item.action && matches(`${item.label} ${item.keywords}`))
  const trashMatch = trash && matches('移入回收站 删除页面')
  const summaryMatch = matches('文档摘要 修订版本 修改时间 字数')

  useLayoutEffect(() => search.current?.focus(), [])

  return <div ref={panel} id={id} className="popover page-menu popover-enter" role="group" aria-label="页面操作">
    <div className="page-menu-search">
      <Search size={16} aria-hidden="true" />
      <input ref={search} aria-label="筛选页面操作" placeholder="筛选操作…" value={query} onChange={event => setQuery(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'ArrowDown' && !event.nativeEvent.isComposing) {
            event.preventDefault()
            panel.current?.querySelector('button')?.focus()
          }
        }} />
    </div>
    {actions.length > 0 && <div className="page-menu-section">
      {actions.map(({ label, icon: Icon, action }) => action && <button key={label} type="button" onClick={() => run(action)}><Icon size={16} />{label}</button>)}
    </div>}
    {appearanceMatch && <div className="page-menu-section">
      {!filter && <button type="button" className="page-menu-disclosure" aria-expanded={appearanceOpen} aria-controls={appearanceOpen ? `${id}-appearance` : undefined}
        onClick={() => setExpanded(!expanded)}><Type size={16} />外观与布局<ChevronRight size={15} className="page-menu-chevron" /></button>}
      {appearanceOpen && <div className="page-menu-appearance" id={`${id}-appearance`}>
        {fontMatch && <div className="page-menu-fonts" role="group" aria-label="文档字体">
          {fonts.map(font => <button key={font.id} type="button" data-page-font={font.id} aria-pressed={documentFont(page.font) === font.id}
            onClick={() => setAppearance({ font: font.id })}><span aria-hidden="true">Aa</span>{font.label}</button>)}
        </div>}
        {widthMatch && <button type="button" role="switch" aria-checked={!!page.fullWidth} onClick={() => setAppearance({ fullWidth: !page.fullWidth })}>
          <Maximize2 size={15} />全宽<span className="page-menu-switch" aria-hidden="true" />
        </button>}
        {outlineMatch && <button type="button" role="switch" aria-checked={outline} onClick={() => setAppearance({ showOutline: !outline })}>
          <ListTree size={15} />显示目录<span className="page-menu-switch" aria-hidden="true" />
        </button>}
        {coverMatch && <button type="button" onClick={() => run(toggleCover)}><Image size={15} />{page.cover ? '移除封面' : '添加封面'}</button>}
      </div>}
    </div>}
    {trashMatch && <div className="page-menu-section">
      <button type="button" className="danger" onClick={() => run(trash)}><Trash2 size={16} />移入回收站</button>
    </div>}
    {summaryMatch && <DocumentSummary page={page} />}
    {!actions.length && !appearanceMatch && !trashMatch && !summaryMatch && <p className="page-menu-empty" role="status">没有匹配的操作</p>}
  </div>
}

const parser = unified().use(remarkParse).use(remarkGfm)

type MarkdownNode = { type: string; value?: string; alt?: string | null; children?: MarkdownNode[] }

function markdownText(node: MarkdownNode): string {
  if (node.type === 'html') return ''
  if (node.type === 'break') return ' '
  if (typeof node.value === 'string') return node.value
  if (typeof node.alt === 'string') return node.alt
  const inline = ['paragraph', 'heading', 'tableCell', 'strong', 'emphasis', 'delete', 'link', 'linkReference'].includes(node.type)
  return node.children?.map(markdownText).join(inline ? '' : ' ') ?? ''
}

function documentWordCount(title: string, blocks: Block[]) {
  const text = [title, ...blocks.flatMap(block => {
    if (block.kind === 'page' || block.kind === 'divider') return []
    if (block.kind === 'code' || block.kind === 'file' || block.kind === 'image') return [block.text]
    return [markdownText(parser.parse(block.text)), block.kind === 'toggle' ? block.extra ?? '' : '']
  })].join(' ')
  // Each Han character counts as one word. Group letters and digits in other scripts.
  const separated = text.replace(/\p{Script=Han}/gu, ' $& ')
  return separated.match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:['’][\p{L}\p{N}\p{M}]+)*/gu)?.length ?? 0
}

function DocumentSummary({ page }: { page: Page }) {
  const wordCount = useMemo(() => documentWordCount(page.title, page.blocks), [page.title, page.blocks])
  const date = new Date(page.updatedAt)
  const modified = Number.isNaN(date.getTime()) ? '未知' : new Intl.DateTimeFormat('zh-CN', {
    dateStyle: 'medium', timeStyle: 'short',
  }).format(date)
  return <div className="page-menu-summary">
    <h2>文档摘要</h2>
    <dl>
      <div><dt>修订版本</dt><dd>v{pageRevision(page)}</dd></div>
      <div><dt>修改时间</dt><dd>{modified}</dd></div>
      <div><dt>字数</dt><dd>{wordCount.toLocaleString('zh-CN')}</dd></div>
    </dl>
  </div>
}
