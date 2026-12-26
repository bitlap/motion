import { invoke } from '@tauri-apps/api/core'
import { readCalendarSettings, type CalendarSettings } from './calendar-settings'
import { readClipboardConfig, type ClipboardConfig } from './clipboard/history'

export type ExtensionId = 'calendar' | 'clipboard'
export type ExtensionPreferences = {
  enabled: Partial<Record<ExtensionId, boolean>>
  calendar: CalendarSettings
  clipboard: ClipboardConfig
  errors: Partial<Record<ExtensionId, string>>
}

export function defaults(): ExtensionPreferences {
  return { enabled: {}, calendar: readCalendarSettings({}), clipboard: readClipboardConfig(), errors: {} }
}

export async function loadExtensionPreferences(): Promise<ExtensionPreferences> {
  const prefs = defaults()
  await Promise.all((['calendar', 'clipboard'] as const).map(async plugin => {
    try {
      const saved = await invoke<Record<string, unknown> | null>('extension_settings', { plugin })
      if (!saved) return
      if (plugin === 'clipboard') {
        const config = readClipboardConfig(saved)
        // 不用默认期限覆盖损坏的配置，避免启动时误清理历史。
        if (config.days !== saved.days || config.protect !== saved.protect) throw new Error()
        prefs.clipboard = config
      } else prefs.calendar = readCalendarSettings(saved)
      prefs.enabled[plugin] = saved.enabled === true
    } catch {
      prefs.errors[plugin] = '无法读取扩展设置'
    }
  }))
  return prefs
}
