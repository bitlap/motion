import { isTauri } from '@tauri-apps/api/core'

// 操作系统由构建目标提供，避免 iPad 的桌面浏览器标识导致平台误判。
const target = import.meta.env.VITE_MOTION_PLATFORM as string | undefined
export const isNative = isTauri()
export const isIOS = isNative && target === 'ios'
export const isAndroid = isNative && target === 'android'
export const isMobile = isIOS || isAndroid
export const isDesktop = isNative && !isMobile
export const isMacDesktop = isDesktop && /mac/i.test(navigator.platform)
export const supportsICloud = isIOS || (isDesktop && /mac/i.test(navigator.platform))
// 分发渠道由专用构建配置注入，商店版禁止下载并替换自身。
export const isMacAppStore = isDesktop && target === 'macos' && import.meta.env.VITE_MOTION_DISTRIBUTION === 'app-store'
export const supportsUpdater = isDesktop && !isMacAppStore
