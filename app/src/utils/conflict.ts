import type { Course, ImportedCourse } from '@/types'
import { weeksIntersect } from './weeks'

/**
 * 这条课程的时间填全了没有。
 *
 * 0 是节次输入框被清空时 `Number('')` 的产物，不是合法节次（后端要求 1~12），
 * 所以拿它当「还没填」的标记 —— 这样 `ImportedCourse` 就不用为 UI 的空态
 * 改成 `number | null`（那要连带改三处表单的收口）。
 *
 * 图片识别降级出来的那些条目，星期是按列的位置猜的、节次多半有，但用户清空
 * 节次打算回头再填的时候，就是 0。核对页的提交闸门和下面这个冲突判定都先问它。
 */
export function timingFilled(item: ImportedCourse): boolean {
  return item.startPeriod >= 1 && item.endPeriod >= item.startPeriod
}

/**
 * 找出与待导入条目时间重叠的已有课程。
 *
 * 周次判定走 `weeksIntersect`（展开成具体周次集合求交），后端 `imports.cjs` 的
 * `clash` 是同一套规则。老的「外框相交 + 单双周相容」近似两个方向都会错 ——
 * 详见 `utils/weeks.ts` 里 `weeksIntersect` 的注释。
 */
export function findConflict(courses: Course[], item: ImportedCourse): Course | undefined {
  // 时间还没填的条目谈不上冲突。原来靠算术巧合返回 false（`0 < s.startPeriod` 恰好
  // 为真），写明白了以后动节次范围也不会把它碰坏
  if (!timingFilled(item)) return undefined

  return courses.find((c) => {
    if (c.schedule.kind !== 'weekly') return false
    const s = c.schedule
    if (s.weekday !== item.weekday) return false
    // 节次段相交（闭区间）
    if (s.endPeriod < item.startPeriod || item.endPeriod < s.startPeriod) return false
    return weeksIntersect(s.weekRanges, s.weekType, item.weekRanges, item.weekType)
  })
}
