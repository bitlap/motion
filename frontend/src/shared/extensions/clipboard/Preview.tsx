import { useEffect, useState } from 'react'
import { Code2, File, FileText, Image, Link, Palette } from 'lucide-react'
import { useTranslation } from '../../i18n'
import { findCodeLanguage, highlightCode } from '../../editor/code/code-languages'
import { bodyOf, fileLabel, kinds, type Clip } from './history'

const icons = { code: Code2, text: FileText, file: File, image: Image, link: Link, color: Palette }
export function Source({ clip, icons: apps }: { clip: Clip; icons: Record<string, string> }) {
  const Icon = icons[clip.kind]
  return apps[clip.source] ? (
    <img draggable={false} className="clip-icon" alt="" src={'data:image/png;base64,' + apps[clip.source]} />
  ) : (
    <span className={'clip-icon clip-' + clip.kind}>
      <Icon size={16} />
    </span>
  )
}

export function Match({ text, query }: { text: string; query?: string }) {
  const terms = query
    ?.trim()
    .split(/\s+/)
    .filter((s) => s && !/^(app|type):/i.test(s))
    .slice(0, 64)
  if (!terms?.length) return <>{text}</>
  const pattern = new RegExp(
    '(' + terms.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')',
    'gi',
  )
  // 长日志只高亮前 200 个匹配，避免短关键词产生数万个 DOM 节点。
  const parts = text.split(pattern, 400)
  return (
    <>
      {parts.map((v, i) => (i % 2 ? <mark key={i}>{v}</mark> : v))}
      {text.slice(parts.join('').length)}
    </>
  )
}
export function Preview({ clip, compact = false, query }: { clip: Clip; compact?: boolean; query?: string }) {
  const t = useTranslation()
  const [value, set] = useState<string>()
  const [html, highlight] = useState<string>()
  const [failed, fail] = useState(false)
  const { id, kind, format, summary } = clip
  useEffect(() => {
    if (compact) return
    highlight(undefined)
    fail(false)
    let active = true
    let url: string | undefined
    const timer = setTimeout(() => {
      void bodyOf(id)
        .then((bytes) => {
          if (!active) return
          if (kind === 'image') {
            url = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }))
            set(url)
          } else {
            const text = new TextDecoder().decode(bytes)
            set(text)
            if (kind === 'code')
              void highlightCode(text, findCodeLanguage(format))
                .then((result) => {
                  if (active) highlight(result)
                })
                .catch(() => {})
          }
        })
        .catch(() => {
          if (active) fail(true)
        })
    }, 80)
    return () => {
      active = false
      clearTimeout(timer)
      if (url) URL.revokeObjectURL(url)
    }
  }, [id, kind, format, compact, clip])
  if (failed) return <small>{t('无法读取剪贴板历史')}</small>
  if (kind === 'image') {
    const src = value ?? (clip.thumb && 'data:image/png;base64,' + clip.thumb)
    return src ? <img src={src} alt={t(kinds.image)} draggable={false} /> : null
  }
  if (kind === 'file') {
    const urls = (value ?? summary).split('\n')
    return (
      <pre className="clip-file-list">
        {urls.map((url, i) => (
          <span key={i}>
            <File size={15} />
            <span>
              <Match text={fileLabel(url, !compact)} query={query} />
            </span>
          </span>
        ))}
      </pre>
    )
  }
  if (kind === 'color' && /^#[0-9a-f]{3,8}$/i.test(summary.trim())) {
    return (
      <div className="clip-swatch" style={{ backgroundColor: summary.trim() }}>
        <span>{summary}</span>
      </div>
    )
  }
  if (html && !query) return <pre className="highlighted-code" dangerouslySetInnerHTML={{ __html: html }} />
  return (
    <pre className={kind === 'code' ? 'clip-mono' : ''}>
      <Match text={value?.slice(0, 60000) ?? summary} query={query} />
      {value && value.length > 60000 && '…'}
    </pre>
  )
}
