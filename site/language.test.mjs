import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const root = 'https://bitlap.org/motion/'
const key = 'motion-site-language'

// 直接运行生成页面里的脚本，隔离每次访问的浏览器语言、导航和存储。
function visit(url, languages, storage = new Map(), language = languages?.[0]) {
  const location = new URL(url)
  const page = location.pathname.endsWith('/en/') ? 'en/index.html' : 'index.html'
  const html = readFileSync(new URL('../dist-site/' + page, import.meta.url), 'utf8')
  const lang = html.match(/<html lang="([^"]+)"/)[1]
  const script = html.match(/<script>([\s\S]+?)<\/script>/)[1]
  let redirect, click
  location.replace = path => { redirect = new URL(path, location).href }
  const document = {
    documentElement: { lang },
    addEventListener(type, listener) { if (type === 'click') click = listener },
  }
  runInNewContext(script, {
    document, location, navigator: { languages, language }, URL, URLSearchParams,
    get localStorage() {
      if (!storage) throw new Error('已禁用本地存储')
      return { getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v) }
    },
  })
  return {
    redirect,
    switchTo(hreflang) {
      const href = html.match(new RegExp(`<a href="([^"]+)" lang="${hreflang}" hreflang=`))[1]
      const link = { hreflang, href: new URL(href, location).href }
      click({ target: { closest: selector => selector === '.languages a[hreflang]' ? link : null } })
      return link.href
    },
  }
}

test('按偏好顺序匹配中英文，兼容地区标签和单个语言，未匹配时使用英文', () => {
  assert.equal(visit(root, ['fr', 'zh-Hant-TW', 'en']).redirect, undefined)
  assert.equal(visit(root, ['EN-us', 'zh-CN']).redirect, root + 'en/')
  assert.equal(visit(root, [], new Map(), 'zh_CN').redirect, undefined)
  assert.equal(visit(root, ['ja']).redirect, root + 'en/')
  assert.equal(visit(root, ['zh'], new Map([[key, 'invalid']])).redirect, undefined)
})

test('自动跳转保留子路径、查询和锚点，访问指定语言不修改偏好', () => {
  const storage = new Map()
  const suffix = '?from=readme#download'
  const { redirect } = visit(root + suffix, ['en'], storage)
  assert.equal(redirect, root + 'en/' + suffix)
  assert.equal(visit(redirect, ['zh'], storage).redirect, undefined)
  assert.equal(visit(root + '?lang=zh-CN', ['en'], storage).redirect, undefined)
  assert.equal(storage.size, 0)
})

test('手动选择优先于浏览器，直达英文页不覆盖已有的中文选择', () => {
  const storage = new Map()
  const suffix = '?from=readme#features'
  const english = visit(root + suffix, ['zh'], storage).switchTo('en')
  assert.equal(english, root + 'en/' + suffix)
  assert.equal(visit(root, ['zh'], storage).redirect, root + 'en/')
  assert.equal(visit(english, ['en'], storage).switchTo('zh-CN'), root + suffix)
  assert.equal(visit(english, ['zh'], storage).redirect, undefined)
  assert.equal(visit(root, ['en'], storage).redirect, undefined)
  assert.equal(storage.get(key), 'zh-CN')
})

test('禁用存储仍可往返切换，中文页不会立即跳回英文', () => {
  const en = root + 'en/?source=github#download'
  const zh = visit(en, ['en'], null).switchTo('zh-CN')
  assert.equal(zh, root + '?source=github&lang=zh-CN#download')
  const page = visit(zh, ['en'], null)
  assert.equal(page.redirect, undefined)
  assert.equal(page.switchTo('en'), en)
  assert.equal(visit(root, ['en'], null).redirect, root + 'en/')
})
