import { fieldEndOffset } from './InlineBlockInput'
import { visibleOffset, visibleRange } from './document-range'

export type CaretEntry = { forward: boolean; x?: number; pointer?: boolean }

// Let the browser handle soft wraps and Shift+Enter until the caret reaches a visual edge.
export function leavingLine(field: HTMLElement, down: boolean): number | undefined {
  const selection = document.getSelection()
  if (!selection?.isCollapsed || !selection.rangeCount || !field.contains(selection.anchorNode)) return
  const range = selection.getRangeAt(0)
  const box = field.getBoundingClientRect()
  const line = parseFloat(getComputedStyle(field).lineHeight)
  let caret = range.getBoundingClientRect()
  if (!caret.height) {
    // WebKit returns an empty rect for selections anchored between child elements.
    const offset = visibleOffset(field, range.startContainer, range.startOffset)
    if (!offset) return down && box.height > line * 1.5 ? undefined : box.left
    if (range.startContainer === field && field.childNodes[range.startOffset] instanceof HTMLBRElement &&
        field.lastElementChild?.hasAttribute('data-empty-line')) return down ? box.left : undefined
    caret = visibleRange(field, offset - 1, offset).getBoundingClientRect()
    if (caret.height && (down ? box.bottom - caret.bottom : caret.top - box.top) > line / 2) return
    return caret.height ? caret.right : box.left
  }
  if ((down ? box.bottom - caret.bottom : caret.top - box.top) <= line / 2) return caret.left
}

export function enterBlock(field: HTMLElement, { x, forward, pointer }: CaretEntry) {
  const edge = forward ? 'start' : 'end'
  // 鼠标点击的位置已在视口内，不能为了聚焦而滚动长段落。
  if (!pointer) field.scrollIntoView({ block: field.offsetHeight > window.innerHeight / 2 ? edge : 'nearest', inline: 'nearest' })
  if (x === undefined) {
    document.getSelection()?.collapse(field, forward ? 0 : fieldEndOffset(field))
    return
  }
  const line = parseFloat(getComputedStyle(field).lineHeight)
  const box = field.getBoundingClientRect()
  const y = forward ? box.top + line / 2 : box.bottom - line / 2
  const left = Math.min(Math.max(x, box.left + 1), box.right - 1)
  const point = document.caretPositionFromPoint?.(left, y)
  const range = point ? undefined : document.caretRangeFromPoint?.(left, y)
  const node = point?.offsetNode ?? range?.startContainer
  const offset = point?.offset ?? range?.startOffset
  if (node && field.contains(node) && offset !== undefined) document.getSelection()?.collapse(node, offset)
  else document.getSelection()?.collapse(field, forward ? 0 : field.childNodes.length)
}

// Only visit editable prose. Embedded editors (tables, code, etc.) own their arrow keys.
export function adjacentBlock(editor: HTMLElement, field: HTMLElement, forward: boolean) {
  const current = field.closest('[data-caret-target]')
  if (!current) return
  const walker = document.createTreeWalker(editor, NodeFilter.SHOW_ELEMENT, {
    acceptNode(node) {
      if (!(node instanceof HTMLElement) || node.hidden) return NodeFilter.FILTER_REJECT
      if (node.hasAttribute('data-caret-target')) return NodeFilter.FILTER_ACCEPT
      if (node.matches('.editor-row:not([data-kind="markdown"])')) return NodeFilter.FILTER_REJECT
      return NodeFilter.FILTER_SKIP
    },
  })
  walker.currentNode = current
  return (forward ? walker.nextNode() : walker.previousNode()) as HTMLElement | null
}

// 标题上方的留白在 .block-heading 内部，按文字区域计算距离，不能只看行外框。
function contentRect(row: HTMLElement) {
  const content = row.querySelector<HTMLElement>(':scope > :is(.block-heading, .block-edit, .block-content):not([hidden])')
  if (content?.matches('.block-heading')) {
    const text = content.querySelector<HTMLElement>(':scope > :is(.block-content,.block-edit):not([hidden])')
    if (text) return text.getBoundingClientRect()
  }
  return (content ?? row).getBoundingClientRect()
}

export function blockGap(editor: HTMLElement, target: EventTarget, y: number) {
  if (!(target instanceof HTMLElement) || !editor.contains(target)) return
  const parent = target.matches('.editor-row,.block-heading') ? target.closest('.editor-row')?.parentElement : target
  if (!parent || (parent !== editor && !parent.matches('.editor-column'))) return
  const rows = parent.querySelectorAll<HTMLElement>(':scope > :is(.editor-row, .editor-columns):not([hidden])')
  // 同栏可见行按纵向排列。二分定位，避免每次点击都测量整篇文档。
  let start = 0, end = rows.length
  while (start < end) {
    const mid = (start + end) >>> 1
    const rect = rows[mid].getBoundingClientRect()
    if (y < rect.top + rect.height / 2) end = mid
    else start = mid + 1
  }
  const above = rows[start - 1], below = rows[start]
  if (!above || !below) return
  const up = y - contentRect(above).bottom
  const down = contentRect(below).top - y
  if (up < -3 || down < -3) return
  return { above, below, parent, up, down }
}
