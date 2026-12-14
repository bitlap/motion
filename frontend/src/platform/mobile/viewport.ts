import { addPluginListener, invoke } from '@tauri-apps/api/core'
import { isAndroid, isIOS, isMobile } from '../runtime'

export function installMobileViewport() {
  if (!isMobile || !window.visualViewport) return
  const viewport = window.visualViewport
  let requestingInsets = false
  let frame = 0
  let safeBottom: number | undefined
  let androidKeyboard = false

  // 键盘会同时缩小和移动可视视口，不能只更新高度而让应用留在旧位置。
  const update = () => {
    frame = 0
    // 双指缩放不等同于键盘，避免缩放时重新布局或移动编辑光标。
    if (Math.abs(viewport.scale - 1) > 0.01) return
    const root = document.documentElement
    const keyboard = androidKeyboard || window.innerHeight - viewport.height > 150
    root.style.setProperty('--motion-viewport-height', `${viewport.height}px`)
    // 原生外层固定在原点后，顶层 dialog 也需显式锚定可视视口底部。
    root.style.setProperty('--motion-modal-bottom', `${Math.max(0, window.innerHeight - viewport.height)}px`)
    root.style.setProperty('--motion-viewport-top', `${keyboard ? Math.max(0, viewport.offsetTop) : 0}px`)
    root.dataset.keyboard = keyboard ? 'open' : 'closed'
    // 键盘已覆盖底部手势区，不再为 Home 指示条保留第二份空白。
    if (keyboard) root.style.setProperty('--motion-safe-bottom', '0px')
    else if (safeBottom !== undefined) root.style.setProperty('--motion-safe-bottom', `${safeBottom}px`)
    else root.style.removeProperty('--motion-safe-bottom')
    if (keyboard) revealEditingCaret()
  }
  const schedule = () => { if (!frame) frame = requestAnimationFrame(update) }
  const loadInsets = () => {
    if (!requestingInsets) {
      requestingInsets = true
      // WKWebView 的 CSS env 在部分系统版本为零，使用 UIKit 实际安全区域。
      void invoke<Record<'top' | 'right' | 'bottom' | 'left', number>>('plugin:motion-mobile|safe_area')
        .then(insets => {
          safeBottom = insets.bottom
          for (const [edge, value] of Object.entries(insets)) {
            if (edge !== 'bottom') document.documentElement.style.setProperty(`--motion-safe-${edge}`, `${value}px`)
          }
          schedule()
        }).catch(error => console.warn('Motion safe area could not load', error))
        .finally(() => { requestingInsets = false })
    }
  }
  viewport.addEventListener('resize', schedule)
  viewport.addEventListener('scroll', schedule)
  // Android 的系统栏和键盘由原生容器避让，不再向 WebView 重复添加安全边距。
  if (isIOS) {
    window.addEventListener('resize', loadInsets)
    loadInsets()
  }
  if (isAndroid) {
    // 原生容器会直接缩小 WebView，这时 innerHeight 和 visualViewport 同时改变。
    void addPluginListener<{ visible: boolean }>('motion-mobile', 'keyboard', event => {
      androidKeyboard = event.visible
      schedule()
    }).catch(error => console.warn('Motion keyboard state unavailable', error))
  }
  update()
}

function revealEditingCaret() {
  const field = document.activeElement
  if (!(field instanceof HTMLElement) || !field.matches('input, textarea, [contenteditable="true"]')) return
  const selection = window.getSelection()
  const range = field.isContentEditable && selection?.rangeCount && selection.isCollapsed && field.contains(selection.anchorNode)
    ? selection.getRangeAt(0).getBoundingClientRect() : undefined
  const caret = range?.height ? range : field.getBoundingClientRect()
  // 仅调整内部滚动容器，避免 scrollIntoView 再次把整个 WebView 推离可视区域。
  for (let parent = field.parentElement; parent; parent = parent.parentElement) {
    if (!/^(auto|scroll)$/.test(getComputedStyle(parent).overflowY) || parent.scrollHeight <= parent.clientHeight) continue
    const bounds = parent.getBoundingClientRect()
    if (caret.height > bounds.height - 24) break
    if (caret.bottom > bounds.bottom - 12) parent.scrollTop += caret.bottom - bounds.bottom + 12
    else if (caret.top < bounds.top + 12) parent.scrollTop -= bounds.top + 12 - caret.top
    break
  }
}
