import { useEffect, useRef, useState, type RefObject } from 'react'
import type { Block } from '../../data/model'
import { normalizeColumns, type BlockSide } from './block-layout'
import { listEnd, sameColumn } from './list-layout'
import type { documentLayout } from '../sections/section-layout'

export function selectedGroup(blocks: Block[], picked: Set<string>, owners: Map<string, string[]>, folded: ReadonlySet<string>) {
  let end = -1
  return blocks.filter((item, index) => {
    const selected = picked.has(item.id) || owners.get(item.id)?.some(owner => folded.has(owner) && picked.has(owner))
    if (selected && index > end) end = listEnd(blocks, index)
    return index <= end
  })
}

export function moveGroup(blocks: Block[], group: Block[], targetId: string, side: BlockSide, afterSection?: string) {
  if (!group.length || side !== 'before' && side !== 'after') return blocks
  const moving = new Set(group.map(item => item.id))
  if (moving.has(targetId)) return blocks
  const rest = blocks.filter(item => !moving.has(item.id))
  const index = rest.findIndex(item => item.id === (side === 'after' && afterSection || targetId))
  if (index < 0) return blocks
  const target = rest[index]
  const mixedColumns = group.some(item => !sameColumn(item, group[0]))
  if (target.column && mixedColumns) return blocks
  const at = side === 'after' ? listEnd(rest, index) + 1 : index
  rest.splice(at, 0, ...group.map(item => mixedColumns || sameColumn(item, target) ? item : { ...item, column: target.column }))
  return normalizeColumns(rest)
}

type Options = {
  blocks: Block[]; sections: ReturnType<typeof documentLayout>; folded: ReadonlySet<string>
  edit: () => void; commit: (next: Block[]) => void; copy: (group: Block[]) => Promise<void>
}

export function useBlockSelection(editor: RefObject<HTMLDivElement | null>, disabled: boolean, options: Options) {
  const [ids, select] = useState<Set<string>>(() => new Set())
  const anchor = useRef<string>(undefined)
  const { blocks, sections, folded } = options
  const group = ids.size ? selectedGroup(blocks, ids, sections.owners, folded) : []
  function clear() { if (ids.size) select(new Set()) }
  function remove() {
    const members = new Set(group)
    if (members.size) options.commit(normalizeColumns(blocks.filter(item => !members.has(item))))
    clear()
  }
  function pick(id: string, range = false, toggle = false) {
    const start = blocks.findIndex(block => block.id === anchor.current)
    const end = blocks.findIndex(block => block.id === id)
    if (end < 0) return
    const next = toggle ? new Set(ids) : new Set<string>()
    if (range && start >= 0) {
      for (let i = Math.min(start, end); i <= Math.max(start, end); i++) next.add(blocks[i].id)
    } else {
      anchor.current = id
      if (!next.delete(id)) next.add(id)
    }
    options.edit()
    select(next)
  }

  const live = useRef({ group, options, pick, remove, clear })
  live.current = { group, options, pick, remove, clear }
  useEffect(() => { select(previous => previous.size ? new Set() : previous) }, [blocks, folded])
  useEffect(() => {
    const root = editor.current
    if (!root || disabled) return
    const body = root.closest<HTMLElement>('.workspace-body') ?? root
    let drag: {
      x: number; y: number; offset: number; pointer: number; deferEdit: boolean
      marquee?: { box: HTMLElement; rows: NodeListOf<HTMLElement> }
    } | undefined
    function finish() { drag?.marquee?.box.remove(); drag = undefined }
    function down(event: PointerEvent) {
      if (event.button !== 0 || !(event.target instanceof Element)) return
      const target = event.target
      if (target.closest('.group-actions')) return
      const row = target.closest<HTMLElement>('[data-editor-block]')
      if (row && root!.contains(row) && target.closest('.block-type-handle')) {
        const id = row.dataset.editorBlock!
        if (event.shiftKey || event.metaKey || event.ctrlKey || live.current.group.some(item => item.id === id)) return
        anchor.current = id
      }
      live.current.clear()
      if (event.pointerType === 'touch' || !body.contains(target) || row ||
        target.closest('button,input,textarea,a,dialog,aside,nav,[contenteditable]')) return
      const bounds = root!.getBoundingClientRect()
      if (event.clientY < bounds.top || event.clientY > bounds.bottom ||
        event.clientX > bounds.left && event.clientX < bounds.right && target !== root) return
      event.preventDefault()
      const deferEdit = target === root && !!window.getSelection()?.isCollapsed
      if (!deferEdit) live.current.options.edit()
      finish()
      drag = { x: event.clientX, y: event.clientY, offset: body.scrollTop, pointer: event.pointerId, deferEdit }
    }
    function move(event: PointerEvent) {
      if (!drag || event.pointerId !== drag.pointer) return
      // 块间单击只定位光标，真正拖动后才结束编辑、收集行并显示选框。
      if (!drag.marquee) {
        if (Math.abs(event.clientX - drag.x) + Math.abs(event.clientY - drag.y) < 5) return
        const rows = root!.querySelectorAll<HTMLElement>('[data-editor-block]:not([hidden]):not([data-editor-draft])')
        if (!rows.length) return finish()
        if (drag.deferEdit) live.current.options.edit()
        const box = document.body.appendChild(document.createElement('div'))
        box.className = 'block-marquee'
        drag.marquee = { box, rows }
      }
      const viewport = body.getBoundingClientRect()
      if (event.clientY > viewport.bottom - 24) body.scrollTop += 16
      else if (event.clientY < viewport.top + 24) body.scrollTop -= 16
      const y = drag.y + drag.offset - body.scrollTop
      const left = Math.min(drag.x, event.clientX), right = Math.max(drag.x, event.clientX)
      const top = Math.min(y, event.clientY), bottom = Math.max(y, event.clientY)
      Object.assign(drag.marquee.box.style, { left: left + 'px', top: top + 'px', width: (right - left) + 'px', height: (bottom - top) + 'px' })
      const hits = new Set<string>()
      for (const row of drag.marquee.rows) {
        const rect = row.getBoundingClientRect()
        if (rect.height && rect.bottom >= top && rect.top <= bottom && rect.right >= left && rect.left <= right) hits.add(row.dataset.editorBlock!)
      }
      anchor.current = hits.values().next().value
      select(hits)
    }
    function key(event: KeyboardEvent) {
      const value = live.current
      if (!value.group.length || event.isComposing || document.querySelector('dialog[open]')) return
      if (event.key === 'Escape') value.clear()
      else if (event.key === 'Backspace' || event.key === 'Delete') value.remove()
      else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'c') void value.options.copy(value.group)
      else return
      event.preventDefault()
      event.stopPropagation()
    }
    function focus(event: FocusEvent) {
      if (event.target instanceof Element && !event.target.closest('.group-actions,.block-type-handle')) live.current.clear()
    }
    window.addEventListener('focusin', focus, true)
    window.addEventListener('keydown', key, true)
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('pointermove', move, true)
    window.addEventListener('pointerup', finish, true)
    window.addEventListener('pointercancel', finish, true)
    window.addEventListener('blur', finish)
    return () => {
      finish()
      window.removeEventListener('focusin', focus, true)
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', finish, true)
      window.removeEventListener('pointercancel', finish, true)
      window.removeEventListener('blur', finish)
    }
  }, [editor, disabled])
  return { group, pick, clear, remove }
}
