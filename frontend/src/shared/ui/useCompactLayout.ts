import { useSyncExternalStore } from 'react'

// 与样式断点保持一致，同时支持 iPad 分屏和窗口旋转。
const query = '(max-width: 640px)'
const subscribe = (listener: () => void) => {
  const media = window.matchMedia(query)
  media.addEventListener('change', listener)
  return () => media.removeEventListener('change', listener)
}
export function useCompactLayout() {
  return useSyncExternalStore(subscribe, isCompactLayout, () => false)
}

export function isCompactLayout() { return window.matchMedia(query).matches }
