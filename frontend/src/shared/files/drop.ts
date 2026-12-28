import { filename, type Entry } from './catalog'
import { MAX_FILE } from './parts'
import { storeFile } from './storage'

// 拖放回调结束后浏览器会清空 DataTransfer，先同步捕获每个入口。
export function captureDrop(data: DataTransfer) {
  const items = Array.from(data.items).filter(i => i.kind === 'file')
  if (!items.length) return Array.from(data.files)
  return items.map(i => i.webkitGetAsEntry?.() ?? i.getAsFile())
}

export async function importDrop(roots: ReturnType<typeof captureDrop>, progress: (name: string) => void,
  confirm: (count: number, bytes: number) => Promise<boolean>) {
  const plan: { path: string[]; file?: File }[] = []
  let count = 0
  let bytes = 0
  let folder = false
  async function visit(item: FileSystemEntry | File | null, parent: string[]) {
    if (plan.length >= 100_000) throw new Error('请分批导入文件夹')
    if (!item || parent.length >= 256) throw new Error('文件记录无效')
    const name = filename(item.name)
    if ('isDirectory' in item && item.isDirectory) {
      const path = [...parent, name]
      folder = true
      plan.push({ path })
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
      if (file.size > MAX_FILE) throw new Error('单个文件不能超过 1 GB')
      count++
      bytes += file.size
      if (file.webkitRelativePath) folder = true
      const path = !parent.length && file.webkitRelativePath ? file.webkitRelativePath.split('/') : [...parent, name]
      plan.push({ path, file })
    }
  }
  for (const root of roots) await visit(root, [])
  // 与桌面选择器保持一致，统计整批原始大小，用户确认后才开始读取和写入文件内容。
  if (folder && (count > 500 || bytes > MAX_FILE) && !await confirm(count, bytes)) return []
  const entries: Entry[] = []
  for (const { path, file } of plan) {
    if (!file) entries.push({ path, id: null, size: 0 })
    else {
      progress(file.name)
      const { id, asset } = await storeFile(file)
      entries.push({ path, id, ...asset })
    }
  }
  return entries
}
