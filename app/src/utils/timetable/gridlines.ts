/**
 * 表格线那条路 —— 从像素里量出表格的线，按线切格，让词块各归其位。
 *
 * 为什么要有这条路：`imageGrid.ts` 那套（`gridFromWords` / `salvageGridFromWords`）
 * 把「列在哪」交给 OCR 结果去推 —— 列的中心由表头那几个「星期X」词块的位置决定。
 * 表头一认不出，列就没了依据。真实案例（牡丹江大学那张截图）就栽在这：表头带只有
 * 22px 高（字高约 20px，截图把表头贴着上边缘裁了），OCR 只认出 2 个「星期」，
 * 够不上 `HEADER_MIN_HITS = 3`；降级那条路也跟着失败（列簇散开守卫差 0.9 像素）。
 *
 * 而那张图的表格线清清楚楚。线是**几何事实**，不依赖 OCR 认不认得出字。所以：
 *
 *   先量表格线 → 按线切格 → 逐格放大识别 → 词块按格子归属。
 *
 * 这条路里「第几列」由线决定，OCR 只负责认格子里的字。
 *
 * ⚠️ 本文件**不碰 DOM、不碰 tesseract**（只 import types / cn / periods / imageGrid），
 *    所以「找线、切格、归位」这几步能在 `核对解析.mts` 里脱离浏览器核对。取像素和
 *    拼图（要 canvas）在 `image.ts` / `stitch.ts`。
 *
 * ⚠️ 这条路**不替代** `imageGrid.ts`，是并列的另一条：没有表格线的图（很多教务系统
 *    导出的是无边框表格）仍然走那一条。两条的取舍在 `image.ts` 的 `ocrGrid` 里。
 */
import type { Grid, OcrWord } from './types'
import { parsePeriodLabel, parseWeekdayLabel } from './cn'
import { textOf, clusterLines, WEEKDAY_LABEL } from './imageGrid'
import type { Box } from './imageGrid'
import { BANDS, bandLabel } from '@/utils/periods'

/** 灰度位图。0 = 黑，255 = 白，长度 = w*h */
export interface Gray {
  data: Uint8ClampedArray
  w: number
  h: number
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

/** 中位数。空数组给 0，别让调用方拿到 NaN */
function medianNum(list: number[]): number {
  if (!list.length) return 0
  const s = [...list].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]
}

// ---------------------------------------------------------------------------
// 一、找线
// ---------------------------------------------------------------------------

/**
 * Otsu 阈值：把直方图分成前景/背景两类、使类间方差最大的那个灰阶。
 *
 * 不用写死 128：反光、灰底的截图整体偏亮，写死会把线切没。结果再夹到 [80, 200] ——
 * 上下两端都是病态输入（全黑图、全白图），夹住比让它乱跑安全。
 */
function otsu(data: Uint8ClampedArray): number {
  const hist = new Int32Array(256)
  for (let i = 0; i < data.length; i++) hist[data[i]]++

  const total = data.length
  let sum = 0
  for (let i = 0; i < 256; i++) sum += i * hist[i]

  let sumB = 0
  let wB = 0
  let best = -1
  let threshold = 128
  for (let t = 0; t < 256; t++) {
    wB += hist[t]
    if (!wB) continue
    const wF = total - wB
    if (!wF) break
    sumB += t * hist[t]
    const mB = sumB / wB
    const mF = (sum - sumB) / wF
    const between = wB * wF * (mB - mF) * (mB - mF)
    if (between > best) {
      best = between
      threshold = t
    }
  }
  return threshold
}

/** 一根轴上的候选统计：暗像素有几个、最长连续暗段多长 */
interface AxisScan {
  counts: Int32Array
  runs: Int32Array
  /** 每条候选的满长度（竖线是图高，横线是图宽） */
  len: number
}

/**
 * 逐列（或逐行）扫一遍。
 *
 * `counts` 是「这一列上有几个暗像素」，`runs` 是「最长的一段连续暗像素有多长」。
 * 光看 `counts` 会把「一列密集的文字」误判成线，所以两条要一起看。
 */
function scanAxis(g: Gray, dark: number, vertical: boolean): AxisScan {
  const { data, w, h } = g
  const n = vertical ? w : h
  const len = vertical ? h : w
  const counts = new Int32Array(n)
  const runs = new Int32Array(n)

  for (let i = 0; i < n; i++) {
    let count = 0
    let run = 0
    let best = 0
    for (let j = 0; j < len; j++) {
      const v = vertical ? data[j * w + i] : data[i * w + j]
      if (v < dark) {
        count++
        run++
        if (run > best) best = run
      } else {
        run = 0
      }
    }
    counts[i] = count
    runs[i] = best
  }
  return { counts, runs, len }
}

/**
 * 候选 → 一条条线。
 *
 * 线有粗细（抗锯齿、缩放之后一条线常占 2~4 像素），相邻候选要并成一条、取首尾中点。
 * 合并后的宽度中位数记下来 —— 切格时要按它内缩，否则格子自带的边框线会被 OCR
 * 读成 `|` / `—`，那正是老代码踩过的坑。
 */
function mergeCandidates(flags: Uint8Array, minGap: number): { centers: number[]; thickness: number } {
  const groups: number[][] = []
  let cur: number[] = []
  for (let i = 0; i < flags.length; i++) {
    if (!flags[i]) continue
    if (cur.length && i - cur[cur.length - 1] > minGap) {
      groups.push(cur)
      cur = []
    }
    cur.push(i)
  }
  if (cur.length) groups.push(cur)
  if (!groups.length) return { centers: [], thickness: 1 }

  return {
    centers: groups.map((g) => (g[0] + g[g.length - 1]) / 2),
    thickness: Math.max(1, medianNum(groups.map((g) => g[g.length - 1] - g[0] + 1))),
  }
}

/** 走一遍某根轴：过滤出「又长又连续」的候选，并掉图边 */
function pickLines(
  g: Gray,
  dark: number,
  vertical: boolean,
  minRatio: number,
  minRun: number,
  minGap: number,
): { centers: number[]; thickness: number } {
  const scan = scanAxis(g, dark, vertical)
  const flags = new Uint8Array(scan.counts.length)

  for (let i = 0; i < scan.counts.length; i++) {
    const count = scan.counts[i]
    if (count / scan.len < minRatio) continue
    if (scan.runs[i] / Math.max(1, count) < minRun) continue
    flags[i] = 1
  }

  const merged = mergeCandidates(flags, minGap)
  // 图边不算「内部线」—— 切格时两端会补回 0 和 w/h，所以剔掉不影响结果
  const edge = vertical ? g.w : g.h
  return { centers: merged.centers.filter((c) => c > 2 && c < edge - 2), thickness: merged.thickness }
}

/** 检测到的表格线（像素坐标） */
export interface GridLines {
  /** 内部竖线的 x，升序。**不含**左右图边 */
  verticals: number[]
  /** 内部横线的 y，升序。不含上下图边 */
  horizontals: number[]
  /** 线的粗细中位数（像素） */
  thickness: number
}

export interface LineOptions {
  /** 一条线上暗像素占它满长的比例下限。默认 0.5 */
  minRatio?: number
  /** 连续度下限 = 最长连续暗段 / 暗像素总数。默认 0.8 */
  minRun?: number
  /** 相邻候选小于这个间距就并成一条。默认 max(8, 短边 * 1%) */
  minGap?: number
}

/**
 * 灰度图 → 表格线。不像一张表就返回 `null`，调用方安全放弃、走老路。
 *
 * 两条判据缺一不可：
 *
 *   · **占比**（`minRatio`）：这一列上暗像素得够多；
 *   · **连续度**（`minRun`）：最长的一段连续暗像素得占绝大多数。文字在投影上是**散点**
 *     （一个个字之间有间隙），连续度远低于 0.8；只有真正的表格线才既够长又不断。
 *     光看占比不行 —— 一排密集的文字也能堆出很高的占比。
 *
 * ⚠️ **横线门槛是 3 条，不是 2 条**，这一条是挡「示例图」的关键：`sample.ts` 那圈外框
 *    rect 是通长的，占比和连续度**两条都能过**，只有「课表至少要有表头 + 2 个节次行」
 *    这个条数把它挡在门外（它只有外框的 2 条横线）。示例图一旦误判成有表格线，演示
 *    动线就走了新路，那是回归。
 */
export function detectGridLines(g: Gray, opts: LineOptions = {}): GridLines | null {
  const { data, w, h } = g
  if (w < 32 || h < 32 || data.length < w * h) return null

  const dark = clamp(Math.round(otsu(data)), 80, 200)
  const minRatio = opts.minRatio ?? 0.5
  const minRun = opts.minRun ?? 0.8
  const minGap = opts.minGap ?? Math.max(8, Math.round(Math.min(w, h) * 0.01))

  const v = pickLines(g, dark, true, minRatio, minRun, minGap)
  const hz = pickLines(g, dark, false, minRatio, minRun, minGap)

  if (v.centers.length < 2 || v.centers.length > 12) return null
  if (hz.centers.length < 3 || hz.centers.length > 20) return null

  return {
    verticals: v.centers,
    horizontals: hz.centers,
    thickness: Math.max(v.thickness, hz.thickness),
  }
}

// ---------------------------------------------------------------------------
// 二、切格
// ---------------------------------------------------------------------------

/** 一个带（两条相邻线之间）。纵横通用，所以不叫 x/y */
interface Band {
  lo: number
  hi: number
}

const bandsOf = (edges: number[]): Band[] =>
  edges.slice(0, -1).map((v, i) => ({ lo: v, hi: edges[i + 1] }))

/** 升序去重（相邻 1px 内的算同一个） */
function dedupeAxis(values: number[]): number[] {
  const out: number[] = []
  for (const v of values) {
    if (!out.length || v - out[out.length - 1] > 1) out.push(v)
  }
  return out
}

/** 一块矩形里有没有笔画 */
function inkIn(g: Gray, dark: number, x0: number, y0: number, x1: number, y1: number): boolean {
  const { data, w } = g
  const xs = Math.max(0, Math.round(x0))
  const ys = Math.max(0, Math.round(y0))
  const xe = Math.min(g.w, Math.round(x1))
  const ye = Math.min(g.h, Math.round(y1))
  if (xe <= xs || ye <= ys) return false

  let n = 0
  for (let y = ys; y < ye; y++) {
    const base = y * w
    for (let x = xs; x < xe; x++) if (data[base + x] < dark) n++
  }
  return n > Math.max(4, (xe - xs) * (ye - ys) * 0.002)
}

export interface CellRect {
  row: number
  col: number
  x0: number
  y0: number
  x1: number
  y1: number
  /** 这格里有笔画没有。空课的格子不送 OCR —— 这是这条路提速的一半 */
  ink: boolean
}

export interface PlanResult {
  /** 完整网格里的每一格（含空白格），row/col 连续从 0 起 */
  cells: CellRect[]
  rows: number
  cols: number
}

/**
 * 行带的两端收拾：开头丢掉「整条都没字」的边距带，结尾丢掉「空带或明显更矮的带」。
 *
 * ⚠️ **开头那条带即使很矮也绝不能丢。** 真实课表的表头带就特别矮 —— 牡丹江大学那张
 *    的表头只有 22px（字高约 20px，截图把表头贴着上边缘裁了）。按「矮就丢」处理，
 *    表头当场没了，节次整体错一位。
 *
 * ⚠️ **中间的空带一律保留。** 某一档节次整行没课是常事（比如晚上那节），丢掉它，
 *    后面所有节次都往上错一位。
 */
function trimRows(bands: Band[], ink: boolean[]): Band[] {
  let lo = 0
  let hi = bands.length - 1
  while (lo <= hi && !ink[lo]) lo++
  if (lo > hi) return []

  const midH = medianNum(bands.slice(lo, hi + 1).map((b) => b.hi - b.lo))
  while (hi > lo) {
    const height = bands[hi].hi - bands[hi].lo
    if (!ink[hi] || height < midH * 0.4) hi--
    else break
  }
  return bands.slice(lo, hi + 1)
}

/**
 * 列带只丢开头的空白边距，**结尾一律保留**。
 *
 * 结尾不能按「空就丢」处理：星期天整列没课太常见了，丢了整列，后面所有星期都错位。
 */
function trimCols(bands: Band[], ink: boolean[]): Band[] {
  let lo = 0
  while (lo < bands.length && !ink[lo]) lo++
  return bands.slice(lo)
}

/**
 * 已知线 → 每格的矩形（已按线的粗细内缩，免得把线本身读成字）。
 *
 * 返回完整的网格（**含空白格**）：行号列号要连续，`gridFromCells` 组装时靠它们定位。
 * 空白的格子只是 `ink: false`，拼图时跳过。
 */
export function planCells(g: Gray, lines: GridLines): PlanResult | null {
  const { w, h } = g
  const dark = clamp(Math.round(otsu(g.data)), 80, 200)
  const inset = Math.round(lines.thickness) + 2

  const xs = dedupeAxis([0, ...lines.verticals, w])
  const ys = dedupeAxis([0, ...lines.horizontals, h])

  const rowBands = bandsOf(ys)
  const colBands = bandsOf(xs)
  if (rowBands.length < 2 || colBands.length < 3) return null

  // 整行 / 整列先各扫一次：判断「这一带是不是空白」，比逐格扫省得多
  const rowInk = rowBands.map((b) => inkIn(g, dark, 0, b.lo + inset, w, b.hi - inset))
  const colInk = colBands.map((b) => inkIn(g, dark, b.lo + inset, 0, b.hi - inset, h))

  const rows = trimRows(rowBands, rowInk)
  const cols = trimCols(colBands, colInk)
  if (rows.length < 2 || cols.length < 3) return null

  const cells: CellRect[] = []
  for (let r = 0; r < rows.length; r++) {
    for (let c = 0; c < cols.length; c++) {
      const x0 = cols[c].lo + inset
      const y0 = rows[r].lo + inset
      const x1 = cols[c].hi - inset
      const y1 = rows[r].hi - inset
      if (x1 <= x0 || y1 <= y0) continue
      cells.push({ row: r, col: c, x0, y0, x1, y1, ink: inkIn(g, dark, x0, y0, x1, y1) })
    }
  }

  return { cells, rows: rows.length, cols: cols.length }
}

// ---------------------------------------------------------------------------
// 三、拼图排版（纯计算；真正画到 canvas 上在 stitch.ts）
// ---------------------------------------------------------------------------

/** 一个格子在拼图上的矩形 */
export interface CellSlot {
  row: number
  col: number
  x0: number
  y0: number
  x1: number
  y1: number
}

export interface StitchPlan {
  width: number
  height: number
  /** 有字的格子，按原 (row, col) 顺序紧凑排布 */
  slots: CellSlot[]
  scale: number
}

export interface StitchOptions {
  /** 每格放大的倍数。默认 4（真图逐格实测有效的那一档） */
  scale?: number
  /** 格子之间的白边。默认 24 */
  gutter?: number
  /** 每行放几格。默认按原表的列数 */
  perRow?: number
  /** 拼图总像素上限，超了自动降 scale。默认 800 万，低端机的兜底 */
  maxArea?: number
}

/**
 * 把「有字的那些格子」排成一张规整的大图。
 *
 * 为什么拼图而不是每格单独调一次 OCR：`recognize` 每次都要过一次 worker 边界、重建
 * 页面分割，固定开销几百毫秒；一屏几十个格子，端侧会变成十几秒的死等，而且每格各套
 * 一次超时。一次调用只有一个进度曲线、一次超时。
 *
 * 为什么**紧凑排布**（丢掉空白格）而不是照着原表留位：课件表里一半格子是空的，
 * 留位等于拼图白白大一倍，OCR 也跟着慢一倍。归位靠的是记下来的 `slots` 矩形，
 * 不是网格位置，所以紧凑排布不影响归位。
 *
 * 槽是**固定大小**（取最大格子的尺寸），小的格子居中画进去、**保持长宽比**——
 * 不拉伸填满，因为一格宽 150 高 600 的（跨节的课）拉成方的，字会被拉扁，OCR 更差。
 */
export function planStitch(rects: CellRect[], opts: StitchOptions = {}): StitchPlan {
  if (!rects.length) return { width: 0, height: 0, slots: [], scale: 1 }

  const gutter = opts.gutter ?? 24
  const maxArea = opts.maxArea ?? 8_000_000
  const perRow = Math.max(1, opts.perRow ?? Math.max(...rects.map((r) => r.col)) + 1)
  const maxW = Math.max(1, ...rects.map((r) => r.x1 - r.x0))
  const maxH = Math.max(1, ...rects.map((r) => r.y1 - r.y0))

  const count = rects.length
  const rowCount = Math.ceil(count / perRow)

  // 先按想要的倍数排一遍，太大就一级一级降，直到落进面积上限（最低降到 1）
  let scale = clamp(Math.round(opts.scale ?? 4), 1, 8)
  let slotW = 0
  let slotH = 0
  let width = 0
  let height = 0
  for (;;) {
    slotW = Math.round(maxW * scale)
    slotH = Math.round(maxH * scale)
    width = perRow * slotW + (perRow + 1) * gutter
    height = rowCount * slotH + (rowCount + 1) * gutter
    if (width * height <= maxArea || scale <= 1) break
    scale--
  }

  const slots: CellSlot[] = rects.map((rect, i) => {
    const r = Math.floor(i / perRow)
    const c = i % perRow
    const x0 = gutter + c * (slotW + gutter)
    const y0 = gutter + r * (slotH + gutter)
    return { row: rect.row, col: rect.col, x0, y0, x1: x0 + slotW, y1: y0 + slotH }
  })

  return { width, height, slots, scale }
}

// ---------------------------------------------------------------------------
// 四、格子 + 词块 → Grid
// ---------------------------------------------------------------------------

/** 词块中心落在哪个槽里。落在槽外（跨缝）的归给最近的那个 */
function slotAt(slots: CellSlot[], x: number, y: number): CellSlot | null {
  let best: CellSlot | null = null
  let bestD = Infinity
  for (const s of slots) {
    if (x >= s.x0 && x <= s.x1 && y >= s.y0 && y <= s.y1) return s
    const dx = x < s.x0 ? s.x0 - x : x > s.x1 ? x - s.x1 : 0
    const dy = y < s.y0 ? s.y0 - y : y > s.y1 ? y - s.y1 : 0
    const d = dx * dx + dy * dy
    if (d < bestD) {
      bestD = d
      best = s
    }
  }
  return best
}

/**
 * 一格内部的文字，**保留换行**。
 *
 * `cell.ts` 的 `parseBlock` 是按行序认「课程名 / 教师 / 周次 / 地点」的，四行拼成一行
 * 就全废了。行怎么分交给 `clusterLines`（和 `imageGrid.ts` 同一套判据），拼接规则交给
 * `textOf`（两个全角字之间不补空格）—— 都是从那边导出复用的，不抄第二份。
 */
export function joinCellText(boxes: Box[]): string {
  if (!boxes.length) return ''
  return clusterLines(boxes).map(textOf).join('\n')
}

/**
 * 表头格的文字 → 星期标签。
 *
 * 认出 3 个以上、且没有重复，才算「表头读出来了」；认出多少用多少，剩下的按下标补。
 * 只要有一个格子是猜的，就要用户核对 —— 所以尽力了也照样把 `guessed` 置真。
 *
 * 重复（OCR 把两个格子认成同一个星期）视为认错，整排按位置贴。
 */
export function buildHeader(texts: string[]): { header: string[]; guessed: boolean } {
  const n = texts.length
  const header = new Array<string>(n).fill('')
  const seen = new Set<number>()
  let dup = false
  let hits = 0

  for (let i = 0; i < n; i++) {
    // 去掉所有空白再认：格内可能是「星期\n一」这种被拆开的样子
    const wd = parseWeekdayLabel((texts[i] ?? '').replace(/\s+/g, ''))
    if (wd === null) continue
    if (seen.has(wd)) {
      dup = true
      continue
    }
    seen.add(wd)
    header[i] = WEEKDAY_LABEL[wd - 1] ?? ''
    hits++
  }

  const positional = hits < 3 || dup
  // 认不出的格子按**列的左右顺序**补上 —— 位置是表格线量出来的，比数出来的可信。
  // 两种情形都要补，只是补法不同：`positional` 时整排覆盖（认出的那几个也不可信），
  // 否则只补空的、认出的保留（「星期四」被认成别的字形，位置还是对的，内容错得比
  // 纯按顺序猜轻）。
  // ⚠️ **绝不留空**：留空的列在 `findHeader` 里等于该列不存在，那一列有课就整列丢掉。
  for (let i = 0; i < n; i++) {
    if (positional || !header[i]) header[i] = WEEKDAY_LABEL[i] ?? ''
  }

  return { header, guessed: positional || hits < n }
}

export interface GridFromCellsOptions {
  rows: number
  cols: number
}

/**
 * 把 OCR 词块按格子归属，拼成 `Grid`。
 *
 * 边界是确定的（表格线量的），所以**不聚类、不推断**：词块中心落进哪个格子就是哪个
 * 格子。这也是这条路比老路可信的地方 —— 老路列的位置是聚类猜的，这里是量的。
 *
 * 产出的形状正好是 `grid.ts` 认的：表头行是 `['', '周一', …]`，节次列是 `第 1-2 节`。
 * 所以下游一个字都不用改。
 */
export function gridFromCells(
  slots: CellSlot[],
  words: OcrWord[],
  opts: GridFromCellsOptions,
): { grid: Grid; degraded: boolean } {
  const byCell = new Map<string, Box[]>()
  for (const word of words) {
    const slot = slotAt(slots, (word.x0 + word.x1) / 2, (word.y0 + word.y1) / 2)
    if (!slot) continue
    const key = `${slot.row},${slot.col}`
    const list = byCell.get(key)
    if (list) list.push(word)
    else byCell.set(key, [word])
  }

  const textAt = (r: number, c: number): string => joinCellText(byCell.get(`${r},${c}`) ?? [])

  // 表头行：默认第 0 行。若第 0 行一格星期都认不出、而第 1 行能认出 3 个以上，
  // 就认为第 0 行是横贯整行的标题，跳过它（有些教务系统的表头不在第一行）。
  let headerRow = 0
  if (opts.rows > 1) {
    let row0Hits = 0
    for (let c = 1; c < opts.cols; c++) if (parseWeekdayLabel(textAt(0, c)) !== null) row0Hits++
    if (row0Hits === 0) {
      let row1Hits = 0
      for (let c = 1; c < opts.cols; c++) if (parseWeekdayLabel(textAt(1, c)) !== null) row1Hits++
      if (row1Hits >= 3) headerRow = 1
    }
  }

  const weekCols = Math.max(0, opts.cols - 1)
  const { header, guessed } = buildHeader(
    Array.from({ length: weekCols }, (_, i) => textAt(headerRow, i + 1)),
  )

  const grid: Grid = [['', ...header]]

  let synth = false
  for (let r = headerRow + 1; r < opts.rows; r++) {
    const row: string[] = new Array(opts.cols).fill('')

    let periodText = textAt(r, 0).replace(/\s+/g, ' ').trim()
    if (!parsePeriodLabel(periodText)) {
      // 节次列没认出来：行是表格线切出来的、自上而下有序，按档位骨架合成。
      // 这是猜的，所以也要让用户核对（缩进到 grid.ts 的 rowPeriods 也认这个写法）
      const slot = BANDS[r - headerRow - 1]
      if (slot) {
        periodText = bandLabel(slot)
        synth = true
      }
    }
    row[0] = periodText
    for (let c = 1; c < opts.cols; c++) row[c] = textAt(r, c)
    grid.push(row)
  }

  return { grid, degraded: guessed || synth }
}
