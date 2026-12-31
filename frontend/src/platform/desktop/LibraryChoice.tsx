import { useState } from 'react'
import { chooseDataDirectory, type LibraryCandidate, type LibraryDecision } from '../../shared/data/storage'
import { useTranslation } from '../../shared/i18n'

export function LibraryChoice({ candidate, busy, error, decide }: {
  candidate: LibraryCandidate
  busy: boolean
  error: string
  decide: (decision: LibraryDecision) => void
}) {
  const t = useTranslation()
  const [picking, setPicking] = useState(false)
  const [pickerError, setPickerError] = useState('')
  const { directory, current, authorize } = candidate
  async function open() {
    setPicking(true)
    setPickerError('')
    try {
      const selected = authorize ? await chooseDataDirectory(directory) : directory
      if (selected) decide({ action: 'open', expected: directory, selected })
    } catch (reason) {
      setPickerError(String(reason))
    } finally { setPicking(false) }
  }

  return <main className="startup library-choice">
    <img src={`${import.meta.env.BASE_URL}motion.svg`} alt="" />
    <h2>{t('使用另一版本的 Motion 资料库？')}</h2>
    <section>
      <span>{t('另一版本的资料库')}</span><strong>{directory}</strong>
      {current && <><span>{t('当前资料库')}</span><strong>{current}</strong></>}
    </section>
    <p>{current ? t('仅切换打开的位置，两处资料都会保留，不会合并或覆盖。') : t('使用同一资料库后，两个版本都能看到你的修改。')}</p>
    {authorize && <p>{t('请在系统窗口中选择上方的资料目录，完成首次授权。')}</p>}
    {(pickerError || error) && <p className="form-error" role="alert">{t(pickerError || error)}</p>}
    <div className="modal-actions">
      <button className="soft-button" disabled={picking || busy} onClick={() => decide({ action: 'separate', expected: directory })}>
        {current ? t('继续使用当前资料库') : t('使用独立资料库')}
      </button>
      <button className="primary" disabled={picking || busy} onClick={open}>{authorize ? t('授权并打开') : t('打开此资料库')}</button>
    </div>
  </main>
}
