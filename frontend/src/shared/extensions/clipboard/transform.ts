export const conversions = {
  pretty: '格式化 JSON',
  compact: '压缩 JSON',
  urlEncode: 'URL 编码',
  urlDecode: 'URL 解码',
  base64Encode: 'Base64 编码',
  base64Decode: 'Base64 解码',
  date: '时间戳转日期',
  seconds: '日期转秒时间戳',
  millis: '日期转毫秒时间戳',
} as const
export type Conversion = keyof typeof conversions

export function suggest(value: string): Conversion {
  const s = value.trim()
  if (/^[{[]/.test(s)) return 'pretty'
  if (/^-?(?:\d{10}|\d{13})$/.test(s)) return 'date'
  if (/^\d{4}-\d\d-\d\d/.test(s)) return 'millis'
  if (/%[0-9a-f]{2}/i.test(s)) return 'urlDecode'
  if (/^[A-Za-z0-9+/]{2,}={1,2}$/.test(s)) return 'base64Decode'
  return 'urlEncode'
}

// 先校验，再只改字符串外的空白，避免大整数、重复键或指数精度丢失。
function json(s: string, pretty: boolean) {
  JSON.parse(s)
  let depth = 0,
    previous = '',
    out = ''
  for (const [token] of s.matchAll(/"(?:[^"\\]|\\.)*"|[^\s"{}[\],:]+|[{}[\],:]/g)) {
    const close = token === '}' || token === ']'
    if (close) depth--
    if (pretty) {
      const open = previous === '{' || previous === '['
      if (previous === ':') out += ' '
      else if (previous === ',' || close !== open) out += '\n' + '  '.repeat(depth)
    }
    out += token
    if (token === '{' || token === '[') depth++
    if (depth > 512 || out.length > 8 * 1024 * 1024) throw Error()
    previous = token
  }
  return out
}

export function convert(value: string, mode: Conversion): string {
  const s = value.trim()
  switch (mode) {
    case 'pretty':
    case 'compact':
      return json(s, mode === 'pretty')
    case 'urlEncode':
      return encodeURIComponent(value)
    case 'urlDecode':
      return decodeURIComponent(value)
    case 'base64Encode': {
      const bytes = new TextEncoder().encode(value)
      let raw = ''
      for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192))
      return btoa(raw)
    }
    case 'base64Decode':
      return new TextDecoder('utf-8', { fatal: true }).decode(
        Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)),
      )
    case 'date': {
      if (!/^-?\d{1,13}$/.test(s)) throw Error()
      const date = new Date(Number(s) * (Math.abs(Number(s)) < 1e10 ? 1000 : 1))
      const offset = date.getTimezoneOffset()
      const zone = Math.abs(offset)
      return (
        new Date(+date - offset * 60000).toISOString().slice(0, -1).replace('T', ' ') +
        (offset <= 0 ? '+' : '-') +
        String(Math.floor(zone / 60)).padStart(2, '0') +
        ':' +
        String(zone % 60).padStart(2, '0')
      )
    }
    case 'millis':
    case 'seconds': {
      const match = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)?))?$/.exec(s)
      if (!match || new Date(match[1]).toISOString().slice(0, 10) !== match[1]) throw Error()
      const time = Date.parse(match[1] + 'T' + (match[2] || '00:00'))
      if (!Number.isFinite(time)) throw Error()
      return String(mode === 'millis' ? time : Math.floor(time / 1000))
    }
  }
}
