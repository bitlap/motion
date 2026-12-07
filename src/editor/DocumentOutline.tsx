import { useTranslation } from '../i18n'
import { useEffect, useId, useRef, useState, type RefObject } from 'react'
import { ChevronsLeft, ChevronsRight, Pin } from 'lucide-react'
import type { Block, OutlineSide } from '../data/model'

const headingElement = (container: HTMLElement, id: string) => container.querySelector<HTMLElement>(`#${CSS.escape(`block-${id}`)}`)
const isDocked = (element: HTMLElement) => getComputedStyle(element).getPropertyValue('--outline-docked').trim() === '1'

export function DocumentOutline({ side, headings, scroll, reveal }: {
  side: OutlineSide; headings: Block[]; scroll: RefObject<HTMLDivElement | null>; reveal: (id: string) => void
}) {
  const t = useTranslation()
  const [mode, setMode] = useState<'closed' | 'preview' | 'pinned' | 'dismissed'>('closed')
  const pinned = mode === 'pinned'
  const open = pinned || mode === 'preview'
  const [activeIndex, setActiveIndex] = useState(0)
  const outline = useRef<HTMLElement>(null)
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
        let lastVisible = -1
        for (const [index, target] of targets.entries()) {
          if (!target?.getClientRects().length) continue
          lastVisible = index
          const top = target.getBoundingClientRect().top
          if (top > edge || top < closest) continue
          current = index
          closest = top
        }
        const maxScroll = scroller.scrollHeight - scroller.clientHeight
        setActiveIndex(lastVisible >= 0 && maxScroll > 1 && scroller.scrollTop >= maxScroll - 1 ? lastVisible : current)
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
    if (!pinned) return
    function dismiss(event: PointerEvent) {
      const element = outline.current
      if (element && !element.contains(event.target as Node) && !isDocked(element)) setMode('closed')
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [pinned])

  useEffect(() => {
    if (mode !== 'dismissed') return
    function rearm(event: PointerEvent) {
      if (event.pointerType === 'mouse' && !outline.current?.contains(event.target as Node)) setMode('closed')
    }
    // Docking changes the hover target. Wait for the mouse to move out before previewing again.
    document.addEventListener('pointermove', rearm, { passive: true })
    return () => document.removeEventListener('pointermove', rearm)
  }, [mode])

  function close() {
    setMode('closed')
    toggle.current?.focus()
  }

  function jump(index: number, fromPointer: boolean) {
    const scroller = scroll.current
    if (!scroller) return
    const id = headings[index].id
    reveal(id)
    requestAnimationFrame(() => {
      const target = headingElement(scroller, id)
      if (!target?.getClientRects().length) return
      setActiveIndex(index)
      scroller.scrollTo({
        top: scroller.scrollTop + target.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 24,
        behavior: fromPointer && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'instant',
      })
    })
    if (outline.current && !isDocked(outline.current)) close()
  }

  const tickCount = Math.min(headings.length || 3, 12)
  const activeTick = headings.length ? Math.floor(activeIndex * tickCount / headings.length) : -1
  const label = t(pinned ? '收起大纲' : open ? '固定大纲' : '展开大纲')
  const CollapseIcon = side === 'left' ? ChevronsLeft : ChevronsRight

  return <aside ref={outline} className="document-outline" data-side={side} data-mode={open ? mode : 'closed'} aria-label={t('文档大纲')}
    onPointerEnter={event => {
      if (event.pointerType === 'mouse') setMode(value => value === 'closed' ? 'preview' : value)
    }}
    onPointerLeave={event => {
      if (event.pointerType !== 'mouse' || mode !== 'preview') return
      if (outline.current?.contains(document.activeElement)) close()
      else setMode('closed')
    }}
    onKeyDown={event => {
      if (open && event.key === 'Escape' && !event.nativeEvent.isComposing) {
        event.stopPropagation()
        close()
      }
    }}>
    <button ref={toggle} type="button" className="outline-rail" title={label} aria-label={label} aria-expanded={open}
      aria-controls={panelId} onClick={event => {
        const collapsed = event.detail && matchMedia('(hover: hover)').matches ? 'dismissed' : 'closed'
        setMode(value => value === 'pinned' ? collapsed : 'pinned')
      }}>
      <span className="outline-ticks" aria-hidden="true">{Array.from({ length: tickCount }, (_, index) => <span key={index}
        data-level={headings[Math.ceil(index * headings.length / tickCount)]?.kind}
        data-active={index === activeTick ? 'true' : undefined} />)}</span>
      {open && <span className="outline-control" aria-hidden="true">{pinned ? <CollapseIcon size={18} /> : <Pin size={15} />}</span>}
    </button>
    <section id={panelId} className="outline-panel popover" inert={!open} aria-label={t('页面大纲')}>
      <h2 className="outline-heading">{t('页面大纲')}</h2>
      <div className="outline-links">
        {headings.length > 0 ? <nav aria-label={t('文档标题')}>{headings.map((item, index) =>
          <button type="button" data-level={item.kind} key={item.id} aria-current={index === activeIndex ? 'location' : undefined}
            onClick={event => jump(index, event.detail > 0)}>{item.text || t('未命名标题')}</button>
        )}</nav> : <p className="outline-empty">{t('添加标题后会显示在这里')}</p>}
      </div>
    </section>
  </aside>
}
