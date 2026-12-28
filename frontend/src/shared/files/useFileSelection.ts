import { useMemo, useState } from 'react'

type Modifiers = { shiftKey?: boolean; metaKey?: boolean; ctrlKey?: boolean }

function single(id: string) {
  return { ids: new Set(id ? [id] : []), anchor: id, cursor: id }
}

export function useFileSelection<T extends { id: string }>(items: T[], initial: string, group?: (row: T) => string | null) {
  const [state, setState] = useState(() => single(initial))
  const rows = useMemo(() => items.filter(row => state.ids.has(row.id)), [items, state.ids])
  const cursor = rows.find(row => row.id === state.cursor)?.id ?? rows[0]?.id ?? ''

  function select(id: string, keys: Modifiers = {}) {
    const target = group && items.find(row => row.id === id)
    const scoped = target && group ? items.filter(row => group(row) === group(target)) : items
    if (target && group && rows.some(row => group(row) !== group(target))) return setState(single(id))
    const additive = keys.metaKey || keys.ctrlKey
    const start = keys.shiftKey ? scoped.findIndex(row => row.id === state.anchor) : -1
    if (id && start >= 0) {
      const end = scoped.findIndex(row => row.id === id)
      const ids = new Set(additive ? rows.map(row => row.id) : [])
      for (let i = Math.min(start, end); i <= Math.max(start, end); i++) ids.add(scoped[i].id)
      setState({ ids, anchor: state.anchor, cursor: id })
    } else if (id && additive) {
      const ids = new Set(rows.map(row => row.id))
      if (ids.has(id)) ids.delete(id)
      else ids.add(id)
      setState({ ids, anchor: id, cursor: id })
    } else setState(single(id))
  }

  function selectAll(scope = items) {
    const first = scope[0]?.id ?? ''
    setState({ ids: new Set(scope.map(row => row.id)), anchor: first, cursor: cursor || first })
  }

  return { rows, cursor, select, selectAll, ids: state.ids }
}
