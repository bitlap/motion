import { useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent } from 'react'
import { AlignCenter, AlignJustify, AlignLeft, AlignRight, AlignVerticalJustifyStart, AlignVerticalJustifyCenter,
  AlignVerticalJustifyEnd, ALargeSmall, ArrowLeft, ArrowRightToLine, Bold, Check, ChevronDown, Grid2X2, Italic,
  JapaneseYen, MoveRight, PaintBucket, Percent, RemoveFormatting, Strikethrough, Type, Underline, WrapText } from 'lucide-react'
import { cellFontSizes, type CellFormat, type CellFormatPatch } from '../data/cell-format'
import type { SheetBorderPreset } from '../sheet/sheet-formatting'
import { BlockPopover } from '../editor/blocks/BlockPopover'
import { useTranslation } from '../i18n'
import './cell-format-tools.css'

type ColorKey = 'color' | 'fill'
type Props = {
  format: CellFormat
  mixed?: ReadonlySet<keyof CellFormat>
  disabled?: boolean
  onChange: (patch: CellFormatPatch | null) => void
  onBorders?: (preset: SheetBorderPreset) => void
  onDecimalStep?: (step: 1 | -1) => void
}
type Popup = { anchor: HTMLButtonElement; mode: ColorKey | 'all'; compact: boolean; keyboard: boolean }

const fonts = [['sans', '无衬线'], ['serif', '衬线'], ['mono', '等宽']] as const
const alignments = [['left', '左对齐', AlignLeft], ['center', '水平居中对齐', AlignCenter], ['right', '右对齐', AlignRight]] as const
const toggles = [['bold', '粗体', Bold], ['italic', '斜体', Italic], ['underline', '下划线', Underline]] as const
const sheetToggles = [...toggles, ['strike', '删除线', Strikethrough]] as const
const verticalOptions = [['top', '顶端对齐', AlignVerticalJustifyStart], ['middle', '垂直居中', AlignVerticalJustifyCenter], ['bottom', '底端对齐', AlignVerticalJustifyEnd]] as const
const wrapOptions = [['wrap', '自动换行', WrapText], ['clip', '截断文字', ArrowRightToLine], ['overflow', '文字溢出', MoveRight]] as const
const swatches = [
  { name: '黑色', ink: '#242832', darkInk: '#171a22', fill: '#343944', darkFill: '#171a22' },
  { name: '灰色', ink: '#677384', darkInk: '#b4bccd', fill: '#edf0f3', darkFill: '#41495a' },
  { name: '白色', ink: '#ffffff', darkInk: '#ffffff', fill: '#ffffff', darkFill: '#ffffff' },
  { name: '红色', ink: '#b33e54', darkInk: '#ffa3b4', fill: '#f9d5da', darkFill: '#65343e' },
  { name: '橙色', ink: '#a25216', darkInk: '#f1bc88', fill: '#f8dabc', darkFill: '#61412c' },
  { name: '黄色', ink: '#846102', darkInk: '#ebce78', fill: '#f8e9b0', darkFill: '#554b29' },
  { name: '绿色', ink: '#217452', darkInk: '#a0dcb9', fill: '#c9eadb', darkFill: '#2b5142' },
  { name: '青色', ink: '#127383', darkInk: '#91d6df', fill: '#c8eaf1', darkFill: '#2d4c55' },
  { name: '蓝色', ink: '#365eb5', darkInk: '#a3c6ff', fill: '#d4e2fc', darkFill: '#344a71' },
  { name: '紫色', ink: '#7952aa', darkInk: '#d4b9f7', fill: '#e5d8f7', darkFill: '#4c3b64' },
  { name: '粉色', ink: '#ae427e', darkInk: '#f2a7d1', fill: '#f5d4e5', darkFill: '#613853' },
  { name: '棕色', ink: '#86573f', darkInk: '#d9b39b', fill: '#e9d9cc', darkFill: '#55423a' },
] as const

const preserveFocus = (event: MouseEvent<HTMLButtonElement>) => event.preventDefault()

function ColorPalette({ property, value, choose }: { property: ColorKey; value?: string; choose: (color: string | null) => void }) {
  const t = useTranslation()
  const [custom, setCustom] = useState(value || '#677384')
  const dark = document.documentElement.dataset.theme === 'dark'
  const valid = /^#[0-9a-f]{6}$/i.test(custom)
  return <>
    <div className="cell-color-swatches">
      {swatches.map(swatch => {
        const color = property === 'color' ? (dark ? swatch.darkInk : swatch.ink) : (dark ? swatch.darkFill : swatch.fill)
        const active = color.toLowerCase() === value?.toLowerCase()
        return <button key={swatch.name} type="button" className="cell-format-swatch" title={t(swatch.name)} aria-label={t(swatch.name)} aria-pressed={active}
          style={{ backgroundColor: color }} onMouseDown={preserveFocus} onClick={() => choose(color)}>
          {active && <Check size={13} aria-hidden="true" />}
        </button>
      })}
    </div>
    <form className="cell-custom-color" onSubmit={event => {
      event.preventDefault()
      if (valid) choose(custom)
    }}>
      <label className="cell-custom-chip" style={{ backgroundColor: valid ? custom : undefined }} title={t('自定义颜色')}>
        <input type="color" aria-label={t('自定义颜色')} value={valid ? custom : '#677384'} onChange={event => setCustom(event.target.value)} />
      </label>
      <input className="cell-hex-input" aria-label={t('十六进制颜色')} value={custom} maxLength={7}
        spellCheck={false} autoCapitalize="off" onChange={event => setCustom(event.target.value)} />
      <button type="submit" className="cell-format-action" disabled={!valid}>{t('应用')}</button>
    </form>
    <button type="button" className="cell-color-default" onMouseDown={preserveFocus} onClick={() => choose(null)}>
      <RemoveFormatting size={14} aria-hidden="true" />{t(property === 'color' ? '默认文字颜色' : '无填充')}
    </button>
  </>
}

export function CellFormatTools({ format, mixed, disabled = false, onChange, onBorders, onDecimalStep }: Props) {
  const t = useTranslation()
  const root = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const popupId = useId()
  const [compact, setCompact] = useState(false)
  const [popup, setPopup] = useState<Popup>()

  useLayoutEffect(() => {
    const host = root.current?.closest('.sheet-grid, .database') ?? root.current?.parentElement
    if (!host) return
    const measure = () => setCompact(host.clientWidth <= 850)
    measure()
    const resize = new ResizeObserver(measure)
    resize.observe(host)
    return () => resize.disconnect()
  }, [])

  const shown = popup && !disabled && popup.compact === compact ? popup : undefined
  useEffect(() => {
    if (!shown) { setPopup(undefined); return }
    function dismiss(event: Event) {
      const target = event.target
      if (target instanceof Node && !shown?.anchor.contains(target) && !panel.current?.contains(target)) setPopup(undefined)
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.isComposing) {
        event.preventDefault()
        event.stopPropagation()
        setPopup(undefined)
        shown?.anchor.focus({ preventScroll: true })
      }
    }
    document.addEventListener('pointerdown', dismiss, true)
    document.addEventListener('focusin', dismiss)
    document.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('pointerdown', dismiss, true)
      document.removeEventListener('focusin', dismiss)
      document.removeEventListener('keydown', escape, true)
    }
  }, [shown])

  useLayoutEffect(() => {
    if (shown?.keyboard) {
      panel.current?.querySelector<HTMLElement>('select, button[aria-pressed="true"], button:not(:disabled)')?.focus({ preventScroll: true })
    }
  }, [shown])

  function open(event: MouseEvent<HTMLButtonElement>, mode: Popup['mode']) {
    const anchor = event.currentTarget
    if (shown?.mode === mode) { setPopup(undefined); return }
    setPopup({ anchor: compact && shown ? shown.anchor : anchor, mode, compact, keyboard: event.detail === 0 })
  }

  function chooseColor(color: string | null) {
    if (!shown || shown.mode === 'all') return
    const keyboard = shown.keyboard || panel.current?.contains(document.activeElement)
    onChange({ [shown.mode]: color })
    setPopup(undefined)
    if (keyboard) shown.anchor.focus({ preventScroll: true })
  }

  const selectValue = (key: 'font' | 'size' | 'align' | 'vertical' | 'wrap' | 'number') => mixed?.has(key) ? 'mixed' : format[key] ?? ''
  const alignment = alignments.find(([id]) => id === format.align) ?? alignments[0]
  const AlignmentIcon = mixed?.has('align') ? AlignJustify : alignment[2]
  const VerticalIcon = (verticalOptions.find(([id]) => id === format.vertical) ?? verticalOptions[0])[2]
  const WrapIcon = (wrapOptions.find(([id]) => id === format.wrap) ?? wrapOptions[0])[2]
  function numberStyle(value: string) {
    onChange({ number: (value || null) as CellFormatPatch['number'], decimals: null })
  }
  const controls = <>
    <div className="cell-format-segment cell-format-fonts">
      <label className="cell-format-select" title={t('字体')}>
        <select aria-label={t('字体')} disabled={disabled} value={selectValue('font')}
          onChange={event => onChange({ font: (event.target.value || null) as CellFormatPatch['font'] })}>
          {mixed?.has('font') && <option value="mixed" disabled>{t('混合')}</option>}
          <option value="">{t('默认字体')}</option>
          {fonts.map(([value, label]) => <option value={value} key={value}>{t(label)}</option>)}
        </select><ChevronDown size={10} aria-hidden="true" />
      </label>
      <label className="cell-format-select cell-format-size" title={t('字号')}>
        <select aria-label={t('字号')} disabled={disabled} value={selectValue('size')}
          onChange={event => onChange({ size: event.target.value ? Number(event.target.value) : null })}>
          {mixed?.has('size') && <option value="mixed" disabled>—</option>}
          <option value="">{onBorders ? '13' : t('字号')}</option>
          {cellFontSizes.map(size => <option value={size} key={size}>{size}</option>)}
        </select><ChevronDown size={10} aria-hidden="true" />
      </label>
    </div>
    <div className="cell-format-segment cell-format-marks">
      {(onBorders ? sheetToggles : toggles).map(([key, label, Icon]) => <button type="button" key={key} className="cell-format-button" title={t(label)} aria-label={t(label)}
        aria-pressed={mixed?.has(key) ? 'mixed' : !!format[key]} disabled={disabled} onMouseDown={preserveFocus}
        onClick={() => onChange({ [key]: mixed?.has(key) || !format[key] })}><Icon size={16} aria-hidden="true" /></button>)}
    </div>
    <div className="cell-format-segment cell-format-colors">
      {(['color', 'fill'] as const).map(key => {
        const label = t(key === 'color' ? '文字颜色' : '填充颜色')
        const Icon = key === 'color' ? Type : PaintBucket
        return <button key={key} type="button" className="cell-format-button cell-format-color" disabled={disabled} aria-label={label} title={label}
          aria-haspopup="dialog" aria-expanded={shown?.mode === key} aria-controls={shown?.mode === key ? popupId : undefined}
          onMouseDown={preserveFocus} onClick={event => open(event, key)}>
          <Icon size={14} aria-hidden="true" />
          <i aria-hidden="true" data-mixed={mixed?.has(key) || undefined} style={{ backgroundColor: format[key] || (key === 'color' ? 'currentColor' : 'transparent') }} />
        </button>
      })}
      <label className="cell-format-select cell-format-align" title={t('对齐方式')}>
        <AlignmentIcon size={16} aria-hidden="true" /><ChevronDown size={10} aria-hidden="true" />
        <select aria-label={t('对齐方式')} disabled={disabled} value={selectValue('align')}
          onChange={event => onChange({ align: (event.target.value || null) as CellFormatPatch['align'] })}>
          {mixed?.has('align') && <option value="mixed" disabled>{t('混合')}</option>}
          <option value="">{t('默认')}</option>
          {alignments.map(([value, label]) => <option value={value} key={value}>{t(label)}</option>)}
        </select>
      </label>
      <button type="button" className="cell-format-button" disabled={disabled} title={t('清除格式')} aria-label={t('清除格式')}
        onMouseDown={preserveFocus} onClick={() => onChange(null)}><RemoveFormatting size={16} aria-hidden="true" /></button>
    </div>
    {onBorders && <>
      <div className="cell-format-segment cell-format-layout">
        <label className="cell-format-select cell-format-align" title={t('单元格边框')}>
          <Grid2X2 size={15} aria-hidden="true" /><ChevronDown size={10} aria-hidden="true" />
          <select aria-label={t('单元格边框')} value="" disabled={disabled} onChange={event => onBorders(event.target.value as SheetBorderPreset)}>
            <option value="" disabled>{t('单元格边框')}</option>
            <option value="all">{t('所有边框')}</option><option value="outside">{t('外侧边框')}</option><option value="clear">{t('清除边框')}</option>
          </select>
        </label>
        <label className="cell-format-select cell-format-align" title={t('垂直对齐方式')}>
          <VerticalIcon size={15} aria-hidden="true" /><ChevronDown size={10} aria-hidden="true" />
          <select aria-label={t('垂直对齐方式')} value={selectValue('vertical') || 'top'} disabled={disabled}
            onChange={event => onChange({ vertical: event.target.value as CellFormat['vertical'] })}>
            {mixed?.has('vertical') && <option value="mixed" disabled>{t('混合')}</option>}
            {verticalOptions.map(([id, label]) => <option key={id} value={id}>{t(label)}</option>)}
          </select>
        </label>
        <label className="cell-format-select cell-format-align" title={t('文字换行方式')}>
          <WrapIcon size={15} aria-hidden="true" /><ChevronDown size={10} aria-hidden="true" />
          <select aria-label={t('文字换行方式')} value={selectValue('wrap') || 'wrap'} disabled={disabled}
            onChange={event => onChange({ wrap: event.target.value as CellFormat['wrap'] })}>
            {mixed?.has('wrap') && <option value="mixed" disabled>{t('混合')}</option>}
            {wrapOptions.map(([id, label]) => <option key={id} value={id}>{t(label)}</option>)}
          </select>
        </label>
      </div>
      <div className="cell-format-segment cell-format-number-style">
        <label className="cell-format-select" title={t('数字格式')}>
          <select aria-label={t('数字格式')} disabled={disabled} value={selectValue('number')} onChange={event => numberStyle(event.target.value)}>
            {mixed?.has('number') && <option value="mixed" disabled>{t('混合')}</option>}
            <option value="">{t('常规')}</option><option value="number">{t('数值')}</option>
            <option value="currency">{t('人民币')}</option><option value="percent">{t('百分比')}</option><option value="text">{t('纯文本')}</option>
          </select><ChevronDown size={10} aria-hidden="true" />
        </label>
      </div>
      <div className="cell-format-segment cell-format-number-actions">
        {([['currency', '人民币', JapaneseYen], ['percent', '百分比', Percent]] as const).map(([kind, label, Icon]) =>
          <button key={kind} type="button" className="cell-format-button" title={t(label)} aria-label={t(label)} disabled={disabled}
            aria-pressed={mixed?.has('number') ? 'mixed' : format.number === kind} onMouseDown={preserveFocus}
            onClick={() => numberStyle(kind)}><Icon size={15} aria-hidden="true" /></button>)}
        {onDecimalStep && ([[-1, '减少小数位'], [1, '增加小数位']] as const).map(([step, label]) =>
          <button key={step} type="button" className="cell-format-button decimal-step" title={t(label)} aria-label={t(label)}
            disabled={disabled} onMouseDown={preserveFocus} onClick={() => onDecimalStep(step)}>
            <span aria-hidden="true">{step < 0 ? '.0' : '.00'}</span><span aria-hidden="true">{step < 0 ? '←' : '→'}</span>
          </button>)}
      </div>
    </>}
  </>
  const title = t(shown?.mode === 'color' ? '文字颜色' : shown?.mode === 'fill' ? '填充颜色' : '单元格格式')
  return <div ref={root} className="cell-format-tools" data-sheet={onBorders ? true : undefined} data-compact={compact || undefined} role="group" aria-label={t('单元格格式')}>
    {compact ? <button type="button" disabled={disabled} className="cell-format-button cell-format-trigger" title={t('单元格格式')}
      aria-label={t('单元格格式')} aria-haspopup="dialog" aria-expanded={!!shown} aria-controls={shown ? popupId : undefined}
      onMouseDown={preserveFocus} onClick={event => shown ? setPopup(undefined) : open(event, 'all')}><ALargeSmall size={18} aria-hidden="true" /></button> : controls}
    {shown && <BlockPopover anchor={shown.anchor} panel={panel} className="cell-format-popup">
      <div id={popupId} role="dialog" aria-label={title}>
        <div className="cell-format-popup-heading">
          {shown.compact && shown.mode !== 'all' && <button type="button" className="cell-format-button" aria-label={t('返回')}
            onMouseDown={preserveFocus} onClick={event => open(event, 'all')}><ArrowLeft size={15} aria-hidden="true" /></button>}
          {title}
        </div>
        {shown.mode === 'all' ? <div className="cell-format-inspector" data-sheet={onBorders ? true : undefined}>{controls}</div>
          : <ColorPalette key={shown.mode} property={shown.mode} value={format[shown.mode]} choose={chooseColor} />}
      </div>
    </BlockPopover>}
  </div>
}
