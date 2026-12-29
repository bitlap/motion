import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { chrome, runEditorFixture } from './editor-browser-fixture.mjs'

const { outputFiles } = await build({
  stdin: {
    contents: ['tasks/tasks', 'tasks/validate', 'data/model', 'data/page-links', 'sync/merge-documents']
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
  block,
  newList,
  newListFolder,
  moveList,
  independentTask,
  editTask,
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

test('文档加入待办、中心勾选、回到来源以及新建任务', { skip: !chrome }, async () => {
  const result = await runEditorFixture(`
    import React from 'react'
    import {createRoot} from 'react-dom/client'
    import {flushSync} from 'react-dom'
    import {Editor} from './frontend/src/shared/editor/Editor'
    import {documentLayout} from './frontend/src/shared/editor/sections/section-layout'
    import TaskCenter from './frontend/src/shared/tasks/TaskCenter'
    import {createEmptyWorkspace,block} from './frontend/src/shared/data/model'
    const root=createRoot(document.body.appendChild(document.createElement('main')))
    let state={workspace:createEmptyWorkspace()}, listener, opened
    const page=state.workspace.pages[0]
    page.blocks=[block('todo','检查发布')]
    const session={spaceId:'default',snapshot:()=>state,subscribe:fn=>{listener=fn;return ()=>{}},
      commit:change=>{state={workspace:change(state.workspace)};listener();return Promise.resolve()}}
    const render=()=>root.render(React.createElement(Editor,{blocks:page.blocks,pages:[],assets:{},openTask:()=>{},
      history:{past:[],future:[]},sections:documentLayout(page.blocks),folded:new Set(),update:blocks=>{page.blocks=blocks;render()}}))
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
      click('.task-center > nav')
      window.finishFixture([opened===page.blocks[0].id,state.workspace.pages[0].blocks[0].checked,title,closed,reopened,!find('.task-detail')])
    } catch(e){window.finishFixture(String(e))}
  `)
  assert.deepEqual(result, [true, true, '测试', true, '测试', true])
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
