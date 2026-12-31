import { useRef, useState } from 'react'
import { ArrowUpRight, Check, FileText, Plus, Trash2, X } from 'lucide-react'
import { key, titleOf, type Page, type TaskData } from '../data/model'
import { textColors } from '../editor/text/text-colors'
import { useTranslation } from '../i18n'
import { Modal, PageGlyph } from '../ui/primitives'
import { AdvanceOptions } from './ReminderSettings'
import { useReminderSettings } from './useTaskReminders'
import { RepeatField } from './RepeatField'
import type { Task, TaskChange, taskIndex } from './tasks'

const icons = ['clipboard', 'book', 'home', 'target', 'star', 'inbox', 'calendar', 'folder'] as const

type ListGroups = Pick<ReturnType<typeof taskIndex>, 'folders' | 'children' | 'listIds'>

export function ListOptions({ groups, manage }: { groups: ListGroups; manage?: boolean }) {
  const t = useTranslation()
  const options = (id: string | null) => groups.children.get(id)?.map((list) => (
    <option key={list.id} value={list.id}>{titleOf(list)}</option>
  ))
  return <>
    {options(null)}
    {groups.folders.map((folder) => (
      <optgroup key={folder.id} label={titleOf(folder)}>
        {options(folder.id)}
        {manage && <option value={folder.id}>{t('编辑文件夹')}</option>}
      </optgroup>
    ))}
  </>
}

export function ListEditor({
  list,
  folders,
  close,
  save,
  remove,
}: {
  list: Page
  folders: Page[]
  close: () => void
  save: (list: Page) => void
  remove?: () => void
}) {
  const t = useTranslation()
  const [draft, set] = useState(list)
  const [confirm, ask] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const folder = list.taskRecord === 'folder'
  const title = folder ? (remove ? t('编辑文件夹') : t('新建文件夹')) : (remove ? t('编辑清单') : t('新建清单'))
  const name = folder ? t('文件夹名称') : t('清单名称')
  return (
    <Modal title={title} close={close} initialFocus={input}>
      <form
        className="form-stack task-config"
        onSubmit={(event) => {
          event.preventDefault()
          if (!draft.title.trim()) return
          save({ ...draft, title: draft.title.trim() })
          close()
        }}
      >
        <input
          ref={input}
          aria-label={name}
          placeholder={name}
          value={draft.title}
          onChange={(e) => set({ ...draft, title: e.target.value })}
        />
        {!folder && folders.length > 0 && (
          <label>
            {t('所属文件夹')}
            <select value={draft.parentId ?? ''} onChange={(e) => set({ ...draft, parentId: e.target.value || null })}>
              <option value="">{t('无文件夹')}</option>
              {folders.map((p) => <option key={p.id} value={p.id}>{titleOf(p)}</option>)}
            </select>
          </label>
        )}
        {!folder && <div style={{ color: 'var(--text-' + draft.listColor + ')' }}>
          {icons.map((icon) => (
            <button
              key={icon}
              type="button"
              aria-label={icon}
              aria-pressed={icon === draft.icon}
              onClick={() => set({ ...draft, icon })}
            >
              <PageGlyph icon={icon} size={19} />
            </button>
          ))}
        </div>}
        {!folder && <div>
          {textColors.map(([color, label]) => (
            <button
              key={color}
              type="button"
              aria-label={t(label)}
              aria-pressed={color === draft.listColor}
              onClick={() => set({ ...draft, listColor: color })}
            >
              <i style={{ background: 'var(--text-' + color + ')' }} />
            </button>
          ))}
        </div>}
        {confirm ? (
          <div className="modal-actions">
            <span>{folder ? t('清单将移回顶层，待办不变') : t('任务将移至收集箱')}</span>
            <button type="button" onClick={() => ask(false)}>
              {t('取消')}
            </button>
            <button
              type="button"
              className="danger"
              onClick={() => {
                remove?.()
                close()
              }}
            >
              {t('确认删除')}
            </button>
          </div>
        ) : (
          <div className="modal-actions">
            {remove && (
              <button type="button" className="danger" onClick={() => ask(true)}>
                {folder ? t('删除文件夹') : t('删除清单')}
              </button>
            )}
            <button type="button" className="soft-button" onClick={close}>
              {t('取消')}
            </button>
            <button type="submit" className="primary" disabled={!draft.title.trim()}>
              {t('保存')}
            </button>
          </div>
        )}
      </form>
    </Modal>
  )
}

export function TaskCheck({ task, toggle }: { task: Task; toggle: () => void }) {
  const t = useTranslation()
  return (
    <button
      className="task-check"
      data-priority={task.data.priority}
      role="checkbox"
      aria-checked={!!task.item.checked}
      aria-label={t('切换待办完成状态')}
      onClick={toggle}
    >
      {task.item.checked && <Check size={12} strokeWidth={3} />}
    </button>
  )
}

export function TaskDetails({
  task,
  groups,
  close,
  source,
  update,
  remove,
}: {
  task: Task
  groups: ListGroups
  close: () => void
  source: () => void
  update: (patch: TaskChange) => void
  remove: (detach: boolean) => void
}) {
  const t = useTranslation()
  const reminders = useReminderSettings()
  const { item, page, data } = task
  const [confirm, ask] = useState(false)
  const [step, setStep] = useState('')
  const [tag, setTag] = useState('')
  const steps = data.steps ?? []
  const tags = data.tags ?? []
  function addTags() {
    if (!tag.trim()) return
    update({ tags: [...new Set([...tags, ...tag.split(/[,，\s#]+/).filter(Boolean)])] })
    setTag('')
  }
  return (
    <aside
      className="task-detail"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.nativeEvent.isComposing) close()
      }}
    >
      <header>
        <TaskCheck task={task} toggle={() => update({ checked: !item.checked })} />
        <span>{item.checked ? t('已完成') : t('待办')}</span>
        <button className="icon-button" title={t('关闭')} onClick={close}>
          <X size={17} />
        </button>
      </header>
      <textarea
        className="task-title"
        aria-label={t('待办标题')}
        placeholder={t('待办标题')}
        rows={2}
        value={item.text}
        onChange={(e) => update({ text: e.target.value })}
      />
      {!page.taskRecord && (
        <button className="task-origin" onClick={source}>
          <FileText size={14} />
          <span>{titleOf(page)}</span>
          <ArrowUpRight size={14} />
        </button>
      )}
      <textarea
        rows={3}
        aria-label={t('备注')}
        placeholder={t('添加备注')}
        value={data.notes ?? ''}
        onChange={(e) => update({ notes: e.target.value })}
      />
      <label>
        {t('清单')}
        <select
          value={data.listId && groups.listIds.has(data.listId) ? data.listId : ''}
          onChange={(e) => update({ listId: e.target.value || undefined })}
        >
          <option value="">{t('收集箱')}</option>
          <ListOptions groups={groups} />
        </select>
      </label>
      <label>
        {t('截止日期')}
        <input type="date" value={data.due ?? ''} onChange={(e) => update({ due: e.target.value || undefined })} />
      </label>
      {data.due && (
        <label>
          {t('截止时间')}
          <input type="time" value={data.time ?? ''} onChange={(e) => update({ time: e.target.value || undefined })} />
        </label>
      )}
      {reminders.enabled && data.due && !item.checked && (
        <label>
          {t('待办提醒')}
          <select value={data.reminderMinutes ?? ''} onChange={event => {
            const value = event.currentTarget.value
            update({ reminderMinutes: value === '' ? undefined : Number(value) })
          }}>
            <option value="">{data.time ? t('跟随默认设置') : t('默认（{0}）', reminders.time)}</option>
            <option value="-1">{t('不提醒')}</option>
            <AdvanceOptions time={data.time ? undefined : reminders.time} />
          </select>
        </label>
      )}
      {!item.checked && <RepeatField data={data} update={update} />}
      <label>
        {t('优先级')}
        <select
          value={data.priority ?? ''}
          onChange={(e) => update({ priority: (e.target.value || undefined) as TaskData['priority'] })}
        >
          <option value="">{t('无')}</option>
          <option value="high">{t('高')}</option>
          <option value="medium">{t('中')}</option>
          <option value="low">{t('低')}</option>
        </select>
      </label>
      <div className="task-tags">
        {tags.map((name) => (
          <button key={name} onClick={() => update({ tags: tags.filter((s) => s !== name) })}>
            #{name}
            <X size={12} />
          </button>
        ))}
        <input
          placeholder={t('添加标签')}
          value={tag}
          onChange={(e) => setTag(e.target.value)}
          onBlur={addTags}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) addTags()
          }}
        />
      </div>
      <h4>
        {t('子任务')}{' '}
        <small>
          {steps.filter((s) => s.done).length} / {steps.length}
        </small>
      </h4>
      {steps.map((s) => (
        <div className="task-step" key={s.id}>
          <input
            type="checkbox"
            aria-label={t('切换待办完成状态')}
            checked={s.done}
            onChange={() => update({ steps: steps.map((x) => (x === s ? { ...x, done: !s.done } : x)) })}
          />
          <input
            aria-label={t('子任务')}
            value={s.text}
            onChange={(e) => update({ steps: steps.map((x) => (x === s ? { ...x, text: e.target.value } : x)) })}
          />
          <button title={t('删除')} onClick={() => update({ steps: steps.filter((x) => x !== s) })}>
            <X size={14} />
          </button>
        </div>
      ))}
      <form
        className="task-step"
        onSubmit={(e) => {
          e.preventDefault()
          if (!step.trim()) return
          update({ steps: [...steps, { id: key(), text: step.trim(), done: false }] })
          setStep('')
        }}
      >
        <button title={t('添加子任务')}>
          <Plus size={16} />
        </button>
        <input value={step} onChange={(e) => setStep(e.target.value)} placeholder={t('添加子任务')} />
      </form>
      <footer>
        {!page.taskRecord && <button onClick={() => remove(true)}>{t('转为独立待办')}</button>}
        {confirm ? (
          <>
            <button onClick={() => ask(false)}>{t('取消')}</button>
            <button className="danger" onClick={() => remove(false)}>
              {t('确认删除')}
            </button>
          </>
        ) : (
          <button className="danger" onClick={() => ask(true)}>
            <Trash2 size={14} />
            {page.taskRecord ? t('删除待办') : t('从待办移除，保留原文')}
          </button>
        )}
      </footer>
    </aside>
  )
}
