import type { Block, ColorRange } from '../../data/model'
import { inlineMarkdown } from './markdown-input'

export type TextHit = { index: number; start: number; end: number }
const editable = new Set(['text', 'bullet', 'numbered', 'todo', 'quote', 'callout', 'h1', 'h2', 'h3', 'code'])

// Index source spans once per document revision. Don't search link destinations,
// placeholder data, formula source or Markdown delimiters as editable text.
export function replacementIndex(blocks: Block[]) {
  const spans: { index: number; start: number; text: string }[] = []
  blocks.forEach(({ kind, text, bookmark }, index) => {
    if (!editable.has(kind) || bookmark || !text) return
    const paragraphs = kind === 'code' ? undefined : inlineMarkdown(text)
    if (!paragraphs) {
      spans.push({ index, start: 0, text })
      return
    }
    function visit(node: import('mdast').PhrasingContent) {
      if ('children' in node) node.children.forEach(visit)
      if (node.type !== 'text' && node.type !== 'inlineCode') return
      const offset = node.position?.start.offset
      if (offset === undefined) return
      const raw = text.slice(offset, node.position?.end.offset)
      if (node.type === 'text' && raw !== node.value) return
      const inner = raw.indexOf(node.value)
      if (inner >= 0) spans.push({ index, start: offset + inner, text: node.value })
    }
    paragraphs.forEach(p => p.children.forEach(visit))
  })
  return spans
}

export function findHits(spans: ReturnType<typeof replacementIndex>, query: string, exact: boolean) {
  const hits: TextHit[] = []
  if (!query) return hits
  const pattern = new RegExp(query.replace(/[.*+?^$}{()|[\]\\]/g, '\\$&'), exact ? 'gu' : 'giu')
  for (const span of spans) {
    for (const match of span.text.matchAll(pattern)) {
      const start = span.start + match.index!
      hits.push({ index: span.index, start, end: start + match[0].length })
    }
  }
  return hits
}

export function replaceHits(blocks: Block[], hits: TextHit[], replacement: string) {
  const result = blocks.slice()
  let i = 0
  while (i < hits.length) {
    const index = hits[i].index
    const item = blocks[index]
    let offset = 0, text = ''
    const colors: ColorRange[] = []
    const append = (from: number, to: number, insert?: string) => {
      const start = text.length
      text += insert ?? item.text.slice(from, to)
      for (const color of item.colors ?? []) {
        if (color.from >= to || color.to <= from) continue
        const a = insert === undefined ? start + Math.max(from, color.from) - from : start
        const b = insert === undefined ? start + Math.min(to, color.to) - from : text.length
        if (a < b) colors.push({ ...color, from: a, to: b })
        if (insert !== undefined) break
      }
    }
    while (hits[i]?.index === index) {
      const { start, end } = hits[i++]
      append(offset, start)
      append(start, end, replacement)
      offset = end
    }
    append(offset, item.text.length)
    if (text !== item.text) result[index] = { ...item, text, colors: colors.length ? colors : undefined }
  }
  return result.every((item, index) => item === blocks[index]) ? blocks : result
}
