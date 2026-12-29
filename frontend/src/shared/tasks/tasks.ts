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

export function taskIndex(pages: Page[]) {
  const visible = accessiblePages(pages, true)
  const lists = visible.filter((p) => p.taskRecord === 'list').sort((a, b) => (a.listRank ?? 0) - (b.listRank ?? 0))
  const listIds = new Set(lists.map((p) => p.id))
  const tasks = visible.flatMap(pageTasks).sort((a, b) => (a.data.rank ?? 0) - (b.data.rank ?? 0))
  return { lists, listIds, tasks }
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

export function newList(title: string): Page {
  return { ...newPage(null, title, 'clipboard'), taskRecord: 'list', listColor: 'blue', blocks: [], listRank: Date.now() }
}

export function editTask(w: Workspace, target: Task, patch: TaskChange | 'remove' | 'detach'): Workspace {
  const page = w.pages.find((p) => p.id === target.page.id && !p.deleted)
  const item = page?.blocks.find((b) => b.id === target.item.id && b.kind === 'todo' && b.task)
  if (!page || !item?.task) return w
  if (patch === 'remove' && page.taskRecord) return removeRecord(w, page)
  let next: Block
  if (typeof patch === 'string') {
    next = { ...item, task: undefined }
  } else {
    const { text = item.text, checked = item.checked, ...data } = patch
    const task = { ...item.task, ...data }
    if (checked !== item.checked) task.completedAt = checked ? now() : undefined
    if (!task.due) task.time = undefined
    next = { ...item, text, checked, task, colors: shiftTextColors(item.colors, item.text, text) }
  }
  const changed = { ...page, blocks: page.blocks.map((b) => (b === item ? next : b)) }
  const updated = revisePage(page, page.taskRecord ? { ...changed, title: next.text } : keepPreviousPageVersion(page, changed))
  const pages = w.pages.map((p) => (p === page ? updated : p))
  if (patch === 'detach') pages.push(independentTask(item.text, item.task, item.checked))
  return { ...w, pages }
}

// 清单消失后任务按未归类处理，避免删除清单时批量重写用户的文档。
export function removeRecord(w: Workspace, record: Page) {
  const page = w.pages.find((p) => p.id === record.id && p.taskRecord)
  if (!page) return w
  return {
    ...w,
    pages: w.pages.filter((p) => p !== page),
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
