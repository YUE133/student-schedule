import type { WorkBook, WorkSheet } from 'xlsx'
import type { ExtractResult, Grid, OnStep } from './types'
import { TimetableParseError } from './types'
import { hasTimetableHeader } from './grid'
import { gridFromHtmlText } from './html'

/**
 * Excel → 网格。
 *
 * 不走 `sheet_to_json`：它带 `{header:1}` 时会裁掉前导空行，行号就和 `!merges`
 * 的坐标错位了，合并单元格铺不对；而且它的 TS 重载在 `strict` 下容易推断成
 * `unknown[]`。按 `!ref` 逐格读既可控，又天然和坐标对齐。
 */

type XlsxNS = typeof import('xlsx')

/** 教务系统常把 HTML 表格改名成 .xls 直接下发，这种文件得按 HTML 解 */
function gridFromFakeXls(buf: ArrayBuffer): Grid {
  let text = new TextDecoder('utf-8').decode(buf)
  // UTF-8 解出替换字符，说明它其实是 GBK 的（国产教务系统常见）
  if (text.slice(0, 2000).includes('�')) {
    try {
      text = new TextDecoder('gbk').decode(buf)
    } catch {
      /* 浏览器不支持 gbk 就用上面那份，至少能读出英文和数字 */
    }
  }
  return gridFromHtmlText(text) ?? []
}

/** 一张工作表 → 网格 */
function sheetToGrid(X: XlsxNS, ws: WorkSheet, notes: string[]): Grid {
  const ref = ws['!ref']
  if (!ref) return []

  const range = X.utils.decode_range(ref)
  const rows = range.e.r - range.s.r + 1
  const cols = range.e.c - range.s.c + 1
  const grid: Grid = []
  let dateHits = 0

  for (let r = 0; r < rows; r++) {
    const row: string[] = new Array(cols).fill('')
    for (let c = 0; c < cols; c++) {
      const cell = ws[X.utils.encode_cell({ r: r + range.s.r, c: c + range.s.c })] as
        | { t?: string; v?: unknown; w?: string; z?: string }
        | undefined
      if (!cell) continue

      // Excel 会把「1-2」这种节次自动当成日期存成序列号，格式化出来是「1月2日」。
      // 用 SSF.parse_date_code 拿纯数值还原成 1-2；千万不要 new Date(序列号…)，
      // 那会因为时区差一天。
      if (
        cell.t === 'n' &&
        typeof cell.v === 'number' &&
        typeof cell.z === 'string' &&
        /[ymdhs]/i.test(cell.z)
      ) {
        const d = X.SSF.parse_date_code(cell.v)
        if (d) {
          row[c] = `${d.m}-${d.d}`
          dateHits += 1
          continue
        }
      }

      row[c] = cell.w != null ? cell.w : cell.v == null ? '' : String(cell.v)
    }
    grid[r] = row
  }

  // 合并单元格只在左上角存值 —— 把它铺满整块，否则合并区里的课会凭空少掉
  for (const m of ws['!merges'] ?? []) {
    const v = grid[m.s.r - range.s.r]?.[m.s.c - range.s.c]
    if (!v) continue
    for (let r = m.s.r; r <= m.e.r; r++) {
      for (let c = m.s.c; c <= m.e.c; c++) {
        const rr = r - range.s.r
        const cc = c - range.s.c
        if (grid[rr] && cc < cols) grid[rr][cc] = v
      }
    }
  }

  if (dateHits) {
    notes.push(`有 ${dateHits} 处内容被 Excel 自动认成了日期，已尽量还原，请重点核对节次`)
  }
  return grid
}

export async function gridFromXlsx(file: File, onStep: OnStep): Promise<ExtractResult> {
  onStep('正在读取表格文件…', 25)
  const buf = await file.arrayBuffer()

  const head = new TextDecoder('utf-8').decode(new Uint8Array(buf.slice(0, 512)))
  if (/<html|<table/i.test(head)) {
    onStep('正在解析网页格式的课表…', 60)
    return { grid: gridFromFakeXls(buf), notes: ['这个文件其实是网页表格（教务系统常见），已按表格解析'] }
  }

  const XLSX = await import('xlsx')

  let wb: WorkBook
  try {
    wb = XLSX.read(buf, { type: 'array' })
  } catch {
    throw new TimetableParseError(
      '这个表格文件打不开。如果是从教务系统直接下载的，试试用 Excel 打开后「另存为 .xlsx」再上传。',
    )
  }

  onStep('正在定位课表工作表…', 60)

  // 教务系统的工作簿常有好几张表（封面、说明、课表），优先挑真正有课表表头的那张，
  // 都不像就退回第一张有内容的
  let fallback: { name: string; grid: Grid; notes: string[] } | null = null

  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name]
    if (!ws) continue
    const notes: string[] = []
    const grid = sheetToGrid(XLSX, ws, notes)
    if (!grid.some(r => r.some(c => c.trim()))) continue
    if (hasTimetableHeader(grid)) {
      const extra = wb.SheetNames.length > 1 ? [`这个文件有 ${wb.SheetNames.length} 张工作表，已读取「${name}」`] : []
      return { grid, notes: [...extra, ...notes] }
    }
    if (!fallback) fallback = { name, grid, notes }
  }

  if (fallback) return { grid: fallback.grid, notes: fallback.notes }
  return { grid: [], notes: [] }
}
