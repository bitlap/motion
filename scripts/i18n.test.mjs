import { test } from 'node:test'
import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'

const { outputFiles } = await build({
  stdin: { contents: `export * from './frontend/src/shared/i18n/locale'; export * from './frontend/src/shared/data/model'`, resolveDir: process.cwd() },
  bundle: true, write: false, format: 'cjs', platform: 'browser',
})
function launch({ languages = ['en-US'], saved, blocked = false, storage = new Map(saved ? [['motion-language', saved]] : []) } = {}) {
  const events = new Map()
  const navigator = { languages }
  const document = { documentElement: { lang: '' }, title: '' }
  const window = {
    localStorage: {
      getItem: key => { if (blocked) throw new Error('blocked'); return storage.get(key) ?? null },
      setItem: (key, value) => { if (blocked) throw new Error('blocked'); storage.set(key, value) },
    },
    addEventListener: (name, listener) => events.set(name, listener),
  }
  const module = { exports: {} }
  runInNewContext(outputFiles[0].text, { module, exports: module.exports, window, navigator, document, crypto: webcrypto })
  return { ...module.exports, document, navigator, storage, dispatch: (name, event = {}) => events.get(name)?.(event) }
}

test('首次启动按系统语言顺序选择中英文，其余语言回退英文', () => {
  for (const [languages, expected] of [
    [['zh-Hans-CN', 'en-US'], 'zh-CN'], [['en-GB', 'zh-CN'], 'en'],
    [['fr-FR', 'zh-TW'], 'zh-CN'], [['ja-JP'], 'en'], [[], 'en'],
  ]) {
    const app = launch({ languages })
    assert.equal(app.getLanguagePreference(), 'system')
    assert.equal(app.getLocale(), expected)
    app.applyLanguage()
    assert.equal(app.document.documentElement.lang, expected)
  }
})

test('冲突文档标记随界面语言显示，不修改保存的文档标题或副本身份', () => {
  const app = launch({ languages: ['en-US'] })
  const page = { ...app.createEmptyWorkspace().pages[0], title: 'Project', syncConflict: { pageId: 'original', version: 'a'.repeat(64) } }
  assert.equal(app.titleOf(page), 'Project (Sync conflict)')
  app.setLocale('zh-CN')
  assert.equal(app.titleOf(page), 'Project（同步冲突）')
  assert.equal(page.title, 'Project')
  assert.equal(page.syncConflict.pageId, 'original')
})

test('显式选择当前语言也会保存，重启及系统语言改变后仍然保留', () => {
  const app = launch({ languages: ['en-US'] })
  app.setLocale('en')
  app.navigator.languages = ['zh-CN']
  app.dispatch('languagechange')
  assert.equal(app.getLocale(), 'en')
  assert.equal(launch({ languages: ['zh-CN'], storage: app.storage }).getLocale(), 'en')
  app.setLocale('system')
  assert.equal(app.getLocale(), 'zh-CN')
  app.navigator.languages = ['en-GB']
  app.dispatch('languagechange')
  assert.equal(app.getLocale(), 'en')
})

test('既有语言设置与其他窗口的变更生效，清空设置后恢复跟随系统', () => {
  const app = launch({ languages: ['en-US'], saved: 'zh-CN' })
  assert.equal(app.getLocale(), 'zh-CN')
  app.storage.set('motion-language', 'en')
  app.dispatch('storage', { key: 'motion-language' })
  assert.equal(app.getLocale(), 'en')
  app.storage.clear()
  app.dispatch('storage', { key: null })
  assert.equal(app.getLanguagePreference(), 'system')
  assert.equal(launch({ saved: 'unknown', languages: ['zh-CN'] }).getLocale(), 'zh-CN')
})

test('存储禁用时按系统启动，保存失败不会造成界面与持久设置不一致', () => {
  const app = launch({ languages: ['en-US'], blocked: true })
  assert.equal(app.getLocale(), 'en')
  assert.throws(() => app.setLocale('zh-CN'), /blocked/)
  assert.equal(app.getLocale(), 'en')
  assert.equal(app.getLanguagePreference(), 'system')
})

test('示例和新数据库使用当前语言，已有资料及跨语言空白空间判断保持稳定', () => {
  const app = launch({ languages: ['en-US'] })
  const workspace = app.createWorkspace()
  assert.equal(workspace.pages.find(page => page.id === workspace.homeId).title, 'Home')
  const database = workspace.pages.find(page => page.database).database
  assert.equal(database.fields[0].name, 'Status')
  assert.deepEqual(Array.from(database.fields[0].options), ['To do', 'In progress', 'Done'])
  const empty = app.createEmptyWorkspace()
  assert.equal(app.isEmptyWorkspace(empty), true)
  app.setLocale('zh-CN')
  assert.equal(app.isEmptyWorkspace(empty), true)
  assert.equal(workspace.pages.find(page => page.id === workspace.homeId).title, 'Home')
  assert.equal(app.createWorkspace().pages[0].title, '工作台')
  assert.ok(app.isDefaultSpaceName('默认空间'))
  assert.ok(app.isDefaultSpaceName('Default space'))
  assert.ok(!app.isDefaultSpaceName('My notes'))
})

test('未编辑示例随语言切换且保留引用，用户编辑后不再自动翻译', () => {
  const app = launch({ languages: ['zh-CN'] })
  const original = { ...app.createWorkspace(), starter: true }
  app.setLocale('en')
  const english = app.localizeStarterWorkspace(original)
  assert.doesNotMatch(JSON.stringify(english), /[\u3400-\u9fff]/)
  assert.equal(english.pages[0].title, 'Home')
  assert.equal(english.homeId, original.homeId)
  assert.deepEqual(Array.from(english.pages, page => page.id), Array.from(original.pages, page => page.id))
  assert.deepEqual(Array.from(english.pages[0].blocks, item => item.target), Array.from(original.pages[0].blocks, item => item.target))
  const database = english.pages.find(page => page.database).database
  assert.equal(database.fields[0].name, 'Status')
  assert.equal(database.rows[0].values[database.fields[0].id], 'In progress')
  assert.equal(app.localizeStarterWorkspace(english), english)
  app.setLocale('zh-CN')
  assert.equal(app.localizeStarterWorkspace(english).pages[0].title, '工作台')
  const edited = { ...english, starter: undefined }
  assert.equal(app.localizeStarterWorkspace(edited), edited)
})
