export async function writeClipboardText(text: string, container: HTMLElement = document.body) {
  try {
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(text)
      return
    }
  } catch { /* 桌面 WebKit 可能仍需使用旧版剪贴板命令。 */ }

  const area = document.createElement('textarea')
  const focused = document.activeElement
  area.className = 'visually-hidden'
  area.value = text
  container.append(area)
  area.select()
  try {
    if (!document.execCommand('copy')) throw new Error('Clipboard write failed')
  } finally {
    area.remove()
    if (focused instanceof HTMLElement || focused instanceof SVGElement) focused.focus({ preventScroll: true })
  }
}
