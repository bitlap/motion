import { useCallback, useSyncExternalStore } from 'react'
import english from './locales/en.json'

export const languages = { 'zh-CN': '简体中文', en: 'English' } as const
export type Locale = keyof typeof languages
const catalogs: Partial<Record<Locale, Readonly<Record<string, string>>>> = { en: english }
const storageKey = 'motion-language'
const listeners = new Set<() => void>()

function readLocale(): Locale {
  try {
    const saved = window.localStorage.getItem(storageKey)
    if (saved && Object.hasOwn(languages, saved)) return saved as Locale
  } catch { /* The default is available even when browser storage is disabled. */ }
  return 'zh-CN'
}

let locale = readLocale()
export const getLocale = () => locale

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useLocale() {
  return useSyncExternalStore(subscribe, getLocale)
}

type MessageValue = string | number

function message(language: Locale, source: string, values: readonly MessageValue[]) {
  const catalog = catalogs[language]
  const template = catalog && Object.hasOwn(catalog, source) ? catalog[source] : source
  return values.length ? template.replace(/\{(\d+)\}/g, (placeholder, index) => String(values[Number(index)] ?? placeholder)) : template
}

export function translate(source: string, ...values: MessageValue[]) {
  return message(locale, source, values)
}

export function useTranslation() {
  const language = useLocale()
  return useCallback((source: string, ...values: MessageValue[]) => message(language, source, values), [language])
}

export function applyLanguage() {
  document.documentElement.lang = locale
  document.title = translate('Motion · 知识工作台')
}

export function setLocale(value: Locale) {
  if (value === locale) return
  window.localStorage.setItem(storageKey, value)
  locale = value
  applyLanguage()
  listeners.forEach(listener => listener())
}
