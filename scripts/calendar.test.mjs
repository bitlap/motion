import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { chrome, runEditorFixture } from './editor-browser-fixture.mjs'

const { outputFiles } = await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: ['calendar-reminders', 'calendar-settings', 'holiday-schedules']
      .map((name) => "export * from './frontend/src/shared/extensions/" + name + "'")
      .join('\n'),
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
})
const {
  dateId,
  schedule,
  holidayNotices,
  nextHoliday,
  readCalendarSettings,
  readSharedCalendarSettings,
  visibleParts,
} = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'))

test('旧偏好保留时钟和地区，提醒默认关闭，快捷键和提醒不进入云端', () => {
  const old = readCalendarSettings({ showDate: true, holidayRegion: 'FR' })
  assert.deepEqual(visibleParts(old), ['date', 'time'])
  assert.equal(old.holidayRegion, 'FR')
  const days = schedule('CN', 2027),
    now = new Date(2027, 0, 25)
  assert.deepEqual(holidayNotices(old, days, now, 'zh-CN'), [])
  const local = readCalendarSettings({
    order: ['time', 'time', 'invalid', 'date'],
    showDate: true,
    remindStart: true,
    shortcut: 'Super+KeyL',
  })
  assert.deepEqual(visibleParts(local), ['time', 'date'])
  assert.deepEqual(
    Object.keys(readSharedCalendarSettings(local)).filter((k) => /shortcut|remind|order/.test(k)),
    [],
  )
})

test('连续放假只提醒一次，最后一天和补班合并，过时的通知不会重发', () => {
  const days = schedule('CN', 2027),
    today = new Date(2027, 0, 25, 10)
  const s = { remindStart: true, remindWork: true, remindEnd: true, advance: 2, reminderTime: '19:30', sound: false }
  const notices = holidayNotices(s, days, today, 'zh-CN').filter((n) => n.target < '2027-03')
  assert.deepEqual(
    notices.map((n) => [n.title, dateId(n.at)]),
    [
      ['调休上班提醒', '2027-01-29'],
      ['假期提醒', '2027-02-03'],
      ['调休上班提醒', '2027-02-12'],
    ],
  )
  assert.ok(notices.every((n) => !n.sound && n.at.getHours() === 19 && n.at.getMinutes() === 30))
  assert.match(notices[1].body, /9 天/)
  assert.equal(nextHoliday(days, today).distance, 11)
  assert.equal(holidayNotices(s, days, new Date(2027, 1, 3, 19, 31), 'zh-CN')[0].target, '2027-02-14')
  assert.equal(holidayNotices({ ...s, remindWork: false }, days, new Date(2027, 1, 6), 'en')[0].target, '2027-02-14')
  assert.deepEqual(holidayNotices(s, {}, today, 'zh-CN'), [])
})

test('月历浮窗展示当前空间待办，完成重复任务、输入新待办、右键开笔记及年月跳转', { skip: !chrome }, async () => {
  const css = await readFile('frontend/src/shared/extensions/extensions.css', 'utf8')
  const result = await runEditorFixture(
    `
    import React from 'react'
    import {createRoot} from 'react-dom/client'
    import {CalendarMonth} from './frontend/src/shared/extensions/Calendar'
    import {useCalendarWorkspace} from './frontend/src/shared/extensions/calendar-workspace'
    import {independentTask,pageTasks} from './frontend/src/shared/tasks/tasks'
    import {createEmptyWorkspace} from './frontend/src/shared/data/model'
    document.head.appendChild(document.createElement('style')).textContent=${JSON.stringify(css)}
    window.onerror=msg=>finishFixture({error:msg})
    window.onunhandledrejection=e=>finishFixture({error:String(e.reason)})
    const callbacks={},listeners={},layouts=[]
    window.__TAURI_INTERNALS__={metadata:{currentWebview:{label:'motion-calendar'},currentWindow:{label:'main'}},
      transformCallback(fn){const id=Object.keys(callbacks).length;callbacks[id]=fn;return id},
      async invoke(cmd,args){
        if(cmd==='plugin:event|listen')listeners[args.event]=callbacks[args.handler]
        if(cmd==='plugin:event|emit_to')listeners[args.event]?.({payload:args.payload})
        if(cmd==='calendar_action')listeners['calendar-action']({payload:args.action})
        if(cmd==='calendar_layout')layouts.push(args.height)
      }}
    window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
    const date='2090-05-13'
    const item=independentTask('Review',{due:date,time:'11:00',repeat:{unit:'day',interval:1}})
    let workspace={...createEmptyWorkspace(),pages:[item]}, notify=()=>{},note='',opened=''
    const session={spaceId:'demo',snapshot:()=>({workspace}),subscribe(fn){notify=fn;return ()=>{}},commit(change){workspace=change(workspace);notify();return Promise.resolve()}}
    function App(){
      useCalendarWorkspace(true,session,t=>opened=t.id,d=>note=d)
      return React.createElement(CalendarMonth,{locale:'zh-CN',settings:{showHolidays:false,showSolarTerms:false},panel:{number:1,space:'demo',date,hover:false}})
    }
    const host=document.body.appendChild(document.createElement('div'))
    host.className='calendar-window-root';host.style.width='320px'
    const find=s=>host.querySelector(s)
    const wait=async f=>{for(let n=0;n<100;n++){if(f())return;await new Promise(r=>setTimeout(r,15))}throw Error(String(f)+' '+host.textContent.slice(-180))}
    createRoot(host).render(React.createElement(App))
    ;(async()=>{
      await wait(()=>find('.agenda-list time'))
      const pinned=find('.calendar-pin').getAttribute('aria-pressed')==='true'
      find('.agenda-list button+button').click()
      find('.agenda-list .icon-button').click()
      await wait(()=>!find('.calendar-agenda'))
      const next=pageTasks(workspace.pages[0])[0].data.due
      find('.calendar-tools button').click()
      await wait(()=>find('.calendar-agenda form'))
      const input=find('form input')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'新待办')
      input.dispatchEvent(new Event('input',{bubbles:true}))
      await wait(()=>find('form button:not(:disabled)'))
      find('form button').click()
      await wait(()=>find('.agenda-list span')?.textContent==='新待办')
      find('.calendar-day[aria-pressed=true]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:300,clientY:200}))
      await wait(()=>find('.calendar-context'))
      find('.calendar-context button:last-child').click()
      find('.calendar-title').click()
      await wait(()=>find('.calendar-picker'))
      find('.calendar-picker > button:last-child').click()
      await wait(()=>find('.calendar-heading h2').textContent.includes('12月'))
      finishFixture({pinned,next,note,opened:!!opened,expanded:Math.max(...layouts)>Math.min(...layouts),month:find('.calendar-heading h2').textContent})
    })().catch(e=>finishFixture({error:String(e)}))
  `,
    { waitForResult: true },
  )
  assert.deepEqual(result, {
    pinned: true,
    next: '2090-05-14',
    note: '2090-05-13',
    opened: true,
    expanded: true,
    month: '2090年12月',
  })
})

test('日历提醒仅由用户授权，拒绝后保持关闭，测试通知不影响正式日程', { skip: !chrome }, async () => {
  const result = await runEditorFixture(
    `
    import React, {useState} from 'react'
    import {createRoot} from 'react-dom/client'
    import {CalendarPreferences} from './frontend/src/shared/extensions/Calendar'
    const calls=[]
    window.Date=class extends Date {
      constructor(...args){ if(args.length)super(...args);else super(2026,11,31,12) }
    }
    let target
    let deny=true
    window.__TAURI_INTERNALS__={async invoke(cmd,args){
      if(cmd!=='local_notifications')return
      calls.push([args.source,args.request,args.items.length])
      if(deny) throw 'denied'
      if(args.items.length)target=args.items[0].target
    }}
    function Preview(){
      const [settings,change]=useState({})
      return React.createElement(CalendarPreferences,{settings,change})
    }
    createRoot(document.body.appendChild(document.createElement('div'))).render(React.createElement(Preview))
    const find=q=>document.querySelector('.calendar-alerts '+q)
    const wait=async f=>{for(let n=0;n<100;n++){if(f())return;await new Promise(r=>setTimeout(r,15))}throw Error(String(f))}
    ;(async()=>{
      const tabs=()=>[...document.querySelectorAll('[role=tab]')]
      const panel=()=>document.querySelector('[role=tabpanel]:not([hidden])')
      await wait(()=>tabs().length===4)
      const first=panel().id===tabs()[0].getAttribute('aria-controls') && !panel().contains(find('input'))
      document.querySelector('.calendar-heading > button:nth-child(3)').click()
      await wait(()=>document.querySelector('.calendar-title').textContent.includes('2027'))
      const targetDay=[...document.querySelectorAll('.calendar-day:not([data-other-month])')].find(b=>b.firstChild.textContent==='15')
      targetDay.click()
      await wait(()=>targetDay.getAttribute('aria-pressed')==='true')
      tabs()[0].dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true}))
      await wait(()=>panel().contains(find('input')))
      const last=document.activeElement===tabs()[3] && targetDay.getAttribute('aria-pressed')==='true'
      const initial=calls.length
      find('input').click()
      await wait(()=>find('[role=alert]'))
      const refused=!find('input').checked
      deny=false
      find('input').click()
      await wait(()=>find('[type=time]'))
      const time=find('[type=time]').value
      find('.soft-button').click()
      await wait(()=>find('[role=status]'))
      finishFixture({initial,refused,time,calls,first,last,target})
    })().catch(error=>finishFixture({error:String(error)}))
  `,
    { waitForResult: true },
  )
  assert.deepEqual(result, {
    first: true,
    last: true,
    target: '2027-01-15',
    initial: 0,
    refused: true,
    time: '20:00',
    calls: [
      ['preview', true, 0],
      ['preview', true, 0],
      ['preview', true, 0],
      ['preview', false, 1],
    ],
  })
})
