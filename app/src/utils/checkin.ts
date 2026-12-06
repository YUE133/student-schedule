import type { Course } from '@/types'
import { fmtDate } from './date'

/**
 * 「这一天能不能给这节课打卡」的规则，全站只有这一份。
 *
 * 三个条件缺一不可：正在看本周、这一天不晚于今天、这门课是周期性课程。
 *
 * ⚠️ **不给未来的课次打卡** —— 「上完」本来就该是过去的事。
 * ⚠️ once 课要排除：它的完成状态走 `done`（详情页的「标记为已完成」按钮），
 *    后端也会对 once 的打卡请求回 400，别让用户点出一个必然失败的按钮。
 * ⚠️ `'YYYY-MM-DD'` 的字典序就是时间序，字符串比较即可。
 */
export function checkBlockedReason(
  c: Course,
  date: string,
  week: number,
  thisWeek: number,
): string | null {
  if (c.suspended) return '这门课已停课，不需要打卡'
  if (week !== thisWeek) return '只能给本周的课程打卡'
  if (c.schedule.kind !== 'weekly') return '一次性活动请在详情页标记完成'
  if (date > fmtDate(new Date(), '-')) return '还没到上课那天'
  return null
}

export function canCheck(c: Course, date: string, week: number, thisWeek: number): boolean {
  return checkBlockedReason(c, date, week, thisWeek) === null
}
