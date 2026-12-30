import { invoke } from '@tauri-apps/api/core'
import { useEffect, useRef, useState } from 'react'
import { accessiblePages, key, titleOf, type ProjectSpace, type SpaceCatalog, type Workspace } from '../../data/model'
import { readSnapshot } from '../../data/archive/archive'
import { fileSize } from '../../files/parts'
import { useTranslation } from '../../i18n'
import type { CloudSync } from '../../sync/useCloudSync'
import { Modal } from '../../ui/primitives'
import { SettingRow } from '../../ui/SettingRow'
import type { ProjectSession } from '../spaces/spaces'
import { nextBackup, expiredBackups, recoveredCopy, type BackupRow } from './backup-policy'

type Index = { directory: string; rows: BackupRow[]; size: number }
type Policy = { library: string; hours: number; keep: number; only: string; success?:number; failure?:number }
const command = <T = Index,>(action: string, args: object = {}) => invoke<T>('local_backup', { action, args })
let running = false

export function Backups({
  onFailure,
  visible,
  close,
  dataDirectory,
  cloud,
  catalog,
  getSession,
  restoreSpace,
  replace,
}: {
  onFailure?: () => void
  visible: boolean
  close: () => void
  dataDirectory: string
  cloud: CloudSync
  catalog: SpaceCatalog
  getSession: (id: string) => Promise<ProjectSession>
  restoreSpace: (name: string, workspace: Workspace) => Promise<void>
  replace: (snapshot: Workspace, previous: Workspace) => Promise<void>
}) {
  const t = useTranslation()
  const [index, show] = useState<Index>()
  const [policy, set] = useState<Policy>()
  const [busy, start] = useState(false)
  const [error, fail] = useState('')
  const [message, report] = useState('')
  const [detail, inspect] = useState<{ row: BackupRow; data: Workspace }>()
  const [page, select] = useState('')
  const [confirm, ask] = useState('')
  const [limit, more] = useState(30)
  const [step, progress] = useState('')
  const active = catalog.spaces.find((s) => s.id === catalog.activeId)!
  const source = (space: ProjectSpace) => policy!.library + ':' + (space.syncId ?? space.id)
  const pref = (dir: string) => 'motion-backups:' + JSON.stringify([dataDirectory, dir])
  function configure(next: Index) {
    const stored = localStorage.getItem(pref(next.directory))
    const rules: Policy = stored ? JSON.parse(stored) : { library: key(), hours: 24, keep: 0, only: '' }
    localStorage.setItem(pref(next.directory), JSON.stringify(rules))
    set(rules)
    show(next)
    inspect(undefined)
  }
  function update(patch: Partial<Policy>) {
    const value = { ...policy!, ...patch }
    try {
      localStorage.setItem(pref(index!.directory), JSON.stringify(value))
      set(value)
    } catch {
      fail(t('无法保存设置'))
    }
  }
  useEffect(() => {
    let live = true
    void command<Index | null>('list')
      .then((value) => {
        if (live && value) configure(value)
      })
      .catch((e) => {
        if (live) {
          fail(String(e))
          if (!visible) onFailure?.()
        }
      })
    return () => {
      live = false
    }
  }, [dataDirectory, visible])

  async function run(action: () => Promise<void>, track = false) {
    if (running) return
    running = true
    start(true)
    fail('')
    report('')
    ask('')
    try {
      await action()
      if (track) update({ success: Date.now(), failure: undefined })
    } catch (e) {
      if (track) {
        update({ failure: Date.now() })
        if (!visible) onFailure?.()
      }
      fail(t(e instanceof Error ? e.message : String(e)))
    } finally {
      running = false
      start(false)
      progress('')
    }
  }

  async function save(space: ProjectSpace, pinned = false) {
    progress(space.name)
    const session = await getSession(space.id)
    await session.flush()
    const workspace = session.snapshot().workspace
    for (const [id, a] of Object.entries(workspace.assets))
      if (a.parts) await (await import('../../files/offline')).ensureOffline(id, a)
    const next = await command('save', { workspace, name: space.name, space: source(space), pinned, created: Date.now() })
    show(next)
    return { next, workspace }
  }

  const selected = catalog.spaces.filter(space => !policy?.only || policy.only === space.id)
  const due = policy && index && nextBackup(index.rows, selected.map(source), policy.hours, Date.now())
  function backup(auto = false) {
    if (!index || !policy || running || (auto && (!policy.hours || visible || cloud.busy))) return
    const now = Date.now()
    if (auto && policy.failure && now - policy.failure < 5 * 60000) return
    const targets = selected.filter(space => !auto || policy.failure ||
      nextBackup(index.rows, [source(space)], policy.hours, now)! <= now)
    if (!targets.length) return
    void run(() =>
      cloud.changeLocalSpaces(async () => {
        let next = index
        for (const space of targets) next = (await save(space)).next
        // 整轮均成功后才能淘汰旧版本。手动备份不触发清理。
        if (auto)
          for (const space of targets) {
            for (const { id } of expiredBackups(next.rows, source(space), Date.now(), policy.keep)) {
              next = await command('remove', { id })
              show(next)
            }
          }
        report(t('备份完成，校验通过'))
      }), true,
    )
  }
  const tick = useRef(backup)
  useEffect(() => {
    tick.current = backup
  })
  useEffect(() => {
    const timer = window.setInterval(() => tick.current(true), 60_000)
    const initial = window.setTimeout(() => tick.current(true), 5000)
    return () => {
      window.clearInterval(timer)
      window.clearTimeout(initial)
    }
  }, [!!policy, visible])

  if (!visible) return null
  const row = detail?.row
  const id = row?.id
  function restore(original: boolean) {
    if (!detail) return
    void run(() =>
      cloud.changeLocalSpaces(async () => {
        await command('restore', { id })
        if (original) {
          if (page || detail.row.space !== source(active)) throw new Error('无法恢复')
          const { workspace } = await save(active, true)
          await replace(detail.data, workspace)
        } else {
          const name = detail.data.pages.find((p) => p.id === page)?.title || detail.row.name
          await restoreSpace(name.slice(0, 40) + ' · ' + t('恢复'), recoveredCopy(detail.data, page))
        }
        close()
      }),
    )
  }
  return (
    <Modal title={t('本地备份')} wide close={close} dismissDisabled={busy}>
      <fieldset className="management" disabled={busy}>
        {!detail ? (
          <>
            <SettingRow
              label={t('备份目录')}
              description={index ? index.directory : t('选择目录后，每天备份一次所有空间及附件')}
            >
              <button
                className="soft-button"
                onClick={() =>
                  run(async () => {
                    const next = await command<Index | null>('choose')
                    if (next) configure(next)
                  })
                }
              >
                {t('选择目录')}
              </button>
            </SettingRow>
            {policy && index && (
              <>
                <SettingRow label={t('自动备份')} hint={t('仅在应用运行时执行，云端文件将先下载到本机')}>
                  <select value={policy.hours} onChange={(e) => update({ hours: +e.target.value })}>
                    {[0, 1, 6, 24, 168].map((n, i) => (
                      <option key={n} value={n}>
                        {t(['关闭', '每小时', '每 6 小时', '每天', '每周'][i])}
                      </option>
                    ))}
                  </select>
                </SettingRow>
                <SettingRow label={t('备份范围')}>
                  <select value={policy.only} onChange={(e) => update({ only: e.target.value })}>
                    <option value="">{t('所有空间')}</option>
                    {catalog.spaces.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                    {policy.only && !catalog.spaces.some((s) => s.id === policy.only) && (
                      <option value={policy.only}>{t('空间已删除')}</option>
                    )}
                  </select>
                </SettingRow>
                <SettingRow
                  label={t('保留策略')}
                  hint={policy.keep ? undefined : t('近 7 天按日、之后 4 周按周、更早按月，最长一年')}
                >
                  <select value={policy.keep} onChange={(e) => update({ keep: +e.target.value })}>
                    <option value="0">{t('智能保留')}</option>
                    {[10, 30, 100].map((n) => (
                      <option key={n} value={n}>
                        {t('最近 {0} 份', n)}
                      </option>
                    ))}
                  </select>
                </SettingRow>
                <div className="backup-health" role="status">
                  <span>{policy.success ? t('上次成功并校验 {0}', new Date(policy.success).toLocaleString()) : t('暂无成功记录')}</span>
                  {due !== undefined && !policy.failure && <span>{due <= Date.now() ? t('下次备份将在关闭面板后执行') : t('下次备份 {0}', new Date(due).toLocaleString())}</span>}
                  {policy.failure && <span className="form-error">{t('上次失败 {0}', new Date(policy.failure).toLocaleString())}</span>}
                </div>
                <div className="manage-actions">
                  <small>
                    {t('{0} 份备份', index.rows.length)} · {fileSize(index.size)}
                  </small>
                  <button
                    className="primary"
                    disabled={!!policy.only && !catalog.spaces.some((s) => s.id === policy.only)}
                    onClick={() => backup()}
                  >
                    {t(policy.failure ? '重试备份' : '立即备份')}
                  </button>
                </div>
                <div className="manage-list">
                  {index.rows.slice(0, limit).map((r) => (
                    <button
                      key={r.id}
                      onClick={() =>
                        run(async () => {
                          inspect({ row: r, data: readSnapshot(JSON.stringify(await command('open', { id: r.id }))) })
                          select('')
                        })
                      }
                    >
                      <span>{r.name}</span>
                      <small>
                        {r.pinned && t('永久保留')} {new Date(r.created).toLocaleString()}
                      </small>
                    </button>
                  ))}
                  {index.rows.length > limit && <button onClick={() => more(limit + 30)}>{t('更多')}</button>}
                </div>
              </>
            )}
          </>
        ) : (
          <>
            <div className="manage-actions">
              <button
                className="soft-button"
                onClick={() => {
                  inspect(undefined)
                  ask('')
                  report('')
                }}
              >
                ‹ {t('返回')}
              </button>
              <strong>{detail.row.name}</strong>
              <small>{new Date(detail.row.created).toLocaleString()}</small>
            </div>
            <SettingRow
              label={t('恢复内容')}
              description={t('{0} 页 · {1} 个附件', detail.data.pages.length, Object.keys(detail.data.assets).length)}
            >
              <select
                value={page}
                onChange={(e) => {
                  select(e.target.value)
                  ask('')
                }}
              >
                <option value="">{t('整个空间')}</option>
                {accessiblePages(detail.data.pages).map((p) => (
                  <option key={p.id} value={p.id}>
                    {titleOf(p)}
                  </option>
                ))}
              </select>
            </SettingRow>
            <div className="manage-actions">
              <button
                className="soft-button"
                onClick={() =>
                  run(async () => {
                    await command('verify', { id })
                    report(t('校验通过'))
                  })
                }
              >
                {t('校验')}
              </button>
              <button
                className="soft-button"
                onClick={() =>
                  run(async () => {
                    const next = await command('pin', { id })
                    show(next)
                    inspect({ ...detail, row: next.rows.find((r) => r.id === id)! })
                  })
                }
              >
                {row?.pinned ? t('取消永久保留') : t('永久保留')}
              </button>
              <button
                className="soft-button"
                onClick={() =>
                  run(async () => {
                    await command('restore', { id })
                    await invoke('save_space_backup', { manifest: JSON.stringify(detail.data) })
                  })
                }
              >
                {t('导出备份')}
              </button>
              {!row?.pinned && (
                <button className="soft-button" onClick={() => ask('delete')}>
                  {t('删除')}
                </button>
              )}
            </div>
            <div className="manage-actions">
              {!page && row?.space === source(active) && (
                <button className="soft-button" onClick={() => ask('restore')}>
                  {t('恢复到原空间')}
                </button>
              )}
              <button className="primary" onClick={() => restore(false)}>
                {t('恢复到新空间')}
              </button>
            </div>
            {confirm && (
              <div className="manage-actions" role="alert">
                <small>
                  {confirm === 'delete'
                    ? t('永久删除这份备份？')
                    : t('将替换当前空间并参与后续同步。替换前会永久保留一份本机快照。')}
                </small>
                <button className="soft-button" onClick={() => ask('')}>
                  {t('取消')}
                </button>
                <button
                  className="primary"
                  onClick={() =>
                    confirm === 'delete'
                      ? run(async () => {
                          show(await command('remove', { id }))
                          inspect(undefined)
                        })
                      : restore(true)
                  }
                >
                  {t('确认')}
                </button>
              </div>
            )}
          </>
        )}
        {busy && (
          <small role="status">
            {t('正在处理…')} {step}
          </small>
        )}
        {message && <small role="status">{message}</small>}
        {error && (
          <small className="form-error" role="alert">
            {error}
          </small>
        )}
      </fieldset>
    </Modal>
  )
}
