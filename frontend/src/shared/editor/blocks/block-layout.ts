import { key, type Block, type BlockColumn } from '../../data/model'

export type BlockSide = 'before' | 'after' | 'left' | 'right'

// Keep the two-column index readable by older clients and snapshot validators.
export const lane = (column?: BlockColumn) => column?.lane ?? column?.index
export function columnAt(group: string, position: number): BlockColumn {
  return position === 2 || position === 3 ? { group, index: 1, lane: position } : { group, index: position === 0 ? 0 : 1 }
}

export function blockRows(blocks: Block[]) {
  const rows: { key: string; group?: string; columns: Block[][] }[] = []
  for (const item of blocks) {
    const column = item.column
    if (!column || typeof column.group !== 'string' || ![0, 1].includes(column.index)) {
      rows.push({ key: item.id, columns: [[item]] })
      continue
    }
    let row = rows.at(-1)
    if (row?.group !== column.group) {
      row = { key: item.id, group: column.group, columns: [[], []] }
      rows.push(row)
    }
    const position = column.lane === 2 || column.lane === 3 ? column.lane : column.index
    while (row.columns.length <= position) row.columns.push([])
    row.columns[position].push(item)
  }
  return rows
}

export function normalizeColumns(blocks: Block[]) {
  return blockRows(blocks).flatMap(row => {
    if (!row.group || row.columns.every(column => column.length)) return row.columns.flat()
    const group = row.group
    const occupied = row.columns.filter(column => column.length)
    return occupied.flatMap((items, index) => items.map(item => ({
      ...item, column: occupied.length > 1 ? columnAt(group, index) : undefined,
    })))
  })
}

export function placeBlock(blocks: Block[], id: string, targetId: string, side: BlockSide) {
  const source = blocks.find(item => item.id === id)
  if (!source || id === targetId) return blocks
  const rest = blocks.filter(item => item.id !== id)
  const targetIndex = rest.findIndex(item => item.id === targetId)
  if (targetIndex === -1) return blocks
  const target = rest[targetIndex]
  if (side === 'before' || side === 'after') {
    rest.splice(targetIndex + Number(side === 'after'), 0, { ...source, column: target.column })
  } else {
    const group = target.column?.group ?? key()
    const index = (lane(target.column) ?? 0) + Number(side === 'right')
    if (!target.column) rest[targetIndex] = { ...target, column: columnAt(group, 1 - index) }
    else {
      if (rest.some(item => item.column?.group === group && lane(item.column) === 3)) return blocks
      for (const [i, item] of rest.entries()) {
        if (item.column?.group !== group) continue
        const position = lane(item.column)!
        if (position >= index) rest[i] = { ...item, column: columnAt(group, position + 1) }
      }
    }
    rest.splice(targetIndex + Number(side === 'right'), 0, { ...source, column: columnAt(group, index) })
  }
  return normalizeColumns(rest)
}

export function removeFromColumns(blocks: Block[], id: string) {
  const source = blocks.find(item => item.id === id)
  if (!source?.column) return blocks
  const rest = blocks.filter(item => item.id !== id)
  const last = rest.map(item => item.column?.group).lastIndexOf(source.column.group)
  if (last === -1) return blocks.map(item => item.id === id ? { ...item, column: undefined } : item)
  rest.splice(last + 1, 0, { ...source, column: undefined })
  return normalizeColumns(rest)
}
