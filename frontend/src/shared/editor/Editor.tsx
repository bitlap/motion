import { useTranslation, translate } from '../i18n'
import { Children, cloneElement, createContext, isValidElement, lazy, memo, Suspense, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type FocusEvent, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { AlignLeft, ArrowDown, ArrowUp, ArrowUpRight, Bold, CheckSquare, ChevronDown, ChevronRight, Code2, Columns2, FileText, GripVertical, Heading1, Heading2, Heading3, Image, Info, Italic, Link, List, ListOrdered, Minus, Palette, Paperclip, Plus, Quote, Shapes, Table2, Trash2, type LucideIcon } from 'lucide-react'
import Markdown, { defaultUrlTransform, type ExtraProps } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { block, headingLevel, isListKind, listStart, titleOf, type Asset, type Block, type BlockKind, type ColorRange, type Page, type TextColor } from '../data/model'
import { emptyBoard } from '../data/board'
import { useBlockDrag } from './block-drag'
import { recordBlocks, restoreBlocks, type BlockHistory } from './block-history'
import { normalizeColumns, placeBlock, removeFromColumns, type BlockSide } from './block-layout'
import type { documentLayout } from './section-layout'
import { codeFenceAt, emptyTableCell, hasInlineMarkdown, lineRange, markdownParagraph, markdownShortcut, pastedMarkdownBlocks,
  plainTableCell, readMarkdownFence, readMarkdownTable, remarkEditableParagraphs, remarkPreserveLines, stripClosingFence,
  updateMarkdownFence, writeMarkdownTable, type MarkdownFence, type MarkdownTable } from './markdown-input'
import { TableBlock } from './TableBlock'
import { InlineBlockInput, readBlockField, selectBlockField, splitBlockField, type BlockField } from './InlineBlockInput'
import { BlockPopover } from './BlockPopover'
import { IconPicker } from '../ui/IconPicker'
import { isPageIcon } from '../ui/icons'
import { PageGlyph } from '../ui/primitives'
import { useCompactLayout } from '../ui/useCompactLayout'
import { isMobile } from '../../platform/runtime'
import { InsertBlockMenu } from './InsertBlockMenu'
import { Redo2, Undo2 } from 'lucide-react'
import { BoardBlock } from './board/BoardBlock'
import { blobBuffer, readAsset } from '../data/storage'
import type { OpenPage } from '../workspace/tabs'
import { paintText, remarkTextColors, shiftTextColors, textColors } from './text-colors'

const CodeBlock = lazy(() => import('./CodeBlock').then(module => ({ default: module.CodeBlock })))

type BlockChoice = Exclude<BlockKind, 'toggle'> | 'table'

const choices: { kind: BlockChoice; label: string; icon: LucideIcon; keywords: string }[] = [
  { kind: 'text', label: '正文', icon: AlignLeft, keywords: 'text paragraph' },
  { kind: 'h1', label: '一级标题', icon: Heading1, keywords: 'h1 heading' },
  { kind: 'h2', label: '二级标题', icon: Heading2, keywords: 'h2 heading' },
  { kind: 'h3', label: '三级标题', icon: Heading3, keywords: 'h3 heading' },
  { kind: 'bullet', label: '项目列表', icon: List, keywords: 'bullet list' },
  { kind: 'numbered', label: '数字列表', icon: ListOrdered, keywords: 'number ordered list' },
  { kind: 'todo', label: '待办事项', icon: CheckSquare, keywords: 'todo checkbox' },
  { kind: 'quote', label: '引用', icon: Quote, keywords: 'quote' },
  { kind: 'callout', label: '提示框', icon: Info, keywords: 'callout info' },
  { kind: 'code', label: '代码', icon: Code2, keywords: 'code' },
  { kind: 'divider', label: '分割线', icon: Minus, keywords: 'divider' },
  { kind: 'page', label: '页面链接', icon: Link, keywords: 'link page' },
  { kind: 'image', label: '图片', icon: Image, keywords: 'image photo' },
  { kind: 'file', label: '附件', icon: Paperclip, keywords: 'file' },
  { kind: 'table', label: '表格', icon: Table2, keywords: 'table grid' },
  { kind: 'board', label: '画板', icon: Shapes, keywords: 'board whiteboard diagram flowchart 白板 流程图' },
  { kind: 'markdown', label: 'Markdown', icon: FileText, keywords: 'markdown' },
]
const formatActions = [
  { Icon: Bold, marker: '**', label: '粗体' },
  { Icon: Italic, marker: '*', label: '斜体' },
  { Icon: Code2, marker: '`', label: '行内代码' },
]

export function useAssetUrl(id: string | undefined, type: string | undefined) {
  const [result, setResult] = useState<{ id: string; url: string }>()
  useEffect(() => {
    if (!id) return
    let active = true
    let url = ''
    readAsset(id).then(bytes => {
      if (!active) return
      url = URL.createObjectURL(new Blob([blobBuffer(bytes)], { type }))
      setResult({ id, url })
    }).catch(() => {
      if (active) setResult({ id, url: '' })
    })
    return () => {
      active = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [id, type])
  return result?.id === id ? result?.url : undefined
}

export function Attachment({ id, text, image, assets }: { id: string; text?: string; image?: boolean; assets: Record<string, Asset> }) {
  const t = useTranslation()
  const asset = Object.hasOwn(assets, id) ? assets[id] : undefined
  const url = useAssetUrl(asset ? id : undefined, asset?.type)
  if (!asset || url === '') return <span className="inline-missing">{t('附件不可用')}{text}</span>
  if (!url) return <span className="inline-missing">{t('加载附件…')}</span>
  if (image) return <img className="note-image" alt={text || asset.name} src={url} loading="lazy" />
  return <a className="file-link" href={url} download={asset.name}><Paperclip size={15} />{text || asset.name}</a>
}

type FencedMarkdown = {
  source: string
  update: (fence: MarkdownFence, patch: { text?: string; language?: string }) => void
  editText?: (start: number, end: number, text: string, typing?: boolean) => void
  listCaret?: RefObject<number | undefined>
  exitList?: (start: number, end: number) => void
  report: (message: string) => void
}
const FencedMarkdownContext = createContext<FencedMarkdown | undefined>(undefined)
type MarkdownListInfo = { from: number; start: number; content: number; nextMarker: string; task?: { checked: boolean; toggle: (checked: boolean) => void } }
const MarkdownListContext = createContext<MarkdownListInfo | undefined>(undefined)

type MarkdownNodeProps = ExtraProps & { children?: ReactNode }

function editableParagraph(Tag: 'p' | 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6') {
  return function EditableParagraph({ node, children }: MarkdownNodeProps) {
    const t = useTranslation()
    const context = useContext(FencedMarkdownContext)
    const list = useContext(MarkdownListContext)
    const field = useRef<BlockField>(null)
    const initialCaret = useRef(0)
    const [editing, setEditing] = useState(false)
    const start = node?.position?.start.offset
    const end = node?.position?.end.offset
    const paragraph = context?.editText && start !== undefined && end !== undefined
      ? markdownParagraph(context.source, start, end, Tag !== 'p') : undefined
    const listEntry = start === list?.content ? list : undefined

    useLayoutEffect(() => {
      if (!listEntry || !context?.listCaret || context.listCaret.current !== start) return
      context.listCaret.current = undefined
      initialCaret.current = 0
      setEditing(true)
    }, [context, listEntry, start])

    useLayoutEffect(() => {
      if (!editing || !field.current) return
      field.current.focus({ preventScroll: true })
      selectBlockField(field.current, initialCaret.current)
    }, [editing])

    if (!context || !paragraph) return <Tag>{children}</Tag>
    if (editing) {
      const tasks = Children.toArray(children).filter(child => isValidElement(child) && child.type === MarkdownTask)
      return <div className="markdown-paragraph-edit" data-tag={Tag}>
        {tasks}
        <InlineBlockInput field={field} source={paragraph.text} label={t('编辑块')} placeholder={t('输入正文')}
          change={text => context.editText?.(paragraph.start, paragraph.end, paragraph.format(text), true)}
          onBlur={() => setEditing(false)} onPaste={() => {}} onCompositionStart={() => {}} onCompositionEnd={() => {}}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return
            if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey && !event.altKey) {
              event.preventDefault()
              const [before, after] = splitBlockField(event.currentTarget)
              if (listEntry && !event.shiftKey && context.listCaret) {
                if (!paragraph.text.trim()) {
                  context.exitList?.(listEntry.from, paragraph.end)
                  return
                }
                const prefix = paragraph.format(before)
                context.listCaret.current = paragraph.start + prefix.length + listEntry.nextMarker.length
                context.editText?.(paragraph.start, paragraph.end, prefix + listEntry.nextMarker + paragraph.format(after))
              } else if (Tag === 'p') {
                const caret = before.length + 1
                context.editText?.(paragraph.start, paragraph.end, paragraph.format(before + '\n' + after))
                requestAnimationFrame(() => { if (field.current) selectBlockField(field.current, caret) })
              } else event.currentTarget.blur()
            } else if (event.key === 'Escape') {
              event.preventDefault()
              event.currentTarget.blur()
            }
          }} />
      </div>
    }
    return <Tag tabIndex={0} className="markdown-paragraph" onClick={event => {
      if ((event.target as Element).closest('a,button,input,.embedded-code') || !window.getSelection()?.isCollapsed) return
      event.stopPropagation()
      initialCaret.current = Math.max(0, sourceCaret(event.currentTarget, context.source, event.clientX, event.clientY) - paragraph.start)
      setEditing(true)
    }} onKeyDown={event => {
      if (event.target !== event.currentTarget || event.key !== 'Enter') return
      event.preventDefault()
      event.stopPropagation()
      initialCaret.current = 0
      setEditing(true)
    }}>{children}</Tag>
  }
}

function MarkdownTask({ checked }: { checked?: boolean }) {
  const task = useContext(MarkdownListContext)?.task
  const t = useTranslation()
  return <input type="checkbox" aria-label={t('切换待办完成状态')} checked={task?.checked ?? !!checked} disabled={!task}
    onChange={event => task?.toggle(event.target.checked)} />
}

function MarkdownListItem({ node, children, className }: MarkdownNodeProps & { className?: string }) {
  const context = useContext(FencedMarkdownContext)
  const start = node?.position?.start.offset
  let entry: MarkdownListInfo | undefined
  if (context?.editText && start !== undefined) {
    const [from, end] = lineRange(context.source, start)
    const raw = context.source.slice(start, end).replace(/\r$/, '')
    const match = /^([-+*]|(\d{1,9})([.)]))(?=[ \t]|$)[ \t]*(?:\[([ xX])\](?=[ \t]|$)[ \t]*)?/.exec(raw)
    if (match) {
      const indent = context.source.slice(from, start).replace(/[^ \t>]/g, ' ')
      const newline = context.source[end - 1] === '\r' || context.source.includes('\r\n') ? '\r\n' : '\n'
      const marker = match[2] ? `${Math.min(999999999, Number(match[2]) + 1)}${match[3]}` : match[1]
      const task = match[4] !== undefined ? start + raw.indexOf('[') + 1 : undefined
      entry = { from, start, content: start + match[0].length, nextMarker: `${newline}${indent}${marker} ${task === undefined ? '' : '[ ] '}`,
        task: task === undefined ? undefined : {
          checked: match[4].toLowerCase() === 'x',
          toggle: checked => context.editText?.(task, task + 1, checked ? 'x' : ' '),
        } }
    }
  }
  const content = Children.toArray(children)
  const first = content.findIndex(child => typeof child !== 'string' || child.trim())
  const paragraph = content[first]
  const startsWithParagraph = isValidElement<MarkdownNodeProps>(paragraph) && paragraph.type === markdownParagraphs.p
  const position = node?.position
  if (entry && position) {
    const source = context?.source ?? ''
    const [, end] = lineRange(source, entry.content)
    const empty = !source.slice(entry.content, end).trim()
    if (empty && (!startsWithParagraph || paragraph.props.node?.position?.start.offset !== entry.content)) {
      const point = { line: position.start.line, column: position.start.column + entry.content - entry.start, offset: entry.content }
      content.splice(Math.max(0, first), startsWithParagraph ? 1 : 0, <EmptyMarkdownListItem key="list-entry"
        node={{ type: 'element', tagName: 'p', properties: {}, children: [], position: { start: point, end: point } }}>
        {entry.task && <MarkdownTask />}
      </EmptyMarkdownListItem>)
    } else if (startsWithParagraph) content[first] = cloneElement(paragraph, { key: 'list-entry' })
  }
  const classes = entry?.task ? `task-list-item${entry.task.checked ? ' checked' : ''}` : className
  return <MarkdownListContext.Provider value={entry}><li className={classes}>{content}</li></MarkdownListContext.Provider>
}

function MarkdownTableView({ node, children }: MarkdownNodeProps) {
  const context = useContext(FencedMarkdownContext)
  const start = node?.position?.start.offset
  const end = node?.position?.end.offset
  const section = context?.editText && start !== undefined && end !== undefined
    ? markdownParagraph(context.source, start, end, false) : undefined
  const table = section ? readMarkdownTable(section.text) : undefined
  return table && section && context ? <TableBlock table={table} focus={false}
    change={(text, cell) => context.editText?.(section.start, section.end, section.format(text), cell !== undefined)} />
    : <table>{children}</table>
}

const markdownParagraphs = {
  p: editableParagraph('p'), h1: editableParagraph('h1'), h2: editableParagraph('h2'), h3: editableParagraph('h3'),
  h4: editableParagraph('h4'), h5: editableParagraph('h5'), h6: editableParagraph('h6'),
}
const EmptyMarkdownListItem = markdownParagraphs.p

function MarkdownPre({ node, children }: ExtraProps & { children?: ReactNode }) {
  const fenced = useContext(FencedMarkdownContext)
  const start = node?.position?.start.offset
  const end = node?.position?.end.offset
  const code = node?.children[0]
  const value = code?.type === 'element' && code.tagName === 'code' ? code.children[0] : undefined
  if (!fenced || start === undefined || end === undefined || code?.type !== 'element' || value?.type !== 'text') return <pre>{children}</pre>
  const fence = readMarkdownFence(fenced.source, start, end)
  if (!fence) return <pre>{children}</pre>
  const names = code.properties.className
  const language = Array.isArray(names) ? names.find(name => typeof name === 'string' && name.startsWith('language-')) : names
  return <div className="embedded-code"><Suspense fallback={<pre>{children}</pre>}>
    <CodeBlock source={value.value.replace(/\n$/, '')} language={typeof language === 'string' ? language.slice(9) : undefined}
      focus={false} report={fenced.report} changeLanguage={language => fenced.update(fence, { language })}
      changeSource={text => fenced.update(fence, { text })} />
  </Suspense></div>
}

function MarkdownText({ text, colors, assets, openPage, fenced, preserveLines }: {
  text: string; colors?: ColorRange[]; assets: Record<string, Asset>; openPage: OpenPage; fenced?: FencedMarkdown; preserveLines: boolean
}) {
  return <FencedMarkdownContext.Provider value={fenced}><Markdown
    remarkPlugins={[remarkGfm, ...(preserveLines ? [remarkPreserveLines] : []),
      ...(fenced?.editText ? [remarkEditableParagraphs] : []), [remarkTextColors, colors, true]]} urlTransform={url => {
    if (/^motion-(?:page|asset):[\w-]+$/.test(url)) return url
    return defaultUrlTransform(url)
  }} components={{
    a: ({ href, children }) => {
      if (href?.startsWith('motion-page:')) return <button className="inline-page" onClick={event => openPage(href.slice(12), event)}>{children}</button>
      if (href?.startsWith('motion-asset:')) return <Attachment id={href.slice(13)} text={typeof children === 'string' ? children : undefined} assets={assets} />
      return <a href={href} target="_blank" rel="noreferrer">{children}</a>
    },
    img: ({ src, alt }) => {
      if (typeof src !== 'string') return null
      if (src.startsWith('motion-asset:')) return <Attachment id={src.slice(13)} text={alt} assets={assets} image />
      return <img className="note-image" src={src} alt={alt ?? ''} loading="lazy" referrerPolicy="no-referrer" />
    },
    pre: MarkdownPre,
    ...markdownParagraphs,
    li: MarkdownListItem,
    input: MarkdownTask,
    table: MarkdownTableView,
  }}>{text}</Markdown></FencedMarkdownContext.Provider>
}

type MarkdownActions = {
  blocks: RefObject<Block[]>
  change: (id: string, patch: Partial<Block>, typing?: boolean | string) => void
  openPage: OpenPage
  report: (message: string) => void
  exitList: (item: Block, start: number, end: number) => void
}

const RenderedMarkdownBlock = memo(function RenderedMarkdownBlock({ item, definitions, assets, actions }: {
  item: Block; definitions: string; assets: Record<string, Asset>; actions: RefObject<MarkdownActions>
}) {
  const listCaret = useRef<number>(undefined)
  return <MarkdownText text={definitions ? `${item.text}\n\n${definitions}` : item.text} colors={item.colors} assets={assets}
    preserveLines={item.kind !== 'markdown'} openPage={(id, gesture) => actions.current.openPage(id, gesture)}
    fenced={item.kind === 'text' || item.kind === 'markdown' ? {
      source: item.text,
      listCaret,
      exitList: (start, end) => actions.current.exitList(item, start, end),
      report: message => actions.current.report(message),
      editText: item.kind === 'markdown' ? (start, end, text, typing) => {
        const live = actions.current.blocks.current.find(block => block.id === item.id)
        if (live?.text.slice(start, end) === item.text.slice(start, end)) {
          actions.current.change(item.id, { text: live.text.slice(0, start) + text + live.text.slice(end) }, typing ? `${item.id}:${start}` : undefined)
        }
      } : undefined,
      update(fence, patch) {
        const live = actions.current.blocks.current.find(block => block.id === item.id)
        if (!live) return
        const text = updateMarkdownFence(live.text, fence, patch)
        if (text !== live.text) actions.current.change(item.id, { text }, patch.text !== undefined)
      },
    } : undefined} />
})

const tables = new WeakMap<Block, MarkdownTable | undefined>()

function tableFor(item: Block) {
  if (item.kind !== 'markdown') return
  if (!tables.has(item)) tables.set(item, readMarkdownTable(item.text))
  return tables.get(item)
}

function sourceCaret(container: HTMLElement, source: string, x: number, y: number) {
  const nodePosition = document.caretPositionFromPoint?.(x, y)
  const range = nodePosition ? undefined : document.caretRangeFromPoint?.(x, y)
  const node = nodePosition?.offsetNode ?? range?.startContainer
  const offset = nodePosition?.offset ?? range?.startOffset
  const element = node instanceof Element ? node : node?.parentElement
  const marked = element?.closest<HTMLElement>('[data-source-from]')
  if (!node || offset === undefined || !marked || !container.contains(marked)) return source.length
  let visibleOffset = offset
  if (node !== marked.firstChild || marked.childNodes.length !== 1 || node.nodeType !== Node.TEXT_NODE) {
    const prefix = document.createRange()
    prefix.selectNodeContents(marked)
    prefix.setEnd(node, offset)
    visibleOffset = prefix.toString().length
  }
  const from = Number(marked.dataset.sourceFrom)
  const to = Number(marked.dataset.sourceTo)
  const text = marked.textContent ?? ''
  const raw = source.slice(from, to)
  if (raw === text) return from + visibleOffset
  if (!visibleOffset) return from
  if (visibleOffset >= text.length) return Math.min(to, source.length)

  // 转义标点和字符引用可能对应同一个可见字符。
  let rawOffset = 0
  let decoder: HTMLTextAreaElement | undefined
  for (let index = 0; index < visibleOffset && rawOffset < raw.length; index++) {
    if (raw[rawOffset] === '\\' && raw[rawOffset + 1] === text[index]) rawOffset++
    else if (raw[rawOffset] === '&') {
      const entity = raw.slice(rawOffset).match(/^&(?:#x[\da-f]+|#\d+|[a-z][a-z\d]*);/i)?.[0]
      if (entity) {
        decoder ??= document.createElement('textarea')
        decoder.innerHTML = entity
        const decoded = decoder.value
        if (decoded !== entity && text.startsWith(decoded, index)) {
          index += decoded.length - 1
          rawOffset += entity.length
          continue
        }
      }
    }
    rawOffset++
  }
  return from + rawOffset
}

function BlockMenu({ id, query, selected, focus, select, pick, close }: {
  id: string; query: string; selected: number; focus: boolean
  select: (index: number) => void; pick: (kind: BlockChoice) => void; close: () => void
}) {
  const t = useTranslation()
  const list = useRef<HTMLDivElement>(null)
  const matching = matchChoices(query)
  useLayoutEffect(() => {
    if (focus) list.current?.focus({ preventScroll: true })
  }, [focus])
  useEffect(() => {
    const container = list.current?.closest<HTMLElement>('.block-popover')
    const option = container?.querySelector<HTMLElement>('[aria-selected="true"]')
    if (!container || !option) return
    const top = option.offsetTop
    const bottom = top + option.offsetHeight
    if (top < container.scrollTop) container.scrollTop = top
    else if (bottom > container.scrollTop + container.clientHeight) container.scrollTop = bottom - container.clientHeight
  }, [selected, query])
  return <div ref={list} id={id} role="listbox" aria-label={t('块类型')}
    tabIndex={focus ? -1 : undefined} aria-activedescendant={matching.length ? `${id}-${selected}` : undefined}
    onKeyDown={event => {
      if (event.key === 'Escape') close()
      if (!matching.length || !['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return
      event.preventDefault()
      if (event.key === 'Enter') pick(matching[selected].kind)
      else select((selected + (event.key === 'ArrowDown' ? 1 : -1) + matching.length) % matching.length)
    }}>
    {matching.length ? matching.map(({ kind, label, icon: Icon }, index) => (
      <button key={kind} id={`${id}-${index}`} type="button" role="option" aria-selected={selected === index} tabIndex={-1}
        onMouseDown={event => event.preventDefault()} onClick={() => pick(kind)}>
        <span className="choice-icon"><Icon size={16} /></span>{t(label)}
      </button>
    )) : <div className="quiet-empty">{t('没有匹配的块')}</div>}
  </div>
}

const matchChoices = (query: string) => choices.filter(item => `${item.label} ${translate(item.label)} ${item.keywords}`.toLowerCase().includes(query.toLowerCase()))
const choiceByKind = new Map(choices.map(choice => [choice.kind, choice]))
const inlinePreviewElements = ['p', 'strong', 'em', 'del', 'code', 'a', 'br', 'span']

function InlinePreview({ text, colors }: { text: string; colors?: ColorRange[] }) {
  if (!colors?.length && !hasInlineMarkdown(text)) return null
  return <div className="inline-preview" aria-hidden="true">
    <Markdown remarkPlugins={[remarkGfm, [remarkTextColors, colors]]} allowedElements={inlinePreviewElements} unwrapDisallowed
      components={{ a: ({ children }) => <span className="inline-preview-link">{children}</span> }}>{text}</Markdown>
  </div>
}

type EditorProps = {
  blocks: Block[]; pages: Page[]; assets: Record<string, Asset>
  sections: ReturnType<typeof documentLayout>; folded: ReadonlySet<string>
  toggleFold: (id: string) => void; reveal: (id: string) => void
  history: BlockHistory
  update: (blocks: Block[]) => void; openPage: OpenPage
  addAttachment: (file: File) => Promise<string>; report: (message: string) => void
}

type BlockMenuState = {
  id: string; mode: 'type' | 'options' | 'link' | 'color'; query: string
  anchor?: HTMLElement; selected?: number; animated?: boolean; range?: [number, number]; command?: [number, number]
}

type RowPresentation = {
  item: Block; index: number; last: boolean; selected: boolean; retained: boolean
  foldable: boolean; folded: boolean; hidden: boolean; listNumber?: number
  visibleMenu?: BlockMenuState; dropSide?: BlockSide; dragging: boolean
  definitions: string; assets: Record<string, Asset>; pages?: Page[]; t: ReturnType<typeof useTranslation>
}

const EditorRow = memo(function EditorRow({ render, ...row }: RowPresentation & {
  render: RefObject<(row: RowPresentation) => ReactNode>
}) {
  return render.current(row)
})

export function Editor({ blocks, sections, folded, toggleFold, reveal, pages, assets, history, update: saveBlocks, openPage, addAttachment, report }: EditorProps) {
  const t = useTranslation()
  const compact = useCompactLayout()
  const [inserting, setInserting] = useState(false)
  const [editing, setEditing] = useState<string>()
  const [menu, setMenu] = useState<BlockMenuState>()
  const [iconTarget, setIconTarget] = useState<Block>()
  const popover = useRef<HTMLDivElement>(null)
  const input = useRef<BlockField>(null)
  const editor = useRef<HTMLDivElement>(null)
  const composing = useRef(false)
  const pendingCaret = useRef<{ id: string; offset: number }>(undefined)
  const attachment = useRef<HTMLInputElement>(null)
  const pendingAsset = useRef<{ id: string; kind: 'image' | 'file' } | null>(null)
  const current = useRef(blocks)
  current.current = blocks
  const focusedBlock = useRef(editing)
  focusedBlock.current = editing
  const retainedBlock = useRef<string>(undefined)
  if (editing) retainedBlock.current = editing
  const latestRow = useRef(renderRow)
  latestRow.current = renderRow
  const markdownActions = useRef<MarkdownActions>({ blocks: current, change, openPage, report, exitList })
  markdownActions.current = { blocks: current, change, openPage, report, exitList }
  const editingKind = blocks.find(item => item.id === editing)?.kind
  const drag = useBlockDrag(editor, (id, target) => move(id, target.id, target.side), () => setMenu(undefined))

  useEffect(() => () => { history.group = undefined }, [history])

  function editState() {
    const field = input.current
    return {
      blocks: current.current,
      caret: field && focusedBlock.current ? { id: focusedBlock.current, offset: readBlockField(field).start } : undefined,
    }
  }

  function update(blocks: Block[], typing?: string) {
    recordBlocks(history, editState(), blocks, typing)
    current.current = blocks
    saveBlocks(blocks)
  }

  function undoOrRedo(redo: boolean) {
    const entry = restoreBlocks(history, editState(), redo)
    if (!entry) return
    pendingCaret.current = entry.caret
    setEditing(entry.caret?.id)
    setMenu(undefined)
    current.current = entry.blocks
    saveBlocks(entry.blocks)
  }

  useEffect(() => {
    function canRestore(target: EventTarget | null) {
      if (document.querySelector('dialog[open]') || !(target instanceof HTMLElement)) return false
      if (target === document.body) return true
      if (!editor.current?.contains(target)) return false
      return !target.matches('input, textarea, [contenteditable]') || target === input.current ||
        target.matches('.cm-content, .table-cell-input, .inline-block-input')
    }
    function shortcut(event: globalThis.KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.isComposing || event.keyCode === 229 || !canRestore(event.target)) return
      const key = event.key.toLowerCase()
      if (key !== 'z' && !(key === 'y' && event.ctrlKey)) return
      event.preventDefault()
      event.stopPropagation()
      undoOrRedo(event.shiftKey || key === 'y')
    }
    function nativeEdit(event: InputEvent) {
      if ((event.inputType !== 'historyUndo' && event.inputType !== 'historyRedo') || !canRestore(event.target)) return
      event.preventDefault()
      undoOrRedo(event.inputType === 'historyRedo')
    }
    window.addEventListener('keydown', shortcut, true)
    window.addEventListener('beforeinput', nativeEdit, true)
    return () => {
      window.removeEventListener('keydown', shortcut, true)
      window.removeEventListener('beforeinput', nativeEdit, true)
    }
  })

  useEffect(() => {
    if (!menu) return
    const outside = (event: PointerEvent) => {
      if (!(event.target instanceof Element) || (!popover.current?.contains(event.target) &&
        event.target.closest('[data-editor-block]')?.getAttribute('data-editor-block') !== menu.id)) setMenu(undefined)
    }
    window.addEventListener('pointerdown', outside)
    return () => window.removeEventListener('pointerdown', outside)
  }, [menu])

  useLayoutEffect(() => {
    if (!editing) return
    if (sections.owners.get(editing)?.some(id => folded.has(id))) {
      reveal(editing)
      return
    }
    if (!input.current) return
    if (document.activeElement !== input.current) input.current.focus({ preventScroll: true })
    if (pendingCaret.current?.id === editing) {
      const { offset } = pendingCaret.current
      selectBlockField(input.current, offset)
      pendingCaret.current = undefined
    }
  }, [editing, editingKind, blocks, folded, sections, reveal])

  useEffect(() => {
    const field = input.current
    if (!(field instanceof HTMLTextAreaElement)) return
    field.style.height = '0px'
    field.style.height = `${field.scrollHeight}px`
  }, [blocks, editing])

  const definitions = useMemo(() => blocks.filter(item => /^\[[^\]]+\]:\s/.test(item.text)).map(item => item.text).join('\n'), [blocks])

  function change(id: string, patch: Partial<Block>, typing: boolean | string = false) {
    if (!current.current.some(item => item.id === id)) return
    update(current.current.map(item => item.id === id ? { ...item,
      ...(patch.text !== undefined && { colors: shiftTextColors(item.colors, item.text, patch.text) }), ...patch,
    } : item), typeof typing === 'string' ? typing : typing ? id : undefined)
  }

  function add(afterId?: string) {
    const index = afterId ? current.current.findIndex(candidate => candidate.id === afterId) : -1
    const item = { ...block(), column: current.current[index]?.column }
    if (afterId && folded.has(afterId)) toggleFold(afterId)
    const position = index === -1 ? current.current.length : index + 1
    const next = [...current.current]
    next.splice(position, 0, item)
    update(next)
    setEditing(item.id)
    setMenu(undefined)
  }

  function addBoard() {
    const item = { ...block('board'), board: emptyBoard }
    update([...current.current, item])
    setMenu(undefined)
    setEditing(item.id)
  }

  function replaceAndInsert(item: Block, patch: Partial<Block>, next: Block) {
    const index = current.current.findIndex(candidate => candidate.id === item.id)
    if (index < 0) return
    const blocks = [...current.current]
    blocks.splice(index, 1, { ...item, ...patch }, { ...next, column: item.column })
    pendingCaret.current = { id: next.id, offset: 0 }
    update(blocks)
    setEditing(next.id)
    setMenu(undefined)
  }

  function turnInto(item: Block, patch: Partial<Block>) {
    pendingCaret.current = { id: item.id, offset: 0 }
    change(item.id, { extra: undefined, checked: undefined, fence: undefined, calloutIcon: undefined,
      ...(patch.kind === 'code' ? { color: undefined, colors: undefined } : {}), ...patch })
    setMenu(undefined)
  }

  function insertBlocks(item: Block, start: number, end: number, inserted: Block[], focusIndex: number) {
    const index = current.current.findIndex(candidate => candidate.id === item.id)
    if (index < 0) return
    const before = item.text.slice(0, start).replace(/\r?\n$/, '')
    const tail = item.text.slice(end)
    const after = tail.replace(/^\r?\n/, '')
    const suffixStart = item.text.length - after.length
    const replacement: Block[] = inserted.map((entry, position) => ({
      ...entry, column: item.column, id: position === 0 && !before.trim() ? item.id : entry.id,
    }))
    const focus = replacement[focusIndex]
    if (before.trim()) replacement.unshift({ ...item, text: before,
      colors: shiftTextColors(item.colors, item.text, before),
    })
    if (after.trim()) replacement.push({ ...block(item.kind === 'markdown' ? 'markdown' : 'text', after),
      column: item.column, color: item.color, colors: item.colors?.flatMap(range => range.to > suffixStart
        ? [{ ...range, from: Math.max(0, range.from - suffixStart), to: range.to - suffixStart }] : []),
    })
    const next = [...current.current]
    next.splice(index, 1, ...replacement)
    update(next)
    pendingCaret.current = focus.kind === 'code' ? undefined : { id: focus.id, offset: focus.text.length }
    setEditing(focus.id)
    setMenu(undefined)
    return focus.id
  }

  function exitList(item: Block, start: number, end: number) {
    insertBlocks(item, start, end, [block()], 0)
  }

  function choose(item: Block, kind: BlockChoice, append = false) {
    const command = !append && menu?.id === item.id ? menu.command : undefined
    const text = command ? '' : item.text
    const withinParagraph = command && (command[0] > 0 || command[1] < item.text.length)
    function applyChoice(patch: Partial<Block>) {
      if (append) {
        const next = { ...item, ...patch }
        update([...current.current, next])
        setMenu(undefined)
        setEditing(next.id)
        return next.id
      }
      if (withinParagraph) return insertBlocks(item, ...command, [{ ...block(), ...patch }], 0)
      turnInto(item, patch)
      setEditing(item.id)
      return item.id
    }
    if (kind === 'board') {
      const shapeBlock = { ...block('board'), board: emptyBoard }
      if (text.trim() || item.asset || item.target || item.extra) replaceAndInsert(item, {}, shapeBlock)
      else applyChoice({ kind, text: '', board: emptyBoard, colors: undefined, color: undefined })
      pendingCaret.current = undefined
      return
    }
    if (kind === 'table') {
      if (readMarkdownTable(text)) {
        applyChoice({ kind: 'markdown', text })
        return
      }
      const source = writeMarkdownTable({
        align: [null, null, null],
        rows: [[1, 2, 3].map(index => plainTableCell(t('列 {0}', index))),
          Array(3).fill(emptyTableCell), Array(3).fill(emptyTableCell)],
      })
      if (text.trim() || item.asset || item.target || item.extra) replaceAndInsert(item, {}, block('markdown', source))
      else applyChoice({ kind: 'markdown', text: source })
      pendingCaret.current = undefined
      return
    }
    if (kind === 'page') {
      const id = applyChoice({ kind, text, target: undefined })
      setEditing(undefined)
      pendingCaret.current = undefined
      if (id) {
        requestAnimationFrame(() => {
          const anchor = document.getElementById(`block-${id}`)?.querySelector<HTMLElement>('.page-link-block')
          if (anchor) setMenu({ id, query: '', mode: 'link', anchor })
        })
      }
      return
    }
    if (kind === 'image' || kind === 'file') {
      const id = withinParagraph || append ? applyChoice({ kind: 'text', text: '' }) : item.id
      if (!id) return
      pendingAsset.current = { id, kind }
      if (attachment.current) {
        attachment.current.accept = kind === 'image' ? 'image/*' : '*/*'
        attachment.current.click()
      }
    } else {
      applyChoice({
        kind, text,
        ...(kind === item.kind && { extra: item.extra, checked: item.checked, calloutIcon: item.calloutIcon, fence: item.fence }),
      })
    }
    setMenu(undefined)
    if (kind === 'divider' || kind === 'image' || kind === 'file') setEditing(undefined)
  }

  function move(from: string, target: string, side: BlockSide) {
    const next = placeBlock(current.current, from, target, side)
    if (next !== current.current) update(next)
  }

  function splitColumn(item: Block) {
    const next = block()
    update(placeBlock([...current.current, next], next.id, item.id, 'right'))
    setMenu(undefined)
    setEditing(next.id)
  }

  function showColors(item: Block, useSelection = false, anchor = menu?.anchor) {
    const field = useSelection ? input.current : undefined
    const selection = field ? readBlockField(field) : undefined
    const range: [number, number] | undefined = selection && selection.end > selection.start ? [selection.start, selection.end] : undefined
    setMenu({ id: item.id, mode: 'color', query: '', range, anchor })
  }

  function setColor(item: Block, color?: TextColor) {
    const range = menu?.range
    if (range) change(item.id, { colors: paintText(item.colors, ...range, color) })
    else change(item.id, { color })
    setMenu(undefined)
  }

  function format(item: Block, marker: string) {
    const field = input.current
    if (!field) return
    const { start, end, value } = readBlockField(field)
    if (start === end && !(field instanceof HTMLTextAreaElement) && (marker === '**' || marker === '*')) {
      document.execCommand(marker === '**' ? 'bold' : 'italic')
      return
    }
    const prefix = value.slice(0, start) + marker + value.slice(start)
    const offset = end + marker.length
    const text = prefix.slice(0, offset) + marker + prefix.slice(offset)
    change(item.id, { text, colors: shiftTextColors(shiftTextColors(item.colors, item.text, prefix), prefix, text) })
    requestAnimationFrame(() => {
      field.focus()
      selectBlockField(field, start + marker.length, end + marker.length)
    })
  }

  function handleKey(event: KeyboardEvent<BlockField>, item: Block, index: number) {
    if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return
    const field = event.currentTarget
    const { start, end, value } = readBlockField(field)
    const plainKey = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey
    const atEnd = start === value.length && end === value.length
    const matching = menu?.id === item.id && menu.mode === 'type' && !event.shiftKey &&
      ['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key) ? matchChoices(menu.query) : []
    if (plainKey && event.key === 'Enter' && start === end &&
      (item.kind !== 'text' || !atEnd || value.includes('\n'))) {
      const fence = codeFenceAt(value, start)
      if (fence) {
        event.preventDefault()
        insertBlocks({ ...item, text: value }, fence.start, fence.end, [{ ...block('code'), extra: fence.language, fence: fence.fence }], 0)
        return
      }
    }
    if (plainKey && start === end && (event.key === ' ' || event.key === 'Enter')) {
      const [from, to] = item.kind === 'text' ? lineRange(value, start) : [0, value.length]
      const endsLine = start === to
      const shortcut = endsLine ? markdownShortcut(item.kind, value.slice(from, start), event.key === ' ' ? 'space' : 'enter') : undefined
      if (shortcut) {
        event.preventDefault()
        if (from > 0 || to < value.length) {
          const converted = { ...block(), ...shortcut }
          const next = shortcut.kind === 'divider' ? [converted, block()] : [converted]
          insertBlocks({ ...item, text: value }, from, to, next, next.length - 1)
        } else if (shortcut.kind === 'divider') replaceAndInsert(item, shortcut, block())
        else turnInto(item, shortcut)
        return
      }
    }
    if ((event.metaKey || event.ctrlKey) && ['b', 'i'].includes(event.key.toLowerCase())) {
      event.preventDefault()
      format(item, event.key.toLowerCase() === 'b' ? '**' : '*')
    } else if (event.key === 'Escape') {
      if (menu) setMenu(undefined)
      else event.currentTarget.blur()
    } else if (menu && matching.length) {
      event.preventDefault()
      const position = menu.selected ?? 0
      if (event.key === 'Enter') choose(item, matching[position].kind)
      else setMenu({ ...menu, selected: (position + (event.key === 'ArrowDown' ? 1 : -1) + matching.length) % matching.length })
    } else if (plainKey && event.key === 'Enter' && (isListKind(item.kind) || headingLevel(item.kind))) {
      event.preventDefault()
      if (folded.has(item.id)) toggleFold(item.id)
      if (isListKind(item.kind) && !value.trim()) {
        turnInto(item, { kind: 'text', text: '' })
        return
      }
      const [before, after] = splitBlockField(field)
      const heading = headingLevel(item.kind)
      const next = block(heading ? 'text' : item.kind, after)
      const listNumber = sections.numbers.get(item.id)
      if (listNumber !== undefined) next.extra = String(listNumber + 1)
      if (!heading) next.color = item.color
      if (after === value.slice(end)) next.colors = item.colors?.flatMap(range => range.to > end
        ? [{ ...range, from: Math.max(0, range.from - end), to: range.to - end }] : [])
      replaceAndInsert(item, { text: before, colors: shiftTextColors(item.colors, item.text, before) }, next)
    } else if (!event.metaKey && !event.ctrlKey && !event.altKey && event.key === 'Enter' && !(field instanceof HTMLTextAreaElement)) {
      event.preventDefault()
      const [before, after] = splitBlockField(field)
      pendingCaret.current = { id: item.id, offset: before.length + 1 }
      change(item.id, { text: before + '\n' + after })
      if (menu?.mode === 'type') setMenu(undefined)
    } else if (event.key === 'Backspace' && !item.text && ['h1', 'h2', 'h3', 'bullet', 'numbered', 'todo', 'quote'].includes(item.kind)) {
      event.preventDefault()
      turnInto(item, { kind: 'text' })
    } else if (event.key === 'Backspace' && !item.text && current.current.length > 1) {
      event.preventDefault()
      const previous = current.current[index - 1]
      update(normalizeColumns(current.current.filter(candidate => candidate.id !== item.id)))
      setEditing(previous?.id)
      setMenu(undefined)
    }
  }

  function render(item: Block, content: ReactNode, selected: boolean, rowPages: Page[] | undefined, rowAssets: Record<string, Asset>, listNumber?: number) {
    switch (item.kind) {
      case 'h1':
      case 'h2':
      case 'h3': return <div className="block-heading" role="heading" aria-level={headingLevel(item.kind)}>{content}</div>
      case 'todo': return <ul className="document-list contains-task-list"><li className={`task-list-item ${item.checked ? 'checked' : ''}`}>
        <input aria-label={t('切换待办完成状态')} type="checkbox" checked={!!item.checked} onChange={event => change(item.id, { checked: event.target.checked })} />
        <div className="list-item-content">{content}</div>
      </li></ul>
      case 'bullet': return <ul className="document-list"><li>{content}</li></ul>
      case 'numbered': return <ol className="document-list" start={listNumber ?? listStart(item)}><li>{content}</li></ol>
      case 'quote': return <blockquote className="quote-block">{content}</blockquote>
      case 'callout': return <div className="callout"><button type="button" className="callout-icon" title={t('更换提示框图标')}
        aria-label={t('更换提示框图标')} onMouseDown={event => event.preventDefault()}
        onClick={() => { setMenu(undefined); setEditing(undefined); setIconTarget(item) }}>
        {isPageIcon(item.calloutIcon) ? <PageGlyph icon={item.calloutIcon} size={18} /> : <Info size={18} />}
      </button>{content}</div>
      case 'code': return <Suspense fallback={<pre className="code-block code-loading">{item.text || t('输入代码')}</pre>}>
        <CodeBlock source={item.text} language={item.extra} focus={selected} report={report}
          changeLanguage={extra => change(item.id, { extra })} changeSource={text => change(item.id, { text }, true)}
          finishFence={value => {
            if (!item.fence) return false
            const source = stripClosingFence(value, item.fence)
            if (source === undefined) return false
            replaceAndInsert(item, { text: source, fence: undefined }, block())
            return true
          }} />
      </Suspense>
      case 'divider': return <hr className="block-divider" />
      case 'board': return <BoardBlock board={item.board} active={selected} change={board => change(item.id, { board })}
        assets={rowAssets} addImage={addAttachment} report={report}
        deactivate={() => setEditing(currentId => currentId === item.id ? undefined : currentId)} />
      case 'page': {
        const target = rowPages?.find(other => other.id === item.target)
        return <button className="page-link-block" onClick={event => item.target ? openPage(item.target, event) : setMenu({ id: item.id, mode: 'link', query: '', anchor: event.currentTarget })}>
          <span className="page-link-icon"><FileText size={16} /></span><span>{target ? titleOf(target) : item.target ? t('打开页面') : t('选择页面')}</span><ArrowUpRight size={15} />
        </button>
      }
      case 'image':
      case 'file': {
        const kind = item.kind
        return item.asset ? <Attachment id={item.asset} text={item.text} assets={rowAssets} image={kind === 'image'} /> : <button className="soft-button" onClick={() => choose(item, kind)}>{t('选择文件')}</button>
      }
      default: return content
    }
  }

  function renderRow({ item, index, last, selected, retained, foldable, folded, hidden, listNumber, visibleMenu, dropSide, dragging, definitions, assets, pages, t }: RowPresentation) {
      const table = tableFor(item)
      const kind = table ? 'table' : item.kind === 'toggle' ? 'h3' : item.kind
      const choice = choiceByKind.get(kind)
      const KindIcon = choice?.icon ?? AlignLeft
      const editable = !['divider', 'page', 'image', 'file', 'code', 'board'].includes(item.kind)
      const active = !table && selected && editable
      const keepInput = editable && !table && (active || (retained && item.kind !== 'markdown'))
      const listId = `block-types-${item.id}`
      const dropClass = dropSide ? `drop-${dropSide}` : ''
      const textEvents = {
        onKeyDown: (event: KeyboardEvent<BlockField>) => handleKey(event, item, index),
        onPaste: (event: ClipboardEvent<BlockField>) => {
          const pasted = pastedMarkdownBlocks(event.clipboardData.getData('text/plain'))
          if (!pasted.length) return
          event.preventDefault()
          const items = pasted.map(item => ({ ...block(), ...item }))
          if (items.at(-1)?.kind === 'divider') items.push(block())
          const { value, start, end } = readBlockField(event.currentTarget)
          insertBlocks({ ...item, text: value }, start, end, items, items.length - 1)
        },
        onCompositionStart: () => { composing.current = true },
        onCompositionEnd: () => { composing.current = false },
        onBlur: (event: FocusEvent<BlockField>) => {
          composing.current = false
          history.group = undefined
          if (event.relatedTarget && (event.currentTarget.closest('.editor-row')?.contains(event.relatedTarget) ||
              popover.current?.contains(event.relatedTarget))) return
          setEditing(currentId => currentId === item.id ? undefined : currentId)
          setMenu(currentMenu => currentMenu?.id === item.id && currentMenu.mode === 'type' ? undefined : currentMenu)
        },
      }
      const changeText = (text: string, anchor: BlockField | null) => {
        change(item.id, { text }, true)
        const [from, to] = anchor && item.kind === 'text' ? lineRange(text, readBlockField(anchor).start) : [0, text.length]
        const line = text.slice(from, to)
        if (line.startsWith('/') && !line.includes('\n')) setMenu({
          id: item.id, query: line.slice(1).trim(), mode: 'type', anchor: anchor ?? undefined, command: [from, to],
        })
        else if (visibleMenu?.mode === 'type') setMenu(undefined)
      }
      const controls = visibleMenu?.mode === 'type' ? listId : undefined
      const activeDescendant = visibleMenu?.mode === 'type' && matchChoices(visibleMenu.query).length ? `${listId}-${visibleMenu.selected ?? 0}` : undefined
      const foldLabel = t(folded ? '展开标题内容' : '收起标题内容')
      return <div id={`block-${item.id}`} data-editor-block={item.id} data-kind={kind} data-block-color={item.color}
        hidden={hidden} data-folded={folded || undefined} data-menu-open={visibleMenu ? '' : undefined}
        className={`editor-row ${active ? 'is-editing' : ''} ${dropClass} ${dragging ? 'block-dragging' : ''}`}>
        <div className="block-handles">
          <button type="button" className="block-type-handle grab" title={t(choice?.label ?? '正文')}
            aria-label={t('{0}，块菜单', t(choice?.label ?? '正文'))} aria-expanded={!!visibleMenu}
            {...drag.handlers(item.id)} onMouseDown={event => event.preventDefault()} onClick={event => {
              if (event.detail === 0 || drag.keyboardOrClick()) setMenu(visibleMenu ? undefined : {
                id: item.id, query: '', mode: 'options', animated: event.detail > 0, anchor: event.currentTarget,
              })
            }}><KindIcon className="block-kind-icon" size={16} aria-hidden="true"/><GripVertical className="block-grip" size={12} aria-hidden="true" /></button>
          {foldable && <button type="button" className="section-fold" title={foldLabel} aria-label={foldLabel} aria-expanded={!folded}
            onClick={() => { setMenu(undefined); toggleFold(item.id) }}>
            {folded ? <ChevronRight size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
          </button>}
        </div>
        {table ? <TableBlock table={table} focus={selected}
          change={(text, cell) => change(item.id, { text }, cell ? `${item.id}:${cell}` : false)} />
          : render(item, editable ? <>
          {keepInput && <div className="block-edit" hidden={!active}>
          <div className="format-bar">
            <button className="icon-button" title={t('粗体')} onMouseDown={event => event.preventDefault()} onClick={() => format(item, '**')}><Bold size={13} /></button>
            <button className="icon-button" title={t('斜体')} onMouseDown={event => event.preventDefault()} onClick={() => format(item, '*')}><Italic size={13} /></button>
            <button className="icon-button" title={t('行内代码')} onMouseDown={event => event.preventDefault()} onClick={() => format(item, '`')}><Code2 size={13} /></button>
            <button className="icon-button" title={t('文字颜色')} aria-expanded={visibleMenu?.mode === 'color'} onMouseDown={event => event.preventDefault()}
              onClick={event => showColors(item, true, event.currentTarget)}><Palette size={14} /></button>
          </div>
          {item.kind === 'markdown' ? <>
            <textarea ref={field => { input.current = field }} value={item.text} aria-label={t('编辑块')} placeholder={t('输入 / 选择块类型')} rows={1}
              aria-controls={controls} aria-activedescendant={activeDescendant} {...textEvents}
              onChange={event => changeText(event.target.value, event.currentTarget)} />
            {visibleMenu?.mode !== 'type' && <InlinePreview text={item.text} colors={item.colors} />}
          </> : <InlineBlockInput field={active ? input : undefined} source={item.text} colors={item.colors} label={t('编辑块')} placeholder={t('输入正文')}
            controls={controls} activeDescendant={activeDescendant} {...textEvents} change={text => changeText(text, input.current)} />}
        </div>}
        <div className={item.kind === 'markdown' ? 'block-content' : 'block-content block-content-lines'} tabIndex={0} hidden={active}
          aria-label={editable ? t('编辑内容块') : undefined}
          onClick={event => {
            if ((event.target as Element).closest('a,button,input,.embedded-code,.markdown-paragraph-edit,.table-block') || !window.getSelection()?.isCollapsed) return
            if (event.detail) pendingCaret.current = { id: item.id, offset: sourceCaret(event.currentTarget, item.text, event.clientX, event.clientY) }
            setEditing(item.id)
          }}
          onKeyDown={event => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); setEditing(item.id) } }}>
          {item.text ? <RenderedMarkdownBlock item={item} definitions={definitions} assets={assets} actions={markdownActions} />
            : <span className="block-placeholder">{t('输入正文')}</span>}
        </div></> : null, selected, pages, assets, listNumber)}
        {visibleMenu?.anchor && <BlockPopover anchor={visibleMenu.anchor} atCaret={!!visibleMenu.command} animated={visibleMenu.animated}
          focusFirst={visibleMenu.mode === 'options' && !visibleMenu.animated} panel={popover}>
          {visibleMenu.mode === 'type' && <BlockMenu id={listId} query={visibleMenu.query} selected={visibleMenu.selected ?? 0}
            focus={!active || (visibleMenu.anchor !== input.current && !!popover.current?.contains(document.activeElement))}
            select={selection => setMenu({ ...visibleMenu, selected: selection })}
            pick={kind => choose(item, kind)} close={() => setMenu(undefined)} />}
          {visibleMenu.mode === 'options' && <>
            {item.kind !== 'board' && <button onMouseDown={event => event.preventDefault()}
              onClick={event => setMenu({ ...visibleMenu, query: '', mode: 'type', animated: event.detail > 0 })}><AlignLeft size={15} />{t('更改块类型')}</button>}
            <button onClick={() => add(item.id)}><Plus size={15} />{t('在下方添加块')}</button>
            {foldable && <button onClick={() => { toggleFold(item.id); setMenu(undefined) }}>
              {folded ? <ChevronRight size={15} /> : <ChevronDown size={15} />}{foldLabel}</button>}
            {editable && <button onClick={() => showColors(item)}><Palette size={15} />{t('文字颜色')}</button>}
            {item.column ? <button onClick={() => { update(removeFromColumns(current.current, item.id)); setMenu(undefined) }}><Columns2 size={15} />{t('移出分栏')}</button>
              : <button onClick={() => splitColumn(item)}><Columns2 size={15} />{t('并排分栏')}</button>}
            <button disabled={index === 0} onClick={() => { const target = current.current[index - 1]; if (target) move(item.id, target.id, 'before'); setMenu(undefined) }}><ArrowUp size={15} />{t('上移')}</button>
            <button disabled={last} onClick={() => { const target = current.current[index + 1]; if (target) move(item.id, target.id, 'after'); setMenu(undefined) }}><ArrowDown size={15} />{t('下移')}</button>
            <button className="danger" onClick={() => { update(normalizeColumns(current.current.filter(candidate => candidate.id !== item.id))); setMenu(undefined) }}><Trash2 size={15} />{t('删除块')}</button>
          </>}
          {visibleMenu.mode === 'color' && <div className="color-palette" role="group" aria-label={visibleMenu.range ? t('选中文字颜色') : t('整块文字颜色')}>
            <button onMouseDown={event => event.preventDefault()} onClick={() => setColor(item)} aria-pressed={!visibleMenu.range && !item.color}>
              <span className="color-chip">A</span>{t('默认')}</button>
            {textColors.map(([color, name]) => <button key={color} onMouseDown={event => event.preventDefault()}
              aria-pressed={visibleMenu.range ? item.colors?.some(range => range.color === color && range.from <= visibleMenu.range![0] && range.to >= visibleMenu.range![1]) ?? false : item.color === color}
              onClick={() => setColor(item, color)}><span className="color-chip" data-text-color={color}>A</span>{t(name)}</button>)}
          </div>}
          {visibleMenu.mode === 'link' && <>
            <input autoFocus aria-label={t('搜索链接目标')} value={visibleMenu.query} placeholder={t('搜索页面')} onChange={event => setMenu({ ...visibleMenu, query: event.target.value })} />
            {pages?.filter(other => titleOf(other).toLowerCase().includes(visibleMenu.query.toLowerCase())).slice(0, 12).map(other =>
              <button key={other.id} onClick={() => { change(item.id, { target: other.id }); setMenu(undefined) }}><FileText size={15} />{titleOf(other)}</button>)}
          </>}
        </BlockPopover>}
      </div>
  }

  const positions = useMemo(() => new Map(blocks.map((item, index) => [item.id, index])), [blocks])
  const isHidden = (item: Block) => sections.owners.get(item.id)?.some(id => folded.has(id)) ?? false
  const rowElement = (item: Block) => {
    const index = positions.get(item.id)!
    const visibleMenu = menu?.id === item.id ? menu : undefined
    return <EditorRow key={item.id} item={item} index={index} last={index === blocks.length - 1}
      selected={editing === item.id} retained={retainedBlock.current === item.id} visibleMenu={visibleMenu}
      foldable={sections.foldable.has(item.id)} folded={folded.has(item.id)} hidden={isHidden(item)} listNumber={sections.numbers.get(item.id)}
      dropSide={drag.target?.id === item.id ? drag.target.side : undefined} dragging={drag.dragging === item.id}
      assets={assets} definitions={definitions} pages={item.kind === 'page' || visibleMenu?.mode === 'link' ? pages : undefined}
      render={latestRow} t={t} />
  }
  return <div ref={editor} className="editor" aria-label={t('页面内容')} onKeyDown={event => {
    if (event.key === 'Escape' && menu) {
      if (popover.current?.contains(event.target as Node)) menu.anchor?.focus({ preventScroll: true })
      setMenu(undefined)
    }
  }} onBlur={event => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget) && !popover.current?.contains(event.relatedTarget)) setMenu(undefined)
  }}>
    {(compact || isMobile) && <div className="editor-touch-toolbar" role="toolbar" aria-label={t('编辑工具')}>
      <button type="button" disabled={!history.past.length} onPointerDown={event => event.preventDefault()} onClick={() => undoOrRedo(false)}><Undo2 size={17} />{t('撤销')}</button>
      <button type="button" disabled={!history.future.length} onPointerDown={event => event.preventDefault()} onClick={() => undoOrRedo(true)}><Redo2 size={17} />{t('重做')}</button>
      <button type="button" onClick={() => setInserting(true)}><Plus size={17} />{t('插入')}</button>
      {editing && !['board', 'image', 'file', 'page', 'divider', 'code'].includes(editingKind ?? '') && <div className="editor-touch-formats" role="group" aria-label={t('文字格式')}>
        {formatActions.map(({ Icon, marker, label }) => <button type="button" key={label} aria-label={t(label)} title={t(label)}
          onPointerDown={event => event.preventDefault()} onClick={() => { const item = current.current.find(item => item.id === editing); if (item) format(item, marker) }}><Icon size={17} /></button>)}
        <button type="button" aria-label={t('文字颜色')} onPointerDown={event => event.preventDefault()} onClick={event => {
          const item = current.current.find(item => item.id === editing)
          if (item) showColors(item, true, event.currentTarget)
        }}><Palette size={17} /></button>
      </div>}
    </div>}
    {inserting && <InsertBlockMenu items={choices} close={() => setInserting(false)} pick={kind => { setInserting(false); choose(block(), kind, true) }} />}
    <input type="file" ref={attachment} className="visually-hidden" tabIndex={-1} onChange={async event => {
      const file = event.target.files?.[0]
      const pending = pendingAsset.current
      event.target.value = ''
      if (!file || !pending) return
      try {
        const id = await addAttachment(file)
        change(pending.id, { kind: pending.kind, asset: id, text: file.name })
      } catch (error) { report(error instanceof Error ? error.message : t('无法保存附件')) }
    }} />
    {sections.rows.map(row => row.group && row.columns.every(column => column.length)
      ? <div className="editor-columns" hidden={row.columns.every(items => items.every(isHidden))} role="group" aria-label={t('两栏布局')} key={row.key}>
        {row.columns.map((items, index) => <div className="editor-column" key={index}>
          {items.map(rowElement)}
        </div>)}
      </div>
      : row.columns.flat().map(rowElement))}
    <div className="editor-insert-actions">
      <button className="add-block" onMouseDown={event => event.preventDefault()}
        onClick={() => compact || isMobile ? setInserting(true) : add()}><Plus size={17} />{t('添加块')}</button>
      <button className="add-block add-board" onMouseDown={event => event.preventDefault()}
        onClick={addBoard}><Shapes size={17} />{t('添加画板')}</button>
    </div>
    {iconTarget && <IconPicker title={t('更换提示框图标')} selected={iconTarget.calloutIcon}
      close={() => setIconTarget(undefined)} choose={calloutIcon => change(iconTarget.id, { calloutIcon })}
      reset={iconTarget.calloutIcon ? () => change(iconTarget.id, { calloutIcon: undefined }) : undefined} />}
  </div>
}
