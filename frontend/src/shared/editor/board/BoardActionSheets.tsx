import { useState, type FormEvent } from 'react'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from 'lucide-react'
import type { BoardBox } from '../../data/board'
import { useTranslation } from '../../i18n'
import { Modal } from '../../ui/primitives'

type Command = { label: string; disabled?: boolean; run: () => void }
const directions = [
  { Icon: ArrowLeft, x: -1, y: 0, label: '向左移动' },
  { Icon: ArrowUp, x: 0, y: -1, label: '向上移动' },
  { Icon: ArrowDown, x: 0, y: 1, label: '向下移动' },
  { Icon: ArrowRight, x: 1, y: 0, label: '向右移动' },
]
export function BoardActionsSheet({ commands, multiple, toggleMultiple, proportional, toggleProportional, snap, toggleSnap, canMove, nudge, close }: {
  commands: Command[]; multiple: boolean; toggleMultiple: () => void; proportional: boolean; toggleProportional: () => void
  snap: boolean; toggleSnap: () => void; canMove: boolean; nudge: (x: number, y: number) => void; close: () => void
}) {
  const t = useTranslation()
  const [step, setStep] = useState(1)
  return <Modal title={t('画板操作')} presentation="sheet" fitContent close={close} className="board-actions-dialog">{dismiss => <>
    <div className="touch-action-list board-command-grid">{commands.map(command => <button type="button" key={command.label} disabled={command.disabled}
      onClick={() => { dismiss(); command.run() }}>{t(command.label)}</button>)}</div>
    <div className="board-touch-options">
      <label><input type="checkbox" checked={multiple} onChange={toggleMultiple} />{t('逐个多选')}</label>
      <p>{t('开启后点按元素可加入或移出选区，也可以从空白处拖框选择。')}</p>
      <label><input type="checkbox" checked={proportional} onChange={toggleProportional} />{t('保持缩放比例')}</label>
      <label><input type="checkbox" checked={snap} onChange={toggleSnap} />{t('旋转吸附到 15°')}</label>
    </div>
    <fieldset className="board-nudge" disabled={!canMove}><legend>{t('微调位置')}</legend>
      <label>{t('步长')}<select value={step} onChange={event => setStep(Number(event.target.value))}><option value={1}>1 px</option><option value={10}>10 px</option></select></label>
      {directions.map(({ Icon, x, y, label }) => <button type="button" key={label} aria-label={t(label)} onClick={() => nudge(x * step, y * step)}><Icon size={20} /></button>)}
    </fieldset>
  </>}</Modal>
}

export function BoardPropertiesSheet({ shape, save, close }: { shape: BoardBox; save: (shape: BoardBox) => void; close: () => void }) {
  const t = useTranslation()
  const [value, setValue] = useState({ x: shape.x, y: shape.y, width: shape.width, height: shape.height, rotation: shape.rotation ?? 0 })
  const [ratio, setRatio] = useState(shape.kind === 'image')
  function submit(event: FormEvent, done: () => void) {
    event.preventDefault()
    if (Object.values(value).some(number => !Number.isFinite(number)) || value.width < 1 || value.height < 1) return
    save({ ...shape, ...value })
    done()
  }
  return <Modal title={t('尺寸与位置')} presentation="sheet" fitContent close={close} className="board-properties-dialog">{dismiss => <>
    <form className="form-stack" onSubmit={event => submit(event, dismiss)}>
      <div className="board-property-grid">{(['x', 'y', 'width', 'height', 'rotation'] as const).map(field => <label key={field}>
        {t(({ x: '水平位置', y: '垂直位置', width: '宽度', height: '高度', rotation: '旋转角度' })[field])}
        <input type="number" inputMode="decimal" step="any" required min={field === 'width' || field === 'height' ? 1 : undefined}
          value={Number.isNaN(value[field]) ? '' : value[field]} onChange={event => {
            const next = event.target.valueAsNumber
            setValue(previous => ({ ...previous, [field]: next, ...(ratio && Number.isFinite(next) && next > 0 && (field === 'width' || field === 'height')
              ? { [field === 'width' ? 'height' : 'width']: next * (field === 'width' ? shape.height / shape.width : shape.width / shape.height) } : {}) }))
          }} />
      </label>)}</div>
      <label className="board-ratio"><input type="checkbox" checked={ratio} onChange={event => setRatio(event.target.checked)} />{t('保持缩放比例')}</label>
      <div className="modal-actions"><button type="button" className="soft-button" onClick={dismiss}>{t('取消')}</button><button type="submit" className="primary">{t('应用')}</button></div>
    </form>
  </>}</Modal>
}
