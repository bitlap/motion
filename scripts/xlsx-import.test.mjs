import assert from 'node:assert/strict'
import { execFile, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { build } from 'esbuild'
import { strToU8, zipSync } from 'fflate'

const chrome = [
  process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  process.env.PROGRAMFILES && join(process.env.PROGRAMFILES, 'Google/Chrome/Application/chrome.exe'),
].find(path => path && existsSync(path))

const sheetNs = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const docRel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const packageRel = 'http://schemas.openxmlformats.org/package/2006/relationships'
const worksheet = xml => `<worksheet xmlns="${sheetNs}"><sheetData>${xml}</sheetData></worksheet>`
const rels = entries => `<Relationships xmlns="${packageRel}">${entries.map(([id, type, path]) =>
  `<Relationship Id="${id}" Type="${docRel}/${type}" Target="${path}"/>`).join('')}</Relationships>`

// Worksheet names, sheetIds and ZIP order deliberately do not identify their part names.
function workbook(date1904 = false) {
  const types = { 'workbook.xml': 'sheet.main', 'worksheets/b.xml': 'worksheet', 'worksheets/a.xml': 'worksheet',
    'styles.xml': 'styles', 'sharedStrings.xml': 'sharedStrings' }
  const parts = {
    '[Content_Types].xml': `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>${Object.entries(types).map(([path, type]) =>
        `<Override PartName="/xl/${path}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${type}+xml"/>`).join('')}</Types>`,
    '_rels/.rels': rels([['r1', 'officeDocument', 'xl/workbook.xml']]),
    'xl/workbook.xml': `<workbook xmlns="${sheetNs}" xmlns:r="${docRel}"><workbookPr date1904="${date1904 ? 1 : 0}"/><sheets>
      <sheet name="订单" sheetId="5" r:id="detail"/><sheet name="汇总" sheetId="7" r:id="summary"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': rels([['summary', 'worksheet', 'worksheets/a.xml'], ['detail', 'worksheet', 'worksheets/b.xml'],
      ['strings', 'sharedStrings', 'sharedStrings.xml'], ['style', 'styles', 'styles.xml']]),
    'xl/sharedStrings.xml': `<sst xmlns="${sheetNs}"><si><r><t>00</t></r><r><t>123</t></r></si></sst>`,
    'xl/styles.xml': `<styleSheet xmlns="${sheetNs}"><numFmts count="1"><numFmt numFmtId="164" formatCode="00000"/></numFmts>
      <cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="14" applyNumberFormat="1"/><xf numFmtId="164" applyNumberFormat="1"/></cellXfs></styleSheet>`,
    'xl/worksheets/a.xml': worksheet('<row r="1"><c r="A1" t="inlineStr"><is><t>合计</t></is></c><c r="B1"><f>SUM(1,2)</f><v>3</v></c></row>'),
    'xl/worksheets/b.xml': worksheet(`<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t xml:space="preserve"> 甲&amp;乙&#10;次行 </t></is></c></row>
      <row r="3"><c r="A3" s="1"><v>${date1904 ? 1 : 45292}</v></c><c r="B3" t="b"><v>1</v></c><c r="C3"><f>3+4</f><v>7</v></c></row>
      <row r="4"><c r="A4"><f>SUM(2,3)</f></c><c r="B4" s="2"><v>17</v></c></row>`),
  }
  return Buffer.from(zipSync(Object.fromEntries(Object.entries(parts).map(([path, xml]) => [path, strToU8(xml)])))).toString('base64')
}

test('XLSX 导入按清单顺序建立普通表格，保留单元格值并识别日期系统', {
  skip: !chrome && 'Set CHROME_PATH to a Chromium executable to run the browser import test.',
}, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'motion-xlsx-regression-'))
  try {
    const standard = workbook()
    const { outputFiles } = await build({
      stdin: { resolveDir: process.cwd(), contents: `
        import { importArchive } from './frontend/src/shared/data/archive/archive'
        import { sheetValues } from './frontend/src/shared/sheet/sheet'
        async function load(encoded) {
          const bytes = Uint8Array.from(atob(encoded), char => char.charCodeAt(0))
          const result = await importArchive(new File([bytes], '账目.xlsx'))
          return { pages: result.pages.map(p => ({ title: p.title, id: p.id, sheet: p.sheet, rows: sheetValues(p.blocks[0]) })), warnings: result.warnings }
        }
        const fixtures = ${JSON.stringify([standard, workbook(true), standard])}
        ;(async () => {
          const results = []
          for (const fixture of fixtures) results.push(await load(fixture))
          return results
        })().then(report, error => report({ error: String(error) }))
        function report(data) {
          const bytes = new TextEncoder().encode(JSON.stringify(data))
          document.getElementById('result').textContent = btoa(String.fromCharCode(...bytes))
        }` }, bundle: true, format: 'iife', write: false, platform: 'browser', define: { 'import.meta.env.VITE_MOTION_PLATFORM': '""' },
    })
    const html = join(dir, 'check.html')
    await writeFile(join(dir, 'check.js'), outputFiles[0].contents)
    await writeFile(html, '<meta charset="utf-8"><pre id="result"></pre><script src="check.js"></script>')
    const flags = ['--headless=new', '--no-first-run', '--disable-extensions',
      '--user-data-dir=' + join(dir, 'profile'), '--dump-dom', '--virtual-time-budget=20000', pathToFileURL(html).href]
    // 按硬件选择 Chrome 架构，兼容 Intel 和 Rosetta 下运行的 Node。
    const mac = process.platform === 'darwin'
    const arm = mac && (process.arch === 'arm64' || spawnSync('/usr/sbin/sysctl', ['-in', 'hw.optional.arm64'], { encoding: 'utf8' }).stdout?.trim() === '1')
    const { stdout } = await promisify(execFile)(mac ? '/usr/bin/arch' : chrome,
      mac ? [arm ? '-arm64' : '-x86_64', chrome, ...flags] : flags, { timeout: 60000, maxBuffer: 2 * 1024 * 1024 })
    const match = stdout.match(/<pre id="result">([A-Za-z0-9+/=]+)<\/pre>/)
    assert.ok(match, 'Chromium did not finish the import')
    const results = JSON.parse(Buffer.from(match[1], 'base64').toString())
    assert.ok(Array.isArray(results), results.error)
    for (const [index, { pages }] of results.entries()) {
      assert.equal(pages.length, 2)
      assert.ok(pages[0].title.includes('订单') && pages[1].title.includes('汇总'))
      assert.ok(pages.every(page => page.sheet))
      const [first, second] = pages.map(page => page.rows)
      assert.deepEqual(first[0], ['00123', '', ' 甲&乙\n次行 '])
      assert.deepEqual(first[1], ['', '', ''])
      assert.equal(first[2][0], index === 1 ? '1904-01-02' : '2024-01-01')
      assert.equal(first[2][1].toUpperCase(), 'TRUE')
      assert.equal(first[2][2], '7')
      assert.equal(first[3][0], '=SUM(2,3)')
      assert.equal(first[3][1], '00017')
      assert.deepEqual(second, [['合计', '3']])
    }
    assert.deepEqual(results[0].pages.map(p => p.id), results[2].pages.map(p => p.id))
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 })
  }
})
