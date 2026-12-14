import { joinUnderlines } from './underline'
import { readCodeMeta, updateCodeInfo, type CodeMeta } from '../code/code-meta'
import { remarkMath } from './remark-math'
import { maxListDepth, normalizeListDepths } from '../blocks/list-layout'
import { expandLegacyToggles } from '../../data/model'
import type { AlignType, Code, Paragraph, PhrasingContent, Root, RootContent } from 'mdast'
import { unified } from 'unified'
import type { Plugin } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import type { Block, RichSheetCell, SheetFilters, SheetDimensions } from '../../data/model'
import { boardFence, parseBoard } from '../../data/board'

type Shortcut = Partial<Block> & { kind: Block['kind']; text: string }
type MarkdownNode = { type: string; children?: readonly MarkdownNode[] }
const parser = unified().use(remarkParse).use(remarkGfm)
const mathParser = unified().use(remarkParse).use(remarkGfm).use(remarkMath)
const inlineKinds = new Set(['strong', 'emphasis', 'delete', 'inlineCode', 'link', 'linkReference'])
const fenceOpening = /^ {0,3}(\x60{3,}|~{3,})[ \t]*([\w.+#-]*)[ \t]*$/

function findCode(node: Root | RootContent, matches: (code: Code) => boolean): Code | undefined {
  if (node.type === 'code') return matches(node) ? node : undefined
  if ('children' in node) {
    for (const child of node.children) {
      const result = findCode(child as RootContent, matches)
      if (result) return result
    }
  }
}

function containsInlineMarkup(node: MarkdownNode): boolean {
  return inlineKinds.has(node.type) || (node.children?.some(containsInlineMarkup) ?? false)
}

export function inlineMarkdown(source: string): Paragraph[] | undefined {
  if (!/[$*_~\x60[<&\\\n]|https?:\/\//i.test(source)) return
  const tree = mathParser.parse(source)
  if (source.includes('<u>')) joinUnderlines(tree)
  const nodes = tree.children
  if (nodes.length && nodes.every(node => node.type === 'paragraph')) return nodes
}

export const remarkPreserveLines: Plugin<[], Root> = () => (tree, file) => {
  if (tree.children.length < 2 || !tree.children.every(node => node.type === 'paragraph')) return
  const [first, ...rest] = tree.children
  const source = String(file.value)
  const children = [...first.children]
  let previous = first.position?.end
  for (const paragraph of rest) {
    const start = paragraph.position?.start
    if (previous?.offset !== undefined && start?.offset !== undefined) {
      children.push({ type: 'text', value: source.slice(previous.offset, start.offset), position: { start: previous, end: start } })
    }
    children.push(...paragraph.children)
    previous = paragraph.position?.end
  }
  tree.children = [{ ...first, children }]
}

export const remarkEditableParagraphs: Plugin<[], Root> = () => tree => {
  // 保留紧凑列表中的段落节点，方便逐段独立编辑。
  function visit(node: Root | RootContent) {
    if (node.type === 'list') node.spread = true
    if ('children' in node) for (const child of node.children) visit(child as RootContent)
  }
  visit(tree)
}

export function markdownParagraph(source: string, start: number, end: number, heading: boolean) {
  if (end > source.length) return
  if (heading) {
    const raw = source.slice(start, end)
    const opener = /^#{1,6}[ \t]+/.exec(raw)
    if (opener) {
      start += opener[0].length
      end -= /[ \t]+#+[ \t]*$/.exec(raw)?.[0].length ?? 0
    } else {
      end -= /\r?\n[ \t]*[=-]+[ \t]*$/.exec(raw)?.[0].length ?? 0
    }
  }
  if (end < start) return
  const lineStart = start === 0 ? 0 : source.lastIndexOf('\n', start - 1) + 1
  const prefix = heading ? '' : source.slice(lineStart, start).replace(/[^ \t>]/g, ' ')
  const raw = source.slice(start, end)
  const [first, ...rest] = raw.split(/\r?\n/)
  const text = [first, ...rest.map(line => prefix && line.startsWith(prefix) ? line.slice(prefix.length) : line)].join('\n')
  const newline = raw.includes('\r\n') ? '\r\n' : '\n'
  return { start, end, text, format: (value: string) => value.replaceAll('\n', newline + prefix) }
}
export function hasInlineMarkdown(text: string) {
  return /[*_~\x60[<]/.test(text) && parser.parse(text).children.some(containsInlineMarkup)
}

type TableCell = RichSheetCell
export type MarkdownTable = SheetFilters & SheetDimensions & { rows: TableCell[][]; align: (AlignType | null)[] }
export const emptyTableCell: TableCell = { source: '', text: '' }

export function newMarkdownTable(headings: string[], bodyRows = 2): string {
  return writeMarkdownTable({
    align: headings.map(() => null),
    rows: [headings.map(plainTableCell), ...Array.from({ length: bodyRows }, () => headings.map(() => emptyTableCell))],
  })
}

function tableCellText(node: PhrasingContent): string {
  if (node.type === 'image' || node.type === 'imageReference') return node.alt ?? ''
  if (node.type === 'break') return ' '
  if ('value' in node) return node.value
  return 'children' in node ? node.children.map(tableCellText).join('') : ''
}

export function readMarkdownTable(source: string): MarkdownTable | undefined {
  if (!source.includes('|') || !source.includes('\n')) return
  const { children } = parser.parse(source)
  const table = children[0]
  if (children.length !== 1 || table?.type !== 'table') return
  const width = table.children.reduce((size, row) => Math.max(size, row.children.length), table.align?.length ?? 0)
  const align = Array.from({ length: width }, (_, index) => table.align?.[index] ?? null)
  const rows = table.children.map(row => Array.from({ length: width }, (_, index) => {
    const cell = row.children[index]
    const start = cell?.position?.start.offset
    const end = cell?.position?.end.offset
    if (start === undefined || end === undefined) return emptyTableCell
    let raw = source.slice(start, end).trim().replace(/^\|/, '')
    const closing = /(\\*)\|$/.exec(raw)
    if (closing && closing[1].length % 2 === 0) raw = raw.slice(0, -1)
    return { source: raw.trim(), text: cell.children.map(tableCellText).join('') }
  }))
  return { rows, align }
}

export function plainTableCell(text: string): TableCell {
  // 通过实体保留标点和输入空格，避免它们被重新解释为 Markdown 语法。
  const source = text.replace(/[&\\`*_~\[\]<>|!@]/g, character => `&#${character.charCodeAt(0)};`)
    .replace(/[\r\n\t]/g, character => `&#${character.charCodeAt(0)};`)
    .replace(/\b(https?):\/\//gi, '$1&#58;//').replace(/\b(www)\./gi, '$1&#46;')
    .replace(/^ +| +$/g, spaces => '&#32;'.repeat(spaces.length))
  return { text, source }
}

export function writeMarkdownTable({ rows, align }: MarkdownTable) {
  const line = (cells: string[]) => `| ${cells.join(' | ')} |`
  const rule = { left: ':---', right: '---:', center: ':---:' } as const
  const [header, ...body] = rows
  return [line(header.map(cell => cell.source)), line(align.map(side => side ? rule[side] : '---')),
    ...body.map(row => line(row.map(cell => cell.source)))].join('\n')
}

export function codeFenceAt(source: string, caret: number) {
  const [start, end] = lineRange(source, caret)
  if (source.slice(caret, end).trim()) return
  const opening = fenceOpening.exec(source.slice(start, end))
  if (!opening) return

  // 结束已有代码块的围栏会被解析到前一个代码节点中。
  const lineNumber = source.slice(0, start).split('\n').length
  if (findCode(parser.parse(source), node => node.position?.start.line === lineNumber)) {
    return { start, end, fence: opening[1], language: opening[2] }
  }
}

export function lineRange(source: string, caret: number): [number, number] {
  const start = caret === 0 ? 0 : source.lastIndexOf('\n', caret - 1) + 1
  const newline = source.indexOf('\n', caret)
  return [start, newline === -1 ? source.length : newline]
}

export function readMarkdownFence(source: string, start: number, end: number) {
  if (end > source.length) return
  const raw = source.slice(start, end)
  const opening = /^(\x60{3,}|~{3,})([^\r\n]*)(\r?\n)/.exec(raw)
  const lastBreak = raw.lastIndexOf('\n')
  if (!opening || lastBreak < opening[0].length - 1) return
  const closing = /^([ \t>]*)(\x60{3,}|~{3,})([ \t]*)$/.exec(raw.slice(lastBreak + 1))
  if (!closing || closing[2][0] !== opening[1][0] || closing[2].length < opening[1].length) return
  const lineStart = start === 0 ? 0 : source.lastIndexOf('\n', start - 1) + 1
  const openingPrefix = source.slice(lineStart, start)
  return {
    start, end, marker: opening[1], info: opening[2], newline: opening[3],
    body: raw.slice(opening[0].length, lastBreak + 1),
    bodyPrefix: /^[ \t>]*$/.test(openingPrefix) ? openingPrefix : closing[1],
    prefix: closing[1], closing: closing[2], trailing: closing[3],
  }
}

export type MarkdownFence = NonNullable<ReturnType<typeof readMarkdownFence>>

export function updateMarkdownFence(source: string, fence: MarkdownFence, patch: CodeMeta & { text?: string; language?: string }) {
  const raw = source.slice(fence.start, fence.end)
  if (raw !== fence.marker + fence.info + fence.newline + fence.body + fence.prefix + fence.closing + fence.trailing) {
    const code = findCode(parser.parse(source), node => node.position?.start.offset === fence.start)
    const end = code?.position?.end.offset
    const current = end === undefined ? undefined : readMarkdownFence(source, fence.start, end)
    if (!current) return source
    fence = current
  }
  const { start, end, info, newline, prefix, closing, trailing } = fence
  const lines = patch.text?.split('\n') ?? []
  const marker = fence.marker[0]
  const length = lines.reduce((minimum, line) => {
    const trimmed = line.trim()
    return trimmed.startsWith(marker) && [...trimmed].every(char => char === marker) ? Math.max(minimum, trimmed.length + 1) : minimum
  }, fence.marker.length)
  const nextInfo = patch.language === undefined && !('codeTitle' in patch || 'codeCollapsed' in patch) ? info : updateCodeInfo(info, patch)
  const nextBody = patch.text === undefined ? fence.body : patch.text ? lines.map(line => fence.bodyPrefix + line + newline).join('') : ''
  const replacement = marker.repeat(length) + nextInfo + newline + nextBody + prefix + marker.repeat(Math.max(length, closing.length)) + trailing
  return source.slice(0, start) + replacement + source.slice(end)
}

export function pastedCodeFences(source: string) {
  if (!source.includes('\n') || !/(?:\x60{3,}|~{3,})/.test(source)) return []
  return parser.parse(source).children.flatMap(node => {
    const start = node.position?.start.offset
    const end = node.position?.end.offset
    if (node.type !== 'code' || start === undefined || end === undefined) return []
    const fence = readMarkdownFence(source, start, end)
    if (!fence || !/^ {0,3}$/.test(fence.prefix)) return []
    return [{ start, end, text: node.value, language: node.lang ?? '', meta: readCodeMeta(node.meta) }]
  })
}

function listChild(node: RootContent, source: string, indent: number): Shortcut | undefined {
  if (indent > maxListDepth) return
  const raw = source.slice(node.position?.start.offset, node.position?.end.offset)
  const margin = ' '.repeat((node.position?.start.column ?? 1) - 1)
  const text = raw.split(/\r?\n/).map((line, i) => i && line.startsWith(margin) ? line.slice(margin.length) : line).join('\n')
  if (node.type === 'code') {
    const meta = readCodeMeta(node.meta)
    if (!node.meta || meta.codeTitle || meta.codeCollapsed) return { indent, kind: 'code', text: node.value, extra: node.lang ?? '', ...meta }
  }
  if (node.type === 'math') return { indent, kind: 'formula', text: node.value }
  if (node.type === 'blockquote' && node.children.length === 1 && node.children[0].type === 'paragraph') {
    return { indent, kind: 'quote', text: text.replace(/^> ?/gm, '') }
  }
  if (node.type === 'table') return { indent, kind: 'markdown', text }
  if (node.type !== 'paragraph') return
  const image = node.children[0]
  if (node.children.length === 1 && image?.type === 'image' && image.url.startsWith('motion-asset:')) {
    return { indent, kind: 'image', text: image.alt ?? '', asset: image.url.slice(13) }
  }
  return { indent, kind: 'text', text: text.replace(/ {2,}\n/g, '\n') }
}

function listItems(node: Extract<RootContent, { type: 'list' }>, source: string, depth = 0): Shortcut[] | undefined {
  if (depth > maxListDepth) return
  const result: Shortcut[] = []
  for (const [index, item] of node.children.entries()) {
    const [first, ...rest] = item.children
    if (first?.type !== 'paragraph' || first.children.some(child => child.type === 'html' && !['<u>', '</u>'].includes(child.value))) return
    const raw = source.slice(first.position?.start.offset, first.position?.end.offset)
    const text = raw.replace(/ {2,}\r?\n[ \t]*/g, '\n').replace(/\r?\n[ \t]+/g, '\n')
    const base = depth ? { text, indent: depth } : { text }
    if (typeof item.checked === 'boolean') result.push({ ...base, kind: 'todo', checked: item.checked })
    else if (node.ordered) result.push({ ...base, kind: 'numbered', extra: String((node.start ?? 1) + index) })
    else result.push({ ...base, kind: 'bullet' })
    for (const child of rest) {
      if (child.type === 'list') {
        const nested = listItems(child, source, depth + 1)
        if (!nested) return
        result.push(...nested)
      } else {
        const part = listChild(child, source, depth + 1)
        if (!part) return
        result.push(part)
      }
    }
  }
  return result
}

function displayFormula(source: string) {
  const tex = /^\s*\$\$(?!\$)([\s\S]*?)\$\$\s*$/.exec(source)?.[1]
  if (tex !== undefined && !tex.includes('$$')) return tex
}

// Upgrade simple legacy Markdown on read. Never split a rich block or rewrite a page just for viewing it.
export function editableBlocks(original: Block[]) {
  const blocks = expandLegacyToggles(original)
  let ids: Set<string> | undefined
  const result = blocks.flatMap((item): Block[] => {
    if (item.disclosure || item.bookmark || item.colors?.length || item.sheetData ||
      (item.kind !== 'markdown' && item.kind !== 'text')) return [item]
    const formula = displayFormula(item.text)
    if (formula !== undefined) return [{ ...item, kind: 'formula', text: formula.trim() }]
    if (item.kind !== 'markdown' || !/^\s*(?:[-+*]|\d+[.)])\s/.test(item.text)) return [item]
    const parts = pastedMarkdownBlocks(item.text)
    if (!parts.length || parts.some(part => !part.indent && !['bullet', 'numbered', 'todo'].includes(part.kind))) return [item]
    ids ??= new Set(blocks.map(block => block.id))
    return parts.map((part, index) => {
      if (!index) return { ...item, ...part }
      let id = item.id + '-li-' + index
      while (ids!.has(id)) id += '-'
      ids!.add(id)
      return { ...item, ...part, id }
    })
  })
  // The undo stack uses the saved array's identity to detect external edits.
  return normalizeListDepths(result.every((item, i) => item === blocks[i]) ? blocks : result)
}

export function pastedMarkdownBlocks(source: string): Shortcut[] {
  const formula = displayFormula(source)
  if (formula !== undefined) return [{ kind: 'formula', text: formula.trim() }]
  if (!/[$#>*+~\x60|\-]|\d+[.)]/.test(source)) return []
  const nodes = mathParser.parse(source).children
  const fences = new Map(pastedCodeFences(source).map(fence => [fence.start, fence]))
  if (!nodes.some(node => node.type === 'heading' || node.type === 'blockquote' || node.type === 'list' ||
    node.type === 'math' || node.type === 'thematicBreak' || node.type === 'table' || (node.type === 'code' && fences.has(node.position?.start.offset ?? -1)))) return []
  const raw = (node: RootContent) => source.slice(node.position?.start.offset, node.position?.end.offset)
  return nodes.flatMap((node): Shortcut[] => {
    if (node.type === 'heading' && node.depth <= 3 && node.position?.start.offset !== undefined && node.position.end.offset !== undefined) {
      const paragraph = markdownParagraph(source, node.position.start.offset, node.position.end.offset, true)
      if (paragraph) return [{ kind: (['h1', 'h2', 'h3'] as const)[node.depth - 1], text: paragraph.text }]
    }
    if (node.type === 'list') return listItems(node, source) ?? [{ kind: 'markdown', text: raw(node) }]
    if (node.type === 'math' || node.type === 'paragraph') {
      const tex = displayFormula(raw(node))
      if (tex !== undefined) return [{ kind: 'formula', text: tex.trim() }]
    }
    if (node.type === 'blockquote' && node.children.length === 1 && node.children[0].type === 'paragraph' && !raw(node.children[0]).includes('\n')) {
      return [{ kind: 'quote', text: raw(node.children[0]) }]
    }
    if (node.type === 'thematicBreak') return [{ kind: 'divider', text: '' }]
    const fence = fences.get(node.position?.start.offset ?? -1)
    if (fence) {
      const board = fence.language === boardFence ? parseBoard(fence.text) : undefined
      return board ? [{ kind: 'board', text: '', board }] : [{ kind: 'code', text: fence.text, extra: fence.language, ...fence.meta }]
    }
    return [{ kind: node.type === 'paragraph' ? 'text' : 'markdown', text: raw(node) }]
  })
}

export function markdownShortcut(kind: Block['kind'], prefix: string, trigger: 'space' | 'enter', suffix = ''): Shortcut | undefined {
  if (kind === 'text' && !suffix && prefix.startsWith('$$')) {
    const formula = displayFormula(prefix)
    if (prefix === '$$' || formula !== undefined) return { kind: 'formula', text: formula?.trim() ?? '' }
  }
  // A list marker also works before existing text. Keep the rest of the line intact.
  if (kind === 'text' && trigger === 'space' && /^[ \u00a0]{0,3}[-*+]$/.test(prefix)) return { kind: 'bullet', text: suffix }
  if (suffix) return
  if (kind === 'text' || kind === 'bullet') {
    const task = /^(?:[-*+] )?\[([ xX]?)\]$/.exec(prefix)
    if (task && trigger === 'space') return { kind: 'todo', text: '', checked: task[1].toLowerCase() === 'x' }
  }
  if (kind !== 'text') return
  if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(prefix)) return { kind: 'divider', text: '' }

  const fence = fenceOpening.exec(prefix)
  if (fence) return { kind: 'code', text: '', extra: fence[2], fence: fence[1] }
  if (trigger === 'enter') return

  const heading = /^#{1,3}$/.exec(prefix)
  if (heading) return { kind: (['h1', 'h2', 'h3'] as const)[prefix.length - 1], text: '' }
  const order = /^(\d{1,9})[.)]$/.exec(prefix)
  if (order) return { kind: 'numbered', text: '', extra: String(Number(order[1])) }
  if (prefix === '>') return { kind: 'quote', text: '' }
}

export function stripClosingFence(text: string, fence: string): string | undefined {
  const lastLine = text.lastIndexOf('\n')
  const marker = text.slice(lastLine + 1).trim()
  if (marker.length >= fence.length && marker.split('').every(char => char === fence[0])) {
    return lastLine < 0 ? '' : text.slice(0, lastLine)
  }
}
