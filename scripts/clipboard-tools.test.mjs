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
