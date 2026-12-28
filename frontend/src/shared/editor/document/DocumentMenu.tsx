import { useDocumentSubmenu } from './use-document-submenu'
import { useCompactLayout } from '../../ui/useCompactLayout'
import { isMobile } from '../../../platform/runtime'
import { useTranslation, getLocale } from '../../i18n'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowRightToLine, ChevronLeft, ChevronRight, Copy, Ellipsis, FileDown, FilePlus2, History, Image, Link2, ListTree, Maximize2, Search, Trash2, Type } from 'lucide-react'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import { pageOutlineSide, pageRevision, pageTextSize, titleOf, type Block, type OutlineSide, type Page, type PageAppearance, type PageFont, type PageTextSize } from '../../data/model'
import { blockPlainText, blockMarkdownSource } from '../../sheet/sheet'
import { boardText } from '../../data/board'
import { Modal, PageGlyph } from '../../ui/primitives'
import type { OpenPage } from '../../workspace/navigation/tabs'

const fonts: { id: PageFont; label: string }[] = [
  { id: 'sans', label: '默认' },
  { id: 'serif', label: '衬线' },
  { id: 'mono', label: '等宽' },
]
export const documentFont = (font?: PageFont) => font === 'serif' || font === 'mono' ? font : 'sans'

const textSizes: { id: PageTextSize; label: string }[] = [
  { id: 'small', label: '小' },
  { id: 'default', label: '默认' },
  { id: 'large', label: '大' },
]

const outlineOptions: { id: OutlineSide | 'none'; label: string }[] = [
  { id: 'left', label: '左侧' },
  { id: 'right', label: '右侧' },
  { id: 'none', label: '无' },
]

type DocumentActions = {
  page: Page; pages: Page[]; outline: boolean; navigate: OpenPage
  setAppearance: (value: PageAppearance) => void
  toggleCover: () => void; addChild: () => void; duplicate: () => void; move?: () => void; trash?: () => void
  history: () => void; find: () => void; exportMarkdown: () => void; exportHtml?: () => void; exportPackage?: () => void; exportCsv?: () => void; exportPdf: () => void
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
    {open && <DocumentActionsPanel id={id} compact={compact} dismiss={() => setOpen(false)} run={run} {...actions} />}
  </div>
}

function DocumentActionsPanel({
  id, compact, dismiss, run, page, pages, outline, navigate, setAppearance, toggleCover, addChild, duplicate, move, trash, history, find, exportMarkdown, exportHtml, exportPackage, exportCsv, exportPdf,
}: DocumentActions & {
  id: string; compact: boolean; dismiss: () => void; run: (action: () => void) => void
}) {
  const t = useTranslation()
  const [query, setQuery] = useState('')
  const menu = useDocumentSubmenu(id, compact)
  const search = useRef<HTMLInputElement>(null)
  const filter = query.trim().toLocaleLowerCase()
  const matches = (label: string) => (label + ' ' + t(label)).toLocaleLowerCase().includes(filter)
  const fontMatch = matches(t('外观与布局 字体 默认 无衬线 衬线 等宽'))
  const isDocument = !page.database && !page.sheet
  const textSizeMatch = isDocument && matches('外观与布局 字体大小 字号')
  const widthMatch = isDocument && matches(t('外观与布局 全宽 宽度'))
  const outlineMatch = isDocument && matches(t('外观与布局 显示目录 目录位置 左侧 右侧 无 大纲'))
  const outlineChoice = outline ? pageOutlineSide(page) : 'none'
  const coverMatch = isDocument && matches(t('外观与布局 添加封面 移除封面'))
  const appearanceMatch = fontMatch || textSizeMatch || widthMatch || outlineMatch || coverMatch
  const actions = [
    { label: t('页内查找'), keywords: t('搜索'), icon: Search, action: find },
    { label: t('在新标签打开'), keywords: t('页面'), icon: FilePlus2, action: () => navigate(page.id, { newTab: true, foreground: true }) },
    { label: t('创建副本'), keywords: t('复制'), icon: Copy, action: duplicate },
    { label: t('移动页面'), keywords: t('目录 空间'), icon: ArrowRightToLine, action: move },
    { label: t('添加子页面'), keywords: t('新建'), icon: FilePlus2, action: addChild },
  ].filter(item => item.action && matches(`${item.label} ${item.keywords}`))
  const formats = [
    { name: 'PDF', label: t('导出 PDF'), action: exportPdf },
    { name: 'Markdown', label: t('导出 Markdown'), action: exportMarkdown },
    ...(exportHtml ? [{ name:'HTML', label:t('导出 HTML'), action:exportHtml }] : []),
    ...(exportPackage ? [{ name:t('Motion 文档包'), label:t('Motion 文档包'), action:exportPackage }] : []),
    ...(exportCsv ? [{ name: 'CSV', label: t('导出 CSV'), action: exportCsv }] : []),
  ].filter(format => matches(format.label) || matches(t('导出')))
  const trashMatch = trash && matches(t('移入回收站 删除页面'))
  const historyMatch = matches(`${t('页面历史')} ${t('修订版本')}`) || matches(t('文档摘要'))
  const summaryMatch = historyMatch || matches(t('文档摘要 修订版本 修改时间 字数 引用此页 页面历史'))

  // 移动端仅在用户点选筛选框时弹出键盘，避免菜单刚打开就被键盘遮挡。
  useLayoutEffect(() => { if (!isMobile && !compact) search.current?.focus() }, [compact])

  const appearance = <div className="page-menu-appearance">
    {fontMatch && <div className="page-menu-fonts" role="group" aria-label={t('文档字体')}>
      {fonts.map(font => <button key={font.id} type="button" data-page-font={font.id} aria-pressed={documentFont(page.font) === font.id}
        onClick={() => setAppearance({ font: font.id })}><span aria-hidden="true">Aa</span>{t(font.label)}</button>)}
    </div>}
    {textSizeMatch && <div className="page-menu-option-row">
      <span id={`${id}-text-size`}><Type size={15} aria-hidden="true" />{t('字体大小')}</span>
      <div role="radiogroup" aria-labelledby={`${id}-text-size`}>
        {textSizes.map(({ id: size, label }) => <label key={size}>
          <input type="radio" name={`${id}-size`} checked={pageTextSize(page) === size}
            onChange={() => setAppearance({ textSize: size === 'default' ? undefined : size })} />
          <span>{t(label)}</span>
        </label>)}
      </div>
    </div>}
    {widthMatch && <button type="button" role="switch" aria-checked={!!page.fullWidth} onClick={() => setAppearance({ fullWidth: !page.fullWidth })}>
      <Maximize2 size={15} />{t('全宽')}<span className="page-menu-switch" aria-hidden="true" />
    </button>}
    {outlineMatch && <div className="page-menu-option-row">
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
  </div>
  const exportOptions = formats.map(format => <button key={format.name} type="button" aria-label={format.label}
    onClick={() => run(format.action)}>{filter ? format.label : format.name}</button>)

  const contents = <>
    <div ref={menu.main} id={id} hidden={compact && !!menu.active} className="popover page-menu popover-enter" role="group" aria-label={t('页面操作')}>
      <div className="page-menu-search">
        <Search size={16} aria-hidden="true" />
        <input ref={search} aria-label={t('筛选页面操作')} placeholder={t('筛选操作…')} value={query} onChange={event => {
          menu.close()
          setQuery(event.target.value)
        }}
          onKeyDown={event => {
            if (event.key === 'ArrowDown' && !event.nativeEvent.isComposing) {
              event.preventDefault()
              menu.main.current?.querySelector<HTMLButtonElement>('button')?.focus()
            }
          }} />
      </div>
      {(actions.length > 0 || formats.length > 0) && <div className="page-menu-section">
        {actions.map(({ label, icon: Icon, action }) => action && <button key={label} type="button" onClick={() => run(action)}><Icon size={16} />{label}</button>)}
        {formats.length > 0 && (filter ? exportOptions : <button type="button" className="page-menu-branch" {...menu.triggerProps('export')}>
          <FileDown size={16} />{t('导出')}<ChevronRight size={15} className="page-menu-chevron" aria-hidden="true" />
        </button>)}
      </div>}
      {appearanceMatch && <div className="page-menu-section">
        {filter ? appearance : <button type="button" className="page-menu-branch" {...menu.triggerProps('appearance')}>
          <Type size={16} />{t('外观与布局')}<ChevronRight size={15} className="page-menu-chevron" aria-hidden="true" />
        </button>}
      </div>}
      {trashMatch && <div className="page-menu-section">
        <button type="button" className="danger" onClick={() => run(trash)}><Trash2 size={16} />{t('移入回收站')}</button>
      </div>}
      {summaryMatch && <DocumentSummary page={page} pages={pages} navigate={navigate} run={run}
        openHistory={historyMatch ? () => run(history) : undefined} />}
      {!actions.length && !formats.length && !appearanceMatch && !trashMatch && !summaryMatch && <p className="page-menu-empty" role="status">{t('没有匹配的操作')}</p>}
    </div>
    {menu.active && <div ref={menu.flyout} key={menu.active} data-branch={menu.active} id={`${id}-${menu.active}`} className="popover page-menu page-menu-flyout" role="dialog"
      aria-labelledby={`${id}-${menu.active}-trigger`} onPointerEnter={menu.cancelHover} onPointerLeave={menu.onPointerLeave}>
      {compact && <button type="button" className="page-menu-back" aria-label={t('返回')} onClick={() => menu.close(true)}>
        <ChevronLeft size={16} />{menu.active === 'export' ? t('导出') : t('外观与布局')}
      </button>}
      {menu.active === 'export' ? exportOptions : appearance}
    </div>}
  </>
  return <div onKeyDownCapture={menu.onKeyDownCapture}>
    {compact ? <Modal title={t('页面操作')} close={dismiss} className="mobile-actions-dialog">{contents}</Modal> : contents}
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
    if (block.sheetData || block.kind === 'code') return [blockPlainText(block)]
    if (block.kind === 'page' || block.kind === 'divider') return []
    if (block.kind === 'board') return [boardText(block.board)]
    if (block.kind === 'file' || block.kind === 'image') return [block.text]
    return [markdownText(parser.parse(block.text)), block.kind === 'toggle' ? block.extra ?? '' : '']
  })].join(' ')
  // 每个汉字按一个字统计，其他文字按连续字母和数字分组。
  const separated = text.replace(/\p{Script=Han}/gu, ' $& ')
  return separated.match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:['’][\p{L}\p{N}\p{M}]+)*/gu)?.length ?? 0
}

function DocumentSummary({ page, pages, navigate, run, openHistory }: {
  page: Page; pages: Page[]; navigate: OpenPage; run: (action: () => void) => void; openHistory?: () => void
}) {
  const t = useTranslation()
  const [showBacklinks, setShowBacklinks] = useState(false)
  const backlinksId = useId()
  const backlinksPanel = useRef<HTMLDivElement>(null)
  const pageLink = `motion-page:${page.id}`
  const backlinks = useMemo(() => pages.filter(item => item.id !== page.id &&
    item.blocks.some(entry => entry.target === page.id || blockMarkdownSource(entry).includes(pageLink))), [pages, page.id, pageLink])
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
    {openHistory && <button type="button" aria-haspopup="dialog" onClick={openHistory}>
      <History size={14} aria-hidden="true" />{t('页面历史')}
    </button>}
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
