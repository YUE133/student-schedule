import type { WeekRange, WeekType } from '@/types'

/**
 * 周次的真相来源（前端）。**与后端 `后端/src/schedule.cjs` 是镜像实现，两边必须一致。**
 *
 * 有些课一学期里不是连续上的，教务课表写成 `1-8,10(周)`（第 1~8 周上、第 9 周停、
 * 第 10 周又上）。老的单区间模型只能压成 `1-10`，把不上课的第 9 周也算进去。
 * 现在一门课带**若干段**：内存里是段数组 `[[1,8],[10,10]]`，出网 / 落库时
 * 压成紧凑串 `1-8,10`（用课表自己的记法，人一眼可读）。
 *
 * ⚠️ **语义：weekType 是一个「与」条件，在每一段之内生效** ——
 *    最终周次集合 = (落在任一段内) ∩ (奇/偶)。
 *    `odd` + `[[1,8],[10,10]]` → {1,3,5,7}：第 10 周虽然自己成段，但它是偶数，
 *    仍被筛掉。这是对的 —— 课表写「1-8,10 周，单周上」，第 10 周本来就不上课。
 */

/** 与后端 schedule.cjs 的 MAX_WEEK 一致 */
export const MAX_WEEK = 30

/**
 * 周次串 → 段数组。`1-8,10` → `[[1,8],[10,10]]`
 *
 * ⚠️ **必须按原始串的结构切**，不能「先按分隔符全切开再折段」——
 *    那样只剩端点、区间信息全丢：`7-10,12-19` 会变成 `[7,10,12,19]`，
 *    再折段就是 `[[7,7],[10,10],[12,12],[19,19]]`。
 *    （`utils/timetable/cell.ts` 的 `parseNumbers` 就是那种切法，只适合取端点集，
 *    不能拿来折段。）
 */
export function parseRanges(text: string): WeekRange[] {
  const out: WeekRange[] = []
  for (const chunk of String(text ?? '').split(/[,，、]/)) {
    const s = chunk.trim()
    if (!s) continue
    const m = /^(\d{1,2})\s*[-—~]\s*(\d{1,2})$/.exec(s)
    if (m) {
      out.push([Number(m[1]), Number(m[2])])
    } else if (/^\d{1,2}$/.test(s)) {
      const n = Number(s)
      out.push([n, n])
    }
  }
  return out
}

/**
 * 排序 → 合并重叠 → 合并**相邻**。
 *
 * 合并相邻（`1-8` + `9-10` → `1-10`）是因为两者语义完全相同 ——
 * 不合并的话 `1-8,9-10` 和 `1-10` 会并存成两种写法，
 * 去重键与长度校验都会失去意义。顺带丢掉越界与倒序的段。
 */
export function normalizeRanges(rs: WeekRange[]): WeekRange[] {
  const ok = (rs ?? []).filter(
    (r) =>
      Array.isArray(r) &&
      Number.isInteger(r[0]) &&
      Number.isInteger(r[1]) &&
      r[0] >= 1 &&
      r[1] >= r[0] &&
      r[1] <= MAX_WEEK,
  )
  if (!ok.length) return []
  ok.sort((a, b) => a[0] - b[0])

  const out: WeekRange[] = [[ok[0][0], ok[0][1]]]
  for (let i = 1; i < ok.length; i++) {
    const [a, b] = ok[i]
    const last = out[out.length - 1]
    if (a <= last[1] + 1) last[1] = Math.max(last[1], b) // 重叠或紧邻 → 并进去
    else out.push([a, b])
  }
  return out
}

/** 段数组 → 紧凑串（发请求 / 存库用）。同一集合只有一种写法 */
export function formatRanges(rs: WeekRange[]): string {
  return normalizeRanges(rs)
    .map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`))
    .join(',')
}

/** 段数组 → 中文（显示用）：`第 1—8、10—12 周` */
export function formatRangesCN(rs: WeekRange[]): string {
  const n = normalizeRanges(rs)
  if (!n.length) return '—'
  const parts = n.map(([a, b]) => (a === b ? `${a}` : `${a}—${b}`))
  return `第 ${parts.join('、')} 周`
}

/** 外框：所有段的 min / max */
export function envelope(rs: WeekRange[]): WeekRange {
  const n = normalizeRanges(rs)
  return [n[0][0], n[n.length - 1][1]]
}

/** 某周是否落在任一段内（**不含**单双周过滤） */
export function inRanges(rs: WeekRange[], week: number): boolean {
  return (rs ?? []).some(([a, b]) => week >= a && week <= b)
}

/** 展开成具体周次集合：先取段、再按单双周过滤 */
export function expandWeeks(rs: WeekRange[], t: WeekType): number[] {
  const out: number[] = []
  for (let w = 1; w <= MAX_WEEK; w++) {
    if (!inRanges(rs, w)) continue
    if (t === 'odd' && w % 2 === 0) continue
    if (t === 'even' && w % 2 === 1) continue
    out.push(w)
  }
  return out
}

/** 一共上几周（按单双周过滤后）。界面上给用户一句「共 N 周」 */
export function countWeeks(rs: WeekRange[], t: WeekType): number {
  return expandWeeks(rs, t).length
}

/**
 * 从课表的周次集合里**挖掉**一段 `[from, to]`（含两端）。
 *
 * 用于「这周不上」「从第 X 周停到第 Y 周」：先把集合展开成具体周次、过滤掉被挖的
 * 那一段，再折回连续段。`1-16` 挖掉第 8 周会得到 `[[1,7],[9,16]]`。
 *
 * ⚠️ 返回的 `weekType` 一律是 `'all'`：单双周已经并入具体周次（`odd + 1-16`
 *    展开后只剩奇数周），保留 `odd` 会让「展开后的奇数周」再被筛一次，
 *    语义重复且容易出错。用户看到的是精确周次，这就够了。
 *
 * 结果可能为空数组（整段都被挖掉）—— 调用方必须处理，提示用户改为停课/删除。
 */
export function removeWeeks(
  ranges: WeekRange[],
  weekType: WeekType,
  from: number,
  to: number,
): { weekRanges: WeekRange[]; weekType: WeekType } {
  const lo = Math.min(from, to)
  const hi = Math.max(from, to)
  const remain = expandWeeks(ranges, weekType).filter((w) => w < lo || w > hi)

  const out: WeekRange[] = []
  for (const w of remain) {
    const last = out[out.length - 1]
    if (last && w === last[1] + 1) last[1] = w
    else out.push([w, w])
  }
  return { weekRanges: out, weekType: 'all' }
}

/**
 * 两门周课的上课周次是否相交。
 *
 * 展开成具体周次再求交，而不是「外框相交 + 单双周相容」那种近似 ——
 * 30 周是常数级开销，换来的是**精确**。旧近似两个方向都会错：
 *   假阳性 —— A「每周 1-8 周」与 B「单周 8-16 周」，外框在第 8 周相交就判冲突，
 *             可 B 在 8~16 里的单周是 {9,11,13,15}，跟 A 的 {1…8} 根本没有交集；
 *   假阴性 —— A「单周 1-5」与 B「单周 3-9」，外框相交且单双周相同，旧规则放行，
 *             但两者的单周集合在 {3,5} 是实打实地撞了。
 */
export function weeksIntersect(
  a: WeekRange[],
  at: WeekType,
  b: WeekRange[],
  bt: WeekType,
): boolean {
  const set = new Set(expandWeeks(b, bt))
  return expandWeeks(a, at).some((w) => set.has(w))
}
