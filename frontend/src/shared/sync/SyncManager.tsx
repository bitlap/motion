import { useMemo, useState } from 'react'
import type { CloudSync } from './useCloudSync'
import { ExtensionControls } from '../extensions/sync/ExtensionControls'
import { isMacDesktop } from '../../platform/runtime'
import { changes } from './activity'
import { useTranslation } from '../i18n'
import { Modal } from '../ui/primitives'
import { titleOf, type ProjectSpace, type Workspace } from '../data/model'
import { providerLabel, storageSyncScope } from './objectStorage'
import { pendingFile } from './file-transfer'

const actions = {
  upload: '上传',
  download: '下载',
  same: '已核对',
  delete: '删除',
  failed: '失败',
  conflict: '同步冲突',
  paused: '已暂停',
}
export function SyncManager({
  cloud,
  extension,
  space,
  workspace,
  active,
  close,
  configure,
  open,
}: {
  extension?: boolean
  cloud: CloudSync
  space: ProjectSpace
  workspace: Workspace
  active?: string
  close: () => void
  configure: () => void
  open: (id: string) => void
}) {
  const t = useTranslation()
  const { activity, config, result, error, busy, paused, transfer } = cloud
  const showExtensions = extension || cloud.extensions?.failed || cloud.extensions?.locked
  const [tab, select] = useState(showExtensions ? 'extensions' : activity.conflicts.length ? 'conflicts' : 'overview')
  const [query, search] = useState('')
  const [limit, more] = useState(40)
  const [choices, choose] = useState(new Map<string, number>())
  const decisions = new Map(activity.conflicts.flatMap(({decision}) =>
    decision && choices.has(decision) ? [[decision, choices.get(decision)!] as const] : []))
  const identity = space.syncId ?? space.id
  const baseline = activity.baseline[identity]
  const { pending, removed } = useMemo(() => changes(workspace, baseline), [workspace, baseline])
  const ids = useMemo(() => new Set(pending.map((p) => p.id)), [pending])
  const conflicts = new Set(activity.conflicts.filter((c) => c.identity === identity).map((c) => c.id))
  const scope = config ? storageSyncScope(config) : ''
  const failed = !!(error || result?.errors.length)
  const status = (id: string) =>
    conflicts.has(id)
      ? '同步冲突'
      : !baseline
        ? '待核对'
        : ids.has(id)
          ? '待同步'
          : config?.provider === 'icloud'
            ? '已写入 iCloud'
            : '已同步'
  const current = workspace.pages.find((p) => p.id === active)
  const pages = workspace.pages
    .filter(
      (p) =>
        (tab === 'files' ? !!p.fileKind : !p.fileKind) && titleOf(p).toLocaleLowerCase().includes(query.toLocaleLowerCase()),
    )
    .sort((a, b) => Number(ids.has(b.id)) - Number(ids.has(a.id)) || b.updatedAt.localeCompare(a.updatedAt))
  const tabs = { overview: '概览', pages: '页面', files: '文件', ...(isMacDesktop ? { extensions:'扩展' } : {}), conflicts: '同步冲突', history: '同步记录' }
  return (
    <Modal wide title={t('同步管理')} close={close}>
      <div className="management">
        <div className="manage-actions">
          {!config ? (
            <>
              <strong>{t('未配置云同步')}</strong>
              <button className="primary" onClick={configure}>
                {t('配置云同步')}
              </button>
            </>
          ) : (
            <>
              <strong>{t(providerLabel[config.provider])}</strong>
              <small>{config.provider !== 'icloud' && [config.bucket, config.prefix].filter(Boolean).join(' / ')}</small>
              <button className="soft-button" onClick={configure}>
                {t('设置')}
              </button>
              {!paused && (
                <button className="soft-button" onClick={cloud.pause}>
                  {t('暂停')}
                </button>
              )}
              <button className="primary" disabled={busy} onClick={() => (paused ? cloud.resume() : void cloud.run())}>
                {paused ? t('继续同步') : busy ? t('同步中') : failed ? t('重试') : t('立即同步')}
              </button>
            </>
          )}
        </div>
        {busy && (
          <div role="status">
            {cloud.extensions?.active ? t('扩展同步') : <>{t(activity.stage ?? '同步中')} · {activity.name} {activity.position && activity.position + '/' + activity.total}</>}
            {!!activity.assets && (
              <>
                {' '}
                · {activity.completed}/{t('{0} 个附件', activity.assets)}
                <progress value={activity.completed} max={activity.assets} />
              </>
            )}
            {transfer && (
              <div>
                {transfer.name} · {transfer.completed}/{transfer.total}
                <progress value={transfer.completed} max={transfer.total} />
              </div>
            )}
          </div>
        )}
        {paused && <small>{t(busy ? '当前请求完成后暂停' : '同步已暂停')}</small>}
        {failed && (
          <small className="form-error" role="alert">
            {error || result?.errors.join(' · ')}
          </small>
        )}
        <div className="manage-tabs">
          {Object.entries(tabs).map(([id, label]) => (
            <button
              key={id}
              aria-pressed={tab === id}
              onClick={() => {
                select(id)
                more(40)
                search('')
              }}
            >
              {t(label)}
              {id === 'conflicts' && !!result?.conflicts.length && ' · ' + result.conflicts.length}
            </button>
          ))}
        </div>
        {tab === 'extensions' ? <ExtensionControls cloud={cloud} details /> : tab === 'overview' ? (
          <>
            <div className="manage-actions">
              <strong>{space.name}</strong>
              <small>{baseline ? t('上次同步 {0}', new Date(baseline.time).toLocaleString()) : t('待核对')}</small>
            </div>
            <div className="manage-list">
              {current && (
                <button onClick={() => select(current.fileKind ? 'files' : 'pages')}>
                  <span>{titleOf(current)}</span>
                  <small>{t(status(current.id))}</small>
                </button>
              )}
              {['pages', 'files'].map((id) => (
                <button key={id} onClick={() => select(id)}>
                  <span>{t(id === 'pages' ? '页面' : '文件')}</span>
                  <small>
                    {t(
                      baseline ? '{0} 项待同步' : '{0} 项待核对',
                      pending.filter((p) => !!p.fileKind === (id === 'files')).length,
                    )}{' '}
                    / {workspace.pages.filter((p) => !!p.fileKind === (id === 'files')).length} ›
                  </small>
                </button>
              ))}
              {!!removed.length && <small>{t('{0} 项已移除', removed.length)}</small>}
            </div>
            {config && <small>{t('页面与文件状态按当前空间最近一次核对的快照计算，立即同步会检查所有空间。')}</small>}
            {config?.provider === 'icloud' && <small>{t('已写入 iCloud 云盘，系统将在后台上传')}</small>}
          </>
        ) : tab === 'history' ? (
          <div className="manage-list">
            {!activity.history.length && <small>{t('暂无记录')}</small>}
            {activity.history.map((row, i) => (
              <div key={i}>
                <span>{row.name}</span>
                <small>
                  {t(actions[row.action])} {row.changes || ''} · {new Date(row.time).toLocaleString()}
                </small>
              </div>
            ))}
          </div>
        ) : tab === 'conflicts' ? (
          <>
            {!result?.conflicts.length ? (
              <small>{t('暂无冲突')}</small>
            ) : (
              <>
                <div className="manage-list">
                  {activity.conflicts.map((c) => (
                    <details key={c.identity + c.id}>
                      <summary>
                        {c.name} / {c.choices.find(Boolean)?.title || c.id}
                      </summary>
                      {c.choices.map((choice, i) => (
                        <article key={i}>
                          <strong>
                            {t(i === 0 && c.local ? '本机' : '云端')} · {choice?.title}
                          </strong>
                          <small>{choice && new Date(choice.date).toLocaleString()}</small>
                          <p>{!choice || choice.deleted ? t('已删除') : choice.text}</p>
                        </article>
                      ))}
                      {!!c.differences?.length && <div className="conflict-diff">
                        <small>{t('差异预览 {0} / {1}', c.differences.length, c.total!)}</small>
                        <div><strong>{t(c.local ? '本机' : '云端')}</strong><strong>{t('云端')}</strong></div>
                        {c.differences.map((diff, n) => <div key={n}>
                          <small>{t('第 {0} 块', diff.position)}</small>
                          <span>{diff.left ?? t('无')}</span><span>{diff.right ?? t('无')}</span>
                        </div>)}
                      </div>}
                      {c.decision && <label className="conflict-pick">
                        {t('保留版本')}
                        <select disabled={paused || busy} value={choices.get(c.decision) ?? -1}
                          onChange={event => {
                            const value = Number(event.target.value)
                            const next = new Map(choices)
                            if (value < 0) next.delete(c.decision!)
                            else next.set(c.decision!, value)
                            choose(next)
                          }}>
                          <option value={-1}>{t('保留两份')}</option>
                          <option value={0}>{t('保留本机版本')}</option>
                          <option value={1}>{t('保留云端版本')}</option>
                        </select>
                      </label>}
                    </details>
                  ))}
                </div>
                <small>
                  {decisions.size ? t('未选版本的正文会存入页面历史。未选择或已变化的冲突保留两份。')
                    : t('在原空间内保留冲突文档的两个版本，不创建新空间。')} {result.conflicts.join('、')}
                </small>
                <button className="primary" disabled={paused || busy} onClick={() => void cloud.run('resolve', undefined, decisions)}>
                  {decisions.size ? t('应用选择并继续') : t('保留两份并继续')}
                </button>
              </>
            )}
          </>
        ) : (
          <>
            <input
              className="sf-input"
              type="search"
              value={query}
              placeholder={space.name}
              onChange={(e) => search(e.target.value)}
            />
            <div className="manage-list">
              {pages.slice(0, limit).map((p) => {
                const asset = p.fileKind === 'file' && p.blocks[0].asset
                return (
                  <button key={p.id} disabled={p.deleted} onClick={() => open(p.id)}>
                    <span>{titleOf(p)}</span>
                    <small>
                      {p.deleted && t('回收站') + ' · '}
                      {scope && asset && localStorage.getItem(pendingFile(scope, asset)) && t('按需下载') + ' · '}
                      {t(status(p.id))}
                    </small>
                  </button>
                )
              })}
              {pages.length > limit && <button onClick={() => more(limit + 40)}>{t('更多')}</button>}
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}
