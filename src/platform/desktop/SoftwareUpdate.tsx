import { Channel, invoke } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { useCallback, useEffect, useRef, useState } from 'react'
import { isDesktop } from '../../shared/data/storage'
import { useTranslation } from '../../shared/i18n'
import { Modal } from '../../shared/ui/primitives'

type UpdateOffer = { version: string; currentVersion: string; installable: boolean }
type Progress = { phase: 'downloading'; received: number; total: number | null } | { phase: 'installing' }
type UpdateDialog = { kind: 'checking' | 'current' | 'checkError' }
  | { kind: 'available'; offer: UpdateOffer; error?: string }
  | { kind: 'installing'; offer: UpdateOffer; progress?: Progress }
type PrepareUpdate = (install: () => Promise<void>) => Promise<void>
type UpdateCheck = { mode: 'automatic' | 'manual' | 'dismissed' }

const reminderKey = 'motion-update-reminder'
const reminderDelay = 24 * 60 * 60 * 1000

function isDeferred(version: string) {
  try {
    const reminder = JSON.parse(localStorage.getItem(reminderKey) ?? 'null')
    return reminder?.version === version && typeof reminder.until === 'number' && reminder.until > Date.now()
  } catch { return false }
}

export function useSoftwareUpdate(ready: boolean, prepare: PrepareUpdate) {
  const [dialog, setDialog] = useState<UpdateDialog>()
  const checking = useRef<UpdateCheck>(undefined)
  const installing = useRef(false)
  const started = useRef(false)

  const check = useCallback(async (manual: boolean) => {
    if (!isDesktop || installing.current) return
    if (manual) setDialog({ kind: 'checking' })
    if (checking.current) {
      if (manual) checking.current.mode = 'manual'
      return
    }
    const request: UpdateCheck = { mode: manual ? 'manual' : 'automatic' }
    checking.current = request
    try {
      const offer = await invoke<UpdateOffer | null>('check_motion_update')
      const mode = request.mode
      if (mode === 'dismissed') return
      if (offer && (mode === 'manual' || !isDeferred(offer.version))) setDialog({ kind: 'available', offer })
      else if (mode === 'manual') setDialog({ kind: 'current' })
    } catch {
      if (request.mode === 'manual') setDialog({ kind: 'checkError' })
    } finally { checking.current = undefined }
  }, [])

  useEffect(() => {
    if (!ready || !isDesktop || started.current) return
    started.current = true
    void check(false)
  }, [ready, check])

  useEffect(() => {
    if (!isDesktop) return
    const subscription = getCurrentWindow().listen('motion-check-for-updates', () => void check(true))
      .catch(() => undefined)
    return () => { void subscription.then(unlisten => unlisten?.()) }
  }, [check])

  function dismiss() {
    if (installing.current) return
    if (checking.current?.mode === 'manual') checking.current.mode = 'dismissed'
    setDialog(undefined)
  }

  function remindLater(offer: UpdateOffer) {
    try { localStorage.setItem(reminderKey, JSON.stringify({ version: offer.version, until: Date.now() + reminderDelay })) }
    catch { /* The reminder is dismissed for this session if storage is unavailable. */ }
    dismiss()
  }

  async function install(offer: UpdateOffer) {
    if (installing.current) return
    installing.current = true
    setDialog({ kind: 'installing', offer })
    const progress = new Channel<Progress>()
    progress.onmessage = value => setDialog({ kind: 'installing', offer, progress: value })
    try {
      await prepare(() => invoke('install_motion_update', { version: offer.version, progress }))
    } catch (failure) {
      console.warn('Motion update failed', failure)
      setDialog({ kind: 'available', offer, error: '更新失败，请重试。' })
      installing.current = false
    }
  }

  async function openRelease(offer: UpdateOffer) {
    try { await invoke('open_motion_releases') }
    catch { setDialog({ kind: 'available', offer, error: '无法打开发布页。' }) }
  }

  return {
    check: () => void check(true),
    panel: dialog && <SoftwareUpdateDialog dialog={dialog} dismiss={dismiss} later={remindLater}
      install={offer => void install(offer)} openRelease={offer => void openRelease(offer)} />,
  }
}

function SoftwareUpdateDialog({ dialog, dismiss, later, install, openRelease }: {
  dialog: UpdateDialog; dismiss: () => void; later: (offer: UpdateOffer) => void
  install: (offer: UpdateOffer) => void; openRelease: (offer: UpdateOffer) => void
}) {
  const t = useTranslation()
  const busy = dialog.kind === 'installing'
  const offer = 'offer' in dialog ? dialog.offer : undefined
  const progress = dialog.kind === 'installing' ? dialog.progress : undefined
  const percent = progress?.phase === 'downloading' && progress.total
    ? Math.min(100, Math.floor(progress.received * 100 / progress.total)) : undefined

  return <Modal title={t('软件更新')} close={dismiss} showClose={!busy} className="software-update-dialog">
    {offer && <div className="update-versions">
      <strong>{t('Motion {0} 已发布', offer.version)}</strong>
      <p>{t('当前版本 {0}', offer.currentVersion)}</p>
    </div>}
    {dialog.kind === 'checking' && <p className="modal-description" role="status">{t('正在检查更新…')}</p>}
    {dialog.kind === 'current' && <p className="modal-description" role="status">{t('当前已是最新版本。')}</p>}
    {dialog.kind === 'checkError' && <p className="modal-description" role="alert">{t('无法检查更新，请稍后重试。')}</p>}
    {dialog.kind === 'available' && <>
      {dialog.error && <p className="form-error" role="alert">{t(dialog.error)}</p>}
      <div className="modal-actions">
        <button type="button" className="soft-button" onClick={() => later(dialog.offer)}>{t('稍后提醒我')}</button>
        {dialog.offer.installable
          ? <button type="button" className="primary" onClick={() => install(dialog.offer)}>{t('下载、安装并重启')}</button>
          : <button type="button" className="primary" onClick={() => openRelease(dialog.offer)}>{t('打开发布页')}</button>}
      </div>
    </>}
    {busy && <div className="update-progress">
      <p role="status">{progress?.phase === 'installing' ? t('正在校验并安装更新…')
        : progress?.phase === 'downloading' ? t('正在下载更新…') : t('正在保存并准备更新…')}</p>
      <progress max={100} value={percent} aria-label={t('更新进度')} />
    </div>}
  </Modal>
}
