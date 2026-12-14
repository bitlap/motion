import { invoke, addPluginListener } from '@tauri-apps/api/core'
import { isMobile } from '../runtime'
import { invokeBinary } from '../binary'

export async function shareFile(blob: Blob, filename: string): Promise<boolean> {
  const result = await invokeBinary<{ shared: boolean }>('plugin:motion-mobile|share_file',
    new Uint8Array(await blob.arrayBuffer()), { 'x-motion-filename': encodeURIComponent(filename) })
  return result.shared
}

export const finishBackgroundSave = () => invoke<void>('plugin:motion-mobile|finish_save')
export const printDocument = () => invoke<void>('plugin:motion-mobile|print_document')

export async function listenLifecycle(callback: (active: boolean) => void) {
  if (!isMobile) return () => undefined
  const listener = await addPluginListener<{ state: 'active' | 'inactive' }>('motion-mobile', 'lifecycle', event => callback(event.state === 'active'))
  return () => { void listener.unregister() }
}
