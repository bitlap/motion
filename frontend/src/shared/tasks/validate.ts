import { isTextColor, type TaskData, type Workspace } from '../data/model'
import { validRepeat } from './repeat'

function valid(data: TaskData) {
  return (
    !!data &&
    typeof data === 'object' &&
    !Array.isArray(data) &&
    (data.reminderMinutes === undefined || (Number.isInteger(data.reminderMinutes) &&
      data.reminderMinutes >= -1 && data.reminderMinutes <= 1440)) &&
    (data.repeat === undefined || validRepeat(data.repeat, data.due)) &&
    (data.listId === undefined || typeof data.listId === 'string') &&
    (data.rank === undefined || Number.isFinite(data.rank)) &&
    (data.priority === undefined || ['high', 'medium', 'low'].includes(data.priority)) &&
    (data.due === undefined ||
      (typeof data.due === 'string' && /^\d{4,}-\d\d-\d\d$/.test(data.due) && Number.isFinite(Date.parse(data.due)))) &&
    (data.time === undefined || (typeof data.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(data.time))) &&
    (data.completedAt === undefined ||
      (typeof data.completedAt === 'string' && Number.isFinite(Date.parse(data.completedAt)))) &&
    (data.notes === undefined || typeof data.notes === 'string') &&
    (data.tags === undefined || (Array.isArray(data.tags) && data.tags.every((tag) => typeof tag === 'string'))) &&
    (data.steps === undefined ||
      (Array.isArray(data.steps) &&
        data.steps.every(
          (step) => step && typeof step.id === 'string' && typeof step.text === 'string' && typeof step.done === 'boolean',
        )))
  )
}

export function validateTasks(w: Workspace) {
  const folderIds = new Set(w.pages.filter((p) => p.taskRecord === 'folder').map((p) => p.id))
  for (const page of w.pages) {
    if (
      page.taskRecord !== undefined &&
      (page.fileKind ||
        page.database ||
        page.sheet ||
        page.id === w.homeId ||
        !(
          (page.taskRecord === 'folder' && page.parentId === null && !page.blocks.length) ||
          (page.taskRecord === 'list' &&
            (page.parentId === null || folderIds.has(page.parentId)) &&
            !page.blocks.length &&
            isTextColor(page.listColor) &&
            Number.isFinite(page.listRank)) ||
          (page.taskRecord === 'item' && page.blocks.length === 1 && page.blocks[0].kind === 'todo' && page.blocks[0].task)
        ))
    ) {
      throw new Error('待办记录无效')
    }
    for (const blocks of [page.blocks, ...(page.versions ?? []).map((v) => v.blocks)]) {
      if (blocks.some((b) => b.task !== undefined && !valid(b.task))) throw new Error('待办内容无效')
    }
  }
}
