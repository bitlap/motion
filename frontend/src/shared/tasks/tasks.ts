import {
  accessiblePages,
  block,
  dateKey,
  newPage,
  now,
  revisePage,
  type Block,
  type Page,
  type TaskData,
  type Workspace,
} from '../data/model'
import { keepPreviousPageVersion } from '../data/page-versions'
import { shiftTextColors } from '../editor/text/text-colors'
import { mergeDeletionPages, pageFingerprint } from '../sync/deletions'
import { bytesToHex } from '@noble/hashes/utils.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { nextDue, validRepeat } from './repeat'

export const TASKS_ID = 'motion-tasks-root'
export const taskId = (page: string, id: string) => JSON.stringify([page, id])
export type Task = { id: string; page: Page; item: Block; data: TaskData }
export type TaskChange = TaskData & { text?: string; checked?: boolean }
export const smart = ['all', 'inbox', 'today', 'week', 'important', 'done'] as const

// 一条文档任务的身份由页面和块共同决定。复制页面或同步保留冲突副本时不会互相改写。
const indexed = new WeakMap<Page, Task[]>()
export function pageTasks(page: Page) {
  let tasks = indexed.get(page)
  if (!tasks) {
    tasks = page.blocks.flatMap((item) =>
      item.kind === 'todo' && item.task ? [{ id: taskId(page.id, item.id), page, item, data: item.task }] : [],
    )
    indexed.set(page, tasks)
  }
  return tasks
}

export function listIndex(visible: Page[]) {
  const lists = visible.filter((p) => p.taskRecord === 'list').sort((a, b) => (a.listRank ?? 0) - (b.listRank ?? 0))
  const folders = visible.filter((p) => p.taskRecord === 'folder')
  const children = new Map<string | null, Page[]>([[null, []]])
  for (const folder of folders) children.set(folder.id, [])
  for (const list of lists) (children.get(list.parentId) ?? children.get(null)!).push(list)
  return { lists, folders, children }
}

export function taskIndex(pages: Page[]) {
  const visible = accessiblePages(pages, true)
  const index = listIndex(visible)
  const listIds = new Set(index.lists.map((p) => p.id))
  const tasks = visible.flatMap(pageTasks).sort((a, b) => (a.data.rank ?? 0) - (b.data.rank ?? 0))
  return { ...index, listIds, tasks }
}

export function weekDates(today: string) {
  const date = new Date(today + 'T12:00:00')
  return Array.from({ length: 7 }, () => {
    const day = dateKey(date)
    date.setDate(date.getDate() + 1)
    return day
  })
}

export function matches(task: Task, view: string, today: string, end: string, lists: Set<string>) {
  const { item, data } = task
  if (view === 'done') return !!item.checked
  if (item.checked) return false
  switch (view) {
    case 'all':
      return true
    case 'inbox':
      return !data.listId || !lists.has(data.listId)
    case 'today':
      return !!data.due && data.due <= today
    case 'week':
      return !!data.due && data.due >= today && data.due <= end
    case 'important':
      return data.priority === 'high'
    default:
      return data.listId === view
  }
}

export function independentTask(text: string, data: TaskData, checked = false): Page {
  return { ...newPage(null, text, 'to-do'), taskRecord: 'item', blocks: [{ ...block('todo', text), checked, task: data }] }
}

export function newList(title: string, parentId: string | null = null): Page {
  return { ...newPage(parentId, title, 'clipboard'), taskRecord: 'list', listColor: 'blue', blocks: [], listRank: Date.now() }
}

export function newListFolder(title: string): Page {
  return { ...newPage(null, title, 'folder'), taskRecord: 'folder', blocks: [] }
}

export function moveList(w: Workspace, id: string, parentId: string | null, targetId?: string): Workspace {
  const { lists, children } = listIndex(w.pages)
  const source = lists.find((list) => list.id === id)
  const siblings = children.get(parentId)
  if (!source || !siblings || (source.parentId === parentId && !targetId)) return w
  const target = siblings.find((list) => list.id === targetId)
  const sameFolder = source.parentId === parentId
  const ranks = target
    ? reorder(
        sameFolder ? siblings : [...siblings, source],
        source,
        target,
        sameFolder && siblings.indexOf(source) < siblings.indexOf(target),
        (p) => p.listRank ?? 0,
      )
    : new Map([[source, (siblings.at(-1)?.listRank ?? 0) + 1024]])
  return {
    ...w,
    pages: w.pages.map((p) => ranks.has(p) ? revisePage(p, { ...p, parentId, listRank: ranks.get(p) }) : p),
  }
}

// 原块始终指向下一期，单独保留本期快照。相同任务、相同到期日使用相同标识，
// 完成时间取快照的 updatedAt，避免两台设备仅因勾选时间不同生成冲突副本。
export function advanceTask(pageId: string, item: Block, today = dateKey(new Date())) {
  const data = item.task
  if (item.checked || !data?.repeat || !data.due) return
  const due = nextDue(data.due, data.repeat, today)
  if (!due) return
  const repeat = { ...data.repeat }
  if (repeat.unit === 'month' || repeat.unit === 'year') repeat.anchorDay ??= Number(data.due.slice(-2))
  const seed = JSON.stringify([pageId, item.id, data.due])
  const id = 'occurrence-' + bytesToHex(sha256(new TextEncoder().encode(seed)))
  const record = independentTask(item.text, { ...data, repeat: undefined, completedAt: undefined }, true)
  record.id = id
  record.blocks[0].id = id
  const task = { ...data, due, repeat, completedAt: undefined, steps: data.steps?.map(s => ({ ...s, done: false })) }
  return { next: { ...item, checked: false, task }, record }
}

export function recordOccurrence(w: Workspace, record: Page, undo = false): Workspace {
  // 撤销后再次完成必须避开已有的永久删除标记。
  let id = record.id
  for (let i = 1; w.purgedPages?.[id]; i++) id = record.id + '-' + i
  const existing = w.pages.find(p => p.id === id)
  if (undo) return existing?.blocks === record.blocks ? removeRecord(w, existing) : w
  if (existing) return w
  return { ...w, pages: [...w.pages, { ...record, id }] }
}

export function editTask(w: Workspace, target: Task, patch: TaskChange | 'remove' | 'detach', today?: string): Workspace {
  const page = w.pages.find((p) => p.id === target.page.id && !p.deleted)
  const item = page?.blocks.find((b) => b.id === target.item.id && b.kind === 'todo' && b.task)
  if (!page || !item?.task) return w
  if (patch === 'remove' && page.taskRecord) return removeRecord(w, page)
  let next: Block
  let record: Page | undefined
  if (typeof patch === 'string') {
    next = { ...item, task: undefined }
  } else {
    const { text = item.text, checked = item.checked, ...data } = patch
    const task = { ...item.task, ...data }
    if (task.repeat && !task.due && data.repeat) task.due = today ?? dateKey(new Date())
    if (!task.due) {
      task.time = undefined
      task.reminderMinutes = undefined
      task.repeat = undefined
    } else if (task.repeat && !data.repeat && task.due !== item.task.due) {
      task.repeat = { ...task.repeat, anchorDay: undefined }
    }
    if (task.repeat && !validRepeat(task.repeat, task.due)) return w
    if (checked && !item.checked && target.data.due !== item.task.due) return w
    const changed = { ...item, text, task, colors: shiftTextColors(item.colors, item.text, text) }
    const advance = checked && !item.checked && task.repeat ? advanceTask(page.id, changed, today) : undefined
    if (advance) {
      next = advance.next
      record = advance.record
    } else {
      if (checked !== item.checked) task.completedAt = checked ? now() : undefined
      else if (checked) task.completedAt ??= page.updatedAt
      if (checked) task.repeat = undefined
      next = { ...changed, checked }
    }
  }
  const changed = { ...page, blocks: page.blocks.map((b) => (b === item ? next : b)) }
  const updated = revisePage(page, page.taskRecord ? { ...changed, title: next.text } : keepPreviousPageVersion(page, changed))
  const pages = w.pages.map((p) => (p === page ? updated : p))
  if (patch === 'detach') pages.push(independentTask(item.text, item.task, item.checked))
  const result = { ...w, pages }
  return record ? recordOccurrence(result, record) : result
}

// 清单消失后任务按未归类处理，避免删除清单时批量重写用户的文档。
export function removeRecord(w: Workspace, record: Page) {
  const page = w.pages.find((p) => p.id === record.id && p.taskRecord)
  if (!page) return w
  return {
    ...w,
    pages: w.pages.filter((p) => p !== page).map((p) =>
      page.taskRecord === 'folder' && p.taskRecord === 'list' && p.parentId === page.id
        ? revisePage(p, { ...p, parentId: null })
        : p,
    ),
    purgedPages: mergeDeletionPages(w.purgedPages, { [page.id]: [pageFingerprint(page)] }),
  }
}

// 只写移动项，平级时才需要重新分配间距。
export function reorder<T>(rows: T[], source: T, target: T, after: boolean, rank: (row: T) => number) {
  const result = new Map<T, number>()
  if (source === target || !rows.includes(target) || !rows.includes(source)) return result
  const rest = rows.filter((row) => row !== source)
  const index = rest.indexOf(target) + Number(after)
  const left = index ? rank(rest[index - 1]) : rank(target) - 2048
  const right = index < rest.length ? rank(rest[index]) : rank(target) + 2048
  const middle = (left + right) / 2
  if (left < middle && middle < right) result.set(source, middle)
  else {
    rest.splice(index, 0, source)
    rest.forEach((row, i) => result.set(row, i * 1024))
  }
  return result
}
