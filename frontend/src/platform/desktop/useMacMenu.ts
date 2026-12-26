import { invoke } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { useEffect, useLayoutEffect, useRef } from 'react'
import { isMacDesktop } from '../runtime'

type Commands = Record<string, (() => void) | undefined>

// 原生菜单只订阅一次，每次执行都使用当前空间和标签页的回调。
export function useMacMenu(commands: Commands) {
  const latest = useRef(commands)
  useLayoutEffect(() => { latest.current = commands })
  const enabled = isMacDesktop ? Object.keys(commands).filter(id => commands[id]).join(' ') : ''
  useEffect(() => {
    if (!isMacDesktop) return
    let live = true
    const subscription = getCurrentWindow().listen<string>('motion-workspace-command', ({ payload }) => {
      if (!live || !Object.hasOwn(latest.current, payload) || document.querySelector('dialog[open]')) return
      latest.current[payload]?.()
    })
    return () => {
      live = false
      void subscription.then(release => release(), console.error)
    }
  }, [])
  useEffect(() => {
    if (!isMacDesktop) return
    void invoke('set_macos_menu_state', { enabled: enabled ? enabled.split(' ') : [] }).catch(console.error)
  }, [enabled])
}
