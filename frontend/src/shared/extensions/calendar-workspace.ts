import { useEffect, useRef, useState } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { accessiblePages } from '../data/model'
import { editTask, independentTask, pageTasks, type Task } from '../tasks/tasks'
import type { ProjectSession } from '../workspace/spaces/spaces'
import { dateId } from './holiday-schedules'

export type AgendaTask = { id: string; date: string; title: string; time?: string; important: boolean; repeat: boolean }
export type DayAction = {
  kind: 'new' | 'note' | 'done' | 'open'
  date: string
  id?: string
  text?: string
  time?: string
}
type Range = { kind: 'range'; start: string; end: string; number: number; space: string }
export type Agenda = { number: number; space: string; items: AgendaTask[]; error?: boolean }

function validDate(value: string) {
  return /^\d{4}-\d\d-\d\d$/.test(value) && dateId(new Date(value + 'T12:00:00')) === value
}

export function agendaTasks(tasks: Task[], start: string, end: string) {
  return tasks
    .flatMap(({ id, item, data }) =>
      !item.checked && data.due && data.due >= start && data.due <= end
        ? [
            {
              id,
              date: data.due,
              title: item.text.slice(0, 240),
              time: data.time,
              important: data.priority === 'high',
              repeat: !!data.repeat,
            },
          ]
        : [],
    )
    .sort((a, b) => (a.time || '99').localeCompare(b.time || '99') || Number(b.important) - Number(a.important))
}

// 浮窗只接收当前空间可见六周的摘要。所有修改仍在主窗口提交，保留文档版本、重复规则和同步流程。
export function useCalendarWorkspace(
  active: boolean,
  session: ProjectSession,
  open: (task: Task) => void,
  note: (date: string) => void,
) {
  const actions = useRef({ open, note })
  actions.current = { open, note }
  const [range, setRange] = useState<Range>()
  const space = session.spaceId
  useEffect(() => {
    if (!active) {
      setRange(undefined)
      return
    }
    let live = true
    const host = getCurrentWindow()
    const listen = host.listen<Range | (DayAction & { number: number; space: string })>(
      'calendar-action',
      async ({ payload: a }) => {
        if (!live || a.space !== space) return
        if (a.kind === 'range') {
          if (validDate(a.start) && validDate(a.end)) setRange(a)
          return
        }
        if (!validDate(a.date)) return
        try {
          if (a.kind === 'note') {
            actions.current.note(a.date)
            return
          }
          if (a.kind === 'new') {
            if (!a.text?.trim() || (a.time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(a.time))) return
            const item = independentTask(a.text.trim(), { due: a.date, time: a.time || undefined })
            await session.commit((w) => ({ ...w, pages: [...w.pages, item] }))
            return
          }
          const task = accessiblePages(session.snapshot().workspace.pages, true)
            .flatMap(pageTasks)
            .find((item) => item.id === a.id && item.data.due === a.date && !item.item.checked)
          if (!task) return
          if (a.kind === 'open') actions.current.open(task)
          if (a.kind === 'done') await session.commit((w) => editTask(w, task, { checked: true }))
        } catch {
          if (live) void host.emitTo('motion-calendar', 'calendar-tasks', { space, number: a.number, error: true })
        }
      },
    )
    const closed = host.listen('calendar-closed', () => {
      if (live) setRange(undefined)
    })
    return () => {
      live = false
      void listen.then((off) => off())
      void closed.then((off) => off())
    }
  }, [active, session, space])
  useEffect(() => {
    if (!range || !active || range.space !== space) return
    const { start, end, number } = range
    let previous = ''
    function update() {
      const tasks = accessiblePages(session.snapshot().workspace.pages, true).flatMap(pageTasks)
      const items = agendaTasks(tasks, start, end)
      const digest = JSON.stringify(items)
      if (digest === previous) return
      previous = digest
      void getCurrentWindow().emitTo('motion-calendar', 'calendar-tasks', { space, number, items })
    }
    let timer = 0
    update()
    const stop = session.subscribe(() => {
      clearTimeout(timer)
      timer = window.setTimeout(update, 100)
    })
    return () => {
      stop()
      clearTimeout(timer)
    }
  }, [active, range, session, space])
}
