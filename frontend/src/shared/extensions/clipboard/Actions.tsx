import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowLeftRight,
  ScanText,
  Check,
  ChevronRight,
  ClipboardPaste,
  Copy,
  Eye,
  ListOrdered,
  Pencil,
  Star,
  Tag,
  Trash2,
  Type,
} from 'lucide-react'
import { useTranslation } from '../../i18n'
import { boardName, bodyOf, type Clip, type Edit } from './history'

export type Point = { x: number; y: number }
export type Editing = { clip: Clip; mode: 'rename' | 'text' | 'tools' }
export const editable = (c: Clip) => c.kind !== 'image' && c.kind !== 'file'

export function Popover({
  point,
  close,
  children,
  role = 'dialog',
}: {
  point: Point
  close: () => void
  children: ReactNode
  role?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const node = ref.current!
    const position = () => {
      const parent = node.offsetParent!.getBoundingClientRect()
      node.style.maxHeight = parent.height - 12 + 'px'
      // 右侧余量不足时向左展开分组，不让主菜单在鼠标下面移动。
      const reverse = role === 'menu' && point.x - parent.left + 410 > parent.width
      node.style.flexDirection = reverse ? 'row-reverse' : 'row'
      const anchor = reverse
        ? Math.min(parent.width - 8, point.x - parent.left + 206) - node.offsetWidth
        : point.x - parent.left
      node.style.left = Math.max(6, Math.min(parent.width - node.offsetWidth - 8, anchor)) + 'px'
      node.style.top = Math.max(6, Math.min(parent.height - node.offsetHeight - 8, point.y - parent.top)) + 'px'
    }
    position()
    const observer = new ResizeObserver(position)
    observer.observe(node)
    return () => observer.disconnect()
  }, [point.x, point.y])
  useEffect(() => {
    const outside = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) close()
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        close()
      }
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', escape, true)
    }
  }, [close])
  return (
    <div role={role} className="clip-pop" ref={ref} onContextMenu={(e) => e.preventDefault()}>
      {children}
    </div>
  )
}

type Props = {
  items: Clip[]
  point: Point
  boards: string[]
  close: () => void
  edit: (edit: Edit) => void
  preview: () => void
  editor: (value: Editing) => void
  copy: () => void
  paste?: (plain: boolean) => void
  plainCopy?: () => void
  queue?: () => void
  merge?: () => void
  insert?: () => void
}
export function ClipMenu({
  items,
  point,
  boards,
  close,
  edit,
  preview,
  editor,
  copy,
  paste,
  plainCopy,
  queue,
  merge,
  insert,
}: Props) {
  const t = useTranslation()
  const [groups, show] = useState(false)
  const single = items.length === 1
  const clip = items[0]
  const ids = items.map((c) => c.id)
  const canJoin = items.every((c) => c.kind !== 'image')
  const row = (Icon: typeof Eye, label: string, run: () => void, key = '', danger = false) => (
    <button
      role="menuitem"
      className={danger ? 'destructive-button' : ''}
      onMouseEnter={() => show(false)}
      onClick={() => {
        close()
        run()
      }}
    >
      <Icon size={15} />
      {label}
      <kbd>{key}</kbd>
    </button>
  )
  const all = items.every((c) => c.groups.length)
  return (
    <Popover point={point} close={close} role="menu">
      <div className="clip-actions">
        {paste && single && row(ClipboardPaste, t('粘贴'), () => paste(false), '↵')}
        {paste && single && canJoin && row(Type, t('粘贴为纯文本'), () => paste(true), '⇧↵')}
        {plainCopy && single && canJoin && row(Type, t('复制为纯文本'), plainCopy, '⇧↵')}
        {!single && canJoin && merge && row(ClipboardPaste, t('合并内容'), merge, '↵')}
        {canJoin || single ? row(Copy, t('复制'), copy, '⌘C') : null}
        {queue && row(ListOrdered, t('加入粘贴队列'), queue)}
        {single && row(Eye, t('预览'), preview, 'Space')}
        {single &&
          clip.kind !== 'file' &&
          row(
            clip.kind === 'image' ? ScanText : ArrowLeftRight,
            clip.kind === 'image' ? t('提取文字') : t('文本转换'),
            () => editor({ clip, mode: 'tools' }),
            '⌘K',
          )}
        {insert && row(ClipboardPaste, t('插入正文'), insert)}
        {single && editable(clip) && row(Pencil, t('编辑内容'), () => editor({ clip, mode: 'text' }), '⌘E')}
        {single && row(Tag, t('重命名'), () => editor({ clip, mode: 'rename' }), '⌘R')}
        <button
          role="menuitem"
          aria-haspopup="menu"
          aria-expanded={groups}
          onMouseEnter={() => show(true)}
          onClick={() => show(true)}
        >
          <Star size={15} />
          {t('收藏分组')}
          <ChevronRight size={14} />
        </button>
        {row(Trash2, t('删除记录'), () => edit({ action: 'batch', ids }), '⌘⌫', true)}
      </div>
      {groups && (
        <div className="clip-actions clip-submenu" role="menu">
          {boards.map((g) => {
            const remove = items.every((c) => c.groups.includes(g))
            return (
              <button
                role="menuitemcheckbox"
                aria-checked={remove}
                key={g}
                onClick={() => {
                  close()
                  edit({ action: 'batch', ids, group: g, remove })
                }}
              >
                {remove ? <Check size={14} /> : <span />}
                {boardName(g)}
              </button>
            )
          })}
          {all && row(Star, t('移出收藏'), () => edit({ action: 'batch', ids, group: '' }))}
        </div>
      )}
    </Popover>
  )
}

export function ClipEditor({
  value,
  save,
  close,
}: {
  value: Editing
  save: (e: Edit) => Promise<void>
  close: () => void
}) {
  const t = useTranslation()
  const { clip, mode } = value
  const [text, set] = useState(mode === 'rename' ? (clip.title ?? '') : undefined)
  const [error, fail] = useState(false)
  const [busy, lock] = useState(false)
  useEffect(() => {
    if (mode === 'text')
      void bodyOf(clip.id)
        .then((bytes) => set(new TextDecoder().decode(bytes)))
        .catch(() => fail(true))
  }, [clip.id, mode])
  const submit = async () => {
    if (busy || text === undefined || (mode === 'text' && !text.trim())) return
    lock(true)
    try {
      await save(
        mode === 'rename' ? { action: 'rename', title: text, id: clip.id } : { action: 'text', text, id: clip.id },
      )
      close()
    } catch {
      fail(true)
      lock(false)
    }
  }
  const title = mode === 'rename' ? t('重命名') : t('编辑内容')
  return (
    <div
      className="clip-shade"
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Escape') close()
        if (e.key === 'Enter' && (mode === 'rename' || e.metaKey)) {
          e.preventDefault()
          void submit()
        }
      }}
    >
      <div className="clip-editor" role="dialog" aria-label={title}>
        <strong>{title}</strong>
        {text !== undefined &&
          (mode === 'rename' ? (
            <input autoFocus maxLength={120} value={text} onChange={(e) => set(e.target.value)} />
          ) : (
            <textarea autoFocus spellCheck={false} value={text} onChange={(e) => set(e.target.value)} />
          ))}
        <footer>
          {error && <span role="alert">{t('操作失败，请重试')}</span>}
          <button onClick={close}>{t('取消')}</button>
          <button
            className="primary"
            disabled={busy || text === undefined || (mode === 'text' && !text.trim())}
            onClick={() => void submit()}
          >
            {t('保存')}
          </button>
        </footer>
      </div>
    </div>
  )
}
