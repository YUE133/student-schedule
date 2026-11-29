import type { ExtractResult, Grid, OnStep } from './types'
import { TimetableParseError } from './types'
import { parseWeekdayLabel } from './cn'
import { ensurePromiseWithResolvers } from './polyfill'
// 静态引入 worker 的地址：本文件只在用户真选了 PDF 时才被加载，所以这行不进首屏。
// Vite 会把 worker 文件单独产出一份资源，不会把它打进主包。
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

/**
 * PDF → 网格。
 *
 * PDF 里没有「表格」，只有一堆带坐标的文字碎片，所以这里做的事是**还原表格结构**：
 *
 *   1. 逐页抽文字，把 PDF 朝上的 y 轴翻成朝下，多页拼进同一个坐标系；
 *   2. 按 y 把碎片聚成「文字行」；
 *   3. 找表头行（含「星期一…星期日」），记下每个星期列的 x 锚点；
 *   4. 找「第一节 / 第二节…」这些**行标签**，两个标签之间就是一行课；
 *   5. 每个「星期列 × 行标签」交叠的区域，按 y 分行读成单元格文字。
 *
 * 第 4 步是关键：一格里「课程名/教师/周次/地点」在 PDF 里是四行**独立**的文字，
 * 只有先用行标签把它们框进同一个格子，下游那套格子解析才用得上。
 */

interface Piece {
  x: number
  y: number
  h: number
  s: string
}

interface TextLine {
  y: number
  pieces: Piece[]
}

/** 行标签：`第一节`、`第 十 节` 之类 */
const PERIOD_LABEL = /^第\s*[一二三四五六七八九十]+\s*节/

/**
 * 把碎片按 y 聚成文字行，行内按 x 排好。
 *
 * `splitLabels` 打开时，「第一节」这类**行标签**强制独占一行。排版紧的 PDF 里
 * 它可能和表头行落在同一个 y 上（行距小于容差），被并成一行之后 `^第X节` 就再也匹配不上，
 * **整行课会凭空消失** —— 而且没有任何提示，用户只能自己数出来少了课。
 * 只在「找行标签」这一趟打开；读格子内容那一趟用默认值，免得把格子里的文字切碎。
 */
function groupLines(pieces: Piece[], tol: number, splitLabels = false): TextLine[] {
  const lines: TextLine[] = []

  for (const p of [...pieces].sort((a, b) => a.y - b.y)) {
    const last = lines[lines.length - 1]
    const isLabel = splitLabels && PERIOD_LABEL.test(p.s)
    // 上一行本身就是标签行时也不许并入 —— 标签行是边界，不是内容的容器
    const lastIsLabel = splitLabels && !!last?.pieces.some((q) => PERIOD_LABEL.test(q.s))
    if (last && !isLabel && !lastIsLabel && Math.abs(p.y - last.y) <= tol) last.pieces.push(p)
    else lines.push({ y: p.y, pieces: [p] })
  }
  for (const l of lines) l.pieces.sort((a, b) => a.x - b.x)
  return lines
}

/** 一个区域里的碎片 → 单元格文字：先按 y 分行，行内按 x 拼接 */
function readRegion(pieces: Piece[], tol: number): string {
  return groupLines(pieces, tol)
    .map(l => l.pieces.map(p => p.s).join(''))
    .filter(Boolean)
    .join('\n')
}

export async function gridFromPdf(file: File, onStep: OnStep): Promise<ExtractResult> {
  onStep('正在打开 PDF…', 15)

  // pdfjs 6 内部无条件用 Promise.withResolvers，老浏览器没有 —— 必须在它跑起来之前补上
  ensurePromiseWithResolvers()

  const pdfjs = await import('pdfjs-dist')
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

  // 销毁要调 loading task 上的 destroy()，PDFDocumentProxy 自己没有这个方法
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) })

  let doc
  try {
    doc = await task.promise
  } catch (e) {
    // 失败了也要把 loading task 放掉，不然 worker 和它持有的数据会一直留着
    void task.destroy().catch(() => undefined)
    if (e instanceof pdfjs.PasswordException) {
      throw new TimetableParseError(
        '这份 PDF 设了密码，读不了。可以在浏览器里打开后「打印 → 另存为 PDF」，或直接上传 Excel / Word 原文件。',
      )
    }
    // 把库给的原始原因带上 —— 「Invalid PDF structure」和「Unexpected server response」
    // 该做的事完全不同，一句笼统的「打不开」等于让用户没法自助
    const why = e instanceof Error && e.message ? `（${e.message}）` : ''
    throw new TimetableParseError(
      `这份 PDF 打不开${why}。可以试试用浏览器打开后「打印 → 另存为 PDF」，或直接上传 Excel / Word 原文件。`,
    )
  }

  const pieces: Piece[] = []
  let pageTop = 0

  for (let n = 1; n <= doc.numPages; n++) {
    onStep(`正在读取第 ${n} / ${doc.numPages} 页…`, 15 + Math.round((n / doc.numPages) * 40))
    const page = await doc.getPage(n)
    const height = page.getViewport({ scale: 1 }).height
    const content = await page.getTextContent()

    for (const raw of content.items) {
      const it = raw as unknown as { str?: string; transform?: number[]; height?: number }
      const s = (it.str ?? '').trim()
      if (!s || !it.transform) continue
      pieces.push({
        x: it.transform[4],
        // PDF 的 y 轴朝上，翻成朝下；多页再往下累加，让所有页共用一个坐标系
        y: pageTop - it.transform[5],
        h: Math.abs(it.height || it.transform[3]) || 10,
        s,
      })
    }
    pageTop -= height + 10
  }

  await task.destroy()

  const plain = pieces.map(p => p.s).join('')
  if (plain.replace(/\s/g, '').length < 20) {
    throw new TimetableParseError(
      '没能从这份 PDF 里读到文字，它多半是扫描件（整页是图片）。请改用图片识别，或上传 Excel / Word 原文件。',
    )
  }
  // 国产教务系统导出的 PDF 常用没有 ToUnicode 映射的 CID 字体，
  // getTextContent 会吐一堆私用区码点而不是中文。不拦的话用户会看到满屏乱码课程名，
  // 完全不知道发生了什么。
  // 0xFFFD = 替换字符，0xE000~0xF8FF = Unicode 私用区。
  // 拿码点直接数，比写正则里的转义更清楚，也不会被编辑器悄悄改成别的字符
  const garbage = Array.from(plain).filter((ch) => {
    const c = ch.codePointAt(0) ?? 0
    return c === 0xfffd || (c >= 0xe000 && c <= 0xf8ff)
  }).length
  if (garbage / plain.length > 0.2) {
    throw new TimetableParseError(
      '这份 PDF 的文字取出来是乱码（字体没有嵌入中文映射表）。请改用 Excel / Word 原文件，或用截图识别。',
    )
  }

  onStep('正在还原表格结构…', 65)

  const heights = pieces.map(p => p.h).sort((a, b) => a - b)
  const medianH = heights[Math.floor(heights.length / 2)] || 10
  // 行高的一半以内算同一行。要明显小于行距，否则一格的四行会被并成一行
  const tol = Math.max(1.5, medianH * 0.45)
  // 找行标签的这一趟必须开 splitLabels，否则标签会被并进表头行
  const lines = groupLines(pieces, tol, true)

  // 表头行：含 3 个以上「星期X」
  let headerIdx = -1
  let anchors: { x: number; weekday: number }[] = []
  for (let i = 0; i < Math.min(lines.length, 20); i++) {
    const found: { x: number; weekday: number }[] = []
    for (const p of lines[i].pieces) {
      const wd = parseWeekdayLabel(p.s)
      if (wd) found.push({ x: p.x, weekday: wd })
    }
    if (found.length >= 3) {
      headerIdx = i
      anchors = found.sort((a, b) => a.x - b.x)
      break
    }
  }
  if (headerIdx < 0) {
    throw new TimetableParseError(
      '这份 PDF 里没找到含「星期一 … 星期日」的表头行，不像是按表格排版的课表。请改用 Excel，或用截图识别。',
    )
  }

  // 星期列的左右边界取相邻锚点的中点；最左边一列往左退半格，
  // 退出去的那块正好留给「节次」列
  const halfGap = anchors.length > 1 ? (anchors[1].x - anchors[0].x) / 2 : medianH * 4
  const firstLeft = anchors[0].x - halfGap
  const leftEdge = (i: number) => (i === 0 ? firstLeft : (anchors[i - 1].x + anchors[i].x) / 2)
  const rightEdge = (i: number) =>
    i + 1 < anchors.length ? (anchors[i].x + anchors[i + 1].x) / 2 : Infinity

  // 行标签在「节次」列里，x 必须比第一个星期列还靠左
  const bandY: number[] = []
  for (let i = headerIdx + 1; i < lines.length; i++) {
    const first = lines[i].pieces[0]
    if (!first || first.x >= firstLeft) continue
    if (PERIOD_LABEL.test(lines[i].pieces.map(p => p.s).join(''))) bandY.push(lines[i].y)
  }
  if (!bandY.length) {
    throw new TimetableParseError(
      '这份 PDF 里没找到「第一节 / 第二节 …」这样的行标签，判断不出每门课是第几节。请改用 Excel，或用截图识别。',
    )
  }

  // 每一行的上下边界同样取中点，这样上一行的时间和下一行的标签各归各位
  const headerY = lines[headerIdx].y
  const topOf = (i: number) => (i === 0 ? (headerY + bandY[0]) / 2 : (bandY[i - 1] + bandY[i]) / 2)
  const bottomOf = (i: number) => (i + 1 < bandY.length ? (bandY[i] + bandY[i + 1]) / 2 : Infinity)

  const grid: Grid = [['节次', ...anchors.map(a => `星期${'一二三四五六日'[a.weekday - 1]}`)]]

  bandY.forEach((_, bi) => {
    const top = topOf(bi)
    const bottom = bottomOf(bi)
    const inBand = pieces.filter(p => p.y >= top && p.y < bottom)

    // 第 0 列放整条节次文字（含「(01,02小节)」），下游才能算出真正的起止节次
    const label = readRegion(inBand.filter(p => p.x < firstLeft), tol).replace(/\n/g, ' ')
    const row: string[] = [label]

    anchors.forEach((_, ai) => {
      const left = leftEdge(ai)
      const right = rightEdge(ai)
      row[ai + 1] = readRegion(inBand.filter(p => p.x >= left && p.x < right), tol)
    })
    grid[bi + 1] = row
  })

  const notes =
    doc.numPages > 1 ? [`这份 PDF 有 ${doc.numPages} 页，已合在一起解析，建议重点核对课程条数`] : []

  // 一个格子里用连字符分隔多门课。如果这个格子的文字**正好以分隔线开头或结尾**，
  // 说明它的高度超过了它所在的行，有几行溢到上下相邻的行里去了 —— 那几门课会和
  // 邻居串成一条。这种错很隐蔽（总数可能只差一两门），必须明说
  const dangles = (s: string) => {
    const ls = s.split('\n')
    const SEP = /^\s*-{5,}\s*$/
    return SEP.test(ls[0]) || SEP.test(ls[ls.length - 1])
  }
  const cut = grid.slice(1).reduce((n, row) => n + row.filter(dangles).length, 0)
  if (cut) {
    notes.push(`有 ${cut} 个格子的内容被行边界切开，课程可能串行，请重点核对`)
  }

  return { grid, notes }
}
