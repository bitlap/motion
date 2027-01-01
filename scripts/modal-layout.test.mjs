import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { chrome, runEditorFixture } from './editor-browser-fixture.mjs'

test('弹窗在窄屏、平板和键盘压缩高度下约束长内容，关闭后恢复根布局', {
  skip: !chrome && '需要 Chromium 运行弹窗布局回归。',
}, async () => {
  const css = (await Promise.all(['frontend/src/shared/ui/styles.css', 'frontend/src/platform/mobile/styles.css', 'frontend/src/shared/editor/board/board.css'].map(path => readFile(path, 'utf8')))).join('\n')
  const result = await runEditorFixture(`
    (async () => {
    const css = ${JSON.stringify(css)};
    const long = 'LongWorkspaceNameWithoutAnySpaces'.repeat(12);
    const heading = '<header class="modal-heading"><h2>' + long + '</h2><button class="icon-button" aria-label="Close">×</button></header>';
    const actions = '<div class="modal-actions"><button class="soft-button">Cancel</button><button class="primary">Save workspace</button></div>';
    const fields = '<form class="form-stack"><label>' + long + '<input value="' + long + '"></label><label>Source<select><option>' + long + '</option></select></label>' + actions + '</form>';
    const search = '<div class="search-field"><input type="search" value="' + long + '"><select class="search-scope"><option>All workspaces</option></select></div>';
    const variants = [
      { name: 'form', attrs: 'data-presentation="sheet" data-motion="sheet"', content: fields },
      { name: 'content-sheet', cls: 'content-sheet', attrs: 'data-presentation="sheet" data-motion="sheet"', content: fields },
      { name: 'icons', cls: 'modal-wide icon-picker-dialog content-sheet', attrs: 'data-presentation="sheet" data-motion="sheet"', content: search + '<div class="icon-grid">' + '<button>□</button>'.repeat(120) + '</div>' },
      { name: 'search', cls: 'modal-wide', attrs: 'data-presentation="page" data-motion="page"', content: search + '<div class="search-results">' + ('<p>' + long + '</p>').repeat(20) + '</div>' },
      { name: 'board', cls: 'board-dialog', content: '<div>Canvas</div>' },
      { name: 'settings', cls: 'settings-dialog content-sheet', attrs: 'data-presentation="sheet" data-motion="sheet"', content: '<nav class="settings-nav"><button>General preferences</button><button>Cloud synchronization</button><button>About Motion</button></nav><div class="settings-content">' + fields + '</div>' },
    ];
    const sizes = [[320,568,'ios'], [375,667,'ios'], [402,300,'ios'], [568,150,'ios'], [640,240,'ios'], [768,400,'ios'], [1024,300,'ios'], [320,568,'web'], [1024,768,'web'], [1440,900,'web']];
    sizes.push([360,740,'android'], [412,310,'android'], [740,190,'android'], [800,1024,'android']);
    const frames = [];
    const tasks = [];
    for (const [width,height,platform] of sizes) {
      const frame = document.createElement('iframe');
      const keyboardInset = platform === 'ios' && height <= 400 ? 400 : 0;
      frame.style.cssText = 'border:0;width:' + width + 'px;height:' + (height + keyboardInset) + 'px';
      tasks.push(new Promise(resolve => {
        frame.onload = () => resolve({ frame, width, height, platform });
      }));
      frame.srcdoc = '<!doctype html><html data-platform="' + platform + '" data-keyboard="' + (height <= 400 ? 'open' : 'closed') + '"><head><style>' + css + '</style><style>:root{--motion-viewport-height:' + height + 'px;--motion-modal-bottom:' + keyboardInset + 'px;--motion-safe-top:0px;--motion-safe-bottom:0px;--motion-safe-left:0px;--motion-safe-right:0px}body{font-family:system-ui}*{animation:none!important}</style></head><body><div id="root"><div class="workspace"><main class="workspace-body"><div style="width:2000px;height:2000px">Background</div></main></div></div></body></html>';
      document.body.append(frame);
      frames.push(frame);
    }
    const failures = [];
    for (const { frame, width, height, platform } of await Promise.all(tasks)) for (const variant of variants) {
      const doc = frame.contentDocument;
      doc.body.insertAdjacentHTML('beforeend', '<dialog class="modal ' + (variant.cls || '') + '" ' + variant.attrs + '><section class="modal-content" tabindex="-1">' + heading + variant.content + '</section></dialog>');
      const dialog = doc.querySelector('dialog');
      dialog.showModal();
      const bounds = dialog.getBoundingClientRect();
      const content = doc.querySelector('.modal-content');
      const close = doc.querySelector('[aria-label="Close"]').getBoundingClientRect();
      const label = platform + '/' + variant.name + '@' + width + 'x' + height;
      function check(condition, reason) { if (!condition) failures.push({ label, reason, bounds: {x:bounds.x,y:bounds.y,width:bounds.width,height:bounds.height} }); }
      check(bounds.left >= -1 && bounds.right <= width + 1, '弹窗横向越界');
      check(bounds.top >= -1 && bounds.bottom <= height + 1, '弹窗纵向越界');
      check(content.scrollWidth <= content.clientWidth + 1, '长文本或表单撑宽内容');
      check(doc.querySelector('.modal-heading').getBoundingClientRect().height <= Math.max(80, height * .4), '长标题占满弹窗，挤走表单内容');
      check(close.width >= (platform !== 'web' ? 44 : 30) && close.right <= bounds.right + 1 && close.top >= bounds.top - 1 && close.bottom <= bounds.bottom + 1, '关闭按钮被挤出面板');
      for (const field of doc.querySelectorAll('input, select')) {
        const rect = field.getBoundingClientRect();
        check(rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1, '输入框横向溢出');
        if (platform !== 'web' || width <= 640) check(parseFloat(frame.contentWindow.getComputedStyle(field).fontSize) >= 16, '输入框字号可能触发自动放大');
      }
      dialog.close();
      dialog.remove();
      check(doc.documentElement.scrollWidth <= width + 1 && doc.body.scrollWidth <= width + 1, '关闭后根页面被撑宽');
    }
    frames.forEach(frame => frame.remove());
    window.finishFixture({ cases: tasks.length * variants.length, failures });
    })();
  `, { virtualTimeBudget: 10000 })
  assert.equal(result.cases, 84)
  assert.deepEqual(result.failures, [])
})

test('Android 系统返回只取消最上层弹窗，最后一层关闭后释放监听', {
  skip: !chrome && '需要 Chromium 运行弹窗布局回归。',
}, async () => {
  const result = await runEditorFixture(`
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import { flushSync } from 'react-dom';
    import { useAndroidBack } from './frontend/src/platform/mobile/back';
    const calls = [];
    let back;
    window.__TAURI_INTERNALS__ = {
      transformCallback: () => 1,
      invoke: async (command, args) => {
        calls.push(command)
        if (args.event === 'back-button' && args.handler) back = args.handler.onmessage
      }
    }
    function Dialog({ name }) {
      const ref = React.useRef(null)
      useAndroidBack(ref)
      React.useLayoutEffect(() => ref.current.showModal(), [])
      return React.createElement('dialog', { ref, onCancel: e => { e.preventDefault(); calls.push(name) } }, name)
    }
    const root = createRoot(document.body.appendChild(document.createElement('div')))
    const outer = React.createElement(Dialog, { name: 'outer', key: 1 })
    const inner = React.createElement(Dialog, { name: 'inner', key: 2 })
    flushSync(() => root.render([outer]))
    flushSync(() => root.render([outer, inner]))
    back({})
    flushSync(() => root.render([outer]))
    back({})
    flushSync(() => root.unmount())
    setTimeout(() => window.finishFixture(calls), 0)
  `, { nativePlatform: 'android', virtualTimeBudget: 1000 })
  assert.deepEqual(result, ['plugin:app|register_listener', 'inner', 'outer', 'plugin:app|remove_listener'])
})

test('宽屏二级菜单跟随键盘缩小和平移后的可视视口，锚点离屏后关闭', {
  skip: !chrome && '需要 Chromium 运行弹窗布局回归。',
}, async () => {
  const result = await runEditorFixture(`
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import { flushSync } from 'react-dom';
    import { useDocumentSubmenu } from './frontend/src/shared/editor/document/use-document-submenu';
    const viewport = Object.assign(new EventTarget(), { offsetTop: 0, offsetLeft: 0, width: 800, height: 250 });
    Object.defineProperty(window, 'visualViewport', { value: viewport, configurable: true });
    document.documentElement.style.setProperty('--motion-safe-top', '24px');
    document.documentElement.style.setProperty('--motion-safe-left', '20px');
    document.documentElement.style.setProperty('--motion-safe-right', '10px');
    document.documentElement.style.setProperty('--motion-safe-bottom', '8px');
    function Panel() {
      const menu = useDocumentSubmenu('test-menu', false);
      return React.createElement(React.Fragment, null,
        React.createElement('div', { ref: menu.main, style: { position: 'absolute', left: 300, top: 140, width: 286, height: 120 } },
          React.createElement('button', { ...menu.triggerProps('appearance'), id: 'open', style: { height: 44 } }, 'Appearance')),
        menu.active && React.createElement('div', { id: 'flyout', ref: menu.flyout, style: { position: 'fixed', width: 246, height: 480, overflow: 'auto' } },
          React.createElement('button', null, 'Font')));
    }
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    flushSync(() => root.render(React.createElement(Panel)));
    flushSync(() => document.querySelector('#open').click());
    const failures = [];
    function check(name) {
      const bounds = document.querySelector('#flyout')?.getBoundingClientRect();
      if (!bounds || bounds.left < viewport.offsetLeft + 20 || bounds.right > viewport.offsetLeft + viewport.width - 10 ||
        bounds.top < viewport.offsetTop + 24 || bounds.bottom > viewport.offsetTop + viewport.height - 8) failures.push(name);
    }
    check('键盘展开');
    viewport.height = 180;
    viewport.dispatchEvent(new Event('resize'));
    check('切换较高键盘');
    viewport.offsetTop = 100;
    viewport.dispatchEvent(new Event('scroll'));
    check('可视视口平移');
    viewport.offsetTop = 300;
    flushSync(() => viewport.dispatchEvent(new Event('scroll')));
    const closed = !document.querySelector('#flyout');
    flushSync(() => root.unmount());
    host.remove();
    window.finishFixture({ failures, closed });
  `)
  assert.deepEqual(result.failures, [])
  assert.equal(result.closed, true)
})

test('弹窗和遮罩入场结束后释放动画效果，不保留变换层', {
  skip: !chrome && '需要 Chromium 运行弹窗布局回归。',
}, async () => {
  const css = await readFile('frontend/src/shared/ui/styles.css', 'utf8')
  const result = await runEditorFixture(`
    const frame = document.createElement('iframe');
    frame.style.cssText = 'border:0;width:375px;height:667px';
    frame.onload = () => {
      const doc = frame.contentDocument;
      const failures = [];
      let started = 0;
      for (const mode of ['sheet', 'page', 'dialog', 'drawer']) {
        const dialog = doc.createElement('dialog');
        dialog.className = mode === 'drawer' ? 'mobile-navigation' : 'modal';
        dialog.dataset.motion = mode;
        dialog.dataset.presentation = mode === 'page' ? 'page' : 'sheet';
        dialog.innerHTML = '<section class="modal-content" tabindex="-1"><header class="modal-heading"><h2>Title</h2><button>Close</button></header></section>';
        doc.body.append(dialog);
        dialog.showModal();
        const animations = doc.getAnimations();
        started += animations.length;
        animations.forEach(animation => animation.finish());
        const transform = frame.contentWindow.getComputedStyle(dialog).transform;
        if (transform !== 'none' || doc.getAnimations().some(animation => animation.playState === 'finished')) failures.push(mode);
        dialog.close(); dialog.remove();
      }
      const enabled = frame.contentWindow.matchMedia('(prefers-reduced-motion: no-preference)').matches;
      frame.remove();
      window.finishFixture({ failures, started, enabled });
    };
    frame.srcdoc = '<!doctype html><html><head><style>' + ${JSON.stringify(css)} + '</style></head><body></body></html>';
    document.body.append(frame);
  `, { virtualTimeBudget: 1000 })
  assert.deepEqual(result.failures, [])
  if (result.enabled) assert.ok(result.started >= 4)
})

test('宽屏目录菜单在键盘可视区域内滚动，不撑大页面', {
  skip: !chrome && '需要 Chromium 运行弹窗布局回归。',
}, async () => {
  const css = await readFile('frontend/src/shared/ui/styles.css', 'utf8')
  const result = await runEditorFixture(`
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import { flushSync } from 'react-dom';
    import { Sidebar } from './frontend/src/shared/workspace/navigation/Sidebar';
    const style = document.createElement('style');
    style.textContent = ${JSON.stringify(css)} + '*{animation:none!important}';
    document.head.append(style);
    const viewport = Object.assign(new EventTarget(), { offsetTop: 0, offsetLeft: 0, width: 800, height: 180 });
    Object.defineProperty(window, 'visualViewport', { value: viewport, configurable: true });
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const noop = () => {};
    flushSync(() => root.render(React.createElement(Sidebar, {
      pages: [{ id: 'page', title: 'Test page', parentId: null, icon: 'file' }], homeId: 'home', current: 'page',
      mobileOpen: false, closeMobile: noop, navigate: noop, search: noop, create: noop, move: noop,
      trash: noop, duplicate: noop, place: noop, showArchive: noop, showTrash: noop, showSettings: noop,
    })));
    flushSync(() => document.querySelector('[data-tree-id="page"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 790, clientY: 500 })));
    const failures = [];
    function check(name) {
      const menu = document.querySelector('.tree-context-menu');
      const rect = menu?.getBoundingClientRect();
      if (!rect || rect.left < 6 || rect.right > 794 || rect.top < viewport.offsetTop + 6 ||
        rect.bottom > viewport.offsetTop + viewport.height - 6 || menu.scrollHeight <= menu.clientHeight) failures.push(name);
    }
    check('键盘展开时内部滚动');
    viewport.height = 110;
    viewport.dispatchEvent(new Event('resize'));
    check('切换更高键盘');
    viewport.offsetTop = 100;
    viewport.dispatchEvent(new Event('scroll'));
    check('可视区域平移');
    flushSync(() => root.unmount());
    host.remove(); style.remove();
    window.finishFixture({ failures });
  `)
  assert.deepEqual(result.failures, [])
})

test('春节调休、闰月、跨年补休和年度数据校验', async () => {
  const { build } = await import('esbuild')
  const { outputFiles } = await build({
    stdin: { contents: ['calendar-labels', 'calendar-data', 'calendar-dates', 'holiday-schedules']
      .map(name => "export * from './frontend/src/shared/extensions/" + name + "'").join('\n'), resolveDir: process.cwd() },
    bundle: true, write: false, format: 'esm', platform: 'node',
  })
  const { dayInfo, lunarDayLabel, schedule, published, parseYear } =
    await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'))
  const info = value => {
    const date = new Date(value + 'T12:00:00')
    return dayInfo(date, { showLunar: true }, schedule('CN', date.getFullYear()), null, 'zh-CN', s => s)
  }
  assert.deepEqual(['2027-02-05', '2027-02-06', '2027-02-07', '2027-02-20', '2025-07-25'].map(d => info(d).label),
    ['除夕', '春节', '初二', '元宵节', '闰六月'])
  assert.deepEqual(['2027-01-31', '2027-02-13', '2027-02-14'].map(d => info(d).mark), ['work', 'off', 'work'])
  assert.equal(info('2027-02-06').detail, '2/5 – 2/13 · 放假 9 天')
  for (const day of ['廿三', '23']) {
    assert.equal(lunarDayLabel(new Date(), {
      resolvedOptions: () => ({ calendar: 'chinese' }), formatToParts: () => [{ type: 'day', value: day }],
    }), '廿三')
  }
  for (const [region, date, name] of [
    ['US', '2027-12-31', '元旦'], ['GB', '2027-12-28', 'Boxing Day'],
    ['DE', '2027-03-26', '耶稣受难日'], ['FR', '2027-03-29', '复活节星期一'],
  ]) assert.equal(schedule(region, 2027)[date].name, name)

  // 2023 年元旦连休从上一年开始，重复或残缺的公告不能覆盖本地数据。
  const days = Object.entries(published.CN[2023]).map(([date, item]) => ({ date, name: item.name, isOffDay: !item.work }))
  const parse = days => parseYear('CN', 2023, { year: 2023, papers: ['https://www.gov.cn/zhengce/'], days })
  assert.deepEqual(parse(days), published.CN[2023])
  assert.equal(parse([...days, days[0]]), undefined)
  assert.equal(parse(days.slice(0, 3)), undefined)
})

test('日历预览切换农历、月份和地区，保留焦点与本月字重', {
  skip: !chrome && '需要 Chromium 运行日历预览回归。',
}, async () => {
  const css = await readFile('frontend/src/shared/extensions/extensions.css', 'utf8')
  const result = await runEditorFixture(`
    import React, { useState } from 'react'
    import { createRoot } from 'react-dom/client'
    import { flushSync } from 'react-dom'
    import { CalendarPreferences } from './frontend/src/shared/extensions/Calendar'
    import { setLocale } from './frontend/src/shared/i18n/locale'
    setLocale('zh-CN')
    window.Date = class extends Date {
      constructor(...args) { if (args.length) super(...args); else super(2027, 1, 6, 12) }
    }
    document.head.appendChild(document.createElement('style')).textContent = ${JSON.stringify(css)}
    function Preview() {
      const [settings, change] = useState({})
      return React.createElement(CalendarPreferences, { settings, change })
    }
    const root = createRoot(document.body.appendChild(document.createElement('div')))
    flushSync(() => root.render(React.createElement(Preview)))
    const find = selector => document.querySelector(selector)
    const toggle = name => [...document.querySelectorAll('[role=switch]')].find(el => el.labels[0].textContent === name)
    const count = selector => document.querySelectorAll(selector).length
    const marks = () => [count('[data-mark=off]'), count('[data-mark=work]'), count('[data-kind=solar]')]
    flushSync(() => document.querySelectorAll('.calendar-tabs button')[1].click())
    const lunar = toggle('显示农历')
    lunar.focus()
    flushSync(() => lunar.click())
    const focused = document.activeElement === lunar && count('.calendar-lunar') === 42
    const styles = [...document.querySelectorAll('.calendar-label')].every(el =>
      getComputedStyle(el).fontSize === '9px' && getComputedStyle(el).fontWeight === (el.closest('[data-other-month]') ? '400' : '600'))
    flushSync(() => find('[aria-label=下个月]').click())
    const next = find('.calendar-heading h2').textContent
    flushSync(() => find('[aria-label=上个月]').click())
    const cn = marks()
    const select = find('.calendar-region select')
    flushSync(() => { select.value = 'US'; select.dispatchEvent(new Event('change', { bubbles: true })) })
    const us = marks()
    flushSync(() => toggle('显示节假日和调休').click())
    const off = marks()
    flushSync(() => toggle('显示二十四节气').click())
    window.finishFixture({ focused, styles, next, cn, us, off, plain: marks(), disabled: select.disabled })
  `)
  assert.deepEqual(result, {
    focused: true, styles: true, next: '2027年3月', cn: [9, 2, 3], us: [1, 0, 3], off: [0, 0, 3], plain: [0, 0, 0], disabled: true,
  })
})

test('剪贴板卡片在筛选后保留选择，空格和按钮均可预览原文', {
  skip: !chrome && '需要 Chromium 运行卡片交互回归。',
}, async () => {
  const result = await runEditorFixture(`
    import React from 'react'
    import { createRoot } from 'react-dom/client'
    import { flushSync } from 'react-dom'
    import { ClipboardCards } from './frontend/src/shared/extensions/clipboard/Cards'
    const items = [1, 2].map(id => ({id, kind:'text', summary:'记录'+id, source:'Motion', groups:[], stamp:0}))
    window.__TAURI_INTERNALS__ = { invoke: async (cmd, args) => {
      if (cmd === 'extension_settings') return {boards: ['自定义分组']}
      if (cmd === 'clipboard_history') {
        const results = args.filter.query === '记录' ? items.map(c => ({...c, title:'筛选结果'+c.id})) : items
        return {items:results, matched:2, limit:48, page:0, icons:{}}
      }
      return new TextEncoder().encode('原文'+args.id).buffer
    }}
    const find = selector => document.querySelector(selector)
    const wait = async ready => {
      for (let i = 0; i < 100 && !ready(); i++) await new Promise(resolve => setTimeout(resolve, 20))
      if (!ready()) throw new Error('等待卡片或原文超时')
    }
    const key = key => flushSync(() => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles:true })))
    const paints = []
    const onFirstPaint = () => paints.push(document.querySelectorAll('.clip-card').length)
    // 先提交首批零延迟查询，再检查首帧，避免浏览器冷启动把它当成长查询。
    ;(async () => {
      const root = createRoot(document.body.appendChild(document.createElement('div')))
      await React.act(async () => {
        flushSync(() => root.render(React.createElement(ClipboardCards, {onFirstPaint})))
        await new Promise(resolve => setTimeout(resolve, 0))
      })
      const input = find('input')
      const initial = document.activeElement !== input
      await wait(() => paints.length)
      input.focus()
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '记录')
      input.dispatchEvent(new Event('input', {bubbles:true}))
      // 查询时仍保留上一批卡片，等新结果已渲染且加载结束后再点击。
      await wait(() => document.querySelectorAll('.clip-card-head strong')[1]?.textContent === '筛选结果2'
        && !find('.clip-bottom button:disabled') && find('.clip-boards')?.textContent.includes('自定义分组'))
      flushSync(() => document.querySelectorAll('.clip-card')[1].click())
      const selected = document.activeElement !== input && input.value === '记录'
      key(' ')
      await wait(() => find('.clip-expanded')?.textContent === '原文2')
      const preview = find('.clip-expanded')?.textContent
      key('ArrowLeft')
      await wait(() => find('.clip-expanded')?.textContent === '原文1')
      const previous = find('.clip-expanded')?.textContent
      key('Escape')
      const restored = !!find('.clip-track') && document.activeElement !== input
      flushSync(() => find('.clip-bottom button[aria-expanded]').click())
      window.finishFixture({paints, initial, selected, preview, previous, restored, reopened:!!find('.clip-expanded')})
    })().catch(e => window.finishFixture({error: e.message}))
  `, { waitForResult: true })
  assert.deepEqual(result, {paints:[2], initial:true, selected:true, preview:'原文2', previous:'原文1', restored:true, reopened:true})
})

test('扩展只读取独立配置，忽略旧键且默认停用', {
  skip: !chrome && '需要 Chromium 运行扩展设置回归。',
}, async () => {
  const result = await runEditorFixture(`
    import { loadExtensionPreferences } from './frontend/src/shared/extensions/preferences'
    const key = 'motion-extensions'
    const legacy = JSON.stringify({ enabled: { calendar: true, clipboard: true }, clipboard: {days: 7} })
    localStorage.setItem(key, legacy)
    const calls = []
    const files = {}
    window.__TAURI_INTERNALS__ = { invoke: async (cmd, args) => {
      calls.push([cmd, args])
      return files[args.plugin] ?? null
    }}
    ;(async () => {
      const first = await loadExtensionPreferences()
      files.calendar = { enabled: true, showLunar: true }
      files.clipboard = { enabled: true, days: 0, protect: false, boards: ['代码'], shortcut: 'Super+KeyM' }
      const second = await loadExtensionPreferences()
      window.finishFixture({ calls, untouched: localStorage.getItem(key) === legacy,
        disabled: !first.enabled.calendar && !first.enabled.clipboard && !Object.keys(first.errors).length,
        days: first.clipboard.days, lunar: second.calendar.showLunar, config: second.clipboard, enabled: second.enabled })
    })()
  `)
  const reads = ['calendar', 'clipboard'].map(plugin => ['extension_settings', { plugin }])
  assert.deepEqual(result, { calls: [...reads, ...reads], untouched: true, disabled: true, days: 365, lunar: true,
    config: { days: 0, protect: false, boards: ['代码'], shortcut: 'Super+KeyM' }, enabled: { calendar: true, clipboard: true } })
})

test('剪贴板卡片默认 ⇧⌘V，保留自定义与手动清除，冲突时保留队列快捷键', { skip: !chrome }, async () => {
  const result = await runEditorFixture(`
    import { configureClipboard, readClipboardConfig } from './frontend/src/shared/extensions/clipboard/history'
    const calls = []
    window.__TAURI_INTERNALS__ = { invoke: async (_, { config, persist }) => {
      calls.push([config.enabled, config.shortcut, config.nextShortcut, persist])
      if (config.nextShortcut === 'Super+Space') throw 'next-shortcut'
      if (config.enabled && config.shortcut === 'Shift+Super+KeyV') throw 'shortcut'
    }}
    ;(async () => {
      const prefs = readClipboardConfig({shortcut:'', nextShortcut:'Super+KeyJ'})
      await configureClipboard(prefs, false)
      const fallback = await configureClipboard(prefs, true, { activating:true, persist:true })
      const cleared = readClipboardConfig(JSON.parse(JSON.stringify(fallback)))
      const custom = { ...prefs, shortcut:'Super+KeyK', nextShortcut:'Super+Space' }
      await configureClipboard(custom, true, { activating:true })
      window.finishFixture({initial:readClipboardConfig().shortcut, cleared:cleared.shortcut, calls})
    })()
  `)
  assert.deepEqual(result, { initial:'Shift+Super+KeyV', cleared:null, calls:[
    [false,'Shift+Super+KeyV','Super+KeyJ',false],
    [true,'Shift+Super+KeyV','Super+KeyJ',true],
    [true,null,'Super+KeyJ',true],
    [true,'Super+KeyK','Super+Space',false],
    [true,'Super+KeyK','',false],
  ] })
})

test('存储统计显示分类大小，切换目录和清理缓存均需确认，操作后重新统计', {
  skip: !chrome && '需要 Chromium 运行存储设置回归。',
}, async () => {
  const css = (await Promise.all(['ui/styles.css', 'workspace/tools/storage-usage.css']
    .map(file => readFile('frontend/src/shared/' + file, 'utf8')))).join('\n')
  const result = await runEditorFixture(`
    import React from 'react'
    import { createRoot } from 'react-dom/client'
    import { StorageUsage } from './frontend/src/shared/workspace/tools/StorageUsage'
    import { setLocale } from './frontend/src/shared/i18n/locale'
    setLocale('zh-CN')
    document.head.appendChild(document.createElement('style')).textContent = ${JSON.stringify(css)}
    const host = document.body.appendChild(document.createElement('div'))
    host.className = 'settings-content'
    host.style.width = '332px'
    const stats = { documents:1024, assets:1024, extensions:512, clipboard:1024, cache:512, extensionDirectory:'/initial/extensions' }
    const calls = []
    window.__TAURI_INTERNALS__ = { invoke:async (cmd, args) => {
      if (cmd === 'storage_usage') return {...stats}
      if (cmd === 'plugin:dialog|open') return '/chosen/' + 'notes'.repeat(20)
      calls.push(cmd)
      if (cmd === 'clear_storage_cache') { stats.cache = 0; return 512 }
      if (cmd === 'change_extension_directory') stats.extensionDirectory = args.directory + '/extensions'
    }}
    const wait = async ready => {
      for (let i=0; i<150 && !ready(); i++) await new Promise(r => setTimeout(r,20))
      if (!ready()) throw Error(host.textContent)
    }
    const button = name => [...host.querySelectorAll('button')].find(el => el.textContent === name)
    const click = async name => { await wait(() => button(name) && !button(name).disabled); button(name).click() }
    createRoot(host).render(React.createElement(StorageUsage, {busy:()=>{}, blocked:false}))
    ;(async () => {
      await wait(() => host.textContent.includes('4 KB'))
      const rows = host.querySelectorAll('li').length
      await click('清理缓存')
      await click('取消')
      await click('更改目录')
      await click('复制并切换')
      await wait(() => host.querySelector('.settings-value')?.title.startsWith('/chosen/'))
      await click('清理缓存')
      await click('确认清理')
      await wait(() => host.textContent.includes('3.5 KB') && host.textContent.includes('已清理 512 B'))
      window.finishFixture({calls, rows, fits:host.scrollWidth <= host.clientWidth + 1, disabled:button('清理缓存').disabled})
    })().catch(error => window.finishFixture({error:error.message}))
  `, { virtualTimeBudget: 10000 })
  assert.deepEqual(result, {calls:['change_extension_directory','clear_storage_cache'], rows:5, fits:true, disabled:true})
})

test('空间文件右键独立于预览，列表和网格支持多选与批量操作', { skip: !chrome }, async () => {
  const css = (await Promise.all(['ui/styles.css', 'files/files.css'].map(path => readFile('frontend/src/shared/' + path, 'utf8')))).join('\n')
  const result = await runEditorFixture(`
    import React from 'react'
    import { createRoot } from 'react-dom/client'
    import { flushSync } from 'react-dom'
    import FileBrowser from './frontend/src/shared/files/FileBrowser'
    import { translate as t } from './frontend/src/shared/i18n'
    document.head.appendChild(document.createElement('style')).textContent = ${JSON.stringify(css)} + '*{animation:none!important}'
    const file = { id:'file', title:'a.bin', fileKind:'file', blocks:[{kind:'file', text:'a.bin', asset:'h'}], parentId:null, updatedAt:'2026-01-01' }
    const folder = { ...file, id:'dir', title:'B', fileKind:'folder', blocks:[] }
    const last = { ...file, id:'last', title:'z.bin' }
    let workspace = { pages:[file, folder, last], assets:{ h:{ name:'a.bin', size:1, type:'' } } }
    const root = createRoot(document.body.appendChild(document.createElement('div')))
    const calls = []
    const render = () => root.render(React.createElement(FileBrowser, {
      active:file, pages:workspace.pages, workspace, commit:async fn => { workspace = fn(workspace); render() },
      move:id => calls.push('move:' + id), trash:id => calls.push('trash:' + id), inform:msg => calls.push(msg)
    }))
    const find = selector => document.querySelector(selector)
    const menu = selector => flushSync(() => find(selector).dispatchEvent(new MouseEvent('contextmenu',
      { bubbles:true, cancelable:true, clientX:innerWidth-1, clientY:innerHeight-1 })))
    const option = label => [...document.querySelectorAll('.sf-menu button')].find(b => b.textContent === t(label))
    const choose = label => flushSync(() => option(label).click())
    try {
      flushSync(render)
      const columns = !!find('.sf-column #sf-file') && !!find('.sf-detail')
      flushSync(() => find('#sf-dir').click())
      const expanded = document.querySelectorAll('.sf-column').length === 2 && !find('.sf-detail')
      flushSync(() => find('#sf-file').click())
      menu('.sf-rows'); choose('画廊视图')
      const gallery = !!find('.sf-strip #sf-file') && !!find('.sf-gallery-info')
      const arrow = key => flushSync(() => find('.sf-rows').dispatchEvent(new KeyboardEvent('keydown', { key, bubbles:true, cancelable:true })))
      arrow('ArrowLeft')
      const folderPreview = !!find('.sf-detail .sf-folder') && find('#sf-dir').ariaSelected === 'true'
      arrow('ArrowRight')
      menu('#sf-dir')
      const box = find('.sf-menu').getBoundingClientRect()
      const fits = box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight
      choose('移动到…')
      menu('#sf-dir'); choose('收藏')
      menu('.sf-rows'); choose('网格视图')
      menu('.sf-grid #sf-file')
      const fileActions = ['预览','另存为','版本历史','重命名'].every(option)
      flushSync(() => document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{ key:'Escape', bubbles:true })))
      const dismissed = !find('.sf-menu') && document.activeElement.id === 'sf-file'
      const single = find('[aria-selected=true]').id
      const click = (id, keys) => flushSync(() => find('#sf-' + id).dispatchEvent(new MouseEvent('click', { bubbles:true, ...keys })))
      const selected = () => [...document.querySelectorAll('.sf-row[aria-selected=true]')].map(el => el.dataset.fileId)
      click('dir', { metaKey:true })
      menu('#sf-file')
      const batch = !option('重命名') && !option('预览')
      choose('移动到…')
      menu('#sf-dir'); choose('收藏')
      const favorites = workspace.pages.filter(p => p.favorite).map(p => p.id)
      menu('#sf-file'); choose('取消收藏')
      click('dir', { ctrlKey:true })
      const toggled = selected()
      menu('.sf-rows'); choose('列表视图')
      click('dir'); click('last', { shiftKey:true })
      const range = selected()
      click('file', { shiftKey:true })
      menu('#sf-dir'); choose('移入回收站')
      const pending = calls.length === 2 && find('dialog p').textContent.includes('2')
      flushSync(() => find('dialog .primary').click())
      window.finishFixture({ columns, expanded, gallery, folderPreview, fits, fileActions, dismissed, single, batch, favorites, toggled, range, pending, calls })
    } catch (e) { window.finishFixture({ error:String(e), calls }) }
  `)
  assert.deepEqual(result, { columns:true, expanded:true, gallery:true, folderPreview:true, fits:true, fileActions:true, dismissed:true, single:'sf-file', batch:true, favorites:['file','dir'],
    toggled:['file'], range:['dir','file','last'], pending:true, calls:['move:dir','move:dir,file','trash:dir,file'] })
})

test('同名同内容文件隔离编辑，离开前确认、保留草稿和快捷保存', { skip: !chrome }, async () => {
  const result = await runEditorFixture(`
    import React from 'react'
    import { createRoot } from 'react-dom/client'
    import { flushSync } from 'react-dom'
    import FileBrowser from './frontend/src/shared/files/FileBrowser'
    import { storeFile, readFile } from './frontend/src/shared/files/storage'
    import { insertFiles, changeFile } from './frontend/src/shared/files/catalog'
    import { createEmptyWorkspace } from './frontend/src/shared/data/model'
    import { translate as t } from './frontend/src/shared/i18n'
    async function run() {
      const original = await storeFile(new File(['original'], 'note.txt', { type:'text/plain' }))
      let workspace = insertFiles(createEmptyWorkspace(), null, [['A','note.txt'],['B','note.txt'],['C','other.txt']]
        .map(path => ({ path, id:original.id, ...original.asset })))
      const [a,b,c] = workspace.pages.filter(p => p.fileKind === 'file')
      for (const f of [a,b,c]) f.favorite = true
      const root = createRoot(document.body.appendChild(document.createElement('div')))
      const commit = async fn => { workspace = fn(workspace); render() }
      const render = () => root.render(React.createElement(FileBrowser, {
        active:{ id:'motion-files-root', parentId:null }, pages:workspace.pages, workspace, commit,
        inform:m => window.finishFixture({ problem:m })
      }))
      const get = s => document.querySelector(s)
      const click = s => flushSync(() => get(s).click())
      const wait = async test => {
        for (let i = 0; i < 150; i++) {
          if (test()) return
          await new Promise(r => setTimeout(r, 20))
        }
        throw Error(document.body.innerText.slice(-135))
      }
      const read = async f => {
        const id = workspace.pages.find(p => p.id === f.id).blocks[0].asset
        return new TextDecoder().decode(await readFile(id, workspace.assets[id], 1024))
      }
      const edit = () => [...document.querySelectorAll('.space-preview button')].find(el => el.textContent === t('编辑'))
      const write = async text => {
        await wait(edit)
        flushSync(() => edit().click())
        const field = get('textarea')
        flushSync(() => {
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,text)
          field.dispatchEvent(new Event('input', { bubbles:true }))
        })
      }
      flushSync(render)
      click('.sf-segments button:nth-child(2)')
      click('#sf-' + a.id)
      await write('draft for A')
      click('#sf-' + b.id)
      click('.sf-draft-actions .primary')
      await wait(() => !get('dialog') && edit())
      const out = { A:await read(a), B:await read(b) }
      await write('second draft')
      click('#sf-' + c.id)
      click('.sf-draft-actions button:nth-child(3)')
      await wait(() => !get('dialog') && edit())
      click('#sf-' + b.id)
      await wait(() => get('textarea'))
      const recovered = get('textarea').value
      flushSync(() => get('textarea').dispatchEvent(new KeyboardEvent('keydown', { bubbles:true, key:'s', metaKey:true })))
      await wait(() => !get('textarea'))
      await write('third draft')
      const remote = await storeFile(new File(['remote'], b.title))
      flushSync(() => commit(w => changeFile(w, w.pages.find(p => p.id === b.id), {}, remote)))
      click('.space-preview .primary')
      await wait(() => !get('textarea'))
      window.finishFixture({ ...out, recovered, original:await read(b), copy:await read(workspace.pages.at(-1)) })
    }
    run().catch(e => window.finishFixture({ error:String(e) }))
  `, { waitForResult: true })
  assert.deepEqual(result, { A:'draft for A', B:'original', recovered:'second draft', original:'remote', copy:'third draft' })
})

test('空间文件快捷键使用当前目录，输入框不触发文件操作', { skip: !chrome }, async () => {
  const result = await runEditorFixture(`
    import React from 'react'
    import { createRoot } from 'react-dom/client'
    import { flushSync } from 'react-dom'
    import FileBrowser from './frontend/src/shared/files/FileBrowser'
    import { insertFiles } from './frontend/src/shared/files/catalog'
    import { createEmptyWorkspace } from './frontend/src/shared/data/model'
    let workspace = insertFiles(createEmptyWorkspace(), null, ['A','B'].map(name => ({ path:[name], id:null, size:0 })))
    const [,a,b] = workspace.pages
    let active = { id:'motion-files-root', parentId:null }
    const root = createRoot(document.body.appendChild(document.createElement('div')))
    const commit = async fn => { workspace = fn(workspace); render() }
    const render = () => root.render(React.createElement(FileBrowser, {
      key:active.id, active, pages:workspace.pages, workspace, commit, inform:m => window.finishFixture({problem:m})
    }))
    const get = s => document.querySelector(s)
    const press = (key, keys = { metaKey:true }, selector = '.sf-rows') => flushSync(() =>
      get(selector).dispatchEvent(new KeyboardEvent('keydown', { key, ...keys, bubbles:true, cancelable:true })))
    try {
      flushSync(render)
      flushSync(() => get('#sf-' + a.id).click())
      press('Enter', {})
      const field = get('dialog input')
      press('d', { metaKey:true }, 'dialog input')
      const renamed = field.value === 'A' && workspace.pages.length === 3
      flushSync(() => get('dialog .soft-button').click())
      press('c')
      active = b
      flushSync(render)
      press('v', { ctrlKey:true })
      const pasted = workspace.pages.at(-1)
      flushSync(() => get('#sf-' + pasted.id).click())
      press('d')
      press('Backspace')
      window.finishFixture({ renamed, pasted:pasted.parentId === b.id, name:workspace.pages.at(-1).title, confirm:!!get('dialog p') })
    } catch (e) { window.finishFixture({ error:String(e) }) }
  `)
  assert.deepEqual(result, { renamed:true, pasted:true, name:'A (2)', confirm:true })
})

test('搜索预览、导出和同步管理使用同一空间数据，备份默认恢复到新空间', {
  skip: !chrome && '需要浏览器运行界面回归。',
}, async () => {
  const result = await runEditorFixture(`
    import {createRoot} from 'react-dom/client'
    import {flushSync} from 'react-dom'
    import {createElement as h} from 'react'
    import {WorkspaceSearch} from './frontend/src/shared/workspace/tools/WorkspaceSearch'
    import {Backups} from './frontend/src/shared/workspace/tools/Backups'
    import {ExportPanel} from './frontend/src/shared/workspace/tools/ExportPanel'
    import {renderHtml} from './frontend/src/shared/data/archive/html'
    import {SyncManager} from './frontend/src/shared/sync/SyncManager'
    import {createEmptyWorkspace} from './frontend/src/shared/data/model'
    ;(async()=>{
      const root=createRoot(document.body.appendChild(document.createElement('div')))
      const workspace=createEmptyWorkspace(), space={id:'s',name:'Fixture'}
      const page=workspace.pages[0]
      page.title='Notes'
      page.blocks=[{kind:'code',id:'block',text:'select 1',extra:'sql'}]
      const props={workspace,page,space,spaces:[space],close(){}}
      const render=(view,extra)=>flushSync(()=>root.render(h(view,{...props,...extra})))
      render(WorkspaceSearch,{initialScope:'space'})
      for(let n=0;n<100 && !document.querySelector('.search-preview h3');n++) await new Promise(r=>setTimeout(r,10))
      const preview=document.querySelector('.search-preview')?.textContent.includes('select 1')
      render(ExportPanel,{format:'md'})
      const options=[document.querySelectorAll('dialog input').length]
      flushSync(()=>document.querySelector('#export-children').click())
      options.push(document.querySelectorAll('dialog input').length)
      const html=renderHtml('# Notes\\n\\n![local](images/photo.png)\\n\\n![remote](https://example.invalid/image)\\n\\n<script>bad()</script>','Notes')
      const cloud={config:{provider:'cos',bucket:'bucket'},activity:{history:[],baseline:{},conflicts:[]},changeLocalSpaces:fn=>fn()}
      render(SyncManager,{cloud,active:page.id})
      const status=document.querySelector('.manage-list')?.textContent.includes('Notes')
      const calls=[]
      window.__TAURI_INTERNALS__={invoke:async(cmd,{action})=>{
        calls.push(action)
        if(action==='open') return workspace
        if(action==='list') return {directory:'mock',rows:[{id:'v',name:'Fixture',space:'s',created:1}],size:1}
      }}
      let restored
      render(Backups,{cloud,visible:true,dataDirectory:'test',catalog:{activeId:'s',spaces:[space]},restoreSpace:(_,w)=>restored=w})
      // 按钮与恢复回调由异步读取触发，不能假设浏览器在固定毫秒内已经提交界面。
      const wait=async ready=>{
        for(let i=0;i<150&&!ready();i++) await new Promise(r=>setTimeout(r,20))
        if(!ready()) throw Error('等待备份操作超时')
      }
      await wait(()=>document.querySelector('.manage-list button'))
      document.querySelector('.manage-list button').click()
      await wait(()=>!document.querySelector('.manage-list') && document.querySelector('dialog .manage-actions .primary:not(:disabled)'))
      document.querySelector('dialog .manage-actions .primary:not(:disabled)').click()
      await wait(()=>restored)
      finishFixture({preview,options,status,html:html.includes('images/photo.png')&&!html.includes('example.invalid')&&!html.includes('bad()'),
        calls,restored:!!restored&&restored.homeId!==workspace.homeId})
    })().catch(e=>finishFixture({error:String(e)}))
  `,{waitForResult:true})
  assert.deepEqual(result,{preview:true,options:[3,4],status:true,html:true,calls:['list','open','restore'],restored:true})
})

test('扩展仅在各自的云同步标签展示同步操作，切换标签不触发同步', { skip: !chrome }, async () => {
  const result = await runEditorFixture(`
    Object.defineProperty(navigator,'platform',{value:'MacIntel'})
    window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'}},transformCallback:()=>1,
      invoke:async cmd=>cmd==='clipboard_history'?{items:[],total:0,matched:0}:1}
    const {createRoot}=require('react-dom/client')
    const {flushSync}=require('react-dom')
    const {createElement:h}=require('react')
    require('./frontend/src/shared/i18n/locale').setLocale('zh-CN')
    const {ExtensionsPanel}=require('./frontend/src/shared/extensions/Extensions')
    const {defaults}=require('./frontend/src/shared/extensions/preferences')
    const requests=[]
    const cloud={extensions:{prefs:{enabled:false},reports:{}},run:id=>requests.push(id)}
    const root=createRoot(document.body.appendChild(document.createElement('div')))
    const render=()=>flushSync(()=>root.render(h(ExtensionsPanel,{preferences:defaults(),cloud,close(){},openSync(){}})))
    const find=q=>document.querySelector(q)
    const click=el=>flushSync(()=>el.click())
    const sync=()=>click(find('[role=tab]:last-child'))
    const control=()=>find('.extension-sync [role=switch]')
    render()
    const initial=!control() && find('[role=tab]:last-child').textContent==='云同步'
    sync()
    const disconnected=control().disabled && find('.extension-sync').textContent.includes('未配置云同步')
    cloud.config={provider:'cos',bucket:'test'}
    cloud.extensions={prefs:{enabled:true,calendar:true,clipboard:true},locked:true,reports:{}}
    render()
    const calendar=control().ariaLabel
    click([...document.querySelectorAll('.extension-sync button')].find(b=>b.textContent==='立即同步'))
    click(find('.extension-list-item:last-child'))
    const history=!control() && find('[role=tab]:last-child').textContent==='云同步'
    sync()
    const clipboard=control().ariaLabel
    const password=!!find('.extension-pass input')
    click(find('[role=tab]:first-child'))
    finishFixture({initial,disconnected,calendar,history,clipboard,password,cleared:!find('.extension-pass'),requests})
  `, { nativePlatform: 'macos', virtualTimeBudget: 3000 })
  assert.deepEqual(result, { initial:true, disconnected:true, calendar:'日历偏好', history:true,
    clipboard:'剪贴板收藏', password:true, cleared:true, requests:['calendar'] })
})

test('Mac 扩展同步默认全关，未解锁不访问收藏，更换目标恢复默认', {
  skip: !chrome && '需要浏览器运行扩展面板检查。',
}, async () => {
  const result = await runEditorFixture(`
    Object.defineProperty(navigator,'platform',{value:'MacIntel'})
    const {createRoot}=require('react-dom/client')
    const {flushSync}=require('react-dom')
    const {createElement:h}=require('react')
    const {ExtensionControls}=require('./frontend/src/shared/extensions/sync/ExtensionControls')
    const {useExtensionSync}=require('./frontend/src/shared/extensions/sync/useExtensionSync')
    let extensions, requests=0
    window.__TAURI_INTERNALS__={invoke:async()=>{requests++;throw Error('unexpected')}}
    function Panel({config}){
      extensions=useExtensionSync(config)
      return h(ExtensionControls,{cloud:{config,extensions},details:true})
    }
    ;(async()=>{
      const root=createRoot(document.body.appendChild(document.createElement('div')))
      const render=bucket=>flushSync(()=>root.render(h(Panel,{config:{provider:'cos',bucket}})))
      const states=()=>Array.from(document.querySelectorAll('[role=switch]'),e=>e.checked)
      render('first')
      const initial=states()
      const run=()=>extensions.run(new AbortController().signal)
      await run()
      const click=n=>flushSync(()=>document.querySelectorAll('[role=switch]')[n].click())
      click(0);click(2)
      const selected=states(),locked=extensions.locked
      await run()
      render('second')
      const changed=states()
      render('first')
      finishFixture({initial,selected,locked,requests,changed,restored:states()})
    })().catch(e=>finishFixture({error:String(e)}))
  `, {nativePlatform:'macos', virtualTimeBudget:3000})
  const off=[false,false,false], on=[true,false,true]
  assert.deepEqual(result,{initial:off,selected:on,locked:true,requests:0,changed:off,restored:on})
})

test('Mac 扩展同步通过实际适配器写入独立目录，口令错误重新锁定且不改写云端', {
  skip: !chrome && '需要浏览器运行扩展同步检查。',
}, async () => {
  const result = await runEditorFixture(`
    Object.defineProperty(navigator,'platform',{value:'MacIntel'})
    const {createRoot}=require('react-dom/client')
    const {flushSync}=require('react-dom')
    const {createElement:h}=require('react')
    const {useExtensionSync}=require('./frontend/src/shared/extensions/sync/useExtensionSync')
    const config={provider:'cos',bucket:'fixture',prefix:'test',region:'test'}
    let ext, writes=0
    const objects=new Map()
    const bytes=v=>new TextEncoder().encode(JSON.stringify(v)).buffer
    window.__TAURI_INTERNALS__={invoke:async(cmd,args,opts)=>{
      if(cmd==='extension_settings')return {enabled:true,showLunar:true,days:180,boards:['sample-group'],shortcut:'local-only'}
      if(cmd==='clipboard_favorites')return bytes({device:'a'.repeat(32),items:[]})
      if(cmd==='storage_sync_list')return {items:[...objects.keys()].filter(k=>k.startsWith(args.space+'/devices/')),next:null}
      if(cmd==='storage_sync_get')return objects.get(args.key).buffer
      if(cmd==='storage_sync_put'){
        objects.set(decodeURIComponent(opts.headers['x-motion-key']),args);writes++;return
      }
      throw Error(cmd)
    }}
    const root=createRoot(document.body.appendChild(document.createElement('div')))
    function Panel(){ext=useExtensionSync(config);return null}
    const render=()=>flushSync(()=>root.render(h(Panel)))
    ;(async()=>{
      render()
      for(const k of ['enabled','calendar','clipboard'])flushSync(()=>ext.change(k,true))
      const run=async(id,pw)=>{await ext.run(new AbortController().signal,id,pw);await new Promise(r=>setTimeout(r,40));render()}
      await run('calendar')
      await run('clipboard','example')
      const ok=!ext.locked&&!ext.failed&&ext.reports.calendar?.count===10&&ext.reports.clipboard?.count===0
      const before=writes
      flushSync(()=>ext.lock())
      await run('clipboard','incorrect')
      const blocked=ext.failed&&ext.locked&&before===writes
      await run('clipboard','example')
      const text=[...objects.values()].map(v=>new TextDecoder().decode(v)).join('')
      finishFixture({ok,blocked,retried:!ext.failed&&!ext.locked,writes,safe:!['enabled','local-only','sample-group'].some(s=>text.includes(s))})
    })().catch(e=>finishFixture({error:String(e)}))
  `, { nativePlatform: 'macos', waitForResult: true })
  assert.deepEqual(result,{ok:true,blocked:true,retried:true,writes:4,safe:true})
})

test('页面图标弹窗可连续切换封面并继续选图标，空间图标不显示封面', { skip: !chrome }, async () => {
  const result = await runEditorFixture(`
    import React from 'react'
    import { createRoot } from 'react-dom/client'
    import { flushSync } from 'react-dom'
    import { IconPicker } from './frontend/src/shared/ui/IconPicker'
    const root = createRoot(document.body.appendChild(document.createElement('div')))
    let visible = false
    let uploaded = ''
    const render = page => flushSync(() => root.render(React.createElement(IconPicker, {
      title:'Motion', close:()=>{}, choose:()=>{},
      cover:page ? { preview:visible && React.createElement('div', {className:'cover-art'}),
        toggle:async () => { visible = !visible }, upload:async file => { uploaded = file.name; visible = true } } : undefined
    })))
    ;(async () => {
      render(false)
      const space = !document.querySelector('.page-cover-actions')
      render(true)
      const toggle = async () => {
        document.querySelector('.page-cover-actions button:last-child').click()
        await new Promise(resolve => setTimeout(resolve, 30))
        render(true)
        return !!document.querySelector('.cover-art')
      }
      const added = await toggle()
      const removed = !await toggle()
      const input = document.querySelector('.page-cover-actions input')
      const png = await new Promise(resolve => document.createElement('canvas').toBlob(resolve))
      const transfer = new DataTransfer()
      transfer.items.add(new File([png], 'test.png', { type:'image/png' }))
      input.files = transfer.files
      input.dispatchEvent(new Event('change', { bubbles:true }))
      for (let i = 0; i < 50 && !uploaded; i++) await new Promise(resolve => setTimeout(resolve, 20))
      render(true)
      window.finishFixture({space, added, removed, uploaded, preview:!!document.querySelector('.cover-art'), open:!!document.querySelector('dialog[open] .icon-grid button:enabled')})
    })().catch(e => window.finishFixture({error:String(e)}))
  `, { waitForResult: true })
  assert.deepEqual(result, { space:true, added:true, removed:true, uploaded:'test.png', preview:true, open:true })
})

test('剪贴板卡片慢查询先显示加载页，失败时显示错误，每次打开只显示一次', { skip: !chrome }, async () => {
  const result = await runEditorFixture(`
    import React from 'react'
    import { createRoot } from 'react-dom/client'
    import { flushSync } from 'react-dom'
    import { ClipboardCards } from './frontend/src/shared/extensions/clipboard/Cards'
    import { translate as t } from './frontend/src/shared/i18n'
    const root = createRoot(document.body.appendChild(document.createElement('div')))
    const paints = []
    let requests = 0
    let failFirst
    window.__TAURI_INTERNALS__ = {invoke: async cmd => {
      if (cmd !== 'clipboard_history') return {}
      if (++requests === 1) return new Promise((_, reject) => { failFirst = reject })
      throw new Error('读取失败')
    }}
    const open = key => flushSync(() => root.render(React.createElement(ClipboardCards, {
      key, onFirstPaint:() => paints.push(document.querySelector('.clip-empty')?.textContent)
    })))
    const wait = async ready => {
      for (let i = 0; i < 150; i++) {
        if (ready()) return
        await new Promise(resolve => setTimeout(resolve, 20))
      }
      throw new Error('等待卡片首帧超时')
    }
    ;(async () => {
      open(1)
      await wait(() => failFirst && paints.length)
      failFirst()
      await wait(() => document.querySelector('.clip-empty')?.textContent === t('无法读取剪贴板历史'))
      open(2)
      await wait(() => paints.length === 2)
      window.finishFixture({ first:paints[0] === t('正在加载…'), second:paints[1] === t('无法读取剪贴板历史'), count:paints.length })
    })().catch(e => window.finishFixture({error:e.message}))
  `, { virtualTimeBudget: 5000 })
  assert.deepEqual(result, {first:true, second:true, count:2})
})

test('文件双击放大预览，双击目录在当前标签进入，四种视图工具栏保持对齐', { skip: !chrome }, async () => {
  const css = (await Promise.all(['ui/styles.css', 'files/files.css'].map(path => readFile('frontend/src/shared/' + path, 'utf8')))).join('\n')
  const result = await runEditorFixture(`
    import React from 'react'
    import { createRoot } from 'react-dom/client'
    import { flushSync } from 'react-dom'
    import FileBrowser from './frontend/src/shared/files/FileBrowser'
    import { ancestry } from './frontend/src/shared/data/model'
    import { translate as t } from './frontend/src/shared/i18n'
    document.head.appendChild(document.createElement('style')).textContent = ${JSON.stringify(css)} + '*{animation:none!important}'
    document.body.style.height = '100vh'
    const root = createRoot(document.body.appendChild(document.createElement('div')))
    const folder = { id:'dir', title:'归档', fileKind:'folder', blocks:[], parentId:null, updatedAt:'2026-01-01' }
    const file = { ...folder, id:'file', title:'a.bin', fileKind:'file', blocks:[{kind:'file', asset:'h'}], parentId:'dir' }
    const pages = [folder,file]
    let active = {id:'motion-files-root',parentId:null}
    const visits = []
    const render = () => root.render(React.createElement(FileBrowser, {
      key:active.id, active, pages, commit:async () => {}, workspace:{pages,assets:{h:{name:'a.bin',size:1,type:''}}},
      navigate:(id, options) => { visits.push([id,!!options?.newTab]); active=pages.find(p=>p.id===id); render() }
    }))
    const find = selector => document.querySelector(selector)
    const double = selector => flushSync(() => find(selector).dispatchEvent(new MouseEvent('dblclick',{bubbles:true})))
    try {
      flushSync(render)
      flushSync(() => find('#sf-dir').click())
      double('#sf-dir')
      const entered = !find('#sf-dir') && !!find('.sf-column #sf-file') && ancestry(active.id,pages).at(-1)?.title === '归档'
      flushSync(() => find('#sf-file').click())
      const boxes = ['列表视图','网格视图','画廊视图','分栏视图'].map(label => {
        const button = find('.sf-list > .sf-actions button[title="'+t(label)+'"]')
        flushSync(() => button.click())
        const box = button.getBoundingClientRect()
        return [box.y, box.height, button.parentElement.offsetHeight].join(',')
      })
      double('#sf-file')
      const modal = find('dialog.sf-modal[open]')
      const width = modal?.getBoundingClientRect().width
      window.finishFixture({visits, entered, aligned:new Set(boxes).size===1, wide:width >= Math.min(innerWidth*.9,1280) && width <= innerWidth})
    } catch (e) { window.finishFixture({error:String(e),visits}) }
  `)
  assert.deepEqual(result, { visits:[['dir',false]], entered:true, aligned:true, wide:true })
})

test('Web 端口紧邻开关，修改后立即开启使用新端口，停止后恢复编辑', { skip: !chrome }, async () => {
  const result = await runEditorFixture(`
    import { createRoot } from 'react-dom/client'
    import { createElement } from 'react'
    import { WebAccess } from './frontend/src/platform/desktop/WebAccess'
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
    let config = { enabled: false, port: 9527, lan: false }
    window.__TAURI_INTERNALS__ = { invoke: async (_, args) => {
      if (args.action === 'configure') { await wait(10); config = args.config }
      return { config, local: 'http://127.0.0.1:' + config.port, devices: [] }
    }}
    createRoot(document.body.appendChild(document.createElement('div'))).render(createElement(WebAccess))
    ;(async () => {
      const port = () => document.querySelector('#web-port')
      for (let i = 0; i < 100 && !port(); i++) await wait(10)
      const toggle = port().parentElement.querySelector('[role="switch"]')
      port().focus()
      port().value = '19080'
      port().blur()
      toggle.click()
      for (let i = 0; i < 100 && !toggle.checked; i++) await wait(10)
      const running = [config.port, config.enabled, port().disabled]
      toggle.click()
      for (let i = 0; i < 100 && port().disabled; i++) await wait(10)
      window.finishFixture([...running, config.enabled, port().disabled])
    })().catch(error => window.finishFixture(String(error)))
  `, { waitForResult: true })
  assert.deepEqual(result, [19080, true, true, false, false])
})

test('存储和备份在通用下方独立展示，打开时才统计目录，帮助只保留独立入口', { skip: !chrome }, async () => {
  const css = await readFile('frontend/src/shared/ui/styles.css', 'utf8')
  const result = await runEditorFixture(`
    document.head.appendChild(document.createElement('style')).textContent = ${JSON.stringify(css)}
    import React from 'react'
    import { createRoot } from 'react-dom/client'
    Object.defineProperty(navigator, 'platform', {value:'MacIntel'})
    const { SettingsPanel } = require('./frontend/src/shared/workspace/tools/Settings')
    import { setLocale } from './frontend/src/shared/i18n/locale'
    setLocale('zh-CN')
    let scans = 0, backups = 0, launch = true
    window.__TAURI_INTERNALS__ = { invoke: async (command, args) => {
      if (command === 'login_item') {
        launch = args?.enabled ?? launch
        return launch ? 'enabled' : 'disabled'
      }
      if (command === 'web_service') return {config:{enabled:false,port:9527,lan:false}}
      if (command === 'storage_usage') {
        scans++
        return {documents:1,assets:2,cache:3,clipboard:4,extensions:5,extensionDirectory:'/local/extensions'}
      }
    }}
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    const render = section => root.render(React.createElement(SettingsPanel, {
      section, select:render, storage:{dataDirectory:'/local/data'}, display:{theme:'system'}, cloud:{}, showBackups:()=>{ backups++ }
    }))
    const labels = () => [...host.querySelectorAll('.settings-content h3, .settings-row-label')].map(el => el.textContent)
    render('general')
    ;(async () => {
      const wait = async ready => {
        for (let i=0; i<100 && !ready(); i++) await new Promise(resolve=>setTimeout(resolve, 10))
        if (!ready()) throw Error(String(ready) + " " + host.textContent)
      }
      const login = () => host.querySelector('[role="switch"][aria-label="开机自动启动"]')
      await wait(() => login()?.checked && !login().disabled)
      const order = labels().slice(0,2)
      login().click()
      await wait(() => !launch && !login().checked && !login().disabled)
      launch = true
      window.dispatchEvent(new Event('focus'))
      await wait(() => login().checked)
      const buttons = [...host.querySelectorAll('.settings-nav button')]
      const before = [scans, labels().includes('使用帮助'), labels().includes('数据目录')]
      buttons[1].click()
      await wait(() => labels().includes('可清理缓存'))
      const nav = buttons.map(el=>el.textContent)
      const rows = labels()
      const tip = () => host.querySelector('[role="tooltip"]')
      const hint = host.querySelector('.setting-hint button')
      const path = host.querySelector('.settings-value')
      const compact = !tip() && path.textContent === '/local/data' && !host.textContent.includes('默认资料库')
      hint.dispatchEvent(new PointerEvent('pointerover', { bubbles:true, pointerType:'mouse' }))
      await wait(() => tip()?.textContent.includes('默认资料库'))
      const bounds = tip().getBoundingClientRect()
      const visible = bounds.width > 0 && tip().contains(document.elementFromPoint(bounds.x + 16, bounds.y + 14))
      hint.dispatchEvent(new PointerEvent('pointerout', { bubbles:true, pointerType:'mouse' }))
      await wait(() => !tip())
      hint.click()
      await wait(tip)
      hint.dispatchEvent(new KeyboardEvent('keydown', { key:'Escape', bubbles:true, cancelable:true }))
      await wait(() => !tip())
      const hints = [compact, visible, !host.querySelector('dialog').hasAttribute('data-closing')]
      ;[...host.querySelectorAll('button')].find(el=>el.textContent === '管理备份').click()
      setLocale('en')
      await wait(() => buttons[1].textContent === 'Storage & backups')
      window.finishFixture({nav, order, before, scans, rows, backups, hints, title:host.querySelector('#settings-page-title').textContent})
    })().catch(error => window.finishFixture({error:String(error)}))
  `, { nativePlatform:'macos', waitForResult:true })
  assert.deepEqual(result, {
    nav:['通用','存储和备份','云同步','通知','帮助','关于 Motion'], order:['开机自动启动','主题'], before:[0,false,false], scans:1, backups:1, hints:[true,true,true], title:'Storage & backups',
    rows:['存储空间','数据目录','扩展数据目录','可清理缓存','本地备份'],
  })
})

test('同步管理应用选定版本，本地备份失败后重试显示校验与下次时间', {
  skip: !chrome && '需要浏览器运行界面回归。',
}, async () => {
  const result = await runEditorFixture(`
    import {createRoot} from 'react-dom/client'
    import {flushSync} from 'react-dom'
    import {createElement as h} from 'react'
    import {Backups} from './frontend/src/shared/workspace/tools/Backups'
    import {SyncManager} from './frontend/src/shared/sync/SyncManager'
    import {createEmptyWorkspace} from './frontend/src/shared/data/model'
    ;(async()=>{
      const root=createRoot(document.body.appendChild(document.createElement('div')))
      const workspace=createEmptyWorkspace(), space={id:'s',name:'Fixture'}
      const el=s=>document.querySelector(s)
      const wait=async ready=>{
        for(let i=0;i<150&&!ready();i++) await new Promise(r=>setTimeout(r,20))
        if(!ready()) throw Error('等待界面超时 '+document.body.innerText.slice(-240))
      }
      const conflict={id:'a',identity:'s',name:'Fixture',decision:'v',local:true,
        choices:['one','two'].map(text=>({title:'A',text,date:'2026-01-01'})),
        differences:[{position:1,left:'one',right:'two'}],total:1}
      let picked, attempts=0
      const cloud={config:{provider:'cos',bucket:'bucket'},activity:{history:[],baseline:{},conflicts:[conflict]},
        result:{errors:[],conflicts:['test']},changeLocalSpaces:fn=>fn(),
        run:(mode,_,choices)=>{if(mode==='resolve') picked=choices.get('v')}}
      const render=(view,extra)=>flushSync(()=>root.render(h(view,{workspace,space,spaces:[space],cloud,close(){},...extra})))
      render(SyncManager,{active:workspace.homeId})
      el('dialog details').open=true
      const select=el('.conflict-pick select')
      const compared=select.value==='-1' && [...document.querySelectorAll('.conflict-diff span')].map(s=>s.textContent)
      select.value='1'
      flushSync(()=>select.dispatchEvent(new Event('change',{bubbles:true})))
      ;[...document.querySelectorAll('dialog button.primary')].at(-1).click()
      window.__TAURI_INTERNALS__={invoke:async(cmd,{action,args})=>{
        if(action==='list') return {directory:'mock',rows:[],size:0}
        if(action==='save'){
          if(!attempts++) throw Error('offline')
          return {directory:'mock',rows:[{id:'v',name:'Fixture',created:args.created,space:args.space}],size:1}
        }
      }}
      render(Backups,{visible:true,dataDirectory:'test',catalog:{activeId:'s',spaces:[space]},
        getSession:async()=>({flush:async()=>{},snapshot:()=>({workspace})})})
      await wait(()=>el('.backup-health'))
      el('.manage-actions .primary').click()
      await wait(()=>el('.backup-health .form-error'))
      el('.manage-actions .primary').click()
      await wait(()=>attempts===2 && !el('.backup-health .form-error') && el('.manage-list button'))
      finishFixture({compared,picked,attempts,times:el('.backup-health').childElementCount})
    })().catch(e=>finishFixture({error:String(e)}))
  `,{waitForResult:true})
  assert.deepEqual(result,{compared:['one','two'],picked:1,attempts:2,times:2})
})

test('新建页面可留空、切换或取消模板，子页面独立生成，表格不沿用模板', {
  skip: !chrome && '需要浏览器运行新建页面检查。',
}, async () => {
  const result = await runEditorFixture(`
    import {createRoot} from 'react-dom/client'
    import {flushSync} from 'react-dom'
    import {createElement as h} from 'react'
    import {setLocale} from './frontend/src/shared/i18n'
    import {CreatePanel} from './frontend/src/shared/workspace/pages/CreatePanel'
    setLocale('zh-CN')
    const root=createRoot(document.body.appendChild(document.createElement('div')))
    let page
    const show=parentId=>flushSync(()=>root.render(h(CreatePanel,{key:parentId,parentId,close(){},create:p=>page=p})))
    const submit=()=>{document.querySelector('form').requestSubmit();return page}
    const templates=()=>document.querySelectorAll('.document-templates button')
    const pick=i=>flushSync(()=>templates()[i].click())
    const type=i=>flushSync(()=>document.querySelectorAll('.template-choices button')[i].click())
    show(null)
    const blank=submit()
    const all=Array.from(templates(),(_,i)=>{pick(i);return submit()})
    pick(5)
    const cancelled=submit()
    show('parent')
    const name=document.querySelector('input')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(name,'  项目组例会  ')
    flushSync(()=>name.dispatchEvent(new Event('input',{bubbles:true})))
    pick(0)
    const child=submit()
    const again=submit()
    type(1)
    const hidden=!templates().length, sheet=submit()
    type(2)
    const database=submit()
    type(0)
    const reset=submit()
    flushSync(()=>setLocale('en'))
    pick(0)
    const translated=submit()
    finishFixture({
      blank:[blank.parentId,blank.title,blank.blocks.length,blank.blocks[0].kind,cancelled.title,cancelled.blocks.length],
      templates:all.map(p=>p.title), headings:all.every(p=>p.blocks[0].kind==='h2'),
      child:[child.parentId,child.title,child.blocks.at(-1).kind,child.id!==again.id,
        child.blocks.every((b,i)=>b.id!==again.blocks[i].id)],
      switched:[hidden,sheet.sheet,!!database.database,reset.title,reset.blocks.length],
      translated:[translated.title,translated.blocks[0].text]
    })
  `)
  assert.deepEqual(result,{
    blank:[null,'',1,'text','',1], templates:['会议纪要','工作周报','项目计划','技术方案','故障复盘','阅读笔记'],
    headings:true,child:['parent','项目组例会','todo',true,true],switched:[true,true,true,'项目组例会',1],
    translated:['项目组例会','Attendees']
  })
})

test('跨渠道资料库选择允许取消授权、重试和保留当前库', { skip: !chrome }, async () => {
  const result = await runEditorFixture(`
    import React from 'react'
    import {createRoot} from 'react-dom/client'
    import {flushSync} from 'react-dom'
    import {LibraryChoice} from './frontend/src/platform/desktop/LibraryChoice'
    import {setLocale} from './frontend/src/shared/i18n'
    setLocale('zh-CN')
    const directory = '/documents/Motion'
    const calls = [], choices = []
    window.__TAURI_INTERNALS__ = { invoke: async (command, args) => {
      calls.push([command, args.options.defaultPath, args.options.directory])
      return calls.length === 1 ? null : directory
    }}
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    const render = authorize => flushSync(() => root.render(React.createElement(LibraryChoice,
      {candidate:{directory,current:'/current',authorize}, busy:false, error:'', decide:c=>choices.push(c)})))
    render(true)
    ;(async () => {
      const click = async selector => {
        const button = host.querySelector(selector)
        button.click()
        await new Promise(resolve=>setTimeout(resolve,30))
        if (button.disabled) throw Error('选择后按钮不可用')
      }
      await click('.primary')
      const cancelled = choices.length === 0 && host.textContent.includes('/current')
      await click('.primary')
      await click('.soft-button')
      render(false)
      await click('.primary')
      window.finishFixture({cancelled, calls, choices})
    })().catch(error=>window.finishFixture({error:String(error)}))
  `, { nativePlatform:'macos', waitForResult:true })
  const expected = '/documents/Motion'
  const open = { action:'open', expected, selected:expected }
  assert.deepEqual(result, {
    cancelled:true, calls:Array(2).fill(['plugin:dialog|open',expected,true]),
    choices:[open, {action:'separate',expected}, open],
  })
})

test('剪贴板十万条虚拟滚动、跨页选择、右键菜单和粘贴顺序', {skip: !chrome}, async () => {
  const css = await readFile('frontend/src/shared/extensions/clipboard/clipboard.css','utf8')
  const result = await runEditorFixture(`
    import React from 'react'
    import { createRoot } from 'react-dom/client'
    import { flushSync } from 'react-dom'
    import { ClipboardCards } from './frontend/src/shared/extensions/clipboard/Cards'
    document.head.appendChild(document.createElement('style')).textContent=${JSON.stringify(css)}
    const calls=[], edits=[], pages=[]
    window.__TAURI_INTERNALS__={invoke:async(cmd,args)=>{
      if(cmd==='extension_settings')return {enabled:true,direct:true}
      if(cmd==='clipboard_access')return true
      if(cmd==='clipboard_edit'){edits.push(args.edit);return [123,2]}
      if(cmd==='clipboard_action'){
        calls.push(args.action)
        return {done:0,pending:(args.action.ids??[]).map(id=>[id,'item '+id])}
      }
      if(cmd==='clipboard_history'){
        const page=args.filter.page??0
        pages.push(page)
        const items=Array.from({length:48},(_,i)=>({id:page*48+i+1,summary:'item '+(page*48+i+1),kind:'text',groups:[],source:'test',stamp:0}))
        return {matched:100000,page,limit:48,items,icons:{},snapshot:1}
      }
    }}
    const find=s=>document.querySelector(s)
    const cards=()=>Array.from(document.querySelectorAll('.clip-card'))
    const card=n=>cards().find(c=>c.querySelector('pre')?.textContent==='item '+n)
    const wait=async(fn,label)=>{
      for(let i=0;i<100&&!fn();i++) await new Promise(r=>setTimeout(r,20))
      if(!fn())throw Error(label)
    }
    const click=(n,opts={},type='click')=>flushSync(()=>card(n).dispatchEvent(new MouseEvent(type,{bubbles:true,...opts})))
    const key=(key,opts={})=>flushSync(()=>find('.clip-tray').dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,...opts})))
    ;(async()=>{
      const root=createRoot(document.body.appendChild(document.createElement('div')))
      flushSync(()=>root.render(React.createElement(ClipboardCards)))
      await wait(()=>card(2),'start')
      const step=card(2).offsetLeft-card(1).offsetLeft
      const scroll=n=>{find('.clip-track').scrollLeft=n*step;find('.clip-track').dispatchEvent(new Event('scroll'))}
      scroll(46)
      await wait(()=>card(49),'boundary')
      click(49)
      click(47,{shiftKey:true})
      await wait(()=>find('.clip-card b')&&document.querySelectorAll('.clip-card b').length===3,'shift')
      key('c',{metaKey:true})
      const order=calls.at(-1).ids
      key('Enter')
      flushSync(()=>find('.clip-merge > div button:nth-child(3)').click())
      flushSync(()=>find('.clip-merge footer button:first-child').click())
      const merged=calls.at(-1).separator
      key('Escape')
      flushSync(()=>find('.clip-bottom > button').click())
      await wait(()=>find('.clip-queue'),'stack')
      flushSync(()=>find('.clip-queue > div button').click())
      await wait(()=>find('.clip-queue li')?.textContent.includes('item 47'),'reverse')
      const reversed=calls.at(-1).ids
      key('Escape')
      click(48,{metaKey:true})
      click(47,{},'contextmenu')
      const menu=!!find('.clip-actions') && !edits.length
      flushSync(()=>find('.clip-actions button:last-child').click())
      await wait(()=>find('[role=status] button'),'undo')
      flushSync(()=>find('[role=status] button').click())
      await wait(()=>edits.length===2,'restore')
      scroll(74500)
      await wait(()=>card(74501),'jump')
      click(74501)
      key('Enter',{shiftKey:true})
      const last=calls.at(-1)
      window.finishFixture({order,merged,reversed,menu,deleted:edits[0].ids,undo:edits[1].token,limited:cards().length<30&&pages.length<20,plain:last.plain,id:last.ids[0]})
    })().catch(e=>window.finishFixture({error:e.message,pages}))
  `, {waitForResult:true})
  assert.deepEqual(result,{order:[49,48,47],merged:', ',reversed:[47,48,49],menu:true,deleted:[49,47],undo:123,limited:true,plain:true,id:74501})
})

test('直接粘贴区分设置意愿和辅助功能授权，返回时静默刷新', {skip: !chrome}, async () => {
  const result = await runEditorFixture(`
    let allowed = false
    const prompts = []
    window.__TAURI_INTERNALS__ = {metadata:{currentWindow:{label:'main'}},transformCallback:()=>1,
      invoke:async (cmd, args)=>{
        if(cmd==='clipboard_access'){prompts.push(args.request);return allowed}
        if(cmd==='clipboard_paste_running')return !allowed
        if(cmd==='clipboard_history')return {items:[],total:0,matched:0}
        return 1
      }}
    const {createRoot}=require('react-dom/client')
    const {flushSync}=require('react-dom')
    const {createElement:h}=require('react')
    require('./frontend/src/shared/i18n/locale').setLocale('zh-CN')
    const {ClipboardManager}=require('./frontend/src/shared/extensions/clipboard/Manager')
    const {readClipboardConfig}=require('./frontend/src/shared/extensions/clipboard/history')
    const root=createRoot(document.body.appendChild(document.createElement('div')))
    flushSync(()=>root.render(h(ClipboardManager,{enabled:true,config:readClipboardConfig({direct:true}),save:async()=>{}})))
    flushSync(()=>Array.from(document.querySelectorAll('[role=tab]')).find(tab=>tab.textContent==='设置').click())
    const status=()=>document.querySelector('.clip-settings [role=status]').textContent
    const wait=async word=>{for(let i=0;i<50&&!status().includes(word);i++)await new Promise(r=>setTimeout(r,10));return status().includes(word)}
    ;(async()=>{
      const copy=await wait('当前仅复制')
      const warns=()=>document.querySelector('.clip-settings').textContent.includes('Paste 正在运行')
      const conflict=warns()
      allowed=true
      window.dispatchEvent(new Event('focus'))
      const paste=await wait('已获辅助功能权限')
      finishFixture({copy,paste,prompts,conflict,cleared:!warns()})
    })().catch(e=>finishFixture({error:e.message}))
  `,{nativePlatform:'macos',waitForResult:true})
  assert.deepEqual(result,{copy:true,paste:true,prompts:[false,false],conflict:true,cleared:true})
})

test('剪贴板历史两处启用入口均可跳过授权，已授权或保存失败时不打扰', {skip: !chrome}, async () => {
  const result = await runEditorFixture(`
    Object.defineProperty(navigator,'platform',{value:'MacIntel'})
    let allowed=false, fail=true
    const requests=[]
    window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'}},transformCallback:()=>1,
      invoke:async(cmd,args)=>{
        if(cmd==='clipboard_configure' && fail)throw 'shortcut'
        if(cmd==='clipboard_access'){requests.push(args.request);return allowed}
        if(cmd==='clipboard_history')return {items:[],total:0,matched:0}
        return 1
      }}
    const {createRoot}=require('react-dom/client')
    const {flushSync}=require('react-dom')
    const {createElement:h,useState}=require('react')
    require('./frontend/src/shared/i18n/locale').setLocale('zh-CN')
    const {ExtensionsPanel}=require('./frontend/src/shared/extensions/Extensions')
    const {defaults}=require('./frontend/src/shared/extensions/preferences')
    function Panel(){
      const [preferences,change]=useState(defaults)
      return h(ExtensionsPanel,{initial:'clipboard',preferences,change,close(){}})
    }
    const root=createRoot(document.body.appendChild(document.createElement('div')))
    flushSync(()=>root.render(h(Panel)))
    const find=q=>document.querySelector(q)
    const toggle=()=>find('.extension-switch input')
    const guide=()=>find('dialog dialog[open]')
    const wait=async check=>{
      for(let i=0;i<100;i++){if(check())return;await new Promise(r=>setTimeout(r,10))}
      throw Error(String(check))
    }
    ;(async()=>{
      toggle().click()
      await wait(()=>find('.extension-details > [role=alert]'))
      const failed=!guide()&&!toggle().checked&&!requests.length
      fail=false
      toggle().click()
      await wait(guide)
      guide().querySelector('.soft-button').click()
      await wait(()=>!guide())
      const skipped=toggle().checked&&!find('#clip-direct-paste').checked&&!requests.includes(true)
      toggle().click()
      await wait(()=>!toggle().checked && find('.clip-empty .primary'))
      find('.clip-empty .primary').click()
      await wait(guide)
      guide().querySelector('.primary').click()
      await wait(()=>!guide() && find('#clip-direct-paste').checked && requests.includes(true))
      toggle().click()
      await wait(()=>!toggle().checked)
      allowed=true
      toggle().click()
      await wait(()=>toggle().checked && requests.length>=4)
      finishFixture({failed,skipped,requests,silent:!guide()})
    })().catch(e=>finishFixture({error:e.message,requests}))
  `,{nativePlatform:'macos',waitForResult:true})
  assert.deepEqual(result,{failed:true,skipped:true,requests:[false,false,true,false],silent:true})
})
