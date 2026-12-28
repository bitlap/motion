import { useMemo, useState } from 'react'
import { Modal } from '../../ui/primitives'
import { SettingRow } from '../../ui/SettingRow'
import { useTranslation } from '../../i18n'
import { fileSize } from '../../files/parts'
import { ensureOffline, isDeferred } from '../../files/offline'
import { defaults, exportPlan, portableExport, type Format } from '../../data/archive/portable'
import { exportFile } from '../../data/archive/export'
import type { Page, Workspace } from '../../data/model'

export function ExportPanel({
  page,
  workspace,
  format,
  close,
  done,
  waiting,
}: {
  page: Page
  workspace: Workspace
  format: Format
  close: () => void
  done: () => void
  waiting: boolean
}) {
  const t = useTranslation()
  const [options, set] = useState({ ...defaults, format, children: format === 'package' })
  const [busy, start] = useState(false)
  const [error, fail] = useState('')
  const plan = useMemo(() => exportPlan(page, workspace, options), [page, workspace, options])
  const downloads = [...plan.assets].filter((id) => workspace.assets[id]?.parts && isDeferred(id))
  async function run() {
    start(true)
    fail('')
    try {
      for (const id of downloads) await ensureOffline(id, workspace.assets[id])
      const file = await portableExport(page, workspace, options)
      if (await exportFile(file.blob, file.filename, true)) done()
    } catch (e) {
      fail(t(e instanceof Error ? e.message : '无法导出页面，请重试'))
    } finally {
      start(false)
    }
  }
  return (
    <Modal
      title={format === 'package' ? t('Motion 文档包') : format === 'html' ? t('导出 HTML') : t('导出 Markdown')}
      close={close}
      dismissDisabled={busy}
    >
      <div className="form-stack">
        {(
          [
            ['children', '包含子页面'],
            ['attachments', '包含图片和附件'],
            ['files', '包含引用的空间文件'],
            ['hierarchy', '保留目录层级'],
          ] as const
        )
          .filter(([id]) => id === 'children' || (format !== 'package' && (id !== 'hierarchy' || options.children)))
          .map(([id, label]) => (
            <SettingRow key={id} label={t(label)} htmlFor={'export-' + id}>
              <input
                id={'export-' + id}
                type="checkbox"
                checked={options[id]}
                disabled={busy}
                onChange={(e) => set({ ...options, [id]: e.target.checked })}
              />
            </SettingRow>
          ))}
        <small>{t('{0} 页 · {1} 个附件 · {2}', plan.docs.length, plan.assets.size, fileSize(plan.size))}</small>
        {downloads.length > 0 && <small>{t('将先下载 {0} 个云端文件', downloads.length)}</small>}
        {plan.missing.length > 0 && (
          <small className="form-error">
            {t('无法解析以下引用，将保留链接')} · {plan.missing.slice(0, 5).join('、')}
          </small>
        )}
        {error && (
          <small role="alert" className="form-error">
            {error}
          </small>
        )}
        <div className="modal-actions">
          <button className="soft-button" disabled={busy} onClick={close}>
            {t('取消')}
          </button>
          <button className="primary" disabled={busy || waiting} onClick={run}>
            {busy ? t('正在导出…') : t('导出')}
          </button>
        </div>
      </div>
    </Modal>
  )
}
