import { defaultSpaceId, key } from '../../data/model'

export type OpenPage = (id: string, gesture?: Partial<Pick<MouseEvent, 'metaKey' | 'ctrlKey' | 'shiftKey'>> & { newTab?: boolean; blockId?: string; foreground?: boolean }) => void

export type PageTab = { id: string; visits: (string | null)[]; cursor: number }
export type TabsState = { tabs: PageTab[]; activeId: string; pushUrl: boolean }
export type TabVisit = { tabId: string; cursor: number; pageId: string | null }

export type TabAction =
  | { type: 'navigate'; id: string }
  | { type: 'open'; tab: PageTab; foreground: boolean }
  | { type: 'select' | 'close'; id: string }
  | { type: 'step'; offset: -1 | 1 }
  | { type: 'follow'; pageId: string | null; visit?: TabVisit }

export function projectRoute() {
  const hash = window.location.hash
  const space = hash.match(/^#s=([\w-]+)(?:&p=([\w-]+))?$/)
  if (space) return { spaceId: space[1], pageId: space[2] ?? null }
  const page = hash.match(/^#p=([\w-]+)$/)?.[1]
  return page ? { spaceId: defaultSpaceId, pageId: page } : null
}

export function projectHref(spaceId: string, pageId: string | null) {
  if (spaceId !== defaultSpaceId) return `#s=${spaceId}${pageId ? `&p=${pageId}` : ''}`
  return pageId ? `#p=${pageId}` : `${window.location.pathname}${window.location.search}`
}

export const makeTab = (pageId: string | null): PageTab => ({ id: key(), visits: [pageId], cursor: 0 })
export const tabPage = (tab: PageTab) => tab.visits[tab.cursor]
export const activeTab = (state: TabsState) => state.tabs.find(tab => tab.id === state.activeId) ?? state.tabs[0]

export function initialTabs(pageId: string | null): TabsState {
  const tab = makeTab(pageId)
  return { tabs: [tab], activeId: tab.id, pushUrl: false }
}

export function updateTabs(state: TabsState, action: TabAction): TabsState {
  const current = activeTab(state)
  function visit(tab: PageTab, pushUrl = false): TabsState {
    return { tabs: state.tabs.map(item => item.id === tab.id ? tab : item), activeId: tab.id, pushUrl }
  }
  function navigate(pageId: string | null, pushUrl: boolean) {
    if (tabPage(current) === pageId) return state
    return visit({ ...current, visits: [...current.visits.slice(0, current.cursor + 1), pageId], cursor: current.cursor + 1 }, pushUrl)
  }
  switch (action.type) {
    case 'navigate': return navigate(action.id, true)
    case 'open': return {
      tabs: [...state.tabs, action.tab], activeId: action.foreground ? action.tab.id : current.id, pushUrl: false,
    }
    case 'select': return state.tabs.some(tab => tab.id === action.id) && action.id !== current.id
      ? { ...state, activeId: action.id, pushUrl: false } : state
    case 'close': {
      const index = state.tabs.findIndex(tab => tab.id === action.id)
      if (index < 0 || state.tabs.length === 1) return state
      return {
        tabs: state.tabs.filter(tab => tab.id !== action.id),
        activeId: action.id === current.id ? (state.tabs[index + 1] ?? state.tabs[index - 1]).id : current.id,
        pushUrl: false,
      }
    }
    case 'step': {
      const cursor = current.cursor + action.offset
      return cursor >= 0 && cursor < current.visits.length ? visit({ ...current, cursor }) : state
    }
    case 'follow': {
      const requested = action.visit
      const tab = requested && state.tabs.find(item => item.id === requested.tabId)
      if (tab && requested && tab.visits[requested.cursor] === action.pageId) {
        return tab.id === current.id && tab.cursor === requested.cursor ? state : visit({ ...tab, cursor: requested.cursor })
      }
      return navigate(action.pageId, false)
    }
  }
}
