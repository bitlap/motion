import { key, type Block } from '../../data/model'

export type BlockSide = 'before' | 'after' | 'left' | 'right'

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
    row.columns[column.index].push(item)
  }
  return rows
}

export function normalizeColumns(blocks: Block[]) {
  return blockRows(blocks).flatMap(row => row.columns.every(column => column.length)
    ? row.columns.flat()
    : row.columns.flat().map(item => ({ ...item, column: undefined })))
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
    const index = side === 'left' ? 0 : 1
    const group = target.column?.group ?? key()
    if (!target.column) rest[targetIndex] = { ...target, column: { group, index: index === 0 ? 1 : 0 } }
    rest.splice(targetIndex + Number(side === 'right'), 0, { ...source, column: { group, index } })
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
