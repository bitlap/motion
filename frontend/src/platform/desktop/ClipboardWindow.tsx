import { invoke } from '@tauri-apps/api/core'
import { ClipboardCards as Cards } from '../../shared/extensions/clipboard/Cards'
import '../../shared/extensions/extensions.css'
import '../../shared/extensions/clipboard/clipboard.css'
import '../../shared/ui/styles.css'
import '../../shared/ui/theme.css'

function reveal() {
  void invoke('clipboard_ready').catch(console.error)
}

export function ClipboardCards() {
  return <Cards onFirstPaint={reveal} />
}
