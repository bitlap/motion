import { filename, type Entry } from './catalog'
import { storeFile } from './storage'

// 拖放回调结束后浏览器会清空 DataTransfer，先同步捕获每个入口。
export function captureDrop(data: DataTransfer) {
  const items = Array.from(data.items).filter(i => i.kind === 'file')
  if (!items.length) return Array.from(data.files)
  return items.map(i => i.webkitGetAsEntry?.() ?? i.getAsFile())
}

export async function importDrop(roots: ReturnType<typeof captureDrop>, progress: (name: string) => void) {
  const entries: Entry[] = []
  async function visit(item: FileSystemEntry | File | null, parent: string[]) {
    if (!item || parent.length >= 256) throw new Error('文件记录无效')
    const name = filename(item.name)
    if ('isDirectory' in item && item.isDirectory) {
      const path = [...parent, name]
      entries.push({ path, id: null, size: 0 })
      const reader = (item as FileSystemDirectoryEntry).createReader()
      // Chromium 每次最多返回一批，直到返回空数组才算结束。
      for (;;) {
        const children = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject))
        if (!children.length) break
        for (const child of children) await visit(child, path)
      }
    } else {
      const file = 'isFile' in item
        ? await new Promise<File>((resolve, reject) => (item as FileSystemFileEntry).file(resolve, reject))
        : item
      progress(name)
      const { id, asset } = await storeFile(file)
      const path = !parent.length && file.webkitRelativePath ? file.webkitRelativePath.split('/') : [...parent, name]
      entries.push({ path, id, ...asset })
    }
  }
  for (const root of roots) await visit(root, [])
  return entries
}
