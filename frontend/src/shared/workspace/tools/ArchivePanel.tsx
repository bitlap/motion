import { useTranslation } from '../../i18n'
import { useRef, useState } from 'react'
import { ArrowUpFromLine, Download } from 'lucide-react'
import { importArchive, type CsvTarget, type ImportResult, type ImportSource } from '../../data/archive/archive'
import type { Workspace } from '../../data/model'
import type { repairNotion } from '../../data/archive/notion-repair'
import { Modal } from '../../ui/primitives'
import { SettingRow } from '../../ui/SettingRow'

export function ArchivePanel({ close, apply, exportBackup, workspace, repair }: {
  workspace: Workspace
  repair: (expected: Workspace, preview: ReturnType<typeof repairNotion>, files: ImportResult['assetFiles']) => Promise<void>
  close: () => void; apply: (result: ImportResult) => Promise<number>; exportBackup: () => Promise<boolean>
}) {
  const t = useTranslation()
  const [result, setResult] = useState<ImportResult>()
  const [source, setSource] = useState<ImportSource>('standard')
  const [file, setFile] = useState<File>()
  const csvFile = file && /\.csv$/i.test(file.name) ? file : undefined
  const workbook = file && /\.xlsx$/i.test(file.name)
  const [csvTarget, setCsvTarget] = useState<CsvTarget>('sheet')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [exporting, setExporting] = useState(false)
  const [exported, setExported] = useState(false)
  const [added, setAdded] = useState<number>()
  const input = useRef<HTMLInputElement>(null)
  const htmlInput = useRef<HTMLInputElement>(null)
  const [preview, setPreview] = useState<{ base: Workspace; result: ReturnType<typeof repairNotion> }>()
  const [repaired, setRepaired] = useState(false)
  async function parse(file: File, target: CsvTarget = 'sheet', html?: File) {
    if (busy || exporting) return
    setBusy(true)
    setPreview(undefined)
    setRepaired(false)
    setFile(file)
    setCsvTarget(target)
    setError('')
    if (!html) setResult(undefined)
    setAdded(undefined)
    try { setResult(await importArchive(file, source, target, html)) }
    catch (failure) { setError(failure instanceof Error ? failure.message : t('无法读取导入文件')) }
    finally { setBusy(false) }
  }
  async function exportSpace() {
    setExporting(true)
    setExported(false)
    setError('')
    try { setExported(await exportBackup()) }
    catch (failure) { setError(failure instanceof Error ? failure.message : typeof failure === 'string' ? failure : t('无法导出备份')) }
    finally { setExporting(false) }
  }

  return <Modal presentation="sheet" fitContent title={t('导入与导出')} className="archive-dialog" dismissDisabled={busy || exporting} close={close}>{dismiss => <>
    <SettingRow label={t('导入来源')} htmlFor="archive-source">
      <select className="archive-source" id="archive-source" value={source} disabled={busy || exporting}
        onChange={event => {
          setSource(event.target.value as ImportSource)
          setPreview(undefined)
          setFile(undefined)
          setResult(undefined)
          setAdded(undefined)
          setError('')
        }}>
        <option value="standard">{t('通用文件、Notion 与 Motion 备份')}</option>
        <option value="feishu">{t('飞书导出文件')}</option>
      </select>
    </SettingRow>
    <input ref={input} type="file" className="visually-hidden" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,.csv,.md,.zip,.motion" aria-label={t('选择导入文件')} disabled={busy || exporting}
      onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void parse(file) }} />
    <button className="drop-zone" disabled={busy || exporting} onClick={() => input.current?.click()}
      onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); if (!busy && event.dataTransfer.files[0]) void parse(event.dataTransfer.files[0]) }}>
      <ArrowUpFromLine size={24} /><strong>{busy ? t('处理中…') : t('导入资料')}</strong>
      <span>{t(source === 'feishu' ? '选择飞书导出的 XLSX、CSV、Markdown 或含附件的 ZIP' : '选择或拖入 XLSX、CSV、MD 或 ZIP 文件')}</span>
    </button>
    {csvFile && <SettingRow label={t('CSV 导入为')} htmlFor="archive-csv-target">
      <select id="archive-csv-target" className="archive-source" value={csvTarget} disabled={busy || exporting || added !== undefined}
        onChange={event => void parse(csvFile, event.target.value as CsvTarget)}>
        <option value="sheet">{t('普通表格')}</option>
        <option value="database">{t('多维表格')}</option>
      </select>
    </SettingRow>}
    <div className="archive-export">
      <SettingRow label={t('导出备份')} description={t('将当前空间和附件打包为 ZIP')}>
        <button type="button" className="soft-button" onClick={() => void exportSpace()} disabled={busy || exporting}>
          <Download size={15} aria-hidden="true" />{exporting ? t('正在导出…') : t('导出 ZIP')}
        </button>
      </SettingRow>
    </div>
    {exported && <p className="settings-feedback" role="status">{t('备份已导出。')}</p>}
    {error && <p className="form-error" role="alert">{t(error)}</p>}
    {result && file && <div className="import-summary">
      <strong>{workbook ? t('{0} · 工作表数量 {1}', file.name, result.pages.length)
        : t('{0} · {1} 个页面，{2} 个附件', file.name, result.pages.length, Object.keys(result.assets).length)}</strong>
      {workbook && <p>{t('每张工作表导入为一个普通表格页面。')}</p>}
      {!csvFile && !workbook && !result.snapshot && <p>{t('已转换 {0} 个内部链接，保留 {1} 个外部链接。', result.localLinks, result.externalLinks)}</p>}
      {result.source === 'feishu' && !result.snapshot && Object.keys(result.assets).length > 0 && <details>
        <summary>{t('附件预览')}</summary>
        <ul>{Object.entries(result.assets).map(([id, asset]) => <li key={id}>{asset.name}</li>)}</ul>
      </details>}
      {result.links.length > 0 && <details>
        <summary>{t('链接预览')}</summary>
        <ul>{result.links.map(link => <li key={JSON.stringify([link.from, link.url])}>
          {link.target ? t('{0} → {1}', link.url, link.target) : link.url} <span>（{link.from}）</span>
        </li>)}</ul>
      </details>}
      {result.notion && added === undefined && <>
        <input ref={htmlInput} type="file" accept=".zip" className="visually-hidden" aria-label={t('选择 Notion HTML 压缩包')}
          onChange={event => { const html = event.target.files?.[0]; event.target.value = ''; if (html) void parse(file, csvTarget, html) }} />
        <SettingRow label={t('Notion 原始布局')} description={result.notion.layouts
          ? t('已匹配 {0} 页', result.notion.layouts.size) : t('可选，使用同一批页面的 HTML 导出包还原分栏、折叠和书签')}>
          <button className="soft-button" disabled={busy || exporting} onClick={() => htmlInput.current?.click()}>{t('选择 HTML 包')}</button>
        </SettingRow>
        {preview && <details>
          <summary>{t('可修复 {0} 页，保留本地编辑，不新增页面。', preview.result.changed.length)}</summary>
          <ul>{preview.result.workspace.pages.filter(p => preview.result.changed.includes(p.id)).map(p => <li key={p.id}>{p.title || t('无标题页')}</li>)}</ul>
        </details>}
      </>}
      {result.snapshot && added === undefined && <p>{t('恢复备份会替换当前空间的内容。')}</p>}
      {added !== undefined && <p>{repaired ? t('已修复 {0} 页。', added) : result.snapshot ? t('备份已恢复。') : t('已新增 {0} 个页面。已有页面保留当前内容。', added)}</p>}
      {result.warnings.length > 0 && <details><summary>{t('{0} 项需要检查', result.warnings.length)}</summary>
        <ul>{result.warnings.map(warning => <li key={warning}>{t(warning)}</li>)}</ul>
      </details>}
    </div>}
    <div className="modal-actions">
      <button className="soft-button" onClick={dismiss} disabled={busy || exporting}>{added === undefined ? t('取消') : t('完成')}</button>
      {result?.notion && added === undefined && <button className="soft-button"
        disabled={busy || exporting || (preview?.base === workspace && !preview.result.changed.length)}
        onClick={async () => {
          setBusy(true)
          setError('')
          try {
            if (preview?.base === workspace) {
              await repair(workspace, preview.result, result.assetFiles)
              setRepaired(true)
              setAdded(preview.result.changed.length)
            } else {
              const { repairNotion } = await import('../../data/archive/notion-repair')
              setPreview({ base: workspace, result: repairNotion(workspace, result.notion!) })
            }
          } catch (failure) { setError(failure instanceof Error ? failure.message : t('无法应用导入')) }
          finally { setBusy(false) }
        }}>{preview?.base === workspace ? t('应用修复') : t('预览增量修复')}</button>}
      {result && added === undefined && <button disabled={busy || exporting} className="primary" onClick={async () => {
        setBusy(true)
        setError('')
        try { setAdded(await apply(result)) }
        catch (failure) { setError(failure instanceof Error ? failure.message : t('无法应用导入')) }
        finally { setBusy(false) }
      }}>{result.snapshot ? t('替换并恢复') : t('导入资料库')}</button>}
    </div>
  </>}</Modal>
}
