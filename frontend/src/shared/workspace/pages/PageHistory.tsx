import { remarkUnderline } from '../../editor/text/underline'
import { remarkMath } from '../../editor/text/remark-math'
import { MathSpan, remarkFormula } from '../../editor/text/Formula'
import { useState } from 'react'
import Markdown, { defaultUrlTransform } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { getLocale, useTranslation } from '../../i18n'
import { blockPlainText } from '../../sheet/sheet'
import { pageMarkdown } from '../../data/archive/archive'
import type { Block, Page, PageVersion, Workspace } from '../../data/model'
import { boardText } from '../../data/board'
import { Attachment } from '../../editor/Editor'
import { MarkdownBoard } from '../../editor/board/BoardArtwork'
import { Modal } from '../../ui/primitives'

function changedBlocks(current: Block[], past: Block[]) {
  const previous = new Map(past.map(block => [block.id, block]))
  const latest = new Map(current.map(block => [block.id, block]))
  const ids = new Set([...previous.keys(), ...latest.keys()])
  return [...ids].flatMap(id => {
    const before = previous.get(id)
    const after = latest.get(id)
    return JSON.stringify(before) === JSON.stringify(after) ? [] : [{ id, before, after }]
  })
}

export function PageHistory({ page, workspace, close, save, restore }: {
  page: Page; workspace: Workspace; close: () => void
  save: () => Promise<void>; restore: (version: PageVersion) => Promise<void>
}) {
  const t = useTranslation()
  const versions = page.versions ?? []
  const [selected, setSelected] = useState<string | undefined>(versions[0]?.id)
  const [view, setView] = useState<'preview' | 'changes'>('preview')
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [saved, setSaved] = useState(false)
  const version = versions.find(item => item.id === selected) ?? versions[0]
  const formatter = new Intl.DateTimeFormat(getLocale(), { dateStyle: 'medium', timeStyle: 'medium' })
  const modified = view === 'changes' && version ? changedBlocks(page.blocks, version.blocks) : []
  const titleChanged = !!version && version.title !== page.title
  const orderChanged = view === 'changes' && version && (() => {
    const before = new Set(version.blocks.map(block => block.id))
    const after = new Set(page.blocks.map(block => block.id))
    return [...before].filter(id => after.has(id)).join() !== [...after].filter(id => before.has(id)).join()
  })()

  function describe(block?: Block) {
    if (!block) return t('无此块')
    if (block.kind === 'board') return boardText(block.board) || t('画板')
    const text = [blockPlainText(block), block.extra].filter(Boolean).join('\n')
    return text || (block.asset && workspace.assets[block.asset]?.name) || t('空白块')
  }

  async function change(action: () => Promise<void>, restoreVersion = false) {
    setBusy(true)
    setError(false)
    setSaved(false)
    try {
      await action()
      if (restoreVersion) close()
      else { setSelected(undefined); setSaved(true) }
    } catch { setError(true) }
    finally { setBusy(false) }
  }

  return <Modal title={t('页面历史')} wide className="page-history-dialog" dismissDisabled={busy} close={close}>
    <div className="page-history-layout">
      <nav className="page-history-versions" aria-label={t('历史版本')}>
        {versions.map(item => <button type="button" key={item.id} aria-current={version?.id === item.id}
          onClick={() => { setSelected(item.id); setConfirming(false) }}>{formatter.format(new Date(item.capturedAt))}</button>)}
      </nav>
      <section className="page-history-content" aria-label={t('历史版本内容')}>
        {version ? <>
          <div className="page-history-views" role="group" aria-label={t('查看方式')}>
            <button type="button" className="tool-button" aria-pressed={view === 'preview'} onClick={() => setView('preview')}>{t('版本预览')}</button>
            <button type="button" className="tool-button" aria-pressed={view === 'changes'} onClick={() => setView('changes')}>{t('与当前版本比较')}</button>
          </div>
          {view === 'preview' ? <article className="page-history-preview">
            <Markdown remarkPlugins={[remarkGfm, remarkMath, remarkFormula, remarkUnderline]} skipHtml
              urlTransform={url => /^motion-asset:[\w-]+$/.test(url) ? url : defaultUrlTransform(url)}
              components={{
                span: MathSpan,
                pre: ({ children }) => <MarkdownBoard assets={workspace.assets}>{children}</MarkdownBoard>,
                img: ({ src, alt }) => src?.startsWith('motion-asset:')
                  ? <Attachment id={src.slice(13)} text={alt} image assets={workspace.assets} /> : <span>{alt}</span>,
                a: ({ href, children }) => href?.startsWith('motion-asset:')
                  ? <Attachment id={href.slice(13)} text={typeof children === 'string' ? children : undefined} assets={workspace.assets} />
                  : <span>{children}</span>,
              }}>{pageMarkdown({ ...page, title: version.title, blocks: version.blocks }, workspace, undefined, false)}</Markdown>
          </article>
            : <div className="page-history-diff">
              <div className="page-history-diff-row page-history-diff-heading"><strong>{t('历史版本')}</strong><strong>{t('当前版本')}</strong></div>
              {titleChanged && <div className="page-history-diff-row"><pre>{version.title}</pre><pre>{page.title}</pre></div>}
              {modified.map(({ id, before, after }) => <div className="page-history-diff-row" key={id}>
                <pre>{describe(before)}</pre><pre>{describe(after)}</pre>
              </div>)}
              {orderChanged && <p>{t('内容块的顺序已变更。')}</p>}
              {!titleChanged && !modified.length && !orderChanged && <p>{t('标题和正文与当前版本相同。')}</p>}
            </div>}
        </> : <p>{t('暂无历史版本。编辑页面时会自动保存版本。')}</p>}
      </section>
    </div>
    {saved && <p className="settings-feedback" role="status">{t('已保存当前版本。')}</p>}
    {error && <p className="form-error" role="alert">{t('无法保存或恢复版本，请重试。')}</p>}
    {confirming && <p className="settings-feedback">{t('恢复会替换标题和正文，当前内容会保留在历史中。')}</p>}
    <div className="modal-actions">
      <button type="button" className="soft-button" disabled={busy} onClick={() => void change(save)}>{t('保存当前版本')}</button>
      {version && <button type="button" className="primary" disabled={busy} onClick={() => {
        if (confirming) void change(() => restore(version), true)
        else setConfirming(true)
      }}>{t(confirming ? '确认恢复' : '恢复此版本')}</button>}
    </div>
  </Modal>
}
