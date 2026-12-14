import type { CodeDisplay } from '../../data/model'

export type CodeMeta = Pick<CodeDisplay, 'codeTitle' | 'codeCollapsed'>

// Keep quoted values together, including attributes from other Markdown editors.
const attributes = /(?:[^\s"]|"(?:\\.|[^"\\])*")+/g

export function readCodeMeta(meta?: string | null): CodeMeta {
  const result: CodeMeta = {}
  for (const token of meta?.match(attributes) ?? []) {
    if (token === 'motion-collapsed') result.codeCollapsed = true
    if (!token.startsWith('title="')) continue
    try {
      const title = JSON.parse(token.slice(6))
      if (typeof title === 'string' && title) result.codeTitle = title.replace(/[\r\n]+/g, ' ')
    } catch { /* Leave an unrecognized Markdown attribute alone. */ }
  }
  return result
}

export function codeInfo(language: string, { codeTitle, codeCollapsed }: CodeMeta, other = '') {
  // Avoid Markdown escapes, character references and backticks in fence info.
  const title = codeTitle?.replace(/[\x00-\x1f"\\&\x60]/g, char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'))
  const meta = [other, title && 'title="' + title + '"', codeCollapsed && 'motion-collapsed'].filter(Boolean).join(' ')
  return meta ? (language || 'text') + ' ' + meta : language
}

export function updateCodeInfo(info: string, patch: CodeMeta & { language?: string }) {
  const [, leading, language, rest] = /^([ \t]*)(\S*)([\s\S]*)$/.exec(info)!
  if (!('codeTitle' in patch || 'codeCollapsed' in patch)) {
    return leading + ((patch.language ?? language) || (rest.trim() ? 'text' : '')) + rest
  }
  const other = (rest.match(attributes) ?? []).filter(token => token !== 'motion-collapsed' && !token.startsWith('title="'))
  return leading + codeInfo(patch.language ?? language, { ...readCodeMeta(rest), ...patch }, other.join(' '))
}
