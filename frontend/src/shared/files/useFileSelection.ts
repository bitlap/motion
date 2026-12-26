import { useMemo, useState } from 'react'

type Modifiers = { shiftKey?: boolean; metaKey?: boolean; ctrlKey?: boolean }

function single(id: string) {
  return { ids: new Set(id ? [id] : []), anchor: id, cursor: id }
}

export function useFileSelection<T extends { id: string }>(items: T[], initial: string) {
  const [state, setState] = useState(() => single(initial))
  const rows = useMemo(() => items.filter(row => state.ids.has(row.id)), [items, state.ids])
  const cursor = rows.find(row => row.id === state.cursor)?.id ?? rows[0]?.id ?? ''

  function select(id: string, keys: Modifiers = {}) {
    const additive = keys.metaKey || keys.ctrlKey
    const start = keys.shiftKey ? items.findIndex(row => row.id === state.anchor) : -1
    if (id && start >= 0) {
      const end = items.findIndex(row => row.id === id)
      const ids = new Set(additive ? rows.map(row => row.id) : [])
      for (let i = Math.min(start, end); i <= Math.max(start, end); i++) ids.add(items[i].id)
      setState({ ids, anchor: state.anchor, cursor: id })
    } else if (id && additive) {
      const ids = new Set(rows.map(row => row.id))
      if (ids.has(id)) ids.delete(id)
      else ids.add(id)
      setState({ ids, anchor: id, cursor: id })
    } else setState(single(id))
  }

  function selectAll() {
    const first = items[0]?.id ?? ''
    setState({ ids: new Set(items.map(row => row.id)), anchor: first, cursor: cursor || first })
  }

  return { rows, cursor, select, selectAll, ids: state.ids }
}
