import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chrome, runEditorFixture } from './editor-browser-fixture.mjs'

test('剪贴板转换保留长整数、Unicode、时区和格式错误', { skip: !chrome }, async () => {
  const result = await runEditorFixture(`
    import { convert, suggest } from './frontend/src/shared/extensions/clipboard/transform'
    const json='{"id":9876543210987654321,"name":"a , } : b","items":[{},[]]}'
    const text=' 🥝 中文 /+?'
    const rejects=(value,mode)=>{try {convert(value,mode);return false} catch{return true}}
    const stamp='1700000000123'
    window.finishFixture({
      json:convert(convert(json, suggest(json)),'compact')===json,
      url:convert(convert(text,'urlEncode'),'urlDecode')===text,
      base64:convert(convert(text,'base64Encode'),'base64Decode')===text,
      time:convert(convert(stamp,suggest(stamp)),'millis')===stamp && convert('1970-01-01T08:00:01+08:00','seconds')==='1',
      invalid:rejects('{','pretty')&&rejects('%FF','urlDecode')&&rejects('%%%','base64Decode')&&rejects('2025-02-30','millis')
    })
  `)
  assert.deepEqual(result, { json: true, url: true, base64: true, time: true, invalid: true })
})

test('卡片按需取字和转换只发送结果，文件拖动超过阈值才发起原生拖放', { skip: !chrome }, async () => {
  const result = await runEditorFixture(`
    import React from 'react'
    import {createRoot} from 'react-dom/client'
    import {flushSync} from 'react-dom'
    import {ClipboardCards} from './frontend/src/shared/extensions/clipboard/Cards'
    const calls=[]
    const items=['text','image','file'].map((kind,i)=>({kind,id:i+1,summary:'test',stamp:0,source:'test',groups:[]}))
    window.__TAURI_INTERNALS__={invoke:async(cmd,args)=>{
      if(cmd==='extension_settings')return {enabled:true,direct:true}
      if(cmd==='clipboard_access')return true
      if(cmd==='clipboard_history')return {matched:3,page:0,limit:48,items,icons:{},snapshot:1}
      if(cmd==='clipboard_body')return new TextEncoder().encode('[1,2]')
      if(cmd==='clipboard_extract_text'){calls.push(args.id);return 'Motion OCR'}
      if(cmd==='clipboard_action'&&args.action.action==='text') calls.push(args.action.text)
      if(cmd==='clipboard_copy')calls.push(args.text)
      if(cmd==='clipboard_drag')calls.push(args.id)
      return {done:0,pending:[]}
    }}
    const find=s=>document.querySelector(s)
    const wait=async fn=>{for(let i=0;i<100&&!fn();i++)await new Promise(r=>setTimeout(r,20));if(!fn())throw Error('timeout')}
    const open=()=>flushSync(()=>find('.clip-tray').dispatchEvent(new KeyboardEvent('keydown',{key:'k',metaKey:true,bubbles:true})))
    ;(async()=>{
      const root=createRoot(document.body.appendChild(document.createElement('div')))
      flushSync(()=>root.render(React.createElement(ClipboardCards)))
      await wait(()=>find('.clip-card.clip-file'))
      open()
      await wait(()=>find('.clip-convert textarea')?.value)
      find('.clip-convert .primary').click()
      await wait(()=>!find('.clip-convert'))
      flushSync(()=>find('.clip-card.clip-image').click())
      open()
      await wait(()=>find('.clip-convert textarea')?.value)
      find('.clip-convert footer button:nth-child(2)').click()
      await wait(()=>!find('.clip-convert'))
      const pointer=(type,x)=>find('.clip-card.clip-file').dispatchEvent(new PointerEvent(type,{buttons:1,bubbles:true,clientX:x}))
      pointer('pointerdown',0);pointer('pointermove',2)
      const small=calls.length
      pointer('pointermove',12);pointer('pointermove',22)
      window.finishFixture({small,calls})
    })().catch(e=>window.finishFixture({error:e.message,calls}))
  `, { waitForResult: true })
  assert.deepEqual(result, { small: 3, calls: ['[\n  1,\n  2\n]', 2, 'Motion OCR', 3] })
})

test('剪贴板历史合并收藏，切换分组保留搜索，拖入分组和取消收藏不删除记录', {skip: !chrome}, async () => {
  const result = await runEditorFixture(`
    const {createRoot}=require('react-dom/client')
    const {flushSync}=require('react-dom')
    const {createElement:h}=require('react')
    require('./frontend/src/shared/i18n/locale').setLocale('zh-CN')
    const {ClipboardManager}=require('./frontend/src/shared/extensions/clipboard/Manager')
    const {readClipboardConfig}=require('./frontend/src/shared/extensions/clipboard/history')
    const item={id:7,kind:'text',format:'Text',size:4,source:'Test',day:'2026-01-01',stamp:1,summary:'note',groups:[]}
    let filter
    const edits=[]
    window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'}},transformCallback:()=>1,invoke:async(cmd,args)=>{
      if(cmd==='clipboard_body') return new TextEncoder().encode('note')
      if(cmd==='clipboard_edit'){
        edits.push(args.edit.action)
        item.groups=args.edit.groups || [args.edit.group]
        return [0,1]
      }
      if(cmd!=='clipboard_history')return 1
      filter=args.filter
      const items=(filter.group?!item.groups.includes(filter.group):filter.favorite&&!item.groups.length)?[]:[{...item}]
      return {items,total:1,matched:items.length,limit:48,icons:{},favorites:item.groups.length?1:0,days:{[item.day]:1}}
    }}
    const find=s=>document.querySelector(s)
    const click=el=>flushSync(()=>el.click())
    const board=text=>Array.from(document.querySelectorAll('.clip-boards button')).find(b=>b.textContent===text)
    const wait=async fn=>{for(let i=0;i<100&&!fn();i++)await new Promise(r=>setTimeout(r,20));if(!fn())throw Error('timeout')}
    ;(async()=>{
      const root=createRoot(document.body.appendChild(document.createElement('div')))
      flushSync(()=>root.render(h(ClipboardManager,{config:readClipboardConfig({boards:['工作']}),enabled:true,save:async()=>{},sync:h('div')})))
      await wait(()=>find('.clip-record'))
      const tabs=Array.from(document.querySelectorAll('[role=tab]'),b=>b.textContent)
      const input=find('.clip-filters input')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'note')
      input.dispatchEvent(new Event('input',{bubbles:true}))
      await wait(()=>filter.query==='note')
      const dataTransfer=new DataTransfer()
      const drag=(el,event)=>flushSync(()=>el.dispatchEvent(new DragEvent(event,{bubbles:true,dataTransfer})))
      drag(find('.clip-record'),'dragstart')
      drag(board('工作'),'dragover')
      drag(board('工作'),'drop')
      await wait(()=>item.groups[0]==='工作')
      click(board('工作'))
      await wait(()=>filter.group==='工作'&&find('.clip-row-star')?.ariaPressed==='true')
      click(board('全部收藏'))
      await wait(()=>filter.favorite&&!filter.group)
      click(find('.clip-row-star'))
      await wait(()=>!item.groups.length)
      click(board('全部记录'))
      await wait(()=>!filter.favorite&&find('.clip-row-star')?.ariaPressed==='false')
      window.finishFixture({tabs,edits,query:filter.query})
    })().catch(e=>window.finishFixture({error:e.message,filter,edits}))
  `,{nativePlatform:'macos',waitForResult:true})
  assert.deepEqual(result,{tabs:['历史记录','设置','云同步'],edits:['batch','star'],query:'note'})
})
