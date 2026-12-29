import type { Block } from './model'

export function remapBlockPageLinks(block: Block, pageIds: ReadonlyMap<string, string>,
  anchors?: ReadonlyMap<string, ReadonlyMap<string, string>>): Block {
  if (!pageIds.size) return block
  const remap = (text: string) => text.replace(/motion-page:([\w-]+)(?:#([\w-]+))?/g, (link, id: string, anchor?: string) => {
    if (!pageIds.has(id)) return link
    return 'motion-page:' + pageIds.get(id) + (anchor ? '#' + (anchors?.get(id)?.get(anchor) ?? anchor) : '')
  })
  return {
    ...block,
    text: remap(block.text),
    ...(block.task?.listId && pageIds.has(block.task.listId) && { task: { ...block.task, listId: pageIds.get(block.task.listId) } }),
    ...(block.extra !== undefined && { extra: remap(block.extra) }),
    ...(block.target !== undefined && { target: pageIds.get(block.target) ?? block.target }),
    ...(block.target && block.targetBlock && { targetBlock: anchors?.get(block.target)?.get(block.targetBlock) ?? block.targetBlock }),
    ...(block.sheetData && { sheetData: {
      ...block.sheetData,
      rows: block.sheetData.rows.map(row => row.map(cell =>
        typeof cell === 'string' ? remap(cell) : { ...cell, source: remap(cell.source), text: remap(cell.text) })),
    } }),
  }
}
