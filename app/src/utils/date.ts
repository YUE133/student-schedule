import type { Course, WeekType } from '@/types'
import { TERM_START, effectiveWeekdayOf, ruleOn, type DayRule } from './calendar'
import { formatRangesCN, inRanges } from './weeks'

export const WEEK_NAMES = ['一', '二', '三', '四', '五', '六', '日']

/* ⚠️ 节次 → 时刻的换算**不在这里**，在 `utils/periods.ts`。
   作息按校区/教学楼分六套，得先知道教室号才能取，所以它需要 place 参数，
   和本文件的「纯日期算术」是两件事。 */

/** 1=周一 … 7=周日 */
export function weekdayOf(d: Date): number {
  return d.getDay() === 0 ? 7 : d.getDay()
}

/**
 * 学期起始日 = 第 1 周的周一。
 *
 * 返回的是**副本** —— `dateOf()` 拿到它会就地 `setDate`，直接返回常量会把
 * `TERM_START` 本身改掉，之后所有周次全错。
 */
export function termStart(): Date {
  return new Date(TERM_START)
}

export function currentWeek(): number {
  const diff = Date.now() - termStart().getTime()
  return Math.floor(diff / 86400000 / 7) + 1
}

/** 给定周次与星期，返回该天的日期 */
export function dateOf(week: number, weekday: number): Date {
  const d = termStart()
  d.setDate(d.getDate() + (week - 1) * 7 + (weekday - 1))
  return d
}

export function fmtDate(d: Date, sep = '-'): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${sep}${p(d.getMonth() + 1)}${sep}${p(d.getDate())}`
}

export function fmtDateTime(iso: string): string {
  const d = new Date(iso)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

export function weekTypeLabel(t: WeekType): string {
  return t === 'odd' ? '单周' : t === 'even' ? '双周' : '每周'
}

/** 课程在某周是否开课 */
export function courseInWeek(c: Course, week: number): boolean {
  if (c.schedule.kind === 'once') return weekOfOnce(c) === week
  const s = c.schedule
  // 先看落在哪一段里，再看单双周 —— 段和奇偶是两个独立的「与」条件
  if (!inRanges(s.weekRanges, week)) return false
  if (s.weekType === 'odd' && week % 2 === 0) return false
  if (s.weekType === 'even' && week % 2 === 1) return false
  return true
}

/** 课程时间的一段人话描述 */
export function scheduleText(c: Course): string {
  if (c.schedule.kind === 'once') {
    const d = new Date(c.schedule.startAt)
    const e = new Date(c.schedule.endAt)
    const p = (n: number) => String(n).padStart(2, '0')
    return `${d.getMonth() + 1} 月 ${d.getDate()} 日 ${p(d.getHours())}:${p(d.getMinutes())}—${p(
      e.getHours(),
    )}:${p(e.getMinutes())}`
  }
  const s = c.schedule
  const w = s.weekType === 'all' ? '' : weekTypeLabel(s.weekType) + ' '
  // 多段课写成「第 1—8、10—12 周」，而不是把中间不上课的那几周也一并算进去
  return `周${WEEK_NAMES[s.weekday - 1]} 第 ${s.startPeriod}—${s.endPeriod} 节 · ${formatRangesCN(
    s.weekRanges,
  )} · ${w || '每周'}`
}

/** 一次性课程的状态 */
export function courseState(c: Course): '未开始' | '进行中' | '已完成' {
  if (c.done) return '已完成'
  if (c.schedule.kind !== 'once') return '未开始'
  const s = new Date(c.schedule.startAt).getTime()
  const e = new Date(c.schedule.endAt).getTime()
  const now = Date.now()
  if (now > e) return '已完成'
  if (now >= s && now <= e) return '进行中'
  return '未开始'
}

/**
 * 该课表在指定周、指定星期几上的课程。
 *
 * **调休在这里生效** —— 放假的日子直接返回空（那天不上课），换天的日子按被指定的
 * 那个星期几排课。放在这一层而不是各页面里各判断一次，是因为课表页有四处
 * （今日概览 / 单日视图 / 周视图 / 本周进度）都要同一口径。
 */
export function coursesAt(courses: Course[], week: number, weekday: number): Course[] {
  const eff = effectiveWeekdayOf(dateOf(week, weekday))
  if (eff === null) return []

  return courses.filter((c) => {
    if (c.schedule.kind === 'weekly') {
      return c.schedule.weekday === eff && courseInWeek(c, week)
    }
    const d = new Date(c.schedule.startAt)
    return weekdayOf(d) === eff && weekOfOnce(c) === week
  })
}

/**
 * 这一周真实发生的**每一次课**（含调休），带上各自的日期。
 *
 * 架在 `coursesAt` 之上，所以放假、换天这些口径**只有这一份实现** ——
 * 别再写「遍历 7 天比星期几」的第二套。
 *
 * ⚠️ 为什么返回的是「课次」而不是「门课」：第 4 周（09-14~09-20）的 09-20 是换天
 *    补课日、按周一的课表上，于是那门周一课当周出现两次。按课次计分母就是 2，
 *    **这是对的**，不要以为是重复计数 bug 而擅自去重 —— 去重了分母就和
 *    「今天有几节课」对不上，环的进度会永远到不了 100%。
 */
export function sessionsOfWeek(courses: Course[], week: number): { course: Course; date: string }[] {
  const out: { course: Course; date: string }[] = []
  for (let d = 1; d <= 7; d++) {
    const date = fmtDate(dateOf(week, d), '-')
    for (const c of coursesAt(courses, week, d)) out.push({ course: c, date })
  }
  return out
}

/** 这一次课算不算上完：once 看 done，weekly 看那天有没有手工打卡 */
export function sessionDone(c: Course, date: string): boolean {
  if (c.schedule.kind === 'once') return c.done === true
  return (c.checkedDates ?? []).includes(date)
}

/** 某个 (第几周, 星期几) 格子上的调休安排；没有则 null。给界面打「假 / 补周X」标记用 */
export function dayRuleOf(week: number, weekday: number): DayRule | null {
  return ruleOn(dateOf(week, weekday))
}

/** 一次性课程落在哪一周 */
export function weekOfOnce(c: Course): number | null {
  if (c.schedule.kind !== 'once') return null
  const d = new Date(c.schedule.startAt)
  const diff = d.getTime() - termStart().getTime()
  return Math.floor(diff / 86400000 / 7) + 1
}

export function isToday(d: Date): boolean {
  const n = new Date()
  return (
    d.getFullYear() === n.getFullYear() &&
    d.getMonth() === n.getMonth() &&
    d.getDate() === n.getDate()
  )
}
