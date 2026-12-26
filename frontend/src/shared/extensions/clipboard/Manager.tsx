import { Fragment, useEffect, useRef, useState } from 'react'
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, ChevronsDownUp, ClipboardList, Copy, CornerDownLeft, Ellipsis, Expand, ListFilter, PanelBottom, Plus, Search, Star, Trash2, X } from 'lucide-react'
import { useLocale, useTranslation } from '../../i18n'
import { Modal } from '../../ui/primitives'
import { boardName, bodyOf, copyClip, dayName, durations, kinds, openCards, timeRange, titleOfClip, useHistory, type Clip, type ClipboardConfig, type Edit, type InsertClip } from './history'
import { Preview, Source } from './Preview'
import './clipboard.css'

type Props = {
  config: ClipboardConfig; enabled: boolean; insert?: InsertClip
  save: (value: ClipboardConfig, enabled: boolean) => Promise<void>
}

function Shortcut({ shortcut, save }: { shortcut: string; save: (value: string) => void }) {
  const t = useTranslation()
  const [recording, record] = useState(false)
  const keys = shortcut.replace('Super+', '⌘').replace('Alt+', '⌥').replace('Control+', '⌃').replace('Shift+', '⇧').replace(/Key|Digit/, '')
  return <div className="clip-shortcut">
    <button className="soft-button" onClick={e => { e.currentTarget.focus(); record(true) }} onBlur={() => record(false)}
      onKeyDown={e => {
        if (!recording || e.key === 'Tab') return
        e.preventDefault()
        e.stopPropagation()
        if (e.key === 'Backspace' || e.key === 'Delete') { save(''); record(false); return }
        if (!e.ctrlKey && !e.metaKey && !e.altKey) return
        if (!/^(Key[A-Z]|Digit[0-9]|Space|F([1-9]|1[0-9]))$/.test(e.code)) return
        const mods = [e.ctrlKey && 'Control', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Super']
        record(false)
        save([...mods.filter(Boolean), e.code].join('+'))
      }}>{recording ? t('请按组合键') : keys || t('未设置')}</button>
    {shortcut && <button className="icon-button" title={t('清除快捷键')} onClick={() => save('')}><X size={15}/></button>}
  </div>
}

type Confirm = { title: string; text: string; action: () => void; button: string }
export function ClipboardManager({ config, enabled, save, insert }: Props) {
  const t = useTranslation()
  const locale = useLocale()
  const { result, filter, change, current, select, loading, edit, error } = useHistory()
  const [tab, showTab] = useState(0)
  const [period, setPeriod] = useState(0)
  const [hidden, fold] = useState<string[]>([])
  const [popup, setPopup] = useState<'preview' | 'new' | 'boards'>()
  const [confirm, ask] = useState<Confirm>()
  const [name, rename] = useState('')
  const [pending, lock] = useState(false)
  const [notice, tell] = useState<{ message: string; undo?: number }>()
  const [problem, report] = useState('')
  const list = useRef<HTMLDivElement>(null)
  const boards = ['common', 'snippets', 'design', ...config.boards]
  const items = result?.items ?? []
  const days = [...new Set(items.map(i => i.day))]
  const visible = items.filter(i => !hidden.includes(i.day))
  const clip = current && !hidden.includes(current.day) ? current : visible[0]
  const pages = Math.ceil((result?.matched ?? 0) / (result?.limit || 1))
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => tell(undefined), notice.undo ? 8000 : 2000)
    return () => clearTimeout(timer)
  }, [notice])
  useEffect(() => {
    fold([])
    list.current?.scrollTo(0, 0)
  }, [filter])

  async function run(action: () => Promise<void>) {
    if (pending) return
    lock(true)
    report('')
    try { await action() } catch (e) {
      report(e === 'shortcut' ? t('快捷键不可用，请换一个组合') : t('操作失败，请重试'))
    } finally { lock(false) }
  }
  function update(fields: Partial<ClipboardConfig>, on = enabled) {
    const next = { ...config, ...fields }
    const apply = () => void run(() => save(next, on))
    if (result?.total && next.days && (!config.days || next.days < config.days || (config.protect && !next.protect))) {
      ask({ title: t('更改保留规则？'), text: t('超出保留期限的记录会自动删除，此操作无法撤销。'), action: apply, button: t('确认') })
    } else apply()
  }
  function mutate(action: Edit) {
    void run(async () => {
      const [token, count] = await edit(action)
      if (action.action === 'undo') tell({ message: t('已恢复 {0} 条记录', count) })
      if (action.action === 'clear' || action.action === 'delete') tell({ message: t('已移除 {0} 条记录', count), undo: count ? token : undefined })
    })
  }
  function clear(day?: string) {
    if (!result || loading) return
    const scope = day ? dayName(day, locale) : t('当前筛选范围')
    ask({ title: t('清理剪贴板历史？'), text: t('范围：{0}，共 {1} 条。', scope, day ? result.days[day] : result.matched)
      + (config.protect ? t('保留已收藏的记录。') : t('包含已收藏的记录。')), button: t('清理'),
      action: () => mutate({ action: 'clear', filter: { ...filter, day, maxId: result.maxId }, protect: config.protect }) })
  }
  function star(c: Clip, group?: string) {
    const groups = group ? (c.groups.includes(group) ? c.groups.filter(g => g !== group) : [...c.groups, group]) : (c.groups.length ? [] : ['common'])
    mutate({ action: 'star', id: c.id, groups })
  }
  function copy(c: Clip) {
    void run(async () => { await copyClip(c.id); tell({ message: t('已复制') }) })
  }
  function createGroup() {
    const value = name.trim()
    if (!value || boards.some(b => b === value || boardName(b) === value)) return
    void run(async () => {
      await save({ ...config, boards: [...config.boards, value] }, enabled)
      rename('')
      setPopup(undefined)
    })
  }
  function move(index: number) {
    const target = visible[index]
    if (target) {
      select(target.id)
      list.current?.querySelector('[data-clip="' + target.id + '"]')?.scrollIntoView({ block: 'nearest' })
    }
  }
  return <div className="clip-manager" onKeyDown={e => {
    if (e.nativeEvent.isComposing || popup || confirm || tab === 2 || !clip || !(e.target instanceof HTMLElement)
      || e.target.closest('select,button,dialog:not(.extensions-dialog)')) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      move(visible.indexOf(clip) + (e.key === 'ArrowDown' ? 1 : -1))
    } else if (e.key === ' ' && !e.target.closest('input')) { e.preventDefault(); setPopup('preview') }
    else if (e.key === 'Enter' && !loading) { e.preventDefault(); copy(clip) }
  }}>
    <div className="clip-tabs">{['历史记录', '收藏夹', '设置'].map((label, i) =>
      <button key={label} aria-pressed={tab === i} onClick={() => { showTab(i); setPeriod(0); change({ favorite: i === 1, query: '', group: '', kind: '', since: undefined, until: undefined }) }}>{t(label)}</button>)}
      <button className="soft-button" onClick={() => void run(() => openCards())}><PanelBottom size={16}/>{t('底部卡片')}</button>
    </div>
    {(problem || error) && <div role="alert">{problem || error}<button onClick={() => { report(''); change({}) }}>{t('重试')}</button></div>}
    {tab === 2 ? <div className="clip-settings">
      <div><span>{t('底部卡片快捷键')}<small>{t('启用后全局生效，可留空。')}</small></span><Shortcut shortcut={config.shortcut} save={shortcut => update({ shortcut })}/></div>
      <label><span>{t('保留历史记录')}</span><select value={config.days} onChange={e => update({ days: Number(e.target.value) })}>
        {durations.map(days => <option key={days} value={days}>{days === 365 ? t('1 年') : days ? t('{0} 天', days) : t('永久保留')}</option>)}</select></label>
      <label className="extension-option">{t('清理时保留收藏')}<input type="checkbox" checked={config.protect} onChange={() => update({ protect: !config.protect })}/></label>
      <div>{t('清理历史记录')}<button className="soft-button destructive-button" disabled={!result?.total || loading} onClick={() => clear()}>{t('清理全部')}</button></div>
      <p>{t('记录仅保存在此 Mac，不参与项目同步。停用会停止记录，已有内容仍按保留规则清理。')}</p>
    </div> : <>
      <div className="clip-filters">
        <label className="extensions-search"><Search size={15}/><input type="search" value={filter.query ?? ''} placeholder={t('搜索内容或来源应用')} onChange={e => change({ query: e.target.value })}/></label>
        <label><CalendarDays size={15}/><select aria-label={t('时间范围')} value={period} onChange={e => {
          const d = Number(e.target.value)
          setPeriod(d)
          change({ since: undefined, until: undefined, ...timeRange(d) })
        }}>{[0, 1, -1, 7, 30, 90, 180, 365].map(d => <option value={d} key={d}>{d === 0 ? t('全部时间') : d === 1 ? t('今天') : d === -1 ? t('昨天') : t('近 {0} 天', d)}</option>)}</select></label>
        <label><ListFilter size={15}/><select aria-label={t('内容类型')} value={filter.kind ?? ''} onChange={e => change({ kind: e.target.value })}>
          <option value="">{t('全部类型')}</option>{Object.entries(kinds).map(([key, text]) => <option key={key} value={key}>{t(text)}</option>)}</select></label>
        <button className="clip-clear" disabled={loading || !result || result.matched <= (config.protect ? result.protected : 0)} onClick={() => clear()}><Trash2 size={15}/>{t('清理')}</button>
      </div>
      {tab === 1 && <div className="clip-boards"><button aria-pressed={!filter.group} onClick={() => change({ group: '' })}>{t('全部收藏')}</button>
        {boards.map(g => <button key={g} aria-pressed={filter.group === g} onClick={() => change({ group: g })}>{boardName(g)}</button>)}
        <button title={t('新建分组')} onClick={() => setPopup('new')}><Plus size={16}/></button>
      </div>}
      {items.length ? <div className="clip-grid">
        <div className="clip-timeline" ref={list} tabIndex={0}>
          {days.map(day => <Fragment key={day}>
            <div className="clip-day"><button aria-expanded={!hidden.includes(day)} onClick={() => fold(hidden.includes(day) ? hidden.filter(d => d !== day) : [...hidden, day])}>
              {hidden.includes(day) ? <ChevronRight size={14}/> : <ChevronDown size={14}/>}{dayName(day, locale)}<small>{t('{0} 条', result!.days[day])}</small></button>
              <button className="icon-button" title={t('按天清理')} disabled={loading} onClick={() => clear(day)}><Trash2 size={14}/></button></div>
            {!hidden.includes(day) && items.filter(i => i.day === day).map(c => <div className="clip-record" key={c.id} data-clip={c.id} aria-current={clip === c}
              onClick={() => { select(c.id); list.current?.focus({ preventScroll: true }) }} onDoubleClick={() => copy(c)}
              onContextMenu={e => { e.preventDefault(); select(c.id); setPopup('boards') }}>
              <Source clip={c} icons={result!.icons}/>
              <div><strong>{titleOfClip(c)}</strong><small>{c.source} · {c.kind === 'code' ? c.format : t(kinds[c.kind])}</small></div>
              {!!c.groups.length && <Star className="clip-gold" size={12}/>}<time>{new Date(c.stamp).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12: false })}</time>
            </div>)}
          </Fragment>)}
        </div>
        {clip ? <div className="clip-detail">
          <div><strong>{titleOfClip(clip)}</strong>
            <button className="icon-button" title={clip.groups.length ? t('移出收藏') : t('加入收藏')} onClick={() => star(clip)}><Star className={clip.groups.length ? 'clip-gold' : ''} size={17}/></button>
            <button className="icon-button" title={t('放大预览')} onClick={() => setPopup('preview')}><Expand size={16}/></button>
            <button className="icon-button" title={t('收藏分组')} onClick={() => setPopup('boards')}><Ellipsis size={17}/></button>
          </div>
          <div className="clip-preview" key={clip.id}><Preview clip={clip}/></div>
          <dl><dt>{t('来源')}</dt><dd><Source clip={clip} icons={result!.icons}/>{clip.source}</dd>
            <dt>{t('复制时间')}</dt><dd>{new Date(clip.stamp).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })}</dd>
            <dt>{t('格式')}</dt><dd>{clip.format} · {clip.size < 1024 ? clip.size + ' B' : (clip.size/1024).toFixed(1) + ' KB'}</dd></dl>
          <div><button className="icon-button destructive-button" title={t('删除记录')} onClick={() => mutate({ action: 'delete', id: clip.id })}><Trash2 size={16}/></button>
            <button className="soft-button" onClick={() => copy(clip)}><Copy size={15}/>{t('复制')}</button>
            {insert && <button className="primary" disabled={pending} onClick={() => void run(async () => insert(clip, await bodyOf(clip.id)))}>{t('插入正文')}<CornerDownLeft size={15}/></button>}
          </div>
        </div> : <div className="clip-empty">{t('展开日期查看记录')}</div>}
      </div> : <div className="clip-empty"><ClipboardList size={36}/>{loading ? t('正在加载…') : !result?.total && !enabled ?
        <><strong>{t('剪贴板历史已停用')}</strong><p>{t('启用后仅在此 Mac 上记录新复制的内容。未标记的敏感信息也可能被保存。')}</p>
          <button className="primary" disabled={pending} onClick={() => update({}, true)}>{t('启用剪贴板历史')}</button></>
        : !result?.total ? t('复制文字或图片后，记录会显示在这里。') : t('没有匹配的记录')}</div>}
      <div className="clip-bottom"><span className="clip-counts">
        <span>{result && result.matched !== result.total ? t('显示 {0} / {1} 条', result.matched, result.total) : t('共 {0} 条', result?.total ?? '–')}</span>
        <span>{t('今天新增 {0} 条', result?.today ?? '–')}</span>
        <span>{t('已收藏 {0} 条', result?.favorites ?? '–')}</span>
      </span>
        {result && pages > 1 && <><button title={t('上一页')} disabled={!result.page || loading} onClick={() => change({ page: result.page - 1 })}><ChevronLeft size={14}/></button>
          {result.page + 1} / {pages}<button title={t('下一页')} disabled={result.page + 1 >= pages || loading} onClick={() => change({ page: result.page + 1 })}><ChevronRight size={14}/></button></>}
        {!!days.length && <button onClick={() => fold(hidden.length ? [] : days)}><ChevronsDownUp size={14}/>{hidden.length ? t('全部展开') : t('全部收起')}</button>}
      </div>
    </>}
    {notice && <div className="clip-notice" role="status">{notice.message}{notice.undo && <button onClick={() => mutate({ action: 'undo', token: notice.undo! })}>{t('撤销')}</button>}</div>}
    {popup === 'preview' && clip && <Modal title={t('预览')} wide className="clip-large" close={() => setPopup(undefined)}><div className="clip-preview"><Preview key={clip.id} clip={clip}/></div></Modal>}
    {popup === 'boards' && clip && <Modal title={t('收藏分组')} close={() => setPopup(undefined)}>
      {boards.map(g => <label className="extension-option" key={g}>{boardName(g)}<input type="checkbox" disabled={pending} checked={clip.groups.includes(g)} onChange={() => { star(clip, g); setPopup(undefined) }}/></label>)}
      <button className="soft-button" onClick={() => setPopup('new')}><Plus size={15}/>{t('新建分组')}</button>
    </Modal>}
    {popup === 'new' && <Modal title={t('新建分组')} close={() => setPopup(undefined)}>
      <form className="form-stack" onSubmit={e => { e.preventDefault(); createGroup() }}><input maxLength={24} placeholder={t('分组名称')} value={name} onChange={e => rename(e.target.value)}/>
        <button className="primary" disabled={pending || !name.trim() || boards.some(b => b === name.trim() || boardName(b) === name.trim())}>{t('创建')}</button></form>
    </Modal>}
    {confirm && <Modal title={confirm.title} close={() => ask(undefined)}><p className="modal-description">{confirm.text}</p>
      <div className="modal-actions"><button className="soft-button" onClick={() => ask(undefined)}>{t('取消')}</button>
        <button className="soft-button destructive-button" onClick={() => { ask(undefined); confirm.action() }}>{confirm.button}</button></div>
    </Modal>}
  </div>
}
