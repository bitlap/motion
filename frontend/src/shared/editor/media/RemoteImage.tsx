import { useState } from 'react'
import { useTranslation } from '../../i18n'

export function RemoteImage({ src, alt }: { src: string; alt: string }) {
  const t = useTranslation()
  const [failed, setFailed] = useState(false)
  return failed ? <span className="inline-missing">{alt ? t('无法加载图片：{0}', alt) : t('无法加载图片')}</span>
    : <img className="note-image" src={src} alt={alt} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
}
