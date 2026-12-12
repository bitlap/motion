import { useTranslation } from '../i18n'
import { useLayoutEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { titleOf, type Page } from '../data/model'
import { Modal, PageGlyph } from '../ui/primitives'

export function TrashPanel({ pages, close, restore, purge }: {
  pages: Page[]; close: () => void; restore: (id: string) => Promise<void>; purge: (ids: string[]) => Promise<void>
}) {
  const t = useTranslation()
  const [target, setTarget] = useState<{ ids: string[]; title?: string }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const cancel = useRef<HTMLButtonElement>(null)
  const clear = useRef<HTMLButtonElement>(null)
  const empty = useRef<HTMLParagraphElement>(null)
  const opener = useRef<HTMLButtonElement>(null)

  useLayoutEffect(() => {
    if (target || !opener.current) return
    const next = opener.current.isConnected ? opener.current : clear.current ?? empty.current
    next?.focus({ preventScroll: true })
    opener.current = null
  }, [target])

  function confirm(button: HTMLButtonElement, ids: string[], title?: string) {
    opener.current = button
    setError('')
    setTarget({ ids, title })
  }

  function cancelConfirm() {
    if (busy) return
    setTarget(undefined)
    setError('')
  }

  async function run(action: () => Promise<void>, confirmed = false) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await action()
      if (confirmed) setTarget(undefined)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : typeof failure === 'string' ? failure : t('无法更新回收站，请重试'))
    } finally { setBusy(false) }
  }

  return <>
    <Modal presentation="sheet" fitContent title={t('回收站')} close={() => { if (!busy && !target) close() }}>
      {pages.length > 0 ? <div className="trash-list">{pages.map(page => {
        const name = titleOf(page)
        return <div key={page.id}>
          <PageGlyph icon={page.icon} /><span title={name}>{name}</span>
          <button type="button" className="soft-button" disabled={busy} onClick={() => void run(() => restore(page.id))}>{t('恢复')}</button>
          <button type="button" className="icon-button destructive-button" title={t('永久删除')} aria-label={t('永久删除 {0}', name)} disabled={busy}
            onClick={event => confirm(event.currentTarget, [page.id], name)}><X size={17} aria-hidden="true" /></button>
        </div>
      })}</div> : <p className="quiet-empty" ref={empty} tabIndex={-1}>{t('回收站为空')}</p>}
      {!target && error && <p className="form-error" role="alert">{t(error)}</p>}
      {pages.length > 0 && <div className="modal-actions">
        <button ref={clear} type="button" className="soft-button destructive-button" disabled={busy}
          onClick={event => confirm(event.currentTarget, pages.map(page => page.id))}>{t('清空回收站')}</button>
      </div>}
    </Modal>
    {target && <Modal title={target.title ? t('永久删除页面') : t('清空回收站')} className="trash-confirm" close={cancelConfirm} initialFocus={cancel} showClose={false}>
      <p className="modal-description">{target.title
        ? t('「{0}」及其子页面将永久删除。', target.title)
        : t('所有回收站页面及其子页面将永久删除。')}</p>
      {error && <p className="form-error" role="alert">{t(error)}</p>}
      <div className="modal-actions">
        <button ref={cancel} type="button" className="soft-button" disabled={busy} onClick={cancelConfirm}>{t('取消')}</button>
        <button type="button" className="soft-button destructive-button" disabled={busy} onClick={() => void run(() => purge(target.ids), true)}>
          {busy ? t('正在删除…') : target.title ? t('永久删除') : t('清空回收站')}
        </button>
      </div>
    </Modal>}
  </>
}
