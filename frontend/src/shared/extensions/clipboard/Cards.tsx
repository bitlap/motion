import { getCurrentWindow } from '@tauri-apps/api/window'
import { isMacDesktop } from '../../../platform/runtime'
import { invoke } from '@tauri-apps/api/core'
import { useEffect, useRef, useState } from 'react'
import {
  ArrowDownUp,
  ChevronLeft,
  ChevronRight,
  GripVertical,
  History,
  ListFilter,
  ListOrdered,
  Puzzle,
  Search,
  Star,
  X,
} from 'lucide-react'
import { useTranslation } from '../../i18n'
import {
  boardName,
  kinds,
  readClipboardConfig,
  type ClipboardConfig,
  openCards,
  useHistory,
  type Edit,
  type Filter,
  type Clip,
} from './history'
import { Match, Preview, Source } from './Preview'
import { useTrack } from './useTrack'
import { ClipMenu, ClipEditor, Popover, editable, type Editing, type Point } from './Actions'
import { ClipTools, dragFile, canDragFile } from './ClipTools'
import { FilterPanel, remember } from './FilterPanel'

type Queue = { pending: [number, string][]; done: number }
type Selection = { index: number; clip: Clip }
const command = (action: object) => invoke<Queue>('clipboard_action', { action })

export function ClipboardCards({ onFirstPaint }: { onFirstPaint?: () => void }) {
  const t = useTranslation()
  const { filter, change, result, edit, error, loading } = useHistory(true)
  const ready = !!result || !!error
  const revealed = useRef(false)
  useEffect(() => {
    if (!onFirstPaint || revealed.current) return
    let frame = 0
    const show = () => {
      if (revealed.current) return
      revealed.current = true
      onFirstPaint()
    }
    // 等首批卡片或错误提示完成合成。慢查询和后台 WebKit 暂停帧回调时先展示主题加载页。
    if (ready)
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(show)
      })
    const timer = setTimeout(show, ready ? 180 : 240)
    return () => {
      clearTimeout(timer)
      cancelAnimationFrame(frame)
    }
  }, [ready, onFirstPaint])
  const [config, setConfig] = useState(() => readClipboardConfig())
  const [expanded, expand] = useState(false)
  const [queue, setQueue] = useState<Queue>({ pending: [], done: 0 })
  const [popup, pop] = useState<{ type: 'filter' | 'menu' | 'merge' | 'queue'; point: Point }>()
  const [editing, editor] = useState<Editing>()
  const [notice, tell] = useState<{ message: string; undo?: number }>()
  const [delimiter, separate] = useState('\n')
  const [custom, customize] = useState(false)
  const [selected, select] = useState<Selection[]>([])
  const [cursor, move] = useState(0)
  const anchor = useRef(0)
  const generation = useRef(0)
  const tray = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const focusTray = () => tray.current?.focus({ preventScroll: true })
  const close = () => {
    pop(undefined)
    focusTray()
  }
  const fail = () => tell({ message: t('操作失败，请重试') })
  const track = useTrack(result, fail)
  const count = result?.matched ?? 0
  const index = Math.min(cursor, Math.max(0, count - 1))
  const current = track.at(index)?.clip ?? selected.find((item) => item.index === index)?.clip
  const items = selected.length ? selected.map((s) => s.clip) : current ? [current] : []
  const ids = items.map((c) => c.id)
  const canJoin = items.every((c) => c.kind !== 'image')
  const multi = items.length > 1
  const boards = ['common', 'snippets', 'design', ...config.boards]
  const direct = config.direct
  const first = Math.max(0, Math.round(track.left / track.step))
  function focusSearch() {
    input.current?.focus()
    input.current?.select()
  }
  useEffect(() => {
    focusTray()
    void invoke<ClipboardConfig & { enabled?: boolean }>('extension_settings', { plugin: 'clipboard' })
      .then(async (raw) => {
        const value = readClipboardConfig(raw ?? undefined)
        if (value.direct)
          value.direct = !!raw.enabled && (await invoke<boolean>('clipboard_access', { request: false }))
        setConfig(value)
      })
      .catch(fail)
    void command({ action: 'status' })
      .then((value) => {
        if (Array.isArray(value?.pending)) setQueue(value)
      })
      .catch(fail)
    if (!isMacDesktop) return
    const off = getCurrentWindow().listen('motion-find-clipboard', focusSearch)
    return () => {
      void off.then((release) => release(), console.error)
    }
  }, [])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => tell(undefined), notice.undo ? 8000 : 2800)
    return () => clearTimeout(timer)
  }, [notice])
  useEffect(() => {
    if (!expanded) {
      track.reveal(index)
      if (track.row.current) track.scroll(track.row.current)
    }
  }, [expanded])
  function search(fields: Filter) {
    generation.current++
    expand(false)
    select([])
    anchor.current = 0
    move(0)
    change(fields)
    track.row.current?.scrollTo(0, 0)
  }
  function choose(i: number, mods: { shiftKey?: boolean; metaKey?: boolean; ctrlKey?: boolean } = {}) {
    if (i < 0 || i >= count || loading) return
    const clip = track.at(i)?.clip
    const request = ++generation.current
    focusTray()
    remember(filter.query)
    if (mods.shiftKey) {
      const start = Math.min(anchor.current, count - 1)
      if (Math.abs(i - start) >= 1000) {
        tell({ message: t('最多选择 1000 条') })
        return
      }
      void track
        .range(start, i)
        .then((values) => {
          if (request === generation.current)
            select(values.map((clip, j) => ({ clip, index: start + (i >= start ? j : -j) })))
        })
        .catch(fail)
    } else if ((mods.metaKey || mods.ctrlKey) && clip) {
      const previous = selected.length ? selected : current ? [{ clip: current, index }] : []
      if (previous.some((s) => s.clip.id === clip.id)) {
        const rest = previous.filter((s) => s.clip.id !== clip.id)
        select(rest)
        i = rest.at(-1)?.index ?? i
      } else {
        if (previous.length >= 1000) {
          tell({ message: t('最多选择 1000 条') })
          return
        }
        select([...previous, { clip: { ...clip, thumb: null }, index: i }])
      }
      anchor.current = i
    } else {
      select(clip ? [{ clip: { ...clip, thumb: null }, index: i }] : [])
      anchor.current = i
    }
    move(i)
    track.reveal(i)
  }
  function togglePreview() {
    if (!current && !expanded) return
    focusTray()
    expand((open) => !open)
  }
  function show(type: NonNullable<typeof popup>['type'], node?: HTMLElement) {
    const rect = node?.getBoundingClientRect()
    pop({
      type,
      point: rect ? { x: rect.left, y: rect.bottom + 6 } : { x: innerWidth / 2 - 145, y: innerHeight / 2 - 72 },
    })
  }
  function send(copy = false, plain = false, clips = items, separator = '\n') {
    if (
      loading ||
      !clips.length ||
      (clips.length > 1 && clips.some((c) => c.kind === 'image')) ||
      (plain && clips[0].kind === 'image')
    )
      return
    remember(filter.query)
    void command({ action: 'send', ids: clips.map((c) => c.id), separator, plain, copy }).catch(fail)
  }
  function submit(plain = false) {
    if (loading) return
    if (multi) {
      if (canJoin) show('merge')
      else addQueue()
    } else send(false, plain)
  }
  async function update(action: Edit) {
    const [token, n] = await edit(action)
    generation.current++
    select([])
    if (action.action === 'batch' && action.group === undefined) {
      expand(false)
      tell({ message: t('已移除 {0} 条记录', n), undo: token })
      if (queue.pending.length) void command({ action: 'status' }).then(setQueue).catch(fail)
    }
    if (action.action === 'undo') tell({ message: t('已恢复 {0} 条记录', n) })
  }
  const mutate = (action: Edit) => void update(action).catch(fail)
  const star = (clip: Clip) =>
    mutate({ action: 'batch', ids: [clip.id], group: clip.groups.length ? '' : 'common' })
  function saveQueue(next: number[], reset = false) {
    if (next.length > 1000) {
      tell({ message: t('最多选择 1000 条') })
      return
    }
    void command({ action: 'queue', ids: next, reset })
      .then((value) => {
        setQueue(value)
        if (!next.length) close()
        else show('queue')
      })
      .catch(fail)
  }
  const pending = queue.pending.map((v) => v[0])
  const addQueue = () => saveQueue([...pending, ...ids], !pending.length)
  const next = () => void command({ action: 'next', copy: !direct }).then(setQueue).catch(fail)
  function reorder(from: number, to: number) {
    if (!Number.isInteger(from) || from < 0 || from >= pending.length || to < 0 || to >= pending.length) return
    const order = pending.slice()
    order.splice(to, 0, ...order.splice(from, 1))
    saveQueue(order)
  }
  return (
    <div
      className="clip-tray"
      ref={tray}
      tabIndex={-1}
      onContextMenu={(e) => {
        if (!(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) e.preventDefault()
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || editing || popup) return
        const cmd = e.metaKey || e.ctrlKey
        const key = e.key.toLowerCase()
        if (key === 'escape') {
          e.preventDefault()
          if (expanded) togglePreview()
          else if (multi) choose(index)
          else if (filter.query) search({ query: '' })
          else void openCards()
          return
        }
        if (cmd && key === 'k' && !multi && current && current.kind !== 'file' && !loading) {
          e.preventDefault()
          editor({ clip: current, mode: 'tools' })
          return
        }
        if (cmd && key === 'f') {
          e.preventDefault()
          focusSearch()
          return
        }
        if (e.target === input.current) {
          if (key === 'arrowdown') {
            e.preventDefault()
            focusTray()
          }
          if (key !== 'enter') return
        }
        if (e.target instanceof HTMLButtonElement && (key === ' ' || key === 'enter')) return
        if (key === 'arrowleft' || key === 'arrowright') {
          e.preventDefault()
          choose(index + (key === 'arrowleft' ? -1 : 1), { shiftKey: e.shiftKey })
        } else if (key === 'enter') {
          e.preventDefault()
          if (!e.repeat) submit(e.shiftKey && current?.kind !== 'image')
        } else if (key === ' ') {
          e.preventDefault()
          if (!e.repeat) togglePreview()
        } else if ((cmd || e.altKey) && /^Digit[1-9]$/.test(e.code)) {
          e.preventDefault()
          const quick = track.at(first + Number(e.code.slice(-1)) - 1)
          if (quick && !e.repeat) send(!cmd, false, [quick.clip])
        } else if (cmd && key === 'c' && !window.getSelection()?.toString()) {
          e.preventDefault()
          send(true)
        } else if (cmd && key === 'backspace' && ids.length) {
          e.preventDefault()
          if (!e.repeat && !loading) mutate({ action: 'batch', ids })
        } else if (cmd && key === 'z' && notice?.undo) {
          e.preventDefault()
          mutate({ action: 'undo', token: notice.undo })
        } else if (cmd && current && !multi && (key === 'r' || key === 'e')) {
          e.preventDefault()
          if (key === 'r' || editable(current)) editor({ clip: current, mode: key === 'e' ? 'text' : 'rename' })
        } else if (key.length === 1 && !cmd && !e.altKey) input.current?.focus()
      }}
    >
      <div className="clip-tools">
        <label className="extensions-search">
          <Search size={15} />
          <input
            ref={input}
            maxLength={256}
            placeholder={t('搜索剪贴板')}
            value={filter.query ?? ''}
            onChange={(e) => search({ query: e.target.value })}
          />
        </label>
        <button
          className="icon-button"
          title={t('筛选')}
          aria-pressed={!!(filter.source || filter.kind || filter.favorite || filter.since || filter.until)}
          onClick={(e) => show('filter', e.currentTarget)}
        >
          <ListFilter size={17} />
        </button>
        <div className="clip-boards">
          {['', ...boards].map((g) => (
            <button
              key={g}
              aria-pressed={(filter.group ?? '') === g}
              onClick={() => {
                search({ group: g })
                focusTray()
              }}
              onDragOver={(e) => {
                if (g) e.preventDefault()
              }}
              onDrop={(e) => {
                e.preventDefault()
                const id = Number(e.dataTransfer.getData('text/x-motion-clip'))
                if (g && id) mutate({ action: 'batch', ids: ids.includes(id) ? ids : [id], group: g })
              }}
            >
              {g ? <b /> : <History size={16} />}
              {g ? boardName(g) : t('剪贴板历史')}
            </button>
          ))}
        </div>
        {!!pending.length && (
          <button className="clip-progress" onClick={(e) => show('queue', e.currentTarget)}>
            <ListOrdered size={16} />
            {queue.done + 1}/{queue.done + pending.length}
          </button>
        )}
        <button className="icon-button" title={t('管理剪贴板历史')} onClick={() => void openCards(true)}>
          <Puzzle size={17} />
        </button>
        <button className="icon-button" title={t('关闭')} onClick={() => void openCards()}>
          <X size={18} />
        </button>
      </div>
      {expanded ? (
        <div className="clip-expanded" role="region" aria-label={t('预览')}>
          <button
            className="icon-button"
            title={t('上一条')}
            disabled={index <= 0}
            onClick={() => choose(index - 1)}
          >
            <ChevronLeft size={20} />
          </button>
          <div
            key={current?.id}
            className="clip-preview"
            tabIndex={0}
            onPointerDown={(e) => dragFile(e, current, fail)}
            onDoubleClick={togglePreview}
          >
            {current && <Preview clip={current} query={filter.query} />}
          </div>
          <button
            className="icon-button"
            title={t('下一条')}
            disabled={index >= count - 1}
            onClick={() => choose(index + 1)}
          >
            <ChevronRight size={20} />
          </button>
        </div>
      ) : (
        <div
          className="clip-track"
          ref={track.row}
          onScroll={(e) => track.scroll(e.currentTarget)}
          onWheel={(e) => {
            if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY
          }}
        >
          {!count ? (
            <div className="clip-empty">
              {loading ? t('正在加载…') : error || (result?.total ? t('没有匹配的记录') : t('暂无剪贴板记录'))}
            </div>
          ) : (
            <div className="clip-rail" style={{ width: count * track.step - 16 }}>
              {track.positions.map((i) => {
                const data = track.at(i)
                const style = { left: i * track.step, width: track.step - 16 }
                if (!data) return <div className="clip-card clip-placeholder" style={style} key={-i - 1} />
                const { clip: c, icons } = data
                const order = ids.indexOf(c.id)
                return (
                  <div
                    key={c.id}
                    className={'clip-card clip-' + c.kind}
                    style={style}
                    aria-current={i === index}
                    data-selected={order >= 0}
                    draggable={!canDragFile(c)}
                    onPointerDown={(e) => {
                      if (!(e.target as Element).closest('.clip-card-head')) dragFile(e, c, fail)
                    }}
                    onDragStart={(e) => e.dataTransfer.setData('text/x-motion-clip', String(c.id))}
                    onClick={(e) => choose(i, e)}
                    onDoubleClick={() => send(false, false, [c])}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      if (loading) return
                      if (order < 0) choose(i)
                      pop({ type: 'menu', point: { x: e.clientX, y: e.clientY } })
                    }}
                  >
                    <div className="clip-card-head" draggable={canDragFile(c)}>
                      <span title={c.source}>
                        <strong>
                          <Match text={c.title || t(kinds[c.kind])} query={filter.query} />
                        </strong>
                        <small>
                          {new Date(c.stamp).toLocaleString(undefined, {
                            month: 'numeric',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </small>
                      </span>
                      {multi && order >= 0 ? <b>{order + 1}</b> : <Source clip={c} icons={icons} />}
                    </div>
                    <div className="clip-preview">
                      <Preview clip={c} compact query={filter.query} />
                    </div>
                    <footer>
                      <button
                        title={c.groups.length ? t('移出收藏') : t('加入收藏')}
                        onDoubleClick={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation()
                          focusTray()
                          star(c)
                        }}
                      >
                        <Star className={c.groups.length ? 'clip-gold' : ''} size={14} />
                      </button>
                      {c.format}
                      {(c.copies ?? 0) > 1 && ' ×' + c.copies}
                      <span>{i >= first && i < first + 9 && '⌘ ' + (i - first + 1)}</span>
                    </footer>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}
      <div className="clip-bottom">
        <span role="status">
          {notice ? (
            <>
              {notice.message}
              {notice.undo && (
                <button onClick={() => mutate({ action: 'undo', token: notice.undo! })}>{t('撤销')}</button>
              )}
            </>
          ) : multi ? (
            t('已选择 {0} 条', ids.length)
          ) : expanded && current ? (
            `${index + 1} / ${count} · ${current.source} · ${current.format}`
          ) : (
            t('共 {0} 条', count)
          )}
        </span>
        {!multi && current && current.kind !== 'file' && (
          <button disabled={loading} onClick={() => editor({ clip: current, mode: 'tools' })}>
            {current.kind === 'image' ? t('提取文字') : t('文本转换')} <kbd>⌘K</kbd>
          </button>
        )}
        {!!pending.length && <button onClick={next}>{direct ? t('粘贴下一条') : t('复制下一条')}</button>}
        {multi ? (
          <>
            <button onClick={addQueue}>
              <ListOrdered size={15} />
              {t('加入粘贴队列')}
            </button>
            <button onClick={() => mutate({ action: 'batch', ids, group: 'common' })}>{t('加入收藏')}</button>
            <button onClick={() => mutate({ action: 'batch', ids })}>{t('删除')}</button>
          </>
        ) : (
          <button disabled={!current} aria-expanded={expanded} onClick={togglePreview}>
            {expanded ? t('收起') : t('预览')} <kbd>Space</kbd>
          </button>
        )}
        {(!multi || canJoin) && (
          <button disabled={!current || loading} onClick={() => submit()}>
            {multi ? t('合并内容') : direct ? t('粘贴') : t('复制')} <kbd>↵</kbd>
          </button>
        )}
      </div>
      {popup?.type === 'menu' && items.length > 0 && (
        <ClipMenu
          items={items}
          boards={boards}
          point={popup.point}
          close={close}
          edit={mutate}
          editor={editor}
          copy={() => send(true)}
          paste={direct ? (plain) => send(false, plain) : undefined}
          plainCopy={!direct ? () => send(true, true) : undefined}
          preview={togglePreview}
          merge={() => show('merge')}
          queue={addQueue}
        />
      )}
      {popup && popup.type !== 'menu' && (
        <Popover point={popup.point} close={close}>
          {popup.type === 'filter' && (
            <FilterPanel filter={filter} sources={result?.sources ?? []} change={search} close={close} />
          )}
          {popup.type === 'merge' && (
            <div className="clip-merge">
              <strong>{t('合并内容')}</strong>
              <div>
                {['\n', ' ', ', ', null].map((v, i) => (
                  <button
                    key={i}
                    aria-pressed={custom ? v === null : delimiter === v}
                    onClick={() => {
                      customize(v === null)
                      separate(v ?? '')
                    }}
                  >
                    {[t('换行'), t('空格'), t('逗号'), t('自定义')][i]}
                  </button>
                ))}
              </div>
              {custom && (
                <input
                  autoFocus
                  maxLength={48}
                  aria-label={t('分隔符')}
                  value={delimiter}
                  onChange={(e) => separate(e.target.value)}
                />
              )}
              <pre>
                {items
                  .slice(0, 10)
                  .map((c) => c.summary)
                  .join(delimiter)}
              </pre>
              <footer>
                <button onClick={() => send(true, true, items, delimiter)}>{t('复制')}</button>
                {direct && (
                  <button className="primary" onClick={() => send(false, true, items, delimiter)}>
                    {t('粘贴')}
                  </button>
                )}
              </footer>
            </div>
          )}
          {popup.type === 'queue' && (
            <div className="clip-queue">
              <div>
                <strong>{t('粘贴队列')}</strong>
                <button title={t('反转顺序')} onClick={() => saveQueue(pending.slice().reverse())}>
                  <ArrowDownUp size={15} />
                </button>
              </div>
              <ol>
                {queue.pending.map(([id, name], i) => (
                  <li
                    key={id + '-' + i}
                    draggable
                    onDragStart={(e) => e.dataTransfer.setData('text/x-motion-position', String(i))}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault()
                      reorder(parseInt(e.dataTransfer.getData('text/x-motion-position')), i)
                    }}
                  >
                    <GripVertical size={14} />
                    <span>
                      {queue.done + i + 1}. {name}
                    </span>
                    <button title={t('移除')} onClick={() => saveQueue(pending.filter((_, j) => i !== j))}>
                      <X size={14} />
                    </button>
                  </li>
                ))}
              </ol>
              <footer>
                <button onClick={() => saveQueue([], true)}>{t('停止')}</button>
                <button className="primary" onClick={next}>
                  {direct ? t('粘贴下一条') : t('复制下一条')}
                </button>
              </footer>
            </div>
          )}
        </Popover>
      )}
      {editing?.mode === 'tools' ? (
        <ClipTools
          clip={editing.clip}
          direct={direct}
          close={() => {
            editor(undefined)
            focusTray()
          }}
        />
      ) : (
        editing && (
          <ClipEditor
            value={editing}
            close={() => {
              editor(undefined)
              focusTray()
            }}
            save={update}
          />
        )
      )}
    </div>
  )
}
