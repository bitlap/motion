import './blocks/editing.css'
import { advanceTask } from '../tasks/tasks'
import { DocumentTaskMenu } from '../tasks/DocumentTaskMenu'
import { readCodeMeta, type CodeMeta } from './code/code-meta'
import type { CodeDisplay } from '../data/model'
import { createPortal } from 'react-dom'
import { useBlockSelection, moveGroup } from './blocks/block-selection'
import { LinkDialog, linkAt, type LinkEdit } from './text/LinkDialog'
import { formatDocumentRange, visibleOffset, visibleRange } from './text/document-range'
import { ReferencePicker, BlockReference } from './blocks/BlockReference'
import { remarkUnderline } from './text/underline'
import { canNest, childDepth, maxListDepth, listEnd, normalizeListDepths, shiftList, sameColumn } from './blocks/list-layout'
import { remarkMath } from './text/remark-math'
import { MathSpan, remarkFormula, Formula } from './text/Formula'
import { useTranslation, translate } from '../i18n'
import { Children, cloneElement, createContext, isValidElement, lazy, memo, Suspense, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type FocusEvent, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { Underline, Strikethrough, Eraser, Highlighter, Link2, Sigma, IndentIncrease, IndentDecrease, AlignLeft, ArrowDown, ArrowUp, ArrowUpRight, Bold, CheckSquare, ChevronDown, ChevronRight, Code2, Columns2, FileText, GripVertical, Heading1, Heading2, Heading3, Image, Info, Italic, Link, List, ListOrdered, Minus, Palette, Paperclip, Plus, Quote, Shapes, Table2, TableProperties, Trash2, type LucideIcon } from 'lucide-react'
import Markdown, { defaultUrlTransform, type ExtraProps } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { block, headingLevel, isListKind, listStart, titleOf, type Asset, type Block, type BlockKind, type ColorRange, type ImageCrop, type Page, type TextColor } from '../data/model'
import { emptyBoard } from '../data/board'
import { readSheetTable, withSheetTable } from '../sheet/sheet'
import { useBlockDrag } from './blocks/block-drag'
import { useDocumentRange } from './text/use-document-range'
import { adjacentBlock, blockGap, enterBlock, leavingLine, type CaretEntry } from './text/block-navigation'
import { recordBlocks, restoreBlocks, type BlockHistory } from './blocks/block-history'
import { BookmarkCard, Disclosure } from './blocks/LinkedContent'
import { bookmarkLink } from '../data/bookmark'
import { lane, normalizeColumns, placeBlock, removeFromColumns, type BlockSide } from './blocks/block-layout'
import type { documentLayout } from './sections/section-layout'
import { moveDocumentBlock, moveNeighbours, sectionBlocks } from './sections/section-operations'
import { writeSectionClipboard } from './sections/section-clipboard'
import { clipboardBlocks, pastedFilesWithHtml } from './text/rich-paste'
import { codeFenceAt, hasInlineMarkdown, lineRange, markdownParagraph, markdownShortcut, newMarkdownTable,
  readMarkdownFence, readMarkdownTable, remarkEditableParagraphs, remarkPreserveLines, stripClosingFence,
  updateMarkdownFence, writeMarkdownTable, type MarkdownFence } from './text/markdown-input'
import { TableBlock } from '../sheet/TableBlock'
import { DocumentFile, FileMentionDetails } from './media/DocumentFile'
import { DocumentImage, type ImageLayout } from './media/DocumentImage'
import { ImageInsertDialog } from './media/ImageInsertDialog'
import { ImagePreview, type GalleryImage } from './media/ImagePreview'
import { RemoteImage } from './media/RemoteImage'
import { useAssetUrl } from './media/asset-url'
import { InlineBlockInput, blockFieldAtEdge, readBlockField, selectBlockField, splitBlockField, type BlockField } from './text/InlineBlockInput'
import { BlockPopover } from './blocks/BlockPopover'
import { IconPicker } from '../ui/IconPicker'
import { isPageIcon } from '../ui/icons'
import { PageGlyph } from '../ui/primitives'
import { useCompactLayout } from '../ui/useCompactLayout'
import { isMobile } from '../../platform/runtime'
import { InsertBlockMenu } from './blocks/InsertBlockMenu'
import { Copy, Redo2, Repeat2, Undo2 } from 'lucide-react'
import { BoardBlock } from './board/BoardBlock'
import type { OpenPage } from '../workspace/navigation/tabs'
import { paintText, remarkTextColors, shiftTextColors, textColors } from './text/text-colors'

const CodeBlock = lazy(() => import('./code/CodeBlock').then(module => ({ default: module.CodeBlock })))

type MediaInsertion = { item: Block; command?: [number, number]; append: boolean }

type BlockChoice = Exclude<BlockKind, 'toggle'> | 'table'

const blockChoiceGroups = [
  { id: 'basic', label: '基础' },
  { id: 'content', label: '文档内容' },
  { id: 'media', label: '媒体与工具' },
] as const
type BlockChoiceGroup = typeof blockChoiceGroups[number]['id']

const choices: { kind: BlockChoice; label: string; icon: LucideIcon; keywords: string; group: BlockChoiceGroup }[] = [
  { kind: 'text', label: '正文', icon: AlignLeft, keywords: 'text paragraph', group: 'basic' },
  { kind: 'h1', label: '一级标题', icon: Heading1, keywords: 'h1 heading', group: 'basic' },
  { kind: 'h2', label: '二级标题', icon: Heading2, keywords: 'h2 heading', group: 'basic' },
  { kind: 'h3', label: '三级标题', icon: Heading3, keywords: 'h3 heading', group: 'basic' },
  { kind: 'bullet', label: '项目列表', icon: List, keywords: 'bullet list', group: 'basic' },
  { kind: 'numbered', label: '数字列表', icon: ListOrdered, keywords: 'number ordered list', group: 'basic' },
  { kind: 'todo', label: '待办事项', icon: CheckSquare, keywords: 'todo checkbox', group: 'basic' },
  { kind: 'quote', label: '引用', icon: Quote, keywords: 'quote', group: 'basic' },
  { kind: 'callout', label: '提示框', icon: Info, keywords: 'callout info', group: 'content' },
  { kind: 'formula', label: '公式', icon: Sigma, keywords: 'formula math equation latex', group: 'content' },
  { kind: 'code', label: '代码块', icon: Code2, keywords: 'code', group: 'content' },
  { kind: 'divider', label: '分割线', icon: Minus, keywords: 'divider', group: 'content' },
  { kind: 'reference', label: '引用段落', icon: Quote, keywords: 'reference block ref 段落引用', group: 'content' },
  { kind: 'page', label: '页面链接', icon: Link, keywords: 'link page', group: 'content' },
  { kind: 'image', label: '图片', icon: Image, keywords: 'image link image from link photo url 本地图片 图片链接', group: 'media' },
  { kind: 'file', label: '文件', icon: Paperclip, keywords: 'file attachment 附件', group: 'media' },
  { kind: 'table', label: '表格', icon: Table2, keywords: 'table grid', group: 'media' },
  { kind: 'database', label: '多维表格', icon: TableProperties, keywords: 'database base bitable 多维表格 数据库', group: 'media' },
  { kind: 'board', label: '画板', icon: Shapes, keywords: 'board whiteboard diagram flowchart 白板 流程图', group: 'media' },
  { kind: 'markdown', label: 'Markdown', icon: FileText, keywords: 'markdown', group: 'content' },
]
const extraFormats = [
  { Icon: Underline, marker: '<u>', label: '下划线' },
  { Icon: Strikethrough, marker: '~~', label: '删除线' },
  { Icon: Eraser, marker: 'clear', label: '清除格式' },
]
const formatActions = [
  { Icon: Bold, marker: '**', label: '粗体' },
  { Icon: Italic, marker: '*', label: '斜体' },
  { Icon: Code2, marker: '`', label: '行内代码' },
]
const groupedChoices = blockChoiceGroups.flatMap(({ id }) => choices.filter(choice => choice.group === id))

const PreviewModal = lazy(() => import('../files/FilePreview'))
const FilePicker = lazy(() => import('../files/FilePicker'))

export function Attachment({ id, text, image, assets, imageLayout }: {
  id: string; text?: string; image?: boolean; assets: Record<string, Asset>; imageLayout?: ImageLayout
}) {
  const t = useTranslation()
  const asset = Object.hasOwn(assets, id) ? assets[id] : undefined
  const [open, setOpen] = useState(false)
  const inline = image && !asset?.parts
  const url = useAssetUrl(inline && asset ? id : undefined, asset?.type)
  if (asset && !inline) return <>
    <button className="file-link" onClick={() => setOpen(true)}><Paperclip size={15} />{text || asset.name}</button>
    {open && <Suspense fallback={null}><PreviewModal id={id} asset={asset} name={text || asset.name} close={() => setOpen(false)} /></Suspense>}
  </>
  if (!asset || url === '') return <span className="inline-missing">{t('附件不可用')}{text}</span>
  if (!url) return <span className="inline-missing">{t('加载附件…')}</span>
  if (image && imageLayout) {
    const originalId = imageLayout.imageOriginal ?? id
    const original = Object.hasOwn(assets, originalId) ? { ...assets[originalId], id: originalId } : undefined
    return <DocumentImage src={url} alt={text || asset.name} layout={imageLayout} original={original} />
  }
  if (image) return <img className="note-image" alt={text || asset.name} src={url} loading="lazy" />
  return <a className="file-link" href={url} download={asset.name}><Paperclip size={15} />{text || asset.name}</a>
}

type FencedMarkdown = {
  pages?: Page[]
  source: string
  update: (fence: MarkdownFence, patch: CodeMeta & { text?: string; language?: string }) => void
  editText?: (start: number, end: number, text: string, typing?: boolean | string) => void
  listCaret?: RefObject<number | undefined>
  paragraphEntry?: RefObject<CaretEntry | undefined>
  exitList?: (start: number, end: number) => void
  splitParagraph?: (start: number, end: number, before: string, after: string) => void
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
    const initialCaret = useRef<number | CaretEntry>(0)
    const nextCaret = useRef<number>(undefined)
    const [editing, setEditing] = useState(false)
    const [draft, setDraft] = useState<{ text: string; end: number; source: string }>()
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
      if (typeof initialCaret.current === 'number') selectBlockField(field.current, initialCaret.current)
      else enterBlock(field.current, initialCaret.current)
    }, [editing])

    useLayoutEffect(() => {
      if (!field.current || nextCaret.current === undefined) return
      selectBlockField(field.current, nextCaret.current)
      nextCaret.current = undefined
    }, [draft])

    if (!context || !paragraph) return <Tag>{children}</Tag>
    if (editing) {
      const local = draft?.source === context.source ? draft : undefined
      const textEnd = local?.end ?? paragraph.end
      const text = local?.text ?? paragraph.text
      const saveText = (text: string, typing?: boolean) => {
        const formatted = paragraph.format(text)
        context.editText?.(paragraph.start, textEnd, formatted, typing)
        // The Markdown parser omits trailing whitespace from a paragraph's range.
        setDraft({ text, end: paragraph.start + formatted.length,
          source: context.source.slice(0, paragraph.start) + formatted + context.source.slice(textEnd) })
      }
      const tasks = Children.toArray(children).filter(child => isValidElement(child) && child.type === MarkdownTask)
      return <div className="markdown-paragraph-edit" data-caret-target="" data-tag={Tag}>
        {tasks}
        <InlineBlockInput pages={context.pages} field={field} source={text} label={t('编辑块')} placeholder={t('输入正文')}
          change={text => saveText(text, true)}
          onBlur={() => { setEditing(false); setDraft(undefined) }} onPaste={() => {}} onCompositionStart={() => {}} onCompositionEnd={() => {}}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return
            if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey && !event.altKey) {
              event.preventDefault()
              const [before, after] = splitBlockField(event.currentTarget)
              if (listEntry && !event.shiftKey && context.listCaret) {
                if (!text.trim()) {
                  context.exitList?.(listEntry.from, textEnd)
                  return
                }
                const prefix = paragraph.format(before)
                context.listCaret.current = paragraph.start + prefix.length + listEntry.nextMarker.length
                context.editText?.(paragraph.start, textEnd, prefix + listEntry.nextMarker + paragraph.format(after))
              } else if (!event.shiftKey && !list && start !== undefined && end !== undefined &&
                  /^ {0,3}$/.test(context.source.slice(lineRange(context.source, start)[0], start))) {
                const prefix = context.source.slice(start, paragraph.start)
                const suffix = context.source.slice(textEnd, end)
                context.splitParagraph?.(start, Math.max(end, textEnd), prefix + paragraph.format(before) + suffix, after)
              } else if (Tag === 'p') {
                nextCaret.current = before.length + 1
                saveText(before + '\n' + after)
              } else event.currentTarget.blur()
            } else if (event.key === 'Escape') {
              event.preventDefault()
              event.currentTarget.blur()
            }
          }} />
      </div>
    }
    return <Tag tabIndex={0} className="markdown-paragraph" data-caret-target="" onFocus={event => {
      if (event.target !== event.currentTarget || !context.paragraphEntry?.current) return
      initialCaret.current = context.paragraphEntry.current
      setEditing(true)
    }} onClick={event => {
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
    change={(grid, cell) => context.editText?.(section.start, section.end, section.format(writeMarkdownTable(grid)), cell)} />
    : <table>{children}</table>
}

const markdownParagraphs = {
  p: editableParagraph('p'), h1: editableParagraph('h1'), h2: editableParagraph('h2'), h3: editableParagraph('h3'),
  h4: editableParagraph('h4'), h5: editableParagraph('h5'), h6: editableParagraph('h6'),
}
const EmptyMarkdownListItem = markdownParagraphs.p

function MarkdownPre({ node, children }: ExtraProps & { children?: ReactNode }) {
  const fenced = useContext(FencedMarkdownContext)
  const [layout, setLayout] = useState<CodeDisplay>({})
  const start = node?.position?.start.offset
  const end = node?.position?.end.offset
  const code = node?.children[0]
  const value = code?.type === 'element' && code.tagName === 'code' ? code.children[0] : undefined
  if (!fenced || start === undefined || end === undefined || code?.type !== 'element' || value?.type !== 'text') return <pre>{children}</pre>
  const fence = readMarkdownFence(fenced.source, start, end)
  if (!fence) return <pre>{children}</pre>
  const names = code.properties.className
  const language = Array.isArray(names) ? names.find(name => typeof name === 'string' && name.startsWith('language-')) : names
  const meta = readCodeMeta(fence.info)
  return <div className="embedded-code"><Suspense fallback={<pre>{meta.codeCollapsed ? meta.codeTitle : children}</pre>}>
    <CodeBlock source={value.value.replace(/\n$/, '')} language={typeof language === 'string' ? language.slice(9) : undefined}
      display={{ ...layout, ...meta }} changeDisplay={patch => {
        if ('codeTitle' in patch || 'codeCollapsed' in patch) fenced.update(fence, patch)
        else setLayout(previous => ({ ...previous, ...patch }))
      }}
      focus={false} report={fenced.report} changeLanguage={language => fenced.update(fence, { language })}
      changeSource={text => fenced.update(fence, { text })} />
  </Suspense></div>
}

function MarkdownText({ text, colors, assets, pages, openPage, fenced, preserveLines, saveImage }: {
  text: string; colors?: ColorRange[]; assets: Record<string, Asset>; pages?: Page[]; openPage: OpenPage; fenced?: FencedMarkdown; preserveLines: boolean
  saveImage: (start: number, end: number, file: File) => Promise<void>
}) {
  return <FencedMarkdownContext.Provider value={fenced}><Markdown
    remarkPlugins={[remarkGfm, remarkMath, remarkFormula, remarkUnderline, ...(preserveLines ? [remarkPreserveLines] : []),
      ...(fenced?.editText ? [remarkEditableParagraphs] : []), [remarkTextColors, colors, true]]} urlTransform={url => {
    if (/^motion-(?:page|asset):[\w-]+(?:#[\w-]+)?$/.test(url)) return url
    return defaultUrlTransform(url)
  }} components={{
    span: MathSpan,
    a: ({ href, children }) => {
      if (href?.startsWith('motion-page:')) {
        const [id, blockId] = href.slice(12).split('#')
        const file = !blockId && pages?.find(p => p.id === id && p.fileKind)
        return <button className="inline-page" data-file-mention={file ? file.id : undefined} onClick={event => openPage(id, {
          blockId, metaKey: event.metaKey, ctrlKey: event.ctrlKey, shiftKey: event.shiftKey,
        })}>{file && typeof children === 'string' && children.startsWith('@') ? '@' + titleOf(file) : children}</button>
      }
      if (href?.startsWith('motion-asset:')) return <Attachment id={href.slice(13)} text={typeof children === 'string' ? children : undefined} assets={assets} />
      return <a href={href} target="_blank" rel="noreferrer">{children}</a>
    },
    img: ({ src, alt, node }) => {
      if (typeof src !== 'string') return null
      if (src.startsWith('motion-asset:')) return <Attachment id={src.slice(13)} text={alt} assets={assets} image />
      const start = node?.position?.start.offset
      const end = node?.position?.end.offset
      return <RemoteImage key={src} src={src} alt={alt ?? ''} save={start != null && end != null
        ? file => saveImage(start, end, file) : undefined} />
    },
    pre: MarkdownPre,
    ...markdownParagraphs,
    li: MarkdownListItem,
    input: MarkdownTask,
    table: MarkdownTableView,
  }}>{text}</Markdown></FencedMarkdownContext.Provider>
}

type MarkdownActions = {
  readPageBlocks: EditorProps['readPageBlocks']
  addAttachment: EditorProps['addAttachment']
  paragraphEntry: RefObject<CaretEntry | undefined>
  blocks: RefObject<Block[]>
  change: (id: string, patch: Partial<Block>, typing?: boolean | string) => void
  openPage: OpenPage
  report: (message: string) => void
  exitList: (item: Block, start: number, end: number) => void
  splitParagraph: (item: Block, start: number, end: number, before: string, after: string) => void
}

const RenderedMarkdownBlock = memo(function RenderedMarkdownBlock({ item, definitions, assets, pages, actions }: {
  item: Block; definitions: string; assets: Record<string, Asset>; pages?: Page[]; actions: RefObject<MarkdownActions>
}) {
  const listCaret = useRef<number>(undefined)
  return <MarkdownText pages={pages} text={definitions ? `${item.text}\n\n${definitions}` : item.text} colors={item.colors} assets={assets}
    saveImage={async (start, end, file) => {
      const raw = item.text.slice(start, end)
      const alt = /^!\[((?:\\.|[^\]])*)\]/.exec(raw)?.[1]
      const valid = () => {
        const { blocks, readPageBlocks } = actions.current
        const current = blocks.current
        const live = readPageBlocks()
        const target = current.find(b => b.id === item.id)
        return target?.text === item.text && target.kind === item.kind &&
          (live === current || (live && JSON.stringify(live) === JSON.stringify(current)))
      }
      if (alt === undefined || end > item.text.length || !valid()) throw new Error()
      const asset = await actions.current.addAttachment(file)
      if (!valid()) throw new Error()
      const replacement = `![${alt}](motion-asset:${asset})`
      actions.current.change(item.id, raw === item.text && ['text', 'markdown'].includes(item.kind) && !item.disclosure
        ? { kind: 'image', asset, text: alt }
        : { text: item.text.slice(0, start) + replacement + item.text.slice(end) })
    }}
    preserveLines={item.kind !== 'markdown'} openPage={(id, gesture) => actions.current.openPage(id, gesture)}
    fenced={item.kind === 'text' || item.kind === 'markdown' ? {
      source: item.text, pages,
      listCaret, paragraphEntry: actions.current.paragraphEntry,
      exitList: (start, end) => actions.current.exitList(item, start, end),
      splitParagraph: (start, end, before, after) => actions.current.splitParagraph(item, start, end, before, after),
      report: message => actions.current.report(message),
      editText: item.kind === 'markdown' ? (start, end, text, typing) => {
        const live = actions.current.blocks.current.find(block => block.id === item.id)
        if (live?.text.slice(start, end) === item.text.slice(start, end)) {
          const group = typeof typing === 'string' ? `${item.id}:${start}:${typing}` : typing ? `${item.id}:${start}` : undefined
          actions.current.change(item.id, { text: live.text.slice(0, start) + text + live.text.slice(end) }, group)
        }
      } : undefined,
      update(fence, patch) {
        const live = actions.current.blocks.current.find(block => block.id === item.id)
        if (!live) return
        const text = updateMarkdownFence(live.text, fence, patch)
        if (text !== live.text) actions.current.change(item.id, { text }, 'codeTitle' in patch ? item.id + ':codeTitle:' + fence.start : patch.text !== undefined)
      },
    } : undefined} />
})

function sourceCaret(container: HTMLElement, source: string, x: number, y: number) {
  const nodePosition = document.caretPositionFromPoint?.(x, y)
  const range = nodePosition ? undefined : document.caretRangeFromPoint?.(x, y)
  const node = nodePosition?.offsetNode ?? range?.startContainer
  const offset = nodePosition?.offset ?? range?.startOffset
  const element = node instanceof Element ? node : node?.parentElement
  const marked = element?.closest<HTMLElement>('[data-source-from]')
  if (!node || offset === undefined || !marked || !container.contains(marked)) return source.length
  if (marked.dataset.mathSource) return Number(marked.dataset.sourceFrom) + 1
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

type Suggestion = { id: string; label: string; detail?: string; icon: ReactNode; group?: BlockChoiceGroup }

function SuggestionMenu({ id, query, selected, focus, label, empty, matching, grouped, select, pick, close }: {
  id: string; query: string; selected: number; focus: boolean; label: string; empty: string; matching: Suggestion[]; grouped: boolean
  select: (index: number) => void; pick: (id: string) => void; close: () => void
}) {
  const t = useTranslation()
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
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

  function renderOption({ id: optionId, label, detail, icon, group }: Suggestion, index: number) {
    return <button key={optionId} id={`${id}-${index}`} type="button" role="option" aria-selected={selected === index} tabIndex={-1}
      title={grouped && group === 'basic' ? label : undefined}
      onMouseDown={event => event.preventDefault()} onClick={() => pick(optionId)}>
      <span className="choice-icon" aria-hidden="true">{icon}</span><span className="suggestion-label">{label}{detail && <small>{detail}</small>}</span>
    </button>
  }

  return <div ref={list} id={id} role="listbox" aria-label={label}
    tabIndex={focus ? -1 : undefined} aria-activedescendant={matching.length ? `${id}-${selected}` : undefined}
    onKeyDown={event => {
      if (event.key === 'Escape') close()
      if (!matching.length || !['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return
      event.preventDefault()
      if (event.key === 'Enter') pick(matching[selected].id)
      else select((selected + (event.key === 'ArrowDown' ? 1 : -1) + matching.length) % matching.length)
    }}>
    {grouped ? blockChoiceGroups.map(group => (
      <div key={group.id} className="block-insert-group" role="group" aria-labelledby={`${id}-${group.id}`}>
        <div className="block-insert-label" id={`${id}-${group.id}`}>{t(group.label)}</div>
        <div className={group.id === 'basic' ? 'block-insert-grid' : undefined}>
          {matching.map((option, index) => option.group === group.id ? renderOption(option, index) : null)}
        </div>
      </div>
    )) : matching.length ? matching.map(renderOption) : <div className="quiet-empty">{empty}</div>}
  </div>
}

const matchChoices = (query: string) => choices.filter(item => `${item.label} ${translate(item.label)} ${item.keywords}`.toLowerCase().includes(query.toLowerCase()))
const choiceByKind = new Map(choices.map(choice => [choice.kind, choice]))
function matchPages(pages: Page[] = [], query: string) {
  const term = query.trim().normalize('NFKC').toLocaleLowerCase()
  const matches = pages.filter(page => titleOf(page).normalize('NFKC').toLocaleLowerCase().includes(term))
  if (matches.length <= 12) return matches
  // 大资料库也给同名文件留位置，键盘与菜单共用排序。
  const selected = new Set(matches.filter(p => p.fileKind === 'file').slice(0, 4))
  for (const page of matches) {
    if (selected.size === 12) break
    selected.add(page)
  }
  return matches.filter(page => selected.has(page))
}
const blankText = (item?: Block) => item?.kind === 'text' && item.text === '' && !item.column && !item.color

function mentionAt(text: string, caret: number) {
  const [from] = lineRange(text, caret)
  const line = text.slice(from, caret)
  const match = /(?:^|[\s(（：:，、。；;！？!?]|\p{Script=Han})[@＠]([^@＠\n\[\]()（）`：:，。；;！？!?]*)$/u.exec(line)
  if (!match || (line.slice(0, match.index).match(/`/g)?.length ?? 0) % 2) return
  return { query: match[1], start: caret - match[1].length - 1 }
}
const inlinePreviewElements = ['p', 'strong', 'em', 'u', 'del', 'code', 'a', 'br', 'span']

function InlinePreview({ text, colors }: { text: string; colors?: ColorRange[] }) {
  if (!colors?.length && !/\$[^$]+\$/.test(text) && !hasInlineMarkdown(text)) return null
  return <div className="inline-preview" aria-hidden="true">
    <Markdown remarkPlugins={[remarkGfm, remarkMath, remarkFormula, remarkUnderline, [remarkTextColors, colors]]} allowedElements={inlinePreviewElements} unwrapDisallowed
      components={{ span: MathSpan, a: ({ children }) => <span className="inline-preview-link">{children}</span> }}>{text}</Markdown>
  </div>
}

type EditorProps = {
  openTask?: (id: string) => void
  taskPages?: Page[]
  requestFiles?:()=>void
  spaceName?: string; spaceNames?: Map<string,string>
  pageId?: string
  blocks: Block[]; pages: Page[]; assets: Record<string, Asset>
  autoFocusBody?: boolean; sheet?: boolean
  sections: ReturnType<typeof documentLayout>; folded: ReadonlySet<string>
  toggleFold: (id: string) => void; reveal: (id: string) => void
  history: BlockHistory
  update: (blocks: Block[], occurrence?: Page, undo?: boolean) => void; openPage: OpenPage
  readPageBlocks: () => Block[] | undefined
  addAttachment: (file: File, asFile?: boolean) => Promise<string>; report: (message: string) => void
  renderDatabase?: (item: Block, patch: (value: Partial<Block>) => void) => ReactNode
}

type BlockMenuState = {
  id: string; mode: 'type' | 'options' | 'link' | 'color' | 'mention' | 'task'; query: string
  anchor?: HTMLElement; selected?: number; animated?: boolean; range?: [number, number]; command?: [number, number]
}

type RowPresentation = {
  item: Block; index: number; selected: boolean; retained: boolean
  grouped: boolean; foldable: boolean; folded: boolean; hidden: boolean; listNumber?: number
  entry: boolean; focusEnd: boolean
  visibleMenu?: BlockMenuState; dropSide?: BlockSide; dragging: boolean
  taskPages?: Page[]
  definitions: string; assets: Record<string, Asset>; pages?: Page[]; t: ReturnType<typeof useTranslation>
}

const EditorRow = memo(function EditorRow({ render, ...row }: RowPresentation & {
  render: RefObject<(row: RowPresentation) => ReactNode>
}) {
  return render.current(row)
})

export function Editor({ openTask, taskPages, requestFiles, spaceNames, spaceName, pageId, blocks, sections, folded, toggleFold, reveal, pages, assets, history, update: saveBlocks, openPage, readPageBlocks, addAttachment, report, autoFocusBody, sheet, renderDatabase }: EditorProps) {
  const t = useTranslation()
  const compact = useCompactLayout()
  const [inserting, setInserting] = useState(false)
  const [draft, setDraft] = useState(() => block())
  const lastBlock = blocks.at(-1)
  const emptyDocument = blocks.length === 0 || blocks.length === 1 && blankText(lastBlock)
  const entryId = lastBlock && blankText(lastBlock) && !sections.owners.get(lastBlock.id)?.some(id => folded.has(id)) ? lastBlock.id : draft.id
  const [editing, setEditing] = useState<string | undefined>(() => autoFocusBody && emptyDocument ? entryId : undefined)
  const [menu, setMenu] = useState<BlockMenuState>()
  const [linkEdit, setLinkEdit] = useState<LinkEdit>()
  const [reference, setReference] = useState<{ item: Block; command?: [number, number]; append: boolean }>()
  const [iconTarget, setIconTarget] = useState<Block>()
  const [previewId, setPreviewId] = useState<string>()
  const [imageInsert, setImageInsert] = useState<MediaInsertion>()
  const popover = useRef<HTMLDivElement>(null)
  const input = useRef<BlockField>(null)
  const plainPasteUntil = useRef(0)
  const editor = useRef<HTMLDivElement>(null)
  const composing = useRef(false)
  const paragraphEntry = useRef<CaretEntry>(undefined)
  const goalX = useRef<number>(undefined)
  const pendingCaret = useRef<{ id: string; offset: number; atEnd?: boolean; entry?: CaretEntry }>(undefined)
  const attachment = useRef<HTMLInputElement>(null)
  const [pickFile, setPickFile] = useState(false)
  const pendingFile = useRef<MediaInsertion>(undefined)
  const current = useRef(blocks)
  current.current = blocks
  const focusedBlock = useRef(editing)
  focusedBlock.current = editing
  const retainedBlock = useRef<string>(undefined)
  if (editing) retainedBlock.current = editing
  const latestRow = useRef(renderRow)
  latestRow.current = renderRow
  const markdownActions = useRef<MarkdownActions>({ blocks: current, paragraphEntry, change, openPage, report, addAttachment, readPageBlocks, exitList, splitParagraph: splitMarkdownParagraph })
  markdownActions.current = { blocks: current, paragraphEntry, change, openPage, report, addAttachment, readPageBlocks, exitList, splitParagraph: splitMarkdownParagraph }
  const editingKind = editing === draft.id ? draft.kind : blocks.find(item => item.id === editing)?.kind
  const documentRange = useDocumentRange(editor, {
    blocks, readPaste: readPastedBlocks, isPlainPaste, addAttachment, report,
    commit(next, caret) {
      update(next)
      if (caret) {
        pendingCaret.current = caret
        setEditing(caret.id)
      }
      setMenu(undefined)
    },
    focus(point) {
      pendingCaret.current = point
      setEditing(point.id)
    },
  })
  const selection = useBlockSelection(editor, !!sheet, {
    blocks, sections, folded, commit: update, copy: copyBlocks,
    edit() {
      documentRange.clear()
      setMenu(undefined)
      setEditing(undefined)
      window.getSelection()?.removeAllRanges()
    },
  })
  const groupIds = new Set(selection.group.map(item => item.id))
  const drag = useBlockDrag(editor, (id, target) => move(id, target.id, target.side), id => {
    setMenu(undefined)
    if (groupIds.has(id)) {
      const members = selection.group
      return { members: groupIds, ends: new Map<string, string>(),
        split: members.some(item => !sameColumn(members[0], item)), label: t('已选 {0} 个块', members.length) }
    }
    if (!folded.has(id) || !sections.foldable.has(id)) return
    const items = sectionBlocks(current.current, sections, id)
    const level = headingLevel(items[0].kind)!
    const ends = new Map<string, string>()
    for (const item of current.current) {
      const parents = sections.owners.get(item.id) ?? []
      if (parents.some(parent => folded.has(parent))) continue
      for (const parent of parents) ends.set(parent, item.id)
    }
    for (const item of current.current) {
      if ((headingLevel(item.kind) ?? 0) > level) ends.delete(item.id)
    }
    return {
      members: new Set(items.map(item => item.id)),
      split: !items[0].column && items.some(item => item.column),
      label: t('整节 · {0} 个块', items.length), ends,
    }
  })

  useEffect(() => () => { history.group = undefined }, [history])

  function editState() {
    const field = input.current
    return {
      blocks: current.current,
      caret: documentRange.sourcePoint() ?? (field && focusedBlock.current ? { id: focusedBlock.current, offset: readBlockField(field).start } : undefined),
    }
  }

  function update(blocks: Block[], typing?: string, occurrence?: Page) {
    if (!typing) blocks = normalizeListDepths(blocks)
    recordBlocks(history, { ...editState(), occurrence }, blocks, typing)
    current.current = blocks
    if (blocks.some(item => item.id === draft.id)) setDraft(block())
    saveBlocks(blocks, occurrence)
  }

  function undoOrRedo(redo: boolean) {
    const entry = restoreBlocks(history, editState(), redo)
    if (!entry) return
    documentRange.clear()
    const caret = entry.caret && (entry.blocks.some(item => item.id === entry.caret?.id)
      ? entry.caret : { id: draft.id, offset: 0 })
    pendingCaret.current = caret
    setEditing(caret?.id)
    setMenu(undefined)
    current.current = entry.blocks
    saveBlocks(entry.blocks, entry.occurrence, !redo)
  }

  useEffect(() => {
    function canRestore(target: EventTarget | null) {
      if (document.querySelector('dialog[open]') || !(target instanceof HTMLElement)) return false
      if (target === document.body) return true
      if (!editor.current?.contains(target)) return false
      return !target.matches('input, textarea, [contenteditable]') || target === input.current ||
        target.matches('.cm-content, .code-title, .table-cell-input, .inline-block-input, .document-range-input, .task-list-item > input[type=checkbox]')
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
      if (!(event.target instanceof Element)) return setMenu(undefined)
      if (popover.current?.contains(event.target)) return
      const inside = menu.mode === 'task' ? menu.anchor?.contains(event.target)
        : event.target.closest('[data-editor-block]')?.getAttribute('data-editor-block') === menu.id
      if (!inside) setMenu(undefined)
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
    const caret = pendingCaret.current?.id === editing ? pendingCaret.current : undefined
    const row = document.getElementById(`block-${editing}`)
    const field = input.current
    if (field && row?.contains(field)) {
      if (document.activeElement !== field) field.focus({ preventScroll: true })
      if (caret) {
        if (caret.entry && field instanceof HTMLTextAreaElement) selectBlockField(field, caret.entry.forward ? 0 : field.value.length)
        else if (caret.entry) enterBlock(field, caret.entry)
        else selectBlockField(field, caret.offset)
        pendingCaret.current = undefined
      }
    } else if (caret?.atEnd && row) {
      pendingCaret.current = undefined
      const target = row.querySelector<HTMLElement>('.page-link-block, .file-link, .doc-file-header, .board-open, .image-select')
      if (editingKind !== 'code' && row.dataset.kind !== 'table') {
        (target ?? row).focus({ preventScroll: true })
        setEditing(undefined)
      }
    }
    if (caret?.atEnd) row?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [editing, editingKind, blocks, folded, sections, reveal])

  useEffect(() => {
    const field = input.current
    if (!(field instanceof HTMLTextAreaElement)) return
    field.style.height = '0px'
    field.style.height = `${field.scrollHeight}px`
  }, [blocks, editing])

  const definitions = useMemo(() => blocks.filter(item => /^\[[^\]]+\]:\s/.test(item.text)).map(item => item.text).join('\n'), [blocks])

  function change(id: string, patch: Partial<Block>, typing: boolean | string = false) {
    const source = id === draft.id && !current.current.some(item => item.id === id) ? [...current.current, draft] : current.current
    if (!source.some(item => item.id === id)) return
    update(source.map(item => item.id === id ? { ...item,
      ...(patch.text !== undefined && { colors: shiftTextColors(item.colors, item.text, patch.text) }),
      ...(patch.kind !== undefined && patch.kind !== item.kind && {
        task: undefined, sheetData: undefined, fileDisplay: undefined, targetBlock: undefined, disclosure: undefined, bookmark: undefined,
        codeHeight: undefined, codeWrap: undefined, codeTitle: undefined, codeCollapsed: undefined,
        imageWidth: undefined, imageCaption: undefined, imageAlign: undefined, imageOriginal: undefined, imageCrop: undefined,
      }),
      ...patch,
    } : item), typeof typing === 'string' ? typing : typing ? id : undefined)
  }

  function add(afterId: string, nested = false) {
    const index = current.current.findIndex(candidate => candidate.id === afterId)
    if (index < 0) return
    const item = { ...block(), column: current.current[index]?.column, indent: nested ? childDepth(current.current[index]) : undefined }
    if (folded.has(afterId)) toggleFold(afterId)
    const next = [...current.current]
    next.splice(listEnd(next, index) + 1, 0, item)
    update(next)
    setEditing(item.id)
    setMenu(undefined)
  }

  function handleGap(event: React.MouseEvent<HTMLDivElement>) {
    if (sheet || event.button !== 0 || event.defaultPrevented || event.shiftKey || event.altKey ||
        event.ctrlKey || event.metaKey || composing.current || selection.group.length) return
    const insert = event.type === 'dblclick'
    const pressing = event.type === 'mousedown'
    if (pressing && document.activeElement !== input.current) return
    if (event.type === 'click' && event.detail > 1) return
    if (!insert && !window.getSelection()?.isCollapsed) return
    const gap = blockGap(event.currentTarget, event.target, event.clientY)
    if (!gap) return
    const { above, below, parent, up, down } = gap
    if (!insert) {
      const upper = above.hasAttribute('data-caret-target')
      const lower = below.hasAttribute('data-caret-target')
      if (!upper && !lower) return
      // WebKit 在 mousedown 时就会让输入框失焦。保留焦点，等 click 再决定光标落点。
      if (pressing) {
        event.preventDefault()
        return
      }
      // 标题前已有空白正文时，整个上间距都可以点进去写，不让光标误入标题。
      const preferBlank = above.hasAttribute('data-blank-text') && below.dataset.kind?.startsWith('h')
      const forward = lower && (!upper || (!preferBlank && down < up))
      const row = forward ? below : above
      const id = row.dataset.editorBlock!
      const entry = { forward, x: event.clientX, pointer: true }
      if (menu) setMenu(undefined)
      if (editing === id && input.current && row.contains(input.current)) {
        if (document.activeElement !== input.current) input.current.focus({ preventScroll: true })
        else if (row.hasAttribute('data-blank-text')) return
        enterBlock(input.current, entry)
      } else {
        pendingCaret.current = { id, offset: 0, entry }
        setEditing(id)
      }
      return
    }
    const id = below.dataset.editorBlock ?? below.querySelector<HTMLElement>('[data-editor-block]')?.dataset.editorBlock
    const next = [...current.current]
    const index = id === draft.id ? next.length : next.findIndex(item => item.id === id)
    if (index < 0) return
    const item = { ...block(), column: parent === event.currentTarget ? undefined : next[index]?.column, indent: next[index]?.indent }
    event.preventDefault()
    selection.clear()
    documentRange.clear()
    next.splice(index, 0, item)
    pendingCaret.current = { id: item.id, offset: 0 }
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
    const isDraft = item.id === draft.id
    const index = isDraft ? current.current.length : current.current.findIndex(candidate => candidate.id === item.id)
    if (index < 0) return
    const blocks = [...current.current]
    // Enter at the end of a parent adds a sibling after its existing children.
    const end = isListKind(item.kind) && !next.text && patch.text === item.text ? listEnd(blocks, index) : index
    blocks.splice(index, isDraft ? 0 : 1, { ...item, ...patch })
    blocks.splice(end + 1, 0, { ...next, indent: next.indent ?? item.indent, column: item.column })
    pendingCaret.current = { id: next.id, offset: 0 }
    update(blocks)
    setEditing(next.id)
    setMenu(undefined)
  }

  function turnInto(item: Block, patch: Partial<Block>) {
    pendingCaret.current = { id: item.id, offset: 0 }
    change(item.id, { extra: undefined, checked: undefined, fence: undefined, calloutIcon: undefined,
      ...(patch.kind === 'code' || patch.kind === 'formula' ? { color: undefined, colors: undefined } : {}), ...patch })
    setMenu(undefined)
  }

  function insertBlocks(item: Block, start: number, end: number, inserted: Block[], focusIndex: number) {
    const index = item.id === draft.id ? current.current.length : current.current.findIndex(candidate => candidate.id === item.id)
    if (index < 0) return
    const before = item.text.slice(0, start).replace(/\r?\n$/, '')
    const tail = item.text.slice(end)
    const after = tail.replace(/^\r?\n/, '')
    const suffixStart = item.text.length - after.length
    const replacement: Block[] = inserted.map((entry, position) => ({
      ...entry, indent: ((entry.indent ?? 0) + (item.indent ?? 0)) || undefined, column: item.column ?? entry.column, id: position === 0 && !before.trim() ? item.id : entry.id,
    }))
    const focus = replacement[focusIndex]
    if (before.trim()) replacement.unshift({ ...item, text: before,
      colors: shiftTextColors(item.colors, item.text, before),
    })
    if (after.trim()) replacement.push({ ...block(item.kind === 'markdown' ? 'markdown' : 'text', after),
      column: item.column, indent: item.indent, color: item.color, colors: item.colors?.flatMap(range => range.to > suffixStart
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

  async function pasteAttachments(files: File[], item: Block, field: BlockField, html: string) {
    const selection = readBlockField(field)
    const parts = item.kind === 'text' && field === input.current ? splitBlockField(field) : undefined
    const attachments: Block[] = []
    let failure: string | undefined
    for (const file of files) {
      const kind = file.type.startsWith('image/') && file.size <= 32 * 1024 ** 2 ? 'image' : 'file'
      const name = file.name || t(kind === 'image' ? '图片' : '附件')
      try {
        const asset = await addAttachment(file.name ? file : new File([file], name, { type: file.type }), kind === 'file')
        attachments.push({ ...block(kind, name), asset })
      } catch (error) {
        failure ??= error instanceof Error ? error.message : t('无法保存附件')
      }
    }
    if (failure) report(failure)
    const inserted = pastedFilesWithHtml(html, attachments)
    if (!inserted.length) return

    const mounted = !!editor.current
    const source = mounted ? current.current : readPageBlocks()
    if (!source) return
    const index = source.findIndex(candidate => candidate.id === item.id)
    if (index < 0 && item.id !== draft.id) return
    const live = source[index] ?? item
    const unchanged = live.kind === item.kind && live.text === item.text
    const caret = document.activeElement === field && unchanged ? readBlockField(field) : undefined
    const keepTyping = mounted && caret?.start === selection.start && caret.end === selection.end
    const replacement: Block[] = inserted.map(attachment => ({ ...attachment, indent: childDepth(live) || undefined, column: live.column }))
    const next = [...source]
    let continuation: Block | undefined
    if (parts && unchanged) {
      const [before, after] = parts
      if (before) replacement.unshift({ ...live, text: before, colors: shiftTextColors(live.colors, live.text, before) })
      else replacement[0].id = item.id
      if (after || keepTyping) {
        const colors = after === selection.value.slice(selection.end) ? live.colors?.flatMap(range => range.to > selection.end
          ? [{ ...range, from: Math.max(0, range.from - selection.end), to: range.to - selection.end }] : []) : undefined
        continuation = { ...block('text', after), indent: live.indent, column: live.column, color: live.color, colors }
      }
      if (continuation) replacement.push(continuation)
      next.splice(index < 0 ? next.length : index, index < 0 ? 0 : 1, ...replacement)
    } else {
      if (keepTyping) {
        continuation = { ...block(), indent: live.indent, column: live.column }
        replacement.push(continuation)
      }
      // A changed or structured block stays intact while its attachments are saved.
      next.splice(index < 0 ? next.length : index + 1, 0, ...replacement)
    }
    if (!mounted) {
      recordBlocks(history, { blocks: source }, next)
      saveBlocks(next)
      return
    }
    update(next)
    if (continuation && keepTyping) {
      pendingCaret.current = { id: continuation.id, offset: 0 }
      setEditing(continuation.id)
    }
  }

  function rememberPasteMode(event: KeyboardEvent<HTMLDivElement>) {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'v') {
      plainPasteUntil.current = event.shiftKey ? performance.now() + 1500 : 0
    }
  }

  function isPlainPaste() { return performance.now() < plainPasteUntil.current }

  function readPastedBlocks(data: DataTransfer) {
    const plainOnly = isPlainPaste()
    plainPasteUntil.current = 0
    return clipboardBlocks(data, plainOnly, { assets, pages })
  }

  function handleAttachmentPaste(event: ClipboardEvent<HTMLDivElement>) {
    if (isPlainPaste() || event.target instanceof Element && event.target.closest('[data-kind="formula"]')) return
    const field = event.target instanceof Element ? event.target.closest<BlockField>('.inline-block-input, .block-edit textarea') : null
    if (!field) return
    const { files, items } = event.clipboardData
    const attachments = files.length ? [...files] : [...items].flatMap(item => {
      const file = item.kind === 'file' ? item.getAsFile() : null
      return file ? [file] : []
    })
    if (!attachments.length) return
    const id = field.closest<HTMLElement>('[data-editor-block]')?.dataset.editorBlock
    const item = current.current.find(candidate => candidate.id === id) ?? (id === draft.id ? draft : undefined)
    if (!item) return
    event.preventDefault()
    setMenu(undefined)
    void pasteAttachments(attachments, item, field, field instanceof HTMLTextAreaElement ? '' : event.clipboardData.getData('text/html'))
  }

  function exitList(item: Block, start: number, end: number) {
    insertBlocks(item, start, end, [block()], 0)
  }

  function splitMarkdownParagraph(item: Block, start: number, end: number, before: string, after: string) {
    const live = current.current.find(candidate => candidate.id === item.id)
    if (live?.text !== item.text) return
    const text = item.text.slice(0, start) + before + item.text.slice(end)
    const offset = start + before.length
    const id = insertBlocks({ ...item, text, colors: shiftTextColors(item.colors, item.text, text) }, offset, offset, [block('text', after)], 0)
    if (id) pendingCaret.current = { id, offset: 0 }
  }

  function choose(item: Block, kind: BlockChoice, append = false) {
    const command = !append && menu?.id === item.id ? menu.command : undefined
    if (kind === 'reference') {
      setReference({ item, command, append })
      setMenu(undefined)
      setEditing(undefined)
      return
    }
    if (kind === 'image') {
      setImageInsert({ item, command, append })
      setEditing(undefined)
      setMenu(undefined)
      return
    }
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
    if (kind === 'database') {
      const entry = block('database')
      if (text.trim() || item.asset || item.target || item.extra) replaceAndInsert(item, {}, entry)
      else applyChoice({ kind, text: '', target: undefined, databaseView: undefined })
      setEditing(undefined)
      pendingCaret.current = undefined
      return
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
      const source = newMarkdownTable([1, 2, 3].map(index => t('列 {0}', index)))
      if (text.trim() || item.asset || item.target || item.extra) replaceAndInsert(item, {}, block('markdown', source))
      else applyChoice({ kind: 'markdown', text: source })
      pendingCaret.current = undefined
      return
    }
    if (kind === 'page') {
      const id = applyChoice({ kind, text, target: undefined, fileDisplay: undefined })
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
    if (kind === 'file') {
      pendingFile.current = { item, command, append }
      if (requestFiles || pages.some(p => p.fileKind)) { requestFiles?.(); setPickFile(true) }
      else attachment.current?.click()
    } else {
      applyChoice({
        kind, text,
        ...(kind === item.kind && { extra: item.extra, checked: item.checked, calloutIcon: item.calloutIcon, fence: item.fence }),
      })
    }
    setMenu(undefined)
    if (kind === 'divider' || kind === 'file') setEditing(undefined)
  }

  function closeImageInsert() {
    setImageInsert(undefined)
    if (!imageInsert || imageInsert.append) return
    const { item, command } = imageInsert
    if (command || item.kind === 'text' && !item.text) {
      pendingCaret.current = { id: item.id, offset: command?.[1] ?? 0 }
      setEditing(item.id)
    }
  }

  // 确认选择后才拆分正文，一次撤销可以还原整段。
  function insertMedia(pending: MediaInsertion | undefined, media: Block) {
    if (!pending || !editor.current) return
    const { item, command, append } = pending
    if (append) update([...current.current, media])
    else {
      const live = current.current.find(candidate => candidate.id === item.id) ?? (item.id === draft.id ? draft : undefined)
      if (live && command && live.text === item.text) insertBlocks(live, ...command, [media], 0)
      else if (live?.kind === 'image' && media.kind === 'image') {
        change(live.id, { asset: media.asset, text: media.text, imageOriginal: undefined, imageCrop: undefined })
      } else if (live && (live.kind === 'image' || live.kind === 'file' || live.fileDisplay || live.kind === 'text' && !live.text)) {
        insertBlocks(live, 0, live.text.length, [media], 0)
      } else if (live) replaceAndInsert(live, {}, media)
      else update([...current.current, media])
    }
    pendingCaret.current = undefined
    setEditing(undefined)
    setImageInsert(undefined)
  }

  function move(from: string, target: string, side: BlockSide) {
    const next = groupIds.has(from)
      ? moveGroup(current.current, selection.group, target, side, folded.has(target) ? sectionBlocks(current.current, sections, target).at(-1)?.id : undefined)
      : moveDocumentBlock(current.current, sections, folded, from, target, side)
    if (next !== current.current) update(next)
  }

  function neighbours(item: Block) {
    return moveNeighbours(current.current, sections, folded, item)
  }

  async function copyBlocks(items: Block[]) {
    try {
      await writeSectionClipboard(items, { pages, assets })
      report(t('已复制'))
    } catch { report(t('无法复制内容')) }
    setMenu(undefined)
  }

  function removeBlock(id: string) {
    update(normalizeColumns(current.current.filter(item => item.id !== id)))
    setMenu(undefined)
  }

  async function saveImageCrop(item: Block, box?: ImageCrop, file?: File) {
    const original = item.imageOriginal ?? item.asset
    if (!original || box && !file) throw new Error(t('无法裁剪图片'))
    const asset = file ? await addAttachment(file) : original
    const live = current.current.find(candidate => candidate.id === item.id)
    if (!editor.current || live?.kind !== 'image' || live.asset !== item.asset || live.imageOriginal !== item.imageOriginal) {
      throw new Error(t('图片已更改，请重试'))
    }
    change(item.id, { asset, imageOriginal: box ? original : undefined, imageCrop: box })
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

  function setColor(item: Block, color?: TextColor, background = false) {
    const range = menu?.range
    if (range) change(item.id, { colors: paintText(item.colors, ...range, color, background) })
    else change(item.id, background ? { background: color } : { color })
    setMenu(undefined)
  }

  function editLink(item: Block) {
    if (!input.current) return
    const { start, end, value } = readBlockField(input.current)
    setLinkEdit(linkAt(item.id, value, start, end))
  }

  async function copyBlockLink(item: Block) {
    setMenu(undefined)
    if (!pageId) return
    const label = (item.text.trim().split('\n')[0].slice(0, 64) || titleOf(pages.find(page => page.id === pageId)))
      .replace(/[\\[\]_*~\x60<>]/g, '\\$&')
    try {
      await navigator.clipboard.writeText('[' + label + '](motion-page:' + pageId + '#' + item.id + ')')
      report(t('已复制'))
    } catch { report(t('无法复制内容')) }
  }

  function format(item: Block, marker: string) {
    if (documentRange.format(marker)) return
    const field = input.current
    if (!field) return
    const { start, end, value } = readBlockField(field)
    if (marker === 'clear' || marker === '<u>' || marker === '~~' ||
      !(field instanceof HTMLTextAreaElement) && start !== end && (marker === '**' || marker === '*')) {
      if (field instanceof HTMLTextAreaElement) return
      const selection = document.getSelection()
      if (!selection?.rangeCount) return
      if (selection.isCollapsed && marker !== 'clear') {
        document.execCommand(marker === '<u>' ? 'underline' : 'strikeThrough')
        return
      }
      const range = selection.getRangeAt(0)
      const from = range.collapsed ? 0 : visibleOffset(field, range.startContainer, range.startOffset)
      const to = range.collapsed ? Infinity : visibleOffset(field, range.endContainer, range.endOffset)
      const next = formatDocumentRange([{ ...item, text: value }], {
        anchor: { id: item.id, offset: from }, focus: { id: item.id, offset: to },
      }, marker)[0]
      change(item.id, { text: next.text, colors: next.colors, color: next.color, background: next.background })
      requestAnimationFrame(() => {
        if (document.activeElement !== field || range.collapsed && to === Infinity) return
        selection.removeAllRanges()
        selection.addRange(visibleRange(field, from, to))
      })
      return
    }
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

  function mentionPage(item: Block, page: Page, range: [number, number]) {
    const [from, to] = range
    const selection = input.current && readBlockField(input.current)
    setMenu(undefined)
    if (!selection || selection.start !== to || selection.end !== to) return
    const label = titleOf(page).replace(/[\\`*_~\[\]<>]/g, '\\$&').replaceAll('&', '&amp;')
    const tail = item.text.slice(to)
    const space = !tail || !/^[\s,.;:!?，。；：！？]/.test(tail) ? ' ' : ''
    const link = `[@${label}](motion-page:${page.id})${space}`
    pendingCaret.current = { id: item.id, offset: from + link.length }
    change(item.id, { text: item.text.slice(0, from) + link + tail })
  }

  function backspaceAtStart(item: Block, index: number, value: string) {
    const source = current.current
    let previousIndex = index - 1
    while (previousIndex >= 0 && isHidden(source[previousIndex])) previousIndex--
    const previous = source[previousIndex]
    if (!previous) {
      if (value || !['h1', 'h2', 'h3', 'bullet', 'numbered', 'todo', 'quote'].includes(item.kind)) return false
      turnInto(item, { kind: 'text' })
      return true
    }

    const offset = previous.text.length
    const merge = value && previousIndex === index - 1 && sameColumn(previous, item) &&
      (previous.kind === 'text' && item.kind !== 'markdown' || isListKind(previous.kind) && isListKind(item.kind))
    if (merge) {
      let colors = previous.colors
      if (item.color && item.color !== previous.color) colors = paintText(colors, offset, offset + value.length, item.color)
      for (const range of item.colors ?? []) colors = paintText(colors, offset + range.from, offset + range.to, range.color, range.background)
      const next = [...source]
      next[previousIndex] = { ...previous, text: previous.text + value, colors }
      next.splice(index, 1)
      update(normalizeColumns(next))
    } else if (!value && item.id !== draft.id) {
      update(normalizeColumns(source.filter(candidate => candidate.id !== item.id)))
    }
    pendingCaret.current = { id: previous.id, offset, atEnd: !merge }
    setEditing(previous.id)
    setMenu(undefined)
    return true
  }

  function applyShortcut(item: Block, value: string, start: number, trigger: 'space' | 'enter') {
    const [from, to] = item.kind === 'text' ? lineRange(value, start) : [0, value.length]
    const shortcut = markdownShortcut(item.kind, value.slice(from, start), trigger, value.slice(start, to))
    if (!shortcut) return false
    if (from > 0 || to < value.length) {
      const converted = { ...block(), ...shortcut }
      if (shortcut.kind === 'bullet') {
        converted.color = item.color
        converted.colors = item.colors?.flatMap(range => range.to > start && range.from < to
          ? [{ ...range, from: Math.max(0, range.from - start), to: Math.min(to, range.to) - start }] : [])
      }
      const next = shortcut.kind === 'divider' ? [converted, block()] : [converted]
      const id = insertBlocks({ ...item, text: value }, from, to, next, next.length - 1)
      if (id && shortcut.kind === 'bullet') pendingCaret.current = { id, offset: 0 }
    } else if (shortcut.kind === 'divider') replaceAndInsert(item, shortcut, block())
    else turnInto(item, shortcut)
    return true
  }

  function moveAcrossBlocks(event: KeyboardEvent<HTMLDivElement>) {
    const field = event.target
    if (event.defaultPrevented || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey ||
        event.nativeEvent.isComposing || event.keyCode === 229 || composing.current ||
        !(field instanceof HTMLDivElement) || !field.matches('.inline-block-input')) return
    const forward = event.key === 'ArrowDown' || event.key === 'ArrowRight'
    const entry: CaretEntry = { forward }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      if (!blockFieldAtEdge(field, forward)) return
    } else {
      const x = leavingLine(field, forward)
      if (x === undefined) return
      goalX.current ??= x
      entry.x = goalX.current
    }
    const target = adjacentBlock(event.currentTarget, field, forward)
    if (!target) return
    event.preventDefault()
    setMenu(undefined)
    const id = target.dataset.editorBlock
    if (id) {
      pendingCaret.current = { id, offset: 0, entry }
      setEditing(id)
    } else {
      // Imported Markdown paragraphs own their local editor and focus state.
      paragraphEntry.current = entry
      target.focus({ preventScroll: true })
      paragraphEntry.current = undefined
    }
  }

  function adjustList(item: Block, delta: 1 | -1, offset: number) {
    const index = current.current.findIndex(block => block.id === item.id)
    const next = shiftList(current.current, index, index, delta)
    if (next === current.current) return
    pendingCaret.current = { id: item.id, offset }
    update(next)
    setMenu(undefined)
  }

  function handleKey(event: KeyboardEvent<BlockField>, item: Block, index: number) {
    if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return
    if (!menu && event.key.startsWith('Arrow')) return
    const field = event.currentTarget
    const { start, end, value } = readBlockField(field)
    const unmodified = !event.metaKey && !event.ctrlKey && !event.altKey
    const plainKey = unmodified && !event.shiftKey
    const atEnd = start === value.length && end === value.length
    if (item.kind === 'formula') {
      if (plainKey && event.key === 'Enter') {
        event.preventDefault()
        replaceAndInsert(item, { text: value }, block())
      } else if (plainKey && event.key === 'Backspace' && !value) {
        event.preventDefault()
        turnInto(item, { kind: 'text', text: '' })
      } else if (event.key === 'Escape') field.blur()
      return
    }
    if ((isListKind(item.kind) || item.indent && item.kind === 'text') && unmodified && !menu) {
      if (event.key === 'Tab' || item.indent && !event.shiftKey &&
          (event.key === 'Backspace' && start === 0 && end === 0 || event.key === 'Enter' && !value.trim())) {
        event.preventDefault()
        adjustList(item, event.key === 'Tab' && !event.shiftKey ? 1 : -1, start)
        return
      }
    }
    const matching = menu?.id === item.id && menu.mode === 'type' && !event.shiftKey &&
      ['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key) ? matchChoices(menu.query) : []
    const mentioned = plainKey && menu?.mode === 'mention' && menu.id === item.id && start === end && start === menu.range?.[1] &&
      ['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key) ? matchPages(pages, menu.query) : []
    if (menu?.mode === 'mention' && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) setMenu(undefined)
    if (plainKey && event.key === 'Enter' && start === end &&
      (item.kind !== 'text' || !atEnd || value.includes('\n'))) {
      const fence = codeFenceAt(value, start)
      if (fence) {
        event.preventDefault()
        insertBlocks({ ...item, text: value }, fence.start, fence.end, [{ ...block('code'), extra: fence.language, fence: fence.fence }], 0)
        return
      }
    }
    const space = event.key === ' ' || event.key === '\u3000'
    if (plainKey && start === end && (space || event.key === 'Enter') &&
        applyShortcut(item, value, start, space ? 'space' : 'enter')) {
      event.preventDefault()
      return
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' &&
      (start !== end || linkAt(item.id, value, start, end).href)) {
      event.preventDefault()
      editLink(item)
      return
    }
    if ((event.metaKey || event.ctrlKey) && ['b', 'i', 'u'].includes(event.key.toLowerCase())) {
      event.preventDefault()
      format(item, event.key.toLowerCase() === 'b' ? '**' : event.key.toLowerCase() === 'u' ? '<u>' : '*')
    } else if (event.key === 'Escape') {
      if (menu) setMenu(undefined)
      else event.currentTarget.blur()
    } else if (mentioned.length && menu?.range) {
      event.preventDefault()
      const position = menu.selected ?? 0
      if (event.key === 'Enter') mentionPage(item, mentioned[position], menu.range)
      else setMenu({ ...menu, selected: (position + (event.key === 'ArrowDown' ? 1 : -1) + mentioned.length) % mentioned.length })
    } else if (menu && matching.length) {
      event.preventDefault()
      const position = menu.selected ?? 0
      if (event.key === 'Enter') choose(item, matching[position].kind)
      else setMenu({ ...menu, selected: (position + (event.key === 'ArrowDown' ? 1 : -1) + matching.length) % matching.length })
    } else if (unmodified && event.key === 'Enter') {
      if (event.shiftKey && field instanceof HTMLTextAreaElement) return
      event.preventDefault()
      const [before, after] = splitBlockField(field)
      if (event.shiftKey) {
        pendingCaret.current = { id: item.id, offset: before.length + 1 }
        change(item.id, { text: before + '\n' + after })
        setMenu(undefined)
        return
      }
      if (folded.has(item.id)) toggleFold(item.id)
      if (isListKind(item.kind) && !value.trim()) {
        turnInto(item, { kind: 'text', text: '' })
        return
      }
      const next = block(isListKind(item.kind) || (item.kind === 'markdown' && after) ? item.kind : 'text', after)
      const listNumber = sections.numbers.get(item.id)
      if (isListKind(next.kind)) next.indent = item.indent
      if (listNumber !== undefined) next.extra = String(listNumber + 1)
      if (next.kind === item.kind) next.color = item.color
      if (after === value.slice(end)) next.colors = item.colors?.flatMap(range => range.to > end
        ? [{ ...range, from: Math.max(0, range.from - end), to: range.to - end }] : [])
      replaceAndInsert(item, { text: before, colors: shiftTextColors(item.colors, item.text, before) }, next)
    } else if (plainKey && event.key === 'Delete' && atEnd && !folded.has(item.id)) {
      const next = current.current[index + 1]
      if (next && !isHidden(next) && sameColumn(item, next) &&
          (item.kind === 'text' && next.kind === 'text' || isListKind(item.kind) && isListKind(next.kind))) {
        event.preventDefault()
        backspaceAtStart(next, index + 1, next.text)
      }
    } else if (plainKey && event.key === 'Backspace' && blockFieldAtEdge(field, false) && backspaceAtStart(item, index, value)) {
      event.preventDefault()
    }
  }

  function render(item: Block, content: ReactNode, selected: boolean, focusEnd: boolean, rowPages: Page[] | undefined, rowAssets: Record<string, Asset>, listNumber?: number) {
    if (item.disclosure && item.kind === 'markdown') {
      return <Disclosure title={item.text.split('\n')[0]} editing={selected} finish={() => setEditing(undefined)}>{content}</Disclosure>
    }
    if (item.bookmark && !selected && bookmarkLink(item.text)) {
      return <BookmarkCard text={item.text} description={item.bookmark.description} edit={() => setEditing(item.id)} />
    }
    switch (item.kind) {
      case 'h1':
      case 'h2':
      case 'h3': return <div className="block-heading" role="heading" aria-level={headingLevel(item.kind)}>{content}</div>
      case 'todo': return <ul className="document-list contains-task-list"><li className={`task-list-item ${item.checked ? 'checked' : ''}`}>
        <input aria-label={t('切换待办完成状态')} type="checkbox" checked={!!item.checked} onChange={event => {
          const checked = event.target.checked
          const advance = checked && item.task?.repeat && pageId ? advanceTask(pageId, item) : undefined
          if (advance) {
            update(current.current.map(b => b.id === item.id ? advance.next : b), undefined, advance.record)
          } else {
            change(item.id, {
              checked,
              ...(item.task && { task: { ...item.task, repeat: undefined, completedAt: checked ? new Date().toISOString() : undefined } }),
            })
          }
        }} />
        <div className="list-item-content">{content}</div>
        {openTask && <button type="button" className="doc-task" data-linked={item.task ? true : undefined}
          title={item.task ? t('待办') : t('加入待办')} onMouseDown={e => e.preventDefault()}
          aria-haspopup={item.task ? 'menu' : undefined}
          aria-expanded={item.task ? menu?.mode === 'task' && menu.id === item.id : undefined}
          onClick={e => {
            e.stopPropagation()
            if (!item.task) change(item.id, { task: { completedAt: item.checked ? new Date().toISOString() : undefined } })
            else if (menu?.mode === 'task' && menu.id === item.id) setMenu(undefined)
            else setMenu({ id: item.id, mode: 'task', query: '', anchor: e.currentTarget, animated: true })
          }}>
          {item.task?.repeat ? <Repeat2 size={13}/> : item.task ? <CheckSquare size={13}/> : <Plus size={13}/>}
          {item.task ? item.task.due || t('待办') : t('加入待办')}
          {item.task && <ChevronDown size={12} />}
        </button>}
      </li></ul>
      case 'bullet': return <ul className="document-list"><li>{content}</li></ul>
      case 'numbered': return <ol className="document-list" start={listNumber ?? listStart(item)}><li>{content}</li></ol>
      case 'quote': return <blockquote className="quote-block">{content}</blockquote>
      case 'callout': return <div className="callout"><button type="button" className="callout-icon" title={t('更换提示框图标')}
        aria-label={t('更换提示框图标')} onMouseDown={event => event.preventDefault()}
        onClick={() => { setMenu(undefined); setEditing(undefined); setIconTarget(item) }}>
        {isPageIcon(item.calloutIcon) ? <PageGlyph icon={item.calloutIcon} size={18} /> : <Info size={18} />}
      </button>{content}</div>
      case 'code': return <Suspense fallback={<pre className="code-block code-loading">
        {item.codeCollapsed ? item.codeTitle || t('代码块') : item.text || t('输入代码')}
      </pre>}>
        <CodeBlock source={item.text} language={item.extra} focus={selected} focusEnd={focusEnd} report={report}
          display={item} changeDisplay={patch => change(item.id, patch, 'codeTitle' in patch && item.id + ':codeTitle')}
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
      case 'board': return <BoardBlock board={item.board} active={selected && !focusEnd} change={board => change(item.id, { board })}
        assets={rowAssets} addImage={addAttachment} report={report}
        deactivate={() => setEditing(currentId => currentId === item.id ? undefined : currentId)} />
      case 'page': {
        const target = rowPages?.find(other => other.id === item.target)
        if (target?.fileKind === 'file') {
          const id = target.blocks[0]?.asset
          if (id && Object.hasOwn(rowAssets, id)) return <DocumentFile relink={() => choose(item,'file')} file={{ id, name: target.title, asset: rowAssets[id] }}
            display={item.fileDisplay} change={fileDisplay => change(item.id, { fileDisplay })}
            toggleFixed={() => change(item.id, { kind:'file', asset:id, text:target.title, fileDisplay:item.fileDisplay })}
            open={event => openPage(target.id, event)} report={report} />
        }
        if (!target && item.fileDisplay) return <button className="file-link" onClick={() => choose(item,'file')}>
          <Paperclip size={15} />{item.text} · {t('重新关联文件')}</button>
        return <button className="page-link-block" onClick={event => item.target ? openPage(item.target, event) : setMenu({ id: item.id, mode: 'link', query: '', anchor: event.currentTarget })}>
          <span className="page-link-icon"><PageGlyph icon={target?.icon ?? 'file'} size={16} /></span><span>{target ? titleOf(target) : item.target ? t('打开页面') : t('选择页面')}</span><ArrowUpRight size={15} />
        </button>
      }
      case 'reference': return <BlockReference item={item} pages={rowPages ?? []} open={openPage} />
      case 'database': return renderDatabase?.(item, value => change(item.id, value))
      case 'image':
      case 'file': {
        const kind = item.kind
        if (kind === 'file' && item.asset && Object.hasOwn(rowAssets, item.asset)) {
          const asset = rowAssets[item.asset]
          const original = rowPages?.find(p => p.id === item.target && p.fileKind === 'file')
          return <DocumentFile relink={() => choose(item,'file')} toggleFixed={original ? () => change(item.id, { kind:'page', text: original.title, asset:undefined, fileDisplay:item.fileDisplay ?? 'card' }) : undefined}
            fixed file={{ id: item.asset, name: item.text || asset.name, asset }}
            display={item.fileDisplay} change={fileDisplay => change(item.id, { fileDisplay })} report={report} />
        }
        return item.asset ? <Attachment id={item.asset} text={item.text} assets={rowAssets} image={kind === 'image'}
          imageLayout={kind === 'image' ? {
            imageWidth: item.imageWidth, imageCaption: item.imageCaption, imageAlign: item.imageAlign,
            imageOriginal: item.imageOriginal, imageCrop: item.imageCrop, change: patch => change(item.id, patch),
            crop: (box, file) => saveImageCrop(item, box, file),
            dragEvents: drag.handlers(item.id, () => { setMenu(undefined); setPreviewId(item.id) }),
          } : undefined} />
          : <button className="soft-button" onClick={() => choose(item, kind)}>{t('选择文件')}</button>
      }
      default: return content
    }
  }

  function renderRow({ item, index, grouped, selected, retained, foldable, folded, hidden, listNumber, entry, focusEnd, visibleMenu, dropSide, dragging, definitions, assets, pages, taskPages, t }: RowPresentation) {
      const table = readSheetTable(item)
      const linkedFile = item.kind === 'page' && (item.fileDisplay || pages?.some(p => p.id === item.target && p.fileKind === 'file'))
      const kind = table ? 'table' : linkedFile ? 'file' : item.kind === 'toggle' ? 'h3' : item.kind
      const choice = choiceByKind.get(kind)
      const KindIcon = choice?.icon ?? AlignLeft
    const divider = kind === 'divider'
    const emptyLine = kind === 'text' && item.text === ''
      const editable = !['reference', 'divider', 'page', 'image', 'file', 'code', 'board', 'database'].includes(item.kind)
      const active = !table && selected && editable
      const keepInput = editable && !table && (entry || active || (retained && item.kind !== 'markdown' && item.kind !== 'formula'))
      const hint = t('开始输入，或用 / 插入内容、@ 提及页面或文件')
      const listId = `block-types-${item.id}`
      const dropClass = dropSide ? `drop-${dropSide}` : ''
      const textEvents = {
        onKeyDown: (event: KeyboardEvent<BlockField>) => handleKey(event, item, index),
        onPaste: (event: ClipboardEvent<BlockField>) => {
          if (event.defaultPrevented || event.currentTarget instanceof HTMLTextAreaElement) return
          const items = readPastedBlocks(event.clipboardData)
          if (!items.length) return
          event.preventDefault()
          const { value, start, end } = readBlockField(event.currentTarget)
          if (items.length === 1 && items[0].kind === 'text') {
            const inserted = items[0].text
            pendingCaret.current = { id: item.id, offset: start + inserted.length }
            change(item.id, { text: value.slice(0, start) + inserted + value.slice(end) })
            setMenu(undefined)
            return
          }
          if (items.at(-1)?.kind === 'divider') items.push(block())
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
          setMenu(currentMenu => currentMenu?.id === item.id && (currentMenu.mode === 'type' || currentMenu.mode === 'mention') ? undefined : currentMenu)
        },
      }
      const changeText = (text: string, anchor: BlockField | null) => {
        const selection = anchor ? readBlockField(anchor) : undefined
        // IMEs may commit the marker and space together, without a space keydown.
        if (item.kind === 'text' && selection && selection.start === selection.end && selection.start >= 2 &&
            /[-*+][ \u00a0\u3000]/.test(text.slice(selection.start - 2, selection.start))) {
          const caret = selection.start - 1
          const inserted = text.length - item.text.length
          const tail = text.slice(selection.start)
          if ((inserted === 1 || inserted === 2) && text.slice(0, selection.start - inserted) + tail === item.text &&
              applyShortcut(item, text.slice(0, caret) + tail, caret, 'space')) return
        }
        change(item.id, { text }, true)
        const [from, to] = selection && item.kind === 'text' ? lineRange(text, selection.start) : [0, text.length]
        const line = text.slice(from, to)
        if (line.startsWith('/') && !line.includes('\n')) {
          setMenu({ id: item.id, query: line.slice(1).trim(), mode: 'type', anchor: anchor ?? undefined, command: [from, to] })
          return
        }
        const mention = selection && selection.start === selection.end && item.kind !== 'markdown' ? mentionAt(text, selection.start) : undefined
        if (mention && selection) requestFiles?.()
        if (mention && selection) setMenu({ id: item.id, query: mention.query, mode: 'mention', anchor: anchor ?? undefined,
          range: [mention.start, selection.end], animated: !visibleMenu })
        else if (visibleMenu?.mode === 'type' || visibleMenu?.mode === 'mention') setMenu(undefined)
      }
      const mentions = visibleMenu?.mode === 'mention' ? matchPages(pages, visibleMenu.query) : []
      const addMenuOpen = emptyLine && visibleMenu?.mode === 'type' && !visibleMenu.command
      const suggestions = visibleMenu?.mode === 'type'
        ? (addMenuOpen ? groupedChoices : matchChoices(visibleMenu.query)).map(({ kind, label, icon: Icon, group }) => ({
          id: kind, label: t(label), icon: <Icon size={16} />, group,
        }))
        : mentions.map(page => ({
          id: page.id, label: titleOf(page), icon: <PageGlyph icon={page.icon} />,
          detail: page.fileKind ? [spaceNames?.get(page.id) ?? t('文件'), pages?.find(p => p.id === page.parentId)?.title].filter(Boolean).join(' / ') : undefined,
        }))
      const controls = visibleMenu?.mode === 'type' || visibleMenu?.mode === 'mention' ? listId : undefined
      const activeDescendant = controls && suggestions.length ? `${listId}-${visibleMenu?.selected ?? 0}` : undefined
      const foldLabel = t(folded ? '展开标题内容' : '收起标题内容')
      const adjacent = visibleMenu?.mode === 'options' ? neighbours(item) : undefined
      return <div id={`block-${item.id}`} data-editor-block={item.id} data-kind={kind} data-block-color={item.color} data-block-background={item.background}
        data-caret-target={editable && !table && item.kind !== 'markdown' && item.kind !== 'formula' ? '' : undefined}
        data-blank-text={emptyLine || undefined} data-editor-entry={entry || undefined} data-editor-draft={item.id === draft.id || undefined}
        tabIndex={divider ? 0 : editable ? undefined : -1}
        role={divider ? 'group' : undefined} aria-label={divider ? t('分割线') : undefined}
        aria-keyshortcuts={divider ? 'Delete Backspace' : undefined}
        onClick={divider ? event => {
          if (event.target !== event.currentTarget && !(event.target instanceof HTMLHRElement)) return
          event.currentTarget.focus({ preventScroll: true })
          setMenu(undefined)
        } : undefined}
        onKeyDown={divider ? event => {
          if (event.target !== event.currentTarget || event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229 ||
            event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || !['Delete', 'Backspace'].includes(event.key)) return
          event.preventDefault()
          removeBlock(item.id)
        } : undefined}
        data-group-selected={grouped || undefined} data-list-depth={item.indent} style={item.indent ? { marginInlineStart: 'min(' + item.indent * 1.8 + 'em, ' + item.indent * 6 + '%)' } : undefined}
        hidden={hidden} data-folded={folded || undefined} data-menu-open={visibleMenu ? '' : undefined}
        className={`editor-row ${active ? 'is-editing' : ''} ${dropClass} ${dragging ? 'block-dragging' : ''}`}>
        {!sheet && (emptyLine ? <div className="block-handles">
          <button type="button" className="icon-button block-add-handle" title={t('添加块')} aria-label={t('添加块')}
            aria-haspopup="listbox" aria-expanded={addMenuOpen} aria-controls={addMenuOpen ? listId : undefined}
            onMouseDown={event => event.preventDefault()} onClick={event => {
              event.currentTarget.focus({ preventScroll: true })
              setMenu(addMenuOpen ? undefined : { id: item.id, mode: 'type', query: '', anchor: event.currentTarget, animated: event.detail > 0 })
            }}><Plus size={16} aria-hidden="true" /></button>
        </div> : !entry && <div className="block-handles">
          <button type="button" className="block-type-handle grab" title={t(choice?.label ?? '正文')}
            aria-label={t('{0}，块菜单', t(choice?.label ?? '正文'))} aria-expanded={!!visibleMenu}
            {...drag.handlers(item.id, event => {
              if (event.shiftKey || event.metaKey || event.ctrlKey) {
                selection.pick(item.id, event.shiftKey, event.metaKey || event.ctrlKey)
                return
              }
              selection.clear()
              setMenu(visibleMenu ? undefined : {
                id: item.id, query: '', mode: 'options', animated: event.detail > 0, anchor: event.currentTarget,
              })
            })} onMouseDown={event => event.preventDefault()}>
            <KindIcon className="block-kind-icon" size={16} aria-hidden="true"/><GripVertical className="block-grip" size={12} aria-hidden="true" />
          </button>
          {foldable && <button type="button" className="section-fold" title={foldLabel} aria-label={foldLabel} aria-expanded={!folded}
            onClick={() => { setMenu(undefined); toggleFold(item.id) }}>
            {folded ? <ChevronRight size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
          </button>}
        </div>)}
        {table ? <TableBlock table={table} focus={selected} focusEnd={focusEnd} sheet={sheet}
          undo={sheet && history.past.length ? () => undoOrRedo(false) : undefined}
          redo={sheet && history.future.length ? () => undoOrRedo(true) : undefined}
          change={(grid, cell) => change(item.id, sheet || item.sheetData ? withSheetTable(item, grid)
            : { text: writeMarkdownTable(grid) }, cell ? `${item.id}:${cell}` : false)} />
          : render(item, editable ? <>
          {keepInput && <div className="block-edit" hidden={!active && !entry}>
          {!entry && item.kind !== 'formula' && <div className="format-bar">
            {isListKind(item.kind) && ([-1, 1] as const).map(delta => {
              const Icon = delta === 1 ? IndentIncrease : IndentDecrease
              return <button key={delta} className="icon-button" title={delta === 1 ? t('增加缩进') : t('减少缩进')}
                onMouseDown={event => event.preventDefault()} onClick={() => adjustList(item, delta, input.current ? readBlockField(input.current).start : 0)}><Icon size={14} /></button>
            })}
            <button className="icon-button" title={t('行内公式')} onMouseDown={event => event.preventDefault()} onClick={() => format(item, '$')}><Sigma size={14} /></button>
            <button className="icon-button" title={t('粗体')} onMouseDown={event => event.preventDefault()} onClick={() => format(item, '**')}><Bold size={13} /></button>
            <button className="icon-button" title={t('斜体')} onMouseDown={event => event.preventDefault()} onClick={() => format(item, '*')}><Italic size={13} /></button>
            <button className="icon-button" title={t('行内代码')} onMouseDown={event => event.preventDefault()} onClick={() => format(item, '`')}><Code2 size={13} /></button>
            {item.kind !== 'markdown' && extraFormats.map(({ Icon, marker, label }) =>
              <button key={marker} className="icon-button" title={t(label)} onMouseDown={event => event.preventDefault()}
                onClick={() => format(item, marker)}><Icon size={14} /></button>)}
            <button className="icon-button" title={t('编辑链接')} onMouseDown={event => event.preventDefault()} onClick={() => editLink(item)}><Link size={14} /></button>
            <button className="icon-button" title={t('文字颜色')} aria-expanded={visibleMenu?.mode === 'color'} onMouseDown={event => event.preventDefault()}
              onClick={event => showColors(item, true, event.currentTarget)}><Palette size={14} /></button>
          </div>}
          {item.kind === 'formula' ? <>
            <textarea ref={field => { input.current = field }} rows={1} spellCheck={false} aria-label={t('公式')}
              placeholder={t('输入 LaTeX 公式')} value={item.text} {...textEvents}
              onChange={event => change(item.id, { text: event.target.value }, true)} />
            {item.text && <Formula tex={item.text} display />}
          </> : item.kind === 'markdown' ? <>
            <textarea ref={field => { input.current = field }} value={item.text} aria-label={t('编辑块')} placeholder={t('输入 / 选择块类型')} rows={1}
              aria-controls={controls} aria-activedescendant={activeDescendant} {...textEvents}
              onChange={event => changeText(event.target.value, event.currentTarget)} />
            {visibleMenu?.mode !== 'type' && <InlinePreview text={item.text} colors={item.colors} />}
          </> : <InlineBlockInput pages={pages} field={active ? input : undefined} source={item.text} colors={item.colors} label={t('编辑块')}
            placeholder={item.kind === 'text' ? hint : t('输入正文')} onFocus={() => { if (entry) setEditing(item.id) }}
            controls={controls} activeDescendant={activeDescendant} {...textEvents} change={text => changeText(text, input.current)} />}
          {active && item.kind !== 'formula' && item.kind !== 'markdown' && item.text.includes('$') && <InlinePreview text={item.text} />}
        </div>}
        <div className={item.kind === 'markdown' ? 'block-content' : 'block-content block-content-lines'} tabIndex={0} hidden={active || entry}
          aria-label={editable ? t('编辑内容块') : undefined}
          onClick={event => {
            if ((event.target as Element).closest('a,button,input,.embedded-code,.markdown-paragraph-edit,.table-block') || !window.getSelection()?.isCollapsed) return
            if (item.kind === 'formula') pendingCaret.current = { id: item.id, offset: item.text.length }
            else if (event.detail) pendingCaret.current = { id: item.id, offset: sourceCaret(event.currentTarget, item.text, event.clientX, event.clientY) }
            setEditing(item.id)
          }}
          onKeyDown={event => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); setEditing(item.id) } }}>
          {item.kind === 'formula' ? <Formula tex={item.text} display /> : item.text ? <RenderedMarkdownBlock pages={pages} item={item} definitions={definitions} assets={assets} actions={markdownActions} />
            : item.kind !== 'text' && <span className="block-placeholder">{t('输入正文')}</span>}
        </div></> : null, selected, focusEnd, pages, assets, listNumber)}
        {visibleMenu?.anchor && (visibleMenu.mode !== 'task' || item.task) && <BlockPopover anchor={visibleMenu.anchor} atCaret={!!visibleMenu.command || visibleMenu.mode === 'mention'} animated={visibleMenu.animated}
          insertMenu={addMenuOpen} alignEnd={visibleMenu.mode === 'task'}
          focusFirst={visibleMenu.mode === 'options' && !visibleMenu.animated} panel={popover}>
          {visibleMenu.mode === 'task' && item.task && openTask && <DocumentTaskMenu origin={visibleMenu.anchor}
            pages={taskPages ?? []} listId={item.task.listId} close={() => setMenu(undefined)}
            view={() => openTask(item.id)} move={listId => change(item.id, { task: { ...item.task, listId } })}
            remove={() => change(item.id, { task: undefined })} />}
          {controls && <SuggestionMenu id={listId} query={visibleMenu.query} selected={visibleMenu.selected ?? 0} matching={suggestions} grouped={addMenuOpen}
            label={t(visibleMenu.mode === 'mention' ? '提及页面或文件' : '块类型')}
            empty={t(visibleMenu.mode === 'mention' ? '没有匹配的页面或文件' : '没有匹配的块')}
            focus={addMenuOpen || !active || (visibleMenu.anchor !== input.current && !!popover.current?.contains(document.activeElement))}
            select={selection => setMenu({ ...visibleMenu, selected: selection })}
            pick={id => {
              const page = mentions.find(candidate => candidate.id === id)
              if (page && visibleMenu.range) mentionPage(item, page, visibleMenu.range)
              else if (visibleMenu.mode === 'type') choose(item, id as BlockChoice)
            }} close={() => setMenu(undefined)} />}
          {visibleMenu.mode === 'options' && <>
            {item.kind !== 'board' && item.kind !== 'database' && <button onMouseDown={event => event.preventDefault()}
              onClick={event => setMenu({ ...visibleMenu, query: '', mode: 'type', animated: event.detail > 0 })}><AlignLeft size={15} />{t('更改块类型')}</button>}
            <button onClick={() => add(item.id)}><Plus size={15} />{t('在下方添加块')}</button>
            {foldable && <button onClick={() => { toggleFold(item.id); setMenu(undefined) }}>
              {folded ? <ChevronRight size={15} /> : <ChevronDown size={15} />}{foldLabel}</button>}
            {isListKind(item.kind) && childDepth(item) <= maxListDepth && <button onClick={() => add(item.id, true)}><IndentIncrease size={15} />{t('添加子块')}</button>}
            {canNest(item) && index > 0 && sameColumn(item, current.current[index - 1]) && childDepth(current.current[index - 1]) > (item.indent ?? 0) && (item.indent ?? 0) < maxListDepth &&
              <button onClick={() => adjustList(item, 1, 0)}><IndentIncrease size={15} />{t('增加缩进')}</button>}
            {!!item.indent && <button onClick={() => adjustList(item, -1, 0)}><IndentDecrease size={15} />{t('减少缩进')}</button>}
            <button onClick={() => selection.pick(item.id)}><CheckSquare size={15} />{t('选择多个块')}</button>
            {pageId && <button onClick={() => void copyBlockLink(item)}><Link2 size={15} />{t('复制段落链接')}</button>}
            {headingLevel(item.kind) && <button onClick={() => void copyBlocks(sectionBlocks(current.current, sections, item.id))}><Copy size={15} />{t('复制整节')}</button>}
            {editable && <button onClick={() => showColors(item)}><Palette size={15} />{t('文字颜色')}</button>}
            {editable && !table && (kind === 'markdown' || kind === 'text') && <>
              {item.text.includes('\n') && <button onClick={() => {
                change(item.id, { kind: 'markdown', disclosure: !item.disclosure, bookmark: undefined })
                setMenu(undefined)
              }}><ChevronRight size={15} />{item.disclosure ? t('取消折叠组') : t('首行作为折叠标题')}</button>}
              {(item.bookmark || bookmarkLink(item.text)) && <button onClick={() => {
                change(item.id, { bookmark: item.bookmark ? undefined : { description: '' } })
                setMenu(undefined)
              }}><Link size={15} />{item.bookmark ? t('显示为链接') : t('显示为书签')}</button>}
            </>}
            {item.column && !current.current.some(other => other.column?.group === item.column?.group && lane(other.column) === 3) &&
              <button onClick={() => splitColumn(item)}><Columns2 size={15} />{t('向右增加分栏')}</button>}
            {item.column ? <button onClick={() => { update(removeFromColumns(current.current, item.id)); setMenu(undefined) }}><Columns2 size={15} />{t('移出分栏')}</button>
              : <button onClick={() => splitColumn(item)}><Columns2 size={15} />{t('并排分栏')}</button>}
            <button disabled={!adjacent?.up} onClick={() => { if (adjacent?.up) move(item.id, adjacent.up.id, 'before'); setMenu(undefined) }}><ArrowUp size={15} />{t(folded ? '上移整节' : '上移')}</button>
            <button disabled={!adjacent?.down} onClick={() => { if (adjacent?.down) move(item.id, adjacent.down.id, 'after'); setMenu(undefined) }}><ArrowDown size={15} />{t(folded ? '下移整节' : '下移')}</button>
            <button className="danger" onClick={() => removeBlock(item.id)}><Trash2 size={15} />{t('删除块')}</button>
          </>}
          {visibleMenu.mode === 'color' && <div className="color-palette" role="group" aria-label={visibleMenu.range ? t('选中文字颜色') : t('整块文字颜色')}>
            <button onMouseDown={event => event.preventDefault()} onClick={() => setColor(item)} aria-pressed={!visibleMenu.range && !item.color}>
              <span className="color-chip">A</span>{t('默认')}</button>
            {textColors.map(([color, name]) => <button key={color} onMouseDown={event => event.preventDefault()}
              aria-pressed={visibleMenu.range ? item.colors?.some(range => range.color === color && range.from <= visibleMenu.range![0] && range.to >= visibleMenu.range![1]) ?? false : item.color === color}
              onClick={() => setColor(item, color)}><span className="color-chip" data-text-color={color}>A</span>{t(name)}</button>)}
            <div className="highlight-swatches" role="group" aria-label={t('背景高亮')}>
              <button title={t('清除高亮')} onMouseDown={event => event.preventDefault()} onClick={() => setColor(item, undefined, true)}><Eraser size={14} /></button>
              {textColors.map(([color, name]) => <button key={color} title={t('背景高亮') + ' · ' + t(name)} data-text-color={color}
                onMouseDown={event => event.preventDefault()} onClick={() => setColor(item, color, true)}><Highlighter size={14} /></button>)}
            </div>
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
  const rows = !sheet && entryId === draft.id ? [...sections.rows, { key: draft.id, group: undefined, columns: [[draft]] }] : sections.rows
  const isHidden = (item: Block) => sections.owners.get(item.id)?.some(id => folded.has(id)) ?? false
  const gallery: GalleryImage[] = previewId ? sections.rows.flatMap(row => row.columns.flat()).flatMap(item => {
    if (item.kind !== 'image' || !item.asset || isHidden(item) || !Object.hasOwn(assets, item.asset)) return []
    const asset = { ...assets[item.asset], id: item.asset }
    const original = item.imageOriginal && Object.hasOwn(assets, item.imageOriginal)
      ? { ...assets[item.imageOriginal], id: item.imageOriginal } : undefined
    return [{ id: item.id, asset, original, alt: item.text || asset.name, caption: item.imageCaption }]
  }) : []
  const previewIndex = gallery.findIndex(entry => entry.id === previewId)
  const rowElement = (item: Block) => {
    const index = positions.get(item.id) ?? blocks.length
    const visibleMenu = menu?.id === item.id ? menu : undefined
    return <EditorRow key={item.id} item={item} index={index}
      grouped={groupIds.has(item.id)} selected={editing === item.id} retained={retainedBlock.current === item.id} visibleMenu={visibleMenu}
      taskPages={visibleMenu?.mode === 'task' ? taskPages : undefined}
      entry={entryId === item.id} focusEnd={pendingCaret.current?.id === item.id && pendingCaret.current.atEnd === true}
      foldable={sections.foldable.has(item.id)} folded={folded.has(item.id)} hidden={isHidden(item)} listNumber={sections.numbers.get(item.id)}
      dropSide={(drag.target?.indicator ?? drag.target?.id) === item.id ? drag.target?.side : undefined} dragging={drag.dragging === item.id || !!drag.dragging && groupIds.has(drag.dragging) && groupIds.has(item.id)}
      assets={assets} definitions={definitions} pages={item.kind === 'file' || item.text.includes('motion-page:') || item.kind === 'reference' || item.kind === 'page' || item.kind === 'database' || visibleMenu?.mode === 'link' || visibleMenu?.mode === 'mention' ? pages : undefined}
      render={latestRow} t={t} />
  }
  return <div ref={editor} className="editor" onMouseDown={handleGap} onClick={handleGap} onDoubleClick={handleGap} data-single-grid={sheet && blocks.length === 1 || undefined}
    data-empty-document={emptyDocument || undefined} aria-label={t('页面内容')} onPointerDownCapture={() => { goalX.current = undefined }}
    onKeyDownCapture={event => {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') goalX.current = undefined
      rememberPasteMode(event)
    }} onPasteCapture={handleAttachmentPaste} onKeyDown={event => {
    if (event.key.startsWith('Arrow')) moveAcrossBlocks(event)
    if (event.key === 'Escape' && menu) {
      if (popover.current?.contains(event.target as Node)) menu.anchor?.focus({ preventScroll: true })
      setMenu(undefined)
    }
  }} onBlur={event => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget) && !popover.current?.contains(event.relatedTarget)) setMenu(undefined)
  }}>
    <FileMentionDetails spaceName={spaceName} spaceNames={spaceNames} editor={editor} pages={pages} assets={assets} openPage={openPage} />
    {selection.group.length > 0 && createPortal(<div className="group-actions" role="toolbar" aria-label={t('选择多个块')}>
      <span>{t('已选 {0} 个块', selection.group.length)}</span>
      <button onClick={() => void copyBlocks(selection.group)}><Copy size={14} />{t('复制')}</button>
      <button className="danger" onClick={selection.remove}><Trash2 size={14} />{t('删除')}</button>
      <button onClick={selection.clear}>{t('取消')}</button>
    </div>, document.body)}
    {!sheet && <textarea ref={documentRange.proxy} className="document-range-input" tabIndex={-1} aria-label={t('编辑块')} />}
    {!sheet && <div ref={documentRange.toolbar} role="toolbar" aria-label={t('文字格式')} hidden
      className="document-range-toolbar" onPointerDown={event => event.preventDefault()}>
      {formatActions.map(({ Icon, marker, label }) => <button key={label} className="icon-button" title={t(label)}
        onClick={() => documentRange.format(marker)}><Icon size={15} /></button>)}
      {(['bullet', 'numbered', 'todo'] as const).map(kind => {
        const { icon: Icon, label } = choiceByKind.get(kind)!
        return <button className="icon-button" key={kind} title={t(label)} onClick={() => documentRange.list(kind)}><Icon size={15} /></button>
      })}
      {extraFormats.map(({ Icon, marker, label }) => <button key={marker} className="icon-button" title={t(label)}
        onClick={() => documentRange.format(marker)}><Icon size={15} /></button>)}
      <button className="icon-button" title={t('背景高亮')} onClick={() => documentRange.color('orange', true)}><Highlighter size={15} /></button>
      <button className="icon-button range-indent" title={t('减少缩进')} onClick={() => documentRange.indent(-1)}><IndentDecrease size={15} /></button>
      <button className="icon-button range-indent" title={t('增加缩进')} onClick={() => documentRange.indent(1)}><IndentIncrease size={15} /></button>
      <button className="icon-button" title={t('默认颜色')} onClick={() => documentRange.color()}>A</button>
      {textColors.map(([color, name]) => <button key={color} className="icon-button range-color" title={t(name)}
        data-text-color={color} onClick={() => documentRange.color(color)}><span /></button>)}
    </div>}
    {!sheet && (compact || isMobile) && <div className="editor-touch-toolbar" role="toolbar" aria-label={t('编辑工具')}>
      <button type="button" disabled={!history.past.length} onPointerDown={event => event.preventDefault()} onClick={() => undoOrRedo(false)}><Undo2 size={17} />{t('撤销')}</button>
      <button type="button" disabled={!history.future.length} onPointerDown={event => event.preventDefault()} onClick={() => undoOrRedo(true)}><Redo2 size={17} />{t('重做')}</button>
      <button type="button" onClick={() => setInserting(true)}><Plus size={17} />{t('插入')}</button>
      {editing && !['board', 'image', 'file', 'page', 'reference', 'divider', 'code', 'formula'].includes(editingKind ?? '') && <div className="editor-touch-formats" role="group" aria-label={t('文字格式')}>
        {editingKind && isListKind(editingKind) && ([-1, 1] as const).map(delta => {
          const Icon = delta === 1 ? IndentIncrease : IndentDecrease
          return <button key={delta} aria-label={delta === 1 ? t('增加缩进') : t('减少缩进')} onPointerDown={event => event.preventDefault()}
            onClick={() => { const item = current.current.find(item => item.id === editing)
              if (item) adjustList(item, delta, input.current ? readBlockField(input.current).start : 0) }}><Icon size={17} /></button>
        })}
        {[...formatActions, ...extraFormats].map(({ Icon, marker, label }) => <button type="button" key={label} aria-label={t(label)} title={t(label)}
          onPointerDown={event => event.preventDefault()} onClick={() => { const item = current.current.find(item => item.id === editing); if (item) format(item, marker) }}><Icon size={17} /></button>)}
        <button type="button" aria-label={t('文字颜色')} onPointerDown={event => event.preventDefault()} onClick={event => {
          const item = current.current.find(item => item.id === editing)
          if (item) showColors(item, true, event.currentTarget)
        }}><Palette size={17} /></button>
      </div>}
    </div>}
    {inserting && <InsertBlockMenu items={choices} close={() => setInserting(false)} pick={kind => { setInserting(false); choose(block(), kind, true) }} />}
    {linkEdit && <LinkDialog edit={linkEdit} close={() => setLinkEdit(undefined)} save={label => {
      const { id, start, end, source } = linkEdit
      setLinkEdit(undefined)
      const live = current.current.find(item => item.id === id)
      if (live && live.text !== source || !live && id !== draft.id) return
      pendingCaret.current = { id, offset: start + label.length }
      change(id, { text: source.slice(0, start) + label + source.slice(end) })
      setEditing(id)
    }} />}
    {reference && <ReferencePicker pages={pages} close={() => setReference(undefined)} choose={(page, target) => {
      const { item, command, append } = reference
      setReference(undefined)
      const ref = { ...block('reference'), target: page.id, targetBlock: target.id }
      if (append) update([...current.current, ref])
      else if (command) insertBlocks(item, command[0], command[1], [ref], 0)
      else if (!item.text && !item.asset && !item.board && !item.sheetData) change(item.id, { ...ref, id: item.id })
      else replaceAndInsert(item, {}, ref)
      setEditing(undefined)
      pendingCaret.current = undefined
    }} />}
    {imageInsert && <ImageInsertDialog close={closeImageInsert}
      insertFile={async file => {
        const asset = await addAttachment(file)
        insertMedia(imageInsert, { ...block('image', file.name), asset })
      }}
      insertLink={markdown => insertMedia(imageInsert, block('text', markdown))} />}
    {pickFile && <Suspense fallback={null}><FilePicker spaceNames={spaceNames} pages={pages} close={() => { pendingFile.current = undefined; setPickFile(false) }}
      local={() => { setPickFile(false); attachment.current?.click() }} choose={entry => {
        const previous = pendingFile.current?.item
        if (previous && !pendingFile.current?.append && (previous.kind==='file' || previous.fileDisplay)) {
          change(previous.id,{kind:entry.kind,target:entry.target,text:entry.text,asset:entry.asset,fileDisplay:previous.fileDisplay ?? entry.fileDisplay})
        } else insertMedia(pendingFile.current, entry)
        pendingFile.current = undefined
        setPickFile(false)
      }} /></Suspense>}
    <input type="file" ref={attachment} className="visually-hidden" tabIndex={-1} onChange={async event => {
      const file = event.target.files?.[0]
      const pending = pendingFile.current
      pendingFile.current = undefined
      event.target.value = ''
      if (!file || !pending) return
      try {
        const id = await addAttachment(file, true)
        insertMedia(pending, { ...block('file', file.name), asset: id })
      } catch (error) { report(error instanceof Error ? error.message : t('无法保存附件')) }
    }} />
    {rows.map(row => row.group && row.columns.every(column => column.length)
      ? <div className="editor-columns" data-columns={row.columns.length} hidden={row.columns.every(items => items.every(isHidden))} role="group" aria-label={t('{0} 栏布局', row.columns.length)} key={row.key}>
        {row.columns.map((items, index) => <div className="editor-column" key={index}>
          {items.map(rowElement)}
        </div>)}
      </div>
      : row.columns.flat().map(rowElement))}
    {!sheet && (compact || isMobile) && <div className="editor-insert-actions">
      <button className="add-block" onMouseDown={event => event.preventDefault()}
        onClick={() => setInserting(true)}><Plus size={17} />{t('添加块')}</button>
      <button className="add-block add-board" onMouseDown={event => event.preventDefault()}
        onClick={addBoard}><Shapes size={17} />{t('添加画板')}</button>
    </div>}
    {iconTarget && <IconPicker title={t('更换提示框图标')} selected={iconTarget.calloutIcon}
      close={() => setIconTarget(undefined)} choose={calloutIcon => change(iconTarget.id, { calloutIcon })}
      reset={iconTarget.calloutIcon ? () => change(iconTarget.id, { calloutIcon: undefined }) : undefined} />}
    {previewIndex >= 0 && <ImagePreview images={gallery} selected={previewIndex} select={setPreviewId} close={() => setPreviewId(undefined)} />}
  </div>
}
