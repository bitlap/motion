import { ChevronRight, ImagePlus, Link } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { toMarkdown } from 'mdast-util-to-markdown'
import { useTranslation } from '../../i18n'
import { Modal } from '../../ui/primitives'

export function imageLinkMarkdown(address: string, alt: string) {
  try {
    const url = new URL(address.trim())
    if (url.protocol !== 'https:' || url.username || url.password) return
    return toMarkdown({ type: 'paragraph', children: [{ type: 'image', url: url.href, alt: alt.trim() }] }).trimEnd()
  } catch {
    return undefined
  }
}

export function ImageInsertDialog({ insertFile, insertLink, close }: {
  insertFile: (file: File) => Promise<void>
  insertLink: (markdown: string) => void
  close: () => void
}) {
  const t = useTranslation()
  const fileInput = useRef<HTMLInputElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const linkButton = useRef<HTMLButtonElement>(null)
  const [method, setMethod] = useState<'choose' | 'link' | 'back'>('choose')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [address, setAddress] = useState('')
  const [alt, setAlt] = useState('')
  const [invalid, setInvalid] = useState(false)

  useLayoutEffect(() => {
    if (method === 'link') input.current?.focus()
    if (method === 'back') linkButton.current?.focus()
  }, [method])

  async function selectFile(file: File) {
    if (saving) return
    if (file.type && !file.type.startsWith('image/')) {
      setError(t('请选择图片文件'))
      return
    }
    setSaving(true)
    setError('')
    try {
      await insertFile(file)
    } catch (error) {
      setError(error instanceof Error ? error.message : t('无法保存附件'))
      setSaving(false)
    }
  }

  return <Modal title={t('插入图片')} className="image-insert-dialog" close={close} dismissDisabled={saving} fitContent>
    {method !== 'link' ? <div className="touch-action-list image-methods" aria-busy={saving}>
      <input ref={fileInput} hidden type="file" accept="image/*" onChange={event => {
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = ''
        if (file) void selectFile(file)
      }} />
      <button type="button" disabled={saving} onClick={() => fileInput.current?.click()}>
        <ImagePlus size={18} aria-hidden="true" />{t('本地图片')}<ChevronRight size={15} aria-hidden="true" />
      </button>
      <button type="button" ref={linkButton} disabled={saving} onClick={() => { setError(''); setMethod('link') }}>
        <Link size={18} aria-hidden="true" />{t('图片链接')}<ChevronRight size={15} aria-hidden="true" />
      </button>
      {error && <p className="form-error" role="alert">{error}</p>}
    </div> : <form className="form-stack" noValidate onSubmit={event => {
      event.preventDefault()
      const markdown = imageLinkMarkdown(address, alt)
      if (markdown) insertLink(markdown)
      else {
        setInvalid(true)
        input.current?.focus()
      }
    }}>
      <label>{t('图片地址')}<input ref={input} type="url" value={address} placeholder="https://"
        spellCheck={false} autoCapitalize="off" autoCorrect="off" aria-invalid={invalid} onChange={event => {
          setAddress(event.target.value)
          setInvalid(false)
        }} /></label>
      <label>{t('替代文字（可选）')}<input value={alt} onChange={event => setAlt(event.target.value)} /></label>
      {invalid && <p role="alert" className="form-error">{t('请输入有效的 HTTPS 图片地址')}</p>}
      <div className="modal-actions">
        <button type="button" className="soft-button" onClick={() => setMethod('back')}>{t('返回')}</button>
        <button type="submit" className="primary" disabled={!address.trim()}>{t('插入图片')}</button>
      </div>
    </form>}
  </Modal>
}
