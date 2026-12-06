import { useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { ArrowUpRight } from 'lucide-react'

type AboutDetails = {
  locale: string
  version: string
  description: string
  links: { label: string; url: string }[]
}

export function About() {
  const [details, setDetails] = useState<AboutDetails>()
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let live = true
    void invoke<AboutDetails>('about_details').then(info => {
      if (!live) return
      document.documentElement.lang = info.locale
      setDetails(info)
    }, () => { if (live) setFailed(true) })
    return () => { live = false }
  }, [])

  return <main className="about-window">
    <header className="about-heading">
      <img src={`${import.meta.env.BASE_URL}motion.svg`} width="44" height="44" alt="" />
      <div><h1>Motion</h1>{details && <p>v{details.version}</p>}</div>
    </header>
    {details && <>
      <p className="about-description">{details.description}</p>
      <dl className="about-links">{details.links.map(({ label, url }) => <div key={url}>
        <dt>{label}</dt>
        <dd><a href={url}>{url.replace(/^https:\/\//, '')}<ArrowUpRight size={13} aria-hidden="true" /></a></dd>
      </div>)}</dl>
    </>}
    {failed && <p className="about-description" role="alert">{/^zh/i.test(navigator.language)
      ? '无法加载 Motion 信息。' : 'Unable to load Motion information.'}</p>}
  </main>
}
