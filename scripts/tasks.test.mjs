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
