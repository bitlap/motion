import { accessiblePages, revisePage, type Page, type Workspace } from '../data/model'
import type { ProjectSession } from '../workspace/spaces/spaces'

type Commit = ProjectSession['commit']
type Location = Pick<Page, 'parentId' | 'title' | 'deleted'>
type Change = { id: string; before: Location; after: Location }
type History = { undo: Change[][]; redo: Change[][]; clipboard: string[] }
const sessions = new WeakMap<Commit, History>()

// 切换目录和标签页时保留操作栈，切换空间时隔离剪贴板。
export function fileOperations(commit: Commit) {
  let state = sessions.get(commit)
  if (!state) {
    state = { undo: [], redo: [], clipboard: [] }
    sessions.set(commit, state)
  }
  return state
}

function location({ title, parentId, deleted }: Page): Location {
  return { title, parentId, deleted: !!deleted }
}
function matches(page: Page, expected: Location) {
  return page.parentId === expected.parentId && page.title === expected.title && !!page.deleted === expected.deleted
}

// 仅记录文件位置和名称，不保留整份资料库，撤销时也不覆盖后续的内容修改。
export function recordFiles(commit: Commit, transform: (w: Workspace) => Workspace) {
  return commit(w => {
    const next = transform(w)
    const changes: Change[] = []
    const previous = new Map(w.pages.map(p => [p.id, p]))
    for (const p of next.pages) {
      const old = previous.get(p.id)
      if (old && old !== p && p.fileKind && !matches(old, location(p))) {
        changes.push({ id: p.id, before: location(old), after: location(p) })
      }
    }
    if (changes.length) {
      const state = fileOperations(commit)
      state.undo.push(changes)
      if (state.undo.length > 50) state.undo.shift()
      state.redo.length = 0
    }
    return next
  })
}

export function undoFiles(commit: Commit, redo = false) {
  const history = fileOperations(commit)
  const from = redo ? history.redo : history.undo
  const to = redo ? history.undo : history.redo
  return commit(w => {
    const changes = from.at(-1)
    if (!changes) return w
    const edits = new Map(changes.map(c => [c.id, c]))
    let count = 0
    const pages = w.pages.map(p => {
      const c = edits.get(p.id)
      if (!c) return p
      if (!p.fileKind || !matches(p, redo ? c.before : c.after)) throw new Error('文件已变化，无法撤销或重做')
      count++
      const patch = redo ? c.after : c.before
      const blocks = p.fileKind === 'file' && patch.title !== p.title ? [{ ...p.blocks[0], text: patch.title }] : p.blocks
      return revisePage(p, { ...p, ...patch, blocks })
    })
    const visible = accessiblePages(pages)
    const folders = new Set(visible.filter(p => p.fileKind === 'folder').map(p => p.id))
    const names = new Map<string, number>()
    const key = (p: Page) => JSON.stringify([p.parentId, p.title.normalize('NFC').toLowerCase()])
    for (const p of visible) if (p.fileKind) names.set(key(p), (names.get(key(p)) ?? 0) + 1)
    if (count !== changes.length) throw new Error('文件已变化，无法撤销或重做')
    for (const p of pages) {
      if (!edits.has(p.id)) continue
      if (!p.deleted && p.parentId && !folders.has(p.parentId)) throw new Error('目标文件夹已变化')
      if (!p.deleted && names.get(key(p)) !== 1) throw new Error('已存在同名文件或文件夹')
    }
    from.pop()
    to.push(changes)
    return { ...w, pages }
  })
}

// 永久删除或移出空间后，整批失效的操作不能挡住其他文件的撤销。
export function forgetFiles(commit: Commit, ids: Set<string>) {
  const state = sessions.get(commit)
  if (!state || !ids.size) return
  const valid = (batch: Change[]) => !batch.some(({ id, before, after }) =>
    ids.has(id) || (before.parentId && ids.has(before.parentId)) || (after.parentId && ids.has(after.parentId)))
  state.undo = state.undo.filter(valid)
  state.redo = state.redo.filter(valid)
  state.clipboard = state.clipboard.filter(id => !ids.has(id))
}
