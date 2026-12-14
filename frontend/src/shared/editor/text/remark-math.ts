import type { Plugin } from 'unified'
import { mathFromMarkdown } from 'mdast-util-math'
import { math } from 'micromark-extension-math'

// Motion writes Markdown directly, so only install the reader extensions.
export const remarkMath: Plugin = function () {
  const data = this.data()
  ;(data.micromarkExtensions ??= []).push(math())
  ;(data.fromMarkdownExtensions ??= []).push(mathFromMarkdown())
}
