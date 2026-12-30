import { invoke } from '@tauri-apps/api/core'
import { exportFile } from '../data/archive/export'
import { blobBuffer, readAsset } from '../data/storage'
import { useEffect, useRef, useState } from 'react'
import { Download, File as FileIcon, Pencil, ScanEye } from 'lucide-react'
import Markdown from 'react-markdown'
import { isDesktop, isMacDesktop, isMacAppStore } from '../../platform/runtime'
import { Modal } from '../ui/primitives'
import { parseDelimited } from '../data/archive/delimited'
import { useTranslation } from '../i18n'
import type { Asset } from '../data/model'
import { hosted } from '../../platform/web/client'
import { fileSize, verifyFile } from './parts'
import { textFile } from './text-formats'
import { readFile } from './storage'
import { useFileEditor, type FileEditor } from './useFileEditor'
import './files.css'

export async function outputFile(id: string, asset: Asset, name: string, action: 'save' | 'preview' = 'save') {
  if (isDesktop) return invoke<boolean>('space_file_output', { id, size: asset.size, parts: asset.parts ?? [id], name, action })
  if (hosted && asset.parts) {
    // 逐片校验后组合 Blob，避免为了另存为分配一个连续的超大数组。
    const chunks: Blob[] = []
    await verifyFile(id, asset, async part => {
      const bytes = await readAsset(part)
      chunks.push(new Blob([blobBuffer(bytes)]))
      return bytes
    })
    return exportFile(new Blob(chunks), name)
  }
  return exportFile(new Blob([blobBuffer(await readFile(id, asset, 128 * 1024 ** 2))]), name)
}

const formats: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp',
  mp4: 'video/mp4', webm: 'video/webm', m4v: 'video/mp4', mov: 'video/quicktime',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', flac: 'audio/flac', ogg: 'audio/ogg', pdf: 'application/pdf',
}
export function previewMime(name: string) {
  const ext = name.split('.').pop()!.toLowerCase()
  return Object.hasOwn(formats, ext) ? formats[ext] : ''
}
type Props = { id: string; asset: Asset; name: string; downloaded?: () => void; edit?: FileEditor; embedded?: boolean }
type Preview = { url?: string; text?: string; rows?: string[][]; bom?: boolean; crlf?: boolean; failed?: boolean }

export function FilePreview({ id, asset, name, edit, downloaded, embedded }: Props) {
  const t = useTranslation()
  const [data, setData] = useState<Preview>()
  const editor = useFileEditor(edit, id, name, data)
  const [progress, setProgress] = useState('')
  const [retry, setRetry] = useState(0)
  const pending = useRef<AbortController>(undefined)
  const onDownloaded = useRef(downloaded)
  onDownloaded.current = downloaded
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const ext = name.split('.').pop()!.toLowerCase()
  const mime = previewMime(name)
  const system = isDesktop && !isMacAppStore && /^(pdf|docx?|xlsx?|pptx?|key|pages|numbers|rtf|epub|psd|heic|tiff|png|jpe?g|gif|webp|mp4|mov|mp3|wav|m4a|flac|webm|m4v|bmp|avif)$/.test(ext)
  useEffect(() => {
    let live = true
    const controller = new AbortController()
    pending.current = controller
    setData(undefined)
    setProgress('')
    setError('')
    let url: string | undefined
    async function load(): Promise<Preview> {
      if (asset.parts && asset.size > 20 * 1024 ** 2 && isDesktop) {
        const { ensureOffline } = await import('./offline')
        await ensureOffline(id, asset, (_, done, total) => {
          if (live) setProgress(done + ' / ' + total)
        }, controller.signal)
        if (!live) return {}
        onDownloaded.current?.()
      }
      if (mime && asset.size <= 64 * 1024 ** 2) {
        const bytes = await readFile(id, asset, 64 * 1024 ** 2)
        if (live) url = URL.createObjectURL(new Blob([bytes], { type: mime }))
        return { url }
      }
      if (!textFile.test(name) || asset.size > 2 * 1024 ** 2) return {}
      const bytes = await readFile(id, asset, 2 * 1024 ** 2)
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
      if (text.includes('\0')) return {}
      const preview: Preview = { text, bom: bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191, crlf: text.includes('\r\n') }
      if ((ext === 'csv' || ext === 'tsv') && text.length <= 256000) {
        try { preview.rows = parseDelimited(text, ext === 'csv' ? ',' : '\t', 10000) } catch { /* 超出预览网格时保留纯文本 */ }
      }
      return preview
    }
    load().then(result => { if (live) setData(result) }, e => {
      if (live) {
        setData({ failed: true })
        if (asset.parts) setError(t(e instanceof Error ? e.message : String(e)))
      }
    }).finally(() => { if (live) setProgress('') })
    return () => { live = false; controller.abort(); if (url) URL.revokeObjectURL(url) }
  }, [asset, id, name, ext, mime, retry])

  async function run(action: () => Promise<unknown>) {
    setBusy(true)
    setError('')
    try { await action() } catch (e) { setError(t(e instanceof Error ? e.message : String(e))) }
    finally { setBusy(false) }
  }
  return <div className="space-preview">
    {(!embedded || progress) && <div className="sf-actions">
      <small>{fileSize(asset.size)}{editor.dirty && ' · ' + t('未保存')}</small>
      {editor.text !== undefined ? <>
        <button disabled={editor.busy} onClick={editor.cancel}>{t('取消')}</button>
        <button className="primary" disabled={editor.busy || !editor.dirty} onClick={editor.save}>{editor.saveLabel}</button>
      </> : progress ? <button onClick={() => pending.current?.abort()}>{progress} · {t('暂停')}</button> : <>
        {editor.start && <button onClick={editor.start}><Pencil size={14} />{editor.startLabel}</button>}
        {system && <button disabled={busy || !data} onClick={() => run(() => outputFile(id, asset, name, 'preview'))}><ScanEye size={15} />{isMacDesktop ? t('快速查看') : t('在资源管理器中显示')}</button>}
        <button disabled={busy || !data} onClick={() => run(() => outputFile(id, asset, name))}><Download size={15} />{t('另存为')}</button>
      </>}
    </div>}
    {editor.dialog}
    {(editor.error || error || editor.warning) && <div role="alert">{editor.error || error || editor.warning}</div>}
    <div className="sf-content">
      {editor.text !== undefined ? <textarea autoFocus spellCheck={false} readOnly={editor.busy} value={editor.text} onChange={e => editor.change(e.target.value)}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Escape') editor.cancel()
          else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') editor.save()
          else return
          event.stopPropagation()
          event.preventDefault()
        }} />
        : !data ? <small>{t('加载附件…')}</small>
        : data.url ? mime.startsWith('image/') ? <img src={data.url} alt={name} />
          : mime.startsWith('audio/') ? <audio controls src={data.url} />
          : mime.startsWith('video/') ? <video controls src={data.url} />
          : <iframe src={data.url} title={name} sandbox="" />
        : data.rows ? <table><tbody>{data.rows.map((row, i) => <tr key={i}>{row.map((cell, j) => <td key={j}>{cell}</td>)}</tr>)}</tbody></table>
        : data.text !== undefined ? /^(md|markdown)$/.test(ext) && data.text.length < 100000
          ? <div className="sf-markdown"><Markdown skipHtml components={{ img: ({ alt }) => <span>{alt}</span>, a: ({ children }) => <span>{children}</span> }}>{data.text}</Markdown></div>
          : <pre>{data.text}</pre>
        : <div className="sf-empty"><FileIcon size={42} strokeWidth={1.2} />{data.failed ? t('无法读取文件') : t('暂无内置预览')}
          {data.failed && <button className="soft-button" onClick={() => setRetry(n => n + 1)}>{t('重试')}</button>}</div>}
    </div>
  </div>
}

export default function PreviewModal({ close, step, ...props }: Props & { close: () => void; step?: (n: number) => void }) {
  return <Modal wide title={props.name} className="sf-modal" close={close} onKeyDown={e => {
    if (step && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault()
      step(e.key === 'ArrowLeft' ? -1 : 1)
    }
  }}><FilePreview key={props.id} {...props} /></Modal>
}
