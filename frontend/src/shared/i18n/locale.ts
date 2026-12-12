import english from './locales/en.json'

export const languages = { 'zh-CN': '简体中文', en: 'English' } as const
export type Locale = keyof typeof languages
export type LanguagePreference = Locale | 'system'
const catalogs: Partial<Record<Locale, Readonly<Record<string, string>>>> = { en: english }
const storageKey = 'motion-language'
const listeners = new Set<() => void>()
const isPreference = (value: unknown): value is LanguagePreference =>
  value === 'system' || value === 'zh-CN' || value === 'en'

export function systemLocale(preferred: readonly string[] = typeof navigator === 'undefined' ? []
  : navigator.languages.length ? navigator.languages : navigator.language ? [navigator.language] : []): Locale {
  // 按系统偏好顺序选择支持的语言；其他语言回退英文，不修改用户资料。
  for (const tag of preferred) {
    const language = tag.toLowerCase().split(/[-_]/)[0]
    if (language === 'zh') return 'zh-CN'
    if (language === 'en') return 'en'
  }
  return 'en'
}

function readPreference(): LanguagePreference {
  try {
    const saved = window.localStorage.getItem(storageKey)
    if (isPreference(saved)) return saved
  } catch { /* 存储不可用时按系统语言启动。 */ }
  return 'system'
}

let preference = readPreference()
let locale = preference === 'system' ? systemLocale() : preference
export const getLocale = () => locale
export const getLanguagePreference = () => preference
export function subscribeLanguage(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

type MessageValue = string | number
export function message(language: Locale, source: string, values: readonly MessageValue[]) {
  const catalog = catalogs[language]
  const template = catalog && Object.hasOwn(catalog, source) ? catalog[source] : source
  return values.length ? template.replace(/\{(\d+)\}/g, (placeholder, index) => String(values[Number(index)] ?? placeholder)) : template
}
export const translate = (source: string, ...values: MessageValue[]) => message(locale, source, values)

export function applyLanguage() {
  if (typeof document === 'undefined') return
  document.documentElement.lang = locale
  document.title = translate('Motion · 知识工作台')
}

function update(value: LanguagePreference) {
  preference = value
  locale = value === 'system' ? systemLocale() : value
  applyLanguage()
  listeners.forEach(listener => listener())
}

export function setLocale(value: LanguagePreference) {
  if (!isPreference(value)) throw new Error('Unsupported language preference')
  // 即使解析后的语言相同，也要保存显式选择，避免重启后又跟随系统。
  window.localStorage.setItem(storageKey, value)
  update(value)
}

if (typeof window !== 'undefined') {
  window.addEventListener('languagechange', () => {
    if (preference === 'system') update('system')
  })
  // 桌面关于窗口与主窗口共享语言选择；仅更新界面，不重写页面内容。
  window.addEventListener('storage', event => {
    if (event.key === storageKey || event.key === null) update(readPreference())
  })
}
