import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUpRight, Check, ChevronLeft, ChevronRight, Folder, FolderInput, Inbox, Trash2 } from 'lucide-react'
import { titleOf, type Page } from '../data/model'
import { useTranslation } from '../i18n'
import { ContextMenu } from '../ui/ContextMenu'
import { PageGlyph } from '../ui/primitives'
import { listIndex } from './tasks'

type Props = {
  origin: HTMLElement
  pages: Page[]
  listId?: string
  close: () => void
  view: () => void
  move: (listId?: string) => void
  remove: () => void
}

export function DocumentTaskMenu({ origin, pages, listId, close, view, move, remove }: Props) {
  const t = useTranslation()
  const [moving, setMoving] = useState(false)
  const panel = useRef<HTMLDivElement>(null)
  const { children, folders, lists } = useMemo(() => listIndex(pages), [pages])
  const current = lists.find(list => list.id === listId)
  useEffect(() => {
    const button = panel.current?.querySelector<HTMLButtonElement>(moving ? '[aria-checked="true"]' : 'button')
    button?.focus({ preventScroll: true })
    if (moving) button?.scrollIntoView({ block: 'nearest' })
  }, [moving])

  function finish() {
    close()
    origin.focus({ preventScroll: true })
  }

  function destination(list?: Page) {
    const selected = current === list
    const title = list ? titleOf(list) : t('收集箱')
    return <button key={list?.id ?? 'inbox'} role="menuitemradio" aria-checked={selected} title={title}
      onClick={() => { if (!selected) move(list?.id); finish() }}>
      {list ? <span style={{ color: 'var(--text-' + list.listColor + ')' }}><PageGlyph icon={list.icon} size={15} /></span> : <Inbox size={15} />}
      <span className="doc-task-label">{title}</span>
      {selected && <Check size={15} />}
    </button>
  }

  return <div className="doc-task-menu" ref={panel} onKeyDown={event => {
    if (event.key === 'Tab') finish()
    if (event.key === 'ArrowLeft' && moving) { event.preventDefault(); setMoving(false) }
  }}>
    <ContextMenu inline anchor={{ origin, x: 0, y: 0 }} label={moving ? t('我的清单') : t('待办')} close={close}>
      {moving ? <>
        <button role="menuitem" className="doc-task-back" onClick={() => setMoving(false)}>
          <ChevronLeft size={15} />{t('我的清单')}
        </button>
        {destination()}
        {folders.map(folder => {
          const items = children.get(folder.id)
          return items?.length ? <div key={folder.id} role="group" aria-label={titleOf(folder)}>
            <div className="doc-task-folder"><Folder size={13} /><span className="doc-task-label">{titleOf(folder)}</span></div>
            {items.map(destination)}
          </div> : null
        })}
        {children.get(null)?.map(destination)}
        {!lists.length && <div className="doc-task-folder">{t('暂无清单')}</div>}
      </> : <>
        <button role="menuitem" onClick={() => { close(); view() }}><ArrowUpRight size={15} />{t('查看待办')}</button>
        <button role="menuitem" aria-haspopup="menu" aria-label={t('移动到')} onClick={() => setMoving(true)}
          onKeyDown={event => { if (event.key === 'ArrowRight') { event.preventDefault(); setMoving(true) } }}>
          <FolderInput size={15} />{t('移动到')}
          <span className="doc-task-label">{current ? titleOf(current) : t('收集箱')}</span><ChevronRight size={14} />
        </button>
        <div role="separator" />
        <button role="menuitem" className="danger" title={t('从待办移除，保留原文')}
          onClick={() => { remove(); finish() }}><Trash2 size={15} />{t('删除待办')}</button>
      </>}
    </ContextMenu>
  </div>
}
