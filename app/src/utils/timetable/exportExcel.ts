import type { ImportedCourse } from '@/types'
import { BANDS, slotOf } from '@/utils/periods'
import { expandWeeks, formatRanges } from '@/utils/weeks'
import { WEEKDAY_LABEL } from './imageGrid'
import { byWeekdayThenPeriod } from './grid'

/**
 * 核对页上的课程 → 一张和课表长得一样的 `.xlsx`。
 *
 * 有意做成一式两份：
 *   · 「课表」—— 星期 × 节次的矩阵，看着就是一张课表，打印、存档、发给同学都直接用；
 *   · 「课程清单」—— 一门课一行的流水表，方便排序、筛选、往别处搬。
 *
 * ⚠️ **主表必须能「回灌」**：把它再导入一次，应该解析出同一批课程。这不只是好习惯 ——
 *    它是这条导出的**验收手段**。回灌一致就说明导出的文字没丢信息（`cell.ts` 认的
 *    行序、单双周、周次段全都在）。所以下面那几个格式是有约束的，注释里都写了原因，
 *    觉得「写得不好看」想改的话先看回灌还对不对。
 *
 * 不碰 DOM：`核对解析.mts` 要能在 Node 里直接调它做回灌核对。落盘那一步在 saveFile.ts。
 */

/** 阿拉伯数字 → 中文数字。1~10 够了，一张课表最多十节 */
const CN_NUM = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十']

/**
 * 节次列的写法，如「第一-二节」。
 *
 * ⚠️ 用中文数字是**故意的**：`parsePeriodLabel`（cn.ts）只认「第一-二节」这种写法，
 *    写成「第 1-2 节」导出的文件自己就再也读不回来了。别为了好看改回去。
 */
const cnBand = (from: number, to: number): string =>
  `第${CN_NUM[from] ?? from}-${CN_NUM[to] ?? to}节`

/**
 * 周次那一段（不含「周」字）。
 *
 * ⚠️ 单双周要**展开成枚举**再写（`1,3,5,7`）—— `cell.ts` 的 `inferWeekType` 是靠
 *    「一串奇数/偶数」判定单双周的。压成 `1-15` 的话回灌回来就成了「每周都上」，
 *    单双周这个信息白丢。
 */
function weekText(c: ImportedCourse): string {
  if (c.weekType === 'all') return formatRanges(c.weekRanges)
  return expandWeeks(c.weekRanges, c.weekType).join(',')
}

/**
 * 一格里的文字。
 *
 * ⚠️ **行序不能乱**：`cell.ts` 的 `parseBlock` 是按行认的 —— 含周次的那行是锚点，
 *    它的**上一行**是教师，剩下的第一行才是课程名，带 `#`/楼室馆 的才是地点。
 *
 * ⚠️ **教师行永远写**，哪怕值是「待定」。省掉它，课名就会顶到教师那一行，
 *    `spare` 空了、`title` 为空 → `parseBlock` 返回 null，**整门课丢掉**（实测踩过）。
 *    写「待定」占位，回灌回来正是同一个值，两边一致。
 *
 *    地点行没认出来时却可以省：`PLACE_HINT` 本来就认不出「待定」，省掉之后
 *    `placeLine` 仍是 undefined、回灌仍是「待定」，结果一样，还少一行噪声。
 */
function cellText(c: ImportedCourse): string {
  const lines = [
    c.title,
    c.teacher || '待定',
    `${weekText(c)}周[${c.startPeriod}-${c.endPeriod}节]`,
  ]
  if (c.place && c.place !== '待定') lines.push(c.place)
  return lines.join('\n')
}

export interface Sheet {
  name: string
  rows: string[][]
}

/**
 * 纯函数：课程 → 两张表的行数据。要测的就是它，不涉及 xlsx 也不涉及 DOM。
 *
 * 跨档的课（比如 5-8 节连上）按**起始节次**归到那一档，和课表上的习惯一致 ——
 * 它在某一档里出现一次，不会被拆到两档去写两遍。
 */
export function buildTimetableSheets(items: ImportedCourse[]): Sheet[] {
  const grid: string[][] = [['节次', ...WEEKDAY_LABEL]]

  for (const band of BANDS) {
    const row = [cnBand(band.from, band.to)]
    for (let wd = 1; wd <= 7; wd++) {
      const here = items.filter(
        (c) => c.weekday === wd && slotOf(c.startPeriod)?.from === band.from,
      )
      // 一格两门课用一条分隔线隔开 —— 这也是 `cell.ts` 认的写法（5 个以上连字符
      // 独占一行），所以同一格里堆几门课照样回灌得回来
      row.push(here.map(cellText).join('\n-----\n'))
    }
    grid.push(row)
  }

  const list: string[][] = [['课程', '教师', '地点', '星期', '节次', '周次']]
  for (const c of [...items].sort(byWeekdayThenPeriod)) {
    const suffix = c.weekType === 'odd' ? '（单周）' : c.weekType === 'even' ? '（双周）' : ''
    list.push([
      c.title,
      c.teacher,
      c.place,
      WEEKDAY_LABEL[c.weekday - 1] ?? `周${c.weekday}`,
      `${c.startPeriod}-${c.endPeriod}`,
      `${weekText(c)}周${suffix}`,
    ])
  }

  return [
    { name: '课表', rows: grid },
    { name: '课程清单', rows: list },
  ]
}

/** `我的课表-20261009.xlsx` */
export function timetableFileName(now: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `我的课表-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}.xlsx`
}

/**
 * 课程 → `.xlsx` 文件的 base64。
 *
 * 返回 base64 而不是 Blob：安卓那边要交给原生插件写进系统「下载」目录，
 * 而 JS ↔ Java 的插件桥只能传 Boolean/Integer/String/Map 这几种，`Blob` 过不去。
 * 网页版把它转回 Blob 只有一行 `atob`，损失可以忽略。
 *
 * `xlsx` 走动态 import：它有 2MB 出头，不该挤进首屏包 —— 只有真点了「导出」才下载。
 */
export async function timetableXlsxBase64(items: ImportedCourse[]): Promise<string> {
  const XLSX = await import('xlsx')
  const wb = XLSX.utils.book_new()
  for (const sheet of buildTimetableSheets(items)) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sheet.rows), sheet.name)
  }
  return XLSX.write(wb, { type: 'base64', bookType: 'xlsx' })
}
