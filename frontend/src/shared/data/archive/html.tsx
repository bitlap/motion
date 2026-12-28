import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import Markdown, { defaultUrlTransform } from 'react-markdown'
import remarkGfm from 'remark-gfm'

// 在独立文档中渲染，忽略原始 HTML、脚本和外部图片，不访问笔记里的远程资源。
export function renderHtml(source: string, title: string) {
  const doc = document.implementation.createHTMLDocument(title)
  const style = doc.createElement('style')
  style.textContent =
    'body{max-width:800px;margin:5vh auto;padding:0 24px;font:16px/1.7 system-ui;overflow-wrap:anywhere}pre{padding:16px;background:#8881;overflow:auto}img{max-width:100%}td,th{padding:6px 10px;border:1px solid #8886}table{border-collapse:collapse}blockquote{padding-left:1em;border-left:3px solid #8886}'
  const meta = doc.createElement('meta')
  meta.setAttribute('charset', 'utf-8')
  doc.head.prepend(meta)
  doc.head.append(style)
  const root = createRoot(doc.body)
  flushSync(() =>
    root.render(
      <Markdown
        skipHtml
        urlTransform={(url) => (/^motion-(page|asset):[\w-]+(?:#[\w-]+)?$/.test(url) ? url : defaultUrlTransform(url))}
        remarkPlugins={[remarkGfm]}
        components={{
          img: ({ src, alt }) =>
            typeof src === 'string' && /^(\.\.\/)*images\/[^/]+$/.test(src) ? (
              <img src={src} alt={alt} />
            ) : (
              <span>{alt}</span>
            ),
        }}
      >
        {source}
      </Markdown>,
    ),
  )
  const result = '<!doctype html>' + doc.documentElement.outerHTML
  root.unmount()
  return result
}
