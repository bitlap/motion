import { invoke } from '@tauri-apps/api/core'
import { isAndroid } from './runtime'

const chunkSize = 192 * 1024
let queue = Promise.resolve()

// Android 走 postMessage。每次传输只序列化一个分块，附件导入与后台同步不能交叉覆盖。
function encode(bytes: Uint8Array) {
  let text = ''
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(text)
}

export function invokeBinary<T = void>(command: string, bytes: Uint8Array, headers: Record<string, string>): Promise<T> {
  if (!isAndroid) return invoke<T>(command, new Uint8Array(bytes), { headers })
  if (bytes.length > 256 * 1024 * 1024) return Promise.reject(new Error('文件超过 256 MB，请分批导入'))
  const task = queue.then(async () => {
    // 真机通过局域网开发服务器加载时，WebView 可能不提供 randomUUID。
    const transfer = crypto.getRandomValues(new Uint32Array(4)).join('-')
    // 空文件也发送首块以清除上次被中断的传输。
    for (let offset = 0; offset < Math.max(bytes.length, 1); offset += chunkSize) {
      const data = encode(bytes.subarray(offset, offset + chunkSize))
      await invoke('android_transfer_chunk', { id: transfer, offset, data })
    }
    return invoke<T>(command, { transfer, length: bytes.length }, { headers })
  })
  queue = task.then(() => undefined, () => undefined)
  return task
}
