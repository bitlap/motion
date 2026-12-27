import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react'
import { useTranslation } from '../i18n'
import { Modal } from '../ui/primitives'
import { flushDrafts, queueDraft, readDraft, type Draft } from './drafts'

export type EditorCommands = { leave: (next: () => void) => void; save: () => void }
export type FileEditor = {
  fileId: string
  ref: Ref<EditorCommands>
  onDirty?: (dirty: boolean) => void
  save: (text: string, base: string, copy: boolean) => Promise<void>
}

export function useFileEditor(editor: FileEditor | undefined, id: string, name: string,
  data?: { text?: string; crlf?: boolean; bom?: boolean }) {
  const t = useTranslation()
  const fileId = editor?.fileId
  const [draft, setDraft] = useState<Draft>()
  const [kept, setKept] = useState<Draft>()
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [proceed, setProceed] = useState<() => void>()
  const original = useMemo(() => data?.text?.replace(/\r\n/g, '\n'), [data?.text])
  const conflict = !!draft && draft.base !== id
  const dirty = !!draft && (conflict || draft.text !== original)
  const onDirty = editor?.onDirty
  const saving = useRef(false)

  useEffect(() => {
    if (!fileId) return
    let live = true
    readDraft(fileId).then(saved => {
      if (live) { setDraft(saved); setLoaded(true) }
    }, () => { if (live) setError(t('无法读取文件草稿，请重新打开')) })
    return () => { live = false }
  }, [fileId])

  useLayoutEffect(() => {
    if (!dirty) return
    onDirty?.(true)
    const unload = (event: BeforeUnloadEvent) => {
      void flushDrafts().catch(() => {})
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', unload)
    return () => {
      onDirty?.(false)
      window.removeEventListener('beforeunload', unload)
    }
  }, [dirty, onDirty])

  function leave(next: () => void) {
    if (saving.current || proceed) return
    if (dirty) setProceed(() => next)
    else next()
  }
  async function finish(action: 'save' | 'discard' | 'keep') {
    if (!editor || !draft || saving.current) return
    saving.current = true
    setBusy(true)
    setError('')
    try {
      if (action === 'save' && dirty) {
        const text = draft.crlf ? draft.text.replace(/\r?\n/g, '\r\n') : draft.text
        await editor.save((draft.bom ? '\uFEFF' : '') + text, draft.base, conflict)
      }
      if (action !== 'keep') queueDraft(editor.fileId, null)
      await flushDrafts()
      setKept(action === 'keep' ? draft : undefined)
      setDraft(undefined)
      setProceed(undefined)
      proceed?.()
    } catch (e) {
      setError(t(e instanceof Error ? e.message : String(e)))
      setProceed(undefined)
    } finally {
      saving.current = false
      setBusy(false)
    }
  }
  function save() { if (draft && dirty && !busy) void finish('save') }
  useImperativeHandle(editor?.ref, () => ({ leave, save }))
  function cancel() { leave(() => setDraft(undefined)) }
  function change(text: string) {
    if (!draft || !editor || saving.current) return
    const next = { ...draft, text }
    setKept(undefined)
    setDraft(next)
    queueDraft(editor.fileId, conflict || text !== original ? next : null)
  }
  const saveLabel = conflict ? t('保存副本') : t('保存')
  return {
    text: draft?.text, busy, dirty, error, saveLabel, save, cancel, change,
    startLabel: kept ? t('继续编辑草稿') : t('编辑'),
    start: kept ? () => setDraft(kept) : editor && loaded && original !== undefined
      ? () => setDraft({ text: original, base: id, bom: data?.bom, crlf: data?.crlf }) : undefined,
    warning: conflict && !busy ? t('原文件已变化，草稿将另存为副本。') : undefined,
    dialog: proceed && <Modal title={t('保存对「{0}」的修改？', name)} close={() => setProceed(undefined)} dismissDisabled={busy}>
      <div className="modal-actions sf-draft-actions">
        <button className="soft-button danger" disabled={busy} onClick={() => finish('discard')}>{t('放弃修改')}</button>
        <button className="soft-button" disabled={busy} onClick={() => setProceed(undefined)}>{t('取消')}</button>
        <button className="soft-button" disabled={busy} onClick={() => finish('keep')}>{t('保留草稿')}</button>
        <button className="primary" disabled={busy} onClick={save}>{saveLabel}</button>
      </div>
    </Modal>,
  }
}
