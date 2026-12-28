import { getCurrentWindow } from '@tauri-apps/api/window'
import { isMacDesktop } from '../../../platform/runtime'
import { invoke } from '@tauri-apps/api/core'
import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, History, Puzzle, Search, Star, X } from 'lucide-react'
import { useTranslation } from '../../i18n'
import { boardName, copyClip, kinds, readClipboardConfig, type ClipboardConfig, openCards, useHistory, type Clip } from './history'
import { Preview, Source } from './Preview'

export function ClipboardCards({ onFirstPaint }: { onFirstPaint?: () => void }) {
  const t = useTranslation()
  const { filter, change, result, select, current, edit, error, loading } = useHistory(true)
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
    if (ready) frame = requestAnimationFrame(() => { frame = requestAnimationFrame(show) })
    const timer = setTimeout(show, ready ? 180 : 240)
    return () => {
      clearTimeout(timer)
      cancelAnimationFrame(frame)
    }
  }, [ready, onFirstPaint])
  const [config, setConfig] = useState(() => readClipboardConfig())
  useEffect(() => {
    void invoke<ClipboardConfig | null>('extension_settings', { plugin: 'clipboard' })
      .then(value => setConfig(readClipboardConfig(value ?? undefined))).catch(() => fail(true))
  }, [])
  const [expanded, expand] = useState(false)
  const [failed, fail] = useState(false)
  const tray = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const row = useRef<HTMLDivElement>(null)
  const items = result?.items ?? []
  const index = current ? items.indexOf(current) : -1
  const pages = result ? Math.ceil(result.matched / result.limit) : 0
  const focusTray = () => tray.current?.focus({ preventScroll: true })
  function choose(item?: Clip) {
    if (!item) return
    focusTray()
    select(item.id)
  }
  function togglePreview() {
    if (!current) return
    focusTray()
    expand(open => !open)
  }
  const copy = (c?: Clip) => { if (c && !loading) void copyClip(c.id).catch(() => fail(true)) }
  const star = (c: Clip, group?: string) => {
    focusTray()
    const groups = group ? [...new Set([...c.groups, group])] : c.groups.length ? [] : ['common']
    void edit({ action: 'star', id: c.id, groups }).catch(() => fail(true))
  }
  function focusSearch() {
    input.current?.focus()
    input.current?.select()
  }
  useEffect(() => {
    focusTray()
    if (!isMacDesktop) return
    const off = getCurrentWindow().listen('motion-find-clipboard', focusSearch)
    return () => { void off.then(release => release(), console.error) }
  }, [])
  useEffect(() => {
    row.current?.querySelector('[aria-current=true]')?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
  }, [current?.id, expanded])
  return <div className="clip-tray" ref={tray} tabIndex={-1} onKeyDown={e => {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Escape') {
      e.preventDefault()
      if (expanded) togglePreview()
      else if (filter.query) change({ query: '' })
      else void openCards()
      return
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault()
      focusSearch()
      return
    }
    // 搜索框保留文本编辑按键，下方向键转到搜索结果。按钮的空格和回车交给浏览器。
    if (e.target === input.current) {
      if (e.key === 'ArrowDown') { e.preventDefault(); focusTray() }
      if (e.key !== 'Enter') return
    }
    if (e.target instanceof HTMLButtonElement && (e.key === ' ' || e.key === 'Enter')) return
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault()
      choose(items[index + (e.key === 'ArrowLeft' ? -1 : 1)])
    } else if (e.key === 'Enter') {
      e.preventDefault()
      copy(current)
    } else if (e.key === ' ') {
      e.preventDefault()
      if (!e.repeat) togglePreview()
    } else if (e.altKey && /^Digit[1-9]$/.test(e.code)) {
      e.preventDefault()
      copy(items[Number(e.code.slice(-1)) - 1])
    } else if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) input.current?.focus()
  }}>
    <div className="clip-tools">
      <label className="extensions-search"><Search size={15}/><input ref={input} placeholder={t('搜索剪贴板')} value={filter.query ?? ''} onChange={e => { expand(false); change({ query: e.target.value }) }}/></label>
      <div className="clip-boards">{['', 'common', 'snippets', 'design', ...config.boards].map(g =>
        <button key={g} aria-pressed={(filter.group ?? '') === g} onClick={() => { change({ group: g }); expand(false); focusTray() }}
          onDragOver={e => { if (g) e.preventDefault() }} onDrop={e => {
            e.preventDefault()
            const c = items.find(c => String(c.id) === e.dataTransfer.getData('text/x-motion-clip'))
            if (g && c) star(c, g)
          }}>
          {g ? <b/> : <History size={16}/>}{g ? boardName(g) : t('剪贴板历史')}</button>)}</div>
      <button className="icon-button" title={t('管理剪贴板历史')} onClick={() => void openCards(true)}><Puzzle size={17}/></button>
      <button className="icon-button" title={t('关闭')} onClick={() => void openCards()}><X size={18}/></button>
    </div>
    {expanded && current ? <div className="clip-expanded" role="region" aria-label={t('预览')}>
        <button className="icon-button" title={t('上一条')} disabled={index <= 0} onClick={() => choose(items[index-1])}><ChevronLeft size={20}/></button>
        <div key={current.id} className="clip-preview" tabIndex={0} onDoubleClick={togglePreview}><Preview clip={current}/></div>
        <button className="icon-button" title={t('下一条')} disabled={index >= items.length - 1} onClick={() => choose(items[index+1])}><ChevronRight size={20}/></button>
      </div>
      : <div className="clip-track" ref={row} key={result?.page} onWheel={e => {
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY
      }}>
        {!items.length && <div className="clip-empty">{loading ? t('正在加载…') : error || (result?.total ? t('没有匹配的记录') : t('暂无剪贴板记录'))}</div>}
        {items.map((c,i) => <div key={c.id} className={'clip-card clip-' + c.kind} aria-current={c === current} draggable onDragStart={e => e.dataTransfer.setData('text/x-motion-clip', String(c.id))}
          onClick={() => choose(c)} onDoubleClick={() => copy(c)} onContextMenu={e => { e.preventDefault(); star(c) }}>
          <div><span>{t(kinds[c.kind])}<small>{new Date(c.stamp).toLocaleString(undefined, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</small></span><Source clip={c} icons={result!.icons}/></div>
          <div className="clip-preview"><Preview clip={c} compact/></div>
          <footer><button title={c.groups.length ? t('移出收藏') : t('加入收藏')} onClick={e => { e.stopPropagation(); star(c) }}><Star className={c.groups.length ? 'clip-gold' : ''} size={14}/></button>{c.format}<span>{i < 9 && '⌥ ' + (i+1)}</span></footer>
        </div>)}
      </div>}
    <div className="clip-bottom">
      <span>{failed ? t('操作失败，请重试') : expanded && current && result
        ? `${result.page * result.limit + index + 1} / ${result.matched} · ${current.source} · ${current.format}`
        : t('共 {0} 条', result?.matched ?? 0)}</span>
      {result && pages > 1 && <><button disabled={loading || !result.page} onClick={() => { focusTray(); change({ page: result.page - 1 }) }}><ChevronLeft size={16}/></button>
        {result.page + 1} / {pages}<button disabled={loading || result.page + 1 >= pages} onClick={() => { focusTray(); change({ page: result.page + 1 }) }}><ChevronRight size={16}/></button></>}
      <button disabled={!current} aria-expanded={expanded} onClick={togglePreview}>{expanded ? t('收起') : t('预览')} <kbd>Space</kbd></button>
      <button disabled={!current} onClick={() => copy(current)}>{t('复制')} <kbd>↵</kbd></button>
    </div>
  </div>
}
