export async function writeClipboardText(text: string, container: HTMLElement = document.body) {
  try {
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(text)
      return
    }
  } catch { /* Desktop WebKit may need the legacy clipboard command. */ }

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
