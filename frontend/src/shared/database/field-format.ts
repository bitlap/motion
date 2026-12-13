import { useState } from 'react'
import { patchCellFormat, type CellFormat, type CellFormatPatch } from '../data/cell-format'
import type { Database } from '../data/model'

type Edit = { field: string; before?: CellFormat; after?: CellFormat }

export function fieldFormat(database: Database, id: string) {
  return id === '' ? database.titleFormat : database.fields.find(field => field.id === id)?.format
}

function same(a?: CellFormat, b?: CellFormat) {
  if (a === b) return true
  const keys = Object.keys(a ?? {}) as (keyof CellFormat)[]
  return keys.length === Object.keys(b ?? {}).length && keys.every(key => a?.[key] === b?.[key])
}

export function useFieldFormatHistory(database: Database, update: (apply: (current: Database) => Database) => void) {
  const [past, setPast] = useState<Edit[]>([])
  const [future, setFuture] = useState<Edit[]>([])

  function apply(edit: Edit, backwards: boolean) {
    const expected = backwards ? edit.after : edit.before
    const next = backwards ? edit.before : edit.after
    update(current => {
      // A remote sync may have changed this field since the command was recorded.
      if (!same(fieldFormat(current, edit.field), expected)) return current
      if (edit.field === '') return { ...current, titleFormat: next }
      if (!current.fields.some(field => field.id === edit.field)) return current
      return { ...current, fields: current.fields.map(field => field.id === edit.field ? { ...field, format: next } : field) }
    })
  }

  function change(field: string, patch: CellFormatPatch | null) {
    const before = fieldFormat(database, field)
    const after = patchCellFormat(before, patch)
    if (same(before, after)) return
    const edit = { field, before, after }
    apply(edit, false)
    setPast(entries => [...entries.slice(-99), edit])
    setFuture([])
  }

  function canApply(edit: Edit | undefined, backwards: boolean) {
    return !!edit && (!edit.field || database.fields.some(field => field.id === edit.field))
      && same(fieldFormat(database, edit.field), backwards ? edit.after : edit.before)
  }

  const previous = past.at(-1)
  const next = future.at(-1)
  return {
    change,
    undo: previous && canApply(previous, true) ? () => {
      apply(previous, true)
      setPast(entries => entries.slice(0, -1))
      setFuture(entries => [...entries, previous])
      return previous.field
    } : undefined,
    redo: next && canApply(next, false) ? () => {
      apply(next, false)
      setFuture(entries => entries.slice(0, -1))
      setPast(entries => [...entries, next])
      return next.field
    } : undefined,
  }
}
