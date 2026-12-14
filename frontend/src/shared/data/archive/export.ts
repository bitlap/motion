import { download } from './archive'
import { chooseExportPath, writeExport } from '../storage'
import { shareFile } from '../../../platform/mobile/bridge'
import { isMobile, isDesktop } from '../../../platform/runtime'

// 所有导出入口共用同一平台适配；取消系统面板不计作导出成功。
export async function exportFile(blob: Blob, filename: string, page = false): Promise<boolean> {
  if (isMobile) return shareFile(blob, filename)
  if (isDesktop) {
    const path = await chooseExportPath(filename, page)
    if (!path) return false
    await writeExport(path, blob)
  } else download(blob, filename)
  return true
}
