import { isTauri } from '@tauri-apps/api/core'

// 操作系统由构建目标提供，避免 iPad 的桌面浏览器标识导致平台误判。
const target = import.meta.env.VITE_MOTION_PLATFORM as string | undefined
export const isNative = isTauri()
export const isIOS = isNative && target === 'ios'
export const isMobile = isIOS || (isNative && target === 'android')
export const isDesktop = isNative && !isMobile
export const supportsICloud = isIOS || (isDesktop && /mac/i.test(navigator.platform))
export const supportsUpdater = isDesktop
