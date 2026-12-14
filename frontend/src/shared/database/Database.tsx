import { useTranslation, getLocale } from '../i18n'
import { useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { ArrowDownUp, ArrowUpRight, CalendarDays, ChevronLeft, ChevronRight, Columns3, Ellipsis, FileText, Filter, ListPlus, Paintbrush, Plus, Redo2, Table2, Undo2, X } from 'lucide-react'
import { dateKey, key, titleOf, type Cell, type Database as DatabaseModel, type DatabaseViewSettings, type Field, type FieldKind, type Page, type Row, type View } from '../data/model'
import { cellFormatStyle } from '../data/cell-format'
import { CellFormatTools } from '../ui/CellFormatTools'
import { fieldFormat, useFieldFormatHistory } from './field-format'
import { Modal } from '../ui/primitives'
import type { OpenPage } from '../workspace/navigation/tabs'
import './database-workspace.css'

type DatabaseProps = {
  database: DatabaseModel; pages: Page[]; update: (apply: (database: DatabaseModel) => DatabaseModel) => void
  open: OpenPage; add: (values?: Record<string, Cell>) => void
  settings?: DatabaseViewSettings; updateSettings?: (patch: Partial<DatabaseViewSettings>) => void
  standalone?: boolean
  rename: (id: string, title: string) => void
}

const views = [
  { id: 'table', label: '表格', Icon: Table2 },
  { id: 'board', label: '看板', Icon: Columns3 },
  { id: 'calendar', label: '日历', Icon: CalendarDays },
] as const

const fieldKinds: { value: FieldKind; label: string }[] = [
  { value: 'text', label: '文本' }, { value: 'select', label: '单选' },
  { value: 'multi_select', label: '多选' }, { value: 'person', label: '人员' },
  { value: 'number', label: '数字' }, { value: 'date', label: '日期' },
  { value: 'checkbox', label: '复选框' }, { value: 'url', label: '网址' },
]

export function CellEditor({ field, value, change }: { field: Field; value?: Cell; change: (value: Cell) => void }) {
  const t = useTranslation()
  if (field.kind === 'checkbox') {
    return <input aria-label={field.name} type="checkbox" checked={value === true} onChange={event => change(event.target.checked)} />
  }
  if (field.kind === 'multi_select') {
    const values = String(value ?? '').split(',').map(part => part.trim()).filter(Boolean)
    return <select multiple className="cell-select" aria-label={field.name} value={values}
      onChange={event => change(Array.from(event.target.selectedOptions, option => option.value).join(', '))}>
      {[...new Set([...(field.options ?? []), ...values])].map(option => <option key={option}>{option}</option>)}
    </select>
  }
  if (field.kind === 'select') {
    const options = Array.from(new Set([...(field.options ?? []), ...(value ? [String(value)] : [])]))
    return <select className={`cell-select tone-${value ? options.indexOf(String(value)) % 5 : 'empty'}`} aria-label={field.name} value={String(value ?? '')} onChange={event => change(event.target.value)}>
      <option value="">{t('空')}</option>
      {options.map(option => <option value={option} key={option}>{option}</option>)}
    </select>
  }
  return <input className="cell-input" aria-label={field.name} type={field.kind === 'date' || field.kind === 'number' ? field.kind : 'text'}
    step={field.kind === 'number' ? 'any' : undefined}
    value={String(value ?? '')} placeholder="—" onChange={event => change(field.kind === 'number' && event.target.value !== '' ? event.target.valueAsNumber : event.target.value)} />
}

function FieldForm({ field, close, commit }: { field?: Field; close: () => void; commit: (field: Field) => void }) {
  const t = useTranslation()
  const [name, setName] = useState(field?.name ?? '')
  const [kind, setKind] = useState<FieldKind>(field?.kind ?? 'text')
  const [options, setOptions] = useState(field?.options?.join('\n') ?? '')
  function save(event: FormEvent) {
    event.preventDefault()
    if (!name.trim()) return
    commit({ id: field?.id ?? key(), name: name.trim(), kind, ...(kind === 'select' || kind === 'multi_select' ? {
      options: Array.from(new Set(options.split('\n').map(value => value.trim()).filter(Boolean))),
    } : {}) })
  }
  return <Modal title={field ? t('编辑字段') : t('添加字段')} close={close}>{dismiss => <>
    <form className="form-stack" onSubmit={save}>
      <label>{t('字段名')}<input autoFocus required value={name} onChange={event => setName(event.target.value)} placeholder={t('例如：优先级')} /></label>
      <label>{t('字段类型')}<select value={kind} onChange={event => setKind(event.target.value as FieldKind)} disabled={!!field}>
        {fieldKinds.map(item => <option key={item.value} value={item.value}>{t(item.label)}</option>)}
      </select></label>
      {(kind === 'select' || kind === 'multi_select') && <label>{t('选项，每行一个')}<textarea value={options} onChange={event => setOptions(event.target.value)} rows={4} /></label>}
      <div className="modal-actions"><button type="button" className="soft-button" onClick={dismiss}>{t('取消')}</button><button className="primary" type="submit">{t('保存字段')}</button></div>
    </form>
  </>}</Modal>
}

export function DatabaseView({ database, pages, update, open, add, rename, settings = database, updateSettings, standalone }: DatabaseProps) {
  const t = useTranslation()
  const [fieldForm, setFieldForm] = useState<Field | 'new'>()
  const [panel, setPanel] = useState<'filter' | 'sort' | 'format'>()
  const [selectedField, selectField] = useState('')
  const activeField = database.fields.some(field => field.id === selectedField) ? selectedField : ''
  const activeFormat = fieldFormat(database, activeField)
  const fieldHistory = useFieldFormatHistory(database, update)
  const hasFormat = standalone && settings.view === 'table'
  const formatButton = useRef<HTMLButtonElement>(null)
  const formatting = hasFormat && panel === 'format'
  const queryId = useId()
  const filterButton = useRef<HTMLButtonElement>(null)
  const sortButton = useRef<HTMLButtonElement>(null)
  const filter = settings.filter ?? { field: 'title', text: '' }
  const sort = settings.sort ?? { field: '', direction: 'asc' }
  const [month, setMonth] = useState(() => {
    const date = new Date()
    return new Date(date.getFullYear(), date.getMonth(), 1)
  })
  const [drag, setDrag] = useState<string>()
  const [movingRow, setMovingRow] = useState<string>()
  const [over, setOver] = useState<string>()
  const [animateTabs, setAnimateTabs] = useState(false)
  const byId = new Map(pages.map(page => [page.id, page]))
  const groupFields = database.fields.filter(field => field.kind === 'select')
  const dateFields = database.fields.filter(field => field.kind === 'date')
  const groupField = groupFields.find(field => field.id === settings.groupField) ?? groupFields[0]
  const dateField = dateFields.find(field => field.id === settings.dateField) ?? dateFields[0]
  const compare = new Intl.Collator(getLocale(), { numeric: true, sensitivity: 'base' })
  const value = (row: Row, field: string) => field === 'title' ? titleOf(byId.get(row.pageId)) : String(row.values[field] ?? '')
  const rows = database.rows.filter(row => byId.has(row.pageId) && value(row, filter.field).toLowerCase().includes(filter.text.trim().toLowerCase()))
  if (sort.field) {
    const numeric = database.fields.some(field => field.id === sort.field && field.kind === 'number')
    const direction = sort.direction === 'asc' ? 1 : -1
    rows.sort((left, right) => {
      if (!numeric) return compare.compare(value(left, sort.field), value(right, sort.field)) * direction
      const a = value(left, sort.field).trim()
      const b = value(right, sort.field).trim()
      const hasA = !!a && Number.isFinite(Number(a))
      const hasB = !!b && Number.isFinite(Number(b))
      if (!hasA || !hasB) return Number(hasB) - Number(hasA)
      return (Number(a) - Number(b)) * direction
    })
  }

  function changeCell(rowId: string, fieldId: string, cell: Cell) {
    update(current => ({ ...current, rows: current.rows.map(row => row.pageId === rowId ? { ...row, values: { ...row.values, [fieldId]: cell } } : row) }))
  }

  function configure(patch: Partial<DatabaseViewSettings>) {
    if (updateSettings) updateSettings(patch)
    else update(current => ({ ...current, ...patch }))
  }

  function closeQuery() {
    const trigger = panel === 'format' ? formatButton : panel === 'filter' ? filterButton : sortButton
    setPanel(undefined)
    trigger.current?.focus()
  }

  function changeView(view: View, pointer: boolean) {
    if (settings.view === view) return
    setAnimateTabs(pointer)
    configure({ view })
    setPanel(undefined)
  }

  function trackColumn(target: EventTarget | null) {
    const id = target instanceof Element ? target.closest<HTMLElement>('[data-field-id]')?.dataset.fieldId : undefined
    if (id !== undefined && id !== selectedField) selectField(id)
  }

  function formatShortcut(event: KeyboardEvent<HTMLElement>) {
    if (!hasFormat || (!formatting && event.target !== formatButton.current) || event.defaultPrevented || event.altKey || event.nativeEvent.isComposing
      || event.keyCode === 229 || !(event.metaKey || event.ctrlKey)) return
    if (!(event.target instanceof Element) || !event.currentTarget.contains(event.target) ||
      event.target.closest('input, textarea, .records-table select, [contenteditable="true"], dialog')) return
    const shortcut = event.key.toLowerCase()
    if (shortcut !== 'z' && !(shortcut === 'y' && event.ctrlKey)) return
    const action = event.shiftKey || shortcut === 'y' ? fieldHistory.redo : fieldHistory.undo
    if (action) {
      event.preventDefault()
      event.stopPropagation()
      selectField(action())
    }
  }

  function card(row: Row) {
    return <div className="record-card-row" key={row.pageId}><button className={`record-card ${drag === row.pageId ? 'card-dragging' : ''}`} draggable={settings.view === 'board'} onDragStart={event => {
      event.dataTransfer.setData('text/plain', row.pageId)
      event.dataTransfer.effectAllowed = 'move'
      setDrag(row.pageId)
    }} onDragEnd={() => { setDrag(undefined); setOver(undefined) }} onClick={event => open(row.pageId, event)}>
      <FileText size={14} /><span>{titleOf(byId.get(row.pageId))}</span><ArrowUpRight size={13} className="card-arrow" />
    </button>{database.view === 'board' && groupField && <button type="button" className="icon-button record-move" aria-label={t('移动记录：{0}', titleOf(byId.get(row.pageId)))} title={t('移动到分组')}
      onClick={() => setMovingRow(row.pageId)}><Ellipsis size={16} /></button>}</div>
  }

  const filterFields = <><option value="title">{t('名称')}</option>{database.fields.map(field => <option key={field.id} value={field.id}>{field.name}</option>)}</>
  const firstDay = new Date(month.getFullYear(), month.getMonth(), 1 - (month.getDay() + 6) % 7)
  const viewIndex = views.findIndex(view => view.id === settings.view)

  const fieldStyles = new Map(database.fields.filter(field => field.format).map(field => [field.id, cellFormatStyle(field.format)]))
  return <section className="database" data-standalone={standalone || undefined} aria-label={t('多维表格视图')} onKeyDown={formatShortcut}>
    <div className="database-toolbar">
      <div className="view-tabs" role="group" aria-label={t('切换视图')}>
        {viewIndex >= 0 && <span className={`view-selection ${animateTabs ? 'view-selection-moving' : ''}`} aria-hidden="true"
          style={{ transform: `translateX(${viewIndex * 100}%)` }} />}
        {views.map(({ id, label, Icon }) => <button key={id} className={settings.view === id ? 'selected' : ''} aria-pressed={settings.view === id}
          aria-label={t(label)} title={t(label)} onClick={event => changeView(id, event.detail > 0)}><Icon size={15} /><span>{t(label)}</span></button>)}
      </div>
      <div className="database-actions">
        {hasFormat && <button ref={formatButton} type="button" className={`tool-button ${formatting ? 'active' : ''}`}
          aria-label={t('字段格式')} title={t('字段格式')} aria-expanded={!!formatting} aria-controls={formatting ? queryId : undefined}
          onClick={event => {
            event.currentTarget.focus({ preventScroll: true })
            setPanel(formatting ? undefined : 'format')
          }}><Paintbrush size={15} /><span>{t('字段格式')}</span></button>}
        <button ref={filterButton} className={`tool-button ${filter.text || panel === 'filter' ? 'active' : ''}`} aria-label={t('筛选')} title={t('筛选')}
          aria-expanded={panel === 'filter'} aria-controls={panel === 'filter' ? queryId : undefined}
          onClick={() => setPanel(panel === 'filter' ? undefined : 'filter')}><Filter size={15} /><span>{t('筛选')}</span></button>
        <button ref={sortButton} className={`tool-button ${sort.field || panel === 'sort' ? 'active' : ''}`} aria-label={t('排序')} title={t('排序')}
          aria-expanded={panel === 'sort'} aria-controls={panel === 'sort' ? queryId : undefined}
          onClick={() => setPanel(panel === 'sort' ? undefined : 'sort')}><ArrowDownUp size={15} /><span>{t('排序')}</span></button>
        {standalone && <button type="button" className="tool-button" aria-label={t('添加字段')} title={t('添加字段')}
          onClick={() => setFieldForm('new')}><ListPlus size={16} /><span>{t('添加字段')}</span></button>}
        <button className="primary" title={t('新增记录')} aria-label={standalone ? t('新增记录') : undefined}
          onClick={() => add()}><Plus size={16} /><span>{standalone ? t('新增记录') : t('新增')}</span></button>
      </div>
    </div>
    {formatting && <div className="database-format-panel" id={queryId} role="group" aria-label={t('字段格式')}
      onKeyDown={event => { if (event.key === 'Escape' && !event.defaultPrevented && !event.nativeEvent.isComposing && !event.currentTarget.querySelector('[aria-expanded="true"]')) closeQuery() }}>
      <select className="database-format-target" aria-label={t('应用到字段')} title={t('应用到字段')} value={activeField}
        onChange={event => selectField(event.target.value)}>
        <option value="">{t('名称')}</option>
        {database.fields.map(field => <option key={field.id} value={field.id}>{field.name}</option>)}
      </select>
      <CellFormatTools format={activeFormat ?? {}} onChange={patch => fieldHistory.change(activeField, patch)} />
      <div className="database-format-history">
        <button type="button" className="icon-button" aria-label={t('撤销格式')} title={t('撤销格式')} disabled={!fieldHistory.undo}
          onClick={() => fieldHistory.undo && selectField(fieldHistory.undo())}><Undo2 size={15}/></button>
        <button type="button" className="icon-button" aria-label={t('重做格式')} title={t('重做格式')} disabled={!fieldHistory.redo}
          onClick={() => fieldHistory.redo && selectField(fieldHistory.redo())}><Redo2 size={15}/></button>
      </div>
    </div>}
    {(panel === 'filter' || panel === 'sort') && <div className="database-query" id={queryId} onKeyDown={event => {
      if (event.key === 'Escape' && !event.nativeEvent.isComposing && event.keyCode !== 229) {
        event.stopPropagation()
        closeQuery()
      }
    }}>
      {panel === 'filter' ? <>
        <label><span>{t('筛选字段')}</span><select value={filter.field} onChange={event => configure({ filter: { ...filter, field: event.target.value } })}>{filterFields}</select></label>
        <input aria-label={t('筛选内容')} placeholder={t('包含…')} value={filter.text} onChange={event => configure({ filter: { ...filter, text: event.target.value } })} />
        {!!filter.text && <button className="tool-button" onClick={() => configure({ filter: undefined })}>{t('清除筛选')}</button>}
      </> : <>
        <label><span>{t('排序字段')}</span><select value={sort.field} onChange={event => configure({ sort: { ...sort, field: event.target.value } })}><option value="">{t('无')}</option>{filterFields}</select></label>
        <select aria-label={t('排序方向')} value={sort.direction} onChange={event => configure({ sort: { ...sort, direction: event.target.value === 'desc' ? 'desc' : 'asc' } })}><option value="asc">{t('升序')}</option><option value="desc">{t('降序')}</option></select>
      </>}
      <button className="icon-button" title={t('关闭设置')} onClick={closeQuery}><X size={15} /></button>
    </div>}
    {settings.view === 'table' && <div className="table-scroll" data-workspace-scroll={standalone ? 'table' : undefined}>
      <table className="records-table" onFocusCapture={hasFormat ? event => trackColumn(event.target) : undefined}
        onClickCapture={hasFormat ? event => trackColumn(event.target) : undefined}>
        <thead><tr><th scope="col" data-field-id="" data-format-target={formatting && activeField === '' || undefined}>{t('名称')}</th>
          {database.fields.map(field => <th scope="col" key={field.id} data-field-id={field.id} data-format-target={formatting && activeField === field.id || undefined}><button title={t('编辑字段 {0}', field.name)} onClick={() => setFieldForm(field)}>{field.name}<Ellipsis size={14} /></button></th>)}
          {!standalone && <th scope="col"><button className="icon-button" title={t('添加字段')} onClick={() => setFieldForm('new')}><Plus size={16} /></button></th>}
        </tr></thead>
        <tbody>{rows.map(row => <tr key={row.pageId}>
          <th scope="row" data-field-id="" data-field-format={database.titleFormat ? '' : undefined} style={database.titleFormat && cellFormatStyle(database.titleFormat)}><div className="record-title-cell">
            <input key={byId.get(row.pageId)?.title} className="cell-input" aria-label={t('记录名称')} placeholder={titleOf(byId.get(row.pageId))}
              defaultValue={byId.get(row.pageId)?.title ?? ''} onBlur={event => {
                if (event.currentTarget.value !== (byId.get(row.pageId)?.title ?? '')) rename(row.pageId, event.currentTarget.value)
              }} onKeyDown={event => {
                if (event.nativeEvent.isComposing || event.keyCode === 229) return
                if (event.key === 'Escape') event.currentTarget.value = byId.get(row.pageId)?.title ?? ''
                if (event.key === 'Enter' || event.key === 'Escape') event.currentTarget.blur()
              }} />
            <button className="icon-button" type="button" title={t('打开记录')} aria-label={t('打开记录')}
              onClick={event => open(row.pageId, event)}><ArrowUpRight size={14} /></button>
          </div></th>
          {database.fields.map(field => <td key={field.id} data-field-id={field.id} data-field-format={field.format ? '' : undefined}
            data-format-ink={field.format?.color || field.format?.fill ? '' : undefined} style={fieldStyles.get(field.id)}>
            <CellEditor field={field} value={row.values[field.id]} change={next => changeCell(row.pageId, field.id, next)} /></td>)}
          {!standalone && <td />}
        </tr>)}</tbody>
      </table>
      {!standalone && <button className="table-add" onClick={() => add()}><Plus size={15} />{t('新增记录')}</button>}
    </div>}
    {settings.view === 'board' && (groupField ? <>
      <label className="view-specific">{t('分组')}<select value={groupField.id} onChange={event => configure({ groupField: event.target.value })}>
        {groupFields.map(field => <option key={field.id} value={field.id}>{field.name}</option>)}
      </select></label>
      <div className="board" data-workspace-scroll={standalone ? 'board' : undefined}>
        {Array.from(new Set([...(groupField.options ?? []), ...rows.map(row => String(row.values[groupField.id] ?? '')), ''])).map((group, index) => {
          const inGroup = rows.filter(row => String(row.values[groupField.id] ?? '') === group)
          return <section className={`board-column ${over === group ? 'column-hover' : ''}`} key={group} onDragOver={event => {
            if (!drag) return
            event.preventDefault()
            event.dataTransfer.dropEffect = 'move'
            setOver(group)
          }} onDragLeave={event => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(previous => previous === group ? undefined : previous)
          }} onDrop={event => {
            if (!drag) return
            event.preventDefault()
            changeCell(drag, groupField.id, group)
            setDrag(undefined)
            setOver(undefined)
          }}>
            <header><span className={`status-chip tone-${index % 5}`}>{group || t('未分组')}</span><span>{inGroup.length}</span></header>
            {inGroup.map(card)}
            <div className="board-drop-line" aria-hidden="true" />
            <button className="table-add" onClick={() => add({ [groupField.id]: group })}><Plus size={15} />{t('新增')}</button>
          </section>
        })}
      </div>
    </> : <div className="db-empty">{t('看板需要单选字段。')}<button className="soft-button" onClick={() => setFieldForm('new')}>{t('添加字段')}</button></div>)}
    {settings.view === 'calendar' && (dateField ? <>
      <div className="calendar-toolbar">
        <button className="icon-button" title={t('上个月')} onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}><ChevronLeft size={16} /></button>
        <strong>{month.toLocaleDateString(getLocale(), { year: 'numeric', month: 'long' })}</strong>
        <button className="icon-button" title={t('下个月')} onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}><ChevronRight size={16} /></button>
        <label className="view-specific">{t('日期字段')}<select value={dateField.id} onChange={event => configure({ dateField: event.target.value })}>
          {dateFields.map(field => <option key={field.id} value={field.id}>{field.name}</option>)}
        </select></label>
      </div>
      <div className="calendar-scroll" data-workspace-scroll={standalone ? 'calendar' : undefined}><div className="calendar">
        {[t('周一'), t('周二'), t('周三'), t('周四'), t('周五'), t('周六'), t('周日')].map(day => <div className="calendar-day-name" key={day}>{day}</div>)}
        {Array.from({ length: 42 }, (_, index) => {
          const date = new Date(firstDay.getFullYear(), firstDay.getMonth(), firstDay.getDate() + index)
          const id = dateKey(date)
          return <div key={id} className={`calendar-cell ${date.getMonth() !== month.getMonth() ? 'other-month' : ''}`}>
            <div className="calendar-day-heading"><span className={id === dateKey(new Date()) ? 'today' : ''}>{date.getDate()}</span><button className="icon-button" title={t('在 {0} 新增记录', id)} onClick={() => add({ [dateField.id]: id })}><Plus size={13} /></button></div>
            {rows.filter(row => row.values[dateField.id] === id).map(card)}
          </div>
        })}
      </div></div>
    </> : <div className="db-empty">{t('日历需要日期字段。')}<button className="soft-button" onClick={() => setFieldForm('new')}>{t('添加字段')}</button></div>)}
    <div className="database-footer">{t('{0} 条记录', rows.length)}</div>
    {movingRow && groupField && <Modal title={t('移动到分组')} presentation="sheet" fitContent close={() => setMovingRow(undefined)}>
      <p className="modal-description">{titleOf(byId.get(movingRow))}</p>
      <div className="touch-action-list">{Array.from(new Set([...(groupField.options ?? []), ...database.rows.map(row => String(row.values[groupField.id] ?? '')), ''])).map(group =>
        <button type="button" key={group} aria-pressed={String(database.rows.find(row => row.pageId === movingRow)?.values[groupField.id] ?? '') === group}
          onClick={() => { changeCell(movingRow, groupField.id, group); setMovingRow(undefined) }}>{group || t('未分组')}</button>)}</div>
    </Modal>}
    {fieldForm && <FieldForm field={fieldForm === 'new' ? undefined : fieldForm} close={() => setFieldForm(undefined)} commit={field => {
      update(current => ({ ...current, fields: fieldForm === 'new' ? [...current.fields, field] : current.fields.map(item => item.id === field.id ? { ...item, ...field } : item) }))
      setFieldForm(undefined)
    }} />}
  </section>
}
