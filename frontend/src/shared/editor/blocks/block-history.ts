import type { Block, Page } from '../../data/model'

type EditState = { blocks: Block[]; caret?: { id: string; offset: number }; occurrence?: Page }

export type BlockHistory = {
  past: EditState[]
  future: EditState[]
  current?: Block[]
  group?: { id: string; at: number }
}

export function recordBlocks(history: BlockHistory, before: EditState, after: Block[], typing?: string) {
  if (history.current !== before.blocks) {
    history.past = []
    history.group = undefined
  }
  const now = performance.now()
  if (!typing || history.group?.id !== typing || now - history.group.at > 750) {
    if (history.past.length >= 60) history.past.shift()
    history.past.push(before)
  }
  history.future = []
  history.current = after
  history.group = typing ? { id: typing, at: now } : undefined
}

export function restoreBlocks(history: BlockHistory, before: EditState, redo: boolean) {
  if (history.current !== before.blocks) return
  const entry = (redo ? history.future : history.past).pop()
  if (!entry) return
  const opposite = redo ? history.past : history.future
  opposite.push(entry.occurrence ? { ...before, occurrence: entry.occurrence } : before)
  history.current = entry.blocks
  history.group = undefined
  return entry
}
