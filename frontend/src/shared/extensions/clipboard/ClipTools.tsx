import { useEffect, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { useTranslation } from '../../i18n'
import { bodyOf, type Clip } from './history'
import { conversions, convert, suggest, type Conversion } from './transform'

export const canDragFile = (c: Clip) => c.kind === 'file' || c.kind === 'image'

// 只在拖过阈值后让 AppKit 接管，保留点击、双击和右键菜单。
export function dragFile(e: ReactPointerEvent, clip: Clip | undefined, fail: () => void) {
  if (!clip || !canDragFile(clip) || e.button !== 0 || (e.target as Element).closest('button')) return
  const { clientX, clientY, pointerId } = e
  const end = () => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', end)
    window.removeEventListener('pointercancel', end)
    window.removeEventListener('blur', end)
  }
  const move = (event: PointerEvent) => {
    if (event.pointerId !== pointerId || !(event.buttons & 1)) return end()
    if (Math.hypot(clientX - event.clientX, clientY - event.clientY) < 5) return
    end()
    void invoke('clipboard_drag', { id: clip.id }).catch(fail)
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', end)
  window.addEventListener('pointercancel', end)
  window.addEventListener('blur', end)
}

export function ClipTools({
  clip,
  direct,
  close,
  copied,
}: {
  clip: Clip
  direct?: boolean
  close: () => void
  copied?: () => void
}) {
  const t = useTranslation()
  const image = clip.kind === 'image'
  const title = image ? t('提取文字') : t('文本转换')
  const [source, setSource] = useState<string>()
  const [mode, select] = useState<Conversion>('pretty')
  const [text, setText] = useState('')
  const [error, fail] = useState('')
  const [busy, lock] = useState(false)
  function transform(value: string, type: Conversion) {
    select(type)
    try {
      setText(convert(value, type))
      fail('')
    } catch {
      setText('')
      fail(t('内容与所选格式不匹配'))
    }
  }
  useEffect(() => {
    let active = true
    const read = image
      ? invoke<string>('clipboard_extract_text', { id: clip.id })
      : bodyOf(clip.id).then((bytes) => new TextDecoder().decode(bytes))
    void read
      .then((value) => {
        if (!active) return
        setSource(value)
        if (!image) transform(value, suggest(value))
        else if (value) setText(value)
        else fail(t('未识别到文字'))
      })
      .catch(() => {
        if (active) fail(t('操作失败，请重试'))
      })
    return () => {
      active = false
    }
  }, [clip.id, image])
  async function submit(copy: boolean) {
    if (!text.trim() || busy) return
    lock(true)
    try {
      if (copy) {
        await invoke('clipboard_copy', { id: clip.id, text })
        copied?.()
      } else await invoke('clipboard_action', { action: { action: 'text', text } })
      close()
    } catch {
      lock(false)
      fail(t('操作失败，请重试'))
    }
  }
  return (
    <div
      className="clip-shade"
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Escape') close()
        if (e.key === 'Enter' && e.metaKey) {
          e.preventDefault()
          void submit(!direct)
        }
      }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="clip-editor clip-convert" role="dialog" aria-label={title}>
        <header>
          <strong>{title}</strong>
          {!image && (
            <select
              aria-label={title}
              value={mode}
              disabled={source === undefined || busy}
              onChange={(e) => transform(source!, e.target.value as Conversion)}
            >
              {Object.entries(conversions).map(([key, label]) => (
                <option key={key} value={key}>
                  {t(label)}
                </option>
              ))}
            </select>
          )}
        </header>
        <textarea
          autoFocus
          aria-label={t('结果')}
          spellCheck={false}
          value={text}
          readOnly={source === undefined || busy}
          placeholder={source === undefined && !error ? t('正在加载…') : ''}
          onChange={(e) => {
            setText(e.target.value)
            fail('')
          }}
        />
        <footer>
          {error && <span role="alert">{error}</span>}
          <button onClick={close}>{t('取消')}</button>
          <button
            className={direct ? '' : 'primary'}
            disabled={busy || !text.trim()}
            onClick={() => void submit(true)}
          >
            {t('复制')}
          </button>
          {direct && (
            <button className="primary" disabled={busy || !text.trim()} onClick={() => void submit(false)}>
              {t('粘贴')}
            </button>
          )}
        </footer>
      </div>
    </div>
  )
}
