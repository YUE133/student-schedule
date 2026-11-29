import type { Grid } from './types'

/**
 * HTML 表格 → 网格。
 *
 * Word（走 mammoth 转 HTML）和「教务系统把 HTML 表格改名成 .xls」（很常见）两条路
 * 都汇到这里，表格解析只写一遍。
 */

/** 这些标签一出现就代表「换了一行」，不还原的话课程名、教师、周次会被挤成一坨 */
const LINE_BREAK_TAGS = new Set(['P', 'DIV', 'BR', 'LI', 'TR', 'H1', 'H2', 'H3', 'H4'])

/** 取一个单元格的文字，把段落与 <br> 还原成换行 */
function cellText(cell: Element): string {
  const parts: string[] = []

  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      parts.push(node.nodeValue ?? '')
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const el = node as Element
    for (const child of Array.from(el.childNodes)) walk(child)
    if (LINE_BREAK_TAGS.has(el.tagName)) parts.push('\n')
  }

  walk(cell)

  return parts
    .join('')
    .split('\n')
    .map(line => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
}

/** 表格的格子数，用来在多张表里挑课表那张 */
function cellCount(t: HTMLTableElement): number {
  let n = 0
  for (const row of Array.from(t.rows)) n += row.cells.length
  return n
}

/**
 * `<table>` → 网格。
 *
 * 合并列按 `colspan` 占位、合并行按 `rowspan` 铺满 —— 合并是文档里的**权威结构**，
 * 不是猜的：一个格子跨了两行就说明这门课占两个节次，不铺满就会丢掉。
 */
export function tableToGrid(table: HTMLTableElement): Grid {
  const grid: Grid = []
  const occupied: boolean[][] = []

  // 用 table.rows / tr.cells 而不是 querySelectorAll：
  // 后者会把嵌在格子里的子表格的行也算进来，行数凭空翻倍
  for (let r = 0; r < table.rows.length; r++) {
    if (!grid[r]) grid[r] = []
    if (!occupied[r]) occupied[r] = []

    let c = 0
    for (const cell of Array.from(table.rows[r].cells)) {
      while (occupied[r][c]) c += 1 // 跳过被上方 rowspan 占掉的位

      const rowSpan = cell.rowSpan > 0 ? cell.rowSpan : 1
      const colSpan = cell.colSpan > 0 ? cell.colSpan : 1
      const text = cellText(cell)

      for (let dr = 0; dr < rowSpan; dr++) {
        for (let dc = 0; dc < colSpan; dc++) {
          const rr = r + dr
          const cc = c + dc
          if (!grid[rr]) grid[rr] = []
          if (!occupied[rr]) occupied[rr] = []
          occupied[rr][cc] = true
          grid[rr][cc] = text
        }
      }
      c += colSpan
    }
  }

  const width = grid.reduce((m, row) => Math.max(m, row.length), 0)
  return grid.map(row => Array.from({ length: width }, (_, i) => row[i] ?? ''))
}

/** 一段 HTML 里最重要的那张表 → 网格；一张表都没有则返回 null */
export function gridFromHtmlText(html: string): Grid | null {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const tables = Array.from(doc.querySelectorAll('table'))
  if (!tables.length) return null

  const best = tables.sort((a, b) => cellCount(b) - cellCount(a))[0]
  return tableToGrid(best)
}
