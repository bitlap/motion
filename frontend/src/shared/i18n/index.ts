import { useCallback, useSyncExternalStore } from 'react'
import { getLocale, getLanguagePreference, subscribeLanguage, message } from './locale'

export { languages, getLocale, getLanguagePreference, subscribeLanguage, translate, applyLanguage, setLocale } from './locale'
export type { Locale, LanguagePreference } from './locale'

export const useLocale = () => useSyncExternalStore(subscribeLanguage, getLocale)
export const useLanguagePreference = () => useSyncExternalStore(subscribeLanguage, getLanguagePreference)

export function useTranslation() {
  const language = useLocale()
  return useCallback((source: string, ...values: (string | number)[]) => message(language, source, values), [language])
}
