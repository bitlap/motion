type Delimiter = ',' | '\t'

/** CSV and spreadsheet clipboard text use doubled quotes inside a quoted field. */
export function parseDelimited(text: string, delimiter: Delimiter, maxGridCells = Infinity): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  let recordStarted = false
  let width = 0
  function finishRow() {
    width = Math.max(width, row.length + 1)
    if ((rows.length + 1) * width > maxGridCells) throw new Error('表格太大，请拆分后导入')
    row.push(field)
    rows.push(row)
    row = []
    field = ''
    recordStarted = false
  }
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (quoted) {
      if (char !== '"') field += char
      else if (text[index + 1] === '"') { field += '"'; index++ }
      else quoted = false
    } else if (char === delimiter) {
      if ((rows.length + 1) * (row.length + 2) > maxGridCells) throw new Error('表格太大，请拆分后导入')
      row.push(field)
      field = ''
      recordStarted = true
    } else if (char === '\r' || char === '\n') {
      if (char === '\r' && text[index + 1] === '\n') index++
      finishRow()
    } else {
      if (char === '"' && field.length === 0) quoted = true
      else field += char
      recordStarted = true
    }
  }
  if (quoted) throw new Error('CSV 有未闭合的引号')
  if (recordStarted) finishRow()
  return rows
}

export function writeDelimited(grid: readonly (readonly string[])[], delimiter: Delimiter): string {
  return grid.map(row => row.map(value => {
    if (delimiter === ',' || /["\t\r\n]/.test(value) || (!value && row.length === 1)) {
      return '"' + value.replaceAll('"', '""') + '"'
    }
    return value
  }).join(delimiter)).join(delimiter === ',' ? '\r\n' : '\n')
}
