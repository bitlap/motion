import { useEffect, useId, useMemo } from 'react'
import { ArrowUpRight, Check, ChevronLeft, ChevronRight, Folder, FolderInput, Inbox, Trash2 } from 'lucide-react'
import { titleOf, type Page } from '../data/model'
import { useDocumentSubmenu } from '../editor/document/use-document-submenu'
import { useTranslation } from '../i18n'
import { ContextMenu } from '../ui/ContextMenu'
import { PageGlyph } from '../ui/primitives'
import { useCompactLayout } from '../ui/useCompactLayout'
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
  const id = useId()
  const compact = useCompactLayout()
  const menu = useDocumentSubmenu<'move'>(id, compact, 'right')
  const anchor = { origin, x: 0, y: 0 }
  const { children, folders, lists } = useMemo(() => listIndex(pages), [pages])
  const current = lists.find(list => list.id === listId)
  const main = menu.main
  useEffect(() => { main.current?.querySelector('button')?.focus({ preventScroll: true }) }, [main])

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

  return <div className="doc-task-menu" onKeyDownCapture={menu.onKeyDownCapture}
    onKeyDown={event => { if (event.key === 'Tab') finish() }}>
    <div ref={main} hidden={compact && !!menu.active}>
      <ContextMenu inline anchor={anchor} label={t('待办')} close={close}>
        <button role="menuitem" onClick={() => { close(); view() }}><ArrowUpRight size={15} />{t('查看待办')}</button>
        <button role="menuitem" {...menu.triggerProps('move')} aria-haspopup="menu" aria-label={t('移动到')}>
          <FolderInput size={15} />{t('移动到')}
          <span className="doc-task-label">{current ? titleOf(current) : t('收集箱')}</span><ChevronRight size={14} />
        </button>
        <div role="separator" />
        <button role="menuitem" className="danger" title={t('从待办移除，保留原文')}
          onClick={() => { remove(); finish() }}><Trash2 size={15} />{t('删除待办')}</button>
      </ContextMenu>
    </div>
    {menu.active && <div ref={menu.flyout} id={`${id}-move`} className={compact ? undefined : 'popover doc-task-flyout popover-enter'}
      onPointerEnter={menu.cancelHover} onPointerLeave={menu.onPointerLeave}>
      <ContextMenu inline anchor={anchor} label={t('我的清单')} close={() => menu.close(true)}>
        {compact && <button role="menuitem" className="doc-task-back" onClick={() => menu.close(true)}>
          <ChevronLeft size={15} />{t('我的清单')}
        </button>}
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
      </ContextMenu>
    </div>}
  </div>
}
