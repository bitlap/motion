import { onBackButtonPress } from '@tauri-apps/api/app'
import { useEffect, type RefObject } from 'react'
import { isAndroid } from '../runtime'

const dialogs = new Set<HTMLDialogElement>()
let listener: ReturnType<typeof onBackButtonPress> | undefined

// 只在模态层打开时接管系统返回。把事件交回原有的取消逻辑，保留编辑确认和退场动画。
export function useAndroidBack(element: RefObject<HTMLDialogElement | null>, enabled = true) {
  useEffect(() => {
    const dialog = element.current
    if (!isAndroid || !enabled || !dialog) return
    dialogs.add(dialog)
    if (!listener) {
      listener = onBackButtonPress(() => {
        const focused = document.activeElement?.closest('dialog[open]')
        const current = focused instanceof HTMLDialogElement && dialogs.has(focused)
          ? focused : [...dialogs].reverse().find(node => node.open)
        current?.dispatchEvent(new Event('cancel', { cancelable: true }))
      })
      void listener.catch(error => console.warn('Android back button unavailable', error))
    }
    return () => {
      dialogs.delete(dialog)
      if (!dialogs.size && listener) {
        void listener.then(handle => handle.unregister()).catch(error => console.warn('Android back button cleanup failed', error))
        listener = undefined
      }
    }
  }, [element, enabled])
}
