import { invoke, addPluginListener } from '@tauri-apps/api/core'
import { isIOS } from '../runtime'

export async function shareFile(blob: Blob, filename: string): Promise<boolean> {
  const result = await invoke<{ shared: boolean }>('plugin:motion-mobile|share_file',
    new Uint8Array(await blob.arrayBuffer()), { headers: { 'x-motion-filename': encodeURIComponent(filename) } })
  return result.shared
}

export const finishBackgroundSave = () => invoke<void>('plugin:motion-mobile|finish_save')
export const printDocument = () => invoke<void>('plugin:motion-mobile|print_document')

export async function listenLifecycle(callback: (active: boolean) => void) {
  if (!isIOS) return () => undefined
  const listener = await addPluginListener<{ state: 'active' | 'inactive' }>('motion-mobile', 'lifecycle', event => callback(event.state === 'active'))
  return () => { void listener.unregister() }
}
