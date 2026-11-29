import type { WeekType } from '@/types'
import type { ParsedCourse } from './types'
import { envelope, normalizeRanges, parseRanges } from '@/utils/weeks'

/**
 * 单格解析：把一个课程格子的文字，拆成一门或多门课。
 *
 * 依据是真实教务系统导出的排版 —— 每门课固定几行，靠**行序 + 括号标注**识别，
 * 不靠猜。以下两种排版在同一份文件里混用，都要认：
 *
 *   格式 A（带节次标注）        格式 B（只有周次括号）
 *   计算机网络基础              移动机器人技术计应258
 *   曲俊峰                      盛男 (1-16,18周)
 *   2-18(周)[01-02节]           X#401-402
 *   X#405-406
 *
 * 切块走两遍：先按 `-----` 连字符和空行切（旧导出的写法），再按「行序特征」切
 * （新导出的写法 —— 一格两门课，中间**什么都没有**，纯换行相邻）。
 */

/** 一格多门课之间用一长串连字符分隔 */
const SEPARATOR = /^-{5,}$/

/**
 * 教师名后缀的职称。**按长度降序**排列，否则「副教授」会被「教授」先切掉。
 */
const TEACHER_TITLES = [
  '高级实验师', '副研究员', '高级工程师', '副教授', '研究员',
  '实验师', '工程师', '未定级', '讲师', '助教', '教授',
]

/** 地点行的特征：带 # 号，或含楼馆室场之类的字 */
const PLACE_HINT = /[#＃]|楼|室|馆|场|中心|机房|区|号/

/**
 * 周次：捕获号是周次串。
 *
 * 括号一律**可选**，且圆括号、方括号、六角括号都认 —— 不同教务系统把周次
 * 写成 `2-18(周)`、`2-18[周]`、`2-18【周】`、`2-18周` 的都见过，只认圆括号
 * 会让整格失配、退化成兜底解析。这里只放宽「周字前面的括号」，不改后面
 * 周次串本身的切分规则（切分仍由 parseRanges 负责）。
 */
const WEEK_RE =
  /(\d{1,2}(?:\s*[-—~]\s*\d{1,2})?(?:\s*[,，、]\s*\d{1,2}(?:\s*[-—~]\s*\d{1,2})?)*)\s*(?:[（(\[【]\s*)?周/

/**
 * 节次：`[01-02节]`（旧导出，节在括号内）、`[01-02]节`（新导出，节在括号外）、
 * `[1,2节]`、`第1-2节`、`1-2节` 都要命中。
 *
 * 方括号**整体可选**：有的系统把节次写成「第1-2节」根本不带括号。但数字串
 * 是硬约束 —— 课程名里的「节」字（如「节日文化」）前面没有数字，不会被误认。
 */
const PERIOD_RE = /[\[【]?\s*(\d{1,2}(?:\s*[-—,，~、]\s*\d{1,2})*)\s*(?:[\]】]\s*)?节/

/** 课程名后面缀的合班班级，如 `（专升本13班）` */
const CLASS_ANNOTATION = /^[（(].{0,20}[）)]$/

/** 所在行给出的节次，作为格子内没有显式标注时的回退值 */
export interface CellHint {
  weekday: number
  startPeriod: number
  endPeriod: number
}

/** `01-02-03-04` / `1,2` → `[1,2,3,4]` */
export function parseNumbers(text: string): number[] {
  return text
    .split(/[-—~,，、]/)
    .map(s => Number(s.trim()))
    .filter(n => Number.isFinite(n) && n > 0)
}

/** 有区间（`1-16`）就是每周都上；纯列表才可能看出单双周 */
function inferWeekType(raw: string, weeks: number[]): WeekType {
  if (/[-—~]/.test(raw)) return 'all'
  if (weeks.length >= 2) {
    const allEven = weeks.every(w => w % 2 === 0)
    const allOdd = weeks.every(w => w % 2 === 1)
    if (allEven) return 'even'
    if (allOdd) return 'odd'
  }
  return 'all'
}

/** 剥掉教师名的方括号、职称与括号备注：`[丁福军]` / `王诗涵助教（高校）` → `丁福军` / `王诗涵` */
function cleanTeacher(raw: string): string {
  const original = raw.trim()
  let s = original

  // 整行被方括号包住时剥壳。**「节」是硬守卫** —— `[01-02节]` 也是这个形状，
  // 不挡住就会被当成教师名。只在整行被包住时才剥，行内混排不动
  const br = /^[\[【]\s*(.+?)\s*[\]】]$/.exec(s)
  if (br && !/节/.test(br[1])) s = br[1].trim()

  // 职称里的括号可能嵌套：`高德威(讲师（高校）)`。一次全局替换只能吃到第一个
  // 右括号，会把转成 `高德威)` 这种带半个括号的残渣。所以从内往外反复剥。
  for (let guard = 0; guard < 4; guard++) {
    const next = s.replace(/[（(][^（）()]*[）)]/g, '')
    if (next === s) break
    s = next
  }
  // 剥完还剩孤立的左/右括号（多半是被截断的行），一并清掉
  s = s.replace(/[（）()]/g, '').trim()

  for (let guard = 0; guard < 4; guard++) {
    const hit = TEACHER_TITLES.find(t => s.length > t.length && s.endsWith(t))
    if (!hit) break
    s = s.slice(0, -hit.length).trim()
  }
  return s || original
}

/**
 * 把一格文字按**空行 / 连字符**切成若干块，块内去掉空行。
 *
 * 空行是教务系统最明确的分隔信号：一格排两门课时，两门之间通常就是空行。
 * 早先这里把空行当成普通空白直接跳过，结果两门课被拼成一块，第二门整个
 * 丢掉 —— 注释写的是「按空行切」，实现却从没切过。现在真的在这里断开。
 */
function splitBlocks(text: string): string[][] {
  const blocks: string[][] = []
  let cur: string[] = []

  const flush = () => {
    if (cur.length) {
      blocks.push(cur)
      cur = []
    }
  }

  for (const raw of text.split(/\r?\n/)) {
    // 全角空格和 NBSP 都当空白处理，教务系统的排版里这两种很常见
    const line = raw.replace(/\s+/g, ' ').trim()
    if (!line) {
      flush()
      continue
    }
    if (SEPARATOR.test(line)) {
      flush()
      continue
    }
    cur.push(line)
  }
  flush()
  return blocks
}

/**
 * 「这行像不像一门课的课程名」—— 只在 (b) 那条切点上用，宁可漏切不可误切。
 *
 * 逐条排除掉课程格里**不该当课名**的行：方括号里的教师、括号里的周次/节次/合班班级、
 * 纯数字、以及地点。
 */
function looksLikeTitle(line: string): boolean {
  if (line.length < 2) return false
  if (/^[（(\[【]/.test(line)) return false
  if (!/[一-龥]/.test(line)) return false
  if (/^[\d\s.,，、\-—]+$/.test(line)) return false
  if (PLACE_HINT.test(line)) return false
  if (CLASS_ANNOTATION.test(line)) return false
  return true
}

/**
 * 再切一遍块：新导出的一格里**两门课纯换行相邻，中间没有任何分隔符**，
 * 只按 `-----` 切会把后一门整门丢掉。切点两条，满足任一就在这一行前断开：
 *
 *   (a) 上一行是地点、这一行不是 —— 地点是每门课的**最后一行**，
 *       它后面还跟着东西，只能是下一门课。真实文件里 4 个双课格全靠这条。
 *   (b) 上一行是周次、这一行像课程名 —— 这门课没写教室，周次行不在末尾。
 *
 * 单锚点（一门课只有一个周次行）两条都不成立，所以不会把一门课切成两半。
 */
function splitCourses(block: string[]): string[][] {
  const out: string[][] = []
  let cur: string[] = []

  for (let i = 0; i < block.length; i++) {
    if (i > 0) {
      const prev = block[i - 1]
      // 地点行后面跟的不一定是下一门课：新导出把节次行（`[01-02]节`）放在
      // 地点**之后**，它既不是地点也不是课名，但它属于同一门课。不排除掉，
      // 每门课都会被从地点和节次之间劈开，节次行再被当成一门假课。
      const afterPlace =
        PLACE_HINT.test(prev) &&
        !PLACE_HINT.test(block[i]) &&
        !PERIOD_RE.test(block[i]) &&
        !WEEK_RE.test(block[i])
      const afterWeek = WEEK_RE.test(prev) && looksLikeTitle(block[i])
      if (afterPlace || afterWeek) {
        if (cur.length) out.push(cur)
        cur = []
      }
    }
    cur.push(block[i])
  }

  if (cur.length) out.push(cur)
  return out
}

/** 把超范围的数值拉回合法区间，后端对 weekday/节次/周次都有硬校验 */
function clamp(v: number, lo: number, hi: number, fallback: number): number {
  if (!Number.isFinite(v)) return fallback
  return Math.min(hi, Math.max(lo, Math.round(v)))
}

/**
 * 解析一个已经切好的块。
 *
 * 顺序很讲究：**先用掉「含周次的那一行」，再把剩下的行按特征分配**，
 * 这样同一种特征（比如「上一行是教师」）在整个文件里表现一致。
 */
function parseBlock(lines: string[], hint: CellHint): ParsedCourse | null {
  if (!lines.length) return null

  // 1. 含周次的那一行 —— 它是这门课的锚点，教师、节次、课程名都相对它定位
  let weekIdx = -1
  let weekRaw = ''
  for (let i = 0; i < lines.length; i++) {
    const m = WEEK_RE.exec(lines[i])
    if (m) {
      weekIdx = i
      weekRaw = m[1]
      break
    }
  }

  const used = lines.map(() => false)
  if (weekIdx >= 0) used[weekIdx] = true
  if (weekIdx < 0 && !PERIOD_RE.test(lines.join('\n'))) {
    // 既没有周次、也没有节次标注 —— 这不是课程格，是「国庆放假」之类的备注，丢掉
    return null
  }

  // 2. 节次 —— 括号里的标注是**权威值**，它和所在行不一致时以它为准
  let explicitPeriod = false
  let startPeriod = hint.startPeriod
  let endPeriod = hint.endPeriod
  for (const line of lines) {
    const m = PERIOD_RE.exec(line)
    if (!m) continue
    const nums = parseNumbers(m[1])
    if (nums.length) {
      startPeriod = Math.min(...nums)
      endPeriod = Math.max(...nums)
      explicitPeriod = true
    }
    break
  }

  // 3. 教师 —— 通常在周次行的上一行；格式 B 里和周次挤在同一行
  let teacher = ''
  let inlineTitle = ''
  if (weekIdx >= 0) {
    const line = lines[weekIdx]
    const m = WEEK_RE.exec(line)
    // 尾部的左括号也要去掉：格式 B 里写的是「盛男 (1-16,18周)」，
    // 周次自己的那个 `(` 会被切进 before，不去掉就会被当成「盛男」和「(」两个词
    const before = m ? line.slice(0, m.index).replace(/[\s,，、·（(]+$/, '').trim() : ''

    if (before) {
      const parts = before.split(/\s+/)
      if (parts.length >= 2) {
        // 一行里既有课程名又有教师，按空格分；最后一个词是人名
        teacher = cleanTeacher(parts[parts.length - 1])
        inlineTitle = parts.slice(0, -1).join(' ')
      } else {
        teacher = cleanTeacher(before)
      }
    } else if (weekIdx > 0) {
      teacher = cleanTeacher(lines[weekIdx - 1])
      used[weekIdx - 1] = true
    }
  } else if (lines.length >= 3) {
    // 完全没有周次信息时的猜测：第二行当教师
    teacher = cleanTeacher(lines[1])
    used[1] = true
  }

  // 4. 剩下的行里挑课程名和地点
  const spare = lines.filter((_, i) => !used[i])

  let title = inlineTitle
  if (!title && spare.length) title = spare.shift() as string
  // 紧跟课程名的合班班级并入课程名，别丢信息
  if (spare.length && CLASS_ANNOTATION.test(spare[0])) {
    const cls = spare.shift() as string
    title = title ? `${title}（${cls.replace(/^[（(]|[）)]$/g, '')}）` : cls
  }

  const placeLine = spare.find(l => PLACE_HINT.test(l))
  const place = placeLine ?? '待定'

  if (!title.trim()) return null

  // 5. 周次
  //
  // 折段必须走 parseRanges（按**原始串的结构**切），**不能**用 parseNumbers ——
  // 后者切完只剩端点：`7-10,12-19` 会得到 [7,10,12,19]，再折段就成了
  // [[7,7],[10,10],[12,12],[19,19]]，四个区间全错。parseNumbers 只留着给
  // inferWeekType 用（那里只需要成员集合）。
  const hasWeek = weekIdx >= 0 && !!weekRaw
  const weeks = hasWeek ? parseNumbers(weekRaw) : []
  const weekType = weeks.length ? inferWeekType(weekRaw, weeks) : 'all'

  let weekRanges = normalizeRanges(hasWeek ? parseRanges(weekRaw) : [])
  if (!weekRanges.length) {
    // 没认出周次时的兜底，与旧代码的 startWeek=1 / endWeek=18 等价
    weekRanges = [[1, 18]]
  } else if (weekType !== 'all') {
    // 判成单/双周就收到外框单段：`1,3,5,7` + 单周 与 `1-7` + 单周 是同一个集合，
    // 后者显示成「第 1—7 周 · 单周」，比列一串「第 1、3、5、7 周」清楚得多
    weekRanges = [envelope(weekRanges)]
  }

  // 6. 截断检测：括号不配对，说明这格被切掉了
  const joined = lines.join('\n')
  const truncated =
    (joined.match(/\[/g)?.length ?? 0) !== (joined.match(/\]/g)?.length ?? 0) ||
    (joined.match(/[（(]/g)?.length ?? 0) !== (joined.match(/[）)]/g)?.length ?? 0)

  // 满分项加起来是 1.05（0.5 + 0.2 + 0.15 + 0.1 + 0.1），比上限 0.99 高出 0.06。
  // 所以**必须先把加分封顶再扣分**：否则那 0.06 的溢出会顶掉一部分惩罚，
  // 一门「四个字段全认出来、但周次是离散列表」的课会算成 1.05−0.2=0.85 而不是 0.79，
  // 惩罚名存实亡（示例图里那门「概率论与数理统计习题」就是这么漏过 0.8 这条线的）。
  let confidence = 0.5
  if (hasWeek) confidence += 0.2
  if (placeLine) confidence += 0.15
  if (teacher) confidence += 0.1
  if (explicitPeriod) confidence += 0.1
  confidence = Math.min(0.99, confidence)
  // 拆段之后，逗号列表**不再是失真** —— `1-8,10` 现在是原样存成两段，
  // 中间不上课的第 9 周不会再被算进去。所以不再因为「有逗号」扣分。
  // 真正还是推断的只剩一件：看到一串奇数周就认定「这是单周」。
  // 那串奇数也可能是一次性排的特定几周，扣分让用户核对一句是合理的。
  if (weekType !== 'all') confidence -= 0.2
  if (!hasWeek) confidence -= 0.15
  if (truncated) confidence -= 0.2

  const s = clamp(startPeriod, 1, 12, 1)
  const e = clamp(Math.max(endPeriod, s), 1, 12, s)

  return {
    title: title.trim(),
    teacher: teacher.trim() || '待定',
    place: place.trim() || '待定',
    weekday: clamp(hint.weekday, 1, 7, 1),
    startPeriod: s,
    endPeriod: e,
    weekRanges,
    weekType,
    confidence: Math.max(0.3, Math.min(0.99, Number(confidence.toFixed(2)))),
  }
}

/** 解析一个课程格子，可能返回 0 门、1 门或多门课 */
export function parseCell(text: string, hint: CellHint): ParsedCourse[] {
  const out: ParsedCourse[] = []
  for (const block of splitBlocks(text)) {
    for (const part of splitCourses(block)) {
      const course = parseBlock(part, hint)
      if (course) out.push(course)
    }
  }
  return out
}
