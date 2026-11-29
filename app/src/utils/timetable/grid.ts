import type { Grid, ParsedCourse } from './types'
import { parseWeekdayLabel, parsePeriodLabel } from './cn'
import { parseCell } from './cell'
import { formatRanges } from '@/utils/weeks'

/**
 * 网格解析：把「表格」变成「课程列表」。
 *
 * 三种文档格式的读取方式各不相同，但读到这一步都已经变成 `string[][]`，
 * 所以课表长什么样、课程格怎么排版，这些规则**只写这一遍**。
 */

export interface GridParseResult {
  courses: ParsedCourse[]
  /** 需要告诉用户的话（没找到表格、走了兜底之类）。正常解析时不产生 */
  notes: string[]
}

/** 表头行要在前几行里找，太靠后就不像课表了 */
const HEADER_SCAN_ROWS = 10

/** 这张表里有没有课表表头 —— 用来在多张工作表里挑对那一张 */
export function hasTimetableHeader(grid: Grid): boolean {
  return findHeader(grid) !== null
}

/** 一行里认出这么多个星期几，才认它是表头 */
const HEADER_MIN_HITS = 3

/** 表格里取格子，行长短不一时补空 */
function at(grid: Grid, r: number, c: number): string {
  const row = grid[r]
  if (!row) return ''
  return (row[c] ?? '').toString()
}

/** 找出表头行，并给出「列号 → 星期几」的映射 */
function findHeader(grid: Grid): { row: number; cols: Map<number, number> } | null {
  const limit = Math.min(grid.length, HEADER_SCAN_ROWS)

  for (let r = 0; r < limit; r++) {
    const cols = new Map<number, number>()
    const row = grid[r] ?? []
    for (let c = 0; c < row.length; c++) {
      const wd = parseWeekdayLabel((row[c] ?? '').toString())
      if (wd) cols.set(c, wd)
    }
    if (cols.size >= HEADER_MIN_HITS) return { row: r, cols }
  }
  return null
}

/**
 * 每行的节次。
 *
 * 只扫**星期列左边**的格子 —— 课程格里也写着 `[01-02节]`，
 * 一旦扫进去就会把课自己的节次误当成行节次。
 */
function rowPeriods(grid: Grid, headerRow: number, firstCol: number): Map<number, [number, number]> {
  const out = new Map<number, [number, number]>()
  let carry: [number, number] | null = null

  for (let r = headerRow + 1; r < grid.length; r++) {
    let found: [number, number] | null = null
    for (let c = 0; c < firstCol; c++) {
      const p = parsePeriodLabel(at(grid, r, c))
      if (p) {
        found = p
        break
      }
    }
    // 合并单元格只在左上角存值，下面几行会是空的 —— 沿用上一行的节次
    if (found) carry = found
    if (carry) out.set(r, carry)
  }
  return out
}

function dedupeKey(c: ParsedCourse): string {
  return [
    c.title, c.weekday, c.startPeriod, c.endPeriod,
    // 走 formatRanges 而不是把数组 join 起来：它顺带做规范化，
    // `[[1,8],[9,10]]` 与 `[[1,10]]` 会得到同一个键（两者本来就是同一集合）
    formatRanges(c.weekRanges), c.weekType,
  ].join('|')
}

/** 同一门课在多个格子里重复出现时，留下信息最全的那条 */
function richness(c: ParsedCourse): number {
  return (c.teacher !== '待定' ? 1 : 0) + (c.place !== '待定' ? 1 : 0) + c.confidence
}

function dedupe(list: ParsedCourse[]): ParsedCourse[] {
  const best = new Map<string, ParsedCourse>()
  for (const c of list) {
    const k = dedupeKey(c)
    const prev = best.get(k)
    if (!prev || richness(c) > richness(prev)) best.set(k, c)
  }
  return [...best.values()]
}

/**
 * 课表的读法顺序：**星期优先**（周一→周日 = 周 1~7），同一天内按节次先后。
 *
 * 网格扫出来的天然顺序是「按节次档分组」（先扫第一行、再扫第二行…），
 * 直接摆到核对页上就是乱的 —— 周一 5-6 节的课会排在周二 1-2 节后面。
 *
 * ⚠️ **这里只比到节次为止，故意不加课名兜底**：同一天同一节次有多门课时，
 *    保持扫描出来的先后（`Array.prototype.sort` 自 ES2019 起是稳定排序）。
 *    加了中文课名比大小的话，JS 的 `localeCompare` 走拼音、Python 走码点，
 *    `_对课表.py` 的逐字段对账会凭空对不上。
 */
export function byWeekdayThenPeriod(a: ParsedCourse, b: ParsedCourse): number {
  return a.weekday - b.weekday || a.startPeriod - b.startPeriod || a.endPeriod - b.endPeriod
}

/** 兜底：表格认出来了，但一格都没解析成课程 —— 把每格首行当课程名收着，交给人核对 */
function salvage(grid: Grid, headerRow: number, cols: Map<number, number>, periods: Map<number, [number, number]>): ParsedCourse[] {
  const out: ParsedCourse[] = []

  for (let r = headerRow + 1; r < grid.length; r++) {
    const p = periods.get(r)
    if (!p) continue

    for (const [c, weekday] of cols) {
      const text = at(grid, r, c).trim()
      if (!text) continue
      const first = text.split(/\r?\n/).map(s => s.trim()).find(Boolean)
      if (!first) continue

      out.push({
        title: first.slice(0, 40),
        teacher: '待定',
        place: '待定',
        weekday,
        startPeriod: p[0],
        endPeriod: p[1],
        weekRanges: [[1, 18]],
        weekType: 'all',
        confidence: 0.3,
      })
    }
  }
  return out
}

/** 解析一张表。这是三种文档格式最终都会走到的地方 */
export function parseGrid(grid: Grid): GridParseResult {
  const header = findHeader(grid)
  if (!header) {
    return {
      courses: [],
      notes: ['没能在这份文件里找到课表表格（没有含「星期一…星期日」的表头行）。请确认这是教务系统导出的课表，也可以改用图片识别。'],
    }
  }

  const firstCol = Math.min(...header.cols.keys())
  const periods = rowPeriods(grid, header.row, firstCol)

  const raw: ParsedCourse[] = []
  for (let r = header.row + 1; r < grid.length; r++) {
    const p = periods.get(r)
    if (!p) continue

    for (const [c, weekday] of header.cols) {
      const text = at(grid, r, c).trim()
      if (!text) continue
      raw.push(...parseCell(text, { weekday, startPeriod: p[0], endPeriod: p[1] }))
    }
  }

  const courses = dedupe(raw).sort(byWeekdayThenPeriod)
  if (courses.length) return { courses, notes: [] }

  const rescued = dedupe(salvage(grid, header.row, header.cols, periods)).sort(byWeekdayThenPeriod)
  if (rescued.length) {
    return {
      courses: rescued,
      notes: ['找到了表格，但没能认出课程的具体信息。已把每格的第一行当作课程名，请在下一步逐条核对。'],
    }
  }

  return {
    courses: [],
    notes: ['表格是空的，没有读到任何课程。'],
  }
}
