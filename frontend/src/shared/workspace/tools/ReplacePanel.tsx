import { useMemo, useState } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { useTranslation } from '../../i18n'
import type { Block } from '../../data/model'
import { findHits, replaceHits, replacementIndex } from '../../editor/text/find-replace'

export function ReplacePanel({ blocks, query, commit, jump }: {
  blocks: Block[]; query: string; commit: (blocks: Block[]) => void; jump: (id: string) => void
}) {
  const t = useTranslation()
  const [replacement, setReplacement] = useState('')
  const [exact, setExact] = useState(false)
  const [position, setPosition] = useState(0)
  const spans = useMemo(() => replacementIndex(blocks), [blocks])
  const hits = useMemo(() => findHits(spans, query, exact), [spans, query, exact])
  const index = Math.min(position, hits.length - 1)
  const hit = hits[index]
  const item = hit && blocks[hit.index]
  function apply(all: boolean) {
    if (!hit) return
    const next = replaceHits(blocks, all ? hits : [hit], replacement)
    if (next !== blocks) commit(next)
    setPosition(all ? 0 : index + Number(replacement.toLowerCase().includes(query.toLowerCase())))
  }
  return <div className="replace-panel">
    <div className="search-field">
      <input value={replacement} placeholder={t('替换为')} aria-label={t('替换为')} onChange={event => setReplacement(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) apply(false) }} />
      <button className="soft-button" disabled={!hit} onClick={() => apply(false)}>{t('替换')}</button>
      <button className="soft-button" disabled={!hit} onClick={() => apply(true)}>{t('全部替换')}</button>
    </div>
    <div className="replace-controls">
      <label><input type="checkbox" checked={exact} onChange={event => { setExact(event.target.checked); setPosition(0) }} />{t('区分大小写')}</label>
      <span role="status">{index + 1} / {hits.length}</span>
      <button className="icon-button" title={t('上一个')} disabled={!hit} onClick={() => setPosition((index + hits.length - 1) % hits.length)}><ChevronUp size={15}/></button>
      <button className="icon-button" title={t('下一个')} disabled={!hit} onClick={() => setPosition((index + 1) % hits.length)}><ChevronDown size={15}/></button>
    </div>
    {item && <button className="replace-preview" onClick={() => jump(item.id)}>
      {item.text.slice(Math.max(0, hit.start - 55), hit.start)}<mark>{item.text.slice(hit.start, hit.end)}</mark>{item.text.slice(hit.end, hit.end + 85)}
    </button>}
  </div>
}
