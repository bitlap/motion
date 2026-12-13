import { useLayoutEffect, useRef, type RefObject } from 'react'
import { block, type Block } from '../../data/model'
import { inlineContent, inlineSourceOffset } from './InlineBlockInput'
import { pastedFilesWithHtml } from './rich-paste'
import { copyDocumentRange, formatDocumentRange, orderedRange, replaceDocumentRange, visibleOffset, visibleRange, visibleText, type DocumentRange, type TextPoint } from './document-range'
import './document-range.css'

type RangeActions = {
  blocks: Block[]
  commit: (next: Block[], caret?: TextPoint) => void
  focus: (point: TextPoint) => void
  readPaste: (data: DataTransfer) => Block[]
  isPlainPaste: () => boolean
  addAttachment: (file: File) => Promise<string>
  report: (message: string) => void
}

const highlightName = 'motion-document-range'
const textKinds = new Set(['text', 'h1', 'h2', 'h3', 'bullet', 'numbered', 'todo', 'quote', 'callout'])

function content(row?: HTMLElement | null) {
  if (!row || row.hidden || row.hasAttribute('data-editor-draft') || !textKinds.has(row.dataset.kind ?? '')) return
  return row.querySelector<HTMLElement>('.block-edit:not([hidden]) .inline-block-input,.block-content:not([hidden])') ?? undefined
}

function hitPoint(root: HTMLElement, x: number, y: number): number {
  const pos = document.caretPositionFromPoint?.(x, y)
  const range = pos ? undefined : document.caretRangeFromPoint?.(x, y)
  const node = pos?.offsetNode ?? range?.startContainer
  if (node && root.contains(node)) return visibleOffset(root, node, pos?.offset ?? range!.startOffset)
  return x < root.getBoundingClientRect().left ? 0 : visibleText(root).length
}

export function useDocumentRange(editor: RefObject<HTMLDivElement | null>, actions: RangeActions) {
  const proxy = useRef<HTMLTextAreaElement>(null)
  const selection = useRef<DocumentRange>(undefined)
  const latest = useRef(actions)
  latest.current = actions

  function rowFor(id: string) {
    const row = document.getElementById(`block-${id}`)
    return editor.current?.contains(row) ? row : null
  }

  function clear() {
    selection.current = undefined
    if (typeof Highlight === 'function') CSS.highlights.delete(highlightName)
    if (proxy.current) proxy.current.value = ''
  }

  function paint() {
    const selected = selection.current
    const bounds = selected && orderedRange(latest.current.blocks, selected)
    if (!bounds) { if (selected) clear(); return }
    const ranges: Range[] = []
    for (let i = bounds.first; i <= bounds.last; i++) {
      const root = content(rowFor(latest.current.blocks[i].id))
      if (!root) { clear(); return }
      ranges.push(visibleRange(root, i === bounds.first ? bounds.start : 0, i === bounds.last ? bounds.end : Infinity))
    }
    if (!ranges.length) return
    if (typeof Highlight === 'function') CSS.highlights.set(highlightName, new Highlight(...ranges))
    else {
      const combined = ranges[0].cloneRange()
      const last = ranges.at(-1)!
      combined.setEnd(last.endContainer, last.endOffset)
      const native = document.getSelection()
      native?.removeAllRanges()
      native?.addRange(combined)
    }
  }

  function activate(anchor: TextPoint, focus: TextPoint) {
    const input = proxy.current
    if (!input) return false
    const bounds = orderedRange(latest.current.blocks, { anchor, focus })
    if (!bounds) return false
    for (let i = bounds.first; i <= bounds.last; i++) {
      if (!content(rowFor(latest.current.blocks[i].id))) return false
    }
    selection.current = { anchor, focus }
    if (document.activeElement !== input) {
      const field = content(rowFor(focus.id))
      const rect = field?.getBoundingClientRect()
      input.style.left = Math.max(0, rect?.left ?? 0) + 'px'
      input.style.top = Math.max(0, Math.min(window.innerHeight - 16, rect?.top ?? 0)) + 'px'
      input.focus({ preventScroll: true })
    }
    input.value = '\u200b'
    input.select()
    paint()
    return true
  }

  function replace(value: Parameters<typeof replaceDocumentRange>[2]) {
    if (!selection.current) return
    const result = replaceDocumentRange(latest.current.blocks, selection.current, value)
    if (result) latest.current.commit(result.blocks, result.caret)
    clear()
  }

  function format(marker: string) {
    if (!selection.current) return false
    latest.current.commit(formatDocumentRange(latest.current.blocks, selection.current, marker))
    return true
  }

  function sourcePoint(point = selection.current?.anchor) {
    const item = point && latest.current.blocks.find(block => block.id === point.id)
    if (!item || !point) return
    const field = inlineContent(item.text)
    const range = visibleRange(field, point.offset, point.offset)
    return { id: point.id, offset: inlineSourceOffset(field, range.startContainer, range.startOffset) }
  }

  useLayoutEffect(paint)
  useLayoutEffect(() => {
    const root = editor.current
    const input = proxy.current
    if (!root || !input) return
    let drag: { id: number; anchor: TextPoint; moved: boolean; hasButtonMask: boolean } | undefined
    let composing = false
    let ignoreClick = false

    function pointAt(x: number, y: number) {
      const row = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-editor-block]')
      const field = content(row)
      if (!row || !field || !root!.contains(row)) return
      return { id: row.dataset.editorBlock!, offset: hitPoint(field, x, y) }
    }

    function selectedInField(end: 'anchor' | 'focus'): TextPoint | undefined {
      const native = document.getSelection()
      const node = native?.[end === 'anchor' ? 'anchorNode' : 'focusNode']
      const element = node instanceof Element ? node : node?.parentElement
      const row = element?.closest<HTMLElement>('[data-editor-block]')
      const field = content(row)
      if (!native || !node || !field || !field.contains(node) || !root!.contains(field)) return
      return { id: row!.dataset.editorBlock!, offset: visibleOffset(field, node, end === 'anchor' ? native.anchorOffset : native.focusOffset) }
    }

    function down(event: PointerEvent) {
      if (event.button !== 0 || event.pointerType === 'touch' || !(event.target instanceof Element)) return
      const element = event.target
      const eligible = root!.contains(element) && element.closest('.block-content,.inline-block-input') &&
        !element.closest('button,input,textarea,select,.cm-editor,.table-block')
      const focus = eligible ? pointAt(event.clientX, event.clientY) : undefined
      const anchor = selection.current?.anchor ?? (event.shiftKey ? selectedInField('anchor') : undefined)
      if (event.shiftKey && anchor && focus && (anchor.id !== focus.id || selection.current) && activate(anchor, focus)) {
        event.preventDefault()
        drag = { id: event.pointerId, anchor, moved: true, hasButtonMask: !!(event.buttons & 1) }
        return
      }
      clear()
      drag = focus ? { id: event.pointerId, anchor: focus, moved: false, hasButtonMask: !!(event.buttons & 1) } : undefined
    }

    function move(event: PointerEvent) {
      if (!drag || drag.id !== event.pointerId) return
      if (drag.hasButtonMask && !(event.buttons & 1)) { drag = undefined; return }
      const focus = pointAt(event.clientX, event.clientY)
      if (!focus || !drag.moved && focus.id === drag.anchor.id) return
      if (!activate(drag.anchor, focus)) return
      drag.moved = true
      event.preventDefault()
    }

    function up(event: PointerEvent) {
      if (drag?.id !== event.pointerId) return
      if (drag.moved) {
        ignoreClick = true
        window.setTimeout(() => { ignoreClick = false }, 0)
      }
      drag = undefined
    }

    function click(event: MouseEvent) {
      if (!ignoreClick) return
      event.preventDefault()
      event.stopPropagation()
    }

    function nativeDrag(event: Event) {
      if (drag?.moved) event.preventDefault()
    }

    function step(point: TextPoint, key: string) {
      const field = content(rowFor(point.id))
      if (!field) return
      const forward = key === 'ArrowRight' || key === 'ArrowDown'
      const horizontal = key === 'ArrowLeft' || key === 'ArrowRight'
      const text = visibleText(field)
      if (horizontal && (forward ? point.offset < text.length : point.offset > 0)) {
        const char = forward ? Array.from(text.slice(point.offset))[0] : Array.from(text.slice(0, point.offset)).at(-1)
        return { ...point, offset: point.offset + (forward ? 1 : -1) * (char?.length ?? 1) }
      }
      const line = parseFloat(getComputedStyle(field).lineHeight) || 22
      const fieldRect = field.getBoundingClientRect()
      const caret = visibleRange(field, point.offset, point.offset).getBoundingClientRect()
      const x = Math.max(fieldRect.left, caret.width || caret.height ? caret.left : fieldRect.left)
      if (!horizontal && caret.height) {
        const y = caret.top + caret.height / 2 + (forward ? line : -line)
        if (y > fieldRect.top && y < fieldRect.bottom) return { ...point, offset: hitPoint(field, x, y) }
      }
      const blocks = latest.current.blocks
      const index = blocks.findIndex(item => item.id === point.id)
      const next = blocks[index + (forward ? 1 : -1)]
      const adjacent = next && content(rowFor(next.id))
      if (!adjacent) return
      const rect = adjacent.getBoundingClientRect()
      const offset = horizontal ? forward ? 0 : visibleText(adjacent).length :
        hitPoint(adjacent, Math.min(Math.max(x, rect.left), rect.right - 1), forward ? rect.top + line / 2 : rect.bottom - line / 2)
      return { id: next.id, offset }
    }

    function editAt(point: TextPoint) {
      const caret = sourcePoint(point)
      clear()
      if (caret) latest.current.focus(caret)
    }

    function keydown(event: KeyboardEvent) {
      if (composing || event.isComposing || event.keyCode === 229) return
      const selected = selection.current
      if (event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey && ['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(event.key)) {
        const anchor = selected?.anchor ?? selectedInField('anchor')
        const from = selected?.focus ?? selectedInField('focus')
        const to = from && step(from, event.key)
        if (!anchor || !to || !selected && from?.id === to.id) return
        if (!activate(anchor, to)) return
        rowFor(to.id)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      } else if (!selected || event.target !== input) return
      else if (event.key === 'Escape') editAt(selected.focus)
      else if ((event.metaKey || event.ctrlKey) && ['b','i'].includes(event.key.toLowerCase())) format(event.key.toLowerCase() === 'b' ? '**' : '*')
      else if (event.key === 'Backspace' || event.key === 'Delete') replace('')
      else if (event.key === 'Enter') replace(event.shiftKey ? '\n' : { paragraphBreak: true })
      else if (['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)) {
        const bounds = orderedRange(latest.current.blocks, selected)!
        const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown'
        editAt({ id: latest.current.blocks[forward ? bounds.last : bounds.first].id, offset: forward ? bounds.end : bounds.start })
      } else return
      event.preventDefault()
      event.stopPropagation()
    }

    function copy(event: ClipboardEvent) {
      if (!selection.current || !event.clipboardData) return
      const text = copyDocumentRange(latest.current.blocks, selection.current)
      if (!text) return
      event.clipboardData.setData('text/plain', text.plain)
      event.clipboardData.setData('text/html', text.html)
      event.preventDefault()
      if (event.type === 'cut') replace('')
    }

    async function paste(event: ClipboardEvent) {
      const data = event.clipboardData
      const pending = selection.current
      if (!pending || !data) return
      event.preventDefault()
      const files = data.files.length ? Array.from(data.files) : Array.from(data.items).flatMap(item => {
        const file = item.kind === 'file' ? item.getAsFile() : null
        return file ? [file] : []
      })
      if (files.length && !latest.current.isPlainPaste()) {
        const html = data.getData('text/html')
        const original = latest.current.blocks
        try {
          const items = await Promise.all(files.map(async file => ({
            ...block(file.type.startsWith('image/') ? 'image' : 'file', file.name),
            asset: await latest.current.addAttachment(file),
          })))
          if (selection.current === pending && latest.current.blocks === original) replace(pastedFilesWithHtml(html, items))
        } catch (error) { latest.current.report(String(error)) }
        return
      }
      const items = latest.current.readPaste(data)
      const text = data.getData('text/plain')
      if (items.length || text) replace(items.length ? items : text)
    }

    const commitInput = () => { if (!composing && selection.current) replace(input!.value) }
    const startIME = () => { composing = true }
    const finishIME = (event: CompositionEvent) => {
      composing = false
      if (event.data && selection.current) replace(event.data)
    }
    const blur = () => { if (document.activeElement !== input) clear() }
    const endDrag = () => { drag = undefined }
    window.addEventListener('blur', endDrag)
    document.addEventListener('pointerdown', down, true)
    document.addEventListener('pointermove', move, true)
    document.addEventListener('pointerup', up, true)
    document.addEventListener('pointercancel', up, true)
    root.addEventListener('click', click, true)
    root.addEventListener('selectstart', nativeDrag)
    root.addEventListener('keydown', keydown, true)
    input.addEventListener('input', commitInput)
    input.addEventListener('compositionstart', startIME)
    input.addEventListener('compositionend', finishIME)
    input.addEventListener('copy', copy)
    input.addEventListener('cut', copy)
    input.addEventListener('paste', paste)
    input.addEventListener('blur', blur)
    return () => {
      clear()
      window.removeEventListener('blur', endDrag)
      document.removeEventListener('pointerdown', down, true)
      document.removeEventListener('pointermove', move, true)
      document.removeEventListener('pointerup', up, true)
      document.removeEventListener('pointercancel', up, true)
      root.removeEventListener('click', click, true)
      root.removeEventListener('selectstart', nativeDrag)
      root.removeEventListener('keydown', keydown, true)
      input.removeEventListener('input', commitInput)
      input.removeEventListener('compositionstart', startIME)
      input.removeEventListener('compositionend', finishIME)
      input.removeEventListener('copy', copy)
      input.removeEventListener('cut', copy)
      input.removeEventListener('paste', paste)
      input.removeEventListener('blur', blur)
    }
  }, [editor])

  return { proxy, format, clear, sourcePoint }
}
