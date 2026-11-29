/**
 * 校历：学期起始日 + 调休。
 *
 * 调休有两种，结构上合成一个类型：
 *   - **放假**（`off`）—— 这天不上课
 *   - **换天**（`swap`）—— 这天按另一个星期几上课（周六补周三的课，就是这种）
 *
 * 日期用**真实日历日期**记（`YYYY-MM-DD`），不是「第 N 周星期 X」—— 这样放假安排
 * 可以整表照抄校历通知，不用先换算成周次。
 *
 * ⚠️ 本模块**不 import `date.ts`**：`date.ts` 反过来要拿这里的 `TERM_START`，
 *    互相 import 会成环。所以「周次+星期 → 日期」的换算留在 `date.ts`，
 *    这里只管「一个日期是什么日子」。
 */

export type DayRule =
  | { date: string; kind: 'off'; label: string }
  | { date: string; kind: 'swap'; asWeekday: number; label: string }

/**
 * 学期起始日 = 第 1 周的周一。
 *
 * ⚠️ 用 `new Date(y, m, d)` 构造，**不要**写 `new Date('2026-08-24')` ——
 * 后者按 UTC 解析，在东八区会变成当天 08:00，`currentWeek()` 直接吃 `getTime()`，
 * 跨周边界时会算错一天。
 *
 * 2026-2027 学年第一学期：第 1 周 08-24 ~ 08-30，第 19 周 12-28 ~ 2027-01-03（含元旦）。
 */
export const TERM_START = new Date(2026, 7, 24) // 2026-08-24（周一）

/**
 * 调休表。
 *
 * 同一天只能有一条记录（`RULE_OF` 用 map 索引，后写的会覆盖先写的）。
 *
 * ⚠️ **可信度**：
 *   ✅ 确凿 —— 中秋 2026-09-25、国庆 2026-10-01 起、元旦 2027-01-01 这几个**日期本身**，
 *      以及国务院办公厅《关于2026年部分节假日安排的通知》里「10-01~10-07 放假、
 *      09-20 与 10-10 上班」的结论。
 *   ⚠️ 估计 —— 各假期具体放几天、以及**补课日按星期几上课**，是按惯例推定的**示例值**，
 *      没有校历来源。`asWeekday` 的两个值纯属为了把功能演示出来。
 *   📌 拿到校历后**整表替换**，替换点只有下面这个数组。演示时不要宣称它是官方安排。
 */
export const DAY_RULES: DayRule[] = [
  // ── 中秋节 2026-09-25（周五）~ 09-27（周日），3 天，不涉及调休补班 ──
  { date: '2026-09-25', kind: 'off', label: '中秋节' },
  { date: '2026-09-26', kind: 'off', label: '中秋节假期' },
  { date: '2026-09-27', kind: 'off', label: '中秋节假期' },

  // ── 国庆节 2026-10-01（周四）~ 10-07（周三），7 天 ──
  { date: '2026-10-01', kind: 'off', label: '国庆节' },
  { date: '2026-10-02', kind: 'off', label: '国庆节假期' },
  { date: '2026-10-03', kind: 'off', label: '国庆节假期' },
  { date: '2026-10-04', kind: 'off', label: '国庆节假期' },
  { date: '2026-10-05', kind: 'off', label: '国庆节假期' },
  { date: '2026-10-06', kind: 'off', label: '国庆节假期' },
  { date: '2026-10-07', kind: 'off', label: '国庆节假期' },

  // ── 调休补班日（通知里是「上班」；学校补哪天的课要看校历，这里是示例）──
  { date: '2026-09-20', kind: 'swap', asWeekday: 1, label: '调休补课（示例：按周一）' },
  { date: '2026-10-10', kind: 'swap', asWeekday: 3, label: '调休补课（示例：按周三）' },

  // ── 元旦 2027-01-01（周五）起 ──
  { date: '2027-01-01', kind: 'off', label: '元旦' },
  { date: '2027-01-02', kind: 'off', label: '元旦假期' },
  { date: '2027-01-03', kind: 'off', label: '元旦假期' },
]

/**
 * `Date` → `YYYY-MM-DD`。
 *
 * 和 `date.ts` 的 `fmtDate(d, '-')` 同形，但那个函数在反过来依赖本模块的文件里，
 * 这里自己拼一次，免得成环。
 */
function dayKey(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

const RULE_OF: Record<string, DayRule> = Object.fromEntries(DAY_RULES.map((r) => [r.date, r]))

/** 这个日期有没有调休安排 */
export function ruleOn(d: Date): DayRule | null {
  return RULE_OF[dayKey(d)] ?? null
}

/**
 * 一个**真实日期**实际按星期几上课。
 *
 *   放假 → `null`（这天不上课）
 *   换天 → 指定的那个星期几
 *   其余 → 它自己的自然星期几（1=周一 … 7=周日）
 *
 * 这是调休唯一的生效口径 —— 别处不要再各自判断一次。
 */
export function effectiveWeekdayOf(d: Date): number | null {
  const r = ruleOn(d)
  if (r) return r.kind === 'off' ? null : r.asWeekday
  return d.getDay() === 0 ? 7 : d.getDay()
}
