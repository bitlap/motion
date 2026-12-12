import { useCompactLayout } from '../ui/useCompactLayout'
import { isMobile } from '../../platform/runtime'
import { useTranslation, getLocale } from '../i18n'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowRightToLine, ChevronRight, Copy, Ellipsis, FileDown, FilePlus2, History, Image, Link2, ListTree, Maximize2, Search, Trash2, Type } from 'lucide-react'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import { pageOutlineSide, pageRevision, titleOf, type Block, type OutlineSide, type Page, type PageAppearance, type PageFont } from '../data/model'
import { boardText } from '../data/board'
import { Modal, PageGlyph } from '../ui/primitives'
import type { OpenPage } from '../workspace/tabs'

const fonts: { id: PageFont; label: string }[] = [
  { id: 'sans', label: '默认' },
  { id: 'serif', label: '衬线' },
  { id: 'mono', label: '等宽' },
]
export const documentFont = (font?: PageFont) => font === 'serif' || font === 'mono' ? font : 'sans'

const outlineOptions: { id: OutlineSide | 'none'; label: string }[] = [
  { id: 'left', label: '左侧' },
  { id: 'right', label: '右侧' },
  { id: 'none', label: '无' },
]

type DocumentActions = {
  page: Page; pages: Page[]; outline: boolean; navigate: OpenPage
  setAppearance: (value: PageAppearance) => void
  toggleCover: () => void; addChild: () => void; duplicate: () => void; move?: () => void; trash?: () => void
  history: () => void; find: () => void; exportMarkdown: () => void; exportCsv?: () => void; exportPdf: () => void
}

export function DocumentMenu({ open, setOpen, ...actions }: DocumentActions & { open: boolean; setOpen: (value: boolean) => void }) {
  const t = useTranslation()
  const compact = useCompactLayout()
  const anchor = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const id = useId()

  useEffect(() => {
    if (!open || compact) return
    function dismiss(event: PointerEvent) {
      if (!anchor.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [open, setOpen, compact])

  function run(action: () => void) {
    trigger.current?.focus()
    setOpen(false)
    action()
  }

  return <div ref={anchor} className="page-menu-anchor" onBlur={event => {
    if (!compact && open && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false)
  }} onKeyDown={event => {
    if (open && event.key === 'Escape' && !event.nativeEvent.isComposing) {
      event.stopPropagation()
      trigger.current?.focus()
      setOpen(false)
    }
  }}>
    <button ref={trigger} type="button" className="icon-button" title={t('页面操作')} aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={() => setOpen(!open)}><Ellipsis size={20} /></button>
    {open && (compact ? <Modal title={t('页面操作')} close={() => setOpen(false)} className="mobile-actions-dialog">
      <DocumentActionsPanel id={id} run={run} {...actions} />
    </Modal> : <DocumentActionsPanel id={id} run={run} {...actions} />)}
  </div>
}

function DocumentActionsPanel({
  id, run, page, pages, outline, navigate, setAppearance, toggleCover, addChild, duplicate, move, trash, history, find, exportMarkdown, exportCsv, exportPdf,
}: DocumentActions & {
  id: string; run: (action: () => void) => void
}) {
  const t = useTranslation()
  const compact = useCompactLayout()
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState(compact || isMobile)
  const search = useRef<HTMLInputElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const filter = query.trim().toLocaleLowerCase()
  const matches = (label: string) => (label + ' ' + t(label)).toLocaleLowerCase().includes(filter)
  const fontMatch = matches(t('外观与布局 字体 默认 无衬线 衬线 等宽'))
  const widthMatch = !page.database && !page.sheet && matches(t('外观与布局 全宽 宽度'))
  const outlineMatch = !page.database && !page.sheet && matches(t('外观与布局 显示目录 目录位置 左侧 右侧 无 大纲'))
  const outlineChoice = outline ? pageOutlineSide(page) : 'none'
  const coverMatch = matches(t('外观与布局 添加封面 移除封面'))
  const appearanceMatch = fontMatch || widthMatch || outlineMatch || coverMatch
  const appearanceOpen = expanded || !!filter
  const actions = [
    { label: t('页内查找'), keywords: t('搜索'), icon: Search, action: find },
    { label: t('在新标签打开'), keywords: t('页面'), icon: FilePlus2, action: () => navigate(page.id, { newTab: true, foreground: true }) },
    { label: t('页面历史'), keywords: t('修订版本'), icon: History, action: history },
    { label: t('创建副本'), keywords: t('复制'), icon: Copy, action: duplicate },
    { label: t('移动页面'), keywords: t('目录 空间'), icon: ArrowRightToLine, action: move },
    { label: t('添加子页面'), keywords: t('新建'), icon: FilePlus2, action: addChild },
    { label: t('导出 Markdown'), keywords: 'Markdown', icon: FileDown, action: exportMarkdown },
    ...(exportCsv ? [{ label: t('导出 CSV'), keywords: 'CSV', icon: FileDown, action: exportCsv }] : []),
    { label: t('导出 PDF'), keywords: 'PDF', icon: FileDown, action: exportPdf },
  ].filter(item => item.action && matches(`${item.label} ${item.keywords}`))
  const trashMatch = trash && matches(t('移入回收站 删除页面'))
  const summaryMatch = matches(t('文档摘要 修订版本 修改时间 字数 引用此页 页面历史'))

  // 移动端仅在用户点选筛选框时弹出键盘，避免菜单刚打开就被键盘遮挡。
  useLayoutEffect(() => { if (!isMobile && !compact) search.current?.focus() }, [compact])

  return <div ref={panel} id={id} className="popover page-menu popover-enter" role="group" aria-label={t('页面操作')}>
    <div className="page-menu-search">
      <Search size={16} aria-hidden="true" />
      <input ref={search} aria-label={t('筛选页面操作')} placeholder={t('筛选操作…')} value={query} onChange={event => setQuery(event.target.value)}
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
        onClick={() => setExpanded(!expanded)}><Type size={16} />{t('外观与布局')}<ChevronRight size={15} className="page-menu-chevron" /></button>}
      {appearanceOpen && <div className="page-menu-appearance" id={`${id}-appearance`}>
        {fontMatch && <div className="page-menu-fonts" role="group" aria-label={t('文档字体')}>
          {fonts.map(font => <button key={font.id} type="button" data-page-font={font.id} aria-pressed={documentFont(page.font) === font.id}
            onClick={() => setAppearance({ font: font.id })}><span aria-hidden="true">Aa</span>{t(font.label)}</button>)}
        </div>}
        {widthMatch && <button type="button" role="switch" aria-checked={!!page.fullWidth} onClick={() => setAppearance({ fullWidth: !page.fullWidth })}>
          <Maximize2 size={15} />{t('全宽')}<span className="page-menu-switch" aria-hidden="true" />
        </button>}
        {outlineMatch && <div className="page-menu-outline-position">
          <span id={`${id}-outline-position`}><ListTree size={15} aria-hidden="true" />{t('显示目录')}</span>
          <div role="radiogroup" aria-labelledby={`${id}-outline-position`}>
            {outlineOptions.map(({ id: option, label }) => <label key={option}>
              <input type="radio" name={`${id}-outline`} checked={outlineChoice === option}
                onChange={() => setAppearance(option === 'none' ? { showOutline: false } : { showOutline: true, outlineSide: option })} />
              <span>{t(label)}</span>
            </label>)}
          </div>
        </div>}
        {coverMatch && <button type="button" onClick={() => run(toggleCover)}><Image size={15} />{page.cover ? t('移除封面') : t('添加封面')}</button>}
      </div>}
    </div>}
    {trashMatch && <div className="page-menu-section">
      <button type="button" className="danger" onClick={() => run(trash)}><Trash2 size={16} />{t('移入回收站')}</button>
    </div>}
    {summaryMatch && <DocumentSummary page={page} pages={pages} navigate={navigate} run={run} />}
    {!actions.length && !appearanceMatch && !trashMatch && !summaryMatch && <p className="page-menu-empty" role="status">{t('没有匹配的操作')}</p>}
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
    if (block.kind === 'board') return [boardText(block.board)]
    if (block.kind === 'code' || block.kind === 'file' || block.kind === 'image') return [block.text]
    return [markdownText(parser.parse(block.text)), block.kind === 'toggle' ? block.extra ?? '' : '']
  })].join(' ')
  // 每个汉字按一个字统计，其他文字按连续字母和数字分组。
  const separated = text.replace(/\p{Script=Han}/gu, ' $& ')
  return separated.match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:['’][\p{L}\p{N}\p{M}]+)*/gu)?.length ?? 0
}

function DocumentSummary({ page, pages, navigate, run }: {
  page: Page; pages: Page[]; navigate: OpenPage; run: (action: () => void) => void
}) {
  const t = useTranslation()
  const [showBacklinks, setShowBacklinks] = useState(false)
  const backlinksId = useId()
  const backlinksPanel = useRef<HTMLDivElement>(null)
  const pageLink = `motion-page:${page.id}`
  const backlinks = pages.filter(item => item.id !== page.id &&
    item.blocks.some(entry => entry.target === page.id || entry.text.includes(pageLink)))
  const wordCount = useMemo(() => documentWordCount(page.title, page.blocks), [page.title, page.blocks])
  const date = new Date(page.updatedAt)
  const modified = Number.isNaN(date.getTime()) ? t('未知') : new Intl.DateTimeFormat(getLocale(), {
    dateStyle: 'medium', timeStyle: 'short',
  }).format(date)

  useLayoutEffect(() => {
    if (showBacklinks) backlinksPanel.current?.scrollIntoView({ block: 'nearest' })
  }, [showBacklinks])

  return <div className="page-menu-summary">
    <h2>{t('文档摘要')}</h2>
    <dl>
      <div><dt>{t('修订版本')}</dt><dd>v{pageRevision(page)}</dd></div>
      <div><dt>{t('修改时间')}</dt><dd>{modified}</dd></div>
      <div><dt>{t('字数')}</dt><dd>{wordCount.toLocaleString(getLocale())}</dd></div>
    </dl>
    <button type="button" className="page-menu-disclosure summary-backlinks-toggle" aria-expanded={showBacklinks}
      aria-controls={backlinksId} onClick={() => setShowBacklinks(value => !value)}>
      <Link2 size={14} aria-hidden="true" />{t('引用此页')}
      <span className="summary-backlinks-count">{backlinks.length.toLocaleString(getLocale())}</span>
      <ChevronRight size={13} className="page-menu-chevron" aria-hidden="true" />
    </button>
    <div ref={backlinksPanel} id={backlinksId} className="summary-backlinks" role="region" aria-label={t('引用此页')} hidden={!showBacklinks}>
      {showBacklinks && (backlinks.length > 0 ? <ul>{backlinks.map(item => <li key={item.id}>
        <button type="button" onClick={event => run(() => navigate(item.id, event))}>
          <PageGlyph icon={item.icon} size={14} /><span>{titleOf(item)}</span>
        </button>
      </li>)}</ul> : <p>{t('暂无页面引用此页')}</p>)}
    </div>
  </div>
}
