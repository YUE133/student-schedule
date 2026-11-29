import type { Course } from '@/types'
import { BANDS, bandLabel, bellOf, periodStart } from './periods'

/**
 * 周课表网格的公共投影。
 *
 * 桌面周视图和日历视图都是「星期 × 两节一档」的五档网格，把课程塞进格子的
 * 规则只能有一份 —— 否则同一个课表在两个视图里会落到不同的行。
 */
export const GRID_ROWS = BANDS.map((b) => ({
  label: bandLabel(b),
  from: b.from,
  to: b.to,
}))

/** `'HH:MM'` → 当天分钟数。认不出返回 -1 */
function minutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number)
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : -1
}

/**
 * 一门课落在周视图的哪一行。
 *
 * 周期课按它自己那一档的档序；一次性课按**它教室所在那栋楼**的作息就近归行 ——
 * 不同校区的作息不一样，取哪一套得看 place。认不出（第 11/12 节）返回 -1。
 */
export function rowOf(c: Course): number {
  const s = c.schedule

  if (s.kind === 'weekly') {
    return GRID_ROWS.findIndex((r) => s.startPeriod >= r.from && s.startPeriod <= r.to)
  }

  const d = new Date(s.startAt)
  const m = d.getHours() * 60 + d.getMinutes()
  let idx = 0
  bellOf(c.place).bands.forEach((b, i) => {
    if (minutes(b.start) <= m) idx = i
  })
  return idx
}

/** 开始时刻的显示文本：一次性课显示具体时间，周期课显示节次起始时间 */
export function startLabel(c: Course): string {
  const s = c.schedule
  if (s.kind === 'once') return new Date(s.startAt).toTimeString().slice(0, 5)
  return periodStart(s.startPeriod, c.place)
}

/** 课程开始时刻（分钟）。取不到作息（如第 11/12 节）返回 0 */
export function startMinutes(c: Course): number {
  const s = c.schedule
  if (s.kind === 'once') {
    const d = new Date(s.startAt)
    return d.getHours() * 60 + d.getMinutes()
  }
  const t = periodStart(s.startPeriod, c.place)
  return t ? minutes(t) : 0
}
