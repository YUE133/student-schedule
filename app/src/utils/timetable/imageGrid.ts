import type { Grid, OcrWord } from './types'
import { parsePeriodLabel, parseWeekdayLabel } from './cn'

/**
 * 把 OCR 词块还原成表格。
 *
 * OCR 只给「一串带坐标的词」，表格结构得自己还原：
 *   1. 先按 y 把词聚成**文字行**；
 *   2. 找表头行（能认出 ≥3 个「周一…周日」的那一行），用这几个词块的位置定**列**；
 *   3. 拿左列「第 X-Y 节」的位置定**行**；
 *   4. 每个词按中心点落进某行某列。
 *
 * 还原成 `string[][]` 之后就和 Excel / PDF / Word 走同一套课程解析（grid.ts）。
 *
 * ⚠️ 这个文件**只依赖 types 和 cn**，不碰 tesseract、不碰 DOM —— 于是这段最容易出错的
 *    几何逻辑可以脱离浏览器核对（核对解析.mts 的 ocr 命令）。改这里务必重跑那个命令。
 *
 * ⚠️ 还原时必须保住格子**内部**的换行。cell.ts 的 parseBlock 是按行序认「课程名 /
 *    教师 / 周次 / 地点」的，同格的词全拼成一行，四行变一行，它就什么都认不出来了。
 *
 * ⚠️ 这个文件有**两个**入口：`gridFromWords`（认得出表头，正常情形）和
 *    `salvageGridFromWords`（认不出表头时的降级，见它自己的注释）。两个都只依赖
 *    types 和 cn，改动任意一个都要重跑 `核对解析.mts` 的 ocr 命令。
 */

/** 低于此置信度的词块直接丢。太低的多半是表格线、噪点被读成了字 */
export const MIN_CONF = 40

/** 一个带坐标的文字块。`OcrWord` 结构上兼容它（多一个用不上的 conf） */
export interface Box {
  text: string
  x0: number
  y0: number
  x1: number
  y1: number
}

export const cx = (b: Box): number => (b.x0 + b.x1) / 2
export const cy = (b: Box): number => (b.y0 + b.y1) / 2
const bh = (b: Box): number => Math.abs(b.y1 - b.y0)

/** 全角字（中日韩、全角标点）。判断「要不要补空格」用 */
const isWide = (ch: string | undefined): boolean => !!ch && (ch.codePointAt(0) ?? 0) > 0x2e80

/**
 * 一行的文字：按 x 顺序拼。
 *
 * 词块之间补一个空格，英文和数字不会粘成一坨 —— 但**两个全角字之间不补**。
 * OCR 常把「大学物理实验」切成「大学」「物理」「实验」几个词块，一律补空格的话
 * 课程名会变成「大学 物理 实验」，带一身空格进到库里。
 *
 * ⚠️ `gridlines.ts`（表格线那条路）也用它拼格内文本。**导出是为了复用，不是为了让
 *    外部改它** —— 抄第二份出来必然各自漂移，两边的空格规则就不一样了。
 */
export const textOf = (line: Box[]): string =>
  line.reduce((s, b) => {
    if (!s) return b.text
    return isWide(s[s.length - 1]) && isWide(b.text[0]) ? s + b.text : `${s} ${b.text}`
  }, '')

/** 按列的位置贴星期时用的标签。`gridlines.ts` 的 buildHeader 也用它 */
export const WEEKDAY_LABEL = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']

/**
 * 按 y 把词块聚成文字行。
 *
 * 判据是「词块中心落在当前行带的中点附近」，容差取**全图字高中位数**的 0.75 倍。
 *
 * ⚠️ 容差**绝不能**随已经吸收进来的词块膨胀（早先写的是
 *    `Math.max(bottom - top, bh(b)) * 0.6`）。OCR 偶尔会把一个字框拉大到横跨整格 ——
 *    真图（牡丹江大学那张 1135×710 的教务系统截图）里「第」被读成 93×32（横跨整个
 *    「第一节」）、「节」是 26×51，而正常字块只有 26 高。这种框一旦被吸进来，容差就
 *    从 16 涨到 57，同一个格子里本该分开的四行（课名 / 教师 / 周次 / 地点）被粘成
 *    一行；这一行在切列那一步会横跨大半张图，于是所有列聚成一簇，整张表就废了。
 *    字高中位数不受个别畸形框影响，一次算定、整趟不变。
 *
 *    反过来，大字号标题（比正文大一倍）也不会再把它下面的小字吸进来 —— 中位数定的
 *    容差照样拦得住。
 */
export function clusterLines(boxes: Box[]): Box[][] {
  const sorted = [...boxes].sort((a, b) => cy(a) - cy(b))
  const lines: Box[][] = []
  // 下限 8px：万一 boxes 里全是畸形框，中位数也可能偏小，别让容差缩到 0
  const band = Math.max(8, medianHeight(boxes) * 0.75)
  let top = 0
  let bottom = 0

  for (const b of sorted) {
    const last = lines[lines.length - 1]
    if (last) {
      const mid = (top + bottom) / 2
      if (Math.abs(cy(b) - mid) <= band) {
        last.push(b)
        top = Math.min(top, b.y0)
        bottom = Math.max(bottom, b.y1)
        continue
      }
    }
    lines.push([b])
    top = b.y0
    bottom = b.y1
  }

  for (const line of lines) line.sort((a, b) => a.x0 - b.x0)
  return lines
}

/**
 * 一行里认得出星期几的词块，按 x 排好。
 *
 * ⚠️ **不能一个块一个块地认。** tesseract 的分词不保证「星期一」这种三字标签不被切开
 *    —— 项目自己的离线分词器（核对解析.mts 的 tokenize）就把 tesseract 建模成
 *    「全角字两两一组」，于是「星期一」会变成 `["星期", "一"]` **两个块**。单看哪个块
 *    都匹配不上 parseWeekdayLabel 的正则（它要求「星期」和那个数字字在**同一个字符串**
 *    里），七个表头全落空 → headIdx < 0 → 整张图被判成「没有完整表头」。
 *
 *    示例图用的是两字「周一」（恰好一组，能匹配）且**只有周一到周五五列**，所以这个
 *    缺口一直没被覆盖到 —— 真实课表是七列三字「星期X」。
 *
 * 修法：把**相邻词块拼起来**再认。从每个块出发依次试 1、2、3 个块的组合，取第一个能
 * 认出来的（最短优先，免得把隔壁格子的内容也粘进来）。组合的前提是组内相邻块的横向
 * 间隙小于该行字高 —— 跨过一整个列宽的那种缝隙不算相邻。
 */
function weekdayBoxes(line: Box[]): [number, Box][] {
  const h = medianHeight(line)

  const out: [number, Box][] = []
  const used = new Set<Box>()

  for (let i = 0; i < line.length; i++) {
    if (used.has(line[i])) continue
    // 最多拼三个块：「星期」+「一」两块是常见情形，多留一格给 OCR 把字切得更碎的时候
    for (let n = 1; n <= 3 && i + n <= line.length; n++) {
      const group = line.slice(i, i + n)
      if (n > 1 && group.some((b, k) => k > 0 && b.x0 - group[k - 1].x1 > h)) break

      // textOf 在「两个全角字之间不补空格」，正好把 ["星期","一"] 还原成「星期一」
      const text = textOf(group)
      const wd = parseWeekdayLabel(text)
      if (wd === null) continue
      if (out.some(([w]) => w === wd)) break

      out.push([
        wd,
        {
          text,
          // 横向范围取整个组合的两端，下游靠 cx() 定列边界
          x0: group[0].x0,
          x1: group[group.length - 1].x1,
          y0: Math.min(...group.map((b) => b.y0)),
          y1: Math.max(...group.map((b) => b.y1)),
        },
      ])
      for (const b of group) used.add(b)
      break
    }
  }
  return out.sort((a, b) => a[1].x0 - b[1].x0)
}

interface Row {
  /** 左列原文，交给 grid.ts 的 parsePeriodLabel 去认节次 */
  period: string
  /** 列号（1 起）→ 该格的若干文字行 */
  cells: Map<number, Box[][]>
}

interface Anchor {
  /** 标注自己的垂直中心，不是它所在文字行的 */
  y: number
  period: string
}

/** 这一行文字的字高。词块大小不一，取中位数代表 */
function medianHeight(line: Box[]): number {
  const heights = line.map(bh).sort((a, b) => a - b)
  return heights[Math.floor(heights.length / 2)] || 20
}

/** 中位数。列中心用它而不是均值 —— 一个特别长的课程名会把均值拽偏 */
function medianNum(list: number[]): number {
  if (!list.length) return 0
  const s = [...list].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/**
 * 把一行切成若干「连续文字块」：横向间隙大于一个字高的地方才断开。
 *
 * 为什么要先切块再归列，而不是逐个词归列：格子里那个长长的周次串
 * `1,3,5,7,9,11,13,15(周)[05-06节]` 会被 OCR 拆成十几个词，**按词**归列的话，
 * 最左边那几个词的中心会越过列分界，整串就被劈到隔壁列去了。整块按中心归列才对。
 */
function runsOf(line: Box[]): Box[][] {
  const h = medianHeight(line)
  const runs: Box[][] = []
  for (const b of line) {
    const last = runs[runs.length - 1]
    const prev = last?.[last.length - 1]
    if (prev && b.x0 - prev.x1 <= h) last.push(b)
    else runs.push([b])
  }
  return runs
}

/** 列：各列的横向中心，以及「一个 x 落在第几列」 */
interface Columns {
  leftEdge: number
  colOf: (x: number) => number
}

/**
 * 由各列的中心推出列边界。
 *
 * ⚠️ 左边界不能拿第一个列中心的 x0 当，得照列距往左推半格 —— 「周一」两个字只有
 *    60px 宽，而一整列有 380px 宽，拿 60px 那条边当界，格子里稍长的课程名
 *    （比如「大学英语（二）口语」270px）会有一截落在界左边，被当成节次列整个丢掉。
 *
 * 返回的 `colOf` 里 **0 号列是「左边界以左」**，也就是节次列 —— 调用方按这个约定
 * 把节次和星期分开（grid.ts 的 rowPeriods 只扫第一个星期列左边的格子）。
 */
function makeColumns(centers: number[]): Columns {
  const span = centers.length > 1 ? centers[1] - centers[0] : 300
  const leftEdge = centers[0] - span / 2

  const colOf = (x: number): number => {
    if (x < leftEdge) return 0
    for (let i = 0; i < centers.length - 1; i++) {
      if (x < (centers[i] + centers[i + 1]) / 2) return i + 1
    }
    return centers.length
  }

  return { leftEdge, colOf }
}

/**
 * 词块清洗。散得离谱的框（表格线、噪点被读成字）在这里丢掉。
 *
 * 两道：置信度和空块是第一道；「又高又宽」是第二道 —— 表格的**竖线**经常被读成一个
 * 大大的「|」，真图里那根框是 **887×238**（正常字块才 26~30 高）。它留着不会当场
 * 出错，却在后面要命：`runsOf` 会把它并进旁边那个 run（间隙只差 1px 就够粘上），
 * 于是那个 run 的右边界一下子伸到整张图的另一端，切列时 `curEnd` 被顶到最右，
 * **后面的每一列都被吞进同一簇**，整张表废掉。宽、高都超出正常字块 2.5 倍才丢，
 * 长长的课程名（「职业发展与就业创业指」宽 274 而高只有 27）不会误伤。
 */
function filterBoxes(words: OcrWord[]): Box[] {
  const boxes = words
    .map((w) => ({ ...w, text: w.text.replace(/\s+/g, ' ').trim() }))
    .filter((w) => w.text && w.conf >= MIN_CONF && w.x1 > w.x0 && w.y1 > w.y0)
  if (!boxes.length) return boxes

  const h = medianHeight(boxes)
  const big = h * 2.5
  return boxes.filter((b) => bh(b) <= big || b.x1 - b.x0 <= big)
}

/**
 * 在**一批候选词块**里认出节次标注，按 y 聚成行锚点。
 *
 * 候选集合由调用方给：正常路径是「落在表头第一列左边的正文块」，降级路径是
 * 「落在节次列右边界左边的正文块」—— 两种情况下这个集合里只有节次标注。
 *
 * ⚠️ **不能按「文字行」去认**（早先就是这么写的，栽了）。节次标注在格子里是
 *    竖着居中摆的，OCR 又常把它拆成「第」「一」「节」几块，这几块的高度还差得
 *    很远（真图里「第」32 高、「节」51 高），于是同一行里同时混着别的块
 *    （格子右侧的周次串）时，行带的中点会被拉偏 —— 「第」留在上面一行、
 *    「一节」掉到下面一行。真图（牡丹江大学那张 1135×710 的教务系统截图）里
 *    第一节、第二节就是这么丢的：锚点只剩后三节，行带起点被抬到第三节，
 *    前两节的内容整个被当成「带外」摘掉，用户看到的课表凭空少两节。
 *
 *    这里干脆不理会「行」：把候选块按自己的 y 中心重新聚簇，凑齐了再拼成
 *    文字去认。簇内按 x 排 —— `textOf` 在两块都是全角字时不补空格，正好把
 *    `["第","一","节"]` 还原成「第一节」。
 */
function periodAnchorsIn(candidates: Box[]): { y: number; right: number; period: string }[] {
  if (!candidates.length) return []

  const sorted = [...candidates].sort((a, b) => cy(a) - cy(b))
  // 容差取一倍字高：同一个标注里那几块的 y 中心差得不多（真图里「第」279、
  // 「一」「节」284.5），而相邻两个标注之间隔着整整一格（240 起）——
  // 一倍字高稳稳落在两者中间。字高取中位数，不受个别畸形框影响。
  const band = Math.max(8, medianHeight(candidates))

  const groups: Box[][] = []
  let cur: Box[] = []
  let lastCy = 0
  for (const b of sorted) {
    if (cur.length && cy(b) - lastCy > band) {
      groups.push(cur)
      cur = []
    }
    cur.push(b)
    lastCy = cy(b)
  }
  if (cur.length) groups.push(cur)

  const out: { y: number; right: number; period: string }[] = []
  for (const g of groups) {
    const text = textOf([...g].sort((a, b) => a.x0 - b.x0))
    if (parsePeriodLabel(text) === null) continue
    out.push({
      y: (Math.min(...g.map((b) => b.y0)) + Math.max(...g.map((b) => b.y1))) / 2,
      right: Math.max(...g.map((b) => b.x1)),
      period: text,
    })
  }
  return out.sort((a, b) => a.y - b.y)
}

/** 中文序数，够课表用到第 12 节。给补出来的节次标注拼文本用 */
const CN_ORDINAL = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二']

/**
 * 中间漏掉的那几档节次，按等距补回来。
 *
 * ⚠️ 这是**降级路径专用**的猜测（`locateRows` 的 `fillGaps`），只在认不出表头时
 *    才走 —— 用户已经拍板「按位置猜一个、标红让他核对」。
 *
 * 为什么非补不可：下游 `grid.ts` 的 `rowPeriods` 有一条**沿用上一行**的规则
 * （合并单元格只在左上角存值，下面几行是空的）。某一行没有锚点时，它的课会被
 * 安上**上一行**的节次 —— 比直接丢掉更坏：用户看到的是「第一节」里挤着两门
 * 本该分属第一、二节的课，而且没有任何提示。
 *
 * 节次文本按**序号**推：课表的节次自上而下递增，第 i 个锚点就是第 i 档。
 * 这一点在同一张图里被交叉验证过 —— 格子里写的是 `[03-04节]`，而
 * `parsePeriodLabel("第二节")` 正好给出 `[3,4]`（`bandRange` 的两节一档）。
 *
 * 只补**中间**。开头或结尾缺一档（第一档就没认出来）没法用间距判断上面还有没有
 * 内容，那种情况只能留给用户核对 —— 反正他在核对页看到的条目已经整条标红了。
 */
function fillMissingPeriods(anchors: Anchor[]): Anchor[] {
  if (anchors.length < 3) return anchors

  const gaps: number[] = []
  for (let i = 1; i < anchors.length; i++) gaps.push(anchors[i].y - anchors[i - 1].y)
  const pitch = medianNum(gaps)
  if (!(pitch > 0)) return anchors

  const filled: Anchor[] = [anchors[0]]
  for (let i = 1; i < anchors.length; i++) {
    const gap = anchors[i].y - anchors[i - 1].y
    const k = Math.round(gap / pitch)
    // 差得接近整数格才补 —— 间距本来就不匀的表（比如只有两三行）别硬掰成等距
    if (k >= 2 && Math.abs(gap - k * pitch) < pitch * 0.4) {
      for (let j = 1; j < k; j++) {
        filled.push({
          y: anchors[i - 1].y + j * pitch,
          period: `第${CN_ORDINAL[filled.length] ?? filled.length + 1}节`,
        })
      }
    }
    filled.push(anchors[i])
  }
  return filled
}

/**
 * 定行：拿左列「第 X 节」的位置当锚点。
 *
 * ⚠️ 不能「见到节次标注就开新行」那样顺着扫。节次标注在格子里是**竖着居中**摆的：
 *    一格四行字，标注的中心大约落在第 2、3 行之间（比课程名低、比周次高）。
 *    顺着扫的话，每个格子里的前两行会被算进**上一行**去 —— 整张表错位一格，
 *    课程名和教师全跑到隔壁节次上了。
 *    改成：先把所有标注找出来当锚点，相邻两个锚点的中点就是两行的分界，
 *    再把每个文字行按自己的 y 归进去。
 *
 * `fillGaps` 只有降级路径会开（见 `fillMissingPeriods`）。正常路径认得出就是
 * 认得出，不替它猜。
 */
function locateRows(
  body: Box[][],
  leftEdge: number,
  fillGaps = false,
): { rows: Row[]; rowAt: (y: number) => number; anchors: Anchor[] } {
  let anchors: Anchor[] = periodAnchorsIn(
    body.flat().filter((b) => cx(b) < leftEdge),
  ).map((a) => ({ y: a.y, period: a.period }))

  if (fillGaps) anchors = fillMissingPeriods(anchors)

  const rows: Row[] = anchors.length
    ? anchors.map((a) => ({ period: a.period, cells: new Map<number, Box[][]>() }))
    : [{ period: '', cells: new Map<number, Box[][]>() }]

  /** 某个 y 落在第几行。比第一个锚点还靠上的一律算第一行 */
  const rowAt = (y: number): number => {
    for (let i = 0; i < rows.length - 1; i++) {
      if (y < (anchors[i].y + anchors[i + 1].y) / 2) return i
    }
    return rows.length - 1
  }

  return { rows, rowAt, anchors }
}

/**
 * 把正文文字行按（行，列）归位，组装成 `string[][]`。
 *
 * `head` 是表头行的星期文本（不含 0 号那一格，0 号恒为空）—— 正常路径拿识别出来的
 * 星期几，降级路径拿「按位置贴上去」的那一串。数据行第 0 格放节次原文本。
 */
function assembleGrid(
  head: string[],
  body: Box[][],
  rows: Row[],
  rowAt: (y: number) => number,
  cols: Columns,
): Grid {
  // body 是按 y 排好的，所以每一格里的文字行天然保持自上而下的顺序 ——
  // 这个顺序是 cell.ts 的 parseBlock 认「课程名/教师/周次/地点」的依据，不能乱
  for (const line of body) {
    const mid =
      (Math.min(...line.map((b) => b.y0)) + Math.max(...line.map((b) => b.y1))) / 2
    const row = rows[rowAt(mid)]

    // 同一文字行里落在同一列的**连续文字块**，属于该格的同一行
    const byCol = new Map<number, Box[]>()
    for (const run of runsOf(line)) {
      const c = cols.colOf((run[0].x0 + run[run.length - 1].x1) / 2)
      if (c === 0) continue
      byCol.set(c, [...(byCol.get(c) ?? []), ...run])
    }
    for (const [c, arr] of byCol) {
      const cell = row.cells.get(c) ?? []
      cell.push(arr)
      row.cells.set(c, cell)
    }
  }

  const grid: Grid = [['', ...head]]
  for (const row of rows) {
    const cells: string[] = [row.period]
    for (let c = 1; c <= head.length; c++) {
      const cell = row.cells.get(c) ?? []
      cells.push(cell.map(textOf).filter(Boolean).join('\n'))
    }
    grid.push(cells)
  }
  return grid
}

/**
 * 还原表格。认不出表头就返回空数组，由调用方给出提示。
 */
export function gridFromWords(words: OcrWord[]): Grid {
  const boxes = filterBoxes(words)
  if (!boxes.length) return []

  const lines = clusterLines(boxes)

  // 表头行：第一个能认出 3 个以上星期几的文字行。它上面往往还有标题行，不能假定是第一行
  let headIdx = -1
  let head: [number, Box][] = []
  for (let i = 0; i < lines.length; i++) {
    const wd = weekdayBoxes(lines[i])
    if (wd.length >= 3) {
      headIdx = i
      head = wd
      break
    }
  }
  if (headIdx < 0) return []

  const cols = makeColumns(head.map(([, b]) => cx(b)))
  const body = lines.slice(headIdx + 1)
  const { rows, rowAt } = locateRows(body, cols.leftEdge)

  return assembleGrid(
    head.map(([wd]) => WEEKDAY_LABEL[wd - 1]),
    body,
    rows,
    rowAt,
    cols,
  )
}

/* ─────────────────────────── 降级：认不出表头 ─────────────────────────── */

export interface SalvageResult {
  grid: Grid
  /** 给用户看的话，经 finish → 核对页的「解析说明」卡片 */
  notes: string[]
  /** 恒为 true。`image.ts` 靠它把「位置是猜的」传到核对页 */
  degraded: true
}

/**
 * 严格意义上的节次标注。
 *
 * ⚠️ `parsePeriodLabel` 对格子里那串 `1-16周[01-02节]` 也返回 `[1,2]`（它的纯数字
 *    分支），拿它直接判断，会把满是周次的课程格认成节次列。节次列自己写的是
 *    「第 1-2 节」或「1-2节」，既不带「周」也不以「[」开头 —— 这两条挡掉就干净了。
 */
function strictPeriod(text: string): [number, number] | null {
  const t = text.trim()
  if (!t || t.includes('周') || t.startsWith('[')) return null
  return parsePeriodLabel(t)
}

/**
 * 这一行如果是**从节次标注起头**的，返回那个标注词块，否则 null。
 *
 * 节次标注偶尔会被 OCR 拆成两块（「第」+「1-2节」），所以前两块都试。
 */
function periodRunOf(line: Box[]): Box[] | null {
  const runs = runsOf(line)
  for (let i = 0; i < Math.min(2, runs.length); i++) {
    if (strictPeriod(textOf(runs[i]))) return runs[i]
  }
  return null
}

/**
 * 表头认不出时的降级：**按位置**把列还原出来，星期按左右顺序贴标签。
 *
 * 整条几何还原里只有「列」依赖表头（行靠左列节次锚点，本来就不依赖），所以降级
 * 只需要补这一件事：把正文文字块按横向区间聚类成列，第 i 列就当作星期 i+1。
 *
 * 出来的 `Grid` 和 `gridFromWords` 的产物**长得一模一样**（首行 `['', '周一', …]`），
 * 于是 `grid.ts` 一个字都不用改就能接着解析。代价是星期和节次可能是错的：
 * 猜错的两条典型路径是「左列其实是时间列没被认出来，整体右移一位」和「某周整列
 * 没课、列数少一个，后面全体左移」。这就是核对页要把它整条标红的原因。
 *
 * 返回 `null` = 放弃降级，调用方仍抛原来那条「没找到表头」的错。宁可报错，
 * 不要把一张结构不确定的表悄悄填进用户的课表。
 */
export function salvageGridFromWords(words: OcrWord[]): SalvageResult | null {
  const boxes = filterBoxes(words)
  if (boxes.length < 8) return null

  const lines = clusterLines(boxes)

  // ---- 第一步：先认出几个带「右边界」的节次标注，只为定出**节次列到哪儿为止** ----
  //
  // 这一步用粗判据（每行开头那个文字块），认得出几个算几个 —— 它只要一条
  // 「节次列右边界」的竖线，不要求认全。
  const rules: { y: number; right: number }[] = []
  for (const line of lines) {
    const run = periodRunOf(line)
    if (!run) continue
    rules.push({
      y: (Math.min(...run.map((b) => b.y0)) + Math.max(...run.map((b) => b.y1))) / 2,
      right: Math.max(...run.map((b) => b.x1)),
    })
  }
  // 一个节次标注都认不出，就不知道节次列在哪儿 —— 那还不如让调用方老实报错
  if (!rules.length) return null
  const clusterLeft = Math.max(...rules.map((a) => a.right))

  // ---- 第二步：把节次列里的块单独拿出来，按 y 重聚一遍，认全所有节次标注 ----
  //
  // ⚠️ 不能直接拿第一步的结果当锚点。那是「按文字行」认的：「第」和「一节」只要
  //    被分到上下两行，这一档就整条丢掉 —— 真图里第一、二节就是这么没的，行带
  //    起点被抬到第三节，前两节的内容全被当成「带外」摘掉。见 periodAnchorsIn。
  const anchors = periodAnchorsIn(lines.flat().filter((b) => cx(b) < clusterLeft))
  if (anchors.length < 2) return null

  // ---- 第三步：正文 = 落在行带里的文字行 ----
  //
  // 行带 = 第一个锚点往上半格 → 最后一个锚点往下半格。「半格」取**锚点间距中位数**
  // 的一半，不能拿「第一个锚点到第二个锚点」的一半 —— 中间漏了一档时（真图里第二节
  // 没认出来），那个间距是两格，半格就成了一整格，表头行会被卷进正文把课程名顶掉。
  //
  // 标题行非摘不可：它往往是横跨大半张图的一整串字，留着会把左右好几列粘成一列
  // （聚列的判据是横向区间相交，它跟每一列都相交）。表头行同理，只是没这么要命。
  const rowGaps: number[] = []
  for (let i = 1; i < anchors.length; i++) rowGaps.push(anchors[i].y - anchors[i - 1].y)
  const halfRow = medianNum(rowGaps) / 2
  if (!(halfRow > 0)) return null
  const top = anchors[0].y - halfRow
  const bottom = anchors[anchors.length - 1].y + halfRow

  const body = lines.filter((line) => {
    const mid =
      (Math.min(...line.map((b) => b.y0)) + Math.max(...line.map((b) => b.y1))) / 2
    return mid >= top && mid <= bottom
  })
  if (body.length < 2) return null

  // ---- 第三步：切列：横向区间相交就是同一列 ----
  //
  // 用区间相交而不是中心点距离：课名长短差得很远（「体育」和「大学英语（二）口语」），
  // 中心点会被长短带偏，把同一列切成两列。而同一列的文字块，无论左对齐、居中还是
  // 右对齐，一定共享一条边；相邻两列之间隔着一整条装订线，区间不相交。
  interface Run {
    x0: number
    x1: number
    mid: number
    text: string
  }
  // ⚠️ 起点落在节次列里、或者横跨节次列的文字块，不参与切列。页脚就是这种
  //    （示例图那条「教务系统导出…」从 x=64 一直铺进第一列），留着会把节次列和
  //    第一列粘成同一簇 —— 于是后面既数错了列数，又把节次标注混进星期列里。
  //    `clusterLeft` 就是第一步那条边界，不跟着第二步的精锚点走。
  const runs: Run[] = []
  for (const line of body) {
    for (const r of runsOf(line)) {
      const x0 = r[0].x0
      const x1 = r[r.length - 1].x1
      if (x0 <= clusterLeft) continue
      runs.push({ x0, x1, mid: (x0 + x1) / 2, text: textOf(r) })
    }
  }
  if (runs.length < 4) return null

  // 容差只用来兜 OCR 框的抖动，取小一点 —— 装订线通常有半个字宽，不会误粘
  const tol = medianHeight(body.flat()) * 0.15

  const groups: Run[][] = []
  let cur: Run[] = []
  let curEnd = -Infinity
  for (const r of [...runs].sort((a, b) => a.x0 - b.x0)) {
    if (cur.length && r.x0 <= curEnd + tol) {
      cur.push(r)
      curEnd = Math.max(curEnd, r.x1)
      continue
    }
    if (cur.length) groups.push(cur)
    cur = [r]
    curEnd = r.x1
  }
  if (cur.length) groups.push(cur)

  // 节次列在上面已经按锚点剔掉了，剩下的簇按左右顺序就是周一、周二……
  // 0 号簇不一定是节次列这件事，就是在这儿被消掉的。
  if (groups.length < 2) return null

  const weekGroups = groups.map((g) => ({ center: medianNum(g.map((r) => r.mid)), runs: g }))
  const centers = weekGroups.map((g) => g.center).sort((a, b) => a - b)
  if (centers.length < 2) return null

  const gaps: number[] = []
  for (let i = 1; i < centers.length; i++) gaps.push(centers[i] - centers[i - 1])
  const pitch = medianNum(gaps)
  if (!(pitch > 0)) return null

  // 一个列簇里横向散得太开，说明它把相邻两列粘在一起了 —— 宁可放弃，不要串列
  for (const g of weekGroups) {
    const mids = g.runs.map((r) => r.mid)
    if (Math.max(...mids) - Math.min(...mids) > pitch * 0.6) return null
  }

  // 某一周整列没课时，它一个文字块都没有。不补回来的话右边那些列会全体左移一位 ——
  // 这种错不报错、看起来还挺正常，正是最该防的一种。列距的整数倍处补一个空列。
  const filled: number[] = [centers[0]]
  for (let i = 1; i < centers.length; i++) {
    const gap = centers[i] - centers[i - 1]
    const k = Math.round(gap / pitch)
    if (k >= 2 && Math.abs(gap - k * pitch) < pitch * 0.4) {
      for (let j = 1; j < k; j++) filled.push(centers[i - 1] + j * pitch)
    }
    filled.push(centers[i])
  }

  // 一周只有 7 天。多了是切错了，少了连 findHeader 的 3 列下限都过不去
  if (filled.length > WEEKDAY_LABEL.length || filled.length < 3) return null

  const cols = makeColumns(filled)
  const { rows, rowAt, anchors: rowAnchors } = locateRows(body, cols.leftEdge, true)
  if (!rowAnchors.length) return null

  const grid = assembleGrid(WEEKDAY_LABEL.slice(0, filled.length), body, rows, rowAt, cols)

  // 一个像样的格子都没有 —— 结构判断错了，让调用方抛原来那条错更贴切
  const ok = grid.slice(1).some((r) => r.slice(1).some((t) => t.trim().length >= 2))
  if (!ok) return null

  return {
    grid,
    notes: [
      '没认出「周一…周日」这一行表头。已按列的左右顺序把每一列当作周一到周日、'
        + '按左边那列的「第 X-Y 节」定节次，先填了进来 —— 星期和节次都要逐条核对，'
        + '对不上就点那条右边的铅笔改。',
    ],
    degraded: true,
  }
}
