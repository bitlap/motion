import { useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { ArrowDownAZ, ArrowUpAZ, Filter, ListFilter, Palette } from 'lucide-react'
import type { SheetCondition } from '../data/model'
import { applyCellRule, setSheetFilter, sortSheetRows } from './sheet-tools'
import { useTranslation } from '../i18n'
import { Modal } from '../ui/primitives'
import type { MarkdownTable } from '../editor/text/markdown-input'
import type { TableBounds } from './table-range'
import './sheet-data-tools.css'

type Tool = 'filter' | 'sort' | 'condition' | 'options'
const labels = { filter: '筛选', sort: '排序', condition: '条件格式', options: '下拉列表' }
const icons = { filter: Filter, sort: ArrowDownAZ, condition: Palette, options: ListFilter }

export function SheetDataTools({ table, bounds, hidden, columnName, change }: {
  table: MarkdownTable; bounds: TableBounds; hidden: ReadonlySet<number>
  columnName: (index: number) => string; change: (table: MarkdownTable) => void
}) {
  const t = useTranslation()
  const [tool, setTool] = useState<Tool>()
  const [column, setColumn] = useState(0)
  const [value, setValue] = useState('')
  const [operator, setOperator] = useState<SheetCondition['operator']>('contains')
  const [fill, setFill] = useState('#f4c76c')
  const crossRowMerge = !!table.merges?.some(m => m.top !== m.bottom)
  const filterAt = (index: number) => table.filters?.find(f => f.column === index)?.query ?? ''
  const close = () => setTool(undefined)
  function open(which: Tool) {
    const c = bounds.left, cell = table.rows[bounds.top][c]
    setColumn(c)
    setValue(which === 'filter' ? filterAt(c) : which === 'options' ? cell.options?.join('\n') ?? '' : cell.condition?.value ?? '')
    setOperator(cell.condition?.operator ?? 'contains')
    setFill(cell.condition?.fill ?? '#f4c76c')
    setTool(which)
  }
  function apply(next: MarkdownTable) {
    if (table !== next) change(next)
    close()
  }
  function submit(event: FormEvent) {
    event.preventDefault()
    switch (tool) {
      case 'sort': return apply(sortSheetRows(table, column, 'asc'))
      case 'filter': return apply(setSheetFilter(table, column, value))
      case 'condition': return apply(applyCellRule(table, bounds, hidden, { condition: {operator, value, fill} }))
      case 'options': return apply(applyCellRule(table, bounds, hidden, { options: Array.from(new Set(value.split('\n').map(o => o.trim()).filter(Boolean))) }))
    }
  }
  const blocked = crossRowMerge && tool === 'sort'
  const canApply = !blocked && (tool !== 'options' || !!value.trim()) && (tool !== 'condition' || value.trim() !== '' &&
    (operator === 'equals' || operator === 'contains' || Number.isFinite(Number(value))))
  const range = columnName(bounds.left) + (bounds.top + 1) + (bounds.left !== bounds.right || bounds.top !== bounds.bottom
    ? '–' + columnName(bounds.right) + (bounds.bottom + 1) : '')
  return <>
    <div className="sheet-data-tools" role="group" aria-label={t('数据工具')}>
      {(Object.keys(labels) as Tool[]).map(which => {
        const Icon = icons[which]
        return <button key={which} type="button" title={t(labels[which])} aria-label={t(labels[which])} aria-haspopup="dialog"
          className="sheet-data-tool" data-filtered={which === 'filter' && !!table.filters?.length || undefined}
          onMouseDown={e => e.preventDefault()} onClick={() => open(which)}>
          <Icon size={15} aria-hidden="true" /><span>{t(labels[which])}</span>
        </button>
      })}
    </div>
    {tool && createPortal(<Modal title={t(labels[tool])} close={close} fitContent>
      <form className="form-stack sheet-data-form" onSubmit={submit} onKeyDown={event => event.stopPropagation()}>
        {(tool === 'sort' || tool === 'filter') ? <label>{t('数据列')}<select value={column} onChange={e => {
          const c = Number(e.target.value); setColumn(c); if (tool === 'filter') setValue(filterAt(c))
        }}>{table.align.map((_,i) => <option value={i} key={i}>{columnName(i)}{table.rows[0][i].text ? ' · ' + table.rows[0][i].text : ''}</option>)}</select></label>
          : <p className="sheet-rule-range">{t('应用到 {0}', range)}</p>}
        {blocked && <p role="status">{t('请先拆分跨行合并的单元格。')}</p>}
        {tool === 'filter' && crossRowMerge && <p className="sheet-rule-range">{t('跨行合并的记录会一起显示。')}</p>}
        {tool === 'filter' && <label>{t('包含文字')}<input value={value} onChange={e => setValue(e.target.value)} /></label>}
        {tool === 'condition' && <>
          <label>{t('条件')}<select value={operator} onChange={e => setOperator(e.target.value as SheetCondition['operator'])}>
            {(['contains','equals','greater','less'] as const).map((v,i) => <option key={v} value={v}>{t(['包含文字','等于','大于','小于'][i])}</option>)}
          </select></label>
          <label>{t('比较值')}<input value={value} onChange={e => setValue(e.target.value)} /></label>
          <label>{t('匹配时的填充色')}<input type="color" value={fill} onChange={e => setFill(e.target.value)} /></label>
        </>}
        {tool === 'options' && <label>{t('选项（每行一个）')}<textarea rows={5} value={value} onChange={e => setValue(e.target.value)} /></label>}
        {tool === 'sort' && <p className="sheet-rule-range">{t('保留第一行标题，按整行排序。')}</p>}
        <div className="modal-actions">
          {tool === 'filter' && !!table.filters?.length && <button type="button" className="soft-button" onClick={() => apply({...table, filters:undefined})}>{t('清除全部筛选')}</button>}
          {(tool === 'condition' || tool === 'options') && <button type="button" className="soft-button" onClick={() =>
            apply(applyCellRule(table, bounds, hidden, tool === 'condition' ? {condition:undefined} : {options:undefined}))}>{t('清除规则')}</button>}
          {tool === 'sort' && <button type="button" className="soft-button" disabled={!canApply} onClick={() => apply(sortSheetRows(table,column,'desc'))}><ArrowUpAZ size={14}/>{t('降序')}</button>}
          <button type="submit" className="primary" disabled={!canApply}>{tool === 'sort' ? t('升序') : t('应用')}</button>
        </div>
      </form>
    </Modal>, document.body)}
  </>
}
