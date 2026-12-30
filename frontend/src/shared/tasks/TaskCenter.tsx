import './tasks.css'
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type DragEvent } from 'react'
import { CalendarDays, CheckCheck, ChevronRight, Flag, Folder, FolderPlus, Inbox, ListTodo, Pencil, Plus, Repeat2, Search, Sun, ListChecks, FileText } from 'lucide-react'
import { dateKey, revisePage, titleOf, type Page, type ProjectSpace, type Workspace } from '../data/model'
import { useTranslation } from '../i18n'
import { getLocale } from '../i18n/locale'
import { PageGlyph } from '../ui/primitives'
import type { ProjectSession } from '../workspace/spaces/spaces'
import {
  editTask,
  independentTask,
  matches,
  moveList,
  newList,
  newListFolder,
  pageTasks,
  removeRecord,
  reorder,
  smart,
  taskId,
  taskIndex,
  weekDates,
  type Task,
} from './tasks'
import { TaskCheck, TaskDetails, ListEditor, ListOptions } from './TaskDetails'

const filters = {
  all: [ListTodo, '全部待办'],
  inbox: [Inbox, '收集箱'],
  today: [Sun, '今天'],
  week: [CalendarDays, '最近 7 天'],
  important: [Flag, '重要'],
  done: [CheckCheck, '已完成'],
} as const
const formatDate = (day: string) =>
  new Date(day + 'T12:00:00').toLocaleDateString(getLocale(), { month: 'short', day: 'numeric', weekday: 'short' })
type Props = {
  session: ProjectSession
  spaces: ProjectSpace[]
  getSession: (id: string) => Promise<ProjectSession>
  initial?: { id: string }
  today: string
  open: (task: Task) => void
  report: () => void
}
function save(session: ProjectSession, change: (w: Workspace) => Workspace, report: () => void) {
  void session.commit(change).catch(report)
}

function OtherToday({
  space,
  today,
  getSession,
  report,
}: Pick<Props, 'today' | 'getSession' | 'report'> & { space: ProjectSpace }) {
  const [peer, set] = useState<ProjectSession>()
  useEffect(() => {
    let live = true
    void getSession(space.id).then(
      (s) => {
        if (live) set(s)
      },
      () => {
        if (live) report()
      },
    )
    return () => {
      live = false
    }
  }, [space.id, getSession])
  return peer && <PeerToday session={peer} name={space.name} today={today} report={report} />
}

function PeerToday({ session, name, today, report }: Pick<Props, 'session' | 'today' | 'report'> & { name: string }) {
  const { workspace } = useSyncExternalStore(session.subscribe, session.snapshot)
  const { tasks, listIds } = useMemo(() => taskIndex(workspace.pages), [workspace.pages])
  const due = tasks.filter((task) => matches(task, 'today', today, today, listIds))
  return due.length ? (
    <>
      <h3>{name}</h3>
      {due.map((task) => (
        <div key={task.id} className="task-row">
          <TaskCheck task={task} toggle={() => save(session, (w) => editTask(w, task, { checked: true }), report)} />
          <span className="task-name">{task.item.text}</span>
          <small>
            {task.data.due} {task.data.time}
          </small>
        </div>
      ))}
    </>
  ) : null
}

// 分组标题与待办各占一行。只裁剪渲染范围，排序、拖放和计数仍使用完整分组。
const rowHeight = 42
const buffer = 16
type TaskRowsProps = {
  groups: Map<string, Task[]>
  today: string
  jump?: { id: string }
  renderRow: (task: Task, rows: Task[]) => React.ReactNode
  children: React.ReactNode
}

function TaskRows({ groups, today, jump, renderRow, children }: TaskRowsProps) {
  const t = useTranslation()
  const container = useRef<HTMLDivElement>(null)
  const [first, setFirst] = useState(0)
  const [capacity, setCapacity] = useState(24)
  const entries = [...groups]
  const total = entries.reduce((n, [name, rows]) => n + rows.length + Number(!!name), 0)
  const large = total > 120
  useLayoutEffect(() => {
    if (!large) return
    const node = container.current!
    const resize = () => setCapacity(Math.ceil(node.clientHeight / rowHeight))
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(node)
    return () => observer.disconnect()
  }, [large])
  useLayoutEffect(() => {
    if (!jump || !large) return
    let offset = 0
    for (const [name, rows] of entries) {
      if (name) offset++
      const index = rows.findIndex(task => task.id === jump.id)
      if (index >= 0) {
        const node = container.current!
        node.scrollTop = (offset + index) * rowHeight - node.clientHeight / 2
        setFirst(Math.floor(node.scrollTop / rowHeight))
        break
      }
      offset += rows.length
    }
  }, [jump])
  const start = large ? Math.max(0, Math.min(first, total - capacity) - buffer) : 0
  const end = large ? Math.min(total, start + capacity + buffer * 2) : total
  let offset = 0
  return (
    <div className="task-rows" ref={container} onScroll={large ? e => setFirst(Math.floor(e.currentTarget.scrollTop / rowHeight)) : undefined}>
      <section style={large ? { height: total * rowHeight, paddingTop: start * rowHeight, overflowAnchor: 'none' } : undefined}>
        {entries.map(([group, rows]) => {
          const header = offset
          const base = offset + Number(!!group)
          offset = base + rows.length
          if (offset <= start || header >= end) return null
          return (
            <Fragment key={group}>
              {group && header >= start && (
                <h3 className={group === 'late' ? 'danger' : ''}>
                  {group === 'late' ? t('已逾期') : group === today ? t('今天') : formatDate(group)}
                </h3>
              )}
              {rows.slice(Math.max(0, start - base), end - base).map(task => renderRow(task, rows))}
            </Fragment>
          )
        })}
      </section>
      {children}
    </div>
  )
}

export default function TaskCenter({ session, initial, spaces, today, getSession, open, report }: Props) {
  const t = useTranslation()
  const { workspace } = useSyncExternalStore(session.subscribe, session.snapshot)
  const index = useMemo(() => taskIndex(workspace.pages), [workspace.pages])
  const { tasks, lists, listIds, folders, children } = index
  const [collapsed, collapse] = useState(new Set<string>())
  const [view, setView] = useState('all')
  const [selected, select] = useState<string>()
  const activeRow = useRef<HTMLDivElement>(null)
  const [query, search] = useState('')
  const [tag, filter] = useState('')
  const [draft, setDraft] = useState('')
  const [editor, edit] = useState<Page>()
  const editing = editor && (listIds.has(editor.id) || children.has(editor.id))
  const [others, include] = useState(false)
  const [drag, dragging] = useState<{ task?: Task; list?: Page }>()
  const [over, mark] = useState<string>()
  const days = weekDates(today)
  const byId = new Map(lists.map((p) => [p.id, p]))
  const list = byId.get(view)
  const active = list || smart.some((x) => x === view) ? view : 'all'
  const current = tasks.find((task) => task.id === selected)
  const title = list ? titleOf(list) : t(filters[active as keyof typeof filters][1])
  const tags = [...new Set(tasks.flatMap((task) => task.data.tags ?? []))]
  const selectedTag = tags.includes(tag) ? tag : ''
  const inView = (task: Task, id: string) => matches(task, id, today, days[6], listIds)
  const needle = query.trim().toLowerCase()
  const visible = tasks.filter(
    (task) =>
      inView(task, active) &&
      (!selectedTag || task.data.tags?.includes(selectedTag)) &&
      (!needle ||
        [task.item.text, task.data.notes, ...(task.data.tags ?? []), ...(task.data.steps?.map((s) => s.text) ?? [])]
          .join(' ')
          .toLowerCase()
          .includes(needle)),
  )
  const groups = new Map<string, Task[]>()
  if (active === 'done')
    visible.sort((a, b) => (b.data.completedAt ?? b.page.updatedAt).localeCompare(a.data.completedAt ?? a.page.updatedAt))
  if (active === 'today') visible.sort((a, b) => Number(a.data.due === today) - Number(b.data.due === today))
  if (active === 'week') visible.sort((a, b) => a.data.due!.localeCompare(b.data.due!))
  for (const task of visible) {
    const group =
      active === 'week'
        ? task.data.due!
        : active === 'today'
          ? task.data.due! < today
            ? 'late'
            : today
          : active === 'done'
            ? dateKey(new Date(task.data.completedAt ?? task.page.updatedAt))
            : ''
    if (!groups.has(group)) groups.set(group, [])
    groups.get(group)!.push(task)
  }
  const [completion, setCompletion] = useState<{ before: Task; after: Task; record: Page }>()
  useEffect(() => {
    if (!completion) return
    const timer = window.setTimeout(() => setCompletion(undefined), 5000)
    return () => window.clearTimeout(timer)
  }, [completion])
  function toggleTask(task: Task) {
    commit((w) => {
      const result = editTask(w, task, { checked: !task.item.checked })
      if (task.data.repeat && result.pages.length > w.pages.length) {
        const page = result.pages.find(p => p.id === task.page.id)!
        const after = pageTasks(page).find(t => t.id === task.id)!
        setCompletion({ before: task, after, record: result.pages.at(-1)! })
      }
      return result
    })
  }
  function commit(change: (w: Workspace) => Workspace) {
    save(session, change, report)
  }
  function choose(id: string) {
    setView(id)
    select(undefined)
    search('')
    filter('')
  }
  // 每次搜索跳转都重新定位，包括已在待办页时再次打开同一条结果。
  useLayoutEffect(() => {
    if (!initial) return
    const task = tasks.find((task) => task.id === initial.id)
    if (!task) return report()
    choose(task.item.checked ? 'done' : 'all')
    select(task.id)
    const frame = requestAnimationFrame(() => activeRow.current?.scrollIntoView({ block: 'nearest' }))
    return () => cancelAnimationFrame(frame)
  }, [initial])
  function toggleFolder(id: string, hide: boolean) {
    collapse((previous) => {
      const next = new Set(previous)
      if (hide) next.add(id)
      else next.delete(id)
      return next
    })
  }
  function dropList(parentId: string | null, targetId?: string) {
    const source = drag?.list
    if (!source) return
    commit((w) => moveList(w, source.id, parentId, targetId))
    if (parentId) toggleFolder(parentId, false)
  }
  function finish() {
    dragging(undefined)
    mark(undefined)
  }
  function zone(id: string, action: () => void, enabled = true) {
    return {
      'data-over': over === id || undefined,
      onDragLeave(e: DragEvent) {
        if (over === id && !e.currentTarget.contains(e.relatedTarget as Node | null)) mark(undefined)
      },
      onDragOver(e: DragEvent) {
        if (!drag || !enabled) return
        e.preventDefault()
        mark(id)
      },
      onDrop(e: DragEvent) {
        if (!drag || !enabled) return
        e.preventDefault()
        action()
        finish()
      },
    }
  }
  const counts = new Map<string, number>()
  for (const task of tasks) {
    for (const id of smart) if (inView(task, id)) counts.set(id, (counts.get(id) ?? 0) + 1)
    const id = task.data.listId
    if (id && !task.item.checked && listIds.has(id)) counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  function nav(id: string, label: string, custom?: Page) {
    const Icon = custom ? null : filters[id as keyof typeof filters][0]
    const count = counts.get(id) ?? 0
    return (
      <button
        key={id}
        data-view={id}
        data-nested={custom?.parentId ? true : undefined}
        aria-current={active === id ? 'page' : undefined}
        onClick={() => choose(id)}
        draggable={!!custom}
        onDragStart={(e) => {
          e.dataTransfer.setData('text/plain', label)
          dragging({ list: custom })
        }}
        onDragEnd={finish}
        {...zone(
          id,
          () => {
            const { task, list: source } = drag!
            if (source && custom) dropList(custom.parentId, custom.id)
            if (task && id === 'done') return toggleTask(task)
            if (task)
              commit((w) =>
                editTask(
                  w,
                  task,
                  id === 'today'
                    ? { due: today }
                    : id === 'important'
                      ? { priority: 'high' }
                      : { listId: custom?.id },
                ),
              )
          },
          drag?.list ? !!custom : !!custom || ['inbox', 'today', 'important', 'done'].includes(id),
        )}
      >
        {Icon ? (
          <Icon size={16} />
        ) : (
          <span style={{ color: 'var(--text-' + custom?.listColor + ')' }}>
            <PageGlyph icon={custom!.icon} />
          </span>
        )}
        <span>{label}</span>
        {count > 0 && <small>{count}</small>}
      </button>
    )
  }
  const cross = active === 'today' && spaces.length > 1
  return (
    <section
      className="task-center"
      onClick={(e) => {
        if (!current || editor || !(e.target instanceof Element)) return
        if (e.target.matches('.task-center, .task-center > nav, .task-main, .task-main > header, .task-rows, .task-rows > section')) {
          select(undefined)
        }
      }}
    >
      <nav>
        {smart.map((id) => nav(id, t(filters[id][1])))}
        <h4 {...zone('root', () => dropList(null), !!drag?.list)}>
          <span>{t('我的清单')}</span>
          <button className="icon-button" title={t('新建文件夹')} onClick={() => edit(newListFolder(''))}>
            <FolderPlus size={15} />
          </button>
          <button className="icon-button" title={t('新建清单')} onClick={() => edit(newList(''))}>
            <Plus size={16} />
          </button>
        </h4>
        {folders.map((folder) => {
          const hidden = collapsed.has(folder.id)
          return (
            <Fragment key={folder.id}>
              <div className="task-folder" {...zone(folder.id, () => dropList(folder.id), !!drag?.list)}>
                <button aria-expanded={!hidden} onClick={() => toggleFolder(folder.id, !hidden)}>
                  <ChevronRight size={13} />
                  <Folder size={15} />
                  <span>{titleOf(folder)}</span>
                </button>
                <button className="icon-button" title={t('编辑文件夹')} onClick={() => edit(folder)}>
                  <Pencil size={13} />
                </button>
                <button className="icon-button" title={t('新建清单')} onClick={() => edit(newList('', folder.id))}>
                  <Plus size={15} />
                </button>
              </div>
              {!hidden && children.get(folder.id)?.map((p) => nav(p.id, titleOf(p), p))}
            </Fragment>
          )
        })}
        {children.get(null)?.map((p) => nav(p.id, titleOf(p), p))}
      </nav>
      <section className="task-main">
        <header>
          <h2>{title}</h2>
          <select className="task-switch" aria-label={t('清单')} value={active} onChange={(e) => {
            const folder = folders.find((p) => p.id === e.target.value)
            if (folder) edit(folder)
            else choose(e.target.value)
          }}>
            {smart.map((id) => (
              <option key={id} value={id}>
                {t(filters[id][1])}
              </option>
            ))}
            <ListOptions groups={index} manage />
          </select>
          <button className="icon-button task-switch" title={t('新建文件夹')} onClick={() => edit(newListFolder(''))}>
            <FolderPlus size={16} />
          </button>
          <button className="icon-button task-switch" title={t('新建清单')} onClick={() => edit(newList(''))}>
            <Plus size={16} />
          </button>
          {list && (
            <button title={t('编辑清单')} className="icon-button" onClick={() => edit(list)}>
              <Pencil size={15} />
            </button>
          )}
          <label className="task-search">
            <Search size={14} />
            <input type="search" placeholder={t('搜索待办')} value={query} onChange={(e) => search(e.target.value)} />
          </label>
          {!!tags.length && (
            <select aria-label={t('标签')} value={selectedTag} onChange={(e) => filter(e.target.value)}>
              <option value="">{t('全部标签')}</option>
              {tags.map((tag) => (
                <option key={tag}>{tag}</option>
              ))}
            </select>
          )}
        </header>
        {cross && (
          <label className="task-cross">
            <input type="checkbox" checked={others} onChange={(e) => include(e.target.checked)} />
            {t('显示其他空间的今日待办')}
          </label>
        )}
        {active !== 'done' && (
          <form
            className="task-create"
            onSubmit={(e) => {
              e.preventDefault()
              if (!draft.trim()) return
              const page = independentTask(draft.trim(), {
                listId: list?.id,
                rank: (tasks.at(-1)?.data.rank ?? 0) + 1024,
                due: active === 'today' || active === 'week' ? today : undefined,
                priority: active === 'important' ? 'high' : undefined,
                tags: selectedTag ? [selectedTag] : [],
              })
              commit((w) => ({ ...w, pages: [...w.pages, page] }))
              setDraft('')
              search('')
              select(taskId(page.id, page.blocks[0].id))
            }}
          >
            <button title={t('添加待办')}>
              <Plus size={18} />
            </button>
            <input placeholder={t('添加待办')} value={draft} onChange={(e) => setDraft(e.target.value)} />
            {draft.trim() && <button>{t('添加')}</button>}
          </form>
        )}
        <TaskRows
          key={JSON.stringify([active, needle, selectedTag])}
          groups={groups}
          today={today}
          jump={initial?.id === selected ? initial : undefined}
          renderRow={(task, rows) => {
            const { id, page, item, data } = task
            const steps = data.steps ?? []
            const label = data.listId && byId.get(data.listId)
            return (
              <div
                key={id}
                ref={id === selected ? activeRow : undefined}
                className="task-row"
                data-active={id === selected || undefined}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData('text/plain', item.text)
                  dragging({ task })
                }}
                onDragEnd={finish}
                {...zone(
                  id,
                  () => {
                    const from = drag!.task!
                    if (!rows.includes(from)) {
                      commit((w) => editTask(w, from, { due: data.due }))
                      return
                    }
                    const ranks = reorder(
                      rows,
                      from,
                      task,
                      rows.indexOf(from) < rows.indexOf(task),
                      (r) => r.data.rank ?? 0,
                    )
                    commit((w) => {
                      for (const [row, rank] of ranks) w = editTask(w, row, { rank })
                      return w
                    })
                  },
                  !!drag?.task && active !== 'done' && drag.task !== task,
                )}
              >
                <TaskCheck task={task} toggle={() => toggleTask(task)} />
                <button className="task-line" onClick={() => select(selected === id ? undefined : id)}>
                  <span className="task-name">{item.text || t('未命名待办')}</span>
                  {data.tags?.length ? <small className="task-tag">#{data.tags[0]}</small> : null}
                  {!!steps.length && (
                    <small>
                      <ListChecks size={13} />
                      {steps.filter((s) => s.done).length}/{steps.length}
                    </small>
                  )}
                  {label && !list && <small className="task-list-label">{titleOf(label)}</small>}
                  {data.due && (
                    <small className={data.due < today && !item.checked ? 'danger' : ''}>
                      {data.repeat && <Repeat2 size={13} aria-label={t('重复')} />}
                      {data.due === today ? t('今天') : data.due.slice(5)} {data.time}
                    </small>
                  )}
                </button>
                {!page.taskRecord && (
                  <button className="icon-button" title={titleOf(page)} onClick={() => open(task)}>
                    <FileText size={14} />
                  </button>
                )}
              </div>
            )
          }}
        >
          {!visible.length && !(cross && others && !query && !selectedTag) && (
            <p>{query || selectedTag ? t('没有匹配的待办') : t('暂无待办')}</p>
          )}
          {cross &&
            others &&
            !query &&
            !selectedTag &&
            spaces
              .filter((s) => s.id !== session.spaceId)
              .map((space) => (
                <OtherToday key={space.id} space={space} getSession={getSession} today={today} report={report} />
              ))}
        </TaskRows>
      </section>
      {current && (
        <TaskDetails
          key={current.id}
          task={current}
          groups={index}
          close={() => select(undefined)}
          source={() => open(current)}
          update={(patch) => patch.checked !== undefined ? toggleTask(current) : commit((w) => editTask(w, current, patch))}
          remove={(detach) => {
            commit((w) => editTask(w, current, detach ? 'detach' : 'remove'))
            select(undefined)
          }}
        />
      )}
      {completion && tasks.some(task => task.item === completion.after.item) && (
        <div className="toast" role="status">
          <span>{t('本次已完成，下次 {0}', completion.after.data.due!)}</span>
          <button className="soft-button" onClick={() => {
            const { before, after, record } = completion
            setCompletion(undefined)
            commit(w => {
              if (!w.pages.includes(record) || !w.pages.find(p => p.id === after.page.id)?.blocks.includes(after.item)) return w
              return editTask(removeRecord(w, record), after, before.data)
            })
          }}>{t('撤销')}</button>
        </div>
      )}
      {editor && (
        <ListEditor
          list={editor}
          folders={folders}
          close={() => edit(undefined)}
          save={(draft) => {
            commit((w) => {
              // 编辑期间文件夹可能被另一台设备删除，此时清单回到顶层。
              const parentId = w.pages.some((p) => p.id === draft.parentId && p.taskRecord === 'folder')
                ? draft.parentId : null
              if (!editing) return { ...w, pages: [...w.pages, { ...draft, parentId }] }
              const { title, icon, listColor } = draft
              const pages = w.pages.map((p) => p.id === editor.id
                ? revisePage(p, { ...p, title, icon, listColor, parentId })
                : p)
              return { ...w, pages }
            })
            if (draft.parentId) toggleFolder(draft.parentId, false)
            if (draft.taskRecord === 'list') choose(draft.id)
          }}
          remove={
            editing
              ? () => {
                  commit((w) => removeRecord(w, editor))
                  if (editor.taskRecord === 'list') choose('inbox')
                }
              : undefined
          }
        />
      )}
    </section>
  )
}
