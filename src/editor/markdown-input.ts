import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import type { Block } from '../data/model'

type Shortcut = Partial<Block> & { kind: Block['kind']; text: string }
type MarkdownNode = { type: string; children?: readonly MarkdownNode[] }
const parser = unified().use(remarkParse).use(remarkGfm)
const inlineKinds = new Set(['strong', 'emphasis', 'delete', 'inlineCode', 'link', 'linkReference'])

function containsInlineMarkup(node: MarkdownNode): boolean {
  return inlineKinds.has(node.type) || (node.children?.some(containsInlineMarkup) ?? false)
}

export function hasInlineMarkdown(text: string) {
  return /[*_~\x60[<]/.test(text) && parser.parse(text).children.some(containsInlineMarkup)
}

// Only complete prefixes at the end of a block are passed to these rules.
export function markdownShortcut(kind: Block['kind'], prefix: string, trigger: 'space' | 'enter'): Shortcut | undefined {
  if (kind === 'text' || kind === 'bullet') {
    const task = /^(?:[-*+] )?\[([ xX]?)\]$/.exec(prefix)
    if (task && trigger === 'space') return { kind: 'todo', text: '', checked: task[1].toLowerCase() === 'x' }
  }
  if (kind !== 'text') return
  if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(prefix)) return { kind: 'divider', text: '' }

  const fence = /^(\x60{3,}|~{3,})[ \t]*([\w.+#-]*)$/.exec(prefix)
  if (fence) return { kind: 'code', text: '', extra: fence[2], fence: fence[1] }
  if (trigger === 'enter') return

  const heading = /^#{1,3}$/.exec(prefix)
  if (heading) return { kind: (['h1', 'h2', 'h3'] as const)[prefix.length - 1], text: '' }
  if (/^[-*+]$/.test(prefix)) return { kind: 'bullet', text: '' }
  const order = /^(\d{1,9})[.)]$/.exec(prefix)
  if (order) return { kind: 'numbered', text: '', extra: String(Number(order[1])) }
  if (prefix === '>') return { kind: 'quote', text: '' }
}

export function stripClosingFence(text: string, fence: string): string | undefined {
  const lastLine = text.lastIndexOf('\n')
  const marker = text.slice(lastLine + 1).trimEnd()
  if (marker.length >= fence.length && marker.split('').every(char => char === fence[0])) {
    return lastLine < 0 ? '' : text.slice(0, lastLine)
  }
}

export function listContinuation(item: Block): Partial<Block> | undefined {
  switch (item.kind) {
    case 'bullet': return { kind: 'bullet' }
    case 'todo': return { kind: 'todo', checked: false }
    case 'numbered': {
      const number = Number(item.extra ?? '1')
      return { kind: 'numbered', extra: String(Number.isSafeInteger(number) ? number + 1 : 2) }
    }
  }
}
