import { isListKind, listStart, type Block } from '../../data/model'
import { lane } from './block-layout'

export const maxListDepth = 8
export const canNest = (item: Block) => isListKind(item.kind) ||
  ['text','image','file','code','quote','callout','markdown','formula','reference','page','divider'].includes(item.kind)
export const childDepth = (item: Block) => (item.indent ?? 0) + Number(isListKind(item.kind))
export const sameColumn = (a: Block, b: Block) =>
  a.column?.group === b.column?.group && lane(a.column) === lane(b.column)

export function normalizeListDepths(blocks: Block[]) {
  let result = blocks
  blocks.forEach((item, index) => {
    if (item.indent === undefined) return
    const prev = result[index - 1]
    const limit = prev && sameColumn(prev, item) ? childDepth(prev) : 0
    const indent = canNest(item) && Number.isInteger(item.indent)
      ? Math.max(0, Math.min(item.indent, limit, maxListDepth)) || undefined : undefined
    if (indent === item.indent) return
    if (result === blocks) result = blocks.slice()
    result[index] = { ...item, indent }
  })
  return result
}

export function listEnd(blocks: Block[], index: number) {
  const parent = blocks[index]
  let end = index
  if (parent && isListKind(parent.kind)) {
    while (blocks[end + 1] && sameColumn(parent, blocks[end + 1]) && (blocks[end + 1].indent ?? 0) > (parent.indent ?? 0)) end++
  }
  return end
}

export function shiftList(blocks: Block[], first: number, last: number, delta: 1 | -1) {
  const parent = blocks[first]
  if (!parent || !canNest(parent)) return blocks
  const prev = blocks[first - 1]
  if (delta > 0 && (!prev || !sameColumn(parent, prev) || childDepth(prev) <= (parent.indent ?? 0))) return blocks
  const end = listEnd(blocks, last)
  const selected = blocks.slice(first, end + 1)
  if (selected.some(item => !canNest(item) || !sameColumn(parent, item) ||
    (item.indent ?? 0) + delta < 0 || (item.indent ?? 0) + delta > maxListDepth)) return blocks
  return [...blocks.slice(0, first), ...selected.map(item => ({ ...item, indent: (item.indent ?? 0) + delta || undefined,
    extra: item.kind === 'numbered' && item.indent === parent.indent ? undefined : item.extra })), ...blocks.slice(end + 1)]
}

// The Markdown indentation depends on the width of every ancestor marker.
export function listLayout(blocks: Block[]) {
  const numbers = new Map<string, number>()
  const padding = new Map<string, number>()
  const stack: { number?: number; next: number }[] = []
  blocks.forEach((item, index) => {
    if (index && !sameColumn(item, blocks[index - 1])) stack.length = 0
    const depth = Math.min(item.indent ?? 0, stack.length)
    const offset = stack[depth - 1]?.next ?? 0
    if (!isListKind(item.kind)) {
      stack.length = depth
      if (depth) padding.set(item.id, offset)
      return
    }
    const prev = stack[depth]?.number
    const number = item.kind === 'numbered' ? prev === undefined ? listStart(item) : prev + 1 : undefined
    if (number !== undefined) numbers.set(item.id, number)
    padding.set(item.id, offset)
    stack.length = depth
    stack.push({ number, next: offset + (number === undefined ? 2 : String(number).length + 2) })
  })
  return { numbers, padding }
}
