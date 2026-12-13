import { getLocale, useTranslation } from '../../i18n'
import { useLayoutEffect, useRef, useState } from 'react'
import { Trash2, X } from 'lucide-react'
import { titleOf, type Page } from '../../data/model'
import { Modal, PageGlyph } from '../../ui/primitives'
import { RestoreConflictError, type RestoreDecision } from './restore-pages'

export function TrashPanel({ pages, close, restore, purge }: {
  pages: Page[]; close: () => void; restore: (id: string, decision?: RestoreDecision) => Promise<void>; purge: (ids: string[]) => Promise<void>
}) {
  const t = useTranslation()
  const [target, setTarget] = useState<{ ids: string[]; title?: string }>()
  const [restoring, setRestoring] = useState<{ id: string; conflict: RestoreConflictError }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const cancel = useRef<HTMLButtonElement>(null)
  const clear = useRef<HTMLButtonElement>(null)
  const empty = useRef<HTMLDivElement>(null)
  const opener = useRef<HTMLButtonElement>(null)

  useLayoutEffect(() => {
    if (target || restoring || !opener.current) return
    const next = opener.current.isConnected ? opener.current : clear.current ?? empty.current
    next?.focus({ preventScroll: true })
    opener.current = null
  }, [target, restoring])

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

  async function run(action: () => Promise<void>, confirmed = false, restoreId?: string, completed?: () => void) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await action()
      if (completed) completed()
      else {
        if (confirmed) setTarget(undefined)
        if (restoreId) setRestoring(undefined)
      }
    } catch (failure) {
      if (restoreId && failure instanceof RestoreConflictError) {
        setRestoring({ id: restoreId, conflict: failure })
        if (failure.changed) setError(t('回收站或同名文档已变化，请重新确认。'))
      } else {
        if (restoreId) setRestoring(undefined)
        setError(failure instanceof Error ? failure.message : typeof failure === 'string' ? failure : t('无法更新回收站，请重试'))
      }
    } finally { setBusy(false) }
  }

  return <>
    <Modal presentation="sheet" fitContent className="trash-panel" title={t('回收站')} dismissDisabled={busy || !!target || !!restoring} close={close}>
      {pages.length > 0 ? <div className="trash-list">{pages.map(page => {
        const name = titleOf(page)
        return <div key={page.id}>
          <PageGlyph icon={page.icon} /><span title={name}>{name}</span>
          <button type="button" className="soft-button" disabled={busy} onClick={event => {
            opener.current = event.currentTarget
            void run(() => restore(page.id), false, page.id)
          }}>{t('恢复')}</button>
          <button type="button" className="icon-button destructive-button" title={t('永久删除')} aria-label={t('永久删除 {0}', name)} disabled={busy}
            onClick={event => confirm(event.currentTarget, [page.id], name)}><X size={17} aria-hidden="true" /></button>
        </div>
      })}</div> : <div className="trash-empty" ref={empty} tabIndex={-1}>
        <Trash2 size={28} aria-hidden="true" />
        <p>{t('回收站为空')}</p>
        <span>{t('删除的页面会显示在这里。')}</span>
      </div>}
      {!target && !restoring && error && <p className="form-error" role="alert">{t(error)}</p>}
      {pages.length > 0 && <div className="modal-actions">
        <button ref={clear} type="button" className="soft-button destructive-button" disabled={busy}
          onClick={event => confirm(event.currentTarget, pages.map(page => page.id))}>{t('清空回收站')}</button>
      </div>}
    </Modal>
    {restoring && <Modal presentation="sheet" fitContent title={t('恢复同名文档')} initialFocus={cancel}
      dismissDisabled={busy} close={() => { if (!busy) { setRestoring(undefined); setError('') } }}>{dismiss => <>
      <p className="modal-description">{t('原位置已存在同名文档：{0}。', new Intl.ListFormat(getLocale()).format(
        [...new Set(restoring.conflict.collisions.map(collision => titleOf(collision.page)))]))}</p>
      <p className="modal-description">{t('选择覆盖会将现有同名文档及其子页面移入回收站；保留副本会为恢复的文档生成新名称。')}</p>
      {error && <p className="form-error" role="alert">{t(error)}</p>}
      <div className="modal-actions restore-conflict-actions">
        <button ref={cancel} type="button" className="soft-button" disabled={busy} onClick={dismiss}>{t('取消')}</button>
        <button type="button" className="soft-button destructive-button" disabled={busy} onClick={() =>
          void run(() => restore(restoring.id, { mode: 'overwrite', expected: restoring.conflict.workspace }), false, restoring.id, dismiss)}>{t('覆盖并恢复')}</button>
        <button type="button" className="primary" disabled={busy} onClick={() =>
          void run(() => restore(restoring.id, { mode: 'copy', expected: restoring.conflict.workspace }), false, restoring.id, dismiss)}>{t('保留冲突副本')}</button>
      </div>
    </>}</Modal>}
    {target && <Modal title={target.title ? t('永久删除页面') : t('清空回收站')} className="trash-confirm" dismissDisabled={busy} close={cancelConfirm} initialFocus={cancel} showClose={false}>{dismiss => <>
      <p className="modal-description">{target.title
        ? t('「{0}」及其子页面将永久删除。', target.title)
        : t('所有回收站页面及其子页面将永久删除。')}</p>
      {error && <p className="form-error" role="alert">{t(error)}</p>}
      <div className="modal-actions">
        <button ref={cancel} type="button" className="soft-button" disabled={busy} onClick={dismiss}>{t('取消')}</button>
        <button type="button" className="soft-button destructive-button" disabled={busy} onClick={() => void run(() => purge(target.ids), true, undefined, dismiss)}>
          {busy ? t('正在删除…') : target.title ? t('永久删除') : t('清空回收站')}
        </button>
      </div>
    </>}</Modal>}
  </>
}
