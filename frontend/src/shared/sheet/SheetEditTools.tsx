import { ChevronDown, CirclePlus, PaintRoller, Redo2, Undo2 } from 'lucide-react'
import { useTranslation } from '../i18n'

export type SheetInsertion = 'row-above' | 'row-below' | 'column-left' | 'column-right'

export function SheetEditTools({ undo, redo, enabled, painting, togglePainter, insert, rowCount, columnCount }: {
  undo?: () => void; redo?: () => void; enabled: boolean; painting: boolean
  togglePainter: () => void; insert: (direction: SheetInsertion) => void
  rowCount: number; columnCount: number
}) {
  const t = useTranslation()
  return <div className="sheet-history-tools sheet-edit-tools">
    <div className="sheet-undo-pair">
      <button type="button" title={t('撤销')} aria-label={t('撤销')} disabled={!undo}
        onMouseDown={event => event.preventDefault()} onClick={undo}><Undo2 size={16} aria-hidden="true" /></button>
      <button type="button" title={t('重做')} aria-label={t('重做')} disabled={!redo}
        onMouseDown={event => event.preventDefault()} onClick={redo}><Redo2 size={16} aria-hidden="true" /></button>
    </div>
    <button type="button" className="sheet-caption-tool" title={painting ? t('选择目标单元格，按 Esc 取消') : t('格式刷')}
      aria-label={t('格式刷')} aria-pressed={painting} disabled={!enabled}
      onMouseDown={event => event.preventDefault()} onClick={togglePainter}>
      <PaintRoller size={17} aria-hidden="true" /><span>{t('格式刷')}</span>
    </button>
    <label className="sheet-caption-tool sheet-insert-tool" title={t('插入')}>
      <span className="sheet-insert-icon"><CirclePlus size={17} aria-hidden="true" /><ChevronDown size={10} aria-hidden="true" /></span>
      <span>{t('插入')}</span>
      <select aria-label={t('插入')} value="" onChange={event => insert(event.currentTarget.value as SheetInsertion)}>
        <option disabled value="">{t('插入')}</option>
        <option value="row-above">{rowCount > 1 ? t('在上方插入 {0} 行', rowCount) : t('在上方插入行')}</option>
        <option value="row-below">{rowCount > 1 ? t('在下方插入 {0} 行', rowCount) : t('在下方插入行')}</option>
        <option value="column-left">{columnCount > 1 ? t('在左侧插入 {0} 列', columnCount) : t('在左侧插入列')}</option>
        <option value="column-right">{columnCount > 1 ? t('在右侧插入 {0} 列', columnCount) : t('在右侧插入列')}</option>
      </select>
    </label>
  </div>
}
