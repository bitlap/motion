import { useState, useRef } from 'react'
import { ArrowUpRight, Quote } from 'lucide-react'
import { titleOf, type Block, type Page } from '../../data/model'
import { editableBlocks } from '../text/markdown-input'
import { blockPlainText } from '../../sheet/sheet'
import { useTranslation } from '../../i18n'
import { Modal } from '../../ui/primitives'
import type { OpenPage } from '../../workspace/navigation/tabs'

export function BlockReference({ item, pages, open }: { item: Block; pages: Page[]; open: OpenPage }) {
  const t = useTranslation()
  const page = pages.find(page => page.id === item.target)
  const source = page && (page.blocks.find(block => block.id === item.targetBlock) ??
    editableBlocks(page.blocks).find(block => block.id === item.targetBlock))
  return <button className="block-reference" disabled={!page || !source} onClick={event => {
    if (page && source) open(page.id, { metaKey: event.metaKey, ctrlKey: event.ctrlKey, shiftKey: event.shiftKey, blockId: source.id })
  }}>
    <Quote size={16} /><span>{page && source ? <>
      <small>{titleOf(page)}</small>{blockPlainText(source).slice(0, 500) || t('空段落')}
    </> : t('原段落已不存在')}</span><ArrowUpRight size={14} />
  </button>
}

export function ReferencePicker({ pages, choose, close }: {
  pages: Page[]; choose: (page: Page, block: Block) => void; close: () => void
}) {
  const t = useTranslation()
  const [query, setQuery] = useState('')
  const [page, setPage] = useState<Page>()
  const input = useRef<HTMLInputElement>(null)
  const matches = (value: string) => value.toLowerCase().includes(query.trim().toLowerCase())
  function select(target?: Page) { setPage(target); setQuery(''); input.current?.focus() }
  return <Modal title={t('引用段落')} initialFocus={input} close={close}>
    {page && <button className="soft-button" onClick={() => select()}>← {titleOf(page)}</button>}
    <div className="search-field"><input ref={input} type="search" value={query} placeholder={page ? t('搜索段落') : t('搜索页面')}
      onChange={event => setQuery(event.target.value)} /></div>
    <div className="reference-results">{page
      ? editableBlocks(page.blocks).filter(item => item.kind !== 'reference' && blockPlainText(item).trim() && matches(blockPlainText(item)))
        .map(item => <button key={item.id} onClick={() => choose(page, item)}>{blockPlainText(item).slice(0, 140)}</button>)
      : pages.filter(item => !item.sheet && !item.database && matches(titleOf(item))).map(item =>
        <button key={item.id} onClick={() => select(item)}>{titleOf(item)}</button>)}</div>
  </Modal>
}
