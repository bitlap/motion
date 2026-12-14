import { listEnd, maxListDepth } from '../blocks/list-layout'
import { headingLevel, isListKind, type Block } from '../../data/model'
import { lane, normalizeColumns, placeBlock, type BlockSide } from '../blocks/block-layout'
import type { documentLayout } from './section-layout'

type Layout = ReturnType<typeof documentLayout>

export function sectionBlocks(blocks: Block[], layout: Layout, id: string) {
  return blocks.filter(item => item.id === id || layout.owners.get(item.id)?.includes(id))
}

export function moveNeighbours(blocks: Block[], layout: Layout, folded: ReadonlySet<string>, item: Block) {
  const section = folded.has(item.id) && layout.foldable.has(item.id)
  const parent = layout.owners.get(item.id)?.at(-1)
  const visible = blocks.filter(other => {
    if (layout.owners.get(other.id)?.some(id => folded.has(id))) return false
    if (isListKind(item.kind) && isListKind(other.kind) && (other.indent ?? 0) > (item.indent ?? 0)) return false
    if (!section) return true
    return headingLevel(other.kind) === headingLevel(item.kind) && layout.owners.get(other.id)?.at(-1) === parent &&
      other.column?.group === item.column?.group && lane(other.column) === lane(item.column)
  })
  const index = visible.findIndex(other => other.id === item.id)
  return { up: visible[index - 1], down: visible[index + 1] }
}

export function moveDocumentBlock(blocks: Block[], layout: Layout, folded: ReadonlySet<string>, id: string, targetId: string, side: BlockSide) {
  const source = blocks.find(item => item.id === id)
  const target = blocks.find(item => item.id === targetId)
  if (!source || !target || id === targetId) return blocks
  const section = folded.has(id) && layout.foldable.has(id)
  const vertical = side === 'before' || side === 'after'
  const start = blocks.indexOf(source)
  const end = listEnd(blocks, start)
  if (end > start || vertical && isListKind(source.kind) && isListKind(target.kind)) {
    if (!vertical) return blocks
    const children = blocks.slice(start, end + 1)
    if (children.includes(target)) return blocks
    const rest = [...blocks.slice(0, start), ...blocks.slice(end + 1)]
    const position = rest.indexOf(target)
    const insert = side === 'after' ? listEnd(rest, position) + 1 : position
    const delta = (target.indent ?? 0) - (source.indent ?? 0)
    if (children.some(child => (child.indent ?? 0) + delta > maxListDepth)) return blocks
    rest.splice(insert, 0, ...children.map(child => ({ ...child, column: target.column, indent: (child.indent ?? 0) + delta || undefined })))
    return normalizeColumns(rest)
  }
  if (!section && (!vertical || side === 'before' || !folded.has(targetId))) return placeBlock(blocks, id, targetId, side)

  const moving = section ? sectionBlocks(blocks, layout, id) : [source]
  const members = new Set(moving.map(item => item.id))
  if (!vertical || members.has(targetId)) return blocks
  // A split row is already a pair of columns; placing it inside another column would flatten it.
  if (target.column && !source.column && moving.some(item => item.column)) return blocks

  const rest = blocks.filter(item => !members.has(item.id))
  const targetLevel = headingLevel(target.kind)
  const afterChapter = side === 'after' && (folded.has(targetId) ||
    (section && targetLevel !== undefined && targetLevel <= (headingLevel(source.kind) ?? 0)))
  const boundary = afterChapter ? sectionBlocks(rest, layout, targetId).at(-1)! : target
  const index = rest.findIndex(item => item.id === boundary.id) + Number(side === 'after')
  const inserted = moving.map(item => {
    // Keep splits owned by the section. A heading inside a column occupies the destination column on drop.
    const column = !source.column && item.column ? item.column : target.column
    return column === item.column ? item : { ...item, column }
  })
  rest.splice(index, 0, ...inserted)
  if (rest.every((item, i) => item === blocks[i])) return blocks
  return normalizeColumns(rest)
}
