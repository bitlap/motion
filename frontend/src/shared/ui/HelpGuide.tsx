import { useState } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { useTranslation } from '../i18n'
import { openProjectURL } from '../../platform/links'
import './help-guide.css'

// 随应用打包的共享帮助，桌面、App 和独立关于窗口均可离线阅读。
const topics = [
  { title: "开始使用", paragraphs: [
    "在侧栏选择工作空间，通过「+」新建页面。编辑会自动保存到本机，离线也能继续使用。",
    "输入 / 或点击「插入」添加标题、表格、附件和画板。已有画板通过「编辑画板」打开。",
    "桌面可用右键打开操作菜单；手机点页面、内容块或画板的「…」使用相应功能。",
    "在「设置 → 通用」选择语言和主题，默认跟随系统。手机工具栏和页面菜单提供撤销、重做、文字格式、页内查找及历史版本。",
    "画板顶部「…」提供多选、复制粘贴、尺寸与位置等操作；看板卡片的「…」可以移动分组。手机页面右上角「…」还可在新标签打开页面并调整外观。",
    "普通表格可拖选区域、复制粘贴并批量插入行列；触屏工具栏的「…」提供与右键相同的操作。桌面使用 ⌘K / Ctrl+K 搜索资料库，⌘F / Ctrl+F 查找当前页面。",
  ] },
  { title: "本机保存、云同步与备份", paragraphs: [
    "本机保存完成不代表已经上传。原生应用在「设置 → 云同步」连接服务，并可点击「立即同步」检查结果。Web 预览使用浏览器本地资料，通过备份迁移。",
    "编辑页显示同步状态和本次连接期间最近一次完整成功同步的时间；失败或待同步时保留上次时间。重启应用或更换连接后，时间从下一次成功同步开始记录。",
    "「已写入 iCloud」表示资料已交给系统，其他设备可能尚未收到。请在另一台设备打开应用并检查同步结果；iOS 不保证持续后台同步。",
    "同步会传播修改和删除，不能代替独立备份。重要操作前，请在「导入与导出」导出当前空间的 Motion 备份 ZIP。",
  ] },
  { title: "连接或切换同步源", paragraphs: [
    "macOS 和 iOS 的正式签名应用支持 iCloud：在系统中登录 Apple 账户，开启 iCloud 云盘，并在 Motion 的云同步设置中连接。Windows 使用 COS 或 S3。",
    "COS / S3 的设备必须使用相同服务、存储桶及目录等目标配置；访问密钥仅在当前应用进程中有效，退出后需要重新填写。不要将密钥发到问题反馈中。",
    "本机尚有未保存编辑、保存失败或正在同步时，先等待完成或解决错误，再切换连接。断开连接会保留本机和云端资料，不会取消已记录的删除操作。",
    "切换同步源不会自动迁移旧云端独有的资料；新目标的资料在后续同步时比较和合并。已记录的空间删除也会传播到以后连接的目标。",
  ] },
  { title: "删除页面、回收站与工作空间", paragraphs: [
    "页面的「移入回收站」会同步到其他设备，可以从回收站恢复。恢复位置已有同名文档时，可取消、覆盖并恢复，或保留冲突副本。覆盖会把现有文档移入回收站。",
    "「永久删除」和「清空回收站」不能通过应用撤销。应用会保留删除记录，防止旧设备把同一文档重新带回来；另一端未见过的修改可能作为文档冲突副本保留。",
    "只有自定义工作空间可以删除，默认空间不能手动删除。输入完整空间名称确认后，会删除整个空间，包括工作台、页面和回收站，不要求先清空内容。",
    "空间删除先在本机生效，联网同步后传播到其他设备和新设备。离线设备收到删除前仍可能显示旧空间；删除与编辑并发时，修改会保留到默认空间的「恢复的文档」中，不重建整个空间。",
    "同步删除只表示最新同步状态中已移除内容。云端历史快照和附件可能仍保留，本功能不提供云端文件彻底擦除。",
  ] },
  { title: "冲突、升级与失败重试", paragraphs: [
    "不同文档的改动可自动合并。同一文档的冲突在云同步设置中选择「保留两份并继续」，随后检查标为「同步冲突」的文档，确认需要的内容后再整理。",
    "空间删除产生的并发修改请到默认空间的「恢复的文档」检查。应用会先保存恢复内容再移除原空间；保存或上传失败时保留删除记录，可处理错误后重试。",
    "使用同步删除前，请先升级所有参与同步的设备。旧版应用无法处理新的删除记录，读到后会停止同步；旧版本仅在本机删除的空间不会自动转成全设备删除。",
    "没有足够历史信息判断内容是否为旧版本时，会保守保留不同内容的副本。检查副本后再删除，不要仅凭名称相同判断资料重复。",
    "不要直接在「文件」应用或存储桶中删除同步对象来代替应用内删除。手动移除云端记录后，「立即同步」可能从本机重新上传资料。",
  ] },
  { title: "导入、导出与资料迁移", paragraphs: [
    "「导入与导出」支持 Motion 备份、Notion Markdown & CSV、飞书、XLSX 和 CSV。XLSX 的每张工作表成为普通表格页面；公式使用文件中保存的结果，不会重新计算。",
    "页面右上角「… → 导出」支持 Markdown 和 PDF；表格可导出 CSV。手机通过系统分享面板存储到文件或分享给其他应用，取消不会算作导出成功。",
    "Motion 备份 ZIP 只包含当前空间；有多个空间时请分别备份。恢复备份会替换当前空间，恢复旧备份可能带回以前删除的内容，请先备份现有资料并检查同步连接。",
    "macOS 商店版默认使用独立沙盒，不会自动读取 DMG 版资料。切换渠道前，请分别备份所有空间，再在新渠道导入；两个版本不要同时运行。",
    "默认资料库保存在应用数据目录，iOS 和 macOS 商店版使用沙盒。旧默认文稿资料库会在校验并切换后备份到应用数据目录，再清理旧库。",
    "卸载应用可能删除本机资料。桌面可在通用设置手动更改资料目录，手动操作会保留原目录；手机通过导入、导出转移资料。",
  ] },
  { title: "更新与问题反馈", paragraphs: [
    "从 GitHub 安装的桌面版在「设置 → 通用 → 软件更新」检查更新；macOS 和 iOS 的商店版通过 TestFlight 或 App Store 更新。在线文档跟随主分支，安装版本的功能以对应发布说明为准。",
    "反馈问题时请提供版本、系统、操作步骤和错误提示。界面问题可附截图；不要公开访问密钥、Apple 账户、签名信息或私人文档。",
  ] },
] as const

export function HelpGuide() {
  const t = useTranslation()
  const [error, setError] = useState(false)
  const links = [
    ['在线使用指南（中文）', 'https://github.com/bitlap/motion/blob/master/docs/usage.md'],
    ['在线同步说明（中文）', 'https://github.com/bitlap/motion/blob/master/docs/sync.md'],
    ['版本发布说明', 'https://github.com/bitlap/motion/releases'],
  ] as const
  return <div className="help-guide">
    <p className="help-intro">{t('本指南随应用提供，无需联网。展开主题查看说明；在线详细文档目前为中文。')}</p>
    {topics.map(({ title, paragraphs }) => <details className="help-topic" key={title}>
      <summary>{t(title)}</summary>
      <div>{paragraphs.map(paragraph => <p key={paragraph}>{t(paragraph)}</p>)}</div>
    </details>)}
    <nav className="help-links" aria-label={t('使用帮助')}>
      {links.map(([label, url]) => <button type="button" className="app-info-link" key={url} onClick={() => {
        setError(false)
        void openProjectURL(url).catch(() => setError(true))
      }}>{t(label)}<ArrowUpRight size={15} aria-hidden="true" /></button>)}
    </nav>
    {error && <p role="alert" className="form-error">{t('无法打开链接')}</p>}
  </div>
}
