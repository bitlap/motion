import { useRef, useState } from 'react'
import { Modal } from '../../ui/primitives'
import { useTranslation } from '../../i18n'
import { inlineMarkdown } from './markdown-input'

export type LinkEdit = { id: string; source: string; start: number; end: number; label: string; href: string }

export function linkAt(id: string, source: string, start: number, end: number): LinkEdit {
  const edit = { id, source, start, end, label: source.slice(start, end), href: '' }
  function visit(node: import('mdast').PhrasingContent) {
    const from = node.position?.start.offset, to = node.position?.end.offset
    if (from === undefined || to === undefined || from > start || to < end) return
    if (node.type === 'link') {
      const raw = source.slice(from, to)
      Object.assign(edit, { start: from, end: to, href: node.url,
        label: raw.startsWith('[') ? source.slice(node.children[0]?.position?.start.offset ?? from + 1,
          node.children.at(-1)?.position?.end.offset ?? from + 1) : raw })
    } else if ('children' in node) node.children.forEach(visit)
  }
  inlineMarkdown(source)?.forEach(p => p.children.forEach(visit))
  return edit
}

export function safeLink(value: string) {
  if (/^motion-page:[\w-]+(?:#[\w-]+)?$/.test(value)) return value
  try {
    const url = new URL(value)
    if (['https:', 'http:', 'mailto:'].includes(url.protocol)) return url.href.replace(/[()<>]/g, encode)
  } catch { /* Keep malformed addresses out of the document. */ }
  return ''
}
const encode = (char: string) => '%' + char.charCodeAt(0).toString(16)

export function LinkDialog({ edit, save, close }: { edit: LinkEdit; save: (text: string) => void; close: () => void }) {
  const t = useTranslation()
  const input = useRef<HTMLInputElement>(null)
  const [label, setLabel] = useState(edit.label)
  const [address, setAddress] = useState(edit.href)
  const href = safeLink(address.trim())
  return <Modal title={t('编辑链接')} initialFocus={input} close={close}>
    <form className="editor-link-form" onSubmit={event => {
      event.preventDefault()
      if (!href) return
      const text = label.trim() || href
      save('[' + (text === edit.label ? text : text.replace(/[\\[\]]/g, '\\$&')) + '](' + href + ')')
    }}>
      <label>{t('显示文字')}<input value={label} onChange={event => setLabel(event.target.value)} /></label>
      <label>{t('链接地址')}<input ref={input} value={address} placeholder="https://" onChange={event => setAddress(event.target.value)} /></label>
      <div className="modal-actions">
        {edit.href && <button type="button" className="soft-button" onClick={() => save(label)}>{t('移除链接')}</button>}
        <button type="button" className="soft-button" onClick={close}>{t('取消')}</button>
        <button className="primary" disabled={!href}>{t('保存')}</button>
      </div>
    </form>
  </Modal>
}
