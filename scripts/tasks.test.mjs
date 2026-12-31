import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { chrome, runEditorFixture } from './editor-browser-fixture.mjs'

const { outputFiles } = await build({
  stdin: {
    contents: ['tasks/tasks', 'tasks/reminders', 'tasks/repeat', 'tasks/validate', 'data/model', 'data/page-links', 'sync/merge-documents']
      .map((path) => "export * from './frontend/src/shared/" + path + "'")
      .join('\n'),
    resolveDir: process.cwd(),
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
})
const {
  createEmptyWorkspace,
  reminderSettings,
  taskNotices,
  block,
  newList,
  newListFolder,
  moveList,
  independentTask,
  editTask,
  nextDue,
  taskIndex,
  accessiblePages,
  validateTasks,
  remapBlockPageLinks,
  removeRecord,
  mergeDocuments,
  matches,
  weekDates,
  reorder,
} = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'))

test('重复按本地日历推进，跳过错过的周期，周起点为周一，结束日包含当天', () => {
  const rule = (unit, interval=1) => ({ unit, interval })
  const due = '2026-01-02'
  assert.equal(nextDue(due, rule('weekday'), due), '2026-01-05')
  assert.equal(nextDue(due, rule('day', 3), '2026-01-10'), '2026-01-11')
  assert.equal(nextDue(due, rule('week', 2), '2025-12-31'), '2026-01-16')
  const weekly = { ...rule('week', 2), weekdays: [1, 3, 5] }
  assert.equal(nextDue(due, weekly, due), '2026-01-12')
  assert.equal(nextDue('2026-01-12', weekly, '2026-01-12'), '2026-01-14')
  assert.equal(nextDue('2024-02-29', rule('year'), '2024-02-29'), '2025-02-28')
  assert.equal(nextDue('2027-02-28', { ...rule('year'), anchorDay:29 }, '2027-02-28'), '2028-02-29')
  const end = { ...rule('day'), until:'2027-01-01' }
  assert.equal(nextDue('2026-12-31', end, '2026-12-31'), end.until)
  assert.equal(nextDue(end.until, end, end.until), undefined)
})

test('两端完成同一期只保留一份历史，月末回归原日期，子任务重置，清空日期停止重复', () => {
  const w = createEmptyWorkspace(), list = newList('工作')
  const item = independentTask('月报', {
    listId:list.id, due:'2027-01-31', time:'08:30', notes:'原备注', tags:['报告'], repeat:{unit:'month',interval:1},
    steps:[{id:'a',text:'汇总',done:true}],
  })
  w.pages.push(list,item)
  const target=taskIndex(w.pages).tasks[0]
  const complete=()=>editTask(w,target,{checked:true},'2027-01-31')
  const first=complete(), second=complete()
  second.pages.at(-1).updatedAt='2027-02-01T00:00:01Z'
  const {workspace,conflicts}=mergeDocuments([first,second],w)
  validateTasks(JSON.parse(JSON.stringify(workspace)))
  assert.equal(conflicts,0)
  const {tasks}=taskIndex(workspace.pages)
  assert.equal(tasks.length,2)
  const active=tasks.find(t=>!t.item.checked), archived=tasks.find(t=>t.item.checked)
  assert.equal(active.id,target.id)
  assert.deepEqual(active.data, {...target.data,completedAt:undefined,due:'2027-02-28',repeat:{unit:'month',interval:1,anchorDay:31},
    steps:[{id:'a',text:'汇总',done:false}]})
  assert.equal(archived.data.due,'2027-01-31')
  assert.equal(archived.data.steps[0].done,true)
  assert.equal(archived.data.repeat,undefined)
  assert.equal(editTask(workspace,target,{checked:true}),workspace)
  const next=editTask(workspace,active,{checked:true},'2027-02-28')
  assert.equal(taskIndex(next.pages).tasks.find(t=>!t.item.checked).data.due,'2027-03-31')
  const cleared=editTask(workspace,active,{due:undefined})
  assert.equal(taskIndex(cleared.pages).tasks.find(t=>!t.item.checked).data.repeat,undefined)
  for(const repeat of [{unit:'day',interval:0},{unit:'week',interval:1,weekdays:[8]},{unit:'year',interval:1,until:'2027-02-30'}]){
    assert.throws(()=>validateTasks({...w,pages:[...w.pages,independentTask('异常',{repeat,due:'2027-01-31'})]}))
  }
})

test('普通复选框保持原样，任务中心只编辑已关联的原块，可保留原文转独立任务', () => {
  const w = createEmptyWorkspace(),
    home = w.pages[0],
    list = newList('开发')
  home.blocks = [
    block('todo', '普通'),
    { ...block('todo', '开发'), task: { listId: list.id, steps: [{ id: 's', text: '发布', done: false }] } },
  ]
  w.pages.push(list)
  const { tasks } = taskIndex(w.pages)
  assert.equal(tasks.length, 1)
  const edited = editTask(w, tasks[0], { text: '完成开发', checked: true })
  assert.equal(edited.pages[0].blocks[1].text, '完成开发')
  assert.equal(edited.pages[0].blocks[1].checked, true)
  assert.equal(edited.pages[0].versions[0].blocks[1].text, '开发')
  assert.equal(remapBlockPageLinks(home.blocks[1], new Map([[list.id, 'copy']])).task.listId, 'copy')
  const next = editTask(edited, tasks[0], 'detach')
  validateTasks(next)
  assert.equal(!!next.pages[0].blocks[1].task, false)
  assert.equal(accessiblePages(next.pages).length, 1)
  assert.equal(taskIndex(next.pages).tasks[0].data.steps[0].text, '发布')
  assert.equal(taskIndex(next.pages).tasks[0].item.checked, true)
  assert.throws(() => validateTasks({ ...w, pages: [independentTask('异常', { tags: [1] })] }))
})

test('跨年七天、逾期、排序、删除清单回收至收集箱以及离线设备删除合并', () => {
  const w = createEmptyWorkspace(),
    list = newList('日常'),
    today = '2026-12-30'
  const end = weekDates(today)[6]
  assert.equal(end, '2027-01-05')
  const rows = ['2026-12-29', today, end, '2027-01-06'].map((due) => independentTask(due, { due, listId: list.id }))
  w.pages.push(list, ...rows)
  const { tasks, listIds } = taskIndex(w.pages)
  for (const view of ['today', 'week']) assert.equal(tasks.filter((row) => matches(row, view, today, end, listIds)).length, 2)
  const ranks = reorder(tasks, tasks[0], tasks[2], true, () => 0)
  assert.equal([...tasks].sort((a, b) => ranks.get(a) - ranks.get(b))[2], tasks[0])
  const noList = removeRecord(w, list)
  assert.equal(matches(tasks[0], 'inbox', today, end, taskIndex(noList.pages).listIds), true)
  const next = editTask(noList, tasks[0], 'remove')
  assert.equal(taskIndex(mergeDocuments([next, w], w).workspace.pages).tasks.length, 3)
  const conflict = mergeDocuments([next, editTask(w, tasks[0], { notes: '离线修改' })], w)
  assert.ok(taskIndex(conflict.workspace.pages).tasks.some((row) => row.data.notes === '离线修改'))
})

test('清单只能放入一级文件夹，删除文件夹或离线合并均保留清单和任务', () => {
  const w = createEmptyWorkspace()
  const folder = newListFolder('工作'), first = newList('开发'), second = newList('文档', folder.id)
  const task = independentTask('写用例', { listId: first.id })
  w.pages.push(folder, first, second, task)
  assert.throws(() => validateTasks({ ...w, pages: [...w.pages, { ...newListFolder('二级'), parentId: folder.id }] }))
  assert.equal(moveList(w, folder.id, folder.id), w)
  assert.equal(moveList(w, first.id, second.id), w)
  const moved = moveList(w, first.id, folder.id, second.id)
  validateTasks(moved)
  const index = taskIndex(moved.pages)
  assert.deepEqual(index.children.get(folder.id).map(p => p.id), [first.id, second.id])
  assert.equal(index.listIds.has(folder.id), false)
  assert.equal(accessiblePages(moved.pages).length, 1)
  assert.equal(taskIndex(moveList(moved, first.id, null).pages).children.get(null)[0].id, first.id)
  const removed = removeRecord(moved, folder)
  const offline = editTask(moved, index.tasks[0], { checked: true })
  const merged = mergeDocuments([removed, offline], moved).workspace
  for (const result of [removed, merged]) {
    validateTasks(result)
    const { folders, children, tasks } = taskIndex(result.pages)
    assert.equal(folders.length, 0)
    assert.equal(children.get(null).length, 2)
    assert.equal(tasks[0].data.listId, first.id)
    assert.equal(tasks[0].item.checked, result === merged)
  }
})

test('清单文件夹可新建、折叠、重命名和删除，任务选择器只列出清单', { skip: !chrome }, async () => {
  const result = await runEditorFixture(`
    import React from 'react'
    import {createRoot} from 'react-dom/client'
    import {flushSync} from 'react-dom'
    import TaskCenter from './frontend/src/shared/tasks/TaskCenter'
    import {createEmptyWorkspace} from './frontend/src/shared/data/model'
    import {independentTask} from './frontend/src/shared/tasks/tasks'
    let state={workspace:createEmptyWorkspace()}, listener
    state.workspace.pages.push(independentTask('验证清单',{}))
    const session={spaceId:'default',snapshot:()=>state,subscribe:fn=>{listener=fn;return ()=>{}},
      commit:change=>{state={workspace:change(state.workspace)};listener();return Promise.resolve()}}
    const root=createRoot(document.body.appendChild(document.createElement('main')))
    const find=s=>document.querySelector(s)
    const click=s=>flushSync(()=>find(s).click())
    const save=name=>{
      const input=find('.task-config input')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,name)
      flushSync(()=>input.dispatchEvent(new Event('input',{bubbles:true})))
      click('.task-config [type=submit]')
    }
    try {
      flushSync(()=>root.render(React.createElement(TaskCenter,{session,today:'2026-12-30',spaces:[]})))
      click('nav h4 button:first-of-type')
      const flat=!find('.task-config select')
      save('工作')
      click('.task-folder button:last-child')
      save('开发')
      const nested=find('[data-nested]').textContent
      click('.task-folder [aria-expanded]')
      const hidden=!find('[data-nested]')
      click('.task-folder [aria-expanded]')
      click('.task-folder .icon-button')
      save('项目')
      const name=find('.task-folder span').textContent
      click('nav button[data-view=all]')
      click('.task-line')
      const group=find('.task-detail optgroup')
      const choices=[group.label,...Array.from(group.children,option=>option.textContent)]
      click('.task-folder .icon-button')
      click('.task-config .danger')
      click('.task-config .danger')
      window.finishFixture([flat,nested,hidden,name,choices,!find('.task-folder'),find('nav > button:last-child').textContent,
        !find('.task-detail optgroup'),find('.task-detail select option:last-child').textContent])
    } catch(e){window.finishFixture(String(e))}
  `)
  assert.deepEqual(result, [true, '开发', true, '项目', ['项目','开发'], true, '开发', true, '开发'])
})

test('文档待办菜单支持跳转、移动到文件夹内的清单、移回收集箱和撤销删除', { skip: !chrome }, async () => {
  const css = await readFile('frontend/src/shared/ui/styles.css', 'utf8')
  const result = await runEditorFixture(`
    import React from 'react'
    import {createRoot} from 'react-dom/client'
    import {flushSync} from 'react-dom'
    import {Editor} from './frontend/src/shared/editor/Editor'
    import {documentLayout} from './frontend/src/shared/editor/sections/section-layout'
    import {block} from './frontend/src/shared/data/model'
    import {newList,newListFolder} from './frontend/src/shared/tasks/tasks'
    const folder=newListFolder('工作'), list=newList('发布',folder.id)
    const task={due:'2096-01-31',repeat:{unit:'month',interval:1},steps:[{id:'a',text:'检查',done:false}]}
    let blocks=[{...block('todo','月报'),task}], opened
    const root=createRoot(document.body.appendChild(document.createElement('main')))
    const history={past:[],future:[]}
    const pages=[folder,list,newList('个人')]
    const render=()=>root.render(React.createElement(Editor,{pageId:'doc',blocks,pages:[],assets:{},history,
      taskPages:pages,openTask:id=>{opened=id},sections:documentLayout(blocks),folded:new Set(),
      update:next=>{blocks=next;render()}}))
    const get=s=>document.querySelector(s)
    const click=s=>flushSync(()=>get(s).click())
    const menu='.doc-task-menu '
    const targets=()=>{click('.doc-task');click(menu+'[aria-haspopup]')}
    try {
      document.head.appendChild(document.createElement('style')).textContent=${JSON.stringify(css)}
      const key=key=>flushSync(()=>document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true})))
      flushSync(render)
      click('.task-list-item .block-content')
      click('.doc-task')
      const stays=!opened && get('.doc-task').ariaExpanded==='true'
      click(menu+'[role=menuitem]')
      const jumped=opened===blocks[0].id && !get(menu)
      click('.doc-task')
      const trigger=get(menu+'[aria-haspopup]')
      React.act(()=>{trigger.dispatchEvent(new PointerEvent('pointerover',{pointerType:'mouse',bubbles:true}))})
      const parent=get('.block-popover').getBoundingClientRect()
      const child=get('.doc-task-flyout').getBoundingClientRect()
      if (!get(menu+'.danger').offsetWidth || child.right>parent.left || child.left<0) throw Error('二级菜单遮挡主菜单或超出窗口')
      key('Escape')
      if (get('.doc-task-flyout') || document.activeElement!==trigger) throw Error('Esc 未返回移动到')
      key('ArrowRight')
      if (!document.activeElement.matches('[role=menuitemradio]')) throw Error('键盘未进入清单')
      key('ArrowLeft')
      click(menu+'[aria-haspopup]')
      click(menu+'[role=group] button')
      const moved=blocks[0].task.listId===list.id && blocks[0].task.repeat===task.repeat && blocks[0].task.steps===task.steps
      targets()
      const marked=get(menu+'[aria-checked=true]').title
      click(menu+'[role=menuitemradio]')
      const inbox=!blocks[0].task.listId
      click('.doc-task')
      click(menu+'.danger')
      const kept=!blocks[0].task && blocks[0].text==='月报' && blocks[0].kind==='todo'
      flushSync(()=>document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'z',metaKey:true,bubbles:true})))
      finishFixture({stays,jumped,moved,marked,inbox,kept,undo:blocks[0].task?.due===task.due})
    } catch (error) {finishFixture(String(error))}
  `, {virtualTimeBudget:3000})
  assert.deepEqual(result,{stays:true,jumped:true,moved:true,marked:'发布',inbox:true,kept:true,undo:true})
})

test('文档加入待办、中心勾选、回到来源、新建和重复任务撤销', { skip: !chrome }, async () => {
  const result = await runEditorFixture(`
    import React from 'react'
    import {createRoot} from 'react-dom/client'
    import {flushSync} from 'react-dom'
    import {Editor} from './frontend/src/shared/editor/Editor'
    import {documentLayout} from './frontend/src/shared/editor/sections/section-layout'
    import TaskCenter from './frontend/src/shared/tasks/TaskCenter'
    import {createEmptyWorkspace,block} from './frontend/src/shared/data/model'
    import {recordOccurrence} from './frontend/src/shared/tasks/tasks'
    import {translate} from './frontend/src/shared/i18n'
    const root=createRoot(document.body.appendChild(document.createElement('main')))
    let state={workspace:createEmptyWorkspace()}, listener, opened
    const page=state.workspace.pages[0]
    page.blocks=[block('todo','检查发布')]
    const session={spaceId:'default',snapshot:()=>state,subscribe:fn=>{listener=fn;return ()=>{}},
      commit:change=>{state={workspace:change(state.workspace)};listener();return Promise.resolve()}}
    const history={past:[],future:[]}
    const render=()=>root.render(React.createElement(Editor,{pageId:page.id,blocks:page.blocks,pages:[],assets:{},openTask:()=>{},
      history,sections:documentLayout(page.blocks),folded:new Set(),update:(blocks,record,undo)=>{
        page.blocks=blocks
        if(record) state.workspace=recordOccurrence(state.workspace,record,undo)
        render()
      }}))
    const find=s=>document.querySelector(s)
    const click=s=>flushSync(()=>find(s).click())
    try {
      flushSync(render)
      click('.doc-task')
      flushSync(()=>root.render(React.createElement(TaskCenter,{session,today:'2026-12-30',spaces:[],open:task=>opened=task.item.id})))
      click('.task-line')
      click('.task-origin')
      click('.task-row .task-check')
      const input=find('.task-create input')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'测试')
      flushSync(()=>input.dispatchEvent(new Event('input',{bubbles:true})))
      click('.task-create button')
      click('.task-detail')
      click('.task-search input')
      const title=find('.task-title').value
      click('.task-rows')
      const closed=!find('.task-detail') && !find('.task-row[data-active]')
      click('.task-line')
      const reopened=find('.task-title').value
      const rule=find('.task-detail select[aria-label="'+translate('重复')+'"]')
      rule.value='custom'
      flushSync(()=>rule.dispatchEvent(new Event('change',{bubbles:true})))
      const interval=find('.task-repeat-options input[type=number]')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(interval,'3')
      flushSync(()=>interval.dispatchEvent(new Event('input',{bubbles:true})))
      click('.task-repeat-days button[aria-pressed=false]')
      const repeat=state.workspace.pages[1].blocks[0].task.repeat
      if(repeat.interval!==3 || repeat.weekdays.length!==2) throw Error('自定义重复设置未保存')
      const before=find('.task-detail input[type=date]').value
      click('.task-detail .task-check')
      const advanced=!!before && find('.task-detail input[type=date]').value>before
      click('.task-center .toast button')
      const undone=find('.task-detail input[type=date]').value===before && state.workspace.pages.length===2
      rule.value=''
      flushSync(()=>rule.dispatchEvent(new Event('change',{bubbles:true})))
      if(state.workspace.pages[1].blocks[0].task.repeat) throw Error('未能停止重复')
      click('.task-center > nav')
      const checks=[opened===page.blocks[0].id,state.workspace.pages[0].blocks[0].checked,title,closed,reopened,!find('.task-detail'),advanced,undone]
      page.blocks=[{...block('todo','月报'),task:{due:'2096-01-31',repeat:{unit:'month',interval:1}}}]
      flushSync(render)
      const box=find('.task-list-item > input[type=checkbox]')
      box.focus()
      flushSync(()=>box.click())
      const snapshot=()=>[page.blocks[0].task.due,state.workspace.pages.length]
      const dates=[snapshot()]
      for(const shiftKey of [false,true]){
        flushSync(()=>box.dispatchEvent(new KeyboardEvent('keydown',{key:'z',metaKey:true,shiftKey,bubbles:true})))
        dates.push(snapshot())
      }
      window.finishFixture({checks,dates})
    } catch(e){window.finishFixture(String(e))}
  `)
  assert.deepEqual(result, {checks:[true,true,'测试',true,'测试',true,true,true],
    dates:[['2096-02-29',3],['2096-01-31',2],['2096-02-29',3]]})
})

test('大量完成记录只渲染可见区附近的行，搜索跳转和滚动仍能到达首尾', { skip: !chrome }, async () => {
  const result = await runEditorFixture(`
    import React from 'react'
    import {createRoot} from 'react-dom/client'
    import {flushSync} from 'react-dom'
    import TaskCenter from './frontend/src/shared/tasks/TaskCenter'
    import {createEmptyWorkspace} from './frontend/src/shared/data/model'
    import {independentTask,taskId} from './frontend/src/shared/tasks/tasks'
    const state={workspace:createEmptyWorkspace()}
    const records=Array.from({length:500},(_,i)=>independentTask('记录'+i,
      {completedAt:new Date(Date.UTC(2026,11,30,-i)).toISOString()},true))
    state.workspace.pages.push(...records)
    const session={snapshot:()=>state,subscribe:()=>()=>{}}
    const root=createRoot(document.body.appendChild(document.createElement('main')))
    const style=document.head.appendChild(document.createElement('style'))
    style.textContent='*{box-sizing:border-box}.task-rows{height:300px;overflow:auto}.task-row,.task-rows h3{height:42px;margin:0}'
    const last=records.at(-1)
    flushSync(()=>root.render(React.createElement(TaskCenter,{session,spaces:[],today:'2026-12-30',
      initial:{id:taskId(last.id,last.blocks[0].id)}})))
    const rows=document.querySelector('.task-rows')
    const selected=rows.querySelector('[data-active] .task-name')?.textContent
    const bounded=rows.querySelectorAll('.task-row').length<100 && rows.scrollTop>0
    const height=rows.scrollHeight
    const scroll=(top,expected,next)=>{
      rows.scrollTop=top
      let frames=0
      const check=()=>{
        const names=rows.querySelectorAll('.task-name')
        const edge=names[top ? names.length-1 : 0]?.textContent
        if(edge===expected && rows.scrollHeight===height) next(edge)
        else if(++frames>60) window.finishFixture({edge,expected,height,actual:rows.scrollHeight})
        else requestAnimationFrame(check)
      }
      requestAnimationFrame(check)
    }
    requestAnimationFrame(()=>scroll(0,'记录0',first=>scroll(height,'记录499',last=>
      window.finishFixture([selected,bounded,first,last]))))
  `, {waitForResult:true})
  assert.deepEqual(result,['记录499',true,'记录0','记录499'])
})

test('资料库跨空间搜索任务，区分普通复选框并在已打开的待办页重新定位', { skip: !chrome }, async () => {
  const result = await runEditorFixture(`
    import React from 'react'
    import {createRoot} from 'react-dom/client'
    import {flushSync} from 'react-dom'
    import App from './frontend/src/shared/workspace/App'
    import {translate} from './frontend/src/shared/i18n'
    import {saveWorkspace,selectProjectSpace} from './frontend/src/shared/data/storage'
    import {createEmptyWorkspace,block} from './frontend/src/shared/data/model'
    import {independentTask,newList,newListFolder} from './frontend/src/shared/tasks/tasks'
    ;(async()=>{
      const here=createEmptyWorkspace(), other=createEmptyWorkspace()
      here.pages[0].title='发布计划'
      const folder=newListFolder('工程'), list=newList('迭代',folder.id)
      here.pages[0].blocks=[block('todo','普通复选框'),{...block('todo','文档发布'),task:{listId:list.id}}]
      here.pages.push(folder,list,independentTask('独立待办',{notes:'重试',tags:['研发'],steps:[{id:'s',text:'验收',done:false}]},true))
      other.pages.push(independentTask('异地任务',{notes:'预上线'}))
      await saveWorkspace('default',here)
      await saveWorkspace('peer',other)
      await selectProjectSpace('peer',{id:'peer',name:'Other'})
      await selectProjectSpace('default')
      createRoot(document.body.appendChild(document.createElement('main'))).render(React.createElement(App))
      const find=s=>document.querySelector(s)
      const results=()=>Array.from(document.querySelectorAll('.search-results button strong'),el=>el.textContent)
      const wait=async fn=>{
        for(let i=0;i<200;i++){if(fn())return;await new Promise(r=>setTimeout(r,20))}
        throw Error('等待失败 '+fn+' '+document.body.textContent.slice(-300))
      }
      const search=async query=>{
        if(!find('.library-search')) {
          if(find('.task-center')) window.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true}))
          else find('.sidebar-search').click()
          await wait(()=>find('.library-search input'))
        }
        const input=find('.library-search input')
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,query)
        flushSync(()=>input.dispatchEvent(new Event('input',{bubbles:true})))
        await wait(()=>find('.search-results')?.getAttribute('aria-busy')==='false')
        return results()
      }
      const open=async name=>{
        find('.library-search input').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))
        await wait(()=>!find('.library-search') && find('.task-title')?.value===name)
      }
      await wait(()=>find('.sidebar-tasks'))
      const plain=await search('type:task 普通复选框')
      const linked=await search('文档发布')
      const docs=await search('type:doc 文档发布')
      await search('')
      const tab=Array.from(document.querySelectorAll('.manage-tabs button')).find(el=>el.textContent===translate('待办'))
      flushSync(()=>tab.click())
      await wait(()=>results().length===3)
      const filtered=results().sort()
      const grouped=await search('type:task in:工程 迭代 is:open')
      await open('文档发布')
      const done=await search('is:done 重试 研发 验收')
      await open('独立待办')
      const checked=!!find('nav [data-view=done][aria-current]')
      const peer=await search('space:Other type:task 预上线')
      await open('异地任务')
      finishFixture({plain,linked,docs,filtered,grouped,done,checked,peer})
    })().catch(e=>finishFixture({error:String(e)}))
  `, { waitForResult: true })
  assert.deepEqual(result, {
    plain:[], linked:['文档发布'], docs:['发布计划'], filtered:['文档发布','独立待办','异地任务'].sort(),
    grouped:['文档发布'], done:['独立待办'], checked:true, peer:['异地任务'],
  })
})

test('待办提醒默认关闭，按当地时间排序，排除已完成、回收站、静音和过时的任务', () => {
  const w = createEmptyWorkspace(), due = '2031-05-06'
  w.pages[0].blocks = [block('todo','普通复选框'), { ...block('todo','文档任务'), task:{due} }]
  const timed = independentTask('周报', {due,time:'00:05',repeat:{unit:'week',interval:1}})
  w.pages.push(timed, independentTask('关闭',{due,reminderMinutes:-1}), independentTask('已完成',{due},true),
    independentTask('过期',{due:'2031-05-04'}), {...independentTask('删除',{due}),deleted:true})
  const now = new Date('2031-05-05T12:00')
  const settings = reminderSettings({enabled:true, advance:15, sound:false})
  const list = (pages, prefs=settings) => taskNotices([{id:'a',name:'空间',pages}],prefs,now,'zh-CN')
  assert.deepEqual(list(w.pages,reminderSettings()),[])
  const [first, second, ...others] = list(w.pages)
  assert.equal(others.length,0)
  assert.equal(+first.at,+new Date('2031-05-05T23:50'))
  assert.equal(first.sound,false)
  assert.equal(+second.at,+new Date('2031-05-06T09:00'))
  const task = taskIndex(w.pages).tasks.find(task=>task.page.id===timed.id)
  const next = editTask(w,task,{checked:true,reminderMinutes:5},due)
  validateTasks(next)
  assert.equal(+list(next.pages)[1].at,+new Date('2031-05-13T00:00'))
  const many = Array.from({length:65},(_,i)=>({id:String(i),name:'空间',pages:[timed]}))
  const cache = new Map()
  const batch = taskNotices(many, settings, now, 'en', cache)
  assert.deepEqual(taskNotices(many, settings, first.at, 'en', cache), [])
  assert.equal(new Set(batch.map(item=>item.id)).size,60)
  assert.equal(batch[0].title,'Task reminders')
})

test('授权失败保持关闭，开启后调度其他空间、点击定位、完成撤销和关闭只影响待办', {skip:!chrome}, async () => {
  const result = await runEditorFixture(`
    import React from 'react'
    import {createRoot} from 'react-dom/client'
    Object.defineProperty(navigator,'platform',{value:'MacIntel'})
    const {TaskNotificationSettings}=require('./frontend/src/shared/tasks/ReminderSettings')
    const {useTaskReminders}=require('./frontend/src/shared/tasks/useTaskReminders')
    const {independentTask,taskId}=require('./frontend/src/shared/tasks/tasks')
    const task=independentTask('测试',{due:'2099-01-01'})
    const spaces=[{id:'a',name:'甲'},{id:'b',name:'乙'}]
    const calls=[],opened=[],errors=[]
    let deny=true,notify,pending=JSON.stringify(['a','p','i']),listener,pages=[task],loads=0
    const getSession=async spaceId=>{loads++;return {spaceId,snapshot:()=>({workspace:{pages:spaceId==='a'?[]:pages}}),
      subscribe:fn=>{listener=fn;return ()=>{}}}}
    window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'}},transformCallback:fn=>{notify=fn;return 1},
      async invoke(cmd,args){
        if(cmd==='take_task_notification'){const value=pending;pending=null;return value}
        if(cmd!=='local_notifications')return
        calls.push(args)
        if(args.request && deny)throw 'denied'
      }}
    const report=error=>errors.push(error)
    function Test(){
      useTaskReminders(spaces,getSession,'zh-CN','2031-01-01',report,(...ids)=>opened.push(ids))
      return React.createElement(TaskNotificationSettings,{blocked:false})
    }
    const find=q=>document.querySelector(q), toggle=()=>find('[role=switch]')
    const wait=async f=>{for(let i=0;i<150;i++){if(f())return;await new Promise(r=>setTimeout(r,15))}throw Error(String(f))}
    createRoot(document.body.appendChild(document.createElement('main'))).render(React.createElement(Test))
    ;(async()=>{
      await wait(()=>toggle() && notify && opened.length===1)
      const cold=opened.shift()[1]===taskId('p','i')
      const off=!toggle().checked && !loads && calls.every(c=>!c.request && !c.items.length)
      toggle().click()
      await wait(()=>find('[role=alert]'))
      const refused=!toggle().checked && !loads
      deny=false
      toggle().click()
      await wait(()=>calls.at(-1)?.items.length)
      pending=calls.at(-1).items[0].target
      notify()
      await wait(()=>opened.length)
      pages=[]; listener()
      await wait(()=>!calls.at(-1).items.length)
      pages=[task]; listener()
      await wait(()=>calls.at(-1).items.length)
      toggle().click()
      await wait(()=>!toggle().checked && !calls.at(-1).items.length)
      finishFixture([cold,off,refused,opened[0][0],opened[0][1]===taskId(task.id,task.blocks[0].id),
        calls.every(c=>c.request ? c.source==='preview' : c.source==='tasks'),errors])
    })().catch(e=>finishFixture(String(e)))
  `,{nativePlatform:'macos',waitForResult:true})
  assert.deepEqual(result,[true,true,true,'b',true,true,[]])
})
