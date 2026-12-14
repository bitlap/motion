import { invoke } from '@tauri-apps/api/core'
import { isDesktop, isMobile } from './runtime'

// 共享页面只描述链接意图，由平台适配器选择系统浏览器或网页新窗口。
export async function openProjectURL(url: string) {
  if (isMobile) await invoke('plugin:motion-mobile|open_url', { url })
  else if (isDesktop) await invoke('open_project_url', { url })
  else window.open(url, '_blank', 'noopener,noreferrer')
}
