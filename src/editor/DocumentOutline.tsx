import { useEffect, useId, useRef, useState, type RefObject } from 'react'
import { ListTree, X } from 'lucide-react'
import { titleOf, type Block, type Page } from '../data/model'
import type { OpenPage } from '../workspace/tabs'
import { PageGlyph } from '../ui/primitives'

const headingElement = (container: HTMLElement, id: string) => container.querySelector<HTMLElement>(`#${CSS.escape(`block-${id}`)}`)

export function DocumentOutline({ headings, backlinks, scroll, navigate }: {
  headings: Block[]; backlinks: Page[]; scroll: RefObject<HTMLDivElement | null>; navigate: OpenPage
}) {
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const rail = useRef<HTMLElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const panelId = useId()

  useEffect(() => {
    const scroller = scroll.current
    if (!scroller || !headings.length) return
    const targets = headings.map(heading => headingElement(scroller, heading.id))
    let frame = 0
    const schedule = () => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        const bounds = scroller.getBoundingClientRect()
        const edge = bounds.top + Math.min(88, bounds.height / 4)
        let current = 0
        let closest = -Infinity
        for (const [index, target] of targets.entries()) {
          const top = target?.getBoundingClientRect().top
          if (top === undefined || top > edge || top < closest) continue
          current = index
          closest = top
        }
        const maxScroll = scroller.scrollHeight - scroller.clientHeight
        setActiveIndex(maxScroll > 1 && scroller.scrollTop >= maxScroll - 1 ? targets.length - 1 : current)
      })
    }
    const resize = new ResizeObserver(schedule)
    resize.observe(scroller)
    const article = scroller.querySelector('.document')
    if (article) resize.observe(article)
    scroller.addEventListener('scroll', schedule, { passive: true })
    schedule()
    return () => {
      cancelAnimationFrame(frame)
      resize.disconnect()
      scroller.removeEventListener('scroll', schedule)
    }
  }, [headings, scroll])

  useEffect(() => {
    if (!open) return
    function dismiss(event: PointerEvent) {
      if (!rail.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [open])

  function close() {
    setOpen(false)
    toggle.current?.focus()
  }

  function jump(index: number, fromPointer: boolean) {
    const scroller = scroll.current
    if (!scroller) return
    const target = headingElement(scroller, headings[index].id)
    if (!target) return
    setActiveIndex(index)
    scroller.scrollTo({
      top: scroller.scrollTop + target.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 24,
      behavior: fromPointer && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'instant',
    })
    if (scroller.clientWidth <= 640) close()
  }

  const tickCount = Math.min(headings.length || 3, 12)
  const activeTick = headings.length ? Math.floor(activeIndex * tickCount / headings.length) : -1
  const label = open ? '收起大纲' : '展开大纲'

  return <aside ref={rail} className="document-outline" aria-label="文档大纲" onKeyDown={event => {
    if (open && event.key === 'Escape' && !event.nativeEvent.isComposing) {
      event.stopPropagation()
      close()
    }
  }}>
    <button ref={toggle} type="button" className="outline-rail" title={label} aria-label={label} aria-expanded={open}
      aria-controls={panelId} onClick={() => setOpen(!open)}>
      {Array.from({ length: tickCount }, (_, index) => <span key={index} aria-hidden="true"
        data-level={headings[Math.ceil(index * headings.length / tickCount)]?.kind}
        data-active={index === activeTick ? 'true' : undefined} />)}
    </button>
    <section id={panelId} className={`outline-panel popover ${open ? 'popover-enter' : ''}`} hidden={!open} aria-label="页面大纲">
      {open && <>
        <header className="outline-heading"><ListTree size={15} /><h2>页面大纲</h2>
          <button type="button" className="icon-button" title="收起大纲" aria-label="收起大纲" onClick={close}><X size={15} /></button>
        </header>
        <div className="outline-links">
          {headings.length > 0 ? <nav aria-label="文档标题">{headings.map((item, index) =>
            <button type="button" data-level={item.kind} key={item.id} aria-current={index === activeIndex ? 'location' : undefined}
              onClick={event => jump(index, event.detail > 0)}>{item.text || '未命名标题'}</button>
          )}</nav> : <p className="outline-empty">添加标题后会显示在这里</p>}
          {backlinks.length > 0 && <section className="outline-backlinks"><h2>引用此页</h2>{backlinks.map(item =>
            <button type="button" key={item.id} onClick={event => navigate(item.id, event)}><PageGlyph icon={item.icon} size={14} />{titleOf(item)}</button>
          )}</section>}
        </div>
      </>}
    </section>
  </aside>
}
