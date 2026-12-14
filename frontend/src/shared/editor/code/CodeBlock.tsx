import { useTranslation } from '../../i18n'
import { BlockPopover } from '../blocks/BlockPopover'
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { Check, ChevronDown, Copy, Search, WrapText } from 'lucide-react'
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete'
import { defaultKeymap, indentWithTab, insertNewlineAndIndent } from '@codemirror/commands'
import { HighlightStyle, LanguageDescription, bracketMatching, indentOnInput, indentUnit, syntaxHighlighting } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { Compartment, EditorState, StateEffect, StateField, Transaction, type Range } from '@codemirror/state'
import { Decoration, EditorView, drawSelection, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers, placeholder } from '@codemirror/view'
import { tags } from '@lezer/highlight'
import { writeClipboardText } from '../../ui/clipboard'
import type { CodeDisplay } from '../../data/model'
import { CodeHeightHandle } from './CodeHeightHandle'
import { codeLanguages, findCodeLanguage, highlightCode, type CodeLanguage } from './code-languages'

function LanguagePicker({ language, change }: { language?: string; change: (value: string) => void }) {
  const t = useTranslation()
  const chosen = findCodeLanguage(language)
  const label = chosen ? t(chosen.label) : language?.trim() || t('纯文本')
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const listId = useId()
  const needle = query.trim().toLowerCase()
  const options = codeLanguages.filter(option =>
    [option.id, option.label, t(option.label), ...option.aliases].some(name => name.toLowerCase().includes(needle)),
  )

  useLayoutEffect(() => {
    if (open) input.current?.focus()
  }, [open])

  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node) && !panel.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])

  useLayoutEffect(() => {
    const container = list.current
    const option = container?.children[active] as HTMLElement | undefined
    if (container && option) {
      if (option.offsetTop < container.scrollTop) container.scrollTop = option.offsetTop
      const bottom = option.offsetTop + option.offsetHeight
      if (bottom > container.scrollTop + container.clientHeight) container.scrollTop = bottom - container.clientHeight
    }
  }, [active, open, query])

  function dismiss() {
    setOpen(false)
    trigger.current?.focus()
  }

  function pick(option: CodeLanguage) {
    change(option.id)
    dismiss()
  }

  return <div className="code-language" ref={root} onBlur={event => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget) && !panel.current?.contains(event.relatedTarget)) setOpen(false)
  }}>
    <button className="code-language-trigger" ref={trigger} aria-label={t('代码语言：{0}', label)} title={t('选择代码语言')}
      aria-expanded={open} aria-haspopup="listbox" aria-controls={open ? listId : undefined} onClick={() => {
        if (open) dismiss()
        else {
          setQuery('')
          setActive(Math.max(0, codeLanguages.findIndex(option => option.id === chosen?.id)))
          setOpen(true)
        }
      }}>
      <span>{label}</span><ChevronDown size={13} />
    </button>
    {open && trigger.current && <BlockPopover anchor={trigger.current} panel={panel} className="code-language-menu">
      <div className="code-language-search">
        <Search size={14} aria-hidden="true" />
        <input ref={input} value={query} placeholder={t('筛选语言')} aria-label={t('筛选语言')} role="combobox"
          aria-autocomplete="list" aria-expanded="true" aria-controls={listId}
          aria-activedescendant={options[active] ? listId + '-' + active : undefined}
          onChange={event => { setQuery(event.target.value); setActive(0) }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return
            if (event.key === 'Escape') {
              event.preventDefault()
              event.stopPropagation()
              dismiss()
            } else if (options.length && ['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) {
              event.preventDefault()
              if (event.key === 'Enter') pick(options[active])
              else setActive(previous => (previous + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length)
            }
          }} />
      </div>
      <div id={listId} ref={list} className="code-language-list" role="listbox" aria-label={t('代码语言')}>
        {options.map((option, index) =>
          <button key={option.id} id={listId + '-' + index} type="button" role="option" tabIndex={-1}
            aria-selected={index === active} onMouseDown={event => event.preventDefault()} onClick={() => pick(option)}>
            <span>{t(option.label)}</span>{option.id === chosen?.id && <Check size={14} aria-hidden="true" />}
          </button>
        )}
        {!options.length && <span className="quiet-empty">{t('没有匹配的语言')}</span>}
      </div>
    </BlockPopover>}
  </div>
}

const codeHighlight = syntaxHighlighting(HighlightStyle.define([
  { tag: [tags.keyword, tags.modifier, tags.operatorKeyword, tags.bool, tags.null], color: 'var(--syntax-keyword)' },
  { tag: [tags.string, tags.special(tags.string), tags.regexp], color: 'var(--syntax-string)' },
  { tag: [tags.number, tags.atom, tags.unit], color: 'var(--syntax-number)' },
  { tag: [tags.function(tags.variableName), tags.definition(tags.variableName), tags.typeName, tags.propertyName, tags.tagName], color: 'var(--syntax-name)' },
  { tag: [tags.comment, tags.meta], color: 'var(--syntax-comment)' },
  { tag: tags.invalid, color: 'var(--syntax-invalid)' },
]))

const codeTheme = EditorView.theme({
  '&': { font: 'inherit', fontSize: 'calc(13px * var(--document-text-scale, 1))', color: 'inherit' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { font: 'inherit', lineHeight: '1.65', height: 'var(--code-display-height, auto)',
    maxHeight: 'var(--code-display-height, 420px)', overflow: 'auto' },
  '.cm-content': { padding: '6px 0', minHeight: '48px', caretColor: 'var(--ink)' },
  '.cm-line': { padding: '0 12px 0 10px' },
  '.cm-gutters': { background: 'transparent', color: 'var(--muted)', border: 'none', borderRight: '1px solid var(--line)' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 7px 0 6px', minWidth: '28px' },
  '.cm-activeLine, .cm-activeLineGutter': { background: 'transparent' },
  '&.cm-focused .cm-activeLine, &.cm-focused .cm-activeLineGutter': { background: 'var(--code-line)' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': { background: 'var(--code-selection)' },
  '.cm-placeholder': { color: 'var(--muted)' },
  '& .cm-matchingBracket': { color: 'inherit', backgroundColor: 'var(--code-selection)', outline: '1px solid var(--line)' },
})

const fallbackEffect = StateEffect.define<readonly Range<Decoration>[]>()
const fallbackColors = StateField.define({
  create: () => Decoration.none,
  update(marks, transaction) {
    for (const effect of transaction.effects) if (effect.is(fallbackEffect)) return Decoration.set(effect.value, true)
    return transaction.docChanged ? marks.map(transaction.changes) : marks
  },
  provide: field => EditorView.decorations.from(field),
})

function tokenRanges(html: string) {
  const body = new DOMParser().parseFromString(html, 'text/html').body
  const ranges: Range<Decoration>[] = []
  let offset = 0
  function visit(node: Node, classNames: string[]) {
    if (node.nodeType === Node.TEXT_NODE) {
      const next = offset + (node.textContent?.length ?? 0)
      if (classNames.length && next > offset) ranges.push(Decoration.mark({ class: classNames.join(' ') }).range(offset, next))
      offset = next
    } else {
      const classes = node instanceof Element ? [...node.classList].filter(name => name.startsWith('hljs-')) : []
      for (const child of node.childNodes) visit(child, [...classNames, ...classes])
    }
  }
  visit(body, [])
  return ranges
}

export function CodeBlock({ source, language, focus, focusEnd, changeSource, changeLanguage, finishFence, report, display, changeDisplay }: {
  source: string; language?: string; focus: boolean; focusEnd?: boolean
  changeSource: (value: string) => void; changeLanguage: (value: string) => void
  finishFence?: (value: string) => boolean; report: (message: string) => void
  display: CodeDisplay; changeDisplay: (value: CodeDisplay) => void
}) {
  const t = useTranslation()
  const mount = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const languageConfig = useRef(new Compartment())
  const localeConfig = useRef(new Compartment())
  const wrapConfig = useRef(new Compartment())
  const current = useRef({ source, changeSource, finishFence })
  current.current = { source, changeSource, finishFence }
  const [copied, setCopied] = useState(false)
  const [fallback, setFallback] = useState<string>()
  const [dragHeight, setDragHeight] = useState<number>()
  const copyTimer = useRef(0)
  const { codeHeight, codeWrap, codeTitle, codeCollapsed } = display
  const bodyId = useId()
  const foldButton = useRef<HTMLButtonElement>(null)
  const foldLabel = codeCollapsed ? t('展开代码') : t('收起代码')
  const height = dragHeight ?? codeHeight

  useLayoutEffect(() => {
    if (!mount.current) return
    const editor = new EditorView({ parent: mount.current, state: EditorState.create({ doc: current.current.source, extensions: [
      languageConfig.current.of([]), codeTheme, lineNumbers(), highlightActiveLine(), highlightActiveLineGutter(),
      wrapConfig.current.of([]),
      drawSelection(), indentOnInput(), bracketMatching(), closeBrackets(), codeHighlight, fallbackColors,
      EditorState.tabSize.of(4), indentUnit.of('  '), localeConfig.current.of([]),
      keymap.of([
        { key: 'Enter', run(editor) {
          const { state } = editor
          if (state.selection.main.empty && state.selection.main.head === state.doc.length && current.current.finishFence?.(state.doc.toString())) return true
          return insertNewlineAndIndent(editor)
        } },
        indentWithTab, ...closeBracketsKeymap, ...defaultKeymap,
      ]),
      EditorView.updateListener.of(update => {
        if (update.docChanged && !update.transactions.some(transaction => transaction.annotation(Transaction.addToHistory) === false)) {
          current.current.changeSource(update.state.doc.toString())
        }
      }),
    ] }) })
    view.current = editor
    return () => { view.current = null; editor.destroy(); window.clearTimeout(copyTimer.current) }
  }, [])

  useLayoutEffect(() => {
    view.current?.dispatch({ effects: wrapConfig.current.reconfigure(codeWrap ? EditorView.lineWrapping : []) })
  }, [codeWrap])

  useLayoutEffect(() => {
    view.current?.dispatch({ effects: localeConfig.current.reconfigure([
      placeholder(t('输入代码')),
      EditorView.contentAttributes.of({ class: 'highlighted-code', 'aria-label': t('编辑代码'), spellcheck: 'false' }),
    ]) })
  }, [t])

  useLayoutEffect(() => {
    const editor = view.current
    if (editor && source !== editor.state.doc.toString()) editor.dispatch({
      changes: { from: 0, to: editor.state.doc.length, insert: source }, annotations: Transaction.addToHistory.of(false),
    })
  }, [source])

  useLayoutEffect(() => {
    const editor = view.current
    if (!editor) return
    if (!codeCollapsed) editor.requestMeasure()
    if (!focus) return
    if (codeCollapsed) {
      foldButton.current?.focus({ preventScroll: true })
      return
    }
    if (focusEnd) editor.dispatch({ selection: { anchor: editor.state.doc.length }, scrollIntoView: true })
    if (!editor.hasFocus) editor.focus()
  }, [focus, focusEnd, codeCollapsed])

  useEffect(() => {
    let active = true
    const grammar = findCodeLanguage(language)
    const mode = language && [language, grammar?.id, grammar?.label].filter((name): name is string => !!name)
      .map(name => LanguageDescription.matchLanguageName(languages, name, false)).find(Boolean)
    view.current?.dispatch({ effects: [languageConfig.current.reconfigure([]), fallbackEffect.of([])] })
    setFallback(mode ? undefined : grammar?.id)
    if (mode) void mode.load().then(support => {
      if (active) view.current?.dispatch({ effects: languageConfig.current.reconfigure(support) })
    }, () => { if (active) setFallback(grammar?.id) })
    return () => { active = false }
  }, [language])

  useEffect(() => {
    if (!fallback) return
    let active = true
    const timeout = window.setTimeout(() => {
      void highlightCode(source, findCodeLanguage(fallback)).then(html => {
        const editor = view.current
        if (active && editor && editor.state.doc.toString() === source) {
          editor.dispatch({ effects: fallbackEffect.of(html ? tokenRanges(html) : []) })
        }
      }).catch(() => undefined)
    }, 80)
    return () => { active = false; window.clearTimeout(timeout) }
  }, [source, fallback])

  return <div className="code-block" style={height === undefined ? undefined : { '--code-display-height': `${height}px` } as CSSProperties}>
    <div className="code-toolbar" data-collapsed={codeCollapsed || undefined}>
      <button ref={foldButton} type="button" className="code-fold" title={foldLabel} aria-label={foldLabel}
        aria-expanded={!codeCollapsed} aria-controls={bodyId} onClick={() => changeDisplay({ codeCollapsed: codeCollapsed ? undefined : true })}>
        <ChevronDown size={15} aria-hidden="true" />
      </button>
      <input className="code-title" aria-label={t('代码块标题')} placeholder={t('添加标题')} value={codeTitle ?? ''}
        title={codeTitle} spellCheck={false}
        onChange={event => changeDisplay({ codeTitle: event.target.value || undefined })}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return
          if (event.key !== 'Enter' && event.key !== 'Escape') return
          event.preventDefault()
          event.stopPropagation()
          if (event.key === 'Enter' && !codeCollapsed) view.current?.focus()
          else foldButton.current?.focus()
        }} />
      <LanguagePicker language={language} change={changeLanguage} />
      <div className="code-toolbar-actions">
        {!codeCollapsed && <button type="button" className="code-wrap" aria-label={t('自动换行')} title={t('自动换行')} aria-pressed={!!codeWrap}
          onClick={() => changeDisplay({ codeWrap: codeWrap ? undefined : true })}><WrapText size={15} aria-hidden="true" /></button>}
        <button type="button" className="code-copy" aria-label={copied ? t('代码已复制') : t('复制代码')} disabled={!source}
          onClick={() => void writeClipboardText(view.current?.state.doc.toString() ?? source).then(() => {
            setCopied(true)
            window.clearTimeout(copyTimer.current)
            copyTimer.current = window.setTimeout(() => setCopied(false), 1700)
          }, () => report(t('无法复制代码')))}>
          {copied ? <Check size={14} /> : <Copy size={14} />}<span>{copied ? t('已复制') : t('复制')}</span>
        </button>
      </div>
    </div>
    <div id={bodyId} hidden={codeCollapsed}>
      <div ref={mount} className="code-editor" />
      <CodeHeightHandle height={height} measure={() => view.current?.scrollDOM.clientHeight ?? 0} preview={setDragHeight}
        commit={value => { if (value !== codeHeight) changeDisplay({ codeHeight: value }) }} />
    </div>
  </div>
}
